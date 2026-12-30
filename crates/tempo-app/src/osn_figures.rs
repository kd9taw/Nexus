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
//!   forward. A reply no newer than the last, or whose own next set was already due, is late. The
//!   minute before anything is asked again, and a server's own hold, are counted on a clock nobody
//!   can set ([`Wait`]).
//! - **Old figures are never shown as current**: past `nextAsOf` a reply is [`Phase::Aged`], and at
//!   [`Pace::too_old_s`] it is gone, counted from its `asOf` and from when it came, so a wrong
//!   computer clock cannot keep it. One whose dates cannot be right is aged from the start
//!   ([`Came::doubtful`]). Replies are held in memory only.
//! - **The reply is handed on as received**, nulls and the `attribution` included. One without an
//!   `attribution` is not used: its figures could not be credited.
//! - **An empty list is "no figures"**, never "closed": the server's own record can have a gap.
//! - **A notice is text.** Nothing here reaches the engine, a band, a frequency or the transmitter.

use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{BuildHasher, RandomState};
use std::sync::Mutex;
use std::time::Instant;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use crate::osn::{ask, my_identity, Leave, Reply, MAX_RETRY_AFTER_S};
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

/// The areas watched until the operator picks their own: the fields that hold the DX regions'
/// anchor points (`propagation::pathday::PATH_REGIONS`, in its order; a test holds the two equal).
/// [`NORTH_AMERICA`] is watched from outside it only.
pub const DEFAULT_WATCH: [&str; 11] = [
    "JO",
    NORTH_AMERICA,
    "PM",
    "QF",
    "RH",
    "GG",
    "KI",
    "FK",
    "LL",
    "ML",
    "GC",
];
const NORTH_AMERICA: &str = "EN";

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

/// A reply dated further ahead of the computer's clock than this has a wrong date, or the clock is
/// wrong. A clock that nobody sets takes months to drift five minutes, and a wrong date inside them
/// can pass for current no longer than that, a third of the shortest period.
const AHEAD_S: u64 = 300;

/// A wait before the next request.
#[derive(Clone, Copy)]
struct Wait {
    /// When it was set, on a clock that nobody can set...
    from: Instant,
    /// ...on which it lasts at least this long, whatever the computer's clock does...
    least_s: u64,
    /// ...and at most this long.
    wait_s: u64,
    /// Between the two it ends at this time on the computer's clock, which runs on while the
    /// computer sleeps.
    until: u64,
}

impl Wait {
    /// `wait_s` from now: never under the first retry's, nor under what the server asked for.
    fn new(route: Route, wait_s: u64, held_s: u64, now: u64, from: Instant) -> Self {
        let least_s = route.pace().retry_first_s.max(held_s);
        let wait_s = wait_s.max(least_s);
        Wait {
            from,
            least_s,
            wait_s,
            until: now + wait_s,
        }
    }

    fn over(&self, now: u64, steady: Instant) -> bool {
        let run = steady.saturating_duration_since(self.from).as_secs();
        run >= self.least_s && (now >= self.until || run >= self.wait_s)
    }
}

/// Figures dated `as_of` replace those dated `last`: they are newer, or `last` is ahead of the clock
/// and so may be a wrong date that nothing would ever be newer than. The same date never does, so a
/// clock that runs slow does not make one reply into two.
fn replaces(as_of: u64, last: u64, now: u64) -> bool {
    as_of > last || (last > now && as_of != last)
}

