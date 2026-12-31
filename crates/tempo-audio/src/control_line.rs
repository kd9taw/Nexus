//! Opening a serial port that carries NO data — only its DTR/RTS control lines.
//!
//! Three transmit paths open a port purely to toggle a control line: the CW keyline
//! keyer ([`crate::serial_keyer`]), the true-FSK RTTY keyer ([`crate::rtty_fsk`]), and
//! serial PTT ([`crate::rig`]). None of them ever writes a byte to TxD, so the baud
//! rate is functionally meaningless — but it is not optional. The OS still programs the
//! UART (a Windows DCB) with it at open time, and a rig's USB-serial firmware is free to
//! REJECT a particular rate outright.
//!
//! FIELD REPORT (DA6IT, Yaesu FTX-1, 2026-07): the FTX-1's built-in Standard COM port
//! fails to open at exactly 1200 baud — Windows returns "A device attached to the system
//! is not functioning" — while 2400/4800/9600/19200/38400 all open fine. Nexus hardcoded
//! 1200 at all three call sites, so CW keying, FSK RTTY, and serial PTT were dead on a
//! brand-new rig because of a parameter that carries no meaning on the wire.
//!
//! So: ask for 9600 (the rate every keyline interface accepts) and, if the open fails,
//! walk DOWN a small ladder before giving up. This is deliberately NOT a setting — a
//! parameter with no on-air effect should heal itself rather than land in Settings for
//! the operator to guess at, and the ladder keeps 1200 at its tail so an interface that
//! only likes the historical rate still works.
//!
//! It also owns the IDLE-STATE rule ([`idle_both_lines`]), because that rule turned out to
//! be a property of opening a port rather than of any one caller — see its own docs.
//!
//! NOT for ports that carry data: the WinKeyer's 1200 baud is a PROTOCOL rate (K1EL host
//! mode) and CAT/CI-V ports use the operator's configured rate. Both are real serial
//! traffic where the rate has to match the far end. Those ports still need the idle rule —
//! `civ::broker::CivDaemon::start` opens a CI-V port at the operator's baud and calls
//! [`idle_both_lines`] itself.

/// Baud rates tried, in order, when opening a control-line-only port: the first is the
/// default, the rest are the fallback ladder. Most- to least- universally accepted,
/// ending at the value Nexus used to hardcode.
pub const BAUD_LADDER: [u32; 5] = [9600, 19200, 4800, 2400, 1200];

/// Read timeout for a control-line-only port. Nothing is ever read from it; this just
/// keeps a pathological driver from blocking the keying thread.
pub const OPEN_TIMEOUT_MS: u64 = 200;

/// Just enough of a serial port to state the idle rule — so the rule is unit-testable with
/// no hardware, which is the only reason it can have a test at all.
pub trait ControlLinePins {
    fn set_dtr(&mut self, on: bool) -> std::io::Result<()>;
    fn set_rts(&mut self, on: bool) -> std::io::Result<()>;
}

#[cfg(feature = "serial")]
impl ControlLinePins for Box<dyn serialport::SerialPort> {
    fn set_dtr(&mut self, on: bool) -> std::io::Result<()> {
        (**self)
            .write_data_terminal_ready(on)
            .map_err(std::io::Error::other)
    }
    fn set_rts(&mut self, on: bool) -> std::io::Result<()> {
        (**self)
            .write_request_to_send(on)
            .map_err(std::io::Error::other)
    }
}

/// ⚠️ CRITICAL (stuck PTT): drive DTR **and** RTS deasserted, right after opening a port.
///
/// The kernel asserts DTR and RTS when a serial port is opened, and `serialport`'s
/// `dtr_on_open(false)` is documented as unreliable on Linux. Every path that opens a port
/// then manages at most ONE line — the CW keyer keys its keyline, the FSK keyer keys its
/// keyline, serial PTT keys the PTT line, the native CI-V daemon keys nothing at all — so
/// the line each of them does NOT manage stays asserted for the whole session. On a
/// conventional interface (DTR = key, RTS = PTT) that is the rig held in transmit from the
/// moment you connect, with nothing in Nexus that would take it back down.
///
/// Deasserted is the correct idle for every one of those wirings: key up, PTT off, FSK mark.
///
/// **This lived as a comment and a copy-pasted pair of calls in two of the four openers**
/// (`serial_keyer`, `rtty_fsk`); the other two — `rig::Rig::serial_ptt` and
/// `civ::broker::CivDaemon::start` — simply did not have it. A rule that has to be remembered
/// at each call site is a rule that will be missed at the next one, so it is one function now,
/// called from the opener itself where it can be, and by name where the port carries data and
/// therefore cannot go through [`open_control_line_port`].
///
/// Errors are swallowed deliberately: a port that refuses a control-line write is still a
/// port we want to key on (some virtual/BT ports refuse), and the caller's own first real
/// operation is where a dead port should surface.
pub fn idle_both_lines<P: ControlLinePins + ?Sized>(port: &mut P) {
    let _ = port.set_dtr(false);
    let _ = port.set_rts(false);
}

