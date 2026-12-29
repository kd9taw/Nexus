//! Serial-port enumeration for the rig-control UI (feature `serial`).
//!
//! [`available_ports`] is public in both builds so UI code can call it
//! unconditionally. With the `serial` feature it lists the OS serial ports via
//! `serialport`; without it (the headless build, which has no libudev) it
//! returns an empty list so a port can still be typed in by hand.

/// Names of the serial ports currently present (e.g. `"COM5"`, `"/dev/ttyUSB0"`).
///
/// Returns an empty `Vec` when built without the `serial` feature, or if the
/// platform enumeration fails.
#[cfg(feature = "serial")]
pub fn available_ports() -> Vec<String> {
    // serialport's Windows enumeration walks the registry / SetupAPI and can panic on some driver
    // setups (Flex/virtual COM ports). This runs when the Settings tab opens, so isolate it — a
    // panic yields an empty list (the operator can still type a COM port) instead of crashing.
    std::panic::catch_unwind(|| {
        // `mut` is only exercised by the Linux virtual-port union below; on other
        // targets that block compiles away (this was a warning in every Windows
        // cross-build — noise that trains eyes to skip warnings).
        #[cfg_attr(not(any(target_os = "linux", windows)), allow(unused_mut))]
        let mut names: Vec<String> = match serialport::available_ports() {
            Ok(ports) => ports.into_iter().map(|p| p.port_name).collect(),
            Err(_) => Vec::new(),
        };
        // On Windows, union in the registry's own list — SetupAPI cannot see com0com-family
        // virtual pairs, and upstream's fallback is gated on a count comparison that discards
        // them whenever real adapters outnumber them (#117). Dedup by name.
        #[cfg(windows)]
        {
            names = union_ports(
                names,
                windows_registry_ports_in("HARDWARE\\DEVICEMAP\\SERIALCOMM"),
            );
        }
        // On Linux, union in the virtual ports udev structurally cannot report (see
        // `linux_virtual_ports`). Dedup by path — a node reported both ways must appear once.
        #[cfg(target_os = "linux")]
        for v in linux_virtual_ports(std::path::Path::new("/dev")) {
            if !names.contains(&v) {
                names.push(v);
            }
        }
        #[cfg(target_os = "macos")]
        let names = collapse_tty_twin_names(names);
        names
    })
    .unwrap_or_else(|_| {
        // NEVER swallow silently: a per-poll panic here is invisible but costs real
        // CPU (unwind + panic hook each time) — the "sluggish laptop" failure mode.
        // Rate-limited so a storm doesn't also flood stderr.
        use std::sync::atomic::{AtomicU32, Ordering};
        static CAUGHT: AtomicU32 = AtomicU32::new(0);
        let n = CAUGHT.fetch_add(1, Ordering::Relaxed) + 1;
        if n == 1 || n.is_multiple_of(100) {
            eprintln!(
                "nexus: serial-port enumeration panicked (caught; occurrence {n}) — \
                 a driver/udev issue on this system; ports list returned empty"
            );
        }
        Vec::new()
    })
}

/// The Settings port picker's list: [`available_ports`], plus on macOS the links to a
/// pseudo-terminal in `/dev`, `~/Downloads` and `~` ([`pty_links_in`]) — wfview's `rig-ptyN`,
/// which it makes in Downloads (#494).
///
/// ⚠️ ONLY THE PICKER CALLS THIS, when the operator opens it. [`available_ports`] is also polled
/// by the radio loop every 10 s while CAT is down, and listing `~/Downloads` on macOS 10.15+ is
/// what raises the "would like to access files in your Downloads folder" prompt — out of nowhere,
/// with no action from the operator, if the loop did it. The loop needs no pty scan: it finds a
/// typed pty link by the path itself (`typed_port_exists`).
pub fn picker_ports() -> Vec<String> {
    #[cfg_attr(
        not(all(feature = "serial", any(target_os = "macos", target_os = "linux"))),
        allow(unused_mut)
    )]
    let mut names = available_ports();
    // On Linux a USB port is offered by its permanent `/dev/serial/by-id/` name, the one that
    // still names this device after the next boot renumbers the `ttyUSBn`s, when the device has
    // a serial number of its own (`tempo_app::serial_port::permanent_name_for`: twin cables
    // without one share one link). Any other port keeps its own name.
    #[cfg(all(feature = "serial", target_os = "linux"))]
    {
        let present = present_ports();
        names = names
            .into_iter()
            .map(|n| {
                tempo_app::serial_port::permanent_name_for(
                    &n,
                    &present,
                    tempo_app::serial_port::permanent_name,
                )
                .unwrap_or(n)
            })
            .collect();
    }
    // Judged against the OS's own list: a node it enumerates as hardware is never added.
    #[cfg(all(feature = "serial", target_os = "macos"))]
    {
        let mut dirs = vec![std::path::PathBuf::from("/dev")];
        if let Some(home) = std::env::var_os("HOME").filter(|h| !h.is_empty()) {
            let home = std::path::PathBuf::from(home);
            dirs.push(home.join("Downloads"));
            dirs.push(home);
        }
        for v in pty_links_in(&dirs, &names) {
            if !names.contains(&v) {
                names.push(v);
            }
        }
    }
    names
}

#[cfg(all(test, unix, feature = "serial"))]
thread_local! {
    /// How many times [`pty_links_in`] ran on this thread: the test's proof that
    /// [`available_ports`], the radio loop's poll, never lists the pty directories.
    static PTY_SCANS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Virtual serial ports on Linux that `serialport`'s udev enumeration cannot see.
///
/// `serialport` 4.9 asks udev for the `tty` subsystem and then keeps a device only when
/// `parent.is_some() || is_rfcomm(..)` (posix/enumerate.rs). PTY-backed virtual ports have no
/// udev parent, and `/dev/pts/N` gets no persistent `/sys/class/tty` entry at all, so they are
/// invisible to that API BY DESIGN — not a bug we can fix upstream-side. Hams hit this whenever
/// a virtual pair bridges Nexus to another program (a rigctld/flrig bridge, WSJT-X interop, a
/// GPS feed). Reported symptom: "CAT works but no ports are listed" — CAT works because it
/// connects to a typed path or a network host and never needs enumeration.
///
/// We deliberately do NOT sweep `/dev/pts/*`: those are ordinary terminal sessions (every open
/// shell is one), and listing them would bury the real ports under junk. We match only what
/// virtual-serial tooling actually creates:
///   * a symlink in `/dev` resolving to a pts node — socat's `PTY,link=/dev/ttyV0` convention,
///     i.e. a path a human deliberately created to BE a serial port;
///   * `tnt*` — tty0tty's kernel-module nodes (the com0com equivalent).
///
/// Takes the directory so it is testable without root or a real virtual port.
#[cfg(all(feature = "serial", target_os = "linux"))]
fn linux_virtual_ports(dev: &std::path::Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dev) else {
        return Vec::new();
    };
    let mut out: Vec<String> = entries
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            // tty0tty (and lookalikes): a real char device named tnt0..tnt7.
            if name.starts_with("tnt") {
                return Some(path.to_string_lossy().into_owned());
            }
            // socat-style: a symlink someone made to stand in for a serial port. Resolving to a
            // pts node is what distinguishes it from the many other symlinks in /dev.
            let meta = std::fs::symlink_metadata(&path).ok()?;
            if !meta.file_type().is_symlink() {
                return None;
            }
            let target = std::fs::read_link(&path).ok()?;
            target
                .to_string_lossy()
                .contains("pts/")
                .then(|| path.to_string_lossy().into_owned())
        })
        .collect();
    out.sort(); // stable order — the picker must not reshuffle between polls
    out
}

/// Virtual serial ports on macOS: symlinks in `dirs` that stand for a pseudo-terminal, the way
/// wfview's `rig-pty1` does (#494). The Mac twin of [`linux_virtual_ports`].
///
/// IOKit lists only hardware, so a pty a program makes for another to open never reached the
/// picker; it could only be typed. Listing the pty nodes themselves (`/dev/ttysNNN`) would offer
/// every open Terminal window, so, as on Linux, only a LINK someone made to stand for a port is
/// listed, and only when [`virtual_node_with`], the same classifier that drops the RTS/DTR
/// hold, says it is a pseudo-terminal. That classifier works from `lstat`/`stat` alone and opens
/// nothing, so listing can never raise a line on a real port. `hardware` is the OS's own list:
/// a node it enumerates is real, and is never added here.
///
/// Takes the directories so it is testable with a temp-dir fixture.
#[cfg(all(unix, feature = "serial"))]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn pty_links_in(dirs: &[std::path::PathBuf], hardware: &[String]) -> Vec<String> {
    #[cfg(test)]
    PTY_SCANS.with(|n| n.set(n.get() + 1));
    let mut out: Vec<String> = dirs
        .iter()
        .filter_map(|d| std::fs::read_dir(d).ok())
        .flat_map(|entries| entries.flatten())
        .map(|e| e.path())
        .filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink()))
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|p| virtual_node_with(p, || hardware.to_vec(), char_device_major).is_some())
        .collect();
    out.sort(); // stable order — the picker must not reshuffle between polls
    out
}

