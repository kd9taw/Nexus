//! The Open Spotting Network's `heard` record: the FT8 and FT4 messages the operator's radio
//! decoded, period by period, sent in one batch per band, dial and mode about once a minute
//! (`POST /v0/heard`). Every DECISION here, none of the HTTP: the poster is the shell's, as for
//! the outcome records ([`crate::osn`], [`crate::osn_outbox`]).
//!
//! The rules this holds, each tested below:
//!
//! - **Built only while it may be sent.** The builder exists only while the operator takes part
//!   AND has said yes to sending what the radio decodes, with every forced-off case folded in
//!   ([`crate::settings::Settings::osn_switches`]: paused in every contest, Field Day and an
//!   Unassisted entry, and off with no callsign and locator the network takes). Off, nothing is
//!   kept in memory and nothing is posted ([`crate::osn::Osn::configure`]).
//! - **Only periods that began while it was on.** A period already under way at the yes, or when a
//!   contest pause ended, is left out: it was received in part before, and what was decoded of it
//!   then was never told ([`HeardBuilder::new`]).
//! - **A period is claimed only with evidence.** A listening period goes once the decoder's full
//!   pass of it was folded ([`HeardBuilder::finished`]): `dec` holds what it decoded, an empty
//!   list when it found nothing. An empty one goes only with proof that the radio's sound came in
//!   for (nearly) all of it ([`sound_throughout`], and a radio not known to be gone); without it
//!   the period is left out ([`HeardBuilder::finished_without_sound`]): a decoder given a
//!   switched-off radio's silence finds nothing too, and that says nothing about the band. Nor
//!   does an empty one go that was not listened in for FT8 or FT4 (the engine's `osn_listens`:
//!   another screen in use, Single decode, WSJT-X chosen as the source and not opened), or in which
//!   the radio said it was transmitting without Nexus ([`HeardBuilder::keyed_elsewhere`]). One with
//!   decodes is its own proof and always goes. A period the operator transmitted in goes as
//!   `tx: true`, with what Nexus knows of the over ([`tx_slot`]): its audio offset as the operator set it, the
//!   power it went out at only where the operator entered the radio's rating ([`TxPower`]), and
//!   the message itself with every
//!   locator in it cut to four characters, never a callsign of a locator's shape
//!   ([`SEND_TRANSMITTED_MESSAGE`]); a tune carrier, Nexus's
//!   or the radio's tuner's, makes a transmitting period with nothing known of the over. A period
//!   the decoder never finished (a band or mode change cut it) is left out, which the format reads
//!   as unknown, and so is one whose audio was received while the dial moved, or whose evidence
//!   disagrees on the dial: every period goes at the dial it was received on, or not at all.
//! - **Only what Nexus decoded.** Decodes a WSJT-X or JTDX beside it sends over UDP are that
//!   program's, and every batch names Nexus as the decoder: the engine tells nothing while its
//!   decodes come from another program.
//! - **Only what an error check accepted.** A decode no error check accepted
//!   ([`modes::Decode::unchecked`]) is never reported automatically anywhere in Nexus, and is left
//!   out here too. `ap` and `lowq` are WSJT-X's own marks: `lowq` only where WSJT-X prints its `?`,
//!   on a decode made with a-priori information whose quality is under 0.17. A decode outside a range the server checks is left out and counted; the period
//!   still counts as decoded. Past [`MAX_DECODES`] in one period the weakest are left out: the
//!   server refuses a whole batch over it (it would take the first 150; the strongest are kept).
//! - **Its own outbox.** `osn-heard.jsonl` beside the outcome outbox, never in it: at a batch a
//!   minute it would push the outcome records out. At most [`MAX_BATCHES`] lines (the oldest go
//!   first), none older than [`MAX_AGE_S`], posted [`PER_REQUEST`] at a time under [`MAX_BODY`]
//!   bytes, byte for byte as they stand in the file ([`body`]). It outlives a restart. The age
//!   limit holds whether sharing is on, off or paused: the records thread's tick deletes what is
//!   too old at least every [`AGE_CHECK_EVERY_S`] ([`heard_tick_pass`]), so what Settings counts
//!   as waiting is what can still be sent. Deleting never sends.
//! - **Counted for the operator.** Settings shows the periods, and the decoded messages in
//!   them, the server took (a running total in [`COUNT_NAME`] beside the outbox, as the outcome
//!   records' count is kept) and those waiting in the file ([`HeardOutbox::waiting`]). "Delete
//!   unsent" empties the file and leaves the count of what was sent ([`HeardOutbox::clear`]).
//! - **The same reply rules as the outcome records** ([`HeardOutbox::finish`]): a 200 removes the
//!   batch, a 400 or 413 removes it as malformed, a 429 keeps only what it held back for a limit
//!   and holds the next post until its `Retry-After`, anything else and no reply keep it.
//! - **Nothing waits for it.** The engine's hooks only copy each decode into memory under the
//!   client's lock (no I/O, as for the outcome hooks); the file is written on the records thread
//!   ([`heard_tick_pass`]) and posted on the upload thread ([`heard_upload_pass`]) with no lock
//!   held across the request.
//!
//! The record's shape is the schema's (`schema/v0/heard-request.schema.json` in the OSN
//! repository); a test validates every batch built here against a copy of it. `src`, the decoding
//! program, is `Nexus <version>`: Nexus decodes itself, and saying another program decoded it
//! would be untrue.

use std::collections::{BTreeMap, HashMap};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize, Serializer};

use crate::osn::{ask_post, lock, Osn, Poster, Reply, Sent};

