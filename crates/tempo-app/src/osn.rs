//! The Open Spotting Network trial, client side: every DECISION, none of the I/O.
//!
//! Two settings, both off by default ([`crate::settings::OsnSettings`]): taking part in the trial,
//! and showing scores. While either is on, Nexus asks the trial server about once a minute for a
//! score for each station it is decoding; while taking part it also writes a record of how each
//! FT8/FT4 call ended ([`crate::osn_outcome`]) and sends those records. This module owns what is
//! asked, what a reply means, which records are kept, and what the operator is told. The HTTP is
//! the shell's (a [`Poster`]) and the outbox file is [`crate::osn_outbox`]'s, the same split as
//! [`crate::scp`]: the rules are unit-tested with a fake poster, and no test reaches the server.
//!
//! The rules this holds, each tested below:
//!
//! - **Off means silent.** With both switches off ([`Switches`]) no request is ever built
//!   ([`Osn::score_request`], [`Osn::begin_upload`]), so the shell opens no socket and makes no
//!   DNS lookup, at start-up or ever. Both are paused while any contest runs, assisted or
//!   unassisted, Field Day included, and off until Nexus has a valid callsign and a locator of
//!   four characters or more ([`crate::settings::Settings::osn_switches`]).
//! - ⛔ **Every request asks the present settings first** ([`ask`], the one way a request starts,
//!   the band figures' included): off, paused, or not readable at this moment, and nothing starts.
//!   One already on its way when the network is turned off cannot be called back; it is not made
//!   again, and its reply is dropped (but for a 429's wait).
//! - **Nothing is sent under a callsign the network does not take** ([`is_amateur_call`], its
//!   decision 121: some part between slashes shaped as an amateur callsign can be): no score
//!   request, no record, no station details, no retry, and the status line says why once
//!   ([`Osn::stopped_for`]). A reply refusing the callsign ([`refuses_own_call`]) stops everything
//!   the same way until the callsign changes, rather than backing off and asking again forever.
//! - **Only the four-character locator leaves the machine** ([`my_identity`]), whatever finer
//!   one the operator has set; no identifier beyond the callsign is ever sent.
//! - **One request a minute, backing off on failure**: 1, 2, 4, 8, then 10 minutes, back to one
//!   on the next success ([`Backoff`]). At most one score request is in flight, and nothing
//!   waits for it: the lock this state lives behind is never held across a request. A 429's
//!   `Retry-After` holds that kind of request (scores, records or station details: the server
//!   counts each apart) until it passes, at most [`MAX_RETRY_AFTER_S`], and switching the trial
//!   off and on (a contest's start and end does that) does not shorten it.
//! - **A call to a station with no score yet asks at once**, not at the next minute
//!   ([`Osn::configure`], [`Osn::score_request`]): a call with no score request made in the
//!   [`FRESH_REPLY_S`] seconds before it makes no record, and the server pairs a record only with
//!   a request that named the station. So when the operator selects a station to call (the DX
//!   call, read with the rest of the [`Context`]), before its first over, one request goes. Only
//!   for a station decoded on this band and mode in the last [`RECENT_S`] seconds that the last
//!   request did not name, once per station, at least [`EARLY_GAP_S`] after the request before it
//!   (a call started sooner asks at that mark, for the station selected then, if any), and never
//!   while a failure's wait or a 429's `Retry-After` runs. It only reads the selection; TX is
//!   untouched.
//! - **`keep` follows taking part**, for as long as the operator takes part. There is no cap on
//!   records or on `keep` (the owner's ruling): the count of every record the server accepted is
//!   kept for display only ([`crate::osn_outbox::Outbox::counted_sent`]) and never stops anything.
//! - **Scores are held by base callsign, band and mode for the reply's `ttl`** (at most [`MAX_TTL_S`]),
//!   then forgotten (at once when the mode leaves FT8 and FT4), and only for the stations the
//!   request asked about. A score
//!   the server says not to show is held, so a record can carry it, and never reaches the display
//!   layer ([`Osn::shown_scores`]); a station with no score and one whose score is hidden look the
//!   same there.
//! - **A call record is kept only with a fresh reply behind it**: a successful request made in
//!   the [`FRESH_REPLY_S`] seconds before the record's `t` ([`Osn::tick`]), as the public guide
//!   counts it (the time the request was made, not the time its reply arrived), on the record's
//!   band and mode, that named the station called (by base call). The server pairs a record only
//!   with such a request; without one it has no copy to check it against, so sending it would give
//!   away the operator's activity for nothing. This is also what makes working offline clean: no
//!   network, no records.
//! - **Losing the network is quiet**: no dialog, no toast. One status line says what happened
//!   last ([`Osn::status_line`]), and one log line is written per change of state, not per
//!   attempt ([`Osn::take_log_line`]).
//! - **Station details are never asked for.** The trial takes a station's own description (power
//!   and antenna, `POST /v0/station`); Nexus sends it from what the operator has already told
//!   Nexus ([`StationFacts`]): Settings ▸ Station power, the active station profile's antenna
//!   (the `MY_ANTENNA` text, and the antenna type chosen in the profile, else the kind read from
//!   the text's words by [`antenna_kind`]), the antenna gain
//!   the propagation engine uses, and whether the radio has a rotator. Whatever Nexus does not
//!   hold is left out, never guessed. They go only while taking part, once for each different
//!   description, no more often than every [`UPLOAD_EVERY_S`], and a post that failed is not
//!   tried again on a timer, only once the details change
//!   ([`Osn::station_request`]); [`station_preview`] is the same bytes for the Settings section.
//! - **Every request names Nexus**: `app` (`nexus/<version>`, the user agent's text) is in every
//!   record, score request and station description.
//!
//! Lock order: the engine's hooks reach [`Osn`] with the engine locked (engine, then this). The
//! shell's worker therefore never locks the engine while holding this lock.
//!
//! # Keeping up with the Open Spotting Network
//!
//! The client contract (the three requests, their fields and limits, the reference client's
//! pacing) is pinned twice. The shared rules crate is pinned by commit in `tempo-app`'s
//! `Cargo.toml`. Everything else is pinned by `tests/fixtures/osn/contract.json`, written from the
//! OSN repository at the commit it records (`osnCommit`), and held by the tests in
//! `osn/contract.rs`: every body Nexus sends must pass the server's checks as that file states
//! them, and Nexus's limits and pacing must equal the reference client's.
//!
//! To move to a newer OSN commit: run `scripts/osn-parity` (it clones the repository and reports
//! what changed in the server's routes and checks, the reference client's request builders, the
//! consent text and the crate since the recorded commits; exit 1 is drift). For each change,
//! update `contract.json` by hand from the new code (and Nexus where it must follow), set its
//! `osnCommit`, and run `cargo test -p tempo-app osn`. If `crates/osn-outcome` changed, also move
//! the `rev` in `Cargo.toml` (and `cargo update -p osn-outcome` in both lock files) and run the
//! licence checklist again. `scripts/osn-parity` then exits 0.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::osn_outcome::{base_call, is_reportable_call, reported_mode, Outcomes, Record, Score};

/// The trial server. Not a setting: tests point the client elsewhere with [`SERVER_ENV`].
pub const DEFAULT_SERVER: &str = "https://api.openspotting.org";
/// The environment variable that overrides [`DEFAULT_SERVER`], for tests only: an https server, or
/// a plain http one on this machine ([`server_url`]).
pub const SERVER_ENV: &str = "NEXUS_OSN_SERVER";
/// The longest any one request may take, from connecting to the last byte of the reply.
pub const REQUEST_TIMEOUT_S: u64 = 20;
/// A score request is made no more often than this after a success.
pub const SCORE_EVERY_S: u64 = 60;
/// The shortest gap between a score request and an early one made because a call started.
pub const EARLY_GAP_S: u64 = 20;
/// The longest wait between score requests after failures.
pub const LONGEST_WAIT_S: u64 = 600;
/// Outcome records are sent no more often than this.
pub const UPLOAD_EVERY_S: u64 = 300;
/// A station decoded within this long, on the current band and mode, is asked about, with the dB
/// of that decode.
pub const RECENT_S: u64 = 300;
/// The dB a score request may carry for a station; outside it the station goes as a bare callsign.
pub const TARGET_DB: std::ops::RangeInclusive<i32> = -40..=60;
/// The most stations one score request names.
pub const MAX_TARGETS: usize = 100;
/// A call record is kept only if a score reply arrived this long or less before its `t`.
pub const FRESH_REPLY_S: u64 = 180;
/// The longest a reply's scores are held, whatever `ttl` it names (the server names 120 s).
pub const MAX_TTL_S: u64 = 3600;
/// The longest a 429's `Retry-After` holds a kind of request back. The server's limits count by
/// the clock hour, so it never names more; a longer one is read as this.
pub const MAX_RETRY_AFTER_S: u64 = 3600;
/// How far back reply times are remembered: a call record can settle as late as the library
/// keeps an attempt open, and its fresh reply can be that much older again.
const REPLY_MEMORY_S: u64 = ::osn_outcome::RECOUNT_S + FRESH_REPLY_S;

/// The shared state, as the engine's hooks and the shell's worker reach it.
pub type OsnShared = Arc<Mutex<Osn>>;

/// The server to use: [`SERVER_ENV`] when it is set to an `https://` address, or to a plain
/// `http://` one on this machine (`127.0.0.1`, `localhost`, `[::1]`: a test's stand-in), else
/// [`DEFAULT_SERVER`]. The callsign and locator never go elsewhere unencrypted. Never a trailing `/`.
pub fn server_url() -> String {
    server_from(std::env::var(SERVER_ENV).ok())
}

fn server_from(var: Option<String>) -> String {
    var.map(|s| s.trim().to_string())
        .filter(|s| s.starts_with("https://") || is_local_http(s))
        .unwrap_or_else(|| DEFAULT_SERVER.to_string())
        .trim_end_matches('/')
        .to_string()
}

/// `url` is plain http to this machine: its host is exactly `127.0.0.1`, `localhost` or `[::1]`,
/// with at most a port, and no user part.
fn is_local_http(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://") else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or_default();
    let (host, port) = match authority.strip_prefix("[::1]") {
        Some(port) => ("[::1]", port),
        None => authority.split_at(authority.find(':').unwrap_or(authority.len())),
    };
    ["127.0.0.1", "localhost", "[::1]"].contains(&host)
        && (port.is_empty()
            || port
                .strip_prefix(':')
                .is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())))
}

/// The operator's callsign and four-character locator as the trial is told them, or `None` when
/// either is missing or malformed. Only these four characters of the locator ever leave the
/// machine, whatever finer one is set.
pub fn my_identity(call: &str, grid: &str) -> Option<(String, String)> {
    let call = call.trim().to_ascii_uppercase();
    let grid = grid.trim();
    let grid4: String = grid
        .chars()
        .take(4)
        .collect::<String>()
        .to_ascii_uppercase();
    let grid_ok =
        grid.chars().count() >= 4 && grid4.is_ascii() && tempo_core::message::is_valid_grid(&grid4);
    (tempo_core::message::is_callsign(&call) && grid_ok).then_some((call, grid4))
}

// ---- station details ----

/// The antenna kinds the trial server takes, spelled as it spells them.
pub const ANTENNA_KINDS: [&str; 7] = [
    "dipole", "vertical", "yagi", "loop", "endfed", "magloop", "other",
];
/// The longest antenna note the server takes, counted as it counts: UTF-16 code units.
pub const NOTE_MAX: usize = 80;
/// The station power the server takes, in watts. A figure outside it is left out, not bent.
const POWER_W: std::ops::RangeInclusive<f64> = 0.01..=2000.0;
/// The antenna gain the server takes, in dBi.
const GAIN_DBI: std::ops::RangeInclusive<f64> = -30.0..=40.0;

/// What Nexus already holds about the station, from which the trial's station details are made.
/// Nothing here is asked for by the trial: each is a value the operator set for Nexus's own use.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct StationFacts {
    /// Settings ▸ Station power, in watts (the active station profile's).
    pub power_w: Option<f64>,
    /// The active station profile's antenna, as typed (it is logged as `MY_ANTENNA`). Empty
    /// without profiles or without an antenna in the active one.
    pub antenna: String,
    /// The antenna type chosen in the active station profile, when one of [`ANTENNA_KINDS`] is;
    /// `None` reads the kind from [`Self::antenna`]'s words.
    pub antenna_kind: Option<&'static str>,
    /// The TX antenna gain the propagation engine uses, in dBi. 0 is its untouched default, so it
    /// says nothing about the antenna and is not sent.
    pub gain_dbi: f64,
    /// The radio in use has a rotator.
    pub rotator: bool,
}

impl StationFacts {
    /// The facts as `s` holds them now.
    pub fn from_settings(s: &crate::settings::Settings) -> Self {
        let profile = s.active_station_profile();
        StationFacts {
            power_w: s.station_power_w,
            antenna: profile.map(|p| p.antenna.clone()).unwrap_or_default(),
            antenna_kind: profile
                .and_then(|p| ANTENNA_KINDS.iter().copied().find(|k| *k == p.antenna_kind)),
            gain_dbi: s.ant_tx_gain_dbi,
            rotator: s.rotator_model > 0 || !s.rotator_host.trim().is_empty(),
        }
    }
}

/// The station details `s` would be sent as by the Nexus whose `app` is `app`, byte for byte: what
/// the Settings section shows and, while taking part, what is posted. `None` without a callsign
/// and locator the trial takes.
pub fn station_preview(s: &crate::settings::Settings, app: &str) -> Option<String> {
    station_body(&s.mycall, &s.mygrid, app, &StationFacts::from_settings(s))
}

/// The body of `POST /v0/station` for `call` at `grid`, from `facts`, in the reference client's
/// shape: every field present, `null` where Nexus holds nothing, and `app` as the public guide asks
/// of every station description. Only the four-character locator.
pub fn station_body(call: &str, grid: &str, app: &str, facts: &StationFacts) -> Option<String> {
    let (call, grid) = my_identity(call, grid)?;
    let text = facts.antenna.trim();
    // The type the operator chose in the station profile, else the one its words name. A chosen
    // type is sent with no description too: the note may be empty.
    let antenna = (!text.is_empty() || facts.antenna_kind.is_some()).then(|| {
        let kind = facts.antenna_kind.unwrap_or_else(|| antenna_kind(text));
        AntennaBody {
            kind,
            note: antenna_note(text),
            height_m: None,
            // A vertical radiates all round. A beam, or an antenna Nexus cannot name, turns when the
            // radio has a rotator. Otherwise Nexus does not know which way it points.
            direction: match kind {
                "vertical" => Some("omni"),
                "yagi" | "other" if facts.rotator => Some("rotatable"),
                _ => None,
            },
            gain_dbi: Some(facts.gain_dbi)
                .filter(|g| *g != 0.0 && g.is_finite() && GAIN_DBI.contains(g)),
            mount: None,
            radials: None,
        }
    });
    let body = StationBody {
        v: 1,
        call: &call,
        power_w: facts
            .power_w
            .filter(|w| w.is_finite() && POWER_W.contains(w)),
        antenna,
        grid: &grid,
        app,
    };
    Some(serde_json::to_string(&body).expect("station details are plain data"))
}

/// `POST /v0/station`, field for field as the reference client sends it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StationBody<'a> {
    v: u8,
    call: &'a str,
    power_w: Option<f64>,
    antenna: Option<AntennaBody>,
    grid: &'a str,
    app: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AntennaBody {
    kind: &'static str,
    note: String,
    height_m: Option<f64>,
    direction: Option<&'static str>,
    gain_dbi: Option<f64>,
    mount: Option<&'static str>,
    radials: Option<u32>,
}

/// The words that name each kind, as whole words (or a plural): the operator's own description
/// is read, never completed. A magnetic loop is also a loop by its words, and is a magloop.
const KIND_WORDS: [(&str, &[&str]); 6] = [
    (
        "dipole",
        &[
            "dipole",
            "inverted v",
            "inverted vee",
            "inv v",
            "g5rv",
            "zs6bkw",
            "windom",
            "ocf",
            "ocfd",
            "doublet",
        ],
    ),
    ("vertical", &["vertical", "ground plane", "groundplane"]),
    (
        "yagi",
        &["yagi", "beam", "hexbeam", "moxon", "lpda", "log periodic"],
    ),
    ("magloop", &["mag loop", "magloop", "magnetic loop"]),
    ("loop", &["loop", "skyloop"]),
    ("endfed", &["end fed", "endfed", "efhw", "efrw"]),
];

/// Which of [`ANTENNA_KINDS`] an antenna description names: the one kind its words name, and
/// `"other"` when they name none or more than one. The description travels in the note either
/// way, so nothing the operator wrote is lost by "other".
pub fn antenna_kind(text: &str) -> &'static str {
    let words: String = text
        .chars()
        .flat_map(char::to_lowercase)
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    let words = format!(
        " {} ",
        words.split_whitespace().collect::<Vec<_>>().join(" ")
    );
    let says =
        |name: &str| words.contains(&format!(" {name} ")) || words.contains(&format!(" {name}s "));
    let mut named: Vec<&'static str> = KIND_WORDS
        .iter()
        .filter(|(_, names)| names.iter().any(|n| says(n)))
        .map(|(kind, _)| *kind)
        .collect();
    if named.contains(&"magloop") {
        named.retain(|k| *k != "loop");
    }
    match named.as_slice() {
        [one] => one,
        _ => "other",
    }
}

/// The description as a note the server takes: one line, only characters it accepts (letters,
/// marks, numbers, punctuation, symbols, spaces), at most [`NOTE_MAX`] UTF-16 units. Nexus checks
/// with what it can tell for certain: ASCII text, letters and numbers in any script, and the
/// degree sign. Anything else (an invisible format character, a symbol Nexus cannot place) is
/// dropped rather than risk the server refusing the whole description.
fn antenna_note(text: &str) -> String {
    let mut note = String::new();
    let mut units = 0;
    for c in text.trim().chars() {
        let c = if c.is_whitespace() { ' ' } else { c };
        if !(c == ' ' || c == '°' || c.is_ascii_graphic() || c.is_alphanumeric()) {
            continue;
        }
        if units + c.len_utf16() > NOTE_MAX {
            break;
        }
        units += c.len_utf16();
        note.push(c);
    }
    note.trim_end().to_string()
}

/// Whether `call`, the operator's own callsign as Nexus sends it, has the shape the network takes
/// for one (its decision 121, mirrored from its intake check): 3 to 11 of `A-Z`, `0-9` and `/`, with
/// a letter and a digit, and some part between slashes shaped as an amateur callsign can be (ITU
/// Radio Regulations, Article 19): it ends in a letter, does not start with two digits, has a digit
/// second, third or fourth, and has no run of six digits. The other parts are not judged, so
/// portable forms pass. It reads the string only and proves nothing about a licence.
pub fn is_amateur_call(call: &str) -> bool {
    let b = call.as_bytes();
    (3..=11).contains(&b.len())
        && b.iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == b'/')
        && b.iter().any(u8::is_ascii_uppercase)
        && b.iter().any(u8::is_ascii_digit)
        && call.split('/').any(amateur_shaped)
}

/// One part of [`is_amateur_call`]: the server's `AMATEUR` expression, spelled out.
fn amateur_shaped(part: &str) -> bool {
    let b = part.as_bytes();
    b.len() >= 3
        && b.iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && !(b[0].is_ascii_digit() && b[1].is_ascii_digit())
        && (1..=3).any(|i| b.get(i).is_some_and(u8::is_ascii_digit))
        && b[b.len() - 1].is_ascii_uppercase()
        && !b.windows(6).any(|w| w.iter().all(u8::is_ascii_digit))
}

/// Whether a reply from the network refuses the operator's own callsign: a `why` naming the
/// `call` field, for the request (a 400) or for a record of a batch (`refused`).
pub fn refuses_own_call(body: &str) -> bool {
    !call_refusals(body).is_empty()
}

/// Each refusal in a reply that names the `call` field ([`refuses_own_call`]), as the index `i` of
/// the batch's record it refuses, or `None` when it is placed on no record (the request as a
/// whole, or a `refused` entry with no readable `i`). Empty when the reply refuses no callsign,
/// or cannot be read.
pub fn call_refusals(body: &str) -> Vec<Option<u64>> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(body) else {
        return Vec::new();
    };
    let names_call =
        |x: &serde_json::Value| x["why"].as_str().is_some_and(|w| w.starts_with("call:"));
    let whole = names_call(&v).then_some(None);
    let records = v["refused"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|x| names_call(x))
        .map(|x| x["i"].as_u64());
    whole.into_iter().chain(records).collect()
}

/// The trial's two switches as they EFFECTIVELY are: the operator's, with every forced-off case
/// folded in ([`crate::settings::Settings::osn_switches`]).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Switches {
    pub take_part: bool,
    pub show_scores: bool,
    /// Send what the radio decodes ([`crate::osn_heard`]): only ever on while taking part.
    pub heard: bool,
}

impl Switches {
    /// Either is on: score requests are made.
    pub fn any(self) -> bool {
        self.take_part || self.show_scores
    }
}

