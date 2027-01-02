//! The native CI-V daemon — **what listens on the radio's rigctld TCP port** when
//! `icom_native_cat` is on.
//!
//! Nexus's entire CAT stack (`Rig`, `probe_cat`, the dual-radio monitors, the handoff)
//! talks the rigctld TEXT protocol to `127.0.0.1:<port>` and never cares what serves it.
//! [`CivDaemon`] binds that port and answers with [`CivBackend`] — every verb translated
//! to CI-V over the serial engine that owns the COM port. The prize over real rigctld:
//! the same serial stream carries the radio's **scope waveform** (a real RF panadapter)
//! and transceive pushes, which rigctld discards.
//!
//! Everything here is I/O-generic and unit-tested against the in-memory fake radio; only
//! [`CivDaemon::start`] (opening the real COM port) needs the `serial` feature.
//!
//! ## Which receiver a command is for
//!
//! On a radio with two receivers — of the models this daemon drives, the capability table in
//! [`crate::dualrx`] offers a Sub for the IC-7610 and the IC-9700 — a plain CI-V command acts
//! on whichever band is SELECTED, and the selection is front-panel state the operator can
//! move. So every verb that belongs to ONE receiver names it (Main, unless a caller names
//! Sub), and the naming has to survive the whole command. There are three ways it does:
//!
//! - **By name, on the wire (IC-7610).** Icom's band-directed command `29` performs a command
//!   on the named band "regardless of active/inactive" band (IC-7610 CI-V Reference Guide
//!   A7380-7EX-4, p. 9), for every command its table marks
//!   ([`commands::band_directed_supported`]). Nothing is selected, so nothing on the front
//!   panel flickers, and no lock is needed: the command is atomic on the wire. The dial and
//!   the mode, which `29` does not carry, are read AND written on Main the same way, through
//!   `25 00` / `26 00` ([`commands::dial_by_band_name`]). The split verbs keep their own bytes.
//! - **By holding the selection (the IC-9700, and the IC-7610's unmarked commands).** The
//!   IC-9700's reference (A7508-3EX-4) has no command `29`. The broker keeps the selection on
//!   Main and holds it there under the band lock for the length of the command, repairing a
//!   selection a failed restore stranded on Sub first ([`CivBackend::ensure_main`]); a
//!   Sub-named command selects Sub and ALWAYS hands the selection back — the
//!   `set_split_freq` pattern. ⚠️ What it cannot see is the operator selecting Sub at the
//!   front panel — see [`RxAddressing::HeldSelection`] for why it does not look.
//! - **Not at all (every other radio).** One receiver, or no vendor statement of a second:
//!   every command goes out exactly as it did before this existed, byte for byte.
//!
//! ⛔ THE KEYING PATH NAMES NO RECEIVER AND TAKES NO LOCK — PTT (`T`/`t`), CAT CW (`b`) and
//! its stop. The RIG decides which receiver transmits (Main; the uplink, Sub, in satellite
//! mode — IC-9700 Basic Manual pp. 3-2, 7-1), a selection round trip between the go and PTT-on
//! would move key-on timing, and an unkey must never wait behind a selection sequence. The
//! transmit-side CONFIGURATION verbs (XIT, repeater shift and offset, CTCSS) do name the
//! transmitting receiver, Main by default, and the radio loop withholds them from a keyed rig.
//! What the keying path does look at, lock-free, is whether the selection may stand on Sub
//! ([`CivBackend::selection_stranded`]): a new key (`T 1`, `b`) is then REFUSED, nothing sent,
//! never repaired in front of the carrier. An IC-9700 backend starts that way, since a Sub window
//! cut short leaves the radio on Sub where a new backend cannot see it; its first dial poll puts
//! Main back. Every Sub window counts that way too, from just before its select until Main is
//! back, and a window does not open at all while any client holds a key: the key and the window
//! claim one word ([`TxGate`]), each in one step, so they never overlap whichever comes first. The
//! radio loop's `Rig` claims the same word for every key it makes, on any line
//! ([`CivDaemon::tx_gate`]), so its key outlives a reconnect of its own connection. The satellite split's own Sub legs (`try_set_split_freq`,
//! `try_set_split_mode`) are deliberately not gated: in satellite mode the radio transmits on the
//! uplink whatever the selection, and a Doppler write must not refuse a key or wait for an unkey.
//!
//! ## Whether this daemon may key at all
//!
//! The daemon is told at its start ([`KeyingPolicy`]). Over a serial bus it keys exactly as it
//! always has. Over the radio's network connection it refuses the three verbs that put the
//! transmitter on the air, `T 1`, `b` (CAT CW) and `U VOX 1` (VOX keys on audio), sending
//! nothing to the radio, so nothing reaches the transmitter through this port even from a
//! program that never asked the engine. It refuses no unkey or stop: `T 0`, `\stop_morse`,
//! `\stop_voice_mem`, `U VOX 0` and the key-up at teardown always go out. The engine refuses
//! the same overs earlier, before PTT, with its own reason; this is the second layer.
//!
//! ## On a virtual port (wfview's), whose radio may be across a network
//!
//! The engine waits [`VIRTUAL_PORT_DEADLINE`] (1 s, Hamlib's Icom per-try time) for each answer,
//! and an unkey the radio does not answer is sent once more ([`Link::port`],
//! [`RigBackend::try_set_ptt`]); Hamlib's Icom backend tries up to four times, with 100 ms between
//! tries, about 4.3 s on a silent radio, where Nexus tries twice, about 2 s. The release that
//! decides a slot over's halt waits for both tries (`rig::Rig::unkey_deciding_halt`, 2.5 s), so a
//! radio that never answers PTT off is heard saying so (`RPRT -5`) and the over halts, as WSJT-X
//! does, while a slow round trip is simply answered. ⚠️ The cost: a radio that never answers holds
//! the radio loop, and the engine lock, about 2 s once per dead over. Every other release (the idle
//! self-heal, a second unkey in the same tick) keeps the 700 ms PTT deadline, and the self-heal
//! tries once per 2.5 s there. A real COM port keeps the serial bus's 300 ms and one try.

use std::net::{SocketAddr, TcpListener};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use super::commands::{self, IcomModel, Mode};
use super::engine::{CivEngine, CivError, CivHandle, Expect};
use super::frame::Frame;
use super::scope::ScopeSweep;
use crate::dualrx::ReceiverId;
use crate::rigctld_server::{serve_connection, RigBackend, SetFault};
use tempo_app::engine::sub_readback::{SubItem, SubReadRoute, SubReading};
use tempo_app::engine::vfo_b::VfoBAnswer;

/// ⛔ A KEY AND A SUB WINDOW NEVER OVERLAP, WHICHEVER COMES FIRST. One word holds both sides, and
/// each side claims it in ONE read-modify-write that looks at the other side's bits: a key is
/// refused while the selection may stand on Sub (a window open, or a hand-back that did not
/// land), and a window is refused while any key is held. Two separate flags, each checked and
/// then set, leave a gap in which both pass; this cannot.
///
/// A release (an unkey, the end of a CAT CW send) only lets go of its own claim. It is one atomic
/// step, never refused, and never waits on a window or a lock. An unkey the radio did not answer
/// keeps the claim: the radio may still be keyed, so windows stay refused until a release is
/// confirmed.
///
/// ⛔ EACH DAEMON CONNECTION HOLDS ITS OWN CAT KEY ([`TxGate::try_cat_key`]). The radio has one
/// PTT, so any client's `T 0` unkeys it, but a confirmed unkey lets go of only the claim of the
/// connection that sent it. Another client's `T 1` can reach the wire after that unkey and before
/// its release, and one shared bit then let the release take that live key's claim with it, and
/// a Sub window opened over the carrier. A claim that outlives the radio's key only holds off Sub
/// windows; it never refuses a key, an unkey or a Stop. A connection that ends lets go of its
/// claim, so a client that vanished keyed stops no Sub read past its own connection.
///
/// ⛔ NEXUS'S OWN KEY IS ITS `Rig`'S CLAIM, NOT ITS CONNECTION'S ([`TxGate::RIG_KEY`]). The radio
/// loop's `Rig` claims the word for every key it makes, on any line: CAT, a serial RTS/DTR line
/// or VOX. Its CAT key is also counted on its daemon connection, but that connection can drop
/// mid-over (a missed deadline, an IC-9700 flicker); the daemon then skips the fail-safe unkey,
/// as Nexus is still transmitting, and the connection's claim ends. The `Rig`'s claim stays until
/// the `Rig`'s own unkey is confirmed (or its key-down is definitely refused, or the `Rig` is
/// dropped), so a reconnect mid-over does not let a Sub window open over Nexus's carrier.
///
/// ⚠️ The residual: the daemon skips the fail-safe for ANY connection that drops while Nexus means
/// to transmit (`owner_transmitting`), not only for Nexus's own. If another program is keyed when
/// its connection drops while Nexus's intent is set but its `Rig` is not actually keyed (a tune,
/// a manual PTT, the tail of an over), that program's claim ends with its connection and a Sub
/// verb could open a window over its carrier. It needs two programs on the air at once.
///
/// Shared between the daemon ([`CivBackend`]) and the radio loop's `Rig`
/// ([`CivDaemon::tx_gate`]).
#[derive(Debug, Default)]
pub struct TxGate(std::sync::atomic::AtomicU32);

impl TxGate {
    /// The selection may stand on Sub: a Sub window is open, or a hand-back to Main did not land.
    const STRANDED: u32 = 1;
    /// The radio loop's `Rig` holds a key, on any line (CAT, serial RTS/DTR, VOX): set by its
    /// key-down, cleared only by its own confirmed unkey, a definitely refused key-down, or its
    /// drop. A reconnect of its daemon connection keeps it.
    pub(crate) const RIG_KEY: u32 = 1 << 2;
    /// One daemon connection that keyed with `T 1` and has had no confirmed `T 0` of its own since;
    /// counted from this bit up ([`Self::try_cat_key`]).
    const CAT_ONE: u32 = 1 << 3;
    /// One CAT CW (`b`) send whose frames are still going out; counted from this bit up.
    const CW_ONE: u32 = 1 << 8;
    /// Every bit that means "a key is held or going out".
    const KEYS: u32 = !Self::STRANDED;

    pub(crate) fn new(stranded: bool) -> Self {
        TxGate(std::sync::atomic::AtomicU32::new(if stranded {
            Self::STRANDED
        } else {
            0
        }))
    }

    /// May the selection stand on Sub right now? While it does, every new key is refused.
    pub fn stranded(&self) -> bool {
        self.0.load(Ordering::SeqCst) & Self::STRANDED != 0
    }

    /// Is any key held or going out, from any client or line? While one is, no window opens.
    pub fn key_held(&self) -> bool {
        self.0.load(Ordering::SeqCst) & Self::KEYS != 0
    }

    /// Record that the selection may (or no longer may) stand on Sub, as a hand-back reports it.
    /// No key is consulted: this states where the radio is, it does not move it.
    pub(crate) fn set_stranded(&self, stranded: bool) {
        if stranded {
            self.0.fetch_or(Self::STRANDED, Ordering::SeqCst);
        } else {
            self.0.fetch_and(!Self::STRANDED, Ordering::SeqCst);
        }
    }

    /// Claim the word for `add` unless the selection may stand on Sub. One read-modify-write. A
    /// count that would overflow the word (`add` gives `None`) refuses the key rather than wrap.
    fn claim_for_a_key(&self, add: impl Fn(u32) -> Option<u32>) -> bool {
        self.0
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |s| {
                if s & Self::STRANDED == 0 {
                    add(s)
                } else {
                    None
                }
            })
            .is_ok()
    }

    /// Take key bit `bit` ([`Self::RIG_KEY`]), refused while the selection may stand on Sub. The
    /// caller sends its key only on `true`.
    pub(crate) fn try_key(&self, bit: u32) -> bool {
        self.claim_for_a_key(|s| Some(s | bit))
    }

    /// Let go of key bit `bit`: a confirmed release. Never refused, never waits.
    pub(crate) fn release(&self, bit: u32) {
        self.0.fetch_and(!bit, Ordering::SeqCst);
    }

    /// The calling daemon connection keys (`T 1`): refused while the selection may stand on Sub.
    /// A connection that holds no claim yet adds one to the count in the same step; one that
    /// already holds only checks. The caller sends its key only on `true`.
    ///
    /// The claim is the calling thread's: the daemon serves each connection on a thread of its
    /// own, so it is that connection's, released by its own confirmed unkey
    /// ([`Self::release_cat_key`]) or when the thread ends.
    pub(crate) fn try_cat_key(self: &Arc<Self>) -> bool {
        CAT_HOLDS
            .try_with(|h| {
                let mut h = h.0.borrow_mut();
                if h.iter().any(|g| Arc::ptr_eq(g, self)) {
                    return self.claim_for_a_key(Some);
                }
                let claimed = self.claim_for_a_key(|s| s.checked_add(Self::CAT_ONE));
                if claimed {
                    h.push(Arc::clone(self));
                }
                claimed
            })
            // A thread already tearing down cannot record a claim, so it may not key.
            .unwrap_or(false)
    }

    /// The calling daemon connection's unkey was confirmed: let go of its own claim, if it holds
    /// one, and nobody else's. Never refused, never waits.
    pub(crate) fn release_cat_key(self: &Arc<Self>) {
        let _ = CAT_HOLDS.try_with(|h| {
            let mut h = h.0.borrow_mut();
            if let Some(i) = h.iter().position(|g| Arc::ptr_eq(g, self)) {
                h.swap_remove(i)
                    .0
                    .fetch_sub(Self::CAT_ONE, Ordering::SeqCst);
            }
        });
    }

    /// A CAT CW send starts; refused while the selection may stand on Sub. End it with
    /// [`Self::cw_done`].
    fn try_cw(&self) -> bool {
        self.claim_for_a_key(|s| s.checked_add(Self::CW_ONE))
    }

    fn cw_done(&self) {
        self.0.fetch_sub(Self::CW_ONE, Ordering::SeqCst);
    }

    /// Open a Sub window: mark the selection stranded unless a key is held. The caller selects Sub
    /// only on `true`; its hand-back ([`Self::set_stranded`]) closes the window.
    fn try_open_window(&self) -> bool {
        self.0
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |s| {
                (s & Self::KEYS == 0).then_some(s | Self::STRANDED)
            })
            .is_ok()
    }
}

/// The gates on which THIS thread holds a CAT key ([`TxGate::try_cat_key`]). Each daemon
/// connection is served on a thread of its own, so this is that connection's set.
struct CatHolds(std::cell::RefCell<Vec<Arc<TxGate>>>);

impl Drop for CatHolds {
    /// The connection's thread ends (its client hung up, or its line loop ended any other way):
    /// every claim it still holds goes with it. Nothing is sent to the radio here; the line
    /// loop's own fail-safe unkey has already gone out, if it was due.
    fn drop(&mut self) {
        for g in self.0.get_mut().drain(..) {
            g.0.fetch_sub(TxGate::CAT_ONE, Ordering::SeqCst);
        }
    }
}

thread_local! {
    static CAT_HOLDS: CatHolds = const { CatHolds(std::cell::RefCell::new(Vec::new())) };
}

/// How THIS radio lets a command name the receiver it is for — decided once, from the model,
/// never from the bus. See the module note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RxAddressing {
    /// No Sub is offered for this radio ([`crate::dualrx::sub_receiver_offered`] is false:
    /// one receiver, or one nobody has read a vendor statement of a second for — UNKNOWN,
    /// which is not "no", and is not an offer either). Every command goes out exactly as it
    /// always has: no lock, no select, no prefix. A test holds the bytes.
    Single,
    /// Two receivers, and Icom's reference gives this model the band-directed form (`29`) —
    /// the IC-7610. A command the table marks names its receiver on the wire; an unmarked
    /// one falls back to [`Self::HeldSelection`]'s discipline.
    BandDirected(IcomModel),
    /// Two receivers and no band-directed form — the IC-9700. The selection is HELD: the band
    /// lock for the whole command, Main re-asserted where a failed restore stranded it
    /// ([`CivBackend::ensure_main`]), Sub selected and handed back for a Sub-named command.
    ///
    /// ⚠️ WHAT IT CANNOT SEE: the operator selecting Sub at the front panel ("To select the
    /// Main band or Sub band, touch the grayed frequency readout", IC-9700 Basic Manual p. 3-2).
    /// The broker holds the selection IT set and does not re-read it — neither did the dial
    /// verbs before this, so the whole daemon stays consistent: with Sub selected by hand,
    /// every verb follows the panel, exactly as before. Closing it needs a `07 D2` read ahead
    /// of every command and, when the answer is Sub, a select of Main and a select back —
    /// which at the radio loop's poll rates (the dial every 180 ms, the S-meter every 360 ms)
    /// flips the operator's selection over and back several times a second while they are
    /// using it, and lands MAIN DIAL turns on the wrong band in the gaps. That trade is the
    /// operator's to make, not this code's.
    HeldSelection,
}

impl RxAddressing {
    fn for_model(model: Option<IcomModel>) -> Self {
        match model {
            Some(m) if crate::dualrx::sub_receiver_offered(m.hamlib_model()) => {
                if commands::band_directed_form(m) {
                    RxAddressing::BandDirected(m)
                } else {
                    RxAddressing::HeldSelection
                }
            }
            _ => RxAddressing::Single,
        }
    }
}

/// The Sub's mode as the rest of Nexus names it, from a by-name `26 01` read: the plain mode,
/// `PKT…` where the DATA byte says D1–D3 (A7380-7EX-4 p. 13). Unlike Main's `m` read
/// ([`commands::parse_band_mode`] says why that one reads past the byte), nothing compares
/// the Sub's name against a commanded mode, so the radio's whole answer is shown.
fn sub_mode_name(mode: Mode, data: Option<u8>) -> String {
    match (mode, data.is_some_and(|d| d != 0)) {
        (Mode::Usb, true) => "PKTUSB".to_string(),
        (Mode::Lsb, true) => "PKTLSB".to_string(),
        (Mode::Fm, true) => "PKTFM".to_string(),
        (m, _) => m.name().to_string(),
    }
}

/// Does this `l`/`L` level belong to ONE receiver? The receive chain does — the S-meter and
/// the front end, DSP and audio stages ([`crate::dualrx::RxStage`]); the rest (power, mic
/// gain, keyer speed, compressor depth, monitor gain, the transmit meters) belongs to the
/// radio's one transmitter and names no receiver.
fn level_names_a_receiver(name: &str) -> bool {
    matches!(
        name,
        "STRENGTH" | "ATT" | "PREAMP" | "RF" | "AGC" | "NR" | "NB" | "AF" | "SQL" | "NOTCHF_RAW"
    )
}

/// Does this `u`/`U` function belong to ONE receiver? NB, NR and the two notches are the DSP
/// stage; RIT is a receive offset and ΔTX (`XIT`) the transmitting receiver's offset, both in
/// a per-band register. Compressor, monitor, VOX and satellite mode are the radio's.
fn func_names_a_receiver(token: &str) -> bool {
    matches!(token, "NB" | "NR" | "ANF" | "MN" | "RIT" | "XIT")
}

/// Cross-band split state: on a dual-band Icom (IC-9700/910H) a cross-band
/// pair is NOT `0F` split — `0F` is same-band A/B, and `25 01` writes the
/// unselected VFO of the *current* band (the field-falsified parity-batch
/// assumption). Cross-band is the rig's SATELLITE MODE (`16 5A`): Main =
/// downlink/RX, Sub = uplink/TX, full duplex, TX always out Sub.
struct SatSplit {
    /// Split currently rides satellite mode (we engaged it via `S 1 Sub`).
    engaged: bool,
    /// `16 5A` capability: `Some(true)` = the rig answers the read (it has a
    /// Sub band), `Some(false)` = NAK (an IC-7300 refuses honestly), `None` =
    /// not probed yet. A probe TIMEOUT stays `None` — one busy moment must not
    /// become a permanent "no".
    cap: Option<bool>,
    /// The tuning selection may be stranded on the SUB band: a Main-restore
    /// write failed mid select-write-restore. While this stands, every
    /// selection-dependent verb re-asserts Main first (and refuses when even
    /// that fails) — without it the next `05` would land the downlink in the
    /// Sub band, and satellite-mode TX exits Sub, so the rig would transmit
    /// on the downlink frequency.
    sel_stray: bool,
    /// The OPERATOR had satellite mode on, and we turned it off to run a
    /// same-band A/B split. Distinct from `engaged`, which is satellite mode WE
    /// engaged as the split itself: this is a state we found and borrowed, so
    /// the release puts it back. Never set from a state we did not change.
    op_satmode_off: bool,
    /// An A/B split (`0F 01`) this daemon sent may be on the radio: taken, or not answered, and no
    /// split off taken since ([`CivBackend::ab_split_is_off`]).
    ab_may_stand: bool,
}

/// rigctld-protocol backend that translates every verb to CI-V through the engine.
/// Whether a daemon may key the transmitter — see the module note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyingPolicy {
    /// Every keying verb goes to the radio: the serial bus, as it always has.
    Allowed,
    /// `T 1`, `b` and `U VOX 1` are refused, sending nothing, for this reason. Unkeys and stops
    /// are never refused.
    Refused(&'static str),
}

/// How long the engine waits for one reply on a VIRTUAL port ([`Link::port`]), where the serial
/// bus waits [`super::engine::REQUEST_DEADLINE`].
///
/// ⛔ THE RADIO BEHIND A VIRTUAL PORT MAY BE ACROSS A NETWORK. wfview's port passes each frame to
/// the radio and hands back the radio's own answer, and over wfview Remote that answer takes the
/// network's round trip. 300 ms is a USB cable's time; a late `FB` to the unkey became `RPRT -5`,
/// and a slot over halted with "PTT OFF FAILED" although the radio had unkeyed (#559). This is the
/// time Hamlib's Icom backends give each try on any port (`timeout = 1000, retry = 3`, Hamlib 4.6.5
/// `rigs/icom/ic7300.c`; the tries are `icom_transaction` in `rigs/icom/frame.c`), which WSJT-X
/// uses on the same port, and the radio's own network connection's deadline (`icomlan`).
pub const VIRTUAL_PORT_DEADLINE: Duration = Duration::from_millis(1_000);

/// What differs between the transports a [`CivDaemon`] can run over.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Link {
    /// How long the engine waits for one request's reply.
    pub deadline: Duration,
    pub keying: KeyingPolicy,
    /// Another controller may share this bus: a virtual port another program (wfview) forwards
    /// to the radio it also drives. The engine then never turns the radio's scope output OFF
    /// (`27 11 00`), because that would stop the other program's waterfall too; see
    /// [`super::engine::CivEngine::start_on_bus`]. An unkey the radio did not answer is sent
    /// once more there ([`RigBackend::try_set_ptt`]).
    pub shared: bool,
}

impl Link {
    /// A serial bus: the engine's own deadline, and keying as it always was.
    pub fn serial() -> Link {
        Link {
            deadline: super::engine::REQUEST_DEADLINE,
            keying: KeyingPolicy::Allowed,
            shared: false,
        }
    }

    /// The link a COM port opens: [`Self::serial`] on a real port. A virtual one (wfview's, a
    /// socat link) is a bus another controller shares, and it gets [`VIRTUAL_PORT_DEADLINE`]: the
    /// radio behind it may be across a network.
    pub fn port(virtual_port: bool) -> Link {
        if !virtual_port {
            return Link::serial();
        }
        Link {
            deadline: VIRTUAL_PORT_DEADLINE,
            shared: true,
            ..Link::serial()
        }
    }
}

pub struct CivBackend {
    h: CivHandle,
    addr: u8,
    /// WHICH Icom this is — needed because the preamp's wire byte is a POSITION in this
    /// rig's own list, and the attenuator may only be offered the pads this rig has
    /// ([`commands::preamp_steps_db`], [`commands::attenuator_steps_db`]).
    ///
    /// ⚠️ NOT derivable from [`Self::addr`], and that is the reason it is carried. The
    /// CI-V address is user-changeable on the radio's own menu, so two operators can run
    /// different rigs at the same address; a model inferred from the bus would eventually
    /// hand an IC-7300 the 7610's fifteen 3 dB pads. `None` = an Icom this build has no step
    /// list for, and then neither control is offered at all rather than guessed at.
    model: Option<IcomModel>,
    /// When the dial was last READ from the radio (not merely cached). Bounds how long a
    /// timed-out `f` may serve the cache — see [`cache_fresh`].
    last_freq_ok: Mutex<Option<std::time::Instant>>,
    /// Main's dial and mode as the last BY-NAME read returned them (`25 00` / `26 00`,
    /// [`Self::main_dial_by_name`]): what a failed read on that path stands in with, in place
    /// of the engine's state cache. The cache also folds the radio's transceive pushes, and a
    /// push reports the SELECTED band — serving one would put the selection back into the
    /// reading at exactly the moment the bus is busy. Never written on any other radio.
    main_hz: Mutex<Option<u64>>,
    main_mode: Mutex<Option<(Mode, Option<u8>)>>,
    /// FM-D or plain FM, as the last `26 00` reply naming FM said ([`CivBackend::mode`]): what a
    /// failed `26 00` read stands in with, so one NAK (every `26` in the IC-9700's satellite
    /// mode) or one dropped reply does not flip the read-back. Cleared when a `04` read names
    /// another mode, so an answer from before the radio left FM is never served.
    fm_data: Mutex<Option<bool>>,
    /// The filter (FIL1–FIL3) Main last had lit in each [`FilFamily`], as the `26 00` read ahead of
    /// every mode write showed it — what a mode change back into that family names (#417), since
    /// no CI-V write recalls a mode's own remembered filter and no read gives the filter of a mode
    /// the radio is not in. In memory only, and per daemon: another radio, or a CAT rebuild onto a
    /// different model or radio id, builds a new backend that starts with nothing remembered.
    fil_memory: Mutex<[Option<u8>; 3]>,
    /// Which Icom DATA mode to select for digital operating (1..=3, default 1 = today's
    /// behaviour), as the operator saved it; what goes on the wire is
    /// [`Self::data_mode_on_wire`]. Atomic because a settings save must move it under a
    /// RUNNING daemon: the alternative is a CI-V restart to change a menu choice, which drops
    /// CAT mid-session.
    data_mode: std::sync::atomic::AtomicU8,
    /// Split state the UI/`s` verb reads back (the rig's `0F` read is skipped — the
    /// last commanded state is authoritative for the session, like the Hamlib cache).
    split: AtomicBool,
    /// True while Nexus itself intends to transmit. Shared with the owning [`CivDaemon`] so the
    /// broker's disconnect fail-safe unkey can skip while Nexus is on the air (its own Rig is a
    /// client here, and a transient reconnect must not steal the over). See `owner_transmitting`.
    tx_intent: Arc<AtomicBool>,
    /// The engine's stops, for the last look before a key ([`CivDaemon::set_stop_tx`]).
    stop_tx: Mutex<Option<tempo_app::engine::StopTx>>,
    /// Satellite-mode split state — and the lock is LOAD-BEARING, not
    /// decoration: the daemon serves one shared backend to a thread per TCP
    /// connection, so without it a `f` poll (Nexus's own Rig, or WSJT-X) can
    /// land between `07 D1` and `07 D0` inside a Sub-band write and read the
    /// UPLINK as the dial — which `sat_observe_operator_tune` treats as "the
    /// operator tuned away" and hands the pass back. Every selected-VFO verb
    /// (freq/mode read + write) takes it; PTT deliberately does not (an unkey
    /// must never queue behind a tuning sequence).
    ///
    /// LOCK ORDER: engine mutex → this band mutex, never the reverse. Today
    /// that holds structurally — the broker has no reference to `Engine`, so
    /// no band→engine edge can exist and the graph is acyclic. Keep it that
    /// way: handing the broker (or anything that runs under this lock)
    /// something engine-shaped would let a band-holder block on the engine
    /// mutex while an engine-holder blocks on a CAT verb queued behind this
    /// lock — the cross-thread cousin of the 0.24.3 sat-pick hang.
    band: Mutex<SatSplit>,
    /// How a per-receiver command names its receiver on this radio — see [`RxAddressing`]
    /// and [`Self::on_receiver`].
    rx_addressing: RxAddressing,
    /// Whether the keying verbs may reach the radio — see the module note.
    keying: KeyingPolicy,
    /// Send an unanswered unkey once more ([`RigBackend::try_set_ptt`]): a shared bus
    /// ([`Link::shared`]), whose radio may be across a network.
    retry_unkey: bool,
    /// How many keys (`1C 00 01`) this backend has sent, from every connection: an unkey's retry
    /// is skipped when one went out since its first try ([`RigBackend::try_set_ptt`]).
    keys_written: std::sync::atomic::AtomicU64,
    /// [`SatSplit::sel_stray`], readable without the band lock, and every key held, in one word
    /// ([`TxGate`]): the keying path takes no lock, and it refuses a new key while the selection
    /// may stand on Sub ([`RigBackend::try_set_ptt`]), as a Sub window ([`Self::on_receiver`])
    /// refuses to open while a key is held. Written beside `sel_stray` by [`Self::mark_stray`].
    /// Shared ([`CivDaemon::tx_gate`]) so the radio loop's `Rig` keys a line CAT does not carry
    /// (serial RTS/DTR, VOX) through the same word.
    gate: Arc<TxGate>,
    /// The last Sub window's hand-back went unanswered (no reply at all, as opposed to a
    /// refusal): [`Self::read_sub`] then skips its immediate second try, which a radio that has
    /// gone quiet would only hold the loop for one more deadline over.
    restore_unanswered: AtomicBool,
    /// The last PTT read drew no answer ([`CivDaemon::ptt_unread`]).
    ptt_unread: AtomicBool,
    /// Nor did the last mode read ([`CivDaemon::mode_unread`]).
    mode_unread: AtomicBool,
}

/// The operator's filter memories a mode change can land in, for [`CivBackend::fil_memory`]: an
/// Icom keeps the selected filter per mode, and DATA (USB-D/LSB-D) has its own beside Phone's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FilFamily {
    /// USB and LSB with DATA off.
    Phone,
    /// USB-D and LSB-D — the FT modes.
    Data,
    /// CW and CW-R.
    Cw,
}

impl FilFamily {
    /// The family `mode` with DATA `data` lands in. `None` for the modes nothing is remembered for
    /// (AM, FM, FM-D, RTTY): their writes go out as they always did.
    fn of(mode: Mode, data: bool) -> Option<Self> {
        match (mode, data) {
            (Mode::Usb | Mode::Lsb, false) => Some(FilFamily::Phone),
            (Mode::Usb | Mode::Lsb, true) => Some(FilFamily::Data),
            (Mode::Cw | Mode::CwR, false) => Some(FilFamily::Cw),
            _ => None,
        }
    }
}

/// How long a timed-out dial read may still serve the last real reading.
const CIV_CACHE_GRACE: std::time::Duration = std::time::Duration::from_secs(5);

/// Is the cached dial still recent enough to stand in for a read that timed out?
fn cache_fresh(last_ok: Option<std::time::Instant>, now: std::time::Instant) -> bool {
    last_ok.is_some_and(|t| now.saturating_duration_since(t) <= CIV_CACHE_GRACE)
}

/// The last look at Stop TX and TX Off for a key frame ([`CivHandle::key`]).
fn unless(stop: &Option<tempo_app::engine::StopTx>) -> Option<super::engine::Unless> {
    let stop = stop.clone()?;
    Some(Box::new(move || stop.overtook()))
}

impl CivBackend {
    fn stop_tx(&self) -> Option<tempo_app::engine::StopTx> {
        self.stop_tx
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub fn new(
        h: CivHandle,
        addr: u8,
        tx_intent: Arc<AtomicBool>,
        data_mode: u8,
        model: Option<IcomModel>,
    ) -> Self {
        let rx_addressing = RxAddressing::for_model(model);
        // ⛔ A HELD-SELECTION RADIO (the IC-9700) STARTS AS IF STRANDED. A Sub window cut short
        // (a cable pull, a port close, the app quitting mid-read) leaves the RADIO on Sub, and a
        // new backend cannot tell that from a radio left on Main. So the first verb that depends
        // on the selection puts Main back (`07 D0`, [`Self::ensure_main`]), and a key waits for
        // it. Every other radio starts as it always did.
        let held = rx_addressing == RxAddressing::HeldSelection;
        CivBackend {
            h,
            addr,
            model,
            last_freq_ok: Mutex::new(None),
            main_hz: Mutex::new(None),
            main_mode: Mutex::new(None),
            fm_data: Mutex::new(None),
            fil_memory: Mutex::new([None; 3]),
            data_mode: std::sync::atomic::AtomicU8::new(data_mode.clamp(1, 3)),
            split: AtomicBool::new(false),
            tx_intent,
            stop_tx: Mutex::new(None),
            band: Mutex::new(SatSplit {
                engaged: false,
                cap: None,
                sel_stray: held,
                op_satmode_off: false,
                ab_may_stand: false,
            }),
            rx_addressing,
            keying: KeyingPolicy::Allowed,
            retry_unkey: false,
            keys_written: std::sync::atomic::AtomicU64::new(0),
            gate: Arc::new(TxGate::new(held)),
            restore_unanswered: AtomicBool::new(false),
            ptt_unread: AtomicBool::new(false),
            mode_unread: AtomicBool::new(false),
        }
    }

    /// Record whether the selection may stand on Sub: [`SatSplit::sel_stray`] and its lock-free
    /// mirror [`Self::stranded`], together. Callers hold the band lock.
    fn mark_stray(&self, g: &mut SatSplit, stray: bool) {
        g.sel_stray = stray;
        self.gate.set_stranded(stray);
    }

    /// May the selection stand on Sub right now ([`SatSplit::sel_stray`])? While it does, a new
    /// key is refused ([`RigBackend::try_set_ptt`]) until a verb puts Main back.
    pub(crate) fn selection_stranded(&self) -> bool {
        self.gate.stranded()
    }

    /// Whether the keying verb `verb` (PTT on, CAT CW) is refused because its claim on the
    /// [`TxGate`] failed (`claimed` false: the selection may stand on Sub), noting why. Nothing
    /// goes on the wire for a refused one.
    fn stranded_refuses(&self, verb: &str, claimed: bool) -> bool {
        if !claimed {
            super::diag::note(&format!(
                "{verb} refused, nothing sent: the selection may stand on Sub and Main is not back yet"
            ));
        }
        !claimed
    }

    /// The same backend sending an unanswered unkey once more (`retry`).
    pub fn with_unkey_retry(mut self, retry: bool) -> Self {
        self.retry_unkey = retry;
        self
    }

    /// The same backend under `keying`.
    pub fn with_keying(mut self, keying: KeyingPolicy) -> Self {
        self.keying = keying;
        self
    }

    /// `Some(reason)` when this daemon must not key: the verb that asked is refused, sending
    /// nothing, and the CI-V diagnostic log says so.
    fn keying_refused(&self, verb: &str) -> Option<&'static str> {
        match self.keying {
            KeyingPolicy::Allowed => None,
            KeyingPolicy::Refused(why) => {
                super::diag::note(&format!("{verb} refused, nothing sent: {why}"));
                Some(why)
            }
        }
    }

    /// The band/satellite-split lock. Poison-recovering: a panicked client
    /// thread must never wedge every other connection's CAT.
    fn band(&self) -> MutexGuard<'_, SatSplit> {
        self.band
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Does this radio have ΔTX (Icom's XIT)? See [`commands::has_delta_tx`]. An unknown
    /// model keeps the behaviour it always had.
    fn has_delta_tx(&self) -> bool {
        self.model.is_none_or(commands::has_delta_tx)
    }

    /// The DATA mode a DATA-on write selects: the operator's choice ([`Self::data_mode`])
    /// capped at the DATA modes this radio has ([`commands::data_mode_count`]). A one-DATA Icom
    /// is always sent `01`, the only ON its guide defines. The saved choice itself is left
    /// alone, so it would come back into force if the table were ever found wrong. A radio the
    /// caller did not name is sent the choice as it always was.
    fn data_mode_on_wire(&self) -> u8 {
        let n = self.data_mode.load(std::sync::atomic::Ordering::Relaxed);
        self.model
            .map_or(n, |m| n.min(commands::data_mode_count(m)))
    }

    /// Does this radio read and write Main's dial and mode BY NAME
    /// ([`commands::dial_by_band_name`] — the IC-7610)? Only a radio offered a Sub has a
    /// selection to escape: a [`RxAddressing::Single`] radio reads and writes with exactly the
    /// bytes it always did.
    fn main_dial_by_name(&self) -> bool {
        self.rx_addressing != RxAddressing::Single
            && self.model.is_some_and(commands::dial_by_band_name)
    }

    /// Main's dial by name (`25 00`), for [`RigBackend::freq_hz`] on a radio that
    /// [`Self::main_dial_by_name`]. The `03` path's answers exactly, with one difference: what
    /// stands in for a read that fails is Main's own last reading ([`Self::main_hz`]), never
    /// the engine's cache. Callers hold the band lock.
    fn main_freq_by_name(&self) -> u64 {
        let f = commands::read_band_freq(self.addr, commands::BAND_MAIN);
        match self.read(f, 0x25, Some(commands::BAND_MAIN)) {
            Ok(f) => {
                *self.last_freq_ok.lock().unwrap_or_else(|e| e.into_inner()) =
                    Some(std::time::Instant::now());
                let mut last = self.main_hz.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(hz) = commands::parse_band_freq(&f, commands::BAND_MAIN) {
                    *last = Some(hz);
                }
                last.unwrap_or(0)
            }
            // One crowded moment, bounded by the same grace as the `03` path's cache.
            Err(CivError::Timeout) => {
                let t = *self.last_freq_ok.lock().unwrap_or_else(|e| e.into_inner());
                if cache_fresh(t, std::time::Instant::now()) {
                    self.main_hz
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .unwrap_or(0)
                } else {
                    0
                }
            }
            Err(_) => 0,
        }
    }

    /// Main's mode by name (`26 00`) — `None` when the read fails, and then [`RigBackend::mode`]
    /// serves Main's last reading ([`Self::main_mode`]) rather than the engine's cache.
    /// Callers hold the band lock.
    fn main_mode_by_name(&self) -> Option<(Mode, Option<u8>)> {
        let f = commands::read_band_mode(self.addr, commands::BAND_MAIN);
        let m = self
            .read(f, 0x26, Some(commands::BAND_MAIN))
            .ok()
            .and_then(|f| commands::parse_band_mode(&f, commands::BAND_MAIN))?;
        *self.main_mode.lock().unwrap_or_else(|e| e.into_inner()) = Some(m);
        Some(m)
    }

    /// Main's mode, DATA byte (`0` off, else D1–D3) and filter, for the question a mode write asks
    /// first — is the radio already in the mode it would write — and for [`Self::fil_memory`]. Read
    /// fresh with ONE `26 00` — Main by name on the IC-7610, the selected VFO on the radios
    /// [`commands::selected_mode_by_26`] names — never from the state cache, because a stale "yes"
    /// would leave the radio in the wrong mode with nothing written. `26` replies are not folded
    /// into that cache, so asking changes no reported mode. Any other radio, and any read that
    /// fails, answers `None`, so the caller writes as it always did. Callers hold the band lock,
    /// with Main selected.
    fn main_mode_now(&self) -> Option<(Mode, u8, Option<u8>)> {
        if !(self.main_dial_by_name() || self.model.is_some_and(commands::selected_mode_by_26)) {
            return None;
        }
        let band = commands::BAND_MAIN; // `00`: MAIN by name, or the selected VFO
        let f = self
            .read(commands::read_band_mode(self.addr, band), 0x26, Some(band))
            .ok()?;
        let (m, fil) = commands::parse_band_mode(&f, band)?;
        Some((m, commands::parse_band_data_mode(&f, band)?, fil))
    }

    /// [`Self::fil_memory`], poison-recovering like [`Self::band`].
    fn fils(&self) -> MutexGuard<'_, [Option<u8>; 3]> {
        self.fil_memory
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Remember the filter a `26 00` read showed lit in `mode`/`data`. Only FIL1–FIL3 count: any
    /// other byte is not a filter this daemon would send back.
    fn remember_fil(&self, mode: Mode, data: bool, fil: Option<u8>) {
        if let (Some(family), Some(f @ 1..=3)) = (FilFamily::of(mode, data), fil) {
            self.fils()[family as usize] = Some(f);
        }
    }

    /// The filter last seen lit in the family `mode`/`data` lands in, if any.
    fn remembered_fil(&self, mode: Mode, data: bool) -> Option<u8> {
        FilFamily::of(mode, data).and_then(|family| self.fils()[family as usize])
    }

    /// Select a band/VFO by token (`Main`/`Sub`), acked. Callers hold the band lock.
    fn select(&self, vfo: &str) -> bool {
        commands::select_vfo(self.addr, vfo).is_some_and(|f| self.ack(f))
    }

    /// Re-assert the Main selection when a failed restore may have stranded
    /// it on Sub ([`SatSplit::sel_stray`]). True = the selection is known to
    /// be Main. On success the dial is re-read so the engine's state cache
    /// drops any uplink a stray-period read folded in. Callers hold the band
    /// lock.
    fn ensure_main(&self, g: &mut SatSplit) -> bool {
        if !g.sel_stray {
            return true;
        }
        if !self.select("Main") {
            return false;
        }
        self.mark_stray(g, false);
        let _ = self.read(commands::read_freq(self.addr), 0x03, None);
        true
    }

    /// Release a split that rides satellite mode (`16 5A 00`). On failure the
    /// session state STANDS — the rig is still in satellite mode, and clearing
    /// `engaged` anyway would let the next teardown fire `0F 00` at it (or
    /// route an A/B split's TX dial into the Sub band).
    fn release_sat_split(&self, g: &mut SatSplit) -> bool {
        let ok = self.ack(commands::set_dsp_func(
            self.addr,
            commands::FUNC_SATMODE,
            false,
        ));
        if ok {
            g.engaged = false;
            self.split.store(false, Ordering::Relaxed);
        }
        ok
    }

    /// Take the rig OUT of a satellite mode the OPERATOR put it in, so a
    /// same-band A/B split can work at all. `false` = the split must not go
    /// ahead. Callers hold the band lock.
    ///
    /// ⚠️ NEEDS-BENCH (IC-9700 — field report 2026-08-16, V/V pass).
    ///
    /// [`SatSplit::engaged`] covers only the satellite mode WE engaged as a
    /// cross-band split. This is the other half, and the operator's normal
    /// habit produces it: he works passes with SAT on at the front panel. On
    /// this family satellite mode is CROSS-BAND BY CONSTRUCTION — Main and Sub
    /// are different bands — and it fixes TX on Sub. A same-band pass (V/V,
    /// U/U) cannot be expressed that way at all, so it rides `0F` A/B split;
    /// and `0F 01` fired at a rig still in satellite mode asks for a TX VFO
    /// that is not where the rig would transmit.
    ///
    /// Only a rig we KNOW is in satellite mode is touched: a NAK (no Sub band —
    /// the IC-7300 family) and a busy/timed-out read both leave everything
    /// alone, so no terrestrial pile-up split pays for this. A refusal to leave
    /// it, though, refuses the split: firing `0F 01` anyway would transmit on a
    /// band the operator never chose, silently.
    fn clear_operator_satmode(&self, g: &mut SatSplit) -> bool {
        if g.op_satmode_off {
            return true; // already borrowed — re-probing per correction is bus noise
        }
        if !matches!(self.read_satmode(), Ok(Some(true))) {
            return true; // not in it, has no such mode, or the link is busy: nothing to do
        }
        if !self.ack(commands::set_dsp_func(
            self.addr,
            commands::FUNC_SATMODE,
            false,
        )) {
            super::diag::note(
                "same-band split: the rig is in SATELLITE mode and would not leave it — \
                 nothing sent; turn SATELLITE off at the front panel",
            );
            return false;
        }
        g.op_satmode_off = true;
        super::diag::note(
            "same-band split: the rig was in SATELLITE mode, which is cross-band only — \
             turned it off for this pass; it goes back on when the split is released",
        );
        true
    }

    /// Put back the satellite mode [`Self::clear_operator_satmode`] borrowed.
    /// Callers hold the band lock. ⚠️ NEEDS-BENCH with the same report.
    ///
    /// The flag is spent either way. Held through a REFUSED restore it would
    /// make the next split skip its probe on a rig that may well still be in
    /// satellite mode; cleared, the next split re-probes and re-decides from
    /// what the rig actually says. The operator is told, because a front-panel
    /// state we changed and could not change back is theirs to finish.
    fn restore_operator_satmode(&self, g: &mut SatSplit) {
        if !g.op_satmode_off {
            return;
        }
        g.op_satmode_off = false;
        if self.ack(commands::set_dsp_func(
            self.addr,
            commands::FUNC_SATMODE,
            true,
        )) {
            super::diag::note(
                "split released — SATELLITE mode put back on, as the operator had it",
            );
        } else {
            super::diag::note(
                "split released — the rig would not go back into SATELLITE mode; \
                 turn SATELLITE back on at the front panel",
            );
        }
    }

    /// Read `16 5A` (satellite mode) back from the rig.
    fn read_satmode(&self) -> Result<Option<bool>, CivError> {
        self.read(
            commands::read_dsp_func(self.addr, commands::FUNC_SATMODE),
            0x16,
            Some(commands::FUNC_SATMODE),
        )
        .map(|f| commands::parse_dsp_func(&f, commands::FUNC_SATMODE))
    }

    /// ⛔ NO A/B SPLIT UNDER SATELLITE MODE. Nexus's split for a bird on one band stood when the next
    /// bird, on two, asked for satellite mode; ending that mode brought the split back on the first
    /// bird's uplink, with Nexus showing simplex. Icom does not say what satellite mode does to a
    /// split (IC-9700 CI-V Reference Guide A7508-3EX-4, `0F` and `16 5A`), so it goes off while the
    /// radio is still out of that mode, and is read back.
    ///
    /// `false` = it may still be on, and satellite mode must not be sent. `FA` to the read is a radio
    /// without it: its "OK" to the split off is its word. With no split known of, only a radio that
    /// says it is in one (left there by an earlier connection) is sent anything, and one that does
    /// not say goes on as ever.
    fn ab_split_is_off(&self, g: &mut SatSplit) -> bool {
        let read = || {
            self.read(commands::read_split(self.addr), 0x0F, None)
                .map(|f| commands::parse_split(&f))
        };
        if !g.ab_may_stand && read() != Ok(Some(true)) {
            return true;
        }
        g.ab_may_stand = true;
        let off = self.ack(commands::set_split(self.addr, false))
            && matches!(read(), Ok(Some(false)) | Err(CivError::Nak));
        if off {
            g.ab_may_stand = false;
            self.split.store(false, Ordering::Relaxed);
        } else {
            super::diag::note(
                "cross-band split: the same-band split was not confirmed off, so satellite mode \
                 was not sent",
            );
        }
        off
    }

    /// Engage satellite mode as the cross-band split (`S 1 Sub`). Returns true
    /// only when the rig's own `16 5A` read-back confirms it.
    fn engage_sat_split(&self, g: &mut SatSplit) -> bool {
        // Capability by READING, not by model string: an IC-910H answers, an
        // IC-7300 NAKs honestly. Cached; a timeout retries next attempt.
        let cap = match g.cap {
            Some(c) => c,
            None => match self.read_satmode() {
                Ok(v) => {
                    let c = v.is_some();
                    g.cap = Some(c);
                    c
                }
                Err(CivError::Nak) => {
                    g.cap = Some(false);
                    false
                }
                Err(_) => false, // busy/dead: fail THIS attempt, cache nothing
            },
        };
        if !cap {
            return false;
        }
        if g.engaged {
            // Re-asserted every correction by the split one-shot — but the
            // operator switching satellite mode OFF on the front panel is them
            // taking the rig back. Never fight the knob: report it honestly
            // instead of re-engaging over their choice.
            return match self.read_satmode() {
                Ok(Some(false)) => {
                    g.engaged = false;
                    self.split.store(false, Ordering::Relaxed);
                    false
                }
                // On (or a busy/unparseable moment): the split stands.
                _ => true,
            };
        }
        // Engaging satellite mode swaps BOTH bands to the rig's stored
        // satellite VFOs — the downlink the retune just wrote would be
        // clobbered. Read the dial first, engage + verify, then put the
        // downlink back on Main.
        if !self.ensure_main(g) {
            return false; // a stray selection would read SUB as "the dial"
        }
        if !self.ab_split_is_off(g) {
            return false;
        }
        let dial = self
            .read(commands::read_freq(self.addr), 0x03, None)
            .ok()
            .and_then(|f| commands::parse_freq(&f, self.model));
        let ok = self.ack(commands::set_dsp_func(
            self.addr,
            commands::FUNC_SATMODE,
            true,
        )) && self.read_satmode() == Ok(Some(true));
        if !ok {
            // The set may still have LANDED (an acked set whose verify reply
            // was lost, or a timed-out set the rig acted on): without an undo
            // the rig would sit in satellite mode on its stored satellite
            // VFOs while the session believes nothing happened — and the
            // eventual teardown would fire `0F 00`, stranding it there. Back
            // the set out and put the dial back, best-effort, then fail
            // honestly.
            let _ = self.ack(commands::set_dsp_func(
                self.addr,
                commands::FUNC_SATMODE,
                false,
            ));
            if let Some(hz) = dial {
                let _ = self.ack(commands::set_freq(self.addr, hz, self.model));
            }
            return false;
        }
        if let Some(hz) = dial {
            // Pin the selection to Main explicitly rather than trusting where
            // the mode flip leaves it, then restore the downlink dial there.
            // A refused pin marks the selection stray instead of writing
            // blind — the write would land wherever the flip left things (the
            // next verb's `ensure_main` repairs it, and the next Doppler
            // correction rewrites the dial).
            if self.select("Main") {
                let _ = self.ack(commands::set_freq(self.addr, hz, self.model));
            } else {
                self.mark_stray(g, true);
            }
        }
        g.engaged = true;
        self.split.store(true, Ordering::Relaxed);
        true
    }

    fn ack(&self, f: Frame) -> bool {
        self.h.transact(f, Expect::Ack).is_ok()
    }
    /// [`Self::ack`] for a write whose client must hear WHY it did not take: `FA` is the radio
    /// refusing it; no reply, or no engine left to carry one, is the radio not answering.
    fn answer(&self, f: Frame) -> Result<(), SetFault> {
        Self::answered(self.h.transact(f, Expect::Ack))
    }
    fn answered(r: Result<Frame, CivError>) -> Result<(), SetFault> {
        match r {
            Ok(_) => Ok(()),
            Err(CivError::Nak) => Err(SetFault::Refused),
            Err(CivError::Timeout | CivError::Gone) => Err(SetFault::NoAnswer),
        }
    }
    fn read(&self, f: Frame, cmd: u8, sub: Option<u8>) -> Result<Frame, CivError> {
        self.h.transact(f, Expect::Reply { cmd, sub })
    }

    /// Read a `15 <sub>` transmit meter and format it through `cal` (raw 0–255 → engineering
    /// unit) to `decimals` places. Returns None if the rig doesn't answer (e.g. not keyed).
    fn tx_meter(&self, sub: u8, cal: impl Fn(u16) -> f32, decimals: usize) -> Option<String> {
        // ⛔ A stop that comes after this does not wait for the answer.
        let stopped = self.stop_tx().map(|stop| {
            let before = stop.ends();
            Box::new(move || stop.ends() != before) as super::engine::Unless
        });
        let question = commands::read_meter(self.addr, sub);
        let (cmd, sub_cmd) = (question.cmd, Some(sub));
        let expect = Expect::Reply { cmd, sub: sub_cmd };
        let f = self.h.request(question, expect, stopped).ok()?;
        let raw = commands::parse_meter_raw(&f, sub)?;
        Some(format!("{:.*}", decimals, cal(raw)))
    }

    /// The frequency the radio is transmitting on, for the Po meter's per-band scale: the dial
    /// the engine's state already holds, so the meter costs no extra frame. `None` when that
    /// dial may not be the transmitting one — a split riding satellite mode transmits out of the
    /// Sub band, and a stray selection may have left Sub's dial in the state — or when a Main/Sub
    /// sequence holds the band lock right now (mid-sequence the state can hold either band, and
    /// a meter read must not queue behind tuning).
    fn po_tx_hz(&self) -> Option<u64> {
        let g = match self.band.try_lock() {
            Ok(g) => g,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return None,
        };
        if g.engaged || g.sel_stray {
            return None;
        }
        drop(g);
        self.h.state().freq_hz
    }

    /// Read a `14 <sub>` DSP level as a 0..1 fraction string (the rigctld level convention),
    /// from receiver `who` — or from the radio itself, `None` ([`Self::read_from`]).
    fn dsp_level(&self, who: Option<ReceiverId>, sub: u8) -> Option<String> {
        let f = self.read_from(
            who,
            commands::read_dsp_level(self.addr, sub),
            0x14,
            Some(sub),
        )?;
        let raw = commands::parse_dsp_level_raw(&f, sub)?;
        // The compressor's level is read back as a STEP, by the byte (#633;
        // `commands::comp_level_from_read`), and two places cannot carry the byte: 0.09 is
        // bytes 22 to 24, across the edge of steps 0 and 1. So it goes out to six places, as
        // Hamlib's `%f` hands it over; the other levels keep their two.
        // …and so does the notch's position, one of 256, which two places would blur.
        if sub == commands::LVL_COMP || sub == commands::LVL_NOTCH_POS {
            return Some(format!("{:.6}", f64::from(raw) / 255.0));
        }
        Some(format!("{:.2}", f64::from(raw) / 255.0))
    }
    /// Set a `14 <sub>` DSP level from a 0..1 fraction string, on `who` ([`Self::ack_on`]).
    fn set_dsp_level_pct(&self, who: Option<ReceiverId>, sub: u8, value: &str) -> Option<bool> {
        let frac: f64 = value.parse().ok()?;
        let percent = (frac.clamp(0.0, 1.0) * 100.0).round() as u8;
        Some(self.ack_on(who, commands::set_dsp_level(self.addr, sub, percent)))
    }

    // ---- which receiver a command is for (the module note) ----

    /// Send `frames` to receiver `rx`, in order, each the way this radio lets a command name
    /// its receiver — THE one place a per-receiver verb reaches the wire. Every frame is sent
    /// whatever the one before it answered (a rig that refuses a tone's switch must still get
    /// the tone), and each result comes back in order — except inside a Sub window held by
    /// selection, which ends at the first frame the radio does not answer at all.
    ///
    /// `None` = the receiver could not be reached at all: a Sub named on a radio this build
    /// offers none for, or a selection the rig would not move — the refusal `set_freq` makes
    /// over a stranded selection, for the same reason: a command that lands on the wrong
    /// receiver is worse than one that does not land.
    ///
    /// ⛔ Never call this from the keying path. It may take the band lock and put a selection
    /// round trip on the wire, and neither may ever sit between the go and PTT-on, or in
    /// front of an unkey.
    fn on_receiver(
        &self,
        rx: ReceiverId,
        frames: Vec<(Frame, Expect)>,
    ) -> Option<Vec<Result<Frame, CivError>>> {
        let named_model = match self.rx_addressing {
            // One receiver: exactly the bytes this always sent. There is no Sub to name.
            RxAddressing::Single => {
                return (rx == ReceiverId::Main).then(|| {
                    frames
                        .into_iter()
                        .map(|(f, e)| self.h.transact(f, e))
                        .collect()
                });
            }
            RxAddressing::BandDirected(m) => Some(m),
            RxAddressing::HeldSelection => None,
        };
        let band = match rx {
            ReceiverId::Main => commands::BAND_MAIN,
            ReceiverId::Sub => commands::BAND_SUB,
        };
        let by_name =
            |f: &Frame| named_model.is_some_and(|m| commands::band_directed_supported(m, f));
        let send_all = |frames: Vec<(Frame, Expect)>| -> Vec<Result<Frame, CivError>> {
            frames
                .into_iter()
                .map(|(f, e)| {
                    if by_name(&f) {
                        self.transact_on_band(band, f, e)
                    } else {
                        self.h.transact(f, e)
                    }
                })
                .collect()
        };
        // Every frame names its receiver on the wire: nothing to select, nothing to hold.
        if frames.iter().all(|(f, _)| by_name(f)) {
            return Some(send_all(frames));
        }
        // Otherwise HOLD the selection for the whole exchange, so no other client's
        // select-and-restore can move it mid-command (the daemon serves a thread per client).
        let mut g = self.band();
        if !self.ensure_main(&mut g) {
            return None; // stranded on Sub and the rig will not move it: refuse, never guess
        }
        match rx {
            ReceiverId::Main => Some(send_all(frames)),
            ReceiverId::Sub => {
                // ⛔ A RADIO THAT STOPS ANSWERING ENDS THE WINDOW. Every frame after the first
                // one with no answer is skipped (answered as no answer) and the selection goes
                // back at once, so a quiet radio holds Sub — and the loop, with a key or Stop
                // that arrives meanwhile — for one deadline, not one per frame. A refusal is an
                // answer: the window carries on past it.
                //
                // ⛔ A KEY AND THE WINDOW NEVER OVERLAP ([`TxGate`]). `try_set_ptt` takes no band
                // lock, so another client of this daemon (WSJT-X or a logger on Nexus's CAT port)
                // keys on its own thread. The window claims the gate in one step before `07 D1`:
                // while any key is held it does not open at all, nothing sent; once open, it
                // counts as a stranded selection until Main is back, and a key is refused with
                // nothing sent. An unkey and Stop pass either way. The hand-back below closes it
                // (`restore_main`), or keeps it stranded on a refused one.
                if !self.gate.try_open_window() {
                    super::diag::note("Sub window not opened, nothing sent: a key is held");
                    return None;
                }
                let out = self.select("Sub").then(|| {
                    let mut quiet = false;
                    frames
                        .into_iter()
                        .map(|(f, e)| {
                            if quiet {
                                return Err(CivError::Timeout);
                            }
                            let r = if by_name(&f) {
                                self.transact_on_band(band, f, e)
                            } else {
                                self.h.transact(f, e)
                            };
                            quiet = matches!(r, Err(CivError::Timeout | CivError::Gone));
                            r
                        })
                        .collect()
                });
                // ALWAYS hand the selection back, even when the Sub select itself failed: a
                // select that timed out may still have landed.
                let restored = self.restore_main(&mut g);
                out.filter(|_| restored)
            }
        }
    }

    /// Hand the selection back to Main after a Sub-named sequence, and say whether it went —
    /// the tail `set_split_freq` and `set_split_mode` each spell out inline. A refused restore
    /// is REMEMBERED as [`SatSplit::sel_stray`], never shrugged off; a good one re-reads the
    /// dial so the engine's state cache holds Main's frequency again, in case a transceive
    /// push during the Sub window folded the Sub's in. Callers hold the band lock.
    fn restore_main(&self, g: &mut SatSplit) -> bool {
        let back = commands::select_vfo(self.addr, "Main").map(|f| self.h.transact(f, Expect::Ack));
        let restored = matches!(back, Some(Ok(_)));
        self.restore_unanswered.store(
            matches!(back, Some(Err(CivError::Timeout | CivError::Gone))),
            Ordering::SeqCst,
        );
        self.mark_stray(g, !restored);
        if restored {
            let _ = self.read(commands::read_freq(self.addr), 0x03, None);
        }
        restored
    }

    /// One command in band-directed form ([`commands::band_directed`]), its reply unwrapped so
    /// the ordinary decoders read it. An ack stays an ack: Icom drops the prefix from those.
    fn transact_on_band(&self, band: u8, f: Frame, expect: Expect) -> Result<Frame, CivError> {
        let expect = match expect {
            Expect::Reply { cmd, sub } => Expect::ReplyOnBand { band, cmd, sub },
            other => other,
        };
        self.h
            .transact(commands::band_directed(band, &f), expect)
            .map(commands::band_directed_reply)
    }

    /// One read from receiver `who` — or, `None`, from the radio itself (a transmitter level
    /// or meter), sent exactly as it always was.
    fn read_from(
        &self,
        who: Option<ReceiverId>,
        f: Frame,
        cmd: u8,
        sub: Option<u8>,
    ) -> Option<Frame> {
        match who {
            None => self.read(f, cmd, sub).ok(),
            Some(rx) => self
                .on_receiver(rx, vec![(f, Expect::Reply { cmd, sub })])?
                .pop()?
                .ok(),
        }
    }

    /// One acked set on receiver `who` — or, `None`, on the radio itself.
    fn ack_on(&self, who: Option<ReceiverId>, f: Frame) -> bool {
        match who {
            None => self.ack(f),
            Some(rx) => self
                .on_receiver(rx, vec![(f, Expect::Ack)])
                .is_some_and(|r| r.iter().all(Result::is_ok)),
        }
    }

    /// WHO a level command is for, when `rx` asked: the receiver, for a receive-chain level;
    /// the radio (`Some(None)`), for a transmitter level asked of Main; nobody (`None`) for a
    /// transmitter level asked of the Sub, which has no transmitter of its own to report.
    fn level_target(rx: ReceiverId, names_a_receiver: bool) -> Option<Option<ReceiverId>> {
        if names_a_receiver {
            Some(Some(rx))
        } else {
            (rx == ReceiverId::Main).then_some(None)
        }
    }

    // ---- reading the Sub back (`tempo_app::engine::sub_readback`) ----

    /// How a read reaches the Sub on this radio, or `None` where there is no Sub to read — the
    /// radio loop's cadence follows it (`sub_readback::sub_read_due`). Fixed by the model, like
    /// [`RxAddressing`].
    pub(crate) fn sub_read_route(&self) -> Option<SubReadRoute> {
        match self.rx_addressing {
            RxAddressing::Single => None,
            // `25 01`, `26 01` and `29 01 …` name the Sub; nothing on the radio moves.
            RxAddressing::BandDirected(_) => Some(SubReadRoute::Live),
            // Every read selects the Sub band and hands it back.
            RxAddressing::HeldSelection => Some(SubReadRoute::OnRequest),
        }
    }

    /// Ask `question`, a command and its sub command with no value behind them, and hand back what the
    /// radio's own answer has there. Nothing here is served from what it said before.
    pub(crate) fn ask(&self, question: [u8; 2]) -> Result<Vec<u8>, CivError> {
        let [cmd, sub] = question;
        let f = self.read(Frame::command(self.addr, cmd, &[sub]), cmd, Some(sub))?;
        Ok(f.data.get(1..).unwrap_or_default().to_vec())
    }

    /// VFO B's frequency, or its mode: the VFO that is not selected (`25 01`, `26 01`; the Sub on
    /// the radios whose `25`/`26` name a receiver), which is where [`RigBackend::set_split_freq`]
    /// writes the split TX dial. Named on the wire: nothing on the radio moves.
    ///
    /// The error says why there is none: [`CivError::Nak`] = the radio refused, or answered with
    /// no frequency or mode in it; anything else = it did not answer.
    pub(crate) fn read_vfo_b(&self, mode: bool) -> Result<VfoBAnswer, CivError> {
        const OTHER: u8 = 0x01;
        if mode {
            let f = self.read(
                commands::read_band_mode(self.addr, OTHER),
                0x26,
                Some(OTHER),
            )?;
            let (m, _) = commands::parse_band_mode(&f, OTHER).ok_or(CivError::Nak)?;
            let data = commands::parse_band_data_mode(&f, OTHER);
            return Ok(VfoBAnswer::Mode(sub_mode_name(m, data)));
        }
        let f = self.read(
            commands::read_band_freq(self.addr, OTHER),
            0x25,
            Some(OTHER),
        )?;
        commands::parse_unselected_freq(&f, self.model)
            .map(VfoBAnswer::Hz)
            .ok_or(CivError::Nak)
    }

    /// ⭐ READ THE SUB BACK: the `items` asked for — its dial, mode, S-meter and the receive
    /// levels its own stages carry ([`SubItem::for_model`]; an item outside that is not asked).
    /// `None` = no Sub on this radio, or a read that could not be made without leaving the
    /// selection somewhere it should not be. A value the radio did not answer is `None` in the
    /// reading, never a zero.
    ///
    /// - **IC-7610** ([`RxAddressing::BandDirected`]): the dial and mode by name (`25 01`,
    ///   `26 01`, A7380-7EX-4 p. 13), the S-meter and levels band-directed (`29 01 15 02`,
    ///   `29 01 14 …`, p. 9). Nothing is selected; the panel never moves. The radio loop asks one
    ///   item per tick.
    /// - **IC-9700** ([`RxAddressing::HeldSelection`]): ONE window for every item asked — select
    ///   Sub (`07 D1`), the dial (`03`), the mode (`04`), the S-meter (`15 02`), the RF gain
    ///   (`14 02`), then select Main (`07 D0`) — under the band lock, through
    ///   [`Self::on_receiver`], which hands the selection back whatever the reads answered. A
    ///   refused hand-back is tried again at once ([`Self::ensure_main`]), and while it stands no
    ///   new Sub window opens.
    ///
    /// ⛔ NEVER FROM THE KEYING PATH, and the radio loop never calls it while anything is keyed:
    /// on an IC-9700 it moves the selection, and no selection may move on the air.
    pub(crate) fn read_sub(&self, items: &[SubItem]) -> Option<SubReading> {
        let model = self.model?;
        let credited = SubItem::for_model(model.hamlib_model());
        let items: Vec<SubItem> = items
            .iter()
            .copied()
            .filter(|i| credited.contains(i))
            .collect();
        // The plain read for an item, and the reply it expects.
        let plain = |item: SubItem| -> (Frame, Expect) {
            let level = |sub: u8| {
                (
                    commands::read_dsp_level(self.addr, sub),
                    Expect::Reply {
                        cmd: 0x14,
                        sub: Some(sub),
                    },
                )
            };
            match item {
                SubItem::Dial => (
                    commands::read_freq(self.addr),
                    Expect::Reply {
                        cmd: 0x03,
                        sub: None,
                    },
                ),
                SubItem::Mode => (
                    commands::read_mode(self.addr),
                    Expect::Reply {
                        cmd: 0x04,
                        sub: None,
                    },
                ),
                SubItem::Smeter => (
                    commands::read_smeter(self.addr),
                    Expect::Reply {
                        cmd: 0x15,
                        sub: Some(0x02),
                    },
                ),
                SubItem::RfGain => level(commands::LVL_RF),
                SubItem::AfGain => level(commands::LVL_AF),
                SubItem::Squelch => level(commands::LVL_SQL),
            }
        };
        let mut reading = SubReading::default();
        let fold = |reading: &mut SubReading, item: SubItem, reply: Option<Frame>| {
            let Some(f) = reply else { return };
            let level =
                |sub: u8| commands::parse_dsp_level_raw(&f, sub).map(|raw| f32::from(raw) / 255.0);
            match item {
                SubItem::Dial => reading.dial_hz = commands::parse_freq(&f, Some(model)),
                SubItem::Mode => {
                    reading.mode = commands::parse_mode(&f).map(|(m, _)| m.name().to_string())
                }
                SubItem::Smeter => {
                    reading.smeter_db = commands::parse_smeter_raw(&f)
                        .map(|raw| commands::smeter_db_rel_s9(raw).round() as i32)
                }
                SubItem::RfGain => reading.rf_gain = level(commands::LVL_RF),
                SubItem::AfGain => reading.af_gain = level(commands::LVL_AF),
                SubItem::Squelch => reading.squelch = level(commands::LVL_SQL),
            }
        };
        match self.rx_addressing {
            RxAddressing::Single => return None,
            RxAddressing::BandDirected(_) => {
                let band = commands::BAND_SUB;
                for item in items {
                    match item {
                        // The dial and mode name their band in their own first byte.
                        SubItem::Dial => {
                            reading.dial_hz = self
                                .read(commands::read_band_freq(self.addr, band), 0x25, Some(band))
                                .ok()
                                .and_then(|f| commands::parse_band_freq(&f, band));
                        }
                        SubItem::Mode => {
                            reading.mode = self
                                .read(commands::read_band_mode(self.addr, band), 0x26, Some(band))
                                .ok()
                                .and_then(|f| {
                                    let (m, _) = commands::parse_band_mode(&f, band)?;
                                    Some(sub_mode_name(m, commands::parse_band_data_mode(&f, band)))
                                });
                        }
                        // Every other item carries the band-directed mark: no select, no lock.
                        _ => {
                            let reply = self
                                .on_receiver(ReceiverId::Sub, vec![plain(item)])?
                                .pop()
                                .and_then(Result::ok);
                            fold(&mut reading, item, reply);
                        }
                    }
                }
            }
            RxAddressing::HeldSelection => {
                if items.is_empty() {
                    return Some(reading);
                }
                let frames = items.iter().map(|i| plain(*i)).collect();
                self.restore_unanswered.store(false, Ordering::SeqCst);
                let Some(out) = self.on_receiver(ReceiverId::Sub, frames) else {
                    // A hand-back the radio did not answer at all: the radio has gone quiet, and
                    // a second try now would only hold the loop (and a Stop) one more deadline.
                    // The selection stays stranded, so keys stay refused, and the next verb that
                    // depends on it tries again.
                    if self.restore_unanswered.load(Ordering::SeqCst) {
                        super::diag::note(
                            "Sub read-back: the hand-back to Main went unanswered; no second try now",
                        );
                        return None;
                    }
                    // The hand-back was refused (or the selection was already stranded): try
                    // it once more NOW rather than leave Main's commands — and a key the
                    // operator presses — to the next verb that happens to repair it.
                    let mut g = self.band();
                    if !self.ensure_main(&mut g) {
                        super::diag::note(
                            "Sub read-back: the radio would not hand the selection back to Main",
                        );
                    }
                    return None;
                };
                for (item, reply) in items.into_iter().zip(out) {
                    fold(&mut reading, item, reply.ok());
                }
            }
        }
        Some(reading)
    }

    // ---- the per-receiver verbs, for a named receiver. `RigBackend` passes Main. ----

    /// [`RigBackend::level`] for receiver `rx`.
    fn level_on(&self, rx: ReceiverId, name: &str) -> Option<String> {
        let who = Self::level_target(rx, level_names_a_receiver(name))?;
        match name {
            "STRENGTH" => {
                let f = self.read_from(who, commands::read_smeter(self.addr), 0x15, Some(0x02))?;
                let raw = commands::parse_smeter_raw(&f)?;
                Some(format!(
                    "{}",
                    commands::smeter_db_rel_s9(raw).round() as i32
                ))
            }
            "RFPOWER" => {
                let f = self
                    .read(commands::read_rf_power(self.addr), 0x14, Some(0x0A))
                    .ok()?;
                let raw = commands::parse_rf_power_raw(&f)?;
                Some(format!("{:.2}", f64::from(raw) / 255.0))
            }
            "MICGAIN" => {
                let f = self
                    .read(commands::read_mic_gain(self.addr), 0x14, Some(0x0B))
                    .ok()?;
                let raw = commands::parse_mic_gain_raw(&f)?;
                Some(format!("{:.2}", f64::from(raw) / 255.0))
            }
            // Transmit meters (0x15 read family). Values are already in engineering units:
            // SWR ratio, ALC 0..1, Po in watts, COMP in dB. Meaningful only while keyed.
            "SWR" => self.tx_meter(commands::METER_SWR, commands::swr_from_raw, 2),
            "ALC" => self.tx_meter(commands::METER_ALC, commands::alc_frac_from_raw, 3),
            // Forward power, as Hamlib words its two levels: `RFPOWER_METER` is a share of full
            // output (0..1), `_WATTS` is watts, and Nexus polls `_WATTS`. The meter is a
            // percentage of THIS radio's output on THIS band; with no figure for either, the
            // watts are not asked and not answered ([`commands::po_full_scale_watts`]).
            // ⚠️ Never watts under the plain name: a client multiplies that one by the rated
            // power, and 9.1 W read as 910 W (#646).
            "RFPOWER_METER" => {
                self.model?;
                self.tx_meter(
                    commands::METER_PO,
                    |raw| commands::po_watts_from_raw(raw, 1.0),
                    3,
                )
            }
            "RFPOWER_METER_WATTS" => {
                let full = commands::po_full_scale_watts(self.model?, self.po_tx_hz())?;
                self.tx_meter(
                    commands::METER_PO,
                    |raw| commands::po_watts_from_raw(raw, full),
                    1,
                )
            }
            "COMP_METER" => self.tx_meter(commands::METER_COMP, commands::comp_db_from_raw, 1),
            // The SSB transmit bandwidth (`16 58`), as its step number: Nexus's own token, asked
            // only by Nexus's radio loop (`crate::txextras`). The transmitter's, so Main's.
            crate::txextras::ICOM_TBW_TOKEN => {
                self.model?;
                let f = self
                    .read(
                        commands::read_ssb_tbw(self.addr),
                        0x16,
                        Some(commands::FUNC_SSB_TBW),
                    )
                    .ok()?;
                Some(commands::parse_ssb_tbw(&f)?.to_string())
            }
            // ATTENUATOR and PREAMP — INTEGER DECIBELS, not the 0..1 fractions everything
            // else on this surface deals in, and each on a register of its own. Both answer
            // `None` (→ `RPRT -11`, and the poll then hides the control) when this build has
            // no step list for the rig, because neither value can be interpreted without one.
            "ATT" => {
                let model = self.model?;
                if commands::attenuator_steps_db(model).is_empty() {
                    return None;
                }
                let f = self.read_from(
                    who,
                    commands::read_attenuator(self.addr),
                    commands::ATT_CMD,
                    None,
                )?;
                Some(commands::parse_attenuator_db(&f)?.to_string())
            }
            // The rig answers with a POSITION; the operator is shown the LABEL that position
            // has on THIS rig. A position the list cannot explain is no reading at all rather
            // than a number passed through — see `preamp_db_for_index`.
            "PREAMP" => {
                let model = self.model?;
                if commands::preamp_steps_db(model).is_empty() {
                    return None;
                }
                let f = self.read_from(
                    who,
                    commands::read_preamp(self.addr),
                    0x16,
                    Some(commands::FUNC_PREAMP),
                )?;
                let idx = commands::parse_preamp_index(&f)?;
                Some(commands::preamp_db_for_index(model, idx)?.to_string())
            }
            // AGC as the Hamlib enum int (OFF=0/FAST=2/SLOW=3/MEDIUM=5), translated from the rig's
            // Icom byte so the rigctld side stays Hamlib-native.
            "AGC" => {
                let f = self.read_from(who, commands::read_agc(self.addr), 0x16, Some(0x12))?;
                let civ = commands::parse_agc_civ(&f)?;
                Some(format!("{}", commands::agc_hamlib_from_civ(civ)))
            }
            // Where the manual notch sits, as the knob's position; its frequency in Hz (`NOTCHF`)
            // is not on the bus and stays unanswered.
            crate::rig::NOTCH_POS => self.dsp_level(who, commands::LVL_NOTCH_POS),
            // The fractional `0x14 <sub>` family — AF gain, RF gain, squelch, NR, NB and
            // compressor DEPTH — all 0..1 like mic gain, and all distinct from the
            // NR/NB/COMP on/off FUNCS on `0x16`. `COMP` here is the knob; `COMP_METER`
            // above is the TX meter, and they are answered by name before this arm.
            // One token table (`commands::level_sub`) serves this and the setter below, so
            // the two cannot drift apart or transpose a pair.
            _ => commands::level_sub(name).and_then(|sub| self.dsp_level(who, sub)),
        }
    }

    /// [`RigBackend::set_level`] for receiver `rx`.
    fn set_level_on(&self, rx: ReceiverId, name: &str, value: &str) -> Option<bool> {
        let who = Self::level_target(rx, level_names_a_receiver(name))?;
        match name {
            "RFPOWER" => {
                let frac: f64 = value.parse().ok()?;
                let percent = (frac.clamp(0.0, 1.0) * 100.0).round() as u8;
                Some(self.ack(commands::set_rf_power(self.addr, percent)))
            }
            "MICGAIN" => {
                let frac: f64 = value.parse().ok()?;
                let percent = (frac.clamp(0.0, 1.0) * 100.0).round() as u8;
                Some(self.ack(commands::set_mic_gain(self.addr, percent)))
            }
            "AGC" => {
                // Value is the Hamlib AGC enum int; translate to the rig's Icom byte.
                let hamlib: u8 = value.parse().ok()?;
                Some(self.ack_on(
                    who,
                    commands::set_agc(self.addr, commands::agc_civ_from_hamlib(hamlib)),
                ))
            }
            // A step outside WIDE/MID/NAR is refused, never clamped onto a neighbour.
            crate::txextras::ICOM_TBW_TOKEN => {
                self.model?;
                match value.trim().parse::<u8>() {
                    Ok(idx) if idx <= 2 => Some(self.ack(commands::set_ssb_tbw(self.addr, idx))),
                    _ => Some(false),
                }
            }
            "KEYSPD" => {
                let wpm: u32 = value.parse().ok()?;
                Some(self.ack(commands::set_keyer_speed_wpm(self.addr, wpm)))
            }
            // ⚠️ THE TWO INTEGER-DECIBEL LEVELS, and they must never reach the percent path
            // below. `L ATT 12` down that path becomes "12 %" and then a level byte; the
            // operator asks for a 12 dB pad and the radio is sent something else entirely.
            //
            // A value this rig has no step for is REFUSED (`Some(false)` → `RPRT -1`, "the
            // rig said no"), never rounded to the nearest pad it does have: an attenuator is
            // a list of a particular radio's own choices, and substituting a neighbour
            // changes the front end by an amount nobody asked for. A value that is not a
            // whole number of decibels is refused the same way rather than truncated — and
            // refused rather than answered `None`, which would latch the whole control
            // unsupported over one malformed line.
            "ATT" => {
                let model = self.model?;
                let steps = commands::attenuator_steps_db(model);
                if steps.is_empty() {
                    return None;
                }
                let Ok(db) = value.trim().parse::<u8>() else {
                    return Some(false);
                };
                if db != 0 && !steps.contains(&db) {
                    return Some(false);
                }
                Some(self.ack_on(who, commands::set_attenuator_db(self.addr, db)))
            }
            "PREAMP" => {
                let model = self.model?;
                if commands::preamp_steps_db(model).is_empty() {
                    return None;
                }
                let Ok(db) = value.trim().parse::<u8>() else {
                    return Some(false);
                };
                // The LABEL the operator picked → the POSITION the rig is told to select.
                let Some(idx) = commands::preamp_index_for_db(model, db) else {
                    return Some(false);
                };
                Some(self.ack_on(who, commands::set_preamp_index(self.addr, idx)))
            }
            // The notch's position goes out whole, one of 256, and never by the percent path. A
            // value that is no number is refused, not answered `None`, as for the attenuator.
            crate::rig::NOTCH_POS => {
                let Some(pos) = value.trim().parse::<f64>().ok().filter(|v| v.is_finite()) else {
                    return Some(false);
                };
                let pos = (pos.clamp(0.0, 1.0) * 255.0).round() as u8;
                Some(self.ack_on(who, commands::set_notch_pos(self.addr, pos)))
            }
            // The same `0x14 <sub>` family as the getter, off the same table.
            _ => commands::level_sub(name).and_then(|sub| self.set_dsp_level_pct(who, sub, value)),
        }
    }

    /// [`RigBackend::func`] for receiver `rx`.
    fn func_on(&self, rx: ReceiverId, token: &str) -> Option<bool> {
        // DSP / audio funcs share CI-V command 0x16; the token → sub-command map lives in
        // commands::func_sub. RIT/XIT are separate registers with no simple read here.
        let sub = commands::func_sub(token)?;
        let who = Self::level_target(rx, func_names_a_receiver(token))?;
        let f = self.read_from(
            who,
            commands::read_dsp_func(self.addr, sub),
            0x16,
            Some(sub),
        )?;
        commands::parse_dsp_func(&f, sub)
    }

    /// [`RigBackend::set_func`] for receiver `rx`.
    fn set_func_on(&self, rx: ReceiverId, token: &str, on: bool) -> Option<bool> {
        // No ΔTX, no ΔTX switch: `21 02` is not a command this radio has, so it is not sent,
        // whichever receiver is named. `None` is `RPRT -11`, the answer Hamlib gives for the
        // same radio.
        if token == "XIT" && !self.has_delta_tx() {
            return None;
        }
        // VOX keys the transmitter on audio, so turning it ON is a key; turning it off never is.
        if token == "VOX" && on && self.keying_refused("U VOX 1").is_some() {
            return Some(false);
        }
        let f = match token {
            "RIT" => commands::set_rit_on(self.addr, on),
            "XIT" => commands::set_dtx_on(self.addr, on),
            // NB / NR / ANF / MN / COMP / MON / VOX → the 0x16 DSP-function table.
            _ => commands::set_dsp_func(self.addr, commands::func_sub(token)?, on),
        };
        let who = Self::level_target(rx, func_names_a_receiver(token))?;
        Some(self.ack_on(who, f))
    }

    /// [`RigBackend::set_vfo`] for receiver `rx`. `VFOA`/`VFOB` pick a VFO OF A RECEIVER —
    /// each band carries its own pair (IC-9700 CI-V Reference Guide, `07 00`/`07 01`) — so
    /// they name `rx`. `Main`/`Sub` ARE the selection, whoever asks: a client moving it, sent
    /// exactly as asked — under the band lock on a two-receiver radio, so it can never land
    /// inside another client's select-and-restore and be undone by that sequence's restore.
    fn set_vfo_on(&self, rx: ReceiverId, vfo: &str) -> bool {
        let Some(f) = commands::select_vfo(self.addr, vfo) else {
            return false;
        };
        if !matches!(vfo.to_ascii_uppercase().as_str(), "MAIN" | "SUB") {
            return self.ack_on(Some(rx), f);
        }
        if self.rx_addressing == RxAddressing::Single {
            return self.ack(f);
        }
        let _held = self.band();
        self.ack(f)
    }

    /// The CTCSS tone on receiver `rx` — the transmitting one, Main by default: `1B 00` sets
    /// the tone, `16 42` switches it on (both attempted whatever the first answered); tone
    /// `0` switches off what mutes or tones the channel ([`Self::no_tone_on`]).
    fn set_ctcss_on(&self, rx: ReceiverId, tenths: u32) -> Option<bool> {
        if tenths == 0 {
            return self.no_tone_on(rx);
        }
        let frames = {
            vec![
                (commands::set_repeater_tone(self.addr, tenths), Expect::Ack),
                (commands::set_tone_func(self.addr, true), Expect::Ack),
            ]
        };
        Some(
            self.on_receiver(rx, frames)
                .is_some_and(|r| r.iter().all(Result::is_ok)),
        )
    }

    /// A channel with no tone: the tone off, and the tone squelch and DTCS the last channel left on
    /// with it. Each is a switch of its own, and with either on the receiver stays muted for a
    /// signal without that tone. Only what the model's CI-V reference lists is sent; a radio whose
    /// model is not known gets the tone's switch alone.
    fn no_tone_on(&self, rx: ReceiverId) -> Option<bool> {
        let mut frames = vec![(commands::set_tone_func(self.addr, false), Expect::Ack)];
        if self.model.is_some() {
            frames.push((commands::tone_squelch_off(self.addr), Expect::Ack));
        }
        let dtcs = self.model.is_some_and(commands::has_dtcs);
        if dtcs {
            frames.push((commands::tone_mode_off(self.addr), Expect::Ack));
        }
        let mut told = self.on_receiver(rx, frames).unwrap_or_default();
        // A radio that refuses the combined setting still has DTCS's own switch.
        if dtcs && told.pop().is_some_and(|r| r.is_err()) {
            let dtcs_off = vec![(commands::dtcs_off(self.addr), Expect::Ack)];
            told.extend(self.on_receiver(rx, dtcs_off).unwrap_or_default());
        }
        Some(!told.is_empty() && told.iter().all(Result::is_ok))
    }

    // ---- THE IF FILTER WIDTH (`1A 03`), Main's — the passband the scope's filter edges move ----
    //
    // ⚠️ DELIBERATELY NOT THROUGH `M` / `m`. The rigctld mode verb carries a width, and a client
    // may send one with a DATA-mode assert (the radio loop itself sent `M PKTUSB 3000` until it
    // stopped asking for widths, #82/#107): honouring it there would rewrite the operator's DATA
    // filter on every FT8 arm, which this daemon has never done.
    // `m` keeps answering width 0 for the same reason, so nothing reading it argues with that
    // filter. So
    // these two are the daemon's own verbs, called by the radio loop beside its scope controls.

    /// Main's IF filter width in `mode`, the name the `m` read just reported.
    fn filter_width_in(&self, mode: &str) -> FilterWidthReading {
        let Some(table) = commands::FilterWidthTable::for_mode_name(mode) else {
            return FilterWidthReading::Fixed;
        };
        self.read_from(
            Some(ReceiverId::Main),
            commands::read_filter_width(self.addr),
            0x1A,
            Some(0x03),
        )
        .as_ref()
        .and_then(commands::parse_filter_width_code)
        .and_then(|code| table.hz(code))
        .map_or(FilterWidthReading::Unread, FilterWidthReading::Width)
    }

    /// Set Main's IF filter width to the code nearest `hz` in the table of the mode Main is in
    /// NOW — read from the radio first, because the same code is 1.8 kHz in SSB and 4.6 kHz in
    /// AM. Returns the width written (the table's, not the ask). Never written in FM or a mode
    /// the read could not name ([`FilterWidthRefusal::NotSettable`]), nor in a mode `m` names
    /// as DATA ([`FilterWidthRefusal::DataMode`]).
    ///
    /// ⚠️ DATA IS NOT READ HERE WITH `1A 06`, deliberately (it is read with `26 00`, below): the
    /// engine folds every `1A 06` reply into its state cache, so one read would turn `m`'s `USB`
    /// into `PKTUSB` from then on — and the band-change re-assert compares that name against the
    /// commanded mode, which is FT8's arm. The radio loop is what refuses a width while it has a
    /// DATA mode commanded (the filter FT8 decodes through, and the soundcard CW keyer's); this
    /// adds the cache's word and the radio's own, read fresh.
    fn set_filter_width_hz(&self, hz: u32) -> Result<u32, FilterWidthRefusal> {
        if hz == 0 {
            return Err(FilterWidthRefusal::NotSettable);
        }
        let (mode, _) = self.mode();
        if mode.to_ascii_uppercase().starts_with("PKT") {
            return Err(FilterWidthRefusal::DataMode);
        }
        // ⛔ …NOR WHILE THE RADIO ITSELF IS IN DATA, read NOW with one `26 00`
        // ([`Self::main_mode_now`], never the cache): DATA pressed at the radio sends no `1A 06`
        // that anything here solicits, so `m` above still says USB, and the width would land on
        // the DATA filter FT8 decodes through. `26` replies are not folded into the cache, so
        // the read changes no reported mode. A radio without that read, or one that does not
        // answer it, is written to as before.
        let data_now = {
            let mut g = self.band();
            if self.ensure_main(&mut g) {
                self.main_mode_now()
            } else {
                None
            }
        };
        if data_now.is_some_and(|(_, data, _)| data != 0) {
            return Err(FilterWidthRefusal::DataMode);
        }
        let table = commands::FilterWidthTable::for_mode_name(&mode)
            .ok_or(FilterWidthRefusal::NotSettable)?;
        let code = table.code_for(hz);
        let set = (commands::set_filter_width(self.addr, code), Expect::Ack);
        match self
            .on_receiver(ReceiverId::Main, vec![set])
            .and_then(|mut r| r.pop())
        {
            Some(Ok(_)) => table.hz(code).ok_or(FilterWidthRefusal::NotSettable),
            Some(Err(CivError::Nak)) => Err(FilterWidthRefusal::Refused),
            _ => Err(FilterWidthRefusal::NoAnswer),
        }
    }
}

/// Main's IF filter width as the daemon reads it ([`CivDaemon::filter_width`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterWidthReading {
    /// The width (Hz) of the filter in circuit.
    Width(u32),
    /// The mode has no settable width (FM): there is no width to show.
    Fixed,
    /// No reading: no answer, a refusal, a byte outside the table, or a selection that could not
    /// be held on Main.
    Unread,
}

/// Why Main's IF filter width was not written ([`CivDaemon::set_filter_width`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterWidthRefusal {
    /// The mode has no settable width (FM), the mode could not be named, or a zero width.
    NotSettable,
    /// DATA mode is on: the filter belongs to the digital modes.
    DataMode,
    /// The radio answered NG.
    Refused,
    /// Nothing answered, or the selection could not be held on Main. The only one worth trying
    /// again.
    NoAnswer,
}

impl RigBackend for CivBackend {
    fn owner_transmitting(&self) -> bool {
        self.tx_intent.load(Ordering::Relaxed)
    }

    fn freq_hz(&self) -> u64 {
        let mut g = self.band(); // never read the dial mid Main/Sub sequence
        if !self.ensure_main(&mut g) {
            // The selection may be stranded on Sub (a failed restore): a read
            // now would serve the UPLINK as the dial — and the state cache
            // may hold it too. 0 = no honest reading, same as a dead engine.
            return 0;
        }
        if self.main_dial_by_name() {
            // IC-7610: MAIN's dial by name, whichever band the operator has selected.
            return self.main_freq_by_name();
        }
        match self.read(commands::read_freq(self.addr), 0x03, None) {
            Ok(f) => {
                *self.last_freq_ok.lock().unwrap_or_else(|e| e.into_inner()) =
                    Some(std::time::Instant::now());
                commands::parse_freq(&f, self.model)
                    .or(self.h.state().freq_hz)
                    .unwrap_or(0)
            }
            // Radio busy (a timeout can be one crowded moment): the last transceive/
            // reply is honest recent truth — FOR A MOMENT. ⚠️ Unbounded, this cache was a
            // lie that never expired (the overnight-radio review, 2026-09-02): a rig switched
            // OFF with its port still present times out on every `03`, and `f` kept serving
            // the last dial — a plausible nonzero number — so the loop's breaker never
            // tripped and the pill stayed green over a dead radio while every write failed.
            // Past [`CIV_CACHE_GRACE`] the honest answer is 0, exactly as for a dead engine.
            Err(CivError::Timeout) => {
                let last = *self.last_freq_ok.lock().unwrap_or_else(|e| e.into_inner());
                if cache_fresh(last, std::time::Instant::now()) {
                    self.h.state().freq_hz.unwrap_or(0)
                } else {
                    0
                }
            }
            Err(_) => 0,
        }
    }

    fn mode(&self) -> (String, u32) {
        let mut g = self.band(); // the `04` read hits the SELECTED band
        let by_name = self.main_dial_by_name(); // …the IC-7610's `26 00` names Main
        let reply = if !self.ensure_main(&mut g) {
            // Selection possibly stranded on Sub: the read would serve the
            // uplink's mode. Fall back like any failed read (below).
            None
        } else if by_name {
            self.main_mode_by_name()
        } else {
            self.read(commands::read_mode(self.addr), 0x04, None)
                .ok()
                .and_then(|f| commands::parse_mode(&f))
        };
        let st = self.h.state();
        let read_ok = reply.is_some(); // Main selected and the `04` answered
        self.mode_unread.store(!read_ok, Ordering::Relaxed);
        let (mode, _filter) = match reply {
            Some(m) => m,
            // By name, a failed read serves Main's last by-name reading — never the cache,
            // whose transceive pushes report the SELECTED band (see `main_hz`).
            None if by_name => self
                .main_mode
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .unwrap_or((Mode::Usb, None)),
            None => (st.mode.unwrap_or(Mode::Usb), st.filter),
        };
        // Report soundcard-digital as PKTUSB/PKTLSB/PKTFM, the names the rest of Nexus
        // speaks. FM-D belongs here for the same reason the other two do — the app compares
        // this read-back against the mode it commanded, and a rig answering a bare "FM" to a
        // commanded PKTFM reads as a mode mismatch.
        //
        // ⚠️ The USB/LSB arms need `data_mode`, which the state cache only ever learns from a
        // RECEIVED `1A 06` frame (a transceive push): nothing solicits one for them, so they
        // report the plain mode (`parse_band_mode` says why that stays). FM asks: on a radio
        // whose `26 00` reads the VFO `04` just read, the DATA byte of that reply decides FM-D,
        // so APRS and SSTV in FM-D read back as the `PKTFM` they commanded. Only after a `04` that
        // answered (Main selected — never on a stranded selection), only FM pays the extra frame,
        // and `26` replies are not folded into the cache.
        //
        // The byte counts only when the same reply names FM: the IC-9700's `26` reads the MAIN
        // band while `04` reads the selected one, so with Sub selected at the panel the reply can
        // be Main's USB-D, which says nothing about Sub's FM. Such a reply claims no DATA. A read
        // that fails serves the last FM answer ([`Self::fm_data`]), else plain FM, and never the
        // state cache, whose DATA flag is learned from pushes and can be stale.
        let last_fm_data = || self.fm_data.lock().unwrap_or_else(|e| e.into_inner());
        if read_ok && mode != Mode::Fm {
            *last_fm_data() = None;
        }
        let fm_data = (read_ok
            && mode == Mode::Fm
            && !by_name
            && self.model.is_some_and(commands::selected_mode_by_26))
        .then(|| {
            let band = commands::BAND_MAIN; // `00`: the selected VFO on these radios
            match self.read(commands::read_band_mode(self.addr, band), 0x26, Some(band)) {
                Ok(f) => match commands::parse_band_mode(&f, band) {
                    Some((Mode::Fm, _)) => {
                        let on = commands::parse_band_data_mode(&f, band).is_some_and(|d| d != 0);
                        *last_fm_data() = Some(on);
                        on
                    }
                    _ => false,
                },
                Err(_) => last_fm_data().unwrap_or(false),
            }
        });
        let name = match (mode, fm_data.or(st.data_mode).unwrap_or(false)) {
            (Mode::Usb, true) => "PKTUSB".to_string(),
            (Mode::Lsb, true) => "PKTLSB".to_string(),
            (Mode::Fm, true) => "PKTFM".to_string(),
            (m, _) => m.name().to_string(),
        };
        (name, 0) // passband unreported (0 = unknown to Hamlib clients)
    }

    /// Is the transmitter keyed, by anyone? The radio has ONE transmitter, so this names no
    /// receiver and takes no lock — `1C 00` carries no band-directed mark on the IC-7610
    /// (A7380-7EX-4 p. 9) and the IC-9700 has no such form. Exactly the bytes it always sent.
    fn ptt(&self) -> bool {
        let read = self
            .read(commands::read_ptt(self.addr), 0x1C, Some(0x00))
            .ok()
            .and_then(|f| commands::parse_ptt(&f));
        self.ptt_unread.store(read.is_none(), Ordering::Relaxed);
        read.or(self.h.state().ptt).unwrap_or(false)
    }

    fn split(&self) -> bool {
        if self.band().engaged {
            // Report what the rig IS, not what we last commanded: the operator
            // can leave satellite mode from the front panel, and the `s` verb
            // must say so. Read failures (one busy moment) keep the last state.
            return self.read_satmode().ok().flatten().unwrap_or(true);
        }
        self.split.load(Ordering::Relaxed)
    }

    fn vfo(&self) -> String {
        // In satellite mode every sequence hands the selection back to Main —
        // that is the printed truth beside the split state.
        if self.band().engaged {
            "Main".to_string()
        } else {
            "VFOA".to_string()
        }
    }

    fn set_freq(&self, hz: u64) -> bool {
        self.try_set_freq(hz).is_ok()
    }

    /// The dial write, an `FA` told apart from a radio that did not answer. A selection stranded
    /// on Sub stays a refusal: the daemon will not write blind.
    fn try_set_freq(&self, hz: u64) -> Result<(), SetFault> {
        let mut g = self.band(); // the `05` write hits the SELECTED band
                                 // A write with the selection stranded on Sub would land the downlink
                                 // in the uplink's band — re-assert Main first, refuse otherwise.
        if !self.ensure_main(&mut g) {
            return Err(SetFault::Refused);
        }
        if self.main_dial_by_name() {
            // IC-7610: MAIN's dial by name (`25 00`), whichever band the operator has selected —
            // the receiver `f` reads.
            return self.answer(commands::set_band_freq(self.addr, commands::BAND_MAIN, hz));
        }
        self.answer(commands::set_freq(self.addr, hz, self.model))
    }

    fn set_mode(&self, mode: &str, passband_hz: u32) -> bool {
        self.try_set_mode(mode, passband_hz).is_ok()
    }

    /// The mode write, an `FA` told apart from a radio that did not answer. A mode is one frame
    /// by name (the IC-7610) or the `06` and `1A 06` pair, each sent as before, byte for byte, but
    /// for the filter a real mode change names (#417, below); an
    /// `FA` on any frame that has to take makes the whole a refusal, as it always was, and only a
    /// mode the radio said nothing to is silence. A selection stranded on Sub, and a mode word
    /// with no CI-V form, stay refusals: the daemon will not write blind, and the radio was
    /// never asked.
    fn try_set_mode(&self, mode: &str, _passband_hz: u32) -> Result<(), SetFault> {
        let mut g = self.band(); // the `06` write hits the SELECTED band
        if !self.ensure_main(&mut g) {
            return Err(SetFault::Refused); // same stray-selection refusal as `set_freq`
        }
        // PKT*/DATA-* = base mode + DATA mode on; every plain mode turns DATA off.
        let up = mode.to_ascii_uppercase();
        let (base, data) = match up.as_str() {
            "PKTUSB" | "DATA-U" | "PKT-U" => (Mode::Usb, true),
            "PKTLSB" | "DATA-L" | "PKT-L" => (Mode::Lsb, true),
            // FM-D, and it is the whole IC-9700 half of the SSTV-on-FM fix: the `1A 06`
            // DATA verb below has always been wired, it had simply never been paired with
            // `Mode::Fm` — so the only FM this daemon could command was one with DATA
            // actively turned OFF, i.e. the modulator handed back to the mic. An SSTV
            // picture sent that way radiates nothing.
            //
            // ⚠️ PLAIN "FM" IS DELIBERATELY NOT IN THIS ARM. It falls through to
            // `Mode::from_name` → `(Mode::Fm, false)`, so APRS, repeater voice and every
            // other FM user still gets DATA explicitly OFF, exactly as before. That
            // guarantee is pinned by the test below; do not "simplify" the two into one.
            "PKTFM" | "FM-D" | "PKT-FM" => (Mode::Fm, true),
            _ => match Mode::from_name(&up) {
                Some(m) => (m, false),
                None => return Err(SetFault::Refused),
            },
        };
        // ⛔ A MODE THE RADIO IS ALREADY IN IS NOT WRITTEN (#417). Every write below skips the
        // filter byte, and an Icom answers that by selecting the mode's DEFAULT filter, so each
        // forced retune — which re-asserts an unchanged mode — moved the operator's FIL1 to FIL2.
        // Read first and leave the radio alone when nothing would change, as WSJT-X does. A read
        // that fails is no answer: the write goes out as it always did.
        let want_data = if data { self.data_mode_on_wire() } else { 0 };
        let now = self.main_mode_now();
        if let Some((m, d, fil)) = now {
            self.remember_fil(m, d != 0, fil);
        }
        if now.map(|(m, d, _)| (m, d)) == Some((base, want_data)) {
            return Ok(());
        }
        // ⛔ …AND A REAL MODE CHANGE NAMES THE FILTER THE RADIO LAST HAD IN THE MODE IT LANDS IN
        // (#417: FT → Phone brought FIL2 back). No CI-V write recalls a mode's own remembered
        // filter (a skipped byte is the mode's default), so the filter each read above showed is
        // remembered per family ([`FilFamily`]) and named on the way back, in ONE `26 00` frame
        // (`26 00 <mode> 00|<n> <fil>`, `commands::set_band_mode`): mode, DATA and filter land
        // together, as Hamlib 4.7.1 sends them to these radios (`icom_set_mode_x26`), so there is
        // no frame order to get wrong and DATA cannot be left on. Only when THIS write's own read
        // answered: a radio that refused it (an IC-9700 in satellite mode, a dropped reply) would
        // refuse a `26` write too, and memory from before must not outlive that. Nothing
        // remembered for the target (a fresh daemon; AM, FM, RTTY) sends exactly the bytes, in the
        // order, it always did. Still to be tried on a real Icom: the fake radio models one filter
        // register, not the radio's per-mode memory.
        let fil = now.and(self.remembered_fil(base, data));
        if fil.is_some() || self.main_dial_by_name() {
            // The remembered filter's frame, and the IC-7610's every mode write: MAIN's mode by
            // name — ONE `26 00` frame that leaves the radio where the `06` + `1A 06` pair below
            // did. With no filter remembered, a plain mode with DATA off and its default filter,
            // a DATA mode with the operator's D1–D3 and FIL1.
            let n = data.then(|| self.data_mode_on_wire());
            return self.answer(commands::set_band_mode(
                self.addr,
                commands::BAND_MAIN,
                base,
                n,
                fil,
            ));
        }
        let mode_set = self.answer(commands::set_mode(self.addr, base, None));
        // Data-mode set: tolerate a NAK when turning it OFF (some rigs NAK a redundant
        // off) but require the ACK when turning it ON — FT8 must actually get USB-D.
        // The operator's DATA mode (D1/D2/D3), not a hard 1 — see `set_data_mode_n` — capped
        // at what this radio has (`data_mode_on_wire`). Turning data OFF is still just off, and
        // whatever it answers, or does not, is tolerated the same way.
        let data_set = if data {
            let n = self.data_mode_on_wire();
            self.answer(commands::set_data_mode_n(self.addr, n, None))
        } else {
            let _ = self.answer(commands::set_data_mode(self.addr, false, None));
            Ok(())
        };
        match (mode_set, data_set) {
            (Ok(()), Ok(())) => Ok(()),
            (Err(SetFault::Refused), _) | (_, Err(SetFault::Refused)) => Err(SetFault::Refused),
            _ => Err(SetFault::NoAnswer),
        }
    }

    /// ⛔ KEY AND UNKEY — ONE FRAME, NO RECEIVER, NO LOCK, and that is deliberate on a
    /// two-receiver radio too. The RIG decides which receiver transmits (Main; the uplink, Sub,
    /// in satellite mode), so there is nothing to name; and anything added here would sit
    /// between the go and PTT-on (moving key-on timing) or in front of an unkey (a carrier the
    /// operator cannot drop while a selection sequence finishes). Pinned by
    /// `nothing_new_rides_between_the_go_and_ptt_on` and
    /// `an_unkey_never_waits_on_the_band_lock`.
    fn set_ptt(&self, on: bool) -> bool {
        self.try_set_ptt(on).is_ok()
    }

    /// [`Self::set_ptt`] with its outcome told apart: the radio's `FA` (or a key refused before
    /// any frame goes out) is a refusal; no `FB` before the deadline, or no engine left, is no
    /// answer, since the frame may already be on the wire and the radio keyed. The frame is the
    /// same one either way.
    ///
    /// ⛔ ON A SHARED BUS AN UNKEY THE RADIO DID NOT ANSWER GOES OUT ONCE MORE. Hamlib's Icom
    /// backend sends a timed-out command again, up to three times with 100 ms between tries
    /// (`icom_transaction`, Hamlib 4.6.5 `rigs/icom/frame.c`); this sends it once more: one more
    /// unkey on the wire for a radio across a network. Only after both tries is the unkey answered
    /// `RPRT -5`, about two deadlines out, and Nexus's client waits that long for the release that
    /// decides a slot over's halt (`rig::Rig::unkey_deciding_halt`), so a radio that never answers
    /// PTT off halts the over with that reason, as WSJT-X does. A key is never sent twice, and a serial bus
    /// keeps its one try.
    ///
    /// ⛔ NOT OVER A LATER KEY. Another connection may key while the first try waits; the retry,
    /// queued behind that key, would unkey it with the key told `RPRT 0`. So a key written since
    /// the first try ([`CivBackend::keys_written`]) skips the retry, and the unanswered unkey is
    /// answered `RPRT -5` as it stands. Within one connection this cannot happen: its lines are
    /// served in order, so its next key is read only after both tries.
    ///
    /// ⛔ NOT WHILE THE SELECTION MAY STAND ON SUB ([`Self::selection_stranded`]): a key is then
    /// refused, nothing sent, until a verb puts Main back. The radio loop's licence gate judged
    /// Main's dial, and with the selection stranded that is not the dial `f` has been reading.
    /// One atomic load: no frame and no lock is added in front of a key, and an unkey is never
    /// refused.
    fn try_set_ptt(&self, on: bool) -> Result<(), SetFault> {
        // A key is refused where the link may not key; an unkey never is.
        if on && self.keying_refused("T 1").is_some() {
            return Err(SetFault::Refused);
        }
        // The key claims the gate in one step, so a Sub window cannot open between this and the
        // frame going out, nor this pass while one is open.
        if on && self.stranded_refuses("T 1", self.gate.try_cat_key()) {
            return Err(SetFault::Refused);
        }
        if on {
            self.keys_written.fetch_add(1, Ordering::SeqCst);
        }
        let keys_before = self.keys_written.load(Ordering::SeqCst);
        let mut answered = if on {
            // One never written stays counted in `keys_written`: another connection's unanswered
            // unkey then goes without its retry, never over a key.
            let look = unless(&self.stop_tx());
            Self::answered(self.h.key(commands::set_ptt(self.addr, true), look))
        } else {
            self.answer(commands::set_ptt(self.addr, false))
        };
        if !on
            && self.retry_unkey
            && answered == Err(SetFault::NoAnswer)
            && self.keys_written.load(Ordering::SeqCst) == keys_before
        {
            super::diag::note("CivBackend: the unkey was not answered, sending it once more");
            answered = self.answer(commands::set_ptt(self.addr, false));
        }
        // Only a release the radio confirmed lets go of the key: one it did not answer may have
        // left the radio keyed, and no Sub window may open over that. It lets go of THIS
        // connection's claim only: another client may have keyed since this unkey went out.
        if !on && answered.is_ok() {
            #[cfg(test)]
            tests::before_cat_release();
            self.gate.release_cat_key();
        }
        answered
    }

    fn set_vfo(&self, vfo: &str) -> bool {
        self.set_vfo_on(ReceiverId::Main, vfo)
    }

    /// UNKNOWN: this daemon has no receive range for any model, so it declares none, and
    /// `\dump_state` carries an empty RX list. Nexus's reader takes that as unknown and every
    /// caller fails open, so the radio is commanded and answers for itself: a frequency it cannot
    /// tune comes back NG, which the radio loop reports as the radio's refusal. Left at the trait's
    /// `None`, the reply carried the CAT broker's wide row for WSJT-X, and the app took 135.7 kHz
    /// to 1.3 GHz as this radio's range: an IC-905 was refused 2.4, 5.7 and 10 GHz before it was
    /// asked, and an IC-7300 was believed to receive 2 m.
    fn rx_ranges(&self) -> Option<Vec<(u64, u64)>> {
        Some(Vec::new())
    }

    /// The rig's own pads and preamps, so a client reading `\dump_state` learns which
    /// values exist instead of trying them. Empty for a model this build has no list for —
    /// see [`CivBackend::model`].
    ///
    /// These describe MAIN's front end — the receiver `\dump_state` reports (D7: Main owns
    /// the radio's stages). No wire traffic, so nothing to hold. Whether a Sub's pads match is
    /// the capability model's question, not this list's.
    fn preamp_steps_db(&self) -> Vec<u8> {
        self.model
            .map(|m| commands::preamp_steps_db(m).to_vec())
            .unwrap_or_default()
    }
    fn attenuator_steps_db(&self) -> Vec<u8> {
        self.model
            .map(|m| commands::attenuator_steps_db(m).to_vec())
            .unwrap_or_default()
    }

    // ⭐ THE RECEIVE-SIDE VERBS NAME A RECEIVER — Main, the one this single-receiver surface
    // describes ([`crate::dualrx::ReceiverId::Main`]). Each body lives in its `_on` twin, which a
    // caller naming the Sub will use; see the module note for how the naming is carried.

    fn level(&self, name: &str) -> Option<String> {
        self.level_on(ReceiverId::Main, name)
    }

    /// Forward power this radio has but could not give just now (a reply lost on the link, no
    /// band to scale by during a satellite split) is the radio not answering (`RPRT -5`), never a
    /// meter it lacks (`RPRT -11`): that answer moves the radio loop off the watts for the rest
    /// of the link (#646). A radio this build cannot name has no scale, so there it IS lacking.
    fn try_level(&self, name: &str) -> Option<Result<String, SetFault>> {
        match self.level(name) {
            Some(value) => Some(Ok(value)),
            None if self.model.is_some()
                && matches!(name, "RFPOWER_METER" | "RFPOWER_METER_WATTS") =>
            {
                Some(Err(SetFault::NoAnswer))
            }
            None => None,
        }
    }

    fn set_level(&self, name: &str, value: &str) -> Option<bool> {
        self.set_level_on(ReceiverId::Main, name, value)
    }

    /// A level for a NAMED receiver (`L Sub AF 0.50`) — the door the cockpit's Sub controls come
    /// in by. The work is the same per-receiver verb the plain `set_level` above routes Main
    /// through; on a radio this build offers no Sub for it refuses, sending nothing.
    fn set_receiver_level(&self, rx: ReceiverId, name: &str, value: &str) -> Option<bool> {
        CivBackend::set_level_on(self, rx, name, value)
    }

    fn func(&self, token: &str) -> Option<bool> {
        self.func_on(ReceiverId::Main, token)
    }

    fn set_func(&self, token: &str, on: bool) -> Option<bool> {
        self.set_func_on(ReceiverId::Main, token, on)
    }

    /// CAT CW KEYS THE TRANSMITTER, so it is the keying path and names no receiver: `17` carries
    /// no band-directed mark (A7380-7EX-4 p. 4), the rig sends the CW on whichever receiver
    /// transmits, and a selection round trip in front of the first chunk would delay key-on.
    /// Exactly the bytes it always sent — as is `stop_morse`, an unkey that must never wait.
    fn send_morse(&self, text: &str) -> Option<bool> {
        if self.keying_refused("b").is_some() {
            return Some(false);
        }
        // Chunk to the rig's per-frame CW text limit; all chunks must ack.
        let bytes: Vec<u8> = text.bytes().filter(u8::is_ascii).collect();
        if bytes.is_empty() {
            return Some(false);
        }
        // The send holds the gate while its frames go out, so no Sub window opens between its
        // chunks or in front of the first. ⚠️ The radio sends the text after the last chunk is
        // acked, for as long as it takes, and that tail is not held: Nexus's own keyers open no
        // window while CW is keying, but another program's Sub verb could.
        if self.stranded_refuses("b", self.gate.try_cw()) {
            return Some(false);
        }
        let stop = self.stop_tx();
        let ok = bytes.chunks(commands::MORSE_CHUNK).all(|c| {
            let chunk = String::from_utf8_lossy(c);
            self.h
                .key(commands::send_morse(self.addr, &chunk), unless(&stop))
                .is_ok()
        });
        self.gate.cw_done();
        Some(ok)
    }

    fn stop_morse(&self) -> Option<bool> {
        Some(self.ack(commands::stop_morse(self.addr)))
    }

    // `28 00 00`, the Voice TX memory STOP of each model's own reference (see
    // `commands::voice_tx_stop_defined`). A radio switch sends `\stop_voice_mem` to the radio it
    // leaves, and a logger can send it through the broker; on a model with no such stop this
    // stays not-implemented (`RPRT -11`), as it was for every model before.
    fn stop_voice_mem(&self) -> Option<bool> {
        if !self.model.is_some_and(commands::voice_tx_stop_defined) {
            return None;
        }
        Some(self.ack(commands::stop_voice_tx(self.addr)))
    }

    fn set_split(&self, on: bool, tx_vfo: &str) -> Option<bool> {
        self.try_set_split(on, tx_vfo).map(|r| r.is_ok())
    }

    /// The split write, an `FA` to the A/B split's `0F` told apart from a radio that did not
    /// answer it. The satellite-mode legs answer a refusal for any failure, silence included: each
    /// is several frames, backed out on a failure.
    fn try_set_split(&self, on: bool, tx_vfo: &str) -> Option<Result<(), SetFault>> {
        let mut g = self.band();
        // TX on the SUB BAND = the rig's satellite mode, not `0F` (same-band
        // A/B split, which cannot be cross-band on this family). Any other
        // TX-VFO token keeps the shipped `0F` path byte-identical.
        if on && tx_vfo.eq_ignore_ascii_case("sub") {
            return Some(if self.engage_sat_split(&mut g) {
                Ok(())
            } else {
                Err(SetFault::Refused)
            });
        }
        if g.engaged {
            // Any other split request while the split rides satellite mode
            // ends the session FIRST — leaving it is releasing satellite
            // mode, and an A/B request (`S 1 VFOB`: WSJT-X Split-Operation
            // mid-pass) must never fire `0F` at a rig still in it, or
            // `set_split_freq` keeps routing the A/B TX dial into the Sub
            // band and TX leaves on the downlink band. A refused release
            // refuses the whole request.
            if !self.release_sat_split(&mut g) {
                return Some(Err(SetFault::Refused));
            }
            if !on {
                return Some(Ok(())); // released — never 0F 00 at this rig
            }
        } else if !on
            && tx_vfo.eq_ignore_ascii_case("sub")
            && g.cap != Some(false)
            && matches!(self.read_satmode(), Ok(Some(true)))
            && !self.release_sat_split(&mut g)
        {
            // Satellite mode engaged by an earlier connection to this radio, and not left.
            return Some(Err(SetFault::Refused));
        }
        // The A/B split is SAME-BAND by construction on this family, so a rig
        // the operator left in (cross-band) satellite mode has to come out of
        // it first — and go back in when we hand the split back.
        if on && !self.clear_operator_satmode(&mut g) {
            return Some(Err(SetFault::Refused));
        }
        let set = self.answer(commands::set_split(self.addr, on));
        // Unanswered, a split on may have been taken; refused, whatever stood still does.
        g.ab_may_stand |= on && set != Err(SetFault::Refused);
        if set.is_ok() {
            g.ab_may_stand = on;
            self.split.store(on, Ordering::Relaxed);
            if !on {
                self.restore_operator_satmode(&mut g);
            }
        }
        Some(set)
    }

    fn set_split_freq(&self, hz: u64) -> Option<bool> {
        self.try_set_split_freq(hz).map(|r| r.is_ok())
    }

    /// The split dial, the A/B split's `25 01` told apart as `0F` is ([`Self::try_set_split`]).
    fn try_set_split_freq(&self, hz: u64) -> Option<Result<(), SetFault>> {
        let mut g = self.band();
        if !self.ensure_main(&mut g) {
            // `25 01` writes the unselected VFO of the CURRENT band — with a
            // stray selection either path would write the wrong register.
            return Some(Err(SetFault::Refused));
        }
        if !g.engaged {
            return Some(self.answer(commands::set_unselected_freq(self.addr, hz, self.model)));
        }
        // Satellite mode: the TX dial lives in the SUB band. Select-write-
        // verify-restore, atomic under the band lock. Success ONLY when the
        // rig's own read-back returns the frequency we sent — per LAW, what
        // was DONE, never what was computed.
        let ok = self.select("Sub")
            && self.ack(commands::set_freq(self.addr, hz, self.model))
            && self
                .read(commands::read_freq(self.addr), 0x03, None)
                .ok()
                .and_then(|f| commands::parse_freq(&f, self.model))
                == Some(hz);
        // ALWAYS hand the selection back to Main — even mid-failure — and
        // re-read the dial so the engine's state cache holds MAIN's frequency
        // again (the Sub read above folded the uplink into it; a later timeout
        // fallback must never serve the uplink as the dial). A REFUSED
        // restore is remembered, not shrugged off: the selection is stray
        // until `ensure_main` repairs it, and the cache re-read is skipped
        // (it would fold Sub's dial in a second time).
        let restored = self.select("Main");
        self.mark_stray(&mut g, !restored);
        if restored {
            let _ = self.read(commands::read_freq(self.addr), 0x03, None);
        }
        Some(if ok && restored {
            Ok(())
        } else {
            Err(SetFault::Refused)
        })
    }

    fn set_split_mode(&self, mode: &str, passband_hz: i32) -> Option<bool> {
        self.try_set_split_mode(mode, passband_hz)
            .map(|r| r.is_ok())
    }

    /// The split VFO's mode, the A/B split's `26 01` told apart as `0F` is
    /// ([`Self::try_set_split`]).
    fn try_set_split_mode(&self, mode: &str, _passband_hz: i32) -> Option<Result<(), SetFault>> {
        let mut g = self.band();
        // ⭐ FT8 IN AN A/B SPLIT: `PKTUSB` is USB with the radio's DATA mode, `26 01 01 <D>`, D
        // capped as every DATA write is ([`Self::data_mode_on_wire`]): D1–D3 on the IC-7610 as
        // its Data mode setting says, `01` on the one-DATA radios. It was refused here (no DATA
        // submode among `Mode::from_name`'s names), so a Rig split on this daemon transmitted FT8
        // from a TX VFO in whatever mode it was left in, where the same split through Hamlib set
        // it, as WSJT-X does (`rig_set_split_mode`, PASSBAND_NOCHANGE). ⚠️ NEEDS-BENCH (IC-7610
        // in Rig split). Satellite mode keeps its plain modes only.
        let (m, data) = match mode.to_ascii_uppercase().as_str() {
            "PKTUSB" | "DATA-U" | "PKT-U" if !g.engaged => {
                (Mode::Usb, Some(self.data_mode_on_wire()))
            }
            "PKTLSB" | "DATA-L" | "PKT-L" if !g.engaged => {
                (Mode::Lsb, Some(self.data_mode_on_wire()))
            }
            "PKTFM" | "FM-D" | "PKT-FM" if !g.engaged => (Mode::Fm, Some(self.data_mode_on_wire())),
            up => match Mode::from_name(up) {
                Some(m) => (m, None),
                None => return Some(Err(SetFault::Refused)),
            },
        };
        if !g.engaged {
            // ⚠️ NEEDS-BENCH (IC-9700 — field report 2026-08-16, V/U FM pass
            // transmitted LSB). This used to answer `None` (`RPRT -11`, "not
            // implemented"), which meant the A/B split — the shape every V/V
            // pass and every terrestrial pile-up rides — had NO way to set its
            // TX VFO's mode at all. `26 01` is that way: it addresses the
            // current band's unselected VFO directly, the same register `25 01`
            // writes the frequency into, so no VFO swap and no selection to
            // restore. Unacked ⇒ `Some(false)`, and the caller says so out loud
            // ("put VFO B in FM by hand") rather than leaving the operator to
            // discover it on the air.
            return Some(self.answer(commands::set_unselected_mode(self.addr, m, data)));
        }
        if !self.ensure_main(&mut g) {
            return Some(Err(SetFault::Refused)); // same stray-selection refusal as the freq
        }
        // The uplink sideband (`X`, the inverting-bird LSB): command it on the
        // Sub band, selection restored, same discipline as the frequency —
        // including the remembered stray selection on a refused restore.
        let ok = self.select("Sub") && self.ack(commands::set_mode(self.addr, m, None));
        // ⛔ #480 / #508: `06` leaves the DATA flag alone, so a Sub band last used for FT8
        // kept USB-D under a voice uplink. Every mode here is a plain one (`PKTUSB` is refused
        // above while engaged), so DATA goes off — Main's off frame, `1A 06 00 00`, while Sub
        // is still selected, a NAK tolerated as Main tolerates it (a radio may NAK a redundant
        // off). A mode/DATA setting only: no PTT, no frequency, the order otherwise unchanged.
        // A refusal stays tolerated, but is written to the CI-V diagnostic log, so a radio that
        // will not take it in satellite mode shows there instead of passing for "Ok".
        if ok {
            if let Err(why) = self.answer(commands::set_data_mode(self.addr, false, None)) {
                super::diag::note(&format!(
                    "satellite uplink: Sub band DATA off (1A 06 00 00) not taken: {why:?}"
                ));
            }
        }
        let restored = self.select("Main");
        self.mark_stray(&mut g, !restored);
        if restored {
            let _ = self.read(commands::read_freq(self.addr), 0x03, None);
        }
        Some(if ok && restored {
            Ok(())
        } else {
            Err(SetFault::Refused)
        })
    }

    /// RIT — a RECEIVE offset, so Main's. `21` has no band-directed mark on the IC-7610
    /// (A7380-7EX-4 p. 9), so it rides the held selection on both two-receiver radios.
    fn set_rit(&self, hz: i32) -> Option<bool> {
        Some(self.ack_on(
            Some(ReceiverId::Main),
            commands::set_rit_offset(self.addr, hz),
        ))
    }

    // ⭐ THE TRANSMIT-SIDE CONFIGURATION VERBS name the TRANSMITTING receiver — Main by default
    // (D1: the transmit gate judges the TX source; outside satellite mode that is Main, "you
    // can transmit on only the Main band", IC-9700 Basic Manual p. 3-2). They are settings, not
    // keying: the radio loop withholds XIT and the repeater push from a keyed rig, so the band
    // lock they may take can never sit between the go and PTT-on, nor in front of an unkey.
    //
    // ⚠️ In a satellite pass the transmitting receiver is the SUB (the uplink). Where the
    // IC-9700 keeps its ΔTX, duplex and tone registers in satellite mode is not stated in its
    // manuals, so these stay on Main — where they have always landed — rather than on a guess;
    // `Engine::fm_repeater_config` records the uplink-tone half of that as NEEDS-BENCH.

    fn set_xit(&self, hz: i32) -> Option<bool> {
        // ⛔ Icom's ΔTX shares the RIT offset register, which is exactly why a radio with no
        // ΔTX must refuse here: on an IC-9700 `21 00` IS the RIT offset, and an XIT written
        // into it lands on the receiver's clarifier and never on the transmitter.
        if !self.has_delta_tx() {
            return None;
        }
        Some(self.ack_on(
            Some(ReceiverId::Main),
            commands::set_rit_offset(self.addr, hz),
        ))
    }

    fn set_rptr_shift(&self, shift: &str) -> Option<bool> {
        Some(self.ack_on(
            Some(ReceiverId::Main),
            commands::set_duplex(self.addr, shift),
        ))
    }

    fn set_rptr_offset(&self, hz: i64) -> Option<bool> {
        // Cmd 0D, 3-byte BCD in 100 Hz units (confirmed IC-9700 ref: 600 kHz → 00 60 00).
        // The offset magnitude is unsigned; direction comes from the duplex shift (`R`).
        Some(self.ack_on(
            Some(ReceiverId::Main),
            commands::set_rptr_offset(self.addr, hz.unsigned_abs()),
        ))
    }

    fn set_ctcss(&self, tenths: u32) -> Option<bool> {
        self.set_ctcss_on(ReceiverId::Main, tenths)
    }
}

/// The running native daemon: the CI-V serial engine + a stoppable rigctld TCP server.
pub struct CivDaemon {
    engine: CivEngine,
    /// The radio's CI-V address — kept for the Drop-time safety key-up.
    civ_addr: u8,
    /// Where the rigctld listener is bound: `tcp_port`, or the port the OS chose for 0.
    local_addr: SocketAddr,
    tcp_stop: Arc<AtomicBool>,
    tcp_thread: Option<JoinHandle<()>>,
    /// Shared with the broker backend: set true while Nexus is transmitting so the disconnect
    /// fail-safe unkey doesn't fire on Nexus's own Rig reconnect (the CI-V PTT-flicker fix).
    tx_intent: Arc<AtomicBool>,
    /// Can a command sent through this daemon name the SUB receiver — see
    /// [`Self::names_receivers`].
    names_receivers: bool,
    /// The backend every TCP client is served by, kept for the daemon's own verbs that the
    /// rigctld protocol deliberately does not carry (the IF filter width).
    civ: Arc<CivBackend>,
    /// The rigctld connections being served right now ([`Self::clients`]).
    clients: Arc<AtomicUsize>,
}

/// The rate [`CivDaemon::start`] opens a port at: the operator's baud, or none (0) on a virtual
/// port, which has no rate to set.
#[cfg(feature = "serial")]
fn open_baud(baud: u32, virtual_port: bool) -> u32 {
    if virtual_port {
        0
    } else {
        baud
    }
}

impl CivDaemon {
    /// Start on an already-open transport (tests use the in-memory fake radio).
    /// `data_mode` is REQUIRED here for the same reason it is on [`start`]: it reached the wire
    /// through nothing at all when it was a setter.
    pub fn start_with_io(
        io: Box<dyn super::engine::CivIo>,
        civ_addr: u8,
        tcp_port: u16,
        data_mode: u8,
        model: Option<IcomModel>,
    ) -> std::io::Result<CivDaemon> {
        Self::start_with_link(io, civ_addr, tcp_port, data_mode, model, Link::serial())
    }

    /// [`Self::start_with_io`] over a transport with its own [`Link`]: the radio's network
    /// connection passes a longer deadline and refuses keying.
    pub fn start_with_link(
        io: Box<dyn super::engine::CivIo>,
        civ_addr: u8,
        tcp_port: u16,
        data_mode: u8,
        model: Option<IcomModel>,
        link: Link,
    ) -> std::io::Result<CivDaemon> {
        let engine = CivEngine::start_on_bus(io, civ_addr, model, link.deadline, link.shared);
        let listener = TcpListener::bind(("127.0.0.1", tcp_port))?;
        let local_addr = listener.local_addr()?;
        listener.set_nonblocking(true)?;
        let tx_intent = Arc::new(AtomicBool::new(false));
        let civ = Arc::new(
            CivBackend::new(
                engine.handle(),
                civ_addr,
                tx_intent.clone(),
                data_mode,
                model,
            )
            .with_keying(link.keying)
            .with_unkey_retry(link.shared),
        );
        let backend: Arc<dyn RigBackend> = civ.clone();
        let tcp_stop = Arc::new(AtomicBool::new(false));
        let clients = Arc::new(AtomicUsize::new(0));
        let tcp_thread = {
            let stop = tcp_stop.clone();
            let clients = Arc::clone(&clients);
            std::thread::Builder::new()
                .name("civ-daemon-tcp".into())
                .spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        match listener.accept() {
                            Ok((stream, _)) => {
                                // WINDOWS GOTCHA: WinSock accept() INHERITS the listener's
                                // non-blocking mode (Linux does not — so tests never saw this).
                                // Our listener is non-blocking (the loop polls tcp_stop), so
                                // without this reset every accepted connection's first idle
                                // read hit WouldBlock, serve_connection's line loop treated it
                                // as an error and closed the connection after ~one command.
                                // Nexus's own Rig client then churned reconnects (os error
                                // 10053) — and when the dropped connection had just asserted
                                // PTT (`T 1`), the disconnect fail-safe unkeyed the radio: the
                                // IC-9700 native-CI-V "PTT flicker".
                                let _ = stream.set_nonblocking(false);
                                let _ = stream.set_nodelay(true);
                                let b = Arc::clone(&backend);
                                let served = Arc::clone(&clients);
                                served.fetch_add(1, Ordering::SeqCst);
                                std::thread::spawn(move || {
                                    serve_connection(stream, b);
                                    served.fetch_sub(1, Ordering::SeqCst);
                                });
                            }
                            // Transient accept errors (an aborted pending connection —
                            // WSAECONNRESET on Windows) must NOT kill the listener: a
                            // healthy daemon would turn permanently connection-refused.
                            // (10 ms: after a question given up the unkey comes on a new
                            // connection, and a stop that comes before the next question is
                            // read here goes unseen by it.)
                            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                                std::thread::sleep(Duration::from_millis(10));
                            }
                            Err(_) => {
                                std::thread::sleep(Duration::from_millis(50));
                            }
                        }
                    }
                })
                .expect("spawn civ-daemon-tcp")
        };
        super::diag::note(match link.keying {
            KeyingPolicy::Allowed => "CivDaemon created (new serial engine + rigctld TCP)",
            KeyingPolicy::Refused(_) => {
                "CivDaemon created (CI-V over the radio's network connection + rigctld TCP; \
                 keying refused)"
            }
        });
        Ok(CivDaemon {
            engine,
            civ_addr,
            local_addr,
            tcp_stop,
            tcp_thread: Some(tcp_thread),
            tx_intent,
            names_receivers: RxAddressing::for_model(model) != RxAddressing::Single,
            civ,
            clients,
        })
    }

    /// Open the real COM port and start the daemon (the production entry).
    #[cfg(feature = "serial")]
    /// `data_mode` is the operator's D1/D2/D3 choice — a REQUIRED argument on purpose.
    ///
    /// ⚠️ It shipped as a `set_data_mode_pref` setter first, and nothing ever called it: the
    /// setting saved, the picker moved, the CI-V command supported it, and the wire never saw
    /// it. A setter is easy to forget; a parameter cannot be. Caught by issue triage the same
    /// day it was written, before release.
    pub fn start(
        port_name: &str,
        baud: u32,
        civ_addr: u8,
        tcp_port: u16,
        data_mode: u8,
        model: Option<IcomModel>,
    ) -> std::io::Result<CivDaemon> {
        // A virtual port (wfview's, a socat link) has no baud: macOS refuses to set one on a
        // pseudo-terminal at all (`ENOTTY` from serialport's speed ioctl), so the open would
        // fail at every rate. Baud 0 is serialport's own "set no rate". It is also a bus
        // another program may share ([`Link::shared`]). A real port keeps the operator's baud.
        // Opened by the node it was classified as, never by a repointable name
        // ([`crate::ports::virtual_port_node`]).
        let virtual_node = crate::ports::virtual_port_node(port_name);
        let virtual_port = virtual_node.is_some();
        let opened = virtual_node.as_deref().unwrap_or(port_name);
        let mut port = serialport::new(opened, open_baud(baud, virtual_port))
            .timeout(super::engine::READ_TIMEOUT)
            .open()
            .map_err(std::io::Error::other)?;
        // The native daemon keys NOTHING — it speaks CI-V and lets the rig do PTT — so both
        // control lines would sit asserted for the whole session on an interface wired to key
        // from either. Same rule as every other port Nexus opens; see
        // `control_line::idle_both_lines`. (This path carries real data at the operator's
        // baud, so it cannot go through `open_control_line_port` and its baud ladder.) Called
        // on a virtual port too: it ignores the errors a port with no lines answers.
        crate::control_line::idle_both_lines(&mut port);
        Self::start_with_link(
            Box::new(port),
            civ_addr,
            tcp_port,
            data_mode,
            model,
            Link::port(virtual_port),
        )
    }

    /// The last `t` was answered with the state of before, or "off", because the radio did not
    /// answer the read. The rigctld answer cannot say so, so the radio loop asks here: a stop must not
    /// take it for the radio's word.
    pub fn ptt_unread(&self) -> bool {
        self.civ.ptt_unread.load(Ordering::Relaxed)
    }

    /// The same for the last `m`: it was answered with the mode of before, or "USB".
    pub fn mode_unread(&self) -> bool {
        self.civ.mode_unread.load(Ordering::Relaxed)
    }

    /// Does this daemon send an unanswered unkey once more before it answers (a shared bus,
    /// [`Link::shared`])? Its client must then wait for both tries on a release
    /// ([`crate::rig::Rig::set_unkey_retried`]).
    pub fn retries_unkey(&self) -> bool {
        self.civ.retry_unkey
    }

    /// The CI-V address to drive `model_name` at, when it's a native-capable Icom.
    pub fn civ_addr_for(model_name: &str) -> Option<u8> {
        IcomModel::from_name(model_name).map(IcomModel::default_civ_addr)
    }

    /// The address the rigctld listener is bound to. A test starts on port 0 and reads the
    /// port here: learning it by binding `:0` and letting go first leaves it free for anything
    /// on the box to take before the daemon binds it.
    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    /// Was the daemon started for a known Icom model? A generic CI-V radio (no model) is driven
    /// for the basics only, and the radio loop asks it nothing model-specific.
    pub fn knows_model(&self) -> bool {
        self.civ.model.is_some()
    }

    /// False once the serial engine died (port unplugged / denied).
    pub fn is_alive(&self) -> bool {
        self.engine.is_alive()
    }

    /// The engine's own handle, for reads the rigctld protocol does not carry (the radio's menu
    /// items the network connection reads at connect).
    #[cfg(feature = "device")]
    pub(crate) fn engine_handle(&self) -> super::engine::CivHandle {
        self.engine.handle()
    }

    /// Can a command sent through this daemon NAME THE SUB (`L Sub …`) — i.e. is this a radio
    /// the capability table offers a Sub for, which the daemon then addresses per receiver
    /// (band-directed on an IC-7610, a held selection on an IC-9700). The radio loop reports it
    /// to the engine, which offers the cockpit's Sub controls only where it is true: a control
    /// that cannot reach its receiver is worse than one that is not drawn. Fixed for the
    /// daemon's life — it is the model's addressing, not a reading.
    pub fn names_receivers(&self) -> bool {
        self.names_receivers
    }

    /// How a read reaches this radio's Sub — `None` where it has none this daemon addresses.
    /// See `CivBackend::sub_read_route`.
    pub fn sub_read_route(&self) -> Option<SubReadRoute> {
        self.civ.sub_read_route()
    }

    /// Read the Sub's `items` back — see `CivBackend::read_sub`. The radio loop calls it at
    /// receive time only, when `sub_readback::sub_read_due` says so.
    pub fn read_sub(&self, items: &[SubItem]) -> Option<SubReading> {
        self.civ.read_sub(items)
    }

    /// Read VFO B's frequency or mode — see `CivBackend::read_vfo_b`. The radio loop calls it at
    /// receive time only.
    pub fn read_vfo_b(&self, mode: bool) -> Result<VfoBAnswer, CivError> {
        self.civ.read_vfo_b(mode)
    }

    /// Is split on, read from the radio (`0F`)? The `s` verb answers with this daemon's own note of
    /// it. `None`: no answer. The radio loop calls it at receive time only.
    pub fn read_split(&self) -> Option<bool> {
        let ask = commands::read_split(self.civ.addr);
        let f = self.civ.read(ask, 0x0F, None).ok()?;
        commands::parse_split(&f)
    }

    /// The backend, for the questions a `Rig` on this daemon asks the radio itself (`Rig::says_tx_hz`).
    #[cfg_attr(not(feature = "device"), allow(dead_code))] // the radio loop (service.rs, device)
    pub(crate) fn backend(&self) -> Arc<CivBackend> {
        Arc::clone(&self.civ)
    }

    /// May the radio's selection stand on Sub, with Main not back yet? While it does, this
    /// daemon refuses every new key — see `CivBackend::selection_stranded`.
    pub fn selection_stranded(&self) -> bool {
        self.civ.selection_stranded()
    }

    /// Whether any key is held or going out through this daemon or the `Rig` keyed through its
    /// [`Self::tx_gate`]: while one is, no Sub window opens. The radio loop waits a Read for it.
    pub fn key_held(&self) -> bool {
        self.civ.gate.key_held()
    }

    /// The word behind [`Self::selection_stranded`] and [`Self::key_held`], for the radio loop's
    /// `Rig` to claim each of its keys on, on any line (`Rig::set_tx_gate`): refused while the
    /// selection may stand on Sub, and holding every Sub window off while keyed.
    pub fn tx_gate(&self) -> Arc<TxGate> {
        Arc::clone(&self.civ.gate)
    }

    /// How many rigctld clients are connected to this daemon right now: Nexus's own `Rig`, and
    /// any other program on Nexus's CAT port (WSJT-X, a logger). The radio loop opens no Sub
    /// window it was not asked for while another one is connected, since that program may key
    /// at any moment and a key inside a window is refused.
    pub fn clients(&self) -> usize {
        self.clients.load(Ordering::SeqCst)
    }

    /// Main's IF filter width in `mode` — the name the `m` read just reported. See
    /// `CivBackend::filter_width_in` for why this is not `m`'s passband.
    pub fn filter_width(&self, mode: &str) -> FilterWidthReading {
        self.civ.filter_width_in(mode)
    }

    /// Set Main's IF filter width to the nearest width the radio has in its current mode, and
    /// return that width. Refused, with nothing written, in FM and with DATA on — see
    /// `CivBackend::set_filter_width_hz`. The radio loop calls it at receive time only.
    pub fn set_filter_width(&self, hz: u32) -> Result<u32, FilterWidthRefusal> {
        self.civ.set_filter_width_hz(hz)
    }

    /// The oldest completed scope sweep still waiting (`None` until the next arrives).
    pub fn take_scope_row(&self) -> Option<ScopeSweep> {
        self.engine.take_scope_row()
    }

    /// Every completed scope sweep still waiting, oldest first: see `CivEngine::take_scope_rows`.
    pub fn take_scope_rows(&self) -> Vec<ScopeSweep> {
        self.engine.take_scope_rows()
    }

    /// The scope stream's counters for this radio since its engine started.
    pub fn scope_counts(&self) -> super::engine::ScopeCounts {
        self.engine.scope_counts()
    }

    /// Stream the radio's scope waveform (on for the ACTIVE radio, off for monitors —
    /// the stream would otherwise crowd a monitor's slow poll off the serial link).
    pub fn set_scope_enabled(&self, on: bool) {
        self.engine.set_scope_enabled(on);
    }

    /// The radio said its scope is switched off at the radio: see `CivEngine::radio_scope_off`.
    pub fn radio_scope_off(&self) -> bool {
        self.engine.radio_scope_off()
    }

    /// Tell the broker whether Nexus itself is transmitting, so the disconnect fail-safe unkey
    /// stands down while we're on the air (a reconnect of Nexus's own Rig must not drop the over).
    /// The service loop calls this each tick with its keyed state.
    pub fn set_tx_intent(&self, on: bool) {
        self.tx_intent.store(on, Ordering::Relaxed);
    }

    /// The engine's stops: a key one has overtaken is not sent.
    pub fn set_stop_tx(&self, stop: tempo_app::engine::StopTx) {
        *self
            .civ
            .stop_tx
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(stop);
    }

    /// Flip the rig's DATA mode (`1A 06`) — the TUNE path uses this so a plain-USB Icom
    /// modulates the tune tone from the USB codec (data OFF = mic source = zero RF).
    /// Best-effort single transact; NAKs (rig already there) are fine.
    pub fn set_data_mode(&self, on: bool) {
        let _ = self.engine.handle().transact(
            commands::set_data_mode(self.civ_addr, on, None),
            Expect::Ack,
        );
    }

    /// Main/Sub selector byte for the scope-CONTROL commands: `00` (Main) on EVERY model. Single-
    /// scope rigs take it too ("00 (Fixed)" in their CI-V references) and answer NG without it,
    /// which is how the IC-7300's span came to be refused. On a dual-scope rig the stream is
    /// pinned to Main by `scope_stream_frames`, so the Main scope is the one the operator sees.
    fn scope_ms(&self) -> u8 {
        0x00
    }

    /// Set the rig's scope SPAN (`27 15`) — the ± half-width in Hz (rig table 2.5k..500k).
    ///
    /// ⚠️ RETURNS THE RIG'S ANSWER, and issue #275 is why it no longer swallows it. "A NAK
    /// (unsupported / in fixed mode) is fine" was this function's own comment, and it was fine
    /// for the daemon and invisible to the operator: on an IC-7300 with the scope in Fixed mode
    /// every span button did nothing, silently, three layers deep (here, and again in the
    /// cockpit's `.catch(() => {})`). A refusal is a FACT ABOUT THE RADIO and belongs in front
    /// of the person holding it.
    ///
    /// The caller decides what to say; `Nak` (the rig rejected it, `FA`) and `Timeout` (nobody
    /// answered) have different cures and must not be collapsed into one message.
    ///
    /// ⚠️ NEEDS-BENCH, and the refusal RULE is not from a vendor document. The frame layout is
    /// read off Hamlib (see `commands`), and "a span is only taken in Center mode" is the
    /// field report's claim, not something confirmed here against Icom's CI-V reference. What
    /// this code does is report what the rig said, which is true either way.
    pub fn set_scope_span(&self, span_hz: u32) -> Result<(), CivError> {
        self.engine
            .handle()
            .transact(
                commands::set_scope_span(self.civ_addr, self.scope_ms(), span_hz),
                Expect::Ack,
            )
            .map(|_| ())
    }

    /// Set the rig's scope REFERENCE level (`27 19`), in tenths of a dB (−200..+200).
    pub fn set_scope_ref(&self, ref_tenths_db: i32) {
        let _ = self.engine.handle().transact(
            commands::set_scope_ref(self.civ_addr, self.scope_ms(), ref_tenths_db),
            Expect::Ack,
        );
    }

    /// Set the rig's scope CENTER/FIXED mode (`27 14`): `true` = fixed (band-edge), `false` =
    /// center (follow the dial).
    pub fn set_scope_center_mode(&self, fixed: bool) {
        let _ = self.engine.handle().transact(
            commands::set_scope_center_mode(self.civ_addr, self.scope_ms(), fixed),
            Expect::Ack,
        );
    }

    /// READ the rig's scope SWEEP SPEED (`27 1A`), for the waterfall's "the radio is sending slowly"
    /// hint and the diagnostic log. `None` when the radio did not answer or answered something
    /// else. Read only: see `commands::read_scope_speed` for why nothing here ever writes it.
    pub fn scope_speed(&self) -> Option<commands::ScopeSpeed> {
        self.engine
            .handle()
            .transact(
                commands::read_scope_speed(self.civ_addr, self.scope_ms()),
                Expect::Reply {
                    cmd: 0x27,
                    sub: Some(0x1A),
                },
            )
            .ok()
            .as_ref()
            .and_then(commands::parse_scope_speed)
    }

    /// READ the rig's scope CENTER/FIXED mode (`27 14`). `Some(true)` = fixed, `Some(false)` =
    /// center, `None` when the rig did not answer or answered something else.
    ///
    /// ⚠️ ONLY USED TO EXPLAIN A REFUSAL, never to decide one. `set_scope_span` used to report
    /// every `NG` as "your scope is not in Center mode" — the most likely cause stated as a fact.
    /// An operator whose scope WAS in Center was sent to check a setting that was already right
    /// (2026-09-18, IC-7300, photo showed CENTER lit), and the real cause stayed behind our guess.
    /// `None` is a perfectly good answer here: it means we still do not know, and the caller must
    /// say so rather than fall back to the guess this exists to retire.
    pub fn scope_center_mode(&self) -> Option<bool> {
        self.engine
            .handle()
            .transact(
                commands::read_scope_center_mode(self.civ_addr, self.scope_ms()),
                Expect::Reply {
                    cmd: 0x27,
                    sub: Some(0x14),
                },
            )
            .ok()
            .as_ref()
            .and_then(commands::parse_scope_center_mode)
    }
}

impl Drop for CivDaemon {
    fn drop(&mut self) {
        // TX SAFETY: a radio keyed via CI-V stays keyed when the port merely closes —
        // send a best-effort key-up FIRST, while the serial engine is still alive.
        // Idempotent (an already-RX radio just acks); one choke point covers every
        // native teardown path: rig rebuilds, monitor recycles, handoff drops, app exit.
        // When the wait for it runs out (the engine held behind requests the radio never
        // answered), the engine still writes it once as it stops: see `engine_loop`'s end.
        if self.engine.is_alive() {
            super::diag::note("CivDaemon::Drop — safety key-up (a daemon is being torn down)");
            let _ = self
                .engine
                .handle()
                .transact(commands::set_ptt(self.civ_addr, false), Expect::Ack);
            // …then, where a Sub window may have been cut short, Main handed back (`07 D0`),
            // best-effort, after the key-up and never in front of it. The next daemon starts
            // by putting Main back anyway (`CivBackend::new`); this covers the radio's next
            // controller not being Nexus.
            if self.civ.selection_stranded() {
                super::diag::note("CivDaemon::Drop — handing the selection back to Main");
                if let Some(f) = commands::select_vfo(self.civ_addr, "Main") {
                    let _ = self.engine.handle().transact(f, Expect::Ack);
                }
            }
        }
        self.tcp_stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.tcp_thread.take() {
            let _ = t.join();
        }
        // engine's Drop stops the serial thread (and closes the port).
    }
}

#[cfg(test)]
mod tests {
    /// A virtual port opens with NO baud set (macOS refuses one on a pseudo-terminal, so a rate
    /// here is a port that never opens there); a real port opens at the operator's.
    #[cfg(feature = "serial")]
    #[test]
    fn a_virtual_port_opens_with_no_baud_and_a_real_one_at_the_operators() {
        assert_eq!(super::open_baud(115_200, true), 0);
        assert_eq!(super::open_baud(115_200, false), 115_200);
    }

    /// The cached dial stands in for ONE crowded moment, never for a radio that is off.
    #[test]
    fn a_timed_out_dial_read_serves_the_cache_only_briefly() {
        use std::time::{Duration, Instant};
        let t0 = Instant::now();
        assert!(
            !super::cache_fresh(None, t0),
            "never read = nothing to serve"
        );
        assert!(super::cache_fresh(Some(t0), t0 + Duration::from_secs(2)));
        assert!(
            !super::cache_fresh(Some(t0), t0 + Duration::from_secs(6)),
            "past the grace the honest dial is 0 and the breaker can see the rig is mute"
        );
    }

    use super::super::engine::tests_support::{FakeRadio, Held};
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;

    fn daemon() -> (CivDaemon, u16) {
        // Port 0, read back from the daemon: never probe `:0` and let go (see `local_addr`).
        let (radio, _push) = FakeRadio::new(0xA2);
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0xA2, 0, 1, Some(IcomModel::Ic9700)).unwrap();
        let port = d.local_addr().port();
        (d, port)
    }

    #[test]
    fn a_rigctld_client_drives_the_fake_radio_end_to_end() {
        let (_d, port) = daemon();
        let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut rd = BufReader::new(c.try_clone().unwrap());
        let mut line = String::new();

        // Exactly what Rig/probe_cat do: read freq, set freq, read back.
        c.write_all(b"f\n").unwrap();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "145000000\n");

        c.write_all(b"F 144200000\n").unwrap();
        line.clear();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "RPRT 0\n");

        c.write_all(b"f\n").unwrap();
        line.clear();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "144200000\n");

        // S-meter through the extended verb (the fake reports raw 120 = S9 = 0 dB).
        c.write_all(b"l STRENGTH\n").unwrap();
        line.clear();
        rd.read_line(&mut line).unwrap();
        assert_eq!(line, "0\n");
    }

    /// One scope sweep as a radio sends it over USB: a header-only first division (centre
    /// 14.100 MHz ± 50 kHz, in range), then the points, `per` to a division.
    fn usb_sweep(from: u8, points: &[u8], per: usize) -> Vec<u8> {
        let bcd = |v: usize| (((v / 10) << 4) | (v % 10)) as u8;
        let chunks: Vec<&[u8]> = points.chunks(per).collect();
        let total = chunks.len() + 1;
        let frame = |seq: usize, body: &[u8]| {
            let mut data = vec![0x00, 0x00, bcd(seq), bcd(total)];
            data.extend_from_slice(body);
            Frame {
                to: 0xE0,
                from,
                cmd: 0x27,
                data,
            }
            .to_bytes()
        };
        let mut header = vec![0x00]; // centre mode
        header.extend_from_slice(&super::super::frame::freq_to_bcd(14_100_000));
        header.extend_from_slice(&super::super::frame::freq_to_bcd(50_000));
        header.push(0x00); // in range
        let mut bytes = frame(1, &header);
        for (i, c) in chunks.iter().enumerate() {
            bytes.extend(frame(i + 2, c));
        }
        bytes
    }

    /// A SWEEP IS SCALED TO ITS OWN RADIO'S RANGE. Icom's IC-7610 guide (A7380-7EX-4, PDF p. 15,
    /// "Scope waveform data", `27 00` item 7) gives "Data range: 00 ~ C8 (0 ~ 200)" and "Data
    /// length: 689", sent over USB as 15 divisions: header only, then 50 points in each of the
    /// next 13 and 39 in the last (its 15 / 53 / 42-byte table). Read against the 0–160 of the
    /// IC-7300, 9700, 705 and 905, every point above 160 drew at full height, so the strongest
    /// fifth of the 7610's scale came out flat. The burst goes in through the daemon a 7610 is
    /// started as, because that is the road the model has to travel to reach the assembler.
    #[test]
    fn a_scope_sweep_is_scaled_to_its_own_radios_range() {
        let row_from = |addr: u8, model: Option<IcomModel>, points: &[u8]| -> Vec<f32> {
            let (radio, push) = FakeRadio::new(addr);
            let d = CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, model).unwrap();
            push.lock().unwrap().extend(usb_sweep(addr, points, 50));
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            loop {
                if let Some(s) = d.take_scope_row() {
                    return s.row;
                }
                assert!(std::time::Instant::now() < deadline, "{model:?}: no sweep");
                std::thread::sleep(Duration::from_millis(10));
            }
        };

        let mut points = vec![0u8; 689];
        points[340] = 100;
        points[600] = 160;
        points[688] = 0xC8; // 200, the guide's top
        let row = row_from(0x98, Some(IcomModel::Ic7610), &points);
        assert_eq!(row.len(), 689, "Icom's data length, all 15 divisions");
        assert_eq!(
            [row[0], row[340], row[600], row[688]],
            [0.0, 0.5, 0.8, 1.0],
            "0, 100, 160 and 200 on the 7610's 0–200"
        );

        // Controls: 0–160 and 475 points over 11 divisions (IC-9700 guide A7508-3EX-4, PDF
        // p. 26), on a radio the daemon was told and on one it was not.
        let mut points = vec![0u8; 475];
        points[237] = 80;
        points[474] = 160;
        for (addr, model) in [(0xA2, Some(IcomModel::Ic9700)), (0x94, None)] {
            let row = row_from(addr, model, &points);
            assert_eq!(row.len(), 475, "{model:?}");
            assert_eq!([row[0], row[237], row[474]], [0.0, 0.5, 1.0], "{model:?}");
        }
    }

    /// ⭐ ISSUE #275: A SCOPE SPAN THE RADIO REFUSES HAS TO COME BACK AS A REFUSAL. The daemon
    /// dropped the transact result on the floor ("a NAK … is fine"), so on an IC-7300 with the
    /// scope in Fixed mode the span buttons did nothing, silently, and nothing anywhere in the
    /// app could say why.
    ///
    /// The fixture's rule — Fixed mode NAKs `27 15` — reproduces the reported refusal; it is
    /// the field report's claim, not a reading of Icom's CI-V document. What this test pins is
    /// what Nexus does with a NAK, which is true whatever provokes one.
    #[test]
    fn a_scope_span_the_radio_rejects_is_reported_rather_than_swallowed() {
        let (d, _port, regs) = daemon_with_regs();

        // CONTROL FIRST: in Center mode the same span is accepted, so a later refusal is the
        // rig's answer and not "this path never reaches the radio".
        d.set_scope_center_mode(false);
        assert_eq!(
            d.set_scope_span(25_000),
            Ok(()),
            "control: a span in Center mode is taken"
        );
        assert!(
            !regs.lock().unwrap().scope_fixed,
            "control: the fixture really is in Center mode"
        );

        // ⚠️ AND NEXUS CAN NOW ASK WHY, instead of guessing. `set_scope_span` reported every
        // refusal as "your scope is not in Center mode" — the most likely cause stated as a fact —
        // so an operator whose scope WAS in Center was sent to check a setting that was already
        // correct (2026-09-18, IC-7300; their photo showed CENTER lit) while the real cause stayed
        // hidden. Read in BOTH directions, because a reader that always answers "center" would
        // satisfy a one-sided check and still be useless.
        assert_eq!(
            d.scope_center_mode(),
            Some(false),
            "the rig is in Center and must read back as Center"
        );

        // …and in Fixed mode the radio rejects it.
        d.set_scope_center_mode(true);
        assert_eq!(
            d.scope_center_mode(),
            Some(true),
            "the rig is in Fixed and must read back as Fixed — a read stuck on one answer is no \
             better than the guess it replaces"
        );
        assert_eq!(
            d.set_scope_span(25_000),
            Err(CivError::Nak),
            "a refused span must reach the caller — swallowing it is the whole of #275"
        );

        // Nexus must NOT put the scope back to Center to make the button work (operator,
        // 2026-09-14): Fixed is a deliberate pick, and flipping it would be a bigger surprise.
        assert!(
            regs.lock().unwrap().scope_fixed,
            "the refusal must leave the rig's scope mode exactly where the operator put it"
        );
    }

    /// ⭐ THE SINGLE-SCOPE ICOMS TAKE THE MAIN/SUB SELECTOR TOO. Nexus sent `27 14`, `27 15` and
    /// `27 19` without it to the IC-7300, IC-705, IC-905 and IC-7300MK2, so the rig read the
    /// first payload byte as the selector, found the frame a byte short, and answered NG: every
    /// span button was "refused", and the Center-mode read that should have explained it came
    /// back unanswered. Icom's references put `00` there on every one of these models (IC-7300
    /// Full Manual pp. 19-14/19-15; IC-705 CI-V p. 29; IC-905 p. 28; IC-7300MK2 p. 25).
    ///
    /// Asserted BY VALUE on what reached the radio, and the IC-9700 rides along as the control:
    /// its bytes were right before and must not move.
    #[test]
    fn every_icom_scope_control_frame_carries_the_main_selector() {
        for model in [
            IcomModel::Ic7300,
            IcomModel::Ic705,
            IcomModel::Ic905,
            IcomModel::Ic7300Mk2,
            IcomModel::Ic9700,
        ] {
            let addr = model.default_civ_addr();
            let (radio, _push) = FakeRadio::new(addr);
            let regs = radio.regs();
            let d = CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, Some(model)).unwrap();

            d.set_scope_center_mode(false);
            assert_eq!(
                d.scope_center_mode(),
                Some(false),
                "{model:?}: Center reads back"
            );
            assert_eq!(
                d.set_scope_span(100_000),
                Ok(()),
                "{model:?}: a ±100 kHz span in Center mode is taken"
            );
            d.set_scope_ref(-105);
            d.set_scope_center_mode(true);
            assert!(
                regs.lock().unwrap().scope_fixed,
                "{model:?}: the Fixed write landed"
            );
            assert_eq!(
                d.scope_center_mode(),
                Some(true),
                "{model:?}: Fixed reads back"
            );
            // The #275 refusal still comes through: a span in Fixed mode is the rig's NG.
            assert_eq!(d.set_scope_span(100_000), Err(CivError::Nak), "{model:?}");

            // Whole frames as they crossed the wire: FE FE <rig> E0 27 <sub> 00 … FD.
            let frame = |body: &[u8]| [&[0xFE, 0xFE, addr, 0xE0, 0x27][..], body, &[0xFD]].concat();
            let span = frame(&[0x15, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00]);
            let sent: Vec<Vec<u8>> = (regs.lock().unwrap().wire.iter())
                .filter(|w| w.get(4) == Some(&0x27) && matches!(w.get(5), Some(0x14 | 0x15 | 0x19)))
                .cloned()
                .collect();
            assert_eq!(
                sent,
                vec![
                    frame(&[0x14, 0x00, 0x00]),             // Center write
                    frame(&[0x14, 0x00]),                   // Center read
                    span.clone(),                           // ±100 kHz
                    frame(&[0x19, 0x00, 0x10, 0x50, 0x01]), // −10.5 dB
                    frame(&[0x14, 0x00, 0x01]),             // Fixed write
                    frame(&[0x14, 0x00]),                   // Fixed read
                    span,                                   // refused
                ],
                "{model:?}: the wire bytes, selector first"
            );
            // CONTROL: the fixture refuses the old selector-less span, as the rig did, so it
            // can never again agree with the frame that broke the IC-7300.
            let short = Frame::command(addr, 0x27, &[0x15, 0x00, 0x00, 0x10, 0x00, 0x00]);
            assert_eq!(
                d.engine.handle().transact(short, Expect::Ack).map(|_| ()),
                Err(CivError::Nak),
                "{model:?}: a span without the selector is NG"
            );
        }
    }

    #[test]
    fn chk_vfo_answers_so_open_cats_probe_finds_us() {
        let (_d, port) = daemon();
        assert!(crate::rigctld_server::probe_rigctld(
            &format!("127.0.0.1:{port}"),
            Duration::from_millis(800),
        ));
    }

    // ===== cross-band split = SATELLITE MODE, never 0F (the IC-9700 contract) =====
    //
    // Field-falsified assumption these pin: `0F 01` + `25 01` puts the uplink on
    // "the Sub band". It does not — `0F` is same-band A/B split and `25 01`
    // writes the unselected VFO of the CURRENT band. Cross-band on a 9700 is
    // Main/Sub band operation: satellite mode ON, Main = downlink, uplink
    // select-written into Sub, selection returned to Main.

    use super::super::engine::tests_support::{Regs, SplitFault};

    /// ⭐ THE WATERFALL'S OWN DATA PATH, which had no test at all until a control went looking.
    ///
    /// The engine routes scope WAVEFORM frames to the assembler and keeps them out of request
    /// matching. That routing line is what puts a sweep on the operator's screen, and nothing
    /// exercised it: the assembler is unit-tested in `scope.rs`, and the daemon is tested through
    /// commands, but no test ever pushed a `27 00` burst at the engine and asked whether a sweep
    /// came out. Breaking the routing outright left all 19 scope-named tests green.
    ///
    /// It matters more now, because the condition got NARROWER: it used to swallow every `27`
    /// frame, and now it tests the sub-command so that `27 14`/`27 15` REPLIES can reach request
    /// matching (without which no scope read can ever resolve). A narrowing is exactly the kind of
    /// change that can silently stop feeding the waterfall.
    #[test]
    fn a_waveform_burst_reaches_the_assembler_and_a_reply_does_not() {
        let (radio, push) = FakeRadio::new(0xA2);
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0xA2, 0, 1, Some(IcomModel::Ic9700)).unwrap();

        // A single-frame burst: 27 00 <main> <seq=1> <total=1>, then the header the assembler
        // requires — mode 00 (Center), centre frequency, ± half-width, out-of-range flag — then
        // the points. A header with a zero span is DISCARDED (`hi_hz <= lo_hz`), so an all-zero
        // frame tests nothing; the sweep has to be one a radio could really send.
        let mut data = vec![0x00, 0x00, 0x01, 0x01, 0x00];
        data.extend_from_slice(&crate::civ::frame::freq_to_bcd(14_150_000)); // centre
        data.extend_from_slice(&crate::civ::frame::freq_to_bcd(10_000)); // ± half-width
        data.push(0x00); // in range
        data.extend_from_slice(&[0x40; 16]); // points
        let f = Frame {
            to: 0x00,
            from: 0xA2,
            cmd: 0x27,
            data,
        };
        push.lock().unwrap().extend(f.to_bytes());

        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        let mut got = None;
        while std::time::Instant::now() < deadline {
            if let Some(s) = d.take_scope_row() {
                got = Some(s);
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            got.is_some(),
            "a 27 00 waveform burst must reach the assembler — this is the path that draws the \
             waterfall, and narrowing the router is exactly what could cut it"
        );
    }

    /// THE RADIO'S SCOPE SPEED IS READ, IN EVERY POSITION, AND NEVER WRITTEN. Each of the three
    /// settings reads back as itself (a reader stuck on one answer would pass a one-sided check),
    /// a radio that refuses the read is `None`, and the wire carries only `27 1A 00` reads: no
    /// frame that could change the operator's setting.
    #[test]
    fn the_scope_speed_is_read_in_every_position_and_never_written() {
        let (d, _port, regs) = daemon_with_regs();
        for (byte, want) in [
            (0x00, commands::ScopeSpeed::Fast),
            (0x01, commands::ScopeSpeed::Mid),
            (0x02, commands::ScopeSpeed::Slow),
        ] {
            regs.lock().unwrap().scope_speed = byte;
            assert_eq!(d.scope_speed(), Some(want), "{byte:02X}");
        }
        regs.lock().unwrap().off = true;
        assert_eq!(d.scope_speed(), None, "no answer, no speed");
        regs.lock().unwrap().off = false;
        let speed_frames: Vec<Vec<u8>> = regs
            .lock()
            .unwrap()
            .wire
            .iter()
            .filter(|w| w.len() > 5 && w[4] == 0x27 && w[5] == 0x1A)
            .cloned()
            .collect();
        assert_eq!(speed_frames.len(), 4);
        for w in speed_frames {
            assert_eq!(
                w,
                vec![0xFE, 0xFE, 0xA2, 0xE0, 0x27, 0x1A, 0x00, 0xFD],
                "reads only"
            );
        }
    }

    fn daemon_with_regs() -> (CivDaemon, u16, Arc<std::sync::Mutex<Regs>>) {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0xA2, 0, 1, Some(IcomModel::Ic9700)).unwrap();
        let port = d.local_addr().port();
        (d, port, regs)
    }

    fn client(port: u16) -> (TcpStream, BufReader<TcpStream>) {
        let c = TcpStream::connect(("127.0.0.1", port)).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let rd = BufReader::new(c.try_clone().unwrap());
        (c, rd)
    }

    fn roundtrip(c: &mut TcpStream, rd: &mut BufReader<TcpStream>, cmd: &str) -> String {
        c.write_all(cmd.as_bytes()).unwrap();
        let mut line = String::new();
        rd.read_line(&mut line).unwrap();
        line
    }

    /// #95 ON THE NATIVE PATH: the controls an Icom operator lost by turning native CI-V
    /// ON — the very path they enable to get the panadapter. `MN` (the manual notch) and
    /// `COMP` (compressor DEPTH) reach the rig, and the daemon stops answering `RPRT -11`
    /// for them. That answer is the whole defect: the service's poll latches the control
    /// unsupported, the DTO goes `None`, and the cockpit drops the control — silently, so
    /// the operator cannot tell it from a feature Nexus never built.
    #[test]
    fn native_civ_serves_the_manual_notch_and_the_compressor_depth() {
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);

        // This fixture models a 9700's band/scope registers, not its DSP, so it NAKs these
        // — a SET comes back `RPRT -1`, "the rig refused". What must never come back is
        // `RPRT -11`, "this daemon cannot do that", which is what latches the control off.
        assert_ne!(
            roundtrip(&mut c, &mut rd, "U MN 1\n"),
            "RPRT -11\n",
            "the manual notch must not answer as unimplemented"
        );
        assert_ne!(
            roundtrip(&mut c, &mut rd, "L COMP 0.25\n"),
            "RPRT -11\n",
            "compressor depth must not answer as unimplemented"
        );
        let _ = roundtrip(&mut c, &mut rd, "u MN\n");
        let _ = roundtrip(&mut c, &mut rd, "l COMP\n");

        let r = regs.lock().unwrap();
        let sent = |cmd: u8, data: &[u8]| r.log.iter().any(|(c, d)| *c == cmd && d == data);
        assert!(
            sent(0x16, &[0x48, 0x01]),
            "MN on = 16 48 01; {:02x?}",
            r.log
        );
        assert!(sent(0x16, &[0x48]), "MN read = 16 48; {:02x?}", r.log);
        assert!(
            sent(0x14, &[0x0E, 0x00, 0x63]),
            "COMP 25% = 14 0e 00 63; {:02x?}",
            r.log
        );
        assert!(sent(0x14, &[0x0E]), "COMP read = 14 0e; {:02x?}", r.log);
        // …and NOTHING addressed `14 0D`, the notch-POSITION register. Compressor depth
        // landing there would move a notch the operator never asked to move, and it is the
        // register a `NOTCHF` entry in the percent table would have driven to full scale.
        assert!(
            !r.log
                .iter()
                .any(|(c, d)| *c == 0x14 && d.first() == Some(&0x0D)),
            "the notch register must stay out of this; {:02x?}",
            r.log
        );
    }

    /// #768: THE NOTCH'S POSITION ON THE NATIVE PATH (`14 0D`, the IC-7300's "[NOTCH] position",
    /// 0000 to 0255). Every one of the 256 positions goes out as itself and reads back as itself,
    /// from the very text [`crate::rig::Rig::set_notch_pos`] sends; the frequency in Hz stays
    /// refused, and so is a value that is no number.
    #[test]
    fn native_civ_serves_the_notch_as_the_position_the_radio_counts() {
        let (radio, _push) = FakeRadio::new(0x94);
        let regs = radio.regs();
        let engine = CivEngine::start(Box::new(radio), 0x94, Some(IcomModel::Ic7300));
        let b = CivBackend::new(
            engine.handle(),
            0x94,
            Arc::new(AtomicBool::new(false)),
            1,
            Some(IcomModel::Ic7300),
        );
        for pos in 0..=255u16 {
            regs.lock().unwrap().levels.insert(0x0D, 999);
            let asked = ((f64::from(pos) + 0.25) / 255.0).min(1.0);
            assert_eq!(
                b.set_level("NOTCHF_RAW", &format!("{asked:.5}")),
                Some(true)
            );
            assert_eq!(regs.lock().unwrap().levels.get(&0x0D), Some(&pos));
            let read: f64 = b.level("NOTCHF_RAW").expect("read").parse().unwrap();
            assert_eq!((read * 255.0).round() as u16, pos);
        }
        let n = regs.lock().unwrap().wire.len();
        assert_eq!(b.set_level("NOTCHF_RAW", "NaN"), Some(false));
        assert_eq!(b.set_level("NOTCHF_RAW", "left"), Some(false));
        assert_eq!(
            (b.level("NOTCHF"), b.set_level("NOTCHF", "1000")),
            (None, None)
        );
        assert_eq!(regs.lock().unwrap().wire.len(), n, "nothing on the bus");
    }

    #[test]
    fn a_sub_split_rides_satellite_mode_and_lands_the_uplink_in_the_sub_band() {
        // THE field report, as a wire test: downlink 435.640 on Main, uplink
        // 145.965 must land in the SUB band — with the selection handed back to
        // Main so the dial, the scope and every `f` poll keep the downlink.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);

        // The downlink leg (the ordinary retune) lands on Main.
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435640000\n"), "RPRT 0\n");

        // Split to Sub = satellite mode ON — and NOT `0F` (same-band split).
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert!(r.satmode, "satellite mode engaged (16 5A 01)");
            assert!(!r.split, "0F split is same-band — must NOT be used");
            assert!(
                !r.log.iter().any(|(cmd, d)| *cmd == 0x0F && !d.is_empty()),
                "no 0F write at all under the satellite-mode contract"
            );
            assert_eq!(
                r.main_hz, 435_640_000,
                "engaging satellite mode must not lose the downlink dial"
            );
        }

        // The uplink: select-written into the SUB band, selection restored.
        assert_eq!(roundtrip(&mut c, &mut rd, "I 145965000\n"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.sub_hz, 145_965_000, "the uplink is in the Sub band");
            assert_eq!(r.main_hz, 435_640_000, "Main (the downlink) untouched");
            assert!(!r.sel_sub, "selection handed back to Main");
            assert_eq!(
                r.unselected_hz, 0,
                "25 01 (unselected VFO of the current band) must not be used"
            );
        }

        // The uplink sideband (`X`, an inverting bird): Sub's mode, Main kept.
        assert_eq!(roundtrip(&mut c, &mut rd, "X LSB 0\n"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.sub_mode, 0x00, "LSB commanded on the Sub band");
            assert_eq!(r.main_mode, 0x01, "Main's mode untouched");
            assert!(!r.sel_sub, "selection restored after the mode write");
        }

        // `s` reports what the rig IS: split on (the 16 5A read-back), Main.
        c.write_all(b"s\n").unwrap();
        let mut l1 = String::new();
        let mut l2 = String::new();
        rd.read_line(&mut l1).unwrap();
        rd.read_line(&mut l2).unwrap();
        assert_eq!(l1, "1\n");
        assert_eq!(l2, "Main\n");

        // And the dial reads back the DOWNLINK, not the uplink.
        assert_eq!(roundtrip(&mut c, &mut rd, "f\n"), "435640000\n");

        // Split off = satellite mode OFF — still no 0F.
        assert_eq!(roundtrip(&mut c, &mut rd, "S 0 Sub\n"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert!(!r.satmode, "satellite mode released (16 5A 00)");
            assert!(!r.log.iter().any(|(cmd, d)| *cmd == 0x0F && !d.is_empty()));
        }
    }

    /// ⛔ ISSUES #480 / #508 (IC-9700 linear pass): the downlink came up LSB, as asked, and
    /// the uplink USB-D. In satellite mode the uplink's sideband went to the Sub band as a
    /// bare `06 <mode>`, and `06` leaves the radio's separate DATA flag (`1A 06`) alone — so
    /// a Sub band last used for FT8 kept DATA on, and a voice uplink transmitted USB-D. The
    /// write now says DATA off (`1A 06 00 00`, Main's own off frame) while Sub is still
    /// selected, before Main is handed back. The frame order is the claim.
    #[test]
    fn a_satellite_uplink_mode_turns_the_sub_bands_data_mode_off() {
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435640000\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        // The scene: DATA left on by an earlier FT8 session.
        regs.lock().unwrap().data_mode = true;

        let n = regs.lock().unwrap().wire.len();
        assert_eq!(roundtrip(&mut c, &mut rd, "X USB 0\n"), "RPRT 0\n");
        let r = regs.lock().unwrap();
        let frames = hex_frames(&r.wire[n..]);
        let pos = |f: &str| frames.iter().position(|w| w == f);
        let sub = pos("FE FE A2 E0 07 D1 FD").expect("Sub selected");
        let mode = pos("FE FE A2 E0 06 01 FD").expect("USB written");
        let off = pos("FE FE A2 E0 1A 06 00 00 FD").expect("DATA off written");
        let main = pos("FE FE A2 E0 07 D0 FD").expect("Main handed back");
        assert!(
            sub < mode && mode < off && off < main,
            "DATA off rides the Sub selection, after the mode: {frames:?}"
        );
        assert!(!r.data_mode, "the uplink is plain USB, not USB-D");
        assert_eq!(r.sub_mode, 0x01, "USB on the Sub band");
        assert!(!r.sel_sub, "selection handed back to Main");
    }

    #[test]
    fn an_ab_split_sets_its_tx_vfos_mode_through_26_01() {
        // ⭐ THE V/U FM FIELD REPORT (IC-9700, 2026-08-16): the TX VFO was in
        // LSB on an FM bird. Two holes in series made that, and this is the
        // second — the A/B split, which is the shape a same-band pass and every
        // terrestrial pile-up ride, had NO mode verb at all. `set_split_mode`
        // answered "not implemented", so whatever an earlier inverting linear
        // pass left in the transmit VFO simply stayed there.
        //
        // ⚠️ NEEDS-BENCH: `26 01` is wired here against the fake radio and the
        // manual, not yet against the operator's rig.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);

        // The scene, exactly as the report describes it: the transmit VFO is
        // holding LSB from the pass before.
        assert_eq!(
            regs.lock().unwrap().unselected_mode,
            0x00,
            "scene: the TX VFO carries the previous pass's LSB"
        );

        // A same-band A/B split, then the uplink's mode.
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "X FM 0\n"), "RPRT 0\n");

        let r = regs.lock().unwrap();
        assert_eq!(
            r.unselected_mode, 0x05,
            "the TRANSMIT VFO is in FM — the register `06` cannot reach"
        );
        assert_eq!(
            r.main_mode, 0x01,
            "and the RECEIVE VFO is untouched: commanding the uplink's mode on \
             the dial would deafen the operator"
        );
        // The bytes, because this is a class-wide CAT change and the frame is
        // the claim: `26 01 <mode> <data>`, addressed like `25 01` beside it.
        let f = r
            .log
            .iter()
            .find(|(cmd, _)| *cmd == 0x26)
            .expect("a 26 frame was sent");
        assert_eq!(
            f.1,
            vec![0x01, 0x05, 0x00],
            "26 01, FM, DATA off — and no trailing filter byte, so the rig keeps \
             the filter the operator chose"
        );
        assert!(
            !r.sel_sub,
            "no VFO swap: `26 01` addresses the unselected VFO in place"
        );
    }

    #[test]
    fn an_ab_split_takes_a_rig_out_of_the_operators_satellite_mode_and_puts_it_back() {
        // ⚠️ NEEDS-BENCH (IC-9700, field report 2026-08-16).
        //
        // The operator works passes with SATELLITE on at the front panel. On
        // this family satellite mode is CROSS-BAND BY CONSTRUCTION — Main and
        // Sub cannot share a band — so a V/V or U/U pass cannot be expressed
        // that way at all and rides `0F` A/B split instead. Fired at a rig
        // still in satellite mode, `0F 01` asks for a transmit VFO that is not
        // where the rig would transmit.
        //
        // `engaged` covers only the satellite mode WE engaged; this is the
        // other half, and it is the one the operator's own habit produces.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);

        // The operator's front panel: SAT on, and nothing of ours put it there.
        regs.lock().unwrap().satmode = true;
        regs.lock().unwrap().log.clear();

        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert!(!r.satmode, "the rig is taken OUT of satellite mode");
            assert!(r.split, "…and the same-band A/B split is on");
            // ORDER IS THE CLAIM: satellite mode must be gone BEFORE `0F 01`,
            // or the split lands on a rig that is still cross-band.
            let off = r
                .log
                .iter()
                .position(|(cmd, d)| {
                    *cmd == 0x16 && d.first() == Some(&0x5A) && d.get(1) == Some(&0)
                })
                .expect("16 5A 00 was sent");
            let split = r
                .log
                .iter()
                .position(|(cmd, d)| *cmd == 0x0F && d.first() == Some(&0x01))
                .expect("0F 01 was sent");
            assert!(
                off < split,
                "satellite mode off BEFORE the split: {:?}",
                r.log
            );
        }

        // Handing the split back restores what we borrowed — and only what we
        // borrowed. The operator set it; they get it back.
        assert_eq!(roundtrip(&mut c, &mut rd, "S 0 VFOB\n"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert!(r.satmode, "satellite mode put back, as the operator had it");
            assert!(!r.split);
        }

        // ---- THE OTHER DIRECTION, or this proves nothing. A rig that was NOT
        // in satellite mode must never be pushed into one on release: we only
        // restore a state we actually changed.
        {
            let mut r = regs.lock().unwrap();
            r.satmode = false; // the ordinary terrestrial rig, SAT never touched
            r.log.clear();
        }
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "S 0 VFOB\n"), "RPRT 0\n");
        let r = regs.lock().unwrap();
        assert!(
            !r.satmode,
            "a rig we found in simplex is handed back in simplex"
        );
        assert!(
            !r.log
                .iter()
                .any(|(cmd, d)| *cmd == 0x16 && d.first() == Some(&0x5A) && d.get(1) == Some(&1)),
            "nothing may turn satellite mode ON that did not turn it off: {:?}",
            r.log
        );
    }

    #[test]
    fn a_rig_without_satellite_mode_refuses_a_sub_split_honestly() {
        // An IC-7300 has no Sub band: `16 5A` NAKs. The answer must be an
        // honest RPRT -1 — never a silent fall-back to same-band 0F split,
        // which would transmit the "uplink" into the downlink's own band.
        let (radio, _push) = FakeRadio::new(0x94);
        let regs = radio.regs();
        regs.lock().unwrap().no_satmode = true;
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0x94, 0, 1, Some(IcomModel::Ic7300)).unwrap();
        let (mut c, mut rd) = client(d.local_addr().port());

        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT -1\n");
        let r = regs.lock().unwrap();
        assert!(!r.satmode);
        assert!(!r.split, "no silent same-band split");
        assert!(!r.log.iter().any(|(cmd, _)| *cmd == 0x0F));
    }

    #[test]
    fn an_ab_split_while_satmode_is_engaged_releases_the_session_first() {
        // WSJT-X Split-Operation=Rig fires `S 1 VFOB` + `I <shifted dial>` —
        // and a digital over during a satellite pass is a designed-for
        // scenario. Routing that `I` on the satmode session would clobber the
        // uplink in the Sub band, and satmode TX always exits Sub, so the
        // over would leave on the DOWNLINK band. The A/B request must end the
        // session first: satellite mode released, THEN `0F 01`, and the split
        // TX dial rides `25 01` per the A/B contract.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435640000\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "I 145965000\n"), "RPRT 0\n");

        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "I 435641500\n"), "RPRT 0\n");
        let r = regs.lock().unwrap();
        assert!(!r.satmode, "the satmode session ended before the A/B split");
        assert!(r.split, "0F 01 engaged for the A/B split");
        let rel = r
            .log
            .iter()
            .position(|(cmd, d)| *cmd == 0x16 && d == &[0x5A, 0x00]);
        let ab = r
            .log
            .iter()
            .position(|(cmd, d)| *cmd == 0x0F && d == &[0x01]);
        assert!(
            rel.unwrap() < ab.unwrap(),
            "release precedes 0F — never 0F at a rig still in satellite mode"
        );
        assert_eq!(r.unselected_hz, 435_641_500, "the A/B TX dial rides 25 01");
        assert_eq!(r.sub_hz, 145_965_000, "the Sub band is NOT clobbered");
    }

    /// Every `0F` and `16 5A` the radio was sent, in order.
    fn split_frames(regs: &Mutex<Regs>) -> Vec<(u8, Vec<u8>)> {
        let r = regs.lock().unwrap();
        r.log
            .iter()
            .filter(|(cmd, d)| *cmd == 0x0F || (*cmd == 0x16 && d.first() == Some(&0x5A)))
            .cloned()
            .collect()
    }

    /// ⛔ THE A/B SPLIT GOES OFF, AND READS OFF, BEFORE SATELLITE MODE. Icom does not say whether a
    /// split outlives satellite mode (CI-V Reference Guide A7508-3EX-4, `0F` and `16 5A`); where it
    /// does, it was back when satellite mode ended, and the next key went out on the old uplink.
    #[test]
    fn an_ab_split_is_off_before_satellite_mode_comes_on() {
        for left_by_an_earlier_run in [false, true] {
            let (_d, port, regs) = daemon_with_regs();
            let (mut c, mut rd) = client(port);
            if left_by_an_earlier_run {
                regs.lock().unwrap().split = true;
            } else {
                assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
                assert_eq!(roundtrip(&mut c, &mut rd, "I 144490000\n"), "RPRT 0\n");
            }
            assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
            let sent = split_frames(&regs);
            let on = sent.iter().position(|f| *f == (0x16, vec![0x5A, 0x01]));
            let off = sent.iter().position(|f| *f == (0x0F, vec![0x00]));
            let (on, off) = (on.expect("satellite mode"), off.expect("split off"));
            assert_eq!(sent[off + 1], (0x0F, vec![]), "read back: {sent:02X?}");
            assert!(off + 1 < on, "{sent:02X?}");
            assert!(!sent[on..].iter().any(|(cmd, _)| *cmd == 0x0F));
            assert_eq!(roundtrip(&mut c, &mut rd, "S 0 Sub\n"), "RPRT 0\n");
            let r = regs.lock().unwrap();
            assert!(!r.satmode && !r.split, "simplex: {left_by_an_earlier_run}");
        }
    }

    /// …and where that is not confirmed satellite mode is refused, and not sent. `FA` to the read is a
    /// radio that has no such read: its "OK" to the split off is its word.
    #[test]
    fn satellite_mode_is_refused_while_the_split_may_stand() {
        for (fault, engages) in [
            (SplitFault::RefusesOff, false),
            (SplitFault::StaysOn, false),
            (SplitFault::ReadLost, false),
            (SplitFault::ReadRefused, true),
        ] {
            let (_d, port, regs) = daemon_with_regs();
            let (mut c, mut rd) = client(port);
            assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
            regs.lock().unwrap().split_fault = fault;
            let answer = roundtrip(&mut c, &mut rd, "S 1 Sub\n");
            assert_eq!(answer == "RPRT 0\n", engages, "{fault:?}: {answer}");
            assert_eq!(regs.lock().unwrap().satmode, engages, "{fault:?}");
            // The radio answers again: the next request goes through.
            regs.lock().unwrap().split_fault = SplitFault::None;
            assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
            let r = regs.lock().unwrap();
            assert!(r.satmode && !r.split, "{fault:?}");
        }
    }

    /// A split on whose answer was lost may be on the radio, and the daemon says so until it is off.
    #[test]
    fn a_split_on_that_was_not_answered_counts_as_one_that_may_stand() {
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        regs.lock().unwrap().split_fault = SplitFault::OnLost;
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT -5\n");
        assert!(regs.lock().unwrap().split, "scene: taken");
        regs.lock().unwrap().split_fault = SplitFault::ReadLost;
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT -1\n");
        assert!(!regs.lock().unwrap().satmode);
    }

    /// A new connection finds the radio in satellite mode. `S 0 Sub`, for a split that rode it, ends it;
    /// `S 0 VFOA` leaves alone what may be the operator's own.
    #[test]
    fn a_new_connection_ends_the_satellite_mode_of_the_one_before_when_told_it_was_one() {
        for (off, ends) in [("S 0 Sub\n", true), ("S 0 VFOA\n", false)] {
            let (_d, port, regs) = daemon_with_regs();
            let (mut c, mut rd) = client(port);
            regs.lock().unwrap().satmode = true;
            if ends {
                regs.lock().unwrap().nak_satmode_set = 1;
                assert_eq!(roundtrip(&mut c, &mut rd, off), "RPRT -1\n");
                assert!(!split_frames(&regs).contains(&(0x0F, vec![0x00])));
            }
            assert_eq!(roundtrip(&mut c, &mut rd, off), "RPRT 0\n");
            assert_eq!(regs.lock().unwrap().satmode, !ends, "{off}");
        }
    }

    /// With no split known of, a radio that does not say whether it is in one is worked as before.
    #[test]
    fn a_radio_that_cannot_say_its_split_still_gets_satellite_mode() {
        for fault in [SplitFault::ReadLost, SplitFault::ReadRefused] {
            let (_d, port, regs) = daemon_with_regs();
            let (mut c, mut rd) = client(port);
            regs.lock().unwrap().split_fault = fault;
            assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
            assert!(regs.lock().unwrap().satmode, "{fault:?}");
        }
    }

    #[test]
    fn an_ab_split_that_cannot_release_satmode_refuses_without_0f() {
        // If the rig will not leave satellite mode, the A/B split must be
        // refused whole — firing `0F 01` anyway would route TX out the Sub
        // band while the client believes it set up a same-band split.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        regs.lock().unwrap().nak_satmode_set = 1;
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT -1\n");
        let r = regs.lock().unwrap();
        assert!(r.satmode, "the rig really is still in satellite mode");
        assert!(
            !r.log.iter().any(|(cmd, d)| *cmd == 0x0F && !d.is_empty()),
            "no 0F write at a rig still in satellite mode"
        );
    }

    #[test]
    fn a_lost_verify_reply_never_strands_the_rig_in_satellite_mode() {
        // One lost CI-V reply on the engage verify used to leave the rig IN
        // satellite mode (on its stored satellite VFOs) while the session
        // believed nothing happened — the later teardown then fired `0F 00`,
        // stranding satmode behind a cleared split. An engage the verify
        // cannot confirm is backed out and the dial restored.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435640000\n"), "RPRT 0\n");
        // Prime the capability cache with a clean engage/release round-trip
        // so the dropped reply below hits the VERIFY read, not the probe.
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "S 0 Sub\n"), "RPRT 0\n");

        regs.lock().unwrap().drop_satmode_reads = 1;
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT -1\n");
        {
            let r = regs.lock().unwrap();
            assert!(!r.satmode, "the unconfirmed engage was backed out");
            assert_eq!(r.main_hz, 435_640_000, "the downlink dial survived");
        }
        // And nothing is poisoned: the next attempt engages cleanly.
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        let r = regs.lock().unwrap();
        assert!(r.satmode);
        assert_eq!(r.main_hz, 435_640_000);
    }

    #[test]
    fn a_failed_main_restore_is_reasserted_before_the_next_selected_verb() {
        // A refused `07 D0` used to strand the selection on Sub for good:
        // the next Doppler correction's `05` then wrote the DOWNLINK into
        // the Sub band — and satmode TX exits Sub, so the rig would have
        // transmitted on the downlink frequency. The stray selection is
        // remembered and Main re-asserted before every selection-dependent
        // verb.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435640000\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");

        regs.lock().unwrap().nak_main_select = 1;
        // The uplink write reports failure (its restore did not land)...
        assert_eq!(roundtrip(&mut c, &mut rd, "I 145965000\n"), "RPRT -1\n");
        assert!(
            regs.lock().unwrap().sel_sub,
            "the rig really is stuck on Sub"
        );
        // ...but the next dial poll and dial write re-assert Main first:
        // the poll serves the DOWNLINK, and the correction lands on Main.
        assert_eq!(roundtrip(&mut c, &mut rd, "f\n"), "435640000\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435641000\n"), "RPRT 0\n");
        let r = regs.lock().unwrap();
        assert!(!r.sel_sub, "Main re-asserted");
        assert_eq!(r.main_hz, 435_641_000, "the correction landed on Main");
        assert_eq!(r.sub_hz, 145_965_000, "…never in the Sub band");
    }

    #[test]
    fn ab_split_keeps_the_existing_bytes_exactly() {
        // Every non-Sub split is the shipped path, byte for byte: `0F 01` then
        // `25 01` — the 7300-family same-band pile-up split.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);

        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 VFOB\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "I 14235000\n"), "RPRT 0\n");
        let r = regs.lock().unwrap();
        assert!(r.split, "0F 01 (same-band split) as before");
        assert!(!r.satmode, "satellite mode is not involved");
        assert_eq!(r.unselected_hz, 14_235_000, "25 01 as before");
        assert_eq!(r.sub_hz, 435_000_000, "the Sub band untouched");
    }

    /// ⭐ THE ICOM HALF OF THE SSTV-ON-FM FIX (field report, FTDX10 + IC-9700, 2026-08-12).
    ///
    /// `FM` and `FM-D` differ by ONE bit on the wire — the `1A 06` DATA flag — and until this
    /// arm existed the daemon could only ever command the version with that bit turned OFF, so
    /// an SSTV image on an FM repeater was modulated from the MIC jack (no RF) or, once the
    /// engine fell through to the sideband arm, sent as USB-D on an FM channel.
    ///
    /// The second half of this test is the guard the audit asked for on a class-wide CAT
    /// change: every OTHER FM user of this daemon — APRS, repeater voice — must still get DATA
    /// explicitly off. Both directions are asserted, because a "DATA is on when it should be"
    /// test that never checks the off case would pass an arm that turned DATA on for all FM.
    #[test]
    fn fm_d_is_the_fm_mode_byte_plus_the_data_flag_and_plain_fm_still_turns_data_off() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let engine = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let backend = CivBackend::new(
            engine.handle(),
            0xA2,
            Arc::new(AtomicBool::new(false)),
            1,
            Some(IcomModel::Ic9700),
        );

        assert!(
            backend.set_mode("PKTFM", 0),
            "the daemon must accept the FM data submode"
        );
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.main_mode, 0x05, "CI-V mode byte 05 = FM (the emission)");
            assert!(
                r.data_mode,
                "…with the DATA flag ON, which is what routes the USB codec to the modulator"
            );
        }
        // The `m` read-back names FM-D: in FM the daemon asks the radio's own `26 00` for the
        // DATA byte (see `CivBackend::mode`).
        assert_eq!(
            backend.mode().0,
            "PKTFM",
            "FM with the radio's DATA flag on reads back as FM-D"
        );

        assert!(backend.set_mode("FM", 0), "plain FM still works");
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.main_mode, 0x05, "same emission…");
            assert!(
                !r.data_mode,
                "…but DATA OFF: an APRS beacon or a voice repeater over must keep taking its \
                 audio from the mic, exactly as before this change"
            );
        }
        assert_eq!(backend.mode().0, "FM");
    }

    /// "APRS uses DATA-FM" on the native Icoms with a 2 m FM-D (IC-9700, IC-705, IC-905): the
    /// engine commands `PKTFM`, and the daemon must leave the radio in FM with DATA on and say so.
    ///
    /// Each radio's own CI-V reference: operating mode `05` = FM, and `1A 06` "Data mode with
    /// filter width settings", first byte `01` = Data mode ON, second `01` = FIL1 (IC-9700
    /// A7508-3EX-4 PDF p. 19; IC-705 A7560-8EX-6 p. 23; IC-905 A7711-9EX-2 p. 24). The read-back
    /// is `26 00` "Selected or unselected VFO's operating mode and filter settings", `26 00
    /// <mode> <data> <filter>` (IC-9700 p. 24): `05 01` is FM-D, `05 00` plain FM. The DATA
    /// byte is asked only when the mode is FM, so every other mode's `m` poll keeps its one
    /// `04` frame.
    ///
    /// ⚠️ NEEDS-BENCH: an IC-9700, IC-705 and IC-905 beaconing and decoding APRS in FM-D.
    #[test]
    fn aprs_fm_d_is_written_and_read_back_on_each_native_2m_icom() {
        for (addr, model) in [
            (0xA2u8, IcomModel::Ic9700),
            (0xA4, IcomModel::Ic705),
            (0xAC, IcomModel::Ic905),
        ] {
            let (_e, b, regs) = backend_on(addr, Some(model));
            {
                let mut r = regs.lock().unwrap();
                (r.main_mode, r.data_mode) = (0x05, false); // in plain FM
            }
            let n = regs.lock().unwrap().log.len();
            assert!(b.set_mode("PKTFM", 0), "{model:?}: M PKTFM refused");
            let writes: Vec<String> = regs.lock().unwrap().log[n..]
                .iter()
                .filter(|(c, d)| {
                    *c == 0x06
                        || (*c == 0x26 && d.len() > 1)
                        || (*c == 0x1A && d.first() == Some(&0x06) && d.len() > 1)
                })
                .map(|(c, d)| {
                    std::iter::once(c)
                        .chain(d.iter())
                        .map(|b| format!("{b:02X}"))
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .collect();
            assert_eq!(
                writes,
                ["06 05", "1A 06 01 01"],
                "{model:?}: the FM-D bytes"
            );
            assert_eq!(b.mode().0, "PKTFM", "{model:?}: read back as FM-D");

            // The radio's own state, set at its front panel: FM-D reads as PKTFM, plain FM as FM.
            regs.lock().unwrap().data_mode = false;
            assert_eq!(b.mode().0, "FM", "{model:?}: plain FM reads back as FM");
            regs.lock().unwrap().data_mode = true;
            assert_eq!(b.mode().0, "PKTFM", "{model:?}: FM-D from the panel");

            // Outside FM the poll is the one `04` frame it always was.
            {
                let mut r = regs.lock().unwrap();
                (r.main_mode, r.data_mode) = (0x01, true);
            }
            let n = regs.lock().unwrap().log.len();
            assert_eq!(b.mode().0, "USB", "{model:?}: USB-D still reads as before");
            let reads: Vec<u8> = regs.lock().unwrap().log[n..]
                .iter()
                .map(|(c, _)| *c)
                .collect();
            assert_eq!(reads, [0x04], "{model:?}: no extra frame outside FM");
        }
    }

    /// The FM-D read-back takes the DATA byte only from a `26 00` reply that names FM. On the
    /// IC-9700 `26` reads the MAIN band ("(Only MAIN band)", A7508-3EX-4) while `04` reads the
    /// SELECTED one, so with Sub selected at the front panel in plain FM and Main in USB-D for
    /// FT8, `26 00` answers Main's DATA on: that byte says nothing about the FM VFO `04` read.
    /// CONTROL: Main selected in FM-D still reads back as `PKTFM`.
    #[test]
    fn fm_d_read_back_takes_the_data_byte_only_from_a_26_reply_naming_fm() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        {
            let mut r = regs.lock().unwrap();
            r.band_mode_main_only = true;
            (r.main_mode, r.data_mode) = (0x01, true); // Main in USB-D
            (r.sub_mode, r.sel_sub) = (0x05, true); // Sub in FM, selected at the panel
        }
        assert_eq!(b.mode().0, "FM", "Sub's plain FM is not FM-D");
        {
            let mut r = regs.lock().unwrap();
            (r.main_mode, r.sel_sub) = (0x05, false); // Main selected, in FM-D
        }
        assert_eq!(b.mode().0, "PKTFM", "control: Main's FM-D reads as FM-D");
    }

    /// A `26 00` that fails (the IC-9700 NAKs every `26` in satellite mode; a busy bus can drop
    /// one) must not flip the FM-D read-back: it keeps the last `26` answer, and with none since
    /// the radio was last read outside FM it reads plain FM. It never takes the state cache's
    /// DATA flag instead, which is learned from pushes and can be stale.
    #[test]
    fn a_failed_26_read_keeps_the_last_fm_d_answer_and_never_the_cache() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        {
            let mut r = regs.lock().unwrap();
            (r.main_mode, r.data_mode) = (0x05, true); // FM-D
        }
        assert_eq!(b.mode().0, "PKTFM", "control: FM-D confirmed by `26 00`");
        regs.lock().unwrap().nak_band_mode_reads = 1;
        assert_eq!(b.mode().0, "PKTFM", "a NAKed `26 00` keeps the last answer");
        {
            let mut r = regs.lock().unwrap();
            (r.main_mode, r.data_mode) = (0x01, false); // to USB…
        }
        assert_eq!(b.mode().0, "USB");
        // …and back to plain FM, with a stale DATA-on in the cache from a `1A 06` reply.
        regs.lock().unwrap().data_mode = true;
        let _ = b.read(commands::read_data_mode(0xA2), 0x1A, Some(0x06));
        {
            let mut r = regs.lock().unwrap();
            (r.main_mode, r.data_mode) = (0x05, false);
            r.nak_band_mode_reads = 1;
        }
        assert_eq!(
            b.mode().0,
            "FM",
            "no `26` answer since the radio left FM: plain FM, not the cache's DATA on"
        );
    }

    /// A stale DATA-on in the state cache (a `1A 06` reply from an earlier USB-D) must lose to
    /// the fresh `26 00` answer: the radio is in plain FM, so it reads back as FM.
    #[test]
    fn a_fresh_26_answer_beats_a_stale_data_flag_in_the_cache() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        regs.lock().unwrap().data_mode = true;
        let _ = b.read(commands::read_data_mode(0xA2), 0x1A, Some(0x06));
        {
            let mut r = regs.lock().unwrap();
            (r.main_mode, r.data_mode) = (0x05, false); // plain FM
        }
        assert_eq!(b.mode().0, "FM", "the radio's plain FM, not the cache");
    }

    #[test]
    fn a_concurrent_dial_poll_never_reads_the_uplink_mid_sequence() {
        // The daemon serves one shared backend to a thread per TCP connection —
        // a WSJT-X `f` poll landing between `07 D1` and `07 D0` would return
        // the UPLINK as the dial, which `sat_observe_operator_tune` reads as
        // "the operator tuned away" (a silent pass-killer). The band lock must
        // make the select-write-restore sequence atomic against every reader.
        let (radio, _push) = FakeRadio::new(0xA2);
        let engine = CivEngine::start(Box::new(radio), 0xA2, Some(IcomModel::Ic9700));
        let backend = Arc::new(CivBackend::new(
            engine.handle(),
            0xA2,
            Arc::new(AtomicBool::new(false)),
            1,
            Some(IcomModel::Ic9700),
        ));
        assert!(backend.set_freq(435_640_000));
        assert_eq!(backend.set_split(true, "Sub"), Some(true));

        let stop = Arc::new(AtomicBool::new(false));
        let poller = {
            let b = backend.clone();
            let stop = stop.clone();
            std::thread::spawn(move || {
                let mut seen_uplink = false;
                while !stop.load(Ordering::Relaxed) {
                    let hz = b.freq_hz();
                    if hz == 145_965_000 {
                        seen_uplink = true;
                    }
                }
                seen_uplink
            })
        };
        for _ in 0..10 {
            assert_eq!(backend.set_split_freq(145_965_000), Some(true));
        }
        stop.store(true, Ordering::Relaxed);
        let seen_uplink = poller.join().unwrap();
        assert!(!seen_uplink, "a dial poll must never serve the uplink");
        assert_eq!(backend.freq_hz(), 435_640_000);
    }

    /// THE THREE CONTROLS REACH THE RADIO AND COME BACK — monitor, attenuator, preamp, on
    /// the IC-7610 because it is the rig whose pads and preamps have labels that are NOT
    /// their wire bytes. Driven through the `RigBackend` surface the rigctld verbs land on,
    /// with the fake radio's registers as the witness: what the operator asked for, what the
    /// bus carried, and what the read gives back are three different questions here.
    ///
    /// ⚠️ THE ATTENUATOR IS NOT A FRACTION AND THE PREAMP IS NOT A DECIBEL COUNT. Both would
    /// have "worked" through the generic 0..1 percent path — `L ATT 12` would have arrived as
    /// full scale, `L PREAMP 12` as preamp twelve — and both would have moved the operator's
    /// front end by an amount nobody asked for, which is worse than an unimplemented control.
    #[test]
    fn monitor_attenuator_and_preamp_reach_the_wire_and_read_back() {
        let (radio, _push) = FakeRadio::new(0x98);
        let regs = radio.regs();
        let engine = CivEngine::start(Box::new(radio), 0x98, Some(IcomModel::Ic7610));
        let backend = CivBackend::new(
            engine.handle(),
            0x98,
            Arc::new(AtomicBool::new(false)),
            1,
            Some(IcomModel::Ic7610),
        );

        // MONITOR on/off. This half was ALREADY reachable — `func_sub` has held `MON` =>
        // 0x45 all along — and asserted here because nothing in the tree ever asked for it,
        // which is indistinguishable from it not working.
        assert_eq!(backend.set_func("MON", true), Some(true));
        assert_eq!(backend.func("MON"), Some(true));
        assert_eq!(backend.set_func("MON", false), Some(true));
        assert_eq!(backend.func("MON"), Some(false));

        // MONITOR GAIN — a 0..1 fraction on the level family, like AF/RF/SQL.
        // ⚠️ THREE DISAGREEING VALUES: one setting proves nothing about which register the
        // payload reached, because every level in this family takes the same shape.
        for (frac, raw) in [("0.25", 63u16), ("0.50", 127), ("1.00", 255)] {
            assert_eq!(backend.set_level("MONITOR_GAIN", frac), Some(true));
            let sent = regs
                .lock()
                .unwrap()
                .log
                .iter()
                .rev()
                .find(|(c, d)| *c == 0x14 && d.first() == Some(&0x15))
                .map(|(_, d)| {
                    commands::parse_dsp_level_raw(
                        &crate::civ::frame::Frame {
                            to: 0xE0,
                            from: 0x98,
                            cmd: 0x14,
                            data: d.clone(),
                        },
                        0x15,
                    )
                })
                .expect("a 14 15 frame on the bus");
            assert_eq!(sent, Some(raw), "MONITOR_GAIN {frac}");
        }

        // ATTENUATOR — the operator's dB in, BCD dB on the bus, the same dB back out, for
        // every one of the IC-7610's fifteen pads (A7380-7EX-4 p. 3) and then OFF. 3, 6 and 9
        // encode identically under BCD and raw hex; every pad from 12 up does not. Each goes
        // out as ONE band-directed frame naming Main, as the three pads offered before did.
        for (db, wire) in [
            (3u8, 0x03u8),
            (6, 0x06),
            (9, 0x09),
            (12, 0x12),
            (15, 0x15),
            (18, 0x18),
            (21, 0x21),
            (24, 0x24),
            (27, 0x27),
            (30, 0x30),
            (33, 0x33),
            (36, 0x36),
            (39, 0x39),
            (42, 0x42),
            (45, 0x45),
            (0, 0x00),
        ] {
            let n = regs.lock().unwrap().wire.len();
            assert_eq!(
                backend.set_level("ATT", &db.to_string()),
                Some(true),
                "set ATT {db}"
            );
            assert_eq!(regs.lock().unwrap().att_raw, wire, "ATT {db} dB on the bus");
            assert_eq!(
                hex_frames(&regs.lock().unwrap().wire[n..]),
                [format!("FE FE 98 E0 29 00 11 {wire:02X} FD")],
                "ATT {db}: the frame on the wire"
            );
            assert_eq!(
                backend.level("ATT").as_deref(),
                Some(db.to_string().as_str()),
                "read ATT {db} back"
            );
        }
        // A pad this rig does not have is REFUSED, not rounded to a neighbour: 10 dB is the
        // IC-9700's pad, 4 falls between two of the 7610's, and 48 is one 3 dB step past its
        // last. Substituting a neighbour would attenuate by an amount the operator did not
        // choose.
        for db in ["10", "4", "48"] {
            let n = regs.lock().unwrap().wire.len();
            assert_eq!(
                backend.set_level("ATT", db),
                Some(false),
                "{db} dB is not a 7610 pad"
            );
            assert_eq!(
                regs.lock().unwrap().wire.len(),
                n,
                "a refused pad ({db} dB) never reaches the bus"
            );
        }
        assert_eq!(regs.lock().unwrap().att_raw, 0x00);
        // …and the ladder `\dump_state` declares for this rig is that same one.
        assert_eq!(
            backend.attenuator_steps_db(),
            vec![3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45]
        );

        // PREAMP — the LABEL goes in, the POSITION goes on the bus, the LABEL comes back.
        for (db, idx) in [(12u8, 1u8), (20, 2), (0, 0)] {
            assert_eq!(
                backend.set_level("PREAMP", &db.to_string()),
                Some(true),
                "set PREAMP {db}"
            );
            assert_eq!(
                regs.lock()
                    .unwrap()
                    .funcs
                    .get(&commands::FUNC_PREAMP)
                    .copied(),
                Some(idx),
                "PREAMP {db} dB selects position {idx}"
            );
            assert_eq!(
                backend.level("PREAMP").as_deref(),
                Some(db.to_string().as_str()),
                "read PREAMP {db} back"
            );
        }
        // ⭐ AND THE POSITION IS NEVER THE DECIBELS. Stated as its own assertion because an
        // implementation that sent the dB straight through passes every "12 goes in, 12
        // comes out" round trip while asking the radio for a preamp it does not have.
        assert_ne!(
            regs.lock()
                .unwrap()
                .funcs
                .get(&commands::FUNC_PREAMP)
                .copied(),
            Some(12),
            "the bus carries the preamp's position, never its label"
        );
        assert_eq!(
            backend.set_level("PREAMP", "10"),
            Some(false),
            "not a 7610 preamp"
        );
    }

    /// ⭐ THIS DAEMON DOES NOT KNOW WHAT ITS RADIO RECEIVES, AND ITS `\dump_state` SAYS SO: an empty
    /// RX list, which Nexus's own reader takes as unknown, for every model and for an unnamed one.
    /// It used to carry the CAT broker's wide row for WSJT-X, 135.7 kHz to 1.3 GHz, which the
    /// reader took as the radio's range. The pads and preamps further down the same reply are
    /// still each model's own, and the whole reply for a radio with none is pinned line by line:
    /// every line but the RX row is the one it always was.
    #[test]
    fn the_dump_state_declares_no_receive_range_and_each_models_own_pads() {
        use crate::rigctld_server::{handle_command, Handled};
        use IcomModel::*;
        let dump = |b: &CivBackend| match handle_command("\\dump_state", b) {
            Handled::Reply(r) => r,
            Handled::Close => panic!("\\dump_state closed the connection"),
        };
        let models = [
            Some(Ic7300),
            Some(Ic7610),
            Some(Ic9700),
            Some(Ic705),
            Some(Ic905),
            Some(Ic7760),
            Some(Ic7300Mk2),
            None,
        ];
        for model in models {
            let (_e, b, _regs) = backend_on(model.map_or(0x94, IcomModel::default_civ_addr), model);
            let ds = dump(&b);
            assert_eq!(
                (
                    crate::rig::parse_dump_state_rx_ranges(&ds),
                    crate::rig::parse_dump_state_db_lists(&ds)
                        .map(|s| (s.preamp_db, s.attenuator_db)),
                ),
                (None, Some((b.preamp_steps_db(), b.attenuator_steps_db()))),
                "{model:?}"
            );
        }
        let (_e, b, _regs) = backend_on(0xAC, Some(Ic905));
        assert_eq!(
            dump(&b),
            concat!(
                "0\n",
                "2\n",
                "1\n",
                "0 0 0 0 0 0 0\n",
                "135700 1300000000 0xffffffff 5000 100000 0x3 0x0\n",
                "0 0 0 0 0 0 0\n",
                "0xffffffff 1\n",
                "0 0\n",
                "0xffffffff 2700\n",
                "0xffffffff 500\n",
                "0 0\n",
                "0\n",
                "0\n",
                "0\n",
                "0\n",
                "0\n",
                "0\n",
                "0x0\n",
                "0x0\n",
                "0x0\n",
                "0x0\n",
                "0x0\n",
                "0x0\n",
            )
        );
    }

    /// ⭐ A DIAL THE RADIO DID NOT ANSWER IS NOT A DIAL IT REFUSED. Three dial writes to an IC-7300,
    /// through the encoder the daemon serves: one it takes, one it answers NG (`FA`: 145 MHz, which
    /// this fixture's IC-7300 does not tune) and one it says nothing to. The NG is `RPRT -1`, a
    /// refusal, as it always was. The silence is Hamlib's `RPRT -5` (ETIMEOUT), which Nexus's own
    /// client reads as the link, not the radio ([`crate::rig::rprt_is_link_fault`]); it was
    /// `RPRT -1` as well, so a radio that went quiet mid-QSY was counted as refusing the dial.
    #[test]
    fn a_dial_the_radio_does_not_answer_is_rprt_minus_5_and_an_ng_stays_rprt_minus_1() {
        use crate::rigctld_server::{handle_command, Handled};
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        regs.lock().unwrap().covers_hz = vec![(30_000, 74_800_000)];
        let reply = |line: &str| match handle_command(line, &*b) {
            Handled::Reply(r) => r,
            Handled::Close => panic!("{line} closed the connection"),
        };
        let taken = reply("F 7074000.000000");
        let refused = reply("F 145000000.000000");
        regs.lock().unwrap().drop_dial_writes = 1;
        let unanswered = reply("F 28400000.000000");
        assert_eq!(
            (
                taken.as_str(),
                refused.as_str(),
                unanswered.as_str(),
                regs.lock().unwrap().main_hz
            ),
            ("RPRT 0\n", "RPRT -1\n", "RPRT -5\n", 7_074_000)
        );
    }

    /// ⭐ A KEY THE RADIO DID NOT ANSWER IS NOT A KEY IT REFUSED. The PTT frame went out; with no
    /// ack before the deadline the radio may be keyed, so `T 1` is answered Hamlib's `RPRT -5`,
    /// which Nexus's own client reads as no answer in time. It was `RPRT -1`, a refusal, which the
    /// radio loop took for a key that keyed nothing. The NG stays `RPRT -1`. The frame is the same
    /// `1C 00 01` both times.
    #[test]
    fn a_key_the_radio_does_not_answer_is_rprt_minus_5_and_an_ng_stays_rprt_minus_1() {
        use crate::rigctld_server::{handle_command, Handled};
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        let reply = |line: &str| match handle_command(line, &*b) {
            Handled::Reply(r) => r,
            Handled::Close => panic!("{line} closed the connection"),
        };
        // This fixture answers PTT NG unless told to say nothing.
        let refused = reply("T 1");
        regs.lock().unwrap().drop_ptt_writes = 1;
        let unanswered = reply("T 1");
        assert_eq!(
            (refused.as_str(), unanswered.as_str()),
            ("RPRT -1\n", "RPRT -5\n")
        );
        let keys = regs
            .lock()
            .unwrap()
            .acted
            .iter()
            .filter(|(_, cmd, data)| *cmd == 0x1C && data.as_slice() == [0x00, 0x01])
            .count();
        assert_eq!(keys, 2, "the key frame went out both times, unchanged");
    }

    /// ⭐ A MODE THE RADIO DID NOT ANSWER IS NOT A MODE IT REFUSED. Three mode writes through the
    /// encoder the daemon serves, on an IC-7300 (the `06` and `1A 06` pair) and an IC-7610 (one
    /// `26 00` frame by name): PKTUSB, which it takes; CW, answered NG (`FA`) on every frame; CW
    /// again, met with silence on every frame. The NG is `RPRT -1`, a refusal, as it always was;
    /// the silence is Hamlib's `RPRT -5`, as an unanswered dial is, and the radio stays in USB-D
    /// both times. The silence was `RPRT -1` as well, so the radio loop told the operator the rig
    /// rejected the mode, and at its give-up sent a fallback mode to a radio that was not answering.
    #[test]
    fn a_mode_the_radio_does_not_answer_is_rprt_minus_5_and_an_ng_stays_rprt_minus_1() {
        use crate::rigctld_server::{handle_command, Handled};
        let answers = |addr: u8, model: IcomModel| {
            let (_e, b, regs) = backend_on(addr, Some(model));
            let reply = |line: &str| match handle_command(line, &*b) {
                Handled::Reply(r) => r,
                Handled::Close => panic!("{line} closed the connection"),
            };
            let taken = reply("M PKTUSB 0");
            regs.lock().unwrap().nak_mode_writes = u32::MAX;
            let refused = reply("M CW 0");
            regs.lock().unwrap().nak_mode_writes = 0;
            regs.lock().unwrap().drop_mode_writes = u32::MAX;
            let unanswered = reply("M CW 0");
            let r = regs.lock().unwrap();
            (taken, refused, unanswered, r.main_mode, r.data_mode)
        };
        let want = (
            "RPRT 0\n".to_string(),
            "RPRT -1\n".to_string(),
            "RPRT -5\n".to_string(),
            0x01,
            true,
        );
        assert_eq!(
            [
                answers(0x94, IcomModel::Ic7300),
                answers(0x98, IcomModel::Ic7610)
            ],
            [want.clone(), want]
        );
    }

    /// The DATA flag's own answer, after the mode frame took (IC-7300, the `06` and `1A 06` pair).
    /// Turning DATA off for a plain mode is tolerated whatever the radio says to it, NG or
    /// nothing, as it always was: some radios NG a redundant off. Turning it on is required, so
    /// for PKTUSB its NG is a refusal, as it always was, and its silence is silence.
    #[test]
    fn the_data_flags_answer_decides_a_data_mode_and_never_a_plain_one() {
        use crate::rigctld_server::{handle_command, Handled};
        let answer = |line: &str, knob: fn(&mut Regs)| {
            let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
            knob(&mut regs.lock().unwrap());
            match handle_command(line, &*b) {
                Handled::Reply(r) => r,
                Handled::Close => panic!("{line} closed the connection"),
            }
        };
        let ng: fn(&mut Regs) = |r| r.nak_data_writes = 1;
        let quiet: fn(&mut Regs) = |r| r.drop_data_writes = 1;
        assert_eq!(
            [
                answer("M USB 0", ng),
                answer("M USB 0", quiet),
                answer("M PKTUSB 0", ng),
                answer("M PKTUSB 0", quiet),
            ],
            ["RPRT 0\n", "RPRT 0\n", "RPRT -1\n", "RPRT -5\n"]
        );
    }

    /// ⭐ A SPLIT THE RADIO DID NOT ANSWER IS NOT A SPLIT IT REFUSED. The A/B split's three writes
    /// through the encoder the daemon serves, on an IC-7300: split on (`0F 01`), its TX dial
    /// (`25 01`) and its TX mode (`26 01`), each taken, then answered NG (`FA`), then met with
    /// silence. The NG is `RPRT -1`, a refusal, as it always was; the silence is `RPRT -5`, as an
    /// unanswered dial is. It was `RPRT -1`.
    #[test]
    fn a_split_the_radio_does_not_answer_is_rprt_minus_5_and_an_ng_stays_rprt_minus_1() {
        use crate::rigctld_server::{handle_command, Handled};
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        let answers = || {
            ["S 1 VFOB", "I 14076000", "X USB 0"].map(|line| match handle_command(line, &*b) {
                Handled::Reply(r) => r,
                Handled::Close => panic!("{line} closed the connection"),
            })
        };
        let taken = answers();
        regs.lock().unwrap().nak_split_writes = u32::MAX;
        let refused = answers();
        {
            let mut r = regs.lock().unwrap();
            r.nak_split_writes = 0;
            r.drop_split_writes = u32::MAX;
        }
        let unanswered = answers();
        assert_eq!(
            [taken, refused, unanswered],
            ["RPRT 0\n", "RPRT -1\n", "RPRT -5\n"].map(|a| [a; 3].map(String::from))
        );
    }

    /// A RIG WITH NO STEP LIST OFFERS NEITHER CONTROL, rather than a guessed one. The IC-905
    /// has no Hamlib backend to read pads off (NEEDS-BENCH), and `None` is what a build that
    /// does not know the model carries. Both must answer "unimplemented" — `None`, which the
    /// rigctld layer turns into `RPRT -11` and the poll latches as unsupported, so the
    /// control disappears instead of moving the wrong thing.
    #[test]
    fn an_unknown_model_offers_no_attenuator_or_preamp_at_all() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let engine = CivEngine::start(Box::new(radio), 0xA2, None);
        let backend = CivBackend::new(
            engine.handle(),
            0xA2,
            Arc::new(AtomicBool::new(false)),
            1,
            None,
        );

        assert_eq!(backend.set_level("ATT", "12"), None);
        assert_eq!(backend.level("ATT"), None);
        assert_eq!(backend.set_level("PREAMP", "12"), None);
        assert_eq!(backend.level("PREAMP"), None);
        // Nothing was put on the bus for either.
        let r = regs.lock().unwrap();
        assert!(
            !r.log
                .iter()
                .any(|(c, d)| *c == 0x11
                    || (*c == 0x16 && d.first() == Some(&commands::FUNC_PREAMP))),
            "an unknown model must not command a register it cannot interpret"
        );
        // ⭐ THE POSITIVE CONTROL: the monitor is model-INDEPENDENT (a bare on/off on a
        // register every rig in the family shares), so it must still work here. Without it
        // this test would pass just as well against a backend that had gone entirely deaf.
        drop(r);
        assert_eq!(backend.set_func("MON", true), Some(true));
        assert_eq!(backend.func("MON"), Some(true));
        assert_eq!(backend.set_level("MONITOR_GAIN", "0.50"), Some(true));
    }

    /// Nexus's own daemon lists no level in its dump, though it sets the power: so it never says of the
    /// power that there is no such setting, on a radio that refuses it or does not answer either.
    /// "Not available" would be read as a radio without one, and tuned at an unknown power.
    #[test]
    fn the_power_is_never_said_to_be_missing() {
        for (addr, what) in [(0x94, "answers"), (0x95, "another address: silent")] {
            let (radio, _push) = FakeRadio::new(0x94);
            let engine = CivEngine::start(Box::new(radio), addr, None);
            let sub = Arc::new(AtomicBool::new(false));
            let backend = CivBackend::new(engine.handle(), addr, sub, 1, None);
            let word = backend.try_set_level("RFPOWER", "0.100");
            assert_eq!(word.map(|w| w.is_ok()), Some(addr == 0x94), "{what}");
        }
    }

    // ===== THE 17 VERBS THAT NAME A RECEIVER (the dual-receiver programme's CAT step) =====
    //
    // The vendor ground truth these pin — the citations are in the module header:
    // - IC-7610: Icom's command `29` names Main or Sub "regardless of active/inactive" band
    //   (CI-V Reference Guide A7380-7EX-4, p. 9 and p. 15; per-command marks pp. 3–4, 8).
    // - IC-9700: NO command `29` (A7508-3EX-4's table ends at `28`), so the selection is
    //   HELD under the band lock — the `set_split_freq` pattern.
    // - Every radio the capability table does not offer a Sub: byte-identical to before.

    /// A backend driven directly (no TCP) over a fake radio at `addr`, and that radio's
    /// register file. The engine rides along because dropping it stops the serial thread.
    fn backend_on(
        addr: u8,
        model: Option<IcomModel>,
    ) -> (CivEngine, Arc<CivBackend>, Arc<Mutex<Regs>>) {
        backend_with_data_mode(addr, model, 1)
    }

    /// [`backend_on`], with the operator's DATA mode choice (`icom_data_mode`) set to
    /// `data_mode` instead of D1. A held-selection radio (the IC-9700) is past the connect's own
    /// hand-back to Main ([`CivBackend::new`]), as a running daemon is after its first poll; a
    /// test of that hand-back starts from [`fresh_backend_on`].
    fn backend_with_data_mode(
        addr: u8,
        model: Option<IcomModel>,
        data_mode: u8,
    ) -> (CivEngine, Arc<CivBackend>, Arc<Mutex<Regs>>) {
        let (e, b, regs) = fresh_backend_with_data_mode(addr, model, data_mode);
        if b.selection_stranded() {
            assert!(b.ensure_main(&mut b.band()), "the connect's hand-back");
            regs.lock().unwrap().log.clear();
            regs.lock().unwrap().wire.clear();
        }
        (e, b, regs)
    }

    /// [`backend_on`] as the daemon builds it, before any verb.
    fn fresh_backend_on(
        addr: u8,
        model: Option<IcomModel>,
    ) -> (CivEngine, Arc<CivBackend>, Arc<Mutex<Regs>>) {
        fresh_backend_with_data_mode(addr, model, 1)
    }

    fn fresh_backend_with_data_mode(
        addr: u8,
        model: Option<IcomModel>,
        data_mode: u8,
    ) -> (CivEngine, Arc<CivBackend>, Arc<Mutex<Regs>>) {
        let (radio, _push) = FakeRadio::new(addr);
        let regs = radio.regs();
        let engine = CivEngine::start(Box::new(radio), addr, model);
        let b = Arc::new(CivBackend::new(
            engine.handle(),
            addr,
            Arc::new(AtomicBool::new(false)),
            data_mode,
            model,
        ));
        await_housekeeping(&regs);
        (engine, b, regs)
    }

    /// The engine's own first frame is scope-off housekeeping (`27 11 00`), sent
    /// asynchronously on its first loop pass. Wait it out, so a test that snapshots the
    /// log to see what ONE verb sent never counts the engine's frame as the verb's.
    fn await_housekeeping(regs: &Arc<Mutex<Regs>>) {
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while regs.lock().unwrap().log.is_empty() {
            assert!(
                std::time::Instant::now() < deadline,
                "engine housekeeping never ran"
            );
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// Plant DISAGREEING values in the two bands' receive registers — every one different
    /// between Main and Sub — so a reading taken from the wrong receiver shows up by its
    /// number, not by luck.
    ///
    /// | | Main | Sub |
    /// |---|---|---|
    /// | AF / RF / SQL / NR / NB level (`14 01/02/03/06/12`) | 200 / 180 / 20 / 150 / 90 | 50 / 30 / 240 / 10 / 220 |
    /// | AGC (`16 12`) | FAST (01) | SLOW (03) |
    /// | preamp position (`16 02`) | 1 | 2 |
    /// | NB / NR / ANF / MN on (`16 22/40/41/48`) | on / off / on / off | off / on / off / on |
    /// | attenuator (`11`) | 12 dB | 18 dB |
    /// | S-meter (`15 02`) | raw 120 (S9) | raw 60 |
    fn plant_two_receivers(regs: &Arc<Mutex<Regs>>) {
        let mut r = regs.lock().unwrap();
        for (sub, main, other) in [
            (0x01u8, 200u16, 50u16),
            (0x02, 180, 30),
            (0x03, 20, 240),
            (0x06, 150, 10),
            (0x12, 90, 220),
        ] {
            r.levels.insert(sub, main);
            r.sub_levels.insert(sub, other);
        }
        for (sub, main, other) in [
            (0x12u8, 0x01u8, 0x03u8),
            (commands::FUNC_PREAMP, 1, 2),
            (0x22, 1, 0),
            (0x40, 0, 1),
            (0x41, 1, 0),
            (0x48, 0, 1),
        ] {
            r.funcs.insert(sub, main);
            r.sub_funcs.insert(sub, other);
        }
        r.att_raw = 0x12;
        r.sub_att_raw = 0x18;
        assert_ne!(
            r.smeter_raw, r.sub_smeter_raw,
            "the fixture's S-meters disagree"
        );
    }

    /// Where did the LAST `cmd` (whose first data byte is `first`, when given) act — `true`
    /// = on the Sub band. Panics if it never reached the radio at all, which is its own
    /// failure and must not read as "on Main".
    fn last_acted_on_sub(regs: &Arc<Mutex<Regs>>, cmd: u8, first: Option<u8>) -> bool {
        regs.lock()
            .unwrap()
            .acted
            .iter()
            .rev()
            .find(|(_, c, d)| *c == cmd && first.is_none_or(|f| d.first() == Some(&f)))
            .map(|(on_sub, _, _)| *on_sub)
            .unwrap_or_else(|| panic!("{cmd:02x} {first:02x?} never reached the radio"))
    }

    /// Put the IC-9700 fake into a satellite pass and STRAND its selection on Sub the way
    /// the field saw it: an uplink write whose Main restore the rig refused.
    fn strand_on_sub(b: &CivBackend, regs: &Arc<Mutex<Regs>>) {
        regs.lock().unwrap().nak_main_select = 1;
        assert_eq!(
            b.set_split_freq(145_965_000),
            Some(false),
            "scene: the Main restore after the uplink write is refused"
        );
        assert!(
            regs.lock().unwrap().sel_sub,
            "scene: the selection really is stranded on Sub"
        );
    }

    /// ⭐ IC-7610 — THE RECEIVE VERBS NAME MAIN, whatever the front panel has selected.
    ///
    /// The operator has touched the SUB band. Before this step every one of these went out
    /// unqualified, so the radio applied it to the SELECTED band — Sub — and the single-
    /// receiver cockpit showed the Sub's S-meter, AF, NB… as "the radio's". Command `29`
    /// names Main without touching the selection ("Regardless of active/inactive the Main
    /// or Sub band, you can directly specify the Main or Sub band", A7380-7EX-4 p. 9), so
    /// The SSB transmit bandwidth on Nexus's own token: `16 58` written and read back as the step
    /// number, a step past NAR refused (never clamped), and nothing asked of a radio whose model
    /// the daemon does not know.
    #[test]
    fn the_ssb_transmit_bandwidth_is_16_58_by_step_number() {
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        assert_eq!(
            b.set_level(crate::txextras::ICOM_TBW_TOKEN, "2"),
            Some(true)
        );
        assert_eq!(
            regs.lock().unwrap().funcs.get(&0x58),
            Some(&0x02),
            "16 58 02 = NAR"
        );
        assert_eq!(
            b.level(crate::txextras::ICOM_TBW_TOKEN).as_deref(),
            Some("2")
        );
        assert_eq!(
            b.set_level(crate::txextras::ICOM_TBW_TOKEN, "3"),
            Some(false)
        );
        assert_eq!(
            b.set_level(crate::txextras::ICOM_TBW_TOKEN, "wide"),
            Some(false)
        );
        assert_eq!(
            regs.lock().unwrap().funcs.get(&0x58),
            Some(&0x02),
            "a refusal sends nothing"
        );

        let (_e, b, _regs) = backend_on(0x94, None);
        assert_eq!(b.level(crate::txextras::ICOM_TBW_TOKEN), None);
        assert_eq!(b.set_level(crate::txextras::ICOM_TBW_TOKEN, "1"), None);
    }

    /// the panel never flickers and the operator's choice of band is left exactly as it was.
    #[test]
    fn an_ic7610_names_main_while_the_panel_has_the_sub_band_selected() {
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        plant_two_receivers(&regs);
        regs.lock().unwrap().sel_sub = true; // the operator selected the Sub band

        // READS — Main's number every time; the Sub's is the other column.
        for (name, main, sub) in [
            ("STRENGTH", "0", "-27"),
            ("AF", "0.78", "0.20"),
            ("RF", "0.71", "0.12"),
            ("SQL", "0.08", "0.94"),
            ("NR", "0.59", "0.04"),
            ("NB", "0.35", "0.86"),
            ("AGC", "2", "3"),
            ("ATT", "12", "18"),
            ("PREAMP", "12", "20"),
        ] {
            assert_eq!(
                b.level(name).as_deref(),
                Some(main),
                "l {name}: Main's reading (the Sub's would be {sub})"
            );
        }
        for (token, main) in [("NB", true), ("NR", false), ("ANF", true), ("MN", false)] {
            assert_eq!(b.func(token), Some(main), "u {token}: Main's state");
        }

        // WRITES — into Main's register, with the Sub's left at its planted value.
        for (name, value, sub, raw) in [
            ("AF", "0.50", 0x01u8, 127u16),
            ("RF", "0.25", 0x02, 63),
            ("SQL", "0.75", 0x03, 191),
            ("NR", "1.00", 0x06, 255),
            ("NB", "0.00", 0x12, 0),
            ("NOTCHF_RAW", "0.50", 0x0D, 128),
        ] {
            assert_eq!(b.set_level(name, value), Some(true), "L {name}");
            let r = regs.lock().unwrap();
            assert_eq!(r.levels.get(&sub), Some(&raw), "L {name} landed on Main");
            assert_ne!(
                r.sub_levels.get(&sub),
                Some(&raw),
                "L {name} left the Sub alone"
            );
        }
        assert_eq!(b.set_level("AGC", "3"), Some(true)); // SLOW
        assert_eq!(b.set_level("ATT", "6"), Some(true));
        assert_eq!(b.set_level("PREAMP", "20"), Some(true)); // position 2
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.funcs.get(&0x12), Some(&0x03), "AGC on Main");
            assert_eq!(
                r.sub_funcs.get(&0x12),
                Some(&0x03),
                "Sub's AGC was already SLOW"
            );
            assert_eq!(r.att_raw, 0x06, "ATT on Main");
            assert_eq!(r.sub_att_raw, 0x18, "the Sub's pad untouched");
            assert_eq!(
                r.funcs.get(&commands::FUNC_PREAMP),
                Some(&2),
                "preamp on Main"
            );
        }
        for (token, on, sub) in [
            ("NB", false, 0x22u8),
            ("NR", true, 0x40),
            ("ANF", false, 0x41),
            ("MN", true, 0x48),
        ] {
            assert_eq!(b.set_func(token, on), Some(true), "U {token}");
            assert!(
                !last_acted_on_sub(&regs, 0x16, Some(sub)),
                "U {token} landed on Main"
            );
            assert_eq!(regs.lock().unwrap().funcs.get(&sub), Some(&u8::from(on)));
        }
        // The CTCSS tone is per band on this radio too (`1B 00` and `16 42` both carry the
        // mark, A7380-7EX-4 pp. 4, 8) — and on the radio's Main band by default.
        assert_eq!(b.set_ctcss(885), Some(true));
        assert!(
            !last_acted_on_sub(&regs, 0x1B, Some(0x00)),
            "the tone frequency on Main"
        );
        assert!(
            !last_acted_on_sub(&regs, 0x16, Some(0x42)),
            "the tone switch on Main"
        );

        // ⭐ AND THE SELECTION NEVER MOVED: not one select on the wire, Sub still selected.
        let r = regs.lock().unwrap();
        assert!(
            r.sel_sub,
            "the operator's Sub selection is exactly where they left it"
        );
        assert!(
            !r.log.iter().any(|(c, _)| *c == 0x07),
            "a band-directed command needs no select at all: {:02x?}",
            r.log
        );
        let on_sub: Vec<_> = r
            .acted
            .iter()
            .filter(|(s, c, _)| *s && matches!(c, 0x11 | 0x14 | 0x15 | 0x16 | 0x1B))
            .collect();
        assert!(
            on_sub.is_empty(),
            "every receive command acted on Main: {on_sub:02x?}"
        );
    }

    /// ⭐ IC-7610 — THE DIAL AND THE MODE ARE MAIN'S, READ BY NAME, whatever the panel selects.
    ///
    /// The receive verbs above name Main with command `29`; the dial and the mode could not,
    /// because `03`/`04` carry no band-directed mark (A7380-7EX-4 p. 9). So with the operator on
    /// the Sub band, "the radio's" frequency and mode were the SUB's — and a turn of the Sub's
    /// dial read as a QSY of Main. `25 00` / `26 00` name Main in their own first byte ("00:
    /// MAIN 01: SUB", p. 13): the reading no longer depends on the selection, and nothing is
    /// selected to take it. The writes follow in the next test.
    #[test]
    fn an_ic7610_reads_mains_dial_and_mode_by_name_whichever_band_the_panel_selects() {
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        {
            let mut r = regs.lock().unwrap();
            r.main_hz = 14_074_000;
            r.sub_hz = 7_074_000;
            r.main_mode = 0x01; // USB
            r.sub_mode = 0x00; // LSB
        }
        // The Sub selected first: that is where the old reads went wrong.
        for sel_sub in [true, false] {
            regs.lock().unwrap().sel_sub = sel_sub;
            let n = regs.lock().unwrap().wire.len();
            assert_eq!(
                b.freq_hz(),
                14_074_000,
                "f, Sub selected = {sel_sub}: Main's dial (the Sub's is 7.074)"
            );
            assert_eq!(
                b.mode().0,
                "USB",
                "m, Sub selected = {sel_sub}: Main's mode (the Sub's is LSB)"
            );
            let r = regs.lock().unwrap();
            assert_eq!(
                hex_frames(&r.wire[n..]),
                ["FE FE 98 E0 25 00 FD", "FE FE 98 E0 26 00 FD"],
                "Sub selected = {sel_sub}: each read names MAIN, and nothing else goes out"
            );
            assert_eq!(r.sel_sub, sel_sub, "the operator's selection never moved");
        }
    }

    /// ⭐ IC-7610 — A QSY OR A MODE CHANGE FROM NEXUS MOVES MAIN, BY NAME, whatever the panel
    /// selects (operator ruling 2026-09-24, "Write Main by name").
    ///
    /// The dial Nexus reads is Main's (above); the dial it MOVES was the selected band's, because
    /// `05` and `06` act on the selection. With the Sub selected, a QSY moved the Sub while the
    /// reading stayed on Main. `25 00 <freq>` and `26 00 <mode>…` name Main in their own first
    /// byte (A7380-7EX-4 p. 13), so Nexus reads, moves and judges one receiver.
    ///
    /// The mode frame carries what the `06` + `1A 06` pair left on the radio. A plain mode skips
    /// the DATA and filter bytes, which the radio takes as "DATA OFF and the default filter of
    /// the operating mode" (p. 13) — what `06 <mode>` (default filter, p. 10) followed by
    /// `1A 06 00 00` left. A DATA mode carries the operator's D1–D3 and FIL1, the two bytes the
    /// `1A 06` sent. A mode whose filter an earlier read showed names that filter instead (#417).
    #[test]
    fn an_ic7610_writes_mains_dial_and_mode_by_name_whichever_band_the_panel_selects() {
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        {
            let mut r = regs.lock().unwrap();
            r.main_hz = 14_074_000;
            r.sub_hz = 7_074_000;
            r.main_mode = 0x01; // USB
            r.sub_mode = 0x00; // LSB
        }
        // The Sub selected first: that is where the old writes went wrong.
        for (sel_sub, hz, frame) in [
            (true, 14_080_000u64, "FE FE 98 E0 25 00 00 00 08 14 00 FD"),
            (false, 14_085_000, "FE FE 98 E0 25 00 00 50 08 14 00 FD"),
        ] {
            regs.lock().unwrap().sel_sub = sel_sub;
            let n = regs.lock().unwrap().wire.len();
            assert!(b.set_freq(hz), "F, Sub selected = {sel_sub}");
            {
                let r = regs.lock().unwrap();
                assert_eq!(
                    (r.main_hz, r.sub_hz),
                    (hz, 7_074_000),
                    "F, Sub selected = {sel_sub}: MAIN moved, the Sub did not"
                );
                assert_eq!(hex_frames(&r.wire[n..]), [frame], "F on the wire");
                assert_eq!(r.sel_sub, sel_sub, "the operator's selection never moved");
            }
            assert_eq!(b.freq_hz(), hz, "the dial Nexus reads follows its own QSY");

            // Mode: each one MAIN's, each one ONE frame, the Sub's LSB untouched. A mode whose
            // filter an earlier read showed names it (#417): USB has Phone's FIL1 from the first
            // read, and on the second pass CW has the FIL2 the fake left it on.
            for (mode, main_mode, data_on, first, again) in [
                (
                    "CW",
                    0x03u8,
                    false,
                    "FE FE 98 E0 26 00 03 FD",
                    "FE FE 98 E0 26 00 03 00 02 FD",
                ),
                (
                    "PKTUSB",
                    0x01,
                    true,
                    "FE FE 98 E0 26 00 01 01 01 FD",
                    "FE FE 98 E0 26 00 01 01 01 FD",
                ),
                (
                    "FM",
                    0x05,
                    false,
                    "FE FE 98 E0 26 00 05 FD",
                    "FE FE 98 E0 26 00 05 FD",
                ),
                (
                    "PKTFM",
                    0x05,
                    true,
                    "FE FE 98 E0 26 00 05 01 01 FD",
                    "FE FE 98 E0 26 00 05 01 01 FD",
                ),
                (
                    "USB",
                    0x01,
                    false,
                    "FE FE 98 E0 26 00 01 00 01 FD",
                    "FE FE 98 E0 26 00 01 00 01 FD",
                ),
            ] {
                let frame = if sel_sub { first } else { again };
                let n = regs.lock().unwrap().wire.len();
                assert!(b.set_mode(mode, 0), "M {mode}, Sub selected = {sel_sub}");
                let r = regs.lock().unwrap();
                // MAIN's mode read by name first (#417: a mode it is already in is not written).
                assert_eq!(
                    hex_frames(&r.wire[n..]),
                    ["FE FE 98 E0 26 00 FD", frame],
                    "M {mode} on the wire"
                );
                assert_eq!(
                    (r.main_mode, r.sub_mode, r.data_mode),
                    (main_mode, 0x00, data_on),
                    "M {mode}, Sub selected = {sel_sub}: MAIN's mode and DATA, the Sub's LSB kept"
                );
                assert_eq!(r.sel_sub, sel_sub, "the operator's selection never moved");
            }
        }
        assert!(
            !regs.lock().unwrap().log.iter().any(|(c, _)| *c == 0x07),
            "a by-name write selects nothing"
        );

        // The operator's DATA mode rides the frame: D2 here, as `1A 06 02 01` carried it.
        let (radio, _push) = FakeRadio::new(0x98);
        let regs2 = radio.regs();
        let engine = CivEngine::start(Box::new(radio), 0x98, Some(IcomModel::Ic7610));
        let b2 = CivBackend::new(
            engine.handle(),
            0x98,
            Arc::new(AtomicBool::new(false)),
            2,
            Some(IcomModel::Ic7610),
        );
        await_housekeeping(&regs2);
        let n = regs2.lock().unwrap().wire.len();
        assert!(b2.set_mode("PKTUSB", 0));
        assert_eq!(
            hex_frames(&regs2.lock().unwrap().wire[n..]),
            ["FE FE 98 E0 26 00 FD", "FE FE 98 E0 26 00 01 02 01 FD"],
            "D2 on the wire"
        );
    }

    /// ⛔ THE IC-7610'S SPLIT IS LEFT EXACTLY AS IT WAS. The by-name writes stop at the dial and
    /// the mode. Icom's guide names `25 01` / `26 01` the SUB band (A7380-7EX-4 p. 13) and gives
    /// `0F` split on/off (p. 3), but nowhere says which band a split transmits on — so the split
    /// verbs keep their bytes, including the `25 01` / `26 01` they already send, which on this
    /// radio name the Sub. NEEDS-BENCH.
    #[test]
    fn an_ic7610_split_is_left_exactly_as_it_was() {
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        regs.lock().unwrap().sel_sub = true;
        let n = regs.lock().unwrap().wire.len();
        assert_eq!(b.set_split(true, "VFOB"), Some(true));
        assert_eq!(b.set_split_freq(14_090_000), Some(true));
        assert_eq!(b.set_split_mode("USB", 0), Some(true));
        assert_eq!(b.set_split(false, "VFOA"), Some(true));
        assert_eq!(
            hex_frames(&regs.lock().unwrap().wire[n..]),
            [
                "FE FE 98 E0 16 5A FD",
                "FE FE 98 E0 0F 01 FD",
                "FE FE 98 E0 25 01 00 00 09 14 00 FD",
                "FE FE 98 E0 26 01 01 00 FD",
                "FE FE 98 E0 0F 00 FD",
            ],
            "the IC-7610's split bytes moved"
        );
    }

    /// ⭐ FT8 IN A SPLIT: `X PKTUSB` PUTS THE TX VFO IN USB WITH THE RADIO'S DATA MODE, as
    /// `26 01 01 <D>`. Icom's `26` is the VFO (or on the IC-7610 the band), the mode (`01` USB),
    /// the DATA mode and the filter: the DATA byte selects D1–D3 on the IC-7610 (A7380-7EX-4
    /// p. 13) and is `01`, ON, on the one-DATA radios (IC-7300 Full Manual A7292-4EX-12, PDF
    /// p. 171; IC-9700 A7508-3EX-4, PDF p. 25), capped as every DATA write is
    /// (`data_mode_on_wire`). The filter byte is left off, as for every other mode this verb
    /// sends. `PKTUSB` used to be refused here, so a Rig split on this daemon transmitted FT8 from
    /// a TX VFO in whatever mode it was left in, where the same split through Hamlib set it.
    /// NEEDS-BENCH: which filter a radio keeps when only the filter byte is skipped.
    #[test]
    fn a_split_puts_its_tx_vfo_in_usb_with_the_radios_data_mode() {
        for (addr, model, choice, want) in [
            (
                0x98u8,
                Some(IcomModel::Ic7610),
                1u8,
                "FE FE 98 E0 26 01 01 01 FD",
            ),
            (
                0x98,
                Some(IcomModel::Ic7610),
                2,
                "FE FE 98 E0 26 01 01 02 FD",
            ),
            (
                0x98,
                Some(IcomModel::Ic7610),
                3,
                "FE FE 98 E0 26 01 01 03 FD",
            ),
            (
                0x94,
                Some(IcomModel::Ic7300),
                2,
                "FE FE 94 E0 26 01 01 01 FD",
            ),
            (
                0xA2,
                Some(IcomModel::Ic9700),
                3,
                "FE FE A2 E0 26 01 01 01 FD",
            ),
        ] {
            let (_e, b, regs) = backend_with_data_mode(addr, model, choice);
            let n = regs.lock().unwrap().wire.len();
            assert_eq!(
                b.set_split_mode("PKTUSB", -1),
                Some(true),
                "{model:?}, Data mode D{choice}"
            );
            assert_eq!(
                hex_frames(&regs.lock().unwrap().wire[n..]),
                [want],
                "{model:?}, Data mode D{choice}: the TX VFO's mode on the wire"
            );
        }
    }

    /// The same for DATA on LSB (a picture or sound card RTTY on 40 and 80 m) and on FM: the guides'
    /// `26` table gives the DATA byte beside every mode, `00` LSB and `05` FM among them (IC-7300 Full
    /// Manual A7292-4EX-12, PDF p. 171; IC-9700 A7508-3EX-4, PDF p. 25; IC-7610 A7380-7EX-4 p. 13;
    /// IC-705 A7560-8EX-6 and IC-905 A7711-9EX-2, PDF p. 28 each). Both were refused here with nothing
    /// sent, so in split they went out in the plain mode, from the microphone. Satellite mode still
    /// refuses them.
    #[test]
    fn a_split_puts_its_tx_vfo_in_data_on_lsb_and_fm_too() {
        for (addr, model, choice, d) in [
            (0x94u8, IcomModel::Ic7300, 2u8, "01"),
            (0xA2, IcomModel::Ic9700, 1, "01"),
            (0xA4, IcomModel::Ic705, 1, "01"),
            (0x98, IcomModel::Ic7610, 2, "02"),
        ] {
            for (mode, byte) in [("PKTLSB", "00"), ("PKTFM", "05")] {
                let (_e, b, regs) = backend_with_data_mode(addr, Some(model), choice);
                let n = regs.lock().unwrap().wire.len();
                assert_eq!(b.set_split_mode(mode, -1), Some(true), "{model:?} {mode}");
                assert_eq!(
                    hex_frames(&regs.lock().unwrap().wire[n..]),
                    [format!("FE FE {addr:02X} E0 26 01 {byte} {d} FD")],
                    "{model:?} {mode}"
                );
            }
        }
        // Satellite mode: refused with no mode written, never taken as the plain one.
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        assert_eq!(b.set_split(true, "Sub"), Some(true), "premise");
        let n = regs.lock().unwrap().log.len();
        for mode in ["PKTLSB", "PKTFM"] {
            assert_eq!(b.set_split_mode(mode, -1), Some(false), "{mode}");
        }
        assert_eq!(mode_writes_since(&regs, n), [""; 0]);
    }

    /// ⛔ ISSUE #417 (IC-7300): "When you set the radio frequency using Nexus, it unilaterally
    /// changes the FIL setting to 2." Every forced retune re-asserts the mode, and the mode went
    /// out as `06 <mode>` with no filter byte — which the radio answers by selecting "the default
    /// filter setting of the operating mode" (IC-7300 Full Manual A7292-4EX-12, p. 19-9; the same
    /// rule for a `26` with both bytes skipped, p. 19-11). So a QSY that changed nothing about the
    /// mode moved the operator's FIL1 to FIL2.
    ///
    /// A mode the radio is ALREADY in is now not written at all — the radio keeps its own filter,
    /// exactly as WSJT-X leaves it (it reads the mode and calls `rig_set_mode` only when the mode
    /// differs, `HamlibTransceiver.cpp:926`). Every radio and both write forms: the `06` + `1A 06`
    /// pair, and the IC-7610's one `26 00` frame. The fake radio keeps FIL3 here, so a write that
    /// skipped the filter byte would show up as its FIL2 ([`super::super::engine::tests_support::DEFAULT_FIL`]).
    #[test]
    fn a_mode_the_radio_is_already_in_is_not_rewritten_so_its_filter_stays() {
        use crate::civ::engine::tests_support::DEFAULT_FIL;
        assert_ne!(
            DEFAULT_FIL, 0x03,
            "the control must differ from the planted filter"
        );
        for (addr, model) in [
            (0x94u8, Some(IcomModel::Ic7300)),
            (0xA2, Some(IcomModel::Ic9700)),
            (0xA4, Some(IcomModel::Ic705)),
            (0xAC, Some(IcomModel::Ic905)),
            (0x98, Some(IcomModel::Ic7610)),
            (0xB6, Some(IcomModel::Ic7300Mk2)),
        ] {
            for (mode, mode_byte, data) in [
                ("USB", 0x01u8, false),
                ("LSB", 0x00, false),
                ("CW", 0x03, false),
                ("PKTUSB", 0x01, true),
                ("FM", 0x05, false),
                ("PKTFM", 0x05, true),
            ] {
                let (_e, b, regs) = backend_on(addr, model);
                {
                    let mut r = regs.lock().unwrap();
                    (r.main_mode, r.data_mode, r.fil) = (mode_byte, data, 0x03);
                }
                let n = regs.lock().unwrap().log.len();
                assert!(b.set_mode(mode, 0), "{model:?}: M {mode} refused");
                let r = regs.lock().unwrap();
                assert_eq!(
                    (r.main_mode, r.data_mode, r.fil),
                    (mode_byte, data, 0x03),
                    "{model:?}: M {mode} on a radio already in it moved its mode or its FIL3"
                );
                let writes: Vec<_> = r.log[n..]
                    .iter()
                    .filter(|(c, d)| {
                        *c == 0x06
                            || (*c == 0x26 && d.len() > 1)
                            || (*c == 0x1A && d.first() == Some(&0x06) && d.len() > 1)
                    })
                    .collect();
                assert!(
                    writes.is_empty(),
                    "{model:?}: M {mode} re-wrote a mode the radio was already in: {writes:?}"
                );
            }
        }
    }

    /// The other half of [`a_mode_the_radio_is_already_in_is_not_rewritten_so_its_filter_stays`]:
    /// a mode the radio is NOT in is still written, with the bytes it always had. Plain USB on a
    /// radio in USB-D (only DATA differs), USB-D on one in plain USB, and the IC-7610 in DATA1
    /// while the operator's Data mode is D2 — the same mode byte, a different DATA mode. And the
    /// radios with no read that names the written VFO (the IC-7760, whose `26 00` is MAIN while
    /// `06` writes the selected band; a model the daemon was not told) write as before even when
    /// already in the mode — the #417 fix does not reach them (NEEDS a reading of the IC-7760).
    #[test]
    fn a_mode_the_radio_is_not_in_is_still_written() {
        for (addr, model, choice, from_data, mode, want) in [
            (
                0x94u8,
                Some(IcomModel::Ic7300),
                1u8,
                true,
                "USB",
                vec!["06 01", "1A 06 00 00"],
            ),
            (
                0x94,
                Some(IcomModel::Ic7300),
                1,
                false,
                "PKTUSB",
                vec!["06 01", "1A 06 01 01"],
            ),
            (
                0xA2,
                Some(IcomModel::Ic9700),
                1,
                false,
                "PKTFM",
                vec!["06 05", "1A 06 01 01"],
            ),
            (
                0x98,
                Some(IcomModel::Ic7610),
                2,
                true,
                "PKTUSB",
                vec!["26 00 01 02 01"],
            ),
            (
                0xB2,
                Some(IcomModel::Ic7760),
                1,
                false,
                "USB",
                vec!["06 01", "1A 06 00 00"],
            ),
            (0x94, None, 1, false, "USB", vec!["06 01", "1A 06 00 00"]),
        ] {
            let (_e, b, regs) = backend_with_data_mode(addr, model, choice);
            {
                let mut r = regs.lock().unwrap();
                r.main_mode = if mode == "PKTFM" { 0x05 } else { 0x01 };
                r.data_mode = from_data;
            }
            let n = regs.lock().unwrap().log.len();
            assert!(b.set_mode(mode, 0), "{model:?}: M {mode} refused");
            let r = regs.lock().unwrap();
            let writes: Vec<String> = r.log[n..]
                .iter()
                .filter(|(c, d)| {
                    *c == 0x06
                        || (*c == 0x26 && d.len() > 1)
                        || (*c == 0x1A && d.first() == Some(&0x06) && d.len() > 1)
                })
                .map(|(c, d)| {
                    std::iter::once(c)
                        .chain(d.iter())
                        .map(|b| format!("{b:02X}"))
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .collect();
            assert_eq!(writes, want, "{model:?}: M {mode} from DATA={from_data}");
        }
    }

    /// The mode writes (`06`, a `26` that writes, a `1A 06` that writes) the radio was sent since
    /// log entry `n`, as hex without the frame envelope: what a mode change put on the wire.
    fn mode_writes_since(regs: &Arc<Mutex<Regs>>, n: usize) -> Vec<String> {
        regs.lock().unwrap().log[n..]
            .iter()
            .filter(|(c, d)| {
                *c == 0x06
                    || (*c == 0x26 && d.len() > 1)
                    || (*c == 0x1A && d.first() == Some(&0x06) && d.len() > 1)
            })
            .map(|(c, d)| {
                std::iter::once(c)
                    .chain(d.iter())
                    .map(|b| format!("{b:02X}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect()
    }

    /// The operator at the panel: the radio in `mode_byte`, DATA `data`, with FIL`fil` lit.
    fn panel(regs: &Arc<Mutex<Regs>>, mode_byte: u8, data: bool, fil: u8) {
        let mut r = regs.lock().unwrap();
        (r.main_mode, r.data_mode, r.fil) = (mode_byte, data, fil);
    }

    /// `M <mode>`, and what it put on the wire.
    fn mode_change(b: &CivBackend, regs: &Arc<Mutex<Regs>>, mode: &str) -> Vec<String> {
        let n = regs.lock().unwrap().log.len();
        assert!(b.set_mode(mode, 0), "M {mode} refused");
        mode_writes_since(regs, n)
    }

    /// The radios whose mode read names the VFO a mode write lands on, and so remember a filter
    /// and name it in one `26 00` frame: the five that write by `06` + `1A 06` when nothing is
    /// remembered, and the IC-7610, which writes every mode by name.
    const FIL_MEMORY_RADIOS: [(u8, IcomModel); 6] = [
        (0x94, IcomModel::Ic7300),
        (0xA2, IcomModel::Ic9700),
        (0xA4, IcomModel::Ic705),
        (0xAC, IcomModel::Ic905),
        (0xB6, IcomModel::Ic7300Mk2),
        (0x98, IcomModel::Ic7610),
    ];

    /// ⛔ ISSUE #417, FT → PHONE: *"when I go to FT mode then filter mode is preserved, but when I
    /// go back to Phone mode it changes the filter back to 2"* (IC-7300). Leaving FT is a real mode
    /// change (USB-D → USB), and it went out as `06 01` with no filter byte, which selects the
    /// mode's DEFAULT filter (IC-7300 Full Manual A7292-4EX-12 p. 19-9) — FIL2 — and then
    /// `1A 06 00 00`. No CI-V write recalls a mode's own remembered filter, and no read gives the
    /// filter of a mode the radio is not in, so the daemon remembers the FIL each `26 00` read
    /// showed in Phone, and names it on the way back.
    ///
    /// It goes out as ONE `26 00 <mode> 00 <fil>` frame on every radio here, so mode, DATA off
    /// and the filter land together, as Hamlib sends them. The operator picks FIL3 in FT here,
    /// so a write that carried the DATA filter across would show up as FIL3, and one that skipped
    /// the byte as the fake's FIL2.
    #[test]
    fn ft_to_phone_puts_back_the_filter_phone_last_had() {
        for (addr, model) in FIL_MEMORY_RADIOS {
            let (_e, b, regs) = backend_on(addr, Some(model));
            panel(&regs, 0x01, false, 0x01); // Phone, USB, FIL1
            let _ = mode_change(&b, &regs, "PKTUSB");
            panel(&regs, 0x01, true, 0x03); // in FT the operator has FIL3 lit
            assert_eq!(
                mode_change(&b, &regs, "USB"),
                ["26 00 01 00 01"],
                "{model:?}: FT → Phone"
            );
            let r = regs.lock().unwrap();
            assert_eq!(
                (r.main_mode, r.data_mode, r.fil),
                (0x01, false, 0x01),
                "{model:?}: back in Phone on Phone's FIL1"
            );
        }
    }

    /// The other leg: Phone → FT names the FIL the radio last had in the DATA mode, in place of the
    /// FIL1 a DATA write always forced (`1A 06 <n> 01`, `26 00 <mode> <n> 01`).
    #[test]
    fn phone_to_ft_puts_back_the_data_filter() {
        for (addr, model) in FIL_MEMORY_RADIOS {
            let (_e, b, regs) = backend_on(addr, Some(model));
            panel(&regs, 0x01, true, 0x03); // FT, USB-D, FIL3
            let _ = mode_change(&b, &regs, "USB");
            panel(&regs, 0x01, false, 0x01); // in Phone the operator has FIL1 lit
            assert_eq!(
                mode_change(&b, &regs, "PKTUSB"),
                ["26 00 01 01 03"],
                "{model:?}: Phone → FT"
            );
            let r = regs.lock().unwrap();
            assert_eq!(
                (r.main_mode, r.data_mode, r.fil),
                (0x01, true, 0x03),
                "{model:?}: back in FT on FT's FIL3"
            );
        }
    }

    /// CW is a memory of its own: Phone FIL1 → CW (nothing remembered for CW yet, so the bytes it
    /// always had) → the operator picks FIL3 in CW → Phone gets FIL1 back → CW gets FIL3 back. And
    /// a sideband change inside Phone (a band change to 40 m) keeps Phone's filter too.
    #[test]
    fn cw_and_a_sideband_change_keep_their_own_filters() {
        for (addr, model) in FIL_MEMORY_RADIOS {
            let by_name = model == IcomModel::Ic7610;
            let (_e, b, regs) = backend_on(addr, Some(model));
            panel(&regs, 0x01, false, 0x01); // Phone, USB, FIL1
            let today = if by_name {
                vec!["26 00 03"]
            } else {
                vec!["06 03", "1A 06 00 00"]
            };
            assert_eq!(mode_change(&b, &regs, "CW"), today, "{model:?}: first CW");
            panel(&regs, 0x03, false, 0x03); // CW, FIL3
            let (to_phone, to_cw, to_lsb) =
                (["26 00 01 00 01"], ["26 00 03 00 03"], ["26 00 00 00 01"]);
            assert_eq!(
                mode_change(&b, &regs, "USB"),
                to_phone,
                "{model:?}: CW → USB"
            );
            assert_eq!(regs.lock().unwrap().fil, 0x01, "{model:?}: Phone's FIL1");
            assert_eq!(mode_change(&b, &regs, "CW"), to_cw, "{model:?}: USB → CW");
            assert_eq!(regs.lock().unwrap().fil, 0x03, "{model:?}: CW's FIL3");
            let _ = mode_change(&b, &regs, "USB");
            assert_eq!(
                mode_change(&b, &regs, "LSB"),
                to_lsb,
                "{model:?}: USB → LSB"
            );
            assert_eq!(
                regs.lock().unwrap().fil,
                0x01,
                "{model:?}: LSB on Phone's FIL1"
            );
        }
    }

    /// CONTROL: with nothing remembered for the mode being written, the write is the one it always
    /// was, byte for byte — a fresh daemon on a radio in FT going to Phone, and a mode with no
    /// filter memory here (AM, FM, FM-D, RTTY) even after Phone's filter is known.
    #[test]
    fn with_nothing_remembered_a_mode_change_sends_todays_bytes() {
        for (addr, model) in FIL_MEMORY_RADIOS {
            let by_name = model == IcomModel::Ic7610;
            let (_e, b, regs) = backend_on(addr, Some(model));
            panel(&regs, 0x01, true, 0x03); // FT, nothing read yet
            let want = if by_name {
                vec!["26 00 01"]
            } else {
                vec!["06 01", "1A 06 00 00"]
            };
            assert_eq!(mode_change(&b, &regs, "USB"), want, "{model:?}: FT → Phone");
            for (mode, mode_byte, data, want) in [
                ("AM", 0x02u8, false, ["06 02", "1A 06 00 00"]),
                ("FM", 0x05, false, ["06 05", "1A 06 00 00"]),
                ("PKTFM", 0x05, true, ["06 05", "1A 06 01 01"]),
                ("RTTY", 0x04, false, ["06 04", "1A 06 00 00"]),
            ] {
                panel(&regs, 0x01, false, 0x01); // Phone FIL1 — remembered by this write's read
                let want: Vec<String> = if by_name {
                    let d = if data { " 01 01" } else { "" };
                    vec![format!("26 00 {mode_byte:02X}{d}")]
                } else {
                    want.iter().map(|s| s.to_string()).collect()
                };
                assert_eq!(mode_change(&b, &regs, mode), want, "{model:?}: M {mode}");
            }
        }
        // The radios with no read that names the written VFO never remember a filter: the
        // IC-7760 (`26 00` names MAIN while `06` writes the selection) and a model the daemon
        // was not told. FT → Phone → FT → Phone is today's bytes throughout.
        for (addr, model) in [(0xB2u8, Some(IcomModel::Ic7760)), (0x94, None)] {
            let (_e, b, regs) = backend_on(addr, model);
            for (from, mode, want) in [
                ((0x01u8, false, 0x01u8), "PKTUSB", ["06 01", "1A 06 01 01"]),
                ((0x01, true, 0x03), "USB", ["06 01", "1A 06 00 00"]),
                ((0x01, false, 0x01), "PKTUSB", ["06 01", "1A 06 01 01"]),
                ((0x01, true, 0x03), "USB", ["06 01", "1A 06 00 00"]),
            ] {
                panel(&regs, from.0, from.1, from.2);
                assert_eq!(mode_change(&b, &regs, mode), want, "{model:?}: M {mode}");
            }
        }
        // A write whose own `26 00` read is refused (an IC-9700 in satellite mode, a firmware
        // without `26`) uses nothing remembered from before: today's `06` + `1A 06`.
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        panel(&regs, 0x01, false, 0x01);
        let _ = mode_change(&b, &regs, "PKTUSB"); // Phone's FIL1 remembered
        panel(&regs, 0x01, true, 0x03);
        regs.lock().unwrap().nak_band_mode_reads = 1;
        assert_eq!(
            mode_change(&b, &regs, "USB"),
            ["06 01", "1A 06 00 00"],
            "a refused read: no remembered filter"
        );
    }

    /// ⛔ THE REMEMBERED FILTER NEVER LEAVES DATA ON. Leaving CW or AM for Phone with Phone's
    /// filter remembered is ONE `26 00 01 00 <fil>` frame — DATA off in the same write that names
    /// the mode and filter — never a `1A 06 00 00` sent while the radio is still in the old mode
    /// (which a radio that brings back its DATA flag on returning to SSB would undo, leaving Phone
    /// in USB-D, where the mic does not modulate), and never `1A 06 00 <fil>`. The fake has its
    /// DATA flag planted ON in CW and AM, so a write that did not turn it off shows.
    #[test]
    fn a_remembered_filter_turns_data_off_in_the_same_frame() {
        for (addr, model) in FIL_MEMORY_RADIOS {
            for (from, mode_byte) in [("CW", 0x03u8), ("AM", 0x02)] {
                let (_e, b, regs) = backend_on(addr, Some(model));
                panel(&regs, 0x01, false, 0x01); // Phone, USB, FIL1
                let _ = mode_change(&b, &regs, from); // Phone's FIL1 remembered
                panel(&regs, mode_byte, true, 0x03); // DATA flag left on in the old mode
                assert_eq!(
                    mode_change(&b, &regs, "USB"),
                    ["26 00 01 00 01"],
                    "{model:?}: {from} → Phone is one frame"
                );
                let r = regs.lock().unwrap();
                assert_eq!(
                    (r.main_mode, r.data_mode, r.fil),
                    (0x01, false, 0x01),
                    "{model:?}: {from} → Phone lands in USB, DATA off, FIL1"
                );
            }
        }
    }

    /// The memory belongs to the daemon serving ONE radio. A CAT rebuild onto another model or
    /// radio id builds a new backend, and that one starts with nothing remembered — so a FIL1 read
    /// from the IC-7300 is never sent to the radio that replaced it on the same bus.
    #[test]
    fn a_radio_change_forgets_the_remembered_filters() {
        let (e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        panel(&regs, 0x01, false, 0x01);
        let _ = mode_change(&b, &regs, "PKTUSB"); // Phone's FIL1 remembered
        panel(&regs, 0x01, true, 0x03);
        let rebuilt = CivBackend::new(
            e.handle(),
            0x94,
            Arc::new(AtomicBool::new(false)),
            1,
            Some(IcomModel::Ic7300Mk2),
        );
        assert_eq!(
            mode_change(&rebuilt, &regs, "USB"),
            ["06 01", "1A 06 00 00"],
            "a rebuilt daemon sends today's bytes"
        );
        // CONTROL: the first daemon did remember it.
        panel(&regs, 0x01, true, 0x03);
        assert_eq!(mode_change(&b, &regs, "USB"), ["26 00 01 00 01"]);
    }

    /// ⛔ EVERY OTHER RADIO WRITES ITS DIAL AND MODE WITH `05`, `06` AND `1A 06`, BYTE FOR BYTE —
    /// the one-receiver Icoms, a build that does not know its model, and the IC-9700, whose
    /// `25 00` would name its SELECTED VFO (A7508-3EX-4 p. 24). The frames are the ones the tree
    /// before the by-name write (`456fdfdf`) sent, at each radio's own address.
    #[test]
    fn every_other_radio_writes_its_dial_and_mode_exactly_as_before() {
        for (addr, model) in [
            (0x94u8, Some(IcomModel::Ic7300)),
            (0xA4, Some(IcomModel::Ic705)),
            (0xAC, Some(IcomModel::Ic905)),
            (0x94, None),
            (0xA2, Some(IcomModel::Ic9700)),
        ] {
            let (_e, b, regs) = backend_on(addr, model);
            // In AM, so each mode below is a change and is written (#417: one the radio is
            // already in is not — `a_mode_the_radio_is_already_in_is_not_rewritten_so_its_filter_stays`),
            // and none lands in a mode whose filter an earlier read showed, so none names one
            // (`ft_to_phone_puts_back_the_filter_phone_last_had`).
            regs.lock().unwrap().main_mode = 0x02;
            let n = regs.lock().unwrap().wire.len();
            let _ = b.set_freq(14_080_000);
            let _ = b.set_mode("USB", 0);
            let _ = b.set_mode("PKTUSB", 0);
            let _ = b.set_mode("FM", 0);
            // Each write is preceded by the `26 00` read of the selected VFO's mode, on the radios
            // whose guide defines it (`commands::selected_mode_by_26`); the writes are unchanged.
            let read: Vec<String> = model
                .filter(|&m| commands::selected_mode_by_26(m))
                .map(|_| format!("FE FE {addr:02X} E0 26 00 FD"))
                .into_iter()
                .collect();
            let mut want = vec![format!("FE FE {addr:02X} E0 05 00 00 08 14 00 FD")];
            for writes in [
                ["06 01", "1A 06 00 00"],
                ["06 01", "1A 06 01 01"],
                ["06 05", "1A 06 00 00"],
            ] {
                want.extend(read.iter().cloned());
                want.extend(writes.iter().map(|w| format!("FE FE {addr:02X} E0 {w} FD")));
            }
            assert_eq!(
                hex_frames(&regs.lock().unwrap().wire[n..]),
                want,
                "{model:?}: the dial and mode writes moved"
            );
        }
    }

    /// ⭐ ON ITS 10 GHz BAND THE IC-905 SENDS ITS DIAL IN 12 DIGITS. "When the 10 GHz band is
    /// selected, the number of digits is 12 (1 ~ 6) from 100 GHz to 1 Hz" (A7711-9EX-2, PDF
    /// p. 17). The fake radio adds that sixth byte by hand ([`Regs::ten_ghz_12_digits`]). Read as
    /// 10 digits, 10368.150 MHz came back as 368.150 MHz: the 10 GHz digit was never read.
    #[test]
    fn the_ic905s_10_ghz_dial_is_read_in_12_digits() {
        let (_e, b, regs) = backend_on(0xAC, Some(IcomModel::Ic905));
        regs.lock().unwrap().main_hz = 10_368_150_000; // the radio on its 10 GHz band
        assert_eq!(b.freq_hz(), 10_368_150_000);
    }

    /// ⭐ …AND IS SENT ITS DIAL IN 12 DIGITS: `05` and the split's `25 01` (whose frequency is the
    /// same field, "See “Operating frequency.” (p. 16)", A7711-9EX-2 PDF p. 28). The bytes are
    /// PDF p. 17's layout typed out: 1 Hz first, the 100 GHz digit (0) over the 10 GHz digit in
    /// the sixth byte. In 10 digits a QSY to 10368.150 MHz sent the radio to 368.150 MHz.
    #[test]
    fn a_qsy_on_the_ic905s_10_ghz_band_is_sent_in_12_digits() {
        let (_e, b, regs) = backend_on(0xAC, Some(IcomModel::Ic905));
        let n = regs.lock().unwrap().wire.len();
        let acked = (b.set_freq(10_368_150_000), b.set_split_freq(10_368_200_000));
        let r = regs.lock().unwrap();
        assert_eq!(
            (acked, hex_frames(&r.wire[n..]), r.main_hz, r.unselected_hz),
            (
                (true, Some(true)),
                vec![
                    "FE FE AC E0 05 00 00 15 68 03 01 FD".to_string(),
                    "FE FE AC E0 25 01 00 00 20 68 03 01 FD".to_string(),
                ],
                10_368_150_000,
                10_368_200_000
            )
        );
    }

    /// The control: on every IC-905 band at or below 5600 MHz the dial stays 10 digits (5
    /// bytes), read and written exactly as before (A7711-9EX-2 PDF p. 17).
    #[test]
    fn the_ic905s_bands_up_to_5600_mhz_keep_their_10_digit_dial() {
        for (hz, bcd) in [
            (144_200_000u64, "00 00 20 44 01"),
            (432_100_000, "00 00 10 32 04"),
            (1_296_100_000, "00 00 10 96 12"),
            (2_304_100_000, "00 00 10 04 23"),
            (5_760_100_000, "00 00 10 60 57"),
        ] {
            let (_e, b, regs) = backend_on(0xAC, Some(IcomModel::Ic905));
            let n = regs.lock().unwrap().wire.len();
            assert!(b.set_freq(hz), "{hz}");
            assert_eq!(
                hex_frames(&regs.lock().unwrap().wire[n..]),
                [format!("FE FE AC E0 05 {bcd} FD")],
                "{hz}"
            );
            assert_eq!(b.freq_hz(), hz, "{hz}: read back");
        }
    }

    /// ⛔ A RADIO WITH ONE DATA MODE IS SENT THAT ONE, WHATEVER IS SAVED. `1A 06`'s first byte
    /// selects DATA1, DATA2 or DATA3 on the IC-7610; the IC-7300, IC-9700, IC-705 and IC-905
    /// define `00` (OFF) and `01` (ON) and nothing more ([`commands::data_mode_count`] has the
    /// pages). A D2 or D3 saved on one of them went out as `1A 06 02 01` or `1A 06 03 01` on
    /// every DATA write, a value its own guide does not define. The IC-7610 still gets the
    /// operator's choice, by name (`26 00`), and a radio the caller did not name keeps the
    /// choice as it always did.
    #[test]
    fn a_data_write_never_selects_a_data_mode_the_radio_does_not_have() {
        let mut sent = Vec::new();
        for (addr, model) in [
            (0x94u8, Some(IcomModel::Ic7300)),
            (0xA2, Some(IcomModel::Ic9700)),
            (0xA4, Some(IcomModel::Ic705)),
            (0xAC, Some(IcomModel::Ic905)),
            (0x98, Some(IcomModel::Ic7610)),
            (0x94, None),
        ] {
            for d in [2u8, 3] {
                let (_e, b, regs) = backend_with_data_mode(addr, model, d);
                let n = regs.lock().unwrap().wire.len();
                assert!(b.set_mode("PKTUSB", 0), "{model:?}, D{d}: PKTUSB refused");
                sent.push((model, d, hex_frames(&regs.lock().unwrap().wire[n..])));
            }
        }
        // A named radio reads `26 00` first (#417); a radio the caller did not name does not.
        let usb_d = |addr: u8, d: u8| {
            vec![
                format!("FE FE {addr:02X} E0 26 00 FD"),
                format!("FE FE {addr:02X} E0 06 01 FD"),
                format!("FE FE {addr:02X} E0 1A 06 {d:02X} 01 FD"),
            ]
        };
        let mut want = Vec::new();
        for (addr, model) in [
            (0x94u8, IcomModel::Ic7300),
            (0xA2, IcomModel::Ic9700),
            (0xA4, IcomModel::Ic705),
            (0xAC, IcomModel::Ic905),
        ] {
            for d in [2u8, 3] {
                want.push((Some(model), d, usb_d(addr, 1)));
            }
        }
        for d in [2u8, 3] {
            want.push((
                Some(IcomModel::Ic7610),
                d,
                vec![
                    "FE FE 98 E0 26 00 FD".to_string(),
                    format!("FE FE 98 E0 26 00 01 {d:02X} 01 FD"),
                ],
            ));
        }
        for d in [2u8, 3] {
            want.push((None, d, usb_d(0x94, d)[1..].to_vec()));
        }
        assert_eq!(sent, want, "the DATA mode each radio was sent");
    }

    /// The two radios driven only over the network, each against its own guide's `1A 06`. The
    /// IC-7760 has DATA1, DATA2 and DATA3 (CI-V Reference Guide A7788-8EX-2, PDF p. 23), so D1, D2
    /// and D3 each go out as chosen. The IC-7300MK2 has one DATA mode, `01` = ON (its CI-V
    /// Reference Guide, rev 0, PDF p. 22), so it is sent `01` whatever is saved.
    #[test]
    fn the_network_icoms_are_sent_the_data_modes_their_own_guides_define() {
        let mut sent = Vec::new();
        for (addr, model) in [(0xB2u8, IcomModel::Ic7760), (0xB6, IcomModel::Ic7300Mk2)] {
            for d in [1u8, 2, 3] {
                let (_e, b, regs) = backend_with_data_mode(addr, Some(model), d);
                let n = regs.lock().unwrap().wire.len();
                assert!(b.set_mode("PKTUSB", 0), "{model:?}, D{d}: PKTUSB refused");
                sent.push((model, d, hex_frames(&regs.lock().unwrap().wire[n..])));
            }
        }
        let usb_d = |addr: u8, d: u8| {
            vec![
                format!("FE FE {addr:02X} E0 06 01 FD"),
                format!("FE FE {addr:02X} E0 1A 06 {d:02X} 01 FD"),
            ]
        };
        // The IC-7300MK2 reads its selected VFO's mode (`26 00`) first (#417); the IC-7760's
        // `26 00` names MAIN rather than the VFO `06` writes, so it does not.
        let mk2 = |d: u8| [vec!["FE FE B6 E0 26 00 FD".to_string()], usb_d(0xB6, d)].concat();
        let want = vec![
            (IcomModel::Ic7760, 1, usb_d(0xB2, 1)),
            (IcomModel::Ic7760, 2, usb_d(0xB2, 2)),
            (IcomModel::Ic7760, 3, usb_d(0xB2, 3)),
            (IcomModel::Ic7300Mk2, 1, mk2(1)),
            (IcomModel::Ic7300Mk2, 2, mk2(1)),
            (IcomModel::Ic7300Mk2, 3, mk2(1)),
        ];
        assert_eq!(sent, want, "the DATA mode each network Icom was sent");
    }

    /// ⭐ A DIAL READ THAT TIMES OUT SERVES MAIN'S LAST READING — never the engine's cache,
    /// which also folds what the radio pushes, and a push reports the SELECTED band.
    ///
    /// A timeout is one crowded moment, and for [`CIV_CACHE_GRACE`] the last honest reading
    /// stands in for it. On every other radio that reading is the engine's cache: each `03`
    /// reply refreshes it and a transceive push lands in it too, both from the selected band,
    /// so they agree. A `25 00` reply does not fold into it, so on the by-name path the cache
    /// holds only what the radio pushed — with the Sub selected, the Sub's dial. Serving it
    /// would put the selection-following reading back for exactly the moment the bus is busy.
    #[test]
    fn an_ic7610_dial_read_that_times_out_serves_mains_last_reading_not_a_pushed_sub_dial() {
        let (radio, push) = FakeRadio::new(0x98);
        let regs = radio.regs();
        let engine = CivEngine::start(Box::new(radio), 0x98, Some(IcomModel::Ic7610));
        let b = CivBackend::new(
            engine.handle(),
            0x98,
            Arc::new(AtomicBool::new(false)),
            1,
            Some(IcomModel::Ic7610),
        );
        {
            let mut r = regs.lock().unwrap();
            r.main_hz = 14_074_000;
            r.sub_hz = 7_074_000;
            r.main_mode = 0x01; // USB
            r.sub_mode = 0x00; // LSB
            r.sel_sub = true; // the operator is on the Sub band
        }
        assert_eq!(b.freq_hz(), 14_074_000);
        assert_eq!(b.mode().0, "USB");

        // The operator turns the Sub's dial and changes its mode: the radio PUSHES both
        // (transceive `00` / `01`), and the engine folds them into its cache.
        let pushed = |cmd: u8, data: Vec<u8>| {
            crate::civ::frame::Frame {
                to: 0xE0,
                from: 0x98,
                cmd,
                data,
            }
            .to_bytes()
        };
        push.lock().unwrap().extend(pushed(
            0x00,
            crate::civ::frame::freq_to_bcd(7_075_000).to_vec(),
        ));
        push.lock().unwrap().extend(pushed(0x01, vec![0x00, 0x01]));
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        loop {
            let st = engine.handle().state();
            // ⭐ THE CONTROL: the cache really holds the Sub's reading — this is what a
            // fallback to it would serve below.
            if st.freq_hz == Some(7_075_000) && st.mode == Some(Mode::Lsb) {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the pushes never reached the engine's cache: {st:?}"
            );
            std::thread::sleep(Duration::from_millis(5));
        }

        // The next dial read and mode read are both lost on the wire.
        regs.lock().unwrap().drop_dial_reads = 2;
        assert_eq!(
            b.freq_hz(),
            14_074_000,
            "a timed-out f serves Main's last reading, not the Sub's pushed 7.075"
        );
        assert_eq!(
            b.mode().0,
            "USB",
            "a lost m serves Main's last mode, not the Sub's pushed LSB"
        );
        assert_eq!(
            regs.lock().unwrap().drop_dial_reads,
            0,
            "both reads were lost"
        );
    }

    /// ⛔ EVERY OTHER RADIO READS ITS DIAL AND MODE WITH `03` AND `04`, BYTE FOR BYTE.
    ///
    /// The one-receiver Icoms, a build that does not know its model, and the IC-9700 — whose
    /// `25 00` names the SELECTED VFO (A7508-3EX-4 p. 24) and so would fix nothing. The frames
    /// are the ones the tree before the by-name read (`bd585821`) sent: the same two at each
    /// radio's own address.
    #[test]
    fn every_other_radio_reads_its_dial_and_mode_with_03_and_04_exactly_as_before() {
        for (addr, model) in [
            (0x94u8, Some(IcomModel::Ic7300)),
            (0xA4, Some(IcomModel::Ic705)),
            (0xAC, Some(IcomModel::Ic905)),
            (0x94, None),
            (0xA2, Some(IcomModel::Ic9700)),
        ] {
            let (_e, b, regs) = backend_on(addr, model);
            let n = regs.lock().unwrap().wire.len();
            let _ = b.freq_hz();
            let _ = b.mode();
            assert_eq!(
                hex_frames(&regs.lock().unwrap().wire[n..]),
                [
                    format!("FE FE {addr:02X} E0 03 FD"),
                    format!("FE FE {addr:02X} E0 04 FD")
                ],
                "{model:?}: the dial and mode reads moved"
            );
        }
    }

    /// ⭐ IC-9700 — A SELECTION STRANDED ON SUB IS PUT BACK ON MAIN BEFORE ANY OF THE 17.
    ///
    /// The IC-9700 has no band-directed form (its reference, A7508-3EX-4, has no command
    /// `29`), so the broker HOLDS the selection, exactly as the dial verbs already did: the
    /// band lock, and `ensure_main` repairing a Main restore the rig refused. Before this
    /// step only the dial verbs did — after a refused restore mid-pass, an S-meter poll, an
    /// NB toggle, a RIT change or a CTCSS tone all acted on the SUB band (the uplink) and
    /// the reading was reported as the downlink's.
    #[test]
    fn an_ic9700_repairs_a_stranded_selection_before_every_receiver_verb() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        plant_two_receivers(&regs);
        assert!(b.set_freq(435_640_000));
        assert_eq!(
            b.set_split(true, "Sub"),
            Some(true),
            "scene: a satellite pass"
        );

        for (name, main) in [
            ("STRENGTH", "0"),
            ("AF", "0.78"),
            ("RF", "0.71"),
            ("SQL", "0.08"),
            ("NR", "0.59"),
            ("NB", "0.35"),
            ("AGC", "2"),
            ("ATT", "12"),
            ("PREAMP", "1"),
        ] {
            strand_on_sub(&b, &regs);
            assert_eq!(
                b.level(name).as_deref(),
                Some(main),
                "l {name}: Main's reading"
            );
            assert!(
                !regs.lock().unwrap().sel_sub,
                "l {name}: selection back on Main"
            );
        }
        for (token, main) in [("NB", true), ("NR", false), ("ANF", true), ("MN", false)] {
            strand_on_sub(&b, &regs);
            assert_eq!(b.func(token), Some(main), "u {token}: Main's state");
            assert!(
                !regs.lock().unwrap().sel_sub,
                "u {token}: selection back on Main"
            );
        }

        // WRITES, the TX-side configuration verbs included: each lands on Main — the
        // receiver that transmits outside a satellite pass (IC-9700 Basic Manual, "you can
        // transmit on only the Main band"). The witness is where the fake saw it LAND.
        type Verb = fn(&CivBackend);
        let writes: [(&str, Verb, u8, Option<u8>); 18] = [
            (
                "L AF",
                |b| {
                    let _ = b.set_level("AF", "0.50");
                },
                0x14,
                Some(0x01),
            ),
            (
                "L RF",
                |b| {
                    let _ = b.set_level("RF", "0.50");
                },
                0x14,
                Some(0x02),
            ),
            (
                "L SQL",
                |b| {
                    let _ = b.set_level("SQL", "0.50");
                },
                0x14,
                Some(0x03),
            ),
            (
                "L NR",
                |b| {
                    let _ = b.set_level("NR", "0.50");
                },
                0x14,
                Some(0x06),
            ),
            (
                "L NB",
                |b| {
                    let _ = b.set_level("NB", "0.50");
                },
                0x14,
                Some(0x12),
            ),
            (
                "L AGC",
                |b| {
                    let _ = b.set_level("AGC", "3");
                },
                0x16,
                Some(0x12),
            ),
            (
                "L ATT",
                |b| {
                    let _ = b.set_level("ATT", "10");
                },
                0x11,
                None,
            ),
            (
                "L PREAMP",
                |b| {
                    let _ = b.set_level("PREAMP", "2");
                },
                0x16,
                Some(0x02),
            ),
            (
                "U NB",
                |b| {
                    let _ = b.set_func("NB", false);
                },
                0x16,
                Some(0x22),
            ),
            (
                "U NR",
                |b| {
                    let _ = b.set_func("NR", true);
                },
                0x16,
                Some(0x40),
            ),
            (
                "U ANF",
                |b| {
                    let _ = b.set_func("ANF", false);
                },
                0x16,
                Some(0x41),
            ),
            (
                "U MN",
                |b| {
                    let _ = b.set_func("MN", true);
                },
                0x16,
                Some(0x48),
            ),
            (
                "U RIT",
                |b| {
                    let _ = b.set_func("RIT", true);
                },
                0x21,
                Some(0x01),
            ),
            (
                "J",
                |b| {
                    let _ = b.set_rit(120);
                },
                0x21,
                Some(0x00),
            ),
            (
                "V VFOB",
                |b| {
                    let _ = b.set_vfo("VFOB");
                },
                0x07,
                Some(0x01),
            ),
            (
                "R",
                |b| {
                    let _ = b.set_rptr_shift("-");
                },
                0x0F,
                Some(0x11),
            ),
            (
                "O",
                |b| {
                    let _ = b.set_rptr_offset(600_000);
                },
                0x0D,
                None,
            ),
            (
                "C",
                |b| {
                    let _ = b.set_ctcss(885);
                },
                0x1B,
                Some(0x00),
            ),
        ];
        for (what, verb, cmd, first) in writes {
            strand_on_sub(&b, &regs);
            verb(&b);
            assert!(
                !last_acted_on_sub(&regs, cmd, first),
                "{what} landed on Main"
            );
            assert!(
                !regs.lock().unwrap().sel_sub,
                "{what}: selection back on Main"
            );
        }
        assert!(
            !last_acted_on_sub(&regs, 0x16, Some(0x42)),
            "C: the tone switch landed on Main too"
        );

        // ⛔ AND NO XIT AT ALL. The IC-9700 has no ΔTX (A7508-3EX-4 lists `21 00` and `21 01`,
        // no `21 02`), so `Z` and `U XIT` are refused before anything reaches the bus — no
        // select, no repair, no `21` frame — whichever receiver is named and wherever the
        // selection sits. `Z` used to ride the held selection onto Main's `21 00`, which on
        // this radio is the RIT offset.
        strand_on_sub(&b, &regs);
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.set_xit(250), None, "Z: refused, RPRT -11");
        assert_eq!(b.set_func("XIT", true), None, "U XIT: refused, RPRT -11");
        assert_eq!(
            b.set_func_on(ReceiverId::Sub, "XIT", true),
            None,
            "U XIT named on the Sub: refused"
        );
        assert_eq!(
            regs.lock().unwrap().log.len(),
            n,
            "an XIT put a frame on an IC-9700's bus"
        );
        // POSITIVE CONTROL: RIT rides the same register and still reaches the radio, on Main,
        // after the stranded selection is repaired — so the log above could see a frame.
        assert_eq!(b.set_rit(120), Some(true), "J still works");
        assert!(regs.lock().unwrap().log.len() > n, "J reached the bus");
        assert!(
            !last_acted_on_sub(&regs, 0x21, Some(0x00)),
            "J landed on Main"
        );
    }

    /// ⭐ THE BAND LOCK HOLDS FOR THE RECEIVE VERBS, not just the dial.
    ///
    /// The daemon serves one backend to a thread per client. During a pass the uplink is
    /// written select-Sub → write → verify → select-Main; a receive read that lands inside
    /// that window reads the SUB band and reports it as Main's. Before this step only the
    /// dial was held off by the lock — the other 17 verbs walked straight in.
    #[test]
    fn a_receive_read_never_lands_inside_another_threads_sub_window() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        plant_two_receivers(&regs);
        assert!(b.set_freq(435_640_000));
        assert_eq!(b.set_split(true, "Sub"), Some(true));

        let stop = Arc::new(AtomicBool::new(false));
        let reader = {
            let (b, stop) = (b.clone(), stop.clone());
            std::thread::spawn(move || {
                let (mut reads, mut wrong) = (0u32, Vec::new());
                while !stop.load(Ordering::Relaxed) {
                    match b.level("AF") {
                        Some(v) if v != "0.78" => wrong.push(v),
                        Some(_) => reads += 1,
                        None => {}
                    }
                }
                (reads, wrong)
            })
        };
        for _ in 0..25 {
            assert_eq!(b.set_split_freq(145_965_000), Some(true));
            // A breath between uplink writes, as a Doppler steer has: `std`'s mutex is not
            // fair, and a writer re-taking the lock back-to-back starves the reader — which
            // would make "no wrong read" true of a reader that barely read.
            std::thread::sleep(Duration::from_millis(3));
        }
        stop.store(true, Ordering::Relaxed);
        let (reads, wrong) = reader.join().unwrap();
        assert!(
            wrong.is_empty(),
            "a Main AF read served the SUB's value {} times: {wrong:?}",
            wrong.len()
        );
        // CONTROL: the reader really did read, over and over — an idle reader would pass.
        assert!(reads >= 10, "only {reads} reads raced the uplink writes");
        let landed_on_sub = regs
            .lock()
            .unwrap()
            .acted
            .iter()
            .filter(|(s, c, d)| *s && *c == 0x14 && d.first() == Some(&0x01))
            .count();
        assert_eq!(
            landed_on_sub, 0,
            "no AF read ever arrived while Sub was selected"
        );
    }

    /// ⛔ AN UNKEY NEVER WAITS ON THE BAND LOCK. PTT-off and CW-stop are what a stuck
    /// transmitter's release rests on: they name no receiver and take no lock, so a selection
    /// sequence that is slow, wedged or merely in progress cannot hold the carrier up.
    #[test]
    fn an_unkey_never_waits_on_the_band_lock() {
        for (addr, model) in [(0xA2, IcomModel::Ic9700), (0x98, IcomModel::Ic7610)] {
            let (_e, b, regs) = backend_on(addr, Some(model));
            let held = b.band(); // a selection sequence in progress, frozen in place

            let (tx, rx) = std::sync::mpsc::channel();
            {
                let b = b.clone();
                std::thread::spawn(move || {
                    let t0 = std::time::Instant::now();
                    let _ = b.set_ptt(false);
                    let _ = b.stop_morse();
                    let _ = tx.send(t0.elapsed());
                });
            }
            let took = rx
                .recv_timeout(Duration::from_millis(500))
                .unwrap_or_else(|_| {
                    panic!("{model:?}: PTT-off + CW-stop blocked behind the band lock")
                });

            // POSITIVE CONTROL: the same held guard DOES stop a verb that takes the lock, or
            // this test could not have seen a blocked unkey at all.
            let (ctx, crx) = std::sync::mpsc::channel();
            {
                let b = b.clone();
                std::thread::spawn(move || {
                    let _ = b.freq_hz();
                    let _ = ctx.send(());
                });
            }
            assert!(
                crx.recv_timeout(Duration::from_millis(500)).is_err(),
                "{model:?} control: the dial read waits on the held band lock"
            );
            drop(held);
            crx.recv_timeout(Duration::from_secs(3))
                .expect("…and proceeds the moment it is released");

            let r = regs.lock().unwrap();
            assert!(
                r.log.contains(&(0x1C, vec![0x00, 0x00])),
                "{model:?}: PTT-off on the wire"
            );
            assert!(
                r.log.contains(&(0x17, vec![0xFF])),
                "{model:?}: CW-stop on the wire"
            );
            assert!(took < Duration::from_millis(500), "{model:?}: {took:?}");
        }
    }

    /// ⛔ KEY-ON TIMING IS UNCHANGED — nothing new rides between the go and PTT-on.
    ///
    /// The tempting "receiver fix" re-asserts Main before keying, so the carrier leaves on the
    /// right band. It would put a selection round trip — and, with the selection stranded, a
    /// dial re-read — between the slot boundary and the carrier. PTT names no receiver: the
    /// RIG decides which one transmits (Main; the uplink, Sub, in satellite mode).
    #[test]
    fn nothing_new_rides_between_the_go_and_ptt_on() {
        // IC-9700 with the selection STRANDED on Sub: the one state in which a receiver-
        // correcting PTT would have had something to "repair" first.
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        assert!(b.set_freq(435_640_000));
        assert_eq!(b.set_split(true, "Sub"), Some(true));
        strand_on_sub(&b, &regs);
        let sent_by = |f: &dyn Fn()| {
            let n = regs.lock().unwrap().log.len();
            f();
            regs.lock().unwrap().log[n..].to_vec()
        };
        // Stranded, a key is REFUSED, not repaired first: nothing at all goes out for it, and
        // the unkey is the one frame it always was.
        assert_eq!(
            sent_by(&|| {
                assert!(!b.set_ptt(true));
            }),
            vec![],
            "a stranded key sends nothing"
        );
        assert_eq!(
            sent_by(&|| {
                assert_eq!(b.send_morse("CQ"), Some(false));
            }),
            vec![],
            "a stranded CAT CW sends nothing"
        );
        assert_eq!(
            sent_by(&|| {
                let _ = b.set_ptt(false);
            }),
            vec![(0x1C, vec![0x00, 0x00])]
        );
        assert!(
            regs.lock().unwrap().sel_sub,
            "none of them touched the selection"
        );
        // With Main back (a dial poll repairs it), each key is ONE frame, nothing ahead of it.
        let _ = b.freq_hz();
        assert!(!regs.lock().unwrap().sel_sub, "scene: Main back");
        assert_eq!(
            sent_by(&|| {
                let _ = b.set_ptt(true);
            }),
            vec![(0x1C, vec![0x00, 0x01])],
            "PTT-on is ONE frame"
        );
        assert_eq!(
            sent_by(&|| {
                let _ = b.send_morse("CQ");
            }),
            vec![(0x17, b"CQ".to_vec())],
            "CAT CW keys with ONE frame"
        );

        // IC-7610 — `1C` and `17` carry no band-directed mark (A7380-7EX-4 pp. 4, 9): bare.
        let (_e2, b2, regs2) = backend_on(0x98, Some(IcomModel::Ic7610));
        regs2.lock().unwrap().sel_sub = true;
        let n = regs2.lock().unwrap().log.len();
        let _ = b2.set_ptt(true);
        let _ = b2.send_morse("CQ");
        let _ = b2.stop_morse();
        let _ = b2.set_ptt(false);
        assert_eq!(
            regs2.lock().unwrap().log[n..].to_vec(),
            vec![
                (0x1C, vec![0x00, 0x01]),
                (0x17, b"CQ".to_vec()),
                (0x17, vec![0xFF]),
                (0x1C, vec![0x00, 0x00]),
            ]
        );
    }

    /// The script that drives EVERY verb this step touched, in a fixed order with fixed
    /// arguments — the input to the byte-identity test below. The attenuator and preamp are
    /// driven at the rig's own first step, so the script is legal on every model.
    fn drive_every_touched_verb(b: &CivBackend) {
        for name in [
            "STRENGTH",
            "AF",
            "RF",
            "SQL",
            "NR",
            "NB",
            "AGC",
            "ATT",
            "PREAMP",
            "RFPOWER",
            "MICGAIN",
            "COMP",
            "MONITOR_GAIN",
            "SWR",
            "ALC",
            "RFPOWER_METER_WATTS",
            "COMP_METER",
        ] {
            let _ = b.level(name);
        }
        let first = |v: Vec<u8>| v.first().map_or_else(|| "0".to_string(), u8::to_string);
        let (att, pre) = (first(b.attenuator_steps_db()), first(b.preamp_steps_db()));
        for (name, value) in [
            ("AF", "0.25"),
            ("RF", "0.50"),
            ("SQL", "0.10"),
            ("NR", "0.60"),
            ("NB", "0.40"),
            ("AGC", "2"),
            ("ATT", att.as_str()),
            ("PREAMP", pre.as_str()),
            ("RFPOWER", "0.75"),
            ("MICGAIN", "0.30"),
            ("KEYSPD", "25"),
            ("COMP", "0.20"),
            ("MONITOR_GAIN", "0.50"),
        ] {
            let _ = b.set_level(name, value);
        }
        for token in ["NB", "NR", "ANF", "MN", "COMP", "MON", "VOX", "SATMODE"] {
            let _ = b.func(token);
        }
        for (token, on) in [
            ("NB", true),
            ("NR", false),
            ("ANF", true),
            ("MN", false),
            ("COMP", true),
            ("MON", false),
            ("VOX", true),
            ("RIT", true),
            ("XIT", false),
        ] {
            let _ = b.set_func(token, on);
        }
        let _ = b.set_rit(120);
        let _ = b.set_rit(-50);
        // Transmit side.
        let _ = b.owner_transmitting();
        let _ = b.ptt();
        let _ = b.set_ptt(true);
        let _ = b.send_morse("CQ TEST CQ TEST THIS MESSAGE IS LONGER THAN ONE CHUNK");
        let _ = b.stop_morse();
        let _ = b.set_ptt(false);
        let _ = b.set_xit(250);
        let _ = b.set_xit(0);
        for shift in ["+", "-", "None"] {
            let _ = b.set_rptr_shift(shift);
        }
        let _ = b.set_rptr_offset(600_000);
        let _ = b.set_ctcss(885);
        let _ = b.set_ctcss(0);
        // The selection itself, last — it moves the fake's band.
        for vfo in ["VFOA", "VFOB", "Sub", "Main"] {
            let _ = b.set_vfo(vfo);
        }
    }

    fn hex_frames(wire: &[Vec<u8>]) -> Vec<String> {
        wire.iter()
            .map(|f| {
                f.iter()
                    .map(|b| format!("{b:02X}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect()
    }

    /// ⭐ THE BYTES AN IC-7300 PUT ON THE WIRE BEFORE THIS STEP, for every verb it touched.
    ///
    /// Captured by running [`drive_every_touched_verb`] against the tree this step started
    /// from (`046d493d`), and pasted here verbatim. The first frame is the engine's own
    /// scope-off housekeeping (`27 11 00`), sent before any verb.
    const IC7300_WIRE_BEFORE: &[&str] = &[
        "FE FE 94 E0 27 11 00 FD",
        "FE FE 94 E0 15 02 FD",
        "FE FE 94 E0 14 01 FD",
        "FE FE 94 E0 14 02 FD",
        "FE FE 94 E0 14 03 FD",
        "FE FE 94 E0 14 06 FD",
        "FE FE 94 E0 14 12 FD",
        "FE FE 94 E0 16 12 FD",
        "FE FE 94 E0 11 FD",
        "FE FE 94 E0 16 02 FD",
        "FE FE 94 E0 14 0A FD",
        "FE FE 94 E0 14 0B FD",
        "FE FE 94 E0 14 0E FD",
        "FE FE 94 E0 14 15 FD",
        "FE FE 94 E0 15 12 FD",
        "FE FE 94 E0 15 13 FD",
        "FE FE 94 E0 15 11 FD",
        "FE FE 94 E0 15 14 FD",
        "FE FE 94 E0 14 01 00 63 FD",
        "FE FE 94 E0 14 02 01 27 FD",
        "FE FE 94 E0 14 03 00 25 FD",
        "FE FE 94 E0 14 06 01 53 FD",
        "FE FE 94 E0 14 12 01 02 FD",
        "FE FE 94 E0 16 12 01 FD",
        "FE FE 94 E0 11 20 FD",
        "FE FE 94 E0 16 02 01 FD",
        "FE FE 94 E0 14 0A 01 91 FD",
        "FE FE 94 E0 14 0B 00 76 FD",
        "FE FE 94 E0 14 0C 01 15 FD",
        "FE FE 94 E0 14 0E 00 51 FD",
        "FE FE 94 E0 14 15 01 27 FD",
        "FE FE 94 E0 16 22 FD",
        "FE FE 94 E0 16 40 FD",
        "FE FE 94 E0 16 41 FD",
        "FE FE 94 E0 16 48 FD",
        "FE FE 94 E0 16 44 FD",
        "FE FE 94 E0 16 45 FD",
        "FE FE 94 E0 16 46 FD",
        "FE FE 94 E0 16 5A FD",
        "FE FE 94 E0 16 22 01 FD",
        "FE FE 94 E0 16 40 00 FD",
        "FE FE 94 E0 16 41 01 FD",
        "FE FE 94 E0 16 48 00 FD",
        "FE FE 94 E0 16 44 01 FD",
        "FE FE 94 E0 16 45 00 FD",
        "FE FE 94 E0 16 46 01 FD",
        "FE FE 94 E0 21 01 01 FD",
        "FE FE 94 E0 21 02 00 FD",
        "FE FE 94 E0 21 00 20 01 00 FD",
        "FE FE 94 E0 21 00 50 00 01 FD",
        "FE FE 94 E0 1C 00 FD",
        "FE FE 94 E0 1C 00 01 FD",
        "FE FE 94 E0 17 43 51 20 54 45 53 54 20 43 51 20 54 45 53 54 20 54 48 49 53 20 4D 45 53 53 41 47 45 20 49 FD",
        "FE FE 94 E0 17 53 20 4C 4F 4E 47 45 52 20 54 48 41 4E 20 4F 4E 45 20 43 48 55 4E 4B FD",
        "FE FE 94 E0 17 FF FD",
        "FE FE 94 E0 1C 00 00 FD",
        "FE FE 94 E0 21 00 50 02 00 FD",
        "FE FE 94 E0 21 00 00 00 00 FD",
        "FE FE 94 E0 0F 12 FD",
        "FE FE 94 E0 0F 11 FD",
        "FE FE 94 E0 0F 10 FD",
        "FE FE 94 E0 0D 00 60 00 FD",
        "FE FE 94 E0 1B 00 08 85 FD",
        "FE FE 94 E0 16 42 01 FD",
        "FE FE 94 E0 16 42 00 FD",
        "FE FE 94 E0 07 00 FD",
        "FE FE 94 E0 07 01 FD",
        "FE FE 94 E0 07 D1 FD",
        "FE FE 94 E0 07 D0 FD",
    ];

    /// `frames` as a known model gets them since a channel with no tone also switches the tone squelch
    /// off, and DTCS on a radio that has it (#748): the one place those bytes moved.
    fn with_tone_squelch_off(frames: &[&'static str], dtcs: bool) -> Vec<&'static str> {
        let mut out = Vec::new();
        for f in frames {
            out.push(*f);
            if *f == "FE FE 94 E0 16 42 00 FD" {
                out.push("FE FE 94 E0 16 43 00 FD");
                if dtcs {
                    out.push("FE FE 94 E0 16 5D 00 FD");
                }
            }
        }
        out
    }

    /// ⭐ A CHANNEL WITH NO TONE IS HEARD (#748). After a repeater with tone squelch or DTCS, the tone
    /// alone was switched off and the receiver stayed muted. Every model is sent what its CI-V
    /// reference lists and nothing else; a radio of no known model gets what it always did.
    #[test]
    fn a_channel_with_no_tone_also_switches_the_tone_squelch_off() {
        use IcomModel::*;
        let tone_frames = |b: &CivBackend, regs: &Mutex<Regs>, tenths: u32| -> Vec<Vec<u8>> {
            regs.lock().unwrap().log.clear();
            assert_eq!(b.set_ctcss(tenths), Some(true));
            let r = regs.lock().unwrap();
            // The IC-7610 names its Main band in front (`29 00`): the command behind it.
            r.log
                .iter()
                .map(|(c, d)| match c {
                    0x29 => d[1..].to_vec(),
                    _ => std::iter::once(*c).chain(d.iter().copied()).collect(),
                })
                .filter(|f: &Vec<u8>| matches!(f[0], 0x16 | 0x1B))
                .collect()
        };
        let (tone, squelch, all) = (
            vec![0x16, 0x42, 0],
            vec![0x16, 0x43, 0],
            vec![0x16, 0x5D, 0],
        );
        for model in [Ic7300, Ic7610, Ic9700, Ic705, Ic905, Ic7760, Ic7300Mk2] {
            let (_e, b, regs) = backend_on(model.default_civ_addr(), Some(model));
            let mut want = vec![tone.clone(), squelch.clone()];
            if matches!(model, Ic9700 | Ic705 | Ic905) {
                want.push(all.clone());
            }
            assert_eq!(tone_frames(&b, &regs, 0), want, "{model:?}");
            // CONTROL: a channel with a tone is sent what it always was.
            assert_eq!(
                tone_frames(&b, &regs, 885),
                [vec![0x1B, 0x00, 0x08, 0x85], vec![0x16, 0x42, 1]],
                "{model:?}"
            );
        }
        // One that refuses the combined setting has DTCS switched off by itself, and nothing is refused.
        let (_e, b, regs) = backend_on(0xA2, Some(Ic9700));
        regs.lock().unwrap().nak_tone_mode = true;
        assert_eq!(
            tone_frames(&b, &regs, 0),
            [tone.clone(), squelch, all, vec![0x16, 0x4B, 0]]
        );
        let (_e, b, regs) = backend_on(0x94, None);
        assert_eq!(tone_frames(&b, &regs, 0), [tone], "no known model");
    }

    /// ⛔ SINGLE-RECEIVER RIGS SEE BYTE-IDENTICAL CI-V. The IC-7300 and IC-705 have one
    /// receiver; the IC-905 and a build with no model are not offered a Sub either (the
    /// capability table has no vendor statement for them — UNKNOWN, which is not a "no",
    /// and not an offer). None of them may see one new, moved or re-worded byte.
    #[test]
    fn single_receiver_rigs_see_byte_identical_ci_v_across_every_touched_verb() {
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        regs.lock().unwrap().no_satmode = true; // a real 7300 NAKs `16 5A`
        drive_every_touched_verb(&b);
        // The Po meter (`15 11`) is asked only where its watts are known, and on the IC-7300,
        // the IC-905 and an unknown model that takes the dial, which this script never reads
        // (`the_po_meter_reads_watts_on_the_radios_own_scale`). The IC-705's needs no band.
        let without_po = |frames: &[&'static str]| -> Vec<&'static str> {
            frames
                .iter()
                .copied()
                .filter(|f| !f.ends_with(" 15 11 FD"))
                .collect()
        };
        let got = hex_frames(&regs.lock().unwrap().wire);
        assert_eq!(
            got,
            without_po(&with_tone_squelch_off(IC7300_WIRE_BEFORE, false)),
            "IC-7300 bytes moved"
        );
        assert_eq!(b.attenuator_steps_db(), vec![20]);
        assert_eq!(b.preamp_steps_db(), vec![1, 2]);

        // IC-705: the same rig family and step lists — the same frames at its own address.
        let at = |addr: u8, frames: &[&str]| -> Vec<String> {
            frames
                .iter()
                .map(|f| {
                    let mut bytes: Vec<String> = f.split(' ').map(str::to_string).collect();
                    bytes[2] = format!("{addr:02X}");
                    bytes.join(" ")
                })
                .collect()
        };
        let (_e, b, regs) = backend_on(0xA4, Some(IcomModel::Ic705));
        regs.lock().unwrap().no_satmode = true;
        drive_every_touched_verb(&b);
        assert_eq!(
            hex_frames(&regs.lock().unwrap().wire),
            at(0xA4, &with_tone_squelch_off(IC7300_WIRE_BEFORE, true)),
            "IC-705 bytes moved"
        );

        // IC-905 and an unknown model: no step list, so no attenuator/preamp frame at all
        // (see `an_unknown_model_offers_no_attenuator_or_preamp_at_all`) — every other
        // frame exactly as the 7300's.
        let no_pads: Vec<&str> = IC7300_WIRE_BEFORE
            .iter()
            .copied()
            .filter(|f| {
                let b: Vec<&str> = f.split(' ').collect();
                !(b[4] == "11" || (b[4] == "16" && b[5] == "02"))
            })
            .collect();
        for (addr, model) in [(0xACu8, Some(IcomModel::Ic905)), (0x94, None)] {
            let (_e, b, regs) = backend_on(addr, model);
            regs.lock().unwrap().no_satmode = true;
            drive_every_touched_verb(&b);
            assert_eq!(
                hex_frames(&regs.lock().unwrap().wire),
                at(
                    addr,
                    &without_po(&match model {
                        Some(_) => with_tone_squelch_off(&no_pads, true),
                        None => no_pads.clone(),
                    })
                ),
                "{model:?} bytes moved"
            );
        }

        // ⚠️ POSITIVE CONTROL — the capture can SEE a routing change. The same script on the
        // IC-7610, whose receive verbs now name Main by command `29`, must put band-directed
        // frames on the wire. Were this to find none, a byte comparison that "passed" above
        // would prove nothing about routing at all.
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        drive_every_touched_verb(&b);
        let directed = regs
            .lock()
            .unwrap()
            .log
            .iter()
            .filter(|(c, d)| *c == 0x29 && d.first() == Some(&0x00))
            .count();
        assert!(
            directed > 0,
            "the IC-7610 run carried no `29 00` frame at all"
        );
    }

    /// ⭐ A CALLER CAN NAME THE SUB — and the selection comes back where it was.
    ///
    /// No rigctld client can name a receiver yet (the daemon answers `\chk_vfo` with 0, so no
    /// verb carries a VFO argument); the engine step of this programme is the first caller.
    /// This pins what that caller will get: on the IC-7610 `29 01` and no select at all; on
    /// the IC-9700 select Sub → command → select Main, under the band lock.
    #[test]
    fn a_sub_named_command_reaches_the_sub_and_hands_the_selection_back() {
        // IC-7610, Main selected at the panel: the Sub is named on the wire.
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        plant_two_receivers(&regs);
        assert_eq!(b.level_on(ReceiverId::Sub, "AF").as_deref(), Some("0.20"));
        assert_eq!(
            b.level_on(ReceiverId::Sub, "STRENGTH").as_deref(),
            Some("-27")
        );
        assert_eq!(b.func_on(ReceiverId::Sub, "NR"), Some(true));
        assert_eq!(b.set_level_on(ReceiverId::Sub, "AF", "0.50"), Some(true));
        assert_eq!(b.set_ctcss_on(ReceiverId::Sub, 885), Some(true));
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.sub_levels.get(&0x01), Some(&127), "Sub's AF moved");
            assert_eq!(r.levels.get(&0x01), Some(&200), "Main's AF did not");
            assert!(
                r.log.contains(&(0x29, vec![0x01, 0x14, 0x01])),
                "`29 01 14 01` on the wire"
            );
            assert!(
                !r.log.iter().any(|(c, _)| *c == 0x07),
                "no select at all: {:02x?}",
                r.log
            );
            assert!(!r.sel_sub, "Main still selected");
        }
        assert!(
            last_acted_on_sub(&regs, 0x1B, Some(0x00)),
            "the tone went to the Sub"
        );

        // IC-9700: no band-directed form, so the Sub is SELECTED for the command — and the
        // selection handed back to Main, where the broker keeps it.
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        plant_two_receivers(&regs);
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.level_on(ReceiverId::Sub, "AF").as_deref(), Some("0.20"));
        {
            let r = regs.lock().unwrap();
            assert!(!r.sel_sub, "the selection was handed back to Main");
            let sent: Vec<_> = r.log[n..].iter().map(|(c, d)| (*c, d.clone())).collect();
            assert_eq!(
                sent,
                vec![
                    (0x07, vec![0xD1]),
                    (0x14, vec![0x01]),
                    (0x07, vec![0xD0]),
                    (0x03, vec![]), // the dial re-read after the restore
                ],
                "select Sub, the read, select Main — in that order"
            );
        }
        assert!(
            last_acted_on_sub(&regs, 0x14, Some(0x01)),
            "the AF read happened on Sub"
        );

        // ⚠️ A REFUSED RESTORE is a failed exchange, and it is REMEMBERED: the next Main
        // command re-asserts Main first instead of reading the Sub as Main's.
        regs.lock().unwrap().nak_main_select = 1;
        assert_eq!(
            b.level_on(ReceiverId::Sub, "AF"),
            None,
            "restore refused → no reading"
        );
        assert!(regs.lock().unwrap().sel_sub, "scene: stranded on Sub");
        assert_eq!(
            b.level("AF").as_deref(),
            Some("0.78"),
            "the next Main read is Main's"
        );
        assert!(
            !regs.lock().unwrap().sel_sub,
            "…because it put the selection back first"
        );
    }

    /// ⭐ THE PROTOCOL DOOR: `L Sub <level> <value>` through the daemon's own dispatcher reaches
    /// the Sub and only the Sub. This is the path the cockpit's Sub controls ride (Nexus's own
    /// `Rig` client speaks it), so it is pinned end to end here: text in, bytes on the wire,
    /// which band's register moved.
    #[test]
    fn a_sub_level_by_protocol_lands_on_the_sub_and_nowhere_else() {
        use crate::rigctld_server::{handle_command, Handled};
        let send = |b: &CivBackend, line: &str| match handle_command(line, b) {
            Handled::Reply(r) => r,
            Handled::Close => panic!("{line}: closed"),
        };
        // IC-7610: `29 01` names the Sub on the wire; nothing is selected.
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        plant_two_receivers(&regs);
        assert_eq!(send(&b, "L Sub RF 0.500"), "RPRT 0\n");
        assert_eq!(send(&b, "L Sub AF 0.250"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.sub_levels.get(&0x02), Some(&127), "the Sub's RF moved");
            assert_eq!(r.sub_levels.get(&0x01), Some(&63), "the Sub's AF moved");
            assert_eq!(r.levels.get(&0x02), Some(&180), "Main's RF did not");
            assert_eq!(r.levels.get(&0x01), Some(&200), "Main's AF did not");
            assert!(!r.log.iter().any(|(c, _)| *c == 0x07), "no select at all");
            assert!(!r.sel_sub);
        }
        // IC-9700: no band-directed form — the Sub is selected for the write and handed back.
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        plant_two_receivers(&regs);
        assert_eq!(send(&b, "L Sub RF 0.500"), "RPRT 0\n");
        {
            let r = regs.lock().unwrap();
            assert_eq!(r.sub_levels.get(&0x02), Some(&127), "the Sub's RF moved");
            assert_eq!(r.levels.get(&0x02), Some(&180), "Main's RF did not");
            assert!(!r.sel_sub, "the selection was handed back to Main");
        }
        assert!(
            last_acted_on_sub(&regs, 0x14, Some(0x02)),
            "the RF write acted on Sub"
        );
        // CONTROL: the unqualified verb on the same radio is Main's, as it always was.
        assert_eq!(send(&b, "L RF 0.250"), "RPRT 0\n");
        assert_eq!(
            regs.lock().unwrap().levels.get(&0x02),
            Some(&63),
            "Main's RF"
        );
        assert_eq!(
            regs.lock().unwrap().sub_levels.get(&0x02),
            Some(&127),
            "Sub untouched"
        );

        // One receiver: there is no Sub to name. Refused, and nothing reaches the radio.
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        let n = regs.lock().unwrap().log.len();
        assert_eq!(send(&b, "L Sub AF 0.500"), "RPRT -1\n");
        assert_eq!(regs.lock().unwrap().log.len(), n, "IC-7300: nothing sent");
    }

    /// ⭐ IC-7610 SUB READ-BACK — BY NAME, NOTHING SELECTED. The dial and mode by `25 01` /
    /// `26 01`, the S-meter and the levels by `29 01 …` (A7380-7EX-4 pp. 9, 13), with Main
    /// selected at the panel and with Sub selected there: the selection never moves, and every
    /// value is the Sub's register, none Main's.
    #[test]
    fn an_ic7610_sub_is_read_by_name_and_nothing_is_selected() {
        for panel_on_sub in [false, true] {
            let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
            plant_two_receivers(&regs);
            {
                let mut r = regs.lock().unwrap();
                r.sub_hz = 7_100_000;
                r.sub_mode = 0x00; // LSB
                r.sel_sub = panel_on_sub;
            }
            assert_eq!(b.sub_read_route(), Some(SubReadRoute::Live));
            let n = regs.lock().unwrap().log.len();
            let got = b.read_sub(&SubItem::ALL).expect("the IC-7610 has a Sub");
            assert_eq!(
                got,
                SubReading {
                    dial_hz: Some(7_100_000),
                    mode: Some("LSB".into()),
                    smeter_db: Some(commands::smeter_db_rel_s9(60).round() as i32),
                    rf_gain: Some(30.0 / 255.0),
                    af_gain: Some(50.0 / 255.0),
                    squelch: Some(240.0 / 255.0),
                },
                "panel on Sub: {panel_on_sub}"
            );
            let r = regs.lock().unwrap();
            assert_eq!(
                r.log[n..].to_vec(),
                vec![
                    (0x25, vec![0x01]),
                    (0x26, vec![0x01]),
                    (0x29, vec![0x01, 0x15, 0x02]),
                    (0x29, vec![0x01, 0x14, 0x02]),
                    (0x29, vec![0x01, 0x14, 0x01]),
                    (0x29, vec![0x01, 0x14, 0x03]),
                ],
                "every frame names the Sub; no select"
            );
            assert_eq!(
                r.sel_sub, panel_on_sub,
                "the panel's selection is where it was"
            );
        }
    }

    /// The Sub's DATA byte is shown: `26 01` names D1 → PKTUSB.
    #[test]
    fn an_ic7610_sub_in_a_data_mode_reads_as_pkt() {
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        {
            let mut r = regs.lock().unwrap();
            r.sub_mode = 0x01; // USB
            r.data_mode = true;
        }
        assert_eq!(
            b.read_sub(&SubItem::ALL).unwrap().mode.as_deref(),
            Some("PKTUSB")
        );
    }

    /// ⭐ IC-9700 SUB READ-BACK — ONE WINDOW, AND MAIN IS ALWAYS HANDED BACK.
    ///
    /// No band-directed form (A7508-3EX-4 stops at `28`), so the Sub is SELECTED for one window:
    /// select Sub, dial, mode, S-meter, RF gain, select Main, and the dial re-read that puts
    /// Main's frequency back in the cache. The AF and squelch are not read: no vendor statement
    /// gives the 9700's Sub its own audio stage (D7).
    ///
    /// ⛔ THEN EVERY FAULT THE WINDOW CAN MEET — the reads unanswered, the Sub select lost after
    /// it landed, the hand-back refused once — and after each one the selection is MAIN, so the
    /// transmitter keys on the receiver the licence gate judged. Main's own dial and mode then
    /// read as Main's, not the Sub's.
    #[test]
    fn an_ic9700_sub_is_read_in_one_window_and_main_is_always_handed_back() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        plant_two_receivers(&regs);
        assert_eq!(b.sub_read_route(), Some(SubReadRoute::OnRequest));
        let n = regs.lock().unwrap().log.len();
        let got = b.read_sub(&SubItem::ALL).expect("the IC-9700 has a Sub");
        assert_eq!(
            got,
            SubReading {
                dial_hz: Some(435_000_000),
                mode: Some("FM".into()),
                smeter_db: Some(commands::smeter_db_rel_s9(60).round() as i32),
                rf_gain: Some(30.0 / 255.0),
                af_gain: None,
                squelch: None,
            }
        );
        {
            let r = regs.lock().unwrap();
            assert_eq!(
                r.log[n..].to_vec(),
                vec![
                    (0x07, vec![0xD1]),
                    (0x03, vec![]),
                    (0x04, vec![]),
                    (0x15, vec![0x02]),
                    (0x14, vec![0x02]),
                    (0x07, vec![0xD0]),
                    (0x03, vec![]),
                ],
                "select Sub, the reads, select Main, Main's dial again"
            );
            assert!(!r.sel_sub, "Main selected");
        }
        assert_eq!(b.freq_hz(), 145_000_000, "Main's dial is Main's");
        assert_eq!(b.mode().0, "USB", "Main's mode is Main's");

        type Fault = fn(&mut Regs);
        let faults: [(&str, Fault, bool); 4] = [
            ("every read unanswered", |r| r.drop_sub_reads = 4, true),
            (
                "the Sub select lost after it landed",
                |r| r.drop_sub_select = 1,
                false,
            ),
            (
                "the hand-back refused once",
                |r| r.nak_main_select = 1,
                false,
            ),
            ("the Sub's dial read lost", |r| r.drop_sub_reads = 1, true),
        ];
        for (what, fault, answers) in faults {
            let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
            fault(&mut regs.lock().unwrap());
            let got = b.read_sub(&SubItem::ALL);
            assert_eq!(got.is_some(), answers, "{what}: {got:?}");
            if let Some(r) = got {
                assert_eq!(r.dial_hz, None, "{what}: no reading invented");
            }
            assert!(!regs.lock().unwrap().sel_sub, "{what}: left on SUB");
            regs.lock().unwrap().drop_sub_reads = 0;
            assert_eq!(b.freq_hz(), 145_000_000, "{what}: Main's dial");
        }
    }

    /// ⛔ A WINDOW CUT SHORT LEAVES THE RADIO ON SUB, AND THE NEXT DAEMON CANNOT TELL. A cable
    /// pull, a port close or the app quitting after `07 D1` landed: the new IC-9700 backend
    /// puts Main back before anything that depends on the selection — Main's dial write here —
    /// and before a key.
    #[test]
    fn a_fresh_ic9700_backend_puts_main_back_before_any_dial_write_or_key() {
        let (_e, b, regs) = fresh_backend_on(0xA2, Some(IcomModel::Ic9700));
        regs.lock().unwrap().sel_sub = true; // the radio as a cut window left it
        regs.lock().unwrap().ack_ptt = true;
        let n = regs.lock().unwrap().log.len();
        assert!(b.set_freq(145_500_000));
        assert!(b.set_ptt(true));
        let r = regs.lock().unwrap();
        let after = &r.log[n..];
        assert_eq!(
            after.first(),
            Some(&(0x07, vec![0xD0])),
            "Main asserted first: {after:02x?}"
        );
        assert!(!r.sel_sub, "Main is selected");
        assert!(
            after.contains(&(0x1C, vec![0x00, 0x01])),
            "…and then it keys"
        );
        drop(r);
        // A one-receiver radio starts exactly as it always did: no select at all.
        let (_e, b, regs) = fresh_backend_on(0x94, Some(IcomModel::Ic7300));
        let n = regs.lock().unwrap().log.len();
        assert!(b.set_freq(14_074_000));
        assert!(
            !regs.lock().unwrap().log[n..].iter().any(|f| f.0 == 0x07),
            "IC-7300: no select"
        );
    }

    /// ⛔ A KEY WAITS FOR MAIN: while the radio keeps refusing the hand-back, a key is refused
    /// with nothing on the wire, and an unkey still goes out. Once Main is back, keys go again.
    #[test]
    fn no_key_goes_out_while_the_selection_is_stranded_on_sub() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz(); // settled on Main
        regs.lock().unwrap().ack_ptt = true;
        regs.lock().unwrap().nak_main_select = 100;
        assert_eq!(b.read_sub(&SubItem::ALL), None);
        assert!(regs.lock().unwrap().sel_sub, "scene: stranded on Sub");
        assert!(b.selection_stranded());
        let n = regs.lock().unwrap().log.len();
        assert!(!b.set_ptt(true), "the key is refused");
        assert!(b.set_ptt(false), "an unkey is never refused");
        {
            let r = regs.lock().unwrap();
            let after = &r.log[n..];
            assert!(
                !after.contains(&(0x1C, vec![0x00, 0x01])),
                "no key on the wire with Sub selected: {after:02x?}"
            );
            assert!(
                after.contains(&(0x1C, vec![0x00, 0x00])),
                "the unkey went out"
            );
        }
        regs.lock().unwrap().nak_main_select = 0;
        let _ = b.freq_hz(); // the next poll puts Main back
        assert!(!regs.lock().unwrap().sel_sub);
        assert!(!b.selection_stranded());
        assert!(b.set_ptt(true), "keys go again with Main back");
    }

    /// ⛔ A QUIET RADIO ENDS THE WINDOW AT ITS FIRST UNANSWERED READ: nothing more is asked of
    /// the Sub, and the selection goes back at once — one deadline on Sub, not one per read.
    #[test]
    fn a_sub_window_ends_at_the_first_read_the_radio_does_not_answer() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        regs.lock().unwrap().drop_sub_reads = 4;
        let n = regs.lock().unwrap().log.len();
        let got = b.read_sub(&SubItem::ALL).expect("Main is back");
        assert_eq!(got, SubReading::default(), "nothing invented");
        let r = regs.lock().unwrap();
        let after = &r.log[n..];
        let sel = after.iter().position(|f| *f == (0x07, vec![0xD1])).unwrap();
        let back = after.iter().position(|f| *f == (0x07, vec![0xD0])).unwrap();
        assert_eq!(back - sel, 2, "one read inside the window: {after:02x?}");
        assert!(!r.sel_sub);
    }

    /// ⛔ A DAEMON TORN DOWN WITH THE SELECTION STRANDED hands it back after the key-up.
    #[test]
    fn a_daemon_torn_down_while_stranded_hands_main_back_after_the_key_up() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0xA2, 0, 1, Some(IcomModel::Ic9700)).unwrap();
        await_housekeeping(&regs);
        regs.lock().unwrap().nak_main_select = 2;
        assert_eq!(d.read_sub(&SubItem::ALL), None);
        assert!(d.selection_stranded(), "scene: stranded");
        let n = regs.lock().unwrap().log.len();
        drop(d);
        let r = regs.lock().unwrap();
        let after = &r.log[n..];
        let up = after.iter().position(|f| *f == (0x1C, vec![0x00, 0x00]));
        let main = after.iter().position(|f| *f == (0x07, vec![0xD0]));
        assert!(up.is_some() && main.is_some() && up < main, "{after:02x?}");
        assert!(!r.sel_sub, "Main is selected");
    }

    /// ⛔ A KEY FROM ANOTHER CLIENT OF THE DAEMON INSIDE A SUB WINDOW IS REFUSED, NOTHING SENT.
    /// WSJT-X or a logger on Nexus's CAT port keys on its own thread, which takes no band lock;
    /// the window counts as a stranded selection from just before `07 D1` until Main is back.
    /// An unkey still goes out inside it, and keys go again once the window has handed back.
    #[test]
    fn a_key_from_another_client_inside_a_sub_window_is_refused_and_an_unkey_still_passes() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz(); // settled on Main
        regs.lock().unwrap().ack_ptt = true;
        // One unanswered read holds the window open for a deadline.
        regs.lock().unwrap().drop_sub_reads = 1;
        let n = regs.lock().unwrap().log.len();
        let reader = {
            let b = Arc::clone(&b);
            std::thread::spawn(move || b.read_sub(&SubItem::ALL))
        };
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while !regs.lock().unwrap().log[n..].contains(&(0x07, vec![0xD1])) {
            assert!(
                std::time::Instant::now() < deadline,
                "the window never opened"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(
            regs.lock().unwrap().sel_sub,
            "scene: Sub selected, the window open"
        );
        assert!(!b.set_ptt(true), "a key inside the window is refused");
        assert!(b.set_ptt(false), "an unkey inside the window still passes");
        let _ = reader.join().unwrap();
        {
            let r = regs.lock().unwrap();
            let after = &r.log[n..];
            assert!(
                !after.contains(&(0x1C, vec![0x00, 0x01])),
                "no key on the wire with Sub selected: {after:02x?}"
            );
            assert!(
                after.contains(&(0x1C, vec![0x00, 0x00])),
                "the unkey went out: {after:02x?}"
            );
            assert!(!r.sel_sub, "Main handed back");
        }
        assert!(!b.selection_stranded(), "Main back, nothing stranded");
        assert!(b.set_ptt(true), "keys go again once Main is back");
    }

    /// ⛔ A FRESH IC-9700 BACKEND REFUSES A KEY BEFORE ITS FIRST POLL, nothing on the wire: a
    /// window cut short may have left the radio on Sub, and only the first selection-dependent
    /// verb puts Main back. An unkey still goes out.
    #[test]
    fn a_fresh_ic9700_backend_refuses_a_key_before_its_first_poll_with_nothing_sent() {
        let (_e, b, regs) = fresh_backend_on(0xA2, Some(IcomModel::Ic9700));
        regs.lock().unwrap().sel_sub = true; // the radio as a cut window left it
        regs.lock().unwrap().ack_ptt = true;
        let n = regs.lock().unwrap().log.len();
        assert!(!b.set_ptt(true), "the key is refused");
        assert_eq!(b.send_morse("CQ"), Some(false), "CAT CW is refused");
        assert_eq!(
            regs.lock().unwrap().log[n..].to_vec(),
            Vec::<(u8, Vec<u8>)>::new(),
            "nothing sent for either"
        );
        assert!(b.set_ptt(false), "an unkey is never refused");
        assert!(regs.lock().unwrap().sel_sub, "nothing moved the selection");
    }

    /// A hand-back the radio does not answer at all (a radio gone dead inside the window) is not
    /// tried again at once: that would only hold the loop, and a Stop behind it, one more
    /// deadline. The selection stays stranded, so keys stay refused. A REFUSED hand-back is still
    /// tried again at once.
    #[test]
    fn a_hand_back_the_radio_does_not_answer_is_not_tried_again_at_once() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        regs.lock().unwrap().drop_sub_reads = 4;
        regs.lock().unwrap().drop_main_select = 1;
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.read_sub(&SubItem::ALL), None);
        assert_eq!(
            regs.lock().unwrap().log[n..]
                .iter()
                .filter(|f| **f == (0x07, vec![0xD0]))
                .count(),
            1,
            "only the window's own hand-back"
        );
        assert!(b.selection_stranded(), "still stranded: keys stay refused");
        assert!(!b.set_ptt(true));
        // The next verb puts Main back; then a refused hand-back gets its second try at once.
        let _ = b.freq_hz();
        assert!(!b.selection_stranded());
        regs.lock().unwrap().drop_sub_reads = 0;
        regs.lock().unwrap().nak_main_select = 1;
        let n = regs.lock().unwrap().log.len();
        let _ = b.read_sub(&SubItem::ALL);
        assert_eq!(
            regs.lock().unwrap().log[n..]
                .iter()
                .filter(|f| **f == (0x07, vec![0xD0]))
                .count(),
            2,
            "a refused hand-back is tried again"
        );
        assert!(!regs.lock().unwrap().sel_sub, "Main back");
    }

    /// Scan the wire as the radio received it: (keys that went out with Sub selected, Sub selects
    /// that went out while the radio was keyed).
    fn keys_and_windows_overlapping(regs: &Arc<Mutex<Regs>>) -> (usize, usize) {
        let (mut sub, mut keyed) = (false, false);
        let (mut keys_on_sub, mut selects_keyed) = (0, 0);
        for f in &regs.lock().unwrap().log {
            match (f.0, f.1.as_slice()) {
                (0x07, [0xD1]) => {
                    selects_keyed += usize::from(keyed);
                    sub = true;
                }
                (0x07, [0xD0]) => sub = false,
                (0x1C, [0x00, 0x01]) => {
                    keys_on_sub += usize::from(sub);
                    keyed = true;
                }
                (0x1C, [0x00, 0x00]) => keyed = false,
                _ => {}
            }
        }
        (keys_on_sub, selects_keyed)
    }

    /// ⛔ A Stop TX that comes while a key or a CW word waits its turn on the bus keeps it off the
    /// air: here behind a command the radio never answers. An unkey goes out whatever was pressed,
    /// and a press after the stop keys.
    #[test]
    fn a_stop_keeps_a_key_waiting_for_the_bus_off() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz(); // settled on Main
        regs.lock().unwrap().ack_ptt = true;
        let n = regs.lock().unwrap().log.len();
        let keyed = |regs: &Mutex<Regs>| {
            regs.lock().unwrap().log[n..]
                .iter()
                .filter(|(c, d)| *c == 0x17 || (*c == 0x1C && d == &[0x00, 0x01]))
                .count()
        };
        for cw in [false, true] {
            let stop = tempo_app::engine::StopTx::default();
            *b.stop_tx.lock().unwrap() = Some(stop.clone());
            regs.lock().unwrap().drop_ptt_writes = 1;
            std::thread::scope(|s| {
                s.spawn(|| b.set_ptt(false));
                std::thread::sleep(Duration::from_millis(30));
                let key = s.spawn(|| match cw {
                    true => b.send_morse("CQ TEST") == Some(true),
                    false => b.set_ptt(true),
                });
                std::thread::sleep(Duration::from_millis(30));
                stop.press();
                assert!(!key.join().unwrap(), "cw {cw}: refused");
            });
            assert_eq!(keyed(&regs), 0, "cw {cw}");
            assert!(b.set_ptt(false), "the unkey goes");
        }
        *b.stop_tx.lock().unwrap() = Some(Default::default());
        assert!(b.set_ptt(true));
        assert_eq!(keyed(&regs), 1);
    }

    /// ⛔ Nor does a key or a CW word go to a radio no longer in use; its unkey still does.
    #[test]
    fn nothing_keys_an_icom_no_longer_in_use() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz(); // settled on Main
        regs.lock().unwrap().ack_ptt = true;
        let n = regs.lock().unwrap().log.len();
        let left = crate::rig::tests::stops_of_a_radio_left();
        *b.stop_tx.lock().unwrap() = Some(left.clone());
        assert!(!b.set_ptt(true));
        assert_ne!(b.send_morse("CQ TEST"), Some(true));
        assert!(!regs.lock().unwrap().log[n..]
            .iter()
            .any(|(c, d)| *c == 0x17 || (*c == 0x1C && d == &[0x00, 0x01])));
        assert!(b.set_ptt(false), "the unkey goes");
        // Watched from here on: another program may key it.
        *b.stop_tx.lock().unwrap() = Some(left.for_any_radio());
        assert!(b.set_ptt(true));
    }

    /// ⛔ NO SUB WINDOW OPENS WHILE ANOTHER CLIENT OF THE DAEMON HOLDS A KEY. WSJT-X or a logger on
    /// Nexus's CAT port keys on its own thread; a Read (or a Sub-level write) pressed during its
    /// over must not move the selection under the carrier. Nothing is sent for the refused
    /// window, and once the key is released the window opens as before.
    #[test]
    fn no_sub_window_opens_while_another_client_holds_a_key() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz(); // settled on Main
        regs.lock().unwrap().ack_ptt = true;
        assert!(b.set_ptt(true), "another client keys");
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.read_sub(&SubItem::ALL), None, "the window is refused");
        assert_ne!(
            b.set_level_on(ReceiverId::Sub, "AF", "0.50"),
            Some(true),
            "a Sub-level write is refused too"
        );
        {
            let r = regs.lock().unwrap();
            assert_eq!(
                r.log[n..].to_vec(),
                Vec::<(u8, Vec<u8>)>::new(),
                "nothing sent for either"
            );
            assert!(!r.sel_sub, "the selection never moved");
        }
        assert!(b.set_ptt(false), "the unkey is never held up");
        assert!(
            b.read_sub(&SubItem::ALL).is_some(),
            "keys up: the window opens"
        );
        assert_eq!(keys_and_windows_overlapping(&regs), (0, 0));
        // An unkey the radio never answered may have left it keyed: no window until one lands.
        assert!(b.set_ptt(true));
        regs.lock().unwrap().drop_ptt_writes = 1;
        assert!(!b.set_ptt(false), "scene: the unkey went unanswered");
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.read_sub(&SubItem::ALL), None, "still refused");
        assert!(!regs.lock().unwrap().log[n..].contains(&(0x07, vec![0xD1])));
        assert!(b.set_ptt(false), "a confirmed unkey…");
        assert!(b.read_sub(&SubItem::ALL).is_some(), "…lets the window open");
    }

    /// ⛔ A KEY AND A SUB WINDOW NEVER OVERLAP ON THE WIRE, WHICHEVER COMES FIRST: one thread opens
    /// windows back to back while another keys and unkeys as fast as the radio answers. No key
    /// may go out between `07 D1` and `07 D0`, and no `07 D1` while keyed. Bounded: it stops
    /// after a fixed time, and proves both sides got through.
    #[test]
    fn a_key_and_a_sub_window_never_overlap_under_load() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        regs.lock().unwrap().ack_ptt = true;
        let stop = Arc::new(AtomicBool::new(false));
        let windows = {
            let (b, stop) = (Arc::clone(&b), Arc::clone(&stop));
            std::thread::spawn(move || {
                let mut n = 0usize;
                while !stop.load(Ordering::SeqCst) {
                    n += usize::from(b.read_sub(&[SubItem::Dial]).is_some());
                }
                n
            })
        };
        let keys = {
            let (b, stop) = (Arc::clone(&b), Arc::clone(&stop));
            std::thread::spawn(move || {
                let mut n = 0usize;
                while !stop.load(Ordering::SeqCst) {
                    n += usize::from(b.set_ptt(true));
                    assert!(b.set_ptt(false), "an unkey always goes");
                }
                n
            })
        };
        std::thread::sleep(Duration::from_secs(3));
        stop.store(true, Ordering::SeqCst);
        let (windows, keys) = (windows.join().unwrap(), keys.join().unwrap());
        assert!(
            windows > 0 && keys > 0,
            "both sides ran: {windows} windows, {keys} keys"
        );
        assert_eq!(
            keys_and_windows_overlapping(&regs),
            (0, 0),
            "(keys with Sub selected, selects while keyed) over {windows} windows, {keys} keys"
        );
        assert!(!regs.lock().unwrap().sel_sub, "Main at the end");
    }

    /// ⛔ THE GATE ITSELF: a key (CAT, a line, a CAT CW send) and a Sub window never hold it at
    /// once, whichever claims first, and a release is never refused. The concurrent half hammers
    /// it from three threads and watches for any moment both sides are inside.
    #[test]
    fn a_key_and_a_sub_window_never_both_hold_the_gate() {
        use std::sync::atomic::AtomicUsize;
        let g = Arc::new(TxGate::new(false));
        assert!(g.try_cat_key());
        assert!(g.try_cat_key(), "a second T 1 on the same connection");
        assert!(!g.try_open_window(), "keyed: no window");
        g.release_cat_key();
        assert!(g.try_open_window(), "released: the window opens");
        assert!(!g.try_cat_key() && !g.try_key(TxGate::RIG_KEY) && !g.try_cw());
        g.release_cat_key(); // an unkey inside a window: never refused, changes nothing
        assert!(g.stranded());
        g.set_stranded(false);
        assert!(g.try_cw());
        assert!(!g.try_open_window(), "a CW send under way: no window");
        g.cw_done();
        assert!(!g.key_held() && !g.stranded(), "all let go");

        let g = Arc::new(TxGate::new(false));
        let inside = Arc::new([AtomicUsize::new(0), AtomicUsize::new(0)]); // [keys, windows]
        let overlaps = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let claims = Arc::new(AtomicUsize::new(0));
        // `bit` 0 on a key side is a daemon connection's CAT key.
        let side = |is_window: bool, bit: u32| {
            let (g, inside, overlaps, stop, claims) = (
                Arc::clone(&g),
                Arc::clone(&inside),
                Arc::clone(&overlaps),
                Arc::clone(&stop),
                Arc::clone(&claims),
            );
            std::thread::spawn(move || {
                let (mine, theirs) = if is_window { (1, 0) } else { (0, 1) };
                while !stop.load(Ordering::SeqCst) {
                    let got = if is_window {
                        g.try_open_window()
                    } else if bit == 0 {
                        g.try_cat_key()
                    } else {
                        g.try_key(bit)
                    };
                    if !got {
                        continue;
                    }
                    claims.fetch_add(1, Ordering::SeqCst);
                    inside[mine].fetch_add(1, Ordering::SeqCst);
                    if inside[theirs].load(Ordering::SeqCst) > 0 {
                        overlaps.fetch_add(1, Ordering::SeqCst);
                    }
                    inside[mine].fetch_sub(1, Ordering::SeqCst);
                    if is_window {
                        g.set_stranded(false);
                    } else if bit == 0 {
                        g.release_cat_key();
                    } else {
                        g.release(bit);
                    }
                }
            })
        };
        let threads = [side(true, 0), side(false, 0), side(false, TxGate::RIG_KEY)];
        std::thread::sleep(Duration::from_secs(1));
        stop.store(true, Ordering::SeqCst);
        for t in threads {
            t.join().unwrap();
        }
        assert!(claims.load(Ordering::SeqCst) > 0, "the gate was claimed");
        assert_eq!(
            overlaps.load(Ordering::SeqCst),
            0,
            "a key and a window overlapped"
        );
    }

    thread_local! {
        /// A step a test runs inside `try_set_ptt`, on the unkeying connection's own thread,
        /// between the radio's answer and the release: where another connection's key can land on
        /// a real bus.
        static BEFORE_CAT_RELEASE: std::cell::RefCell<Option<Box<dyn FnOnce()>>> =
            const { std::cell::RefCell::new(None) };
    }

    pub(super) fn before_cat_release() {
        if let Some(step) = BEFORE_CAT_RELEASE.with(|s| s.borrow_mut().take()) {
            step();
        }
    }

    type ConnJob = Box<dyn FnOnce() -> bool + Send>;

    /// One daemon connection: a thread of its own, as `serve_connection` runs each client, that
    /// runs what it is told in order. Dropping it ends the thread, as a client that hangs up.
    struct Conn {
        jobs: Option<std::sync::mpsc::Sender<(ConnJob, std::sync::mpsc::Sender<bool>)>>,
        thread: Option<std::thread::JoinHandle<()>>,
    }

    impl Conn {
        fn new() -> Self {
            let (jobs, rx) = std::sync::mpsc::channel::<(ConnJob, std::sync::mpsc::Sender<bool>)>();
            let thread = std::thread::spawn(move || {
                for (job, answer) in rx {
                    let _ = answer.send(job());
                }
            });
            Conn {
                jobs: Some(jobs),
                thread: Some(thread),
            }
        }

        fn run(&self, job: impl FnOnce() -> bool + Send + 'static) -> bool {
            let (tx, rx) = std::sync::mpsc::channel();
            self.jobs
                .as_ref()
                .unwrap()
                .send((Box::new(job), tx))
                .unwrap();
            rx.recv().unwrap()
        }

        fn ptt(&self, b: &Arc<CivBackend>, on: bool) -> bool {
            let b = Arc::clone(b);
            self.run(move || b.set_ptt(on))
        }
    }

    impl Drop for Conn {
        fn drop(&mut self) {
            drop(self.jobs.take());
            if let Some(t) = self.thread.take() {
                let _ = t.join();
            }
        }
    }

    /// ⛔ ONE CLIENT'S UNKEY NEVER OPENS A WINDOW OVER ANOTHER CLIENT'S KEY. The radio has one PTT,
    /// but each connection holds its own claim on the gate, and a confirmed unkey lets go of only
    /// its own. The second half is the order a real bus allowed: A keys, A's unkey is answered, X
    /// keys before A's release lands, and a Read must then be refused, since X is on the air.
    #[test]
    fn one_clients_unkey_never_opens_a_window_over_another_clients_key() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        regs.lock().unwrap().ack_ptt = true;
        let (a, x) = (Conn::new(), Arc::new(Conn::new()));
        assert!(a.ptt(&b, true) && x.ptt(&b, true), "both key");
        assert!(a.ptt(&b, false), "A's unkey is confirmed");
        assert_eq!(b.read_sub(&SubItem::ALL), None, "X still holds: refused");
        assert!(x.ptt(&b, false), "X unkeys");
        assert!(
            b.read_sub(&SubItem::ALL).is_some(),
            "nobody holds: it opens"
        );

        assert!(a.ptt(&b, true), "A keys");
        let n = regs.lock().unwrap().log.len();
        let (ba, bx, xx) = (Arc::clone(&b), Arc::clone(&b), Arc::clone(&x));
        let unkeyed = a.run(move || {
            BEFORE_CAT_RELEASE.with(|s| {
                *s.borrow_mut() = Some(Box::new(move || assert!(xx.ptt(&bx, true), "X keys")))
            });
            ba.set_ptt(false)
        });
        assert!(unkeyed, "A's unkey is confirmed");
        assert_eq!(
            regs.lock().unwrap().log[n..].to_vec(),
            vec![(0x1C, vec![0x00, 0x00]), (0x1C, vec![0x00, 0x01])],
            "scene: X's key went out after A's unkey"
        );
        assert_eq!(b.read_sub(&SubItem::ALL), None, "X is on the air: refused");
        assert!(!regs.lock().unwrap().sel_sub, "the selection never moved");
        assert!(x.ptt(&b, false), "X unkeys");
        assert!(
            b.read_sub(&SubItem::ALL).is_some(),
            "nobody holds: it opens"
        );
        assert_eq!(keys_and_windows_overlapping(&regs), (0, 0));
    }

    /// ⛔ A CONNECTION THAT ENDS LETS GO OF ITS KEY. Each connection runs on its own thread, and a
    /// thread that ends holding a key claim drops it: no stale claim outlives its client, so Sub
    /// reads come back without a reconnect. Another client's claim is not touched.
    #[test]
    fn a_connection_that_ends_lets_go_of_its_key() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        regs.lock().unwrap().ack_ptt = true;
        let (a, x) = (Conn::new(), Conn::new());
        assert!(a.ptt(&b, true) && x.ptt(&b, true), "both key");
        drop(a);
        assert_eq!(b.read_sub(&SubItem::ALL), None, "X still holds");
        // A key the radio may still hold (its unkey went unanswered) is dropped with its client.
        regs.lock().unwrap().drop_ptt_writes = 1;
        assert!(!x.ptt(&b, false), "scene: X's unkey went unanswered");
        assert_eq!(b.read_sub(&SubItem::ALL), None, "X may still be keyed");
        drop(x);
        assert!(!b.gate.key_held(), "both gone: nobody holds");
        assert!(b.read_sub(&SubItem::ALL).is_some(), "the window opens");
    }

    /// ⛔ THROUGH THE DAEMON: a client that disconnects while keyed is sent the fail-safe unkey, and
    /// even when the radio never answers it, the client's claim goes with its connection. Nothing
    /// else is sent for it, and Sub reads are not stopped until a reconnect.
    #[test]
    fn a_daemon_client_that_disconnects_keyed_lets_go_of_its_key() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let regs = radio.regs();
        regs.lock().unwrap().ack_ptt = true;
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0xA2, 0, 1, Some(IcomModel::Ic9700)).unwrap();
        let mut c = TcpStream::connect(("127.0.0.1", d.local_addr().port())).unwrap();
        let mut r = BufReader::new(c.try_clone().unwrap());
        let mut line = String::new();
        c.write_all(b"f\n").unwrap();
        r.read_line(&mut line).unwrap();
        line.clear();
        c.write_all(b"T 1\n").unwrap();
        r.read_line(&mut line).unwrap();
        assert_eq!(line.trim(), "RPRT 0", "keyed");
        assert!(d.key_held());
        regs.lock().unwrap().drop_ptt_writes = 2;
        drop((c, r));
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while d.key_held() {
            assert!(
                std::time::Instant::now() < deadline,
                "the claim outlived its connection"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            regs.lock().unwrap().log.contains(&(0x1C, vec![0x00, 0x00])),
            "the fail-safe unkey was sent"
        );
        assert!(d.read_sub(&SubItem::ALL).is_some(), "Sub reads run again");
    }

    /// ⛔ MANY CLIENTS KEYING AT RANDOM, WINDOWS, SUB-LEVEL WRITES, CAT CW, A LINE KEY, STOPS AND
    /// MAIN VERBS, ALL AT ONCE. Three connections key and unkey with random gaps (now and then an
    /// unkey goes unanswered), so one's unkey keeps landing inside another's over. No key or CW
    /// frame may go out with Sub selected and no Sub select while keyed; the gate is balanced at
    /// the end. Bounded at a few seconds; proves every side got through.
    #[test]
    fn many_keying_clients_and_sub_windows_never_overlap() {
        use std::sync::atomic::AtomicUsize;
        fn rng(s: &mut u64) -> u64 {
            *s ^= *s << 13;
            *s ^= *s >> 7;
            *s ^= *s << 17;
            *s
        }
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        regs.lock().unwrap().ack_ptt = true;
        let stop = Arc::new(AtomicBool::new(false));
        // [windows, levels, keys, cw, lines, a line key that saw Sub selected]
        let c: Arc<Vec<AtomicUsize>> = Arc::new((0..6).map(|_| AtomicUsize::new(0)).collect());
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos() as u64
            | 1;
        let mut threads = Vec::new();
        for kind in 0..9u64 {
            let (b, regs, stop, c) = (
                Arc::clone(&b),
                Arc::clone(&regs),
                Arc::clone(&stop),
                Arc::clone(&c),
            );
            threads.push(std::thread::spawn(move || {
                let mut s = seed.wrapping_mul(kind + 7) | 1;
                let nap =
                    |s: &mut u64, max: u64| std::thread::sleep(Duration::from_micros(rng(s) % max));
                let count =
                    |i: usize, yes: bool| c[i].fetch_add(usize::from(yes), Ordering::SeqCst);
                while !stop.load(Ordering::SeqCst) {
                    match kind {
                        0 => {
                            count(0, b.read_sub(&[SubItem::Dial]).is_some());
                            nap(&mut s, 3000);
                        }
                        1 => {
                            count(
                                1,
                                b.set_level_on(ReceiverId::Sub, "AF", "0.50") == Some(true),
                            );
                            nap(&mut s, 3000);
                        }
                        2..=4 => {
                            count(2, b.set_ptt(true));
                            nap(&mut s, 3000);
                            if rng(&mut s).is_multiple_of(200) {
                                regs.lock().unwrap().drop_ptt_writes += 1;
                            }
                            let _ = b.set_ptt(false);
                            nap(&mut s, 4000);
                        }
                        5 => {
                            count(3, b.send_morse("CQ TEST DE TEST TEST") == Some(true));
                            nap(&mut s, 5000);
                        }
                        6 => {
                            assert_eq!(b.stop_morse(), Some(true), "Stop is never refused");
                            nap(&mut s, 20000);
                        }
                        7 => {
                            if b.gate.try_key(TxGate::RIG_KEY) {
                                count(4, true);
                                for _ in 0..(rng(&mut s) % 6) {
                                    count(5, regs.lock().unwrap().sel_sub);
                                    nap(&mut s, 400);
                                }
                                b.gate.release(TxGate::RIG_KEY);
                            }
                            nap(&mut s, 3000);
                        }
                        _ => {
                            let _ = b.freq_hz();
                            nap(&mut s, 2000);
                        }
                    }
                }
            }));
        }
        std::thread::sleep(Duration::from_secs(4));
        stop.store(true, Ordering::SeqCst);
        for t in threads {
            t.join().unwrap();
        }
        let n: Vec<usize> = c.iter().map(|a| a.load(Ordering::SeqCst)).collect();
        let (mut sub, mut keyed) = (false, false);
        let (mut keys_on_sub, mut selects_keyed, mut cw_on_sub) = (0, 0, 0);
        for f in &regs.lock().unwrap().log {
            match (f.0, f.1.as_slice()) {
                (0x07, [0xD1]) => {
                    selects_keyed += usize::from(keyed);
                    sub = true;
                }
                (0x07, [0xD0]) => sub = false,
                (0x1C, [0x00, 0x01]) => {
                    keys_on_sub += usize::from(sub);
                    keyed = true;
                }
                (0x1C, [0x00, 0x00]) => keyed = false,
                // CW text; `17 FF` is the Stop, which is never held back.
                (0x17, d) if d != [0xFF] => cw_on_sub += usize::from(sub),
                _ => {}
            }
        }
        assert!(
            n[0] > 0 && n[1] > 0 && n[2] > 0 && n[3] > 0 && n[4] > 0,
            "every side got through: {n:?}"
        );
        assert_eq!(
            (keys_on_sub, selects_keyed, cw_on_sub),
            (0, 0, 0),
            "(keys on Sub, Sub selects while keyed, CW on Sub) over {n:?} (seed {seed})"
        );
        assert_eq!(n[5], 0, "a line key saw Sub selected");
        assert!(!b.gate.key_held(), "every claim let go");
        assert!(!regs.lock().unwrap().sel_sub, "Main at the end");
    }

    /// ⛔ EVERY CAT CW SEND LETS GO OF THE GATE: one the radio takes, one it refuses, and one with
    /// no text at all. A send that kept its count would stop every Sub window for good.
    #[test]
    fn every_cat_cw_send_lets_go_of_the_gate() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let _ = b.freq_hz();
        assert_eq!(b.send_morse("CQ TEST"), Some(true), "taken");
        regs.lock().unwrap().nak_cw_writes = 1;
        assert_eq!(b.send_morse("CQ TEST"), Some(false), "refused");
        assert_eq!(b.send_morse(""), Some(false), "no text");
        assert!(!b.gate.key_held(), "nothing held");
        assert!(b.read_sub(&SubItem::ALL).is_some(), "the window opens");
    }

    /// The daemon counts the rigctld clients it serves (`CivDaemon::clients`): the radio loop
    /// opens no unasked Sub window while a program besides Nexus's own `Rig` is connected.
    #[test]
    fn the_daemon_counts_the_clients_it_serves() {
        let (radio, _push) = FakeRadio::new(0xA2);
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0xA2, 0, 1, Some(IcomModel::Ic9700)).unwrap();
        let port = d.local_addr().port();
        let until = |want: usize| {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            while d.clients() != want {
                assert!(
                    std::time::Instant::now() < deadline,
                    "{} clients, wanted {want}",
                    d.clients()
                );
                std::thread::sleep(Duration::from_millis(5));
            }
        };
        until(0);
        let a = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let b = TcpStream::connect(("127.0.0.1", port)).unwrap();
        until(2);
        drop(b);
        until(1);
        drop(a);
        until(0);
    }

    /// ⛔ A HAND-BACK THE RADIO KEEPS REFUSING: the read reports nothing, and while the selection
    /// stands on Sub no new Sub window opens — the next read's first act is to put Main back.
    #[test]
    fn a_stranded_selection_opens_no_new_sub_window() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        regs.lock().unwrap().nak_main_select = 3;
        assert_eq!(
            b.read_sub(&SubItem::ALL),
            None,
            "the hand-back and its retry were refused"
        );
        assert!(regs.lock().unwrap().sel_sub, "scene: stranded on Sub");
        let n = regs.lock().unwrap().log.len();
        assert_eq!(
            b.read_sub(&SubItem::ALL),
            None,
            "Main had to be put back first"
        );
        let r = regs.lock().unwrap();
        assert!(
            !r.log[n..].contains(&(0x07, vec![0xD1])),
            "no Sub select while stranded: {:02x?}",
            &r.log[n..]
        );
        assert!(!r.sel_sub, "…and Main is back");
    }

    /// One receiver: no route, no read, nothing on the wire. And the daemon says the route.
    #[test]
    fn the_daemon_reads_the_sub_only_where_there_is_one() {
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.sub_read_route(), None);
        assert_eq!(b.read_sub(&SubItem::ALL), None);
        assert_eq!(regs.lock().unwrap().log.len(), n, "IC-7300: nothing sent");
        for (addr, model, route) in [
            (0x98u8, IcomModel::Ic7610, Some(SubReadRoute::Live)),
            (0xA2, IcomModel::Ic9700, Some(SubReadRoute::OnRequest)),
            (0x94, IcomModel::Ic7300, None),
        ] {
            let (radio, _push) = FakeRadio::new(addr);
            let d = CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, Some(model)).unwrap();
            assert_eq!(d.sub_read_route(), route, "{model:?}");
        }
    }

    /// The daemon says whether it can name the Sub, from the model's addressing — true exactly
    /// where the capability table offers one and the daemon serves the radio.
    #[test]
    fn the_daemon_says_whether_it_can_name_the_sub() {
        for (addr, model, names) in [
            (0x98u8, IcomModel::Ic7610, true),
            (0xA2, IcomModel::Ic9700, true),
            (0x94, IcomModel::Ic7300, false),
        ] {
            let (radio, _push) = FakeRadio::new(addr);
            let d = CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, Some(model)).unwrap();
            assert_eq!(d.names_receivers(), names, "{model:?}");
        }
    }

    /// The transmitter's levels are the RADIO's: a Sub has none of its own to report or to
    /// set, and asking puts nothing on the wire. A single-receiver radio has no Sub at all.
    #[test]
    fn a_sub_named_command_with_nothing_to_name_sends_nothing() {
        for (addr, model) in [
            (0x98, Some(IcomModel::Ic7610)),
            (0xA2, Some(IcomModel::Ic9700)),
        ] {
            let (_e, b, regs) = backend_on(addr, model);
            let n = regs.lock().unwrap().log.len();
            assert_eq!(b.level_on(ReceiverId::Sub, "RFPOWER"), None);
            assert_eq!(b.level_on(ReceiverId::Sub, "SWR"), None);
            assert_eq!(b.set_level_on(ReceiverId::Sub, "MICGAIN", "0.5"), None);
            assert_eq!(b.func_on(ReceiverId::Sub, "VOX"), None);
            assert_eq!(b.set_func_on(ReceiverId::Sub, "COMP", true), None);
            assert_eq!(regs.lock().unwrap().log.len(), n, "{model:?}: nothing sent");
            // CONTROL: the same verbs asked of Main do reach the radio.
            let _ = b.level_on(ReceiverId::Main, "RFPOWER");
            assert!(
                regs.lock().unwrap().log.len() > n,
                "{model:?}: Main's power was asked"
            );
        }
        // One receiver: there is no Sub to name, whatever the verb.
        let (_e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        let n = regs.lock().unwrap().log.len();
        assert_eq!(b.level_on(ReceiverId::Sub, "AF"), None);
        assert_eq!(b.set_level_on(ReceiverId::Sub, "AF", "0.5"), Some(false));
        assert_eq!(b.set_ctcss_on(ReceiverId::Sub, 885), Some(false));
        assert!(!b.set_vfo_on(ReceiverId::Sub, "VFOB"));
        assert_eq!(regs.lock().unwrap().log.len(), n, "IC-7300: nothing sent");
    }

    /// The lines Nexus's own `Rig::set_xit` sends (`U XIT n`, then `Z <hz>`): both signs, and
    /// a clear.
    const XIT_LINES: [&str; 5] = ["U XIT 1\n", "Z 500\n", "Z -1234\n", "U XIT 0\n", "Z 0\n"];

    /// Drive [`XIT_LINES`] through a native daemon for `model`, then `J 500` (RIT) as the
    /// positive control: RIT rides the same `21` command, so its frame proves the bus log
    /// can see one. Returns the reply to each XIT line and the payload of every `21` frame
    /// the radio received, in order.
    ///
    /// One connection per line. The server's hang-up (`MAX_CONSECUTIVE_UNKNOWN`, its defence
    /// against a web page posting to the port) counts only lines that are not rigctld protocol,
    /// so these refusals would not trip it on one connection either.
    fn xit_then_rit(addr: u8, model: IcomModel) -> (Vec<String>, Vec<Vec<u8>>) {
        let (radio, _push) = FakeRadio::new(addr);
        let regs = radio.regs();
        let daemon = CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, Some(model)).unwrap();
        let port = daemon.local_addr().port();
        let send = |line: &str| {
            let (mut c, mut rd) = client(port);
            roundtrip(&mut c, &mut rd, line)
        };
        let replies = XIT_LINES.iter().map(|l| send(l)).collect();
        let _ = send("J 500\n");
        let on_21 = regs
            .lock()
            .unwrap()
            .log
            .iter()
            .filter(|(cmd, _)| *cmd == 0x21)
            .map(|(_, d)| d.clone())
            .collect();
        (replies, on_21)
    }

    /// ⛔ THE IC-9700 HAS NO ΔTX, SO NOTHING AN XIT ASKS FOR MAY REACH ITS `21` REGISTERS.
    ///
    /// Icom's CI-V reference for the 9700 (A7508-3EX-4) has `21 00` (RIT frequency) and
    /// `21 01` (RIT on/off), and no `21 02`. The daemon sent XIT the IC-7610's way regardless:
    /// `U XIT 1` became `21 02 01`, a command this radio does not have, and `Z` became
    /// `21 00`, which on a 9700 IS the RIT offset, so an XIT rewrote the receiver's clarifier.
    /// Hamlib refuses both verbs for this model with `RPRT -11`, and so does the daemon.
    #[test]
    fn an_ic9700_puts_no_xit_on_the_wire_because_its_21_00_is_the_rit_offset() {
        let (replies, on_21) = xit_then_rit(0xA2, IcomModel::Ic9700);
        // The bus first, because that is the defect itself: only the RIT control belongs here.
        assert_eq!(
            on_21,
            vec![vec![0x00, 0x00, 0x05, 0x00]],
            "an XIT reached the IC-9700's `21` registers; only `J 500` (RIT) may: {on_21:02x?}"
        );
        for (line, reply) in XIT_LINES.iter().zip(&replies) {
            assert_eq!(
                reply, "RPRT -11\n",
                "{line:?} must answer not-implemented, as Hamlib does for this radio"
            );
        }
    }

    /// THE GUARD, on the same lines: the IC-7610 has ΔTX (A7380-7EX-4 lists `21 02`), and its
    /// XIT reaches the wire byte for byte as it always has, the switch and the shared offset.
    /// The fixture models no `21` register and NAKs each one, so these answer `RPRT -1` (the
    /// rig refused); what must never come back is `RPRT -11`, the IC-9700's refusal.
    #[test]
    fn an_ic7610_keeps_its_xit_on_the_wire_exactly_as_before() {
        let (replies, on_21) = xit_then_rit(0x98, IcomModel::Ic7610);
        assert_eq!(
            on_21,
            vec![
                vec![0x02, 0x01],             // U XIT 1: ΔTX on
                vec![0x00, 0x00, 0x05, 0x00], // Z 500
                vec![0x00, 0x34, 0x12, 0x01], // Z -1234: BCD magnitude, then the sign
                vec![0x02, 0x00],             // U XIT 0: ΔTX off
                vec![0x00, 0x00, 0x00, 0x00], // Z 0
                vec![0x00, 0x00, 0x05, 0x00], // J 500: RIT, the same offset register
            ],
            "{on_21:02x?}"
        );
        for (line, reply) in XIT_LINES.iter().zip(&replies) {
            assert_ne!(reply, "RPRT -11\n", "{line:?} must stay implemented");
        }
    }

    /// Every model the native daemon runs for: `rigmodels::icom_scope_model` maps Hamlib's
    /// 3073/3078/3081/3085/3090 onto exactly these.
    const NATIVE_MODELS: [IcomModel; 5] = [
        IcomModel::Ic7300,
        IcomModel::Ic7610,
        IcomModel::Ic9700,
        IcomModel::Ic705,
        IcomModel::Ic905,
    ];

    /// ★ A VOICE-MEMORY STOP REACHES THE RADIO AS `28 00 00`, on every model the daemon runs.
    /// Each model's Icom reference defines `28 00` as the Voice TX memory with `00` = Stop. The
    /// daemon used to answer `RPRT -11`, so a radio switch's stop, and a logger's through the
    /// broker, never reached a native Icom.
    #[test]
    fn a_voice_memory_stop_reaches_every_native_model_as_28_00_00() {
        for model in NATIVE_MODELS {
            let addr = model.default_civ_addr();
            let (radio, _push) = FakeRadio::new(addr);
            let regs = radio.regs();
            let daemon =
                CivDaemon::start_with_io(Box::new(radio), addr, 0, 1, Some(model)).unwrap();
            let (mut c, mut rd) = client(daemon.local_addr().port());
            assert_eq!(
                roundtrip(&mut c, &mut rd, "\\stop_voice_mem\n"),
                "RPRT 0\n",
                "{model:?}"
            );
            let on_28: Vec<Vec<u8>> = regs
                .lock()
                .unwrap()
                .log
                .iter()
                .filter(|(cmd, _)| *cmd == 0x28)
                .map(|(_, d)| d.clone())
                .collect();
            assert_eq!(
                on_28,
                vec![vec![0x00, 0x00]],
                "{model:?}: exactly `28 00 00` on the wire"
            );
        }
    }

    /// ★ A RADIO SWITCH NEVER PUSHES A NATIVE CONNECTION TOWARD HANG-UP. The server drops a peer
    /// after `MAX_CONSECUTIVE_UNKNOWN` (3) lines in a row that are not rigctld protocol. A switch
    /// sends the radio being left `T 0`, `\stop_morse` and `\stop_voice_mem`: rigctld verbs, which
    /// never count, and none of them may answer `RPRT -11` either, so switches back to back leave
    /// the loop's connection up.
    #[test]
    fn back_to_back_switches_leave_the_native_connection_up() {
        let (_d, port, _regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        for _ in 0..3 {
            for line in ["T 0\n", "\\stop_morse\n", "\\stop_voice_mem\n"] {
                let reply = roundtrip(&mut c, &mut rd, line);
                assert_ne!(reply, "RPRT -11\n", "{line:?} answered not-implemented");
            }
        }
        assert!(
            roundtrip(&mut c, &mut rd, "f\n")
                .trim()
                .parse::<u64>()
                .is_ok(),
            "the connection is still up and answering"
        );
        // The control, on a fresh connection: three lines in a row that are not rigctld protocol
        // DO hang up, so the check above would see one. (No reply to the third; the server closes
        // first.)
        let (mut c, mut rd) = client(port);
        for _ in 0..2 {
            assert_eq!(roundtrip(&mut c, &mut rd, "\\warble\n"), "RPRT -11\n");
        }
        assert_eq!(
            roundtrip(&mut c, &mut rd, "\\warble\n"),
            "",
            "the third line in a row that is not rigctld protocol hangs up"
        );
    }

    // ── THE IF FILTER WIDTH (`1A 03`): the daemon's own verbs, never `M`/`m` ──────────────────

    /// The `1A 03` frames since `from` in the wire log, payload bytes after the sub-command:
    /// `[]` for a read, `[code]` for a write.
    fn width_frames(regs: &Arc<Mutex<Regs>>, from: usize) -> Vec<Vec<u8>> {
        regs.lock().unwrap().log[from..]
            .iter()
            .filter(|(cmd, data)| *cmd == 0x1A && data.first() == Some(&0x03))
            .map(|(_, data)| data[1..].to_vec())
            .collect()
    }

    /// ⭐ BY VALUE, ON THE WIRE: a width asked for in Hz reaches the IC-9700 as the ONE code the
    /// vendor table gives it, as a BCD byte, on Main — and what comes back is the width the
    /// radio now has, the table's, not the ask.
    #[test]
    fn the_filter_width_is_read_and_written_on_main_by_value() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        assert_eq!(
            b.filter_width_in("USB"),
            FilterWidthReading::Width(2400),
            "code 28 read back as 2.4 kHz"
        );
        let from = regs.lock().unwrap().log.len();
        assert_eq!(b.set_filter_width_hz(1800), Ok(1800));
        assert_eq!(
            width_frames(&regs, from),
            vec![vec![0x22]],
            "exactly one write, code 22 as the BCD byte 0x22"
        );
        assert_eq!(regs.lock().unwrap().filter_raw, 0x22);
        assert_eq!(b.filter_width_in("USB"), FilterWidthReading::Width(1800));
        // CLAMPED BY CONSTRUCTION: past the table's end is its end, never a code the rig lacks.
        assert_eq!(b.set_filter_width_hz(5000), Ok(3600));
        assert_eq!(regs.lock().unwrap().filter_raw, 0x40);
        // A width between two codes is the nearer one, and the answer says which.
        assert_eq!(b.set_filter_width_hz(1840), Ok(1800));
        // The Sub's own filter never moved.
        assert_eq!(regs.lock().unwrap().sub_filter_raw, 0x15);
        // AM reads in its own table: the same code is another width.
        regs.lock().unwrap().main_mode = 0x02;
        assert_eq!(
            b.filter_width_in("AM"),
            FilterWidthReading::Width(200 + 200 * 22)
        );
        assert_eq!(b.set_filter_width_hz(6000), Ok(6000));
        assert_eq!(regs.lock().unwrap().filter_raw, 0x29, "AM 6 kHz is code 29");
    }

    /// ⛔ NOTHING IS WRITTEN WHERE THE WIDTH IS NOT THE SCOPE'S TO MOVE: FM (no row in the table),
    /// a mode `m` names as DATA (the digital modes' filter — the FT8 arm on this daemon leaves it
    /// alone), a zero width. A refusal from the radio comes back as one. And no `1A 06` read is
    /// spent finding out: the width's own verbs never teach the state cache the DATA flag.
    #[test]
    fn no_filter_width_is_written_in_fm_with_data_on_or_for_zero() {
        let (_e, b, regs) = backend_on(0xA2, Some(IcomModel::Ic9700));
        let from = regs.lock().unwrap().log.len();
        assert_eq!(
            b.filter_width_in("FM"),
            FilterWidthReading::Fixed,
            "FM has no width to read"
        );
        assert_eq!(b.filter_width_in("PKTFM"), FilterWidthReading::Fixed);
        assert!(width_frames(&regs, from).is_empty(), "…and it is not asked");

        regs.lock().unwrap().main_mode = 0x05; // FM
        assert_eq!(
            b.set_filter_width_hz(1800),
            Err(FilterWidthRefusal::NotSettable)
        );
        // USB with DATA on (USB-D), as the state cache knows it — a `1A 06` reply folded in.
        regs.lock().unwrap().main_mode = 0x01;
        regs.lock().unwrap().data_mode = true;
        let _ = b.read(commands::read_data_mode(0xA2), 0x1A, Some(0x06));
        assert_eq!(
            b.set_filter_width_hz(1800),
            Err(FilterWidthRefusal::DataMode)
        );
        regs.lock().unwrap().data_mode = false;
        let _ = b.read(commands::read_data_mode(0xA2), 0x1A, Some(0x06));
        assert_eq!(
            b.set_filter_width_hz(0),
            Err(FilterWidthRefusal::NotSettable)
        );
        assert!(
            width_frames(&regs, from).is_empty(),
            "no `1A 03` went out for any of them"
        );
        let data_reads = regs.lock().unwrap().log[from..]
            .iter()
            .filter(|(cmd, data)| *cmd == 0x1A && data.as_slice() == [0x06])
            .count();
        assert_eq!(data_reads, 2, "only the test's own two `1A 06` reads");
        assert_eq!(
            regs.lock().unwrap().filter_raw,
            0x28,
            "Main's filter untouched"
        );

        // POSITIVE CONTROL: the same radio, USB with DATA off, takes the write.
        assert_eq!(b.set_filter_width_hz(1800), Ok(1800));
        // …and a radio that answers NG is reported as having refused.
        regs.lock().unwrap().nak_filter_width = 1;
        assert_eq!(
            b.set_filter_width_hz(2000),
            Err(FilterWidthRefusal::Refused)
        );
        assert_eq!(
            regs.lock().unwrap().filter_raw,
            0x22,
            "the refused write left 1.8 kHz"
        );
    }

    /// The IC-7610 names MAIN on the wire (`29 00 1A 03 …`, A7380-7EX-4 marks `1A 03`), so a Sub
    /// the operator selected at the front panel neither receives the write nor moves.
    #[test]
    fn the_ic7610_writes_mains_filter_width_by_name() {
        let (_e, b, regs) = backend_on(0x98, Some(IcomModel::Ic7610));
        regs.lock().unwrap().sel_sub = true; // the operator's choice, not a stray
        let from = regs.lock().unwrap().acted.len();
        assert_eq!(b.set_filter_width_hz(1800), Ok(1800));
        let r = regs.lock().unwrap();
        let writes: Vec<_> = r.acted[from..]
            .iter()
            .filter(|(_, cmd, data)| *cmd == 0x1A && data.len() == 2 && data[0] == 0x03)
            .collect();
        assert_eq!(
            writes,
            vec![&(false, 0x1A, vec![0x03, 0x22])],
            "on Main, by name"
        );
        assert_eq!(r.filter_raw, 0x22);
        assert_eq!(r.sub_filter_raw, 0x15, "the Sub's filter never moved");
        assert!(
            r.sel_sub,
            "the selection was left where the operator put it"
        );
        assert!(
            r.wire
                .iter()
                .any(|f| f.windows(5).any(|w| w == [0x29, 0x00, 0x1A, 0x03, 0x22])),
            "the band-directed form went on the wire"
        );
    }

    // ── THE KEYING POLICY: a link that may not key refuses the keys, never an unkey ──────────

    /// The frames on the wire since `from`, as `(cmd, data)`.
    fn wire_since(regs: &Arc<Mutex<Regs>>, from: usize) -> Vec<(u8, Vec<u8>)> {
        regs.lock().unwrap().log[from..].to_vec()
    }

    fn keys(log: &[(u8, Vec<u8>)]) -> Vec<(u8, Vec<u8>)> {
        log.iter()
            .filter(|(cmd, data)| {
                (*cmd == 0x1C && data.as_slice() == [0x00, 0x01])
                    || (*cmd == 0x17 && data.as_slice() != [0xFF])
                    || (*cmd == 0x16 && data.as_slice() == [0x46, 0x01])
            })
            .cloned()
            .collect()
    }

    const REFUSED: Link = Link {
        deadline: super::super::engine::REQUEST_DEADLINE,
        keying: KeyingPolicy::Refused("transmit is off on this connection"),
        shared: false,
    };

    /// ⭐ A LINK THAT MAY NOT KEY sends no key to the radio: `T 1`, `b` and `U VOX 1` are refused
    /// with nothing on the wire, while `T 0`, `\stop_morse`, `\stop_voice_mem` and `U VOX 0` go
    /// out as always. The control: the same verbs on a serial link reach the radio.
    ///
    /// Read off the WIRE, because the fake radio refuses PTT itself (`1C` is not scripted, so it
    /// answers `FA`): `T 1` and `T 0` say `RPRT -1` on both links, and only the wire tells a key
    /// the radio was sent and refused from one it was never sent.
    #[test]
    fn a_link_that_may_not_key_refuses_every_key_and_no_unkey() {
        let model = IcomModel::Ic7760;
        let addr = model.default_civ_addr();
        for link in [Link::serial(), REFUSED] {
            let refused = link.keying != KeyingPolicy::Allowed;
            let (radio, _push) = FakeRadio::new(addr);
            let regs = radio.regs();
            let daemon =
                CivDaemon::start_with_link(Box::new(radio), addr, 0, 1, Some(model), link).unwrap();
            // Both windows below open after the engine's own first frame. On the link that may
            // not key, nothing ahead of `T 0` reaches the engine (every key is refused before
            // it), so a late engine thread put `27 11 00` inside the unkey window.
            await_housekeeping(&regs);
            let (mut c, mut rd) = client(daemon.local_addr().port());
            let before = regs.lock().unwrap().log.len();
            for (line, serial_reply) in [
                ("T 1\n", "RPRT -1\n"), // the fake's own refusal, after it was sent
                ("b CQ\n", "RPRT 0\n"),
                ("U VOX 1\n", "RPRT 0\n"),
            ] {
                let want = if refused { "RPRT -1\n" } else { serial_reply };
                assert_eq!(
                    roundtrip(&mut c, &mut rd, line),
                    want,
                    "{line:?} refused={refused}"
                );
            }
            let sent = keys(&wire_since(&regs, before));
            if refused {
                assert_eq!(
                    sent,
                    Vec::<(u8, Vec<u8>)>::new(),
                    "no key reached the radio"
                );
            } else {
                assert_eq!(
                    sent,
                    vec![
                        (0x1C, vec![0x00, 0x01]),
                        (0x17, b"CQ".to_vec()),
                        (0x16, vec![0x46, 0x01]),
                    ],
                    "the control: a serial link keys exactly as before"
                );
            }
            // Every unkey and stop goes out on both.
            let before = regs.lock().unwrap().log.len();
            roundtrip(&mut c, &mut rd, "T 0\n"); // refused by the fake itself, as above
            for line in ["\\stop_morse\n", "\\stop_voice_mem\n", "U VOX 0\n"] {
                assert_eq!(roundtrip(&mut c, &mut rd, line), "RPRT 0\n", "{line:?}");
            }
            assert_eq!(
                wire_since(&regs, before),
                vec![
                    (0x1C, vec![0x00, 0x00]),
                    (0x17, vec![0xFF]),
                    (0x28, vec![0x00, 0x00]),
                    (0x16, vec![0x46, 0x00]),
                ],
                "refused={refused}"
            );
        }
    }

    /// The teardown's key-up is an unkey, so a link that may not key still sends it.
    #[test]
    fn a_link_that_may_not_key_still_unkeys_at_teardown() {
        let addr = IcomModel::Ic7610.default_civ_addr();
        let (radio, _push) = FakeRadio::new(addr);
        let regs = radio.regs();
        let daemon = CivDaemon::start_with_link(
            Box::new(radio),
            addr,
            0,
            1,
            Some(IcomModel::Ic7610),
            REFUSED,
        )
        .unwrap();
        let before = regs.lock().unwrap().log.len();
        drop(daemon);
        assert!(
            wire_since(&regs, before).contains(&(0x1C, vec![0x00, 0x00])),
            "the safety key-up went out"
        );
    }

    /// The serial link is the daemon as it always was: the engine's own 300 ms and keying, and a
    /// bus no other controller shares.
    #[test]
    fn the_serial_link_is_the_daemon_as_it_always_was() {
        assert_eq!(
            Link::serial(),
            Link {
                deadline: std::time::Duration::from_millis(300),
                keying: KeyingPolicy::Allowed,
                shared: false,
            }
        );
        assert_eq!(Link::port(false), Link::serial(), "a real COM port");
    }

    /// A virtual port waits 1 s a reply, a shared bus, keying as ever; and its unkey's two tries
    /// end well inside the deadline Nexus's client gives that link's release, so their `RPRT -5`
    /// is heard. Every other release's deadline is far shorter.
    #[test]
    fn a_virtual_port_waits_one_second_and_answers_an_unkey_inside_the_clients_release_wait() {
        assert_eq!(
            Link::port(true),
            Link {
                deadline: Duration::from_millis(1_000),
                keying: KeyingPolicy::Allowed,
                shared: true,
            }
        );
        let release = Duration::from_millis(crate::rig::RETRIED_RELEASE_DEADLINE_MS);
        let both_tries = VIRTUAL_PORT_DEADLINE * 2 + super::super::engine::READ_TIMEOUT * 2;
        assert!(
            both_tries + Duration::from_millis(400) <= release,
            "{both_tries:?} vs {release:?}"
        );
        #[cfg(feature = "device")]
        assert_eq!(VIRTUAL_PORT_DEADLINE, crate::icomlan::LAN_DEADLINE);
    }

    // ── WFVIEW'S VIRTUAL PORT over wfview Remote: the radio's answers come back late ─────────

    use super::super::engine::tests_support::{Answer, LateBus};

    /// What the late bus answers: `FB` (`Some(true)`), `FA` or nothing, after `ms`.
    fn after(ms: u64, ack: Option<bool>) -> Answer {
        Answer {
            after: Duration::from_millis(ms),
            ack,
        }
    }

    /// Every frame on the bus, in order, with when it was written.
    type Written = Arc<Mutex<Vec<(std::time::Instant, Frame)>>>;

    /// Nexus's own CI-V daemon on the link a wfview virtual port opens with ([`Link::port`]), the
    /// IC-7300 behind it across wfview Remote ([`LateBus`]), and Nexus's own CAT client on it.
    fn wfview_port(
        answer: impl FnMut(&Frame) -> Answer + Send + 'static,
    ) -> (CivDaemon, crate::rig::Rig, Written) {
        let model = IcomModel::Ic7300;
        let addr = model.default_civ_addr();
        let bus = LateBus::new(addr, answer);
        let written = bus.written.clone();
        let daemon =
            CivDaemon::start_with_link(Box::new(bus), addr, 0, 1, Some(model), Link::port(true))
                .unwrap();
        let mut rig =
            crate::rig::Rig::rigctld(&format!("127.0.0.1:{}", daemon.local_addr().port()));
        // As the radio loop sets it up for this daemon.
        rig.set_unkey_retried(daemon.retries_unkey());
        (daemon, rig, written)
    }

    /// The unkeys (`1C 00 00`) on the bus.
    fn unkeys(written: &Written) -> Vec<std::time::Instant> {
        written
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, f)| f.cmd == 0x1C && f.data == [0x00, 0x00])
            .map(|(at, _)| *at)
            .collect()
    }

    /// One slot over's key and, a while later, its unkey: whether the unkey halts TX
    /// ([`crate::slot::slot_unkey_failure`]), and why.
    fn over(rig: &mut crate::rig::Rig) -> Option<String> {
        let _ = rig.ptt(true);
        // The over: long enough for every answer to the key to have come in.
        std::thread::sleep(Duration::from_millis(1_500));
        crate::slot::slot_unkey_failure(&rig.unkey_deciding_halt(), true)
    }

    /// ⛔ AN UNKEY THE RADIO ACKS LATE ENDS THE OVER NORMALLY (#559). Over wfview Remote the
    /// radio's `FB` takes the network's round trip; the daemon waited 300 ms for it, a USB cable's
    /// time, answered `RPRT -5`, and Nexus's client read that as Hamlib's own "the rig did not
    /// answer", which halts a slot over: "PTT OFF FAILED — TX STOPPED" with the radio unkeyed.
    /// WSJT-X through Hamlib on the same port waits 1 s a try.
    #[test]
    fn on_wfviews_port_an_unkey_acked_late_ends_the_over_normally() {
        for ms in [450, 900] {
            let (_daemon, mut rig, _) = wfview_port(move |_| after(ms, Some(true)));
            assert_eq!(over(&mut rig), None, "an FB {ms} ms late");
        }
    }

    /// ⛔ A LATE `FA` TO AN EARLIER FRAME DOES NOT REFUSE THE UNKEY. A dial write the radio answers
    /// `FA` past the daemon's deadline, then the unkey: the `FA` lands while the unkey waits, and
    /// CI-V's `FA` names no command. It used to be the unkey's `RPRT -1`, and a halt.
    #[test]
    fn on_wfviews_port_a_late_fa_to_an_earlier_frame_does_not_refuse_the_unkey() {
        let (daemon, mut rig, written) = wfview_port(|f| match f.cmd {
            0x1C => after(400, Some(true)),
            _ => after(1_300, Some(false)),
        });
        let _ = rig.ptt(true);
        std::thread::sleep(Duration::from_millis(1_000));
        let (mut c, mut rd) = client(daemon.local_addr().port());
        assert_eq!(roundtrip(&mut c, &mut rd, "F 14074000\n"), "RPRT -5\n");
        let unkey = rig.unkey_deciding_halt();
        assert_eq!(
            crate::slot::slot_unkey_failure(&unkey, true),
            None,
            "{unkey:?}"
        );
        let cmds: Vec<u8> = written.lock().unwrap().iter().map(|(_, f)| f.cmd).collect();
        assert_eq!(
            cmds,
            [0x1C, 0x05, 0x1C],
            "key, dial, unkey: nothing else on the bus"
        );
    }

    /// A REAL REFUSAL STILL HALTS, as in WSJT-X: the radio's `FA` to the unkey itself.
    #[test]
    fn on_wfviews_port_an_unkey_the_radio_refuses_still_halts() {
        let (_daemon, mut rig, _) = wfview_port(|f| match f.data.as_slice() {
            [0x00, 0x00] => after(400, Some(false)),
            _ => after(400, Some(true)),
        });
        let why = over(&mut rig).expect("a refused unkey halts TX");
        assert!(why.contains("RPRT -1"), "{why}");
    }

    /// ⛔ A RADIO THAT NEVER ANSWERS PTT OFF STILL HALTS TX, WITH THE REASON, as WSJT-X does after
    /// Hamlib's tries. On this link the daemon sends the unanswered unkey once more, as Hamlib's
    /// Icom backend retries, and answers `RPRT -5` only after both; Nexus's client waits for that
    /// on the over's own release (`rig::Rig::unkey_deciding_halt`) instead of its 700 ms, so it
    /// hears it, and the slot over halts. Before, with the 700 ms release, the `RPRT -5` came after
    /// the client had stopped reading and was never judged.
    #[test]
    fn on_wfviews_port_an_unkey_the_radio_never_answers_halts_after_both_tries() {
        let (_daemon, mut rig, written) = wfview_port(|f| match f.data.as_slice() {
            [0x00, 0x00] => after(0, None),
            _ => after(100, Some(true)),
        });
        let _ = rig.ptt(true);
        std::thread::sleep(Duration::from_millis(1_500));
        let t0 = std::time::Instant::now();
        let unkey = rig.unkey_deciding_halt();
        let took = t0.elapsed();
        let why = crate::slot::slot_unkey_failure(&unkey, true).expect("a silent radio halts TX");
        assert!(why.contains("RPRT -5"), "{why}");
        assert!(
            took >= Duration::from_millis(1_900),
            "after both tries: {took:?}"
        );
        let sent = unkeys(&written);
        assert_eq!(sent.len(), 2, "the unkey, then once more");
        let gap = sent[1] - sent[0];
        assert!(
            gap >= Duration::from_millis(1_000),
            "after the first deadline: {gap:?}"
        );
    }

    /// ⛔ A LATE `FB` TO AN EARLIER FRAME NEVER STANDS FOR AN UNKEY THE RADIO DID NOT ANSWER. The
    /// dial write's `FB` lands while the unkey waits, and the radio never answers the unkey (it may
    /// never have had it). Taken as the unkey's, it said `RPRT 0` with one unkey on the wire, and
    /// Nexus's idle self-heal stopped unkeying a radio that may still be keyed. Now the unkey is
    /// unanswered, its retry goes out, and the silence after it halts the over.
    #[test]
    fn on_wfviews_port_a_late_fb_to_an_earlier_frame_never_confirms_the_unkey() {
        let (daemon, mut rig, written) = wfview_port(|f| match (f.cmd, f.data.as_slice()) {
            (0x05, _) => after(1_300, Some(true)),
            (0x1C, [0x00, 0x01]) => after(100, Some(true)),
            _ => after(0, None),
        });
        let _ = rig.ptt(true);
        std::thread::sleep(Duration::from_millis(1_000));
        let (mut c, mut rd) = client(daemon.local_addr().port());
        assert_eq!(roundtrip(&mut c, &mut rd, "F 14074000\n"), "RPRT -5\n");
        let unkey = rig.unkey_deciding_halt();
        let why = crate::slot::slot_unkey_failure(&unkey, true).expect("not taken as unkeyed");
        assert!(why.contains("RPRT -5"), "{why}");
        assert_eq!(unkeys(&written).len(), 2, "the unkey, then once more");
    }

    /// ⛔ THE RETRY NEVER UNKEYS A LATER KEY. Connection A's unkey goes unanswered; while it waits,
    /// connection B keys. A's retry, queued behind B's key, would have unkeyed it, with B told
    /// `RPRT 0`. A key written since the first try skips the retry: the wire carries the unkey and
    /// the key, and nothing after them.
    #[test]
    fn on_wfviews_port_the_unkey_retry_never_follows_another_connections_key() {
        let (daemon, _rig, written) = wfview_port(|f| match f.data.as_slice() {
            [0x00, 0x01] => after(100, Some(true)),
            _ => after(0, None),
        });
        let port = daemon.local_addr().port();
        let a = std::thread::spawn(move || {
            let (mut c, mut rd) = client(port);
            roundtrip(&mut c, &mut rd, "T 0\n")
        });
        std::thread::sleep(Duration::from_millis(200));
        let (mut c, mut rd) = client(port);
        // B's key is answered (its FB may as well be A's late one, so it may say `RPRT -5`).
        assert!(
            roundtrip(&mut c, &mut rd, "T 1\n").starts_with("RPRT "),
            "B's key"
        );
        assert_eq!(
            a.join().unwrap(),
            "RPRT -5\n",
            "A's unkey, unanswered, not retried"
        );
        std::thread::sleep(Duration::from_millis(1_500));
        let ptt: Vec<Vec<u8>> = written
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, f)| f.cmd == 0x1C)
            .map(|(_, f)| f.data.clone())
            .collect();
        assert_eq!(
            ptt,
            [vec![0x00, 0x00], vec![0x00, 0x01]],
            "no unkey after B's key"
        );
    }

    /// ⛔ A KEY IS NEVER SENT TWICE: a key the radio does not answer is `RPRT -5` after one try.
    #[test]
    fn on_wfviews_port_an_unanswered_key_is_sent_once() {
        let (daemon, _rig, written) = wfview_port(|_| after(0, None));
        let (mut c, mut rd) = client(daemon.local_addr().port());
        assert_eq!(roundtrip(&mut c, &mut rd, "T 1\n"), "RPRT -5\n");
        std::thread::sleep(Duration::from_millis(1_500));
        let keys = written
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, f)| f.cmd == 0x1C && f.data == [0x00, 0x01])
            .count();
        assert_eq!(keys, 1);
    }

    /// A real COM port keeps its timing: an unkey the radio does not answer is `RPRT -5` after the
    /// one 300 ms deadline, sent once, as it always was.
    #[test]
    fn on_a_real_port_an_unanswered_unkey_is_answered_after_one_deadline() {
        let model = IcomModel::Ic7300;
        let addr = model.default_civ_addr();
        let bus = LateBus::new(addr, |_| after(0, None));
        let written = bus.written.clone();
        let daemon =
            CivDaemon::start_with_link(Box::new(bus), addr, 0, 1, Some(model), Link::port(false))
                .unwrap();
        // The scope-off housekeeping a real port sends at start, answered by nobody, first.
        std::thread::sleep(Duration::from_millis(1_200));
        let (mut c, mut rd) = client(daemon.local_addr().port());
        let t0 = std::time::Instant::now();
        assert_eq!(roundtrip(&mut c, &mut rd, "T 0\n"), "RPRT -5\n");
        let took = t0.elapsed();
        assert!(
            took >= Duration::from_millis(280) && took < Duration::from_millis(600),
            "one deadline: {took:?}"
        );
        assert_eq!(unkeys(&written).len(), 1, "sent once");
    }

    // ── THE TEARDOWN KEY-UP from an engine held past the teardown's wait ──────────────────────

    /// Drops a daemon on `link` whose engine is HELD (see `Held`) until the teardown has given up
    /// waiting for its key-up and stops it. Returns what reached the radio once the hold began, and
    /// how long the teardown took.
    fn teardown_held(link: Link) -> (Vec<(u8, Vec<u8>)>, Duration) {
        let model = IcomModel::Ic7610;
        let addr = model.default_civ_addr();
        let (radio, _push) = FakeRadio::new(addr);
        let regs = radio.regs();
        let (radio, hold) = Held::new(radio);
        let daemon =
            CivDaemon::start_with_link(Box::new(radio), addr, 0, 1, Some(model), link).unwrap();
        hold.until(daemon.engine.stop_flag());
        hold.wait_held();
        let before = regs.lock().unwrap().log.len();
        let t0 = std::time::Instant::now();
        drop(daemon);
        (wire_since(&regs, before), t0.elapsed())
    }

    /// ⛔ THE TEARDOWN'S KEY-UP REACHES THE RADIO EVEN WHEN THE ENGINE CANNOT GET TO IT IN TIME.
    /// Drop queues the key-up and waits 4 × the link's deadline + 100 ms for it, 1.3 s on a serial
    /// bus. An engine held past that (requests ahead of it the radio never answered, a stalled
    /// thread) was then stopped with the key-up still queued, and the key-up never went out: a
    /// keyed radio stayed keyed. Now the engine writes it once on its way out, and nothing else.
    #[test]
    fn the_teardown_key_up_reaches_the_radio_from_an_engine_held_past_the_wait() {
        let (wire, took) = teardown_held(Link::serial());
        assert!(
            took >= Duration::from_millis(1_200),
            "the wait ran out first: {took:?}"
        );
        assert_eq!(
            wire,
            vec![(0x1C, vec![0x00, 0x00])],
            "the key-up, once, and nothing else"
        );
    }

    /// The same on the link the radio's network connection starts its daemon with (`icomlan`): a
    /// 1 s deadline, so a 4.1 s wait, and keying refused, which never refuses an unkey. The
    /// transport here is the fake radio; the network session's own delivery of the teardown
    /// key-up is `icomlan`'s `dropping_the_daemon_unkeys_then_gives_the_token_back_then_disconnects`.
    #[cfg(feature = "device")]
    #[test]
    fn on_the_network_link_too_the_teardown_key_up_reaches_the_radio_from_a_held_engine() {
        let (wire, took) = teardown_held(Link {
            deadline: crate::icomlan::LAN_DEADLINE,
            keying: KeyingPolicy::Refused(crate::icomlan::KEYING_REFUSED),
            shared: false,
        });
        assert!(
            took >= Duration::from_millis(4_000),
            "the wait ran out first: {took:?}"
        );
        assert_eq!(
            wire,
            vec![(0x1C, vec![0x00, 0x00])],
            "the key-up, once, and nothing else"
        );
    }

    // ===== THE Po METER IN WATTS, PER RADIO AND BAND =====
    //
    // Icom's own CI-V references give the Po meter as a PERCENTAGE of the radio's output
    // (`0000=0% ~ 0143=50% ~ 0213=100%`), and the manuals call it "the relative RF output
    // power". So the same raw reading is a different number of watts on a 10 W radio and on
    // a 100 W one — and on the IC-9700 and IC-905, on a different band. Citations at
    // [`commands::po_full_scale_watts`].

    /// The watts the daemon answers for a Po meter reading of `raw`, with the radio's dial
    /// at `hz` (read back, so the engine's state holds it, as the dial poll leaves it).
    fn po_watts_at(addr: u8, model: Option<IcomModel>, hz: u64, raw: u16) -> Option<String> {
        let (_e, b, regs) = backend_on(addr, model);
        assert!(b.set_freq(hz), "the fixture tunes {hz}");
        assert_eq!(b.freq_hz(), hz);
        regs.lock().unwrap().po_raw = raw;
        b.level("RFPOWER_METER_WATTS")
    }

    #[test]
    fn the_po_meter_reads_watts_on_the_radios_own_scale() {
        let ic705 = Some(IcomModel::Ic705);
        let ic9700 = Some(IcomModel::Ic9700);
        let ic905 = Some(IcomModel::Ic905);
        let ic7300 = Some(IcomModel::Ic7300);
        // THE REPORT: a 10 W IC-705 at full output read about 100 W.
        assert_eq!(
            po_watts_at(0xA4, ic705, 14_074_000, 213).as_deref(),
            Some("10.0")
        );
        assert_eq!(
            po_watts_at(0xA4, ic705, 144_174_000, 143).as_deref(),
            Some("5.0")
        );
        // IC-9700: 100 W on 2 m, 75 W on 70 cm, 10 W on 23 cm, all at the meter's 100%.
        assert_eq!(
            po_watts_at(0xA2, ic9700, 144_174_000, 213).as_deref(),
            Some("100.0")
        );
        assert_eq!(
            po_watts_at(0xA2, ic9700, 432_174_000, 213).as_deref(),
            Some("75.0")
        );
        assert_eq!(
            po_watts_at(0xA2, ic9700, 1_296_174_000, 213).as_deref(),
            Some("10.0")
        );
        // IC-905: 10 W up to 23 cm, 2 W on 2.4/5.6 GHz, and no rated figure for 10 GHz
        // (an option transverter's), so no watts at all rather than a guessed number.
        assert_eq!(
            po_watts_at(0xAC, ic905, 432_174_000, 213).as_deref(),
            Some("10.0")
        );
        assert_eq!(
            po_watts_at(0xAC, ic905, 2_304_100_000, 213).as_deref(),
            Some("2.0")
        );
        assert_eq!(po_watts_at(0xAC, ic905, 10_368_100_000, 213), None);
        // The IC-7300 is unchanged on HF and 6 m — and 50 W on its 70 MHz band.
        assert_eq!(
            po_watts_at(0x94, ic7300, 14_074_000, 213).as_deref(),
            Some("100.0")
        );
        assert_eq!(
            po_watts_at(0x94, ic7300, 50_313_000, 143).as_deref(),
            Some("50.0")
        );
        assert_eq!(
            po_watts_at(0x94, ic7300, 70_200_000, 213).as_deref(),
            Some("50.0")
        );
        // A radio this build cannot name has no known scale: no watts.
        assert_eq!(po_watts_at(0x94, None, 14_074_000, 213), None);
    }

    #[test]
    fn the_po_meter_has_no_band_to_scale_by_while_a_satellite_split_transmits_on_sub() {
        // Satellite mode transmits out of the SUB band, whose dial the state does not hold:
        // downlink 435 MHz (75 W) on Main, uplink 145 MHz (100 W) on Sub. Either scale could
        // be wrong, so no watts. The positive control: the same radio, same reading, before
        // the split, answers.
        let (_d, port, regs) = daemon_with_regs();
        let (mut c, mut rd) = client(port);
        assert_eq!(roundtrip(&mut c, &mut rd, "F 435640000\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "f\n"), "435640000\n");
        regs.lock().unwrap().po_raw = 213;
        assert_eq!(
            roundtrip(&mut c, &mut rd, "l RFPOWER_METER_WATTS\n"),
            "75.0\n"
        );
        assert_eq!(roundtrip(&mut c, &mut rd, "S 1 Sub\n"), "RPRT 0\n");
        assert_eq!(roundtrip(&mut c, &mut rd, "I 145965000\n"), "RPRT 0\n");
        assert_eq!(
            roundtrip(&mut c, &mut rd, "l RFPOWER_METER_WATTS\n"),
            "RPRT -5\n",
            "not now, rather than no such meter: it answers again after the split"
        );
    }

    /// #646: what one missed Po reading used to cost. The daemon answered it `RPRT -11`, "no such
    /// meter", so the radio loop went over to `RFPOWER_METER` as a share of the rated watts for
    /// the rest of the link, and the daemon answered THAT in watts: 9.1 W read as 910 W. A miss is
    /// the radio not answering, and `RFPOWER_METER` is a share, as it is in Hamlib.
    #[test]
    fn a_missed_po_reading_is_not_a_missing_meter_and_the_share_is_a_share() {
        let (e, b, regs) = backend_on(0x94, Some(IcomModel::Ic7300));
        assert!(b.set_freq(14_074_000));
        assert_eq!(b.freq_hz(), 14_074_000);
        regs.lock().unwrap().po_raw = 143;
        assert_eq!(
            b.try_level("RFPOWER_METER_WATTS"),
            Some(Ok("50.0".to_string()))
        );
        assert_eq!(b.try_level("RFPOWER_METER"), Some(Ok("0.500".to_string())));
        // A QRP radio's share is of its own full output too, not of 100 W.
        let (_e2, qrp, qrp_regs) = backend_on(0xA4, Some(IcomModel::Ic705));
        qrp_regs.lock().unwrap().po_raw = 143;
        assert_eq!(qrp.level("RFPOWER_METER").as_deref(), Some("0.500"));

        // The link goes quiet: neither name is "no such meter".
        drop(e);
        for name in ["RFPOWER_METER_WATTS", "RFPOWER_METER"] {
            assert_eq!(b.try_level(name), Some(Err(SetFault::NoAnswer)), "{name}");
        }
        // A radio this build cannot name has no such meter, as before; nor is any other level's
        // miss reworded.
        let (_e3, unknown, _) = backend_on(0x94, None);
        assert_eq!(unknown.try_level("RFPOWER_METER_WATTS"), None);
        assert_eq!(unknown.try_level("RFPOWER_METER"), None);
        assert_eq!(b.try_level("SWR"), None);
    }

    /// #633: the compressor level this link serves reads as the same step as Hamlib's Icom
    /// backend reads it, for every byte the radio can answer. Hamlib hands the byte over 255 to
    /// six places (`%f`); a reading rounded coarser than the byte puts the bytes at a step's
    /// edge on the neighbouring step.
    #[test]
    fn every_compressor_byte_reads_as_the_step_hamlib_reads_it_as() {
        let (_e, b, regs) = backend_on(0x94, None);
        let step = |reading: &str| commands::comp_level_from_read(reading.parse::<f32>().unwrap());
        for byte in 0..=255u16 {
            regs.lock().unwrap().levels.insert(commands::LVL_COMP, byte);
            let served = b.level("COMP").expect("a COMP reading");
            let hamlib = format!("{:.6}", f32::from(byte) / 255.0);
            let own = f32::from((byte * 11 / 256).min(10)) / 10.0;
            assert_eq!(step(&hamlib), own, "byte {byte} through Hamlib ({hamlib})");
            assert_eq!(
                step(&served),
                own,
                "byte {byte} through this link ({served})"
            );
        }
    }

    // ── A STOP AND A PTT WRITE DO NOT WAIT FOR A METER'S ANSWER ──────────────────────────────

    use super::super::engine::tests_support::{piece_after, Pieces, SlowRadio};

    /// How the radio treats the FIRST meter question; it answers every later one in 5 ms.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum FirstMeter {
        Answers,
        /// `FA`: it has no such reading now.
        Refuses,
        /// Its answer never arrives.
        Lost,
        /// The two halves of its answer 20 ms apart.
        InTwo,
    }

    /// What ends the wait for a meter.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Ends {
        /// Stop TX, and the unkey once the question is over: the radio loop's own order.
        Stop,
        /// The unkey itself, from another connection.
        Unkey,
        /// …or a key.
        Key,
    }

    /// An IC-7300's backend on `radio`, which has `deadline` for each answer, with a stop handle.
    fn on_slow_radio(
        radio: SlowRadio,
        deadline: Duration,
        shared: bool,
    ) -> (CivEngine, CivBackend, tempo_app::engine::StopTx, Written) {
        let (model, written) = (Some(IcomModel::Ic7300), radio.written.clone());
        let e = CivEngine::start_on_bus(Box::new(radio), 0x94, model, deadline, shared);
        let b = CivBackend::new(e.handle(), 0x94, Arc::default(), 1, model);
        let stop = tempo_app::engine::StopTx::default();
        *b.stop_tx.lock().unwrap() = Some(stop.clone());
        assert!(b.set_ptt(false), "premise: past the start's housekeeping");
        written.lock().unwrap().clear();
        (e, b, stop, written)
    }

    fn from_radio(cmd: u8, data: &[u8]) -> Vec<u8> {
        let mut bytes = vec![0xFE, 0xFE, 0xE0, 0x94, cmd];
        bytes.extend_from_slice(data);
        bytes.push(0xFD);
        bytes
    }

    /// The SWR meter's `nth` reading (raw 48, 80, 120: each its own).
    fn reading(nth: usize) -> [u8; 2] {
        [[0x00, 0x48], [0x00, 0x80], [0x01, 0x20]][nth.min(2)]
    }

    fn swr(nth: usize) -> Option<String> {
        let raw = [48, 80, 120][nth];
        Some(format!("{:.2}", commands::swr_from_raw(raw)))
    }

    /// The radio of one scene: PTT is answered in 5 ms, the first meter question `ms` after it.
    fn slow_meter(first: FirstMeter, ms: u64) -> impl FnMut(&Frame) -> Pieces + Send {
        let mut asked = 0;
        move |f| {
            if f.cmd != 0x15 {
                return piece_after(5, from_radio(0xFB, &[]));
            }
            let [hi, lo] = reading(asked);
            let answer = from_radio(0x15, &[f.data[0], hi, lo]);
            asked += 1;
            match first {
                _ if asked > 1 => piece_after(5, answer),
                FirstMeter::Answers => piece_after(ms, answer),
                FirstMeter::Refuses => piece_after(ms, from_radio(0xFA, &[])),
                FirstMeter::Lost => Vec::new(),
                FirstMeter::InTwo => {
                    let (a, b) = answer.split_at(6);
                    let mut pieces = piece_after(ms, a.to_vec());
                    pieces.extend(piece_after(ms + 20, b.to_vec()));
                    pieces
                }
            }
        }
    }

    /// One scene: a meter question, `ends` `at` ms into it, then a key, the same question, an unkey.
    /// `Err`: what was wrong.
    fn a_stop_in_a_meter_question(
        (first, ms, at): (FirstMeter, u64, u64),
        ends: Ends,
        (echo, far, shared): (bool, bool, bool),
    ) -> Result<(), String> {
        let mut radio = SlowRadio::new(slow_meter(first, ms));
        (radio.echo, radio.far) = (echo, far);
        let (_e, b, stop, written) = on_slow_radio(radio, Duration::from_secs(2), shared);
        let on = ends == Ends::Key;
        let (first_read, ptt) = std::thread::scope(|s| {
            let read = s.spawn(|| b.level("SWR"));
            while !written.lock().unwrap().iter().any(|(_, f)| f.cmd == 0x15) {
                std::thread::sleep(Duration::from_millis(1));
            }
            std::thread::sleep(Duration::from_millis(at));
            if ends == Ends::Stop {
                stop.press();
                let read = read.join().unwrap();
                return (read, b.set_ptt(on));
            }
            let ptt = b.set_ptt(on);
            (read.join().unwrap(), ptt)
        });
        // (Past the stop: the last look before a key would refuse it, which is not what is asked.)
        *b.stop_tx.lock().unwrap() = Some(Default::default());
        let key = b.set_ptt(true);
        let again = b.level("SWR");
        let last = b.set_ptt(false);
        let ptts: Vec<u8> = written
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, f)| f.cmd == 0x1C)
            .map(|(_, f)| f.data[1])
            .collect();
        let told = first_read.is_none() || first_read == swr(0);
        if ptt && key && last && told && again == swr(1) && ptts == [u8::from(on), 1, 0] {
            return Ok(());
        }
        Err(format!(
            "ptt {ptt}, key {key}, last {last}; read {first_read:?}, then {again:?}; wire {ptts:?}"
        ))
    }

    /// ⛔ THE LATE ANSWER OF A METER QUESTION GIVEN UP FOR A STOP, A KEY OR AN UNKEY IS NEVER TAKEN
    /// FOR ANYTHING ELSE: not for the PTT's own answer, nor for the next reading of the same meter.
    /// At every moment of the exchange, with and without echo, the answer whole, refused, lost or in
    /// two pieces: each PTT write goes out once, in order, and is answered as the radio answered it.
    #[test]
    fn a_meter_given_up_for_a_stop_answers_nothing_else() {
        let mut scenes = Vec::new();
        for link in [
            (false, false, false),
            (true, false, false),
            (false, true, false),
            (true, true, true),
        ] {
            for ms in [5, 40, 120, 200] {
                for at in [1, 30, 60, 110, 190] {
                    if at > ms + 30 {
                        continue; // answered long before
                    }
                    for first in [
                        FirstMeter::Answers,
                        FirstMeter::Refuses,
                        FirstMeter::Lost,
                        FirstMeter::InTwo,
                    ] {
                        for ends in [Ends::Stop, Ends::Unkey, Ends::Key] {
                            scenes.push(((first, ms, at), ends, link));
                        }
                    }
                }
            }
        }
        let next = std::sync::atomic::AtomicUsize::new(0);
        let bad = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            for _ in 0..64 {
                s.spawn(|| {
                    while let Some(scene) = scenes.get(next.fetch_add(1, Ordering::SeqCst)) {
                        if let Err(why) = a_stop_in_a_meter_question(scene.0, scene.1, scene.2) {
                            bad.lock().unwrap().push(format!("{scene:?}: {why}"));
                        }
                    }
                });
            }
        });
        let bad = bad.into_inner().unwrap();
        assert!(
            bad.is_empty(),
            "{} of {}:\n{}",
            bad.len(),
            scenes.len(),
            bad.join("\n")
        );
    }

    /// ⛔ A STOP, A KEY AND AN UNKEY DO NOT WAIT FOR A METER THE RADIO DOES NOT ANSWER. Here it has
    /// ten seconds for each answer, so a PTT write that waited for it would be as late.
    #[test]
    fn no_ptt_write_waits_for_a_silent_meter() {
        for shared in [false, true] {
            for ends in [Ends::Stop, Ends::Unkey, Ends::Key] {
                let radio = SlowRadio::new(slow_meter(FirstMeter::Lost, 0));
                let (_e, b, stop, _) = on_slow_radio(radio, Duration::from_secs(10), shared);
                let asked = std::time::Instant::now();
                std::thread::scope(|s| {
                    let read = s.spawn(|| b.level("SWR"));
                    std::thread::sleep(Duration::from_millis(50));
                    if ends == Ends::Stop {
                        stop.press();
                        assert_eq!(read.join().unwrap(), None);
                    }
                    assert!(b.set_ptt(ends == Ends::Key), "{ends:?}: answered");
                });
                let took = asked.elapsed();
                assert!(took < Duration::from_secs(5), "{ends:?}: {took:?}");
            }
        }
    }

    /// ⛔ A HEALTHY RADIO'S ANSWER IS LET IN, a stop pressed or not: the unkey never goes out into an
    /// answer on its way, where a one-wire bus would lose both. The stop is pressed as the question
    /// goes out. One radio answers in 3 ms, its echo first; the other's bus is so slow that the
    /// echo takes 60 ms and the answer 75 more. (Ten tries: a stall of 25 ms on a loaded PC gives one
    /// up, rightly.)
    #[test]
    fn a_stop_lets_a_healthy_radio_answer_first() {
        for slow_bus in [false, true] {
            let read = (0..10).any(|_| {
                let pressed = tempo_app::engine::StopTx::default();
                let (press, mut answer) = (pressed.clone(), slow_meter(FirstMeter::Answers, 3));
                let mut radio = SlowRadio::new(move |f| {
                    let whole = answer(f);
                    if f.cmd != 0x15 {
                        return whole;
                    }
                    press.press();
                    if !slow_bus {
                        return whole;
                    }
                    // Echo, then answer, two bytes every 15 ms.
                    let bytes = [f.to_bytes(), whole[0].1.clone()].concat();
                    let pieces = bytes.chunks(2).zip(1..);
                    pieces
                        .map(|(two, n)| (Duration::from_millis(15 * n), two.to_vec()))
                        .collect()
                });
                radio.echo = !slow_bus;
                let (_e, b, ..) = on_slow_radio(radio, Duration::from_secs(2), false);
                *b.stop_tx.lock().unwrap() = Some(pressed);
                b.level("SWR") == swr(0)
            });
            assert!(read, "slow bus {slow_bus}: every answer was given up");
        }
    }

    /// A meter given up at the end of an over does not hold back the scope's picture after it: the
    /// three seconds are for a scope read given up around a key.
    #[test]
    fn a_meter_given_up_does_not_hold_back_the_scope() {
        let mut slow = slow_meter(FirstMeter::Lost, 0);
        let radio = SlowRadio::new(move |f| match (f.cmd, f.data.as_slice()) {
            (0x27, [0x10]) => piece_after(5, from_radio(0x27, &[0x10, 0x01])),
            _ => slow(f),
        });
        let (e, b, stop, written) = on_slow_radio(radio, Duration::from_secs(2), false);
        std::thread::scope(|s| {
            let read = s.spawn(|| b.level("SWR"));
            std::thread::sleep(Duration::from_millis(50));
            stop.press();
            assert_eq!(read.join().unwrap(), None, "premise: given up");
        });
        assert!(b.set_ptt(false));
        e.set_scope_enabled(true);
        let from = std::time::Instant::now();
        while !written.lock().unwrap().iter().any(|(_, f)| f.cmd == 0x27) {
            let waited = from.elapsed();
            assert!(waited < Duration::from_secs(2), "no scope read yet");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// ⛔ A METER THE RADIO ANSWERS LATE IS STILL READ WHILE NOBODY STOPS ANYTHING: the high-SWR stop
    /// lives on these readings, and a radio of 40 to 200 ms must not be blind to it.
    #[test]
    fn a_late_meter_is_still_read_while_nobody_stops() {
        for ms in [40, 80, 200] {
            let radio = SlowRadio::new(slow_meter(FirstMeter::Answers, ms));
            let (_e, b, ..) = on_slow_radio(radio, Duration::from_secs(2), false);
            assert_eq!(b.level("SWR"), swr(0), "{ms} ms");
        }
    }

    /// ⛔ A KEY AND THE UNKEY BEHIND IT, both waiting while a meter is late, go out in that order.
    #[test]
    fn a_key_and_its_unkey_behind_a_late_meter_keep_their_order() {
        let radio = SlowRadio::new(slow_meter(FirstMeter::Lost, 0));
        let (e, b, _, written) = on_slow_radio(radio, Duration::from_secs(2), false);
        std::thread::scope(|s| {
            s.spawn(|| b.level("SWR"));
            while !written.lock().unwrap().iter().any(|(_, f)| f.cmd == 0x15) {
                std::thread::sleep(Duration::from_millis(1));
            }
            // Straight into the engine's channel, one behind the other.
            let h = e.handle();
            let on = s.spawn(move || h.transact(commands::set_ptt(0x94, true), Expect::Ack));
            std::thread::sleep(Duration::from_millis(5));
            assert!(b.set_ptt(false));
            assert!(on.join().unwrap().is_ok());
        });
        let ptts: Vec<u8> = written
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, f)| f.cmd == 0x1C)
            .map(|(_, f)| f.data[1])
            .collect();
        assert_eq!(ptts, [1, 0]);
    }
}
