//! Launching Hamlib's `rigctld` daemon ourselves.
//!
//! Instead of depending on `libhamlib` at build time, Tempo shells out to the
//! `rigctld` binary the operator already has installed and talks to it over TCP
//! (see [`crate::rig`]). [`rigctld_args`] builds the command line and is pure /
//! unit-tested; [`spawn_rigctld`] launches it and returns a kill-on-drop
//! [`Child`] so the daemon dies with Tempo.

use std::io::BufRead;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use crate::proc_util::{find_bundled, said_line};
// `bundled_candidates`/`find_bundled_in` have no production caller here — `find_bundled` (the
// only one the resolvers call) reaches them internally within `proc_util`. Only the tests below
// drive them directly, to pin the per-platform layout table without going through `current_exe()`.
#[cfg(test)]
use crate::proc_util::{bundled_candidates, find_bundled_in};
#[cfg(unix)]
use crate::proc_util::{bundled_if_runnable, find_in_dirs, path_has, runs_ok};
// `runs_ok_within` (the wait-budget-parameterised core of `runs_ok`) has no production caller
// here — only the test below drives it directly to pin the verdict logic against a generous
// budget. Gated to `cfg(test)` too so a non-test build never sees it as unused.
#[cfg(all(test, unix))]
use crate::proc_util::runs_ok_within;

/// Re-exported so `tempo_audio::rigctld_proc::init_orphan_ledger`/`kill_leftover_daemons` stay
/// valid for src-tauri and this module's own internal callers, even though both functions now
/// live in [`crate::proc_util`]. Not a transitional shim — this is the seam that keeps the
/// extraction revertible.
pub use crate::proc_util::{init_orphan_ledger, kill_leftover_daemons};

/// What a serial control line is held at for the whole session (`-C rts_state=…` /
/// `-C dtr_state=…`), per line, as the operator chose it.
///
/// **Why any of this exists.** A serial port's driver raises RTS and DTR when the port is
/// opened, and Hamlib does not put them back down except on a line it is itself keying: `rig.c`
/// `rig_open` lowers a line only in the `RIG_PTT_SERIAL_RTS` / `_DTR` arms ("Needed on Linux
/// because the serial port driver sets RTS/DTR on open — only need to address the PTT line as we
/// offer config parameters to control the other"); the `RIG_PTT_NONE` / `_RIG` / `_RIG_MICDATA`
/// arms `break` without touching a pin. Its own force-low pair in `serial.c` is commented out
/// ("This fails on Linux and MacOS with hardware flow control"). Nexus's PTT default is `vox`, so
/// we pass no `-P` and land on exactly that do-nothing arm — and an interface that keys on RTS is
/// then **keyed by the act of connecting, for the whole session**. Hamlib's own answer to this is
/// these two config parameters (`rts_state` / `dtr_state`, values `Unset`/`ON`/`OFF`,
/// `src/serial_cfg_params.h` + `src/conf.c` `frontend_set_conf`), applied by `iofunc.c`
/// `port_open` AFTER `serial_setup` has finished — which is why using them is not the upstream
/// bug re-created: that one forced the pins low BEFORE termios was configured.
///
/// **[`Low`](LineState::Low) is Nexus's default** and is the fix. [`High`](LineState::High) is
/// for an accessory that draws its supply from the line (Hamlib's own wording for these
/// parameters is "for external powering"): an RS-232-era homebrew CI-V level converter, a
/// K1EL-style serial keyer. [`Untouched`](LineState::Untouched) says nothing at all and is
/// exactly 1.0.1 behaviour — the recovery hatch, and the value every failure path falls back to.
/// WSJT-X ("Force Control Lines: DTR/RTS = High|Low|blank") and fldigi both expose the same
/// three-way per line; they default to leave-alone, Nexus defaults to Low.
///
/// **PLATFORMS — this is deliberately NOT `cfg(unix)`.** Hamlib implements these parameters on
/// every platform (`ser_set_rts`/`ser_set_dtr` are `TIOCMBIC` on POSIX and, through Hamlib's own
/// `win32_serial_ioctl`, `EscapeCommFunction(CLRRTS/CLRDTR)` on Windows — `lib/termios.c`), so
/// the flags do real work on Windows, which is where nearly every Nexus operator is.
///
/// What differs is only how much was already true there, and it is NOT the same for the two
/// lines. Hamlib's Windows `tcsetattr` sets `fDtrControl = DTR_CONTROL_DISABLE` itself
/// (`lib/termios.c:2727`), so DTR is already driven low at open; it never touches
/// `fRtsControl`, which keeps whatever `GetCommState` returned from the driver — and RTS is
/// exactly the line the field report is about. On Linux the tty driver raises both and Hamlib's
/// own force-low pair is commented out. So: DTR-low is a documented no-op on Windows, RTS-low
/// is not, and setting an already-low line low costs nothing anywhere. Scoping this to Unix
/// would withhold the fix from the platform that needs it most.
///
/// ⚠️ NOT VERIFIED ELECTRICALLY, on any platform. Every Hamlib claim above is read from the
/// 4.7.1 sources and every refusal was re-observed by running the shipped `rigctld.exe`; nobody
/// here has watched a pin move. There is no serial rig on this machine.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum LineState {
    /// Emit nothing for this line. Exactly what Nexus did before 1.0.2, and the fallback for
    /// every case we cannot positively prove safe — see [`SettableLines`].
    #[default]
    Untouched,
    /// `-C <line>_state=OFF`: held low for the session, so opening the port cannot key.
    Low,
    /// `-C <line>_state=ON`: held high for the session, to power a line-fed accessory.
    High,
}

impl LineState {
    /// The exact Hamlib `<line>_state` value, or `None` for "say nothing". Hamlib parses these
    /// with `strcmp` in `conf.c` `frontend_set_conf` — case-sensitive, `"OFF"`/`"ON"` exactly —
    /// and a value it does not recognise is `Invalid parameter`, which exits rigctld with
    /// status 2 (observed). Kept in one place so the spelling cannot drift.
    fn value(self) -> Option<&'static str> {
        match self {
            LineState::Untouched => None,
            LineState::Low => Some("OFF"),
            LineState::High => Some("ON"),
        }
    }

    /// Parse the operator's stored setting (`Settings::cat_rts_state` / `cat_dtr_state`).
    /// Anything unrecognised — including the empty string an older settings file or a
    /// half-wired UI can produce — means the SAFE default, not "leave it high".
    pub fn from_setting(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "untouched" => LineState::Untouched,
            "high" => LineState::High,
            _ => LineState::Low,
        }
    }

    /// Parse `Settings::cat_ptt_line_state` — the KEYING line's idle state (#145), whose safe
    /// default is the OPPOSITE of [`from_setting`](LineState::from_setting)'s.
    ///
    /// The two differ on purpose. For a line Nexus may freely hold, [`Low`](LineState::Low) is
    /// the safe answer and the 1.0.2 fix. For the line Hamlib is KEYING with, we have never
    /// emitted anything at all and Hamlib refuses it on most backends anyway, so the safe answer
    /// is that same silence — [`Untouched`](LineState::Untouched). An unrecognised or empty
    /// value therefore changes nothing, exactly as it does there.
    pub fn from_keying_setting(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "low" => LineState::Low,
            "high" => LineState::High,
            _ => LineState::Untouched,
        }
    }
}

/// The rig's serial HANDSHAKE as the operator DECLARED it (`Settings::cat_serial_handshake`) —
/// as distinct from the handshake Nexus INFERS, which is what [`ControlLines::handshake_none`]
/// carries.
///
/// ⚠️ #145 IS WHY A DECLARATION EXISTS AT ALL. The inference has been wrong three times, and its
/// third failure is structural rather than a mistuned threshold: with serial-RTS PTT on the CAT
/// port, [`settable_lines_for`] reports RTS unsettable *because it is the keying line*, which
/// makes `rts_taken_by_handshake` false — so [`resolve_lines`]'s override cannot fire, no
/// `serial_handshake` is emitted, no `rts_state` is emitted either, and rigctld launches saying
/// nothing whatever about RTS. A fourth inference would be a fourth guess about a cable only the
/// operator can see (the [`ControlLines::handshake_none`] ⚠️ has the full history).
///
/// #200 AMENDED THE STRUCTURAL HALF (2026-09-01): when the dump positively reports BOTH keyed
/// RTS and a HARDWARE handshake, the silence itself keyed a TS-2000 from launch to exit on
/// Windows, and freeing the handshake there is not a cable guess — the operator's own PTT
/// declaration makes the collision certain. That narrow case now rides
/// [`SettableLines::keying_rts_on_hardware_handshake`]; the declaration remains the answer for
/// every other shape, exactly as before.
///
/// [`Auto`](Handshake::Auto) is the default and is today's behaviour to the byte.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Handshake {
    /// Say nothing of our own; let [`resolve_lines`] infer it exactly as before.
    #[default]
    Auto,
    /// `-C serial_handshake=None` — no flow control, so RTS is ours to hold.
    None,
    /// `-C serial_handshake=Hardware` — RTS/CTS flow control, RTS is the rig's.
    Hardware,
    /// `-C serial_handshake=XONXOFF` — software flow control; RTS is free.
    XonXoff,
}

impl Handshake {
    /// The exact Hamlib `serial_handshake` token, or `None` for "say nothing". The spellings are
    /// [`HANDSHAKE_RTS_FREE`]/[`HANDSHAKE_RTS_TAKEN`] — Hamlib's own combo vocabulary, which
    /// `conf.c` matches with `strcmp`, so a wrong case is `Invalid parameter` and rigctld exits 2
    /// (see [`LineState::value`], which is the same discipline for the same reason).
    fn value(self) -> Option<&'static str> {
        match self {
            Handshake::Auto => Option::None,
            Handshake::None => Some("None"),
            Handshake::Hardware => Some("Hardware"),
            Handshake::XonXoff => Some("XONXOFF"),
        }
    }

    /// Parse the operator's stored setting (`Settings::cat_serial_handshake`). Anything
    /// unrecognised — including the empty string an older settings file or a half-wired UI can
    /// produce — means [`Auto`](Handshake::Auto), i.e. change nothing.
    pub fn from_setting(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "none" => Handshake::None,
            "hardware" => Handshake::Hardware,
            "xonxoff" => Handshake::XonXoff,
            _ => Handshake::Auto,
        }
    }
}

/// What the operator wants each of the two control lines held at.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ControlLines {
    pub rts: LineState,
    pub dtr: LineState,
    /// The operator's own declaration about this port's flow control — it REPLACES the
    /// inference below when it is anything but [`Handshake::Auto`]. See [`Handshake`].
    pub handshake: Handshake,
    /// What the KEYING line (serial RTS/DTR PTT) is held at while idle
    /// (`Settings::cat_ptt_line_state`).
    ///
    /// ⚠️ THIS IS THE LINE THAT KEYS THE TRANSMITTER (#145), and it is deliberately NOT `rts` /
    /// `dtr` above: those two are never emitted for the keying line, because Hamlib's `rig_open`
    /// refuses `<line>_state` on the line it is keying with (refusal #1 in [`SettableLines`]) —
    /// so today the keying line's idle level is whatever `rig_open` and the USB-serial driver
    /// leave it at, which on a CP210x can be ASSERTED, i.e. the rig keyed from launch.
    ///
    /// [`Untouched`](LineState::Untouched) is the default and means "say nothing", which is
    /// today's behaviour. Anything else is emitted for the keying line, and that is the
    /// operator overriding a Hamlib refusal on purpose.
    ///
    /// ⚠️ NEEDS-BENCH. Refusal #1 is the SILENT kind — `rig_open` returns `-RIG_ECONF` and
    /// rigctld does not exit, so it serves a rig it never opened: CAT that connects and does
    /// nothing. There is no serial rig on this machine and CI cannot reproduce a pin, so which
    /// backends take it and which lose CAT to it is unknown here. Default-safe is the whole
    /// design: an operator who never opens the setting cannot reach any of it.
    pub keying_line: LineState,
    /// Emit `-C serial_handshake=None`, so RTS stops being flow control and CAN be held.
    ///
    /// Set only by [`resolve_lines`], and only when the hardware-handshake declaration is the
    /// ONE thing standing between us and holding RTS low — see [`SettableLines`] refusal #2.
    /// On ~50 backends (TS-2000, TS-590, FTDX10, FT-991, FT-891…) Hamlib refuses `rts_state`
    /// outright, so before this Nexus fell back to `Untouched` and the port came up with RTS
    /// asserted by flow control: on a Digirig-style cable, where RTS IS the PTT, that is the
    /// rig keyed from the moment you connect and for the whole session. Reported by vk6mo
    /// (#44, TS-2000 + Digirig Mobile) — and note his symptom, that it happened whatever the
    /// PTT setting was, which is exactly what a flow-control line does: it is not keying, so
    /// no PTT choice touches it.
    ///
    /// Legal because `rig_open` tests `rp->parm.serial.handshake`, the RUNTIME value, not
    /// `caps->serial_handshake` — verified against Hamlib 4.7.1 `src/rig.c`, so a handshake
    /// set through `-C` before open genuinely frees the line rather than merely disagreeing
    /// with the backend.
    ///
    /// ⚠️ THE TRADE, RE-SCOPED AFTER A FIELD REGRESSION (KD9TAW bench, 2026-08-09): the
    /// 2026-08-08 version dropped the handshake for EVERY hardware-handshake backend,
    /// because `cat_rts_state` defaults to "low" — and an FTDX10 / FT-991 at its factory
    /// default (CAT RTS = ENABLE) gates its CAT replies on the PC asserting RTS, so
    /// handshake=None + RTS held low made both bench Yaesus completely CAT-dead while the
    /// native-CI-V Icoms sailed on. The override is therefore gated on `rts_deliberate`
    /// ([`resolve_lines`]): RTS at this port must be POSITIVELY known to be wired to
    /// something — a recognised keying-interface cable (the Digirig class that keyed
    /// vk6mo's TS-2000, which stays protected) or a serial keying line declared on this
    /// port. The blanket safety default alone never costs a rig its handshake again.
    /// Residual, stated: an UNRECOGNISED RTS-wired cable on a hardware-handshake rig with
    /// non-serial PTT keeps the 1.0.5 keyed-on-connect hazard — the narrow price of not
    /// killing factory-default CAT on ~50 backends.
    pub handshake_none: bool,
    /// RTS at this port KEYS THE TRANSMITTER — see [`rts_keys_transmitter`]. Not an operator
    /// wish and never read from settings: [`spawn_rigctld`] sets it from the [`KeyingFacts`]
    /// and the port.
    ///
    /// ⚠️ It decides what a declared Hardware handshake may do (#432). Where RTS does not key,
    /// [`rigctld_args`] leaves RTS to the flow control and says no `rts_state` (Hamlib refuses
    /// the pair). Where it does, the pair is a contradiction that keys the rig: on Windows
    /// hardware flow control asserts RTS from port-open and refuses the un-key (the #200
    /// mechanism, [`SettableLines::keying_rts_on_hardware_handshake`]). [`spawn_rigctld`]
    /// refuses that launch ([`launch_refused`]) and that refusal is the guard. The argument
    /// builder keeps an `rts_state` too, but only where one would be emitted at all: an
    /// `Untouched` wish, an RTS line `resolve_lines` narrowed away (a backend that itself
    /// declares Hardware), or an RTS keying line on its default state emit none, and there the
    /// spawn refusal is the ONLY guard.
    pub rts_keys: bool,
}

impl ControlLines {
    /// The safety default: both lines held low, and neither #145 declaration made.
    pub fn hold_low() -> Self {
        Self {
            rts: LineState::Low,
            dtr: LineState::Low,
            handshake: Handshake::Auto,
            keying_line: LineState::Untouched,
            handshake_none: false,
            rts_keys: false,
        }
    }

    /// The operator's stored settings for one radio's port (`cat_rts_state`, `cat_dtr_state`,
    /// `cat_serial_handshake`, `cat_ptt_line_state`).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the transports (service.rs, device)
    pub(crate) fn from_settings(rts: &str, dtr: &str, handshake: &str, keying_line: &str) -> Self {
        Self {
            rts: LineState::from_setting(rts),
            dtr: LineState::from_setting(dtr),
            // The two #145 declarations. Both default to "auto"/"untouched", i.e. the
            // inference and the silence every release up to now shipped.
            handshake: Handshake::from_setting(handshake),
            keying_line: LineState::from_keying_setting(keying_line),
            // Not an operator wish and never read from settings: `resolve_lines` sets it,
            // and only where dropping the handshake is what makes `rts` above achievable.
            handshake_none: false,
            // Not a wish either: `spawn_rigctld` sets it from the port's keying facts.
            rts_keys: false,
        }
    }

    /// The same wishes with each line that keys a transmitter held low, whatever was asked of it:
    /// for a WATCHED radio, whose connection never keys and so never unkeys. Held high, or left to
    /// the driver (which raises both lines on opening), such a line is a transmitter keyed for as
    /// long as the radio is watched.
    pub(crate) fn keying_held_low(mut self, rts_keys: bool, dtr_keys: bool) -> Self {
        if rts_keys {
            self.rts = LineState::Low;
        }
        if dtr_keys {
            self.dtr = LineState::Low;
        }
        self
    }
}

/// Which control lines Hamlib will **accept** a `<line>_state` for on this rig at all —
/// established from the daemon itself by [`settable_lines_for`], never guessed.
///
/// **The two refusals, both re-observed against the bundled rigctld 4.7.1.** They apply to
/// `ON` exactly as to `OFF`: `rig_open` tests only that the state is *set*.
/// 1. `rig.c:1253-1272` — the line rigctld is *keying with*. Observed:
///    `rig_open: cannot set DTR with PTT by DTR "COM99"` on model 1007, and
///    `rig_open: cannot set RTS with PTT by RTS "COM99"` on model 1031, **with no `-P` passed**.
/// 2. `rig.c:1241-1249` — RTS on a backend whose serial handshake is hardware (RTS/CTS),
///    whatever the PTT type: `rig_open: cannot set RTS with hardware handshake "COM99"`.
///    ~50 backends declare it (FTDX10, FT-991, FT-891, TS-2000, TS-590, TS-990S…). DTR is
///    unaffected: it is not a flow-control line.
///
/// **A wrong flag fails in two different ways, and only one of them is loud** (both observed):
/// - A bad *value* — `-C rts_state=BOGUS` — is `Config parameter error: Invalid parameter` and
///   rigctld **exits with status 2** before it ever listens, so [`RigctldProc::is_alive`] is
///   false and the caller already refuses to connect. That is why [`LineState::value`] is the
///   one place either token is spelled.
/// - A refused *combination* — a legal value on a line `rig_open` will not have — is silent:
///   `rig_open` returns `-RIG_ECONF` and rigctld does **not** exit on it ("continue even if
///   opening the rig fails, because it may be powered off"), so it goes on serving a rig it
///   never opened. The operator sees CAT that connects and does nothing, and keying that is
///   dead too. (An unknown `-C` *token* is quieter still — one log line, daemon fine.)
///
/// That asymmetry is the whole design rule here: **`false` is always safe** (it means "say
/// nothing", i.e. 1.0.1), and `true` is only ever set from something the daemon positively told
/// us. Missing a hazard costs the operator nothing they did not already have; guessing wrong
/// costs them a working radio.
///
/// It has to be ASKED rather than tabulated: between 4.5.5 and 4.7.1 the FTDX10, TS-2000, TS-590
/// and FT-9000 all *gained* the hardware-handshake declaration, so a model list baked in at one
/// release would have killed CAT on the next.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SettableLines {
    /// Hamlib accepts `rts_state`. False for a hardware-handshake backend, and for the
    /// keying line.
    pub rts: bool,
    /// Hamlib accepts `dtr_state`. False for the keying line.
    pub dtr: bool,
    /// `rts` is false for ONE recoverable reason: refusal #2, the hardware-handshake
    /// declaration — the line is offered and we are not keying with it. Distinguished from
    /// the other reasons because it is the only one an override can lift: keying with RTS is
    /// a real conflict, and a backend that offers no `rts_state` at all has nothing to set.
    /// Drives [`ControlLines::handshake_none`].
    pub rts_taken_by_handshake: bool,
    /// The keyed-RTS collision (issue #200): the dump positively said BOTH that RTS is the
    /// keying line (`ptt_type: RTS`) and that the backend declares HARDWARE handshake. The
    /// two uses of the pin are incoherent in every configuration — flow control and PTT
    /// cannot share it — and on Windows the collision is not latent: handshake=Hardware maps
    /// to `RTS_CONTROL_HANDSHAKE`, the driver asserts RTS (the key line) from the moment the
    /// daemon opens the port, and Hamlib's own un-key at rig_open (`ser_set_rts(pttp, 0)`)
    /// is an `EscapeCommFunction(CLRRTS)` the driver refuses and Hamlib's termios shim
    /// swallows (4.7.1 lib/termios.c:3305-3321, 3590 — returns 0 regardless). A TS-2000 on a
    /// Digirig sat keyed from launch to exit. Unlike refusal #2's override this needs no
    /// `rts_deliberate` gate: the operator's own PTT declaration on this very port IS the
    /// deliberateness, at its strongest.
    ///
    /// Not folded into `rts_taken_by_handshake`, which means "the ORDINARY override can lift
    /// this" and is deliberately false for the keying line (its consumers hold an operator
    /// WISH for the line; the keyed case has no wish to deliver — only the handshake to
    /// free). Same stale-vocabulary discipline as everything here: positively `Hardware` per
    /// the pinned vocabulary, or the field claims nothing.
    pub keying_rts_on_hardware_handshake: bool,
}

/// Narrow the operator's wishes to what this rig's Hamlib will actually accept. A line we
/// cannot positively prove settable is left [`Untouched`](LineState::Untouched) — 1.0.1.
///
/// `rts_deliberate` — is RTS at this port KNOWN to be wired to something (a recognised
/// keying-interface cable, or a serial keying line declared on this very port)? The
/// handshake override is gated on it: see the ⚠️ in [`ControlLines::handshake_none`].
/// Is RTS at this port a DELIBERATE keying line, rather than a line we are merely holding low
/// out of caution?
///
/// The distinction decides whether Nexus may drop the rig's declared hardware handshake to make
/// RTS holdable — see [`resolve_lines`]. Getting it wrong in the permissive direction killed CAT
/// on FTDX10/FT-991 (bench, 2026-08-09); getting it wrong in the restrictive direction leaves a
/// rig keyed from launch, which is issue #44.
///
/// Three ways to be deliberate, in order of how much we trust them:
///  * `ptt_line` — the operator declared serial PTT on this port. Unambiguous.
///  * `declared` — the operator ticked "my interface keys PTT on the CAT port's RTS line".
///    ⚠️ THIS ARM IS WHY #44 WAS STILL OPEN. Autodetection cannot close it: a stock Digirig
///    enumerates as a plain `CP2102 USB to UART Bridge`, the SAME USB identity an FTDX10 and
///    several Xiegu radios present, so no VID/PID or product-string rule can separate "cable
///    that keys RTS" from "radio that needs its handshake". The operator can see the cable; we
///    cannot. Asking is the honest mechanism, not a fallback.
///  * `port_is_keying_interface` — the port enumerates as a RECOGNISED keying cable. Narrow by
///    construction, and deliberately not widened; widening it is what caused the regression.
pub(crate) fn rts_is_deliberate(
    ptt_line: Option<crate::rig::SerialLine>,
    declared: bool,
    addr: &str,
) -> bool {
    ptt_line.is_some() || declared || crate::usbrig::port_is_keying_interface(addr)
}

/// Does RTS at this port key the transmitter? What the CALLER knows of the radio
/// ([`KeyingFacts::rts_keys`]: its own PTT on RTS here, the "interface keys RTS" declaration, a
/// CW keyline on this port's RTS — whether or not the daemon is told to key it), the daemon's
/// own RTS keying line, the declaration, or a recognised keying cable (the Digirig class keys
/// on RTS). A DTR keying line makes RTS deliberate ([`rts_is_deliberate`]) but keys nothing on it.
pub(crate) fn rts_keys_transmitter(keying: &KeyingFacts, addr: &str) -> bool {
    keying.rts_keys
        || keying.ptt_line == Some(crate::rig::SerialLine::Rts)
        || keying.rts_declared
        || crate::usbrig::port_is_keying_interface(addr)
}

/// The operator-facing refusal for a declared Hardware handshake on a port where RTS keys the
/// transmitter. ⚠️ The UI matches this exact sentence to show it in the operator's language
/// (`ui/src/features/catDetail.ts`, whose test reads this constant) — change both together.
pub const HARDWARE_HANDSHAKE_RTS_KEYS: &str =
    "RTS keys your transmitter on this port, so Serial handshake can't be Hardware — set it to Auto or None.";

/// What the operator is told when a NET rigctl radio that was given a serial port name fails to
/// connect ([`tempo_app::settings::net_rigctl_serial_port`]), with the port in `{{port}}`.
/// ⚠️ The UI matches this exact sentence to show it in the operator's language
/// (`ui/src/features/catDetail.ts`, whose test reads this constant) — change both together.
pub const NET_RIGCTL_ON_A_SERIAL_PORT: &str =
    "Rig Model is NET rigctl, which reaches a radio through a rigctld on the network and cannot open {{port}} itself, and no rigctld answered. To have Nexus run the radio on {{port}}, set Rig Model to your radio. If another program runs a rigctld for it, start that program, or set Connection to Network with its address as host:port.";

/// The error [`spawn_rigctld`] returns for a launch it refused ([`launch_refused`]), so a caller
/// can tell the refusal from every other launch failure by TYPE ([`is_handshake_refusal`]), not
/// by matching the sentence. Displays as [`HARDWARE_HANDSHAKE_RTS_KEYS`].
#[derive(Debug)]
pub struct HandshakeRefused;

impl std::fmt::Display for HandshakeRefused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(HARDWARE_HANDSHAKE_RTS_KEYS)
    }
}

impl std::error::Error for HandshakeRefused {}

/// Is this launch error the handshake refusal ([`HandshakeRefused`])?
pub fn is_handshake_refusal(e: &std::io::Error) -> bool {
    e.get_ref()
        .is_some_and(|inner| inner.is::<HandshakeRefused>())
}

/// What the operator is told when [`spawn_rigctld`] refuses a launch because this Hamlib cannot
/// confirm it will hold RTS and DTR ([`HoldsUnconfirmed`]).
pub const HAMLIB_CANNOT_CONFIRM_HOLDS: &str = "Nexus did not open the serial port: it could not confirm that this Hamlib will hold the RTS and DTR lines low, and opening the port without that can key a transmitter wired to either line. Try again, and if this keeps happening, update Hamlib or use the Hamlib that comes with Nexus.";

/// The error [`spawn_rigctld`] returns when this Hamlib cannot say whether it will hold the lines
/// ([`ShowConf::Unconfirmable`], or [`ShowConf::Unanswered`] by a tool that is there but would not
/// start) and the port has lines to hold. Before the bounded dump, such a
/// Hamlib (4.5.5) hung the open forever; opening silently without the holds instead would be a
/// possible key-down at connect on an RTS- or DTR-keyed interface. Displays as
/// [`HAMLIB_CANNOT_CONFIRM_HOLDS`].
#[derive(Debug)]
pub struct HoldsUnconfirmed;

impl std::fmt::Display for HoldsUnconfirmed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(HAMLIB_CANNOT_CONFIRM_HOLDS)
    }
}

impl std::error::Error for HoldsUnconfirmed {}

/// Is this launch error one Nexus refused itself, before any daemon ran: the handshake refusal
/// ([`HandshakeRefused`]) or the unconfirmed holds ([`HoldsUnconfirmed`])? Its words are the
/// operator's sentence, and Test CAT must not sweep the port it kept shut.
pub fn is_launch_refusal(e: &std::io::Error) -> bool {
    e.get_ref()
        .is_some_and(|inner| inner.is::<HandshakeRefused>() || inner.is::<HoldsUnconfirmed>())
}

/// Would [`spawn_rigctld`] refuse this launch? A serial port (not a network transport, not an
/// empty address), a declared Hardware handshake, and RTS keying the transmitter
/// ([`rts_keys_transmitter`]). The one predicate: the spawn refusal and the radio loop's Test CAT
/// answer for a refused radio both ask it.
pub fn launch_refused(
    addr: &str,
    network: bool,
    keying: &KeyingFacts,
    want: &ControlLines,
) -> bool {
    !network
        && !addr.is_empty()
        && want.handshake == Handshake::Hardware
        && rts_keys_transmitter(keying, addr)
}

/// Refuse a launch whose declared handshake contradicts the port's keying (#432 review).
///
/// Hardware (RTS/CTS) flow control hands RTS to the serial driver, which asserts it from the
/// moment the port opens; on Windows it also refuses the `CLRRTS` that is Hamlib's un-key, and
/// Hamlib's termios shim reports success anyway (the #200 mechanism). Where RTS keys the
/// transmitter that is the rig keyed from connect, with PTT unable to drop it. No argument
/// vector makes the pair safe, so the daemon is not started at all: fail closed, and say why.
/// Covers serial RTS PTT whatever the keying-line setting (including the default, which said
/// nothing and was already keyed from connect), and the RTS-keying interfaces with any PTT.
pub(crate) fn handshake_refusal(lines: &ControlLines) -> Option<HandshakeRefused> {
    (lines.handshake == Handshake::Hardware && lines.rts_keys).then_some(HandshakeRefused)
}

/// What is known about how this port is KEYED — as distinct from [`ControlLines`], which is what
/// the operator wants the lines HELD AT. Two different kinds of fact about the same two pins, and
/// keeping them apart is what makes `rts_is_deliberate` readable at the call sites.
#[derive(Clone, Copy, Debug, Default)]
pub struct KeyingFacts {
    /// A serial keying line declared for this port (PTT = RTS/DTR). Unambiguous evidence.
    pub ptt_line: Option<crate::rig::SerialLine>,
    /// The operator's "my interface keys PTT on the CAT port's RTS line" declaration
    /// (`Settings::cat_rts_keys_ptt`) — the fact no autodetection can supply. See
    /// [`rts_is_deliberate`].
    pub rts_declared: bool,
    /// RTS at this port keys THIS RADIO's transmitter, as the caller knows the radio — not as
    /// the daemon is told: a monitor's daemon gets no `-P` (it is read-only), yet a radio whose
    /// PTT is RTS on its CAT port is keyed by hardware flow control all the same. Feeds only
    /// [`rts_keys_transmitter`] (the Hardware-handshake refusal and `rts_state` omission), never
    /// [`rts_is_deliberate`], so it cannot move the Auto handshake override.
    pub rts_keys: bool,
    /// This daemon only WATCHES the radio: it never keys, so it can never unkey. Every line that
    /// keys is then held low ([`ControlLines::keying_held_low`]), and where that cannot be
    /// confirmed the port is not opened ([`LinesUp`]).
    pub watched: bool,
    /// DTR at this port keys a transmitter. Read only for a watched radio.
    pub dtr_keys: bool,
}

