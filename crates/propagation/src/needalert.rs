//! Need-aware spot scoring — rank the stations on the air by how valuable each is
//! to the operator's awards, so the "new ones" jump out of the live roster.
//!
//! Pure: cty.dat resolution + the operator's needs ([`crate::dxped::LogNeeds`] /
//! any [`OperatorNeeds`]) + a worked-CQ-zone set. No network. v1 scores the native
//! roster; a telnet-cluster / RBN / PSK-Reporter feed slots in later behind the
//! same [`score`] / [`rank`].

use crate::dxcc;
use crate::dxped::{NeedKind, OperatorNeeds};
use crate::geo::{haversine_km, km_token, maidenhead_to_latlon};
use crate::model::{exact_mode, feed_mode, Band, ModeClass, PathSpot, Side};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

/// Why a heard station is worth working — it may carry several at once (e.g. a new
/// entity that is also a new CQ zone). Serializes as the variant name
/// ("NewEntity", "NewZone", …).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum NeedTag {
    /// A DXCC entity never worked (All-Time New One) — the top prize.
    NewEntity,
    /// A CQ zone not worked ON THIS BAND (5BWAZ / per-band zone chasing) — independent of
    /// the entity need. Suppressed once the operator holds complete any-band WAZ (all 40
    /// zones worked on some band), so a WAZ holder isn't flooded with per-band zone slots.
    NewZone,
    /// The entity worked, but not on this band (Challenge slot).
    NewBand,
    /// The entity worked, but not in this mode class.
    NewMode,
    /// A 4-character Maidenhead grid never worked — independent of the entity (like a
    /// zone). Only set when the heard station's grid is known (own decodes / PSK Reporter).
    NewGrid,
    /// A US state never worked (Worked All States) — independent of the entity (like a
    /// grid). Only set when the heard station's US state is known (a callsign lookup).
    NewState,
    /// An IOTA island group never worked, on any band — the IOTA award counts each group once.
    /// Only set when the heard station's group is known: a spot comment that names it
    /// ([`crate::iota::in_comment`]) or a callbook answer for exactly that call. Independent of
    /// the entity, so a station on a new island in a long-worked country still lights it.
    NewIota,
    /// A POTA/SOTA reference the operator has not worked in the activation running right
    /// now — a park or summit still worth a contact. Unlike [`NeedTag::Pota`]/[`NeedTag::Sota`],
    /// which only LABEL what a station is doing, this is a genuine need: there is something
    /// to gain by working it. See [`HuntedActivations`] for what "right now" means.
    NewPark,
    /// Worked but unconfirmed — a confirmation opportunity (lowest).
    Confirm,
    /// The call is a live POTA activator right now (appended, like Dxped).
    Pota,
    /// The call is a live SOTA activator right now (appended, like Dxped).
    Sota,
    /// The call is a live WWFF activator right now (appended, like Dxped).
    Wwff,
    /// The call belongs to an ACTIVE announced DXpedition — a limited-time window
    /// (appended alongside the award tags; never the primary row color).
    Dxped,
    /// The station is on the operator's watch list (Settings ▸ Spots and alerts) — an explicit ask
    /// to be told when it is heard, so it earns the TOP tier and leads the row even when it
    /// advances no award (operator 2026-09-24: "watched counts as needed"; see [`mark_watched`]
    /// and [`watched_alert`]). The name is the old "wanted" list's, which fed it until that list
    /// was retired into the watch list the same day; a station older than that still tags it so.
    Wanted,
}

impl NeedTag {
    pub fn label(self) -> &'static str {
        match self {
            NeedTag::NewEntity => "New one",
            NeedTag::NewZone => "New zone",
            NeedTag::NewBand => "New band",
            NeedTag::NewMode => "New mode",
            NeedTag::NewGrid => "New grid",
            NeedTag::NewState => "New state",
            NeedTag::NewIota => "New IOTA",
            NeedTag::NewPark => "New park",
            NeedTag::Confirm => "Confirm",
            NeedTag::Dxped => "DXpedition",
            NeedTag::Pota => "POTA",
            NeedTag::Sota => "SOTA",
            NeedTag::Wwff => "WWFF",
            NeedTag::Wanted => "Wanted",
        }
    }
    /// Ranking weight (higher = more valuable to work right now). Public because the command
    /// layer applies the same floors when it appends a tag post-scoring, and because the UI
    /// mirrors these numbers verbatim (`ui/src/features/needs.ts`).
    pub fn tier(self) -> u32 {
        match self {
            // The operator asked for this call by name — it outranks even an ATNO.
            NeedTag::Wanted => 120,
            NeedTag::NewEntity => 100,
            // A new island group: below a new one (the entity is the bigger catch and the rarer
            // event), above a new zone, because a group is one slot for all time while a zone
            // comes round again on every band. An ultra-rare needed grid (55+30) still edges it.
            NeedTag::NewIota => 80,
            NeedTag::NewZone => 70,
            // A new US state (Worked All States) — a real domestic chase — outranks a
            // bare new grid: the operator ranks WAS above VUCC/grid chasing. A grid that
            // is *also* rare DX still floats up via the rarity_boost applied below, so a
            // genuinely rare grid can still edge a NewZone; a plain grid sits under state.
            NeedTag::NewState => 60,
            NeedTag::NewGrid => 55,
            NeedTag::NewBand => 50,
            NeedTag::NewMode => 30,
            // A park/summit still to be worked in the activation running now. Deliberately
            // the SAME number as the live-activation floor below (they are one idea, so they
            // are one number): above Confirm, below every DX award, so a park never outranks
            // a new one but always outranks a mere confirmation.
            NeedTag::NewPark => OTA_ACTIVATION_PRIORITY,
            NeedTag::Confirm => 10,
            // Never a primary tier — appended by the command layer onto an existing
            // award need; its priority effect is the explicit bump applied there.
            NeedTag::Dxped => 0,
            // Appended program chips (live activator) — same rule as Dxped.
            NeedTag::Pota | NeedTag::Sota | NeedTag::Wwff => 0,
        }
    }
}

/// Strip the Confirm tier from a ranked alert list — the "show LoTW confirmation
/// opportunities" setting's OFF path (`settings.alert_confirm_tier`, default on).
///
/// Tag-level, not row-level, on purpose: a station that is BOTH a new band and a
/// confirmation opportunity keeps its row (the new band is still news) and only loses
/// the Confirm chip; a station that was ONLY a confirmation opportunity loses its row
/// entirely. Runs on the ranked list BEFORE the command layer appends the
/// Dxped/POTA/SOTA chips, which ride award rows and must not keep a row alive that
/// the operator asked not to see. The rows the command layer builds after that
/// ([`activation_alert`], [`watched_alert`]) put their own awards through it.
pub fn strip_confirm_tier(alerts: &mut Vec<NeedAlert>) {
    for a in alerts.iter_mut() {
        a.tags.retain(|t| *t != NeedTag::Confirm);
    }
    alerts.retain(|a| !a.tags.is_empty());
}

/// A heard station to score — a callsign plus the band/mode it's heard on, and the
/// exact spot frequency when known (cluster/RBN spots carry one; band-level reception
/// geometry does not).
#[derive(Debug, Clone)]
pub struct Heard {
    pub call: String,
    pub band: String,
    pub mode: String,
    /// Exact spot frequency in MHz, when the source carried one (cluster/RBN). `None`
    /// for band-level reception-report needs (near-me / getting-out).
    pub freq_mhz: Option<f64>,
    /// Unix seconds of the most recent admitting evidence (drives "N min ago").
    pub admitted_at: Option<i64>,
    /// Which rule admitted the station ([`rule`]): the evidence's kind, where `evidence` is its
    /// words. Set where the record is made.
    pub rule: &'static str,
    /// Human evidence line: WHO heard/spotted this and from where — the board
    /// shows its work so the operator never has to wonder if a row is real.
    pub evidence: Option<String>,
    /// The heard station's Maidenhead grid, when the source carried one (own decodes,
    /// PSK Reporter). `None` for cluster/RBN spots (no grid). Drives the NewGrid need.
    pub grid: Option<String>,
    /// The heard station's US state (ADIF STATE code) and where it came from, when something
    /// placed it. Drives the NewState (WAS) need.
    pub us_state: Option<(String, StateSource)>,
    /// The IOTA island group the station is on, when something named it: the spot's comment
    /// ([`crate::iota::in_comment`]) or a callbook answer for exactly this call. Drives the
    /// NewIota need; any spelling, [`crate::iota::canonical`] reads it.
    pub iota: Option<String>,
}

/// Which rule put a station on the Needed board (and so on Pounce): a short fixed name, at most
/// [`rule::MAX_LEN`] printable characters, carried on [`Heard::rule`] and [`NeedAlert::rule`].
/// [`NeedAlert::evidence`] says the same in words for the operator; this is for a program.
pub mod rule {
    /// The longest a rule's name may be.
    pub const MAX_LEN: usize = 24;
    /// Decoded by the operator's own radio on the band.
    pub const DECODED_HERE: &str = "decodedHere";
    /// Spotted on the DX cluster or the Reverse Beacon Network.
    pub const CLUSTER: &str = "cluster";
    /// A RADEV2 station on the FreeDV project's list. The board names the row's mode by it: the
    /// awards know the mode only as FreeDV, a Phone one.
    pub const FREEDV_LIST: &str = "freedvList";
    /// Heard by receivers near the operator ([`super::heard_near_me`]).
    pub const NEAR_RX: &str = "nearRx";
    /// The operator's own signal reaches the station's area ([`super::workable_by_getting_out`]).
    pub const GETS_OUT: &str = "getsOut";
    /// A park or summit activation ([`super::activation_alert`]).
    pub const ACTIVATION: &str = "activation";
    /// On the operator's watch list ([`super::watched_alert`]).
    pub const WATCHED: &str = "watched";
    /// Every name above.
    pub const ALL: [&str; 7] = [
        DECODED_HERE,
        CLUSTER,
        FREEDV_LIST,
        NEAR_RX,
        GETS_OUT,
        ACTIVATION,
        WATCHED,
    ];
}

/// Where a station's US state came from, so the Needed board's STATE chip can say which.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StateSource {
    /// The park or summit the station is activating ([`crate::pota::OtaSpot::states`]): where
    /// it is, and the state a contact hunted there logs.
    Park,
    /// The station's licence: the FCC callsign index, which holds the licensee's address, or the
    /// callsign itself for Alaska and Hawaii, which are one state each, and for a US call that
    /// names its state (`W1AW/5AR`).
    License,
    /// The station's grid square, a best guess: a square can straddle a state line.
    Grid,
}

/// The park or summit a need row is an ACTIVATION of. Carried so the contact a Work from the board
/// leads to is logged with the reference — the Phone or CW log line the Work opens fills it with
/// the call, and a row that opens none sets the hunt the way HUNT and a map double-click do — which
/// is the only contact POTA credits as a hunt (and the only one [`HuntedActivations`] can see).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParkRef {
    /// "POTA" | "SOTA" | "WWFF" — the programme, as the hunt target is set with it.
    pub program: String,
    /// The reference itself: "US-0001", "W7A/MN-001".
    pub reference: String,
}

/// A scored need opportunity for a heard station.
// No `Eq`: `freq_mhz` is an f64. `PartialEq` is enough for tests/assertions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NeedAlert {
    pub call: String,
    pub entity: String,
    pub band: String,
    pub zone: u8,
    /// All the reasons it's worth working, highest tier first.
    pub tags: Vec<NeedTag>,
    /// Ranking priority = the top tag's tier.
    pub priority: u32,
    /// One-line "why" for the UI (from the top tag).
    pub headline: String,
    /// Operating-mode class — "CW" / "Phone" / "Digital". Routes a click-to-work to the
    /// matching cockpit and drives the band's mode badge.
    pub mode: String,
    /// The mode the station was heard in, through [`crate::model::mode_key`] ("FT8", "SSB"), or
    /// `None` when its source named only a class (a cluster spot placed by its frequency). A
    /// [`NeedTag::NewMode`] row is a need for THIS mode: a window shows its chip only where it
    /// shows this mode, so an FT4 need never paints the FT8 roster.
    #[serde(default)]
    pub exact_mode: Option<String>,
    /// The [`NeedTag::NewMode`] on this row is a need for any mode of `mode`'s class, not for
    /// `exact_mode` alone: the operator counts a new mode by class
    /// ([`crate::dxped::LogNeeds::count_new_mode_by_class`]). Off the wire otherwise.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub new_mode_by_class: bool,
    /// Exact spot frequency in MHz, when known (cluster/RBN) — lets click-to-work QSY to
    /// the spot, not just the band's default. `None` for band-level reception needs.
    pub freq_mhz: Option<f64>,
    /// Unix seconds of the most recent admitting evidence.
    pub admitted_at: Option<i64>,
    /// Which rule put the station on the board ([`rule`]), as a short fixed name. Empty only on a
    /// row no board shows (a bare [`score`]).
    #[serde(default)]
    pub rule: String,
    /// "heard by K9LC (EN52, {km:26.4}) + N9CO ({km:61.8})" / "spotted by K9IMM via RBN". A
    /// distance in it is a [`km_token`], which the UI writes in the operator's units.
    pub evidence: Option<String>,
    /// Geography-based rarity of the heard station's grid, when the source
    /// carried one — drives the board's gem + a NewGrid priority boost.
    #[serde(default)]
    pub grid_rarity: Option<crate::gridrarity::GridRarity>,
    /// The station's grid as the evidence carried it (own decodes, an activator's spot), `None`
    /// otherwise. The station matches a GRID watch-list entry against it, as the WATCH tile does
    /// the same station's roster row. Internal: the row's watch-list verdict travels as
    /// [`NeedTag::Wanted`], so the grid itself is never sent.
    #[serde(skip)]
    pub grid: Option<String>,
    /// The activation this row IS, when it is one — see [`ParkRef`]. `None` for every other
    /// need, so a row that names no activation can never tag one onto a contact.
    #[serde(default)]
    pub park: Option<ParkRef>,
    /// Where the station's US state came from, when something placed it in one — the STATE
    /// chip's tooltip says which.
    #[serde(default)]
    pub state_from: Option<StateSource>,
    /// The US state itself (ADIF STATE code), when something placed the station in one — the
    /// same value [`Self::state_from`] says the source of. The Needed board's state chips filter
    /// on it, as the Spots board's do on a spot's. `None` otherwise, and then not sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    /// The operator may TRANSMIT here under their licence class — the Needed board's "My
    /// privileges" chip, the Spots board's `licensed` flag for a need. Set by the command layer,
    /// which holds the licence class, from the same tables as the TX lockout; true until it does
    /// (and always for the Open class). A FLAG, NOT A FILTER: the row is sent either way. Sent
    /// only when false, so a row nothing restricts is on the wire exactly as before.
    #[serde(default = "licensed_unless_told", skip_serializing_if = "is_licensed")]
    pub licensed: bool,
    /// The WPX prefix this station would be new on this band in this mode class, when the
    /// operator has turned on "Show WPX prefix needs" ([`crate::awards_more::mark_award_needs`]).
    /// `None` otherwise, and then not sent, so a board with the setting off is unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wpx_need: Option<String>,
    /// The WAE country this station would be new in on this band in this mode class, when the
    /// operator has turned on "Show WAE country needs"; `None` otherwise, and then not sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wae_need: Option<String>,
    /// The US county (`ST,County`, the ADIF `CNTY` form) this station is in and the log has not
    /// worked, when the operator has turned on "Show US county needs"
    /// ([`crate::us_counties::mark_county_needs`]). `None` otherwise, and then not sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub county_need: Option<String>,
    /// The IOTA island group the station is on, as the evidence named it ([`Heard::iota`]), so a
    /// row can name the group; `None` otherwise, and then not sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub iota: Option<String>,
}

/// A row from a station that never judged [`NeedAlert::licensed`] is kept, never hidden.
fn licensed_unless_told() -> bool {
    true
}

/// `licensed` goes on the wire only when it restricts something.
fn is_licensed(licensed: &bool) -> bool {
    *licensed
}

/// For a station YOUR radio is decoding, the grid it sent on the air is the grid every other
/// record of it on that band scores with: each record in `heard` on the band and call of a
/// record in `own` takes the grid those records carry (the first that carries one, since every
/// own record is the station's own word: one decoder heard a grid where another heard none), or
/// `None` when none of them does.
///
/// Why: a contact is credited with the grid the station sent on the air. A callbook's grid on a
/// gridless contact counts for the map and the distance only, and so would a third party's. A PSK
/// Reporter record carries the DX's locator as the reporter had it, and [`rank`] keeps only the
/// best record per call and band — so a DXpedition that never sends a grid, decoded here with
/// none, wore "New grid" off a PSK Reporter locator, and the contact then logged without one.
/// Stations your radio is not decoding keep their records' grids (a lead to go and find).
pub fn grids_from_own_decodes(heard: &mut [Heard], own: &[Heard]) {
    for h in heard.iter_mut() {
        let mut mine = own
            .iter()
            .filter(|o| o.band == h.band && o.call.eq_ignore_ascii_case(&h.call))
            .peekable();
        if mine.peek().is_some() {
            h.grid = mine.find_map(|o| o.grid.clone());
        }
    }
}

/// Build a [`Heard`] from a spot frequency (MHz) — maps the frequency to a band
/// label so cluster/RBN spots (which carry a frequency, not a band) can be
/// scored. `None` if the frequency isn't on a known band.
pub fn heard_from_freq(call: &str, freq_mhz: f64, mode: &str) -> Option<Heard> {
    let band = Band::from_mhz(freq_mhz)?;
    Some(Heard {
        call: call.to_string(),
        band: band.label().to_string(),
        mode: mode.to_string(),
        freq_mhz: Some(freq_mhz),
        admitted_at: None, // the caller (cluster path) stamps these
        rule: rule::CLUSTER,
        evidence: None,
        grid: None,     // cluster/RBN spots carry no grid
        us_state: None, // …nor a US state (needs a callsign lookup)
        iota: None,     // the caller reads the spot's comment for one
    })
}

/// First 4 chars of a Maidenhead grid, uppercased — the "new grid" award granularity
/// (field + square). Returns `None` if it isn't at least a 4-char locator. Shared with
/// [`crate::dxped::LogNeeds`] so the worked-grid index and the heard-grid check agree.
pub(crate) fn grid4(grid: &str) -> Option<String> {
    let g: String = grid.trim().to_ascii_uppercase().chars().take(4).collect();
    (g.len() == 4).then_some(g)
}

/// The per-band worked/confirmed award slots the need scorer consults for WAZ zones,
/// VUCC grids, and WAS states. Bundled so the scoring functions take one argument instead
/// of six, and so worked+confirmed for each award always travel together. Build one with
/// [`crate::dxped::LogNeeds::slots`].
pub struct AwardSlots<'a> {
    pub worked_zones: &'a HashSet<(u8, Band)>,
    pub confirmed_zones: &'a HashSet<(u8, Band)>,
    pub worked_grids: &'a HashSet<(String, Band)>,
    pub confirmed_grids: &'a HashSet<(String, Band)>,
    pub worked_states: &'a HashSet<(String, Band)>,
    pub confirmed_states: &'a HashSet<(String, Band)>,
    /// IOTA groups worked / confirmed, any band (the award counts a group once), canonical
    /// ([`crate::iota::canonical`]).
    pub worked_iota: &'a HashSet<String>,
    pub confirmed_iota: &'a HashSet<String>,
}

/// No IOTA group at all — what a caller with no log behind it hands the scorer.
static NO_IOTA: LazyLock<HashSet<String>> = LazyLock::new(HashSet::new);

impl AwardSlots<'_> {
    /// True once ALL 40 CQ zones have been worked on SOME band (classic any-band WAZ is
    /// complete). Used to stop surfacing per-band 5BWAZ "new zone" slots to an operator who
    /// already holds WAZ. Derived from the per-band `worked_zones` set (cheap: ≤ 40×bands).
    pub fn waz_complete(&self) -> bool {
        let distinct: HashSet<u8> = self.worked_zones.iter().map(|(z, _)| *z).collect();
        (1..=40u8).all(|z| distinct.contains(&z))
    }
}

/// Score one heard station from just the WORKED sets, treating every worked slot as also
/// confirmed (so no zone/grid/state Confirm rows). The pre-confirmation-tracking entry point,
/// kept for callers/tests that don't carry confirmation data.
#[allow(clippy::too_many_arguments)]
pub fn score(
    call: &str,
    band: &str,
    mode: &str,
    grid: Option<&str>,
    us_state: Option<&str>,
    needs: &dyn OperatorNeeds,
    worked_zones: &HashSet<(u8, Band)>,
    worked_grids: &HashSet<(String, Band)>,
    worked_states: &HashSet<(String, Band)>,
) -> Option<NeedAlert> {
    score_slots(
        call,
        band,
        mode,
        grid,
        us_state,
        needs,
        &AwardSlots {
            worked_zones,
            confirmed_zones: worked_zones,
            worked_grids,
            confirmed_grids: worked_grids,
            worked_states,
            confirmed_states: worked_states,
            worked_iota: &NO_IOTA,
            confirmed_iota: &NO_IOTA,
        },
    )
}

/// Score one heard station. Returns `None` for an unresolvable call or a fully
/// satisfied one (nothing worth alerting). A zone/grid/state worked-but-unconfirmed
/// (per `slots`) raises a Confirm row, mirroring the DXCC Confirm tier.
pub fn score_slots(
    call: &str,
    band: &str,
    mode: &str,
    grid: Option<&str>,
    us_state: Option<&str>,
    needs: &dyn OperatorNeeds,
    slots: &AwardSlots,
) -> Option<NeedAlert> {
    score_heard(call, band, mode, grid, us_state, None, needs, slots)
}

