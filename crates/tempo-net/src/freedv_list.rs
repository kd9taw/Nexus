//! The FreeDV project's list of stations (qso.freedv.org), read as a silent viewer.
//!
//! FreeDV programs that turn reporting on tell this server who they are, where their dial is, when
//! they transmit and whom they decode; the server passes each of those on to everyone connected.
//! Nexus signs in with the `view` role, which the server keeps off the list, and turns what it is
//! told into spots. This module is the pure half: the frames ([`Session`]), the table
//! ([`Roster`]) and the wait between tries ([`Retry`]), all on a clock the caller passes in. It
//! opens no socket; the desktop's `freedv_list` does.
//!
//! **What Nexus says.** [`SIGN_IN`] once, and [`PONG`] for each ping. There is nothing else in here
//! to send: no callsign, no grid, no message. A test holds the whole conversation to those two.
//!
//! **The wire** is Socket.IO over one WebSocket, as the FreeDV project's reporting protocol
//! document publishes it: `0{…}` opens and gives the ping times, `2` is a ping and `3` its answer,
//! `40` the sign-in and its answer, `44` a refusal, `42["event",{…}]` an event, and the event
//! `bulk_update` a list of events. Written from that document; no FreeDV code is here.
//!
//! **What is a spot** is [`Roster::spots`], and only there:
//! - a station that is transmitting, or stopped less than [`FRESH_SECS`] ago;
//! - a station somebody says they decoded less than [`FRESH_SECS`] ago, on the list or not (off the
//!   list, its frequency is the dial of whoever heard it);
//! - never one that is only listed, one that only receives, one with no dial, or one whose mode
//!   nobody has named.
//!
//! A spot goes when its evidence is [`FRESH_SECS`] old, and at once when its station disconnects.
//! The free-text status messages and the chat are never read.
//!
//! ⚠️ **Everything here is untrusted text from the internet.** Every reader is total: any bytes
//! answer "nothing", never a panic. A callsign must look like one, a grid like a locator and a mode
//! like a mode name, or the field is dropped; the table holds [`MAX_STATIONS`] at most.
//!
//! **Times are the server's.** It stamps every event, so ages are measured from its own clock (its
//! latest stamp, carried forward on this computer's monotonic clock). A computer whose clock is
//! minutes out still says "4 min ago" rightly.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::freedv::plausible_call;

/// Where the list is.
pub const URL: &str = "wss://qso.freedv.org/socket.io/?EIO=4&transport=websocket";
/// The sign-in: a viewer, which the server never lists.
pub const SIGN_IN: &str = r#"40{"role":"view","protocol_version":2}"#;
/// The answer to a ping.
pub const PONG: &str = "3";
/// How long a transmission or a report stays evidence.
pub const FRESH_SECS: u64 = 10 * 60;
/// The most stations kept, and the most heard calls.
pub const MAX_STATIONS: usize = 2_000;
/// The largest message read. The server's own limit is 1,000,000 bytes.
pub const MAX_MESSAGE: usize = 1 << 20;
/// Hearers kept for one station, the newest.
const MAX_HEARERS: usize = 32;
/// A dial moved further than this left the frequency its evidence was about.
const MOVED_HZ: u64 = 10_000;

/// One station that heard another.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hearer {
    pub call: String,
    pub grid: Option<String>,
    pub snr: Option<i32>,
    /// Seconds since its report.
    pub ago: u64,
}

/// A FreeDV station worth a row. See the module header for what makes one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FreedvSpot {
    pub call: String,
    pub grid: Option<String>,
    pub freq_hz: u64,
    /// FreeDV's own name for the mode: `RADEV2`, `RADEV1`, `700D`.
    pub mode: String,
    /// It is transmitting now, by its own program's word.
    pub sending: bool,
    /// Seconds since its last transmission ended, when under [`FRESH_SECS`]. `None` while sending.
    pub sent_ago: Option<u64>,
    /// Who decoded it, newest first.
    pub heard: Vec<Hearer>,
}

impl FreedvSpot {
    /// Seconds since the newest evidence.
    pub fn age_secs(&self) -> u64 {
        if self.sending {
            return 0;
        }
        self.heard
            .iter()
            .map(|h| h.ago)
            .chain(self.sent_ago)
            .min()
            .unwrap_or(0)
    }