/// Walk [`BAUD_LADDER`] and return the first successful open plus the rate that worked.
///
/// `open` is the only thing that touches hardware, so the fallback behaviour is unit
/// testable with no serial port. On total failure the error names the port, EVERY rate
/// tried, and the underlying OS error text — that string is the whole diagnosis. (The
/// message this replaced guessed at causes and withheld what the OS actually said, which
/// is why the FTX-1 report had to be diagnosed by hand in PowerShell.)
pub fn open_first_working_baud<T, E: std::fmt::Display>(
    port: &str,
    open: impl FnMut(u32) -> Result<T, E>,
) -> Result<(T, u32), String> {
    open_first_working_baud_checked(port, || Ok(()), open)
}

/// Check permission immediately before each actual port-open attempt. A
/// rejected check ends the ladder; it is not another unsupported baud rate.
fn open_first_working_baud_checked<T, E: std::fmt::Display>(
    port: &str,
    mut before_open: impl FnMut() -> Result<(), String>,
    mut open: impl FnMut(u32) -> Result<T, E>,
) -> Result<(T, u32), String> {
    let mut last_err = String::new();
    for &baud in &BAUD_LADDER {
        before_open()?;
        match open(baud) {
            Ok(handle) => return Ok((handle, baud)),
            Err(e) => last_err = e.to_string(),
        }
    }
    let tried = BAUD_LADDER
        .iter()
        .map(|b| b.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Err(format!(
        "couldn't open {port} at any baud rate (tried {tried}) — the system said: {last_err}"
    ))
}

/// Open `port` for control-line-only use (DTR/RTS toggling), walking [`BAUD_LADDER`]
/// until one rate is accepted. **Both control lines come back deasserted** — see
/// [`idle_both_lines`] for why that is the opener's job and not the caller's.
#[cfg(feature = "serial")]
pub fn open_control_line_port(port: &str) -> std::io::Result<Box<dyn serialport::SerialPort>> {
    open_control_line_port_checked(port, || Ok(()))
}

/// ⛔ ONE HANDLE PER PORT, SHARED BY THE LINES KEYED ON IT (#492).
///
/// A COM port opens once: a second open of a port that is already open is refused (Windows:
/// "Access is denied."). The FSK keyer ([`crate::rtty_fsk`]) and serial PTT ([`crate::rig`])
/// key DIFFERENT lines of what is commonly the SAME port — DTR = FSK, RTS = PTT, the wiring
/// `rtty_fsk` itself names as the common one — and each opened the port for itself, so
/// whichever came second failed and the over never keyed. EXTFSK keys both through one
/// handle (`CFSK::SetHandle(hPort, nFSK, nPTT)`, github.com/ja7ude/EXTFSK64 `Main.cpp`), and
/// so does this: [`Self::open`] hands a holder the handle already open for that port, and
/// opens it — idling both lines, [`idle_both_lines`] — only when nobody holds it. The second
/// holder must NOT idle the lines: one of them is the first holder's, possibly keyed.
///
/// Each holder owns the lines IT raises. Dropping a holder lowers every line it left asserted
/// and touches no other, so PTT letting go never moves the FSK line and the keyer going never
/// drops PTT under the other path's feet; the port closes when the last holder goes. That the
/// two never claim the same line is the engine's guard (`Engine::rtty_tx_gate`), as EXTFSK's
/// option buttons refuse to pick one line for both.
///
/// Names match by [`crate::ports::same_port`], the rule the engine's keyline guards read ports
/// by (`Engine::serial_ptt_keys`): case, the spaces around a name, a Win32 `\\.\` prefix and a
/// mac `/dev/tty.*` against its `/dev/cu.*` twin change nothing. ⛔ The twins are one device: every
/// holder opens the healed name now ([`Self::open`]), but a twin left unhealed (its cu node absent
/// at one open) matched by case alone would open the device afresh, and a fresh open idles both
/// lines under the first holder's key. A holder's lock survives a panicked holder (poison is ignored): an unkey
/// must always reach the port.
#[cfg(feature = "serial")]
pub struct SharedControlLines {
    port: SharedPort,
    /// The lines this holder last asked to assert — what its drop lowers.
    dtr: bool,
    rts: bool,
}

#[cfg(feature = "serial")]
type SharedPort = std::sync::Arc<std::sync::Mutex<Box<dyn serialport::SerialPort>>>;

/// The ports open now, by name. Entries are weak: the port closes with its last holder.
#[cfg(feature = "serial")]
type OpenPorts = std::sync::Mutex<
    Vec<(
        String,
        std::sync::Weak<std::sync::Mutex<Box<dyn serialport::SerialPort>>>,
    )>,
>;

#[cfg(all(feature = "serial", not(test)))]
static OPEN_PORTS: OpenPorts = std::sync::Mutex::new(Vec::new());

// TESTS ONLY: per thread, as [`fake_ports`] is — a test's ports, and so its handles, are its own.
#[cfg(all(feature = "serial", test))]
thread_local! {
    static OPEN_PORTS: OpenPorts = const { std::sync::Mutex::new(Vec::new()) };
}

#[cfg(feature = "serial")]
fn with_open_ports<R>(
    f: impl FnOnce(
        &mut Vec<(
            String,
            std::sync::Weak<std::sync::Mutex<Box<dyn serialport::SerialPort>>>,
        )>,
    ) -> R,
) -> R {
    #[cfg(not(test))]
    let r = f(&mut OPEN_PORTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner));
    #[cfg(test)]
    let r =
        OPEN_PORTS.with(|p| f(&mut p.lock().unwrap_or_else(std::sync::PoisonError::into_inner)));
    r
}