/// [`score_slots`] with the IOTA group the station is on, when something named it — what
/// [`rank`] scores every heard station by.
#[allow(clippy::too_many_arguments)]
pub fn score_heard(
    call: &str,
    band: &str,
    mode: &str,
    grid: Option<&str>,
    us_state: Option<&str>,
    iota: Option<&str>,
    needs: &dyn OperatorNeeds,
    slots: &AwardSlots,
) -> Option<NeedAlert> {
    // A heard station is a live call with no record, so its entity and zone can only come from
    // the call, through cty.dat. The log's side of every comparison below counts each contact by
    // its record first — its DXCC number and CQ zone, as the awards do
    // ([`crate::dxped::LogNeeds::add_qso`]) — and by its call through cty.dat where the record
    // carries neither, a WAE area as the entity it belongs to (heard, a WAE area earns no DXCC
    // tag below).
    // A station at sea or in the air is in no entity and no known zone, but the grid square it
    // is in can still be a new one.
    let info = dxcc::resolve(call).or_else(|| {
        dxcc::at_sea_or_in_air(call).then_some(dxcc::DxccInfo {
            entity: "At sea or in the air",
            lat: 0.0,
            lon: 0.0,
            cq_zone: 0,
            itu_zone: 0,
            cont: "",
            is_dxcc: false,
            dxcc: None,
        })
    })?;
    let mut tags: Vec<NeedTag> = Vec::new();
    // Set when a zone/grid/state axis is worked-but-unconfirmed; folded into a SINGLE Confirm
    // tag after the axes are scored (the DXCC path emits its own Confirm — don't double it).
    let mut wants_confirm = false;
    // The heard station's 4-char grid, when the source carried one — for the NewGrid need.
    let g4 = grid.and_then(grid4);
    // The heard station's canonical US state, when a callsign lookup resolved one — for
    // the NewState (WAS) need. Junk/territory codes canonicalize to None (never tag).
    let st = us_state.and_then(crate::awards::valid_state);

    // The band this station is heard on. EVERY award below is credited per band —
    // DXCC (Challenge slots), VUCC grids, WAS states, WAZ zones — so "worked" only
    // silences a need when it was worked on THIS band: a grid worked on 20 m is
    // genuinely new again on 2 m, where it is a far rarer achievement. A label
    // [`Band`] doesn't model (13 cm and up) resolves to `None`, and nothing can be
    // proven worked on a band we can't name, so those needs fail OPEN and still
    // alert — the same absence-means-needed rule [`crate::dxped::LogNeeds`] answers by.
    // 70 cm, 33 cm and 23 cm ARE modelled, so a grid, zone or state worked there clears
    // its need there (`a_grid_worked_on_a_uhf_band_is_not_new_there`).
    let heard_on = Band::from_band_token(band);
    // ⚠️ `heard_on == None` HAS TWO MEANINGS, and until 2026-08-13 they shared one arm.
    // * UNMODELLED — a real band this crate does not model ("13cm"). We cannot prove the
    //   station is worked there, and staying silent would swallow a genuine new grid, so
    //   those needs fail OPEN (the paragraph above, and the two tests it names).
    // * ABSENT — `""`, which is what `settings.band` carries whenever the dial is off the
    //   ham bands: WWV, shortwave, CB, marine, the gap between two band edges. Nothing was
    //   claimed, so there is nothing to fail open ABOUT. Failing open here does not risk a
    //   dismissible extra alert — it asserts a new zone, grid and state for EVERY station
    //   heard, however many times the operator has worked them, and it fires on the whole
    //   roster at once. Listening off the bands is first-class (operator, 2026-08-13), so
    //   the per-band axes go quiet instead of lying. The all-time axes are unaffected:
    //   "worked this entity EVER" needs no band.
    let band_named = !band.trim().is_empty();

    // DXCC need — ARRL DXCC entities only (WAE/CQ-only entities earn no DXCC tag), and only
    // on a band with a DXCC band slot: the ARRL keeps no DXCC award on 70/33/23 cm, so a
    // station heard there carries no DXCC tag, as before those bands were modelled.
    if info.is_dxcc {
        if let Some(b) = heard_on.filter(|b| crate::awards::fills_dxcc_band_slot(*b)) {
            match needs.need(info.entity, b, mode) {
                NeedKind::Atno => tags.push(NeedTag::NewEntity),
                NeedKind::NewBand => tags.push(NeedTag::NewBand),
                NeedKind::NewMode => tags.push(NeedTag::NewMode),
                NeedKind::Confirm => tags.push(NeedTag::Confirm),
                NeedKind::Satisfied => {}
            }
        }
    }
    // WAZ need — valid even on a WAE entity (the CQ zone still counts). Unworked on this
    // band → NewZone (5BWAZ per-band chasing); worked-but-unconfirmed → a confirmation
    // opportunity (5BWAZ needs a QSL). Once the operator holds complete any-band WAZ, the
    // per-band NewZone is suppressed — a WAZ holder isn't chasing zones by band, and it was
    // flooding the board with "New CQ zone N on <band>" for zones long since worked.
    if (1..=40).contains(&info.cq_zone) {
        match heard_on {
            Some(b) if slots.worked_zones.contains(&(info.cq_zone, b)) => {
                if !slots.confirmed_zones.contains(&(info.cq_zone, b)) {
                    wants_confirm = true;
                }
            }
            // WAZ complete → this zone is worked on some band, so it's not a new zone.
            _ if slots.waz_complete() => {}
            // No band was claimed at all (off the ham bands) → say nothing; see `band_named`.
            _ if !band_named => {}
            // Worked-but-not-on-this-band, or an unparseable band → fail open (a new zone).
            _ => tags.push(NeedTag::NewZone),
        }
    }
    // Grid need — a 4-char Maidenhead square never worked ON THIS BAND, independent
    // of the entity (like a zone). Only when the source carried a grid (own decodes
    // / PSK Reporter).
    //
    // UNPARSEABLE BAND -> TREAT AS NEEDED. `heard_on` is None when `Band::from_band_token`
    // does not recognise the string, and `is_some_and` then yields false, so the tag fires.
    // That asymmetry is deliberate: an unknown band can produce a spurious alert the operator
    // dismisses, or silently swallow a genuine new grid. The first is noise; the second loses
    // the thing the Needed board exists for. Pinned by
    // `an_unparseable_band_is_treated_as_needed_not_worked` (a garbage string) and
    // `an_unmodelled_band_still_alerts_rather_than_going_silent` (a grid worked on another
    // band is still new on 70 cm, which an IC-9700 operator reaches through the band plan's
    // FT8 channels). Two inputs, same rule: fail open.
    if let Some(g) = &g4 {
        match heard_on {
            Some(b) if slots.worked_grids.contains(&(g.clone(), b)) => {
                if !slots.confirmed_grids.contains(&(g.clone(), b)) {
                    wants_confirm = true;
                }
            }
            // No band claimed → no per-band grid slot to be new in; see `band_named`.
            _ if !band_named => {}
            _ => tags.push(NeedTag::NewGrid),
        }
    }
    // State need — a US state never worked on this band (WAS). Gate on a US-family
    // entity like the sibling paths (awards.rs / dxped.rs) do: non-US subdivision
    // codes collide with US postal codes (Australian "WA", Brazilian "SC"/"PA",
    // Canadian provinces), so a resolved state on a foreign entity must NOT count
    // toward WAS. The worked-states set holds canonical (valid_state) codes.
    if let Some(s) = st {
        if matches!(info.entity, "United States" | "Alaska" | "Hawaii") {
            match heard_on {
                Some(b) if slots.worked_states.contains(&(s.to_string(), b)) => {
                    if !slots.confirmed_states.contains(&(s.to_string(), b)) {
                        wants_confirm = true;
                    }
                }
                // No band claimed → no WAS band slot to be new in; see `band_named`.
                _ if !band_named => {}
                _ => tags.push(NeedTag::NewState),
            }
        }
    }

    // IOTA need — an island group never worked on ANY band (the award counts each group once,
    // so the band is not asked and an off-band dial changes nothing). Resolved by the same
    // `canonical` the log's side folds by ([`crate::dxped::LogNeeds::add_iota`]) — the heard /
    // worked symmetry rule. Worked but not confirmed (by card or LoTW, which IOTA credits) is a
    // confirmation opportunity like the other axes.
    let iota = iota.and_then(crate::iota::canonical);
    if let Some(r) = &iota {
        if slots.worked_iota.contains(r) {
            if !slots.confirmed_iota.contains(r) {
                wants_confirm = true;
            }
        } else {
            tags.push(NeedTag::NewIota);
        }
    }

    // Fold the worked-but-unconfirmed axes into ONE Confirm row (the DXCC path may have
    // already added Confirm — don't duplicate the pill).
    if wants_confirm && !tags.contains(&NeedTag::Confirm) {
        tags.push(NeedTag::Confirm);
    }

    if tags.is_empty() {
        return None;
    }
    tags.sort_by_key(|t| std::cmp::Reverse(t.tier()));
    // Rarity spice: a NEEDED rare grid outranks plain grid/state/band needs — a rare
    // (55+20=75) or ultra-rare (55+30=85) needed grid lands between NewZone (70) and
    // NewEntity (100), so a genuinely rare grid still floats above a new state/zone even
    // though a *plain* grid (55) now sits below state (60). Rarity alone never creates an
    // alert. Display tier = geography refined by the activity census (demote-only).
    let rarity = g4.as_deref().and_then(crate::gridrarity::effective_rarity);
    let rarity_boost = if tags.contains(&NeedTag::NewGrid) {
        match rarity {
            Some(crate::gridrarity::GridRarity::UltraRare) => 30,
            Some(crate::gridrarity::GridRarity::Rare) => 20,
            _ => 0,
        }
    } else {
        0
    };
    let priority = tags[0].tier() + rarity_boost;
    let exact = exact_mode(mode);
    let by_class = needs.new_mode_by_class() && tags.contains(&NeedTag::NewMode);
    let headline = match tags[0] {
        NeedTag::NewEntity => format!("New one — {}", info.entity),
        // The band rides these three headlines because the need is now judged PER BAND
        // (5BWAZ / VUCC / 5BWAS), matching NewBand and NewMode below, which always named
        // it. Without the band "New grid — FN31" reads as all-time and overstates the
        // catch: the operator may well have that square in the log from 20 m.
        NeedTag::NewZone => format!("New CQ zone {} on {} — {}", info.cq_zone, band, info.entity),
        NeedTag::NewBand => format!("New band — {} {}", info.entity, band),
        // Name the mode: the need is "never worked this entity in THIS mode", so the row says
        // which ("New mode — FT8 The Gambia" with FT4 in the log), or names the class for a
        // station heard in a class alone or in a mode no contact is logged in, when no mode of
        // that class was ever worked, as for every station while the operator counts by class.
        //
        // The band is deliberately ABSENT (operator report 2026-07-29). `LogNeeds`
        // keys `worked_mode` as (entity, mode) with NO band — a mode need means
        // "never worked this entity in this mode on ANY band" (band slots are DXCC
        // Challenge's axis, and NewBand's job). Appending the band the station happened to
        // be heard on made a true "never worked Asiatic Russia on CW" need render as
        // "New mode — CW Asiatic Russia 30m", which an operator with six 30m FT8
        // contacts there reads — correctly — as a false claim. Say what we check.
        NeedTag::NewMode => format!(
            "New mode — {} {} (any band)",
            exact
                .as_deref()
                .filter(|_| !by_class)
                .unwrap_or(ModeClass::from_adif(mode).label()),
            info.entity
        ),
        // A 6 m square of the 48 contiguous states is also a square the ARRL Fred Fish
        // Memorial Award needs, and the row names it (`crate::ffma`).
        NeedTag::NewGrid => format!(
            "New grid — {} on {} ({}){}",
            g4.as_deref().unwrap_or("?"),
            band,
            info.entity,
            if heard_on == Some(Band::B6) && g4.as_deref().is_some_and(crate::ffma::is_ffma_grid) {
                " · FFMA"
            } else {
                ""
            }
        ),
        NeedTag::NewState => format!(
            "New state — {} on {} ({})",
            st.unwrap_or("?"),
            band,
            info.entity
        ),
        NeedTag::NewIota => format!(
            "New IOTA — {} ({})",
            iota.as_deref().unwrap_or("?"),
            info.entity
        ),
        NeedTag::Confirm => format!("Confirm — {}", info.entity),
        // NewPark is appended by [`activation_alert`], which owns the headline naming the
        // park or summit; this arm exists only for match exhaustiveness.
        NeedTag::NewPark => format!("New park or summit — {}", info.entity),
        // Dxped/Pota/Sota are appended post-scoring (command layer) — never the
        // headline tag; arms exist only for match exhaustiveness.
        NeedTag::Dxped => format!("Active DXpedition — {}", info.entity),
        NeedTag::Pota => format!("POTA activator — {}", info.entity),
        NeedTag::Sota => format!("SOTA activator — {}", info.entity),
        NeedTag::Wwff => format!("WWFF activator — {}", info.entity),
        // Wanted is applied by [`mark_watched`] (which owns its headline), never by
        // score(); this arm exists only for match exhaustiveness.
        NeedTag::Wanted => format!("Wanted — {}", info.entity),
    };
    Some(NeedAlert {
        call: call.to_ascii_uppercase(),
        entity: info.entity.to_string(),
        band: band.to_string(),
        zone: info.cq_zone,
        tags,
        priority,
        headline,
        admitted_at: None,   // rank() fills from the Heard
        rule: String::new(), // rank() fills from the Heard
        evidence: None,
        // The operating-mode class for routing/badging. `rank` attaches the exact
        // frequency from the Heard (score is frequency-agnostic award logic).
        // "RTTY" is carried through as a DISPLAY/ROUTING submode (never a ModeClass
        // variant): it lets the row read "RTTY" and route to the RTTY cockpit, and keeps
        // an RTTY row distinct from an FT8 row of the same call/band in rank()'s dedup.
        // Carry the SPECIFIC digital submode (RTTY/FT8/FT4/JTTY) as the display+routing label so
        // the Needed board designates the exact mode and keeps them as distinct rows in rank()'s
        // dedup. A label only: the mode need above was judged on the exact mode, which rides
        // in `exact_mode`. Everything else keeps its class. JTTY's row opens the JTTY cockpit.
        mode: {
            let up = mode.to_ascii_uppercase();
            if up == "RTTY" || up == "FT8" || up == "FT4" || up == "JTTY" {
                up
            } else {
                ModeClass::from_adif(mode).label().to_string()
            }
        },
        exact_mode: exact,
        new_mode_by_class: by_class,
        freq_mhz: None,
        grid_rarity: rarity,
        grid: grid.map(str::to_string),
        park: None, // set by activation_alert; a scored award row names no activation
        state_from: None, // set by rank and activation_alert, which know where the state came from
        state: None,
        licensed: true,
        wpx_need: None,
        wae_need: None,
        county_need: None,
        iota,
    })
}

/// Score + rank a batch of heard stations: highest need value first, deduped by
/// (call, band) keeping the top-priority alert.
pub fn rank(spots: &[Heard], needs: &dyn OperatorNeeds, slots: &AwardSlots) -> Vec<NeedAlert> {
    let mut scored: Vec<NeedAlert> = spots
        .iter()
        // Beacons and bulletins are ONE-WAY transmissions: audible, genuine propagation
        // evidence, but never workable — so they are never a need. This gate lives here,
        // not in a caller, because `rank` is the one layer that sees both the callsign and
        // the frequency, and every evidence source (own decodes, PSK Reporter, cluster/RBN)
        // plus the Pounce trigger all pass through it. Suppressing SCORING only: the spot
        // still reaches the firehose and the band map, badged (see `crate::beacons`).
        .filter(|s| match s.freq_mhz {
            Some(f) => crate::beacons::classify(&s.call, f).is_none(),
            // No frequency (band-level reception geometry) → nothing to match, score it.
            None => true,
        })
        .filter_map(|s| {
            // score() owns the award logic + mode class; attach the exact frequency
            // (when this Heard carried one) so click-to-work can QSY to the spot.
            score_heard(
                &s.call,
                &s.band,
                &s.mode,
                s.grid.as_deref(),
                s.us_state.as_ref().map(|(state, _)| state.as_str()),
                s.iota.as_deref(),
                needs,
                slots,
            )
            .map(|mut a| {
                a.freq_mhz = s.freq_mhz;
                a.admitted_at = s.admitted_at;
                a.rule = s.rule.to_string();
                a.evidence = s.evidence.clone();
                a.state_from = s.us_state.as_ref().map(|(_, from)| *from);
                a.state = s.us_state.as_ref().map(|(state, _)| state.clone());
                a
            })
        })
        .collect();
    scored.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then_with(|| a.call.cmp(&b.call))
    });
    // Dedup by (call, band, mode-class): the SAME station workable on 20m via both CW
    // and FT8 is two distinct opportunities (different cockpits), so keep both — but
    // collapse exact duplicates within a mode. A RADEV2 station is Phone to the awards and a mode of
    // its own on the board, so it stands beside the same station's SSB.
    let mut seen: HashSet<(String, String, String, bool)> = HashSet::new();
    scored
        .into_iter()
        .filter(|a| {
            let radev2 = a.rule == rule::FREEDV_LIST;
            seen.insert((a.call.clone(), a.band.clone(), a.mode.clone(), radev2))
        })
        .collect()
}

/// Priority floor for a POTA/SOTA activation that carries no DX award (domestic park,
/// entity already worked). Above [`NeedTag::Confirm`] (10) so a live activator outranks
/// a mere confirmation, below the real award tiers (NewMode 30 …) so genuine DX still
/// sorts on top. An activation that ALSO satisfies an award keeps the higher award tier.
const OTA_ACTIVATION_PRIORITY: u32 = 20;

/// Seconds in a UTC day — the unit POTA credits an activation in.
const UTC_DAY: u64 = 86_400;

/// The hunter side of the log, indexed by ACTIVATION: which POTA/SOTA reference the operator
/// has already worked, from which activator, on which UTC day.
///
/// # What "this activation" means, and why
///
/// An activator goes back to the same park again and again, and each visit is a fresh contact
/// for the hunter — so "have I worked this park?" is the wrong question to hang attention on.
/// The right one is "have I worked it in the activation that is running now?".
///
/// The unit is **(reference, activator, UTC day)**, and none of the three is arbitrary:
///
/// * **The UTC day** is POTA's own unit of credit, and it is already the tree's rule. The
///   activation export groups on `day_start(when_unix)` and slices each file to the half-open
///   window `[day, day + 86_400)` precisely so an activation running through midnight becomes
///   two activations rather than one (`tempo_core::logbook`, which cites
///   docs.pota.app/docs/activator_reference/submitting_logs.html). Answering the hunter side
///   with a different clock than the activator side would be two rules for one calendar.
/// * **The activator** because two operators at one park on one day are two visits, each its
///   own contact. The export keys the activator side on the callsign for the same reason (a
///   club call and an individual's are two files), and this is its mirror.
/// * **The reference** rather than the band or the mode: a park is hunted once per activation
///   on whatever band you catch it (the same reason `worked_parks` is a flat set).
///
/// The day is taken from **now**, not from the spot's own timestamp: the contact this predicate
/// is about would be made now, so now's UTC day is the one it would earn credit in. A spot from
/// 23:58 read at 00:05 belongs to the new day, exactly as the export would file it.
///
/// ## What it cannot see
///
/// Only the LOG feeds this. The operator's imported POTA "Hunted Parks.CSV"
/// (`StationCore::hunted_parks_import`) carries no dates, so it cannot say which activation a
/// hunt belonged to and is deliberately not folded in — it still answers the all-time
/// `park_worked` question behind the hunter panel's NEW PARK badge, which is a different one.
///
/// Callsigns must be handed in already reduced to their base form (`W1AW/P` → `W1AW`); this
/// crate has no callsign parser of its own in the default build. Case and surrounding space
/// are normalized here.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HuntedActivations {
    seen: HashSet<(String, String, u64)>,
}

impl HuntedActivations {
    /// Index the hunter side of the log. Each row is `(reference, activator base call,
    /// QSO time as unix seconds)`; rows with an empty reference or call are dropped.
    ///
    /// A reference field naming several parks — a two-fer, `US-0001,US-0002` — indexes EACH of
    /// them: POTA credits that one contact to every park in it. Split on comma and semicolon,
    /// the same separators the activator export reads (`tempo_core::logbook`), which no real
    /// reference ever contains.
    pub fn from_log(rows: impl IntoIterator<Item = (String, String, u64)>) -> Self {
        let mut seen = HashSet::new();
        for (reference, call, when_unix) in rows {
            let c = call.trim().to_ascii_uppercase();
            if c.is_empty() {
                continue;
            }
            let day = when_unix - when_unix % UTC_DAY;
            for r in reference.split([',', ';']) {
                let r = r.trim().to_ascii_uppercase();
                if !r.is_empty() {
                    seen.insert((r, c.clone(), day));
                }
            }
        }
        Self { seen }
    }

    /// Is this reference still worth working from this activator at `now`? True unless the log
    /// already holds a contact with that reference, from that activator, on now's UTC day.
    ///
    /// A negative `now` (a clock before 1970 — a machine with no RTC) reads as "nothing hunted
    /// yet", which surfaces the park rather than silently swallowing it.
    pub fn needed(&self, reference: &str, activator: &str, now: i64) -> bool {
        let Ok(now) = u64::try_from(now) else {
            return true;
        };
        !self.seen.contains(&(
            reference.trim().to_ascii_uppercase(),
            activator.trim().to_ascii_uppercase(),
            now - now % UTC_DAY,
        ))
    }
}

/// The operating-mode class of a POTA/SOTA activator spot. Unlike a free-text DX-cluster
/// comment, the OTA feeds carry a STRUCTURED `mode` field, so `USB`/`LSB`/`FM`/`AM`/`DV`
/// unambiguously mean voice here (whereas [`crate::model::classify_spot_mode`] must ignore
/// them in prose). Empty/unknown ("Other") falls back to the band-plan segment.
pub fn ota_mode_class(mode: &str, freq_mhz: f64, call: &str) -> ModeClass {
    match mode.trim().to_ascii_uppercase().as_str() {
        "CW" => ModeClass::Cw,
        "SSB" | "USB" | "LSB" | "PHONE" | "PH" | "AM" | "FM" | "DV" => ModeClass::Phone,
        // The subject is already uppercased, so a mixed-case arm here is DEAD: the old
        // "TempoFast" arm never matched and dropped Nexus's own tiers through to the
        // frequency fallback, which can answer Cw/Phone from the band plan alone and
        // fabricate a NewMode. Spell the tiers in upper case with the rest.
        "FT8" | "FT4" | "FT2" | "TEMPOFAST" | "TEMPODEEP" | "FT1" | "DX1" | "Q65" | "FST4"
        | "RTTY" | "PSK" | "PSK31" | "PSK63" | "PSK125" | "QPSK31" | "JT65" | "JT9" | "JS8"
        | "JTTY" | "MFSK" | "MSK144" | "OLIVIA" | "DATA" | "DIGI" | "SSTV" => ModeClass::Digital,
        _ => crate::model::classify_spot_mode(freq_mhz, call),
    }
}

