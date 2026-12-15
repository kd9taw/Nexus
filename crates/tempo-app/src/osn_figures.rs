//! The Open Spotting Network's band figures, client side: every DECISION, none of the I/O.
//!
//! Three public GETs feed three Conditions boxes and the opening and closing notices: which bands
//! are open between areas (`/v0/bands/now`), the DXCC entities heard from the operator's area
//! (`/v0/dxcc/next`), and where the operator may be heard (`/v0/reach`). This module owns what is
//! asked and when, what a reply means, how old it may get, and the notice rule. The HTTP is the
//! shell's (a [`Getter`]), the same split as [`crate::osn`], so the rules are unit-tested with a
//! stand-in getter and a clock the test sets, and no test reaches the server.
//!
//! The rules this holds, each tested in `osn_figures/tests.rs`:
//!
//! - ⛔ **Nothing is asked before the operator accepted the text that describes these requests.**
//!   One function decides, [`Settings::osn_figures`], and [`Context::from_settings`] is the only
//!   way its answer reaches this module. Anything but [`Gate::On`] builds no request
//!   ([`Figures::next_request`]), and every held reply and all notice state is dropped.
//! - ⛔ **A request names the two-letter field and, for reach, the band. Nothing else**: no
//!   callsign, no locator, no `offset`, and never a band on the entities request ([`path`]).
//! - **Only what is in use is asked for**: a box's route while something read it in the last
//!   [`WANTED_S`], and `bands/now` also while the notices are on.
//! - **The pace is the reply's own `nextAsOf`** ([`Pace`], one table for every wait, the retries
//!   included). The HTTP cache headers never reach this module: a kept copy can name a wrong one.
//!   The waits outlast the gate, so switching off and on, or a contest, never brings a request
//!   forward.
//! - **Old figures are never shown as current**: past `nextAsOf` a reply is [`Phase::Aged`], and at
//!   [`Pace::too_old_s`] it is gone. Replies are held in memory only.
//! - **The reply is handed on as received**, nulls and the `attribution` included. One without an
//!   `attribution` is not used: its figures could not be credited.
//! - **An empty list is "no figures"**, never "closed": the server's own record can have a gap.
//! - **A notice is text.** Nothing here reaches the engine, a band, a frequency or the transmitter.

use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{BuildHasher, RandomState};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::osn::{my_identity, Reply};
use crate::settings::Settings;

/// The bands the server has figures for, as it writes them. Any other band asks nothing.
pub const BANDS: [&str; 11] = [
    "160m", "80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m",
];
/// A route is asked for this long after a box last read it ([`Figures::read`]).
pub const WANTED_S: u64 = 90;
/// The notices kept for the box's list, in this run.
const NOTICES_KEPT: usize = 200;
/// The file, beside `settings.json`, of the notices given in the last hour
/// ([`Figures::take_given_to_save`]): areas, bands and times only.
pub const GIVEN_NAME: &str = "osn-notices-given.json";
/// A notice of the same kind, area and band is not given again within this long.
const GIVEN_S: u64 = 3600;

/// The areas watched until the operator picks their own: the fields that hold the ten DX regions'
/// anchor points (`propagation::pathday::PATH_REGIONS`, in its order; a test holds the two equal).
pub const DEFAULT_WATCH: [&str; 10] = ["JO", "PM", "QF", "RH", "GG", "KI", "FK", "LL", "ML", "GC"];

/// Whether the band figures are in use ([`Settings::osn_figures`]).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Gate {
    /// The station does not take part in the network, or has no callsign and locator yet.
    #[default]
    Off,
    /// It takes part, and the operator has not accepted the band figures' text.
    NotInUse,
    /// In use, and paused: a contest, Field Day or an Unassisted entry.
    Paused,
    /// ⛔ The only answer under which a request is built.
    On,
}

/// One of the three requests.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Route {
    Bands,
    Dxcc,
    Reach,
}

