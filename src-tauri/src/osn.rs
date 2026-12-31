//! The Open Spotting Network trial's worker: the HTTP and the two background threads.
//!
//! Every decision is `tempo_app::osn`'s and `tempo_app::osn_outbox`'s; this module only carries
//! them out. Three threads of their own, started once per run ([`spawn`]):
//!
//! - **"nexus-osn"** wakes every [`EVERY`]: reads what it needs from the engine and keeps the
//!   records settled since the last pass ([`tempo_app::osn_outbox::tick_pass`], every
//!   [`tempo_app::osn_outcome::TICK_S`]). It makes no request, so an off is seen at its next wake
//!   whatever the server does, and nothing decoded from then on is collected.
//! - **"nexus-osn-scores"** wakes every [`EVERY`] and makes the score request when one is due
//!   ([`tempo_app::osn::score_pass`]).
//! - **"nexus-osn-upload"** wakes every [`EVERY`] and sends a batch of the outbox when one is
//!   due ([`tempo_app::osn_outbox::upload_pass`]), then the station details when they are
//!   ([`tempo_app::osn::station_pass`]): built from the operator's own Settings, never asked for.
//!   Then, while sending what the radio decodes is on, the heard batches waiting in their own
//!   outbox ([`tempo_app::osn_heard::heard_upload_pass`]); the records thread writes them there
//!   ([`tempo_app::osn_heard::heard_tick_pass`]).
//!
//! **Never on the engine thread or the UI thread, and nothing waits for a request.** The engine
//! is read with `engine_try_lock`: a busy engine costs this pass, never a wait. The client's own lock is
//! never held across a request, so the engine's hooks reach it at once even while a request
//! hangs, and each kind of request has its own thread, so at most one of each is in flight. Every
//! request has a [`REQUEST_TIMEOUT_S`] limit for the whole of it.
//!
//! ⛔ **Every request reads the settings first** ([`may_start`], through [`tempo_app::osn::ask`], which
//! alone can start one; the band figures' go the same way). Turned off, paused, not readable
//! because the engine is busy, or Nexus closing ([`closing`]): nothing starts, and what waited
//! stays where it was. The last reading is never used in place of the present one.
//!
//! **Off means silent.** The HTTP client is built on the first request, and with both settings
//! off no request is ever made: no socket is opened and no DNS lookup is made, at start-up or
//! after. A lost network shows only on the Settings status line and as one log line per change
//! of state: no dialog, no toast, no sound.
//!
//! The server is [`tempo_app::osn::DEFAULT_SERVER`]; `NEXUS_OSN_SERVER` points the worker at a
//! test server instead (https, or plain http on this machine only: [`tempo_app::osn::server_url`]).
//! No test here reaches the real one: they run against a local stand-in.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use tempo_app::engine::{engine_lock, engine_try_lock, Engine};
use tempo_app::osn::{
    lock, score_pass, server_url, station_pass, Context, Leave, Osn, OsnShared, Poster, Reply,
    StationFacts, REQUEST_TIMEOUT_S,
};
use tempo_app::osn_heard::{
    heard_delete_unsent, heard_tick_pass, heard_upload_pass, HeardCount, HeardOutbox,
};
use tempo_app::osn_outbox::{tick_pass, upload_pass, Outbox};
use tempo_app::osn_outcome::TICK_S;

use crate::SharedEngine;
use tauri::State;

/// How often each thread wakes.
pub const EVERY: Duration = Duration::from_secs(1);
/// The most of a reply that is read. A score reply for 100 stations is a few kilobytes.
pub(crate) const REPLY_CAP: u64 = 256 * 1024;

/// The user agent every request carries: `nexus/<version>`, and nothing else identifying.
pub(crate) fn user_agent() -> String {
    tempo_app::osn_outcome::app_name(app_version())
}

/// The app's version as tauri.conf.json gives it: the one the app shows, which a beta's tag
/// stamps with its suffix (`1.26.0-beta.6`). Not this crate's `CARGO_PKG_VERSION`, which the
/// stamp never reaches, so a beta would name itself as the release it precedes.
pub(crate) fn app_version() -> &'static str {
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION.get_or_init(|| crate::context().package_info().version.to_string())
}

/// A `Retry-After` value as seconds from `now`: its seconds form, or an HTTP date (one already
/// gone by is no wait). `None` for anything else.
pub(crate) fn retry_after_s(value: &str, now: u64) -> Option<u64> {
    let value = value.trim();
    if let Ok(s) = value.parse::<u64>() {
        return Some(s);
    }
    let at = propagation::arrival::parse_http_date(value)?;
    Some(u64::try_from(at).unwrap_or(0).saturating_sub(now))
}

/// The client's state, one per process: the engine's hooks, the worker and (later) the Settings
/// section all reach this one.
pub fn shared() -> &'static OsnShared {
    static SHARED: OnceLock<OsnShared> = OnceLock::new();
    SHARED.get_or_init(|| Osn::shared(app_version()))
}

/// The outbox, one per process: the uploader and the Settings section read and change this one,
/// so "Delete unsent records" holds the same guard as an append or an upload's removal. Each radio
/// window has its own ([`calls_dir`]); the file every window shared up to 1.26.2 is settled once,
/// here, before anything reads the new one ([`take_shared_file`]), and so is its count
/// ([`carry_count`]).
pub fn outbox() -> &'static Arc<Outbox> {
    static OUTBOX: OnceLock<Arc<Outbox>> = OnceLock::new();
    OUTBOX.get_or_init(|| {
        let profile = crate::active_profile();
        let outbox = Outbox::new(&calls_dir(profile));
        let adopt = profile.is_none() && only_the_default_window_has_run(&crate::config_base());
        if adopt {
            carry_count(&crate::shared_data_dir(), &calls_dir(profile));
        }
        take_shared_file(&crate::shared_data_dir(), &outbox, adopt);
        Arc::new(outbox)
    })
}

/// ⛔ Where the call records wait to be sent: the window's own settings folder, beside the switches
/// and the contest pause that govern them, never the data folder every radio window shares. Shared,
/// a window still on sent the records of a window its operator had stopped or a contest had paused,
/// and its Delete removed the other windows' records. The count of records sent moves with them.
fn calls_dir(profile: Option<&str>) -> std::path::PathBuf {
    crate::config_dir_for(profile)
}

/// The file every radio window shared up to 1.26.2, in the shared data folder. Its records do not
/// say which window kept them. The new file has another name ([`tempo_app::osn_outbox::FILE_NAME`]),
/// because the default window's settings folder is the shared data folder unless it was moved.
const SHARED_FILE: &str = "osn-outbox.jsonl";

/// The count every radio window shared up to 1.26.2, beside [`SHARED_FILE`]: the whole station's
/// records sent. The new count has another name ([`tempo_app::osn_outbox::COUNT_NAME`]) for the
/// same reason as the file: in the default window's settings folder the old one would be read as
/// that window's own, and "Records sent from this window" would show the whole station's.
const SHARED_COUNT: &str = "osn-sent-counted";

/// ⛔ The 1.26 count, carried once into `own_dir` as that window's own, only when it IS its own
/// (the caller's `adopt`: the default window, the only one that ever ran). Only when `own_dir` has
/// no count yet, so a count the window has kept since is never overwritten. The old file is left
/// alone. Every other window starts at 0.
fn carry_count(shared: &std::path::Path, own_dir: &std::path::Path) {
    let own = own_dir.join(tempo_app::osn_outbox::COUNT_NAME);
    if own.exists() {
        return;
    }
    let Ok(text) = std::fs::read_to_string(shared.join(SHARED_COUNT)) else {
        return;
    };
    if let Err(e) =
        std::fs::create_dir_all(own_dir).and_then(|()| std::fs::write(&own, text.trim()))
    {
        tempo_core::applog::warn("osn", &format!("the count from 1.26 not kept ({e})"));
    }
}

/// Whether the default window is the only one that has run on this computer: no `tempo-<profile>`
/// folder beside its own in `base`. Not readable is a no.
fn only_the_default_window_has_run(base: &std::path::Path) -> bool {
    let Ok(entries) = std::fs::read_dir(base) else {
        return false;
    };
    !entries.flatten().any(|e| {
        e.file_name()
            .to_str()
            .is_some_and(|n| n.starts_with("tempo-"))
            && e.path().is_dir()
    })
}

