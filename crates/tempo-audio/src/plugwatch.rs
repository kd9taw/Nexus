//! Hearing that a USB serial device was plugged in or unplugged, without opening a port.
//!
//! [`PlugNotice`] waits for the system's own word, with what is in the build already:
//!
//! * **Linux:** the kernel adds and removes the device's node in `/dev`, which inotify reports.
//! * **Windows:** every serial driver publishes its port under `HKLM\HARDWARE\DEVICEMAP`, and the
//!   registry reports a change there. The key above `SERIALCOMM` is watched, because a computer
//!   that has seen no serial port since it started has no `SERIALCOMM` yet.
//! * **macOS**, and any system whose notice cannot be set up: a look at the port NAMES every
//!   [`LOOK_EVERY`] (one directory listing, or one registry key).
//!
//! It only says THAT something changed. What is there now is read by the caller, once, after
//! [`SETTLE`] without a further notice ([`next_change`]): a radio arrives in pieces (its hub, its
//! ports, its sound card).
//!
//! ⛔ Nothing here opens a port. Opening one can raise a line that keys a transmitter.

use std::time::Duration;

/// A radio has arrived when nothing more has changed for this long.
pub const SETTLE: Duration = Duration::from_millis(1500);

/// How often the names are looked at where the system gives no notice.
const LOOK_EVERY: Duration = Duration::from_secs(3);

/// Wait for a change, then until it has settled, then read what is there once. `None` when that is
/// what was there before (`last`): a notice about some other device, or one out and in again
/// within the wait.
pub fn next_change<T: PartialEq>(
    mut notice: impl FnMut(Option<Duration>) -> bool,
    read: impl FnOnce() -> T,
    last: &T,
) -> Option<T> {
    while !notice(None) {}
    while notice(Some(SETTLE)) {}
    let now = read();
    (now != *last).then_some(now)
}

/// The system's word that a device came or went ([`Self::wait`]).
pub struct PlugNotice {
    system: Option<system::Notice>,
    /// The names at the last look, where there is no notice.
    names: Vec<String>,
}

impl PlugNotice {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self::from(system::Notice::new())
    }

    fn from(system: Option<system::Notice>) -> Self {
        let names = system::port_names();
        Self { system, names }
    }

    /// Does this system tell, or are the names looked at?
    pub fn is_told(&self) -> bool {
        self.system.is_some()
    }

    /// Wait for a change, at most `up_to` (`None`: for as long as it takes). True for a change.
    pub fn wait(&mut self, up_to: Option<Duration>) -> bool {
        if let Some(system) = &mut self.system {
            if let Some(changed) = system.wait(up_to) {
                return changed;
            }
            self.system = None; // it stopped working: look instead
        }
        std::thread::sleep(up_to.map_or(LOOK_EVERY, |d| d.min(LOOK_EVERY)));
        let now = system::port_names();
        let changed = now != self.names;
        self.names = now;
        changed
    }
}

/// The names in `/dev` that can be a serial port, sorted.
#[cfg(unix)]
fn names_in(dev: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dev)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| ["ttyUSB", "ttyACM", "cu."].iter().any(|p| n.starts_with(p)))
        .collect();
    names.sort();
    names
}

#[cfg(target_os = "linux")]
mod system {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::path::Path;
    use std::time::Duration;

    pub fn port_names() -> Vec<String> {
        super::names_in(Path::new("/dev"))
    }

    /// An inotify watch on a directory's entries.
    pub struct Notice(OwnedFd);

    impl Notice {
        pub fn new() -> Option<Self> {
            Self::on(Path::new("/dev"))
        }

        pub fn on(dir: &Path) -> Option<Self> {
            let dir = std::ffi::CString::new(dir.to_str()?).ok()?;
            // SAFETY: plain libc calls; the descriptor is owned from the line that checks it.
            unsafe {
                let fd = libc::inotify_init1(libc::IN_NONBLOCK | libc::IN_CLOEXEC);
                if fd < 0 {
                    return None;
                }
                let fd = OwnedFd::from_raw_fd(fd);
                let what = libc::IN_CREATE | libc::IN_DELETE | libc::IN_MOVE;
                (libc::inotify_add_watch(fd.as_raw_fd(), dir.as_ptr(), what) >= 0)
                    .then_some(Self(fd))
            }
        }

