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
//! - **Only the four-character locator leaves the machine** ([`my_identity`]), whatever finer
//!   one the operator has set; no identifier beyond the callsign is ever sent.
//! - **One request a minute, backing off on failure**: 1, 2, 4, 8, then 10 minutes, back to one
//!   on the next success ([`Backoff`]). At most one score request is in flight, and nothing
//!   waits for it: the lock this state lives behind is never held across a request.
//! - **`keep` follows taking part**, and stops once the allowance of [`ALLOWANCE`] counted
//!   records has been accepted.
//! - **Scores are held by base callsign and band for the reply's `ttl`**, then forgotten. A score
//!   the server says not to show is held, so a record can carry it, and never reaches the display
//!   layer ([`Osn::shown_scores`]); a station with no score and one whose score is hidden look the
//!   same there.
//! - **A call record is kept only with a fresh reply behind it**: one that arrived in the
//!   [`FRESH_REPLY_S`] seconds before the record's `t` ([`Osn::tick`]). Without one the server
//!   has no copy to check it against, so sending it would give away the operator's activity for
//!   nothing. This is also what makes working offline clean: no network, no records.
//! - **Losing the network is quiet**: no dialog, no toast. One status line says what happened
//!   last ([`Osn::status_line`]), and one log line is written per change of state, not per
//!   attempt ([`Osn::take_log_line`]).
//!
//! Lock order: the engine's hooks reach [`Osn`] with the engine locked (engine, then this). The
//! shell's worker therefore never locks the engine while holding this lock.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use crate::osn_outcome::{base_call, is_reportable_call, reported_mode, Outcomes, Record, Score};

/// The trial server. Not a setting: tests point the client elsewhere with [`SERVER_ENV`].
pub const DEFAULT_SERVER: &str = "https://osn.hamradiotools.io";
/// The environment variable that overrides [`DEFAULT_SERVER`], for tests only.
pub const SERVER_ENV: &str = "NEXUS_OSN_SERVER";
/// The longest any one request may take, from connecting to the last byte of the reply.
pub const REQUEST_TIMEOUT_S: u64 = 20;
/// A score request is made no more often than this after a success.
pub const SCORE_EVERY_S: u64 = 60;
/// The longest wait between score requests after failures.
pub const LONGEST_WAIT_S: u64 = 600;
/// Outcome records are sent no more often than this.
pub const UPLOAD_EVERY_S: u64 = 300;
/// A station decoded within this long, on the current band and mode, is asked about.
pub const RECENT_S: u64 = 300;
/// The most stations one score request names.
pub const MAX_TARGETS: usize = 100;
/// A call record is kept only if a score reply arrived this long or less before its `t`.
pub const FRESH_REPLY_S: u64 = 180;
/// Once this many counted records have been accepted, Nexus writes no more records and stops
/// asking the server to keep its replies.
pub const ALLOWANCE: u32 = 100;
/// How far back reply times are remembered: a call record can settle as late as the library
/// keeps an attempt open, and its fresh reply can be that much older again.
const REPLY_MEMORY_S: u64 = ::osn_outcome::RECOUNT_S + FRESH_REPLY_S;

/// The shared state, as the engine's hooks and the shell's worker reach it.
pub type OsnShared = Arc<Mutex<Osn>>;

/// The server to use: [`SERVER_ENV`] when it is set and not empty (tests), else
/// [`DEFAULT_SERVER`]. Never a trailing `/`.
pub fn server_url() -> String {
    server_from(std::env::var(SERVER_ENV).ok())
}

fn server_from(var: Option<String>) -> String {
    var.map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_SERVER.to_string())
        .trim_end_matches('/')
        .to_string()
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

/// The trial's two switches as they EFFECTIVELY are: the operator's, with every forced-off case
/// folded in ([`crate::settings::Settings::osn_switches`]).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Switches {
    pub take_part: bool,
    pub show_scores: bool,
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
}

/// One HTTP reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub status: u16,
    pub body: String,
}

/// The shell's HTTP: one JSON POST. `Err` is no reply at all: no network, no such host, a
/// timeout. Implementations send `content-type: application/json` and the user agent
/// `nexus/<version>`, and nothing else that could identify the machine (no cookies).
pub trait Poster {
    fn post_json(&self, url: &str, body: &str) -> Result<Reply, String>;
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
    targets: &'a [String],
    /// Whether the server may keep its own copy of the reply: only while taking part, which is
    /// what a record is checked against.
    keep: bool,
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
    pub p: f32,
}