/// ⛔ The 1.26 shared file, settled at start: its records go to `own` only when `adopt` (the
/// default window, the only one that ever ran, so they are its own), and otherwise are deleted
/// unsent: one whose window cannot be known could be one its operator stopped or a contest paused,
/// and sending less is the safe side. The file is removed BEFORE its records are added, so a
/// removal that fails sends nothing twice, and nothing is ever left for another window to send.
fn take_shared_file(shared: &std::path::Path, own: &Outbox, adopt: bool) {
    let old = shared.join(SHARED_FILE);
    let Ok(text) = std::fs::read_to_string(&old) else {
        return;
    };
    if let Err(e) = std::fs::remove_file(&old) {
        tempo_core::applog::warn("osn", &format!("{SHARED_FILE} could not be removed ({e})"));
        return;
    }
    let lines: Vec<String> = text.lines().map(str::to_string).collect();
    if adopt {
        if let Err(e) = own.append(&lines) {
            tempo_core::applog::warn("osn", &format!("call records from 1.26 not kept ({e})"));
        }
    } else if !lines.is_empty() {
        tempo_core::applog::info(
            "osn",
            &format!(
                "{} call records left by 1.26 deleted unsent: shared by every radio window, they \
                 do not say which window kept them",
                lines.len()
            ),
        );
    }
}

/// The heard outbox, one per process, apart from the outcome outbox and never in it.
pub fn heard_outbox() -> &'static Arc<HeardOutbox> {
    static OUTBOX: OnceLock<Arc<HeardOutbox>> = OnceLock::new();
    OUTBOX.get_or_init(|| Arc::new(HeardOutbox::new(&heard_dir(crate::active_profile()))))
}

/// ⛔ Where the decodes wait to be sent: the window's own settings folder, beside the switches and
/// the contest pause that govern them, never the data folder every radio window shares. Shared, a
/// window still on would post the batches of a window its operator had stopped or a contest had
/// paused, under that window's callsign, and its Delete would remove the other window's batches.
fn heard_dir(profile: Option<&str>) -> std::path::PathBuf {
    crate::config_dir_for(profile)
}

/// The real POST, through the reqwest client Nexus already uses. Built on first use, so a run
/// that never asks anything never makes a client. It follows no redirect: the server answers each
/// route itself, so a redirect could only send the request (and the operator's callsign and
/// locator) somewhere else, or over plain http; it comes back as the reply, a refusal.
pub struct Http {
    client: OnceLock<Result<reqwest::blocking::Client, String>>,
}

impl Http {
    pub fn new() -> Self {
        Self {
            client: OnceLock::new(),
        }
    }

    fn client(&self) -> Result<&reqwest::blocking::Client, String> {
        self.client
            .get_or_init(|| {
                reqwest::blocking::Client::builder()
                    .timeout(Duration::from_secs(REQUEST_TIMEOUT_S))
                    .user_agent(user_agent())
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                    .map_err(|e| e.to_string())
            })
            .as_ref()
            .map_err(Clone::clone)
    }
}

impl Http {
    fn post_json(&self, _: Leave, url: &str, body: &str) -> Result<Reply, String> {
        let resp = self
            .client()?
            .post(url)
            // The client's own timeout starts again at every read of the reply, so a server that
            // sends a byte every few seconds would hold the request without end. Set on the
            // request, the same limit is one deadline from connecting to the last byte; a read
            // still waiting then ends at it.
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_S))
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.to_string())
            .send()
            .map_err(|e| e.to_string())?;
        let status = resp.status().as_u16();
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| retry_after_s(v, now()))
            .filter(|_| status == 429);
        let body =
            propagation::live::body::read_capped(resp, REPLY_CAP, "Open Spotting Network server")?;
        Ok(Reply {
            status,
            body,
            retry_after,
        })
    }
}

/// What the client needs from the engine now. Paused (both switches off) while a contest runs.
pub fn context(eng: &Engine) -> Context {
    let s = eng.settings();
    Context {
        switches: s.osn_switches(eng.in_field_day()),
        call: s.mycall.clone(),
        grid: s.mygrid.clone(),
        band: Some(s.band.clone()).filter(|b| !b.trim().is_empty()),
        mode: eng.tier().label().to_string(),
        selected: eng.qso_dxcall().map(str::to_string),
        station: StationFacts::from_settings(s),
        read_at_half: eng.osn_now_half(),
    }
}

/// The station details the trial would be sent, exactly as they would be posted, built from the
/// operator's own settings (the trial never asks for them): Station power, the
/// active station profile's antenna, the antenna gain, and the radio's rotator. They are posted
/// only while taking part. `None` while Nexus has no callsign and locator the trial takes. Reads;
/// sends nothing.
#[tauri::command]
pub async fn osn_station_preview(state: State<'_, SharedEngine>) -> Result<Option<String>, String> {
    crate::with_engine(&state, |eng| {
        tempo_app::osn::station_preview(eng.settings(), &user_agent())
    })
    .await
}

/// The antenna type `text` names, as the trial is told it while the station profile chooses none
/// (`tempo_app::osn::antenna_kind`): the station profile's settings offer it as a suggestion. Reads nothing
/// of the station's; stores and sends nothing.
#[tauri::command]
pub fn osn_antenna_kind(text: String) -> String {
    tempo_app::osn::antenna_kind(&text).to_string()
}

/// Raised once Nexus begins to close ([`closing`]).
static CLOSING: AtomicBool = AtomicBool::new(false);

/// Nexus is closing: from here on no request to the network starts, while its threads run on until
/// the process ends. It only raises a flag, so it stands before the radio's stop and costs it
/// nothing.
pub(crate) fn closing() {
    CLOSING.store(true, Ordering::SeqCst);
}

/// The settings as they are at this moment, read by `context` and taken in by `take`. False, and
/// nothing taken in, when the engine is busy: it is tried, never waited for. One thread at a time
/// from the reading to the taking in, so an older reading is never taken in over a newer one.
fn take_present<C>(
    engine: &SharedEngine,
    context: impl FnOnce(&Engine) -> C,
    take: impl FnOnce(C),
) -> bool {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _one = ONE_AT_A_TIME.lock().unwrap_or_else(|p| p.into_inner());
    let read = match engine_try_lock(engine) {
        Ok(eng) => context(&eng),
        Err(std::sync::TryLockError::Poisoned(p)) => context(&p.into_inner()),
        Err(std::sync::TryLockError::WouldBlock) => return false,
    };
    take(read);
    true
}

/// ⛔ [`take_present`] for a request about to start, the band figures' too: false as well once Nexus
/// is closing.
pub(crate) fn may_start<C>(
    engine: &SharedEngine,
    context: impl FnOnce(&Engine) -> C,
    take: impl FnOnce(C),
) -> bool {
    take_present(engine, context, take) && !CLOSING.load(Ordering::SeqCst)
}

/// The HTTP, with the engine whose settings every request asks first.
struct Station {
    http: Http,
    engine: SharedEngine,
}

impl Poster for Station {
    fn take_present(&self, osn: &Mutex<Osn>) -> bool {
        may_start(&self.engine, context, |ctx| lock(osn).configure(ctx))
    }

    fn post_json(&self, leave: Leave, url: &str, body: &str) -> Result<Reply, String> {
        self.http.post_json(leave, url, body)
    }
}

/// What one of the threads does at each wake.
type Wake = Box<dyn FnMut() + Send>;

/// The three threads' names, and what each does at a wake.
fn workers(
    engine: &SharedEngine,
    osn: &OsnShared,
    outbox: &Arc<Outbox>,
    heard: &Arc<HeardOutbox>,
    server: &str,
    now: fn() -> u64,
) -> [(&'static str, Wake); 3] {
    let station = || Station {
        http: Http::new(),
        engine: engine.clone(),
    };
    let records = {
        let (engine, osn) = (engine.clone(), osn.clone());
        let (outbox, heard) = (outbox.clone(), heard.clone());
        let mut pass = 0u64;
        move || {
            // Nothing is kept on settings that could not be read: the next wake keeps it.
            if take_present(&engine, context, |ctx| lock(&osn).configure(ctx)) {
                records_pass(&osn, &outbox, &heard, &mut pass, now());
            }
        }
    };
    let scores = {
        let (station, osn, server) = (station(), osn.clone(), server.to_string());
        move || {
            score_pass(&osn, &station, &server, now);
            log_changes(&osn);
        }
    };
    let uploads = {
        let (station, osn, server) = (station(), osn.clone(), server.to_string());
        let (outbox, heard) = (outbox.clone(), heard.clone());
        move || {
            upload_pass(&osn, &outbox, &station, &server, now);
            station_pass(&osn, &station, &server, now);
            heard_upload_pass(&osn, &heard, &station, &server, now);
            log_changes(&osn);
        }
    };
    [
        ("nexus-osn", Box::new(records)),
        ("nexus-osn-scores", Box::new(scores)),
        ("nexus-osn-upload", Box::new(uploads)),
    ]
}

/// Start the threads, once per run.
pub fn spawn(engine: SharedEngine) {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        // The engine's hooks report to the same client (engine, then client: the lock order).
        engine_lock(&engine).set_osn(shared().clone());
        let (outbox, heard) = (outbox(), heard_outbox());
        for (name, mut wake) in workers(&engine, shared(), outbox, heard, &server_url(), now) {
            let started = std::thread::Builder::new()
                .name(name.into())
                .spawn(move || {
                    if name == "nexus-osn-upload" {
                        // A write that fails here is made good before any upload, which drops them
                        // too.
                        let _ = outbox.drop_band_changes();
                    }
                    loop {
                        std::thread::sleep(EVERY);
                        wake();
                    }
                });
            // Nexus opens without the trial rather than not at all.
            if let Err(e) = started {
                tempo_core::applog::warn(
                    "osn",
                    &format!("the Open Spotting Network thread {name} not started ({e})"),
                );
            }
        }
    });
}

