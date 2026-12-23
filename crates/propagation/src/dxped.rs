//! DXpedition tracker — fuses active/upcoming DXpeditions with the operator's
//! *needs* and *live propagation* into "needed × workable-now" cards: the
//! non-expert payoff ("C91RU is NEW on 20 m, active, and 20 m is open toward it
//! now — call 14.074 in Hound mode").

use std::collections::HashSet;

use serde::Serialize;

use crate::advisor::PropAdvisory;
use crate::awards::{counted_entity, counted_zone, RecordFields};
use crate::dxcc;
use crate::geo::{bearing_deg, compass_octant, haversine_km, maidenhead_to_latlon};
use crate::likelihood::{BandOutlook, PathModel, Workability};
use crate::model::{exact_mode, feed_mode, mode_key, Band, ModeClass, Region, SpaceWx};

/// How "needed" a DXpedition slot is for the operator.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum NeedKind {
    /// All-Time New One — entity never worked. Highest priority.
    Atno,
    NewBand,
    NewMode,
    /// Worked but unconfirmed — a confirmation opportunity.
    Confirm,
    Satisfied,
}

impl NeedKind {
    pub fn label(self) -> &'static str {
        match self {
            NeedKind::Atno => "ATNO",
            NeedKind::NewBand => "New band",
            NeedKind::NewMode => "New mode",
            NeedKind::Confirm => "Confirm",
            NeedKind::Satisfied => "Have it",
        }
    }
    fn weight(self) -> u32 {
        match self {
            NeedKind::Atno => 100,
            NeedKind::NewBand | NeedKind::NewMode => 60,
            NeedKind::Confirm => 25,
            NeedKind::Satisfied => 0,
        }
    }
}

/// Whether the operator can work it right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum WorkStatus {
    WorkNow,
    OpeningPredicted,
    NotOpen,
}

/// FT8 DXpedition operating mode (drives how-to-call advice).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Ft8DxpMode {
    FoxHound,
    Mshv,
    SuperFox,
}

impl Ft8DxpMode {
    fn how_to_call(self) -> &'static str {
        match self {
            Ft8DxpMode::FoxHound => "Enable Hound mode; call 1000–4000 Hz",
            Ft8DxpMode::Mshv => "Call anywhere in the passband (MSHV multi-stream)",
            Ft8DxpMode::SuperFox => "Call anywhere incl. 0–1000 Hz (Super Fox)",
        }
    }
}

/// A planned or active DXpedition (merged from NG3K/DX-World/ClubLog upstream).
#[derive(Debug, Clone)]
pub struct DxpeditionPlan {
    pub call: String,
    pub entity: String,
    pub grid: Option<String>,
    pub start_unix: i64,
    /// EXCLUSIVE: the first instant it is no longer on the air. An announcement names its last
    /// day; the calendar parser stores the instant after that day (`live::dxped`).
    pub end_unix: i64,
    pub bands: Vec<Band>,
    /// Announced modes (e.g. "CW","SSB","FT8") from the calendar source.
    pub modes: Vec<String>,
    pub ft8_mode: Option<Ft8DxpMode>,
    /// ClubLog most-wanted rank (1 = rarest), if known.
    pub most_wanted_rank: Option<u32>,
    /// The operation's own website, when the calendar source published one —
    /// NG3K links the callsign to it (~a third of announcements have one).
    /// Always `http`/`https`; the parser refuses any other scheme.
    pub website: Option<String>,
}

impl DxpeditionPlan {
    pub fn active(&self, now: i64) -> bool {
        now >= self.start_unix && now < self.end_unix
    }
    fn latlon(&self) -> Option<(f64, f64)> {
        self.grid.as_deref().and_then(maidenhead_to_latlon)
    }
}

/// The operator's needs — implemented by [`LogNeeds`] (from the ADIF log) or by
/// [`NeedsSet`] (manual/demo). `mode` is the mode the station is heard in, as its source names
/// it: an exact mode ("FT8", "USB"), a class label where that is all the source knows
/// ("Digital", "Phone"), or a name no contact is logged in ("WSPR" — see [`exact_mode`]). A
/// work-now card asks once per mode its operation announced ([`announced_need`]).
pub trait OperatorNeeds {
    fn need(&self, entity: &str, band: Band, mode: &str) -> NeedKind;

    /// Whether a new mode is counted by class (CW / Phone / Digital) rather than mode by mode, so
    /// a row says which it is ([`LogNeeds::count_new_mode_by_class`]).
    fn new_mode_by_class(&self) -> bool {
        false
    }
}

/// A simple in-memory needs model holding the **needed** slots explicitly (for
/// the demo / offline / tests). Does not model mode-needs (ignores `mode`).
#[derive(Default)]
pub struct NeedsSet {
    /// Entities never worked at all (ATNO).
    pub atno: HashSet<String>,
    /// (entity, band) slots still needed.
    pub needed_band: HashSet<(String, Band)>,
    /// (entity, band) worked-but-unconfirmed.
    pub confirm: HashSet<(String, Band)>,
}

impl OperatorNeeds for NeedsSet {
    fn need(&self, entity: &str, band: Band, _mode: &str) -> NeedKind {
        if self.atno.contains(entity) {
            NeedKind::Atno
        } else if self.needed_band.contains(&(entity.to_string(), band)) {
            NeedKind::NewBand
        } else if self.confirm.contains(&(entity.to_string(), band)) {
            NeedKind::Confirm
        } else {
            NeedKind::Satisfied
        }
    }
}

