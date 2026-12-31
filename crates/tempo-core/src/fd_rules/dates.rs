//! ⭐ **When a contest runs, as data** — the date rules of the contest calendar.
//!
//! The rules file's own `window` block says a full weekend of a month and nothing else
//! ([`super::WeekendRule`]). Sponsors also write a fixed date, a weekday of a month, every week,
//! a Friday start and a weekend in two or three parts. [`DateRule`] holds all of them: a DAY the
//! rule finds, and the PARTS of the contest counted from that day. All of it is UTC.
//!
//! ```json
//! { "form": "nth_full", "month": 12, "n": 1,
//!   "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 42 }] }
//! ```
//!
//! | `form` | the day | keys |
//! |---|---|---|
//! | `nth_full` / `last_full` | the Saturday of that full weekend | `month`, `n` 1 to 4 |
//! | `nth_weekday` / `last_weekday` | that weekday of the month | `month`, `weekday`, `n` 1 to 5 |
//! | `date` | the same date every year | `month`, `day` |
//! | `weekly` | that weekday, every week | `weekday`; no `overrides` |
//! | `listed` | none: the sponsor names the dates year by year | `overrides` and nothing else |
//!
//! * `every_month`: `true` in place of `month`, for the first four forms ("the fourth Wednesday of
//!   each month").
//! * `parts`: `start_day` (days from the rule's day, -1 is the day before), `start_hour_utc`,
//!   `start_minute`, `duration_hours`, `duration_minutes`; only `start_hour_utc` is required.
//! * `never_on` `{month, day}`: the rule's day is never that date, and a count goes on without it
//!   ("first full weekend of January, but never on January 1"); a weekly contest skips it.
//! * `overrides`: one year's own windows, ALL of them, in place of the rule's; `[]` is a year
//!   it does not run. "2027 runs a week later" is
//!   `"overrides": { "2027": ["2027-02-05 22:00 to 2027-02-07 22:00"] }` ([`window_from_text`]).
//!
//! A day that does not exist in a year (29 February, a fifth Monday) is a year or a month
//! without the contest.
//!
//! ⚠️ **A new meaning is a new `form`, never a new key or value inside one of these.** A form
//! this build does not know is `None` from [`DateRule::parse`], so its reader can leave that one
//! contest out, or fall back; a key the form does not use, known elsewhere or not, is an error,
//! because passed over it would show a wrong date. This is also why a rules file carries a new
//! form under `window.dates` and never as a new `weekend` word: released builds refuse the WHOLE
//! file over an unknown `weekend`, and ignore a key they do not know.

use super::{
    civil_year_of_unix, days_from_civil, days_in_month, rulesets, weekday, EventWindow, SATURDAY,
};
use std::collections::BTreeMap;

const DAY_SECS: i64 = 86_400;
/// The longest one part may be: a typing guard, over the longest a sponsor runs (a school week).
const MAX_PART_SECS: i64 = 14 * DAY_SECS;
/// The most parts one rule may have: twice a day for a week.
const MAX_PARTS: usize = 14;
/// The file's words for the weekdays, at the index [`weekday`] gives them.
const WEEKDAYS: [&str; 7] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/// Which days of a year a rule finds. A `month` of `None` is every month.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DayRule {
    /// The Saturday of a weekend that is wholly in the month; `None` is the last one.
    FullWeekend {
        month: Option<u32>,
        n: Option<usize>,
    },
    /// A weekday of the month; `None` is the last one.
    Weekday {
        month: Option<u32>,
        weekday: i64,
        n: Option<usize>,
    },
    Date {
        month: u32,
        day: u32,
    },
    Weekly {
        weekday: i64,
    },
    /// None by rule: only the years in `overrides`.
    Listed,
}