/// What the shell reads from the engine before each pass of its worker.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Context {
    pub switches: Switches,
    /// The operator's callsign and locator as Nexus holds them.
    pub call: String,
    pub grid: String,
    /// The radio's band, as `"20m"`; `None` when it is not known.
    pub band: Option<String>,
    /// The operating mode's name (`"FT8"`, `"FT4"`, anything else).
    pub mode: String,
    /// The station now selected for calling, if any.
    pub selected: Option<String>,
    /// What Nexus holds about the station, for the station details.
    pub station: StationFacts,
    /// When this was read, in half seconds since 1970 on the clock the periods are numbered on,
    /// rounded up ([`crate::engine::Engine::osn_now_half`]). What the radio decodes is sent only
    /// for periods that began at or after the read that found sending it on: a period already
    /// under way at the yes, or at the end of a contest pause, is never sent.
    pub read_at_half: u64,
}

/// One HTTP reply.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Reply {
    pub status: u16,
    pub body: String,
    /// A 429's `Retry-After`, as seconds from when the reply arrived (the shell reads both of
    /// its forms); `None` for any other reply, or a 429 without one Nexus can read.
    pub retry_after: Option<u64>,
}

/// The shell's HTTP: one JSON POST. `Err` is no reply at all: no network, no such host, a
/// timeout. Implementations send `content-type: application/json` and the user agent
/// `nexus/<version>`, and nothing else that could identify the machine (no cookies); follow no
/// redirect; and fill [`Reply::retry_after`] from a 429.
pub trait Poster {
    /// Takes the settings as they are at this moment into `osn`: [`ask`]'s first step. False when
    /// nothing may start now: the engine is busy, or Nexus is closing. A poster that does not read
    /// them starts nothing.
    fn take_present(&self, _osn: &Mutex<Osn>) -> bool {
        false
    }
    fn post_json(&self, leave: Leave, url: &str, body: &str) -> Result<Reply, String>;
}

/// Leave to make one request to the network. Only [`ask`] gives it, and the HTTP takes it
/// ([`Poster::post_json`], [`crate::osn_figures::Getter::get`]), so a request that has not asked the
/// present settings does not compile.
#[derive(Debug)]
pub struct Leave(());

/// ⛔ The ONE way a request to the network starts, whatever it carries. `present` takes the settings
/// as they are at this moment into `state`; `due` decides on them, under the lock; and `send` makes
/// the request at once, the lock released. When `present` could not (false) nothing is begun, so
/// the next wake finds the request as due as it was. `None`: no request was made.
///
/// The settings read at an earlier wake are not enough: the thread that read them may have sat in a
/// request of its own since, for [`REQUEST_TIMEOUT_S`], and the operator turned the network off or
/// started a contest meanwhile.
pub fn ask<S, T, R>(
    state: &Mutex<S>,
    present: impl FnOnce(&Mutex<S>) -> bool,
    due: impl FnOnce(&mut S) -> Option<T>,
    send: impl FnOnce(Leave, T) -> R,
) -> Option<R> {
    if !present(state) {
        return None;
    }
    let request = due(&mut state.lock().unwrap_or_else(|p| p.into_inner()))?;
    Some(send(Leave(()), request))
}

/// [`ask`], for a POST of the body `due` gives. With the network off as last read, the engine is not
/// even read: the records thread's wake is what finds it on again.
pub(crate) fn ask_post(
    osn: &Mutex<Osn>,
    poster: &dyn Poster,
    url: &str,
    due: impl FnOnce(&mut Osn) -> Option<String>,
) -> Option<Result<Reply, String>> {
    if !lock(osn).switches().any() {
        return None;
    }
    ask(
        osn,
        |osn| poster.take_present(osn),
        due,
        |leave, body| poster.post_json(leave, url, &body),
    )
}

/// The wait before the next score request: a minute, doubling after each failure up to ten
/// minutes, and back to a minute on a success.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Backoff(u64);

impl Default for Backoff {
    fn default() -> Self {
        Backoff(SCORE_EVERY_S)
    }
}

impl Backoff {
    pub fn delay(self) -> u64 {
        self.0
    }
    fn ok(&mut self) {
        self.0 = SCORE_EVERY_S;
    }
    fn failed(&mut self) {
        self.0 = (self.0 * 2).min(LONGEST_WAIT_S);
    }
}

#[derive(Serialize)]
struct ScoreBody<'a> {
    v: u8,
    call: &'a str,
    grid: &'a str,
    band: &'a str,
    mode: &'a str,
    targets: &'a [Target],
    /// Whether the server may keep its own copy of the reply: only while taking part, which is
    /// what a record is checked against.
    keep: bool,
    app: &'a str,
}

/// One station a score request asks about: its callsign, with the dB of the operator's latest
/// decode of it on the request's band and mode when Nexus holds one ([`Osn::targets`]).
#[derive(Serialize)]
#[serde(untagged)]
enum Target {
    Call(String),
    Heard { call: String, snr: i32 },
}

impl Target {
    fn call(&self) -> &str {
        match self {
            Target::Call(call) | Target::Heard { call, .. } => call,
        }
    }
}

#[derive(Deserialize)]
struct ScoreReply {
    ttl: u64,
    scores: Vec<ScoreEntry>,
    #[serde(default)]
    attribution: String,
}

#[derive(Deserialize)]
struct ScoreEntry {
    call: String,
    p: Option<f32>,
    /// The server's decision. A score it does not say to show is never shown.
    #[serde(default)]
    show: bool,
}

/// A score request ready to post.
#[derive(Debug, Clone, PartialEq)]
pub struct ScoreRequest {
    pub body: String,
}

/// A score held for a station on a band.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Held {
    p: f32,
    show: bool,
    until: u64,
}

/// A score the operator may see: the server said to show it, "Show scores" is on, and it has not
/// expired. The only form in which a score leaves this module for display.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShownScore {
    /// The station's base callsign.
    pub call: String,
    pub band: String,
    /// The mode it was asked in (`FT8`, `FT4`): it stands only beside a row of that band and mode.
    pub mode: String,
    pub p: f32,
    /// When it is forgotten, in seconds since 1970: the reply's `ttl` from when it arrived. A
    /// display holding it must drop it then, whether or not it has asked again.
    pub until: u64,
}

/// What became of an upload ([`crate::osn_outbox::Outbox::finish`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sent {
    /// Nothing was posted (nothing left once the old lines were dropped, or the outbox could
    /// not be read or written).
    Nothing,
    /// The server read the batch: `accepted` of `of` records were taken.
    Accepted { accepted: usize, of: usize },
    /// The server refused the batch as malformed (400, 413), with this status; it was removed.
    Malformed { records: usize, status: u16 },
    /// The server answered something else (429, 404, 5xx): the batch is kept, after a 429 only
    /// its records refused for the hour's limit. `retry_after` is the reply's
    /// ([`Reply::retry_after`]).
    Kept {
        status: u16,
        retry_after: Option<u64>,
    },
    /// No reply at all: the batch is kept.
    Unreachable,
}

/// The state of the link, as the log tells it: one line each time this changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Link {
    /// Nothing asked yet, or the feature was switched off.
    Idle,
    Ok,
    Unreachable,
    /// The server answered, but not with a yes.
    Refused(u16),
    /// Nothing is sent: the network does not take the operator's callsign.
    NotAmateur,
}

/// A score request, as a call record is checked against it: when it was made, its band and mode,
/// and the base calls it named; and the operator's callsign it was made under.
#[derive(Debug, Clone, PartialEq)]
struct Asked {
    at: u64,
    band: String,
    mode: &'static str,
    calls: Vec<String>,
    call: String,
}