    /// This spot `secs` later with nothing new heard, or `None` once its evidence is too old.
    pub fn aged(&self, secs: u64) -> Option<Self> {
        let later = |ago: u64| Some(ago.saturating_add(secs)).filter(|ago| *ago < FRESH_SECS);
        let spot = Self {
            sent_ago: self.sent_ago.and_then(later),
            heard: self
                .heard
                .iter()
                .filter_map(|h| {
                    Some(Hearer {
                        ago: later(h.ago)?,
                        ..h.clone()
                    })
                })
                .collect(),
            ..self.clone()
        };
        (spot.sending || spot.sent_ago.is_some() || !spot.heard.is_empty()).then_some(spot)
    }
}

#[derive(Debug, Default)]
struct Station {
    call: String,
    grid: Option<String>,
    rx_only: bool,
    freq_hz: Option<u64>,
    mode: Option<String>,
    sending: bool,
    /// When its last transmission ended, by the server's clock (ms).
    last_tx: Option<i64>,
}

#[derive(Debug)]
struct Report {
    hearer: String,
    grid: Option<String>,
    snr: Option<i32>,
    mode: Option<String>,
    /// When, by the server's clock (ms).
    at: i64,
    /// The hearer's own dial then.
    dial: Option<u64>,
}

/// Everybody on the list, and who heard whom.
#[derive(Debug, Default)]
pub struct Roster {
    stations: HashMap<String, Station>,
    /// By the call that was heard.
    reports: HashMap<String, Vec<Report>>,
    /// The server's clock minus the caller's (ms).
    offset: Option<i64>,
}

impl Roster {
    /// Stations connected, and how many of them are transmitting.
    pub fn counts(&self) -> (usize, usize) {
        let sending = self.stations.values().filter(|s| s.sending).count();
        (self.stations.len(), sending)
    }

    /// The stations that are spots at `now_ms`, by call. The module header says what makes one.
    pub fn spots(&self, now_ms: u64) -> Vec<FreedvSpot> {
        let now = self.server_now(now_ms);
        let ago = |at: i64| u64::try_from(now.saturating_sub(at).max(0) / 1000).unwrap_or(0);
        let fresh = |at: i64| Some(ago(at)).filter(|a| *a < FRESH_SECS);

        // A call can be connected twice; the one with the most to say speaks for it.
        let mut listed: BTreeMap<&str, &Station> = BTreeMap::new();
        let weight = |s: &Station| (!s.rx_only, s.sending, s.last_tx, s.freq_hz);
        for s in self.stations.values() {
            let best = listed.entry(&s.call).or_insert(s);
            if weight(s) > weight(best) {
                *best = s;
            }
        }
        let mut calls: Vec<&str> = listed.keys().copied().collect();
        calls.extend(self.reports.keys().map(String::as_str));
        calls.sort_unstable();
        calls.dedup();

        let mut out = Vec::new();
        for call in calls {
            let station = listed.get(call).copied();
            if station.is_some_and(|s| s.rx_only) {
                continue;
            }
            let mut reports: Vec<&Report> = self
                .reports
                .get(call)
                .into_iter()
                .flatten()
                .filter(|r| fresh(r.at).is_some())
                .collect();
            reports.sort_by_key(|r| std::cmp::Reverse(r.at));
            let sending = station.is_some_and(|s| s.sending);
            let sent_ago = station
                .filter(|s| !s.sending)
                .and_then(|s| fresh(s.last_tx?));
            if !sending && sent_ago.is_none() && reports.is_empty() {
                continue;
            }
            let freq_hz = match station {
                Some(s) => s.freq_hz,
                None => reports.iter().find_map(|r| r.dial),
            };
            let mode = station
                .and_then(|s| s.mode.clone())
                .or_else(|| reports.iter().find_map(|r| r.mode.clone()));
            let (Some(freq_hz), Some(mode)) = (freq_hz, mode) else {
                continue;
            };
            out.push(FreedvSpot {
                call: call.to_string(),
                grid: station.and_then(|s| s.grid.clone()),
                freq_hz,
                mode,
                sending,
                sent_ago,
                heard: reports
                    .iter()
                    .map(|r| Hearer {
                        call: r.hearer.clone(),
                        grid: r.grid.clone(),
                        snr: r.snr,
                        ago: ago(r.at),
                    })
                    .collect(),
            });
        }
        out
    }