/// Needs derived from the operator's **ADIF logbook**. Holds what's been
/// *worked* (entities, bands, modes, confirmations) and answers `need()`
/// by absence — so an **empty log naturally makes every entity ATNO** (a
/// newcomer sees every active DXpedition as a candidate, refining as they log).
#[derive(Default)]
pub struct LogNeeds {
    worked_entity: HashSet<String>,
    worked_band: HashSet<(String, Band)>,
    /// `(entity, mode)`, any band, the mode through [`mode_key`] — the "new mode" need's slots.
    /// FT8 and FT4 are two modes here, as they are on the callsign card, which keys the log's
    /// modes with the same fold.
    worked_mode: HashSet<(String, String)>,
    /// `(entity, mode class)`, any band — what the "new mode" need falls back to for a station
    /// heard in a class alone (a cluster spot placed by its frequency) or in a mode no contact is
    /// logged in (a WSPR beacon), see [`exact_mode`].
    /// Also what it reads for every station while [`Self::count_new_mode_by_class`] is on.
    worked_class: HashSet<(String, ModeClass)>,
    /// The operator counts a new mode by class ([`Self::count_new_mode_by_class`]).
    new_mode_by_class: bool,
    confirmed_band: HashSet<(String, Band)>,
    /// CQ zones worked, PER BAND (for WAZ "new zone" need-aware spotting) —
    /// `(zone, band)`, keyed like the awards engine's slots. See
    /// [`worked_grids`](Self::worked_grids) for why these are per band.
    worked_zones: HashSet<(u8, Band)>,
    /// 4-char Maidenhead grids worked, PER BAND (for the "new grid" need) —
    /// `(grid, band)`. Call-independent. Per band because a grid square is an
    /// award slot on EACH band (VUCC is a per-band award): FN31 worked on 20 m
    /// is genuinely new again on 2 m, where a grid is far harder to come by.
    worked_grids: HashSet<(String, Band)>,
    /// US states worked, PER BAND (for the WAS "new state" need) — `(state,
    /// band)`, from the logged ADIF STATE. Canonicalized to the 50 WAS codes;
    /// junk/territory states dropped.
    worked_states: HashSet<(String, Band)>,
    /// CQ zones / grids / states CONFIRMED (QSL/LoTW), per band — the subset of the
    /// `worked_*` sets whose contact carried a confirmation. Mirrors `confirmed_band`
    /// for DXCC: a zone/grid/state worked-but-unconfirmed is a genuine CONFIRMATION
    /// opportunity (WAZ/VUCC/WAS all need a confirmation), and the need scorer raises a
    /// Confirm row for it just as it already does for DXCC.
    confirmed_zones: HashSet<(u8, Band)>,
    confirmed_grids: HashSet<(String, Band)>,
    confirmed_states: HashSet<(String, Band)>,
    /// Grids worked / confirmed VIA SATELLITE (`PROP_MODE=SAT`), band-independent
    /// — the Satellite-VUCC slot set the pass-earn ranking ([`crate::satneeds`])
    /// consults. Kept apart from the per-band `worked_grids`: ARRL counts a
    /// satellite contact toward Satellite VUCC only, so it must not suppress a
    /// terrestrial per-band NewGrid need (and, band-independent, a sat QSO counts
    /// here whatever band its label names).
    worked_grids_sat: HashSet<String>,
    confirmed_grids_sat: HashSet<String>,
    /// IOTA island groups worked / confirmed, any band (the award counts each group once) —
    /// the New IOTA need's log side ([`Self::add_iota`]).
    worked_iota: HashSet<String>,
    confirmed_iota: HashSet<String>,
}

impl LogNeeds {
    pub fn new() -> Self {
        Self::default()
    }

    /// Count a "new mode" by class, CW / Phone / Digital, as the DXCC mode awards do, instead of
    /// each mode on its own: with an entity worked on FT8, RTTY is then no new mode and CW still
    /// is. Off in a new model. Every need asked of this model follows it.
    pub fn count_new_mode_by_class(&mut self, on: bool) {
        self.new_mode_by_class = on;
    }

    /// Fold one logged contact in, by its call alone: the entity, zone and state gate it counts
    /// toward are the ones [`add_qso`](Self::add_qso) gives a record that carries no DXCC number
    /// or CQ zone. `band` is an ADIF band label ("20m"), `mode` the contact's stored mode: the
    /// ADIF reader has already let a SUBMODE that names the real mode win (FT4, JS8, Q65 and the
    /// rest under MFSK). Terrestrial only — a caller folding real log records uses
    /// [`add_qso`](Self::add_qso), which also takes the satellite flag and what the record
    /// carries.
    pub fn add(
        &mut self,
        call: &str,
        band: &str,
        mode: &str,
        grid: Option<&str>,
        state: Option<&str>,
        confirmed: bool,
    ) {
        self.add_qso(
            call,
            band,
            mode,
            grid,
            state,
            confirmed,
            false,
            RecordFields::default(),
        )
    }