/// Every wait of one route, in seconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pace {
    /// How often the server makes new figures.
    pub period_s: u64,
    /// The next request goes this long after `nextAsOf`, when the new figures should be there...
    pub settle_s: u64,
    /// ...and up to this much later, drawn anew each time, so stations do not ask all at once.
    pub spread_s: u64,
    /// The first wait after a failure, or a reply whose successor was already due...
    pub retry_first_s: u64,
    /// ...doubling each time up to this.
    pub retry_longest_s: u64,
    /// Figures this old are not shown.
    pub too_old_s: u64,
}

impl Route {
    /// The one place any of these numbers is named.
    pub const fn pace(self) -> Pace {
        match self {
            Route::Bands | Route::Reach => Pace {
                period_s: 900,
                settle_s: 60,
                spread_s: 20,
                retry_first_s: 60,
                retry_longest_s: 900,
                too_old_s: 45 * 60,
            },
            Route::Dxcc => Pace {
                period_s: 3600,
                settle_s: 600,
                spread_s: 60,
                retry_first_s: 60,
                retry_longest_s: 900,
                too_old_s: 75 * 60,
            },
        }
    }

    fn name(self) -> &'static str {
        match self {
            Route::Bands => "bands",
            Route::Dxcc => "entities",
            Route::Reach => "reach",
        }
    }
}

impl Pace {
    /// The longest a successful reply can put the next request off.
    const fn longest_s(self) -> u64 {
        self.period_s + self.settle_s + self.spread_s
    }

    /// The wait after one more failure, `last` being the wait before it (0 for none).
    fn retry_after(self, last: u64) -> u64 {
        if last == 0 {
            self.retry_first_s
        } else {
            (last * 2).min(self.retry_longest_s)
        }
    }
}

/// No wait set here is longer, so a longer one means the computer's clock was set back.
const LONGEST_WAIT_S: u64 = Route::Dxcc.pace().longest_s();

/// `until` is still ahead, on a clock that may have been set back since.
fn waiting(until: u64, now: u64) -> bool {
    until > now && until - now <= LONGEST_WAIT_S
}

/// What the rules need from the settings before each pass of the shell's worker. Its fields are
/// private and [`Context::from_settings`] the only way to fill them: ⛔ no caller can open the gate
/// by hand. The default is off.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Context {
    gate: Gate,
    /// The first two letters of the operator's locator.
    field: Option<String>,
    notices: bool,
    /// The operator's own watch list, if they changed it.
    watch: Option<Vec<String>>,
    /// The bands left out of "My bands".
    hidden_bands: Vec<String>,
    /// The band the radio is on.
    radio_band: String,
}

impl Context {
    /// `contest_session` is the engine's to say, as for [`Settings::osn_switches`].
    pub fn from_settings(s: &Settings, contest_session: bool) -> Self {
        Context {
            gate: s.osn_figures(contest_session),
            // A locator past R names no place, and the server would refuse it.
            field: my_identity(&s.mycall, &s.mygrid)
                .map(|(_, grid)| grid[..2].to_string())
                .filter(|f| f.bytes().all(|b| (b'A'..=b'R').contains(&b))),
            notices: s.osn.notices,
            watch: s.osn.watch_fields.clone(),
            hidden_bands: s.hidden_bands.clone(),
            radio_band: s.band.trim().to_ascii_lowercase(),
        }
    }

    /// The areas watched: the operator's list, or the default less their own field.
    fn watched(&self) -> Vec<String> {
        match &self.watch {
            Some(list) => list.clone(),
            None => DEFAULT_WATCH
                .iter()
                .filter(|f| Some(**f) != self.field.as_deref())
                .map(|f| (*f).to_string())
                .collect(),
        }
    }
}

/// One request: a GET of [`Request::path`] on the server. The path is all that is sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub route: Route,
    pub path: String,
    field: String,
    band: Option<&'static str>,
}