#[cfg(feature = "serial")]
impl SharedControlLines {
    /// Hold `port`: the handle already open for it, else a fresh open
    /// ([`open_control_line_port`], both lines idled). The stored name is healed first
    /// ([`crate::ports::heal_stored_port`]), as the CAT and serial PTT transport heals it: a mac
    /// `/dev/tty.*` opens as its `/dev/cu.*` twin (the tty node waits on carrier detect) and a
    /// `~/` path as the home directory's. Every holder (the FSK keyer, the CW keyline, serial PTT)
    /// so opens the node CAT and PTT open, whatever name it was handed.
    pub fn open(port: &str) -> std::io::Result<Self> {
        let port = crate::ports::heal_stored_port(port.to_string());
        Self::open_with(&port, || open_control_line_port(&port))
    }

    /// [`Self::open`] for a Remote selection's serial PTT release: a fresh open carries the
    /// permission ([`open_control_line_port_permitted`]). Holding a handle that is already
    /// open changes no line, so it needs none; the release write checks it as it always has.
    /// The name is healed as [`Self::open`] heals it.
    pub(crate) fn open_permitted(
        port: &str,
        permission: &tempo_app::remote_control::WritePermission,
    ) -> std::io::Result<Self> {
        let port = crate::ports::heal_stored_port(port.to_string());
        Self::open_with(&port, || {
            open_control_line_port_permitted(&port, permission)
        })
    }

    fn open_with(
        port: &str,
        fresh: impl FnOnce() -> std::io::Result<Box<dyn serialport::SerialPort>>,
    ) -> std::io::Result<Self> {
        with_open_ports(|open| {
            open.retain(|(_, held)| held.strong_count() > 0);
            let shared = open
                .iter()
                .find(|(name, _)| crate::ports::same_port(name, port))
                .and_then(|(_, held)| held.upgrade());
            let port = match shared {
                Some(shared) => shared,
                None => {
                    let shared = std::sync::Arc::new(std::sync::Mutex::new(fresh()?));
                    open.push((port.to_string(), std::sync::Arc::downgrade(&shared)));
                    shared
                }
            };
            Ok(Self {
                port,
                dtr: false,
                rts: false,
            })
        })
    }

    /// Whether any holder still holds `port` (named as [`Self::open`] matches it). Once none
    /// does, the port is closed, and closing it let its control lines drop.
    pub fn held(port: &str) -> bool {
        with_open_ports(|open| {
            open.iter()
                .any(|(name, held)| crate::ports::same_port(name, port) && held.strong_count() > 0)
        })
    }