pub(crate) fn now() -> u64 {
    crate::now_unix().max(0) as u64
}

// ---- what the screens read ----

/// A score the operator may see, as the chips take it: `left_s` is how many seconds it is good
/// for from this answer, so a chip goes when its time is up even if the next read is late, and
/// whatever the two computers' clocks say when another one drives this station.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsnChip {
    /// The station's base callsign.
    pub call: String,
    pub band: String,
    /// The mode the score was asked in: a chip stands only beside a row of this band and mode.
    pub mode: String,
    pub p: f32,
    pub left_s: u64,
}

/// What the chips read: the scores the operator may see and the credit line of the reply they
/// came in. Both empty unless "Show scores" is on (`Osn::shown_scores`, `Osn::attribution`), so
/// a score the server said to hide never reaches the screen.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsnScores {
    pub scores: Vec<OsnChip>,
    pub attribution: String,
}

/// What the Settings section shows: the status line, how many records the server has accepted,
/// the outbox exactly as it is on disk (the file that is posted), and what the radio decodes
/// counted as periods and messages, sent and waiting (too many lines to show).
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsnView {
    pub status: String,
    /// The moment `status` names (its `HH:MM UTC`), for the screen to give in both clocks.
    pub status_at: Option<u64>,
    /// Records the server has accepted, a running count.
    pub counted_sent: u32,
    pub outbox: String,
    /// The operator's callsign while nothing is sent because the network does not take it: the
    /// screen says so in the operator's language in place of `status`.
    pub stopped_for: Option<String>,
    /// Periods and decoded messages the server has taken, a running count.
    pub heard_sent: HeardCount,
    /// Periods and decoded messages waiting in the heard outbox.
    pub heard_waiting: HeardCount,
}

fn scores_at(osn: &Mutex<Osn>, now: u64) -> OsnScores {
    let o = lock(osn);
    OsnScores {
        scores: o
            .shown_scores(now)
            .into_iter()
            .map(|s| OsnChip {
                left_s: s.until.saturating_sub(now),
                call: s.call,
                band: s.band,
                mode: s.mode,
                p: s.p,
            })
            .collect(),
        attribution: o.attribution().to_string(),
    }
}

fn view_of(osn: &Mutex<Osn>, outbox: &Outbox, heard: &HeardOutbox) -> OsnView {
    let (status, status_at, stopped_for) = {
        let o = lock(osn);
        (
            o.status_line().to_string(),
            o.status_at(),
            o.stopped_for().map(str::to_string),
        )
    };
    OsnView {
        status,
        status_at,
        counted_sent: outbox.counted_sent(),
        outbox: outbox.contents(),
        stopped_for,
        heard_sent: heard.counted_sent(),
        heard_waiting: heard.waiting(),
    }
}

/// The scores the chips may show now, with the credit line. Reads; sends nothing.
#[tauri::command]
pub fn osn_scores() -> OsnScores {
    scores_at(shared(), now())
}

/// The Settings section's status line, count of records sent and outbox. Reads; sends nothing.
#[tauri::command(async)]
pub fn osn_view() -> OsnView {
    view_of(shared(), outbox(), heard_outbox())
}

/// "Delete unsent records": removes the outbox, then answers as [`osn_view`] does.
#[tauri::command(async)]
pub fn osn_delete_unsent() -> Result<OsnView, String> {
    outbox().clear().map_err(|e| e.to_string())?;
    Ok(view_of(shared(), outbox(), heard_outbox()))
}

/// "Delete unsent decodes": removes the heard outbox and forgets what is held in memory (what the
/// radio decoded and is not sent yet, [`heard_delete_unsent`]), then answers as [`osn_view`] does.
/// The outcome records are not touched.
#[tauri::command(async)]
pub fn osn_delete_unsent_heard() -> Result<OsnView, String> {
    heard_delete_unsent(shared(), heard_outbox()).map_err(|e| e.to_string())?;
    Ok(view_of(shared(), outbox(), heard_outbox()))
}

/// One wake of the records thread, the present settings taken in: keep what has settled every
/// [`TICK_S`] passes and the decodes that are due, and log a change. While a score request is on its
/// way that pass waits for it: a call record is kept only with a reply behind it, and a contact
/// logged meanwhile would lose its record.
fn records_pass(osn: &Mutex<Osn>, outbox: &Outbox, heard: &HeardOutbox, pass: &mut u64, now: u64) {
    let settle = pass.is_multiple_of(TICK_S);
    if !settle || !lock(osn).awaits_scores() {
        if settle {
            tick_pass(osn, outbox, now);
        }
        *pass += 1;
    }
    heard_tick_pass(osn, heard, now);
    log_changes(osn);
}

/// The one log line owed for a change of state, if any.
fn log_changes(osn: &Mutex<Osn>) {
    let line = lock(osn).take_log_line();
    if let Some(line) = line {
        tempo_core::applog::info("osn", &line);
    }
}

#[cfg(test)]
pub(crate) mod off_means_off;

#[cfg(test)]
mod tests {
    //! Against a local stand-in server ([`HERE`]), with the real HTTP client: one that answers,
    //! one that is not there, and one that accepts and never answers.
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::time::Instant;
    use tempo_app::osn::Switches;

    /// Where the stand-ins listen: a loopback address of their own, not 127.0.0.1. Other tests'
    /// left-over clients go on dialling 127.0.0.1 at ports a stand-in may be handed, and were
    /// counted as Nexus asking again. Nobody else dials this address, so every connection that
    /// arrives is Nexus's and counts. (Linux, where all of 127.0.0.0/8 is this computer; macOS
    /// would need an alias.)
    pub(super) const HERE: std::net::Ipv4Addr = std::net::Ipv4Addr::new(127, 77, 0, 2);

    /// What a stand-in server was sent: every body, each answered "all accepted".
    struct Taken(Mutex<Vec<String>>);

    impl Poster for Taken {
        fn take_present(&self, _: &Mutex<Osn>) -> bool {
            true
        }
        fn post_json(&self, _: Leave, _url: &str, body: &str) -> Result<Reply, String> {
            self.0.lock().unwrap().push(body.to_string());
            Ok(Reply {
                status: 200,
                body: r#"{"accepted":1,"refused":[]}"#.into(),
                retry_after: None,
            })
        }
    }

    /// The HTTP alone, for a client whose settings the test gave it.
    impl Poster for Http {
        fn take_present(&self, _: &Mutex<Osn>) -> bool {
            true
        }
        fn post_json(&self, leave: Leave, url: &str, body: &str) -> Result<Reply, String> {
            Http::post_json(self, leave, url, body)
        }
    }

