//! Live DXpedition feed (the `live` feature): NG3K ADXO (the forward **calendar**
//! of announced operations — dates, entity, bands, modes) overlaid with ClubLog
//! `expeditions.php` (which calls are **active on the air now**) and ClubLog's
//! most-wanted ranks. Each plan's location comes from [`crate::dxcc`] so
//! distance/bearing/region work.
//!
//! # How often each source is asked
//!
//! [`fetch_plans`] runs on every propagation snapshot, so it must never be what decides how
//! often a third party is asked. Each of the three sources keeps its own answer and its own
//! schedule, and none of them waits on another:
//!
//! | source | asked at most | first retry after a failure |
//! |---|---|---|
//! | NG3K calendar | every 30 min | 5 min |
//! | ClubLog `expeditions.php` | once a day | 1 h |
//! | ClubLog `mostwanted.php` | once every 30 days | 1 h |
//!
//! ⛔ Every ask is recorded before it goes out and counts as a failure until it answers. A
//! failure waits before the next ask: the first retry above, doubling per failure in a row,
//! never longer than the normal period. A source that has never answered gets the same
//! back-off — "nothing kept" is not a reason to ask again, and that gap is how a dead NG3K
//! once had ClubLog asked on every snapshot. The last good answer is served stale meanwhile.
//! One ask per source at a time: a caller that finds an ask out is served what is kept.
//!
//! The two ClubLog answers are written to disk with the time of their last ask
//! ([`set_cache_dir`]), the ask time before the ask goes out, so a restart — even one in the
//! middle of an ask — does not ask ClubLog again before its schedule says so. The file is read
//! again whenever an ask is being decided, under a lock every Nexus sharing the folder takes
//! (one per radio window, or a shack's shared data folder), so they count each other's asks and
//! two cannot decide at once ([`folder_lock`]). A damaged file, or a cache that cannot be written
//! back at start (read-only folder or file, full disk, a file held open), fails closed: the first
//! ask waits an hour ([`load_kept`]).
//! `mostwanted.php` is public and asked as `?api=1`: no key goes with it.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::dxcc;
use crate::dxped::{DxpeditionPlan, Ft8DxpMode};
use crate::geo::latlon_to_maidenhead;
use crate::model::Band;

const UA: &str = "nexus-propagation/0.1 (+ham radio propagation nowcast)";

const NG3K_URL: &str = "https://www.ng3k.com/Misc/adxo.html";
const EXPEDITIONS_URL: &str = "https://clublog.org/expeditions.php?api=1";
/// Public: ClubLog asks for `api=1` here, not an application key.
const MOST_WANTED_URL: &str = "https://clublog.org/mostwanted.php?api=1";

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// When a source may be asked again (seconds).
#[derive(Clone, Copy)]
struct Schedule {
    /// The wait after a success.
    period: i64,
    /// The wait after the first failure in a row; doubles per further failure, capped at `period`.
    first_retry: i64,
}

/// NG3K updates its page about daily; half an hour keeps a new announcement prompt.
const NG3K_SCHEDULE: Schedule = Schedule {
    period: 1800,
    first_retry: 300,
};
/// ClubLog's own limit for `expeditions.php`: once a day.
const EXPEDITIONS_SCHEDULE: Schedule = Schedule {
    period: 86_400,
    first_retry: 3600,
};
/// ClubLog's own limit for `mostwanted.php`: once a month.
const MOST_WANTED_SCHEDULE: Schedule = Schedule {
    period: 30 * 86_400,
    first_retry: 3600,
};

/// The two ClubLog answers on disk, beside each other in the folder [`set_cache_dir`] names.
const EXPEDITIONS_FILE: &str = "clublog_expeditions.json";
const MOST_WANTED_FILE: &str = "clublog_mostwanted.json";
/// Locked by every Nexus sharing the folder while it decides an ask ([`folder_lock`]).
const LOCK_FILE: &str = "clublog.lock";

/// One source's last good answer and when it was last asked. What is written to disk for the
/// ClubLog sources.
#[derive(Serialize, Deserialize)]
struct Kept<T> {
    data: Option<T>,
    /// Unix seconds of the last ask, success or failure; 0 = never asked.
    asked_unix: i64,
    /// Failures in a row since the last success. An ask still out counts as one.
    failures: u32,
}

impl<T> Kept<T> {
    const fn new() -> Self {
        Kept {
            data: None,
            asked_unix: 0,
            failures: 0,
        }
    }

    /// As "asked now, failed (at least) once", keeping any answer.
    fn held(self, now: i64) -> Self {
        Kept {
            asked_unix: now,
            failures: self.failures.max(1),
            data: self.data,
        }
    }

    fn due(&self, s: Schedule, now: i64) -> bool {
        if self.asked_unix == 0 {
            return true;
        }
        let wait = match self.failures {
            0 => s.period,
            n => s
                .first_retry
                .saturating_mul(1i64 << (n - 1).min(30))
                .min(s.period),
        };
        now >= self.asked_unix.saturating_add(wait)
    }
}

/// Ask `fetch` when `slot` is due; `keep` is handed the slot after each change (to write it).
///
/// `file` is where a ClubLog slot is kept (`None` for NG3K, which is memory only).
fn refresh<T: Serialize + DeserializeOwned>(
    slot: &Mutex<Kept<T>>,
    s: Schedule,
    now: i64,
    file: Option<&Path>,
    fetch: impl FnOnce() -> Result<T, String>,
) {
    refresh_with(
        slot,
        s,
        now,
        || file.and_then(folder_lock),
        |k| {
            if let Some(f) = file {
                adopt_later(k, f, now);
            }
        },
        |k| {
            if let Some(f) = file {
                write_kept(f, k);
            }
        },
        fetch,
    );
}

/// The lock every Nexus sharing the folder takes around reading a slot's file, deciding and
/// stamping (never around the network wait), so two processes deciding in the same instant
/// cannot both find a source due. An OS file lock (`flock` / `LockFileEx`), released when the
/// handle drops — a process that dies holding it gives it up. `None` when the lock file cannot
/// be opened or locked: then the in-process lock and the re-read are what there is.
fn folder_lock(file: &Path) -> Option<std::fs::File> {
    let f = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(file.with_file_name(LOCK_FILE))
        .ok()?;
    f.lock().ok()?;
    Some(f)
}

/// [`refresh`]'s body: `hold` takes the cross-process lock (held while it is in scope), `look`
/// brings the slot up to date before the decision, `keep` is handed it after each change.
fn refresh_with<T, G>(
    slot: &Mutex<Kept<T>>,
    s: Schedule,
    now: i64,
    hold: impl Fn() -> Option<G>,
    look: impl FnOnce(&mut Kept<T>),
    keep: impl Fn(&Kept<T>),
    fetch: impl FnOnce() -> Result<T, String>,
) {
    {
        let mut k = lock(slot);
        let _held = hold();
        look(&mut k);
        if !k.due(s, now) {
            return;
        }
        // ⛔ Recorded BEFORE the ask goes out, under the lock, and as a failure until it
        // answers. A second caller now finds the source not due and is served what is kept
        // (one ask at a time, without holding the lock over the network); and an ask that
        // never answers — a hang, Nexus closed or killed mid-ask — still counts, on disk too,
        // and backs off like any failure.
        k.asked_unix = now;
        k.failures = k.failures.saturating_add(1);
        keep(&k);
    }
    // A failure leaves the last good answer, served stale.
    if let Ok(v) = fetch() {
        let mut k = lock(slot);
        let _held = hold();
        k.data = Some(v);
        k.failures = 0;
        keep(&k);
    }
}

/// Another Nexus sharing the folder (a second radio's window, a shack's shared data folder) may
/// have asked since this one last looked: its stamp counts here too, or N processes would make
/// N asks a period. One small read, only while an ask is being decided. A file that does not
/// read changes nothing here (this run's own state stands; [`load_kept`] handled it at start).
fn adopt_later<T: DeserializeOwned>(k: &mut Kept<T>, path: &Path, now: i64) {
    if let Ok(Some(disk)) = read_kept::<T>(path) {
        // The same ask, later along (its answer arrived), counts as later too. A stamp in the
        // future is no other run's ask but a wrong clock's, already clamped at load; adopted,
        // it would push the next ask off for ever.
        let later = disk.asked_unix > k.asked_unix
            || (disk.asked_unix == k.asked_unix && disk.failures < k.failures);
        let later = later && disk.asked_unix <= now;
        if later {
            k.asked_unix = disk.asked_unix;
            k.failures = disk.failures;
            if disk.data.is_some() {
                k.data = disk.data;
            }
        }
    }
}

/// What a kept file holds: `Ok(None)` when there is no file, `Err` when there is one that does
/// not read (cut short by a power loss, damaged, unreadable).
fn read_kept<T: DeserializeOwned>(path: &Path) -> Result<Option<Kept<T>>, ()> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    serde_json::from_str::<Kept<T>>(&text)
        .map(Some)
        .map_err(|_| ())
}

/// Write one ClubLog answer and its ask time (tmp + rename). Whether it landed: a full disk, a
/// folder that takes no file, or a target held open or marked read-only (Windows: a virus
/// scanner, a sync client) all say no. The tmp file never outlives a failure. When a write fails
/// at run time, what is in memory still governs this process.
fn write_kept<T: Serialize>(path: &Path, kept: &Kept<T>) -> bool {
    let Ok(text) = serde_json::to_string(kept) else {
        return false;
    };
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let landed = std::fs::write(&tmp, text).is_ok() && std::fs::rename(&tmp, path).is_ok();
    if !landed {
        let _ = std::fs::remove_file(&tmp);
    }
    landed
}