/// What became of an upload ([`crate::osn_outbox::Outbox::finish`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sent {
    /// Nothing was posted (nothing left once the old lines were dropped, or the outbox could
    /// not be read or written).
    Nothing,
    /// The server read the batch: `accepted` of `of` records were taken.
    Accepted { accepted: usize, of: usize },
    /// The server refused the batch as malformed, with this status; it was removed.
    Malformed { records: usize, status: u16 },
    /// The server answered something else (429, 404, 5xx): the batch is kept.
    Kept { status: u16 },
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
}

/// Everything the client holds. Behind [`OsnShared`].
pub struct Osn {
    app: String,
    ctx: Context,
    /// The tracker, only while taking part, made for one callsign and locator.
    outcomes: Option<(Outcomes, (String, String))>,
    /// When each station was last decoded, by call as decoded, band and mode.
    heard: HashMap<(String, String, &'static str), u64>,
    /// Scores held, by base call and band.
    held: HashMap<(String, String), Held>,
    attribution: String,
    /// When each successful score reply arrived, oldest first.
    replies: VecDeque<u64>,
    backoff: Backoff,
    next_score_at: u64,
    /// The band of the score request in flight.
    score_in_flight: Option<String>,
    next_upload_at: u64,
    upload_in_flight: bool,
    /// Counted records the server has accepted, as the allowance file says.
    counted_sent: u32,
    link: Link,
    logged_link: Link,
    line: String,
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
            next_upload_at: 0,
            upload_in_flight: false,
            counted_sent: 0,
            link: Link::Idle,
            logged_link: Link::Idle,
            line: String::new(),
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
    pub fn configure(&mut self, mut ctx: Context) {
        let me = my_identity(&ctx.call, &ctx.grid);
        if me.is_none() {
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
        if !ctx.switches.any() {
            self.heard.clear();
            self.held.clear();
            self.attribution.clear();
            self.replies.clear();
            self.backoff = Backoff::default();
            self.next_score_at = 0;
            self.score_in_flight = None;
            self.next_upload_at = 0;
            self.set_link(Link::Idle, String::new());
        }
        self.ctx = ctx;
    }

    /// The allowance file's count, read by the shell.
    pub fn set_counted_sent(&mut self, n: u32) {
        self.counted_sent = n;
    }

    /// Whether score requests ask the server to keep its reply: while taking part, until the
    /// allowance is used up.
    pub fn keep(&self) -> bool {
        self.ctx.switches.take_part && self.counted_sent < ALLOWANCE
    }

    // ---- what the engine did (the hooks) ----

    /// `commit_tx` handed an over with text `text` to the radio at `t`, on `band` in `mode`. That is
    /// what counts as sent: a later PTT refusal, a dropped late key or Stop TX can mean it never aired.
    pub fn on_keyed(&mut self, t: u64, text: &str, band: &str, mode: &str) {
        let show_scores = self.ctx.switches.show_scores;
        let held = &self.held;
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_keyed(t, text, band, mode, |base| {
                held_score(held, base, band, t, show_scores)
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
                self.heard.insert((from, band.to_string(), mode), t);
            }
        }
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_decoded(t, text, snr, band, mode);
        }
    }

    /// A contact went into the log; `qso_time` is the contact's own end time.
    pub fn on_logged(&mut self, qso_time: u64, call: &str, band: &str, mode: &str) {
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_logged(qso_time, call, band, mode);
        }
    }

    /// The operator sent the radio to `call`'s `band` from `surface`, where `rule` had put the
    /// station, at `t` ([`Outcomes::on_band_click`]). It carries the score held for that station on
    /// that band, if any. Nothing without a tracker, as every hook.
    #[allow(clippy::too_many_arguments)]
    pub fn on_band_click(
        &mut self,
        t: u64,
        call: &str,
        band: &str,
        mode: &str,
        surface: &str,
        rule: &str,
    ) {
        let show_scores = self.ctx.switches.show_scores;
        let held = &self.held;
        if let Some((outcomes, _)) = self.outcomes.as_mut() {
            outcomes.on_band_click(t, call, band, mode, surface, rule, |base| {
                held_score(held, base, band, t, show_scores)
            });
        }
    }

    // ---- scores ----

