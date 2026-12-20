//! The application diagnostic log — one plain-text file an operator can find, read, and
//! attach to a bug report.
//!
//! # Why this exists
//!
//! Before this module Nexus logged **nothing about itself**. No `env_logger`, no `tracing`,
//! no `simplelog`; and the desktop binary is built `windows_subsystem = "windows"`, so every
//! `eprintln!` in the tree goes to a stderr no window is attached to and nobody ever sees.
//! The only files Nexus could write about its own health were `nexus-crash.txt` (access
//! violations only, from the vectored handler in `main.rs`) and the CAT diagnostic. When the
//! Greek-Windows operator reported "it will not launch at all" in 2026-08, there was nothing
//! for them to send — not even the name of the last startup step that ran. This is the
//! missing thing: a timestamped, human-readable trail of the events that explain a failure.
//!
//! # The four rules it is built around
//!
//! 1. **Rotation is O(1) — a RENAME, never a rewrite.** When the active file passes
//!    [`SIZE_CAP`], it is renamed over the single previous generation and a fresh, empty file
//!    is opened. The old file is never read, never trimmed, never compacted — and nothing is
//!    ever compacted "at startup". That is the whole point: the operator's constraint on this
//!    work was that a big log must not make launch slow, and a log that trims itself by
//!    rewriting is exactly the big startup write that was ruled out. Two generations, each
//!    capped, so the worst case is a deterministic ~8 MB — a number, not a feeling.
//! 2. **Never block the caller.** The radio loop and the startup path hand lines to a bounded
//!    channel and return immediately. If the channel is full — a disk stall, a slow spinning
//!    drive — the line is **DROPPED and counted**, never waited on. The writer thread notes
//!    the count in the file itself, so a reader can see that the log has a hole rather than
//!    believing a quiet stretch was quiet. Losing a diagnostic line is a paper cut; stalling
//!    the audio loop behind a disk is a transmission fault.
//! 3. **Never log a secret.** This file is DESIGNED to be emailed to a stranger. Every line —
//!    without exception, because there is exactly one function that writes to the file and it
//!    applies this before anything reaches the buffer — goes through [`redact`], which masks
//!    credential-shaped text. See that function for what "structurally hard" means here and
//!    what it does not mean.
//! 4. **Log what diagnoses a failure, not what happened.** Startup milestones, CAT and audio
//!    open/failure, updater events, panics, webview failures. **No per-decode or per-tick
//!    traffic**: a log that fills with routine activity is useless *and* defeats the size
//!    bound by pushing the interesting lines out of the previous generation.
//!
//! # Shape on disk
//!
//! ```text
//! nexus-diag.log     ← active
//! nexus-diag.1.log   ← the previous generation, whole and untouched
//! ```
//!
//! Both live beside `nexus-crash.txt`, so there is ONE folder to tell an operator to look in.
//!
//! Until [`init`] is called this module is inert: every logging call is an atomic load and a
//! return, and no file is created. That keeps it out of unit tests and off any target that
//! has no business writing files.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Bytes the active file may reach before it is renamed away. 4 MiB is roughly 40,000 lines
/// at the ~100 bytes a line here runs to. A healthy session writes tens of lines, so this is
/// thousands of sessions in one file and rotation should essentially never fire; the cap
/// exists to bound the pathological case (a CAT port flapping open/closed for an hour), not
/// the normal one. Two generations ⇒ ~8 MB worst case on disk, deterministically.
pub const SIZE_CAP: u64 = 4 * 1024 * 1024;

/// Queued lines. Deep enough that a burst of startup milestones never touches the bound, and
/// small enough that a wedged disk cannot grow it without limit.
const QUEUE_DEPTH: usize = 512;

/// How long the writer waits for a line before flushing what it has. An error-level line
/// flushes immediately; everything else is at most this far behind the disk, which matters
/// because the interesting case is a process that is about to die.
const FLUSH_EVERY: std::time::Duration = std::time::Duration::from_millis(500);

/// What a masked value is replaced with. Deliberately visible: a reader must be able to tell
/// "the value was withheld" from "the field was empty".
const REDACTED: &str = "<redacted>";

/// Severity. Only [`Level::Error`] forces an immediate flush.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    /// Detail for a session someone is CHASING something in — per-over keying, per-period
    /// decode counts, CAT traffic. Written only while [`set_debug`] is on, which is a setting
    /// the operator turns on and a fresh install has off.
    Debug,
    Info,
    Warn,
    Error,
}

impl Level {
    fn tag(self) -> &'static str {
        match self {
            Level::Debug => "DEBUG",
            Level::Info => "INFO ",
            Level::Warn => "WARN ",
            Level::Error => "ERROR",
        }
    }
}

enum Msg {
    Line {
        level: Level,
        text: String,
    },
    /// Flush and acknowledge — the only synchronous operation, used at quit and by tests.
    Flush(SyncSender<()>),
}

/// The live channel, once [`init`] has run. `None` ⇒ this module is inert.
static TX: OnceLock<SyncSender<Msg>> = OnceLock::new();
/// Where the active file is, for the Settings panel / troubleshooting doc to point at.
static PATH: OnceLock<PathBuf> = OnceLock::new();
/// Lines the bounded channel refused. Reported into the file rather than swallowed.
static DROPPED: AtomicU64 = AtomicU64::new(0);

/// Start the log at `path` (the active file; the previous generation is `<stem>.1.<ext>`).
/// Idempotent — a second call is ignored, so this can be wired defensively. Best-effort: if
/// the file cannot be opened the module simply stays inert and the app runs exactly as
/// before. Nothing here can fail a launch.
pub fn init(path: PathBuf) {
    if TX.get().is_some() {
        return;
    }
    if let Some(dir) = path.parent() {
        if std::fs::create_dir_all(dir).is_err() {
            return;
        }
    }
    let Some(sink) = Sink::open(&path, SIZE_CAP) else {
        return;
    };
    let (tx, rx) = sync_channel::<Msg>(QUEUE_DEPTH);
    if std::thread::Builder::new()
        .name("nexus-diag".into())
        .spawn(move || pump(sink, rx))
        .is_err()
    {
        return; // no thread ⇒ stay inert rather than logging inline and blocking a caller
    }
    let _ = PATH.set(path);
    let _ = TX.set(tx);
    log(Level::Info, "diag", "diagnostic log opened");
}

/// The active file's path, once [`init`] has run.
pub fn path() -> Option<&'static Path> {
    PATH.get().map(|p| p.as_path())
}

/// Record one event. `event` is a short stable token — `startup`, `cat`, `audio`, `updater`,
/// `webview`, `panic` — and `detail` is the human half.
///
/// **Never blocks.** If the queue is full the line is counted and dropped (see the module
/// header, rule 2).
pub fn log(level: Level, event: &str, detail: &str) {
    let Some(tx) = TX.get() else {
        return; // inert until init()
    };
    let text = format!("{event}: {detail}");
    if tx.try_send(Msg::Line { level, text }).is_err() {
        DROPPED.fetch_add(1, Ordering::Relaxed);
    }
}

/// Whether the DEBUG tier is being written. Off unless the operator turns it on.
static DEBUG_ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Turn the DEBUG tier on or off. Called from the settings load and every save, so the operator
/// can start a diagnostic session without restarting.
pub fn set_debug(on: bool) {
    DEBUG_ON.store(on, Ordering::Relaxed);
}

/// Is the DEBUG tier on? (For the startup header, which must say so — a log read months later
/// should never leave a reader wondering whether the quiet was real or just the level.)
pub fn debug_enabled() -> bool {
    DEBUG_ON.load(Ordering::Relaxed)
}

/// High-rate diagnostic detail. **Costs one atomic load when off**, which is what makes it
/// safe to call from the radio loop and the decode path.
///
/// ⚠️ THE ARGUMENT IS EVALUATED BY THE CALLER. `debug("x", &format!(…))` formats even when the
/// tier is off. On any path that runs per tick or per decode, guard with [`debug_enabled`]
/// first — the check is the cheap part, the `format!` is not.
pub fn debug(event: &str, detail: &str) {
    if DEBUG_ON.load(Ordering::Relaxed) {
        log(Level::Debug, event, detail);
    }
}

/// A startup milestone / ordinary event.
pub fn info(event: &str, detail: &str) {
    log(Level::Info, event, detail);
}