/// Add the park need ([`NeedTag::NewPark`]) to a row's tags in its tier's place: ahead of a
/// [`NeedTag::Confirm`], the one need ranked below it, and otherwise last, where it always went
/// (operator, 2026-10-04, "New park wins"). Both places that add the need call this — the
/// activator's own row ([`activation_alert`]) and the tag loop that decorates a cluster row — so
/// the two can never order one station differently.
///
/// The row's first need picks the colour of the station's tick on the band strip and the band map,
/// and of its Needed-board row, while the decode list ranks the same tags by its own precedence,
/// where a park already outranks a confirmation. Appended after a Confirm, the park lost the first
/// views and won the last, so one activator wore the confirmation grey on the strip and the map and
/// the park's colour in the decode list.
///
/// Only that pair changes places. Every award above the park (a watched station, a new one, zone,
/// state, grid, band and mode) still leads it, and the programme labels are appended after it, as
/// before. A DXpedition label, which the station appends after the scored needs, stays ahead of the
/// park on a row with no Confirm and falls behind it on a row with one, because the park now goes in
/// ahead of the Confirm that label follows. No priority moves. A row that already carries the park
/// is left as it is.
pub fn add_park_need(tags: &mut Vec<NeedTag>) {
    if tags.contains(&NeedTag::NewPark) {
        return;
    }
    let at = tags
        .iter()
        .position(|t| *t == NeedTag::Confirm)
        .unwrap_or(tags.len());
    tags.insert(at, NeedTag::NewPark);
}

/// The US state to score an activator in, from the places its park or summit lies in
/// ([`crate::pota::OtaSpot::states`]: `US-ND`, one per state for a park on a state line): one a
/// contact on `band` would add to Worked All States if there is one, so a park on a state line
/// counts when either of its states is needed, as on the POTA/SOTA board. The scorer's own answer
/// ([`score_slots`]) decides, not a second reading of the WAS slots. Of several, the first in
/// alphabetical order, so the answer never depends on the order the places are listed in. `None`
/// when they name no US state: a province, or nothing known.
pub fn activator_state<'a>(
    call: &str,
    band: &str,
    places: &'a [String],
    needs: &dyn OperatorNeeds,
    slots: &AwardSlots,
) -> Option<&'a str> {
    let states = || places.iter().filter_map(|p| p.strip_prefix("US-"));
    states()
        .filter(|s| {
            // The state axis reads neither the mode nor the grid, so neither is asked.
            score_slots(call, band, "", None, Some(s), needs, slots)
                .is_some_and(|a| a.tags.contains(&NeedTag::NewState))
        })
        .min()
        .or_else(|| states().min())
}

/// The chip and the programme CODE (what a hunt target is set with) for a hunter-feed spot's
/// programme: SOTA and WWFF are their own, and anything else is POTA, as it always was.
pub fn program_chip(program: &str) -> (NeedTag, &'static str) {
    if program.eq_ignore_ascii_case("SOTA") {
        (NeedTag::Sota, "SOTA")
    } else if program.eq_ignore_ascii_case("WWFF") {
        (NeedTag::Wwff, "WWFF")
    } else {
        (NeedTag::Pota, "POTA")
    }
}

/// Build a Needed-board alert for a LIVE POTA/SOTA/WWFF activator. Unlike [`score`] (which
/// returns `None` unless the station advances a DXCC/zone/grid award), an active
/// park/summit is ITSELF the opportunity a chaser wants — so this ALWAYS yields an alert
/// (when the frequency is on a band), carrying the program tag PLUS any award the
/// activator also satisfies, so a new-entity park outranks a domestic one. The caller
/// dedups these against cluster-sourced alerts by `(call, band, mode)`. `None` only when
/// the spot frequency is off the band plan.
///
/// `reference_needed` is [`HuntedActivations::needed`] for this spot — "the log holds no
/// contact with this reference, from this activator, on today's UTC day". When it is true the
/// row earns a real [`NeedTag::NewPark`] and the activation priority floor; when it is false
/// the row keeps only its program LABEL and whatever award it independently satisfies, so a
/// park already worked in the activation running now stops competing for attention while the
/// same park tomorrow is a fresh opportunity. The row is never dropped outright: the activity
/// badge and the board's own POTA/SOTA filter still have something to show.
///
/// The award goes through the [`strip_confirm_tier`] seam when the operator has turned
/// confirmation opportunities off (`confirm_tier` false), as [`watched_alert`]'s does: the board
/// builds these rows after it strips the ones it ranked. An activator whose only award was a
/// confirmation is then the bare activation.
pub fn activation_alert(
    spot: &crate::pota::OtaSpot,
    needs: &dyn OperatorNeeds,
    slots: &AwardSlots,
    reference_needed: bool,
    confirm_tier: bool,
) -> Option<NeedAlert> {
    let freq_mhz = spot.freq_khz / 1000.0;
    let band = Band::from_mhz(freq_mhz)?;
    let mode = ota_mode_class(&spot.mode, freq_mhz, &spot.activator);
    // The need is judged on the one mode the feed names, as every other row's is, and on the class
    // when the feed names only a class or nothing ([`feed_mode`]). The row keeps the class as its
    // label (below): the board drops an activation row that repeats a cluster row by call, band
    // and that label.
    let heard = feed_mode(&spot.mode).unwrap_or_else(|| mode.label().to_string());
    let (program_tag, prog) = program_chip(&spot.program);

    // Any award this activator ALSO satisfies (ATNO / new band / zone / grid / state). The state
    // is the park's or summit's, which is the one a contact hunted there logs.
    let state = activator_state(&spot.activator, band.label(), &spot.states, needs, slots);
    let mut award: Vec<NeedAlert> = score_slots(
        &spot.activator,
        band.label(),
        &heard,
        spot.grid.as_deref(),
        state,
        needs,
        slots,
    )
    .into_iter()
    .collect();
    if !confirm_tier {
        strip_confirm_tier(&mut award);
    }
    let award = award.pop();
    let had_award = award.is_some();
    let info = dxcc::resolve(&spot.activator);
    let mut alert = award.unwrap_or_else(|| NeedAlert {
        call: spot.activator.to_ascii_uppercase(),
        entity: info
            .as_ref()
            .map(|i| i.entity.to_string())
            .unwrap_or_default(),
        band: band.label().to_string(),
        zone: info.as_ref().map(|i| i.cq_zone).unwrap_or(0),
        tags: Vec::new(),
        priority: 0,
        headline: String::new(),
        mode: mode.label().to_string(),
        exact_mode: exact_mode(&heard),
        new_mode_by_class: false,
        freq_mhz: None,
        admitted_at: None,
        rule: String::new(), // set below
        evidence: None,
        grid_rarity: spot
            .grid
            .as_deref()
            .and_then(crate::gridrarity::grid_rarity),
        grid: spot.grid.clone(),
        park: None, // filled in below, on the merged row as well as this one
        state_from: None,
        state: None,
        licensed: true,
        wpx_need: None,
        wae_need: None,
        county_need: None,
        iota: None,
    });
    // The award's row names the scored mode itself where it names FT8, FT4 or RTTY; this row is
    // the class, as it always was.
    alert.mode = mode.label().to_string();
    alert.rule = rule::ACTIVATION.to_string();
    // The row's state, when it has one, is the park's or the summit's, on the merged row as well.
    alert.state_from = state.map(|_| StateSource::Park);
    alert.state = state.map(str::to_string);
    // The NEED first, then the LABEL. Order matters: `tags[0]` picks the row's colour and its
    // chip everywhere downstream, and a park still to be worked is a reason, not a decoration.
    if reference_needed && !alert.tags.contains(&NeedTag::NewPark) {
        add_park_need(&mut alert.tags);
    }
    if !alert.tags.contains(&program_tag) {
        alert.tags.push(program_tag);
    }
    // Headline: an activation that's also a DX award keeps the award line + the reference
    // appended; a bare activation names the park/summit itself.
    let name = if spot.name.trim().is_empty() {
        String::new()
    } else {
        format!(" ({})", spot.name.trim())
    };
    alert.headline = if had_award {
        format!("{} · {} {}", alert.headline, prog, spot.reference)
    } else {
        format!("{} {}{}", prog, spot.reference, name)
    };
    // The floor is the NEED's, so it applies only while there is one. A park already worked in
    // this activation keeps whatever its award earned — nothing, for a domestic repeat — and
    // sinks below every real need instead of holding a permanent seat 20 rungs up the board.
    if reference_needed {
        alert.priority = alert.priority.max(OTA_ACTIVATION_PRIORITY);
    }
    // WHICH ACTIVATION this row is, for a Work that has to tag the hunt. Set even when the
    // reference is already hunted today: the row is still that park, and a second contact there
    // is still a contact at it. `prog` rather than the feed's spelling, because this is what the
    // hunt target is set with.
    alert.park = Some(ParkRef {
        program: prog.to_string(),
        reference: spot.reference.clone(),
    });
    alert.freq_mhz = Some(freq_mhz);
    alert.admitted_at = spot.spot_time_unix;
    alert.evidence = Some(format!(
        "{} {} — {} on the air",
        prog,
        spot.reference,
        spot.activator.to_ascii_uppercase()
    ));
    Some(alert)
}

/// Mark a row as a station on the watch list: [`NeedTag::Wanted`] leads its tags (it drives the
/// row's colour and chip) and its priority rises to that tier, so it tops the board; whatever
/// award it also advances keeps riding along as the chips after it.
pub fn mark_watched(alert: &mut NeedAlert) {
    if alert.tags.contains(&NeedTag::Wanted) {
        return;
    }
    alert.tags.insert(0, NeedTag::Wanted);
    alert.priority = alert.priority.max(NeedTag::Wanted.tier());
    alert.headline = if alert.headline.is_empty() {
        let who = if alert.entity.is_empty() {
            &alert.call
        } else {
            &alert.entity
        };
        format!("Watch list — {who}")
    } else {
        format!("Watch list · {}", alert.headline)
    };
}

/// The Needed-board row for a heard station on the watch list that no need put there. Like
/// [`activation_alert`] (and unlike [`score`], which has nothing to say about a station the log
/// has already worked), the watch-list hit is ITSELF the opportunity: the row is built even when
/// no award is advanced, and merges any the station does advance — through the same
/// [`strip_confirm_tier`] seam as every other row when the operator has turned confirmation
/// opportunities off (`confirm_tier` false), so a watched station never carries a chip the board
/// withholds from the rest. The caller has matched the station against the list and attaches the
/// spot's frequency, time and evidence.
pub fn watched_alert(
    call: &str,
    band: &str,
    mode: &str,
    grid: Option<&str>,
    needs: &dyn OperatorNeeds,
    slots: &AwardSlots,
    confirm_tier: bool,
) -> NeedAlert {
    let info = dxcc::resolve(call);
    let mut award: Vec<NeedAlert> = score_slots(call, band, mode, grid, None, needs, slots)
        .into_iter()
        .collect();
    if !confirm_tier {
        strip_confirm_tier(&mut award);
    }
    let mut alert = award.pop().unwrap_or_else(|| NeedAlert {
        call: call.to_ascii_uppercase(),
        entity: info
            .as_ref()
            .map(|i| i.entity.to_string())
            .unwrap_or_default(),
        band: band.to_string(),
        zone: info.as_ref().map(|i| i.cq_zone).unwrap_or(0),
        tags: Vec::new(),
        priority: 0,
        headline: String::new(),
        mode: ModeClass::from_adif(mode).label().to_string(),
        exact_mode: exact_mode(mode),
        new_mode_by_class: false,
        freq_mhz: None,
        admitted_at: None,
        rule: String::new(), // set below
        evidence: None,
        grid_rarity: grid.and_then(crate::gridrarity::grid_rarity),
        grid: grid.map(str::to_string),
        park: None,
        state_from: None,
        state: None,
        licensed: true,
        wpx_need: None,
        wae_need: None,
        county_need: None,
        iota: None,
    });
    alert.rule = rule::WATCHED.to_string();
    mark_watched(&mut alert);
    alert
}

/// Band-aware "local to me" radius (km) — how close a receiver must be before its
/// reception implies "you can likely hear this too" (likely, not certain, which is
/// why VHF additionally requires corroboration — see [`heard_near_me`]).
/// - 6m/4m (Es-dominant): 250 km — Es patches run ~100–400 km, so the receiver must
///   share the operator's patch footprint.
/// - 2m and the UHF bands (tropo/aurora-dominant, NOT Es): 800 km — tropo enhancement
///   rides synoptic high-pressure systems that span 1000 km+, and aurora illuminates a whole
///   curtain-facing region, so a receiver hundreds of km away is routinely inside
///   the same lift. The old Es-derived 250 km dropped nearly all real 2m opening
///   evidence (paths run 300–1500 km). Matches the opening detector's
///   `region_near_km` neighbor radius.
/// - HF: F2 footprints are continent-scale; 1500 km holds.
pub fn near_me_radius_km(band: Band) -> f64 {
    match band {
        Band::B2 | Band::B70cm | Band::B33cm | Band::B23cm => 800.0,
        b if b.is_vhf() => 250.0,
        _ => 1500.0,
    }
}

/// The HF half of the same "local to me" question [`near_me_radius_km`] answers
/// for reception reports — but asked of a cluster/RBN spot, whose only locality
/// evidence is WHO HEARD IT.
///
/// Returns the spotters re-ordered LOCAL-FIRST, or `None` when not one of them is
/// on the operator's continent — in which case the spot is not evidence about a
/// path from the operator's QTH and must not reach the Needed board. Pass the
/// spot's spotter plus its corroborators; any single local one admits the row,
/// because one is all it takes to prove the DX was audible on this side.
///
/// **The rule is CONTINENT, not a radius, and that is deliberate.** cty.dat gives
/// one representative point per entity, so *every* US callsign resolves to the
/// same spot in Missouri: measured against EN52, a spotter-side radius threshold
/// anywhere between ~4500 and ~6000 km keeps and drops exactly the same spots as
/// "same continent" (46% of a real day's board-window rows, either way) while
/// dressing a lookup table up as a measurement. Worse, mixing the precise
/// [`skimmer_grid`] distance in where it exists would be actively wrong: it would
/// drop `W6YX` (2868 km), `NG7M` (1911 km) and `WA7LNW` (2163 km) — the genuinely
/// Pacific-facing skimmers whose reception is the best evidence a JA path is open
/// — while admitting an entity-resolved W-call at its fictional 597 km. F2
/// footprints are continent-scale; the continent is the honest unit.
///
/// VHF is NOT routed through here and keeps its much stricter precise-grid rule
/// (`get_need_alerts`): Es patches run 100–400 km, so a continent is meaningless
/// there.
///
/// Measured on RBN's own published archive for 2026-08-03 — 258,237 real spots,
/// 23,960 board windows (15 min × DX call × band), operator at EN52:
/// - of North-American DX windows **93% are kept** — the operator's "almost all
///   those spotted in the US" — while EU-DX falls to 15% and AS-DX to 12%;
/// - `JI2XLN`, the reported symptom, was spotted 363 times that day from EU (197),
///   AS (149), NA (11), AF (5) and OC (1); it loses most of its board windows and
///   keeps the ones a North-American skimmer actually copied;
/// - **78% of everything dropped** was dropped while ≥10 North-American skimmers
///   were demonstrably live on that same band in that same window. That is
///   positive evidence of a closed path, not a coverage gap;
/// - the honest cost is the other **7% (857 windows)** where NO North-American
///   skimmer was on the band at all, so absence proves nothing — concentrated on
///   80 m (392), 60 m (92), 12 m (70), 30 m (67) and 160 m (55). If the operator
///   ever reports a MISSING row rather than an unwanted one, that is where to
///   look first, and the fix would be to require same-band local coverage before
///   the gate is allowed to exclude.
///
/// Every spotter in that archive resolved (0 unresolvable), so the fail-closed
/// branch below is a guard, not a routine path.
pub fn hf_admit_spotters<'a>(spotters: &[&'a str], my_call: &str) -> Option<Vec<&'a str>> {
    // Unknown OPERATOR continent (blank/garbage callsign) → fail OPEN. We cannot
    // judge locality at all, and an empty Needed board is a worse answer than an
    // unfiltered one.
    let Some(mine) = spotter_continent(my_call) else {
        return Some(spotters.to_vec());
    };
    let local = |sp: &&str| spotter_continent(sp) == Some(mine);
    if !spotters.iter().any(local) {
        return None;
    }
    let mut out = spotters.to_vec();
    // Local spotters LEAD. `get_need_alerts` prints the first three into the
    // evidence line, and a row admitted by a Kansas skimmer that reads "spotted by
    // JI1HFJ via cluster/RBN" is the operator's original complaint all over again.
    // Stable, so the true spotter still precedes its corroborators within a group.
    out.sort_by_key(|sp| !local(sp));
    Some(out)
}

/// A spotter's continent, normalising the RBN reporter suffix first (`W3LPL-#` →
/// `W3LPL`) — cty.dat has no idea what `-#` is. `None` for a call that doesn't
/// resolve, which the gate treats as "cannot prove locality" (fail closed), the
/// same posture the VHF gate takes for a skimmer with no known grid.
fn spotter_continent(call: &str) -> Option<&'static str> {
    spotter_origin(call).map(|(cont, _)| cont)
}

/// Where a spotter is: `(continent, DXCC entity)`, resolved exactly as the locality gate
/// resolves it — [`spotter_continent`] is this function's first half — so the Spots panel's
/// "spotted from" filter (#174) and the locality gate can never place a skimmer differently.
/// `None` for a call that doesn't resolve, or whose entity carries no continent.
pub fn spotter_origin(call: &str) -> Option<(&'static str, &'static str)> {
    spotter_place(call).map(|i| (i.cont, i.entity))
}

/// All the country file says of where a spotter is: [`spotter_origin`]'s continent and entity, and
/// the CQ and ITU zones its call is listed in (#811).
pub fn spotter_place(call: &str) -> Option<dxcc::DxccInfo> {
    dxcc::resolve(&skimmer_base(call)).filter(|i| !i.cont.is_empty())
}

/// On VHF the TRANSMITTER must also be FAR — beyond groundwave/local-tropo range —
/// before its reception near the operator means "the band is open". Without this,
/// the local 6 m station 50 km away (heard by every nearby receiver via groundwave,
/// opening or not) lives on the Needed board forever. Es skip starts ~500 km; 400
/// keeps strong short-skip while rejecting locals.
pub const VHF_MIN_DX_KM: f64 = 400.0;

/// The far edge of TERRESTRIAL VHF propagation, per band. Beyond it only EME
/// (moonbounce) closes the path — and a moonbounce a big-gun station near the
/// operator completes is NOT workable from an ordinary station, so those reception
/// reports must not reach the Needed board (this is exactly why EU 2 m stations,
/// ~7000 km off, were showing as "needed now"). Single-hop sporadic-E tops out
/// ~2400 km on 2 m/4 m. The UHF bands take the same ceiling: Es does not reach them,
/// and while a rare marine duct can carry 70 cm or 23 cm further, moonbounce is the
/// everyday reason a UHF station is heard past it. `None` = no terrestrial ceiling:
/// 6 m routinely spans the globe via F2 (solar max) and multi-hop Es, so its long-haul
/// DX is real and stays.
pub fn vhf_max_terrestrial_km(band: Band) -> Option<f64> {
    match band {
        Band::B2 | Band::B4 | Band::B70cm | Band::B33cm | Band::B23cm => Some(2400.0),
        _ => None,
    }
}

/// The stations a receiver NEAR the operator (`me` lat/lon) is hearing, drawn from
/// reception reports (PSK Reporter / RBN). THIS is the needed board's real value:
/// it surfaces what's workable from your region on bands you're NOT tuned to —
/// empirical "someone near me actually copied the DX" evidence (weak-signal-sleuth),
/// not a propagation-model guess. A report counts when its RECEIVER is within the
/// band-aware radius of you. Deduped by (call, band).
pub fn heard_near_me(reports: &[PathSpot], me: (f64, f64)) -> Vec<Heard> {
    // Per (tx, band): the distinct NEAR receivers copying it. VHF needs ≥2 — a
    // single receiver during patchy Es (and especially a single tall-tower
    // superstation) was exactly how unhearable 6 m "contacts to work" reached
    // the board. Multiple independent local endpoints, or it doesn't count.
    struct Ev {
        mode: Option<String>,
        band: Band,
        rx_calls: HashSet<String>,
        /// (call, grid, km-from-me) per distinct receiver — the evidence line.
        rx_detail: Vec<(String, String, f64)>,
        latest: i64,
        /// The DX's own grid (tx_grid), when the report carried one — for the NewGrid need.
        tx_grid: Option<String>,
    }
    let mut by_key: std::collections::HashMap<(String, String), Ev> =
        std::collections::HashMap::new();
    for p in reports {
        let Some(rx) = p.rx_grid.as_deref().and_then(maidenhead_to_latlon) else {
            continue; // no receiver location → can't judge "near me"
        };
        if haversine_km(me, rx) > near_me_radius_km(p.band) {
            continue;
        }
        // VHF: the DX must be PROPAGATION-far, not a groundwave local — and it must
        // prove it with a grid (a 6 m FT8 spot virtually always carries one; no
        // grid = no proof = no row, on VHF only). It must ALSO be within terrestrial
        // range: beyond the Es ceiling (2 m/4 m ~2400 km) only EME reaches, and a
        // moonbounce a nearby big-gun copies is not workable from an ordinary station.
        if p.band.is_vhf() {
            match p.tx_grid.as_deref().and_then(maidenhead_to_latlon) {
                Some(tx) => {
                    let d = haversine_km(me, tx);
                    if d < VHF_MIN_DX_KM {
                        continue;
                    }
                    if let Some(max) = vhf_max_terrestrial_km(p.band) {
                        if d > max {
                            continue;
                        }
                    }
                }
                _ => continue,
            }
        }
        let key = (p.tx_call.to_ascii_uppercase(), p.band.label().to_string());
        let e = by_key.entry(key).or_insert(Ev {
            mode: p.mode.clone(),
            band: p.band,
            rx_calls: HashSet::new(),
            rx_detail: Vec::new(),
            latest: 0,
            tx_grid: p.tx_grid.clone(),
        });
        if e.rx_calls.insert(p.rx_call.to_ascii_uppercase()) {
            e.rx_detail.push((
                p.rx_call.to_ascii_uppercase(),
                p.rx_grid.clone().unwrap_or_default(),
                haversine_km(me, rx),
            ));
        }
        e.latest = e.latest.max(p.time);
        if e.mode.is_none() {
            e.mode = p.mode.clone();
        }
        if e.tx_grid.is_none() {
            e.tx_grid = p.tx_grid.clone();
        }
    }
    let mut out = Vec::new();
    for ((call, band), e) in by_key {
        // VHF: a collection of spots across MULTIPLE local endpoints, full stop.
        // No single-receiver exception — one big station on a tall tower hears
        // things the operator's QTH never will (the false-positive machine).
        let corroborated = !e.band.is_vhf() || e.rx_calls.len() >= 2;
        if corroborated {
            // "heard by K9LC (EN52, 26 km) + N9CO (EN52, 62 km)" — nearest first,
            // capped at 3 so the line stays readable in the panel. Each distance is a km
            // token, written in the operator's units by the UI.
            let mut detail = e.rx_detail;
            detail.sort_by(|a, b| a.2.total_cmp(&b.2));
            let shown: Vec<String> = detail
                .iter()
                .take(3)
                .map(|(c, g, km)| {
                    if g.is_empty() {
                        format!("{c} ({})", km_token(*km))
                    } else {
                        format!("{c} ({g}, {})", km_token(*km))
                    }
                })
                .collect();
            let extra = detail.len().saturating_sub(3);
            let mut ev = format!("heard by {}", shown.join(" + "));
            if extra > 0 {
                ev.push_str(&format!(" +{extra} more"));
            }
            out.push(Heard {
                call,
                band,
                mode: e.mode.unwrap_or_else(|| "FT8".to_string()),
                freq_mhz: None, // reception geometry is band-level, not freq-precise
                admitted_at: (e.latest > 0).then_some(e.latest),
                rule: rule::NEAR_RX,
                evidence: Some(ev),
                grid: e.tx_grid,
                us_state: None, // reception geometry carries no US state
                iota: None,
            });
        }
    }
    out
}