    /// The full fold: [`add`](Self::add) plus `sat` — whether the contact was
    /// made through a satellite (`PROP_MODE=SAT`) — and what the contact's record
    /// carries beyond its call ([`RecordFields`]). Production log folds go
    /// through here so satellite credit and the record's numbers are stated, not
    /// defaulted. A satellite contact's grid credits the satellite sets only (see
    /// the field docs); the entity/zone/state slots are folded as today — the
    /// per-award satellite exclusions beyond grids (satellite DXCC, WAZ's satellite
    /// ban) are a deliberate non-goal here.
    ///
    /// The entity, the CQ zone and the US-state gate are the ones the awards count the contact
    /// toward ([`counted_entity`], [`counted_zone`]): its record's DXCC number (LoTW's first) and
    /// CQ zone, else its call through cty.dat, a WAE area as the entity it belongs to (Sicily as
    /// Italy). So the board never calls an entity needed that the Awards view counts: a 2015 K1N
    /// contact carrying Navassa's 182 is Navassa here too, not the United States its call reads
    /// as today. A contact the record puts in no entity (DXCC 0) or in a deleted one earns no
    /// entity slot — a deleted entity is never a need.
    // Eight positional facts of one QSO. A params struct would rename, not reduce,
    // them — every caller is a log fold that already holds all eight by name.
    #[allow(clippy::too_many_arguments)]
    pub fn add_qso(
        &mut self,
        call: &str,
        band: &str,
        mode: &str,
        grid: Option<&str>,
        state: Option<&str>,
        confirmed: bool,
        sat: bool,
        rec: RecordFields,
    ) {
        // The band this contact credits. EVERY need below is a per-band slot, so a
        // contact whose band label doesn't resolve credits none of them — the same
        // rule the awards engine applies ("a band label that doesn't parse counts
        // the entity but no slot"). Resolved once, up front, so the grid/state/zone
        // slots and the DXCC slot can never disagree about what band this was.
        let worked_on = Band::from_band_token(band).or_else(|| Band::from_mhz(parse_mhz(band)));
        // A worked grid is independent of call resolution / DXCC — track it first.
        // Satellite grids go to the band-independent satellite sets INSTEAD of the
        // per-band slots (Satellite VUCC is its own award).
        if let Some(g) = grid.and_then(crate::needalert::grid4) {
            if sat {
                self.worked_grids_sat.insert(g.clone());
                if confirmed {
                    self.confirmed_grids_sat.insert(g);
                }
            } else if let Some(b) = worked_on {
                self.worked_grids.insert((g.clone(), b));
                if confirmed {
                    self.confirmed_grids.insert((g, b));
                }
            }
        }
        let resolved = dxcc::resolve(call);
        let counted = counted_entity(resolved.as_ref(), &rec);
        // LoTW's state where the record keeps one beside the log's, as the awards count it.
        let state = crate::awards::counted_state(state, &rec);
        // A worked US state (WAS) — from the log's ADIF STATE, but GATED on a
        // US-family DXCC entity, exactly like the awards engine. Without the gate,
        // a non-US subdivision code that collides with a US postal code (Australian
        // "WA" = Western Australia, Brazilian "SC"/"PA"/etc.) would poison the
        // worked set and wrongly SUPPRESS a genuinely-needed US state.
        if counted.is_some_and(|c| c.is_us_state()) {
            if let (Some(s), Some(b)) = (state.and_then(crate::awards::valid_state), worked_on) {
                self.worked_states.insert((s.to_string(), b));
                if confirmed {
                    self.confirmed_states.insert((s.to_string(), b));
                }
            }
        }
        // WAZ zone is valid even on a WAE/CQ-only entity, so track it BEFORE the
        // DXCC gate (need-aware spotting flags a new CQ zone independently). Confirmed as WAZ
        // credits it, an Authenticity-Guaranteed eQSL included, so the board asks for no
        // confirmation the Awards view already counts.
        if let (Some(zone), Some(b)) = (counted_zone(resolved.as_ref(), &rec), worked_on) {
            self.worked_zones.insert((zone, b));
            if confirmed || rec.qsl.eqsl_ag_confirmed() {
                self.confirmed_zones.insert((zone, b));
            }
        }
        // The needs model is DXCC-oriented (a "new one" = a new current DXCC entity):
        // a contact in no entity, or in a deleted one, fills no entity slot.
        let Some(counted) = counted.filter(|c| !c.deleted) else {
            return;
        };
        let entity = counted.name.to_string();
        self.worked_entity.insert(entity.clone());
        self.worked_mode.insert((entity.clone(), mode_key(mode)));
        self.worked_class
            .insert((entity.clone(), ModeClass::from_adif(mode)));
        if let Some(b) = worked_on {
            self.worked_band.insert((entity.clone(), b));
            if confirmed {
                self.confirmed_band.insert((entity, b));
            }
        }
    }

    /// Number of distinct worked entities (for diagnostics / UI).
    pub fn worked_entities(&self) -> usize {
        self.worked_entity.len()
    }

    /// The distinct DXCC entities worked, by name (any band, any propagation) —
    /// the ATNO filter the satellite pass-earn ranking borrows.
    pub fn worked_entity_names(&self) -> &HashSet<String> {
        &self.worked_entity
    }

    /// Grids worked via satellite, band-independent (the Satellite-VUCC slots held).
    pub fn worked_grids_sat(&self) -> &HashSet<String> {
        &self.worked_grids_sat
    }

    /// Grids CONFIRMED via satellite (the Satellite-VUCC confirmations held).
    pub fn confirmed_grids_sat(&self) -> &HashSet<String> {
        &self.confirmed_grids_sat
    }

    /// CQ zones the operator has worked, per band (need-aware spotting's "new zone").
    pub fn worked_zones(&self) -> &HashSet<(u8, Band)> {
        &self.worked_zones
    }

    /// 4-char Maidenhead grids the operator has worked, per band ("new grid").
    pub fn worked_grids(&self) -> &HashSet<(String, Band)> {
        &self.worked_grids
    }

    /// US states the operator has worked, per band (the WAS "new state" need).
    pub fn worked_states(&self) -> &HashSet<(String, Band)> {
        &self.worked_states
    }

    /// CQ zones the operator has CONFIRMED, per band (the WAZ Confirm opportunity).
    pub fn confirmed_zones(&self) -> &HashSet<(u8, Band)> {
        &self.confirmed_zones
    }

    /// Grids the operator has CONFIRMED, per band (the VUCC Confirm opportunity).
    pub fn confirmed_grids(&self) -> &HashSet<(String, Band)> {
        &self.confirmed_grids
    }

    /// US states the operator has CONFIRMED, per band (the WAS Confirm opportunity).
    pub fn confirmed_states(&self) -> &HashSet<(String, Band)> {
        &self.confirmed_states
    }

    /// Fold one logged contact's IOTA reference in: the island group it worked, and whether the
    /// contact is confirmed the way IOTA credits it (a card or LoTW — the log's award-grade
    /// confirmation). Read through [`crate::iota::canonical`], the resolver the heard side scores
    /// by, so a group logged in any spelling clears the need for that group; a reference that is
    /// not one counts nothing.
    pub fn add_iota(&mut self, iota: Option<&str>, confirmed: bool) {
        let Some(r) = iota.and_then(crate::iota::canonical) else {
            return;
        };
        if confirmed {
            self.confirmed_iota.insert(r.clone());
        }
        self.worked_iota.insert(r);
    }

    /// IOTA groups the operator has worked, any band (the New IOTA need).
    pub fn worked_iota(&self) -> &HashSet<String> {
        &self.worked_iota
    }

    /// IOTA groups the operator has CONFIRMED by card or LoTW (the IOTA Confirm opportunity).
    pub fn confirmed_iota(&self) -> &HashSet<String> {
        &self.confirmed_iota
    }

    /// The worked+confirmed zone/grid/state slots the need scorer consults, bundled so
    /// callers pass one argument instead of six.
    pub fn slots(&self) -> crate::needalert::AwardSlots<'_> {
        crate::needalert::AwardSlots {
            worked_zones: &self.worked_zones,
            confirmed_zones: &self.confirmed_zones,
            worked_grids: &self.worked_grids,
            confirmed_grids: &self.confirmed_grids,
            worked_states: &self.worked_states,
            confirmed_states: &self.confirmed_states,
            worked_iota: &self.worked_iota,
            confirmed_iota: &self.confirmed_iota,
        }
    }
}