/// COM ports named in `HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM` — the Windows twin of
/// [`linux_virtual_ports`], and for the same reason.
///
/// ⚠️ WHY THIS EXISTS. `serialport`'s Windows enumeration asks SetupAPI for the `Ports` and
/// `Modem` setup classes only, and com0com-family virtual pairs install under their OWN class,
/// so they are invisible to it. Upstream does read SERIALCOMM as a fallback — but gates it on
/// `raw_ports_set.len() > ports.len()`, a COUNT comparison rather than a union: with three real
/// FTDI adapters present, registry names are discarded unless SERIALCOMM holds strictly more
/// than three. A station with three adapters and two virtual ports therefore sees the three and
/// never the two (issue #117, SmartSDR CAT's virtual pair).
///
/// SERIALCOMM is where every serial driver publishes its port name, physical or virtual, so
/// UNIONING it can only ever add a port that genuinely exists. Nexus does not filter what it
/// finds: a name here is a name the operator can open.
///
/// Takes the key so it is testable without touching the real registry.
#[cfg(all(feature = "serial", windows))]
pub(crate) fn windows_registry_ports_in(key_path: &str) -> Vec<String> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    // Hand-rolled rather than adding a registry crate for one read: this is ~40 lines against a
    // new dependency on the operator's serial path, and dependencies here are permanent.
    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(key: isize, sub: *const u16, opts: u32, sam: u32, out: *mut isize) -> i32;
        fn RegEnumValueW(
            key: isize,
            index: u32,
            name: *mut u16,
            name_len: *mut u32,
            reserved: *mut u32,
            kind: *mut u32,
            data: *mut u8,
            data_len: *mut u32,
        ) -> i32;
        fn RegCloseKey(key: isize) -> i32;
    }
    const HKEY_LOCAL_MACHINE: isize = -2147483646; // 0x80000002 as isize
    const KEY_READ: u32 = 0x2_0019;
    const ERROR_SUCCESS: i32 = 0;

    let wide: Vec<u16> = std::ffi::OsStr::new(key_path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut key: isize = 0;
    // A missing key is the ordinary answer on a machine with no serial ports at all.
    if unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, wide.as_ptr(), 0, KEY_READ, &mut key) }
        != ERROR_SUCCESS
    {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut i = 0u32;
    loop {
        let mut name = [0u16; 256];
        let mut name_len = name.len() as u32;
        let mut data = [0u8; 512];
        let mut data_len = data.len() as u32;
        let rc = unsafe {
            RegEnumValueW(
                key,
                i,
                name.as_mut_ptr(),
                &mut name_len,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                data.as_mut_ptr(),
                &mut data_len,
            )
        };
        if rc != ERROR_SUCCESS {
            break; // ERROR_NO_MORE_ITEMS, or anything else — stop rather than guess
        }
        // The VALUE is the port name ("COM6"); the value's NAME is the device path.
        let bytes = &data[..data_len as usize];
        let u16s: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&c| c != 0)
            .collect();
        let port = std::ffi::OsString::from_wide(&u16s)
            .to_string_lossy()
            .trim()
            .to_string();
        if !port.is_empty() {
            out.push(port);
        }
        i += 1;
    }
    unsafe { RegCloseKey(key) };
    out.sort(); // stable order — the picker must not reshuffle between polls
    out
}

/// Add `extra` names that `have` does not already contain, case-insensitively.
///
/// ⚠️ THIS IS THE RULE UPSTREAM GOT WRONG, and the whole of issue #117. `serialport`'s Windows
/// path compares COUNTS — it keeps the registry names only when there are strictly more of them
/// than SetupAPI found — so a station with three real adapters and two virtual ports sees three
/// and never the two. A union cannot do that: every name either enumeration knows about is
/// offered exactly once.
///
/// Case-insensitive because Windows writes `COM6` and nothing guarantees the two sources agree
/// on case; matching case-sensitively would list the same port twice.
///
/// Pure string logic, compiled everywhere so the test runs on every platform; only the Windows
/// enumeration calls it.
#[cfg_attr(not(all(feature = "serial", windows)), allow(dead_code))]
fn union_ports(mut have: Vec<String>, extra: Vec<String>) -> Vec<String> {
    for v in extra {
        if !have.iter().any(|n| n.eq_ignore_ascii_case(&v)) {
            have.push(v);
        }
    }
    have
}

/// Names of the serial ports currently present.
///
/// Without the `serial` feature there is no enumeration backend, so this
/// returns an empty `Vec`; the operator can still type a port name manually.
#[cfg(not(feature = "serial"))]
pub fn available_ports() -> Vec<String> {
    Vec::new()
}

/// Name-level twin collapse for the plain string list ([`available_ports`]).
///
/// Same rule as [`collapse_tty_twins`]: a `/dev/tty.X` whose `/dev/cu.X` twin is present is
/// dropped; a lone `tty.*` is kept (it is then the only node there is). The #92 collapse was
/// applied only to [`available_usb_ports`], which feeds detection and the auto-test sweep —
/// but the Settings rig picker reads THIS list, so it still offered the tty twin, and a
/// picked `tty.*` HANGS on carrier detect instead of failing (Mac field report, 2026-08-17).
///
/// Pure string logic, compiled everywhere so the test runs on every platform; only the
/// macOS enumeration calls it.
#[cfg_attr(not(all(feature = "serial", target_os = "macos")), allow(dead_code))]
fn collapse_tty_twin_names(names: Vec<String>) -> Vec<String> {
    let callouts: std::collections::HashSet<&str> = names
        .iter()
        .filter_map(|n| n.strip_prefix("/dev/cu."))
        .collect();
    let drop: Vec<String> = names
        .iter()
        .filter(|n| {
            n.strip_prefix("/dev/tty.")
                .is_some_and(|rest| callouts.contains(rest))
        })
        .cloned()
        .collect();
    names.into_iter().filter(|n| !drop.contains(n)).collect()
}

/// The stored-port heal, pure core: the cu twin to USE INSTEAD when `port` is a macOS
/// `/dev/tty.*` name whose `/dev/cu.*` twin `exists`; `None` = use the port as stored.
///
/// The twin collapses above are ENUMERATION-ONLY — they filter what the picker and detection
/// OFFER — but during 1.5.0–1.6.1 the picker offered the tty twin as an equal row, so real
/// Mac configs still HOLD one, and every consumer of the stored value (rigctld's `-r`, the
/// native CI-V open, the baud ladder, serial PTT) passed it verbatim: CAT kept hanging on
/// carrier detect after the upgrade that fixed the picker (mac QA audit, 2026-08-17). Same
/// rule as [`collapse_tty_twins`], applied at the consuming end: a lone `tty.*` with no cu
/// twin is kept — it is then the only node there is, and "healing" it to a node that does
/// not exist would turn a working port into a vanished one.
///
/// The existence check is a parameter so this is pure string logic, compiled and tested on
/// every platform (the [`collapse_tty_twin_names`] discipline); only the macOS wrapper below
/// consults the filesystem.
pub fn heal_tty_twin_with(port: &str, cu_twin_exists: impl Fn(&str) -> bool) -> Option<String> {
    let rest = port.strip_prefix("/dev/tty.")?;
    let cu = format!("/dev/cu.{rest}");
    cu_twin_exists(&cu).then_some(cu)
}

/// Do two stored port names name the SAME serial port, whatever their spelling (`com5`/`COM5`,
/// `\\.\COM5`, a mac `/dev/tty.*` and its `/dev/cu.*` twin)? The one rule lives in tempo-app
/// ([`tempo_app::serial_port::same_port`]) so the engine's keyline guards read ports exactly as
/// this crate opens and refuses them; re-exported here for the Hardware-handshake refusal and the
/// shared control-line handle.
pub use tempo_app::serial_port::same_port;

/// The open-time heal for a STORED serial-port name: on macOS, substitute the `/dev/cu.*`
/// twin for a saved `/dev/tty.*` when the twin is present ([`heal_tty_twin_with`]); identity
/// everywhere else and for every other name. Called where the stored value is about to be
/// consumed (`service::Transport`, the Test-CAT ladder) — the startup settings migration
/// rewrites the file, but a rig that was unplugged at launch is only ever healed here.
///
/// Logs the substitution once per session (the open path re-runs every settings tick).
///
/// Also expands a leading `~/` to the home directory on macOS and Linux
/// ([`tempo_app::serial_port::expand_home_with`], the rule [`same_port`] reads ports by too): the path another program gives its virtual port is often written
/// that way (`~/Downloads/rig-pty1`), and nothing below a shell expands it — rigctld and the
/// serial open would look for a directory literally named `~`.
pub fn heal_stored_port(port: String) -> String {
    #[cfg(unix)]
    let port = tempo_app::serial_port::expand_home_with(port, std::env::var_os("HOME").as_deref());
    #[cfg(target_os = "macos")]
    if let Some(cu) = heal_tty_twin_with(&port, |p| std::path::Path::new(p).exists()) {
        static NOTED: std::sync::Once = std::sync::Once::new();
        NOTED.call_once(|| {
            eprintln!(
                "nexus: configured serial port {port} is a /dev/tty.* node (a 1.5.0–1.6.1 mac \
                 picker offered it) — using its callout twin {cu} instead; tty.* hangs CAT on \
                 carrier detect"
            );
        });
        return cu;
    }
    port
}