/// Stations workable because YOUR signal is reaching their area ("getting out").
/// From reception reports: first find where your signal lands (receivers that
/// copied YOU, per band); then a DX that a third party is hearing is workable if
/// your reach covers its location on that band — your signal demonstrably gets to
/// that region, so you can likely work stations there even if you aren't hearing
/// them and no near-me receiver is either. Complements [`heard_near_me`] (their
/// signal reaching you) with the reverse path. Deduped by (call, band).
pub fn workable_by_getting_out(reports: &[PathSpot], my_call: &str) -> Vec<Heard> {
    // Where MY signal is reaching, per band (receivers that copied me).
    let mut reach: Vec<(Band, (f64, f64))> = Vec::new();
    for p in reports {
        if p.side(my_call) == Side::HeardMe {
            if let Some(ll) = p.rx_grid.as_deref().and_then(maidenhead_to_latlon) {
                reach.push((p.band, ll));
            }
        }
    }
    if reach.is_empty() {
        return Vec::new(); // no getting-out evidence → nothing to add
    }
    let mut out = Vec::new();
    let mut seen: HashSet<(String, String)> = HashSet::new();
    for p in reports {
        // Only DX a THIRD party is hearing (HeardMe = me TX; IHeard = I already hear).
        if p.side(my_call) != Side::Neither {
            continue;
        }
        // NOT on VHF: "my signal reaches region A, and someone near my reach hears X"
        // assumes the opening is spatially continuous — true for F2 (footprints span
        // hundreds of km), FALSE for sporadic-E, whose disjoint ~100–400 km patches
        // make reach-adjacency meaningless. On 6 m/4 m/2 m only direct near-me
        // reception ([`heard_near_me`]) counts. (weak-signal-sleuth principle)
        if p.band.is_vhf() {
            continue;
        }
        let Some(dx) = p
            .tx_grid
            .as_deref()
            .and_then(maidenhead_to_latlon)
            .or_else(|| dxcc::resolve(&p.tx_call).map(|i| (i.lat, i.lon)))
        else {
            continue; // can't locate the DX → can't match it to my reach
        };
        let r = near_me_radius_km(p.band);
        if reach
            .iter()
            .any(|(b, ll)| *b == p.band && haversine_km(*ll, dx) <= r)
        {
            let band = p.band.label().to_string();
            if seen.insert((p.tx_call.to_ascii_uppercase(), band.clone())) {
                out.push(Heard {
                    call: p.tx_call.clone(),
                    band,
                    mode: p.mode.clone().unwrap_or_else(|| "FT8".to_string()),
                    freq_mhz: None, // reception geometry is band-level, not freq-precise
                    admitted_at: Some(p.time),
                    rule: rule::GETS_OUT,
                    evidence: Some(format!(
                        "your signal reaches their area (via {})",
                        p.rx_call
                    )),
                    grid: p.tx_grid.clone(),
                    us_state: None, // reception geometry carries no US state
                    iota: None,
                });
            }
        }
    }
    out
}

/// The real RBN active-skimmer → grid table, bundled from RBN's own node endpoint.
/// See `skimmers.csv` for provenance. Parsed once into a base-call → 6-char grid map.
static SKIMMER_GRIDS: LazyLock<HashMap<String, &'static str>> = LazyLock::new(|| {
    include_str!("skimmers.csv")
        .lines()
        .filter(|l| !l.trim_start().starts_with('#') && !l.trim().is_empty())
        .filter_map(|l| {
            let (call, grid) = l.split_once(',')?;
            Some((skimmer_base(call), grid.trim()))
        })
        .collect()
});

/// Normalize a skimmer/spotter call to its table key: drop the RBN `-#` reporter
/// suffix (and any trailing-token after a space), uppercase, but KEEP a portable `/`
/// token since RBN registers those as distinct skimmer identities (e.g. `EA8/DF4UE`,
/// `OH0K/6`). So `W3LPL-#` → `W3LPL` and `EA8/DF4UE-#` → `EA8/DF4UE`.
fn skimmer_base(call: &str) -> String {
    call.split([' ', '-']).next().unwrap_or(call).to_uppercase()
}

