//! The contest session — a DURABLE object with its own lifecycle.
//!
//! ⭐ **The load-bearing rule of this module: the sent exchange is a per-ROW value.
//! The session holds only the CURRENT one.** [`ContestSession::my_exchange`] is the
//! SOURCE a new row copies from; it is never the RECORD of a row already logged. A
//! mobile changes it mid-contest and every row already in the log must keep what it
//! actually sent.
//!
//! ⭐ **And it has no renderer.** `my_exchange` is a bare `Vec<FieldValue>` with no
//! `Display`, no `to_string` and no join helper anywhere in this crate. The one
//! function that renders a sent exchange is
//! [`sent_exchange`](super::render::sent_exchange), and it takes a ROW. Writing the
//! defect this module exists to prevent therefore requires hand-rolling a `format!`
//! over a vector of structs — which is visible in review, instead of looking exactly
//! like correct code. Three separate emitters had that defect before the rule existed;
//! `render.rs`'s `no_renderer_reaches_a_session` guard is what keeps a fourth from
//! being written.
//!
//! **Lifecycle: restored, never rebuilt.** Entering a contest mode RESTORES an open
//! session and creates one only when none is open. Rebuilding it from settings on
//! every mode entry is what made a Run↔S&P toggle silently revert an "I moved" — the
//! rows after the toggle went back to sending the old county, on the air.
use super::spec::{ExchangeSpec, FieldValue, RoleSelector, RoleSpec};

/// Where the operator is, as DECLARED — the durable input, not the derived output.
///
/// A mobile crossing a state line changes ROLE, not just QTH, so a resolved-once
/// `role: String` cannot follow it. The session stores this and
/// [`ContestSession::role`] is a function of it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MyLocation {
    /// The county I am in, for a QSO party's in-state role. `None` everywhere else.
    pub county: Option<String>,
    /// My state or province — and, for Field Day, my ARRL/RAC section, which is
    /// what Cabrillo's `LOCATION` header means for that event (§6.1).
    pub state: String,
    /// I am outside the W/VE role space entirely (the `dx` role of a QSO party).
    pub dxcc: bool,
}

/// ⭐ **Why a station that is probably in the USA or Canada (or in Alaska, Hawaii or Mexico,
/// where the contest has them send a state) is about to send the DX exchange** — see
/// [`ContestSession::location_warning`].
///
/// Data, not a sentence: the surfaces that show it (the contest strip, Settings, the
/// contest-start notice) word it in the operator's language.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocationWarning {
    /// What the operator's state field holds, trimmed and upper-cased — `""` when
    /// nothing is set.
    pub typed: String,
    /// The W/VE QTH codes `typed` most likely means, in the exchange's own order —
    /// empty when there is nothing to suggest. Several means the value is ambiguous
    /// (`NL` is both `NF` and `LB`) and the operator picks; nothing here guesses.
    pub hints: Vec<&'static str>,
    /// The DXCC entity the station's own call places it in (cty.dat's spelling:
    /// `"United States"`, `"Canada"`, `"Alaska"`, `"Hawaii"`, `"Mexico"`), so the surfaces
    /// can name the country the operator is probably in.
    pub entity: &'static str,
}

/// The DXCC entities whose stations send a W/VE QTH: cty.dat's own spellings, which
/// src-tauri pins against the real country file. Alaska and Hawaii are entities of
/// their own there, and CQ WW RTTY counts them as countries only.
const W_VE_ENTITIES: [&str; 2] = ["United States", "Canada"];

/// ⭐ **The entities whose stations send a QTH only where the contest lists them**, each with
/// the code that says it does: the ARRL 10-Meter Contest's W/VE side takes Alaska, Hawaii and
/// Mexico's states (its list holds `AK`, `HI` and Mexico City's `CMX`), while CQ WW RTTY counts
/// Alaska and Hawaii as countries only and lists neither. So a station there is warned exactly
/// where the contest would have it send a state.
const W_VE_IF_LISTED: [(&str, &str); 3] = [("Alaska", "AK"), ("Hawaii", "HI"), ("Mexico", "CMX")];

/// The contact being worked right now, and the exchange ISSUED to it.
///
/// This is where a serial lives between being composed and being logged. Without it
/// the only value reachable at log time is the session's live counter — the
/// session-level-value-describing-a-particular-QSO shape this module exists to remove,
/// surviving one step upstream of where it was removed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InFlightQso {
    /// The peer this exchange was composed for. A second compose for the SAME peer
    /// (a repeat, an AGN, a re-call) renders from here and issues nothing.
    pub peer: String,
    /// The exchange as composed — including the serial that was issued.
    pub tx: Vec<FieldValue>,
    pub since_unix: u64,
}

/// ⭐ **Where this session's merged contacts go — per session, default OFF (§18.1).**
///
/// The merge (`super::merge`) is the only path by which a contest contact becomes a
/// `QsoRecord`, and the general log path enqueues every record it writes to every
/// connector. That is exactly the behaviour the Field-Day upload invariant was written
/// to prevent, moved from log time to merge time — so the merge may enqueue, but only
/// when the operator has turned it on **for this session**, and the session carries its
/// own destination.
///
/// **Why a property of the session and not a setting.** The operator report this
/// answers is *"Nexus sends my contacts to my general logbook on WRL — how do I change
/// it for the QSO party?"* A global toggle is one the operator must remember to change
/// back, and then back again; a session that ends takes its answer with it.
///
/// **Both halves are required, and neither alone opts anybody in** — the shape the
/// standing N1MM broadcast already uses: a switch with nowhere to send is off, and a
/// destination alone must not enqueue.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UploadPolicy {
    /// The switch. **`false` on every new session**, which is the ruling.
    pub enabled: bool,
    /// The destination logbooks, by connector id (`"qrz"`, `"clublog"`, `"wrl"`, …).
    /// Empty means nowhere, so an enabled policy with no destination enqueues nothing.
    pub destinations: Vec<String>,
}

/// ⚠️ **What the per-session control does NOT close, stated where the operator reads
/// it.** ClubLog's catch-up sweep re-queues every logged QSO ClubLog never accepted,
/// regardless of this control — so merged contest contacts WILL reach ClubLog the next
/// time a ClubLog password is saved. An operator who reads "upload: off" and gets a
/// ClubLog upload anyway has been misled by us, not surprised by ClubLog. Permanent
/// per-connector exclusion needs a per-record connector mask at merge time, which is
/// not in this pass.
pub const UPLOAD_CLUBLOG_SWEEP_HINT: &str = "Off means this session's contacts are not \
queued for upload when you merge them into your logbook. One exception, and it is not \
ours to switch off: saving a ClubLog password re-queues every contact ClubLog has not \
accepted, including these.";

/// ⭐ **§3.3 ruling 3, as the message the operator reads.** A location change that
/// resolves to a DIFFERENT role is not a move: it flips `sends`, `receives` and the
/// multiplier universe, which is a separate entry and a separate Cabrillo file. The
/// action refuses and offers the correct one instead of inventing a mixed-shape log
/// no sponsor's template describes.
pub const MOVE_CHANGES_ROLE: &str = "You've moved into a different multiplier region — \
that's a separate entry. End this session and start a new one?";

/// ⭐ **The station data §3.4 names as the source of a sent slot** — the operator's
/// answers, as one value object, so a session constructor reads them by the SAME names
/// the rules file declares.
///
/// It is a struct rather than a `&Settings` because this crate holds no settings and
/// must not learn to: the chain the loader validates is *rules file names a source →
/// `SENT_SLOT_SETTINGS` says this build can supply it → `tempo-app` proves every name
/// in that list is a real serde field*. This type is the third link's shape. Adding a
/// field here without adding it to `SENT_SLOT_SETTINGS` reaches nothing; adding it
/// there without adding it here is a `Err` naming the slot, which is the loud half.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StationData {
    pub fd_class: String,
    pub fd_section: String,
    pub contest_qth_county: String,
    pub contest_qth_state: String,
    pub contest_check: String,
    pub contest_cq_zone: String,
    pub contest_itu_zone: String,
    pub contest_power: String,
    /// My own callsign — Sweepstakes is the one contest that sends it INSIDE the
    /// exchange (SS-Rules v2.1 §4.3: *"Your call sign (the call sign must be included
    /// during the exchange)"*), so it is a sent-slot source like any other.
    ///
    /// ⚠️ It is read per SESSION, not per export: a 1×1 special-event call can change
    /// mid-contest, and the rows already logged carry the call they actually sent.
    pub mycall: String,
    /// Cabrillo `CATEGORY-OPERATOR` — `SINGLE-OP` / `MULTI-OP` / `CHECKLOG`.
    ///
    /// ⭐ It is here as well as on [`ContestSession::entry_category`] because
    /// Sweepstakes' PRECEDENCE is derived from it, and a sent slot's value is resolved
    /// from [`StationData`] alone. Both are filled from the one settings field, and
    /// [`ContestSession::for_ruleset`] sets the session's copy from THIS one, so there
    /// is no second reader that can drift.
    pub contest_category_operator: String,
    /// Cabrillo `CATEGORY-POWER` — `HIGH` / `LOW` / `QRP`. Empty = undeclared, which
    /// REFUSES a Sweepstakes session rather than claiming a category.
    pub contest_category_power: String,
    /// Cabrillo `CATEGORY-ASSISTED` — `ASSISTED` / `NON-ASSISTED`. It is what separates
    /// Single Operator from Single Operator Unlimited, and therefore `A` from `U`.
    pub contest_category_assisted: String,
    /// Cabrillo `CATEGORY-STATION` — only `SCHOOL` is read by anything in this build
    /// (ARRL's School Club category, precedence `S`). Empty is the ordinary entry.
    pub contest_category_station: String,
    pub mygrid: String,
    /// I am outside the W/VE role space entirely — the `dx` role of a QSO party.
    /// Declared, never inferred from a blank state: an operator who has simply not
    /// filled the form in is not a DX entrant, and treating them as one would send
    /// `DX` on the air from Ohio.
    pub dxcc: bool,
    /// ⭐ **What the operator TYPED for this contest's `entered` slots**, by slot id (`AGE`,
    /// `NAME`, `TXT1`) — an operator's own contest only
    /// ([`SENT_SOURCE_ENTERED`](crate::fd_rules::SENT_SOURCE_ENTERED)). Filled from the
    /// contest's own entry in Settings, never from its shared definition file.
    pub entered: std::collections::BTreeMap<String, String>,
}

impl StationData {
    /// The value a `"setting:<name>"` source names, or `None` for a name this build
    /// does not carry — which the caller turns into a refusal naming the slot.
    fn setting(&self, name: &str) -> Option<&str> {
        Some(match name {
            "fd_class" => &self.fd_class,
            "fd_section" => &self.fd_section,
            "contest_qth_county" => &self.contest_qth_county,
            "contest_qth_state" => &self.contest_qth_state,
            "contest_check" => &self.contest_check,
            "contest_cq_zone" => &self.contest_cq_zone,
            "contest_itu_zone" => &self.contest_itu_zone,
            "contest_power" => &self.contest_power,
            "mycall" => &self.mycall,
            "contest_category_operator" => &self.contest_category_operator,
            "contest_category_power" => &self.contest_category_power,
            "contest_category_assisted" => &self.contest_category_assisted,
            "contest_category_station" => &self.contest_category_station,
            "mygrid" => &self.mygrid,
            _ => return None,
        })
    }
}