/// Is this serial path a VIRTUAL port, with no modem-control lines (RTS, DTR, CTS, DSR, DCD)
/// and no baud rate? True only for a pseudo-terminal slave: the port another program (wfview,
/// socat) makes and forwards to a radio. False, the safe answer, for everything else and
/// whenever it cannot be proved.
///
/// ⚠️ TRANSMIT SAFETY. The callers drop the RTS/DTR hold-low on a `true` (and skip setting a
/// baud), and on a real serial port that hold is what stops an RTS- or DTR-keyed interface
/// from keying the radio the moment the port opens. And merely OPENING a real tty raises its
/// lines, so the question is answered WITHOUT OPENING THE PORT, from the filesystem alone:
/// 1. The path is resolved through any symlink (wfview's `rig-ptyN`, a udev `by-id` name). A
///    port the OS enumerates as hardware (`serialport::available_ports`, the raw list without
///    Nexus's virtual-port unions), by its own name or its resolved one, is real.
/// 2. Otherwise the resolved node is `stat`ed, and only a character device whose major number
///    is the pseudo-terminal slaves' ([`is_pty_slave`]) is virtual. A regular file, a missing
///    path, and every other character device — whatever its driver — are real.
///
/// Off Unix, and without the `serial` feature, this is always false: Windows has no
/// pseudo-terminals (its virtual COM pairs emulate the lines), and a build that cannot
/// enumerate cannot do step 1.
pub fn has_no_modem_lines(port: &str) -> bool {
    virtual_port_node(port).is_some()
}

/// [`has_no_modem_lines`], answering with the pseudo-terminal node it classified (the resolved
/// path, `/dev/pts/N` or `/dev/ttysNNN`) for a virtual port, and `None` for every real one.
///
/// ⚠️ A caller that opens a virtual port opens THIS path, not the name it was given. The name
/// may be a symlink (wfview's `rig-pty1`), and a symlink can be repointed between the check and
/// the open; the node itself cannot stop being a pseudo-terminal, so what is opened without the
/// holds is always what was classified.
pub fn virtual_port_node(port: &str) -> Option<String> {
    #[cfg(all(unix, feature = "serial"))]
    {
        let hardware = || match serialport::available_ports() {
            Ok(ports) => ports.into_iter().map(|p| p.port_name).collect(),
            Err(_) => Vec::new(),
        };
        let node = virtual_node_with(port, hardware, char_device_major)
            .map(|p| p.to_string_lossy().into_owned());
        if node.is_some() {
            static NOTED: std::sync::Once = std::sync::Once::new();
            NOTED.call_once(|| {
                tempo_core::applog::info(
                    "cat",
                    &format!(
                        "{port} is a virtual port (a pseudo-terminal: no RTS/DTR lines, no \
                         baud): opening it without holding the lines or setting a rate"
                    ),
                );
            });
        }
        node
    }
    #[cfg(not(all(unix, feature = "serial")))]
    {
        let _ = port;
        None
    }
}

/// [`virtual_port_node`] with the enumeration and the `stat` as parameters, so the real-port
/// arms are testable with a fake device. `major` answers `Some(major)` for a character device
/// and `None` for anything else; it is asked only of a path the enumeration did not list.
#[cfg(unix)]
#[cfg_attr(not(feature = "serial"), allow(dead_code))]
fn virtual_node_with(
    port: &str,
    hardware: impl FnOnce() -> Vec<String>,
    major: impl FnOnce(&std::path::Path) -> Option<i64>,
) -> Option<std::path::PathBuf> {
    let port = port.trim();
    if port.is_empty() {
        return None;
    }
    let named = std::path::Path::new(port);
    let real = std::fs::canonicalize(named).unwrap_or_else(|_| named.to_path_buf());
    let listed = hardware()
        .iter()
        .any(|h| std::path::Path::new(h) == named || std::path::Path::new(h) == real);
    (!listed && major(&real).is_some_and(|m| is_pty_slave(&real, m))).then_some(real)
}

/// The node's character-device major number, from `stat` alone (the device is not opened).
/// `None` for a missing path and for anything that is not a character device.
#[cfg(all(unix, feature = "serial"))]
fn char_device_major(path: &std::path::Path) -> Option<i64> {
    use std::os::unix::fs::{FileTypeExt, MetadataExt};
    let md = std::fs::metadata(path).ok()?;
    md.file_type()
        .is_char_device()
        .then(|| i64::from(libc::major(md.rdev() as libc::dev_t)))
}

/// Is a character device with this major (at the resolved `path`) a pseudo-terminal SLAVE?
///
/// - **Linux:** the Unix98 pty slaves are majors 136–143 (`include/uapi/linux/major.h`,
///   `UNIX98_PTY_SLAVE_MAJOR` = 128 + 8; `Documentation/admin-guide/devices.txt`, "136-143 char
///   Unix98 PTY slaves"). They live at `/dev/pts/N`, but the major is the proof, not the name.
/// - **macOS:** the slaves are `/dev/ttysNNN` (`PTSD_TEMPLATE "ttys%03d"`), but their major is
///   NOT fixed: xnu `bsd/kern/tty_ptmx.c` `ptmx_init` takes it from `cdevsw_add(-15,
///   &ptsd_cdev)`, "dynamically assigned major number". So it is learned at run time from a pty
///   pair Nexus makes itself ([`macos_pty_slave_major`]), and the name must be `/dev/ttys` and
///   digits too. `/dev/cu.*` and `/dev/tty.*` (USB serial, Bluetooth) are a different driver.
/// - Any other Unix: never.
#[cfg(unix)]
#[cfg_attr(not(feature = "serial"), allow(dead_code))]
fn is_pty_slave(path: &std::path::Path, major: i64) -> bool {
    #[cfg(target_os = "linux")]
    {
        let _ = path;
        (136..=143).contains(&major)
    }
    #[cfg(target_os = "macos")]
    {
        let ttys = path
            .to_str()
            .and_then(|p| p.strip_prefix("/dev/ttys"))
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
        ttys && macos_pty_slave_major() == Some(major)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = (path, major);
        false
    }
}

/// This Mac's pty-slave major, learned once by making a pseudo-terminal pair through
/// `/dev/ptmx` and `stat`ing its slave. Only Nexus's own new pair is opened, never an
/// operator's port. `None` if the pair cannot be made, and then nothing is virtual.
#[cfg(target_os = "macos")]
fn macos_pty_slave_major() -> Option<i64> {
    static MAJOR: std::sync::OnceLock<Option<i64>> = std::sync::OnceLock::new();
    *MAJOR.get_or_init(|| {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: plain libc calls on a descriptor owned here and closed before returning;
        // `ptsname`'s static buffer is copied out at once, inside this one-time initialiser.
        unsafe {
            let m = libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY);
            if m < 0 {
                return None;
            }
            let name = if libc::grantpt(m) == 0 && libc::unlockpt(m) == 0 {
                let p = libc::ptsname(m);
                (!p.is_null()).then(|| std::ffi::CStr::from_ptr(p).to_string_lossy().into_owned())
            } else {
                None
            };
            let major = name
                .and_then(|n| std::fs::metadata(n).ok())
                .map(|md| i64::from(libc::major(md.rdev() as libc::dev_t)));
            libc::close(m);
            major
        }
    })
}

/// A USB serial port plus the descriptor fields zero-config setup reads to identify
/// the radio (model from `product`, or for an Icom from `serial`), which port of a two-port
/// device this is (`interface`) and the bridge chip / driver (from `vid`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UsbPort {
    pub port_name: String,
    pub vid: u16,
    pub pid: u16,
    pub product: String,
    pub manufacturer: String,
    /// The USB serial number as the system gives it, `""` for none. Never shown or copied: it
    /// names one device. On Windows an Icom's is read whole ([`whole_windows_serial`]).
    pub serial: String,
    /// The USB interface number: which port of a multi-port device. A single-port cable has one
    /// too on Linux (0) and none on Windows, so by itself it says nothing.
    pub interface: Option<u8>,
}