/// When a contest runs. See the module header for the file's form of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DateRule {
    day: DayRule,
    /// `(month, day)` the rule never falls on.
    never_on: Option<(u32, u32)>,
    /// `(start, length)` in seconds, the start counted from 0000Z of the rule's day.
    parts: Vec<(i64, i64)>,
    overrides: BTreeMap<u16, Vec<EventWindow>>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DateSpec {
    form: String,
    #[serde(default)]
    month: u32,
    #[serde(default)]
    every_month: bool,
    #[serde(default)]
    n: usize,
    #[serde(default)]
    weekday: String,
    #[serde(default)]
    day: u32,
    never_on: Option<MonthDay>,
    #[serde(default)]
    parts: Vec<PartSpec>,
    #[serde(default)]
    overrides: BTreeMap<String, Vec<String>>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct MonthDay {
    month: u32,
    day: u32,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PartSpec {
    #[serde(default)]
    start_day: i8,
    start_hour_utc: u8,
    #[serde(default)]
    start_minute: u8,
    #[serde(default)]
    duration_hours: u16,
    #[serde(default)]
    duration_minutes: u16,
}

impl PartSpec {
    fn checked(&self) -> Result<(i64, i64), String> {
        if !(-6..=6).contains(&self.start_day) {
            return Err(format!("start_day {}", self.start_day));
        }
        if self.start_hour_utc > 23 || self.start_minute > 59 {
            return Err(format!(
                "start {}:{:02}",
                self.start_hour_utc, self.start_minute
            ));
        }
        let start = i64::from(self.start_day) * DAY_SECS
            + i64::from(self.start_hour_utc) * 3600
            + i64::from(self.start_minute) * 60;
        let secs = i64::from(self.duration_hours) * 3600 + i64::from(self.duration_minutes) * 60;
        if !(1..=MAX_PART_SECS).contains(&secs) {
            return Err(format!(
                "duration {} h {} min",
                self.duration_hours, self.duration_minutes
            ));
        }
        Ok((start, secs))
    }
}

/// A month and day that exist, 29 February included.
fn check_date(month: u32, day: u32) -> Result<(u32, u32), String> {
    check_month(month)?;
    if !(1..=days_in_month(2028, month)).contains(&day) {
        return Err(format!("month {month} has no day {day}"));
    }
    Ok((month, day))
}

fn check_month(month: u32) -> Result<u32, String> {
    if !(1..=12).contains(&month) {
        return Err(format!("month {month}"));
    }
    Ok(month)
}

fn check_months(s: &DateSpec) -> Result<Option<u32>, String> {
    match (s.month, s.every_month) {
        (0, true) => Ok(None),
        (_, true) => Err("month and every_month".into()),
        (month, false) => check_month(month).map(Some),
    }
}

fn check_n(n: usize, most: usize) -> Result<Option<usize>, String> {
    if !(1..=most).contains(&n) {
        return Err(format!("n {n} (1 to {most})"));
    }
    Ok(Some(n))
}

fn check_weekday(word: &str) -> Result<i64, String> {
    WEEKDAYS
        .iter()
        .position(|w| *w == word)
        .map(|i| i as i64)
        .ok_or_else(|| format!("weekday {word:?} (one of {})", WEEKDAYS.join(" ")))
}

/// The start of a UTC minute written `2027-02-26 22:00`; `None` for any other text and for a time
/// that does not exist.
pub(crate) fn unix_from_text(text: &str) -> Option<u64> {
    let num = |at: std::ops::Range<usize>| text.get(at)?.parse::<u32>().ok();
    let (y, m, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, min) = (num(11..13)?, num(14..16)?);
    let year = i64::from(y);
    let real = (1..=12).contains(&m) && (1..=days_in_month(year, m)).contains(&d);
    // Written back, so a sign, a missing zero or another separator is not taken for a date.
    if !real || h > 23 || min > 59 || format!("{y:04}-{m:02}-{d:02} {h:02}:{min:02}") != text {
        return None;
    }
    let days = u64::try_from(days_from_civil(year, m, d)).ok()?;
    Some(days * DAY_SECS as u64 + u64::from(h) * 3600 + u64::from(min) * 60)
}

/// ⭐ **How a file writes one window**: `2027-02-26 22:00 to 2027-02-28 22:00`, UTC. The end is the
/// moment it is over, so a sponsor's "2359 UTC Sunday" is `00:00` of the Monday.
pub fn window_from_text(text: &str) -> Result<EventWindow, String> {
    let w = text.split_once(" to ").and_then(|(from, to)| {
        Some(EventWindow {
            start_unix: unix_from_text(from)?,
            end_unix: unix_from_text(to)?,
        })
    });
    w.filter(|w| (1..=MAX_PART_SECS).contains(&(w.end_unix as i64 - w.start_unix as i64)))
        .ok_or_else(|| format!("{text:?} is not \"2027-02-26 22:00 to 2027-02-28 22:00\""))
}

/// A window as [`window_from_text`] reads it.
pub fn window_text(w: EventWindow) -> String {
    let at = |unix| {
        let (y, m, d, h, min, _) = tempo_base::datetime_utc(unix);
        format!("{y:04}-{m:02}-{d:02} {h:02}:{min:02}")
    };
    format!("{} to {}", at(w.start_unix), at(w.end_unix))
}

impl DateRule {
    /// Read one `dates` block. `Ok(None)` is a `form` this build does not know.
    pub fn parse(json: &serde_json::Value) -> Result<Option<Self>, String> {
        // The form is read alone first: what stands beside one of a later build may have any shape.
        let form = json["form"].as_str().ok_or("no form")?;
        let names = match form {
            "nth_full" => "month every_month n never_on parts overrides",
            "last_full" => "month every_month never_on parts overrides",
            "nth_weekday" => "month every_month weekday n never_on parts overrides",
            "last_weekday" => "month every_month weekday never_on parts overrides",
            "date" => "month day never_on parts overrides",
            "weekly" => "weekday never_on parts",
            "listed" => "overrides",
            _ => return Ok(None),
        };
        let used = |name: &str| name == "form" || names.split(' ').any(|n| n == name);
        let mut given = json.as_object().into_iter().flat_map(|o| o.keys());
        if let Some(name) = given.find(|name| !used(name)) {
            return Err(format!(
                "{name:?} with the form {form:?} (it takes {names})"
            ));
        }
        let s: DateSpec =
            serde::Deserialize::deserialize(json).map_err(|e: serde_json::Error| e.to_string())?;
        let day = match s.form.as_str() {
            "nth_full" | "last_full" => DayRule::FullWeekend {
                month: check_months(&s)?,
                n: if s.form == "nth_full" {
                    check_n(s.n, 4)?
                } else {
                    None
                },
            },
            "nth_weekday" | "last_weekday" => DayRule::Weekday {
                month: check_months(&s)?,
                weekday: check_weekday(&s.weekday)?,
                n: if s.form == "nth_weekday" {
                    check_n(s.n, 5)?
                } else {
                    None
                },
            },
            "date" => {
                let (month, day) = check_date(s.month, s.day)?;
                DayRule::Date { month, day }
            }
            "weekly" => DayRule::Weekly {
                weekday: check_weekday(&s.weekday)?,
            },
            _ => DayRule::Listed,
        };
        let never_on = s.never_on.map(|d| check_date(d.month, d.day)).transpose()?;
        let parts = s
            .parts
            .iter()
            .map(PartSpec::checked)
            .collect::<Result<Vec<_>, _>>()?;
        if day == DayRule::Listed {
            if s.overrides.is_empty() {
                return Err("a listed contest has its windows in overrides".into());
            }
        } else if parts.is_empty() || parts.len() > MAX_PARTS {
            return Err(format!("{} parts (1 to {MAX_PARTS})", parts.len()));
        }
        if parts.windows(2).any(|p| p[0].0 + p[0].1 > p[1].0) {
            return Err("parts overlap or are out of order".into());
        }
        let mut overrides = BTreeMap::new();
        for (key, windows) in s.overrides {
            let year: u16 = key.parse().map_err(|_| format!("override year {key:?}"))?;
            let windows = windows
                .iter()
                .map(|w| window_from_text(w))
                .collect::<Result<Vec<_>, _>>()?;
            // A Friday start may stand in the old year; any other year is a slip.
            let in_year = |w: &EventWindow| {
                let friday = w.start_unix + 6 * DAY_SECS as u64;
                [w.start_unix, friday]
                    .map(civil_year_of_unix)
                    .contains(&year)
            };
            if !windows.iter().all(in_year) {
                return Err(format!("override {year} has a window of another year"));
            }
            overrides.insert(year, windows);
        }
        Ok(Some(DateRule {
            day,
            never_on,
            parts,
            overrides,
        }))
    }

    /// The days the rule finds in `year`, as days since 1970, in order.
    fn days_of(&self, year: u16) -> Vec<i64> {
        let y = i64::from(year);
        // `None` for a day this year does not have.
        let on = |(month, day): (u32, u32)| {
            (day <= days_in_month(y, month)).then(|| days_from_civil(y, month, day))
        };
        let never = self.never_on.and_then(on);
        let all = |from: i64, to: i64, wanted: i64| {
            (from..to).filter(move |d| weekday(*d) == wanted && Some(*d) != never)
        };
        // Up to, not including, `days_short` days before the month's end.
        let in_month = |month: u32, wanted: i64, days_short: i64, n: Option<usize>| {
            let first = days_from_civil(y, month, 1);
            let end = first + i64::from(days_in_month(y, month)) - days_short;
            let mut days = all(first, end, wanted);
            match n {
                Some(n) => days.nth(n - 1),
                None => days.next_back(),
            }
        };
        let months = |month: Option<u32>| month.map_or(1..=12, |m| m..=m);
        match self.day {
            // A Saturday on the month's last day has its Sunday in the next one.
            DayRule::FullWeekend { month, n } => months(month)
                .filter_map(|m| in_month(m, SATURDAY, 1, n))
                .collect(),
            DayRule::Weekday { month, weekday, n } => months(month)
                .filter_map(|m| in_month(m, weekday, 0, n))
                .collect(),
            DayRule::Date { month, day } => on((month, day))
                .filter(|d| Some(*d) != never)
                .into_iter()
                .collect(),
            DayRule::Weekly { weekday } => {
                let (first, end) = (days_from_civil(y, 1, 1), days_from_civil(y + 1, 1, 1));
                all(first, end, weekday).collect()
            }
            DayRule::Listed => Vec::new(),
        }
    }

    /// Whether it runs more than once a year by rule: every week, or every month.
    pub(crate) fn repeats(&self) -> bool {
        matches!(
            self.day,
            DayRule::Weekly { .. }
                | DayRule::FullWeekend { month: None, .. }
                | DayRule::Weekday { month: None, .. }
        )
    }

    /// The windows of the years it has by name, not by rule (`overrides`).
    pub(crate) fn named(&self) -> impl Iterator<Item = EventWindow> + '_ {
        self.overrides.values().flatten().copied()
    }

    /// The years whose own windows are fewer than the rule gives, as `(year, own, by the rule)`:
    /// whoever wrote them named what moved and lost the rest. A year of none is one it does not run.
    pub(crate) fn short_years(&self) -> impl Iterator<Item = (u16, usize, usize)> + '_ {
        let count = |(year, own): (&u16, &Vec<_>)| (*year, own.len(), self.by_rule(*year).len());
        let years = self.overrides.iter().map(count);
        years.filter(|&(_, own, by_rule)| own > 0 && own < by_rule)
    }

    /// Every window whose day is in `year`, in order. The first can begin in the old year and the
    /// last can end in the next one.
    pub fn windows_in(&self, year: u16) -> Vec<EventWindow> {
        let own = self.overrides.get(&year);
        own.cloned().unwrap_or_else(|| self.by_rule(year))
    }

    /// [`windows_in`](Self::windows_in) without `overrides`.
    fn by_rule(&self, year: u16) -> Vec<EventWindow> {
        self.days_of(year)
            .into_iter()
            .flat_map(|day| {
                self.parts
                    .iter()
                    .map(move |(at, secs)| (day * DAY_SECS + at, *secs))
            })
            .filter_map(|(start, secs)| {
                let start_unix = u64::try_from(start).ok()?;
                Some(EventWindow {
                    start_unix,
                    end_unix: start_unix + secs as u64,
                })
            })
            .collect()
    }

    /// The one window of a contest Nexus logs ([`check_one_a_year`](Self::check_one_a_year)).
    pub(super) fn first_in(&self, year: u16) -> Option<EventWindow> {
        self.windows_in(year).first().copied()
    }

    /// Refuse a rule a contest Nexus LOGS cannot have: its log is kept by the year
    /// ([`super::FdRuleset::running_of`]), so it has one window in every year and begins in it.
    /// 28 years hold every order of weekdays and leap days.
    pub(super) fn check_one_a_year(&self) -> Result<(), String> {
        for year in 2026..2054 {
            let windows = self.windows_in(year);
            if windows.len() != 1 || civil_year_of_unix(windows[0].start_unix) != year {
                return Err(format!(
                    "{} window(s) for {year} (a contest Nexus logs has one window that begins in \
                     each year)",
                    windows.len()
                ));
            }
        }
        Ok(())
    }
}