    /// The score held for `call` on `band` at `now`, as a record carries it: `shown` only when the
    /// server said to show it and "Show scores" is on.
    pub fn held_score(&self, call: &str, band: &str, now: u64) -> Option<Score> {
        held_score(
            &self.held,
            &base_call(call),
            band,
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
            .map(|((call, band), h)| ShownScore {
                call: call.clone(),
                band: band.clone(),
                p: h.p,
            })
            .collect();
        out.sort_by(|a, b| (&a.call, &a.band).cmp(&(&b.call, &b.band)));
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
    pub fn score_request(&mut self, now: u64) -> Option<ScoreRequest> {
        if !self.ctx.switches.any() || self.score_in_flight.is_some() || now < self.next_score_at {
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
        })
        .expect("a score request is plain data");
        self.score_in_flight = Some(band);
        // Provisional, so nothing asks again while this one is out; the reply resets it.
        self.next_score_at = now + self.backoff.delay();
        Some(ScoreRequest { body })
    }

    /// The stations to ask about: decoded on `band` in `mode` in the last [`RECENT_S`] seconds,
    /// most recent first, at most [`MAX_TARGETS`], and the station selected for calling if it is
    /// not among them. Only calls the server accepts.
    fn targets(&self, now: u64, band: &str, mode: &str) -> Vec<String> {
        let mut recent: Vec<(&String, u64)> = self
            .heard
            .iter()
            .filter(|((_, b, m), t)| b == band && *m == mode && now.saturating_sub(**t) <= RECENT_S)
            .map(|((call, _, _), t)| (call, *t))
            .collect();
        recent.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
        let mut targets: Vec<String> = recent
            .into_iter()
            .take(MAX_TARGETS)
            .map(|(c, _)| c.clone())
            .collect();
        let selected = self
            .ctx
            .selected
            .as_deref()
            .map(|c| {
                tempo_core::message::unhash_call(c)
                    .trim()
                    .to_ascii_uppercase()
            })
            .filter(|c| is_reportable_call(c));
        if let Some(selected) = selected {
            if !targets.contains(&selected) {
                targets.push(selected);
            }
        }
        targets
    }

    /// The reply to the score request made earlier, arriving at `now`. A reply that comes back
    /// after the feature was switched off is dropped unread.
    pub fn score_done(&mut self, now: u64, result: Result<Reply, String>) {
        let Some(band) = self.score_in_flight.take() else {
            return;
        };
        if !self.ctx.switches.any() {
            return;
        }
        let parsed = match &result {
            Ok(r) if r.status == 200 => serde_json::from_str::<ScoreReply>(&r.body).ok(),
            _ => None,
        };
        match (parsed, result) {
            (Some(reply), _) => {
                self.apply(now, &band, reply);
                self.backoff.ok();
                self.replies.push_back(now);
                self.set_link(Link::Ok, format!("Scores received {}", hhmm(now)));
            }
            (None, result) => {
                self.backoff.failed();
                let wait = minutes(self.backoff.delay());
                match result {
                    Ok(r) => self.set_link(
                        Link::Refused(r.status),
                        format!("The server answered {}; trying again in {wait}", r.status),
                    ),
                    Err(_) => self.set_link(
                        Link::Unreachable,
                        format!("Could not reach the server; trying again in {wait}"),
                    ),
                }
            }
        }
        self.next_score_at = now + self.backoff.delay();
    }

    fn apply(&mut self, now: u64, band: &str, reply: ScoreReply) {
        for entry in reply.scores {
            let key = (base_call(&entry.call), band.to_string());
            match entry.p.filter(|p| (0.0..=1.0).contains(p)) {
                Some(p) => {
                    self.held.insert(
                        key,
                        Held {
                            p,
                            show: entry.show,
                            until: now + reply.ttl,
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
    /// the library serialised it. A record is kept only while taking part, only (for a call)
    /// with a score reply in the [`FRESH_REPLY_S`] seconds before its `t`, and only while the
    /// allowance is not used up. A record not kept is gone: nothing is stored for later.
    pub fn tick(&mut self, now: u64) -> Vec<String> {
        self.held.retain(|_, h| now < h.until);
        self.heard.retain(|_, t| now.saturating_sub(*t) <= RECENT_S);
        while self
            .replies
            .front()
            .is_some_and(|r| now.saturating_sub(*r) > REPLY_MEMORY_S)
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
        if !self.ctx.switches.take_part || self.counted_sent >= ALLOWANCE {
            return false;
        }
        match record {
            Record::Call(c) => self
                .replies
                .iter()
                .any(|r| *r <= c.t && c.t - r <= FRESH_REPLY_S),
            // A band change asks no score on that band beforehand: exempt.
            Record::Qsy(_) => true,
        }
    }

    // ---- uploads ----

    /// Whether to send a batch at `now`: taking part, none in flight, and the last one at least
    /// [`UPLOAD_EVERY_S`] ago. The shell asks only when the outbox holds something. `true`
    /// starts one.
    pub fn begin_upload(&mut self, now: u64) -> bool {
        if !self.ctx.switches.take_part || self.upload_in_flight || now < self.next_upload_at {
            return false;
        }
        self.upload_in_flight = true;
        self.next_upload_at = now + UPLOAD_EVERY_S;
        true
    }

    /// The upload begun earlier ended at `now` with `sent`, and the allowance file now says
    /// `counted_sent`.
    pub fn upload_done(&mut self, now: u64, sent: &Sent, counted_sent: u32) {
        self.upload_in_flight = false;
        self.counted_sent = counted_sent;
        if !self.ctx.switches.take_part {
            return;
        }
        let wait = minutes(UPLOAD_EVERY_S);
        match *sent {
            Sent::Nothing => {}
            Sent::Accepted { .. } => self.set_link(Link::Ok, format!("Last sent {}", hhmm(now))),
            Sent::Malformed { records, status } => self.set_link(
                Link::Refused(status),
                format!(
                    "The server refused {records} record{} as malformed ({status}); they were removed",
                    if records == 1 { "" } else { "s" }
                ),
            ),
            Sent::Kept { status } => self.set_link(
                Link::Refused(status),
                format!("The server answered {status}; the records are kept and sent again in {wait}"),
            ),
            Sent::Unreachable => self.set_link(
                Link::Unreachable,
                format!("Could not reach the server; trying again in {wait}"),
            ),
        }
    }

    /// The outbox could not be written: said on the status line.
    pub fn outbox_failed(&mut self, why: &str) {
        self.line = format!("A record could not be written to the outbox: {why}");
    }

    // ---- what the operator is told ----

    /// What happened last, in plain words, for the Settings section. Empty while nothing has.
    pub fn status_line(&self) -> &str {
        &self.line
    }

    /// The one log line owed for a change of state since the last call, if any: written once per
    /// change, never once per attempt.
    pub fn take_log_line(&mut self) -> Option<String> {
        if self.link == self.logged_link {
            return None;
        }
        self.logged_link = self.link;
        Some(match self.link {
            Link::Idle => "trial switched off".to_string(),
            Link::Ok => "the trial server is answering".to_string(),
            Link::Unreachable => "the trial server cannot be reached; backing off".to_string(),
            Link::Refused(status) => format!("the trial server answered {status}"),
        })
    }

    fn set_link(&mut self, link: Link, line: String) {
        self.link = link;
        self.line = line;
    }
}

fn held_score(
    held: &HashMap<(String, String), Held>,
    base: &str,
    band: &str,
    now: u64,
    show_scores: bool,
) -> Option<Score> {
    held.get(&(base.to_string(), band.to_string()))
        .filter(|h| now < h.until)
        .map(|h| Score {
            p: h.p,
            shown: h.show && show_scores,
        })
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

/// One pass of the score request: build it under the lock, post it with the lock released, and
/// take the reply under the lock again. Nothing else waits for the request.
pub fn score_pass(osn: &Mutex<Osn>, poster: &dyn Poster, server: &str, now: impl Fn() -> u64) {
    let request = lock(osn).score_request(now());
    if let Some(request) = request {
        let result = poster.post_json(&format!("{server}/v0/score"), &request.body);
        lock(osn).score_done(now(), result);
    }
}

/// The lock, past a poisoned one: a panic elsewhere must not stop the feature quietly forever.
pub fn lock(osn: &Mutex<Osn>) -> std::sync::MutexGuard<'_, Osn> {
    osn.lock().unwrap_or_else(|p| p.into_inner())
}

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

    impl Poster for Mock {
        fn post_json(&self, url: &str, body: &str) -> Result<Reply, String> {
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
            },
            call: "W9XYZ".into(),
            grid: "EN52wa".into(),
            band: Some("20m".into()),
            mode: "FT8".into(),
            selected: None,
        }
    }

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
            serde_json::json!({"takePart": false, "showScores": false})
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
        assert_eq!(
            effective(|s| s.osn.show_scores = false, false),
            Switches {
                take_part: true,
                show_scores: false
            }
        );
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
            ["band", "call", "grid", "keep", "mode", "targets", "v"],
            "no field beyond these"
        );
        assert_eq!(
            (v["call"].as_str(), v["grid"].as_str()),
            (Some("W9XYZ"), Some("EN52"))
        );
    }

    #[test]
    fn the_server_is_the_trial_server_unless_a_test_says_otherwise() {
        assert_eq!(server_from(None), "https://osn.hamradiotools.io");
        assert_eq!(server_from(Some("  ".into())), DEFAULT_SERVER);
        assert_eq!(
            server_from(Some("http://127.0.0.1:9/".into())),
            "http://127.0.0.1:9"
        );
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
            selected: Some("VK2ABC".into()),
            ..ctx(false, true)
        });
        let v = body(&mut o, 1100);
        assert_eq!(
            v["targets"],
            serde_json::json!(["JA1XYZ", "K1ABC", "VK2ABC"])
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
            targets[0], "K149AB",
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
    fn keep_follows_taking_part_and_stops_at_the_allowance() {
        for (take_part, show, keep) in [
            (true, false, true),
            (false, true, false),
            (true, true, true),
        ] {
            let mut o = osn(take_part, show);
            hear(&mut o, 1000, &["K1ABC"]);
            assert_eq!(body(&mut o, 1000)["keep"], keep, "{take_part} {show}");
        }
        let mut o = osn(true, true);
        o.set_counted_sent(ALLOWANCE);
        hear(&mut o, 1000, &["K1ABC"]);
        assert_eq!(body(&mut o, 1000)["keep"], false);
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
                body: String::new(),
            }),
            Ok(Reply {
                status: 429,
                body: String::new(),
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
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        assert_eq!(
            o.shown_scores(1000),
            [ShownScore {
                call: "K1ABC".into(),
                band: "20m".into(),
                p: 0.62
            }],
            "JA1XYZ's score is hidden and DL1AAA has none: neither is there"
        );
        assert_eq!(
            o.held_score("K1ABC/P", "20m", 1000),
            Some(Score {
                p: 0.62,
                shown: true
            })
        );
        assert_eq!(
            o.held_score("K1ABC", "40m", 1000),
            None,
            "not on another band"
        );
        assert_eq!(
            o.held_score("JA1XYZ", "20m", 1000),
            Some(Score {
                p: 0.3,
                shown: false
            }),
            "a hidden score is held, for the record"
        );
        assert_eq!(o.held_score("DL1AAA", "20m", 1000), None);
        assert_eq!(
            o.attribution(),
            "Data from PSK Reporter by Philip Gladstone."
        );
        // With "Show scores" off nothing is displayed and every record says unseen.
        o.configure(ctx(true, false));
        assert!(o.shown_scores(1000).is_empty());
        assert_eq!(o.attribution(), "");
        assert_eq!(
            o.held_score("K1ABC", "20m", 1000),
            Some(Score {
                p: 0.62,
                shown: false
            })
        );
    }

    #[test]
    fn scores_expire_at_their_ttl() {
        let mut o = osn(false, true);
        hear(&mut o, 1000, &["K1ABC"]);
        o.score_request(1000).unwrap();
        o.score_done(1000, ok(REPLY));
        assert_eq!(o.shown_scores(1119).len(), 1);
        assert!(o.shown_scores(1120).is_empty(), "ttl 120 s from the reply");
        assert_eq!(o.held_score("K1ABC", "20m", 1120), None);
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
    fn nothing_is_kept_without_taking_part_or_past_the_allowance() {
        let mut o = osn(false, true);
        reply_at(&mut o, 1000);
        assert!(
            a_call(&mut o, 1010).is_empty(),
            "show scores alone writes nothing"
        );
        let mut o = osn(true, false);
        o.set_counted_sent(ALLOWANCE);
        reply_at(&mut o, 1000);
        assert!(a_call(&mut o, 1010).is_empty());
        let mut o = osn(true, false);
        o.set_counted_sent(ALLOWANCE - 1);
        reply_at(&mut o, 1000);
        assert_eq!(a_call(&mut o, 1010).len(), 1, "CONTROL: one under");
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
        assert_eq!(
            o.take_log_line().as_deref(),
            Some("the trial server cannot be reached; backing off")
        );
        assert_eq!(o.take_log_line(), None, "three failures, one line");
        reply_at(&mut o, 2000);
        assert_eq!(o.status_line(), "Scores received 00:33 UTC");
        assert_eq!(
            o.take_log_line().as_deref(),
            Some("the trial server is answering")
        );
        assert_eq!(o.take_log_line(), None);
    }

    // ---- step 7: band changes ----

    /// A click from each of the four lists becomes one band-change record naming that list and
    /// the rule that put the station there; it needs no score reply before it (exempt), and with
    /// no score held for that band it carries none.
    #[test]
    fn a_band_click_from_each_list_is_a_record_with_its_surface_and_rule() {
        for (surface, rule) in [
            ("needed", "nearRx"),
            ("spots", "cluster"),
            ("pounce", "cluster"),
            ("map", "activation"),
        ] {
            let mut o = osn(true, false);
            o.on_band_click(1000, "k1abc/p", "17m", "FT8", surface, rule);
            assert!(o.tick(1100).is_empty(), "{surface}: still open");
            let lines = o.tick(1000 + ::osn_outcome::QSY_CONTACT_S);
            assert_eq!(lines.len(), 1, "{surface}: {lines:?}");
            let r: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
            assert_eq!(
                (&r["kind"], &r["surface"], &r["rule"], &r["dx"], &r["band"]),
                (
                    &"qsy".into(),
                    &surface.into(),
                    &rule.into(),
                    &"K1ABC".into(),
                    &"17m".into()
                ),
                "{r}"
            );
            assert_eq!(
                (&r["mode"], &r["me"], &r["p"]),
                (&"FT8".into(), &"EN52".into(), &serde_json::Value::Null)
            );
            assert_eq!((&r["decoded"], &r["ok"]), (&false.into(), &false.into()));
        }
    }

    /// The record carries the score held for the station on the band clicked to, and a contact
    /// logged there afterwards settles it at once.
    #[test]
    fn a_band_click_carries_the_score_held_for_that_band_and_a_contact_settles_it() {
        let mut o = osn(true, false);
        // Heard long enough before the click that the click is still a band change.
        hear(&mut o, 800, &["K1ABC"]);
        o.score_request(990).unwrap();
        o.score_done(990, ok(REPLY));
        o.on_band_click(1000, "K1ABC", "20m", "ft8", "needed", "decodedHere");
        o.on_logged(1300, "K1ABC", "20m", "FT8");
        let r: serde_json::Value = serde_json::from_str(&o.tick(1305)[0]).unwrap();
        assert!((r["p"].as_f64().unwrap() - 0.62).abs() < 1e-6, "{r}");
        assert_eq!(
            (&r["shown"], &r["ok"], &r["logged"]),
            (&false.into(), &true.into(), &true.into()),
            "{r}"
        );
    }

    /// Not reported: with the trial off (no tracker), in another mode, from a list that is not one
    /// of the four, with a rule that is no name, or for a call not shaped like one. CONTROL: the
    /// same click done right is.
    #[test]
    fn a_band_click_that_cannot_be_a_record_is_dropped() {
        let settle = 1000 + ::osn_outcome::QSY_CONTACT_S;
        let mut off = osn(false, true);
        off.on_band_click(1000, "K1ABC", "17m", "FT8", "needed", "nearRx");
        assert!(off.tick(settle).is_empty(), "trial off");
        let mut o = osn(true, false);
        for (call, mode, surface, rule) in [
            ("K1ABC", "CW", "needed", "nearRx"),
            ("K1ABC", "FT8", "roster", "nearRx"),
            ("K1ABC", "FT8", "needed", ""),
            ("K1ABC", "FT8", "needed", "near rx"),
            ("K1ABC", "FT8", "needed", "aRuleNameThatIsFarTooLong"),
            ("<...>", "FT8", "needed", "nearRx"),
        ] {
            o.on_band_click(1000, call, "17m", mode, surface, rule);
        }
        assert!(o.tick(settle).is_empty());
        o.on_band_click(2000, "K1ABC", "17m", "FT8", "needed", "nearRx");
        assert_eq!(o.tick(2000 + ::osn_outcome::QSY_CONTACT_S).len(), 1);
    }
}