/// One run of one contest: the object BOTH logs carry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContestSession {
    /// ⭐ **The RULES-FILE event id** (`"arrlfd"`, `"wfd"`, `"tnqp"`, …) — how every
    /// reader of this session finds the ruleset that governs it.
    ///
    /// It is not [`contest_id`](Self::contest_id), and the two are in different
    /// namespaces AGAIN as of the Cabrillo token split: this is the key into the rules
    /// table, that is an ADIF `CONTEST_ID`, and the Cabrillo header is a third string
    /// derived from it. Until this field existed the log looked its ruleset up through
    /// `FdEvent::from_contest_id`, whose two arms are ARRL and Winter Field Day and
    /// whose else-branch is ARRL — so a Tennessee QSO Party session would have been
    /// duped, scored and headed under ARRL Field Day's rules without anything saying so.
    pub event_id: String,
    /// The contest's declared id — `"ARRL-FIELD-DAY"`, `"WFD"`, `"CA-QSO-PARTY"`.
    ///
    /// ⚠️ **This is the ADIF `CONTEST_ID` value, NOT the Cabrillo `CONTEST:` token**,
    /// and for three shipped contests those differ; the header runs it through
    /// [`cabrillo_contest_token`](crate::contest::cabrillo_contest_token) first.
    /// It is also the prefix of every merged row's `qid`
    /// ([`session_of`](crate::contest::session_of)), so it is an identity as well as an
    /// export value. (The earlier `"CQP"` example here was wrong twice over: on the
    /// Cabrillo master list `CQP` is the COLLEGIATE QSO Party, not California.)
    pub contest_id: String,
    pub rules_year: u16,
    /// The exchange this session runs.
    ///
    /// ⚠️ **A deviation from the design sketch, and the reason is mechanical.** §3's
    /// struct has no such field and gives `role()` the signature `fn role(&self) ->
    /// &'static RoleSpec`. A session cannot evaluate a [`RoleSelector`] without the
    /// role list, so either the spec rides on the session or every caller of `role()`
    /// passes it — and the second shape lets two callers disagree about which
    /// exchange a session is running. It rides here.
    pub exchange: &'static ExchangeSpec,
    /// WHERE I AM — the durable input `role` is derived from.
    pub my_location: MyLocation,
    /// The exchange I am sending RIGHT NOW: the template a composer fills and the
    /// entry strip shows. **The source of a row's sent side, never the record of
    /// one.** Copied onto a row at log time, and read for nothing else.
    pub my_exchange: Vec<FieldValue>,
    /// The contact in flight, and the exchange issued to it. Cleared on log or on
    /// abandon; a repeat renders FROM it.
    pub in_flight: Option<InFlightQso>,
    /// ⭐ **Serials given out and not yet logged, by peer — the half-worked stations.**
    ///
    /// [`in_flight`](Self::in_flight) alone was sound for the RTTY sequencer, whose own
    /// `issued` is a single slot because that machine works exactly one contact at a
    /// time. **Manual search-and-pounce breaks that premise by design**: the operator
    /// calls one station, gets no answer, spins on, and comes back ten minutes later.
    /// With one slot the second station overwrites the first's binding, and the first —
    /// who has already copied a number — is logged with whatever the counter reached.
    /// Two stations then hold one serial and one of the two rows disagrees with its own
    /// partner's log.
    ///
    /// ⚠️ **Nothing is evicted by size, ever.** An entry leaves only when the contact is
    /// logged, because the row carries the number from then on, or when Clear test contacts
    /// starts the run again ([`restart_serials`](Self::restart_serials)). Any capacity rule
    /// reintroduces exactly the defect this exists to prevent — the station it forgets
    /// is the one that comes back. The cost of never forgetting is a callsign and a
    /// `u32` per half-worked station: ten thousand of them is well under a megabyte, in
    /// an app that holds the whole contest log in memory and serialises it every tick.
    ///
    /// A `BTreeMap` rather than a `HashMap` so [`Debug`] and [`PartialEq`] are stable —
    /// this type is compared in tests and printed in diagnostics.
    ///
    /// **Not persisted.** A restart re-derives `next_serial` from the logged rows, which
    /// is right, but a station half-worked at the moment of the crash copied a number no
    /// row carries. They get a fresh one. That is the same trade the journal already
    /// makes and it is the safe direction: a gap, not a reuse.
    pub issued: std::collections::BTreeMap<String, u32>,
    pub start_unix: u64,
    /// The ruleset window, or operator-set for an unlisted event.
    pub end_unix: u64,
    /// The next serial to ISSUE. The issued value lands in `in_flight.tx` and then on
    /// the row's own `tx`; this counter is state, not history.
    pub next_serial: u32,
    /// Operator-facing (`"TNQP 2026"`).
    pub label: String,
    /// ⭐ **The entry declaration Cabrillo's `CATEGORY-OPERATOR` header states.**
    ///
    /// It lives on the SESSION because the session IS the entry: one run of one
    /// contest under one callsign is exactly the thing a sponsor scores as an entry.
    /// Until this field existed the header was the string literal `MULTI-OP`, so
    /// every solo Field Day entry Nexus exported claimed more than one operator was
    /// at the station.
    pub entry_category: super::cabrillo::OperatorCategory,
    /// The mode-split `CONTEST` tokens, `(mode class, id)` — `[("CW",
    /// "ARRL-SS-CW"), ("PH", "ARRL-SS-SSB")]`.
    ///
    /// **Empty for a contest whose entry is one file**, which is both Field Day
    /// events and everything else pass one ships. When it is not empty, a log
    /// spanning two ids is refused rather than submitted under one of them
    /// ([`contest_id_for`](Self::contest_id_for)).
    pub contest_id_by_mode: Vec<(String, String)>,
    /// Cabrillo's trailing transmitter-id column, and the id THIS position writes in
    /// it — `None` when the sponsor's QSO template has no such column.
    ///
    /// One field rather than a flag beside a number, so "the template has the column"
    /// and "this is my id" cannot disagree. `None` for both Field Day events and for
    /// everything else pass one ships; ARRL DX, CQ WW and CQ WPX carry the column and
    /// declare it in the batch that reads each sponsor's own template (§6.2 — the
    /// per-contest column order is never taken from a compilation).
    pub transmitter_id: Option<u8>,
    /// ⭐ **Where MY station is**, as the country file places my callsign — the `me` half
    /// of every [`Relation`](super::Relation) this session's log computes.
    ///
    /// It is resolved ONCE, here, from [`StationData::mycall`], for the same reason a
    /// row's own entity is resolved once: a country-file update must not rescore a
    /// session already running. `None` for every contest that does not price by the
    /// relation — [`field_day`](Self::field_day) has no callsign to resolve and needs
    /// none — and a `None` under a
    /// [`PointsRule::ByRelation`](super::PointsRule::ByRelation) ruleset is refused by
    /// [`for_ruleset`](Self::for_ruleset) rather than scoring a 48-hour contest at zero.
    pub my_call_location: Option<super::CallLocation>,
    /// Where this session's merged contacts go — **default OFF** (§18.1). See
    /// [`UploadPolicy`].
    pub upload: UploadPolicy,
    /// ⭐ **The entry's declared power** — Cabrillo `CATEGORY-POWER` (`HIGH`/`LOW`/`QRP`) —
    /// read once, when the session starts, exactly as [`entry_category`](Self::entry_category)
    /// is: Sweepstakes' precedence letter is derived from the same axis at the same moment,
    /// and the headers of an entry must not disagree with what it sent. `""` = undeclared (or
    /// a token Cabrillo does not define), which writes no header rather than a claim.
    pub category_power: String,
    /// The entry's declared assistance — Cabrillo `CATEGORY-ASSISTED`
    /// (`ASSISTED`/`NON-ASSISTED`) — read at the same moment, for the same reason, as
    /// [`category_power`](Self::category_power).
    pub category_assisted: String,
    /// ⭐ **The entry's `LOCATION` as the sponsor names it from a station setting**
    /// ([`FdRuleset::cabrillo_location_setting`](crate::fd_rules::FdRuleset::cabrillo_location_setting):
    /// the ARRL RTTY Roundup's ARRL/RAC section), read once, when the session starts, as
    /// [`category_power`](Self::category_power) is. `""` = the sponsor names none, or the
    /// setting is blank: the file then heads with the state, as it always did.
    pub location_setting: String,
    /// ⭐ **A WARNING, never a refusal: this station's own call is in the USA or Canada,
    /// the contest has a W/VE role, and the location it was given puts it in the dx role
    /// anyway** — so it will send the DX exchange (no QTH). Computed when the session is
    /// built, which is also when the role is. `None` for every other session.
    ///
    /// Not a refusal because the call is not proof of location: a US call operating from
    /// abroad, or maritime mobile, is legitimately DX. The operator's location decides;
    /// this only makes sure they chose it.
    pub location_warning: Option<LocationWarning>,
}

impl ContestSession {
    /// A session for a Field Day event, from the class and section the operator has
    /// declared in Settings.
    ///
    /// The declared location is the ARRL/RAC section: that is what Cabrillo's
    /// `LOCATION` header means for this event, and the header reads it from here.
    ///
    /// ⚠️ Calls [`super::field_day`], which loads the rules table for the section
    /// domain, so it carries `fd_rules::ruleset`'s ordering rule — never construct one
    /// before the startup `fd_rules::install_from`.
    pub fn field_day(event: crate::fieldday::FdEvent, class: &str, section: &str) -> Self {
        let exchange = super::field_day(event);
        let section = section.trim().to_ascii_uppercase();
        // The SECTION slot is an `Enum`, so its value carries the domain that matched
        // it — which is what an export tag and a multiplier bucket are later chosen by.
        // `ExchangeSpec::value` is the one place that resolution lives.
        let my_exchange = ["CLASS", "SECTION"]
            .iter()
            .zip([class.trim().to_ascii_uppercase(), section.clone()])
            .filter_map(|(k, v)| exchange.value(k, &v))
            .collect();
        Self {
            event_id: event.code().to_string(),
            contest_id: event.contest_id().to_string(),
            rules_year: crate::fd_rules::CURRENT_RULES_YEAR,
            exchange,
            my_location: MyLocation {
                county: None,
                state: section,
                dxcc: false,
            },
            my_exchange,
            in_flight: None,
            issued: std::collections::BTreeMap::new(),
            start_unix: 0,
            end_unix: 0,
            next_serial: 1,
            label: exchange.name.to_string(),
            // ⭐ SINGLE-OP, not the `MULTI-OP` this header was hardcoded to. A lone
            // operator is the case the literal was wrong about, and a club running a
            // multi-operator entry is already configuring positions.
            entry_category: super::cabrillo::OperatorCategory::default(),
            // Neither Field Day event splits its entry by mode.
            contest_id_by_mode: Vec::new(),
            // …and neither sponsor's QSO template carries a transmitter column.
            transmitter_id: None,
            // Neither Field Day event prices a contact by where the other station is.
            my_call_location: None,
            // §18.1: OFF, on every new session, without exception. It is not read from
            // a setting — a global default is the thing this control replaces.
            upload: UploadPolicy::default(),
            // Field Day's Cabrillo writes neither header (its power is a scoring TIER).
            category_power: String::new(),
            category_assisted: String::new(),
            // Field Day's LOCATION is the section it sends.
            location_setting: String::new(),
            // Field Day has no W/VE role.
            location_warning: None,
        }
    }

    /// This session with the entry's declared `CATEGORY-POWER` (Settings ▸ Contesting) — for
    /// a Field Day session, which [`field_day`](Self::field_day) builds with none because ARRL
    /// Field Day's power is a scoring tier. Winter Field Day's sponsor asks for the line; a
    /// value that is not a Cabrillo power token declares nothing.
    pub fn with_category_power(mut self, declared: &str) -> Self {
        self.category_power = cabrillo_token(declared, &POWER_TOKENS);
        self
    }

    /// This session under the rules of `year` — for a Field Day session, which
    /// [`field_day`](Self::field_day) builds knowing no date
    /// ([`ruleset_at`](crate::fd_rules::ruleset_at) picks the year).
    pub fn with_rules_year(mut self, year: u16) -> Self {
        self.rules_year = year;
        self
    }