/// Best-effort MHz parse from an ADIF band label, for the `from_mhz` fallback
/// when a band string isn't a recognized label.
fn parse_mhz(band: &str) -> f64 {
    band.trim_end_matches(['m', 'M']).parse().unwrap_or(0.0)
}

impl OperatorNeeds for LogNeeds {
    fn need(&self, entity: &str, band: Band, mode: &str) -> NeedKind {
        // The heard mode goes through the SAME fold the log's modes did, so working the station
        // in the mode it is heard in is exactly what clears the need. A station heard in a
        // class alone, or in a mode no contact is logged in, is new only when no mode of that
        // class was ever worked, and so is every station while the operator counts a new mode by
        // class.
        let mode_worked = match exact_mode(mode).filter(|_| !self.new_mode_by_class) {
            Some(key) => self.worked_mode.contains(&(entity.to_string(), key)),
            None => self
                .worked_class
                .contains(&(entity.to_string(), ModeClass::from_adif(mode))),
        };
        if !self.worked_entity.contains(entity) {
            NeedKind::Atno
        } else if !self.worked_band.contains(&(entity.to_string(), band)) {
            NeedKind::NewBand
        } else if !mode_worked {
            NeedKind::NewMode
        } else if !self.confirmed_band.contains(&(entity.to_string(), band)) {
            NeedKind::Confirm
        } else {
            NeedKind::Satisfied
        }
    }

    fn new_mode_by_class(&self) -> bool {
        self.new_mode_by_class
    }
}

/// The need a work-now card shows for `band`: the strongest of the needs of the modes its operation
/// announced, each judged as the Needed board judges a station heard in it, so the card is a new
/// mode while any announced mode has never been worked with the entity. A mode the announcement
/// names only as a class or a family ("Digital", "PSK") is judged by that class, and an operation
/// that announced none by the Digital class, as a cluster spot placed by its frequency is.
fn announced_need(
    needs: &dyn OperatorNeeds,
    entity: &str,
    band: Band,
    modes: &[String],
) -> NeedKind {
    if modes.is_empty() {
        return needs.need(entity, band, ModeClass::Digital.label());
    }
    modes
        .iter()
        .map(|m| needs.need(entity, band, &judged_mode(m)))
        .max_by_key(|n| n.weight())
        .unwrap_or(NeedKind::Satisfied)
}

/// An announced mode as [`announced_need`] judges it: the mode itself when the feeds know it,
/// else its class.
fn judged_mode(m: &str) -> String {
    feed_mode(m).unwrap_or_else(|| ModeClass::from_adif(m).label().into())
}

/// The announced modes that are a new mode for the operator on any of `bands`, as announced and
/// in the announcement's order: what a "new mode" calendar entry names.
fn announced_new_modes(
    needs: &dyn OperatorNeeds,
    entity: &str,
    bands: &[Band],
    modes: &[String],
) -> Vec<String> {
    modes
        .iter()
        .filter(|m| {
            let judged = judged_mode(m);
            bands
                .iter()
                .any(|&b| needs.need(entity, b, &judged) == NeedKind::NewMode)
        })
        .cloned()
        .collect()
}

/// One actionable card.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkableCard {
    pub call: String,
    pub entity: String,
    pub need: NeedKind,
    pub band: String,
    pub bearing_deg: f32,
    pub octant: String,
    pub distance_km: f32,
    pub status: WorkStatus,
    /// Modelled contact-likelihood word for this band/path right now.
    pub likelihood: String,
    /// Likelihood score 0..1 (model, possibly upgraded by live evidence).
    pub likelihood_score: f32,
    /// True when live PSK Reporter spots confirm this band toward the DX region.
    pub live_confirmed: bool,
    pub how_to_call: String,
    /// The announced FT8 DXpedition protocol, kept STRUCTURED beside the English
    /// `how_to_call` sentence it also produces. The interface needs to branch on it —
    /// a SuperFox operation is one Nexus cannot decode in this version, and an
    /// operator has to learn that before they call, not in the middle of a pileup —
    /// and branching on the wording of a prose string is how that goes stale.
    /// `None` = the calendar announced no FT8 protocol.
    pub ft8_mode: Option<Ft8DxpMode>,
    pub window_hint: String,
    pub priority: u32,
    /// The expedition's ANNOUNCED modes (from the NG3K listing) — routes a map
    /// click-to-work to the right cockpit (a CW-only operation must open CW, not
    /// the FT8 default). Empty = unannounced (treated as digital).
    pub modes: Vec<String>,
}

/// A calendar entry — an announced DXpedition with its dates, so the operator can plan for it:
/// one that has not started yet ([`DxpedDashboard::upcoming`]) or one on the air now
/// ([`DxpedDashboard::on_air`]).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEntry {
    pub call: String,
    pub entity: String,
    pub region: String,
    pub start_unix: i64,
    pub end_unix: i64,
    pub bands: Vec<String>,
    pub modes: Vec<String>,
    pub octant: String,
    pub bearing_deg: f32,
    pub distance_km: f32,
    /// Best-band outlooks (modelled daily windows) for planning the chase.
    pub outlook: Vec<BandOutlook>,
    /// One-line headline, e.g. "20m Good 1400–1700Z".
    pub best: String,
    /// The operation's own website when the source published one, so the UI can
    /// open it. `None` → the UI falls back to the callsign's QRZ page.
    pub website: Option<String>,
    /// What the operation is for this operator: the strongest need over every band it announced,
    /// each judged as a work-now card's is ([`announced_need`]). `Satisfied` = already worked on
    /// all of them. `None` = not judged: it announced no band, or its call resolves to an area
    /// that is not a DXCC entity (which the log can never satisfy).
    pub need: Option<NeedKind>,
    /// Which of the announced modes are new, as announced, while `need` is `NewMode`; empty
    /// otherwise. A card that says only "new mode" above an FT8 calling hint reads as if FT8 were
    /// the new one when it is FT4, so the card names it.
    pub new_modes: Vec<String>,
    /// Club Log's most-wanted rank of the entity (1 = rarest), when the source carried one.
    pub most_wanted_rank: Option<u32>,
}

