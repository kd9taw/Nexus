//! Catching up: the spots a human DX-cluster node already holds, asked for once after the login,
//! so the lists do not start empty.
//!
//! **The question** is [`ASK`], `SH/DX/50`: DXSpider and AR-Cluster read a count written that way
//! and CC Cluster documents it.
//!
//! **The answer** is not the live line, on purpose, so that nobody takes an old spot for a new one:
//!
//! ```text
//!  21074.0  IZ5NSH      20-Jun-2025 1843Z  FT8 +03dB 2027Hz             <EA4GUB>
//! ```
//!
//! DXSpider writes exactly that (its `Spot::formatl`), newest first; CC Cluster the same, oldest
//! first. A line in any other shape is passed over, as any other text from a node is. The command
//! that answers in live `DX de` lines (`SH/FDX`) is never used: those carry no date, and nothing
//! could tell them from a spot made now.
//!
//! **How old a spot is** comes from the NODE's clock ([`Asking::clock`]) and the date and time on
//! the line. The computer's clock, which may be wrong, stands in only where the node gives none.
//!
//! **A node that answers in the live form all the same** is caught by the time on the line, if its
//! prompt gives its date and time: see [`Asking::took_as_past`].
//!
//! **What a node can do with it** is bounded: a line counts only while an answer is due
//! ([`LISTEN`]), at most [`LINES`] of them, each at most [`LINE_MAX`] bytes with no control
//! character. Nothing read here is ever sent to a node.

use super::{is_time_token, ClusterSpot};
use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// What Nexus asks a node: its last [`LINES`] spots.
pub(super) const ASK: &str = "SH/DX/50\r\n";
/// How many lines of an answer are read. DXSpider gives at most 100.
const LINES: usize = 50;
/// How long after the question an answer is read.
const LISTEN: Duration = Duration::from_secs(60);
/// The longest line read as a spot. Nodes write 80 columns, up to 130 when a user sets it.
const LINE_MAX: usize = 256;
/// How far ahead of the node's clock a spot may be: the line and the clock are both cut to the
/// minute, and a node's spots come from other nodes' clocks.
const AHEAD_SECS: i64 = 120;
/// How far behind the node's clock a line in the live form may be and still count as live while an
/// answer is due. Wide on purpose: a live spot comes within a minute or two, and one held back
/// would cost an alert.
const LATE_SECS: i64 = 10 * 60;
/// The least time between two questions to one node, however often it drops the session.
const ASK_EVERY: Duration = Duration::from_secs(10 * 60);
/// How long a node must have been away before its spots are asked for again. A shorter gap costs a
/// spot or two, which the other node had.
const AWAY: Duration = Duration::from_secs(2 * 60);

/// When each node was last asked, and when its last session ended. One for the whole program: a
/// feed that is stopped and started again must not forget that it asked.
#[derive(Debug, Default)]
pub struct RecentAsks {
    nodes: BTreeMap<String, Asked>,
}

#[derive(Debug, Default, Clone, Copy)]
struct Asked {
    asked: Option<Instant>,
    left: Option<Instant>,
}

impl RecentAsks {
    pub const fn new() -> Self {
        Self {
            nodes: BTreeMap::new(),
        }
    }

    /// Whether a session that begins at `now` has spots to catch up on.
    fn missed(&self, host: &str, now: Instant) -> bool {
        self.nodes.get(host).is_none_or(|n| {
            n.asked.is_none()
                || n.left
                    .is_none_or(|left| now.saturating_duration_since(left) >= AWAY)
        })
    }

    /// Take the right to ask `host` now, unless it was asked less than [`ASK_EVERY`] ago.
    fn take(&mut self, host: &str, now: Instant) -> bool {
        let node = self.nodes.entry(host.to_string()).or_default();
        if node
            .asked
            .is_some_and(|at| now.saturating_duration_since(at) < ASK_EVERY)
        {
            return false;
        }
        node.asked = Some(now);
        true
    }

    /// A session the node had accepted ended.
    fn left(&mut self, host: &str, now: Instant) {
        self.nodes.entry(host.to_string()).or_default().left = Some(now);
    }
}

/// How a feed catches up: what [`run_catching_up`](super::run_catching_up) needs beside the live
/// feed's own arguments.
pub struct CatchUp<'a> {
    pub asks: &'a Mutex<RecentAsks>,
    /// Whether spots are wanted now. While they are not, the question waits.
    pub wanted: &'a dyn Fn() -> bool,
    /// A spot from the answer, and how long ago it was made. NOT a live spot: it may stand in a
    /// list, and must never raise an alert.
    pub on_past: &'a mut dyn FnMut(&ClusterSpot, Duration),
    /// The node was asked and gave nothing that reads as a spot. Once per question.
    pub on_silent: &'a mut dyn FnMut(),
}