    /// ⭐ **A session for ANY shipped ruleset** — the constructor that makes a contest
    /// other than Field Day reachable at all.
    ///
    /// Field Day had [`field_day`](Self::field_day) and nothing else had anything, so
    /// batch 8's four QSO-party rulesets, their county domains and their station-data
    /// settings were all present and none of them could be entered. This is that gap,
    /// and it is deliberately ONE function: a per-contest constructor is how two
    /// contests come to disagree about which slot a county goes in.
    ///
    /// **Everything comes off the ruleset.** The exchange, the roles, the Cabrillo
    /// token, the rules year — all read from `rs`, so a rules-file edit moves the
    /// session and a code edit is not needed to add a fifth contest.
    ///
    /// ⭐ **The role is DERIVED, never passed in.** [`MyLocation`] is built from the
    /// operator's station data and [`role`](Self::role) evaluates the ruleset's own
    /// [`RoleSelector`]s against it. A `role` parameter would let the caller name a
    /// role the location contradicts — and a wrong role sends a wrong exchange, on the
    /// air, for the whole contest.
    ///
    /// ⚠️ **It is fallible, and every `Err` is a sentence for the operator**, because
    /// the alternative to refusing here is transmitting a blank or an out-of-domain
    /// value. Refused when: a sent slot's source is one no session can supply; a
    /// `"setting:"` source names a field [`StationData`] does not carry; a required
    /// sent slot resolves empty (the operator has not said where they are); or a
    /// resolved value is in none of the slot's declared domains (an Ohio county typed
    /// into a Tennessee party).
    ///
    /// ⚠️ Reads the rules table through `rs`, so it carries
    /// [`fd_rules::ruleset`](crate::fd_rules::ruleset)'s ordering rule — never call it
    /// before the startup `fd_rules::install_from`.
    pub fn for_ruleset(
        rs: &'static crate::fd_rules::FdRuleset,
        station: &StationData,
    ) -> Result<Self, String> {
        // The state as typed, read through the ruleset's own spellings of its listed
        // locations first: CQ WW RTTY's exchange writes `PEI` where Canada Post writes `PE`.
        let typed_state = station.contest_qth_state.trim().to_ascii_uppercase();
        let state = rs
            .location_aliases
            .iter()
            .find(|(from, _)| *from == typed_state)
            .map_or(typed_state.clone(), |(_, to)| to.to_string());
        let my_location = MyLocation {
            county: Some(station.contest_qth_county.trim().to_ascii_uppercase())
                .filter(|c| !c.is_empty()),
            state,
            dxcc: station.dxcc,
        };
        // The role is evaluated by asking a session, not by re-implementing the
        // selector walk beside `role()` — one evaluation, one answer, and an "I moved"
        // that lands in a different role is detected by the same code path.
        let mut s = Self {
            event_id: rs.event.to_string(),
            contest_id: rs.contest_id.to_string(),
            rules_year: rs.rules_year,
            exchange: rs.exchange,
            my_location,
            my_exchange: Vec::new(),
            in_flight: None,
            issued: std::collections::BTreeMap::new(),
            start_unix: 0,
            end_unix: 0,
            next_serial: 1,
            label: rs.exchange.name.to_string(),
            // ⭐ The ENTRY DECLARATION, read from the same field Sweepstakes'
            // PRECEDENCE derives from — so the header and the letter on every QSO line
            // are one fact. A token this build does not understand keeps the default
            // (`SINGLE-OP`) rather than becoming a claim nobody made.
            entry_category: super::cabrillo::OperatorCategory::from_token(
                &station.contest_category_operator,
            )
            .unwrap_or_default(),
            contest_id_by_mode: Vec::new(),
            // ⭐ The trailing transmitter column, declared by the RULES FILE because it is
            // a fact about the sponsor's own QSO template, not about this operator. CQ WW
            // and CQ WPX publish it; every other shipped contest does not, and OhQP
            // forbids it outright. `0` is the single-transmitter id — the sponsor's own
            // sample lines carry it on every row, and both pages state the column is
            // required only for their MULTI-ONE / MULTI-TWO categories, so writing it for
            // a one-position entry is legal under the template and never a claim.
            transmitter_id: rs.transmitter_column.then_some(0),
            my_call_location: super::resolve_call(&station.mycall),
            upload: UploadPolicy::default(),
            category_power: cabrillo_token(&station.contest_category_power, &POWER_TOKENS),
            category_assisted: cabrillo_token(
                &station.contest_category_assisted,
                &["ASSISTED", "NON-ASSISTED"],
            ),
            location_setting: station
                .setting(rs.cabrillo_location_setting)
                .unwrap_or_default()
                .trim()
                .to_ascii_uppercase(),
            location_warning: None,
        };
        // ⭐ **A contest priced by the RELATION between two stations cannot run without a
        // country file**, and it must say so on the way in rather than scoring 48 hours of
        // contacts at zero and letting the operator find out at submission. Two ways it
        // can be missing, and the message names which.
        if matches!(rs.scoring.qso_points, super::PointsRule::ByRelation(_)) {
            if !super::call_resolver_installed() {
                return Err(format!(
                    "{} scores every contact by where the other station is, and this \
                     build has no country file loaded. It cannot be scored here.",
                    rs.contest_id
                ));
            }
            if s.my_call_location.is_none() {
                return Err(format!(
                    "The country file cannot place your own callsign {:?}, and {} scores \
                     every contact by where you are relative to the station you work. \
                     Check your callsign in Settings ▸ You.",
                    station.mycall.trim(),
                    rs.contest_id
                ));
            }
        }
        let role = s.role();
        let mut my_exchange = Vec::new();
        for key in role.sends {
            let field = s
                .exchange
                .field(key)
                .ok_or_else(|| format!("{key} is not a slot this exchange declares"))?;
            let raw = normalise_sent(field, &sent_value(field, role, station, &s.my_location)?);
            if raw.is_empty() {
                if field.required && field.source == crate::fd_rules::SENT_SOURCE_ENTERED {
                    return Err(format!(
                        "Your {key} is empty — it is part of the exchange you transmit. \
Fill it in when you set up the contest."
                    ));
                }
                if field.required {
                    return Err(format!(
                        "Your {key} is empty — it is part of the exchange you transmit. \
Fill it in on the Contests page in Settings."
                    ));
                }
                continue;
            }
            // ⭐ CHECKED, THEN CONFIRMED, in that order. An out-of-domain value is
            // refused here — before it goes on the air, rather than after it is in a
            // submitted log — and what survives is recorded with the domain arm that
            // matched it, at the one moment that arm is a fact rather than a later
            // guess (§2.4).
            if !accepts(field, &raw, role) {
                return Err(format!(
                    "\"{raw}\" is not a value the {key} slot of this contest accepts."
                ));
            }
            my_exchange.push(
                s.exchange
                    .copied(key, &raw)
                    .expect("the slot resolved a few lines above"),
            );
        }
        s.my_exchange = my_exchange;
        // ⭐ **Where the entry says it is, derived the SAME way `move_to` derives it** —
        // the role's first sent `Enum` slot — so a session that is built and then moved
        // cannot disagree with itself about the operator's location.
        //
        // It matters for Field Day and for nothing else in this build: FD's `SECTION`
        // is a plain `Enum` and IS the entry's location (Cabrillo's `LOCATION` header
        // means the section for that event, §6.1), while a QSO party's `QTH` is a
        // `OneOf` and is therefore left alone — the county an in-state operator sends
        // is not the state their role is selected on.
        if let Some(loc) = role
            .sends
            .iter()
            .find(|k| {
                matches!(
                    s.exchange.field(k).map(|f| f.kind),
                    Some(super::FieldKind::Enum { .. })
                )
            })
            .and_then(|k| s.my_exchange.iter().find(|v| v.key == *k))
        {
            s.my_location.state = loc.raw.clone();
        }
        s.location_warning = location_warning(&s);
        Ok(s)
    }

    /// The connector destinations this session's merge may enqueue to — **empty
    /// whenever the control is off**, which is what makes "default OFF" a property of
    /// one function rather than of every caller that remembers to check the flag.
    pub fn upload_destinations(&self) -> &[String] {
        if self.upload.enabled {
            &self.upload.destinations
        } else {
            &[]
        }
    }

    /// The Cabrillo `CONTEST` token for a log holding these mode classes.
    ///
    /// One method rather than a field read plus a lookup, so no caller can resolve a
    /// mode-split id one way while another resolves it a second way. See
    /// [`resolve_contest_id`](super::cabrillo::resolve_contest_id) for why a log
    /// spanning two ids is refused instead of submitted under the first.
    pub fn contest_id_for(&self, mode_classes: &[&str]) -> Result<String, String> {
        super::cabrillo::resolve_contest_id(
            &self.contest_id,
            &self.contest_id_by_mode,
            mode_classes,
        )
    }