/// Log at most once per `every` for a given `key`, counting what was suppressed.
///
/// ⚠️ THE MECHANISM THAT MAKES FIDELITY AFFORDABLE. The size bound is not the problem — a log
/// that fills with routine traffic pushes the interesting lines into the previous generation
/// and then off the end. A CAT timeout every 500 ms is 7,200 lines an hour and would bury a
/// startup failure inside a day. This is how a repeating condition stays ONE line plus a count.
///
/// The key names the CONDITION, not the occurrence (`"cat-timeout"`, not the message), and the
/// count of suppressed repeats rides on the next line that does emit — so the reader sees both
/// that it is still happening and how often, without the file paying for it.
///
/// Not a substitute for logging a state CHANGE: a condition that starts and stops should say
/// so. This is for one that simply persists.
/// The throttle's accounting, split from its I/O so it can be TESTED.
///
/// `None` ⇒ suppress (inside the window; the repeat has been counted). `Some(n)` ⇒ emit, where
/// `n` is how many were suppressed since the last emitted line. Kept pure and `now`-injected
/// because the alternative — asserting on a log file from a module that is inert in tests — is
/// a test that cannot fail for the right reason.
fn throttle_decision(
    seen: &mut HashMap<String, (Instant, u64)>,
    key: &str,
    now: Instant,
    every: Duration,
) -> Option<u64> {
    match seen.get_mut(key) {
        Some((last, count)) if now.duration_since(*last) < every => {
            *count += 1;
            None
        }
        Some((last, count)) => {
            let n = std::mem::replace(count, 0);
            *last = now;
            Some(n)
        }
        None => {
            seen.insert(key.to_string(), (now, 0));
            Some(0)
        }
    }
}

/// [`throttle_decision`] applied to the log, keyed by `key`. Answers whether the line was let
/// through (`false`: counted inside the window). A key may name one instance of a condition
/// (`rtty-fsk-lines COM3`), so that a second port's fault is not muted by the first's.
pub fn throttled(level: Level, event: &str, key: &str, every: Duration, detail: &str) -> bool {
    static SEEN: OnceLock<Mutex<HashMap<String, (Instant, u64)>>> = OnceLock::new();
    let seen = SEEN.get_or_init(|| Mutex::new(HashMap::new()));
    let Ok(mut map) = seen.lock() else {
        log(level, event, detail); // a poisoned lock must not cost the line
        return true;
    };
    let Some(suppressed) = throttle_decision(&mut map, key, Instant::now(), every) else {
        return false; // still inside the window — counted, not written
    };
    drop(map); // never hold the map across a write
    if suppressed == 0 {
        log(level, event, detail);
    } else {
        log(
            level,
            event,
            &format!("{detail} ({suppressed} more since the last of these)"),
        );
    }
    true
}

/// Something degraded but survivable — a device that would not open, a fetch that failed.
pub fn warn(event: &str, detail: &str) {
    log(Level::Warn, event, detail);
}

/// A failure the operator will feel. Flushed to disk immediately, because the next thing
/// that happens may be the process dying.
pub fn error(event: &str, detail: &str) {
    log(Level::Error, event, detail);
}

/// Push everything queued to disk and wait for it. Call at quit; a dropped/inert log returns
/// at once. Bounded by a timeout so a wedged writer can never hold up an exit.
pub fn flush() {
    let Some(tx) = TX.get() else {
        return;
    };
    let (ack_tx, ack_rx) = sync_channel::<()>(1);
    if tx.try_send(Msg::Flush(ack_tx)).is_ok() {
        let _ = ack_rx.recv_timeout(std::time::Duration::from_secs(2));
    }
}

/// The writer thread. Owns the file; nothing else in the process may touch it.
fn pump(mut sink: Sink, rx: Receiver<Msg>) {
    loop {
        match rx.recv_timeout(FLUSH_EVERY) {
            Ok(Msg::Line { level, text }) => {
                sink.note_drops(DROPPED.swap(0, Ordering::Relaxed));
                sink.write(level, &text);
                if level == Level::Error {
                    sink.flush();
                }
            }
            Ok(Msg::Flush(ack)) => {
                sink.note_drops(DROPPED.swap(0, Ordering::Relaxed));
                sink.flush();
                let _ = ack.try_send(());
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => sink.flush(),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                sink.flush();
                return;
            }
        }
    }
}

/// The file, its byte counter, and the rotation rule. **The only thing in the process that
/// writes to the log** — which is what makes [`redact`] unconditional rather than a
/// convention call sites have to remember.
struct Sink {
    file: Option<std::io::BufWriter<std::fs::File>>,
    path: PathBuf,
    /// The single previous generation. Rotation renames `path` over this.
    prev: PathBuf,
    /// Bytes in the ACTIVE file. Seeded from its length at open — one `stat`, never a read.
    written: u64,
    cap: u64,
    /// This computer's account, resolved once at open: see [`mask_account`].
    account: Account,
}

impl Sink {
    fn open(path: &Path, cap: u64) -> Option<Self> {
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .ok()?;
        // The length is a `metadata` call, not a read of the file: reopening a 4 MB log must
        // not cost 4 MB of IO on the startup path.
        let written = file.metadata().map(|m| m.len()).unwrap_or(0);
        Some(Sink {
            file: Some(std::io::BufWriter::new(file)),
            path: path.to_path_buf(),
            prev: previous_generation(path),
            written,
            cap,
            account: Account::from_env(|name| std::env::var(name).ok()),
        })
    }

    /// Write one line. Timestamped, redacted, one record ([`one_record`]), and rotated if it
    /// took the file over the cap.
    fn write(&mut self, level: Level, text: &str) {
        let (y, mo, d, h, mi, s) = crate::datetime_utc(now_unix());
        let line = format!(
            "{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}Z  {}  {}\n",
            level.tag(),
            one_record(&mask_account(
                &redact(&trim_build_paths(text)),
                &self.account
            ))
        );
        let Some(f) = self.file.as_mut() else {
            return;
        };
        if f.write_all(line.as_bytes()).is_err() {
            return;
        }
        self.written += line.len() as u64;
        if self.written >= self.cap {
            self.rotate();
        }
    }

    /// Say, in the file, that lines were lost — so a gap reads as a gap.
    fn note_drops(&mut self, n: u64) {
        if n > 0 {
            self.write(
                Level::Warn,
                &format!("diag: {n} line(s) dropped — the writer could not keep up"),
            );
        }
    }

    /// **O(1) rotation.** Flush, close, rename the active file over the previous generation,
    /// open a fresh empty one. No read of either file, no trim, no compaction — the cost does
    /// not scale with how big the log got, which is the entire reason it is a rename.
    fn rotate(&mut self) {
        if let Some(mut f) = self.file.take() {
            let _ = f.flush();
        } // handle dropped here — Windows will not rename an open file
          // Windows `rename` fails when the destination exists; POSIX replaces it. Removing
          // first makes both platforms do the same thing.
        let _ = std::fs::remove_file(&self.prev);
        if std::fs::rename(&self.path, &self.prev).is_err() {
            // Could not rotate (a virus scanner holding the file, say). Reopen and keep
            // going: an oversized log is far better than a silent one.
            self.file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&self.path)
                .ok()
                .map(std::io::BufWriter::new);
            return;
        }
        self.file = std::fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&self.path)
            .ok()
            .map(std::io::BufWriter::new);
        self.written = 0;
    }

    fn flush(&mut self) {
        if let Some(f) = self.file.as_mut() {
            let _ = f.flush();
        }
    }
}