/// Batches are made at most this often.
pub const SEND_EVERY_S: u64 = 60;
/// The server's limits (its `src/heard.ts`): it refuses a whole batch past any of them.
pub const MAX_SLOTS: usize = 40;
pub const MAX_DECODES: usize = 150;
/// The server refuses a period older than this, or further ahead than [`AHEAD_S`].
pub const OLDEST_S: u64 = 7 * 86_400;
pub const AHEAD_S: u64 = 600;
/// How long a period is remembered after it was sent, so later evidence never sends it twice.
const KEEP_S: u64 = 600;
/// A period with decodes whose full pass was never folded is forgotten this long after it began.
const HOLD_S: u64 = 300;

/// Whether a transmitting period says the message that went out (`msg`). **On, the operator's
/// call:** an over may carry a six-character locator (free text, or a VHF contest exchange) where
/// everything else the trial sends holds four, so every locator in it goes at four characters
/// ([`locators_at_four`]), as the network's own rule for a transmitted message has it. The rest of
/// what is known of the over (its audio offset and power) goes either way.
pub const SEND_TRANSMITTED_MESSAGE: bool = true;

/// The power the server takes on a transmitting period, watts.
const POWER_W: std::ops::RangeInclusive<f64> = 0.01..=2000.0;

/// The outbox, in the window's own settings folder (each radio window keeps its own).
pub const FILE_NAME: &str = "osn-heard.jsonl";
/// The running count of what the server took, beside the outbox.
pub const COUNT_NAME: &str = "osn-heard-sent-counted.json";
/// The most batches kept waiting; past it the oldest are dropped.
pub const MAX_BATCHES: usize = 2_000;
/// A batch holding a period older than this is dropped unsent: the server refuses anything over
/// seven days old, and an hour is left for it to be sent.
pub const MAX_AGE_S: u64 = OLDEST_S - 3_600;
/// How often the records thread's tick deletes what is past [`MAX_AGE_S`]: the tick comes every
/// second and the file can be large, so not every time. Within the hour [`MAX_AGE_S`] leaves, so
/// nothing waits past the server's [`OLDEST_S`].
pub const AGE_CHECK_EVERY_S: u64 = 3_600;
/// Batches in one request: the server takes at most 15.
pub const PER_REQUEST: usize = 15;
/// A request's body is kept under the server's 64 KiB cap; no batch is made bigger ([`lines`]).
pub const MAX_BODY: usize = 60_000;

/// The bands the server names, with their edges in kHz (its `src/heard.ts`). A dial's kHz must be
/// inside its band's.
const BANDS: [(&str, u64, u64); 16] = [
    ("160m", 1_800, 2_000),
    ("80m", 3_500, 4_000),
    ("60m", 5_250, 5_450),
    ("40m", 7_000, 7_300),
    ("30m", 10_100, 10_150),
    ("20m", 14_000, 14_350),
    ("17m", 18_068, 18_168),
    ("15m", 21_000, 21_450),
    ("12m", 24_890, 24_990),
    ("10m", 28_000, 29_700),
    ("6m", 50_000, 54_000),
    ("4m", 70_000, 70_500),
    ("2m", 144_000, 148_000),
    ("1.25m", 222_000, 225_000),
    ("70cm", 420_000, 450_000),
    ("23cm", 1_240_000, 1_300_000),
];

/// [`sound_throughout`] judges the audio this many samples at a time: 0.1 s at 12 kHz.
const SOUND_BLOCK: usize = 1_200;
/// How many samples of a period's audio may be no sound: 1 s, what the radio loop lets a decode pass
/// run without.
const SOUND_MISSING: usize = 12_000;

/// Whether sound came in for (nearly) all of `audio`, a period's audio up to the moment its full
/// decode pass ran (13.824 or 14.40 s of FT8's 15 s, 6.048 s of FT4's 7.5 s, WITHOUT the zeros that
/// fill the rest of the pass's frame): neither digital silence nor a frozen value, and no more than
/// [`SOUND_MISSING`] of it missing. Read at the 16 bits the decoder reads
/// ([`tempo_core::channel::capture_to_i16`]). A stretch that moves by a single step there is
/// rounding, not sound: a constant, or a sound card's own noise under one step, which is what a
/// switched-off radio leaves (a squelched IC-9700's measured a third of a step). A constant comes
/// out of the resampler with a ripple of up to 0.245 % of its level, so 0.3 % is nothing either; no
/// more than that, for a good card may stand on a DC offset.
///
/// Deliberately NO test of loudness above that: FT8 still decodes from a band under one step RMS,
/// so any louder limit would drop a band that is only quiet.
pub fn sound_throughout(audio: &[f32]) -> bool {
    let moves = |block: &[f32]| {
        let (lo, hi) = block
            .iter()
            .map(|x| (x * 32_767.0).round())
            .fold((f32::MAX, f32::MIN), |(lo, hi), x| (lo.min(x), hi.max(x)));
        hi - lo > (0.003 * hi.abs().max(lo.abs())).max(1.0)
    };
    let sound: usize = audio
        .chunks(SOUND_BLOCK)
        .filter(|b| moves(b))
        .map(<[f32]>::len)
        .sum();
    sound > 0 && sound + SOUND_MISSING >= audio.len()
}

/// `band` as the server names it, with its edges in kHz.
fn band_named(band: &str) -> Option<(&'static str, u64, u64)> {
    BANDS
        .iter()
        .find(|(name, _, _)| name.eq_ignore_ascii_case(band.trim()))
        .copied()
}

/// A period's length in half seconds, for the two modes sent.
fn period_halves(mode: &str) -> Option<u64> {
    match crate::osn_outcome::reported_mode(mode)? {
        "FT8" => Some(30),
        _ => Some(15),
    }
}

/// The `src` Nexus sends: the decoding program is Nexus itself.
pub fn src_name(version: &str) -> String {
    format!("Nexus {version}")
}

