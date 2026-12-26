//! The Open Spotting Network's station report card, client side: every DECISION, none of the I/O.
//!
//! A card says how strongly one station is heard and how well it hears, band by band, against the
//! middle station of its area. It is asked for by callsign (`/v0/stations/{call}/card`, and with
//! `?band=` for one band in full), so ⛔ **this request carries a callsign**, which no band-figure
//! request does ([`crate::osn_figures`]). This module owns when a request may be made, what it
//! says, and what a reply means. The HTTP is the shell's (a [`Getter`]), so the rules are tested
//! with a stand-in and a clock the test sets, and no test reaches the server.
//!
//! The rules this holds, each tested in `osn_card/tests.rs`:
//!
//! - ⛔ **One press, one request, and nothing else ever asks.** [`press`] is the only way in. There
//!   is no timer, no retry, no refresh and nothing that remembers a request to make later: a
//!   failure waits for the next press.
//! - ⛔ **Nothing is sent during a contest, Field Day or an Unassisted entry**
//!   ([`Settings::osn_contest`]), read at the moment of the press. A card already here stays.
//! - **The press is the yes.** No switch and no consent of the network's is asked: the text beside
//!   the button says what a press sends.
//! - ⛔ **A request names the callsign and, for one band, the band. Nothing else** ([`request`]).
//! - ⛔ **One card, in memory only.** A press for another callsign drops the card and its bands.
//!   Nothing here writes a file or a log line, no error carries the address asked, and the types
//!   that hold a callsign have no `Debug`, so none can be printed.
//! - **A reply is taken whole or not at all** ([`parse`]): its types, its lengths and its numbers are
//!   checked, and only the keys the screen knows go on to it.
//! - **A server that asks for a wait gets it**, counted on a clock nobody can set.
//!
//! A card is for reading. Nothing here reaches the engine, a frequency, the call queue or the
//! transmitter.

use std::sync::Mutex;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::osn::{ask, is_amateur_call, Leave, Reply, MAX_RETRY_AFTER_S};
use crate::osn_figures::BANDS;
use crate::settings::Settings;

/// The wait after a 429 that names none.
const WAIT_UNNAMED_S: u64 = 60;
/// The longest reason of the server's that is shown, in characters.
const WHY_MAX: usize = 300;

/// What the rules need from the settings at a press. ⛔ [`Context::from_settings`] is the only way to
/// make one, so no caller can say "no contest" by hand.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Context {
    contest: bool,
}

impl Context {
    /// `contest_session` is the engine's to say, as for [`Settings::osn_switches`].
    pub fn from_settings(s: &Settings, contest_session: bool) -> Self {
        Context {
            contest: s.osn_contest(contest_session),
        }
    }
}

/// The shell's HTTP: one GET with no body. `None` is no reply at all, and says no more than that: an
/// HTTP library's own error names the address, which has the callsign in it. Implementations send
/// the user agent `nexus/<version>`, `If-None-Match` when `held` gives one, and nothing else that
/// could identify the machine; follow no redirect; and fill [`Reply::retry_after`] from a 429 or a
/// 503.
pub trait Getter {
    /// Takes the settings as they are at this moment into `card`, [`ask`]'s first step. False when
    /// nothing may start now.
    fn take_present(&self, _card: &Mutex<Card>) -> bool {
        false
    }
    fn get(&self, leave: Leave, url: &str, held: Option<&str>) -> Option<Reply>;
}

/// How the last press ended.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// Nothing asked for yet.
    #[default]
    Idle,
    /// The answer is the card held.
    Card,
    /// Not a callsign: nothing was sent.
    NotCallsign,
    /// A contest, Field Day or an Unassisted entry: nothing was sent.
    Contest,
    /// The server asked for a wait.
    Wait,
    /// No answer, or a server error that gives no reason.
    NoAnswer,
    /// The server did not take the request, and says why.
    Refused,
    /// The server has no cards to give, and says why.
    NoCards,
    /// An answer this build cannot read.
    Unreadable,
    /// This computer drives another station: nothing was sent.
    Driving,
}