    /// A call record of `dx`'s, at `t`, under a callsign the network takes.
    fn call_record(dx: &str, t: u64) -> String {
        format!(r#"{{"v":1,"kind":"call","call":"W9XYZ","dx":"{dx}","t":{t}}}"#)
    }

    /// ⛔ THREE RADIO WINDOWS, ONE ON, ONE STOPPED, ONE PAUSED FOR A CONTEST: each keeps its call
    /// records where only it reads them, so the window still on sends its own and never a record
    /// of a window its operator stopped or a contest paused, and a Delete in one leaves the
    /// others'. CONTROL: the window still on does send (its own record).
    #[test]
    fn a_window_still_on_never_sends_a_stopped_or_paused_windows_calls() {
        const NOW: u64 = 2_000_000_000;
        let window = |profile: &str| Outbox::new(&super::calls_dir(Some(profile)));
        let (on, stopped, paused) = (window("r0"), window("r1"), window("r2"));
        on.append(&[call_record("K1ON", NOW)]).unwrap();
        stopped.append(&[call_record("K2OFF", NOW)]).unwrap();
        paused.append(&[call_record("K3CTS", NOW)]).unwrap();
        let in_contest = tempo_app::settings::Settings {
            mycall: "W9XYZ".into(),
            mygrid: "EN52".into(),
            fd_active: true,
            osn: tempo_app::settings::OsnSettings {
                take_part: true,
                consented: true,
                ..Default::default()
            },
            ..Default::default()
        };
        let paused_osn = Mutex::new(Osn::new("9.9.9"));
        lock(&paused_osn).configure(Context {
            switches: in_contest.osn_switches(false),
            ..ctx(true, false)
        });
        assert!(
            !in_contest.osn_switches(false).take_part,
            "control: the contest pauses it"
        );

        let taken = Taken(Mutex::new(Vec::new()));
        for (osn, outbox) in [
            (client(true, false), &on),
            (client(false, false), &stopped),
            (paused_osn, &paused),
        ] {
            upload_pass(&osn, outbox, &taken, "http://127.0.0.1:9", || NOW);
        }
        let sent = taken.0.lock().unwrap().join("\n");
        assert!(
            sent.contains("K1ON"),
            "control: the window still on sends its own: {sent}"
        );
        assert!(
            !sent.contains("K2OFF"),
            "a stopped window's record was sent: {sent}"
        );
        assert!(
            !sent.contains("K3CTS"),
            "a contest-paused window's record was sent: {sent}"
        );

        // A Delete in the paused window leaves the stopped window's records, still waiting.
        paused.clear().unwrap();
        assert!(
            stopped.contents().contains("K2OFF"),
            "the Delete took the stopped window's"
        );
    }

    const WINDOW_CHILD: &str = "NEXUS_OSN_CALLS_WINDOW_CHILD";

    /// ⛔ THE RUNNING APP, AS A RADIO WINDOW: a process started for radio 1 (`NEXUS_PROFILE=r1`, as
    /// the radio picker starts one) keeps its call records in its own settings folder, never in the
    /// data folder every window shares, and takes nothing of the file 1.26 left there. Run in a
    /// child, because the profile is read once per process.
    #[test]
    fn a_radio_window_process_keeps_its_calls_in_its_own_folder() {
        if std::env::var(WINDOW_CHILD).is_ok() {
            assert_eq!(
                crate::active_profile(),
                Some("r1"),
                "control: the child is radio 1's"
            );
            // As 1.26 left it: the shared file holds a record no window can be named for, and
            // this radio window's folder exists, as it does for any window that has run.
            let shared = crate::shared_data_dir();
            std::fs::create_dir_all(&shared).unwrap();
            std::fs::write(
                shared.join(SHARED_FILE),
                format!("{}\n", call_record("K1OLD", 1)),
            )
            .unwrap();
            std::fs::create_dir_all(crate::config_dir_for(Some("r1"))).unwrap();
            outbox().append(&[call_record("K1ABC", 1)]).unwrap();
            assert!(
                !outbox().contents().contains("K1OLD"),
                "a radio window took a record of the shared file"
            );
            let own = crate::config_dir_for(Some("r1")).join(tempo_app::osn_outbox::FILE_NAME);
            assert!(own.exists(), "not in the window's own folder: {own:?}");
            assert!(
                !crate::shared_data_dir().join(SHARED_FILE).exists(),
                "the shared file stayed, or the window wrote there"
            );
            return;
        }
        let out = std::process::Command::new(std::env::current_exe().expect("test binary"))
            .args([
                "--exact",
                "osn::tests::a_radio_window_process_keeps_its_calls_in_its_own_folder",
                "--nocapture",
            ])
            .env(WINDOW_CHILD, "1")
            .env("NEXUS_PROFILE", "r1")
            .output()
            .expect("re-run this test binary");
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success(),
            "the radio window failed: {stdout}\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(
            stdout.contains("1 passed"),
            "the child ran nothing: {stdout}"
        );
    }

    const MAIN_CHILD: &str = "NEXUS_OSN_CALLS_MAIN_CHILD";

    /// ⛔ THE RUNNING APP, AS THE MAIN WINDOW, AT ITS FIRST START AFTER 1.26: with no profile, the
    /// file 1.26 left in the shared data folder becomes its own only where no radio window has ever
    /// run on this computer (no `tempo-<profile>` folder); where one has, its records are deleted
    /// unsent. Either way the shared file goes. One child process per case, because the profile
    /// and the outbox are settled once per process.
    #[test]
    fn the_main_window_process_keeps_1_26_records_only_if_no_radio_window_ran() {
        if let Ok(case) = std::env::var(MAIN_CHILD) {
            assert_eq!(
                crate::active_profile(),
                None,
                "control: the child is the main window"
            );
            let shared = crate::shared_data_dir();
            std::fs::create_dir_all(&shared).unwrap();
            std::fs::write(
                shared.join(SHARED_FILE),
                format!("{}\n", call_record("K1OLD", 1)),
            )
            .unwrap();
            std::fs::create_dir_all(crate::config_dir_for(None)).unwrap();
            let radio_ran = case == "radio-ran";
            if radio_ran {
                std::fs::create_dir_all(crate::config_dir_for(Some("r1"))).unwrap();
            }
            let kept = outbox().contents().contains("K1OLD");
            assert_eq!(
                kept, !radio_ran,
                "case {case}: the main window kept the 1.26 records: {kept}"
            );
            assert!(
                !shared.join(SHARED_FILE).exists(),
                "case {case}: the shared file stayed"
            );
            return;
        }
        for case in ["alone", "radio-ran"] {
            let out = std::process::Command::new(std::env::current_exe().expect("test binary"))
                .args([
                    "--exact",
                    "osn::tests::the_main_window_process_keeps_1_26_records_only_if_no_radio_window_ran",
                    "--nocapture",
                ])
                .env(MAIN_CHILD, case)
                .env_remove("NEXUS_PROFILE")
                .output()
                .expect("re-run this test binary");
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(
                out.status.success(),
                "the main window, {case}, failed: {stdout}\n{}",
                String::from_utf8_lossy(&out.stderr)
            );
            assert!(
                stdout.contains("1 passed"),
                "the child ran nothing ({case}): {stdout}"
            );
        }
    }

    /// ⛔ UPGRADE FROM 1.26: the file every window shared holds records whose window cannot be
    /// known. Only a station where the default window is the only one that ever ran (no
    /// `tempo-<profile>` folder) hands them on, to that window; anywhere else they are deleted
    /// unsent, so a record its operator stopped is never sent. Either way the shared file goes.
    #[test]
    fn the_shared_file_of_1_26_goes_to_the_only_window_or_to_none() {
        let base = crate::config_base();
        let shared = crate::shared_data_dir();
        let old = shared.join(SHARED_FILE);
        let plant = || {
            std::fs::create_dir_all(&shared).unwrap();
            std::fs::write(&old, format!("{}\n", call_record("K1OLD", 1))).unwrap();
        };
        // The default window alone has ever run: its records stay its own.
        std::fs::create_dir_all(crate::config_dir_for(None)).unwrap();
        assert!(super::only_the_default_window_has_run(&base));
        plant();
        let own = Outbox::new(&super::calls_dir(None));
        super::take_shared_file(&shared, &own, true);
        assert!(
            own.contents().contains("K1OLD"),
            "the only window's records were lost"
        );
        assert!(!old.exists(), "the shared file stayed");
        own.clear().unwrap();

        // A radio window has run: the records cannot be placed, so no window gets them.
        std::fs::create_dir_all(crate::config_dir_for(Some("r1"))).unwrap();
        assert!(!super::only_the_default_window_has_run(&base));
        for (profile, adopt) in [(None, false), (Some("r0"), false)] {
            plant();
            let own = Outbox::new(&super::calls_dir(profile));
            super::take_shared_file(&shared, &own, adopt);
            assert_eq!(own.contents(), "", "{profile:?} took records it cannot own");
            assert!(!old.exists(), "the shared file stayed for {profile:?}");
        }
    }

    const COUNT_CHILD: &str = "NEXUS_OSN_CALLS_COUNT_CHILD";