/// One decode, as Nexus showed it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct HeardDecode {
    /// Audio offset, Hz.
    pub df: u32,
    pub snr: i32,
    /// Time offset, seconds, to a tenth as the decode list prints it.
    #[serde(serialize_with = "tenths")]
    pub dt: f32,
    /// The message as decoded.
    pub msg: String,
    /// Decoded with a-priori information (the decode list's `a` mark).
    #[serde(skip_serializing_if = "is_false")]
    pub ap: bool,
    /// Low confidence, as WSJT-X marks it with `?`.
    #[serde(skip_serializing_if = "is_false")]
    pub lowq: bool,
}

fn tenth(dt: f32) -> f64 {
    (f64::from(dt) * 10.0).round() / 10.0
}

fn tenths<S: Serializer>(dt: &f32, s: S) -> Result<S::Ok, S::Error> {
    s.serialize_f64(tenth(*dt))
}

fn is_false(b: &bool) -> bool {
    !*b
}

impl HeardDecode {
    /// `d` as the record carries it; `None` for a decode no error check accepted, or one outside a
    /// range the server checks.
    pub fn from_decode(d: &modes::Decode) -> Option<Self> {
        if d.unchecked || !d.freq.is_finite() || !d.dt.is_finite() {
            return None;
        }
        let msg = d.message.trim();
        let h = HeardDecode {
            df: d.freq.round().max(0.0) as u32,
            snr: d.snr,
            dt: d.dt,
            msg: msg.to_string(),
            ap: d.nap > 0,
            // WSJT-X's `?`: set only on a decode made with a-priori information, quality under
            // 0.17 (WSJT-X 3.0.2 `lib/decoder.f90`, inside `if(nap.ne.0)`).
            lowq: d.nap > 0 && d.qual < 0.17,
        };
        (d.freq >= 0.0
            && h.df <= 6000
            && (-40..=60).contains(&h.snr)
            && (-5.0..=5.0).contains(&tenth(h.dt))
            && (1..=40).contains(&msg.len())
            && msg.bytes().all(|b| (0x20..=0x7e).contains(&b)))
        .then_some(h)
    }
}

/// A period start in half seconds, sent as Unix seconds: whole, or a half for FT4's :07.5.
fn half_seconds<S: Serializer>(h: &u64, s: S) -> Result<S::Ok, S::Error> {
    if h.is_multiple_of(2) {
        s.serialize_u64(h / 2)
    } else {
        s.serialize_f64(*h as f64 / 2.0)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct HeardSlot {
    /// The period's start in half seconds since 1970.
    #[serde(rename = "t", serialize_with = "half_seconds")]
    pub t_half: u64,
    /// What was decoded; empty: listening, and nothing heard. Absent on a transmitting period.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dec: Option<Vec<HeardDecode>>,
    /// The operator was transmitting in the period.
    #[serde(skip_serializing_if = "is_false")]
    pub tx: bool,
    /// The one message transmitted, as Nexus printed it with its locators at four characters:
    /// only with `tx`, and only while [`SEND_TRANSMITTED_MESSAGE`] lets it go.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msg: Option<String>,
    /// The over's audio offset, Hz, as the operator set it: only with `tx`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub df: Option<u32>,
    /// The power the over went out at, watts: only with `tx`, and always with `power_src`.
    #[serde(rename = "powerW", skip_serializing_if = "Option::is_none")]
    pub power_w: Option<f64>,
    #[serde(rename = "powerSrc", skip_serializing_if = "Option::is_none")]
    pub power_src: Option<PowerSrc>,
}

/// Where a transmitting period's power figure came from. The server also takes `typed` (Settings ▸
/// Station power), which Nexus never sends: power goes only with a rating the operator entered.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PowerSrc {
    /// The level the radio reports it is set to (read over CAT) as watts of its rated output:
    /// neither a measured output nor counting an amplifier.
    Radio,
}

/// The power an over went out at.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TxPower {
    pub watts: f64,
    pub src: PowerSrc,
}

impl TxPower {
    /// The power from what Nexus holds as an over is handed to the radio: `radio_level`, the level
    /// the radio last reported it is set to (0 to 1 of its output; `None` when it reports none),
    /// and `rated_by_hand`, the radio's rated output only when the operator entered it (`None` for
    /// the rating Nexus assumes for every radio, which is no figure for this one).
    ///
    /// The whole rule is here, so a different answer is a change to this function alone. Power is
    /// sent only with a rating the operator entered: the radio reports a level above zero and its
    /// rating was entered by hand, and the figure is that share of the rating, said as the radio's.
    /// Anything else is no figure at all; Settings ▸ Station power is never a stand-in.
    pub fn of_station(radio_level: Option<f32>, rated_by_hand: Option<u32>) -> Option<Self> {
        match (radio_level.filter(|l| l.is_finite()), rated_by_hand) {
            (Some(l), Some(rated_w)) if l > 0.0 => Some(TxPower {
                watts: (f64::from(l) * f64::from(rated_w) * 100.0).round() / 100.0,
                src: PowerSrc::Radio,
            }),
            _ => None,
        }
    }
}

/// What Nexus knows of one over it handed to the radio; each `None` where it does not.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TxFacts {
    /// The message, as Nexus printed it.
    pub msg: Option<String>,
    /// The audio offset as the operator set it, Hz: never the tone Split Operation moved it to.
    pub df: Option<f32>,
    pub power: Option<TxPower>,
    /// The calls the over is known to carry: the station's own and the one it works. A run of the
    /// message that is one of them, whole or as its base call around a `/`, is a callsign and is
    /// never cut as a locator ([`locators_at_four`]).
    pub calls: Vec<String>,
}