    /// **`role` is not a field.** It is evaluated from [`Self::my_location`] every
    /// time, so a location change moves `sends`, `receives`, the Cabrillo column order
    /// and the multiplier universe together or not at all.
    ///
    /// The first selector that matches wins; when none does, the LAST role is the
    /// catch-all — the position §2.3's Ohio QSO Party `dx` role occupies. Field Day
    /// has one unconditional role, so this is total for every shipped exchange.
    pub fn role(&self) -> &'static RoleSpec {
        let roles = self.exchange.roles;
        roles
            .iter()
            .find(|r| self.selects(&r.selector))
            .or_else(|| roles.last())
            .expect("an ExchangeSpec always declares at least one role")
    }

    fn selects(&self, sel: &RoleSelector) -> bool {
        match sel {
            RoleSelector::Always => true,
            RoleSelector::MyLocationIn(list) => {
                !self.my_location.dxcc
                    && list
                        .iter()
                        .any(|s| s.eq_ignore_ascii_case(&self.my_location.state))
            }
            // The only `CATEGORY-*` value this session declares is
            // [`Self::entry_category`] (`CATEGORY-OPERATOR`), and no exchange in pass
            // one selects a role on it — the QSO parties select on location. Which
            // AXIS a selector names is therefore still undetermined, and answering it
            // here would be guessing; the batch that ships an exchange selecting on a
            // category decides, and reads the field it names. Never matching is the
            // safe half: it falls through to the catch-all role rather than claiming
            // a category the operator never set.
            RoleSelector::MyCategoryIs(_) => false,
        }
    }

    /// ONE slot of the exchange I am sending right now, by key (`""` when the session
    /// does not carry that slot).
    ///
    /// ⚠️ **This is not the renderer §3.3 makes unrepresentable, and the difference is
    /// the direction of time.** The forbidden thing turns a session into a STRING that
    /// then describes a contact already logged; this reads one slot of what is about to
    /// go on the air, for a frame with typed fields of its own (`Msg::FieldDay` carries
    /// `class` and `section`, not a rendered exchange). Nothing that describes a past
    /// row may call it — those read the ROW, through
    /// [`sent_exchange`](super::render::sent_exchange).
    pub fn field(&self, key: &str) -> &str {
        self.my_exchange
            .iter()
            .find(|v| v.key == key)
            .map(|v| v.raw.as_str())
            .unwrap_or("")
    }

    /// Issue the sent exchange for `peer`, or return the one already in flight for
    /// them.
    ///
    /// A serial is issued when an exchange is composed **for a peer that does not
    /// already have one in flight**. A repeat, an AGN, a re-call and a CQ all render
    /// from the in-flight value and advance nothing: sending your exchange twice must
    /// not send two different numbers, because the second is the one the other
    /// operator copies.
    pub fn compose_for(&mut self, peer: &str, now_unix: u64) -> &InFlightQso {
        let peer = peer.trim().to_ascii_uppercase();
        if self.in_flight.as_ref().is_some_and(|f| f.peer == peer) {
            return self.in_flight.as_ref().expect("just matched");
        }
        let mut tx = self.my_exchange.clone();
        for v in &mut tx {
            if matches!(
                self.exchange.field(v.key).map(|f| f.kind),
                Some(super::FieldKind::Serial { .. })
            ) {
                v.raw = self.next_serial.to_string();
                self.next_serial += 1;
            }
        }
        self.in_flight = Some(InFlightQso {
            peer,
            tx,
            since_unix: now_unix,
        });
        self.in_flight.as_ref().expect("just set")
    }

    /// ⭐ **The operator has named the station they are working.** The one door a
    /// serial is issued through, and the peer binding the whole run rests on.
    ///
    /// Three cases, and the FIRST is the one that is easy to get wrong:
    ///
    /// 1. **A contact is already in flight under a different call — and NEITHER
    ///    binding is given up.** The gesture is ambiguous by construction: the same
    ///    keystrokes are "`K1ABD`, not `K1ABC`" and "no answer, I've moved on", and
    ///    nothing reachable from here can tell them apart. It was read as a correction
    ///    always, which `remove`d the outgoing call's binding — so a station who had
    ///    already copied a number off the air was forgotten by the gesture an operator
    ///    makes most, which is the very defect [`issued`](Self::issued) exists to
    ///    prevent, one level up.
    ///
    ///    **The ruling (operator, 2026-09-20): keep BOTH.** The outgoing call keeps its
    ///    number. The incoming call is given **its own** number if it already holds one
    ///    — and the exchange in flight is RE-RENDERED to it, or the cockpit would show,
    ///    and the keyer send, a number that disagrees with the binding — and inherits
    ///    the one in flight only if it holds none. **No second number is minted either
    ///    way**, so a corrected call still sends what it sent and the run does not
    ///    advance. The accepted cost is that two stations may hold one serial and, if
    ///    both complete, two rows carry it: both partners copied that number, so both
    ///    match at check-in. A stale entry on a call that will never come back costs a
    ///    `String` and a `u32`, which is the trade `issued`'s own doc already makes.
    ///
    ///    [`park_working`](Self::park_working) is still the SEPARATOR, and it is what
    ///    an unambiguous "moved on" goes through — the wipe button, a log, and a
    ///    clicked spot, which is a new contact and nothing else. The call committed
    ///    after it is issued a number of its own.
    /// 2. **Worked before and never logged** — they already hold a number, and it is
    ///    the number they must be given again. This is what makes the map worth having.
    /// 3. **New** — issue, and record the binding.
    ///
    /// ⚠️ **Call this on COMMIT, never per keystroke.** Bound to every edit it would
    /// mint a binding for `K`, `K1`, `K1A`… — burning a number per character and
    /// stranding all but the last. `Enter`, blur and a spot click are commits; typing
    /// is not.
    pub fn working(&mut self, peer: &str, now_unix: u64) -> &InFlightQso {
        let peer = peer.trim().to_ascii_uppercase();
        if self.in_flight.as_ref().is_some_and(|f| f.peer != peer) {
            let exchange = self.exchange;
            match self.issued.get(&peer).copied() {
                // They already hold a number: it is the one they copied, so it wins
                // over the one in flight and the exchange in flight is re-rendered to
                // it. Skipping the re-render leaves `serial_now` — which is what the
                // strip shows, what the keyer sends and what `tx_for_row` stamps on the
                // row — reading a number the binding does not name.
                Some(n) => {
                    let f = self.in_flight.as_mut().expect("in flight, another peer");
                    f.peer = peer.clone();
                    for v in &mut f.tx {
                        if is_serial_slot(exchange, v.key) {
                            v.raw = n.to_string();
                        }
                    }
                }
                // They hold none: this exchange is theirs from here. Binding it is what
                // makes a corrected call send what it already sent, and nothing is
                // minted — the number was issued when it was composed.
                None => {
                    self.in_flight
                        .as_mut()
                        .expect("in flight, another peer")
                        .peer = peer.clone();
                    if let Some(n) = self.serial_now() {
                        self.issued.insert(peer.clone(), n);
                    }
                }
            }
        } else if self.in_flight.is_none() {
            if let Some(&n) = self.issued.get(&peer) {
                let mut tx = self.my_exchange.clone();
                for v in &mut tx {
                    if is_serial_slot(self.exchange, v.key) {
                        v.raw = n.to_string();
                    }
                }
                self.in_flight = Some(InFlightQso {
                    peer,
                    tx,
                    since_unix: now_unix,
                });
            } else {
                self.compose_for(&peer, now_unix);
                if let Some(n) = self.serial_now() {
                    self.issued.insert(peer, n);
                }
            }
        }
        // ⚠️ ONE exit, and not for tidiness: an early `return` of a reference taken from
        // `self.in_flight` borrows `*self` for the whole function on every path, so the
        // arms below could not then touch `self`. Every arm leaves a contact in flight —
        // the one already live under this call, the one just re-labelled, or the one
        // just composed.
        self.in_flight
            .as_ref()
            .expect("every arm above leaves a contact in flight")
    }

    /// The entry line was cleared without logging — the operator wiped it, or moved to
    /// another station.
    ///
    /// ⚠️ **The binding STAYS in [`issued`](Self::issued).** That station copied the
    /// number off the air; if they come back it is the number they must be given, and
    /// dropping it here is the whole defect in miniature. Only the *live* slot is
    /// released, so the next call the operator commits is issued a number of its own
    /// rather than inheriting the one that was in flight.
    pub fn park_working(&mut self) {
        self.in_flight = None;
    }

    /// The contact was logged. The row carries the number from here on, so the binding
    /// has nothing left to protect and is the one thing that may be forgotten.
    pub fn logged(&mut self, peer: &str) {
        self.issued
            .remove(peer.trim().to_ascii_uppercase().as_str());
        self.in_flight = None;
    }

    /// ⭐ **The serial run starts again at 1**: Clear test contacts emptied the log
    /// ([`FieldDayLog::remove_all`](crate::fieldday::FieldDayLog::remove_all)).
    ///
    /// The number in flight and every half-worked station's binding go with it, because they
    /// belong to the run that was cleared. Kept, the first call committed after the clear would
    /// be handed the number in flight ([`working`](Self::working)'s first case), and a station
    /// called during the test would be given its old number again, out of the new run's order. A
    /// restart holds neither (`issued` is not persisted), so the live run and a restarted one
    /// agree.
    pub fn restart_serials(&mut self) {
        self.next_serial = 1;
        self.in_flight = None;
        self.issued.clear();
    }

    /// ⭐ **The serial to SHOW right now** — the one already issued to the contact in
    /// flight, or, with nothing in flight, the next one to be issued, **without
    /// issuing it**. `None` when this exchange declares no serial slot at all (both
    /// Field Day events, the QSO parties that send a county).
    ///
    /// A reader, never a writer, and that is the whole of why it exists separately
    /// from [`compose_for`](Self::compose_for). What the cockpit shows and what the
    /// keyer sends are read constantly — every snapshot tick, every macro preview —
    /// and issuing on a read would hand a different number to each look.
    ///
    /// It takes no peer because at most one contact is ever in flight: the number
    /// belongs to whoever [`compose_for`] last composed for, and
    /// [`clear_in_flight`](Self::clear_in_flight) is what ends that.
    pub fn serial_now(&self) -> Option<u32> {
        let held = match &self.in_flight {
            Some(f) => &f.tx,
            None => &self.my_exchange,
        }
        .iter()
        .find(|v| {
            matches!(
                self.exchange.field(v.key).map(|f| f.kind),
                Some(super::FieldKind::Serial { .. })
            )
        })?;
        // An in-flight exchange carries the number that was issued; `my_exchange`
        // carries `sent_value`'s `"0"` placeholder, which numbers nothing — so a zero
        // falls through to the counter exactly as no value at all would.
        held.raw
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|&n| n > 0)
            .or(Some(self.next_serial))
    }

    /// The exchange to stamp on a row for `peer`: the one issued to them if there is
    /// one, else the session's current sent exchange.
    ///
    /// This is the ONLY place `my_exchange` is copied, and it copies it onto a row.
    pub fn tx_for_row(&self, peer: &str, mode_class: &str) -> Vec<FieldValue> {
        let mut tx = match &self.in_flight {
            Some(f) if f.peer.eq_ignore_ascii_case(peer.trim()) => f.tx.clone(),
            _ => self.my_exchange.clone(),
        };
        // ⭐ **The one thing on a sent exchange that is a property of the ROW, not of
        // the session: an RST's digit count.** §2.2's own definition of the field is
        // "2 digits on phone, 3 on CW and digital", and the session has no mode — it is
        // one session across CW and phone — so the constant it holds is the 3-digit
        // form and the row is where the phone case becomes true. A `599` on a phone
        // line of a submitted log is a report the operator never sent.
        //
        // It touches only a slot the ruleset declares `Rst` AND sources as a
        // `"constant"`: an RST the operator typed or a modem copied is a value somebody
        // actually exchanged, and rewriting one is what `FieldSpec`'s own header
        // forbids.
        if mode_class.eq_ignore_ascii_case("PH") {
            self.fit_sent_rst(&mut tx, mode_class);
        }
        tx
    }

    /// A row's sent RST at the digit count its mode class takes: a slot the ruleset declares
    /// `Rst` and sources as a `"constant"` is `59` on a phone row and the session's own (the
    /// 3-digit form) on any other. Every other slot is left as it is, for the reason
    /// [`tx_for_row`](Self::tx_for_row) gives — and that is where the phone half is applied to
    /// a contact being logged; a contact edited into another mode class is re-fitted here.
    pub fn fit_sent_rst(&self, tx: &mut [FieldValue], mode_class: &str) {
        for v in tx.iter_mut() {
            if !self.is_constant_rst(v.key) {
                continue;
            }
            if mode_class.eq_ignore_ascii_case("PH") {
                v.raw = "59".to_string();
            } else if let Some(own) = self.my_exchange.iter().find(|m| m.key == v.key) {
                v.raw = own.raw.clone();
            }
        }
    }

    /// ⭐ **The sent RST a CW or digital row carries unless the operator types another** — the
    /// session's own value for the slot its role sends as a `"constant"` RST (`599`), which is
    /// what [`fit_sent_rst`](Self::fit_sent_rst) stamps on any row but a phone one. `None` when
    /// the role sends no such slot (both Field Day events): then there is no report to override,
    /// and the entry strip offers no "RST sent" box.
    pub fn sent_rst_constant(&self) -> Option<&str> {
        self.my_exchange
            .iter()
            .find(|v| self.is_constant_rst(v.key))
            .map(|v| v.raw.as_str())
    }

    /// The slot [`fit_sent_rst`](Self::fit_sent_rst) fits and the "RST sent" box overrides: one
    /// the ruleset declares `Rst` AND sources as a `"constant"`.
    fn is_constant_rst(&self, key: &str) -> bool {
        self.exchange.field(key).is_some_and(|f| {
            f.source == "constant" && matches!(f.kind, super::FieldKind::Rst { .. })
        })
    }

    /// ⭐ **The operator's own sent RST for ONE contact** (the entry strip's optional "RST sent"
    /// box, N1MM's Snt) in place of the constant on `tx`, a row's sent exchange. It touches
    /// exactly the slot [`fit_sent_rst`](Self::fit_sent_rst) fits, a `"constant"` RST, and
    /// nothing else: a serial, a location or a typed value is never rewritten here. The caller
    /// has already checked the value with [`sent_rst_ok`](Self::sent_rst_ok).
    pub fn override_sent_rst(&self, tx: &mut [FieldValue], raw: &str) {
        for v in tx.iter_mut().filter(|v| self.is_constant_rst(v.key)) {
            v.raw = raw.to_string();
        }
    }

    /// Is `raw` a sent RST for a row of `mode_class`: two digits on phone (readability 1–5,
    /// strength 1–9), three on CW and digital (and tone 1–9) — the digit counts
    /// [`fit_sent_rst`](Self::fit_sent_rst) gives the constant. Anything else is refused rather
    /// than logged: a submitted log cannot be corrected after the deadline.
    pub fn sent_rst_ok(raw: &str, mode_class: &str) -> bool {
        let digits = if mode_class.eq_ignore_ascii_case("PH") {
            2
        } else {
            3
        };
        let b = raw.as_bytes();
        b.len() == digits
            && (b'1'..=b'5').contains(&b[0])
            && b[1..].iter().all(|d| (b'1'..=b'9').contains(d))
    }

    /// The contact is logged (or abandoned): nothing is in flight any more.
    pub fn clear_in_flight(&mut self) {
        self.in_flight = None;
    }

    /// ⭐ **"I moved" (§4.1) — edit the exchange this session is COMPOSING.**
    ///
    /// `values` names `(slot id, raw)` for the slots that changed; every other slot
    /// keeps what it had. It takes effect on the NEXT contact and touches nothing
    /// already written:
    ///
    /// * rows already logged carry their own `tx` and are not reachable from here;
    /// * an exchange already **in flight** is left alone — it has been sent to that
    ///   peer, and the number they copied is the number that must be logged.
    ///
    /// **Where the location comes from.** The role's first sent [`FieldKind::Enum`]
    /// slot is the one a [`RoleSelector::MyLocationIn`] reads, so that slot's new
    /// value is the new [`MyLocation::state`]. Field Day's is `SECTION`.
    ///
    /// ⭐ **A QSO party's `QTH` is the location itself** — a `derived:` slot the role
    /// fills from [`MyLocation`] — so a move there changes the half of the location the
    /// role sends ([`moved_location`](Self::moved_location)): the COUNTY for the in-state
    /// role, from the list the county it sends now came from, and the state, province or
    /// country for every other role. Over the state line is refused below; a county line
    /// is refused there, because it is two contacts and never one place to send from.
    ///
    /// ⚠️ **Refuses a move that changes ROLE** — §3.3 ruling 3. Crossing a state line
    /// flips `sends`, `receives` and the whole multiplier universe, which is a
    /// separate entry and a separate Cabrillo file, not a move. The caller shows
    /// [`MOVE_CHANGES_ROLE`] and offers to end the session.
    ///
    /// ⚠️ **This writes the SESSION only.** The other half of ruling 2 — the setting a
    /// genuinely new session starts from — belongs to the caller, because this crate
    /// holds no settings. `Engine::contest_i_moved` writes both or neither.
    ///
    /// An `Enum` slot is checked against its domain, because a section that is not a
    /// section goes on the air and then into a submitted log. Other kinds are stored
    /// with the same trim + uppercase [`Self::field_day`] applies and no further
    /// check: a `Pattern` needs a matcher this crate does not carry, and
    /// approximating one would be the thing [`FieldKind::Pattern`] forbids.
    pub fn move_to(&mut self, values: &[(&str, &str)]) -> Result<(), String> {
        let role = self.role();
        let mut next = self.my_exchange.clone();
        let mut where_now = self.my_location.clone();
        for (key, raw) in values {
            if !role.sends.contains(key) {
                return Err(format!("{key} is not a slot this role sends"));
            }
            let field = self
                .exchange
                .field(key)
                .ok_or_else(|| format!("{key} is not a slot this exchange declares"))?;
            let raw = normalise_sent(field, &raw.trim().to_ascii_uppercase());
            if let super::FieldKind::Enum { domain } = field.kind {
                if !domain.contains(&raw) {
                    return Err(format!("\"{raw}\" is not a {} value", domain.id));
                }
            }
            // ⭐ A GRID is the other shape whose universe this crate can state, and a
            // move is exactly when a rover's changes. An unchecked one goes on the air
            // and then becomes a multiplier bucket of its own in every log that copies
            // it — the same failure a section that is not a section makes, one line up.
            if let super::FieldKind::Grid { chars } = field.kind {
                if !accepts(field, &raw, role) {
                    return Err(format!(
                        "\"{raw}\" is not a {chars}-character Maidenhead grid square."
                    ));
                }
            }
            if is_my_location(field) {
                where_now = self.moved_location(field, role, &raw, where_now)?;
            }
            // ⭐ CONFIRMED, as a session built at the new place confirms it: a `OneOf`
            // records the arm its value matched — the list a county came from — which is
            // what names it in a header (ILQP's `IL-COUNTY`) and picks its export tag. An
            // `Enum` was checked above and records its one domain either way.
            let v = self
                .exchange
                .copied(key, &raw)
                .expect("the slot resolved one line above");
            match next.iter_mut().find(|x| x.key == v.key) {
                Some(slot) => *slot = v,
                None => next.push(v),
            }
        }
        if let Some(loc) = role
            .sends
            .iter()
            .find(|k| {
                matches!(
                    self.exchange.field(k).map(|f| f.kind),
                    Some(super::FieldKind::Enum { .. })
                )
            })
            .and_then(|k| next.iter().find(|v| v.key == *k))
        {
            where_now.state = loc.raw.clone();
        }
        // Ruling 3, evaluated rather than asserted: the candidate location is what
        // `role()` reads, so ask the candidate which role it is in.
        let mut candidate = self.clone();
        candidate.my_location = where_now.clone();
        if candidate.role().id != role.id {
            return Err(MOVE_CHANGES_ROLE.to_string());
        }
        self.my_exchange = next;
        self.my_location = where_now;
        Ok(())
    }

    /// Where I am once the location slot `field` sends `raw`, or the sentence refusing the
    /// move — [`sent_value`]'s location arms run backwards, and checked against them.
    ///
    /// * **In the state** the slot is the COUNTY, and the new one must be on the list the
    ///   county sent now came from (the arm recorded when the session was built). A place
    ///   this contest knows that is not on it — a state, a province, `DX` — is over the
    ///   line, in another role: another entry. Anything else is not a county.
    /// * **Every other role** sends its state, province or country, so that is what moves:
    ///   to a value the slot takes, in the same role. And it must be what a session at the
    ///   new place SENDS — a dx entrant whose sponsor asks for the literal `DX` sends it
    ///   from anywhere, and has nothing to move.
    fn moved_location(
        &self,
        field: &'static super::FieldSpec,
        role: &'static RoleSpec,
        raw: &str,
        mut at: MyLocation,
    ) -> Result<MyLocation, String> {
        // A station on a county line sends both counties and logs each contact once per
        // county: two contacts, never one place to send from.
        if raw.contains('/') {
            return Err(
                "I moved takes one place at a time. On a county line, send both \
                 counties yourself and log each contact once per county, switching \
                 between them with I moved."
                    .to_string(),
            );
        }
        let arm = self.exchange.copied(field.key, raw).and_then(|v| v.domain);
        if role.id == "in_state" {
            let counties = self
                .my_exchange
                .iter()
                .find(|v| v.key == field.key)
                .and_then(|v| v.domain);
            return match arm {
                Some(a) if Some(a) == counties => {
                    at.county = Some(raw.to_string());
                    Ok(at)
                }
                Some(_) if self.role_at(raw) != role.id => Err(MOVE_CHANGES_ROLE.to_string()),
                _ => Err(format!("\"{raw}\" is not one of this contest's counties.")),
            };
        }
        if !accepts(field, raw, role) {
            return Err(format!(
                "\"{raw}\" is not a value the {} slot of this contest accepts.",
                field.key
            ));
        }
        if self.role_at(raw) != role.id {
            return Err(MOVE_CHANGES_ROLE.to_string());
        }
        at.state = raw.to_string();
        at.dxcc = raw == "DX";
        // A location source reads the role and the location and nothing else, so the
        // station data it is asked with is never read.
        let sends = sent_value(field, role, &StationData::default(), &at)?;
        if sends != raw {
            return Err(format!(
                "Your {} in this contest is {sends} wherever you are, so there is nothing \
                 for I moved to change.",
                field.key
            ));
        }
        Ok(at)
    }

    /// The role this exchange gives a station at `state` — `"DX"` declaring the dx role, as
    /// `contest_qth_state` does.
    fn role_at(&self, state: &str) -> &'static str {
        let mut there = self.clone();
        there.my_location = MyLocation {
            county: None,
            state: state.to_string(),
            dxcc: state == "DX",
        };
        there.role().id
    }

    /// ⭐ **May "I moved" change these slots in this contest?** `Err` is the sentence saying
    /// why not. Every contest but Field Day asks this before [`move_to`](Self::move_to):
    /// Field Day's class and section have settings of their own.
    ///
    /// The slot a move changes is WHERE I AM — the QTH a QSO party fills from the location —
    /// and only where the sponsor's rules make a station that changes it a new station,
    /// which the rules data states as the dupe key's SENT slots (`moves`): each party's own
    /// mobile rule. CQ WW RTTY's W/VE stations send a state as well, from one place for the
    /// whole contest, and are refused.
    ///
    /// Nothing else is where I am: a report, a zone, a grid, and above all a SERIAL. The
    /// composing exchange holds a placeholder where the number goes, and a number written
    /// into it would freeze the run at that number for the rest of the contest.
    pub fn check_move(&self, values: &[(&str, &str)], moves: &[&str]) -> Result<(), String> {
        let Some(slot) = self
            .role()
            .sends
            .iter()
            .copied()
            .find(|k| self.exchange.field(k).is_some_and(is_my_location))
        else {
            return Err(format!(
                "{} does not send your county, state or province, so there is nothing for \
                 I moved to change.",
                self.contest_id
            ));
        };
        if !moves.contains(&slot) {
            return Err(format!(
                "{}'s rules have no provision for a station that moves during the contest, \
                 so your {slot} stays {}.",
                self.contest_id,
                self.field(slot)
            ));
        }
        match values.iter().find(|(k, _)| *k != slot) {
            Some((key, _)) => Err(format!(
                "I moved changes only your {slot}; {key} is not part of where you are."
            )),
            None => Ok(()),
        }
    }
}

