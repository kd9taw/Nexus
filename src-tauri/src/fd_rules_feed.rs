//! The contest rules file (`fd-rules.json`): signed, checked quietly at startup and once a day,
//! and put in use without a restart.
//!
//! **What it is.** Every contest Nexus runs is a ruleset in one JSON file
//! (`tempo_core::fd_rules`). A copy ships inside the app; a newer one is published to the
//! rolling `fd-rules` release on every reviewed change.
//!
//! **Two modes, chosen by [`PUBLIC_KEY`].** With no key compiled in, this is the button as it
//! was before signing: pressed, it downloads the file unsigned from
//! `hamradiotools.io/nexus/fd-rules.json`, keeps it, and it applies at the next start; nothing
//! is checked by itself. With a key, everything below holds. No release is published without a
//! key (release.yml's `rules-key` job).
//!
//! **Signed.** The file is published with a detached minisign signature
//! (`fd-rules.json.minisig`, Ed25519, prehashed: minisign's default), and both are fetched from
//! the release itself, so a publish never leaves one host's new file beside another's old
//! signature. [`PUBLIC_KEY`] is NOT the updater's key: a leak of one cannot sign for the other. A
//! file that is unsigned, signed by another key, signed in minisign's legacy mode, or altered
//! after signing is refused exactly as an invalid one is: the rules in use stay, nothing is
//! written, the status says why. The signature is checked BEFORE the file is parsed, and again
//! when the app starts and reads the copy kept on disk, so a copy an earlier build fetched
//! unsigned is not used. (Between the two uploads of one publish, a check can meet a new file
//! and the old signature: it is refused without a word, and only a second check in a row that
//! finds the same is said, as a file and signature that "didn't match".)
//!
//! **Quiet.** One plain GET of a public file (and of its signature), with `If-None-Match` so an
//! unchanged file costs a 304. Its only headers are `Host`, `Accept`, `Accept-Encoding` and, for
//! the file, `If-None-Match` (no User-Agent, no cookie; pinned by a test), so GitHub sees what any
//! download shows: this computer's address, the time, the file asked for and which copy of it is
//! kept here. It runs on a thread of its own,
//! a minute or two after startup and then once a day, never on the startup path, and never while
//! the switch is off ([`Meta::auto`], kept beside the file as the IOTA list's switch is).
//!
//! **Offline, it is not there at all.** A check that cannot fetch the file or its signature (DNS,
//! refused, timeout, no route, TLS, or the server answering 404, 5xx or 429) shows no toast and no
//! status line, records only the attempt's time, writes one debug-level log line per spell
//! without a connection ([`auto_log`]) and is not retried early: the next attempt is the next
//! start of Nexus or the next daily slot, whichever comes first. Only the button reports it, once
//! per press: it could not fetch the update, try again later.
//!
//! **No restart, never mid-contest.** A verified, valid file goes through
//! [`tempo_core::fd_rules::install_live`] under the engine lock, with the contests the station is
//! running: a new contest is offered at once, and a file that would change or drop a running
//! contest waits whole (it is not written either, so a restart cannot apply it) until that
//! contest stops. The running contest keeps the ruleset it started with.
//!
//! **Where "never mid-contest" stops: the kept file at the next start.** All of these fail safe
//! (a genuine, signed file, never an unchecked one), and are left as they are: a file that changes
//! the section list is kept for the next start, and a contest started after it was kept is
//! changed by it if Nexus restarts mid-contest; two instances share the data folder, so one not
//! running contest X can keep a file that changes X, which the other applies at its next start;
//! while a next-start file is kept, a later check can replace it with a signed file older than it
//! (but newer than the rules in use); and a crash between writing the signature and the file
//! leaves a pair that fails its check, so the bundled rules are used until the next check.
//!
//! **What the file cannot do.** Choose what FT8/FT4 send: that is code, by contest id
//! (`tempo_core::fieldday::FtMessages::of_contest`), and a file's rulesets are never an operator's
//! own contest and never carry an FT activity (`tempo_core::fd_rules::install_live`).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tempo_core::fd_rules::{LiveInstall, LiveRefusal};

/// ⚠️ **The rules-signing PUBLIC key goes here**: the second line of the `fd-rules.pub` file
/// `minisign -G` writes (base64, `RW` and 54 more characters). Never the updater's key
/// (`tauri.conf.json`; a test refuses it), and never the secret key: that lives only in the
/// publish workflow's secret.
///
/// **Empty, this build behaves as Nexus did before signing** ([`signed`]): no automatic check,
/// and the button downloads the file unsigned from the site, keeps it and applies it at the next
/// start. Signing, the automatic check and putting a file in use at once all switch on with the
/// key. No release is published with it empty: release.yml's `rules-key` job refuses it.
pub(crate) const PUBLIC_KEY: &str = "RWQSWHn13Y3tQHarvR24j1JeYscsH5fHQB1yiKCdq5M4brNtsF6qHsJ5";

/// Where a build with no key fetches the file, as every build before signing did (the site
/// redirects it to the published copy).
const UNSIGNED_URL: &str = "https://hamradiotools.io/nexus/fd-rules.json";
/// Where a build with a key fetches the file: the rolling release the publish job uploads it to,
/// beside its signature, so the two always come from one place.
const SIGNED_URL: &str = "https://github.com/kd9taw/Nexus/releases/download/fd-rules/fd-rules.json";
/// Where its signature is fetched from: beside the file.
pub(crate) const SIG_URL: &str =
    "https://github.com/kd9taw/Nexus/releases/download/fd-rules/fd-rules.json.minisig";

/// Does a build with `key` sign-check the rules? Only then does it check by itself and put a
/// newer file in use at once.
pub(crate) fn signed(key: &str) -> bool {
    !key.trim().is_empty()
}

/// Where a build with `key` fetches the file.
pub(crate) fn file_url(key: &str) -> &'static str {
    if signed(key) {
        SIGNED_URL
    } else {
        UNSIGNED_URL
    }
}
/// The most the file is read to (it was about 340 KB on 2026-12-11).
const FILE_BYTES: u64 = 16 * 1024 * 1024;
/// The most a signature is read to (a minisign signature is about 330 bytes).
const SIG_BYTES: u64 = 4096;
/// The daily check.
pub(crate) const CHECK_EVERY_SECS: i64 = 86_400;

pub(crate) fn file_path(dir: &Path) -> PathBuf {
    dir.join("fd-rules.json")
}
pub(crate) fn sig_path(dir: &Path) -> PathBuf {
    dir.join("fd-rules.json.minisig")
}
pub(crate) fn meta_path(dir: &Path) -> PathBuf {
    dir.join("fd-rules.meta.json")
}

/// What is kept beside the file. The first three keys are the ones earlier builds wrote and read.
#[derive(serde::Serialize, serde::Deserialize, Default, Clone, Debug, PartialEq)]
pub(crate) struct Meta {
    /// The kept file's `generated` stamp.
    pub generated: String,
    pub rules_year: u16,
    /// Unix seconds of the last check that reached the server, whatever it found: what Settings
    /// shows as "Last checked". A check that could not reach it leaves this alone.
    pub fetched_at: i64,
    /// The kept file's ETag, sent back as `If-None-Match`. Only ever one this build verified.
    #[serde(default)]
    pub etag: String,
    /// The automatic check's switch: `None` (never set) and `Some(true)` are on.
    #[serde(default)]
    pub auto: Option<bool>,
    /// Unix seconds of the last attempt, whatever came of it.
    #[serde(default)]
    pub attempted_at: i64,
    /// What came of it: [`Outcome::code`] or a refusal's code ([`Refused::code`]).
    #[serde(default)]
    pub last_result: String,
    /// The detail behind `last_result`, in plain words (`""` when there is none).
    #[serde(default)]
    pub last_detail: String,
    /// The last check that reached the server found a file and a signature that did not match,
    /// and it was not said: the next one says it if it finds the same ([`check`]).
    #[serde(default)]
    pub sig_mismatch: bool,
}