/// The transmitting period that starts at `t_half`, from every over handed to the radio in it:
/// `tx: true`, and what is known of the over, each field left out where it is not known or the
/// server would refuse it. More than one message in the period: no `msg` and no `df`. Overs at
/// different powers: no power. `msg` only when `send_msg` ([`SEND_TRANSMITTED_MESSAGE`]), every
/// locator in it at four characters ([`locators_at_four`]).
pub fn tx_slot(t_half: u64, overs: &[TxFacts], send_msg: bool) -> HeardSlot {
    let first = overs.first().cloned().unwrap_or_default();
    let one_message = overs.iter().all(|o| o.msg == first.msg && o.df == first.df);
    let one_power = overs.iter().all(|o| o.power == first.power);
    let msg = first
        .msg
        .map(|m| locators_at_four(m.trim(), &first.calls))
        .filter(|m| {
            send_msg
                && one_message
                && (1..=40).contains(&m.len())
                && m.bytes().all(|b| (0x20..=0x7e).contains(&b))
        });
    let df = first
        .df
        .filter(|f| one_message && f.is_finite() && (0.0..=6000.0).contains(&f.round()))
        .map(|f| f.round() as u32);
    let power = first
        .power
        .filter(|p| one_power && p.watts.is_finite() && POWER_W.contains(&p.watts));
    HeardSlot {
        t_half,
        dec: None,
        tx: true,
        msg,
        df,
        power_w: power.map(|p| p.watts),
        power_src: power.map(|p| p.src),
    }
}

/// `msg` with every Maidenhead locator finer than a square cut to its first four characters, the
/// precision of everything else the trial sends (the network's own rule for a transmitted
/// message). A locator is a run of letters and digits, bounded by anything else, that reads as
/// one of six, eight or ten characters ([`is_fine_locator`]); its case is kept, and nothing else
/// in the message changes.
///
/// A callsign is never cut, though special-event calls (RP80AB, GB22GD) have exactly a six-character
/// locator's shape, and cutting one would lose two characters and name a station that does not
/// exist: a run that is one of `calls` (the over's own and worked calls, whole, as the base call,
/// or as any part between `/`s) stays whole, and so does everything inside FT8's hashed brackets
/// `<...>`, which hold nothing but a call (free text has no `<`). Which word a message parser
/// calls a sender is never asked: a locator in free text ("QTH JO22OI") is cut whatever a parser makes of it.
fn locators_at_four(msg: &str, calls: &[String]) -> String {
    let calls: Vec<String> = calls
        .iter()
        .flat_map(|c| {
            c.split('/')
                .map(str::to_string)
                .chain([tempo_core::message::base_call(c)])
        })
        .collect();
    let mut out = String::with_capacity(msg.len());
    let mut rest = msg;
    while let Some(c) = rest.chars().next() {
        let run = rest.len()
            - rest
                .trim_start_matches(|c: char| c.is_ascii_alphanumeric())
                .len();
        if let Some(end) = rest.strip_prefix('<').and_then(|r| r.find('>')) {
            out.push_str(&rest[..end + 2]);
            rest = &rest[end + 2..];
        } else if run == 0 {
            out.push(c);
            rest = &rest[c.len_utf8()..];
        } else {
            let word = &rest[..run];
            let call = calls.iter().any(|k| k.eq_ignore_ascii_case(word));
            out.push_str(if is_fine_locator(word) && !call {
                &word[..4]
            } else {
                word
            });
            rest = &rest[run..];
        }
    }
    out
}

