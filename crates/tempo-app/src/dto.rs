//! Serializable data-transfer objects that form the wire contract between the
//! Rust application logic and the frontend.
//!
//! Every type here serializes to JSON with **camelCase** field names so the
//! TypeScript mock and the real engine share one shape. These DTOs are pure
//! data: they carry no behavior and depend only on `serde`. [`crate::AppState`]
//! projects the richer `tempo-core` types into these for the UI.

use modes::Js8Speed;
use modes::ModeKind;
use serde::{Deserialize, Serialize};

/// How recently a station was last heard, bucketed for the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Presence {
    Active,
    Idle,
    Stale,
}

/// Geography-based rarity of a Maidenhead grid square. Mirrors
/// `propagation::gridrarity::GridRarity` (identical serde strings) — tempo-app
/// has no propagation dependency, so the tier arrives through the injected
/// resolver closure as 0–3 and is mapped here (like the DXCC resolver pattern).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GridRarity {
    Common,
    Uncommon,
    Rare,
    UltraRare,
}

impl GridRarity {
    /// Map the injected resolver's raw 0–3 tier.
    pub fn from_tier(t: u8) -> Self {
        match t {
            3 => GridRarity::UltraRare,
            2 => GridRarity::Rare,
            1 => GridRarity::Uncommon,
            _ => GridRarity::Common,
        }
    }
}

/// When, and on which band and mode, a B4 station was last worked (#753): on this band where the
/// mark says this band, on any where it says another.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkedLast {
    pub when_unix: u64,
    pub band: String,
    pub mode: String,
}

/// A station in the roster / presence list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Station {
    pub call: String,
    pub grid: Option<String>,
    pub snr: i32,
    pub last_heard_slot: u64,
    pub heard_count: u32,
    pub presence: Presence,
    /// True if this callsign is in the logbook (worked before) — for B4 styling.
    pub worked: bool,
    /// Worked before ON THE CURRENT BAND (and mode, when `b4_match_mode` is set) — WSJT-X's
    /// second, stronger B4 scope (its `Highlight::CallBand` beside `Highlight::Call`).
    #[serde(default)]
    pub worked_band: bool,
    /// The contact behind that mark, for the chip's hover. Off the wire while not worked, and
    /// while a contest is open: the roster's marks are then the contest's own dupes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worked_last: Option<WorkedLast>,
    /// Worked on the current band, but only before the B4 cutoff (`Settings::b4_since`), so
    /// `worked_band` is false. What a needed confirmation asks beside it (#350): needs go by the
    /// whole log. Off the wire while false.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub worked_band_earlier: bool,
    /// Seconds since the most recent contact with this station, on any band or mode, matched
    /// on the base call — the spot row's field of the same name, for the roster's timed Hide
    /// worked. `None` when the log holds no contact with it.
    #[serde(default)]
    pub worked_ago_secs: Option<i64>,
    /// That contact fell on today's UTC day, by the station's clock.
    #[serde(default)]
    pub worked_today_utc: bool,
    /// DXCC entity name (country), resolved from the callsign — DX chasers scan
    /// the roster by country. `None` unless a DXCC resolver is wired.
    #[serde(default)]
    pub country: Option<String>,
    /// The tier/protocol this station was last heard on (FT1 = Tempo, FT8/FT4 = digital
    /// ops). `None` for DX1/unknown. The Tempo roster shows only FT1 stations; Operate
    /// shows all.
    #[serde(default)]
    pub tier: Option<Tier>,
    /// Geography-based rarity of the station's grid. `None` when grid-less or
    /// no rarity resolver is wired (headless tests).
    #[serde(default)]
    pub grid_rarity: Option<GridRarity>,
    /// The station uploads to LoTW (within the operator's recency window) —
    /// false when the user-activity file hasn't been fetched (honest default).
    #[serde(default)]
    pub lotw_user: bool,
    /// Audio offset (Hz) of the station's last decode — where on the waterfall they were
    /// heard. A roster click passes it so RX/TX move there, exactly like a Band Activity
    /// double-click (`call_station_ctx` then applies the Hold-Tx rule). `None` when the
    /// station is known only from free-text attribution.
    #[serde(default)]
    pub freq_hz: Option<i32>,
    /// Who this station is calling — the addressee of its last structured frame. `None`
    /// means it addressed nobody (a CQ), which the roster renders as "CQ". Lets the
    /// operator see who is already engaged before double-clicking a row.
    #[serde(default)]
    pub calling: Option<String>,
    /// The CQ modifier when this station's last frame was a CQ — `DX`, `NA`, `POTA`, `TEST`,
    /// a zone number. `None` for a plain CQ or a station working somebody. The roster shows
    /// it beside "CQ" so a CQ DX is not mistaken for a call you can answer (operator request
    /// 2026-08-21: he clicked one from CONUS and only then saw the DX in Band Activity).
    #[serde(default)]
    pub cq_dir: Option<String>,
    /// The kind of this station's last frame: `cq`, `call` (a grid answer, Tx1), `report`
    /// (with or without R), `roger` (RRR), `signoff` (RR73/73, the parser's `is_signoff`) or
    /// `other` (free text, a beacon). `None` (null) when unknown. Read-only: it describes
    /// what was heard. A contest exchange the parser files as free text (anything but Field
    /// Day) is skipped by the roster, so it leaves this at its older value.
    #[serde(default)]
    pub last_kind: Option<tempo_core::roster::MsgKind>,
    /// Primary administrative subdivision — a US state or a Canadian province, as the ADIF
    /// `STATE` code either way. From the callsign (the FCC index / the Canadian regional
    /// numeral) or the heard grid: the SAME hint the needed board and WAS use, never a
    /// callbook lookup. `None` for a station in neither country, or when no resolver is wired.
    /// Stamped by the engine snapshot loop (the resolver lives there).
    ///
    /// Named `state` and not `us_state` because it stopped being US-only, and because ADIF's
    /// own `STATE` means exactly this: a field whose name promises a country it no longer
    /// keeps is how two readers end up guessing different things off one wire.
    #[serde(default)]
    pub state: Option<String>,
}

/// A single decoded signal from the most recent RX slot, for the live decode
/// feed (alerts + color-coding). Distinct from `ChatMessage` (which is threaded
/// conversation): this is the raw heard-this-slot list, like WSJT-X Band Activity.
/// The pending hunt target shown as a chip ("hunting K-1234 · W1ABC").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HuntDto {
    pub program: String,
    pub reference: String,
    pub call: String,
    /// Where the park or summit is, as the hunter feed writes it ("US-ND"; two or more for a park
    /// on a state line), so the log form can show the state the contact will take. Absent when
    /// the hunt could not place it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub states: Vec<String>,
}

/// A contact logged with the park or summit its station's live spot named.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpottedParkLogged {
    /// `logged_tick` at that contact.
    pub tick: u32,
    pub call: String,
    pub program: String,
    pub reference: String,
}

/// The operator's activation as the POTA/SOTA panel, the log form and the snapshot show it —
/// every field null/empty when not activating.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivationDto {
    /// "POTA" | "SOTA", or null when not activating.
    pub program: Option<String>,
    /// The reference the contacts carry: one park, or a two-fer's parks as a comma list. Null
    /// when not activating.
    pub reference: Option<String>,
    /// The first park's contacts today (see `parks`), for a caller that shows one number.
    pub qso_count: usize,
    /// Where the park or summit is ("US-ND"; two or more for a park on a state line), so the
    /// panel can ask which state on a state line. Empty when not activating or not placed.
    pub states: Vec<String>,
    /// The state the activation's contacts carry as `MY_STATE` ("ND"), or null: none known yet.
    pub my_state: Option<String>,
    /// Each park with its contacts on the current UTC day, distinct by POTA's rule (a dupe adds
    /// nothing), and how many of them were park to park.
    #[serde(default)]
    pub parks: Vec<ActivationParkDto>,
    /// The grid the contacts carry as `MY_GRIDSQUARE` while activating, or null: none.
    #[serde(default)]
    pub grid: Option<String>,
    /// When the activation started, Unix seconds (0 when not activating).
    #[serde(default)]
    pub started_at: u64,
    /// The UTC day the counts are of (`unix / 86400`): when it moves on, the counts start again.
    #[serde(default)]
    pub utc_day: u64,
    /// The activation was taken up at launch from the one the last session left running.
    #[serde(default)]
    pub restored: bool,
    /// Only on the Stop pressed at the station that ended it, and only when Stop could not take
    /// the station back to the "My station" profile it was on before the park's (a run, a contact
    /// or a queued message under way): that profile, which the operator picks in the top bar to
    /// go back. Absent otherwise, and on a station with no profiles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station_profile_back: Option<StationProfileChoice>,
}

/// One park of an activation, and what it holds today ([`ActivationDto::parks`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivationParkDto {
    pub reference: String,
    /// Distinct contacts from this park today.
    pub count: usize,
    /// Of those, park to park.
    pub p2p: usize,
    /// The calls those contacts were worked under, each with its own distinct contacts — one
    /// activation file each, as signed (`hot::activation_day_calls`), most first. More than one is
    /// a day POTA counts per call, not as `count`.
    #[serde(default)]
    pub calls: Vec<ActivationCallDto>,
}

/// One call a park's contacts today were worked under ([`ActivationParkDto::calls`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivationCallDto {
    /// `STATION_CALLSIGN`, else `OPERATOR`, upper-cased; null for neither.
    pub callsign: Option<String>,
    /// Distinct contacts under it.
    pub count: usize,
}

/// The park or summit a worked Needed row is an activation of ([`AppSnapshot::work_park`]). Not a
/// hunt: the log line the work opens fills it with the call, and nothing else ever reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkPark {
    /// "POTA" | "SOTA".
    pub program: String,
    /// "US-0001", "W7A/MN-001".
    pub reference: String,
}

/// A logger's WSJT-X FreeText as Tx 5 took it ([`AppSnapshot::udp_free_text`]): the text Tx 5
/// now shows, and why its over was not sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UdpFreeText {
    /// One more for each FreeText taken, so the cockpit applies each once.
    pub seq: u32,
    /// The text Tx 5 shows now; empty clears it, `None` leaves it as it is.
    pub fill: Option<String>,
    /// Why the over was not sent, when "send" asked for it.
    pub refused: Option<String>,
}

/// One UDP-driven callsign highlight (JTAlert paints wanted/B4 calls).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HighlightEntry {
    pub call: String,
    pub bg: Option<String>,
    pub fg: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeRow {
    /// Sender callsign if parsed from the message, else None.
    pub from: Option<String>,
    pub snr: i32,
    pub dt_sec: f32,
    pub freq_hz: f32,
    pub message: String,
    /// True if this is a CQ call.
    pub is_cq: bool,
    /// True if addressed to my callsign (someone calling me).
    pub directed_to_me: bool,
    /// True if this is a QSO-ending signoff (`RR73` / `73`) — classified by the
    /// parse (`Msg::is_signoff`), token-positional, so a `DM73` grid never counts.
    /// Drives the Band Activity CQ+73 chip: a signoff means a frequency is about
    /// to free up. `RRR` stays off (its QSO still has a 73 coming).
    #[serde(default)]
    pub signoff: bool,
    /// True if the sender is in the logbook (worked before).
    pub worked: bool,
    /// Worked before ON THE CURRENT BAND (and mode, when `b4_match_mode` is set) — WSJT-X's
    /// second, stronger B4 scope (its `Highlight::CallBand` beside `Highlight::Call`).
    #[serde(default)]
    pub worked_band: bool,
    /// The contact behind that mark, for the chip's hover. Off the wire while not worked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worked_last: Option<WorkedLast>,
    /// Sender's DXCC entity name (country), resolved from the callsign. `None`
    /// unless a DXCC resolver is wired (always None in headless tests). DX chasers
    /// scan by country, so this rides on every decode + roster row.
    #[serde(default)]
    pub country: Option<String>,
    /// True if the sender resolves to a DXCC entity never worked ON ANY BAND — a true all-time
    /// "new one" (ATNO), matching the Needed board's NEW ONE. Off unless a DXCC resolver is wired
    /// (always off in headless tests).
    #[serde(default)]
    pub new_dxcc: bool,
    /// True if the sender's entity IS worked (somewhere) but NOT on the current band — a new
    /// band-slot (DXCC is awarded per band). Mutually exclusive with `new_dxcc`.
    #[serde(default)]
    pub new_band: bool,
    /// True if the sender's entity is CONFIRMED (award-grade) on this band — for the
    /// decode panes' hide-confirmed filter (F4MQS). Never true when new_dxcc/new_band is.
    #[serde(default)]
    pub confirmed_band: bool,
    /// True if the decode carries a Maidenhead grid never worked before.
    #[serde(default)]
    pub new_grid: bool,
    /// The grid the decode carried (CQ/grid messages), for alert copy + rarity.
    #[serde(default)]
    pub grid: Option<String>,
    /// Geography-based rarity of that grid — lets the rare ones alert loudly
    /// while plain new-grids stay quiet. `None` when grid-less or unwired.
    #[serde(default)]
    pub grid_rarity: Option<GridRarity>,
    /// The sender uploads to LoTW (within the operator's recency window) —
    /// the award-chaser's "this contact will confirm" mark. False when the
    /// user-activity file hasn't been fetched (honest default: no highlight).
    #[serde(default)]
    pub lotw_user: bool,
    /// True if this row is OUR OWN transmitted message (not a received decode) —
    /// the UI shows it highlighted (yellow) and one row per cycle, so the operator
    /// sees each of their calls. `snr`/`dt_sec` are 0 and `rv` is -1 for these.
    #[serde(default)]
    pub mine: bool,
    /// For `mine` rows: the Unix-second the message was transmitted. STABLE per
    /// transmission, so the UI keys/timestamps each own-TX row by its real cycle
    /// (not the browser clock) — one row per actual transmission, no dupes. `None`
    /// for received decodes.
    #[serde(default)]
    pub tx_at: Option<u64>,
    pub tier: Tier,
    /// WSJT-X 'a' marker: the decode used a-priori (AP) assistance.
    #[serde(default)]
    pub ap: bool,
    /// WSJT-X '?' marker: low-confidence decode ([`modes::Decode::low_confidence`]).
    #[serde(default)]
    pub low_conf: bool,
    /// JTDX '^' marker: no error check accepted the message (the JTDX-style decoder's FT8S/FT8SD
    /// and matched filters). Shown; nothing automatic acts on it. Sent only when true, so every
    /// other decoder's rows are on the wire exactly as before.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unchecked: bool,
    /// IR-HARQ redundancy versions combined to recover this decode: 0 = decoded
    /// from the initial transmission alone; 1/2 = recovered by joint-combining
    /// that many retransmissions; -1 = not applicable (e.g. DX1). Lets the UI
    /// badge HARQ-recovered decodes.
    pub rv: i32,
}

/// What a decode pane missed while it was not taking the feed in (#452), from the decodes the
/// engine still holds (`Engine::decode_refill`). The snapshot's feed is the CURRENT period only, so
/// a pane that was closed, or a window the OS stopped painting, came back with the periods in
/// between gone for good while our own overs (a 30-deep ring) came back whole: a contact that read
/// as never answered. A read of history; nothing in the station changes for asking.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeRefill {
    /// The oldest slot whose decodes are all still held. A missed period before it can no longer
    /// be refilled, and the pane marks it as not received. 0 while nothing has been dropped.
    pub covered_from: u64,
    /// The held decodes in the slots asked for, oldest first, each with the slot it was ingested
    /// at (the snapshot's `radio.slot` numbering).
    pub rows: Vec<RefillRow>,
}

/// One refilled decode and the slot it was ingested at.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefillRow {
    pub slot: u64,
    pub row: DecodeRow,
}

/// A period heard before a band or mode change, as [`AppSnapshot::late_decodes`] carries it.
/// Its rows are coloured (B4, new grid, new band, confirmed) for `band` and `tier`, never for the
/// band or mode now selected, and nothing they show can be worked.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LateDecodes {
    /// The band it was received on (`""` off the bands).
    pub band: String,
    /// The dial it was received on (MHz).
    pub dial_mhz: f64,
    /// The mode it was received in.
    pub tier: Tier,
    /// The received period's start, Unix milliseconds — what its separator shows.
    pub period_start_ms: u64,
    /// Where it sorts among the panes' rows: its boundary in the CURRENT mode's slot numbering
    /// (a mode change renumbers the slots).
    pub slot: u64,
    pub rows: Vec<DecodeRow>,
}

/// The radio-frequency / signal tier a message or link is using.
///
/// `Ft1` is the fast 4 s coherent tier; `Dx1` is the non-coherent, fading-
/// resilient 15 s robust tier. `Ft8` (15 s) and `Ft4` (7.5 s) are the standard
/// WSJT-X modes — now live-selectable via the native `modes` decode/encode
/// pipeline. [`Tier::mode_kind`] maps each native tier to its [`ModeKind`]; `Dx1`
/// maps to `None` (it uses FT1's robust non-coherent path, not a `modes::Mode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum Tier {
    #[default]
    #[serde(rename = "TempoFast")]
    TempoFast,
    #[serde(rename = "TempoDeep")]
    TempoDeep,
    #[serde(rename = "FT8")]
    Ft8,
    #[serde(rename = "FT4")]
    Ft4,
    /// **FT2** (Decodium, IU8LMC) — FT4 with a halved symbol time. **Transmits and
    /// receives.**
    ///
    /// ⚠️ Decodium's FT2, not the abandoned WSJT-X experiment of the same name —
    /// the on-air FT2 population runs Decodium, so its behaviour is the
    /// compatibility baseline. Sits beside FT8/FT4 as a slotted digital tier and
    /// inherits the same QSO sequencer.
    ///
    /// Carries NO settings, unlike Q65/FST4/MSK144: the T/R period is fixed at
    /// 3.75 s — the tightest slot in the app — so there is nothing for the operator
    /// to choose and no `Settings` field to plumb.
    #[serde(rename = "FT2")]
    Ft2,
    /// WSJT-X FST4 (QSO mode) — **transmits and receives**, verified on-air
    /// compatible by having stock WSJT-X `jt9 -7` decode our transmission at every
    /// period. The T/R period comes from `Settings::fst4_period_s`.
    #[serde(rename = "FST4")]
    Fst4,
    /// WSJT-X FST4W — the WSPR-like BEACON mode (50-bit messages, no AP
    /// decoding). **RECEIVE-ONLY**, unlike FST4, which transmits. The C ABI can
    /// encode it (`iwspr=1`); what is missing is the operating layer — a beacon
    /// needs a transmit-percentage scheduler and a callsign/grid/power message,
    /// not the QSO sequencer.
    ///
    /// A separate tier rather than a flag on `Fst4` because it is a separate
    /// operator decision: FST4 is for working a station, FST4W is for listening
    /// to beacons and building propagation evidence. They share one decoder, one
    /// frame contract, and `Settings::fst4_period_s`.
    #[serde(rename = "FST4W")]
    Fst4w,
    /// WSJT-X Q65 — EME and VHF+ scatter. **Transmits and receives**: the encoder
    /// (`q65_encode_msg` / `q65_gen_wave`) is verified on-air-compatible by having
    /// stock WSJT-X `jt9` decode our transmission at every period and submode.
    ///
    /// Plain "Q65", NOT a period/submode-qualified name. The tier is the
    /// operator's mode selection; which of the 25 period/submode combinations it
    /// resolves to comes from `Settings::q65_period_s` / `q65_submode`. Baking a
    /// combination into the tier name would make the label lie the moment the
    /// operator changed the period — the qualified name lives on `ModeKind`,
    /// which actually knows.
    #[serde(rename = "Q65")]
    Q65,
    /// WSJT-X MSK144 — the METEOR-SCATTER mode. **Transmits and receives**, verified
    /// against stock `jt9 -k` at every period. Keys for nearly the whole period,
    /// repeating one 72 ms frame — that repetition IS the mode. The T/R period comes
    /// from `Settings::msk144_period_s`.
    #[serde(rename = "MSK144")]
    Msk144,
    /// WSJT JT65 — the classic weak-signal / EME mode. **Receive-only in this build**:
    /// the encoder is verified but transmit is disabled pending a Windows crash on
    /// Call CQ. The submode comes from `Settings::jt65_submode`.
    #[serde(rename = "JT65")]
    Jt65,
    /// WSPR — the propagation-BEACON mode. **RECEIVE-ONLY**. Unlike every other
    /// tier, its decodes are propagation reports rather than QSO traffic.
    #[serde(rename = "WSPR")]
    Wspr,
    /// **JS8** (JS8Call-compatible keyboard-to-keyboard, `crates/js8`). **RECEIVE-ONLY in
    /// this build** — `Js8Mode` declares `tx: false`, so `tier_is_rx_only` refuses to arm the
    /// latch; the operator-gated TX batch flips it. The transmit speed (and the slot clock)
    /// comes from `Settings::js8_speed`; the receiver decodes every speed in
    /// `Settings::js8_rx_speeds` from one 36 s ring.
    ///
    /// NOT a chat tier (`is_chat` unchanged): the Tempo cadence — RR73 ACKs, chunked frames,
    /// the 120 s window — is on-air incompatible with JS8Call. JS8 has its own adapter
    /// (`engine::js8`).
    #[serde(rename = "JS8")]
    Js8,
}

impl Tier {
    /// Every variant, in declaration order. The one place a tier list lives, so
    /// a test can drive them all — see `bandplan::tests::tier_all_lists_every_tier`,
    /// which fails to compile if a variant is added without being listed here.
    pub const ALL: [Tier; 12] = [
        Tier::TempoFast,
        Tier::TempoDeep,
        Tier::Ft8,
        Tier::Ft4,
        Tier::Ft2,
        Tier::Fst4,
        Tier::Fst4w,
        Tier::Q65,
        Tier::Msk144,
        Tier::Jt65,
        Tier::Wspr,
        Tier::Js8,
    ];
}

impl Tier {
    /// The operator-facing name — what the top-bar pill reads. Distinct from the
    /// ADIF mode name in `Engine::qso_record`, which must stay the registered one
    /// for award credit even where the two happen to agree.
    pub fn label(self) -> &'static str {
        match self {
            Tier::TempoFast => "Tempo Fast",
            Tier::TempoDeep => "Tempo Deep",
            Tier::Ft8 => "FT8",
            Tier::Ft4 => "FT4",
            Tier::Ft2 => "FT2",
            Tier::Fst4 => "FST4",
            Tier::Fst4w => "FST4W",
            Tier::Q65 => "Q65",
            Tier::Msk144 => "MSK144",
            Tier::Jt65 => "JT65",
            Tier::Wspr => "WSPR",
            Tier::Js8 => "JS8",
        }
    }

    /// True for the Tempo CHAT-capable tiers (TempoFast/TempoDeep). The chat cadence —
    /// store-and-forward resends, delivery ACKs, conversation folding, and every behavior the
    /// 2026-07 cadence rework adds — runs ONLY on these tiers. Mode::Chat at an FT tier is a
    /// legitimate RESTING state (it's the boot state, pinned silent by
    /// `chat_mode_at_ft8_tier_stays_silent`), and it must stay inert: gate on this, never on
    /// `mode == Chat` alone.
    pub fn is_chat(self) -> bool {
        matches!(self, Tier::TempoFast | Tier::TempoDeep)
    }

    /// The native decode/encode mode this tier maps to, or `None` for `Dx1`
    /// (FT1's robust non-coherent tier, handled outside the `modes::Mode` set).
    ///
    /// `q65_period_s` / `q65_submode` come from settings and are used ONLY by the
    /// Q65 tier. Q65 is the first tier whose mode is not fully determined by the
    /// tier alone: the period sets the frame length and the slot clock, so it has
    /// to reach `ModeKind` or every buffer sized from that kind would be wrong.
    /// An out-of-range pair falls back to Q65-30A rather than refusing — settings
    /// arriving from an older file or a hand-edited JSON should degrade to a
    /// working mode, not disable decoding. `js8_speed` is the same story for JS8:
    /// an index into `Js8Speed::ALL` that degrades to Normal (see [`Self::js8_kind`]).
    pub fn mode_kind(
        self,
        q65_period_s: u16,
        q65_submode: u8,
        fst4_period_s: u16,
        msk144_period_s: u16,
        jt65_submode: u8,
        js8_speed: u8,
    ) -> Option<ModeKind> {
        match self {
            Tier::TempoFast => Some(ModeKind::TempoFast),
            Tier::Ft8 => Some(ModeKind::Ft8),
            Tier::Ft4 => Some(ModeKind::Ft4),
            // No parameter to validate: FT2's period is fixed at 3.75 s, so there
            // is no `ft2_kind` degrade-don't-refuse helper to write.
            Tier::Ft2 => Some(ModeKind::Ft2),
            Tier::Fst4 => Some(Self::fst4_kind(fst4_period_s, false)),
            Tier::Fst4w => Some(Self::fst4_kind(fst4_period_s, true)),
            Tier::Q65 => Some(Self::q65_kind(q65_period_s, q65_submode)),
            Tier::Msk144 => Some(Self::msk144_kind(msk144_period_s)),
            Tier::Jt65 => Some(Self::jt65_kind(jt65_submode)),
            Tier::Wspr => Some(ModeKind::Wspr),
            Tier::Js8 => Some(Self::js8_kind(js8_speed)),
            Tier::TempoDeep => None,
        }
    }

    /// A validated `ModeKind::Jt65`, falling back to A on an unsupported submode.
    pub fn jt65_kind(submode: u8) -> ModeKind {
        if submode < ModeKind::JT65_SUBMODES {
            ModeKind::Jt65 { submode }
        } else {
            ModeKind::JT65A
        }
    }

    /// A validated `ModeKind::Msk144`, falling back to 15 s (the 6 m workhorse)
    /// on an unsupported period. Same degrade-don't-refuse rule as the others.
    pub fn msk144_kind(period_s: u16) -> ModeKind {
        if ModeKind::MSK144_PERIODS.contains(&period_s) {
            ModeKind::Msk144 { period_s }
        } else {
            ModeKind::MSK144_15
        }
    }

    /// A validated `ModeKind::Fst4`, falling back to 15 s on an unsupported period.
    /// Same degrade-don't-refuse rule as [`Self::q65_kind`].
    pub fn fst4_kind(period_s: u16, wspr: bool) -> ModeKind {
        if ModeKind::FST4_PERIODS.contains(&period_s) {
            ModeKind::Fst4 { period_s, wspr }
        } else {
            ModeKind::Fst4 { period_s: 15, wspr }
        }
    }

    /// A validated `ModeKind::Js8`, falling back to Normal (15 s) on an out-of-range
    /// index. Same degrade-don't-refuse rule as [`Self::q65_kind`]: a stale settings file
    /// must still decode.
    pub fn js8_kind(speed_idx: u8) -> ModeKind {
        match Js8Speed::from_index(speed_idx) {
            Some(speed) => ModeKind::Js8 { speed },
            None => ModeKind::JS8_NORMAL,
        }
    }

    /// A validated `ModeKind::Q65`, falling back to Q65-30A on anything unsupported.
    pub fn q65_kind(period_s: u16, submode: u8) -> ModeKind {
        let ok = ModeKind::Q65_PERIODS.contains(&period_s) && submode < ModeKind::Q65_SUBMODES;
        if ok {
            ModeKind::Q65 { period_s, submode }
        } else {
            ModeKind::Q65_30A
        }
    }

    /// The tier a decode's [`ModeKind`] belongs to (inverse of [`mode_kind`]).
    /// Lets the decode feed label each row by the mode that produced it.
    ///
    /// [`mode_kind`]: Tier::mode_kind
    pub fn from_mode_kind(kind: ModeKind) -> Tier {
        match kind {
            ModeKind::TempoFast => Tier::TempoFast,
            ModeKind::Ft8 => Tier::Ft8,
            ModeKind::Ft4 => Tier::Ft4,
            ModeKind::Ft2 => Tier::Ft2,
            // FST4 and FST4W are distinct tiers; the wspr flag is what tells them
            // apart, and a decode row must be labelled with the one that produced it.
            ModeKind::Fst4 { wspr: false, .. } => Tier::Fst4,
            ModeKind::Fst4 { wspr: true, .. } => Tier::Fst4w,
            // Every Q65 combination maps back to the one Q65 tier: the tier is the
            // operator's mode selection, and period/submode are settings under it.
            ModeKind::Q65 { .. } => Tier::Q65,
            ModeKind::Msk144 { .. } => Tier::Msk144,
            ModeKind::Jt65 { .. } => Tier::Jt65,
            ModeKind::Wspr => Tier::Wspr,
            // Every JS8 speed maps back to the one JS8 tier, exactly as Q65's
            // combinations do: the tier is the operator's selection, the speed a setting.
            ModeKind::Js8 { .. } => Tier::Js8,
        }
    }
}

// ---- JS8 (the `get_js8_state` poll; serialised straight to the cockpit) ----

/// The heard-station row, straight from the message layer (serde-derived there).
pub use js8::proto::station::Heard as Js8Heard;
/// A held message too long to hand over at the current speed, `{ id, frames, max, fitsAt }`.
pub use js8::proto::station::HeldTooLong as Js8InboxTooLong;
/// A message a cap took out of the inbox, `{ atMs, why: "count" | "bytes", entry }`.
pub use js8::proto::station::InboxDrop as Js8InboxDrop;
/// One inbox row (UNREAD / READ / STORE / DELIVERED), straight from the message layer.
pub use js8::proto::station::InboxEntry as Js8InboxEntry;
/// The inbox row state — lowercase on the wire (`"unread" | "read" | "store" | "delivered"`).
pub use js8::proto::station::InboxState as Js8InboxState;

/// Which automatic origins may actually key RIGHT NOW, per origin: the switch on and nothing
/// in the station's readiness stopping it (`Station::readiness`: an idle trip, the TX latch,
/// what the origin needs besides its switch). The cockpit paints "armed" from THIS, never from
/// the persisted switch alone — a switch that is on while the TX latch is off must never look
/// armed (the AprsCockpit rule), nor HB ACK while HB is off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8Armed {
    pub autoreply: bool,
    pub relay: bool,
    pub hb_ack: bool,
    pub hb: bool,
    /// The repeating CQ — armed only when the session switch, the TX latch, a clear idle
    /// watchdog and a scheduled call all agree, exactly like `hb`.
    pub cq: bool,
}

/// Why an armed HB ACK would not answer a heartbeat heard now (`"speed" | "arriving" |
/// "qsoPause"`), the station's own reason.
pub use js8::proto::station::HbAckSuppressed as Js8HbAckSuppressed;
/// Per origin, why it is not armed while its switch is on: `None` when it is armed or off.
/// The same five camelCase keys as [`Js8Armed`].
pub use js8::proto::station::Readiness as Js8NotArmed;
/// Why an automatic origin whose switch is on is not armed, the station's own reason
/// (`"idle" | "txOff" | "needsHb" | "needsAuto" | "needsHbAndAuto" | "unscheduled"`).
pub use js8::proto::station::Unarmed as Js8Unarmed;

/// Heartbeat networking, the QSO pause and what holds an HB ACK back, as JS8Call 3.0.3 has them:
/// the desktop cockpit's, and the Remote page's sample carries it too. That page's parser refuses a
/// key it does not list, so a page from before this key refuses the sample: the page goes up first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8Presence {
    /// JS8Call's "Enable Heartbeat Networking": the HB button shows only with it on.
    pub hb_networking: bool,
    /// The TX speed sends heartbeats ([`js8::proto::station::heartbeat_speed`]).
    pub hb_speed: bool,
    /// The QSO pause holds the HB repeat until the To box is cleared.
    pub hb_paused: bool,
    /// Why an armed HB ACK would not answer a heartbeat heard now; `None` when it would, or when
    /// the switch is off or not armed (its chip says why then).
    pub hb_ack_suppressed: Option<Js8HbAckSuppressed>,
    /// The stations the 55-minute rule has stopped acknowledging, oldest first.
    pub hb_ack_rate_blocked: Vec<String>,
    /// The QSO pause setting, which the cockpit reads to clear its To box when the HB repeat goes
    /// on (JS8Call clears its selected call).
    pub qso_pause: bool,
    /// "Do not participate in the @ALLCALL group".
    pub avoid_allcall: bool,
}

/// One activity-pane row: a decoded frame (or a reassembled multi-frame message).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8ActivityRow {
    /// Unix ms of the cycle the frame was decoded in.
    pub at_ms: u64,
    pub speed: Js8Speed,
    pub freq_hz: f32,
    pub snr_db: i32,
    pub dt_s: f32,
    /// The sending station as the frame names it (empty for a continuation data frame).
    pub from: String,
    /// JS8Call's display line, byte-exact (`Frame::render`), or the reassembled text.
    pub text: String,
    /// Addressed to my call, @ALLCALL, or a group I have joined.
    pub directed_to_me: bool,
    /// My own transmission (always false in the receive-only build).
    pub mine: bool,
    /// False for a message the reassembler force-closed or dropped incomplete.
    pub complete: bool,
    /// Decode quality below JS8Call's 0.17 low-confidence threshold.
    pub low_conf: bool,
    /// Where the row stands in its message, which the cockpit's RX pane and Band activity join
    /// frames by (JS8Call's `displayTextForFreq`, mainwindow.cpp:3106-3170), on the desktop and on
    /// the Remote page. Every row has it; a station from before it sent none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flags: Option<Js8RowFlags>,
}

/// JS8Call's i3 First and Last bits of the frame a row is (`JS8CallFirst`/`JS8CallLast`), or the
/// reassembled line of a multi-frame message (`assembled`, never a frame of its own).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8RowFlags {
    pub first: bool,
    pub last: bool,
    pub assembled: bool,
}

/// One outbox row (empty in the receive-only build).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8QueueRow {
    pub origin: js8::Origin,
    pub display: String,
    pub first: bool,
    pub last: bool,
}

/// An automatic reply waiting for the operator's Yes (JS8Call's AutoreplyConfirmation box):
/// `fires_at_ms` is when it answers No by itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8PendingReply {
    pub origin: js8::Origin,
    pub to: String,
    pub display: String,
    pub fires_at_ms: u64,
}

/// A reply the station put in the composer (AUTO off, JS8Call's `addMessageText`): the native
/// cockpit takes `text` into its compose box when the box is empty and names `id` back. Native
/// only: it is not part of `Js8State`, so the Remote's view of the station is unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8ComposerPrefill {
    pub id: u32,
    pub text: String,
}

/// JS8Call's waterfall controls as stored (the decode filter and the passband centre for QSY to
/// centre), and the band schedule's change waiting out its notice, if any.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8Controls {
    pub filter: crate::settings::Js8Filter,
    pub qsy_center_hz: u16,
    pub hop: Option<Js8HopNotice>,
}

/// A scheduled JS8 frequency change waiting out its notice (JS8Call's self-destructing
/// "Scheduled Frequency Change" box): where it goes, when, the row's description, and whether a
/// transmission is holding it back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8HopNotice {
    pub mhz: f64,
    /// When it is made unless cancelled (unix ms); 0 once "Change now" was pressed.
    pub fires_at_ms: u64,
    pub description: String,
    /// Due, and waiting for the station to stop transmitting or the message going out to end.
    pub held: bool,
}

/// The live JS8 state the cockpit polls (~500 ms while visible) — `PskRxState`'s role.
/// Every field is computed from engine truth at poll time; nothing here is cached UI state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8State {
    /// The TRANSMIT speed (= the slot clock), lowercase on the wire.
    pub speed: Js8Speed,
    /// Bitmask of decoded speeds (`Js8Speed::bit()`).
    pub rx_speeds: u8,
    /// JS8Call's waterfall controls and the band schedule's notice ([`Js8Controls`]), on the
    /// desktop and on the Remote page. Always set here; a station from before it sent none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub controls: Option<Js8Controls>,
    pub tx_enabled: bool,
    pub sending: bool,
    pub hb_on: bool,
    pub hb_next_at_ms: Option<u64>,
    pub hb_interval_min: u16,
    /// The repeating CQ: session-only (never persisted), its next fire time, and the
    /// persisted interval that decides whether the cockpit's CQ button is a one-shot
    /// (0) or JS8Call's checkable auto-repeat with a live countdown (> 0).
    pub cq_on: bool,
    pub cq_next_at_ms: Option<u64>,
    pub cq_interval_min: u16,
    /// The persisted switches (the second act), echoed so the chips render engine truth.
    pub autoreply: bool,
    pub relay: bool,
    pub hb_ack: bool,
    pub armed: Js8Armed,
    /// Why each origin that is on is not armed, named on its chip.
    pub not_armed: Js8NotArmed,
    pub idle_minutes: u16,
    pub idle_limit_min: u16,
    pub idle_tripped: bool,
    pub activity: Vec<Js8ActivityRow>,
    pub stations: Vec<Js8Heard>,
    pub inbox: Vec<Js8InboxEntry>,
    /// What a cap took out of the inbox, oldest first, at most ten, until the operator clears
    /// the notes: which, and why. Left out while there are none, so a Remote page that does not
    /// know the key reads the station's sample as before.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inbox_dropped: Vec<Js8InboxDrop>,
    /// The held messages too long to hand over at the current speed, which the station does not
    /// offer: which, the frames each needs, the cap, and the speed it would go at. Left out while
    /// there are none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inbox_too_long: Vec<Js8InboxTooLong>,
    pub queue: Vec<Js8QueueRow>,
    pub pending_reply: Option<Js8PendingReply>,
    /// The last refused verb's reason (a send that would not compose, a forbidden
    /// destination), cleared by the next successful verb.
    pub last_error: Option<String>,
    /// Heartbeat networking and presence ([`Js8Presence`]), on the desktop and on the Remote page.
    /// Always set here; a station from before it sent none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub presence: Option<Js8Presence>,
}

/// The JS8 compose box's typeahead, JS8Call's: what has gone of the operator's message going out
/// and what is still to go, as its frames render, and whether the box may change it (not a MSG or
/// relay). Native only, never part of [`Js8State`]: the Remote has no compose box.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Js8Typeahead {
    pub sent: String,
    pub unsent: String,
    pub locked: bool,
}

/// The live JTTY state the cockpit polls (`get_jtty_state`) — `PskRxState`'s role for WSJT-X's
/// keyboard mode: the receiver, and in `tx` what the transmitter is doing. Nothing in it can start
/// a transmission. Computed from engine truth at poll time (`Engine::jtty_state`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JttyState {
    /// The decoder is armed (session-only; the app never launches armed).
    pub armed: bool,
    /// WSJT-X's Rx frequency and F Tol: the audio channel always searched, `rx_hz` ± `ftol_hz`.
    pub rx_hz: f32,
    pub ftol_hz: f32,
    /// The waterfall's range: the fixed 1200-1500 and 1500-1800 Hz channels are searched only
    /// where they fall inside `low_hz..=high_hz` (WSJT-X searches them inside its wide graph).
    pub low_hz: i32,
    pub high_hz: i32,
    /// The receive window, oldest first: one line per decoded message, updated in place while
    /// it grows.
    pub lines: Vec<JttyLine>,
    /// The stations decoded in two separate messages a short time apart, newest first: the
    /// only calls a lookup may be offered for, and the ones the Needed board hears.
    pub heard: Vec<JttyHeard>,
    /// Why receiving stopped or restarted, to show the operator (`None` when there is nothing
    /// to say since the last arm or clear).
    pub notice: Option<String>,
    /// The transmitter.
    pub tx: JttyTxState,
}

/// What JTTY's transmitter is doing (`engine::jtty_tx`), for the cockpit's dock.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JttyTxState {
    /// Why a send would be refused right now, or `None`.
    pub refusal: Option<String>,
    /// The Tx offset, Hz (WSJT-X's Tx spin box for JTTY).
    pub tx_hz: f32,
    /// The serial number the next send carries (`%N`, and `%E` outside a contest): the contest
    /// log's in a contest that sends one, else JTTY's own.
    pub serial: u32,
    /// JTTY audio is on the air.
    pub sending: bool,
    /// A live session is running (continuous PTT, the filler between what is typed).
    pub live: bool,
    /// Segments still to go, the one on the air included (WSJT-X's "Send (3 left)").
    pub left: u32,
    /// Their text, one per line (the Send button's tooltip).
    pub pending: String,
    /// WSJT-X's queue notice: replaced characters, complete, cancelled, or why it stopped.
    pub notice: Option<String>,
    /// WSJT-X's "Frames: sent/total" for this over: frames of what was sent that are on the air,
    /// and those plus what is still queued (the filler in neither).
    pub frames_sent: u32,
    pub frames_total: u32,
    /// The newest Log QSO prompt (a send starting "TU " went out), or `None`.
    pub log_prompt: Option<JttyLogPrompt>,
    /// WSJT-X's "Message style": which of the two F-key sets F1-F8 send.
    pub style: crate::settings::JttyMessageStyle,
    /// The eight templates F1-F8 send in that style: the messages Edit keys edits.
    pub fkeys: Vec<String>,
    /// The keys' captions: the templates, in a contest with the exchange they send in place of
    /// `%E`.
    pub fkey_captions: Vec<String>,
}

/// WSJT-X's Log QSO prompt after a JTTY send starting "TU " goes out (`logQSOTimer`): whom the
/// send named and the serial it sent. A prompt only: nothing is logged unless the operator logs it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JttyLogPrompt {
    /// Numbered from 1 each session: the cockpit asks once per prompt.
    pub id: u64,
    /// The DX call the send was made with (the Call box); empty when there was none.
    pub call: String,
    /// The serial number the exchange sent (WSJT-X's `m_xSent`), before it moved on.
    pub serial: u32,
    /// When the send started on the air, UTC milliseconds.
    pub at_utc_ms: i64,
    /// The station whose prompt this one replaced while it was still unanswered (a second TU to
    /// another station): that contact is logged from the log strip, not from here.
    #[serde(default)]
    pub replaced: Option<String>,
}

/// How an answer of a Log QSO prompt went (`jtty_log_prompt_answer`): `Taken` is the first answer
/// of the prompt still asked, and the only one that lets a screen log; every other says why not.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JttyLogPromptAnswer {
    /// This answer took it: Log QSO may log the contact.
    Taken,
    /// Another answer (Log QSO or Not now, on any screen) took it first.
    Answered,
    /// The contact is in the log already, logged by another route.
    Logged,
    /// A newer TU raised a prompt of its own in its place.
    Replaced,
    /// Too old to ask, or the screen was left.
    Expired,
}

/// One message in the JTTY receive window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JttyLine {
    /// The decoder's message id: stable while the message grows.
    pub id: i64,
    /// When its first frame started, UTC milliseconds.
    pub start_utc_ms: i64,
    /// Audio frequency (Hz) and the dial it was heard on (Hz).
    pub freq_hz: f32,
    pub dial_hz: u64,
    /// SNR of its first frame, dB in 2500 Hz (WSJT-X's column).
    pub snr: i32,
    /// The text so far, as WSJT-X shows it (keep-alive filler removed).
    pub text: String,
    /// The line exactly as WSJT-X's decode pane prints it, without the optional time label:
    /// frequency, SNR and the text wrapped at 40 characters (continuations indented).
    pub line: String,
    /// `"growing" | "complete" | "expired" | "ended"`: still arriving, ended by its sender,
    /// timed out, or cut off by the reception ending.
    pub state: String,
    /// The message belongs to the RX-frequency pane (WSJT-X's right-hand pane): it was within
    /// F Tol of the Rx frequency when first heard, and stays there as it drifts.
    pub rx: bool,
    /// The calls in this line that have been decoded in two separate messages: the ones a
    /// click may look up. A call not listed here has been heard once, and may be a false
    /// decode.
    pub confirmed_calls: Vec<String>,
    /// A message this station SENT (WSJT-X shows each in the QSO Frequency pane as it starts on
    /// the air, its SNR column blank): `snr` is 0 and `line` has no SNR.
    pub tx: bool,
    /// A message found by decoding again (WSJT-X's review), and which review: the panes show
    /// each review's lines together under a heading. Absent for live reception.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<u64>,
}

/// A JTTY station decoded in two separate messages a short time apart, at its latest message
/// that named it as the sender (WSJT-X's spot shape: `CQ|DE|<call> <sender> [grid]`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JttyHeard {
    pub call: String,
    /// The RF frequency it was heard on: dial + audio frequency, Hz.
    pub freq_hz: u64,
    /// The band of `freq_hz` (`"20m"`), or `""` off the band table.
    pub band: String,
    pub snr: i32,
    /// A locator the message carried after the sender, if any.
    pub grid: Option<String>,
    /// When that message started, UTC milliseconds.
    pub at_utc_ms: i64,
}

/// A single chat message (inbound or outbound) within a conversation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub from: Option<String>,
    pub to: Option<String>,
    pub text: String,
    pub slot: u64,
    pub directed_to_me: bool,
    pub outbound: bool,
    pub snr: Option<i32>,
    pub freq_hz: Option<f32>,
    pub dt_sec: Option<f32>,
    pub tier: Option<Tier>,
    /// `Some((have, tot))` for an INBOUND message that never fully arrived — the chunks that
    /// did land. The thread shows "2 of 3 received" rather than the message never appearing at
    /// all. A chat client does not silently swallow a message.
    #[serde(default)]
    pub incomplete: Option<(usize, usize)>,
    /// For an OUTBOUND directed message: the recipient acknowledged receipt (an id-bearing
    /// RR73 ACK came back). Drives a REAL "Delivered ✓" instead of the old heuristic.
    #[serde(default)]
    pub delivered: bool,
    /// For an OUTBOUND directed message: the store chunk-id char assigned to it, so an
    /// id-bearing ACK confirms exactly this message (no FIFO guessing). `None` for inbound
    /// + broadcasts.
    #[serde(default)]
    pub ack_id: Option<char>,
    /// For an OUTBOUND directed message: transmit cycles used so far (bounded by
    /// `chat_max_cycles`) — drives the bubble's "sending k/N". 0 while still held.
    #[serde(default)]
    pub attempts: u32,
    /// For an OUTBOUND directed message: implicitly confirmed — after it transmitted, the
    /// peer sent a COMPLETE directed message back to us (they demonstrably hear us). The
    /// resend schedule stopped. Weaker than `delivered` (shown as "confirmed", never
    /// "Delivered ✓" — that stays reserved for the id-bearing RR73).
    #[serde(default)]
    pub confirmed: bool,
    /// For an OUTBOUND directed message: terminal "sent N times, never acknowledged".
    /// The resend schedule stopped; a LATE RR73 within the grace window may still flip
    /// this to `delivered`. Drives the bubble's "no ack" state + tap-to-resend.
    #[serde(default)]
    pub no_ack: bool,
    /// For an OUTBOUND directed message: still HELD in the store-and-forward queue, never
    /// yet released on the air because the recipient hasn't been heard. Cleared the moment
    /// the message first transmits. `false` for inbound + broadcasts.
    ///
    /// This is the distinction the operator can't otherwise see: EVERY directed message goes
    /// through store-and-forward (`send_message` has no send-now path), so "held, going
    /// nowhere" and "transmitted, awaiting ACK" both used to render an identical "✓ Sent".
    #[serde(default)]
    pub stored: bool,
    /// For an OUTBOUND directed message: it was HELD when the app last closed and could NOT be
    /// restored to the store-and-forward queue — so it will never transmit, and the operator
    /// must re-send it. Set at load time. With the pending_msgs.json journal now persisting the
    /// queue, this is RARE: it fires only for a message queued before the journal existed, or a
    /// missing/corrupt journal. A held message that IS restored keeps `stored` and transmits
    /// when the peer is next heard (the point of store-and-forward).
    ///
    /// This exists so the app stops asserting something false. Clearing `stored` alone made a
    /// never-transmitted message render as a plain "Sent" — trading a VISIBLE broken promise
    /// for an INVISIBLE one, which is worse: the operator believes it went out and never re-sends.
    #[serde(default)]
    pub abandoned: bool,
}

/// A per-peer thread of chat messages.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub peer: String,
    pub messages: Vec<ChatMessage>,
}

/// Current state of the active link to a peer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkState {
    pub tier: Tier,
    /// The active tier's T/R period in seconds. The Fast Graph needs it (its X axis is one
    /// period wide) and the UI must not hardcode it — MSK144's is a 5/10/15/30 setting, and
    /// `decodeHistory.ts` mislabelled period boundaries for years by assuming 15.
    #[serde(default)]
    pub period_secs: f64,
    pub snr_db: f32,
    pub dt_sec: f32,
    pub freq_hz: f32,
    pub rv: i32,
    pub state: String,
    pub quality: f32,
}

/// Where the engine's decodes come from — the user-selectable native-vs-companion
/// switch. `Native` decodes locally captured audio; `Companion` rides an upstream
/// WSJT-X/JTDX/MSHV decode stream over UDP.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceKind {
    #[default]
    Native,
    Companion,
}

/// A compact per-radio summary for the multi-radio switcher (dual-radio). One per enabled radio
/// (the active radio always, even if its profile is disabled);
/// the ACTIVE radio carries live state, the others their last-known band/frequency (they're not
/// connected in the active-only model). Absent/1-element ⇒ the UI renders single-radio, unchanged.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RadioSummary {
    pub id: u32,
    pub name: String,
    pub band: String,
    pub dial_mhz: f64,
    pub sideband: String,
    pub is_active: bool,
    /// Live CAT health for the active radio; `None` for a not-connected radio.
    pub cat_ok: Option<bool>,
    /// A NON-active radio whose CAT Nexus refused to start: a declared Hardware serial handshake
    /// on a port where RTS keys a transmitter. The switcher pill gives that reason. ABSENT when
    /// false, so every snapshot without a refusal is byte-identical.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cat_refused: bool,
    /// A NON-active radio whose serial port Nexus kept shut because it could not confirm that the
    /// RTS and DTR lines would be held low. The switcher pill says so. ABSENT when false.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cat_unconfirmed: bool,
    /// Live S-meter (dB rel S9) for the active radio; `None` otherwise.
    pub smeter_db: Option<i32>,
    pub transmitting: bool,
    /// The bands this radio covers (empty = all) — for auto-routing (P4) + a coverage hint.
    pub bands: Vec<String>,
}

/// ⭐ THE RADIO'S RECEIVERS — Main always, the Sub only where this build OFFERS one.
///
/// The engine's one model of them (`Engine::receivers`) on the wire, built from it on every
/// snapshot — never a second copy kept here or anywhere else.
///
/// ⛔ ADDITIVE. Every flat single-receiver field of [`RadioStatus`] keeps its storage, its name
/// and its meaning, and `main` is those same values read again (a test holds them equal, key
/// by key). The flat fields go only once every consumer has moved; the Remote page is the last,
/// and its deploy is the operator's.
///
/// ⚠️ A PAGE OLDER THAN THE STATION IGNORES THIS, and a page NEWER than the station must treat
/// its absence as "this station predates receivers", never as "one receiver": a relay deploy
/// puts the hosted page ahead of every station in the field.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiversDto {
    /// The receiver CAT describes by default. Always present.
    pub main: ReceiverDto,
    /// Present only where this build offers a second receiver for the active radio — a
    /// confirmed independent one (rulings D2, D10). A Sub the radio has and nothing here can
    /// read is still present, every unread value `None` (the configured-but-silent state
    /// [`AmpStatusDto`]'s `linked: false` has).
    #[serde(default)]
    pub sub: Option<ReceiverDto>,
    /// Does the radio HAVE a second receiver, three-state (D3) — the reason whenever `sub` is
    /// `None`. `unknown` is no vendor statement read, NEVER a no, and no Sub is offered on it.
    /// `absent` is a vendor-sourced single receiver. `present` with no `sub` is a second
    /// receiver this build does not offer (a shared front end, category 2).
    pub sub_capability: CapStateDto,
    /// D6 — may the two receivers sit where they sit now. `None` with no Sub. `unknown` is NOT
    /// a refusal: only `refused` may stop anything.
    #[serde(default)]
    pub pairing: Option<PairingDto>,
    /// Can Nexus COMMAND the Sub's controls on the CAT path serving this radio — i.e. can a
    /// command there name the Sub at all. `None` = not known (no Sub, or the radio loop has
    /// not said yet), which offers nothing: a control that cannot reach its receiver is worse
    /// than one that is not drawn.
    #[serde(default)]
    pub sub_commandable: Option<bool>,
    /// How the CAT path serving this radio READS the Sub back: `"live"` (named on the wire,
    /// read every second — the IC-7610), `"onRequest"` (each read selects the Sub and hands the
    /// selection back — the IC-9700: read on the operator's Read, or slowly while the dial is
    /// still). ABSENT where nothing reads the Sub, so every other radio's snapshot is unchanged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub_read_route: Option<SubReadRouteDto>,
    /// The operator pressed Read and the radio loop has not answered yet. Absent with no route.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub_read_pending: Option<bool>,
    /// The operator's "Read the sub receiver" choice (`Settings::sub_read_mode`): `"off"`,
    /// `"onRequest"` or `"slowly"`, so the Sub row can show it and say when reads are off.
    /// Absent with no route, like the two above.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub_read_mode: Option<crate::settings::SubReadMode>,
    /// The receivers the radio numbers itself — a FlexRadio's slices, ours and other clients',
    /// in the radio's order, each with `id: "slice"` and its `index`. Only Nexus's own Flex client
    /// reports them. ABSENT, not empty, on every other radio, so a Main/Sub radio's snapshot is
    /// byte-identical to the one before this field existed; a page reads its absence as "no
    /// numbered receivers", never as "no receivers".
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub set: Vec<ReceiverDto>,
}

/// ONE RECEIVER'S VALUES. Every field is named exactly as the flat [`RadioStatus`] field it
/// mirrors, so a consumer moving from `radio.dialMhz` to `radio.receivers.main.dialMhz` finds
/// the same key and the same encoding.
///
/// `None` means NOT KNOWN — never "off", never zero. On the Sub that is everything no CAT path
/// reads back: it carries what the engine knows and what the radio last reported
/// (`engine::sub_readback`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiverDto {
    /// Which receiver this is.
    pub id: ReceiverIdDto,
    /// D7 — which of the radio's receive stages THIS receiver may be credited with.
    /// ⛔ Attribution, never existence: `own` on a DSP does not say the radio has a DSP.
    pub stages: RxStagesDto,
    #[serde(default)]
    pub dial_mhz: Option<f64>,
    /// The band label; `""` off the bands, the flat field's own convention.
    #[serde(default)]
    pub band: Option<String>,
    #[serde(default)]
    pub sideband: Option<String>,
    #[serde(default)]
    pub sideband_override: Option<String>,
    #[serde(default)]
    pub rig_mode: Option<String>,
    /// This receiver's A/B selection, `"A"` | `"B"` (D5: each receiver has its own pair).
    #[serde(default)]
    pub active_vfo: Option<String>,
    #[serde(default)]
    pub rit_hz: Option<i32>,
    #[serde(default)]
    pub refused_dial_mhz: Option<f64>,
    /// Receive coverage, MHz, inclusive. `None` = unknown and fails OPEN — where the flat
    /// field has to spell the same thing as an empty list.
    #[serde(default)]
    pub rx_ranges_mhz: Option<Vec<(f64, f64)>>,
    #[serde(default)]
    pub smeter_db: Option<i32>,
    #[serde(default)]
    pub agc: Option<String>,
    #[serde(default)]
    pub refused_agc: Option<String>,
    #[serde(default)]
    pub filter_width_hz: Option<u32>,
    #[serde(default)]
    pub nb: Option<bool>,
    #[serde(default)]
    pub nr: Option<bool>,
    #[serde(default)]
    pub nr_level: Option<f32>,
    #[serde(default)]
    pub notch: Option<bool>,
    #[serde(default)]
    pub manual_notch: Option<bool>,
    #[serde(default)]
    pub notch_freq_hz: Option<f32>,
    #[serde(default)]
    pub rf_gain: Option<f32>,
    #[serde(default)]
    pub squelch: Option<f32>,
    #[serde(default)]
    pub att_db: Option<u8>,
    #[serde(default)]
    pub preamp_db: Option<u8>,
    #[serde(default)]
    pub att_steps_db: Option<Vec<u8>>,
    #[serde(default)]
    pub preamp_steps_db: Option<Vec<u8>>,
    #[serde(default)]
    pub af_gain: Option<f32>,
    #[serde(default)]
    pub scope_mode_code: Option<u32>,
    #[serde(default)]
    pub scope_fix_start_mhz: Option<f64>,
    #[serde(default)]
    pub scope_span_refused: Option<String>,
    #[serde(default)]
    pub scope_error: Option<String>,
    // ── A numbered receiver's own: ABSENT on Main and the Sub (byte-identical snapshots) ──
    /// The radio's index for this receiver, with `id: "slice"` (0 is slice A).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<u8>,
    /// The radio's letter for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter: Option<String>,
    /// Whose it is: `"ours"` | `"foreign"` | `"unknown"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<RxOwnerDto>,
    /// It is the receiver the radio transmits from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transmits: Option<bool>,
    /// Its audio is muted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muted: Option<bool>,
}

/// How the Sub is read back — `"live"` | `"onRequest"` (`engine::sub_readback::SubReadRoute`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SubReadRouteDto {
    Live,
    OnRequest,
}

impl From<crate::engine::sub_readback::SubReadRoute> for SubReadRouteDto {
    fn from(r: crate::engine::sub_readback::SubReadRoute) -> Self {
        match r {
            crate::engine::sub_readback::SubReadRoute::Live => SubReadRouteDto::Live,
            crate::engine::sub_readback::SubReadRoute::OnRequest => SubReadRouteDto::OnRequest,
        }
    }
}

/// Which receiver — `"main"` | `"sub"` | `"slice"` (a receiver the radio numbers itself; its
/// number is the receiver's `index`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReceiverIdDto {
    Main,
    Sub,
    Slice,
}

/// Whose a receiver is — `"ours"` | `"foreign"` | `"unknown"` (`engine::receivers::RxOwner`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RxOwnerDto {
    Ours,
    Foreign,
    Unknown,
}

impl From<crate::engine::receivers::RxOwner> for RxOwnerDto {
    fn from(o: crate::engine::receivers::RxOwner) -> Self {
        match o {
            crate::engine::receivers::RxOwner::Ours => RxOwnerDto::Ours,
            crate::engine::receivers::RxOwner::Foreign => RxOwnerDto::Foreign,
            crate::engine::receivers::RxOwner::Unknown => RxOwnerDto::Unknown,
        }
    }
}

/// Whose stage it is — `"own"` | `"sharedWithMain"` | `"unknown"` (`dualrx::StageOwner`).
/// `unknown` is never a "no".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StageOwnerDto {
    Own,
    SharedWithMain,
    Unknown,
}

/// The three receive stages a vendor speaks to, one owner each (`dualrx::RxStage`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RxStagesDto {
    /// Attenuator, preamp, RF gain, AGC.
    pub front_end: StageOwnerDto,
    /// Filter width, NB, NR, the automatic and manual notches.
    pub dsp: StageOwnerDto,
    /// AF gain and squelch.
    pub audio: StageOwnerDto,
}

/// `"present"` | `"absent"` | `"unknown"` — the same three words, and the same rule, as
/// `rigControls.ts`'s `CapState`: collapsing UNKNOWN into ABSENT is forbidden.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CapStateDto {
    Present,
    Absent,
    Unknown,
}

/// D6's answer for the two receivers where they sit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingDto {
    pub state: PairingStateDto,
    /// The vendor-sourced sentence, only when `state` is `refused`.
    #[serde(default)]
    pub reason: Option<String>,
}

/// `"allowed"` | `"refused"` | `"unknown"`. Only `refused` may stop anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PairingStateDto {
    Allowed,
    Refused,
    Unknown,
}

impl From<crate::dualrx::ReceiverId> for ReceiverIdDto {
    fn from(id: crate::dualrx::ReceiverId) -> Self {
        match id {
            crate::dualrx::ReceiverId::Main => ReceiverIdDto::Main,
            crate::dualrx::ReceiverId::Sub => ReceiverIdDto::Sub,
        }
    }
}

impl From<crate::dualrx::StageOwner> for StageOwnerDto {
    fn from(o: crate::dualrx::StageOwner) -> Self {
        match o {
            crate::dualrx::StageOwner::Own => StageOwnerDto::Own,
            crate::dualrx::StageOwner::SharedWithMain => StageOwnerDto::SharedWithMain,
            crate::dualrx::StageOwner::Unknown => StageOwnerDto::Unknown,
        }
    }
}

impl From<crate::dualrx::CapState> for CapStateDto {
    fn from(c: crate::dualrx::CapState) -> Self {
        match c {
            crate::dualrx::CapState::Present => CapStateDto::Present,
            crate::dualrx::CapState::Absent => CapStateDto::Absent,
            crate::dualrx::CapState::Unknown => CapStateDto::Unknown,
        }
    }
}

impl From<crate::dualrx::Pairing> for PairingDto {
    fn from(p: crate::dualrx::Pairing) -> Self {
        match p {
            crate::dualrx::Pairing::Allowed => PairingDto {
                state: PairingStateDto::Allowed,
                reason: None,
            },
            crate::dualrx::Pairing::Refused(why) => PairingDto {
                state: PairingStateDto::Refused,
                reason: Some(why.to_string()),
            },
            crate::dualrx::Pairing::Unknown => PairingDto {
                state: PairingStateDto::Unknown,
                reason: None,
            },
        }
    }
}

impl From<&crate::engine::receivers::Receiver> for ReceiverDto {
    fn from(r: &crate::engine::receivers::Receiver) -> Self {
        use crate::engine::receivers::RxId;
        let (id, index) = match r.id {
            RxId::Main => (ReceiverIdDto::Main, None),
            RxId::Sub => (ReceiverIdDto::Sub, None),
            RxId::Slice(n) => (ReceiverIdDto::Slice, Some(n)),
        };
        ReceiverDto {
            id,
            index,
            letter: r.letter.clone(),
            owner: r.owner.map(RxOwnerDto::from),
            transmits: r.transmits,
            muted: r.muted,
            stages: RxStagesDto {
                front_end: r.stages.front_end.into(),
                dsp: r.stages.dsp.into(),
                audio: r.stages.audio.into(),
            },
            dial_mhz: r.dial_mhz,
            band: r.band.clone(),
            sideband: r.sideband.clone(),
            sideband_override: r.sideband_override.clone(),
            rig_mode: r.rig_mode.clone(),
            // The flat field's own encoding, so the two read alike.
            active_vfo: r
                .active_vfo_b
                .map(|b| if b { "B" } else { "A" }.to_string()),
            rit_hz: r.rit_hz,
            refused_dial_mhz: r.refused_dial_mhz,
            rx_ranges_mhz: r.rx_ranges_hz.as_ref().map(|ranges| {
                ranges
                    .iter()
                    .map(|(lo, hi)| (*lo as f64 / 1_000_000.0, *hi as f64 / 1_000_000.0))
                    .collect()
            }),
            smeter_db: r.smeter_db,
            agc: r.agc.clone(),
            refused_agc: r.refused_agc.clone(),
            filter_width_hz: r.filter_width_hz,
            nb: r.nb,
            nr: r.nr,
            nr_level: r.nr_level,
            notch: r.notch,
            manual_notch: r.manual_notch,
            notch_freq_hz: r.notch_freq_hz,
            rf_gain: r.rf_gain,
            squelch: r.squelch,
            att_db: r.att_db,
            preamp_db: r.preamp_db,
            att_steps_db: r.att_steps_db.clone(),
            preamp_steps_db: r.preamp_steps_db.clone(),
            af_gain: r.af_gain,
            scope_mode_code: r.scope_mode_code,
            scope_fix_start_mhz: r.scope_fix_start_mhz,
            scope_span_refused: r.scope_span_refused.clone(),
            scope_error: r.scope_error.clone(),
        }
    }
}

impl From<&crate::engine::receivers::Receivers> for ReceiversDto {
    fn from(rs: &crate::engine::receivers::Receivers) -> Self {
        ReceiversDto {
            main: ReceiverDto::from(&rs.main),
            sub: rs.sub.as_ref().map(ReceiverDto::from),
            sub_capability: rs.sub_capability.into(),
            pairing: rs.pairing.map(PairingDto::from),
            // The engine's model does not carry it; the radio loop reports it.
            sub_commandable: None,
            sub_read_route: None,
            sub_read_pending: None,
            sub_read_mode: None,
            set: rs.set.iter().map(ReceiverDto::from).collect(),
        }
    }
}

/// A streamed Remote operator's microphone over, as the Phone cockpit's PTT shows it: `Armed` by
/// their press and waiting for their voice (the audio design's M1), then `Keyed` by it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StreamMic {
    Armed,
    Keyed,
}

/// A streamed microphone over the station's own stall ended ([`RadioStatus::stream_mic_ended`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StreamMicEnded {
    /// The radio answered over CAT too slowly.
    RadioSlow,
    /// The station did not keep up, and it was not the radio it waited on.
    StationSlow,
}

/// Why a streamed Remote operator's held PTT would not key the station right now, as the Phone
/// cockpit and the client banner show it beside the PTT control. DISPLAY ONLY: it names the first
/// gate [`crate::engine::Engine::arm_remote_mic`] would hit, in that order, and once a press is
/// armed and keyed it is `None`. Nothing keys, refuses or releases on it — it only explains a
/// press that did nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PttRefusal {
    /// The station is not in Phone.
    NotPhone,
    /// Transmit is not enabled at the station (the Enable-TX latch is off).
    TxDisabled,
    /// The emitted frequency is outside this station's licence privileges here.
    OutsideLicence,
    /// FreeDV is Phone's mode, which only the PTT at the station sends.
    FreedvNotYet,
    /// The station is sending a tune carrier.
    Tuning,
    /// Another source holds the transmitter (a key at the shack, an FT over, the voice keyer…).
    OtherOwner,
    /// The station is repairing its clock, which holds transmit.
    ClockRepair,
    /// This device signed in moments ago and is held from transmit until it is approved at the
    /// station (the 2026-10-23 sign-in decision).
    OnHold,
    /// There is no live transmit presence for this computer (the link dropped).
    NoPresence,
    /// No microphone feed is set up on this computer for the audio to come from.
    NoFeed,
    /// The over is armed, but no microphone audio has arrived to key it.
    NoAudio,
}

/// The controlling device's transmit hold, as [`RadioStatus::tx_hold`] shows it. DISPLAY ONLY.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxHold {
    /// The station holds a confirmed notice to the device's owner.
    pub owner_notified: bool,
    /// Seconds, rounded up, until the hold lifts by itself: sent only when the owner was notified
    /// and the device's window is all that holds it. Without a notice, only Allow to transmit at
    /// the station lifts it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_secs: Option<u64>,
}

/// Which kind of problem the station's audio-error line reports ([`RadioStatus::audio_error_kind`]).
/// Named by the line's writer beside its sentence, so the UI never reads the sentence to learn what
/// it is about. The words, and how loudly each is shown, are the UI's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioErrorKind {
    /// The radio loop ended: nothing is sent or received until Nexus restarts.
    EngineStopped,
    /// The sound card failed to open, or stopped delivering and is being reopened.
    SoundCard,
    /// No receive audio is arriving: a reopened card that has not delivered yet, or a capture
    /// that delivers nothing but digital zero.
    NoReceiveAudio,
    /// The rig did not accept a PTT key: it answered no.
    Ptt,
    /// The rig did not answer a PTT key in time: not a refusal, but the key is not confirmed.
    PttUnconfirmed,
    /// An unkey the radio has not confirmed: a Tune's release it did not take, or any unkey still
    /// owed seconds after Nexus let go. The radio may still be on the air; Nexus keeps sending the
    /// unkey until it is taken, and the line goes then.
    UnkeyUnconfirmed,
    /// Transmit is held for a split off the radio has not been sent yet, because it reports it is
    /// transmitting.
    SplitOffHeld,
    /// Flex native audio was selected and none arrived, so receive went back to the sound card.
    FlexAudio,
    /// The Flex native panadapter is switched on with no radio address to start it on.
    FlexAddress,
    /// The headphone monitor could not open, or is held off because its output is the rig's TX
    /// device.
    Monitor,
    /// The voice-message mic could not open; a recording uses the shared input instead.
    VoiceMic,
    /// A recording could not be written: a QSO recording that could not start, or a period's WAV.
    Recording,
    /// A decode crashed and was contained; that period is lost and receive continues.
    DecodeCrash,
}

/// A slot over's key the radio did not accept ([`RadioStatus::slot_key_refused`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotKeyRefused {
    /// When, in Unix seconds.
    pub at: u64,
    /// What came back for the key, in the rig link's own words. Data: shown as it is, never
    /// translated.
    pub why: String,
    /// Set when Nexus's own Flex client kept the key off the air itself, for where the radio takes
    /// its transmit audio from: the UI says that in its own words. Absent for every other refusal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flex_audio: Option<FlexAudioRefusal>,
    /// Set when Nexus kept the key off the air itself because the sound card's transmit audio
    /// output would not open (`why` is then the sound card's own error): the radio refused
    /// nothing, so the UI says so in its own words. Absent for every other refusal.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_audio_failed: bool,
    /// Set when Nexus kept the key off the air itself because the radio did not take Split
    /// Operation's TX frequency (`why` is then the rig link's answer to that write): the PTT was
    /// never asked for, so the UI says so in its own words. Absent for every other refusal.
    #[serde(default, skip_serializing_if = "is_false")]
    pub split_failed: bool,
    /// With `split_failed`: the over was refused because Nexus could not confirm the radio's SPLIT
    /// is off after letting go of its own split. The UI says how to clear it. Absent otherwise.
    #[serde(default, skip_serializing_if = "is_false")]
    pub split_off_unconfirmed: bool,
    /// With `split_failed`: the over was refused because Split Operation Fake It read the radio's
    /// split ON. The UI says to turn SPLIT off on the radio. Absent otherwise.
    #[serde(default, skip_serializing_if = "is_false")]
    pub split_reads_on: bool,
    /// With `split_reads_on`: that ON is only remembered, as last seen: the read the over made got
    /// no answer or could not be sent. The UI points at the CAT connection too. Absent otherwise.
    #[serde(default, skip_serializing_if = "is_false")]
    pub split_on_remembered: bool,
    /// With `split_reads_on`: that ON is OmniRig's answer for a split it has not read yet, so the
    /// radio may well be simplex. The UI says OmniRig has not read it yet. Absent otherwise.
    #[serde(default, skip_serializing_if = "is_false")]
    pub split_unread: bool,
    /// Set when Nexus kept the key off the air itself because the radio, moved off Nexus's mode by
    /// hand, did not take that mode or its dial again (`why` names both, with the rig link's
    /// answer): the PTT was never asked for, so the UI says so in its own words. Absent for every
    /// other refusal.
    #[serde(default, skip_serializing_if = "is_false")]
    pub mode_failed: bool,
}

/// What a FlexRadio reports about its own tune carrier, while Nexus's Flex client tunes with it
/// ([`RadioStatus::flex_tune`]). Read and shown; Nexus writes neither.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlexTune {
    /// The radio's tune power, 0–100 % (`transmit tunepower`), as SmartSDR sets it: the level the
    /// carrier keys at. `None` until the radio reports it.
    #[serde(default)]
    pub power_pct: Option<u8>,
    /// The radio's own transmit timeout in milliseconds (`interlock timeout`), 0 when it is off:
    /// the only thing that ends the carrier if Nexus or the network fails during a tune. `None`
    /// until the radio reports it.
    #[serde(default)]
    pub tx_timeout_ms: Option<u64>,
}

/// What is shown beside the ATU while Nexus's Flex client runs a FlexRadio's own tuner
/// ([`RadioStatus::flex_atu`]). Read and shown; Nexus writes none of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlexAtu {
    /// The radio's tune power and its own transmit timeout, as beside Tune: an ATU cycle is the
    /// radio's own carrier, and only the radio's timeout ends it if Nexus or the network fails
    /// during one.
    #[serde(default)]
    pub tune: FlexTune,
    /// The radio's ATU status as it reports it (`atu status`): `TUNE_SUCCESSFUL`, `TUNE_FAIL`, …,
    /// the radio's own word, shown as it is. `None` until the radio reports one.
    #[serde(default)]
    pub status: Option<String>,
    /// Why Nexus's last ATU press started no cycle, in words for the ATU line: the radio's refusal
    /// in its reply, or the client's own (XIT on, …). `None` once a press goes out.
    #[serde(default)]
    pub refused: Option<String>,
}

/// Why Nexus's own Flex client kept a slot over's key off the air
/// ([`SlotKeyRefused::flex_audio`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlexAudioRefusal {
    /// The transmit slice's mode, in the radio's own word (`DIGU`). Data, never translated.
    pub mode: String,
    pub cause: FlexAudioCause,
}

/// What kept a key off the air ([`FlexAudioRefusal`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FlexAudioCause {
    /// Native audio is on, and the radio does not take its transmit audio from Nexus's DAX yet: it
    /// takes it from its mic input, or Nexus's DAX transmit stream does not exist yet.
    NotYetDax,
    /// Native audio is off, and the radio still takes its transmit audio from the DAX Nexus set
    /// while it was on, which nothing feeds until the operator's own setting, its mic input, is
    /// back.
    DaxUnfed,
    /// A voice over, and the radio still takes its transmit audio from the DAX Nexus set (for a
    /// digital mode, or while native audio was on) in place of its mic input, until Nexus puts the
    /// mic back.
    MicNotBack,
}

/// The operator's PTT that Nexus's own Flex client kept off the air because the radio still took
/// its transmit audio from the DAX Nexus set, not its mic ([`RadioStatus::ptt_refused`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PttRefused {
    /// When, in Unix seconds.
    pub at: u64,
    /// The transmit slice's mode, in the radio's own word (`USB`). Data, never translated.
    pub mode: String,
}

/// A computer-microphone over that ended, or never keyed, for a reason the operator did not choose
/// ([`RadioStatus::pc_mic_ended`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcMicEnded {
    /// When, in Unix seconds.
    pub at: u64,
    pub cause: PcMicCause,
}

/// Why a computer-microphone over ended or never keyed ([`PcMicEnded`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PcMicCause {
    /// No microphone is chosen for this radio.
    NoDevice,
    /// The chosen microphone is the radio's own receive input: its audio would be the band.
    SameAsReceive,
    /// The microphone would not open.
    OpenFailed,
    /// The microphone went away (or the system stopped it) during the over.
    DeviceLost,
    /// No audio came from the microphone for longer than the over's gap.
    NoAudio,
    /// The radio answered over CAT too slowly for the over to be kept on the air, the microphone's
    /// audio arriving all along.
    RadioSlow,
    /// Nexus did not get to the over in time, and it was not the radio it waited on.
    StationSlow,
    /// PTT was held and let go, and the microphone sent nothing but digital silence the whole
    /// time, or nothing at all (muted, or kept from Nexus by the system's privacy setting): the
    /// radio was never keyed.
    Silent,
    /// The over reached its 10-minute ceiling.
    Ceiling,
    /// The TX watchdog tripped.
    Watchdog,
    /// Something else held the transmitter at the press (a voice-keyer message, among others).
    Busy,
    /// Nexus's own Flex client had given the radio its own mic, which audio Nexus plays does not
    /// reach, and the radio did not switch to DAX for the over within the client's confirm window:
    /// nothing was keyed.
    FlexMic,
    /// The chosen microphone carries another radio's receive audio (its receive input, or a Flex
    /// DAX receive channel).
    RadioReceive,
    /// The chosen microphone is a loopback or a virtual cable: what this computer plays, Nexus's
    /// transmit audio among it, would come back in.
    Loopback,
    /// A transmit condition went down during the over (TX off, the licence, a tune, leaving Phone,
    /// the switch, the radio, the microphone or the transmit audio route).
    GateDown,
    /// The radio was unkeyed under the over, or was not Nexus's to key (a handoff, a CAT hold, a
    /// radio switch).
    Interrupted,
    /// The radio did not accept the key.
    KeyRefused,
    /// The radio's transmit audio output (the sound card that carries the voice to the radio)
    /// would not open, so the radio was not keyed: it would have gone on the air with no audio.
    TxAudio,
    /// The chosen microphone cannot be told apart from an input that may carry the band (a sound
    /// server's default input, receive on the system default, an input routed by a sound
    /// configuration file, or a card by a number this computer cannot resolve).
    Unsure,
}

/// A voice-keyer message Nexus's own Flex client dropped without keying the radio
/// ([`RadioStatus::voice_dropped`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceDropped {
    /// When, in Unix seconds.
    pub at: u64,
    pub cause: VoiceDropCause,
}

/// Why a voice-keyer message was dropped ([`VoiceDropped`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VoiceDropCause {
    /// The radio did not report taking its transmit audio from DAX within 2 seconds of the press,
    /// or no longer took it when the message was to key.
    NoDax,
    /// Something else keyed the radio, or held the transmitter, before the message could key.
    Keyed,
}

/// A split change waiting for the radio to stop transmitting ([`RadioStatus::split_waiting`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitWaiting {
    /// The split TX dial (MHz) asked for; `None` = split off.
    pub tx_mhz: Option<f64>,
}

/// What Nexus knows of the radio's VFO B with split off ([`RadioStatus::vfo_b`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VfoBStatus {
    /// VFO B's frequency; `None` where it was not read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mhz: Option<f64>,
    /// VFO B's mode, on a radio that reports one for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    /// Nexus cannot read VFO B on this radio over this connection.
    pub unreadable: bool,
    /// The radio itself has just said that split is off and that it is on VFO A, so it transmits
    /// on VFO A. Absent, which is nearly always, nothing may say where it transmits.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub split_off: bool,
}

/// An ATU press Nexus accepted that did not end in a tune-up the radio took
/// ([`RadioStatus::atu_failed`]). The button's own refusals are toasts; these happen after it
/// answered, in the radio loop, so nothing else would tell the operator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtuFailed {
    /// When, in Unix seconds.
    pub at: u64,
    pub cause: AtuFailCause,
    /// Why a [`AtuFailCause::Dropped`] press was dropped, in the gate's own words. `None` for the
    /// other causes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// [`AtuFailCause::NoAnswer`] only: the Digital section stood transmit down in case the radio
    /// is tuning (`Engine::note_atu_tune_started`). The other sections have nothing to stand down.
    #[serde(default)]
    pub stood_down: bool,
}

/// What became of an ATU press that did not end in a tune-up the radio took ([`AtuFailed`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AtuFailCause {
    /// Nothing was sent: the press went stale before the radio loop could send it, a transmit gate
    /// closed in between, or the radio connection was changing over.
    Dropped,
    /// The radio answered the tune-up with an error, so nothing is tuning.
    Refused,
    /// The tune-up went out and no answer came back: the radio may be tuning.
    NoAnswer,
}

/// A slot over's unkey the radio did not accept ([`RadioStatus::slot_unkey_failed`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotUnkeyFailed {
    /// When, in Unix seconds.
    pub at: u64,
    /// What came back for the unkey, in the rig link's own words. Data: shown as it is, never
    /// translated.
    pub why: String,
}

/// WSJT-X is the chosen signal source and its UDP address could not be opened
/// ([`RadioStatus::companion_not_opened`]). Data only: the UI owns the words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionNotOpened {
    /// The address Nexus tried to listen on.
    pub addr: String,
    /// Another program had it. Which one, the system does not say.
    pub in_use: bool,
    /// The system's own error, never translated.
    pub why: String,
}

/// A slot over Nexus ended part way through because its audio stopped reaching the radio
/// ([`RadioStatus::slot_audio_lost`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotAudioLost {
    /// When, in Unix seconds.
    pub at: u64,
}

/// The last FT8 or FT4 over Nexus dropped because the radio keyed it only after its period had
/// ended ([`RadioStatus::slot_over_dropped`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotOverDropped {
    /// When, in Unix seconds.
    pub at: u64,
    /// How long after its period had ended the radio keyed it, "1.2 s". Data: shown as it is.
    pub late: String,
    /// How many in a row, this one included.
    pub count: u32,
}

/// The radio's own scope stream, measured: see [`RadioStatus::scope_rate`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScopeRate {
    /// Complete sweeps a second over the last measuring window (a few seconds).
    pub sweeps_per_sec: f32,
    /// Sweeps that never reached a scope on screen since the stream started: pushed out of a full
    /// queue on their way from the radio, or out of the backlog a scope draws from.
    pub dropped: u64,
    /// The radio's scope SWEEP SPEED as read from it: `"fast"`, `"mid"` or `"slow"`. `None` when
    /// the radio did not answer the read. Nexus only reads it, never sets it.
    pub speed: Option<String>,
}

/// The IF shift a radio declared it can be set to, in Hz, read off its own capability list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IfShiftRange {
    pub min_hz: i32,
    pub max_hz: i32,
    /// One step of the − and + buttons. A typed shift is not rounded to it; the radio does that.
    pub step_hz: u32,
}

/// A range one of the contour's numbers was declared with (Hz for the frequency, dB for the
/// level), read off the radio's own capability list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContourRange {
    pub min: i32,
    pub max: i32,
    /// One step of the − and + buttons.
    pub step: u32,
}

/// What a radio declared about its contour: the range of each number it can be set to, `None`
/// where it gave that part no range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContourCaps {
    pub freq_range: Option<ContourRange>,
    pub level_range: Option<ContourRange>,
}

/// The radio's CONTOUR, on a radio that declared one: what it reads back (or what was just asked
/// for, until it does), and the ranges its numbers were declared with. A number with no declared
/// range is not offered at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContourStatus {
    /// On or off. `None` = not read yet.
    pub on: Option<bool>,
    /// The contour frequency in Hz. `None` = not read yet.
    pub freq_hz: Option<i32>,
    /// The contour level in dB. `None` = not read yet.
    pub level_db: Option<i32>,
    /// `None` = the radio declared no frequency range: no frequency control.
    pub freq_range: Option<ContourRange>,
    /// `None` = the radio declared no level range: no level control.
    pub level_range: Option<ContourRange>,
}

/// The radio does not hold the FM repeater shown (`RadioStatus::repeater_not_taken`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RepeaterNotTaken {
    /// It transmits on `tx_emission_mhz`, by the shift it last confirmed.
    Holds,
    /// …and its shift is not known, so neither is where it transmits.
    Unknown,
}

/// The radio's receiver following the Moon, as the FT screen shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoonSteer {
    /// `constant` or `full` (WSJT-X's "Constant frequency on Moon", "Full Doppler to DX Grid"), or
    /// `none` once the steering ended by itself.
    pub method: String,
    /// WSJT-X's Rx figure in the radio's dial, and that dial.
    pub rx_hz: i64,
    pub dial_mhz: f64,
    /// `follows`, `waiting` or `catDown`; with `none`, why it ended, a code of `moon_pick`'s.
    pub state: String,
}

/// The moonbounce modes' own controls, JT65's or Q65's, as the FT screen's More shows them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmeDecode {
    /// 0 for A, 1 for B: JT65 has A to C, Q65 A to E.
    pub submode: u8,
    /// WSJT-X's F Tol: how far either side of the RX marker a signal is looked for.
    pub ftol_hz: u32,
    /// WSJT-X's Sync threshold, -1 to 10. JT65 only, as there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync: Option<i8>,
}

/// Current radio / slot-timing status.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RadioStatus {
    pub dial_mhz: f64,
    pub band: String,
    pub sideband: String,
    /// The active operating SECTION ("digital" | "phone" | "cw" | "rtty") — live engine
    /// state, mirrored so surfaces reachable from any section (the Satellites log strip)
    /// can answer section-dependent questions (a digital-tier contact logs the TIER's
    /// mode, not the sideband it was generated on) without a settings round-trip.
    #[serde(default)]
    pub operating_mode: String,
    /// The mode the Keyboard section's contacts log under: "JTTY" on the JTTY modem, else the PSK
    /// sub-mode picked in the PSK cockpit ("PSK31" | "QPSK31"). PSK and JTTY are ONE section
    /// ("keyboard" above), so the section alone cannot say which is on the air. Always filled;
    /// read it while `operating_mode` is "keyboard". Empty from a station older than this field.
    #[serde(default)]
    pub keyboard_mode: String,
    /// The phone mode Nexus has the radio in: "ssb" | "fm" | "am" (`Engine::phone_log_mode`). Not the
    /// saved `Settings::phone_mode`, which a pick in the Mode panel or an FM channel leaves as it was.
    /// It is here so a contact logged by hand has the band, the frequency and the mode of ONE moment.
    /// Read it while `operating_mode` is "phone". Display only: nothing commands the radio from it.
    /// Always filled; empty from a station older than this field.
    #[serde(default)]
    pub phone_mode: String,
    /// The mode something other than the section holds the radio in while `operating_mode` is not
    /// "phone": "fm" | "ssb" | "cw" (`Engine::held_log_mode`), for a repeater tuned on the Repeaters
    /// screen, a satellite, and APRS; a satellite's stays after its pass. A contact logged by hand
    /// starts on it, before the section's own mode. Empty while the section's mode stands, and from a
    /// station older than this field. Display only: nothing commands the radio from it.
    #[serde(default)]
    pub held_log_mode: String,
    /// A satellite's contact was made in the section's own mode (`Engine::sat_section_mode`): its
    /// screen was opened with the bird held. Stays after the pass. The Satellites screen's log strip
    /// reads it, to which an empty `held_log_mode` says only that nothing is known. False from a
    /// station older than this field. Display only.
    #[serde(default)]
    pub sat_section_mode: bool,
    /// The SSTV screen is the operating screen in use: it has the radio on Phone's section, which it
    /// has none of its own to name, so `operating_mode` says "phone" there. Stays until the operator
    /// opens another section, so a contact logged on the Contest screen meanwhile is an SSTV one.
    /// False over the Digital section, where the FT screen's mode is still running, and from a
    /// station older than this field. Display only.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sstv: bool,
    /// The rig keyed by something that is NOT Nexus (mic PTT / straight key), read back
    /// over CAT (#57). Display-only — feeds the TX badge and the meter pane.
    #[serde(default)]
    pub rig_keyed: bool,
    /// HRD Logbook link (F4MQS): `Some(true)` last datagram delivered, `Some(false)` HRD
    /// unreachable (contacts queued), `None` forwarding off or nothing sent yet.
    #[serde(default)]
    pub hrd_link_up: Option<bool>,
    /// QSOs queued for HRD because it was unreachable — 0 when caught up.
    #[serde(default)]
    pub hrd_queued: u32,
    /// #529 TCP ADIF output's link: `Some(true)` the last contact reached the logger,
    /// `Some(false)` no logger there (contacts queued), `None` the output is off or nothing was
    /// sent yet. Left out of the snapshot while `None`, so a station without the output sends
    /// exactly what it did before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adif_tcp_link_up: Option<bool>,
    /// Contacts queued for the TCP ADIF output because its logger was not there; left out while 0.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub adif_tcp_queued: u32,
    /// The amplifier on THIS radio's amp port, when one is configured.
    ///
    /// THREE STATES, and the `Option` carries the first of them — the three the setting's own
    /// doc commits to (`settings.rs`, `amp_port`: "unconfigured shows nothing,
    /// configured-and-silent shows '—'"):
    ///
    /// - `None` — no amplifier configured on the active radio. Every amplifier surface renders
    ///   NOTHING, and the snapshot is unchanged for the overwhelming majority of stations.
    /// - `Some { linked: false, reason, .. }` — configured and not answering. The surface stays
    ///   on screen with every reading '—' and the reason named, because a readout that vanishes
    ///   on a bad poll is the rotator's shipped defect.
    /// - `Some { linked: true, .. }` — live.
    ///
    /// Display-only, and this is a safety statement rather than a note: nothing keys, unkeys,
    /// retunes or gates a transmission off this. Putting an amplifier in standby is NOT a way
    /// to stop a transmission (the exciter keeps keying and the drive passes straight through),
    /// so no field here may ever reach a cockpit's stop-line census.
    #[serde(default)]
    pub amp: Option<AmpStatusDto>,
    /// ⭐ THE RECEIVERS — Main always, the Sub where this build offers one, the three-state
    /// capability beside it. ADDITIVE: see [`ReceiversDto`]. `None` only on an `AppState`
    /// snapshot that never went through the engine, and on a station older than this field.
    #[serde(default)]
    pub receivers: Option<ReceiversDto>,
    pub transmitting: bool,
    pub slot: u64,
    pub next_slot_ms: u64,
    pub time_sync_ok: bool,
    /// RF output power fraction (0.0–1.0): the rig's read-back when CAT reports
    /// it, else the last commanded value; `None` until either exists.
    #[serde(default)]
    pub rf_power: Option<f32>,
    /// Mic gain as a 0.0–1.0 fraction — the rig's read-back, or the commanded value until the
    /// poll confirms it. `None` when the rig doesn't report it. Pairs with the ALC meter for
    /// SSB setup (raise mic gain until ALC peaks tickle the zone).
    #[serde(default)]
    pub mic_gain: Option<f32>,
    /// Noise-reduction level (0.0–1.0) — rig read-back or commanded; `None` when unsupported.
    #[serde(default)]
    pub nr_level: Option<f32>,
    /// Speech-processor depth (0.0–1.0) — the COMP toggle's level. `None` when unsupported.
    /// #95: the toggle switched the rig's PROC and nothing set how hard it worked.
    #[serde(default)]
    pub comp_level: Option<f32>,
    /// MANUAL-NOTCH FREQUENCY IN HZ — not a 0..1 fraction, which is why it is an f32 of Hz and
    /// not a level like the others. This is where the notch actually sits in the passband.
    #[serde(default)]
    pub notch_freq_hz: Option<f32>,
    /// AF GAIN (0.0–1.0) — the rig's volume control, read back or commanded; `None` when the
    /// rig doesn't report it. ⚠️ On a station whose soundcard is fed from the rig's speaker
    /// or headphone jack this is ALSO the decoder's audio level, so zero here stops
    /// FT8/RTTY/PSK. The cockpit warns at the control; nothing in the app clamps it.
    #[serde(default)]
    pub af_gain: Option<f32>,
    /// RF GAIN (0.0–1.0) — RECEIVE front-end gain. Not `rf_power` above; Hamlib calls these
    /// `RF` and `RFPOWER` and transposing them would move the transmitter.
    #[serde(default)]
    pub rf_gain: Option<f32>,
    /// SQUELCH (0.0–1.0) — normal practice on FM, and the other way a station goes silently
    /// deaf to the decoder everywhere else. `None` when the rig doesn't report it.
    #[serde(default)]
    pub squelch: Option<f32>,
    /// TRANSMIT MONITOR on/off — the rig playing your own audio back while you talk
    /// (Hamlib `MON`). `None` when the rig doesn't report it, so the toggle hides.
    #[serde(default)]
    pub monitor: Option<bool>,
    /// …and how loud it plays it (0.0–1.0, Hamlib `MONITOR_GAIN`). ⚠️ NOT `af_gain`: this
    /// one is heard only while transmitting and can never silence a decoder.
    #[serde(default)]
    pub monitor_gain: Option<f32>,
    /// ATTENUATOR in whole dB (`0` = off), read back from the rig; `None` = not reported.
    /// ⚠️ NOT a 0..1 fraction like the levels above — an input pad is decibels.
    #[serde(default)]
    pub att_db: Option<u8>,
    /// PREAMP by the dB label this radio gives it (`0` = off). On an Icom the labels are
    /// `1`/`2` (P.AMP1/P.AMP2) rather than real decibels — they are names, not gains.
    #[serde(default)]
    pub preamp_db: Option<u8>,
    /// ⭐ THE PADS AND PREAMPS THIS RADIO ACTUALLY HAS, ascending, without the implicit `0`
    /// (off) every rig has — read from the radio's own `\dump_state`.
    ///
    /// ⚠️ AN ATTENUATOR IS A LIST, NOT A SLIDER, and the lists differ by rig (an IC-7300
    /// has one 20 dB pad; an IC-7610 has 6/12/18). `None` = the radio never told us, and
    /// the UI must then offer NO control: a step that is not on the rig gets NAKed or
    /// silently rounded, and either way the front end moves by an amount the operator did
    /// not choose. An EMPTY list is the different, positive answer — no pad fitted.
    #[serde(default)]
    pub att_steps_db: Option<Vec<u8>>,
    #[serde(default)]
    pub preamp_steps_db: Option<Vec<u8>>,
    /// AGC time constant as "fast"|"mid"|"slow"; `None` when the rig doesn't report it.
    #[serde(default)]
    pub agc: Option<String>,
    /// CAT S-meter reading in dB relative to S9 (S9 = 0 dB, S1 ≈ -48, S9+20 = +20).
    /// `None` when the rig doesn't report STRENGTH over CAT, so the UI shows no meter
    /// rather than a fake one. RX-only — not refreshed while transmitting.
    #[serde(default)]
    pub smeter_db: Option<i32>,
    /// Transmit meters from the rig's CAT poll (native Icom CI-V), refreshed ONLY while
    /// keyed and `None` while receiving — the mirror image of `smeter_db`. `tx_swr` is the
    /// SWR ratio (1.0–6.0), `tx_alc` is ALC 0.0–1.0, `tx_po_w` is output power in watts,
    /// `tx_comp_db` is speech compression in dB. Each is independently absent when the rig
    /// doesn't report it, so the UI shows only the meters it actually has.
    #[serde(default)]
    pub tx_swr: Option<f32>,
    #[serde(default)]
    pub tx_alc: Option<f32>,
    /// Where the radio's own ALC zone ends on the `tx_alc` bar: `Some(0.5)` on the FT-991A,
    /// FT-710 and FTDX10, whose ALC is read on the radio's own full bar and whose zone ends at
    /// half scale; `None` where 1.0 is the top of the zone (Hamlib's ALC scales, Nexus's own Icom
    /// CI-V path, the Flex). Display only: the bar's colours follow it, never the bar.
    /// Left out of the JSON when `None`, so a snapshot without it stays byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_alc_zone: Option<f32>,
    #[serde(default)]
    pub tx_po_w: Option<f32>,
    /// `tx_po_w` is DERIVED, not the radio's own watts: the radio's Hamlib backend gives no
    /// `RFPOWER_METER_WATTS`, so its `RFPOWER_METER` (a share of the radio's meter) is shown as
    /// that share of `rated_watts` (#489). The meter marks it as an estimate, and it is never
    /// written to the log. Left out of the JSON when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_po_derived: bool,
    #[serde(default)]
    pub tx_comp_db: Option<f32>,
    /// The radio's own PA (finals) temperature in degrees CELSIUS, as its CAT interface last
    /// reported it. `None` where the radio does not report one (most do not), and then left out
    /// of the JSON, so a snapshot without it stays byte-identical. Not a transmit meter: it is
    /// read while receiving and kept across overs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pa_temp_c: Option<f32>,
    /// The radio's own TEMP meter position, 0.0 to 1.0, where the radio reports a meter and no
    /// degrees (the FTDX101's `RM9`: Yaesu publishes no degree scale for it). Shown as the
    /// radio's own meter, never converted to degrees. Left out of the JSON when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pa_temp_meter: Option<f32>,
    /// The radio's SSB transmit-bandwidth steps, in the radio's own order and front-panel words
    /// (an Icom's `WIDE`/`MID`/`NAR`; a Yaesu's is parked for now). Empty where Nexus has no CAT
    /// command for it on this radio, or the radio has not answered one yet; then the selector is
    /// hidden and the field is left out of the JSON.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tx_bw_steps: Vec<String>,
    /// Which of `tx_bw_steps` the radio says it is on, as read back. `None` until it answers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_bw: Option<String>,
    /// May the TX meters offer the speech-processor (PROC) switch: true only on a link where the
    /// switch's write is the radio maker's own command (the native Icom link's `16 44`). Left out
    /// of the JSON when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_proc_switch: bool,
    /// Can Nexus put a NUMBER to this radio's SWR — i.e. may the high-SWR cutoff be offered?
    /// True only on the two paths that convert the raw meter with a scale we can point at:
    /// the native Icom CI-V daemon, and a FlexRadio's own VITA meter stream. False everywhere
    /// else, where `tx_swr` is whatever Hamlib's `l SWR` printed, unscaled (#292 — a Xiegu
    /// reads 1.2:1 on its own meter and 6:1 here). Settings shows the cutoff disabled and says
    /// so; the engine refuses it regardless of what the UI does
    /// (`settings::swr_scale_verified`).
    #[serde(default)]
    pub swr_scale_verified: bool,
    /// The rig's actual mode read back over CAT (Hamlib name, e.g. "USB"/"LSB"/"FM").
    /// Display-only — the cockpit flags a mismatch with the commanded mode. `None` until
    /// the rig reports it.
    #[serde(default)]
    pub rig_mode: Option<String>,
    /// The operator's TRANSIENT Phone mode override ("USB"/"LSB"/"FM"), or `None` = AUTO
    /// (band-derived). Drives the cockpit mode picker's active highlight; cleared on a band change.
    #[serde(default)]
    pub sideband_override: Option<String>,
    /// The operator's PHONE (SSB/image) sub-band on the CURRENT band as an [lo, hi) MHz range,
    /// per their license class — the phone band-strip shades it so they see "where I may talk".
    /// `None` for a class with no phone privilege on the band, an Open (non-US) license, or an
    /// off-plan band. Both are set together.
    #[serde(default)]
    pub phone_seg_lo: Option<f64>,
    #[serde(default)]
    pub phone_seg_hi: Option<f64>,
    /// Rig DSP-function states over CAT. `None` = the rig doesn't report the func (hide its
    /// toggle); `Some(bool)` = supported + current on/off. Same `None = can't do it` idiom as
    /// `smeter_db`. `notch` is Hamlib's auto-notch (ANF), the one useful as a bare SSB toggle.
    #[serde(default)]
    pub nb: Option<bool>,
    #[serde(default)]
    pub nr: Option<bool>,
    #[serde(default)]
    pub notch: Option<bool>,
    #[serde(default)]
    pub comp: Option<bool>,
    #[serde(default)]
    pub vox: Option<bool>,
    /// MANUAL notch (Hamlib `RIG_FUNC_MN`) — the one you park on a heterodyne, distinct from
    /// `notch` above, which is the AUTOMATIC notch (ANF). A radio may report either, both or
    /// neither; each toggle renders only when its own field is non-null, so a rig with one
    /// shows one button. #95: only ANF was exposed, labelled "Notch", so an operator whose rig
    /// wanted a manual notch had a button that did nothing he could hear.
    #[serde(default)]
    pub manual_notch: Option<bool>,
    /// The rig's BUILT-IN ANTENNA TUNER (Hamlib `RIG_FUNC_TUNER`): `None` = the radio doesn't
    /// report one, so no ATU control is offered at all; `Some(bool)` = it has one, and the bool is
    /// whether the tuner is currently switched in-line. Same `None = can't do it` idiom as the DSP
    /// funcs above — but NOT one of them: running the tuner keys the transmitter, so it rides its
    /// own gated command (`atu_tune`), never the generic `set_rig_func`.
    #[serde(default)]
    pub atu: Option<bool>,
    /// The rig has a tuner (`atu` above) but THIS CAT path cannot START a tune-up on it — only
    /// switch it in and out. The ATU control stays visible, because the tuner and its in-line
    /// state are real, and is disabled with a reason that points at the rig's own TUNER button.
    ///
    /// NEGATIVE ON PURPOSE. A snapshot from a station older than the page leaves this field
    /// out, and `false` — "nothing says it can't" — is that station's real behaviour. The
    /// positive spelling would default a working ATU button to disabled.
    #[serde(default)]
    pub atu_start_tune_unsupported: bool,
    /// The ATU button's menu offers "Switch tuner out" (#344): the radio reports a tuner and this
    /// CAT path can switch it out (`Engine::atu_switch_out_supported` — never Nexus's own Flex
    /// client, never the native Icom path). POSITIVE ON PURPOSE: a station older than the page
    /// has no switch-out command, and `false` offers none.
    #[serde(default)]
    pub atu_switch_out: bool,
    /// Rig RX passband / filter width in Hz from CAT; `None` = unknown or the rig's own default.
    #[serde(default)]
    pub filter_width_hz: Option<u32>,
    /// The rig's IF SHIFT in signed Hz: read back, or the shift just asked for. `None` = unknown.
    #[serde(default)]
    pub if_shift_hz: Option<i32>,
    /// The IF shift range and step this radio declared. `None` = it offers no shift on this
    /// link, and the UI draws no control.
    #[serde(default)]
    pub if_shift_range: Option<IfShiftRange>,
    /// Where the MANUAL NOTCH sits as a POSITION, 0.0 to 1.0 across the radio's notch knob, on a
    /// radio that reports no frequency for it (an Icom): read back, or the one just asked for.
    /// `None` = not reported; [`Self::notch_freq_hz`] is the other radios' answer.
    #[serde(default)]
    pub notch_pos: Option<f32>,
    /// The radio's CONTOUR (#696). `None` = it declared none on this link, and the UI draws no
    /// control.
    #[serde(default)]
    pub contour: Option<ContourStatus>,
    /// RIT (receive incremental tuning) offset in Hz — last commanded (0 = off). Optimistic.
    #[serde(default)]
    pub rit_hz: i32,
    /// XIT (transmit incremental tuning) offset in Hz — last commanded (0 = off). Optimistic.
    #[serde(default)]
    pub xit_hz: i32,
    /// This radio has NO XIT at all (`Engine::xit_supported`: the IC-9700, every radio in
    /// `settings::NO_XIT_RIGS`, and any radio reached through OmniRig), so every surface that
    /// draws XIT leaves it out and the engine refuses one aimed at it.
    ///
    /// NEGATIVE ON PURPOSE, like `atu_start_tune_unsupported`: a snapshot from a station older
    /// than the page leaves this out, and `false` (XIT offered) is how that station behaves.
    #[serde(default)]
    pub xit_unsupported: bool,
    /// Active VFO ("A" / "B") — last commanded. Optimistic (no read-back).
    #[serde(default)]
    pub active_vfo: String,
    /// Which receiver the dial belongs to, "main" or "sub", on a radio that says which one is
    /// selected. ABSENT on every other, so every snapshot without it is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub receiver: Option<String>,
    /// Goes up each time a retune was not sent because the receiver had been changed at the radio
    /// ([`crate::engine::Engine::drop_retune_for_receiver`]): the UI says so once per step. ABSENT
    /// while none has been, so every snapshot without it is byte-identical.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub receiver_moved_tick: u32,
    /// The same for a retune not sent because the radio did not say in time which receiver is
    /// selected. ABSENT while none has been.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub receiver_unsaid_tick: u32,
    /// Goes up each time a split pressed on in Nexus was not sent, because the receiver had been
    /// changed at the radio since the screen it was pressed on last showed its dial
    /// ([`crate::engine::Engine::drop_split_press`]). ABSENT while none has been.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub split_dropped_tick: u32,
    /// Goes up each time a satellite picked while the radio transmitted was refused once the key went
    /// up ([`crate::engine::Engine::hold_sat_picks`]). ABSENT while none has been.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub sat_pick_refused_tick: u32,
    /// …the last one, and why.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sat_pick_refused: Option<String>,
    /// RX input audio level (0.0–1.0), a decaying peak meter for the UI.
    #[serde(default)]
    pub rx_level: f32,
    /// Whether normal slot TX is enabled. False = Monitor-off (operator muted
    /// transmit); the engine produces no TX waveforms while this is false.
    #[serde(default = "default_true")]
    pub tx_enabled: bool,
    /// Whether the operator's license class permits transmitting at the current dial + mode.
    /// False = TX hard-blocked (outside privileges); the cockpit shows a lock indicator.
    /// Defaults true (Open / no-lockout) so an old snapshot never shows a phantom lock.
    #[serde(default = "default_true")]
    pub tx_allowed: bool,
    /// Why the radio's CAT connection refuses every transmission, when it does (the Icom network
    /// connection, receive and control only in its Beta). `tx_allowed` is false with it, and the
    /// cockpit names this reason rather than the licence's. `None` on an old snapshot.
    #[serde(default)]
    pub tx_refusal: Option<String>,
    /// The dial the next over would be EMITTED on — the confirmed split TX frequency when the
    /// rig has acknowledged one, else the operator's dial.
    ///
    /// Exists so the lock can NAME the frequency it is judging. "TX locked — this frequency is
    /// outside your license privileges" was the same sentence on every path and never said
    /// which frequency, which under split meant it was naming one the operator was not
    /// transmitting on (field report 2026-08-25). `None` on an old snapshot.
    #[serde(default)]
    pub tx_emission_mhz: Option<f64>,
    /// The radio did not take the repeater shown, or takes it only once the key is up. Skipped when
    /// it holds it, so every other snapshot is byte for byte what it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeater_not_taken: Option<RepeaterNotTaken>,
    /// Upper sideband is the only phone the licence allows where this radio transmits: 60 m, for
    /// every US class (`privileges::usb_only_phone`). The Phone cockpit greys its LSB, AM and FM
    /// picks and says why. Skipped when false, so every other snapshot is byte for byte what it was.
    #[serde(default, skip_serializing_if = "is_false")]
    pub phone_usb_only: bool,
    /// The licence lock is the phone MODE alone: the pick is LSB, AM or FM on 60 m, and a USB pick
    /// would key (`Engine::phone_mode_refused`). `tx_allowed` is false with it, and the cockpit
    /// names that rule instead of "this frequency is outside your license privileges". Skipped
    /// when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub phone_mode_refused: bool,
    /// The licence lock is another dial than the one shown: one the radio may transmit on while
    /// the operator listens on the other receiver (`Engine::other_dial_refused`). `tx_allowed` is
    /// false with it, and the cockpit names that dial. Absent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_other_dial: Option<TxOtherDial>,
    /// The lock is that the radio is on a memory channel, where it does not say on which frequency
    /// it transmits (`Engine::observe_rig_on_memory`). `tx_allowed` is false with it, and the
    /// cockpit says that and never names the licence. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_locked_on_memory: bool,
    /// The lock is that B was pressed in Nexus and the radio has not said that it transmits on VFO B
    /// (`engine/vfo_b_lock.rs`). `tx_allowed` is false with it, and the cockpit says that and never
    /// names the licence. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_vfo_b_unconfirmed: bool,
    /// …or that the radio has not confirmed VFO A, which an A press or a split asks for. The cockpit
    /// says that, and never that B was pressed. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_vfo_a_unconfirmed: bool,
    /// …or that it has not confirmed the split behind VFO A. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_split_unconfirmed: bool,
    /// …or that the satellite picked only sends, so nothing is keyed while it is picked. Skipped when
    /// false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_sat_receive_only: bool,
    /// …or that the uplink of the satellite held is not set on the radio, so a key would go out on
    /// another frequency. The CAT status or the satellite's line says why. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_sat_uplink_missing: bool,
    /// Beside it: the radio, or Nexus for it, refused that uplink, so SPLIT on is no way out. Skipped
    /// when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_sat_uplink_refused: bool,
    /// The licence lock is an XIT Nexus only remembers from before a change of radio
    /// (`Engine::remembered_xit_refused`): with the one shown the next over would be legal, and
    /// without it, or with another the radio may have, not. `tx_allowed` is false with it, and the
    /// cockpit says what helps. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_xit_remembered: bool,
    /// The licence lock is the data MODE alone, and the rule that refuses it
    /// (`Engine::data_mode_refusal`): the same over in another mode would key. `tx_allowed` is
    /// false with it, and the cockpit names the rule and the mode instead of "this frequency is
    /// outside your license privileges". Skipped when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_mode_refusal: Option<DataModeRefusal>,
    /// The lock is the US license where this radio transmits, and no reason above: whether it is the
    /// mode, the band or the class, and the way out (`Engine::licence_lock_reason`). `tx_allowed` is
    /// false with it. Skipped when `None`, so every other snapshot is byte for byte what it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_lock_reason: Option<TxLockReason>,
    /// The rig is held on an FM channel at or above 29 MHz (`Engine::fm_channel`), so FM is
    /// commanded whatever the section's own policy says: in Phone, the FM channel kept from the
    /// SSTV screen. The Phone cockpit's AUTO reads FM from it. Skipped when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub fm_channel: bool,
    /// Whether the operator is holding a steady tune carrier (for ATU / amp
    /// tuning). While true the radio plays a continuous f0 sine instead of slots.
    #[serde(default)]
    pub tuning: bool,
    /// ⭐ WHO HOLDS THE TRANSMITTER, or `None` when nobody does — the UI's copy of
    /// [`Engine::tx_owner`], carrying its [`TxOwner::busy_reason`] verbatim.
    ///
    /// This exists because the UI was GUESSING. A "may I move the VFO?" gate written as
    /// `!transmitting && !tuning` is a partial reimplementation of the arbiter, and it knows
    /// only two of its seven owners: `transmitting` is written solely by the FT slot-TX path,
    /// so manual PTT, the voice keyer, CW, RTTY and SSTV are all invisible to it. That let the
    /// dial move under a held mic key (2026-08-05). The soundcard modes were covered by
    /// accident downstream via `tx_until_ms`; manual PTT is DELIBERATELY not
    /// (`tempo_audio::service` — "a section/mode change must always reach the rig"), so there
    /// is no backstop and the UI gate is the only thing standing there.
    ///
    /// ⚠️ NEW TX GATES IN THE UI READ THIS FIELD. Do not add another flag pair and re-derive
    /// the answer — that is the bug this field exists to end. `Some(_)` means the transmitter
    /// is busy AND carries the sentence to show the operator; there is nothing to look up.
    #[serde(default)]
    pub tx_busy_reason: Option<String>,
    /// The streamed Remote operator's microphone over, `None` without one. DISPLAY ONLY: the Phone
    /// cockpit's PTT reads "Armed" for a press it made through the stream until this is `Keyed`,
    /// and the header's ON AIR sign waits while it is `Armed`, which it is only while the armed over
    /// owns the transmitter. The arbiter already counts an armed over as the owner
    /// (`tx_busy_reason`), and nothing keys, refuses or releases on this.
    #[serde(default)]
    pub stream_mic: Option<StreamMic>,
    /// The last streamed microphone over ended because the station stalled, and on what, until the
    /// next press arms; absent otherwise. DISPLAY ONLY: the driving computer's banner says it, since
    /// Stop's road, whose format is frozen, has no word for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_mic_ended: Option<StreamMicEnded>,
    /// Why a streamed Remote operator's held PTT would not key right now, or `None` when a press
    /// would (or did) key. DISPLAY ONLY ([`PttRefusal`]): the Phone cockpit and the client banner
    /// show it beside the PTT control so a press that did nothing is explained.
    #[serde(default)]
    pub ptt_refusal: Option<PttRefusal>,
    /// The device driving the station from afar is held from transmit (the 2026-10-23 sign-in
    /// decision), in every mode, or `None` when it is not (or nobody drives it). DISPLAY ONLY
    /// ([`TxHold`]): the remote PC's banner and status lane say so, with the time left only where
    /// the station would lift the hold by itself. The transmit gate reads the station's own
    /// authority, never this. Skipped when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_hold: Option<TxHold>,
    /// A voice-keyer message is queued or on the air at the station. DISPLAY ONLY: the voice
    /// keyer learns from its fall that its message has ended. Skipped when false, so every other
    /// snapshot is byte for byte what it was; a station that never says it shows the keyer no
    /// rise, so its message never reads as ended and a hide stops it.
    #[serde(default, skip_serializing_if = "is_false")]
    pub voice_playing: bool,
    /// Whether the transmit watchdog has tripped (continuous-TX limit reached)
    /// and auto-halted transmit. Cleared by re-enabling TX.
    #[serde(default)]
    pub tx_watchdog: bool,
    /// The radio did not accept the key for a slot over (FT8, FT4, JS8 and the other timed-slot
    /// modes), so the over was not sent and transmit was halted, as WSJT-X halts on a rig failure.
    /// Cleared by re-enabling TX. ABSENT until it happens, so every snapshot before one is
    /// byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_key_refused: Option<SlotKeyRefused>,
    /// The radio did not accept the unkey that ended a slot over (FT8, FT4, JS8 and the other
    /// timed-slot modes), so transmit was halted, as WSJT-X halts on a rig failure; the radio loop
    /// keeps sending the unkey until the radio takes it. Cleared by re-enabling TX. ABSENT until it
    /// happens, so every snapshot before one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_unkey_failed: Option<SlotUnkeyFailed>,
    /// A slot over (FT8, FT4, JS8 and the other timed-slot modes) lost its audio part way through:
    /// the route carrying it went (Flex native DAX audio switched off or given up on by the receive
    /// floor, or the DAX or TCI transmit route lost). Nexus ended the over there, rather than leave
    /// the radio keyed and silent for the rest of it, and halted transmit. Cleared by re-enabling
    /// TX. ABSENT until it happens, so every snapshot before one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_audio_lost: Option<SlotAudioLost>,
    /// WSJT-X is the signal source the operator chose, its UDP address could not be opened, and
    /// Nexus decodes by itself meanwhile. Until a source is opened or picked. ABSENT otherwise, so
    /// every other snapshot is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion_not_opened: Option<CompanionNotOpened>,
    /// The last FT8 or FT4 over Nexus dropped because the radio keyed it only after its period had
    /// ended (a slow CAT link: Split Operation's commands and the key took the carrier past it): it
    /// unkeyed at once, sent nothing and left TX on for the next over, as WSJT-X starts no audio
    /// once its window has closed, however many in a row (the TX watchdog is the only stop, as in
    /// WSJT-X). Shown while TX is on, until the next over the radio keys in its period or TX is
    /// turned on again. ABSENT until it happens, so every snapshot before one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_over_dropped: Option<SlotOverDropped>,
    /// The operator's last PTT press (Phone) did not key: right after the transmit slice left a
    /// digital mode, or native audio went off, the radio still took its transmit audio from the
    /// DAX Nexus set, not its mic, and Nexus's own Flex client kept the key off the air. Cleared by
    /// the next press that keys, or that fails for another reason. ABSENT until it happens, so
    /// every snapshot before one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ptt_refused: Option<PttRefused>,
    /// `Some(true)`: the PTT press the operator still holds is over, because Stop TX, TX Off or
    /// anything else that turned TX off dropped it, so the cockpit draws no ON AIR over it. It goes
    /// when PTT is let go or pressed again. ABSENT until it happens, so every snapshot before one
    /// is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ptt_dropped: Option<bool>,
    /// The last computer-microphone over (Phone, with this radio set to take the computer's
    /// microphone) that ended or never keyed for a reason the operator did not choose: no
    /// microphone set, it would not open, it went away mid-over, no audio came from it, or the
    /// ceiling or the watchdog. Cleared by the next over that keys. ABSENT until it happens, so
    /// every snapshot before one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pc_mic_ended: Option<PcMicEnded>,
    /// The last voice-keyer message Nexus's own Flex client dropped without keying the radio (Phone
    /// at the shack with native audio on, where a message waits for the radio to take DAX): the
    /// radio did not take DAX within 2 seconds, or something else keyed it first. Cleared by the
    /// next message the keyer accepts. ABSENT until it happens, so every snapshot before one is
    /// byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice_dropped: Option<VoiceDropped>,
    /// The last ATU press that did not end in a tune-up the radio took, after the button had
    /// accepted it: dropped before it was sent, refused by the radio, or sent with no answer.
    /// Cleared by the next press the button accepts. ABSENT until it happens, so every snapshot
    /// before one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub atu_failed: Option<AtuFailed>,
    /// FT8/FT4 decode depth (1=Fast, 2=Normal, 3=Deep) — mirrored into the snapshot so the Operate
    /// cockpit can show + change it live (a mid-session CPU/battery lever), not only Settings.
    #[serde(default = "default_decode_depth_dto")]
    pub decode_depth: u8,
    /// MSK144's F Tol in Hz (WSJT-X's `Ftol_MSK144`: 20, 50, 100, 150 … 500), mirrored for the
    /// FT cockpit's F Tol box and the Fast Graph's marks. The decoder looks this far either side
    /// of `rx_offset_hz`.
    #[serde(default = "default_msk144_ftol_dto")]
    pub msk144_ftol_hz: u32,
    /// What the FT screen's More shows for JT65 and Q65. ABSENT on every other tier, and on these
    /// two while the engine does not show them (`EME_CONTROLS_SHOWN`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eme_decode: Option<EmeDecode>,
    /// The Moon's Doppler steering (`engine/moon_steer.rs`). ABSENT while no method is picked and
    /// none ended by itself. With a method in it transmit is locked, and `dial_mhz` above stays the
    /// sked frequency.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub moon_steer: Option<MoonSteer>,
    /// Whether a QSO recording (audio bridge) is streaming live RX to disk. Drives the
    /// Phone cockpit's REC badge; persists across UI nav (it's loop-owned, not per-view).
    #[serde(default)]
    pub qso_recording: bool,
    /// Rig/CAT connection health: `None` = not applicable (VOX, no CAT),
    /// `Some(true)` = CAT connected (or serial port opened), `Some(false)` =
    /// CAT configured but failing. Drives the Test-CAT result + a status chip.
    #[serde(default)]
    pub cat_ok: Option<bool>,
    /// Human-readable rig/CAT status detail, e.g. "Connected — 14.074 MHz",
    /// "VOX — no CAT", or a specific error ("rigctld not reachable…").
    #[serde(default)]
    pub cat_detail: String,
    /// The radio's RECEIVE frequency ranges (MHz, inclusive `[lo, hi]` pairs) from Hamlib's
    /// capability table. **EMPTY = unknown, which means ALLOW** — no CAT, caps not probed, or a
    /// `\dump_state` we could not parse. Lets the UI avoid offering a "move the radio" control at
    /// a frequency the radio provably cannot reach (an HF-only rig and the 2 m APRS channel).
    #[serde(default)]
    pub rx_ranges_mhz: Vec<(f64, f64)>,
    /// The dial (MHz) the radio most recently REFUSED, so the UI can name it. `None` = none.
    #[serde(default)]
    pub refused_dial_mhz: Option<f64>,
    /// The AGC speed ("fast"|"mid"|"slow") the radio most recently REFUSED — Hamlib's AGC is an
    /// enum and backends do not all implement every step, MEDIUM least of all. The cockpit's
    /// segmented chip is optimistic (the rig read-back lags a poll), so without this it would
    /// keep claiming a speed the radio never took. `None` = the last AGC write was accepted.
    #[serde(default)]
    pub refused_agc: Option<String>,
    /// The CW keyer backend: "cat" (the rig generates CW → rig in CW mode) or "soundcard"
    /// (a keyed audio tone → rig deliberately in USB/LSB). Surfaced so the CW cockpit's
    /// toggle reflects the ACTUAL backend setting instead of a stale local default — that
    /// desync made CW land on USB when the persisted keyer was Soundcard.
    #[serde(default)]
    pub cw_keyer: String,
    /// The keyer speed (WPM) the engine is actually using — round-tripped so the CW
    /// cockpit's slider doesn't silently reset to 25 on every mount.
    #[serde(default)]
    pub cw_wpm: u32,
    /// Rig split: the TX dial (MHz) when split is configured (pile-up "UP n"
    /// spots), `None` = simplex. Drives the SPLIT badge.
    #[serde(default)]
    pub split_tx_mhz: Option<f64>,
    /// A split change the radio does not have yet: it was asked for while the radio transmits, and
    /// goes out when it stops. [`Self::split_tx_mhz`] is then still the split the radio has.
    /// ABSENT otherwise, so every snapshot without it is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub split_waiting: Option<SplitWaiting>,
    /// That split is the uplink of a satellite pass, which Nexus steers: a step on a digit of VFO B
    /// and a press of Split +/- are refused (`Engine::request_operator_split`).
    /// ABSENT otherwise, so every snapshot without it is byte-identical.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub split_uplink_steered: bool,
    /// The radio's VFO B while split is OFF, as the radio reports it (display only:
    /// [`Self::split_tx_mhz`] alone names a split TX dial).
    /// ABSENT until there is something to say, so every snapshot without it is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vfo_b: Option<VfoBStatus>,
    /// The station's audio-error line, one sentence: a sound card that failed to open (why the
    /// waterfall is blank), a PTT key the rig did not accept, a headphone monitor held off …
    /// [`Self::audio_error_kind`] says which.
    #[serde(default)]
    pub audio_error: Option<String>,
    /// Which kind of problem [`Self::audio_error`] is, so the status lane can head the sentence
    /// with true words and tier it by what it costs: a refused PTT key sat under "RADIO STOPPED"
    /// beside a dial and a CAT link that both worked. Written with the sentence, by its writer.
    /// ABSENT while there is no line, so every snapshot without one is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio_error_kind: Option<AudioErrorKind>,
    /// Why this station is NOT sharing its radio, when the CAT broker asked for its port and
    /// could not have it — `None` = it is serving, or sharing is switched off (#165).
    ///
    /// ⭐ IT EXISTS BECAUSE THE APP CLAIMED THE OPPOSITE. The share block prints
    /// `127.0.0.1:<port>` for any operator whose "Share this radio with other programs" switch
    /// is on, and printed it just the same when the bind had been refused — an address to paste
    /// into WSJT-X that nothing was listening on. The refusal had a good sentence written for it
    /// from the first day; it went to the connection log, which, in the reporter's words about
    /// exactly this, "is not where anyone looks".
    #[serde(default)]
    pub cat_share_error: Option<String>,
    /// The port the CAT broker is actually serving on (#165), `None` while it is not serving.
    /// Usually Settings' "Sharing port"; when another program already holds that port, the
    /// broker leaves it alone and serves on the next free one, and this is where programs must
    /// connect. ABSENT while not sharing, so a snapshot without sharing is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cat_share_port: Option<u16>,
    /// The TCI server ("Share by TCI"): where programs connect, why it is not serving, and the
    /// programs connected. ABSENT while the server is switched off, so every snapshot without it
    /// is byte-identical. Written by `src-tauri/src/tci_server.rs` on each of its ticks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tci_server: Option<TciServerStatus>,
    /// A problem with the RF SCOPE source, separate from `audio_error` on purpose: they have
    /// different cures and can be true at once. `None` = nothing to say.
    ///
    /// The FT-710 case this exists for: the radio only exposes its spectrum once SCU-LAN10 (and the
    /// external display) are enabled in its EX menu, and Nexus CANNOT set those over CAT — so a
    /// silent scope is an instruction to the operator, not a fault to retry.
    pub scope_error: Option<String>,
    /// The radio's answer to the last scope-SPAN command Nexus sent it: `Some(sentence)` when
    /// the rig refused it (or did not answer), `None` when it took it. `None` = nothing to say.
    ///
    /// Separate from `scope_error`, which is about the scope SOURCE not delivering: here the
    /// scope is streaming perfectly and one CONTROL was rejected. Issue #275 — an IC-7300 with
    /// its scope in Fixed mode rejects a span, and the refusal was swallowed in three places, so
    /// the span buttons simply did nothing with no explanation anywhere.
    #[serde(default)]
    pub scope_span_refused: Option<String>,
    /// Where the rig's own scope currently sits — the `SS` P3 MODE code as the ASCII byte the radio
    /// sent, widened for JSON. `None` until one has been read.
    ///
    /// The UI needs it for two things: to show which of CENTER/CURSOR/FIX is live, and — because
    /// the FT-710 carries all three positions inside each of three display families — so a request
    /// to change position can keep the operator in the family they are already using.
    pub scope_mode_code: Option<u32>,
    /// The FIX start in force for this band, in MHz.
    ///
    /// `None` today in every shipped path: the only writer is `RadioProfile::yaesu_fix_starts`,
    /// which has no writer of its own yet (see that field), so the loop falls back to
    /// `yaesu_wf::auto_fix_start` — the measured band edge — and this stays empty. Kept because
    /// the override is the only escape hatch if the operator moves the window from the front
    /// panel, which the radio reports nowhere.
    ///
    /// Surfaced because the operator cannot otherwise tell a click that landed from one that did
    /// not: stating a start and seeing the waterfall stay on sound-card audio has two very
    /// different causes, and the control should say which side of it we are on.
    pub scope_fix_start_mhz: Option<f64>,
    /// The radio's own scope stream (an Icom's CI-V `27 00` waveform), MEASURED where it arrives:
    /// how many sweeps a second it really sends, how many never reached the waterfall, and the
    /// scope SPEED the radio is set to. ABSENT unless that stream is running, so every other
    /// snapshot is byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_rate: Option<ScopeRate>,
    /// Set when two enabled radios are configured on the SAME serial COM port — the
    /// monitor radio's CAT can't open the busy port and shows a confusing red pill.
    /// A config warning (self-clears once the ports differ); surfaced in the status lane.
    #[serde(default)]
    pub radio_config_warning: Option<String>,
    /// The radio reports essentially NO RF power while transmit is armed — it will key and put
    /// nothing on the air. Deliberately a flag rather than a message: the UI owns the wording so
    /// it can be translated, unlike `radio_config_warning`'s Rust-built string.
    ///
    /// This exists because the failure is invisible from the operator's own chair — the rig keys,
    /// the meter shows TX, the over looks completely normal, and only the far end hears nothing
    /// (operator, 2026-08-23: an FTDX10 whose per-mode power register sat at zero).
    #[serde(default)]
    pub tx_power_zero: bool,
    /// The last per-QSO recording failed, with the full path it failed at. Surfaced in the status
    /// lane and cleared by the next recording that succeeds.
    ///
    /// A recording that fails silently is the same honesty defect as a feature that reports
    /// success while doing nothing — both the directory create and the WAV write used to discard
    /// their result, so a full disk or an unwritable profile dir produced no file and no word of
    /// it anywhere (#24).
    #[serde(default)]
    pub recording_warning: Option<String>,
    /// Transmit on even/"1st" slots (true) or odd/"2nd" slots (false). Two
    /// stations must use OPPOSITE periods to complete a QSO.
    #[serde(default = "default_true")]
    pub tx_even: bool,
    /// Smart auto-cycle on: answering a heard station auto-picks the opposite cycle
    /// (FT8-style). False = the operator fixed the cycle manually (Tx 1st/2nd).
    #[serde(default = "default_true")]
    pub tx_cycle_auto: bool,
    /// The active T/R period in seconds (FT1 = 4 s, FT8 = 15 s, FT4 = 7.5 s) — lets the
    /// UI label "1st/2nd" with the real period instead of assuming 15 s.
    #[serde(default)]
    pub tr_period_secs: f64,
    /// Heartbeat on: periodically announce presence (a low-cadence beacon) so listening
    /// stations enter each other's rosters and store-and-forward can deliver. Operator
    /// toggles it from the Tempo main screen.
    #[serde(default)]
    pub beacon: bool,
    /// Receive audio offset (Hz) — the green waterfall marker.
    #[serde(default = "default_offset")]
    pub rx_offset_hz: f32,
    /// Transmit audio offset (Hz) — the red waterfall marker.
    #[serde(default = "default_offset")]
    pub tx_offset_hz: f32,
    /// RTTY's mark from the dial (Hz, negative below it), which the RTTY screen's log line adds to
    /// the dial (`Engine::rtty_mark_offset_hz`). ABSENT outside the RTTY section.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rtty_mark_offset_hz: Option<f64>,
    /// Keep TX offset fixed when RX changes (WSJT-X "Hold Tx Freq").
    #[serde(default)]
    pub hold_tx_freq: bool,
    /// Skip Tx1: answering a CQ opens with the report instead of the grid. The
    /// station's own session flag, carried here so a computer driving the station draws the box
    /// from the station's value; absent (an older station) reads off, the launch value.
    #[serde(default)]
    pub skip_tx1: bool,
    /// Real PC-clock-vs-UTC offset in ms from an NTP probe, or `None` when the
    /// probe is disabled / offline (then the UI falls back to DT-derived health).
    ///
    /// ⚠️ `Some(x)` means **Nexus is already steering TX and decode windows by
    /// x** — it is not a "your clock is wrong, go fix it" number. The three
    /// fields below are what make that legible; a chip that shows this one alone
    /// tells an operator their working station is broken.
    #[serde(default)]
    pub clock_offset_ms: Option<i64>,
    /// Seconds since the steering offset was measured, or `None` when there is
    /// no measurement to age. Off-grid this counts up until the hold window ends
    /// and `clock_offset_ms` goes to `None`.
    #[serde(default)]
    pub clock_age_secs: Option<u32>,
    /// How many NTP servers agreed on it (guard 1 needs ≥2). `0` for an offset
    /// set directly rather than measured.
    #[serde(default)]
    pub clock_servers: Option<u8>,
    /// A measurement guard 3 REFUSED to steer by (|offset| > 60 s). Present
    /// exactly when the clock is too far out to correct silently and the
    /// operator has to fix the machine.
    #[serde(default)]
    pub clock_gross_ms: Option<i64>,
    /// Who owns this machine's clock, in one operator-facing line — the
    /// third-party client doing the work, the OS service that is stopped, or the
    /// off-grid machine that has never checked its clock against anything. Empty
    /// until a detection pass has run.
    #[serde(default)]
    pub clock_owner_note: String,
    /// A repair for a real fault in this machine's clock is on offer (Windows
    /// only: its time service stopped, not synchronised, or the clock just jumped):
    /// the top bar shows **Repair clock**, which runs it through one administrator
    /// prompt. Nothing runs it unless the operator presses that button.
    #[serde(default)]
    pub clock_repair_available: bool,
    /// A clock repair is running and holds transmit: nothing starts transmitting
    /// until it ends, or until its bound passes (`Engine::hold_tx_for_clock_repair`).
    /// The status lane says so.
    #[serde(default)]
    pub clock_repair_tx_held: bool,
    /// A TX On was refused because a newly signed-in device that is not yet approved controls the
    /// station, and that hold still stands (`Engine::set_remote_transmit_held`). DISPLAY ONLY: the
    /// status lane says why the latch did not light; the refusal itself is the engine's and
    /// nothing keys, refuses or releases on this. Skipped when false, so every other snapshot is
    /// byte for byte what it was.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tx_on_held: bool,
    /// Where decodes come from: the native engine or a WSJT-X/JTDX/MSHV companion.
    #[serde(default)]
    pub source: SourceKind,
    /// Human-readable source label, e.g. "Native (FT8)" or "WSJT-X UDP".
    #[serde(default)]
    pub source_label: String,
    /// TX audio drive level (0.0–1.0) — the "Pwr" slider; trim until ALC is ~zero.
    #[serde(default = "default_txlevel")]
    pub tx_level: f32,
    /// A CAT read from the rig succeeded this session — the dial/mode shown are the
    /// rig's own values, not the persisted seed (read-only launch provenance). False
    /// for VOX/serial-PTT rigs with no control channel, and after a CAT breaker trip.
    #[serde(default)]
    pub rig_confirmed: bool,
    /// Native Flex DAX audio is live and carrying TRANSMIT audio, so the radio's modulator
    /// is taking DAX and the operator's microphone is disconnected — radio-wide, every
    /// slice, every client. The Phone cockpit says so; see `Engine::observe_flex_dax_tx`.
    #[serde(default)]
    pub flex_dax_tx: bool,
    /// The radio has the mic while Nexus's native Flex audio is on (Phone at the shack, or APRS
    /// in FM): a recorded message, a packet or a picture sent over DAX would not reach the air,
    /// so the voice keyer, APRS and SSTV refuse with a message and key nothing. See
    /// `Engine::observe_flex_radio_has_mic`.
    ///
    /// Skipped when false, which is every station without Nexus's own Flex client, so the
    /// snapshot every other radio sends is byte for byte what it was.
    #[serde(default, skip_serializing_if = "is_false")]
    pub flex_radio_has_mic: bool,
    /// While Nexus's own Flex client tunes with the radio's own carrier (Beta, off until a
    /// tester's bench): the radio's tune power and its own transmit timeout, shown beside Tune.
    /// See `Engine::observe_flex_tune`.
    ///
    /// Skipped when `None`, which is every other station, so their snapshots are byte for byte
    /// what they were.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flex_tune: Option<FlexTune>,
    /// While Tune is the radio's own carrier (`flex_tune`), the licence refuses it here though it
    /// allows the mode's own emission: the carrier is judged as CW at the frequency the radio
    /// transmits on too. Tune then keys nothing, and the screen says why beside it.
    #[serde(default, skip_serializing_if = "is_false")]
    pub flex_tune_refused: bool,
    /// While Tune is Nexus's own tone, the licence refuses it here though it allows the mode's own
    /// emission: the tone goes out 1500 Hz from the transmit dial, outside the privileges there
    /// (`Engine::tune_tone_allowed`). Tune then keys nothing, and the screen says why beside it.
    /// Absent when false, so every other snapshot is byte for byte what it was.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tune_tone_refused: bool,
    /// The radio in use is keyed by its own VOX (PTT Method VOX): Nexus sends it no key, so a PTT
    /// press on Phone tells the operator so rather than doing nothing silently. False on a TCI
    /// connection, which keys through the SDR program whatever PTT Method says. Absent when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub ptt_vox: bool,
    /// A Tune press was refused because a slot over (FT8, FT4, JS8…) was on the air with Split
    /// Operation Rig or Fake It, which may have moved the TX dial for it: shown beside Tune for the
    /// rest of that over's period (`Engine::set_tune_for`). Absent when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tune_over_refused: bool,
    /// The Tune power, in percent, a Tune left the radio on because its own power was not known and
    /// so could not be given back (`Engine::left_at_the_tune_power`): shown beside Tune until a power
    /// is set. Absent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tune_left_at_pct: Option<u8>,
    /// The Tune now on, or one of the last seconds, went out at the power set on the radio though a
    /// Tune power is set: Nexus cannot set this radio's (`Engine::tuned_at_the_radios_own_power`).
    /// Shown beside Tune. Absent when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub tune_power_not_settable: bool,
    /// The radio is keyed for an over of Nexus's own and reports no power going out: the radio
    /// loop's "keyed but no RF" watch said so for the over on the air now. It goes with the first
    /// power read, and with the over (`Engine::observe_no_power_out`). Absent when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub no_power_out: bool,
    /// While `no_power_out`: the item of the radio's own menu that decides whether it takes this
    /// over's audio from the USB cable ("DATA MOD"), as Icom's manual names it. Only for the
    /// Icoms, the connection and the mode where that is known; absent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub no_power_menu: Option<String>,
    /// While the radio reports a tuner and the licence refuses the radio's own ATU carrier at the
    /// transmit dial (this MHz) though it allows the section's emission (`Engine::atu_tune_gate`):
    /// an ATU press keys nothing, and the note beside the ATU says why. Absent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub atu_carrier_refused_mhz: Option<f64>,
    /// While Nexus's own Flex client runs the radio's own ATU (Beta, off until a tester's bench)
    /// and the radio reports a tuner fitted: what is shown beside the ATU, the radio's tune power
    /// and transmit timeout as beside Tune, and the ATU line. See `Engine::observe_flex_atu`.
    ///
    /// Skipped when `None`, which is every other station, so their snapshots are byte for byte
    /// what they were.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flex_atu: Option<FlexAtu>,
    /// While the ATU is the client's (`flex_atu`), the licence refuses its carrier here though it
    /// allows the mode's own emission: the cycle is judged as CW at the frequency the radio
    /// transmits on too. ATU then keys nothing, and the screen says why beside it.
    #[serde(default, skip_serializing_if = "is_false")]
    pub flex_atu_refused: bool,
    /// The Flex VITA **meter** worker is running, which on a Flex is the only producer of a
    /// FlexLib-scaled SWR. OBSERVED from the worker, never read from `flex_native_pan` — see
    /// `Engine::observe_flex_meter_stream`. Read it with [`Self::swr_scale_verified`]: that
    /// flag says the SCALE is one Nexus can stand behind, this one says whether anything is
    /// actually producing it, and on a Flex with the native pan off (the shipped default)
    /// the first is true while this is false — a cutoff the operator was told they had and
    /// does not. Settings warns on exactly that pair. Display-only; it gates nothing.
    #[serde(default)]
    pub flex_meter_stream: bool,
    /// The high-SWR cutoff is on, and for two seconds of a transmission (this one, or the last that
    /// long) no SWR reading came in: it cannot act. The next reading takes it back
    /// (`Engine::swr_stop_unread`). Display-only; it gates nothing. Absent when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub swr_stop_unread: bool,
    /// The ACTIVE radio's rated output in watts — full scale for the Phone analog meter's PO
    /// arc. Per-radio (`RadioProfile::rated_watts`), so it follows a radio switch; 100 until
    /// the operator says otherwise.
    ///
    /// ⚠️ NOT the operator's power cap. The cap is a FRACTION of this (`max_power_phone` and
    /// friends are 0.0..=1.0), which is exactly why the cap can be drawn as a mark ON this
    /// scale and cannot define it.
    #[serde(default)]
    pub rated_watts: u32,
}

/// The dial that is the whole reason the licence lock is on ([`RadioStatus::tx_other_dial`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxOtherDial {
    /// Whose dial it is: `"main"` or `"sub"`.
    pub receiver: String,
    /// The frequency refused, MHz: the dial, or where a shift puts it. `None` = the radio has not
    /// said what the dial is.
    pub mhz: Option<f64>,
}

/// Why the licence refuses a data over for its MODE alone ([`RadioStatus::data_mode_refusal`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataModeRefusal {
    /// The rule that refuses it.
    pub rule: DataModeRule,
    /// The mode as the operator picked it, period and submode included: `"Q65-30E"`, `"MSK144-15"`.
    pub mode: String,
}

/// The rules [`DataModeRefusal`] names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DataModeRule {
    /// Wider than the 2.8 kHz US data is held to below 28.3 MHz: Q65-30E and Q65-15D.
    TooWide,
    /// Faster than the 300 baud US data is held to on 2200 m and 630 m: MSK144.
    TooFast,
    /// MSK144 keys at 1500 Hz above the dial whatever the TX marker says, and its signal there
    /// is outside the licence while the marker is not.
    FixedCentre,
}

/// Why the license locks transmit ([`RadioStatus::tx_lock_reason`]), for the one sentence every
/// screen shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxLockReason {
    pub why: TxLockWhy,
    /// What the operator wants to send.
    pub mode: TxLockMode,
    /// What their class may send on this frequency instead.
    #[serde(default)]
    pub here: Vec<TxLockMode>,
    /// A higher class may send more here than `here` names, so the sentence names the class.
    #[serde(default)]
    pub here_for_class: bool,
    /// The class set in Settings.
    pub class: crate::settings::LicenseClass,
    /// The lowest class that may send this mode on this frequency. `None` = no class may.
    #[serde(default)]
    pub needs: Option<crate::settings::LicenseClass>,
    pub way: TxLockWay,
    /// The edge `way` names, MHz.
    #[serde(default)]
    pub way_mhz: Option<f64>,
    /// That edge is the class's own: for an Extra the mode goes on past it.
    #[serde(default)]
    pub way_for_class: bool,
    /// The signal that goes out is inside the class's segment, and the gate refuses it for this,
    /// which it judges beside the signal. `None` = the signal itself is the reason.
    #[serde(default)]
    pub also: Option<TxLockAlso>,
}

/// What the gate judges beside the signal that goes out ([`TxLockReason::also`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TxLockAlso {
    /// The same signal on the upper side of the dial.
    Usb,
    /// …or on the lower one: below 10 MHz the gate checks LSB too where USB is picked, and in RADEV2
    /// until the radio has said that it is on USB.
    Lsb,
    /// The dial itself, where the soundcard keyer's tone stands beside it.
    Dial,
}

/// What stands in the way ([`TxLockReason`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TxLockWhy {
    /// No class may send this mode here, an Extra included.
    WrongMode,
    /// No class may send anything here.
    OutsideBands,
    /// A higher class may send this mode here.
    ClassTooLow,
    /// The signal, or what the gate judges beside it, reaches past an edge of the class's own segment.
    PastAnEdge,
}

/// The kinds of emission the US rules tell apart. RTTY, PSK and the FT modes are all `Digital`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TxLockMode {
    Cw,
    Digital,
    Phone,
}

/// The way out of the lock, by the class that is set ([`TxLockReason`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TxLockWay {
    /// The nearest segment for the mode on this band starts at `way_mhz`, above here.
    StartsAt,
    /// …or ends there, below here.
    EndsAt,
    /// Part of the signal is below `way_mhz`, where the segment starts.
    TuneUp,
    /// …or above it, where the segment ends.
    TuneDown,
    /// 60 m, digital: the whole signal on a channel or in the one segment.
    SixtyMeters,
    /// …phone: a channel's USB dial, or the segment.
    SixtyPhone,
    /// …CW: a channel's center, or the segment.
    SixtyCw,
    /// …CW by the soundcard keyer: the segment alone.
    SixtySoundcardCw,
    /// A Novice's or Technician's phone on 10 m: one sideband, 28.3 to 28.5 MHz.
    TenMeterSsb,
    /// The class has no segment for the mode on this band.
    OtherBand,
    /// This is no band.
    PickABand,
}

/// serde default helper: TX drive defaults to 0.9.
fn default_txlevel() -> f32 {
    0.9
}

/// serde default helper: `tx_enabled` defaults to true on partial deserialize.
fn default_true() -> bool {
    true
}
fn default_msk144_ftol_dto() -> u32 {
    modes::MSK144_FTOL_DEFAULT_HZ as u32
}

fn default_decode_depth_dto() -> u8 {
    3
}

/// serde default helper: audio offsets default to the 1500 Hz passband center.
fn default_offset() -> f32 {
    1500.0
}

/// One waterfall row: ~120 magnitudes in 0..1.
///
/// The spectrum feed stores [`SpectrumFrame`]s and hands this out as their row view, so the row
/// commands, the Companion path and the older Remote page are served exactly what they were.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spectrum {
    pub row: Vec<f32>,
    /// The window the row spans (Hz) — so the UI never hardcodes it. For the audio-FFT
    /// scope this is the audio passband (0–4000 Hz); for a native RF panadapter it's the
    /// absolute RF span. `f64` because an absolute VHF/UHF edge (e.g. 432.1 MHz) exceeds
    /// `f32`'s exact-integer range (2^24 ≈ 16.7 MHz).
    #[serde(default)]
    pub lo_hz: f64,
    #[serde(default)]
    pub hi_hz: f64,
    /// Where this row came from: `"audio"` (soundcard FFT), `"flex"` (SmartSDR VITA-49),
    /// or `"civ"` (Icom CI-V scope) — lets the UI label a native panadapter. Empty = audio.
    #[serde(default)]
    pub source: String,
}

/// One spectrum frame: a row, plus what its producer knows about it.
///
/// A ROW CANNOT SAY WHETHER IT IS NEW. The rig scope polls every 50 ms and the native panadapter
/// slot is latest-value, so a radio that sends three sweeps a second is read as the same sweep
/// about six times over, and every read scrolled the waterfall another row: 82% of the rows from a
/// 3 sweep/s source were repeats when the real-browser harness measured it (2026-10-03). `seq` is
/// what lets a reader tell a new sweep from a re-read of an old one.
///
/// THE VALUES KEEP THE ROW'S 0..1 DOMAIN, deliberately. What a value means was already fixed per
/// source (the audio FFT's axis is exact dBFS); it was only unwritten. `scale` writes it down,
/// which costs no producer or consumer a change of value domain.
///
/// Serialised field order puts `seq` and `tMs` first and the bins last.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpectrumFrame {
    /// The frame's number, stamped by the spectrum feed when the frame is published: one counter
    /// for every slot of the feed, starting at 1, so a frame published later always carries the
    /// larger number — across a change of source, a producer restarting, or the rig scope moving
    /// between the radio's panadapter and the audio FFT. A reader that keeps the last `seq` it
    /// drew asks for anything newer with a plain comparison. 0 is never stamped: it marks a row
    /// nobody published (the Companion/UDP fallback, computed on demand).
    pub seq: u64,
    /// When the producer handed the frame to the feed, in Unix milliseconds. Wall clock, so it
    /// can step backwards under a clock correction: order frames by `seq`, never by this.
    pub t_ms: u64,
    /// As [`Spectrum::source`].
    pub source: String,
    /// As [`Spectrum::lo_hz`].
    pub lo_hz: f64,
    /// As [`Spectrum::hi_hz`].
    pub hi_hz: f64,
    /// What a value in `bins` means.
    pub scale: SpectrumScale,
    /// Which receiver's span this is, counting from 0 (Main, or slice A). `None` when the frame
    /// is not one receiver's RF span — the audio FFT — or nothing says which it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slice: Option<u8>,
    /// Set on the RF scope pane's EMPTY frame only: no panadapter streams because the radio said
    /// its own scope is switched OFF at the radio (an Icom's `27 10`). Nexus never switches the
    /// operator's scope screen (#644), so the pane says to turn it on at the radio. Absent (false)
    /// on every other frame.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub radio_scope_off: bool,
    /// The values, 0..1, at the producer's own resolution: the row, unchanged.
    pub bins: Vec<f32>,
}

/// What a [`SpectrumFrame`] value means, said per source rather than left implied.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SpectrumScale {
    /// Linear in dB from `lo_db` (0.0) to `hi_db` (1.0), relative to digital full scale.
    Dbfs { lo_db: f32, hi_db: f32 },
    /// The radio's own display scale with no calibrated axis known: higher is stronger, and that
    /// is all a value says.
    Relative,
}

impl SpectrumScale {
    /// The audio FFT's axis, which is exact: [`tempo_core::spectrum::DB_SPAN`] dB below full
    /// scale up to full scale (`tempo_core::spectrum::power_to_display`).
    pub const AUDIO: Self = Self::Dbfs {
        lo_db: -tempo_core::spectrum::DB_SPAN,
        hi_db: 0.0,
    };
}

/// A frame's row view.
impl From<SpectrumFrame> for Spectrum {
    fn from(f: SpectrumFrame) -> Self {
        Self {
            row: f.bins,
            lo_hz: f.lo_hz,
            hi_hz: f.hi_hz,
            source: f.source,
        }
    }
}

/// The live meters (`get_meters`), read lock-free off `engine::MeterFeed` — the meter widgets
/// poll this fast (~100 ms) instead of riding the 300 ms snapshot, and it can never be frozen
/// by a CAT stall because no engine mutex is involved.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeterReadout {
    /// RX input level (0..1 RMS, instrument ballistics applied) — the UI renders it as a
    /// WSJT-X-style dB level. 0.0 when no capture is open.
    pub rx_level: f32,
    /// CAT S-meter (dB relative to S9). `None` = the rig reports no STRENGTH (the meter shows
    /// "—" — absence stays absent, never a stale or invented level).
    pub smeter_db: Option<i32>,
    /// The received CW tone measured in the passband around the operator's pitch, in Hz —
    /// the CW cockpit's zero-beat indicator. `None` = the zero-beat measurement is off (any
    /// section but CW) or nothing stands above the noise, and the indicator must then read
    /// "nothing to tune to". Never a confident zero on a dead band.
    ///
    /// ⛔ A DISPLAY ONLY. No command consumes this to move a radio, and none may.
    pub cw_tone_hz: Option<f32>,
    /// The transmit meters, as the snapshot's `RadioStatus` carries them (`tx_swr`, `tx_alc`,
    /// `tx_alc_zone`, `tx_po_w`, `tx_po_derived`, `tx_comp_db`): the same values, published by the
    /// engine the moment they change, so a keyed needle need not wait for the next snapshot.
    /// All blank while receiving. ⛔ A DISPLAY ONLY, like the rest of this readout.
    pub tx: TxMeterReadout,
    /// How often the S-meter moves, measured. Only while "Extra detail in the diagnostic log" is on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stats: Option<MeterStats>,
}

/// What the receive audio's level asks of the operator (`get_rx_level_advice`), judged by
/// tempo-audio's `rxjudge`, whose header says where every limit comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RxLevelState {
    /// Not listened long enough to say.
    #[default]
    Checking,
    /// No sound at all: every sample zero, or none arriving.
    Nothing,
    Quiet,
    Good,
    Loud,
    /// The sound card is at full scale.
    Clipping,
}

/// The receive level's verdict. A token and a fact, not prose: the screen owns the words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RxLevelAdvice {
    pub state: RxLevelState,
    /// Too loud, or clipping, only through Nexus's own RX Gain: what the sound card delivers is not.
    pub by_gain: bool,
}

/// Which way the receive S-meter is read: by a reader with its own connection, or by the radio
/// loop at its old pace and why. A token, not prose: the screen owns the words.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SmeterPath {
    /// The reader runs and is reading.
    On,
    /// The reader runs and is holding off: a key, a tune, CW, an FT period boundary.
    NotQuiet,
    /// Nothing has measured this link yet, or not for long enough.
    #[default]
    Measuring,
    /// The link's S-meter reads are too slow, or stopped coming back.
    TooSlow,
    /// 19,200 baud or less.
    SlowSerial,
    /// A virtual serial port.
    VirtualPort,
    /// Not a radio on Nexus's own rigctld.
    OtherLink,
    /// The radio reports no S-meter, or has not yet.
    NoMeter,
    /// No CAT link.
    LinkDown,
}

/// One window of the meter stats (`engine::meter_stats`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeterStats {
    pub reads_per_s: f64,
    /// Readings that differed from the one before.
    pub distinct_per_s: f64,
    /// Reads that brought back no reading.
    pub missed: u32,
    pub read_median_ms: f64,
    pub read_p90_ms: f64,
    pub read_max_ms: f64,
    /// Waits over 150 ms between two readings while receiving.
    pub gaps: u32,
    pub longest_gap_ms: f64,
    /// How often a screen asked for the meters.
    pub polls_per_s: f64,
    pub path: SmeterPath,
}

impl MeterStats {
    /// The diagnostic log's line.
    pub fn log_line(&self) -> String {
        format!(
            "S-meter: {:.1} reads/s, {:.1} distinct/s, read {:.0}/{:.0}/{:.0} ms \
             (median/90th/worst), {} missed, own connection {:?}, gaps over 150 ms: {} \
             (longest {:.0} ms); screen {:.0} polls/s",
            self.reads_per_s,
            self.distinct_per_s,
            self.read_median_ms,
            self.read_p90_ms,
            self.read_max_ms,
            self.missed,
            self.path,
            self.gaps,
            self.longest_gap_ms,
            self.polls_per_s
        )
    }
}

/// The transmit meters on the live meter bus ([`MeterReadout::tx`]). Each field means exactly
/// what its namesake on `RadioStatus` means; `None` is "no reading", never a zero.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxMeterReadout {
    /// SWR ratio.
    pub swr: Option<f32>,
    /// ALC, 0..1.
    pub alc: Option<f32>,
    /// Where the radio's own ALC zone ends on the ALC bar; `None` = 1.0.
    pub alc_zone: Option<f32>,
    /// Forward power, watts.
    pub po_w: Option<f32>,
    /// `po_w` is derived from a share of the radio's meter, not the radio's own watts.
    pub po_derived: bool,
    /// Speech-processor compression, dB.
    pub comp_db: Option<f32>,
}

/// The four values `AmpStatusDto::reason` can carry, and the whole vocabulary.
///
/// A TOKEN, NOT PROSE. `tx_power_zero` above states the rule for the field next to this one:
/// "deliberately a flag rather than a message: the UI owns the wording so it can be translated,
/// unlike `radio_config_warning`'s Rust-built string." An amplifier link's own `std::io::Error`
/// text is English, is invisible to the hardcoded-string guard (it cannot see Rust `format!`),
/// and would reach the screen untranslated.
///
/// `wrongModel` is the one that earns its place: an EXPERT 1K-FA speaks a different protocol on
/// a link that is working perfectly, and its owner must not be told "no amplifier".
pub const AMP_REASONS: [&str; 4] = ["portBusy", "noAnswer", "wrongModel", "malformed"];

/// One amplifier reading, as the UI sees it. Read-only status; there is no write surface.
///
/// ⚠️ NEEDS-BENCH. Both codecs behind this are written from vendor specs. Two values are
/// deliberately NOT here, and both absences are the honest reading:
///
/// - **The band is carried as a NAME, never a raw index.** The ladder was an inference from two
///   published endpoints when this struct was written, which is why the index used to be
///   withheld. It is now anchored at three: §5's `00` = 160m and `11` = 4m, plus a measured
///   `01` = 80m from a real 1.5K-FA, and 60m is forced into the middle because without it 4m
///   cannot land on 11. `band_label` is `None` for an index outside that ladder — a band an
///   amplifier reports and we cannot name is a newer model, not a bad frame, and a wrong name
///   in front of a kilowatt is worse than no name.
/// - **No temperature unit, unless the protocol states one.** SPE's §5 says "Temp in °C or F" —
///   the amplifier reports whatever its own front panel is set to and the wire does not say
///   which. `temp_celsius` is therefore per-family and is the ONLY thing that licenses a scale
///   letter on screen: true for the KPA (`^TM` is documented Celsius), false for SPE. A guessed
///   °C is a false statement half the time.
///
/// ⭐ NO ENUM CROSSES THIS BOUNDARY. `SpeAlarm`/`SpeWarning` each carry an `Unknown(char)`
/// variant, and serde's external tagging would emit `"none"` for a unit variant and
/// `{"unknown":"Z"}` for the newtype — one Rust type with two JSON shapes. A TS string union
/// compiles, never matches the object form, and falls through to its default branch, inverting
/// the invariant those enums exist to hold: the failure direction of a status decoder in front
/// of a kilowatt has to be toward reporting a fault, not toward silence. So each flattens to a
/// camelCase String tag plus a bool precomputed from `is_raised()`, the way
/// One World Radio League push, flattened for the UI (same shape as the HRDLog DTO).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrlPushResultDto {
    /// "accepted" | "duplicate" | "rejected" | "authFail" | "pending".
    pub result: String,
    /// Human detail when the service said something worth relaying.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

impl From<tempo_core::logbook::UploadOutcome> for WrlPushResultDto {
    fn from(o: tempo_core::logbook::UploadOutcome) -> Self {
        use tempo_core::logbook::UploadOutcome as O;
        let result = match o {
            O::Accepted => "accepted",
            O::Duplicate => "duplicate",
            O::Rejected => "rejected",
            O::AuthFail => "authFail",
            O::Pending => "pending",
        };
        Self {
            result: result.into(),
            message: None,
        }
    }
}

/// The TCI server while it is switched on ([`RadioStatus::tci_server`]).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TciServerStatus {
    /// The port programs connect to on this computer (`127.0.0.1` and `::1`), while it serves:
    /// the operator's, or the next one when another Nexus window holds that.
    pub port: Option<u16>,
    /// Why it is not serving although switched on, in a sentence; `None` while it serves.
    pub error: Option<String>,
    /// The programs connected now, in the order they connected.
    pub programs: Vec<TciProgramStatus>,
    /// Moves on with every change to the spots programs sent, so a window asks for them
    /// (`get_tci_spots`) only when they changed; 0 until the first, and from an older station.
    #[serde(default)]
    pub spots: u64,
}

/// One program connected to the TCI server.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TciProgramStatus {
    /// Its number, from 1 in the order programs connected; what a Disconnect names.
    pub id: u64,
    /// Where it connects from (`127.0.0.1:53412`). TCI carries no program name.
    pub peer: String,
    /// It is being sent receive audio.
    pub audio: bool,
    /// A key of its was admitted and has not ended.
    pub keyed: bool,
    /// The last thing Nexus refused it, in the connection log's words.
    pub refused: Option<String>,
}

/// `ClubLogPushResultDto`/`HrdLogPushResultDto` already flatten their result enums.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AmpStatusDto {
    /// Which protocol family answered: `"spe"` or `"kpa"`. Empty only before the first poll.
    pub family: String,
    /// SPE's raw model id as the amplifier reports it (`"13K"`, `"20K"`, and whatever a
    /// 1.5K-FA calls itself) — kept raw on purpose: an id we do not recognise is a newer
    /// amplifier, not a bad frame. Empty for the KPA, which does not report one here.
    pub model: String,
    /// `true` once a poll has succeeded. Flipped to false only after three CONSECUTIVE misses,
    /// so one slow poll does not strobe the indicator; the readings below clear on the FIRST
    /// miss regardless, because a stale number in front of a kilowatt is a lie and an absent
    /// one is not.
    pub linked: bool,
    /// Why the link is down — one of [`AMP_REASONS`]. Empty while linked.
    pub reason: String,
    /// `true` = OPERATE, `false` = STANDBY. `None` when there is no reading.
    pub operate: Option<bool>,
    /// The amplifier sees the exciter keyed. SPE only — the KPA does not report it.
    pub transmitting: Option<bool>,
    /// Measured output power, watts.
    pub output_watts: Option<u16>,
    /// The band the amplifier says it is on, named (`"80m"`). `None` when it reports an index
    /// outside the known ladder — unnamed rather than guessed. The raw index is deliberately
    /// not on the wire: it means nothing to an operator and invites arithmetic on a value whose
    /// middle is derived rather than published.
    pub band_label: Option<String>,
    /// VSWR at the antenna. `None` when not transmitting — the KPA reads `000` off air, which
    /// is "no reading", not a 0:1 match no antenna could produce.
    pub swr: Option<f32>,
    /// VSWR measured BEFORE the ATU. SPE only.
    pub swr_atu: Option<f32>,
    /// PA supply voltage.
    pub volts: Option<f32>,
    /// PA supply current.
    pub amps: Option<f32>,
    /// Heatsink / PA temperature — a bare number whose scale is `temp_celsius`.
    pub temp: Option<i16>,
    /// Is [`Self::temp`] known to be Celsius? True for the KPA ONLY. When false the UI must
    /// render the number with a degree sign and NO scale letter.
    pub temp_celsius: bool,
    /// SPE alarm, flattened to a camelCase tag: `"none"`, `"swrExceedingLimits"`,
    /// `"amplifierProtection"`, `"inputOverdriving"`, `"excessOverheating"`, `"combinerFault"`,
    /// or `"unknown"` for a code this firmware reports and the spec does not list. Empty when
    /// the family does not report alarms.
    pub alarm: String,
    /// Precomputed from `SpeAlarm::is_raised()` — an UNKNOWN code counts as raised. The UI
    /// colours from this and never from a tag comparison, so a new alarm letter shipped by a
    /// later firmware reads as a fault rather than as silence.
    pub alarm_raised: bool,
    /// SPE warning, flattened the same way. Empty when the family does not report warnings.
    pub warning: String,
    /// Precomputed from `SpeWarning::is_raised()`.
    pub warning_raised: bool,
    /// Elecraft `^FL` fault identifier; `0` = no fault. KPA only.
    pub kpa_fault: Option<u8>,
}

/// The operating mode of the live engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpMode {
    /// Free-text directed messaging + presence (default).
    Chat,
    /// Auto-sequenced ragchew QSO (calling CQ or answering).
    Qso,
    /// ARRL Field Day exchange (running or search-and-pounce).
    FieldDay,
}

/// Status of an in-progress auto-sequenced QSO.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QsoStatus {
    /// Sequencer state, e.g. "callingCq", "awaitReport", "done".
    pub state: String,
    pub dxcall: Option<String>,
    /// The DX's grid: what the exchange carried, else what we decoded from this station
    /// earlier in the session. Same resolution the logged GRIDSQUARE uses, so the cockpit's
    /// DX Grid box and the log can never disagree.
    #[serde(default)]
    pub dxgrid: Option<String>,
    /// Signal report received about my own signal, if any.
    pub rx_report: Option<i32>,
    /// True if this station is calling CQ (running) vs answering (S&P).
    ///
    /// ⚠️ NOT the "am I running a CQ" flag, despite the doc line above (kept for wire
    /// compatibility): `call_station_ctx` sets it true for a directed S&P call too, and
    /// nothing clears it after the QSO. Surfaces that mean "a CQ run is in progress" read
    /// [`Self::cq_running`] — the CQ/S&P strip lit Call CQ through every S&P contact and
    /// forever after until this was split (operator-relayed report, 2026-08-16).
    pub running: bool,
    /// True while a CQ RUN is actually in progress — the engine's `cq_running`, the flag
    /// `resume_cq` and the auto-sequencer key off. This is what the CQ/S&P toggle shows.
    #[serde(default)]
    pub cq_running: bool,
    /// On-air text of the message queued for the next TX slot (the "Now sending"
    /// readout), or `None` when listening / the QSO is complete.
    #[serde(default)]
    pub tx_now: Option<String>,
    /// True when the current step has been retransmitted to its limit without the
    /// partner advancing — the sequencer is withholding further TX (operator may
    /// Resend or move on).
    #[serde(default)]
    pub stalled: bool,
    /// How many times the current message has been transmitted this step (resets
    /// when the partner advances the QSO) — the "I've called them N times" count.
    #[serde(default)]
    pub tx_count: u32,
    /// True when the TX watchdog disarmed TX with this QSO's message still queued: the call
    /// was ended by the watchdog, not answered and not capped. Display only, the strip's
    /// "watchdog stopped the call" in place of the bare state (WSJT-X turns its TX status
    /// red with the same news). Clears when the operator turns TX on again.
    #[serde(default)]
    pub watchdog_stopped: bool,
}

/// Status of the coordinated-QSY ("move together") feature — a SEPARATE, opt-in
/// function. Present in the snapshot only while `qsy_enabled`; the UI renders its
/// own self-contained panel from it and otherwise ignores it (isolation).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QsyStatus {
    /// Whether the feature is currently enabled.
    pub enabled: bool,
    /// Held on the current channel (manual pause).
    pub paused: bool,
    /// "initiator" (announces moves), "follower" (auto-follows), or "idle"
    /// (no partner selected → nothing to coordinate).
    pub role: String,
    /// The station we're roaming with, if selected.
    pub partner: Option<String>,
    /// Home channel token (where the conversation started).
    pub home: Option<String>,
    /// Channel token we're currently on.
    pub current: Option<String>,
    /// The next scheduled move's target channel token, if any (HOME = return home).
    pub next_channel: Option<String>,
    /// Absolute UTC slot the next move executes on, if scheduled.
    pub next_slot: Option<u64>,
    /// True after a "lost sync → home" fall-back fired.
    pub lost_sync: bool,
}

/// A single logged Field Day contact.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldDayQso {
    pub call: String,
    pub class: String,
    pub section: String,
    pub band: String,
    /// Scoring class: "DIG" | "CW" | "PH".
    #[serde(default)]
    pub mode: String,
    /// The ACTUAL on-air mode behind a "DIG" class (ADIF-style, uppercase:
    /// "FT8", "RTTY"…). Empty = not recorded (legacy rows, and CW/PH where the
    /// class IS the mode). The interop push reads this so a WFD RTTY contact
    /// is never pushed to N3FJP/N1MM as "FT8" — a banned mode there.
    #[serde(default)]
    pub submode: String,
    /// Unix seconds when logged (drives interop-push timestamps).
    #[serde(default)]
    pub when_unix: u64,
    /// ⭐ **The BIRD this contact was worked through** — the satellite's own catalogue
    /// name, empty for the terrestrial contact that is almost every row.
    ///
    /// The UI's while-typing verdict needs it: under ARRL Field Day's rule a satellite
    /// is a separate band, so a row worked through a bird must NOT read as a duplicate
    /// of a terrestrial contact on the downlink's band. Without it the badge would say
    /// DUPE for a contact the engine is about to accept, which is the over-reporting
    /// direction `contest::dupe` refuses to fail in.
    #[serde(default)]
    pub sat: String,
    /// ⭐ **The exchange THIS CONTACT SENT** — rendered from the row by
    /// [`sent_exchange_string`](tempo_core::contest::sent_exchange_string) and from
    /// nothing else (spec §3.3).
    ///
    /// It is on the row because it MOVES: a mobile station changes county mid-session,
    /// and a contact worked before the move sent the old one. Two interop emitters used
    /// to read one session-level pair off [`FieldDayStatus`] instead — hoisted outside
    /// their own per-QSO loops — so a move relabelled every contact already logged, on
    /// both the WSJT-X type-5 datagram and the N1MM `<contactinfo>` broadcast. That pair
    /// is deleted; this is what replaced it.
    #[serde(default)]
    pub mex: String,
    /// ⭐ **The exchange THIS CONTACT SENT, slot by slot** — `(slot id, value)` in the send
    /// order of the role it was worked under, from the row by
    /// [`sent_exchange`](tempo_core::contest::sent_exchange), the function [`mex`](Self::mex) is
    /// rendered by. The N3FJP push reads it: a contest program there takes the report and the
    /// serial this contact sent in boxes of their own, and `mex` cannot be split back into
    /// slots without guessing.
    ///
    /// ⛔ **NEVER ON THE WIRE** (`skip`), for [`seq`](Self::seq)'s reason: the hosted Remote
    /// page refuses a contest row carrying a key it does not know.
    #[serde(skip)]
    pub sent: Vec<(String, String)>,
    /// ⭐ **What THIS contact received** — one value per slot of the session's
    /// [`FieldDayStatus::receives`], in that order (blank where the row has none): the
    /// contest log table's columns.
    ///
    /// **Empty for Field Day's exchange**, whose two slots already ride
    /// [`class`](Self::class) and [`section`](Self::section) — carrying them twice would
    /// spend bytes of every Remote capture of a large Field Day log, which is close to
    /// its bound already.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rcvd: Vec<String>,
    /// ⭐ **This row's dupe key under the running ruleset's own rule**, built by
    /// [`DupeRule::key`](tempo_core::contest::DupeRule::key) — the same builder the
    /// engine's refusal uses, because the module that owns it says four sites in two
    /// languages must build the identical key.
    ///
    /// It is here because the UI cannot build it: the rule names SENT slots for every
    /// QSO party (`by_sent_fields`), and a row's sent exchange reaches the UI only as
    /// the rendered [`mex`](Self::mex) string, which cannot be split back into slots
    /// without guessing. The strip compares its typed candidate against these.
    ///
    /// ⚠️ **NOT DEAD CODE — the consumer is not written yet, and this says so on purpose.**
    /// `features/contestDupe.ts` today reads [`FieldDayStatus::dupe_rule`] and *declines* when
    /// the rule names a slot, which is the safe half of the answer and all a caller holding no
    /// exchange can give. The EXACT verdict wants a caller that has one — the log strip's typed
    /// boxes — comparing a key it builds against these and against
    /// [`FdClubDto::dkeys`](crate::dto::FdClubDto::dkeys). Both ride the snapshot so that work
    /// needs no further engine change; deleting either as unused would silently re-block it.
    #[serde(default)]
    pub dkey: Vec<String>,
    /// ⭐ **This row is a DUPLICATE the ruleset asked us to log anyway**, scored zero.
    ///
    /// In the ten cross-checked contests (`DupeRule::log_dupes`) a duplicate is logged and
    /// zeroed rather than refused, because dropping the row is what costs points — the other
    /// station takes a NIL. So the log now carries rows that score nothing, and without this
    /// an operator reviewing their log cannot tell one from a real contact, cannot check the
    /// sponsor's math against their own, and cannot tell an intended dupe from a logging
    /// mistake. That ambiguity did not exist while a dupe was never logged at all.
    ///
    /// ⚠️ **The UI must not re-derive this.** It was doing exactly that, over a fourth copy of
    /// the dupe key, which got both the key and the semantics wrong (it marked the original
    /// as well as the duplicate). This is the engine's own answer, from the row itself.
    ///
    /// Skipped when false: a 2048-row Remote capture is measured against a byte bound, and
    /// `"dupe":false` on every ordinary row spends ~28 KB of it saying nothing.
    #[serde(default, skip_serializing_if = "is_false")]
    pub dupe: bool,
    /// ⭐ **This row was worked in a mode the running contest bans** (FT8 at the Illinois QSO
    /// Party, the WSJT modes at Winter Field Day): logged and filed, and counted for nothing
    /// (`LoggedQso::banned_under`), so [`FieldDayStatus::qso_count`] leaves it out.
    ///
    /// It is the hosted Remote page's to read: that page recounts the contacts from the rows by
    /// their marks ([`dupe`](Self::dupe), [`sat`](Self::sat) under `satellite_credit: false`, and
    /// this) and refuses a capture whose count it cannot reproduce, so a row the count leaves out
    /// says so here or that page's contest view goes blank. Skipped when false, as `dupe` is.
    #[serde(default, skip_serializing_if = "is_false")]
    pub banned: bool,
    /// The row's contest seq — what the slot loop's forwarder names a row by when it pushes new
    /// contacts to N3FJP, the N1MM broadcast and WSJT-X listeners. Named, not counted: a
    /// removal and a new contact inside one slot leave the count where it was.
    ///
    /// ⛔ **NEVER ON THE WIRE** (`skip`): the hosted Remote page refuses a contest row carrying a
    /// key it does not know, so a row that serialised this would blank its Field Day view.
    #[serde(skip)]
    pub seq: u64,
    /// ⭐ **This contact's QSO number** — 1, 2, 3… in every contest, the number the log table
    /// shows and the submitted ADIF writes as `STX` (`FieldDayLog::qso_numbers`): in a serial
    /// contest the serial the contact was sent, in every other contest its place in the run. A
    /// removed contact's number stays spent. `None` (skipped) for a row with no number, and on a
    /// station older than the field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nr: Option<u32>,
}

/// `skip_serializing_if` for a flag that is false on almost every row. serde needs a path
/// taking `&bool`, and `Not::not` is not one.
fn is_false(b: &bool) -> bool {
    !*b
}

/// ⭐ **The running ruleset's dupe rule, as data** — mirrors
/// [`DupeRule`](tempo_core::contest::DupeRule) so the while-typing badge can build the
/// same key the engine will refuse on.
///
/// The strip used to hardcode `(call, band, mode class)`. That is the rule for exactly
/// two of the eighteen shipped rulesets (both Field Days): Sweepstakes keys on the call
/// alone, CQ WW and ARRL VHF drop the mode class, and every QSO party adds the county in
/// both directions. The badge was therefore wrong in sixteen of eighteen, and for the
/// QSO parties it was wrong in the expensive direction — `contest::dupe` puts it plainly:
/// *"Under-reporting a dupe costs one duplicate contact that scores zero; over-reporting
/// refuses a legal contact."*
///
/// ⚠️ **The engine remains the authority at log time.** This is what the strip needs to
/// stop CONTRADICTING it before the over, not a second place to decide dupes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DupeRuleDto {
    pub by_call: bool,
    pub by_band: bool,
    pub by_mode_class: bool,
    /// RECEIVED slot ids — working someone else's mobile.
    pub by_fields: Vec<String>,
    /// SENT slot ids — being the mobile.
    pub by_sent_fields: Vec<String>,
    /// Mode classes this ruleset counts as ONE. Same data as
    /// [`FieldDayStatus::dupe_mode_groups`], which predates this block and still ships
    /// for the readers that already consume it — the `dupes`/`dkeys` pattern on the club
    /// wire, where the narrower field is the older one's projection.
    pub mode_class_groups: Vec<Vec<String>>,
    /// ⭐ **This sponsor wants a duplicate LOGGED and scored zero, not refused.**
    ///
    /// It is on the wire because a dupe warning has to say the right thing, and the wrong
    /// thing here is worse than imprecise. CQ's instruction to entrants is *"please do not
    /// remove any QSOs from your log! This will cause the other station that worked you to
    /// lose credit for the contact"* — a missing row is a Not-In-Log penalty for THEM, worth
    /// twice the contact at CQ. A card that says "logging this again will be refused" in one
    /// of these ten contests advises the operator to do the one thing the sponsor asks
    /// them not to, so the UI picks its wording off this flag.
    ///
    /// False for both Field Days and for the QSO parties and VHF runnings, where a duplicate
    /// still is refused and nothing is written.
    pub log_dupes: bool,
}

/// ⚠️ **NOT `derive(Default)`, and the difference is a silent wrong answer.** Derived,
/// every flag would be `false` — a rule keying on NOTHING, under which every contact is
/// a dupe of every other. This default is only ever reached by deserialising a snapshot
/// from a build older than the field (Remote reading an older station), and what that
/// build meant is the `(call, band, mode class)` triple every surface hardcoded then. So
/// the default IS that triple: an old station keeps exactly the behaviour it had.
impl Default for DupeRuleDto {
    fn default() -> Self {
        Self {
            by_call: true,
            by_band: true,
            by_mode_class: true,
            by_fields: Vec::new(),
            by_sent_fields: Vec::new(),
            mode_class_groups: Vec::new(),
            // A build older than this field predates dupe logging entirely: every contest
            // REFUSED a duplicate then, so false is what that build meant.
            log_dupes: false,
        }
    }
}

/// Field Day mode status: my exchange, the log, score and multipliers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldDayStatus {
    // ⛔ **NO SESSION-LEVEL SENT EXCHANGE LIVES HERE** (spec §3.3 mechanism 2). The
    // `my_class`/`my_section` pair that used to sit at the top of this struct was
    // deleted rather than renamed: two interop emitters read it inside their per-QSO
    // loops and stamped one session-level exchange onto every row. What the session is
    // composing reaches the UI as `composing` below — a VECTOR, never a preformatted
    // string — and a row's own sent exchange is `FieldDayQso::mex`. An emitter looping
    // over rows therefore has the right value in hand and no reason to reach out here.
    pub running: bool,
    pub state: String,
    /// The call this contest entry is operated and logged under (`FieldDayLog::mycall`, the
    /// Cabrillo `CALLSIGN:`): Settings names it when a save would change the station's call
    /// mid-entry. `""` from a build that predates it.
    #[serde(default)]
    pub entry_call: String,
    /// The station currently being worked (the FD sequencer's partner) — lets
    /// the UI quiet decode popups about them mid-contact, like QsoStatus.dxcall.
    #[serde(default)]
    pub dxcall: Option<String>,
    /// The contacts that COUNT (`FieldDayLog::qso_count`), not the rows: `log` also holds each
    /// logged dupe and each satellite contact the contest gives no credit.
    pub qso_count: usize,
    pub sections: usize,
    /// The distinct sections worked (the identities behind `sections`), sorted —
    /// the worked-sections color board (spec §5) reads this.
    #[serde(default)]
    pub worked_sections: Vec<String>,
    /// Raw per-mode QSO points (phone 1, CW/digital 2) before multipliers.
    pub points: u32,
    /// The rules-file event id. NOT a closed pair - the rules table carries every contest
    /// Nexus scores (15 at the time of writing: both Field Days, Sweepstakes, the VHF
    /// runnings, CQ WW and WPX, and the state QSO parties) and grows with the file. Anything
    /// validating this downstream must match its shape, never an enumeration.
    #[serde(default)]
    pub event: String,
    /// QSO points × the power multiplier (the submittable QSO score).
    #[serde(default)]
    pub powered_points: u32,
    /// Claimed bonus points (the Settings checklist).
    #[serde(default)]
    pub bonus_points: u32,
    /// The claimed total: powered_points + bonus_points, or, for a contest that scores by
    /// objectives (Winter Field Day), QSO points × (objective multiplier + 1) —
    /// `FdRuleset::claimed_total`, the one formula.
    #[serde(default)]
    pub total_score: u32,
    /// ⭐ **The objective multiplier (OM) the ticked objectives earn**, for a contest that
    /// scores by objectives (Winter Field Day). `None` for every contest without an objective
    /// menu, and then absent on the wire: the hosted Remote page refuses a key it does not
    /// know, so every other contest's capture keeps the shape every published page accepts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub objective_multiplier: Option<u32>,
    /// ⭐ **`Some(false)` when this contest gives a satellite contact no credit** (Winter
    /// Field Day 2027), and then a row with a `sat` counts for nothing and is no dupe of
    /// anything, which the while-typing verdict reads. `None` — absent on the wire, for the
    /// Remote page's sake — for every contest that credits them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub satellite_credit: Option<bool>,
    /// The active-or-next occurrence of this event's window (Unix UTC),
    /// computed in Rust from the ruleset data — the single source the
    /// banner/countdown reads. (The TS date math this replaces hardcoded a
    /// 24 h duration, which dropped SFD's final 3 and WFD's final 6 hours.)
    #[serde(default)]
    pub event_start_unix: u64,
    #[serde(default)]
    pub event_end_unix: u64,
    /// ⭐ **How many multipliers this log has earned** — the count the score is
    /// multiplied by, summed over every universe the ruleset declares.
    ///
    /// **`None` means this contest has no multiplier concept** (both Field Day events);
    /// `Some(0)` means it has one and none has been worked yet. A `0` standing for both
    /// would make the scoreboard show a Field Day log a "0 Mults" tile and a QSO party
    /// with no contacts yet a "Sections" one, which is each contest wearing the other's
    /// display. `Scoring::score` applies the count only in the `Some` case, so a Field
    /// Day total is untouched.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mult_count: Option<u32>,
    /// ⭐ **An i18n key naming what this contest's computed score LEAVES OUT**, or
    /// empty when the score is complete (both Field Day events, OhQP, CQP).
    ///
    /// It comes off the ruleset, not from a table in the UI: TNQP and TXQP award
    /// bonus points COMPUTED from the log, which `PostMultiplier::Bonuses` (a menu
    /// the operator ticks) cannot express, so the total shown is honestly short of
    /// the sponsor's. **An operator must not read a claimed score off a number that
    /// silently omits their bonuses** — so the omission travels with the score.
    #[serde(default)]
    pub score_note_key: String,
    /// The active ruleset's rules year + the rules data's `generated` stamp —
    /// which parameters are scoring this log (the banner shows both).
    #[serde(default)]
    pub rules_year: u16,
    #[serde(default)]
    pub rules_generated: String,
    /// The assistance sources EFFECTIVELY ON right now — the display labels from
    /// `Settings::assistance_sources()` whose flag is true. The single list the
    /// warn-only assistance advisory reads: the UI never re-derives what counts
    /// as assistance from raw toggles (it would get cluster/AI-CW gating wrong).
    #[serde(default)]
    pub assistance_on: Vec<String>,
    /// ⭐ **The entry strip's "RST sent" box**: the report a CW or digital row of this session
    /// sends unless the operator types another (`599`; a phone row's is `59`). Present only
    /// while the operator has the box turned on (`Settings::contest_rst_sent_box`) AND the
    /// contest sends a constant RST, so a snapshot without it is byte for byte what it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rst_sent_box: Option<String>,
    pub log: Vec<FieldDayQso>,
    /// Club-sync state (the Nexus↔Nexus event sync) — `None` while neither
    /// hosting nor joined, so a solo Field Day pays nothing for the feature.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub club: Option<FdClubDto>,
    /// ⭐ **Where THIS SESSION's merged contacts go — the §18.1 control, default OFF.**
    ///
    /// Session state, not a setting: the answer to "how do I stop the QSO party going
    /// to my general logbook?" is a property of the run, and it goes away with the run
    /// rather than being a global the operator has to change back afterwards.
    #[serde(default)]
    pub upload: FdUploadDto,
    /// ⭐ **The slots this session RECEIVES, in receive order** — the entry strip's
    /// boxes (§9). Field Day: `CLASS`, `SECTION`.
    #[serde(default)]
    pub receives: Vec<FdFieldDto>,
    /// ⭐ **What this session is COMPOSING right now** — the read-only sent exchange
    /// beside the entry boxes, and what "I moved" edits. The source of a row's sent
    /// side, never the record of one: a row already logged carries its own.
    #[serde(default)]
    pub composing: Vec<FdFieldValueDto>,
    /// ⭐ **What `{EXCH}` keys right now** — this session's sent exchange WITHOUT the
    /// signal report, as the text a macro puts on the air (`"5"` in CQ WW CW, `"5 MA"`
    /// for a W/VE station in CQ WW RTTY, `"3A WI"` in Field Day). The RTTY macros read it
    /// here so they key exactly what the CW keyer's `{EXCH}` keys.
    ///
    /// ⚠️ **It describes the NEXT transmission and nothing else.** The rule above is not
    /// suspended: a string rendered from the session must never label a contact already
    /// logged, because a mobile's session moves and its rows must not. An emitter that
    /// describes a row reads that row's own `mex`.
    #[serde(default)]
    pub sent_exchange: String,
    /// ⭐ **The whole composing exchange as the operator READS IT ALOUD** — every sent
    /// slot in send order, report included, with the issued serial in place of the
    /// template's `"0"`. [`Engine::contest_composing_text`] renders it.
    ///
    /// ⚠️ **It exists so the number can reach the screen without reaching
    /// [`composing`](Self::composing).** That vector is also the "I moved" EDIT surface:
    /// put a live serial in it, let the operator commit the edit, and
    /// `ContestSession::move_to` writes the number into `my_exchange` — after which
    /// `serial_now` reads it back instead of the counter and **the run freezes there for
    /// the rest of the contest**. So the rendered string and the editable vector are two
    /// things on purpose, and `composing` keeps the placeholder.
    ///
    /// Why not reuse [`sent_exchange`](Self::sent_exchange): that one drops the RST,
    /// because `{RST}` is its own macro token. Nothing keys THIS — it is read by a human,
    /// and on phone it is the only place the number appears — so dropping `599` would
    /// lose part of what a CQ WW RTTY operator actually says.
    #[serde(default)]
    pub composing_text: String,
    /// ⭐ **The same exchange as a PHONE contact sends it** — the report at two digits (`59
    /// MCHE` where [`composing_text`](Self::composing_text) reads `599 MCHE`), exactly as a
    /// phone row is stamped. [`Engine::contest_composing_text_phone`] renders it. The phone
    /// cockpit's Give line and a phone strip's Sending line read it, so what is said is what is
    /// logged; CW and the keyboard modes read `composing_text`.
    ///
    /// ⚠️ **Never sent to Remote yet**: the hosted page refuses a key it does not list, so
    /// `leave_out_the_hosts_own` empties it and an empty one is not serialised. The page falls
    /// back to `composing_text`, as it always read.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub composing_text_phone: String,
    /// ⭐ **The Cabrillo header lines this contest's sponsor requires that the file exported now
    /// would leave out** (`"CATEGORY-POWER"`, `"CATEGORY-BAND"`…), in the ruleset's order —
    /// `FieldDayLog::cabrillo_missing` against the entrant's Settings, the same header the export
    /// writes. Data, not prose: the Contest screen names each one in words, with where it is
    /// set, before the export. Empty for every contest whose sponsor's requirements this build
    /// does not read (all but the CQ contests), for a `CHECKLOG`, and when nothing is missing.
    ///
    /// ⚠️ **Never sent to Remote**, for `composing_text_phone`'s reason: the hosted page refuses a
    /// key it does not list, so `leave_out_the_hosts_own` empties it and an empty one is not
    /// serialised. The export it is about runs only at the station.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cabrillo_missing: Vec<String>,
    /// ⭐ **This session sends a serial number** (Sweepstakes, CQ WPX) — `ContestSession::serial_now`
    /// has a number to give — so Clear test contacts starts the serials again at 001, and only then
    /// does the Contest screen say so. False for a contest that sends none: both Field Day events and
    /// the QSO parties that send a county.
    ///
    /// ⚠️ **Never sent to Remote**, for `composing_text_phone`'s reason: the hosted page refuses a
    /// key it does not list, so `leave_out_the_hosts_own` clears it and a false one is not
    /// serialised. Clear test contacts is not offered there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub sends_serial: bool,
    /// The bands this contest runs on (`"20m"`), from the ruleset, as ADVISORY data — the strip
    /// says so when the rig is elsewhere, and nothing refuses a contact over it. Empty when the
    /// ruleset names none, which is every contest before CQ WW RTTY.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bands: Vec<String>,
    /// ⭐ **Mode classes this contest's dupe rule counts as ONE mode** — ILQP's *"once
    /// per band and mode (phone and CW/digital)"*, `[["CW", "DIG"]]`.
    ///
    /// The strip's while-typing DUPE badge compares the mode it is about to log against
    /// the log's rows, and without this it would compare `DIG` with `CW` and show no
    /// badge for a contact the engine is about to refuse. Empty for every contest that
    /// counts its three classes separately, which is every one but this. Mirrors
    /// [`DupeRule::mode_class_groups`](tempo_core::contest::DupeRule::mode_class_groups);
    /// the engine remains the authority at log time.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub dupe_mode_groups: Vec<Vec<String>>,
    /// ⭐ **The whole dupe rule** — see [`DupeRuleDto`]. `dupe_mode_groups` above is one
    /// of its six components and keeps shipping on its own for the readers that already
    /// read it; everything else about the rule was unreachable from the UI until this.
    #[serde(default)]
    pub dupe_rule: DupeRuleDto,
    /// ⭐ **This station's call is in the USA or Canada, and it is about to send the DX
    /// exchange** (no QTH) because the contest state it was given is blank or not listed —
    /// a WARNING the strip shows, never a refusal. `None` for every other session. Data,
    /// not prose: the UI words it. See `ContestSession::location_warning`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location_warning: Option<LocationWarningDto>,
    /// The session's current role id — `""` for a symmetric contest, which is both
    /// Field Day events. The strip shows it beside the exchange only when it names
    /// something, so an operator can see which role they are in before they cross a
    /// line that would end the session (§3.3 ruling 3).
    #[serde(default)]
    pub role: String,
    /// One block per [`BoardSpec`](tempo_core::contest::BoardSpec) — the generalised
    /// multiplier display. Field Day: one board, over `SECTION`.
    #[serde(default)]
    pub boards: Vec<FdBoardDto>,
    /// ⭐ **The contacts in this position's contest journal this session did not load, and
    /// why** — the journal is one file per position whatever contest it last ran, and a
    /// restore loads only this session's rows: this contest's, from this running of it (a
    /// rehearsal days before is another). They stay in the journal, untouched, and every
    /// rewrite of it carries them on. `None` when nothing was kept out.
    ///
    /// ⚠️ A key the hosted Remote page's Field Day check must know before a station sends it
    /// (`ui/src/remote-web/field-day.ts` refuses any status key it does not), so the page
    /// that takes it is deployed before the release that writes it. Absent when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kept_out: Option<FdKeptOutDto>,
    /// ⭐ **The contest journal's last writes FAILED** — the contacts since the last good one are
    /// in memory only, and a power cut loses them. The Contest screen and the log strip say so in
    /// red. `None` when the last write was good. A later good write clears it.
    ///
    /// ⚠️ **Never sent to Remote**, for `cabrillo_missing`'s reason: the hosted page refuses a key
    /// it does not list, so `leave_out_the_hosts_own` empties it. The remedy is at the station.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsaved: Option<FdUnsavedDto>,
    /// ⭐ **Who is at the key now** — the operator the next contact will be stamped with
    /// (`FieldDayLog::operator`), `""` when nobody is named.
    #[serde(default)]
    pub operator_now: String,
    /// ⭐ **Per-operator statistics** (`FieldDayLog::operator_stats`), best first: the
    /// counting rows grouped by the operator stamped on each. Empty with no contacts, and on a
    /// snapshot from a build older than the field.
    #[serde(default)]
    pub operators: Vec<FdOperatorDto>,
}

/// [`FieldDayStatus::operators`]: one operator's share of the contest log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdOperatorDto {
    /// The operator stamp; `""` for the contacts that name nobody.
    pub operator: String,
    pub qsos: u32,
    /// QSO points, before multipliers, power and bonuses.
    pub points: u32,
    /// The multipliers this operator worked first.
    pub new_mults: u32,
    /// Contacts per hour over the last 10 minutes (the count × 6) and over the last hour.
    pub rate10: u32,
    pub rate60: u32,
    /// The best UTC clock hour: its start (Unix seconds) and its contacts. `0`/`0` with none.
    pub best_hour_start_unix: u64,
    pub best_hour_qsos: u32,
    pub band_mode: Vec<FdBandModeDto>,
}

/// One cell of [`FdOperatorDto::band_mode`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdBandModeDto {
    pub band: String,
    /// The scoring class (`CW` / `PH` / `DIG`), as a contest row records it.
    pub mode: String,
    pub qsos: u32,
}

impl From<tempo_core::fieldday::OperatorStats> for FdOperatorDto {
    fn from(s: tempo_core::fieldday::OperatorStats) -> Self {
        Self {
            operator: s.operator,
            qsos: s.qsos,
            points: s.points,
            new_mults: s.new_mults,
            rate10: s.last_10_min * 6,
            rate60: s.last_60_min,
            best_hour_start_unix: s.best_hour.0,
            best_hour_qsos: s.best_hour.1,
            band_mode: s
                .band_mode
                .into_iter()
                .map(|(band, mode, qsos)| FdBandModeDto { band, mode, qsos })
                .collect(),
        }
    }
}

/// [`FieldDayStatus::unsaved`]: the contest journal writes that failed since the last good one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdUnsavedDto {
    /// Writes that failed in a row.
    pub failed_writes: u32,
    /// When the last good write landed (Unix UTC seconds); absent when none has this run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_saved_unix: Option<u64>,
}

/// [`FieldDayStatus::kept_out`]: the journal's rows of another contest, and of another
/// running of this one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdKeptOutDto {
    pub other_contest: u32,
    pub other_running: u32,
}

/// The [`FieldKind`](tempo_core::contest::FieldKind) discriminant as the wire tag the
/// UI switches on.
///
/// A tag, not a rendering: the strip decides a box's width and its while-typing verdict
/// from it, and an unknown tag must fall back to "a text box with no verdict" rather
/// than approximate one — the same rule [`FieldKind::Pattern`] states for a consumer
/// with no matcher.
pub fn field_kind_tag(k: &tempo_core::contest::FieldKind) -> &'static str {
    use tempo_core::contest::FieldKind as K;
    match k {
        K::Rst { .. } => "rst",
        K::Serial { .. } => "serial",
        K::Enum { .. } => "enum",
        K::Pattern { .. } => "pattern",
        K::Number { .. } => "number",
        K::Grid { .. } => "grid",
        K::Text { .. } => "text",
        K::Call => "call",
        K::OneOf(_) => "oneOf",
    }
}

/// [`MultScope`](tempo_core::contest::MultScope) as the wire tag a board carries, so a
/// per-band board can say so rather than being silently drawn as a per-log one.
pub fn mult_scope_tag(s: tempo_core::contest::MultScope) -> &'static str {
    use tempo_core::contest::MultScope as S;
    match s {
        S::PerLog => "perLog",
        S::PerBand => "perBand",
        S::PerMode => "perMode",
        S::PerBandMode => "perBandMode",
    }
}

/// ⭐ **One exchange slot, as the entry strip renders a box for it** (§9).
///
/// The strip is DYNAMIC: it renders Call plus one box per slot in the session role's
/// receive order, which is this list. Field Day sends `CLASS`, `SECTION` and therefore
/// renders exactly the two boxes it always has.
///
/// ⚠️ `key` is a SLOT ID and an invariant token — never translated, never shown as
/// prose when the catalog has a caption for it.
/// [`tempo_core::contest::LocationWarning`] on the wire: what the operator typed as their
/// state (`""` = nothing) and the listed codes it most likely means (several = ambiguous,
/// and the operator picks).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocationWarningDto {
    pub typed: String,
    pub hints: Vec<String>,
    /// The DXCC entity the station's own call is in, so the words can name Mexico.
    pub entity: String,
}

impl From<&tempo_core::contest::LocationWarning> for LocationWarningDto {
    fn from(w: &tempo_core::contest::LocationWarning) -> Self {
        Self {
            typed: w.typed.clone(),
            hints: w.hints.iter().map(|h| h.to_string()).collect(),
            entity: w.entity.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdFieldDto {
    /// The [`FieldSpec::key`](tempo_core::contest::FieldSpec::key).
    pub key: String,
    /// The [`FieldKind`](tempo_core::contest::FieldKind) discriminant, lowerCamel:
    /// `"rst"`, `"serial"`, `"enum"`, `"pattern"`, `"number"`, `"grid"`, `"text"`,
    /// `"call"`, `"oneOf"`. The strip sizes and validates a box from it.
    pub kind: String,
    /// Can a contact be logged without this slot?
    pub required: bool,
    /// For an `enum` slot, the [`Domain::id`](tempo_core::contest::Domain::id) whose
    /// membership is the while-typing verdict. `None` for every other kind.
    ///
    /// ⚠️ The domain's VALUES do not ride here. The verdict is zero-IPC — it runs on
    /// every keystroke against data already in hand — and 85 section codes on every
    /// 300 ms snapshot to answer a question a static table answers is a cost with no
    /// buyer. The UI keeps the value sets, keyed by this id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    /// ⭐ **Every domain this slot can draw a value from**, in the order the rules file
    /// declares them: one entry for an `enum`, one per `enum` ARM of a `oneOf`, empty for
    /// a slot with no domain at all.
    ///
    /// [`domain`](Self::domain) above stays the VERDICT and a `oneOf` has none — its
    /// free-text arm is how a sponsor says "or anything else", so membership cannot
    /// refuse a value there. This is what the strip SUGGESTS from, which is a different
    /// question: an Illinois county typed as `Cook` is a legal value the operator has
    /// not finished typing, and the strip can only offer `COOK` if it knows which
    /// universes the slot draws on.
    ///
    /// ⚠️ The VALUES still do not ride here, for the reason `domain` gives: the UI keeps
    /// the tables, keyed by these ids.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub domains: Vec<String>,
    /// ⭐ **A `oneOf` with an arm that is not a list** (free text): the sponsor's "or anything
    /// else", so [`domains`](Self::domains) is NOT every value the slot takes. The Texas and
    /// Tennessee QSO Parties list their own counties only, and a station outside the state sends
    /// its state or province through this arm; the strip must not refuse what it cannot check.
    /// `false` (absent from the wire) for every other slot.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub open: bool,
    /// For a `number` slot, its inclusive bounds (a CQ zone: 1 and 40) — what lets the
    /// strip refuse `41` while it is typed. `None` for every other kind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<u32>,
    /// The ADIF tag a RECEIVED value of this slot exports under (`CQZ`, `RST_RCVD`), when
    /// the rules file declares one. It is what the slot MEANS, in a vocabulary somebody
    /// else defined, so the strip finds the CQ-zone box by `CQZ` rather than by guessing
    /// from a slot id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adif: Option<String>,
    /// The rules file's own word for this slot — [`FieldSpec::label`], the on-air label that
    /// introduces it (`NAME` in "NAME ALEX") — when it declares one. The strip captions the
    /// box with it in place of the words it derives from the slot's lists and kind. `None`
    /// for a positional slot, which is every slot shipped today, and then the key is absent
    /// from the wire.
    ///
    /// [`FieldSpec::label`]: tempo_core::contest::FieldSpec::label
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

impl FdFieldDto {
    /// The strip's view of one received slot, read straight off its [`FieldSpec`].
    ///
    /// [`FieldSpec`]: tempo_core::contest::FieldSpec
    pub fn from_spec(f: &tempo_core::contest::FieldSpec) -> Self {
        use tempo_core::contest::FieldKind;
        let (min, max) = match f.kind {
            FieldKind::Number { min, max } => (Some(min), Some(max)),
            _ => (None, None),
        };
        Self {
            key: f.key.to_string(),
            kind: field_kind_tag(&f.kind).to_string(),
            required: f.required,
            domain: match f.kind {
                FieldKind::Enum { domain } => Some(domain.id.to_string()),
                _ => None,
            },
            domains: match f.kind {
                FieldKind::Enum { domain } => vec![domain.id.to_string()],
                FieldKind::OneOf(arms) => arms
                    .iter()
                    .filter_map(|a| match a {
                        FieldKind::Enum { domain } => Some(domain.id.to_string()),
                        _ => None,
                    })
                    .collect(),
                _ => Vec::new(),
            },
            open: match f.kind {
                FieldKind::OneOf(arms) => arms.iter().any(|a| !matches!(a, FieldKind::Enum { .. })),
                _ => false,
            },
            min,
            max,
            adif: f.adif.rcvd.map(str::to_string),
            label: f.label.map(str::to_string),
        }
    }
}

/// One copied exchange value, as the read-only sent display shows it.
///
/// ⚠️ **A vector, never a preformatted string** (§3.3 mechanism 2). A rendered
/// session-level exchange is the thing three emitters got wrong by stamping it on rows
/// it did not describe; what crosses this seam is the slots, so a consumer that wants
/// a row's exchange has to go and get the row's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdFieldValueDto {
    pub key: String,
    pub raw: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
}

/// One block of the multiplier display (§9) — the generalised worked-sections board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdBoardDto {
    /// [`BoardSpec::id`](tempo_core::contest::BoardSpec::id) — one id, one block.
    pub id: String,
    /// The received slot this board is over.
    pub slot: String,
    /// The domain supplying the cell universe, when the slot has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    /// `"perLog"` | `"perBand"` | `"perMode"` | `"perBandMode"`.
    pub scope: String,
    /// The distinct values worked, sorted.
    pub worked: Vec<String>,
    /// ⭐ **The distinct values the CLUB has worked**, sorted — every position's contacts, this
    /// laptop's included: on the host from its club log, on a position from what the host sent
    /// (`ClubMirror::mults`). The board lights each, and marks this laptop's own (`worked`) apart.
    ///
    /// Empty, and not serialised, without club sync and from a host older than the list (the
    /// board is then this laptop's own, as it always was) — and on everything Remote reads, which
    /// is sent nothing new (`leave_out_the_hosts_own` in the shell empties it).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub club: Vec<String>,
}

/// The per-session upload control (§18.1).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdUploadDto {
    /// The switch. **False on every new session.**
    pub enabled: bool,
    /// The destination logbooks, by connector id.
    pub destinations: Vec<String>,
    /// Every connector id the merge understands — the picker's options, from the one
    /// place the mask is built, so a picker cannot offer a destination that uploads
    /// nowhere.
    pub available: Vec<String>,
    /// ⚠️ **The limitation this control does NOT close, in the operator's own words.**
    /// ClubLog's catch-up sweep re-queues every logged QSO ClubLog never accepted the
    /// next time a ClubLog password is saved — regardless of this switch. An operator
    /// who reads "upload: off" and gets a ClubLog upload anyway has been misled by us,
    /// not surprised by ClubLog.
    pub hint: String,
}

/// One club band-board row — where a position is and how it is doing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubBoardRow {
    /// This position's identity — stable, unique, and NOT for display. It is the
    /// row's key; the raw id used to double as the label, which put "9a85f060"
    /// on the club board where a tent name belongs.
    pub posid: String,
    /// Friendly label ("CW tent"). EMPTY when the position has not been named —
    /// what an unnamed position reads as is prose, so the UI decides it.
    pub pos_name: String,
    pub band: String,
    pub mode: String,
    pub operator: String,
    /// Merged rows from this position (raw).
    pub qsos: u64,
    /// Merged rows in the trailing 60 min.
    pub rate: u64,
    /// Seconds since the host last heard from it — the UI stale-marks
    /// rows past 15 s (readings are never silently stale).
    pub last_seen_secs: u64,
    /// That position's clock minus the host's, in ms, as it measured it over the club
    /// link and reported it to the host. Filled on the HOST's board only; `None` on a
    /// position's, and for a position that has not measured one (a Nexus older than the
    /// measurement, or no round trip yet). Shown on the board, never applied to anything.
    ///
    /// ⚠️ A key the hosted Remote page's Field Day check must know before a station sends
    /// it (`ui/src/remote-web/field-day.ts` refuses any board key it does not), so the page
    /// that takes it is deployed before the release that writes it. Absent, not `null`, when
    /// there is no value, so a position's board, which never has one, stays exactly what an
    /// older page takes; only a host's measured rows carry the key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock_ms: Option<i64>,
    /// ⭐ **Where this position's link stands, as the HOST's own screen says it**
    /// (`fdevent::PositionLink`): "connected" | "reconnecting" | "lost" | "removed", and "host" for
    /// the host's own position. Filled on the HOST's board from its live club log; on a
    /// position's, only "removed", for a position the host's line says its operator removed
    /// (`fdsync::WireBoardRow::removed`), and `None` otherwise.
    ///
    /// ⛔ This Nexus's own screens only: the Remote capture and Remote's snapshot leave it out
    /// (`remote_service::query::field_day::leave_out_the_hosts_own`), so the hosted page's Field
    /// Day check, which refuses a board key it does not know, never meets it; the board every
    /// position and the TV are sent never carried it (a position's word comes from a flag).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// Seconds since the host last HEARD this position on its own socket (`ClubLog::heard_secs`),
    /// beside [`link`](Self::link): `None` for one this run of the host has not heard, the host's
    /// own, and on a position's board. Left out of Remote as `link` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heard_secs: Option<u64>,
}

/// The club block on [`FieldDayStatus`]: sync honesty + the down-flowed club
/// state every position holds (host included — it mirrors itself over
/// loopback, so this block is uniform across roles).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubDto {
    /// "disabled" | "offline" | "behind" | "synced" — DERIVED from (link
    /// liveness, queued), so the chip can never disagree with the queue.
    pub sync_state: String,
    /// Own rows the host has not acked yet.
    pub queued: u64,
    /// Unix seconds the link went down (0 unless offline).
    pub offline_since_unix: u64,
    /// True when this instance is the host (fd_host_enable).
    pub hosting: bool,
    /// Event name + host callsign from the welcome.
    pub event: String,
    pub host_call: String,
    /// Club counters as pushed down: claimed score, raw merged QSOs,
    /// distinct sections.
    pub score: u32,
    pub qsos: u64,
    pub sections: u32,
    /// Local minus host clock (secs) at the last welcome — the UI warns
    /// above ±30 s ("check this PC's clock"); nothing is ever adjusted.
    pub skew_secs: i64,
    /// The last host `error` line, verbatim (version refusal etc.).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    /// Club dupe keys `(call, band, mode class)` NOT already in the own log —
    /// the entry fields' while-typing warning checks own ∪ these. Club-only
    /// keys keep the list small (the own log already ships in `log`).
    pub dupes: Vec<(String, String, String)>,
    /// ⭐ **The club keys under the running ruleset's own rule** — what the strip
    /// actually compares against. [`dupes`](Self::dupes) above is the legacy
    /// `(call, band, mode class)` projection of the same contacts, exactly as `fdsync`
    /// documents the pair on the wire they arrive on; that projection is the right key
    /// for Field Day and the wrong one for the other fifteen rulesets, which is why the
    /// unprojected list has to come this far too.
    ///
    /// ⚠️ Club-only like `dupes`, each dropping what the own log already carries — but
    /// each under ITS OWN key, so outside Field Day the two are not row-for-row equal.
    #[serde(default)]
    pub dkeys: Vec<Vec<String>>,
    pub board: Vec<FdClubBoardRow>,
    /// ⭐ **The host's warning that its board is as big as one club line carries** — set on
    /// the HOST only, from the moment one more position as long as its longest might not fit
    /// on the board every position is sent, and absent before. `shown` below `positions` is
    /// the board already cut to the positions heard from most recently.
    ///
    /// ⚠️ A key the hosted Remote page's Field Day check must know before a station sends it
    /// (`ui/src/remote-web/field-day.ts` refuses any club key it does not), so the page that
    /// takes it is deployed before the release that writes it. Absent unless it applies.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub board_full: Option<FdBoardFullDto>,
    /// ⭐ **The laptops this host turned away, and what each was told** — the HOST's alone:
    /// the refusal a JOIN met (a version, a contest or an exchange role this club does not
    /// run, a position another laptop holds), the latest per laptop, kept while it keeps
    /// trying. The position's own screen shows the same sentence, from the host's `error` line,
    /// so both ends say which value differs and where to set it.
    ///
    /// ⚠️ A key the hosted Remote page's Field Day check must know first, as `board_full`
    /// is. Absent when empty.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub refused: Vec<FdClubRefusedDto>,
    /// ⭐ **The contacts this host kept out of the club's log** — the HOST's alone, for the rest
    /// of the event (`fdevent::ClubLog::kept_out`): how many, and the newest it names, each with
    /// the position that sent it and why. Each stays in that position's own log.
    ///
    /// ⚠️ A key the hosted Remote page's Field Day check must know first, as `board_full`
    /// is. Absent when none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kept_out: Option<FdClubKeptOutDto>,
    /// ⭐ **The positions sending another county than the club** — the HOST's alone: each
    /// position whose newest contact in the club's log sent another county, state, province or
    /// section than the club's own session sends (`fdevent::ClubLog::other_location`), named as
    /// its line on the board names it, with both values. A warning, never a refusal: its
    /// contacts are taken as sent. Read off the contacts, so a position is named once it has
    /// logged one; in a Field Day club off the class and section each position reports, so before.
    ///
    /// ⚠️ **Never sent to Remote**: the hosted page refuses a key it does not list, so
    /// `leave_out_the_hosts_own` empties it and an empty one is not serialised.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub other_location: Vec<FdClubOtherLocationDto>,
    /// ⭐ **This laptop's own club code** (`fdevent::club_code`), on its club line: what the host
    /// compares with the code on its turned-away list before it gives this laptop a position.
    /// Empty, and absent, when this Nexus has no club key.
    ///
    /// ⛔ This laptop's screen and the host's only: the Remote capture and Remote's snapshot leave
    /// it out (`remote_service::query::field_day::leave_out_the_hosts_own`), the TV's board never
    /// had it, and nothing logs it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub club_code: String,
}

/// ⭐ **This laptop's club link** ([`AppSnapshot::club_link`]): where its join stands and, on the
/// host, its hosting line. Shown in Settings' club section and on the Contest screen whatever the
/// Field Day mode switch says, which is why it is not in [`FdClubDto`]: that block exists only
/// while the mode is on.
///
/// ⛔ This laptop's screen only: it carries this computer's network addresses and its club code,
/// so Remote's snapshot leaves it out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClubLinkDto {
    /// "host" | "position".
    pub role: String,
    /// The address this laptop's position joins, with the port it uses (the host's own is its
    /// loopback).
    pub addr: String,
    /// `fdevent::LinkState`: "looking" | "joined" | "turnedAway" | "unreachable" | "lost".
    pub state: String,
    /// Why the last attempt did not reach the host, in "unreachable" and in "lost" once an
    /// attempt has failed: "badAddress" | "refused" | "noAnswer".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// The host's own words, in "turnedAway".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub told: Option<String>,
    /// When the link went down (unix seconds), in "lost"; 0 otherwise.
    pub down_since_unix: u64,
    /// The event and the host's call from the last welcome (empty before one).
    pub event: String,
    pub host_call: String,
    /// This laptop's position, by the name the host's board shows it under.
    pub position: String,
    /// This laptop's club code (`fdevent::club_code`), empty without a club key.
    pub club_code: String,
    /// The host's alone: its hosting line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hosting: Option<ClubHostingDto>,
    /// ⭐ A position's link to its host in the host board's words (`fdevent::ClubMirror::status`):
    /// "connected" | "reconnecting" | "lost", once it has been in the event at this address. `None`
    /// before then, while the host turns it away (`told` says why), and on the host.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// Seconds since this laptop last heard its host, beside [`status`](Self::status).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heard_secs: Option<u64>,
    /// ⭐ **How many of this laptop's contacts the club's log does not take because they were
    /// logged on another call than the club's** (`Engine::fd_on_another_call`): each stays in
    /// this laptop's own log and is never sent, so the club chip does not count it as owed.
    /// `None` when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other_call: Option<u64>,
    /// ⭐ This laptop is set to another class or section than its Field Day club
    /// (`Engine::fd_other_exchange`). `None` while they agree, and with an older host.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other_exchange: Option<ClubOtherExchangeDto>,
}

/// [`ClubLinkDto::other_exchange`]: the class and section the club sends and this laptop's, as
/// they go on the air ("3O WI", "1H WI").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClubOtherExchangeDto {
    pub club: String,
    pub mine: String,
    /// How many contacts in this laptop's log were sent with another than the club's. They stay as
    /// they were sent.
    pub logged: u64,
}

/// [`ClubLinkDto::hosting`]: whether the club is open, where a position joins it, and who is in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClubHostingDto {
    /// The port is open and the club log is up.
    pub up: bool,
    pub port: u16,
    /// Where a position joins: each of this laptop's network addresses with the port, and the
    /// adapter it is on.
    pub addrs: Vec<ClubLanAddrDto>,
    /// Other positions connected now: this laptop's own, joined over loopback, is left out. The
    /// positions the host's board says Connected (`fdevent::PositionLink`), counted from the same
    /// reading, so the line and the board agree.
    pub connected: u32,
    /// Why it is not up (`fdevent::HostFailure`): "start" | "portInUse" | "port".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed: Option<String>,
    /// The words that came with the failure: the engine's sentence or the system's.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub detail: String,
    /// Why this laptop's disk does not take the club's contacts now, in the system's words
    /// (`club_journal::DiskSays`); `None` while it does.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsaved: Option<String>,
    /// …and it has taken them again within the last minute.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub saved_again: bool,
}

/// One entry of [`ClubHostingDto::addrs`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClubLanAddrDto {
    /// `address:port`, as a joiner types it.
    pub addr: String,
    /// The adapter's name ("Wi-Fi"), empty when the system gives none.
    pub adapter: String,
}

/// [`FdClubDto::kept_out`]: how many contacts the host keeps listed, and the newest of them
/// (at most `fdevent::KEPT_OUT_SHOWN`), oldest of those first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubKeptOutDto {
    pub total: u32,
    pub latest: Vec<FdClubRefusedDto>,
}

/// One entry of [`FdClubDto::other_location`]: the position, by what its line on the host's
/// board says, what its newest contact sent, and what the club sends in that slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubOtherLocationDto {
    /// The name the host's board shows it under (`fdevent::ClubLog::shown_names`), empty for a
    /// position with none.
    pub pos_name: String,
    /// Who is at it, as its line on the board says: what an unnamed position reads as.
    pub operator: String,
    /// What its newest contact sent, or in a Field Day club the class and section it reports.
    pub sent: String,
    /// What the club sends there.
    pub club: String,
}

/// ⭐ **What the host's "Import a laptop's file…" did** (`Engine::fd_club_import`): how many of
/// the file's contacts it added, how many were duplicates or already in, and how many it kept out
/// and why. Nothing is ever taken out of the club's log.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubImportDto {
    /// New contacts in the club's log.
    pub added: usize,
    /// Duplicates of a contact the club holds: merged as sync merges one, and the club's files
    /// keep the earliest.
    pub dupes: usize,
    /// Contacts the club already held, from that position.
    pub already_in: usize,
    /// Kept out: of another contest, of another running of this one, logged on another call than
    /// the club's, taken back on that laptop, and records that cannot be read.
    pub other_contest: usize,
    pub other_running: usize,
    pub other_call: usize,
    pub taken_back: usize,
    pub unreadable: usize,
    /// Kept out where every contact enters the club's log, each with the host screen's sentence.
    pub refused: Vec<FdImportRefusedDto>,
}

/// One contact the club's intake kept out of an import ([`FdClubImportDto::refused`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdImportRefusedDto {
    pub call: String,
    pub reason: String,
}

/// ⭐ **The club log, as the host's own screen lists it** (`Engine::fd_club_log_newest`): how many
/// contacts the club holds, and the newest of them, newest first. A joined laptop answers the same
/// list, as the host sent it on its `rows` lines (`tempo_net::fdsync::ClubRows`).
///
/// ⛔ The station's own screens only, as the answer to a command of its own. It rides nothing
/// else: not the snapshot (so not Remote's, whose Field Day check refuses a key it does not know),
/// not the TV board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubLogDto {
    /// Every contact in the club's log, duplicates included: the count the club line says.
    pub total: u64,
    /// The newest of them, at most `fdevent::CLUB_LOG_SHOWN`, newest first.
    pub rows: Vec<FdClubLogRow>,
}

/// One contact of [`FdClubLogDto`]: the columns of the contest log table, read as
/// [`FieldDayQso`]'s are, and the position that logged it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubLogRow {
    pub call: String,
    /// What they sent, Field Day's two slots ([`FieldDayQso::class`] and `section`)…
    pub class: String,
    pub section: String,
    /// …and, for any other contest, one value per received slot of the club's session, in its
    /// order (blank where the row has none), as [`FieldDayQso::rcvd`]. Empty for Field Day.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rcvd: Vec<String>,
    pub band: String,
    /// Scoring class: "DIG" | "CW" | "PH".
    pub mode: String,
    /// The on-air mode behind the class, empty where none was recorded.
    #[serde(default)]
    pub submode: String,
    /// The logging position's clock when it was logged: what the club's files write.
    pub when_unix: u64,
    /// The position that logged it, by id: the key of its line on the host's board, never shown.
    pub posid: String,
    /// Its seq at that position: `(posid, seq)` is the row's identity in the club's log, and the
    /// list's key for it. Never shown.
    pub seq: u64,
    /// …and by the name the host's board shows it under (`fdevent::ClubLog::shown_names`), empty
    /// for a position with none: what an unnamed position reads as is the screen's to say.
    pub pos_name: String,
    /// ⭐ A later contact of a key the club already holds, by the earliest-wins dedupe the club's
    /// files are written by (`fdevent::ClubLog::newest`). Skipped when false, as on
    /// [`FieldDayQso::dupe`].
    #[serde(default, skip_serializing_if = "is_false")]
    pub dupe: bool,
}

/// One entry of [`FdClubDto::refused`], and of [`FdClubKeptOutDto::latest`] (there `call` is
/// the call of the position that sent the contact, and `reason` the sentence about it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdClubRefusedDto {
    /// The position's name, as its JOIN gave it (empty when it has none).
    pub pos_name: String,
    /// The station call its JOIN gave.
    pub call: String,
    /// The sentence the position was sent, verbatim.
    pub reason: String,
    /// ⭐ **What the host's Give button sends back** (`Engine::fd_club_give_position`): on an
    /// entry of the HOST's turned-away list for a laptop turned away because another laptop
    /// holds its position, and absent from every other entry. A number the host made to name
    /// the entry, never the laptop's club key or its hash.
    ///
    /// ⚠️ The host's own screen acts on it, and nothing else: the Remote capture leaves it out
    /// (`remote_service::query::field_day`), so the hosted page's Field Day check, which refuses
    /// a key it does not know, never meets it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handle: Option<u64>,
    /// ⭐ **The turned-away laptop's club code** (`fdevent::club_code`), from the key its JOIN
    /// carried: the code that laptop's own screen shows, and the one thing on the entry it cannot
    /// choose. Absent for a JOIN with no key, and on every kept-out entry.
    ///
    /// ⛔ The host's own screen only, as `handle` is: the Remote capture and Remote's snapshot
    /// leave it out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub club_code: Option<String>,
}

/// [`FdClubDto::board_full`]: how many positions the host's club has, and how many of them
/// the board each position is sent can carry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdBoardFullDto {
    pub positions: u32,
    pub shown: u32,
}

/// Serializable per-source upload status (mirror of `tempo_core` `UploadStatus`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadStatusDto {
    /// "pending" | "accepted" | "duplicate" | "rejected" | "authfail".
    pub outcome: String,
    pub when_unix: i64,
    /// The failure CLASS as a token — "credentials" | "cert" | "station-location" | "record"
    /// | "partial" | "unclassified" | "declared" — exactly like `outcome`, and for the same
    /// reason. [`tempo_core::logbook::UploadDetail::ALL`] is the set; this list is a reading
    /// aid and cannot be relied on to be current.
    ///
    /// ⛔ Not the service's prose, and not the English sentence either: this DTO round-trips
    /// back into a `QsoRecord`, so a free string here would be a way to write text into
    /// `log.adi` from the webview. Anything that is not a known token is dropped on the way
    /// back. See [`tempo_core::logbook::UploadDetail`].
    pub detail: Option<String>,
}

/// Serializable per-source outbound upload state (mirror of `UploadState`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadStateDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lotw: Option<UploadStatusDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eqsl: Option<UploadStatusDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qrz: Option<UploadStatusDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clublog: Option<UploadStatusDto>,
}

impl From<tempo_core::logbook::UploadStatus> for UploadStatusDto {
    fn from(s: tempo_core::logbook::UploadStatus) -> Self {
        UploadStatusDto {
            outcome: s.outcome.code().to_string(),
            when_unix: s.when_unix,
            detail: s.detail.map(|d| d.code().to_string()),
        }
    }
}
impl From<UploadStatusDto> for tempo_core::logbook::UploadStatus {
    fn from(s: UploadStatusDto) -> Self {
        tempo_core::logbook::UploadStatus {
            outcome: tempo_core::logbook::UploadOutcome::from_code(&s.outcome)
                .unwrap_or(tempo_core::logbook::UploadOutcome::Rejected),
            when_unix: s.when_unix,
            detail: s
                .detail
                .as_deref()
                .and_then(tempo_core::logbook::UploadDetail::from_code),
        }
    }
}
impl From<tempo_core::logbook::UploadState> for UploadStateDto {
    fn from(u: tempo_core::logbook::UploadState) -> Self {
        UploadStateDto {
            lotw: u.lotw.map(Into::into),
            eqsl: u.eqsl.map(Into::into),
            qrz: u.qrz.map(Into::into),
            clublog: u.clublog.map(Into::into),
        }
    }
}
impl From<UploadStateDto> for tempo_core::logbook::UploadState {
    fn from(u: UploadStateDto) -> Self {
        tempo_core::logbook::UploadState {
            lotw: u.lotw.map(Into::into),
            eqsl: u.eqsl.map(Into::into),
            qrz: u.qrz.map(Into::into),
            clublog: u.clublog.map(Into::into),
        }
    }
}

/// A single logged contact from the general logbook (Chat/QSO contacts; Field
/// Day keeps its own contest log). The serializable mirror of
/// `tempo_core::logbook::QsoRecord`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoggedQso {
    /// The row's stable identity (`APP_NEXUS_ID`), as its canonical text — OPAQUE to the UI,
    /// which carries it back as an address and never parses or constructs one.
    ///
    /// `None` for a row that is not in a log yet (a form's draft) and for one served by a
    /// station older than 1.14, which minted no ids. Outbound only: see the conversion back
    /// for why an incoming id is deliberately ignored.
    #[serde(default)]
    pub id: Option<String>,
    pub call: String,
    pub grid: Option<String>,
    /// DXCC entity name (country), resolved from the callsign — the key DXer field.
    #[serde(default)]
    pub country: Option<String>,
    /// The cty.dat-RESOLVED entity for this row's callsign, filled by the
    /// command layer (which owns the table). THE award identity for UI
    /// comparisons: the stored `country` is free text whose spelling depends on
    /// who wrote it (QRZ says "Germany"/"Russia", cty.dat says "Fed. Rep. of
    /// Germany"/"European Russia"), so keying "new one" or entity counts on it
    /// made the two systems disagree forever. `country` is display text.
    #[serde(default)]
    pub entity: Option<String>,
    /// US state (ADIF STATE, 2-letter) for WAS, when known.
    #[serde(default)]
    pub state: Option<String>,
    pub band: String,
    pub freq_mhz: f64,
    /// ADIF `FREQ_RX` — the receive frequency of a SPLIT contact (MHz), present only when it
    /// differs from `freqMhz`. On the DTO so the Logbook can show it: the field was recorded
    /// and exported, but nothing in the UI read it, so a split contact looked simplex.
    ///
    /// Outbound only, for the same reason `id` is — the edit form has no control for it.
    #[serde(default)]
    pub freq_rx_mhz: Option<f64>,
    /// Mode / tier label ("TempoFast" | "FT8" | "CW" | "SSB" | "USB" | "LSB" | "FM" …).
    pub mode: String,
    /// Signal report sent / received as a string: CW "599" / phone "59" / digital "-12".
    pub rst_sent: Option<String>,
    pub rst_rcvd: Option<String>,
    /// Operator name (ADIF NAME) — callbook autofill / ragchew logging.
    #[serde(default)]
    pub name: Option<String>,
    /// QSO location / city (ADIF QTH).
    #[serde(default)]
    pub qth: Option<String>,
    /// Short sharable remark (ADIF COMMENT).
    #[serde(default)]
    pub comment: Option<String>,
    /// Free-form multi-line operator notes (ADIF NOTES).
    #[serde(default)]
    pub notes: Option<String>,
    /// Transmit power in watts (ADIF TX_PWR).
    #[serde(default)]
    pub tx_power: Option<f64>,
    /// Contact time, Unix seconds (UTC).
    pub when_unix: u64,
    /// #329: when the contact ENDED (ADIF `TIME_OFF`/`QSO_DATE_OFF`), Unix seconds (UTC),
    /// or `None` when it was never recorded. On the DTO so the Logbook can show and edit it
    /// — the field was written at log time and exported, but nothing in the UI read it, so
    /// an operator had no way to see a wrong one, let alone repair it.
    ///
    /// ⚠️ `None` means LEAVE ALONE, not "clear it": `Logbook::update_record` puts the stored
    /// value back when an incoming record has none, so a producer that does not fill this in
    /// cannot wipe an end time it never knew about.
    #[serde(default)]
    pub time_off_unix: Option<u64>,
    /// Whether the time of day is actually KNOWN. `false` for imported
    /// date-only records: `when_unix` then anchors at midnight for ordering,
    /// no TIME_ON is written, and LoTW/eQSL sends exclude the record (both
    /// match on time). Defaults `true` so legacy payloads keep their meaning.
    #[serde(default = "default_true")]
    pub time_known: bool,
    /// Confirmed via ANY channel (LoTW / eQSL / paper QSL).
    pub confirmed: bool,
    /// Award-eligible confirmation (LoTW or paper only — eQSL excluded). Drives
    /// the award counts; the UI can distinguish award-grade from eQSL-only.
    #[serde(default)]
    pub award_confirmed: bool,
    /// WHICH channel(s) confirmed — the per-source truth behind the booleans
    /// (all-false on legacy records whose sync predates the split).
    #[serde(default)]
    pub qsl_rcvd: QslRcvdDto,
    /// Operator-declared OUTBOUND QSL-request state (did I send a card, how, when).
    /// A request, NOT a confirmation.
    #[serde(default)]
    pub qsl_sent: QslSentDto,
    /// Awards credit GRANTED by ARRL (normalized ADIF codes, e.g. "DXCC").
    #[serde(default)]
    pub credit_granted: Vec<String>,
    /// Awards credit applied/submitted but not yet granted.
    #[serde(default)]
    pub credit_submitted: Vec<String>,
    /// Per-source outbound upload state (drives the "Upload to LoTW (N)" count +
    /// the diagnostics R1/R9/R2 reasons).
    #[serde(default)]
    pub upload: UploadStateDto,
    /// POTA/SOTA on-the-air references — my activation (my_*) and the station I hunted (their_*).
    /// Previously dropped from the DTO, so parks were invisible to the log form + table.
    #[serde(default)]
    pub ota: OtaDto,
    /// Import-carried award identity + the unmodelled-field remainder (see
    /// `QsoRecord`). Carried through the DTO so a per-row connector push and an
    /// edit round-trip don't strip a satellite QSO's credit fields or a master
    /// log's foreign fields.
    #[serde(default)]
    pub dxcc: Option<u32>,
    #[serde(default)]
    pub prop_mode: Option<String>,
    #[serde(default)]
    pub sat_name: Option<String>,
    #[serde(default)]
    pub operator: Option<String>,
    #[serde(default)]
    pub station_callsign: Option<String>,
    /// #239: the operator's own grid (ADIF `MY_GRIDSQUARE`) and rig (`MY_RIG`) for this contact.
    /// On the DTO so the Logbook shows and edits them, and a held prompt-to-log record keeps them.
    #[serde(default)]
    pub my_grid: Option<String>,
    #[serde(default)]
    pub my_rig: Option<String>,
    #[serde(default)]
    pub extra: Vec<(String, String)>,
    /// The contest block of a contact logged in a contest, for the Logbook to SHOW (its contest
    /// and exchange columns, the detail view). OUTBOUND ONLY: the reverse conversion ignores it,
    /// as it always set `contest: None`, and the edit policy restores the stored block
    /// (`Logbook::update_record`) — the window has no control that edits one, and this carries
    /// only part of it (no session, no merge identity), so it must never become a write path.
    ///
    /// Skipped when absent, so every ordinary contact — and every golden of one — serializes
    /// byte for byte as before. ⚠️ `engine/remote_logging.rs`'s `PendingRecord` flattens this
    /// type beside its own `gridSource`; it has no sidecar named `contest`, so the held-contact
    /// journal keeps one key per name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contest: Option<LoggedContestDto>,
}

/// A contest contact's contest fields as the Logbook shows them — a display mirror of the part of
/// `tempo_core::logbook::ContestFields` an operator reads: the contest, the serials, the ADIF
/// exchange strings and the exchange as logged, field by field.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoggedContestDto {
    /// ADIF `CONTEST_ID`.
    #[serde(default)]
    pub contest_id: String,
    /// ADIF `STX` / `SRX`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stx: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub srx: Option<u32>,
    /// ADIF `STX_STRING` / `SRX_STRING`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stx_string: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub srx_string: Option<String>,
    /// The exchange sent and received, `(field, value)` in the order it is rendered.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sent: Vec<(String, String)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rcvd: Vec<(String, String)>,
    /// The exchange's own standard ADIF columns, `(tag, value)` (`CNTY`, `ARRL_SECT`, `CQZ` …):
    /// what the ADIF writer, the uploads and the awards read for those fields on this contact, so
    /// the contact card shows them and does not offer to change them beside it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub adif: Vec<(String, String)>,
}

impl From<tempo_core::logbook::ContestFields> for LoggedContestDto {
    fn from(c: tempo_core::logbook::ContestFields) -> Self {
        LoggedContestDto {
            contest_id: c.contest_id,
            stx: c.stx,
            srx: c.srx,
            stx_string: c.stx_string,
            srx_string: c.srx_string,
            sent: c.sent,
            rcvd: c.rcvd,
            adif: c.adif,
        }
    }
}

/// On-the-air (POTA/SOTA) references for a QSO — serde mirror of `tempo_core::logbook::Ota`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtaDto {
    /// The program I'm activating under ("POTA" / "SOTA"), if activating.
    pub my_program: Option<String>,
    /// My park/summit reference ("K-1234" / "W7A/MN-001").
    pub my_ref: Option<String>,
    /// The program of the station I hunted.
    pub their_program: Option<String>,
    /// The park/summit reference I hunted.
    pub their_ref: Option<String>,
    /// The worked station's IOTA island-group reference ("NA-001").
    pub iota: Option<String>,
}

impl From<tempo_core::logbook::Ota> for OtaDto {
    fn from(o: tempo_core::logbook::Ota) -> Self {
        OtaDto {
            my_program: o.my_program,
            my_ref: o.my_ref,
            their_program: o.their_program,
            their_ref: o.their_ref,
            iota: o.iota,
        }
    }
}

impl From<OtaDto> for tempo_core::logbook::Ota {
    fn from(o: OtaDto) -> Self {
        tempo_core::logbook::Ota {
            my_program: o.my_program,
            my_ref: o.my_ref,
            their_program: o.their_program,
            their_ref: o.their_ref,
            iota: o.iota,
        }
    }
}

/// One activation offered by the per-activation export — serde mirror of
/// `tempo_core::logbook::LoggedActivation`.
///
/// The unit is (your park) × (UTC day) × (the callsign you signed), because that is the unit
/// POTA credits and the unit its submission filename names. `qsos` rides along so the picker can
/// show the count before the operator uploads a day that never reached ten.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoggedActivationDto {
    pub program: Option<String>,
    pub reference: String,
    pub day_start_unix: u64,
    pub date: String,
    pub callsign: Option<String>,
    pub qsos: usize,
}

impl From<tempo_core::logbook::LoggedActivation> for LoggedActivationDto {
    fn from(a: tempo_core::logbook::LoggedActivation) -> Self {
        LoggedActivationDto {
            program: a.program,
            reference: a.reference,
            day_start_unix: a.day_start_unix,
            date: a.date,
            callsign: a.callsign,
            qsos: a.qsos,
        }
    }
}

/// A Logbook export — serde mirror of `crate::logexport::Exported`: the file, and the changes
/// made before the export was asked for that the logbook database did not hold yet, so the file
/// lacks. The operator's ruling (SPEC-2 v3 C15) is that the file is written anyway — the rescue a
/// failing disk needs — and the screen says how many it lacks. Both `0`: nothing to say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogExportDto {
    pub text: String,
    /// Still being saved: on their way to the database, or sent again until it takes them.
    pub saving: u32,
    /// Refused by the database for what they are: kept in memory for the session and asked
    /// about when Nexus quits.
    pub held: u32,
}

impl From<crate::logexport::Exported> for LogExportDto {
    fn from(e: crate::logexport::Exported) -> Self {
        LogExportDto {
            text: e.text,
            saving: e.saving as u32,
            held: e.held as u32,
        }
    }
}

impl From<tempo_core::logbook::QsoRecord> for LoggedQso {
    fn from(r: tempo_core::logbook::QsoRecord) -> Self {
        // The state every reader counts: a merged contest contact's exchange STATE, which its
        // uploads carry and WAS counts, else the record's own (`record_field`). The Logbook's
        // State column and edit form show this one.
        let state = tempo_core::logbook::record_field(&r, "STATE")
            .map(str::to_string)
            .or_else(|| r.state.clone());
        LoggedQso {
            id: r.id.map(|id| id.to_string()),
            call: r.call,
            grid: r.grid,
            country: r.country,
            // Filled by the command layer (get_log) — tempo-app has no cty.dat.
            entity: None,
            state,
            band: r.band,
            freq_mhz: r.freq_mhz,
            freq_rx_mhz: r.freq_rx_mhz,
            mode: r.mode,
            rst_sent: r.rst_sent,
            rst_rcvd: r.rst_rcvd,
            name: r.name,
            qth: r.qth,
            comment: r.comment,
            notes: r.notes,
            tx_power: r.tx_power,
            when_unix: r.when_unix,
            time_off_unix: r.time_off_unix,
            time_known: r.time_known,
            confirmed: r.confirmed,
            award_confirmed: r.award_confirmed,
            qsl_rcvd: QslRcvdDto {
                card: r.qsl_rcvd.card,
                lotw: r.qsl_rcvd.lotw,
                eqsl: r.qsl_rcvd.eqsl,
                qrz: r.qsl_rcvd.qrz,
            },
            qsl_sent: r.qsl_sent.into(),
            credit_granted: r.credit_granted,
            credit_submitted: r.credit_submitted,
            upload: r.upload.into(),
            ota: r.ota.into(),
            dxcc: r.dxcc,
            prop_mode: r.prop_mode,
            sat_name: r.sat_name,
            operator: r.operator,
            station_callsign: r.station_callsign,
            my_grid: r.my_grid,
            my_rig: r.my_rig,
            extra: r.extra,
            contest: r.contest.map(|c| LoggedContestDto::from(*c)),
        }
    }
}

/// Per-channel inbound confirmation (mirrors tempo_core::logbook::QslRcvd).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QslRcvdDto {
    pub card: bool,
    pub lotw: bool,
    pub eqsl: bool,
    /// QRZ Logbook native confirmation — displayed as confirmed, but not award-eligible.
    #[serde(default)]
    pub qrz: bool,
}

/// Operator-declared OUTBOUND QSL-request state (mirrors tempo_core::logbook::QslSent).
/// A request, NOT a confirmation. `via` is the ADIF `QSL_SENT_VIA` letter ("B"/"D"/"E").
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QslSentDto {
    pub sent: bool,
    pub via: Option<char>,
    pub date_unix: Option<u64>,
}

impl From<tempo_core::logbook::QslSent> for QslSentDto {
    fn from(s: tempo_core::logbook::QslSent) -> Self {
        QslSentDto {
            sent: s.sent,
            via: s.via.map(|v| v.code().chars().next().unwrap_or('?')),
            date_unix: s.date_unix,
        }
    }
}
impl From<QslSentDto> for tempo_core::logbook::QslSent {
    fn from(s: QslSentDto) -> Self {
        tempo_core::logbook::QslSent {
            sent: s.sent,
            via: s
                .via
                .and_then(|c| tempo_core::logbook::QslVia::from_code(&c.to_string())),
            date_unix: s.date_unix,
            // The operator's CLEAR decision is deliberately not on this wire, and does not
            // need to be. Every path that turns a `LoggedQso` back into a stored record either
            // creates a NEW contact (never cleared) or goes through `Logbook::update_record`,
            // which copies the whole `QslSent` off the existing record so an edit form cannot
            // wipe an operator-declared mark. Carrying it here would only add a breaking wire
            // field the UI has no use for.
            cleared_unix: None,
        }
    }
}

impl From<LoggedQso> for tempo_core::logbook::QsoRecord {
    fn from(q: LoggedQso) -> Self {
        tempo_core::logbook::QsoRecord {
            // ⚠️ An incoming id is DROPPED, and that is the safe direction rather than an
            // oversight. This conversion builds records that are APPENDED as well as ones
            // that replace an existing row, and a payload echoing back an id it was shown
            // would put a second row under an identity the log already holds. Identity is
            // the log's to assign (`Logbook::add`) and, on an edit, to preserve
            // (`update_record` restores the stored id). A command that means to address an
            // existing row names it in a target argument, never inside the record.
            id: None,
            call: q.call,
            grid: q.grid,
            country: q.country,
            state: q.state,
            band: q.band,
            freq_mhz: q.freq_mhz,
            // The SPLIT receive leg now rides the wire OUTBOUND, so the Logbook can show it,
            // but it is still dropped on the way in: the edit form has no control for it, and
            // `Logbook::update_record` restores the stored value when an incoming record
            // leaves it empty (the same rule it applies to TIME_OFF and the park refs). A
            // manually logged contact has no split leg. Reading it back here would let a
            // display field become a write path without a control ever having been built.
            freq_rx_mhz: None,
            mode: q.mode,
            rst_sent: q.rst_sent,
            rst_rcvd: q.rst_rcvd,
            name: q.name,
            qth: q.qth,
            comment: q.comment,
            notes: q.notes,
            tx_power: q.tx_power,
            when_unix: q.when_unix,
            // #329: carried both ways now, so the log form can show and repair an end time.
            // `None` still means LEAVE ALONE rather than clear — `update_record` restores
            // the stored value, the same rule it applies to the split leg and the park refs.
            time_off_unix: q.time_off_unix,
            confirmed: q.confirmed,
            award_confirmed: q.award_confirmed,
            qsl_rcvd: tempo_core::logbook::QslRcvd {
                card: q.qsl_rcvd.card,
                lotw: q.qsl_rcvd.lotw,
                eqsl: q.qsl_rcvd.eqsl,
                qrz: q.qsl_rcvd.qrz,
            },
            qsl_sent: q.qsl_sent.into(),
            credit_granted: q.credit_granted,
            credit_submitted: q.credit_submitted,
            upload: q.upload.into(),
            ota: q.ota.into(),
            // Carried through the DTO round trip (a UI edit of an imported
            // date-only record must not fabricate time-knowledge). update_record
            // additionally guards the unchanged-time-of-day case.
            time_known: q.time_known,
            dxcc: q.dxcc,
            prop_mode: q.prop_mode,
            sat_name: q.sat_name,
            operator: q.operator,
            station_callsign: q.station_callsign,
            my_grid: q.my_grid,
            my_rig: q.my_rig,
            extra: q.extra,
            // `q.contest` is a display copy and deliberately dropped: an edit keeps the stored
            // block (`Logbook::update_record`), and a new contact from the window has none.
            contest: None,
        }
    }
}

/// Result of a LoTW upload attempt (a TQSL batch sign+upload).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadReportDto {
    /// QSOs in the batch dispatched to TQSL.
    pub dispatched: usize,
    /// Outcome tag (lowercase): "pending" (signed+sent) | "duplicate" (all already
    /// on file) | "rejected" | "authfail" | "retry" (network — try again) | "none"
    /// (nothing to upload) | "askCall" (nothing sent: `no_call` needs the operator's answer).
    pub outcome: String,
    /// Sanitized TQSL message on a non-success outcome.
    pub detail: Option<String>,
    /// Contacts of the batch EDITED while TQSL was signing it: the outcome is not recorded on
    /// them, because LoTW holds the version that was signed, and they are offered again with
    /// the next upload. The connection log carries the same count.
    #[serde(default)]
    pub skipped_edited: usize,
    /// Contacts of the batch DELETED from the log while TQSL was signing it.
    #[serde(default)]
    pub skipped_deleted: usize,
    /// Contacts held back from the batch because TQSL does not know their mode yet (a JTTY
    /// contact, written `MODE=MFSK SUBMODE=JTTY`): left unsent and unstamped, and named in the
    /// connection log, rather than dropped inside TQSL. LoTW only; 0 elsewhere.
    #[serde(default)]
    pub held_mode: usize,
    /// Contacts signed with the Station Location in Settings because they fit two station
    /// profiles naming different locations. LoTW only; 0 elsewhere.
    #[serde(default)]
    pub location_tie: usize,
    /// Contacts signed with the Station Location in Settings because they fit none of the station
    /// profiles, while one names a location. LoTW only; 0 elsewhere.
    #[serde(default)]
    pub location_unmatched: usize,
    /// The tie and no-match contacts above were signed from the call, grid and place fields in
    /// their own records (signing from the ADIF), not with the Station Location in Settings. LoTW only.
    #[serde(default)]
    pub location_from_adif: bool,
    /// Contacts not sent because a later TQSL run could not run (TQSL gone or timed out, the
    /// upload file not written), or did not start after a run whose stamps were not confirmed on
    /// disk (`unconfirmed_after_error`), once earlier runs had sent theirs: left unsent and
    /// unstamped, and offered again with the next upload. LoTW only; 0 elsewhere.
    #[serde(default)]
    pub unsent_after_error: usize,
    /// What stopped them, when `unsent_after_error` or `unconfirmed_after_error` is not 0.
    #[serde(default)]
    pub unsent_error: Option<String>,
    /// Contacts of a later TQSL run that TQSL signed and sent, whose stamp could not be shown to be
    /// on disk: they went to LoTW and are counted in `dispatched` (one whose stamp the disk refused
    /// stays owed and is sent again), and the runs after theirs did not start. LoTW only; 0
    /// elsewhere.
    #[serde(default)]
    pub unconfirmed_after_error: usize,
    /// With the outcome "askCall": the contacts that record no call of their own, and what they
    /// would be signed as. LoTW only.
    #[serde(default)]
    pub no_call: Option<LotwNoCall>,
    /// Contacts left out of the batch because they record no call of their own and the operator
    /// did not say to send them: still marked not uploaded. LoTW only; 0 elsewhere.
    #[serde(default)]
    pub left_no_call: usize,
}

/// The contacts of a LoTW upload signed from the ADIF that do not say which call they were made
/// under (no STATION_CALLSIGN, whatever their OPERATOR says), and the station's own call and grid
/// they would be signed with. The operator is asked before any of them is sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotwNoCall {
    pub count: usize,
    /// How many of them name an OPERATOR other than `call`.
    pub operators: usize,
    /// The station's call now, from Settings.
    pub call: String,
    /// The station's grid now, where one of them records no grid either; else empty.
    pub grid: String,
    /// Which contacts they are, by record id: a yes is for these and no others.
    pub ids: Vec<String>,
}

/// The operator's answer to [`LotwNoCall`], with the question as it was shown: a yes holds for
/// that call, that grid and those contacts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotwNoCallAnswer {
    /// Send them as `call`; else leave them out and send the rest.
    pub send: bool,
    #[serde(flatten)]
    pub asked: LotwNoCall,
}

/// Result of importing an external ADIF logbook (deduped merge).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportStats {
    pub added: usize,
    pub skipped: usize,
    /// Records ALREADY in the log that this import upgraded — the confirmations,
    /// credits and STATE/COUNTRY detail a LoTW/eQSL/QRZ download restates about
    /// contacts you logged long ago. Counted separately from `added` because it is
    /// invisible in the QSO count: an import that adds nothing can still be the one
    /// that fixes every award.
    pub updated: usize,
    pub total: usize,
    /// The import's run in the Logbook's history: what its Undo undoes, and nothing else
    /// (`tempo_app::loghistory::undo_run`). `None` from a build that named none.
    #[serde(default)]
    pub run: Option<String>,
    /// The confirmations of a LoTW report that match no contact in the log: reported, and added
    /// only when the operator presses Add (`logwrite::add_lotw_unmatched`). 0 for any other file.
    #[serde(default)]
    pub unmatched: usize,
}

/// A confirmation in a synced report with no matching logged QSO (diagnostic).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotwOrphan {
    pub call: String,
    pub band: String,
    pub mode: String,
    pub when_unix: u64,
    pub reason: String,
}

/// Result of reconciling a LoTW (or any ADIF) confirmation report into the log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LotwSyncResult {
    pub matched: usize,
    pub newly_confirmed: usize,
    /// Newly confirmed by ANY channel (incl. eQSL) — the headline count for an
    /// eQSL sync, where `newly_confirmed` (award-grade) is always 0.
    pub newly_confirmed_any: usize,
    pub newly_credited: usize,
    pub newly_submitted: usize,
    /// QSOs whose own LoTW upload was promoted Pending→Accepted by the own-echo
    /// pull this sync (your side is now confirmed on file). 0 for a paste-reconcile.
    pub promoted: usize,
    /// New QSOs pulled DOWN and added to the log (QRZ two-way sync only — LoTW/eQSL
    /// reconcile confirmations onto existing QSOs and never add). 0 for those paths.
    #[serde(default)]
    pub added: usize,
    pub orphans: Vec<LotwOrphan>,
}

impl From<tempo_core::reconcile::ReconcileSummary> for LotwSyncResult {
    fn from(s: tempo_core::reconcile::ReconcileSummary) -> Self {
        LotwSyncResult {
            matched: s.matched,
            newly_confirmed: s.newly_confirmed,
            newly_confirmed_any: s.newly_confirmed_any,
            newly_credited: s.newly_credited,
            newly_submitted: s.newly_submitted,
            promoted: 0, // set by the online sync after the own-echo pull
            added: 0,    // set by the QRZ two-way sync after the import pass

            orphans: s
                .orphans
                .into_iter()
                .map(|o| LotwOrphan {
                    call: o.call,
                    band: o.band,
                    mode: o.mode,
                    when_unix: o.when_unix,
                    reason: o.reason,
                })
                .collect(),
        }
    }
}

// --- Confirmation diagnostics ("why isn't this QSO confirmed?") ---------------

/// A structured, operator-facing action, flattened for the UI (only the fields
/// relevant to `kind` are populated).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionDto {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub found: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logged: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggested: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub call: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub other_index: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub until_unix: Option<i64>,
    /// The id of the contact at `other_index` — the twin a duplicate is to be reviewed against —
    /// on the desktop's report only ([`DiagnosticsReportDto::name_rows`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other_id: Option<String>,
}

impl From<tempo_core::diagnostics::Action> for ActionDto {
    fn from(a: tempo_core::diagnostics::Action) -> Self {
        use tempo_core::diagnostics::Action as A;
        let mut d = ActionDto {
            kind: String::new(),
            source: None,
            detail: None,
            field: None,
            found: None,
            expected: None,
            logged: None,
            suggested: None,
            call: None,
            other_index: None,
            until_unix: None,
            other_id: None,
        };
        match a {
            A::UploadToLotw => d.kind = "uploadToLotw".into(),
            A::UploadToQrz => d.kind = "uploadToQrz".into(),
            A::UploadToEqsl => d.kind = "uploadToEqsl".into(),
            A::UploadToClublog => d.kind = "uploadToClublog".into(),
            A::ReUpload { source, detail } => {
                d.kind = "reUpload".into();
                d.source = Some(source);
                d.detail = detail;
            }
            A::Reauthenticate { source } => {
                d.kind = "reauthenticate".into();
                d.source = Some(source);
            }
            A::NudgePartner { call, source } => {
                d.kind = "nudgePartner".into();
                d.call = Some(call);
                d.source = Some(source);
            }
            A::FixField {
                field,
                found,
                expected,
            } => {
                d.kind = "fixField".into();
                d.field = Some(field);
                d.found = Some(found);
                d.expected = Some(expected);
            }
            A::CorrectBustedCall { logged, suggested } => {
                d.kind = "correctBustedCall".into();
                d.logged = Some(logged);
                d.suggested = Some(suggested);
            }
            A::MergeDuplicate { other_index } => {
                d.kind = "mergeDuplicate".into();
                d.other_index = Some(other_index);
            }
            A::Wait { until_unix } => {
                d.kind = "wait".into();
                d.until_unix = Some(until_unix);
            }
            A::None => d.kind = "none".into(),
        }
        d
    }
}

/// One ranked reason a QSO isn't confirmed (+ the suggested fix).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReasonDto {
    pub code: String,
    pub confidence: String,
    pub explanation: String,
    pub action: ActionDto,
}

fn reason_code_str(c: tempo_core::diagnostics::ReasonCode) -> &'static str {
    use tempo_core::diagnostics::ReasonCode as R;
    match c {
        R::R1NeverUploaded => "r1",
        R::R2PartnerHasnt => "r2",
        R::R3WrongSource => "r3",
        R::R4aBandMismatch => "r4a",
        R::R4bModeMismatch => "r4b",
        R::R4cDateMismatch => "r4c",
        R::R4dMissingState => "r4d",
        R::R5Lag => "r5",
        R::R6BustedCall => "r6",
        R::R7Duplicate => "r7",
        R::R9UploadBounced => "r9",
    }
}

impl From<tempo_core::diagnostics::Reason> for ReasonDto {
    fn from(r: tempo_core::diagnostics::Reason) -> Self {
        use tempo_core::diagnostics::Confidence as C;
        ReasonDto {
            code: reason_code_str(r.code).into(),
            confidence: match r.confidence {
                C::Confident => "confident".into(),
                C::Likely => "likely".into(),
            },
            explanation: r.explanation,
            action: r.action.into(),
        }
    }
}

/// A per-QSO diagnosis row.
///
/// `index` is the contact's LOG POSITION; the desktop's report also names it by its id and shows
/// it as its list does (SPEC-2 v2 §3, C17a), so the Awards view can act on it — ask for its row,
/// upload it — without holding the log. Those five are absent from a report that has not been
/// named ([`DiagnosticsReportDto::name_rows`]): the Remote's report is sent without them, to pages
/// whose parser admits no other field.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QsoDiagnosisDto {
    pub index: usize,
    pub award: String,
    pub status: String,
    pub reasons: Vec<ReasonDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub band: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when_unix: Option<u64>,
}

impl From<tempo_core::diagnostics::QsoDiagnosis> for QsoDiagnosisDto {
    fn from(d: tempo_core::diagnostics::QsoDiagnosis) -> Self {
        use tempo_core::diagnostics::QsoAwardStatus as S;
        QsoDiagnosisDto {
            index: d.index,
            award: d.award,
            status: match d.status {
                S::Credited => "credited".into(),
                S::Confirmed => "confirmed".into(),
                S::ConfirmedWrongSource => "confirmedWrongSource".into(),
                S::NeedsAction => "needsAction".into(),
                S::PendingLag => "pendingLag".into(),
            },
            reasons: d.reasons.into_iter().map(ReasonDto::from).collect(),
            id: None,
            call: None,
            band: None,
            mode: None,
            when_unix: None,
        }
    }
}

/// A rollup bucket ("12 QSOs need a LoTW confirmation").
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionBucketDto {
    pub kind: String,
    pub count: usize,
    pub qso_indices: Vec<usize>,
    /// The id of each contact at `qso_indices`, in the same order — on the desktop's report only
    /// ([`DiagnosticsReportDto::name_rows`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qso_ids: Option<Vec<Option<String>>>,
}

/// One entity a single award-grade fix away from a new slot / new entity.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OneAwayDto {
    pub entity: String,
    pub bands: Vec<String>,
    pub new_entity: bool,
}

/// The whole confirmation-diagnostics report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReportDto {
    pub diagnoses: Vec<QsoDiagnosisDto>,
    pub buckets: Vec<ActionBucketDto>,
    #[serde(default)]
    pub one_away: Vec<OneAwayDto>,
    pub waiting_on_partner: usize,
    pub pending_lag: usize,
}

impl From<tempo_core::diagnostics::DiagnosticsReport> for DiagnosticsReportDto {
    fn from(r: tempo_core::diagnostics::DiagnosticsReport) -> Self {
        DiagnosticsReportDto {
            diagnoses: r.diagnoses.into_iter().map(QsoDiagnosisDto::from).collect(),
            buckets: r
                .buckets
                .into_iter()
                .map(|b| ActionBucketDto {
                    kind: b.kind,
                    count: b.count,
                    qso_indices: b.qso_indices,
                    qso_ids: None,
                })
                .collect(),
            one_away: r
                .one_away
                .into_iter()
                .map(|o| OneAwayDto {
                    entity: o.entity,
                    bands: o.bands,
                    new_entity: o.new_entity,
                })
                .collect(),
            waiting_on_partner: r.waiting_on_partner,
            pending_lag: r.pending_lag,
        }
    }
}

impl DiagnosticsReportDto {
    /// Name every contact the report points at by its id — and show each diagnosed contact as
    /// its list shows it — from what the diagnosis read: `rows` and their `ids`, in log order,
    /// where its indices point (SPEC-2 v2 §3, C17a). A position they do not hold is left
    /// unnamed.
    pub fn name_rows(
        &mut self,
        rows: &[tempo_core::diagnostics::DiagRow],
        ids: &[Option<tempo_core::logbook::RecordId>],
    ) {
        let id = |i: usize| ids.get(i).copied().flatten().map(|id| id.to_string());
        for d in &mut self.diagnoses {
            if let Some(r) = rows.get(d.index) {
                d.id = id(d.index);
                d.call = Some(r.call.clone());
                d.band = Some(r.band.clone());
                d.mode = Some(r.mode.clone());
                d.when_unix = Some(r.when_unix);
            }
            for reason in &mut d.reasons {
                reason.action.other_id = reason.action.other_index.and_then(id);
            }
        }
        for b in &mut self.buckets {
            b.qso_ids = Some(b.qso_indices.iter().map(|&i| id(i)).collect());
        }
    }
}

/// A QRZ.com callsign-lookup result (the serde DTO over the pure
/// [`tempo_core::qrz::QrzLookup`]). `grid`/`state` are subscriber-only and are
/// routinely `None` for free QRZ accounts.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrzLookupDto {
    pub call: String,
    pub name: Option<String>,
    /// QRZ `<nickname>` — the operator's preferred short name; the UI shows it in
    /// place of the full name when present. `None` for HamQTH (no such field).
    pub nickname: Option<String>,
    pub qth: Option<String>,
    pub grid: Option<String>,
    pub state: Option<String>,
    pub country: Option<String>,
    pub dxcc: Option<u32>,
    pub cq_zone: Option<u32>,
    pub itu_zone: Option<u32>,
    /// Profile photo URL (QRZ `<image>` / HamQTH `<picture>`) — routinely `None`.
    pub image: Option<String>,
    /// The station's EXACT position when the callbook reported a trustworthy one, so
    /// the caller card can show the same distance/bearing QRZ itself does instead of
    /// re-deriving them from the center of a grid square. Always both or neither.
    /// `None` is the normal case (free QRZ account, `<geoloc>` provenance too weak) and
    /// means "fall back to the locator" — never "0, 0".
    #[serde(default)]
    pub lat: Option<f64>,
    #[serde(default)]
    pub lon: Option<f64>,
    /// The rest of what a contact can hold ([`tempo_core::qrz::QrzLookup`] names each): county,
    /// IOTA, e-mail, web page, QSL route, the LoTW/eQSL/paper-card flags and the UTC offset in
    /// hours. Each is routinely `None`, and absent from an older answer.
    #[serde(default)]
    pub county: Option<String>,
    #[serde(default)]
    pub iota: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub web: Option<String>,
    #[serde(default)]
    pub qsl_via: Option<String>,
    #[serde(default)]
    pub lotw: Option<bool>,
    #[serde(default)]
    pub eqsl: Option<bool>,
    #[serde(default)]
    pub paper_qsl: Option<bool>,
    #[serde(default)]
    pub utc_offset: Option<f32>,
}

impl From<tempo_core::qrz::QrzLookup> for QrzLookupDto {
    fn from(r: tempo_core::qrz::QrzLookup) -> Self {
        QrzLookupDto {
            call: r.call,
            name: r.name,
            nickname: r.nickname,
            qth: r.qth,
            grid: r.grid,
            state: r.state,
            country: r.country,
            dxcc: r.dxcc,
            cq_zone: r.cq_zone,
            itu_zone: r.itu_zone,
            image: r.image,
            lat: r.lat,
            lon: r.lon,
            county: r.county,
            iota: r.iota,
            email: r.email,
            web: r.web,
            qsl_via: r.qsl_via,
            lotw: r.lotw,
            eqsl: r.eqsl,
            paper_qsl: r.paper_qsl,
            utc_offset: r.utc_offset,
        }
    }
}

/// callook.info, the third callbook, flows into the same DTO. It holds US licences only, so the
/// country is the United States; the DXCC number is left to the country file, as for the others.
impl From<tempo_core::callook::CallookLookup> for QrzLookupDto {
    fn from(r: tempo_core::callook::CallookLookup) -> Self {
        QrzLookupDto {
            call: r.call,
            name: r.name,
            qth: r.qth,
            grid: r.grid,
            state: r.state,
            country: Some("United States".to_string()),
            lat: r.lat,
            lon: r.lon,
            ..Default::default()
        }
    }
}

/// The free HamQTH fallback flows into the SAME DTO — its [`HamQthLookup`] has
/// identical fields, so QRZ and HamQTH results are interchangeable to the UI.
///
/// [`HamQthLookup`]: tempo_core::hamqth::HamQthLookup
impl From<tempo_core::hamqth::HamQthLookup> for QrzLookupDto {
    fn from(r: tempo_core::hamqth::HamQthLookup) -> Self {
        QrzLookupDto {
            call: r.call,
            name: r.name,
            nickname: None, // HamQTH has no nickname field
            qth: r.qth,
            grid: r.grid,
            state: r.state,
            country: r.country,
            dxcc: r.dxcc,
            cq_zone: r.cq_zone,
            itu_zone: r.itu_zone,
            image: r.image,
            lat: r.lat,
            lon: r.lon,
            county: r.county,
            iota: r.iota,
            email: r.email,
            web: r.web,
            qsl_via: r.qsl_via,
            lotw: r.lotw,
            eqsl: r.eqsl,
            paper_qsl: r.paper_qsl,
            utc_offset: r.utc_offset,
        }
    }
}

/// Result of a QRZ Logbook push (one-QSO INSERT). `result` is a camelCase tag the
/// UI switches on; a `duplicate` is the benign "already in your QRZ logbook".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrzPushResultDto {
    /// "ok" | "replace" | "duplicate" | "authFail" | "fail".
    pub result: String,
    pub logid: Option<String>,
    pub reason: Option<String>,
}

impl From<tempo_core::qrz::QrzPush> for QrzPushResultDto {
    fn from(p: tempo_core::qrz::QrzPush) -> Self {
        use tempo_core::qrz::QrzPushResult::*;
        let result = match p.result {
            Ok => "ok",
            Replace => "replace",
            Duplicate => "duplicate",
            AuthFail => "authFail",
            Fail => "fail",
        }
        .to_string();
        QrzPushResultDto {
            result,
            logid: p.logid,
            reason: p.reason,
        }
    }
}

/// What the operator is being asked to approve before ONE contact is corrected at QRZ.
///
/// `confirmation` is composed in Rust and shown verbatim: it names the callsign, the date and
/// every field that will change, and says that everything else goes back to QRZ exactly as QRZ
/// holds it. Building it here keeps the one place that knows what a correction actually does the
/// same place that says so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrzCorrectPreviewDto {
    pub call: String,
    pub date: String,
    pub confirmation: String,
}

/// What happened when a correction was sent.
///
/// ⚠️ `ok` is `true` **only** for QRZ's `RESULT=REPLACE`. A `RESULT=OK` means QRZ's matcher did
/// not recognise the record and inserted a SECOND copy — a failure, reported as one, with
/// `canRecover` saying whether Nexus can delete exactly the record QRZ just added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrzCorrectResultDto {
    pub ok: bool,
    pub message: String,
    pub can_recover: bool,
}

/// Result of a ClubLog realtime push (one-QSO upload). `result` is a camelCase
/// outcome tag the UI switches on; `duplicate` is the benign "already on ClubLog".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClubLogPushResultDto {
    /// "ok" | "modified" | "duplicate" | "rejected" | "authFail" | "serverError" | "unknown".
    pub result: String,
    pub message: Option<String>,
}

impl From<tempo_core::clublog::ClubLogPush> for ClubLogPushResultDto {
    fn from(p: tempo_core::clublog::ClubLogPush) -> Self {
        use tempo_core::clublog::ClubLogResult::*;
        let result = match p.result {
            Ok => "ok",
            Modified => "modified",
            Duplicate => "duplicate",
            Rejected => "rejected",
            AuthFail => "authFail",
            ServerError => "serverError",
            Unknown => "unknown",
        }
        .to_string();
        ClubLogPushResultDto {
            result,
            message: p.message,
        }
    }
}

/// Result of an HRDLog.net upload (one-QSO `NewEntry.aspx`). `result` is a
/// camelCase outcome tag the UI switches on; `duplicate` is the benign "already on
/// HRDLog". HRDLog.net is a live-logging/awards site — never DXCC/WAS credit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HrdLogPushResultDto {
    /// "ok" | "duplicate" | "authFail" | "rejected" | "unknown".
    pub result: String,
    pub message: Option<String>,
}

impl From<tempo_core::hrdlog::HrdLogPush> for HrdLogPushResultDto {
    fn from(p: tempo_core::hrdlog::HrdLogPush) -> Self {
        use tempo_core::hrdlog::HrdLogResult::*;
        let result = match p.result {
            Ok => "ok",
            Duplicate => "duplicate",
            AuthFail => "authFail",
            Rejected => "rejected",
            Unknown => "unknown",
        }
        .to_string();
        HrdLogPushResultDto {
            result,
            message: p.message,
        }
    }
}

/// One saved SSTV image in the operator-browsable local gallery. The session
/// list lives on the engine; the decode thread persists it as `gallery.json`
/// beside the images in the `sstv-gallery/` folder (atomic tmp+rename, the
/// `openings_log.json` pattern).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SstvGalleryEntry {
    /// Absolute path of the saved image file (24-bit BMP).
    pub path: String,
    /// Mode label, e.g. "Scottie 1".
    pub mode: String,
    /// ISO-8601 UTC completion time, e.g. "2026-07-17T15:30:00Z".
    pub finished_utc: String,
    /// The dial frequency (MHz) when the image finished.
    pub freq_mhz: f64,
    /// Decoded scan lines in the finished image (= image height).
    pub lines: u32,
    /// The FSK callsign ID trailing the image (slowrx `fsk.c`), if a plausible
    /// one was recovered — else `None`. Optional: pre-FSK `gallery.json` files
    /// load this as `None` via the struct-level `default`.
    #[serde(default)]
    pub fsk_id: Option<String>,
}

/// AI CW decoder state for the CW cockpit (beta side panel).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AiCwStatus {
    pub enabled: bool,
    /// "listening…" / "model not installed" / "" (decoding normally).
    pub status: String,
    /// The rolling stitched transcript (overlapping windows deduplicated by time).
    pub text: String,
}

/// One radio switch Nexus made BY ITSELF: the routing handed a band (and mode class) to another
/// radio (`Settings::route_radio`). The UI tells the operator, with Undo, when the station's
/// `radio_switch_policy` says to. `seq` grows by one per switch, so a screen tells a new switch
/// from one it has already shown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoRadioSwitch {
    pub seq: u64,
    /// The radio that was active before: what Undo selects again.
    pub from_id: u32,
    pub to_id: u32,
    /// The band that was asked for ("2m"); empty for a dial off the band plan.
    pub band: String,
    /// The mode class the routing decided on.
    pub mode: crate::settings::RouteMode,
    /// The routing chose `to_id`, but another Nexus window is running that radio, so the station
    /// stayed on `from_id` ([`crate::radio_claim`]). The screen says so instead of "switched".
    #[serde(default)]
    pub refused: bool,
}

/// What the JTDX-style FT8 decoder did about a full pass that took too long
/// ([`AppSnapshot::ft8_step_down`]). One longer than a reply can wait is only said; passes far
/// longer step the preset down one, until the chosen preset is tried again. A preset picked in
/// Settings starts over.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ft8StepDown {
    /// Bumped by each one, so the screen tells it once.
    pub seq: u64,
    /// The preset chosen in Settings.
    pub chosen: crate::settings::JtdxPreset,
    /// The preset that ran the late pass.
    pub from: crate::settings::JtdxPreset,
    /// The preset the decoder runs now; `None` when it stays on `from`: a late pass that steps
    /// nothing, as on Easy, the floor (the standard decoder is never chosen for the operator).
    pub to: Option<crate::settings::JtdxPreset>,
    /// How long the late pass took, and the most it may take, milliseconds.
    pub decode_ms: u32,
    pub budget_ms: u32,
}

/// How much room the typical full pass leaves against its budget ([`DecodeLoad::headroom`]): the
/// adaptive spec's zones, up to 45 % of the budget, up to 75 %, up to 100 %, past it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DecodeHeadroom {
    RoomToSpare,
    Comfortable,
    Tight,
    RunningLate,
}

/// What the current FT tier's full decode pass costs this computer
/// ([`AppSnapshot::decode_load`], [`crate::decode_load`]): measured and shown, never acted on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodeLoad {
    pub tier: Tier,
    /// The JTDX-style preset the last pass ran, `None` for the standard decoder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<crate::settings::JtdxPreset>,
    /// The decoder had stepped that preset down from the one chosen in Settings.
    #[serde(default)]
    pub stepped_down: bool,
    /// The decoder threads the last pass ran on, and the computer's logical cores.
    pub threads: u32,
    pub cores: u32,
    /// The typical pass (the median of the last few) and the last one, milliseconds.
    pub median_ms: u32,
    pub last_ms: u32,
    /// The budget, and the typical pass's headroom against it: FT8 only (FT4 and FT2 have no
    /// budget yet, and show the time alone).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_ms: Option<u32>,
    /// How many passes the median is of.
    pub passes: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headroom: Option<DecodeHeadroom>,
    /// Passes over budget, and periods dropped (the worker still busy at the boundary), since this
    /// mode began.
    pub late_count: u32,
    pub dropped_count: u32,
    /// A period was dropped in the last ten minutes.
    #[serde(default)]
    pub dropped_recently: bool,
    /// FT2 on Decode depth Deep keeps running past the end of its period on this computer
    /// ([`crate::decode_load`], "FT2 on Deep"): the note on the FT screen, while it does.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub deep_late: bool,
}

/// One "My station" profile as the top bar offers it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StationProfileChoice {
    pub id: String,
    /// The operator's name for it; blank for Home, which the screen names in its language.
    pub name: String,
    /// The call it transmits under.
    pub call: String,
}

/// The full application snapshot the UI renders from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub mycall: String,
    pub mygrid: String,
    pub mode: OpMode,
    pub radio: RadioStatus,
    /// Multi-radio switcher summaries (dual-radio). One per configured radio; empty or 1-element
    /// for a single-radio station (the UI then shows no switcher). `radio` above is the active one.
    #[serde(default)]
    pub radios: Vec<RadioSummary>,
    /// The id of the active radio (matches one of `radios`).
    #[serde(default)]
    pub active_radio_id: u32,
    /// Peg-lock state (band selection won't auto-switch when true).
    #[serde(default)]
    pub radio_pegged: bool,
    /// The "My station" profiles the top bar picks from, in their order; empty (and absent on the
    /// wire) for a station that has made none, which sees no picker.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub station_profiles: Vec<StationProfileChoice>,
    /// The id of the profile the station is on (one of `station_profiles`); empty with none.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub active_station_profile: String,
    /// The profile cannot change now: a run, a contact or an over is under way
    /// (`Engine::station_profile_switch_refusal`). The top bar's picker waits, saying why. Never
    /// set (and absent on the wire) for a station with no profiles.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub station_profile_locked: bool,
    /// The last time Nexus switched the active radio BY ITSELF, for the switch notice. Absent
    /// until a band or mode the routing hands to another radio has switched one this session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_radio_switch: Option<AutoRadioSwitch>,
    /// The JTDX-style FT8 decoder's last CPU-guard step this session, for its notice. Absent
    /// until one happens.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ft8_step_down: Option<Ft8StepDown>,
    /// What the current FT tier's full decode pass costs this computer, for the readout in
    /// Settings ▸ FT8 and FT4 ▸ Decoder. Absent until a pass of this mode has been measured.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decode_load: Option<DecodeLoad>,
    /// Mirror of `Settings::b4_match_mode` so display surfaces (the recall Dupe badge) apply
    /// the same B4/Dupe scope the engine's worked-band sets were built with — two readers of
    /// one setting must never disagree about what "worked before" means.
    #[serde(default)]
    pub b4_match_mode: bool,
    /// Where the B4 marks start counting, unix seconds ([`crate::engine::Engine::b4_since`]), for a
    /// view that asks the log its own worked-before question (the band map window). Absent while
    /// they count all time.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub b4_since: u64,
    /// Mirror of `Settings::new_mode_by_class`, so the callsign cards' "New mode-slot" counts a
    /// mode as the needs model does. Absent while each mode counts on its own, as it ships.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub new_mode_by_class: bool,
    /// AI CW decoder (beta): enabled flag, status line, recent window decodes.
    #[serde(default)]
    pub ai_cw: AiCwStatus,
    pub link: LinkState,
    /// Chat CQ run state: "off" | "calling" | "paused" (the Tempo keep-calling loop).
    #[serde(default)]
    pub chat_cq: String,
    /// Tempo still has something to send (`Engine::chat_busy`), its CQ run apart.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub chat_busy: bool,
    pub stations: Vec<Station>,
    pub conversations: Vec<Conversation>,
    pub active_peer: Option<String>,
    /// Present when `mode == Qso`.
    pub qso: Option<QsoStatus>,
    /// Present when `mode == FieldDay`.
    pub field_day: Option<FieldDayStatus>,
    /// ⭐ This laptop's club link ([`ClubLinkDto`]), whatever the Field Day mode switch says.
    /// Absent while club sync does not run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub club_link: Option<ClubLinkDto>,
    /// ⭐ Your contest exchange, for a screen whose text is typed (JS8, Tempo, SSTV) to put in it
    /// ([`crate::engine::Engine::contest_exchange_to_fill`]). Outside `field_day` because Tempo
    /// runs outside the contest. Absent with no contest on, and where there is none to fill in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contest_exchange: Option<String>,
    /// Signals decoded in the most recent RX slot (live decode feed).
    pub recent_decodes: Vec<DecodeRow>,
    /// What the earlier passes over the period of `recent_decodes` found, which its latest pass
    /// left out of that list because it was shown already: with `recent_decodes`, every station of
    /// the period, for the calls over the waterfall. Display only; nothing here is a new decode.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub earlier_decodes: Vec<DecodeRow>,
    /// The period a band or mode change caught while it was being decoded, which WSJT-X shows
    /// and so does this: display only, under the band, dial and mode it was heard on. Absent
    /// unless there is one, until the next period of the new band or mode decodes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub late_decodes: Option<LateDecodes>,
    /// UDP callsign highlights (call → CSS colors) for the
    /// decode panes. Empty unless a cooperating app sent HighlightCallsign.
    #[serde(default)]
    pub highlights: Vec<HighlightEntry>,
    /// Bumped each time a spot is worked (work_spot) — the UI navigates to
    /// `work_view`'s cockpit on change, so a click in a pop-out window still
    /// lands the MAIN window in the right section (clearTick pattern).
    #[serde(default)]
    pub work_tick: u64,
    /// The last worked spot's mode: "digital" | "phone" | "cw".
    #[serde(default)]
    pub work_view: Option<String>,
    /// The last worked spot's callsign — a pop-out window's click prefills the MAIN
    /// window's log Call from this (cleared on a call-less work).
    #[serde(default)]
    pub work_call: Option<String>,
    /// The park or summit the last worked spot is activating, when a Needed row named one — the
    /// MAIN window's log line fills it with `work_call`, so a pop-out board's click needs no hunt.
    /// Cleared on every work; absent from the wire when there is none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_park: Option<WorkPark>,
    /// The last worked spot's Work came from afar (a computer driving this station, or Remote's own
    /// Work) and entered its section without arming Enable TX. A window following the hint opens the
    /// cockpit without re-asserting the section, which from the station's own screen would arm the
    /// latch that Work withheld. Absent from the wire for a Work made at the station.
    #[serde(default, skip_serializing_if = "is_false")]
    pub work_afar: bool,
    /// Moves on with every change to the cluster and RBN spots, so a window asks for them
    /// (`get_all_spots`, `get_need_alerts`) when they changed and not on a timer alone. 0, and
    /// absent from the wire, until the first spot and from an older station.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub spots_rev: u64,
    /// Bumped by an inbound UDP Clear of Band Activity — the UI erases that pane on change.
    #[serde(default)]
    pub clear_tick: u32,
    /// The last FreeText a logger sent (JTAlert, GridTracker), as Tx 5 took it. Absent until one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub udp_free_text: Option<UdpFreeText>,
    /// Bumped by an inbound UDP Clear of Rx Frequency — the UI erases that pane on change.
    #[serde(default)]
    pub rx_freq_clear_tick: u32,
    /// Bumped every time a QSO is logged, by ANY path — the UI fires the
    /// "clear DX call after logging" wipe on change, so a backend auto-log
    /// clears the cockpit's DX fields just like a manual log does.
    #[serde(default)]
    pub logged_tick: u32,
    /// Bumped when Auto-log writes a completed contact with no confirm popup to show it; a
    /// contact the operator logs, or one held for the popup, leaves it alone. The UI plays the
    /// log prompt's sound on change (Settings `soundLogPrompt`).
    #[serde(default)]
    pub auto_logged_tick: u32,
    /// The last contact logged with a park or summit its live spot named, for the UI to say so
    /// once (its `tick` moves with each). Absent until there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spotted_park_logged: Option<SpottedParkLogged>,
    /// Bumped on every band change, by any route — the cockpits clear their call boxes on
    /// change (the FT DX call, the JS8 To box, the JTTY Call box, the log strip's call).
    #[serde(default)]
    pub band_change_tick: u32,
    /// Pending one-click POTA/SOTA hunt (the next QSO with this call auto-tags
    /// the park). None = not hunting.
    #[serde(default)]
    pub hunt: Option<HuntDto>,
    /// The activation running now (the activator's strip and the log form's POTA dupe badge).
    /// None = not activating.
    #[serde(default)]
    pub activation: Option<ActivationDto>,
    /// Coordinated-QSY status — present only while the (opt-in) feature is enabled.
    #[serde(default)]
    pub qsy: Option<QsyStatus>,
    /// Session count of IR-HARQ rescues (decodes recovered by combining
    /// retransmissions, rv > 0). For the HARQ stats readout.
    #[serde(default)]
    pub harq_rescues: u32,
    /// A completed QSO awaiting the operator's confirm-before-log (WSJT-X "Prompt
    /// me to log QSO"). Present only when `prompt_to_log` is on and a QSO just
    /// finished; the UI shows a confirm popup, then calls `confirm_pending_log` /
    /// `discard_pending_log`. It is the FRONT of the hold queue — see
    /// `pending_logs_waiting`.
    #[serde(default)]
    pub pending_log: Option<LoggedQso>,
    /// The identity of the contact in `pending_log`, which changes whenever that contact does.
    /// The popup sends it back with the confirm or the discard, and a key for a hold that has
    /// moved on is refused — so one station's edits can never be logged onto another's contact.
    #[serde(default)]
    pub pending_qso_log_key: Option<String>,
    /// How many MORE completed contacts are queued behind `pending_log`, each waiting for its
    /// own turn in the popup. `0` when the one shown is the only one.
    #[serde(default)]
    pub pending_logs_waiting: u32,
    /// How many finished contacts wait for Log QSO with Auto-log and the popup both off: ones a
    /// click on another station, Call CQ or a mode change replaced before they were logged. Each
    /// press logs one, oldest first; the cockpit shows the count beside Log. The contact on screen
    /// is not counted.
    #[serde(default)]
    pub log_qso_waiting: u32,
    /// ⭐ R3 — how many contacts have been logged WITHOUT the operator's confirmation since
    /// they last answered the popup, because the confirm-before-log queue was full. The popup
    /// shows it; the Connections log carries the same event with the call, band, mode and time.
    ///
    /// Answering the popup — confirm OR discard — resets it to 0. It is NOT a session total:
    /// a number that never cleared would leave a warning on screen forever after one cap
    /// event, which is how an operator learns to read past it. Session-scoped, so a relaunch
    /// shows 0 even when the journal brings the queue back.
    #[serde(default)]
    pub pending_logs_auto_logged: u32,
    /// Last connector auto-upload outcome (QRZ/ClubLog/eQSL) — operator-facing
    /// toast text; `upload_tick` bumps on each new outcome so the UI toasts it.
    #[serde(default)]
    pub upload_note: Option<String>,
    #[serde(default)]
    pub upload_ok: bool,
    #[serde(default)]
    pub upload_tick: u32,
    /// Bumped on every change to the log by ANY writer — the shack, a Remote browser, another
    /// instance sharing the file, a connector stamp. The log view reloads on change, so a
    /// browser's delete cannot leave the shack's list pointing at rows that have moved.
    #[serde(default)]
    pub log_tick: u32,
    /// Why the logbook database is not in use this session: set at launch when it could not be
    /// opened, and the session then keeps the log in `log.adi`, as 1.13 did. `None` while the
    /// database owns the log. The screen says so once per session.
    #[serde(default)]
    pub log_store_problem: Option<LogStoreProblem>,
    /// Changes to the logbook the database has not taken: refused by it, and kept in memory —
    /// sent again when the refusal can pass, held for the quit when it cannot. `None` while
    /// every change is in the database or on its way there. The screen says so while it lasts.
    #[serde(default)]
    pub log_save_trouble: Option<LogSaveTrouble>,
    /// Contacts kept on this computer for a log that is not the one open: they go into that log
    /// once it is, and into no other. Empty when there are none, and then not sent at all. The
    /// screen says so for as long as they wait. Folders on this computer: the Remote never
    /// receives this field.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub log_waits: Vec<LogWaits>,
    /// Files this run could not read and KEPT rather than save over — see
    /// [`tempo_core::keep_aside`]. Empty on a healthy launch, and then not sent at all, so a
    /// healthy snapshot is the one it always was. The screen says each one once. Paths on this
    /// computer: the Remote never receives this field.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kept_files: Vec<KeptFile>,
    /// Parsec presence mode, for its Settings readout and the status lane. `None` while the mode
    /// is switched off, which is the default.
    #[serde(default)]
    pub parsec_presence: Option<ParsecPresenceDto>,
    /// The transmitter alarms the operator has not dismissed, oldest first (`engine/tx_alarms.rs`).
    /// Empty while there are none, and then not sent at all, so every other snapshot is the one it
    /// always was.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tx_alarms: Vec<TxAlarm>,
    /// The contest strip's contact in progress, the same in the main window and the contest
    /// logger window while that window is open ([`crate::engine::contest_entry`]). `None`, and
    /// then not sent at all, while it is closed, so every other snapshot is the one it always
    /// was. For the screens on this computer: the Remote never receives this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contest_entry: Option<crate::engine::contest_entry::ContestEntryDto>,
    /// The CQ the contest's Running calls, as it goes on the air, while a contest runs whose own
    /// FT8/FT4 messages apply and that WSJT-X has an activity for, for a standard call
    /// ([`crate::engine::Engine::contest_running_cq`]): what the Operate cockpit's Tx6 row shows
    /// then. `None`, and then not sent at all, everywhere else, so every other snapshot is the
    /// one it always was. For the screens on this computer: the Remote never receives this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contest_cq: Option<String>,
    /// A contest runs whose Running calls the CQ typed in the Tx6 row, where WSJT-X has no
    /// activity for it ([`crate::engine::Engine::contest_cq_typed`]): the row stays the
    /// operator's, and Tx 6 and Call CQ hand its direction to that Running. `false`, and then
    /// not sent at all, everywhere else. For the screens on this computer: the Remote never
    /// receives this field.
    #[serde(default, skip_serializing_if = "is_false")]
    pub contest_cq_typed: bool,
    /// The CQ word Tx6 carries (`CQ DX`, `CQ POTA` …), WSJT-X's `m_CQtype`: the engine's, so the
    /// dock's CQ chip, a second window and a computer driving the station read one word, an
    /// activation's included ([`crate::engine::Engine::set_cq_type`]). `None`, and then not sent
    /// at all, for a plain CQ.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cq_type: Option<String>,
    /// The over the contest's sequencer sends next, as `plan_tx` keys it, while a contest runs
    /// ([`crate::engine::Engine::contest_tx_now`]): what the Operate strip's TX line shows there,
    /// as `qso.tx_now` is outside one. A logger's Reply to a CQ hands the station to the contest's
    /// S&P, which keys its answer every period; without this the strip read "listening" while it
    /// did. `None`, and then not sent at all, everywhere else. For the screens on this computer:
    /// the Remote never receives this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contest_tx_now: Option<String>,
    /// The text of the slot over on the air ([`crate::engine::Engine::tx_on_air`]), while it is:
    /// what the Operate strip's TX line shows until the over ends, ahead of the over queued next.
    /// `None`, and then not sent at all, everywhere else.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_on_air: Option<String>,
    /// FreeDV's own app beside Nexus ([`crate::freedv`]): its two listeners, the last contact it
    /// logged and the calls it heard. `None`, and then not sent at all, while neither listener is
    /// wanted, so every other snapshot is the one it always was. For the screens on this
    /// computer: the Remote never receives this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freedv: Option<crate::freedv::FreedvDto>,
    /// FreeDV inside Nexus ([`crate::freedv_native`]), also while another mode is in use: Phone has a
    /// button for it. `None`, and then not sent at all, where no station runs its receiver.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freedv_native: Option<crate::freedv_native::FreedvNativeDto>,
}

/// A transmitter alarm, on screen until the operator dismisses it — see
/// [`AppSnapshot::tx_alarms`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxAlarm {
    /// What a dismissal names: it clears this alarm, never one raised since.
    pub id: u64,
    /// The radio loop's own words, as the CAT status said them.
    pub text: String,
    /// The radio it is about.
    pub radio_id: u32,
    /// That radio's name when the alarm was raised; empty when the station names none.
    pub radio_name: String,
    /// When it was raised (unix ms).
    pub at_ms: u64,
    /// Words the screen has in every language for this alarm, in place of `text`; absent for an
    /// alarm in the radio loop's own words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<TxAlarmWords>,
}

/// An alarm the screen words itself ([`TxAlarm::words`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TxAlarmWords {
    /// Nexus let go of the line that keyed this radio (another radio, or another PTT method or
    /// port) while it had not confirmed its unkey: it may still be on the air, and Nexus can no
    /// longer send it the unkey that way.
    UnkeyLeftUnconfirmed,
}

/// What Parsec presence mode knows — see [`AppSnapshot::parsec_presence`] and
/// `engine/parsec_presence.rs`. Tokens only: the UI owns every word.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsecPresenceDto {
    /// `"starting"` (no read of Parsec's log yet) | `"connected"` | `"notConnected"` |
    /// `"unreadable"` — the last thing the watcher found.
    pub status: String,
    /// When presence mode last stopped a transmission (unix seconds). Kept until the operator
    /// transmits again, so the reason is still on screen when they reconnect.
    pub stopped_at: Option<u64>,
    /// What that stop ended: `"tune"` | `"ptt"` | `"rtty"` | `"psk"`.
    pub stopped: Vec<String>,
}

/// Why the logbook database could not be opened at launch — see
/// [`AppSnapshot::log_store_problem`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogStoreProblem {
    /// The data folder is on network storage, where the database is never opened. The one cause
    /// the operator fixes in Settings: a data folder on a drive inside the computer.
    pub network_folder: bool,
    /// Why, as the diagnostic log records it.
    pub reason: String,
    /// `log.adi` cannot be kept in its place either (no folder, no right to write): what is
    /// logged this session is in memory only.
    #[serde(default)]
    pub not_kept: bool,
}

/// A file Nexus could not read, and kept — see [`AppSnapshot::kept_files`]. Tokens and a path
/// only: the UI owns every word.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptFile {
    /// Which store it is: `"pendingQso"`, … (the stores [`tempo_core::keep_aside`] serves).
    pub store: String,
    /// Where the file is now: the name it was moved aside to, or its own path when it could not
    /// be moved.
    pub path: String,
    /// It could not be moved, so it is where it was and nothing writes over it this run.
    pub kept_in_place: bool,
}

impl From<tempo_core::keep_aside::Kept> for KeptFile {
    fn from(k: tempo_core::keep_aside::Kept) -> Self {
        KeptFile {
            store: k.store.to_string(),
            path: k.path.to_string_lossy().into_owned(),
            kept_in_place: k.kept_in_place,
        }
    }
}

/// Changes the logbook database refused, which Nexus is holding in memory — see
/// [`AppSnapshot::log_save_trouble`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSaveTrouble {
    /// Changes being sent again: refused for a reason that can pass — another program holding
    /// the database, a full or failing disk — and sent again from memory until they land.
    pub retrying: u32,
    /// Changes refused for what they are, which sending again cannot fix. Kept in memory for
    /// the session, and asked about when Nexus quits.
    pub held: u32,
    /// The latest refusal, as the diagnostic log records it.
    pub reason: String,
    /// Set while the log is kept in `log.adi` alone and its folder cannot be reached or has another
    /// log in it: what was logged since is on this computer's disk.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub away: Option<LogWaits>,
}

/// Contacts kept on this computer until the log they are for can take them.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogWaits {
    /// The log's folder.
    pub folder: String,
    pub contacts: u32,
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Winlink — the mailbox, as the pane reads it.
//
// Every mailbox field is `Vec<u8>` in whatever encoding the sender used, and these DTOs are
// JSON, so the boundary is where bytes become `String`. That conversion is LOSSY and deliberately
// so: this is the display side, nothing here is written back toward the wire, and a replacement
// character in a subject is strictly better than refusing to list a message that is sitting on
// disk. ⚠️ Nothing lossy may go the other way — a MID travelling from the front end back toward
// the store is matched against the filename alphabet the mailbox enforces, so the round trip is
// exact by construction.
// ─────────────────────────────────────────────────────────────────────────────────────────────

/// One row of the Winlink mailbox list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinlinkRow {
    /// The message identifier, and the key every other Winlink command takes.
    pub mid: String,
    /// The `From:` header, or empty.
    pub from: String,
    /// Every `To:` header, in wire order. Winlink messages routinely carry several.
    pub to: Vec<String>,
    /// The `Subject:` header, or empty.
    pub subject: String,
    /// The `Date:` header verbatim — the SENDER's clock, not ours. See `arrived_unix`.
    pub date: String,
    /// The body's length in bytes.
    pub body_len: usize,
    /// Attachment filenames in `File:` order, so a row can show a paperclip without reading
    /// the payloads.
    pub attachments: Vec<String>,
    /// The blob's size on disk, bytes.
    pub blob_len: usize,
    /// False when the blob on disk is not a readable B2 message. Such a row is still listed —
    /// telling the operator the mailbox is empty when it is not is the failure the mailbox's
    /// whole design avoids.
    pub parsed: bool,
    /// Unix seconds THIS station received it. `None` means the arrival is not accountable (no
    /// journal row), which the UI renders as unknown. **It is never a fabricated value**: see
    /// `tempo_core::winlink::restore`.
    pub arrived_unix: Option<i64>,
    /// Whether the message is unread: the operator's last mark, or with none, an accountable
    /// arrival never opened. Never true in the four outbound folders.
    pub unread: bool,
    /// The folder's key, on a search hit across every folder; absent on a folder's own list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

/// One folder in the Mail screen's folder list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinlinkFolder {
    /// The key every folder command takes: a built-in folder's name, or `u-` and an id.
    pub key: String,
    /// The operator's name for one of their own folders; empty for a built-in one, which the
    /// screen names in the operator's language.
    pub name: String,
    /// Messages in it.
    pub total: usize,
    /// Unread messages in it.
    pub unread: usize,
}

/// One attachment, as the reader pane shows it. The payload is NOT carried — a Winlink message's
/// attachments are its large part, and a list of names is what a pane needs to draw.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinlinkAttachment {
    /// The name a save writes it under (`tempo_core::winlink::attachments::save_names`), not the one
    /// in the `File:` header: what the operator reads is what they get.
    pub name: String,
    /// The payload's length in bytes.
    pub len: usize,
    /// Its type can run a program when opened, judged where the name is decided.
    pub program: bool,
}

/// One message, parsed for display.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinlinkMessage {
    /// The message identifier.
    pub mid: String,
    /// Every non-structural header, `(name, value)`, in wire order.
    pub headers: Vec<(String, String)>,
    /// The readable body. Always plain text on the wire; lossily decoded for display.
    pub body: String,
    /// The attachments, names and sizes only: the ones a save would write, so at most
    /// `tempo_core::winlink::attachments::MAX_ATTACHMENTS`.
    pub attachments: Vec<WinlinkAttachment>,
    /// How many the message holds, which is more than are listed when it is past that limit.
    pub attachments_total: usize,
}

/// A message's attachments as the reader lists them: each one's name is the one a save uses.
pub fn winlink_attachment_list(
    msg: &tempo_core::winlink::message::Message,
) -> Vec<WinlinkAttachment> {
    let raw: Vec<&[u8]> = msg.attachments.iter().map(|a| &a.name[..]).collect();
    tempo_core::winlink::attachments::save_names(&raw)
        .into_iter()
        .zip(&msg.attachments)
        .map(|(n, a)| WinlinkAttachment {
            name: n.name,
            len: a.data.len(),
            program: n.program,
        })
        .collect()
}

/// Live state of the Winlink session, for the status chip.
///
/// ⚠️ **There is no password field here and there must never be one.** Pinned by
/// `the_session_dto_cannot_carry_a_password` below, so a field added later fails a test rather
/// than shipping the operator's account secret into every status poll.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WinlinkSession {
    /// A session has been started and has not ended, which is true from before the TCP connection
    /// is up. `outcome` says how the last one ended once this is false.
    pub running: bool,
    /// The TCP connection to the CMS is up.
    pub connected: bool,
    /// The telnet pre-login finished — the B2F session has begun.
    pub logged_in: bool,
    /// Bytes received this session.
    pub bytes_in: u64,
    /// Bytes written this session.
    pub bytes_out: u64,
    /// Unix seconds of the most recent byte in either direction, or 0.
    pub last_byte_unix: i64,
    /// MIDs stored this session, in arrival order.
    pub received: Vec<String>,
    /// Outbound messages the server took this session.
    pub sent: usize,
    /// Outbound messages the server would not take this session.
    pub declined: usize,
    /// Outbound messages that started crossing this session and that nothing has confirmed.
    pub unconfirmed: usize,
    /// Protocol traces, display only.
    pub traces: Vec<String>,
    /// How the last session ended, once it has: "complete" | "stopped" | "peerClosed" | "io".
    pub outcome: Option<String>,
    /// The first thing that went irrecoverably wrong, rendered.
    pub failed: Option<String>,
}

/// The `outcome` vocabulary — a TOKEN the UI switches on, never prose to render.
///
/// Named here for the same reason `AMP_REASONS` is: a UI switch can be exhaustive, and a
/// Rust-authored English sentence can never reach the screen untranslated.
pub const WINLINK_OUTCOMES: [&str; 4] = ["complete", "stopped", "peerClosed", "io"];

/// For `skip_serializing_if`: a count of nothing is left out.
fn is_zero_u32(n: &u32) -> bool {
    *n == 0
}

fn is_zero_u64(n: &u64) -> bool {
    *n == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The roster's `lastKind` goes to the UI as one of six lowercase words, or null.
    #[test]
    fn station_last_kind_serialises_as_lowercase_words_or_null() {
        use tempo_core::roster::MsgKind;
        let st = |k: Option<MsgKind>| Station {
            call: "K2DEF".into(),
            grid: None,
            snr: -10,
            last_heard_slot: 1,
            heard_count: 1,
            presence: Presence::Active,
            worked: false,
            worked_band: false,
            worked_last: None,
            worked_band_earlier: false,
            worked_ago_secs: None,
            worked_today_utc: false,
            country: None,
            tier: None,
            grid_rarity: None,
            lotw_user: false,
            freq_hz: None,
            calling: None,
            cq_dir: None,
            last_kind: k,
            state: None,
        };
        let json = |k| serde_json::to_value(st(k)).unwrap()["lastKind"].clone();
        for (k, word) in [
            (MsgKind::Cq, "cq"),
            (MsgKind::Call, "call"),
            (MsgKind::Report, "report"),
            (MsgKind::Roger, "roger"),
            (MsgKind::Signoff, "signoff"),
            (MsgKind::Other, "other"),
        ] {
            assert_eq!(json(Some(k)), serde_json::json!(word));
        }
        assert_eq!(json(None), serde_json::Value::Null);
        assert!(
            serde_json::to_value(st(None))
                .unwrap()
                .as_object()
                .unwrap()
                .contains_key("lastKind"),
            "null, not absent"
        );
    }

    /// The live meter readout's transmit meters on the wire, in the names the UI reads
    /// (`ui/src/types.ts` `TxMeterReadout`): a rename on either side would leave every keyed
    /// needle silently on the snapshot.
    #[test]
    fn the_meter_readout_carries_the_transmit_meters_in_the_names_the_ui_reads() {
        let r = MeterReadout {
            rx_level: 0.0,
            smeter_db: None,
            cw_tone_hz: None,
            tx: TxMeterReadout {
                swr: Some(1.5),
                alc: Some(0.25),
                alc_zone: Some(0.5),
                po_w: Some(50.0),
                po_derived: true,
                comp_db: None,
            },
            stats: None,
        };
        let v = serde_json::to_value(r).unwrap();
        assert_eq!(
            v["tx"],
            serde_json::json!({
                "swr": 1.5, "alc": 0.25, "alcZone": 0.5, "poW": 50.0, "poDerived": true, "compDb": null
            })
        );
    }

    /// ⭐ **A received slot tells the strip its bounds and what it MEANS.** A CQ zone box
    /// had no way to refuse 41, and the country file's zone hint had no way to find the
    /// zone box except by guessing from a slot id. The bounds come off the slot's
    /// `Number` kind and the meaning off its received ADIF tag (`CQZ`, the ADIF field for
    /// the contacted station's CQ zone), both already declared by the rules file.
    #[test]
    fn a_received_slot_carries_its_bounds_and_its_adif_meaning() {
        use tempo_core::contest::{AdifTags, FieldKind, FieldSpec};
        static ZN: FieldSpec = FieldSpec {
            key: "ZN",
            adif: AdifTags {
                rcvd: Some("CQZ"),
                sent: Some("MY_CQ_ZONE"),
            },
            label: None,
            required: true,
            source: "setting:contest_cq_zone",
            kind: FieldKind::Number { min: 1, max: 40 },
        };
        let d = FdFieldDto::from_spec(&ZN);
        assert_eq!(
            (d.key.as_str(), d.kind.as_str(), d.required),
            ("ZN", "number", true)
        );
        assert_eq!((d.min, d.max), (Some(1), Some(40)));
        assert_eq!(d.adif.as_deref(), Some("CQZ"));
        assert_eq!(d.domain, None);
        let wire = serde_json::to_value(&d).unwrap();
        assert_eq!(wire["min"], 1);
        assert_eq!(wire["max"], 40);
        assert_eq!(wire["adif"], "CQZ");
        // CONTROL: a slot with no bounds and no received tag says neither — no `min`/`max`
        // keys at all, rather than a 0 a strip would read as a real bound.
        static NR: FieldSpec = FieldSpec {
            key: "QTH",
            adif: AdifTags {
                rcvd: None,
                sent: None,
            },
            label: None,
            required: false,
            source: "",
            kind: FieldKind::Text { max_len: 8 },
        };
        let wire = serde_json::to_value(FdFieldDto::from_spec(&NR)).unwrap();
        assert!(wire.get("min").is_none() && wire.get("max").is_none());
        assert!(wire.get("adif").is_none());
        assert_eq!(wire["required"], false);
    }

    /// ⭐ **A slot the rules file labels keeps its label on the strip.** The label is the
    /// on-air word that introduces the field (`NAME` in "NAME ALEX"), and the strip shows it
    /// in place of the caption it derives. Every seeded slot is positional, so no seeded
    /// contest's wire gains a key: the snapshot the strip reads is the bytes it was.
    #[test]
    fn a_received_slot_carries_the_rules_files_own_label_and_only_that() {
        use tempo_core::contest::{AdifTags, FieldKind, FieldSpec};
        use tempo_core::fd_rules::{ruleset_by_id, CURRENT_RULES_YEAR};
        static NAME: FieldSpec = FieldSpec {
            key: "NAME",
            adif: AdifTags {
                rcvd: Some("NAME"),
                sent: Some("MY_NAME"),
            },
            label: Some("NAME"),
            required: false,
            source: "",
            kind: FieldKind::Text { max_len: 16 },
        };
        let d = FdFieldDto::from_spec(&NAME);
        assert_eq!(d.label.as_deref(), Some("NAME"));
        assert_eq!(serde_json::to_value(&d).unwrap()["label"], "NAME");
        // CONTROL: every slot of every seeded contest, none of which declares a label, sends
        // no `label` key at all — rather than an empty one a strip would show as a caption.
        let seed: serde_json::Value =
            serde_json::from_str(include_str!("../../tempo-core/src/fd_rules.seed.json")).unwrap();
        let events: Vec<&str> = seed["rulesets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["event"].as_str().unwrap())
            .collect();
        assert!(
            events.len() >= 18,
            "read only {} seeded contests",
            events.len()
        );
        let mut slots = 0;
        for event in events {
            let rs = ruleset_by_id(event, CURRENT_RULES_YEAR).unwrap();
            for f in rs.exchange.fields {
                let wire = serde_json::to_value(FdFieldDto::from_spec(f)).unwrap();
                assert!(wire.get("label").is_none(), "{event} {}: {wire}", f.key);
                slots += 1;
            }
        }
        assert!(slots >= 30, "checked only {slots} slots");
    }

    /// ⭐ **The screen's tests read the station's own exchange boxes.**
    /// `contest-exchange-slots.json` is every seeded contest's exchange slots as this DTO sends
    /// them, keyed by rules-file id and slot key, written by this test. A UI test of a box's
    /// verdict reads its contest's real slot from it rather than a hand-typed spec, so a slot
    /// the station describes differently fails here until the file is written again
    /// (`NEXUS_BLESS_CONTEST_TABLE=1`), and the diff is the review.
    #[test]
    fn the_ui_exchange_slot_fixture_is_the_stations_answer() {
        use tempo_core::fd_rules::{ruleset_by_id, rulesets, CURRENT_RULES_YEAR};
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../ui/src/features/__fixtures__/contest-exchange-slots.json");
        let mut all = serde_json::Map::new();
        for rs in rulesets() {
            // The id as the screen holds it, with the slots of the ruleset it resolves to.
            let rs = ruleset_by_id(rs.event, CURRENT_RULES_YEAR).unwrap();
            let slots: serde_json::Map<String, serde_json::Value> = rs
                .exchange
                .fields
                .iter()
                .map(|f| {
                    let wire = serde_json::to_value(FdFieldDto::from_spec(f)).unwrap();
                    (f.key.to_string(), wire)
                })
                .collect();
            all.insert(rs.event.to_string(), slots.into());
        }
        let want = serde_json::to_string_pretty(&all).unwrap() + "\n";
        if std::env::var_os("NEXUS_BLESS_CONTEST_TABLE").is_some() {
            std::fs::write(&path, &want).expect("write the fixture");
        }
        let have = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(
            have == want,
            "{} is not the station's answer for the bundled seed: run this test with \
             NEXUS_BLESS_CONTEST_TABLE=1 and review the diff",
            path.display()
        );
    }

    /// ⭐ THE WIRE KEYS THE PANE READS, spelled out one at a time.
    ///
    /// `rename_all = "camelCase"` is the only thing turning `swr_atu` into `swrAtu`, and
    /// `ui/src/types.ts` is hand-written — nothing else compares the two sides. A TS author
    /// writing `swrATU` (the natural English spelling of an acronym) compiles clean on both
    /// sides and renders "—" forever, which is the same shape as the shipped `decodeFLowHz`
    /// rename. Each of these is a key whose camelCasing is not obvious from its Rust name.
    #[test]
    fn the_amp_status_wire_keys_are_the_exact_ones_the_ui_reads() {
        let filled = AmpStatusDto {
            family: "spe".into(),
            model: "20K".into(),
            linked: true,
            reason: String::new(),
            operate: Some(true),
            transmitting: Some(false),
            output_watts: Some(250),
            band_label: Some("80m".into()),
            swr: Some(1.5),
            swr_atu: Some(1.2),
            volts: Some(48.0),
            amps: Some(32.5),
            temp: Some(33),
            temp_celsius: false,
            alarm: "none".into(),
            alarm_raised: false,
            warning: "none".into(),
            warning_raised: false,
            kpa_fault: None,
        };
        let json = serde_json::to_string(&filled).unwrap();
        for key in [
            "\"swrAtu\"",
            "\"bandLabel\"",
            "\"outputWatts\"",
            "\"tempCelsius\"",
            "\"alarmRaised\"",
            "\"warningRaised\"",
            "\"kpaFault\"",
        ] {
            assert!(
                json.contains(key),
                "ui/src/types.ts reads {key}; if this key ever disagrees the reading renders \
                 '—' forever and looks exactly like a dead amplifier. json = {json}"
            );
        }
        // The snake_case spellings must be ABSENT — a `contains` on the camelCase key alone
        // would pass just as happily if serde emitted both.
        for wrong in [
            "swr_atu",
            "band_label",
            "output_watts",
            "temp_celsius",
            "kpa_fault",
        ] {
            assert!(
                !json.contains(wrong),
                "snake_case {wrong} reached the wire — the container rename_all was lost"
            );
        }
        // CONTROL: this is a real serialisation, not an empty haystack that would make every
        // `contains` above vacuously true and every `!contains` vacuously true as well.
        assert!(
            json.contains("\"family\":\"spe\"") && json.contains("\"linked\":true"),
            "control: the plain keys serialise too. json = {json}"
        );
    }

    /// The three states the amplifier setting's own doc commits to (`settings.rs` `amp_port`:
    /// "unconfigured shows nothing, configured-and-silent shows '—'"), pinned on the wire.
    #[test]
    fn the_three_amp_states_are_distinguishable_on_the_wire() {
        // 1. No amplifier configured — the field is absent from the snapshot entirely.
        let none: Option<AmpStatusDto> = None;
        assert_eq!(serde_json::to_string(&none).unwrap(), "null");

        // 2. Configured and not answering: present, linked false, every reading absent. A
        // zeroed reading here would be a fabricated one — `amplifier.rs` forbids it in terms.
        let silent = AmpStatusDto {
            family: "kpa".into(),
            linked: false,
            reason: "noAnswer".into(),
            ..AmpStatusDto::default()
        };
        let json = serde_json::to_string(&silent).unwrap();
        assert!(json.contains("\"linked\":false"));
        assert!(json.contains("\"reason\":\"noAnswer\""));
        assert!(
            json.contains("\"outputWatts\":null") && json.contains("\"swr\":null"),
            "a failed poll clears every reading; it never writes a zero. json = {json}"
        );

        // 3. Live: linked, with readings.
        let live = AmpStatusDto {
            family: "kpa".into(),
            linked: true,
            output_watts: Some(500),
            ..AmpStatusDto::default()
        };
        let json = serde_json::to_string(&live).unwrap();
        assert!(json.contains("\"linked\":true") && json.contains("\"outputWatts\":500"));
        assert!(
            json.contains("\"reason\":\"\""),
            "reason is empty while linked. json = {json}"
        );
    }

    /// `reason` is a TOKEN, not prose. The whole vocabulary, so a UI switch can be exhaustive
    /// and a Rust-authored English sentence can never reach the screen untranslated.
    #[test]
    fn the_reason_vocabulary_is_four_camel_case_tokens() {
        for token in AMP_REASONS {
            assert!(
                !token.contains(' ') && token.is_ascii(),
                "{token} looks like prose; `reason` is switched on by the UI, not rendered"
            );
        }
        assert_eq!(
            AMP_REASONS,
            ["portBusy", "noAnswer", "wrongModel", "malformed"]
        );
    }

    /// The audio-error kinds by the wire names the status lane's table is keyed on
    /// (`ui/src/features/audioError.ts`): a renamed kind would reach the screen as one the UI does
    /// not know, headed with the plain words. And a healthy line sends no kind at all.
    #[test]
    fn the_audio_error_kinds_go_out_under_the_names_the_ui_reads() {
        use AudioErrorKind::*;
        let names: Vec<String> = [
            EngineStopped,
            SoundCard,
            NoReceiveAudio,
            Ptt,
            PttUnconfirmed,
            UnkeyUnconfirmed,
            FlexAudio,
            FlexAddress,
            Monitor,
            VoiceMic,
            Recording,
            DecodeCrash,
        ]
        .iter()
        .map(|kind| {
            serde_json::to_value(kind)
                .unwrap()
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
        assert_eq!(
            names,
            [
                "engineStopped",
                "soundCard",
                "noReceiveAudio",
                "ptt",
                "pttUnconfirmed",
                "unkeyUnconfirmed",
                "flexAudio",
                "flexAddress",
                "monitor",
                "voiceMic",
                "recording",
                "decodeCrash",
            ]
        );
        let healthy =
            serde_json::to_value(crate::AppState::new("W9XYZ", "EN37").snapshot()).unwrap();
        assert!(
            healthy["radio"].get("audioError").is_some(),
            "premise: the radio status"
        );
        assert!(healthy["radio"].get("audioErrorKind").is_none());
    }

    /// `Tier::Js8`: the wire name the UI switches on, the label, the degrade-don't-refuse
    /// speed helper, and the mode-kind round trip for every speed.
    #[test]
    fn js8_tier_registers_with_the_js8call_speed_table() {
        use modes::Js8Speed;
        assert_eq!(serde_json::to_string(&Tier::Js8).unwrap(), "\"JS8\"");
        assert_eq!(serde_json::from_str::<Tier>("\"JS8\"").unwrap(), Tier::Js8);
        assert_eq!(Tier::Js8.label(), "JS8");
        assert!(
            !Tier::Js8.is_chat(),
            "the Tempo chat cadence is on-air incompatible with JS8Call"
        );
        assert_eq!(Tier::ALL.len(), 12);
        assert!(Tier::ALL.contains(&Tier::Js8));
        for (i, speed) in Js8Speed::ALL.into_iter().enumerate() {
            let kind = Tier::js8_kind(i as u8);
            assert_eq!(kind, ModeKind::Js8 { speed });
            assert_eq!(Tier::from_mode_kind(kind), Tier::Js8);
            assert_eq!(Tier::Js8.mode_kind(60, 0, 120, 15, 0, i as u8), Some(kind));
        }
        assert_eq!(
            Tier::js8_kind(4),
            ModeKind::Js8 {
                speed: Js8Speed::Ultra
            },
            "index 4 is JS8 60"
        );
        // A stale or hand-edited index degrades to Normal instead of refusing to decode.
        assert_eq!(Tier::js8_kind(5), ModeKind::JS8_NORMAL);
        assert_eq!(Tier::js8_kind(255), ModeKind::JS8_NORMAL);
    }

    /// `Js8State` is serialised straight to the cockpit (no src-tauri DTO copy): pin the
    /// camelCase keys the UI reads and the lowercase speed / origin spellings.
    #[test]
    fn js8_state_wire_keys_are_the_ones_the_ui_reads() {
        use modes::Js8Speed;
        let s = Js8State {
            speed: Js8Speed::Turbo,
            rx_speeds: 15,
            controls: Some(Js8Controls {
                filter: crate::settings::Js8Filter {
                    enabled: true,
                    center_hz: 1500,
                    width_hz: 2000,
                },
                qsy_center_hz: 1500,
                hop: Some(Js8HopNotice {
                    mhz: 7.078,
                    fires_at_ms: 30_000,
                    description: "40 m net".to_string(),
                    held: false,
                }),
            }),
            tx_enabled: false,
            sending: false,
            hb_on: false,
            hb_next_at_ms: None,
            hb_interval_min: 0,
            cq_on: true,
            cq_next_at_ms: Some(9_000),
            cq_interval_min: 5,
            autoreply: true,
            relay: true,
            hb_ack: false,
            armed: Js8Armed {
                autoreply: false,
                relay: false,
                hb_ack: false,
                hb: false,
                cq: false,
            },
            not_armed: Js8NotArmed {
                autoreply: Some(Js8Unarmed::TxOff),
                relay: Some(Js8Unarmed::TxOff),
                hb_ack: None,
                hb: None,
                cq: Some(Js8Unarmed::TxOff),
            },
            idle_minutes: 3,
            idle_limit_min: 60,
            idle_tripped: false,
            activity: vec![Js8ActivityRow {
                at_ms: 1_000,
                speed: Js8Speed::Normal,
                freq_hz: 1500.0,
                snr_db: -7,
                dt_s: 0.1,
                from: "KD2UWR".to_string(),
                text: "KD2UWR: @HB HEARTBEAT FN30 ".to_string(),
                directed_to_me: false,
                mine: false,
                complete: true,
                low_conf: false,
                flags: None,
            }],
            stations: Vec::new(),
            inbox: Vec::new(),
            inbox_dropped: Vec::new(),
            inbox_too_long: Vec::new(),
            queue: vec![Js8QueueRow {
                origin: js8::Origin::HbAck,
                display: "x".to_string(),
                first: true,
                last: true,
            }],
            pending_reply: None,
            last_error: None,
            presence: None,
        };
        let json = serde_json::to_string(&s).unwrap();
        for k in [
            "\"speed\":\"turbo\"",
            "\"rxSpeeds\":15",
            "\"controls\":{\"filter\":{\"enabled\":true,\"centerHz\":1500,\"widthHz\":2000},\"qsyCenterHz\":1500,\"hop\":{\"mhz\":7.078,\"firesAtMs\":30000,\"description\":\"40 m net\",\"held\":false}}",
            "\"txEnabled\":false",
            "\"hbOn\":false",
            "\"hbNextAtMs\":null",
            "\"hbIntervalMin\":0",
            "\"hbAck\":false",
            "\"armed\":{\"autoreply\":false,\"relay\":false,\"hbAck\":false,\"hb\":false,\"cq\":false}",
            "\"notArmed\":{\"autoreply\":\"txOff\",\"relay\":\"txOff\",\"hbAck\":null,\"hb\":null,\"cq\":\"txOff\"}",
            "\"cqOn\":true",
            "\"cqNextAtMs\":9000",
            "\"cqIntervalMin\":5",
            "\"idleMinutes\":3",
            "\"idleLimitMin\":60",
            "\"idleTripped\":false",
            "\"atMs\":1000",
            "\"freqHz\":1500.0",
            "\"snrDb\":-7",
            "\"dtS\":0.1",
            "\"directedToMe\":false",
            "\"lowConf\":false",
            "\"origin\":\"hbAck\"",
            "\"pendingReply\":null",
            "\"lastError\":null",
        ] {
            assert!(json.contains(k), "missing {k} in {json}");
        }
        let back: Js8State = serde_json::from_str(&json).unwrap();
        assert_eq!(back, s);
        // Every reason as the chips' titles key on it (`Js8Unarmed` in types.ts).
        for (why, wire) in [
            (Js8Unarmed::Idle, "idle"),
            (Js8Unarmed::TxOff, "txOff"),
            (Js8Unarmed::NeedsHb, "needsHb"),
            (Js8Unarmed::NeedsAuto, "needsAuto"),
            (Js8Unarmed::NeedsHbAndAuto, "needsHbAndAuto"),
            (Js8Unarmed::Unscheduled, "unscheduled"),
        ] {
            assert_eq!(serde_json::to_value(why).unwrap(), wire);
        }
    }

    /// ⭐ An export's wire keys, as `LogExport` in the UI reads them: the file, and each of the
    /// two counts under its own name — crossed, the screen would call a change the database
    /// refused for good one that is still being saved.
    #[test]
    fn an_export_reaches_the_screen_with_each_count_under_its_own_name() {
        let d = LogExportDto::from(crate::logexport::Exported {
            text: "<EOR>".into(),
            saving: 2,
            held: 1,
        });
        assert_eq!(
            serde_json::to_value(&d).unwrap(),
            serde_json::json!({ "text": "<EOR>", "saving": 2, "held": 1 })
        );
    }
}

#[cfg(test)]
mod logged_state_tests {
    use super::*;

    /// ★ The Logbook's State column and edit form show the state every reader counts: a merged
    /// contest contact's exchange STATE, which its upload carries and WAS counts — not the state
    /// looked up from its call beside it. A blank exchange state is none, and the field answers.
    #[test]
    fn the_logbook_shows_the_state_its_exchange_carried() {
        let mut r = tempo_core::logbook::parse_adif(
            "<CALL:5>K2ABC<QSO_DATE:8>20240101<TIME_ON:4>1200<BAND:3>20m<MODE:2>CW\
             <STATE:2>NJ<EOR>",
        )
        .remove(0);
        assert_eq!(LoggedQso::from(r.clone()).state.as_deref(), Some("NJ"));
        r.contest = Some(Box::new(tempo_core::logbook::ContestFields {
            contest_id: "NAQP-CW".into(),
            adif: vec![("STATE".into(), "NY".into())],
            ..Default::default()
        }));
        assert_eq!(LoggedQso::from(r.clone()).state.as_deref(), Some("NY"));
        r.contest.as_mut().unwrap().adif[0].1 = " ".into();
        assert_eq!(LoggedQso::from(r).state.as_deref(), Some("NJ"));
    }
}

#[cfg(test)]
mod winlink_dto_tests {
    use super::*;

    /// The exact field set of the polled session DTO. **Adding a field here is a decision.**
    ///
    /// A `WinlinkSession` is polled every few seconds while a session runs; anything on it reaches
    /// the front end, every devtools inspector and every serialized crash report with it. So the
    /// check is the whole key set, not a search for the word "password" — a field named `secret`,
    /// `token` or `pr` would carry the credential past a substring test with the suite still
    /// green, which is what an earlier version of this test did while claiming otherwise.
    ///
    /// ⚠️ **What this pins is the shape, not the values.** It cannot tell whether `failed` was
    /// built from a string that echoes a credential; that is enforced where the strings are made —
    /// `winlink_connect`'s rule that no error message may echo an argument, and `ClientConfig`
    /// deriving neither `Debug` nor `Serialize`. This is the guard for the field a future edit
    /// adds without thinking about it.
    #[test]
    fn the_session_dto_cannot_carry_a_password() {
        let s = WinlinkSession {
            connected: true,
            logged_in: true,
            traces: vec!["greeted".into()],
            ..WinlinkSession::default()
        };
        let json: serde_json::Value = serde_json::to_value(&s).unwrap();
        let mut keys: Vec<&str> = json
            .as_object()
            .expect("the session DTO serializes as an object")
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "bytesIn",
                "bytesOut",
                "connected",
                "declined",
                "failed",
                "lastByteUnix",
                "loggedIn",
                "outcome",
                "received",
                "running",
                "sent",
                "traces",
                "unconfirmed",
            ],
            "the session DTO's field set changed; every field here is polled to the front end"
        );
        // `Debug` travels into panics and logs, and it renders field names the same way.
        let debug = format!("{s:?}");
        for key in ["password", "secret", "token", "credential"] {
            assert!(
                !debug.to_ascii_lowercase().contains(key),
                "a {key}-shaped field reached the session DTO's Debug: {debug}"
            );
        }
    }

    /// `outcome` is switched on, not rendered — same rule as `AMP_REASONS`.
    #[test]
    fn the_outcome_vocabulary_is_four_camel_case_tokens() {
        for token in WINLINK_OUTCOMES {
            assert!(
                !token.contains(' ') && token.is_ascii(),
                "{token} looks like prose; `outcome` is switched on by the UI, not rendered"
            );
        }
        assert_eq!(
            WINLINK_OUTCOMES,
            ["complete", "stopped", "peerClosed", "io"]
        );
    }
}

#[cfg(test)]
mod receivers_dto_tests {
    use super::*;
    use crate::dualrx::{CapState, Pairing, StageOwner};
    use crate::engine::receivers::{Receiver, Receivers, RxId, RxOwner, RxStages};

    /// A receiver in which no two fields of the same type hold the same value, so a crossed
    /// wire — RF gain read into squelch, the refused dial into the dial — cannot pass. The four
    /// booleans cannot all differ in one receiver, so `flip` gives the second permutation, and
    /// between the two every pair of them differs at least once.
    fn receiver(flip: bool) -> Receiver {
        let (nb, nr, notch, mn) = if flip {
            (Some(false), Some(true), Some(true), None)
        } else {
            (Some(true), Some(false), None, Some(true))
        };
        Receiver {
            id: RxId::Sub,
            letter: None,
            owner: None,
            transmits: None,
            muted: None,
            stages: RxStages {
                front_end: StageOwner::Own,
                dsp: StageOwner::SharedWithMain,
                audio: StageOwner::Unknown,
            },
            dial_mhz: Some(145.965),
            band: Some("2m".into()),
            sideband: Some("LSB".into()),
            sideband_override: Some("FM".into()),
            rig_mode: Some("USB-D".into()),
            active_vfo_b: Some(true),
            rit_hz: Some(-120),
            refused_dial_mhz: Some(146.5),
            rx_ranges_hz: Some(vec![(144_000_000, 148_000_000)]),
            smeter_db: Some(-11),
            agc: Some("slow".into()),
            refused_agc: Some("fast".into()),
            filter_width_hz: Some(2_300),
            nb,
            nr,
            nr_level: Some(0.125),
            notch,
            manual_notch: mn,
            notch_freq_hz: Some(1_234.0),
            rf_gain: Some(0.375),
            squelch: Some(0.625),
            att_db: Some(12),
            preamp_db: Some(2),
            att_steps_db: Some(vec![6, 12, 18]),
            preamp_steps_db: Some(vec![1, 2]),
            af_gain: Some(0.875),
            scope_mode_code: Some(3),
            scope_fix_start_mhz: Some(144.0),
            scope_span_refused: Some("span".into()),
            scope_error: Some("scope".into()),
        }
    }

    /// Every DTO field from ITS OWN engine field, under the name the flat `RadioStatus` field
    /// carries — compared as the JSON the UI parses, so a wrong serialized name fails as surely
    /// as a wrong value.
    #[test]
    fn a_receiver_crosses_the_wire_field_by_field() {
        for flip in [false, true] {
            let r = receiver(flip);
            let got = serde_json::to_value(ReceiverDto::from(&r)).unwrap();
            let want = serde_json::json!({
                "id": "sub",
                "stages": { "frontEnd": "own", "dsp": "sharedWithMain", "audio": "unknown" },
                "dialMhz": 145.965,
                "band": "2m",
                "sideband": "LSB",
                "sidebandOverride": "FM",
                "rigMode": "USB-D",
                "activeVfo": "B",
                "ritHz": -120,
                "refusedDialMhz": 146.5,
                "rxRangesMhz": [[144.0, 148.0]],
                "smeterDb": -11,
                "agc": "slow",
                "refusedAgc": "fast",
                "filterWidthHz": 2300,
                "nb": r.nb,
                "nr": r.nr,
                "nrLevel": 0.125,
                "notch": r.notch,
                "manualNotch": r.manual_notch,
                "notchFreqHz": 1234.0,
                "rfGain": 0.375,
                "squelch": 0.625,
                "attDb": 12,
                "preampDb": 2,
                "attStepsDb": [6, 12, 18],
                "preampStepsDb": [1, 2],
                "afGain": 0.875,
                "scopeModeCode": 3,
                "scopeFixStartMhz": 144.0,
                "scopeSpanRefused": "span",
                "scopeError": "scope",
            });
            assert_eq!(got, want, "flip={flip}");
        }
    }

    /// A Flex slice of another client's, every value set and no two alike.
    fn slice() -> Receiver {
        let mut r = receiver(true);
        r.id = RxId::Slice(2);
        r.letter = Some("C".into());
        r.owner = Some(RxOwner::Foreign);
        r.transmits = Some(true);
        r.muted = Some(false);
        r
    }

    /// ⭐ A SLICE CROSSES THE WIRE as `id: "slice"` with the radio's index, letter and owner and
    /// its transmit and mute flags, beside every value a receiver has — and Main and the Sub
    /// carry none of those five keys at all (the byte-identical half of the indexed set).
    #[test]
    fn a_slice_crosses_the_wire_with_its_index_owner_and_flags() {
        let got = serde_json::to_value(ReceiverDto::from(&slice())).unwrap();
        assert_eq!(got["id"], "slice");
        assert_eq!(got["index"], 2);
        assert_eq!(got["letter"], "C");
        assert_eq!(got["owner"], "foreign");
        assert_eq!(got["transmits"], true);
        assert_eq!(got["muted"], false);
        assert_eq!(got["dialMhz"], 145.965, "a slice's values are a receiver's");
        for owner in [RxOwner::Ours, RxOwner::Foreign, RxOwner::Unknown] {
            let mut s = slice();
            s.owner = Some(owner);
            let word = serde_json::to_value(ReceiverDto::from(&s)).unwrap()["owner"].clone();
            assert_eq!(
                word,
                match owner {
                    RxOwner::Ours => "ours",
                    RxOwner::Foreign => "foreign",
                    RxOwner::Unknown => "unknown",
                }
            );
        }
        for r in [receiver(false), receiver(true)] {
            let wire = serde_json::to_value(ReceiverDto::from(&r)).unwrap();
            for key in ["index", "letter", "owner", "transmits", "muted"] {
                assert!(
                    wire.get(key).is_none(),
                    "{key} on a Main/Sub receiver: {wire}"
                );
            }
        }
        let rs = Receivers {
            main: receiver(false),
            sub: None,
            sub_capability: CapState::Unknown,
            pairing: None,
            set: vec![],
        };
        let wire = serde_json::to_value(ReceiversDto::from(&rs)).unwrap();
        assert!(wire.get("set").is_none(), "an empty set is absent: {wire}");
        let rs = Receivers {
            set: vec![slice()],
            ..rs
        };
        let wire = serde_json::to_value(ReceiversDto::from(&rs)).unwrap();
        assert_eq!(wire["set"][0]["index"], 2);
        let back: ReceiversDto = serde_json::from_value(wire).unwrap();
        assert_eq!(back, ReceiversDto::from(&rs), "round trip");
    }

    /// UNKNOWN is null, never a zero or an "A": a receiver nothing was read from crosses the
    /// wire with every value null and its identity intact.
    #[test]
    fn an_unread_receiver_is_null_throughout_and_never_zero() {
        let mut r = receiver(false);
        r.dial_mhz = None;
        r.band = None;
        r.sideband = None;
        r.sideband_override = None;
        r.rig_mode = None;
        r.active_vfo_b = None;
        r.rit_hz = None;
        r.refused_dial_mhz = None;
        r.rx_ranges_hz = None;
        r.smeter_db = None;
        r.agc = None;
        r.refused_agc = None;
        r.filter_width_hz = None;
        r.nb = None;
        r.nr = None;
        r.nr_level = None;
        r.notch = None;
        r.manual_notch = None;
        r.notch_freq_hz = None;
        r.rf_gain = None;
        r.squelch = None;
        r.att_db = None;
        r.preamp_db = None;
        r.att_steps_db = None;
        r.preamp_steps_db = None;
        r.af_gain = None;
        r.scope_mode_code = None;
        r.scope_fix_start_mhz = None;
        r.scope_span_refused = None;
        r.scope_error = None;
        let got = serde_json::to_value(ReceiverDto::from(&r)).unwrap();
        let obj = got.as_object().unwrap();
        for (k, v) in obj {
            if k == "id" || k == "stages" {
                continue;
            }
            assert!(
                v.is_null(),
                "{k} must be null on an unread receiver, got {v}"
            );
        }
        assert_eq!(obj["id"], "sub");
        // The discriminator: the loop above would pass on an empty object.
        assert_eq!(obj.len(), 32, "every mirrored field is on the wire: {got}");
    }

    /// The set: Sub present or absent, the three capability words, and D6's three answers.
    #[test]
    fn the_receiver_set_says_why_a_sub_is_missing_and_how_a_pair_stands() {
        let main = || {
            let mut m = receiver(false);
            m.id = RxId::Main;
            m
        };
        for (cap, word) in [
            (CapState::Present, "present"),
            (CapState::Absent, "absent"),
            (CapState::Unknown, "unknown"),
        ] {
            let rs = Receivers {
                main: main(),
                sub: None,
                sub_capability: cap,
                pairing: None,
                set: vec![],
            };
            let got = serde_json::to_value(ReceiversDto::from(&rs)).unwrap();
            assert_eq!(got["subCapability"], word);
            assert!(got["sub"].is_null());
            assert!(got["pairing"].is_null());
            assert!(
                got["subCommandable"].is_null(),
                "nothing has reported a route"
            );
            assert_eq!(got["main"]["id"], "main");
        }
        for (pairing, state, reason) in [
            (Pairing::Allowed, "allowed", serde_json::Value::Null),
            (Pairing::Unknown, "unknown", serde_json::Value::Null),
            (
                Pairing::Refused("no"),
                "refused",
                serde_json::Value::String("no".into()),
            ),
        ] {
            let rs = Receivers {
                main: main(),
                sub: Some(receiver(true)),
                sub_capability: CapState::Present,
                pairing: Some(pairing),
                set: vec![],
            };
            let got = serde_json::to_value(ReceiversDto::from(&rs)).unwrap();
            assert_eq!(got["pairing"]["state"], state);
            assert_eq!(got["pairing"]["reason"], reason);
            assert_eq!(got["sub"]["id"], "sub");
        }
    }

    /// The keys a `types.ts` interface declares at its top level (`  name:` / `  name?:`).
    fn ts_keys(interface: &str) -> Vec<String> {
        let ts = include_str!("../../../ui/src/types.ts");
        let head = format!("export interface {interface} {{");
        let start = ts
            .find(&head)
            .unwrap_or_else(|| panic!("types.ts declares {interface}"))
            + head.len();
        let body = &ts[start..];
        let body = &body[..body.find("\n}").expect("the interface is closed")];
        body.lines()
            // Two-space indent exactly: a member of a nested object type is deeper.
            .filter(|l| l.starts_with("  ") && !l.starts_with("   "))
            .filter_map(|l| {
                let key: String = l
                    .trim_start()
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric())
                    .collect();
                let rest = &l.trim_start()[key.len()..];
                (!key.is_empty() && (rest.starts_with(':') || rest.starts_with("?:")))
                    .then_some(key)
            })
            .collect()
    }

    /// ⭐ THE TYPESCRIPT MIRROR CARRIES EXACTLY THE KEYS THE WIRE DOES, in both directions. A
    /// guard on one side of a language boundary is not a guard on the boundary: the Remote page
    /// is built against `types.ts`, and a key renamed here and not there reads as "unknown"
    /// there for ever, with nothing failing.
    #[test]
    fn the_typescript_mirror_declares_exactly_the_serialized_keys() {
        let mut main = receiver(false);
        main.id = RxId::Main;
        let rs = Receivers {
            main,
            sub: Some(receiver(true)),
            sub_capability: CapState::Present,
            pairing: Some(Pairing::Allowed),
            set: vec![],
        };
        let mut dto = ReceiversDto::from(&rs);
        dto.sub_commandable = Some(true);
        dto.sub_read_route = Some(SubReadRouteDto::OnRequest);
        dto.sub_read_pending = Some(false);
        dto.sub_read_mode = Some(crate::settings::SubReadMode::OnRequest);
        dto.set = vec![ReceiverDto::from(&slice())];
        let wire = serde_json::to_value(&dto).unwrap();
        let keys = |v: &serde_json::Value| -> Vec<String> {
            v.as_object().unwrap().keys().cloned().collect()
        };
        // A receiver's keys are the union of what Main/Sub and a slice carry: the slice's own
        // fields are absent from the other two.
        let mut receiver_keys = keys(&wire["sub"]);
        receiver_keys.extend(keys(&wire["set"][0]));
        receiver_keys.sort();
        receiver_keys.dedup();
        for (interface, mut want) in [
            ("ReceiversStatus", keys(&wire)),
            ("ReceiverStatus", receiver_keys),
        ] {
            let mut got = ts_keys(interface);
            want.sort();
            got.sort();
            // Parser sanity: a scan that found nothing would pass the comparison vacuously.
            assert!(got.len() >= 5, "{interface}: parsed only {got:?}");
            assert_eq!(
                got, want,
                "ui/src/types.ts {interface} vs the serialized DTO"
            );
        }
    }

    /// The host's club log list: `types.ts` declares exactly the keys the command's answer
    /// carries, a row's optional ones (`rcvd`, `dupe`) present.
    #[test]
    fn the_club_logs_typescript_mirror_declares_exactly_its_keys() {
        let dto = FdClubLogDto {
            total: 1,
            rows: vec![FdClubLogRow {
                call: "K9AAA".into(),
                class: String::new(),
                section: String::new(),
                rcvd: vec!["599".into(), "COOK".into()],
                band: "40m".into(),
                mode: "CW".into(),
                submode: String::new(),
                when_unix: 1_792_342_800,
                posid: "aaaa0001".into(),
                seq: 3,
                pos_name: "CW tent".into(),
                dupe: true,
            }],
        };
        let wire = serde_json::to_value(&dto).unwrap();
        for (interface, v) in [("FdClubLog", &wire), ("FdClubLogRow", &wire["rows"][0])] {
            let mut want: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            let mut got = ts_keys(interface);
            want.sort();
            got.sort();
            // Parser sanity, as above: `FdClubLog` has two keys.
            assert!(got.len() >= 2, "{interface}: parsed only {got:?}");
            assert_eq!(
                got, want,
                "ui/src/types.ts {interface} vs the serialized DTO"
            );
        }
    }

    /// Additive and tolerant: a snapshot from a station older than this field still parses,
    /// and reads as "no receivers reported" — never as a default Main that nobody sent.
    #[test]
    fn a_snapshot_without_receivers_still_parses() {
        let rs = Receivers {
            main: {
                let mut m = receiver(false);
                m.id = RxId::Main;
                m
            },
            sub: None,
            sub_capability: CapState::Unknown,
            pairing: None,
            set: vec![],
        };
        let mut v = serde_json::to_value(ReceiversDto::from(&rs)).unwrap();
        let back: ReceiversDto = serde_json::from_value(v.clone()).unwrap();
        assert_eq!(back, ReceiversDto::from(&rs), "round trip");
        // Older shape: the optional members absent altogether.
        let obj = v.as_object_mut().unwrap();
        obj.remove("sub");
        obj.remove("pairing");
        obj.remove("subCommandable");
        let back: ReceiversDto = serde_json::from_value(v).unwrap();
        assert!(back.sub.is_none() && back.pairing.is_none() && back.sub_commandable.is_none());
    }
}

#[cfg(test)]
mod spectrum_frame_dto_tests {
    use super::*;

    /// The frame's wire shape, byte for byte. The real-browser harness answers the frame command
    /// with these same bytes (`ui/spectrum-harness/frames.ts`), so a change here is one there.
    #[test]
    fn a_frame_serialises_seq_first_and_leaves_an_absent_slice_out() {
        let civ = SpectrumFrame {
            seq: 7,
            t_ms: 1_700_000_000_123,
            source: "civ".into(),
            lo_hz: 144_975_000.0,
            hi_hz: 145_025_000.0,
            scale: SpectrumScale::Relative,
            slice: Some(0),
            radio_scope_off: false,
            bins: vec![0.0, 0.5, 1.0],
        };
        assert_eq!(
            serde_json::to_string(&civ).unwrap(),
            r#"{"seq":7,"tMs":1700000000123,"source":"civ","loHz":144975000.0,"hiHz":145025000.0,"scale":{"kind":"relative"},"slice":0,"bins":[0.0,0.5,1.0]}"#
        );
        let audio = SpectrumFrame {
            seq: 8,
            t_ms: 1_700_000_000_143,
            source: "audio".into(),
            lo_hz: 0.0,
            hi_hz: 4000.0,
            scale: SpectrumScale::AUDIO,
            slice: None,
            radio_scope_off: false,
            bins: vec![0.25],
        };
        let json = serde_json::to_string(&audio).unwrap();
        assert_eq!(
            json,
            r#"{"seq":8,"tMs":1700000000143,"source":"audio","loHz":0.0,"hiHz":4000.0,"scale":{"kind":"dbfs","loDb":-120.0,"hiDb":0.0},"bins":[0.25]}"#
        );
        assert_eq!(serde_json::from_str::<SpectrumFrame>(&json).unwrap(), audio);
        assert_eq!(
            Spectrum::from(civ),
            Spectrum {
                row: vec![0.0, 0.5, 1.0],
                lo_hz: 144_975_000.0,
                hi_hz: 145_025_000.0,
                source: "civ".into(),
            },
            "the row view keeps the values, the span and the source"
        );
    }
}