impl Meta {
    pub(crate) fn auto_on(&self) -> bool {
        self.auto != Some(false)
    }
}

pub(crate) fn read_meta(dir: &Path) -> Meta {
    std::fs::read_to_string(meta_path(dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub(crate) fn write_meta(dir: &Path, m: &Meta) {
    if let Ok(json) = serde_json::to_string(m) {
        let _ = std::fs::write(meta_path(dir), json);
    }
}

/// Held while the meta is read and written back, so a check that ends while the switch is turned
/// never writes back the switch as it read it at its start. Never held across a fetch.
static META: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn meta_lock() -> std::sync::MutexGuard<'static, ()> {
    META.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Turn the automatic check on or off.
pub(crate) fn set_auto(dir: &Path, enabled: bool) {
    let _keep = meta_lock();
    let mut m = read_meta(dir);
    m.auto = Some(enabled);
    write_meta(dir, &m);
}

/// ⭐ **Is `sig` a signature of `file` by `key`?** minisign's own format (`minisign -S`), checked
/// by `minisign-verify`, the crate the updater already verifies installers with. Prehashed only:
/// the legacy mode (`minisign -l`) is refused, so there is one format to publish and to accept.
pub(crate) fn verify(file: &[u8], sig: &str, key: &str) -> Result<(), String> {
    if key.trim().is_empty() {
        return Err("no rules-signing key in this build".into());
    }
    let key = minisign_verify::PublicKey::from_base64(key.trim())
        .map_err(|e| format!("the rules-signing key in this build is unreadable: {e}"))?;
    let sig = minisign_verify::Signature::decode(sig)
        .map_err(|e| format!("not a minisign signature: {e}"))?;
    key.verify(file, &sig, false)
        .map_err(|e| format!("signature does not match: {e}"))
}

/// What the fetch of the file brought.
pub(crate) enum Fetched {
    /// 304: the file kept here is the published one.
    NotModified,
    Body {
        text: String,
        etag: String,
    },
}

/// Why a check kept the rules in use. Each is also recorded in the meta, by code.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Refused {
    /// Could not fetch the file or its signature: no connection, or the server did not send it
    /// (a 404, a 5xx, a 429). Never recorded: see [`check`].
    Network(String),
    /// Could not keep a file on this computer's disk.
    Disk(String),
    /// A newer file was put in use, but could not be kept on disk: it is used until Nexus
    /// restarts, and the next check fetches it again.
    InUseNotKept(String),
    /// A signature arrived and does not match the file: signed by another key, altered, or a
    /// publish caught between its two uploads. Recorded only the second time in a row ([`check`]).
    Signature(String),
    /// Signed, but not a rules file this build can run (or older than the one in use).
    Invalid(String),
}

impl Refused {
    pub(crate) fn code(&self) -> &'static str {
        match self {
            Refused::Network(_) | Refused::Disk(_) => "failed",
            Refused::InUseNotKept(_) => "failedInUse",
            Refused::Signature(_) => "refusedSignature",
            Refused::Invalid(_) => "refusedInvalid",
        }
    }
    fn detail(&self) -> &str {
        match self {
            Refused::Network(d)
            | Refused::Disk(d)
            | Refused::InUseNotKept(d)
            | Refused::Signature(d)
            | Refused::Invalid(d) => d,
        }
    }
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Refused::Network(d) => {
                write!(f, "couldn't fetch the rules update ({d}); try again later")
            }
            Refused::Disk(d) => write!(
                f,
                "couldn't save the rules file on this computer ({d}); the rules in use stay"
            ),
            Refused::InUseNotKept(d) => write!(
                f,
                "the newer rules are in use, but couldn't be saved on this computer ({d}); after \
                 Nexus restarts the older rules are used until a check can save them"
            ),
            Refused::Signature(d) => write!(
                f,
                "the rules file and its signature didn't match ({d}); the rules in use stay"
            ),
            Refused::Invalid(d) => write!(f, "rules update refused: {d}"),
        }
    }
}

/// What a check did.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Outcome {
    /// The rules in use are the published ones.
    Current,
    /// A newer file is in use now: these contests were added and changed.
    Installed {
        added: Vec<String>,
        changed: Vec<String>,
    },
    /// A newer file is kept and applies at the next start.
    NextLaunch,
    /// A newer file changes a contest that is running: nothing was kept; the next check tries
    /// again.
    Waiting(Vec<String>),
}

impl Outcome {
    pub(crate) fn code(&self) -> &'static str {
        match self {
            Outcome::Current => "current",
            Outcome::Installed { .. } => "installed",
            Outcome::NextLaunch => "nextLaunch",
            Outcome::Waiting(_) => "waiting",
        }
    }
}

/// Write `bytes` to `path` through a per-process temp file and a rename, so a reader (another
/// instance sharing the folder) never sees half of it.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// ⭐ **One check**, with its I/O handed in so a test can run it: fetch the file (sending the kept
/// ETag), fetch its signature, verify, validate, put it in use (`install`, which knows the running
/// contests), and only then keep it on disk with its signature. Every refusal leaves the file on
/// disk, the rules in use and the ETag as they were, and records why, except a failure to fetch
/// either file and the first of a file and signature that do not match, which record only the
/// attempt's time.
pub(crate) fn check(
    dir: &Path,
    key: &str,
    now: i64,
    fetch: impl FnOnce(&str) -> Result<Fetched, String>,
    fetch_sig: impl FnOnce() -> Result<String, Refused>,
    validate: impl FnOnce(&str) -> Result<tempo_core::fd_rules::RulesStats, String>,
    install: impl FnOnce(&str) -> Result<LiveInstall, LiveRefusal>,
) -> Result<Outcome, Refused> {
    let mut meta = read_meta(dir);
    meta.attempted_at = now;
    let result = check_inner(dir, key, &meta, fetch, fetch_sig, validate, install);
    let mut meta = match &result {
        Ok((_, Some(kept))) => kept.clone(),
        _ => meta,
    };
    match &result {
        Ok((outcome, _)) => {
            meta.fetched_at = now;
            meta.last_result = outcome.code().into();
            meta.last_detail = match outcome {
                Outcome::Waiting(ids) => ids.join(", "),
                _ => String::new(),
            };
        }
        // No connection is not a result: the status keeps the last check that reached the file, so
        // an offline station is shown nothing. The button says it once, from the `Err` it returns.
        Err(Refused::Network(_)) => {}
        // A file and signature that do not match, the first time: one publish uploads the file and
        // then its signature, so a check between the two meets a new file beside the old
        // signature. Nothing is said until the next check that reaches the server finds the same;
        // it does not change what "Last checked" shows either. The button still says it.
        Err(Refused::Signature(_)) if !meta.sig_mismatch => meta.sig_mismatch = true,
        Err(r) => {
            meta.fetched_at = now;
            meta.last_result = r.code().into();
            meta.last_detail = r.detail().into();
        }
    }
    if !matches!(result, Err(Refused::Network(_) | Refused::Signature(_))) {
        meta.sig_mismatch = false;
    }
    meta.attempted_at = now;
    // The switch is the operator's, and may have been turned while this check ran.
    let _keep = meta_lock();
    meta.auto = read_meta(dir).auto;
    write_meta(dir, &meta);
    result.map(|(o, _)| o)
}