/// A locator of six, eight or ten characters, in any case: field letters A to R, square digits,
/// subsquare letters A to X, extended-square digits, then letters A to X again.
fn is_fine_locator(word: &str) -> bool {
    let b = word.as_bytes();
    matches!(b.len(), 6 | 8 | 10)
        && b.iter().enumerate().all(|(i, c)| {
            let c = c.to_ascii_uppercase();
            match i {
                0 | 1 => (b'A'..=b'R').contains(&c),
                2 | 3 | 6 | 7 => c.is_ascii_digit(),
                _ => (b'A'..=b'X').contains(&c),
            }
        })
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct HeardBatch {
    pub v: u8,
    pub kind: &'static str,
    /// The operator's callsign, without prefix or suffix.
    pub call: String,
    /// The operator's four-character locator.
    pub me: String,
    pub app: String,
    pub src: String,
    pub band: String,
    /// Dial frequency, Hz.
    pub dial: u64,
    pub mode: &'static str,
    pub slots: Vec<HeardSlot>,
}

/// Band, mode.
type Key = (&'static str, &'static str);

#[derive(Default)]
struct Slot {
    /// The dial every piece of evidence for the period was stamped with.
    dial: Option<u64>,
    dec: Vec<HeardDecode>,
    /// Each different over handed to the radio in the period; empty: not transmitting.
    tx: Vec<TxFacts>,
    /// The decoder's full pass of the period was folded, and says something of the band.
    done: bool,
    /// The radio said it was transmitting in the period, and not for Nexus
    /// ([`HeardBuilder::keyed_elsewhere`]).
    keyed_elsewhere: bool,
    /// Settled: given to a batch, or deleted unsent ([`HeardBuilder::forget_unsent`]). Later
    /// evidence for the period is dropped, so it is never sent (again).
    sent: bool,
    /// The dial moved inside the period, or its evidence disagrees on it: what was heard where is
    /// not known, and the period is never sent.
    unknown: bool,
}

impl Slot {
    /// There is something to say of the period: an over of Nexus's own, or a full pass, which with
    /// nothing decoded says something only of a radio that was receiving.
    fn says_something(&self) -> bool {
        !self.tx.is_empty() || self.done && !(self.keyed_elsewhere && self.dec.is_empty())
    }
}

/// What the radio decoded and transmitted, period by period, until it is sent.
pub struct HeardBuilder {
    call: String,
    me: String,
    app: String,
    src: String,
    /// The first period start taken, in half seconds since 1970: sending began (again) then.
    from_half: u64,
    slots: HashMap<Key, BTreeMap<u64, Slot>>,
    next_send: u64,
    unfit: u64,
}

impl HeardBuilder {
    /// For the operator's callsign and four-character locator; `app` names Nexus and its version,
    /// `src` the decoding program ([`src_name`]). A period that began before `from_half` (half
    /// seconds since 1970) is never sent, whatever evidence of it comes later.
    pub fn new(call: &str, grid4: &str, app: &str, src: &str, from_half: u64) -> Self {
        Self {
            call: crate::osn_outcome::base_call(call),
            me: grid4.to_ascii_uppercase(),
            app: app.to_string(),
            src: src.to_string(),
            from_half,
            slots: HashMap::new(),
            next_send: 0,
            unfit: 0,
        }
    }

    /// The computer's clock was set back past the moment sending began (it was fast then): sending
    /// goes on from `now_half` instead of waiting for the old time to come round again. The period
    /// in hand began before `now_half`, so it is still left out. Never later, and never for a clock
    /// not read yet (0).
    pub fn clock_set_back(&mut self, now_half: u64) {
        if now_half > 0 {
            self.from_half = self.from_half.min(now_half);
        }
    }

    /// The period starting at `t_half` on `band` in `mode`, if it is one the server takes (FT8 or
    /// FT4, a band it names, a start on the mode's grid), began while sending was on and is still
    /// to be sent, for evidence stamped with `dial_hz`: the dial it was received or sent on, `None`
    /// where the dial moved while it was. Evidence with no dial, a dial outside the band, or a dial other than the
    /// period's earlier evidence makes the period unknown: it is never sent.
    fn slot(
        &mut self,
        t_half: u64,
        band: &str,
        dial_hz: Option<u64>,
        mode: &str,
    ) -> Option<&mut Slot> {
        let period = period_halves(mode)?;
        let mode = crate::osn_outcome::reported_mode(mode)?;
        let (band, lo, hi) = band_named(band)?;
        if !t_half.is_multiple_of(period) || t_half < self.from_half {
            return None;
        }
        let dial_hz = dial_hz.filter(|d| (lo..=hi).contains(&(d / 1000)));
        let slot = self
            .slots
            .entry((band, mode))
            .or_default()
            .entry(t_half)
            .or_default();
        match dial_hz {
            Some(d) if *slot.dial.get_or_insert(d) == d => {}
            _ => {
                slot.unknown = true;
                slot.dec = Vec::new();
                slot.tx = Vec::new();
            }
        }
        (!slot.sent && !slot.unknown).then_some(slot)
    }

    /// The radio decoded `decodes` in the period that starts at `t_half`.
    pub fn decoded(
        &mut self,
        t_half: u64,
        band: &str,
        dial_hz: u64,
        mode: &str,
        decodes: &[modes::Decode],
    ) {
        let mut unfit = 0;
        if let Some(slot) = self.slot(t_half, band, Some(dial_hz), mode) {
            for d in decodes.iter().filter(|d| !d.unchecked) {
                match HeardDecode::from_decode(d) {
                    Some(h) => slot.dec.push(h),
                    None => unfit += 1,
                }
            }
        }
        self.unfit += unfit;
    }

    /// The decoder's full pass of the period that starts at `t_half` was folded: everything it
    /// decoded there has been given to [`Self::decoded`], and nothing is still to come.
    pub fn finished(&mut self, t_half: u64, band: &str, dial_hz: u64, mode: &str) {
        if let Some(slot) = self.slot(t_half, band, Some(dial_hz), mode) {
            slot.done = true;
        }
    }

    /// [`Self::finished`], with no proof that the radio's sound came in for the period: it is sent
    /// only when something was decoded in it.
    pub fn finished_without_sound(&mut self, t_half: u64, band: &str, dial_hz: u64, mode: &str) {
        if let Some(slot) = self.slot(t_half, band, Some(dial_hz), mode) {
            slot.done |= !slot.dec.is_empty();
        }
    }

    /// A pass of the period that starts at `t_half` was made from audio received while the dial
    /// moved: what was heard on which dial is not known, so the period is never sent.
    pub fn dial_moved(&mut self, t_half: u64, band: &str, mode: &str) {
        self.slot(t_half, band, None, mode);
    }

    /// The radio said, in the period that starts at `t_half`, that it was transmitting, and not for
    /// Nexus (its microphone, another program): with nothing decoded in it the period is left out,
    /// whether its full pass comes later or was folded already. It says nothing of the dial.
    pub fn keyed_elsewhere(&mut self, t_half: u64, band: &str, mode: &str) {
        let mode = period_halves(mode).and(crate::osn_outcome::reported_mode(mode));
        if let (Some(mode), Some((band, ..))) = (mode, band_named(band)) {
            let slots = self.slots.entry((band, mode)).or_default();
            slots.entry(t_half).or_default().keyed_elsewhere = true;
        }
    }

    /// The operator transmitted `over` in the period that starts at `t_half`.
    pub fn transmitted(
        &mut self,
        t_half: u64,
        band: &str,
        dial_hz: u64,
        mode: &str,
        over: TxFacts,
    ) {
        if let Some(slot) = self.slot(t_half, band, Some(dial_hz), mode) {
            if !slot.tx.contains(&over) {
                slot.tx.push(over);
            }
        }
    }

    /// "Delete unsent decodes": every period held and not yet sent is dropped unsent, and later
    /// evidence for it (a full pass still to come) is dropped too, so nothing collected before the
    /// press is sent after it. Periods that start later are collected as ever.
    pub fn forget_unsent(&mut self) {
        for s in self.slots.values_mut().flat_map(|m| m.values_mut()) {
            if !s.sent {
                s.sent = true;
                s.dec = Vec::new();
                s.tx = Vec::new();
            }
        }
    }

    /// Decodes left out for a value outside a range the server checks.
    pub fn unfit(&self) -> u64 {
        self.unfit
    }

    /// The batches due at `now`: at most once a [`SEND_EVERY_S`], every period that has ended,
    /// is not yet sent, is not unknown, and was either decoded through or transmitted in; one
    /// batch per band, mode and dial, at most [`MAX_SLOTS`] periods each.
    pub fn tick(&mut self, now: u64) -> Vec<HeardBatch> {
        if now < self.next_send {
            return Vec::new();
        }
        self.next_send = now + SEND_EVERY_S;
        let window = 2 * now.saturating_sub(OLDEST_S)..=2 * (now + AHEAD_S);
        let mut out = Vec::new();
        for (key, slots) in self.slots.iter_mut() {
            let period = period_halves(key.1).expect("only sent modes are kept");
            slots.retain(|h, _| window.contains(h));
            let mut due: BTreeMap<u64, Vec<HeardSlot>> = BTreeMap::new();
            for (&h, s) in slots.iter_mut().filter(|(&h, s)| {
                !s.sent && !s.unknown && s.says_something() && h + period <= 2 * now
            }) {
                s.sent = true;
                let dial = s.dial.expect("evidence is stamped with its dial");
                due.entry(dial).or_default().push(if s.tx.is_empty() {
                    HeardSlot {
                        t_half: h,
                        dec: Some(strongest(std::mem::take(&mut s.dec))),
                        tx: false,
                        msg: None,
                        df: None,
                        power_w: None,
                        power_src: None,
                    }
                } else {
                    tx_slot(h, &s.tx, SEND_TRANSMITTED_MESSAGE)
                });
            }
            slots.retain(|&h, s| {
                let age = (2 * now).saturating_sub(h);
                if s.sent || s.unknown {
                    age < 2 * KEEP_S
                } else {
                    age < 2 * HOLD_S || s.says_something()
                }
            });
            for (dial, due) in due {
                for batch in due.chunks(MAX_SLOTS) {
                    out.push(HeardBatch {
                        v: 1,
                        kind: "heard",
                        call: self.call.clone(),
                        me: self.me.clone(),
                        app: self.app.clone(),
                        src: self.src.clone(),
                        band: key.0.to_string(),
                        dial,
                        mode: key.1,
                        slots: batch.to_vec(),
                    });
                }
            }
        }
        self.slots.retain(|_, s| !s.is_empty());
        out.sort_by(|a, b| {
            (&a.band, a.mode, a.dial, a.slots[0].t_half).cmp(&(
                &b.band,
                b.mode,
                b.dial,
                b.slots[0].t_half,
            ))
        });
        out
    }
}

/// `dec` with at most [`MAX_DECODES`], the weakest left out, in the order they were decoded.
fn strongest(dec: Vec<HeardDecode>) -> Vec<HeardDecode> {
    strongest_of(dec, MAX_DECODES)
}

/// `dec` with at most `most`, the weakest left out, in the order they were decoded.
fn strongest_of(mut dec: Vec<HeardDecode>, most: usize) -> Vec<HeardDecode> {
    if dec.len() > most {
        let mut by_snr: Vec<usize> = (0..dec.len()).collect();
        by_snr.sort_by_key(|&i| std::cmp::Reverse(dec[i].snr));
        let mut keep = vec![false; dec.len()];
        for &i in &by_snr[..most] {
            keep[i] = true;
        }
        let mut i = 0;
        dec.retain(|_| {
            i += 1;
            keep[i - 1]
        });
    }
    dec
}

/// `batches` as outbox lines, each small enough to be posted alone under [`MAX_BODY`]: a batch
/// over it is split by period, and a single period over it on its own keeps its strongest
/// decodes only. The server refuses a body over 64 KiB, and a refused line would be deleted
/// unsent ([`HeardOutbox::finish`]). Made with no lock held ([`heard_tick_pass`]).
pub fn lines(batches: Vec<HeardBatch>) -> Vec<String> {
    lines_under(batches, MAX_BODY - body(&[]).len())
}

/// [`lines`], each at most `max` bytes.
fn lines_under(batches: Vec<HeardBatch>, max: usize) -> Vec<String> {
    fn push(mut b: HeardBatch, max: usize, out: &mut Vec<String>) {
        let line = serde_json::to_string(&b).expect("a batch is plain data");
        if line.len() <= max {
            out.push(line);
        } else if b.slots.len() > 1 {
            let rest = b.slots.split_off(b.slots.len() / 2);
            let second = HeardBatch {
                slots: rest,
                ..b.clone()
            };
            push(b, max, out);
            push(second, max, out);
        } else if let Some(dec) = b.slots.first_mut().and_then(|s| s.dec.as_mut()) {
            // One period alone over the cap: its weakest decode goes, until it fits. A period
            // with nothing left that still does not fit (none can: a transmitting period is a
            // few dozen bytes) is not written at all.
            if let Some(fewer) = dec.len().checked_sub(1) {
                *dec = strongest_of(std::mem::take(dec), fewer);
                push(b, max, out);
            }
        }
    }
    let mut out = Vec::new();
    for b in batches {
        push(b, max, &mut out);
    }
    out
}

// ---- the outbox ----

/// The request body for a batch of lines: the lines themselves, joined, not re-encoded.
pub fn body(batch: &[String]) -> String {
    format!("{{\"batches\":[{}]}}", batch.join(","))
}

/// The oldest period in a line, in seconds, if the line is a batch.
fn oldest(line: &str) -> Option<Option<f64>> {
    let v = serde_json::from_str::<serde_json::Value>(line).ok()?;
    v.is_object().then(|| {
        v["slots"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| s["t"].as_f64())
            .reduce(f64::min)
    })
}

/// How many periods, and decoded messages in them, some batches hold: what Settings counts. A
/// transmitting period is a period; the message it sent is no decoded message.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeardCount {
    pub periods: u64,
    pub messages: u64,
}