    fn server_now(&self, now_ms: u64) -> i64 {
        i64::try_from(now_ms)
            .unwrap_or(i64::MAX)
            .saturating_add(self.offset.unwrap_or(0))
    }

    /// Take one event. An event this does not know, or one with a field missing, changes nothing.
    fn event(&mut self, name: &str, args: &Value, now_ms: u64) {
        let stamp = text(args, "last_update").and_then(utc_ms);
        if let (Some(at), Ok(now)) = (stamp, i64::try_from(now_ms)) {
            let offset = at.saturating_sub(now);
            self.offset = Some(self.offset.map_or(offset, |o| o.max(offset)));
        }
        let at = stamp.unwrap_or_else(|| self.server_now(now_ms));
        match name {
            "new_connection" => {
                let rx_only = args.get("rx_only").and_then(Value::as_bool);
                if let Some(s) = self.station(args) {
                    s.rx_only = rx_only.unwrap_or(false);
                }
            }
            "remove_connection" => {
                let Some(gone) = text(args, "sid").and_then(|sid| self.stations.remove(sid)) else {
                    return;
                };
                if !self.stations.values().any(|s| s.call == gone.call) {
                    self.reports.remove(&gone.call);
                }
            }
            "tx_report" => {
                let sending = args.get("transmitting").and_then(Value::as_bool);
                let last_tx = text(args, "last_tx").and_then(utc_ms);
                let mode = mode_name(args);
                if let Some(s) = self.station(args) {
                    let was = std::mem::replace(&mut s.sending, sending.unwrap_or(false));
                    // Seen to stop just now: that is when it ended, whatever `last_tx` counts from.
                    let ended = (was && !s.sending).then_some(at);
                    s.last_tx = s.last_tx.max(last_tx).max(ended);
                    s.mode = mode;
                }
            }
            "freq_change" => {
                let hz = args
                    .get("freq")
                    .and_then(Value::as_u64)
                    .filter(|hz| *hz > 0);
                let Some(s) = self.station(args) else {
                    return;
                };
                let was = std::mem::replace(&mut s.freq_hz, hz);
                if was.is_some_and(|was| hz.is_none_or(|hz| hz.abs_diff(was) > MOVED_HZ)) {
                    // What it sent and who heard it were about the frequency it left.
                    s.last_tx = None;
                    let call = s.call.clone();
                    self.reports.remove(&call);
                }
            }
            "rx_report" => self.report(args, at),
            _ => {}
        }
    }

    /// The station an event is about, added when it is new and there is room.
    fn station(&mut self, args: &Value) -> Option<&mut Station> {
        let sid = text(args, "sid").filter(|s| !s.is_empty())?;
        let call = call(args, "callsign")?;
        if !self.stations.contains_key(sid) && self.stations.len() >= MAX_STATIONS {
            return None;
        }
        let s = self.stations.entry(sid.to_string()).or_default();
        s.call = call;
        if let Some(grid) = grid(args, "grid_square") {
            s.grid = Some(grid);
        }
        Some(s)
    }

    fn report(&mut self, args: &Value, at: i64) {
        let (Some(heard), Some(hearer)) = (call(args, "callsign"), call(args, "receiver_callsign"))
        else {
            return;
        };
        if heard == hearer
            || (!self.reports.contains_key(&heard) && self.reports.len() >= MAX_STATIONS)
        {
            return;
        }
        let dial = text(args, "sid")
            .and_then(|sid| self.stations.get(sid))
            .and_then(|s| s.freq_hz);
        let snr = args
            .get("snr")
            .and_then(Value::as_f64)
            .filter(|snr| (-99.0..=99.0).contains(snr))
            .map(|snr| snr.round() as i32);
        let list = self.reports.entry(heard).or_default();
        list.retain(|r| r.hearer != hearer);
        if list.len() >= MAX_HEARERS {
            if let Some(oldest) = (0..list.len()).min_by_key(|i| list[*i].at) {
                list.swap_remove(oldest);
            }
        }
        list.push(Report {
            hearer,
            grid: grid(args, "receiver_grid_square"),
            snr,
            mode: mode_name(args),
            at,
            dial,
        });
    }