/// The lines of a serial port that a launch leaves UP, or cannot say are low, and whether the port
/// is a recognised keying cable's. Worked out once, from what the daemon was started with, so
/// whoever keeps the connection can ask of the port itself what the settings do not tell: a line
/// raised by flow control, by the operator's wish, or by the driver that opened it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct LinesUp {
    rts: bool,
    dtr: bool,
    /// RTS keys here whatever the settings say ([`crate::usbrig::port_is_keying_interface`]).
    cable: bool,
}

impl LinesUp {
    /// `lines` as [`resolve_lines`] made them under this Hamlib's `-L` `dump` (`None`: it gave
    /// none), the port keyed with `ptt_line`.
    fn of(
        dump: Option<&str>,
        lines: &ControlLines,
        ptt_line: Option<crate::rig::SerialLine>,
        cable: bool,
    ) -> Self {
        use crate::rig::SerialLine;
        // A backend that offers no serial parameters opens no serial port.
        if dump.is_some_and(|d| conf_param(d, "serial_speed").is_none()) {
            return Self::default();
        }
        // Under flow control RTS is the driver's, and up.
        let rts_free = match lines.handshake {
            Handshake::None | Handshake::XonXoff => true,
            Handshake::Hardware => false,
            Handshake::Auto => lines.handshake_none || dump.is_some_and(dump_proves_rts_free),
        };
        let hamlib_ptt = dump.and_then(|d| conf_param(d, "ptt_type")).map(|v| v.0);
        // Low when held low, and when it is the line Hamlib itself keys with, which `rig_open`
        // unkeys. The line it is told to key with is never held (`rigctld_args`), and a level
        // stated for it (`keying_line`) makes Hamlib refuse the open and stay up: such a daemon
        // never answers, so its line is not called low and nobody keeps the connection.
        let low = |held: LineState, line: SerialLine| {
            let keyed_with = ptt_line == Some(line);
            (held == LineState::Low && !keyed_with)
                || (hamlib_ptt == Some(ptt_type_token(line))
                    && !(keyed_with && lines.keying_line.value().is_some()))
        };
        Self {
            rts: !(rts_free && low(lines.rts, SerialLine::Rts)),
            dtr: !low(lines.dtr, SerialLine::Dtr),
            cable,
        }
    }

    /// Is a line up that keys a transmitter, given which lines the settings say key one?
    pub(crate) fn keying(&self, rts_keys: bool, dtr_keys: bool) -> bool {
        (self.rts && (rts_keys || self.cable)) || (self.dtr && dtr_keys)
    }
}

/// The holds a port can take. On a port with no modem lines at all
/// ([`crate::ports::has_no_modem_lines`], a pseudo-terminal such as wfview's virtual port) every
/// `<line>_state` is dropped: Hamlib's `port_open` sets each one with `TIOCMBIC`/`TIOCMBIS`, a
/// pseudo-terminal answers `ENOTTY`, and the open is ABORTED (`src/iofunc.c`; observed with 4.6.5 and 4.7.1:
/// `ser_set_rts: Cannot change RTS - Inappropriate ioctl for device`), so the hold made CAT dead
/// while holding nothing. There is no line there to key a transmitter, so nothing is given up.
///
/// ⚠️ `no_modem_lines` false — every real port — returns `want` unchanged, hold-low included.
/// The handshake declarations pass through either way: they are termios flags, not ioctls, and
/// a pseudo-terminal accepts them.
pub(crate) fn holds_for_port(want: ControlLines, no_modem_lines: bool) -> ControlLines {
    if !no_modem_lines {
        return want;
    }
    ControlLines {
        rts: LineState::Untouched,
        dtr: LineState::Untouched,
        keying_line: LineState::Untouched,
        ..want
    }
}

fn resolve_lines(
    settable: SettableLines,
    want: ControlLines,
    rts_deliberate: bool,
) -> ControlLines {
    // Refusal #2 is the one refusal we can lift: drop the rig's declared hardware handshake so
    // RTS stops being flow control, and the line we could not hold becomes holdable. Only when
    // the operator actually wants it held — an `Untouched` wish buys nothing and would trade
    // away someone's flow control for no gain — AND only when RTS at this port is a
    // DELIBERATE thing (`rts_deliberate`): the blanket hold-low safety default must never be
    // the reason a rig loses its declared handshake. See [`ControlLines::handshake_none`] —
    // the KD9TAW bench regression (2026-08-09) is why this gate exists.
    //
    // …unless the operator DECLARED the handshake (#145), in which case their declaration
    // replaces the whole inference — a declared `None`/`XONXOFF` frees RTS, a declared
    // `Hardware` says it is the rig's and no override applies. See [`Handshake`] for why a
    // fourth inference was not the answer.
    let free_rts = match want.handshake {
        Handshake::Auto => {
            (!settable.rts
                && settable.rts_taken_by_handshake
                && want.rts != LineState::Untouched
                && rts_deliberate)
                // The keyed-RTS collision (#200): hardware flow control on the line the
                // operator declared as PTT keys the rig from port-open on Windows, and only
                // freeing the handshake lets rig_open's own un-key move the pin. No
                // `rts_deliberate` gate — the PTT declaration on this very port is the
                // deliberateness — and no `want.rts` gate: there is no wish to deliver on a
                // keying line (rigctld_args refuses `rts_state` for it regardless); the
                // handshake is the whole trade.
                || settable.keying_rts_on_hardware_handshake
        }
        Handshake::None | Handshake::XonXoff => true,
        Handshake::Hardware => false,
    };
    ControlLines {
        rts: if settable.rts || free_rts {
            want.rts
        } else {
            LineState::Untouched
        },
        dtr: if settable.dtr {
            want.dtr
        } else {
            LineState::Untouched
        },
        // Both declarations pass through untouched: narrowing them against what the daemon
        // says it accepts is exactly what silenced the keying line in the first place, and a
        // declaration the operator made about their own cable is not ours to narrow.
        handshake: want.handshake,
        keying_line: want.keying_line,
        handshake_none: free_rts && want.handshake == Handshake::Auto,
        rts_keys: want.rts_keys,
    }
}

/// Build the `rigctld` argument vector.
///
/// Produces e.g. `["-m", "3073", "-r", "COM5", "-s", "38400", "-t", "4532"]`:
/// - `-m <model>` Hamlib rig model number.
/// - `-r <addr>` the radio: a serial device (COM5, /dev/ttyUSB0) OR, when `network`, a
///   `host:port` (e.g. a FlexRadio's SmartSDR IP:4992) — Hamlib's network backends take the
///   host:port on `-r`. Omitted when `addr` is empty (Dummy / NET rigs that need no port).
/// - `-s <baud>` serial speed — omitted for a network rig (`network`) or an empty addr, since
///   a TCP rig has no baud rate.
/// - `-t <tcp_port>` TCP port for the daemon to listen on.
/// - `-P <RTS|DTR>` / `-p <addr>` ONLY when `ptt_line` is set: the daemon ALSO keys the
///   transmitter on the very same serial port it uses for CAT. This is the single-cable
///   interface case (Digirig Mobile), where keying and control share one port and we
///   therefore cannot open the line ourselves — rigctld holds it.
///
///   Safe because Hamlib explicitly SHARES the file descriptor rather than opening the port
///   twice (`rig.c`, `rig_open`): for `RIG_PTT_SERIAL_RTS`/`_DTR` it copies the rig pathname
///   when the PTT pathname is empty, then `if (!strcmp(pttp->pathname, rp->pathname))
///   { pttp->fd = rp->fd; }`. We pass `-p` explicitly anyway rather than relying on that
///   defaulting, so the intent is visible in the daemon's own log line.
///
///   ⚠️ The type token MUST be one Hamlib recognises — `RIG`, `DTR`, `RTS`, `PARALLEL`,
///   `NONE` (rigctld(1) of the bundled 4.7.x). Anything else does NOT error: rigctld prints
///   "Unrecognised PTT type, using NONE" and comes up with keying silently disabled, which
///   looks exactly like a dead rig. `ptt_type_token` is therefore derived from the enum, not
///   spelled at the call site, and is pinned by tests.
/// - `-C rts_state=…` / `-C dtr_state=…` per [`ControlLines`]: hold a control line at a fixed
///   level for the whole session, so opening the port cannot key the transmitter. `lines` must
///   already have been narrowed by [`resolve_lines`] to what this rig's Hamlib accepts — see
///   [`SettableLines`] for the two refusals and why a wrong flag is silently dead CAT.
/// - `-vvv` — **why the daemon says anything at all, and why it says the RIGHT thing.** rigctld
///   hands its `-v` count straight to `rig_set_debug`, so with no flag Hamlib runs at
///   `RIG_DEBUG_NONE` and prints NOTHING; the stderr pipe [`spawn_rigctld`] opens then drains an
///   empty stream, which is exactly how a failing FT-847 produced a support report saying
///   "nothing noteworthy". `-vv` is `RIG_DEBUG_ERR`, the first level that emits at all — but it
///   covers the OPEN (`serial_open: serial port COM99 does not exist`), and the commonest fault
///   behind that report is not an open: it is *the port opened and the rig never answered*, whose
///   explaining line is `RIG_DEBUG_WARN`. `-vvv` is that level, it costs nothing on a healthy rig
///   (measured: byte-identical output at `-vv` and `-vvv` over 10 serial polls and 30 network
///   polls that all succeeded), and `-vvvv` is where the per-transaction narration starts and is
///   the level this must never reach. Full measurements, both directions, on
///   `the_daemon_is_launched_at_the_verbosity_that_reports_a_rig_that_never_answered`.
pub fn rigctld_args(
    model: u32,
    addr: &str,
    baud: u32,
    tcp_port: u16,
    network: bool,
    ptt_line: Option<crate::rig::SerialLine>,
    lines: ControlLines,
) -> Vec<String> {
    // Errors AND the read timeouts that are the commonest fault — see the `-vvv` bullet above.
    // Unconditional: a fault the operator needs explaining is no more likely on a serial rig
    // than a network one.
    let mut args = vec!["-vvv".to_string(), "-m".to_string(), model.to_string()];
    if !addr.is_empty() {
        args.push("-r".to_string());
        args.push(addr.to_string());
        if !network {
            args.push("-s".to_string());
            args.push(baud.to_string());
        }
    }
    // Keying on the CAT port. Meaningless without a port to key (`addr` empty) or over a
    // network transport — a TCP rig has no RTS line — so it is gated on both.
    if let Some(line) = ptt_line {
        if !addr.is_empty() && !network {
            args.push("-P".to_string());
            args.push(ptt_type_token(line).to_string());
            args.push("-p".to_string());
            args.push(addr.to_string());
        }
    }
    // Hold the control lines at a fixed level for the session so that merely opening the port
    // cannot key the transmitter (see [`ControlLines`]). Gated on the same two things as keying
    // — no control lines exist over TCP, and an empty addr has no port.
    //
    // The `ptt_line` re-check is deliberate belt-and-braces. [`settable_lines_for`] already asks
    // the daemon with the very same `-P` we are about to pass, so the keying line comes back
    // unsettable; this second, independent guard means a caller that hand-builds `lines` (a
    // test, a future call site) still cannot ask Hamlib to hold the line it is keying with.
    if !addr.is_empty() && !network {
        // Drop the declared hardware handshake FIRST. Order is cosmetic to Hamlib — rigctld
        // applies every -C before rig_open, and rig_open is where both are read — but it reads
        // as the precondition it is, and the daemon's own log line then shows why RTS was
        // settable on a backend that declares otherwise.
        // ONE `serial_handshake` argument, whichever decided it: the operator's declaration
        // first (#145), else the inference's `None` override. They are mutually exclusive by
        // construction — `resolve_lines` only sets `handshake_none` on the `Auto` arm.
        if let Some(h) = lines.handshake.value().or(if lines.handshake_none {
            Some("None")
        } else {
            None
        }) {
            args.push("-C".to_string());
            args.push(format!("serial_handshake={h}"));
        }
        // A declared Hardware handshake makes RTS the flow-control line, and Hamlib refuses ANY
        // `rts_state` with it — `rig_open` tests the runtime handshake (4.7.1 `src/rig.c:1241`:
        // `rts_state != RIG_SIGNAL_UNSET && handshake == RIG_HANDSHAKE_HARDWARE` → "cannot set
        // RTS with hardware handshake", `-RIG_ECONF`), and rigctld stays up serving a rig it never
        // opened. The dump cannot warn us: a backend whose caps say `None` (TS-480) reports RTS
        // settable, so the hold-low default rode along with the operator's Hardware (#432).
        //
        // ⚠️ ONLY where RTS keys nothing. Where it keys the transmitter (`rts_keys`, or a serial
        // RTS keying line here — rechecked from `ptt_line`, the same belt-and-braces as below)
        // the pair is a contradiction that keys the rig from connect, and [`spawn_rigctld`]
        // refuses it ([`launch_refused`]) — that refusal is the guard. Where an `rts_state`
        // would be emitted it also stays, so Hamlib refuses the open too; where none would be
        // (an `Untouched` wish, RTS narrowed away, an RTS keying line on its default) the spawn
        // refusal is the only guard. The keying-line override below is untouched.
        let rts_is_flow_control = lines.handshake == Handshake::Hardware
            && !lines.rts_keys
            && ptt_line != Some(crate::rig::SerialLine::Rts);
        if ptt_line != Some(crate::rig::SerialLine::Rts) && !rts_is_flow_control {
            if let Some(v) = lines.rts.value() {
                args.push("-C".to_string());
                args.push(format!("rts_state={v}"));
            }
        }
        if ptt_line != Some(crate::rig::SerialLine::Dtr) {
            if let Some(v) = lines.dtr.value() {
                args.push("-C".to_string());
                args.push(format!("dtr_state={v}"));
            }
        }
        // …and the KEYING line, which the two guards above deliberately skip (#145). Emitted
        // ONLY on an explicit declaration — `Untouched` is the default and says nothing, which
        // is what every release up to now did. See [`ControlLines::keying_line`] for the
        // NEEDS-BENCH warning: Hamlib refuses this on the line it keys with, silently.
        if let Some(line) = ptt_line {
            if let Some(v) = lines.keying_line.value() {
                args.push("-C".to_string());
                args.push(format!("{}_state={v}", line_state_param(line)));
            }
        }
    }
    // Bind LOOPBACK ONLY (#53). rigctld's default listen address is the wildcard, so every
    // install was exposing raw rig control to the LAN while the share UI promised "on this
    // computer". The test harness always passed `-T 127.0.0.1`; production now matches it.
    // Everything that talks to this daemon — Nexus itself, a shared local logger — is local
    // by design, and the CAT broker is the advertised share endpoint.
    args.push("-T".to_string());
    args.push("127.0.0.1".to_string());
    args.push("-t".to_string());
    args.push(tcp_port.to_string());
    args
}

/// The exact `--ptt-type` token Hamlib parses for a serial keying line. Kept as a function so
/// the spelling exists in ONE place: a typo here does not fail loudly, it silently disables
/// keying (see [`rigctld_args`]).
pub fn ptt_type_token(line: crate::rig::SerialLine) -> &'static str {
    match line {
        crate::rig::SerialLine::Rts => "RTS",
        crate::rig::SerialLine::Dtr => "DTR",
    }
}

/// The Hamlib conf-parameter NAME for a line's held state — `rts_state` / `dtr_state`. Kept as a
/// function for the same reason [`ptt_type_token`] is: the spelling is what
/// [`parse_settable_lines`] looks for in the dump, so it must exist in exactly one place.
fn line_state_param(line: crate::rig::SerialLine) -> &'static str {
    match line {
        crate::rig::SerialLine::Rts => "rts",
        crate::rig::SerialLine::Dtr => "dtr",
    }
}

/// A spawned `rigctld` that is killed when this handle is dropped — and, on
/// Windows, also when Tempo's *process* exits even if this handle is never
/// dropped (e.g. the detached radio thread is torn down at shutdown without
/// unwinding). On drop it kills + reaps the child; on Windows the daemon is also
/// placed in a Job Object with `KILL_ON_JOB_CLOSE`, so closing the job handle
/// (explicitly on drop, or implicitly by the OS at process exit) kills rigctld
/// and frees the serial/COM port. This is what prevents a stuck COM port after
/// closing Tempo.
///
/// On macOS/Linux, where no Job Object exists, the same no-outliving guarantee is
/// approximated by [`orphan_ledger`]: every spawn is recorded, the quit path TERMs
/// what was never dropped ([`kill_leftover_daemons`]), and the next launch sweeps
/// what a crash or force-quit left behind ([`init_orphan_ledger`]).
pub struct RigctldProc {
    child: Child,
    /// What the daemon has printed on stderr, filled by the drain thread in [`spawn_rigctld`]:
    /// the newest lines, plus the best-ranked line of this whole connection attempt — see
    /// [`Said`] and [`RigctldProc::said`].
    said: Arc<Mutex<Said>>,
    /// Which daemon this is (`rigctld` / `rotctld`), for the line that says why it exited.
    tag: &'static str,
    /// The TCP port it listens on: with `tag`, the key that makes successive daemons for the
    /// same radio share one throttled exit line ([`RigctldProc::note_exit`]).
    port: u16,
    /// Whether its exit has been written to the diagnostic log yet — it is written ONCE, the
    /// first time the exit is seen ([`RigctldProc::note_exit`]).
    exit_logged: bool,
    /// The lines of its serial port it was started with up ([`LinesUp`]).
    lines_up: LinesUp,
    /// Job-object handle (Windows) as an `isize`; 0 = none. Held for the daemon's
    /// lifetime so the kill-on-close guarantee is in force until Tempo exits.
    #[cfg(windows)]
    job: isize,
}

/// How many of the daemon's stderr lines are kept **as recent context**. Bounded because the
/// loudest case is a rig that is merely MUTE: at `-vvv` Hamlib reports the read timeout AND the
/// backend's own error on every poll, forever, so an unbounded buffer would grow for as long as
/// the operator leaves the app open. A healthy rig contributes nothing to push anything out (it
/// prints nothing at this level at all).
///
/// ⚠️ **This window is no longer what carries the diagnosis, and the round-three claim that it
/// was is FALSIFIED.** That round re-measured the per-failure burst sizes below and concluded "an
/// 8-line window still contains a cause line in every failure mode captured". It does not. Those
/// captures were all of a daemon whose ONLY traffic was the fault; a daemon on a rig that answers
/// mis-framed bytes narrates every poll on top of the fault, and the cause is printed once, at
/// `rig_open`, before any of it. Re-measured against the bundled rigctld 4.7.1 driven by a peer
/// that answers garbage and drops the link (`tests/fixtures/rigctld/wrong_baud_flood.log`).
/// Counted, rather than described: **549 lines, 26 of which name the fault, the first on line 1
/// and the last on line 517 — with 32 lines of bookkeeping after it and runs of up to 60 lines
/// between them.** Both numbers are larger than this window, which is the whole point: an 8-line
/// window at the end of that stream holds nothing but `handle_socket:` / `write_block()` /
/// `IO error`, and a probe that failed anywhere inside one of those runs saw the same.
///
/// So the window is now only the recent-context half of [`Said`]; what makes the diagnosis
/// survive is [`Said::best`], which is kept for the whole connection attempt and cannot be
/// pushed out at any volume. Choosing which of the retained lines to SHOW is
/// `service::with_daemon_error`'s job, and it is done by content.
///
/// Per-failure burst sizes measured (bundled rigctld 4.7.1, `-vvv`): missing serial port 3–4
/// lines per reconnect, busy port 4, FT-847 that never answers 5, FTDX10 that never answers ~26,
/// wrong baud 1 — and a wrong baud that keeps the link up, unbounded.
const SAID_KEPT: usize = 8;

/// How much of the fault a daemon line actually names. **The ordering is the rule** — a line
/// that names a cause beats anything, and rigctld's per-connection bookkeeping loses to
/// anything.
///
/// The middle rank is deliberate and is what makes this degrade rather than break: a line
/// neither list has seen still beats bookkeeping and still loses to a known cause, so a Hamlib
/// that rewords one of its messages costs precision, never the mechanism.
///
/// It lives here, beside the ring it now selects INTO, rather than beside the one consumer that
/// used to rank at read time: the ring has to know a cause when it sees one, because by the time
/// `service::with_daemon_error` looks, a cause it did not retain is gone.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(crate) enum Explains {
    /// rigctld narrating its own socket handling. True, and never the answer.
    Bookkeeping,
    /// Anything else — including every line neither list anticipated.
    Plain,
    /// Names the fault itself: the port, the host, the silence, the garbage.
    Cause,
}

/// Fragments that make a line a [`Explains::Cause`]. **Every one was observed coming out of the
/// bundled rigctld 4.7.1**, or is a format string in the `libhamlib-4.dll` beside it; the
/// captures are in `tests/fixtures/rigctld/`.
///
/// ⚠️ `"Timed out"` is CASE-SENSITIVE on purpose and the case is load-bearing. Hamlib's
/// diagnosis is `read_block_generic(): Timed out 1.41 seconds after 0 chars` — capital T, and
/// it carries the char count, which is the difference between "nothing came back at all" (0
/// chars: dead port, powered-off rig) and "something came back garbled" (N chars: wrong baud).
/// Its consequence line is the bare lower-case `Communication timed out`, which says nothing
/// and must not be mistaken for it.
const CAUSE_FRAGMENTS: &[&str] = &[
    "does not exist",           // serial_open: serial port COM99 does not exist
    "is already open",          // serial_open: serial port COM7 is already open  (port busy)
    "Unable to open",           // serial_open: Unable to open COM7 - Permission denied
    "cannot get host",          // network_open: cannot get host "rig.local"
    "Timed out",                // read_block_generic()/read_string_generic(): see above
    "not correctly terminated", // newcat_get_cmd: Command is not correctly terminated '…'
    "cmd validation failed",    // newcat_set_cmd_validate: 'AI0;'!='<the rig's garbage>'
    "rig power is off",         // newcat_get_cmd: rig power is off?
    "cannot set RTS",           // rig_open: cannot set RTS with PTT by RTS / hardware handshake
    "cannot set DTR",           // rig_open: cannot set DTR with PTT by DTR
    "Invalid parameter",        // a `-C` value Hamlib will not parse; rigctld then exits 2
];

/// Prefixes that make a line [`Explains::Bookkeeping`] — all observed, all content-free.
const NOISE_PREFIXES: &[&str] = &[
    "handle_socket:", // rigctld's per-connection rig_open/rig_close/i-o-error narration
    "rigctl_",        // rigctl_chk_vfo / rigctl_dump_state — the CLIENT handshake, not the rig
    "network_flush",  // "network data cleared" — housekeeping
    "*",              // Hamlib's ENTERFUNC/RETURNFUNC trace dump: `**2:newcat.c(2110):… entered`
];

/// Whole lines that are content-free. These are the tail fragments of Hamlib's multi-line error
/// prints — the subject was on the line before, which is the one worth showing.
const NOISE_EXACT: &[&str] = &["IO error", "Communication timed out", ")"];

pub(crate) fn explains(line: &str) -> Explains {
    if CAUSE_FRAGMENTS.iter().any(|f| line.contains(f)) {
        return Explains::Cause;
    }
    if NOISE_EXACT.contains(&line) || NOISE_PREFIXES.iter().any(|p| line.starts_with(p)) {
        return Explains::Bookkeeping;
    }
    Explains::Plain
}

/// What the daemon has said about THIS connection attempt: a bounded window of the newest lines,
/// and — kept out of that window's reach — the best-ranked line of the whole attempt.
///
/// ⭐ **The two halves answer two different questions, and one buffer could not answer both.**
/// The window answers "what is happening now"; it has to be bounded, because a daemon on a mute
/// or mis-framing rig narrates for as long as the app is open. `best` answers "what went wrong",
/// and that line is printed ONCE, at `rig_open`, before the narration starts — so any bound at
/// all eventually drops it. Ranking at read time cannot recover it: by then it is not a
/// low-ranked line, it is a line that no longer exists.
///
/// One slot, not a second ring: the fault has one name, and the operator's status pill holds two
/// lines of which the second should be the live end of the stream. **Strictly-better replaces**,
/// so within a rank the FIRST line wins — Hamlib prints the cause first and its consequences
/// after, and a later line of the same rank is a repeat or a knock-on. That also makes this the
/// fallback rather than the answer: `service::with_daemon_error` scans newest-first within a
/// rank, so while the window still holds a line as good, the LIVE one is what the operator sees
/// and this slot only speaks when the window has nothing left to say.
///
/// The Hamlib-ranked stderr ring: a [`proc_util::StderrRing`](crate::proc_util::StderrRing)
/// parameterised by [`explains`], bounded at [`SAID_KEPT`]. The mechanism lives in `proc_util`;
/// the ranking is ours.
pub(crate) struct Said(crate::proc_util::StderrRing<Explains>);

impl Default for Said {
    fn default() -> Self {
        Said(crate::proc_util::StderrRing::new(SAID_KEPT, explains))
    }
}

impl Said {
    fn push(&mut self, line: String) {
        self.0.push(line);
    }

    /// Everything retained, oldest first — the kept diagnosis, then the window. The retained
    /// line is omitted when the window still holds it, so a short-lived daemon reads exactly as
    /// it did before there was a second half.
    fn lines(&self) -> Vec<String> {
        self.0.lines()
    }
}

/// How many lines of recent context the ring keeps ([`SAID_KEPT`]), for a test that needs to
/// prove a capture defeats a window of exactly that size rather than assume it does.
pub fn said_window_len() -> usize {
    SAID_KEPT
}

/// The ring the drain thread would be holding after `raw` — its own line handling and its own
/// bound, as a pure function, so a REAL captured `rigctld` stderr log can be replayed against
/// [`RigctldProc::said`]'s consumer without a daemon, a serial port or a rig.
pub fn said_ring(raw: &[u8]) -> Vec<String> {
    let mut said = Said::default();
    for line in raw.split_inclusive(|b| *b == b'\n') {
        if let Some(l) = crate::proc_util::said_line(line) {
            said.push(l);
        }
    }
    said.lines()
}

/// How many of the daemon's last stderr lines the exit line carries, and how many characters
/// of them at most. Bounded so one line stays one line: the ring holds up to [`SAID_KEPT`] lines
/// plus the kept diagnosis, and a line Hamlib fills with a rig's garbage has no length limit.
const EXIT_SAID_LINES: usize = 5;
const EXIT_SAID_CHARS: usize = 600;
/// How often one daemon on one port may write its exit line ([`RigctldProc::note_exit`]): the
/// rotator supervisor's window for the same condition.
const EXIT_LOG_EVERY: std::time::Duration = std::time::Duration::from_secs(60);

/// Why a daemon ended, in words: its exit code, the signal that ended it (Unix), or on Windows
/// the NTSTATUS of a crash (`0xC0000005` is an access violation), which as a plain exit code
/// reads as a meaningless negative number.
pub(crate) fn exit_reason(status: std::process::ExitStatus) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(sig) = status.signal() {
            return format!("ended by signal {sig}");
        }
    }
    #[cfg(windows)]
    if let Some(crash) = status.code().and_then(ntstatus) {
        return crash;
    }
    match status.code() {
        Some(code) => format!("exit code {code}"),
        None => "no exit code".to_string(),
    }
}

/// A Windows exit code that is a system crash status (`0xC0000005` an access violation,
/// `0xC00000FD` a stack overflow, `0xC0000409` a failed security check), written as the hex
/// every reference lists it by. Only the `0xC0000000`–`0xCFFFFFFF` block counts, so a program's
/// own `exit(-1)` (`0xFFFFFFFF`) still reads as the exit code it is. Only Windows calls it; it
/// is plain arithmetic, so it is tested everywhere.
#[cfg_attr(not(windows), allow(dead_code))]
fn ntstatus(code: i32) -> Option<String> {
    let c = code as u32;
    (0xC000_0000..=0xCFFF_FFFF)
        .contains(&c)
        .then(|| format!("crashed (0x{c:08X})"))
}

/// The one diagnostic-log line for a daemon found exited: which daemon, why, and its last
/// stderr lines (at most [`EXIT_SAID_LINES`] lines and [`EXIT_SAID_CHARS`] characters, the
/// newest kept when it is cut).
///
/// Pure, so the bound is testable without a daemon. Nothing here scrubs: the line goes through
/// `applog`, whose one writer masks credentials and the operator's home folder and account name
/// on every line, and a problem report re-scrubs it (serial device names among the rest).
pub(crate) fn exit_line(tag: &str, pid: u32, reason: &str, said: &[String]) -> String {
    let last = &said[said.len().saturating_sub(EXIT_SAID_LINES)..];
    let mut words = last.join(" | ");
    let chars = words.chars().count();
    if chars > EXIT_SAID_CHARS {
        let keep: String = words.chars().skip(chars - (EXIT_SAID_CHARS - 1)).collect();
        words = format!("…{keep}");
    }
    if words.is_empty() {
        format!("{tag} (pid {pid}) exited on its own: {reason}; it said nothing on stderr")
    } else {
        format!("{tag} (pid {pid}) exited on its own: {reason}; its last words: {words}")
    }
}