/// The DXpedition dashboard: what's workable on air **now**, plus the forward
/// **calendar** of announced operations to plan for.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DxpedDashboard {
    pub workable_now: Vec<WorkableCard>,
    pub active: Vec<String>,
    pub upcoming: Vec<CalendarEntry>,
    /// Every operation on the air now with what its announcement said (dates, bands, modes,
    /// page) and what it is for the operator: the calls of `active`, in that order. A work-now
    /// card exists only for a band still needed, so an operation worked on every band has no
    /// card and would otherwise be a bare callsign.
    pub on_air: Vec<CalendarEntry>,
}

/// Builds the dashboard from plans + needs + the live advisory.
pub struct DxpeditionTracker {
    me_latlon: Option<(f64, f64)>,
}

impl DxpeditionTracker {
    pub fn new(me_grid: &str) -> Self {
        Self {
            me_latlon: maidenhead_to_latlon(me_grid),
        }
    }

    pub fn dashboard(
        &self,
        now: i64,
        plans: &[DxpeditionPlan],
        needs: &dyn OperatorNeeds,
        advisory: &PropAdvisory,
        wx: &SpaceWx,
    ) -> DxpedDashboard {
        let pm = PathModel::new(self.me_latlon);
        let mut workable = Vec::new();
        let mut active = Vec::new();
        let mut upcoming = Vec::new();
        let mut on_air = Vec::new();

        for p in plans {
            let dx = p.latlon();
            let (bearing, dist) = match (self.me_latlon, dx) {
                (Some(me), Some(d)) => (bearing_deg(me, d) as f32, haversine_km(me, d) as f32),
                _ => (0.0, 0.0),
            };
            let region = dx
                .map(|(lat, lon)| Region::from_latlon(lat, lon).label())
                .unwrap_or("—");

            // Match needs on the *resolver* entity (cty.dat canonical) so it lines up with the
            // log-derived needs, not NG3K's free-text name, and judge the modes the operation
            // announced. An operation has no record, so its entity comes from its call alone;
            // a logged contact's comes from its record first (`LogNeeds::add_qso`).
            let resolved = dxcc::resolve(&p.call);
            let is_dxcc = !matches!(&resolved, Some(i) if !i.is_dxcc);
            let match_entity = resolved
                .map(|i| i.entity.to_string())
                .unwrap_or_else(|| p.entity.clone());
            // The entry a calendar row draws, with the day's outlook modelled from `from`.
            let entry = |from: i64| {
                let (outlook, best) = self.calendar_outlook(&pm, dx, &p.bands, from, wx);
                let need = if is_dxcc {
                    p.bands
                        .iter()
                        .map(|&b| announced_need(needs, &match_entity, b, &p.modes))
                        .max_by_key(|n| n.weight())
                } else {
                    None
                };
                CalendarEntry {
                    call: p.call.clone(),
                    entity: p.entity.clone(),
                    region: region.to_string(),
                    start_unix: p.start_unix,
                    end_unix: p.end_unix,
                    bands: p.bands.iter().map(|b| b.label().to_string()).collect(),
                    modes: p.modes.clone(),
                    octant: compass_octant(bearing as f64).to_string(),
                    bearing_deg: bearing,
                    distance_km: dist,
                    outlook,
                    best,
                    website: p.website.clone(),
                    new_modes: if need == Some(NeedKind::NewMode) {
                        announced_new_modes(needs, &match_entity, &p.bands, &p.modes)
                    } else {
                        Vec::new()
                    },
                    need,
                    most_wanted_rank: p.most_wanted_rank,
                }
            };

            // Forward calendar: announced operations that haven't started yet.
            if !p.active(now) {
                if p.start_unix > now {
                    // Model each announced band's best daily window over the op's
                    // first UTC day so the operator can plan the chase.
                    upcoming.push(entry(p.start_unix));
                }
                continue; // upcoming or ended → no live card
            }

            // Active now → workable cards per needed band.
            // A call resolving to a WAE/CQ-only entity (e.g. an IG9/IT9 IOTA op)
            // is not a DXCC "new one" under the area's own name, and `LogNeeds`
            // never holds that name (it counts such a contact as the entity it
            // belongs to, Italy) — so it could never be satisfied and would stick as
            // a permanent ATNO. Skip it, as the Needed board's scorer does.
            if !is_dxcc {
                continue;
            }
            active.push(p.call.clone());
            on_air.push(entry(now));
            for &band in &p.bands {
                let need = announced_need(needs, &match_entity, band, &p.modes);
                if need == NeedKind::Satisfied {
                    continue;
                }

                // Modelled contact likelihood for this band/path, upgraded by
                // live PSK Reporter evidence toward the DX's region.
                let model_s = dx.map(|d| pm.score(d, band, now, wx)).unwrap_or(0.0);
                let (evidence, region_match) = self.observed(advisory, band, region);
                let live_confirmed = region_match && evidence >= 0.30;
                let fused = if region_match {
                    model_s.max(evidence)
                } else {
                    model_s
                };
                let likelihood = Workability::from_score(fused);

                // If not workable now, find when it next opens within 24 h.
                let next = dx.map(|d| pm.outlook_24h(d, band, now, wx));
                let (status, window_hint) = if fused >= 0.30 {
                    let h = if live_confirmed {
                        "open now — live spots".to_string()
                    } else {
                        "open now".to_string()
                    };
                    (WorkStatus::WorkNow, h)
                } else if let Some(o) = next.as_ref().filter(|o| o.score >= 0.30) {
                    (WorkStatus::OpeningPredicted, format!("best {}", o.window))
                } else if dx.is_none() {
                    (WorkStatus::NotOpen, "location unknown".to_string())
                } else {
                    (WorkStatus::NotOpen, "no opening in next 24 h".to_string())
                };

                let how_to_call = p
                    .ft8_mode
                    .map(|m| m.how_to_call().to_string())
                    .unwrap_or_else(|| "Standard FT8 — call at your offset".to_string());
                let mw_bonus = p
                    .most_wanted_rank
                    .map(|r| (200u32).saturating_sub(r.min(200)))
                    .unwrap_or(0);
                // Likelihood drives priority so workable-now beats closed paths.
                let like_bonus = (fused * 150.0) as u32;
                let priority = need.weight() * 3 + mw_bonus + like_bonus;

                workable.push(WorkableCard {
                    call: p.call.clone(),
                    entity: p.entity.clone(),
                    need,
                    band: band.label().to_string(),
                    bearing_deg: bearing,
                    octant: compass_octant(bearing as f64).to_string(),
                    distance_km: dist,
                    status,
                    likelihood: likelihood.label().to_string(),
                    likelihood_score: fused,
                    live_confirmed,
                    how_to_call,
                    ft8_mode: p.ft8_mode,
                    window_hint,
                    priority,
                    modes: p.modes.clone(),
                });
            }
        }

        workable.sort_by(|a, b| b.priority.cmp(&a.priority));
        upcoming.sort_by_key(|c| c.start_unix);
        DxpedDashboard {
            workable_now: workable,
            active,
            upcoming,
            on_air,
        }
    }