    /// Forget reports too old to count, so that calls heard once do not fill the table.
    fn prune(&mut self, now_ms: u64) {
        let oldest = self
            .server_now(now_ms)
            .saturating_sub((FRESH_SECS * 1000) as i64);
        self.reports.retain(|_, list| {
            list.retain(|r| r.at > oldest);
            !list.is_empty()
        });
    }
}

/// What a received message asks of the connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Nothing,
    /// Send this text: [`SIGN_IN`] or [`PONG`].
    Send(&'static str),
    /// The connection is over.
    End(End),
}

/// Why a connection ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    /// It could not be made, fell silent, or was closed.
    Lost,
    /// The server answered and would not have us.
    Refused,
}

/// One connection's conversation.
#[derive(Debug, Default)]
pub struct Session {
    pub roster: Roster,
    /// The server took the sign-in, at this time (ms).
    signed_in: Option<u64>,
    /// It has sent the whole list as it stood (`connection_successful` follows it).
    whole: bool,
    /// When the server is taken for gone, unless it pings first (ms).
    deadline: Option<u64>,
    /// Its ping interval and timeout together (ms).
    patience: u64,
}

impl Session {
    /// The time the server took the sign-in, or `None` before that.
    pub fn signed_in(&self) -> Option<u64> {
        self.signed_in
    }

    /// Whether the server has been silent past its own ping times, or, before it has said what they
    /// are, for twenty seconds from the caller's zero.
    pub fn is_dead(&self, now_ms: u64) -> bool {
        now_ms > self.deadline.unwrap_or(20_000)
    }

    /// Whether the table is the list and not the first part of it: the server has said that it sent
    /// all of it, or has had three seconds to.
    pub fn is_settled(&self, now_ms: u64) -> bool {
        self.signed_in
            .is_some_and(|at| self.whole || now_ms > at + 3_000)
    }

    /// Take one text message.
    pub fn take(&mut self, message: &str, now_ms: u64) -> Step {
        if message.len() > MAX_MESSAGE {
            return Step::Nothing;
        }
        let mut chars = message.chars();
        match (chars.next(), chars.next()) {
            (Some('0'), _) => {
                let open: Value = serde_json::from_str(&message[1..]).unwrap_or_default();
                let ms = |key| open.get(key).and_then(Value::as_u64).unwrap_or(5_000);
                self.patience = ms("pingInterval")
                    .saturating_add(ms("pingTimeout"))
                    .clamp(2_000, 120_000);
                self.deadline = Some(now_ms + self.patience);
                Step::Send(SIGN_IN)
            }
            (Some('1'), _) => Step::End(End::Lost),
            (Some('2'), _) => {
                self.deadline = Some(now_ms + self.patience);
                Step::Send(PONG)
            }
            (Some('4'), Some('0')) => {
                self.signed_in.get_or_insert(now_ms);
                Step::Nothing
            }
            (Some('4'), Some('1')) => Step::End(End::Lost),
            (Some('4'), Some('4')) => Step::End(End::Refused),
            (Some('4'), Some('2')) => {
                self.events(&message[2..], now_ms);
                Step::Nothing
            }
            _ => Step::Nothing,
        }
    }

    fn events(&mut self, json: &str, now_ms: u64) {
        let Ok(event) = serde_json::from_str::<Value>(json) else {
            return;
        };
        let Some(name) = event.get(0).and_then(Value::as_str) else {
            return;
        };
        let args = event.get(1).unwrap_or(&Value::Null);
        self.roster.prune(now_ms);
        self.whole |= name == "connection_successful";
        if name == "bulk_update" {
            for one in args.as_array().into_iter().flatten() {
                if let Some(name) = one.get(0).and_then(Value::as_str) {
                    self.roster
                        .event(name, one.get(1).unwrap_or(&Value::Null), now_ms);
                }
            }
        } else {
            self.roster.event(name, args, now_ms);
        }
    }
}

/// How long to wait before the next try.
#[derive(Debug, Default)]
pub struct Retry {
    tries: u32,
}

impl Retry {
    /// A connection longer than this was a good one: the wait starts over.
    const GOOD_MS: u64 = 60_000;