/// [`ContestSession::location_warning`] for a freshly built session.
///
/// The trigger is exactly three facts: the exchange has a `w_ve` role, the station's
/// own call places it in [`W_VE_ENTITIES`] (or in [`W_VE_IF_LISTED`] where that role
/// lists its code), and the role came out `dx` without the operator declaring DX. The call alone is not enough to warn on (a Hawaii call is
/// DX in CQ WW RTTY), and the role alone is not either (a DX entrant is DX).
fn location_warning(s: &ContestSession) -> Option<LocationWarning> {
    let w_ve = s.exchange.roles.iter().find(|r| r.id == "w_ve")?;
    let RoleSelector::MyLocationIn(listed) = w_ve.selector else {
        return None;
    };
    if s.role().id != "dx" || s.my_location.dxcc {
        return None;
    }
    let mine = s.my_call_location?;
    let on_the_list = W_VE_IF_LISTED
        .iter()
        .any(|(entity, code)| *entity == mine.entity && listed.contains(code));
    if !W_VE_ENTITIES.contains(&mine.entity) && !on_the_list {
        return None;
    }
    let typed = s.my_location.state.clone();
    let hints = if typed.is_empty() {
        Vec::new()
    } else {
        location_hints(s.exchange, listed, &typed)
    };
    Some(LocationWarning {
        typed,
        hints,
        entity: mine.entity,
    })
}