    /// Runs the test `name` again in a child process with `COUNT_CHILD` set, as the radio window
    /// `profile` or (`None`) the main window, and fails unless the child ran it and it passed. A
    /// child, because the profile, the data folder and the outbox are settled once per process.
    fn count_child(name: &str, profile: Option<&str>) {
        let mut cmd = std::process::Command::new(std::env::current_exe().expect("test binary"));
        cmd.args(["--exact", &format!("osn::tests::{name}"), "--nocapture"])
            .env(COUNT_CHILD, "1");
        match profile {
            Some(p) => cmd.env("NEXUS_PROFILE", p),
            None => cmd.env_remove("NEXUS_PROFILE"),
        };
        let out = cmd.output().expect("re-run this test binary");
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success(),
            "{name} failed in its window: {stdout}\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(
            stdout.contains("1 passed"),
            "the child ran nothing ({name}): {stdout}"
        );
    }

    /// The count 1.26 kept for the whole station, in the shared data folder (`dir`).
    fn plant_1_26_count(dir: &std::path::Path) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(SHARED_COUNT), "1240").unwrap();
    }

    /// ⛔ THE MAIN WINDOW, THE ONLY ONE THAT EVER RAN: the count 1.26 kept is its own, so it goes on
    /// from there, even when the shared file of records is long gone (the usual case, once
    /// everything was sent).
    #[test]
    fn the_main_window_alone_keeps_its_1_26_count() {
        if std::env::var(COUNT_CHILD).is_err() {
            return count_child("the_main_window_alone_keeps_its_1_26_count", None);
        }
        assert_eq!(crate::active_profile(), None, "control: the main window");
        plant_1_26_count(&crate::shared_data_dir());
        assert!(!crate::shared_data_dir().join(SHARED_FILE).exists());
        assert_eq!(outbox().counted_sent(), 1240);
    }

    /// ⛔ THE MAIN WINDOW, THE ONLY ONE, ITS DATA FOLDER MOVED: the 1.26 count is in the moved
    /// folder, and still its own.
    #[test]
    fn the_main_window_alone_with_a_moved_data_folder_keeps_its_1_26_count() {
        if std::env::var(COUNT_CHILD).is_err() {
            return count_child(
                "the_main_window_alone_with_a_moved_data_folder_keeps_its_1_26_count",
                None,
            );
        }
        let moved = crate::test_dirs::root().join("moved-data");
        crate::write_data_dir_pointer_in(&crate::config_dir_for(None), &moved).unwrap();
        assert_eq!(
            crate::shared_data_dir(),
            moved,
            "control: the data folder moved"
        );
        plant_1_26_count(&moved);
        std::fs::write(
            moved.join(SHARED_FILE),
            format!("{}\n", call_record("K1OLD", 1)),
        )
        .unwrap();
        assert_eq!(outbox().counted_sent(), 1240);
        assert!(outbox().contents().contains("K1OLD"), "control: it adopted");
    }

    /// ⛔ THE MAIN WINDOW OF A STATION WHERE A RADIO WINDOW HAS RUN: the 1.26 count is the whole
    /// station's, so it is not this window's, and "Records sent from this window" starts at 0.
    #[test]
    fn the_main_window_after_a_radio_window_ran_counts_from_0() {
        if std::env::var(COUNT_CHILD).is_err() {
            return count_child(
                "the_main_window_after_a_radio_window_ran_counts_from_0",
                None,
            );
        }
        plant_1_26_count(&crate::shared_data_dir());
        std::fs::create_dir_all(crate::config_dir_for(Some("r1"))).unwrap();
        assert!(!super::only_the_default_window_has_run(
            &crate::config_base()
        ));
        assert_eq!(outbox().counted_sent(), 0);
        assert_eq!(
            std::fs::read_to_string(crate::shared_data_dir().join(SHARED_COUNT)).unwrap(),
            "1240",
            "the old count is left alone"
        );
    }

    /// ⛔ A RADIO WINDOW counts from 0: the 1.26 count is the whole station's.
    #[test]
    fn a_radio_window_counts_from_0() {
        if std::env::var(COUNT_CHILD).is_err() {
            return count_child("a_radio_window_counts_from_0", Some("r1"));
        }
        assert_eq!(crate::active_profile(), Some("r1"), "control: radio 1");
        plant_1_26_count(&crate::shared_data_dir());
        std::fs::create_dir_all(crate::config_dir_for(Some("r1"))).unwrap();
        assert_eq!(outbox().counted_sent(), 0);
    }

    /// The carry is once: a count the window already has is never overwritten by the old one.
    #[test]
    fn the_1_26_count_never_overwrites_a_windows_own() {
        let shared = crate::test_dirs::root().join("shared");
        let own_dir = crate::test_dirs::root().join("own");
        plant_1_26_count(&shared);
        super::carry_count(&shared, &own_dir);
        assert_eq!(
            Outbox::new(&own_dir).counted_sent(),
            1240,
            "control: carried"
        );
        std::fs::write(own_dir.join(tempo_app::osn_outbox::COUNT_NAME), "7").unwrap();
        super::carry_count(&shared, &own_dir);
        assert_eq!(Outbox::new(&own_dir).counted_sent(), 7);
    }

    /// ⛔ Each window's decodes wait beside its own switches: two radio windows never share the file,
    /// so one still on never posts what the other's operator stopped or a contest paused.
    #[test]
    fn each_windows_decodes_wait_beside_its_own_switches() {
        let (r0, r1) = (super::heard_dir(Some("r0")), super::heard_dir(Some("r1")));
        assert_ne!(r0, r1, "two radio windows share one file");
        assert_eq!(r0, crate::config_dir_for(Some("r0")));
        assert_eq!(super::heard_dir(None), crate::config_dir_for(None));
    }

    /// One request as the stand-in saw it: its request line, headers (lower-case names) and body.
    #[derive(Debug, Clone)]
    struct Seen {
        line: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    /// A stand-in that answers each request with the next of `replies` (status, body).
    fn server(replies: Vec<(u16, &'static str)>) -> (String, Arc<Mutex<Vec<Seen>>>) {
        server_with(
            replies
                .into_iter()
                .map(|(status, body)| (status, body, String::new()))
                .collect(),
        )
    }

    /// [`server`], each reply with more header lines (each ending `\r\n`).
    fn server_with(replies: Vec<(u16, &'static str, String)>) -> (String, Arc<Mutex<Vec<Seen>>>) {
        let listener = TcpListener::bind((HERE, 0)).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for (stream, (status, body, more)) in listener.incoming().zip(replies) {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let mut headers = Vec::new();
                loop {
                    let mut h = String::new();
                    reader.read_line(&mut h).unwrap();
                    let h = h.trim_end();
                    if h.is_empty() {
                        break;
                    }
                    let (k, v) = h.split_once(':').unwrap();
                    headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
                }
                let len: usize = headers
                    .iter()
                    .find(|(k, _)| k == "content-length")
                    .map(|(_, v)| v.parse().unwrap())
                    .unwrap_or(0);
                let mut buf = vec![0; len];
                reader.read_exact(&mut buf).unwrap();
                log.lock().unwrap().push(Seen {
                    line: line.trim_end().to_string(),
                    headers,
                    body: String::from_utf8(buf).unwrap(),
                });
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\n{more}content-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        (url, seen)
    }

    /// One POST of `{}`, for what the HTTP itself does with a reply.
    fn posted(http: &Http, url: &str) -> Result<Reply, String> {
        tempo_app::osn::ask(
            &Mutex::new(()),
            |_| true,
            |_| Some(()),
            |leave, _| http.post_json(leave, url, "{}"),
        )
        .unwrap()
    }

    fn dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("nexus-osn-shell-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctx(take_part: bool, show_scores: bool) -> Context {
        Context {
            switches: Switches {
                take_part,
                show_scores,
                heard: false,
            },
            call: "Q0TEST".into(),
            grid: "EN52wa".into(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            selected: None,
            station: StationFacts::default(),
            read_at_half: 0,
        }
    }

    /// ⛔ What the client is told names the moment it was read, on the clock the periods are
    /// numbered on (the computer's, steered by the measured offset), never earlier: a period
    /// already under way at the yes is told from one that begins after it by this alone.
    #[test]
    fn the_context_says_when_it_was_read_on_the_periods_clock() {
        let half = || {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs_f64()
                * 2.0
        };
        let mut eng = Engine::new("Q0TEST", "EN52", 0);
        // The computer's clock is `ahead` seconds ahead.
        for ahead in [0u64, 30] {
            eng.publish_clock_offset(1000 * ahead as i64, 3, None);
            assert_eq!(eng.clock_offset_ms(), Some(1000 * ahead as i64));
            let before = half() - 2.0 * ahead as f64;
            let at = context(&eng).read_at_half as f64;
            let after = half() - 2.0 * ahead as f64;
            assert!(
                before <= at && at < after + 1.0,
                "{before} {at} {after}, {ahead} s ahead"
            );
        }
    }

    fn client(take_part: bool, show_scores: bool) -> Mutex<Osn> {
        let mut o = Osn::new("9.9.9");
        o.configure(ctx(take_part, show_scores));
        o.on_decoded(1000, "CQ K1ABC FN42", -10, "20m", "FT8");
        Mutex::new(o)
    }

    const SCORES: &str = r#"{"v":1,"asOf":1,"ttl":120,"me":null,"scores":[{"call":"K1ABC","p":0.62,"show":true}],"attribution":"PSK Reporter"}"#;

    #[test]
    fn the_request_carries_json_the_user_agent_and_nothing_identifying() {
        let (url, seen) = server(vec![(200, SCORES)]);
        let osn = client(true, true);
        score_pass(&osn, &Http::new(), &url, || 1000);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/score HTTP/1.1");
        let header = |k: &str| {
            seen[0]
                .headers
                .iter()
                .find(|(n, _)| n == k)
                .map(|(_, v)| v.as_str())
        };
        assert_eq!(header("content-type"), Some("application/json"));
        assert_eq!(header("user-agent"), Some(user_agent().as_str()));
        assert_eq!(
            user_agent(),
            tempo_app::osn_outcome::app_name(app_version())
        );
        for (name, _) in &seen[0].headers {
            assert!(
                [
                    "host",
                    "content-type",
                    "user-agent",
                    "content-length",
                    "accept",
                    "accept-encoding"
                ]
                .contains(&name.as_str()),
                "no other header: {name}"
            );
        }
        let body: serde_json::Value = serde_json::from_str(&seen[0].body).unwrap();
        assert_eq!(
            body,
            serde_json::json!({"v":1,"call":"Q0TEST","grid":"EN52","band":"20m","mode":"FT8","targets":[{"call":"K1ABC","snr":-10}],"keep":true,"app":"nexus/9.9.9"})
        );
        assert_eq!(
            lock(&osn).shown_scores(1000).len(),
            1,
            "the reply was taken"
        );
    }

    #[test]
    fn the_posted_outcome_body_is_the_outbox_byte_for_byte() {
        let (url, seen) = server(vec![(200, r#"{"accepted":2,"refused":[]}"#)]);
        let outbox = Outbox::new(&dir("bytes"));
        let lines = [
            r#"{"kind":"call","v":1,"call":"Q0TEST","app":"nexus/9.9.9","t":1000,"band":"20m","mode":"FT8","me":"EN52","dx":"K1ABC","snr":-3,"snrAge":4,"ntx":2,"init":"me","p":null,"shown":null,"ok":false,"logged":false}"#.to_string(),
            r#"{"kind":"call","v":1,"call":"Q0TEST","app":"nexus/9.9.9","t":1100,"band":"20m","mode":"FT8","me":"EN52","dx":"JA1XYZ","snr":null,"snrAge":null,"ntx":3,"init":"tail","p":0.25,"shown":false,"ok":true,"logged":true}"#.to_string(),
        ];
        outbox.append(&lines).unwrap();
        let text = outbox.contents();
        let osn = client(true, false);
        upload_pass(&osn, &outbox, &Http::new(), &url, || 2000);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/outcome HTTP/1.1");
        let posted = &seen[0].body;
        let inner = posted
            .strip_prefix(r#"{"records":["#)
            .and_then(|b| b.strip_suffix("]}"))
            .unwrap();
        assert_eq!(
            inner,
            text.trim_end().replace('\n', ","),
            "the bytes on disk"
        );
        assert!(outbox.contents().is_empty() && outbox.counted_sent() == 2);
        assert!(lock(&osn).status_line().starts_with("Last sent"));
    }

    /// A port nothing listens on: no stall, no record, one status line, one log line.
    #[test]
    fn an_unreachable_server_is_quiet() {
        let at = crate::lan_client::tests::where_nothing_listens(std::net::Ipv4Addr::LOCALHOST);
        let url = format!("http://{at}");
        let osn = client(true, true);
        let outbox = Outbox::new(&dir("unreachable"));
        let heard = HeardOutbox::new(&dir("unreachable-heard"));
        let started = Instant::now();
        let mut passes = 0;
        for pass in 0..10 {
            lock(&osn).configure(ctx(true, true));
            records_pass(&osn, &outbox, &heard, &mut passes, 1000 + pass);
            score_pass(&osn, &Http::new(), &url, || 1000 + pass);
            log_changes(&osn);
        }
        assert!(started.elapsed() < Duration::from_secs(5), "no stall");
        let mut o = lock(&osn);
        assert_eq!(
            o.status_line(),
            "Could not reach the server. Calls made now make no record; trying again in 2 minutes"
        );
        // The worker wrote the one log line for this change itself; none is owed again.
        assert_eq!(o.take_log_line(), None);
        assert!(outbox.contents().is_empty());
    }

    /// A server that accepts and never answers: the request ends at the whole-request limit, and
    /// while it hangs the client's lock is free, so the engine's hooks never wait on it.
    #[test]
    fn a_hanging_server_holds_nothing_and_ends_at_the_timeout() {
        let listener = TcpListener::bind((HERE, 0)).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let _hold = std::thread::spawn(move || {
            let held: Vec<_> = listener.incoming().take(1).collect();
            std::thread::sleep(Duration::from_secs(60));
            drop(held);
        });
        let osn = Arc::new(client(false, true));
        let worker = {
            let osn = osn.clone();
            std::thread::spawn(move || {
                let started = Instant::now();
                score_pass(&osn, &Http::new(), &url, || 1000);
                started.elapsed()
            })
        };
        std::thread::sleep(Duration::from_millis(500));
        let hook = Instant::now();
        lock(&osn).on_decoded(1001, "CQ JA1XYZ PM95", -12, "20m", "FT8");
        assert!(
            hook.elapsed() < Duration::from_millis(100),
            "the hook did not wait"
        );
        assert_eq!(
            lock(&osn).score_request(1001),
            None,
            "one in flight at most"
        );
        let took = worker.join().unwrap();
        assert!(
            took >= Duration::from_secs(REQUEST_TIMEOUT_S - 1)
                && took < Duration::from_secs(REQUEST_TIMEOUT_S + 5),
            "{took:?}"
        );
        assert!(lock(&osn)
            .status_line()
            .starts_with("Could not reach the server"));
    }

    /// A server that answers at once and then sends its reply one byte every 12 s: each byte
    /// comes well inside the limit, so only a limit on the whole request ends it. It ends at the
    /// limit, not at the server's pace and not a read's own wait after it, and while it trickles
    /// the client's lock is free.
    #[test]
    fn a_reply_sent_a_byte_at_a_time_ends_at_the_whole_request_limit() {
        let listener = TcpListener::bind((HERE, 0)).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let _trickle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap() > 2 {
                line.clear();
            }
            let _ = write!(
                stream,
                "HTTP/1.1 200 X\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n"
            );
            for _ in 0..6 {
                if stream.write_all(b" ").and_then(|_| stream.flush()).is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_secs(12));
            }
        });
        let osn = Arc::new(client(false, true));
        let worker = {
            let osn = osn.clone();
            std::thread::spawn(move || {
                let started = Instant::now();
                score_pass(&osn, &Http::new(), &url, || 1000);
                started.elapsed()
            })
        };
        std::thread::sleep(Duration::from_secs(5));
        let hook = Instant::now();
        lock(&osn).on_decoded(1001, "CQ JA1XYZ PM95", -12, "20m", "FT8");
        assert!(
            hook.elapsed() < Duration::from_millis(100),
            "the hook did not wait"
        );
        let took = worker.join().unwrap();
        assert!(
            took >= Duration::from_secs(REQUEST_TIMEOUT_S - 1)
                && took < Duration::from_secs(REQUEST_TIMEOUT_S + 2),
            "{took:?}"
        );
        assert!(lock(&osn)
            .status_line()
            .starts_with("Could not reach the server"));
    }

    /// With both switches off the client is never even built: no socket, no DNS lookup.
    #[test]
    fn off_builds_no_client() {
        let (url, seen) = server(vec![(200, SCORES)]);
        let osn = client(false, false);
        let outbox = Outbox::new(&dir("off"));
        outbox.append(&["{}".to_string()]).unwrap();
        let heard = HeardOutbox::new(&dir("off-heard"));
        let http = Http::new();
        let mut pass = 0;
        for _ in 0..10 {
            lock(&osn).configure(ctx(false, false));
            records_pass(&osn, &outbox, &heard, &mut pass, 1000);
            score_pass(&osn, &http, &url, || 1000);
            upload_pass(&osn, &outbox, &http, &url, || 1000);
        }
        assert!(http.client.get().is_none(), "no client was made");
        assert!(seen.lock().unwrap().is_empty());
        // CONTROL: on, the same passes ask.
        lock(&osn).configure(ctx(false, true));
        lock(&osn).on_decoded(1000, "CQ K1ABC FN42", -10, "20m", "FT8");
        score_pass(&osn, &http, &url, || 1000);
        assert!(http.client.get().is_some());
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    /// A stand-in that answers one score request with `reply`, settled into `osn` at `now`.
    fn scored(osn: &Mutex<Osn>, reply: &'static str, now: u64) {
        let (url, _) = server(vec![(200, reply)]);
        score_pass(osn, &Http::new(), &url, || now);
    }

    const MIXED: &str = r#"{"v":1,"asOf":1,"ttl":120,"me":null,"scores":[{"call":"K1ABC","p":0.62,"show":true},{"call":"JA1XYZ","p":0.4,"show":false},{"call":"DL1AAA","p":null,"show":false}],"attribution":"Data from PSK Reporter"}"#;

    /// The chips' read: only the scores the server said to show, each with the seconds it is good
    /// for, and the credit line; a hidden score and no score are both simply absent.
    #[test]
    fn the_chips_read_only_shown_scores_with_their_time_left() {
        let osn = client(true, true);
        lock(&osn).on_decoded(1000, "CQ JA1XYZ PM95", -12, "20m", "FT8");
        lock(&osn).on_decoded(1000, "CQ DL1AAA JO62", -12, "20m", "FT8");
        scored(&osn, MIXED, 1000);
        let read = scores_at(&osn, 1030);
        assert_eq!(
            read.scores,
            [OsnChip {
                call: "K1ABC".into(),
                band: "20m".into(),
                mode: "FT8".into(),
                p: 0.62,
                left_s: 90
            }]
        );
        assert_eq!(read.attribution, "Data from PSK Reporter");
        // The wire form the UI reads.
        assert_eq!(
            serde_json::to_value(&read).unwrap(),
            serde_json::json!({"scores":[{"call":"K1ABC","band":"20m","mode":"FT8","p":0.62f32,"leftS":90}],"attribution":"Data from PSK Reporter"})
        );
        assert!(scores_at(&osn, 1120).scores.is_empty(), "gone at its ttl");
        // CONTROL: the same reply with "Show scores" off reaches no screen at all.
        let off = client(true, false);
        scored(&off, MIXED, 1000);
        assert_eq!(
            lock(&off)
                .held_score("K1ABC", "20m", "FT8", 1000)
                .map(|s| s.shown),
            Some(false),
            "held for the record"
        );
        let read = scores_at(&off, 1000);
        assert!(read.scores.is_empty() && read.attribution.is_empty());
    }

    /// The Settings section's outbox is the file, byte for byte, and Delete unsent records removes it.
    #[test]
    fn the_settings_view_shows_the_outbox_file_as_it_is() {
        let d = dir("view");
        let outbox = Outbox::new(&d);
        let lines = [
            r#"{"v":1,"kind":"call","dx":"K1ABC","t":1}"#.to_string(),
            r#"{"v":1,"kind":"qsy","dx":"JA1XYZ","t":2}"#.to_string(),
        ];
        outbox.append(&lines).unwrap();
        let osn = client(true, false);
        let view = view_of(&osn, &outbox, &HeardOutbox::new(&d));
        let file = std::fs::read(d.join(tempo_app::osn_outbox::FILE_NAME)).unwrap();
        assert_eq!(view.outbox.as_bytes(), &file[..]);
        assert!(view.outbox.contains("JA1XYZ"));
        assert_eq!(view.counted_sent, 0);
        outbox.clear().unwrap();
        let view = view_of(&osn, &outbox, &HeardOutbox::new(&d));
        assert_eq!(view.outbox, "");
        assert!(!d.join(tempo_app::osn_outbox::FILE_NAME).exists());
    }

    /// The Settings section counts what the radio decodes, sent and waiting, as periods and
    /// messages; deleting the unsent decodes empties their file and leaves the outcome records.
    #[test]
    fn the_settings_view_counts_the_decodes_and_deletes_them_alone() {
        let d = dir("view-heard");
        let outbox = Outbox::new(&d);
        outbox
            .append(&[r#"{"v":1,"kind":"call","dx":"K1ABC","t":1}"#.to_string()])
            .unwrap();
        let t = 1_800_000_000;
        let osn = heard_client(t);
        let heard = HeardOutbox::new(&d);
        heard_tick_pass(&osn, &heard, t + 60);
        let view = view_of(&osn, &outbox, &heard);
        let one = HeardCount {
            periods: 1,
            messages: 1,
        };
        assert_eq!(
            (view.heard_waiting, view.heard_sent),
            (one, HeardCount::default())
        );
        let json = serde_json::to_value(&view).unwrap();
        assert_eq!(
            json["heardWaiting"],
            serde_json::json!({"periods": 1, "messages": 1})
        );
        heard_delete_unsent(&osn, &heard).unwrap();
        let view = view_of(&osn, &outbox, &heard);
        assert_eq!(view.heard_waiting, HeardCount::default());
        assert!(view.outbox.contains("K1ABC"), "the outcome records stay");
    }

    /// ⛔ NOTHING LEAVES BEFORE A CONSENT SCREEN WAS ANSWERED. A station whose file has both switches
    /// on (an import, a profile, a file written by hand) but that never turned the network on from a
    /// screen that shows what is sent makes no score request and posts no station description, from
    /// the engine's own context to the wire; with both switches off it makes none either. CONTROL:
    /// the same station, consent given, is asked about and described.
    #[test]
    fn no_request_leaves_before_the_consent_screen_or_with_both_off_and_an_earlier_yes_counts() {
        let settings = |take_part: bool, show_scores: bool, consented: bool| {
            let mut s = tempo_app::settings::Settings {
                mycall: "Q0TEST".into(),
                mygrid: "EN52".into(),
                band: "20m".into(),
                station_power_w: Some(100.0),
                ..Default::default()
            };
            s.osn = tempo_app::settings::OsnSettings {
                take_part,
                show_scores,
                consented,
                ..Default::default()
            };
            s
        };
        let requests = |s: tempo_app::settings::Settings| {
            let eng = Engine::with_settings(s);
            let (url, seen) = server(vec![(200, SCORES), (204, "")]);
            let osn = Mutex::new(Osn::new("9.9.9"));
            lock(&osn).configure(context(&eng));
            lock(&osn).on_decoded(1000, "CQ K1ABC FN42", -10, "20m", "FT8");
            score_pass(&osn, &Http::new(), &url, || 1000);
            station_pass(&osn, &Http::new(), &url, || 1000);
            let lines: Vec<String> = seen
                .lock()
                .unwrap()
                .iter()
                .map(|r| r.line.clone())
                .collect();
            lines
        };
        assert_eq!(
            requests(settings(true, true, false)),
            Vec::<String>::new(),
            "no consent"
        );
        assert_eq!(
            requests(settings(false, false, true)),
            Vec::<String>::new(),
            "both off"
        );
        assert_eq!(
            requests(settings(true, true, true)),
            ["POST /v0/score HTTP/1.1", "POST /v0/station HTTP/1.1"],
            "CONTROL: consent given"
        );
        // An earlier yes counts (an operator ruling): a settings file from before the consent
        // screen, its switches on, loads consented and keeps sending with no new step; the same
        // file with both off loads with nothing to send.
        let dir =
            std::env::temp_dir().join(format!("tempo_osn_earlier_yes_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let from_before = |on: bool| {
            let mut v = serde_json::to_value(settings(on, on, false)).unwrap();
            assert!(v["osn"]
                .as_object_mut()
                .unwrap()
                .remove("consented")
                .is_some());
            std::fs::write(&path, v.to_string()).unwrap();
            tempo_app::settings::Settings::load(&path)
        };
        assert_eq!(
            requests(from_before(true)),
            ["POST /v0/score HTTP/1.1", "POST /v0/station HTTP/1.1"],
            "a station whose switches were on before this version"
        );
        assert_eq!(
            requests(from_before(false)),
            Vec::<String>::new(),
            "the same file with both off"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The Settings section's preview is the body the worker posts, byte for byte: both are built
    /// from the same Settings by the same function, and the stand-in sees exactly that.
    #[test]
    fn the_station_preview_is_what_is_posted_byte_for_byte() {
        let mut s = tempo_app::settings::Settings {
            mycall: "Q0TEST".into(),
            mygrid: "EN52wa".into(),
            station_power_w: Some(100.0),
            ant_tx_gain_dbi: 6.5,
            rotator_model: 202,
            ..Default::default()
        };
        s.ensure_station_profiles();
        s.station_profiles[0].antenna = "Hex beam at 12 m".into();
        let preview = tempo_app::osn::station_preview(&s, "nexus/9.9.9").expect("a preview");
        assert_eq!(
            preview,
            r#"{"v":1,"call":"Q0TEST","powerW":100.0,"antenna":{"kind":"yagi","note":"Hex beam at 12 m","heightM":null,"direction":"rotatable","gainDbi":6.5,"mount":null,"radials":null},"grid":"EN52","app":"nexus/9.9.9"}"#
        );
        let (url, seen) = server(vec![(204, "")]);
        let osn = Mutex::new(Osn::new("9.9.9"));
        lock(&osn).configure(Context {
            switches: Switches {
                take_part: true,
                show_scores: false,
                heard: false,
            },
            call: s.mycall.clone(),
            grid: s.mygrid.clone(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            selected: None,
            station: StationFacts::from_settings(&s),
            read_at_half: 0,
        });
        station_pass(&osn, &Http::new(), &url, || 1000);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/station HTTP/1.1");
        assert_eq!(seen[0].body, preview);
        // Taken: not posted again.
        station_pass(&osn, &Http::new(), &url, || 5000);
        assert_eq!(seen.len(), 1);
    }

    /// A 429's `Retry-After` reaches the client in both of its forms, seconds and an HTTP date;
    /// any other reply carries none.
    #[test]
    fn a_429s_retry_after_is_read_in_both_forms() {
        let date = httpdate(now() + 600);
        let (url, _) = server_with(vec![
            (429, "", "retry-after: 1800\r\n".into()),
            (429, "", format!("retry-after: {date}\r\n")),
            (429, "", String::new()),
            (503, "", "retry-after: 1800\r\n".into()),
        ]);
        let http = Http::new();
        let post = || posted(&http, &format!("{url}/v0/score")).unwrap();
        let first = post();
        assert_eq!((first.status, first.retry_after), (429, Some(1800)));
        let dated = post().retry_after.expect("the date form is read");
        assert!((590..=600).contains(&dated), "{dated}");
        assert_eq!(post().retry_after, None, "none given");
        assert_eq!(post().retry_after, None, "only a 429's");
        // The forms, and what is not one.
        assert_eq!(retry_after_s("120", 1000), Some(120));
        assert_eq!(retry_after_s(" 0 ", 1000), Some(0));
        assert_eq!(
            retry_after_s("Thu, 01 Jan 1970 00:20:00 GMT", 1000),
            Some(200)
        );
        assert_eq!(
            retry_after_s("Thu, 01 Jan 1970 00:10:00 GMT", 1000),
            Some(0),
            "a date gone by: no wait"
        );
        for bad in ["", "-5", "soon", "1.5"] {
            assert_eq!(retry_after_s(bad, 1000), None, "{bad:?}");
        }
    }

    /// `t` as an HTTP date (IMF-fixdate).
    fn httpdate(t: u64) -> String {
        let days = (t / 86_400) as i64;
        // The civil date of a day count since 1970.
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let y = yoe + era * 400 + i64::from(m <= 2);
        let wd = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][(days % 7) as usize];
        let mon = [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
        ][(m - 1) as usize];
        let s = t % 86_400;
        format!(
            "{wd}, {d:02} {mon} {y} {:02}:{:02}:{:02} GMT",
            s / 3600,
            s % 3600 / 60,
            s % 60
        )
    }

    /// A redirect is never followed: not to another server, not to plain http. The reply is the
    /// redirect itself, which the client treats as a refusal.
    #[test]
    fn a_redirect_is_never_followed() {
        let (elsewhere, seen_there) = server(vec![(200, SCORES)]);
        let (url, seen) = server_with(vec![(
            307,
            "",
            format!("location: {elsewhere}/v0/score\r\n"),
        )]);
        let reply = posted(&Http::new(), &format!("{url}/v0/score")).unwrap();
        assert_eq!(reply.status, 307);
        assert_eq!(seen.lock().unwrap().len(), 1);
        std::thread::sleep(Duration::from_millis(200));
        assert!(
            seen_there.lock().unwrap().is_empty(),
            "the other server was never asked"
        );
    }

    /// The user agent and every record's `app` name the version tauri.conf.json gives the app,
    /// which a beta's tag stamps (`1.26.0-beta.6`); this crate's own version never carries the
    /// suffix. Source-scanned for the reader, then checked against tauri.conf.json.
    #[test]
    fn the_app_version_is_tauri_confs() {
        let src = include_str!("osn.rs");
        let code = src.split("#[cfg(test)]").next().unwrap();
        assert!(
            !code.contains(concat!("env!(\"CARGO_PKG", "_VERSION\")")),
            "the crate's version never names the app here"
        );
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
        let conf_version = conf["version"].as_str().expect("a version");
        assert_eq!(app_version(), conf_version);
        assert_eq!(user_agent(), tempo_app::osn_outcome::app_name(conf_version));
    }

    /// The client sending what the radio decodes, with one period of it decoded through.
    fn heard_client(t: u64) -> Mutex<Osn> {
        let mut o = Osn::new("9.9.9");
        o.configure(Context {
            switches: Switches {
                take_part: true,
                show_scores: false,
                heard: true,
            },
            ..ctx(true, false)
        });
        let d = tempo_core::modes::Decode {
            message: "CQ K1ABC FN42".into(),
            sync: 1.0,
            snr: -10,
            dt: 0.2,
            freq: 1234.0,
            nap: 0,
            qual: 1.0,
            rv: None,
            raw: None,
            unchecked: false,
            mode: None,
        };
        o.on_heard(2 * t, "20m", 14_074_000, "FT8", &[d]);
        o.on_heard_done(2 * t, "20m", 14_074_000, "FT8");
        Mutex::new(o)
    }

    /// Through the real HTTP client: the batch the records thread wrote goes to /v0/heard as the
    /// file holds it, with the user agent and nothing else identifying, and a 200 removes it.
    #[test]
    fn heard_batches_go_byte_for_byte_and_a_200_removes_them() {
        let t = 1_800_000_000;
        let osn = heard_client(t);
        let outbox = HeardOutbox::new(&dir("heard"));
        heard_tick_pass(&osn, &outbox, t + 60);
        let file = outbox.contents();
        assert!(file.contains(r#""src":"Nexus 9.9.9""#), "{file}");
        let (url, seen) = server(vec![(200, r#"{"accepted":1,"refused":[]}"#)]);
        heard_upload_pass(&osn, &outbox, &Http::new(), &url, || t + 60);
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].line, "POST /v0/heard HTTP/1.1");
        assert_eq!(
            seen[0].body,
            tempo_app::osn_heard::body(&[file.trim_end().to_string()])
        );
        assert!(seen[0]
            .headers
            .iter()
            .any(|(k, v)| k == "user-agent" && *v == user_agent()));
        assert!(outbox.is_empty());
    }

    /// A server that accepts and never answers: the heard post ends at the whole-request limit,
    /// keeps its batch, and while it hangs the client's lock is free, so the decode fold's hook
    /// never waits on it.
    #[test]
    fn a_hanging_server_holds_no_heard_hook_and_keeps_the_batch() {
        let listener = TcpListener::bind((HERE, 0)).unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let _hold = std::thread::spawn(move || {
            let held: Vec<_> = listener.incoming().take(1).collect();
            std::thread::sleep(Duration::from_secs(60));
            drop(held);
        });
        let t = 1_800_000_000;
        let osn = Arc::new(heard_client(t));
        let outbox = Arc::new(HeardOutbox::new(&dir("heard-hang")));
        heard_tick_pass(&osn, &outbox, t + 60);
        let worker = {
            let (osn, outbox) = (osn.clone(), outbox.clone());
            std::thread::spawn(move || {
                let started = Instant::now();
                heard_upload_pass(&osn, &outbox, &Http::new(), &url, || t + 60);
                started.elapsed()
            })
        };
        std::thread::sleep(Duration::from_millis(500));
        let hook = Instant::now();
        lock(&osn).on_heard_done(2 * (t + 15), "20m", 14_074_000, "FT8");
        assert!(
            hook.elapsed() < Duration::from_millis(100),
            "the hook did not wait"
        );
        let took = worker.join().unwrap();
        assert!(
            took >= Duration::from_secs(REQUEST_TIMEOUT_S - 1)
                && took < Duration::from_secs(REQUEST_TIMEOUT_S + 5),
            "{took:?}"
        );
        assert_eq!(outbox.contents().lines().count(), 1, "kept for later");
    }
}