    /// The wait after a connection that ended as `end`, signed in for `up_ms`. `roll` is a random
    /// number from 0 to 1: each wait is a fifth shorter or longer by it, so that a server coming
    /// back does not meet every Nexus at once.
    pub fn after(&mut self, end: End, up_ms: u64, roll: f64) -> std::time::Duration {
        if up_ms >= Self::GOOD_MS {
            self.tries = 0;
        }
        let (first, most) = match end {
            End::Lost => (5_u64, 300),
            End::Refused => (60, 900),
        };
        let wait = (first << self.tries.min(10)).min(most);
        self.tries = self.tries.saturating_add(1);
        std::time::Duration::from_secs_f64(wait as f64 * (0.8 + 0.4 * roll.clamp(0.0, 1.0)))
    }
}

/// The longest text field read. Every one this reads is far shorter.
const MAX_FIELD: usize = 64;

fn text<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key)?.as_str().filter(|s| s.len() <= MAX_FIELD)
}

fn call(args: &Value, key: &str) -> Option<String> {
    let call = text(args, key)?.trim().to_ascii_uppercase();
    plausible_call(&call).then_some(call)
}

/// A Maidenhead locator of 4, 6 or 8 characters, upper-cased.
fn grid(args: &Value, key: &str) -> Option<String> {
    let grid = text(args, key)?.trim().to_ascii_uppercase();
    let pair_ok = |(i, pair): (usize, &[u8])| match i {
        0 => pair.iter().all(|b| (b'A'..=b'R').contains(b)),
        2 => pair.iter().all(|b| (b'A'..=b'X').contains(b)),
        _ => pair.iter().all(u8::is_ascii_digit),
    };
    (matches!(grid.len(), 4 | 6 | 8) && grid.as_bytes().chunks(2).enumerate().all(pair_ok))
        .then_some(grid)
}

/// The mode names FreeDV's reporting document lists.
const MODES: [&str; 8] = [
    "RADEV1", "RADEV2", "700D", "700E", "1600", "700C", "800XA", "2020",
];

/// FreeDV's mode name, or plain FREEDV for a word that is none of [`MODES`]: a station types it, and
/// FT8 or CW would open that screen on a click. Empty and null mean "not known yet".
fn mode_name(args: &Value) -> Option<String> {
    let mode = text(args, "mode")?.trim().to_ascii_uppercase();
    ((2..=10).contains(&mode.len()) && mode.bytes().all(|b| b.is_ascii_alphanumeric())).then(|| {
        if MODES.contains(&mode.as_str()) {
            mode
        } else {
            "FREEDV".into()
        }
    })
}

/// A `2026-12-31T09:45:17.123456+00:00` stamp as Unix milliseconds. The server writes UTC only;
/// any other offset, like any other shape, is `None`.
fn utc_ms(stamp: &str) -> Option<i64> {
    let b = stamp.as_bytes();
    let shaped = b.len() >= 20
        && b.is_ascii()
        && [(4, b'-'), (7, b'-'), (10, b'T'), (13, b':'), (16, b':')]
            .iter()
            .all(|(i, c)| b[*i] == *c);
    if !shaped {
        return None;
    }
    let num = |from: usize, to: usize| -> Option<i64> {
        let digits = &stamp[from..to];
        digits
            .bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| digits.parse().ok())?
    };
    let (y, mo, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, mi, s) = (num(11, 13)?, num(14, 16)?, num(17, 19)?);
    let rest = stamp[19..].trim_start_matches(|c: char| c == '.' || c.is_ascii_digit());
    if !matches!(rest, "Z" | "+00:00")
        || !(1..=12).contains(&mo)
        || !(1..=31).contains(&d)
        || h > 23
        || mi > 59
        || s > 60
    {
        return None;
    }
    // Days since 1970-01-01 in the proleptic Gregorian calendar, counted from March.
    let (y, m) = if mo <= 2 {
        (y - 1, mo + 9)
    } else {
        (y, mo - 3)
    };
    let days =
        365 * y + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + (153 * m + 2) / 5 + d
            - 1
            - 719_468;
    Some((days * 86_400 + h * 3_600 + mi * 60 + s) * 1_000)
}

#[cfg(test)]
mod tests;
