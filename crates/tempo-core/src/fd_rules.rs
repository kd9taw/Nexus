//! The centralized Field Day ruleset — SFD (ARRL Field Day) and WFD (Winter
//! Field Day) rules defined in exactly ONE place so every surface (sequencer,
//! scoring, exports, N3FJP, the sections board) stays consistent across all
//! modes, and a pre-contest refresh is a one-table edit (Field Day spec §2 +
//! its §7 update model).
//!
//! Since the rules-as-data change the PARAMETERS live in `fd_rules.seed.json`
//! (bundled via `include_str!`) — dates/window rules, points, power tiers, the
//! bonus menu, sections, banned modes, assistance policy — while the ENGINE
//! stays code: scoring math, dupe enforcement, exchange grammar, the
//! weekend-window weekday MATH ([`FdRuleset::event_window`] interprets the
//! data's window rule), and the exporters. A downloaded `fd-rules.json` can
//! replace the seed at startup through [`install_from`] — the same
//! set-once-`OnceLock`, `&'static`-borrows, next-launch-activation pattern as
//! `propagation::dxcc::init_from`, with the same seed-floor rule (the bundled
//! seed wins over an invalid or older download) and the same LOUD
//! [`RulesInitError::AlreadyInitialized`] when something read the ruleset
//! before the startup install (a code-ordering regression, not a state).
//!
//! The file carries a `schema` number and this build reads **schema 2**. It is
//! a hard refusal, not a best effort: [`RulesetSpec`] gained `exchange`,
//! `domains`, `dupe` and `scoring` as REQUIRED blocks, and the only other way
//! to express that would be to serde-default them — which would let a rules
//! file that forgot a block load and score as though its author had decided
//! something (spec §8c). A schema-1 file is therefore refused by name here.
//!
//! An older build refuses THIS file too, and keeps its own bundled seed — but
//! not by name: `parse_spec` opens with `serde_json::from_str`, and a 1.x
//! `RulesetSpec` declares `scoring: String` where schema 2 writes a block, so
//! serde fails first with `bad JSON: invalid type: map, expected a string` and
//! the schema check never runs. Same refusal, different message; do not credit
//! the version check with it.
//!
//! ⚠️ **Schema 2 is still being filled in, and additions to it are ADDITIVE by
//! rule.** The `Scoring` refactor added `scoring.multipliers` as a REQUIRED key
//! rather than bumping to schema 3, and that choice has one cost worth naming:
//! a schema-2 file published BEFORE it — there is one published artifact and
//! one URL — is refused by this build until the workflow republishes the seed
//! (which the same merge does). The refusal is inert: `fd_rules_download_if_newer`
//! validates the candidate before writing anything, so the good local copy and
//! the seed floor are untouched and Field Day keeps scoring exactly as it did.
//! The reverse direction is what the additive rule buys — a shipped 1.11.x build
//! ignores an unknown key, so it keeps receiving rules updates. A key RENAMED or
//! RESHAPED inside schema 2 would take that away, permanently; that is a schema
//! bump, not an addition.
//!
//! `rules_year` stamps each ruleset; the pinned per-event score fixtures in the
//! tests below run against [`ruleset`] = the BUNDLED SEED (an installed file is
//! invisible to them by design — its visibility to the operator is the status
//! surface and the Cabrillo `X-NEXUS-RULES-YEAR` header), so they fail if a
//! seed edit changes a score without a matching test update, catching drift
//! before it ships.

use crate::contest::{
    ModePoints, MultScope, MultSource, MultiplierRule, PointsRule, PostMultiplier,
};
use crate::fieldday::FdEvent;
use std::collections::BTreeMap;
use std::sync::{OnceLock, RwLock};

pub mod custom;
pub mod dates;

/// The bundled parameters seed — the floor a downloaded file must beat, and
/// what [`ruleset`] activates when nothing (valid) was installed.
const SEED: &str = include_str!("fd_rules.seed.json");

/// The rules year this build was written for: the stamp of a contest that has one set whatever
/// the year (an operator's own, [`custom`]). ⚠️ **Never what a contest is scored by**: a rules
/// file may hold two years of it, and [`ruleset_at`] picks by the contest's own start.
pub const CURRENT_RULES_YEAR: u16 = 2026;
/// How long before a contest starts it is set up and scored by its own year's rules
/// ([`ruleset_at`]): thirty days. Until then the contest opened is last year's, whose log is
/// still exported and looked at.
pub const RULES_LEAD_SECS: u64 = 30 * 24 * 3600;
/// How long before a contest starts its running's day begins ([`FdRuleset::running_of`]):
/// a day. The morning a club sets up on is inside it, and a rehearsal on an earlier day is
/// not.
pub const RUNNING_DAY_LEAD_SECS: u64 = 24 * 3600;

/// One Field Day bonus (replaces the old `tempo_app::FD_BONUSES` tuple table).
/// `id` is the stable settings key; `points` is what a claimed bonus scores.
///
/// ⭐ **A bonus worth so much PER UNIT** — ARRL's 100 per transmitter on emergency power
/// (7.3.1), 20 per youth participant (7.3.15), 10 per message handled (7.3.6), 5 per GOTA
/// contact (7.3.13.1) — says so in [`per_unit`](Self::per_unit), and then `points` is NOT
/// what this build scores. `points` stays the single value an older build scores the box
/// at, because the rules file reaches installed builds: 1.14 to 1.23 ignore the new keys
/// and keep scoring `points` once ([`FdRuleset::claimed_bonus_points`] is the newer rule).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bonus {
    pub id: &'static str,
    pub label: &'static str,
    pub points: u32,
    /// Points per unit; `0` for a one-box bonus, which scores [`points`](Self::points).
    pub per_unit: u32,
    /// The most units the rule credits; `0` for no limit (GOTA: *"There is no limit to the
    /// number of contacts a single GOTA operator can make"*).
    pub max_units: u32,
    /// A lower limit for an entry class, by the class's letter: youth at a Class B station,
    /// *"maximum of 40 points"* (7.3.15.2), so `[("B", 2)]`.
    pub class_max_units: &'static [(&'static str, u32)],
    /// Where the count comes from.
    pub counted_from: BonusCount,
}

/// ⭐ **Who counts a per-unit bonus's units.**
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BonusCount {
    /// The operator types the count beside the box (`Settings::fd_bonus_counts`); a
    /// claimed box with no count typed is one unit, which is what a box scored before
    /// the count existed.
    #[default]
    Operator,
    /// The club's log counts it: one unit per counting contact a GOTA station made
    /// ([`crate::fieldday::FieldDayLog::gota_contacts`]). Nobody ticks or types it — like
    /// a bonus station, it is earned in the log, and a box would leave a club that missed
    /// it short on its entry.
    GotaContacts,
}

/// ⭐ **What the operator has claimed of the bonus menu** — the ticked ids, the counts typed
/// beside the per-unit ones, and the entry class whose letter can lower a limit.
#[derive(Debug, Clone, Copy)]
pub struct BonusClaim<'a> {
    pub claimed: &'a [String],
    pub counts: &'a BTreeMap<String, u32>,
    /// The entry class as the station sends it (`"3A"`); only its letter is read.
    pub class: &'a str,
}

/// The counts of a claim that typed none.
static NO_COUNTS: BTreeMap<String, u32> = BTreeMap::new();

impl BonusClaim<'_> {
    /// Nothing ticked and nothing typed: a log-counted bonus still scores.
    pub fn none() -> BonusClaim<'static> {
        BonusClaim {
            claimed: &[],
            counts: &NO_COUNTS,
            class: "",
        }
    }
}

/// ⭐ **One of a contest's OBJECTIVES** — Winter Field Day's thirteen (the sponsor's 2027
/// rules, p.6-7 and the worksheet on p.11), each worth an objective multiplier (OM).
///
/// Not a [`Bonus`]: a bonus ADDS points and an objective MULTIPLIES them — *"Total score =
/// (total QSO points) x (OM+1)"* (p.7). `implies` names the objectives that come with this
/// one: *"Achieving this objective qualifies you for the 'Operate station equipment on
/// alternative power' objective"* (p.6). `id` is the stable settings key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Objective {
    pub id: &'static str,
    pub label: &'static str,
    pub multiplier: u32,
    /// The other objectives this one earns with it, each counted once.
    pub implies: &'static [&'static str],
}

/// ⭐ **A bonus the LOG earns, not one the operator claims** — a station worth points
/// to whoever works it.
///
/// ILQP's own 2025 rules (w9awe.org, read 2026-09-17): *"any entrant contacting these
/// stations will have a 100 point bonus added to the final score. Total of 200 points
/// possible."* Every [`Bonus`] above it is a box the operator ticks; this one is in the
/// log already, so offering it as a box would leave an entrant who did not know about
/// the box submitting a score 200 points light.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BonusStation {
    /// The callsign, uppercase and without a portable affix — matched against each
    /// logged call's BASE ([`crate::message::base_call`]), so `W9AWE/M` counts and
    /// `KW9AWE` does not. A file writing an affix is refused, because the match would
    /// never fire and nothing would say so.
    pub call: &'static str,
    pub points: u32,
}

/// Points earned by working the bonus stations `stations` declares — **once per
/// station, whatever the band, mode or number of contacts.**
///
/// A free function so it can be tested against a literal list rather than a whole
/// installed ruleset; [`FdRuleset::bonus_station_points`] is the method every caller
/// actually uses.
pub fn bonus_station_points<'a, I>(stations: &[BonusStation], calls: I) -> u32
where
    I: IntoIterator<Item = &'a str>,
{
    if stations.is_empty() {
        return 0;
    }
    let mut hit = vec![false; stations.len()];
    for call in calls {
        if hit.iter().all(|h| *h) {
            break;
        }
        let call = call.trim();
        // The base-call walk allocates, so it is reached only by a call that could
        // need it — the ordinary log row is one `eq_ignore_ascii_case`.
        let base = call.contains('/').then(|| crate::message::base_call(call));
        for (i, s) in stations.iter().enumerate() {
            hit[i] = hit[i]
                || base
                    .as_deref()
                    .map_or_else(|| call.eq_ignore_ascii_case(s.call), |b| b == s.call);
        }
    }
    stations
        .iter()
        .zip(hit)
        .filter(|(_, h)| *h)
        .map(|(s, _)| s.points)
        .sum()
}

/// One ARRL/RAC Field Day section: the exchange abbreviation sent on the air
/// (e.g. `WI`), its full name, and the ARRL division it sits in (so the
/// worked-sections board can lay the cells out division-by-division).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Section {
    pub code: &'static str,
    pub name: &'static str,
    pub division: &'static str,
}

/// When a station counts again — re-exported from [`crate::contest`], where the key
/// BUILDER lives beside it.
///
/// Both Field Day events declare `(call, band, mode class)` and no exchange slots,
/// which is the shipped rule unchanged. The two slot lists are what a QSO party needs:
/// `by_fields` for working someone else's mobile, `by_sent_fields` for being one.
pub use crate::contest::DupeRule;

/// A time window for one occurrence of an event (Unix seconds, UTC).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EventWindow {
    pub start_unix: u64,
    pub end_unix: u64,
}

/// The event's assistance policy — advisory DATA for a UI warn chip (never an
/// enforcement input; scoring and dupes don't consult it). Ships DORMANT
/// (everything allowed) until the sponsor's actual rules text is read and
/// quoted in the seed's `_provenance` — see that field before flipping a flag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AssistancePolicy {
    pub spotting_allowed: bool,
    pub cluster_allowed: bool,
    /// i18n catalog key for the advisory note (`""` = none).
    pub assistance_note_key: &'static str,
    /// ⭐ **Spots may be POSTED only over amateur RF while the event runs** — Winter Field
    /// Day's *"You may spot yourself and others only via amateur RF."* (2027 rules, p.8).
    ///
    /// Unlike the two flags above this one is ENFORCED, not advisory: while the event runs
    /// for a station that has the contest switched on, Nexus posts no spot over the internet
    /// — no PSK Reporter report, no DX cluster spot, no POTA self-spot — and says why. What
    /// it RECEIVES is untouched, because the rule is about where a spot is posted. A rules
    /// key rather than a Winter Field Day branch, so another contest with the same rule
    /// takes it by one line of data.
    pub spots_rf_only: bool,
    /// May the entrant spot THEMSELVES? Separate from `spotting_allowed` because many contests
    /// that let an assisted entrant read spots still forbid posting your own call (CQ WW's
    /// "Self-spotting or asking to be spotted is not permitted."). Set only from the sponsor's
    /// own words, quoted in the seed's `_provenance.self_spot`; anything not read is `Unknown`.
    pub self_spot_allowed: SelfSpot,
}

/// Whether a contest's rules let an entrant spot their own call — three states, because "the
/// sponsor's text says nothing we could find" is not "allowed".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SelfSpot {
    Allowed,
    NotAllowed,
    #[default]
    Unknown,
}

/// Which Saturday of the month anchors the event weekend.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WeekendRule {
    /// The nth Saturday whose Sunday is still in the month (SFD: 4th of June; WFD:
    /// 4th of January since the sponsor's 2027 rules).
    NthFull(u8),
    /// The last such Saturday (CQ WW RTTY: the last full weekend of September — a
    /// spill into the next month is ruled out by "full", not here).
    LastFull,
}

/// The event-window RULE — the parameters half of the date computation. The
/// weekday MATH that interprets it stays code ([`FdRuleset::event_window`]);
/// `overrides` (absolute Unix per year) exists for a sponsor moving a date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowRule {
    pub month: u32,
    pub weekend: WeekendRule,
    /// Hours from 0000Z on the ANCHOR SATURDAY, `0..=47` — so 41 is 1700Z on the
    /// Sunday, which is when the Tennessee QSO Party starts. Both Field Day events
    /// are under 24 and read exactly as the name suggests.
    pub start_hour_utc: u64,
    pub duration_hours: u64,
    pub overrides: &'static [(u16, EventWindow)],
    /// ⭐ **A contest that runs ONCE** — an operator's one-date contest ([`custom`]). When set it
    /// is the window for every year, so a contest that has run reads as past and never as next
    /// year's. `None` for every ruleset a rules file carries.
    pub once: Option<EventWindow>,
    /// The true dates of a contest that is no full weekend starting on the Saturday or Sunday
    /// ([`dates`]); it wins over `month` to `duration_hours`, which released builds go by.
    pub dates: Option<&'static dates::DateRule>,
}

/// The complete rules for one Field Day event in one year — the single source
/// every surface reads.
#[derive(Debug)]
pub struct FdRuleset {
    /// The rules-file event id — `"arrlfd"`, `"wfd"`, `"tnqp"`, `"ohqp"`, `"cqp"`,
    /// `"txqp"`.
    ///
    /// ⭐ **An id, not an [`FdEvent`].** The table carries contests that enum has no
    /// arm for, and it must be able to: giving each new contest an arm would put
    /// every match on `FdEvent` in the tree (184 sites at `aaef8da2`) on the critical
    /// path of adding a row to a data file. [`FdEvent::code`] is the one place the
    /// two vocabularies meet, and [`ruleset`] is still typed on `FdEvent` so the two
    /// Field Day lookups stay infallible.
    pub event: &'static str,
    pub rules_year: u16,
    pub contest_id: &'static str,
    /// The exchange this event runs, as data. Byte-for-byte the exchange
    /// `contest::field_day` ships (cross-checked in the tests below).
    ///
    /// ⚠️ Nothing CONSUMES this yet — `contest::field_day()` is still the
    /// definition the RTTY sequencer copies against. Wiring the loaded block
    /// through the parser is a later batch; doing it here would have made this
    /// batch a behaviour change.
    pub exchange: &'static crate::contest::ExchangeSpec,
    pub scoring: crate::contest::Scoring,
    pub bonuses: &'static [Bonus],
    /// ⭐ **Stations worth points to whoever works them** ([`BonusStation`]) — ILQP's
    /// two club calls. Empty for every contest that names none, which is every contest
    /// written before this key existed.
    pub bonus_stations: &'static [BonusStation],
    /// ⭐ **Does a contact made through a satellite count?** `true` for every ruleset but
    /// Winter Field Day's 2027 one, whose sponsor says *"Cross-band, repeated, relayed,
    /// meshed, and/or internet-linked contacts do not count. Do not log any such contacts."*
    /// (2027 rules, p.5) and *"Satellite objectives are gone"* (p.3).
    ///
    /// A contact this gives no credit is still LOGGED and kept — it reaches the general log
    /// and LoTW like any satellite contact — but it scores nothing, enters no dupe index (so
    /// it never refuses a later contact that does count), and is left out of the files the
    /// entry submits.
    pub satellite_credit: bool,
    pub dupe_rule: DupeRule,
    /// Tempo (FT1 keyboard chat) is a first-class FD contact surface for this
    /// event: WFD `true` (the digital-friendly event), SFD `false`.
    pub tempo_fd: bool,
    /// On-air modes this event's rules BAN outright (uppercase ADIF-style
    /// names). WFD 2026 bans every WSJT mode while explicitly keeping RTTY and
    /// SSTV legal as Digital; ARRL FD bans none. Advisory data for a UI guard —
    /// scoring and dupes never consult it.
    pub banned_modes: &'static [&'static str],
    /// The OLD display-only objectives list: still parsed, and never populated. A build
    /// that predates [`objective_menu`](Self::objective_menu) counts each id in it as one
    /// objective whatever it is worth, so the real menu rides a key of its own.
    pub objectives: &'static [Bonus],
    /// ⭐ **The objectives this contest scores by** ([`Objective`]) — Winter Field Day's
    /// thirteen since the sponsor's 2027 rules, and empty for every other ruleset.
    ///
    /// ⚠️ **A key of its own, not values in [`objectives`](Self::objectives) or
    /// [`bonuses`](Self::bonuses), because the rules file reaches installed builds.** 1.14
    /// to 1.17 ignore an unknown key, and score neither old list as the sponsor does.
    pub objective_menu: &'static [Objective],
    /// Domains this ruleset DECLARES in the rules file. The reserved derived
    /// ids ([`arrl_sections_domain`], [`fd_sections_domain`]) are NOT in here —
    /// they are computed from the top-level section list, and a file that tries
    /// to declare one is refused. Empty for both Field Day events: neither
    /// needs a domain the loader does not already derive.
    pub domains: &'static [&'static crate::contest::Domain],
    pub assistance: AssistancePolicy,
    /// Advisory posture — `"warn"` only today (warn, never remove or disable a
    /// surface — operator ruling).
    pub enforcement: &'static str,
    /// ⭐ **An i18n key naming what this event's computed score LEAVES OUT**, or `""`
    /// when the score is complete.
    ///
    /// The state QSO parties need it and Field Day does not. TNQP and TXQP both award
    /// bonus points COMPUTED FROM THE LOG (100 per K4TCG QSO, 500 per Tennessee county
    /// with ≥10 QSOs; 500 per Texas mobile worked in five counties, 1000 per county a
    /// Texas mobile covers with ≥5 QSOs), and TNQP a multiplier gated on a per-county
    /// QSO count. [`PostMultiplier::Bonuses`] is a menu the operator TICKS and
    /// [`MultiplierRule`] cannot express a count threshold, so neither term is in the
    /// total this build shows. **An operator must not read a claimed score off a
    /// number that silently omits their bonuses** — so the omission is data the score
    /// surface renders, not a sentence in a provenance block nobody sees.
    ///
    /// [`PostMultiplier::Bonuses`]: crate::contest::PostMultiplier::Bonuses
    /// [`MultiplierRule`]: crate::contest::MultiplierRule
    pub score_note_key: &'static str,
    /// The algorithmic event-window rule, as data (spec §2.3 — the parameters
    /// are never hand-edited in code anymore; they ride the rules file).
    pub window: WindowRule,
    /// ⭐ **Does this sponsor's Cabrillo QSO template carry the trailing transmitter-id
    /// column?**
    ///
    /// A per-contest fact about the sponsor's own published template, so it belongs in
    /// the rules file beside the rest of them — and `false` is the explicit answer for
    /// the eight contests that shipped before it, one of which (OhQP) publishes the
    /// column as *"not permitted"* rather than merely absent.
    ///
    /// CQ WW and CQ WPX publish it: *"Note for Column 81 (transmitter number): For the
    /// MULTI-ONE and MULTI-TWO categories, the last column in the log indicates which
    /// transmitter made the QSO. It must be a 0 or a 1. This column is not required for
    /// other categories."* (<https://cqww.com/cabrillo.htm>, read 2026-09-09; the WPX
    /// page says the same for MULTI-TWO). Every sample QSO line on both pages carries
    /// the column, which is why a single-position entry writes `0` rather than omitting
    /// it — see [`ContestSession::transmitter_id`](crate::contest::ContestSession::transmitter_id).
    pub transmitter_column: bool,
    /// ⭐ **The sponsor's own Cabrillo exchange columns**, when its QSO template is not the
    /// structural one — empty for every contest whose template is (all of them before
    /// CQ WW RTTY). See [`CabrilloColumn`](crate::contest::CabrilloColumn).
    pub cabrillo_columns: &'static [crate::contest::CabrilloColumn],
    /// The OPTIONAL Cabrillo headers the sponsor's page lists and this build can source
    /// (`"CATEGORY-POWER"`, `"NAME"`…). Empty writes none — the header block every contest
    /// wrote before this existed.
    pub cabrillo_headers: &'static [&'static str],
    /// ⭐ **The optional headers that state the ENTRY** — `ENTRY-CLASS`, `CLUB`, `OPERATORS`
    /// and `QRP-COMPETITION` — written exactly as [`cabrillo_headers`](Self::cabrillo_headers)
    /// are: only where the ruleset lists them and they hold a value. The Illinois QSO Party's
    /// own sample log carries all four, and its 2026 rules say *"The header information is
    /// automatically pulled and used by the processing software"*.
    ///
    /// ⚠️ **A list of its own, not more names in `cabrillo_headers`, because the rules file
    /// reaches installed builds.** 1.17.0's loader refuses the whole file over one header it
    /// cannot write (measured: *`ruleset ilqp/2026: cabrillo header "ENTRY-CLASS" is not one
    /// this build can write`*), while it ignores an unknown key.
    pub cabrillo_entry_headers: &'static [&'static str],
    /// The sponsor's own entry classes, the only values `ENTRY-CLASS` is written with, in the
    /// sponsor's order — what Settings offers for the contest. Empty for every contest that
    /// declares none, and never non-empty without `ENTRY-CLASS` in
    /// [`cabrillo_entry_headers`](Self::cabrillo_entry_headers) (the loader refuses either
    /// half alone).
    pub entry_classes: &'static [&'static str],
    /// ⭐ **The sponsor's own `X-` headers, each filled from a SENT slot**: `(header, slot)`.
    /// Winter Field Day's example log carries `X-EXCHANGE: 3O`, its class and category
    /// (2027 rules, p.10). Empty for every contest that asks for none.
    ///
    /// ⚠️ A key of its own: an `X-` name in `cabrillo_headers` would make 1.17.0 refuse the
    /// whole rules file, while it ignores an unknown key.
    pub cabrillo_x_headers: &'static [(&'static str, &'static str)],
    /// ⭐ **The only `CATEGORY-POWER` values the sponsor takes**, when it names some: Winter
    /// Field Day's `QRP` or `LOW` (p.10; its limit is 100 W PEP, p.8). The declared power is
    /// written only when it is one of them, so a station left at HIGH claims nothing. Empty
    /// means whatever `cabrillo_headers` says about CATEGORY-POWER, as before.
    ///
    /// ⚠️ Never CATEGORY-POWER in `cabrillo_headers` for such a contest: 1.17.0 reads that
    /// list and would write `HIGH` for a picker left at HIGH.
    pub cabrillo_power_categories: &'static [&'static str],
    /// ⭐ **The sponsor's multi-operator classes, as its `CATEGORY-TRANSMITTER` values**, in its
    /// order — CQ WW's *"The category-transmitter is required for multi-operator entries and
    /// must be one of the following. ONE TWO UNLIMITED"* (Multi-Single, Multi-Two, Multi-Multi).
    /// Empty for every contest whose sponsor names none, which writes none. Written only for a
    /// `MULTI-OP` entry that declared one of these, and with it the `OPERATORS` line every such
    /// sponsor asks a multi-operator entry for (CQ WW: *"If you select a multi-operator category
    /// and do not enter operator callsigns in this field, the robot will reject your log"*).
    ///
    /// ⚠️ **A key of its own, as are the three below.** The builds that read
    /// [`cabrillo_entry_headers`](Self::cabrillo_entry_headers) refuse the whole rules file over
    /// one name that list does not know, exactly as 1.17.0 does over
    /// [`cabrillo_headers`](Self::cabrillo_headers); every build ignores a key it does not know.
    pub cabrillo_transmitter_categories: &'static [&'static str],
    /// ⭐ **The overlay categories the sponsor scores**, as its `CATEGORY-OVERLAY` values, in its
    /// order (CQ WW's `CLASSIC`, `ROOKIE` and `YOUTH`). Empty writes none.
    pub cabrillo_overlay_categories: &'static [&'static str],
    /// ⭐ **The `ADDRESS` headers the sponsor's template names**, in Cabrillo 3.0's order: every
    /// one of the five for CQ WW, `ADDRESS` alone for an ARRL template, whose city, state and
    /// postal code ride a second `ADDRESS` line (*"ADDRESS: Newington, CT 06111"*). Empty writes
    /// no address. See [`address_lines`](crate::contest::address_lines).
    pub cabrillo_address_headers: &'static [&'static str],
    /// ⭐ **The sponsor's template carries `SOAPBOX` lines** — the entrant's comments, and where
    /// CQ WW asks a Rookie for the date first licensed.
    pub cabrillo_soapbox: bool,
    /// ⭐ **The `CATEGORY-BAND` values an entry may declare**, in the sponsor's order — CQ WW's
    /// *"If you are entering an all band category, use ALL, otherwise select one of the individual
    /// bands shown"*: `ALL 160M 80M 40M 20M 15M 10M`. The declared band is written only when it is
    /// one of them. Empty for every contest whose sponsor names none, where `CATEGORY-BAND` in
    /// [`cabrillo_headers`](Self::cabrillo_headers) still means the band read off the log — which
    /// is also what a contest with both writes for an entry that declares none (CQ WW RTTY).
    ///
    /// ⚠️ A key of its own, as are the two below: every build ignores a key it does not know.
    pub cabrillo_band_categories: &'static [&'static str],
    /// ⭐ **The contest's own `CATEGORY-MODE`** (`CW` for CQ WW CW), written for every entry in it:
    /// a single-mode contest's entries are all in its mode, so it is a fact about the contest the
    /// entry picked and never a reading of its rows. `""` writes what `CATEGORY-MODE` in
    /// [`cabrillo_headers`](Self::cabrillo_headers) says (the log's mode), or none.
    pub cabrillo_mode_category: &'static str,
    /// ⭐ **The `CATEGORY-MODE` values an entry in this contest may take**, when the sponsor's
    /// entry modes are fewer than Cabrillo's: the ARRL 10-Meter Contest's Mixed-Mode, CW-Only and
    /// Phone-Only (Special Rules 3.2) are `CW SSB MIXED`. With a list, the log's mode is read off
    /// the contacts that count — a contact in a mode the contest bans is no part of the entry —
    /// and a phone contact is `SSB` unless the list takes `FM`, so an FM contact on 29 MHz does
    /// not turn a phone entry into a mixed one. A mode the list does not take claims nothing.
    /// Empty means the log's every mode, as before (`cabrillo_category_mode` in fieldday.rs).
    ///
    /// ⚠️ A key of its own, as is the one below: every build ignores a key it does not know, so an
    /// older build writes the log's mode as it always did.
    pub cabrillo_mode_categories: &'static [&'static str],
    /// ⭐ **The `CATEGORY-MODE` of every multi-operator entry**, where the sponsor allows one mode
    /// only (the ARRL 10-Meter Contest, Special Rules 3.3: *"Multioperator stations may only enter
    /// as Mixed-Mode"*). Written for a `MULTI-OP` entry whatever its log holds; `""` = the log's.
    pub cabrillo_multi_op_mode_category: &'static str,
    /// ⭐ **The header lines the sponsor requires**: the file's `cabrillo.required`, from
    /// [`CABRILLO_REQUIRABLE`], then its `cabrillo.entry_required`, from
    /// [`CABRILLO_ENTRY_REQUIRABLE`] (the Illinois QSO Party's entry class and email). What the
    /// Contest screen names when the entry has left one out, before the export (CQ's rules:
    /// *"Failure to fill out the header correctly may result in the entry being placed in the wrong
    /// category or reclassified as a Checklog"*). Never a refusal: the file is the entrant's to
    /// send. `CATEGORY-TRANSMITTER` and `OPERATORS` are required of a `MULTI-OP` entry only, and
    /// nothing of a `CHECKLOG`
    /// ([`FieldDayLog::cabrillo_missing`](crate::fieldday::FieldDayLog::cabrillo_missing)).
    pub cabrillo_required: &'static [&'static str],
    /// `LOCATION` spellings that differ from the exchange's: `(sent QTH, LOCATION)`.
    /// CQ WW RTTY's exchange sends `PEI` and its LOCATION list spells the same place `PE`.
    pub cabrillo_location: &'static [(&'static str, &'static str)],
    /// ⭐ **The slot whose SENT value is the entry's `LOCATION`**, or `""` for every contest
    /// whose `LOCATION` is the entrant's state (all of them before the New York QSO Party).
    ///
    /// NYQP's own Cabrillo specification (nyqp.org, *"2026 New York QSO Party Rules v1.1
    /// 2026-09-25"*): *"For fixed stations outside New York, use your state abbreviation,
    /// Canadian province abbreviation, or DX. For fixed stations in New York, use your
    /// NYQP-approved three-letter county abbreviation. For mobile and portable stations in
    /// New York, use the NYQP-approved three-letter county abbreviation of any county
    /// activated during the contest."* — role by role, exactly what the entry sends in its
    /// QTH slot, which is the whole of this key. The loader refuses a slot some role does
    /// not send.
    pub cabrillo_location_slot: &'static str,
    /// ⭐ **The station setting a W/VE entry's `LOCATION` is**, by its Rust name, or `""` for
    /// every contest whose `LOCATION` is the entrant's state. A `dx`-role entry is `DX` whatever
    /// it names, and a blank setting falls back to the state, as before this key.
    ///
    /// The ARRL RTTY Roundup's is `fd_section`, the operator's ARRL/RAC section: ARRL's log
    /// upload asks *"Location During Contest: Select ARRL/RAC sections or DX Outside US/Canada"*,
    /// and the Cabrillo header specification (WWROF) *"For USA and Canada stations LOCATION must
    /// be the ARRL section abbreviation. For foreign stations LOCATION must be 'DX'."* Its
    /// exchange sends the STATE, so the section cannot be read off what the entry sends, as
    /// Field Day's and Sweepstakes' is. The loader takes only a name in [`SENT_SLOT_SETTINGS`],
    /// and never beside `location_slot`.
    pub cabrillo_location_setting: &'static str,
    /// ⭐ **The bands this contest runs on, as ADVISORY data** (`"20m"`), or empty when the
    /// ruleset names none. Nothing scores or dupes off it: a contact on another band is
    /// logged, and the entry strip says the contest does not use that band.
    pub bands: &'static [&'static str],
    /// Other spellings of a W/VE location the operator may type into the state field,
    /// read as the code a role lists: `(typed, listed)`. CQ WW RTTY's exchange writes
    /// `PEI` and `NWT`, and Canada Post (and the sponsor's LOCATION list) write `PE` and
    /// `NT`. Empty for every contest that names none.
    pub location_aliases: &'static [(&'static str, &'static str)],
    /// ⭐ **The operator built this contest** ([`custom`]) — it lives in the user layer, not the
    /// rules file. `false` for every shipped and downloaded ruleset.
    pub custom: bool,
    /// The WSJT-X contest message an operator's contest's exchange has the SHAPE of, as the
    /// operator chose to use it ([`custom::ft_activity`]), or `None`. Always `None` for a shipped
    /// or downloaded ruleset.
    ///
    /// ⚠️ **What FT8/FT4 send for a custom contest**
    /// ([`FtMessages::for_contest`](crate::fieldday::FtMessages::for_contest) reads it, and only
    /// where `custom` is set): that activity's messages where this build sends them, the standard
    /// messages otherwise. A shipped contest's messages go by its id and never look here.
    pub ft_activity: Option<custom::FtActivity>,
    /// ⭐ **What the screen says about this contest** ([`ContestMeta`]): its name, badges, where
    /// its log goes, its off-time rule and the oldest build that can run it. Empty for a ruleset
    /// whose file carries no `meta` block, and for an operator's own contest, whose name is its
    /// definition's.
    pub meta: ContestMeta,
}

/// ⭐ **The display facts of a contest, as the rules file states them** — the optional `meta`
/// block of a ruleset. Everything a screen used to know about a contest by its id (the picker's
/// names, the badge, the sponsor's upload address, the minimum off time) rides here, so a contest
/// in the existing vocabulary reaches the picker, the setup and the Contest screen as a rules-file
/// row with no release.
///
/// ⚠️ **Display only, and never transmit.** Nothing here chooses an FT8/FT4 message set, an
/// exchange or a score: those are the ruleset's other blocks and code (`fieldday.rs`
/// `of_contest`). A wrong `meta` names a contest wrongly; it cannot change what goes on the air.
///
/// ⚠️ **A key older builds ignore** (the additive rule in this module's header): 1.14 to 1.26 read
/// a file carrying it exactly as one without, which `scripts/fd-rules-released-loader.sh` proves on
/// every publish.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ContestMeta {
    /// The sponsor's own name for the event, never translated (`"Ohio QSO Party"`); `""` when the
    /// file names none, and the screen then shows the id.
    pub name: &'static str,
    /// The short form, for a header (`"OhQP"`); `""` = the name.
    pub short: &'static str,
    /// The mode badge's form where `short` has a word too wide for the rail (`"Sep VHF"`); `""` =
    /// `short`.
    pub badge: &'static str,
    /// Who runs it (`"ARRL"`), a token.
    pub sponsor: &'static str,
    /// A family of contests (`"arrl"`, `"qso_party"`), a token.
    pub group: &'static str,
    /// The modes the contest is run in, as badges (`"CW"`, `"SSB"`, `"RTTY"`). Bans stay in
    /// [`FdRuleset::banned_modes`]; this scores and refuses nothing.
    pub modes: &'static [&'static str],
    /// The sponsor's rules page.
    pub rules_url: &'static str,
    /// Where the sponsor takes the Cabrillo log: its page, or an address. Shown to copy; Nexus
    /// never opens it or sends a log anywhere.
    pub submit: &'static str,
    /// The shortest break the sponsor's rules count as off time, in minutes; `0` = the rules name
    /// none.
    pub min_off_minutes: u32,
    /// ⭐ **The oldest Nexus that can run this contest** (`"1.27.0"`), or `""` for any. A row that
    /// needs a building block a build lacks still LOADS everywhere (the publish gate proves it),
    /// and an older build shows it greyed, "needs Nexus 1.27", and will not start it
    /// ([`FdRuleset::needs_build`]).
    pub since_build: &'static str,
    /// How the multiplier board blocks a declared domain's values, by domain id — display order;
    /// a group with no codes takes every value no other group lists. Absent for a domain whose
    /// board is one block.
    pub domain_groups: &'static [(&'static str, &'static [DomainGroup])],
}

/// One block of a multiplier board: a label (a token: `"W"`, `"VE"`, `"IL"`) and the codes in it.
/// No codes means every value of the domain no other group lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DomainGroup {
    pub label: &'static str,
    pub codes: &'static [&'static str],
}

/// The version of the Nexus build running this process (`"1.26.1"`), set once at launch
/// ([`set_running_build`]).
static RUNNING_BUILD: OnceLock<String> = OnceLock::new();

/// ⭐ **Tell the rules table which Nexus is running**, once, at launch — what
/// [`FdRuleset::too_new`] compares a contest's `since_build` with. A second call is ignored.
pub fn set_running_build(version: &str) {
    let _ = RUNNING_BUILD.set(version.trim().to_string());
}

/// The running build's version, or `""` when the launch has not said ([`set_running_build`]).
pub fn running_build() -> &'static str {
    RUNNING_BUILD.get().map_or("", String::as_str)
}

/// `major.minor.patch` of a version, a pre-release suffix ignored (`"1.27.0-beta.1"` is 1.27.0);
/// `None` for anything else.
fn version_triple(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let mut next = || parts.next().and_then(|p| p.parse::<u64>().ok());
    let triple = (next()?, next()?, next()?);
    parts.next().is_none().then_some(triple)
}

impl FdRuleset {
    /// ⭐ **The build this contest needs, when `running` is older** — its `since_build`, or `None`
    /// when `running` can run it (or the file names no build). A version that cannot be read on
    /// either side is not evidence of anything newer: `running` unreadable answers `None`, and a
    /// `since_build` the loader refuses never reaches here.
    pub fn needs_build(&self, running: &str) -> Option<&'static str> {
        let need = self.meta.since_build;
        if need.is_empty() {
            return None;
        }
        let have = version_triple(running)?;
        let want = version_triple(need)?;
        (want > have).then_some(need)
    }

    /// [`needs_build`](Self::needs_build) against the build running this process
    /// ([`running_build`]). A process whose launch never said which build it is (a test, a tool)
    /// refuses nothing.
    pub fn too_new(&self) -> Option<&'static str> {
        self.needs_build(running_build())
    }

    /// Points for one claimed bonus id (`None` = unknown id, scores nothing) —
    /// the moved `fd_bonus_points` semantics.
    pub fn bonus(&self, id: &str) -> Option<u32> {
        self.bonuses.iter().find(|b| b.id == id).map(|b| b.points)
    }

    /// Total points for a set of claimed bonus ids (unknown ids score nothing), each box
    /// once — no counts, and no GOTA contacts. The scoring paths call
    /// [`claimed_bonus_points`](Self::claimed_bonus_points).
    pub fn bonus_points(&self, claimed: &[String]) -> u32 {
        claimed.iter().filter_map(|id| self.bonus(id)).sum()
    }

    /// ⭐ **What one bonus of the menu scores** for `claim`, with `gota_contacts` the
    /// counting contacts the log holds from a GOTA station.
    pub fn bonus_value(&self, b: &Bonus, claim: BonusClaim<'_>, gota_contacts: u32) -> u32 {
        let claimed = claim.claimed.iter().any(|id| id == b.id);
        if b.per_unit == 0 {
            return if claimed { b.points } else { 0 };
        }
        let units = match b.counted_from {
            BonusCount::GotaContacts => gota_contacts,
            BonusCount::Operator if claimed => claim.counts.get(b.id).copied().unwrap_or(1),
            BonusCount::Operator => 0,
        };
        let letter = claim
            .class
            .trim()
            .chars()
            .last()
            .map(|c| c.to_ascii_uppercase());
        let limit = b
            .class_max_units
            .iter()
            .find(|(class, _)| class.chars().next() == letter)
            .map_or(b.max_units, |&(_, max)| max);
        let units = if limit == 0 { units } else { units.min(limit) };
        units.saturating_mul(b.per_unit)
    }

    /// ⭐ **The bonus menu's points for `claim`** — every bonus's
    /// [`bonus_value`](Self::bonus_value), added after the multiplier like every bonus.
    pub fn claimed_bonus_points(&self, claim: BonusClaim<'_>, gota_contacts: u32) -> u32 {
        self.bonuses
            .iter()
            .map(|b| self.bonus_value(b, claim, gota_contacts))
            .sum()
    }

    /// The objective this id names, when the menu has one.
    pub fn objective(&self, id: &str) -> Option<&'static Objective> {
        self.objective_menu.iter().find(|o| o.id == id)
    }

    /// ⭐ **The objectives a set of ticked ids EARNS**, in menu order: each ticked objective
    /// and every objective it implies, each once however many ticks reach it — the walk over
    /// the MENU is what counts each once. An id the menu does not name — an ARRL bonus, a
    /// typo — earns nothing.
    pub fn objectives_earned(&self, ticked: &[String]) -> Vec<&'static Objective> {
        let reached: Vec<&str> = ticked
            .iter()
            .filter_map(|id| self.objective(id))
            .flat_map(|o| std::iter::once(o.id).chain(o.implies.iter().copied()))
            .collect();
        self.objective_menu
            .iter()
            .filter(|o| reached.contains(&o.id))
            .collect()
    }

    /// ⭐ **The objective multiplier (OM)** a set of ticked ids earns: the sum over
    /// [`objectives_earned`](Self::objectives_earned).
    pub fn objective_multiplier(&self, ticked: &[String]) -> u32 {
        self.objectives_earned(ticked)
            .iter()
            .fold(0u32, |om, o| om.saturating_add(o.multiplier))
    }

    /// ⭐ **The sponsor's total for an objectives contest**: QSO points × (OM + 1), *"The +1
    /// is for participating"* (Winter Field Day 2027 rules, p.7).
    pub fn objective_total(&self, qso_points: u32, ticked: &[String]) -> u32 {
        qso_points.saturating_mul(self.objective_multiplier(ticked).saturating_add(1))
    }

    /// ⭐ **The whole claimed total, the ONE formula every surface asks** — the snapshot, the
    /// club line, the spectator board and the Cabrillo `CLAIMED-SCORE`.
    ///
    /// `scored` is [`Scoring::score`](crate::contest::Scoring::score)'s total (power tier and
    /// multipliers applied) and `bonus` the claimed and earned bonus points. A ruleset with
    /// an objective menu is the sponsor's objectives formula over the raw QSO points instead;
    /// every other ruleset is `scored + bonus`, exactly as before the menu existed.
    pub fn claimed_total(
        &self,
        qso_points: u32,
        scored: u32,
        bonus: u32,
        objectives: &[String],
    ) -> u32 {
        if self.objective_menu.is_empty() {
            scored + bonus
        } else {
            self.objective_total(qso_points, objectives) + bonus
        }
    }

    /// ⭐ **Points this LOG earns from the contest's bonus stations** — once per
    /// station, whatever the band or mode ([`bonus_station_points`]).
    ///
    /// Separate from [`bonus_points`](Self::bonus_points) because the two answer
    /// different questions: that one is what the operator CLAIMED, this one is what the
    /// log holds. 0 for every ruleset that declares no bonus station.
    pub fn bonus_station_points<'a, I>(&self, calls: I) -> u32
    where
        I: IntoIterator<Item = &'a str>,
    {
        bonus_station_points(self.bonus_stations, calls)
    }

    /// True if the ACTUAL on-air mode (e.g. `FT8`, `RTTY`) is banned by this
    /// event's rules (case-insensitive; whitespace trimmed). An empty mode — a
    /// legacy row with no recorded actual mode — is never banned.
    pub fn mode_banned(&self, mode: &str) -> bool {
        let up = mode.trim().to_ascii_uppercase();
        self.banned_modes.iter().any(|&m| m == up)
    }

    /// This event's window for `year`: a per-year override wins outright, else
    /// the weekday math interprets [`WindowRule`] (which weekend / start hour /
    /// duration are DATA; the full-weekend Saturday walk stays code).
    pub fn event_window(&self, year: u16) -> EventWindow {
        if let Some(w) = self.window.once {
            return w;
        }
        if let Some(&(_, w)) = self.window.overrides.iter().find(|(y, _)| *y == year) {
            return w;
        }
        if let Some(w) = self.window.dates.and_then(|d| d.first_in(year)) {
            return w;
        }
        let month = self.window.month;
        let sats = full_weekend_saturdays(year as i64, month, days_in_month(year as i64, month));
        let sat = match self.window.weekend {
            // Validation caps n at 4 and every month has ≥ 3 full weekends, so
            // the clamp-to-last is a never-taken guard, not a behavior.
            WeekendRule::NthFull(n) => sats
                .get(n as usize - 1)
                .or(sats.last())
                .copied()
                .expect("every month has a full weekend"),
            WeekendRule::LastFull => *sats.last().expect("every month has a full weekend"),
        };
        window(
            year as i64,
            month,
            sat,
            self.window.start_hour_utc,
            self.window.duration_hours * 3600,
        )
    }

    /// [`event_window`](Self::event_window) by the rules of `year` itself, when the file holds a
    /// set for it: a sponsor who moves a contest says so in the new year's rules.
    fn window_in(&self, year: u16) -> EventWindow {
        all_rulesets()
            .iter()
            .filter(|r| r.event == self.event && r.rules_year <= year)
            .max_by_key(|r| r.rules_year)
            .filter(|r| r.rules_year != self.rules_year)
            .map_or_else(|| self.event_window(year), |r| r.event_window(year))
    }

    /// Whether a contact logged at `unix` belongs in a log of running `running` under these
    /// rules: it was logged in that running ([`running_of`](Self::running_of)), and not under an
    /// older year's set ([`ruleset_at`]). A session begun keeps its set, so one opened long before
    /// its contest is on an older set than its own contacts' year, and they are still its own.
    pub fn holds(&self, unix: u64, running: u16) -> bool {
        self.running_of(unix) == running
            && ruleset_at(self.event, unix).is_none_or(|r| r.rules_year >= self.rules_year)
    }

    /// ⭐ **Which running of this contest a moment belongs to** — the year of the latest
    /// running whose DAY has begun by `unix`. A running's day begins
    /// [`RUNNING_DAY_LEAD_SECS`] before the contest starts, and lasts until the next
    /// running's day begins: the setup before the contest, the contest itself, and the days
    /// after it its logs are exported in.
    ///
    /// The Field Day journal restore reads it (`FieldDayLog::restore_journal`): a club's
    /// rehearsal days before the contest belongs to the running before, so its contacts are
    /// kept out of the contest's log.
    pub fn running_of(&self, unix: u64) -> u16 {
        let year = civil_year_of_unix(unix);
        let day_begins = |y: u16| {
            self.window_in(y)
                .start_unix
                .saturating_sub(RUNNING_DAY_LEAD_SECS)
        };
        if unix >= day_begins(year) {
            year
        } else {
            year.saturating_sub(1)
        }
    }

    /// The currently-running occurrence if `now` is inside one, else the next
    /// one — what the banner/countdown DTO carries (the TS date math this
    /// replaces hardcoded a 24 h duration and dropped WFD's final six hours). One begun on
    /// 31 December still runs on 1 January.
    pub fn next_or_running(&self, now_unix: u64) -> EventWindow {
        let year = civil_year_of_unix(now_unix);
        (year.saturating_sub(1).max(1970)..=year)
            .map(|y| self.window_in(y))
            .find(|w| now_unix < w.end_unix)
            .unwrap_or_else(|| self.window_in(year + 1))
    }

    /// ⭐ **The slots whose sent value the operator types for this contest** — every slot a role
    /// sends from [`SENT_SOURCE_ENTERED`], in field order. Empty for every shipped contest. A
    /// setup screen asks for these beside [`sent_settings`](Self::sent_settings), and stores the
    /// answers per contest in Settings, never in the contest's definition file.
    pub fn entered_slots(&self) -> Vec<&'static str> {
        self.exchange
            .fields
            .iter()
            .filter(|f| f.source == SENT_SOURCE_ENTERED)
            .filter(|f| self.exchange.roles.iter().any(|r| r.sends.contains(&f.key)))
            .map(|f| f.key)
            .collect()
    }

    /// ⭐ **The settings this contest's exchange sends from**: every `setting:` source, and every
    /// input of a `derived:` one, among the slots any role sends, in field order and each once.
    /// What a setup screen asks for before the contest starts, so it asks for this contest's and
    /// no other's. Rust field names, as [`SENT_SLOT_SETTINGS`] holds them. Last, the setting a W/VE
    /// entry's `LOCATION` is ([`Self::cabrillo_location_setting`]), which the setup asks for too.
    pub fn sent_settings(&self) -> Vec<&'static str> {
        let sent = |key: &str| self.exchange.roles.iter().any(|r| r.sends.contains(&key));
        let mut out: Vec<&'static str> = Vec::new();
        for field in self.exchange.fields.iter().filter(|f| sent(f.key)) {
            let names: &[&'static str] = match field.source.split_once(':') {
                Some(("setting", name)) => SENT_SLOT_SETTINGS
                    .iter()
                    .find(|s| **s == name)
                    .map_or(&[], std::slice::from_ref),
                Some(("derived", what)) => SENT_SLOT_DERIVATIONS
                    .iter()
                    .find(|(id, _)| *id == what)
                    .map_or(&[], |(_, inputs)| *inputs),
                _ => &[],
            };
            // ⭐ The county is sent only by an IN-STATE role (`derived:my_location` and its
            // `_or_typed` twin send the county there and the state everywhere else), so a
            // contest whose QTH no in-state role sends — CQ WW RTTY, the ARRL RTTY Roundup —
            // never asks a setup screen for one.
            let county_sent = self
                .exchange
                .roles
                .iter()
                .any(|r| r.id == "in_state" && r.sends.contains(&field.key));
            for name in names {
                if *name == "contest_qth_county" && !county_sent {
                    continue;
                }
                if !out.contains(name) {
                    out.push(name);
                }
            }
        }
        let location = self.cabrillo_location_setting;
        if !location.is_empty() && !out.contains(&location) {
            out.push(location);
        }
        out
    }
}

/// The rules-file ids of every contest the loaded table holds, in its order, each once — then
/// the operator's own contests ([`custom`]), in the order they were installed.
pub fn ruleset_ids() -> Vec<&'static str> {
    let mut ids: Vec<&'static str> = Vec::new();
    for r in rulesets().iter().chain(user().iter()) {
        if !ids.contains(&r.event) {
            ids.push(r.event);
        }
    }
    ids
}

/// ⭐ **Every contest the rules in use offer, one ruleset each** — the one in use now
/// ([`ruleset_now`]), in the file's order. The rules in use are a file
/// [`install_live`] put in use while the app runs, else the table it started with
/// ([`all_rulesets`]). The operator's own contests are not here ([`custom_defs`]). What the contest
/// picker lists.
pub fn rulesets() -> Vec<&'static FdRuleset> {
    let mut out: Vec<&'static FdRuleset> = Vec::new();
    for r in all_rulesets() {
        if !out.iter().any(|o| o.event == r.event) {
            if let Some(rs) = ruleset_now(r.event) {
                out.push(rs);
            }
        }
    }
    out
}

/// ⭐ **The operator's own contests** ([`custom`]) — the USER layer beside the rules table.
///
/// Not the `OnceLock`: a contest is built, edited and deleted while the app runs, so this layer
/// is swappable where the rules table is not. Each entry is a leaked `&'static`, the rules
/// table's own lifetime strategy, so a session that started under an entry keeps the ruleset it
/// started with whatever is installed after. The lookups read the rules table FIRST, and a rules
/// file may not use the `custom_` prefix, so neither layer can shadow the other.
///
/// Each entry keeps the definition it was compiled from: the name, the captions and the file
/// Export writes are the definition's, not the ruleset's.
static USER: RwLock<Vec<(&'static FdRuleset, custom::CustomDef)>> = RwLock::new(Vec::new());

/// The installed custom rulesets, in install order.
fn user() -> Vec<&'static FdRuleset> {
    let layer = USER.read().unwrap_or_else(|e| e.into_inner());
    layer.iter().map(|(rs, _)| *rs).collect()
}

/// ⭐ **The operator's installed contests, as their definitions**, in install order — what the
/// contest list shows and the contest file is written from.
pub fn custom_defs() -> Vec<custom::CustomDef> {
    let layer = USER.read().unwrap_or_else(|e| e.into_inner());
    layer.iter().map(|(_, def)| def.clone()).collect()
}

/// The definition of the installed operator contest `id`, or `None`.
pub fn custom_def(id: &str) -> Option<custom::CustomDef> {
    let layer = USER.read().unwrap_or_else(|e| e.into_inner());
    layer
        .iter()
        .find(|(rs, _)| rs.event == id)
        .map(|(_, def)| def.clone())
}

/// ⭐ **Install operator contests**: each definition is compiled ([`custom::compile`]) and
/// replaces the installed contest with its id, or joins the layer. A definition that is refused
/// is left out and reported as `(id, why)`; the others install. `now_unix` bounds a one-off date.
pub fn install_custom(defs: &[custom::CustomDef], now_unix: u64) -> Vec<(String, String)> {
    let mut refused = Vec::new();
    for def in defs {
        match custom::compile(def, now_unix) {
            Ok(rs) => {
                let rs: &'static FdRuleset = Box::leak(Box::new(rs));
                let mut layer = USER.write().unwrap_or_else(|e| e.into_inner());
                match layer.iter_mut().find(|(r, _)| r.event == rs.event) {
                    Some(slot) => *slot = (rs, def.clone()),
                    None => layer.push((rs, def.clone())),
                }
            }
            Err(why) => refused.push((def.id.clone(), why)),
        }
    }
    refused
}

/// Remove the operator contest `id` from the layer; `false` when none was installed. A session
/// already running under it keeps its ruleset.
pub fn remove_custom(id: &str) -> bool {
    let mut layer = USER.write().unwrap_or_else(|e| e.into_inner());
    let before = layer.len();
    layer.retain(|(r, _)| r.event != id);
    layer.len() != before
}

/// ⭐ **The rules contest `event_id` is run and scored by at `when_unix`** — the one choice of a
/// set by time, for every contest: the set of the UTC year the contest STARTS in, else the newest
/// older one ([`ruleset_by_id`]).
///
/// The contest at `when_unix` is the latest one that starts within [`RULES_LEAD_SECS`] of it: its
/// setup, the contest itself (over New Year too, whose start is in the old year), and the months
/// after it its log is exported in. A session keeps the `rules_year` it was given here, so a
/// contest begun keeps its set to the end, and a restart inside it gives the same one.
pub fn ruleset_at(event_id: &str, when_unix: u64) -> Option<&'static FdRuleset> {
    let year = civil_year_of_unix(when_unix);
    [year + 1, year]
        .into_iter()
        .find_map(|y| {
            ruleset_by_id(event_id, y).filter(|rs| {
                rs.event_window(y).start_unix <= when_unix.saturating_add(RULES_LEAD_SECS)
            })
        })
        .or_else(|| ruleset_by_id(event_id, year - 1))
}

/// [`ruleset_at`] by this computer's clock.
pub fn ruleset_now(event_id: &str) -> Option<&'static FdRuleset> {
    ruleset_at(event_id, (crate::timing::now_unix_ms() / 1000.0) as u64)
}

/// The active ruleset for an event + year: the newest `rules_year` ≤ `year`,
/// falling back to the newest available.
/// Reads the loaded table — the bundled seed, or a file [`install_from`]
/// activated at startup.
pub fn ruleset(event: FdEvent, year: u16) -> &'static FdRuleset {
    ruleset_by_id(event.code(), year).expect("validation guarantees a ruleset per Field Day event")
}

/// The active ruleset for a rules-file EVENT ID — the fallible lookup, for a contest
/// [`FdEvent`] has no arm for.
///
/// ⭐ **Fallible on purpose, and that is what [`ruleset`]'s floor rests on.** A rules
/// file that drops `arrlfd` or `wfd` would make [`ruleset`] panic, so those two are
/// refused at load ([`parse_spec`]). A file that drops `tnqp` costs the operator the
/// Tennessee QSO Party and nothing else, because every reader of one comes through
/// here and gets a `None` to handle. The floor guards the panic, not the menu.
pub fn ruleset_by_id(event_id: &str, year: u16) -> Option<&'static FdRuleset> {
    let mine = || {
        all_rulesets()
            .iter()
            .copied()
            .filter(|r| r.event == event_id)
    };
    mine()
        .filter(|r| r.rules_year <= year)
        .max_by_key(|r| r.rules_year)
        .or_else(|| mine().max_by_key(|r| r.rules_year))
        .or_else(|| user().into_iter().find(|r| r.event == event_id))
}

/// The active ruleset whose ADIF `CONTEST_ID` is `contest_id` (trimmed, in any case) — the one
/// name a contest journal's record carries for its contest. Chosen by year as
/// [`ruleset_by_id`] chooses; `None` for an id no ruleset in the loaded table declares.
pub fn ruleset_by_contest_id(contest_id: &str, year: u16) -> Option<&'static FdRuleset> {
    let id = contest_id.trim();
    let mine = || {
        all_rulesets()
            .iter()
            .copied()
            .filter(|r| r.contest_id.eq_ignore_ascii_case(id))
    };
    mine()
        .filter(|r| r.rules_year <= year)
        .max_by_key(|r| r.rules_year)
        .or_else(|| mine().max_by_key(|r| r.rules_year))
        .or_else(|| {
            user()
                .into_iter()
                .find(|r| r.contest_id.eq_ignore_ascii_case(id))
        })
}

/// The ARRL/RAC section master list — the section universe the worked-sections
/// board (spec §5) and setup validation read from. Ordered and grouped by ARRL
/// division so the board renders one tidy block per division; the ordering is
/// mirrored (and guard-tested) in ui/src/features/arrlSections.ts. 71 US ARRL
/// sections + 14 RAC (Canada) = 85, carried by the rules data.
///
/// ⚠️ The list is ARRL's CURRENT one (arrl.org/section-abbreviations and the generic
/// Field Day section PDF, both read 2026-09-09). It shipped as 83 from a pre-2017 era
/// until then; [`retired_section`] carries what became of the three codes that went.
pub fn sections() -> &'static [Section] {
    table().sections
}

/// True if `code` is a known ARRL/RAC section (case-insensitive; leading/trailing
/// whitespace trimmed). The section universe is [`sections`] — the same list
/// the worked-sections board and setup validation read.
pub fn valid_section(code: &str) -> bool {
    let up = code.trim().to_ascii_uppercase();
    sections().iter().any(|s| s.code == up)
}

/// A section code ARRL used to publish and does not any more, with what replaced it.
///
/// This exists for ONE reason: an operator's `fd_section` was saved under the old list,
/// and correcting the list must not be the thing that stops them transmitting.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RetiredSection {
    /// The retired code, canonical (uppercase).
    pub code: &'static str,
    /// What the section was called while it existed — the operator recognises this even
    /// when they no longer recognise the code.
    pub name: &'static str,
    /// The current section code(s) that took its place. Exactly one = a RENAME the
    /// sponsor published; more than one = a SPLIT, which nothing here can resolve.
    pub successors: &'static [&'static str],
}

impl RetiredSection {
    /// The single successor when ARRL published a **rename**, `None` for a **split**.
    ///
    /// ⭐ This distinction is the entire migration policy, in one method. A rename is the
    /// sponsor's own alias and can be applied silently, because the operator's section did
    /// not move — only its abbreviation did. A split cannot: it would put a section the
    /// operator never chose into the exchange they transmit for a whole contest, and a
    /// wrong section makes the log unsubmittable. So a split is ASKED, never guessed.
    pub fn rename_target(&self) -> Option<&'static str> {
        match self.successors {
            [only] => Some(only),
            _ => None,
        }
    }
}

/// The three codes the pre-2017 list carried that ARRL's current one does not.
///
/// **Read from the sponsor, not inferred.** The generic Field Day section package
/// (<https://www.arrl.org/files/file/Field-Day/Generic/ARRL-RAC%20Section%20List.pdf>,
/// footer *"Revised 2025"*, read 2026-09-09) prints two of the three transitions inline,
/// which is what makes them safe to apply without asking:
///
/// ```text
/// Golden Horseshoe  GH (formerly GTA)
/// Territories       TER (formerly NT)
/// ```
///
/// `MAR` gets no such line, and that absence is the fact: it is on neither the PDF nor
/// <https://www.arrl.org/section-abbreviations>, while `NB`, `NS` and `PE` are on both as
/// three separate entries. The Maritime section SPLIT, so there is no alias to publish
/// and none is invented here.
const RETIRED_SECTIONS: [RetiredSection; 3] = [
    RetiredSection {
        code: "MAR",
        name: "Maritime",
        successors: &["NB", "NS", "PE"],
    },
    RetiredSection {
        code: "GTA",
        name: "Greater Toronto Area",
        successors: &["GH"],
    },
    RetiredSection {
        code: "NT",
        name: "Northern Territories",
        successors: &["TER"],
    },
];

/// What became of `code`, if ARRL retired it — `None` for a current section, and `None`
/// for junk. Normalised exactly like [`valid_section`], so the two agree on any input.
///
/// ⚠️ A code is either current or retired, never both — a code in both lists would
/// migrate an operator off a section that still exists. `tests/arrl_sections.rs` pins it,
/// along with the rule that every successor named here IS a current section.
pub fn retired_section(code: &str) -> Option<&'static RetiredSection> {
    let up = code.trim().to_ascii_uppercase();
    RETIRED_SECTIONS.iter().find(|r| r.code == up)
}

/// The Field Day SECTION slot's domain: the 85 ARRL/RAC section codes plus the `MX`
/// and `DX` extensions DX stations send — exactly the set the RTTY parser accepted
/// inline as `valid_section(t) || t == "MX" || t == "DX"`. Derived from the same
/// validated [`sections`] table, so the two can never disagree; nothing here
/// duplicates a code list a human would have to keep in step.
///
/// ⚠️ Same ordering rule as [`ruleset`]: calling this LOADS the rules table, so it
/// must never run before the startup [`install_from`] or the bundled seed is locked in
/// for the session (see `tests/fd_rules_too_late.rs`). Its only caller is
/// `contest::field_day()`, reached from `Engine::set_rtty_auto` — an operator action.
///
/// `MX`/`DX` carry their own code as their label: they are not sections and have no
/// section name, and inventing a display name would be inventing data.
pub fn fd_sections_domain() -> &'static crate::contest::Domain {
    static D: OnceLock<crate::contest::Domain> = OnceLock::new();
    D.get_or_init(|| derive_fd_sections(sections()))
}

/// [`fd_sections_domain`]'s body, over an EXPLICIT section slice.
///
/// ⚠️ It exists split out because [`build`] runs INSIDE `TABLE.get_or_init`, so
/// anything there that reached for the accessor — which goes through
/// [`sections`] → `table()` → the same `OnceLock` — would re-enter it and
/// DEADLOCK. (It did: the exchange block's `enum` slots resolve `fd_sections`,
/// and the first version of that resolution hung the whole test binary.) So
/// `build` derives from the slice it is already holding, and only callers
/// OUTSIDE the initialiser use the accessor.
fn derive_fd_sections(secs: &'static [Section]) -> crate::contest::Domain {
    {
        let mut values: Vec<(&'static str, &'static str)> =
            secs.iter().map(|s| (s.code, s.name)).collect();
        values.push(("MX", "MX"));
        values.push(("DX", "DX"));
        crate::contest::Domain {
            id: "fd_sections",
            // Received: <ARRL_SECT>, the CONTACTED station's section, which the Field
            // Day ADIF exporter already writes. Sent: <MY_ARRL_SECT>, the LOGGING
            // station's — checked against adif.org's own field list before it shipped
            // (ADIF 3.1.7, "updated 2026-03-22", read 2026-09-09; see
            // `contest::adif`'s header for the citation and the negative controls),
            // because nothing in this tree corroborated the name and an invented ADIF
            // field ships into other people's logbooks.
            //
            // ⚠️ This domain is the sections PLUS `MX`/`DX`, and neither is a member
            // of ADIF's ARRL Section enumeration (90 entries in 3.1.7; both absent).
            // A DX station's own `MY_ARRL_SECT: DX` is therefore an out-of-enumeration
            // value — exactly as the RECEIVED `<ARRL_SECT:2>DX` this build has shipped
            // since before the contest model existed. Kept symmetric deliberately: one
            // rule for both directions beats a sent side that silently drops what the
            // received side writes.
            adif: crate::contest::AdifTags {
                rcvd: Some("ARRL_SECT"),
                sent: Some("MY_ARRL_SECT"),
            },
            values: Box::leak(values.into_boxed_slice()),
        }
    }
}

/// The 85 ARRL/RAC section codes as a [`contest::Domain`](crate::contest::Domain)
/// — the plain section universe, with none of Field Day's `MX`/`DX`
/// extensions.
///
/// This is where §8(d)'s "exactly 85" assertion now lives as a property of a
/// DOMAIN rather than of the file. Derived from the same validated [`sections`]
/// table as [`fd_sections_domain`], so the two can never disagree and neither
/// can drift from the list the worked-sections board renders.
///
/// ⚠️ The codes deliberately do NOT move into the rules file's own `domains`
/// array. A [`Section`] carries three attributes (`code`, `name`, `division`)
/// and a `Domain` value is a `(code, label)` PAIR — `division` is what the
/// board groups by and what the TypeScript mirror guard pins, and it would have
/// nowhere to live. So `arrl_sections` and `fd_sections` are RESERVED ids the
/// loader derives, and a file that declares either is refused.
///
/// Same ordering rule as [`ruleset`]: this LOADS the rules table.
pub fn arrl_sections_domain() -> &'static crate::contest::Domain {
    static D: OnceLock<crate::contest::Domain> = OnceLock::new();
    D.get_or_init(|| derive_arrl_sections(sections()))
}

/// [`arrl_sections_domain`]'s body over an explicit slice — same re-entrancy
/// reason as [`derive_fd_sections`].
fn derive_arrl_sections(secs: &'static [Section]) -> crate::contest::Domain {
    {
        let values: Vec<(&'static str, &'static str)> =
            secs.iter().map(|s| (s.code, s.name)).collect();
        crate::contest::Domain {
            id: "arrl_sections",
            // Received: <ARRL_SECT>, the CONTACTED station's. Sent:
            // <MY_ARRL_SECT>, the LOGGING station's — verified against ADIF
            // 3.1.7 ("updated 2026-03-22", read 2026-09-09); see
            // [`derive_fd_sections`] and `contest::adif`'s header. The two
            // section domains keep the same tags deliberately: they are the same
            // universe, one of them with Field Day's MX/DX extensions.
            adif: crate::contest::AdifTags {
                rcvd: Some("ARRL_SECT"),
                sent: Some("MY_ARRL_SECT"),
            },
            values: Box::leak(values.into_boxed_slice()),
        }
    }
}

/// Domain ids the loader DERIVES from the top-level `sections` list. A rules
/// file that declares one of these in its own `domains` array is refused: it
/// would be a second copy of a list that already exists, free to drift from it,
/// and unable to carry `division` at all.
const RESERVED_DOMAIN_IDS: [&str; 2] = ["arrl_sections", "fd_sections"];

// ---------------------------------------------------------------------------
// The rules table: parse + validate + leak — and the startup-only install seam
// (the dxcc::init_from pattern).
// ---------------------------------------------------------------------------

/// The loaded rules — `&'static` per-event rulesets (leaked once at load, so
/// every existing field type keeps working) + the shared section universe.
struct RulesTable {
    /// The rules file's `generated` ISO stamp — the freshness key the download
    /// client compares, and what the status surfaces show.
    generated: &'static str,
    rulesets: &'static [&'static FdRuleset],
    sections: &'static [Section],
    /// The two derived domains, kept so an operator's contest ([`custom`]) resolves
    /// `fd_sections` to the very domain the shipped rulesets hold.
    reserved: Reserved,
    /// The text the table was built from: what [`install_live`] compares a newer file with,
    /// contest by contest. `""` for a table built by a test.
    source: &'static str,
}

static TABLE: OnceLock<RulesTable> = OnceLock::new();

fn table() -> &'static RulesTable {
    TABLE.get_or_init(|| {
        let mut t = build(
            parse_spec(SEED)
                .expect("the bundled fd-rules seed must parse — a build-time invariant"),
        );
        t.source = SEED;
        t
    })
}

/// ⭐ **A newer rules file put in use while the app runs** ([`install_live`]), over the table the
/// app started with. `None` until one is.
///
/// Replaced whole by each install, never edited: a reader takes the `&'static` slice and is done
/// with the lock. Every entry is leaked, as the table's are, so a reader that holds a ruleset
/// keeps it whatever is installed after; and a contest a newer file leaves alone keeps the very
/// entry it had, so nothing that holds one sees a copy.
struct LiveLayer {
    generated: &'static str,
    rulesets: &'static [&'static FdRuleset],
    /// The text this layer was built from, for the next [`install_live`] to compare with.
    source: String,
}

static LIVE: RwLock<Option<LiveLayer>> = RwLock::new(None);

/// ⭐ **The rulesets in use, every year of each**: the live layer's when a newer file was installed
/// while the app runs, else the table the app started with. The one source every reader of the
/// rules file's contests comes through — [`rulesets`] (the contest list, names and value lists),
/// [`ruleset_by_id`], [`ruleset_by_contest_id`] — so a file put in use live reaches all of them.
fn all_rulesets() -> &'static [&'static FdRuleset] {
    let live = LIVE.read().unwrap_or_else(|e| e.into_inner());
    match live.as_ref() {
        Some(l) => l.rulesets,
        None => table().rulesets,
    }
}

/// What loading learned about a rules file — the numbers the meta stamp and
/// the status surface carry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RulesStats {
    pub generated: String,
    /// The newest `rules_year` in the file.
    pub rules_year: u16,
    pub sections: usize,
}

/// Why [`install_from`] refused a candidate file. Each cause is distinct so
/// the caller can log what actually happened; `AlreadyInitialized` is the one
/// that names a CODE bug (something read the ruleset before the startup
/// install) rather than a bad file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RulesInitError {
    /// Doesn't parse, or fails structural validation.
    Invalid(String),
    /// Valid, but its `generated` stamp is older than the bundled seed's (an
    /// app upgrade can bundle newer data than an old download) — the seed wins.
    OlderThanSeed { candidate: String, embedded: String },
    /// The table was already loaded — something called [`ruleset`] (or another
    /// accessor) before the startup install ran. The seed is locked in for
    /// this session; the ordering must be fixed in code, not retried.
    AlreadyInitialized,
}

impl std::fmt::Display for RulesInitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RulesInitError::Invalid(why) => write!(f, "not a valid fd-rules file: {why}"),
            RulesInitError::OlderThanSeed { candidate, embedded } => write!(
                f,
                "candidate generated {candidate} is older than the bundled seed's {embedded} — the seed wins"
            ),
            RulesInitError::AlreadyInitialized => write!(
                f,
                "rules table already loaded — something read the ruleset before the startup install"
            ),
        }
    }
}

/// Validate an fd-rules text WITHOUT touching the global table — the scratch
/// parse the download client runs before installing a file to disk (a corrupt
/// download must never replace a good local copy).
pub fn validate(text: &str) -> Result<RulesStats, String> {
    parse_spec(text).map(|s| stats_of(&s))
}

/// [`validate`] for a file about to be PUBLISHED: a `window.dates` form this build does not know is
/// a fault too. An installed Nexus takes it for one of a later build and goes by the plain weekend
/// ([`dates`]); here it is as likely a typing error, and the two look the same.
pub fn validate_to_publish(text: &str) -> Result<RulesStats, String> {
    let spec = parse_spec(text)?;
    for r in &spec.rulesets {
        if let Some(d) = &r.window.dates {
            if dates::DateRule::parse(d)?.is_none() {
                return Err(format!(
                    "ruleset {}/{}: window dates: form {} is not one this build knows",
                    r.event, r.rules_year, d["form"]
                ));
            }
        }
    }
    Ok(stats_of(&spec))
}

/// Install a downloaded fd-rules.json as THE rules table for this process.
/// Startup-only: call before anything reads [`ruleset`]/[`sections`] (the
/// engine's FD scoring runs in its very first snapshot), because the
/// `OnceLock` is set once and every `&'static` borrow hangs off it — there is
/// no live swap, a downloaded file activates at the next launch.
///
/// Seed floor: the bundled seed wins over a candidate that is invalid
/// ([`RulesInitError::Invalid`]) or older ([`RulesInitError::OlderThanSeed`])
/// — on any `Err` the global is untouched and the seed activates lazily as
/// before. `AlreadyInitialized` means something read the table first; the
/// CALLER must log it loudly (it is a code-ordering regression).
pub fn install_from(text: &str) -> Result<RulesStats, RulesInitError> {
    let spec = parse_spec(text).map_err(RulesInitError::Invalid)?;
    let embedded = seed_generated();
    // ISO-8601 UTC stamps compare correctly as plain strings; equal is allowed
    // on purpose (an upgrade can bundle exactly the file already downloaded).
    if spec.generated.as_str() < embedded {
        return Err(RulesInitError::OlderThanSeed {
            candidate: spec.generated.clone(),
            embedded: embedded.to_string(),
        });
    }
    let stats = stats_of(&spec);
    let mut built = build(spec);
    built.source = Box::leak(text.to_string().into_boxed_str());
    if TABLE.set(built).is_err() {
        // The freshly-built (leaked) table is dropped from reach here — a
        // one-shot ~10 KB leak on a path that names a code bug to fix anyway.
        return Err(RulesInitError::AlreadyInitialized);
    }
    Ok(stats)
}

/// What [`install_live`] did with a newer rules file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveInstall {
    /// The file is the rules already in use: nothing changed.
    Unchanged,
    /// In use from now on, with no restart: the contests it added, changed and dropped, by id.
    Installed {
        generated: String,
        added: Vec<String>,
        changed: Vec<String>,
        removed: Vec<String>,
    },
    /// Valid and newer, but it changes the ARRL/RAC section list, which this build reads once
    /// per launch ([`sections`] hands out `&'static` borrows of it): it applies at the next start.
    NextLaunch { generated: String },
}

/// Why [`install_live`] put nothing in use. The rules in use are untouched on every one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveRefusal {
    /// Doesn't parse, or fails the structural validation every rules file passes.
    Invalid(String),
    /// Older than the rules in use: never step back.
    Older { candidate: String, active: String },
    /// It changes or drops these contests, and they are running: the file waits until they
    /// are not, and the running contest keeps the ruleset it started with.
    Running(Vec<String>),
}

impl std::fmt::Display for LiveRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LiveRefusal::Invalid(why) => write!(f, "not a valid fd-rules file: {why}"),
            LiveRefusal::Older { candidate, active } => write!(
                f,
                "candidate generated {candidate} is older than the rules in use ({active})"
            ),
            LiveRefusal::Running(ids) => write!(
                f,
                "it changes a contest that is running ({}); it waits until that contest stops",
                ids.join(", ")
            ),
        }
    }
}

/// A rules file's rulesets as JSON, grouped by event id, and its section list: what
/// [`install_live`] compares, contest by contest. Only ever given text [`parse_spec`] accepted.
fn raw_of(text: &str) -> (BTreeMap<String, Vec<serde_json::Value>>, serde_json::Value) {
    let v: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    let mut by_id: BTreeMap<String, Vec<serde_json::Value>> = BTreeMap::new();
    for r in v["rulesets"].as_array().into_iter().flatten() {
        if let Some(id) = r["event"].as_str() {
            by_id.entry(id.to_string()).or_default().push(r.clone());
        }
    }
    (by_id, v["sections"].clone())
}

/// ⭐ **Put a newer rules file in use while the app runs**, so a contest it adds is offered at
/// once, with no restart.
///
/// Compared with the rules in use contest by contest (each event id's rulesets, as JSON):
/// - **A contest in `running` is never changed or dropped.** If the file would change or drop
///   one, NOTHING is installed ([`LiveRefusal::Running`]) and the caller tries again later; a
///   running contest keeps the very ruleset it started with, and a file is never half in use.
/// - A contest the file leaves alone keeps the very `&'static` entry it had, not an equal copy.
/// - A contest the file adds, changes or drops is so from now on, for every lookup
///   ([`rulesets`], [`ruleset_by_id`], [`ruleset_by_contest_id`], [`ruleset_ids`]).
/// - A file that changes the section list applies at the next start ([`LiveInstall::NextLaunch`]).
///
/// It passes [`parse_spec`] first, as every rules file does, and is never older than the rules in
/// use. FT8/FT4 messages are not in it to change: they are chosen in code, by id
/// ([`crate::fieldday::FtMessages::of_contest`]), and [`build_ruleset`] gives every ruleset from
/// a file `custom: false` and no FT activity.
///
/// Whether this file is genuine is the caller's to settle before it gets here (the app checks
/// its signature); this checks only that it is a rules file this build can run.
pub fn install_live(text: &str, running: &[&str]) -> Result<LiveInstall, LiveRefusal> {
    let spec = parse_spec(text).map_err(LiveRefusal::Invalid)?;
    let mut live = LIVE.write().unwrap_or_else(|e| e.into_inner());
    let (active, current_rulesets, current_source) = match live.as_ref() {
        Some(l) => (l.generated, l.rulesets, l.source.as_str()),
        None => (table().generated, table().rulesets, table().source),
    };
    // ISO-8601 UTC stamps compare correctly as plain strings.
    if spec.generated.as_str() < active {
        return Err(LiveRefusal::Older {
            candidate: spec.generated.clone(),
            active: active.to_string(),
        });
    }
    let (now, now_sections) = raw_of(current_source);
    let (new, new_sections) = raw_of(text);
    let added: Vec<String> = new
        .keys()
        .filter(|id| !now.contains_key(*id))
        .cloned()
        .collect();
    let changed: Vec<String> = new
        .iter()
        .filter(|(id, v)| now.get(*id).is_some_and(|n| n != *v))
        .map(|(id, _)| id.clone())
        .collect();
    let removed: Vec<String> = now
        .keys()
        .filter(|id| !new.contains_key(*id))
        .cloned()
        .collect();
    let held: Vec<String> = changed
        .iter()
        .chain(&removed)
        .filter(|id| running.contains(&id.as_str()))
        .cloned()
        .collect();
    if !held.is_empty() {
        return Err(LiveRefusal::Running(held));
    }
    if new_sections != now_sections {
        return Ok(LiveInstall::NextLaunch {
            generated: spec.generated,
        });
    }
    if added.is_empty() && changed.is_empty() && removed.is_empty() && spec.generated == active {
        return Ok(LiveInstall::Unchanged);
    }
    let generated = spec.generated.clone();
    let built = build(spec);
    let entries: Vec<&'static FdRuleset> = built
        .rulesets
        .iter()
        .map(|r| {
            let same = !added.iter().chain(&changed).any(|id| id == r.event);
            current_rulesets
                .iter()
                .copied()
                .find(|c| same && c.event == r.event && c.rules_year == r.rules_year)
                .unwrap_or(*r)
        })
        .collect();
    *live = Some(LiveLayer {
        generated: built.generated,
        rulesets: Box::leak(entries.into_boxed_slice()),
        source: text.to_string(),
    });
    Ok(LiveInstall::Installed {
        generated,
        added,
        changed,
        removed,
    })
}

/// The BUNDLED seed's `generated` stamp — the floor [`install_from`] compares
/// against, and the status surface's "what would we fall back to". Cached;
/// never touches the global table.
pub fn seed_generated() -> &'static str {
    static G: OnceLock<String> = OnceLock::new();
    G.get_or_init(|| {
        #[derive(serde::Deserialize)]
        struct GeneratedOnly {
            generated: String,
        }
        serde_json::from_str::<GeneratedOnly>(SEED)
            .map(|g| g.generated)
            .unwrap_or_default()
    })
}

/// The event ids a rules file MUST carry — §8(d)'s inversion: a download may ADD
/// contests, but never remove one this build cannot run without.
///
/// ⭐ **The floor is [`FdEvent::ALL`], not "every ruleset the bundled seed carries",
/// and the difference is which failure it prevents.** [`ruleset`] is INFALLIBLE for
/// an `FdEvent`, so a file without `arrlfd` or `wfd` is not a missing menu entry — it
/// is a panic on the Field Day scoring path. Every other contest is reached through
/// [`ruleset_by_id`], which returns `None`, so a file that drops one degrades to "that
/// contest is not offered".
///
/// Batch 1 derived this list from the seed instead, reasoning that a derived floor
/// grows by itself as contests are added. It does — and what it grows is the set of
/// files the app REFUSES ENTIRELY. A published file that dropped one QSO party would
/// cost every install its Field Day rules updates too, which is the outcome the seed
/// floor exists to prevent, arriving through the guard meant to prevent it. It also
/// made every one of the 57 corpus fixtures have to carry a verbatim copy of every
/// county domain in the seed (≈188 000 lines) to stay loadable, for no gain in what
/// any of them pins.
fn required_events() -> &'static [&'static str] {
    static E: OnceLock<Vec<&'static str>> = OnceLock::new();
    E.get_or_init(|| FdEvent::ALL.iter().map(|e| e.code()).collect())
}

/// Is `id` a well-formed rules-file event id — `^[a-z][a-z0-9_]*$`?
///
/// ⚠️ **This replaces a hardcoded `["arrlfd", "wfd"]` membership test**, which as
/// written refused the very contests the programme adds (spec §8d names it). The
/// vocabulary of events is OPEN — a rules push is how a contest arrives — while the
/// vocabulary of everything an event DECLARES stays closed, which is where a typo
/// still has to be caught.
fn is_event_id(id: &str) -> bool {
    is_domain_id(id)
}

/// The ACTIVE rules data's `generated` stamp — whichever file won at startup.
/// NB this loads the table (with the seed) if nothing has yet, exactly like
/// [`ruleset`].
pub fn active_generated() -> &'static str {
    let live = LIVE.read().unwrap_or_else(|e| e.into_inner());
    match live.as_ref() {
        Some(l) => l.generated,
        None => table().generated,
    }
}

/// The oldest and the newest `rules_year` among the rulesets in use, for the status surface: a
/// sponsor may publish next year's rules in October, so one file holds sets of two years. Same
/// load-if-needed caveat as [`active_generated`].
pub fn active_rules_years() -> (u16, u16) {
    let years = || rulesets().into_iter().map(|r| r.rules_year);
    (
        years().min().unwrap_or(CURRENT_RULES_YEAR),
        years().max().unwrap_or(CURRENT_RULES_YEAR),
    )
}

/// The `rules_year` in use for the contest running at `now_unix`, else the next to start (the
/// older year when two start together): what the "check for updates before your next contest"
/// reminder is judged by. The newest year in the file would let one contest's new rules speak for
/// every other.
pub fn next_rules_year(now_unix: u64) -> u16 {
    rulesets()
        .into_iter()
        .filter_map(|r| {
            let start = r.next_or_running(now_unix).start_unix;
            let its = ruleset_by_id(r.event, civil_year_of_unix(start))?;
            Some((start, its.rules_year))
        })
        .min()
        .map_or(CURRENT_RULES_YEAR, |(_, year)| year)
}

// ---- serde specs + structural validation ----------------------------------

#[derive(Debug, serde::Deserialize)]
struct FileSpec {
    schema: u32,
    generated: String,
    rulesets: Vec<RulesetSpec>,
    sections: Vec<SectionSpec>,
}

#[derive(Debug, serde::Deserialize)]
struct SectionSpec {
    code: String,
    name: String,
    division: String,
}

#[derive(Debug, serde::Deserialize)]
struct RulesetSpec {
    event: String,
    rules_year: u16,
    contest_id: String,
    window: WindowSpec,
    scoring: ScoringSpec,
    /// Does the sponsor's Cabrillo QSO template carry the trailing transmitter-id
    /// column? Required, and `false` for every contest that shipped before it — a
    /// `#[serde(default)]` here would let a file that forgot the answer emit a column
    /// OhQP's own sponsor calls *"not permitted"*.
    transmitter_column: bool,
    dupe: DupeSpec,
    domains: Vec<DomainSpec>,
    exchange: ExchangeBlockSpec,
    bonuses: Vec<BonusSpec>,
    /// ⭐ **Stations worth points to whoever works them** — ILQP's two club calls,
    /// `[{"call": "W9AWE", "points": 100}, …]`.
    ///
    /// ⚠️ `#[serde(default)]` for the `score_note_key` reason: absent is `[]`, which is
    /// what every contest written before this key existed means and already does. A
    /// list that IS present is validated in full — an empty, lower-case or affixed
    /// call, a call named twice and a zero-point station are each refused by name,
    /// because each is a bonus that silently never fires.
    #[serde(default)]
    bonus_stations: Vec<BonusStationSpec>,
    banned_modes: Vec<String>,
    tempo_fd: bool,
    assistance: AssistanceSpec,
    enforcement: String,
    /// An i18n key naming what this event's score leaves out; `""` = nothing.
    ///
    /// ⚠️ `#[serde(default)]` here follows `assistance.assistance_note_key`, the file's
    /// own convention for an ADVISORY DISPLAY string: absent means the score carries
    /// no note, which is exactly what both Field Day events mean and is visible on
    /// screen either way. That is not the `exchange`/`scoring` case §8(c) rules on,
    /// where a default would let a file load with a whole behaviour missing.
    #[serde(default)]
    score_note_key: String,
    #[serde(default)]
    objectives: Vec<BonusSpec>,
    /// The objectives this contest scores by — see [`FdRuleset::objective_menu`].
    ///
    /// ⚠️ `#[serde(default)]` for the `score_note_key` reason: absent is `[]`, "no objective
    /// menu", which is what every ruleset written before this key means. A menu that IS
    /// present is validated in full.
    #[serde(default)]
    objective_menu: Vec<ObjectiveSpec>,
    /// ⭐ **The sponsor's own Cabrillo template, where it asks for more than the
    /// structural one** — CQ WW RTTY's fixed exchange columns, its optional headers and
    /// its LOCATION spellings.
    ///
    /// ⚠️ **`#[serde(default)]`, and absent is a decision, not a hole.** An absent block
    /// is the structural QSO line and the header block every contest shipped before this
    /// key already writes — the `score_note_key` case (absent means what the existing
    /// contests mean), not the `exchange`/`scoring` case §8(c) rules on, where a default
    /// would load a file with a whole behaviour missing. A block that IS present is
    /// validated in full, and one that forgot a slot is refused by name.
    #[serde(default)]
    cabrillo: CabrilloSpec,
    /// Advisory band labels (`["80m", "40m"]`); `[]` = the ruleset names no band list.
    /// `#[serde(default)]` for the same reason as `score_note_key`: absent is what every
    /// contest before it means, and nothing scores off it.
    #[serde(default)]
    bands: Vec<String>,
    /// Typed spelling → the listed location code it means (`{"PE": "PEI"}`); `{}` = none.
    /// `#[serde(default)]` for the `score_note_key` reason: absent is what every contest
    /// before it means. A map that is present is validated: it may only point at a code a
    /// role lists, and may not re-point one.
    #[serde(default)]
    location_aliases: std::collections::BTreeMap<String, String>,
    /// The display facts ([`ContestMeta`]). `#[serde(default)]` for the `score_note_key` reason:
    /// absent is what every file written before this key means, a contest the screen names by
    /// its id. A block that IS present is validated in full ([`validate_meta`]).
    #[serde(default)]
    meta: MetaSpec,
}

/// A ruleset's `meta` block in the rules file — every key optional.
#[derive(Debug, Default, serde::Deserialize)]
struct MetaSpec {
    #[serde(default)]
    name: String,
    #[serde(default)]
    short: String,
    #[serde(default)]
    badge: String,
    #[serde(default)]
    sponsor: String,
    #[serde(default)]
    group: String,
    #[serde(default)]
    modes: Vec<String>,
    #[serde(default)]
    rules_url: String,
    #[serde(default)]
    submit: String,
    #[serde(default)]
    min_off_minutes: u32,
    #[serde(default)]
    since_build: String,
    /// Domain id → its board's blocks, in order.
    #[serde(default)]
    domain_groups: std::collections::BTreeMap<String, Vec<DomainGroupSpec>>,
}

#[derive(Debug, serde::Deserialize)]
struct DomainGroupSpec {
    label: String,
    #[serde(default)]
    codes: Vec<String>,
}

/// The longest name, short name or badge a `meta` block may carry.
const META_TEXT_MAX: usize = 80;
/// The longest off time a `meta` block may name, in minutes (a whole 10-hour break would be a
/// typo for a contest that lasts a weekend).
const META_OFF_MAX_MINUTES: u32 = 600;

/// ⭐ **The checks a `meta` block must pass**, each refused by name: one-line text of a sane
/// length, tokens for sponsor, group and modes, `https://` pages (and an address or a page for the
/// log), an off time under ten hours, a readable `since_build`, and board groups that name only the
/// ruleset's own domains and their codes, each code once, at most one catch-all group.
fn validate_meta(tag: &str, r: &RulesetSpec) -> Result<(), String> {
    let m = &r.meta;
    let one_line = |what: &str, v: &str| -> Result<(), String> {
        if v.chars().count() > META_TEXT_MAX || v.chars().any(char::is_control) || v.trim() != v {
            return Err(format!(
                "{tag}: meta.{what} {v:?} is not one trimmed line of at most {META_TEXT_MAX} characters"
            ));
        }
        Ok(())
    };
    one_line("name", &m.name)?;
    one_line("short", &m.short)?;
    one_line("badge", &m.badge)?;
    let token = |what: &str, v: &str| -> Result<(), String> {
        if !v.is_empty()
            && (v.len() > 24
                || !v
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
        {
            return Err(format!("{tag}: meta.{what} {v:?} is not a token"));
        }
        Ok(())
    };
    token("sponsor", &m.sponsor)?;
    token("group", &m.group)?;
    for mode in &m.modes {
        if mode.is_empty()
            || mode.len() > 8
            || !mode
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        {
            return Err(format!(
                "{tag}: meta.modes {mode:?} is not an upper-case mode token"
            ));
        }
    }
    let page =
        |v: &str| v.starts_with("https://") && v.len() > 8 && !v.contains(char::is_whitespace);
    if !m.rules_url.is_empty() && !page(&m.rules_url) {
        return Err(format!(
            "{tag}: meta.rules_url {:?} is not an https:// page",
            m.rules_url
        ));
    }
    let address = |v: &str| {
        v.split_once('@').is_some_and(|(a, d)| {
            !a.is_empty() && d.contains('.') && !v.contains(char::is_whitespace)
        })
    };
    if !m.submit.is_empty() && !page(&m.submit) && !address(&m.submit) {
        return Err(format!(
            "{tag}: meta.submit {:?} is neither an https:// page nor an address",
            m.submit
        ));
    }
    if m.min_off_minutes > META_OFF_MAX_MINUTES {
        return Err(format!(
            "{tag}: meta.min_off_minutes {} is over {META_OFF_MAX_MINUTES}",
            m.min_off_minutes
        ));
    }
    if !m.since_build.is_empty() && version_triple(&m.since_build).is_none() {
        return Err(format!(
            "{tag}: meta.since_build {:?} is not a version",
            m.since_build
        ));
    }
    for (domain, groups) in &m.domain_groups {
        let Some(d) = r.domains.iter().find(|d| d.id == *domain) else {
            return Err(format!(
                "{tag}: meta.domain_groups names {domain:?}, which this ruleset does not declare"
            ));
        };
        let mut seen: Vec<&str> = Vec::new();
        let mut catch_all = 0;
        for g in groups {
            one_line("domain_groups label", &g.label)?;
            catch_all += usize::from(g.codes.is_empty());
            for code in &g.codes {
                if !d.values.iter().any(|v| v.code == *code) {
                    return Err(format!(
                        "{tag}: meta.domain_groups {domain}: {code:?} is not a value of the domain"
                    ));
                }
                if seen.contains(&code.as_str()) {
                    return Err(format!(
                        "{tag}: meta.domain_groups {domain}: {code:?} is in two groups"
                    ));
                }
                seen.push(code);
            }
        }
        if groups.is_empty() || catch_all > 1 {
            return Err(format!(
                "{tag}: meta.domain_groups {domain} needs groups, at most one without codes"
            ));
        }
        if catch_all == 0 && seen.len() != d.values.len() {
            return Err(format!(
                "{tag}: meta.domain_groups {domain} leaves values out of every group"
            ));
        }
    }
    Ok(())
}

/// A ruleset's Cabrillo template in the rules file. Every part defaults to "what the
/// structural writer already does".
#[derive(Debug, Default, serde::Deserialize)]
struct CabrilloSpec {
    /// The fixed exchange columns, in order; `[]` = the structural QSO line.
    #[serde(default)]
    columns: Vec<CabrilloColumnSpec>,
    /// The optional headers to write (each only when it holds a value).
    #[serde(default)]
    headers: Vec<String>,
    /// The optional ENTRY headers to write, from [`CABRILLO_ENTRY_HEADERS`] — kept apart
    /// from `headers` so a build that predates them still loads this file (see
    /// [`FdRuleset::cabrillo_entry_headers`]).
    #[serde(default)]
    entry_headers: Vec<String>,
    /// The sponsor's entry classes, the values `ENTRY-CLASS` may take, in its order.
    #[serde(default)]
    entry_classes: Vec<String>,
    /// The sponsor's `X-` headers, header name → the SENT slot that fills it.
    #[serde(default)]
    x_headers: std::collections::BTreeMap<String, String>,
    /// The `CATEGORY-POWER` values the sponsor takes, from HIGH, LOW and QRP.
    #[serde(default)]
    power_categories: Vec<String>,
    /// Sent QTH → `LOCATION` spelling, where the two lists differ.
    #[serde(default)]
    location: std::collections::BTreeMap<String, String>,
    /// The slot whose sent value IS the `LOCATION` (NYQP's `QTH`); `""` = the entrant's
    /// state, which is what every contest before this key writes.
    #[serde(default)]
    location_slot: String,
    /// The station setting a W/VE entry's `LOCATION` is (the Roundup's `fd_section`); `""` = the
    /// entrant's state. A key of its own, so a build that predates it still loads this file and
    /// writes the state, as it did.
    #[serde(default)]
    location_setting: String,
    /// The `CATEGORY-TRANSMITTER` values the sponsor takes, in its order; `[]` = none is
    /// written. This and the three keys under it are keys of their own, never names in
    /// `headers` or `entry_headers`, so a build that predates them still loads this file (see
    /// [`FdRuleset::cabrillo_transmitter_categories`]).
    #[serde(default)]
    transmitter_categories: Vec<String>,
    /// The `CATEGORY-OVERLAY` values the sponsor scores, in its order; `[]` = none.
    #[serde(default)]
    overlay_categories: Vec<String>,
    /// The `ADDRESS` headers the sponsor's template names, from
    /// [`CABRILLO_ADDRESS_HEADERS`](crate::contest::CABRILLO_ADDRESS_HEADERS); `[]` = no address.
    #[serde(default)]
    address: Vec<String>,
    /// The sponsor's template carries `SOAPBOX` lines.
    #[serde(default)]
    soapbox: bool,
    /// The `CATEGORY-BAND` values an entry may declare, from [`CABRILLO_BAND_CATEGORIES`], in the
    /// sponsor's order; `[]` = none is declared. This and the two keys under it are keys of their
    /// own, so a build that predates them still loads this file.
    #[serde(default)]
    band_categories: Vec<String>,
    /// The contest's own `CATEGORY-MODE`, from [`CABRILLO_MODE_CATEGORIES`]; `""` = none.
    #[serde(default)]
    mode_category: String,
    /// The `CATEGORY-MODE` values an entry may take, from [`CABRILLO_MODE_CATEGORIES`]; `[]` = the
    /// log's every mode. This and the key under it are keys of their own, so a build that
    /// predates them still loads this file.
    #[serde(default)]
    mode_categories: Vec<String>,
    /// A multi-operator entry's `CATEGORY-MODE`, from [`CABRILLO_MODE_CATEGORIES`]; `""` = the
    /// log's.
    #[serde(default)]
    multi_op_mode_category: String,
    /// The header lines the sponsor requires, from [`CABRILLO_REQUIRABLE`]; each one this ruleset
    /// writes.
    #[serde(default)]
    required: Vec<String>,
    /// The entrant's own lines the sponsor requires, from [`CABRILLO_ENTRY_REQUIRABLE`]; each one
    /// this ruleset writes. A key of its own, never names in `required`, so a build that predates
    /// them still loads this file (see [`CABRILLO_ENTRY_REQUIRABLE`]).
    #[serde(default)]
    entry_required: Vec<String>,
}

/// One column of [`CabrilloSpec`].
#[derive(Debug, serde::Deserialize)]
struct CabrilloColumnSpec {
    /// The exchange slot it writes.
    key: String,
    /// Zero-pad an all-digit value to this width; `0` = as copied.
    width: u8,
    /// Written for an empty value; `""` = nothing.
    blank: String,
}

/// The optional Cabrillo headers a ruleset may ask for — the ones this build has a
/// source for (see `contest::cabrillo`'s module header). Anything else in a rules file
/// is refused rather than silently not written.
const CABRILLO_OPTIONAL_HEADERS: &[&str] = &[
    "CATEGORY-ASSISTED",
    "CATEGORY-BAND",
    "CATEGORY-MODE",
    "CATEGORY-POWER",
    "CLAIMED-SCORE",
    "EMAIL",
    // ⭐ A SPONSOR'S OWN header, not a Cabrillo 3.0 one: the Illinois QSO Party's sample
    // log heads an Illinois entry `IL-COUNTY: ADAMS`, the county's NAME beside QSO lines
    // carrying its code. It is here rather than behind a generic "extra headers" key
    // because this build can SOURCE it — a header nothing can fill is a header that
    // ships blank.
    "IL-COUNTY",
    "NAME",
];

/// The optional headers that state the ENTRY and arrived after 1.17.0: the sponsor's entry
/// class, the club, the operators and the QRP certification. A ruleset names them in
/// `cabrillo.entry_headers`, NEVER in `cabrillo.headers`: a build that predates a header
/// refuses a `headers` value it cannot write, and refuses the whole rules file with it, so
/// every installed Nexus would stop receiving rules updates. An unknown KEY is ignored (the
/// additive rule in the module header), which is why these travel under one.
const CABRILLO_ENTRY_HEADERS: &[&str] = &["CLUB", "ENTRY-CLASS", "OPERATORS", "QRP-COMPETITION"];

/// Cabrillo 3.0's `CATEGORY-TRANSMITTER` values (WWROF, *"The category-transmitter is required
/// for multi-operator entries and must be one of the following. ONE TWO LIMITED UNLIMITED
/// SWL"*), the only ones `cabrillo.transmitter_categories` may name.
const CABRILLO_TRANSMITTER_CATEGORIES: &[&str] = &["ONE", "TWO", "LIMITED", "UNLIMITED", "SWL"];

/// Cabrillo 3.0's `CATEGORY-BAND` values (WWROF, *"The category-band must be one of the following.
/// If you are entering an all band category, use ALL, otherwise select one of the individual bands
/// shown"*, with `VHF-3-BAND` and `VHF-FM-ONLY` *"(ARRL VHF Contests only)"*), the only ones
/// `cabrillo.band_categories` may name.
const CABRILLO_BAND_CATEGORIES: &[&str] = &[
    "ALL",
    "160M",
    "80M",
    "40M",
    "20M",
    "15M",
    "10M",
    "6M",
    "4M",
    "2M",
    "222",
    "432",
    "902",
    "1.2G",
    "2.3G",
    "3.4G",
    "5.7G",
    "10G",
    "24G",
    "47G",
    "75G",
    "122G",
    "134G",
    "241G",
    "Light",
    "VHF-3-BAND",
    "VHF-FM-ONLY",
];

/// Cabrillo 3.0's `CATEGORY-MODE` values (WWROF, *"The category-mode must be one of the following.
/// CW DIGI FM RTTY SSB MIXED"*), the only ones `cabrillo.mode_category` may be.
const CABRILLO_MODE_CATEGORIES: &[&str] = &["CW", "DIGI", "FM", "RTTY", "SSB", "MIXED"];

/// ⭐ **The header lines a ruleset's `cabrillo.required` may name**: the CATEGORY lines a sponsor
/// places an entry by, and the two a multi-operator entry adds. Each is one this build writes from
/// the entry's own declarations, so the Contest screen can say which setting fills it; a line
/// outside this list is refused rather than named in a sentence nothing could act on.
pub const CABRILLO_REQUIRABLE: &[&str] = &[
    "CATEGORY-ASSISTED",
    "CATEGORY-BAND",
    "CATEGORY-MODE",
    "CATEGORY-POWER",
    "CATEGORY-TRANSMITTER",
    "OPERATORS",
];

/// ⭐ **The entrant's own lines a ruleset's `cabrillo.entry_required` may name**: the sponsor's
/// entry class and the entrant's email, each written from the entry's own Settings, which is where
/// the Contest screen points. The Illinois QSO Party's 2026 rules: *"make sure entry class,
/// personal information, call sign, station location, and club affiliation are correctly shown.
/// The header information is automatically pulled and used by the processing software."*
///
/// ⚠️ **A list and a key of their own, never names in `cabrillo.required`, because the rules file
/// reaches installed builds.** 1.18.0 refuses the whole file over a `required` line outside its own
/// [`CABRILLO_REQUIRABLE`] (measured with its loader: *`ruleset ilqp/2026: cabrillo required line
/// "ENTRY-CLASS" is not one this build can name as missing`*), so every install still on it would
/// stop receiving rules updates, while every build ignores a key it does not know.
const CABRILLO_ENTRY_REQUIRABLE: &[&str] = &["EMAIL", "ENTRY-CLASS"];

/// One ADIF tag pair in the rules FILE, one tag per direction.
///
/// Both halves are required `String`s and `""` is the explicit "no standard
/// ADIF column this direction; the value rides the private carrier (§3.5)"
/// marker. NOT `Option<String>`: serde fills a missing `Option` with `None`
/// with no attribute at all, so an optional tag would let a file that simply
/// forgot the sent side load as though its author had decided there was no
/// sent-side column. Absent must be a refusal; empty must be a decision.
#[derive(Debug, serde::Deserialize)]
struct AdifTagsSpec {
    /// What THEY sent me. `""` = no standard column that way round.
    rcvd: String,
    /// What I sent them. `""` = no standard column that way round.
    sent: String,
}

/// One legal value of a file-declared domain: the code that goes on the air and
/// the name a human reads.
#[derive(Debug, serde::Deserialize)]
struct DomainValueSpec {
    code: String,
    label: String,
}

/// A named set of legal values a rules file declares for itself — a QSO party's
/// county list, a state list, a precedence set.
#[derive(Debug, serde::Deserialize)]
struct DomainSpec {
    /// Stable id, `^[a-z][a-z0-9_]*$`, unique within the ruleset and never one
    /// of [`RESERVED_DOMAIN_IDS`].
    id: String,
    adif: AdifTagsSpec,
    values: Vec<DomainValueSpec>,
}

/// What kind of value an exchange slot holds, in the rules file.
///
/// Internally tagged on `type`, so a slot reads
/// `{ "type": "pattern", "re": "^[0-9]{1,2}[ABCDEF]$" }`. The arms are exactly
/// [`contest::FieldKind`](crate::contest::FieldKind)'s nine — a tenth would
/// mean a contest the model does not cover, not a special case to bolt on.
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum KindSpec {
    Rst { digits: u8 },
    Serial { scope: String },
    Enum { domain: String },
    Pattern { re: String },
    Number { min: u32, max: u32 },
    Grid { chars: u8 },
    Text { max_len: u8 },
    Call,
    OneOf { of: Vec<KindSpec> },
}

/// One exchange slot in the rules file.
#[derive(Debug, serde::Deserialize)]
struct FieldBlockSpec {
    /// SLOT ID, not an export tag: uppercase, unique, named by the roles.
    key: String,
    /// The on-air label that introduces the field. `""` = positional.
    label: String,
    required: bool,
    adif: AdifTagsSpec,
    /// ⭐ **Where the value this slot SENDS comes from** (spec §2.5, §3.4) — one of
    /// [`SENT_SOURCE_CONSTANT`], [`SENT_SOURCE_SERIAL`], `"setting:<name>"` naming a
    /// field of [`SENT_SLOT_SETTINGS`], or `"derived:<what>"`. `""` is legal only for
    /// a slot NO role sends.
    ///
    /// **Why this exists, and it is not paperwork.** Round 3's Sweepstakes blocker was
    /// not that a setting was hard to add; it was that NOTHING CHECKED. Batch 8 added
    /// `contest_qth_*` for the QSO parties' counties and batch 9 shipped Sweepstakes,
    /// whose role sends a check and a section — neither of which had a source anywhere
    /// in the build. The failure surfaces as an operator at 1400 on contest Saturday
    /// who cannot fill their own exchange. With this field the rules file will not
    /// load, which is a red gate at development time.
    ///
    /// ⚠️ **`setting:` is checked against a CLOSED list, which is what gives the rule
    /// teeth.** A free-text source would only assert that somebody typed something.
    /// [`SENT_SLOT_SETTINGS`] names the settings this build can actually supply, and
    /// `tempo-app` holds the test that every name in it is a real serde field of
    /// `Settings` — so the chain runs file → loader → struct with no unchecked link.
    ///
    /// ⚠️ **Required, not `#[serde(default)]`** — the same rule [`AdifTagsSpec`] is
    /// written to. Absent must be a refusal; `""` must be a decision ("no role sends
    /// this slot"). A defaulted source would let a file that simply forgot one load as
    /// though its author had decided the slot needs none.
    source: String,
    kind: KindSpec,
}

/// A sent slot whose value is a constant the composer supplies (an RST: `599` on
/// CW/digital, `59` on phone).
const SENT_SOURCE_CONSTANT: &str = "constant";
/// A sent slot filled from the session's serial counter.
const SENT_SOURCE_SERIAL: &str = "serial";
/// ⭐ **A sent slot whose value the operator TYPES for this contest** — an age, a name, a free
/// text field. Only an operator's own contest ([`custom`]) may use it: the value lives in the
/// operator's Settings per contest, and a rules file naming it would ask every install for a
/// value no setup screen of a shipped contest asks for. So a rules file is refused it by name
/// (its schema-2 vocabulary is unchanged).
pub const SENT_SOURCE_ENTERED: &str = "entered";

/// ⭐ **The settings a rules file may name as the source of a sent slot** (spec §3.4).
///
/// The frozen `fd_*` names and the `contest_*` block that landed beside them — never
/// replacing them (§8c: renaming a persisted serde field is a silent-reset hazard).
/// A ruleset naming anything else is refused with the name, because a source this
/// build cannot read is the same failure as no source at all, arriving later.
///
/// ⚠️ These are the RUST field names (`snake_case`), which is what
/// `tempo_app::settings::Settings` serialises under; the TypeScript mirror is
/// camelCase and is a separate site (`ui/src/types.ts`).
pub const SENT_SLOT_SETTINGS: &[&str] = &[
    // Frozen, shipped, and read for Sweepstakes' section too — §8(c) freezes the
    // NAME, not the meaning.
    "fd_class",
    "fd_section",
    // New in batch 8, beside them.
    "contest_qth_county",
    "contest_qth_state",
    "contest_check",
    "contest_cq_zone",
    "contest_itu_zone",
    "contest_power",
    // New in batch 9. ⚠️ §11.9 said Sweepstakes needed NO new settings; that held for
    // the STATION data (`contest_check` and the `fd_section` ruling landed in batch 8)
    // and not for the entry category. §6.1's header table sources `PREC` from "the
    // `CATEGORY-*` picker", and batch 8 shipped exactly one of the four
    // (`contest_category_operator`); the other three are what separate Q from A from B
    // from U from S, and without them a Sweepstakes entrant transmits a category
    // nobody declared on every contact of a 24-hour contest.
    "contest_category_operator",
    "contest_category_power",
    "contest_category_assisted",
    "contest_category_station",
    // Identity, long shipped: ARRL VHF sends the operator's own grid, and Sweepstakes
    // sends the operator's own CALL — SS-Rules v2.1 §4.3, *"the call sign must be
    // included during the exchange"*, the one contest in the researched set where the
    // callsign is an exchange slot rather than only the QSO line's own column.
    "mycall",
    "mygrid",
];

/// ⭐ **The derivations a rules file may name, each with the settings it is built
/// from** — the second half of §2.5's chain, and the half that keeps a derivation from
/// being a place to hide a missing setting.
///
/// A slot whose value is assembled rather than read straight out of one field names a
/// derivation: a QSO party's `QTH` is the session's `MyLocation`, which is county *or*
/// state depending on the role, so no single `setting:` token describes it. Naming the
/// derivation's own inputs here means `derived:` is not an escape hatch — every input
/// still has to be a settings field this build carries.
const SENT_SLOT_DERIVATIONS: &[(&str, &[&str])] = &[
    // §3.4: "QTH (county / state / DX) → contest_qth_county, contest_qth_state —
    // this is `my_location` (§3)". One slot, two settings, chosen by role.
    ("my_location", &["contest_qth_county", "contest_qth_state"]),
    // The same two settings for a contest whose DX entrants send their COUNTRY rather
    // than the literal `DX` (ILQP: *"others give RS/T and state, province or
    // country"*). Same inputs, one different role arm — see `session::sent_value`.
    (
        "my_location_or_typed",
        &["contest_qth_county", "contest_qth_state"],
    ),
    // §6.3's `PREC`: Sweepstakes' precedence letter is the entry's declared category
    // restated (SS-Rules v2.1 §4.2), so it is derived from the four `CATEGORY-*` axes
    // and never typed into the exchange. All four inputs are settings this build
    // carries, which is what keeps `derived:` from being a place to hide a missing one.
    (
        "precedence",
        &[
            "contest_category_operator",
            "contest_category_power",
            "contest_category_assisted",
            "contest_category_station",
        ],
    ),
];

/// Is `s` a source this build can honour for a slot some role sends?
fn is_sent_source(s: &str, custom: bool) -> bool {
    match s {
        SENT_SOURCE_CONSTANT | SENT_SOURCE_SERIAL => true,
        SENT_SOURCE_ENTERED => custom,
        _ => match s.split_once(':') {
            Some(("setting", name)) => SENT_SLOT_SETTINGS.contains(&name),
            // A derivation is named, never blank — and every one of ITS inputs is a
            // settings field this build carries, or the derivation is the same "no
            // source" hole wearing a different word.
            Some(("derived", what)) => SENT_SLOT_DERIVATIONS
                .iter()
                .find(|(id, _)| *id == what)
                .is_some_and(|(_, inputs)| inputs.iter().all(|i| SENT_SLOT_SETTINGS.contains(i))),
            _ => false,
        },
    }
}

/// How a role is matched against the operator.
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum SelectorSpec {
    MyLocationIn { locations: Vec<String> },
    MyCategoryIs { category: String },
    Always,
}

/// One side of an asymmetric contest, in the rules file.
#[derive(Debug, serde::Deserialize)]
struct RoleBlockSpec {
    /// `""` for the single role of a symmetric contest.
    id: String,
    selector: SelectorSpec,
    sends: Vec<String>,
    receives: Vec<String>,
    constant_sent: Vec<String>,
}

/// A whole exchange, in the rules file.
#[derive(Debug, serde::Deserialize)]
struct ExchangeBlockSpec {
    name: String,
    fields: Vec<FieldBlockSpec>,
    roles: Vec<RoleBlockSpec>,
}

/// The dupe key for one ruleset, as data.
///
/// Replaces the `DUPE_CALL_BAND_MODE` const every ruleset used to share. The
/// SHAPE is unchanged and so is the enforcement — the check itself still lives
/// in [`FieldDayLog`](crate::fieldday::FieldDayLog); this is what an event
/// DECLARES its key to be.
///
/// §11.3 generalises this to `by_fields` / `by_sent_fields` naming exchange
/// slots, and the validator cross-checks that go with it; that is batch 3.
#[derive(Debug, serde::Deserialize)]
struct DupeSpec {
    /// A station counts once per callsign. Required to be `true` — see
    /// `parse_spec`.
    by_call: bool,
    /// …and separately per band.
    by_band: bool,
    /// …and separately per mode class (PH / CW / DIG).
    by_mode_class: bool,
    /// RECEIVED slot ids — working someone else's mobile: same call, same band,
    /// same mode, a DIFFERENT county is a new contact.
    ///
    /// ⚠️ **Required, not serde-defaulted.** A defaulted list means a rules file
    /// that forgot a sponsor's mobile rule loads and silently refuses legal
    /// contacts; the version number is where a loud failure belongs.
    by_fields: Vec<String>,
    /// SENT slot ids — BEING the mobile. Needed for the same sponsor's rule as
    /// `by_fields`: when I move and work the same station again THEIR exchange is
    /// unchanged, so a key built from the received side alone refuses my own
    /// legal contact.
    by_sent_fields: Vec<String>,
    /// ⭐ **Mode classes that count as ONE mode** — ILQP's *"once per band and mode
    /// (phone and CW/digital)"*, written `[["CW", "DIG"]]`.
    ///
    /// ⚠️ `#[serde(default)]`, and absent is a decision rather than a hole: `[]` is
    /// three separate classes, which is what every contest written before this key
    /// existed means and what it already does. That is the `score_note_key` case, not
    /// the `exchange`/`scoring` case §8(c) rules on. A list that IS present is
    /// validated in full — an unknown class, a class in two groups, a group of one and
    /// a grouping on a rule that does not key on the mode are each refused by name,
    /// because each of them is a dupe rule that silently does something else.
    #[serde(default)]
    mode_class_groups: Vec<Vec<String>>,
    /// ⭐ **Does this sponsor want the duplicate in the log?** `true` for the contests
    /// that CROSS-CHECK — the dupe is logged, marked and scored zero, because removing
    /// it turns the other operator's contact into a Not-In-Log penalty. See
    /// [`DupeRule::log_dupes`](crate::contest::DupeRule::log_dupes) for the sponsors'
    /// own sentences and for why both Field Day events are `false`.
    ///
    /// ⚠️ `#[serde(default)]`, on the `mode_class_groups` precedent directly above and
    /// for the same reason: absent is a DECISION, not a hole. `false` is what every
    /// contest written before this key existed means, and it is exactly what this build
    /// already did for all of them — the default cannot express a choice its author did
    /// not make, which is what §8(c) is protecting against. The direction matters too:
    /// a rules file that omits the key can only ever REFUSE a dupe, never inflate a
    /// score by admitting one.
    ///
    /// ⚠️ **Read by builds before the operator's ruling of 2026-10-11 only.** This build
    /// logs every contest's dupes whatever the file says (see `build`) and never reads it;
    /// it stays declared here because the file still carries it for those builds.
    #[serde(default)]
    #[allow(dead_code)]
    log_dupes: bool,
    /// ⭐ **A BIRD IS ITS OWN BAND** — ARRL Field Day 7.3.8: *"Satellite QSOs also count
    /// for regular QSO credit. Show them listed separately on the summary sheet as a
    /// separate 'band.'"* See
    /// [`DupeRule::satellite_is_a_band`](crate::contest::DupeRule::satellite_is_a_band).
    ///
    /// ⚠️ `#[serde(default)]`, on the `log_dupes` precedent directly above and for the
    /// same reason: absent is a DECISION. `false` is what every ruleset written before
    /// this key existed means, and it is exactly what this build already did for all of
    /// them. The direction is the safe one too — omitting the key can only merge a
    /// satellite contact into its band's bucket, never split a terrestrial one out.
    #[serde(default)]
    satellite_is_a_band: bool,
    /// ⭐ **ONE QSO PER SINGLE-CHANNEL FM SATELLITE** — ARRL Field Day: *"Stations are
    /// limited to one (1) completed QSO on any single channel FM satellite."* See
    /// [`DupeRule::fm_satellite_once`](crate::contest::DupeRule::fm_satellite_once).
    ///
    /// ⚠️ `#[serde(default)]` on the same precedent — and here the direction matters
    /// most of all: a ruleset that omits the key admits one extra contact the sponsor
    /// would not have counted, where one that set it wrongly would REFUSE a legal QSO
    /// through a linear transponder. `false` is the side to be wrong on.
    #[serde(default)]
    fm_satellite_once: bool,
}

/// The mode classes a dupe rule may group — the vocabulary
/// [`LoggedQso::mode`](crate::fieldday::LoggedQso::mode) holds, and the same three
/// `scoring.points_by_mode_class` prices. A file naming anything else is refused: a
/// `"DIGI"` that grouped nothing would be a dupe rule that quietly counts three modes
/// where the sponsor counts two.
const MODE_CLASSES: [&str; 3] = ["PH", "CW", "DIG"];

/// The whole scoring model for one ruleset, as one block.
///
/// `model` used to sit beside two flat siblings (`points_by_mode_class` and
/// `power_tiers`) that were just as much part of "how this event scores".
/// JSON cannot hold both `"scoring": "powered_multiplier"` and
/// `"scoring": { … }`, and a block containing only the model string beside two
/// flat siblings is a rename dressed as a block — so the block takes all three.
///
/// ⚠️ No `#[serde(default)]` and no `Option` anywhere in here, and that is not
/// stylistic: serde silently fills a missing `Option` field with `None` even
/// with no attribute at all, so an optional block would let a rules file that
/// forgot how an event scores load and score as though its author had decided
/// something (spec §8c). Absent must be loud, and the schema number is what
/// makes it loud.
#[derive(Debug, serde::Deserialize)]
struct ScoringSpec {
    /// Which POST-multiplier profile this event runs: `"powered_multiplier"`
    /// (ARRL FD — a legal power tier) or `"objectives"` (WFD — objectives
    /// applied at submission, so nothing multiplies on the air). Both carry the
    /// claimed bonus menu.
    ///
    /// ⚠️ The Rust model behind this is three independent axes
    /// ([`contest::Scoring`](crate::contest::Scoring)), and this string names a
    /// pair of them; a contest whose points are not per-mode-class cannot be
    /// written in this file yet. That is deliberate: widening it is a change to
    /// the PUBLISHED artifact, and there is one file and one URL, so a shape
    /// change strands every shipped build's rules updates on its bundled seed
    /// (spec §8d). It widens in the batch that ships the first contest needing
    /// it, not one written speculatively ahead of one.
    model: String,
    /// Per-mode-class QSO points. `PH`, `CW` and `DIG` are all required.
    points_by_mode_class: BTreeMap<String, u32>,
    /// Legal power multipliers, strictly ascending.
    power_tiers: Vec<u32>,
    /// The multiplier universes this event counts. **`[]` is the explicit "this
    /// event has no multiplier"** — both Field Day events write it — and the key
    /// is REQUIRED so that a rules file which simply forgot CQ WW's zones cannot
    /// load and score a log at a fraction of its real total (spec §8c: absent
    /// must be loud).
    multipliers: Vec<MultiplierSpec>,
    /// ⭐ **The QSO-point table for a contest priced by the RELATION between my station
    /// and the station worked** — CQ WW and CQ WPX.
    ///
    /// **`[]` is the explicit "this event prices by mode class"**, the same statement
    /// `multipliers: []` makes about multipliers, and the key is REQUIRED for the same
    /// reason: a file that simply forgot CQ WW's table must not load and score every
    /// contact off a `points_by_mode_class` that means nothing for it.
    ///
    /// ⚠️ **Exactly one of the two is populated.** A non-empty table here requires
    /// `points_by_mode_class` to be EMPTY, and vice versa — two live point tables would
    /// leave a reader to guess which one scored the log, and there is no honest
    /// per-mode-class number to write for a contest that has none.
    ///
    /// ⚠️ This is an ADDITION to schema 2, not a reshape: an already-shipped build
    /// ignores an unknown key, so it keeps receiving rules updates. What it cannot do is
    /// SCORE a relation-priced contest, and the first build that can is the one that
    /// introduced the key.
    relation_points: Vec<RelationPointsSpec>,
    /// ⭐ **The QSO-point table for a contest priced by the BAND alone** — ARRL January /
    /// June / September VHF, whose §5.1 and §5.2 are four band groups each.
    ///
    /// **`[]` is the explicit "this event prices some other way"**, the statement
    /// `multipliers: []` and `relation_points: []` each make about themselves, and the key
    /// is REQUIRED for the same reason: a file that simply forgot ARRL VHF's table must
    /// not load and score every contact at zero.
    ///
    /// ⚠️ **Exactly one of the three point tables is populated.** Two live tables would
    /// leave a reader to guess which one scored the log.
    ///
    /// ⚠️ An ADDITION to schema 2 like `relation_points` before it, not a reshape: an
    /// already-shipped build ignores an unknown key and keeps receiving rules updates.
    band_points: Vec<BandPointsSpec>,
    /// Whether a satellite contact counts — see [`FdRuleset::satellite_credit`].
    ///
    /// ⚠️ **The one defaulted key in this block, and the default is the rule every file
    /// before it states.** This block refuses defaults so a file that forgot how an event
    /// scores cannot load as though its author had decided something. Absent here is
    /// `true`, credit, which is exactly what every ruleset written before the key scored
    /// and what ARRL Field Day's rule 7.3.8 says; a file that forgot it scores as every
    /// build before this one did. Only `false` changes anything, and only where it is
    /// written.
    #[serde(default = "satellite_credit_default")]
    satellite_credit: bool,
    /// ⭐ **One point per kilometre** — IARU Region 1's VHF-and-up rule
    /// ([`contest::qrb`](crate::contest::qrb) quotes it), the fourth way a contact is priced.
    ///
    /// Defaulted like [`satellite_credit`](Self::satellite_credit), and for the same reason: absent
    /// is `false`, which is exactly what every file before the key meant. When `true` it IS the
    /// point table, so the other three must all be empty (one point table per contest).
    #[serde(default)]
    points_per_km: bool,
}

fn satellite_credit_default() -> bool {
    true
}

/// One row of [`ScoringSpec::band_points`].
#[derive(Debug, serde::Deserialize)]
struct BandPointsSpec {
    /// Band labels this row prices — `["6m", "2m"]`. Never empty and never overlapping
    /// another row; both are refused, because an empty list is a catch-all that would
    /// price a band the contest does not score and an overlap turns a lookup into an
    /// ordered rule list.
    bands: Vec<String>,
    points: u32,
}

/// One row of [`ScoringSpec::relation_points`].
#[derive(Debug, serde::Deserialize)]
struct RelationPointsSpec {
    /// `same_country` | `within_north_america` | `same_continent` | `different_continent`
    /// — a CLOSED vocabulary, refused by name, so `same_zone` cannot load as something.
    relation: String,
    /// Band labels this row prices. `[]` = every band (CQ WW's four arms, and CQ WPX's
    /// same-country arm: *"1 point regardless of band"*).
    bands: Vec<String>,
    points: u32,
}

/// One [`MultiplierRule`] in the rules file.
#[derive(Debug, serde::Deserialize)]
struct MultiplierSpec {
    id: String,
    source: MultSourceSpec,
    scope: MultScopeSpec,
    /// Values that do NOT count. `[]` = every value counts.
    excluding: Vec<String>,
    /// Which roles count this multiplier. `[]` = every role.
    roles: Vec<String>,
    /// ⭐ **The most this universe can contribute** — ILQP's *"DXCC countries
    /// (maximum 5)"*. `0`, which is also what an ABSENT key means, is "no cap", the
    /// same statement `""` makes for a `domain`: every ruleset written before this key
    /// existed keeps counting exactly as it did, and none of them has to be rewritten
    /// to say so.
    #[serde(default)]
    cap: u32,
}

/// Where a multiplier's value comes from, in the rules file — internally tagged
/// on `type`, exactly like [`KindSpec`].
#[derive(Debug, serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum MultSourceSpec {
    /// An exchange slot the worked station sent me. `domain` names which arm of
    /// a `one_of` slot counts; `""` is the explicit "the whole value, whatever
    /// it matched", the same statement `""` makes in an `adif` tag pair.
    Field {
        key: String,
        domain: String,
    },
    /// `wae: true` is CQ WW's and WAE DX's country list, where a WAE area is a country
    /// of its own; absent or `false` is the DXCC list. Additive: a build that predates the
    /// key reads the variant and ignores it.
    DxccEntity {
        #[serde(default)]
        wae: bool,
    },
    Prefix,
}

/// The scope vocabulary is CLOSED — serde refuses an unknown one by name, which
/// is what stops `"per_hour"` from loading as a silent per-log count.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
// The shared `Per` prefix is the wire vocabulary, one variant per `MultScope`
// arm; dropping it here would make the file's names and the type's names differ
// for a lint's sake, and `rename_all` derives the wire strings from these.
#[allow(clippy::enum_variant_names)]
enum MultScopeSpec {
    PerLog,
    PerBand,
    PerMode,
    PerBandMode,
}

#[derive(Debug, serde::Deserialize)]
struct WindowSpec {
    month: u32,
    weekend: String,
    #[serde(default)]
    n: u8,
    start_hour_utc: u64,
    duration_hours: u64,
    #[serde(default)]
    overrides: BTreeMap<String, WindowOverrideSpec>,
    /// A [`dates::DateRule`], beside the plain weekend and never in place of it: released builds
    /// ignore this key and go by the weekend and `overrides`, and refuse the whole file over a
    /// `weekend` word they do not know. A `form` this build does not know is ignored the same way.
    dates: Option<serde_json::Value>,
}

#[derive(Debug, serde::Deserialize)]
struct WindowOverrideSpec {
    start_unix: u64,
    end_unix: u64,
}

#[derive(Debug, serde::Deserialize)]
struct BonusSpec {
    id: String,
    label: String,
    points: u32,
    /// ⚠️ The four keys below are `#[serde(default)]`: absent is a one-box bonus, which is
    /// what every bonus written before they existed means. They are NEW keys rather than a
    /// new meaning for `points`, because 1.14 to 1.23 ignore a key they do not know and
    /// keep scoring `points` once.
    #[serde(default)]
    per_unit: u32,
    #[serde(default)]
    max_units: u32,
    #[serde(default)]
    class_max_units: BTreeMap<String, u32>,
    #[serde(default)]
    counted_from: BonusCount,
}

/// One [`Objective`] in the rules file. Every field is REQUIRED: a file that forgot
/// `implies` must not load as though the sponsor had said the objective brings nothing.
#[derive(Debug, serde::Deserialize)]
struct ObjectiveSpec {
    id: String,
    label: String,
    multiplier: u32,
    implies: Vec<String>,
}

/// One [`BonusStation`] in the rules file.
#[derive(Debug, serde::Deserialize)]
struct BonusStationSpec {
    /// The callsign, uppercase and WITHOUT a portable affix — the match is against
    /// each logged call's base, so `"W9AWE/M"` here would never fire.
    call: String,
    points: u32,
}

#[derive(Debug, serde::Deserialize)]
struct AssistanceSpec {
    spotting_allowed: bool,
    cluster_allowed: bool,
    #[serde(default)]
    assistance_note_key: String,
    /// See [`AssistancePolicy::spots_rf_only`]. `#[serde(default)]`: absent is `false`, no
    /// restriction, which is what every ruleset before the key means.
    #[serde(default)]
    spots_rf_only: bool,
    /// See [`AssistancePolicy::self_spot_allowed`]. `#[serde(default)]`: absent is `Unknown`.
    #[serde(default)]
    self_spot_allowed: SelfSpot,
}

fn stats_of(spec: &FileSpec) -> RulesStats {
    RulesStats {
        generated: spec.generated.clone(),
        rules_year: spec
            .rulesets
            .iter()
            .map(|r| r.rules_year)
            .max()
            .unwrap_or(0),
        sections: spec.sections.len(),
    }
}

/// Is `id` a well-formed domain id — `^[a-z][a-z0-9_]*$`? Lowercase snake so a
/// domain id is never confused with an exchange SLOT id, which is uppercase.
fn is_domain_id(id: &str) -> bool {
    let mut cs = id.chars();
    matches!(cs.next(), Some(c) if c.is_ascii_lowercase())
        && cs.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// Is `t` a usable ADIF tag name — `""` (the explicit "no column this
/// direction" marker) or `^[A-Z][A-Z0-9_]*$`?
fn is_adif_tag(t: &str) -> bool {
    if t.is_empty() {
        return true;
    }
    let mut cs = t.chars();
    matches!(cs.next(), Some(c) if c.is_ascii_uppercase())
        && cs.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// Does `id` name a domain this ruleset can resolve — one it declares itself,
/// or one of the reserved ids the loader derives from the section list? The one
/// resolution path, so the file and the loader can never disagree about which
/// domains exist.
fn resolve_domain(r: &RulesetSpec, id: &str) -> bool {
    RESERVED_DOMAIN_IDS.contains(&id) || r.domains.iter().any(|d| d.id == id)
}

/// Validate one [`KindSpec`], recursing into `one_of` arms. `tag`/`key` are
/// only for the message.
fn check_kind(r: &RulesetSpec, tag: &str, key: &str, k: &KindSpec) -> Result<(), String> {
    match k {
        KindSpec::Rst { digits } => {
            // 2 on phone, 3 on CW/digital. Zero would index an empty slice
            // downstream; anything above 3 is not an RST.
            if !(2..=3).contains(digits) {
                return Err(format!(
                    "{tag}: {key} rst digits {digits} (expected 2 or 3)"
                ));
            }
        }
        KindSpec::Serial { scope } => match scope.as_str() {
            "per_contest" => {}
            "per_band" => {
                return Err(format!(
                    "{tag}: {key} serial scope per_band is not supported \
                     (this build allocates one series per contest)"
                ))
            }
            other => return Err(format!("{tag}: {key} unknown serial scope {other:?}")),
        },
        KindSpec::Enum { domain } => {
            if !resolve_domain(r, domain) {
                return Err(format!("{tag}: {key} names unknown domain {domain:?}"));
            }
        }
        KindSpec::Pattern { re } => {
            // Anchored on both ends or it is not the pattern it claims: an
            // unanchored `[0-9]{1,2}[ABCDEF]` matches inside any longer token.
            if re.is_empty() || !re.starts_with('^') || !re.ends_with('$') {
                return Err(format!("{tag}: {key} pattern {re:?} is not ^…$-anchored"));
            }
        }
        KindSpec::Number { min, max } => {
            if min > max {
                return Err(format!("{tag}: {key} number min {min} > max {max}"));
            }
        }
        KindSpec::Grid { chars } => {
            if !matches!(chars, 4 | 6) {
                return Err(format!("{tag}: {key} grid chars {chars} (expected 4 or 6)"));
            }
        }
        KindSpec::Text { max_len } => {
            if *max_len == 0 {
                return Err(format!("{tag}: {key} text max_len 0"));
            }
        }
        KindSpec::Call => {}
        KindSpec::OneOf { of } => {
            // One arm is not a choice; zero is not a slot.
            if of.len() < 2 {
                return Err(format!("{tag}: {key} one_of needs at least 2 arms"));
            }
            for arm in of {
                check_kind(r, tag, key, arm)?;
            }
        }
    }
    Ok(())
}

/// Parse + the structural validation the loader, the download client AND the
/// publish gate all run.
///
/// It is THE authority on what a rules file may be: `.github/workflows/fd-rules.yml`
/// reaches this same function through `src/bin/fd-rules-check.rs` before pushing
/// the seed to the rolling `fd-rules` Release, so there is nothing to keep in
/// step with. (There was: a node port of this function, which four rounds of
/// parity fixes never reconciled.) A fixture that disagrees with this function
/// is a wrong fixture.
fn parse_spec(text: &str) -> Result<FileSpec, String> {
    let spec: FileSpec = serde_json::from_str(text).map_err(|e| format!("bad JSON: {e}"))?;
    // §8(d). A widened RulesetSpec has exactly two expressible forms: bump the
    // schema, or serde-default every new block. §8(c) rules the second out — a
    // defaulted `exchange` means a rules file that forgot one loads and scores
    // as though the contest had no exchange. So the version number is the loud
    // failure, and it names BOTH numbers so a refusal says which side is stale.
    if spec.schema != 2 {
        return Err(format!(
            "schema {} (this build reads schema 2)",
            spec.schema
        ));
    }
    if spec.generated.is_empty() {
        return Err("empty `generated` stamp".into());
    }
    // The inversion (§8d): a download may ADD contests, never REMOVE one the
    // BUNDLED seed carries. Strictly stronger than the hardcoded pair this
    // replaces — it grows with the seed instead of having to be re-edited
    // alongside it, which is exactly the drift that would otherwise appear the
    // first time a contest is added.
    for want in required_events() {
        if !spec.rulesets.iter().any(|r| r.event == *want) {
            return Err(format!("missing the `{want}` ruleset"));
        }
    }
    let mut seen_events: Vec<(&str, u16)> = Vec::new();
    for r in &spec.rulesets {
        let tag = format!("ruleset {}/{}", r.event, r.rules_year);
        if seen_events.contains(&(r.event.as_str(), r.rules_year)) {
            return Err(format!("{tag}: duplicate event+year"));
        }
        seen_events.push((r.event.as_str(), r.rules_year));
        // ⭐ `custom_` belongs to the operator's own contests ([`custom`]), which live in a
        // layer of their own. A rules file that used it could make an operator's contest
        // unreachable: the lookups read this table first.
        if r.event.starts_with(custom::ID_PREFIX) {
            return Err(format!(
                "{tag}: the {:?} prefix is reserved for the operator's own contests",
                custom::ID_PREFIX
            ));
        }
        validate_ruleset(r, false)?;
    }
    // The section universe is pinned (71 US + 14 RAC): the TS mirror guard and
    // the board layout both assume it, so a file that grows or shrinks it must
    // land in lockstep with a code release, not as a data push.
    //
    // ⚠️ 85 since the pre-2017 list was corrected (see [`sections`]). Moving this
    // number is not a data push either: the shipped app enforces the same floor, so a
    // rules file with a different count is refused by every build that predates the
    // change — which is exactly the lockstep this line exists to force.
    if spec.sections.len() != 85 {
        return Err(format!("{} sections (expected 85)", spec.sections.len()));
    }
    let mut codes: Vec<&str> = Vec::new();
    for s in &spec.sections {
        if s.code.is_empty() || s.code != s.code.to_ascii_uppercase() {
            return Err(format!("section code {:?} not uppercase", s.code));
        }
        if codes.contains(&s.code.as_str()) {
            return Err(format!("duplicate section code {:?}", s.code));
        }
        codes.push(&s.code);
        if s.name.is_empty() || s.division.is_empty() {
            return Err(format!("section {} misses name/division", s.code));
        }
    }
    Ok(spec)
}

/// ⭐ **The checks ONE ruleset must pass, whatever file it came from** — the seed, a
/// downloaded rules file ([`parse_spec`]) and an operator's own contest
/// ([`custom::compile`]) all run exactly this, so a custom contest can never be a shape the
/// shipped validator would refuse. `custom` is true for that last one alone, and lets a slot use
/// [`SENT_SOURCE_ENTERED`].
fn validate_ruleset(r: &RulesetSpec, custom: bool) -> Result<(), String> {
    let tag = format!("ruleset {}/{}", r.event, r.rules_year);
    if !is_event_id(&r.event) {
        return Err(format!("{tag}: event id is not ^[a-z][a-z0-9_]*$"));
    }
    if r.contest_id.is_empty() {
        return Err(format!("{tag}: empty contest_id"));
    }
    validate_meta(&tag, r)?;
    // The same four checks as before the block landed, on the block's own
    // paths. Messages are deliberately unchanged: they are what the corpus
    // fixtures match on.
    if !matches!(
        r.scoring.model.as_str(),
        "powered_multiplier" | "objectives" | "none"
    ) {
        return Err(format!(
            "{tag}: unknown scoring model {:?}",
            r.scoring.model
        ));
    }
    // ⭐ EXACTLY ONE point table is live. `relation_points: []` and `band_points: []`
    // are each the explicit "this event does not price that way", and what every
    // contest before CQ WW writes is both of them empty plus a full mode-class map.
    // Two populated tables would leave a reader to guess which one scored the log,
    // and there is no honest per-mode-class number for a contest whose points depend
    // on where the other station is or on which band it was worked.
    //
    // The order here is the order the message names them in, and it is pinned by the
    // corpus fixture that predates the third table.
    let populated: Vec<&str> = [
        (!r.scoring.relation_points.is_empty()).then_some("relation_points"),
        (!r.scoring.points_by_mode_class.is_empty()).then_some("points_by_mode_class"),
        (!r.scoring.band_points.is_empty()).then_some("band_points"),
        r.scoring.points_per_km.then_some("points_per_km"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if populated.len() > 1 {
        let named = match populated.as_slice() {
            [a, b] => format!("both {a} and {b}"),
            parts => parts.join(", "),
        };
        return Err(format!(
            "{tag}: {named} are populated (a contest has ONE point table)"
        ));
    }
    if r.scoring.relation_points.is_empty()
        && r.scoring.band_points.is_empty()
        && !r.scoring.points_per_km
    {
        for k in ["PH", "CW", "DIG"] {
            if !r.scoring.points_by_mode_class.contains_key(k) {
                return Err(format!("{tag}: points_by_mode_class misses {k}"));
            }
        }
    }
    // ⭐ The BAND-GROUP table's shape. There is deliberately no COVERAGE check to
    // match `relation_points`' one below: every contact has exactly one relation, so a
    // missing relation arm is a hole; a band is not a closed set a rules file
    // enumerates, and ARRL VHF's own table names the seven bands it scores and is
    // silent about the rest. What must hold instead is that the table is a LOOKUP —
    // one answer per band, or none.
    {
        let mut seen: Vec<String> = Vec::new();
        for g in &r.scoring.band_points {
            if g.bands.is_empty() {
                return Err(format!(
                    "{tag}: a band_points row names no bands (an empty list would be a \
                     catch-all, and it would price the bands this contest does not score)"
                ));
            }
            for b in &g.bands {
                if b.trim().is_empty() {
                    return Err(format!("{tag}: band_points names an empty band label"));
                }
                let up = b.trim().to_ascii_uppercase();
                if seen.contains(&up) {
                    return Err(format!(
                        "{tag}: band {b:?} is priced by two band_points rows (the table \
                         is a lookup, so a band in two rows has no answer)"
                    ));
                }
                seen.push(up);
            }
        }
    }
    if !r.scoring.relation_points.is_empty() {
        // ⚠️ The VOCABULARY first, then the coverage. A misspelt relation is also a
        // missing one, and reporting the coverage failure for a row that is simply
        // typed wrong sends the reader to the wrong half of the file.
        for x in &r.scoring.relation_points {
            if !matches!(
                x.relation.as_str(),
                "same_country" | "within_north_america" | "same_continent" | "different_continent"
            ) {
                return Err(format!("{tag}: unknown relation {:?}", x.relation));
            }
        }
        // ⭐ The guard the source verification earned. §14 of the design spec carried
        // CQ WPX's two band groups and its North American exception and MISSED the
        // third arm — *"Contacts between stations in the same country are worth 1
        // point regardless of band"* — which would have scored every domestic contact
        // at zero, silently, on a 48-hour contest. A relation the table names nothing
        // for is exactly that defect, so the loader refuses it BY NAME.
        //
        // `within_north_america` is deliberately NOT required: it is an exception to
        // `same_continent`, and a contest that does not grant it falls back to the arm
        // it would have overridden (`PointsRule::points_for`).
        for want in ["same_country", "same_continent", "different_continent"] {
            if !r.scoring.relation_points.iter().any(|x| x.relation == want) {
                return Err(format!(
                    "{tag}: relation_points declares no {want} row (every contact has \
                     exactly one relation, so a missing arm scores those contacts at \
                     zero without saying so)"
                ));
            }
        }
    }
    // `none` is the state QSO parties: QSO points × geographic multipliers and
    // nothing after. It is the only model that may declare no power tiers, and it
    // must declare none — a tier list under a model that applies no power
    // multiplier is a claim the scorer would silently ignore, which is exactly how
    // an event ends up scoring by a rule nobody can find in the file.
    if r.scoring.model == "none" {
        if !r.scoring.power_tiers.is_empty() {
            return Err(format!(
                "{tag}: scoring model \"none\" declares power_tiers \
                 (a model with no post-multiplier applies none)"
            ));
        }
    } else if r.scoring.power_tiers.is_empty() {
        return Err(format!("{tag}: empty power_tiers"));
    }
    if !r.scoring.power_tiers.windows(2).all(|w| w[0] < w[1]) {
        return Err(format!("{tag}: power_tiers not strictly ascending"));
    }
    // A dupe rule that does not key on the callsign is not a dupe rule.
    // Every contest in the researched set keys on it, so a file saying
    // otherwise is a mistake far more often than it is a new contest shape
    // — and the failure mode if it is wrong is a log full of contacts that
    // should have been refused as dupes.
    if !r.dupe.by_call {
        return Err(format!(
            "{tag}: dupe.by_call is false (a dupe rule must key on the callsign)"
        ));
    }
    // File-declared domains. `arrl_sections` / `fd_sections` are DERIVED
    // from the top-level section list (Ruling B0-C) — a file declaring one
    // would be a second copy of a list it cannot fully represent, since a
    // Domain value is a (code, label) pair and a Section also carries a
    // division.
    let mut domain_ids: Vec<&str> = Vec::new();
    for d in &r.domains {
        if !is_domain_id(&d.id) {
            return Err(format!(
                "{tag}: domain id {:?} is not ^[a-z][a-z0-9_]*$",
                d.id
            ));
        }
        if RESERVED_DOMAIN_IDS.contains(&d.id.as_str()) {
            return Err(format!(
                "{tag}: domain id {:?} is reserved (derived from the section list)",
                d.id
            ));
        }
        if domain_ids.contains(&d.id.as_str()) {
            return Err(format!("{tag}: duplicate domain id {:?}", d.id));
        }
        domain_ids.push(&d.id);
        if !is_adif_tag(&d.adif.rcvd) || !is_adif_tag(&d.adif.sent) {
            return Err(format!("{tag}: domain {} has a malformed adif tag", d.id));
        }
        if d.values.is_empty() {
            return Err(format!("{tag}: domain {} has no values", d.id));
        }
        let mut codes: Vec<&str> = Vec::new();
        for v in &d.values {
            if v.code.is_empty() || v.code != v.code.to_ascii_uppercase() {
                return Err(format!(
                    "{tag}: domain {} code {:?} not uppercase",
                    d.id, v.code
                ));
            }
            if codes.contains(&v.code.as_str()) {
                return Err(format!(
                    "{tag}: domain {} duplicate code {:?}",
                    d.id, v.code
                ));
            }
            codes.push(&v.code);
            if v.label.is_empty() {
                return Err(format!(
                    "{tag}: domain {} code {} has no label",
                    d.id, v.code
                ));
            }
        }
    }
    // The exchange block (§2.5). Every rule here is a rules bug that must
    // be a REFUSAL rather than a runtime lookup miss on the air.
    let x = &r.exchange;
    if x.name.is_empty() {
        return Err(format!("{tag}: exchange has no name"));
    }
    let mut keys: Vec<&str> = Vec::new();
    for f in &x.fields {
        if f.key.is_empty() || f.key != f.key.to_ascii_uppercase() {
            return Err(format!("{tag}: exchange slot {:?} not uppercase", f.key));
        }
        if keys.contains(&f.key.as_str()) {
            return Err(format!("{tag}: duplicate exchange slot {:?}", f.key));
        }
        keys.push(&f.key);
        if !is_adif_tag(&f.adif.rcvd) || !is_adif_tag(&f.adif.sent) {
            return Err(format!("{tag}: slot {} has a malformed adif tag", f.key));
        }
        check_kind(r, &tag, &f.key, &f.kind)?;
    }
    if x.roles.is_empty() {
        return Err(format!("{tag}: exchange has no roles"));
    }
    let mut role_ids: Vec<&str> = Vec::new();
    let last_role = x.roles.last().expect("roles checked non-empty above");
    for role in &x.roles {
        if role_ids.contains(&role.id.as_str()) {
            return Err(format!("{tag}: duplicate role id {:?}", role.id));
        }
        role_ids.push(&role.id);
        for key in role
            .sends
            .iter()
            .chain(&role.receives)
            .chain(&role.constant_sent)
        {
            if !keys.contains(&key.as_str()) {
                return Err(format!(
                    "{tag}: role {:?} names undeclared slot {key:?}",
                    role.id
                ));
            }
        }
        // constant_sent constrains something I actually transmit. Read the
        // other way round it would refuse legal contacts, because every
        // station I work legitimately sends a different value.
        for key in &role.constant_sent {
            if !role.sends.contains(key) {
                return Err(format!(
                    "{tag}: role {:?} constant_sent {key:?} is not in sends",
                    role.id
                ));
            }
        }
        // Five is the layout budget at the 1024 px supported floor. A limit
        // the layout cannot honour is not a limit.
        if role.receives.len() > 5 {
            return Err(format!(
                "{tag}: role {:?} receives {} fields (max 5)",
                role.id,
                role.receives.len()
            ));
        }
        // ⭐ `always` may be the LAST role, not only the ONLY role. The reason the
        // rule exists is unchanged and is what it still enforces — a role AFTER an
        // unconditional one could never be reached — but "only" also refused the
        // shape the QSO parties are built on: spec §2.3's own worked Ohio example
        // ends `role "dx": Always`, three roles deep, and it is the catch-all
        // `ContestSession::role` already documents itself as falling through to. A
        // DX entrant matches no `my_location_in`, so without a trailing `always`
        // the last role is reached by ordering alone and the file cannot say so.
        if matches!(role.selector, SelectorSpec::Always) && !std::ptr::eq(role, last_role) {
            return Err(format!(
                "{tag}: role {:?} selector `always` must be the LAST role \
                 (a role after it could never be reached)",
                role.id
            ));
        }
        if let SelectorSpec::MyLocationIn { locations } = &role.selector {
            if locations.is_empty() {
                return Err(format!("{tag}: role {:?} my_location_in is empty", role.id));
            }
        }
        if let SelectorSpec::MyCategoryIs { category } = &role.selector {
            if category.is_empty() {
                return Err(format!("{tag}: role {:?} my_category_is is empty", role.id));
            }
        }
    }
    // The multiplier rules (§2.5). Nothing SCORES a multiplier yet — no
    // shipped ruleset declares one — so every check here is the difference
    // between a rules bug caught at load and a multiplier that silently
    // counts nothing on contest Saturday. They are validated on the way in
    // for the same reason the exchange is: the loader is the only place
    // that sees the file and the exchange in the same breath.
    // ⭐ A dupe key that names a slot nobody exchanges is a rule that can never
    // fire, and the way it fails is silent: every contact keys on the empty string
    // in that position, so the mobile rule the sponsor wrote simply does not
    // happen. Read against the wrong direction it is worse — `by_fields` against
    // `sends` would key my own constant exchange and refuse legal contacts — so the
    // two lists are checked against the two directions separately.
    // ⭐ **EVERY SLOT ANY ROLE SENDS HAS A DECLARED SOURCE** (spec §2.5, §3.4).
    //
    // This is the rule that makes "the batch that ships this contest forgot to add
    // the setting its exchange needs" a red gate here rather than an operator who
    // cannot fill their own exchange on contest Saturday. It runs after the role
    // loop because it is the ROLES that say which slots are sent: a slot only a
    // role RECEIVES is copied off the air and has no source to declare.
    for f in &x.fields {
        let sent = x.roles.iter().any(|role| role.sends.contains(&f.key));
        if !sent {
            // A received-only slot must say so with `""`, and must not claim a
            // source it can never use.
            if !f.source.is_empty() {
                return Err(format!(
                    "{tag}: slot {} declares source {:?} but no role sends it",
                    f.key, f.source
                ));
            }
            continue;
        }
        if f.source.is_empty() {
            return Err(format!(
                "{tag}: slot {} is sent but declares no source \
                 (spec §3.4 — name a setting, a derivation, or the serial counter)",
                f.key
            ));
        }
        if f.source == SENT_SOURCE_ENTERED && !custom {
            return Err(format!(
                "{tag}: slot {} declares source \"{SENT_SOURCE_ENTERED}\", which only an \
                 operator's own contest may use",
                f.key
            ));
        }
        if !is_sent_source(&f.source, custom) {
            return Err(format!(
                "{tag}: slot {} declares source {:?}, which this build cannot supply",
                f.key, f.source
            ));
        }
    }
    for key in &r.dupe.by_fields {
        if !x.roles.iter().any(|role| role.receives.contains(key)) {
            return Err(format!(
                "{tag}: dupe.by_fields names slot {key:?}, which no role receives"
            ));
        }
    }
    for key in &r.dupe.by_sent_fields {
        if !x.roles.iter().any(|role| role.sends.contains(key)) {
            return Err(format!(
                "{tag}: dupe.by_sent_fields names slot {key:?}, which no role sends"
            ));
        }
    }
    // ⭐ THE SATELLITE DIMENSION (ARRL Field Day 7.3.8). Both refusals are a rules
    // file that reads as a satellite rule and is not one — and the second is the
    // dangerous shape: an emptied mode class with the real band still in the key
    // makes an FM satellite contact collide with a TERRESTRIAL one on that band, so
    // a legal QSO is refused and only the contest log ever held it.
    if r.dupe.satellite_is_a_band && !r.dupe.by_band {
        return Err(format!(
            "{tag}: dupe.satellite_is_a_band is set but by_band is false \
(there is no band position to put the bird in)"
        ));
    }
    if r.dupe.fm_satellite_once && !r.dupe.satellite_is_a_band {
        return Err(format!(
            "{tag}: dupe.fm_satellite_once is set but satellite_is_a_band is false \
(dropping the mode class while the band still travels would make an FM satellite \
contact a duplicate of a terrestrial one on the same band)"
        ));
    }
    // ⭐ MODE-CLASS GROUPS (ILQP's "phone and CW/digital"). Each refusal is a rule
    // that would silently count a different number of modes than the sponsor does.
    if !r.dupe.mode_class_groups.is_empty() && !r.dupe.by_mode_class {
        return Err(format!(
            "{tag}: dupe.mode_class_groups is set but by_mode_class is false \
(a rule that does not key on the mode cannot group modes)"
        ));
    }
    let mut grouped: Vec<&str> = Vec::new();
    for g in &r.dupe.mode_class_groups {
        if g.len() < 2 {
            return Err(format!(
                "{tag}: dupe.mode_class_groups has a group of {} \
(a group names the two or more classes that count as one mode)",
                g.len()
            ));
        }
        for class in g {
            if !MODE_CLASSES.contains(&class.as_str()) {
                return Err(format!(
                    "{tag}: dupe.mode_class_groups names {class:?}, which is not a \
mode class ({})",
                    MODE_CLASSES.join(", ")
                ));
            }
            if grouped.contains(&class.as_str()) {
                return Err(format!(
                    "{tag}: dupe.mode_class_groups names {class:?} in two groups"
                ));
            }
            grouped.push(class);
        }
    }
    // ⭐ A SPONSOR'S CABRILLO TEMPLATE writes every exchange slot once, and nothing that
    // would split a whitespace-delimited column. Each refusal is a QSO line a log robot
    // would misread, caught at load instead of in a submitted file.
    {
        let cols = &r.cabrillo.columns;
        let mut seen: Vec<&str> = Vec::new();
        let is_call = |key: &str| {
            matches!(
                x.fields.iter().find(|f| f.key == key).map(|f| &f.kind),
                Some(KindSpec::Call)
            )
        };
        for c in cols {
            if !x.fields.iter().any(|f| f.key == c.key) {
                return Err(format!(
                    "{tag}: cabrillo column {:?} is not a slot this exchange declares",
                    c.key
                ));
            }
            if is_call(&c.key) {
                return Err(format!(
                    "{tag}: cabrillo column {:?} is a callsign slot (the QSO line's call \
                     columns are its own)",
                    c.key
                ));
            }
            if seen.contains(&c.key.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo column {:?} is listed twice",
                    c.key
                ));
            }
            seen.push(&c.key);
            if !c
                .blank
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
            {
                return Err(format!(
                    "{tag}: cabrillo column {:?} placeholder {:?} is not uppercase letters \
                     and digits (a space would split the column)",
                    c.key, c.blank
                ));
            }
        }
        if !cols.is_empty() {
            for role in &x.roles {
                for key in role.sends.iter().chain(&role.receives) {
                    if !is_call(key) && !seen.contains(&key.as_str()) {
                        return Err(format!(
                            "{tag}: role {:?} exchanges slot {key:?}, which the cabrillo \
                             columns never write",
                            role.id
                        ));
                    }
                }
            }
        }
        for h in &r.cabrillo.headers {
            if !CABRILLO_OPTIONAL_HEADERS.contains(&h.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo header {h:?} is not one this build can write"
                ));
            }
        }
        for h in &r.cabrillo.entry_headers {
            if !CABRILLO_ENTRY_HEADERS.contains(&h.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo entry header {h:?} is not one this build can write"
                ));
            }
        }
        // ⭐ The sponsor's X- headers. Each refusal is a line that would ship wrong: a
        // name a Cabrillo robot does not read as an X- header, one that would pass for
        // Nexus's own, or a slot some entrant does not send, which writes nothing.
        for (name, slot) in &r.cabrillo.x_headers {
            let shaped = name.len() > 2
                && name.starts_with("X-")
                && name[2..]
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-');
            if !shaped {
                return Err(format!(
                    "{tag}: cabrillo x-header {name:?} is not X- and uppercase letters, \
                     digits or hyphens"
                ));
            }
            if name.starts_with("X-NEXUS-") {
                return Err(format!(
                    "{tag}: cabrillo x-header {name:?} is one Nexus writes itself"
                ));
            }
            for role in &x.roles {
                if !role.sends.iter().any(|k| k == slot) {
                    return Err(format!(
                        "{tag}: cabrillo x-header {name:?} writes slot {slot:?}, which role \
                         {:?} does not send",
                        role.id
                    ));
                }
            }
        }
        // ⭐ The power categories a sponsor takes. CATEGORY-POWER in `headers` as well
        // would let a build that reads only that list write any declared power.
        let mut powers: Vec<&str> = Vec::new();
        for p in &r.cabrillo.power_categories {
            if !["HIGH", "LOW", "QRP"].contains(&p.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo power category {p:?} is not HIGH, LOW or QRP"
                ));
            }
            if powers.contains(&p.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo power category {p:?} is listed twice"
                ));
            }
            powers.push(p);
        }
        if !powers.is_empty() && r.cabrillo.headers.iter().any(|h| h == "CATEGORY-POWER") {
            return Err(format!(
                "{tag}: cabrillo names power_categories and lists CATEGORY-POWER in headers \
                 too (one says which powers are written)"
            ));
        }
        // ENTRY-CLASS and its classes come as a pair: a header with no class to write
        // ships blank, and classes nothing writes are a picker that changes nothing.
        let writes_class = r.cabrillo.entry_headers.iter().any(|h| h == "ENTRY-CLASS");
        if writes_class == r.cabrillo.entry_classes.is_empty() {
            return Err(if writes_class {
                format!("{tag}: cabrillo writes ENTRY-CLASS but names no entry_classes")
            } else {
                format!("{tag}: cabrillo names entry_classes but never writes ENTRY-CLASS")
            });
        }
        let mut classes = std::collections::HashSet::new();
        for c in &r.cabrillo.entry_classes {
            let shaped = !c.is_empty()
                && c.len() <= 48
                && c.trim() == c
                && c.bytes().all(|b| {
                    b.is_ascii_uppercase() || b.is_ascii_digit() || b == b' ' || b == b'-'
                });
            if !shaped {
                return Err(format!(
                    "{tag}: cabrillo entry class {c:?} is not an uppercase class name"
                ));
            }
            if !classes.insert(c.as_str()) {
                return Err(format!("{tag}: cabrillo entry class {c:?} is listed twice"));
            }
        }
        let token = |v: &str| {
            !v.is_empty()
                && v.bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        };
        for (from, to) in &r.cabrillo.location {
            if !token(from) || !token(to) {
                return Err(format!(
                    "{tag}: cabrillo location {from:?} -> {to:?} is not two uppercase codes"
                ));
            }
        }
        // The LOCATION slot is what each role SENDS, so a role that sends no such slot
        // would head its file with nothing it sent.
        let slot = r.cabrillo.location_slot.as_str();
        if !slot.is_empty() {
            if !x.fields.iter().any(|f| f.key == slot) {
                return Err(format!(
                    "{tag}: cabrillo location_slot {slot:?} is not a slot this exchange \
                     declares"
                ));
            }
            if let Some(role) = x
                .roles
                .iter()
                .find(|role| !role.sends.iter().any(|k| k == slot))
            {
                return Err(format!(
                    "{tag}: cabrillo location_slot {slot:?} is not sent by role {:?}",
                    role.id
                ));
            }
        }
        // The LOCATION setting is one a station carries, and one source of LOCATION only.
        let setting = r.cabrillo.location_setting.as_str();
        if !setting.is_empty() {
            if !SENT_SLOT_SETTINGS.contains(&setting) {
                return Err(format!(
                    "{tag}: cabrillo location_setting {setting:?} is not a station setting"
                ));
            }
            if !slot.is_empty() {
                return Err(format!(
                    "{tag}: cabrillo location_setting and location_slot both name the \
                     LOCATION"
                ));
            }
        }
        // ⭐ The entry declarations a sponsor's template names. A value refused here is a
        // line that would ship wrong: a transmitter class Cabrillo does not have, an overlay
        // no robot could read as one word, an address part with no ADDRESS to belong to.
        let mut transmitters: Vec<&str> = Vec::new();
        for c in &r.cabrillo.transmitter_categories {
            if !CABRILLO_TRANSMITTER_CATEGORIES.contains(&c.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo transmitter category {c:?} is not ONE, TWO, LIMITED, \
                     UNLIMITED or SWL"
                ));
            }
            if transmitters.contains(&c.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo transmitter category {c:?} is listed twice"
                ));
            }
            transmitters.push(c);
        }
        let mut overlays: Vec<&str> = Vec::new();
        for c in &r.cabrillo.overlay_categories {
            let shaped = !c.is_empty()
                && c.len() <= 32
                && c.bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-');
            if !shaped {
                return Err(format!(
                    "{tag}: cabrillo overlay category {c:?} is not uppercase letters, \
                     digits or hyphens"
                ));
            }
            if overlays.contains(&c.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo overlay category {c:?} is listed twice"
                ));
            }
            overlays.push(c);
        }
        let mut address: Vec<&str> = Vec::new();
        for h in &r.cabrillo.address {
            if !crate::contest::CABRILLO_ADDRESS_HEADERS.contains(&h.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo address header {h:?} is not one this build can write"
                ));
            }
            if address.contains(&h.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo address header {h:?} is listed twice"
                ));
            }
            address.push(h);
        }
        if !address.is_empty() && !address.contains(&"ADDRESS") {
            return Err(format!(
                "{tag}: cabrillo names address parts but not ADDRESS, which they are \
                 details of"
            ));
        }
        // ⭐ The CATEGORY lines a sponsor places an entry by. Each refusal is a line that would
        // ship wrong, or a Contest-screen sentence nothing could clear: a band or a mode no
        // Cabrillo robot reads, a required line this build cannot name, or one this ruleset
        // never writes.
        let mut bands: Vec<&str> = Vec::new();
        for b in &r.cabrillo.band_categories {
            if !CABRILLO_BAND_CATEGORIES.contains(&b.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo band category {b:?} is not a Cabrillo CATEGORY-BAND value"
                ));
            }
            if bands.contains(&b.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo band category {b:?} is listed twice"
                ));
            }
            bands.push(b);
        }
        let mode = r.cabrillo.mode_category.as_str();
        if !mode.is_empty() && !CABRILLO_MODE_CATEGORIES.contains(&mode) {
            return Err(format!(
                "{tag}: cabrillo mode category {mode:?} is not CW, DIGI, FM, RTTY, SSB or MIXED"
            ));
        }
        // The entry modes and the multi-operator mode narrow the mode READ OFF THE LOG, so they
        // mean nothing beside the contest's own mode or without the CATEGORY-MODE line.
        let multi_op_mode = r.cabrillo.multi_op_mode_category.as_str();
        let mut modes: Vec<&str> = Vec::new();
        for m in &r.cabrillo.mode_categories {
            if !CABRILLO_MODE_CATEGORIES.contains(&m.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo mode category {m:?} is not CW, DIGI, FM, RTTY, SSB or MIXED"
                ));
            }
            if modes.contains(&m.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo mode category {m:?} is listed twice"
                ));
            }
            modes.push(m);
        }
        if !multi_op_mode.is_empty() && !CABRILLO_MODE_CATEGORIES.contains(&multi_op_mode) {
            return Err(format!(
                "{tag}: cabrillo mode category {multi_op_mode:?} is not CW, DIGI, FM, RTTY, SSB \
                 or MIXED"
            ));
        }
        if (!modes.is_empty() || !multi_op_mode.is_empty())
            && (!mode.is_empty() || !r.cabrillo.headers.iter().any(|h| h == "CATEGORY-MODE"))
        {
            return Err(format!(
                "{tag}: cabrillo mode_categories and multi_op_mode_category narrow the log's mode, \
                 so they need CATEGORY-MODE in headers and no mode_category"
            ));
        }
        let listed = |list: &[String], h: &str| list.iter().any(|x| x == h);
        let mut required: Vec<&str> = Vec::new();
        for h in &r.cabrillo.required {
            if !CABRILLO_REQUIRABLE.contains(&h.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo required line {h:?} is not one this build can name as \
                     missing"
                ));
            }
            let written = match h.as_str() {
                "CATEGORY-BAND" => !bands.is_empty() || listed(&r.cabrillo.headers, h),
                "CATEGORY-MODE" => !mode.is_empty() || listed(&r.cabrillo.headers, h),
                "CATEGORY-POWER" => !powers.is_empty() || listed(&r.cabrillo.headers, h),
                "CATEGORY-TRANSMITTER" => !transmitters.is_empty(),
                "OPERATORS" => !transmitters.is_empty() || listed(&r.cabrillo.entry_headers, h),
                _ => listed(&r.cabrillo.headers, h),
            };
            if !written {
                return Err(format!(
                    "{tag}: cabrillo requires {h:?}, which this ruleset never writes"
                ));
            }
            if required.contains(&h.as_str()) {
                return Err(format!("{tag}: cabrillo requires {h:?} twice"));
            }
            required.push(h);
        }
        // …and the entrant's own lines, on a key of their own (`CABRILLO_ENTRY_REQUIRABLE`):
        // each one this build can name, that this ruleset writes, and once.
        for h in &r.cabrillo.entry_required {
            if !CABRILLO_ENTRY_REQUIRABLE.contains(&h.as_str()) {
                return Err(format!(
                    "{tag}: cabrillo required entry line {h:?} is not one this build can \
                     name as missing"
                ));
            }
            let written = match h.as_str() {
                "ENTRY-CLASS" => listed(&r.cabrillo.entry_headers, h),
                _ => listed(&r.cabrillo.headers, h),
            };
            if !written {
                return Err(format!(
                    "{tag}: cabrillo requires {h:?}, which this ruleset never writes"
                ));
            }
            if required.contains(&h.as_str()) {
                return Err(format!("{tag}: cabrillo requires {h:?} twice"));
            }
            required.push(h);
        }
    }
    // ⭐ A LOCATION ALIAS picks a role, so it must land on a location a role actually
    // lists — otherwise it silently selects nothing — and it must not re-point a code
    // that is already listed, which would move an operator out of the role their own
    // code puts them in.
    {
        let listed: Vec<&str> = x
            .roles
            .iter()
            .filter_map(|role| match &role.selector {
                SelectorSpec::MyLocationIn { locations } => Some(locations),
                _ => None,
            })
            .flatten()
            .map(String::as_str)
            .collect();
        for (from, to) in &r.location_aliases {
            // The state field is read upper-cased, so a key that is not could never match.
            if from.is_empty()
                || !from
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
            {
                return Err(format!(
                    "{tag}: location alias {from:?} is not an uppercase code"
                ));
            }
            if listed.contains(&from.as_str()) {
                return Err(format!(
                    "{tag}: location alias {from:?} is itself a listed location"
                ));
            }
            if !listed.contains(&to.as_str()) {
                return Err(format!(
                    "{tag}: location alias {from:?} -> {to:?} names a location no role lists"
                ));
            }
        }
    }
    let mut mult_ids: Vec<&str> = Vec::new();
    for m in &r.scoring.multipliers {
        if m.id.is_empty() {
            return Err(format!("{tag}: empty multiplier id"));
        }
        if mult_ids.contains(&m.id.as_str()) {
            return Err(format!("{tag}: duplicate multiplier id {:?}", m.id));
        }
        mult_ids.push(&m.id);
        if let MultSourceSpec::Field { key, domain } = &m.source {
            // A multiplier counts values the OTHER station sent me, so its
            // slot has to be one some role receives. Read against `sends`
            // it would count my own constant exchange once and stop.
            if !x.roles.iter().any(|role| role.receives.contains(key)) {
                return Err(format!(
                    "{tag}: multiplier {:?} names slot {key:?}, which no role receives",
                    m.id
                ));
            }
            if !domain.is_empty() && !resolve_domain(r, domain) {
                return Err(format!(
                    "{tag}: multiplier {:?} names unknown domain {domain:?}",
                    m.id
                ));
            }
        }
        for role_id in &m.roles {
            if !x.roles.iter().any(|role| &role.id == role_id) {
                return Err(format!(
                    "{tag}: multiplier {:?} names undeclared role {role_id:?}",
                    m.id
                ));
            }
        }
    }
    let mut ids: Vec<&str> = Vec::new();
    for b in r.bonuses.iter().chain(&r.objectives) {
        if b.id.is_empty() {
            return Err(format!("{tag}: empty bonus id"));
        }
        if ids.contains(&b.id.as_str()) {
            return Err(format!("{tag}: duplicate bonus id {:?}", b.id));
        }
        ids.push(&b.id);
        // A per-unit key on a one-box bonus is a value nothing would score.
        if b.per_unit == 0
            && (b.max_units != 0
                || !b.class_max_units.is_empty()
                || b.counted_from != BonusCount::Operator)
        {
            return Err(format!(
                "{tag}: bonus {:?} sets a limit or a count source without per_unit",
                b.id
            ));
        }
        if let Some((class, _)) = b
            .class_max_units
            .iter()
            .find(|(c, _)| c.len() != 1 || !c.bytes().all(|x| x.is_ascii_uppercase()))
        {
            return Err(format!(
                "{tag}: bonus {:?} limits class {class:?}, which is not one uppercase letter",
                b.id
            ));
        }
    }
    // ⭐ THE OBJECTIVE MENU. Each refusal is an objective that would load and then score
    // wrong: worth nothing, indistinguishable from another, bringing with it one that does
    // not exist, or multiplying a score its contest does not multiply.
    if !r.objective_menu.is_empty() {
        if r.scoring.model != "objectives" {
            return Err(format!(
                "{tag}: an objective menu needs scoring model \"objectives\", not {:?}",
                r.scoring.model
            ));
        }
        if !r.bonuses.is_empty() {
            return Err(format!(
                "{tag}: carries both a bonus menu and an objective menu (a contest scores \
                 by one)"
            ));
        }
    }
    let mut objective_ids: Vec<&str> = Vec::new();
    for o in &r.objective_menu {
        if o.id.is_empty() {
            return Err(format!("{tag}: empty objective id"));
        }
        if objective_ids.contains(&o.id.as_str()) {
            return Err(format!("{tag}: duplicate objective id {:?}", o.id));
        }
        objective_ids.push(&o.id);
        if o.label.trim().is_empty() {
            return Err(format!("{tag}: objective {:?} has no label", o.id));
        }
        if o.multiplier == 0 {
            return Err(format!("{tag}: objective {:?} has multiplier 0", o.id));
        }
    }
    for o in &r.objective_menu {
        for i in &o.implies {
            if *i == o.id {
                return Err(format!("{tag}: objective {:?} implies itself", o.id));
            }
            if !objective_ids.contains(&i.as_str()) {
                return Err(format!(
                    "{tag}: objective {:?} implies {i:?}, which is not on the menu",
                    o.id
                ));
            }
        }
    }
    // ⭐ BONUS STATIONS. Each refusal is a bonus that would load and then never
    // fire — the silent 100 points an entrant's submitted score is short.
    let mut bonus_calls: Vec<&str> = Vec::new();
    for b in &r.bonus_stations {
        if b.call.is_empty() || b.call != b.call.trim().to_ascii_uppercase() {
            return Err(format!(
                "{tag}: bonus station call {:?} is not a trimmed uppercase callsign",
                b.call
            ));
        }
        if b.call.contains('/') {
            return Err(format!(
                "{tag}: bonus station call {:?} carries a portable affix (the match \
is against each logged call's BASE, so this one would never fire)",
                b.call
            ));
        }
        if bonus_calls.contains(&b.call.as_str()) {
            return Err(format!("{tag}: duplicate bonus station {:?}", b.call));
        }
        bonus_calls.push(&b.call);
        if b.points == 0 {
            return Err(format!(
                "{tag}: bonus station {:?} is worth 0 points",
                b.call
            ));
        }
    }
    for m in &r.banned_modes {
        if m.is_empty() || *m != m.to_ascii_uppercase() {
            return Err(format!("{tag}: banned mode {m:?} not uppercase"));
        }
    }
    if r.enforcement != "warn" {
        return Err(format!(
            "{tag}: enforcement {:?} (this build only warns — never removes or disables)",
            r.enforcement
        ));
    }
    let w = &r.window;
    if !(1..=12).contains(&w.month) {
        return Err(format!("{tag}: window month {}", w.month));
    }
    match w.weekend.as_str() {
        "nth_full" if (1..=4).contains(&w.n) => {}
        "last_full" => {}
        _ => return Err(format!("{tag}: window weekend {:?} n={}", w.weekend, w.n)),
    }
    // ⭐ Up to 47, not 23: the field is hours from 0000Z on the ANCHOR SATURDAY,
    // and the Tennessee QSO Party starts at 1700Z on the SUNDAY (= 41). Capped at
    // 23 there was no expressible rule for it at all — the sponsor's own PDF
    // publishes the 2026 instants and no annual rule, so a build that could only
    // anchor on the Saturday would have had to pin every year by hand and would
    // show a window 24 hours early for any year nobody pinned.
    if w.start_hour_utc >= 48 {
        return Err(format!("{tag}: window start_hour_utc {}", w.start_hour_utc));
    }
    if !(1..=72).contains(&w.duration_hours) {
        return Err(format!("{tag}: window duration_hours {}", w.duration_hours));
    }
    for (y, o) in &w.overrides {
        if y.parse::<u16>().is_err() {
            return Err(format!("{tag}: override year {y:?}"));
        }
        if o.start_unix >= o.end_unix {
            return Err(format!("{tag}: override {y} start ≥ end"));
        }
    }
    if let Some(d) = &w.dates {
        dates::DateRule::parse(d)
            .and_then(|d| d.map_or(Ok(()), |d| d.check_one_a_year()))
            .map_err(|e| format!("{tag}: window dates: {e}"))?;
    }
    Ok(())
}

// ---- build: leak the validated spec into the existing &'static shapes ------

fn leak_str(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

/// A rules-file ADIF tag (`""` = no standard column this direction) as the
/// `Option` the `contest` types use. The file says it with an empty string
/// because serde must be able to tell "absent" from "deliberately none"; the
/// Rust side says it with `None` because there is nothing to tell apart once
/// the file has been validated.
fn leak_opt_tag(t: String) -> Option<&'static str> {
    if t.is_empty() {
        None
    } else {
        Some(leak_str(t))
    }
}

fn leak_objectives(v: Vec<ObjectiveSpec>) -> &'static [Objective] {
    Box::leak(
        v.into_iter()
            .map(|o| Objective {
                id: leak_str(o.id),
                label: leak_str(o.label),
                multiplier: o.multiplier,
                implies: leak_keys(o.implies),
            })
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    )
}

fn leak_bonuses(v: Vec<BonusSpec>) -> &'static [Bonus] {
    Box::leak(
        v.into_iter()
            .map(|b| Bonus {
                id: leak_str(b.id),
                label: leak_str(b.label),
                points: b.points,
                per_unit: b.per_unit,
                max_units: b.max_units,
                class_max_units: Box::leak(
                    b.class_max_units
                        .into_iter()
                        .map(|(class, max)| (leak_str(class), max))
                        .collect::<Vec<_>>()
                        .into_boxed_slice(),
                ),
                counted_from: b.counted_from,
            })
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    )
}

/// The two DERIVED domains, built from the table's own section slice and
/// handed down through `build` — never fetched from the public accessors,
/// which would re-enter `TABLE.get_or_init` and deadlock (see
/// [`derive_fd_sections`]).
struct Reserved {
    arrl_sections: &'static crate::contest::Domain,
    fd_sections: &'static crate::contest::Domain,
}

/// A validated [`KindSpec`] as the neutral [`contest::FieldKind`]. `domains` is
/// the ruleset's already-built domain list; a reserved id resolves to the
/// derived domain instead. Every lookup here is infallible because
/// `check_kind` already refused anything that would miss.
fn build_kind(
    k: KindSpec,
    domains: &[&'static crate::contest::Domain],
    reserved: &Reserved,
) -> crate::contest::FieldKind {
    use crate::contest::FieldKind as K;
    match k {
        KindSpec::Rst { digits } => K::Rst { digits },
        // `check_kind` refuses every scope but per_contest, so this build never
        // constructs a PerBand — the variant exists so a file asking for it is
        // refused by name rather than silently scored as per-contest.
        KindSpec::Serial { .. } => K::Serial {
            scope: crate::contest::SerialScope::PerContest,
        },
        KindSpec::Enum { domain } => K::Enum {
            domain: match domain.as_str() {
                "arrl_sections" => reserved.arrl_sections,
                "fd_sections" => reserved.fd_sections,
                other => domains
                    .iter()
                    .copied()
                    .find(|d| d.id == other)
                    .expect("validated by resolve_domain"),
            },
        },
        KindSpec::Pattern { re } => K::Pattern { re: leak_str(re) },
        KindSpec::Number { min, max } => K::Number { min, max },
        KindSpec::Grid { chars } => K::Grid { chars },
        KindSpec::Text { max_len } => K::Text { max_len },
        KindSpec::Call => K::Call,
        KindSpec::OneOf { of } => K::OneOf(Box::leak(
            of.into_iter()
                .map(|a| build_kind(a, domains, reserved))
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        )),
    }
}

/// Leak a list of slot ids as `&'static [&'static str]`.
fn leak_keys(v: Vec<String>) -> &'static [&'static str] {
    Box::leak(
        v.into_iter()
            .map(leak_str)
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    )
}

/// A validated [`ExchangeBlockSpec`] as the neutral [`contest::ExchangeSpec`].
fn build_exchange(
    x: ExchangeBlockSpec,
    domains: &[&'static crate::contest::Domain],
    reserved: &Reserved,
) -> &'static crate::contest::ExchangeSpec {
    let fields: Vec<crate::contest::FieldSpec> = x
        .fields
        .into_iter()
        .map(|f| crate::contest::FieldSpec {
            key: leak_str(f.key),
            adif: crate::contest::AdifTags {
                rcvd: leak_opt_tag(f.adif.rcvd),
                sent: leak_opt_tag(f.adif.sent),
            },
            // `""` in the file means positional — the same statement `None`
            // makes in the type.
            label: if f.label.is_empty() {
                None
            } else {
                Some(leak_str(f.label))
            },
            required: f.required,
            // The validated source travels onto the spec — the session constructor
            // fills one value per sent slot and reads it from here, so the declaration
            // the loader checked is the declaration that is honoured.
            source: leak_str(f.source),
            kind: build_kind(f.kind, domains, reserved),
        })
        .collect();
    let roles: Vec<crate::contest::RoleSpec> = x
        .roles
        .into_iter()
        .map(|r| crate::contest::RoleSpec {
            id: leak_str(r.id),
            selector: match r.selector {
                SelectorSpec::MyLocationIn { locations } => {
                    crate::contest::RoleSelector::MyLocationIn(leak_keys(locations))
                }
                SelectorSpec::MyCategoryIs { category } => {
                    crate::contest::RoleSelector::MyCategoryIs(leak_str(category))
                }
                SelectorSpec::Always => crate::contest::RoleSelector::Always,
            },
            sends: leak_keys(r.sends),
            receives: leak_keys(r.receives),
            constant_sent: leak_keys(r.constant_sent),
        })
        .collect();
    Box::leak(Box::new(crate::contest::ExchangeSpec {
        name: leak_str(x.name),
        fields: Box::leak(fields.into_boxed_slice()),
        roles: Box::leak(roles.into_boxed_slice()),
    }))
}

/// One-time at load (validated spec in, `&'static` table out) — the leak IS
/// the lifetime strategy: every consumer keeps its `&'static` field types.
fn build(spec: FileSpec) -> RulesTable {
    // Sections FIRST. The exchange blocks' `enum` slots resolve the reserved
    // `fd_sections` / `arrl_sections` ids, which are derived from this list —
    // and they must be derived from the slice rather than fetched through the
    // public accessors, because `build` runs inside `TABLE.get_or_init` and
    // those accessors would re-enter it.
    let sections_static: &'static [Section] = Box::leak(
        spec.sections
            .into_iter()
            .map(|s| Section {
                code: leak_str(s.code),
                name: leak_str(s.name),
                division: leak_str(s.division),
            })
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    );
    let reserved = Reserved {
        arrl_sections: Box::leak(Box::new(derive_arrl_sections(sections_static))),
        fd_sections: Box::leak(Box::new(derive_fd_sections(sections_static))),
    };
    let rulesets: Vec<&'static FdRuleset> = spec
        .rulesets
        .into_iter()
        .map(|r| &*Box::leak(Box::new(build_ruleset(r, &reserved))))
        .collect();
    RulesTable {
        generated: leak_str(spec.generated),
        rulesets: Box::leak(rulesets.into_boxed_slice()),
        sections: sections_static,
        reserved,
        source: "",
    }
}

/// One validated [`RulesetSpec`] as an [`FdRuleset`] — what [`build`] does for every row of a
/// rules file, and what [`custom::compile`] does for one operator contest. The caller leaks it.
fn build_ruleset(r: RulesetSpec, reserved: &Reserved) -> FdRuleset {
    // ⚠️ Indexed, not `.get().unwrap_or(0)`: the validator has already proved all
    // three keys are present whenever this map is the live table. A relation-priced
    // contest writes `{}` here and the map is never read — a silent `0` would be a
    // per-mode-class table nobody declared.
    let points = if r.scoring.points_by_mode_class.is_empty() {
        ModePoints {
            ph: 0,
            cw: 0,
            dig: 0,
        }
    } else {
        ModePoints {
            ph: r.scoring.points_by_mode_class["PH"],
            cw: r.scoring.points_by_mode_class["CW"],
            dig: r.scoring.points_by_mode_class["DIG"],
        }
    };
    let power_tiers: &'static [u32] = Box::leak(r.scoring.power_tiers.into_boxed_slice());
    // The file's `model` string names a POST-multiplier profile; both
    // profiles also carry the claimed bonus menu, which is what the two
    // old `ScoringModel` arms each did implicitly by having the callers
    // add `bonus_points` afterwards.
    let post: &'static [PostMultiplier] = Box::leak(
        match r.scoring.model.as_str() {
            // ⭐ No post-multiplier at all — the state QSO parties. Not even
            // `Bonuses`: each of the four declares an empty bonus menu, and
            // the two that DO have bonuses (TNQP, TXQP) compute them from the
            // log rather than from a menu the operator ticks, which
            // `PostMultiplier::Bonuses` cannot express. Declaring the arm
            // anyway would read as "the bonuses are handled" when they are
            // deliberately omitted — see the seed's `_provenance`.
            "none" => vec![],
            "powered_multiplier" => vec![
                PostMultiplier::PowerTier { tiers: power_tiers },
                PostMultiplier::Bonuses,
            ],
            // Validated to be one of the three.
            _ => vec![
                PostMultiplier::Objectives {
                    at_submission: true,
                },
                PostMultiplier::Bonuses,
            ],
        }
        .into_boxed_slice(),
    );
    let multipliers: &'static [MultiplierRule] = Box::leak(
        r.scoring
            .multipliers
            .into_iter()
            .map(|m| MultiplierRule {
                id: leak_str(m.id),
                source: match m.source {
                    MultSourceSpec::Field { key, domain } => MultSource::Field {
                        key: leak_str(key),
                        // "" in the file means "the whole value,
                        // whatever arm it matched" — the same statement
                        // `None` makes in the type.
                        domain: (!domain.is_empty()).then(|| leak_str(domain) as &str),
                    },
                    MultSourceSpec::DxccEntity { wae: false } => MultSource::DxccEntity,
                    MultSourceSpec::DxccEntity { wae: true } => MultSource::WaeCountry,
                    MultSourceSpec::Prefix => MultSource::Prefix,
                },
                scope: match m.scope {
                    MultScopeSpec::PerLog => MultScope::PerLog,
                    MultScopeSpec::PerBand => MultScope::PerBand,
                    MultScopeSpec::PerMode => MultScope::PerMode,
                    MultScopeSpec::PerBandMode => MultScope::PerBandMode,
                },
                excluding: leak_keys(m.excluding),
                roles: leak_keys(m.roles),
                // 0 (and an absent key) is "no cap", the same statement ""
                // makes for a domain just above.
                cap: (m.cap > 0).then_some(m.cap),
            })
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    );
    // The three point tables the validator has already proved are mutually
    // exclusive: a populated `band_points` is the band-group-priced contest, a
    // populated `relation_points` the relation-priced one, and neither is the
    // per-mode-class map every earlier contest writes.
    let qso_points = if r.scoring.points_per_km {
        PointsRule::ByDistance
    } else if !r.scoring.band_points.is_empty() {
        PointsRule::ByBandGroup(Box::leak(
            r.scoring
                .band_points
                .into_iter()
                .map(|g| crate::contest::BandPoints {
                    bands: leak_keys(g.bands),
                    points: g.points,
                })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ))
    } else if r.scoring.relation_points.is_empty() {
        PointsRule::ByModeClass(points)
    } else {
        PointsRule::ByRelation(Box::leak(
            r.scoring
                .relation_points
                .into_iter()
                .map(|x| crate::contest::RelationPoints {
                    relation: match x.relation.as_str() {
                        "same_country" => crate::contest::Relation::SameCountry,
                        "within_north_america" => crate::contest::Relation::WithinNorthAmerica,
                        "different_continent" => crate::contest::Relation::DifferentContinent,
                        // Validated to be one of the four.
                        _ => crate::contest::Relation::SameContinent,
                    },
                    bands: leak_keys(x.bands),
                    points: x.points,
                })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ))
    };
    let scoring = crate::contest::Scoring {
        qso_points,
        multipliers,
        post,
    };
    let mut overrides: Vec<(u16, EventWindow)> = r
        .window
        .overrides
        .iter()
        .map(|(y, o)| {
            (
                y.parse::<u16>().expect("validated"),
                EventWindow {
                    start_unix: o.start_unix,
                    end_unix: o.end_unix,
                },
            )
        })
        .collect();
    overrides.sort_unstable_by_key(|(y, _)| *y);
    // Domains FIRST: the exchange's `enum` slots resolve against them,
    // and a reserved id resolves to the derived domain instead.
    let domains_built: &'static [&'static crate::contest::Domain] = Box::leak(
        r.domains
            .into_iter()
            .map(|d| {
                let values: Vec<(&'static str, &'static str)> = d
                    .values
                    .into_iter()
                    .map(|v| (leak_str(v.code) as &'static str, leak_str(v.label) as _))
                    .collect();
                &*Box::leak(Box::new(crate::contest::Domain {
                    id: leak_str(d.id),
                    adif: crate::contest::AdifTags {
                        // "" in the file means "no standard column this
                        // direction" — it becomes None here, which is
                        // the same statement in the type.
                        rcvd: leak_opt_tag(d.adif.rcvd),
                        sent: leak_opt_tag(d.adif.sent),
                    },
                    values: Box::leak(values.into_boxed_slice()),
                }))
            })
            .collect::<Vec<_>>()
            .into_boxed_slice(),
    );
    let exchange_built = build_exchange(r.exchange, domains_built, reserved);
    FdRuleset {
        event: leak_str(r.event),
        rules_year: r.rules_year,
        contest_id: leak_str(r.contest_id),
        scoring,
        bonuses: leak_bonuses(r.bonuses),
        bonus_stations: Box::leak(
            r.bonus_stations
                .into_iter()
                .map(|b| BonusStation {
                    call: leak_str(b.call),
                    points: b.points,
                })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
        domains: domains_built,
        exchange: exchange_built,
        dupe_rule: DupeRule {
            by_call: r.dupe.by_call,
            by_band: r.dupe.by_band,
            by_mode_class: r.dupe.by_mode_class,
            by_fields: leak_keys(r.dupe.by_fields),
            by_sent_fields: leak_keys(r.dupe.by_sent_fields),
            mode_class_groups: Box::leak(
                r.dupe
                    .mode_class_groups
                    .into_iter()
                    .map(leak_keys)
                    .collect::<Vec<_>>()
                    .into_boxed_slice(),
            ),
            // ⭐ EVERY CONTEST LOGS ITS DUPES, whatever the file says (the operator's
            // ruling, 2026-10-11: a dupe typed, answered or called is "logged marked as a
            // dupe for 0 points"). No shipped sponsor's rules say to remove
            // dupes; one that did would be refused here, by its event id.
            //
            // ⚠️ Decided in code, not in the file, for two reasons. A downloaded file
            // replaces the seed whole, and one written before the ruling would turn
            // refusal back on. And builds before this one read the same published file
            // and refuse on its `false`: a `true` there would change their behaviour
            // with no code to go with it, starting with a Field Day club board that
            // counts every row it replays as unique. So the file keeps what older builds
            // need, and this build does not read it (`DupeSpec::log_dupes`).
            log_dupes: true,
            satellite_is_a_band: r.dupe.satellite_is_a_band,
            fm_satellite_once: r.dupe.fm_satellite_once,
        },
        satellite_credit: r.scoring.satellite_credit,
        tempo_fd: r.tempo_fd,
        banned_modes: Box::leak(
            r.banned_modes
                .into_iter()
                .map(leak_str)
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
        objectives: leak_bonuses(r.objectives),
        objective_menu: leak_objectives(r.objective_menu),
        assistance: AssistancePolicy {
            spotting_allowed: r.assistance.spotting_allowed,
            cluster_allowed: r.assistance.cluster_allowed,
            assistance_note_key: leak_str(r.assistance.assistance_note_key),
            spots_rf_only: r.assistance.spots_rf_only,
            self_spot_allowed: r.assistance.self_spot_allowed,
        },
        enforcement: leak_str(r.enforcement),
        score_note_key: leak_str(r.score_note_key),
        transmitter_column: r.transmitter_column,
        cabrillo_columns: Box::leak(
            r.cabrillo
                .columns
                .into_iter()
                .map(|c| crate::contest::CabrilloColumn {
                    key: leak_str(c.key),
                    width: c.width,
                    blank: leak_str(c.blank),
                })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
        cabrillo_headers: leak_keys(r.cabrillo.headers),
        cabrillo_entry_headers: leak_keys(r.cabrillo.entry_headers),
        entry_classes: leak_keys(r.cabrillo.entry_classes),
        cabrillo_x_headers: Box::leak(
            r.cabrillo
                .x_headers
                .into_iter()
                .map(|(name, slot)| (leak_str(name), leak_str(slot)))
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
        cabrillo_power_categories: leak_keys(r.cabrillo.power_categories),
        cabrillo_transmitter_categories: leak_keys(r.cabrillo.transmitter_categories),
        cabrillo_overlay_categories: leak_keys(r.cabrillo.overlay_categories),
        cabrillo_address_headers: leak_keys(r.cabrillo.address),
        cabrillo_soapbox: r.cabrillo.soapbox,
        cabrillo_band_categories: leak_keys(r.cabrillo.band_categories),
        cabrillo_mode_category: leak_str(r.cabrillo.mode_category),
        cabrillo_mode_categories: leak_keys(r.cabrillo.mode_categories),
        cabrillo_multi_op_mode_category: leak_str(r.cabrillo.multi_op_mode_category),
        // The lines the Contest screen names: `required`'s, then the entrant's own.
        cabrillo_required: leak_keys(
            r.cabrillo
                .required
                .into_iter()
                .chain(r.cabrillo.entry_required)
                .collect(),
        ),
        cabrillo_location: Box::leak(
            r.cabrillo
                .location
                .into_iter()
                .map(|(from, to)| (leak_str(from), leak_str(to)))
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
        cabrillo_location_slot: leak_str(r.cabrillo.location_slot),
        cabrillo_location_setting: leak_str(r.cabrillo.location_setting),
        bands: leak_keys(r.bands),
        location_aliases: Box::leak(
            r.location_aliases
                .into_iter()
                .map(|(from, to)| (leak_str(from), leak_str(to)))
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
        window: WindowRule {
            month: r.window.month,
            weekend: match r.window.weekend.as_str() {
                "nth_full" => WeekendRule::NthFull(r.window.n),
                _ => WeekendRule::LastFull,
            },
            start_hour_utc: r.window.start_hour_utc,
            duration_hours: r.window.duration_hours,
            overrides: Box::leak(overrides.into_boxed_slice()),
            once: None,
            dates: r
                .window
                .dates
                .and_then(|d| dates::DateRule::parse(&d).expect("validated"))
                .map(|d| &*Box::leak(Box::new(d))),
        },
        custom: false,
        ft_activity: None,
        meta: build_meta(r.meta),
    }
}

fn build_meta(m: MetaSpec) -> ContestMeta {
    ContestMeta {
        name: leak_str(m.name),
        short: leak_str(m.short),
        badge: leak_str(m.badge),
        sponsor: leak_str(m.sponsor),
        group: leak_str(m.group),
        modes: leak_keys(m.modes),
        rules_url: leak_str(m.rules_url),
        submit: leak_str(m.submit),
        min_off_minutes: m.min_off_minutes,
        since_build: leak_str(m.since_build),
        domain_groups: Box::leak(
            m.domain_groups
                .into_iter()
                .map(|(domain, groups)| {
                    let groups: Vec<DomainGroup> = groups
                        .into_iter()
                        .map(|g| DomainGroup {
                            label: leak_str(g.label),
                            codes: leak_keys(g.codes),
                        })
                        .collect();
                    (leak_str(domain), &*Box::leak(groups.into_boxed_slice()))
                })
                .collect::<Vec<_>>()
                .into_boxed_slice(),
        ),
    }
}

// ---- Algorithmic event dates: the weekday-math interpreter (spec §2.3) -----

const SATURDAY: i64 = 6; // 0 = Sunday … 6 = Saturday

/// Saturdays of `month` whose Saturday+Sunday both fall within `[1, last_day]`.
fn full_weekend_saturdays(year: i64, month: u32, last_day: u32) -> Vec<u32> {
    (1..=last_day)
        .filter(|&d| d < last_day && weekday(days_from_civil(year, month, d)) == SATURDAY)
        .collect()
}

fn window(year: i64, month: u32, sat_day: u32, start_hour: u64, dur_secs: u64) -> EventWindow {
    let start = days_from_civil(year, month, sat_day) as u64 * 86_400 + start_hour * 3600;
    EventWindow {
        start_unix: start,
        end_unix: start + dur_secs,
    }
}

/// Weekday (0 = Sunday … 6 = Saturday) of a day count since the Unix epoch
/// (1970-01-01 was a Thursday).
fn weekday(days: i64) -> i64 {
    (days.rem_euclid(7) + 4) % 7
}

/// Days since 1970-01-01 for a civil UTC date (Howard Hinnant's algorithm;
/// mirrors `fieldday::unix_from_ymdhms` — no date crate needed).
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn days_in_month(y: i64, m: u32) -> u32 {
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    (days_from_civil(ny, nm, 1) - days_from_civil(y, m, 1)) as u32
}

/// Civil UTC year of a Unix timestamp (Hinnant's `civil_from_days`, year part).
fn civil_year_of_unix(unix: u64) -> u16 {
    let z = (unix / 86_400) as i64 + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }) as u16
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contest::ContestSession;
    use crate::fieldday::FieldDayLog;

    /// ⭐ **A moment belongs to the running whose day has begun** — a day, to the second,
    /// before the contest starts, and from then until the next running's day: the boundary
    /// the contest journal restore keeps a rehearsal out by. A January contest's early
    /// January belongs to the running of the year before.
    #[test]
    fn a_moment_belongs_to_the_running_whose_day_has_begun() {
        let ilqp = ruleset_by_id("ilqp", CURRENT_RULES_YEAR).expect("shipped");
        let start = ilqp.event_window(2026).start_unix;
        assert_eq!(start, 1_792_342_800, "2026-10-18T17:00:00Z");
        assert_eq!(
            ilqp.running_of(start - 86_400),
            2026,
            "its day begins 24 h before"
        );
        assert_eq!(
            ilqp.running_of(start - 86_400 - 1),
            2025,
            "a second before is the last running's"
        );
        assert_eq!(
            ilqp.running_of(start + 30 * 86_400),
            2026,
            "and the weeks after are this one's"
        );
        let wfd = ruleset_by_id("wfd", CURRENT_RULES_YEAR).expect("shipped");
        let start = wfd.event_window(2027).start_unix;
        assert_eq!(
            wfd.running_of(start - 86_400 - 3600),
            2026,
            "early January 2027 is 2026's"
        );
        assert_eq!(wfd.running_of(start), 2027);
    }

    /// The RTTY parser accepted `valid_section(t) || t == "MX" || t == "DX"`
    /// (rtty/seq.rs at 82eb3112). Batch 0 replaces that inline test with a domain
    /// membership test, so the domain must be EXACTLY that set — 85 sections plus
    /// the two literals a DX station sends — or a legal contact stops being loggable.
    #[test]
    fn the_fd_section_domain_is_the_85_sections_plus_mx_and_dx() {
        let d = fd_sections_domain();
        assert_eq!(d.id, "fd_sections");
        assert_eq!(d.values.len(), 87, "85 ARRL/RAC sections + MX + DX");
        for s in sections() {
            assert!(
                d.contains(s.code),
                "section {} missing from the domain",
                s.code
            );
        }
        assert!(d.contains("MX"));
        assert!(d.contains("DX"));
        // Same normalisation as valid_section, both directions.
        assert!(d.contains(" wi "));
        assert!(!d.contains("ZZ"));
        assert!(
            !valid_section("MX"),
            "MX is NOT a section — it is an FD extension"
        );
        // ⭐ **Both directions, and the sent side is a SOURCE CLAIM that was checked.**
        // Through batch 5 the sent half shipped absent because a grep of this tree
        // found `MY_ARRL_SECT` nowhere — but an absence from our code is not an
        // absence from ADIF. Batch 6 read the document: ADIF Specification V 3.1.7,
        // `https://adif.org/317/ADIF_317.htm`, "Released ADIF Version 3.1.7, updated
        // 2026-03-22", fetched and searched in full 2026-09-09. `MY_ARRL_SECT` is a
        // QSO field there — "the logging station's ARRL section" — with `MY_COUNTY`,
        // `MY_SECTION`, `MY_CLASS` and two invented names as the negative controls
        // that returned nothing.
        assert_eq!(d.adif.rcvd, Some("ARRL_SECT"));
        assert_eq!(d.adif.sent, Some("MY_ARRL_SECT"));
    }

    /// Build a log from `(call, mode-class)` pairs — distinct calls so nothing
    /// dupes; class/section are constant (irrelevant to the point math).
    fn log_with(contacts: &[(&str, &str)]) -> FieldDayLog {
        let mut log = FieldDayLog::new(
            "W9XYZ",
            ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI"),
            "20m",
        );
        for (i, (call, mode)) in contacts.iter().enumerate() {
            assert!(log.log_mode_at(call, "2A", "IL", mode, 0, 100 + i as u64));
        }
        log
    }

    #[test]
    fn sfd_pinned_score_10_qsos_x2_power_w1aw_bonus() {
        // 10 distinct QSOs: 4 phone (1 pt) + 3 CW + 3 DIG (2 pt) = 16 QSO pts.
        let log = log_with(&[
            ("PH1AA", "PH"),
            ("PH2AA", "PH"),
            ("PH3AA", "PH"),
            ("PH4AA", "PH"),
            ("CW1AA", "CW"),
            ("CW2AA", "CW"),
            ("CW3AA", "CW"),
            ("DG1AA", "DIG"),
            ("DG2AA", "DIG"),
            ("DG3AA", "DIG"),
        ]);
        assert_eq!(log.qso_count(), 10);
        let rs = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR);
        let (qso_pts, powered) = rs.scoring.qso_and_powered(log.score_rows(), 2);
        assert_eq!(qso_pts, 16, "4×1 + 6×2");
        assert_eq!(powered, 32, "16 QSO pts × ×2 power tier");
        let bonus = rs.bonus_points(&["w1aw-bulletin".to_string()]);
        assert_eq!(bonus, 100, "the W1AW-bulletin bonus");
        assert_eq!(powered + bonus, 132, "the score-board total");
    }

    #[test]
    fn wfd_scores_raw_qso_points_regardless_of_power() {
        // Winter FD is QSOs × (objectives+1); with no objective values in the
        // data the on-air total is RAW QSO points — no ARRL power multiplier,
        // even at the ×5 tier — and it flags multipliers-at-submission.
        let log = log_with(&[("K1ABC", "CW"), ("W1AW", "PH"), ("N0XYZ", "DIG")]);
        assert_eq!(log.qso_points(), 2 + 1 + 2);
        let rs = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR);
        let (qso_pts, powered) = rs.scoring.qso_and_powered(log.score_rows(), 5);
        assert_eq!((qso_pts, powered), (5, 5), "raw points, power tier ignored");
        assert!(
            rs.scoring.post.contains(&PostMultiplier::Objectives {
                at_submission: true
            }),
            "{:?}",
            rs.scoring.post
        );
        assert_eq!(rs.scoring.power_tiers(), None, "no on-air power multiplier");
    }

    #[test]
    fn tempo_fd_is_wfd_only() {
        assert!(
            ruleset(FdEvent::WinterFd, 2026).tempo_fd,
            "WFD is a Tempo FD event"
        );
        assert!(!ruleset(FdEvent::ArrlFd, 2026).tempo_fd, "SFD is not");
    }

    #[test]
    fn contest_ids_match_the_event() {
        assert_eq!(ruleset(FdEvent::ArrlFd, 2026).contest_id, "ARRL-FIELD-DAY");
        assert_eq!(ruleset(FdEvent::WinterFd, 2026).contest_id, "WFD");
        // The ruleset id must never drift from the export id.
        for e in [FdEvent::ArrlFd, FdEvent::WinterFd] {
            assert_eq!(ruleset(e, 2026).contest_id, e.contest_id());
        }
    }

    /// ⭐ **A bonus you EARN by working a station, not one you tick a box for.**
    ///
    /// The Illinois QSO Party, w9awe.org's own 2025 rules (read 2026-09-17):
    /// > *"NEW FOR 2025: BONUS STATIONS!! The sponsoring club of ILQP is the Western
    /// > Illinois ARC, which is authorized to use two callsigns: W9AWE (the historical
    /// > call) and W9OAB … any entrant contacting these stations will have a 100 point
    /// > bonus added to the final score. Total of 200 points possible."*
    ///
    /// Every bonus this build shipped before is CLAIMED — the operator ticks
    /// "W1AW bulletin copied" and nothing in the log says so. This one is in the log,
    /// which is why it is derived rather than offered: an entrant who worked both club
    /// calls and did not know there was a box to tick would submit a score 200 points
    /// light.
    #[test]
    fn a_bonus_station_scores_once_per_log_however_many_times_it_is_worked() {
        static ILQP: &[BonusStation] = &[
            BonusStation {
                call: "W9AWE",
                points: 100,
            },
            BonusStation {
                call: "W9OAB",
                points: 100,
            },
        ];
        let earned = |calls: &[&str]| bonus_station_points(ILQP, calls.iter().copied());
        assert_eq!(earned(&["K1ABC", "W9XYZ"]), 0, "neither club call worked");
        assert_eq!(earned(&["W9AWE"]), 100);
        assert_eq!(
            earned(&["W9AWE", "W9AWE", "W9AWE"]),
            100,
            "ONCE per log — three bands, three modes, one bonus"
        );
        assert_eq!(
            earned(&["W9OAB", "K1ABC", "W9AWE"]),
            200,
            "both, in any order"
        );
        // Case and whitespace are what any other callsign comparison ignores.
        assert_eq!(earned(&[" w9awe "]), 100);
        // ⭐ A PORTABLE club call still counts: the entrant worked that station. Matched
        // on the BASE call, the same rule the rest of the build matches callsigns by.
        assert_eq!(earned(&["W9AWE/M"]), 100);
        assert_eq!(earned(&["W9AWE/9", "W9OAB/P"]), 200);
        // …and a call that merely CONTAINS one is not it.
        assert_eq!(earned(&["W9AWES", "KW9AWE"]), 0);
        // POSITIVE CONTROL for the whole mechanism: a ruleset that declares no bonus
        // station — every contest but this one — earns nothing from the same log.
        assert_eq!(bonus_station_points(&[], ["W9AWE", "W9OAB"]), 0);
    }

    /// ⭐ **The four ways a declared bonus station can fail to fire**, each refused at
    /// load. A bonus that never fires is not a loud failure anywhere else: the entrant
    /// works the club call, sees no extra points, and has no reason to suspect the
    /// rules file rather than their own memory of the rules.
    #[test]
    fn a_bonus_station_that_could_never_fire_is_refused() {
        let with = |stations: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["bonus_stations"] = stations;
            parse_spec(&v.to_string())
        };
        let e = with(serde_json::json!([{"call": "w9awe", "points": 100}])).unwrap_err();
        assert!(e.contains("\"w9awe\"") && e.contains("uppercase"), "{e}");
        let e = with(serde_json::json!([{"call": "", "points": 100}])).unwrap_err();
        assert!(e.contains("uppercase"), "{e}");
        let e = with(serde_json::json!([{"call": "W9AWE/M", "points": 100}])).unwrap_err();
        assert!(e.contains("portable affix"), "{e}");
        let e = with(serde_json::json!([
            {"call": "W9AWE", "points": 100},
            {"call": "W9AWE", "points": 100},
        ]))
        .unwrap_err();
        assert!(e.contains("duplicate bonus station"), "{e}");
        let e = with(serde_json::json!([{"call": "W9AWE", "points": 0}])).unwrap_err();
        assert!(e.contains("0 points"), "{e}");
        // POSITIVE CONTROLS: ILQP's own pair loads, and so does the absent key every
        // shipped ruleset relies on.
        assert!(with(serde_json::json!([
            {"call": "W9AWE", "points": 100},
            {"call": "W9OAB", "points": 100},
        ]))
        .is_ok());
        assert!(with(serde_json::json!([])).is_ok());
        assert!(parse_spec(SEED).is_ok(), "the file that actually ships");
    }

    #[test]
    fn bonus_lookup_matches_the_old_table_semantics() {
        let rs = ruleset(FdEvent::ArrlFd, 2026);
        assert_eq!(rs.bonus("w1aw-bulletin"), Some(100));
        assert_eq!(rs.bonus("web-submission"), Some(50));
        assert_eq!(rs.bonus("not-a-bonus"), None, "unknown id scores nothing");
        assert_eq!(
            rs.bonus_points(&[
                "w1aw-bulletin".into(),
                "web-submission".into(),
                "junk".into()
            ]),
            150,
        );
        // 16 since 2026-09-22: rule 7.3.8's satellite bonus joined the fifteen. 19 since
        // 2026-10-14: the GOTA coach (7.3.13.2), message handling (7.3.6) and site
        // responsibilities (7.3.18) joined them.
        assert_eq!(rs.bonuses.len(), 19, "the full ARRL bonus menu");
    }

    /// The value of one ARRL Field Day bonus for a claim, by id.
    fn arrl_bonus(id: &str, claimed: bool, count: Option<u32>, class: &str, gota: u32) -> u32 {
        let rs = ruleset(FdEvent::ArrlFd, 2026);
        let b = rs
            .bonuses
            .iter()
            .find(|b| b.id == id)
            .expect("the seed has it");
        let ids = if claimed {
            vec![id.to_string()]
        } else {
            Vec::new()
        };
        let counts: BTreeMap<String, u32> =
            count.map(|n| (id.to_string(), n)).into_iter().collect();
        let claim = BonusClaim {
            claimed: &ids,
            counts: &counts,
            class,
        };
        rs.bonus_value(b, claim, gota)
    }

    /// ⭐ ARRL 7.3.1: *"100 points per transmitter classification if all contacts are made
    /// only using an emergency power source up to a total of 20 transmitters (maximum 2,000
    /// points)."* The count is the operator's: 0, 1, the limit and one past it.
    #[test]
    fn emergency_power_is_100_per_transmitter_up_to_20() {
        let v = |n| arrl_bonus("emergency-power", true, Some(n), "3A", 0);
        assert_eq!([v(0), v(1), v(3), v(20), v(21)], [0, 100, 300, 2000, 2000]);
        // A box ticked before the count existed is one transmitter, as it always scored.
        assert_eq!(arrl_bonus("emergency-power", true, None, "3A", 0), 100);
        // A count with the box not ticked claims nothing.
        assert_eq!(arrl_bonus("emergency-power", false, Some(3), "3A", 0), 0);
    }

    /// ⭐ ARRL 7.3.15.1: *"A 20-point bonus (maximum of 100) … for each participant age 18 or
    /// younger"*; 7.3.15.2: a Class B station, *"maximum of 40 points"*.
    #[test]
    fn youth_is_20_per_participant_up_to_100_and_40_at_class_b() {
        let a = |n| arrl_bonus("youth", true, Some(n), "3A", 0);
        assert_eq!([a(0), a(1), a(5), a(6)], [0, 20, 100, 100]);
        let b = |n| arrl_bonus("youth", true, Some(n), "2B", 0);
        assert_eq!([b(0), b(1), b(2), b(3)], [0, 20, 40, 40]);
        // The class letter only, whatever the case or spacing.
        assert_eq!(arrl_bonus("youth", true, Some(5), " 1b ", 0), 40);
        assert_eq!(
            arrl_bonus("youth", true, Some(5), "", 0),
            100,
            "no class: the general limit"
        );
    }

    /// ⭐ ARRL 7.3.6: *"10 points for each formal message … up to a maximum of 100 points
    /// (ten messages)."*
    #[test]
    fn message_handling_is_10_per_message_up_to_100() {
        let v = |n| arrl_bonus("message-handling", true, Some(n), "3A", 0);
        assert_eq!([v(0), v(1), v(10), v(11)], [0, 10, 100, 100]);
    }

    /// ⭐ ARRL 7.3.13.1: *"Any successfully completed contacts made by an operator at the GOTA
    /// station are worth five (5) bonus points … There is no limit"*. Counted from the log, so
    /// neither the box nor a typed count moves it.
    #[test]
    fn gota_is_5_per_gota_contact_from_the_log_with_no_limit() {
        let v = |n| arrl_bonus("gota", false, None, "3A", n);
        assert_eq!([v(0), v(1), v(400), v(401)], [0, 5, 2000, 2005]);
        assert_eq!(
            arrl_bonus("gota", true, Some(50), "3A", 2),
            10,
            "the log's count, not a typed one"
        );
    }

    /// ⭐ The two new one-box bonuses: the GOTA coach (7.3.13.2, *"a single 100-point
    /// bonus"*) and site responsibilities (7.3.18, *"A 50-point bonus"*). A count typed
    /// beside a one-box bonus changes nothing.
    #[test]
    fn the_gota_coach_and_site_responsibilities_are_one_box_each() {
        for (id, pts) in [("gota-coach", 100), ("site-responsibilities", 50)] {
            assert_eq!(arrl_bonus(id, false, None, "3A", 0), 0, "{id} unclaimed");
            assert_eq!(arrl_bonus(id, true, None, "3A", 0), pts, "{id}");
            assert_eq!(
                arrl_bonus(id, true, Some(4), "3A", 0),
                pts,
                "{id} with a count"
            );
        }
    }

    /// The menu's total is the sum of its bonuses: 3 transmitters on emergency power, 2
    /// youth, 4 messages, the W1AW bulletin, and 12 GOTA contacts, at Class A.
    #[test]
    fn the_claimed_menu_adds_each_bonus_once_at_its_value() {
        let rs = ruleset(FdEvent::ArrlFd, 2026);
        let ids: Vec<String> = [
            "emergency-power",
            "youth",
            "message-handling",
            "w1aw-bulletin",
        ]
        .map(String::from)
        .to_vec();
        let counts: BTreeMap<String, u32> = [
            ("emergency-power", 3),
            ("youth", 2),
            ("message-handling", 4),
        ]
        .map(|(k, v)| (k.to_string(), v))
        .into_iter()
        .collect();
        let claim = BonusClaim {
            claimed: &ids,
            counts: &counts,
            class: "3A",
        };
        assert_eq!(rs.claimed_bonus_points(claim, 12), 300 + 40 + 40 + 100 + 60);
    }

    /// A file that sets a limit without a per-unit value describes a bonus nothing would
    /// score, and a class limit names a class by its one letter.
    #[test]
    fn a_per_unit_key_without_per_unit_or_a_bad_class_letter_is_refused() {
        let with = |edit: &dyn Fn(&mut serde_json::Value)| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            let menu = v["rulesets"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|r| r["event"] == "arrlfd")
                .unwrap();
            edit(&mut menu["bonuses"][1]);
            parse_spec(&v.to_string())
        };
        assert!(with(&|_| {}).is_ok(), "control: the seed loads");
        let err = with(&|b| b["max_units"] = serde_json::json!(3)).unwrap_err();
        assert!(err.contains("without per_unit"), "{err}");
        let err = with(&|b| {
            b["per_unit"] = serde_json::json!(5);
            b["class_max_units"] = serde_json::json!({"3B": 2});
        })
        .unwrap_err();
        assert!(err.contains("not one uppercase letter"), "{err}");
        assert!(with(&|b| b["counted_from"] = serde_json::json!("a_later_source")).is_err());
    }

    #[test]
    fn arrl_sections_are_complete_and_unique() {
        use std::collections::HashSet;
        // 71 US ARRL sections + 14 RAC = the full 85-section universe.
        assert_eq!(sections().len(), 85, "the ARRL/RAC section master list");
        // No duplicate codes (a copy-paste slip would double-count a section).
        let codes: HashSet<&str> = sections().iter().map(|s| s.code).collect();
        assert_eq!(codes.len(), sections().len(), "section codes are unique");
        // Codes are stored canonically (uppercase, non-empty) and every section
        // names a division so the board can group it.
        for s in sections() {
            assert!(!s.code.is_empty() && s.code == s.code.to_ascii_uppercase());
            assert!(!s.name.is_empty() && !s.division.is_empty(), "{}", s.code);
        }
        // Spot-check the tricky split-state + RAC entries the spec calls out.
        for code in [
            "EMA", "WMA", "STX", "NTX", "WTX", "SDG", "ORG", "SCV", "NNY", "GH", "TER", "NB", "NS",
            "PE",
        ] {
            assert!(codes.contains(code), "missing section {code}");
        }
    }

    /// `key: 'value'` from a one-object-per-line TS table row (quote-splitting,
    /// the settings.rs RadioProfilePatch-guard tolerance — comments and
    /// non-matching lines simply miss).
    fn ts_str_field<'a>(line: &'a str, key: &str) -> Option<&'a str> {
        let pat = format!("{key}: '");
        let i = line.find(&pat)?;
        let rest = &line[i + pat.len()..];
        let end = rest.find('\'')?;
        Some(&rest[..end])
    }

    /// `key: <digits>` from the same row shape.
    fn ts_num_field(line: &str, key: &str) -> Option<u32> {
        let pat = format!("{key}:");
        let i = line.find(&pat)?;
        let digits: String = line[i + pat.len()..]
            .trim_start()
            .chars()
            .take_while(char::is_ascii_digit)
            .collect();
        digits.parse().ok()
    }

    /// CROSS-LANGUAGE SYNC GUARD (the settings.rs RadioProfilePatch idiom): the
    /// UI hand-mirrors the section universe in ui/src/features/arrlSections.ts
    /// so the worked-sections board renders without a backend round-trip. The
    /// two lists had no guard — a section respelled, moved, added or dropped on
    /// one side would silently desynchronize the board from setup validation
    /// and scoring. This reads the TS source itself and compares codes, names,
    /// divisions, ORDER (the board layout contract — arrlSections.ts preserves
    /// the seed ordering by stated intent) and the division grouping, in both
    /// directions, naming the drifted entry. Compares against [`sections`] =
    /// the BUNDLED SEED (the TS mirror is the offline fallback universe).
    #[test]
    fn the_typescript_section_mirror_matches_arrl_sections_exactly() {
        let ts_src = include_str!("../../../ui/src/features/arrlSections.ts");
        // Section rows are one object per line: { code: 'DE', name: 'Delaware',
        // division: 'Atlantic' }. The per-division block headers carry a
        // `division:` but no `code:`, so keying on `code:` skips them.
        let ts: Vec<(&str, &str, &str)> = ts_src
            .lines()
            .map(str::trim)
            .filter(|l| !l.starts_with("//") && !l.starts_with('*') && !l.starts_with("/*"))
            .filter_map(|l| {
                Some((
                    ts_str_field(l, "code")?,
                    ts_str_field(l, "name")?,
                    ts_str_field(l, "division")?,
                ))
            })
            .collect();

        // A parser that found nothing would pass every compare below it.
        assert!(
            ts.len() > 50,
            "parsed only {} section rows out of arrlSections.ts — the parser is \
             broken, not the mirror",
            ts.len()
        );

        // Both directions by code first, so a missing entry is NAMED rather
        // than surfacing as a count mismatch.
        let rust_codes: Vec<&str> = sections().iter().map(|s| s.code).collect();
        let ts_codes: Vec<&str> = ts.iter().map(|r| r.0).collect();
        let missing_in_ts: Vec<&&str> = rust_codes
            .iter()
            .filter(|c| !ts_codes.contains(c))
            .collect();
        assert!(
            missing_in_ts.is_empty(),
            "section(s) {missing_in_ts:?} exist in the seed's sections but NOT in \
             ui/src/features/arrlSections.ts — the board can never show them worked"
        );
        let missing_in_rust: Vec<&&str> = ts_codes
            .iter()
            .filter(|c| !rust_codes.contains(c))
            .collect();
        assert!(
            missing_in_rust.is_empty(),
            "section(s) {missing_in_rust:?} exist in ui/src/features/arrlSections.ts \
             but NOT in the seed's sections — the board shows a section \
             valid_section() rejects"
        );
        assert_eq!(ts.len(), 85, "85 = 71 US ARRL + 14 RAC, both sides");

        // Same entry at every index: order (the board layout), name and
        // division per code.
        for (i, (rust, ts_row)) in sections().iter().zip(&ts).enumerate() {
            assert_eq!(
                (rust.code, rust.name, rust.division),
                *ts_row,
                "section #{i} diverged between the seed's sections and \
                 arrlSections.ts (same-order is the board layout contract)"
            );
        }

        // Division grouping order (first occurrence) matches — redundant with
        // the per-index compare above, but it names a GROUPING drift as such.
        let mut rust_divs: Vec<&str> = Vec::new();
        for s in sections() {
            if !rust_divs.contains(&s.division) {
                rust_divs.push(s.division);
            }
        }
        let mut ts_divs: Vec<&str> = Vec::new();
        for (_, _, d) in &ts {
            if !ts_divs.contains(d) {
                ts_divs.push(d);
            }
        }
        assert_eq!(
            rust_divs, ts_divs,
            "the division block order drifted between the two lists"
        );
    }

    /// SAME GUARD for the RETIRED list: [`RETIRED_SECTIONS`] vs `RETIRED_SECTIONS`
    /// in ui/src/features/arrlSections.ts.
    ///
    /// The two halves say the same thing to the operator at two different moments —
    /// the Settings picker explains a stored `MAR` while they are looking at the
    /// field, and `Engine::set_mode` explains it again if they try to operate
    /// anyway. Drift here is a section named one thing in Settings and another in
    /// the refusal, or a successor offered on one screen and not the other. Reads
    /// the TS source itself, both directions, naming the entry that moved.
    #[test]
    fn the_typescript_retired_section_mirror_matches_rust_exactly() {
        let ts_src = include_str!("../../../ui/src/features/arrlSections.ts");
        // Rows are one per line: `MAR: { name: 'Maritime', successors: ['NB', 'NS', 'PE'] },`
        // Keying on `successors: [` skips the doc comment and every other declaration
        // in the file (the section table's rows carry `code:`, not `successors:`).
        let ts: Vec<(String, String, Vec<String>)> = ts_src
            .lines()
            .filter(|l| l.contains("successors: ["))
            .map(|l| {
                let code = l.trim().split(':').next().unwrap().trim().to_string();
                let name = ts_str_field(l, "name").expect("row names the section");
                let list = {
                    let i = l.find("successors: [").unwrap() + "successors: [".len();
                    let rest = &l[i..];
                    let end = rest.find(']').expect("the successor list closes");
                    rest[..end]
                        .split(',')
                        .map(|s| s.trim().trim_matches('\'').to_string())
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                };
                (code, name.to_string(), list)
            })
            .collect();
        assert_eq!(
            ts.len(),
            RETIRED_SECTIONS.len(),
            "the retired-section tables are different sizes — TS has {:?}, Rust has {:?}",
            ts.iter().map(|(c, _, _)| c).collect::<Vec<_>>(),
            RETIRED_SECTIONS.iter().map(|r| r.code).collect::<Vec<_>>()
        );
        // The control: the parse must actually have found rows, or every compare
        // below is vacuous.
        assert!(!ts.is_empty(), "parsed no rows out of arrlSections.ts");
        for (code, name, successors) in &ts {
            let rust = RETIRED_SECTIONS
                .iter()
                .find(|r| r.code == code)
                .unwrap_or_else(|| panic!("arrlSections.ts retires {code}, Rust does not"));
            assert_eq!(rust.name, name, "{code}: the section's name drifted");
            assert_eq!(
                rust.successors, successors,
                "{code}: the replacement codes drifted"
            );
        }
    }

    /// ⭐ **THE SATELLITE BONUS IS ON THE ARRL MENU** — rule 7.3.8: *"100 bonus points
    /// for successfully completing at least one QSO via an amateur radio satellite
    /// during the Field Day period."*
    ///
    /// It is a box the operator TICKS, like the other fifteen, because that is what a
    /// Field Day bonus is on this sponsor's summary sheet — ARRL claims none of them
    /// from a log, and Nexus models the two kinds apart ([`Bonus`] is ticked,
    /// [`BonusStation`] is earned from the rows).
    ///
    /// ⚠️ **Asserted by VALUE, not by presence.** A bonus that existed at the wrong
    /// points silently mis-scores a submitted entry, and a menu entry that scored
    /// nothing would pass a "the id is there" check.
    #[test]
    fn the_arrl_menu_carries_the_satellite_bonus_at_its_own_points() {
        let rs = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR);
        assert_eq!(
            rs.bonus("satellite"),
            Some(100),
            "ARRL 7.3.8's satellite bonus is not on the menu, or is not worth 100"
        );
        // …and it reaches a claimed score, which is the only thing the operator sees.
        assert_eq!(rs.bonus_points(&["satellite".to_string()]), 100);
        // Winter Field Day runs its own objectives and is NOT given ARRL's bonus.
        assert_eq!(
            ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR).bonus("satellite"),
            None,
            "ARRL's satellite bonus leaked into Winter Field Day's menu"
        );
    }

    /// `key: ['a', 'b']` from the same row shape — the quoted items of a one-line array.
    fn ts_list_field<'a>(line: &'a str, key: &str) -> Option<Vec<&'a str>> {
        let pat = format!("{key}: [");
        let i = line.find(&pat)?;
        let rest = &line[i + pat.len()..];
        let body = &rest[..rest.find(']')?];
        Some(
            body.split(',')
                .map(|item| item.trim().trim_matches('\''))
                .filter(|item| !item.is_empty())
                .collect(),
        )
    }

    /// The first way the TS objectives table differs from `menu`, or `None` when it matches
    /// row for row: id, label, multiplier and `implies`, in order.
    fn objectives_mirror_drift(ts_src: &str, menu: &[Objective]) -> Option<String> {
        let head = "export const WFD_OBJECTIVES";
        let Some(start) = ts_src.find(head) else {
            return Some(format!("no `{head}` in the TS file"));
        };
        let body = &ts_src[start..];
        let Some(open) = body.find("= [") else {
            return Some("the table has no initializer".into());
        };
        let body = &body[open + 3..];
        let body = &body[..body.find("\n]").unwrap_or(body.len())];
        let rows: Vec<(&str, &str, u32, Vec<&str>)> = body
            .lines()
            .filter_map(|l| {
                Some((
                    ts_str_field(l, "id")?,
                    ts_str_field(l, "label")?,
                    ts_num_field(l, "multiplier")?,
                    ts_list_field(l, "implies")?,
                ))
            })
            .collect();
        if rows.len() != menu.len() {
            return Some(format!(
                "{} TS rows for {} objectives on the menu",
                rows.len(),
                menu.len()
            ));
        }
        for (i, (row, o)) in rows.iter().zip(menu).enumerate() {
            let want = (o.id, o.label, o.multiplier, o.implies.to_vec());
            if *row != want {
                return Some(format!("objective #{i}: TS {row:?}, seed {want:?}"));
            }
        }
        None
    }

    /// ⭐ THE OBJECTIVES MIRROR: `ui/src/features/wfdObjectives.ts` against the seed's WFD
    /// `objective_menu`. The checklist ticks ids from the TS table and the score multiplies
    /// by the seed's, so an id, a multiplier or an `implies` that differs is a box that
    /// scores something other than what it says. The labels are compared as well: both sides
    /// carry the sponsor's worksheet names verbatim (2027 rules, p.11).
    #[test]
    fn the_typescript_objectives_mirror_matches_the_seed() {
        let ts_src = include_str!("../../../ui/src/features/wfdObjectives.ts");
        let menu = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR).objective_menu;
        assert_eq!(objectives_mirror_drift(ts_src, menu), None);
        assert_eq!(menu.len(), 13, "the sponsor's thirteen, both sides");
        // POSITIVE CONTROL: a copy with QRP's ×4 changed is drift, so the `None` above is the
        // two tables agreeing and not a parser that read nothing.
        let drifted = ts_src.replacen("multiplier: 4", "multiplier: 5", 1);
        assert_ne!(drifted, ts_src, "the control changed nothing");
        assert!(
            objectives_mirror_drift(&drifted, menu).is_some(),
            "a drifted multiplier went unnoticed"
        );
    }

    /// SAME GUARD for the hand-mirrored bonus menu: the seed's bonus menu vs
    /// the `FD_BONUSES` table in ui/src/components/ContestView.tsx. Ids and
    /// points only — the LABELS deliberately differ (the seed labels are the
    /// moved tuple-table strings; the TS labels are the invariant display
    /// strings the checklist renders), so comparing them would pin an
    /// intentional difference, not catch drift. A points or id drift is the
    /// one that mis-scores a claimed bonus.
    #[test]
    fn the_typescript_bonus_mirror_matches_fd_bonuses_exactly() {
        let bonuses = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR).bonuses;
        let ts_src = include_str!("../../../ui/src/components/ContestView.tsx");
        // Pull just the FD_BONUSES table body (the file declares other objects).
        let head = "export const FD_BONUSES";
        let start = ts_src
            .find(head)
            .expect("ContestView.tsx declares FD_BONUSES");
        // Slice from the initializer's `= [`, not the declaration (whose
        // `FdBonus[]` type annotation carries the file's first `]`).
        let body = &ts_src[start..];
        let open = body.find("= [").expect("the table has an initializer");
        let body = &body[open + 3..];
        let end = body.find(']').expect("the table is closed");
        let body = &body[..end];

        let ts: Vec<(&str, u32)> = body
            .lines()
            .filter_map(|l| Some((ts_str_field(l, "id")?, ts_num_field(l, "points")?)))
            .collect();
        // The per-unit half of each row, which the checklist scores by: per unit, the limit,
        // the class limit as written, and whether the club log counts it.
        let ts_units: Vec<(u32, u32, bool, bool)> = body
            .lines()
            .filter(|l| ts_str_field(l, "id").is_some())
            .map(|l| {
                (
                    ts_num_field(l, "perUnit").unwrap_or(0),
                    ts_num_field(l, "maxUnits").unwrap_or(0),
                    l.contains("classMaxUnits: { B: 2 }"),
                    l.contains("fromLog: true"),
                )
            })
            .collect();
        assert!(
            ts.len() > 10,
            "parsed only {} bonus rows out of ContestView.tsx — the parser is \
             broken, not the mirror",
            ts.len()
        );

        let rust_ids: Vec<&str> = bonuses.iter().map(|b| b.id).collect();
        let ts_ids: Vec<&str> = ts.iter().map(|r| r.0).collect();
        let missing_in_ts: Vec<&&str> = rust_ids.iter().filter(|c| !ts_ids.contains(c)).collect();
        assert!(
            missing_in_ts.is_empty(),
            "bonus id(s) {missing_in_ts:?} exist in the seed's bonus menu but NOT in \
             ContestView.tsx — the checklist can never claim them"
        );
        let missing_in_rust: Vec<&&str> = ts_ids.iter().filter(|c| !rust_ids.contains(c)).collect();
        assert!(
            missing_in_rust.is_empty(),
            "bonus id(s) {missing_in_rust:?} exist in ContestView.tsx but NOT in \
             the seed's bonus menu — a claimed checkbox that scores nothing"
        );
        assert_eq!(ts.len(), 19, "the full ARRL bonus menu, both sides");
        for (i, (rust, ts_row)) in bonuses.iter().zip(&ts).enumerate() {
            assert_eq!(
                (rust.id, rust.points),
                *ts_row,
                "bonus #{i} diverged (id or points) between the seed's bonus menu \
                 and ContestView.tsx"
            );
        }
        for (i, (rust, ts_row)) in bonuses.iter().zip(&ts_units).enumerate() {
            assert_eq!(
                (
                    rust.per_unit,
                    rust.max_units,
                    rust.class_max_units == [("B", 2)],
                    rust.counted_from == BonusCount::GotaContacts,
                ),
                *ts_row,
                "bonus #{i} ({}) diverged (per unit, limit, class limit or count source) \
                 between the seed's bonus menu and ContestView.tsx",
                rust.id
            );
        }
    }

    #[test]
    fn valid_section_accepts_known_case_insensitively_and_rejects_junk() {
        assert!(valid_section("WI"));
        assert!(valid_section("wi"), "case-insensitive");
        assert!(valid_section("  eMa "), "trims + case-insensitive");
        assert!(valid_section("ONS"), "a RAC section");
        assert!(!valid_section("ZZ"), "not a section");
        assert!(!valid_section(""), "empty is not a section");
        assert!(!valid_section("WISCONSIN"), "the name is not the code");
    }

    #[test]
    fn event_windows_are_algorithmic_and_dodge_the_feb_spill() {
        // 4th full weekend of June 2026 = the 27th (Sat) at 1800Z.
        assert_eq!(full_weekend_saturdays(2026, 6, 30), vec![6, 13, 20, 27]);
        let sfd = ruleset(FdEvent::ArrlFd, 2026).event_window(2026);
        assert_eq!(sfd.start_unix % 86_400, 18 * 3600, "1800Z start");
        assert_eq!(
            sfd.start_unix,
            days_from_civil(2026, 6, 27) as u64 * 86_400 + 18 * 3600,
            "June 27 2026"
        );
        assert_eq!(
            sfd.end_unix - sfd.start_unix,
            27 * 3600,
            "27-hour SFD period"
        );
        // 4th FULL weekend of January 2026 = the 24th; the 31st is no full weekend (its
        // Sunday spills into February).
        assert_eq!(full_weekend_saturdays(2026, 1, 31), vec![3, 10, 17, 24]);
        let wfd = ruleset(FdEvent::WinterFd, 2026).event_window(2026);
        assert_eq!(wfd.start_unix % 86_400, 16 * 3600, "1600Z start");
        assert_eq!(
            wfd.start_unix,
            days_from_civil(2026, 1, 24) as u64 * 86_400 + 16 * 3600,
            "January 24 2026 — the Feb-spill correction"
        );
        // WFD is a 30-HOUR event (1600Z Sat → 21:59Z Sun); the old 24 h window
        // dropped the final six hours. Exclusive 2200Z Sunday end = 21:59 close.
        assert_eq!(
            wfd.end_unix - wfd.start_unix,
            30 * 3600,
            "30-hour WFD period"
        );
        assert_eq!(wfd.end_unix % 86_400, 22 * 3600, "2200Z Sunday end");
    }

    /// ⭐ **Winter Field Day is the FOURTH full weekend of January**, the sponsor's own
    /// statement for 2027 (winterfieldday.org rules, read 2026-10-08): *"Winter Field Day is
    /// held the 4th full weekend in January. For 2027, it will be held on January 23rd and
    /// 24th."* The 2025 rules said *"the last full weekend in January"*, and the two readings
    /// part in any January with five full weekends: 2027 is the first since that wording
    /// changed, when the last full weekend (30–31) would put the countdown, the spectator
    /// board's hourly chart and every "starts in" a week late. 2028 parts again (22 against
    /// 29). The other years pin the same rule where the two agree.
    #[test]
    fn winter_field_day_is_the_fourth_full_weekend_of_january() {
        let wfd = ruleset(FdEvent::WinterFd, 2026);
        for (year, saturday) in [
            (2026, 24),
            (2027, 23),
            (2028, 22),
            (2029, 27),
            (2030, 26),
            (2031, 25),
            (2032, 24),
            (2033, 22),
        ] {
            let w = wfd.event_window(year);
            assert_eq!(
                w.start_unix,
                days_from_civil(year as i64, 1, saturday) as u64 * 86_400 + 16 * 3600,
                "WFD {year} starts 1600Z Saturday 1/{saturday}"
            );
            assert_eq!(
                w.end_unix - w.start_unix,
                30 * 3600,
                "WFD {year} runs 30 hours"
            );
        }
    }

    #[test]
    fn next_or_running_returns_the_running_window_then_rolls_the_year() {
        let wfd = ruleset(FdEvent::WinterFd, 2026);
        let w26 = wfd.event_window(2026);
        // Before the event: this year's window.
        assert_eq!(wfd.next_or_running(w26.start_unix - 86_400), w26);
        // INSIDE the final six hours (the slice the 24 h TS math dropped):
        // still the running window, not next January's.
        assert_eq!(wfd.next_or_running(w26.end_unix - 3600), w26);
        // After the end: next year's.
        assert_eq!(wfd.next_or_running(w26.end_unix), wfd.event_window(2027));
        // Same shape for SFD, whose gap to next year crosses the new year.
        let sfd = ruleset(FdEvent::ArrlFd, 2026);
        let s26 = sfd.event_window(2026);
        assert_eq!(sfd.next_or_running(s26.end_unix - 1), s26);
        assert_eq!(sfd.next_or_running(s26.end_unix), sfd.event_window(2027));
    }

    #[test]
    fn sent_settings_names_what_each_contest_sends_and_nothing_else() {
        let sent = |id: &str| {
            ruleset_by_id(id, CURRENT_RULES_YEAR)
                .unwrap()
                .sent_settings()
        };
        assert_eq!(sent("arrlfd"), vec!["fd_class", "fd_section"]);
        assert_eq!(sent("wfd"), vec!["fd_class", "fd_section"]);
        // A QSO party's QTH is a derivation: county in state, state outside it.
        assert_eq!(
            sent("ilqp"),
            vec!["contest_qth_county", "contest_qth_state"]
        );
        assert_eq!(sent("cqww_cw"), vec!["contest_cq_zone"]);
        // ARRL VHF sends the grid and heads its file with the ARRL section (LOCATION).
        assert_eq!(sent("arrlvhf_jun"), vec!["mygrid", "fd_section"]);
        // ⭐ A QTH with no in-state role sends the state alone: the county is sent only by a
        // QSO party's in-state station, so a contest without one never asks for it. The ARRL
        // RTTY Roundup's W/VE station sends its state or province (Special Rules 4.2.1), and its
        // DX station a serial, which no setting holds.
        // The Roundup sends the state and heads its file with the ARRL section (LOCATION).
        assert_eq!(sent("arrlrtty"), vec!["contest_qth_state", "fd_section"]);
        assert_eq!(
            sent("cqww_rtty"),
            vec!["contest_cq_zone", "contest_qth_state"]
        );
        // Sweepstakes sends a serial, its precedence (the four category axes), its call, its check
        // and its section.
        let ss = sent("arrlss_cw");
        for name in [
            "contest_category_operator",
            "contest_category_power",
            "contest_category_assisted",
            "contest_category_station",
            "mycall",
            "contest_check",
            "fd_section",
        ] {
            assert!(ss.contains(&name), "{name} missing from {ss:?}");
        }
        assert!(!ss.contains(&"fd_class"), "{ss:?}");
        // Each name once, and every one a setting this build can supply.
        let mut seen = ss.clone();
        seen.dedup();
        assert_eq!(seen.len(), ss.len());
        assert!(ss.iter().all(|n| SENT_SLOT_SETTINGS.contains(n)));
    }

    #[test]
    fn ruleset_ids_lists_every_contest_the_table_holds_once() {
        let ids = ruleset_ids();
        for id in [
            "arrlfd",
            "wfd",
            "ilqp",
            "nyqp",
            "cqww_rtty",
            "arrlvhf_sep",
            "arrlss_ssb",
            "arrlrtty",
            "arrl10",
        ] {
            assert_eq!(
                ids.iter().filter(|i| **i == id).count(),
                1,
                "{id} in {ids:?}"
            );
        }
        assert_eq!(ids.len(), 23, "{ids:?}");
    }

    #[test]
    fn civil_year_of_unix_matches_known_dates() {
        // 2026-01-01 00:00:00 UTC and 2025-12-31 23:59:59 UTC straddle the year.
        let jan1_2026 = days_from_civil(2026, 1, 1) as u64 * 86_400;
        assert_eq!(civil_year_of_unix(jan1_2026), 2026);
        assert_eq!(civil_year_of_unix(jan1_2026 - 1), 2025);
        assert_eq!(civil_year_of_unix(0), 1970);
    }

    #[test]
    fn a_window_override_beats_the_algorithmic_rule() {
        // Build (leak) a throwaway table whose SFD carries a 2027 override —
        // never touches the global TABLE (D7: install itself is integration-
        // tested in its own process).
        let mut spec: serde_json::Value = serde_json::from_str(SEED).unwrap();
        spec["rulesets"][0]["window"]["overrides"]["2027"] =
            serde_json::json!({ "start_unix": 1_000_000, "end_unix": 2_000_000 });
        let t = build(parse_spec(&spec.to_string()).expect("override spec validates"));
        let sfd = t
            .rulesets
            .iter()
            .find(|r| r.event == FdEvent::ArrlFd.code())
            .unwrap();
        assert_eq!(
            sfd.event_window(2027),
            EventWindow {
                start_unix: 1_000_000,
                end_unix: 2_000_000
            },
            "the override wins for its year"
        );
        // Other years still come from the rule.
        assert_eq!(sfd.event_window(2026).start_unix % 86_400, 18 * 3600);
    }

    /// ⭐ **`window.dates` is what a contest goes by**, a one-year correction still wins, and a
    /// form of a later build leaves the plain weekend in charge. ARRL 160 m, 2026: Friday
    /// 4 December 2200 UTC to Sunday 1559 (arrl.org/contest-calendar, read 2026-12-31).
    #[test]
    fn a_contest_goes_by_its_dates_and_an_unknown_form_by_its_weekend() {
        let contest = |window: serde_json::Value| {
            let mut spec: serde_json::Value = serde_json::from_str(SEED).unwrap();
            spec["rulesets"][0]["window"] = window;
            build(parse_spec(&spec.to_string()).expect("validates")).rulesets[0]
        };
        let friday = 1_796_421_600; // 2026-12-04T22:00:00Z
        let window = |dates: serde_json::Value| {
            serde_json::json!({ "month": 12, "weekend": "nth_full", "n": 1, "start_hour_utc": 0,
                "duration_hours": 40, "overrides": { "2027": { "start_unix": 5, "end_unix": 6 } },
                "dates": dates })
        };
        let known = contest(window(
            serde_json::json!({ "form": "nth_full", "month": 12, "n": 1,
            "parts": [{ "start_day": -1, "start_hour_utc": 22, "duration_hours": 42 }] }),
        ));
        let at = |start_unix, hours: u64| EventWindow {
            start_unix,
            end_unix: start_unix + hours * 3600,
        };
        assert_eq!(known.event_window(2026), at(friday, 42));
        assert_eq!(known.event_window(2027).start_unix, 5, "the correction");
        let later = contest(window(serde_json::json!({ "form": "easter" })));
        assert_eq!(later.event_window(2026), at(friday + 2 * 3600, 40));
    }

    /// The structural validation, both directions: the seed passes (the
    /// positive control — a validator that rejects everything would "pass"
    /// every reject case below), and each named corruption is refused.
    #[test]
    fn validation_accepts_the_seed_and_rejects_each_corruption() {
        assert!(parse_spec(SEED).is_ok(), "the bundled seed must validate");

        let corrupt = |f: &dyn Fn(&mut serde_json::Value)| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            f(&mut v);
            parse_spec(&v.to_string())
        };
        // A schema-1 file is a file from an OLDER build; schema 3 is one from a
        // NEWER build. Both are refused, and the message names both numbers.
        assert!(
            corrupt(&|v| v["schema"] = 1.into())
                .unwrap_err()
                .contains("schema 1"),
            "a schema-1 file is refused by name"
        );
        assert!(
            corrupt(&|v| v["schema"] = 3.into())
                .unwrap_err()
                .contains("schema 3"),
            "a file from a future build is refused by name"
        );
        assert!(
            corrupt(&|v| v["rulesets"][1]["event"] = "arrlfd".into())
                .unwrap_err()
                .contains("wfd"),
            "missing wfd event"
        );
        assert!(
            corrupt(&|v| v["rulesets"][0]["bonuses"][1]["id"] = "emergency-power".into())
                .unwrap_err()
                .contains("duplicate bonus id"),
        );
        assert!(
            corrupt(&|v| v["rulesets"][0]["scoring"]["power_tiers"] = serde_json::json!([]))
                .unwrap_err()
                .contains("power_tiers"),
        );
        assert!(corrupt(&|v| {
            v["sections"].as_array_mut().unwrap().pop();
        })
        .unwrap_err()
        .contains("84 sections"),);
        assert!(
            corrupt(&|v| v["rulesets"][0]["window"]["month"] = 13.into())
                .unwrap_err()
                .contains("month"),
        );
        assert!(
            corrupt(&|v| v["rulesets"][0]["enforcement"] = "block".into())
                .unwrap_err()
                .contains("enforcement"),
            "this build only warns"
        );
        assert!(corrupt(
            &|v| v["rulesets"][0]["scoring"]["points_by_mode_class"] = serde_json::json!({"PH": 1})
        )
        .unwrap_err()
        .contains("points_by_mode_class"),);
        assert!(validate("not json").is_err(), "garbage is refused");
    }

    /// §8(d): the schema number is the LOUD failure. A schema-1 file must be
    /// refused by a schema-2 build with a message that names both numbers, and
    /// the seed — now schema 2 — must load. The pair is the point: a validator
    /// that refused everything would "pass" the first assertion alone.
    #[test]
    fn schema_2_is_this_builds_number_and_schema_1_is_refused_by_name() {
        assert!(parse_spec(SEED).is_ok(), "the bundled schema-2 seed loads");
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["schema"] = 1.into();
        let e = parse_spec(&v.to_string()).unwrap_err();
        assert!(e.contains("schema 1"), "names what it got: {e}");
        assert!(e.contains("schema 2"), "names what it reads: {e}");
    }

    /// §8(d)'s inversion: a downloaded file may ADD contests but never REMOVE one
    /// this build cannot run without — `arrlfd` and `wfd`, the two reached through
    /// the infallible [`ruleset`].
    ///
    /// ⭐ **And the other half, which is what the narrowed floor buys:** dropping a
    /// state QSO party is NOT a refusal. That file still loads, Field Day still gets
    /// its rules update, and the only cost is that [`ruleset_by_id`] returns `None`
    /// for the contest that went away. Under a floor derived from the seed, one
    /// withdrawn QSO party would have cost every install its Field Day updates too.
    #[test]
    fn a_file_missing_a_required_ruleset_is_refused_and_a_dropped_qso_party_is_not() {
        let drop_event = |ev: &str| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            let rs = v["rulesets"].as_array_mut().unwrap();
            let i = rs
                .iter()
                .position(|r| r["event"] == ev)
                .unwrap_or_else(|| panic!("the seed carries {ev}"));
            rs.remove(i);
            parse_spec(&v.to_string())
        };
        for ev in ["arrlfd", "wfd"] {
            let e = drop_event(ev).unwrap_err();
            assert!(e.contains(ev), "names the missing ruleset: {e}");
        }
        // POSITIVE CONTROL, both directions: the untouched file loads, and a file
        // missing a contest OUTSIDE the floor loads too.
        assert!(parse_spec(SEED).is_ok(), "the control file must load");
        for ev in ["tnqp", "ohqp", "cqp", "txqp"] {
            assert!(
                drop_event(ev).is_ok(),
                "a file without {ev} must still load — the floor is not the menu"
            );
        }
    }

    /// ⭐ **The floor is the events reached through the INFALLIBLE accessor**, and
    /// it is derived from [`FdEvent::ALL`] rather than written out here — a
    /// hardcoded pair would drift the moment `FdEvent` gained an arm.
    ///
    /// What it is NOT is "every ruleset the seed carries". The seed now carries four
    /// state QSO parties as well, and each is reached through [`ruleset_by_id`], which
    /// returns `None`: a file that drops one costs the operator that contest. A file
    /// that drops `arrlfd` or `wfd` would make [`ruleset`] panic, which is the whole
    /// reason a floor exists.
    #[test]
    fn the_floor_is_the_events_with_an_infallible_lookup() {
        assert_eq!(required_events(), ["arrlfd", "wfd"]);
        assert_eq!(
            required_events().len(),
            FdEvent::ALL.len(),
            "one floor entry per FdEvent arm"
        );
        // The seed carries MORE than the floor, which is the point of the narrowing.
        let seeded: Vec<&str> = table().rulesets.iter().map(|r| r.event).collect();
        for want in required_events() {
            assert!(seeded.contains(want), "the seed must satisfy its own floor");
        }
        assert!(
            seeded.len() > required_events().len(),
            "the seed ships contests beyond the floor"
        );
    }

    /// §11.1: the seed gains CONTENT, not behaviour. `scoring` absorbs the two
    /// sibling keys that were always part of "today's model" (Ruling B1-B), and
    /// the numbers inside are the same numbers they were when they were flat.
    #[test]
    fn the_scoring_block_carries_todays_model_unchanged() {
        const FD_POINTS: ModePoints = ModePoints {
            ph: 1,
            cw: 2,
            dig: 2,
        };
        let arrl = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR);
        assert_eq!(
            arrl.scoring,
            crate::contest::Scoring {
                qso_points: PointsRule::ByModeClass(FD_POINTS),
                multipliers: &[],
                post: &[
                    PostMultiplier::PowerTier { tiers: &[1, 2, 5] },
                    PostMultiplier::Bonuses,
                ],
            }
        );
        let wfd = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR);
        assert_eq!(
            wfd.scoring,
            crate::contest::Scoring {
                qso_points: PointsRule::ByModeClass(FD_POINTS),
                multipliers: &[],
                post: &[
                    PostMultiplier::Objectives {
                        at_submission: true
                    },
                    PostMultiplier::Bonuses,
                ],
            }
        );
    }

    /// §11.2: `MultiplierRule` lands with **no shipped ruleset using one**, and
    /// that is a decision the seed has to state rather than a gap. Neither Field
    /// Day event has a multiplier — the ARRL FD score is QSO points × power plus
    /// bonuses, and `FieldDayLog::sections()` is a display count — so both write
    /// `"multipliers": []`.
    ///
    /// The POSITIVE CONTROL for this pair is in `tests/fd_rules_install.rs`: an
    /// installed file that DOES declare multipliers reaches the built ruleset
    /// intact, which is what makes the two empties above a decision rather than a
    /// loader that drops the block on the floor.
    #[test]
    fn no_shipped_ruleset_declares_a_multiplier() {
        for e in [FdEvent::ArrlFd, FdEvent::WinterFd] {
            let s = ruleset(e, CURRENT_RULES_YEAR).scoring;
            assert!(s.multipliers.is_empty(), "{e:?}: {:?}", s.multipliers);
        }
    }

    /// …and the key is REQUIRED, so a rules file that simply forgot a contest's
    /// multipliers is refused rather than scoring its log at a fraction of the
    /// real total (§8c: absent must be loud, `[]` must be a decision).
    #[test]
    fn a_scoring_block_with_no_multipliers_key_is_refused() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0]["scoring"]
            .as_object_mut()
            .unwrap()
            .remove("multipliers");
        let e = parse_spec(&v.to_string()).unwrap_err();
        assert!(e.contains("multipliers"), "{e}");
        // POSITIVE CONTROL: the same file with the key present loads.
        assert!(parse_spec(SEED).is_ok());
    }

    /// §2.5's multiplier checks, each with the control that the same file
    /// without that one mutation loads. A multiplier counts what the OTHER
    /// station sent, so its slot must be one some role RECEIVES; its domain must
    /// resolve; and a `roles` filter must name a role that exists, or the
    /// universe it selects is empty and the contest silently scores no
    /// multipliers at all.
    #[test]
    fn the_multiplier_checks_refuse_a_rule_the_exchange_cannot_serve() {
        let with = |m: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["scoring"]["multipliers"] = serde_json::json!([m]);
            parse_spec(&v.to_string())
        };
        let good = serde_json::json!({
            "id": "section",
            "source": { "type": "field", "key": "SECTION", "domain": "" },
            "scope": "per_log",
            "excluding": [],
            "roles": [],
        });
        // POSITIVE CONTROL first: a well-formed rule against Field Day's own
        // exchange loads, so every refusal below is about its one mutation.
        assert!(with(good.clone()).is_ok(), "{:?}", with(good.clone()));

        let mutate = |f: &dyn Fn(&mut serde_json::Value)| {
            let mut m = good.clone();
            f(&mut m);
            with(m).unwrap_err()
        };
        assert!(
            mutate(&|m| m["id"] = "".into()).contains("empty multiplier id"),
            "{}",
            mutate(&|m| m["id"] = "".into())
        );
        assert!(
            mutate(&|m| m["source"]["key"] = "CLASS_NOT_RECEIVED".into())
                .contains("which no role receives")
        );
        assert!(mutate(&|m| m["source"]["domain"] = "counties".into())
            .contains("names unknown domain \"counties\""));
        assert!(mutate(&|m| m["roles"] = serde_json::json!(["in_state"]))
            .contains("names undeclared role \"in_state\""));
        // The empty role id IS Field Day's only role, so naming it must LOAD —
        // otherwise the check above would be refusing every legal filter.
        assert!(with(serde_json::json!({
            "id": "section",
            "source": { "type": "field", "key": "SECTION", "domain": "" },
            "scope": "per_log",
            "excluding": [],
            "roles": [""],
        }))
        .is_ok());
        // Two rules may not share an id: one board, two universes, and nothing
        // downstream able to say which is which.
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0]["scoring"]["multipliers"] = serde_json::json!([good, good]);
        assert!(parse_spec(&v.to_string())
            .unwrap_err()
            .contains("duplicate multiplier id"));
    }

    /// The scope vocabulary is CLOSED. An unknown scope must be refused by name
    /// rather than falling back to a per-log count — the difference between
    /// "this file is wrong" and a contest quietly scoring one multiplier where
    /// it should have scored one per band.
    #[test]
    fn an_unknown_multiplier_scope_is_refused_by_name() {
        let scoped = |scope: &str| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["scoring"]["multipliers"] = serde_json::json!([{
                "id": "section",
                "source": { "type": "field", "key": "SECTION", "domain": "" },
                "scope": scope,
                "excluding": [],
                "roles": [],
            }]);
            parse_spec(&v.to_string())
        };
        let e = scoped("per_hour").unwrap_err();
        assert!(e.contains("per_hour"), "{e}");
        // POSITIVE CONTROL: all four real scopes load through the same path.
        for s in ["per_log", "per_band", "per_mode", "per_band_mode"] {
            assert!(scoped(s).is_ok(), "{s} must load");
        }
    }

    /// The additive rule the module header rests on, MEASURED rather than
    /// reasoned: this parser IGNORES a key it does not know, so a key added to
    /// schema 2 by a later batch does not stop an already-shipped build from
    /// receiving rules updates. (Nothing here declares
    /// `#[serde(deny_unknown_fields)]`, and this test is what would notice if
    /// something did.) A key RENAMED or RESHAPED is a different act with a
    /// different cost — the schema number exists for that.
    #[test]
    fn an_unknown_key_is_ignored_so_schema_2_can_grow_additively() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0]["scoring"]["a_key_from_a_later_batch"] = serde_json::json!({"x": [1]});
        v["rulesets"][0]["a_ruleset_key_from_a_later_batch"] = 7.into();
        assert!(parse_spec(&v.to_string()).is_ok());
        // NEGATIVE CONTROL: the same insertion where a key is REQUIRED is not
        // forgiving at all — an unknown key is ignored, a missing one is not.
        v["rulesets"][0]["scoring"]
            .as_object_mut()
            .unwrap()
            .remove("power_tiers");
        assert!(parse_spec(&v.to_string())
            .unwrap_err()
            .contains("power_tiers"));
    }

    /// ⭐ **Every contest logs its dupes, whatever the rules file says** (the operator's ruling,
    /// 2026-10-11). A downloaded file replaces the seed whole, and a file written before the
    /// ruling says `false`, or nothing, for the contests that used to refuse a dupe: neither may
    /// turn refusal back on.
    #[test]
    fn a_rules_file_cannot_turn_dupe_refusal_back_on() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        for r in v["rulesets"].as_array_mut().unwrap() {
            r["dupe"]["log_dupes"] = false.into();
        }
        v["rulesets"][0]["dupe"]
            .as_object_mut()
            .unwrap()
            .remove("log_dupes");
        let table = build(parse_spec(&v.to_string()).expect("the file loads"));
        let refusing: Vec<&str> = table
            .rulesets
            .iter()
            .filter(|r| !r.dupe_rule.log_dupes)
            .map(|r| r.event)
            .collect();
        assert_eq!(refusing, Vec::<&str>::new(), "these refuse a dupe");
        assert_eq!(
            table.rulesets.len(),
            parse_spec(SEED).unwrap().rulesets.len()
        );
    }

    /// The entry headers never share a name with the list an older build checks. A header
    /// in `cabrillo.headers` that a build cannot write makes that build refuse the whole
    /// rules file, so anything after 1.17.0 travels under `cabrillo.entry_headers`, a key the
    /// older loader ignores (the additive rule above). Disjoint lists keep "which list does
    /// this name go in" a question with one answer.
    #[test]
    fn the_entry_headers_never_reach_the_list_an_older_build_checks() {
        for h in CABRILLO_ENTRY_HEADERS {
            assert!(
                !CABRILLO_OPTIONAL_HEADERS.contains(h),
                "{h} is in both lists"
            );
        }
        // POSITIVE CONTROL: the shipped Illinois ruleset declares all four, under the new key.
        let rs = ruleset_by_id("ilqp", CURRENT_RULES_YEAR).expect("shipped");
        assert_eq!(rs.cabrillo_entry_headers, CABRILLO_ENTRY_HEADERS);
        assert!(rs
            .cabrillo_headers
            .iter()
            .all(|h| !CABRILLO_ENTRY_HEADERS.contains(h)));
    }

    /// ⭐ The entry declarations ride keys of their own and never a name in either list an
    /// installed build checks: 1.17.0 refuses the whole rules file over a `headers` name it
    /// cannot write, every build since over an `entry_headers` one, and every build ignores a
    /// key it does not know. So no declaration header is in either list, and a file naming one
    /// there is refused here too, by name — the mistake that would stop every installed Nexus
    /// receiving rules updates never gets as far as a published file.
    #[test]
    fn the_declarations_never_reach_a_list_an_installed_build_checks() {
        let names = ["CATEGORY-TRANSMITTER", "CATEGORY-OVERLAY", "SOAPBOX"]
            .into_iter()
            .chain(crate::contest::CABRILLO_ADDRESS_HEADERS.iter().copied());
        for h in names {
            assert!(!CABRILLO_OPTIONAL_HEADERS.contains(&h), "{h} in headers");
            assert!(!CABRILLO_ENTRY_HEADERS.contains(&h), "{h} in entry_headers");
            for list in ["headers", "entry_headers"] {
                let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
                v["rulesets"][0]["cabrillo"] = serde_json::json!({ list: [h] });
                let e = parse_spec(&v.to_string()).expect_err("refused");
                assert!(
                    e.contains(&format!("{h:?} is not one this build can write")),
                    "{e}"
                );
            }
        }
        // POSITIVE CONTROL: the same names on their own keys load, and the seed carries them.
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0]["cabrillo"] = serde_json::json!({
            "transmitter_categories": ["ONE"],
            "overlay_categories": ["ROOKIE"],
            "address": crate::contest::CABRILLO_ADDRESS_HEADERS,
            "soapbox": true,
        });
        let table = build(parse_spec(&v.to_string()).expect("the keys load"));
        assert_eq!(table.rulesets[0].cabrillo_transmitter_categories, ["ONE"]);
        assert!(table.rulesets[0].cabrillo_soapbox);
    }

    /// ⭐ **Every contest's declarations, as its sponsor names them** — the table the rules
    /// file's `cabrillo_declarations` note quotes, by value, so a seed edit that drops or adds
    /// one is a red here and a sentence in its commit.
    #[test]
    fn every_contest_declares_what_its_sponsor_names_and_nothing_else() {
        type Row = (
            &'static str,
            &'static [&'static str],
            &'static [&'static str],
            &'static [&'static str],
            bool,
        );
        const ALL5: &[&str] = crate::contest::CABRILLO_ADDRESS_HEADERS;
        const CQ: &[&str] = &["ONE", "TWO", "UNLIMITED"];
        const VHF: &[&str] = &["ONE", "LIMITED", "UNLIMITED"];
        const NONE: &[&str] = &[];
        let table: [Row; 23] = [
            ("arrlfd", NONE, NONE, NONE, false),
            ("wfd", NONE, NONE, NONE, false),
            ("tnqp", NONE, NONE, &["ADDRESS"], false),
            ("ohqp", NONE, NONE, NONE, false),
            ("cqp", NONE, NONE, NONE, true),
            ("txqp", NONE, NONE, NONE, false),
            (
                "ilqp",
                NONE,
                NONE,
                &[
                    "ADDRESS",
                    "ADDRESS-CITY",
                    "ADDRESS-STATE-PROVINCE",
                    "ADDRESS-POSTALCODE",
                ],
                true,
            ),
            (
                "nyqp",
                &["ONE", "UNLIMITED"],
                &["ROOKIE", "YOUTH12", "YOUTH17", "YL"],
                ALL5,
                false,
            ),
            ("arrlss_cw", &["ONE"], NONE, &["ADDRESS"], false),
            ("arrlss_ssb", &["ONE"], NONE, &["ADDRESS"], false),
            ("cqww_cw", CQ, &["CLASSIC", "ROOKIE", "YOUTH"], ALL5, true),
            ("cqww_ssb", CQ, &["CLASSIC", "ROOKIE", "YOUTH"], ALL5, true),
            ("cqww_rtty", CQ, &["CLASSIC", "ROOKIE"], ALL5, true),
            (
                "cqwpx_cw",
                CQ,
                &["CLASSIC", "ROOKIE", "TB-WIRES", "YOUTH"],
                ALL5,
                true,
            ),
            (
                "cqwpx_ssb",
                CQ,
                &["CLASSIC", "ROOKIE", "TB-WIRES", "YOUTH"],
                ALL5,
                true,
            ),
            ("arrlvhf_jan", VHF, NONE, &["ADDRESS"], true),
            ("arrlvhf_jun", VHF, NONE, &["ADDRESS"], true),
            ("arrlvhf_sep", VHF, NONE, &["ADDRESS"], true),
            // The RTTY Roundup's three multi-operator classes (Special Rules 3.4), no Cabrillo
            // overlay (its Limited Antennas Overlay has no Cabrillo token), no address.
            ("arrlrtty", &["ONE", "TWO", "UNLIMITED"], NONE, NONE, false),
            // The WAE DX Contest's rules name no transmitter category, no overlay and no address.
            ("waedc_cw", NONE, NONE, NONE, false),
            ("waedc_ssb", NONE, NONE, NONE, false),
            ("waedc_rtty", NONE, NONE, NONE, false),
            // The 10-Meter Contest's one multi-operator class, Multioperator Single Transmitter
            // (HCAT.3), no Cabrillo overlay (its Limited Antennas Overlay has no Cabrillo token),
            // no address.
            ("arrl10", &["ONE"], NONE, NONE, false),
        ];
        let shipped = build(parse_spec(SEED).expect("the seed parses"));
        assert_eq!(
            shipped.rulesets.len(),
            table.len(),
            "a row for every shipped contest"
        );
        for (id, transmitters, overlays, address, soapbox) in table {
            let rs = ruleset_by_id(id, CURRENT_RULES_YEAR).expect("shipped");
            assert_eq!(rs.cabrillo_transmitter_categories, transmitters, "{id}");
            assert_eq!(rs.cabrillo_overlay_categories, overlays, "{id}");
            assert_eq!(rs.cabrillo_address_headers, address, "{id}");
            assert_eq!(rs.cabrillo_soapbox, soapbox, "{id}");
        }
    }

    /// ⭐ **The CQ contests' CATEGORY lines, as their sponsors name them, and no other contest's** —
    /// the table the rules file's `cabrillo_category_lines` note quotes, by value: the headers every
    /// installed build writes from a declaration, CLUB, the bands an entry may declare, the
    /// contest's own mode and the lines the Contest screen names when one is left out. Every other
    /// contest keeps the lists it had, so its file cannot move.
    #[test]
    fn the_cq_contests_declare_their_category_lines_and_no_other_contest_does() {
        const BANDS: &[&str] = &["ALL", "160M", "80M", "40M", "20M", "15M", "10M"];
        const REQUIRED: &[&str] = &[
            "CATEGORY-ASSISTED",
            "CATEGORY-BAND",
            "CATEGORY-MODE",
            "CATEGORY-POWER",
            "CATEGORY-TRANSMITTER",
            "OPERATORS",
        ];
        const WRITTEN: &[&str] = &[
            "CATEGORY-ASSISTED",
            "CATEGORY-POWER",
            "CLAIMED-SCORE",
            "EMAIL",
            "NAME",
        ];
        let shipped = build(parse_spec(SEED).expect("the seed parses"));
        let mut cq = 0;
        for rs in shipped.rulesets {
            let got = (
                rs.cabrillo_band_categories,
                rs.cabrillo_mode_category,
                rs.cabrillo_required,
            );
            let mode = match rs.event {
                "cqww_cw" | "cqwpx_cw" => "CW",
                "cqww_ssb" | "cqwpx_ssb" => "SSB",
                "cqww_rtty" => {
                    let rtty: &[&str] = &["ALL", "80M", "40M", "20M", "15M", "10M"];
                    assert_eq!(got, (rtty, "RTTY", REQUIRED), "cqww_rtty");
                    // Its headers stay the ones it has written since it shipped (its band and
                    // mode read off the log in a build that knows neither key above).
                    assert_eq!(
                        rs.cabrillo_headers,
                        [
                            "CATEGORY-ASSISTED",
                            "CATEGORY-BAND",
                            "CATEGORY-MODE",
                            "CATEGORY-POWER",
                            "CLAIMED-SCORE",
                            "EMAIL",
                            "NAME"
                        ]
                    );
                    assert_eq!(rs.cabrillo_entry_headers, ["CLUB"]);
                    cq += 1;
                    continue;
                }
                // The ARRL RTTY Roundup: RTTY is its only mode (Special Rules 2.2), and no
                // band is declared (its b4h.net Cabrillo form offers ALL only).
                "arrlrtty" => {
                    let none: &[&str] = &[];
                    let required: &[&str] = &[
                        "CATEGORY-ASSISTED",
                        "CATEGORY-MODE",
                        "CATEGORY-POWER",
                        "CATEGORY-TRANSMITTER",
                        "OPERATORS",
                    ];
                    assert_eq!(got, (none, "RTTY", required), "arrlrtty");
                    assert_eq!(
                        rs.cabrillo_headers,
                        [
                            "CATEGORY-ASSISTED",
                            "CATEGORY-MODE",
                            "CATEGORY-POWER",
                            "CLAIMED-SCORE"
                        ]
                    );
                    assert_eq!(rs.cabrillo_entry_headers, ["CLUB", "OPERATORS"]);
                    continue;
                }
                // The WAE DX Contest: each running is one mode and its own CATEGORY-MODE, no band
                // is declared (its rules have no single-band category) and nothing is required.
                // It writes the power its categories split on (HIGH or LOW only: a QRP entry is
                // written LOW), the entrant's name and email, and CLUB, and never a claimed score
                // (its QTCs and multipliers are not computed).
                "waedc_cw" | "waedc_ssb" | "waedc_rtty" => {
                    let none: &[&str] = &[];
                    let mode = match rs.event {
                        "waedc_cw" => "CW",
                        "waedc_ssb" => "SSB",
                        _ => "RTTY",
                    };
                    assert_eq!(got, (none, mode, none), "{}", rs.event);
                    assert_eq!(rs.cabrillo_headers, ["EMAIL", "NAME"]);
                    assert_eq!(rs.cabrillo_power_categories, ["HIGH", "LOW"]);
                    assert_eq!(rs.cabrillo_entry_headers, ["CLUB"]);
                    continue;
                }
                // The ARRL 10-Meter Contest: no band is declared (one band), and no mode of its
                // own: an entry is Mixed-Mode, CW-Only or Phone-Only (Special Rules 3.2), so the
                // log's modes write CATEGORY-MODE. The RTTY Roundup's required lines otherwise.
                "arrl10" => {
                    let none: &[&str] = &[];
                    let required: &[&str] = &[
                        "CATEGORY-ASSISTED",
                        "CATEGORY-MODE",
                        "CATEGORY-POWER",
                        "CATEGORY-TRANSMITTER",
                        "OPERATORS",
                    ];
                    assert_eq!(got, (none, "", required), "arrl10");
                    assert_eq!(
                        rs.cabrillo_headers,
                        [
                            "CATEGORY-ASSISTED",
                            "CATEGORY-MODE",
                            "CATEGORY-POWER",
                            "CLAIMED-SCORE"
                        ]
                    );
                    assert_eq!(rs.cabrillo_entry_headers, ["CLUB", "OPERATORS"]);
                    continue;
                }
                // The Illinois QSO Party declares no category line, and requires the entrant's
                // own two (`entry_required`): the sponsor's software reads both.
                "ilqp" => {
                    let none: &[&str] = &[];
                    let entrant: &[&str] = &["ENTRY-CLASS", "EMAIL"];
                    assert_eq!(got, (none, "", entrant), "ilqp");
                    continue;
                }
                _ => {
                    let none: &[&str] = &[];
                    assert_eq!(got, (none, "", none), "{}", rs.event);
                    continue;
                }
            };
            assert_eq!(got, (BANDS, mode, REQUIRED), "{}", rs.event);
            assert_eq!(rs.cabrillo_headers, WRITTEN, "{}", rs.event);
            assert_eq!(rs.cabrillo_entry_headers, ["CLUB"], "{}", rs.event);
            cq += 1;
        }
        assert_eq!(cq, 5, "CQ WW CW, SSB and RTTY, CQ WPX CW and SSB");
        // The names in `headers` are ones every installed build can write: 1.14.0 (the oldest the
        // publish workflow checks) and 1.17.0 list exactly these eight.
        for rs in shipped.rulesets {
            for h in rs.cabrillo_headers {
                assert!(
                    [
                        "CATEGORY-ASSISTED",
                        "CATEGORY-BAND",
                        "CATEGORY-MODE",
                        "CATEGORY-POWER",
                        "CLAIMED-SCORE",
                        "EMAIL",
                        "IL-COUNTY",
                        "NAME"
                    ]
                    .contains(h),
                    "{}: {h}",
                    rs.event
                );
            }
        }
    }

    /// ⭐ **The entry-mode keys refuse what would ship wrong**: a mode Cabrillo has no value for,
    /// one listed twice, and either key beside the contest's own mode or without the CATEGORY-MODE
    /// line, where it would narrow a mode that is never read off the log. CONTROL: the ARRL
    /// 10-Meter Contest's own values load.
    #[test]
    fn the_entry_mode_keys_refuse_what_would_ship_wrong() {
        let with = |cabrillo: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["cabrillo"] = cabrillo;
            parse_spec(&v.to_string())
        };
        let refused = |cabrillo: serde_json::Value| with(cabrillo).expect_err("refused");
        assert!(with(serde_json::json!({
            "headers": ["CATEGORY-MODE"],
            "mode_categories": ["CW", "SSB", "MIXED"],
            "multi_op_mode_category": "MIXED",
        }))
        .is_ok());
        assert!(refused(serde_json::json!({
            "headers": ["CATEGORY-MODE"], "mode_categories": ["PH"]
        }))
        .contains("cabrillo mode category \"PH\" is not CW, DIGI, FM, RTTY, SSB or MIXED"));
        assert!(refused(serde_json::json!({
            "headers": ["CATEGORY-MODE"], "mode_categories": ["CW", "CW"]
        }))
        .contains("cabrillo mode category \"CW\" is listed twice"));
        assert!(refused(serde_json::json!({
            "headers": ["CATEGORY-MODE"], "multi_op_mode_category": "MULTI"
        }))
        .contains("cabrillo mode category \"MULTI\" is not CW, DIGI, FM, RTTY, SSB or MIXED"));
        let narrows = "cabrillo mode_categories and multi_op_mode_category narrow the log's mode, \
                       so they need CATEGORY-MODE in headers and no mode_category";
        assert!(refused(serde_json::json!({"mode_categories": ["CW"]})).contains(narrows));
        assert!(refused(serde_json::json!({"multi_op_mode_category": "MIXED"})).contains(narrows));
        assert!(refused(serde_json::json!({
            "headers": ["CATEGORY-MODE"], "mode_category": "CW", "mode_categories": ["CW"]
        }))
        .contains(narrows));
    }

    /// ⭐ The three keys refuse what would ship wrong — a band or a mode Cabrillo has no value for, a
    /// band twice, a required line this build cannot name or this ruleset never writes, one twice —
    /// each by name. CONTROL: the same keys with values the sponsor uses load.
    #[test]
    fn the_category_line_keys_refuse_what_would_ship_wrong() {
        let with = |cabrillo: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["cabrillo"] = cabrillo;
            parse_spec(&v.to_string())
        };
        let refused = |cabrillo: serde_json::Value| with(cabrillo).expect_err("refused");
        assert!(with(serde_json::json!({
            "headers": ["CATEGORY-ASSISTED", "CATEGORY-POWER"],
            "transmitter_categories": ["ONE"],
            "band_categories": ["ALL", "20M", "VHF-3-BAND", "Light"],
            "mode_category": "SSB",
            "required": ["CATEGORY-ASSISTED", "CATEGORY-BAND", "CATEGORY-MODE", "CATEGORY-POWER",
                         "CATEGORY-TRANSMITTER", "OPERATORS"],
        }))
        .is_ok());
        assert!(refused(serde_json::json!({"band_categories": ["20m"]}))
            .contains("cabrillo band category \"20m\" is not a Cabrillo CATEGORY-BAND value"));
        assert!(
            refused(serde_json::json!({"band_categories": ["20M", "20M"]}))
                .contains("cabrillo band category \"20M\" is listed twice")
        );
        assert!(refused(serde_json::json!({"mode_category": "PH"}))
            .contains("cabrillo mode category \"PH\" is not CW, DIGI, FM, RTTY, SSB or MIXED"));
        assert!(
            refused(serde_json::json!({"soapbox": true, "required": ["SOAPBOX"]})).contains(
                "cabrillo required line \"SOAPBOX\" is not one this build can name as missing"
            )
        );
        assert!(refused(serde_json::json!({"required": ["CATEGORY-BAND"]}))
            .contains("cabrillo requires \"CATEGORY-BAND\", which this ruleset never writes"));
        assert!(refused(serde_json::json!({"required": ["OPERATORS"]}))
            .contains("cabrillo requires \"OPERATORS\", which this ruleset never writes"));
        assert!(refused(serde_json::json!({
            "headers": ["CATEGORY-POWER"],
            "required": ["CATEGORY-POWER", "CATEGORY-POWER"]
        }))
        .contains("cabrillo requires \"CATEGORY-POWER\" twice"));
        // A band, a mode or a power from the log's own header names counts as written.
        assert!(with(serde_json::json!({
            "headers": ["CATEGORY-BAND", "CATEGORY-MODE"],
            "power_categories": ["QRP", "LOW"],
            "entry_headers": ["OPERATORS"],
            "required": ["CATEGORY-BAND", "CATEGORY-MODE", "CATEGORY-POWER", "OPERATORS"]
        }))
        .is_ok());
    }

    /// ⭐ **The entrant's own required lines ride `entry_required`, a key of their own**: each one
    /// this build can name, that this ruleset writes, and once, each refusal by name; and the
    /// Contest screen names them after `required`'s. CONTROL: the same names under `required`,
    /// whose list is 1.18.0's, are refused (which is why they cannot go there).
    #[test]
    fn the_entrants_required_lines_ride_a_key_of_their_own() {
        let with = |cabrillo: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["cabrillo"] = cabrillo;
            parse_spec(&v.to_string())
        };
        let refused = |cabrillo: serde_json::Value| with(cabrillo).expect_err("refused");
        let spec = with(serde_json::json!({
            "headers": ["CATEGORY-POWER", "EMAIL"],
            "entry_headers": ["ENTRY-CLASS"],
            "entry_classes": ["UNLIMITED"],
            "required": ["CATEGORY-POWER"],
            "entry_required": ["ENTRY-CLASS", "EMAIL"],
        }))
        .expect("the entrant's lines load");
        assert_eq!(
            build(spec).rulesets[0].cabrillo_required,
            ["CATEGORY-POWER", "ENTRY-CLASS", "EMAIL"],
            "`required`'s lines, then the entrant's"
        );
        assert!(
            refused(serde_json::json!({"soapbox": true, "entry_required": ["SOAPBOX"]})).contains(
                "cabrillo required entry line \"SOAPBOX\" is not one this build can name as \
                 missing"
            )
        );
        // Each is written from its own list: EMAIL from `headers`, ENTRY-CLASS from `entry_headers`.
        assert!(refused(serde_json::json!({
            "entry_headers": ["ENTRY-CLASS"],
            "entry_classes": ["UNLIMITED"],
            "entry_required": ["EMAIL"]
        }))
        .contains("cabrillo requires \"EMAIL\", which this ruleset never writes"));
        assert!(refused(serde_json::json!({
            "headers": ["EMAIL"],
            "entry_required": ["ENTRY-CLASS"]
        }))
        .contains("cabrillo requires \"ENTRY-CLASS\", which this ruleset never writes"));
        assert!(refused(serde_json::json!({
            "headers": ["EMAIL"],
            "entry_required": ["EMAIL", "EMAIL"]
        }))
        .contains("cabrillo requires \"EMAIL\" twice"));
        // CONTROL: under `required` the same line is refused, as 1.18.0's loader refuses it.
        assert!(refused(serde_json::json!({
            "entry_headers": ["ENTRY-CLASS"],
            "entry_classes": ["UNLIMITED"],
            "required": ["ENTRY-CLASS"]
        }))
        .contains(
            "cabrillo required line \"ENTRY-CLASS\" is not one this build can name as missing"
        ));
    }

    /// §8(c): a missing block must be a LOUD failure. serde defaults a missing
    /// `Option` field silently even with no `#[serde(default)]` attribute, which
    /// is exactly why nothing in the new blocks is optional.
    #[test]
    fn a_ruleset_with_no_scoring_block_is_refused() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0].as_object_mut().unwrap().remove("scoring");
        let e = parse_spec(&v.to_string()).unwrap_err();
        assert!(e.contains("scoring"), "{e}");
        // POSITIVE CONTROL: the same file with the block present loads.
        assert!(parse_spec(SEED).is_ok());
    }

    /// The three checks that used to sit on flat sibling keys must still fire,
    /// now that they read `scoring.*` — each with the control that the seed's
    /// own value in that slot loads.
    #[test]
    fn the_moved_scoring_checks_still_fire_on_their_new_path() {
        let corrupt = |f: &dyn Fn(&mut serde_json::Value)| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            f(&mut v);
            parse_spec(&v.to_string())
        };
        assert!(
            corrupt(&|v| v["rulesets"][0]["scoring"]["model"] = "made_up".into())
                .unwrap_err()
                .contains("unknown scoring model"),
        );
        assert!(corrupt(&|v| {
            v["rulesets"][0]["scoring"]["points_by_mode_class"] = serde_json::json!({"PH": 1});
        })
        .unwrap_err()
        .contains("points_by_mode_class"),);
        assert!(corrupt(
            &|v| v["rulesets"][0]["scoring"]["power_tiers"] = serde_json::json!([5, 2, 1])
        )
        .unwrap_err()
        .contains("power_tiers"),);
        assert!(
            corrupt(&|v| v["rulesets"][0]["scoring"]["power_tiers"] = serde_json::json!([]))
                .unwrap_err()
                .contains("power_tiers"),
        );
        assert!(
            parse_spec(SEED).is_ok(),
            "control: the seed's own values load"
        );
    }

    /// The dupe key is now DATA rather than the `DUPE_CALL_BAND_MODE` const,
    /// and it must still be today's key for both events: a station counts once
    /// per (call, band, mode class).
    #[test]
    fn the_dupe_block_reaches_the_ruleset_and_is_todays_key() {
        for e in [FdEvent::ArrlFd, FdEvent::WinterFd] {
            let d = ruleset(e, CURRENT_RULES_YEAR).dupe_rule;
            assert!(
                d.by_call && d.by_band && d.by_mode_class,
                "{e:?}: (call, band, mode class)"
            );
        }
    }

    /// ⭐ A Cabrillo template may not write a CALLSIGN slot into its exchange columns: the
    /// QSO line's two call columns are its own, so the call would be on the line twice
    /// (Sweepstakes sends the call inside its exchange, and the structural line leaves it
    /// out for exactly that reason). The corpus seed has no callsign slot, so this refusal
    /// cannot be a corpus fixture one mutation off it; it is pinned here on the shipped
    /// Sweepstakes ruleset instead.
    #[test]
    fn a_cabrillo_template_may_not_write_a_callsign_slot() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        let ss = v["rulesets"]
            .as_array()
            .unwrap()
            .iter()
            .position(|r| r["event"] == "arrlss_cw")
            .expect("Sweepstakes is seeded");
        let fields = v["rulesets"][ss]["exchange"]["fields"]
            .as_array()
            .unwrap()
            .clone();
        let call = fields
            .iter()
            .find(|f| f["kind"]["type"] == "call")
            .expect("Sweepstakes carries a callsign slot")["key"]
            .as_str()
            .unwrap()
            .to_string();
        let column =
            |f: &serde_json::Value| serde_json::json!({"key": f["key"], "width": 0, "blank": ""});
        v["rulesets"][ss]["cabrillo"] =
            serde_json::json!({ "columns": fields.iter().map(column).collect::<Vec<_>>() });
        let e = parse_spec(&v.to_string()).unwrap_err();
        assert!(
            e.contains(&format!("cabrillo column {call:?} is a callsign slot")),
            "{e}"
        );
        // POSITIVE CONTROL: the same template without the callsign slot loads.
        v["rulesets"][ss]["cabrillo"] = serde_json::json!({
            "columns": fields
                .iter()
                .filter(|f| f["key"] != call.as_str())
                .map(column)
                .collect::<Vec<_>>()
        });
        assert!(
            parse_spec(&v.to_string()).is_ok(),
            "control: {:?}",
            parse_spec(&v.to_string()).err()
        );
    }

    /// ⭐ **`cabrillo.location_slot` must name a slot EVERY role sends.** It is NYQP's
    /// `LOCATION` rule — *"For fixed stations outside New York, use your state abbreviation,
    /// Canadian province abbreviation, or DX. For fixed stations in New York, use your
    /// NYQP-approved three-letter county abbreviation"* — which is, role by role, exactly
    /// what the entry sends in its QTH slot. A slot the exchange does not declare, or one a
    /// role never sends, would head that role's file with a value nobody sent. (The corpus
    /// pins the first refusal; every role in the corpus seed sends every slot it declares,
    /// so the second cannot be one mutation off it and is pinned here instead.)
    /// The LOCATION setting is a setting a station carries, and never a second source of
    /// LOCATION beside `location_slot`. Control: the shipped seed (the Roundup's `fd_section`)
    /// loads.
    #[test]
    fn a_cabrillo_location_setting_is_a_station_setting_and_the_only_location_source() {
        let with = |event: &str, key: &str, value: &str| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            let i = v["rulesets"]
                .as_array()
                .unwrap()
                .iter()
                .position(|r| r["event"] == event)
                .expect("seeded");
            v["rulesets"][i]["cabrillo"][key] = value.into();
            parse_spec(&v.to_string())
        };
        assert!(with("arrlrtty", "location_setting", "fd_section").is_ok());
        let e = with("arrlrtty", "location_setting", "arrl_section").unwrap_err();
        assert!(
            e.contains("cabrillo location_setting \"arrl_section\" is not a station setting"),
            "{e}"
        );
        let e = with("nyqp", "location_setting", "fd_section").unwrap_err();
        assert!(
            e.contains("cabrillo location_setting and location_slot both name the LOCATION"),
            "{e}"
        );
    }

    #[test]
    fn a_cabrillo_location_slot_must_be_a_slot_every_role_sends() {
        let with = |slot: &str| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            let ny = v["rulesets"]
                .as_array()
                .unwrap()
                .iter()
                .position(|r| r["event"] == "nyqp")
                .expect("NYQP is seeded");
            v["rulesets"][ny]["cabrillo"]["location_slot"] = slot.into();
            parse_spec(&v.to_string())
        };
        let e = with("COUNTY").unwrap_err();
        assert!(
            e.contains("cabrillo location_slot \"COUNTY\" is not a slot this exchange declares"),
            "{e}"
        );
        // A slot that IS declared but that one role does not send. Every NYQP role sends both
        // of its slots, so the case is built by taking QTH off the dx role's sends.
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        let ny = v["rulesets"]
            .as_array()
            .unwrap()
            .iter()
            .position(|r| r["event"] == "nyqp")
            .expect("NYQP is seeded");
        let roles = v["rulesets"][ny]["exchange"]["roles"]
            .as_array_mut()
            .unwrap();
        let dx = roles
            .iter()
            .position(|r| r["id"] == "dx")
            .expect("a dx role");
        roles[dx]["sends"] = serde_json::json!(["RST"]);
        let e = parse_spec(&v.to_string()).unwrap_err();
        assert!(
            e.contains("cabrillo location_slot \"QTH\" is not sent by role \"dx\""),
            "{e}"
        );
        // POSITIVE CONTROL: the shipped value loads.
        assert!(with("QTH").is_ok(), "{:?}", with("QTH").err());
    }

    /// A dupe rule that does not key on the callsign is not a dupe rule — every
    /// contest in the researched set keys on it, and a file saying otherwise is
    /// far more likely to be a mistake than a new contest shape. Refused by
    /// name, with the positive control that the same file with `by_call` true
    /// loads.
    #[test]
    fn a_dupe_rule_that_ignores_the_callsign_is_refused() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0]["dupe"]["by_call"] = false.into();
        assert!(parse_spec(&v.to_string()).unwrap_err().contains("by_call"));
        v["rulesets"][0]["dupe"]["by_call"] = true.into();
        assert!(
            parse_spec(&v.to_string()).is_ok(),
            "control: by_call true loads"
        );
    }

    /// ⭐ **The four ways a mode-class grouping can lie, each refused by name.**
    ///
    /// ILQP is the first contest in the researched set to count two of this build's
    /// three classes as one mode (*"once per band and mode (phone and CW/digital)"*),
    /// and every one of these mutations produces a rule that loads and then counts a
    /// different number of modes than the sponsor does — the failure a dupe rule
    /// cannot afford, because over-grouping refuses a legal contact and under-grouping
    /// accepts a duplicate that scores zero.
    #[test]
    fn a_mode_class_grouping_that_could_not_mean_what_it_says_is_refused() {
        let with = |groups: serde_json::Value, by_mode_class: bool| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["dupe"]["mode_class_groups"] = groups;
            v["rulesets"][0]["dupe"]["by_mode_class"] = by_mode_class.into();
            parse_spec(&v.to_string())
        };
        let e = with(serde_json::json!([["CW", "DIGI"]]), true).unwrap_err();
        assert!(e.contains("\"DIGI\"") && e.contains("PH, CW, DIG"), "{e}");
        let e = with(serde_json::json!([["CW"]]), true).unwrap_err();
        assert!(e.contains("group of 1"), "{e}");
        let e = with(serde_json::json!([["CW", "DIG"], ["DIG", "PH"]]), true).unwrap_err();
        assert!(e.contains("\"DIG\" in two groups"), "{e}");
        let e = with(serde_json::json!([["CW", "DIG"]]), false).unwrap_err();
        assert!(e.contains("by_mode_class is false"), "{e}");
        // POSITIVE CONTROLS: the grouping ILQP declares loads, and so does the absent
        // key every shipped ruleset relies on — without this pair the four refusals
        // above would also pass against a validator that refused everything.
        assert!(with(serde_json::json!([["CW", "DIG"]]), true).is_ok());
        assert!(with(serde_json::json!([]), true).is_ok());
        assert!(parse_spec(SEED).is_ok(), "the file that actually ships");
    }

    /// §8(c) again, on this block: absent is loud, never a silent default.
    #[test]
    fn a_ruleset_with_no_dupe_block_is_refused() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0].as_object_mut().unwrap().remove("dupe");
        assert!(parse_spec(&v.to_string()).unwrap_err().contains("dupe"));
        assert!(parse_spec(SEED).is_ok(), "control");
    }

    /// Ruling B0-C: the section codes are DERIVED, never duplicated into the
    /// file. A rules file that declared a reserved id would create a second,
    /// drifting copy of a list whose third attribute (`division`) a `Domain`
    /// cannot even hold.
    #[test]
    fn a_file_may_not_redefine_a_reserved_domain_id() {
        for id in ["arrl_sections", "fd_sections"] {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["domains"] = serde_json::json!([{
                "id": id,
                "adif": { "rcvd": "ARRL_SECT", "sent": "" },
                "values": [{ "code": "WI", "label": "Wisconsin" }]
            }]);
            let e = parse_spec(&v.to_string()).unwrap_err();
            assert!(e.contains(id) && e.contains("reserved"), "{id}: {e}");
        }
        // POSITIVE CONTROL: a NON-reserved domain with the same shape loads, so
        // the refusal is about the id and not about domains being rejected
        // wholesale.
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0]["domains"] = serde_json::json!([{
            "id": "us_ca",
            "adif": { "rcvd": "STATE", "sent": "" },
            "values": [{ "code": "WI", "label": "Wisconsin" }]
        }]);
        assert!(
            parse_spec(&v.to_string()).is_ok(),
            "a real domain must load"
        );
    }

    /// §8(d): the 85-section assertion, expressed on the domain (Ruling B0-C).
    #[test]
    fn the_arrl_sections_domain_is_exactly_the_85() {
        let d = arrl_sections_domain();
        assert_eq!(d.id, "arrl_sections");
        assert_eq!(d.values.len(), 85);
        assert_eq!(d.adif.rcvd, Some("ARRL_SECT"));
        // Verified against ADIF 3.1.7 in batch 6 — see
        // `the_fd_section_domain_is_the_85_sections_plus_mx_and_dx` for the
        // citation and the negative controls.
        assert_eq!(d.adif.sent, Some("MY_ARRL_SECT"));
        assert!(!d.contains("MX"), "MX is an FD extension, not a section");
        assert!(!d.contains("DX"), "…and so is DX");
        assert!(d.contains("WI") && d.contains(" wi "));
        assert_eq!(
            fd_sections_domain().values.len(),
            87,
            "…which fd_sections carries, being the 85 plus MX and DX"
        );
    }

    /// The per-domain structural rules, each with the control that the same
    /// file with that one property corrected loads.
    #[test]
    fn a_malformed_domain_is_refused_by_the_property_that_is_wrong() {
        let with = |doms: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["domains"] = doms;
            parse_spec(&v.to_string())
        };
        let good = serde_json::json!([{
            "id": "us_ca", "adif": { "rcvd": "STATE", "sent": "" },
            "values": [{ "code": "WI", "label": "Wisconsin" }]
        }]);
        assert!(with(good.clone()).is_ok(), "control: the good shape loads");

        // Duplicate id within one ruleset.
        assert!(with(serde_json::json!([
            { "id": "us_ca", "adif": { "rcvd": "STATE", "sent": "" },
              "values": [{ "code": "WI", "label": "Wisconsin" }] },
            { "id": "us_ca", "adif": { "rcvd": "STATE", "sent": "" },
              "values": [{ "code": "IL", "label": "Illinois" }] }
        ]))
        .unwrap_err()
        .contains("duplicate domain id"));

        // Empty values.
        assert!(with(serde_json::json!([
            { "id": "us_ca", "adif": { "rcvd": "STATE", "sent": "" }, "values": [] }
        ]))
        .unwrap_err()
        .contains("no values"));

        // A code that is not already uppercase.
        assert!(with(serde_json::json!([
            { "id": "us_ca", "adif": { "rcvd": "STATE", "sent": "" },
              "values": [{ "code": "wi", "label": "Wisconsin" }] }
        ]))
        .unwrap_err()
        .contains("not uppercase"));

        // A malformed ADIF tag name.
        assert!(with(serde_json::json!([
            { "id": "us_ca", "adif": { "rcvd": "state name", "sent": "" },
              "values": [{ "code": "WI", "label": "Wisconsin" }] }
        ]))
        .unwrap_err()
        .contains("adif"));

        // A malformed domain id.
        assert!(with(serde_json::json!([
            { "id": "US-CA", "adif": { "rcvd": "STATE", "sent": "" },
              "values": [{ "code": "WI", "label": "Wisconsin" }] }
        ]))
        .unwrap_err()
        .contains("domain id"));
    }

    /// §8(c): absent is loud. The seed writes `"domains": []` EXPLICITLY —
    /// Field Day needs no file-declared domain, and saying so in the file is
    /// the point, because a missing key must be a load failure rather than an
    /// empty list nobody chose.
    #[test]
    fn a_ruleset_with_no_domains_key_is_refused_but_an_empty_list_loads() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0].as_object_mut().unwrap().remove("domains");
        assert!(parse_spec(&v.to_string()).unwrap_err().contains("domains"));
        assert!(parse_spec(SEED).is_ok(), "control: the seed's [] loads");
        for e in [FdEvent::ArrlFd, FdEvent::WinterFd] {
            assert!(ruleset(e, CURRENT_RULES_YEAR).domains.is_empty());
        }
    }

    /// Every §2.5 structural rule this batch lands, each paired with the
    /// positive control that the same file with that one property corrected
    /// loads. Without the control a refusal proves only that SOMETHING was
    /// wrong, not that the named rule is what caught it.
    #[test]
    fn the_exchange_structural_rules_each_fire_with_their_control() {
        let at = |f: &dyn Fn(&mut serde_json::Value)| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            f(&mut v);
            parse_spec(&v.to_string())
        };
        assert!(
            parse_spec(SEED).is_ok(),
            "control: the seed's own block loads"
        );

        // A role naming a slot the file does not declare.
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["roles"][0]["receives"] =
                serde_json::json!(["CLASS", "NOPE"]);
        })
        .unwrap_err()
        .contains("NOPE"));

        // An `enum` slot naming a domain nothing resolves.
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["fields"][1]["kind"] =
                serde_json::json!({ "type": "enum", "domain": "no_such_domain" });
        })
        .unwrap_err()
        .contains("no_such_domain"));

        // §2.6: per-band serials are refused BY NAME rather than silently
        // scored as per-contest.
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["fields"][0]["kind"] =
                serde_json::json!({ "type": "serial", "scope": "per_band" });
        })
        .unwrap_err()
        .contains("per_band"));
        // …and the control: per_contest is accepted.
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["fields"][0]["kind"] =
                serde_json::json!({ "type": "serial", "scope": "per_contest" });
        })
        .is_ok());

        // `always` is only legal as the ONLY role — a second role after it
        // could never be reached.
        assert!(at(&|v| {
            let extra = serde_json::json!({
                "id": "second", "selector": { "type": "always" },
                "sends": ["CLASS"], "receives": ["CLASS"], "constant_sent": []
            });
            v["rulesets"][0]["exchange"]["roles"]
                .as_array_mut()
                .unwrap()
                .push(extra);
        })
        .unwrap_err()
        .contains("always"));

        // §2.5: five received fields is the layout budget at the 1024 px
        // supported floor. A limit the layout cannot honour is not a limit.
        let six = serde_json::json!(["A", "B", "C", "D", "E", "F"]);
        let five = serde_json::json!(["A", "B", "C", "D", "E"]);
        let slots = |n: usize| {
            let mut out = vec![];
            for k in ["A", "B", "C", "D", "E", "F"].iter().take(n) {
                out.push(serde_json::json!({
                    "key": k, "label": "", "required": false,
                    "adif": { "rcvd": "", "sent": "" },
                    "source": "constant",
                    "kind": { "type": "text", "max_len": 8 }
                }));
            }
            serde_json::Value::Array(out)
        };
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["fields"] = slots(6);
            v["rulesets"][0]["exchange"]["roles"][0]["sends"] = six.clone();
            v["rulesets"][0]["exchange"]["roles"][0]["receives"] = six.clone();
        })
        .unwrap_err()
        .contains("receives"));
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["fields"] = slots(5);
            v["rulesets"][0]["exchange"]["roles"][0]["sends"] = five.clone();
            v["rulesets"][0]["exchange"]["roles"][0]["receives"] = five.clone();
        })
        .is_ok());

        // `constant_sent` must be a subset of `sends`: it constrains something
        // I actually transmit.
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["roles"][0]["constant_sent"] =
                serde_json::json!(["SECTION"]);
            v["rulesets"][0]["exchange"]["roles"][0]["sends"] = serde_json::json!(["CLASS"]);
        })
        .unwrap_err()
        .contains("constant_sent"));

        // §2.1.1: `adif.sent` must be WRITTEN. An absent key is the
        // direction-blind shape that rule exists to kill.
        assert!(at(&|v| {
            v["rulesets"][0]["exchange"]["fields"][0]["adif"]
                .as_object_mut()
                .unwrap()
                .remove("sent");
        })
        .unwrap_err()
        .contains("sent"));
    }

    /// §8(c) on the last of the four blocks.
    #[test]
    fn a_ruleset_with_no_exchange_block_is_refused() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        v["rulesets"][0].as_object_mut().unwrap().remove("exchange");
        assert!(parse_spec(&v.to_string()).unwrap_err().contains("exchange"));
        assert!(parse_spec(SEED).is_ok(), "control");
    }

    /// The seed's exchange block SPELLS OUT today's behaviour (§11.1). Nothing
    /// reads it yet, so this cross-check is the only thing that stops it
    /// drifting from the shipped `contest::field_day()` before the batch that
    /// wires it through — including the per-event class letters, which are the
    /// one place the two events genuinely differ.
    #[test]
    fn the_seeded_exchange_block_matches_the_shipped_field_day_exchange() {
        for e in [FdEvent::ArrlFd, FdEvent::WinterFd] {
            let shipped = crate::contest::field_day(e);
            let loaded = ruleset(e, CURRENT_RULES_YEAR).exchange;
            assert_eq!(loaded.name, shipped.name, "{e:?}");
            assert_eq!(loaded.fields.len(), shipped.fields.len(), "{e:?}");
            for (a, b) in loaded.fields.iter().zip(shipped.fields) {
                assert_eq!(a.key, b.key, "{e:?}");
                assert_eq!(a.label, b.label, "{e:?} {}", a.key);
                assert_eq!(a.required, b.required, "{e:?} {}", a.key);
                assert_eq!(a.kind, b.kind, "{e:?} {}", a.key);
                assert_eq!(a.adif, b.adif, "{e:?} {}", a.key);
            }
            assert_eq!(loaded.roles.len(), 1, "{e:?}");
            assert_eq!(loaded.roles[0].sends, shipped.roles[0].sends, "{e:?}");
            assert_eq!(loaded.roles[0].receives, shipped.roles[0].receives, "{e:?}");
        }
        // The two events must NOT be the same block: the class letters differ.
        let arrl = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR).exchange;
        let wfd = ruleset(FdEvent::WinterFd, CURRENT_RULES_YEAR).exchange;
        assert_ne!(
            arrl.field("CLASS").unwrap().kind,
            wfd.field("CLASS").unwrap().kind,
            "the seed must carry each sponsor's own class letters"
        );
    }

    #[test]
    fn assistance_policy_ships_dormant_until_provenance_is_verified() {
        // Both events: everything allowed, no note key — the advisory chip
        // (item ④) has nothing to warn about until the sponsor's rules text is
        // read and quoted in the seed's `_provenance` (see that field).
        for e in [FdEvent::ArrlFd, FdEvent::WinterFd] {
            let a = ruleset(e, CURRENT_RULES_YEAR).assistance;
            assert!(a.spotting_allowed && a.cluster_allowed, "{e:?} dormant");
            assert_eq!(a.assistance_note_key, "");
            assert_eq!(ruleset(e, CURRENT_RULES_YEAR).enforcement, "warn");
        }
    }

    /// Each value is the sponsor's own sentence, quoted with its URL in the seed's
    /// `_provenance.self_spot`; a contest whose text says nothing on self-spotting stays unknown.
    #[test]
    fn self_spotting_follows_each_sponsors_rules_text() {
        let self_spot = |id: &str| {
            ruleset_by_id(id, CURRENT_RULES_YEAR)
                .unwrap_or_else(|| panic!("{id} is in the seed"))
                .assistance
                .self_spot_allowed
        };
        for id in [
            "cqww_cw",
            "cqww_ssb",
            "cqww_rtty",
            "cqwpx_cw",
            "cqwpx_ssb",
            "cqp",
        ] {
            assert_eq!(self_spot(id), SelfSpot::NotAllowed, "{id}");
        }
        for id in [
            "wfd",
            "tnqp",
            "ohqp",
            "arrlvhf_jan",
            "arrlvhf_jun",
            "arrlvhf_sep",
            // The Illinois QSO Party: the operator's own word (KD9TAW, 2026-10-19); the
            // sponsor's pages say nothing on spotting yourself.
            "ilqp",
        ] {
            assert_eq!(self_spot(id), SelfSpot::Allowed, "{id}");
        }
        for id in ["arrlfd", "arrlss_cw", "arrlss_ssb", "txqp", "nyqp"] {
            assert_eq!(self_spot(id), SelfSpot::Unknown, "{id}");
        }
    }

    #[test]
    fn self_spot_reads_three_states_and_absent_is_unknown() {
        let read = |v: serde_json::Value| {
            serde_json::from_value::<AssistanceSpec>(v).map(|a| a.self_spot_allowed)
        };
        let base = |s: Option<&str>| {
            let mut v = serde_json::json!({"spotting_allowed": true, "cluster_allowed": true});
            if let Some(s) = s {
                v["self_spot_allowed"] = s.into();
            }
            v
        };
        assert_eq!(read(base(None)).unwrap(), SelfSpot::Unknown);
        assert_eq!(read(base(Some("allowed"))).unwrap(), SelfSpot::Allowed);
        assert_eq!(
            read(base(Some("not_allowed"))).unwrap(),
            SelfSpot::NotAllowed
        );
        assert_eq!(read(base(Some("unknown"))).unwrap(), SelfSpot::Unknown);
        assert!(read(base(Some("yes"))).is_err());
    }

    #[test]
    fn wfd_bans_wsjt_modes_but_never_rtty_or_sstv() {
        let wfd = ruleset(FdEvent::WinterFd, 2026);
        // The whole WSJT suite is out at WFD, in the sponsor's own words for 2027
        // (winterfieldday.org rules, read 2026-10-08): "WSJT modes include: FT2, FST4, FT4,
        // FT8, JT4, JT9, JT65, Q65, MSK144, WSPR, FST4W, and Echo." FT2, which this build
        // ships, is the one the list lacked…
        for m in [
            "FT2", "FST4", "FT4", "FT8", "JT4", "JT9", "JT65", "Q65", "MSK144", "WSPR", "FST4W",
            "ECHO",
        ] {
            assert!(wfd.mode_banned(m), "{m} is banned at WFD");
        }
        assert!(wfd.mode_banned(" ft8 "), "case-insensitive + trimmed");
        // …while RTTY and SSTV are explicitly legal Digital, and the classic
        // mode classes are untouched. A legacy row with no recorded actual
        // mode is never flagged. JTTY is not a WSJT mode on the sponsor's list:
        // "it's allowed for WFD 2027" (winterfieldday.org, 2026-10-04).
        for m in ["RTTY", "SSTV", "JTTY", "CW", "SSB", ""] {
            assert!(!wfd.mode_banned(m), "{m:?} is not banned at WFD");
        }
        // ARRL FD bans nothing.
        let sfd = ruleset(FdEvent::ArrlFd, 2026);
        assert!(sfd.banned_modes.is_empty());
        assert!(!sfd.mode_banned("FT8"));
    }

    // ---- the state QSO parties (batch 8) ----------------------------------

    /// A shipped QSO-party ruleset by event id. Every one of these is reached the way
    /// the app reaches it — through the fallible lookup — so a test cannot pass by
    /// consulting a `static` the loader never produced.
    fn party(event: &str) -> &'static FdRuleset {
        ruleset_by_id(event, CURRENT_RULES_YEAR)
            .unwrap_or_else(|| panic!("the seed must carry {event}"))
    }

    fn domain_of(rs: &FdRuleset, id: &str) -> &'static crate::contest::Domain {
        rs.domains
            .iter()
            .copied()
            .find(|d| d.id == id)
            .unwrap_or_else(|| panic!("{} must declare the {id} domain", rs.event))
    }

    /// ⭐⭐ **THE TEXAS FINDING, and it is the most important assertion in this batch.**
    ///
    /// txqp.net's rules page says logs *"must use the approved **four-letter** county
    /// abbreviation for the exchange"* — and the sponsor's OWN official list, on
    /// `?page_id=90`, contains **two three-letter codes: `BEE` (Bee) and `LEE` (Lee)**.
    /// 252 + 2 = 254.
    ///
    /// A validator written to the sponsor's PROSE rejects two real Texas counties. The
    /// operator who pays for that is a Texas mobile in Bee or Lee county, and what they
    /// get is an **unsubmittable log** for every QSO made from it — §13's first-named
    /// risk, arriving through a rule that reads like a safe simplification.
    ///
    /// **The `len == 4` rule below is the negative control**, and it is in the test on
    /// purpose: without it this is just a count, and a count cannot show that the
    /// obvious implementation is the wrong one. It must reject exactly Bee and Lee.
    #[test]
    fn txqp_ships_the_sponsors_254_counties_and_bee_and_lee_are_valid() {
        let tx = domain_of(party("txqp"), "tx_counties");
        assert_eq!(tx.values.len(), 254, "the sponsor's list is 254 entries");
        let codes: Vec<&str> = tx.values.iter().map(|(c, _)| *c).collect();
        assert_eq!(
            codes
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            254,
            "no duplicate codes"
        );

        // The whole point: the two three-letter codes are members.
        for (code, name) in [("BEE", "Bee"), ("LEE", "Lee")] {
            assert!(
                tx.contains(code),
                "{code} must validate — it is a real county"
            );
            assert_eq!(
                tx.values.iter().find(|(c, _)| *c == code).map(|(_, n)| *n),
                Some(name),
                "{code} is {name} county"
            );
        }

        // NEGATIVE CONTROL — the validator the sponsor's prose describes. It must
        // reject exactly the two, and nothing else: that is what makes "254" evidence
        // rather than arithmetic.
        let prose_rule = |c: &&str| c.len() == 4;
        let rejected: Vec<&str> = codes.iter().copied().filter(|c| !prose_rule(c)).collect();
        assert_eq!(
            rejected,
            vec!["BEE", "LEE"],
            "a four-letter-only validator rejects exactly Bee and Lee"
        );
        assert_eq!(
            codes.iter().filter(|c| prose_rule(c)).count(),
            252,
            "252 four-letter + 2 three-letter = 254"
        );

        // The codes are the sponsor's, not generated from the names — the scheme is
        // irregular and a first-four-letters rule gets these wrong.
        let mut generated_would_differ = 0;
        for (code, name) in [
            ("BZIA", "Brazoria"),
            ("BZOS", "Brazos"),
            ("CMRN", "Cameron"),
            ("COLN", "Collin"),
            ("COLW", "Collingsworth"),
            ("COML", "Comal"),
            ("COMA", "Comanche"),
            ("DALM", "Dallam"),
            ("DALS", "Dallas"),
        ] {
            assert_eq!(
                tx.values.iter().find(|(c, _)| *c == code).map(|(_, n)| *n),
                Some(name),
                "{code} is the sponsor's code for {name}"
            );
            if &name.to_ascii_uppercase()[..4] != code {
                generated_would_differ += 1;
            }
            // …and most of them are cases a first-four-letters rule gets WRONG.
            // (Comanche → COMA is the one that happens to agree, which is why the
            // scheme has to be taken from the list rather than inferred from a
            // sample that looks regular.)
        }
        assert_eq!(
            generated_would_differ, 8,
            "8 of these 9 sponsor codes are not the county name's first four letters"
        );
    }

    /// ⭐ **The Ohio QSO Party is THREE roles** (§2.3), because ohqp.org publishes
    /// three sending behaviours with a domain for each. A two-role model ships a DX
    /// entrant the wrong exchange, and that error would reach the air.
    ///
    /// The `w_ve` selector list is the other half: the sponsor puts KH6/KL7 in the
    /// W/VE role explicitly, so a list built from the CONUS states would give a KL7
    /// entrant the DX role.
    #[test]
    fn ohqp_declares_three_roles_and_the_w_ve_list_includes_ak_and_hi() {
        let oh = party("ohqp");
        let roles = oh.exchange.roles;
        assert_eq!(
            roles.iter().map(|r| r.id).collect::<Vec<_>>(),
            ["in_state", "w_ve", "dx"],
            "three roles, in the order the sponsor states them"
        );
        // Every role sends and receives the same two slots; what differs is the value
        // the QTH slot can carry, which is what `OneOf` expresses.
        for r in roles {
            assert_eq!(r.sends, ["RST", "QTH"], "role {}", r.id);
            assert_eq!(r.receives, ["RST", "QTH"], "role {}", r.id);
        }
        let Some(RoleSelectorProbe::Location(list)) = roles
            .iter()
            .find(|r| r.id == "w_ve")
            .map(|r| RoleSelectorProbe::of(&r.selector))
        else {
            panic!("w_ve selects on location");
        };
        for s in ["AK", "HI", "OH"] {
            let want = s != "OH";
            assert_eq!(
                list.contains(&s),
                want,
                "{s} in the W/VE selector list: expected {want}"
            );
        }
        assert_eq!(list.len(), 61, "the sponsor's 62 codes less DX");
        // The DX role is the trailing catch-all `ContestSession::role` falls through
        // to, and the file says so rather than relying on ordering alone.
        assert!(matches!(
            roles.last().map(|r| r.selector),
            Some(crate::contest::RoleSelector::Always)
        ));
        // The two multiplier universes the sponsor publishes: 88 counties for
        // everyone, and 150 (88 + 62) for an Ohio station.
        assert_eq!(domain_of(oh, "oh_counties").values.len(), 88);
        assert_eq!(domain_of(oh, "oh_mults").values.len(), 62);
        // The sponsor's own typo is shipped verbatim — the ROBOT matches on the code,
        // and "fixing" a name here would put a display string out of step with it.
        assert_eq!(
            domain_of(oh, "oh_counties")
                .values
                .iter()
                .find(|(c, _)| *c == "AUGL")
                .map(|(_, n)| *n),
            Some("Auglaze"),
            "the sponsor spells Auglaize this way"
        );
    }

    /// A read-only view of a selector, so a test can assert on the location list
    /// without matching a three-arm enum inline four times.
    enum RoleSelectorProbe {
        Location(&'static [&'static str]),
        Other,
    }
    impl RoleSelectorProbe {
        fn of(s: &crate::contest::RoleSelector) -> Self {
            match s {
                crate::contest::RoleSelector::MyLocationIn(l) => Self::Location(l),
                _ => Self::Other,
            }
        }
    }

    /// Every county domain is the size the sponsor's own list is, counted off that
    /// list rather than read off a stated total — which is exactly how `BEE`/`LEE`
    /// surfaced, since no stated total would have shown them.
    #[test]
    fn every_qso_party_county_domain_is_the_sponsors_own_list() {
        for (event, domain, n) in [
            ("tnqp", "tn_counties", 95),
            ("ohqp", "oh_counties", 88),
            ("ohqp", "oh_mults", 62),
            ("cqp", "ca_counties", 58),
            ("cqp", "cqp_states", 63),
            ("txqp", "tx_counties", 254),
            // NYQP: the 62 counties of the rules PDF, repeated code for code by the county
            // checklist PDF and CSV; and what everyone else sends — the 50 states less New
            // York (whose stations send a county) plus the 13 provinces of the rules'
            // "CANADIAN MULTIPLIER LIST".
            ("nyqp", "ny_counties", 62),
            ("nyqp", "ny_mults", 62),
        ] {
            let d = domain_of(party(event), domain);
            assert_eq!(d.values.len(), n, "{event}/{domain}");
            assert!(
                d.values.iter().all(|(c, l)| !c.is_empty() && !l.is_empty()),
                "{event}/{domain}: every value is a code AND a name"
            );
        }
        // The non-obvious TNQP mappings, which a first-four-letters rule gets wrong.
        let tn = domain_of(party("tnqp"), "tn_counties");
        for (code, name) in [
            ("HARD", "Hardeman"),
            ("HARN", "Hardin"),
            ("VANB", "Van Buren"),
        ] {
            assert_eq!(
                tn.values.iter().find(|(c, _)| *c == code).map(|(_, n)| *n),
                Some(name)
            );
        }
        // CQP's state list is the 63 subdivision codes and carries no DC: the sponsor
        // labels MD "Maryland & DC".
        let ca = domain_of(party("cqp"), "cqp_states");
        assert!(!ca.contains("DX"), "DX is its own domain in CQP");
        assert!(!ca.contains("DC"), "CQP has no DC code");
        assert_eq!(
            ca.values.iter().find(|(c, _)| *c == "MD").map(|(_, n)| *n),
            Some("Maryland & DC")
        );
    }

    /// Each party's exchange, dupe rule, points and multiplier scope are the sponsor's
    /// own — and each one loads through the real table, so this is the ruleset the app
    /// would run, not a fixture.
    #[test]
    fn every_qso_party_ruleset_loads_with_the_sponsors_shape() {
        for (event, contest_id, slots, pts, scope) in [
            (
                "tnqp",
                "TN-QSO-PARTY",
                ["RST", "QTH"],
                [3, 3, 3],
                MultScope::PerBand,
            ),
            (
                "ohqp",
                "OH-QSO-PARTY",
                ["RST", "QTH"],
                [1, 2, 0],
                MultScope::PerMode,
            ),
            (
                "cqp",
                "CA-QSO-PARTY",
                ["NR", "QTH"],
                [3, 3, 0],
                MultScope::PerLog,
            ),
            (
                "txqp",
                "TX-QSO-PARTY",
                ["RST", "QTH"],
                [2, 3, 3],
                MultScope::PerLog,
            ),
            // ⚠️ ILQP's ADIF id is the odd one: `IL QSO Party`, spaces and mixed case,
            // which is ADIF 3.1.7's own enumeration value. The Cabrillo token is the
            // SPONSOR's `ILLINOIS QSO PARTY` (see `contest::cabrillo`'s map).
            (
                "ilqp",
                "IL QSO Party",
                ["RST", "QTH"],
                [1, 2, 2],
                MultScope::PerLog,
            ),
            // NYQP: phone 1, CW 2, RTTY or other digital 3, all "per band"; multipliers
            // once per LOG ("Maximum of 125 multipliers" is only reachable that way).
            (
                "nyqp",
                "NY-QSO-PARTY",
                ["RST", "QTH"],
                [1, 2, 3],
                MultScope::PerLog,
            ),
        ] {
            let rs = party(event);
            assert_eq!(rs.contest_id, contest_id);
            assert_eq!(rs.rules_year, 2026);
            for r in rs.exchange.roles {
                assert_eq!(r.sends, slots, "{event} role {} sends", r.id);
                assert_eq!(r.receives, slots, "{event} role {} receives", r.id);
            }
            let PointsRule::ByModeClass(p) = rs.scoring.qso_points else {
                panic!("{event} prices by mode class, not by relation");
            };
            assert_eq!([p.ph, p.cw, p.dig], pts, "{event} QSO points");
            assert!(
                !rs.scoring.multipliers.is_empty(),
                "{event} counts a geographic multiplier"
            );
            for m in rs.scoring.multipliers {
                assert!(
                    matches!(m.scope, s if s == scope),
                    "{event} mult {} scope",
                    m.id
                );
            }
            // A QSO party has no post-multiplier at all — not a power tier, not
            // objectives, and not the claimed bonus menu (see the seed's
            // `_provenance`: TNQP's and TXQP's bonuses are COMPUTED, and this build
            // does not compute them).
            assert!(
                rs.scoring.post.is_empty(),
                "{event} declares no post-multiplier"
            );
            assert!(
                rs.scoring.power_tiers().is_none(),
                "{event} has no power tier"
            );
            assert!(rs.bonuses.is_empty() && rs.objectives.is_empty());
            // Both halves of the mobile rule, which is what the whole batch is for.
            assert_eq!(rs.dupe_rule.by_fields, ["QTH"], "{event}: they moved");
            assert_eq!(rs.dupe_rule.by_sent_fields, ["QTH"], "{event}: I moved");
            assert!(rs.dupe_rule.by_call && rs.dupe_rule.by_band && rs.dupe_rule.by_mode_class);
        }
    }

    /// ⭐ **The two parties whose score is knowingly incomplete SAY SO in data**, so
    /// the omission reaches the operator's screen instead of living in a provenance
    /// block nobody reads. The two whose score is complete must NOT carry a note —
    /// a note on every event is a note nobody reads either.
    #[test]
    fn the_computed_bonus_omission_is_declared_where_it_applies_and_only_there() {
        for event in ["tnqp", "txqp"] {
            assert!(
                !party(event).score_note_key.is_empty(),
                "{event} computes bonuses this build does not, and must say so"
            );
        }
        // ⭐ ILQP is the third: its bonus stations ARE computed (they are in the log,
        // not on a menu), so its score omits nothing and it carries no note. NYQP names
        // no bonus at all: points times multipliers is the whole of it.
        for event in ["ohqp", "cqp", "ilqp", "nyqp"] {
            assert!(
                party(event).score_note_key.is_empty(),
                "{event}'s score is complete — no note"
            );
        }
        for e in FdEvent::ALL {
            assert!(
                ruleset(e, CURRENT_RULES_YEAR).score_note_key.is_empty(),
                "neither Field Day event's score omits anything"
            );
        }
    }

    /// The window parameters reproduce each sponsor's own stated instants for 2026.
    ///
    /// ⚠️ TNQP is why `start_hour_utc` reaches 47: the sponsor's PDF publishes
    /// *"1700z Sunday, September 6 until 0300z Monday, September 7, 2026"* and no
    /// annual rule at all, so the only expressible reading is the SUNDAY of the first
    /// full September weekend — 41 hours from 0000Z on that Saturday.
    #[test]
    fn the_qso_party_windows_reproduce_the_sponsors_2026_instants() {
        let at = |y, m, d, h: u64| days_from_civil(y, m, d) as u64 * 86_400 + h * 3600;
        for (event, start, end) in [
            // 1700Z Sun 6 Sep 2026 → 0300Z Mon 7 Sep 2026.
            ("tnqp", at(2026, 9, 6, 17), at(2026, 9, 7, 3)),
            // "fourth Saturday of August … 1600Z Saturday until 0400Z Sunday."
            ("ohqp", at(2026, 8, 22, 16), at(2026, 8, 23, 4)),
            // 1600 UTC 3 Oct 2026 → 2200 UTC 4 Oct 2026.
            ("cqp", at(2026, 10, 3, 16), at(2026, 10, 4, 22)),
            // "third weekend … from 1400Z on SATURDAY … to 2000Z on SUNDAY" — the
            // OUTER ENVELOPE; the sponsor's 0200Z–1400Z Sunday break is not
            // expressible and is recorded in `_provenance`.
            ("txqp", at(2026, 9, 19, 14), at(2026, 9, 20, 20)),
            // "October 17, 2026, from 14:00 UTC through 01:59 UTC."
            ("nyqp", at(2026, 10, 17, 14), at(2026, 10, 18, 2)),
        ] {
            let w = party(event).event_window(2026);
            assert_eq!(w.start_unix, start, "{event} start");
            assert_eq!(w.end_unix, end, "{event} end");
        }
    }

    /// ⭐⭐ **EVERY SENT SLOT HAS A DECLARED SOURCE** (§2.5, §3.4) — the rule that makes
    /// batch 9 onward genuinely data-only.
    ///
    /// The failure it closes is not hypothetical. Sweepstakes' role sends a `CK` (the
    /// year the operator was first licensed) and a `SEC`; batch 8 added
    /// `contest_qth_*` for the QSO parties and batch 9 added nothing, so both slots
    /// had **no source anywhere in the build and no check said so**. What that looks
    /// like on the day is an operator at 1400 on contest Saturday who cannot fill
    /// their own exchange. With this rule the rules file does not load.
    ///
    /// Each arm below has its positive control on the same file, because a validator
    /// that refused everything would pass the refusals alone.
    #[test]
    fn a_sent_slot_with_no_declared_source_is_refused_and_the_same_file_with_one_loads() {
        // Field Day's own CLASS slot: sent by its one role, sourced from `fd_class`.
        let at = |f: &dyn Fn(&mut serde_json::Value)| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            f(&mut v);
            parse_spec(&v.to_string())
        };
        let src = |v: &mut serde_json::Value, s: &str| {
            v["rulesets"][0]["exchange"]["fields"][0]["source"] = s.into();
        };

        // (a) No source at all.
        let e = at(&|v| src(v, "")).unwrap_err();
        assert!(
            e.contains("CLASS") && e.contains("no source"),
            "names the slot and what is missing: {e}"
        );

        // (b) A source this build cannot supply — a settings field that does not
        // exist. This is the arm that would have caught the Sweepstakes blocker.
        let e = at(&|v| src(v, "setting:first_licensed_year")).unwrap_err();
        assert!(
            e.contains("CLASS") && e.contains("first_licensed_year"),
            "names the slot and the source it cannot supply: {e}"
        );

        // (c) A derivation this build does not know.
        let e = at(&|v| src(v, "derived:vibes")).unwrap_err();
        assert!(e.contains("derived:vibes"), "{e}");

        // (d) `derived:` is not an escape hatch: a derivation is only usable when
        // every setting it is built FROM is one this build carries.
        assert!(
            SENT_SLOT_DERIVATIONS
                .iter()
                .all(|(_, ins)| ins.iter().all(|i| SENT_SLOT_SETTINGS.contains(i))),
            "every derivation's inputs are declared settings"
        );

        // (e) A slot NO role sends must not claim a source it can never use.
        let e = at(&|v| {
            v["rulesets"][0]["exchange"]["roles"][0]["sends"] = serde_json::json!(["SECTION"]);
            v["rulesets"][0]["exchange"]["roles"][0]["constant_sent"] = serde_json::json!([]);
        })
        .unwrap_err();
        assert!(
            e.contains("CLASS") && e.contains("no role sends it"),
            "a received-only slot declares no source: {e}"
        );

        // POSITIVE CONTROLS — every legal source shape, on the same file.
        for good in [
            "constant",
            "serial",
            "setting:fd_class",
            "setting:contest_check",
            "setting:mygrid",
            "derived:my_location",
            // ILQP's variant of the same slot, whose DX entrants send their country.
            "derived:my_location_or_typed",
        ] {
            assert!(
                at(&|v| src(v, good)).is_ok(),
                "{good} is a source this build can supply"
            );
        }
        // …and the untouched seed, which is the file that actually ships.
        assert!(parse_spec(SEED).is_ok());
    }

    /// ⭐ **`always` may be the LAST role, and only the last** — the relaxation the
    /// QSO parties need, with the rule it relaxes still enforced.
    ///
    /// §2.3's own worked Ohio example ends `role "dx": Always` three roles deep, and
    /// that is the catch-all `ContestSession::role` documents itself as falling
    /// through to; the earlier "must be the ONLY role" refused it. What has not
    /// changed is the reason the rule exists — a role AFTER an unconditional one could
    /// never be reached.
    #[test]
    fn always_may_be_the_last_role_but_never_an_earlier_one() {
        let with_roles = |roles: serde_json::Value| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["exchange"]["roles"] = roles;
            parse_spec(&v.to_string())
        };
        let role = |id: &str, sel: serde_json::Value| {
            serde_json::json!({
                "id": id, "selector": sel,
                "sends": ["CLASS", "SECTION"], "receives": ["CLASS", "SECTION"],
                "constant_sent": []
            })
        };
        let loc = serde_json::json!({ "type": "my_location_in", "locations": ["OH"] });
        let always = serde_json::json!({ "type": "always" });

        // Last: legal. This is the shape all four QSO parties ship.
        assert!(with_roles(serde_json::json!([
            role("in_state", loc.clone()),
            role("dx", always.clone())
        ]))
        .is_ok());
        // Only: still legal — both Field Day events.
        assert!(with_roles(serde_json::json!([role("", always.clone())])).is_ok());
        // First of two: refused, and the message says why.
        let e = with_roles(serde_json::json!([
            role("dx", always.clone()),
            role("in_state", loc.clone())
        ]))
        .unwrap_err();
        assert!(e.contains("always") && e.contains("LAST"), "{e}");
        // Middle of three: refused too — "last" is not "not first".
        let e = with_roles(serde_json::json!([
            role("in_state", loc.clone()),
            role("dx", always.clone()),
            role("w_ve", loc.clone())
        ]))
        .unwrap_err();
        assert!(e.contains("always"), "{e}");
    }

    /// A scoring model with no post-multiplier declares no power tiers, and a model
    /// that HAS one still must — both directions, because one is half a test.
    #[test]
    fn the_none_scoring_model_declares_no_power_tiers_and_the_others_still_must() {
        let at = |f: &dyn Fn(&mut serde_json::Value)| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            f(&mut v);
            parse_spec(&v.to_string())
        };
        // arrlfd is `powered_multiplier`; the QSO parties are `none`.
        let party_ix = |v: &serde_json::Value| {
            v["rulesets"]
                .as_array()
                .unwrap()
                .iter()
                .position(|r| r["event"] == "tnqp")
                .expect("the seed carries tnqp")
        };
        let e = at(&|v| {
            let i = party_ix(v);
            v["rulesets"][i]["scoring"]["power_tiers"] = serde_json::json!([1, 2, 5]);
        })
        .unwrap_err();
        assert!(e.contains("none") && e.contains("power_tiers"), "{e}");
        // The old rule, unchanged, on a model that does apply a power multiplier.
        let e = at(&|v| v["rulesets"][0]["scoring"]["power_tiers"] = serde_json::json!([]))
            .unwrap_err();
        assert!(e.contains("empty power_tiers"), "{e}");
        // POSITIVE CONTROL: the seed as it ships has both shapes in it and loads.
        assert!(parse_spec(SEED).is_ok());
    }

    /// `start_hour_utc` counts from 0000Z on the anchor Saturday and reaches 47, which
    /// is the only way TNQP's Sunday start is expressible. 48 is still refused.
    #[test]
    fn a_window_start_hour_spans_the_weekend_but_stops_at_48() {
        let at = |h: u64| {
            let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
            v["rulesets"][0]["window"]["start_hour_utc"] = h.into();
            parse_spec(&v.to_string())
        };
        assert!(at(41).is_ok(), "1700Z on the Sunday");
        assert!(at(47).is_ok());
        assert!(at(48).unwrap_err().contains("start_hour_utc 48"));
    }

    /// ⭐ **Each ruleset round-trips.** The seed is parsed, re-serialised through serde,
    /// and parsed again; the table built from the second pass must be the same table.
    ///
    /// This is not ceremony. `build` LEAKS its way to `&'static` and the exchange block
    /// is the one part of a ruleset with nested, recursive shape (`one_of` arms inside a
    /// slot kind inside a field inside an exchange) — a `KindSpec` arm that serialised
    /// under a name `KindSpec` does not deserialise would be invisible until a rules
    /// PUSH, which is the one path where nothing in this repo would catch it.
    #[test]
    fn every_ruleset_survives_a_serde_round_trip_unchanged() {
        let once: serde_json::Value = serde_json::from_str(SEED).unwrap();
        let twice = serde_json::to_string(&once).expect("the seed re-serialises");
        let a = build(parse_spec(SEED).expect("the seed parses"));
        let b = build(parse_spec(&twice).expect("and parses again after a round trip"));
        assert_eq!(
            a.rulesets.len(),
            23,
            "two Field Day events + six QSO parties + both Sweepstakes weekends + \
             CQ WW's two and CQ WPX's two + ARRL VHF's three runnings + CQ WW RTTY + \
             the ARRL RTTY Roundup + the WAE DX Contest's three runnings + the ARRL 10-Meter \
             Contest"
        );
        assert_eq!(a.rulesets.len(), b.rulesets.len());
        for (x, y) in a.rulesets.iter().zip(b.rulesets) {
            assert_eq!(x.event, y.event);
            assert_eq!(x.contest_id, y.contest_id);
            assert_eq!(x.rules_year, y.rules_year);
            assert_eq!(x.scoring, y.scoring, "{}: scoring", x.event);
            assert_eq!(x.dupe_rule, y.dupe_rule, "{}: dupe", x.event);
            assert_eq!(x.window, y.window, "{}: window", x.event);
            assert_eq!(x.score_note_key, y.score_note_key);
            // The exchange, in full: slots (keys, kinds, adif tags, labels) and roles
            // (ids, selectors, send/receive order). `ExchangeSpec` is `PartialEq` all
            // the way down, so this compares the recursive `one_of` arms too.
            assert_eq!(x.exchange, y.exchange, "{}: exchange", x.event);
            assert_eq!(
                x.cabrillo_columns, y.cabrillo_columns,
                "{}: cabrillo",
                x.event
            );
            assert_eq!(
                x.cabrillo_headers, y.cabrillo_headers,
                "{}: headers",
                x.event
            );
            assert_eq!(
                (x.cabrillo_entry_headers, x.entry_classes),
                (y.cabrillo_entry_headers, y.entry_classes),
                "{}: entry headers",
                x.event
            );
            assert_eq!(
                x.cabrillo_location, y.cabrillo_location,
                "{}: location",
                x.event
            );
            assert_eq!(
                x.cabrillo_location_slot, y.cabrillo_location_slot,
                "{}: location slot",
                x.event
            );
            assert_eq!(
                x.cabrillo_location_setting, y.cabrillo_location_setting,
                "{}: location setting",
                x.event
            );
            assert_eq!(
                (
                    x.cabrillo_transmitter_categories,
                    x.cabrillo_overlay_categories,
                    x.cabrillo_address_headers,
                    x.cabrillo_soapbox
                ),
                (
                    y.cabrillo_transmitter_categories,
                    y.cabrillo_overlay_categories,
                    y.cabrillo_address_headers,
                    y.cabrillo_soapbox
                ),
                "{}: declarations",
                x.event
            );
            assert_eq!(
                (
                    x.cabrillo_band_categories,
                    x.cabrillo_mode_category,
                    x.cabrillo_mode_categories,
                    x.cabrillo_multi_op_mode_category,
                    x.cabrillo_required
                ),
                (
                    y.cabrillo_band_categories,
                    y.cabrillo_mode_category,
                    y.cabrillo_mode_categories,
                    y.cabrillo_multi_op_mode_category,
                    y.cabrillo_required
                ),
                "{}: category lines",
                x.event
            );
            assert_eq!(x.bands, y.bands, "{}: bands", x.event);
            assert_eq!(
                x.location_aliases, y.location_aliases,
                "{}: location aliases",
                x.event
            );
            assert_eq!(
                x.domains.len(),
                y.domains.len(),
                "{}: domain count",
                x.event
            );
            for (dx, dy) in x.domains.iter().zip(y.domains) {
                assert_eq!(dx, dy, "{}: domain {}", x.event, dx.id);
            }
        }
        // POSITIVE CONTROL. Comparing two builds of the same bytes would pass even if
        // `build` dropped a field entirely, so prove the comparison DISCRIMINATES: a
        // ruleset whose exchange really is different must not compare equal.
        let mut altered = once.clone();
        altered["rulesets"][0]["exchange"]["fields"][0]["required"] = false.into();
        let c = build(parse_spec(&altered.to_string()).expect("still valid"));
        assert_ne!(
            a.rulesets[0].exchange, c.rulesets[0].exchange,
            "the exchange comparison must be able to fail"
        );
    }

    /// A copy of the seed with the `meta` of ruleset `event` replaced, parsed.
    fn with_meta(event: &str, meta: serde_json::Value) -> Result<FileSpec, String> {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        let r = v["rulesets"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|r| r["event"] == event)
            .expect("the seed carries it");
        r["meta"] = meta;
        parse_spec(&v.to_string())
    }

    /// ⭐ **Every contest the bundled rules carry names itself**: a name and a short name, which
    /// is what the picker, the header and every sentence that names a contest read. A seeded row
    /// without them would reach the picker as its id.
    #[test]
    fn every_seeded_ruleset_names_itself_in_its_meta() {
        let nameless: Vec<&str> = table()
            .rulesets
            .iter()
            .filter(|r| r.meta.name.is_empty() || r.meta.short.is_empty())
            .map(|r| r.event)
            .collect();
        assert!(
            nameless.is_empty(),
            "seeded without a meta name: {nameless:?}"
        );
        // POSITIVE CONTROL: a row whose meta names nothing is seen by the same filter.
        let bare = build(with_meta("ohqp", serde_json::json!({})).expect("meta is optional"));
        let found: Vec<&str> = bare
            .rulesets
            .iter()
            .filter(|r| r.meta.name.is_empty())
            .map(|r| r.event)
            .collect();
        assert_eq!(found, ["ohqp"]);
    }

    /// The block is optional and older files carry none: a ruleset without `meta` loads, with an
    /// empty one.
    #[test]
    fn a_ruleset_without_meta_loads_with_an_empty_one() {
        let mut v: serde_json::Value = serde_json::from_str(SEED).unwrap();
        for r in v["rulesets"].as_array_mut().unwrap() {
            r.as_object_mut().unwrap().remove("meta");
        }
        let t = build(parse_spec(&v.to_string()).expect("a file without meta loads"));
        assert!(t.rulesets.iter().all(|r| r.meta == ContestMeta::default()));
    }

    /// ⭐ **A `meta` block that is present is checked, each fault refused by name** — and the same
    /// insertions with good values load (the positive control for each).
    #[test]
    fn a_malformed_meta_is_refused_by_name() {
        use serde_json::json;
        let refused = |meta: serde_json::Value, want: &str| {
            let e = with_meta("ilqp", meta).expect_err(want);
            assert!(e.contains(want), "{e} should name {want}");
        };
        refused(json!({"name": "Two\nlines"}), "meta.name");
        refused(json!({"short": " padded"}), "meta.short");
        refused(json!({"badge": "x".repeat(81)}), "meta.badge");
        refused(json!({"sponsor": "Not a token"}), "meta.sponsor");
        refused(json!({"modes": ["cw"]}), "meta.modes");
        refused(
            json!({"rules_url": "http://example.org/"}),
            "meta.rules_url",
        );
        refused(json!({"submit": "ftp://example.org/"}), "meta.submit");
        refused(json!({"min_off_minutes": 601}), "meta.min_off_minutes");
        refused(json!({"since_build": "next"}), "meta.since_build");
        refused(
            json!({"domain_groups": {"oh_counties": [{"label": "OH"}]}}),
            "does not declare",
        );
        refused(
            json!({"domain_groups": {"il_mults": [{"label": "W", "codes": ["ZZ"]}]}}),
            "not a value",
        );
        refused(
            json!({"domain_groups": {"il_mults": [{"label": "W"}, {"label": "X"}]}}),
            "at most one",
        );
        refused(
            json!({"domain_groups": {"il_mults": [{"label": "W", "codes": ["IN"]}]}}),
            "leaves values out",
        );
        refused(
            json!({"domain_groups": {"il_mults": [{"label": "W", "codes": ["IN"]}, {"label": "X", "codes": ["IN"]}, {"label": "R"}]}}),
            "two groups",
        );
        // POSITIVE CONTROLS: every key, well formed.
        let ok = with_meta(
            "ilqp",
            json!({
                "name": "Illinois QSO Party", "short": "ILQP", "badge": "IL", "sponsor": "WIARC",
                "group": "qso_party", "modes": ["CW", "PH", "FT8"], "rules_url": "https://w9awe.org/ilqp/",
                "submit": "n9jf@arrl.net", "min_off_minutes": 600, "since_build": "1.27.0-beta.1",
                "domain_groups": {"il_mults": [{"label": "W"}, {"label": "VE", "codes": ["ON"]}]},
            }),
        );
        let t = build(ok.expect("a well-formed meta loads"));
        let il = t.rulesets.iter().find(|r| r.event == "ilqp").unwrap();
        assert_eq!(il.meta.since_build, "1.27.0-beta.1");
        assert_eq!(il.meta.domain_groups[0].1[1].codes, ["ON"]);
        assert!(with_meta("ilqp", json!({"submit": "https://w9awe.org/"})).is_ok());
    }

    /// ⭐ **`since_build` greys a contest on an older build and nothing else** — compared as a
    /// version, a pre-release counting as its release, and a build that never said which it is
    /// refusing nothing.
    #[test]
    fn since_build_names_the_build_a_contest_needs_only_when_this_one_is_older() {
        let t = build(
            with_meta(
                "tnqp",
                serde_json::json!({"name": "T", "short": "T", "since_build": "1.27.0"}),
            )
            .unwrap(),
        );
        let tn = t.rulesets.iter().find(|r| r.event == "tnqp").unwrap();
        assert_eq!(tn.needs_build("1.26.1"), Some("1.27.0"));
        assert_eq!(
            tn.needs_build("1.9.9"),
            Some("1.27.0"),
            "a version, not a string"
        );
        assert_eq!(tn.needs_build("1.27.0"), None);
        assert_eq!(tn.needs_build("1.27.0-beta.2"), None);
        assert_eq!(tn.needs_build("1.100.0"), None);
        assert_eq!(tn.needs_build("2.0.0"), None);
        assert_eq!(tn.needs_build(""), None, "an unknown build refuses nothing");
        // Every seeded contest runs on every build.
        assert!(table()
            .rulesets
            .iter()
            .all(|r| r.needs_build("0.0.1").is_none()));
    }

    /// ⭐ **The picker's list is every contest the table offers, once each, in the file's order.**
    #[test]
    fn rulesets_lists_each_contest_once_in_the_files_order() {
        let listed: Vec<&str> = rulesets().iter().map(|r| r.event).collect();
        let mut file: Vec<&str> = Vec::new();
        for r in table().rulesets {
            if !file.contains(&r.event) {
                file.push(r.event);
            }
        }
        assert_eq!(listed, file);
        assert!(listed.len() >= 22, "{listed:?}");
        assert!(!listed.iter().any(|id| id.starts_with(custom::ID_PREFIX)));
    }
}