/// USB serial ports currently present, with their USB descriptor fields. Non-USB
/// ports (legacy RS-232, Bluetooth SPP, …) are omitted — zero-config only reasons
/// about USB. Empty without the `serial` feature, or if enumeration fails or PANICS
/// ([`guarded_usb_ports`] — this runs when the Settings tab opens; #132).
#[cfg(feature = "serial")]
pub fn available_usb_ports() -> Vec<UsbPort> {
    guarded_usb_ports(|| {
        use serialport::SerialPortType;
        let ports = match serialport::available_ports() {
            Ok(ports) => ports
                .into_iter()
                .filter_map(|p| match p.port_type {
                    SerialPortType::UsbPort(info) => {
                        let serial = info.serial_number.unwrap_or_default();
                        #[cfg(windows)]
                        let serial = if cut_at_a_dash(&serial) {
                            let named = windows_usb_instances(info.vid, info.pid);
                            whole_windows_serial(serial, &p.port_name, &named)
                        } else {
                            serial
                        };
                        Some(UsbPort {
                            port_name: p.port_name,
                            vid: info.vid,
                            pid: info.pid,
                            product: info.product.unwrap_or_default(),
                            manufacturer: info.manufacturer.unwrap_or_default(),
                            serial,
                            interface: info.interface,
                        })
                    }
                    _ => None,
                })
                .collect(),
            Err(_) => Vec::new(),
        };
        #[cfg(target_os = "macos")]
        let ports = collapse_tty_twins(ports);
        // Topology runs SECOND, and only as a tie-break: the name rule above already removed every
        // duplicate it can prove, and this catches the ones a name cannot see. With IOKit silent it
        // returns the list untouched, so a machine where topology is unavailable behaves exactly as
        // before.
        #[cfg(target_os = "macos")]
        let ports = collapse_usb_siblings(
            ports,
            &crate::usbtopo::serial_locations(),
            &crate::usbtopo::serial_interfaces(),
        );
        ports
    })
}

/// `serialport` reads a Windows serial number only up to the first character that is not a letter
/// or a digit, so an Icom's `IC-7300_0201…` arrives as `IC`. That stump is the one serial number
/// worth reading again; any other is left as the library gave it.
#[cfg_attr(not(all(feature = "serial", windows)), allow(dead_code))]
fn cut_at_a_dash(serial: &str) -> bool {
    serial.eq_ignore_ascii_case("IC")
}

/// The whole serial number of the device at `port`, from `named`: the instance names Windows keeps
/// for this vendor and product, each with the port name it was given ([`windows_usb_instances`]).
/// Windows keeps devices that are not plugged in as well, so a port name that two of them claim
/// says nothing, and `cut` stays as it is.
#[cfg_attr(not(all(feature = "serial", windows)), allow(dead_code))]
fn whole_windows_serial(cut: String, port: &str, named: &[(String, String)]) -> String {
    let mut whole = named.iter().filter(|(instance, name)| {
        same_port(name, port)
            && instance
                .get(..cut.len())
                .is_some_and(|head| head.eq_ignore_ascii_case(&cut))
    });
    match (whole.next(), whole.next()) {
        (Some((instance, _)), None) => instance.clone(),
        _ => cut,
    }
}

/// `(instance name, port name)` of every device Windows knows under this vendor and product id,
/// plugged in or not: `HKLM\\SYSTEM\\CurrentControlSet\\Enum\\USB`. For a device with a serial number
/// the instance name IS that number. Reads the registry only; no port is opened.
#[cfg(all(feature = "serial", windows))]
fn windows_usb_instances(vid: u16, pid: u16) -> Vec<(String, String)> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(key: isize, sub: *const u16, opts: u32, sam: u32, out: *mut isize) -> i32;
        fn RegEnumKeyExW(
            key: isize,
            index: u32,
            name: *mut u16,
            name_len: *mut u32,
            reserved: *mut u32,
            class: *mut u16,
            class_len: *mut u32,
            written: *mut u64,
        ) -> i32;
        fn RegGetValueW(
            key: isize,
            sub: *const u16,
            value: *const u16,
            flags: u32,
            kind: *mut u32,
            data: *mut u16,
            data_len: *mut u32,
        ) -> i32;
        fn RegCloseKey(key: isize) -> i32;
    }
    const HKEY_LOCAL_MACHINE: isize = -2147483646; // 0x80000002 as isize
    const KEY_READ: u32 = 0x2_0019;
    const RRF_RT_REG_SZ: u32 = 0x2;
    const ERROR_SUCCESS: i32 = 0;
    let wide = |s: &str| -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    };

    let path = wide(&format!(
        "SYSTEM\\CurrentControlSet\\Enum\\USB\\VID_{vid:04X}&PID_{pid:04X}"
    ));
    let mut key: isize = 0;
    // SAFETY: `path` is NUL-terminated and outlives the call; `key` is a live out-pointer.
    if unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, path.as_ptr(), 0, KEY_READ, &mut key) }
        != ERROR_SUCCESS
    {
        return Vec::new();
    }
    let value = wide("PortName");
    let mut out = Vec::new();
    for i in 0u32.. {
        let mut name = [0u16; 256];
        let mut name_len = name.len() as u32;
        // SAFETY: `name` holds `name_len` units; the other pointers may be null by contract.
        let rc = unsafe {
            RegEnumKeyExW(
                key,
                i,
                name.as_mut_ptr(),
                &mut name_len,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if rc != ERROR_SUCCESS {
            break; // ERROR_NO_MORE_ITEMS, or anything else: stop rather than guess
        }
        let instance = String::from_utf16_lossy(&name[..(name_len as usize).min(name.len())]);
        let sub = wide(&format!("{instance}\\Device Parameters"));
        let mut data = [0u16; 64];
        let mut bytes = std::mem::size_of_val(&data) as u32;
        // SAFETY: `sub` and `value` are NUL-terminated; `data` holds `bytes` bytes.
        let rc = unsafe {
            RegGetValueW(
                key,
                sub.as_ptr(),
                value.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                data.as_mut_ptr(),
                &mut bytes,
            )
        };
        if rc == ERROR_SUCCESS {
            let end = data.iter().position(|&c| c == 0).unwrap_or(data.len());
            out.push((instance, String::from_utf16_lossy(&data[..end])));
        }
    }
    // SAFETY: `key` was opened above and is closed once.
    unsafe { RegCloseKey(key) };
    out
}

/// Panic containment for [`available_usb_ports`] — the same guard [`available_ports`] and
/// `device::available_devices` carry, and for the same reason: a driver DLL that panics while
/// enumerating must not take the window down when the operator opens Settings.
///
/// #132 (K4KCX) found this one UNGUARDED while both its siblings were wrapped, even though all
/// three run on the Settings MOUNT path (`SettingsPanel` → `get_serial_ports_detailed`) — so
/// the click that opened the gear ran two guarded enumerations and one bare one.
///
/// ⚠️ A native ACCESS VIOLATION inside a driver DLL is not a Rust panic and is NOT caught here
/// (see `src-tauri/src/main.rs`); this closes a real hole but does not prove it was #132's.
///
/// The enumeration is an argument for the same reason [`linux_virtual_ports`] takes its
/// directory and [`heal_tty_twin_with`] takes its existence check: the part that touches the
/// machine is the untestable part, so it goes outside. That makes the guard exercisable on
/// every platform without a broken driver to hand.
#[cfg_attr(not(feature = "serial"), allow(dead_code))]
fn guarded_usb_ports(
    enumerate: impl FnOnce() -> Vec<UsbPort> + std::panic::UnwindSafe,
) -> Vec<UsbPort> {
    std::panic::catch_unwind(enumerate).unwrap_or_else(|_| {
        // NEVER swallow silently: detection and the auto-test sweep poll this, so a per-poll
        // panic is invisible but costs real CPU (unwind + panic hook every time) — the
        // "sluggish laptop" failure mode. Rate-limited so a storm doesn't also flood stderr.
        use std::sync::atomic::{AtomicU32, Ordering};
        static CAUGHT: AtomicU32 = AtomicU32::new(0);
        let n = CAUGHT.fetch_add(1, Ordering::Relaxed) + 1;
        if n == 1 || n.is_multiple_of(100) {
            eprintln!(
                "nexus: USB serial-port enumeration panicked (caught; occurrence {n}) — \
                 a driver issue on this system; USB port list returned empty"
            );
        }
        Vec::new()
    })
}

/// Drop ports that USB topology proves are the same physical interface under another name.
///
/// THE CASE NAMES CANNOT SEE. A Silicon Labs bridge appears BOTH as
/// `cu.usbserial-<serial><iface>` (Apple's driver) and as `cu.SLAB_USBtoUART<n>` (the vendor
/// extension). Same silicon, same port, two unrelated strings — so `collapse_tty_twins` cannot
/// pair them, and a two-radio station was offered 22 rows for 4 real ports.
///
/// A TIE-BREAK, NOT A REPLACEMENT. It runs after the name rule and only removes a port when the
/// SAME USB device AND the SAME interface number already appear in the list. Anything it cannot
/// key — no location, no interface number, or an empty map because IOKit answered nothing — is
/// KEPT. Losing a real port here would look exactly like a rig that stopped existing, so the
/// bias is deliberate: prove the duplicate or keep it.
///
/// Takes the maps as parameters rather than reading IOKit itself, so the ranking and the
/// keep/drop decision are testable on any platform — which is the whole of what CI can check
/// here.
#[cfg(all(feature = "serial", target_os = "macos"))]
fn collapse_usb_siblings(
    ports: Vec<UsbPort>,
    locations: &std::collections::HashMap<String, u32>,
    interfaces: &std::collections::HashMap<String, u32>,
) -> Vec<UsbPort> {
    use std::collections::HashMap;
    // Lower is better. `usbserial-` encodes the adapter's own serial number and which half of a
    // dual bridge it is, so it survives a reboot and identifies itself; `SLAB_` is positional and
    // renumbers. Keep the one an operator can recognise again tomorrow.
    fn rank(name: &str) -> u8 {
        let base = name.rsplit('/').next().unwrap_or(name);
        if base.starts_with("cu.usbserial-") {
            0
        } else if base.starts_with("cu.SLAB_") {
            1
        } else {
            2
        }
    }
    if locations.is_empty() {
        return ports; // IOKit said nothing — behave exactly as before
    }
    let mut best: HashMap<(u32, u32), usize> = HashMap::new();
    let mut keep = vec![true; ports.len()];
    for (i, p) in ports.iter().enumerate() {
        let (Some(&loc), Some(&iface)) =
            (locations.get(&p.port_name), interfaces.get(&p.port_name))
        else {
            continue; // unkeyable -> always kept
        };
        match best.get(&(loc, iface)) {
            Some(&j) if rank(&ports[j].port_name) <= rank(&p.port_name) => keep[i] = false,
            Some(&j) => {
                keep[j] = false;
                best.insert((loc, iface), i);
            }
            None => {
                best.insert((loc, iface), i);
            }
        }
    }
    ports
        .into_iter()
        .zip(keep)
        .filter_map(|(p, k)| k.then_some(p))
        .collect()
}

/// macOS lists every serial port TWICE: `/dev/cu.X` and `/dev/tty.X` are the same hardware.
///
/// They are offered side by side, differ by four characters, and look interchangeable — but only
/// `cu.*` (callout) is usable for a rig. `tty.*` (dial-in) blocks on carrier detect, so choosing it
/// does not fail, it HANGS, which is the hardest kind of wrong answer to diagnose. Listing it as an
/// equal option is offering the operator a choice where one branch is always wrong.
///
/// Measured on a two-radio station: 22 rows for 2 radios, half of them tty twins.
///
/// A `tty.*` with NO `cu.*` twin is KEPT: it is then the only node there is, and dropping a real
/// port would look exactly like a rig that stopped existing.
#[cfg(all(feature = "serial", target_os = "macos"))]
fn collapse_tty_twins(ports: Vec<UsbPort>) -> Vec<UsbPort> {
    let callouts: std::collections::HashSet<&str> = ports
        .iter()
        .filter_map(|p| p.port_name.strip_prefix("/dev/cu."))
        .collect();
    let drop: Vec<String> = ports
        .iter()
        .filter(|p| {
            p.port_name
                .strip_prefix("/dev/tty.")
                .is_some_and(|rest| callouts.contains(rest))
        })
        .map(|p| p.port_name.clone())
        .collect();
    ports
        .into_iter()
        .filter(|p| !drop.contains(&p.port_name))
        .collect()
}

/// The Linux picker's label for a port, read through its permanent name
/// ([`tempo_app::serial_port::permanent_name`]): the USB product, and for a device with more
/// than one port (the FTDX101's and FT-891's CP2105, whose two ports share one product string
/// and one serial number) which port it is, counted from 1 ("…, port 2"). Linux numbers the one
/// interface of a single-port cable 0 too, so the number is said only when the same device shows
/// another. Empty for a port with no USB identity.
pub fn port_label(name: &str, present: &[tempo_app::serial_port::PresentPort]) -> String {
    let Some(id) = present
        .iter()
        .find(|p| same_port(&p.name, name))
        .and_then(|p| p.identity.as_ref())
    else {
        return String::new();
    };
    let mut ports: Vec<u8> = present
        .iter()
        .filter_map(|p| p.identity.as_ref())
        .filter(|o| o.vid == id.vid && o.pid == id.pid && !id.serial.is_empty())
        .filter(|o| o.serial == id.serial)
        .filter_map(|o| o.interface)
        .collect();
    ports.sort_unstable();
    ports.dedup();
    match id.interface {
        Some(i) if ports.len() > 1 => format!("{}, port {}", id.product, u16::from(i) + 1),
        _ => id.product.clone(),
    }
}

/// USB serial ports — empty without the `serial` feature (no enumeration backend).
#[cfg(not(feature = "serial"))]
pub fn available_usb_ports() -> Vec<UsbPort> {
    Vec::new()
}

/// Every serial port present now ([`available_ports`]), each USB one with the identity a saved
/// port is found again by after Windows renumbers it ([`tempo_app::serial_port::PortIdentity`]:
/// VID, PID, serial number, product, interface number). Read from the enumeration alone: no
/// port is opened. Empty without the `serial` feature or when the enumeration fails, which the
/// follower reads as "nothing known", never as "every port is gone"
/// (`Settings::follow_moved_ports`).
pub fn present_ports() -> Vec<tempo_app::serial_port::PresentPort> {
    let identities = usb_identities();
    available_ports()
        .into_iter()
        .map(|name| tempo_app::serial_port::PresentPort {
            identity: identities
                .iter()
                .find(|(n, _)| *n == name)
                .map(|(_, id)| id.clone()),
            name,
        })
        .collect()
}

/// The USB identity of each USB serial port, by name. Panic-contained like
/// [`available_usb_ports`], for the same driver reasons.
#[cfg(feature = "serial")]
fn usb_identities() -> Vec<(String, tempo_app::serial_port::PortIdentity)> {
    std::panic::catch_unwind(|| {
        use serialport::SerialPortType;
        serialport::available_ports()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| match p.port_type {
                SerialPortType::UsbPort(info) => Some((
                    p.port_name,
                    tempo_app::serial_port::PortIdentity {
                        vid: info.vid,
                        pid: info.pid,
                        serial: info.serial_number.unwrap_or_default(),
                        product: tempo_app::serial_port::normalized_product(
                            &info.product.unwrap_or_default(),
                        ),
                        interface: info.interface,
                    },
                )),
                _ => None,
            })
            .collect()
    })
    .unwrap_or_else(|_| {
        // Run at launch and at a Settings save only, so no storm to rate-limit; still never silent.
        eprintln!(
            "nexus: USB serial-port identity enumeration panicked (caught) — a driver issue on \
             this system; saved ports are not followed this time"
        );
        Vec::new()
    })
}