        /// `None` when the watch no longer works.
        pub fn wait(&mut self, up_to: Option<Duration>) -> Option<bool> {
            let mut fd = libc::pollfd {
                fd: self.0.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            let ms = up_to.map_or(-1, |d| d.as_millis() as libc::c_int);
            // SAFETY: one pollfd, and a read of at most the buffer's length.
            unsafe {
                match libc::poll(&mut fd, 1, ms) {
                    0 => return Some(false),
                    n if n < 0 => {
                        let e = std::io::Error::last_os_error();
                        return (e.kind() == std::io::ErrorKind::Interrupted).then_some(false);
                    }
                    _ => {}
                }
                let mut buf = [0u8; 4096];
                let mut any = false;
                while libc::read(self.0.as_raw_fd(), buf.as_mut_ptr().cast(), buf.len()) > 0 {
                    any = true;
                }
                any.then_some(true)
            }
        }
    }
}

#[cfg(windows)]
mod system {
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE, KEY_NOTIFY,
        REG_NOTIFY_CHANGE_LAST_SET, REG_NOTIFY_CHANGE_NAME,
    };
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject, INFINITE};

    pub fn port_names() -> Vec<String> {
        #[cfg(feature = "serial")]
        return crate::ports::windows_registry_ports_in("HARDWARE\\DEVICEMAP\\SERIALCOMM");
        #[cfg(not(feature = "serial"))]
        Vec::new()
    }

    /// A watch on `DEVICEMAP` and everything under it. Used on the one thread that made it.
    pub struct Notice {
        key: HKEY,
        event: HANDLE,
    }

    impl Notice {
        pub fn new() -> Option<Self> {
            let path: Vec<u16> = "HARDWARE\\DEVICEMAP\0".encode_utf16().collect();
            let mut key: HKEY = std::ptr::null_mut();
            // SAFETY: a NUL-terminated path and an out pointer that outlive the calls; both
            // handles are closed on drop.
            unsafe {
                if RegOpenKeyExW(HKEY_LOCAL_MACHINE, path.as_ptr(), 0, KEY_NOTIFY, &mut key) != 0 {
                    return None;
                }
                let event = CreateEventW(std::ptr::null(), 0, 0, std::ptr::null());
                let me = Self { key, event };
                (!event.is_null() && me.arm()).then_some(me)
            }
        }

        /// One notice is given per call, so it is asked for again after each.
        fn arm(&self) -> bool {
            let what = REG_NOTIFY_CHANGE_NAME | REG_NOTIFY_CHANGE_LAST_SET;
            // SAFETY: both handles are open for as long as `self`.
            unsafe { RegNotifyChangeKeyValue(self.key, 1, what, self.event, 1) == 0 }
        }

        /// `None` when the watch no longer works.
        pub fn wait(&mut self, up_to: Option<Duration>) -> Option<bool> {
            let ms = up_to.map_or(INFINITE, |d| d.as_millis() as u32);
            // SAFETY: the event is open for as long as `self`.
            match unsafe { WaitForSingleObject(self.event, ms) } {
                // Asked for again before the caller reads the list, so nothing falls between.
                WAIT_OBJECT_0 => self.arm().then_some(true),
                WAIT_TIMEOUT => Some(false),
                _ => None,
            }
        }
    }

    impl Drop for Notice {
        fn drop(&mut self) {
            // SAFETY: closed once, here.
            unsafe {
                RegCloseKey(self.key);
                if !self.event.is_null() {
                    CloseHandle(self.event);
                }
            }
        }
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod system {
    use std::time::Duration;

    pub fn port_names() -> Vec<String> {
        super::names_in(std::path::Path::new("/dev"))
    }

    /// No notice here: the names are looked at.
    pub enum Notice {}

    impl Notice {
        pub fn new() -> Option<Self> {
            None
        }

        pub fn wait(&mut self, _up_to: Option<Duration>) -> Option<bool> {
            match *self {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A radio's hub, ports and sound card come one after another: the list is read once, after a
    /// wait of 1.5 s in which nothing more came.
    #[test]
    fn a_radio_that_arrives_in_pieces_is_read_once_when_it_has_settled() {
        let waits = RefCell::new(Vec::new());
        let mut answers = vec![true, true, true, false].into_iter();
        let mut reads = 0;
        let got = next_change(
            |up_to| {
                waits.borrow_mut().push(up_to);
                answers.next().expect("no wait after the quiet one")
            },
            || {
                reads += 1;
                2
            },
            &1,
        );
        assert_eq!(got, Some(2));
        assert_eq!(reads, 1);
        let quiet = Some(Duration::from_millis(1500));
        assert_eq!(waits.into_inner(), [None, quiet, quiet, quiet]);
    }

    #[test]
    fn a_notice_that_changed_nothing_says_nothing() {
        let mut answers = vec![true, false].into_iter();
        assert_eq!(next_change(|_| answers.next().unwrap(), || 1, &1), None);
    }

    /// While nothing changes, the wait has no end and the list is not read.
    #[cfg(target_os = "linux")]
    #[test]
    fn linux_tells_of_a_node_that_comes_or_goes_and_of_nothing_else() {
        let dir = tempfile_dir("told");
        let mut n = system::Notice::on(&dir).expect("inotify");
        let soon = Some(Duration::from_millis(200));
        assert_eq!(n.wait(soon), Some(false), "nothing happened");
        std::fs::write(dir.join("ttyUSB0"), "").unwrap();
        assert_eq!(n.wait(soon), Some(true), "it came");
        std::fs::read(dir.join("ttyUSB0")).unwrap();
        assert_eq!(n.wait(soon), Some(false), "opening it is no change");
        std::fs::remove_file(dir.join("ttyUSB0")).unwrap();
        assert_eq!(n.wait(soon), Some(true), "it went");
        std::fs::remove_dir(&dir).unwrap();
        assert!(PlugNotice::new().is_told(), "/dev itself can be watched");
    }

    /// Where the system gives no notice, the port names are looked at, and only those.
    #[cfg(unix)]
    #[test]
    fn only_names_that_can_be_a_usb_port_are_looked_at() {
        let dir = tempfile_dir("names");
        for n in ["ttyUSB1", "ttyACM0", "cu.usbmodem1", "tty1", "sda", "null"] {
            std::fs::write(dir.join(n), "").unwrap();
        }
        assert_eq!(names_in(&dir), ["cu.usbmodem1", "ttyACM0", "ttyUSB1"]);
        std::fs::remove_dir_all(&dir).unwrap();
        let mut looking = PlugNotice::from(None);
        assert!(!looking.wait(Some(Duration::from_millis(1))));
    }

    /// ⛔ NO PORT IS OPENED. Everything that is read between the notice and the message, over the
    /// ports this computer has, while the kernel reports every open of anything in `/dev`.
    #[cfg(all(target_os = "linux", feature = "serial"))]
    #[test]
    fn nothing_in_dev_is_opened_from_the_notice_to_the_list() {
        let opened = |dir: &std::path::Path, f: &mut dyn FnMut()| -> Vec<String> {
            let dir = std::ffi::CString::new(dir.to_str().unwrap()).unwrap();
            // SAFETY: an inotify descriptor owned here and closed before returning; `read` writes
            // at most `buf.len()` bytes, and each event is read within what it wrote.
            unsafe {
                let fd = libc::inotify_init1(libc::IN_NONBLOCK | libc::IN_CLOEXEC);
                assert!(libc::inotify_add_watch(fd, dir.as_ptr(), libc::IN_OPEN) >= 0);
                f();
                let mut buf = vec![0u8; 1 << 16];
                let n = libc::read(fd, buf.as_mut_ptr().cast(), buf.len()).max(0) as usize;
                libc::close(fd);
                let head = std::mem::size_of::<libc::inotify_event>();
                let (mut names, mut at) = (Vec::new(), 0);
                while at + head <= n {
                    let ev: libc::inotify_event =
                        std::ptr::read_unaligned(buf.as_ptr().add(at).cast());
                    let name = &buf[at + head..at + head + ev.len as usize];
                    let end = name.iter().position(|&b| b == 0).unwrap_or(name.len());
                    names.push(String::from_utf8_lossy(&name[..end]).into_owned());
                    at += head + ev.len as usize;
                }
                names
            }
        };
        let dev = std::path::Path::new("/dev");
        let control = opened(dev, &mut || drop(std::fs::File::open("/dev/zero").unwrap()));
        assert!(control.contains(&"zero".to_string()), "an open is seen");
        let mut notices = [PlugNotice::new(), PlugNotice::from(None)];
        let mine = opened(dev, &mut || {
            for n in &mut notices {
                n.wait(Some(Duration::from_millis(5)));
            }
            let ports = crate::ports::available_usb_ports();
            crate::ports::present_ports();
            crate::usbrig::usb_devices(&ports);
            crate::usbrig::detect_rigs(&ports, &[], &[], crate::usbrig::current_os());
        });
        let ports: Vec<_> = mine.iter().filter(|n| n.starts_with("tty")).collect();
        assert!(ports.is_empty(), "{ports:?}");

        // A port this user may not open is refused, and the kernel does not report that try. So the
        // same over names anybody may open.
        let dir = tempfile_dir("open");
        std::fs::write(dir.join("ttyUSB0"), "").unwrap();
        let mut told = system::Notice::on(&dir).expect("inotify");
        let mine = opened(&dir, &mut || {
            std::fs::write(dir.join("ttyUSB1"), "").unwrap();
            told.wait(Some(Duration::from_millis(5)));
            assert_eq!(names_in(&dir).len(), 2);
        });
        assert_eq!(
            mine.iter().filter(|n| *n == "ttyUSB0").count(),
            0,
            "{mine:?}"
        );
        assert_eq!(
            mine.iter().filter(|n| *n == "ttyUSB1").count(),
            1,
            "the write above"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// What the slow look costs, for the record: `cargo test ... -- --ignored --nocapture`.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "a measurement"]
    fn what_a_look_at_the_names_costs() {
        let start = std::time::Instant::now();
        for _ in 0..1000 {
            std::hint::black_box(system::port_names());
        }
        eprintln!("one look: {:?}", start.elapsed() / 1000);
    }

    #[cfg(unix)]
    fn tempfile_dir(what: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("nexus-plug-{what}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
}