#[cfg(test)]
thread_local! {
    /// The exit lines written on this thread, so a test can see what the log was handed (the
    /// log itself is inert in tests).
    static EXIT_LINES: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Take the exit lines written on this thread so far — TEST SEAM ONLY.
#[cfg(test)]
pub(crate) fn take_exit_lines_for_test() -> Vec<String> {
    EXIT_LINES.with(|l| std::mem::take(&mut *l.borrow_mut()))
}

impl RigctldProc {
    /// The lines of its serial port it was started with up.
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the monitor pool (service.rs, device)
    pub(crate) fn lines_up(&self) -> LinesUp {
        self.lines_up
    }

    /// The underlying child's process id, for logging.
    pub fn id(&self) -> u32 {
        self.child.id()
    }

    /// What Hamlib itself has said about this rig: the newest [`SAID_KEPT`] lines, and ahead of
    /// them the best-ranked line of the whole connection attempt when the window has dropped it
    /// (see [`Said`]).
    ///
    /// **This exists because the operator could not see it.** The daemon's stderr has been
    /// captured since the CI-V diagnostic was built, and it went to exactly one place: the
    /// CI-V log file, whose toggle the UI renders only for an Icom on the native CI-V path.
    /// Every Yaesu, Kenwood, Elecraft and Flex owner's Hamlib errors were captured and
    /// discarded — which is why an FT-847 owner whose rig works in WSJT-X reported "nothing
    /// noteworthy" while his daemon knew precisely what was wrong.
    pub fn said(&self) -> Vec<String> {
        self.said.lock().map(|s| s.lines()).unwrap_or_default()
    }

    /// The daemon has been found exited: write why to the diagnostic log, once. Only ever
    /// called with a status `try_wait` returned before Nexus killed it, so a daemon Nexus stops
    /// on purpose (a rebuild, a radio change, the quit) never reads as a crash.
    ///
    /// Once per daemon is not once per cause: a radio that is off, or a port another program
    /// holds, kills every daemon the reopen backoff starts, and each is a new handle. So the
    /// line is throttled to one a minute per daemon and port (never per pid, which every retry
    /// changes), and the count of the ones held back rides on the next line — the log's size
    /// bound only works while a repeating condition stays one line.
    ///
    /// rotctld writes nothing here: its supervisor already logs the exit, throttled the same
    /// way, with Hamlib's most telling words and a networked rotator's host masked
    /// (`rotctld_exited_lines` in the app). A line here would only repeat it, unmasked.
    fn note_exit(&mut self, status: std::process::ExitStatus) {
        if std::mem::replace(&mut self.exit_logged, true) || self.tag == "rotctld" {
            return;
        }
        let line = exit_line(
            self.tag,
            self.child.id(),
            &exit_reason(status),
            &self.said(),
        );
        let written = tempo_core::applog::throttled(
            tempo_core::applog::Level::Warn,
            "proc",
            &format!("{}-exited-{}", self.tag, self.port),
            EXIT_LOG_EVERY,
            &line,
        );
        #[cfg(test)]
        if written {
            EXIT_LINES.with(|l| l.borrow_mut().push(line.clone()));
        }
        #[cfg(not(test))]
        let _ = written;
    }

    /// True if the daemon is still running. rigctld that fails to bind its TCP port (e.g. the port is
    /// already taken by another radio's daemon or the CAT broker) exits immediately — so a `false`
    /// here means "did NOT get the port": the caller must NOT connect, or it would land on whatever
    /// FOREIGN daemon holds the port (the dual-radio crossed-CAT bug). Non-blocking.
    ///
    /// The first time it answers that the daemon has exited, it writes why (see
    /// [`note_exit`](Self::note_exit)); the answer itself is unchanged.
    pub fn is_alive(&mut self) -> bool {
        match self.child.try_wait() {
            Ok(None) => true,
            Ok(Some(status)) => {
                self.note_exit(status);
                false
            }
            Err(_) => false,
        }
    }

    /// Wrap an arbitrary child as a daemon handle — TEST SEAM ONLY, for the one thing that
    /// cannot otherwise be staged: a daemon that has ALREADY EXITED. The radio loop's
    /// liveness/respawn path (2026-08-17 Flex audit, wave-1 #44) turns on exactly that state,
    /// and every real constructor here spawns a live rigctld.
    ///
    /// Its only caller lives in `service`, which is `#[cfg(feature = "device")]` — so without
    /// that feature this is genuinely dead, exactly like `CatDaemon::Native` one module over,
    /// and it is silenced the same way rather than left to fail a plain `--all-targets` clippy.
    #[cfg(test)]
    #[cfg_attr(not(feature = "device"), allow(dead_code))]
    pub(crate) fn from_child_for_test(mut child: Child) -> Self {
        // A child spawned with a piped stderr gets the real drain; one without has nothing to
        // drain and gets an empty ring, exactly as before.
        let said = drain_stderr(&mut child, "rigctld");
        RigctldProc {
            child,
            said,
            tag: "rigctld",
            port: 0,
            exit_logged: false,
            lines_up: LinesUp::default(),
            #[cfg(windows)]
            job: 0,
        }
    }

    /// Name the daemon and its port — TEST SEAM ONLY, so a test can stand in for a rotctld,
    /// or keep its exit lines from sharing a throttle key with another test's.
    #[cfg(test)]
    pub(crate) fn named_for_test(mut self, tag: &'static str, port: u16) -> Self {
        self.tag = tag;
        self.port = port;
        self
    }
}

impl Drop for RigctldProc {
    fn drop(&mut self) {
        // A daemon that had already exited before Nexus let it go — found dead only when it is
        // replaced — says why. One still running is about to be killed on purpose and is not
        // an exit worth a line. Non-blocking, so the teardown below is unchanged.
        if let Ok(Some(status)) = self.child.try_wait() {
            self.note_exit(status);
        }
        // Deregister BEFORE reaping: once `wait` returns, the pid is free for the OS to
        // recycle, and a ledger record naming a recyclable pid is exactly what the
        // identity check exists to defuse — better never to write that state at all.
        #[cfg(unix)]
        crate::proc_util::orphan_ledger::forget(self.child.id());
        let _ = self.child.kill();
        let _ = self.child.wait();
        #[cfg(windows)]
        if self.job != 0 {
            // SAFETY: `job` is a valid job-object HANDLE we created and have not
            // yet closed. Closing it triggers KILL_ON_JOB_CLOSE for any survivor.
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.job as *mut core::ffi::c_void);
            }
        }
    }
}

/// Extra absolute directories to search for a Hamlib binary once it is neither bundled next to
/// the app nor found by name below — the last resort before giving up and handing `Command` the
/// bare name (which fails silently into a PATH lookup).
///
/// **Why this exists at all.** A GUI app launched from Finder/Dock/Spotlight is started by
/// launchd, which on every macOS version hands it the fixed environment
/// `PATH=/usr/bin:/bin:/usr/sbin:/sbin` — never the interactive shell's `PATH`, and so never
/// Homebrew's install prefix, no matter what the operator's own `.zshrc` says or how their
/// terminal resolves `rigctld`. `Command::new("rigctld")` from inside Nexus therefore fails even
/// on a station where `which rigctld` works fine in Terminal — confirmed on 2026-08-07 (Nexus's
/// own `PATH` inside a Finder-launched process was verified as exactly those four directories,
/// while `rigctld` sat in `/opt/homebrew/bin`, on `PATH` for every shell but invisible to Nexus).
/// Linux desktop launchers can hit the same gap for a Hamlib built from source into
/// `/usr/local/bin`, so this list is not Homebrew-only.
#[cfg(unix)]
const HAMLIB_SEARCH_DIRS: &[&str] = &[
    "/opt/homebrew/bin", // Homebrew, Apple Silicon
    "/usr/local/bin",    // Homebrew, Intel Mac; also a common manual/from-source install prefix
    "/opt/local/bin",    // MacPorts
];

/// Resolve a Hamlib binary on Unix: the operator's `PATH` first, then [`HAMLIB_SEARCH_DIRS`],
/// requiring at each step that the candidate actually runs ([`runs_ok`]).
///
/// The PATH-first order is deliberate and unchanged — an operator who puts a specific build
/// earliest on `PATH` (a version pin, a wrapper, a fixture) still outranks Nexus's guesses. What
/// changed is that a candidate which cannot execute no longer counts as a resolution and no
/// longer suppresses the fallback. Falling all the way through returns the bare name so
/// `Command` produces its own normal "not found" error, exactly as before.
#[cfg(unix)]
fn resolve_hamlib_bin(bin_name: &str) -> std::ffi::OsString {
    let path_var = std::env::var_os("PATH").unwrap_or_default();
    resolve_hamlib_bin_in(&path_var, HAMLIB_SEARCH_DIRS, bin_name)
}

/// The testable core of [`resolve_hamlib_bin`] — takes the `PATH` value and the search directories
/// as parameters instead of reading the real process environment, exactly as [`path_has`] and
/// [`find_in_dirs`] already do, and for the same reason: the behaviour worth pinning is "a broken
/// first candidate is SKIPPED and a working one in a later directory wins", and that cannot be
/// driven at all while the inputs are global.
///
/// Every rejection is announced. The complaint this whole change answers is that CAT was dead
/// "with no diagnosis anywhere in the app"; skipping a candidate silently would leave the operator
/// exactly where they started, just one directory further along. A total miss says so too, because
/// handing `Command` the bare name after everything failed is the case most likely to end in an
/// unexplained spawn error later.
#[cfg(unix)]
fn resolve_hamlib_bin_in(
    path_var: &std::ffi::OsStr,
    dirs: &[&str],
    bin_name: &str,
) -> std::ffi::OsString {
    // PATH FIRST, and that ordering is deliberate. An operator (or a test) may put a specific
    // rigctld earliest on PATH — a version pin, a wrapper script, a fixture stand-in — and that
    // intent must outrank Nexus's own guess at common install directories. HAMLIB_SEARCH_DIRS
    // exists for the case PATH has NOTHING, not to second-guess a PATH that already has something.
    // (What is new here is only that the PATH copy must also RUN before it is committed to.)
    if path_has(path_var, bin_name) {
        if runs_ok(std::ffi::OsStr::new(bin_name)) {
            return bin_name.into();
        }
        crate::civ::diag::note(&format!(
            "{bin_name}: the copy first on PATH cannot run (killed by a signal — typically a \
             library it needs is missing or unloadable); trying the package-manager directories"
        ));
    }
    // One directory at a time rather than one `find_in_dirs` call over all of them: the first
    // directory that merely CONTAINS the binary is no longer necessarily the answer, so each
    // candidate has to clear `runs_ok` before the search stops.
    for dir in dirs {
        match find_in_dirs(std::slice::from_ref(dir), bin_name) {
            Some(p) if runs_ok(&p) => return p,
            Some(p) => crate::civ::diag::note(&format!(
                "{bin_name}: {} cannot run — skipping it",
                p.to_string_lossy()
            )),
            None => continue,
        }
    }
    crate::civ::diag::note(&format!(
        "{bin_name}: no runnable copy found on PATH or in {} known install \
         directories — CAT will not start",
        dirs.len()
    ));
    bin_name.into()
}

/// Locate the `rigctld` binary. Prefers one **bundled next to the app** — the
/// Windows installer ships Hamlib under the install dir (with its DLLs), so CAT
/// works with no separate Hamlib install — then whatever `rigctld` the process's own `PATH`
/// already resolves, and only when PATH has NOTHING does it try a handful of common
/// package-manager install directories (see [`HAMLIB_SEARCH_DIRS`]) before giving up and handing
/// `Command` the bare name. Launching the bundled exe by full path lets Windows resolve its
/// co-located DLLs (libhamlib-4.dll etc.) from the exe's own directory.
fn resolve_rigctld() -> std::ffi::OsString {
    #[cfg(all(test, unix))]
    if let Some(p) = RIGCTLD_FOR_TEST.with_borrow(Clone::clone) {
        return p.into_os_string();
    }
    #[cfg(unix)]
    {
        if let Some(p) = find_bundled("rigctld").and_then(|p| bundled_if_runnable("rigctld", p)) {
            return p;
        }
        resolve_hamlib_bin("rigctld")
    }
    #[cfg(not(unix))]
    {
        if let Some(p) = find_bundled("rigctld") {
            return p;
        }
        std::ffi::OsString::from("rigctld")
    }
}

#[cfg(all(test, unix))]
thread_local! {
    /// TESTS ONLY: the `rigctld` this thread launches (its `rigctl` is the one beside it), so a
    /// test can stand one in without touching the `PATH` every other test shares.
    pub(crate) static RIGCTLD_FOR_TEST: std::cell::RefCell<Option<std::path::PathBuf>> =
        const { std::cell::RefCell::new(None) };
}

/// Explain a Hamlib tool that could not be SPAWNED — the per-platform install cure, for
/// whichever of the three binaries Nexus launches: `rigctld` (the CAT daemon), `rigctl`
/// (the baud ladder's one-shot prober) or `rotctld` (the rotator daemon).
///
/// ONE composer on purpose. The first sweep of this defect fixed only `rigctld`
/// (`service::rigctld_launch_failed`, whose doc carries the whole story), and the two
/// sibling binaries kept shipping the pre-fix shape — a raw `No such file or directory
/// (os error 2)` naming no cause and no cure (mac QA audit, 2026-08-17). All three install
/// as ONE package on every platform Nexus targets, so the cure is identical and only the
/// name differs; a per-binary copy is how the next sibling misses the next sweep.
///
/// `NotFound` is the one diagnosable kind and gets the install sentence; every other error
/// keeps the generic wording (installing would not help), and the raw error is kept in all
/// arms — it is what support asks for. Note the tail does NOT say "bundled": nothing is
/// bundled on macOS or in the AppImage, and claiming so sends the operator hunting for a
/// file that was never shipped.
pub fn hamlib_missing_for(mac: bool, tool: &str, e: &std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::NotFound {
        // Nexus SHIPS Hamlib on every platform since 2026-08-24, so reaching this at all means
        // the bundled copy could not be launched either — a different fault from "you never
        // installed it", and the sentence has to say so or it sends the operator to install
        // something they already have. The system-install cure stays as the fallback: it is
        // still the answer for a source build, a distro package, or a bundle whose Hamlib the
        // machine refuses (wrong architecture, noexec mount, security policy).
        if mac {
            return format!(
                "Nexus could not start its own {tool}, and there is no Hamlib {tool} installed \
                 to fall back on. If you built Nexus yourself, the bundled Hamlib may be \
                 missing; otherwise install one with: brew install hamlib, then restart Nexus \
                 (Homebrew is at brew.sh). WSJT-X or a logger working proves only the Hamlib \
                 LIBRARY is there — Nexus needs the {tool} program. ({e})"
            );
        }
        return format!(
            "Nexus could not start its own {tool}, and there is no Hamlib {tool} installed to \
             fall back on. If you built Nexus yourself, the bundled Hamlib may be missing; \
             otherwise on Debian/Ubuntu: sudo apt install libhamlib-utils, then restart Nexus. \
             WSJT-X working proves only the Hamlib LIBRARY is there — Nexus needs the {tool} \
             program. ({e})"
        );
    }
    format!("Could not launch {tool} (Hamlib): {e}")
}

/// [`hamlib_missing_for`] on the platform this binary was compiled for.
pub fn hamlib_missing(tool: &str, e: &std::io::Error) -> String {
    hamlib_missing_for(cfg!(target_os = "macos"), tool, e)
}

/// Build the `rotctld` argument vector — same shape as [`rigctld_args`] minus
/// the network-rig special case (rotators are serial devices to Hamlib).
///
/// `-vvv` for the same reason its rig twin carries it, and the rotator needed it more: Hamlib
/// runs at `RIG_DEBUG_NONE` with no `-v`, so the stderr pipe drains an empty stream. rotctld
/// does print its FATAL `rot_open` failure without any flag ("serial_open: serial port COM99
/// does not exist / IO error", measured on the bundled 4.7.1) — but the commonest rotator fault
/// is not a failed open, it is a port that opened and a controller that never answered, which
/// is the `RIG_DEBUG_WARN` level `-vvv` buys. That is exactly the wrong-baud case this batch is
/// about, and it is the one Hamlib can name and we cannot.
pub fn rotctld_args(model: u32, port: &str, baud: u32, tcp_port: u16) -> Vec<String> {
    let mut args = vec!["-vvv".to_string(), "-m".to_string(), model.to_string()];
    if !port.is_empty() {
        args.push("-r".to_string());
        args.push(port.to_string());
        args.push("-s".to_string());
        args.push(baud.to_string());
        if let Some(conf) = rotctld_link_conf(model) {
            args.push("-C".to_string());
            args.push(conf.to_string());
        }
    }
    // Loopback-only, same defect class as rigctld_args: the wildcard default exposed
    // rotator control to the LAN. Every consumer of this daemon is on this machine.
    args.push("-T".to_string());
    args.push("127.0.0.1".to_string());
    args.push("-t".to_string());
    args.push(tcp_port.to_string());
    args
}

/// The serial timing the integrated rotctld runs a backend with, where Hamlib's own is too
/// short for a controller reached across a network: `-C timeout=1000,retry=1`.
///
/// ⭐ **Why (2026-11-03, a tester's GS-232A and GS-232B rotators "losing connection" over the
/// internet).** Hamlib gives the EasyComm (2xx), GS-232 (6xx) and SPID (9xx) backends a 200–400 ms
/// serial timeout and three retries, sized for a cable. Behind a serial-over-IP redirector, or a
/// controller's own network port in the Port box, the controller's answer arrives a round trip
/// later. Measured against rotctld 4.6.5's GS-232B backend on a pseudo-terminal whose stand-in
/// answers `C2` late: past a 400 ms round trip each read times out, flushes and writes `C2` again,
/// and the late answers then land on LATER reads — a read returns the answer to an earlier `C2`,
/// so the position runs a read behind, and the controller is sent up to three-quarters more
/// commands than Nexus asked for. With a 1 000 ms timeout every read up to an 800 ms round trip
/// got its own answer, one `C2` each.
///
/// Safe on a cable: a controller that answers in tens of milliseconds never reaches either
/// number. What changes there is only how long a controller that is OFF takes to be called
/// silent: `(1 + 1) × (1 000 + post_write_delay)`, 2.1 s for a GS-232 and 2.6 s for a SPID,
/// against Hamlib's 1.8 s and 2.8 s (on the backends that use the retry, below); Nexus's read
/// deadline covers both (`rotator.rs`).
///
/// ⚠️ **The `retry` half reaches only some of these backends** (read in Hamlib's source): the
/// `gs232a.c`/`gs232b.c` models (601, 603, 605, 606 and their axis variants 609–612) and the SPIDs
/// use the port's retry; EasyComm's transaction takes its retry from the model's own caps and does
/// not retry a failed read at all; and the `gs232.c` family (602 GS-232 Generic, 604, 607, 608) sets
/// the port's retry to 0 on its first position read. For those two only the timeout changes, and
/// that is the half that helps: a dead GS-232 Generic is called silent after 1.0 s instead of 0.4 s.
/// (Edge: a 602 that answers without a carriage return is switched by Hamlib to three retries, and
/// with the 1 s timeout a dead read there takes 4 s, past Nexus's 3 s read deadline: a miss, which
/// the grace absorbs.)
///
/// One retry, not three, where it applies, because three would make a dead controller's budget
/// 4.2 s, past every tick that waits on it. Measured with 15 % of the answers lost and a jittered 240–980 ms round
/// trip, this missed one read in twenty, which the Rotor pane's grace and the pass's miss limit
/// both absorb.
///
/// Only these three families: every other curated backend already waits 1 000 ms or more
/// (rotorez 1 500, M2 1 000, Prosistel 3 000), and `-C timeout` would SHORTEN it. The dummy
/// (model 1) and the PstRotatorAz link have no serial line at all, and with no port there is no
/// serial line to time.
pub fn rotctld_link_conf(model: u32) -> Option<&'static str> {
    matches!(model / 100, 2 | 6 | 9).then_some("timeout=1000,retry=1")
}

/// The bundled `rotctld` (ships beside rigctld in the Hamlib bundle), then the same
/// [`HAMLIB_SEARCH_DIRS`] fallback, then PATH — same resolution as [`resolve_rigctld`].
fn resolve_rotctld() -> std::ffi::OsString {
    #[cfg(unix)]
    {
        if let Some(p) = find_bundled("rotctld").and_then(|p| bundled_if_runnable("rotctld", p)) {
            return p;
        }
        resolve_hamlib_bin("rotctld")
    }
    #[cfg(not(unix))]
    {
        if let Some(p) = find_bundled("rotctld") {
            return p;
        }
        std::ffi::OsString::from("rotctld")
    }
}

/// The diagnostic log's line for a rotctld spawn. The log is built to be sent to a stranger, so a
/// network address in the Port box goes in masked (`rotator::mask_port`); a serial port stays.
fn rotctld_spawn_line(model: u32, port: &str, baud: u32, tcp_port: u16, bin: &str) -> String {
    crate::rotator::mask_port(
        &format!(
            "rotctld for model {model} on {} @ {baud} baud (tcp {tcp_port}) — {bin}",
            if port.is_empty() { "(NO PORT)" } else { port },
        ),
        port,
    )
}

/// Spawn `rotctld` for a ROTATOR `model` on `port`@`baud`, listening on
/// `tcp_port` — the rotator twin of [`spawn_rigctld`], with the same
/// kill-on-drop + Windows job-object lifetime guarantees (reuses
/// [`RigctldProc`]; the handle is daemon-agnostic).
pub fn spawn_rotctld(
    model: u32,
    port: &str,
    baud: u32,
    tcp_port: u16,
) -> std::io::Result<RigctldProc> {
    let args = rotctld_args(model, port, baud, tcp_port);
    let rot_bin = resolve_rotctld();
    tempo_core::applog::info(
        "proc",
        &rotctld_spawn_line(model, port, baud, tcp_port, &rot_bin.to_string_lossy()),
    );
    let mut cmd = tempo_core::process::command(rot_bin);
    cmd.args(&args);
    // ⭐ CAPTURE THE ROTATOR DAEMON'S STDERR, which used to be thrown away. rotctld EXITS when
    // it cannot open the port (measured on the bundled 4.7.1: `-r COM99` → "serial_open: serial
    // port COM99 does not exist / IO error", then gone — unlike rigctld, which stays up because
    // "the rig may be powered off"). Nexus logged "rotctld launched" for that, and the operator
    // was left with a rotator that never answered and nothing anywhere naming a cause. Hamlib
    // knew: wrong model, bad port, port busy, refused baud — all of it goes here.
    cmd.stderr(Stdio::piped());
    let mut child = cmd.spawn()?;
    let said = drain_stderr(&mut child, "rotctld");
    #[cfg(windows)]
    let job = crate::proc_util::assign_kill_on_close_job(&child);
    // Unix stand-in for the job object: record the spawn so a crash/force-quit/wedged
    // quit cannot orphan the daemon past the next launch (see [`orphan_ledger`]).
    #[cfg(unix)]
    crate::proc_util::orphan_ledger::record(child.id(), "rotctld");
    Ok(RigctldProc {
        child,
        said,
        tag: "rotctld",
        port: tcp_port,
        exit_logged: false,
        lines_up: LinesUp::default(), // its lines are nobody's keying line
        #[cfg(windows)]
        job,
    })
}

/// Drain a daemon's piped stderr on a detached thread into the ring [`RigctldProc::said`] reads,
/// and into the CI-V diagnostic. The thread ends when the daemon exits.
///
/// ONE drain for both daemons, on purpose. It was written inline for `rigctld` and `rotctld`
/// got none at all, which is how a rotator daemon that exits 27 ms after launch was reported as
/// "launched" for two releases — the same shape as the `hamlib_missing_for` sweep that fixed
/// only rigctld and left its two sibling binaries behind (mac QA audit, 2026-08-17).
///
/// `note` is a cheap relaxed load when logging is off, so this idles for free.
fn drain_stderr(child: &mut Child, tag: &'static str) -> Arc<Mutex<Said>> {
    let said = Arc::new(Mutex::new(Said::default()));
    if let Some(stderr) = child.stderr.take() {
        let sink = Arc::clone(&said);
        std::thread::Builder::new()
            .name(format!("{tag}-stderr"))
            .spawn(move || {
                let mut reader = std::io::BufReader::new(stderr);
                let mut raw = Vec::new();
                loop {
                    raw.clear();
                    // `read_until`, not `lines()`: a line Hamlib fills with the RIG's own bytes
                    // is not UTF-8, and `lines().map_while(Result::ok)` ended the whole drain
                    // there. See [`said_line`] — that line is the wrong-baud diagnosis.
                    match reader.read_until(b'\n', &mut raw) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let Some(line) = said_line(&raw) else {
                        continue;
                    };
                    crate::civ::diag::note(&format!("{tag}: {line}"));
                    if let Ok(mut q) = sink.lock() {
                        q.push(line);
                    }
                }
            })
            .ok();
    }
    said
}

/// Every `ptt_type` token Hamlib can report, split by whether it names a serial control line.
/// This is Hamlib's OWN vocabulary, printed on the `Combo:` line of every `--show-conf` dump
/// (`conf.c` `frontend_get_conf` `TOK_PTT_TYPE` is what writes the value; the combo list is its
/// mirror). Both halves are pinned so the parser can check that it recognises the WHOLE
/// vocabulary, not just the value it was handed — a Hamlib that added a third serial-line PTT
/// type would otherwise read as "not a line" and kill CAT on it.
const PTT_TOKENS_NOT_A_LINE: [&str; 7] = [
    "RIG",
    "RIGMICDATA",
    "Parallel",
    "CM108",
    "GPIO",
    "GPION",
    "None",
];
/// The `serial_handshake` tokens that leave RTS free for us, and the one that does not.
/// Same allow-list discipline: read the other way ("not Hardware"), a renamed or added token
/// in some future Hamlib would read as safe and kill CAT on every hardware-handshake rig.
const HANDSHAKE_RTS_FREE: [&str; 2] = ["None", "XONXOFF"];
const HANDSHAKE_RTS_TAKEN: [&str; 1] = ["Hardware"];

/// Which control lines Hamlib will accept a `<line>_state` for on `model`, asked of the very
/// `rigctld` we are about to launch, with the very `-P` we are about to pass.
///
/// **The oracle, and why it is `--show-conf` and not `--dump-caps`.** `rigctld -m <n> -u` prints
/// `PTT type: None` for all 309 models and always has: `rigctld.c:569` assigns
/// `my_rig->caps->ptt_type = ptt_type` — the command line's value, defaulting to `RIG_PTT_NONE` —
/// **before** `dumpcaps` runs at `rigctld.c:683`, and `dumpcaps.c:123` prints that clobbered
/// field. (`rigctl` has the identical clobber at `rigctl.c:512`.) So the caps dump is
/// structurally blind to the very thing refusal #1 tests, and reading `ctrl=` out of it can only
/// ever see refusal #2.
///
/// `rigctld -m <n> -L` (`--show-conf`) instead runs at `rigctld.c:668` — after `-P` has been
/// applied to `PTTPORT(rig)->type.ptt` at `:617`, before `rig_open` — and prints
/// `rig_get_conf2` values. `TOK_PTT_TYPE` there reads `pttp->type.ptt` (`conf.c:1117`), which is
/// **the exact field `rig_open`'s refusal tests**, seeded from `caps->ptt_type` in `rig_init`
/// (`rig.c:804`) and untouched by the clobber. `serial_handshake` likewise reads
/// `rp->parm.serial.handshake`, the exact field refusal #2 tests. One 27 ms invocation, exit 0,
/// no port opened (`-L` exits immediately when no `-r` was given, `rigctld.c:670-674`; NOT on
/// Hamlib 4.5.5, which keeps running, see [`daemon_dump`]).
///
/// Observed against the bundled 4.7.1: model 1007 (FT-757GXII) → `ptt_type … Value: DTR`;
/// model 1031 (FT-980) → `Value: RTS`; 3073/1042/1/2 → `Value: RIG`/`RIGMICDATA`;
/// 1042 (FTDX-10) → `serial_handshake … Value: Hardware`; models 1 and 2 have no serial conf
/// params at all.
///
/// Getting no whole dump never means "touch nothing" on a port with lines to hold: a tool that
/// would not start or could not say refuses the launch ([`settable_or_refusal`]).
///
/// ⚠️ Be precise about *partial* failure, because the claim this replaced ("any failure yields
/// the default") was not true of it. The two lines are decided INDEPENDENTLY, and each `true`
/// needs only its own proof: a dump whose `serial_handshake` is missing or unrecognised still
/// returns `dtr: true` if `dtr_state` is offered and `ptt_type` reads as something other than
/// DTR. That is correct rather than a leak — the handshake refusal is RTS-only
/// (`rig.c:1241-1249` tests `rts_state`) — but it means "unreadable" is a per-line question,
/// not a whole-dump one. What is guaranteed is the direction: no `true` is ever produced
/// without the specific evidence that line needs.
fn settable_lines_for(model: u32, ptt_line: Option<crate::rig::SerialLine>) -> ShowConf {
    let model = model.to_string();
    let mut args = vec!["-m", model.as_str(), "-L"];
    // Ask with the SAME keying override we are about to launch with, so the answer is the
    // effective `pttp->type.ptt` and not the backend default it may be overriding.
    if let Some(line) = ptt_line {
        args.push("-P");
        args.push(ptt_type_token(line));
    }
    let rigctld = resolve_rigctld();
    ask_show_conf(
        &rigctl_beside(rigctld.clone()),
        &rigctld,
        &args,
        DUMP_BUDGET,
    )
}

/// The `-L` show-conf dump for a caller that only reads it (the baud ladder's `civaddr` and its
/// sweep refusal), through the one [`ask_show_conf`], so no `-L` anywhere is asked without
/// [`NO_SUCH_RIG`]. `None` for anything but a whole dump; every such caller reads that as
/// "claim nothing".
pub(crate) fn show_conf_dump(args: &[&str]) -> Option<String> {
    let rigctld = resolve_rigctld();
    match ask_show_conf(&rigctl_beside(rigctld.clone()), &rigctld, args, DUMP_BUDGET) {
        ShowConf::Dump(d) => Some(d),
        ShowConf::Unanswered(_) | ShowConf::Unconfirmable => None,
    }
}

// A door for tests only: a shipped build runs nothing between the capability ask and the launch.
#[cfg(all(feature = "test-util", not(debug_assertions)))]
compile_error!("`test-util` is test support: a release build must not turn it on");

/// TESTS ONLY: run once in [`spawn_rigctld`], right after the capability ask returns and before
/// its answer is read, the binary resolved and the daemon launched
/// ([`set_after_capability_ask`]).
#[cfg(feature = "test-util")]
static AFTER_CAPABILITY_ASK: std::sync::OnceLock<fn()> = std::sync::OnceLock::new();

/// TESTS ONLY (`test-util`): have [`spawn_rigctld`] call `after` each time its capability ask
/// returns, before anything reads the answer, resolves the binary or launches. The no-tool-
/// could-start test ends its busy window there, so the ask meets a busy tool on every try and
/// the launch a free one: a launch that went ahead without the holds would then really start.
/// Set once per process; a second call is ignored.
#[cfg(feature = "test-util")]
#[doc(hidden)]
pub fn set_after_capability_ask(after: fn()) {
    let _ = AFTER_CAPABILITY_ASK.set(after);
}

/// What asking this Hamlib for its `-L` show-conf dump came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ShowConf {
    /// A whole dump ([`whole_dump`]).
    Dump(String),
    /// Neither `rigctl` nor `rigctld` could be started; the kind is `rigctld`'s (the binary the
    /// daemon launch would run). This Hamlib has not said whether it will hold the lines either,
    /// so the launch is refused on a port with lines to hold ([`settable_or_refusal`]). It used to
    /// claim nothing and leave the daemon's own launch to report the binary, which opened the port
    /// with no hold whenever that launch then succeeded (a tool kept from starting for a moment by
    /// resources or an antivirus lock).
    Unanswered(std::io::ErrorKind),
    /// A tool ran and gave no whole dump (it overran the budget, was killed by a signal, or
    /// printed something short of the serial block's end): this Hamlib cannot say whether it
    /// will hold the lines. The launch is refused on a port with lines to hold
    /// ([`HoldsUnconfirmed`]).
    Unconfirmable,
}

/// A path no open can reach: a directory in `/dev` that does not exist, which only root could
/// make, so it cannot be planted as a link to a real port. EVERY show-conf ask points the rig
/// (and its PTT, which defaults to the rig's path) at it ([`ask_show_conf`]).
pub(crate) const NO_SUCH_RIG: &str = "/dev/nexus-no-such-rig/rig";