    /// Observed evidence for `band` from the advisory: (band score, whether the
    /// band's strongest region matches the DX's region).
    fn observed(&self, advisory: &PropAdvisory, band: Band, dx_region: &str) -> (f32, bool) {
        advisory
            .bands
            .iter()
            .find(|b| b.band == band.label())
            .map(|b| {
                let region_match = b
                    .best_region
                    .as_ref()
                    .map(|r| r.region == dx_region)
                    .unwrap_or(false);
                (b.score, region_match)
            })
            .unwrap_or((0.0, false))
    }

    /// Best-band daily outlooks for a calendar entry (top HF bands by score),
    /// and a one-line headline. Empty (with a VHF note) if only 6 m/VHF.
    fn calendar_outlook(
        &self,
        pm: &PathModel,
        dx: Option<(f64, f64)>,
        bands: &[Band],
        start_unix: i64,
        wx: &SpaceWx,
    ) -> (Vec<BandOutlook>, String) {
        let Some(d) = dx else {
            return (Vec::new(), String::new());
        };
        let mut outlook: Vec<BandOutlook> = bands
            .iter()
            .filter(|b| !b.is_vhf())
            .map(|&b| pm.outlook_24h(d, b, start_unix, wx))
            .filter(|o| o.score >= 0.10)
            .collect();
        outlook.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        // A CHASE headline must not name a band the award will never credit. 60 m earns
        // NO ARRL DXCC credit of any kind (see [`crate::awards::earns_dxcc_credit`] — one
        // rule, one home), and it is a poor DXpedition band besides: secondary,
        // channelised, and single-channel receivers rule out the split that runs a pileup.
        // DEMOTE it rather than drop it — some operations really do announce 60 m
        // (3C2MD ran 5.357), and `bands` here is the announced list, so dropping would
        // delete a band the DXpedition itself promised. It keeps its true score and its
        // real window in `outlook`, which is what the 24 h × band heat-map draws; it just
        // never becomes the one-line "best shot". Demoted by exactly ONE place, not to the
        // back: the `truncate(4)` below would otherwise delete it from the card outright.
        //
        // The ordering itself lives in [`crate::predict::rank_for_chase`] — the SAME call the
        // WORK NOW board's window sweep makes — so the two chase surfaces cannot drift into
        // two different answers to one award question.
        crate::predict::rank_for_chase(&mut outlook);
        outlook.truncate(4);

        let best = match outlook.first() {
            Some(o) => format!("{} {} {}", o.band, o.workability, o.window),
            None if bands.iter().any(|b| b.is_vhf()) => {
                "6m/VHF — Es-driven (see Openings)".to_string()
            }
            None => String::new(),
        };
        (outlook, best)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::advisor::PropAdvisor;
    use crate::model::{PathSpot, SpaceWx};

    const NOW: i64 = 1_700_000_000;

    /// An operation on the air keeps what its announcement said. A work-now card exists only for
    /// a band still needed, so before `on_air` an operation the operator had worked on every band
    /// reached the screen as a bare callsign: no entity, no end date, nothing to draw a row from.
    #[test]
    fn an_operation_on_the_air_keeps_its_dates_and_says_what_it_is_for_the_operator() {
        let plan = |call: &str, entity: &str, start: i64, end: i64| DxpeditionPlan {
            call: call.to_string(),
            entity: entity.to_string(),
            grid: Some("KG43".to_string()),
            start_unix: start,
            end_unix: end,
            bands: vec![Band::B20, Band::B15],
            modes: vec!["FT8".into()],
            ft8_mode: None,
            most_wanted_rank: Some(40),
            website: Some("https://example.org/c91".to_string()),
        };
        let plans = [
            plan("C91RU", "Mozambique", NOW - 3600, NOW + 86_400),
            plan("ZS6AA", "South Africa", NOW - 3600, NOW + 7200),
            plan("3B8XX", "Mauritius", NOW + 86_400, NOW + 2 * 86_400),
        ];
        // Mozambique was never worked; South Africa is worked on everything; Mauritius is
        // worked, but not on these bands.
        let mut needs = NeedsSet::default();
        needs.atno.insert("Mozambique".to_string());
        needs
            .needed_band
            .insert(("Mauritius".to_string(), Band::B20));
        let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &SpaceWx::default());
        let dash = DxpeditionTracker::new("EN52").dashboard(
            NOW,
            &plans,
            &needs,
            &advisory,
            &SpaceWx::default(),
        );

        let calls: Vec<&str> = dash.on_air.iter().map(|e| e.call.as_str()).collect();
        assert_eq!(calls, ["C91RU", "ZS6AA"], "the calls of `active`, in order");
        assert_eq!(dash.active, calls);
        let moz = &dash.on_air[0];
        assert_eq!(moz.need, Some(NeedKind::Atno));
        assert_eq!((moz.start_unix, moz.end_unix), (NOW - 3600, NOW + 86_400));
        assert_eq!(moz.entity, "Mozambique");
        assert_eq!(moz.bands, ["20m", "15m"]);
        assert_eq!(moz.most_wanted_rank, Some(40));
        assert_eq!(moz.website.as_deref(), Some("https://example.org/c91"));
        // Worked on every announced band: no card at all, and still a whole row.
        let zs = &dash.on_air[1];
        assert_eq!(zs.need, Some(NeedKind::Satisfied));
        assert!(!dash.workable_now.iter().any(|c| c.call == "ZS6AA"));
        assert_eq!(zs.end_unix, NOW + 7200);
        // An operation that has not started is judged the same way, and is not on the air.
        let up = dash.upcoming.iter().find(|e| e.call == "3B8XX").unwrap();
        assert_eq!(up.need, Some(NeedKind::NewBand));
        assert!(!dash.on_air.iter().any(|e| e.call == "3B8XX"));
    }