/// Precise grid of an RBN skimmer by callsign, from the real published skimmer table.
/// This is what lets a CW/RTTY (RBN) reception carry real reception geometry into the
/// propagation engine (opening detection + advisor) — *not* the needed roster. RBN
/// telnet gives the skimmer call but no grid, so we resolve it here. Returns `None`
/// for a skimmer not in the table (the spot still counts for activity, but without
/// near/far geometry — we don't guess a location).
pub fn skimmer_grid(call: &str) -> Option<&'static str> {
    SKIMMER_GRIDS.get(&skimmer_base(call)).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A heard station on `band` with the IOTA group a spot comment named — the shape the
    /// cluster arm builds.
    fn heard_on_island(call: &str, iota: Option<&str>) -> Heard {
        Heard {
            call: call.into(),
            band: "20m".into(),
            mode: "CW".into(),
            freq_mhz: Some(14.025),
            admitted_at: None,
            rule: "",
            evidence: None,
            grid: None,
            us_state: None,
            iota: iota.map(str::to_string),
        }
    }

    /// A log that has Italy on 20 m CW, confirmed, and its zone: an Italian island station
    /// heard there carries no DXCC, band, mode or zone need, so only the island can light it.
    fn italy_worked() -> LogNeeds {
        let mut n = LogNeeds::new();
        n.add("I2ABC", "20m", "CW", None, None, true);
        n
    }

    #[test]
    fn a_group_never_worked_is_a_new_iota_on_a_worked_entity() {
        let n = italy_worked();
        let board = rank(&[heard_on_island("IA5X", Some("EU-028"))], &n, &n.slots());
        let a = board
            .first()
            .expect("a never-worked island group is a need");
        assert_eq!(a.tags[0], NeedTag::NewIota, "{:?}", a.tags);
        assert_eq!(a.iota.as_deref(), Some("EU-028"));
        assert!(a.headline.contains("EU-028"), "{}", a.headline);
        // Without a group, the same station is no need at all.
        assert!(rank(&[heard_on_island("IA5X", None)], &n, &n.slots()).is_empty());
        // Junk is no group.
        assert!(rank(&[heard_on_island("IA5X", Some("EU-28"))], &n, &n.slots()).is_empty());
    }

    /// THE SYMMETRY RULE for IOTA (the New State lesson above): the group a contact is logged
    /// with must clear the need that group raised, through the same resolver on both sides —
    /// logged in another spelling, worked on another band, and through `slots()` exactly as
    /// the board reads it.
    #[test]
    fn logging_the_group_clears_the_new_iota_need() {
        let mut n = italy_worked();
        n.add_iota(Some(" eu-028"), false);
        let board = rank(&[heard_on_island("IA5X", Some("EU-028"))], &n, &n.slots());
        let a = board
            .first()
            .expect("worked but unconfirmed: a confirmation chance");
        assert!(!a.tags.contains(&NeedTag::NewIota), "{:?}", a.tags);
        assert_eq!(a.tags, vec![NeedTag::Confirm]);
        // Confirmed (card or LoTW): nothing left to ask for.
        n.add_iota(Some("EU-028"), true);
        assert!(rank(&[heard_on_island("IA5X", Some("EU-028"))], &n, &n.slots()).is_empty());
        // Another group is still new.
        let other = rank(&[heard_on_island("IA5X", Some("EU-031"))], &n, &n.slots());
        assert_eq!(other[0].tags[0], NeedTag::NewIota);
    }

    #[test]
    fn a_new_iota_ranks_below_a_new_one_and_above_a_new_zone() {
        assert!(NeedTag::NewIota.tier() < NeedTag::NewEntity.tier());
        assert!(NeedTag::NewIota.tier() > NeedTag::NewZone.tier());
        // An empty log: the island rides behind the new one on the same row.
        let n = LogNeeds::new();
        let board = rank(&[heard_on_island("IA5X", Some("EU-028"))], &n, &n.slots());
        assert_eq!(board[0].tags[0], NeedTag::NewEntity);
        assert_eq!(board[0].tags[1], NeedTag::NewIota, "{:?}", board[0].tags);
    }

    /// REGRESSION (operator, on-air 2026-07-26): "things I have already worked are not being
    /// removed from the Needed section, and the pills that designate why I needed them do not
    /// get removed." This is the needs-side half of that fix, pinned end-to-end through
    /// `LogNeeds::add` → `score_slots` — the same route `get_need_alerts` takes.
    ///
    /// The cause was a split resolver: the HEARD side answered "what state is this call in?"
    /// from the FCC callsign index, while the WORKED side could only read a logged ADIF STATE,
    /// and the auto-log builder hardcoded `state: None`. So `worked_states` never gained the
    /// state just worked and `NewState` — tier 60, above NewGrid(55)/NewBand(50), so it lands
    /// as tags[0]: the lead pill AND the roster row colour — re-fired on every 30 s poll.
    ///
    /// ⚠️ Deliberately uses `score_slots`, NOT the `score()` shim. The shim treats every worked
    /// slot as also confirmed, which is exactly why the existing tests here were structurally
    /// incapable of catching this.
    #[test]
    fn a_worked_and_stated_qso_stops_reporting_newstate() {
        let mut n = LogNeeds::new();
        // Precisely what `Engine::log_qso` now writes once the state resolver is wired.
        n.add("W1AW", "20m", "FT8", Some("FN31"), Some("CT"), false);

        let s = n.slots();
        let alert = score_slots("W1AW", "20m", "FT8", Some("FN31"), Some("CT"), &n, &s);

        // A Confirm row may legitimately remain (worked but unconfirmed) — that is deliberate
        // and must NOT be "fixed". What must be gone is the chase-grade needs.
        if let Some(a) = alert {
            assert!(
                !a.tags.contains(&NeedTag::NewState),
                "a state worked ON THIS BAND must stop reporting NewState, got {:?}",
                a.tags
            );
            assert!(
                !a.tags.contains(&NeedTag::NewGrid),
                "the grid was logged too, so NewGrid must clear as well, got {:?}",
                a.tags
            );
        }
    }

    /// The negative twin — this IS the bug's shape, kept as a live specimen so the trap is
    /// documented rather than silently re-introduced. The identical QSO logged WITHOUT a state
    /// leaves that state unworked forever, so NewState keeps firing even though the operator
    /// worked the station. If this test ever starts failing, someone has taught the needs side
    /// to guess a state instead of reading the logged one, which is the split all over again.
    #[test]
    fn a_qso_logged_without_a_state_leaves_newstate_firing_forever() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", Some("FN31"), None, false);

        let s = n.slots();
        let a = score_slots("W1AW", "20m", "FT8", Some("FN31"), Some("CT"), &n, &s)
            .expect("a station with an unworked state is still worth alerting");

        assert!(
            a.tags.contains(&NeedTag::NewState),
            "with no STATE on the record the state cannot be known worked — this is the \
             defect the log-side fix removes, not something to paper over here: {:?}",
            a.tags
        );
    }

    /// Build AwardSlots from worked sets with confirmed == worked — the pre-confirmation
    /// behaviour (a worked slot is fully satisfied, no Confirm row). Confirm-specific tests
    /// build AwardSlots explicitly with distinct worked/confirmed sets.
    fn slots<'a>(
        z: &'a HashSet<(u8, Band)>,
        g: &'a HashSet<(String, Band)>,
        s: &'a HashSet<(String, Band)>,
    ) -> AwardSlots<'a> {
        AwardSlots {
            worked_zones: z,
            confirmed_zones: z,
            worked_grids: g,
            confirmed_grids: g,
            worked_states: s,
            confirmed_states: s,
            worked_iota: &NO_IOTA,
            confirmed_iota: &NO_IOTA,
        }
    }
    use crate::dxped::LogNeeds;

    fn heard(call: &str, band: &str) -> Heard {
        Heard {
            call: call.into(),
            band: band.into(),
            mode: "FT8".into(),
            freq_mhz: None,
            admitted_at: None,
            rule: "",
            evidence: None,
            grid: None,
            us_state: None,
            iota: None,
        }
    }

    #[test]
    fn skimmer_grid_resolves_from_real_table() {
        // Real, verified entries from the bundled RBN node table.
        assert_eq!(skimmer_grid("W3LPL"), Some("FM19LG"));
        assert_eq!(skimmer_grid("KM3T"), Some("FN42ET"));
        assert_eq!(skimmer_grid("N6TV"), Some("CM97CF")); // California
                                                          // RBN reporter suffix is stripped before lookup.
        assert_eq!(skimmer_grid("W3LPL-#"), Some("FM19LG"));
        // Portable-token skimmers keep their token.
        assert_eq!(skimmer_grid("EA8/DF4UE-#"), Some("IL38BP"));
        // A skimmer not in the table resolves to None — we never guess a location.
        assert_eq!(skimmer_grid("ZZ9ZZ"), None);
    }

    #[test]
    fn skimmer_grids_are_valid_maidenhead() {
        // Every bundled grid must parse — a malformed row would silently drop geometry.
        for (call, grid) in SKIMMER_GRIDS.iter() {
            assert!(
                maidenhead_to_latlon(grid).is_some(),
                "skimmer {call} has unparseable grid {grid}"
            );
        }
        assert!(SKIMMER_GRIDS.len() > 150, "expected the full skimmer table");
    }

    #[test]
    fn getting_out_surfaces_dx_my_signal_reaches() {
        let mk = |tx: &str, tx_grid: Option<&str>, rx: &str, rx_grid: &str, band: &str| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: tx_grid.map(Into::into),
            rx_call: rx.into(),
            rx_grid: Some(rx_grid.into()),
            band: Band::from_label(band).unwrap(),
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        let reports = vec![
            // Who-heard-me: my signal copied by a receiver in Spain on 20m.
            mk("KD9TAW", None, "EA1RX", "IN80", "20m"),
            // A Spanish DX a third party is hearing, near my reach → workable.
            mk("EA5DX", Some("IM98"), "G0XYZ", "IO91", "20m"),
            // A Japanese DX a third party is hearing — my reach doesn't cover it.
            mk("JA1ZZ", Some("PM95"), "VK2AB", "QF56", "20m"),
        ];
        let out = workable_by_getting_out(&reports, "KD9TAW");
        let calls: Vec<&str> = out.iter().map(|h| h.call.as_str()).collect();
        assert!(
            calls.contains(&"EA5DX"),
            "DX in my reach surfaced: {calls:?}"
        );
        assert!(
            !calls.contains(&"JA1ZZ"),
            "DX outside my reach not surfaced"
        );
        assert!(!calls.contains(&"KD9TAW"), "never surface myself");
    }

    #[test]
    fn heard_near_me_filters_by_receiver_proximity_and_band() {
        let me = maidenhead_to_latlon("EN61").unwrap(); // Chicago area
        let report = |tx: &str, rx_grid: &str, band: &str| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: None,
            rx_call: "RX".into(),
            rx_grid: Some(rx_grid.into()),
            band: Band::from_label(band).unwrap(),
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        let reports = vec![
            report("EA1ABC", "EN52", "20m"), // HF DX, receiver ~near (Iowa) → keep
            report("EA1XYZ", "JN58", "20m"), // HF DX, receiver in Europe (~7000km) → drop
            report("K6SIX", "EM38", "6m"),   // 6m, receiver ~700km → beyond VHF radius → drop
            report("W0HF", "EM38", "20m"),   // same receiver, 20m → within HF radius → keep
        ];
        let out = heard_near_me(&reports, me);
        let calls: Vec<&str> = out.iter().map(|h| h.call.as_str()).collect();
        assert!(
            calls.contains(&"EA1ABC"),
            "near HF receiver kept: {calls:?}"
        );
        assert!(!calls.contains(&"EA1XYZ"), "far HF receiver dropped");
        assert!(
            !calls.contains(&"K6SIX"),
            "6m beyond the tighter VHF radius dropped"
        );
        assert!(
            calls.contains(&"W0HF"),
            "same distance on 20m kept (band-aware)"
        );
    }

    /// The "heard by" line says how far each receiver is from the operator as a `{km:N}` token,
    /// nearest first, which the UI writes in the operator's units. It was composed here as
    /// "26 km", so an operator on Imperial read the Chase line in kilometres.
    #[test]
    fn heard_by_line_carries_each_receivers_distance_as_a_km_token() {
        let me = maidenhead_to_latlon("EN61").unwrap();
        let report = |rx: &str, rx_grid: &str| PathSpot {
            time: 0,
            tx_call: "EA1ABC".into(),
            tx_grid: None,
            rx_call: rx.into(),
            rx_grid: Some(rx_grid.into()),
            band: Band::B20,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        let km = |g: &str| haversine_km(me, maidenhead_to_latlon(g).unwrap());
        assert!(
            km("EN62") < km("EN52"),
            "fixture: K9LC is the nearer receiver"
        );
        // The farther receiver first, so nearest-first is the code's doing.
        let out = heard_near_me(&[report("N9CO", "EN52"), report("K9LC", "EN62")], me);
        assert_eq!(
            out[0].evidence.as_deref(),
            Some(
                format!(
                    "heard by K9LC (EN62, {{km:{}}}) + N9CO (EN52, {{km:{}}})",
                    km("EN62"),
                    km("EN52")
                )
                .as_str()
            ),
        );
    }

    /// REGRESSION (operator 2026-08-05): "I am noticing that I am getting spots
    /// from JI prefix, which is Japan, showing up in my needed now. The initial
    /// intention was to only show those spots that were heard geographically close
    /// to me on the HF bands. For example, I would want spots to show up for
    /// almost all those spotted in the US."
    ///
    /// The constraint is on WHERE THE SPOT WAS HEARD, not where the DX is — so the
    /// two halves below are equally load-bearing. A JA station heard only in
    /// Japan/Europe says nothing about a path from EN52; the SAME JA station heard
    /// by a US skimmer is real Pacific-path evidence and the operator explicitly
    /// wants it.
    ///
    /// The board had no HF spotter rule at all: `get_need_alerts`' only locality
    /// gate was `if band.is_vhf()`, and its own comment ("HF keeps the
    /// continent-wide cluster") described a filter that was never written.
    ///
    /// Callsigns are real 2026-08-03 RBN skimmers; on that day `JI2XLN` on 20 m/17 m
    /// was spotted 26 times between 15:45Z and 18:18Z, every one of them from EU or
    /// AS, while ~50 North-American skimmers were demonstrably listening on that
    /// band in the same windows and not one copied it.
    /// #174 (yannick, "spotted from Europe only, or from France only"): the Spots panel's
    /// spotted-from filter needs each voice's continent AND country, resolved exactly the way
    /// the locality gate resolves a spotter — RBN `-#` suffix stripped first — so the two
    /// filters can never disagree about where a skimmer is.
    #[test]
    fn a_spotter_origin_is_its_continent_and_entity_after_the_rbn_suffix() {
        assert_eq!(spotter_origin("W3LPL-#"), Some(("NA", "United States")));
        assert_eq!(
            spotter_origin("dl8las"),
            Some(("EU", "Fed. Rep. of Germany"))
        );
        assert_eq!(spotter_origin("JA1ABC"), Some(("AS", "Japan")));
        // The same continent the locality gate uses, by construction.
        for call in ["W3LPL-#", "DL8LAS", "JA1ABC", "VK2ABC"] {
            assert_eq!(
                spotter_origin(call).map(|(cont, _)| cont),
                spotter_continent(call),
                "{call}"
            );
        }
        assert_eq!(spotter_origin(""), None);
        assert_eq!(spotter_origin("???"), None);
    }

    #[test]
    fn hf_spot_needs_a_spotter_on_the_operators_continent() {
        // Heard only from the far side of the planet → not evidence for EN52.
        assert!(
            hf_admit_spotters(&["DL8LAS", "ES2RR", "BD8CS"], "KD9TAW").is_none(),
            "a JA station heard only in EU/AS is not workable-from-here evidence"
        );
        // …the same DX copied by ONE US skimmer → KEPT. NG7M (Utah) was the nearest
        // locatable JI-spotter that whole day.
        let kept = hf_admit_spotters(&["DL8LAS", "NG7M", "ES2RR"], "KD9TAW")
            .expect("a US spotter admits the row — the operator asked for this one");
        assert_eq!(
            kept[0], "NG7M",
            "the LOCAL spotter must lead the evidence line: admitting on a US \
             skimmer and then printing \"spotted by DL8LAS\" is the same bug the \
             operator reported, just one line further down"
        );
        assert!(
            kept.contains(&"DL8LAS"),
            "corroborators are kept, just demoted"
        );

        // Sanity on the operator's own side of the rule.
        assert!(hf_admit_spotters(&["W3LPL", "VE6WZ"], "KD9TAW").is_some());
        // A non-US operator gets the same rule against THEIR continent — this is
        // "near me", not "near the USA".
        assert!(hf_admit_spotters(&["W3LPL"], "DL8LAS").is_none());
        assert!(hf_admit_spotters(&["ES2RR"], "DL8LAS").is_some());

        // An unresolvable OPERATOR callsign fails OPEN: we cannot judge locality,
        // and a blank Needed board is a worse answer than an unfiltered one.
        assert!(hf_admit_spotters(&["DL8LAS"], "").is_some());
        // An unresolvable SPOTTER fails closed — it cannot prove locality, the same
        // posture the VHF gate takes for a skimmer with no known grid.
        assert!(hf_admit_spotters(&["...."], "KD9TAW").is_none());
    }

    #[test]
    fn vhf_needs_require_corroboration_not_one_edge_receiver() {
        // THE phantom-6m fix: one receiver at the edge of the Es radius is not
        // workable-from-here evidence; two near receivers (or one essentially
        // co-located) are.
        let me = maidenhead_to_latlon("EN61").unwrap();
        // TX carries a FAR grid (EM12, ~1300 km) so these fixtures isolate the
        // RECEIVER-corroboration rule from the separate far-DX gate.
        let mk = |tx: &str, rx: &str, rx_grid: &str| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: Some("EM12".into()),
            rx_call: rx.into(),
            rx_grid: Some(rx_grid.into()),
            band: Band::B6,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        // Single receiver ~200 km away (inside 250 km, outside the 100 km own-ears
        // ring) → NOT corroborated → dropped.
        let single = vec![mk("K6ONE", "RX1", "EN52")];
        assert!(
            heard_near_me(&single, me).is_empty(),
            "one edge-of-radius receiver must not surface a 6m need"
        );
        // Two DISTINCT near receivers hearing the same DX → corroborated → kept.
        let two = vec![mk("K6TWO", "RX1", "EN52"), mk("K6TWO", "RX2", "EN62")];
        let out = heard_near_me(&two, me);
        assert!(
            out.iter().any(|h| h.call == "K6TWO"),
            "two near receivers corroborate a 6m need: {out:?}"
        );
        // Even a receiver in MY grid square doesn't solo-vouch on VHF: a tall-tower
        // superstation 30 km away hears things my QTH never will.
        let own_ears = vec![mk("K6NEAR", "RX1", "EN61")];
        assert!(
            heard_near_me(&own_ears, me).is_empty(),
            "a single co-located receiver must not solo-vouch a 6m need"
        );
        // HF is unchanged: a single near receiver still suffices on 20 m.
        let hf = vec![PathSpot {
            time: 0,
            tx_call: "EA1HF".into(),
            tx_grid: None,
            rx_call: "RX1".into(),
            rx_grid: Some("EN52".into()),
            band: Band::B20,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        }];
        assert!(
            heard_near_me(&hf, me).iter().any(|h| h.call == "EA1HF"),
            "HF single-receiver behavior unchanged"
        );
    }

    #[test]
    fn vhf_needs_reject_groundwave_locals_even_with_corroboration() {
        // THE persistent-6m-rows fix: a LOCAL 6 m station (80 km away) is copied by
        // two nearby receivers around the clock via groundwave — that is NOT an
        // opening and must never be a "contact to work". A genuinely FAR station
        // with the same corroboration is.
        let me = maidenhead_to_latlon("EN61").unwrap();
        let mk = |tx: &str, txg: &str, rx: &str, rxg: &str| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: Some(txg.into()),
            rx_call: rx.into(),
            rx_grid: Some(rxg.into()),
            band: Band::B6,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        // Local (EN52 ≈ 200 km — inside the groundwave/local-tropo rejection):
        let local = vec![
            mk("K9LOC", "EN52", "RX1", "EN61"),
            mk("K9LOC", "EN52", "RX2", "EN62"),
        ];
        assert!(
            heard_near_me(&local, me).is_empty(),
            "a local 6m station must not surface, opening or not"
        );
        // Far Es DX (EM12, Texas ≈ 1300 km), same two near receivers → real row.
        let far = vec![
            mk("K5DX", "EM12", "RX1", "EN61"),
            mk("K5DX", "EM12", "RX2", "EN62"),
        ];
        assert!(
            heard_near_me(&far, me).iter().any(|h| h.call == "K5DX"),
            "far Es DX with corroboration surfaces"
        );
        // No TX grid on VHF → can't prove distance → dropped.
        let mut nogrid = mk("K0MYS", "EN52", "RX1", "EN61");
        nogrid.tx_grid = None;
        let mut nogrid2 = mk("K0MYS", "EN52", "RX2", "EN62");
        nogrid2.tx_grid = None;
        assert!(
            heard_near_me(&[nogrid, nogrid2], me).is_empty(),
            "grid-less VHF spots can't prove propagation"
        );
    }

    #[test]
    fn two_meter_dx_past_es_range_is_eme_only_and_rejected_but_six_meter_survives() {
        // Operator report (2026-07-23): EU 2 m stations (Switzerland/Wales/Norway,
        // ~7000 km) were showing as "needed now". A near-me receiver copies them only
        // via EME — a moonbounce a big-gun neighbor completes is NOT workable from an
        // ordinary station. 2 m/4 m have a terrestrial ceiling (~2400 km single-hop Es);
        // 6 m does not (F2/multi-hop Es span the globe), so the same distance stays on 6 m.
        let me = maidenhead_to_latlon("EN61").unwrap();
        let mk = |tx: &str, txg: &str, rx: &str, rxg: &str, band: Band| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: Some(txg.into()),
            rx_call: rx.into(),
            rx_grid: Some(rxg.into()),
            band,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        // EU DX (JN47, Switzerland ≈ 7000 km) copied by two near receivers.
        let eu_2m = vec![
            mk("HB9DX", "JN47", "RX1", "EN61", Band::B2),
            mk("HB9DX", "JN47", "RX2", "EN62", Band::B2),
        ];
        assert!(
            heard_near_me(&eu_2m, me).is_empty(),
            "EU 2 m past the Es ceiling is EME-only, not a terrestrial need"
        );
        // Same station, same corroboration, on 6 m → the magic band works it for real.
        let eu_6m = vec![
            mk("HB9DX", "JN47", "RX1", "EN61", Band::B6),
            mk("HB9DX", "JN47", "RX2", "EN62", Band::B6),
        ];
        assert!(
            heard_near_me(&eu_6m, me).iter().any(|h| h.call == "HB9DX"),
            "6 m long-haul DX is legitimate (F2/multi-hop) and must survive"
        );
        // In-range 2 m Es DX (EM12, Texas ≈ 1300 km) still surfaces — the ceiling
        // rejects only the far, EME-distance stations.
        let tx_2m = vec![
            mk("K5ES", "EM12", "RX1", "EN61", Band::B2),
            mk("K5ES", "EM12", "RX2", "EN62", Band::B2),
        ];
        assert!(
            heard_near_me(&tx_2m, me).iter().any(|h| h.call == "K5ES"),
            "genuine single-hop Es 2 m DX inside ~2400 km must still surface"
        );
    }

    #[test]
    fn getting_out_never_promotes_on_vhf_es_patches_are_disjoint() {
        // My 6m signal reaching Texas does NOT make a 6m DX near my reach workable —
        // Es patches are disjoint clouds (weak-signal-sleuth principle).
        let mk = |tx: &str, tx_grid: Option<&str>, rx: &str, rx_grid: &str, band: Band| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: tx_grid.map(Into::into),
            rx_call: rx.into(),
            rx_grid: Some(rx_grid.into()),
            band,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        let reports = vec![
            // I'm getting out on 6m to EM12 (Texas).
            mk("KD9TAW", None, "K5RX", "EM12", Band::B6),
            // A 6m DX a third party right next to my reach is hearing — on HF this
            // would promote; on 6m it must NOT.
            mk("XE1DX", Some("EK09"), "K5TX", "EM13", Band::B6),
        ];
        let out = workable_by_getting_out(&reports, "KD9TAW");
        assert!(
            out.is_empty(),
            "no VHF getting-out promotion (Es disjointness): {out:?}"
        );
    }

    #[test]
    fn empty_log_makes_any_dx_a_new_one() {
        let needs = LogNeeds::new();
        let z = HashSet::new();
        let a = score(
            "JA1XYZ",
            "20m",
            "FT8",
            None,
            None,
            &needs,
            &z,
            &HashSet::new(),
            &HashSet::new(),
        )
        .unwrap();
        assert!(a.tags.contains(&NeedTag::NewEntity));
        // Japan in an unworked zone too → also a new zone, but New-one ranks top.
        assert_eq!(a.tags[0], NeedTag::NewEntity);
        assert_eq!(a.priority, 100);
        assert!(a.headline.contains("New one"));
    }

    #[test]
    fn worked_entity_on_a_new_band_is_a_new_band_slot() {
        let mut n = LogNeeds::new();
        n.add("JA1XYZ", "20m", "FT8", None, None, false); // Japan worked on 20m (zone 25 now worked)
        let a = score(
            "JA1ABC",
            "40m",
            "FT8",
            None,
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .unwrap();
        assert!(
            a.tags.contains(&NeedTag::NewBand),
            "Japan not yet worked on 40m: {:?}",
            a.tags
        );
        // …and CQ zone 25 is worked on 20 m ONLY, so 40 m is a new zone slot too —
        // WAZ is credited per band (5BWAZ), so a zone does not carry across bands.
        // NewZone (70) outranks the band slot (50) and leads the row.
        assert_eq!(a.tags, vec![NeedTag::NewZone, NeedTag::NewBand]);
        assert_eq!(a.priority, 70);
    }

    #[test]
    fn worked_entity_in_a_new_zone_is_flagged_independently() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", None, None, false); // USA via W1 → CQ zone 5
                                                        // W6 (California) is the SAME entity (USA) but CQ zone 3 → a new zone.
        let a = score(
            "W6XX",
            "20m",
            "FT8",
            None,
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(a.entity, "United States");
        assert!(a.tags.contains(&NeedTag::NewZone), "zone 3 not worked");
        assert_eq!(a.tags[0], NeedTag::NewZone, "new zone outranks confirm");
        assert_eq!(a.priority, 70);
    }

    #[test]
    fn waz_complete_suppresses_per_band_new_zone() {
        // A holder of complete any-band WAZ (all 40 CQ zones worked on SOME band) should NOT
        // be flooded with per-band 5BWAZ "new zone" slots. A USA (entity worked) station in
        // zone 3, worked on 20m but HEARD on 15m, is a per-band zone miss — suppressed once
        // WAZ is complete, still flagged while WAZ is incomplete.
        let mut n = LogNeeds::new();
        n.add("W1AW", "15m", "FT8", None, None, false); // USA worked → entity is not new
        let mut complete: HashSet<(u8, Band)> = HashSet::new();
        for z in 1..=40u8 {
            complete.insert((z, Band::B20)); // every zone on 20m = full any-band WAZ
        }
        // WAZ complete → W6 (USA, zone 3) heard on 15m is not a new zone (likely no alert).
        let a = score(
            "W6XX",
            "15m",
            "FT8",
            None,
            None,
            &n,
            &complete,
            n.worked_grids(),
            &HashSet::new(),
        );
        let has_newzone = a
            .as_ref()
            .is_some_and(|x| x.tags.contains(&NeedTag::NewZone));
        assert!(
            !has_newzone,
            "WAZ complete should suppress the per-band new zone"
        );

        // WAZ incomplete (missing zone 40) → the same per-band zone-3 miss IS a new zone.
        let mut incomplete = complete.clone();
        incomplete.retain(|(z, _)| *z != 40);
        let b = score(
            "W6XX",
            "15m",
            "FT8",
            None,
            None,
            &n,
            &incomplete,
            n.worked_grids(),
            &HashSet::new(),
        )
        .expect("zone-3-on-15m is a need while WAZ is incomplete");
        assert!(
            b.tags.contains(&NeedTag::NewZone),
            "incomplete WAZ keeps per-band 5BWAZ chasing: {:?}",
            b.tags
        );
    }

    #[test]
    fn fully_satisfied_spot_yields_no_alert() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", None, None, true); // worked + confirmed, zone 5 worked
        assert!(score(
            "W1AW",
            "20m",
            "FT8",
            None,
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new()
        )
        .is_none());
    }

    #[test]
    fn unresolvable_call_yields_no_alert() {
        let needs = LogNeeds::new();
        assert!(score(
            "",
            "20m",
            "FT8",
            None,
            None,
            &needs,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new()
        )
        .is_none());
    }

    #[test]
    fn rank_orders_by_priority_and_dedups_by_call_band() {
        let mut n = LogNeeds::new();
        n.add("JA1XYZ", "20m", "FT8", None, None, false); // Japan worked 20m (zone 25)
        let z = n.worked_zones().clone();
        let spots = vec![
            heard("JA1ABC", "40m"), // new band (50)
            heard("3Y0J", "20m"),   // Bouvet — ATNO (100)
            heard("3Y0J", "20m"),   // duplicate → collapsed
        ];
        let ranked = rank(&spots, &n, &slots(&z, n.worked_grids(), &HashSet::new()));
        assert_eq!(ranked.len(), 2, "duplicate (call,band) collapsed");
        assert_eq!(ranked[0].call, "3Y0J"); // highest priority first
        assert!(ranked[0].priority >= ranked[1].priority);
    }

    /// REGRESSION: the NCDXF/IARU beacon ladder must never be scored as a need.
    ///
    /// Eighteen beacons in eighteen DXCC entities share 14.100 on a three-minute cycle, so
    /// before this suppression ANY evidence source pointed at that frequency offered 4U1UN
    /// as an all-time-new entity, then VE8AT, then W6WX, forever. A beacon is a one-way
    /// transmission: it can never be worked, so it is never a need.
    ///
    /// Pinned through `rank` rather than `score_slots` deliberately — `score_slots` is
    /// frequency-agnostic award logic and cannot see a frequency, so `rank` is the only
    /// layer that can make this call, and it is the layer every evidence source and the
    /// Pounce trigger both go through.
    #[test]
    fn the_beacon_ladder_never_scores_a_need() {
        let n = LogNeeds::new(); // an empty log: every entity is an ATNO
        let z = HashSet::new();
        let g = HashSet::new();
        let s = HashSet::new();

        // Every beacon, on every IBP band, must produce nothing.
        for call in crate::beacons::NCDXF_CALLS {
            for mhz in crate::beacons::NCDXF_MHZ {
                let spot = heard_from_freq(call, mhz, "CW").expect("an IBP frequency is on a band");
                let ranked = rank(&[spot], &n, &slots(&z, &g, &s));
                assert!(
                    ranked.is_empty(),
                    "{call} on {mhz} scored {:?} — a beacon is not a contact",
                    ranked.first().map(|a| &a.tags)
                );
            }
        }
    }

    /// A grid-less DXpedition your radio is decoding wears no "New grid" off a PSK Reporter
    /// locator, because the contact would log without that grid. Controls: a grid it DID send
    /// still scores, and a station you are not decoding keeps its report's grid.
    #[test]
    fn a_decoded_station_scores_the_grid_it_sent_not_a_reports() {
        let n = LogNeeds::new();
        let (z, g, s) = (HashSet::new(), HashSet::new(), HashSet::new());
        let on_20 = |call: &str, grid: Option<&str>| Heard {
            grid: grid.map(str::to_string),
            freq_mhz: None,
            ..heard_from_freq(call, 14.074, "FT8").unwrap()
        };
        let grid_need = |heard: &[Heard], call: &str| {
            rank(heard, &n, &slots(&z, &g, &s))
                .iter()
                .any(|a| a.call == call && a.tags.contains(&NeedTag::NewGrid))
        };

        // Decoded with no grid; PSK Reporter has one.
        let own = vec![on_20("KH8X", None)];
        let mut heard = own.clone();
        heard.push(on_20("KH8X", Some("AH45")));
        assert!(grid_need(&heard, "KH8X"), "the report alone scores a grid");
        grids_from_own_decodes(&mut heard, &own);
        assert!(
            !grid_need(&heard, "KH8X"),
            "decoded without a grid, so the log will credit none"
        );

        // Decoded WITH a grid: that grid scores, whatever the report says.
        let own = vec![on_20("K1ABC", Some("FN42"))];
        let mut heard = own.clone();
        heard.push(on_20("K1ABC", Some("EM10")));
        grids_from_own_decodes(&mut heard, &own);
        assert!(heard.iter().all(|h| h.grid.as_deref() == Some("FN42")));
        assert!(grid_need(&heard, "K1ABC"));

        // Not decoded here (another call, or the same call on another band): untouched.
        let own = vec![on_20("K1ABC", None)];
        let mut heard = vec![
            on_20("DL1XYZ", Some("JO62")),
            Heard {
                grid: Some("FN42".into()),
                ..heard_from_freq("K1ABC", 21.074, "FT8").unwrap()
            },
        ];
        grids_from_own_decodes(&mut heard, &own);
        assert_eq!(heard[0].grid.as_deref(), Some("JO62"));
        assert_eq!(heard[1].grid.as_deref(), Some("FN42"));
    }

    /// Two of this radio's own decoders, one grid: a station JTTY heard with its grid, and the FT
    /// roster has without one, keeps the grid it sent; no own record wipes another's grid.
    #[test]
    fn an_own_decode_with_a_grid_is_not_wiped_by_one_without() {
        let n = LogNeeds::new();
        let (z, g, s) = (HashSet::new(), HashSet::new(), HashSet::new());
        let on_20 = |call: &str, mode: &str, grid: Option<&str>| Heard {
            grid: grid.map(str::to_string),
            freq_mhz: None,
            ..heard_from_freq(call, 14.074, mode).unwrap()
        };
        let ft = on_20("KH8X", "FT8", None);
        let jtty = on_20("KH8X", "JTTY", Some("AH45"));
        let pskr = on_20("KH8X", "FT8", Some("AH45"));
        for own in [
            vec![ft.clone(), jtty.clone()],
            vec![jtty.clone(), ft.clone()],
        ] {
            let mut heard = own.clone();
            heard.push(pskr.clone());
            grids_from_own_decodes(&mut heard, &own);
            assert!(
                heard.iter().all(|h| h.grid.as_deref() == Some("AH45")),
                "{heard:?}"
            );
            assert!(rank(&heard, &n, &slots(&z, &g, &s))
                .iter()
                .any(|a| a.call == "KH8X" && a.tags.contains(&NeedTag::NewGrid)));
        }
    }

    /// A ROW CARRIES THE GRID ITS EVIDENCE CARRIED, for the station's watch-list match (operator
    /// 2026-09-24: "watched counts as needed"). A GRID entry names a station by the grid it sent,
    /// as the WATCH tile does on the roster — and a row with no grid could never answer one while
    /// the same station's roster row did. Kept on the row, never sent: the verdict travels as
    /// the `Wanted` tag. `None` when the evidence carried none (a cluster spot).
    #[test]
    fn a_row_carries_the_grid_its_evidence_carried() {
        let n = LogNeeds::new();
        let (z, g, s) = (HashSet::new(), HashSet::new(), HashSet::new());
        let decoded = Heard {
            grid: Some("FN42".into()),
            ..heard_from_freq("K1ABC", 14.074, "FT8").unwrap()
        };
        let spotted = heard_from_freq("DL1XYZ", 14.074, "FT8").unwrap();
        let ranked = rank(&[decoded, spotted], &n, &slots(&z, &g, &s));
        let row = |call: &str| ranked.iter().find(|a| a.call == call).unwrap();
        assert_eq!(row("K1ABC").grid.as_deref(), Some("FN42"));
        assert_eq!(row("DL1XYZ").grid, None, "a cluster spot carries no grid");
        assert!(
            serde_json::to_value(row("K1ABC"))
                .unwrap()
                .get("grid")
                .is_none(),
            "the grid is the station's to match with, not the window's to read"
        );
        // An activation that advances no award builds its own row, not score_slots': the
        // activator spot's grid rides on that one too.
        let mut worked = LogNeeds::new();
        worked.add("W1AW", "20m", "SSB", Some("FN31"), None, true);
        let park = activation_alert(
            &crate::pota::OtaSpot {
                grid: Some("FN31".into()),
                ..ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB")
            },
            &worked,
            &slots(
                worked.worked_zones(),
                worked.worked_grids(),
                &HashSet::new(),
            ),
            true,
            true,
        )
        .unwrap();
        assert_eq!(
            park.tags,
            vec![NeedTag::NewPark, NeedTag::Pota],
            "the bare activation row"
        );
        assert_eq!(park.grid.as_deref(), Some("FN31"));
    }

    /// Each place a Needed row is made names the rule that put it there, and a ranked row carries
    /// its record's rule. Every name is short, printable and distinct.
    #[test]
    fn every_row_source_names_its_rule() {
        let path = |tx: &str, tx_grid: Option<&str>, rx: &str, rx_grid: &str| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: tx_grid.map(Into::into),
            rx_call: rx.into(),
            rx_grid: Some(rx_grid.into()),
            band: Band::from_label("20m").unwrap(),
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        let near = heard_near_me(
            &[path("EA1ABC", None, "N9CO", "EN52")],
            maidenhead_to_latlon("EN61").unwrap(),
        );
        assert_eq!(near[0].rule, rule::NEAR_RX);
        let out = workable_by_getting_out(
            &[
                path("KD9TAW", None, "EA1RX", "IN80"),
                path("EA5DX", Some("IM98"), "G0XYZ", "IO91"),
            ],
            "KD9TAW",
        );
        assert_eq!(out[0].rule, rule::GETS_OUT);
        let spot = heard_from_freq("DL1XYZ", 14.074, "FT8").unwrap();
        assert_eq!(spot.rule, rule::CLUSTER);

        let n = LogNeeds::new();
        let (z, g, st) = (HashSet::new(), HashSet::new(), HashSet::new());
        let slots = slots(&z, &g, &st);
        let ranked = rank(&[spot, near[0].clone()], &n, &slots);
        let row = |call: &str| ranked.iter().find(|a| a.call == call).unwrap();
        assert_eq!(
            (row("DL1XYZ").rule.as_str(), row("EA1ABC").rule.as_str()),
            (rule::CLUSTER, rule::NEAR_RX)
        );
        assert_eq!(
            serde_json::to_value(row("EA1ABC")).unwrap()["rule"],
            "nearRx",
            "the board sees it"
        );
        let park = activation_alert(
            &ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB"),
            &n,
            &slots,
            true,
            true,
        )
        .unwrap();
        assert_eq!(park.rule, rule::ACTIVATION);
        let watched = watched_alert("3Y0J", "20m", "CW", None, &n, &slots, true);
        assert_eq!(watched.rule, rule::WATCHED);

        let mut names = rule::ALL.to_vec();
        for name in &names {
            assert!(
                !name.is_empty()
                    && name.len() <= rule::MAX_LEN
                    && name.bytes().all(|b| b.is_ascii_graphic()),
                "{name}"
            );
        }
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), rule::ALL.len(), "distinct");
    }

    /// A watched station the log has already worked still gets its row — the watch-list hit is
    /// the opportunity — and one that is also a need keeps its award, behind the watch tag.
    #[test]
    fn a_watched_station_gets_a_row_worked_or_not_and_keeps_any_award() {
        let mut worked = LogNeeds::new();
        worked.add("VP8PJ", "20m", "CW", None, None, true);
        let states = HashSet::new();
        let slots = slots(worked.worked_zones(), worked.worked_grids(), &states);
        let done = watched_alert("VP8PJ", "20m", "CW", None, &worked, &slots, true);
        assert_eq!(done.tags, vec![NeedTag::Wanted]);
        assert_eq!(done.priority, NeedTag::Wanted.tier());
        assert!(!done.entity.is_empty());
        assert_eq!(done.headline, format!("Watch list — {}", done.entity));
        assert_eq!(done.mode, "CW");
        let new_one = watched_alert("3Y0J", "20m", "CW", None, &worked, &slots, true);
        assert_eq!(new_one.tags[0], NeedTag::Wanted);
        assert!(
            new_one.tags.contains(&NeedTag::NewEntity),
            "{:?}",
            new_one.tags
        );
        assert!(new_one.priority >= NeedTag::Wanted.tier());
        assert!(
            new_one.headline.starts_with("Watch list · New one"),
            "{}",
            new_one.headline
        );
        // Marking twice is marking once.
        let mut again = new_one.clone();
        mark_watched(&mut again);
        assert_eq!(again, new_one);
    }

    /// With confirmation opportunities turned OFF, a watched station the log holds unconfirmed
    /// gets its row WITHOUT the Confirm chip the board withholds from every other row — through
    /// the same seam ([`strip_confirm_tier`]). On, the chip rides behind the watch tag.
    #[test]
    fn a_watched_row_keeps_no_confirm_chip_the_operator_turned_off() {
        let mut worked = LogNeeds::new();
        worked.add("VP8PJ", "20m", "CW", None, None, false); // worked, NOT confirmed
        let states = HashSet::new();
        let slots = slots(worked.worked_zones(), worked.worked_grids(), &states);
        let on = watched_alert("VP8PJ", "20m", "CW", None, &worked, &slots, true);
        assert_eq!(
            on.tags,
            vec![NeedTag::Wanted, NeedTag::Confirm],
            "the premise"
        );
        let off = watched_alert("VP8PJ", "20m", "CW", None, &worked, &slots, false);
        assert_eq!(off.tags, vec![NeedTag::Wanted]);
        assert_eq!(off.headline, format!("Watch list — {}", off.entity));
    }

    /// The other half of the beacon rule, and the one that keeps it honest: 4U1UN is the
    /// United Nations HQ station as well as an IBP beacon site. Suppressing the CALLSIGN
    /// would hide a genuine all-time-new entity, so only the FREQUENCY is suppressed.
    #[test]
    fn a_beacon_callsign_off_a_beacon_frequency_still_scores() {
        let n = LogNeeds::new();
        let (z, g, s) = (HashSet::new(), HashSet::new(), HashSet::new());
        let spot = heard_from_freq("4U1UN", 14.025, "CW").unwrap();
        let ranked = rank(&[spot], &n, &slots(&z, &g, &s));
        assert_eq!(ranked.len(), 1, "the real UN station is a workable ATNO");
        assert!(
            ranked[0].tags.contains(&NeedTag::NewEntity),
            "expected an ATNO, got {:?}",
            ranked[0].tags
        );
    }

    /// W1AW code practice and bulletins are one-way broadcasts too — a W1AW row on the
    /// board is a QSY into a station that will never answer. Suppressed on its published
    /// bulletin frequencies only, and only for W1AW itself: the voice frequencies sit in
    /// busy phone segments where real stations operate.
    #[test]
    fn w1aw_bulletins_never_score_but_the_frequencies_stay_open() {
        let n = LogNeeds::new();
        let (z, g, s) = (HashSet::new(), HashSet::new(), HashSet::new());

        let bulletin = heard_from_freq("W1AW", 14.0475, "CW").unwrap();
        assert!(
            rank(&[bulletin], &n, &slots(&z, &g, &s)).is_empty(),
            "a W1AW bulletin is not a contact"
        );

        // Another station on the same frequency is an ordinary need (14.0475 is also the
        // 40 m-adjacent digital neighbourhood — real stations live near these).
        let real = heard_from_freq("DL1ABC", 14.0475, "CW").unwrap();
        assert_eq!(
            rank(&[real], &n, &slots(&z, &g, &s)).len(),
            1,
            "only W1AW itself is the bulletin — never the frequency alone"
        );

        // And W1AW away from its bulletin frequencies is a normal contact.
        let portable = heard_from_freq("W1AW", 14.025, "CW").unwrap();
        assert_eq!(rank(&[portable], &n, &slots(&z, &g, &s)).len(), 1);
    }

    #[test]
    fn heard_from_freq_maps_frequency_to_band() {
        let h = heard_from_freq("3Y0J", 14.074, "FT8").unwrap();
        assert_eq!(h.band, "20m");
        assert_eq!(h.call, "3Y0J");
        assert_eq!(h.freq_mhz, Some(14.074)); // exact freq carried for click-to-work
                                              // A frequency on no known band → None.
        assert!(heard_from_freq("X", 0.5, "FT8").is_none());
    }

    #[test]
    fn alert_carries_mode_class_and_exact_freq() {
        // A CW cluster spot (mode + exact freq) flows through score+rank onto the alert,
        // so the UI can route it to the CW cockpit and QSY to the spot.
        let needs = LogNeeds::new(); // empty log → any DX is a new one
        let spots = vec![Heard {
            call: "3Y0J".into(),
            band: "20m".into(),
            mode: "CW".into(),
            freq_mhz: Some(14.025),
            admitted_at: None,
            rule: "",
            evidence: None,
            grid: None,
            us_state: None,
            iota: None,
        }];
        let ranked = rank(
            &spots,
            &needs,
            &slots(&HashSet::new(), &HashSet::new(), &HashSet::new()),
        );
        assert_eq!(ranked.len(), 1);
        assert_eq!(ranked[0].mode, "CW");
        assert_eq!(ranked[0].freq_mhz, Some(14.025));
        // A band-level (geometry) need carries the class but no exact frequency.
        let a = score(
            "JA1XYZ",
            "20m",
            "SSB",
            None,
            None,
            &needs,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(a.mode, "Phone");
        assert_eq!(a.freq_mhz, None);
    }

    #[test]
    fn rank_keeps_distinct_modes_for_same_call_band() {
        // The whole point of the (call, band, mode) dedup key: a station workable on the
        // same band via two modes is two distinct opportunities (different cockpits).
        let needs = LogNeeds::new(); // empty log → any DX is a new one
        let spots = vec![
            Heard {
                call: "3Y0J".into(),
                band: "20m".into(),
                mode: "CW".into(),
                freq_mhz: Some(14.025),
                admitted_at: None,
                rule: "",
                evidence: None,
                grid: None,
                us_state: None,
                iota: None,
            },
            Heard {
                call: "3Y0J".into(),
                band: "20m".into(),
                mode: "FT8".into(),
                freq_mhz: None,
                admitted_at: None,
                rule: "",
                evidence: None,
                grid: None,
                us_state: None,
                iota: None,
            },
        ];
        let ranked = rank(
            &spots,
            &needs,
            &slots(&HashSet::new(), &HashSet::new(), &HashSet::new()),
        );
        assert_eq!(ranked.len(), 2, "same call+band, two modes → two rows");
        let modes: Vec<&str> = ranked.iter().map(|a| a.mode.as_str()).collect();
        assert!(modes.contains(&"CW"), "CW opportunity kept: {modes:?}");
        assert!(
            modes.contains(&"FT8"),
            "FT8 opportunity kept with its specific label: {modes:?}"
        );
    }

    #[test]
    fn rtty_carries_the_display_label_but_still_scores_as_a_digital_award() {
        // An RBN RTTY skimmer spot enters score() with mode "RTTY". The award logic
        // treats it as Digital (from_adif("RTTY") = Digital), so a brand-new entity
        // still tags NewEntity — but the NeedAlert.mode reads "RTTY" for the row/routing.
        let needs = LogNeeds::new(); // empty log → any DX is a new one
        let a = score(
            "3Y0J",
            "20m",
            "RTTY",
            None,
            None,
            &needs,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(a.mode, "RTTY", "display/routing submode preserved");
        assert!(
            a.tags.contains(&NeedTag::NewEntity),
            "RTTY still scores the Digital-class DXCC award: {:?}",
            a.tags
        );
    }

    /// A station heard in JTTY reads "JTTY" on its row and routes to the JTTY cockpit, as an RTTY
    /// row reads RTTY, and it still scores as a Digital award. A JTTY row and an FT8 row of the
    /// same call and band are two rows (two cockpits), and a PSK31 row keeps its class label:
    /// only the modes with a cockpit of their own on that list carry their name.
    #[test]
    fn jtty_carries_its_own_label_and_still_scores_as_a_digital_award() {
        let needs = LogNeeds::new(); // empty log → any DX is a new one
        let alert = |mode: &str| {
            score(
                "3Y0J",
                "20m",
                mode,
                None,
                None,
                &needs,
                &HashSet::new(),
                &HashSet::new(),
                &HashSet::new(),
            )
            .unwrap()
        };
        let a = alert("JTTY");
        assert_eq!(a.mode, "JTTY", "display/routing label");
        assert_eq!(a.exact_mode.as_deref(), Some("JTTY"));
        assert!(a.tags.contains(&NeedTag::NewEntity), "{:?}", a.tags);
        assert_eq!(alert("jtty").mode, "JTTY", "any case");
        assert_eq!(alert("PSK31").mode, "Digital", "control: the class label");
        let heard = |mode: &str, mhz: f64| Heard {
            call: "3Y0J".into(),
            band: "20m".into(),
            mode: mode.into(),
            freq_mhz: Some(mhz),
            admitted_at: None,
            rule: "",
            evidence: None,
            grid: None,
            us_state: None,
            iota: None,
        };
        let ranked = rank(
            &[heard("JTTY", 14.0915), heard("FT8", 14.074)],
            &needs,
            &slots(&HashSet::new(), &HashSet::new(), &HashSet::new()),
        );
        let mut modes: Vec<&str> = ranked.iter().map(|a| a.mode.as_str()).collect();
        modes.sort_unstable();
        assert_eq!(modes, ["FT8", "JTTY"]);
    }

    #[test]
    fn rank_keeps_rtty_and_ft8_of_the_same_call_band_as_two_rows() {
        // The (call, band, mode) dedup key must treat RTTY and FT8 as DISTINCT
        // opportunities (different cockpits), exactly like CW vs FT8.
        let needs = LogNeeds::new(); // empty log → any DX is a new one
        let spots = vec![
            Heard {
                call: "3Y0J".into(),
                band: "20m".into(),
                mode: "RTTY".into(),
                freq_mhz: Some(14.085),
                admitted_at: None,
                rule: "",
                evidence: None,
                grid: None,
                us_state: None,
                iota: None,
            },
            Heard {
                call: "3Y0J".into(),
                band: "20m".into(),
                mode: "FT8".into(),
                freq_mhz: Some(14.074),
                admitted_at: None,
                rule: "",
                evidence: None,
                grid: None,
                us_state: None,
                iota: None,
            },
        ];
        let ranked = rank(
            &spots,
            &needs,
            &slots(&HashSet::new(), &HashSet::new(), &HashSet::new()),
        );
        assert_eq!(ranked.len(), 2, "RTTY and FT8 rows both kept");
        let modes: Vec<&str> = ranked.iter().map(|a| a.mode.as_str()).collect();
        assert!(modes.contains(&"RTTY"), "RTTY row kept: {modes:?}");
        assert!(
            modes.contains(&"FT8"),
            "FT8 row kept with its specific label: {modes:?}"
        );
    }

    #[test]
    fn fm_suffixed_band_still_resolves_the_dxcc_tier() {
        // "6m-fm" must strip to "6m" so a new entity on VHF-FM still scores DXCC.
        let needs = LogNeeds::new();
        let a = score(
            "JA1XYZ",
            "6m-fm",
            "FT8",
            None,
            None,
            &needs,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new(),
        )
        .unwrap();
        assert!(a.tags.contains(&NeedTag::NewEntity), "6m-fm resolves to 6m");
    }

    #[test]
    fn a_new_entity_that_is_also_a_new_zone_carries_both_tags() {
        let needs = LogNeeds::new(); // nothing worked
        let a = score(
            "VK0M",
            "20m",
            "FT8",
            None,
            None,
            &needs,
            &HashSet::new(),
            &HashSet::new(),
            &HashSet::new(),
        )
        .unwrap();
        assert!(a.tags.contains(&NeedTag::NewEntity));
        assert!(a.tags.contains(&NeedTag::NewZone));
        assert_eq!(a.tags[0], NeedTag::NewEntity); // entity outranks zone
    }

    /// A ship is in no country and no known zone, so it is neither a new one nor a new zone; the
    /// grid it is in is still a new grid.
    #[test]
    fn a_ship_is_a_new_grid_and_nothing_else() {
        let n = LogNeeds::new();
        // The second is one the country file lists by its very call, under the United States.
        for call in ["KD9TAW/MM", "N2NL/MM"] {
            let ship = |grid| {
                score(
                    call,
                    "6m",
                    "FT8",
                    grid,
                    Some("IL"),
                    &n,
                    n.worked_zones(),
                    n.worked_grids(),
                    &HashSet::new(),
                )
            };
            let a = ship(Some("EL58")).expect("a new grid");
            assert_eq!(a.tags, [NeedTag::NewGrid], "{call}: {a:?}");
            assert!(ship(None).is_none(), "{call}");
        }
    }

    #[test]
    fn rare_needed_grid_boosts_priority_and_stamps_rarity() {
        let n = LogNeeds::new(); // empty log — everything is needed
                                 // RR73 (yes, really): an all-water Arctic grid → UltraRare. A needed
                                 // ultra-rare grid must outrank a plain grid need but not a new entity.
        let a = score(
            "R7AB",
            "20m",
            "FT8",
            Some("RR73"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(
            a.grid_rarity,
            Some(crate::gridrarity::GridRarity::UltraRare)
        );
        assert!(a.tags.contains(&NeedTag::NewGrid));
        // Empty log → NewEntity leads (tier 100) and the +30 rides on top.
        assert_eq!(a.priority, 130, "{a:?}");
        // A common grid stamps rarity but earns no boost.
        let b = score(
            "K1ABC",
            "20m",
            "FT8",
            Some("FN42"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(b.grid_rarity, Some(crate::gridrarity::GridRarity::Common));
        assert_eq!(b.priority, 100, "{b:?}");
    }

    #[test]
    fn rarity_alone_never_creates_an_alert() {
        let mut n = LogNeeds::new();
        // Work + confirm everything about this station, INCLUDING its rare grid.
        n.add("R7AB", "20m", "FT8", Some("RR73"), None, true);
        let a = score(
            "R7AB",
            "20m",
            "FT8",
            Some("RR73"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        );
        // Zone 16/17 + entity fully satisfied? The entity/zone may still tag —
        // assert only the rarity rule: NO NewGrid tag and NO boost when worked.
        if let Some(a) = a {
            assert!(!a.tags.contains(&NeedTag::NewGrid), "{:?}", a.tags);
            assert_eq!(a.priority, a.tags[0].tier(), "no rarity boost: {a:?}");
        }
    }

    #[test]
    fn unworked_grid_is_a_new_grid_need_independent_of_dxcc() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", Some("FN31pr"), None, false); // FN31 now worked (4-char)
                                                                  // Same worked entity/band/mode, but a NEW grid → NewGrid (outranks the Confirm).
        let a = score(
            "K1ABC",
            "20m",
            "FT8",
            Some("FN42"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .unwrap();
        assert!(
            a.tags.contains(&NeedTag::NewGrid),
            "FN42 unworked → new grid: {:?}",
            a.tags
        );
        // A station in the already-worked grid → never a NewGrid (6-char collapses to FN31).
        if let Some(b) = score(
            "K1XYZ",
            "20m",
            "FT8",
            Some("FN31aa"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        ) {
            assert!(
                !b.tags.contains(&NeedTag::NewGrid),
                "FN31 worked → not new: {:?}",
                b.tags
            );
        }
        // No grid known (cluster spot) → never a NewGrid.
        if let Some(c) = score(
            "K2ABC",
            "20m",
            "FT8",
            None,
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        ) {
            assert!(!c.tags.contains(&NeedTag::NewGrid));
        }
    }

    /// The operator's ruling (2026-07-22): working a station on 20 m does NOT count
    /// as worked for a 2 m chain — "Not on 2m it's a different band." Grids are
    /// awarded per band (VUCC), and a 2 m grid is a far rarer achievement than the
    /// same square on HF, so it must still light up the board.
    #[test]
    fn a_grid_worked_on_hf_is_new_again_on_2m() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", Some("FN31pr"), None, false); // FN31 worked on 20m ONLY

        // 2 m: FN31 has never been worked THERE → NewGrid must fire.
        let two = score(
            "K1ABC",
            "2m",
            "FT8",
            Some("FN31"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .expect("a 2m grid never worked on 2m is a need");
        assert!(
            two.tags.contains(&NeedTag::NewGrid),
            "FN31 worked on 20m only → still new on 2m: {:?}",
            two.tags
        );

        // …and the converse, or this only proves half of it: back on 20 m, where
        // FN31 IS worked, the same square must NOT tag.
        let twenty = score(
            "K1ABC",
            "20m",
            "FT8",
            Some("FN31"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        );
        assert!(
            twenty.is_none_or(|a| !a.tags.contains(&NeedTag::NewGrid)),
            "FN31 IS worked on 20m → no NewGrid there"
        );
    }

    /// The headline is the only part of this the operator actually READS — it is the toast
    /// text and the board row. When these needs became per-band, three headlines kept
    /// all-time wording ("New grid — FN31") while NewBand and NewMode had always named the
    /// band. I changed them and all 300 tests stayed green, so the operator-facing string
    /// was unprotected. Pinned now, because a wrong headline is a wrong claim about the
    /// log: it invites chasing a square already sitting there from 20 m.
    #[test]
    fn a_per_band_headline_names_the_band_it_is_judged_against() {
        let mut n = LogNeeds::new();
        // Satisfy the entity ON 2 M so the higher tiers (NewEntity 100, NewBand, NewZone 70)
        // stay quiet and NewGrid actually reaches the headline. Confirmed, or Confirm tags.
        n.add("W1AW", "2m", "FT8", Some("FN20xx"), None, true);

        let a = score(
            "K1ABC",
            "2m",
            "FT8",
            Some("FN31"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .expect("FN31 has never been worked on 2m");
        assert_eq!(
            a.tags.first(),
            Some(&NeedTag::NewGrid),
            "test setup drifted — this must exercise the NewGrid headline: {:?}",
            a.tags
        );
        assert!(
            a.headline.contains("2m"),
            "a per-band need must say WHICH band or it reads as all-time: {:?}",
            a.headline
        );

        // The converse, and the more important half: NewEntity is genuinely all-time
        // (NeedKind::Atno), so it must NOT acquire a band. Without this guard, a future
        // "add the band everywhere" sweep would quietly demote an ATNO — the single most
        // important row the board can show — into something that reads like a band-slot.
        let empty = LogNeeds::new();
        let atno = score(
            "K1ABC",
            "20m",
            "FT8",
            None,
            None,
            &empty,
            empty.worked_zones(),
            empty.worked_grids(),
            &HashSet::new(),
        )
        .expect("an empty log needs everything");
        assert_eq!(
            atno.tags.first(),
            Some(&NeedTag::NewEntity),
            "{:?}",
            atno.tags
        );
        assert!(
            !atno.headline.contains("20m"),
            "an ATNO is all-time and must not be band-qualified: {:?}",
            atno.headline
        );
    }

    /// Same rule beyond grids: a US state (WAS) is a per-band slot too, so a state
    /// worked on 20 m is still needed on 2 m — and still satisfied on 20 m.
    #[test]
    fn an_unparseable_band_is_treated_as_needed_not_worked() {
        // The band string comes from decodes and spot feeds, so a form Band::from_band_token
        // does not know is reachable. When that happens the choice is between a spurious
        // alert and a silently swallowed need; we take the alert.
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", Some("FN31pr"), None, false);

        let odd = score(
            "K1ABC",
            "banana", // not a band token
            "FT8",
            Some("FN31"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        );
        assert!(
            odd.is_some_and(|a| a.tags.contains(&NeedTag::NewGrid)),
            "an unrecognised band must fall to NEEDED — a swallowed need is worse than a \
             dismissable alert"
        );
    }

    #[test]
    fn a_state_worked_on_hf_is_new_again_on_2m() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, Some("CT"), true); // CT worked on 20m ONLY

        let two = score(
            "W1XZ",
            "2m",
            "SSB",
            None,
            Some("CT"),
            &n,
            n.worked_zones(),
            n.worked_grids(),
            n.worked_states(),
        )
        .expect("a state never worked on 2m is a need");
        assert!(
            two.tags.contains(&NeedTag::NewState),
            "CT worked on 20m only → still new on 2m: {:?}",
            two.tags
        );

        let twenty = score(
            "W1XZ",
            "20m",
            "SSB",
            None,
            Some("CT"),
            &n,
            n.worked_zones(),
            n.worked_grids(),
            n.worked_states(),
        );
        assert!(
            twenty.is_none_or(|a| !a.tags.contains(&NeedTag::NewState)),
            "CT IS worked on 20m → no NewState there"
        );
    }

    #[test]
    fn a_worked_but_unconfirmed_zone_raises_a_confirm_row() {
        // You worked CQ zone 5 on 20 m once but never got the QSL/LoTW match; a new zone-5
        // station on 20 m is a confirmation opportunity, and Nexus shows it for every
        // multiplier (previously a worked zone was just dropped).
        let mut needs = LogNeeds::new();
        needs.add("W1AW", "20m", "CW", None, None, true); // USA/zone5/20m CW worked+CONFIRMED → entity satisfied
        let worked_zones: HashSet<(u8, Band)> = HashSet::from([(5, Band::B20)]);
        let eg: HashSet<(String, Band)> = HashSet::new();
        let es: HashSet<(String, Band)> = HashSet::new();
        // Zone worked on 20 m but NOT confirmed.
        let unconfirmed = HashSet::new();
        let a = score_slots(
            "W1XZ",
            "20m",
            "CW",
            None,
            None,
            &needs,
            &AwardSlots {
                worked_zones: &worked_zones,
                confirmed_zones: &unconfirmed,
                worked_grids: &eg,
                confirmed_grids: &eg,
                worked_states: &es,
                confirmed_states: &es,
                worked_iota: &NO_IOTA,
                confirmed_iota: &NO_IOTA,
            },
        )
        .expect("a worked-but-unconfirmed zone is a confirmation opportunity");
        assert_eq!(
            a.tags,
            vec![NeedTag::Confirm],
            "just the zone Confirm: {:?}",
            a.tags
        );

        // Once the zone is confirmed on this band, the same station raises nothing.
        assert!(
            score_slots(
                "W1XZ",
                "20m",
                "CW",
                None,
                None,
                &needs,
                &AwardSlots {
                    worked_zones: &worked_zones,
                    confirmed_zones: &worked_zones,
                    worked_grids: &eg,
                    confirmed_grids: &eg,
                    worked_states: &es,
                    confirmed_states: &es,
                    worked_iota: &NO_IOTA,
                    confirmed_iota: &NO_IOTA,
                },
            )
            .is_none(),
            "zone confirmed on this band → nothing to alert"
        );
    }

    #[test]
    fn confirm_is_not_duplicated_when_dxcc_and_a_zone_both_need_confirming() {
        let mut needs = LogNeeds::new();
        needs.add("W1AW", "20m", "CW", None, None, false); // USA worked but UNCONFIRMED → DXCC Confirm
        let worked_zones: HashSet<(u8, Band)> = HashSet::from([(5, Band::B20)]);
        let unconfirmed = HashSet::new();
        let eg: HashSet<(String, Band)> = HashSet::new();
        let es: HashSet<(String, Band)> = HashSet::new();
        let a = score_slots(
            "W1XZ",
            "20m",
            "CW",
            None,
            None,
            &needs,
            &AwardSlots {
                worked_zones: &worked_zones,
                confirmed_zones: &unconfirmed,
                worked_grids: &eg,
                confirmed_grids: &eg,
                worked_states: &es,
                confirmed_states: &es,
                worked_iota: &NO_IOTA,
                confirmed_iota: &NO_IOTA,
            },
        )
        .unwrap();
        assert_eq!(
            a.tags.iter().filter(|t| **t == NeedTag::Confirm).count(),
            1,
            "one Confirm pill even though DXCC and the zone both need confirming: {:?}",
            a.tags
        );
    }

    /// A grid worked only on 20 m is still a new grid on 70 cm — silencing an IC-9700
    /// operator's UHF grids would be the opposite of the fix. (70 cm was unmodelled when this
    /// was written and failed open; it is modelled now and still alerts, because the square
    /// is genuinely unworked there.)
    #[test]
    fn an_unmodelled_band_still_alerts_rather_than_going_silent() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", Some("FN31"), None, true);
        let a = score(
            "K1ABC",
            "70cm",
            "FT8",
            Some("FN31"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        )
        .expect("70cm is still a chase, not a silent band");
        assert!(a.tags.contains(&NeedTag::NewGrid), "{:?}", a.tags);
    }

    /// 70 cm, 33 cm and 23 cm are modelled bands now, so a grid already worked ON the band is
    /// not a new grid there — it used to fail open and nag for a square the log already holds —
    /// while the same grid heard on another UHF band is still new. ARRL keeps no DXCC award on
    /// these bands, so being heard there never claims a new DXCC band either.
    #[test]
    fn a_grid_worked_on_a_uhf_band_is_not_new_there() {
        for band in ["70cm", "33cm", "23cm"] {
            let mut n = LogNeeds::new();
            n.add("W1AW", "20m", "FT8", None, None, true);
            n.add("K1XYZ", band, "FT8", Some("FN31"), None, true);
            let tags = |heard_on: &str| {
                score(
                    "K1ABC",
                    heard_on,
                    "FT8",
                    Some("FN31"),
                    None,
                    &n,
                    n.worked_zones(),
                    n.worked_grids(),
                    &HashSet::new(),
                )
                .map(|a| a.tags)
                .unwrap_or_default()
            };
            let here = tags(band);
            assert!(
                !here.contains(&NeedTag::NewGrid),
                "FN31 is worked on {band}, so it is not a new grid there: {here:?}"
            );
            assert!(
                !here.contains(&NeedTag::NewBand),
                "no DXCC band award on {band}: {here:?}"
            );
            let other = if band == "23cm" { "70cm" } else { "23cm" };
            assert!(
                tags(other).contains(&NeedTag::NewGrid),
                "FN31 worked on {band} is still new on {other}"
            );
        }
    }

    /// A 6 m grid the Fred Fish Memorial Award still needs is a need, and the row says so; the
    /// same square on 2 m, or a 6 m square outside the 48 states, is a plain new grid.
    #[test]
    fn a_needed_ffma_square_on_6m_names_the_award() {
        // The entity, zone and mode are worked and confirmed on both bands, so the grid is
        // the row's only need and leads it.
        let mut n = LogNeeds::new();
        for band in ["6m", "2m"] {
            n.add("W1AW", band, "FT8", Some("FN42"), None, true);
        }
        let headline = |band: &str, grid: &str| {
            score(
                "K1ABC",
                band,
                "FT8",
                Some(grid),
                None,
                &n,
                n.worked_zones(),
                n.worked_grids(),
                &HashSet::new(),
            )
            .filter(|a| a.tags.contains(&NeedTag::NewGrid))
            .map(|a| a.headline)
            .unwrap_or_default()
        };
        let six = headline("6m", "FN31");
        assert!(six.contains("FN31") && six.contains("FFMA"), "{six}");
        let two = headline("2m", "FN31");
        assert!(two.contains("FN31") && !two.contains("FFMA"), "{two}");
        let outside = headline("6m", "BL11");
        assert!(
            outside.contains("BL11") && !outside.contains("FFMA"),
            "{outside}"
        );
    }

    /// …and the OTHER `None`, which until now shared its arm: an ABSENT band. Off the ham
    /// bands — WWV, a shortwave broadcaster, the gap between two band edges — the live band
    /// label is `""`. That is not "a band we cannot model", it is "no band claim at all", and
    /// the two must not answer the same way. Fail-open is honest for 70 cm ("we cannot prove
    /// this is worked, so say so"); here it is a fabricated claim, and it fires on every
    /// station in the roster at once (operator ruling 2026-08-13: listening off the bands is
    /// first-class, so the board must not fill with needs the operator cannot act on).
    #[test]
    fn an_absent_band_says_nothing_rather_than_claiming_a_need() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "FT8", Some("FN31"), None, true);
        let a = score(
            "K1ABC",
            "", // the dial is off the bands
            "FT8",
            Some("FN31"),
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &HashSet::new(),
        );
        let tags = a.map(|a| a.tags).unwrap_or_default();
        assert!(
            !tags.contains(&NeedTag::NewGrid),
            "a grid need is a per-BAND claim; with no band there is no slot to be new in: {tags:?}"
        );
        assert!(
            !tags.contains(&NeedTag::NewZone),
            "same for the zone need: {tags:?}"
        );
    }

    /// The log and the air must canonicalize a band identically: a contact logged on
    /// the band plan's FM channel token ("2m-fm") satisfies the same 2 m slot a
    /// decode heard on that channel asks about. Without the shared
    /// [`Band::from_band_token`] parse, every 2 m FM decode would alert forever.
    #[test]
    fn an_fm_channel_token_is_the_same_band_as_its_label() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "2m-fm", "FM", Some("FN31"), None, false);
        for heard_band in ["2m", "2m-fm", "2M"] {
            let a = score(
                "K1ABC",
                heard_band,
                "FM",
                Some("FN31"),
                None,
                &n,
                n.worked_zones(),
                n.worked_grids(),
                &HashSet::new(),
            );
            assert!(
                a.is_none_or(|x| !x.tags.contains(&NeedTag::NewGrid)),
                "FN31 worked on the 2m FM channel → not new when heard on {heard_band}"
            );
        }
    }

    fn ota(
        program: &str,
        reference: &str,
        activator: &str,
        freq_khz: f64,
        mode: &str,
    ) -> crate::pota::OtaSpot {
        crate::pota::OtaSpot {
            program: program.into(),
            reference: reference.into(),
            name: "Test Park".into(),
            activator: activator.into(),
            freq_khz,
            mode: mode.into(),
            spotter: None,
            comment: None,
            grid: None,
            lat: None,
            lon: None,
            spot_time_unix: Some(1_780_000_000),
            states: Vec::new(),
        }
    }

    /// THE LIVE ROW, end to end (2026-09-23). POTA's feed carried an activator typed with an
    /// emoji after the call. It parsed, then crashed the country lookup inside
    /// `activation_alert` on every Needed-board read while the spot was up — the whole board,
    /// not just this row. It is a US station at a US park, and scores as one.
    #[test]
    fn a_pota_activator_with_an_emoji_scores_as_its_call() {
        let spots = crate::pota::parse_pota_spots(
            r#"[{"activator":"KK4JAB ☕️","reference":"US-7615","frequency":"14236.5",
                "mode":"SSB","spotter":"KK4JAB ☕️"}]"#,
        );
        assert_eq!(spots.len(), 1, "control: the feed row parses");
        let needs = LogNeeds::new();
        let a = activation_alert(
            &spots[0],
            &needs,
            &slots(needs.worked_zones(), needs.worked_grids(), &HashSet::new()),
            true,
            true,
        )
        .expect("an active park is a row");
        assert_eq!(a.entity, "United States");
        assert!(a.tags.contains(&NeedTag::NewEntity), "{:?}", a.tags);
    }

    /// The same lookup sits under the cluster locality gate, which the feed thread asks for
    /// every spotter while it holds the spot buffer. A spotter carrying a non-ASCII character is
    /// placed exactly where its call is.
    #[test]
    fn a_spotter_with_a_non_ascii_character_is_placed_like_its_call() {
        assert!(
            spotter_origin("KK4JAB").is_some(),
            "control: the call places"
        );
        assert_eq!(spotter_origin("KK4JAB☕️"), spotter_origin("KK4JAB"));
        assert_eq!(
            hf_admit_spotters(&["KK4JAB☕️"], "KD9TAW"),
            Some(vec!["KK4JAB☕️"])
        );
    }

    #[test]
    fn activation_alert_merges_a_dx_award_with_the_program_tag() {
        // A park that IS also a new one keeps the award tier + gains the program chip.
        let needs = LogNeeds::new(); // empty log → every entity is ATNO
        let a = activation_alert(
            &ota("POTA", "K-1234", "K1ABC", 14_250.0, "SSB"),
            &needs,
            &slots(needs.worked_zones(), needs.worked_grids(), &HashSet::new()),
            true,
            true,
        )
        .unwrap();
        assert!(
            a.tags.contains(&NeedTag::NewEntity),
            "still a new one: {:?}",
            a.tags
        );
        assert!(
            a.tags.contains(&NeedTag::Pota),
            "carries the POTA chip: {:?}",
            a.tags
        );
        assert_eq!(
            a.priority, 100,
            "award tier drives priority, not the program floor"
        );
        assert_eq!(a.mode, "Phone"); // SSB → Phone (structured OTA mode field)
        assert!(
            a.headline.contains("POTA K-1234"),
            "reference in headline: {}",
            a.headline
        );
        assert_eq!(a.freq_mhz, Some(14.25));
    }

    #[test]
    fn activation_alert_surfaces_a_domestic_park_with_no_dx_award() {
        // Option A: an active park is a chase opportunity even when it advances NO DX award.
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true); // USA/20m/Phone + CQ zone 5 worked & confirmed
        let a = activation_alert(
            &ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB"),
            &n,
            &slots(n.worked_zones(), n.worked_grids(), &HashSet::new()),
            true,
            true,
        )
        .unwrap();
        assert_eq!(
            a.tags,
            vec![NeedTag::NewPark, NeedTag::Pota],
            "no DX award left → the park itself is the need, plus the program chip"
        );
        assert_eq!(
            a.priority, 20,
            "bare-activation floor: above Confirm, below awards"
        );
        assert!(
            a.headline.contains("POTA K-1234"),
            "names the park: {}",
            a.headline
        );
    }

    #[test]
    fn activation_alert_reads_sota_cw_and_rejects_off_band() {
        let needs = LogNeeds::new();
        let s = activation_alert(
            &ota("SOTA", "VK3/VN-012", "VK3KR", 7_033.0, "CW"),
            &needs,
            &slots(needs.worked_zones(), needs.worked_grids(), &HashSet::new()),
            true,
            true,
        )
        .unwrap();
        assert!(s.tags.contains(&NeedTag::Sota), "SOTA chip: {:?}", s.tags);
        assert_eq!(s.mode, "CW");
        // A WWFF activation is WWFF's, never filed as a POTA park: its own chip, its own
        // programme on the row's park (what a Work from the board hunts with) and headline.
        let w = activation_alert(
            &ota("WWFF", "KFF-1234", "K1ABC", 14_244.0, "SSB"),
            &needs,
            &slots(needs.worked_zones(), needs.worked_grids(), &HashSet::new()),
            true,
            true,
        )
        .unwrap();
        assert!(w.tags.contains(&NeedTag::Wwff), "WWFF chip: {:?}", w.tags);
        assert!(!w.tags.contains(&NeedTag::Pota), "{:?}", w.tags);
        assert_eq!(
            w.park,
            Some(ParkRef {
                program: "WWFF".into(),
                reference: "KFF-1234".into()
            })
        );
        assert!(w.headline.contains("WWFF KFF-1234"), "{}", w.headline);
        // 2.5 MHz is off the amateur band plan → no alert (never a bogus row).
        assert!(activation_alert(
            &ota("POTA", "K-1", "K1ABC", 2_500.0, "SSB"),
            &needs,
            &slots(needs.worked_zones(), needs.worked_grids(), &HashSet::new()),
            true,
            true,
        )
        .is_none());
    }

    /// Every feed token judged as a mode of its own is one the activator classifier classes by its
    /// spelling, in the class that mode is logged in. A token it placed by frequency instead would
    /// give one station a row labelled Phone and a need for a digital mode.
    #[test]
    fn a_mode_the_feed_names_is_classed_by_its_spelling_not_its_frequency() {
        let mut named = 0;
        for token in [
            "CW",
            "SSB",
            "USB",
            "LSB",
            "PHONE",
            "PH",
            "AM",
            "FM",
            "DV",
            "FT8",
            "FT4",
            "FT2",
            "TEMPOFAST",
            "TEMPODEEP",
            "FT1",
            "DX1",
            "RTTY",
            "PSK",
            "PSK31",
            "PSK63",
            "PSK125",
            "QPSK31",
            "BPSK31",
            "JT65",
            "JT9",
            "JS8",
            "JTTY",
            "MFSK",
            "MSK144",
            "OLIVIA",
            "DATA",
            "DIGI",
            "SSTV",
            "Q65",
            "FST4",
            "WSPR",
            "OTHER",
            "",
            "tempofast",
            " ft8 ",
        ] {
            let Some(key) = feed_mode(token) else {
                continue;
            };
            named += 1;
            let class = ModeClass::from_adif(&key);
            // A CW, a phone and a data frequency: the class must not move with any of them.
            for mhz in [14.025, 14.250, 14.074] {
                assert_eq!(
                    ota_mode_class(token, mhz, "W1AW"),
                    class,
                    "{token:?} at {mhz}"
                );
            }
        }
        assert_eq!(
            named, 27,
            "control: the tokens the feed names were all reached"
        );
    }

    // ── Park-level worked state: which activation is still worth working ────────────────
    //
    // The operator's report, 2026-09-15: the roster's Hide worked threw away a call he had
    // worked before while it was activating a DIFFERENT park. `worked` means "this callsign
    // is in the logbook" — ever, not per band, not per park — and until now nothing anywhere
    // asked the park-level question at all, so the board could only answer it by shouting
    // about every activation unconditionally.

    /// Noon UTC on three consecutive days, so a day boundary is never a rounding artefact.
    const DAY1: u64 = 1_780_012_800; // 2026-06-09 12:00 UTC
    const DAY2: u64 = DAY1 + 86_400;
    const DAY3: u64 = DAY2 + 86_400;

    fn hunted(rows: &[(&str, &str, u64)]) -> HuntedActivations {
        HuntedActivations::from_log(
            rows.iter()
                .map(|(r, c, t)| (r.to_string(), c.to_string(), *t)),
        )
    }

    #[test]
    fn a_park_worked_yesterday_is_a_fresh_opportunity_today() {
        let h = hunted(&[("US-0001", "K1ABC", DAY1)]);
        // The CONTROL: on the day it was worked, that park is not needed from that activator.
        assert!(
            !h.needed("US-0001", "K1ABC", DAY1 as i64),
            "same reference, same activator, same UTC day — already hunted in this activation"
        );
        // The claim: a later day is a new activation, so it is an opportunity again.
        assert!(h.needed("US-0001", "K1ABC", DAY2 as i64));
        assert!(h.needed("US-0001", "K1ABC", DAY3 as i64));
    }

    #[test]
    fn the_same_call_at_a_different_park_today_is_needed() {
        // Worked yesterday at park A; today they are at park B. The defect in one assertion.
        let h = hunted(&[("US-0001", "K1ABC", DAY1)]);
        assert!(h.needed("US-0002", "K1ABC", DAY2 as i64));
        // …and still needed even on the SAME day, because the park is what is hunted.
        assert!(h.needed("US-0002", "K1ABC", DAY1 as i64));
    }

    #[test]
    fn two_activators_at_one_park_on_one_day_are_two_activations() {
        // The mirror of `Logbook::activations`, which keys the activator side on the callsign
        // too: one park, one day, two operators = two visits and two contacts to be had.
        let h = hunted(&[("US-0001", "K1ABC", DAY1)]);
        assert!(!h.needed("US-0001", "K1ABC", DAY1 as i64));
        assert!(h.needed("US-0001", "W2XYZ", DAY1 as i64));
    }

    #[test]
    fn the_activation_boundary_is_utc_midnight_not_a_rolling_day() {
        // POTA credits a park on a Zulu day, and the activation EXPORT already slices on
        // `[day, day + 86_400)` so an activation through midnight becomes two. The hunter
        // side must use the same calendar or the two halves of the app disagree.
        let midnight = DAY2 - DAY2 % 86_400;
        let h = hunted(&[("US-0001", "K1ABC", midnight - 120)]); // 23:58 the day before
        assert!(
            !h.needed("US-0001", "K1ABC", (midnight - 1) as i64),
            "23:59:59 is still that activation"
        );
        assert!(
            h.needed("US-0001", "K1ABC", midnight as i64),
            "00:00:00 starts a new one — the export would file it as a second activation"
        );
    }

    #[test]
    fn references_and_calls_normalize_and_junk_rows_are_dropped() {
        let h = hunted(&[
            ("  us-0001 ", " k1abc ", DAY1),
            ("", "K9ZZZ", DAY1),   // no reference
            ("US-0009", "", DAY1), // no activator
        ]);
        assert!(!h.needed("US-0001", "K1ABC", DAY1 as i64));
        assert!(!h.needed(" us-0001", "k1abc ", DAY1 as i64));
        // The junk rows indexed nothing, so they suppress nothing.
        assert!(h.needed("US-0009", "K9ZZZ", DAY1 as i64));
        // An empty index needs everything — a newcomer's board is not silent.
        assert!(HuntedActivations::default().needed("US-0001", "K1ABC", DAY1 as i64));
    }

    #[test]
    fn a_needed_park_is_a_real_need_and_a_worked_one_is_only_a_label() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true); // no DX award left on this slot
        let no_states = HashSet::new();
        let slots = slots(n.worked_zones(), n.worked_grids(), &no_states);
        let spot = ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB");

        let need = activation_alert(&spot, &n, &slots, true, true).unwrap();
        assert_eq!(
            need.tags,
            vec![NeedTag::NewPark, NeedTag::Pota],
            "the need leads, the programme label follows"
        );
        assert_eq!(need.priority, 20, "the activation floor still applies");

        let worked = activation_alert(&spot, &n, &slots, false, true).unwrap();
        assert_eq!(
            worked.tags,
            vec![NeedTag::Pota],
            "already worked in this activation → a label and nothing to gain"
        );
        assert_eq!(
            worked.priority, 0,
            "no need, no floor — it stops competing with real needs"
        );
        // Still a row, so the POTA filter and the activity badge keep something to show.
        assert!(worked.headline.contains("POTA K-1234"));
    }

    #[test]
    fn a_worked_park_keeps_the_dx_award_it_independently_satisfies() {
        // The park being worked today says nothing about the DXCC slot. A new one is a new
        // one, and losing its tier because a park repeat rode the same row would be the old
        // "two views, opposite answers" bug wearing the other hat.
        let n = LogNeeds::new(); // empty log → ATNO
        let no_states = HashSet::new();
        let slots = slots(n.worked_zones(), n.worked_grids(), &no_states);
        let a = activation_alert(
            &ota("POTA", "K-1234", "K1ABC", 14_250.0, "SSB"),
            &n,
            &slots,
            false,
            true,
        )
        .unwrap();
        assert!(a.tags.contains(&NeedTag::NewEntity));
        assert!(!a.tags.contains(&NeedTag::NewPark));
        assert_eq!(a.priority, 100);
    }

    #[test]
    fn a_summit_gets_the_same_treatment_as_a_park() {
        // SOTA shares `Ota::their_ref` with POTA (only the programme tag differs), so the
        // index and the need come out of the same code with no SOTA-specific branch.
        let h = hunted(&[("W7A/MN-001", "VK3KR", DAY1)]);
        assert!(!h.needed("W7A/MN-001", "VK3KR", DAY1 as i64));
        assert!(h.needed("W7A/MN-001", "VK3KR", DAY2 as i64));

        let n = LogNeeds::new();
        let no_states = HashSet::new();
        let slots = slots(n.worked_zones(), n.worked_grids(), &no_states);
        let a = activation_alert(
            &ota("SOTA", "VK3/VN-012", "VK3KR", 7_033.0, "CW"),
            &n,
            &slots,
            true,
            true,
        )
        .unwrap();
        assert!(a.tags.contains(&NeedTag::NewPark), "{:?}", a.tags);
        assert!(a.tags.contains(&NeedTag::Sota), "{:?}", a.tags);
    }

    #[test]
    fn an_activation_row_names_the_park_it_is_an_activation_of() {
        // Work on the Needed board has to be able to tag the hunt, and the board's row is all it
        // has: nothing downstream of here knows which park a callsign is at.
        let n = LogNeeds::new();
        let no_states = HashSet::new();
        let slots = slots(n.worked_zones(), n.worked_grids(), &no_states);
        let park = activation_alert(
            &ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB"),
            &n,
            &slots,
            true,
            true,
        )
        .unwrap();
        assert_eq!(
            park.park,
            Some(ParkRef {
                program: "POTA".into(),
                reference: "K-1234".into()
            })
        );
        // A summit names its own programme, because the hunt target is set with it.
        let summit = activation_alert(
            &ota("SOTA", "VK3/VN-012", "VK3KR", 7_033.0, "CW"),
            &n,
            &slots,
            true,
            true,
        )
        .unwrap();
        assert_eq!(
            summit.park.as_ref().map(|p| p.program.as_str()),
            Some("SOTA")
        );
        assert_eq!(
            summit.park.as_ref().map(|p| p.reference.as_str()),
            Some("VK3/VN-012")
        );
        // An activation ALREADY hunted today still names its park: the row is still a row, and
        // working it again is still a contact at that park.
        let worked = activation_alert(
            &ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB"),
            &n,
            &slots,
            false,
            true,
        )
        .unwrap();
        assert!(worked.park.is_some());
        // CONTROL: an ordinary award row names no activation, so Work tags nothing.
        let dx = score(
            "W1ABC",
            "20m",
            "SSB",
            None,
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &no_states,
        )
        .unwrap();
        assert_eq!(dx.park, None);
    }

    #[test]
    fn a_two_fer_reference_hunts_both_parks() {
        // A two-fer is one QSO at a site where two park boundaries overlap, and POTA credits it
        // to EACH park. The log carries both references in the one field ("US-0001,US-0002" —
        // the shape the activator export already splits), so indexed whole the pair matched
        // neither park and both activations stayed on offer after the contact was logged.
        let h = hunted(&[("US-0001,US-0002", "K1ABC", DAY1)]);
        assert!(!h.needed("US-0001", "K1ABC", DAY1 as i64), "the first park");
        assert!(
            !h.needed("US-0002", "K1ABC", DAY1 as i64),
            "…and the second"
        );
        // CONTROL: a park outside the pair is still needed, so this is a split, not a wildcard.
        assert!(h.needed("US-0003", "K1ABC", DAY1 as i64));
        // Semicolons and stray space read the same way the activator side reads them.
        let h = hunted(&[(" us-0001 ; US-0002 ,", "K1ABC", DAY1)]);
        assert!(!h.needed("US-0001", "K1ABC", DAY1 as i64));
        assert!(!h.needed("US-0002", "K1ABC", DAY1 as i64));
    }

    #[test]
    fn a_park_need_never_outranks_a_dx_award_and_always_outranks_a_confirmation() {
        assert_eq!(NeedTag::NewPark.tier(), OTA_ACTIVATION_PRIORITY);
        assert!(NeedTag::NewPark.tier() > NeedTag::Confirm.tier());
        assert!(NeedTag::NewPark.tier() < NeedTag::NewMode.tier());
    }

    /// ⭐ A PARK STILL TO BE WORKED LEADS A CONFIRMATION ON ITS ROW (operator, 2026-10-04, "New park
    /// wins": "The needed-park color shows on the strip, the band map and the decode list alike.").
    /// The row's first need picks the colour of the station's tick on the band strip and the band
    /// map, while the decode list ranks the same tags by its own precedence, park over confirmation.
    /// Appended after a Confirm, the park lost the first two views and won the third. Only that pair
    /// changes places: an award above the park still leads it, a row without a park need or without
    /// a confirmation reads as it did, and no priority moves.
    #[test]
    fn a_park_still_to_be_worked_leads_a_confirmation_on_its_row() {
        // USA worked on 20 m phone and never confirmed: a US activator on 20 m phone is a
        // confirmation opportunity, and on 20 m CW a new mode whose zone is still to confirm.
        let mut unconfirmed = LogNeeds::new();
        unconfirmed.add("W1AW", "20m", "SSB", None, None, false);
        let empty = LogNeeds::new(); // every entity a new one
        let phone = ota("POTA", "K-1234", "W1ABC", 14_250.0, "SSB");
        let cw = ota("POTA", "K-1234", "W1ABC", 14_030.0, "CW");
        let cases = [
            (
                "a confirmation at a park still to be worked",
                &unconfirmed,
                &phone,
                true,
                vec![NeedTag::NewPark, NeedTag::Confirm, NeedTag::Pota],
                20,
            ),
            (
                "a new mode and a confirmation at a park still to be worked",
                &unconfirmed,
                &cw,
                true,
                vec![
                    NeedTag::NewMode,
                    NeedTag::NewPark,
                    NeedTag::Confirm,
                    NeedTag::Pota,
                ],
                30,
            ),
            (
                "a confirmation at a park already worked today",
                &unconfirmed,
                &phone,
                false,
                vec![NeedTag::Confirm, NeedTag::Pota],
                10,
            ),
            (
                "a new one at a park still to be worked",
                &empty,
                &phone,
                true,
                vec![
                    NeedTag::NewEntity,
                    NeedTag::NewZone,
                    NeedTag::NewPark,
                    NeedTag::Pota,
                ],
                100,
            ),
        ];
        let wrong: Vec<String> = cases
            .iter()
            .filter_map(|(name, needs, spot, park_needed, tags, priority)| {
                let a = activation_alert(spot, *needs, &needs.slots(), *park_needed, true).unwrap();
                (a.tags != *tags || a.priority != *priority).then(|| {
                    format!(
                        "{name}: {:?} at {}, want {tags:?} at {priority}",
                        a.tags, a.priority
                    )
                })
            })
            .collect();
        assert_eq!(wrong, Vec::<String>::new());
    }

    /// What [`add_park_need`] moves and what it leaves: the park goes in just ahead of a Confirm and
    /// nowhere else, so a row without one reads exactly as it did when the park was appended.
    #[test]
    fn the_park_need_passes_a_confirmation_and_nothing_else() {
        use NeedTag::{Confirm, Dxped, NewEntity, NewMode, NewPark, Wanted};
        let cases: [(Vec<NeedTag>, Vec<NeedTag>); 8] = [
            (vec![], vec![NewPark]),
            (vec![Confirm], vec![NewPark, Confirm]),
            (vec![NewMode, Confirm], vec![NewMode, NewPark, Confirm]),
            (vec![Wanted, Confirm], vec![Wanted, NewPark, Confirm]),
            // No confirmation on the row: appended, as before, after a DXpedition label too.
            (vec![NewEntity], vec![NewEntity, NewPark]),
            (vec![NewEntity, Dxped], vec![NewEntity, Dxped, NewPark]),
            // The label follows the Confirm, so the park passes it with the Confirm.
            (vec![Confirm, Dxped], vec![NewPark, Confirm, Dxped]),
            // Already there: left alone, wherever it is.
            (vec![Confirm, NewPark], vec![Confirm, NewPark]),
        ];
        let wrong: Vec<String> = cases
            .iter()
            .filter_map(|(row, want)| {
                let mut got = row.clone();
                add_park_need(&mut got);
                (got != *want).then(|| format!("{row:?} became {got:?}, want {want:?}"))
            })
            .collect();
        assert_eq!(wrong, Vec::<String>::new());
    }

    /// ⭐ AN ACTIVATOR IN A STATE THE LOG STILL NEEDS IS A NEW STATE ON THE NEEDED BOARD (operator,
    /// 2026-10-06), as the POTA/SOTA board already lights it. The feed's row is scored in the state
    /// its park or summit is in, by the rule Band Activity's rows are scored by: per band, and a park
    /// on a state line counts when either of its states is needed. The activator holds a New
    /// England call throughout, because where they are is the park's state, not the licence's.
    #[test]
    fn an_activator_in_a_state_the_log_still_needs_is_a_new_state_on_that_band() {
        use NeedTag::{Confirm, NewPark, NewState, Pota, Sota};
        let mut n = LogNeeds::new();
        // The United States and the activator's zone, worked and confirmed on both bands in both
        // modes, so a state is the one award left to win.
        for (band, mode) in [("20m", "SSB"), ("40m", "SSB"), ("20m", "CW"), ("40m", "CW")] {
            n.add("W1AW", band, mode, None, None, true);
        }
        n.add("K0ND", "40m", "SSB", None, Some("ND"), true);
        n.add("K7MT", "20m", "SSB", None, Some("MT"), true);
        n.add("W7AZ", "40m", "CW", None, Some("AZ"), true);
        n.add("K7WY", "20m", "SSB", None, Some("WY"), false);
        let at = |program: &str, reference: &str, khz: f64, mode: &str, states: &[&str]| {
            let mut spot = ota(program, reference, "W1ABC", khz, mode);
            spot.states = states.iter().map(|s| s.to_string()).collect();
            spot
        };
        let cases = [
            (
                "a park in North Dakota, never worked on 20 m",
                at("POTA", "US-0065", 14_250.0, "SSB", &["US-ND"]),
                vec![NewState, NewPark, Pota],
                60,
                Some("New state — ND on 20m"),
            ),
            (
                "the same park on 40 m, where North Dakota is worked",
                at("POTA", "US-0065", 7_250.0, "SSB", &["US-ND"]),
                vec![NewPark, Pota],
                20,
                None,
            ),
            (
                "a summit in Arizona, never worked on 20 m",
                at("SOTA", "W7A/MN-001", 14_062.0, "CW", &["US-AZ"]),
                vec![NewState, NewPark, Sota],
                60,
                Some("New state — AZ on 20m"),
            ),
            (
                "the same summit on 40 m, where Arizona is worked",
                at("SOTA", "W7A/MN-001", 7_062.0, "CW", &["US-AZ"]),
                vec![NewPark, Sota],
                20,
                None,
            ),
            (
                "a park on the Montana line on 20 m, where Montana is worked and North Dakota is not",
                at("POTA", "US-0823", 14_250.0, "SSB", &["US-MT", "US-ND"]),
                vec![NewState, NewPark, Pota],
                60,
                Some("New state — ND on 20m"),
            ),
            (
                "the same park on 40 m, where North Dakota is worked and Montana is not",
                at("POTA", "US-0823", 7_250.0, "SSB", &["US-MT", "US-ND"]),
                vec![NewState, NewPark, Pota],
                60,
                Some("New state — MT on 40m"),
            ),
            (
                "a park in Ontario, which is no US state",
                at("POTA", "CA-0001", 14_250.0, "SSB", &["CA-ON"]),
                vec![NewPark, Pota],
                20,
                None,
            ),
            (
                "a park in Wyoming, worked on 20 m and not confirmed",
                at("POTA", "US-0001", 14_250.0, "SSB", &["US-WY"]),
                vec![NewPark, Confirm, Pota],
                20,
                Some("Confirm — United States"),
            ),
        ];
        let wrong: Vec<String> = cases
            .iter()
            .filter_map(|(name, spot, tags, priority, headline)| {
                let a = activation_alert(spot, &n, &n.slots(), true, true).unwrap();
                let named = headline.is_none_or(|h| a.headline.starts_with(h));
                // The row is scored in the park's or summit's state whenever it is in a US one.
                let from = spot
                    .states
                    .iter()
                    .any(|s| s.starts_with("US-"))
                    .then_some(StateSource::Park);
                let placed = a.state_from == from;
                (a.tags != *tags || a.priority != *priority || !named || !placed).then(|| {
                    format!(
                        "{name}: {:?} at {}, {:?}, state from {:?}; \
                         want {tags:?} at {priority}, {headline:?}, {from:?}",
                        a.tags, a.priority, a.headline, a.state_from
                    )
                })
            })
            .collect();
        assert_eq!(wrong, Vec::<String>::new());
    }

    /// …and the state a row is scored in never depends on the order the places come in, which for
    /// a station read off several spots is the hunter cache's map order: a park on the line between
    /// two needed states names the same one whichever the feed lists first, and so does one where
    /// neither is needed.
    #[test]
    fn the_state_an_activator_is_scored_in_does_not_depend_on_the_order_of_its_places() {
        let mut n = LogNeeds::new();
        n.add("K0ND", "20m", "SSB", None, Some("ND"), true);
        n.add("K0SD", "20m", "SSB", None, Some("SD"), true);
        let state = |n: &LogNeeds, places: &[&str], band: &str| {
            let places: Vec<String> = places.iter().map(|p| p.to_string()).collect();
            activator_state("W1ABC", band, &places, n, &n.slots()).map(str::to_string)
        };
        // Both needed on 40 m, both worked on 20 m.
        for band in ["40m", "20m"] {
            for order in [["US-SD", "US-ND"], ["US-ND", "US-SD"]] {
                assert_eq!(
                    state(&n, &order, band),
                    Some("ND".into()),
                    "{band} {order:?}"
                );
            }
        }
        // CONTROL: the one needed state is named even where it sorts last.
        n.add("K0ND", "40m", "SSB", None, Some("ND"), true);
        assert_eq!(state(&n, &["US-ND", "US-SD"], "40m"), Some("SD".into()));
        // No US state among the places: nothing to score.
        assert_eq!(state(&n, &["CA-ON"], "20m"), None);
        assert_eq!(state(&n, &[], "20m"), None);
    }

    /// Each of the fifty states is a New state need for a station the licence index places there,
    /// Rhode Island and Delaware too, which no grid ever names (`gridstate`): the index, the state
    /// list and the scorer have to agree on all fifty.
    #[test]
    fn every_state_can_be_a_new_state_from_the_licence() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true);
        for (i, st) in crate::awards::WAS_STATES.into_iter().enumerate() {
            let index = crate::fccstate::build_index(&[("W1XY".into(), i as u8 + 1)]);
            let placed = crate::fccstate::FccStates::load(index)
                .unwrap()
                .state_for_call("W1XY");
            assert_eq!(placed, Some(st));
            let a = score_slots("W1XY", "20m", "SSB", None, placed, &n, &n.slots());
            assert!(
                a.is_some_and(|a| a.tags.contains(&NeedTag::NewState)),
                "{st} never worked, and not needed"
            );
        }
    }

    #[test]
    fn needed_us_state_produces_a_new_state_tag() {
        // A US station in a never-worked state (resolved via a callsign lookup) surfaces
        // a NewState (WAS) need. Isolate it: work + confirm the USA entity fully and its
        // CQ zone (W1 = New England, zone 5) so no DXCC/zone tag fires — leaving only the
        // state.
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true); // USA/20m/Phone confirmed, CQ zone 5 worked
        let worked_states: HashSet<(String, Band)> = HashSet::new(); // no states worked yet
        let a = score(
            "W1XY", // also New England → CQ zone 5 (already worked)
            "20m",
            "SSB",
            None,
            Some("VT"),
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &worked_states,
        )
        .unwrap();
        assert!(
            a.tags.contains(&NeedTag::NewState),
            "VT unworked → new state: {:?}",
            a.tags
        );
        assert_eq!(
            a.tags[0],
            NeedTag::NewState,
            "state leads when it's the only need"
        );
        assert_eq!(a.priority, 60);
        assert!(a.headline.contains("New state — VT"), "{}", a.headline);
    }

    #[test]
    fn worked_us_state_produces_no_new_state_tag() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true); // USA/20m/Phone confirmed, CQ zone 5 worked
        let worked_states: HashSet<(String, Band)> = HashSet::from([("CT".to_string(), Band::B20)]);
        // Satisfied entity + zone, and CT already worked → nothing left to alert.
        assert!(score(
            "W1XZ",
            "20m",
            "SSB",
            None,
            Some("CT"),
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &worked_states,
        )
        .is_none());
        // Lowercase / padded still canonicalizes to the worked code → still no tag.
        assert!(score(
            "W1XZ",
            "20m",
            "SSB",
            None,
            Some(" ct "),
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &worked_states,
        )
        .is_none());
    }

    #[test]
    fn invalid_or_absent_us_state_never_tags_new_state() {
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true); // entity + zone satisfied
        let worked_states: HashSet<(String, Band)> = HashSet::new();
        // DC and territories/gibberish are not WAS states → never tag (so, no alert).
        for bad in ["DC", "PR", "ZZ", ""] {
            assert!(
                score(
                    "W1XZ",
                    "20m",
                    "SSB",
                    None,
                    Some(bad),
                    &n,
                    n.worked_zones(),
                    n.worked_grids(),
                    &worked_states,
                )
                .is_none(),
                "'{bad}' is not a WAS state → no NewState"
            );
        }
        // No state known at all (cluster/RBN geometry) → never a NewState.
        assert!(score(
            "W1XZ",
            "20m",
            "SSB",
            None,
            None,
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &worked_states,
        )
        .is_none());
    }

    #[test]
    fn new_state_ranks_below_entity_and_zone_but_tags_alongside() {
        let n = LogNeeds::new(); // empty → USA is a new one, zone 5 new, VT new
        let worked_states: HashSet<(String, Band)> = HashSet::new();
        let a = score(
            "W1XY",
            "20m",
            "SSB",
            None,
            Some("VT"),
            &n,
            n.worked_zones(),
            n.worked_grids(),
            &worked_states,
        )
        .unwrap();
        assert!(
            a.tags.contains(&NeedTag::NewState),
            "state chip rides along: {:?}",
            a.tags
        );
        assert_eq!(a.tags[0], NeedTag::NewEntity, "a new one still leads");
        // Within the tier-sorted list, NewState (60) sits below NewZone (70).
        let zone_i = a.tags.iter().position(|t| *t == NeedTag::NewZone).unwrap();
        let state_i = a.tags.iter().position(|t| *t == NeedTag::NewState).unwrap();
        assert!(state_i > zone_i, "state ranks below zone: {:?}", a.tags);
        // Guard the operator's gradient: a new state outranks a bare new grid.
        assert!(
            NeedTag::NewState.tier() > NeedTag::NewGrid.tier(),
            "state must outrank a plain grid"
        );
    }

    #[test]
    fn rank_carries_us_state_from_heard_into_a_new_state_need() {
        // The Heard.us_state field must flow through rank() into a NewState tag, and where the
        // state came from onto the row.
        let mut n = LogNeeds::new();
        n.add("W1AW", "20m", "SSB", None, None, true); // entity + zone satisfied → isolate the state
        let worked_states: HashSet<(String, Band)> = HashSet::new();
        let spots = vec![Heard {
            call: "W1XY".into(),
            band: "20m".into(),
            mode: "SSB".into(),
            freq_mhz: Some(14.250),
            admitted_at: None,
            rule: "",
            evidence: None,
            grid: None,
            us_state: Some(("VT".into(), StateSource::License)),
            iota: None,
        }];
        let ranked = rank(
            &spots,
            &n,
            &slots(n.worked_zones(), n.worked_grids(), &worked_states),
        );
        assert_eq!(ranked.len(), 1);
        assert!(
            ranked[0].tags.contains(&NeedTag::NewState),
            "{:?}",
            ranked[0].tags
        );
        assert_eq!(ranked[0].priority, 60);
        assert_eq!(ranked[0].state_from, Some(StateSource::License));
        // …and the state itself, which the Needed board's state chips filter on.
        assert_eq!(ranked[0].state.as_deref(), Some("VT"));
    }

    /// `W1AW/5AR` is no new country and no new zone to an operator who has the United States and
    /// zone 4: the one thing it can bring is its state.
    #[test]
    fn a_us_call_that_names_its_state_is_no_new_country_or_zone() {
        let mut n = LogNeeds::new();
        n.add("W5XYZ", "20m", "SSB", None, None, true);
        let tags = |call: &str, state: Option<&str>| {
            score(
                call,
                "20m",
                "SSB",
                None,
                state,
                &n,
                n.worked_zones(),
                n.worked_grids(),
                &HashSet::new(),
            )
            .map(|a| a.tags)
        };
        for call in ["W1AW/5AR", "W1AW/8OH", "W1AW/4TN", "<W1AW/5AR>"] {
            assert_eq!(tags(call, None), None, "{call}");
            assert_eq!(
                tags(call, Some("AR")),
                Some(vec![NeedTag::NewState]),
                "{call}"
            );
        }
        assert!(tags("5A1AL", None).is_some(), "CONTROL: Libya is a need");
    }

    #[test]
    fn licensed_is_on_the_wire_only_when_it_restricts() {
        // The Needed board's "My privileges" chip hides a row only on an explicit `false`; a row
        // nothing restricts — and one from a station that never judged it — must read as allowed.
        let row = |licensed: bool| NeedAlert {
            call: "W1XY".into(),
            entity: "United States".into(),
            band: "20m".into(),
            zone: 5,
            tags: vec![NeedTag::NewState],
            priority: 60,
            headline: "New state".into(),
            mode: "Phone".into(),
            exact_mode: None,
            new_mode_by_class: false,
            freq_mhz: Some(14.160),
            admitted_at: None,
            rule: String::new(),
            evidence: None,
            grid_rarity: None,
            grid: None,
            park: None,
            state_from: None,
            state: None,
            licensed,
            wpx_need: None,
            wae_need: None,
            county_need: None,
            iota: None,
        };
        let allowed = serde_json::to_value(row(true)).unwrap();
        assert!(allowed.get("licensed").is_none(), "{allowed}");
        assert!(allowed.get("state").is_none(), "{allowed}");
        let refused = serde_json::to_value(row(false)).unwrap();
        assert_eq!(refused["licensed"], serde_json::json!(false));
        // An older station's row carries no flag: kept.
        let old: NeedAlert = serde_json::from_value(allowed).unwrap();
        assert!(old.licensed);
    }

    #[test]
    fn near_me_radius_is_per_band_not_one_vhf_bucket() {
        // 2m evidence rides synoptic tropo/aurora (not Es patches) — its radius must
        // be lift-scale, while the Es bands keep the tight patch footprint.
        assert_eq!(near_me_radius_km(Band::B2), 800.0);
        assert_eq!(near_me_radius_km(Band::B6), 250.0);
        assert_eq!(near_me_radius_km(Band::B4), 250.0);
        assert_eq!(near_me_radius_km(Band::B20), 1500.0);
    }

    /// The "show LoTW confirmation opportunities" opt-out: tag-level, so a station that
    /// is news for another reason keeps its row and only loses the Confirm chip, while a
    /// confirmation-only row disappears. The distinction is the whole setting — dropping
    /// mixed rows would hide genuinely new bands, keeping confirm-only rows would ignore
    /// the operator's choice.
    #[test]
    fn stripping_confirm_removes_chips_but_only_confirm_only_rows() {
        fn a(call: &str, tags: Vec<NeedTag>) -> NeedAlert {
            NeedAlert {
                call: call.into(),
                entity: "Test".into(),
                band: "20m".into(),
                zone: 5,
                priority: tags.first().map(|t| t.tier()).unwrap_or(0),
                headline: String::new(),
                mode: "Digital".into(),
                exact_mode: None,
                new_mode_by_class: false,
                tags,
                freq_mhz: None,
                admitted_at: None,
                rule: String::new(),
                evidence: None,
                grid_rarity: None,
                grid: None,
                park: None,
                state_from: None,
                state: None,
                licensed: true,
                wpx_need: None,
                wae_need: None,
                county_need: None,
                iota: None,
            }
        }
        let mut alerts = vec![
            a("K1NEW", vec![NeedTag::NewBand, NeedTag::Confirm]),
            a("K2CFM", vec![NeedTag::Confirm]),
            a("K3ENT", vec![NeedTag::NewEntity]),
        ];
        strip_confirm_tier(&mut alerts);
        let calls: Vec<&str> = alerts.iter().map(|x| x.call.as_str()).collect();
        assert_eq!(
            calls,
            vec!["K1NEW", "K3ENT"],
            "the confirm-only row must go; the mixed and unrelated rows must stay"
        );
        assert!(
            alerts.iter().all(|x| !x.tags.contains(&NeedTag::Confirm)),
            "a Confirm chip survived the strip"
        );
        assert_eq!(alerts[0].tags, vec![NeedTag::NewBand]);
    }
}