/// What the screen is told.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// A press is being answered now.
    pub asking: bool,
    pub outcome: Outcome,
    /// While the server's wait lasts: when a press may ask again, Unix seconds.
    pub until: Option<u64>,
    /// The server's own reason, for [`Outcome::Refused`] and [`Outcome::NoCards`].
    pub why: Option<String>,
    pub card: Option<Held>,
}

impl State {
    /// What a computer driving another station answers, whatever is pressed.
    pub fn driving() -> Self {
        State {
            asking: false,
            outcome: Outcome::Driving,
            until: None,
            why: None,
            card: None,
        }
    }
}

/// The one card held, with the bands opened since.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Held {
    /// The callsign as it was asked for, in capitals; the server answers for its base callsign.
    pub asked: String,
    #[serde(flatten)]
    pub card: Read,
    pub bands: Vec<Read>,
}

impl Held {
    fn is(&self, call: &str) -> bool {
        self.asked == call || self.card.reply.call == call
    }

    fn band(&mut self, band: &str) -> Option<&mut Read> {
        self.bands
            .iter_mut()
            .find(|r| r.reply.band.as_deref() == Some(band))
    }
}

/// A reply, and when it was read.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Read {
    /// Unix seconds, on this computer's clock.
    pub read_at: u64,
    pub reply: CardReply,
}

/// One request: a GET of `path` on the server.
pub struct Request {
    pub path: String,
    /// `If-None-Match`: the date of the card held for the same request, in plain quotes.
    pub held: Option<String>,
    call: String,
    band: Option<&'static str>,
}

/// ⛔ What leaves the machine: the callsign, and the band when one is opened.
fn request(call: &str, band: Option<&'static str>, held: Option<u64>) -> Request {
    let station = call.replace('/', "%2F");
    let band_asked = band.map(|b| format!("?band={b}")).unwrap_or_default();
    Request {
        path: format!("/v0/stations/{station}/card{band_asked}"),
        held: held.map(|as_of| format!("\"{as_of}\"")),
        call: call.to_string(),
        band,
    }
}

/// A callsign the server can be asked about: what every request to the network requires of one, and
/// the server's own shape, so nothing it would refuse is sent.
fn askable(call: &str) -> bool {
    tempo_core::message::is_callsign(call) && is_amateur_call(call)
}

/// The server's wait: `wait_s` from `from`, on a clock nobody can set.
#[derive(Clone, Copy)]
struct Hold {
    from: Instant,
    wait_s: u64,
}

impl Hold {
    fn left_s(&self, steady: Instant) -> u64 {
        let run = steady.saturating_duration_since(self.from).as_secs();
        self.wait_s.saturating_sub(run)
    }
}

/// The rules' state, one per process: the card held, and how the last press ended.
#[derive(Default)]
pub struct Card {
    /// The settings as of the press. `None` until one was read: then nothing is asked.
    context: Option<Context>,
    held: Option<Held>,
    asking: bool,
    outcome: Outcome,
    why: Option<String>,
    hold: Option<Hold>,
}

impl Card {
    /// The settings as they are now.
    pub fn configure(&mut self, context: Context) {
        self.context = Some(context);
    }

    /// What the screen shows. Reads alone.
    pub fn state(&self, now: u64, steady: Instant) -> State {
        let left_s = self.hold.map_or(0, |h| h.left_s(steady));
        State {
            asking: self.asking,
            outcome: self.outcome,
            until: (left_s > 0).then_some(now + left_s),
            why: self.why.clone(),
            card: self.held.clone(),
        }
    }

    fn end(&mut self, outcome: Outcome) {
        (self.outcome, self.why) = (outcome, None);
    }