#[cfg(not(feature = "serial"))]
fn usb_identities() -> Vec<(String, tempo_app::serial_port::PortIdentity)> {
    Vec::new()
}

#[cfg(test)]
pub(crate) mod tests {
    /// The library hands an Icom's `IC-7300_0201…` over as `IC`. The whole of it comes back from
    /// Windows' own list, and only when one device there has that port.
    #[test]
    fn a_serial_number_cut_at_a_dash_is_read_whole_when_one_device_has_the_port() {
        let named = |list: &[(&str, &str)]| -> Vec<(String, String)> {
            list.iter()
                .map(|(i, p)| (i.to_string(), p.to_string()))
                .collect()
        };
        let read =
            |list: &[(&str, &str)]| super::whole_windows_serial("IC".into(), "COM3", &named(list));
        let other = ("0001", "COM4");
        assert_eq!(
            read(&[other, ("IC-7300_02012345", "com3")]),
            "IC-7300_02012345"
        );
        assert_eq!(read(&[other]), "IC");
        assert_eq!(read(&[("0001", "COM3")]), "IC", "another device's name");
        let two = [("IC-7300_02012345", "COM3"), ("IC-9700_13001234_A", "COM3")];
        assert_eq!(read(&two), "IC", "two claim the port: nobody is picked");
        assert!(super::cut_at_a_dash("IC") && super::cut_at_a_dash("ic"));
        assert!(!super::cut_at_a_dash("") && !super::cut_at_a_dash("0001"));
    }

    /// Every spelling of one port is that port; different ports never are; empty is nothing.
    #[test]
    fn same_port_sees_through_case_the_win32_prefix_and_the_mac_tty_twin() {
        assert!(same_port("COM5", "com5"));
        assert!(same_port("\\\\.\\COM5", " com5 "));
        assert!(same_port("\\\\.\\com12", "\\\\.\\COM12"));
        assert!(same_port(
            "/dev/tty.usbserial-1410",
            "/dev/cu.usbserial-1410"
        ));
        assert!(same_port("/dev/ttyUSB0", "/dev/ttyusb0"));
        assert!(!same_port("COM5", "COM15"));
        assert!(!same_port("/dev/tty.usbserial-1", "/dev/cu.usbserial-2"));
        assert!(!same_port("", ""));
        assert!(!same_port("  ", "COM5"));
        // A non-ASCII name cannot panic the prefix check.
        assert!(same_port("ポート", "ポート"));
    }