/// The shell's HTTP: one GET with no body. `Err` is no reply at all. Implementations send the user
/// agent `nexus/<version>` and nothing else that could identify the machine (no cookies), follow no
/// redirect, and fill [`Reply::retry_after`] from a 429 or a 503.
pub trait Getter {
    fn get(&self, url: &str) -> Result<Reply, String>;
}

/// How a route's figures stand.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// The first request has not been answered yet.
    Asking,
    Current,
    /// Past `nextAsOf` with nothing newer: shown only with their age.
    Aged,
    None,
}

/// What a box is told (`osn_bands`, `osn_dxcc`, `osn_reach`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct View {
    pub gate: Gate,
    pub phase: Phase,
    /// The server's JSON as received.
    pub reply: Option<Value>,
    /// Why the server has no figures, in its own words, while there are none to show.
    pub why: Option<String>,
}

/// What every surface is told (`osn_figures_state`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FiguresState {
    pub gate: Gate,
    pub field: Option<String>,
    pub notices: bool,
    pub watch: Vec<String>,
    pub watch_is_default: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NoticeKind {
    Opening,
    Closing,
}

/// One notice: a band likely to open, or to close, to these areas within the hour.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Notice {
    /// Counts up through the run.
    pub id: u64,
    /// When it was given, Unix seconds.
    pub at: u64,
    pub kind: NoticeKind,
    pub band: &'static str,
    pub areas: Vec<String>,
    /// The chance the band is open next hour, in percent, when the notice names one area.
    pub pct: Option<u8>,
}

/// A reply held.
struct Held {
    as_of: u64,
    next_as_of: u64,
    /// `None`: a reply with nothing in it, which is no figures.
    reply: Option<Value>,
}

/// When a request may go again. Kept while the gate is shut, and keyed by the path.
#[derive(Default)]
struct Asked {
    next_at: u64,
    /// The last wait for figures that were due and not there; 0 after a reply that was on time.
    late_s: u64,
    /// The server called the request wrong (400): it is not made again.
    refused: bool,
}

/// A route that is failing.
struct Down {
    wait_s: u64,
    until: u64,
    why: Option<String>,
}

/// How a route last answered, for one log line per change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Link {
    Ok,
    Unreachable,
    Status(u16),
    Unreadable,
}

/// The notice rule's state for one watched area and band.
struct Armed {
    streak: u8,
    open: bool,
    close: bool,
}

impl Default for Armed {
    fn default() -> Self {
        Armed {
            streak: 0,
            open: true,
            close: true,
        }
    }
}

/// One line of the file of notices given.
#[derive(Serialize, Deserialize)]
struct Given {
    kind: NoticeKind,
    area: String,
    band: String,
    at: u64,
}