    /// One press, for `typed` or for one band of the card held for it. The request to make now, or
    /// `None`: nothing is sent, and [`Self::state`] says why.
    fn begin(&mut self, typed: &str, band: Option<&str>, steady: Instant) -> Option<Request> {
        // One at a time. The press that is being answered says how it ended.
        if self.asking {
            return None;
        }
        if self.context.is_none_or(|c| c.contest) {
            self.end(Outcome::Contest);
            return None;
        }
        let call = typed.trim().to_ascii_uppercase();
        if !askable(&call) {
            self.end(Outcome::NotCallsign);
            return None;
        }
        if self.hold.is_some_and(|h| h.left_s(steady) > 0) {
            self.end(Outcome::Wait);
            return None;
        }
        self.held = self.held.take().filter(|h| band.is_some() || h.is(&call));
        let request = match band {
            None => request(&call, None, self.held.as_ref().map(|h| h.card.reply.as_of)),
            Some(band) => {
                // A band is opened on the card on screen, and on no other.
                let band = BANDS.into_iter().find(|b| *b == band)?;
                let held = self.held.as_mut().filter(|h| h.is(&call))?;
                let as_of = held.band(band).map(|r| r.reply.as_of);
                request(&call, Some(band), as_of)
            }
        };
        self.asking = true;
        Some(request)
    }

    /// The answer to `request`, which came at `now`.
    fn done(&mut self, request: Request, result: Option<Reply>, now: u64, steady: Instant) {
        self.asking = false;
        let Some(reply) = result else {
            return self.end(Outcome::NoAnswer);
        };
        let outcome = match reply.status {
            200 => match parse(&request, &reply.body) {
                Some(card) => self.take(
                    request,
                    Read {
                        read_at: now,
                        reply: card,
                    },
                ),
                None => Outcome::Unreadable,
            },
            304 => self.renew(&request, now),
            429 => self.wait(reply.retry_after.unwrap_or(WAIT_UNNAMED_S), steady),
            503 if reply.retry_after.is_some() => {
                self.wait(reply.retry_after.unwrap_or_default(), steady)
            }
            status => {
                let why = why(&reply.body);
                // The status alone says what happened; the body may be missing, or not the server's own.
                // A reason is only ever shown, and without one the words that need it are not used.
                let outcome = match (status, &why) {
                    (503, Some(_)) => Outcome::NoCards,
                    (500.., _) => Outcome::NoAnswer,
                    (400, Some(_)) => Outcome::Refused,
                    _ => Outcome::Unreadable,
                };
                self.end(outcome);
                if matches!(outcome, Outcome::NoCards | Outcome::Refused) {
                    self.why = why;
                }
                return;
            }
        };
        self.end(outcome);
    }

    fn wait(&mut self, wait_s: u64, steady: Instant) -> Outcome {
        self.hold = Some(Hold {
            from: steady,
            wait_s: wait_s.min(MAX_RETRY_AFTER_S),
        });
        Outcome::Wait
    }

    /// Takes a new reply in.
    fn take(&mut self, request: Request, mut read: Read) -> Outcome {
        let gone = matches!(read.reply.status, Status::None | Status::Withheld);
        match (request.band, &mut self.held) {
            // A station withheld, or gone, since its card was read: the figures held go too.
            (Some(_), Some(held)) if gone => {
                read.reply.band = None;
                (held.card, held.bands) = (read, Vec::new());
            }
            (Some(band), Some(held)) => match held.band(band) {
                Some(old) => *old = read,
                None => held.bands.push(read),
            },
            // Begun on a card held, and nothing drops one while a request runs.
            (Some(_), None) => return Outcome::Unreadable,
            (None, held) => {
                *held = Some(Held {
                    asked: request.call,
                    card: read,
                    bands: Vec::new(),
                })
            }
        }
        Outcome::Card
    }

    /// The server says what is held is still its answer.
    fn renew(&mut self, request: &Request, now: u64) -> Outcome {
        let Some(held) = self.held.as_mut().filter(|_| request.held.is_some()) else {
            return Outcome::Unreadable;
        };
        match request.band {
            None => {
                held.asked.clone_from(&request.call);
                held.card.read_at = now;
            }
            Some(band) => {
                if let Some(read) = held.band(band) {
                    read.read_at = now;
                }
            }
        }
        Outcome::Card
    }
}

pub fn lock(card: &Mutex<Card>) -> std::sync::MutexGuard<'_, Card> {
    card.lock().unwrap_or_else(|p| p.into_inner())
}