impl HeardCount {
    /// The count of the batch lines `lines` (a line that is not a batch counts nothing).
    fn of<'a>(lines: impl IntoIterator<Item = &'a str>) -> Self {
        let mut n = HeardCount::default();
        for line in lines {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            for slot in v["slots"].as_array().into_iter().flatten() {
                n.periods += 1;
                n.messages += slot["dec"].as_array().map_or(0, |d| d.len() as u64);
            }
        }
        n
    }
}

/// The heard batches waiting to be sent, one JSON line each, and the count of those sent.
pub struct HeardOutbox {
    file: PathBuf,
    count_file: PathBuf,
    guard: Mutex<()>,
    /// When the tick last deleted what is too old ([`heard_tick_pass`]); 0 before the first time.
    age_checked_at: AtomicU64,
}

impl HeardOutbox {
    pub fn new(dir: &Path) -> Self {
        Self {
            file: dir.join(FILE_NAME),
            count_file: dir.join(COUNT_NAME),
            guard: Mutex::new(()),
            age_checked_at: AtomicU64::new(0),
        }
    }

    /// What the server has taken so far, a running total. Unreadable reads as none.
    pub fn counted_sent(&self) -> HeardCount {
        std::fs::read_to_string(&self.count_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    /// What waits in the file now.
    pub fn waiting(&self) -> HeardCount {
        HeardCount::of(self.contents().lines())
    }

    /// Adds the lines of `batch` the server took (every index but `refused`) to the count.
    /// Called with the lock held.
    fn count_taken(&self, batch: &[String], refused: &[usize]) -> io::Result<()> {
        let taken = HeardCount::of(
            batch
                .iter()
                .enumerate()
                .filter(|(i, _)| !refused.contains(i))
                .map(|(_, l)| l.as_str()),
        );
        if taken == HeardCount::default() {
            return Ok(());
        }
        let was = self.counted_sent();
        let total = HeardCount {
            periods: was.periods + taken.periods,
            messages: was.messages + taken.messages,
        };
        std::fs::write(
            &self.count_file,
            serde_json::to_string(&total).expect("plain data"),
        )
    }

    fn hold(&self) -> std::sync::MutexGuard<'_, ()> {
        self.guard.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The outbox exactly as it is on disk.
    pub fn contents(&self) -> String {
        std::fs::read_to_string(&self.file).unwrap_or_default()
    }

    /// Whether nothing waits, without reading the file.
    pub fn is_empty(&self) -> bool {
        std::fs::metadata(&self.file).map_or(true, |m| m.len() == 0)
    }

    /// Adds batches, one line each, dropping the oldest past [`MAX_BATCHES`].
    pub fn append(&self, lines: &[String]) -> io::Result<()> {
        let _held = self.hold();
        self.append_held(lines)
    }

    /// [`Self::append`], called with the lock held.
    fn append_held(&self, lines: &[String]) -> io::Result<()> {
        if lines.is_empty() {
            return Ok(());
        }
        let text = self.contents();
        let mut all: Vec<&str> = text.lines().collect();
        all.extend(lines.iter().map(String::as_str));
        let from = all.len().saturating_sub(MAX_BATCHES);
        self.write(&all[from..])
    }

    /// Drops lines that are not a batch (only a damaged file holds one: it would make the whole
    /// request unreadable) and batches holding a period more than [`MAX_AGE_S`] before `now`.
    pub fn prune(&self, now: u64) -> io::Result<()> {
        let _held = self.hold();
        self.prune_held(now)
    }

    /// [`Self::prune`], called with the lock held.
    fn prune_held(&self, now: u64) -> io::Result<()> {
        let text = self.contents();
        let kept: Vec<&str> = text
            .lines()
            .filter(|l| {
                oldest(l).is_some_and(|t| t.is_none_or(|t| now as f64 - t <= MAX_AGE_S as f64))
            })
            .collect();
        if kept.len() == text.lines().count() {
            return Ok(());
        }
        self.write(&kept)
    }

    /// The next batches to send, oldest first: at most [`PER_REQUEST`], and under [`MAX_BODY`]
    /// together unless the first is over it alone.
    pub fn batch(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let mut size = body(&[]).len();
        for line in self.contents().lines().take(PER_REQUEST) {
            if !out.is_empty() && size + line.len() + 1 > MAX_BODY {
                break;
            }
            size += line.len() + 1;
            out.push(line.to_string());
        }
        out
    }

    /// What the server's answer to `batch` means:
    ///
    /// | Reply | Do |
    /// | --- | --- |
    /// | 200 `{"accepted":n,"refused":[{"i":..}]}` | remove the whole batch, the refused too (sending them again gets the same answer) |
    /// | 400, 413 | the request itself is malformed and sending it again changes nothing: remove it |
    /// | 429 | a limit reached part-way: keep only the batches refused with a `limit:` reason (all of them if the body cannot be read), and send nothing before its `Retry-After` |
    /// | any other status (404, 422, 5xx) | keep it, and try again later |
    /// | no reply | keep it |
    pub fn finish(&self, batch: &[String], result: Result<Reply, String>) -> io::Result<Sent> {
        let refused = |body: &str| -> Option<Vec<(usize, String)>> {
            let v = serde_json::from_str::<serde_json::Value>(body).ok()?;
            Some(
                v["refused"]
                    .as_array()?
                    .iter()
                    .filter_map(|x| {
                        Some((
                            x["i"].as_u64()? as usize,
                            x["why"].as_str().unwrap_or_default().to_string(),
                        ))
                    })
                    .collect(),
            )
        };
        match result {
            Ok(r) if r.status == 200 => {
                let named = refused(&r.body).unwrap_or_default();
                let _held = self.hold();
                let not_taken: Vec<usize> = named.iter().map(|(i, _)| *i).collect();
                // Out of the file first: a count that cannot be written must not leave a taken batch
                // to be posted again.
                self.settle_keeping(batch, &[])?;
                self.count_taken(batch, &not_taken)?;
                Ok(Sent::Accepted {
                    accepted: (0..batch.len())
                        .filter(|i| !named.iter().any(|(n, _)| n == i))
                        .count(),
                    of: batch.len(),
                })
            }
            Ok(r) if matches!(r.status, 400 | 413) => {
                let _held = self.hold();
                self.settle_keeping(batch, &[])?;
                Ok(Sent::Malformed {
                    records: batch.len(),
                    status: r.status,
                })
            }
            Ok(r) if r.status == 429 => {
                if let Some(named) = refused(&r.body) {
                    let keep: Vec<&str> = (0..batch.len())
                        .filter(|i| {
                            named
                                .iter()
                                .any(|(n, why)| n == i && why.starts_with("limit:"))
                        })
                        .map(|i| batch[i].as_str())
                        .collect();
                    let _held = self.hold();
                    // The server took every batch it did not name.
                    let not_taken: Vec<usize> = named.iter().map(|(i, _)| *i).collect();
                    self.settle_keeping(batch, &keep)?;
                    self.count_taken(batch, &not_taken)?;
                }
                Ok(Sent::Kept {
                    status: r.status,
                    retry_after: r.retry_after,
                })
            }
            Ok(r) => Ok(Sent::Kept {
                status: r.status,
                retry_after: r.retry_after,
            }),
            Err(_) => Ok(Sent::Unreachable),
        }
    }

    /// Removes `batch` from the front of the outbox, putting `keep` (lines of the batch, in
    /// order) back, only if the file still starts with it: a batch written meanwhile, or the
    /// outbox deleted meanwhile, is never mistaken for it. Called with the lock held.
    fn settle_keeping(&self, batch: &[String], keep: &[&str]) -> io::Result<()> {
        let text = self.contents();
        let lines: Vec<&str> = text.lines().collect();
        if lines.len() < batch.len() || !lines.iter().zip(batch).all(|(a, b)| a == b) {
            return Ok(());
        }
        let rest = keep
            .iter()
            .copied()
            .chain(lines[batch.len()..].iter().copied());
        self.write(&rest.collect::<Vec<_>>())
    }

    /// Replaces the outbox with `lines` (none: removes it), written beside it and renamed into
    /// place. Called with the lock held.
    fn write(&self, lines: &[&str]) -> io::Result<()> {
        if lines.is_empty() {
            return self.remove();
        }
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut text = lines.join("\n");
        text.push('\n');
        let next = self.file.with_extension("jsonl.next");
        std::fs::write(&next, text)?;
        std::fs::rename(&next, &self.file)
    }

    /// Removes the outbox, and the next file a write left beside it if it stopped between writing
    /// and renaming (a crash): no unsent batch is left on disk. Called with the lock held.
    fn remove(&self) -> io::Result<()> {
        for file in [self.file.with_extension("jsonl.next"), self.file.clone()] {
            match std::fs::remove_file(&file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }
}

/// Time passing: the batches due go into the outbox. Taken under the client's lock (memory only),
/// made into lines and written with it released, so the decode fold that waits on that lock
/// never waits on the encoding. A write that fails is said on the status line.
///
/// The outbox's lock is held from the take to the write, so "Delete unsent decodes"
/// ([`heard_delete_unsent`]) comes wholly before or wholly after: never between, where batches
/// taken before the press would be written after it.
///
/// It also deletes what is past [`MAX_AGE_S`], every [`AGE_CHECK_EVERY_S`] (and on the first tick,
/// and after the clock is set back), whatever the switches say: the upload pass drops it only when
/// a post is due, and while sharing is off or paused none is, so the file and Settings' waiting
/// count would keep batches that can never be sent.
pub fn heard_tick_pass(osn: &Mutex<Osn>, outbox: &HeardOutbox, now: u64) {
    let _held = outbox.hold();
    let last = outbox.age_checked_at.load(Ordering::Relaxed);
    if (last == 0 || now >= last + AGE_CHECK_EVERY_S || now < last) && !outbox.is_empty() {
        outbox.age_checked_at.store(now, Ordering::Relaxed);
        if let Err(e) = outbox.prune_held(now) {
            lock(osn).outbox_failed(&e.to_string());
        }
    }
    let batches = lock(osn).heard_tick(now);
    let lines = lines(batches);
    if let Err(e) = outbox.append_held(&lines) {
        lock(osn).outbox_failed(&e.to_string());
    }
}

/// "Delete unsent decodes": what the client holds unsent in memory is forgotten and every unsent
/// batch in the file is deleted, under the outbox's lock ([`heard_tick_pass`]). Nothing collected
/// before it is sent after it, but for a batch already in flight. The count of what was sent stays.
pub fn heard_delete_unsent(osn: &Mutex<Osn>, outbox: &HeardOutbox) -> io::Result<()> {
    let _held = outbox.hold();
    lock(osn).heard_forget_unsent();
    outbox.remove()
}

/// One pass of the heard uploader: when a post is due and the outbox holds something, drop what
/// is damaged or too old, post the oldest batches with no lock held ([`crate::osn::ask`], once they
/// are read from the file), and settle them by the reply.
pub fn heard_upload_pass(
    osn: &Mutex<Osn>,
    outbox: &HeardOutbox,
    poster: &dyn Poster,
    server: &str,
    now: impl Fn() -> u64,
) {
    if outbox.is_empty() || !lock(osn).heard_upload_due(now()) {
        return;
    }
    let batch = match outbox.prune(now()) {
        Ok(()) => outbox.batch(),
        Err(_) => Vec::new(),
    };
    if batch.is_empty() {
        let mut o = lock(osn);
        if o.begin_heard_upload(now()) {
            o.heard_upload_done(now(), &Sent::Nothing);
        }
        return;
    }
    let body = body(&batch);
    let result = ask_post(osn, poster, &format!("{server}/v0/heard"), |o| {
        o.begin_heard_upload(now()).then_some(body)
    });
    let Some(result) = result else {
        return;
    };
    let sent = match outbox.finish(&batch, result) {
        Ok(sent) => sent,
        Err(e) => {
            lock(osn).outbox_failed(&e.to_string());
            Sent::Nothing
        }
    };
    lock(osn).heard_upload_done(now(), &sent);
}

#[cfg(test)]
mod tests;