#[allow(clippy::type_complexity)]
fn check_inner(
    dir: &Path,
    key: &str,
    meta: &Meta,
    fetch: impl FnOnce(&str) -> Result<Fetched, String>,
    fetch_sig: impl FnOnce() -> Result<String, Refused>,
    validate: impl FnOnce(&str) -> Result<tempo_core::fd_rules::RulesStats, String>,
    install: impl FnOnce(&str) -> Result<LiveInstall, LiveRefusal>,
) -> Result<(Outcome, Option<Meta>), Refused> {
    if !signed(key) {
        return check_unsigned(dir, meta, fetch, validate);
    }
    // Only an ETag this build verified is sent, and only while that file is still here: a copy an
    // earlier build fetched unsigned must be fetched again, or a 304 would keep it forever.
    let etag = if file_path(dir).is_file() && sig_path(dir).is_file() {
        meta.etag.as_str()
    } else {
        ""
    };
    let (text, etag) = match fetch(etag).map_err(Refused::Network)? {
        Fetched::NotModified => return Ok((Outcome::Current, None)),
        Fetched::Body { text, etag } => (text, etag),
    };
    let sig = fetch_sig()?;
    verify(text.as_bytes(), &sig, key).map_err(Refused::Signature)?;
    let stats = validate(&text).map_err(Refused::Invalid)?;
    let outcome = match install(&text) {
        Ok(LiveInstall::Unchanged) => Outcome::Current,
        Ok(LiveInstall::Installed { added, changed, .. }) => Outcome::Installed { added, changed },
        Ok(LiveInstall::NextLaunch { .. }) => Outcome::NextLaunch,
        Err(LiveRefusal::Running(ids)) => return Ok((Outcome::Waiting(ids), None)),
        Err(e) => return Err(Refused::Invalid(e.to_string())),
    };
    // In use (or due at the next start): keep it, signature first, so a crash between the two
    // leaves a file that fails its check at startup rather than an unchecked one. A file already
    // in use that cannot be kept stays in use until Nexus restarts, and says so: "nothing
    // changed" would be false. The ETag is not kept either, so the next check fetches it again.
    // When the signature is saved and the file then is not, the older signature is put back (or
    // the new one removed), so the next start reads the older pair, as both messages say.
    let not_kept = |e: String| match outcome {
        Outcome::Installed { .. } => Refused::InUseNotKept(e),
        _ => Refused::Disk(e),
    };
    let older_sig = std::fs::read(sig_path(dir)).ok();
    write_atomic(&sig_path(dir), sig.as_bytes()).map_err(not_kept)?;
    if let Err(e) = write_atomic(&file_path(dir), text.as_bytes()) {
        let _ = match &older_sig {
            Some(b) => write_atomic(&sig_path(dir), b),
            None => std::fs::remove_file(sig_path(dir)).map_err(|e| e.to_string()),
        };
        return Err(not_kept(e));
    }
    Ok((
        outcome,
        Some(Meta {
            generated: stats.generated,
            rules_year: stats.rules_year,
            etag,
            ..meta.clone()
        }),
    ))
}

/// A build with no key: the button as it was before signing. The file is fetched without an
/// ETag, validated, and kept when its `generated` differs from the kept one's; it applies at the
/// next start, and nothing is put in use now.
#[allow(clippy::type_complexity)]
fn check_unsigned(
    dir: &Path,
    meta: &Meta,
    fetch: impl FnOnce(&str) -> Result<Fetched, String>,
    validate: impl FnOnce(&str) -> Result<tempo_core::fd_rules::RulesStats, String>,
) -> Result<(Outcome, Option<Meta>), Refused> {
    let text = match fetch("").map_err(Refused::Network)? {
        Fetched::NotModified => return Ok((Outcome::Current, None)),
        Fetched::Body { text, .. } => text,
    };
    let stats = validate(&text).map_err(Refused::Invalid)?;
    if stats.generated == meta.generated && file_path(dir).is_file() {
        return Ok((Outcome::Current, None));
    }
    write_atomic(&file_path(dir), text.as_bytes()).map_err(Refused::Disk)?;
    Ok((
        Outcome::NextLaunch,
        Some(Meta {
            generated: stats.generated,
            rules_year: stats.rules_year,
            etag: String::new(),
            ..meta.clone()
        }),
    ))
}

/// The kept file's text, if its kept signature verifies under `key`: what the app installs at
/// startup. A build with no key uses the kept file as it is, as builds before signing did.
/// A file with no signature beside it, or one that does not match, is not used (the
/// bundled rules are), and its ETag is forgotten so the next check fetches it again.
pub(crate) fn startup_text(dir: &Path, key: &str) -> Result<Option<String>, String> {
    let Ok(text) = std::fs::read_to_string(file_path(dir)) else {
        return Ok(None);
    };
    if !signed(key) {
        return Ok(Some(text));
    }
    let checked = std::fs::read_to_string(sig_path(dir))
        .map_err(|_| "it has no signature".to_string())
        .and_then(|sig| verify(text.as_bytes(), &sig, key));
    match checked {
        Ok(()) => Ok(Some(text)),
        Err(e) => {
            let mut m = read_meta(dir);
            if !m.etag.is_empty() {
                m.etag.clear();
                write_meta(dir, &m);
            }
            Err(e)
        }
    }
}

/// Whether the automatic check runs now: never with the switch off; once per launch (`first`);
/// then when a day has passed since the last attempt.
pub(crate) fn due(meta: &Meta, now: i64, first: bool) -> bool {
    meta.auto_on() && (first || now - meta.attempted_at >= CHECK_EVERY_SECS)
}

/// ⭐ **The automatic check's thread.** Returns at once: the first check runs after `first_delay`,
/// then the switch is read every `tick` and a check runs whenever [`due`]. Nothing here runs on
/// the caller's thread, so startup never waits on the network. A build with no `key` has no
/// automatic check: no thread, no request (`None`).
pub(crate) fn spawn_checker(
    key: &str,
    first_delay: Duration,
    tick: Duration,
    meta: impl Fn() -> Meta + Send + 'static,
    now: impl Fn() -> i64 + Send + 'static,
    run: impl Fn() + Send + 'static,
) -> Option<std::thread::JoinHandle<()>> {
    if !signed(key) {
        return None;
    }
    let h = std::thread::Builder::new()
        .name("fd-rules-check".into())
        .spawn(move || {
            std::thread::sleep(first_delay);
            let mut first = true;
            loop {
                if due(&meta(), now(), first) {
                    run();
                }
                first = false;
                std::thread::sleep(tick);
            }
        })
        .expect("spawn the rules check thread");
    Some(h)
}

/// What the automatic check writes to the log after one check ([`auto_log`]).
#[derive(Debug, PartialEq)]
pub(crate) enum AutoLog {
    /// Nothing more: a check that reached the server has logged its own line.
    Nothing,
    /// The first failure to reach the server since the last check that did: one debug line.
    Debug(String),
    /// A file refused, or one that could not be kept.
    Info(String),
}

/// ⭐ **An offline station sees nothing from the automatic check**, and its log gets one
/// debug-level line per spell without a connection, not one a day. `offline` is the automatic
/// check's own: set by a failure to reach the server, cleared by a check that reached it. Nothing
/// here retries: the next attempt is the next daily slot ([`due`]).
pub(crate) fn auto_log(offline: &AtomicBool, result: &Result<Outcome, Refused>) -> AutoLog {
    match result {
        Err(Refused::Network(e)) => {
            if offline.swap(true, Ordering::SeqCst) {
                AutoLog::Nothing
            } else {
                AutoLog::Debug(format!(
                    "fd-rules: automatic check could not fetch the rules file ({e}); \
                     next try at the next start or the daily check"
                ))
            }
        }
        Ok(_) => {
            offline.store(false, Ordering::SeqCst);
            AutoLog::Nothing
        }
        Err(e) => {
            offline.store(false, Ordering::SeqCst);
            AutoLog::Info(format!("fd-rules: check: {e}"))
        }
    }
}

/// The real fetch of the file, with `If-None-Match` when `etag` is not empty.
pub(crate) fn http_fetch(url: &str, etag: &str) -> Result<Fetched, String> {
    let c = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = c.get(url);
    if !etag.is_empty() {
        req = req.header(reqwest::header::IF_NONE_MATCH, etag);
    }
    let resp = req.send().map_err(|e| e.to_string())?;
    if resp.status() == reqwest::StatusCode::NOT_MODIFIED {
        return Ok(Fetched::NotModified);
    }
    let resp = resp.error_for_status().map_err(|e| e.to_string())?;
    let etag = resp
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let text = propagation::live::body::read_capped(resp, FILE_BYTES, "fd-rules.json")?;
    Ok(Fetched::Body { text, etag })
}