/// ⛔ The operator pressed: the ONE way a card is asked for. `typed` is the callsign in the box, or for
/// `band` that of the card on screen. At most one request is made, and it has been answered, or
/// given up, on return. `clock` is the time and a clock that nobody can set.
pub fn press(
    card: &Mutex<Card>,
    getter: &dyn Getter,
    server: &str,
    typed: &str,
    band: Option<&str>,
    clock: impl Fn() -> (u64, Instant),
) -> State {
    let mut read = false;
    let answered = ask(
        card,
        |card| {
            read = getter.take_present(card);
            read
        },
        |card| card.begin(typed, band, clock().1),
        |leave, request: Request| {
            let url = format!("{server}{}", request.path);
            let result = getter.get(leave, &url, request.held.as_deref());
            (request, result)
        },
    );
    let (now, steady) = clock();
    let mut card = lock(card);
    match answered {
        Some((request, result)) => card.done(request, result, now, steady),
        // The settings could not be read, so nothing was sent.
        None if !read && !card.asking => card.end(Outcome::NoAnswer),
        None => {}
    }
    card.state(now, steady)
}

// ---- the reply ----

/// How much the server has on a station.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Full,
    Provisional,
    Thin,
    Withheld,
    None,
}

/// A card's reply, as the network publishes it (its `card-reply.schema.json`), with the keys the
/// screen knows. A key it does not know is let through, and goes no further.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardReply {
    v: u64,
    pub call: String,
    pub status: Status,
    /// The end of the last day the figures cover, Unix seconds.
    pub as_of: u64,
    stale: bool,
    days: u32,
    /// The band asked for, when one was.
    pub band: Option<String>,
    pub bands: Vec<Row>,
    limits: Vec<String>,
    attribution: String,
}

/// One mode on one band. A part that is `None` is not shown, and `why` may say why.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    mode: Mode,
    band: String,
    /// On a card made between daily runs alone: how many stations have heard it so far. A daily
    /// card never has it, which is what tells the two apart where both say `thin`.
    receivers: Option<u32>,
    sending: Option<Figure>,
    hearing: Option<Figure>,
    balance: Option<Balance>,
    direction: Option<Direction>,
    pattern: Option<Pattern>,
    day_night: Option<DayNight>,
    worst_hours: Option<WorstHours>,
    reach: Option<Reach>,
    middle_half: Option<MiddleHalf>,
    weekly: Option<Weekly>,
    #[serde(default)]
    why: Why,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Mode {
    #[serde(rename = "FT8")]
    Ft8,
    #[serde(rename = "FT4")]
    Ft4,
}