/// ⭐ **What runs between two moments, in order** — every window that overlaps `from_unix` up to
/// (not including) `to_unix`, a contest already running at `from_unix` included, by start, then
/// end, then id.
///
/// The contests of the rules in use ([`rulesets`]) are always in the answer, each under its rules
/// id and by its own year's rules. `rows` are the calendar's others, as `(id, rule)`; a row for a
/// contest Nexus logs needs no rule of its own and must not be given one, or it is listed twice.
pub fn contests_between<'a>(
    from_unix: u64,
    to_unix: u64,
    rows: &[(&'a str, &DateRule)],
) -> Vec<(&'a str, EventWindow)> {
    // A year either side: a contest that began in the old year, and a Friday start before
    // a first weekend.
    let years = civil_year_of_unix(from_unix).saturating_sub(1).max(1970)
        ..=civil_year_of_unix(to_unix).saturating_add(1);
    let mut out: Vec<(&'a str, EventWindow)> = Vec::new();
    for year in years {
        for rs in rulesets() {
            out.push((rs.event, rs.window_in(year)));
        }
        for &(id, rule) in rows {
            out.extend(rule.windows_in(year).into_iter().map(|w| (id, w)));
        }
    }
    out.retain(|(_, w)| w.start_unix < to_unix && w.end_unix > from_unix);
    out.sort_by_key(|&(id, w)| (w.start_unix, w.end_unix, id));
    out
}