/// The real fetch of the signature from `url` ([`SIG_URL`]). Every way of not getting it (no
/// connection, or the server answering 404, 5xx or 429) is a [`Refused::Network`], exactly as for
/// the file: only a signature that arrived can be refused.
pub(crate) fn http_fetch_sig(url: &str) -> Result<String, Refused> {
    let c = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| Refused::Network(e.to_string()))?;
    let resp = c
        .get(url)
        .send()
        .map_err(|e| Refused::Network(e.to_string()))?
        .error_for_status()
        .map_err(|e| Refused::Network(e.to_string()))?;
    propagation::live::body::read_capped(resp, SIG_BYTES, "fd-rules.json.minisig")
        .map_err(Refused::Network)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;

    // ---- A minisign signer for the tests: a key made here, never stored. -------------------

    /// BLAKE2b-512 (RFC 7693), for minisign's prehashed mode. Test-only: the app never hashes,
    /// `minisign-verify` does.
    fn blake2b512(data: &[u8]) -> [u8; 64] {
        const IV: [u64; 8] = [
            0x6a09e667f3bcc908,
            0xbb67ae8584caa73b,
            0x3c6ef372fe94f82b,
            0xa54ff53a5f1d36f1,
            0x510e527fade682d1,
            0x9b05688c2b3e6c1f,
            0x1f83d9abfb41bd6b,
            0x5be0cd19137e2179,
        ];
        const SIGMA: [[usize; 16]; 12] = [
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
            [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
            [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
            [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
            [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
            [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
            [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
            [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
            [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
            [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
            [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
        ];
        fn g(v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize, x: u64, y: u64) {
            v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
            v[d] = (v[d] ^ v[a]).rotate_right(32);
            v[c] = v[c].wrapping_add(v[d]);
            v[b] = (v[b] ^ v[c]).rotate_right(24);
            v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
            v[d] = (v[d] ^ v[a]).rotate_right(16);
            v[c] = v[c].wrapping_add(v[d]);
            v[b] = (v[b] ^ v[c]).rotate_right(63);
        }
        let mut h = IV;
        h[0] ^= 0x0101_0000 ^ 64;
        let mut t: u128 = 0;
        let blocks = data.len().div_ceil(128).max(1);
        for i in 0..blocks {
            let chunk = &data[i * 128..data.len().min((i + 1) * 128)];
            let mut block = [0u8; 128];
            block[..chunk.len()].copy_from_slice(chunk);
            t += chunk.len() as u128;
            let last = i == blocks - 1;
            let m: Vec<u64> = (0..16)
                .map(|j| u64::from_le_bytes(block[j * 8..j * 8 + 8].try_into().unwrap()))
                .collect();
            let mut v = [0u64; 16];
            v[..8].copy_from_slice(&h);
            v[8..].copy_from_slice(&IV);
            v[12] ^= t as u64;
            v[13] ^= (t >> 64) as u64;
            if last {
                v[14] = !v[14];
            }
            for s in SIGMA.iter() {
                g(&mut v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
                g(&mut v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
                g(&mut v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
                g(&mut v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
                g(&mut v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
                g(&mut v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
                g(&mut v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
                g(&mut v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
            }
            for j in 0..8 {
                h[j] ^= v[j] ^ v[j + 8];
            }
        }
        let mut out = [0u8; 64];
        for (j, w) in h.iter().enumerate() {
            out[j * 8..j * 8 + 8].copy_from_slice(&w.to_le_bytes());
        }
        out
    }

    fn b64(bytes: &[u8]) -> String {
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::new();
        for c in bytes.chunks(3) {
            let n = (u32::from(c[0]) << 16)
                | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
                | u32::from(*c.get(2).unwrap_or(&0));
            for k in 0..4 {
                if k <= c.len() {
                    s.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
                } else {
                    s.push('=');
                }
            }
        }
        s
    }

    /// A signing key made for one test: its minisign public key, and a signer.
    struct TestKey {
        pair: ring::signature::Ed25519KeyPair,
        id: [u8; 8],
    }

    impl TestKey {
        fn new(id: u8) -> Self {
            let rng = ring::rand::SystemRandom::new();
            let pkcs8 = ring::signature::Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
            let pair = ring::signature::Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
            TestKey { pair, id: [id; 8] }
        }
        fn public(&self) -> String {
            use ring::signature::KeyPair;
            let mut b = b"Ed".to_vec();
            b.extend_from_slice(&self.id);
            b.extend_from_slice(self.pair.public_key().as_ref());
            b64(&b)
        }
        /// `minisign -S`'s output for `file`: prehashed (`ED`), or legacy (`Ed`).
        fn sign_as(&self, file: &[u8], prehashed: bool) -> String {
            let (alg, signed) = if prehashed {
                (b"ED", blake2b512(file).to_vec())
            } else {
                (b"Ed", file.to_vec())
            };
            let sig = self.pair.sign(&signed);
            let mut bin1 = alg.to_vec();
            bin1.extend_from_slice(&self.id);
            bin1.extend_from_slice(sig.as_ref());
            let trusted = "timestamp:1797000000\tfile:fd-rules.json\thashed";
            let mut global = sig.as_ref().to_vec();
            global.extend_from_slice(trusted.as_bytes());
            let gsig = self.pair.sign(&global);
            format!(
                "untrusted comment: signature from minisign secret key\n{}\ntrusted comment: {trusted}\n{}\n",
                b64(&bin1),
                b64(gsig.as_ref())
            )
        }
        fn sign(&self, file: &[u8]) -> String {
            self.sign_as(file, true)
        }
    }

    const FILE: &str = r#"{"schema":2,"generated":"2099-01-01T00:00:00Z","rulesets":[]}"#;

    fn dir() -> PathBuf {
        let d = crate::test_dirs::root().join("fd-rules-feed");
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn stats(_: &str) -> Result<tempo_core::fd_rules::RulesStats, String> {
        Ok(tempo_core::fd_rules::RulesStats {
            generated: "2099-01-01T00:00:00Z".into(),
            rules_year: 2099,
            sections: 85,
        })
    }

    /// One check against a stand-in server serving `file` and `sig`; counts the installs.
    fn run(
        d: &Path,
        key: &str,
        file: &str,
        sig: Option<String>,
        installs: &AtomicUsize,
    ) -> Result<Outcome, Refused> {
        run_at(d, key, file, sig, installs, 1_000)
    }

    /// [`run`] at `now`. A signature of `None` is one the server did not send (a 404).
    fn run_at(
        d: &Path,
        key: &str,
        file: &str,
        sig: Option<String>,
        installs: &AtomicUsize,
        now: i64,
    ) -> Result<Outcome, Refused> {
        let body = file.to_string();
        check(
            d,
            key,
            now,
            move |_| {
                Ok(Fetched::Body {
                    text: body,
                    etag: "\"e1\"".into(),
                })
            },
            move || {
                sig.ok_or_else(|| {
                    Refused::Network("HTTP status client error (404 Not Found)".to_string())
                })
            },
            stats,
            |_| {
                installs.fetch_add(1, Ordering::SeqCst);
                Ok(LiveInstall::Installed {
                    generated: "2099-01-01T00:00:00Z".into(),
                    added: vec!["zzqp".into()],
                    changed: vec![],
                    removed: vec![],
                })
            },
        )
    }

    #[test]
    fn the_blake2b_the_tests_sign_with_is_blake2b() {
        // RFC 7693 Appendix A: BLAKE2b-512("abc").
        let want = "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d1\
                    7d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923";
        let got: String = blake2b512(b"abc")
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(got, want);
    }

    #[test]
    fn a_correctly_signed_file_is_put_in_use_and_kept_with_its_signature() {
        let d = dir();
        let k = TestKey::new(1);
        let n = AtomicUsize::new(0);
        let got = run(&d, &k.public(), FILE, Some(k.sign(FILE.as_bytes())), &n);
        assert_eq!(
            got,
            Ok(Outcome::Installed {
                added: vec!["zzqp".into()],
                changed: vec![]
            })
        );
        assert_eq!(n.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read_to_string(file_path(&d)).unwrap(), FILE);
        let m = read_meta(&d);
        assert_eq!(m.etag, "\"e1\"");
        assert_eq!(m.generated, "2099-01-01T00:00:00Z");
        assert_eq!(m.last_result, "installed");
        // ...and the copy kept on disk is the one the next start uses.
        assert_eq!(startup_text(&d, &k.public()), Ok(Some(FILE.to_string())));
    }

    /// Every way a file can fail its signature: refused, never installed, nothing written, the
    /// kept copy and its ETag untouched, and the status says why.
    #[test]
    fn a_tampered_unsigned_or_foreign_signed_file_is_refused_and_the_rules_in_use_kept() {
        let d = dir();
        let k = TestKey::new(1);
        let other = TestKey::new(2);
        let same_id_other = TestKey::new(1);
        let n = AtomicUsize::new(0);
        // A good file kept first, so "kept" is visible.
        run(&d, &k.public(), FILE, Some(k.sign(FILE.as_bytes())), &n).unwrap();
        let kept = std::fs::read(file_path(&d)).unwrap();
        let tampered = FILE.replace("2099", "2098");
        let cases: Vec<(&str, String, Option<String>)> = vec![
            (
                "altered after signing",
                tampered.clone(),
                Some(k.sign(FILE.as_bytes())),
            ),
            (
                "signed by another key",
                tampered.clone(),
                Some(other.sign(tampered.as_bytes())),
            ),
            (
                "another key under our key id",
                tampered.clone(),
                Some(same_id_other.sign(tampered.as_bytes())),
            ),
            (
                "legacy (not prehashed) signature",
                tampered.clone(),
                Some(k.sign_as(tampered.as_bytes(), false)),
            ),
            (
                "garbage signature",
                tampered.clone(),
                Some("not a signature".into()),
            ),
        ];
        for (what, file, sig) in cases {
            let before = n.load(Ordering::SeqCst);
            let shown = Meta {
                fetched_at: 0,
                last_result: "installed".into(),
                last_detail: String::new(),
                sig_mismatch: false,
                ..read_meta(&d)
            };
            write_meta(&d, &shown);
            // The first time, nothing is said: it may be a publish caught between its two files.
            let got = run_at(&d, &k.public(), &file, sig.clone(), &n, 1_000);
            assert!(matches!(got, Err(Refused::Signature(_))), "{what}: {got:?}");
            assert_eq!(
                read_meta(&d),
                Meta {
                    attempted_at: 1_000,
                    sig_mismatch: true,
                    ..shown.clone()
                },
                "{what}: the first time, only the attempt is kept"
            );
            // The next check finds the same: said.
            let got = run_at(&d, &k.public(), &file, sig, &n, 2_000);
            assert!(matches!(got, Err(Refused::Signature(_))), "{what}: {got:?}");
            assert_eq!(n.load(Ordering::SeqCst), before, "{what}: never installed");
            assert_eq!(
                std::fs::read(file_path(&d)).unwrap(),
                kept,
                "{what}: kept copy untouched"
            );
            let m = read_meta(&d);
            assert_eq!(m.last_result, "refusedSignature", "{what}");
            assert_eq!(m.fetched_at, 2_000, "{what}: the server was reached");
            assert_eq!(
                m.etag, "\"e1\"",
                "{what}: the ETag of the copy in use stays"
            );
            assert_eq!(m.generated, "2099-01-01T00:00:00Z", "{what}");
        }
    }

    /// A build with no key does what the button did before signing: it downloads the file from
    /// the site, unsigned, validates it, keeps it for the next start and puts nothing in use. It
    /// fetches no signature, and a second press with the same file changes nothing.
    #[test]
    fn with_no_key_the_button_keeps_an_unsigned_file_for_the_next_start_as_before() {
        let d = dir();
        let sent = std::sync::Mutex::new(Vec::<String>::new());
        let press = |now: i64| {
            check(
                &d,
                "",
                now,
                |etag| {
                    sent.lock().unwrap().push(etag.to_string());
                    Ok(Fetched::Body {
                        text: FILE.into(),
                        etag: "\"e1\"".into(),
                    })
                },
                || panic!("no signature is fetched by a build with no key"),
                stats,
                |_| panic!("nothing is put in use by a build with no key"),
            )
        };
        assert_eq!(press(7), Ok(Outcome::NextLaunch));
        assert_eq!(std::fs::read_to_string(file_path(&d)).unwrap(), FILE);
        let m = read_meta(&d);
        assert_eq!(
            (m.generated.as_str(), m.rules_year, m.fetched_at),
            ("2099-01-01T00:00:00Z", 2099, 7)
        );
        assert_eq!(
            m.etag, "",
            "no ETag is kept: every press fetches, as before"
        );
        assert_eq!(press(8), Ok(Outcome::Current), "the same file again");
        assert_eq!(read_meta(&d).fetched_at, 8);
        assert_eq!(*sent.lock().unwrap(), vec![String::new(), String::new()]);
        // ...and that unsigned copy is the one the next start uses.
        assert_eq!(startup_text(&d, ""), Ok(Some(FILE.to_string())));
        assert_eq!(file_url(""), "https://hamradiotools.io/nexus/fd-rules.json");
    }

    /// A build with no key makes no automatic request at all; the same build with a key does
    /// (the control).
    #[test]
    fn with_no_key_no_automatic_check_runs() {
        let ran = Arc::new(AtomicUsize::new(0));
        let r = ran.clone();
        let h = spawn_checker(
            "",
            Duration::ZERO,
            Duration::from_millis(1),
            Meta::default,
            || i64::MAX,
            move || {
                r.fetch_add(1, Ordering::SeqCst);
            },
        );
        assert!(h.is_none(), "no thread at all");
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(ran.load(Ordering::SeqCst), 0);

        let keyed = Arc::new(AtomicUsize::new(0));
        let k = keyed.clone();
        let _h = spawn_checker(
            &TestKey::new(1).public(),
            Duration::ZERO,
            Duration::from_millis(1),
            Meta::default,
            || 0,
            move || {
                k.fetch_add(1, Ordering::SeqCst);
            },
        );
        let t0 = std::time::Instant::now();
        while keyed.load(Ordering::SeqCst) == 0 && t0.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(keyed.load(Ordering::SeqCst), 1, "with a key it checks");
    }

    /// A signed file and its signature come from the same place, so a publish never leaves
    /// one host serving a new file beside another host's old signature.
    #[test]
    fn a_keyed_build_fetches_the_file_and_its_signature_from_one_host() {
        let key = TestKey::new(1).public();
        let host = |u: &str| u.split('/').take(3).collect::<Vec<_>>().join("/");
        assert_eq!(host(file_url(&key)), host(SIG_URL));
        assert_eq!(format!("{}.minisig", file_url(&key)), SIG_URL);
    }

    /// Standard base64, for reading the updater's key out of `tauri.conf.json`.
    fn b64_decode(s: &str) -> Vec<u8> {
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = Vec::new();
        let (mut acc, mut bits) = (0u32, 0u32);
        for c in s.bytes().filter(|c| *c != b'=' && !c.is_ascii_whitespace()) {
            let v = A.iter().position(|a| *a == c).expect("base64") as u32;
            acc = (acc << 6) | v;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((acc >> bits) as u8);
            }
        }
        out
    }

    /// Why `key` cannot be this build's rules-signing key, given the updater's public key line.
    fn not_a_rules_key(key: &str, updater: &str) -> Result<(), String> {
        if key.is_empty() {
            return Ok(());
        }
        minisign_verify::PublicKey::from_base64(key).map_err(|e| format!("unreadable: {e}"))?;
        // Bytes 2..10 are the key id: a different key has a different id as well.
        if key == updater || b64_decode(key).get(2..10) == b64_decode(updater).get(2..10) {
            return Err("it is the updater's key".into());
        }
        Ok(())
    }

    /// The rules key is never the updater's: one key leaking must not sign for both. Empty (no
    /// key yet) passes; a pasted updater key, or an unreadable one, fails (the controls).
    #[test]
    fn the_rules_key_is_not_the_updaters_key() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let file = b64_decode(conf["plugins"]["updater"]["pubkey"].as_str().unwrap());
        let file = String::from_utf8(file).unwrap();
        let updater = file.lines().nth(1).unwrap().trim().to_string();
        assert!(updater.starts_with("RW"), "{updater}");
        assert_eq!(not_a_rules_key(PUBLIC_KEY, &updater), Ok(()));
        assert!(not_a_rules_key(&updater, &updater).is_err());
        assert!(not_a_rules_key("RWnotakey", &updater).is_err());
        assert_eq!(not_a_rules_key(&TestKey::new(1).public(), &updater), Ok(()));
    }

    #[test]
    fn a_kept_copy_without_a_good_signature_is_not_used_at_startup() {
        let d = dir();
        let k = TestKey::new(1);
        assert_eq!(startup_text(&d, &k.public()), Ok(None), "nothing kept");
        // An earlier build's download: no signature beside it.
        std::fs::write(file_path(&d), FILE).unwrap();
        write_meta(
            &d,
            &Meta {
                etag: "\"old\"".into(),
                ..Meta::default()
            },
        );
        assert!(startup_text(&d, &k.public()).is_err());
        assert_eq!(
            read_meta(&d).etag,
            "",
            "its ETag is forgotten, so it is fetched again"
        );
        // Edited after it was kept.
        std::fs::write(sig_path(&d), k.sign(FILE.as_bytes())).unwrap();
        assert_eq!(startup_text(&d, &k.public()), Ok(Some(FILE.to_string())));
        std::fs::write(file_path(&d), FILE.replace("2099", "2098")).unwrap();
        assert!(startup_text(&d, &k.public()).is_err());
    }

    #[test]
    fn a_file_that_would_change_a_running_contest_is_not_kept() {
        let d = dir();
        let k = TestKey::new(1);
        let got = check(
            &d,
            &k.public(),
            5,
            |_| {
                Ok(Fetched::Body {
                    text: FILE.into(),
                    etag: "\"e2\"".into(),
                })
            },
            || Ok(k.sign(FILE.as_bytes())),
            stats,
            |_| Err(LiveRefusal::Running(vec!["ohqp".into()])),
        );
        assert_eq!(got, Ok(Outcome::Waiting(vec!["ohqp".into()])));
        assert!(
            !file_path(&d).exists(),
            "not written, so a restart cannot apply it"
        );
        let m = read_meta(&d);
        assert_eq!(m.etag, "", "no ETag: the next check fetches it again");
        assert_eq!(
            (m.last_result.as_str(), m.last_detail.as_str()),
            ("waiting", "ohqp")
        );
    }

    #[test]
    fn the_kept_etag_is_sent_and_a_304_changes_nothing() {
        let d = dir();
        let k = TestKey::new(1);
        let n = AtomicUsize::new(0);
        run(&d, &k.public(), FILE, Some(k.sign(FILE.as_bytes())), &n).unwrap();
        let sent = std::sync::Mutex::new(String::new());
        let got = check(
            &d,
            &k.public(),
            9,
            |etag| {
                *sent.lock().unwrap() = etag.to_string();
                Ok(Fetched::NotModified)
            },
            || panic!("no signature fetch on a 304"),
            stats,
            |_| panic!("no install on a 304"),
        );
        assert_eq!(got, Ok(Outcome::Current));
        assert_eq!(*sent.lock().unwrap(), "\"e1\"");
        assert_eq!(read_meta(&d).fetched_at, 9);
    }

    /// The switch turned off while a check is in flight stays off when the check ends.
    #[test]
    fn a_check_in_flight_never_turns_the_switch_back_on() {
        let d = dir();
        let k = TestKey::new(1);
        let got = check(
            &d,
            &k.public(),
            5,
            |_| {
                set_auto(&d, false);
                Ok(Fetched::NotModified)
            },
            || panic!("no signature fetch on a 304"),
            stats,
            |_| panic!("no install on a 304"),
        );
        assert_eq!(got, Ok(Outcome::Current));
        let m = read_meta(&d);
        assert_eq!(m.auto, Some(false));
        assert!(!m.auto_on());
        assert_eq!(m.attempted_at, 5);
    }

    #[test]
    fn a_signed_file_this_build_cannot_run_is_refused() {
        let d = dir();
        let k = TestKey::new(1);
        let got = check(
            &d,
            &k.public(),
            5,
            |_| {
                Ok(Fetched::Body {
                    text: FILE.into(),
                    etag: String::new(),
                })
            },
            || Ok(k.sign(FILE.as_bytes())),
            |_| Err("schema 3 (this build reads schema 2)".into()),
            |_| panic!("an invalid file is never installed"),
        );
        assert!(matches!(got, Err(Refused::Invalid(_))));
        assert!(!file_path(&d).exists());
    }

    // ---- The schedule. ---------------------------------------------------------------------

    /// An address nothing listens on: a connection to it is refused at once, as an offline
    /// station's is (DNS, no route and TLS failures end in the same `Err` from the fetch).
    fn unreachable_url() -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        format!("http://127.0.0.1:{port}/fd-rules.json")
    }

    fn checked_before() -> Meta {
        Meta {
            generated: "2098-01-01T00:00:00Z".into(),
            rules_year: 2098,
            fetched_at: 500,
            etag: "\"e0\"".into(),
            auto: None,
            attempted_at: 500,
            last_result: "current".into(),
            last_detail: String::new(),
            sig_mismatch: false,
        }
    }

    /// An offline station sees nothing from the automatic check: the status keeps the last
    /// check that reached the file (no "failed" line), only the attempt's time is kept, and the
    /// next attempt is a day later. That holds whether the file or its signature could not be
    /// reached; a signature that could not be fetched for want of a connection is not a refusal.
    #[test]
    fn with_no_connection_a_check_shows_nothing_and_the_next_is_a_day_later() {
        let d = dir();
        let k = TestKey::new(1);
        write_meta(&d, &checked_before());
        let url = unreachable_url();
        let got = check(
            &d,
            &k.public(),
            1_000,
            |etag| http_fetch(&url, etag),
            || panic!("no signature fetch without the file"),
            stats,
            |_| panic!("nothing is put in use"),
        );
        assert!(matches!(got, Err(Refused::Network(_))), "{got:?}");
        let after = read_meta(&d);
        assert_eq!(
            after,
            Meta {
                attempted_at: 1_000,
                ..checked_before()
            },
            "only the attempt's time changes"
        );
        assert!(
            !due(&after, 1_000 + CHECK_EVERY_SECS - 1, false),
            "no early retry"
        );
        assert!(
            due(&after, 1_000 + CHECK_EVERY_SECS, false),
            "the next daily slot"
        );

        let sig_url = unreachable_url();
        let got = check(
            &d,
            &k.public(),
            2_000,
            |_| {
                Ok(Fetched::Body {
                    text: FILE.into(),
                    etag: "\"e1\"".into(),
                })
            },
            || http_fetch_sig(&sig_url),
            stats,
            |_| panic!("nothing is put in use"),
        );
        assert!(matches!(got, Err(Refused::Network(_))), "{got:?}");
        assert_eq!(
            read_meta(&d),
            Meta {
                attempted_at: 2_000,
                ..checked_before()
            }
        );
    }

    /// One quiet line per spell without a connection: the first failure writes a debug line,
    /// the next ones nothing, and a check that reaches the server ends the spell. A refusal is
    /// not a connection failure, and is logged as before.
    #[test]
    fn an_offline_spell_writes_one_debug_line() {
        let offline = AtomicBool::new(false);
        let net = Err(Refused::Network("dns error".into()));
        assert!(matches!(auto_log(&offline, &net), AutoLog::Debug(l) if l.contains("dns error")));
        assert_eq!(auto_log(&offline, &net), AutoLog::Nothing, "the same spell");
        assert_eq!(
            auto_log(&offline, &net),
            AutoLog::Nothing,
            "still the same spell"
        );
        assert_eq!(auto_log(&offline, &Ok(Outcome::Current)), AutoLog::Nothing);
        assert!(
            matches!(auto_log(&offline, &net), AutoLog::Debug(_)),
            "a new spell after a check that reached the server"
        );
        let refused = Err(Refused::Signature("signature does not match".into()));
        assert!(
            matches!(auto_log(&offline, &refused), AutoLog::Info(l) if l.contains("signature"))
        );
        assert!(matches!(auto_log(&offline, &net), AutoLog::Debug(_)));
    }

    /// The thread itself, against an unreachable address: the startup check fails and is not
    /// tried again sooner than the daily slot, however often the thread wakes.
    #[test]
    fn a_failed_startup_check_is_not_retried_before_the_daily_slot() {
        let d = dir();
        let k = TestKey::new(1);
        write_meta(&d, &checked_before());
        let url = unreachable_url();
        // A day after the last attempt: due by the clock, so only the failed check's own
        // attempt time can hold the thread back.
        const NOW: i64 = 500 + CHECK_EVERY_SECS;
        let ran = Arc::new(AtomicUsize::new(0));
        let r = ran.clone();
        let (dm, dc, key) = (d.clone(), d.clone(), k.public());
        let _h = spawn_checker(
            &key.clone(),
            Duration::ZERO,
            Duration::from_millis(1),
            move || read_meta(&dm),
            || NOW,
            move || {
                r.fetch_add(1, Ordering::SeqCst);
                let got = check(
                    &dc,
                    &key,
                    NOW,
                    |etag| http_fetch(&url, etag),
                    || panic!("no signature fetch without the file"),
                    stats,
                    |_| panic!("nothing is put in use"),
                );
                assert!(matches!(got, Err(Refused::Network(_))), "{got:?}");
            },
        );
        let t0 = std::time::Instant::now();
        while ran.load(Ordering::SeqCst) == 0 && t0.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(
            ran.load(Ordering::SeqCst),
            1,
            "one attempt, then the daily slot"
        );
        assert_eq!(read_meta(&d).last_result, "current", "nothing to show");
    }

    #[test]
    fn the_check_is_due_once_per_launch_then_daily_and_never_while_switched_off() {
        let on = Meta {
            attempted_at: 1_000,
            ..Meta::default()
        };
        assert!(due(&on, 1_001, true), "at startup");
        assert!(!due(&on, 1_000 + CHECK_EVERY_SECS - 1, false));
        assert!(due(&on, 1_000 + CHECK_EVERY_SECS, false), "a day later");
        let off = Meta {
            auto: Some(false),
            ..on.clone()
        };
        assert!(!due(&off, 1_001, true));
        assert!(!due(&off, i64::MAX, false));
    }

    /// Startup never waits for the check: the thread is handed back while a check is stuck
    /// mid-fetch. And with the switch off, it never checks at all; on, it does (the control).
    #[test]
    fn the_check_never_blocks_startup_and_never_runs_switched_off() {
        let ran = Arc::new(AtomicUsize::new(0));
        let (stuck_tx, stuck_rx) = std::sync::mpsc::channel::<()>();
        let stuck_rx = std::sync::Mutex::new(stuck_rx);
        let r = ran.clone();
        // "Startup" is the thread that calls `spawn_checker`; it must be handed back while the
        // check is stuck on a fetch that never answers.
        let (back_tx, back_rx) = std::sync::mpsc::channel::<()>();
        std::thread::spawn(move || {
            let h = spawn_checker(
                "RWkey",
                Duration::ZERO,
                Duration::from_millis(5),
                Meta::default,
                || 0,
                move || {
                    r.fetch_add(1, Ordering::SeqCst);
                    let _ = stuck_rx.lock().unwrap().recv();
                },
            );
            let _ = back_tx.send(());
            drop(h);
        });
        back_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("startup was handed back at once, with the check still in flight");
        let t0 = std::time::Instant::now();
        while ran.load(Ordering::SeqCst) == 0 && t0.elapsed() < Duration::from_secs(10) {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(
            ran.load(Ordering::SeqCst),
            1,
            "the check ran, on its own thread"
        );
        drop(stuck_tx);

        let off = Arc::new(AtomicUsize::new(0));
        let o = off.clone();
        let _h = spawn_checker(
            "RWkey",
            Duration::ZERO,
            Duration::from_millis(1),
            || Meta {
                auto: Some(false),
                ..Meta::default()
            },
            || i64::MAX,
            move || {
                o.fetch_add(1, Ordering::SeqCst);
            },
        );
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(off.load(Ordering::SeqCst), 0, "switched off: never checked");
    }

    // ---- A server that answers, but not with a good pair. ---------------------------------

    /// An HTTP server on 127.0.0.1 for `requests` requests: each is answered `status` with `body`,
    /// and its head (request line and headers) is handed back as it came.
    fn serve(
        status: &'static str,
        body: &'static str,
        requests: usize,
    ) -> (String, std::sync::mpsc::Receiver<String>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for _ in 0..requests {
                let Ok((mut s, _)) = l.accept() else { return };
                let mut head = Vec::new();
                let mut b = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") && s.read(&mut b).unwrap_or(0) == 1 {
                    head.push(b[0]);
                }
                let _ = tx.send(String::from_utf8_lossy(&head).into_owned());
                let _ = write!(
                    s,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        (base, rx)
    }

    /// A signature the server did not send (a 404 mid-publish or on a broken publish, a 5xx, a
    /// 429) is a failure to fetch it, exactly as the same answer for the file is: nothing shown,
    /// only the attempt's time kept, and the button says it could not fetch the update. Only a
    /// signature that arrived and does not match the file is a refusal.
    #[test]
    fn a_signature_the_server_did_not_send_is_a_failure_to_fetch_like_the_file() {
        let d = dir();
        let k = TestKey::new(1);
        for status in [
            "404 Not Found",
            "500 Internal Server Error",
            "503 Service Unavailable",
            "429 Too Many Requests",
        ] {
            write_meta(&d, &checked_before());
            let (base, _) = serve(status, "nope", 1);
            let got = check(
                &d,
                &k.public(),
                1_000,
                |_| {
                    Ok(Fetched::Body {
                        text: FILE.into(),
                        etag: "\"e1\"".into(),
                    })
                },
                || http_fetch_sig(&format!("{base}/fd-rules.json.minisig")),
                stats,
                |_| panic!("nothing is put in use"),
            );
            let Err(r @ Refused::Network(why)) = &got else {
                panic!("{status}: {got:?}")
            };
            assert!(why.contains(&status[..3]), "{status}: {why}");
            assert_eq!(
                read_meta(&d),
                Meta {
                    attempted_at: 1_000,
                    ..checked_before()
                },
                "{status}: only the attempt's time"
            );
            let said = r.to_string();
            assert!(
                said.contains("couldn't fetch the rules update")
                    && said.contains("try again later"),
                "{status}: {said}"
            );
        }
        // CONTROL: the same answer for the file was already quiet.
        write_meta(&d, &checked_before());
        let (base, _) = serve("404 Not Found", "nope", 1);
        let got = check(
            &d,
            &k.public(),
            1_000,
            |etag| http_fetch(&format!("{base}/fd-rules.json"), etag),
            || panic!("no signature fetch without the file"),
            stats,
            |_| panic!("nothing is put in use"),
        );
        assert!(matches!(got, Err(Refused::Network(_))), "{got:?}");
    }

    /// One publish replaces the file and then its signature, so a check between the two meets a
    /// new file beside an old signature. A file and signature that do not match are therefore
    /// said only when the next check that reaches the server finds the same, and then as "didn't
    /// match", not as a refused signature. A check in between that finds a good pair starts over;
    /// one that cannot reach the server does not.
    #[test]
    fn a_file_and_signature_that_do_not_match_are_said_only_the_second_time_in_a_row() {
        let d = dir();
        let k = TestKey::new(1);
        let n = AtomicUsize::new(0);
        let newer = FILE.replace("\"rulesets\"", "\"rulesets\" ");
        let old_sig = || Some(k.sign(FILE.as_bytes()));
        write_meta(&d, &checked_before());

        let got = run_at(&d, &k.public(), &newer, old_sig(), &n, 1_000);
        assert!(matches!(got, Err(Refused::Signature(_))), "{got:?}");
        assert_eq!(
            read_meta(&d),
            Meta {
                attempted_at: 1_000,
                sig_mismatch: true,
                ..checked_before()
            },
            "the first time: nothing shown, only the attempt kept"
        );

        let got = run_at(&d, &k.public(), &newer, old_sig(), &n, 2_000);
        let Err(r @ Refused::Signature(_)) = &got else {
            panic!("{got:?}")
        };
        let said = r.to_string();
        assert!(
            said.contains("didn't match") && !said.contains("refused"),
            "{said}"
        );
        let m = read_meta(&d);
        assert_eq!(
            (m.last_result.as_str(), m.fetched_at),
            ("refusedSignature", 2_000),
            "the second time in a row: said"
        );
        assert!(
            m.last_detail.contains("does not match"),
            "{}",
            m.last_detail
        );

        // A good pair starts over.
        run_at(&d, &k.public(), FILE, old_sig(), &n, 3_000).unwrap();
        assert!(!read_meta(&d).sig_mismatch);
        run_at(&d, &k.public(), &newer, old_sig(), &n, 4_000).unwrap_err();
        let m = read_meta(&d);
        assert_eq!(
            (m.last_result.as_str(), m.fetched_at, m.sig_mismatch),
            ("installed", 3_000, true),
            "after a good check, the first mismatch is quiet again"
        );
        // A check that cannot reach the server in between does not.
        let url = unreachable_url();
        check(
            &d,
            &k.public(),
            5_000,
            |etag| http_fetch(&url, etag),
            || panic!("no signature fetch without the file"),
            stats,
            |_| panic!("nothing is put in use"),
        )
        .unwrap_err();
        run_at(&d, &k.public(), &newer, old_sig(), &n, 6_000).unwrap_err();
        assert_eq!(read_meta(&d).last_result, "refusedSignature");
    }

    /// A newer file put in use that cannot be kept on disk says what is true: it is in use until
    /// Nexus restarts. One that was not put in use (kept for the next start) and cannot be kept
    /// is a plain failure to save, with the rules in use as they were.
    #[test]
    fn rules_put_in_use_but_not_saved_say_so() {
        let d = dir();
        let k = TestKey::new(1);
        let n = AtomicUsize::new(0);
        // The file's place is taken by a folder, so it cannot be written.
        std::fs::create_dir_all(file_path(&d).join("x")).unwrap();
        let got = run(&d, &k.public(), FILE, Some(k.sign(FILE.as_bytes())), &n);
        assert_eq!(n.load(Ordering::SeqCst), 1, "put in use");
        let Err(r @ Refused::InUseNotKept(_)) = &got else {
            panic!("{got:?}")
        };
        let said = r.to_string();
        assert!(
            said.contains("in use")
                && said.contains("restart")
                && !said.contains("Nothing changed"),
            "{said}"
        );
        assert_eq!(read_meta(&d).last_result, "failedInUse");

        // CONTROL: kept for the next start, so nothing was put in use.
        let got = check(
            &d,
            &k.public(),
            2_000,
            |_| {
                Ok(Fetched::Body {
                    text: FILE.into(),
                    etag: "\"e2\"".into(),
                })
            },
            || Ok(k.sign(FILE.as_bytes())),
            stats,
            |_| {
                Ok(LiveInstall::NextLaunch {
                    generated: "2099-01-01T00:00:00Z".into(),
                })
            },
        );
        let Err(r @ Refused::Disk(_)) = &got else {
            panic!("{got:?}")
        };
        assert!(r.to_string().contains("couldn't save"), "{r}");
        assert_eq!(read_meta(&d).last_result, "failed");
    }

    /// When the newer signature is saved and the newer file then is not, the older signature is
    /// put back, so the next start still reads the older pair: "the older rules are used" stays
    /// true. A pair left half-replaced would fail its check there and fall to the bundled rules.
    #[test]
    fn a_file_not_saved_leaves_the_older_pair_usable_at_the_next_start() {
        let d = dir();
        let k = TestKey::new(1);
        let n = AtomicUsize::new(0);
        run(&d, &k.public(), FILE, Some(k.sign(FILE.as_bytes())), &n).unwrap();
        assert_eq!(
            startup_text(&d, &k.public()).unwrap().as_deref(),
            Some(FILE)
        );

        // The newer file's temp place is taken by a folder: its signature saves, the file does not.
        let newer = FILE.replace("\"rulesets\"", "\"rulesets\" ");
        let tmp = file_path(&d).with_extension(format!("{}.tmp", std::process::id()));
        std::fs::create_dir_all(tmp.join("x")).unwrap();
        let got = run_at(
            &d,
            &k.public(),
            &newer,
            Some(k.sign(newer.as_bytes())),
            &n,
            2_000,
        );
        assert!(matches!(got, Err(Refused::InUseNotKept(_))), "{got:?}");
        assert_eq!(
            startup_text(&d, &k.public()).unwrap().as_deref(),
            Some(FILE),
            "the next start uses the older rules"
        );

        // A newer pair that saves still replaces it.
        std::fs::remove_dir_all(&tmp).unwrap();
        run_at(
            &d,
            &k.public(),
            &newer,
            Some(k.sign(newer.as_bytes())),
            &n,
            3_000,
        )
        .unwrap();
        assert_eq!(
            startup_text(&d, &k.public()).unwrap().as_deref(),
            Some(newer.as_str())
        );
    }

    /// The same failure with no older signature on disk (an earlier unkeyed build kept an
    /// unsigned file, which is every install upgrading to a keyed build): the newer signature is
    /// removed rather than left beside the older file, and the older file is untouched. The next
    /// start refuses the unsigned file and uses the bundled rules, never an unverified file.
    #[test]
    fn a_file_not_saved_with_no_older_signature_removes_the_new_one() {
        let d = dir();
        let k = TestKey::new(1);
        let n = AtomicUsize::new(0);
        std::fs::write(file_path(&d), FILE).unwrap();
        assert!(!sig_path(&d).exists());

        let newer = FILE.replace("\"rulesets\"", "\"rulesets\" ");
        let tmp = file_path(&d).with_extension(format!("{}.tmp", std::process::id()));
        std::fs::create_dir_all(tmp.join("x")).unwrap();
        let got = run(&d, &k.public(), &newer, Some(k.sign(newer.as_bytes())), &n);
        assert!(matches!(got, Err(Refused::InUseNotKept(_))), "{got:?}");
        assert!(!sig_path(&d).exists(), "the new signature is removed");
        assert_eq!(std::fs::read_to_string(file_path(&d)).unwrap(), FILE);
        assert!(startup_text(&d, &k.public()).is_err());
    }

    /// What the two requests carry, which the privacy sentence in Settings and the guide states:
    /// no User-Agent, no cookie, nothing about the station or this copy of Nexus; the file's
    /// request also sends back the kept file's ETag. A header added to either fails here first,
    /// so that sentence is changed with it.
    #[test]
    fn the_requests_carry_nothing_that_names_nexus_or_the_station() {
        let (base, heads) = serve("200 OK", "x", 2);
        let _ = http_fetch(&format!("{base}/fd-rules.json"), "\"e1\"");
        let _ = http_fetch_sig(&format!("{base}/fd-rules.json.minisig"));
        let names = |head: String| {
            let mut v: Vec<String> = head
                .lines()
                .skip(1)
                .filter(|l| !l.is_empty())
                .map(|l| l.split(':').next().unwrap().trim().to_ascii_lowercase())
                .collect();
            v.sort();
            v
        };
        let wait = Duration::from_secs(10);
        assert_eq!(
            names(heads.recv_timeout(wait).unwrap()),
            ["accept", "accept-encoding", "host", "if-none-match"],
            "the file"
        );
        assert_eq!(
            names(heads.recv_timeout(wait).unwrap()),
            ["accept", "accept-encoding", "host"],
            "the signature"
        );
    }
}