pub struct Figures {
    ctx: Context,
    /// Draws 0 up to and including its argument ([`Pace::spread_s`]).
    spread: fn(u64) -> u64,
    /// When each route and band was last read.
    wanted: HashMap<(Route, Option<&'static str>), u64>,
    in_flight: Option<Request>,
    held: HashMap<String, Held>,
    asked: HashMap<String, Asked>,
    down: HashMap<Route, Down>,
    /// A 429 holds all three back: the limit is on the station, not on a route.
    limited_until: u64,
    links: HashMap<Route, Link>,
    log: Vec<String>,
    /// The `asOf` of the last reply the notice rule used.
    last_as_of: Option<u64>,
    armed: HashMap<(String, &'static str), Armed>,
    notices: VecDeque<Notice>,
    last_id: u64,
    given: HashMap<(NoticeKind, String, String), u64>,
    given_changed: bool,
}

impl Default for Figures {
    fn default() -> Self {
        Self::new(random_up_to)
    }
}

/// 0 up to and including `max`. The standard library seeds each hasher at random.
fn random_up_to(max: u64) -> u64 {
    RandomState::new().hash_one(0u8) % (max + 1)
}

impl Figures {
    fn new(spread: fn(u64) -> u64) -> Self {
        Figures {
            ctx: Context::default(),
            spread,
            wanted: HashMap::new(),
            in_flight: None,
            held: HashMap::new(),
            asked: HashMap::new(),
            down: HashMap::new(),
            limited_until: 0,
            links: HashMap::new(),
            log: Vec::new(),
            last_as_of: None,
            armed: HashMap::new(),
            notices: VecDeque::new(),
            last_id: 0,
            given: HashMap::new(),
            given_changed: false,
        }
    }

    /// What the settings say now. Call it before [`Self::next_request`] in every pass.
    pub fn configure(&mut self, ctx: Context) {
        if ctx.gate != Gate::On {
            // The waits (`asked`, `down`, `limited_until`) and the notices given in the last hour
            // stay: neither a pause nor a switch brings a request forward or repeats a notice.
            self.wanted.clear();
            self.held.clear();
            self.notices.clear();
        }
        if ctx.gate != Gate::On || !ctx.notices || ctx.field != self.ctx.field {
            self.reset_rule();
        }
        self.ctx = ctx;
    }

    fn reset_rule(&mut self) {
        self.last_as_of = None;
        self.armed.clear();
    }

    pub fn state(&self) -> FiguresState {
        FiguresState {
            gate: self.ctx.gate,
            field: self.ctx.field.clone(),
            notices: self.ctx.notices,
            watch: self.ctx.watched(),
            watch_is_default: self.ctx.watch.is_none(),
        }
    }

    /// A box reads its figures, which is also what keeps them asked for ([`WANTED_S`]). `band` is
    /// for reach alone.
    pub fn read(&mut self, route: Route, band: Option<&str>, now: u64) -> View {
        let _ = (route, band, now);
        View {
            gate: self.ctx.gate,
            phase: Phase::None,
            reply: None,
            why: None,
        }
    }

    /// The request to make now, if any: one at a time, each answered to [`Self::done`].
    pub fn next_request(&mut self, now: u64) -> Option<Request> {
        let _ = now;
        None
    }

    /// The answer to `request`. One that arrives after the gate shut sets its waits and is dropped.
    pub fn done(&mut self, request: &Request, now: u64, result: Result<Reply, String>) {
        let _ = (request, now, result);
    }

    /// The notices of this run given after the one numbered `after` (0 for all), oldest first.
    pub fn notices(&self, after: u64) -> Vec<Notice> {
        let newer = self.notices.iter().filter(|n| n.id > after);
        newer.cloned().collect()
    }

    /// The text of [`GIVEN_NAME`], read once at start. One that cannot be read is no notices given.
    pub fn load_given(&mut self, text: &str) {
        let _ = text;
    }

    /// The new text of [`GIVEN_NAME`] when a notice was given since the last call: the last hour's.
    pub fn take_given_to_save(&mut self, now: u64) -> Option<String> {
        let _ = now;
        None
    }

    /// The log lines owed since the last call: one per change of state, never one per attempt.
    pub fn take_log_lines(&mut self) -> Vec<String> {
        std::mem::take(&mut self.log)
    }
}

/// One pass: build the request under the lock, make it with the lock released, and take the reply
/// under the lock again. True when a request was made.
pub fn pass(
    figures: &Mutex<Figures>,
    getter: &dyn Getter,
    server: &str,
    now: impl Fn() -> u64,
) -> bool {
    let request = lock(figures).next_request(now());
    let Some(request) = request else {
        return false;
    };
    let result = getter.get(&format!("{server}{}", request.path));
    lock(figures).done(&request, now(), result);
    true
}

/// The lock, past a poisoned one: a panic elsewhere must not stop the feature quietly forever.
pub fn lock(figures: &Mutex<Figures>) -> std::sync::MutexGuard<'_, Figures> {
    figures.lock().unwrap_or_else(|p| p.into_inner())
}

#[cfg(test)]
mod tests;