    /// The Linux picker labels a port with its product and, for a device with more than one
    /// port (the FTDX101's CP2105), which port it is, counted from 1 as the radio's manual does.
    /// A single-port cable (Linux numbers its one interface 0 too) and a port with no USB
    /// identity get the product alone, or nothing.
    #[test]
    fn a_port_of_a_dual_port_radio_is_labelled_with_which_port() {
        use tempo_app::serial_port::{PortIdentity, PresentPort};
        let usb = |name: &str, product: &str, serial: &str, iface: u8| PresentPort {
            name: name.into(),
            identity: Some(PortIdentity {
                vid: 0x10C4,
                pid: 0xEA70,
                serial: serial.into(),
                product: product.into(),
                interface: Some(iface),
            }),
        };
        let cp2105 = "CP2105 Dual USB to UART Bridge Controller";
        let present = vec![
            usb("/dev/ttyUSB0", cp2105, "00A5B1C2", 0),
            usb("/dev/ttyUSB1", cp2105, "00A5B1C2", 1),
            usb(
                "/dev/ttyUSB2",
                "CP2102 USB to UART Bridge Controller",
                "0001",
                0,
            ),
            PresentPort {
                name: "/dev/ttyS0".into(),
                identity: None,
            },
        ];
        assert_eq!(
            port_label("/dev/ttyUSB0", &present),
            format!("{cp2105}, port 1")
        );
        assert_eq!(
            port_label("/dev/ttyUSB1", &present),
            format!("{cp2105}, port 2")
        );
        assert_eq!(
            port_label("/dev/ttyUSB2", &present),
            "CP2102 USB to UART Bridge Controller"
        );
        assert_eq!(port_label("/dev/ttyS0", &present), "");
        assert_eq!(port_label("/dev/ttyUSB7", &present), "");
    }