/// One session's side of a [`CatchUp`].
pub(super) struct Asking<'a, 'b> {
    host: &'b str,
    up: &'b mut CatchUp<'a>,
    /// The node accepted the login: it gave its command prompt, or a live spot. Not asked before
    /// that, because what follows the callsign may be a question for a password.
    taken: bool,
    /// There are spots to catch up on, not asked for yet.
    owed: bool,
    /// The node's own time (Unix seconds) and when it was read. This computer's clock stands in
    /// for a node that never says.
    clock: Option<(i64, Instant)>,
    /// The node gave that time itself, in its prompt.
    clock_is_nodes: bool,
    /// An answer is due: until when, and how many of its lines were read.
    due: Option<(Instant, usize)>,
}

impl<'a, 'b> Asking<'a, 'b> {
    pub(super) fn new(host: &'b str, up: &'b mut CatchUp<'a>) -> Self {
        Self {
            host,
            up,
            taken: false,
            owed: false,
            clock: None,
            clock_is_nodes: false,
            due: None,
        }
    }

    fn asks(&self) -> std::sync::MutexGuard<'a, RecentAsks> {
        self.up.asks.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn accepted(&mut self, now: Instant) {
        if !self.taken {
            self.taken = true;
            self.owed = self.asks().missed(self.host, now);
        }
    }

    /// The node gave its command prompt, with its date and time if it writes them there.
    pub(super) fn prompted(&mut self, node_unix: Option<i64>, now: Instant) {
        if let Some(t) = node_unix {
            self.clock = Some((t, now));
            self.clock_is_nodes = true;
        }
        self.accepted(now);
    }

    /// The node passed on a live spot, whose time stands in for a prompt that names none: its day
    /// is the one nearest to `pc_unix`, this computer's clock.
    pub(super) fn live_spot(&mut self, spot: &ClusterSpot, pc_unix: i64, now: Instant) {
        if self.clock.is_none() {
            let node_unix = spot
                .time_utc
                .as_deref()
                .and_then(secs_of_day)
                .map(|s| {
                    let off = (s - pc_unix.rem_euclid(DAY) + DAY / 2).rem_euclid(DAY) - DAY / 2;
                    pc_unix + off
                })
                .unwrap_or(pc_unix);
            self.clock = Some((node_unix, now));
        }
        self.accepted(now);
    }

    /// Called on every pass of the session's loop: whether to send [`ASK`] now.
    pub(super) fn poll(&mut self, now: Instant) -> bool {
        if let Some((until, lines)) = self.due {
            if now >= until {
                self.due = None;
                if lines == 0 {
                    (self.up.on_silent)();
                }
            }
        }
        if !self.owed || !(self.up.wanted)() || !self.asks().take(self.host, now) {
            return false;
        }
        self.owed = false;
        self.due = Some((now + LISTEN, 0));
        true
    }

    /// A line shaped as an answer's: a spot made at `made_unix` by the node's clock.
    pub(super) fn line(&mut self, spot: &ClusterSpot, made_unix: i64, now: Instant) {
        let Some((until, lines)) = self.due.as_mut() else {
            return;
        };
        if now >= *until || *lines >= LINES {
            return;
        }
        *lines += 1;
        let age = self.node_now(now) - made_unix;
        if age >= -AHEAD_SECS {
            (self.up.on_past)(spot, Duration::from_secs(age.max(0) as u64));
        }
    }

    /// The node's time now, Unix seconds.
    fn node_now(&self, now: Instant) -> i64 {
        let (node_unix, read) = self.clock.unwrap_or((super::unix_now(), now));
        node_unix + now.saturating_duration_since(read).as_secs() as i64
    }

    /// Whether a line in the live form is an old spot of the answer, and was taken as one: an
    /// answer is due and the line's time is more than [`LATE_SECS`] behind the node's. Only against
    /// a time the node gave itself; the computer's clock, or another spot's time, could be wrong
    /// and hold back a spot that is live. The line names no date, so as much AHEAD is live too.
    pub(super) fn took_as_past(&mut self, spot: &ClusterSpot, now: Instant) -> bool {
        if !self.clock_is_nodes || self.due.is_none_or(|(until, _)| now >= until) {
            return false;
        }
        let Some(made) = spot.time_utc.as_deref().and_then(secs_of_day) else {
            return false;
        };
        let node_now = self.node_now(now);
        let behind = (node_now - made).rem_euclid(DAY);
        if !(LATE_SECS + 1..DAY - LATE_SECS).contains(&behind) {
            return false;
        }
        self.line(spot, node_now - behind, now);
        true
    }