/// `nexus-diag.log` → `nexus-diag.1.log`. The generation number goes BEFORE the extension so
/// the file still opens in a text editor by double-click.
fn previous_generation(path: &Path) -> PathBuf {
    match (path.file_stem(), path.extension()) {
        (Some(stem), Some(ext)) => path.with_file_name(format!(
            "{}.1.{}",
            stem.to_string_lossy(),
            ext.to_string_lossy()
        )),
        _ => {
            let mut p = path.as_os_str().to_os_string();
            p.push(".1");
            PathBuf::from(p)
        }
    }
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ── Redaction ────────────────────────────────────────────────────────────────────────────

/// Secret words: an identifier that ends in one, or holds one as a word of its own, means
/// "what follows is a credential" (see [`is_sensitive`]). So `clublog_api_key=`,
/// `cloudlogKey:`, `?key=` and `password_backup=` are all caught while `cw_key_port=COM3`
/// (ends in `port`, and `key` counts only at the end) is not.
const SENSITIVE_SUFFIXES: [&str; 13] = [
    "password",
    "passwd",
    "pwd",
    "pass",
    "token",
    "secret",
    "apikey",
    "key",
    "credential",
    "credentials",
    "auth",
    "authorization",
    "cookie",
];

/// Mask credential-shaped text in one line.
///
/// # What "structurally hard" means here, honestly
///
/// It is not a type-level proof — nothing stops a caller passing a password as free text.
/// What it is instead: there is exactly **one** function in the process that can write to
/// this file ([`Sink::write`]), it calls this unconditionally on every line, and the file
/// handle is private to the writer thread — so a call site cannot opt out, forget, or take a
/// shortcut around it. Combined with the rule that the settings struct is never handed to
/// this module, a leak needs someone to deliberately format a secret into a shape this does
/// not recognise, rather than merely to be careless.
///
/// Three shapes are masked: `<sensitive-identifier><=|:> value`, `Bearer`/`Basic <value>`,
/// and a URL's `//user:password@host` userinfo.
///
/// It is deliberately over-eager. Masking a harmless value (`lowpass=3000`) costs one
/// diagnostic detail; leaking a credential costs the operator their account.
/// Cut the BUILD MACHINE's absolute paths down to repo-relative ones.
///
/// ⚠️ THIS IS A LEAK FIX, not tidiness. `#[track_caller]` and `panic::Location` both render the
/// path as it was handed to the compiler, which for a locally built binary is an absolute path
/// under the developer's home directory — and this file is the one an operator is asked to
/// EMAIL to a stranger or attach to a public issue. A panic line reading
/// `/home/<someone>/work/.../engine.rs:8864` publishes a username with it, from a file whose
/// whole design goal (see the module header's redaction rule) is that it can be handed over
/// without being read first. Found in a real operator log, 2026-08-19.
///
/// Everything up to and including the last `crates/`, `src-tauri/`, `libtempo/` or `ui/`
/// segment is dropped, leaving `crates/tempo-app/src/engine.rs:8864` — which is what a reader
/// actually wants anyway, and what a CI build (whose paths are already relative) prints.
/// Anything unrecognised is left alone: a path shape we do not know is not one to guess at.
fn trim_build_paths(text: &str) -> String {
    const ROOTS: [&str; 4] = ["/crates/", "/src-tauri/", "/libtempo/", "/ui/"];
    let mut out = text.to_string();
    for root in ROOTS {
        // Repeatedly, because one line can carry two paths (a panic renders location + payload).
        while let Some(i) = out.find(root) {
            // Walk back to the start of this path token so the whole absolute prefix goes, not
            // just the part before `/crates/`. The token starts AFTER the whole delimiter, which
            // can be more than one byte (a no-break space) — never at a fixed `+ 1`.
            let start = out[..i]
                .char_indices()
                .rev()
                .find(|&(_, c)| c.is_whitespace() || c == '(' || c == '\'' || c == '"')
                .map(|(p, c)| p + c.len_utf8())
                .unwrap_or(0);
            out.replace_range(start..=i, "");
        }
    }
    out
}

// ── The operator's own folders and account name ──────────────────────────────────────────

/// What the operator's own home folder is written as. The rest of the path stays, so
/// `C:\Users\jsmith\AppData\Roaming\tempo\settings.json` reads
/// `<home>\AppData\Roaming\tempo\settings.json`.
const HOME_MASK: &str = "<home>";

/// What an account name is written as: the name inside any other profile path, and the
/// operator's own account name wherever it stands as a word of its own.
const USER_MASK: &str = "<user>";

/// Folders under `Users\` (or macOS `/Users/`) that belong to no person. Left readable,
/// because `C:\Users\Public\Documents` says something a masked one would not. Compared folded.
const SHARED_PROFILES: [&str; 5] = ["public", "default", "default user", "all users", "shared"];

/// Account names that are no one's name, so they are not masked as a bare word: masking
/// `admin` or `radio` everywhere would shred the log and hide nothing. Inside a profile path
/// they are masked like any other name. Compared folded.
const GENERIC_ACCOUNTS: [&str; 15] = [
    "admin",
    "administrator",
    "user",
    "users",
    "owner",
    "guest",
    "root",
    "home",
    "default",
    "public",
    "shared",
    "radio",
    "ham",
    "operator",
    "station",
];

/// This computer's account: its home folders and account names, resolved ONCE when the file
/// is opened, never per line.
struct Account {
    /// Each home folder, folded ([`fold`]), its drive letter dropped (so it matches on any
    /// drive) and its trailing separators trimmed.
    homes: Vec<Vec<char>>,
    /// Each account name, folded, then each space-separated part of one: at least three
    /// characters and not in [`GENERIC_ACCOUNTS`].
    names: Vec<Vec<char>>,
}

impl Account {
    /// `var` reads one environment variable. Windows gives `USERPROFILE`, `HOMEDRIVE` +
    /// `HOMEPATH` and `USERNAME`; macOS and Linux give `HOME`, `USER` and `LOGNAME`. Every one
    /// that is set counts, and the last folder of each home is a name too (a Windows profile
    /// folder can differ from the account name, `jsmith.CORP` for `jsmith`).
    fn from_env(var: impl Fn(&str) -> Option<String>) -> Self {
        let mut raw_homes: Vec<String> = ["USERPROFILE", "HOME"]
            .iter()
            .filter_map(|v| var(v))
            .collect();
        if let (Some(drive), Some(path)) = (var("HOMEDRIVE"), var("HOMEPATH")) {
            raw_homes.push(drive + &path);
        }
        let mut homes: Vec<Vec<char>> = Vec::new();
        let mut raw_names: Vec<String> = ["USERNAME", "USER", "LOGNAME"]
            .iter()
            .filter_map(|v| var(v))
            .collect();
        for home in &raw_homes {
            let mut h: Vec<char> = home.chars().map(fold).collect();
            if h.len() >= 2 && h[0].is_ascii_alphabetic() && h[1] == ':' {
                h.drain(..2);
            }
            while h.last() == Some(&'\\') {
                h.pop();
            }
            // A home of `/` or `C:\` is not a folder worth masking: it would mask every path.
            if h.iter().filter(|c| **c != '\\').count() >= 2 && !homes.contains(&h) {
                if let Some(last) = h.rsplit(|c| *c == '\\').next() {
                    raw_names.push(last.iter().collect());
                }
                homes.push(h);
            }
        }
        // Each part of a name with a space in it is a name too (`John Smith` → `john`, `smith`):
        // the credential rule ends a value at a space, so it can leave the second part of a
        // profile folder standing outside any path. Whole names first, so a whole name is
        // matched as one mask before its parts are.
        let parts: Vec<String> = raw_names
            .iter()
            .flat_map(|name| name.split_whitespace().map(str::to_string))
            .collect();
        raw_names.extend(parts);
        let mut names: Vec<Vec<char>> = Vec::new();
        for name in raw_names {
            let n: Vec<char> = name.trim().chars().map(fold).collect();
            let s: String = n.iter().collect();
            if n.len() >= 3 && !GENERIC_ACCOUNTS.contains(&s.as_str()) && !names.contains(&n) {
                names.push(n);
            }
        }
        Account { homes, names }
    }
}

/// One character as the matcher compares it: lower case, and `/` read as `\`, so one
/// pattern finds a folder in either slash style and any case. One character in, one out,
/// so positions in the folded line are positions in the line.
fn fold(c: char) -> char {
    if c == '/' {
        return '\\';
    }
    let mut lower = c.to_lowercase();
    match (lower.next(), lower.next()) {
        (Some(l), None) => l,
        _ => c,
    }
}

/// Mask the operator's home folder, any other account's profile folder, and the operator's
/// account name, before the line reaches the file.
///
/// ⚠️ THIS IS A LEAK FIX, the same as [`trim_build_paths`] but for the operator's own machine:
/// on Windows and macOS a folder path carries the computer account name, which is very often
/// the operator's real name (`settings loaded from C:\Users\<name>\...`), and this is the file
/// an operator is told is safe to attach to a public report. It is done here, in the one
/// function every line passes through, so no call site has to remember.
///
/// ⚠️ IT RUNS AFTER [`redact`], never before. Masking first rewrites part of an identifier
/// that holds the account name: for an account named `token`, `lotw-token=` became
/// `lotw-<user>=`, the credential rule then no longer saw a credential's name, and the value
/// went to the file in the clear.
///
/// In this order, at each position:
/// 1. **The home folder** (as [`Account`] resolved it), in either slash style, any case, on
///    any drive letter → `<home>`.
/// 2. **Any profile path**: `X:\Users\<name>` (either slash, any case, any drive),
///    `/Users/<name>` and `/home/<name>` → the name becomes `<user>`, whoever's it is (a path
///    from another account, a pasted one). [`SHARED_PROFILES`] are left alone. The `/Users/`
///    and `/home/` shapes count only where a path starts, so a web address's
///    `https://host/home/...` is not a profile path.
/// 3. **The account name as a word of its own** → `<user>`, when it is three characters or
///    more and not a generic account name ([`GENERIC_ACCOUNTS`]).
///
/// Not masked: the 8.3 short form of a home folder outside `Users` (`C:\Users\JOHNSM~1` is a
/// profile path and is masked by rule 2), because asking Windows for it would need a system
/// API this crate does not link. The computer's own name is not masked because no line
/// writes it.
fn mask_account(text: &str, account: &Account) -> String {
    let c: Vec<char> = text.chars().collect();
    let f: Vec<char> = c.iter().map(|&ch| fold(ch)).collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < c.len() {
        let starts_token = i == 0 || !is_path_char(c[i - 1]);
        let drive = starts_token
            && i + 2 < c.len()
            && c[i].is_ascii_alphabetic()
            && c[i + 1] == ':'
            && f[i + 2] == '\\';
        // 1. The home folder, its drive letter (if any) included.
        let at = if drive { i + 2 } else { i };
        if starts_token {
            if let Some(end) = account.homes.iter().find_map(|h| folder_at(&f, at, h)) {
                out.push_str(HOME_MASK);
                i = end;
                continue;
            }
        }
        // 2. Any profile path: the name after `X:\Users\`, `/Users/` or `/home/`.
        let name_from = if drive {
            prefix_at(&f, i + 2, "\\users\\")
        } else if starts_token {
            prefix_at(&c, i, "/Users/").or_else(|| prefix_at(&c, i, "/home/"))
        } else {
            None
        };
        if let Some(from) = name_from {
            let to = profile_name_end(&c, from, drive);
            let name: String = f[from..to].iter().collect();
            if to > from && !SHARED_PROFILES.contains(&name.as_str()) {
                out.extend(&c[i..from]);
                out.push_str(USER_MASK);
                i = to;
                continue;
            }
        }
        // 3. The account name as a word.
        if i == 0 || !is_word_char(c[i - 1]) {
            let end = account.names.iter().find_map(|n| {
                let end = i + n.len();
                (end <= c.len() && f[i..end] == n[..] && (end == c.len() || !is_word_char(c[end])))
                    .then_some(end)
            });
            if let Some(end) = end {
                out.push_str(USER_MASK);
                i = end;
                continue;
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

/// Where the folded folder `folder` ends, if it starts at `at` in the folded line `f` and is
/// not just the start of a longer folder name (`/home/jsmith` is not in `/home/jsmithers`).
fn folder_at(f: &[char], at: usize, folder: &[char]) -> Option<usize> {
    let end = at + folder.len();
    (end <= f.len()
        && f[at..end] == *folder
        && (end == f.len() || !(f[end].is_alphanumeric() || f[end] == '_' || f[end] == '-')))
        .then_some(end)
}

/// Where `prefix` ends, if `line` holds it at `at`.
fn prefix_at(line: &[char], at: usize, prefix: &str) -> Option<usize> {
    let mut j = at;
    for p in prefix.chars() {
        if line.get(j) != Some(&p) {
            return None;
        }
        j += 1;
    }
    Some(j)
}

/// Where a profile folder's name starting at `from` ends: at the next path separator, or at
/// a character no account name can hold. A Windows name can hold a space (`C:\Users\John
/// Smith\`), so on Windows a space is part of the name when a separator closes it, and ends
/// it otherwise; a macOS or Linux name ends at a space.
fn profile_name_end(c: &[char], from: usize, spaces: bool) -> usize {
    let mut j = from;
    while j < c.len()
        && !matches!(
            c[j],
            '"' | '\''
                | '<'
                | '>'
                | '|'
                | ','
                | ';'
                | ':'
                | '('
                | ')'
                | '['
                | ']'
                | '='
                | '*'
                | '?'
                | '\\'
                | '/'
        )
        && !c[j].is_control()
    {
        j += 1;
    }
    let closed_by_separator = j < c.len() && matches!(c[j], '\\' | '/');
    if !(spaces && closed_by_separator) {
        if let Some(space) = c[from..j].iter().position(|ch| ch.is_whitespace()) {
            return from + space;
        }
    }
    j
}

/// A character that continues a path or a web address's host, so a `/home/` right after it
/// is the middle of something else (`https://host/home/`), not the start of a profile path.
fn is_path_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '.' | '-' | '_' | '%' | '~')
}

/// A character that continues a word, so a name right next to it is part of a longer word.
fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

/// The indent a record's own continuation lines start with: never a timestamp's first digit.
const CONTINUATION: &str = "\n    ";

/// ⭐ **One record's text as the file may hold it**: every line break inside it (a line feed, a
/// carriage return, CR LF, a next-line, a line or paragraph separator) opens an INDENTED
/// continuation line, and any other control character but a tab is written as its escape.
///
/// A record's first line, and only that, starts with its timestamp, so nothing a detail holds
/// can start a line that reads as a record of its own. Details carry text from off the station
/// (a name a LAN peer chose, a message off the air), and this is the one function every line
/// passes through, so no call site has to remember. A detail's own second line (a panic's
/// message, say) stays readable, one indent in.
fn one_record(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                out.push_str(CONTINUATION);
            }
            '\n' | '\u{85}' | '\u{2028}' | '\u{2029}' => out.push_str(CONTINUATION),
            '\t' => out.push(c),
            c if c.is_control() => out.extend(c.escape_unicode()),
            c => out.push(c),
        }
    }
    out
}