/// Everything the client holds. Behind [`OsnShared`].
pub struct Osn {
    app: String,
    ctx: Context,
    /// The tracker, only while taking part, made for one callsign and locator.
    outcomes: Option<(Outcomes, (String, String))>,
    /// When each station was last decoded, by call as decoded, band and mode, and that decode's
    /// dB, for [`RECENT_S`] seconds ([`Osn::tick`]).
    heard: HashMap<(String, String, &'static str), (u64, Option<i32>)>,
    /// Scores held, by base call, band and mode: a score is for the band and mode it was asked in.
    held: HashMap<(String, String, &'static str), Held>,
    attribution: String,
    /// Each successful score request, oldest first: when it was made (the public guide counts a
    /// reply from then, not from when it arrived), its band and mode, and the stations it named.
    replies: VecDeque<Asked>,
    backoff: Backoff,
    next_score_at: u64,
    /// The score request in flight: only the base calls it asked about are taken from its reply.
    /// It also carries the operator's callsign it was made under: a refusal is of that one
    /// ([`Osn::own_call_refused`]).
    score_in_flight: Option<Asked>,
    /// When the last score request was made, its band and mode, and the base calls it named.
    last_asked: Option<(u64, String, &'static str, Vec<String>)>,
    /// The station (base call) just selected for calling, owed an early score request.
    early: Option<String>,
    /// The stations (base calls) already given their one early request.
    asked_early: HashSet<String>,
    next_upload_at: u64,
    upload_in_flight: bool,
    /// Until when a 429 holds each kind of request (scores, records, station details). Switching
    /// the trial off does not clear these: the server's limit runs on regardless.
    score_held_until: u64,
    upload_held_until: u64,
    station_held_until: u64,
    /// The station details the server last took, and the last that failed (refused, or not
    /// taken for any other reason): neither is sent again until the details change.
    station_sent: Option<String>,
    station_failed: Option<String>,
    /// The station details being posted. Switching the trial off does not clear this: the post
    /// runs on another thread, and its reply must still set a 429's hold.
    station_in_flight: Option<String>,
    next_station_at: u64,
    /// The callsign the server refused as not an amateur callsign: nothing is sent under it again
    /// until it changes. Forgotten when Nexus restarts, so one request is made then.
    refused_call: Option<String>,
    /// The callsign nothing is sent under now, because the network does not take it.
    stopped_for: Option<String>,
    link: Link,
    logged_link: Link,
    line: String,
    /// The moment the status line names ("Last sent 14:02 UTC"), so a screen can say it in both
    /// clocks; `None` while the line names no time.
    line_at: Option<u64>,
    /// What the radio decodes, period by period, only while sending it is on, made for one
    /// callsign and locator ([`crate::osn_heard`]).
    heard_builder: Option<(crate::osn_heard::HeardBuilder, (String, String))>,
    /// `src` on every heard batch: Nexus, the program that decoded it.
    heard_src: String,
    next_heard_upload_at: u64,
    heard_upload_in_flight: bool,
    /// Until when a 429 holds heard posts back; switching off does not clear it.
    heard_held_until: u64,
}

impl Osn {
    /// The client of a Nexus whose version is `version`, with both switches off.
    pub fn new(version: &str) -> Self {
        Self {
            app: crate::osn_outcome::app_name(version),
            ctx: Context::default(),
            outcomes: None,
            heard: HashMap::new(),
            held: HashMap::new(),
            attribution: String::new(),
            replies: VecDeque::new(),
            backoff: Backoff::default(),
            next_score_at: 0,
            score_in_flight: None,
            last_asked: None,
            early: None,
            asked_early: HashSet::new(),
            next_upload_at: 0,
            upload_in_flight: false,
            score_held_until: 0,
            upload_held_until: 0,
            station_held_until: 0,
            station_sent: None,
            station_failed: None,
            station_in_flight: None,
            next_station_at: 0,
            refused_call: None,
            stopped_for: None,
            link: Link::Idle,
            logged_link: Link::Idle,
            line: String::new(),
            line_at: None,
            heard_builder: None,
            heard_src: crate::osn_heard::src_name(version),
            next_heard_upload_at: 0,
            heard_upload_in_flight: false,
            heard_held_until: 0,
        }
    }

    /// The shared form, for the engine's hooks and the shell's worker.
    pub fn shared(version: &str) -> OsnShared {
        Arc::new(Mutex::new(Self::new(version)))
    }

    /// The switches as they are now, effective.
    pub fn switches(&self) -> Switches {
        self.ctx.switches
    }

    /// Take in what the engine says now. A tracker exists only while taking part, and a new one is
    /// made when the callsign or locator changes (open attempts are lost, which is right). With
    /// both switches off everything held is forgotten, so turning the feature off leaves nothing.
    /// A change of band or mode drops no decode's dB: each is held under its own band and mode, and
    /// a request names only the stations decoded on its own ([`Osn::targets`]).
    ///
    /// A new station selected for calling starts a call to it: if that station is owed an early
    /// score request ([`Osn::may_ask_early`]), the next [`Osn::score_request`] makes it, before the
    /// call's first over. This only reads the selection; nothing about transmitting changes.
    pub fn configure(&mut self, mut ctx: Context) {
        // A score is for the mode it was asked in (the network's decision 122): FT8 and FT4 decode far
        // weaker signals than CW or phone, so none is held, or shown, once the mode leaves them.
        if reported_mode(&ctx.mode).is_none() {
            self.held.clear();
        }
        let me = my_identity(&ctx.call, &ctx.grid);
        if me.is_none() {
            ctx.switches = Switches::default();
        }
        // The network takes only an amateur callsign (its decision 121). Under one it would refuse,
        // or has refused, nothing at all is sent, with no retry, and the status line says why.
        let stopped_for = me
            .as_ref()
            .map(|(call, _)| call)
            .filter(|call| {
                ctx.switches.any()
                    && (!is_amateur_call(call) || self.refused_call.as_ref() == Some(*call))
            })
            .cloned();
        if stopped_for.is_some() {
            ctx.switches = Switches::default();
        }
        match (&me, ctx.switches.take_part) {
            (Some(me), true) => {
                if self
                    .outcomes
                    .as_ref()
                    .is_none_or(|(_, made_for)| made_for != me)
                {
                    self.outcomes = Some((Outcomes::new(&me.0, &me.1, &self.app), me.clone()));
                }
            }
            _ => self.outcomes = None,
        }
        // What the radio decodes is kept only while sending it is on, which folds in taking part
        // and every case above that forces the trial off.
        match (&me, ctx.switches.heard && ctx.switches.take_part) {
            (Some(me), true) => {
                if self
                    .heard_builder
                    .as_ref()
                    .is_none_or(|(_, made_for)| made_for != me)
                {
                    let b = crate::osn_heard::HeardBuilder::new(
                        &me.0,
                        &me.1,
                        &self.app,
                        &self.heard_src,
                        ctx.read_at_half,
                    );
                    self.heard_builder = Some((b, me.clone()));
                } else if let Some((b, _)) = self.heard_builder.as_mut() {
                    b.clock_set_back(ctx.read_at_half);
                }
            }
            _ => self.heard_builder = None,
        }
        if !ctx.switches.any() {
            self.heard.clear();
            self.held.clear();
            self.attribution.clear();
            self.replies.clear();
            self.backoff = Backoff::default();
            self.next_score_at = 0;
            self.score_in_flight = None;
            self.last_asked = None;
            self.early = None;
            self.asked_early.clear();
            self.next_upload_at = 0;
            self.station_sent = None;
            self.station_failed = None;
            self.next_station_at = 0;
            self.set_link(Link::Idle, String::new());
        }
        if let Some(call) = &stopped_for {
            self.set_link(
                Link::NotAmateur,
                format!("Nothing is sent: the Open Spotting Network takes only an amateur callsign, and does not take {call}"),
            );
        }
        self.stopped_for = stopped_for;
        let selected = selected_call(&ctx);
        if ctx.switches.any() && selected.is_some() && selected != selected_call(&self.ctx) {
            self.early = selected.map(|c| base_call(&c));
        }
        self.ctx = ctx;
    }

    /// Whether score requests ask the server to keep its reply: while taking part. There is no
    /// cap: however many records the server has taken, it goes on keeping its replies.
    pub fn keep(&self) -> bool {
        self.ctx.switches.take_part
    }

    // ---- what the engine did (the hooks) ----

    /// `commit_tx` handed an over with text `text` to the radio at `t`, on `band` in `mode`. That is
    /// what counts as sent: a later PTT refusal, a dropped late key or Stop TX can mean it never aired.
    pub fn on_keyed(&mut self, t: u64, text: &str, band: &str, mode: &str) {
        let show_scores = self.ctx.switches.show_scores;
        let held = &self.held;
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_keyed(t, text, band, mode, |base| {
                held_score(held, base, band, mode, t, show_scores)
            });
        }
    }

    /// The operator's radio decoded `text` at `t` with `snr` dB, on `band` in `mode`.
    pub fn on_decoded(&mut self, t: u64, text: &str, snr: i32, band: &str, mode: &str) {
        if !self.ctx.switches.any() {
            return;
        }
        let from = tempo_core::message::Msg::parse(text).sender().map(|c| {
            tempo_core::message::unhash_call(c)
                .trim()
                .to_ascii_uppercase()
        });
        if let (Some(from), Some(mode)) = (from, reported_mode(mode)) {
            if is_reportable_call(&from) {
                self.heard
                    .insert((from, band.to_string(), mode), (t, Some(snr)));
            }
        }
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_decoded(t, text, snr, band, mode);
        }
    }

    /// The radio decoded `decodes` in the period that starts at `t_half` (half seconds since
    /// 1970), on `band` at `dial_hz` in `mode`. Only copied into memory, and only while sending
    /// what the radio decodes is on.
    pub fn on_heard(
        &mut self,
        t_half: u64,
        band: &str,
        dial_hz: u64,
        mode: &str,
        decodes: &[modes::Decode],
    ) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.decoded(t_half, band, dial_hz, mode, decodes);
        }
    }

    /// The decoder's full pass of the period that starts at `t_half` was folded: nothing more
    /// will be decoded in it.
    pub fn on_heard_done(&mut self, t_half: u64, band: &str, dial_hz: u64, mode: &str) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.finished(t_half, band, dial_hz, mode);
        }
    }

    /// [`Self::on_heard_done`], with no proof that the radio's sound came in for the period: it is
    /// sent only when something was decoded in it.
    pub fn on_heard_done_without_sound(
        &mut self,
        t_half: u64,
        band: &str,
        dial_hz: u64,
        mode: &str,
    ) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.finished_without_sound(t_half, band, dial_hz, mode);
        }
    }

    /// A pass of the period that starts at `t_half` was decoded from audio received while the
    /// dial moved: the period is never sent.
    pub fn on_heard_dial_moved(&mut self, t_half: u64, band: &str, mode: &str) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.dial_moved(t_half, band, mode);
        }
    }

    /// The radio said it was transmitting without Nexus in the period that starts at `t_half`.
    pub fn on_heard_keyed_elsewhere(&mut self, t_half: u64, band: &str, mode: &str) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.keyed_elsewhere(t_half, band, mode);
        }
    }

    /// `over` was handed to the radio for the period that starts at `t_half`.
    pub fn on_heard_tx(
        &mut self,
        t_half: u64,
        band: &str,
        dial_hz: u64,
        mode: &str,
        over: crate::osn_heard::TxFacts,
    ) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.transmitted(t_half, band, dial_hz, mode, over);
        }
    }

    /// A contact went into the log; `qso_time` is the contact's own end time.
    pub fn on_logged(&mut self, qso_time: u64, call: &str, band: &str, mode: &str) {
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_logged(qso_time, call, band, mode);
        }
    }

    // ---- scores ----

    /// The score held for `call` on `band` in `mode` at `now`, as a record carries it: `shown` only
    /// when the server said to show it and "Show scores" is on.
    pub fn held_score(&self, call: &str, band: &str, mode: &str, now: u64) -> Option<Score> {
        held_score(
            &self.held,
            &base_call(call),
            band,
            mode,
            now,
            self.ctx.switches.show_scores,
        )
    }

    /// Every score the operator may see at `now`. Empty unless "Show scores" is on; never a score
    /// the server said to hide, never one past its `ttl`.
    pub fn shown_scores(&self, now: u64) -> Vec<ShownScore> {
        if !self.ctx.switches.show_scores {
            return Vec::new();
        }
        let mut out: Vec<ShownScore> = self
            .held
            .iter()
            .filter(|(_, h)| h.show && now < h.until)
            .map(|((call, band, mode), h)| ShownScore {
                call: call.clone(),
                band: band.clone(),
                mode: mode.to_string(),
                p: h.p,
                until: h.until,
            })
            .collect();
        out.sort_by(|a, b| (&a.call, &a.band, &a.mode).cmp(&(&b.call, &b.band, &b.mode)));
        out
    }

    /// The credit line from the last reply, to show wherever scores can appear. Empty unless
    /// "Show scores" is on.
    pub fn attribution(&self) -> &str {
        if self.ctx.switches.show_scores {
            &self.attribution
        } else {
            ""
        }
    }

    /// The score request to make at `now`, if one is due: either switch on, none in flight, the
    /// wait since the last one over, the band known, the mode FT8 or FT4, and something to ask
    /// about. `None` otherwise, and then nothing is sent.
    ///
    /// A station just selected for calling and owed an early request ([`Osn::configure`]) makes
    /// one before the wait is over, if it still may ([`Osn::may_ask_early`]); the next follows the
    /// usual wait after its reply. Inside [`EARLY_GAP_S`] of the last request it waits for that
    /// mark rather than being dropped, and goes then only while that station is still the one
    /// selected. Nothing at all while a 429 holds score requests.
    pub fn score_request(&mut self, now: u64) -> Option<ScoreRequest> {
        if !self.ctx.switches.any() || self.score_in_flight.is_some() || now < self.score_held_until
        {
            return None;
        }
        // Only the station selected now: a call that changed or ended takes its request with it.
        let early = self
            .early
            .take()
            .filter(|c| selected_call(&self.ctx).is_some_and(|s| base_call(&s) == *c));
        // The 20 s gap is a wait, not a refusal: one that may go at the 20 s mark stays owed.
        let gap_ends = self
            .last_asked
            .as_ref()
            .map_or(0, |(at, ..)| at.saturating_add(EARLY_GAP_S));
        let early = match early {
            Some(c) if now < gap_ends && self.may_ask_early(gap_ends, &c) => {
                self.early = Some(c);
                None
            }
            early => early.filter(|c| self.may_ask_early(now, c)),
        };
        if now < self.next_score_at && early.is_none() {
            return None;
        }
        let (call, grid) = my_identity(&self.ctx.call, &self.ctx.grid)?;
        let band = self.ctx.band.clone().filter(|b| !b.trim().is_empty())?;
        let mode = reported_mode(&self.ctx.mode)?;
        let targets = self.targets(now, &band, mode);
        if targets.is_empty() {
            return None;
        }
        let body = serde_json::to_string(&ScoreBody {
            v: 1,
            call: &call,
            grid: &grid,
            band: &band,
            mode,
            targets: &targets,
            keep: self.keep(),
            app: &self.app,
        })
        .expect("a score request is plain data");
        let asked: Vec<String> = targets.iter().map(|t| base_call(t.call())).collect();
        if let Some(early) = early {
            self.asked_early.insert(early);
        }
        self.last_asked = Some((now, band.clone(), mode, asked.clone()));
        self.score_in_flight = Some(Asked {
            at: now,
            band,
            mode,
            calls: asked,
            call,
        });
        // Provisional, so nothing asks again while this one is out; the reply resets it.
        self.next_score_at = now + self.backoff.delay();
        Some(ScoreRequest { body })
    }

    /// A score request is on its way: its reply may be what backs a call record ([`Osn::tick`]).
    pub fn awaits_scores(&self) -> bool {
        self.score_in_flight.is_some()
    }

    /// Whether a call starting at `now` to `call` (a base call) may make an early score request:
    /// the station was decoded on the radio's band and mode in the last [`RECENT_S`] seconds, the
    /// last request did not name it on that band and mode, it has not had its early request, the
    /// last request was at least [`EARLY_GAP_S`] ago, and no failure's wait or 429's `Retry-After`
    /// is running (the wait is only ever longer than a minute after a failure).
    fn may_ask_early(&self, now: u64, call: &str) -> bool {
        let (Some(band), Some(mode)) = (self.ctx.band.as_deref(), reported_mode(&self.ctx.mode))
        else {
            return false;
        };
        let decoded = self.heard.iter().any(|((c, b, m), (t, _))| {
            b == band && *m == mode && now.saturating_sub(*t) <= RECENT_S && base_call(c) == call
        });
        let named = self.last_asked.as_ref().is_some_and(|(_, b, m, asked)| {
            b == band && *m == mode && asked.iter().any(|a| a == call)
        });
        let soon = self
            .last_asked
            .as_ref()
            .is_some_and(|(at, ..)| now < at.saturating_add(EARLY_GAP_S));
        decoded
            && !named
            && !self.asked_early.contains(call)
            && !soon
            && self.backoff.delay() == SCORE_EVERY_S
    }

    /// The stations to ask about: ONLY those decoded on `band` in `mode` in the last
    /// [`RECENT_S`] seconds, the station selected for calling first (matched by base call) and
    /// then the rest most recent first, at most [`MAX_TARGETS`] (the oldest are cut, never the
    /// called station). A selected station with no such decode is left out, not sent bare: a
    /// station decoded on another band or mode, or longer ago, is not asked about on this one
    /// (the owner's rule; the guide would allow it). Only calls the server
    /// accepts. Each carries the dB of its latest decode on
    /// that band and mode while one is held and within [`TARGET_DB`]; otherwise it goes bare.
    fn targets(&self, now: u64, band: &str, mode: &str) -> Vec<Target> {
        let mut recent: Vec<(&String, u64, Option<i32>)> = self
            .heard
            .iter()
            .filter(|((_, b, m), (t, _))| {
                b == band && *m == mode && now.saturating_sub(*t) <= RECENT_S
            })
            .map(|((call, _, _), (t, snr))| (call, *t, *snr))
            .collect();
        recent.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
        // The station being called goes first, before the cut, so it is never the one cut.
        if let Some(selected) = selected_call(&self.ctx).map(|c| base_call(&c)) {
            if let Some(i) = recent.iter().position(|r| base_call(r.0) == selected) {
                let called = recent.remove(i);
                recent.insert(0, called);
            }
        }
        recent
            .into_iter()
            .take(MAX_TARGETS)
            .map(
                |(call, _, snr)| match snr.filter(|db| TARGET_DB.contains(db)) {
                    Some(snr) => Target::Heard {
                        call: call.clone(),
                        snr,
                    },
                    None => Target::Call(call.clone()),
                },
            )
            .collect()
    }

    /// The reply to the score request made earlier, arriving at `now`. A reply that comes back
    /// after the feature was switched off is dropped unread, except that a 429 still holds score
    /// requests until its `Retry-After` has passed.
    pub fn score_done(&mut self, now: u64, result: Result<Reply, String>) {
        // First: the server's limit runs on for a request forgotten by an off meanwhile, too.
        self.score_held_until = self
            .score_held_until
            .max(now.saturating_add(retry_after(&result, now)));
        let Some(made) = self.score_in_flight.take() else {
            return;
        };
        if !self.ctx.switches.any() {
            return;
        }
        let parsed = match &result {
            Ok(r) if r.status == 200 => serde_json::from_str::<ScoreReply>(&r.body).ok(),
            _ => None,
        };
        let wait = match (parsed, result) {
            (Some(reply), _) => {
                self.apply(now, &made.band, made.mode, &made.calls, reply);
                self.backoff.ok();
                self.replies.push_back(made);
                self.set_link(Link::Ok, format!("Scores received {}", hhmm(now)));
                self.line_at = Some(now);
                self.backoff.delay()
            }
            // Refused for the callsign: asking again would only be refused again.
            (None, Ok(r)) if r.status == 400 && refuses_own_call(&r.body) => {
                self.own_call_refused(&made.call);
                return;
            }
            (None, result) => {
                self.backoff.failed();
                // A 429 says how long the server's limit lasts: nothing is asked before then.
                let wait = self.backoff.delay().max(retry_after(&result, now));
                let said = minutes(wait);
                // While taking part, say what this costs: with no fresh reply a call makes no record
                // (the server would hold no copy to check it against), as the companion says.
                let cost = if self.ctx.switches.take_part {
                    ". Calls made now make no record"
                } else {
                    ""
                };
                match result {
                    Ok(r) => self.set_link(
                        Link::Refused(r.status),
                        format!(
                            "The server answered {}{cost}; trying again in {said}",
                            r.status
                        ),
                    ),
                    Err(_) => self.set_link(
                        Link::Unreachable,
                        format!("Could not reach the server{cost}; trying again in {said}"),
                    ),
                }
                wait
            }
        };
        self.next_score_at = now.saturating_add(wait);
    }

    /// Takes a reply's scores for the stations in `asked` (base calls); an entry for any other
    /// station is not the answer to this request and is ignored. Held for the reply's `ttl`, at
    /// most [`MAX_TTL_S`].
    fn apply(
        &mut self,
        now: u64,
        band: &str,
        mode: &'static str,
        asked: &[String],
        reply: ScoreReply,
    ) {
        let until = now.saturating_add(reply.ttl.min(MAX_TTL_S));
        for entry in reply.scores {
            let key = (base_call(&entry.call), band.to_string(), mode);
            if !asked.contains(&key.0) {
                continue;
            }
            match entry.p.filter(|p| (0.0..=1.0).contains(p)) {
                Some(p) => {
                    self.held.insert(
                        key,
                        Held {
                            p,
                            show: entry.show,
                            until,
                        },
                    );
                }
                // No score: hold nothing for that station, not even an older one.
                None => {
                    self.held.remove(&key);
                }
            }
        }
        self.attribution = reply.attribution;
    }

    // ---- records ----

    /// Time passing, every [`crate::osn_outcome::TICK_S`] seconds: expired scores are forgotten,
    /// and the records settled by `now` that are KEPT come back as outbox lines, each exactly as
    /// the library serialised it. A record is kept only while taking part, only if it is of a call
    /// with a score reply in the [`FRESH_REPLY_S`] seconds before its `t`. There is no cap on how
    /// many. A record not kept is gone: nothing is stored for later.
    ///
    /// The fresh reply must be to a request on the call's band and mode that named the station
    /// called: the public guide's pairing rule ("That request must be for the same band and mode,
    /// and name the station called"), so no record goes that the server could not pair.
    pub fn tick(&mut self, now: u64) -> Vec<String> {
        self.held.retain(|_, h| now < h.until);
        self.heard
            .retain(|_, (t, _)| now.saturating_sub(*t) <= RECENT_S);
        while self
            .replies
            .front()
            .is_some_and(|r| now.saturating_sub(r.at) > REPLY_MEMORY_S)
        {
            self.replies.pop_front();
        }
        let Some((outcomes, _)) = self.outcomes.as_mut() else {
            return Vec::new();
        };
        let records = outcomes.tick(now);
        records
            .iter()
            .filter(|r| self.keeps(r))
            .map(|r| serde_json::to_string(r).expect("a record is plain data"))
            .collect()
    }

    fn keeps(&self, record: &Record) -> bool {
        if !self.ctx.switches.take_part {
            return false;
        }
        match record {
            Record::Call(c) => {
                let dx = base_call(&c.dx);
                self.replies.iter().any(|r| {
                    r.at <= c.t
                        && c.t - r.at <= FRESH_REPLY_S
                        && r.band == c.band
                        && r.mode == c.mode
                        && r.calls.contains(&dx)
                })
            }
            // Nexus sends no band-change records and never tells the library of a click, so none
            // is made. The library's type still has the kind: dropped here if one ever came.
            Record::Qsy(_) => false,
        }
    }

    // ---- uploads ----

    /// Whether to send a batch at `now`: taking part, none in flight, and the last one at least
    /// [`UPLOAD_EVERY_S`] ago. The shell asks only when the outbox holds something.
    pub fn upload_due(&self, now: u64) -> bool {
        self.ctx.switches.take_part
            && !self.upload_in_flight
            && now >= self.next_upload_at.max(self.upload_held_until)
    }

    /// [`Osn::upload_due`], and `true` starts one.
    pub fn begin_upload(&mut self, now: u64) -> bool {
        if !self.upload_due(now) {
            return false;
        }
        self.upload_in_flight = true;
        self.next_upload_at = now + UPLOAD_EVERY_S;
        true
    }

    /// The upload begun earlier ended at `now` with `sent`. A 429 holds uploads until its
    /// `Retry-After` has passed, even if the trial was switched off meanwhile.
    pub fn upload_done(&mut self, now: u64, sent: &Sent) {
        self.upload_in_flight = false;
        if let Sent::Kept {
            status,
            retry_after,
        } = *sent
        {
            self.upload_held_until =
                self.upload_held_until
                    .max(now.saturating_add(held_for(status, retry_after, now)));
        }
        if !self.ctx.switches.take_part {
            return;
        }
        let wait = minutes(UPLOAD_EVERY_S);
        match *sent {
            Sent::Nothing => {}
            Sent::Accepted { .. } => {
                self.set_link(Link::Ok, format!("Last sent {}", hhmm(now)));
                self.line_at = Some(now);
            }
            Sent::Malformed { records, status } => self.set_link(
                Link::Refused(status),
                format!(
                    "The server refused {records} record{} as malformed ({status}); they were removed",
                    if records == 1 { "" } else { "s" }
                ),
            ),
            Sent::Kept {
                status,
                retry_after,
            } => {
                // A 429 says how long the server's limit lasts: nothing is sent before then.
                let hold = held_for(status, retry_after, now);
                self.next_upload_at = self.next_upload_at.max(now.saturating_add(hold));
                let wait = minutes(UPLOAD_EVERY_S.max(hold));
                self.set_link(
                    Link::Refused(status),
                    format!(
                        "The server answered {status}; the records not taken are kept and sent again in {wait}"
                    ),
                )
            }
            Sent::Unreachable => self.set_link(
                Link::Unreachable,
                format!("Could not reach the server; trying again in {wait}"),
            ),
        }
    }

    // ---- heard ----

    /// The heard batches due at `now`. Empty while sending them is off. Made into outbox lines
    /// by the caller, with this client's lock released ([`crate::osn_heard::lines`]).
    pub fn heard_tick(&mut self, now: u64) -> Vec<crate::osn_heard::HeardBatch> {
        let Some((b, _)) = self.heard_builder.as_mut() else {
            return Vec::new();
        };
        b.tick(now)
    }

    /// "Delete unsent decodes": forgets every period held and not yet sent
    /// ([`crate::osn_heard::HeardBuilder::forget_unsent`]).
    pub fn heard_forget_unsent(&mut self) {
        if let Some((b, _)) = self.heard_builder.as_mut() {
            b.forget_unsent();
        }
    }

    /// Whether to post heard batches at `now`: sending them is on, none in flight, the last post
    /// at least [`crate::osn_heard::SEND_EVERY_S`] ago (after a failure [`UPLOAD_EVERY_S`]), and
    /// no 429 holding them.
    pub fn heard_upload_due(&self, now: u64) -> bool {
        self.ctx.switches.heard
            && self.ctx.switches.take_part
            && !self.heard_upload_in_flight
            && now >= self.next_heard_upload_at.max(self.heard_held_until)
    }

    /// [`Osn::heard_upload_due`], and `true` starts one.
    pub fn begin_heard_upload(&mut self, now: u64) -> bool {
        if !self.heard_upload_due(now) {
            return false;
        }
        self.heard_upload_in_flight = true;
        self.next_heard_upload_at = now + crate::osn_heard::SEND_EVERY_S;
        true
    }

    /// The heard post begun earlier ended at `now` with `sent`. A 429 holds the next until its
    /// `Retry-After` has passed, even if sending was switched off meanwhile; anything kept waits
    /// [`UPLOAD_EVERY_S`] at least.
    pub fn heard_upload_done(&mut self, now: u64, sent: &Sent) {
        self.heard_upload_in_flight = false;
        match *sent {
            Sent::Kept {
                status,
                retry_after,
            } => {
                let hold = held_for(status, retry_after, now);
                self.heard_held_until = self.heard_held_until.max(now.saturating_add(hold));
                self.next_heard_upload_at = self
                    .next_heard_upload_at
                    .max(now.saturating_add(UPLOAD_EVERY_S.max(hold)));
            }
            Sent::Unreachable => {
                self.next_heard_upload_at = self
                    .next_heard_upload_at
                    .max(now.saturating_add(UPLOAD_EVERY_S));
            }
            Sent::Nothing | Sent::Accepted { .. } | Sent::Malformed { .. } => {}
        }
    }

    // ---- station details ----

    /// The station details to post at `now`, if they are due: taking part, none in flight, the last attempt at least [`UPLOAD_EVERY_S`] ago, no 429 holding them, and details that
    /// differ from those the server last took and from the last that failed. `None` otherwise.
    pub fn station_request(&mut self, now: u64) -> Option<String> {
        if !self.keep()
            || self.station_in_flight.is_some()
            || now < self.next_station_at.max(self.station_held_until)
        {
            return None;
        }
        let body = station_body(&self.ctx.call, &self.ctx.grid, &self.app, &self.ctx.station)?;
        if self.station_sent.as_ref() == Some(&body) || self.station_failed.as_ref() == Some(&body)
        {
            return None;
        }
        self.station_in_flight = Some(body.clone());
        self.next_station_at = now + UPLOAD_EVERY_S;
        Some(body)
    }

    /// The reply to the station details posted earlier. Taken: not sent again until they change.
    /// Anything else is not tried again on a timer either (the public guide's Task E), only once
    /// the details change: refused as malformed, said once; no reply, 429 or 5xx, quietly, since
    /// the score requests already say whether the server is there. A 429 also holds the next
    /// post until its `Retry-After` has passed, even if the trial was switched off meanwhile,
    /// while this post was in flight included ([`Osn::configure`] leaves it in flight). A reply
    /// that lands while switched off is otherwise dropped.
    pub fn station_done(&mut self, now: u64, result: Result<Reply, String>) {
        let Some(body) = self.station_in_flight.take() else {
            return;
        };
        // A 429 says how long the server's limit lasts: nothing is sent before then.
        self.station_held_until = self
            .station_held_until
            .max(now.saturating_add(retry_after(&result, now)));
        if !self.keep() {
            return;
        }
        match result {
            Ok(r) if (200..300).contains(&r.status) => self.station_sent = Some(body),
            // The details name the callsign they were posted under.
            Ok(r) if r.status == 400 && refuses_own_call(&r.body) => {
                let call = serde_json::from_str::<serde_json::Value>(&body)
                    .ok()
                    .and_then(|v| v["call"].as_str().map(str::to_string))
                    .unwrap_or_default();
                self.own_call_refused(&call);
            }
            Ok(r) if matches!(r.status, 400 | 413 | 422) => {
                self.station_failed = Some(body);
                self.set_link(
                    Link::Refused(r.status),
                    format!(
                        "The server refused the station details ({}); they are sent again only once they change",
                        r.status
                    ),
                );
            }
            _ => self.station_failed = Some(body),
        }
    }

    /// The outbox could not be written: said on the status line.
    pub fn outbox_failed(&mut self, why: &str) {
        self.line = format!("A record could not be written to the outbox: {why}");
        self.line_at = None;
    }

    // ---- what the operator is told ----

    /// The operator's callsign as the records written now carry it, if Nexus has one to send.
    pub fn own_call(&self) -> Option<String> {
        my_identity(&self.ctx.call, &self.ctx.grid).map(|(call, _)| call)
    }

    /// The operator's callsign while nothing is sent because the network does not take it
    /// ([`is_amateur_call`], or a refusal by the server): the status line says so.
    pub fn stopped_for(&self) -> Option<&str> {
        self.stopped_for.as_deref()
    }

    /// What happened last, in plain words, for the Settings section. Empty while nothing has.
    pub fn status_line(&self) -> &str {
        &self.line
    }

    /// The moment [`Self::status_line`] names, in seconds since 1970, when it names one (its
    /// `HH:MM UTC` is this moment), so a screen can give it in both clocks.
    pub fn status_at(&self) -> Option<u64> {
        self.line_at
    }

    /// The one log line owed for a change of state since the last call, if any: written once per
    /// change, never once per attempt.
    pub fn take_log_line(&mut self) -> Option<String> {
        if self.link == self.logged_link {
            return None;
        }
        self.logged_link = self.link;
        Some(match self.link {
            Link::Idle => "the Open Spotting Network is switched off".to_string(),
            Link::Ok => "the Open Spotting Network server is answering".to_string(),
            Link::Unreachable => {
                "the Open Spotting Network server cannot be reached; backing off".to_string()
            }
            Link::Refused(status) => format!("the Open Spotting Network server answered {status}"),
            Link::NotAmateur => {
                "the Open Spotting Network takes only an amateur callsign; nothing is sent"
                    .to_string()
            }
        })
    }

    /// The server refused `call`, the operator's callsign a request was made under
    /// ([`refuses_own_call`]): if it is still the one in use, nothing more is sent under it, and
    /// nothing is retried, until the callsign changes ([`Osn::configure`]). A refusal of a callsign
    /// changed since its request was made says nothing about the one in use now, and changes
    /// nothing.
    pub fn own_call_refused(&mut self, call: &str) {
        // Already stopped for it: nothing changes. (The context held now has its switches folded
        // off, so configuring from it again would wipe the status line until the next pass.)
        if self.stopped_for.is_some() {
            return;
        }
        if let Some((call, _)) =
            my_identity(&self.ctx.call, &self.ctx.grid).filter(|(me, _)| me.as_str() == call)
        {
            self.refused_call = Some(call);
            let ctx = self.ctx.clone();
            self.configure(ctx);
        }
    }

    fn set_link(&mut self, link: Link, line: String) {
        self.link = link;
        self.line = line;
        self.line_at = None;
    }
}

