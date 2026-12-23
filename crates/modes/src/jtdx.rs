//! The JTDX-style FT8 decoder's request: WSJT-X 3.0.2's multithreaded decoder (`lib/ft8var`, the
//! WSJT-X port of JTDX's decoder), as one full pass of a period sees it.
//!
//! The operator picks a decoder style and a preset in Settings; the engine resolves them to the
//! [`JtdxKnobs`] here and adds what the decoder needs to know about the station and the QSO
//! ([`JtdxRequest`]). A [`DecodeRequest`](crate::DecodeRequest) carrying one is decoded by ft8var on
//! its full pass; without one, FT8 decodes as it always has.

/// Every ft8var setting an operator can turn (WSJT-X's Decode menu with "Use multithreaded FT8
/// decoder" on, plus JTDX's SWL mode).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JtdxKnobs {
    /// Decoding cycles 1..=3: 3, 6 or 9 passes (`nft8cycles`).
    pub cycles: u8,
    /// FT8 sensitivity 1..=3: 1 minimum, 2 low sync thresholds, 3 low thresholds and the metric
    /// sub-pass (`lft8lowth`, `lft8subpass`).
    pub sensitivity: u8,
    /// QSO RX-frequency sensitivity 1..=3 (`nft8rxfsens`): how hard FT8S tries for the expected
    /// message on the RX frequency.
    pub rx_freq_sensitivity: u8,
    /// Threads: 0 = automatic (WSJT-X's count, at most two fewer than the cores on 4 or fewer),
    /// 1..=12 (`nmt`; never the machine's last logical core).
    pub threads: u8,
    /// The band-wide DX-call search (`lwidedxcsearch`).
    pub wide_dx_search: bool,
    /// Candidate thinning, percent: 100 keeps every sync candidate (`ncandthin`).
    pub cand_thin: u8,
    /// JTDX's SWL mode: a wider DT search, lower thresholds, a fourth metric sub-pass.
    pub swl: bool,
}

/// One full pass's ft8var inputs beyond the standard decoder's
/// ([`DecodeRequest`](crate::DecodeRequest)).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JtdxRequest {
    pub knobs: JtdxKnobs,
    /// AP window, Hz, from the dial (WSJT-X: 5 below 30 MHz, 15 below 100 MHz, else 50).
    pub napwid: i32,
    /// My call and the DX call as WSJT-X gives them (`mainwindow.cpp:5578-5581`): mine always,
    /// the DX call whenever one is set, `""` when none.
    pub mycall: String,
    pub hiscall: String,
    /// The DX station's grid, `""` when none.
    pub hisgrid: String,
    /// The two calls without prefix or suffix.
    pub mybcall: String,
    pub hisbcall: String,
    /// Whether my call and the DX call are standard calls.
    pub mycall_std: bool,
    pub hiscall_std: bool,
    /// Hound (WSJT-X Fox/Hound): forces RX-frequency sensitivity 1 and turns the a8 pass off.
    pub hound: bool,
    /// A DX call is set, transmit is off and the call is not yet logged (`lenabledxcsearch`).
    pub dx_search: bool,
    /// FT4's decode depth for the JTDX-style FT4 decoder (1-3): 3, JTDX's default, under every
    /// preset, and the operator's Decode depth under Custom. FT8 does not read it.
    pub ft4_depth: i32,
}

/// When the JTDX-style decoder's FT8 full pass starts, in half-symbols of 3456 samples (0.288 s),
/// and how much of the period it decodes: 48, 13.824 s, JTDX's own with its early start, which is
/// on by default (JTDX `mainwindow.cpp:1622-1624`, `:1450-1451`), and WSJT-X's "Early" for this
/// decoder (`mainwindow.cpp:2218` v3.0.2). The message symbols of a station up to 1.8 s late are
/// all in by then; what is not is the closing sync tones.
pub const FT8_START_STEPS: i32 = 48;

/// The same under SWL ([`JtdxKnobs::swl`]): `(start, decoded)`, 14.40 s and its first 14.11 s. SWL
/// searches for stations up to 3.5 s late, so it does not start early (JTDX waits for 51 steps).
pub const FT8_SWL_STEPS: (i32, i32) = (50, 49);

/// WSJT-X's AP window for the dial frequency (`mainwindow.cpp:5511-5513`).
pub fn napwid_for_dial(dial_hz: u64) -> i32 {
    ft8::napwid_for_dial(dial_hz)
}

/// The stack, in bytes, a thread that runs a JTDX-style decode needs (the decoder keeps its local
/// arrays on the stack): every thread that runs decode jobs is spawned with at least this.
pub const DECODE_THREAD_STACK: usize = ft8::OPENMP_THREAD_STACK;

/// Where `ALLCALL7.TXT` is, and load it once per process; whether the callsign database is valid.
pub fn load_callsign_db(dir: &std::path::Path) -> bool {
    ft8::var_load_callsign_db(dir)
}

/// What WSJT-X clears when the mode changes (the average DT, the decoder's own callsign hash
/// tables); the engine calls it where it clears the standard decoder's a7 table.
pub fn reset() {
    ft8::var_reset()
}

/// The thread count the decoder runs on for `requested` (0 = automatic) on this machine
/// (`ft8::var_threads`).
pub fn threads_for(requested: u8) -> i32 {
    ft8::var_threads(i32::from(requested))
}
