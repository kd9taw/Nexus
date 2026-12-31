//! ⭐ **The contest calendar's own list** — contests Nexus does not log, read from their sponsors'
//! rules (`contest_calendar.json`).
//!
//! The contests Nexus LOGS are not in the file. Their name, modes, link and dates are the rules
//! file's ([`crate::fd_rules`]), so nothing is typed twice and nothing can drift apart;
//! [`runs_between`] puts the two together.
//!
//! One row of `{ "contests": [ … ] }`:
//!
//! ```json
//! { "id": "neqp", "name": "New England QSO Party", "short": "NEQP", "sponsor": "NEQP",
//!   "modes": ["CW", "PH", "DIG"], "bands": ["80m", "40m", "20m", "15m", "10m"],
//!   "dates": { "form": "nth_full", "month": 5, "n": 1, "parts": [
//!     { "start_hour_utc": 20, "duration_hours": 9 },
//!     { "start_day": 1, "start_hour_utc": 13, "duration_hours": 11 }] },
//!   "exchange": "Signal report and state or province; New England adds the county",
//!   "url": "https://neqp.org/rules/",
//!   "quote": "First full weekend of May (May 2-3, 2026)", "read": "2026-12-31",
//!   "published": ["2026-05-02 20:00 to 2026-05-03 05:00", "2026-05-03 13:00 to 2026-05-04 00:00"] }
//! ```
//!
//! * `id`: small letters, digits and `_`, in the rules file's style (`cqww_cw`). When Nexus learns
//!   to log the contest its rules take the same id, and this row is passed over from then on.
//! * `modes` and `bands`: the rules file's words ([`MODES`], [`BANDS`]).
//! * `dates`: a [`DateRule`], the one-year corrections in it.
//! * `exchange` in our own words; `quote` is the one sentence of the sponsor's rules the date was
//!   read from; `read` the day it was read. Facts and one short sentence, never a paragraph.
//! * `published`: the windows the sponsor itself gives for a year ([`window_from_text`]), all of
//!   that year's, or some of a contest that runs every week or month. [`check`] holds the rule to
//!   them. Left out when the sponsor names none.
//!
//! ⚠️ **The file is outside data, and one bad row costs one row**: [`read`] leaves out a row it
//! cannot use, such as one with a date form of a later build, and keeps the rest. [`check`], run
//! before the file is changed or published (`contest-calendar-check`), is strict: a row the app
//! would leave out, a name it would pass over, and one contest under two ids are faults there.

use crate::fd_rules::{
    dates::{contests_between, unix_from_text, window_from_text, window_text, DateRule},
    ruleset_ids, rulesets, EventWindow,
};
use std::sync::OnceLock;

/// The list this build was made with.
pub const LIST: &str = include_str!("contest_calendar.json");

/// The largest file and the most rows read: ten times over what the list is meant to hold.
const MAX_BYTES: usize = 1 << 20;
const MAX_ROWS: usize = 1000;
/// The longest text of a row, in characters, and the longest list in it.
const MAX_TEXT: usize = 200;
const MAX_WORDS: usize = 24;

/// The words for the modes: the rules file's.
const MODES: &[&str] = &["CW", "PH", "RTTY", "DIG"];
/// The words for the bands: the rules file's.
const BANDS: &[&str] = &[
    "160m", "80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m", "4m", "2m",
    "1.25m", "70cm", "33cm", "23cm", "13cm", "9cm", "6cm", "3cm", "1.25cm",
];

/// One contest of the list. The module header says what each field holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CalendarContest {
    pub id: String,
    pub name: String,
    pub short: String,
    pub sponsor: String,
    pub modes: Vec<String>,
    pub bands: Vec<String>,
    pub dates: DateRule,
    pub exchange: String,
    pub url: String,
    pub quote: String,
    /// `2026-12-31`.
    pub read: String,
    /// The windows the sponsor named, its one-year corrections among them: these are confirmed,
    /// every other one is worked out from the rule.
    pub published: Vec<EventWindow>,
}

#[derive(serde::Deserialize)]
struct RowSpec {
    id: String,
    name: String,
    short: String,
    sponsor: String,
    modes: Vec<String>,
    bands: Vec<String>,
    dates: serde_json::Value,
    exchange: String,
    url: String,
    quote: String,
    read: String,
    #[serde(default)]
    published: Vec<String>,
    /// A key of a later build, or a misspelled one: only [`check`] minds.
    #[serde(flatten)]
    other: std::collections::BTreeMap<String, serde_json::Value>,
}