/// What the feed asks the network for — a seam, so the schedule can be driven in tests by a
/// fake that counts asks.
trait Source {
    /// NG3K's ADXO page, parsed.
    fn ng3k(&self) -> Result<Vec<DxpeditionPlan>, String>;
    /// ClubLog's active-expeditions set (uppercased callsigns).
    fn active(&self) -> Result<HashSet<String>, String>;
    /// ClubLog's most-wanted ranks by entity name.
    fn most_wanted(&self) -> Result<HashMap<String, u32>, String>;
}

struct Net(reqwest::blocking::Client);

impl Source for Net {
    fn ng3k(&self) -> Result<Vec<DxpeditionPlan>, String> {
        let html = get_text(&self.0, NG3K_URL, "NG3K")?;
        Ok(parse_adxo(&html))
    }
    fn active(&self) -> Result<HashSet<String>, String> {
        fetch_active(&self.0)
    }
    fn most_wanted(&self) -> Result<HashMap<String, u32>, String> {
        most_wanted(&self.0)
    }
}

/// Every source's kept answer, plus the merged plan list the Needed board reads.
struct Feeds {
    ng3k: Mutex<Kept<Vec<DxpeditionPlan>>>,
    active: Mutex<Kept<HashSet<String>>>,
    wanted: Mutex<Kept<HashMap<String, u32>>>,
    merged: Mutex<Vec<DxpeditionPlan>>,
    /// Where the ClubLog answers are written; `None` keeps them in memory only.
    dir: Mutex<Option<PathBuf>>,
}

static FEEDS: Feeds = Feeds::new();

impl Feeds {
    const fn new() -> Self {
        Feeds {
            ng3k: Mutex::new(Kept::new()),
            active: Mutex::new(Kept::new()),
            wanted: Mutex::new(Kept::new()),
            merged: Mutex::new(Vec::new()),
            dir: Mutex::new(None),
        }
    }

    /// Ask whichever sources are due, then merge what is kept.
    fn plans(&self, src: &dyn Source, now: i64) -> Result<Vec<DxpeditionPlan>, String> {
        refresh_with(
            &self.ng3k,
            NG3K_SCHEDULE,
            now,
            || None::<()>,
            |_| {},
            |_| {},
            || src.ng3k(),
        );
        let dir = lock(&self.dir).clone();
        let file = |name| dir.as_ref().map(|d| d.join(name));
        refresh(
            &self.active,
            EXPEDITIONS_SCHEDULE,
            now,
            file(EXPEDITIONS_FILE).as_deref(),
            || src.active(),
        );
        refresh(
            &self.wanted,
            MOST_WANTED_SCHEDULE,
            now,
            file(MOST_WANTED_FILE).as_deref(),
            || src.most_wanted(),
        );

        let Some(mut plans) = lock(&self.ng3k).data.clone() else {
            return Err("the DXpedition calendar has not been fetched yet".to_string());
        };
        if let Some(active) = lock(&self.active).data.as_ref() {
            for p in &mut plans {
                if active.iter().any(|a| call_matches(a, &p.call)) {
                    // ClubLog confirms it's on air — make sure the window includes now.
                    if p.start_unix > now {
                        p.start_unix = now - 3600;
                    }
                    if p.end_unix <= now {
                        p.end_unix = now + 3600;
                    }
                }
            }
        }
        // ClubLog most-wanted rank. The WorkableCard priority formula weights this.
        if let Some(wanted) = lock(&self.wanted).data.as_ref() {
            for p in &mut plans {
                if p.most_wanted_rank.is_none() {
                    if let Some(info) = dxcc::resolve(&p.call) {
                        p.most_wanted_rank = wanted.get(info.entity).copied();
                    }
                }
            }
        }
        *lock(&self.merged) = plans.clone();
        Ok(plans)
    }

    /// Read both ClubLog answers back from `dir` and write there from now on.
    fn load_from(&self, dir: &Path, now: i64) {
        load_kept(&self.active, &dir.join(EXPEDITIONS_FILE), now);
        load_kept(&self.wanted, &dir.join(MOST_WANTED_FILE), now);
        *lock(&self.dir) = Some(dir.to_path_buf());
    }
}

/// ⛔ Fails CLOSED. What was read is written straight back to the same file, a real write to
/// the real target. If that does not land (a read-only share or folder, a full disk, the file
/// held open or marked read-only), the next ask could not be recorded either, and a Nexus
/// started over and over would ask on every launch — the very pattern this module exists to
/// stop. So the source then starts as "asked now, failed once" (first ask an hour on), keeping
/// any answer it read. A file that is there but does not read starts the same way.
///
/// What remains when nothing can be written: each launch waits an hour from its own start, so
/// launches in a loop ask nothing; a Nexus that stays up past that hour asks once per endpoint,
/// then keeps its schedule in memory only — N such runs ask N times a period, and each restart
/// of one costs one ask per endpoint, an hour on.
fn load_kept<T: Serialize + DeserializeOwned>(slot: &Mutex<Kept<T>>, path: &Path, now: i64) {
    let mut slot = lock(slot);
    let _held = folder_lock(path);
    let mut k = match read_kept(path) {
        // An ask time in the future — a clock that was wrong, a file from a machine that is —
        // is clamped to `now`: left alone it would hold the next ask off until that future
        // date plus a whole period.
        Ok(Some(k)) => Kept {
            asked_unix: k.asked_unix.min(now),
            ..k
        },
        Ok(None) => Kept::new(),
        Err(()) => Kept::new().held(now),
    };
    if !write_kept(path, &k) {
        k = k.held(now);
    }
    *slot = k;
}

/// Where the ClubLog answers are kept across restarts. Called once at startup, before the
/// first [`fetch_plans`]; reads what an earlier run kept. Disk only, no network.
pub fn set_cache_dir(dir: &Path) {
    FEEDS.load_from(dir, now_unix());
}

/// The merged DXpedition plan list: NG3K's announced calendar overlaid with ClubLog's
/// currently-active callsigns (so within-window plans confirmed on the air are forced active)
/// and most-wanted ranks. Each source is asked only when its schedule says so (see the module
/// header); otherwise this is lock-only. `Err` only while NG3K has never answered.
pub fn fetch_plans() -> Result<Vec<DxpeditionPlan>, String> {
    FEEDS.plans(&Net(client()?), now_unix())
}

/// The most any of the three answers is read to: on 2026-11-02 NG3K's page was 40 KB, ClubLog's
/// expeditions 33 KB and its most-wanted list 4 KB.
const DXPED_REPLY_BYTES: u64 = 1024 * 1024;

/// The client every source here is asked with: HTTPS only, on [`builder`]'s timeout and
/// redirect policy.
fn client() -> Result<reqwest::blocking::Client, String> {
    builder()
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())
}

/// A timeout, and no redirect followed (NG3K and ClubLog serve each answer at its own address,
/// so a redirect is a fault, not a move). The loopback tests build on this (plain HTTP); the
/// fetches themselves always go through [`client`].
fn builder() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent(UA)
        .redirect(reqwest::redirect::Policy::none())
}

/// A successful answer's text, at most [`DXPED_REPLY_BYTES`].
fn get_text(c: &reqwest::blocking::Client, url: &str, who: &str) -> Result<String, String> {
    let resp = c.get(url).send().map_err(|e| e.to_string())?;
    super::body::read_ok(resp, DXPED_REPLY_BYTES, who)
}

/// ClubLog's answer as JSON, at most [`DXPED_REPLY_BYTES`]. Whatever the status: ClubLog reports
/// a refusal in the body, which the callers read.
fn get_clublog_json(c: &reqwest::blocking::Client, url: &str) -> Result<serde_json::Value, String> {
    let resp = c.get(url).send().map_err(|e| e.to_string())?;
    let body = super::body::read_capped(resp, DXPED_REPLY_BYTES, "ClubLog")?;
    serde_json::from_str(&body).map_err(|e| e.to_string())
}

/// The currently-active expedition calls from the CACHED plan list (no network) —
/// what the Needed board's DXpedition tagging reads. Cheap and lock-only, so it is
/// safe on every alerts poll; warmed by [`fetch_plans`] (a startup primer spawns
/// one). Calls are uppercased.
pub fn cached_active_calls(now_unix: i64) -> Vec<String> {
    lock(&FEEDS.merged)
        .iter()
        .filter(|p| p.active(now_unix))
        .map(|p| p.call.to_uppercase())
        .collect()
}

/// What to print when ClubLog answers `mostwanted.php` with an `{"error": …}` body — Nexus's
/// own breadcrumb, or `None` when the body is not an error at all.
///
/// ⛔ **The return type is the guard.** A `&'static str` cannot be ClubLog's sentence, and
/// ClubLog's sentence is the thing that must not be printed: a service's refusal is the most
/// likely place for whatever the request carried to come back (this request carried the API key
/// until it was made public, `?api=1`) — and stderr is not a dev convenience on Linux, where the
/// desktop session redirects a GUI process's stderr into `~/.xsession-errors`, mode 0644, kept
/// until the next login. Same rule as `conn_log` in `src-tauri/src/lib.rs`: a service's own text
/// goes to a screen, never to something that outlives the moment.
///
/// Split out of [`most_wanted`] so it can be driven from a hostile body without a live HTTP
/// client — the round-4 fix shipped with nothing testing it.
fn most_wanted_error_breadcrumb(v: &serde_json::Value) -> Option<&'static str> {
    v.get("error")
        .and_then(|e| e.as_str())
        .map(|_| "propagation: ClubLog most-wanted refused the request")
}