    /// The session ended.
    pub(super) fn ended(self, now: Instant) {
        if self.taken {
            self.asks().left(self.host, now);
        }
    }
}

const DAY: i64 = 86_400;

/// Seconds into the day of a `1234Z` token.
fn secs_of_day(token: &str) -> Option<i64> {
    if !is_time_token(token) {
        return None;
    }
    let (h, m): (i64, i64) = (token[..2].parse().ok()?, token[2..4].parse().ok()?);
    (h < 24 && m < 60).then_some(h * 3600 + m * 60)
}

/// The Unix time of a cluster date and time: `20-Jun-2025` and `1843Z`, UTC.
fn cluster_time(date: &str, time: &str) -> Option<i64> {
    const MONTHS: [&str; 12] = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    let mut parts = date.split('-');
    let (d, m, y) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || y.len() != 4 {
        return None;
    }
    let d = d.parse::<i64>().ok().filter(|d| (1..=31).contains(d))?;
    let m = MONTHS.iter().position(|n| m.eq_ignore_ascii_case(n))? as i64;
    let y = y.parse::<i64>().ok().filter(|y| *y >= 2000)?;
    // Days since 1970 of a civil date, counted from March so a leap day comes last.
    let (y, from_march) = if m < 2 { (y - 1, m + 10) } else { (y, m - 2) };
    let days = y * 365 + y / 4 - y / 100 + y / 400 + (153 * from_march + 2) / 5 + d - 719_469;
    Some(days * DAY + secs_of_day(time)?)
}

/// The node's command prompt for `call` at the start of `text` (`W9XYZ de W1NR-1 24-Dec-2026 0840Z
/// dxspider >`): the date and time in it, if it has them, and what follows it. It ends at its own
/// first `>`: a node may write no line end after it, and then the next line is glued to it.
pub(super) fn command_prompt<'t>(text: &'t str, call: &str) -> Option<(Option<i64>, &'t str)> {
    let (prompt, rest) = text.split_once('>')?;
    // With or without the SSID: a node may greet the station by its bare call.
    let bare = |c: &str| c.split('-').next().unwrap_or(c).to_ascii_uppercase();
    let mut words = prompt.split_whitespace();
    // A `<` before the `>` is a spotter's bracket, not a prompt.
    if prompt.contains('<')
        || bare(words.next()?) != bare(call)
        || !words.next()?.eq_ignore_ascii_case("de")
    {
        return None;
    }
    let words: Vec<&str> = words.collect();
    let time = words.windows(2).find_map(|w| cluster_time(w[0], w[1]));
    Some((time, rest))
}

/// A callsign as a spot names one: `EA4GUB`, `RY4ABD/P`, `W3LPL-2`, a skimmer's `K1TTT-#`, a web
/// user's `IK5PWJ-@`.
fn call_shaped(call: &str) -> bool {
    (3..=16).contains(&call.len())
        && call
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'#' | b'@'))
        && call.bytes().any(|b| b.is_ascii_digit())
        && call.bytes().any(|b| b.is_ascii_alphabetic())
}

/// Read one line of an answer: the spot, and when it was made by the node's clock (Unix seconds).
/// `None` for anything else.
pub(super) fn parse_past_spot(line: &str) -> Option<(ClusterSpot, i64)> {
    if line.len() > LINE_MAX || line.chars().any(char::is_control) {
        return None;
    }
    // The spotter closes the line; a long comment is cut to fit and may touch its bracket.
    let (rest, spotter) = line.trim().strip_suffix('>')?.rsplit_once('<')?;
    let mut words = rest.split_whitespace();
    let freq_khz: f64 = words.next()?.parse().ok()?;
    let dx_call = words.next()?;
    if !freq_khz.is_finite() || freq_khz <= 0.0 || !call_shaped(dx_call) || !call_shaped(spotter) {
        return None;
    }
    let (date, time) = (words.next()?, words.next()?);
    let made_unix = cluster_time(date, time)?;
    Some((
        ClusterSpot {
            spotter: spotter.to_ascii_uppercase(),
            dx_call: dx_call.to_ascii_uppercase(),
            freq_khz,
            comment: words.collect::<Vec<_>>().join(" "),
            time_utc: Some(time.to_string()),
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: false,
        },
        made_unix,
    ))
}

#[cfg(test)]
#[path = "recent_tests.rs"]
mod tests;