/// The rows of a file, each still to be read. Only what is no list at all is an error.
fn rows(text: &str) -> Result<Vec<serde_json::Value>, String> {
    if text.len() > MAX_BYTES {
        return Err(format!("over {MAX_BYTES} bytes"));
    }
    let mut file: serde_json::Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
    match file.get_mut("contests").map(serde_json::Value::take) {
        Some(serde_json::Value::Array(rows)) if rows.len() <= MAX_ROWS => Ok(rows),
        Some(serde_json::Value::Array(rows)) => {
            Err(format!("{} contests (at most {MAX_ROWS})", rows.len()))
        }
        _ => Err("no list \"contests\"".into()),
    }
}

/// A page on the web: `https://`, a host name with a dot in it, and nothing but plain characters.
fn is_link(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let labels: Vec<&str> = host.split('.').collect();
    let label =
        |l: &&str| !l.is_empty() && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    labels.len() > 1
        && labels.iter().all(label)
        && rest
            .bytes()
            .all(|b| b.is_ascii_graphic() && !b"\"'<>\\`".contains(&b))
}

fn read_row(row: &serde_json::Value) -> Result<CalendarContest, String> {
    let s: RowSpec =
        serde::Deserialize::deserialize(row).map_err(|e: serde_json::Error| e.to_string())?;
    let token = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_';
    if s.id.is_empty() || s.id.len() > 32 || !s.id.bytes().all(token) {
        return Err("the id is not 1 to 32 small letters, digits and _".into());
    }
    for (what, text) in [
        ("name", &s.name),
        ("short", &s.short),
        ("sponsor", &s.sponsor),
        ("exchange", &s.exchange),
        ("url", &s.url),
        ("quote", &s.quote),
    ] {
        let len = text.chars().count();
        if !(1..=MAX_TEXT).contains(&len)
            || text.trim() != text
            || text.chars().any(char::is_control)
        {
            return Err(format!(
                "{what} is not one line of 1 to {MAX_TEXT} characters"
            ));
        }
    }
    for (what, words) in [("modes", &s.modes), ("bands", &s.bands)] {
        let word =
            |w: &String| (1..=8).contains(&w.len()) && w.bytes().all(|b| b.is_ascii_graphic());
        if !(1..=MAX_WORDS).contains(&words.len()) || !words.iter().all(word) {
            return Err(format!("{what} is not 1 to {MAX_WORDS} short words"));
        }
    }
    if !is_link(&s.url) {
        return Err(format!("{:?} is no https:// link", s.url));
    }
    if unix_from_text(&format!("{} 00:00", s.read)).is_none() {
        return Err(format!("read {:?} is no day like 2026-12-31", s.read));
    }
    let dates = DateRule::parse(&s.dates)
        .map_err(|e| format!("dates: {e}"))?
        .ok_or_else(|| {
            format!(
                "dates: form {} is not one this build knows",
                s.dates["form"]
            )
        })?;
    let mut published = s
        .published
        .iter()
        .map(|w| window_from_text(w))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("published: {e}"))?;
    published.extend(dates.named());
    published.sort_by_key(|w| w.start_unix);
    published.dedup();
    Ok(CalendarContest {
        id: s.id,
        name: s.name,
        short: s.short,
        sponsor: s.sponsor,
        modes: s.modes,
        bands: s.bands,
        dates,
        exchange: s.exchange,
        url: s.url,
        quote: s.quote,
        read: s.read,
        published,
    })
}

/// How a fault names its row: its id, or its place where it has none.
fn row_name(at: usize, row: &serde_json::Value) -> String {
    row["id"].as_str().map_or_else(
        || format!("contest {}", at + 1),
        |id| id.chars().take(32).collect(),
    )
}

fn split(rows: &[serde_json::Value]) -> (Vec<CalendarContest>, Vec<String>) {
    let (mut contests, mut left_out) = (Vec::<CalendarContest>::new(), Vec::new());
    for (at, row) in rows.iter().enumerate() {
        match read_row(row) {
            Ok(c) if contests.iter().any(|o| o.id == c.id) => {
                left_out.push(format!("{}: the id is there twice", c.id));
            }
            Ok(c) => contests.push(c),
            Err(why) => left_out.push(format!("{}: {why}", row_name(at, row))),
        }
    }
    (contests, left_out)
}

/// ⭐ **Read a list row by row**: the contests this build can use, and one line for each row it
/// left out. An error is a file that is no list at all.
pub fn read(text: &str) -> Result<(Vec<CalendarContest>, Vec<String>), String> {
    rows(text).map(|rows| split(&rows))
}