    /// THE SIBLING COLLAPSE, driven by injected maps — which is all CI can do here, and enough:
    /// the ranking and the keep/drop decision are the whole of the logic. Measured case (ON8ST,
    /// 2026-08-13): one Silicon Labs bridge appears as BOTH `cu.usbserial-01AF7FED0` (Apple's
    /// driver) and `cu.SLAB_USBtoUART` (the vendor extension) — same silicon, same interface, two
    /// unrelated strings that no name rule can pair.
    #[cfg(all(feature = "serial", target_os = "macos"))]
    #[test]
    fn usb_siblings_collapse_to_the_name_that_identifies_itself() {
        use std::collections::HashMap;
        let mk = |n: &str| UsbPort {
            port_name: n.to_string(),
            vid: 0x10c4,
            pid: 0xea70,
            product: "CP2105".into(),
            manufacturer: "Silicon Labs".into(),
            ..Default::default()
        };
        let ports = vec![
            mk("/dev/cu.SLAB_USBtoUART"), // same device+interface as the next one
            mk("/dev/cu.usbserial-01AF7FED0"), // …and this is the one to keep
            mk("/dev/cu.usbserial-01A98F800"), // a different rig entirely
            mk("/dev/cu.unkeyable"),      // no topology at all
        ];
        let locs: HashMap<String, u32> = [
            ("/dev/cu.SLAB_USBtoUART", 0x111000),
            ("/dev/cu.usbserial-01AF7FED0", 0x111000),
            ("/dev/cu.usbserial-01A98F800", 0x121000),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), *v))
        .collect();
        let ifaces: HashMap<String, u32> = [
            ("/dev/cu.SLAB_USBtoUART", 0),
            ("/dev/cu.usbserial-01AF7FED0", 0),
            ("/dev/cu.usbserial-01A98F800", 0),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), *v))
        .collect();

        let got = collapse_usb_siblings(ports.clone(), &locs, &ifaces);
        let names: Vec<&str> = got.iter().map(|p| p.port_name.as_str()).collect();
        assert!(
            names.contains(&"/dev/cu.usbserial-01AF7FED0"),
            "the self-identifying name wins: {names:?}"
        );
        assert!(
            !names.contains(&"/dev/cu.SLAB_USBtoUART"),
            "its positional twin goes: {names:?}"
        );
        assert!(
            names.contains(&"/dev/cu.usbserial-01A98F800"),
            "a different device is not a duplicate: {names:?}"
        );
        assert!(
            names.contains(&"/dev/cu.unkeyable"),
            "no topology means KEEP — losing a real port looks like a dead rig: {names:?}"
        );

        // AND THE DEGRADE PATH. With IOKit silent the list must come back untouched, or a machine
        // where topology is unavailable would behave differently from one where it never existed.
        let untouched = collapse_usb_siblings(ports.clone(), &HashMap::new(), &HashMap::new());
        assert_eq!(untouched.len(), ports.len(), "an empty map removes nothing");

        // A SECOND INTERFACE OF ONE BRIDGE IS NOT A DUPLICATE — it is the other half, and CAT
        // answers on only one of them. Keying on (device, interface) rather than device alone is
        // what keeps it.
        let two_halves = vec![
            mk("/dev/cu.usbserial-01AF7FED0"),
            mk("/dev/cu.usbserial-01AF7FED1"),
        ];
        let l2: HashMap<String, u32> = two_halves
            .iter()
            .map(|p| (p.port_name.clone(), 0x111000))
            .collect();
        let i2: HashMap<String, u32> = [
            ("/dev/cu.usbserial-01AF7FED0", 0),
            ("/dev/cu.usbserial-01AF7FED1", 1),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), *v))
        .collect();
        assert_eq!(
            collapse_usb_siblings(two_halves, &l2, &i2).len(),
            2,
            "both halves of a dual bridge survive"
        );
    }

    /// ISSUE #117: SmartSDR CAT's virtual COM ports never appeared in the rig picker.
    ///
    /// Nexus filters nothing — the gap is upstream. `serialport`'s Windows enumeration asks
    /// SetupAPI for the Ports/Modem classes only, and com0com-family virtual pairs install under
    /// their own class. Its SERIALCOMM fallback exists but is gated on a COUNT comparison, so
    /// with three real FTDI adapters present the registry names are thrown away unless there are
    /// strictly more than three of them. The reporter had exactly that: three adapters, and his
    /// virtual pair invisible.
    ///
    /// The rule is a UNION, and this is it. (Nexus already does the same thing on Linux for the
    /// same reason — `linux_virtual_ports` — and the Windows side was never mirrored.)
    #[test]
    fn the_registry_ports_are_unioned_not_count_compared() {
        // The reporter's machine: three real ports, two virtual ones only the registry knows.
        let setupapi = vec!["COM3".to_string(), "COM4".to_string(), "COM5".to_string()];
        let registry = vec!["COM3".to_string(), "COM6".to_string(), "COM7".to_string()];
        let got = union_ports(setupapi.clone(), registry);
        assert_eq!(
            got,
            vec!["COM3", "COM4", "COM5", "COM6", "COM7"],
            "every port either source knows about, exactly once — a COUNT test would have kept \
             none of the virtual ones here"
        );

        // A port both sources report appears ONCE, whatever the case.
        assert_eq!(
            union_ports(vec!["COM6".to_string()], vec!["com6".to_string()]),
            vec!["COM6"],
            "Windows case must not duplicate a port"
        );

        // Nothing new to add is not an error, and order is preserved.
        assert_eq!(union_ports(setupapi.clone(), Vec::new()), setupapi);
        // …and with nothing enumerated at all, the registry IS the list.
        assert_eq!(
            union_ports(Vec::new(), vec!["COM9".to_string()]),
            vec!["COM9"]
        );
    }

    /// macOS offers every serial port twice. `tty.*` blocks on carrier detect and HANGS rather
    /// than failing, so it is never the right node for a rig — but it sits beside its `cu.*` twin
    /// in the picker and looks interchangeable. A two-radio station showed 22 rows for 2 radios.
    #[cfg(all(feature = "serial", target_os = "macos"))]
    #[test]
    fn tty_twins_collapse_but_a_lone_tty_survives() {
        let mk = |n: &str| UsbPort {
            port_name: n.to_string(),
            vid: 0x10c4,
            pid: 0xea70,
            product: "CP2105".into(),
            manufacturer: "Silicon Labs".into(),
            ..Default::default()
        };
        let got = collapse_tty_twins(vec![
            mk("/dev/cu.usbserial-A"),
            mk("/dev/tty.usbserial-A"),
            mk("/dev/tty.lonelyport"),
            mk("/dev/cu.usbserial-B"),
        ]);
        let names: Vec<&str> = got.iter().map(|p| p.port_name.as_str()).collect();
        assert!(
            names.contains(&"/dev/cu.usbserial-A"),
            "the callout survives: {names:?}"
        );
        assert!(
            names.contains(&"/dev/cu.usbserial-B"),
            "and so does the other one: {names:?}"
        );
        assert!(
            !names.contains(&"/dev/tty.usbserial-A"),
            "the dial-in twin must go: {names:?}"
        );
        assert!(
            names.contains(&"/dev/tty.lonelyport"),
            "a tty with NO cu twin is the only node there is and must be KEPT: {names:?}"
        );
        assert_eq!(got.len(), 3);
    }
    use super::*;

    #[cfg(all(feature = "serial", target_os = "linux"))]
    #[test]
    fn linux_virtual_ports_finds_the_real_ones_and_ignores_terminals() {
        use std::os::unix::fs::symlink;
        let dir = std::env::temp_dir().join(format!("nexus-devscan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let pts = dir.join("pts");
        std::fs::create_dir_all(&pts).unwrap();

        // Terminal sessions — every open shell is one of these. They must NEVER be listed:
        // burying the operator's real ports under a dozen tty sessions is worse than the bug.
        for n in ["0", "1", "2"] {
            std::fs::write(pts.join(n), b"").unwrap();
        }
        // A socat-style virtual port: a symlink a human deliberately created to BE a port.
        symlink("pts/2", dir.join("ttyV0")).unwrap();
        // tty0tty's kernel node.
        std::fs::write(dir.join("tnt0"), b"").unwrap();
        // Decoys that must not match: a plain file, and a symlink pointing somewhere else.
        std::fs::write(dir.join("null"), b"").unwrap();
        symlink("../tmp", dir.join("shm")).unwrap();

        let found = linux_virtual_ports(&dir);
        let names: Vec<String> = found
            .iter()
            .map(|p| p.rsplit('/').next().unwrap().to_string())
            .collect();

        assert!(
            names.contains(&"ttyV0".to_string()),
            "socat PTY link: {names:?}"
        );
        assert!(
            names.contains(&"tnt0".to_string()),
            "tty0tty node: {names:?}"
        );
        assert_eq!(names.len(), 2, "nothing else may be listed: {names:?}");
        assert!(
            !names.iter().any(|n| n == "0" || n == "1" || n == "2"),
            "raw pts terminal sessions must never reach the port picker: {names:?}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(all(feature = "serial", target_os = "linux"))]
    #[test]
    fn linux_virtual_ports_is_quiet_when_dev_is_unreadable() {
        // A missing/unreadable /dev must yield an empty list, never a panic — this runs every
        // time the Settings tab opens.
        assert!(linux_virtual_ports(std::path::Path::new("/nonexistent-xyz")).is_empty());
    }

    /// The rig picker's string list gets the same twin collapse as detection — the #92 fix
    /// filtered [`available_usb_ports`] only, so the picker kept offering `/dev/tty.*` rows
    /// that hang a CAT probe on carrier detect. Non-mac names pass through untouched.
    #[test]
    fn the_pickers_name_list_collapses_tty_twins_too() {
        let got = collapse_tty_twin_names(vec![
            "/dev/cu.usbserial-A".into(),
            "/dev/tty.usbserial-A".into(),
            "/dev/tty.lonelyport".into(),
            "COM5".into(),
            "/dev/ttyUSB0".into(),
        ]);
        assert_eq!(
            got,
            vec![
                "/dev/cu.usbserial-A".to_string(),
                "/dev/tty.lonelyport".into(),
                "COM5".into(),
                "/dev/ttyUSB0".into(),
            ],
            "the cu twin survives, its tty twin goes, everything else is untouched"
        );
    }

    /// ⭐ FAILING-FIRST for the stored-port heal (mac QA audit, 2026-08-17). The twin collapse
    /// above is ENUMERATION-ONLY — it filters what the picker and detection OFFER — so a
    /// `/dev/tty.*` saved by a 1.5.0–1.6.1 install (whose picker offered the twin as an equal
    /// row) still reaches rigctld/native-CI-V/PTT verbatim after an upgrade and hangs CAT on
    /// carrier detect. The heal is the same rule at the CONSUMING end: substitute the cu twin
    /// when it is present, keep a lone tty.* (it is then the only node there is).
    #[test]
    fn a_stored_tty_twin_heals_to_cu_and_a_lone_tty_is_kept() {
        // The cu twin is live → substitute.
        assert_eq!(
            heal_tty_twin_with("/dev/tty.usbserial-1420", |p| p == "/dev/cu.usbserial-1420"),
            Some("/dev/cu.usbserial-1420".to_string())
        );
        // No cu twin → the tty node is the only node there is; use it as-is.
        assert_eq!(
            heal_tty_twin_with("/dev/tty.usbserial-1420", |_| false),
            None
        );
        // Everything that is not a /dev/tty.* name passes through untouched — and the
        // existence check must not even be consulted (it stats the filesystem).
        for name in ["/dev/cu.usbserial-1420", "COM5", "/dev/ttyUSB0", ""] {
            assert_eq!(
                heal_tty_twin_with(name, |_| panic!("no disk check for {name}")),
                None
            );
        }
    }

    /// The public wrapper is IDENTITY for every name the heal does not apply to, on every
    /// platform — a Linux `/dev/ttyUSB0` or a Windows `COM5` must never be rewritten, and a
    /// mac tty.* whose twin is absent stays as-is (off macOS the whole heal is compiled out).
    #[test]
    fn heal_stored_port_never_touches_a_port_it_cannot_improve() {
        for name in ["COM5", "/dev/ttyUSB0", "/dev/cu.usbserial-1420", ""] {
            assert_eq!(heal_stored_port(name.to_string()), name);
        }
        // A twin that does not exist (on any platform) is left alone.
        let lone = "/dev/tty.nexus-test-no-such-twin";
        assert_eq!(heal_stored_port(lone.to_string()), lone);
    }

    /// ⭐ FAILING-FIRST for #132 (K4KCX, "Settings gear crashes Nexus on Windows 10 and 11").
    ///
    /// [`available_usb_ports`] is on the Settings MOUNT path (`SettingsPanel` →
    /// `get_serial_ports_detailed`) and was the ONE of the three enumerations there with no
    /// `catch_unwind` — its two siblings, [`available_ports`] and `device::available_devices`,
    /// both carry one, and both comments say the guard exists BECAUSE this runs when the
    /// Settings tab opens. Unguarded, a driver that panics while enumerating unwinds out of a
    /// Tauri command thread and takes the window down on the click of the gear.
    ///
    /// ⚠️ This does NOT prove #132's cause: a native access violation inside a driver DLL is
    /// not a Rust panic and `catch_unwind` cannot see it.
    #[test]
    fn a_panicking_usb_enumeration_is_contained() {
        let ports = guarded_usb_ports(|| panic!("driver DLL panicked while enumerating"));
        assert!(
            ports.is_empty(),
            "a panicking enumerator must yield an empty list (the operator can still TYPE a \
             COM port), never unwind into the caller: {ports:?}"
        );
        // The other direction — the guard must not be a blanket swallow. A normal enumeration
        // reaches the picker unchanged, or "no crash" would be indistinguishable from "no ports".
        let port = UsbPort {
            port_name: "COM5".into(),
            vid: 0x10c4,
            pid: 0xea60,
            product: "CP2102 USB to UART Bridge Controller".into(),
            manufacturer: "Silicon Labs".into(),
            ..Default::default()
        };
        assert_eq!(
            guarded_usb_ports(|| vec![port.clone()]),
            vec![port],
            "a healthy enumeration must pass through the guard untouched"
        );
    }

    #[test]
    fn available_ports_is_callable() {
        // We can't assert hardware is present; just prove the function exists
        // and returns a Vec in either build configuration.
        let _ports: Vec<String> = available_ports();
    }

    /// `~/` is the home directory and nothing else is touched: no home, an empty home, `~user/`
    /// and a mid-path tilde all come back as they were.
    #[test]
    fn a_leading_tilde_slash_is_the_home_directory() {
        let home = Some(std::ffi::OsStr::new("/Users/op"));
        let x = |p: &str, h| tempo_app::serial_port::expand_home_with(p.to_string(), h);
        assert_eq!(
            x("~/Downloads/rig-pty1", home),
            "/Users/op/Downloads/rig-pty1"
        );
        assert_eq!(
            x("~/rig-pty1", Some(std::ffi::OsStr::new("/home/op/"))),
            "/home/op/rig-pty1"
        );
        assert_eq!(x("~/rig-pty1", None), "~/rig-pty1");
        assert_eq!(
            x("~/rig-pty1", Some(std::ffi::OsStr::new(""))),
            "~/rig-pty1"
        );
        assert_eq!(x("~op/rig-pty1", home), "~op/rig-pty1");
        assert_eq!(x("/dev/cu.usbserial-A", home), "/dev/cu.usbserial-A");
        assert_eq!(x("/tmp/a~/b", home), "/tmp/a~/b");
        assert_eq!(x("COM5", home), "COM5");
    }

    /// [`virtual_node_with`] as a yes/no, for the cases that only ask whether.
    #[cfg(unix)]
    fn lacks_modem_lines_with(
        port: &str,
        hardware: impl FnOnce() -> Vec<String>,
        major: impl FnOnce(&std::path::Path) -> Option<i64>,
    ) -> bool {
        virtual_node_with(port, hardware, major).is_some()
    }

    /// ⭐ TRANSMIT SAFETY: a port shaped like a real one keeps its RTS/DTR holds. A port the OS
    /// lists as hardware, reached through a symlink, is real and its node is not even looked
    /// at. Unlisted, only a character device with the pty-slave major is virtual: a USB serial,
    /// ACM, legacy UART or unknown character device, a non-device and a missing path are real.
    #[cfg(unix)]
    #[test]
    fn only_a_pty_slave_major_makes_an_unlisted_port_virtual() {
        let dir = std::env::temp_dir().join(format!("nexus-real-shape-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let device = dir.join("ttyUSB0");
        std::fs::write(&device, b"").expect("stand-in device");
        let link = dir.join("by-id-radio");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&device, &link).expect("symlink");
        let canonical = std::fs::canonicalize(&device).expect("canonical");
        let listed = || vec![canonical.to_string_lossy().into_owned()];
        let never_asked = |_: &std::path::Path| -> Option<i64> {
            panic!("a listed hardware port must not be examined")
        };
        assert!(!lacks_modem_lines_with(
            &link.to_string_lossy(),
            listed,
            never_asked
        ));
        assert!(!lacks_modem_lines_with(
            &device.to_string_lossy(),
            listed,
            never_asked
        ));
        let _ = std::fs::remove_dir_all(&dir);

        // Unlisted: by major alone. 188 ttyUSB, 166 ttyACM, 4 ttyS, 5 /dev/tty, 1 /dev/null.
        for major in [188, 166, 4, 5, 1, 0, 144, 135] {
            assert!(
                !lacks_modem_lines_with("/dev/ttyUSB7", Vec::new, |_| Some(major)),
                "major {major} is real"
            );
        }
        assert!(
            !lacks_modem_lines_with("/dev/pts/9", Vec::new, |_| None),
            "not a char device"
        );
        assert!(!lacks_modem_lines_with("", Vec::new, |_| Some(136)));
        assert!(!lacks_modem_lines_with("   ", Vec::new, |_| Some(136)));
        #[cfg(target_os = "linux")]
        for major in 136..=143 {
            assert!(lacks_modem_lines_with("/dev/pts/9", Vec::new, |_| Some(
                major
            )));
        }
    }

    /// How many times `path` is opened while `f` runs, by anyone, as inotify sees it.
    #[cfg(all(target_os = "linux", feature = "serial"))]
    fn opens_during(path: &std::path::Path, f: impl FnOnce()) -> usize {
        let c = std::ffi::CString::new(path.to_string_lossy().as_bytes()).expect("path");
        // SAFETY: an inotify descriptor owned here and closed before returning; `read` writes at
        // most `buf.len()` bytes.
        unsafe {
            let fd = libc::inotify_init1(libc::IN_NONBLOCK | libc::IN_CLOEXEC);
            assert!(fd >= 0, "inotify_init1");
            assert!(
                libc::inotify_add_watch(fd, c.as_ptr(), libc::IN_OPEN) >= 0,
                "watch"
            );
            f();
            let mut buf = [0u8; 4096];
            let mut opens = 0;
            loop {
                let n = libc::read(fd, buf.as_mut_ptr().cast(), buf.len());
                if n <= 0 {
                    break;
                }
                let mut at = 0usize;
                while at < n as usize {
                    let ev = &*(buf.as_ptr().add(at) as *const libc::inotify_event);
                    if ev.mask & libc::IN_OPEN != 0 {
                        opens += 1;
                    }
                    at += std::mem::size_of::<libc::inotify_event>() + ev.len as usize;
                }
            }
            libc::close(fd);
            opens
        }
    }

    /// A pseudo-terminal pair, as a virtual-port program makes one: the master end (held open
    /// by the caller, as that program holds it) and the slave's path.
    #[cfg(all(target_os = "linux", feature = "serial"))]
    pub(crate) fn open_pty() -> (std::fs::File, String) {
        use std::os::unix::io::FromRawFd;
        // SAFETY: plain libc calls on a descriptor this function owns; `ptsname_r` writes at
        // most `buf.len()` bytes, NUL-terminated.
        unsafe {
            let m = libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY);
            assert!(m >= 0, "posix_openpt");
            assert_eq!(libc::grantpt(m), 0);
            assert_eq!(libc::unlockpt(m), 0);
            let mut buf = [0 as libc::c_char; 128];
            assert_eq!(libc::ptsname_r(m, buf.as_mut_ptr(), buf.len()), 0);
            let name = std::ffi::CStr::from_ptr(buf.as_ptr())
                .to_string_lossy()
                .into_owned();
            (std::fs::File::from_raw_fd(m), name)
        }
    }

    /// ⭐ NOTHING IS OPENED TO DECIDE: a pty behind a wfview-style `rig-pty1` symlink is virtual,
    /// and is not opened on the way (positive control: an open of our own is seen).
    #[cfg(all(target_os = "linux", feature = "serial"))]
    #[test]
    fn a_pty_behind_a_symlink_is_virtual_and_is_not_opened_to_decide() {
        let dir = std::env::temp_dir().join(format!("nexus-pty-link-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let (_master, slave) = open_pty();
        let link = dir.join("rig-pty1");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&slave, &link).expect("symlink");
        let slave_path = std::path::Path::new(&slave);
        assert_eq!(
            opens_during(slave_path, || drop(std::fs::File::open(slave_path))),
            1,
            "control: an open of the pty is seen"
        );
        let mut virtual_port = false;
        let opens = opens_during(slave_path, || {
            virtual_port = has_no_modem_lines(&link.to_string_lossy());
        });
        assert_eq!(opens, 0, "the pty was opened to classify it");
        assert!(virtual_port, "{slave} behind a symlink is virtual");
        assert!(has_no_modem_lines(&slave));
        // What a caller opens is the node classified, never the repointable link.
        assert_eq!(
            virtual_port_node(&link.to_string_lossy()).map(std::path::PathBuf::from),
            Some(std::fs::canonicalize(&slave).expect("slave"))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ⭐ TRANSMIT SAFETY: a symlink to a node that is not a pty is real (holds kept) and the node
    /// is never opened — opening a real tty raises its lines, a key-down on an RTS/DTR-keyed
    /// radio. Positive control as above.
    #[cfg(all(target_os = "linux", feature = "serial"))]
    #[test]
    fn a_symlink_to_a_node_that_is_not_a_pty_is_real_and_is_never_opened() {
        let dir = std::env::temp_dir().join(format!("nexus-real-link-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let node = dir.join("ttyUSB9");
        std::fs::write(&node, b"").expect("not a pty");
        let link = dir.join("by-id-radio");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&node, &link).expect("symlink");
        assert_eq!(
            opens_during(&node, || drop(std::fs::File::open(&node))),
            1,
            "control: an open of the node is seen"
        );
        let mut virtual_port = true;
        let opens = opens_during(&node, || {
            virtual_port = has_no_modem_lines(&link.to_string_lossy());
        });
        assert_eq!(opens, 0, "the node was opened to classify it");
        assert!(
            !virtual_port,
            "a symlink to a node that is not a pty is real"
        );
        assert!(!has_no_modem_lines(
            &dir.join("nothing-here").to_string_lossy()
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// #494: the Mac picker lists wfview's `rig-pty1` (a symlink to a pseudo-terminal) and
    /// nothing else in the directory, by the virtual-port classifier, without opening the pty.
    /// The rule is the Mac's, run here on Linux's ptys; the Mac's own pty major is the
    /// classifier's business ([`is_pty_slave`]).
    #[cfg(all(target_os = "linux", feature = "serial"))]
    #[test]
    fn a_pty_link_is_listed_without_being_opened_and_nothing_else_is() {
        use std::os::unix::fs::symlink;
        let dir = std::env::temp_dir().join(format!("nexus-pty-list-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        let (_master, slave) = open_pty();
        symlink(&slave, dir.join("rig-pty1")).expect("symlink");
        // Decoys: a plain file, a link to it, a dangling link, and a link to a real char device.
        std::fs::write(dir.join("notes.txt"), b"").expect("file");
        symlink(dir.join("notes.txt"), dir.join("notes-link")).expect("symlink");
        symlink(dir.join("gone"), dir.join("dangling")).expect("symlink");
        symlink("/dev/null", dir.join("null-link")).expect("symlink");
        let dirs = [dir.clone(), dir.join("missing")];

        let slave_path = std::path::Path::new(&slave);
        let mut found = Vec::new();
        let opens = opens_during(slave_path, || found = pty_links_in(&dirs, &[]));
        assert_eq!(opens, 0, "the pty was opened to list it");
        assert_eq!(
            found,
            [dir.join("rig-pty1").to_string_lossy().into_owned()],
            "only the pty link is a port"
        );
        // A pty the OS enumerates as hardware is not virtual, so this union never adds it.
        let link = dir.join("rig-pty1").to_string_lossy().into_owned();
        assert!(pty_links_in(&dirs, std::slice::from_ref(&link)).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// #494 review: the radio loop polls [`available_ports`] every 10 s while CAT is down, and a
    /// Downloads listing there would raise macOS's folder-access prompt unbidden. So the pty scan
    /// is the picker's alone ([`picker_ports`]); the loop's list never runs it, on any platform.
    #[cfg(all(unix, feature = "serial"))]
    #[test]
    fn the_radio_loops_port_list_never_scans_for_pty_links() {
        let scans = || PTY_SCANS.with(std::cell::Cell::get);
        let before = scans();
        let _ = available_ports();
        assert_eq!(
            scans(),
            before,
            "available_ports listed the pty directories"
        );
        let _ = picker_ports();
        let want = before + usize::from(cfg!(target_os = "macos"));
        assert_eq!(scans(), want, "the picker scans on macOS, and only there");
    }

    /// An unknown character device (`/dev/null`, major 1) is real: only the pty-slave major is
    /// virtual, whatever a driver would answer if asked.
    #[cfg(all(target_os = "linux", feature = "serial"))]
    #[test]
    fn an_unknown_character_device_is_real() {
        assert!(!has_no_modem_lines("/dev/null"));
    }
}