fn held_score(
    held: &HashMap<(String, String, &'static str), Held>,
    base: &str,
    band: &str,
    mode: &str,
    now: u64,
    show_scores: bool,
) -> Option<Score> {
    held.get(&(base.to_string(), band.to_string(), reported_mode(mode)?))
        .filter(|h| now < h.until)
        .map(|h| Score {
            p: h.p,
            shown: h.show && show_scores,
        })
}

/// The station `ctx` has selected for calling, as a score request names it, if the server would
/// take it.
fn selected_call(ctx: &Context) -> Option<String> {
    ctx.selected
        .as_deref()
        .map(|c| {
            tempo_core::message::unhash_call(c)
                .trim()
                .to_ascii_uppercase()
        })
        .filter(|c| is_reportable_call(c))
}

/// How long after `now` a 429 reply says to send nothing more of its kind, at most
/// [`MAX_RETRY_AFTER_S`]; 0 for any other reply, or no reply.
fn retry_after(result: &Result<Reply, String>, now: u64) -> u64 {
    result
        .as_ref()
        .map_or(0, |r| held_for(r.status, r.retry_after, now))
}

/// [`retry_after`] for a reply with `status` and the `Retry-After` the shell read. A 429 without
/// one Nexus can read waits for the next whole hour of Unix time, when the server's hourly limits
/// free, as the public guide says.
fn held_for(status: u16, retry_after: Option<u64>, now: u64) -> u64 {
    if status != 429 {
        return 0;
    }
    retry_after
        .unwrap_or(3600 - now % 3600)
        .min(MAX_RETRY_AFTER_S)
}

/// `t` as `HH:MM UTC`.
fn hhmm(t: u64) -> String {
    let day = t % 86_400;
    format!("{:02}:{:02} UTC", day / 3600, day % 3600 / 60)
}

fn minutes(s: u64) -> String {
    match s / 60 {
        1 => "1 minute".to_string(),
        m => format!("{m} minutes"),
    }
}

/// One pass of the score request ([`ask`]): build it under the lock, post it with the lock released,
/// and take the reply under the lock again. Nothing else waits for the request.
pub fn score_pass(osn: &Mutex<Osn>, poster: &dyn Poster, server: &str, now: impl Fn() -> u64) {
    let result = ask_post(osn, poster, &format!("{server}/v0/score"), |o| {
        o.score_request(now()).map(|request| request.body)
    });
    if let Some(result) = result {
        lock(osn).score_done(now(), result);
    }
}

/// One pass of the station details ([`ask`]): build them under the lock, post them with the lock
/// released, and take the reply under the lock again.
pub fn station_pass(osn: &Mutex<Osn>, poster: &dyn Poster, server: &str, now: impl Fn() -> u64) {
    let result = ask_post(osn, poster, &format!("{server}/v0/station"), |o| {
        o.station_request(now())
    });
    if let Some(result) = result {
        lock(osn).station_done(now(), result);
    }
}

/// The lock, past a poisoned one: a panic elsewhere must not stop the feature quietly forever.
pub fn lock(osn: &Mutex<Osn>) -> std::sync::MutexGuard<'_, Osn> {
    osn.lock().unwrap_or_else(|p| p.into_inner())
}