    #[test]
    fn needed_active_open_yields_worknow_card() {
        // A new DXCC, active now, on 20m — and 20m is open (many EU spots).
        let plan = DxpeditionPlan {
            call: "C91RU".to_string(),
            entity: "Mozambique".to_string(),
            grid: Some("KG43".to_string()),
            start_unix: NOW - 3600,
            end_unix: NOW + 3600,
            bands: vec![Band::B20],
            modes: vec![],
            ft8_mode: Some(Ft8DxpMode::FoxHound),
            most_wanted_rank: Some(40),
            website: None,
        };
        let mut needs = NeedsSet::default();
        needs.atno.insert("Mozambique".to_string());

        // Build an advisory where 20m is Active *toward Africa* (the DX region):
        // live spots confirming the band on the path upgrade the model.
        let mut spots = Vec::new();
        for i in 0..12 {
            spots.push(PathSpot {
                time: NOW - 60,
                tx_call: "KD9TAW".to_string(),
                tx_grid: Some("EN52".to_string()),
                rx_call: format!("ZS{i}AA"),
                rx_grid: Some("KG44".to_string()), // southern Africa
                band: Band::B20,
                mode: Some("FT8".to_string()),
                snr: Some(-10.0),
                freq_mhz: None,
            });
        }
        let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &spots, &SpaceWx::default());