/// Why each part that is `None` is not shown, in the server's words.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Why {
    sending: Option<String>,
    hearing: Option<String>,
    balance: Option<String>,
    direction: Option<String>,
    pattern: Option<String>,
    day_night: Option<String>,
    worst_hours: Option<String>,
    reach: Option<String>,
    middle_half: Option<String>,
    weekly: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Figure {
    db: f64,
    /// `None` on a provisional figure, for which none is measured.
    pm: Option<f64>,
    pair_hours: u32,
    receivers: Option<u32>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Balance {
    db: f64,
    pm: Option<f64>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Direction {
    /// From north, eastward.
    db: [Option<f64>; 8],
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum Pattern {
    Clear {
        best: Sector,
        worst: Sector,
        spread: f64,
    },
    Text(NoPattern),
}

#[derive(Clone, Serialize, Deserialize)]
enum NoPattern {
    #[serde(rename = "no clear pattern")]
    NoClearPattern,
}

#[derive(Clone, Serialize, Deserialize)]
enum Sector {
    N,
    NE,
    E,
    SE,
    S,
    SW,
    W,
    NW,
}

#[derive(Clone, Serialize, Deserialize)]
struct DayNight {
    db: f64,
}

#[derive(Clone, Serialize, Deserialize)]
struct WorstHours {
    worst: u8,
    swing: f64,
}

#[derive(Clone, Serialize, Deserialize)]
struct Reach {
    receivers: u32,
    far: u32,
    area: Reached,
}

#[derive(Clone, Serialize, Deserialize)]
struct Reached {
    receivers: u32,
    far: u32,
}

#[derive(Clone, Serialize, Deserialize)]
struct MiddleHalf {
    sending: Option<[f64; 2]>,
    hearing: Option<[f64; 2]>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Weekly {
    weeks: Vec<Week>,
    changed: Changed,
}

#[derive(Clone, Serialize, Deserialize)]
struct Week {
    to: u64,
    sending: Option<f64>,
    hearing: Option<f64>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Changed {
    sending: bool,
    hearing: bool,
}

/// The year 2100: a later date is no date of a card.
const LATEST: u64 = 4_102_444_800;
/// No figure in dB is larger than this, either way.
const DB_MAX: f64 = 200.0;
/// The most a reply may hold: far over what the server sends, and little enough to draw.
const LIMITS_MAX: usize = 20;
const TEXT_MAX: usize = 600;
const WEEKS_MAX: usize = 26;

fn text_ok(s: &str) -> bool {
    !s.trim().is_empty() && s.chars().count() <= TEXT_MAX
}

impl Row {
    /// Every number and text in it is one a card can have.
    fn sound(&self) -> bool {
        let figure = |f: &Option<Figure>| f.iter().flat_map(|f| [Some(f.db), f.pm]).collect();
        let range = |r: &Option<[f64; 2]>| r.iter().flatten().map(|x| Some(*x)).collect();
        let mut db: Vec<Option<f64>> = Vec::new();
        db.extend::<Vec<_>>(figure(&self.sending));
        db.extend::<Vec<_>>(figure(&self.hearing));
        db.extend(self.balance.iter().flat_map(|b| [Some(b.db), b.pm]));
        db.extend(self.direction.iter().flat_map(|d| d.db));
        if let Some(Pattern::Clear { spread, .. }) = self.pattern {
            db.push(Some(spread));
        }
        db.extend(self.day_night.iter().map(|d| Some(d.db)));
        db.extend(self.worst_hours.iter().map(|w| Some(w.swing)));
        if let Some(half) = &self.middle_half {
            db.extend::<Vec<_>>(range(&half.sending));
            db.extend::<Vec<_>>(range(&half.hearing));
        }
        let weeks = self.weekly.as_ref().map_or(&[][..], |w| &w.weeks);
        db.extend(weeks.iter().flat_map(|w| [w.sending, w.hearing]));
        let w = &self.why;
        let whys = [
            &w.sending,
            &w.hearing,
            &w.balance,
            &w.direction,
            &w.pattern,
            &w.day_night,
            &w.worst_hours,
            &w.reach,
            &w.middle_half,
            &w.weekly,
        ];
        db.iter().flatten().all(|x| x.abs() <= DB_MAX)
            && self.worst_hours.as_ref().is_none_or(|w| w.worst < 24)
            && weeks.len() <= WEEKS_MAX
            && weeks.iter().all(|w| w.to <= LATEST)
            && whys.into_iter().flatten().all(|why| text_ok(why))
            && BANDS.contains(&self.band.as_str())
    }
}

/// A 200's body, if it answers `request` in the shape this build knows.
fn parse(request: &Request, body: &str) -> Option<CardReply> {
    let mut card: CardReply = serde_json::from_str(body).ok()?;
    let mut seen = Vec::new();
    let rows_sound = card.bands.iter().all(|row| {
        let new = !seen.contains(&(row.mode, row.band.clone()));
        seen.push((row.mode, row.band.clone()));
        new && row.sound() && request.band.is_none_or(|b| b == row.band)
    });
    let sound = card.v == 1
        && askable(&card.call)
        // The server answers for the base callsign, which is a part of the one asked for.
        && (request.call == card.call || request.call.split('/').any(|part| part == card.call))
        && card.band.as_deref() == request.band
        && card.as_of <= LATEST
        && (1..=366).contains(&card.days)
        && (1..=LIMITS_MAX).contains(&card.limits.len())
        && card.limits.iter().all(|l| text_ok(l))
        && text_ok(&card.attribution)
        && rows_sound;
    if matches!(card.status, Status::None | Status::Withheld) {
        card.bands.clear();
    }
    sound.then_some(card)
}

/// A refusal's `why`, as the server sent it.
fn why(body: &str) -> Option<String> {
    let body: serde_json::Value = serde_json::from_str(body).ok()?;
    let why = body.get("why")?.as_str()?.trim();
    (!why.is_empty()).then(|| why.chars().take(WHY_MAX).collect())
}

#[cfg(test)]
mod tests;