/// ClubLog most-wanted list → entity-name → rank. Accepts the shape ClubLog sends,
/// {"1":"344",...} (rank→DXCC entity number), and the two older ones, {"1":"P5",...}
/// (rank→prefix) and {"P5":1,...} (prefix→rank). Numbers name the entity directly; prefixes
/// resolve via cty.dat. Either way plan calls match by entity, whatever the operation's
/// actual callsign. An error body or a list that resolves to nothing is a failure, so the
/// schedule backs off and the last good list is kept.
fn most_wanted(c: &reqwest::blocking::Client) -> Result<HashMap<String, u32>, String> {
    let v = get_clublog_json(c, MOST_WANTED_URL)?;
    // ClubLog reports problems as {"error": "..."} with HTTP 200 — say so rather than
    // silently behaving like an empty list.
    //
    // ⛔ The breadcrumb names the fetcher and NOT ClubLog's sentence: a service's own words
    // about a rejected request are the most likely place for what the request carried to come
    // back; and stderr is not a dev convenience on Linux, where the desktop session redirects
    // a GUI process's stderr into `~/.xsession-errors`, mode 0644, kept until the next login.
    // Same rule as `conn_log` in `src-tauri/src/lib.rs`: a service's own text goes to a
    // screen, never to something that outlives the moment.
    if let Some(crumb) = most_wanted_error_breadcrumb(&v) {
        eprintln!("{crumb}");
        return Err(crumb.to_string());
    }
    parse_most_wanted(&v)
}

/// The ranks in a most-wanted answer, by entity name; `Err` when none resolve.
fn parse_most_wanted(v: &serde_json::Value) -> Result<HashMap<String, u32>, String> {
    let mut out: HashMap<String, u32> = HashMap::new();
    if let Some(obj) = v.as_object() {
        for (k, val) in obj {
            // rank→entity shape: key parses as the rank; the value is the DXCC entity NUMBER
            // (what ClubLog sends today, `{"1":"344",…}`) or, in the older shape, a prefix.
            if let (Ok(rank), Some(value)) = (k.parse::<u32>(), val.as_str()) {
                let entity = match value.parse::<u32>() {
                    Ok(code) => dxcc::entity_by_dxcc(code).map(|e| e.name),
                    Err(_) => dxcc::resolve(value).map(|i| i.entity),
                };
                if let Some(entity) = entity {
                    out.entry(entity.to_string()).or_insert(rank);
                }
            // prefix→rank shape.
            } else if let Some(rank) = val.as_u64() {
                if let Some(info) = dxcc::resolve(k) {
                    out.entry(info.entity.to_string()).or_insert(rank as u32);
                }
            }
        }
    }
    if out.is_empty() {
        return Err("ClubLog most-wanted list resolved to nothing".to_string());
    }
    Ok(out)
}

/// ClubLog's active-expeditions set (uppercased callsigns). An empty array is a real answer
/// (nobody on the air); any other shape is a failure, so the last good set is kept.
fn fetch_active(c: &reqwest::blocking::Client) -> Result<HashSet<String>, String> {
    let v = get_clublog_json(c, EXPEDITIONS_URL)?;
    let Some(arr) = v.as_array() else {
        // Schema drift must be visible in the log, not a silent empty set.
        eprintln!("propagation: ClubLog expeditions.php unexpected JSON shape");
        return Err("ClubLog expeditions.php unexpected JSON shape".to_string());
    };
    let mut set = HashSet::new();
    for row in arr {
        if let Some(call) = row.get(0).and_then(|x| x.as_str()) {
            set.insert(call.to_uppercase());
        }
    }
    Ok(set)
}

/// Suffix/prefix-tolerant expedition-call match ("3Y0J/MM" ⇔ "3Y0J") — shared by
/// the active-overlay fork and the Needed board's DXpedition tagging. The shorter
/// call must be a whole `/`-delimited token at the start or end of the longer one;
/// a raw substring prefix does NOT count, or a bare-prefix plan call like "FO"
/// would wrongly tag every unrelated station in that prefix (e.g. "FO4BM").
pub fn call_matches(active: &str, plan_call: &str) -> bool {
    let (a, p) = (active.to_uppercase(), plan_call.to_uppercase());
    if a == p {
        return true;
    }
    let (long, short) = if a.len() >= p.len() { (a, p) } else { (p, a) };
    if short.is_empty() {
        return false;
    }
    // "3Y0J/MM" ⇔ "3Y0J" (base is the leading token), "OX/K1ABC" ⇔ "K1ABC"
    // (base is the trailing token), "FO/F6BCW" ⇔ "FO" (portable prefix token).
    long.strip_prefix(&short)
        .is_some_and(|r| r.starts_with('/'))
        || long.strip_suffix(&short).is_some_and(|r| r.ends_with('/'))
}

/// Parse the NG3K ADXO HTML table into plans (best-effort; tolerant of markup).
fn parse_adxo(html: &str) -> Vec<DxpeditionPlan> {
    // ASCII-lowercase preserves byte length, so indices line up with `html`.
    let lower = html.to_ascii_lowercase();
    let mut plans = Vec::new();
    let mut pos = 0usize;
    while let Some(off) = lower[pos..].find("<tr") {
        let row_start = pos + off;
        let row_end = lower[row_start + 3..]
            .find("</tr")
            .map(|e| row_start + 3 + e)
            .unwrap_or(lower.len());
        let cells = extract_cells(&html[row_start..row_end], &lower[row_start..row_end]);
        if let Some(p) = plan_from_cells(&cells) {
            plans.push(p);
        }
        pos = (row_end + 4).min(lower.len());
        if pos >= lower.len() {
            break;
        }
    }
    plans
}

/// One parsed `<td>`: the display text with tags stripped, plus the raw inner
/// HTML. The raw HTML is kept because the operation's own website is carried in
/// the MARKUP, not the text — NG3K links the callsign to it, and `strip_tags`
/// throws that away.
struct Cell {
    text: String,
    html: String,
}

fn extract_cells(orig: &str, lower: &str) -> Vec<Cell> {
    let mut cells = Vec::new();
    let mut i = 0usize;
    while let Some(off) = lower[i..].find("<td") {
        let open = i + off;
        let Some(gt) = lower[open..].find('>') else {
            break;
        };
        let content_start = open + gt + 1;
        let Some(close) = lower[content_start..].find("</td") else {
            break;
        };
        let content_end = content_start + close;
        let html = &orig[content_start..content_end];
        cells.push(Cell {
            text: strip_tags(html),
            html: html.to_string(),
        });
        i = content_end + 4;
    }
    cells
}

/// The operation's own website from the CALL cell, if the source published one.
///
/// NG3K wraps the callsign in an anchor exactly when the operation has a site:
/// `<td class="call"><span class="call"><a href="https://3y0l.com/">3Y0L</a></span></td>`
/// (12 of 38 announcements on a sampled page). The same cell usually ALSO holds a
/// `<span class="spots">` anchor pointing at a DXWatch cluster query — that is a
/// spot search, not the expedition, so only the anchor inside the `call` span
/// counts. Anything that is not plain http/https is refused here rather than at
/// the point of opening: this HTML is third-party, and a `javascript:` or `file:`
/// href must never reach the operator's browser.
fn expedition_site(cell_html: &str) -> Option<String> {
    let lower = cell_html.to_ascii_lowercase();
    let span = lower.find("<span class=\"call\"")?;
    // Stay inside that span — the spots anchor lives in the NEXT one.
    let end = lower[span..]
        .find("</span")
        .map(|e| span + e)
        .unwrap_or(lower.len());
    let href = lower[span..end].find("href=\"")? + span + 6;
    let close = cell_html[href..].find('"')? + href;
    let url = cell_html[href..close].trim();
    let scheme_ok = {
        let u = url.to_ascii_lowercase();
        u.starts_with("http://") || u.starts_with("https://")
    };
    (scheme_ok && !url.contains(char::is_whitespace)).then(|| url.replace("&amp;", "&"))
}

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&gt;", ">")
        .replace("&lt;", "<")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn plan_from_cells(cells: &[Cell]) -> Option<DxpeditionPlan> {
    if cells.len() < 4 {
        return None;
    }
    let start = parse_date(&cells[0].text)?;
    // The end cell is the LAST DAY on the air. The plan's end is exclusive: the instant after it.
    let end = parse_date(&cells[1].text)? + 86_400;
    let entity = cells[2].text.trim().to_string();
    let call = cells[3].text.split_whitespace().next()?.to_uppercase();
    if entity.is_empty() || call.is_empty() {
        return None;
    }
    let website = expedition_site(&cells[3].html);
    let info = cells[4..]
        .iter()
        .map(|c| c.text.clone())
        .max_by_key(|c| c.len())
        .unwrap_or_default();
    let up = info.to_uppercase();
    let ft8_mode = if up.contains("SUPER FOX") || up.contains("SUPERFOX") {
        Some(Ft8DxpMode::SuperFox)
    } else if up.contains("F/H") || up.contains("FOX") || up.contains("HOUND") {
        Some(Ft8DxpMode::FoxHound)
    } else if up.contains("MSHV") {
        Some(Ft8DxpMode::Mshv)
    } else {
        None
    };
    let grid = dxcc::resolve(&call).map(|i| latlon_to_maidenhead(i.lat, i.lon));

    Some(DxpeditionPlan {
        call,
        entity,
        grid,
        start_unix: start,
        end_unix: end,
        bands: parse_bands(&info),
        modes: parse_modes(&info),
        ft8_mode,
        most_wanted_rank: None,
        website,
    })
}