/// A name to compare: capitals, signs and the word "contest" aside.
fn same(a: &str, b: &str) -> bool {
    let plain = |name: &str| {
        let name = name.to_lowercase().replace("contest", "");
        name.replace(|c: char| !c.is_alphanumeric(), "")
    };
    plain(a) == plain(b)
}

/// ⭐ **Every fault of a list, one line each**; empty is a list that may go out. Strict where
/// [`read`] is lenient, and it holds each date rule to the dates the sponsor published.
pub fn check(text: &str) -> Vec<String> {
    let rows = match rows(text) {
        Ok(rows) => rows,
        Err(why) => return vec![why],
    };
    let (contests, mut faults) = split(&rows);
    for (at, row) in rows.iter().enumerate() {
        if let Ok(s) = <RowSpec as serde::Deserialize>::deserialize(row) {
            faults.extend(
                s.other
                    .keys()
                    .map(|k| format!("{}: unknown name {k:?}", row_name(at, row))),
            );
        }
    }
    let logged = rulesets();
    for (at, c) in contests.iter().enumerate() {
        let twin = |o: &&CalendarContest| same(&o.name, &c.name) || same(&o.short, &c.short);
        if let Some(o) = contests[..at].iter().find(twin) {
            faults.push(format!(
                "{}: the same contest as {}, by its name",
                c.id, o.id
            ));
        }
        faults.extend(c.dates.short_years().map(|(year, own, by_rule)| {
            format!(
                "{}: overrides {year} has {own} of the {by_rule} windows of that year (a correction \
                 names them all)",
                c.id
            )
        }));
        if logged
            .iter()
            .any(|r| r.event == c.id || same(r.meta.name, &c.name) || same(r.meta.short, &c.short))
        {
            faults.push(format!(
                "{}: Nexus logs it, so its rules have its dates",
                c.id
            ));
        }
        for (words, known) in [(&c.modes, MODES), (&c.bands, BANDS)] {
            let unknown = words.iter().filter(|w| !known.contains(&w.as_str()));
            faults.extend(unknown.map(|w| format!("{}: {w:?} is not one of {known:?}", c.id)));
        }
        faults.extend(
            against_published(c)
                .into_iter()
                .map(|f| format!("{}: {f}", c.id)),
        );
    }
    faults
}

/// Where the rule and the sponsor's own dates part. A contest that runs once a year has to give
/// every window of a published year and no other; of one that repeats, the published ones.
fn against_published(c: &CalendarContest) -> Vec<String> {
    let year = |w: &EventWindow| tempo_base::datetime_utc(w.start_unix).0 as u16;
    let (Some(first), Some(last)) = (c.published.first(), c.published.last()) else {
        return Vec::new();
    };
    let mut faults = Vec::new();
    let mut found = Vec::new();
    // A year either side: a week, or a Friday start, over the New Year.
    for y in year(first) - 1..=year(last) + 1 {
        let by_rule = c.dates.windows_in(y);
        if by_rule.iter().any(|w| c.published.contains(w)) && !c.dates.repeats() {
            let extra = by_rule.iter().filter(|w| !c.published.contains(w));
            faults.extend(
                extra.map(|w| format!("not among the published dates: {}", window_text(*w))),
            );
        }
        found.extend(by_rule);
    }
    let missed = c.published.iter().filter(|w| !found.contains(w));
    faults.extend(
        missed.map(|w| format!("the rule does not give the published {}", window_text(*w))),
    );
    faults
}

/// The contests of the list this build was made with.
pub fn listed() -> &'static [CalendarContest] {
    static READ: OnceLock<Vec<CalendarContest>> = OnceLock::new();
    READ.get_or_init(|| read(LIST).map(|(contests, _)| contests).unwrap_or_default())
}

/// ⭐ **What runs between two moments**, those Nexus logs and those of the list, by start
/// ([`contests_between`]). An id is a rules id or one of [`listed`]; a listed contest the rules in
/// use have learned is in the answer once, by its rules.
pub fn runs_between(from_unix: u64, to_unix: u64) -> Vec<(&'static str, EventWindow)> {
    let logged = ruleset_ids();
    let rows: Vec<(&str, &DateRule)> = listed()
        .iter()
        .filter(|c| !logged.contains(&c.id.as_str()))
        .map(|c| (c.id.as_str(), &c.dates))
        .collect();
    contests_between(from_unix, to_unix, &rows)
}