/// What the rules need from the settings before each pass of the shell's worker. Its fields are
/// private and [`Context::from_settings`] the only way to fill them, but for the one
/// [`Context::with_north_america`] sets: ⛔ no caller can open the gate by hand. The default is off.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Context {
    gate: Gate,
    /// The first two letters of the operator's locator.
    field: Option<String>,
    notices: bool,
    /// The operator's own watch list, if they changed it.
    watch: Option<Vec<String>>,
    /// North America is one of the far regions: the station is outside it.
    north_america: bool,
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
            north_america: false,
            hidden_bands: s.hidden_bands.clone(),
            radio_band: s.band.trim().to_ascii_lowercase(),
        }
    }

    /// Whether North America is one of the far regions, which the shell knows from the locator
    /// (`propagation::in_north_america`).
    pub fn with_north_america(self, north_america: bool) -> Self {
        Context {
            north_america,
            ..self
        }
    }

    /// The areas watched: the operator's list, or the default less their own field.
    fn watched(&self) -> Vec<String> {
        match &self.watch {
            Some(list) => list.clone(),
            None => DEFAULT_WATCH
                .iter()
                .filter(|f| Some(**f) != self.field.as_deref())
                .filter(|f| self.north_america || **f != NORTH_AMERICA)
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

/// ⛔ What leaves the machine. `None` for a band the server has no figures for.
fn request(route: Route, field: &str, band: Option<&str>) -> Option<Request> {
    let band = match route {
        Route::Reach => Some(known_band(band?)?),
        _ => None,
    };
    let path = match route {
        Route::Bands => format!("/v0/bands/now?field={field}"),
        Route::Dxcc => format!("/v0/dxcc/next?field={field}"),
        Route::Reach => format!("/v0/reach?square={field}&band={}", band?),
    };
    Some(Request {
        route,
        path,
        field: field.to_string(),
        band,
    })
}

fn known_band(band: &str) -> Option<&'static str> {
    let band = band.trim();
    BANDS.into_iter().find(|b| b.eq_ignore_ascii_case(band))
}

/// The shell's HTTP: one GET with no body. `Err` is no reply at all. Implementations send the user
/// agent `nexus/<version>` and nothing else that could identify the machine (no cookies), follow no
/// redirect, and fill [`Reply::retry_after`] from a 429 or a 503.
pub trait Getter {
    /// Takes the settings as they are at this moment into `figures`, [`ask`]'s first step. False
    /// when nothing may start now: the engine is busy, or Nexus is closing. A getter that does not
    /// read them starts nothing.
    fn take_present(&self, _figures: &Mutex<Figures>) -> bool {
        false
    }
    fn get(&self, leave: Leave, url: &str) -> Result<Reply, String>;
}

/// How a route's figures stand.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// The first request has not been answered yet.
    Asking,
    Current,
    /// Past `nextAsOf` with nothing newer, or with dates that cannot be right: shown only with
    /// their age.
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
    /// North America is one of the far regions here, so the screens name its area so.
    pub north_america: bool,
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

/// The figures a reply brought, and when they first came.
#[derive(Clone, Copy)]
struct Came {
    as_of: u64,
    next_as_of: u64,
    /// Dated ahead of the computer's clock when they came, or their next set more than a period
    /// off: nobody can tell how old they are.
    doubtful: bool,
    /// On the computer's clock...
    at: u64,
    /// ...and on one that nobody can set.
    steady: Instant,
}

impl Came {
    /// Not to be shown any more: `limit_s` past their `asOf`, or past their coming. The second
    /// holds where the computer's clock is wrong. The steady clock may stand still while the
    /// computer sleeps, so a clock known to be slow (the figures are ahead of it) counts too.
    fn too_old(&self, limit_s: u64, now: u64, steady: Instant) -> bool {
        now.saturating_sub(self.as_of) >= limit_s
            || steady.saturating_duration_since(self.steady).as_secs() >= limit_s
            || (self.as_of > now && now.saturating_sub(self.at) >= limit_s)
    }

    fn current(&self, now: u64) -> bool {
        !self.doubtful && !ahead(self.as_of, now) && now < self.next_as_of
    }

    /// These figures take the place of `last`: newer ones do ([`replaces`]), and any others do when
    /// `last` is doubtful. The same set again only does when its next time has been put right.
    fn replaces(&self, last: &Came, now: u64) -> bool {
        if self.as_of == last.as_of {
            last.doubtful && !self.doubtful && self.next_as_of != last.next_as_of
        } else {
            last.doubtful || replaces(self.as_of, last.as_of, now)
        }
    }
}

/// Dated further ahead of the computer's clock than a slow clock explains.
fn ahead(as_of: u64, now: u64) -> bool {
    as_of > now.saturating_add(AHEAD_S)
}

/// A reply held.
struct Held {
    came: Came,
    /// `None`: a reply with nothing in it, which is no figures.
    reply: Option<Value>,
}

/// When a request may go again. Kept while the gate is shut, and keyed by the path.
#[derive(Default)]
struct Asked {
    wait: Option<Wait>,
    /// The last retry's wait, an unreadable reply or old figures included; 0 after new figures.
    late_s: u64,
    /// The newest figures this path was answered with, shown or not.
    newest: Option<Came>,
    /// The server called the request wrong (400): it is not made again.
    refused: bool,
}

/// A route that is failing.
struct Down {
    wait: Wait,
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
    /// The steady clock ([`Came::steady`]). It is handed the computer's time, which only a test's
    /// clock reads.
    steady: fn(u64) -> Instant,
    /// When each route and band was last read.
    wanted: HashMap<(Route, Option<&'static str>), u64>,
    in_flight: Option<Request>,
    held: HashMap<String, Held>,
    asked: HashMap<String, Asked>,
    down: HashMap<Route, Down>,
    /// A 429 holds all three back: the limit is on the station, not on a route.
    limited: Option<Wait>,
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

/// A steady clock that runs with the time a test passes ([`Figures::steady_in_step`]).
#[cfg(any(test, feature = "test-util"))]
fn in_step(now: u64) -> Instant {
    static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    *START.get_or_init(Instant::now) + std::time::Duration::from_secs(now)
}

impl Figures {
    fn new(spread: fn(u64) -> u64) -> Self {
        Figures {
            ctx: Context::default(),
            spread,
            steady: |_| Instant::now(),
            wanted: HashMap::new(),
            in_flight: None,
            held: HashMap::new(),
            asked: HashMap::new(),
            down: HashMap::new(),
            limited: None,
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

    /// For tests alone, another crate's included: they move the time by the `now` they pass, and
    /// this makes the steady clock run with it, so that a wait can end without being sat through.
    /// The waits themselves are unchanged. No shipped build has it: `test-util` is a
    /// dev-dependency's feature.
    #[cfg(any(test, feature = "test-util"))]
    pub fn steady_in_step(&mut self) {
        self.steady = in_step;
    }

    /// What the settings say now. Call it before [`Self::next_request`] in every pass.
    pub fn configure(&mut self, ctx: Context) {
        if ctx.gate != Gate::On {
            // The waits (`asked`, `down`, `limited`) and the notices given in the last hour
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
            north_america: self.ctx.north_america,
        }
    }

    /// The operator's request for `route`, if there is one to make at all.
    fn request(&self, route: Route, band: Option<&str>) -> Option<Request> {
        request(route, self.ctx.field.as_deref()?, band)
    }

    /// A box reads its figures, which is also what keeps them asked for ([`WANTED_S`]). `band` is
    /// for reach alone.
    pub fn read(&mut self, route: Route, band: Option<&str>, now: u64) -> View {
        let none = View {
            gate: self.ctx.gate,
            phase: Phase::None,
            reply: None,
            why: None,
        };
        if self.ctx.gate != Gate::On {
            return none;
        }
        let Some(request) = self.request(route, band) else {
            return none;
        };
        self.wanted.insert((route, request.band), now);
        let steady = (self.steady)(now);
        if let Some(held) = self.held.get(&request.path) {
            let limit_s = route.pace().too_old_s;
            if !held.came.too_old(limit_s, now, steady) {
                if let Some(reply) = &held.reply {
                    let current = held.came.current(now);
                    return View {
                        phase: if current { Phase::Current } else { Phase::Aged },
                        reply: Some(reply.clone()),
                        ..none
                    };
                }
            }
        }
        if let Some(down) = self.down.get(&route) {
            return View {
                why: down.why.clone(),
                ..none
            };
        }
        if self.asked.contains_key(&request.path) || self.limited(now, steady) {
            return none;
        }
        View {
            phase: Phase::Asking,
            ..none
        }
    }

    fn limited(&self, now: u64, steady: Instant) -> bool {
        self.limited.is_some_and(|w| !w.over(now, steady))
    }

    /// The request to make now, if any: one at a time, each answered to [`Self::done`].
    pub fn next_request(&mut self, now: u64) -> Option<Request> {
        // ⛔ The gate, before anything else.
        if self.ctx.gate != Gate::On {
            return None;
        }
        let (limit_s, steady) = (Route::Dxcc.pace().too_old_s, (self.steady)(now));
        self.held
            .retain(|_, h| !h.came.too_old(limit_s, now, steady));
        self.wanted.retain(|_, at| now.abs_diff(*at) < WANTED_S);
        if self.in_flight.is_some() || self.limited(now, steady) {
            return None;
        }
        let mut routes = Vec::new();
        if self.ctx.notices || self.wanted.contains_key(&(Route::Bands, None)) {
            routes.push((Route::Bands, None));
        }
        if self.wanted.contains_key(&(Route::Dxcc, None)) {
            routes.push((Route::Dxcc, None));
        }
        for band in BANDS {
            if self.wanted.contains_key(&(Route::Reach, Some(band))) {
                routes.push((Route::Reach, Some(band)));
            }
        }
        let due = routes
            .into_iter()
            .filter_map(|(route, band)| self.request(route, band))
            .find(|r| {
                let asked = self.asked.get(&r.path);
                let down = self.down.get(&r.route);
                let waiting = |w: Wait| !w.over(now, steady);
                !asked.is_some_and(|a| a.refused || a.wait.is_some_and(waiting))
                    && !down.is_some_and(|d| waiting(d.wait))
            })?;
        self.in_flight = Some(due.clone());
        Some(due)
    }

    /// The answer to `request`. One that arrives after the gate shut sets its waits and is dropped.
    pub fn done(&mut self, request: &Request, now: u64, result: Result<Reply, String>) {
        if self.in_flight.as_ref() != Some(request) {
            return;
        }
        self.in_flight = None;
        let route = request.route;
        let steady = (self.steady)(now);
        let reply = match result {
            Ok(reply) => reply,
            Err(_) => return self.failed(request, now, 0, None, Link::Unreachable),
        };
        match reply.status {
            200 => match parse(request, &reply.body) {
                Some(figures) => self.answered(request, now, figures),
                None => {
                    // Asking again sooner would not change the shape of the answer.
                    self.down.remove(&route);
                    let asked = self.asked.entry(request.path.clone()).or_default();
                    asked.wait = Some(Wait::new(route, route.pace().period_s, 0, now, steady));
                    asked.late_s = route.pace().retry_longest_s;
                    self.set_link(route, Link::Unreadable);
                }
            },
            400 => {
                self.down.remove(&route);
                self.asked.entry(request.path.clone()).or_default().refused = true;
                let why: String = why(&reply.body)
                    .unwrap_or_default()
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(200)
                    .collect();
                self.log.push(format!(
                    "the Open Spotting Network refused the {} request; it is not made again: {why}",
                    route.name()
                ));
            }
            status => {
                let held = match status {
                    429 | 503 => reply.retry_after.unwrap_or(0).min(MAX_RETRY_AFTER_S),
                    _ => 0,
                };
                let why = (status == 503).then(|| why(&reply.body)).flatten();
                self.failed(request, now, held, why, Link::Status(status));
                if status == 429 {
                    self.limited = Some(self.down[&route].wait);
                }
            }
        }
    }

    /// No figures came: the route waits, longer each time, and never less than the server asked.
    fn failed(
        &mut self,
        request: &Request,
        now: u64,
        held_s: u64,
        why: Option<String>,
        link: Link,
    ) {
        let route = request.route;
        let wait_s = route.pace().retry_after(self.last_wait(request));
        let wait = Wait::new(route, wait_s, held_s, now, (self.steady)(now));
        self.down.insert(route, Down { wait, why });
        self.asked.entry(request.path.clone()).or_default();
        self.set_link(route, link);
    }

    /// The wait before this retry, whatever it was for: a failure and old figures in turn lengthen
    /// the wait as two failures do.
    fn last_wait(&self, request: &Request) -> u64 {
        let down = self.down.get(&request.route).map_or(0, |d| d.wait.wait_s);
        let late = self.asked.get(&request.path).map_or(0, |a| a.late_s);
        down.max(late)
    }

    fn answered(&mut self, request: &Request, now: u64, figures: Parsed) {
        let route = request.route;
        let pace = route.pace();
        let last = self.last_wait(request);
        self.down.remove(&route);
        self.set_link(route, Link::Ok);
        let steady = (self.steady)(now);
        let dated_ahead = ahead(figures.as_of, now);
        let latest = figures.as_of.saturating_add(pace.period_s);
        let mut came = Came {
            as_of: figures.as_of,
            next_as_of: figures.next_as_of,
            doubtful: dated_ahead || figures.next_as_of > latest,
            at: now,
            steady,
        };
        let asked = self.asked.entry(request.path.clone()).or_default();
        // The next set is never more than a period after this one. After a date ahead of the clock
        // it is looked for at the next whole period, which is when the server makes them; but only
        // once: if the next date is ahead too it is the clock that is slow, its whole periods are
        // the wrong moments, and keeping to the replies' own times brings the two into step.
        let next = if dated_ahead && !asked.newest.is_some_and(|last| last.doubtful) {
            (now / pace.period_s + 1) * pace.period_s
        } else {
            figures.next_as_of.min(latest)
        };
        let new = asked.newest.is_none_or(|last| came.replaces(&last, now));
        if let Some(last) = asked.newest.filter(|last| last.as_of == came.as_of) {
            // The same figures again are as old as when they first came, and no less doubtful.
            came.at = last.at;
            came.steady = last.steady;
            came.doubtful |= last.doubtful && !new;
        }
        if new {
            asked.newest = Some(came);
        }
        let settled = next.saturating_add(pace.settle_s);
        let wait_s = if new && settled > now {
            asked.late_s = 0;
            (settled.saturating_add((self.spread)(pace.spread_s)) - now).min(pace.longest_s())
        } else {
            // Still the old figures, or new ones whose successor should be there already.
            asked.late_s = pace.retry_after(last);
            asked.late_s
        };
        asked.wait = Some(Wait::new(route, wait_s, 0, now, steady));
        if self.ctx.gate != Gate::On || self.ctx.field.as_deref() != Some(&request.field) {
            return;
        }
        // A notice says "within the hour" and carries no age, so it comes from figures whose next
        // set is not overdue, and never from doubtful ones. Others have no part in the rule.
        let overdue = now > settled.saturating_add(pace.spread_s);
        if route == Route::Bands
            && self.ctx.notices
            && !came.doubtful
            && !overdue
            && !came.too_old(pace.too_old_s, now, steady)
        {
            self.notice(now, figures.as_of, &figures.out);
        }
        // Doubtful figures do not take the place of good ones that are still current.
        let held = self.held.get(&request.path);
        if held
            .is_none_or(|h| came.replaces(&h.came, now) && !(came.doubtful && h.came.current(now)))
        {
            self.held.insert(
                request.path.clone(),
                Held {
                    came,
                    reply: figures.reply,
                },
            );
        }
    }

    /// The notice rule, as the network measured it; a threshold changed here leaves its figures
    /// behind. Opening: closed now, and 0.70 or more on two replies in a row. Closing: open now,
    /// and 0.15 or less. Neither is repeated until the band flips or the chance moves back past
    /// 0.60 or 0.25. A reply that does not follow the last by exactly one period starts afresh, and
    /// an area or band that a reply does not list starts its count of two again.
    fn notice(&mut self, now: u64, as_of: u64, out: &[(String, Vec<BandFigure>)]) {
        if self
            .last_as_of
            .is_some_and(|last| !replaces(as_of, last, now))
        {
            return;
        }
        if self.last_as_of != as_of.checked_sub(Route::Bands.pace().period_s) {
            self.armed.clear();
        }
        self.last_as_of = Some(as_of);
        let watched: HashSet<String> = self.ctx.watched().into_iter().collect();
        self.armed.retain(|(area, _), _| watched.contains(area));
        let mut listed: HashSet<(&str, &'static str)> = HashSet::new();
        let mut found: Vec<(NoticeKind, &'static str, String, f64)> = Vec::new();
        for (area, bands) in out.iter().filter(|(area, _)| watched.contains(area)) {
            for entry in bands {
                let Some(band) = known_band(&entry.band) else {
                    continue;
                };
                // One reply counts once, even if it lists the pair twice.
                if !listed.insert((area, band)) {
                    continue;
                }
                let armed = self.armed.entry((area.clone(), band)).or_default();
                let (Some(open), Some(next)) = (entry.open, entry.next) else {
                    armed.streak = 0;
                    continue;
                };
                if !open {
                    armed.close = true;
                    armed.streak = if next >= 0.70 {
                        (armed.streak + 1).min(2)
                    } else {
                        0
                    };
                    if armed.open && armed.streak >= 2 {
                        armed.open = false;
                        found.push((NoticeKind::Opening, band, area.clone(), next));
                    } else if next < 0.60 {
                        armed.open = true;
                    }
                } else {
                    armed.open = true;
                    armed.streak = 0;
                    if armed.close && next <= 0.15 {
                        armed.close = false;
                        found.push((NoticeKind::Closing, band, area.clone(), next));
                    } else if next > 0.25 {
                        armed.close = true;
                    }
                }
            }
        }
        for ((area, band), armed) in &mut self.armed {
            if !listed.contains(&(area.as_str(), *band)) {
                armed.streak = 0;
            }
        }
        // From here notices are only left out, and the rule's state above never knows.
        found.retain(|(kind, band, area, _)| {
            let wanted = match kind {
                NoticeKind::Opening => !self.ctx.hidden_bands.iter().any(|b| b == band),
                NoticeKind::Closing => self.ctx.radio_band == *band,
            };
            let given = self
                .given
                .get(&(*kind, area.clone(), (*band).to_string()))
                .is_some_and(|at| now.abs_diff(*at) < GIVEN_S);
            wanted && !given
        });
        for kind in [NoticeKind::Opening, NoticeKind::Closing] {
            for band in BANDS {
                let these: Vec<_> = found
                    .iter()
                    .filter(|(k, b, ..)| *k == kind && *b == band)
                    .collect();
                let pct = match these[..] {
                    [] => continue,
                    // 0 to 1 (`chance`), so the cast is exact.
                    [(.., next)] => Some((next * 100.0).round() as u8),
                    _ => None,
                };
                let areas: Vec<String> = these.iter().map(|(_, _, a, _)| a.clone()).collect();
                for area in &areas {
                    self.given
                        .insert((kind, area.clone(), band.to_string()), now);
                }
                self.given_changed = true;
                self.last_id += 1;
                self.notices.push_back(Notice {
                    id: self.last_id,
                    at: now,
                    kind,
                    band,
                    areas,
                    pct,
                });
            }
        }
        while self.notices.len() > NOTICES_KEPT {
            self.notices.pop_front();
        }
    }

    /// The notices of this run given after the one numbered `after` (0 for all), oldest first.
    pub fn notices(&self, after: u64) -> Vec<Notice> {
        let newer = self.notices.iter().filter(|n| n.id > after);
        newer.cloned().collect()
    }

    /// The text of [`GIVEN_NAME`], read once at start. One that cannot be read is no notices given.
    pub fn load_given(&mut self, text: &str) {
        let given: Vec<Given> = serde_json::from_str(text).unwrap_or_default();
        self.given
            .extend(given.into_iter().map(|g| ((g.kind, g.area, g.band), g.at)));
    }

    /// The new text of [`GIVEN_NAME`] when a notice was given since the last call: the last hour's.
    pub fn take_given_to_save(&mut self, now: u64) -> Option<String> {
        if !std::mem::take(&mut self.given_changed) {
            return None;
        }
        self.given.retain(|_, at| now.abs_diff(*at) < GIVEN_S);
        let given: Vec<Given> = self
            .given
            .iter()
            .map(|((kind, area, band), at)| Given {
                kind: *kind,
                area: area.clone(),
                band: band.clone(),
                at: *at,
            })
            .collect();
        serde_json::to_string(&given).ok()
    }

    /// The log lines owed since the last call: one per change of state, never one per attempt.
    pub fn take_log_lines(&mut self) -> Vec<String> {
        std::mem::take(&mut self.log)
    }

    fn set_link(&mut self, route: Route, link: Link) {
        if self.links.insert(route, link) == Some(link) {
            return;
        }
        let what = match link {
            Link::Ok => "the server is answering".to_string(),
            Link::Unreachable => "the server cannot be reached; backing off".to_string(),
            Link::Status(status) => format!("the server answered {status}; backing off"),
            Link::Unreadable => "the server's answer could not be read".to_string(),
        };
        self.log.push(format!(
            "Open Spotting Network band figures ({}): {what}",
            route.name()
        ));
    }
}

/// One pass ([`ask`]): build the request under the lock, make it with the lock released, and take the
/// reply under the lock again. True when a request was made.
pub fn pass(
    figures: &Mutex<Figures>,
    getter: &dyn Getter,
    server: &str,
    now: impl Fn() -> u64,
) -> bool {
    let asked = ask(
        figures,
        |figures| getter.take_present(figures),
        |f| f.next_request(now()),
        |leave, request| {
            let result = getter.get(leave, &format!("{server}{}", request.path));
            (request, result)
        },
    );
    let Some((request, result)) = asked else {
        return false;
    };
    lock(figures).done(&request, now(), result);
    true
}

/// The lock, past a poisoned one: a panic elsewhere must not stop the feature quietly forever.
pub fn lock(figures: &Mutex<Figures>) -> std::sync::MutexGuard<'_, Figures> {
    figures.lock().unwrap_or_else(|p| p.into_inner())
}

// ---- the replies ----

/// What the rules take from a reply.
struct Parsed {
    as_of: u64,
    next_as_of: u64,
    /// The reply as received, or `None` when it has no figures in it.
    reply: Option<Value>,
    /// `bands/now` alone: each far area's outbound bands.
    out: Vec<(String, Vec<BandFigure>)>,
}

/// The keys every reply has.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Head {
    v: u64,
    as_of: u64,
    next_as_of: u64,
    attribution: String,
}

#[derive(Deserialize)]
struct BandsBody {
    field: String,
    regions: Vec<Region>,
}

#[derive(Deserialize)]
struct Region {
    field: String,
    out: Vec<BandFigure>,
    #[serde(rename = "in")]
    _in: Vec<BandFigure>,
}

#[derive(Debug, Clone, Deserialize)]
struct BandFigure {
    band: String,
    open: Option<bool>,
    #[serde(default, deserialize_with = "chance")]
    next: Option<f64>,
}

#[derive(Deserialize)]
struct DxccBody {
    field: String,
    measured: bool,
    entities: Vec<Entity>,
}

#[derive(Deserialize)]
struct Entity {
    #[serde(rename = "id")]
    _id: u64,
    #[serde(rename = "bands")]
    _bands: Vec<EntityBand>,
}

#[derive(Deserialize)]
struct EntityBand {
    #[serde(rename = "band")]
    _band: String,
    #[serde(rename = "heard")]
    _heard: Option<bool>,
    #[serde(rename = "next", default, deserialize_with = "chance")]
    _next: Option<f64>,
}

#[derive(Deserialize)]
struct ReachBody {
    square: String,
    band: String,
    fields: Vec<ReachField>,
}

#[derive(Deserialize)]
struct ReachField {
    #[serde(rename = "field")]
    _field: String,
    #[serde(rename = "chance", default, deserialize_with = "chance")]
    _chance: Option<f64>,
    #[serde(rename = "receivers")]
    _receivers: Option<u64>,
}

/// A chance, 0 to 1, or null. Anything else is not a reply this build can read.
fn chance<'de, D: Deserializer<'de>>(de: D) -> Result<Option<f64>, D::Error> {
    let chance = Option::<f64>::deserialize(de)?;
    if chance.is_some_and(|c| !(0.0..=1.0).contains(&c)) {
        return Err(serde::de::Error::custom("a chance outside 0 to 1"));
    }
    Ok(chance)
}

/// A 200's body, if it answers `request` in the shape this build knows. Keys it does not know are
/// let through.
fn parse(request: &Request, body: &str) -> Option<Parsed> {
    let reply: Value = serde_json::from_str(body).ok()?;
    let head = Head::deserialize(&reply).ok()?;
    if head.v != 1 || head.attribution.trim().is_empty() || head.next_as_of <= head.as_of {
        return None;
    }
    let mut out = Vec::new();
    let (answers, empty) = match request.route {
        Route::Bands => {
            let b = BandsBody::deserialize(&reply).ok()?;
            out = b.regions.into_iter().map(|r| (r.field, r.out)).collect();
            (b.field == request.field, out.is_empty())
        }
        Route::Dxcc => {
            let b = DxccBody::deserialize(&reply).ok()?;
            // `measured: false` comes with no entities and is an answer of its own: "no measure".
            let empty = b.measured && b.entities.is_empty();
            (b.field == request.field, empty)
        }
        Route::Reach => {
            let b = ReachBody::deserialize(&reply).ok()?;
            let answers = b.square == request.field && Some(b.band.as_str()) == request.band;
            (answers, b.fields.is_empty())
        }
    };
    answers.then_some(Parsed {
        as_of: head.as_of,
        next_as_of: head.next_as_of,
        reply: (!empty).then_some(reply),
        out,
    })
}

/// A refusal's `why`, as the server sent it.
fn why(body: &str) -> Option<String> {
    let body: Value = serde_json::from_str(body).ok()?;
    body.get("why")?.as_str().map(str::to_string)
}

#[cfg(test)]
mod tests;