/// Parse an NG3K date cell like `"2026 Jun01"` to a Unix timestamp.
fn parse_date(cell: &str) -> Option<i64> {
    let mut it = cell.split_whitespace();
    let year: i64 = it.next()?.parse().ok()?;
    if !(2000..2100).contains(&year) {
        return None;
    }
    let md = it.next()?; // e.g. "Jun01"
    if md.len() < 4 {
        return None;
    }
    // `get`: third-party HTML — a multi-byte character across byte 3 is an unreadable date.
    let month = month_num(md.get(..3)?)?;
    let day: u32 = md.get(3..)?.trim().parse().ok()?;
    Some(ymd_to_unix(year, month, day))
}

fn month_num(m: &str) -> Option<u32> {
    Some(match m.to_ascii_lowercase().as_str() {
        "jan" => 1,
        "feb" => 2,
        "mar" => 3,
        "apr" => 4,
        "may" => 5,
        "jun" => 6,
        "jul" => 7,
        "aug" => 8,
        "sep" => 9,
        "oct" => 10,
        "nov" => 11,
        "dec" => 12,
        _ => return None,
    })
}

/// Civil date → Unix seconds (Howard Hinnant's days_from_civil).
fn ymd_to_unix(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = ((m + 9) % 12) as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146097 + doe - 719468) * 86400
}

fn wl_to_band(wl: i32) -> Option<Band> {
    Some(match wl {
        160 => Band::B160,
        80 => Band::B80,
        40 => Band::B40,
        30 => Band::B30,
        20 => Band::B20,
        17 => Band::B17,
        15 => Band::B15,
        12 => Band::B12,
        10 => Band::B10,
        6 => Band::B6,
        4 => Band::B4,
        2 => Band::B2,
        _ => return None,
    })
}

fn add_wl(out: &mut Vec<Band>, wl: i32) {
    if let Some(b) = wl_to_band(wl) {
        if !out.contains(&b) {
            out.push(b);
        }
    }
}