fn redact(line: &str) -> String {
    let c: Vec<char> = line.chars().collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < c.len() {
        // `//user:password@host` — the classic URL userinfo leak.
        if c[i] == '/' && i + 1 < c.len() && c[i + 1] == '/' {
            if let Some(at) = userinfo_end(&c, i + 2) {
                out.push_str("//");
                let mut j = i + 2;
                while j < at && c[j] != ':' {
                    out.push(c[j]);
                    j += 1;
                }
                if j < at {
                    out.push(':');
                    out.push_str(REDACTED);
                }
                i = at; // the '@' itself is copied by the normal path
                continue;
            }
        }
        if !is_ident_start(c[i]) {
            out.push(c[i]);
            i += 1;
            continue;
        }
        let start = i;
        while i < c.len() && is_ident(c[i]) {
            i += 1;
        }
        let word: String = c[start..i].iter().collect();
        out.push_str(&word);
        let lower = word.to_ascii_lowercase();

        // `Bearer <token>` / `Basic <base64>` — separated by space, not by `=`.
        if lower == "bearer" || lower == "basic" {
            let mut j = i;
            while j < c.len() && c[j] == ' ' {
                j += 1;
            }
            if j > i && j < c.len() && !c[j].is_whitespace() {
                out.extend(c[i..j].iter());
                while j < c.len() && !c[j].is_whitespace() {
                    j += 1;
                }
                out.push_str(REDACTED);
                i = j;
                continue;
            }
        }

        if !is_sensitive(&word) {
            continue;
        }
        // …optional spaces, a `=` or `:`, optional spaces, then the value.
        let mut j = i;
        while j < c.len() && c[j] == ' ' {
            j += 1;
        }
        if j >= c.len() || (c[j] != '=' && c[j] != ':') {
            continue;
        }
        j += 1;
        while j < c.len() && c[j] == ' ' {
            j += 1;
        }
        out.extend(c[i..j].iter());
        i = j;
        if i >= c.len() {
            continue;
        }
        if c[i] == '"' || c[i] == '\'' {
            let quote = c[i];
            i += 1;
            while i < c.len() && c[i] != quote {
                i += 1;
            }
            if i < c.len() {
                i += 1;
            }
            out.push(quote);
            out.push_str(REDACTED);
            out.push(quote);
        } else {
            let vstart = i;
            let value_end = |mut i: usize| {
                while i < c.len() && !matches!(c[i], ' ' | '\t' | ',' | '&' | ';' | ')') {
                    i += 1;
                }
                i
            };
            i = value_end(i);
            // A folder path can hold a space (`C:\Users\Dave Jones\x`). While the value is a
            // path and the text after ONE space holds a separator too, that text is still the
            // path, so the value runs on over it: otherwise `Jones\x` is left outside, and
            // nothing knows it is a name. Anything else after a value (`next=1`) stays.
            let is_path =
                |from: usize, to: usize| c[from..to].iter().any(|&ch| ch == '\\' || ch == '/');
            while i + 1 < c.len() && c[i] == ' ' && is_path(vstart, i) {
                let next = value_end(i + 1);
                if !is_path(i + 1, next) {
                    break;
                }
                i = next;
            }
            let val: String = c[vstart..i].iter().collect();
            let vl = val.to_ascii_lowercase();
            if vl == "bearer" || vl == "basic" {
                // `Authorization: Bearer <token>` — the identifier IS sensitive, but the value
                // run is only the auth SCHEME. Masking it would hide the harmless half and
                // leave the token in the clear (it did, first time round). Keep the scheme,
                // mask what follows it.
                out.push_str(&val);
                let mut j = i;
                while j < c.len() && c[j] == ' ' {
                    j += 1;
                }
                out.extend(c[i..j].iter());
                i = j;
                while i < c.len() && !c[i].is_whitespace() {
                    i += 1;
                }
                if i > j {
                    out.push_str(REDACTED);
                }
            } else {
                out.push_str(REDACTED);
            }
        }
    }
    out
}