/// Is this `-L` output a WHOLE dump, one a parse may read an absence from?
///
/// The real truncation guard is the caller's: only a process that EXITED by a status is read
/// ([`ask_show_conf`]), and an exited process has flushed everything it printed. This adds two
/// presence checks on top. `async` is a frontend parameter every Hamlib here prints for every model
/// (4.5.4, 4.5.5, 4.6.5, 4.7.1; models 1, 2, 1042, 3073): it is the frontend block's LAST on 4.5.x,
/// but not on 4.6.5 and 4.7.1, where `tuner_control_pathname` through `client` follow it, so it
/// proves the frontend block got that far, not that it ended. And a serial backend's block runs
/// from `serial_speed` to `dtr_state`, so when the block started, its last parameter must be there
/// too: a dump cut inside it would otherwise read as "no lines to hold" and drop the holds.
pub(crate) fn whole_dump(dump: &str) -> bool {
    let has = |name: &str| dump.lines().any(|l| l.starts_with(&format!("{name}:")));
    has("async") && (!has("serial_speed") || has("dtr_state"))
}

/// Ask this Hamlib for its `-L` show-conf dump, the ONE way Nexus does: `rigctl` first, `rigctld`
/// only if there is no `rigctl` to run, and both with `-r` [`NO_SUCH_RIG`].
///
/// ⚠️ THE `-r` IS THE POINT. Asked with no `-r`, a Hamlib may OPEN the rig's default port, a real
/// serial device, with no line held. Observed at `-vvvvv` (`serial_open(/dev/ttyS0)` after the
/// dump): `rigctld -L` AND `rigctl -L` on 4.5.4 and 4.5.5, and `rigctl -L` on 4.6.5 and on the
/// bundled 4.7.1; only 4.6.5's and 4.7.1's `rigctld -L` open nothing. A `rigctl` retries for up to
/// 2 s; a 4.5.x `rigctld` retries for the whole budget and then stays up as a daemon. On a station with a keying interface on that port
/// (COM1, a Raspberry Pi's serial port) that open could key the radio, on every CAT open. Pointed
/// at [`NO_SUCH_RIG`], the only open tried is that path, which fails "no such file".
///
/// `rigctl` goes first because it EXITS on every Hamlib here (4.5.4 and 4.5.5 with status 2 after
/// the failed open, about 2 s; 4.6.5 and 4.7.1 in about 0.5 s), where a 4.5.x `rigctld -L` never
/// does. Both come from ONE Hamlib: the callers pass the `rigctl` beside the `rigctld` that will run
/// ([`rigctl_beside`]). Any
/// exit by a status counts, as long as the dump is whole ([`whole_dump`]): an exited process has
/// flushed what it printed. A tool still running at the budget is killed and reaped; one killed
/// by a signal, or short of the dump's end, gives [`ShowConf::Unconfirmable`].
pub(crate) fn ask_show_conf(
    rigctl: &std::ffi::OsStr,
    rigctld: &std::ffi::OsStr,
    args: &[&str],
    budget: std::time::Duration,
) -> ShowConf {
    let mut unrunnable = std::io::ErrorKind::NotFound;
    for (tool, bin) in [("rigctl", rigctl), ("rigctld", rigctld)] {
        tempo_core::applog::info(
            "proc",
            &format!("run {tool} {} -r {NO_SUCH_RIG}", args.join(" ")),
        );
        let mut cmd = tempo_core::process::command(bin);
        cmd.args(args).args(["-r", NO_SUCH_RIG]);
        // ⚠️ "COULD NOT START RIGHT NOW" IS NOT "MISSING" (`proc_util::runs_ok_within` has the
        // whole story). ETXTBSY lasts while any process holds the binary open for writing, and a
        // fork in another thread between a write and its close is enough; EAGAIN and EINTR pass
        // too. Read as missing, a busy `rigctl` would hand the ask to `rigctld`, which a 4.5.x
        // Hamlib never exits from. So those three are retried a few times, briefly, as there;
        // one still busy after that falls through as before.
        let mut outcome = run_within(&mut cmd, budget);
        for _ in 0..5 {
            let Bounded::Unrunnable(
                std::io::ErrorKind::ExecutableFileBusy
                | std::io::ErrorKind::WouldBlock
                | std::io::ErrorKind::Interrupted,
            ) = outcome
            else {
                break;
            };
            std::thread::sleep(std::time::Duration::from_millis(50));
            outcome = run_within(&mut cmd, budget);
        }
        match outcome {
            // Missing: the other tool may be there.
            Bounded::Unrunnable(kind) => {
                unrunnable = kind;
                continue;
            }
            Bounded::Exited {
                code: Some(_),
                stdout,
            } if whole_dump(&stdout) => return ShowConf::Dump(stdout),
            outcome => {
                tempo_core::applog::warn(
                    "proc",
                    &format!(
                        "{tool} {} gave no whole show-conf dump ({}): this Hamlib cannot \
                         confirm the RTS/DTR holds",
                        args.join(" "),
                        match outcome {
                            Bounded::Overran => "still running at the budget",
                            _ => "it ended short of the dump",
                        }
                    ),
                );
                return ShowConf::Unconfirmable;
            }
        }
    }
    ShowConf::Unanswered(unrunnable)
}

/// The lines Hamlib will accept, or the launch error when it cannot say and there is something
/// to hold. `want` is the wish after [`holds_for_port`], so a virtual port (no lines) and an
/// operator who chose Untouched for every line have nothing to confirm and are never refused.
///
/// ⚠️ TRANSMIT SAFETY: no answer is never "claim nothing" on a port with lines to hold. A tool
/// that could not be STARTED ([`ShowConf::Unanswered`]) is refused exactly like one that ran and
/// could not say ([`ShowConf::Unconfirmable`]), because the daemon launch right after it may well
/// start, and would then open the port with the driver's default lines (raised on Linux). The
/// one difference is the words: a binary that is not there at all fails as the daemon launch
/// itself would (`NotFound`, so the operator gets the install sentence,
/// [`hamlib_missing_for`]); anything else is [`HoldsUnconfirmed`] ("try again").
pub(crate) fn settable_or_refusal(
    conf: ShowConf,
    want: &ControlLines,
) -> std::io::Result<SettableLines> {
    let nothing_to_hold = want.rts == LineState::Untouched
        && want.dtr == LineState::Untouched
        && want.keying_line == LineState::Untouched;
    match conf {
        ShowConf::Dump(d) => Ok(parse_settable_lines(&d)),
        _ if nothing_to_hold => Ok(SettableLines::default()),
        ShowConf::Unanswered(std::io::ErrorKind::NotFound) => Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "neither rigctl nor rigctld could be found",
        )),
        ShowConf::Unanswered(_) | ShowConf::Unconfirmable => Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            HoldsUnconfirmed,
        )),
    }
}

/// Run the daemon binary as a ONE-SHOT `-u` dump-caps and hand back its stdout. Opens no port
/// (observed at `-vvvvv` on 4.5.5 and 4.6.5: no `serial_open` at all) and keys nothing.
///
/// ⚠️ NOT for `-L`. A show-conf dump goes through [`ask_show_conf`] / [`show_conf_dump`], the only
/// ask that points the rig at [`NO_SUCH_RIG`]: a bare `-L` can open the default serial port.
///
/// **This is the shape every "ask, do not tabulate" answer in Nexus takes.** A fact read out of
/// the operator's OWN Hamlib cannot go stale the way a table transcribed from a manual does —
/// which is the whole lesson of the baud-entry rounds. `None` on a missing binary, a non-zero
/// exit, or output we cannot read; every caller turns that into "claim nothing".
///
/// ⚠️ BOUNDED, because "print and exit" is not true of every Hamlib. Hamlib 4.5.5 (Ubuntu
/// 24.04's `libhamlib-utils`) prints the `-L` dump and then carries on as a daemon on its default
/// port, listening on every address (observed: `0.0.0.0:4532`, no exit after 6 s; `-u` and
/// `--version` do exit there, and 4.6.5 and 4.7.1 exit 0 on all three). Waited on without a
/// bound, that blocked every CAT open on such a Hamlib forever. So the dump gets
/// [`DUMP_BUDGET`], and a child still running then is killed and reaped (never left holding a
/// port) and answers `None`. Its partial stdout is not read: a daemon that never exits never
/// flushes, so what arrived is a truncated dump.
pub(crate) fn daemon_dump(args: &[&str]) -> Option<String> {
    debug_assert!(
        !args.contains(&"-L"),
        "a show-conf dump goes through ask_show_conf"
    );
    tempo_core::applog::info("proc", &format!("run rigctld {}", args.join(" ")));
    // No console window, same as the daemon itself (Nexus is a GUI app).
    let mut cmd = tempo_core::process::command(resolve_rigctld());
    cmd.args(args);
    let out = match run_within(&mut cmd, DUMP_BUDGET) {
        Bounded::Exited {
            code: Some(0),
            stdout,
        } => Some(stdout),
        _ => None,
    };
    if out.is_none() {
        tempo_core::applog::warn(
            "proc",
            &format!(
                "rigctld {} gave no answer within {} s (an older Hamlib keeps running after \
                 -L); claiming nothing from it",
                args.join(" "),
                DUMP_BUDGET.as_secs()
            ),
        );
    }
    out
}

/// How long a one-shot dump may take. A healthy one is tens of milliseconds; the margin is for
/// a first launch that an antivirus scans on Windows, where a dump lost to the budget would cost
/// the line holds (every caller reads `None` as "claim nothing").
const DUMP_BUDGET: std::time::Duration = std::time::Duration::from_secs(10);

/// How a bounded one-shot run ended.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Bounded {
    /// It ended by itself. `code` is its exit status, `None` when a signal ended it (then stdout
    /// may be cut short). With a status, stdout is whole: the child flushed it.
    Exited { code: Option<i32>, stdout: String },
    /// Still running at the budget: killed and reaped.
    Overran,
    /// It could not be started, and why.
    Unrunnable(std::io::ErrorKind),
}

/// Run `cmd` to completion within `budget`. A child still running at the deadline is killed
/// and reaped ([`Bounded::Overran`]). stdout is drained on its own thread so a large dump cannot
/// block the child on a full pipe.
pub(crate) fn run_within(cmd: &mut Command, budget: std::time::Duration) -> Bounded {
    use std::io::Read;
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => return Bounded::Unrunnable(e.kind()),
    };
    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Bounded::Unrunnable(std::io::ErrorKind::Other);
    };
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let deadline = std::time::Instant::now() + budget;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                // The reader is not joined: anything the child left holding the pipe would hold
                // this wait too. It ends on its own when the pipe closes.
                return Bounded::Overran;
            }
        }
    };
    let out = reader.join().unwrap_or_default();
    Bounded::Exited {
        code: status.code(),
        stdout: String::from_utf8_lossy(&out).into_owned(),
    }
}

/// The `rigctl` companion binary, resolved exactly like [`resolve_rigctld`]: bundled beside the
/// app first (the Windows installer ships the whole Hamlib tool set together), then `PATH`.
///
/// Used by the baud ladder, which needs ONE read from a rig at ONE rate and then to be gone —
/// a one-shot CLI, not a daemon holding a TCP port. Both binaries ship in the same Hamlib
/// package on every platform Nexus targets, so if `rigctld` is present `rigctl` is too.
///
/// Gated on `serial` because its one caller is (`baud_ladder::rigctl_read`); without the gate the
/// headless `cargo clippy --workspace --all-targets -- -D warnings` CI job fails it as dead code.
/// The show-conf dump does NOT use it: it asks the `rigctl` beside the `rigctld` that will run
/// ([`rigctl_beside`]), so the dump and the daemon are one Hamlib.
#[cfg(feature = "serial")]
pub(crate) fn resolve_rigctl() -> std::ffi::OsString {
    #[cfg(unix)]
    {
        if let Some(p) = find_bundled("rigctl").and_then(|p| bundled_if_runnable("rigctl", p)) {
            return p;
        }
        resolve_hamlib_bin("rigctl")
    }
    #[cfg(not(unix))]
    {
        if let Some(p) = find_bundled("rigctl") {
            return p;
        }
        std::ffi::OsString::from("rigctl")
    }
}

/// The `rigctl` from the SAME Hamlib as `rigctld` (as [`resolve_rigctld`] returned it), so the
/// show-conf dump Nexus reads and the daemon it then launches are one Hamlib: a dump from one
/// version deciding the `-C` options handed to another is how a hold gets lost or refused.
///
/// A path (`/usr/bin/rigctld`, a bundled `…/resources/hamlib/rigctld.exe`) gives the `rigctl` in
/// its directory. A bare `rigctld` (found on `PATH`) gives the `rigctl` in the first `PATH`
/// directory that holds `rigctld` (the one a bare launch runs), never an earlier directory that
/// happens to hold only a `rigctl`. Anything else is returned unchanged.
pub(crate) fn rigctl_beside(rigctld: std::ffi::OsString) -> std::ffi::OsString {
    rigctl_beside_in(rigctld, &std::env::var_os("PATH").unwrap_or_default())
}

/// [`rigctl_beside`] with `PATH` as a parameter, for the test.
fn rigctl_beside_in(rigctld: std::ffi::OsString, path_var: &std::ffi::OsStr) -> std::ffi::OsString {
    let p = std::path::PathBuf::from(&rigctld);
    let client = match p.file_name().and_then(|f| f.to_str()) {
        Some("rigctld") => "rigctl",
        Some("rigctld.exe") => "rigctl.exe",
        _ => return rigctld,
    };
    let dir = match p.parent().filter(|d| !d.as_os_str().is_empty()) {
        Some(d) => Some(d.to_path_buf()),
        None => std::env::split_paths(path_var)
            .find(|d| d.join(&p).is_file() || d.join(format!("{}.exe", p.display())).is_file()),
    };
    match dir {
        Some(d) => d.join(client).into_os_string(),
        None => p.with_file_name(client).into_os_string(),
    }
}

/// One conf parameter out of a `rigctld --show-conf` dump, as `(value, combo tokens)`.
///
/// The shape is fixed by `rigctl_parse.c` `print_conf_list`: a `<name>: "<tooltip>"` line, then
/// `\tDefault: <d>, Value: <v>`, then for a `RIG_CONF_COMBO` a `\tCombo: a, b, c` line.
/// `None` when the parameter is absent — which is itself load-bearing: Hamlib offers the serial
/// parameters only for `RIG_PORT_SERIAL` (`rig_confparam_lookup`), so their ABSENCE is how a
/// network or device backend is recognised, with no port-type string to parse.
pub(crate) fn conf_param<'a>(dump: &'a str, name: &str) -> Option<(&'a str, Vec<&'a str>)> {
    let mut lines = dump.lines();
    lines.find(|l| l.starts_with(name) && l[name.len()..].starts_with(':'))?;
    // `rfind` not `find`: a Default can itself contain ", Value: " (a pathname could), and the
    // real value is always the LAST such split.
    let value = lines.next()?.rsplit_once(", Value: ")?.1.trim();
    let combo = lines
        .next()
        .and_then(|l| l.trim_start().strip_prefix("Combo: "))
        .map(|c| c.split(", ").map(str::trim).collect())
        .unwrap_or_default();
    Some((value, combo))
}

/// Read one conf parameter as a member of a pinned, fully-enumerated vocabulary.
///
/// Returns `Some(value)` only when Hamlib printed a vocabulary at all, **every** token in it is
/// one we classify, AND the current value is too. A vocabulary that has grown, been reworded, or
/// stopped being printed — the three things a Hamlib bump does — comes back `None`, which every
/// caller turns into "say nothing about this line". That is the whole guard against the
/// enumeration going stale: it is checked against the operator's own Hamlib, at every connect,
/// not against a table written here.
fn known_conf_value<'a>(dump: &'a str, name: &str, vocabulary: &[&str]) -> Option<&'a str> {
    let (value, combo) = conf_param(dump, name)?;
    // An ABSENT combo is a failure, not a pass: without the vocabulary we cannot tell a token we
    // classify from one that merely has not been added yet, and this is the only guard that
    // notices a Hamlib change on its own.
    if combo.is_empty() || !combo.iter().all(|t| vocabulary.contains(t)) {
        return None;
    }
    vocabulary.contains(&value).then_some(value)
}

/// Does a `rigctld -L` dump PROVE the backend's serial handshake leaves RTS free — `None` or
/// `XONXOFF`, read through the pinned vocabulary ([`known_conf_value`])? An unreadable dump, a
/// missing parameter, an unrecognised value or a vocabulary that has grown all prove nothing,
/// so they are `false`: the caller that needs RTS held down fails closed on them.
pub(crate) fn dump_proves_rts_free(show_conf: &str) -> bool {
    let vocabulary: Vec<&str> = HANDSHAKE_RTS_FREE
        .iter()
        .chain(HANDSHAKE_RTS_TAKEN.iter())
        .copied()
        .collect();
    known_conf_value(show_conf, "serial_handshake", &vocabulary)
        .is_some_and(|h| HANDSHAKE_RTS_FREE.contains(&h))
}

/// Read a `rigctld --show-conf` dump: which lines Hamlib will accept a `<line>_state` for.
///
/// Every `true` here is positive proof from the dump; everything else — a missing parameter, an
/// unreadable value, a vocabulary token we do not recognise — is `false`, which means 1.0.1.
fn parse_settable_lines(show_conf: &str) -> SettableLines {
    // Hamlib offers `rts_state`/`dtr_state` only for a serial backend, so their presence IS the
    // serial test. Absent → nothing to say (and the flags would be inert noise: rigctld would
    // just log "no such token as 'rts_state'").
    let rts_offered = conf_param(show_conf, "rts_state").is_some();
    let dtr_offered = conf_param(show_conf, "dtr_state").is_some();
    if !rts_offered && !dtr_offered {
        return SettableLines::default();
    }
    // Refusal #1: the keying line. Read from `pttp->type.ptt`, the exact field `rig_open` tests.
    let mut ptt_vocabulary = PTT_TOKENS_NOT_A_LINE.to_vec();
    ptt_vocabulary.push(ptt_type_token(crate::rig::SerialLine::Rts));
    ptt_vocabulary.push(ptt_type_token(crate::rig::SerialLine::Dtr));
    let Some(ptt) = known_conf_value(show_conf, "ptt_type", &ptt_vocabulary) else {
        return SettableLines::default();
    };
    // Refusal #2: RTS on a hardware-handshake backend. Read from `rp->parm.serial.handshake`,
    // the exact field `rig_open` tests — not the `ctrl=` string dumpcaps derives from it.
    let handshake_vocabulary: Vec<&str> = HANDSHAKE_RTS_FREE
        .iter()
        .chain(HANDSHAKE_RTS_TAKEN.iter())
        .copied()
        .collect();
    let handshake = known_conf_value(show_conf, "serial_handshake", &handshake_vocabulary);
    let rts_free = handshake.is_some_and(|h| HANDSHAKE_RTS_FREE.contains(&h));
    let not_keying_rts = ptt != ptt_type_token(crate::rig::SerialLine::Rts);
    SettableLines {
        rts: rts_offered && rts_free && not_keying_rts,
        dtr: dtr_offered && ptt != ptt_type_token(crate::rig::SerialLine::Dtr),
        // Positively Hardware, not merely "not free": an unreadable or unrecognised handshake
        // is the stale-vocabulary case, and the whole discipline here is that such a case
        // claims nothing. Overriding on a token we could not classify would be guessing with
        // someone's flow control.
        rts_taken_by_handshake: rts_offered
            && not_keying_rts
            && handshake.is_some_and(|h| HANDSHAKE_RTS_TAKEN.contains(&h)),
        // The #200 collision — the same positive-Hardware test, on the keyed side of
        // `not_keying_rts`. `rts_offered` keeps it serial-only, same as everything above.
        keying_rts_on_hardware_handshake: rts_offered
            && !not_keying_rts
            && handshake.is_some_and(|h| HANDSHAKE_RTS_TAKEN.contains(&h)),
    }
}

/// Spawn `rigctld` for `model` on `serial_port`@`baud`, listening on
/// `tcp_port`. Returns a kill-on-drop handle. Uses the bundled Hamlib if present
/// (see [`resolve_rigctld`]), otherwise a `rigctld` on `PATH`.
///
/// `want` is the operator's per-line control-line choice ([`ControlLines`]); it is narrowed
/// to what this rig's Hamlib will actually accept before anything is emitted.
/// What a rigctld found on the process list says it is serving.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ServedRig {
    /// Hamlib model from `-m`. `None` if the daemon was launched without one.
    pub model: Option<u32>,
    /// Serial device (or network address) from `-r` — the fact that separates two IDENTICAL rigs.
    pub device: Option<String>,
}

impl ServedRig {
    /// A phrase for an operator-facing sentence: what this daemon is actually driving.
    pub fn describe(&self) -> String {
        match (self.model, &self.device) {
            (Some(m), Some(d)) => format!("Hamlib model {m} on {d}"),
            (Some(m), None) => format!("Hamlib model {m}"),
            (None, Some(d)) => format!("a rig on {d}"),
            (None, None) => "an unidentified rig".to_string(),
        }
    }
}

/// Run `cmd` and capture its stdout, giving up after `timeout`.
///
/// ⚠️ READS AND WAITS TOGETHER, and that is the whole point of it existing. The obvious shape —
/// spawn, poll `try_wait` to a deadline, then read stdout — DEADLOCKS on any command whose output
/// exceeds the ~64 KB pipe buffer: the child blocks writing, never exits, and the deadline kills
/// it. The caller then gets `None` and reads it as "nothing to find".
///
/// That is not hypothetical. `daemon_serving_port` shipped with exactly that shape and answered
/// `None` for EVERY port on a live station — `ps -axo command=` runs well past 64 KB there — so
/// the crossed-CAT guard silently never fired while all of its unit tests passed, because they
/// exercise the parser and this is what feeds it.
///
/// `output()` drains the pipes while it waits; the bound lives on the receive, so a wedged child
/// still cannot hold up a rig open (the thread is left to finish on its own).
///
/// Unix only, as its one caller, [`daemon_serving_port`], is.
#[cfg(unix)]
fn capture_bounded(cmd: &mut Command, timeout: std::time::Duration) -> Option<String> {
    let mut owned = tempo_core::process::command(cmd.get_program());
    owned.args(cmd.get_args());
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(
            owned
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .ok(),
        );
    });
    let out = rx.recv_timeout(timeout).ok().flatten()?;
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Which rig is the local rigctld on `tcp_port` serving, read from ITS OWN LAUNCH ARGUMENTS?
///
/// A daemon's argv states both facts that identify a radio: `-m <model>` is the rig type and
/// `-r <device>` is the physical port. That is strictly more than the protocol can tell us —
/// `\dump_state` gives the model alone, so it cannot separate two IDENTICAL rigs, and two FT-710s
/// on one station is an ordinary configuration. They cannot share a serial device.
///
/// `None` = no local daemon on that port could be identified, which is NOT the same as "foreign":
/// a daemon on another machine has no process here to read, and the caller must treat the absence
/// as "cannot tell" rather than as grounds to refuse.
///
/// Unix only for now. Windows would need a process-list call of its own
/// (`CreateToolhelp32Snapshot`), and until it has one the protocol check in
/// `service::foreign_daemon_refusal` is what covers it — weaker, but universal.
#[cfg(unix)]
pub fn daemon_serving_port(tcp_port: u16) -> Option<ServedRig> {
    // `ps` rather than a crate: this reads the process list once per CAT open, and it is the one
    // thing every Unix exposes the same way.
    let out = capture_bounded(
        tempo_core::process::command("ps").args(["-axo", "pid=,command="]),
        std::time::Duration::from_millis(1_500),
    )?;
    parse_ps_for_port(&out, tcp_port)
}

#[cfg(not(unix))]
pub fn daemon_serving_port(_tcp_port: u16) -> Option<ServedRig> {
    None
}

/// Find the `rigctld` line serving `-t <tcp_port>` in `ps` output and read its `-m` / `-r`.
///
/// Split out from the `ps` call so it is testable against fixed text — the parsing, not the
/// process list, is what a change to the argument order would break.
pub fn parse_ps_for_port(ps_output: &str, tcp_port: u16) -> Option<ServedRig> {
    for line in ps_output.lines() {
        if !line.contains("rigctld") {
            continue;
        }
        let args: Vec<&str> = line.split_whitespace().collect();
        // `-t <port>` is what makes this the daemon on the port in question. Matched as a
        // whole token so :4534 never matches :45340.
        let serves_port = args
            .windows(2)
            .any(|w| w[0] == "-t" && w[1].parse::<u16>() == Ok(tcp_port));
        if !serves_port {
            continue;
        }
        let val = |flag: &str| -> Option<String> {
            args.windows(2)
                .find(|w| w[0] == flag)
                .map(|w| w[1].to_string())
        };
        return Some(ServedRig {
            model: val("-m").and_then(|m| m.parse::<u32>().ok()),
            device: val("-r"),
        });
    }
    None
}

pub fn spawn_rigctld(
    model: u32,
    addr: &str,
    baud: u32,
    tcp_port: u16,
    network: bool,
    keying: KeyingFacts,
    want: ControlLines,
) -> std::io::Result<RigctldProc> {
    spawn_rigctld_at(model, addr, baud, tcp_port, network, keying, want, None)
}

/// rigctld's `-c` for a radio whose CI-V address the operator set (#528), appended to
/// [`rigctld_args`]'s launch; `None` adds nothing, so Hamlib keeps the model's own address. Decimal,
/// as rigctld's help asks (`-c, --civaddr=ID  set CI-V address, decimal`). The caller decides
/// whether the model has a CI-V address to set (`service::hamlib_civ_addr`).
pub fn civ_addr_args(civ_addr: Option<u8>) -> Vec<String> {
    civ_addr
        .map(|a| vec!["-c".to_string(), a.to_string()])
        .unwrap_or_default()
}

/// `Err`, with the operator's words, when somebody already listens on `port`, where Nexus is about
/// to start its own rigctld. ⛔ A second rigctld there does not always fail: Hamlib's asks to share
/// the port, two of them then both listen, and a connection can reach the other one, a key for this
/// radio included: by chance on Linux; on Windows the one listening on 127.0.0.1 first got every
/// connection (measured with Hamlib 4.7.1).
///
/// Asked by connecting, not by binding: a port Nexus's own last rigctld has just left (TIME_WAIT)
/// has no listener and is free. A listener on this computer takes a connection at once, so the
/// bound is only for a closed port on Windows, which tries again for up to 2 s before it says so.
pub fn port_must_be_free(port: u16) -> std::io::Result<()> {
    let at = ([127, 0, 0, 1], port).into();
    if std::net::TcpStream::connect_timeout(&at, std::time::Duration::from_millis(250)).is_err() {
        return Ok(());
    }
    let words = format!(
        "Another program is already listening on :{port}, the port this radio's rigctld needs. \
         Nexus did not start its own beside it — it could have been commanding a different rig. \
         Stop that program, or give this radio its own rigctld port in Settings ▸ Other programs."
    );
    tempo_core::applog::warn("cat", &words);
    Err(std::io::Error::new(std::io::ErrorKind::AddrInUse, words))
}