        let wx = SpaceWx::default();
        let dash = DxpeditionTracker::new("EN52").dashboard(NOW, &[plan], &needs, &advisory, &wx);
        assert_eq!(dash.active, vec!["C91RU".to_string()]);
        let card = &dash.workable_now[0];
        assert_eq!(card.call, "C91RU");
        assert_eq!(card.need, NeedKind::Atno);
        // Live spots toward Africa confirm 20m is workable to the DX now.
        assert_eq!(card.status, WorkStatus::WorkNow);
        assert!(
            card.live_confirmed,
            "Africa-region 20m spots should confirm"
        );
        assert!(card.how_to_call.contains("Hound"));
        assert_eq!(
            card.ft8_mode,
            Some(Ft8DxpMode::FoxHound),
            "the announced protocol travels to the card as DATA, not only inside the sentence"
        );
        assert!(card.distance_km > 10000.0); // WI → Mozambique
    }

    /// A SUPERFOX OPERATION MUST BE IDENTIFIABLE FROM THE CARD.
    ///
    /// The interface has to say, before the operator calls, that Nexus does not decode SuperFox
    /// in this version and that one wants WSJT-X. It cannot do that by matching on the wording
    /// of `how_to_call` — a translator, or a rewrite of that sentence, would silently turn the
    /// warning off. The enum is the thing to branch on, so it has to reach the card.
    #[test]
    fn a_superfox_operation_carries_its_protocol_to_the_card() {
        // One fixture, run three ways, so the field is shown to FOLLOW the plan rather than to
        // be set: SuperFox, plain Fox/Hound, and an operation that announced no FT8 protocol.
        let card_for = |mode: Option<Ft8DxpMode>| {
            let plan = DxpeditionPlan {
                call: "C91RU".to_string(),
                entity: "Mozambique".to_string(),
                grid: Some("KG43".to_string()),
                start_unix: NOW - 3600,
                end_unix: NOW + 3600,
                bands: vec![Band::B20],
                modes: vec!["FT8".into()],
                ft8_mode: mode,
                most_wanted_rank: Some(40),
                website: None,
            };
            let mut needs = NeedsSet::default();
            needs.atno.insert("Mozambique".to_string());
            let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &SpaceWx::default());
            DxpeditionTracker::new("EN52")
                .dashboard(NOW, &[plan], &needs, &advisory, &SpaceWx::default())
                .workable_now
                .into_iter()
                .find(|c| c.call == "C91RU")
                .expect("an ATNO active now is a card whatever the propagation says")
        };
        assert_eq!(
            card_for(Some(Ft8DxpMode::SuperFox)).ft8_mode,
            Some(Ft8DxpMode::SuperFox)
        );
        // CONTROLS: the field is not simply always SuperFox, and not simply always set.
        assert_eq!(
            card_for(Some(Ft8DxpMode::FoxHound)).ft8_mode,
            Some(Ft8DxpMode::FoxHound)
        );
        assert_eq!(card_for(None).ft8_mode, None);
    }

    #[test]
    fn wae_call_plan_produces_no_card_even_with_empty_log() {
        // A plan whose CALL resolves to a WAE/CQ-only entity (African Italy, IG9)
        // must be skipped: it's not a DXCC "new one" and LogNeeds never tracks it,
        // so without the gate it would stick as a permanently-unclearable ATNO.
        assert!(
            !dxcc::resolve("IG9A").unwrap().is_dxcc,
            "African Italy is WAE"
        );
        let plan = DxpeditionPlan {
            call: "IG9A".to_string(),
            entity: "Italy".to_string(), // NG3K free-text might even say "Italy"
            grid: Some("JM56".to_string()),
            start_unix: NOW - 3600,
            end_unix: NOW + 3600,
            bands: vec![Band::B20],
            modes: vec![],
            ft8_mode: None,
            most_wanted_rank: None,
            website: None,
        };
        let needs = LogNeeds::new(); // empty log → every DXCC entity is ATNO
        let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &SpaceWx::default());
        let dash = DxpeditionTracker::new("EN52").dashboard(
            NOW,
            &[plan],
            &needs,
            &advisory,
            &SpaceWx::default(),
        );
        assert!(dash.active.is_empty(), "WAE op is not listed as active");
        assert!(
            dash.workable_now.is_empty(),
            "WAE op never becomes a workable/ATNO card"
        );
    }

    #[test]
    fn logneeds_routes_satellite_grids_to_the_sat_sets() {
        let mut n = LogNeeds::new();
        // A satellite QSO (PROP_MODE=SAT): the grid is a Satellite-VUCC slot,
        // NOT a per-band one — ARRL counts satellite contacts toward Satellite
        // VUCC only, so a sat QSO must not suppress a genuine terrestrial
        // per-band NewGrid need. Band-independent: the 70cm one counts the same.
        n.add_qso(
            "K1ABC",
            "2m",
            "FM",
            Some("FN31"),
            None,
            true,
            true,
            RecordFields::default(),
        );
        n.add_qso(
            "W2DEF",
            "70cm",
            "SSB",
            Some("FN20"),
            None,
            false,
            true,
            RecordFields::default(),
        );
        assert!(n.worked_grids_sat().contains("FN31"));
        assert!(n.worked_grids_sat().contains("FN20"));
        assert!(n.confirmed_grids_sat().contains("FN31"));
        assert!(!n.confirmed_grids_sat().contains("FN20"));
        assert!(
            !n.worked_grids().contains(&("FN31".to_string(), Band::B2)),
            "sat grid must not fill the terrestrial 2m VUCC slot"
        );
        // The entity is still WORKED (ATNO is any-means): satellite Japan is
        // not a new one anymore.
        n.add_qso(
            "JA1ABC",
            "2m",
            "FM",
            Some("PM95"),
            None,
            false,
            true,
            RecordFields::default(),
        );
        assert!(n.worked_entity_names().contains("Japan"));
        // A terrestrial QSO keeps today's behavior untouched.
        n.add_qso(
            "W3GHI",
            "2m",
            "FT8",
            Some("FN42"),
            None,
            false,
            false,
            RecordFields::default(),
        );
        assert!(n.worked_grids().contains(&("FN42".to_string(), Band::B2)));
        assert!(!n.worked_grids_sat().contains("FN42"));
    }

    #[test]
    fn logneeds_derives_all_four_tiers() {
        let mut n = LogNeeds::new();
        // Empty log → everything ATNO (newcomer-candidate behavior).
        assert_eq!(n.need("Japan", Band::B20, "FT8"), NeedKind::Atno);
        // Work Japan on 40m CW, unconfirmed.
        n.add("JA1ABC", "40m", "CW", None, None, false);
        // Entity worked, but not on 20m → NewBand.
        assert_eq!(n.need("Japan", Band::B20, "FT8"), NeedKind::NewBand);
        // 40m worked but only CW → FT8 is a NewMode.
        assert_eq!(n.need("Japan", Band::B40, "FT8"), NeedKind::NewMode);
        // 40m CW worked but unconfirmed → Confirm.
        assert_eq!(n.need("Japan", Band::B40, "CW"), NeedKind::Confirm);
        // Confirm it → Satisfied.
        n.add("JA1ABC", "40m", "CW", None, None, true);
        assert_eq!(n.need("Japan", Band::B40, "CW"), NeedKind::Satisfied);
    }

    #[test]
    fn dxped_matches_on_canonical_entity_not_ng3k_name() {
        // Plan carries an NG3K-style name ("USA") that differs from cty.dat's
        // "United States". The log worked that entity (via a different US call)
        // fully on 20m → the card must be Satisfied (suppressed), proving the
        // tracker matched on the resolver entity, not the free-text name.
        let plan = DxpeditionPlan {
            call: "K1ABC".into(),
            entity: "USA".into(),
            grid: Some("FN42".into()),
            start_unix: NOW - 100,
            end_unix: NOW + 100,
            bands: vec![Band::B20],
            modes: vec![],
            ft8_mode: None,
            most_wanted_rank: None,
            website: None,
        };
        let mut needs = LogNeeds::new();
        needs.add("W9ZZZ", "20m", "FT8", None, None, true); // United States, 20m, Digital, confirmed
        let wx = SpaceWx::default();
        let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        let dash = DxpeditionTracker::new("EN52").dashboard(NOW, &[plan], &needs, &advisory, &wx);
        assert_eq!(dash.active, vec!["K1ABC".to_string()]); // processed as active
        assert!(dash.workable_now.is_empty()); // satisfied via canonical match
    }

    #[test]
    fn satisfied_entity_produces_no_card() {
        let plan = DxpeditionPlan {
            call: "TX5X".to_string(),
            entity: "Austral Is".to_string(),
            grid: Some("BG36".to_string()),
            start_unix: NOW - 100,
            end_unix: NOW + 100,
            bands: vec![Band::B20],
            modes: vec![],
            ft8_mode: None,
            most_wanted_rank: None,
            website: None,
        };
        let needs = NeedsSet::default(); // nothing needed
        let wx = SpaceWx::default();
        let advisory = PropAdvisor::new("KD9TAW", "EN52").advise(NOW, &[], &wx);
        let dash = DxpeditionTracker::new("EN52").dashboard(NOW, &[plan], &needs, &advisory, &wx);
        assert!(dash.workable_now.is_empty());
    }

    #[test]
    fn worked_states_is_gated_on_a_us_entity_not_a_colliding_subdivision() {
        // A Western-Australia contact carries ADIF STATE "WA" (Western Australia)
        // — which collides with Washington's postal code. It must NOT enter the
        // worked-states set (that would wrongly SUPPRESS a needed Washington),
        // while a real US contact's state does. Grids are call-independent and
        // still tracked either way.
        let mut n = LogNeeds::new();
        n.add("VK6XYZ", "20m", "FT8", Some("OF78"), Some("WA"), true); // Western Australia
        assert!(
            !n.worked_states().contains(&("WA".to_string(), Band::B20)),
            "a non-US subdivision code must not poison worked_states"
        );
        n.add("W7ABC", "20m", "FT8", Some("CN87"), Some("WA"), true); // real Washington
        assert!(
            n.worked_states().contains(&("WA".to_string(), Band::B20)),
            "a genuine US-state QSO does count for WAS"
        );
        assert!(
            !n.worked_states().contains(&("WA".to_string(), Band::B2)),
            "…on 20 m only — WAS credit is per band"
        );
    }
}