/// The listed W/VE codes an unlisted value most likely means — read off the ARRL/RAC
/// section table, because the likely mistake is typing a SECTION where the contest
/// wants a state or province: `EMA` is "Eastern Massachusetts", so `MA`; `NL` is
/// "Newfoundland/Labrador", so `NF` or `LB`. A code is suggested when the section's name
/// contains the code's own place name, or the code itself (`MDC` is "Maryland-DC").
/// A value that is not a section, or whose name names no listed place (`SV`, Sacramento
/// Valley), gets no suggestion rather than a guess.
fn location_hints(
    exchange: &'static super::ExchangeSpec,
    listed: &'static [&'static str],
    typed: &str,
) -> Vec<&'static str> {
    let Some(section) = crate::fd_rules::sections().iter().find(|x| x.code == typed) else {
        return Vec::new();
    };
    let words: Vec<&str> = section
        .name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .collect();
    let mut out: Vec<&'static str> = Vec::new();
    // ⚠️ **Every domain the slot can draw on, including a `OneOf`'s arms.** A QSO party's
    // QTH is county-or-state-or-anything-else, so a walk that looked only at plain `Enum`
    // slots found no universe at all there and the warning shipped with no suggestion —
    // exactly where the mistake (a section typed into the state box) is most likely.
    let domains = exchange.fields.iter().flat_map(|f| match f.kind {
        super::FieldKind::Enum { domain } => vec![domain],
        super::FieldKind::OneOf(arms) => arms
            .iter()
            .filter_map(|a| match a {
                super::FieldKind::Enum { domain } => Some(*domain),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    });
    for domain in domains {
        for (code, name) in domain.values {
            // A place name, without the call area the sponsor appends: "Ontario (VE3)".
            let place = name.split(" (").next().unwrap_or(name);
            let named = section.name.contains(place) || words.contains(code);
            if named && listed.contains(code) && !out.contains(code) {
                out.push(code);
            }
        }
    }
    out
}

/// Cabrillo's `CATEGORY-POWER` tokens.
const POWER_TOKENS: [&str; 3] = ["HIGH", "LOW", "QRP"];

/// A declared Cabrillo category token, trimmed and upper-cased — or `""` when it is not one of
/// the tokens Cabrillo defines for that axis. A value this build does not recognise is not a
/// claim to repeat in a header.
fn cabrillo_token(raw: &str, tokens: &[&str]) -> String {
    let up = raw.trim().to_ascii_uppercase();
    if tokens.contains(&up.as_str()) {
        up
    } else {
        String::new()
    }
}

/// The value ONE sent slot takes, from the source the ruleset declares for it (§3.4).
///
/// ⚠️ **It switches on `FieldSpec::source`, never on `FieldSpec::kind`.** Kind says
/// what a slot IS; source says where its value comes from, and the two are genuinely
/// independent — a QSO party's `QTH` and Sweepstakes' `SEC` are both enum-shaped and
/// one is derived from the operator's location while the other is read straight out of
/// `fd_section`. Deriving the source from the kind would be a second mapping that the
/// loader's validator does not check.
fn sent_value(
    field: &'static super::FieldSpec,
    role: &'static RoleSpec,
    station: &StationData,
    my_location: &MyLocation,
) -> Result<String, String> {
    match field.source {
        // An RST is the only constant in the researched set, and its DIGIT COUNT is the
        // ruleset's own declaration — `599` for the 3-digit slot all four QSO parties
        // declare, `59` for a 2-digit one. ⚠️ It does NOT vary with the on-air mode
        // here: the session has no mode, and a mode-aware constant is applied where the
        // mode is known (`FieldDayLog::log_submode_at`, which is per row).
        "constant" => match field.kind {
            super::FieldKind::Rst { digits } if digits <= 2 => Ok("59".to_string()),
            super::FieldKind::Rst { .. } => Ok("599".to_string()),
            _ => Err(format!(
                "{} declares a constant source, but this build has a constant only for \
an RST slot",
                field.key
            )),
        },
        // The PLACEHOLDER, not the number. A serial is issued at compose time, onto
        // `in_flight`, and the row copies it from there (§2.6, batch 3) — this is the
        // template's shape, and the one thing it must not be is the live counter.
        "serial" => Ok("0".to_string()),
        // ⭐ What the operator typed for this contest, checked against the slot's shape HERE —
        // the one moment before it goes on the air. A blank is returned blank, and the caller
        // refuses a required slot that is. A number out of range or a text too long is
        // refused rather than cut: it is the operator's own value, and a cut one would go on
        // the air as something they never typed.
        crate::fd_rules::SENT_SOURCE_ENTERED => {
            let v = station
                .entered
                .get(field.key)
                .map(|v| v.trim().to_ascii_uppercase())
                .unwrap_or_default();
            match field.kind {
                _ if v.is_empty() => Ok(v),
                super::FieldKind::Number { min, max } => match v.parse::<u32>() {
                    Ok(n) if (min..=max).contains(&n) => Ok(n.to_string()),
                    _ => Err(format!(
                        "Your {} is \"{v}\" — it must be a number from {min} to {max}.",
                        field.key
                    )),
                },
                super::FieldKind::Text { max_len } if v.chars().count() > max_len as usize => Err(
                    format!("Your {} is longer than {max_len} characters.", field.key),
                ),
                // ⭐ **One word of A-Z, 0-9 and `/`, and nothing else**, the one rule for CW, RTTY
                // and PSK. Each wider character keyed something the operator never typed: `!` is
                // the CW macros' worked-call shorthand, expanded AFTER `{EXCH}` (`cw::expand`), so
                // `HI!` went out as `HI` and the other station's call; a letter with no Morse
                // (`Ü`) refused every CW message and was dropped on RTTY; `;` ends a radio
                // keyer's command; a control character rode PSK's varicode; braces read as a
                // macro token; and a space split one slot into two words and two Cabrillo columns.
                super::FieldKind::Text { .. }
                    if !v.chars().all(|c| c.is_ascii_alphanumeric() || c == '/') =>
                {
                    Err(format!(
                        "Your {} may only use letters, digits and / — no spaces or punctuation.",
                        field.key
                    ))
                }
                _ => Ok(v),
            }
        }
        // ⭐ §3.4's `QTH`: one slot, county or state or DX, chosen by ROLE.
        //
        // The role decides rather than the value being probed against each domain in
        // turn, and the difference is not academic: Ohio and Michigan both have a Wayne
        // county, so a Michigan operator whose `contest_qth_county` happens to hold an
        // Ohio abbreviation would be sent out as an Ohio station by a probe and is sent
        // out as `MI` by this. The ids are §2.3's own role vocabulary, which every
        // shipped QSO-party ruleset uses; anything else sends the state, which is the
        // safe half — a state that is not in the slot's domains is REFUSED below,
        // while a county silently accepted is a wrong exchange nobody sees.
        // ⭐ §6.3's `PREC`: the entry category, restated as a letter. It is DERIVED
        // rather than typed so the letter on 400 QSO lines and the `CATEGORY-*` headers
        // of the same entry cannot disagree — see `contest::sweepstakes` for the
        // sponsor's own table and for why an undeclared axis refuses.
        "derived:precedence" => super::sweepstakes::precedence(
            super::cabrillo::OperatorCategory::from_token(&station.contest_category_operator)
                .unwrap_or_default(),
            &station.contest_category_power,
            &station.contest_category_assisted,
            &station.contest_category_station,
        )
        .map(str::to_string),
        "derived:my_location" => Ok(match role.id {
            "in_state" => my_location.county.clone().unwrap_or_default(),
            "dx" => "DX".to_string(),
            _ => my_location.state.clone(),
        }),
        // ⭐ The same slot for a contest whose sentence ends differently: *"IL stations
        // give RS/T and county; others give RS/T and state, province or country"*
        // (w9awe.org's own 2025 ILQP rules, read 2026-09-17). A DX entrant sends THEIR
        // COUNTRY as they declared it, because this contest has no `DX` token to send.
        //
        // It is a second derivation rather than a flag on the first because the arm it
        // replaces is the one four shipped rulesets are written against — OhQP's *"DX
        // stations outside of W/VE send RST and "DX""* — and a file says which sentence
        // it means. Both read the same two settings, which is what keeps `derived:`
        // from being a place to hide a missing one.
        //
        // ⚠️ An entrant who has declared nothing resolves EMPTY here, and the caller
        // refuses a required slot that does — inventing `DX` would transmit a token
        // this contest does not define.
        "derived:my_location_or_typed" => Ok(match role.id {
            "in_state" => my_location.county.clone().unwrap_or_default(),
            _ => my_location.state.clone(),
        }),
        other => match other.split_once(':') {
            Some(("setting", name)) => station
                .setting(name)
                .map(|v| v.trim().to_ascii_uppercase())
                .ok_or_else(|| {
                    format!(
                        "{} is sourced from the setting {name:?}, which this build does \
not carry",
                        field.key
                    )
                }),
            _ => Err(format!(
                "{} declares source {other:?}, which a session cannot supply",
                field.key
            )),
        },
    }
}

/// Is this slot the operator's LOCATION — a QSO party's `QTH`, which one of the two
/// location sources [`sent_value`] reads fills from [`MyLocation`] through the role, and
/// which `contest_qth_county` and `contest_qth_state` hold?
fn is_my_location(field: &super::FieldSpec) -> bool {
    matches!(
        field.source,
        "derived:my_location" | "derived:my_location_or_typed"
    )
}

/// ⭐ **The one KIND-driven normalisation a sent value gets, and it is a CUT rather
/// than a rewrite.**
///
/// [`FieldSpec`](super::FieldSpec)'s own header forbids rewriting what a station sent,
/// and this does not: `my_exchange` is the SOURCE a row copies from, never the record of
/// a row already logged, so what is normalised here is what is about to go on the air.
///
/// Today it is grids and only grids. `mygrid` is the station's identity setting and a
/// six-character locator is correct there — it is what awards want and what a logbook
/// record should carry — while ARRL VHF §4.1 asks for *"4-character Maidenhead
/// grid-square locator"*. That is exactly the split
/// [`qso::air_grid`](crate::qso) already makes at the FT message boundary: the settings
/// grid is untouched and only what leaves the antenna is cut. Without the cut an
/// operator with a perfectly ordinary `EN52AA` would either be refused a contest they
/// are entitled to enter, or would transmit a locator that counts as its own multiplier
/// in every log that copies it.
///
/// A slot of any other kind is returned unchanged: there is no other shape this build
/// can shorten without guessing.
/// Does `key` name this exchange's serial slot? Found by KIND, never by name — the
/// same rule `fieldday::issued_serial` states: Sweepstakes calls it `NR`, a rules file
/// is free to call it something else, and a name list would silently stop matching on
/// the contest after next.
fn is_serial_slot(spec: &'static super::ExchangeSpec, key: &str) -> bool {
    matches!(
        spec.field(key).map(|f| f.kind),
        Some(super::FieldKind::Serial { .. })
    )
}

fn normalise_sent(field: &'static super::FieldSpec, raw: &str) -> String {
    match field.kind {
        super::FieldKind::Grid { chars } => raw.chars().take(chars as usize).collect(),
        _ => raw.to_string(),
    }
}

/// Is `raw` a value this slot's declared shape holds, FOR THIS ROLE?
///
/// Only the shapes whose universe this crate CAN state are checked — an `Enum`'s domain,
/// a `Grid`'s Maidenhead form, and a `OneOf`'s arms. A `Pattern` needs a matcher this
/// crate does not carry and a `Number`'s bounds are checked by whatever parsed it;
/// approximating either is exactly what
/// [`FieldKind::Pattern`](super::FieldKind::Pattern) forbids, so both pass.
///
/// ⭐ **The role is a parameter because a `OneOf`'s catch-all arm belongs to ONE role,
/// not to the slot.** TNQP and TXQP express "or a U.S. state, Canadian province or DXCC
/// entity" as a free-text arm, because neither sponsor publishes a list of those — so
/// the slot accepts anything and the OUT-OF-STATE role is right to. The IN-STATE role
/// is not: its value is a county, the sponsor publishes exactly which counties, and a
/// county that is not one goes on the air and then into a submitted log. So for
/// `in_state` a slot that declares any `Enum` arm must match one of them.
fn accepts(field: &'static super::FieldSpec, raw: &str, role: &'static RoleSpec) -> bool {
    let in_any_enum_arm = |arms: &'static [super::FieldKind]| {
        arms.iter().any(|a| match a {
            super::FieldKind::Enum { domain } => domain.contains(raw),
            _ => false,
        })
    };
    match field.kind {
        super::FieldKind::Enum { domain } => domain.contains(raw),
        // ⭐ A [`FieldKind::Grid`] is the third shape whose universe this crate CAN
        // state: a Maidenhead locator is a closed form, not a pattern needing a matcher,
        // and `message::is_valid_grid` is the one place this build decides what one is
        // (it already gates FT keying on the same question). The length is checked
        // separately because that predicate accepts 4 AND 6 and the ruleset declares
        // which the sponsor asked for — a six-character locator sent into a four-
        // character slot is a multiplier of its own in every log that copies it.
        super::FieldKind::Grid { chars } => {
            raw.len() == chars as usize && crate::message::is_valid_grid(raw)
        }
        super::FieldKind::OneOf(arms) => {
            let has_enum_arm = arms
                .iter()
                .any(|a| matches!(a, super::FieldKind::Enum { .. }));
            if role.id == "in_state" && has_enum_arm {
                return in_any_enum_arm(arms);
            }
            arms.iter().any(|a| match a {
                super::FieldKind::Enum { domain } => domain.contains(raw),
                _ => true,
            })
        }
        _ => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fieldday::FdEvent;

    /// ⭐ **A contest priced by the relation between two stations REFUSES to start in a
    /// build with no country file** — the half of the guard that can only be seen where no
    /// resolver is installed, which is this binary (`contest::callsign`'s own test asserts
    /// that premise).
    ///
    /// The alternative it replaces is the silent one: every contact of a 48-hour contest
    /// scoring zero because nothing could say where the other station was.
    #[test]
    fn a_relation_priced_contest_refuses_a_build_with_no_country_file() {
        assert!(
            !super::super::call_resolver_installed(),
            "the premise: this test binary installs no resolver"
        );
        let rs = crate::fd_rules::ruleset_by_id("cqww_cw", crate::fd_rules::CURRENT_RULES_YEAR)
            .expect("cqww_cw is a shipped ruleset");
        let station = StationData {
            mycall: "W9XYZ".to_string(),
            contest_cq_zone: "4".to_string(),
            ..Default::default()
        };
        let err = ContestSession::for_ruleset(rs, &station)
            .expect_err("no country file, no relation, no score");
        assert!(err.contains("country file"), "{err}");
        assert!(err.contains("CQ-WW-CW"), "{err}");
        // ⭐ POSITIVE CONTROL, and it is the one that matters: a contest that does NOT
        // price by relation builds fine in the same binary. The refusal is the points
        // rule, not a session constructor that has stopped working.
        let oh = crate::fd_rules::ruleset_by_id("ohqp", crate::fd_rules::CURRENT_RULES_YEAR)
            .expect("ohqp is a shipped ruleset");
        assert!(ContestSession::for_ruleset(
            oh,
            &StationData {
                contest_qth_state: "OH".to_string(),
                contest_qth_county: "FRAN".to_string(),
                ..Default::default()
            }
        )
        .is_ok());
        // …including TNQP, which declares a `DxccEntity` multiplier and is deliberately
        // NOT refused: it shipped counting nothing, and taking the contest away over one
        // term of its multiplier total would be a worse answer than an honest short one.
        let tn = crate::fd_rules::ruleset_by_id("tnqp", crate::fd_rules::CURRENT_RULES_YEAR)
            .expect("tnqp is a shipped ruleset");
        assert!(tn
            .scoring
            .multipliers
            .iter()
            .any(|m| matches!(m.source, super::super::MultSource::DxccEntity)));
        assert!(ContestSession::for_ruleset(
            tn,
            &StationData {
                contest_qth_state: "TN".to_string(),
                contest_qth_county: "WILL".to_string(),
                ..Default::default()
            }
        )
        .is_ok());
    }

    /// ⭐ **The two QTH derivations, side by side over the same operator.**
    ///
    /// Every QSO party in the shipped set ends its exchange sentence the same way —
    /// OhQP: *"DX stations outside of W/VE send RST and "DX""* — and the Illinois QSO
    /// Party does not: *"Exchange: IL stations give RS/T and county; others give RS/T
    /// and state, province or country"* (w9awe.org's own 2025 rules, read 2026-09-17).
    /// A DX entrant there sends **their country**, and there is no token for "DX" in
    /// the contest at all.
    ///
    /// The difference is one role's arm, so it is one derivation beside the other
    /// rather than a flag on the old one: a ruleset says which sentence it means, and
    /// the four shipped parties keep the one they were written against.
    #[test]
    fn the_or_typed_derivation_sends_a_dx_operators_country_where_my_location_sends_dx() {
        use super::super::spec::{AdifTags, Domain, FieldKind, FieldSpec};
        static ANY: Domain = Domain {
            id: "test_qth",
            adif: AdifTags {
                rcvd: Some("STATE"),
                sent: Some("MY_STATE"),
            },
            values: &[
                ("COOK", "Cook"),
                ("WI", "Wisconsin"),
                ("GERMANY", "Germany"),
            ],
        };
        static OLD: FieldSpec = FieldSpec {
            key: "QTH",
            adif: AdifTags {
                rcvd: Some("STATE"),
                sent: Some("MY_STATE"),
            },
            label: None,
            required: true,
            source: "derived:my_location",
            kind: FieldKind::Enum { domain: &ANY },
        };
        static NEW: FieldSpec = FieldSpec {
            source: "derived:my_location_or_typed",
            ..OLD
        };
        static ROLES: &[RoleSpec] = &[
            RoleSpec {
                id: "in_state",
                selector: RoleSelector::Always,
                sends: &["QTH"],
                receives: &["QTH"],
                constant_sent: &[],
            },
            RoleSpec {
                id: "w_ve",
                selector: RoleSelector::Always,
                sends: &["QTH"],
                receives: &["QTH"],
                constant_sent: &[],
            },
            RoleSpec {
                id: "dx",
                selector: RoleSelector::Always,
                sends: &["QTH"],
                receives: &["QTH"],
                constant_sent: &[],
            },
        ];
        let station = StationData::default();
        let at = |field: &'static FieldSpec, role: usize, loc: &MyLocation| {
            sent_value(field, &ROLES[role], &station, loc).expect("both derivations resolve")
        };
        let dx_op = MyLocation {
            county: None,
            state: "GERMANY".to_string(),
            dxcc: true,
        };
        // The whole difference, on the one role it touches.
        assert_eq!(at(&NEW, 2, &dx_op), "GERMANY");
        assert_eq!(
            at(&OLD, 2, &dx_op),
            "DX",
            "POSITIVE CONTROL: the shipped derivation still sends OhQP's literal DX"
        );
        // …and nothing else moves: the other two roles answer identically under both.
        let il_op = MyLocation {
            county: Some("COOK".to_string()),
            state: "IL".to_string(),
            dxcc: false,
        };
        let w_ve_op = MyLocation {
            county: None,
            state: "WI".to_string(),
            dxcc: false,
        };
        for (role, loc, want) in [(0, &il_op, "COOK"), (1, &w_ve_op, "WI")] {
            assert_eq!(at(&OLD, role, loc), want);
            assert_eq!(at(&NEW, role, loc), want);
        }
        // ⚠️ A DX entrant who has typed nothing resolves EMPTY, not `DX`. The empty is
        // what `for_ruleset` refuses by name ("Your QTH is empty…"); inventing a `DX`
        // here would put a token on the air that this contest does not define.
        assert_eq!(
            at(
                &NEW,
                2,
                &MyLocation {
                    county: None,
                    state: String::new(),
                    dxcc: true,
                }
            ),
            ""
        );
    }

    #[test]
    fn a_field_day_session_declares_its_section_as_its_location() {
        let s = ContestSession::field_day(FdEvent::ArrlFd, "3a", " wi ");
        assert_eq!(s.my_location.state, "WI");
        assert_eq!(s.contest_id, "ARRL-FIELD-DAY");
        assert_eq!(
            s.my_exchange
                .iter()
                .map(|v| (v.key, v.raw.as_str()))
                .collect::<Vec<_>>(),
            vec![("CLASS", "3A"), ("SECTION", "WI")]
        );
        // The SECTION value carries the domain that matched it; CLASS is a pattern
        // and has none.
        assert_eq!(s.my_exchange[0].domain, None);
        assert_eq!(s.my_exchange[1].domain, Some("fd_sections"));
    }

    #[test]
    fn field_days_single_unconditional_role_is_always_the_role() {
        let mut s = ContestSession::field_day(FdEvent::WinterFd, "2O", "WI");
        assert_eq!(s.role().id, "");
        // …and it does not move when the declared location does, because the role is
        // unconditional. (The QSO-party case, where it DOES move, is batch 8.)
        s.my_location.state = "OH".into();
        assert_eq!(s.role().id, "");
        assert_eq!(s.role().sends, &["CLASS", "SECTION"]);
    }

    /// §2.6, both halves. One peer gets ONE number however many times their exchange
    /// is composed; a second peer gets the next one. Field Day sends no serial, so the
    /// exchange under test declares one.
    #[test]
    fn a_serial_is_issued_once_per_peer_not_once_per_compose() {
        let mut s = serial_session();
        let a1 = s.compose_for("W1AW", 10).tx.clone();
        let a2 = s.compose_for("W1AW", 20).tx.clone();
        let a3 = s.compose_for("w1aw", 30).tx.clone();
        assert_eq!(serial_of(&a1), "1");
        assert_eq!(a1, a2, "a repeat renders from the in-flight value");
        assert_eq!(a1, a3, "…and matches the peer case-insensitively");
        assert_eq!(s.next_serial, 2, "one issue, one advance");
        // POSITIVE CONTROL: two different peers really do get two numbers, so the
        // assertion above is about the peer and not about a counter that never moves.
        let b = s.compose_for("K1ABC", 40).tx.clone();
        assert_eq!(serial_of(&b), "2");
        assert_eq!(s.next_serial, 3);
    }

    #[test]
    fn a_row_takes_the_issued_exchange_for_its_own_peer_and_the_live_one_otherwise() {
        let mut s = serial_session();
        s.compose_for("W1AW", 10);
        assert_eq!(serial_of(&s.tx_for_row("W1AW", "DIG")), "1");
        // A row for somebody else is not described by W1AW's issue.
        assert_eq!(serial_of(&s.tx_for_row("K1ABC", "DIG")), "0");
        s.clear_in_flight();
        assert_eq!(serial_of(&s.tx_for_row("W1AW", "DIG")), "0");
    }

    /// ⭐ **Reading the run never moves it** — the property the cockpit rides on.
    ///
    /// `Engine::contest_sent_exchange` renders `{EXCH}` from this, and it is called on
    /// every snapshot tick and every macro preview. The placeholder must never leak
    /// (`"0"` is a serial nobody was given) and neither must the read advance anything.
    #[test]
    fn the_serial_to_show_is_the_one_in_flight_and_reading_it_issues_nothing() {
        let mut s = serial_session();
        // Nothing in flight: the number the NEXT contact will be issued, read twice.
        assert_eq!(s.serial_now(), Some(1));
        assert_eq!(s.serial_now(), Some(1));
        assert_eq!(s.next_serial, 1, "a read advanced the run");

        // In flight: the number that station was actually given, not the next one.
        s.compose_for("W1AW", 10);
        assert_eq!(s.next_serial, 2);
        assert_eq!(s.serial_now(), Some(1), "the peer in flight holds 1");

        // The contact ends and its number is spent.
        s.clear_in_flight();
        assert_eq!(s.serial_now(), Some(2));

        // An exchange with no serial slot has no number to show, ever.
        assert_eq!(
            ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI").serial_now(),
            None
        );
    }

    /// §4.1: the move lands on the SESSION, and on the location the role is derived
    /// from — together, because the exchange and the role must never disagree about
    /// where I am.
    #[test]
    fn i_moved_edits_the_composing_exchange_and_the_location_together() {
        let mut s = ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI");
        s.move_to(&[("SECTION", " il ")]).expect("IL is a section");
        assert_eq!(s.field("SECTION"), "IL");
        assert_eq!(s.my_location.state, "IL");
        // Untouched slots keep what they had — a move is not a re-declaration.
        assert_eq!(s.field("CLASS"), "3A");
        // …and the value still carries the domain that matched it, so the export tag
        // and the multiplier bucket are chosen the same way as on a fresh session.
        assert_eq!(
            s.my_exchange
                .iter()
                .find(|v| v.key == "SECTION")
                .and_then(|v| v.domain),
            Some("fd_sections")
        );
    }

    /// A section that is not a section would go on the air and then into a submitted
    /// log. The domain is the check, and a refusal leaves the session where it was.
    #[test]
    fn i_moved_refuses_a_value_its_domain_does_not_hold() {
        let mut s = ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI");
        let e = s.move_to(&[("SECTION", "ZZZ")]).unwrap_err();
        assert!(e.contains("fd_sections"), "{e}");
        assert_eq!(s.field("SECTION"), "WI", "a refused move moves nothing");
        assert_eq!(s.my_location.state, "WI");
        // A slot this role does not send is refused by name rather than appended.
        assert!(s.move_to(&[("NOPE", "X")]).is_err());
    }

    /// ⚠️ The exchange ALREADY SENT to the peer in flight is what they copied. A move
    /// takes effect on the NEXT contact and must not rewrite this one.
    #[test]
    fn i_moved_does_not_touch_an_exchange_already_in_flight() {
        let mut s = ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI");
        s.compose_for("K1ABC", 100);
        s.move_to(&[("SECTION", "IL")]).expect("IL is a section");
        assert_eq!(
            s.tx_for_row("K1ABC", "DIG")
                .iter()
                .find(|v| v.key == "SECTION")
                .map(|v| v.raw.clone()),
            Some("WI".to_string()),
            "the contact in flight was worked from WI"
        );
        // POSITIVE CONTROL: the very next contact does get the new section, so the
        // assertion above is about the in-flight exchange and not about a move that
        // silently did nothing.
        s.clear_in_flight();
        assert_eq!(
            s.tx_for_row("W1AW", "DIG")
                .iter()
                .find(|v| v.key == "SECTION")
                .map(|v| v.raw.clone()),
            Some("IL".to_string())
        );
    }

    /// ⭐ §3.3 ruling 3: a move that lands in a different ROLE is refused with the
    /// named message, and nothing changes. Field Day's one role is unconditional, so
    /// this needs the two-role shape batch 8 ships for real.
    #[test]
    fn i_moved_refuses_a_move_that_changes_role() {
        let mut s = two_role_session();
        // Inside the in-state list: an ordinary move.
        s.move_to(&[("QTH", "TN")])
            .expect("TN keeps the in-state role");
        assert_eq!(s.role().id, "in_state");
        assert_eq!(s.my_location.state, "TN");
        // Across the line: refused, by name, with the session untouched.
        let e = s.move_to(&[("QTH", "CT")]).unwrap_err();
        assert_eq!(e, MOVE_CHANGES_ROLE);
        assert_eq!(s.field("QTH"), "TN", "a refused move moves nothing");
        assert_eq!(s.my_location.state, "TN");
        assert_eq!(s.role().id, "in_state");
    }

    /// A session of a shipped QSO party, built the way the engine builds one: through the
    /// ruleset and the station data Settings holds. `state` `DX` declares the dx role, as
    /// `contest_qth_state` does.
    fn party_from(event: &str, state: &str, county: &str) -> ContestSession {
        let rs = crate::fd_rules::ruleset_by_id(event, crate::fd_rules::CURRENT_RULES_YEAR)
            .expect("a shipped ruleset");
        ContestSession::for_ruleset(
            rs,
            &StationData {
                contest_qth_state: state.to_string(),
                contest_qth_county: county.to_string(),
                dxcc: state == "DX",
                ..Default::default()
            },
        )
        .expect("a legal place to start from")
    }

    /// ⭐ **A QSO party's QTH is where I am: a mobile's move changes the COUNTY it sends from.**
    ///
    /// The Illinois mobile goes from Kane into Will. The location the role is derived from
    /// moves with the exchange, and the county is recorded with the list it matched, as a
    /// session built in Will records it, so the `IL-COUNTY` header can still name it.
    #[test]
    fn a_party_move_changes_the_county_it_sends_from() {
        let mut s = party_from("ilqp", "IL", "KANE");
        s.move_to(&[("QTH", " will ")])
            .expect("Will is an Illinois county");
        assert_eq!(s.field("QTH"), "WILL");
        assert_eq!(
            (
                s.my_location.county.as_deref(),
                s.my_location.state.as_str(),
                s.role().id
            ),
            (Some("WILL"), "IL", "in_state"),
            "the county moved; the state and the role did not"
        );
        let qth = s
            .my_exchange
            .iter()
            .find(|v| v.key == "QTH")
            .expect("QTH is sent");
        assert_eq!(
            (qth.domain, s.exchange.name_of(qth)),
            (Some("il_counties"), Some("Will"))
        );
    }

    /// An in-state move must land on one of the sponsor's counties. Over the state line is
    /// another entry, a county line is two contacts, and anything else is not a county —
    /// each refused in words, with the session where it was.
    #[test]
    fn a_party_move_refuses_what_is_not_one_county_in_words() {
        let mut s = party_from("ilqp", "IL", "KANE");
        for (typed, why) in [
            ("ZZZ", "\"ZZZ\" is not one of this contest's counties."),
            // Indiana: a state this contest knows, where an Illinois entry is not.
            ("IN", MOVE_CHANGES_ROLE),
            (
                "COOK/WILL",
                "I moved takes one place at a time. On a county line, send both counties \
                 yourself and log each contact once per county, switching between them with \
                 I moved.",
            ),
        ] {
            assert_eq!(
                s.move_to(&[("QTH", typed)]),
                Err(why.to_string()),
                "{typed}"
            );
        }
        assert_eq!(
            (s.field("QTH"), s.my_location.county.as_deref()),
            ("KANE", Some("KANE")),
            "a refused move moves nothing"
        );
    }

    /// ⭐ **Every other role moves its STATE**, and stays in its role: a W/VE station in the
    /// New York QSO Party drives from Pennsylvania into Ohio. Into New York is another
    /// entry. And a DX entrant there sends the literal `DX` wherever it is, so it has
    /// nothing to move.
    #[test]
    fn a_party_move_outside_the_state_changes_the_state_it_sends() {
        let mut s = party_from("nyqp", "PA", "");
        s.move_to(&[("QTH", "OH")])
            .expect("Ohio keeps the W/VE role");
        assert_eq!(
            (s.field("QTH"), s.my_location.state.as_str(), s.role().id),
            ("OH", "OH", "w_ve")
        );
        assert_eq!(
            s.move_to(&[("QTH", "ALB")]),
            Err(MOVE_CHANGES_ROLE.to_string()),
            "Albany County is in New York"
        );
        assert_eq!(s.field("QTH"), "OH", "a refused move moves nothing");

        let mut dx = party_from("nyqp", "DX", "");
        assert_eq!(dx.role().id, "dx", "harness: the dx role");
        // A place this contest has no code for is not a value the slot takes.
        assert_eq!(
            dx.move_to(&[("QTH", "DL")]),
            Err("\"DL\" is not a value the QTH slot of this contest accepts.".to_string())
        );
        assert_eq!(
            dx.move_to(&[("QTH", "ALB")]),
            Err(
                "Your QTH in this contest is DX wherever you are, so there is nothing for I \
                 moved to change."
                    .to_string()
            )
        );
        // …and a W/VE state is a W/VE entry, which is another entry.
        assert_eq!(
            dx.move_to(&[("QTH", "OH")]),
            Err(MOVE_CHANGES_ROLE.to_string())
        );
        assert_eq!(dx.field("QTH"), "DX");

        // A moved session is where a session built at the new place would be: a station
        // outside California that declares DX is a DX station.
        let mut s = party_from("cqp", "NV", "");
        s.move_to(&[("QTH", "DX")])
            .expect("DX is outside California too");
        assert_eq!(
            (s.field("QTH"), &s.my_location),
            ("DX", &party_from("cqp", "DX", "").my_location)
        );
    }

    /// ⭐ **Whether the QTH may move at all is the sponsor's rule**, which the rules data
    /// states as the dupe key's sent slots: each party's mobile rule. Under a sponsor with
    /// none — CQ WW RTTY's W/VE stations send a state from one place for the whole contest,
    /// and that session cannot be built here without a country file — the same session is
    /// refused in words. And only the location moves: a report is not where I am.
    #[test]
    fn a_move_needs_the_sponsors_mobile_rule_and_moves_only_the_location() {
        let s = party_from("ilqp", "IL", "KANE");
        assert_eq!(s.check_move(&[("QTH", "WILL")], &["QTH"]), Ok(()));
        assert_eq!(
            s.check_move(&[("QTH", "WILL")], &[]),
            Err(
                "IL QSO Party's rules have no provision for a station that moves during the \
                 contest, so your QTH stays KANE."
                    .to_string()
            )
        );
        assert_eq!(
            s.check_move(&[("RST", "579")], &["QTH"]),
            Err("I moved changes only your QTH; RST is not part of where you are.".to_string())
        );
    }

    /// A two-role exchange whose roles are selected on location — the shape every QSO
    /// party has and no exchange this build ships does.
    fn two_role_session() -> ContestSession {
        use super::super::spec::{AdifTags, Domain, FieldKind, FieldSpec};
        static STATES: Domain = Domain {
            id: "test_states",
            adif: AdifTags {
                rcvd: Some("STATE"),
                sent: Some("MY_STATE"),
            },
            values: &[
                ("TN", "Tennessee"),
                ("KY", "Kentucky"),
                ("CT", "Connecticut"),
            ],
        };
        static F: &[FieldSpec] = &[FieldSpec {
            key: "QTH",
            adif: AdifTags {
                rcvd: Some("STATE"),
                sent: Some("MY_STATE"),
            },
            label: None,
            required: true,
            source: "derived:my_location",
            kind: FieldKind::Enum { domain: &STATES },
        }];
        static R: &[RoleSpec] = &[
            RoleSpec {
                id: "in_state",
                selector: RoleSelector::MyLocationIn(&["TN", "KY"]),
                sends: &["QTH"],
                receives: &["QTH"],
                constant_sent: &[],
            },
            RoleSpec {
                id: "out_of_state",
                selector: RoleSelector::Always,
                sends: &["QTH"],
                receives: &["QTH"],
                constant_sent: &[],
            },
        ];
        static S: ExchangeSpec = ExchangeSpec {
            name: "tworole",
            fields: F,
            roles: R,
        };
        let mut s = ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI");
        s.exchange = &S;
        s.my_location = MyLocation {
            county: None,
            state: "KY".into(),
            dxcc: false,
        };
        s.my_exchange = vec![FieldValue {
            key: "QTH",
            raw: "KY".into(),
            domain: Some("test_states"),
        }];
        s
    }

    fn serial_of(tx: &[FieldValue]) -> &str {
        tx.iter()
            .find(|v| v.key == "NR")
            .map(|v| v.raw.as_str())
            .unwrap_or("")
    }

    /// A one-role exchange with a serial slot — the shape Sweepstakes and CQ WPX have
    /// and neither Field Day event does.
    fn serial_session() -> ContestSession {
        use super::super::spec::{AdifTags, FieldKind, FieldSpec, SerialScope};
        static F: &[FieldSpec] = &[FieldSpec {
            key: "NR",
            adif: AdifTags {
                rcvd: Some("SRX"),
                sent: Some("STX"),
            },
            label: None,
            required: true,
            source: "serial",
            kind: FieldKind::Serial {
                scope: SerialScope::PerContest,
            },
        }];
        static R: &[RoleSpec] = &[RoleSpec {
            id: "",
            selector: RoleSelector::Always,
            sends: &["NR"],
            receives: &["NR"],
            constant_sent: &[],
        }];
        static S: ExchangeSpec = ExchangeSpec {
            name: "serialtest",
            fields: F,
            roles: R,
        };
        let mut s = ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI");
        s.exchange = &S;
        s.my_exchange = vec![FieldValue {
            key: "NR",
            raw: "0".into(),
            domain: None,
        }];
        s
    }
}