/// The index of the `@` that closes a URL userinfo starting at `from`, if there is one before
/// the authority ends. Bounded: anything with a `/`, whitespace or a quote in it first is not
/// userinfo, it is an ordinary path.
fn userinfo_end(c: &[char], from: usize) -> Option<usize> {
    let mut j = from;
    while j < c.len() {
        match c[j] {
            '@' => return Some(j),
            '/' | ' ' | '\t' | '"' | '\'' => return None,
            _ => j += 1,
        }
    }
    None
}

fn is_ident_start(ch: char) -> bool {
    ch.is_ascii_alphabetic() || ch == '_'
}

/// A character that continues an identifier. `.` does, so `password.backup` is one name.
fn is_ident(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.')
}

/// Whether an identifier names a credential. Two ways, either one enough:
///
/// 1. **Its ENDING**, normalised (`api_key`, `api-key` and `apiKey` are one name), so any
///    product prefix is covered: `lotwpassword`, `clublog_api_key`.
/// 2. **A secret word anywhere among its words**, which are split on `_`, `-`, `.` and a
///    camelCase hump: `password_backup`, `token_lotw`, `password-alex`, `passwordHint`, and
///    `apiKeyId` (where `api` + `key` spell `apikey`). A word must be whole, so `passband` and
///    `keyer` are not caught this way.
///
/// `key` is the one word rule 2 does not use. In this program a key is first of all the CW
/// key, and `cw_key_port`, `cw_key_line` and `key_source` hold a port, a line and a keying
/// source that a reader chasing a keying fault needs. A credential key is still caught where
/// it is named one (`api_key`, `apiKeyId`, `lotw_key`).
///
/// It takes the identifier as written, because the camelCase humps are in its case: in
/// `passwordhint`, all one case, nothing marks where a word ends, so only rule 1 can apply.
fn is_sensitive(ident: &str) -> bool {
    // Both rules need a secret word inside the name with its separators taken out, so a name
    // without one (nearly every word of a line) is answered here, before it is split.
    let flat: String = ident
        .chars()
        .filter(|c| !matches!(c, '_' | '-' | '.'))
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if !SENSITIVE_SUFFIXES.iter().any(|s| flat.contains(s)) {
        return false;
    }
    if SENSITIVE_SUFFIXES.iter().any(|s| flat.ends_with(s)) {
        return true;
    }
    let words = ident_words(ident);
    (0..words.len()).any(|from| {
        let mut run = String::new();
        words[from..].iter().any(|w| {
            run.push_str(w);
            run != "key" && SENSITIVE_SUFFIXES.contains(&run.as_str())
        })
    })
}

/// An identifier's words, lower case: split on `_`, `-` and `.`, and before a capital that
/// follows a small letter or a digit (`apiKey`) or that starts a word after a run of capitals
/// (`APIKey` → `api`, `key`).
fn ident_words(ident: &str) -> Vec<String> {
    let c: Vec<char> = ident.chars().collect();
    let mut words = Vec::new();
    let mut word = String::new();
    for (i, &ch) in c.iter().enumerate() {
        if matches!(ch, '_' | '-' | '.') {
            if !word.is_empty() {
                words.push(std::mem::take(&mut word));
            }
            continue;
        }
        if !word.is_empty() && ch.is_ascii_uppercase() {
            let prev = c[i - 1];
            let next_small = c.get(i + 1).is_some_and(|n| n.is_ascii_lowercase());
            if prev.is_ascii_lowercase()
                || prev.is_ascii_digit()
                || (prev.is_ascii_uppercase() && next_small)
            {
                words.push(std::mem::take(&mut word));
            }
        }
        word.push(ch.to_ascii_lowercase());
    }
    if !word.is_empty() {
        words.push(word);
    }
    words
}

/// Mask credential-shaped text in `line` by exactly the rule this log applies ([`redact`]),
/// for another writer of text that may leave the machine, so it reuses the rule instead of
/// copying it. Credentials only: it does not mask folder paths or the account name.
pub fn redact_credentials(line: &str) -> String {
    redact(line)
}

/// Whether `ident` names a credential (`password`, `clublog_api_key`, `apiKey`,
/// `password_backup`…), by exactly this log's rule ([`is_sensitive`]). Any case; pass the name
/// as written, because a camelCase hump is a word break (`passwordHint`).
pub fn is_sensitive_name(ident: &str) -> bool {
    is_sensitive(ident)
}

#[cfg(test)]
mod tests {

    /// The throttle is what the whole fidelity plan rests on, so its accounting is pinned in
    /// both directions: it must SUPPRESS inside the window, and it must EMIT again afterwards
    /// carrying the count of what it swallowed. A throttle that drops the tail silently is
    /// worse than none, because the reader concludes the condition stopped.
    #[test]
    fn throttle_suppresses_inside_the_window_then_reports_what_it_swallowed() {
        let mut seen = HashMap::new();
        let t0 = Instant::now();
        let every = Duration::from_secs(10);

        // First sighting always emits, having swallowed nothing.
        assert_eq!(throttle_decision(&mut seen, "k", t0, every), Some(0));
        // Three repeats inside the window are counted, not written.
        for i in 1..=3 {
            assert_eq!(
                throttle_decision(&mut seen, "k", t0 + Duration::from_secs(i), every),
                None,
                "repeat {i} must be suppressed"
            );
        }
        // Past the window it emits again AND reports the three.
        assert_eq!(
            throttle_decision(&mut seen, "k", t0 + Duration::from_secs(11), every),
            Some(3),
            "the suppressed count rides the next emitted line"
        );
        // …and the counter resets, so the count is per-gap and never cumulative.
        assert_eq!(
            throttle_decision(&mut seen, "k", t0 + Duration::from_secs(22), every),
            Some(0)
        );
        // Keys are independent: one noisy condition cannot mute another.
        assert_eq!(
            throttle_decision(&mut seen, "other", t0 + Duration::from_secs(22), every),
            Some(0)
        );
    }

    /// A LOG WE ASK STRANGERS TO READ MUST NOT CARRY THE BUILD MACHINE'S PATHS.
    ///
    /// `#[track_caller]` and `panic::Location` print the path the compiler was given. On a
    /// locally built binary that is absolute and sits under someone's home directory, so a
    /// single panic publishes a username into the file whose entire purpose is to be handed
    /// over unread. Seen in a real operator log, 2026-08-19.
    #[test]
    fn build_paths_are_cut_to_repo_relative() {
        let leaky = "at /home/someone/work/proj/crates/tempo-app/src/engine.rs:8864: panicked";
        let cut = trim_build_paths(leaky);
        assert_eq!(cut, "at crates/tempo-app/src/engine.rs:8864: panicked");
        assert!(
            !cut.contains("/home/"),
            "control: the home directory is gone"
        );

        // Two paths on one line — a panic renders location AND payload.
        let two = "at /a/b/crates/x/src/f.rs:1: panicked at /a/b/crates/x/src/f.rs:1:9: boom";
        assert!(!trim_build_paths(two).contains("/a/b/"));

        // Every root the tree builds from.
        for root in [
            "/src-tauri/src/lib.rs:17",
            "/libtempo/x.f90:3",
            "/ui/src/main.tsx:9",
        ] {
            let s = format!("x /home/u/work/proj{root}");
            assert!(
                !trim_build_paths(&s).contains("/home/u"),
                "{root} still leaked"
            );
        }

        // A path shape we do not recognise is LEFT ALONE rather than mangled — an operator's
        // own settings path is diagnostic and is not ours to guess at.
        let keep = r"settings loaded from C:\Users\op\AppData\Roaming\tempo\settings.json";
        assert_eq!(trim_build_paths(keep), keep);
    }