/// Parse bands from an Info free-text ("HF", "80-6m", "20m", "HF + 6 4m", …).
fn parse_bands(info: &str) -> Vec<Band> {
    let up = info.to_uppercase();
    let mut out: Vec<Band> = Vec::new();
    if up.contains("HF") {
        for wl in [160, 80, 40, 30, 20, 17, 15, 12, 10] {
            add_wl(&mut out, wl);
        }
    }
    let ch: Vec<char> = up.chars().collect();
    let n = ch.len();
    let mut i = 0;
    while i < n {
        if !ch[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let mut j = i;
        let mut num1 = 0i32;
        while j < n && ch[j].is_ascii_digit() {
            num1 = num1 * 10 + (ch[j] as i32 - '0' as i32);
            j += 1;
        }
        // Range "a-bM".
        if j < n && ch[j] == '-' {
            let mut k = j + 1;
            let mut num2 = 0i32;
            let mut got = false;
            while k < n && ch[k].is_ascii_digit() {
                num2 = num2 * 10 + (ch[k] as i32 - '0' as i32);
                k += 1;
                got = true;
            }
            if got && k < n && ch[k] == 'M' {
                let (hi, lo) = (num1.max(num2), num1.min(num2));
                for wl in [160, 80, 40, 30, 20, 17, 15, 12, 10, 6, 4, 2] {
                    if wl >= lo && wl <= hi {
                        add_wl(&mut out, wl);
                    }
                }
                i = k + 1;
                continue;
            }
        }
        // Single "nM".
        if j < n && ch[j] == 'M' {
            add_wl(&mut out, num1);
            i = j + 1;
            continue;
        }
        i = j;
    }
    out
}

/// Parse operating modes from an Info free-text.
fn parse_modes(info: &str) -> Vec<String> {
    let up = info.to_uppercase();
    let mut v = Vec::new();
    for kw in ["CW", "SSB", "FT8", "FT4", "RTTY", "PSK"] {
        if up.contains(kw) {
            v.push(kw.to_string());
        }
    }
    if (up.contains("DIGI") || up.contains("DATA")) && !v.iter().any(|m| m == "FT8" || m == "FT4") {
        v.push("Digital".to_string());
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::sync::atomic::{AtomicUsize, Ordering};

    /// NG3K's page is read through `get_text` on `client`: HTTPS only, no redirect followed, at
    /// most `DXPED_REPLY_BYTES`.
    #[test]
    fn the_wire_keeps_its_limits() {
        super::super::body::assert_wire_limits(
            builder,
            client,
            |c, u| get_text(c, u, "NG3K"),
            DXPED_REPLY_BYTES,
            "NG3K",
        );
    }

    /// ClubLog's answers keep the same limit: past it, refused before it is parsed; a redirect
    /// is not followed (its empty body is not a list). CONTROL: a list of a normal size reads.
    #[test]
    fn clublog_answers_keep_the_limit_and_follow_no_redirect() {
        use super::super::body::{ok_reply, redirect_reply, serve};
        let plain = builder().build().expect("client");
        let url = |port: u16| format!("http://127.0.0.1:{port}/expeditions.php");
        let huge = vec![b' '; DXPED_REPLY_BYTES as usize + 1];
        let err = get_clublog_json(&plain, &url(serve(vec![ok_reply(&huge)]))).unwrap_err();
        assert!(
            err.starts_with("ClubLog: ") && err.contains("larger than"),
            "{err}"
        );
        let port = serve(vec![redirect_reply(), ok_reply(br#"[["3Y0J"]]"#)]);
        assert!(get_clublog_json(&plain, &url(port)).is_err());
        let port = serve(vec![ok_reply(br#"[["3Y0J"]]"#)]);
        assert_eq!(
            get_clublog_json(&plain, &url(port)),
            Ok(serde_json::json!([["3Y0J"]]))
        );
    }

    const H: i64 = 3600;
    const DAY: i64 = 86_400;
    /// A fixed, realistic start time (2026-10-30), so nothing reads the wall clock.
    const T0: i64 = 1_793_318_400;

    /// One NG3K row (Mozambique, C91RU) that both ClubLog answers below can act on.
    const ADXO: &str = r#"<table><tr><td>2026 Jun01</td><td>2026 Jun07</td><td>Mozambique</td><td>C91RU</td><td>[spots]</td><td>OQRS</td><td>NG3K</td><td>By team; HF; CW SSB FT8</td></tr></table>"#;

    /// Counts every ask, per source; each source answers or fails as told.
    struct Fake {
        ng3k_ok: bool,
        active_ok: bool,
        wanted_ok: bool,
        /// How long each ClubLog ask takes (for the single-flight test).
        delay: Duration,
        ng3k: AtomicUsize,
        active: AtomicUsize,
        wanted: AtomicUsize,
    }

    impl Fake {
        fn new(ng3k_ok: bool, active_ok: bool, wanted_ok: bool) -> Self {
            Fake {
                ng3k_ok,
                active_ok,
                wanted_ok,
                delay: Duration::ZERO,
                ng3k: AtomicUsize::new(0),
                active: AtomicUsize::new(0),
                wanted: AtomicUsize::new(0),
            }
        }
        fn clublog_asks(&self) -> usize {
            self.active.load(Ordering::SeqCst) + self.wanted.load(Ordering::SeqCst)
        }
    }

    fn mozambique() -> String {
        dxcc::resolve("C91RU")
            .expect("cty knows C9")
            .entity
            .to_string()
    }

    impl Source for Fake {
        fn ng3k(&self) -> Result<Vec<DxpeditionPlan>, String> {
            self.ng3k.fetch_add(1, Ordering::SeqCst);
            if self.ng3k_ok {
                Ok(parse_adxo(ADXO))
            } else {
                Err("ng3k down".into())
            }
        }
        fn active(&self) -> Result<HashSet<String>, String> {
            self.active.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(self.delay);
            if self.active_ok {
                Ok(HashSet::from(["C91RU".to_string()]))
            } else {
                Err("clublog down".into())
            }
        }
        fn most_wanted(&self) -> Result<HashMap<String, u32>, String> {
            self.wanted.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(self.delay);
            if self.wanted_ok {
                Ok(HashMap::from([(mozambique(), 42)]))
            } else {
                Err("clublog refused".into())
            }
        }
    }

    /// Club Log says an operation is on the air: its window is made to include now. The plan's
    /// end is exclusive, so the instant of the end itself is already "over" and must be bumped
    /// too, while the last second before it is inside the announced dates and is left as it was.
    #[test]
    fn club_log_keeps_an_active_operation_on_the_air_at_and_past_its_announced_end() {
        let end = ymd_to_unix(2026, 6, 8); // the instant after its last day, Jun 7
        for (now, bumped) in [(end - 1, false), (end, true), (end + 3 * 86_400, true)] {
            let plans = Feeds::new()
                .plans(&Fake::new(true, true, true), now)
                .expect("the calendar answered");
            let p = plans.iter().find(|p| p.call == "C91RU").unwrap();
            assert!(p.active(now), "Club Log has it on the air at {now}");
            assert_eq!(p.end_unix != end, bumped, "end at {now}: {}", p.end_unix);
        }
        // CONTROL: with Club Log silent, the announced end stands and it is over.
        let plans = Feeds::new()
            .plans(&Fake::new(true, false, true), end)
            .expect("the calendar answered");
        assert!(!plans
            .iter()
            .find(|p| p.call == "C91RU")
            .unwrap()
            .active(end));
    }

    /// THE REPORTED BUG. `fetch_plans` runs on every propagation snapshot. With NG3K failing
    /// and nothing ever kept, every snapshot asked ClubLog `expeditions.php` again (it was
    /// asked first, before NG3K, and the failure path had no cache to back off on). Snapshots
    /// every 5 minutes for a whole day, plus a burst of 50 at one instant: ClubLog is asked
    /// once per endpoint, and NG3K itself is retried on a back-off, not per snapshot.
    #[test]
    fn a_dead_ng3k_costs_club_log_one_ask_per_endpoint_not_one_per_snapshot() {
        let feeds = Feeds::new();
        let fake = Fake::new(false, true, true);
        for _ in 0..50 {
            assert!(feeds.plans(&fake, T0).is_err());
        }
        let mut t = T0;
        while t < T0 + DAY {
            let _ = feeds.plans(&fake, t);
            t += 300;
        }
        assert_eq!(
            fake.active.load(Ordering::SeqCst),
            1,
            "expeditions.php asked more than once in a day"
        );
        assert_eq!(
            fake.wanted.load(Ordering::SeqCst),
            1,
            "mostwanted.php asked more than once"
        );
        // NG3K: 5, 10, 20 min, then every 30 min — about 50 asks a day, never one per snapshot
        // (338 calls here). And it IS retried: a dead source is not given up on.
        let ng3k = fake.ng3k.load(Ordering::SeqCst);
        assert!((2..=55).contains(&ng3k), "NG3K asked {ng3k} times in a day");
    }

    /// ⛔ A ClubLog failure is retried after 1 h, then 2, 4, 8, 16 h, then once a day — never
    /// sooner, and never longer than the normal period. Meanwhile the last good answer is served.
    #[test]
    fn a_club_log_failure_backs_off_from_an_hour_to_a_day_and_serves_the_last_good_answer() {
        let feeds = Feeds::new();
        let good = Fake::new(true, true, true);
        let first = feeds.plans(&good, T0).expect("all sources up");
        assert_eq!(first[0].most_wanted_rank, Some(42));

        // ClubLog goes down one normal period later; asked every minute for three days.
        let down = Fake::new(true, false, false);
        let mut asks: Vec<i64> = Vec::new();
        let mut t = T0 + DAY;
        while t < T0 + 4 * DAY {
            let before = down.active.load(Ordering::SeqCst);
            let plans = feeds.plans(&down, t).expect("NG3K still up");
            if down.active.load(Ordering::SeqCst) > before {
                asks.push(t);
            }
            // The rank comes from the kept most-wanted list, stale.
            assert_eq!(
                plans[0].most_wanted_rank,
                Some(42),
                "stale list dropped at {t}"
            );
            t += 60;
        }
        let gaps: Vec<i64> = asks.windows(2).map(|w| w[1] - w[0]).collect();
        assert_eq!(
            gaps[..5],
            [H, 2 * H, 4 * H, 8 * H, 16 * H],
            "the back-off must start at 1 h and double: {gaps:?}"
        );
        assert!(
            gaps[5..].iter().all(|&g| g == DAY),
            "capped at once a day: {gaps:?}"
        );
        // Most-wanted was last asked at T0 and is not due until 30 days later — the
        // expeditions outage does not touch it.
        assert_eq!(down.wanted.load(Ordering::SeqCst), 0);
    }

    /// A source that has never answered gets the same back-off (this was the hole: nothing
    /// kept, so nothing to back off on).
    #[test]
    fn a_source_that_never_answered_still_backs_off() {
        let feeds = Feeds::new();
        let down = Fake::new(true, false, false);
        let mut t = T0;
        while t < T0 + H {
            let _ = feeds.plans(&down, t);
            t += 2;
        }
        assert_eq!(down.active.load(Ordering::SeqCst), 1);
        assert_eq!(down.wanted.load(Ordering::SeqCst), 1);
        // Control: at the first retry, each is asked again.
        let _ = feeds.plans(&down, T0 + H);
        assert_eq!(down.clublog_asks(), 4);
    }

    /// Healthy for 60 days, a snapshot every 5 minutes: expeditions once a day, most-wanted
    /// once a month.
    #[test]
    fn healthy_club_log_is_asked_once_a_day_and_once_a_month() {
        let feeds = Feeds::new();
        let up = Fake::new(true, true, true);
        let mut t = T0;
        while t < T0 + 60 * DAY {
            let plans = feeds.plans(&up, t).expect("all up");
            assert_eq!(plans[0].most_wanted_rank, Some(42));
            t += 300;
        }
        assert_eq!(up.active.load(Ordering::SeqCst), 60);
        assert_eq!(up.wanted.load(Ordering::SeqCst), 2);
        assert_eq!(up.ng3k.load(Ordering::SeqCst), 60 * 48);
    }

    /// Concurrent callers (the startup warm thread and the first snapshot land together)
    /// make ONE ask per endpoint; the others are served what is kept.
    #[test]
    fn concurrent_callers_make_one_ask_per_endpoint() {
        let feeds = Feeds::new();
        let mut fake = Fake::new(true, true, true);
        fake.delay = Duration::from_millis(300);
        let gate = std::sync::Barrier::new(8);
        std::thread::scope(|s| {
            for _ in 0..8 {
                s.spawn(|| {
                    gate.wait();
                    let _ = feeds.plans(&fake, T0);
                });
            }
        });
        assert_eq!(fake.active.load(Ordering::SeqCst), 1);
        assert_eq!(fake.wanted.load(Ordering::SeqCst), 1);
        assert_eq!(fake.ng3k.load(Ordering::SeqCst), 1);
    }

    fn scratch_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("nexus-dxped-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    /// A restart does not ask ClubLog again: both answers and their ask times are on disk,
    /// failures included.
    #[test]
    fn club_log_answers_and_ask_times_survive_a_restart() {
        let dir = scratch_dir("restart");
        let first = Feeds::new();
        first.load_from(&dir, T0);
        let _ = first.plans(&Fake::new(true, true, true), T0);
        assert!(dir.join(EXPEDITIONS_FILE).is_file());
        assert!(dir.join(MOST_WANTED_FILE).is_file());

        // Relaunched an hour later.
        let second = Feeds::new();
        second.load_from(&dir, T0 + H);
        let fake = Fake::new(true, true, true);
        let plans = second.plans(&fake, T0 + H).expect("NG3K up");
        assert_eq!(fake.clublog_asks(), 0, "a restart asked ClubLog again");
        assert_eq!(
            plans[0].most_wanted_rank,
            Some(42),
            "kept list not read back"
        );
        // Control: once a day has passed, expeditions is asked again — and only it.
        let _ = second.plans(&fake, T0 + DAY);
        assert_eq!(fake.active.load(Ordering::SeqCst), 1);
        assert_eq!(fake.wanted.load(Ordering::SeqCst), 0);

        // A failed ask is kept too: a restart inside the back-off does not ask.
        let dir2 = scratch_dir("restart-fail");
        let third = Feeds::new();
        third.load_from(&dir2, T0);
        let _ = third.plans(&Fake::new(true, false, false), T0);
        let fourth = Feeds::new();
        fourth.load_from(&dir2, T0 + 60);
        let fake = Fake::new(true, true, true);
        let _ = fourth.plans(&fake, T0 + 60);
        assert_eq!(
            fake.clublog_asks(),
            0,
            "a restart after a failure asked again"
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&dir2);
    }

    /// THE SHAPE IN CLUBLOG'S LOG: both endpoints answering 200, the pair asked again every
    /// ~1.5 s. One running Nexus cannot do that past its first two pairs (snapshots refresh at
    /// most every 300 s, and a refresh that reached most-wanted had stored the plans for 30 min);
    /// fresh processes can — the radio picker's second process, several radio windows, a Nexus
    /// started over and over — because the warm-up runs on every launch, before the window is
    /// built, and nothing was kept from one process to the next. Twenty launches 2 s apart on one
    /// data folder, every source answering: ClubLog is asked once per endpoint, not per launch.
    #[test]
    fn a_relaunch_loop_with_club_log_answering_asks_it_once_not_once_per_launch() {
        let dir = scratch_dir("relaunch-loop");
        let fake = Fake::new(true, true, true);
        for i in 0..20 {
            let launch = Feeds::new();
            launch.load_from(&dir, T0 + 2 * i);
            let plans = launch.plans(&fake, T0 + 2 * i).expect("all sources answer");
            assert_eq!(plans[0].most_wanted_rank, Some(42));
        }
        assert_eq!(
            fake.active.load(Ordering::SeqCst),
            1,
            "expeditions per launch"
        );
        assert_eq!(
            fake.wanted.load(Ordering::SeqCst),
            1,
            "most-wanted per launch"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// An ask is on disk before it goes out: Nexus started again while the first run's ask is
    /// still out (or after that run was killed mid-ask) does not ask ClubLog a second time.
    #[test]
    fn a_relaunch_mid_ask_does_not_ask_again() {
        let dir = scratch_dir("mid-ask");
        let first = Feeds::new();
        first.load_from(&dir, T0);
        let mut slow = Fake::new(true, true, true);
        slow.delay = Duration::from_millis(400);
        std::thread::scope(|s| {
            s.spawn(|| first.plans(&slow, T0));
            std::thread::sleep(Duration::from_millis(150));
            let second = Feeds::new();
            second.load_from(&dir, T0 + 1);
            let fake = Fake::new(true, true, true);
            let _ = second.plans(&fake, T0 + 1);
            // The first run's expeditions ask is out (its most-wanted ask has not started, so
            // that one is the relaunch's to make).
            assert_eq!(
                fake.active.load(Ordering::SeqCst),
                0,
                "a relaunch mid-ask asked again"
            );
        });
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Two Nexus running at once on one data folder (a window per radio, or a shack's shared
    /// folder) ask once a period between them, not once each: the file is read again before
    /// an ask is decided.
    #[test]
    fn two_processes_on_one_folder_ask_once_between_them() {
        let dir = scratch_dir("siblings");
        let (a, b) = (Feeds::new(), Feeds::new());
        a.load_from(&dir, T0);
        b.load_from(&dir, T0);
        let (fa, fb) = (Fake::new(true, true, true), Fake::new(true, true, true));
        let _ = a.plans(&fa, T0);
        let plans = b.plans(&fb, T0 + 1).expect("NG3K up");
        assert_eq!(fb.clublog_asks(), 0, "the second process asked too");
        assert_eq!(
            plans[0].most_wanted_rank,
            Some(42),
            "the sibling's answer was not read"
        );
        // A day on, A asks first; B, a second later, counts that ask.
        let _ = a.plans(&fa, T0 + DAY);
        let _ = b.plans(&fb, T0 + DAY + 1);
        assert_eq!(fa.active.load(Ordering::SeqCst), 2);
        assert_eq!(fb.clublog_asks(), 0, "the second process asked a day later");
        // Control: with nobody else asking, B is still asked when due.
        let _ = b.plans(&fb, T0 + 2 * DAY + 1);
        assert_eq!(fb.active.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ⛔ A damaged file fails closed: read as "asked now, failed once", so the first ask is an
    /// hour away, and a Nexus started over and over on that file asks nothing.
    #[test]
    fn a_damaged_cache_file_waits_an_hour_and_is_then_rewritten() {
        let dir = scratch_dir("damaged");
        std::fs::create_dir_all(&dir).unwrap();
        // Cut short, as a power loss mid-write leaves it.
        std::fs::write(dir.join(EXPEDITIONS_FILE), r#"{"data":["C91"#).unwrap();
        std::fs::write(dir.join(MOST_WANTED_FILE), "").unwrap();
        let fake = Fake::new(true, true, true);
        for i in 0..20 {
            let launch = Feeds::new();
            launch.load_from(&dir, T0 + 2 * i);
            let _ = launch.plans(&fake, T0 + 2 * i);
        }
        assert_eq!(fake.clublog_asks(), 0, "a damaged file let launches ask");
        let run = Feeds::new();
        run.load_from(&dir, T0 + 40);
        let _ = run.plans(&fake, T0 + 40 + H);
        assert_eq!(fake.clublog_asks(), 2, "asked again an hour on");
        // …and the file reads again.
        let back = Feeds::new();
        back.load_from(&dir, T0 + 41 + H);
        assert_eq!(lock(&back.active).failures, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A folder that cannot be written (here: its path runs through a file, which no user, root
    /// included, can create a folder under) fails closed too: launches over and over ask
    /// nothing, and a run that stays up asks an hour on and keeps its schedule in memory.
    #[test]
    fn an_unwritable_folder_does_not_let_relaunches_ask() {
        let base = scratch_dir("unwritable");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("a-file"), b"").unwrap();
        let dir = base.join("a-file").join("cache");
        assert!(
            !takes_a_write(&dir),
            "control: this folder must refuse a write"
        );
        let fake = Fake::new(true, true, true);
        for i in 0..20 {
            let launch = Feeds::new();
            launch.load_from(&dir, T0 + 2 * i);
            let _ = launch.plans(&fake, T0 + 2 * i);
        }
        assert_eq!(
            fake.clublog_asks(),
            0,
            "an unwritable folder let launches ask"
        );
        let run = Feeds::new();
        run.load_from(&dir, T0);
        let _ = run.plans(&fake, T0 + H);
        let _ = run.plans(&fake, T0 + H + 300);
        assert_eq!(fake.clublog_asks(), 2, "one ask per endpoint, an hour on");
        // Control: a writable folder with no file asks at once.
        let ok = scratch_dir("writable");
        assert!(takes_a_write(&ok));
        let first = Feeds::new();
        first.load_from(&ok, T0);
        let fresh = Fake::new(true, true, true);
        let _ = first.plans(&fresh, T0);
        assert_eq!(fresh.clublog_asks(), 2);
        let _ = std::fs::remove_dir_all(&base);
        let _ = std::fs::remove_dir_all(&ok);
    }

    /// A folder that is there and readable but takes no file (a read-only share) reads as "no
    /// file yet", which alone would ask on every launch; the write-back at start is what
    /// catches it. Unix permissions model it; root ignores them, so the case reports itself as
    /// not exercised there rather than passing on nothing.
    #[cfg(unix)]
    #[test]
    fn a_read_only_folder_does_not_let_relaunches_ask() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir("read-only");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        if takes_a_write(&dir) {
            eprintln!("read-only folder case NOT exercised: this user writes past 0o555 (root)");
        } else {
            assert!(
                matches!(
                    read_kept::<HashSet<String>>(&dir.join(EXPEDITIONS_FILE)),
                    Ok(None)
                ),
                "control: the folder reads as holding no file"
            );
            let fake = Fake::new(true, true, true);
            for i in 0..20 {
                let launch = Feeds::new();
                launch.load_from(&dir, T0 + 2 * i);
                let _ = launch.plans(&fake, T0 + 2 * i);
            }
            assert_eq!(
                fake.clublog_asks(),
                0,
                "a read-only folder let launches ask"
            );
        }
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Whether `dir` takes a cache write (a test's control).
    fn takes_a_write(dir: &Path) -> bool {
        let probe = dir.join("probe.json");
        let ok = write_kept(&probe, &Kept::<u8>::new());
        let _ = std::fs::remove_file(&probe);
        ok
    }

    /// Leave a good answer from 40 days ago in `dir`, as a run that long ago did.
    fn stale_answer_in(dir: &Path) {
        let then = Feeds::new();
        then.load_from(dir, T0 - 40 * DAY);
        let _ = then.plans(&Fake::new(true, true, true), T0 - 40 * DAY);
    }

    /// Twenty launches two seconds apart on `dir`; how many ClubLog asks they made, and the
    /// last launch's most-wanted rank (the kept answer, served stale).
    fn relaunch_loop(dir: &Path) -> (usize, Option<u32>) {
        let fake = Fake::new(true, true, true);
        let mut rank = None;
        for i in 0..20 {
            let launch = Feeds::new();
            launch.load_from(dir, T0 + 2 * i);
            rank = launch
                .plans(&fake, T0 + 2 * i)
                .ok()
                .and_then(|p| p[0].most_wanted_rank);
        }
        (fake.clublog_asks(), rank)
    }

    /// ⛔ The everyday shape of "cannot write": a folder that held the cache yesterday and takes
    /// no write today (a read-only share), with a long-stale answer in it. The answer reads, so
    /// only the write-back at start can tell the next ask could not be recorded. Launches in a
    /// loop ask nothing and serve the stale answer. (Root ignores 0o555: reported, not passed.)
    #[cfg(unix)]
    #[test]
    fn a_stale_answer_in_a_read_only_folder_does_not_let_relaunches_ask() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch_dir("stale-read-only");
        stale_answer_in(&dir);
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        if takes_a_write(&dir) {
            eprintln!("read-only folder case NOT exercised: this user writes past 0o555 (root)");
        } else {
            let (asks, rank) = relaunch_loop(&dir);
            assert_eq!(
                asks, 0,
                "a stale answer in a read-only folder let launches ask"
            );
            assert_eq!(rank, Some(42), "the stale answer was not served");
        }
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A write of the data that fails (a full disk's ENOSPC; simulated here by a folder sitting
    /// where the write's temporary file goes, so the data write fails while the folder itself
    /// takes files — which is all an empty-file probe would have checked) fails closed.
    #[test]
    fn a_failing_data_write_does_not_let_relaunches_ask() {
        let dir = scratch_dir("write-fails");
        stale_answer_in(&dir);
        for name in [EXPEDITIONS_FILE, MOST_WANTED_FILE] {
            let tmp = dir
                .join(name)
                .with_extension(format!("json.{}.tmp", std::process::id()));
            std::fs::create_dir_all(tmp).unwrap();
        }
        assert!(
            takes_a_write(&dir),
            "control: the folder itself takes files"
        );
        let (asks, rank) = relaunch_loop(&dir);
        assert_eq!(asks, 0, "a failing write let launches ask");
        assert_eq!(rank, Some(42));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A real full disk. Not run by default: it needs a filled filesystem, which a test cannot
    /// make without privileges. Run it in a private mount namespace on a filled tmpfs, e.g.
    /// `unshare -rm sh -c 'mount -t tmpfs -o size=64k none /mnt && head -c 1M /dev/zero >/mnt/fill;
    /// NEXUS_TEST_FULL_DIR=/mnt cargo test … real_full_disk -- --ignored'`.
    #[test]
    #[ignore]
    fn real_full_disk_does_not_let_relaunches_ask() {
        let Some(dir) = std::env::var_os("NEXUS_TEST_FULL_DIR").map(PathBuf::from) else {
            panic!("set NEXUS_TEST_FULL_DIR to a folder on a full filesystem");
        };
        assert!(!takes_a_write(&dir), "control: the filesystem must be full");
        let (asks, _) = relaunch_loop(&dir);
        assert_eq!(asks, 0, "a full disk let launches ask");
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "tmp files left behind: {leftovers:?}");
    }

    /// Windows: a cache file marked read-only (or held by a virus scanner or sync client) cannot
    /// be replaced, so the stamp would never land. Fails closed, and leaves no tmp file behind.
    #[cfg(windows)]
    #[test]
    fn a_read_only_cache_file_does_not_let_relaunches_ask() {
        let dir = scratch_dir("read-only-file");
        stale_answer_in(&dir);
        for name in [EXPEDITIONS_FILE, MOST_WANTED_FILE] {
            let mut perm = std::fs::metadata(dir.join(name)).unwrap().permissions();
            perm.set_readonly(true);
            std::fs::set_permissions(dir.join(name), perm).unwrap();
        }
        let (asks, rank) = relaunch_loop(&dir);
        assert_eq!(asks, 0, "a read-only cache file let launches ask");
        assert_eq!(rank, Some(42));
        let leftovers = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(leftovers, 0, "tmp files left behind");
        for name in [EXPEDITIONS_FILE, MOST_WANTED_FILE] {
            let mut perm = std::fs::metadata(dir.join(name)).unwrap().permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            perm.set_readonly(false);
            let _ = std::fs::set_permissions(dir.join(name), perm);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A Nexus that found a sibling's ask out takes that ask's ANSWER when it lands (the same
    /// ask, further along), so it does not ask again when its back-off for an unanswered ask
    /// runs out.
    #[test]
    fn a_sibling_takes_the_answer_to_the_ask_it_waited_on() {
        let dir = scratch_dir("same-ask");
        let (a, b) = (Feeds::new(), Feeds::new());
        a.load_from(&dir, T0);
        b.load_from(&dir, T0);
        let mut slow = Fake::new(true, true, true);
        slow.delay = Duration::from_millis(400);
        let fb = Fake::new(true, true, true);
        std::thread::scope(|s| {
            s.spawn(|| a.plans(&slow, T0));
            std::thread::sleep(Duration::from_millis(150));
            let _ = b.plans(&fb, T0 + 1);
            assert_eq!(
                fb.active.load(Ordering::SeqCst),
                0,
                "B asked while A's ask was out"
            );
        });
        // A has answered. An hour on (B's wait for an unanswered ask), B takes A's answer.
        let _ = b.plans(&fb, T0 + H + 1);
        assert_eq!(
            fb.active.load(Ordering::SeqCst),
            0,
            "B asked again: it never took A's answer"
        );
        assert!(
            lock(&b.active).data.is_some(),
            "B does not serve A's answer"
        );
        assert_eq!(lock(&b.active).failures, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The child of `processes_deciding_at_once_ask_once_between_them`, in its own process;
    /// does nothing when run on its own.
    #[test]
    #[ignore]
    fn lock_race_child() {
        let (Some(dir), Some(at)) = (
            std::env::var_os("NEXUS_DXPED_RACE_DIR"),
            std::env::var("NEXUS_DXPED_RACE_AT").ok(),
        ) else {
            return;
        };
        let at: u128 = at.parse().unwrap();
        let feeds = Feeds::new();
        feeds.load_from(Path::new(&dir), T0);
        let mut fake = Fake::new(true, true, true);
        fake.delay = Duration::from_millis(50);
        let nanos = || {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        };
        while nanos() < at {
            std::hint::spin_loop();
        }
        let _ = feeds.plans(&fake, T0 + DAY);
        println!("RACE-ASKS {}", fake.active.load(Ordering::SeqCst));
    }

    /// Separate OS processes on one folder, all deciding in the same instant on a stale answer:
    /// one asks. Without the folder lock, two would sometimes both read the old stamp before
    /// either's new one landed.
    #[test]
    fn processes_deciding_at_once_ask_once_between_them() {
        let exe = std::env::current_exe().expect("test binary");
        for round in 0..8 {
            let dir = scratch_dir(&format!("race-{round}"));
            let seed = Feeds::new();
            seed.load_from(&dir, T0 - 2 * DAY);
            let _ = seed.plans(&Fake::new(true, true, true), T0 - 2 * DAY);
            let at = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
                + 1_500_000_000;
            let kids: Vec<_> = (0..4)
                .map(|_| {
                    std::process::Command::new(&exe)
                        .args([
                            "--exact",
                            "live::dxped::tests::lock_race_child",
                            "--ignored",
                            "--nocapture",
                            "--test-threads=1",
                        ])
                        .env("NEXUS_DXPED_RACE_DIR", &dir)
                        .env("NEXUS_DXPED_RACE_AT", at.to_string())
                        .stdout(std::process::Stdio::piped())
                        .spawn()
                        .expect("spawn the child")
                })
                .collect();
            let mut asks = 0usize;
            let mut answered = 0;
            for kid in kids {
                let out = kid.wait_with_output().expect("child ran");
                let text = String::from_utf8_lossy(&out.stdout);
                // The harness prints it on the test's own line ("test … ... RACE-ASKS 1").
                for n in text.lines().filter_map(|l| l.split("RACE-ASKS ").nth(1)) {
                    asks += n
                        .split_whitespace()
                        .next()
                        .unwrap()
                        .parse::<usize>()
                        .unwrap();
                    answered += 1;
                }
            }
            assert_eq!(answered, 4, "round {round}: a child did not report");
            assert_eq!(asks, 1, "round {round}: {asks} processes asked");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    /// An ask time in the future (a clock that was wrong) is clamped to now on load, so the
    /// next ask is one period away rather than a period after that future date.
    #[test]
    fn a_future_ask_time_on_disk_is_clamped_to_now() {
        let dir = scratch_dir("future");
        let ahead = Feeds::new();
        ahead.load_from(&dir, T0 + 3650 * DAY);
        let _ = ahead.plans(&Fake::new(true, true, true), T0 + 3650 * DAY);

        let back = Feeds::new();
        back.load_from(&dir, T0);
        assert_eq!(lock(&back.active).asked_unix, T0);
        let fake = Fake::new(true, true, true);
        let _ = back.plans(&fake, T0 + DAY - 1);
        assert_eq!(
            fake.active.load(Ordering::SeqCst),
            0,
            "asked before a day passed"
        );
        let _ = back.plans(&fake, T0 + DAY);
        assert_eq!(
            fake.active.load(Ordering::SeqCst),
            1,
            "held off by an ask time ten years ahead"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ClubLog's real answer to `mostwanted.php?api=1` (fetched once, 2026-10-30): rank → DXCC
    /// entity NUMBER, as strings (`{"1":"344",…}`), 340 entities. Read as a callsign prefix,
    /// "344" resolves to nothing, so the list came out empty, was never kept, and was asked
    /// for again on every fetch.
    #[test]
    fn club_logs_real_most_wanted_answer_reads_as_ranks_by_entity() {
        let body = include_str!("../../tests/fixtures/clublog_mostwanted_2026-10-30.json");
        let v: serde_json::Value = serde_json::from_str(body).expect("fixture is JSON");
        assert!(most_wanted_error_breadcrumb(&v).is_none());
        let ranks = parse_most_wanted(&v).expect("the real answer must read");
        let p5 = dxcc::entity_by_dxcc(344)
            .expect("344 is a DXCC entity")
            .name;
        assert_eq!(ranks.get(p5), Some(&1), "rank 1 is entity 344");
        let bouvet = dxcc::entity_by_dxcc(24).expect("24 is a DXCC entity").name;
        assert_eq!(ranks.get(bouvet), Some(&45));
        // Keyed as a plan's call resolves, so the merge finds it.
        let by_call = dxcc::resolve("3Y0J").expect("cty knows 3Y").entity;
        assert_eq!(ranks.get(by_call), Some(&45));
        assert!(
            ranks.len() >= 330,
            "only {} of 340 entities read",
            ranks.len()
        );
        // The two older shapes still read (prefix → entity through cty.dat).
        let old = parse_most_wanted(&serde_json::json!({"1": "P5", "BV9P": 2})).unwrap();
        assert_eq!(old.get(p5), Some(&1));
        assert_eq!(old.len(), 2);
    }

    /// `mostwanted.php` is public: `api=1`, and no application key in ClubLog's request logs.
    #[test]
    fn most_wanted_is_asked_without_a_key() {
        assert_eq!(MOST_WANTED_URL, "https://clublog.org/mostwanted.php?api=1");
        assert_eq!(EXPEDITIONS_URL, "https://clublog.org/expeditions.php?api=1");
    }

    /// ⛔ CLUBLOG'S OWN WORDS DO NOT REACH STDERR.
    ///
    /// A refusal is the single most likely answer to quote back what the request carried
    /// (`mostwanted.php` was fetched with the API key until it was made public, `?api=1`) —
    /// and on Linux a GUI process's stderr is redirected by the desktop session into
    /// `~/.xsession-errors`, mode 0644, kept until the next login. This used to print
    /// ClubLog's `error` string verbatim.
    ///
    /// Driven straight through the decider, so no live client is needed; the call site is
    /// `eprintln!("{crumb}")` over this function's `&'static str`, which cannot carry a body.
    #[test]
    fn the_most_wanted_breadcrumb_carries_none_of_clublogs_answer() {
        const KEY: &str = "clubl0g4p1k3yAbCdEf0123456789xyz";
        let hostile = serde_json::json!({
            "error": format!("\u{202e}denied for api={KEY}\u{200b}")
        });
        // The control: the body really does carry the key, so the assertion below is about
        // the breadcrumb and not about the fixture having lost it.
        assert!(
            hostile.to_string().contains(KEY),
            "control: the hostile body must actually hold the key"
        );

        let crumb = most_wanted_error_breadcrumb(&hostile)
            .expect("an error body must still produce a breadcrumb");
        assert!(
            !crumb.contains(KEY) && !crumb.chars().any(|c| c.is_control() || c == '\u{202e}'),
            "ClubLog's own answer reached stderr: {crumb:?}"
        );
        assert!(
            crumb.contains("refused"),
            "the breadcrumb must still say what happened: {crumb:?}"
        );

        // The other half of the guard: a real answer is not mistaken for an error, or the
        // fetcher would return an empty map on every good fetch.
        assert!(most_wanted_error_breadcrumb(&serde_json::json!({"1": "P5"})).is_none());
        assert!(most_wanted_error_breadcrumb(&serde_json::json!({"P5": 1})).is_none());
    }

    #[test]
    fn parses_an_adxo_row() {
        // The shape NG3K emits (cells: start, end, entity, call, spots, qsl, src, info).
        let html = r#"<table>
<tr><td>2026 May05</td><td>2026 Jul20</td><td>French Polynesia</td><td>FO</td><td>[spots]</td><td>LoTW</td><td>TDDX</td><td>By F6BCW as FO/F6BCW; 80-6m; CW SSB; QSL via OQRS</td></tr>
<tr><td>2026 Jun01</td><td>2026 Jun07</td><td>Mozambique</td><td>C91RU</td><td>[spots]</td><td>OQRS</td><td>NG3K</td><td>By team; HF; CW SSB FT8 super fox</td></tr>
</table>"#;
        let plans = parse_adxo(html);
        assert_eq!(plans.len(), 2);
        let fo = &plans[0];
        assert_eq!(fo.call, "FO");
        assert_eq!(fo.entity, "French Polynesia");
        assert!(fo.bands.contains(&Band::B20) && fo.bands.contains(&Band::B6));
        assert!(fo.modes.contains(&"CW".to_string()) && fo.modes.contains(&"SSB".to_string()));
        assert!(fo.grid.is_some()); // resolved via dxcc (FO)
        let c9 = &plans[1];
        assert_eq!(c9.entity, "Mozambique");
        assert_eq!(c9.ft8_mode, Some(Ft8DxpMode::SuperFox));
        assert!(c9.bands.contains(&Band::B20)); // HF expands
    }

    /// NG3K's end date is the LAST DAY on the air, the whole of it. Stored as that day's 00:00Z,
    /// an operation left the list as its announced last day began, and one announced for a single
    /// day was never on the air at all. The plan's end is the instant after that day.
    #[test]
    fn an_operation_is_on_the_air_through_the_whole_of_its_announced_last_day() {
        let html = r#"<table>
<tr><td>2026 Jun01</td><td>2026 Jun07</td><td>Mozambique</td><td>C91RU</td><td>[spots]</td><td>OQRS</td><td>NG3K</td><td>By team; HF; CW</td></tr>
<tr><td>2026 Jun03</td><td>2026 Jun03</td><td>Mauritius</td><td>3B8XX</td><td>[spots]</td><td>OQRS</td><td>NG3K</td><td>By team; 20m; CW</td></tr>
</table>"#;
        let plans = parse_adxo(html);
        let (c9, one_day) = (&plans[0], &plans[1]);
        let jun = |d: u32| ymd_to_unix(2026, 6, d);
        assert_eq!(c9.start_unix, jun(1));
        assert_eq!(
            c9.end_unix,
            jun(8),
            "the end is the instant after the last day"
        );
        // "Ends today": on the air at the start of the last day, at its noon and in its last second.
        for now in [jun(7), jun(7) + 43_200, jun(8) - 1] {
            assert!(c9.active(now), "on the air at {now}, during its last day");
        }
        assert!(!c9.active(jun(8)), "and off it as the next day begins");
        assert!(!c9.active(jun(1) - 1));
        // A one-day operation is on the air for that day, not for no time at all.
        assert_eq!(one_day.end_unix - one_day.start_unix, 86_400);
        assert!(one_day.active(jun(3)) && one_day.active(jun(3) + 80_000));
        assert!(!one_day.active(jun(4)));
    }

    /// NG3K's page is third-party HTML. A date cell with a multi-byte character across the
    /// month's third byte split that character and panicked the whole fetch; it is a date this
    /// cannot read, and the row is skipped like any other.
    #[test]
    fn a_non_ascii_date_cell_is_unreadable_not_a_panic() {
        assert_eq!(parse_date("2026 ééé01"), None);
        assert_eq!(parse_date("2026 J日n01"), None);
        assert!(
            parse_date("2026 Jun01").is_some(),
            "control: a real date still reads"
        );
    }

    /// The call cell exactly as NG3K emits it, both shapes: an operation WITH its
    /// own site (the callsign is the anchor) and one without (only the DXWatch
    /// `[spots]` anchor). Sampled from the live page 2026-07-29.
    #[test]
    fn extracts_the_expedition_site_from_the_call_cell() {
        let with_site = r#"<span class="call"><a href="https://3y0l.com/">3Y0L</a></span>"#;
        assert_eq!(
            expedition_site(with_site).as_deref(),
            Some("https://3y0l.com/")
        );
    }

    #[test]
    fn the_spots_link_is_not_an_expedition_site() {
        // THE trap in this cell: 6 of 38 sampled rows carry a DXWatch cluster-query
        // anchor and no site. Taking the first href in the cell would send the
        // operator to a spot search and call it the expedition's webpage.
        let spots_only = r#"<span class="call">TY5FR</span><br><span class="spots">
              <a href="http://www.dxwatch.com/dxsd1.php?f=0&amp;t=dx&amp;c=TY5FR">[spots]</a>
               </span>"#;
        assert_eq!(expedition_site(spots_only), None);
        // …and when BOTH are present, the site wins and the spots query is ignored.
        let both = r#"<span class="call"><a href="https://vk9xy2026.com/">VK9XY</a></span><br><span class="spots"><a href="http://www.dxwatch.com/dxsd1.php?c=VK9XY">[spots]</a></span>"#;
        assert_eq!(
            expedition_site(both).as_deref(),
            Some("https://vk9xy2026.com/")
        );
    }

    #[test]
    fn refuses_a_non_http_scheme() {
        // This HTML is third-party. A javascript:/file: href must die at the parser,
        // not at the point where the operator's browser is asked to open it.
        for bad in [
            r#"<span class="call"><a href="javascript:alert(1)">X</a></span>"#,
            r#"<span class="call"><a href="file:///etc/passwd">X</a></span>"#,
            r#"<span class="call"><a href="/relative/path">X</a></span>"#,
        ] {
            assert_eq!(expedition_site(bad), None, "accepted {bad}");
        }
    }

    /// Both rows are copied verbatim from the live page (2026-07-29), whitespace
    /// included. That matters in the second one: `strip_tags` does not insert a
    /// word boundary where a tag was, so the only thing separating the callsign
    /// from the `[spots]` label is the source's own newline inside the span. Trim
    /// it and the cell text becomes "TY5FR[spots]" and the call stops resolving —
    /// so keep these fixtures byte-faithful rather than tidying them up.
    #[test]
    fn a_row_carries_its_site_through_to_the_plan() {
        let html = r#"<table>
<tr class="adxoitem"><td class="date">2026 Oct07</td><td class="date">2026 Oct21</td><td class="cty">Solomon Is</td><td class="call"><span class="call"><a href="https://solomon2026.com/">H49A</a></span></td><td class="qsl">LoTW</td><td class="rep">OPDX</td><td class="info">By team; HF + 6m; CW SSB FT8</td></tr>
<tr class="adxoitem"><td class="date">2026 Jul07</td><td class="date">2026 Aug04</td><td class="cty">Benin</td><td><span class="call">TY5FR</span><br><span class="spots">
			  <a href="http://www.dxwatch.com/dxsd1.php?c=TY5FR">[spots]</a>
			   </span></td><td class="qsl">LoTW</td><td class="rep">TDDX</td><td class="info">By DL1BUG; 160-10m; CW SSB</td></tr>
</table>"#;
        let plans = parse_adxo(html);
        assert_eq!(plans.len(), 2);
        assert_eq!(plans[0].call, "H49A");
        assert_eq!(
            plans[0].website.as_deref(),
            Some("https://solomon2026.com/")
        );
        // Unchanged behaviour: the call is still read from the cell TEXT, and the
        // spots anchor leaves the second operation with no site at all.
        assert_eq!(plans[1].call, "TY5FR");
        assert_eq!(plans[1].website, None);
    }

    #[test]
    fn band_range_and_single() {
        assert!(parse_bands("80-6m").contains(&Band::B40));
        assert!(parse_bands("only 6m here").contains(&Band::B6));
        assert!(!parse_bands("12m only").contains(&Band::B2)); // "12m" is not 2m
    }

    #[test]
    fn call_matches_requires_slash_boundary() {
        // Legit portable variants match (base as leading/trailing token, or a
        // portable prefix token), commutatively.
        assert!(call_matches("3Y0J/MM", "3Y0J"));
        assert!(call_matches("3Y0J", "3Y0J/MM"));
        assert!(call_matches("OX/K1ABC", "K1ABC"));
        assert!(call_matches("FO/F6BCW", "FO"));
        assert!(call_matches("W1AW", "W1AW"));

        // The bug: a bare-prefix plan call must NOT tag unrelated stations that
        // merely start with (or extend) it — no '/' boundary, no match.
        assert!(!call_matches("FO", "FO4BM"));
        assert!(!call_matches("FO4BM", "FO"));
        assert!(!call_matches("W1AW", "W1AWX"));
        assert!(!call_matches("K", "K1ABC"));
        assert!(!call_matches("", "FO"));
    }
}