    /// Lower `line` of `port` through the handle another holder keeps open: a key-up its own holder
    /// could not get out before it went. Opens nothing and raises nothing. Whether it is known down:
    /// the write went out, or no holder is left (as [`Self::held`]).
    pub fn lower_if_held(port: &str, line: crate::serial_keyer::KeyLine) -> bool {
        match Self::open_with(port, || Err(std::io::Error::other("not held"))) {
            Err(_) => true,
            Ok(mut held) => match line {
                crate::serial_keyer::KeyLine::Dtr => held.set_dtr(false),
                crate::serial_keyer::KeyLine::Rts => held.set_rts(false),
            }
            .is_ok(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Box<dyn serialport::SerialPort>> {
        self.port
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[cfg(feature = "serial")]
impl ControlLinePins for SharedControlLines {
    // ⛔ A RAISE IS RECORDED BEFORE THE WRITE AND A LOWER ONLY AFTER IT SUCCEEDS: a failed raise
    // is still lowered on drop, and a failed lower is RETRIED on drop. Recording the lower first
    // made a failed unkey look done, so the drop skipped it — and with the other holder keeping
    // the port open (no close to drop the lines), PTT stayed asserted: the stuck-TX class.
    fn set_dtr(&mut self, on: bool) -> std::io::Result<()> {
        if on {
            self.dtr = true;
        }
        let written = self.lock().set_dtr(on);
        if !on && written.is_ok() {
            self.dtr = false;
        }
        written
    }
    fn set_rts(&mut self, on: bool) -> std::io::Result<()> {
        if on {
            self.rts = true;
        }
        let written = self.lock().set_rts(on);
        if !on && written.is_ok() {
            self.rts = false;
        }
        written
    }
}

#[cfg(feature = "serial")]
impl Drop for SharedControlLines {
    fn drop(&mut self) {
        if self.dtr {
            let _ = self.set_dtr(false);
        }
        if self.rts {
            let _ = self.set_rts(false);
        }
    }
}

/// TESTS ONLY: control-line ports that exist only in memory, for tests that need a keying port
/// without hardware. A port opens EXCLUSIVELY, as a real one does: while a handle to it lives,
/// another open fails, the way Windows answers "Access is denied." And it comes back with both
/// lines deasserted, as [`idle_both_lines`] leaves a real one. Per thread, like the other test
/// doubles: a test's ports are its own — but an OPEN port carries its state with it, so a keying
/// thread the test spawned (the FSK keyer's) writes the same lines the test reads. Every line
/// write is also logged ([`log`]), for tests that need the sequence and not just the last level.
#[cfg(all(test, feature = "serial"))]
pub(crate) mod fake_ports {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// Whether a handle holds the port, and the level of its two control lines.
    #[derive(Clone, Copy, Debug, Default, PartialEq)]
    pub(crate) struct State {
        pub(crate) held: bool,
        pub(crate) rts: bool,
        pub(crate) dtr: bool,
    }

    /// A port's lines, and every level they have been put at (after each write).
    #[derive(Default)]
    struct Port {
        state: State,
        log: Vec<State>,
        /// The next line write fails and changes nothing ([`fail_next_write`]).
        fail_next: bool,
        /// Every line write fails and changes nothing ([`fail_writes`]).
        fail_all: bool,
        /// Every write asked of the port, refused ones included ([`asked`]).
        asked: Vec<Asked>,
        /// Done once, while the port is being opened ([`while_opening`]).
        opening: Option<Box<dyn FnOnce() + Send>>,
    }

    /// One line write asked of a port: when, and the two levels it would leave.
    #[derive(Clone, Copy, Debug)]
    pub(crate) struct Asked {
        pub(crate) at: std::time::Instant,
        pub(crate) rts: bool,
        pub(crate) dtr: bool,
    }

    thread_local! {
        static PORTS: RefCell<HashMap<String, Arc<Mutex<Port>>>> = RefCell::new(HashMap::new());
    }

    /// Make `name` a fake port: nobody holding it, both lines low.
    pub(crate) fn install(name: &str) {
        PORTS.with(|p| p.borrow_mut().insert(name.to_string(), Arc::default()));
    }

    fn port(name: &str) -> Arc<Mutex<Port>> {
        PORTS.with(|p| Arc::clone(&p.borrow()[name]))
    }

    pub(crate) fn state(name: &str) -> State {
        port(name).lock().unwrap().state
    }

    /// Make the next line write to `name` fail, as a port that refuses a control-line write does,
    /// leaving the line where it was.
    pub(crate) fn fail_next_write(name: &str) {
        port(name).lock().unwrap().fail_next = true;
    }

    /// Make every line write to `name` fail from now on (or, `false`, go out again).
    pub(crate) fn fail_writes(name: &str, fail: bool) {
        port(name).lock().unwrap().fail_all = fail;
    }

    /// What happens while `name` is next being opened: an open can take a while.
    pub(crate) fn while_opening(name: &str, act: impl FnOnce() + Send + 'static) {
        port(name).lock().unwrap().opening = Some(Box::new(act));
    }

    /// Every write asked of the port since it was installed, oldest first: the refused ones too.
    pub(crate) fn asked(name: &str) -> Vec<Asked> {
        port(name).lock().unwrap().asked.clone()
    }

    /// The line levels after every write since the port was installed, oldest first.
    pub(crate) fn log(name: &str) -> Vec<State> {
        port(name).lock().unwrap().log.clone()
    }

    /// The opener's door: `None` for a name that is no fake port. `before_open` is the real
    /// opener's own check (a Remote selection's permission), made before the port is touched.
    pub(super) fn open(
        name: &str,
        before_open: impl FnOnce() -> Result<(), String>,
    ) -> Option<std::io::Result<Box<dyn serialport::SerialPort>>> {
        let shared = PORTS.with(|p| p.borrow().get(name).cloned())?;
        if let Err(reason) = before_open() {
            return Some(Err(std::io::Error::other(reason)));
        }
        let opening = shared.lock().unwrap().opening.take();
        if let Some(act) = opening {
            act();
        }
        let mut port = shared.lock().unwrap();
        if port.state.held {
            return Some(Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "Access is denied.",
            )));
        }
        port.state = State {
            held: true,
            rts: false,
            dtr: false,
        };
        drop(port);
        let port: Box<dyn serialport::SerialPort> = Box::new(FakePort {
            name: name.to_string(),
            port: shared,
        });
        Some(Ok(port))
    }

    struct FakePort {
        name: String,
        port: Arc<Mutex<Port>>,
    }

    impl FakePort {
        fn set(&self, line: impl FnOnce(&mut State)) -> serialport::Result<()> {
            let mut port = self.port.lock().unwrap_or_else(|e| e.into_inner());
            let mut wanted = port.state;
            line(&mut wanted);
            port.asked.push(Asked {
                at: std::time::Instant::now(),
                rts: wanted.rts,
                dtr: wanted.dtr,
            });
            if std::mem::take(&mut port.fail_next) || port.fail_all {
                return Err(serialport::Error::new(
                    serialport::ErrorKind::Unknown,
                    "the port refused the line write",
                ));
            }
            port.state = wanted;
            port.log.push(wanted);
            Ok(())
        }
    }

    impl Drop for FakePort {
        fn drop(&mut self) {
            self.port
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .state
                .held = false;
        }
    }

    impl std::io::Read for FakePort {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Ok(0)
        }
    }

    impl std::io::Write for FakePort {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl serialport::SerialPort for FakePort {
        fn name(&self) -> Option<String> {
            Some(self.name.clone())
        }
        fn baud_rate(&self) -> serialport::Result<u32> {
            Ok(super::BAUD_LADDER[0])
        }
        fn data_bits(&self) -> serialport::Result<serialport::DataBits> {
            Ok(serialport::DataBits::Eight)
        }
        fn flow_control(&self) -> serialport::Result<serialport::FlowControl> {
            Ok(serialport::FlowControl::None)
        }
        fn parity(&self) -> serialport::Result<serialport::Parity> {
            Ok(serialport::Parity::None)
        }
        fn stop_bits(&self) -> serialport::Result<serialport::StopBits> {
            Ok(serialport::StopBits::One)
        }
        fn timeout(&self) -> Duration {
            Duration::from_millis(super::OPEN_TIMEOUT_MS)
        }
        fn set_baud_rate(&mut self, _: u32) -> serialport::Result<()> {
            Ok(())
        }
        fn set_data_bits(&mut self, _: serialport::DataBits) -> serialport::Result<()> {
            Ok(())
        }
        fn set_flow_control(&mut self, _: serialport::FlowControl) -> serialport::Result<()> {
            Ok(())
        }
        fn set_parity(&mut self, _: serialport::Parity) -> serialport::Result<()> {
            Ok(())
        }
        fn set_stop_bits(&mut self, _: serialport::StopBits) -> serialport::Result<()> {
            Ok(())
        }
        fn set_timeout(&mut self, _: Duration) -> serialport::Result<()> {
            Ok(())
        }
        fn write_request_to_send(&mut self, level: bool) -> serialport::Result<()> {
            self.set(|state| state.rts = level)
        }
        fn write_data_terminal_ready(&mut self, level: bool) -> serialport::Result<()> {
            self.set(|state| state.dtr = level)
        }
        fn read_clear_to_send(&mut self) -> serialport::Result<bool> {
            Ok(false)
        }
        fn read_data_set_ready(&mut self) -> serialport::Result<bool> {
            Ok(false)
        }
        fn read_ring_indicator(&mut self) -> serialport::Result<bool> {
            Ok(false)
        }
        fn read_carrier_detect(&mut self) -> serialport::Result<bool> {
            Ok(false)
        }
        fn bytes_to_read(&self) -> serialport::Result<u32> {
            Ok(0)
        }
        fn bytes_to_write(&self) -> serialport::Result<u32> {
            Ok(0)
        }
        fn clear(&self, _: serialport::ClearBuffer) -> serialport::Result<()> {
            Ok(())
        }
        fn try_clone(&self) -> serialport::Result<Box<dyn serialport::SerialPort>> {
            Err(serialport::Error::new(
                serialport::ErrorKind::Unknown,
                "a fake port has one handle",
            ))
        }
        fn set_break(&self) -> serialport::Result<()> {
            Ok(())
        }
        fn clear_break(&self) -> serialport::Result<()> {
            Ok(())
        }
    }
}

/// Remote selection may need the incoming radio's serial PTT handle. Opening
/// itself can change line state, so every baud attempt carries the original
/// permission. Once opened, idle cleanup is unconditional even after expiry.
#[cfg(feature = "serial")]
pub(crate) fn open_control_line_port_permitted(
    port: &str,
    permission: &tempo_app::remote_control::WritePermission,
) -> std::io::Result<Box<dyn serialport::SerialPort>> {
    open_control_line_port_checked(port, || {
        permission
            .begin_write(std::time::Instant::now())
            .map_err(|reason| format!("Remote serial permission: {reason:?}"))
    })
}

#[cfg(feature = "serial")]
fn open_control_line_port_checked(
    port: &str,
    before_open: impl FnMut() -> Result<(), String>,
) -> std::io::Result<Box<dyn serialport::SerialPort>> {
    // TESTS ONLY: a port [`fake_ports`] made, for both openers. Not compiled outside the test
    // harness.
    #[cfg(test)]
    let before_open = {
        let mut before_open = before_open;
        if let Some(opened) = fake_ports::open(port, &mut before_open) {
            return opened;
        }
        before_open
    };
    let (mut sp, baud) = open_first_working_baud_checked(port, before_open, |baud| {
        serialport::new(port, baud)
            .timeout(std::time::Duration::from_millis(OPEN_TIMEOUT_MS))
            .open()
    })
    .map_err(std::io::Error::other)?;
    idle_both_lines(&mut sp);
    if baud != BAUD_LADDER[0] {
        // Worth a line in the log: it tells a rig-specific quirk (FTX-1) apart from a
        // cable/port problem, and the operator never has to know the rate exists.
        eprintln!(
            "tempo-audio: {port} refused {} baud, opened at {baud} instead (control-line only \
             port — no data is sent, so the rate has no on-air effect)",
            BAUD_LADDER[0]
        );
    }
    Ok(sp)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// #492: two holders of one port key through ONE handle (the fake opens exclusively, as a
    /// COM port does), each on its own line; a holder going lowers only its own line, and the
    /// port closes with the last. A holder that panicked holding the lock does not stop the
    /// other from unkeying.
    #[cfg(feature = "serial")]
    #[test]
    fn holders_of_one_port_share_its_handle_and_each_lowers_only_its_own_line() {
        let name = "tempo-test-shared-lines";
        fake_ports::install(name);
        let mut ptt = SharedControlLines::open(name).expect("first holder opens");
        ptt.set_rts(true).unwrap();
        let mut fsk = SharedControlLines::open(&name.to_ascii_uppercase())
            .expect("the second holder shares the open handle (case-blind, as COM names are)");
        assert!(
            fake_ports::state(name).rts,
            "a second holder does not idle the first's line"
        );
        fsk.set_dtr(true).unwrap();
        // A holder's thread panics while holding the port: the other still unkeys.
        let port = std::sync::Arc::clone(&fsk.port);
        let _ = std::thread::spawn(move || {
            let _guard = port.lock().unwrap();
            panic!("a keyer dies holding the port");
        })
        .join();
        drop(fsk);
        let s = fake_ports::state(name);
        assert!(
            !s.dtr && s.rts && s.held,
            "only the dropped holder's line drops: {s:?}"
        );
        ptt.set_rts(false).unwrap();
        ptt.set_rts(true).unwrap();
        drop(ptt);
        let s = fake_ports::state(name);
        assert!(
            !s.rts && !s.held,
            "the last holder lowers its line and closes the port: {s:?}"
        );
        // Closed means closed: the next holder opens it afresh.
        assert!(SharedControlLines::open(name).is_ok());
    }

    /// ⛔ ONE PORT, HOWEVER IT IS SPELLED, IS ONE HANDLE: a mac `/dev/tty.*` and its `/dev/cu.*`
    /// twin, and a Win32 `\\.\COM7` and `com7`, are each the same port, as the engine's keyline
    /// guards read them (`tempo_app::serial_port::same_port`). Serial PTT opens the healed `cu.*`
    /// name and a keyer the name as stored, so the second holder must share the first's handle:
    /// a fresh open would idle both lines under the first holder's key.
    #[cfg(feature = "serial")]
    #[test]
    fn spellings_of_one_port_share_its_handle() {
        for (stored, healed) in [
            ("/dev/tty.tempo-test-twin", "/dev/cu.tempo-test-twin"),
            ("\\\\.\\TEMPO-TEST-COM7", " tempo-test-com7 "),
        ] {
            fake_ports::install(stored);
            let mut fsk = SharedControlLines::open(stored).expect("first holder opens");
            fsk.set_dtr(true).unwrap();
            let mut ptt = SharedControlLines::open(healed)
                .unwrap_or_else(|e| panic!("{healed} shares {stored}'s handle: {e}"));
            assert!(
                fake_ports::state(stored).dtr,
                "{healed}: the second open does not lower the first holder's line"
            );
            ptt.set_rts(true).unwrap();
            let s = fake_ports::state(stored);
            assert!(s.dtr && s.rts, "{healed}: one handle, both lines: {s:?}");
            drop(ptt);
            let s = fake_ports::state(stored);
            assert!(
                s.dtr && !s.rts && s.held,
                "{healed}: PTT going lowers only its own line: {s:?}"
            );
            drop(fsk);
            assert!(
                !fake_ports::state(stored).held,
                "{stored}: closed with its last holder"
            );
        }
    }

    /// ⛔ Linux: a port held under its `ttyUSBn` node is held under its permanent
    /// `/dev/serial/by-id/` link, as [`SharedControlLines::open`] shares it: the stuck-key
    /// warning reads "still held" by the name its keyer had, which a re-pick from the list can
    /// have changed to the link. Another node is not held.
    #[cfg(all(feature = "serial", target_os = "linux"))]
    #[test]
    fn a_port_held_under_its_tty_is_held_under_its_by_id_link() {
        let dev = std::env::temp_dir().join(format!("nexus-held-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dev);
        std::fs::create_dir_all(dev.join("serial/by-id")).unwrap();
        for n in ["ttyUSB0", "ttyUSB1"] {
            std::fs::write(dev.join(n), b"").unwrap();
        }
        std::os::unix::fs::symlink("../../ttyUSB0", dev.join("serial/by-id/usb-key-if00-port0"))
            .unwrap();
        let at = |p: &str| dev.join(p).to_string_lossy().into_owned();
        let (tty, link) = (at("ttyUSB0"), at("serial/by-id/usb-key-if00-port0"));
        fake_ports::install(&tty);
        let held = SharedControlLines::open(&tty).expect("opens");
        assert!(SharedControlLines::held(&link), "held by its link");
        assert!(!SharedControlLines::held(&at("ttyUSB1")), "another node");
        drop(held);
        assert!(!SharedControlLines::held(&link), "closed with its holder");
        let _ = std::fs::remove_dir_all(dev);
    }

    /// ⛔ THE KEYERS OPEN THE PORT AS CAT AND SERIAL PTT OPEN IT: the stored name healed
    /// (`crate::ports::heal_stored_port`), not the name as typed. The FSK keyer and the CW keyline
    /// opened a stored name verbatim, so on a mac a saved `/dev/tty.*` opened the node that waits
    /// on carrier detect, and a `~/` path looked for a directory named `~` and never opened. Only
    /// the `~/` half can run off a mac (the twin heal is the mac's alone), and it is the same seam.
    #[cfg(all(feature = "serial", unix))]
    #[test]
    fn the_keyers_open_the_healed_name_and_join_ptt_there() {
        use crate::serial_keyer::{KeyLine, SerialKeyer};
        let home = std::env::var("HOME").expect("HOME is set where the tests run");
        let at_home = |p: &str| format!("{}/{p}", home.trim_end_matches('/'));
        // Each keyer alone: its fresh open is of the healed node.
        let cw = at_home("tempo-test-cw-keyline-pty");
        fake_ports::install(&cw);
        let keyer = SerialKeyer::open("~/tempo-test-cw-keyline-pty", KeyLine::Dtr)
            .expect("the CW keyline opens the healed name");
        assert!(fake_ports::state(&cw).held, "the CW keyline holds {cw}");
        drop(keyer);
        let fsk = at_home("tempo-test-fsk-keyline-pty");
        fake_ports::install(&fsk);
        let keyer =
            crate::rtty_fsk::FskKeyer::open("~/tempo-test-fsk-keyline-pty", KeyLine::Dtr, false)
                .expect("the FSK keyer opens the healed name");
        assert!(fake_ports::state(&fsk).held, "the FSK keyer holds {fsk}");
        // And beside serial PTT, which opens the healed name: one handle, PTT's line untouched.
        let mut ptt = SharedControlLines::open(&fsk).expect("PTT joins the keyer's handle");
        ptt.set_rts(true).unwrap();
        drop(keyer);
        let s = fake_ports::state(&fsk);
        assert!(s.held && s.rts, "the keyer going leaves PTT up: {s:?}");
        drop(ptt);
        assert!(!fake_ports::state(&fsk).held, "closed with its last holder");
    }

    /// ⛔ A FAILED UNKEY IS RETRIED WHEN THE HOLDER GOES. PTT is up while another holder (the FSK
    /// keyer) keeps the port open, and the write that lowers PTT fails: the line is still up, and
    /// dropping the PTT holder must lower it — no port close will do it while the keyer holds on.
    #[cfg(feature = "serial")]
    #[test]
    fn a_failed_lower_is_retried_when_the_holder_goes() {
        let name = "tempo-test-shared-failed-lower";
        fake_ports::install(name);
        let mut ptt = SharedControlLines::open(name).unwrap();
        let fsk = SharedControlLines::open(name).unwrap();
        ptt.set_rts(true).unwrap();
        fake_ports::fail_next_write(name);
        assert!(
            ptt.set_rts(false).is_err(),
            "premise: the unkey write fails"
        );
        assert!(fake_ports::state(name).rts, "premise: PTT is still up");
        drop(ptt);
        let s = fake_ports::state(name);
        assert!(!s.rts, "the drop retried the failed unkey: {s:?}");
        assert!(s.held, "premise: the FSK holder keeps the port open");
        drop(fsk);
    }

    #[test]
    fn checked_open_stops_before_a_later_baud_after_permission_is_lost() {
        let allowed = std::cell::Cell::new(true);
        let mut tried = Vec::new();
        let result = open_first_working_baud_checked(
            "test-port",
            || allowed.get().then_some(()).ok_or_else(|| "revoked".into()),
            |baud| {
                tried.push(baud);
                allowed.set(false);
                Err::<(), _>("port refused baud")
            },
        );
        assert_eq!(result, Err("revoked".into()));
        assert_eq!(tried, [BAUD_LADDER[0]]);
        // The same gate allows the native fallback ladder while permitted.
        tried.clear();
        let result = open_first_working_baud_checked(
            "test-port",
            || Ok(()),
            |baud| {
                tried.push(baud);
                if baud == BAUD_LADDER[1] {
                    Ok(baud)
                } else {
                    Err("unsupported baud")
                }
            },
        );
        assert_eq!(result, Ok((BAUD_LADDER[1], BAUD_LADDER[1])));
        assert_eq!(tried, BAUD_LADDER[..2]);
    }

    /// A mock open that accepts only the rates in `accept` and otherwise fails with the
    /// exact Windows text the FTX-1 produces.
    fn accepting_only(accept: &'static [u32]) -> impl FnMut(u32) -> Result<u32, String> {
        move |baud| {
            if accept.contains(&baud) {
                Ok(baud)
            } else {
                Err("A device attached to the system is not functioning.".to_string())
            }
        }
    }

    #[test]
    fn defaults_to_9600_without_touching_the_rest_of_the_ladder() {
        let mut tried = Vec::new();
        let got = open_first_working_baud("COM10", |baud| {
            tried.push(baud);
            Ok::<u32, String>(baud)
        });
        assert_eq!(got, Ok((9600, 9600)));
        assert_eq!(tried, vec![9600], "the default rate must be tried alone");
    }

    #[test]
    fn falls_back_when_the_rig_refuses_the_default_rate() {
        // The FTX-1 shape, generalized: only ONE rate in the ladder is accepted, and it
        // is the last one — the walk has to reach it instead of giving up on the first
        // refusal. (The real FTX-1 refuses only 1200, which now isn't even attempted.)
        let mut tried = Vec::new();
        let got = open_first_working_baud("COM10", |baud| {
            tried.push(baud);
            if baud == 1200 {
                Ok(baud)
            } else {
                Err("A device attached to the system is not functioning.".to_string())
            }
        });
        assert_eq!(got, Ok((1200, 1200)));
        assert_eq!(tried.first(), Some(&9600), "the default is tried first");
        assert_eq!(tried, BAUD_LADDER.to_vec(), "must walk the whole ladder");
    }

    #[test]
    fn ladder_leads_with_9600_and_still_ends_at_1200() {
        // 9600 is the rate keyline interfaces universally accept; 1200 is the historical
        // Nexus value and must stay reachable for any interface that only likes it.
        assert_eq!(BAUD_LADDER[0], 9600);
        assert_eq!(BAUD_LADDER[BAUD_LADDER.len() - 1], 1200);
    }

    #[test]
    fn total_failure_reports_the_os_error_the_port_and_every_rate_tried() {
        let err = open_first_working_baud("COM10", accepting_only(&[])).unwrap_err();
        assert!(err.contains("COM10"), "must name the port: {err}");
        assert!(
            err.contains("A device attached to the system is not functioning."),
            "must carry the OS error verbatim: {err}"
        );
        for baud in BAUD_LADDER {
            assert!(
                err.contains(&baud.to_string()),
                "must list {baud} as tried: {err}"
            );
        }
        assert!(
            !err.contains("Check the port name"),
            "must not guess at causes in place of the real error: {err}"
        );
    }

    /// A port that records what was asked of its control lines, and can be made to refuse.
    #[derive(Default)]
    struct FakePort {
        driven: Vec<(&'static str, bool)>,
        refuse: bool,
    }
    impl ControlLinePins for FakePort {
        fn set_dtr(&mut self, on: bool) -> std::io::Result<()> {
            self.driven.push(("dtr", on));
            if self.refuse {
                return Err(std::io::Error::other("port refuses control lines"));
            }
            Ok(())
        }
        fn set_rts(&mut self, on: bool) -> std::io::Result<()> {
            self.driven.push(("rts", on));
            if self.refuse {
                return Err(std::io::Error::other("port refuses control lines"));
            }
            Ok(())
        }
    }

    /// ⚠️ THE STUCK-PTT RULE. **Both** lines, deasserted, at open. Every path that opens a
    /// port then manages at most one of them, so the un-managed line stays asserted for the
    /// session — on a conventional interface (DTR = key, RTS = PTT) that is the rig held in
    /// transmit from the moment you connect. `Rig::serial_ptt` and `CivDaemon::start` both had
    /// exactly that hole while the rule lived as a copy-pasted pair of calls inside the other
    /// two openers; it is one function now, so the next opener cannot miss it.
    #[test]
    fn the_idle_rule_deasserts_both_lines_not_just_the_keyed_one() {
        let mut p = FakePort::default();
        idle_both_lines(&mut p);
        assert_eq!(
            p.driven,
            vec![("dtr", false), ("rts", false)],
            "the line a caller does NOT key is the one that gets left asserted"
        );
    }

    /// A port that refuses a control-line write (some virtual/Bluetooth ports do) must not
    /// stop the other line being deasserted, and must not fail the open: the caller's own
    /// first real operation is where a dead port should surface.
    #[test]
    fn a_refused_control_line_does_not_strand_the_other_one() {
        let mut p = FakePort {
            refuse: true,
            ..Default::default()
        };
        idle_both_lines(&mut p);
        assert_eq!(p.driven, vec![("dtr", false), ("rts", false)]);
    }

    #[test]
    fn a_port_that_only_accepts_a_middle_rate_still_opens() {
        let (handle, baud) = open_first_working_baud("/dev/ttyUSB0", accepting_only(&[4800]))
            .expect("4800 is in the ladder");
        assert_eq!((handle, baud), (4800, 4800));
    }
}