#[cfg(test)]
mod cases;
#[cfg(test)]
mod contract;

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A stand-in for the server: every request it is given, and the replies to give back.
    #[derive(Default)]
    pub(crate) struct Mock {
        pub(crate) asked: RefCell<Vec<(String, String)>>,
        pub(crate) replies: RefCell<VecDeque<Result<Reply, String>>>,
    }

    impl Mock {
        pub(crate) fn answering(replies: Vec<Result<Reply, String>>) -> Self {
            Mock {
                asked: RefCell::new(Vec::new()),
                replies: RefCell::new(replies.into()),
            }
        }
    }

    /// Its settings are the ones the test gave the client.
    impl Poster for Mock {
        fn take_present(&self, _: &Mutex<Osn>) -> bool {
            true
        }
        fn post_json(&self, _: Leave, url: &str, body: &str) -> Result<Reply, String> {
            self.asked
                .borrow_mut()
                .push((url.to_string(), body.to_string()));
            self.replies
                .borrow_mut()
                .pop_front()
                .unwrap_or_else(|| Err("no reply".into()))
        }
    }

    pub(crate) fn ok(body: &str) -> Result<Reply, String> {
        Ok(Reply {
            status: 200,
            body: body.to_string(),
            ..Default::default()
        })
    }

    pub(crate) const REPLY: &str = r#"{"v":1,"asOf":1796400000,"ttl":120,"me":null,
        "scores":[{"call":"K1ABC","p":0.62,"show":true},{"call":"JA1XYZ/P","p":0.3,"show":false},
                  {"call":"DL1AAA","p":null,"show":false}],
        "attribution":"Data from PSK Reporter by Philip Gladstone."}"#;

    pub(crate) fn ctx(take_part: bool, show_scores: bool) -> Context {
        Context {
            switches: Switches {
                take_part,
                show_scores,
                heard: false,
            },
            call: "W9XYZ".into(),
            grid: "EN52wa".into(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            selected: None,
            station: StationFacts::default(),
            read_at_half: 0,
        }
    }

    /// The `app` of the Nexus [`osn`] makes.
    pub(crate) const APP: &str = "nexus/1.2.3";

    pub(crate) fn osn(take_part: bool, show_scores: bool) -> Osn {
        let mut o = Osn::new("1.2.3");
        o.configure(ctx(take_part, show_scores));
        o
    }

    fn hear(o: &mut Osn, t: u64, calls: &[&str]) {
        for c in calls {
            o.on_decoded(t, &format!("CQ {c} FN42"), -10, "20m", "FT8");
        }
    }

    fn body(o: &mut Osn, now: u64) -> serde_json::Value {
        let r = o.score_request(now).expect("a request is due");
        serde_json::from_str(&r.body).unwrap()
    }

    // ---- step 2: the switches ----

    #[test]
    fn both_switches_are_off_by_default_and_a_file_without_them_reads_off() {
        let s = crate::settings::Settings::default();
        assert_eq!((s.osn.take_part, s.osn.show_scores), (false, false));
        let from_file: crate::settings::Settings = serde_json::from_str("{}").unwrap();
        assert_eq!(from_file.osn, crate::settings::OsnSettings::default());
        let on: crate::settings::OsnSettings =
            serde_json::from_str(r#"{"takePart":true,"showScores":true}"#).unwrap();
        assert!(
            on.take_part && on.show_scores,
            "the wire keys are osn.takePart/showScores"
        );
        let json = serde_json::to_value(&s).unwrap();
        assert_eq!(
            json["osn"],
            serde_json::json!({"takePart": false, "showScores": false, "consented": false,
                "figures": false, "notices": true, "watchFields": null, "sendHeard": false}),
            "both switches, the band figures and the decodes off; the notices wait on the figures"
        );
    }

    #[test]
    fn with_both_off_no_request_is_ever_built() {
        let mut o = osn(false, false);
        hear(&mut o, 1000, &["K1ABC", "JA1XYZ"]);
        o.configure(Context {
            selected: Some("K1ABC".into()),
            ..ctx(false, false)
        });
        for now in [1000, 1060, 5000, 100_000] {
            assert_eq!(o.score_request(now), None);
            assert!(!o.begin_upload(now));
            assert!(o.tick(now).is_empty());
        }
        let mock = Mock::default();
        let m = Mutex::new(o);
        score_pass(&m, &mock, "http://unused", || 2000);
        assert!(mock.asked.borrow().is_empty(), "nothing is ever posted");
        // CONTROL: the same station heard with a switch on is asked about.
        lock(&m).configure(ctx(false, true));
        hear(&mut lock(&m), 2000, &["K1ABC"]);
        assert!(lock(&m).score_request(2000).is_some());
    }

    fn effective(
        f: impl FnOnce(&mut crate::settings::Settings),
        contest_session: bool,
    ) -> Switches {
        let mut s = crate::settings::Settings {
            mycall: "W9XYZ".into(),
            mygrid: "EN52".into(),
            ..Default::default()
        };
        s.osn = crate::settings::OsnSettings {
            take_part: true,
            show_scores: true,
            consented: true,
            send_heard: true,
            ..Default::default()
        };
        f(&mut s);
        s.osn_switches(contest_session)
    }

    /// The owner's ruling: the trial pauses in every contest, assisted or unassisted, and in
    /// Field Day; and it needs an identity.
    #[test]
    fn every_contest_and_a_missing_identity_pause_both() {
        let both = Switches {
            take_part: true,
            show_scores: true,
            heard: true,
        };
        assert_eq!(
            effective(|_| {}, false),
            both,
            "CONTROL: on when nothing forbids it"
        );
        let off = Switches::default();
        assert_eq!(
            effective(|s| s.unassisted_mode = true, false),
            off,
            "unassisted"
        );
        assert_eq!(
            effective(|s| s.fd_active = true, false),
            off,
            "contest mode, assisted"
        );
        assert_eq!(
            effective(|_| {}, true),
            off,
            "a contest or Field Day session running"
        );
        // Leaving the contest resumes the operator's own choice.
        assert_eq!(effective(|s| s.fd_active = false, false), both);
        assert_eq!(effective(|s| s.mycall.clear(), false), off);
        assert_eq!(effective(|s| s.mycall = "NOCALL".into(), false), off);
        assert_eq!(effective(|s| s.mygrid = "EN5".into(), false), off);
        assert_eq!(effective(|s| s.mygrid = "5N52".into(), false), off);
        // Both on in the file, but never turned on from a screen that shows what is sent.
        assert_eq!(
            effective(|s| s.osn.consented = false, false),
            off,
            "no consent"
        );
        assert_eq!(
            effective(|s| s.osn.show_scores = false, false),
            Switches {
                take_part: true,
                show_scores: false,
                heard: true,
            }
        );
    }

    /// Sending what the radio decodes is its own yes, and only ever with taking part: the yes
    /// alone sends nothing, and taking part alone sends no decodes. Every case that pauses the
    /// trial pauses it too (the test above).
    #[test]
    fn what_the_radio_decodes_needs_taking_part_and_its_own_yes() {
        assert!(
            !effective(|s| s.osn.send_heard = false, false).heard,
            "no yes"
        );
        assert!(
            !effective(|s| s.osn.take_part = false, false).heard,
            "not taking part"
        );
        assert!(
            effective(|s| s.osn.take_part = false, false).show_scores,
            "CONTROL: the rest is unchanged"
        );
        let old: crate::settings::OsnSettings =
            serde_json::from_str(r#"{"takePart":true,"showScores":true,"consented":true}"#)
                .unwrap();
        assert!(!old.send_heard, "a file from before it reads off");
        assert!(
            !crate::settings::OsnSettings::default().send_heard,
            "off by default"
        );
        let on: crate::settings::OsnSettings =
            serde_json::from_str(r#"{"sendHeard":true}"#).unwrap();
        assert!(on.send_heard, "the wire key is osn.sendHeard");
    }

    /// ⛔ An earlier yes to the network, counted for a file from before the consent screen, was
    /// never a yes to sending what the radio decodes: its text came later.
    #[test]
    fn an_earlier_yes_never_sends_what_the_radio_decodes() {
        let mut s: crate::settings::Settings = serde_json::from_str(
            r#"{"mycall":"W9XYZ","mygrid":"EN52","osn":{"takePart":true,"showScores":true,"sendHeard":true}}"#,
        )
        .unwrap();
        s.count_an_earlier_osn_yes();
        let on = s.osn_switches(false);
        assert!(
            on.take_part && on.show_scores,
            "CONTROL: the earlier yes counts for the rest"
        );
        assert!(!s.osn.send_heard && !on.heard);
    }

    /// ⛔ The yes to sending what the radio decodes is this station's own: a restored backup
    /// neither gives it nor takes it, and it ends where the backup leaves the network off.
    #[test]
    fn a_restored_backup_never_gives_or_takes_the_decodes_yes() {
        let settings = |heard: bool, take_part: bool| {
            let mut s = crate::settings::Settings {
                mycall: "W9XYZ".into(),
                mygrid: "EN52".into(),
                ..Default::default()
            };
            s.osn = crate::settings::OsnSettings {
                take_part,
                consented: true,
                send_heard: heard,
                ..Default::default()
            };
            s
        };
        for station in [false, true] {
            for backup in [false, true] {
                let mut e = crate::engine::Engine::with_settings(settings(station, true));
                e.apply_restored_settings(settings(backup, true));
                assert_eq!(e.settings().osn.send_heard, station, "{station} {backup}");
                assert_eq!(e.settings().osn_switches(false).heard, station);
            }
        }
        let mut e = crate::engine::Engine::with_settings(settings(true, true));
        e.apply_restored_settings(settings(true, false));
        assert!(
            !e.settings().osn.send_heard,
            "the backup leaves the network off"
        );
    }

    /// ⛔ No restored backup starts anything of the network that is off at the station (an operator
    /// ruling): every state of its six settings at the station against every state in a backup,
    /// one from before the consent screen included, and then a second backup with everything on.
    /// "Share how my calls end", "Show scores" and the notices stay on only where they are on at
    /// the station and in the backup, the two switches with consent in both; the band figures and
    /// the decodes keep the station's own yes while the network, or the calls, stay on. Nothing
    /// stored outlives a stop for a later backup to wake.
    #[test]
    fn no_backup_starts_anything_of_the_network_that_is_off_at_the_station() {
        let settings = |n: u8| {
            let mut s = crate::settings::Settings {
                mycall: "W9XYZ".into(),
                mygrid: "EN52".into(),
                ..Default::default()
            };
            s.osn.consented = n & 1 != 0;
            s.osn.take_part = n & 2 != 0;
            s.osn.show_scores = n & 4 != 0;
            s.osn.send_heard = n & 8 != 0;
            s.osn.figures = n & 16 != 0;
            s.osn.notices = n & 32 != 0;
            // From before the consent screen: read as the restore reads it.
            if n & 64 != 0 {
                s.count_an_earlier_osn_yes();
            }
            s
        };
        // What is in effect: calls, scores, decodes, band figures, notices.
        let on = |s: &crate::settings::Settings| {
            let w = s.osn_switches(false);
            let figures = s.osn_figures(false) == crate::osn_figures::Gate::On;
            let notices = figures && s.osn.notices;
            [w.take_part, w.show_scores, w.heard, figures, notices]
        };
        let mut e = crate::engine::Engine::with_settings(settings(0));
        let (mut kept, mut stopped) = ([0; 5], [0; 5]);
        for station in 0..64 {
            for backup in 0..128 {
                let (own, file) = (settings(station), settings(backup));
                let (before, theirs) = (on(&own), on(&file));
                let calls = before[0] && theirs[0];
                let scores = before[1] && theirs[1];
                let figures = before[3] && (calls || scores);
                let notices = own.osn.notices && file.osn.notices;
                let want = [
                    calls,
                    scores,
                    before[2] && calls,
                    figures,
                    figures && notices,
                ];
                let case = format!("station {station:06b}, backup {backup:07b}");
                e.apply_settings(own);
                assert_eq!(on(e.settings()), before, "CONTROL: {case}: the station");
                e.apply_restored_settings(file);
                assert_eq!(on(e.settings()), want, "{case}");
                // As stored too: nothing left on for a later yes to start by itself.
                let kept_osn = e.settings().osn.clone();
                assert_eq!(
                    (
                        kept_osn.take_part,
                        kept_osn.show_scores,
                        kept_osn.send_heard
                    ),
                    (want[0], want[1], want[2]),
                    "{case}: stored"
                );
                assert_eq!(
                    (kept_osn.figures, kept_osn.notices),
                    (want[3], notices),
                    "{case}: stored"
                );
                e.apply_restored_settings(settings(0b11_1111));
                assert_eq!(on(e.settings()), want, "{case}, then everything on");
                for i in 0..5 {
                    *if want[i] {
                        &mut kept[i]
                    } else {
                        &mut stopped[i]
                    } += 1;
                }
            }
        }
        for i in 0..5 {
            assert!(kept[i] > 0 && stopped[i] > 0, "CONTROL: {i}: both were met");
        }
    }

    #[test]
    fn only_the_four_character_locator_and_the_callsign_leave_the_machine() {
        assert_eq!(
            my_identity(" w9xyz ", "en52wa"),
            Some(("W9XYZ".to_string(), "EN52".to_string()))
        );
        assert_eq!(
            my_identity("W9XYZ", "EN52wa12"),
            Some(("W9XYZ".into(), "EN52".into()))
        );
        assert_eq!(my_identity("W9XYZ", "EN5"), None);
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        let r = o.score_request(1000).unwrap();
        assert!(
            !r.body.contains("wa") && !r.body.contains("WA"),
            "{}",
            r.body
        );
        let v: serde_json::Value = serde_json::from_str(&r.body).unwrap();
        let mut keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        keys.sort();
        assert_eq!(
            keys,
            ["app", "band", "call", "grid", "keep", "mode", "targets", "v"],
            "no field beyond these"
        );
        assert_eq!(
            (v["call"].as_str(), v["grid"].as_str()),
            (Some("W9XYZ"), Some("EN52"))
        );
    }

    #[test]
    fn the_server_is_the_trial_server_unless_a_test_says_otherwise() {
        assert_eq!(server_from(None), "https://api.openspotting.org");
        assert_eq!(server_from(Some("  ".into())), DEFAULT_SERVER);
        assert_eq!(
            server_from(Some("http://127.0.0.1:9/".into())),
            "http://127.0.0.1:9"
        );
    }

    /// The override takes https, and plain http only on this machine (a test's stand-in); any
    /// other is ignored and the trial server is used.
    #[test]
    fn the_server_override_takes_https_or_a_local_test_server_only() {
        for kept in [
            "https://test.example",
            "https://test.example:8443/",
            "http://127.0.0.1:8787",
            "http://localhost:8787",
            "http://localhost",
            "http://[::1]:8787",
        ] {
            assert_eq!(server_from(Some(kept.into())), kept.trim_end_matches('/'));
        }
        for refused in [
            "http://test.example",
            "http://localhost.test.example:8787",
            "http://127.0.0.1.test.example",
            "http://user@127.0.0.1:8787",
            "HTTP://test.example",
            "ftp://test.example",
            "test.example",
            "//test.example",
        ] {
            assert_eq!(
                server_from(Some(refused.into())),
                DEFAULT_SERVER,
                "{refused}"
            );
        }
    }

    // ---- every request asks the present settings first ----

    /// ⛔ The one way a request starts: settings that cannot be read (a busy engine, Nexus closing)
    /// start nothing and begin nothing, so the next wake finds the request still due. A poster that
    /// does not read them starts nothing at all. CONTROL: read, it goes.
    #[test]
    fn a_request_starts_only_once_the_present_settings_are_read() {
        struct Unread(Mock);
        impl Poster for Unread {
            fn post_json(&self, leave: Leave, url: &str, body: &str) -> Result<Reply, String> {
                self.0.post_json(leave, url, body)
            }
        }
        let m = Mutex::new(osn(true, true));
        hear(&mut lock(&m), 1000, &["K1ABC"]);
        let unread = Unread(Mock::default());
        for t in 1000..1010 {
            score_pass(&m, &unread, "http://mock", || t);
            station_pass(&m, &unread, "http://mock", || t);
        }
        assert!(unread.0.asked.borrow().is_empty());
        let mock = Mock::default();
        score_pass(&m, &mock, "http://mock", || 1010);
        station_pass(&m, &mock, "http://mock", || 1010);
        assert_eq!(mock.asked.borrow().len(), 2, "CONTROL: still due");
        // What is decided, is decided on what was just read.
        let order = RefCell::new(Vec::new());
        let sent = ask(
            &Mutex::new(false),
            |on| {
                *on.lock().unwrap() = true;
                true
            },
            |on| on.then(|| order.borrow_mut().push("due")),
            |_, ()| order.borrow_mut().push("sent"),
        );
        assert!(sent.is_some());
        assert_eq!(*order.borrow(), ["due", "sent"]);
    }

    /// Turned off and on again while a request was out (its thread waits for the reply, another
    /// reads the settings): the reply is dropped, and its 429 still holds the next request.
    #[test]
    fn a_429_holds_though_the_network_was_off_and_on_again_meanwhile() {
        for (status, asks) in [(429, false), (200, true)] {
            let mut o = osn(false, true);
            hear(&mut o, 1000, &["K1ABC"]);
            assert!(o.score_request(1000).is_some());
            o.configure(ctx(false, false));
            o.configure(ctx(false, true));
            o.score_done(
                1010,
                Ok(Reply {
                    status,
                    body: REPLY.into(),
                    retry_after: (status == 429).then_some(600),
                }),
            );
            assert!(o.shown_scores(1010).is_empty(), "{status}: dropped");
            hear(&mut o, 1011, &["K1ABC"]);
            assert_eq!(o.score_request(1012).is_some(), asks, "{status}");
        }
    }

    // ---- step 3: the score client ----

    #[test]
    fn the_request_names_recent_stations_on_this_band_and_mode_most_recent_first() {
        let mut o = osn(false, true);
        hear(&mut o, 700, &["OLD1A"]); // more than five minutes before
        hear(&mut o, 1000, &["K1ABC"]);
        hear(&mut o, 1015, &["JA1XYZ"]);
        o.on_decoded(1020, "CQ G4AAA IO91", -3, "40m", "FT8"); // another band
        o.on_decoded(1020, "CQ G4BBB IO91", -3, "20m", "FT4"); // another mode
        o.on_decoded(1020, "CQ <...> IO91", -3, "20m", "FT8"); // not a call
        o.configure(Context {
            selected: Some("VK2ABC".into()), // never decoded here: left out
            ..ctx(false, true)
        });
        let v = body(&mut o, 1100);
        assert_eq!(
            v["targets"],
            serde_json::json!([
                {"call": "JA1XYZ", "snr": -10},
                {"call": "K1ABC", "snr": -10}
            ])
        );
        assert_eq!(
            (v["band"].as_str(), v["mode"].as_str()),
            (Some("20m"), Some("FT8"))
        );
    }

    #[test]
    fn at_most_a_hundred_targets_and_the_selected_station_is_not_repeated() {
        let mut o = osn(false, true);
        for i in 0..150u64 {
            o.on_decoded(1000 + i, &format!("CQ K{i}AB FN42"), -3, "20m", "FT8");
        }
        o.configure(Context {
            selected: Some("K149AB".into()),
            ..ctx(false, true)
        });
        let v = body(&mut o, 1200);
        let targets = v["targets"].as_array().unwrap();
        assert_eq!(targets.len(), MAX_TARGETS);
        assert_eq!(
            targets[0],
            serde_json::json!({"call": "K149AB", "snr": -3}),
            "the most recent first, and not added again"
        );
    }

    #[test]
    fn no_request_without_targets_a_known_band_or_an_ft_mode() {
        let mut o = osn(false, true);
        assert_eq!(o.score_request(1000), None, "nothing decoded");
        hear(&mut o, 1000, &["K1ABC"]);
        for c in [
            Context {
                band: None,
                ..ctx(false, true)
            },
            Context {
                mode: "JT65".into(),
                ..ctx(false, true)
            },
        ] {
            o.configure(c);
            assert_eq!(o.score_request(1000), None);
        }
        o.configure(ctx(false, true));
        assert!(o.score_request(1000).is_some(), "CONTROL");
    }

    #[test]
    fn keep_follows_taking_part() {
        for (take_part, show, keep) in [
            (true, false, true),
            (false, true, false),
            (true, true, true),
        ] {
            let mut o = osn(take_part, show);
            hear(&mut o, 1000, &["K1ABC"]);
            assert_eq!(body(&mut o, 1000)["keep"], keep, "{take_part} {show}");
        }
    }

    #[test]
    fn one_request_a_minute_and_one_in_flight() {
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        assert!(o.score_request(1000).is_some());
        assert_eq!(o.score_request(1100), None, "one in flight");
        o.score_done(1001, ok(REPLY));
        hear(&mut o, 1030, &["K1ABC"]);
        assert_eq!(o.score_request(1060), None, "a minute after the reply");
        assert!(o.score_request(1061).is_some());
    }

    #[test]
    fn backoff_runs_one_two_four_eight_then_ten_minutes_and_resets_on_success() {
        let mock = Mock::answering(vec![
            Err("unreachable".into()),
            Ok(Reply {
                status: 503,
                ..Default::default()
            }),
            Ok(Reply {
                status: 404,
                ..Default::default()
            }),
            ok("not json"),
            Err("timeout".into()),
            Err("timeout".into()),
            ok(REPLY),
            Err("x".into()),
        ]);
        let m = Mutex::new(osn(false, true));
        let mut now = 1000;
        let mut gaps = Vec::new();
        let mut last = None;
        while now < 1000 + 3 * 3600 && mock.asked.borrow().len() < 8 {
            hear(&mut lock(&m), now, &["K1ABC"]);
            let before = mock.asked.borrow().len();
            score_pass(&m, &mock, "http://mock", || now);
            if mock.asked.borrow().len() > before {
                if let Some(l) = last {
                    gaps.push(now - l);
                }
                last = Some(now);
            }
            now += 1;
        }
        assert_eq!(gaps, [120, 240, 480, 600, 600, 600, 60]);
    }

    #[test]
    fn scores_are_held_by_base_call_and_band_and_hidden_ones_never_reach_the_display() {
        let mut o = osn(true, true);
        // Both asked about: a reply is taken only for the stations its request named.
        hear(&mut o, 1000, &["K1ABC", "JA1XYZ/P", "DL1AAA"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        assert_eq!(
            o.shown_scores(1000),
            [ShownScore {
                call: "K1ABC".into(),
                band: "20m".into(),
                mode: "FT8".into(),
                p: 0.62,
                until: 1120
            }],
            "JA1XYZ's score is hidden and DL1AAA has none: neither is there"
        );
        assert_eq!(
            o.held_score("K1ABC/P", "20m", "FT8", 1000),
            Some(Score {
                p: 0.62,
                shown: true
            })
        );
        assert_eq!(
            o.held_score("K1ABC", "40m", "FT8", 1000),
            None,
            "not on another band"
        );
        assert_eq!(
            o.held_score("JA1XYZ", "20m", "FT8", 1000),
            Some(Score {
                p: 0.3,
                shown: false
            }),
            "a hidden score is held, for the record"
        );
        assert_eq!(o.held_score("DL1AAA", "20m", "FT8", 1000), None);
        assert_eq!(
            o.attribution(),
            "Data from PSK Reporter by Philip Gladstone."
        );
        // With "Show scores" off nothing is displayed and every record says unseen.
        o.configure(ctx(true, false));
        assert!(o.shown_scores(1000).is_empty());
        assert_eq!(o.attribution(), "");
        assert_eq!(
            o.held_score("K1ABC", "20m", "FT8", 1000),
            Some(Score {
                p: 0.62,
                shown: false
            })
        );
    }

    /// A score is for the mode it was asked in (the network's decision 122): FT8 and FT4 decode far
    /// weaker signals than CW or phone, so once the mode leaves them nothing held is shown.
    #[test]
    fn held_scores_are_forgotten_when_the_mode_leaves_ft8_and_ft4() {
        for mode in ["CW", "SSB", "RTTY"] {
            let mut o = osn(true, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(1000, ok(REPLY));
            assert_eq!(o.shown_scores(1000).len(), 1, "CONTROL: held in FT8");
            o.configure(Context {
                mode: mode.into(),
                ..ctx(true, true)
            });
            assert!(o.shown_scores(1001).is_empty(), "{mode}");
            assert_eq!(o.held_score("K1ABC", "20m", "FT8", 1001), None, "{mode}");
            o.configure(ctx(true, true));
            assert!(
                o.shown_scores(1002).is_empty(),
                "{mode}: not back on returning to FT8"
            );
        }
    }

    /// A score is for the band AND mode it was asked in: an FT8 score is never carried by an FT4
    /// call, and the display layer is told which mode each shown score is for.
    #[test]
    fn a_score_is_held_for_the_mode_it_was_asked_in() {
        let call_in = |o: &mut Osn, mode: &str| -> Option<serde_json::Value> {
            o.on_keyed(1010, "K1ABC W9XYZ EN52", "20m", mode);
            o.on_keyed(1040, "K1ABC W9XYZ R-12", "20m", mode);
            o.on_logged(1070, "K1ABC", "20m", mode);
            let lines = o.tick(1100);
            lines.first().map(|l| serde_json::from_str(l).unwrap())
        };
        let scored = || {
            let mut o = osn(true, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(1000, ok(REPLY));
            o
        };
        let mut o = scored();
        o.configure(Context {
            mode: "FT4".into(),
            ..ctx(true, true)
        });
        // An FT8 request backs no FT4 call, so the FT4 call makes no record at all, and no
        // record can carry the FT8 score.
        assert_eq!(
            call_in(&mut o, "FT4"),
            None,
            "an FT8 score is not an FT4 call's"
        );
        // CONTROL: the same call in FT8 carries it.
        let mut o = scored();
        let r = call_in(&mut o, "FT8").expect("an FT8 call after an FT8 request is kept");
        assert_eq!(
            (&r["p"], &r["shown"]),
            (&serde_json::json!(0.62), &serde_json::json!(true))
        );
        let shown = serde_json::to_value(o.shown_scores(1100)).unwrap();
        assert_eq!(shown[0]["mode"], "FT8", "the display is told the mode");
    }

    /// An FT8 score still held for a station never attaches to that station's FT4 call, even
    /// when an FT4 request of its own backs the call: the hold is looked up by mode, not by
    /// station and band alone.
    #[test]
    fn an_ft8_score_never_rides_an_ft4_call_its_own_request_backs() {
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        o.configure(Context {
            mode: "FT4".into(),
            ..ctx(true, true)
        });
        o.on_decoded(1065, "CQ K1ABC FN42", -10, "20m", "FT4");
        let v = body(&mut o, 1070);
        assert!(v["targets"].to_string().contains("K1ABC"), "{v}");
        o.score_done(
            1070,
            ok(&REPLY.replace(r#"{"call":"K1ABC","p":0.62,"show":true},"#, "")),
        );
        o.on_keyed(1080, "K1ABC W9XYZ EN52", "20m", "FT4");
        o.on_keyed(1110, "K1ABC W9XYZ R-12", "20m", "FT4");
        o.on_logged(1140, "K1ABC", "20m", "FT4");
        let lines = o.tick(1170);
        let r: serde_json::Value = serde_json::from_str(lines.first().expect("kept")).unwrap();
        assert_eq!(
            (&r["mode"], &r["p"], &r["shown"]),
            (
                &serde_json::json!("FT4"),
                &serde_json::Value::Null,
                &serde_json::Value::Null
            ),
            "an FT8 score is not an FT4 call's"
        );
    }

    /// The station a slashed callsign names is the network's own base (`osn-outcome` 0.2.1): the
    /// longest part shaped as an amateur callsign, the later on a tie, so a prefix never wins.
    #[test]
    fn the_base_callsign_is_the_networks_own() {
        for (call, base) in [
            ("VE3/K1A", "K1A"),
            ("VK9X/W1AW", "W1AW"),
            ("KH6/K4X", "K4X"),
            ("K1A/QRPP", "K1A"),
            ("K1ABC/P", "K1ABC"),
            ("DL/G4ABC/P", "G4ABC"),
        ] {
            assert_eq!(base_call(call), base, "{call}");
        }
    }

    #[test]
    fn scores_expire_at_their_ttl() {
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        assert_eq!(o.shown_scores(1119).len(), 1);
        assert!(o.shown_scores(1120).is_empty(), "ttl 120 s from the reply");
        assert_eq!(o.held_score("K1ABC", "20m", "FT8", 1120), None);
        o.tick(1120);
        assert!(o.held.is_empty(), "and forgotten");
    }

    #[test]
    fn a_reply_after_switching_off_is_dropped_and_off_forgets_everything() {
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.configure(ctx(false, false));
        o.score_done(1001, ok(REPLY));
        o.configure(ctx(false, true));
        assert!(o.shown_scores(1001).is_empty());
        assert!(o.heard.is_empty() && o.replies.is_empty());
    }

    // ---- step 5: which records are kept ----

    /// Two overs to K1ABC from `t`, logged, settled at `t + 100`.
    fn a_call(o: &mut Osn, t: u64) -> Vec<String> {
        o.on_keyed(t, "K1ABC W9XYZ EN52", "20m", "FT8");
        o.on_keyed(t + 30, "K1ABC W9XYZ R-12", "20m", "FT8");
        o.on_logged(t + 90, "K1ABC", "20m", "FT8");
        o.tick(t + 100)
    }

    fn reply_at(o: &mut Osn, now: u64) {
        hear(o, now, &["K1ABC"]);
        o.score_request(now).expect("due");
        o.score_done(now, ok(REPLY));
    }

    #[test]
    fn a_call_record_needs_a_score_reply_in_the_180_seconds_before_it() {
        let mut o = osn(true, false);
        assert!(a_call(&mut o, 1000).is_empty(), "no reply at all");
        let mut o = osn(true, false);
        reply_at(&mut o, 1000);
        assert_eq!(
            a_call(&mut o, 1181).len(),
            0,
            "181 s after the reply: too old"
        );
        let mut o = osn(true, false);
        reply_at(&mut o, 1000);
        let lines = a_call(&mut o, 1180);
        assert_eq!(lines.len(), 1, "180 s after the reply");
        // Fresh enough to keep, though the score itself (ttl 120 s) had expired by then.
        assert!(
            lines[0].contains(r#""p":null,"shown":null"#),
            "{}",
            lines[0]
        );
        let mut o = osn(true, false);
        reply_at(&mut o, 1000);
        assert!(
            a_call(&mut o, 990).is_empty(),
            "a reply after the call does not count"
        );
    }

    #[test]
    fn a_failed_reply_does_not_count_as_fresh() {
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, Err("unreachable".into()));
        assert!(a_call(&mut o, 1010).is_empty());
    }

    #[test]
    fn nothing_is_kept_without_taking_part() {
        let mut o = osn(false, true);
        reply_at(&mut o, 1000);
        assert!(
            a_call(&mut o, 1010).is_empty(),
            "show scores alone writes nothing"
        );
        let mut o = osn(true, false);
        reply_at(&mut o, 1000);
        assert_eq!(a_call(&mut o, 1010).len(), 1, "CONTROL: taking part");
    }

    #[test]
    fn the_outbox_line_is_the_librarys_own_serialisation() {
        let mut o = osn(true, true);
        reply_at(&mut o, 1000);
        o.on_decoded(1001, "CQ K1ABC FN42", -12, "20m", "FT8");
        let lines = a_call(&mut o, 1011);
        assert_eq!(
            lines,
            [
                r#"{"kind":"call","v":1,"call":"W9XYZ","app":"nexus/1.2.3","t":1011,"band":"20m","mode":"FT8","me":"EN52","dx":"K1ABC","snr":-12,"snrAge":10,"ntx":2,"init":"me","p":0.62,"shown":true,"ok":true,"logged":true}"#
            ]
        );
    }

    #[test]
    fn a_new_callsign_or_locator_makes_a_new_tracker_and_off_drops_it() {
        let mut o = osn(true, false);
        reply_at(&mut o, 1000);
        o.on_keyed(1010, "K1ABC W9XYZ EN52", "20m", "FT8");
        o.on_keyed(1040, "K1ABC W9XYZ R-12", "20m", "FT8");
        o.configure(Context {
            grid: "EN53".into(),
            ..ctx(true, false)
        });
        assert!(
            o.tick(5000).is_empty(),
            "the open attempt was lost with the old tracker"
        );
        o.configure(ctx(false, false));
        assert!(o.outcomes.is_none());
    }

    // ---- step 6: offline ----

    #[test]
    fn a_failed_score_request_while_taking_part_says_calls_make_no_record() {
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, Err("dns".into()));
        assert_eq!(
            o.status_line(),
            "Could not reach the server. Calls made now make no record; trying again in 2 minutes"
        );
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(
            1000,
            Ok(Reply {
                status: 503,
                ..Default::default()
            }),
        );
        assert_eq!(
            o.status_line(),
            "The server answered 503. Calls made now make no record; trying again in 2 minutes"
        );
        // CONTROL: scores only, no records: nothing to say about records.
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, Err("dns".into()));
        assert_eq!(
            o.status_line(),
            "Could not reach the server; trying again in 2 minutes"
        );
    }

    #[test]
    fn one_status_line_and_one_log_line_per_change_of_state() {
        let mut o = osn(false, true);
        assert_eq!(o.take_log_line(), None);
        for now in [1000, 1200, 1500] {
            hear(&mut o, now, &["K1ABC"]);
            o.score_request(now).unwrap();
            o.score_done(now, Err("dns".into()));
        }
        assert_eq!(
            o.status_line(),
            "Could not reach the server; trying again in 8 minutes"
        );
        assert_eq!(o.status_at(), None, "a line with no time names no moment");
        assert_eq!(
            o.take_log_line().as_deref(),
            Some("the Open Spotting Network server cannot be reached; backing off")
        );
        assert_eq!(o.take_log_line(), None, "three failures, one line");
        reply_at(&mut o, 2000);
        assert_eq!(o.status_line(), "Scores received 00:33 UTC");
        assert_eq!(
            o.status_at(),
            Some(2000),
            "the moment its time is, for both clocks"
        );
        assert_eq!(
            o.take_log_line().as_deref(),
            Some("the Open Spotting Network server is answering")
        );
        assert_eq!(o.take_log_line(), None);
    }

    // ---- step 7: band changes are not recorded ----

    /// Nexus makes no record of a band change: one the shared library settles is not kept,
    /// whichever of the two switches is on. CONTROL: a call record beside it is.
    #[test]
    fn a_band_change_record_is_never_kept() {
        let mut library = ::osn_outcome::Tracker::new("W9XYZ", "EN52", "nexus/1.2.3");
        library.on_band_click(1000, "K1ABC", "17m", "FT8", "needed", "nearRx", None);
        let records = library.tick(1000 + ::osn_outcome::QSY_CONTACT_S);
        assert!(matches!(records[..], [Record::Qsy(_)]), "premise");
        for (take_part, show_scores) in [(true, true), (true, false), (false, true), (false, false)]
        {
            let o = osn(take_part, show_scores);
            assert!(!o.keeps(&records[0]), "{take_part} {show_scores}");
        }
        let mut o = osn(true, true);
        reply_at(&mut o, 1000);
        assert_eq!(a_call(&mut o, 1011).len(), 1, "CONTROL");
    }

    /// The owner's ruling: there is no cap. However many counted records the server has taken,
    /// records go on being written and `keep` goes on being asked for, while taking part.
    #[test]
    fn there_is_no_cap_on_records_or_keep() {
        let dir = std::env::temp_dir().join(format!("nexus-osn-nocap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let outbox = crate::osn_outbox::Outbox::new(&dir);
        // 150 counted records already accepted.
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(crate::osn_outbox::COUNT_NAME), "150").unwrap();
        let m = Mutex::new(osn(true, false));
        let mock = Mock::answering(vec![ok(REPLY), ok(r#"{"accepted":1,"refused":[]}"#)]);
        hear(&mut lock(&m), 1000, &["K1ABC"]);
        score_pass(&m, &mock, "http://mock", || 1000);
        let asked: serde_json::Value = serde_json::from_str(&mock.asked.borrow()[0].1).unwrap();
        assert_eq!(asked["keep"], true, "keep is still asked for past 100");
        let lines = a_call(&mut lock(&m), 1010);
        assert_eq!(lines.len(), 1, "a record is still written past 100");
        outbox.append(&lines).unwrap();
        crate::osn_outbox::upload_pass(&m, &outbox, &mock, "http://mock", || 1200);
        assert_eq!(mock.asked.borrow().len(), 2, "and sent");
        assert_eq!(
            outbox.counted_sent(),
            151,
            "the running count goes on, for display"
        );
        hear(&mut lock(&m), 1300, &["K1ABC"]);
        assert_eq!(body(&mut lock(&m), 1300)["keep"], true);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- station details ----

    fn yagi() -> StationFacts {
        StationFacts {
            power_w: Some(100.0),
            antenna: "3-el Yagi at 15 m".into(),
            antenna_kind: None,
            gain_dbi: 7.5,
            rotator: true,
        }
    }

    /// The antenna type chosen in the station profile is sent over the one read from the words,
    /// and is sent even with no antenna text (an empty note, which the server takes); not chosen,
    /// the kind is read from the words as before.
    #[test]
    fn a_chosen_antenna_type_is_sent_over_the_one_read_from_the_words() {
        let with = |text: &str, kind: Option<&'static str>, rotator: bool| {
            body_of(&StationFacts {
                antenna: text.into(),
                antenna_kind: kind,
                rotator,
                ..yagi()
            })["antenna"]
                .clone()
        };
        let a = with("Wire in the attic", Some("endfed"), false);
        assert_eq!(
            (a["kind"].as_str(), a["note"].as_str()),
            (Some("endfed"), Some("Wire in the attic"))
        );
        let a = with("", Some("dipole"), false);
        assert_eq!(
            (a["kind"].as_str(), a["note"].as_str()),
            (Some("dipole"), Some(""))
        );
        assert_eq!(
            with("Hex beam", None, false)["kind"],
            "yagi",
            "not chosen: from the words"
        );
        assert!(with("", None, false).is_null(), "neither: no antenna");
        // A beam with a rotator turns; a chosen vertical radiates all round.
        assert_eq!(with("", Some("yagi"), true)["direction"], "rotatable");
        assert!(with("", Some("yagi"), false)["direction"].is_null());
        assert_eq!(
            with("Hex beam", Some("vertical"), true)["direction"],
            "omni"
        );
    }

    /// The facts take the active profile's chosen type only when it is one of the server's kinds:
    /// a hand-edited file naming anything else falls back to the words.
    #[test]
    fn the_facts_take_the_active_profiles_chosen_type_when_it_is_a_server_kind() {
        let mut s = crate::settings::Settings {
            mycall: "W9XYZ".into(),
            mygrid: "EN52".into(),
            ..Default::default()
        };
        s.ensure_station_profiles();
        s.station_profiles[0].antenna = "Hex beam".into();
        assert_eq!(
            StationFacts::from_settings(&s).antenna_kind,
            None,
            "not chosen"
        );
        s.station_profiles[0].antenna_kind = "loop".into();
        assert_eq!(StationFacts::from_settings(&s).antenna_kind, Some("loop"));
        s.station_profiles[0].antenna_kind = "beam".into();
        assert_eq!(
            StationFacts::from_settings(&s).antenna_kind,
            None,
            "not a server kind"
        );
    }

    /// The antenna type and the gain Nexus fills in for it (the setup wizard's first page) are for
    /// the predictions: the trial is sent byte for byte what it was sent without them.
    #[test]
    fn the_wizards_antenna_answers_are_never_sent() {
        let mut s = crate::settings::Settings {
            mycall: "W9XYZ".into(),
            mygrid: "EN52".into(),
            ..Default::default()
        };
        for profile in [false, true] {
            if profile {
                s.ensure_station_profiles();
                s.station_profiles[0].antenna = "Hex beam".into();
            }
            let before = station_preview(&s, "nexus/test").expect("a call and a grid");
            let mut answered = s.clone();
            answered.antenna_kind = "dipole".into();
            answered.ant_type_gain_dbi = 2.15;
            answered.ant_gain_answered = true;
            assert_eq!(
                answered.prediction_gain_dbi(),
                2.15,
                "the predictions count it"
            );
            let after = station_preview(&answered, "nexus/test").expect("still a call and a grid");
            assert_eq!(after, before, "profile: {profile}");
            // A gain typed in the old RX box: the predictions use it, and it is not sent as TX.
            let mut rx_only = s.clone();
            rx_only.ant_rx_gain_dbi = 6.0;
            assert_eq!(rx_only.prediction_gain_dbi(), 6.0);
            let after = station_preview(&rx_only, "nexus/test").expect("still a call and a grid");
            assert_eq!(after, before, "the RX gain, profile: {profile}");
            // CONTROL: a gain the operator typed is sent, as before, once an antenna is described.
            answered.ant_tx_gain_dbi = 6.0;
            let typed = station_preview(&answered, "nexus/test").expect("a body");
            assert_eq!(typed != before, profile);
        }
    }

    /// 0 dBi is "not given" whatever the antenna type, chosen or read from the words.
    #[test]
    fn zero_dbi_is_not_given_with_a_chosen_type_too() {
        let facts = StationFacts {
            antenna_kind: Some("vertical"),
            gain_dbi: 0.0,
            ..yagi()
        };
        assert!(body_of(&facts)["antenna"]["gainDbi"].is_null());
    }

    fn body_of(facts: &StationFacts) -> serde_json::Value {
        serde_json::from_str(&station_body("W9XYZ", "EN52wa", APP, facts).expect("a body")).unwrap()
    }

    #[test]
    fn station_details_come_from_what_nexus_already_holds_in_the_reference_clients_shape() {
        assert_eq!(
            station_body(" w9xyz ", "EN52wa", APP, &yagi()).as_deref(),
            Some(
                r#"{"v":1,"call":"W9XYZ","powerW":100.0,"antenna":{"kind":"yagi","note":"3-el Yagi at 15 m","heightM":null,"direction":"rotatable","gainDbi":7.5,"mount":null,"radials":null},"grid":"EN52","app":"nexus/1.2.3"}"#
            )
        );
        // Nothing held: every field still there, null, as the reference client sends it.
        assert_eq!(
            station_body("W9XYZ", "EN52", APP, &StationFacts::default()).as_deref(),
            Some(
                r#"{"v":1,"call":"W9XYZ","powerW":null,"antenna":null,"grid":"EN52","app":"nexus/1.2.3"}"#
            )
        );
        assert_eq!(station_body("NOCALL", "EN52", APP, &yagi()), None);
        assert_eq!(station_body("W9XYZ", "EN5", APP, &yagi()), None);
    }

    #[test]
    fn the_antenna_kind_is_read_from_the_words_and_never_guessed() {
        for (text, kind) in [
            ("Dipole at 10 m", "dipole"),
            ("Inverted-V for 40", "dipole"),
            ("OCF dipole", "dipole"),
            ("G5RV", "dipole"),
            ("two dipoles", "dipole"),
            ("Hustler 6BTV vertical", "vertical"),
            ("1/4 wave ground plane", "vertical"),
            ("3-el Yagi", "yagi"),
            ("Hex beam", "yagi"),
            ("Moxon", "yagi"),
            ("80 m delta loop", "loop"),
            ("Skyloop", "loop"),
            ("Magnetic loop", "magloop"),
            ("MFJ mag loop", "magloop"),
            ("End-fed half wave", "endfed"),
            ("EFHW-8010", "endfed"),
            // None named, or more than one: "other", with the words in the note.
            ("Wire in the attic", "other"),
            ("Yagi + dipole for 40", "other"),
            ("EFHW sloping as a vertical", "other"),
            // A word inside another word names nothing.
            ("Beamwidth tester", "other"),
            ("Dipolex", "other"),
        ] {
            assert_eq!(antenna_kind(text), kind, "{text}");
            assert!(ANTENNA_KINDS.contains(&antenna_kind(text)));
        }
    }

    #[test]
    fn what_nexus_does_not_hold_or_the_server_would_refuse_is_left_out() {
        let with = |f: fn(&mut StationFacts)| {
            let mut facts = yagi();
            f(&mut facts);
            body_of(&facts)
        };
        for power in [0.0, 0.001, 2000.5, 5000.0, f64::NAN, -10.0] {
            let mut facts = yagi();
            facts.power_w = Some(power);
            assert!(body_of(&facts)["powerW"].is_null(), "{power}");
        }
        assert_eq!(with(|f| f.power_w = Some(0.01))["powerW"], 0.01);
        assert_eq!(with(|f| f.power_w = Some(2000.0))["powerW"], 2000.0);
        // 0 dBi is the propagation engine's untouched default: it says nothing.
        assert!(with(|f| f.gain_dbi = 0.0)["antenna"]["gainDbi"].is_null());
        assert!(with(|f| f.gain_dbi = 41.0)["antenna"]["gainDbi"].is_null());
        assert_eq!(with(|f| f.gain_dbi = -3.0)["antenna"]["gainDbi"], -3.0);
        assert!(with(|f| f.antenna = "   ".into())["antenna"].is_null());
        // Direction: a vertical radiates all round; a beam turns when the radio has a rotator;
        // otherwise Nexus does not know, so it says nothing.
        assert_eq!(
            with(|f| {
                f.antenna = "vertical".into();
                f.rotator = false
            })["antenna"]["direction"],
            "omni"
        );
        assert!(with(|f| f.rotator = false)["antenna"]["direction"].is_null());
        assert_eq!(
            with(|f| f.antenna = "attic wire".into())["antenna"]["direction"],
            "rotatable"
        );
        assert!(with(|f| f.antenna = "dipole".into())["antenna"]["direction"].is_null());
        // Height, mounting and radials: Nexus does not hold them.
        let a = &body_of(&yagi())["antenna"];
        assert!(a["heightM"].is_null() && a["mount"].is_null() && a["radials"].is_null());
    }

    #[test]
    fn the_note_is_one_line_the_server_takes_and_at_most_80_of_its_units() {
        let note = |text: &str| {
            let mut facts = yagi();
            facts.antenna = text.into();
            body_of(&facts)["antenna"]["note"]
                .as_str()
                .unwrap()
                .to_string()
        };
        assert_eq!(note("  Dipole\tat 10 m\n"), "Dipole at 10 m");
        // Characters that are not drawn, or change how text is drawn, are dropped.
        assert_eq!(note("a\u{200b}b\u{202e}c\u{2066}d"), "abcd");
        assert_eq!(
            note("Draht, 20 m über Grund, 45°"),
            "Draht, 20 m über Grund, 45°"
        );
        assert_eq!(
            note("loop \u{2603}"),
            "loop",
            "a symbol Nexus cannot place is dropped"
        );
        assert_eq!(note("アンテナ 20m ñ"), "アンテナ 20m ñ");
        assert_eq!(note(&"x".repeat(100)).len(), NOTE_MAX);
        // Counted as the server counts: a character outside the basic plane is two units.
        let long = format!("{}{}", "x".repeat(79), "\u{1d400}");
        assert_eq!(note(&long), "x".repeat(79));
    }

    #[test]
    fn station_facts_are_read_from_station_power_the_active_profiles_antenna_gain_and_rotator() {
        let mut s = crate::settings::Settings {
            mycall: "W9XYZ".into(),
            mygrid: "EN52wa".into(),
            station_power_w: Some(50.0),
            ant_tx_gain_dbi: 2.1,
            ..Default::default()
        };
        assert_eq!(
            StationFacts::from_settings(&s),
            StationFacts {
                power_w: Some(50.0),
                antenna: String::new(),
                antenna_kind: None,
                gain_dbi: 2.1,
                rotator: false
            },
            "no profiles: no antenna"
        );
        s.ensure_station_profiles();
        s.station_profiles.push(crate::settings::StationProfile {
            id: "p1".into(),
            name: "Portable".into(),
            antenna: "EFHW".into(),
            ..Default::default()
        });
        s.station_profiles[0].antenna = "Hex beam".into();
        assert_eq!(
            StationFacts::from_settings(&s).antenna,
            "Hex beam",
            "Home's"
        );
        s.active_station_profile = "p1".into();
        assert_eq!(
            StationFacts::from_settings(&s).antenna,
            "EFHW",
            "the active one's"
        );
        s.rotator_model = 202;
        assert!(StationFacts::from_settings(&s).rotator);
        s.rotator_model = 0;
        s.rotator_host = "127.0.0.1:4533".into();
        assert!(StationFacts::from_settings(&s).rotator);
        assert_eq!(
            station_preview(&s, APP),
            station_body("W9XYZ", "EN52", APP, &StationFacts::from_settings(&s)),
            "the preview is the body"
        );
    }

    /// A trial client taking part, with `facts`.
    fn describing(facts: StationFacts) -> Osn {
        let mut o = Osn::new("1.2.3");
        o.configure(Context {
            station: facts,
            ..ctx(true, false)
        });
        o
    }

    fn status(status: u16) -> Result<Reply, String> {
        Ok(Reply {
            status,
            ..Default::default()
        })
    }

    #[test]
    fn station_details_go_only_while_taking_part_once_per_change_and_no_faster_than_five_minutes() {
        let mut o = describing(yagi());
        let first = o
            .station_request(1000)
            .expect("due at once while taking part");
        assert_eq!(
            Some(first.clone()),
            station_body("W9XYZ", "EN52", APP, &yagi())
        );
        assert_eq!(o.station_request(1001), None, "one in flight");
        o.station_done(1000, status(204));
        assert_eq!(o.station_request(5000), None, "the server has these");
        // The operator changes the station power in Settings.
        let mut more = yagi();
        more.power_w = Some(400.0);
        o.configure(Context {
            station: more,
            ..ctx(true, false)
        });
        assert_eq!(
            o.station_request(5000)
                .as_deref()
                .map(|b| b.contains("400.0")),
            Some(true)
        );
        o.station_done(5000, status(204));
        let mut less = yagi();
        less.power_w = Some(5.0);
        o.configure(Context {
            station: less,
            ..ctx(true, false)
        });
        assert_eq!(o.station_request(5299), None, "five minutes since the last");
        assert!(o.station_request(5300).is_some());
        // The worker always takes the reply of a post it made (a switch-off leaves it in flight).
        o.station_done(5300, status(204));
        // Not taking part: never.
        {
            let mut o = Osn::new("1.2.3");
            o.configure(Context {
                station: yagi(),
                ..ctx(false, true)
            });
            for now in [0, 1000, 100_000] {
                assert_eq!(o.station_request(now), None);
            }
        }
        // Off, then on again: the details go again, once.
        o.configure(ctx(false, false));
        o.configure(Context {
            station: yagi(),
            ..ctx(true, false)
        });
        assert!(o.station_request(6000).is_some());
    }

    #[test]
    fn refused_or_failed_details_are_not_sent_again_until_they_change() {
        let mut o = describing(yagi());
        o.station_request(1000).unwrap();
        o.station_done(1000, status(400));
        assert_eq!(
            o.status_line(),
            "The server refused the station details (400); they are sent again only once they change"
        );
        assert_eq!(
            o.take_log_line().as_deref(),
            Some("the Open Spotting Network server answered 400")
        );
        assert_eq!(
            o.station_request(100_000),
            None,
            "the same details again: never"
        );
        o.configure(Context {
            station: StationFacts::default(),
            ..ctx(true, false)
        });
        assert!(o.station_request(100_000).is_some(), "changed: sent");
        // No reply, 429 or 5xx: quietly, and not on a timer (the public guide's Task E): changed
        // details go, no sooner than five minutes after the last attempt.
        for failure in [Err("unreachable".to_string()), status(404), status(503)] {
            let mut o = describing(yagi());
            o.station_request(1000).unwrap();
            o.station_done(1000, failure);
            assert_eq!(
                o.status_line(),
                "",
                "the score requests say whether the server is there"
            );
            assert_eq!(o.station_request(100_000), None, "the same details: never");
            o.configure(Context {
                station: StationFacts::default(),
                ..ctx(true, false)
            });
            assert_eq!(o.station_request(1299), None, "five minutes after the last");
            assert!(o.station_request(1300).is_some(), "changed: sent");
        }
        // A reply after switching off is dropped and changes nothing.
        let mut o = describing(yagi());
        o.station_request(1000).unwrap();
        o.configure(ctx(false, false));
        o.station_done(1000, status(400));
        assert_eq!(o.status_line(), "");
    }

    #[test]
    fn the_station_pass_posts_the_body_to_the_station_route_and_off_posts_nothing() {
        let mock = Mock::answering(vec![status(204)]);
        let m = Mutex::new(describing(yagi()));
        station_pass(&m, &mock, "http://mock", || 1000);
        station_pass(&m, &mock, "http://mock", || 2000);
        let asked = mock.asked.borrow().clone();
        assert_eq!(
            asked,
            [(
                "http://mock/v0/station".to_string(),
                station_body("W9XYZ", "EN52", APP, &yagi()).unwrap()
            )]
        );
        let mock = Mock::default();
        let m = Mutex::new(osn(false, false));
        lock(&m).configure(Context {
            station: yagi(),
            ..ctx(false, false)
        });
        station_pass(&m, &mock, "http://mock", || 1000);
        assert!(mock.asked.borrow().is_empty());
    }

    #[test]
    fn a_callsign_the_server_would_refuse_turns_the_trial_off() {
        // The server takes a sender's call of 3 to 11 characters; a longer one would have every
        // request refused. Nexus's own callsign rule stops at 10, so none is ever made: this holds
        // that down if the rule is ever widened.
        assert_eq!(my_identity("VP2E/W9XYZ/P", "EN52"), None);
        assert_eq!(
            my_identity("VP2E/W9XYZ", "EN52"),
            Some(("VP2E/W9XYZ".into(), "EN52".into()))
        );
    }

    // ---- what a reply may do ----

    /// A reply naming `ttl` and the one score K1ABC 0.62 (shown).
    fn lasting(ttl: &str) -> String {
        format!(
            r#"{{"v":1,"asOf":1,"ttl":{ttl},"me":null,"scores":[{{"call":"K1ABC","p":0.62,"show":true}}],"attribution":"a"}}"#
        )
    }

    /// The server's `ttl` is capped at [`MAX_TTL_S`]: a reply cannot keep a chip on screen
    /// beyond it, and a huge one cannot overflow the expiry.
    #[test]
    fn a_replys_ttl_is_capped_at_an_hour_and_cannot_overflow() {
        for ttl in [&u64::MAX.to_string(), "1000000000"] {
            let mut o = osn(false, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(1000, ok(&lasting(ttl)));
            let until: Vec<u64> = o.shown_scores(1000).iter().map(|s| s.until).collect();
            assert_eq!(until, [1000 + MAX_TTL_S], "ttl {ttl}");
            o.tick(1000 + MAX_TTL_S);
            assert!(o.held.is_empty(), "forgotten at the cap, ttl {ttl}");
        }
        // CONTROL: a ttl inside the cap is the server's.
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(&lasting("120")));
        assert_eq!(o.shown_scores(1000)[0].until, 1120);
    }

    /// Only the stations the request asked about are taken from its reply: an entry for any
    /// other station neither adds a score nor removes one held.
    #[test]
    fn a_reply_is_taken_only_for_the_calls_the_request_asked_about() {
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC", "JA1XYZ"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        assert!(
            o.held_score("JA1XYZ", "20m", "FT8", 1000).is_some(),
            "asked: held"
        );
        // Now only K1ABC/P is asked about; the reply also names two stations nobody asked about,
        // one with a score and one with none.
        o.heard.clear();
        hear(&mut o, 1100, &["K1ABC/P"]);
        let asked = body(&mut o, 1100);
        assert_eq!(
            asked["targets"],
            serde_json::json!([{"call": "K1ABC/P", "snr": -10}])
        );
        o.score_done(
            1100,
            ok(r#"{"v":1,"asOf":1,"ttl":120,"me":null,"scores":[
                {"call":"K1ABC/P","p":0.7,"show":true},
                {"call":"Z9ZZZ","p":0.9,"show":true},
                {"call":"JA1XYZ","p":null,"show":false}],"attribution":"a"}"#),
        );
        assert_eq!(
            o.shown_scores(1100)
                .iter()
                .map(|s| (s.call.as_str(), s.p))
                .collect::<Vec<_>>(),
            [("K1ABC", 0.7)],
            "the asked station by its base call; the unasked one is not taken"
        );
        assert_eq!(o.held_score("Z9ZZZ", "20m", "FT8", 1100), None);
        assert_eq!(
            o.held_score("JA1XYZ", "20m", "FT8", 1100),
            Some(Score {
                p: 0.3,
                shown: false
            }),
            "an unasked 'no score' removes nothing held"
        );
    }

    /// A 429 whose `Retry-After` the shell read: no score request before it passes, however
    /// short the backoff, and never longer than [`MAX_RETRY_AFTER_S`].
    #[test]
    fn a_429s_retry_after_holds_the_score_requests() {
        for (after, wait) in [(1800, 1800), (u64::MAX, MAX_RETRY_AFTER_S), (30, 120)] {
            let mut o = osn(false, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(
                1000,
                Ok(Reply {
                    status: 429,
                    retry_after: Some(after),
                    ..Default::default()
                }),
            );
            hear(&mut o, 1000 + wait - 1, &["K1ABC"]);
            assert_eq!(o.score_request(1000 + wait - 1), None, "after {after}");
            assert!(o.score_request(1000 + wait).is_some(), "after {after}");
        }
        // The status line names the real wait.
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(
            1000,
            Ok(Reply {
                status: 429,
                retry_after: Some(1800),
                ..Default::default()
            }),
        );
        assert_eq!(
            o.status_line(),
            "The server answered 429; trying again in 30 minutes"
        );
    }

    // ---- an early score request when a call starts (the client guide's Task B) ----

    /// A minute's request at 1000 naming K1ABC, answered; then DL1AAA decoded at 1010 at -7 dB.
    /// The next request is not due until 1061.
    fn asked_then_heard_dl1aaa() -> Osn {
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        o.on_decoded(1010, "CQ DL1AAA JO62", -7, "20m", "FT8");
        o
    }

    /// The operator selects `call` to call (the DX call), as the worker reads it each pass.
    fn select(o: &mut Osn, call: &str) {
        o.configure(Context {
            selected: Some(call.into()),
            ..ctx(true, true)
        });
    }

    fn names(o: &mut Osn, now: u64, call: &str) -> bool {
        o.score_request(now)
            .is_some_and(|r| r.body.contains(&format!("\"{call}\"")))
    }

    #[test]
    fn calling_an_unscored_station_asks_at_once_with_it_among_the_targets() {
        let mut o = asked_then_heard_dl1aaa();
        assert_eq!(
            o.score_request(1030),
            None,
            "CONTROL: nothing due before a call starts"
        );
        select(&mut o, "DL1AAA");
        let v = body(&mut o, 1030);
        assert_eq!(
            v["targets"],
            serde_json::json!([{"call": "DL1AAA", "snr": -7}, {"call": "K1ABC", "snr": -10}])
        );
        assert_eq!(v["keep"], true);
        assert_eq!(
            v["grid"], "EN52",
            "the same four-character locator as every request"
        );
        // The next request follows the usual minute after its reply.
        o.score_done(1031, ok(REPLY));
        assert_eq!(o.score_request(1090), None);
        assert!(o.score_request(1091).is_some());
    }

    #[test]
    fn only_one_early_request_per_station() {
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "DL1AAA");
        assert!(names(&mut o, 1030, "DL1AAA"));
        o.score_done(1031, ok(REPLY));
        // A request on 40m, so the last request no longer names DL1AAA on 20m.
        o.configure(Context {
            band: Some("40m".into()),
            ..ctx(true, true)
        });
        o.on_decoded(1060, "CQ G4AAA IO91", -3, "40m", "FT8");
        assert!(o.score_request(1091).is_some());
        o.score_done(1091, ok(REPLY));
        o.configure(ctx(true, true));
        o.on_decoded(1100, "CQ DL1AAA JO62", -7, "20m", "FT8");
        // Selected again after calling CQ in between (nothing selected).
        select(&mut o, "DL1AAA");
        assert_eq!(o.score_request(1125), None, "DL1AAA had its early request");
        // CONTROL: another station in the same position gets one.
        o.on_decoded(1100, "CQ OH2BBB KP20", -7, "20m", "FT8");
        select(&mut o, "OH2BBB");
        assert!(names(&mut o, 1140, "OH2BBB"));
    }

    #[test]
    fn no_early_request_within_twenty_seconds_of_the_last_one() {
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "DL1AAA");
        assert_eq!(o.score_request(1019), None, "19 s after the last request");
        // The same station still selected is not a new call: its one request waits for the mark.
        select(&mut o, "DL1AAA");
        assert!(names(&mut o, 1020, "DL1AAA"));
        assert_eq!(o.score_request(1030), None, "one early request");
        // CONTROL: 20 s after is allowed.
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "DL1AAA");
        assert!(names(&mut o, 1020, "DL1AAA"));
    }

    /// The guide: "none sooner than 20 seconds after the request before it" is a wait, not a
    /// refusal. A call started inside the 20 s gap asks at the 20 s mark, with the station called
    /// first, and nothing before it.
    #[test]
    fn an_early_request_inside_the_twenty_second_gap_waits_for_the_twenty_second_mark() {
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "DL1AAA");
        for now in 1010..1020 {
            assert_eq!(o.score_request(now), None, "{now}: inside the 20 s gap");
        }
        let v = body(&mut o, 1020);
        assert_eq!(
            v["targets"][0],
            serde_json::json!({"call": "DL1AAA", "snr": -7})
        );
        // It was that station's one early request, and the next follows the usual minute.
        o.score_done(1021, ok(REPLY));
        select(&mut o, "K1ABC");
        select(&mut o, "DL1AAA");
        assert_eq!(o.score_request(1080), None);
        assert!(o.score_request(1081).is_some());
    }

    /// A station whose decode is recent now but too old by the 20 s mark cannot wait for the
    /// mark, and must not go now either: never two requests inside 20 s.
    #[test]
    fn an_early_request_whose_decode_ages_out_before_the_mark_never_goes_inside_the_gap() {
        // The last request, at 1000, was on FT4, so it did not name DL1AAA on FT8.
        let set_up = |decoded_at: u64| {
            let mut o = osn(true, true);
            o.configure(Context {
                mode: "FT4".into(),
                ..ctx(true, true)
            });
            o.on_decoded(1000, "CQ K1ABC FN42", -10, "20m", "FT4");
            o.on_decoded(decoded_at, "CQ DL1AAA JO62", -7, "20m", "FT8");
            o.score_request(1000).unwrap();
            o.score_done(1000, ok(REPLY));
            select(&mut o, "DL1AAA");
            o
        };
        // Decoded at 715: 295 s old at 1010, 305 s old at the 1020 mark.
        let mut o = set_up(715);
        for now in 1010..1060 {
            assert_eq!(o.score_request(now), None, "{now}");
        }
        // CONTROL: decoded at 725, still recent at the mark, it waits and goes then.
        let mut o = set_up(725);
        assert_eq!(o.score_request(1010), None);
        assert!(names(&mut o, 1020, "DL1AAA"));
    }

    /// A call that changes or ends before the 20 s mark: the waiting request is for the station
    /// selected then, or none; never for one no longer selected.
    #[test]
    fn a_waiting_early_request_is_for_the_call_current_at_the_twenty_second_mark() {
        // Changed to another station decoded here: the request is that one's.
        let mut o = asked_then_heard_dl1aaa();
        o.on_decoded(1012, "CQ OH2BBB KP20", -5, "20m", "FT8");
        select(&mut o, "DL1AAA");
        assert_eq!(o.score_request(1012), None);
        select(&mut o, "OH2BBB");
        assert_eq!(o.score_request(1015), None);
        let v = body(&mut o, 1020);
        assert_eq!(
            v["targets"][0],
            serde_json::json!({"call": "OH2BBB", "snr": -5})
        );
        o.score_done(1021, ok(REPLY));
        // The early request made was OH2BBB's, not DL1AAA's.
        assert!(o.asked_early.contains("OH2BBB") && !o.asked_early.contains("DL1AAA"));

        // Ended (nothing selected), changed to a station not decoded here, or to one the last
        // request named: no early request at all; the minute's request comes as usual.
        for now_selected in [None, Some("VK2ABC"), Some("K1ABC")] {
            let mut o = asked_then_heard_dl1aaa();
            select(&mut o, "DL1AAA");
            assert_eq!(o.score_request(1012), None);
            o.configure(Context {
                selected: now_selected.map(Into::into),
                ..ctx(true, true)
            });
            for now in 1015..1060 {
                assert_eq!(o.score_request(now), None, "{now_selected:?} at {now}");
            }
            assert!(o.score_request(1060).is_some(), "{now_selected:?}");
        }

        // Switched off (or a contest starts) before the mark, and back on with the same call
        // under way: nothing early.
        let contest = effective(|s| s.fd_active = true, false);
        for switches in [Switches::default(), contest] {
            let mut o = asked_then_heard_dl1aaa();
            select(&mut o, "DL1AAA");
            assert_eq!(o.score_request(1012), None);
            o.configure(Context {
                switches,
                selected: Some("DL1AAA".into()),
                ..ctx(true, true)
            });
            assert_eq!(o.score_request(1020), None, "{switches:?}");
            o.configure(Context {
                selected: Some("DL1AAA".into()),
                ..ctx(true, true)
            });
            hear(&mut o, 1025, &["K1ABC"]);
            o.on_decoded(1025, "CQ DL1AAA JO62", -7, "20m", "FT8");
            assert_eq!(o.early, None, "{switches:?}");
        }
    }

    #[test]
    fn no_early_request_while_a_retry_after_or_a_failures_wait_runs() {
        for (failure, what) in [
            (
                Ok(Reply {
                    status: 429,
                    retry_after: Some(1800),
                    ..Default::default()
                }),
                "a 429",
            ),
            (Err("no network".to_string()), "no reply"),
        ] {
            let mut o = osn(true, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(1000, failure);
            o.on_decoded(1100, "CQ DL1AAA JO62", -7, "20m", "FT8");
            select(&mut o, "DL1AAA");
            assert_eq!(o.score_request(1110), None, "{what}");
            assert_eq!(o.score_request(1111), None, "{what}");
        }
        // CONTROL: the same after a 200.
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        o.on_decoded(1030, "CQ DL1AAA JO62", -7, "20m", "FT8");
        select(&mut o, "DL1AAA");
        assert!(names(&mut o, 1040, "DL1AAA"));
    }

    #[test]
    fn no_early_request_for_a_station_not_decoded_on_this_band_and_mode_in_five_minutes() {
        // Decoded on another band, and in another mode.
        for (band, mode) in [("40m", "FT8"), ("20m", "FT4")] {
            let mut o = osn(true, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(1000, ok(REPLY));
            o.on_decoded(1010, "CQ DL1AAA JO62", -7, band, mode);
            select(&mut o, "DL1AAA");
            assert_eq!(o.score_request(1030), None, "{band} {mode}");
        }
        // Decoded more than five minutes ago, so no request since has named it.
        for (keyed, early) in [(1311, false), (1310, true)] {
            let mut o = osn(true, true);
            o.on_decoded(1010, "CQ DL1AAA JO62", -7, "20m", "FT8");
            o.on_decoded(1000, "CQ K1ABC FN42", -7, "40m", "FT8");
            // The last request was on 40m, at 1290.
            o.configure(Context {
                band: Some("40m".into()),
                ..ctx(true, true)
            });
            o.score_request(1290).unwrap();
            o.score_done(1290, ok(REPLY));
            o.configure(ctx(true, true));
            // Something else to ask about on 20m, so only DL1AAA's age decides.
            o.on_decoded(1300, "CQ OH2BBB KP20", -7, "20m", "FT8");
            select(&mut o, "DL1AAA");
            assert_eq!(
                o.score_request(keyed).is_some(),
                early,
                "selected at {keyed}"
            );
        }
        // Nothing decoded at all: the selected station alone makes no early request.
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "VK2ABC");
        assert_eq!(o.score_request(1030), None);
    }

    #[test]
    fn no_early_request_for_a_station_the_last_request_named() {
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC", "DL1AAA"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        select(&mut o, "DL1AAA");
        assert_eq!(o.score_request(1030), None);
    }

    #[test]
    fn no_early_request_without_consent_or_in_a_contest() {
        let contest = effective(|s| s.fd_active = true, false);
        for switches in [Switches::default(), contest] {
            let mut o = asked_then_heard_dl1aaa();
            o.configure(Context {
                switches,
                ..ctx(true, true)
            });
            o.on_decoded(1020, "CQ DL1AAA JO62", -7, "20m", "FT8");
            o.configure(Context {
                switches,
                selected: Some("DL1AAA".into()),
                ..ctx(true, true)
            });
            assert_eq!(o.score_request(1030), None, "{switches:?}");
            // Turned back on, the call already under way does not ask early either (its decode was
            // forgotten with the switches off, so nothing else is asked about).
            o.configure(Context {
                selected: Some("DL1AAA".into()),
                ..ctx(true, true)
            });
            assert_eq!(o.early, None, "{switches:?}");
        }
    }

    /// The same for the station details: a 429's `Retry-After` holds them past the five minutes,
    /// changed ones too.
    #[test]
    fn a_429s_retry_after_holds_the_station_details() {
        let mut o = describing(yagi());
        o.station_request(1000).unwrap();
        o.station_done(
            1000,
            Ok(Reply {
                status: 429,
                retry_after: Some(1800),
                ..Default::default()
            }),
        );
        o.configure(Context {
            station: StationFacts::default(),
            ..ctx(true, false)
        });
        assert_eq!(o.station_request(2799), None);
        assert!(o.station_request(2800).is_some());
    }

    /// A 429 without a `Retry-After` Nexus can read waits for the next whole hour of Unix time,
    /// when the server's hourly limits free: scores and station details alike.
    #[test]
    fn a_429_without_retry_after_waits_for_the_next_whole_hour() {
        let mut o = osn(false, true);
        hear(&mut o, 7300, &["K1ABC"]);
        o.score_request(7300).unwrap();
        o.score_done(7300, status(429));
        hear(&mut o, 10_799, &["K1ABC"]);
        assert_eq!(o.score_request(10_799), None);
        assert!(o.score_request(10_800).is_some());
        let mut o = describing(yagi());
        o.station_request(7300).unwrap();
        o.station_done(7300, status(429));
        o.configure(Context {
            station: StationFacts::default(),
            ..ctx(true, false)
        });
        assert_eq!(o.station_request(10_799), None);
        assert!(o.station_request(10_800).is_some());
    }

    /// A record and a score request carry exactly the four-character locator, whatever finer one
    /// the settings hold.
    #[test]
    fn records_and_score_requests_carry_four_locator_characters() {
        let mut o = osn(true, false);
        assert_eq!(o.ctx.grid, "EN52wa", "premise: six characters set");
        hear(&mut o, 1000, &["K1ABC"]);
        assert_eq!(body(&mut o, 1000)["grid"], "EN52");
        o.score_done(1000, ok(REPLY));
        let lines = a_call(&mut o, 1010);
        assert_eq!(lines.len(), 1);
        let record: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(record["me"], "EN52");
    }

    /// A score is forgotten once its reply's `ttl` has passed: a call made after that carries no
    /// score, and none is shown.
    #[test]
    fn a_score_past_its_ttl_is_neither_shown_nor_recorded() {
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        // The reply at 1000 is still fresh for a call at 1120 (180 s), its score is not (120 s).
        assert!(o.shown_scores(1120).iter().all(|s| s.call != "K1ABC"));
        let lines = a_call(&mut o, 1120);
        let record: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(
            (
                record["dx"].as_str(),
                record["p"].is_null(),
                record["shown"].is_null()
            ),
            (Some("K1ABC"), true, true)
        );
        // CONTROL: a call a second before the ttl carries it.
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        let record: serde_json::Value = serde_json::from_str(&a_call(&mut o, 1119)[0]).unwrap();
        assert_eq!(record["p"].as_f64(), Some(0.62));
    }

    // ---- the operator's own dB in a score request ----

    fn heard_at(o: &mut Osn, t: u64, call: &str, snr: i32) {
        o.on_decoded(t, &format!("CQ {call} FN42"), snr, "20m", "FT8");
    }

    /// Each station decoded on the request's band and mode carries the dB of its LATEST decode;
    /// one whose dB cannot be sent (here outside -40..=60) goes as a bare callsign.
    #[test]
    fn a_request_mixes_bare_callsigns_and_decoded_stations_with_their_db() {
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1ABC", -12);
        heard_at(&mut o, 1005, "VK2ABC", 61);
        heard_at(&mut o, 1010, "JA1XYZ/P", 3);
        heard_at(&mut o, 1015, "K1ABC", -7); // the latest decode is the one sent
        let r = o.score_request(1100).expect("a request is due");
        assert_eq!(
            r.body,
            r#"{"v":1,"call":"W9XYZ","grid":"EN52","band":"20m","mode":"FT8","targets":[{"call":"K1ABC","snr":-7},{"call":"JA1XYZ/P","snr":3},"VK2ABC"],"keep":false,"app":"nexus/1.2.3"}"#
        );
    }

    /// A decode's dB is held under its own band and mode, so a change of band or mode drops none:
    /// back on the first band and mode within 300 s, the station goes with its dB, as the network
    /// asks for every station decoded in those five minutes.
    #[test]
    fn the_db_survives_a_band_or_mode_change_and_back() {
        for away in [
            Context {
                band: Some("40m".into()),
                ..ctx(false, true)
            },
            Context {
                mode: "FT4".into(),
                ..ctx(false, true)
            },
            Context {
                mode: "CW".into(),
                ..ctx(false, true)
            },
        ] {
            let mut o = osn(false, true);
            heard_at(&mut o, 1000, "K1ABC", -12);
            o.configure(away.clone());
            o.configure(ctx(false, true));
            assert_eq!(
                body(&mut o, 1010)["targets"],
                serde_json::json!([{"call": "K1ABC", "snr": -12}]),
                "{away:?}"
            );
        }
    }

    /// A request names only stations decoded on its own band and mode: a 40 m request never carries
    /// a station heard on 20 m, nor an FT4 one a station heard in FT8.
    #[test]
    fn a_request_never_carries_a_station_heard_on_another_band_or_mode() {
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1ABC", -12);
        o.configure(Context {
            band: Some("40m".into()),
            ..ctx(false, true)
        });
        o.on_decoded(1005, "CQ JA1XYZ PM95", -3, "40m", "FT8");
        assert_eq!(
            body(&mut o, 1010)["targets"],
            serde_json::json!([{"call": "JA1XYZ", "snr": -3}])
        );
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1ABC", -12);
        o.configure(Context {
            mode: "FT4".into(),
            ..ctx(false, true)
        });
        o.on_decoded(1005, "CQ JA1XYZ PM95", -3, "20m", "FT4");
        assert_eq!(
            body(&mut o, 1010)["targets"],
            serde_json::json!([{"call": "JA1XYZ", "snr": -3}])
        );
    }

    /// A decode at most 300 s old gives its dB; one 301 s old gives nothing at all: the station,
    /// even the one selected for calling, is not asked about.
    #[test]
    fn no_db_from_a_decode_older_than_300_seconds() {
        for (now, want) in [
            (
                1300,
                Some(serde_json::json!([{"call": "K1ABC", "snr": -12}])),
            ),
            (1301, None),
        ] {
            let mut o = osn(false, true);
            heard_at(&mut o, 1000, "K1ABC", -12);
            o.configure(Context {
                selected: Some("K1ABC".into()),
                ..ctx(false, true)
            });
            let got = o.score_request(now).map(|r| {
                serde_json::from_str::<serde_json::Value>(&r.body).unwrap()["targets"].clone()
            });
            assert_eq!(got, want, "at {now}");
        }
    }

    /// A dB outside -40..=60 is never sent: the station goes as a bare callsign.
    #[test]
    fn a_db_outside_minus_40_to_60_sends_the_bare_callsign() {
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1AAA", -41);
        heard_at(&mut o, 1001, "K2AAA", -40);
        heard_at(&mut o, 1002, "K3AAA", 60);
        heard_at(&mut o, 1003, "K4AAA", 61);
        assert_eq!(
            body(&mut o, 1010)["targets"],
            serde_json::json!([
                "K4AAA",
                {"call": "K3AAA", "snr": 60},
                {"call": "K2AAA", "snr": -40},
                "K1AAA"
            ])
        );
    }

    // ---- the early request at call setup, the 100 cap, app, 429 holds, station retries ----

    /// The server's pairing, as the public guide states it: a successful score request made at
    /// `r` with `r <= t <= r + 180` whose targets named the station called.
    fn server_pairs(made: &[(u64, serde_json::Value)], t: u64, dx: &str) -> bool {
        made.iter().any(|(r, body)| {
            *r <= t
                && t <= r + FRESH_REPLY_S
                && body["targets"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|x| x == dx || x["call"] == dx)
        })
    }

    /// The operator selects a station decoded after the minute's request (WSJT-X's DX call): the
    /// early request goes in that pass, before the first over, so the call it is for has a request
    /// naming it made before its `t`, and its record is kept, though the reply lands after `t`.
    #[test]
    fn selecting_an_unscored_station_asks_before_its_first_over_and_that_call_is_kept() {
        let mut o = osn(true, false);
        let mut made = Vec::new();
        // The minute's request at 1000 names K1ABC only.
        hear(&mut o, 1000, &["K1ABC"]);
        made.push((1000, body(&mut o, 1000)));
        o.score_done(1001, ok(REPLY));
        o.on_decoded(1010, "CQ DL1AAA JO62", -7, "20m", "FT8");
        o.configure(Context {
            selected: Some("DL1AAA".into()),
            ..ctx(true, false)
        });
        let early = o
            .score_request(1030)
            .expect("an early request when the call is set up");
        made.push((1030, serde_json::from_str(&early.body).unwrap()));
        // The first over is handed to the radio at the next boundary; the reply took 6 s.
        o.on_keyed(1035, "DL1AAA W9XYZ EN52", "20m", "FT8");
        o.score_done(1036, ok(REPLY));
        o.on_keyed(1050, "DL1AAA W9XYZ R-12", "20m", "FT8");
        o.on_logged(1110, "DL1AAA", "20m", "FT8");
        let lines = o.tick(1120);
        assert_eq!(lines.len(), 1, "the call's record is kept");
        let record: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        assert_eq!(
            (record["dx"].as_str(), record["t"].as_u64()),
            (Some("DL1AAA"), Some(1035))
        );
        assert!(
            server_pairs(&made, 1035, "DL1AAA"),
            "a request made before t named DL1AAA"
        );
        assert!(
            !server_pairs(&made[..1], 1035, "DL1AAA"),
            "CONTROL: the minute's request alone does not"
        );
        assert_eq!(
            o.replies.iter().map(|r| r.at).collect::<Vec<_>>(),
            [1000, 1030],
            "each reply counts from when its request was made"
        );
    }

    /// A reply counts from when its request was made (guide Task B: "Remember when each
    /// successful request was made"), not from when it arrived.
    #[test]
    fn a_reply_counts_from_when_its_request_was_made() {
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1015, ok(REPLY));
        assert_eq!(
            a_call(&mut o, 1005).len(),
            1,
            "made at 1000, before the call"
        );
        // CONTROL: a call before the request was made is not kept.
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1015, ok(REPLY));
        assert!(a_call(&mut o, 999).is_empty());
    }

    /// At most 100 targets: with 100 recent stations and a selected one never decoded here, the
    /// request is the 100 recent ones (the selected one is not added, so none gives way).
    #[test]
    fn a_hundred_recent_stations_and_a_selected_one_make_a_hundred_targets() {
        let mut o = osn(false, true);
        for i in 0..100u64 {
            o.on_decoded(1000 + i, &format!("CQ K{i}AB FN42"), -3, "20m", "FT8");
        }
        o.configure(Context {
            selected: Some("VK2ABC".into()),
            ..ctx(false, true)
        });
        let v = body(&mut o, 1200);
        let targets = v["targets"].as_array().unwrap();
        assert_eq!(targets.len(), MAX_TARGETS);
        assert_eq!(targets[0], serde_json::json!({"call": "K99AB", "snr": -3}));
        assert_eq!(
            targets[MAX_TARGETS - 1],
            serde_json::json!({"call": "K0AB", "snr": -3}),
            "the oldest stays"
        );
        assert!(
            !targets.iter().any(|t| t.to_string().contains("VK2ABC")),
            "a selected station not decoded here is not added"
        );
    }

    // ---- the targets come only from this band and mode; the called station first ----

    /// After a band or a mode change, a request names only stations decoded on the band and mode
    /// it names: not the station the operator was calling on the band or mode just left, which
    /// stays the selected (DX) call when the move came from a spot or a Needed click.
    #[test]
    fn no_station_from_the_band_or_mode_just_left_is_asked_about() {
        for (band, mode) in [("40m", "FT8"), ("20m", "FT4")] {
            let mut o = osn(false, true);
            heard_at(&mut o, 1000, "K1ABC", -12);
            o.configure(Context {
                selected: Some("K1ABC".into()),
                ..ctx(false, true)
            });
            o.configure(Context {
                band: Some(band.into()),
                mode: mode.into(),
                selected: Some("K1ABC".into()),
                ..ctx(false, true)
            });
            o.on_decoded(1010, "CQ G4AAA IO91", -3, band, mode);
            let v = body(&mut o, 1020);
            assert_eq!(
                (&v["band"], &v["mode"]),
                (&serde_json::json!(band), &serde_json::json!(mode))
            );
            assert_eq!(
                v["targets"],
                serde_json::json!([{"call": "G4AAA", "snr": -3}]),
                "{band} {mode}"
            );
        }
        // Nothing decoded on the new band yet: no request at all, not one for K1ABC alone.
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1ABC", -12);
        o.configure(Context {
            band: Some("40m".into()),
            selected: Some("K1ABC".into()),
            ..ctx(false, true)
        });
        assert_eq!(o.score_request(1020), None);
    }

    /// The station being called is asked about only while it was decoded on this band and mode in
    /// the last 300 s: at 301 s it is left out, not sent bare.
    #[test]
    fn a_called_station_decoded_more_than_300_seconds_ago_is_left_out() {
        for (now, want) in [
            (
                1300,
                serde_json::json!([{"call": "K1ABC", "snr": -12}, {"call": "G4AAA", "snr": -3}]),
            ),
            (1301, serde_json::json!([{"call": "G4AAA", "snr": -3}])),
        ] {
            let mut o = osn(false, true);
            heard_at(&mut o, 1000, "K1ABC", -12);
            heard_at(&mut o, 1200, "G4AAA", -3);
            o.configure(Context {
                selected: Some("K1ABC".into()),
                ..ctx(false, true)
            });
            assert_eq!(body(&mut o, now)["targets"], want, "at {now}");
        }
    }

    /// A station selected for calling that was never decoded on this band and mode is not sent.
    #[test]
    fn a_called_station_not_decoded_here_is_not_sent() {
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1ABC", -12);
        o.configure(Context {
            selected: Some("VK2ABC".into()),
            ..ctx(false, true)
        });
        assert_eq!(
            body(&mut o, 1010)["targets"],
            serde_json::json!([{"call": "K1ABC", "snr": -12}])
        );
    }

    /// The station being called goes first, with its own decode's dB, and stays in a request
    /// that has more than 100 stations to choose from even when it is the oldest of them. Its
    /// decode under a suffix (`/P`) is the same station.
    #[test]
    fn the_called_station_goes_first_and_survives_the_cut_to_a_hundred() {
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K0AB/P", -5);
        for i in 1..=150u64 {
            heard_at(&mut o, 1000 + i, &format!("K{i}AB"), -3);
        }
        o.configure(Context {
            selected: Some("K0AB".into()),
            ..ctx(false, true)
        });
        let v = body(&mut o, 1200);
        let targets = v["targets"].as_array().unwrap();
        assert_eq!(targets.len(), MAX_TARGETS);
        assert_eq!(targets[0], serde_json::json!({"call": "K0AB/P", "snr": -5}));
        assert_eq!(targets[1], serde_json::json!({"call": "K150AB", "snr": -3}));
        assert_eq!(
            targets
                .iter()
                .filter(|t| t.to_string().contains("K0AB"))
                .count(),
            1,
            "named once"
        );
        // Among the most recent, it is still moved to the front.
        let mut o = osn(false, true);
        heard_at(&mut o, 1000, "K1ABC", -12);
        heard_at(&mut o, 1010, "G4AAA", -3);
        o.configure(Context {
            selected: Some("K1ABC".into()),
            ..ctx(false, true)
        });
        assert_eq!(
            body(&mut o, 1020)["targets"],
            serde_json::json!([{"call": "K1ABC", "snr": -12}, {"call": "G4AAA", "snr": -3}])
        );
    }

    /// Guide Task A: `app` in every score request and station description.
    #[test]
    fn score_requests_and_station_details_carry_app() {
        let mut o = osn(true, false);
        hear(&mut o, 1000, &["K1ABC"]);
        assert_eq!(body(&mut o, 1000)["app"], "nexus/1.2.3");
        let mut o = describing(yagi());
        let v: serde_json::Value = serde_json::from_str(&o.station_request(1000).unwrap()).unwrap();
        assert_eq!(v["app"], "nexus/1.2.3");
    }

    /// Rule 7: after a 429 nothing of that kind goes until its `Retry-After` has passed, even if
    /// the switches go off and on meanwhile, or a contest starts and ends.
    #[test]
    fn a_429s_hold_outlasts_the_switches_going_off_and_on_and_a_contest() {
        let limited = || {
            Ok(Reply {
                status: 429,
                retry_after: Some(1800),
                ..Default::default()
            })
        };
        let contest = effective(|s| s.fd_active = true, false);
        for off in [Switches::default(), contest] {
            // Score requests, the early one included.
            let mut o = osn(true, true);
            hear(&mut o, 1000, &["K1ABC"]);
            o.score_request(1000).unwrap();
            o.score_done(1000, limited());
            o.configure(Context {
                switches: off,
                ..ctx(true, true)
            });
            o.configure(ctx(true, true));
            hear(&mut o, 2000, &["K1ABC", "DL1AAA"]);
            o.configure(Context {
                selected: Some("DL1AAA".into()),
                ..ctx(true, true)
            });
            assert_eq!(o.score_request(2000), None, "early, {off:?}");
            hear(&mut o, 2799, &["K1ABC"]);
            assert_eq!(o.score_request(2799), None, "{off:?}");
            assert!(o.score_request(2800).is_some(), "{off:?}");
            // Records.
            let mut o = osn(true, false);
            assert!(o.begin_upload(1000));
            o.upload_done(
                1000,
                &Sent::Kept {
                    status: 429,
                    retry_after: Some(1800),
                },
            );
            o.configure(Context {
                switches: off,
                ..ctx(true, false)
            });
            o.configure(ctx(true, false));
            assert!(!o.begin_upload(2799), "{off:?}");
            assert!(o.begin_upload(2800), "{off:?}");
            // Station details.
            let mut o = describing(yagi());
            o.station_request(1000).unwrap();
            o.station_done(1000, limited());
            o.configure(Context {
                switches: off,
                station: yagi(),
                ..ctx(true, false)
            });
            o.configure(Context {
                station: yagi(),
                ..ctx(true, false)
            });
            assert_eq!(o.station_request(2799), None, "{off:?}");
            assert!(o.station_request(2800).is_some(), "{off:?}");
        }
    }

    /// Guide Task E: "Do not retry a failed post on a timer." Failed details go again only once
    /// they change.
    #[test]
    fn a_failed_station_post_is_not_retried_on_a_timer() {
        for failure in [
            Err("unreachable".to_string()),
            status(404),
            status(503),
            status(429),
        ] {
            let mut o = describing(yagi());
            o.station_request(1000).unwrap();
            o.station_done(1000, failure.clone());
            assert_eq!(
                o.station_request(100_000),
                None,
                "{failure:?}: the same again"
            );
            let mut more = yagi();
            more.power_w = Some(400.0);
            o.configure(Context {
                station: more,
                ..ctx(true, false)
            });
            assert!(o.station_request(100_000).is_some(), "{failure:?}: changed");
        }
    }

    // ---- a call record is kept only with a request that named the station on its band and mode ----

    /// A successful score request at `now` on `band` in `mode`, naming `calls` (decoded there just
    /// before), on a client taking part.
    fn asked_about(now: u64, band: &str, mode: &str, calls: &[&str]) -> Osn {
        let mut o = Osn::new("1.2.3");
        o.configure(Context {
            band: Some(band.into()),
            mode: mode.into(),
            ..ctx(true, false)
        });
        for c in calls {
            o.on_decoded(now, &format!("CQ {c} FN42"), -10, band, mode);
        }
        let v = body(&mut o, now);
        for c in calls {
            assert!(v["targets"].to_string().contains(c), "{c} asked about");
        }
        o.score_done(now, ok(REPLY));
        o
    }

    /// Two overs to `dx` from `t` on `band` in `mode`, logged, settled at `t + 100`.
    fn a_call_to(o: &mut Osn, t: u64, dx: &str, band: &str, mode: &str) -> Vec<String> {
        o.on_keyed(t, &format!("{dx} W9XYZ EN52"), band, mode);
        o.on_keyed(t + 30, &format!("{dx} W9XYZ R-12"), band, mode);
        o.on_logged(t + 90, dx, band, mode);
        o.tick(t + 100)
    }

    /// The guide: "the 180-second rule counts from the score request to the first transmission.
    /// That request must be for the same band and mode, and name the station called." A record no
    /// such request backs is dropped; the server could not pair it.
    #[test]
    fn a_call_record_needs_a_request_on_its_band_and_mode_that_named_the_station() {
        let mut o = asked_about(1000, "20m", "FT8", &["K1ABC"]);
        assert!(
            a_call_to(&mut o, 1100, "DL1AAA", "20m", "FT8").is_empty(),
            "the request did not name DL1AAA"
        );
        let mut o = asked_about(1000, "40m", "FT8", &["DL1AAA"]);
        assert!(
            a_call_to(&mut o, 1100, "DL1AAA", "20m", "FT8").is_empty(),
            "the request was on 40m"
        );
        let mut o = asked_about(1000, "20m", "FT4", &["DL1AAA"]);
        assert!(
            a_call_to(&mut o, 1100, "DL1AAA", "20m", "FT8").is_empty(),
            "the request was for FT4"
        );
        // CONTROL: the same request on the call's band and mode, naming it.
        let mut o = asked_about(1000, "20m", "FT8", &["K1ABC", "DL1AAA"]);
        assert_eq!(a_call_to(&mut o, 1100, "DL1AAA", "20m", "FT8").len(), 1);
        // A portable call is the same station as its base call, on either side.
        let mut o = asked_about(1000, "20m", "FT8", &["DL1AAA"]);
        assert_eq!(a_call_to(&mut o, 1100, "DL1AAA/P", "20m", "FT8").len(), 1);
        let mut o = asked_about(1000, "20m", "FT8", &["DL1AAA/P"]);
        assert_eq!(a_call_to(&mut o, 1100, "DL1AAA", "20m", "FT8").len(), 1);
    }

    /// No early request made before the first over (here none is asked for between selecting
    /// DL1AAA and calling it): the over has only the minute's request behind it, which did not
    /// name it, so its record is not kept; with the early request made (20 s after), it is.
    #[test]
    fn a_call_backed_only_by_a_request_that_did_not_name_it_is_not_kept() {
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "DL1AAA");
        assert_eq!(o.score_request(1019), None, "inside the 20 s gap");
        assert!(a_call_to(&mut o, 1030, "DL1AAA", "20m", "FT8").is_empty());
        // CONTROL: the early request at 1020 named it.
        let mut o = asked_then_heard_dl1aaa();
        select(&mut o, "DL1AAA");
        assert!(names(&mut o, 1020, "DL1AAA"));
        o.score_done(1021, ok(REPLY));
        assert_eq!(a_call_to(&mut o, 1030, "DL1AAA", "20m", "FT8").len(), 1);
    }

    /// Rule 7 for station details when the trial is switched off (or a contest starts) while a
    /// post is in flight: the post runs on the upload thread and the switch-off on the records
    /// thread, so the 429 can land after the switch-off. Its `Retry-After` still holds.
    #[test]
    fn a_station_posts_429_holds_when_the_trial_goes_off_while_it_is_in_flight() {
        let contest = effective(|s| s.fd_active = true, false);
        for off in [Switches::default(), contest] {
            let mut o = describing(yagi());
            o.station_request(1000).unwrap();
            o.configure(Context {
                switches: off,
                station: yagi(),
                ..ctx(true, false)
            });
            o.station_done(
                1000,
                Ok(Reply {
                    status: 429,
                    retry_after: Some(1800),
                    ..Default::default()
                }),
            );
            o.configure(Context {
                station: yagi(),
                ..ctx(true, false)
            });
            assert_eq!(o.station_request(2799), None, "{off:?}");
            assert!(o.station_request(2800).is_some(), "{off:?}");
        }
    }

    // ---- the operator's own callsign (the network's decision 121) ----

    /// The server's refusal of an operator's callsign, as it words it.
    const NOT_AMATEUR: &str =
        r#"{"why":"call: must be an amateur callsign in capitals, at most 11 characters"}"#;

    /// The network's own vectors (its intake and own-call tests): refused, then taken.
    #[test]
    fn the_operators_callsign_must_be_shaped_as_an_amateur_callsign() {
        for call in [
            "14QQ999",     // digits, letters, digits: an 11-metre group's number
            "Q999999QQ",   // a letter, six digits, two letters: a listener's number
            "K1ABC1",      // ends in a digit
            "11ABC",       // starts with two digits
            "KABC1D",      // no digit second, third or fourth
            "K1A123456B",  // a run of six digits
            "K1",          // too short
            "VE3/14QQ999", // a bad callsign behind a good prefix
            "k1abc",       // lower case
            "W9XYZ1",
        ] {
            assert!(!is_amateur_call(call), "{call} is refused");
        }
        for call in [
            "Q0TEST",
            "Q0TEST/P",
            "VE3/Q0TEST",
            "Q0TEST/MM",
            "Q0TEST/QRP",
            "PJ4/K1ABC",
            "K1ABC/3",
            "K4X",
            "YW18FIFA",
            "I20000X",
            "KD9TAW",
            "4X1AB",
            "3DA0AB",
            "VE3/K1A",
            "KH6/K4X",
            "K1A/QRPP",
            "VK9X/W1AW",
        ] {
            assert!(is_amateur_call(call), "{call} is taken");
        }
    }

    fn calling_as(call: &str, take_part: bool, show_scores: bool) -> Context {
        Context {
            call: call.into(),
            ..ctx(take_part, show_scores)
        }
    }

    const STOPPED: &str = "Nothing is sent: the Open Spotting Network takes only an amateur callsign, and does not take W9XYZ1";

    #[test]
    fn a_callsign_not_shaped_as_an_amateur_callsign_sends_nothing_and_says_why_once() {
        let mut o = Osn::new("1.2.3");
        o.configure(calling_as("W9XYZ1", true, true));
        hear(&mut o, 1000, &["K1ABC"]);
        let m = Mutex::new(o);
        let mock = Mock::answering(vec![ok(REPLY)]);
        for now in [1000, 2000, 100_000] {
            score_pass(&m, &mock, "http://mock", || now);
        }
        assert!(mock.asked.borrow().is_empty(), "no score request");
        let mut o = m.into_inner().unwrap();
        o.on_keyed(1000, "K1ABC W9XYZ1 EN52", "20m", "FT8");
        o.on_keyed(1030, "K1ABC W9XYZ1 R-12", "20m", "FT8");
        o.on_logged(1060, "K1ABC", "20m", "FT8");
        assert!(o.tick(2000).is_empty(), "no record");
        assert!(!o.begin_upload(2000), "no upload");
        o.ctx.station = yagi();
        assert_eq!(o.station_request(2000), None, "no station details");
        assert_eq!(o.status_line(), STOPPED);
        assert_eq!(o.stopped_for(), Some("W9XYZ1"));
        assert!(o.take_log_line().is_some());
        o.configure(calling_as("W9XYZ1", true, true));
        assert_eq!(o.take_log_line(), None, "said once, not once a pass");
        assert_eq!(o.status_line(), STOPPED);
        // With both switches off there is nothing to explain.
        o.configure(calling_as("W9XYZ1", false, false));
        assert_eq!((o.status_line(), o.stopped_for()), ("", None));
        // CONTROL: an amateur callsign asks.
        o.configure(calling_as("W9XYZ", true, true));
        hear(&mut o, 3000, &["K1ABC"]);
        assert!(o.score_request(3000).is_some());
        assert_eq!(o.stopped_for(), None);
    }

    #[test]
    fn a_score_refusal_naming_the_callsign_stops_sending_until_the_callsign_changes() {
        let mut o = Osn::new("1.2.3");
        o.configure(calling_as("VE3/K1A", true, true));
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(
            1000,
            Ok(Reply {
                status: 400,
                body: NOT_AMATEUR.into(),
                ..Default::default()
            }),
        );
        assert!(o.take_log_line().is_some());
        for now in [1120, 2000, 100_000] {
            o.configure(calling_as("VE3/K1A", true, true));
            hear(&mut o, now, &["K1ABC"]);
            assert_eq!(o.score_request(now), None, "never again at {now}");
            assert!(!o.begin_upload(now));
        }
        assert_eq!(o.take_log_line(), None, "said once");
        assert_eq!(
            o.status_line(),
            "Nothing is sent: the Open Spotting Network takes only an amateur callsign, and does not take VE3/K1A"
        );
        assert_eq!(o.stopped_for(), Some("VE3/K1A"));
        // A new callsign asks again.
        o.configure(calling_as("K1A", true, true));
        hear(&mut o, 100_010, &["K1ABC"]);
        assert!(o.score_request(100_010).is_some());
        // CONTROL: a 400 naming another field backs off and asks again, as before.
        let mut o = osn(true, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(
            1000,
            Ok(Reply {
                status: 400,
                body: r#"{"why":"targets: must be callsigns"}"#.into(),
                ..Default::default()
            }),
        );
        hear(&mut o, 1120, &["K1ABC"]);
        assert!(o.score_request(1120).is_some());
    }

    #[test]
    fn a_second_refusal_while_stopped_keeps_the_status_line() {
        let mut o = Osn::new("1.2.3");
        o.configure(calling_as("VE3/K1A", true, true));
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(
            1000,
            Ok(Reply {
                status: 400,
                body: NOT_AMATEUR.into(),
                ..Default::default()
            }),
        );
        let line = o.status_line().to_string();
        assert!(line.starts_with("Nothing is sent"), "{line}");
        assert!(o.take_log_line().is_some());
        // A reply still in flight (an upload, the station details) refuses it again.
        o.own_call_refused("VE3/K1A");
        assert_eq!(o.status_line(), line);
        assert_eq!(o.stopped_for(), Some("VE3/K1A"));
        assert_eq!(o.take_log_line(), None, "said once");
    }

    /// A refusal is of the callsign its request was made under: the operator corrected it while
    /// the request was out, so the corrected one was never refused and goes on sending.
    #[test]
    fn a_score_refusal_for_the_call_changed_mid_request_does_not_stop_the_new_one() {
        let mut o = Osn::new("1.2.3");
        o.configure(calling_as("VE3/K1A", true, true));
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        // The operator corrects the callsign while the request is in flight.
        o.configure(calling_as("K1A", true, true));
        o.score_done(
            1000,
            Ok(Reply {
                status: 400,
                body: NOT_AMATEUR.into(),
                ..Default::default()
            }),
        );
        assert_eq!(o.stopped_for(), None, "K1A was never refused");
    }

    #[test]
    fn a_station_refusal_for_the_call_changed_mid_request_does_not_stop_the_new_one() {
        let mut o = Osn::new("1.2.3");
        o.configure(Context {
            station: yagi(),
            ..calling_as("VE3/K1A", true, false)
        });
        o.station_request(1000).unwrap();
        o.configure(Context {
            station: yagi(),
            ..calling_as("K1A", true, false)
        });
        o.station_done(
            1000,
            Ok(Reply {
                status: 400,
                body: NOT_AMATEUR.into(),
                ..Default::default()
            }),
        );
        assert_eq!(o.stopped_for(), None, "K1A was never refused");
    }

    /// The reverse: changed and changed back before the reply, the callsign in use is the one
    /// refused, so sending stops.
    #[test]
    fn a_refusal_for_the_call_in_use_again_still_stops() {
        let mut o = Osn::new("1.2.3");
        o.configure(calling_as("VE3/K1A", true, true));
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.configure(calling_as("K1A", true, true));
        o.configure(calling_as("ve3/k1a ", true, true));
        o.score_done(
            1000,
            Ok(Reply {
                status: 400,
                body: NOT_AMATEUR.into(),
                ..Default::default()
            }),
        );
        assert_eq!(o.stopped_for(), Some("VE3/K1A"));
    }

    #[test]
    fn a_station_refusal_naming_the_callsign_stops_sending() {
        let mut o = describing(yagi());
        hear(&mut o, 1000, &["K1ABC"]);
        o.station_request(1000).unwrap();
        o.station_done(
            1000,
            Ok(Reply {
                status: 400,
                body: NOT_AMATEUR.into(),
                ..Default::default()
            }),
        );
        o.configure(Context {
            station: yagi(),
            ..ctx(true, false)
        });
        hear(&mut o, 2000, &["K1ABC"]);
        assert_eq!(o.score_request(2000), None);
        assert_eq!(o.stopped_for(), Some("W9XYZ"));
    }

    #[test]
    fn a_reply_names_the_callsign_only_by_its_call_field() {
        assert!(refuses_own_call(NOT_AMATEUR));
        assert!(refuses_own_call(
            r#"{"accepted":1,"refused":[{"i":1,"why":"call: must be an amateur callsign in capitals, at most 11 characters"}]}"#
        ));
        for other in [
            r#"{"why":"targets: must be callsigns"}"#,
            r#"{"accepted":1,"refused":[{"i":1,"why":"dx: must be a callsign"}]}"#,
            r#"{"accepted":1,"refused":[{"i":1,"why":"limit: 200 an hour"}]}"#,
            "not json",
            "",
        ] {
            assert!(!refuses_own_call(other), "{other}");
        }
    }
}