    /// Every line written goes through this, the panic hook's included, so it must never be
    /// what panics. A path's start is found by walking back to the whitespace before it, and
    /// that whitespace can be more than one byte (a no-break space, an ideographic space).
    /// Starting one BYTE past it split the character, and `replace_range` panicked.
    #[test]
    fn a_multi_byte_space_before_a_build_path_is_kept_whole() {
        for sep in ["\u{a0}", "\u{3000}", "\u{2003}"] {
            let line = format!("fetch failed:{sep}/home/u/work/proj/crates/x/src/f.rs:1");
            assert_eq!(
                trim_build_paths(&line),
                format!("fetch failed:{sep}crates/x/src/f.rs:1"),
                "{sep:?}"
            );
        }
    }
    use super::*;

    /// A unique scratch directory (OS temp dir — nothing here touches the checkout).
    fn scratch() -> PathBuf {
        use std::sync::atomic::AtomicU32;
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("nexus_diag_{}_{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read(p: &Path) -> String {
        std::fs::read_to_string(p).unwrap_or_default()
    }

    /// ★ THE FILE IS DESIGNED TO BE EMAILED TO A STRANGER. Every shape a credential reaches a
    /// log line in must come out masked — and it must be masked by the WRITE PATH, not by a
    /// helper a call site could forget, which is why this drives `Sink::write` rather than
    /// `redact` directly.
    #[test]
    fn no_credential_shape_survives_the_write_path() {
        let dir = scratch();
        let path = dir.join("nexus-diag.log");
        let mut sink = Sink::open(&path, SIZE_CAP).unwrap();
        let secrets = [
            ("lotw upload: password=hunter2 user=W1AW", "hunter2"),
            ("eqsl: eqslPassword: s3cr3t-value", "s3cr3t-value"),
            ("clublog: clublog_api_key=abcd1234efgh", "abcd1234efgh"),
            ("cloudlog: cloudlogKey = XYZTOKEN99", "XYZTOKEN99"),
            ("qrz: session_token=\"tok-abc-999\"", "tok-abc-999"),
            (
                "http: Authorization: Bearer eyJhbGciOiJIUzI1",
                "eyJhbGciOiJIUzI1",
            ),
            (
                "cluster: telnet://w1aw:clusterpw@dxc.example.net:7300",
                "clusterpw",
            ),
            (
                "fetch https://api.example.com/v1?key=SEKRIT99&call=W1AW",
                "SEKRIT99",
            ),
        ];
        for (line, _) in secrets {
            sink.write(Level::Info, line);
        }
        sink.flush();
        let body = read(&path);
        for (line, secret) in secrets {
            assert!(
                !body.contains(secret),
                "{secret:?} leaked into the diagnostic log from {line:?}\n--- file ---\n{body}"
            );
        }
        assert!(
            body.contains(REDACTED),
            "…and it says so, rather than dropping the line"
        );
        // Positive control — the redactor must not be a shredder. An ordinary CAT failure,
        // which is the whole reason this file exists, has to survive intact.
        sink.write(
            Level::Error,
            "cat: open /dev/ttyUSB0 failed: permission denied",
        );
        sink.flush();
        let body = read(&path);
        assert!(
            body.contains("cat: open /dev/ttyUSB0 failed: permission denied"),
            "ordinary diagnostics pass through untouched:\n{body}"
        );
        // …and the non-secret half of a credential line is still readable.
        assert!(
            body.contains("user=W1AW"),
            "only the value is masked, not the line"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ★ ROTATION IS A RENAME. Proven by content: the previous generation must be byte-for-byte
    /// what the active file held before it rotated. A trim-and-rewrite — the "big disk write
    /// while the app is starting" this design exists to avoid — could not produce that. And
    /// there are never more than two generations.
    #[test]
    fn rotation_renames_the_whole_file_and_keeps_exactly_two_generations() {
        let dir = scratch();
        let path = dir.join("nexus-diag.log");
        let prev = dir.join("nexus-diag.1.log");
        let mut sink = Sink::open(&path, 400).unwrap();

        for i in 0..4 {
            sink.write(
                Level::Info,
                &format!("startup: milestone {i} of the first generation"),
            );
        }
        sink.flush();
        let before = read(&path);
        assert!(!before.is_empty() && !prev.exists(), "not rotated yet");

        // Push it over the cap.
        for i in 0..4 {
            sink.write(
                Level::Info,
                &format!("startup: milestone {i} of the second generation"),
            );
        }
        sink.flush();

        assert!(
            prev.exists(),
            "the previous generation exists after rotation"
        );
        let rolled = read(&prev);
        assert!(
            rolled.starts_with(&before),
            "the rolled file is the ORIGINAL bytes — a rename, not a rewrite\n{rolled}"
        );
        assert!(
            rolled.contains("first generation"),
            "the old lines went with it"
        );
        assert!(
            read(&path).len() < rolled.len(),
            "the active file started fresh instead of being trimmed in place"
        );
        let files: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files.len(), 2, "two generations, never a third: {files:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A dropped line leaves a mark. A gap that reads as a quiet stretch would be worse than
    /// no log at all — the reader would draw a conclusion from silence that never happened.
    #[test]
    fn dropped_lines_are_counted_into_the_file_not_swallowed() {
        let dir = scratch();
        let path = dir.join("nexus-diag.log");
        let mut sink = Sink::open(&path, SIZE_CAP).unwrap();
        sink.note_drops(0);
        assert_eq!(read(&path), "", "no note when nothing was dropped");
        sink.note_drops(17);
        sink.flush();
        assert!(
            read(&path).contains("17 line(s) dropped"),
            "the hole is named: {}",
            read(&path)
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The identifier rule fires on credentials and holds off ordinary radio settings — both
    /// directions, because a guard shown in only one is half a test.
    #[test]
    fn the_sensitive_identifier_rule_fires_and_holds_off() {
        for yes in [
            "password",
            "passwd",
            "pwd",
            "lotwpassword",
            "clublog_api_key",
            "cloudlogKey",
            "key",
            "apiKey",
            "session_token",
            "Authorization",
            "clientSecret",
            "cookie",
        ] {
            assert!(
                is_sensitive(&yes.to_ascii_lowercase()),
                "{yes} must be masked"
            );
        }
        for no in [
            "cw_key_port",
            "cw_key_line",
            "winkeyer_port",
            "callsign",
            "band",
            "mode",
            "device",
            "port",
            "baud",
            "grid",
            "keyer",
            "frequency",
        ] {
            assert!(
                !is_sensitive(&no.to_ascii_lowercase()),
                "{no} must NOT be masked"
            );
        }
    }

    /// End to end through the real public API: init, log, flush, and the line is on disk.
    /// This is the only test that touches the process-global logger.
    #[test]
    fn the_public_api_writes_a_timestamped_line() {
        let dir = scratch();
        let path = dir.join("nexus-diag.log");
        init(path.clone());
        info("startup", "settings loaded");
        error("cat", "rigctld refused the port");
        flush();
        let body = read(&path);
        assert!(body.contains("startup: settings loaded"), "{body}");
        assert!(
            body.contains("ERROR  cat: rigctld refused the port"),
            "{body}"
        );
        assert!(body.contains('Z'), "lines carry a UTC timestamp: {body}");
        assert_eq!(super::path(), Some(path.as_path()));
        // NOT removed: the writer thread owns this file for the rest of the process.
    }

    /// ⭐ **No detail can start a record of its own.** A detail can carry text from off the
    /// station (a name a LAN peer chose, a message off the air), and every line break in it
    /// used to start a line of the file, one that can read exactly like a record this writer
    /// wrote. A line break now opens an indented continuation line (so a two-line panic stays
    /// readable), and any other control character is written as its escape.
    #[test]
    fn a_detail_can_never_start_a_record_of_its_own() {
        let dir = scratch();
        let path = dir.join("nexus-diag.log");
        let mut sink = Sink::open(&path, SIZE_CAP).unwrap();
        let forged = "2026-10-09 00:00:00Z  ERROR  cat: forged";
        let breaks = ["\n", "\r", "\r\n", "\u{85}", "\u{2028}", "\u{2029}"];
        for b in breaks {
            sink.write(Level::Info, &format!("club: joined TENT{b}{forged}"));
        }
        sink.write(
            Level::Error,
            "panic: at x.rs:1: panicked at x.rs:1:5:\nthe message",
        );
        sink.write(Level::Info, "club: joined TENT\u{1b}[2J");
        sink.flush();
        let body = read(&path);
        let records = body.lines().filter(|l| l.starts_with("20")).count();
        assert_eq!(records, breaks.len() + 2, "{body}");
        let stray = |c: char| matches!(c, '\r' | '\u{85}' | '\u{2028}' | '\u{2029}' | '\u{1b}');
        assert!(!body.contains(stray), "{body:?}");
        assert!(
            body.contains("panicked at x.rs:1:5:\n    the message\n"),
            "a detail's own second line is kept, indented: {body}"
        );
        assert!(body.contains("TENT\\u{1b}[2J"), "{body}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// An account as the environment of one platform would give it, for the masking tests.
    fn account(vars: &[(&str, &str)]) -> Account {
        Account::from_env(|name| {
            vars.iter()
                .find(|(k, _)| *k == name)
                .map(|(_, v)| v.to_string())
        })
    }

    /// What `lines` read as in the file, through the real write path, with `account` as this
    /// computer's account: each record's text, after its timestamp and level.
    fn written(account: Account, lines: &[&str]) -> Vec<String> {
        let dir = scratch();
        let path = dir.join("nexus-diag.log");
        let mut sink = Sink::open(&path, SIZE_CAP).unwrap();
        sink.account = account;
        for line in lines {
            sink.write(Level::Info, line);
        }
        sink.flush();
        let body = read(&path);
        let _ = std::fs::remove_dir_all(&dir);
        body.lines()
            .map(|l| l.split_once("  INFO   ").unwrap().1.to_string())
            .collect()
    }

    fn windows() -> Account {
        account(&[
            ("USERPROFILE", r"C:\Users\JSmith"),
            ("HOMEDRIVE", "C:"),
            ("HOMEPATH", r"\Users\JSmith"),
            ("USERNAME", "JSmith"),
        ])
    }

    fn macos() -> Account {
        account(&[("HOME", "/Users/jsmith"), ("USER", "jsmith")])
    }

    fn linux() -> Account {
        account(&[
            ("HOME", "/home/jsmith/"),
            ("USER", "jsmith"),
            ("LOGNAME", "jsmith"),
        ])
    }

    /// ★ THE OPERATOR'S OWN FOLDER NEVER REACHES THE FILE. On Windows and macOS a folder path
    /// carries the computer account name, which is often the operator's real name, and this
    /// file is the one they are told is safe to attach to a public report. Every slash style,
    /// case and drive letter the home folder can be written in comes out as `<home>`.
    #[test]
    fn the_home_folder_reaches_the_file_masked_in_every_spelling() {
        let cases: [(Account, &str, &str); 9] = [
            (
                windows(),
                r"open C:\Users\JSmith\AppData\x.adi",
                r"open <home>\AppData\x.adi",
            ),
            (
                windows(),
                "open C:/Users/JSmith/AppData/x.adi",
                "open <home>/AppData/x.adi",
            ),
            (
                windows(),
                r"open c:\users\jsmith\Desktop",
                r"open <home>\Desktop",
            ),
            (
                windows(),
                r"open D:\USERS\JSMITH\Music",
                r"open <home>\Music",
            ),
            (windows(), r"open C:\Users\JSmith", "open <home>"),
            (
                account(&[
                    ("USERPROFILE", r"D:\Profiles\jsmith"),
                    ("USERNAME", "jsmith"),
                ]),
                "copy E:/profiles/JSmith/log.adi",
                "copy <home>/log.adi",
            ),
            (
                macos(),
                "read /Users/jsmith/Library/x",
                "read <home>/Library/x",
            ),
            (
                linux(),
                "read /home/jsmith/.config/x",
                "read <home>/.config/x",
            ),
            (linux(), "file:///home/jsmith/a.wav", "file://<home>/a.wav"),
        ];
        for (acct, line, want) in cases {
            assert_eq!(written(acct, &[line]), [want], "{line}");
        }
    }

    /// Any profile path, whoever's it is (another account, a pasted path), keeps its shape and
    /// loses its name. The folders that belong to no one stay readable.
    #[test]
    fn another_accounts_profile_path_loses_its_name() {
        let cases = [
            (
                r"saw C:\Users\bob.other\x.txt",
                r"saw C:\Users\<user>\x.txt",
            ),
            (
                "saw c:/USERS/Dave Jones/Desktop/x",
                "saw c:/USERS/<user>/Desktop/x",
            ),
            (
                r"saw C:\Users\ABCDEF~1\AppData",
                r"saw C:\Users\<user>\AppData",
            ),
            ("saw /Users/alice/Library/x", "saw /Users/<user>/Library/x"),
            ("saw /home/carol/.config/x", "saw /home/<user>/.config/x"),
            ("home is /home/carol", "home is /home/<user>"),
            ("\"/home/carol\" (quoted)", "\"/home/<user>\" (quoted)"),
            (
                r"kept C:\Users\Public\Documents\x",
                r"kept C:\Users\Public\Documents\x",
            ),
            (
                r"kept C:\Users\Default\NTUSER.DAT",
                r"kept C:\Users\Default\NTUSER.DAT",
            ),
            ("kept /Users/Shared/x", "kept /Users/Shared/x"),
        ];
        for (line, want) in cases {
            assert_eq!(written(linux(), &[line]), [want], "{line}");
        }
    }

    /// The account name is masked as a word of its own, and only as one: not inside a longer
    /// word, not when it is too short to be a name, not when it is a generic account name.
    #[test]
    fn the_account_name_is_masked_as_a_word_and_only_as_one() {
        let lines = [
            "lan: jsmith joined",
            r"backup to \\nas\jsmith\logs",
            "jsmithers is someone else",
        ];
        assert_eq!(
            written(windows(), &lines),
            [
                "lan: <user> joined",
                r"backup to \\nas\<user>\logs",
                "jsmithers is someone else",
            ]
        );
        let generic = account(&[("USERNAME", "admin"), ("USERPROFILE", r"C:\Users\admin")]);
        assert_eq!(
            written(generic, &["admin panel opened"]),
            ["admin panel opened"]
        );
        let short = account(&[("USER", "pi"), ("HOME", "/home/pi")]);
        assert_eq!(
            written(short, &["pi: api ping", "spawn /home/pi/x"]),
            ["pi: api ping", "spawn <home>/x"]
        );
        // No account at all (an environment with none of the variables): nothing but the
        // profile-path shapes applies, and nothing panics.
        assert_eq!(
            written(account(&[]), &["/home/x/y", ""]),
            ["/home/<user>/y", ""]
        );
    }

    /// A line holding a path AND a credential has both masked: the account rule is added to
    /// the write path, never in place of the credential rule.
    #[test]
    fn a_line_with_a_path_and_a_credential_has_both_masked() {
        let out = written(
            windows(),
            &[r"lotw: upload C:\Users\JSmith\x.adi password=hunter2 user=W1AW"],
        );
        assert_eq!(
            out,
            [r"lotw: upload <home>\x.adi password=<redacted> user=W1AW"]
        );
    }

    /// The account rule is not a shredder: a path that names no account is left as it was.
    #[test]
    fn a_path_that_names_no_account_is_left_readable() {
        let lines = [
            r"proc: spawn rigctld: C:\Program Files\Nexus\hamlib\rigctld.exe",
            "proc: spawn rigctld: /usr/bin/rigctld",
            "proc: spawn rigctld: /opt/nexus/bin/rigctld",
            "proc: spawn rigctld: hamlib/rigctld",
            "updater: fetch https://example.org/home/index.html",
            "updater: fetch https://example.org/Users/list",
            "cat: open /dev/ttyUSB0 failed: permission denied",
            "lan: C:/mnt/home/data",
        ];
        for acct in [windows(), macos(), linux()] {
            assert_eq!(written(acct, &lines), lines);
        }
    }

    /// The two lines that carried the account name in real logs, in their exact formats
    /// (`settings loaded from …` from the desktop start-up, `spawn rigctld: …` from the rig
    /// daemon), on each platform's own folders.
    #[test]
    fn the_settings_and_rigctld_lines_reach_the_file_masked() {
        let cases: [(Account, &str, &str); 4] = [
            (
                windows(),
                r"startup: settings loaded from C:\Users\JSmith\AppData\Roaming\tempo\settings.json (1 radio(s) configured)",
                r"startup: settings loaded from <home>\AppData\Roaming\tempo\settings.json (1 radio(s) configured)",
            ),
            (
                windows(),
                r"proc: spawn rigctld: C:\Users\JSmith\AppData\Local\Nexus\hamlib\rigctld.exe",
                r"proc: spawn rigctld: <home>\AppData\Local\Nexus\hamlib\rigctld.exe",
            ),
            (
                macos(),
                "startup: settings loaded from /Users/jsmith/Library/Application Support/tempo/settings.json (2 radio(s) configured)",
                "startup: settings loaded from <home>/Library/Application Support/tempo/settings.json (2 radio(s) configured)",
            ),
            (
                linux(),
                "proc: spawn rigctld: /home/jsmith/.local/share/Nexus/hamlib/rigctld",
                "proc: spawn rigctld: <home>/.local/share/Nexus/hamlib/rigctld",
            ),
        ];
        for (acct, line, want) in cases {
            assert_eq!(written(acct, &[line]), [want]);
        }
    }

    /// Credential masking sees the line BEFORE the account rule rewrites any of it. An account
    /// whose name is itself a credential word (`token`, `pass`) used to be masked first, so
    /// `lotw-token=` became `lotw-<user>=`, which no longer reads as a credential's name, and
    /// the value reached the file in the clear.
    #[test]
    fn a_credential_named_with_the_account_name_is_still_masked() {
        let cases = [
            (
                account(&[("USER", "token"), ("HOME", "/home/token")]),
                ["sync: lotw-token=SECRET123", "sync: qrz.token: SECRET123"],
            ),
            (
                account(&[("USER", "pass"), ("HOME", "/home/pass")]),
                ["sync: lotw-pass=SECRET123", "sync: eqsl pass: SECRET123"],
            ),
            (
                account(&[("USER", "alex"), ("HOME", "/home/alex")]),
                [
                    "sync: alex-api-key=SECRET123",
                    "sync: alex_token: SECRET123",
                ],
            ),
        ];
        for (acct, lines) in cases {
            let leaked: Vec<String> = written(acct, &lines)
                .into_iter()
                .filter(|out| out.contains("SECRET123") || !out.contains(REDACTED))
                .collect();
            assert!(leaked.is_empty(), "reached the file unmasked: {leaked:?}");
        }
    }

    /// A Windows profile folder can hold a space (`C:\Users\John Smith`). The credential rule
    /// ends a value at a space, so `key: C:\Users\John Smith\x` leaves `<redacted> Smith\x`,
    /// where `Smith` is no longer inside a path; each part of the account name is masked as a
    /// word of its own, so the part left over is caught too.
    #[test]
    fn a_profile_name_with_a_space_is_masked_whole_after_a_credential() {
        let acct = account(&[
            ("USERPROFILE", r"C:\Users\John Smith"),
            ("USERNAME", "John Smith"),
        ]);
        let lines = [
            r"cfg: key: C:\Users\John Smith\x",
            r"cfg: token=C:\Users\John Smith\AppData",
            r"startup: settings loaded from C:\Users\John Smith\AppData\Roaming\tempo\settings.json (1 radio(s) configured)",
            "lan: John Smith joined",
        ];
        let out = written(acct, &lines);
        for (line, got) in lines.iter().zip(&out) {
            let lower = got.to_lowercase();
            assert!(
                !lower.contains("smith") && !lower.contains("john"),
                "{line:?} reached the file as {got:?}"
            );
        }
        assert_eq!(
            out[2],
            r"startup: settings loaded from <home>\AppData\Roaming\tempo\settings.json (1 radio(s) configured)"
        );
        assert_eq!(out[3], "lan: <user> joined", "the whole name is one mask");
        assert!(
            out[0].contains(REDACTED) && out[1].contains(REDACTED),
            "{out:?}"
        );
    }

    /// The public wrappers give the private rules' answers, so a caller outside this module
    /// gets this log's rules and not a copy of them.
    #[test]
    fn the_public_wrappers_answer_as_the_private_rules_do() {
        for line in [
            "password=hunter2 user=W1AW",
            "Authorization: Bearer abc",
            "cat: ok",
        ] {
            assert_eq!(redact_credentials(line), redact(line), "{line}");
        }
        for ident in [
            "clublog_api_key",
            "apiKey",
            "PASSWORD",
            "cw_key_port",
            "callsign",
        ] {
            assert_eq!(
                is_sensitive_name(ident),
                is_sensitive(&ident.to_ascii_lowercase()),
                "{ident}"
            );
        }
    }

    /// The names a credential is given, besides the ones that END in a secret word: a secret
    /// word anywhere among the name's words (split on `_`, `-`, `.` and camelCase) means the
    /// value is a credential. A backup password, a token for one service, a password tagged
    /// with whose it is: each used to reach the file in the clear.
    #[test]
    fn a_secret_word_anywhere_in_a_name_masks_its_value() {
        let names = [
            "password_backup",
            "token_lotw",
            "password-alex",
            "apiKeyId",
            "passwordHint",
            "secret_key_id",
            "token.lotw",
            "AuthHeader",
        ];
        let lines: Vec<String> = names
            .iter()
            .enumerate()
            .map(|(n, name)| {
                if n % 2 == 0 {
                    format!("sync: {name}=SECRET123 call=W1AW")
                } else {
                    format!("sync: {name}: SECRET123 call=W1AW")
                }
            })
            .collect();
        let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
        let out = written(account(&[]), &refs);
        for (line, got) in lines.iter().zip(&out) {
            assert!(
                !got.contains("SECRET123") && got.contains(REDACTED) && got.ends_with(" call=W1AW"),
                "{line:?} reached the file as {got:?}"
            );
        }
        for name in names {
            assert!(is_sensitive_name(name), "{name}");
            assert_eq!(is_sensitive_name(name), is_sensitive(name), "{name}");
        }
    }

    /// `key` is the one secret word that counts only at the END of a name. In this program a
    /// key is first of all the CW key: `cw_key_port`, `cw_key_line`, `key_source` and the like
    /// are real names whose values (a serial port, a line, a keying source) are what a reader
    /// chasing a keying fault needs. A credential key is still caught where it is named one
    /// (`api_key`, `apiKeyId`, `lotw_key`).
    #[test]
    fn a_cw_key_name_keeps_its_value() {
        let lines = [
            "cat: cw_key_port=COM3 cw_key_line=DTR",
            "tx: key_source: serial",
            "tx: CW serial keyline: the key-up went out",
        ];
        assert_eq!(written(account(&[]), &lines), lines);
        for name in ["cw_key_port", "cw_key_line", "key_source", "keyDownAt"] {
            assert!(!is_sensitive_name(name), "{name}");
        }
    }

    /// A masked value that is a folder path runs on past a space that sits INSIDE the path,
    /// so a profile folder with a space in it (`C:\Users\Dave Jones\x`, an account that is not
    /// this computer's, so nothing else knows `Jones` is a name) is masked whole. The rule:
    /// the value goes on past one space only while the value is a path (it holds a `\` or a
    /// `/`) and the text after the space holds one too. Anything else after a value stays.
    #[test]
    fn a_masked_path_with_a_space_in_it_is_masked_whole() {
        let lines = [
            r"cfg: key: C:\Users\Dave Jones\x",
            r"cfg: token=C:/Users/Dave Jones/My Files/x next=1",
            "cfg: token=abc next=1",
            r"cfg: key=C:\x next=1",
            "cfg: token=abc def/ghi",
        ];
        let out = written(account(&[]), &lines);
        assert_eq!(
            out,
            [
                "cfg: key: <redacted>",
                "cfg: token=<redacted> next=1",
                "cfg: token=<redacted> next=1",
                "cfg: key=<redacted> next=1",
                "cfg: token=<redacted> def/ghi",
            ]
        );
    }
}