/// [`spawn_rigctld`] talking to the radio on `civ_addr` (see [`civ_addr_args`]).
#[allow(clippy::too_many_arguments)]
pub fn spawn_rigctld_at(
    model: u32,
    addr: &str,
    baud: u32,
    tcp_port: u16,
    network: bool,
    keying: KeyingFacts,
    want: ControlLines,
    civ_addr: Option<u8>,
) -> std::io::Result<RigctldProc> {
    let ptt_line = keying.ptt_line;
    // A virtual port is opened by the node it was classified as, never by a name that could be
    // repointed at a real tty between the check and rigctld's open
    // ([`crate::ports::virtual_port_node`]).
    let virtual_node = if network || addr.is_empty() {
        None
    } else {
        crate::ports::virtual_port_node(addr)
    };
    // Ask the daemon about the rig BEFORE launching it, so it cannot come up holding the
    // transmitter keyed (see [`SettableLines`]). Skipped where there is no control line at
    // all: a TCP transport, or a model that needs no port.
    let mut lines_up = LinesUp::default();
    let lines = if network || addr.is_empty() {
        ControlLines::default()
    } else {
        // Is RTS at this port a deliberate thing? A serial keying line declared here, or
        // the port enumerating as a recognised keying-interface cable (Digirig class).
        let deliberate = rts_is_deliberate(ptt_line, keying.rts_declared, addr);
        let want = ControlLines {
            rts_keys: rts_keys_transmitter(&keying, addr),
            ..want
        };
        // Before any daemon runs: the refusal is a fact about the settings and the port.
        debug_assert_eq!(
            handshake_refusal(&want).is_some(),
            launch_refused(addr, network, &keying, &want)
        );
        if let Some(why) = handshake_refusal(&want) {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, why));
        }
        // A watched radio's keying lines are low whatever its settings ask, a recognised keying
        // cable's RTS (which only the port can tell) included.
        let want = if keying.watched {
            want.keying_held_low(want.rts_keys, keying.dtr_keys)
        } else {
            want
        };
        let want = holds_for_port(want, virtual_node.is_some());
        let conf = settable_lines_for(model, ptt_line);
        #[cfg(feature = "test-util")]
        if let Some(after) = AFTER_CAPABILITY_ASK.get() {
            after();
        }
        let dump = match &conf {
            ShowConf::Dump(d) => Some(d.clone()),
            _ => None,
        };
        let settable = settable_or_refusal(conf, &want)?;
        let lines = resolve_lines(settable, want, deliberate);
        // A virtual port has no lines to leave up.
        if virtual_node.is_none() {
            let cable = crate::usbrig::port_is_keying_interface(addr);
            lines_up = LinesUp::of(dump.as_deref(), &lines, ptt_line, cable);
        }
        if keying.watched && lines_up.keying(want.rts_keys, keying.dtr_keys) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::Unsupported,
                HoldsUnconfirmed,
            ));
        }
        lines
    };
    let opened = virtual_node.as_deref().unwrap_or(addr);
    let mut args = rigctld_args(model, opened, baud, tcp_port, network, ptt_line, lines);
    args.extend(civ_addr_args(civ_addr));
    let bin = resolve_rigctld();
    // Say so, so a flash can be dated. Operator report 2026-08-19: "moving to cw, I saw an ultra
    // quick flash of what looked like a terminal screen". A line per spawn turns a flash into a
    // timestamp with a binary beside it.
    //
    // ⚠️ TWO CLAIMS THAT USED TO SIT HERE WERE FALSE, and each cost a hunt. The first was that
    // every spawn already carried CREATE_NO_WINDOW, "verified site by site" — the 1.12.0 clock
    // diagnosis added a site without it (see `clockdiag::capture`), and the claim stayed in place
    // while the flashes came back. The flag now comes from `tempo_core::process::command`, and a
    // test fails the build for any spawn that bypasses it. The second was that EVERY child
    // process says so, and therefore that a flash with no line beside it rules the children out
    // and points at the webview. This is the only site that logs — and the flash after 1.12.0 was
    // a spawn inside a DEPENDENCY (`tract-linalg` runs `wmic`), which would never have logged
    // here however many of our own call sites did. Absence of a line proves nothing.
    tempo_core::applog::info("proc", &format!("spawn rigctld: {}", bin.to_string_lossy()));
    // No console window for the daemon (Nexus is a GUI app).
    let mut cmd = tempo_core::process::command(bin);
    cmd.args(&args);
    // Capture the daemon's own stderr so Hamlib's connection errors (port open failed, read
    // timeout, wrong model) land IN the CI-V diagnostic — for a Hamlib/Icom rig the byte-level
    // tap can't see the serial link, so without this a "rig never answered" fault is invisible.
    cmd.stderr(Stdio::piped());
    let mut child = cmd.spawn()?;
    // Record the exact launch (model / port / baud) so a diagnostic capture names the rig config
    // even when logging is armed AFTER the daemon started. A no-op line when logging is off.
    crate::civ::diag::note(&format!(
        "rigctld spawn: {} (network={network})",
        args.join(" ")
    ));
    // Drain the daemon's stderr on a detached thread → the ring buffer AND the diagnostic.
    //
    // The ring is the half that reaches EVERY operator: the CI-V log needs arming, and its
    // toggle is rendered only for an Icom on the native path, so for a Yaesu owner `note` has
    // always been a no-op ([`RigctldProc::said`]).
    let said = drain_stderr(&mut child, "rigctld");
    // On Windows, bind the daemon to a kill-on-close Job Object so it can't
    // outlive Tempo and keep the COM port locked.
    #[cfg(windows)]
    let job = crate::proc_util::assign_kill_on_close_job(&child);
    // Unix stand-in for the job object: record the spawn so a crash/force-quit/wedged
    // quit cannot orphan the daemon past the next launch (see [`orphan_ledger`]).
    #[cfg(unix)]
    crate::proc_util::orphan_ledger::record(child.id(), "rigctld");
    Ok(RigctldProc {
        child,
        said,
        tag: "rigctld",
        port: tcp_port,
        exit_logged: false,
        lines_up,
        #[cfg(windows)]
        job,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Write `body` as an executable shell script in a fresh temp dir and return its path.
    ///
    /// ⚠️ WRITTEN BY A CHILD `sh`, NEVER THROUGH A DESCRIPTOR OF THIS PROCESS. The tests run on
    /// many threads, and any of them may fork (every `Command::spawn`) while this one holds the
    /// stub open for writing: the forked child inherits that descriptor until it execs, and
    /// meanwhile every exec of the stub fails `ETXTBSY` (see `proc_util::runs_ok_within`). A
    /// stub that cannot start reads as a MISSING tool, so `ask_show_conf` went on to the
    /// `rigctld` stand-in and answered its whole dump where the cut `rigctl` should have been
    /// Unconfirmable (CI run 43507426897; 42 of 400 asks under concurrent spawning here). Written
    /// by a child, the only write descriptor lives in that child, and it is gone once it exits.
    #[cfg(unix)]
    fn stub_script(tag: &str, body: &str) -> std::path::PathBuf {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!(
            "nexus-runs-ok-{tag}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let p = dir.join("rigctld");
        let mut writer = Command::new("/bin/sh")
            .args(["-c", "cat > \"$0\" && chmod 755 \"$0\""])
            .arg(&p)
            .stdin(Stdio::piped())
            .spawn()
            .expect("spawn the stub writer");
        writer
            .stdin
            .take()
            .expect("writer stdin")
            .write_all(body.as_bytes())
            .expect("write stub");
        assert!(writer.wait().expect("stub writer").success(), "write stub");
        p
    }

    /// ⭐ A DUMP THAT NEVER EXITS CANNOT HOLD A CAT OPEN. Hamlib 4.5.5's `rigctld -L` prints and
    /// then stays up as a daemon; waited on without a bound it blocked the open forever. The
    /// stand-in here prints and then sleeps: the wait ends at the budget with `None`, and the
    /// child is gone (killed and reaped), not left holding a port. A dump that exits 0 is read;
    /// one that exits non-zero is not.
    #[cfg(unix)]
    #[test]
    fn a_dump_that_never_exits_is_cut_off_and_killed() {
        use std::time::{Duration, Instant};
        let hang = stub_script(
            "dump-hang",
            "#!/bin/sh\necho \"$$\" > \"$0.pid\"\necho conf\nexec sleep 30\n",
        );
        let started = Instant::now();
        let out = run_within(&mut Command::new(&hang), Duration::from_millis(500));
        assert_eq!(out, Bounded::Overran);
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{:?}",
            started.elapsed()
        );
        let pid = std::fs::read_to_string(hang.with_extension("pid")).expect("pid");
        assert!(
            !std::path::Path::new(&format!("/proc/{}", pid.trim())).exists(),
            "the child was left running"
        );
        let ok = stub_script("dump-ok", "#!/bin/sh\necho rts_state\n");
        assert_eq!(
            run_within(&mut Command::new(&ok), Duration::from_secs(5)),
            Bounded::Exited {
                code: Some(0),
                stdout: "rts_state\n".into()
            }
        );
        let no = stub_script("dump-no", "#!/bin/sh\necho rts_state\nexit 2\n");
        assert_eq!(
            run_within(&mut Command::new(&no), Duration::from_secs(5)),
            Bounded::Exited {
                code: Some(2),
                stdout: "rts_state\n".into()
            }
        );
    }

    /// ⭐ EVERY SHOW-CONF ASK POINTS THE RIG AT NO PORT, AND READS ONLY A WHOLE DUMP. `rigctl` is
    /// asked first, with `-r` [`NO_SUCH_RIG`] (a bare `-L` can open `/dev/ttyS0` on 4.5.5 and
    /// 4.6.5), and `rigctld` is never run when `rigctl` answered. Its status-2 exit (4.5.5, after
    /// the failed open) counts when the dump is whole. Only with no `rigctl` at all is `rigctld`
    /// asked, with the same `-r`. Overrunning, being killed by a signal, or ending short of the
    /// serial block's last parameter is Unconfirmable, never a guess; no tool at all is Unanswered.
    #[cfg(unix)]
    #[test]
    fn every_show_conf_ask_points_the_rig_at_no_port_and_reads_only_a_whole_dump() {
        use std::time::Duration;
        let whole = "rig_pathname: x\nasync: x\nserial_speed: x\nrts_state: x\ndtr_state: x\n";
        let cut = "rig_pathname: x\nasync: x\nserial_speed: x\nrts_state: x\n";
        // A tool that logs its argv beside itself, prints `out`, then runs `tail`.
        let tool = |tag: &str, out: &str, tail: &str| {
            stub_script(
                tag,
                &format!("#!/bin/sh\necho \"$*\" >> \"$0.args\"\nprintf '{out}'\n{tail}\n"),
            )
        };
        let asked = |p: &std::path::Path| {
            std::fs::read_to_string(p.with_extension("args")).unwrap_or_default()
        };
        let missing = std::path::PathBuf::from("/nonexistent-nexus-test/rigctl");
        let args = ["-m", "3073", "-L", "-P", "RTS"];
        let want_argv = format!("-m 3073 -L -P RTS -r {NO_SUCH_RIG}");
        let short = Duration::from_millis(400);

        let rigctl = tool("sc-rigctl-45", whole, "exit 2");
        let rigctld = tool("sc-rigctld-unused", whole, "exit 0");
        assert_eq!(
            ask_show_conf(rigctl.as_os_str(), rigctld.as_os_str(), &args, short),
            ShowConf::Dump(whole.to_string())
        );
        assert_eq!(asked(&rigctl).trim(), want_argv);
        assert_eq!(
            asked(&rigctld),
            "",
            "rigctld is not asked when rigctl answered"
        );

        let only_rigctld = tool("sc-rigctld-only", whole, "exit 0");
        assert_eq!(
            ask_show_conf(missing.as_os_str(), only_rigctld.as_os_str(), &args, short),
            ShowConf::Dump(whole.to_string())
        );
        assert_eq!(
            asked(&only_rigctld).trim(),
            want_argv,
            "the same -r for rigctld"
        );

        let hang = tool("sc-rigctld-hang", whole, "exec sleep 30");
        assert_eq!(
            ask_show_conf(missing.as_os_str(), hang.as_os_str(), &args, short),
            ShowConf::Unconfirmable,
            "a 4.5.5 rigctld that stays up"
        );
        for (tag, out, tail) in [
            ("sc-cut", cut, "exit 0"),
            ("sc-killed", whole, "kill -9 $$"),
            ("sc-hang", whole, "exec sleep 30"),
            ("sc-usage", "usage", "exit 1"),
        ] {
            let rigctl = tool(tag, out, tail);
            assert_eq!(
                ask_show_conf(rigctl.as_os_str(), rigctld.as_os_str(), &args, short),
                ShowConf::Unconfirmable,
                "{tag}"
            );
        }
        assert_eq!(
            asked(&rigctld),
            "",
            "a rigctl that ran is the answer, whatever it said"
        );
        assert_eq!(
            ask_show_conf(missing.as_os_str(), missing.as_os_str(), &args, short),
            ShowConf::Unanswered(std::io::ErrorKind::NotFound)
        );
        // A rigctld that is there but will not start (here: not executable) is not "missing":
        // the kind is rigctld's own, so the refusal can tell the two apart.
        let unstartable = tool("sc-rigctld-noexec", whole, "exit 0");
        std::fs::set_permissions(
            &unstartable,
            <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o644),
        )
        .expect("chmod");
        assert_eq!(
            ask_show_conf(missing.as_os_str(), unstartable.as_os_str(), &args, short),
            ShowConf::Unanswered(std::io::ErrorKind::PermissionDenied)
        );
    }

    /// A child process holding `path` open for writing, so every exec of it fails ETXTBSY until
    /// [`Holder::release`]. The descriptor is opened by the child itself, after its own exec, so
    /// no fork of the test process carries a copy of it.
    #[cfg(target_os = "linux")]
    struct Holder(std::process::Child);

    #[cfg(target_os = "linux")]
    impl Holder {
        /// Returns once the child holds `path`.
        fn new(path: &std::path::Path) -> Self {
            use std::io::Read;
            let mut child = Command::new("/bin/sh")
                .args(["-c", "exec 3>>\"$0\" && echo held && exec sleep 60"])
                .arg(path)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .spawn()
                .expect("spawn the holder");
            let mut held = [0u8; 5];
            child
                .stdout
                .take()
                .expect("holder stdout")
                .read_exact(&mut held)
                .expect("the holder says it holds the file");
            assert_eq!(&held, b"held\n");
            Self(child)
        }

        /// Kill and reap the child: when this returns, its descriptor is closed.
        fn release(mut self) {
            let _ = self.0.kill();
            self.0.wait().expect("reap the holder");
        }
    }

    /// ⭐ A BUSY `rigctl` IS NOT A MISSING ONE. While anything holds the binary open for writing,
    /// its exec fails ETXTBSY; that is a moment, not an answer. Held for the first try and let go
    /// a moment later, the `rigctl` is asked again and ITS dump is the answer: `rigctld` (here a
    /// stand-in whose dump says so) is never asked. One busy for good still falls through to
    /// `rigctld` after a brief, bounded wait. Linux only: macOS does not refuse a busy script.
    /// And only on a kernel that refuses it: one that runs a file open for writing cannot keep a
    /// tool busy at all, and then neither leg means anything.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_rigctl_busy_for_a_moment_is_asked_again_not_skipped() {
        use std::time::{Duration, Instant};
        let whole = "rig_pathname: x\nasync: x\n";
        let other = "rig_pathname: x\nasync: x\nfrom_rigctld: x\n";
        let rigctl = stub_script("busy-rigctl", &format!("#!/bin/sh\nprintf '{whole}'\n"));
        let rigctld = stub_script(
            "busy-rigctld",
            &format!("#!/bin/sh\necho asked >> \"$0.args\"\nprintf '{other}'\n"),
        );
        let args = ["-m", "3073", "-L"];
        let budget = Duration::from_secs(5);
        // The kernel premise: an exec of the file while it is held fails ETXTBSY.
        let holder = Holder::new(&rigctl);
        let ran = Command::new(&rigctl).stdout(Stdio::null()).status();
        holder.release();
        if !matches!(&ran, Err(e) if e.kind() == std::io::ErrorKind::ExecutableFileBusy) {
            eprintln!("skipped: this kernel ran a file open for writing ({ran:?})");
            return;
        }

        // Busy for the first try only: the write descriptor goes 30 ms in.
        //
        // ⚠️ A MOMENT IS ONLY A MOMENT IF THE RELEASE LANDS INSIDE THE ASK'S RETRIES. The ask naps
        // 50 ms five times after a busy try, so a hold let go within 250 ms of the ask's start
        // must be answered by `rigctl`. Two things can stretch the moment past that, and neither
        // is the code under test: the thread that lets go not getting the CPU for 250 ms on a
        // loaded machine, and a copy of the write descriptor in a child that another test thread
        // forked meanwhile. So the descriptor lives in a child of this test's own (no fork of
        // this process can copy it), the release is that child's death and reaping (once reaped,
        // its descriptors are closed), and a run whose release came after the window is not a
        // verdict: it is run again. A release inside the window is held to the answer strictly.
        let window = Duration::from_millis(250);
        let mut late = Vec::new();
        loop {
            let holder = Holder::new(&rigctl);
            let started = Instant::now();
            let release = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(30));
                holder.release();
                started.elapsed()
            });
            let answer = ask_show_conf(rigctl.as_os_str(), rigctld.as_os_str(), &args, budget);
            let released = release.join().unwrap();
            if released >= window && answer != ShowConf::Dump(whole.to_string()) {
                late.push(released);
                assert!(late.len() < 20, "every release came late: {late:?}");
                let _ = std::fs::remove_file(rigctld.with_extension("args"));
                continue;
            }
            assert_eq!(
                answer,
                ShowConf::Dump(whole.to_string()),
                "released at {released:?}"
            );
            break;
        }
        assert!(
            !rigctld.with_extension("args").exists(),
            "rigctld was asked while rigctl was only busy"
        );

        // Busy for good: rigctld is asked, and soon.
        let holder = Holder::new(&rigctl);
        let started = Instant::now();
        let answer = ask_show_conf(rigctl.as_os_str(), rigctld.as_os_str(), &args, budget);
        holder.release();
        assert_eq!(answer, ShowConf::Dump(other.to_string()));
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "{:?}",
            started.elapsed()
        );
    }

    /// A whole dump carries `async` (printed by every Hamlib checked, for every model) and, for a
    /// serial backend, its serial block through `dtr_state`.
    #[test]
    fn a_dump_is_whole_only_through_its_last_block() {
        assert!(
            whole_dump("rig_pathname: a\nasync: b\nmcfg: c\n"),
            "a non-serial model"
        );
        assert!(whole_dump(
            "async: b\nserial_speed: s\nrts_state: r\ndtr_state: d\ncivaddr: c\n"
        ));
        assert!(
            !whole_dump("async: b\nserial_speed: s\nrts_state: r\n"),
            "cut in the serial block"
        );
        assert!(
            !whole_dump("rig_pathname: a\nptt_type: p\n"),
            "cut before the frontend's end"
        );
        assert!(!whole_dump(""));
        assert!(!whole_dump("  async: indented, not a parameter\n"));
    }

    /// ⭐ TRANSMIT SAFETY: a Hamlib that cannot confirm the holds never opens a port with lines to
    /// hold. It is refused, typed, so Test CAT does not sweep it either. A virtual port (no
    /// lines, after [`holds_for_port`]) and an all-Untouched wish have nothing to confirm and go
    /// ahead. An unanswered dump is the next test.
    #[test]
    fn a_hamlib_that_cannot_confirm_the_holds_is_refused_on_a_port_with_lines() {
        let real = ControlLines::hold_low();
        let e = settable_or_refusal(ShowConf::Unconfirmable, &real).expect_err("refused");
        assert!(is_launch_refusal(&e));
        assert!(!is_handshake_refusal(&e));
        assert_eq!(e.to_string(), HAMLIB_CANNOT_CONFIRM_HOLDS);
        let keyed = ControlLines {
            rts: LineState::Untouched,
            dtr: LineState::Untouched,
            keying_line: LineState::Low,
            ..ControlLines::hold_low()
        };
        assert!(settable_or_refusal(ShowConf::Unconfirmable, &keyed).is_err());

        let virtual_port = holds_for_port(real, true);
        assert_eq!(
            settable_or_refusal(ShowConf::Unconfirmable, &virtual_port).ok(),
            Some(SettableLines::default())
        );
    }

    /// ⭐ TRANSMIT SAFETY (security review M-A, 1.24.0): a capability ask in which NO tool could
    /// be started is not "claim nothing" on a port with lines to hold. The daemon launch right
    /// after it may start (the tools were kept from starting for a moment), and would open the
    /// port with the driver's default lines, raised on Linux. It is refused like
    /// [`ShowConf::Unconfirmable`]; a binary that is not there at all fails as `NotFound`, so the
    /// operator still gets the install sentence. Nothing to hold, nothing refused; and a dump
    /// that answered is read as before.
    #[test]
    fn an_unanswered_capability_ask_is_refused_on_a_port_with_lines() {
        use std::io::ErrorKind;
        let real = ControlLines::hold_low();

        let e = settable_or_refusal(ShowConf::Unanswered(ErrorKind::PermissionDenied), &real)
            .expect_err("a tool that would not start is refused");
        assert!(is_launch_refusal(&e), "typed, so Test CAT does not sweep");
        assert_eq!(e.to_string(), HAMLIB_CANNOT_CONFIRM_HOLDS);

        let keyed = ControlLines {
            rts: LineState::Untouched,
            dtr: LineState::Untouched,
            keying_line: LineState::Low,
            ..ControlLines::hold_low()
        };
        assert!(settable_or_refusal(ShowConf::Unanswered(ErrorKind::Other), &keyed).is_err());

        let missing = settable_or_refusal(ShowConf::Unanswered(ErrorKind::NotFound), &real)
            .expect_err("a missing Hamlib does not open the port either");
        assert_eq!(missing.kind(), ErrorKind::NotFound);
        assert!(!is_launch_refusal(&missing));
        assert!(
            hamlib_missing_for(false, "rigctld", &missing).contains("sudo apt install"),
            "the operator still gets the install sentence: {}",
            hamlib_missing_for(false, "rigctld", &missing)
        );

        // Nothing to hold: a virtual port, or every line Untouched.
        let untouched = ControlLines {
            rts: LineState::Untouched,
            dtr: LineState::Untouched,
            keying_line: LineState::Untouched,
            ..ControlLines::hold_low()
        };
        for want in [holds_for_port(real, true), untouched] {
            for kind in [ErrorKind::NotFound, ErrorKind::PermissionDenied] {
                assert_eq!(
                    settable_or_refusal(ShowConf::Unanswered(kind), &want).ok(),
                    Some(SettableLines::default())
                );
            }
        }

        // Control: a dump that answered is read exactly as before, whatever the wish.
        let dump = "async: x\nserial_speed: x\nrts_state: x\ndtr_state: x\n";
        assert_eq!(
            settable_or_refusal(ShowConf::Dump(dump.into()), &real).ok(),
            Some(parse_settable_lines(dump))
        );
    }

    /// [`runs_ok`] must separate "ran and said no" from "could not run at all".
    ///
    /// The bug this guards is a REGRESSION THAT ALREADY HAPPENED once, on 2026-08-13: written as
    /// `status.success()`, the probe rejected every binary that exits non-zero for an unknown
    /// flag — which is most wrapper scripts and, concretely, the `rigctld` stand-in in
    /// `service`'s `an_ordinary_connect_failure_carries_what_the_daemon_said` (it answers `-vvv`
    /// and exits 9 otherwise). Nexus then silently overrode a deliberately-chosen binary with its
    /// own `HAMLIB_SEARCH_DIRS` guess, exactly what [`resolve_rigctld`]'s contract forbids. Only
    /// death by SIGNAL — how `dyld` reports unloadable libraries, via `abort()` before `main` —
    /// means unusable. Anyone tempted to "simplify" this back to `.success()` fails here.
    #[cfg(unix)]
    #[test]
    fn runs_ok_accepts_a_nonzero_exit_and_rejects_only_a_signal() {
        // Exits 9 for an unknown flag — the shape of the service.rs fixture and of real wrappers.
        let picky = stub_script("picky", "#!/bin/sh\n[ \"$1\" = \"-vvv\" ] || exit 9\n");
        // A generous budget on purpose — see `runs_ok_within`. This test is about the verdict,
        // not about how fast a loaded machine can fork a shell.
        let budget = std::time::Duration::from_secs(30);
        // ⚠️ IF THIS FAILS, READ THE DIAGNOSIS BEFORE ASSUMING THE VERDICT LOGIC BROKE. This
        // assertion went red on two consecutive full-workspace runs (2026-08-23) while passing
        // every way the module could be run on its own — serially, in parallel, and under a
        // saturated CPU. Neither a wall-clock timeout nor CPU contention reproduced it, so the
        // cause is still unproven and the next occurrence should not cost another investigation.
        // Spawning the script directly here separates "the system would not fork" from "the
        // verdict logic is wrong", which are the two candidates.
        let diag = match std::process::Command::new(picky.as_os_str())
            .arg("--version")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
        {
            Ok(mut c) => format!("spawn ok, wait={:?}", c.wait()),
            Err(e) => format!("SPAWN FAILED: kind={:?} err={e}", e.kind()),
        };
        assert!(
            runs_ok_within(picky.as_os_str(), budget),
            "a stand-in that exits non-zero for --version still RUNS; rejecting it lets Nexus \
             override an operator's or a test's deliberate choice of binary. \
             Direct spawn of the same script says: {diag}"
        );

        // Killed by SIGABRT — how a binary whose dylibs cannot be loaded dies.
        let aborts = stub_script("aborts", "#!/bin/sh\nkill -ABRT $$\n");
        assert!(
            !runs_ok_within(aborts.as_os_str(), budget),
            "signal death is the unloadable-library signature and must be rejected"
        );

        // Not executable at all.
        assert!(
            !runs_ok_within(
                std::ffi::OsStr::new("/nonexistent-nexus-test-dir/rigctld"),
                budget
            ),
            "a path that cannot be spawned is not usable"
        );

        for p in [picky, aborts] {
            if let Some(d) = p.parent() {
                let _ = std::fs::remove_dir_all(d);
            }
        }
    }

    /// Repro for the mac 1.10.0 CAT regression: a BUNDLED tool that dies by signal — how
    /// `dyld` reports an unloadable library, and exactly how the shipped 1.10.0 tools died on
    /// a Mac without Homebrew's libusb (libhamlib.4.dylib still named
    /// /opt/homebrew/opt/libusb/lib/libusb-1.0.0.dylib) — must NOT win the resolution, because
    /// "found the bundled copy" suppresses the PATH/package-dir fallback that would have found
    /// the operator's own working Hamlib, the one 1.9.2 was happily using. And the other
    /// verdict matters as much: a candidate that merely exits non-zero for `--version` still
    /// RUNS (the 2026-08-13 PATH-branch regression class) and must be kept.
    #[cfg(unix)]
    #[test]
    fn a_bundled_tool_that_dies_by_signal_is_skipped_not_resolved() {
        let aborts = stub_script("bundled-aborts", "#!/bin/sh\nkill -ABRT $$\n");
        assert_eq!(
            bundled_if_runnable("rigctld", aborts.clone().into_os_string()),
            None,
            "signal death is the unloadable-library signature; admitting this candidate \
             suppresses the fallback that finds a working Hamlib on the same machine"
        );
        let picky = stub_script(
            "bundled-picky",
            "#!/bin/sh\n[ \"$1\" = \"-vvv\" ] || exit 9\n",
        );
        assert_eq!(
            bundled_if_runnable("rigctld", picky.clone().into_os_string()).as_deref(),
            Some(picky.as_os_str()),
            "a nonzero exit for --version still runs; rejecting it would discard a \
             perfectly good bundled copy"
        );
        for p in [picky, aborts] {
            if let Some(d) = p.parent() {
                let _ = std::fs::remove_dir_all(d);
            }
        }
    }

    /// Repro for the 2026-08-07 macOS report: `rigctld` installed via Homebrew, `which rigctld`
    /// works in every terminal, and Nexus still can't spawn it — because a Finder-launched app's
    /// `PATH` is launchd's fixed `/usr/bin:/bin:/usr/sbin:/sbin`, which never includes
    /// `/opt/homebrew/bin`. [`find_in_dirs`] is the fix: an explicit directory search that does
    /// not depend on the process's inherited `PATH` at all.
    #[cfg(unix)]
    #[test]
    fn find_in_dirs_locates_a_binary_path_would_miss() {
        let dir = std::env::temp_dir().join(format!(
            "nexus-rigctld-proc-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("rigctld"), b"#!/bin/sh\n").unwrap();
        let dir_str = dir.to_str().unwrap();

        // Not present in a directory that doesn't have it.
        assert_eq!(
            find_in_dirs(&["/nonexistent-nexus-test-dir"], "rigctld"),
            None
        );
        // Found when its directory is in the search list, first hit wins, and the directories
        // that don't have it are skipped over rather than short-circuiting the search.
        let found = find_in_dirs(&["/nonexistent-nexus-test-dir", dir_str], "rigctld").unwrap();
        assert_eq!(std::path::Path::new(&found), dir.join("rigctld"));
        // A name that isn't in ANY of the search dirs stays a miss.
        assert_eq!(find_in_dirs(&[dir_str], "rotctld"), None);

        std::fs::remove_dir_all(&dir).ok();
    }

    /// THE BEHAVIOUR THIS CHANGE BUYS, driven end to end: a first candidate that cannot RUN is
    /// skipped, and a working copy in a later directory wins.
    ///
    /// Reported on macOS 2026-08-13, but the mechanism is not platform-specific: a Hamlib built
    /// from source keeps its configured `--prefix` as its dylib load path, so every binary in it is
    /// executable, first on `PATH`, and dies at the loader before `main`. The old resolver
    /// committed to it because it EXISTED, and never consulted the directory list that had a
    /// working copy one entry later. CAT was simply dead.
    ///
    /// The stubs stand in for that: dir A's exits by SIGABRT, which is precisely what an unloadable
    /// binary does; dir B's exits 0. `runs_ok` must reject only the first.
    #[cfg(unix)]
    #[test]
    fn a_candidate_that_cannot_run_is_skipped_for_one_that_can() {
        let root = std::env::temp_dir().join(format!(
            "nexus-resolve-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let broken = root.join("a");
        let working = root.join("b");
        std::fs::create_dir_all(&broken).unwrap();
        std::fs::create_dir_all(&working).unwrap();

        // `kill -ABRT $$` is how a dyld failure presents: death by signal, not a non-zero exit.
        // The distinction is the whole rule -- a non-zero EXIT is a pass (wrapper scripts, version
        // pins and this crate's own rigctld stand-in all exit non-zero on an unknown flag).
        let write_stub = |dir: &std::path::Path, body: &str| {
            let p = dir.join("rigctld");
            std::fs::write(&p, body).unwrap();
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            p
        };
        write_stub(&broken, "#!/bin/sh\nkill -ABRT $$\n");
        let good = write_stub(&working, "#!/bin/sh\nexit 0\n");

        let dirs = [broken.to_str().unwrap(), working.to_str().unwrap()];
        // Empty PATH: this test is about the DIRECTORY search, and it must never depend on the
        // real environment (see `path_has_is_true_only_when_a_search_dir_actually_has_it`).
        let got = resolve_hamlib_bin_in(std::ffi::OsStr::new(""), &dirs, "rigctld");

        assert_eq!(
            std::path::Path::new(&got),
            good,
            "the working copy in the LATER directory must win; got {got:?}"
        );

        // And with only the broken one available there is nothing to fall back to, so the bare
        // name comes back -- the caller's spawn then fails loudly instead of silently using it.
        let only_broken = [broken.to_str().unwrap()];
        let fallback = resolve_hamlib_bin_in(std::ffi::OsStr::new(""), &only_broken, "rigctld");
        assert_eq!(fallback, std::ffi::OsString::from("rigctld"));

        std::fs::remove_dir_all(&root).ok();
    }

    /// The priority guard: [`HAMLIB_SEARCH_DIRS`] must never outrank a `rigctld` the operator (or
    /// a test) deliberately put on `PATH` — that's what a fixture stand-in prepended to `PATH`
    /// depends on, in [`crate::service::tests::an_ordinary_connect_failure_carries_what_the_daemon_said`].
    /// Drives [`path_has`] directly (never touches the real `PATH`) so it cannot race that test,
    /// which mutates the process's actual `PATH` and is never restored by design (its own comment:
    /// "this is the only test in this binary that resolves a rigctld").
    #[cfg(unix)]
    #[test]
    fn path_has_is_true_only_when_a_search_dir_actually_has_it() {
        let dir = std::env::temp_dir().join(format!(
            "nexus-rigctld-proc-onpath-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("rigctld"), b"#!/bin/sh\n").unwrap();

        // A PATH that does not mention our fixture dir at all.
        assert!(!path_has(
            std::ffi::OsStr::new("/nonexistent-nexus-test-dir"),
            "rigctld"
        ));
        // Prepended, matching how the fixture-stand-in test builds its own PATH — found.
        let path_var = format!("{}:/nonexistent-nexus-test-dir", dir.display());
        assert!(path_has(std::ffi::OsStr::new(&path_var), "rigctld"));
        // A name that isn't in the fixture dir stays a miss even though the dir IS on PATH.
        assert!(!path_has(std::ffi::OsStr::new(&path_var), "rotctld"));

        std::fs::remove_dir_all(&dir).ok();
    }

    /// ⭐ The ring's own contract, at the volume that broke it. `said_ring` is replayed against a
    /// REAL capture in `service::tests::the_daemons_diagnosis_survives_a_stream_that_never_stops`;
    /// this pins the four properties that make it work, one at a time, where a failure names
    /// which one went.
    #[test]
    fn the_ring_keeps_the_attempts_diagnosis_and_still_tracks_the_live_end() {
        // 1. The cause is printed once and then buried under 500 lines of narration.
        let mut raw = String::from("serial_open: serial port COM7 does not exist\n");
        for i in 0..500 {
            raw.push_str(&format!(
                "handle_socket: rig_open reopened retcode=0 #{i}\n"
            ));
        }
        let ring = said_ring(raw.as_bytes());
        assert!(
            ring.iter().any(|l| l.contains("COM7 does not exist")),
            "a bounded window drops it; the whole point is that this does not: {ring:?}"
        );
        // 2. …without becoming a log: the window is still SAID_KEPT lines of the live end.
        assert_eq!(ring.len(), SAID_KEPT + 1, "{ring:?}");
        assert!(ring.last().is_some_and(|l| l.ends_with("#499")), "{ring:?}");

        // 3. Within a rank the FIRST wins (Hamlib prints the cause, then its knock-ons), but a
        //    BETTER rank arriving later still takes the slot.
        let mut raw = String::from("handle_socket: i/o error\n");
        raw.push_str("read_block_generic(): Timed out 1.4 seconds after 0 chars\n");
        raw.push_str("read_block_generic(): Timed out 9.9 seconds after 0 chars\n");
        for i in 0..20 {
            raw.push_str(&format!("handle_socket: rig_close retcode=0 #{i}\n"));
        }
        let ring = said_ring(raw.as_bytes());
        assert!(
            ring.iter().any(|l| l.contains("Timed out 1.4")),
            "the cause outranks the bookkeeping that preceded it, and it is the FIRST of its \
             rank that is kept: {ring:?}"
        );
        assert!(
            !ring.iter().any(|l| l.contains("Timed out 9.9")),
            "one slot, not a second ring: {ring:?}"
        );

        // 4. A short-lived daemon reads EXACTLY as it did before there was a second half: the
        //    retained line is in the window already, so it is not repeated.
        let short = b"serial_open: serial port COM7 does not exist\nhandle_socket: i/o error\n";
        assert_eq!(
            said_ring(short),
            vec![
                "serial_open: serial port COM7 does not exist".to_string(),
                "handle_socket: i/o error".to_string(),
            ],
            "no duplicate, no reordering, for the case that always worked"
        );
    }

    /// ⭐ THE ROOT CAUSE OF "nothing noteworthy" (FT-847 field report, 2026-08).
    ///
    /// [`spawn_rigctld`] pipes the daemon's stderr and drains it on a thread, and has since the
    /// CI-V diagnostic was built — so the shape looked right. It drains **an empty stream**:
    /// rigctld's `-v` count is passed straight to `rig_set_debug`, and with no `-v` at all that
    /// is `RIG_DEBUG_NONE`, at which Hamlib prints nothing whatsoever. The operator's daemon was
    /// silent, not ignored.
    ///
    /// Measured against the bundled rigctld 4.7.1, one run per level, `-r COM99`:
    /// - no flag → nothing;
    /// - `-v` (`RIG_DEBUG_BUG`) → nothing;
    /// - `-vv` (`RIG_DEBUG_ERR`) → `serial_open: serial port COM99 does not exist`;
    /// - `-vvv` (`RIG_DEBUG_WARN`) → the same one line;
    /// - `-vvvv` (`RIG_DEBUG_VERBOSE`) → 38 lines for that one failed open.
    ///
    /// **Why `-vvv` and not the `-vv` this shipped at.** `-vv` covers the OPEN: the port that
    /// is not there, the port that is busy. It does not cover the fault the field report is
    /// most likely to be — *the port opened and the rig never answered* — in the words that
    /// name it. Measured on a mute serial rig (a pty that accepts and never replies, FT-847,
    /// three `get_freq` polls):
    /// - `-vv` → 1 line per poll: `ft847: read_block returned -5`;
    /// - `-vvv` → 2 lines per poll: that, plus
    ///   `read_block_generic(): Timed out 1.109 seconds after 0 chars, direct=1`.
    ///
    /// The second line is the one an operator can act on, and `-vv` does not have it.
    ///
    /// **And the cost is nil, which is the part that had to be measured rather than assumed.**
    /// A HEALTHY rig prints nothing at either level — 10 polls on a pty rig that answers, and
    /// 30 polls through a real `rigctld -m 1` over one persistent connection, gave byte-identical
    /// output at `-vv` and `-vvv` (0 lines and 2 connect-time lines respectively). WARN adds
    /// warnings; it does not narrate. `-vvvv` is where the per-transaction trace starts (85
    /// lines for those same 10 healthy polls), and that is the level this must never reach.
    ///
    /// The doubled fault-case rate cannot displace the useful line, and after the round-four fix
    /// that no longer rests on the burst being small: the two mute-rig lines alternate inside the
    /// [`SAID_KEPT`] window, and either way [`Said::best`] holds the first `Timed out` of the
    /// attempt for as long as the daemon lives. `service::with_daemon_error` then reports the
    /// newest two DISTINCT lines of what survived.
    #[test]
    fn the_daemon_is_launched_at_the_verbosity_that_reports_a_rig_that_never_answered() {
        for args in [
            rigctld_args(
                1001,
                "COM5",
                57600,
                4532,
                false,
                None,
                ControlLines::default(),
            ),
            rigctld_args(1, "", 38400, 4532, false, None, ControlLines::default()),
            rigctld_args(
                23005,
                "192.168.1.50:4992",
                38400,
                4532,
                true,
                None,
                ControlLines::default(),
            ),
        ] {
            assert!(
                args.iter().any(|a| a == "-vvv"),
                "at `-vv` a mute rig says only `read_block returned -5`, and below that Hamlib \
                 is at RIG_DEBUG_NONE and the stderr drain has nothing to drain: {args:?}"
            );
            assert!(
                !args.iter().any(|a| a == "-vvvv"),
                "VERBOSE narrates every transaction (85 lines per 10 HEALTHY polls) and would \
                 push the fault out of an 8-line ring: {args:?}"
            );
        }
    }

    #[test]
    fn rotctld_args_mirror_the_rig_shape() {
        assert_eq!(
            rotctld_args(601, "COM7", 9600, 4533),
            vec![
                // -vvv for the same reason rigctld carries it: at RIG_DEBUG_NONE the daemon
                // prints nothing and the stderr pipe drains an empty stream, which is how a
                // rotator that opened its port and never answered explained itself to nobody.
                "-vvv",
                "-m",
                "601",
                "-r",
                "COM7",
                "-s",
                "9600",
                // The GS-232A's serial timing, sized for a controller across a network
                // (`rotctld_link_conf`).
                "-C",
                "timeout=1000,retry=1",
                "-T",
                "127.0.0.1",
                "-t",
                "4533"
            ]
        );
        // No port (Dummy rotator for testing) → no -r/-s.
        assert_eq!(
            rotctld_args(1, "", 9600, 4533),
            vec!["-vvv", "-m", "1", "-T", "127.0.0.1", "-t", "4533"]
        );
    }

    #[test]
    fn the_spawn_line_masks_a_network_port_box_and_keeps_a_serial_one() {
        let bin = "/usr/bin/rotctld";
        for port in ["203.0.113.9:4001", "203.0.113.9", "rot.example.net"] {
            let line = rotctld_spawn_line(603, port, 9600, 4533, bin);
            assert!(!line.contains(port), "{line}");
            assert!(
                line.contains("/usr/bin/rotctld"),
                "the binary is not a host: {line}"
            );
        }
        assert_eq!(
            rotctld_spawn_line(603, "COM4", 9600, 4533, bin),
            "rotctld for model 603 on COM4 @ 9600 baud (tcp 4533) — /usr/bin/rotctld"
        );
    }

    #[test]
    fn only_the_backends_whose_own_timeout_is_short_get_the_network_timing() {
        // EasyComm, GS-232 and SPID: Hamlib's 200–400 ms, sized for a cable.
        for model in [202, 204, 601, 602, 603, 605, 606, 607, 901, 902, 903] {
            assert_eq!(
                rotctld_link_conf(model),
                Some("timeout=1000,retry=1"),
                "{model}"
            );
        }
        // Every other curated backend already waits a second or more, and `-C timeout` would
        // shorten it; the dummy and PstRotatorAz have no serial line.
        for model in [1, 3, 401, 403, 404, 405, 406, 1001, 1701, 1703] {
            assert_eq!(rotctld_link_conf(model), None, "{model}");
            assert!(
                !rotctld_args(model, "COM7", 9600, 4533).contains(&"-C".to_string()),
                "{model}"
            );
        }
        // No port, no serial line to time.
        assert!(!rotctld_args(603, "", 9600, 4533).contains(&"-C".to_string()));
    }

    /// The shared missing-Hamlib composer, driven with the platform as data so both branches
    /// run on any box (the `service::rigctld_launch_failed_for` discipline). What this pins
    /// beyond that test: the TOOL NAME is threaded through — the first sweep fixed only
    /// rigctld, and `rotctld`/`rigctl` kept shipping a raw "os error 2" with no cure (mac QA
    /// audit, 2026-08-17) — and the tail never claims a "bundled" copy, which does not exist
    /// on macOS or in the AppImage.
    #[test]
    fn every_hamlib_tool_gets_the_platform_cure_not_a_raw_os_error() {
        use std::io::{Error, ErrorKind};
        let not_found = || {
            Error::new(
                ErrorKind::NotFound,
                "No such file or directory (os error 2)",
            )
        };
        for tool in ["rigctld", "rigctl", "rotctld"] {
            let mac = hamlib_missing_for(true, tool, &not_found());
            assert!(mac.contains(tool), "must name the tool that failed: {mac}");
            assert!(mac.contains("brew install hamlib"), "{mac}");
            assert!(!mac.contains("apt install"), "never apt on a Mac: {mac}");
            assert!(mac.contains("os error 2"), "the raw error stays: {mac}");
            let linux = hamlib_missing_for(false, tool, &not_found());
            assert!(linux.contains(tool), "{linux}");
            assert!(linux.contains("libhamlib-utils"), "{linux}");
            assert!(!linux.contains("brew"), "{linux}");
        }
        // The public entry point picks the branch for the platform it compiled on.
        assert_eq!(
            hamlib_missing("rotctld", &not_found()),
            hamlib_missing_for(cfg!(target_os = "macos"), "rotctld", &not_found())
        );
        // Not a missing binary → no install advice (installing would not help), no
        // "bundled" claim (nothing is bundled on two of the three platforms).
        let other = hamlib_missing_for(true, "rotctld", &Error::other("boom"));
        assert!(
            other.contains("rotctld") && other.contains("boom"),
            "{other}"
        );
        assert!(!other.contains("install"), "{other}");
        assert!(!other.contains("bundled"), "{other}");
    }

    #[test]
    fn args_with_serial_port() {
        let args = rigctld_args(
            3073,
            "COM5",
            38400,
            4532,
            false,
            None,
            ControlLines::default(),
        );
        assert_eq!(
            args,
            vec![
                "-vvv",
                "-m",
                "3073",
                "-r",
                "COM5",
                "-s",
                "38400",
                "-T",
                "127.0.0.1",
                "-t",
                "4532"
            ]
        );
    }

    #[test]
    fn args_for_network_rig_omit_baud() {
        // A FlexRadio over SmartSDR (or any TCP rig): host:port on -r, no baud.
        let args = rigctld_args(
            23005,
            "192.168.1.50:4992",
            38400,
            4532,
            true,
            None,
            ControlLines::default(),
        );
        assert_eq!(
            args,
            vec![
                "-vvv",
                "-m",
                "23005",
                "-r",
                "192.168.1.50:4992",
                "-T",
                "127.0.0.1",
                "-t",
                "4532"
            ]
        );
    }

    #[test]
    fn args_for_unix_serial_device() {
        let args = rigctld_args(
            1042,
            "/dev/ttyUSB0",
            19200,
            4533,
            false,
            None,
            ControlLines::default(),
        );
        assert_eq!(
            args,
            vec![
                "-vvv",
                "-m",
                "1042",
                "-r",
                "/dev/ttyUSB0",
                "-s",
                "19200",
                "-T",
                "127.0.0.1",
                "-t",
                "4533"
            ]
        );
    }

    #[test]
    fn args_without_serial_port_omit_port_and_baud() {
        // Dummy / NET rigs need no serial device.
        let args = rigctld_args(1, "", 38400, 4532, false, None, ControlLines::default());
        assert_eq!(
            args,
            vec!["-vvv", "-m", "1", "-T", "127.0.0.1", "-t", "4532"]
        );
    }

    /// The single-cable interface (Digirig Mobile): ONE port carries CAT and the RTS keying
    /// line, so rigctld is told to do both. Hamlib shares the fd for the second use rather than
    /// opening the port twice, which is what makes this legal at all.
    #[test]
    fn shared_port_keying_emits_ptt_type_and_file() {
        let args = rigctld_args(
            3073,
            "COM5",
            38400,
            4532,
            false,
            Some(crate::rig::SerialLine::Rts),
            ControlLines::default(),
        );
        assert_eq!(
            args,
            vec![
                "-vvv",
                "-m",
                "3073",
                "-r",
                "COM5",
                "-s",
                "38400",
                "-P",
                "RTS",
                "-p",
                "COM5",
                "-T",
                "127.0.0.1",
                "-t",
                "4532"
            ],
            "-P/-p must name the SAME device as -r; a mismatch opens a second port"
        );

        let dtr = rigctld_args(
            1042,
            "/dev/ttyUSB0",
            19200,
            4533,
            false,
            Some(crate::rig::SerialLine::Dtr),
            ControlLines::default(),
        );
        assert!(dtr.windows(2).any(|w| w == ["-P", "DTR"]));
        assert!(dtr.windows(2).any(|w| w == ["-p", "/dev/ttyUSB0"]));
    }

    /// ⚠️ THE SILENT-KILLER PIN. rigctld does NOT reject an unknown --ptt-type: it prints
    /// "Unrecognised PTT type, using NONE" and starts with keying disabled, so the rig tunes
    /// perfectly and never transmits. These two tokens are the ONLY serial ones Hamlib parses
    /// (rigctld(1), bundled 4.7.x: RIG, DTR, RTS, PARALLEL, NONE). If anyone "tidies" the
    /// spelling — lowercase, "SERIAL_RTS", the numeric enum — this test is the thing that
    /// stops it reaching a radio.
    #[test]
    fn ptt_type_tokens_are_exactly_what_hamlib_parses() {
        assert_eq!(ptt_type_token(crate::rig::SerialLine::Rts), "RTS");
        assert_eq!(ptt_type_token(crate::rig::SerialLine::Dtr), "DTR");
    }

    /// A TCP rig has no RTS line, and a rig with no serial device has nothing to key. Emitting
    /// -P/-p in either case would hand Hamlib a PTT path that cannot exist.
    #[test]
    fn shared_port_keying_is_dropped_when_there_is_no_serial_line_to_key() {
        let net = rigctld_args(
            23005,
            "192.168.1.50:4992",
            38400,
            4532,
            true,
            Some(crate::rig::SerialLine::Rts),
            ControlLines::default(),
        );
        assert!(
            !net.iter().any(|a| a == "-P" || a == "-p"),
            "a network rig has no serial keying line: {net:?}"
        );

        let no_dev = rigctld_args(
            1,
            "",
            38400,
            4532,
            false,
            Some(crate::rig::SerialLine::Rts),
            ControlLines::default(),
        );
        assert_eq!(
            no_dev,
            vec!["-vvv", "-m", "1", "-T", "127.0.0.1", "-t", "4532"]
        );
    }

    /// Every arg-shape test below reads the flag pairs rather than a whole vector, so adding an
    /// unrelated argument later cannot make a TX-safety test fail for the wrong reason.
    fn holds(args: &[String], line: &str, value: &str) -> bool {
        args.windows(2)
            .any(|w| w[0] == "-C" && w[1] == format!("{line}_state={value}"))
    }
    fn says_nothing_about(args: &[String], line: &str) -> bool {
        !args
            .windows(2)
            .any(|w| w[0] == "-C" && w[1].starts_with(&format!("{line}_state=")))
    }

    /// A `rigctld --show-conf` dump in the EXACT shape the bundled 4.7.1 prints, with the two
    /// values that decide everything substituted in. Every literal here — the tooltips, the
    /// `Default:`/`Value:`/`Combo:` layout, the tab indentation and both combo vocabularies — is
    /// verbatim from `rigctld.exe -m <model> -L`; [`SHOW_CONF_FT757GXII`] pins that.
    /// `handshake: None` builds a NON-serial backend: Hamlib offers the serial parameters only
    /// for `RIG_PORT_SERIAL`, so a network/device backend simply has no such lines.
    fn show_conf(ptt_value: &str, handshake: Option<&str>) -> String {
        let mut s = format!(
            "ptt_type: \"Push-To-Talk interface type override\"\n\
             \tDefault: RIG, Value: {ptt_value}\n\
             \tCombo: RIG, RIGMICDATA, DTR, RTS, Parallel, CM108, GPIO, GPION, None\n\
             ptt_pathname: \"Path to the device of the Push-To-Talk\"\n\
             \tDefault: /dev/rig, Value: \n\
             \tString.\n"
        );
        if let Some(h) = handshake {
            s.push_str(&format!(
                "serial_handshake: \"Serial port handshake\"\n\
                 \tDefault: None, Value: {h}\n\
                 \tCombo: None, XONXOFF, Hardware\n\
                 rts_state: \"Serial port set state of RTS signal for external powering\"\n\
                 \tDefault: Unset, Value: Unset\n\
                 \tCombo: Unset, ON, OFF\n\
                 dtr_state: \"Serial port set state of DTR signal for external powering\"\n\
                 \tDefault: Unset, Value: Unset\n\
                 \tCombo: Unset, ON, OFF\n"
            ));
        }
        s
    }

    /// ⚠️ THE REGRESSION THIS ROUND FIXES — verbatim `rigctld.exe 4.7.1 -m 1007 -L`, trimmed to
    /// the four parameters the parser reads. The Yaesu FT-757GXII declares
    /// `.ptt_type = RIG_PTT_SERIAL_DTR` (`rigs/yaesu/ft757gx.c:237`), so with **no `-P` passed —
    /// Nexus's `vox` default — Hamlib is already keying by DTR** and `rig_open` refuses
    /// `dtr_state`, serving a rig it never opened. The `--dump-caps` oracle cannot see this: it
    /// prints `PTT type: None` for all 309 models.
    const SHOW_CONF_FT757GXII: &str = "ptt_type: \"Push-To-Talk interface type override\"\n\
        \tDefault: RIG, Value: DTR\n\
        \tCombo: RIG, RIGMICDATA, DTR, RTS, Parallel, CM108, GPIO, GPION, None\n\
        serial_handshake: \"Serial port handshake\"\n\
        \tDefault: None, Value: None\n\
        \tCombo: None, XONXOFF, Hardware\n\
        rts_state: \"Serial port set state of RTS signal for external powering\"\n\
        \tDefault: Unset, Value: Unset\n\
        \tCombo: Unset, ON, OFF\n\
        dtr_state: \"Serial port set state of DTR signal for external powering\"\n\
        \tDefault: Unset, Value: Unset\n\
        \tCombo: Unset, ON, OFF\n";

    /// The same, for the Yaesu FT-980 (`rigs/yaesu/ft980.h:153`,
    /// `.ptt_type = RIG_PTT_SERIAL_RTS`) — the RTS half of the same defect.
    const SHOW_CONF_FT980: &str = "ptt_type: \"Push-To-Talk interface type override\"\n\
        \tDefault: RIG, Value: RTS\n\
        \tCombo: RIG, RIGMICDATA, DTR, RTS, Parallel, CM108, GPIO, GPION, None\n\
        serial_handshake: \"Serial port handshake\"\n\
        \tDefault: None, Value: None\n\
        \tCombo: None, XONXOFF, Hardware\n\
        rts_state: \"Serial port set state of RTS signal for external powering\"\n\
        \tDefault: Unset, Value: Unset\n\
        \tCombo: Unset, ON, OFF\n\
        dtr_state: \"Serial port set state of DTR signal for external powering\"\n\
        \tDefault: Unset, Value: Unset\n\
        \tCombo: Unset, ON, OFF\n";

    /// ⚠️ THE DEFECT, 1.0.1 and earlier. Nexus's PTT Method default is `vox`, so no `-P` is
    /// passed and Hamlib's `rig_open` takes the `RIG_PTT_NONE` arm, which `break`s without
    /// touching a pin — while the port's driver has just raised both. On an interface that keys
    /// on RTS that is the radio put into transmit BY CONNECTING, and held there for the session.
    /// Both lines are held low, because both key transmitters in the field: RTS is the reported
    /// one, DTR is the same defect on the equally common DTR-keyed interface (and on a DTR-keyed
    /// CW interface it is a continuous key-down).
    #[test]
    fn a_serial_rig_on_the_vox_default_holds_both_lines_low() {
        let args = rigctld_args(
            3073,
            "/dev/ttyUSB0",
            38400,
            4532,
            false,
            None,
            ControlLines::hold_low(),
        );
        assert!(
            holds(&args, "rts", "OFF"),
            "RTS left high on connect: {args:?}"
        );
        assert!(
            holds(&args, "dtr", "OFF"),
            "DTR left high on connect: {args:?}"
        );
    }

    /// ⭐ TRANSMIT SAFETY: a REAL port keeps both holds. [`holds_for_port`] drops them only for a
    /// port proved to have no modem lines; for every other port the arguments are the ones the
    /// hold-low default always produced, through the same narrowing [`spawn_rigctld`] applies,
    /// on an Icom (both lines settable) and with the operator's High wish too. The virtual
    /// port beside it gets no `<line>_state` at all — the one difference.
    #[test]
    fn a_real_port_keeps_its_holds_and_only_a_virtual_one_drops_them() {
        let settable = SettableLines {
            rts: true,
            dtr: true,
            ..SettableLines::default()
        };
        for want in [ControlLines::hold_low(), high_both()] {
            let args = |no_lines: bool| {
                let lines = resolve_lines(settable, holds_for_port(want, no_lines), false);
                rigctld_args(3073, "/dev/ttyUSB0", 115200, 4532, false, None, lines)
            };
            let level = if want.rts == LineState::High {
                "ON"
            } else {
                "OFF"
            };
            let real = args(false);
            assert!(holds(&real, "rts", level), "{real:?}");
            assert!(holds(&real, "dtr", level), "{real:?}");
            assert_eq!(
                real,
                rigctld_args(
                    3073,
                    "/dev/ttyUSB0",
                    115200,
                    4532,
                    false,
                    None,
                    resolve_lines(settable, want, false)
                ),
                "a real port's arguments are exactly as before"
            );
            let virt = args(true);
            assert!(
                !virt
                    .iter()
                    .any(|a| a.ends_with("_state=OFF") || a.ends_with("_state=ON")),
                "no line hold on a port with no lines: {virt:?}"
            );
        }
        // The keying-line declaration is a line hold too.
        let keyed = ControlLines {
            keying_line: LineState::Low,
            ..ControlLines::hold_low()
        };
        assert_eq!(holds_for_port(keyed, false), keyed);
        assert_eq!(
            holds_for_port(keyed, true).keying_line,
            LineState::Untouched
        );
    }

    /// ⚠️ THE INVARIANT THAT OUTRANKS THE FIX: an operator who keys by RTS or DTR must still
    /// key. Hamlib REFUSES to open a rig asked to set the state of the line it is keying with —
    /// `rig.c` `rig_open` returns `-RIG_ECONF`, observed from the bundled rigctld 4.7.1 as
    /// `rig_open: cannot set RTS with PTT by RTS "COM99"` and
    /// `rig_open: cannot set DTR with PTT by DTR "COM99"` — and it does NOT exit on that, it
    /// serves a rig it never opened. So this is not a preference: setting the keying line is
    /// silently dead CAT *and* dead keying at once. The OTHER line is still held, which the same
    /// binary confirms is accepted (`-m 1007 -P RTS -p COM99 -C dtr_state=OFF` reaches
    /// `serial_open`).
    #[test]
    fn the_keying_line_is_never_given_a_state() {
        for want in [ControlLines::hold_low(), high_both()] {
            let rts = rigctld_args(
                3073,
                "COM5",
                38400,
                4532,
                false,
                Some(crate::rig::SerialLine::Rts),
                want,
            );
            assert!(
                says_nothing_about(&rts, "rts"),
                "would ask Hamlib to set the RTS keying line — it refuses to open: {rts:?}"
            );
            assert!(
                !says_nothing_about(&rts, "dtr"),
                "DTR is not the keying line: {rts:?}"
            );

            let dtr = rigctld_args(
                3073,
                "COM5",
                38400,
                4532,
                false,
                Some(crate::rig::SerialLine::Dtr),
                want,
            );
            assert!(
                says_nothing_about(&dtr, "dtr"),
                "would ask Hamlib to set the DTR keying line — it refuses to open: {dtr:?}"
            );
            assert!(
                !says_nothing_about(&dtr, "rts"),
                "RTS is not the keying line: {dtr:?}"
            );
        }
    }

    fn high_both() -> ControlLines {
        ControlLines {
            rts: LineState::High,
            dtr: LineState::High,
            ..Default::default()
        }
    }

    /// A backend whose serial handshake is hardware owns RTS as a flow-control output; asking to
    /// set it is refused whatever the PTT type (`rig_open: cannot set RTS with hardware
    /// handshake "COM99"`, observed on model 1042). DTR is not a flow-control line and is
    /// unaffected — also observed.
    #[test]
    /// ⚠️ REVERSED 2026-08-08 (#44). This used to assert RTS was left alone on a
    /// hardware-handshake backend, and leaving it alone is what keyed vk6mo's TS-2000 the
    /// moment Nexus connected: RTS asserted as flow control, and a Digirig keys on RTS. We now
    /// drop the declared handshake so the line can be held low. The rest of the old assertion
    /// stands — DTR was never the problem.
    fn a_hardware_handshake_backend_gives_up_its_handshake_so_rts_can_be_held() {
        // deliberate=true: the port enumerates as a Digirig-class keying cable — the #44
        // wiring, where RTS IS the PTT and flow control is fiction.
        let lines = resolve_lines(
            parse_settable_lines(&show_conf("RIG", Some("Hardware"))),
            ControlLines::hold_low(),
            true,
        );
        let args = rigctld_args(1042, "COM5", 38400, 4532, false, None, lines);
        assert!(
            args.windows(2)
                .any(|w| w[0] == "-C" && w[1] == "serial_handshake=None"),
            "the handshake has to go first or Hamlib refuses rts_state: {args:?}"
        );
        assert!(
            holds(&args, "rts", "OFF"),
            "the whole point: RTS held low so connecting cannot key: {args:?}"
        );
        assert!(holds(&args, "dtr", "OFF"), "DTR is still free: {args:?}");
    }

    /// ⛔ THE KD9TAW BENCH REGRESSION (2026-08-09), pinned. An FTDX10 / FT-991 on its OWN
    /// USB port — no interface cable, no serial keying line — with nothing but the shipped
    /// hold-low default: the rig's declared hardware handshake must SURVIVE. These rigs at
    /// their factory default (CAT RTS = ENABLE) gate CAT replies on the PC asserting RTS;
    /// the 2026-08-08 blanket override (handshake=None + rts_state=OFF) made both bench
    /// Yaesus completely CAT-dead while the native-CI-V Icoms kept working. Written to fail
    /// against that build.
    #[test]
    fn a_bare_rig_on_the_default_hold_keeps_its_hardware_handshake() {
        let lines = resolve_lines(
            parse_settable_lines(&show_conf("RIG", Some("Hardware"))),
            ControlLines::hold_low(),
            false, // not a keying cable, no serial keying line — the default, undelibrate case
        );
        assert!(
            !lines.handshake_none,
            "the blanket safety default must never cost a rig its handshake"
        );
        let args = rigctld_args(1042, "COM5", 38400, 4532, false, None, lines);
        assert!(
            !args.iter().any(|a| a.starts_with("serial_handshake")),
            "an FTDX10 with CAT RTS = ENABLE goes CAT-dead the moment this flag appears: {args:?}"
        );
        assert!(
            says_nothing_about(&args, "rts"),
            "and RTS stays untouched — flow control keeps working: {args:?}"
        );
        // DTR is not flow control: the safety hold still applies there.
        assert!(holds(&args, "dtr", "OFF"), "{args:?}");
    }

    /// ⭐ #145 ON THE COMMAND LINE, AS AMENDED BY #200 — the scene the reporter runs: PTT
    /// method = serial RTS with the PTT port left blank, so keying rides the CAT port.
    ///
    /// The first half of this test used to pin the pre-#145 bug itself ("rigctld is launched
    /// saying nothing whatever about RTS … and it must not change under an upgrade"), on the
    /// #145 ruling that a fourth inference would be a fourth guess about a cable. #200 (a
    /// TS-2000 keyed from launch to exit on Windows) is the field proof that for the
    /// HARDWARE-handshake backends the silence was the transmitter-keying bug, and the
    /// narrow keyed-RTS exception is not a cable guess: the operator's own PTT declaration
    /// makes the flow-control collision certain. What still holds from the old pin:
    /// `rts_state` is never emitted for the keying line — only the handshake is spoken for.
    #[test]
    fn keying_on_the_cat_port_frees_the_handshake_and_still_says_no_rts_state() {
        let ptt = Some(crate::rig::SerialLine::Rts);
        let settable = parse_settable_lines(&show_conf("RTS", Some("Hardware")));
        // The shipped hold-low default with neither declaration made: the handshake is freed
        // (that is the #200 fix), and RTS itself still goes unmentioned.
        let lines = resolve_lines(settable, ControlLines::hold_low(), true);
        let args = rigctld_args(1035, "COM5", 38400, 4532, false, ptt, lines);
        assert!(
            says_nothing_about(&args, "rts"),
            "no rts_state on the keying line, ever: {args:?}"
        );
        assert!(
            args.windows(2)
                .any(|w| w[0] == "-C" && w[1] == "serial_handshake=None"),
            "the #200 un-key: hardware flow control must not hold the key line up: {args:?}"
        );

        // THE FIX — the operator declares what only they can see, and both reach the daemon.
        let declared = ControlLines {
            handshake: Handshake::None,
            keying_line: LineState::Low,
            ..ControlLines::hold_low()
        };
        let lines = resolve_lines(settable, declared, true);
        let args = rigctld_args(1035, "COM5", 38400, 4532, false, ptt, lines);
        assert!(
            holds(&args, "rts", "OFF"),
            "the keying line's idle state is now stated, not left to the driver: {args:?}"
        );
        assert!(
            args.windows(2)
                .any(|w| w[0] == "-C" && w[1] == "serial_handshake=None"),
            "and the declared handshake goes with it: {args:?}"
        );
        assert_eq!(
            args.iter()
                .filter(|a| a.starts_with("serial_handshake="))
                .count(),
            1,
            "exactly ONE serial_handshake argument, whichever decided it: {args:?}"
        );
    }

    /// The declaration is a DECLARATION, not another guess: each of the four handshake values
    /// reaches Hamlib verbatim, `auto` still infers, and `Hardware` refuses to free RTS even
    /// where the inference would have.
    #[test]
    fn a_declared_handshake_replaces_the_inference_in_both_directions() {
        // The vk6mo case the inference DOES reach: a Digirig-class cable on a hardware-handshake
        // rig, RTS not the keying line. `auto` still frees RTS, exactly as before.
        let settable = parse_settable_lines(&show_conf("RIG", Some("Hardware")));
        let inferred = resolve_lines(settable, ControlLines::hold_low(), true);
        assert!(
            inferred.handshake_none,
            "control: the inference still fires"
        );
        assert!(holds(
            &rigctld_args(1042, "COM5", 38400, 4532, false, None, inferred),
            "rts",
            "OFF"
        ));

        // …and an operator who declares Hardware keeps their flow control, override or not.
        let hw = resolve_lines(
            settable,
            ControlLines {
                handshake: Handshake::Hardware,
                ..ControlLines::hold_low()
            },
            true,
        );
        assert!(
            !hw.handshake_none,
            "a declared Hardware handshake is never overridden by the inference"
        );
        let args = rigctld_args(1042, "COM5", 38400, 4532, false, None, hw);
        assert!(
            args.windows(2)
                .any(|w| w[0] == "-C" && w[1] == "serial_handshake=Hardware"),
            "{args:?}"
        );
        assert!(
            says_nothing_about(&args, "rts"),
            "RTS stays theirs: {args:?}"
        );

        // Every token is Hamlib's own spelling — `conf.c` matches with `strcmp`, and a wrong
        // case is `Invalid parameter`, which exits rigctld with status 2 before it listens.
        for (setting, token) in [
            ("none", "None"),
            ("hardware", "Hardware"),
            ("xonxoff", "XONXOFF"),
        ] {
            let lines = ControlLines {
                handshake: Handshake::from_setting(setting),
                ..ControlLines::hold_low()
            };
            let args = rigctld_args(1042, "COM5", 38400, 4532, false, None, lines);
            assert!(
                args.windows(2)
                    .any(|w| w[0] == "-C" && w[1] == format!("serial_handshake={token}")),
                "{setting} must reach Hamlib as {token}: {args:?}"
            );
        }
        // Anything unreadable — an empty string, a half-wired UI, a hand-edited file — is
        // `Auto`, i.e. change nothing.
        for junk in ["", "  ", "AUTO", "yes please"] {
            assert_eq!(Handshake::from_setting(junk), Handshake::Auto, "{junk:?}");
        }
    }

    /// ⭐ A declared Hardware handshake never travels with an `rts_state`, whatever the backend
    /// says about its own handshake. Hamlib's `rig_open` (4.7.1 `src/rig.c:1241-1249`) checks
    /// the RUNTIME handshake, so `-C serial_handshake=Hardware` together with any
    /// `-C rts_state=…` is `cannot set RTS with hardware handshake` and `-RIG_ECONF`: rigctld
    /// stays up serving a rig it never opened. A TS-480 declares `RIG_HANDSHAKE_NONE` in its
    /// caps (`rigs/kenwood/ts480.c:1338`), so the dump calls RTS settable and the shipped
    /// hold-low default used to ride along with the operator's Hardware declaration — CAT that
    /// connects and does nothing, on a radio that needs RTS/CTS.
    ///
    /// The table: a Kenwood (backend handshake None), a Yaesu (backend Hardware) and an Icom
    /// (backend None), each under the three declarations, plus `Auto` as the control. DTR is
    /// not flow control and keeps its hold in every row.
    #[test]
    fn a_declared_hardware_handshake_never_travels_with_an_rts_state() {
        // (model, what the backend itself declares)
        let rigs = [(2028, "None"), (1042, "Hardware"), (3073, "None")];
        for (model, backend) in rigs {
            let settable = parse_settable_lines(&show_conf("RIG", Some(backend)));
            for (declared, token, rts_held) in [
                (Handshake::None, "None", true),
                (Handshake::XonXoff, "XONXOFF", true),
                (Handshake::Hardware, "Hardware", false),
            ] {
                let want = ControlLines {
                    handshake: declared,
                    ..ControlLines::hold_low()
                };
                // A bare rig on its own USB port: no keying cable, no serial keying line.
                let lines = resolve_lines(settable, want, false);
                let args = rigctld_args(model, "COM5", 115200, 4532, false, None, lines);
                let hs: Vec<&String> = args
                    .iter()
                    .filter(|a| a.starts_with("serial_handshake="))
                    .collect();
                assert_eq!(
                    hs,
                    [&format!("serial_handshake={token}")],
                    "model {model} ({backend}), declared {declared:?}: {args:?}"
                );
                if rts_held {
                    assert!(
                        holds(&args, "rts", "OFF"),
                        "model {model}, {declared:?}: RTS is free, the hold applies: {args:?}"
                    );
                } else {
                    assert!(
                        says_nothing_about(&args, "rts"),
                        "model {model} ({backend}): Hamlib refuses rts_state with a hardware \
                         handshake and CAT never opens: {args:?}"
                    );
                }
                assert!(
                    holds(&args, "dtr", "OFF"),
                    "model {model}, {declared:?}: DTR is not flow control: {args:?}"
                );
            }
        }

        // Controls on `Auto`, unchanged: the TS-480 keeps the hold-low default with no handshake
        // said, and the Yaesu keeps its own hardware handshake untouched (its factory CAT RTS =
        // ENABLE gates replies on RTS — the bench regression pinned above).
        for (model, backend, rts_held) in [(2028, "None", true), (1042, "Hardware", false)] {
            let settable = parse_settable_lines(&show_conf("RIG", Some(backend)));
            let lines = resolve_lines(settable, ControlLines::hold_low(), false);
            let args = rigctld_args(model, "COM5", 115200, 4532, false, None, lines);
            assert!(
                !args.iter().any(|a| a.starts_with("serial_handshake")),
                "{model}: {args:?}"
            );
            assert_eq!(
                holds(&args, "rts", "OFF"),
                rts_held,
                "{model} ({backend}): {args:?}"
            );
            assert_eq!(says_nothing_about(&args, "rts"), !rts_held, "{args:?}");
        }

        // The operator's explicit HIGH wish on a port where RTS keys nothing: still no
        // `rts_state`, and DTR takes the wish.
        let settable = parse_settable_lines(&show_conf("RIG", Some("None")));
        let high = resolve_lines(
            settable,
            ControlLines {
                handshake: Handshake::Hardware,
                ..high_both()
            },
            true,
        );
        let args = rigctld_args(2028, "COM5", 115200, 4532, false, None, high);
        assert!(says_nothing_about(&args, "rts"), "{args:?}");
        assert!(holds(&args, "dtr", "ON"), "{args:?}");
        // A DTR keying line is not flow control and is still stated; RTS keys nothing here.
        let keyed = ControlLines {
            handshake: Handshake::Hardware,
            keying_line: LineState::Low,
            ..ControlLines::hold_low()
        };
        let args = rigctld_args(
            2028,
            "COM5",
            115200,
            4532,
            false,
            Some(crate::rig::SerialLine::Dtr),
            keyed,
        );
        assert!(holds(&args, "dtr", "OFF"), "{args:?}");
        assert!(says_nothing_about(&args, "rts"), "{args:?}");
    }

    /// ⛔ A declared Hardware handshake on a port where RTS KEYS THE TRANSMITTER must never
    /// produce an argument vector that opens the port. Hardware flow control asserts RTS from
    /// port-open, and on Windows the un-key is refused and reported as success (the #200
    /// mechanism), so an opened port is the rig keyed from connect with PTT unable to drop it.
    /// The `rts_state` stays in these two cases, so Hamlib refuses the open (`rig.c:1241`):
    /// - (a) the interface keys on RTS (declared, or a recognised keying cable), PTT not RTS;
    /// - (b) PTT = RTS on the CAT port with an explicit keying-line state — here built by hand
    ///   WITHOUT `rts_keys`, so the `ptt_line` recheck in the builder is what holds.
    #[test]
    fn a_hardware_handshake_where_rts_keys_the_transmitter_keeps_its_rts_state() {
        let settable = parse_settable_lines(&show_conf("RIG", Some("None")));
        // (a)
        let a = resolve_lines(
            settable,
            ControlLines {
                handshake: Handshake::Hardware,
                rts_keys: true,
                ..ControlLines::hold_low()
            },
            true,
        );
        assert!(a.rts_keys, "resolve_lines carries the keying fact through");
        let args = rigctld_args(2028, "COM5", 115200, 4532, false, None, a);
        assert!(
            holds(&args, "rts", "OFF"),
            "RTS keys the rig: the pair must stay refused, never an opened port: {args:?}"
        );
        // (b)
        let b = ControlLines {
            handshake: Handshake::Hardware,
            keying_line: LineState::Low,
            ..ControlLines::hold_low()
        };
        let args = rigctld_args(
            2028,
            "COM5",
            115200,
            4532,
            false,
            Some(crate::rig::SerialLine::Rts),
            b,
        );
        assert!(
            holds(&args, "rts", "OFF"),
            "the keying line's own state stays, so Hamlib refuses the open: {args:?}"
        );
    }

    /// ⛔ …and the launch itself is refused, before any daemon runs, with a sentence the operator
    /// can act on — (a), (b), and (b'): PTT = RTS on the CAT port with the keying line left on
    /// its default, which says no `rts_state` at all and so was keyed from connect even before
    /// the #432 fix. Negative controls: the reporter's plain cable, and every other handshake.
    #[test]
    fn spawn_refuses_a_hardware_handshake_where_rts_keys_the_transmitter() {
        let hw = ControlLines {
            handshake: Handshake::Hardware,
            ..ControlLines::hold_low()
        };
        let rts = Some(crate::rig::SerialLine::Rts);
        let facts = |ptt_line, rts_declared, rts_keys| KeyingFacts {
            ptt_line,
            rts_declared,
            rts_keys,
            ..KeyingFacts::default()
        };
        let cases = [
            ("(a) interface keys RTS", facts(None, true, false), hw),
            (
                "(b) RTS PTT, explicit keying line",
                facts(rts, false, false),
                ControlLines {
                    keying_line: LineState::Low,
                    ..hw
                },
            ),
            (
                "(b') RTS PTT, keying line on its default",
                facts(rts, false, false),
                hw,
            ),
            // A monitor: the daemon gets no `-P` (read-only), but the RADIO keys on RTS — its
            // PTT, or a CW keyline on this port's RTS — and flow control would key it.
            (
                "(c) monitor whose radio keys on RTS, no -P",
                facts(None, false, true),
                hw,
            ),
        ];
        for (name, keying, want) in cases {
            assert!(launch_refused("COM99", false, &keying, &want), "{name}");
            match spawn_rigctld(2028, "COM99", 115200, 45_432, false, keying, want) {
                Err(e) => {
                    assert!(is_handshake_refusal(&e), "{name}: refused by type: {e}");
                    assert_eq!(e.kind(), std::io::ErrorKind::InvalidInput, "{name}: {e}");
                    assert_eq!(e.to_string(), HARDWARE_HANDSHAKE_RTS_KEYS, "{name}");
                }
                Ok(_) => panic!("{name}: a daemon was launched on a port it would key"),
            }
        }
        // Any other launch error is not the refusal.
        assert!(!is_handshake_refusal(&std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            HARDWARE_HANDSHAKE_RTS_KEYS
        )));

        // Negative controls: the reporter (Hardware, RTS keys nothing) launches; RTS keying with
        // any other handshake launches as before; a network transport has no RTS pin.
        assert!(
            handshake_refusal(&hw).is_none(),
            "the #432 reporter's own setup"
        );
        assert!(!launch_refused(
            "COM99",
            false,
            &facts(None, false, false),
            &hw
        ));
        assert!(!launch_refused(
            "192.168.1.5:4532",
            true,
            &facts(rts, true, true),
            &hw
        ));
        for h in [Handshake::Auto, Handshake::None, Handshake::XonXoff] {
            let lines = ControlLines {
                handshake: h,
                rts_keys: true,
                ..ControlLines::hold_low()
            };
            assert!(handshake_refusal(&lines).is_none(), "{h:?}");
            assert!(!launch_refused(
                "COM99",
                false,
                &facts(rts, true, true),
                &lines
            ));
        }
        // A DTR keying line does not make RTS key anything.
        assert!(!rts_keys_transmitter(
            &facts(Some(crate::rig::SerialLine::Dtr), false, false),
            "COM99"
        ));
        assert!(rts_keys_transmitter(&facts(rts, false, false), "COM99"));
        assert!(rts_keys_transmitter(&facts(None, true, false), "COM99"));
        assert!(rts_keys_transmitter(&facts(None, false, true), "COM99"));
    }

    /// The keying line's idle state: emitted only for the line we are actually keying with,
    /// only on an explicit declaration, and never over a transport that has no control lines.
    #[test]
    fn the_keying_lines_idle_state_is_emitted_only_where_it_means_something() {
        let declared = ControlLines {
            keying_line: LineState::High,
            ..ControlLines::hold_low()
        };
        // DTR keying → `dtr_state`, and RTS keeps the ordinary hold-low.
        let args = rigctld_args(
            1035,
            "COM5",
            38400,
            4532,
            false,
            Some(crate::rig::SerialLine::Dtr),
            declared,
        );
        assert!(
            holds(&args, "dtr", "ON"),
            "the keying line is DTR: {args:?}"
        );
        assert!(
            holds(&args, "rts", "OFF"),
            "and the non-keying line still takes the operator's own hold: {args:?}"
        );
        // No keying line at all: nothing to say about one.
        let args = rigctld_args(1035, "COM5", 38400, 4532, false, None, declared);
        assert!(holds(&args, "rts", "OFF") && holds(&args, "dtr", "OFF"));
        assert_eq!(
            args.iter().filter(|a| a.contains("_state=")).count(),
            2,
            "no third line appears from nowhere: {args:?}"
        );
        // A network rig has no control lines — the same gate the other two flags sit behind.
        let args = rigctld_args(
            2,
            "192.168.1.50:4992",
            38400,
            4532,
            true,
            Some(crate::rig::SerialLine::Rts),
            declared,
        );
        assert!(
            !args.iter().any(|a| a.contains("_state=")),
            "a TCP rig has no RTS pin: {args:?}"
        );
        // And the default says nothing, which is every release up to now.
        for junk in ["", "auto", "untouched", "nonsense"] {
            assert_eq!(
                LineState::from_keying_setting(junk),
                LineState::Untouched,
                "{junk:?}"
            );
        }
        assert_eq!(LineState::from_keying_setting("low"), LineState::Low);
        assert_eq!(LineState::from_keying_setting("HIGH"), LineState::High);
    }

    /// The `rts_deliberate` answer itself: a Digirig enumerates as a keying interface, a
    /// rig's own USB port does not, and an unknown port claims nothing.
    #[test]
    fn keying_interface_recognition_separates_cables_from_rigs() {
        use crate::ports::UsbPort;
        let ports = vec![
            UsbPort {
                port_name: "COM7".into(),
                vid: 0x10C4,
                pid: 0xEA60,
                product: "Digirig Mobile".into(),
                manufacturer: "Silicon Labs".into(),
                ..Default::default()
            },
            UsbPort {
                port_name: "COM5".into(),
                vid: 0x10C4,
                pid: 0xEA60,
                product: "FTDX10".into(),
                manufacturer: "Yaesu".into(),
                ..Default::default()
            },
        ];
        assert!(crate::usbrig::keying_interface_in(&ports, "COM7"));
        assert!(
            crate::usbrig::keying_interface_in(&ports, "com7"),
            "case-insensitive"
        );
        assert!(
            !crate::usbrig::keying_interface_in(&ports, "COM5"),
            "same VID/PID as the Digirig — the PRODUCT string is what separates them"
        );
        assert!(
            !crate::usbrig::keying_interface_in(&ports, "COM9"),
            "unknown port claims nothing"
        );
    }

    /// ⭐ Linux: a Digirig saved by its permanent `/dev/serial/by-id/` link is still the keying
    /// cable it is. The enumeration lists the `ttyUSBn` node the link points at, so a match by
    /// spelling alone said "not a keying interface" for every renamed port, and the
    /// Hardware-handshake drop and refusal both lost the cable. A link to another node is still
    /// another port.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_digirig_saved_by_its_by_id_link_is_still_a_keying_interface() {
        use crate::ports::UsbPort;
        let dev = std::env::temp_dir().join(format!("nexus-keyif-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dev);
        std::fs::create_dir_all(dev.join("by-id")).unwrap();
        let at = |p: &str| dev.join(p).to_string_lossy().into_owned();
        for n in ["ttyUSB0", "ttyUSB1"] {
            std::fs::write(dev.join(n), b"").unwrap();
        }
        std::os::unix::fs::symlink("../ttyUSB0", dev.join("by-id/usb-Digirig-if00-port0")).unwrap();
        std::os::unix::fs::symlink("../ttyUSB1", dev.join("by-id/usb-FTDX10-if00-port0")).unwrap();
        let ports = vec![
            UsbPort {
                port_name: at("ttyUSB0"),
                vid: 0x10C4,
                pid: 0xEA60,
                product: "Digirig Mobile".into(),
                manufacturer: "Silicon Labs".into(),
                ..Default::default()
            },
            UsbPort {
                port_name: at("ttyUSB1"),
                vid: 0x10C4,
                pid: 0xEA60,
                product: "FTDX10".into(),
                manufacturer: "Yaesu".into(),
                ..Default::default()
            },
        ];
        let digirig = at("by-id/usb-Digirig-if00-port0");
        let ftdx10 = at("by-id/usb-FTDX10-if00-port0");
        let keying = crate::usbrig::keying_interface_in(&ports, &digirig);
        let rig = crate::usbrig::keying_interface_in(&ports, &ftdx10);
        let _ = std::fs::remove_dir_all(&dev);
        assert!(keying, "the Digirig, by its by-id link");
        assert!(!rig, "the radio's own port, by its by-id link");
    }

    /// The override is not a blanket one. A backend that already leaves RTS free gets no
    /// handshake flag — without this, the test above passes just as well for a hook that
    /// emits it unconditionally, and every operator loses their flow control for nothing.
    #[test]
    fn a_handshake_free_backend_is_left_alone() {
        let lines = resolve_lines(
            parse_settable_lines(&show_conf("RIG", Some("None"))),
            ControlLines::hold_low(),
            false,
        );
        let args = rigctld_args(1042, "COM5", 38400, 4532, false, None, lines);
        assert!(
            !args.iter().any(|a| a.starts_with("serial_handshake")),
            "nothing to free — the line was already ours: {args:?}"
        );
        assert!(
            holds(&args, "rts", "OFF"),
            "and RTS is still held: {args:?}"
        );
    }

    /// Issue #200 (TS-2000 + Digirig, Windows): keying with RTS on a backend that declares
    /// HARDWARE handshake must free the handshake, or the rig is keyed from the moment the
    /// port opens. Windows maps handshake=Hardware to RTS_CONTROL_HANDSHAKE — the driver
    /// asserts RTS (the key line) continuously, and Hamlib's own un-key at rig_open
    /// (`ser_set_rts(pttp, 0)`) is an EscapeCommFunction the driver refuses and Hamlib's
    /// termios shim swallows (hamlib-4.7.1 lib/termios.c:3305-3321, 3590). With
    /// `serial_handshake=None` on the argv, the same rig_open un-key genuinely drives the
    /// pin, and PTT toggles it from then on. `rts_state` stays unemittable on the keying
    /// line — that half of the old rule was and is true.
    #[test]
    fn keying_with_rts_on_a_hardware_handshake_backend_frees_the_handshake() {
        let settable = parse_settable_lines(&show_conf("RTS", Some("Hardware")));
        assert!(
            settable.keying_rts_on_hardware_handshake,
            "the dump positively said both: RTS is the keying line AND the handshake is Hardware"
        );
        let lines = resolve_lines(settable, ControlLines::hold_low(), true);
        assert!(
            lines.handshake_none,
            "the incoherent flow control must be dropped"
        );
        let args = rigctld_args(
            2014,
            "COM4",
            19200,
            4532,
            false,
            Some(crate::rig::SerialLine::Rts),
            lines,
        );
        assert!(
            args.windows(2)
                .any(|w| w[0] == "-C" && w[1] == "serial_handshake=None"),
            "the un-key at rig_open only works once RTS stops being flow control: {args:?}"
        );
        assert!(says_nothing_about(&args, "rts"), "{args:?}");
    }

    /// The #200 override is not a blanket one either. A backend whose handshake already
    /// leaves RTS free has nothing to drop; an operator-DECLARED Hardware handshake outranks
    /// the inference (#145 — their declaration is about their cable, not ours to trade); and
    /// an unclassifiable handshake token claims nothing, exactly as everywhere else in this
    /// module.
    #[test]
    fn the_keyed_rts_handshake_override_fires_only_on_a_positive_hardware_declaration() {
        // Backend says None: nothing to free.
        let free = parse_settable_lines(&show_conf("RTS", Some("None")));
        assert!(!free.keying_rts_on_hardware_handshake);
        let lines = resolve_lines(free, ControlLines::hold_low(), true);
        assert!(!lines.handshake_none, "the line was already ours");
        // Operator declared Hardware: the declaration wins, keyed line or not.
        let hw = parse_settable_lines(&show_conf("RTS", Some("Hardware")));
        let declared = resolve_lines(
            hw,
            ControlLines {
                handshake: Handshake::Hardware,
                ..ControlLines::hold_low()
            },
            true,
        );
        assert!(
            !declared.handshake_none,
            "a declared Hardware handshake is the operator's to keep"
        );
        // Unclassifiable token: the stale-vocabulary discipline claims nothing.
        let odd = show_conf("RTS", Some("Hardware")).replace("Hardware", "RtsCtsPlus");
        assert!(!parse_settable_lines(&odd).keying_rts_on_hardware_handshake);
    }

    /// ⚠️ REWRITTEN FOR #200 — the old name here was `keying_with_rts_is_not_something_the_
    /// override_can_rescue`, and its premise ("trading the operator's handshake away here
    /// would buy nothing at all") was FALSIFIED by a field report: it buys the un-key at
    /// rig_open. What SURVIVES of the old rule is pinned above (`rts_state` still never
    /// emitted for the keying line) and here: `rts_taken_by_handshake` stays false when
    /// keying with RTS, because that field means "the ORDINARY override can lift this", and
    /// the keyed case rides its own flag with its own narrower conditions.
    #[test]
    fn keying_with_rts_still_does_not_masquerade_as_the_ordinary_handshake_refusal() {
        let settable = parse_settable_lines(&show_conf("RTS", Some("Hardware")));
        assert!(
            !settable.rts_taken_by_handshake,
            "keyed-RTS is refusal #1, not refusal #2 — it must not enable the ordinary override"
        );
    }

    /// An operator who asked for `Untouched` keeps their flow control. The override exists to
    /// deliver a hold that was asked for, never as an opinion about handshakes.
    #[test]
    fn an_untouched_wish_gives_up_no_handshake() {
        let lines = resolve_lines(
            parse_settable_lines(&show_conf("RIG", Some("Hardware"))),
            ControlLines {
                rts: LineState::Untouched,
                dtr: LineState::Low,
                ..ControlLines::default()
            },
            true,
        );
        assert!(!lines.handshake_none, "nothing was asked for on RTS");
        let args = rigctld_args(1042, "COM5", 38400, 4532, false, None, lines);
        assert!(
            !args.iter().any(|a| a.starts_with("serial_handshake")),
            "{args:?}"
        );
    }

    /// A handshake token we cannot classify claims NOTHING — it must not be read as "not
    /// Hardware, therefore fine" NOR as "not free, therefore override". This is the
    /// stale-vocabulary guard the module is built around, applied to the new field.
    #[test]
    fn an_unclassifiable_handshake_buys_no_override() {
        let odd = show_conf("RIG", Some("Hardware")).replace("Hardware", "RtsCtsPlus");
        let settable = parse_settable_lines(&odd);
        assert!(!settable.rts, "unreadable means claim nothing");
        assert!(
            !settable.rts_taken_by_handshake,
            "and claiming nothing must not turn into overriding on a guess"
        );
    }

    /// A TCP transport has no control lines at all, and Hamlib does not even offer the config
    /// parameters for a non-serial backend. No line flags may appear — on either gate.
    #[test]
    fn a_network_rig_gets_no_line_flags() {
        let net = rigctld_args(
            23005,
            "192.168.1.50:4992",
            38400,
            4532,
            true,
            None,
            ControlLines::hold_low(),
        );
        assert!(
            !net.iter().any(|a| a == "-C"),
            "a TCP rig has no control lines: {net:?}"
        );

        let no_dev = rigctld_args(1, "", 38400, 4532, false, None, ControlLines::hold_low());
        assert_eq!(
            no_dev,
            vec!["-vvv", "-m", "1", "-T", "127.0.0.1", "-t", "4532"]
        );
    }

    /// ⚠️ THE P1 REGRESSION, by name. Both dumps are real `rigctld 4.7.1 -m <model> -L` output
    /// with NO `-P` — i.e. exactly what Nexus asks on its `vox` default. Round two of this fix
    /// exists because the first read `--dump-caps`, which prints `PTT type: None` for every one
    /// of the 309 models, and so suppressed the flag only when NEXUS had named the keying line.
    /// These two backends name it themselves.
    #[test]
    fn a_backend_that_keys_on_its_own_serial_line_is_never_given_that_line() {
        // Yaesu FT-757GXII (model 1007) — keys by DTR.
        assert_eq!(
            parse_settable_lines(SHOW_CONF_FT757GXII),
            SettableLines {
                rts: true,
                dtr: false,
                ..Default::default()
            },
            "FT-757GXII keys on DTR by default: `rig_open: cannot set DTR with PTT by DTR`"
        );
        // Yaesu FT-980 (model 1031) — keys by RTS.
        assert_eq!(
            parse_settable_lines(SHOW_CONF_FT980),
            SettableLines {
                rts: false,
                dtr: true,
                ..Default::default()
            },
            "FT-980 keys on RTS by default: `rig_open: cannot set RTS with PTT by RTS`"
        );
        // …and it must survive all the way to the command line, on the vox default.
        let args = rigctld_args(
            1007,
            "COM5",
            4800,
            4532,
            false,
            None,
            resolve_lines(
                parse_settable_lines(SHOW_CONF_FT757GXII),
                ControlLines::hold_low(),
                false,
            ),
        );
        assert!(
            says_nothing_about(&args, "dtr"),
            "dead CAT on an FT-757GXII: {args:?}"
        );
        assert!(holds(&args, "rts", "OFF"), "RTS is still free: {args:?}");
    }

    /// ENUMERATION, not sampling: every token Hamlib's own `ptt_type` vocabulary contains gets a
    /// decision, and the decision is checked for BOTH lines. The vocabulary is read off the
    /// `Combo:` line of a real dump, so this test fails the moment Hamlib grows a token — which
    /// is the only way a serial-line PTT type could slip past unclassified.
    #[test]
    fn every_ptt_type_token_hamlib_offers_gets_the_right_decision() {
        let (_, vocabulary) = conf_param(SHOW_CONF_FT757GXII, "ptt_type")
            .expect("the fixture is a real --show-conf dump");
        let mut classified: Vec<&str> = PTT_TOKENS_NOT_A_LINE.to_vec();
        classified.push("RTS");
        classified.push("DTR");
        classified.sort_unstable();
        let mut offered = vocabulary.clone();
        offered.sort_unstable();
        assert_eq!(
            offered, classified,
            "Hamlib's ptt_type vocabulary has changed — every token must be classified before \
             any line may be set again"
        );

        for token in vocabulary {
            let got = parse_settable_lines(&show_conf(token, Some("None")));
            assert_eq!(
                got,
                SettableLines {
                    rts: token != "RTS",
                    dtr: token != "DTR",
                    ..Default::default()
                },
                "wrong decision for ptt_type={token}"
            );
        }
    }

    /// The vocabulary check is the guard against a Hamlib bump, so it has to FAIL CLOSED: a
    /// token we do not classify — whether it is the current value or merely offered alongside it
    /// — must leave both lines alone. Guessing "probably not a serial line" is how this reopens.
    #[test]
    fn an_unclassified_token_leaves_both_lines_alone() {
        // A value we do not know.
        let unknown_value = show_conf("SERIAL_RTS", Some("None"));
        assert_eq!(
            parse_settable_lines(&unknown_value),
            SettableLines::default()
        );
        // A vocabulary that has GROWN — the value is one we know, but a sibling token is not,
        // so we can no longer prove we understand what "RIG" excludes.
        let grown = show_conf("RIG", Some("None")).replace(
            "Combo: RIG, RIGMICDATA, DTR",
            "Combo: RIG, RIGMICDATA, DTR, RS232RTS",
        );
        assert_eq!(parse_settable_lines(&grown), SettableLines::default());
        // A handshake vocabulary that has grown: RTS can no longer be proved free. DTR does not
        // depend on the handshake and is unaffected.
        let grown_handshake = show_conf("RIG", Some("None")).replace(
            "Combo: None, XONXOFF, Hardware",
            "Combo: None, XONXOFF, DTRDSR",
        );
        assert_eq!(
            parse_settable_lines(&grown_handshake),
            SettableLines {
                rts: false,
                dtr: true,
                ..Default::default()
            }
        );
        // A vocabulary that is no longer printed at all. Without it we cannot tell a token we
        // classify from one that has merely not been added yet, so there is nothing to prove
        // safety with — and this is the only guard that notices a Hamlib change unprompted.
        let no_combo = show_conf("RIG", Some("None"))
            .replace(
                "\tCombo: RIG, RIGMICDATA, DTR, RTS, Parallel, CM108, GPIO, GPION, None\n",
                "",
            )
            .replace("\tCombo: None, XONXOFF, Hardware\n", "");
        assert_eq!(parse_settable_lines(&no_combo), SettableLines::default());
        // Nothing readable at all.
        assert_eq!(parse_settable_lines(""), SettableLines::default());
        assert_eq!(
            parse_settable_lines("ptt_type: \"x\"\n\tDefault: RIG, Value: RIG\n"),
            SettableLines::default(),
            "no rts_state/dtr_state parameter means this is not a serial backend"
        );
    }

    /// `serial_handshake` is read as an ALLOW-LIST, from the same field `rig_open` tests
    /// (`rp->parm.serial.handshake`) rather than the `ctrl=` string `dumpcaps` derives from it.
    /// Observed values: 3073/1007/1031 → `None`; 1042 (FTDX-10) → `Hardware`.
    #[test]
    fn the_handshake_is_read_as_an_allow_list() {
        assert!(parse_settable_lines(&show_conf("RIG", Some("None"))).rts);
        assert!(parse_settable_lines(&show_conf("RIG", Some("XONXOFF"))).rts);
        assert!(!parse_settable_lines(&show_conf("RIG", Some("Hardware"))).rts);
        // DTR is not a flow-control line: the handshake never takes it away.
        for h in ["None", "XONXOFF", "Hardware"] {
            assert!(
                parse_settable_lines(&show_conf("RIG", Some(h))).dtr,
                "handshake {h} must not affect DTR"
            );
        }
    }

    /// A backend with no serial port (NET rigctl, Dummy — both observed) offers no serial conf
    /// parameters at all, so there is nothing to say and no port-type string to misread.
    #[test]
    fn a_non_serial_backend_offers_no_line_parameters() {
        assert_eq!(
            parse_settable_lines(&show_conf("RIGMICDATA", None)),
            SettableLines::default()
        );
        assert_eq!(
            parse_settable_lines(&show_conf("RIG", None)),
            SettableLines::default()
        );
    }

    /// The operator override (P2). Nexus's default is Low; `Untouched` is the recovery hatch
    /// that restores exactly 1.0.1, and `High` is for an accessory drawing its supply from the
    /// line. What the operator asks for is only ever NARROWED by what Hamlib accepts — a wish
    /// can never talk us into a flag the daemon would refuse.
    #[test]
    fn the_operator_override_is_narrowed_by_what_hamlib_accepts() {
        let free = SettableLines {
            rts: true,
            dtr: true,
            ..Default::default()
        };
        assert_eq!(
            resolve_lines(free, ControlLines::hold_low(), false),
            ControlLines::hold_low()
        );
        assert_eq!(resolve_lines(free, high_both(), false), high_both());
        // Untouched is 1.0.1: nothing is emitted even where everything is settable.
        let untouched = rigctld_args(
            3073,
            "COM5",
            38400,
            4532,
            false,
            None,
            resolve_lines(free, ControlLines::default(), false),
        );
        assert!(!untouched.iter().any(|a| a == "-C"), "{untouched:?}");
        // High reaches the wire as Hamlib's own `ON`.
        let high = rigctld_args(
            3073,
            "COM5",
            38400,
            4532,
            false,
            None,
            resolve_lines(free, high_both(), false),
        );
        assert!(
            holds(&high, "rts", "ON") && holds(&high, "dtr", "ON"),
            "{high:?}"
        );
        // An unsettable line is Untouched whatever the operator asked for.
        let taken = SettableLines {
            rts: false,
            dtr: true,
            ..Default::default()
        };
        assert_eq!(
            resolve_lines(taken, high_both(), false),
            ControlLines {
                rts: LineState::Untouched,
                dtr: LineState::High,
                ..Default::default()
            }
        );
    }

    /// The stored setting is a string on `Settings`, so it can arrive empty (an older settings
    /// file, a UI that has not been taught the control yet) or misspelled. Everything that is
    /// not positively `untouched` or `high` means the SAFE default — never "leave it high".
    #[test]
    fn an_unrecognised_stored_setting_means_the_safe_default() {
        assert_eq!(LineState::from_setting("untouched"), LineState::Untouched);
        assert_eq!(LineState::from_setting("Untouched"), LineState::Untouched);
        assert_eq!(LineState::from_setting("high"), LineState::High);
        assert_eq!(LineState::from_setting(" HIGH "), LineState::High);
        assert_eq!(LineState::from_setting("low"), LineState::Low);
        assert_eq!(LineState::from_setting(""), LineState::Low);
        assert_eq!(LineState::from_setting("leave alone"), LineState::Low);
        // The type's own default is the no-op, so every `?`/fallback path in this module lands
        // on 1.0.1 rather than on a flag.
        assert_eq!(LineState::default(), LineState::Untouched);
        assert_eq!(
            ControlLines::default(),
            ControlLines {
                rts: LineState::Untouched,
                dtr: LineState::Untouched,
                ..Default::default()
            }
        );
    }

    /// A `--show-conf` value may legitimately contain the separator we split on (a pathname
    /// Default does), so the split must take the LAST occurrence.
    #[test]
    fn a_value_is_read_from_the_last_separator_not_the_first() {
        let dump = "rig_pathname: \"Path name to the device file of the rig\"\n\
                    \tDefault: /dev/rig, Value: \\\\.\\COM1\n\tString.\n";
        assert_eq!(conf_param(dump, "rig_pathname").unwrap().0, "\\\\.\\COM1");
    }
    /// THE GUARD THAT MAKES THE SWEEP SAFE, and the one thing here that can be proven on a box
    /// with no Hamlib on it. A process that never exits must be killed, not waited on: that is
    /// exactly what wedged every CI run on this repo for six hours at a time, with no output
    /// naming the test responsible.
    #[test]
    fn run_bounded_kills_a_process_that_would_never_finish() {
        let t0 = std::time::Instant::now();
        let out = run_bounded(std::ffi::OsStr::new("sleep"), &["300"], 1);
        assert!(
            out.is_none(),
            "a process that outlives the deadline yields None"
        );
        assert!(
            t0.elapsed() < std::time::Duration::from_secs(20),
            "it must give up at the deadline, not wait the process out: {:?}",
            t0.elapsed()
        );
    }

    /// ...and the other direction, so the guard is not passing by simply never working: a command
    /// that DOES finish comes back with its output intact.
    #[test]
    fn run_bounded_returns_the_output_of_a_command_that_finishes() {
        let out = run_bounded(std::ffi::OsStr::new("echo"), &["hello"], 10)
            .expect("a command that exits must produce output");
        assert!(out.status.success());
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "hello");
    }

    /// A binary that is not there is a skip, not a panic — the sweep is opportunistic.
    #[test]
    fn run_bounded_is_none_when_the_binary_does_not_exist() {
        assert!(run_bounded(std::ffi::OsStr::new("nexus-no-such-binary"), &["-l"], 5).is_none());
    }

    /// The daemon/client swap the sweep depends on.
    #[test]
    fn rigctl_is_found_beside_rigctld() {
        use std::ffi::OsString;
        assert_eq!(
            rigctl_beside(OsString::from("/usr/bin/rigctld")),
            OsString::from("/usr/bin/rigctl")
        );
        // The .exe arm, as a bare name: a Windows-style path with backslashes is a single
        // file_name on Unix (only `/` separates there), so spelling one here would test the host's
        // path rules rather than this function.
        assert_eq!(
            rigctl_beside(OsString::from("rigctld.exe")),
            OsString::from("rigctl.exe")
        );
        assert_eq!(
            rigctl_beside(OsString::from("/opt/hamlib/bin/rigctld.exe")),
            OsString::from("/opt/hamlib/bin/rigctl.exe")
        );
        // A bare name that no PATH directory holds is left a bare name.
        assert_eq!(
            rigctl_beside_in(OsString::from("rigctld"), std::ffi::OsStr::new("")),
            OsString::from("rigctl")
        );
        assert_eq!(
            rigctl_beside(OsString::from("something-else")),
            OsString::from("something-else")
        );
    }

    /// ⭐ THE DUMP AND THE DAEMON ARE ONE HAMLIB. A bare `rigctld` runs the first one on PATH, so
    /// its `rigctl` comes from that same directory: not from an earlier directory that holds only
    /// a `rigctl` (another Hamlib), and not left to a second PATH search that would find it.
    #[cfg(unix)]
    #[test]
    fn the_dump_comes_from_the_rigctl_beside_the_rigctld_that_runs() {
        use std::ffi::OsString;
        let root = std::env::temp_dir().join(format!("nexus-beside-{}", std::process::id()));
        let (only_rigctl, hamlib) = (root.join("other-hamlib"), root.join("this-hamlib"));
        std::fs::create_dir_all(&only_rigctl).expect("dir");
        std::fs::create_dir_all(&hamlib).expect("dir");
        std::fs::write(only_rigctl.join("rigctl"), b"").expect("rigctl");
        std::fs::write(hamlib.join("rigctl"), b"").expect("rigctl");
        std::fs::write(hamlib.join("rigctld"), b"").expect("rigctld");
        let path = std::env::join_paths([&only_rigctl, &hamlib]).expect("PATH");
        assert_eq!(
            rigctl_beside_in(OsString::from("rigctld"), &path),
            hamlib.join("rigctl").into_os_string()
        );
        // A resolved path keeps its own directory whatever PATH says.
        assert_eq!(
            rigctl_beside_in(OsString::from("/opt/h/bin/rigctld"), &path),
            OsString::from("/opt/h/bin/rigctl")
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Say that a test asserted NOTHING, in a way that cannot be mistaken for a pass — and
    /// refuse to say it at all under CI.
    ///
    /// `cargo test` CAPTURES `eprintln!` from a passing test, so the `SKIPPED:` lines this
    /// replaces went to a buffer nobody read: the sweep below reported green on every box
    /// without Hamlib, having enumerated no models. The notice goes to the process's real
    /// stderr instead, which libtest does not capture.
    ///
    /// On GitHub Actions it is not a skip but a failure. `ci.yml`'s setup step installs
    /// `libhamlib-utils` — which ships `rigctl` beside `rigctld` (verified against the Ubuntu
    /// noble package, 4.5.5-3.2build2) — and every step of this job runs after it, so a missing
    /// binary there means that install broke rather than that there is nothing to prove. (The
    /// older doc claim on this test that "CI has none" predates that step.)
    ///
    /// The discriminator is `GITHUB_ACTIONS`, not `CI`: it is `ci.yml`'s apt line that promises
    /// the binary, and `CI` is also set by `scripts/gates` on developer boxes that were promised
    /// nothing. Keying on `CI` would make the local gate permanently red there, and a gate that
    /// is always red is one everybody reads past.
    fn not_run(why: &str) {
        let promised = std::env::var_os("GITHUB_ACTIONS").is_some_and(|v| !v.is_empty());
        assert!(
            !promised,
            "{why} — and this is GitHub Actions, so this sweep must not self-skip: it would \
             report a pass having enumerated no models at all. `ci.yml`'s setup step installs \
             `libhamlib-utils`, which ships `rigctl`; if that step was dropped or failed, THAT \
             is the bug this failure is reporting. Point NEXUS_RIGCTL at a binary to run it."
        );
        use std::io::Write;
        let thread = std::thread::current();
        let mut err = std::io::stderr().lock();
        let _ = writeln!(
            err,
            "!! NOT RUN, and NOT A PASS: {} — {why}. Set NEXUS_RIGCTL to run the full sweep.",
            thread.name().unwrap_or("<unnamed test>")
        );
        let _ = err.flush();
    }

    /// Run a command and GIVE UP after `secs`, killing it. `None` for "could not run, or would not
    /// finish" — both of which mean the same thing to the sweep: skip this model.
    ///
    /// This exists because `Command::output()` has no timeout, and a process that never exits
    /// therefore hangs the whole test binary with no output to say which test it was. That is not
    /// hypothetical: it wedged every CI run on this repo for six hours at a time.
    fn run_bounded(
        bin: &std::ffi::OsStr,
        args: &[&str],
        secs: u64,
    ) -> Option<std::process::Output> {
        use std::process::Stdio;
        let mut child = Command::new(bin)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .ok()?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(secs);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => return child.wait_with_output().ok(),
                Ok(None) => {}
                Err(_) => return None,
            }
            if std::time::Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                eprintln!("run_bounded: {bin:?} {args:?} did not finish in {secs}s — killed");
                return None;
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
    }

    /// THE ENUMERATION, against the operator's own Hamlib rather than a fixture: for EVERY
    /// model `rigctld -l` lists, the flags Nexus would emit must not name the line that model's
    /// backend keys with. This is the guard a Hamlib bump cannot walk past — 4.7.1 has exactly
    /// two such backends (1007 FT-757GXII / DTR and 1031 FT-980 / RTS, both found by reading
    /// `.ptt_type` out of `rigs/**` for that exact version), and a future release adding a third
    /// would fail here without anyone having to notice the release note.
    ///
    /// Not run — audibly, and never under CI — when there is no rigctl to ask; see [`not_run`].
    /// The alternative, a baked-in model list, is the thing this whole module exists to avoid.
    /// Run it on a station machine, or point `NEXUS_RIGCTL` at a binary.
    #[test]
    fn no_model_is_ever_given_the_line_its_backend_keys_with() {
        // ⚠️ rigctl, THE CLIENT — never rigctld, the DAEMON. This asked the daemon to dump each
        // model's config and collected it with `.output()`, which waits for EOF. rigctld does not
        // exit, so on any machine that HAS Hamlib the first model blocked forever: `cargo test
        // --workspace` hung, and every CI run on this repo was killed at the six-hour limit having
        // never reported. It was invisible to anyone without Hamlib installed, because then the
        // binary is missing and the skip below fires instantly. `gen-hamlib-serial-speeds.mjs`
        // already uses `rigctl --dump-caps` for exactly this reason.
        let bin = std::env::var_os("NEXUS_RIGCTL")
            .or_else(|| std::env::var_os("NEXUS_RIGCTLD").map(rigctl_beside))
            .unwrap_or_else(|| rigctl_beside(resolve_rigctld()));
        // Bounded even so. The binary is right today; a future Hamlib could change what a flag
        // means, and the cost of being wrong here was six hours per run and a CI signal nobody
        // could trust.
        let Some(list) = run_bounded(&bin, &["-l"], 20) else {
            not_run(&format!("no usable rigctl to ask ({bin:?})"));
            return;
        };
        if !list.status.success() {
            not_run(&format!("`rigctl -l` failed ({bin:?})"));
            return;
        }
        let models: Vec<u32> = String::from_utf8_lossy(&list.stdout)
            .lines()
            .filter_map(|l| l.split_whitespace().next()?.parse().ok())
            .filter(|&m| m > 0)
            .collect();
        assert!(
            models.len() > 100,
            "`rigctld -l` listed only {}",
            models.len()
        );
        // THE ASKS RUN IN PARALLEL; THE CHECKS DO NOT. Each ask is a rigctl that spends about half
        // a second waiting (on Hamlib's open of the missing port) and almost no CPU, and asked
        // one at a time the ~300 models made this the slowest test in the workspace: 9 to 13
        // minutes on CI. So a fixed pool of threads asks, more than the runner has cores because
        // the asks wait rather than compute, and each dump is kept at its model's index. The
        // loop below then checks every model in the listed order on this thread, exactly as it
        // did when it asked them itself.
        const ASKERS: usize = 16;
        let next = std::sync::atomic::AtomicUsize::new(0);
        let mut dumps: Vec<Option<std::process::Output>> = models.iter().map(|_| None).collect();
        std::thread::scope(|s| {
            let workers: Vec<_> = (0..ASKERS)
                .map(|_| {
                    s.spawn(|| {
                        let mut got = Vec::new();
                        loop {
                            let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                            let Some(m) = models.get(i) else { break };
                            // Pointed at no port, as every show-conf ask is (`ask_show_conf`): a
                            // bare `-L` opens the default serial port on some Hamlibs.
                            let model = m.to_string();
                            let args = ["-m", &model, "-L", "-r", NO_SUCH_RIG];
                            got.push((i, run_bounded(&bin, &args, 10)));
                        }
                        got
                    })
                })
                .collect();
            for w in workers {
                for (i, out) in w.join().expect("an asking thread panicked") {
                    dumps[i] = out;
                }
            }
        });
        let mut keyed_by_a_line = Vec::new();
        for (m, out) in models.into_iter().zip(dumps) {
            let Some(out) = out else {
                continue;
            };
            let dump = String::from_utf8_lossy(&out.stdout);
            let Some((ptt, _)) = conf_param(&dump, "ptt_type") else {
                continue;
            };
            if ptt != "RTS" && ptt != "DTR" {
                continue;
            }
            keyed_by_a_line.push((m, ptt.to_string()));
            let lines = resolve_lines(parse_settable_lines(&dump), ControlLines::hold_low(), false);
            let args = rigctld_args(m, "COM5", 9600, 4532, false, None, lines);
            let line = if ptt == "RTS" { "rts" } else { "dtr" };
            assert!(
                says_nothing_about(&args, line),
                "model {m} keys by {ptt}: setting that line is -RIG_ECONF, i.e. dead CAT — {args:?}"
            );
        }
        eprintln!("swept every model; keyed by a serial line: {keyed_by_a_line:?}");
    }

    /// THE APPIMAGE SHIPPED HAMLIB'S LICENCE TEXTS AND NO HAMLIB, and this is the test that
    /// makes that unrepresentable.
    ///
    /// The bundled-tool search only ever knew the WINDOWS layout (resources beside the .exe).
    /// Linux and macOS put them elsewhere, so a bundled rigctld was unreachable no matter what
    /// the build staged — the resolver fell straight through to PATH, and an AppImage user with
    /// no `libhamlib-utils` installed had no CAT at all. Both layouts are pinned here against
    /// fixture trees shaped like the real bundles.
    #[test]
    fn finds_a_bundled_tool_in_every_shipped_bundle_layout() {
        let root = std::env::temp_dir().join(format!(
            "nexus-bundle-layout-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));

        // Each entry: the dir holding the executable, and where that bundle puts resources.
        let layouts: [(&str, &str); 3] = [
            // Windows NSIS: resources sit beside the .exe.
            ("win", "win/resources/hamlib"),
            // Linux .deb + AppImage: usr/bin/Nexus, usr/lib/Nexus/resources/.
            ("linux/usr/bin", "linux/usr/lib/Nexus/resources/hamlib"),
            // macOS .app: Contents/MacOS/Nexus, and resources land under
            // Contents/Resources/**resources**/ — tauri.conf.json maps
            // "resources/hamlib/*" to "resources/hamlib/", which is relative to the bundle's
            // own resource dir. The fixture used to say Contents/Resources/hamlib, which is
            // what the CODE assumed rather than what the BUILD produces, so this test
            // confirmed the resolver against itself and passed while every fresh macOS
            // install had no CAT at all (#190). release.yml opens the real shipped .app at
            // Contents/Resources/resources/deepcw/model.onnx — a sibling entry of identical
            // shape — which is the layout pinned here.
            (
                "mac/Contents/MacOS",
                "mac/Contents/Resources/resources/hamlib",
            ),
        ];

        for (exe_dir, res_dir) in layouts {
            let exe_dir = root.join(exe_dir);
            let res_dir = root.join(res_dir);
            std::fs::create_dir_all(&exe_dir).unwrap();
            std::fs::create_dir_all(&res_dir).unwrap();

            // The control: nothing staged yet, so nothing is found.
            assert_eq!(
                find_bundled_in(&exe_dir, "Nexus", "rigctld"),
                None,
                "{exe_dir:?} matched before anything was staged"
            );

            std::fs::write(res_dir.join("rigctld"), b"#!/bin/sh\n").unwrap();
            let found = find_bundled_in(&exe_dir, "Nexus", "rigctld")
                .unwrap_or_else(|| panic!("bundled rigctld unreachable from {exe_dir:?}"));
            assert_eq!(
                std::fs::canonicalize(std::path::Path::new(&found)).unwrap(),
                std::fs::canonicalize(res_dir.join("rigctld")).unwrap(),
            );

            // A tool that was NOT staged stays a miss — the layout is not a blanket yes.
            assert_eq!(find_bundled_in(&exe_dir, "Nexus", "rotctld"), None);
        }

        std::fs::remove_dir_all(&root).ok();
    }

    /// The Linux directory is named after the executable, not the string "Nexus" — so the
    /// candidate has to be built from the running binary's own name.
    #[test]
    fn the_linux_resource_dir_follows_the_executable_name() {
        let cands = bundled_candidates("Nexus", "rigctld");
        assert!(cands
            .iter()
            .any(|c| c == "../lib/Nexus/resources/hamlib/rigctld"));
        let renamed = bundled_candidates("Tempo", "rigctld");
        assert!(renamed
            .iter()
            .any(|c| c == "../lib/Tempo/resources/hamlib/rigctld"));
        assert!(
            !renamed.iter().any(|c| c.contains("/Nexus/")),
            "the product name was hard-coded"
        );
    }
}

#[cfg(test)]
mod rts_declaration_tests {
    use super::*;
    use crate::rig::SerialLine;

    /// ISSUE #44 — the operator must be able to SAY the cable keys RTS.
    ///
    /// vk6mo's rig (TS-2000 + Digirig Mobile) keys from the moment Nexus starts. His PTT is not
    /// set to a serial line, and his cable enumerates as a plain `CP2102 USB to UART Bridge` —
    /// the same USB identity an FTDX10 presents — so nothing could mark RTS deliberate, no
    /// `-C rts_state` was emitted, and the line sat asserted on a hardware-handshake rig.
    #[test]
    fn an_operator_declaration_makes_rts_deliberate_when_nothing_else_can() {
        // The unrecognisable cable, exactly as his enumerates.
        let addr = "COM7";
        assert!(
            !crate::usbrig::port_is_keying_interface(addr),
            "control: this port must NOT be auto-recognised — if it were, the declaration \
             would be untestable here and #44 would already have been fixed"
        );
        assert!(
            !rts_is_deliberate(None, false, addr),
            "today's behaviour: nothing marks it deliberate, so RTS is left alone and the rig keys"
        );
        assert!(
            rts_is_deliberate(None, true, addr),
            "with the operator's declaration, RTS becomes deliberate and can be held low"
        );
    }

    /// The declaration must not be the ONLY route — the two existing ones still stand.
    #[test]
    fn a_declared_serial_ptt_line_is_still_deliberate_on_its_own() {
        assert!(rts_is_deliberate(Some(SerialLine::Rts), false, "COM7"));
        assert!(rts_is_deliberate(Some(SerialLine::Dtr), false, "COM7"));
    }

    /// And the default stays SAFE for everyone who does not tick it: an ordinary rig on an
    /// ordinary port is untouched, which is what protects the Yaesu CAT regression from
    /// returning. A blanket "always deliberate" would pass the first test and reintroduce it.
    #[test]
    fn the_default_leaves_an_ordinary_rig_alone() {
        assert!(
            !rts_is_deliberate(None, false, "COM3"),
            "an operator who ticks nothing must get exactly the behaviour they have today"
        );
    }

    /// A daemon states which radio it serves in its own launch arguments — the model AND the
    /// device. Real `ps` output from the station this was written on (2026-08-17).
    const PS: &str = "\
  501 /Users/x/.local/bin/rigctld -m 1 -T 127.0.0.1 -t 4534
  502 rigctld -vvv -m 1049 -r /dev/cu.usbserial-01AF7FED0 -s 38400 -T 127.0.0.1 -t 4533
  503 rigctld -vvv -m 1051 -r /dev/cu.usbserial-01A98F800 -s 38400 -T 127.0.0.1 -t 45340
  504 /Applications/Nexus.app/Contents/MacOS/Nexus";
    #[test]
    fn a_daemons_arguments_say_which_radio_it_is_driving() {
        let ft710 = parse_ps_for_port(PS, 4533).expect("the daemon on 4533");
        assert_eq!(ft710.model, Some(1049));
        assert_eq!(
            ft710.device.as_deref(),
            Some("/dev/cu.usbserial-01AF7FED0"),
            "the DEVICE is what separates two identical rigs"
        );

        // The stray that caused this: a dummy, launched with no -r at all.
        let stray = parse_ps_for_port(PS, 4534).expect("the daemon on 4534");
        assert_eq!(stray.model, Some(1));
        assert_eq!(stray.device, None);
        assert_eq!(stray.describe(), "Hamlib model 1");

        // `-t 4534` must not match `-t 45340` — a substring match would have called the FTX-1's
        // daemon the stray's and refused a perfectly good rig.
        assert_eq!(
            parse_ps_for_port(PS, 45340).and_then(|d| d.model),
            Some(1051)
        );

        // A port nothing serves is "cannot tell", NOT "foreign".
        assert!(parse_ps_for_port(PS, 4599).is_none());
        // And a process list with no rigctld in it at all is the same answer.
        assert!(parse_ps_for_port("  1 /sbin/launchd\n  2 /usr/bin/ssh-agent", 4533).is_none());
    }
}

/// Why the daemon exited is written down once, and only when it exited on its own.
///
/// A field report had rigctld vanish in the middle of an over: the unkey met a refused
/// connection, transmit was halted and the daemon rebuilt, and nothing anywhere said why it had
/// gone, because the exit status `try_wait` returned was thrown away.
#[cfg(all(test, unix))]
mod exit_reason_tests {
    use super::*;
    use std::time::{Duration, Instant};

    /// A child with a piped stderr, wrapped exactly as a spawned daemon is: a rigctld on
    /// `port`. Each test takes its own port, because the exit line's throttle is process-wide
    /// and keyed by daemon and port.
    fn daemon(script: &str, port: u16) -> RigctldProc {
        let child = Command::new("sh")
            .args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn sh");
        RigctldProc::from_child_for_test(child).named_for_test("rigctld", port)
    }

    /// Start a daemon that dies at once, wait for it to be seen dead, and let it go — one
    /// round of a radio that is off, or a supervisor's retry.
    fn dies(d: RigctldProc) {
        let mut d = d;
        until("the exit", || !d.is_alive());
        drop(d);
    }

    fn until(what: &str, mut ok: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !ok() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    const LOUD_EXIT: &str = "for i in 1 2 3 4 5 6; do echo \"line $i\" >&2; done; \
        echo 'serial_open: serial port /dev/ttyUSB9 does not exist' >&2; exit 3";

    #[test]
    fn a_daemon_that_exits_nonzero_logs_its_code_and_last_stderr_lines_once() {
        take_exit_lines_for_test();
        let mut d = daemon(LOUD_EXIT, 47_101);
        // Everything it printed has been drained before anyone looks at whether it is alive.
        until("the drain", || {
            d.said().iter().any(|l| l.contains("does not exist"))
        });
        until("the exit", || !d.is_alive());
        assert!(!d.is_alive(), "asked again");
        drop(d);
        let lines = take_exit_lines_for_test();
        assert_eq!(
            lines.len(),
            1,
            "one line, however often it is asked: {lines:?}"
        );
        let line = &lines[0];
        assert!(line.starts_with("rigctld (pid "), "{line}");
        assert!(line.contains("exit code 3"), "{line}");
        assert!(line.contains("does not exist"), "{line}");
        // Bounded to the last five lines.
        assert!(
            line.contains("line 3") && !line.contains("line 2"),
            "{line}"
        );
    }

    /// Found dead only when it is replaced: nothing asked `is_alive` first.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_daemon_found_dead_when_it_is_replaced_still_says_why() {
        take_exit_lines_for_test();
        let d = daemon("echo 'rig_open: cannot set RTS' >&2; exit 5", 47_102);
        until("the drain", || d.said().iter().any(|l| l.contains("RTS")));
        // A zombie: exited, not yet reaped.
        let stat = format!("/proc/{}/stat", d.id());
        until("the exit", || {
            std::fs::read_to_string(&stat).is_ok_and(|s| s.contains(") Z "))
        });
        drop(d);
        let lines = take_exit_lines_for_test();
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert!(lines[0].contains("exit code 5") && lines[0].contains("cannot set RTS"));
    }

    #[test]
    fn a_daemon_nexus_stops_on_purpose_is_not_logged_as_an_exit() {
        take_exit_lines_for_test();
        let mut d = daemon("echo 'listening' >&2; exec sleep 30", 47_103);
        until("the drain", || !d.said().is_empty());
        assert!(d.is_alive());
        drop(d); // a rebuild, a radio change, the quit: Nexus kills it
        assert_eq!(take_exit_lines_for_test(), Vec::<String>::new());
    }

    /// A radio that is off, or a daemon that cannot take its port, dies on every retry. Each
    /// retry is a new daemon, so "once per daemon" alone is a line per retry: the log keeps one
    /// per daemon and port a minute, and the count of the rest rides on the next one
    /// (`applog::throttled`, whose accounting is pinned in its own tests).
    #[test]
    fn ten_daemons_dying_on_one_port_within_a_minute_write_one_line() {
        take_exit_lines_for_test();
        for _ in 0..10 {
            dies(daemon("echo 'rig_open: port busy' >&2; exit 4", 47_104));
        }
        let lines = take_exit_lines_for_test();
        assert_eq!(lines.len(), 1, "one line, not one per daemon: {lines:?}");
        assert!(lines[0].contains("exit code 4"), "{}", lines[0]);
    }

    /// The throttle is per daemon and port, never per pid and never global: a second radio's
    /// daemon dying is its own news, even inside the first one's window.
    #[test]
    fn a_daemon_on_another_port_still_gets_its_own_line() {
        take_exit_lines_for_test();
        dies(daemon("exit 6", 47_105));
        dies(daemon("exit 6", 47_105));
        dies(daemon("exit 7", 47_106));
        let lines = take_exit_lines_for_test();
        assert_eq!(lines.len(), 2, "{lines:?}");
        assert!(lines[0].contains("exit code 6") && lines[1].contains("exit code 7"));
    }

    /// rotctld's exit is the rotator supervisor's line (`rotctld_exited_lines` in the app): it
    /// carries Hamlib's most telling words, masks a networked rotator's host, and is throttled
    /// there. A second line here would duplicate it, unmasked.
    #[test]
    fn a_rotctld_exit_is_left_to_its_supervisor() {
        take_exit_lines_for_test();
        let child = Command::new("sh")
            .args([
                "-c",
                "echo 'serial_open: serial port COM99 does not exist' >&2; exit 2",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn sh");
        dies(RigctldProc::from_child_for_test(child).named_for_test("rotctld", 47_107));
        assert_eq!(take_exit_lines_for_test(), Vec::<String>::new());
    }

    #[test]
    fn the_reason_names_a_code_or_a_signal() {
        use std::os::unix::process::ExitStatusExt;
        let code = |raw| exit_reason(std::process::ExitStatus::from_raw(raw));
        assert_eq!(code(3 << 8), "exit code 3");
        assert_eq!(code(0), "exit code 0");
        assert_eq!(code(9), "ended by signal 9");
        // Windows: an access violation is an NTSTATUS, not the negative number it reads as.
        assert_eq!(
            ntstatus(0xC000_0005_u32 as i32).as_deref(),
            Some("crashed (0xC0000005)")
        );
        assert_eq!(
            ntstatus(0xC000_0409_u32 as i32).as_deref(),
            Some("crashed (0xC0000409)")
        );
        assert_eq!(ntstatus(1), None);
        assert_eq!(
            ntstatus(-1),
            None,
            "a program's own exit(-1) is not a crash"
        );
        assert_eq!(ntstatus(i32::MAX), None);
    }

    #[test]
    fn the_stderr_carried_is_bounded_and_keeps_the_newest() {
        let said: Vec<String> = (0..9).map(|i| format!("{i}{}", "x".repeat(299))).collect();
        let line = exit_line("rigctld", 7, "exit code 1", &said);
        let words = line.split("its last words: ").nth(1).expect("has words");
        assert!(words.chars().count() <= EXIT_SAID_CHARS, "{}", words.len());
        assert!(
            words.ends_with(&said[8]),
            "the newest line survives the cut"
        );
        assert!(
            !words.contains(&said[3]),
            "older than five lines is not carried"
        );
        // Short lines: the line bound alone, newest five.
        let short: Vec<String> = (0..9).map(|i| format!("L{i}")).collect();
        assert!(exit_line("rigctld", 7, "exit code 1", &short)
            .ends_with("its last words: L4 | L5 | L6 | L7 | L8"));
        assert_eq!(
            exit_line("rotctld", 7, "exit code 2", &[]),
            "rotctld (pid 7) exited on its own: exit code 2; it said nothing on stderr"
        );
    }
}
