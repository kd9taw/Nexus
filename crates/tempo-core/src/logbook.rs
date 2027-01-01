//! Persistent QSO logbook (ADIF).
//!
//! Records completed contacts across sessions (so they survive restart, unlike
//! the live roster) and answers "worked before?" for dupe / B4 highlighting.
//! Stored as an ADIF file the operator can import into any logger. This is the
//! general logbook for Chat/QSO contacts — Field Day keeps its own contest log
//! ([`crate::fieldday`]).
//!
//! # The log is the one thing here that cannot be regenerated
//!
//! Two safety copies, and they answer different questions:
//!
//! - **The anchor** — `log.adi.bak`, beside the log, written by [`Logbook::backup_once`] the
//!   first time a non-empty log is loaded, owner-only, and touched again exactly once and only
//!   if it holds an upload stamp a pre-1.11 build wrote (see [`scrub_upload_stamps`]). It
//!   answers "what did this log look like before this build ever wrote to it", which is the
//!   only question that helps when the PARSER is what lost the records. It is never rotated
//!   and never deleted.
//! - **The ring** — dated snapshots in a `backups/` folder beside the log, taken on the SAVE
//!   path by [`Logbook::snapshot_before_save`]. It answers "what did the log look like last
//!   week", and it is bounded three ways so it cannot grow without limit.
//!
//! **The snapshot trigger is SAVE, never LOAD, and that is deliberate.** [`Logbook::save`]
//! already rewrites the whole file, so one extra copy costs one more pass over a file the OS
//! is touching anyway — and launch pays nothing. Snapshotting at load time would put a
//! whole-file copy of a multi-MB log on the startup path, which is exactly what the operator
//! ruled out (2026-08: "a big log must not make launch slow"). `load` writes at most the
//! one-time anchor and, after that, nothing at all.
//!
//! **The one exception, and it happens once per install.** A `log.adi` written up to 1.10.x can
//! carry a service's own refusal text — an API key among it — in an `APP_TEMPO_UL_*` tail. The
//! parse-time filter in [`take_upload`] keeps that out of every EXPORT and leaves the bytes
//! where they are, and `load` copies those bytes into the anchor BEFORE the parser runs, so the
//! key ends up in a second file that is never rewritten. So the clean runs on the bytes at
//! load, ahead of the copy, over the anchor and the ring as well
//! ([`Logbook::sweep_backups_if_changed`]), and the log itself is rewritten once
//! ([`Logbook::scrub_log_in_place`]). The copy sweep is NOT gated on the log being poisoned — a
//! copy can be poisoned while the log is already clean (an upgrade that cleaned `log.adi` on a save
//! but never swept the copies), and it can also ARRIVE poisoned later (a backup restore, a profile
//! sync, a laptop migration), so the sweep must not be one-shot. It is gated instead on "has any
//! copy changed since I last swept it", answered by `stat` (size + mtime) against a small
//! `.scrubbed` manifest — so the ordinary launch reads only that tiny file and the copies' metadata,
//! never their multi-MB contents (the 2026-08 "a big log must not make launch slow" ruling), while
//! anything new, restored, or synced in is simply not the signature we recorded and IS swept. A
//! stale, empty, foreign, or absent manifest reads as "nothing recorded", so it cannot suppress a
//! sweep — it can only cause one (the safe direction).
//!
//! **Why the snapshot is a COPY and not a hard link.** A link would be free, but
//! [`Logbook::append`] opens the log with `.append(true)` and mutates it **in place** — a
//! hard link is the same inode, so it would follow every later append instead of freezing
//! the bytes, and the "snapshot" would silently be a second name for the live file. Do not
//! "optimise" the copy into a link.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

// Whole-log sweep counter, DEBUG BUILDS ONLY — instrumentation for the
// traversal-bound test. A per-row `worked_before()` inside `snapshot()` once
// held the engine mutex long enough to stall the waterfall for 1–2 s, was
// fixed with a prebuilt set, and then regrew 240 lines below the fix's own
// comment. A test that pins "snapshot performs a bounded number of sweeps"
// stops the SHAPE from recurring, not just the instance. Release builds
// compile this away. PER-THREAD, not a process global: the test harness runs
// tests in parallel, and a shared counter would count every OTHER test's
// sweeps into the bound. (Plain comments: doc comments can't attach through
// the thread_local! macro.)
#[cfg(debug_assertions)]
thread_local! {
    pub static LOG_SWEEPS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[inline]
fn note_log_sweep() {
    #[cfg(debug_assertions)]
    LOG_SWEEPS.with(|c| c.set(c.get() + 1));
}

/// What one [`Logbook::worked_keys_since`] sweep found — the two sets §3.1 specifies,
/// and the asymmetry between them is deliberate.
///
/// ⭐ **[`exact`](Self::exact) is a DUPE refusal; [`worked_this_session`](Self::worked_this_session)
/// never is.** A record that cannot supply every component the rule names is not in
/// `exact` — because keying it on a blank would collide every such row onto one key and
/// refuse the second of them. **Under-reporting a dupe costs one duplicate contact that
/// scores zero; over-reporting refuses a legal contact**, and a wrong DUPE is the defect
/// this whole programme exists for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkedSince {
    /// Rows that could supply the rule's every component, as the rule's own ordered
    /// key — the shape the contest log's index uses, so the two union.
    pub exact: std::collections::HashSet<Vec<String>>,
    /// Every call worked in the window, whether or not it produced an exact key. The
    /// UI shows this as an advisory "worked this session", never as a refusal.
    ///
    /// ⚠️ A call with an exact key is in BOTH sets, and that is the intended reading of
    /// §3.1's "a separate worked-this-session set": it is true of that row too, and a
    /// set that omitted the rows we know most about would make the advisory badge wrong
    /// exactly where it is best informed.
    pub worked_this_session: std::collections::HashSet<String>,
}

/// One logged contact.
#[derive(Debug, Clone, PartialEq)]
pub struct QsoRecord {
    /// The record's stable identity, `APP_NEXUS_ID` (see [`RecordId`]). Every record the log
    /// HOLDS carries one; `None` only on a record not yet in a log (a form's row, an imported
    /// row before it joins), which the log assigns when it adds it. Round-trips via ADIF, and
    /// never part of what makes two records "the same contact" (dedup and reconcile ignore it).
    pub id: Option<RecordId>,
    pub call: String,
    pub grid: Option<String>,
    /// DXCC entity name (ADIF `COUNTRY`), resolved from the callsign at log time.
    /// The single most important derived field for a DXer — every award is keyed
    /// on it. `None` only when the call couldn't be resolved. Round-trips via ADIF.
    pub country: Option<String>,
    /// US state (ADIF `STATE`, 2-letter postal code, uppercased) — drives WAS.
    /// `None` for non-US contacts or when the report didn't carry it.
    pub state: Option<String>,
    /// ADIF `BAND`, in the Band enumeration's own spelling — lower case, `20m`, `70cm` — whatever
    /// case its source wrote it in ([`canonical`]); `""` when the contact has none.
    pub band: String,
    /// ADIF `FREQ` — the frequency we TRANSMITTED on (MHz). Equal to the dial plus the TX
    /// audio offset on an ordinary simplex contact; the SPLIT TX dial plus that offset when
    /// the pair below is written.
    pub freq_mhz: f64,
    /// ADIF `FREQ_RX` — the frequency we RECEIVED on (MHz), recorded ONLY when it differs
    /// from [`freq_mhz`](Self::freq_mhz).
    ///
    /// `None` is the normal case and the correct one: an operator working simplex has one
    /// frequency, and writing a second field equal to the first is not extra information, it
    /// is a false claim of split operation that every logger the export reaches will believe.
    ///
    /// Populated for a same-band split (`Engine::log_frequencies`) and for a satellite contact,
    /// whose downlink it holds while FREQ holds the uplink (`Engine::stamp_satellite`). On a
    /// cross-band record [`band`](Self::band) stays the RECEIVE leg; the ADIF writer sends BAND
    /// from FREQ and BAND_RX from the band ([`cross_band_tx_band`]).
    pub freq_rx_mhz: Option<f64>,
    /// Mode / tier label ("TempoFast" | "TempoDeep" | "FT8" | "CW" | "SSB" | "FM" …). A phone
    /// contact's sideband is not a mode here: it is held as `SSB` with the sideband as its
    /// `SUBMODE` in [`extra`](Self::extra) ([`canonical`]).
    pub mode: String,
    /// Signal report SENT / RECEIVED, as a string (ADIF `RST_SENT`/`RST_RCVD` are
    /// type String). Holds a CW RST ("599"), a phone RS ("59"), OR a digital dB SNR
    /// ("-12") — the digital path's signed-int report is already a valid string, so
    /// this is a non-breaking generalization. Digital consumers parse the signed int
    /// back out (gated on mode), e.g. the Journey "strongest signal" stat.
    pub rst_sent: Option<String>,
    pub rst_rcvd: Option<String>,
    /// Operator's name (ADIF `NAME`) — callbook autofill / ragchew logging.
    pub name: Option<String>,
    /// QSO location / city (ADIF `QTH`).
    pub qth: Option<String>,
    /// Short, sharable remark about the contact (ADIF `COMMENT`).
    pub comment: Option<String>,
    /// Operator's own free-form, multi-line notes (ADIF `NOTES`) — rig/antenna/
    /// weather/conversation. The field ragchew operators love most.
    pub notes: Option<String>,
    /// Transmit power in watts (ADIF `TX_PWR`), if recorded.
    pub tx_power: Option<f64>,
    /// Contact START time, Unix seconds (UTC) — ADIF `QSO_DATE`/`TIME_ON`.
    pub when_unix: u64,
    /// Whether TIME_ON was actually KNOWN. `false` for imported records whose
    /// source carried no time of day: `when_unix` then holds the date at
    /// 00:00:00 UTC for ordering only, the ADIF writer emits NO fabricated
    /// TIME_ON, and the LoTW/eQSL batch builders exclude the record (both
    /// services match on time — asserting midnight parked such records as
    /// permanently unmatched, re-uploaded forever).
    pub time_known: bool,
    /// Contact END time, Unix seconds (UTC) — ADIF `QSO_DATE_OFF`/`TIME_OFF` (when the
    /// closing 73/RR73 completed). `None` for imported/legacy records with no off-time.
    pub time_off_unix: Option<u64>,
    /// Confirmed by ANY channel — LoTW, eQSL, or paper (`*_QSL_RCVD`). For
    /// general "has a confirmation" display only.
    pub confirmed: bool,
    /// **Award-eligible** confirmation: LoTW **or** paper QSL only. eQSL is NOT
    /// accepted for the ARRL's awards (DXCC, WAS), so award counting (DXCC, Challenge, …)
    /// must use this — not [`confirmed`](Self::confirmed) — or it over-counts. CQ's WAZ
    /// also takes an eQSL from an Authenticity-Guaranteed member ([`EQSL_AG_FIELD`]), which
    /// the award fold reads beside this.
    pub award_confirmed: bool,
    /// WHICH channel(s) confirmed (the per-source truth behind the two booleans).
    /// May be all-false on legacy in-memory records whose sync predates the
    /// split; the ADIF writer keeps a best-guess fallback for those.
    pub qsl_rcvd: QslRcvd,
    /// Operator-declared OUTBOUND QSL-request state (did I send a card, how, when).
    /// A *request*, NOT a confirmation — never promotes `confirmed`/`qsl_rcvd`.
    /// Round-trips via ADIF `QSL_SENT`/`QSL_SENT_VIA`/`QSLSDATE`. Default = not sent.
    pub qsl_sent: QslSent,
    /// Awards credit has been **granted** (ARRL credited it) — normalized ADIF
    /// award codes ("DXCC", "DXCC_BAND", "WAS"…), uppercased + sorted + deduped.
    /// Distinct from `award_confirmed`: a confirmation you hold vs credit you've
    /// been officially granted. From ADIF `CREDIT_GRANTED`.
    pub credit_granted: Vec<String>,
    /// Awards credit **applied/submitted** but not yet granted (ADIF
    /// `CREDIT_SUBMITTED`).
    pub credit_submitted: Vec<String>,
    /// Per-source OUTBOUND upload state (distinct from the inbound `confirmed`/
    /// `credit_*`): what WE pushed, so diagnostics can tell "never uploaded" from
    /// "uploaded, partner hasn't confirmed". Set by the LoTW/QRZ/ClubLog upload
    /// paths; round-trips via `APP_TEMPO_UL_*` ADIF app-fields. Default all-`None`.
    pub upload: UploadState,
    /// Parks/Summits On The Air context — your activation and/or the activator you
    /// hunted. Round-trips via standard ADIF (`MY_SIG`/`MY_SIG_INFO`/`SIG`/`SIG_INFO`
    /// for POTA, `MY_SOTA_REF`/`SOTA_REF` for SOTA), so exports upload cleanly to
    /// pota.app / the SOTA database. Default all-`None`.
    pub ota: Ota,
    /// ADIF `DXCC` — the NUMERIC canonical entity id. The award-grade identity
    /// (free-text COUNTRY spellings differ between cty.dat and QRZ), carried
    /// through imports so a master log keeps it.
    pub dxcc: Option<u32>,
    /// ADIF `PROP_MODE` / `SAT_NAME` — LoTW requires both for satellite award
    /// credit; stripping them at import made those QSOs uncreditable forever.
    pub prop_mode: Option<String>,
    pub sat_name: Option<String>,
    /// ADIF `OPERATOR` / `STATION_CALLSIGN` — who operated / which station
    /// logged it (multi-op and club logs depend on the distinction).
    pub operator: Option<String>,
    pub station_callsign: Option<String>,
    /// ADIF `MY_GRIDSQUARE` — the operator's OWN grid square for this contact (#239). It arrives
    /// from WSJT-X, an import or the edit form, or the log funnel fills it from Settings at log
    /// time — and then marks it as its own ([`SELF_FILLED_FIELD`]), because in named-location mode
    /// TQSL (`-a compliant`) checks every record's own fields against the Station Location, so the
    /// LoTW batch leaves a grid Nexus filled out ([`without_self_filled`]).
    pub my_grid: Option<String>,
    /// ADIF `MY_RIG` — the station's radio for this contact (#239), stamped from the active radio
    /// profile at log time when the record does not already carry one.
    pub my_rig: Option<String>,
    /// Every ADIF field this parser does NOT model, preserved verbatim
    /// (uppercased name, untouched value) and re-emitted on write — BY
    /// CONSTRUCTION (the parser CONSUMES what it models; the remainder lands
    /// here), so the preserved set can never drift from the code. Sorted for a
    /// deterministic write order.
    pub extra: Vec<(String, String)>,
    /// Contest provenance — present on a row the contest merge wrote, and on any
    /// imported row that carries a contest field this build models. `None` on an
    /// ordinary contact, which is nearly every record in a lifetime log.
    ///
    /// ⭐ **Boxed, and the unit of the ruling is the POINTER, not the field count.**
    /// `Option<Box<_>>` is 8 bytes on a non-contest record under the null-pointer
    /// optimisation, and it is 8 bytes whether [`ContestFields`] carries seven fields
    /// or nine. Inlining nine fields would cost ≈184 bytes on **every** record in the
    /// log against 8 — and `log.adi` has no index, so every dupe check is a full
    /// linear pass whose cost is the record's inline size. `size_of::<QsoRecord>()` is
    /// pinned in a test either way.
    ///
    /// ⚠️ The box IS dereferenced in one sweep, and the claim that it never was is
    /// corrected here rather than left standing: [`Logbook::worked_keys_since`] reads
    /// `rcvd`/`sent` per record for any ruleset naming exchange slots. The cost is one
    /// pointer chase per record that is *both* inside the session window *and* carries
    /// `Some(_)` — a contest's own rows, not the lifetime log.
    pub contest: Option<Box<ContestFields>>,
}

/// The ADIF field a contact keeps LoTW's DXCC entity number in, when LoTW confirmed it under
/// another entity than the log's own `DXCC` ([`crate::reconcile::reconcile_lotw`]). The log's
/// value stays as entered; the awards count by LoTW's, and list the difference.
pub const LOTW_DXCC_FIELD: &str = "APP_NEXUS_LOTW_DXCC";

/// The ADIF field a contact keeps LoTW's STATE in, when LoTW confirmed it with another state than
/// the log's own `STATE` ([`crate::reconcile::reconcile_lotw`]) — the state's twin of
/// [`LOTW_DXCC_FIELD`]. The log's value stays as entered; WAS counts LoTW's ([`counted_state`]),
/// and the Awards view lists the difference.
pub const LOTW_STATE_FIELD: &str = "APP_NEXUS_LOTW_STATE";

/// eQSL's mark on a card from an Authenticity-Guaranteed member (`APP_EQSL_AG:Y`), kept on the
/// contact the card confirmed: CQ's WAZ credits such a card, where the ARRL's awards credit no
/// eQSL at all.
pub const EQSL_AG_FIELD: &str = "APP_EQSL_AG";

/// The passthrough fields ([`QsoRecord::extra`]) the award folds read beside their columns: the
/// contact's CQ zone, LoTW's DXCC and state and eQSL's Authenticity-Guaranteed mark. What a narrow read of
/// the store asks for them by (`sqlite::LogDb::each_narrow_with`).
///
/// And `STATE`, which no passthrough holds: asked for here, the narrow read brings a merged
/// contest contact's exchange `STATE` with it, the state its upload carries and WAS counts
/// ([`record_field`]).
///
/// And the map-only mark ([`callbook::MAP_ONLY_GRID_FIELD`]): a grid a callbook filled for a
/// contact logged with none is for the distance and the map, and counts toward nothing
/// ([`counted_grid`]).
pub const AWARD_EXTRAS: &[&str] = &[
    "CQZ",
    LOTW_DXCC_FIELD,
    LOTW_STATE_FIELD,
    EQSL_AG_FIELD,
    "STATE",
    callbook::MAP_ONLY_GRID_FIELD,
];

/// A passthrough field's value, by its (uppercased) ADIF name.
fn extra_value<'a>(r: &'a QsoRecord, name: &str) -> Option<&'a str> {
    r.extra
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.trim())
}

/// ADIF `CQZ` as the record carries it ([`record_field`]) — the contacted station's CQ zone, the
/// one a CQ WW exchange sent among them. `None` when it has none or it is not a number; whether
/// the number is a zone is the awards' rule to apply.
pub fn record_cq_zone(r: &QsoRecord) -> Option<u8> {
    record_field(r, "CQZ")?.parse().ok()
}

/// LoTW's DXCC for the contact, where it differs from the log's own ([`LOTW_DXCC_FIELD`]).
pub fn record_lotw_dxcc(r: &QsoRecord) -> Option<u32> {
    extra_value(r, LOTW_DXCC_FIELD)?.parse().ok()
}

/// LoTW's state for the contact, where it differs from the log's own ([`LOTW_STATE_FIELD`]).
/// Only one of WAS's fifty codes: anything else in the field (an imported ADIF can carry
/// anything) is not a state LoTW confirmed, and the contact counts by its logged state, in the
/// Logbook's statistics as in the awards (which read only a WAS code from it).
pub fn record_lotw_state(r: &QsoRecord) -> Option<&str> {
    extra_value(r, LOTW_STATE_FIELD).filter(|v| {
        query::WAS_STATES
            .iter()
            .any(|st| st.eq_ignore_ascii_case(v))
    })
}

/// The state WAS counts the contact in: LoTW's where it confirmed another than the log's
/// ([`record_lotw_state`]), else the one its upload carries ([`record_field`]). ARRL credits
/// LoTW's, as the awards count LoTW's DXCC before the log's own number.
pub fn counted_state(r: &QsoRecord) -> Option<&str> {
    record_lotw_state(r).or_else(|| record_field(r, "STATE"))
}

/// Whether the record carries eQSL's Authenticity-Guaranteed mark ([`EQSL_AG_FIELD`]). It
/// qualifies the record's eQSL confirmation and means nothing without one.
pub fn record_eqsl_ag(r: &QsoRecord) -> bool {
    extra_value(r, EQSL_AG_FIELD).is_some_and(|v| v.eq_ignore_ascii_case("Y"))
}

/// ★ The worked station's grid as the awards, the needs and every service count it: the grid the
/// contact carries in its own field, as it is, **unless it is for the distance and the map only**
/// ([`callbook::MAP_ONLY_GRID_FIELD`]): a callbook's grid filled into a contact logged with no grid
/// of its own (an FT8/FT4 contact, the Blank grids clean-up). A callbook says where the station's
/// licence is, its home QTH, not where the contact was made: that grid is kept on the contact for
/// the distance and the map, and never counts toward a grid award (VUCC, the grid counts), never
/// fills a GRID need and is never sent to a logging service (operator decision, 2026-10-27).
///
/// ⚠️ Keyed on that mark ONLY, never on the callbook's own mark ([`callbook::CALLBOOK_FILLED_FIELD`]):
/// a grid a callsign-card lookup or Update from callbook filled counts and is sent as it always
/// was, so no log's totals drop. An edit takes the mark off ([`callbook::unmark_edited`]), and so
/// does LoTW's own grid (`reconcile::keep_lotw_detail`).
pub fn counted_grid(r: &QsoRecord) -> Option<&str> {
    if callbook::is_map_only_grid(r) {
        return None;
    }
    r.grid.as_deref()
}

/// ⭐ **A field's value by its (uppercased) ADIF name, wherever the record keeps it** — the value
/// the record's own ADIF writes first for that tag. Blank is none.
///
/// The order is the writer's: a field the log models in a column of its own (the grid, name and
/// QTH), else a contest exchange's directed column ([`ContestFields::adif`]), else the passthrough
/// ([`QsoRecord::extra`]). STATE is the one exception, and it is the writer's too: the state the
/// other station SENT in the exchange is written in place of the column's.
///
/// One reading for every reader that asks for a tag a contest exchange can carry. A merged contest
/// contact holds what the other station sent — a CQ WW zone, a county, a section, a class — in its
/// contest columns and not in the passthrough (`sqlite.rs` says why they stay there), so a reader
/// of the passthrough alone counted that contact as if it carried none: WAZ credited the country
/// file's zone instead of the one the station sent. Contacts merged before the merge moved the
/// received grid, name and QTH into their own columns still hold those here as well.
pub fn record_field<'a>(r: &'a QsoRecord, tag: &str) -> Option<&'a str> {
    let given = |v: Option<&'a str>| v.map(str::trim).filter(|v| !v.is_empty());
    let own = given(match tag {
        "GRIDSQUARE" => r.grid.as_deref(),
        "NAME" => r.name.as_deref(),
        "QTH" => r.qth.as_deref(),
        "STATE" => r.state.as_deref(),
        _ => None,
    });
    let contest = || {
        given(r.contest.as_deref().and_then(|c| {
            c.adif
                .iter()
                .find(|(t, _)| t == tag)
                .map(|(_, v)| v.as_str())
        }))
    };
    let own_first = if tag == "STATE" {
        contest().or(own)
    } else {
        own.or_else(contest)
    };
    own_first.or_else(|| given(extra_value(r, tag)))
}

/// The received fields a contest merge once left only in the contest's columns, which it now
/// writes into the record's own: [`with_contest_columns_copied`]'s.
pub const CONTEST_COPIED_TAGS: [&str; 3] = ["GRIDSQUARE", "NAME", "QTH"];

/// ⭐ **A contact merged before the merge wrote a received grid, name and QTH into the record's
/// own fields, with them copied there** — or `None` when it has none to copy. Each of
/// [`CONTEST_COPIED_TAGS`] whose own field is blank and whose contest column holds a value (the
/// first, as [`record_field`] reads it) takes that value, exactly; a field that holds anything is
/// never touched. The contest columns are left exactly as they were: the ADIF writer and
/// [`record_field`] already take the own field first, so the column is never written twice, and
/// an undo of the copy only blanks the field again — the value is never in neither place.
///
/// Every reader then finds the value where the log's own columns are read — the Grid column, its
/// sort and search, VUCC and the needs, the edit form — and the ADIF the contact writes holds the
/// same one tag with the same value, from the field. Nothing else about the record moves: its
/// stamps, its passthrough and its contest block are as they were.
pub fn with_contest_columns_copied(r: &QsoRecord) -> Option<QsoRecord> {
    let columns = &r.contest.as_deref()?.adif;
    let mut out = r.clone();
    let mut copied = false;
    for tag in CONTEST_COPIED_TAGS {
        let Some((_, value)) = columns.iter().find(|(t, _)| t == tag) else {
            continue;
        };
        if value.trim().is_empty() {
            continue;
        }
        let own = match tag {
            "GRIDSQUARE" => &mut out.grid,
            "NAME" => &mut out.name,
            _ => &mut out.qth,
        };
        if own.as_deref().is_some_and(|v| !v.trim().is_empty()) {
            continue;
        }
        *own = Some(value.clone());
        copied = true;
    }
    copied.then_some(out)
}

/// A passthrough field's value, by its (uppercased) ADIF name — [`QsoRecord::extra`] read the way
/// the award folds read it, for the log funnel's fills.
pub fn extra_field<'a>(r: &'a QsoRecord, name: &str) -> Option<&'a str> {
    extra_value(r, name)
}

/// Set a passthrough field the record does not carry yet; one it carries is left alone. Returns
/// whether it was set.
pub fn fill_extra(r: &mut QsoRecord, name: &str, value: String) -> bool {
    if r.extra.iter().any(|(k, _)| k == name) {
        return false;
    }
    set_extra(r, name, Some(value));
    true
}

/// ⭐ **Which of the record's own-station fields Nexus filled in itself from Settings** at log
/// time — `MY_GRIDSQUARE`, `MY_STATE`, and a station profile's county, zones and IOTA — as a
/// comma-separated list of their ADIF names.
///
/// It exists for the LoTW upload alone ([`without_self_filled`]). An operator who signs with a
/// named TQSL Station Location has TQSL (`-a compliant`) check every `MY_*` field a record
/// carries against that location and silently skip a contact that disagrees; so a field Nexus
/// put there by itself is left out of the LoTW batch, and TQSL signs from the location exactly as
/// it did before Nexus filled anything. A field the operator typed, or another program logged
/// (WSJT-X over UDP, an import), is not in this list and goes to LoTW as it always has.
///
/// App-private: it rides the operator's own log (`log.adi`, the store, an export they re-import)
/// so the distinction survives a restart, and is withheld from everything Nexus sends off the
/// machine ([`Audience::Outbound`]). An edit that changes the grid or the state takes it off the
/// list ([`edited`]): the operator has said what it is.
pub const SELF_FILLED_FIELD: &str = "APP_NEXUS_SELF_FILLED";

/// The program a contact came in from, when another program logged it into Nexus (the contact
/// port, `tempo_app::log_intake`). Nexus's own bookkeeping: kept in the operator's own log and
/// files, and withheld from everything Nexus sends off the machine ([`Audience::Outbound`]).
pub const VIA_FIELD: &str = "APP_NEXUS_VIA";

/// The `MY_CNTY` the log holds, in an exported file whose own `MY_CNTY` is not that one or is left
/// out because TQSL would refuse the contact with it (#730). Only ever in a file: loading it back
/// into Nexus puts the value in `MY_CNTY` again, so an export loses nothing.
pub const MY_CNTY_STORED_FIELD: &str = "APP_NEXUS_MY_CNTY";

/// The fields Nexus fills in itself and marks ([`mark_self_filled`]): the only names in a
/// [`SELF_FILLED_FIELD`] list the LoTW upload honours. The list rides files the operator imports,
/// so a name outside these strips nothing.
/// The four after the state are a "My station" profile's location: TQSL checks them against a
/// Station Location as it does the grid.
const SELF_FILLED_TAGS: [&str; 6] = [
    "MY_GRIDSQUARE",
    "MY_STATE",
    "MY_CNTY",
    "MY_CQ_ZONE",
    "MY_ITU_ZONE",
    "MY_IOTA",
];

/// The fields [`SELF_FILLED_FIELD`] names on this record.
pub fn self_filled(r: &QsoRecord) -> Vec<&str> {
    extra_value(r, SELF_FILLED_FIELD)
        .map(|v| {
            v.split(',')
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Rewrite the [`SELF_FILLED_FIELD`] list — sorted and deduplicated, and gone when empty.
fn set_self_filled(r: &mut QsoRecord, mut tags: Vec<String>) {
    tags.sort();
    tags.dedup();
    let value = (!tags.is_empty()).then(|| tags.join(","));
    set_extra(r, SELF_FILLED_FIELD, value);
}

/// Note that Nexus filled the field `tag` itself ([`SELF_FILLED_FIELD`]).
pub fn mark_self_filled(r: &mut QsoRecord, tag: &str) {
    let mut tags: Vec<String> = self_filled(r).into_iter().map(str::to_string).collect();
    tags.push(tag.to_string());
    set_self_filled(r, tags);
}

/// Take `tag` off the [`SELF_FILLED_FIELD`] list: it is the operator's value now.
fn unmark_self_filled(r: &mut QsoRecord, tag: &str) {
    let tags: Vec<String> = self_filled(r)
        .into_iter()
        .filter(|t| *t != tag)
        .map(str::to_string)
        .collect();
    set_self_filled(r, tags);
}

/// The own grid typed in the confirm-before-log popup, read as an edit (operator rulings,
/// 2026-10-27). `held` is the held contact with the typed grid already in `my_grid`, and `filled`
/// the contact as it was held. A grid that differs from the held one is the operator's: it loses
/// the [`SELF_FILLED_FIELD`] mark and goes to LoTW, as an edit in the Logbook editor makes it
/// ([`fields_set`]). One left as it was keeps the mark.
///
/// One exception, for a grid NEXUS filled in only (it carries the mark): a typed grid that is
/// just the start of it, in any case and with any spaces (EN52 over EN52ab), counts as left
/// alone, and the contact keeps the grid as filled in, so TQSL is never handed a shorter grid
/// than its Station Location. A held grid without the mark is the operator's own, and a
/// shortening of it is logged as typed.
pub fn settle_popup_my_grid(held: &mut QsoRecord, filled: &QsoRecord) {
    let norm = |g: &Option<String>| {
        g.as_deref().map(|g| {
            g.split_whitespace()
                .collect::<String>()
                .to_ascii_uppercase()
        })
    };
    let (typed, was) = (norm(&held.my_grid), norm(&filled.my_grid));
    let nexus_filled = self_filled(filled).contains(&"MY_GRIDSQUARE");
    if let (true, Some(typed), Some(was)) = (nexus_filled, &typed, &was) {
        if !typed.is_empty() && was.starts_with(typed.as_str()) {
            held.my_grid = filled.my_grid.clone();
        }
    }
    if norm(&held.my_grid) != was {
        unmark_self_filled(held, "MY_GRIDSQUARE");
    }
}

/// The record as the LoTW upload sends it: without the own-station fields Nexus filled in itself
/// ([`SELF_FILLED_FIELD`]), so TQSL signs it from the named Station Location exactly as it did
/// before Nexus filled them. Signing from the ADIF, see [`without_self_filled_grid`].
pub fn without_self_filled(r: &QsoRecord) -> QsoRecord {
    without_self_filled_of(r, &SELF_FILLED_TAGS)
}

/// The record as the LoTW upload sends it when TQSL signs from the location in the ADIF: only a
/// grid Nexus filled is taken out (the upload stamps the contact's own grid where it stamps the
/// live one), and every other own-station field Nexus filled (state, county, zones, IOTA) goes as
/// stored on the contact, as one the operator typed would.
pub fn without_self_filled_grid(r: &QsoRecord) -> QsoRecord {
    without_self_filled_of(r, &["MY_GRIDSQUARE"])
}

/// `r` without those of `tags` Nexus filled itself, and without the [`SELF_FILLED_FIELD`] list.
fn without_self_filled_of(r: &QsoRecord, tags: &[&str]) -> QsoRecord {
    let mut out = r.clone();
    for tag in self_filled(r) {
        if !tags.contains(&tag) {
            continue;
        }
        if tag == "MY_GRIDSQUARE" {
            out.my_grid = None;
        }
        set_extra(&mut out, tag, None);
    }
    set_extra(&mut out, SELF_FILLED_FIELD, None);
    out
}

/// Set (or with `None` remove) a passthrough field, keeping [`QsoRecord::extra`] in name order
/// as the parser and the store keep it.
pub(crate) fn set_extra(r: &mut QsoRecord, name: &str, value: Option<String>) {
    let at = r.extra.partition_point(|(k, _)| k.as_str() < name);
    let held = r.extra.get(at).is_some_and(|(k, _)| k == name);
    match (value, held) {
        (Some(v), true) => r.extra[at].1 = v,
        (Some(v), false) => r.extra.insert(at, (name.to_string(), v)),
        (None, true) => {
            r.extra.remove(at);
        }
        (None, false) => {}
    }
}

/// ★ THE one implementation of [`LogOp::SetFields`] (SPEC-2 v3 §4.6): set — or with `None`
/// remove — fields kept as written ([`QsoRecord::extra`]), each in its place in name order. A
/// field Nexus or a callbook filled in that the operator has now changed is theirs from then on,
/// as it is through an edit of its own box ([`edited`]).
pub(crate) fn fields_set(r: &mut QsoRecord, fields: &[(String, Option<String>)]) {
    let before = r.clone();
    for (tag, value) in fields {
        // Clearing an IOTA reference Nexus filled at log time (`FieldEdit::check`), the one
        // modelled field named here: its marks follow in `offer::unmark_edited`. Any other
        // reference stays.
        if tag == "IOTA" {
            if value.is_none() && offer::is_offer_held(r, "IOTA") {
                r.ota.iota = None;
            }
            continue;
        }
        set_extra(r, tag, value.clone());
        if SELF_FILLED_TAGS.contains(&tag.as_str())
            && extra_value(&before, tag) != extra_value(r, tag)
        {
            unmark_self_filled(r, tag);
        }
    }
    callbook::unmark_edited(&before, r);
    offer::unmark_edited(&before, r);
    offer::drop_stale_island(&before, r);
}

/// The contest provenance of one general-log row (§3).
///
/// ⭐ **`sent`/`rcvd` are PAIRS, not the contest log's `FieldValue` triples, and that
/// asymmetry is a decision rather than an oversight.** The general log does not score,
/// and a matched domain has no ADIF representation to round-trip through; the contest
/// log keeps the domain because it is the scoring and export surface.
///
/// Unlike [`QsoRecord`] this DOES derive `Default` — every field of it is genuinely
/// optional on a foreign import (a third-party log carrying only `CONTEST_ID` is a real
/// record, not a half-empty one), and the parser builds it field by field from whatever
/// the file happened to carry.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ContestFields {
    /// `APP_NEXUS_SESSION` — the session that owns the row. Empty on a foreign import.
    pub session: String,
    /// `CONTEST_ID` — the standard ADIF contest token ("ARRL-FIELD-DAY").
    pub contest_id: String,
    /// `STX` — the serial THIS row sent.
    pub stx: Option<u32>,
    /// `STX_STRING` — the sent exchange, for a contest whose exchange is not a serial.
    pub stx_string: Option<String>,
    /// `SRX` — the serial they sent me.
    pub srx: Option<u32>,
    /// `SRX_STRING` — the received exchange.
    pub srx_string: Option<String>,
    /// The row's `tx`, slot → raw (`APP_NEXUS_MYEX`; carrier: `contest::carrier`).
    pub sent: Vec<(String, String)>,
    /// The row's `rx`, slot → raw (`APP_NEXUS_EX`).
    pub rcvd: Vec<(String, String)>,
    /// ⭐ **The exchange's own STANDARD ADIF columns, `(tag, value)`, already
    /// directed** — `MY_ARRL_SECT` for the section I sent, `ARRL_SECT` for the one
    /// they sent (§2.1.1).
    ///
    /// **Resolved at merge time, not here, because a tag is a property of the
    /// EXCHANGE and this struct has no exchange.** `sent`/`rcvd` above are slot ids;
    /// nothing downstream can turn `SECTION` into the right one of two tags without
    /// the spec, so [`contest::adif::directed_columns`](crate::contest::directed_columns)
    /// does it where the spec is in hand and this carries the answer.
    ///
    /// ⚠️ **Deliberately not repopulated on read, and this is the honest shape rather
    /// than a gap.** These are ORDINARY ADIF columns: on re-import `STATE` lands in
    /// [`QsoRecord::state`] and `MY_ARRL_SECT` and friends land in
    /// [`QsoRecord::extra`], and a re-export writes each exactly once from there. A
    /// reader here would have to guess the tag vocabulary of an exchange the file does
    /// not carry, and would then emit the same column twice.
    pub adif: Vec<(String, String)>,
    /// `APP_NEXUS_QID` — `"<session>:<posid>:<seq>"`, the MERGE IDENTITY.
    ///
    /// ⭐ **The merge is idempotent only because this comes back on read.** The general
    /// log is re-read from `log.adi` at every restart, so "a row whose `qid` already
    /// appears is skipped" is true across restarts only when the parser repopulates it.
    /// A test that merges, drops the `Logbook`, re-reads and merges again is what
    /// proves the reader exists; the in-memory leg alone would pass with no reader at
    /// all.
    pub qid: String,
}

/// Per-channel INBOUND confirmation state — which source(s) actually confirmed
/// this QSO. The derived [`QsoRecord::confirmed`]/[`QsoRecord::award_confirmed`]
/// booleans stay for cheap consumption, but THIS is the truth they derive from:
/// collapsing to two bools was lossy (the writer used to re-emit a paper-card
/// confirmation as `LOTW_QSL_RCVD`, silently rewriting the operator's QSL
/// history on every save).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct QslRcvd {
    /// Paper/bureau/direct card (ADIF `QSL_RCVD`). Award-eligible.
    pub card: bool,
    /// Logbook of The World (ADIF `LOTW_QSL_RCVD`). Award-eligible.
    pub lotw: bool,
    /// eQSL.cc (ADIF `EQSL_QSL_RCVD`). NOT award-eligible for the ARRL's awards (DXCC, WAS); WAZ
    /// takes it from an Authenticity-Guaranteed member ([`EQSL_AG_FIELD`]).
    pub eqsl: bool,
    /// QRZ Logbook native confirmation (both ops have the QSO in their QRZ logs, ADIF
    /// `APP_QRZLOG_STATUS=C`). Like eQSL: it confirms the contact but is NOT award-eligible —
    /// keeping it out of `award()` is what stops a QRZ-only match inflating DXCC/WAS counts.
    pub qrz: bool,
}

impl QslRcvd {
    /// Any channel confirmed.
    pub fn any(self) -> bool {
        self.card || self.lotw || self.eqsl || self.qrz
    }

    /// Award-eligible (LoTW or paper — never eQSL or QRZ-native).
    pub fn award(self) -> bool {
        self.card || self.lotw
    }

    /// Monotonic per-source merge (confirmations only ever add).
    pub fn merge(&mut self, inc: QslRcvd) {
        self.card |= inc.card;
        self.lotw |= inc.lotw;
        self.eqsl |= inc.eqsl;
        self.qrz |= inc.qrz;
    }
}

/// How a paper/card QSL was sent (ADIF `QSL_SENT_VIA`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QslVia {
    /// Bureau (ADIF `B`).
    Bureau,
    /// Direct — mailed to the operator (ADIF `D`).
    Direct,
    /// Electronic (ADIF `E`).
    Electronic,
}

impl QslVia {
    /// The single-letter ADIF `QSL_SENT_VIA` code.
    pub fn code(self) -> &'static str {
        match self {
            QslVia::Bureau => "B",
            QslVia::Direct => "D",
            QslVia::Electronic => "E",
        }
    }

    /// Parse an ADIF `QSL_SENT_VIA` code (case-insensitive). `None` for anything
    /// outside the B/D/E subset the operator can pick.
    pub fn from_code(s: &str) -> Option<QslVia> {
        match s.trim().to_ascii_uppercase().as_str() {
            "B" => Some(QslVia::Bureau),
            "D" => Some(QslVia::Direct),
            "E" => Some(QslVia::Electronic),
            _ => None,
        }
    }
}

/// Operator-declared OUTBOUND QSL-request state: whether the operator has sent a
/// QSL card/request for this contact, how, and when. This is a *request*, NOT a
/// confirmation — it is operator-declared truth that NEVER sets `confirmed` /
/// `qsl_rcvd` (a request is not a card in hand). Round-trips via the standard ADIF
/// `QSL_SENT` / `QSL_SENT_VIA` / `QSLSDATE` fields, with the same legacy-absent
/// tolerance as [`QslRcvd`] (all fields missing ⇒ default, `sent == false`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct QslSent {
    /// A QSL was sent (ADIF `QSL_SENT` = `Y`). Operator-declared.
    pub sent: bool,
    /// How it was sent (ADIF `QSL_SENT_VIA`), when recorded.
    pub via: Option<QslVia>,
    /// Date sent, Unix seconds at UTC midnight (ADIF `QSLSDATE`, `YYYYMMDD`) — the
    /// field carries no time-of-day, so only the date round-trips.
    pub date_unix: Option<u64>,
    /// WHEN THE OPERATOR DELIBERATELY CLEARED THE SENT MARK (Unix seconds), if they did.
    ///
    /// The difference between "never sent" and "the operator un-sent this", which
    /// `sent == false` alone cannot express — and without the distinction there is no way to
    /// offer a clear at all: [`Self::merge`] is monotonic and ADIF carries `QSL_SENT`, so
    /// re-importing a log exported before the clear would silently restore the mark.
    ///
    /// An operator DECISION, deliberately not an absence. Only ever `Some` while
    /// `sent == false`: a genuine re-send retires it (see [`Logbook::mark_qsl_sent`]), which
    /// is what lets an operator clear a mistake and then mark a real card later.
    ///
    /// Rides ADIF as `APP_TEMPO_QSL_SENT_CLEARED` — an APP_ field, the same shape as the
    /// `APP_TEMPO_UL_*` upload stamps. It has to round-trip through OUR OWN log or the clear
    /// would survive only until the next restart; other loggers ignore APP_ fields, and a log
    /// written before this existed simply parses it as `None`, which is not a clear decision.
    pub cleared_unix: Option<u64>,
}

impl QslSent {
    /// Adopt another instance's outbound QSL-sent mark when we don't already hold one. The
    /// operator declared "I sent a card" on the other instance; sharing one log, that truth
    /// must survive this instance's full-file rewrite.
    ///
    /// STILL MONOTONIC — it never un-sends, and the guard below is unchanged. What it now
    /// also refuses is to RE-send what the operator deliberately un-sent
    /// ([`Self::cleared_unix`]), because ADIF carries `QSL_SENT` and a log exported before a
    /// clear would otherwise walk the mark straight back in on the next import. Note the
    /// asymmetry, which is the whole design: a stale import still cannot downgrade a genuine
    /// sent mark (that case never reaches this branch), and a record that never held a mark
    /// still adopts one.
    ///
    /// The clear is beaten only by an incoming mark that is genuinely NEWER than it — a card
    /// really posted after the correction. An incoming mark with no `QSLSDATE` at all cannot
    /// prove that, so it loses: the operator ruling is that their deliberate act outranks an
    /// import, and an undated one is exactly the stale re-import this exists to stop.
    pub fn merge(&mut self, other: &QslSent) {
        if !self.sent && other.sent {
            if let Some(cleared) = self.cleared_unix {
                if other.date_unix.is_none_or(|sent| sent <= cleared) {
                    return;
                }
            }
            *self = *other;
        }
    }
}

/// Parks/Summits On The Air tags on a contact: your activation (`my_*`) and/or the
/// activator you worked (hunter side). `program` is "POTA"/"SOTA"; `reference` is the
/// park/summit id (e.g. "K-1234" / "W7A/MN-001"). All-`None` = an ordinary contact.
///
/// Also carries the worked station's IOTA island-group ref — a separate award kept here
/// as a sibling on-the-air location reference (IOTA is the original "On The Air" program),
/// in its own field so a single QSO can be both a POTA park AND an island.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ota {
    pub my_program: Option<String>,
    pub my_ref: Option<String>,
    pub their_program: Option<String>,
    pub their_ref: Option<String>,
    /// IOTA island-group reference of the worked station (ADIF `IOTA`, e.g. "NA-001").
    pub iota: Option<String>,
}

/// One activation present in the log: YOUR reference, the UTC day it ran on, and the callsign it
/// was worked under — plus how many contacts fell in it.
///
/// The triple is deliberate. POTA's unit of credit is a park on a Zulu day, and its submission
/// filename (`callsign@parkNumber-activationDate.adi`) names exactly these three things, so an
/// activator who already has the triple has the file. See [`Logbook::activations`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoggedActivation {
    /// Program tag from `MY_SIG` ("POTA" / "SOTA"), uppercased. `None` only for a record that
    /// carried a reference with no program — the export names such a file plainly rather than
    /// claiming a program nobody wrote down.
    pub program: Option<String>,
    /// Your park/summit reference, uppercased ("US-1234").
    pub reference: String,
    /// 00:00:00 UTC of the activation day, Unix seconds.
    pub day_start_unix: u64,
    /// The same day as `YYYY-MM-DD`, for display (the POTA filename wants it without dashes).
    pub date: String,
    /// The callsign worked under — `STATION_CALLSIGN`, else `OPERATOR`, uppercased. `None` when
    /// the records carry neither.
    pub callsign: Option<String>,
    /// Contacts in this activation as POTA counts them — distinct by [`hot::pota_key`], the
    /// activation strip's rule, so a dupe adds nothing (the file still holds it). POTA needs ten
    /// for it to count, which is why the number is carried rather than left for the operator to
    /// discover after uploading.
    pub qsos: usize,
}

/// 00:00:00 UTC of the day containing `unix`.
fn day_start(unix: u64) -> u64 {
    unix - unix % 86_400
}

/// The references one record activates, uppercased and trimmed.
///
/// Normally exactly one: `MY_SIG_INFO` is a single ADIF value and [`Logbook`] stores it as a
/// single `Option<String>`, so a two-fer — one QSO made at a site where two park boundaries
/// overlap, which POTA permits and credits as two separate logs — has **no first-class
/// representation here**. Splitting on comma/semicolon is the one thing that keeps such a record
/// submittable at all: an operator who types both references into the park field gets two
/// activations and two files, each carrying only its own reference. It costs nothing on the
/// ordinary record, because a real park reference never contains either separator.
fn my_refs(r: &QsoRecord) -> Vec<String> {
    r.ota
        .my_ref
        .as_deref()
        .unwrap_or("")
        .split([',', ';'])
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .collect()
}

/// The callsign a record was worked under: the station call given over the air, else the
/// individual operator's. POTA's own required field is "STATION_CALLSIGN or OPERATOR"
/// (docs.pota.app/docs/activator_reference/ADIF_for_POTA_reference.html, read 2026-09-09), and
/// that is the precedence — a club activation signs the club call, and the whole group's
/// contacts belong in ONE file under it, not one file per operator.
pub(crate) fn worked_under(r: &QsoRecord) -> Option<String> {
    r.station_callsign
        .as_deref()
        .or(r.operator.as_deref())
        .map(|c| c.trim().to_ascii_uppercase())
        .filter(|c| !c.is_empty())
}

/// Outbound upload outcome for one source (e.g. LoTW via TQSL).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadOutcome {
    /// Dispatched (signed+sent), but not yet confirmed on file (no per-QSO ack).
    Pending,
    /// Confirmed on file at the service (e.g. echoed back in a LoTW download).
    Accepted,
    /// The service reports it was already uploaded (benign).
    Duplicate,
    /// The upload bounced (bad record / server rejection) — fix and re-send.
    Rejected,
    /// Credentials/cert/station-location rejected — re-authenticate, then re-send.
    AuthFail,
}

impl UploadOutcome {
    /// Lowercase wire/ADIF tag.
    pub fn code(self) -> &'static str {
        match self {
            UploadOutcome::Pending => "pending",
            UploadOutcome::Accepted => "accepted",
            UploadOutcome::Duplicate => "duplicate",
            UploadOutcome::Rejected => "rejected",
            UploadOutcome::AuthFail => "authfail",
        }
    }
    pub fn from_code(s: &str) -> Option<UploadOutcome> {
        Some(match s {
            "pending" => UploadOutcome::Pending,
            "accepted" => UploadOutcome::Accepted,
            "duplicate" => UploadOutcome::Duplicate,
            "rejected" => UploadOutcome::Rejected,
            "authfail" => UploadOutcome::AuthFail,
            _ => return None,
        })
    }
    /// Is this terminal "already sent" (excluded from the re-upload batch)?
    /// `Rejected`/`AuthFail` are re-sendable; the rest are not.
    pub fn is_sent(self) -> bool {
        matches!(
            self,
            UploadOutcome::Pending | UploadOutcome::Accepted | UploadOutcome::Duplicate
        )
    }
}

/// WHY an upload ended as it did — one of **Nexus's own** classes, never the service's prose.
///
/// # ⛔ THE RULE: A PERSISTED DETAIL IS TEXT NEXUS WROTE
///
/// This rides `log.adi` as the tail of an `APP_TEMPO_UL_*` field, and `log.adi` is the source
/// of every export built on [`adif_record`] — the TQSL-signed LoTW batch, the per-QSO eQSL
/// upload, the range and operator exports. A string here is therefore not a local status
/// cache like `conn-health.json`: it is **signed with the operator's callsign certificate and
/// uploaded to ARRL**, and it cannot be recalled.
///
/// The field used to hold QRZ's `REASON` and ClubLog's response body verbatim, passed through
/// `crate::lotw_upload::sanitize_detail` — which is a TQSL *path* redactor and knows nothing
/// about credentials. Both services echo the failing request back, and the request carries
/// the API key. That is `conn-health.json`'s lesson one sink over and far worse: the server
/// picks the encoding, so no scrub has a last move.
///
/// So the wire carries a **class**, not prose. [`Self::code`] is a short stable token;
/// [`Self::sentence`] is the operator-facing English, generated here — which also means
/// re-wording a sentence never orphans a stamp already on disk. Anything else in the field
/// (a key a 1.x build wrote, a hand edit) fails [`Self::from_code`] and is dropped **when the
/// record is read**, before any export can quote it.
///
/// The service's own words are not lost, only un-persisted: every push site hands them to the
/// connection log and to the operator's toast, and both die with the session.
///
/// ⚠️ That last sentence was FALSE for LoTW when these classes landed, and [`Self::Unclassified`]
/// tells the operator in so many words to go and read the connection log. `lotw_upload_batch`
/// was the one stamp producer with no `conn_log` call, so a TQSL failure's actual wording
/// existed only in the toast of the run that produced it. It has one now — the lesson being
/// that a class that sends someone somewhere to look is only as good as what is written there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadDetail {
    /// The service turned the stored credential down.
    Credentials,
    /// TQSL has no usable Callsign Certificate for this call. Split from [`Self::Credentials`]
    /// because the fix is not a Nexus setting at all: the operator requests or renews the
    /// certificate at ARRL and loads the `.p12` into TQSL.
    CallsignCertificate,
    /// TQSL could not use the Station Location the batch asked it to sign with. The other
    /// half of the old single "credentials" class, and the fix is the opposite end: create or
    /// rename the location in TQSL, or point Settings at one that exists.
    StationLocation,
    /// The service took the request and refused THIS record.
    RecordRefused,
    /// TQSL signed part of the batch and dropped the rest, without saying which.
    BatchPartlySigned,
    /// It failed, and the answer carried nothing this build can classify.
    Unclassified,
    /// Not a failure: the operator declared these already uploaded through another tool.
    OperatorDeclared,
    /// eQSL holds no account under this login for the contact's date. Split from
    /// [`Self::Credentials`] because the login matched: what does not cover the contact is the
    /// date range of the operator's eQSL account, and that is fixed at eqsl.cc, not in Settings.
    AccountDates,
    /// eQSL could not tell which of the operator's accounts the contact belongs to: the QTH
    /// Nickname is missing (two of the call's accounts cover the contact's date) or matches none
    /// of them. The fix is the nickname in Settings, spelled as eQSL's My Profile page spells it.
    QthNickname,
    /// Not a failure (#163): a satellite contact the one-click LoTW fix corrected — its uplink
    /// filled in — and has not sent yet. Owed to LoTW, so Upload to LoTW sends it; the Logbook
    /// shows it as its own state, and "why isn't this confirmed?" says so, never "bounced".
    Resend,
}

impl UploadDetail {
    /// Every class, for exhaustive walks (the round-trip and allow-list tests).
    pub const ALL: [UploadDetail; 10] = [
        UploadDetail::Credentials,
        UploadDetail::CallsignCertificate,
        UploadDetail::StationLocation,
        UploadDetail::RecordRefused,
        UploadDetail::BatchPartlySigned,
        UploadDetail::Unclassified,
        UploadDetail::OperatorDeclared,
        UploadDetail::AccountDates,
        UploadDetail::QthNickname,
        UploadDetail::Resend,
    ];

    /// The token written to ADIF. Short and stable — the sentences may be re-worded, the
    /// codes may not, or every stamp already on disk loses its reason.
    pub fn code(self) -> &'static str {
        match self {
            UploadDetail::Credentials => "credentials",
            UploadDetail::CallsignCertificate => "cert",
            UploadDetail::StationLocation => "station-location",
            UploadDetail::RecordRefused => "record",
            UploadDetail::BatchPartlySigned => "partial",
            UploadDetail::Unclassified => "unclassified",
            UploadDetail::OperatorDeclared => "declared",
            UploadDetail::AccountDates => "account-dates",
            UploadDetail::QthNickname => "qth-nickname",
            UploadDetail::Resend => "resend",
        }
    }

    /// Read a token back. `None` for anything this build did not write — which is the whole
    /// point: it is the filter that cleans a `log.adi` poisoned by an earlier build.
    pub fn from_code(s: &str) -> Option<UploadDetail> {
        UploadDetail::ALL.into_iter().find(|d| d.code() == s)
    }

    /// The operator-facing sentence. Nexus's own words, in the connector panel's voice.
    pub fn sentence(self) -> &'static str {
        match self {
            UploadDetail::Credentials => {
                "The service turned the stored credentials down — fix them in Settings ▸ \
                 Uploads and lookups ▸ Confirmations, then upload again."
            }
            UploadDetail::CallsignCertificate => {
                "TQSL has no usable Callsign Certificate for this callsign — request or renew \
                 one at lotw.arrl.org and load the .p12 into TQSL, then upload again."
            }
            UploadDetail::StationLocation => {
                "TQSL could not use the Station Location this upload asked for — create it in \
                 TQSL, or set the name of one you already have in Settings ▸ \
                 Uploads and lookups ▸ Confirmations ▸ LoTW."
            }
            UploadDetail::RecordRefused => {
                "The service took the request and refused this record — fix the QSO, then \
                 upload again."
            }
            UploadDetail::BatchPartlySigned => {
                "TQSL signed part of the batch and dropped the rest without saying which — \
                 upload again to offer them all (LoTW ignores the duplicates)."
            }
            UploadDetail::Unclassified => {
                "The upload failed in a way Nexus could not classify. The service's own \
                 wording was in that session's connection log."
            }
            UploadDetail::OperatorDeclared => {
                "Marked as already uploaded through another tool — by you, or by the log \
                 this record was imported from."
            }
            UploadDetail::AccountDates => {
                "This contact's date is outside the dates of your eQSL account, so eQSL did \
                 not take it. Your password is fine. Check the account's dates under My Profile \
                 at eqsl.cc, then upload again."
            }
            UploadDetail::QthNickname => {
                "The QTH Nickname is missing or matches none of your eQSL accounts, so eQSL \
                 could not tell where this contact belongs. Enter it in Settings exactly as My \
                 Profile at eqsl.cc spells it, capitals included, then upload again."
            }
            UploadDetail::Resend => {
                "Corrected for LoTW (its satellite uplink filled in) and not sent yet — Upload \
                 to LoTW sends it."
            }
        }
    }
}

/// One source's last upload status.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadStatus {
    pub outcome: UploadOutcome,
    pub when_unix: i64,
    /// WHY, as a class Nexus chose — never the service's own text. See [`UploadDetail`]:
    /// this field is exported inside the TQSL-signed LoTW batch.
    pub detail: Option<UploadDetail>,
}

/// One connector's last real outcome, read back off the persisted per-QSO stamps.
/// All-`None` = this connector has never been exercised, which is NOT the same as
/// healthy — the panel must show it as unverified rather than green.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SourceHealth {
    pub last_success_unix: Option<i64>,
    pub last_failure_unix: Option<i64>,
    /// WHY the failure above happened, as one of Nexus's own classes — see [`UploadDetail`].
    pub last_failure_detail: Option<UploadDetail>,
}

/// [`Logbook::upload_health`] for the four connectors that leave a per-QSO stamp.
/// HRDLog.net and Cloudlog are not here: they have no `UploadState` field, so their
/// health is session-only and lives in the orchestration layer.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UploadHealth {
    pub lotw: SourceHealth,
    pub eqsl: SourceHealth,
    pub qrz: SourceHealth,
    pub clublog: SourceHealth,
}

impl UploadHealth {
    /// Fold one contact's stamps in — [`Logbook::upload_health`]'s step, taken in log order.
    /// Its own function so a pass that reads the log a row at a time (a read of the store)
    /// runs the same rule; of two failures at one instant the first in the log names the why.
    pub fn add(&mut self, r: &QsoRecord) {
        for (src, status) in [
            (&mut self.lotw, &r.upload.lotw),
            (&mut self.eqsl, &r.upload.eqsl),
            (&mut self.qrz, &r.upload.qrz),
            (&mut self.clublog, &r.upload.clublog),
        ] {
            // `when_unix == 0` is not a date. The ADIF reader synthesises an
            // `Accepted` stamp for any imported record carrying `LOTW_QSL_SENT=Y`
            // (or `EQSL_QSL_SENT=Y`), with no time to give it — counting those would tell every operator with
            // an imported legacy log that their last LoTW upload was 1 Jan 1970.
            let Some(s) = status.as_ref().filter(|s| s.when_unix > 0) else {
                continue;
            };
            if s.outcome.is_sent() {
                // `Duplicate` counts as a success on purpose: the service telling us
                // it already has the QSO proves both the credentials and the record.
                if src.last_success_unix.is_none_or(|w| s.when_unix > w) {
                    src.last_success_unix = Some(s.when_unix);
                }
            } else if src.last_failure_unix.is_none_or(|w| s.when_unix > w) {
                src.last_failure_unix = Some(s.when_unix);
                src.last_failure_detail = s.detail;
            }
        }
    }
}

/// When a contact's LoTW upload is awaiting the echo (`Pending`), the contact's time — what
/// [`Logbook::oldest_pending_lotw_date`] takes the least of. `None` for any other contact.
pub fn lotw_pending_since(r: &QsoRecord) -> Option<u64> {
    matches!(
        r.upload.lotw.as_ref().map(|s| s.outcome),
        Some(UploadOutcome::Pending)
    )
    .then_some(r.when_unix)
}

/// A contact time as the UTC `YYYY-MM-DD` an own-QSO pull is bounded by — see
/// [`Logbook::oldest_pending_lotw_date`].
pub fn lotw_pull_date(unix: u64) -> String {
    let (y, m, d, ..) = datetime_utc(unix);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Per-source outbound upload state. Absent (`None`) = never attempted.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UploadState {
    pub lotw: Option<UploadStatus>,
    pub eqsl: Option<UploadStatus>,
    pub qrz: Option<UploadStatus>,
    pub clublog: Option<UploadStatus>,
}

impl UploadState {
    /// Merge another copy of this record's upload state in, per source: keep whichever status
    /// is more recent (higher `when_unix`); the latest attempt is the current truth. This is
    /// what keeps two instances sharing one log from losing an upload stamp to the other's
    /// full-file rewrite — and lets the second instance see "already sent" so it doesn't
    /// re-upload the same QSO.
    pub fn merge_recent(&mut self, other: &UploadState) {
        fn pick(a: &mut Option<UploadStatus>, b: &Option<UploadStatus>) {
            if let Some(bs) = b {
                if a.as_ref().is_none_or(|as_| bs.when_unix > as_.when_unix) {
                    *a = Some(bs.clone());
                }
            }
        }
        pick(&mut self.lotw, &other.lotw);
        pick(&mut self.eqsl, &other.eqsl);
        pick(&mut self.qrz, &other.qrz);
        pick(&mut self.clublog, &other.clublog);
    }
}

/// A record as the log stores it, readable as a [`QsoRecord`] and writable in place: the shape
/// the merges in [`crate::reconcile`] work on. The log keeps each record behind an `Arc`, so a
/// [`LogSnapshot`] can share it; [`StoredRecord::write`] copies a record first only while a
/// snapshot still holds it (`Arc::make_mut`). A plain `QsoRecord` is the same thing unshared,
/// which is what those functions' own tests hand them.
pub trait StoredRecord: std::borrow::Borrow<QsoRecord> + From<QsoRecord> {
    /// The record, for writing.
    fn write(&mut self) -> &mut QsoRecord;
}
impl StoredRecord for QsoRecord {
    fn write(&mut self) -> &mut QsoRecord {
        self
    }
}
impl StoredRecord for Arc<QsoRecord> {
    fn write(&mut self) -> &mut QsoRecord {
        Arc::make_mut(self)
    }
}

/// The log at one revision, as [`Logbook::snapshot`] hands it out.
#[derive(Debug, Clone)]
pub struct LogSnapshot {
    /// The [`Logbook::revision`] these records are the log at.
    pub revision: u64,
    pub records: Vec<Arc<QsoRecord>>,
}

/// The logbook's files in its data folder — see [`Logbook::data_files`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LogFiles {
    /// Plain files, safe to copy byte for byte: the log, its anchor, the pre-conversion copy
    /// and the backup ring. Absolute paths, and only ones that exist.
    pub files: Vec<PathBuf>,
    /// The SQLite store, if there is one. Copied only through SQLite, never byte for byte.
    pub database: Option<PathBuf>,
}

/// What a save that may be called off did ([`Logbook::save_text`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Saved {
    /// The file was replaced: its stamp as [`Logbook::save`] returns it — (mtime, length) of the
    /// new file, statted before the rename.
    Replaced(Option<(std::time::SystemTime, u64)>),
    /// Called off the moment before the rename: the file was left as it was.
    CalledOff,
}

/// An in-memory logbook backed by an ADIF file.
#[derive(Debug, Clone, Default)]
pub struct Logbook {
    records: Records,
    /// Mints the ids of the rows this log creates.
    minter: Minter,
}

pub mod callbook;
pub mod canonical;
pub mod cleanup;
pub mod dedup;
mod edit;
mod file_end;
pub mod history;
pub mod hot;
mod id;
pub mod import;
pub mod io_fence;
pub mod logfile;
pub mod migrate;
pub mod mirror;
pub mod noted;
pub mod offer;
#[cfg(test)]
mod one_row_tests;
mod op;
pub mod path_stamp;
#[cfg(test)]
mod plain_export_tests;
pub mod query;
pub mod reader;
mod records;
pub mod share;
pub mod share_ops;
pub mod share_wire;
pub mod sqlite;
pub mod waiting;
pub mod writer;
pub use edit::{edited_state, FieldEdit, OtaEdit, QsoEdit};
pub use id::{Minter, RecordId};
pub use op::{Effects, LogOp, RowAfter, UploadService};
use records::Records;
pub use records::{OpClass, Watermarks};

impl Logbook {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn records(&self) -> &[Arc<QsoRecord>] {
        &self.records
    }
    /// The log as it stands: its revision and a copy of the POINTERS to its records, O(n) in
    /// pointer copies with no record cloned. Take it under whatever lock guards the log, release
    /// the lock, then iterate, serialise or fold it at leisure: a later write copies the record
    /// it touches instead of changing the one the snapshot holds.
    pub fn snapshot(&self) -> LogSnapshot {
        LogSnapshot {
            revision: self.revision(),
            records: self.records.to_vec(),
        }
    }
    /// Identity for a consistent, chunked immutable read. Compare with Arc::ptr_eq
    /// after each chunk and before returning; a changed token means retry the read.
    pub fn read_token(&self) -> std::sync::Arc<()> {
        self.records.read_token()
    }
    /// The log's revision. It moves on every change to the records, and no two different
    /// states of any log in this process share one, so a result derived from the records can
    /// be cached against it and can never outlive the records it describes. It stays below
    /// 2^53, so it survives a round trip through a JS number (see `logbook::records`).
    pub fn revision(&self) -> u64 {
        self.records.marks().revision
    }
    /// Whether every change since this log stood at `revision` was an append ([`Self::add`],
    /// or an import that only added rows): the records it held then are, unchanged and in the
    /// same order, the first records it holds now. An edit, delete, clear, merge, reconcile or
    /// stamp is a rewrite and answers false from then on, as does a revision this log never
    /// held after its last rewrite.
    pub fn appended_only_since(&self, revision: u64) -> bool {
        self.records.marks().appended_only_since(revision)
    }
    /// Mutable access to the records under the [`OpClass`] the caller vouches for — the
    /// narrower the class, the more derived state survives the write. Write a record through
    /// [`StoredRecord::write`], which copies it first if a snapshot still holds it.
    pub fn records_mut(&mut self, class: OpClass) -> &mut [Arc<QsoRecord>] {
        self.records.write_as(class)
    }

    /// The revision at which each kind of change last happened — see [`OpClass`] for which
    /// class moves which. A cache keyed on one of these survives every change that cannot
    /// affect it.
    ///
    /// [`Self::content_rev`] is the one [`Self::appended_only_since`] reads; it is exposed in
    /// its own right so the five can be stored together ([`Self::marks`]), which is what lets a
    /// watermark be durable alongside the rows it describes.
    pub fn content_rev(&self) -> u64 {
        self.records.marks().content_rev
    }
    pub fn index_rev(&self) -> u64 {
        self.records.marks().index_rev
    }
    pub fn key_rev(&self) -> u64 {
        self.records.marks().key_rev
    }
    pub fn shape_rev(&self) -> u64 {
        self.records.marks().shape_rev
    }
    /// All five watermarks as they stand, together — what the store writes beside the rows
    /// ([`sqlite::LogDb::apply`]), and what the station keeps as the log's (SPEC-2 v3 C19).
    pub fn marks(&self) -> Watermarks {
        self.records.marks()
    }
    pub fn len(&self) -> usize {
        self.records.len()
    }
    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }

    /// Add a record in memory, and return its id: the one it carries, or one minted now.
    pub fn add(&mut self, mut rec: QsoRecord) -> RecordId {
        let id = *rec.id.get_or_insert_with(|| self.minter.mint());
        self.records.push(rec);
        id
    }

    /// The station's position id, which the ids this log mints from now on carry (see
    /// [`RecordId`]); 0 until the profile has one.
    pub fn set_posid(&mut self, posid: u32) {
        self.minter.set_posid(posid);
    }

    /// Replace the human-entered fields of the record at `index` with an edit's — [`edited`] on
    /// the row there: a test's handle on the one implementation, which the log itself reaches by
    /// id through [`Logbook::apply`]. Returns false if `index` is out of range.
    #[cfg(test)]
    pub(crate) fn update_record(&mut self, index: usize, rec: QsoRecord) -> bool {
        let Some(old) = self.records.get(index) else {
            return false;
        };
        let now = edited(old, rec);
        self.records.write_as(OpClass::Key)[index] = Arc::new(now);
        true
    }

    /// Record — or withdraw — the operator's QSL-sent declaration on the record at `index`
    /// ([`qsl_sent_marked`] on the row there): a test's handle on the one implementation, which the
    /// log itself reaches by id through [`Logbook::apply`]. Returns false if `index` is out of
    /// range.
    #[cfg(test)]
    pub(crate) fn mark_qsl_sent(
        &mut self,
        index: usize,
        via: Option<QslVia>,
        date_unix: u64,
    ) -> bool {
        match self.records.write_as(OpClass::Stamp).get_mut(index) {
            Some(rec) => {
                qsl_sent_marked(Arc::make_mut(rec), via, date_unix);
                true
            }
            None => false,
        }
    }

    /// Record whether a paper card arrived for the record at `index` ([`qsl_card_marked`] on the
    /// row there): a test's handle on the one implementation, which the log itself reaches by id
    /// through [`Logbook::apply`]. Returns false if `index` is out of range.
    #[cfg(test)]
    pub(crate) fn mark_qsl_card(&mut self, index: usize, received: bool, date_unix: u64) -> bool {
        match self.records.write_as(OpClass::Upgrade).get_mut(index) {
            Some(rec) => {
                qsl_card_marked(Arc::make_mut(rec), received, date_unix);
                true
            }
            None => false,
        }
    }

    /// Set — or remove — the satellite tag on the record at `index` ([`sat_tagged`] on the row
    /// there): a test's handle on the one implementation, which the log itself reaches by id
    /// through [`Logbook::apply`]. Returns false when `index` names no row, and when the name is
    /// blank.
    #[cfg(test)]
    pub(crate) fn set_sat_tag(&mut self, index: usize, sat_name: Option<&str>) -> bool {
        let Some(row) = self.records.get(index) else {
            return false;
        };
        let mut rec = QsoRecord::clone(row);
        if !sat_tagged(&mut rec, sat_name) {
            return false;
        }
        self.records.write_as(OpClass::Key)[index] = Arc::new(rec);
        true
    }

    /// Remove the record at `index` (a mis-logged contact). Returns false if out of
    /// range. NOTE: this shifts the indices of all later records — callers that hold
    /// indices must reload after a delete.
    ///
    /// A test's handle: the log itself removes a contact by id, through [`Logbook::apply`] — a
    /// position names a row only for as long as nothing moves.
    #[cfg(test)]
    pub(crate) fn delete(&mut self, index: usize) -> bool {
        if index < self.records.len() {
            self.records.write_as(OpClass::Structural).remove(index);
            true
        } else {
            false
        }
    }

    /// Remove EVERY record (the operator-confirmed "purge log" action). Returns the
    /// number removed. Persist with [`save`](Self::save) to truncate the ADIF file
    /// to an empty (header-only) log.
    pub fn clear(&mut self) -> usize {
        let n = self.records.len();
        self.records.write_as(OpClass::Structural).clear();
        n
    }

    /// Merge external ADIF `text` into the log: ADD the contacts it has that we
    /// lack (deduped by call+band+mode+exact time) and monotonically UPGRADE the
    /// ones we already hold from the row that restates them. Returns the
    /// newly-added records (so the caller can persist exactly those), the count
    /// deduped, and the count of held records the import actually changed.
    ///
    /// # Why a dupe is not a discard
    ///
    /// "Already present" answers *don't log this contact twice* — it never meant
    /// *throw away what this row knows about the one we have*. It did: a dupe was
    /// dropped whole, taking its `QSL_RCVD`, its `CREDIT_GRANTED` and the
    /// STATE/COUNTRY detail with it. That is exactly the shape a LoTW download
    /// has (it restates contacts you already logged, and the confirmation rides
    /// on those rows), so importing one over a master log left an operator's
    /// award-eligible confirmations at 3% of his QSOs — worked counts perfect,
    /// confirmed counts empty, every award wrong at once. The upgrade uses the
    /// same [`crate::reconcile`] merge the sync path uses, which only ever ADDS:
    /// a re-import can never un-confirm or un-credit anything.
    pub fn import_adif(&mut self, text: &str) -> (Vec<QsoRecord>, usize, usize) {
        self.import_adif_with(text, |_| {})
    }

    /// [`Self::import_adif`], with `prepare` run on each NEW record before it joins the log —
    /// the way to fill a derived field (the country, from the call) on an imported row. Filled
    /// after the row has joined, it is an in-place write: the whole import then counts as a
    /// rewrite (see [`Self::revision`]) instead of an append.
    ///
    /// `prepare` must not change what identifies a record (call, band, mode, start time): the
    /// dedup key is taken before it runs.
    ///
    /// eQSL's InBox is cards, not a log, and is imported as Sync eQSL merges it
    /// ([`Self::import_eqsl_inbox`]).
    pub fn import_adif_with(
        &mut self,
        text: &str,
        prepare: impl FnMut(&mut QsoRecord),
    ) -> (Vec<QsoRecord>, usize, usize) {
        self.import_adif_as(text, prepare, true, &|_| false)
    }

    /// [`Self::import_adif`], adding no row `stale` names — for a caller that knows which rows of
    /// the file are this log's own as they stood before it changed them: a contact since corrected
    /// or deleted here, which would come back as a new one. It is asked only of a row the log
    /// holds no contact for; one it holds is brought up to date all the same.
    pub fn import_adif_except(
        &mut self,
        text: &str,
        stale: &dyn Fn(&QsoRecord) -> bool,
    ) -> (Vec<QsoRecord>, usize, usize) {
        self.import_adif_as(text, |_| {}, true, stale)
    }

    /// [`Self::import_adif`] with "Import new only": a contact the log already holds is counted
    /// as a duplicate and left exactly as it is — nothing it restates is merged in.
    pub fn import_adif_new_only(&mut self, text: &str) -> (Vec<QsoRecord>, usize, usize) {
        self.import_adif_as(text, |_| {}, false, &|_| false)
    }

    /// The import, upgrading a held contact from the row restating it only when `upgrade`, and
    /// adding none of the rows `stale` names.
    fn import_adif_as(
        &mut self,
        text: &str,
        mut prepare: impl FnMut(&mut QsoRecord),
        upgrade: bool,
        stale: &dyn Fn(&QsoRecord) -> bool,
    ) -> (Vec<QsoRecord>, usize, usize) {
        if crate::eqsl::is_eqsl_adif(text) {
            return self.import_eqsl_inbox(text, upgrade);
        }
        // Held records by dedup identity → index, so a dupe can be upgraded in
        // place and not merely counted. First index wins (log order), matching
        // the oldest-first consume order `reconcile` uses for repeated keys.
        let mut held: std::collections::HashMap<DedupKey, usize> =
            std::collections::HashMap::with_capacity(self.records.len());
        for (i, r) in self.records.iter().enumerate() {
            held.entry(dedup_key(r)).or_insert(i);
        }
        // …then under the other bands a row is known by ([`known_bands`], #163): the BAND of a
        // row whose BAND_RX is parked, the transmit band of a mapped cross-band one. In a pass of
        // their own, so a row's own key always wins over another row's twin.
        for (i, r) in self.records.iter().enumerate() {
            for k in twin_keys(r) {
                held.entry(k).or_insert(i);
            }
        }
        let mut held_ids: std::collections::HashSet<RecordId> =
            self.records.iter().filter_map(|r| r.id).collect();
        let mut added = Vec::new();
        let mut skipped = 0usize;
        let mut merged = 0usize;
        // Counters the import doesn't report; `apply_match` tallies into it.
        let mut tally = crate::reconcile::ReconcileSummary::default();
        for rec in parse_adif(text) {
            // LEGACY-MODE BRIDGE: rows this file imported under an earlier build
            // read MODE only, so a WSJT-X "MODE=MFSK + SUBMODE=FT4" row is stored
            // as "MFSK" — while the same source row now parses as "FT4". Without
            // this probe, re-importing an already-imported file would double-log
            // every FT4/Q65/FST4/FST4W row. The stored MFSK copy stays as-is;
            // the incoming promoted twin counts as the duplicate it is. fldigi's
            // "MODE=PSK + SUBMODE=PSK31" is the same story, with PSK as the parent.
            let legacy_parent = if promoted_submode(&rec.mode).is_some() {
                Some("MFSK")
            } else {
                psk_submode(&rec.mode).map(|_| "PSK")
            };
            let legacy_twin = legacy_parent.map(|parent| {
                let mut k = dedup_key(&rec);
                k.2 = parent.to_string();
                k
            });
            let key = dedup_key(&rec);
            let twins = twin_keys(&rec);
            let hit = legacy_twin
                .and_then(|t| held.get(&t).copied())
                .or_else(|| held.get(&key).copied())
                // The incoming row by every other band it is known by too: the same contact
                // whichever side carries the parked BAND_RX, or the mapped cross-band pair.
                .or_else(|| twins.iter().find_map(|t| held.get(t).copied()));
            match hit {
                Some(_) if !upgrade => skipped += 1,
                Some(i) => {
                    skipped += 1;
                    // Compare the whole record, not the summary counters: the
                    // enrichment a confirmation row carries (STATE, COUNTRY) is a
                    // real change the tallies don't name, and the caller has to
                    // persist it.
                    //
                    // Upgraded as a COPY, written back only when it changed: a write
                    // into the records marks the log rewritten (see `revision`), and a
                    // re-import of rows the log already holds changes nothing, so it
                    // must stay an append-only change.
                    let mut upgraded = QsoRecord::clone(&self.records[i]);
                    crate::reconcile::apply_match(&mut upgraded, &rec, &mut tally);
                    if upgraded != *self.records[i] {
                        self.records[i] = Arc::new(upgraded);
                        merged += 1;
                    }
                }
                None if stale(&rec) => skipped += 1,
                None => {
                    let mut rec = rec;
                    // A row keeps the id it brings (a Nexus export, re-imported) unless the log
                    // already holds that id; otherwise this log mints one.
                    let id = match rec.id {
                        Some(id) if !held_ids.contains(&id) => id,
                        _ => self.minter.mint(),
                    };
                    held_ids.insert(id);
                    rec.id = Some(id);
                    prepare(&mut rec);
                    for k in twins {
                        held.entry(k).or_insert(self.records.len());
                    }
                    held.insert(key, self.records.len());
                    added.push(rec.clone());
                    self.records.push(rec);
                }
            }
        }
        (added, skipped, merged)
    }

    /// Import of eQSL's InBox, downloaded by hand at eqsl.cc: what Sync eQSL makes of the same
    /// download. The file is known as the sync knows its download
    /// ([`crate::eqsl::is_eqsl_adif`]: its header names eQSL's DownloadInBox as the program that
    /// wrote it, and it does not open like a page); an ADIF any other program wrote, whatever its
    /// rows hold, is a log and imports as one.
    ///
    /// Each row is a card: the SENDER's record of a contact with the operator, at the sender's
    /// time and with the sender's sent mark. Imported as a log, a card missed its contact's second
    /// and came in as a second contact with that mark on it, and a card for a contact the log
    /// lacks came in as a QSO the operator never logged. Here the rows are read as the sync reads
    /// them ([`report_rows`]) and merged as it merges them ([`crate::reconcile::reconcile`]): a card
    /// confirms the contact it pairs with, and adds none.
    ///
    /// `skipped` counts the cards that paired (each restates a contact the log holds), `merged`
    /// the contacts they changed. A contact is written back only when it changed, as the import's
    /// own upgrades are. Without `upgrade` ("Import new only") nothing is written: an InBox adds
    /// no contact, so it leaves every contact as it is and only counts the cards that pair.
    fn import_eqsl_inbox(&mut self, text: &str, upgrade: bool) -> (Vec<QsoRecord>, usize, usize) {
        let mut upgraded: Vec<Arc<QsoRecord>> = self.records.to_vec();
        let summary = crate::reconcile::reconcile(&mut upgraded[..], &report_rows(text));
        let mut merged = 0;
        if upgrade {
            for (i, row) in upgraded.into_iter().enumerate() {
                if !Arc::ptr_eq(&row, &self.records[i]) && *row != *self.records[i] {
                    self.records[i] = row;
                    merged += 1;
                }
            }
        }
        (Vec::new(), summary.matched, merged)
    }

    /// Reconcile the on-disk copy of this log back into memory — the two-instance-safe recovery.
    /// Unlike [`import_adif`] (additive only: it ADDS unseen records but never touches an
    /// existing one), this both ADDS the records disk has that memory lacks (another instance's
    /// appends) AND monotonically UPGRADES shared records' confirmation / credit / upload /
    /// QSL-sent state from disk. That makes the shared log a monotonic union: before this
    /// instance rewrites the whole file, it has folded in whatever the other instance wrote, so
    /// a confirmation or upload stamp is never clobbered. Call before any full-file `save`.
    ///
    /// Matched on EXACT identity (call / band / mode-class / the exact contact second),
    /// not on the report matcher's UTC-day key: these rows are our own `save()` output,
    /// so both sides carry the same timestamp, and the day key mis-paired two contacts
    /// with one station inside a day — see [`crate::reconcile::merge_own_disk`].
    pub fn reconcile_disk(&mut self, text: &str) {
        let _ = self.reconcile_disk_except(text, &|_| false);
    }

    /// [`Self::reconcile_disk`], leaving out every row of the file whose id `skip` names — for
    /// a caller that knows which rows of the file are this log's own and stale: rows it held
    /// that the log has since changed or deleted, which are not another instance's news (the
    /// 1.13 path's station while `logfile`'s lane still owes the file a change). Returns the ids
    /// of every row the file holds, left out or not.
    pub fn reconcile_disk_except(
        &mut self,
        text: &str,
        skip: &dyn Fn(RecordId) -> bool,
    ) -> std::collections::HashSet<RecordId> {
        // The ids a load of this file would give its rows: their own, or provisional from
        // their text, so two instances reading one file agree on every row's id.
        let mut rows = parse_adif_spans(text);
        id::settle_file_ids(rows.iter_mut().map(|(r, span)| (&mut r.id, *span)));
        let ids = rows.iter().filter_map(|(r, _)| r.id).collect();
        let incoming = rows
            .into_iter()
            .map(|(r, _)| r)
            .filter(|r| r.id.is_none_or(|id| !skip(id)))
            .collect();
        let before = self.records.len();
        crate::reconcile::merge_own_disk(&mut *self.records, incoming);
        self.settle_new_ids(before);
        ids
    }

    /// Give every row from `from` on an id no other row holds: the one it arrived with if that
    /// is free, a minted one otherwise. For the rows a merge appended.
    fn settle_new_ids(&mut self, from: usize) {
        let mut held: std::collections::HashSet<RecordId> =
            self.records[..from].iter().filter_map(|r| r.id).collect();
        let mut needs = Vec::new();
        for (i, r) in self.records.iter().enumerate().skip(from) {
            match r.id {
                Some(id) if held.insert(id) => {}
                _ => needs.push(i),
            }
        }
        for i in needs {
            let id = self.minter.mint();
            Arc::make_mut(&mut self.records[i]).id = Some(id);
        }
    }

    /// Stamp park/summit references from an external OTA log (pota.app hunter or
    /// activator ADIF) onto MATCHING existing QSOs — the safe half of OTA pull-back.
    /// Never creates records (reviewed adds are a separate feature, per the
    /// anti-abuse rule) and never overwrites a ref already present. A row matches a
    /// local QSO on callsign + band + same UTC time within ±30 min (or the same UTC
    /// day when either side lacks a real time — some exports carry date only).
    /// Returns `(stamped, already_had, unmatched)`.
    pub fn stamp_ota_refs(&mut self, text: &str) -> (usize, usize, usize) {
        const WINDOW_SECS: u64 = 30 * 60;
        let mut stamped = 0usize;
        let mut already = 0usize;
        let mut unmatched = 0usize;
        for row in parse_adif(text) {
            let has_refs = row.ota.their_ref.is_some() || row.ota.my_ref.is_some();
            if !has_refs {
                continue; // nothing to stamp from this row
            }
            let row_day = row.when_unix / 86_400;
            let hit = self.records.iter_mut().find(|q| {
                if !q.call.eq_ignore_ascii_case(&row.call) {
                    return false;
                }
                if !q.band.eq_ignore_ascii_case(&row.band) {
                    return false;
                }
                // Date-only exports carry no time of day — `time_known` is the
                // explicit truth now (a REAL 00:00:00 QSO no longer reads as
                // date-only, which the old midnight-modulo heuristic got wrong).
                let row_timed = row.time_known;
                let q_timed = q.time_known;
                if row_timed && q_timed {
                    q.when_unix.abs_diff(row.when_unix) <= WINDOW_SECS
                } else {
                    q.when_unix / 86_400 == row_day
                }
            });
            match hit {
                Some(q) => {
                    let theirs = q.ota.their_ref.is_none() && row.ota.their_ref.is_some();
                    let mine = q.ota.my_ref.is_none() && row.ota.my_ref.is_some();
                    if theirs || mine {
                        // Written only when something is stamped: a write copies a record a
                        // snapshot still holds.
                        let q = Arc::make_mut(q);
                        if theirs {
                            q.ota.their_program = row.ota.their_program.clone();
                            q.ota.their_ref = row.ota.their_ref.clone();
                        }
                        if mine {
                            q.ota.my_program = row.ota.my_program.clone();
                            q.ota.my_ref = row.ota.my_ref.clone();
                        }
                        stamped += 1;
                    } else {
                        already += 1;
                    }
                }
                None => unmatched += 1,
            }
        }
        (stamped, already, unmatched)
    }

    /// True if `call` appears anywhere in the log (worked on any band).
    /// The set of every worked callsign (uppercased), built in one O(n) pass. For a caller
    /// that tests MANY stations against the log at once — the roster snapshot — this turns an
    /// O(roster × log) sweep of [`worked_before`](Self::worked_before) into O(log + roster):
    /// build the set once, then O(1) membership per station. Rebuilt on each call from the
    /// live records, so there is no cached index to desync with edits/deletes/imports. This is
    /// the fix for the waterfall stall: `snapshot()` ran the multiplicative sweep under the
    /// engine mutex that the waterfall's spectrum fetch also needs.
    pub fn worked_call_set(&self) -> std::collections::HashSet<String> {
        note_log_sweep();
        self.records
            .iter()
            .map(|r| r.call.to_ascii_uppercase())
            .collect()
    }

    /// The worked-before index at BAND granularity, one sweep: `(CALL, BAND)` pairs, both
    /// uppercased — beside [`Self::worked_call_set`] for the same single-sweep reason (a
    /// per-row `worked_before_band` under the engine mutex is the waterfall stall).
    ///
    /// `fold_mode`: when set, the pair becomes `(CALL, BAND·MODE)` — WSJT-X's optional
    /// "highlight by mode" scope (its `HighlightByMode`, default off), where working a station
    /// on 40m FT8 does NOT mark them B4 for 40m phone. The raw uppercased ADIF mode is the
    /// key, exactly as WSJT-X compares its own mode strings.
    pub fn worked_band_set(&self, fold_mode: bool) -> std::collections::HashSet<(String, String)> {
        note_log_sweep();
        self.records
            .iter()
            .map(|r| {
                let band = if fold_mode {
                    format!(
                        "{}\u{1}{}",
                        r.band.to_ascii_uppercase(),
                        r.mode.to_ascii_uppercase()
                    )
                } else {
                    r.band.to_ascii_uppercase()
                };
                (r.call.to_ascii_uppercase(), band)
            })
            .collect()
    }

    /// The lookup key [`Self::worked_band_set`] stores for (`band`, `mode`) under `fold_mode`.
    pub fn band_key(band: &str, mode: &str, fold_mode: bool) -> String {
        if fold_mode {
            format!(
                "{}\u{1}{}",
                band.to_ascii_uppercase(),
                mode.to_ascii_uppercase()
            )
        } else {
            band.to_ascii_uppercase()
        }
    }

    /// ⭐ **The session-scoped B4 sweep (§3.1) — the general log's half of a contest's
    /// dupe index.**
    ///
    /// Today's [`worked_call_set`](Self::worked_call_set) and
    /// [`worked_band_set`](Self::worked_band_set) sweep every record ever logged with
    /// no time bound. During a contest that answers the wrong question and suppresses
    /// legitimate contacts: a station worked at last year's Field Day is not a dupe
    /// this year. This one is bounded at `cutoff` (the session start) and keyed by the
    /// ruleset's own [`DupeRule`](crate::contest::DupeRule), so the caller can union it
    /// with the contest log's index and get one key shape rather than two.
    ///
    /// ⚠️ **A fixed key shape could not be unioned with a ruleset-chosen one, and that
    /// is why this takes the rule rather than a `fold_mode` flag.** `worked_band_set`
    /// returns `(CALL, BAND)`; under a ruleset with `by_band: false` the contest half
    /// keys on the call alone while the general half stays band-scoped, so the same
    /// station on a second band reads as new and the DUPE badge under-reports. Same
    /// builder, both halves.
    ///
    /// **ONE sweep**, counted once by the `LOG_SWEEPS` instrument — the number that
    /// moved the waterfall stall. The per-record dereference of the contest box is
    /// inside this sweep, not another one.
    pub fn worked_keys_since(&self, cutoff: u64, rule: &crate::contest::DupeRule) -> WorkedSince {
        note_log_sweep();
        let mut out = WorkedSince::default();
        for r in self.records.iter().filter(|r| r.when_unix >= cutoff) {
            out.worked_this_session
                .insert(r.call.trim().to_ascii_uppercase());
            let (rcvd, sent) = match r.contest.as_deref() {
                Some(c) => (c.rcvd.as_slice(), c.sent.as_slice()),
                // An ordinary contact carries no exchange at all. It still keys
                // exactly under a rule that names no exchange slot — which is Field
                // Day's rule, and the reason this is not a QSO-party-only path.
                None => (&[][..], &[][..]),
            };
            if let Some(k) = rule.key_of_pairs(
                &r.call,
                &r.band,
                crate::contest::mode_class(&r.mode),
                // ⚠️ TERRESTRIAL, because a general-log record cannot name a bird the
                // contest key would recognise: `SAT_NAME` is the LoTW designator
                // ("SO-50") and the contest row's identity is the catalogue name
                // ("SAUDISAT 1C (SO-50)"). Keying a satellite record under its band
                // instead leaves it out of the exact set for a ruleset that lists a bird
                // as a separate band — the §3.1 direction again: this is the ADVISORY
                rcvd,
                sent,
                // half, and the refusal that matters is the contest log's own.
                crate::contest::SatKey::default(),
            ) {
                out.exact.insert(k);
            }
        }
        out
    }

    pub fn worked_before(&self, call: &str) -> bool {
        note_log_sweep();
        self.records
            .iter()
            .any(|r| r.call.eq_ignore_ascii_case(call))
    }

    /// True if `call` was worked on `band` (band-specific dupe check).
    pub fn worked_before_band(&self, call: &str, band: &str) -> bool {
        note_log_sweep();
        self.records
            .iter()
            .any(|r| r.call.eq_ignore_ascii_case(call) && r.band.eq_ignore_ascii_case(band))
    }

    /// Load from an ADIF file. Missing/unreadable file → empty log.
    ///
    /// # Data-loss guard
    ///
    /// [`parse_adif`] drops any record it cannot assemble — a block with no `CALL`, and, more
    /// dangerously, a run of records after a malformed `<NAME:len>` length prefix desyncs the
    /// scan. Every [`save`](Self::save) then rewrites the WHOLE file from the parsed records, so
    /// a lossy load followed by any save **permanently truncates the file on disk**. The parse
    /// bug that drops the records is fixed at the source, but a parser can never promise it
    /// understands every third-party ADIF dialect, so this is the backstop: the FIRST time this
    /// build loads a non-empty log, the raw bytes are copied verbatim to a sibling `.bak` that
    /// is never overwritten. Whatever the parser did, the original survives.
    ///
    /// # Why this reads BYTES, not a String (the Greek-Windows report, 2026-08)
    ///
    /// `read_to_string` fails on a file that is not valid UTF-8 — and a `log.adi` written by a
    /// Greek/German/French Windows logger holds CP1253/CP1252 bytes in `NAME`, `QTH` and
    /// `COMMENT` routinely. `unwrap_or_default()` turned that `Err` into `""`: the logbook
    /// loaded as EMPTY, [`backup_once`](Self::backup_once) skipped (an empty body has nothing
    /// to lose), and the next [`save`](Self::save) rewrote the file from zero records. The
    /// operator's whole log, gone, with no copy — the single worst failure this module can
    /// have. So: read bytes, convert with [`String::from_utf8_lossy`], and never fail a load
    /// over an encoding.
    ///
    /// The conversion is lossy on purpose and it is bounded: the ADIF structure is ASCII, so
    /// every RECORD survives. Only the offending field's text degrades — `<NAME:7>` counts
    /// BYTES, and each bad byte widens to a 3-byte `U+FFFD`, so the length prefix now
    /// under-runs the value and the field reads back short or empty. The parser resyncs at the
    /// next `<` (which can never appear inside a UTF-8 multi-byte sequence), so the desync
    /// cannot spill into the following record. Losing the spelling of a name is a paper cut;
    /// losing the QSO is not. The anchor `.bak` keeps the original bytes either way, so nothing
    /// is destroyed.
    ///
    /// # The one-time clean (round 6)
    ///
    /// A stamp tail no build of this file could have written is dropped from the BYTES here,
    /// before the anchor is taken and before the parser runs — see [`scrub_upload_stamps`] for
    /// what it is, and why the parse-time filter alone left the exposure open. On a log that
    /// has none (every log this build has ever saved) this costs one pass over bytes already in
    /// memory. The copies beside the log are swept whenever one has CHANGED since the last sweep
    /// ([`Self::sweep_backups_if_changed`], gated on a `stat`-cheap `.scrubbed` manifest); an
    /// unchanged install opens with no write and without reading the ring.
    pub fn load(path: &Path) -> Self {
        let bytes = std::fs::read(path).unwrap_or_default();
        let clean = scrub_upload_stamps(&bytes);
        // The anchor FIRST, and from the CLEANEST bytes we have, because it is the copy that
        // survives whatever happens next. On a clean log `clean` is `None` and `bytes` are
        // already clean; on a poisoned one the anchor is taken from the scrubbed bytes.
        Self::backup_once(path, clean.as_deref().unwrap_or(&bytes));
        // Sweep the copies beside the log — the anchor and the ring — of any service stamp,
        // reading a copy's CONTENTS only when it has changed since the last sweep. A copy can be
        // poisoned while the log is already clean (an upgrade that cleaned `log.adi` on a save but
        // never swept the copies), and a poisoned copy can also ARRIVE later (a restore, a profile
        // sync, a laptop migration), so the sweep is driven by "has anything changed", answered by
        // `stat` — the ordinary launch does NOT read the ring (the 2026-08 launch-cost ruling).
        Self::sweep_backups_if_changed(path);
        // The log itself, once per poisoned log: rewrite it clean, atomically.
        if let Some(clean) = &clean {
            Self::scrub_log_in_place(path, bytes.len(), clean);
        }
        // Every row leaves here with an id: its own if it carries one no earlier row holds, a
        // provisional one from its own text otherwise (see `id`). Assigning writes nothing.
        let text = String::from_utf8_lossy(clean.as_deref().unwrap_or(&bytes));
        let mut rows = parse_adif_spans(&text);
        let nonces = id::settle_file_ids(rows.iter_mut().map(|(r, span)| (&mut r.id, *span)));
        Self {
            records: rows.into_iter().map(|(r, _)| r).collect::<Vec<_>>().into(),
            minter: Minter::new(0, &nonces),
        }
    }

    /// The log as the STORE holds it — `records` as [`sqlite::LogDb::load_all`] hands them back,
    /// in the order they were stored, each carrying the id it was stored under. Nothing is
    /// settled or re-derived: an id in the store is the row's identity, full stop.
    ///
    /// The minter draws a nonce no minted row here already carries, exactly as [`Self::load`]
    /// steers clear of the ones in a file, so a row minted this session can never take the id
    /// of one minted in an earlier one.
    pub fn from_store(records: Vec<QsoRecord>) -> Self {
        let nonces: std::collections::HashSet<u64> = records
            .iter()
            .filter_map(|r| match r.id {
                Some(RecordId::Minted { nonce, .. }) => Some(nonce),
                _ => None,
            })
            .collect();
        Self {
            records: records.into(),
            minter: Minter::new(0, &nonces),
        }
    }

    /// Replace every row with `rows` — the log re-read from the store after ANOTHER process
    /// changed it — keeping this log's minter. The rows are a new state of the log: every
    /// watermark moves, so every cache built on the old rows rebuilds. Keeping the minter is
    /// the point: its sequence has already handed out ids this session, and a fresh one could
    /// hand them out again.
    pub fn replace_rows(&mut self, rows: Vec<Arc<QsoRecord>>) {
        *self.records.write_as(OpClass::Structural) = rows;
    }

    /// Preserve the raw log bytes verbatim, exactly once, before any save can rewrite the file.
    /// Never overwrites an existing `.bak` (the earliest copy is the most complete — saves only
    /// ever shrink the file), and never fails the load: a backup that can't be written is logged
    /// and ignored, because refusing to open the logbook would be a worse failure than a missing
    /// safety copy.
    ///
    /// Takes BYTES, and every test here is on bytes: gating on a decoded `&str` is what made a
    /// non-UTF-8 log look empty and skip its own backup (see [`load`](Self::load)).
    fn backup_once(path: &Path, bytes: &[u8]) {
        // Protect only a file that actually carries records. The body is whatever follows
        // `<EOH>` (the whole file when there is no header) — never less than `parse_adif`
        // reads, so a file the parser has something to read in is always copied (see
        // `body_after_eoh`). A missing file (read → empty) and a header-only log both have an
        // empty body and skip.
        // "Empty" is ASCII whitespace only: a byte that is not valid UTF-8 is not whitespace,
        // it is content, and it is the case that must NOT skip.
        let body = body_after_eoh(bytes);
        if body.iter().all(|b| b.is_ascii_whitespace()) {
            return;
        }
        let bak = path.with_extension("adi.bak");
        if bak.exists() {
            return; // earliest = most complete; do not clobber with a later (possibly truncated) file
        }
        if let Err(e) = replace_private(&bak, bytes) {
            eprintln!("tempo: could not back up logbook to {}: {e}", bak.display());
        }
    }

    /// Sweep the safety copies beside `path` — the anchor and every snapshot in the ring — of any
    /// service stamp, but read a copy's CONTENTS only when it has CHANGED since the last sweep. A
    /// changed copy that holds a stamp comes back owner-only (see [`replace_private`]); a copy with
    /// nothing to change is not touched.
    ///
    /// ## Why not the one-time `.scrubbed` marker (round 8 F2/F3)
    /// Round 7 gated the sweep on a marker that, once written, made it one-shot. That trusted the
    /// marker's mere EXISTENCE and left two holes: a poisoned copy RESTORED after the marker (a
    /// backup restore, a profile sync, a laptop migration) was never swept, and a stale, empty, or
    /// foreign marker synced in from another machine suppressed the very first sweep. The anchor is
    /// "written once and never touched again", so a copy the sweep skips keeps the operator's key at
    /// rest forever.
    ///
    /// ## The signal is "has this copy changed", answered by `stat`
    /// The `.scrubbed` marker is now a small MANIFEST: one line per copy this build last confirmed
    /// clean, recording that copy's `(size, mtime)`. On load we `stat` each copy (metadata only —
    /// never the multi-MB bytes) and read+scrub only the copies whose `(size, mtime)` is absent from
    /// the manifest or does not match it. So an ordinary launch reads the tiny manifest and stats a
    /// handful of files and stops there (the 2026-08 launch-cost ruling holds); a copy that is new,
    /// restored, or synced in is simply not the signature we recorded and IS swept (F2/F3 both
    /// close, because the manifest is trusted only for the EXACT bytes it describes, never for its
    /// existence). A copy with a future or coarse mtime is recorded with that exact value and
    /// matches itself next launch, so it does not force a re-read every time.
    ///
    /// A copy that fails to rewrite (a read-only `backups/`) is left OUT of the manifest, so it —
    /// and only it — is retried next load; the copies that DID clean are recorded and not re-read.
    /// The residual is a local attacker who can write BOTH a poisoned copy AND a manifest naming
    /// that copy's exact `(size, mtime)` as clean — but such an attacker already holds the plaintext
    /// and needs no bypass. (A poisoned copy is LONGER than its clean form, so a manifest that
    /// records the clean size never matches a poisoned copy by accident.)
    fn sweep_backups_if_changed(path: &Path) {
        let marker = path.with_extension("adi.scrubbed");
        let copies = Self::backup_copy_paths(path);
        let recorded = read_scrub_manifest(&marker);

        // Fast path — metadata only. A copy is "known clean" iff its `(size, mtime)` is EXACTLY
        // what the last sweep recorded for it; a copy we cannot even `stat` is not a trigger.
        let changed = copies.iter().any(|c| match file_sig(c) {
            Some(sig) => recorded.get(&file_name_key(c)) != Some(&sig),
            None => false,
        });
        if !changed {
            return; // nothing new since the last sweep — the ordinary launch pays only stats
        }

        // Something changed: scrub the copies whose signature does not match, carry the matching
        // ones forward untouched, and rewrite the manifest with what is confirmed clean this pass.
        let mut next: BTreeMap<String, (u64, u128)> = BTreeMap::new();
        for c in &copies {
            let name = file_name_key(c);
            let Some(sig) = file_sig(c) else { continue };
            if recorded.get(&name) == Some(&sig) {
                next.insert(name, sig); // unchanged & already clean — no read
                continue;
            }
            let Ok(bytes) = std::fs::read(c) else {
                continue; // unreadable -> left unrecorded -> retried next load
            };
            match scrub_upload_stamps(&bytes) {
                Some(clean) => match replace_private(c, &clean) {
                    // Record the POST-sweep signature so the clean copy matches next launch.
                    Ok(()) => {
                        if let Some(s) = file_sig(c) {
                            next.insert(name, s);
                        }
                    }
                    Err(e) => eprintln!("tempo: could not clean {}: {e}", c.display()),
                },
                // Already clean — record it so it is not re-read on the next launch.
                None => {
                    next.insert(name, sig);
                }
            }
        }
        write_scrub_manifest(&marker, &next);
    }

    /// Every file in the data folder that belongs to the logbook at `path`, and that exists — the
    /// ONE list of them, so a caller that carries the log somewhere else (the data-folder move)
    /// carries exactly what this module writes and cannot fall behind it the way a second,
    /// hand-kept list did (it knew `log.adi` and nothing else: the anchor, the pre-conversion
    /// copy, the ring and the database all stayed behind).
    ///
    /// Two kinds, because they must be copied differently:
    /// - [`LogFiles::files`] — plain files, safe to copy byte for byte: the log, the anchor,
    ///   the pre-conversion copy and the ring snapshots.
    /// - [`LogFiles::database`] — the SQLite store. ⛔ NEVER byte-copied: a committed contact
    ///   can live in its `-wal` until a checkpoint, and a file-by-file copy of a database
    ///   another connection is writing is not a consistent picture of it. It is copied through
    ///   SQLite ([`sqlite::copy_database`]), which folds the WAL in, so its `-wal` and `-shm`
    ///   are deliberately in neither list.
    pub fn data_files(path: &Path) -> LogFiles {
        let mut files = Vec::new();
        if path.is_file() {
            files.push(path.to_path_buf());
        }
        files.extend(Self::backup_copy_paths(path));
        let db = migrate::database_path(path);
        LogFiles {
            files,
            database: db.is_file().then_some(db),
        }
    }

    /// Sweep the safety copies beside the log at `path` of any service stamp, reading a copy
    /// only when it has changed since the last sweep — what [`Self::load`] does on every launch.
    /// Exposed for the store's open, which no longer loads `log.adi` at all: a poisoned copy
    /// that ARRIVES (a restore, a profile sync) must still be swept, and the ordinary launch
    /// still pays only a `stat` per copy.
    pub fn sweep_safety_copies(path: &Path) {
        Self::sweep_backups_if_changed(path);
    }

    /// The safety copies beside `path` that currently EXIST — the `.bak` anchor and every dated
    /// snapshot in the ring. Ordering does not matter here (each copy carries its own signature);
    /// the ring is enumerated by the same stem-prefixed listing the rest of the module uses, so a
    /// folder holding two logs keeps two independent sets.
    fn backup_copy_paths(path: &Path) -> Vec<PathBuf> {
        let mut copies = Vec::new();
        let bak = path.with_extension("adi.bak");
        if bak.exists() {
            copies.push(bak);
        }
        // The pre-conversion copy ([`migrate`]) lives beside the log and is NEVER rotated, so
        // nothing else will ever revisit it. A pre-1.11 log can carry a service's echoed API
        // key, and an unswept copy of one keeps that key at rest for as long as the operator
        // keeps the file — which is the point of the file, forever. Named from the one
        // function that owns the name, so the two cannot drift apart.
        let pre_sqlite = migrate::pre_sqlite_path(path);
        if pre_sqlite.exists() {
            copies.push(pre_sqlite);
        }
        if let Some(parent) = path.parent() {
            let dir = parent.join("backups");
            let stem = path
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "log".to_string());
            copies.extend(
                Self::snapshot_names(&dir, &stem)
                    .into_iter()
                    .map(|n| dir.join(n)),
            );
        }
        copies
    }

    /// Rewrite `log.adi` itself from the cleaned bytes, atomically, keeping whatever mode the
    /// operator's other tools gave it — the log is a file they point other loggers at, and
    /// tightening it is not this fix's business.
    ///
    /// **This is the one write [`load`](Self::load) does beyond the anchor, and it happens
    /// once per poisoned log, ever.** Leaving it to the next [`save`](Self::save) is not
    /// equivalent: `save` is rare (a merge, a mark-all), `append` is the common path, and
    /// until the file is rewritten every snapshot taken from it starts out poisoned again.
    ///
    /// Refuses if the file changed length between the read and now: another instance appends
    /// to this same log in place, and a rewrite from stale bytes would drop the record it
    /// just wrote. Records are never empty, so an append always moves the length. Backing off
    /// costs nothing — the file is still the poisoned one, so the next load tries again.
    fn scrub_log_in_place(path: &Path, read_len: usize, clean: &[u8]) {
        let Ok(meta) = std::fs::metadata(path) else {
            return;
        };
        if meta.len() != read_len as u64 {
            return;
        }
        let tmp = path.with_extension(format!("adi.{}.scrub", std::process::id()));
        // fsync before the rename, for the reason spelled out in `save_at`: this replaces the
        // whole log, so a rename that outruns its own data costs every QSO in the file.
        let done = write_sync(&tmp, clean)
            .and_then(|()| std::fs::set_permissions(&tmp, meta.permissions()))
            .and_then(|()| std::fs::rename(&tmp, path));
        if let Err(e) = done {
            let _ = std::fs::remove_file(&tmp);
            eprintln!("tempo: could not clean {}: {e}", path.display());
            return;
        }
        sync_parent_dir(path);
    }

    /// Take a dated snapshot of the log **as it is on disk right now**, into a `backups/`
    /// folder beside it, and rotate the folder back inside its bounds. Called from
    /// [`save`](Self::save) with the byte length the save is ABOUT to write.
    ///
    /// Everything here is best-effort: every failure path returns quietly, because a backup
    /// that cannot be written must never stop the operator saving their log.
    ///
    /// # When a snapshot is taken
    ///
    /// - **Unconditionally, before a save that SHRINKS the file.** This is the valuable one:
    ///   shrinking is precisely the failure that lost the operator's oldest QSOs (see
    ///   `a_lossy_load_then_save_cannot_destroy_the_original`), and a calendar rule would sail
    ///   straight past it — the truncating save usually lands on a day that already has its
    ///   snapshot.
    /// - **Otherwise at most once per UTC calendar day**, at the first qualifying save of that
    ///   day, and only when the bytes actually differ from the newest snapshot we hold.
    ///
    /// ## Why BYTES are the shrink signal, not record count
    ///
    /// Record count would be the more direct statement of "QSOs disappeared", but it is not
    /// honestly available here: we hold the new count in memory, and the OLD count could only
    /// come from re-parsing the file on disk — on **every save**, of a log that reaches tens of
    /// thousands of QSOs, and through the very parser whose lossiness is the hazard we are
    /// insuring against. Byte length comes from one `stat`, costs nothing, and is independent
    /// of the parser. It is also strictly wider: every dropped record shrinks the file (records
    /// are never empty), and it additionally catches field-level loss that leaves the count
    /// alone. The cost is the occasional false positive — a benign edit that shortens a
    /// COMMENT — which spends one snapshot out of a bounded ring.
    ///
    /// # The three bounds
    ///
    /// `keep` most recent snapshots, a byte ceiling over the folder — `total_cap` of the larger
    /// of the file being replaced and the one replacing it (see [`backup_total_cap`]) — and the
    /// one-per-day rule that limits how fast the ring can turn over. Oldest go first. The
    /// ANCHOR is not in this folder at all — it is `log.adi.bak`, beside the log — so "the
    /// anchor is never eligible for rotation" holds by construction rather than by a check
    /// someone could delete.
    fn snapshot_before_save(
        path: &Path,
        new_len: u64,
        now_unix: u64,
        keep: usize,
        total_cap: &dyn Fn(u64) -> u64,
    ) {
        // No file yet (first ever save) or an empty one: nothing to preserve.
        let Ok(meta) = std::fs::metadata(path) else {
            return;
        };
        let cur_len = meta.len();
        if cur_len == 0 {
            return;
        }
        let shrinking = new_len < cur_len;

        let dir = match path.parent() {
            Some(p) => p.join("backups"),
            None => return,
        };
        // Snapshot names are prefixed with the LOG's own stem, so a folder holding two logs
        // keeps two independent rings — and so rotation can never reach a file it did not
        // write.
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "log".to_string());
        let (y, mo, d, h, mi, s) = datetime_utc(now_unix);
        let day = format!("{y:04}{mo:02}{d:02}");

        let mut snaps = Self::snapshot_names(&dir, &stem);
        if !shrinking {
            // One per calendar day…
            let today = format!("{stem}-{day}-");
            if snaps.iter().any(|n| n.starts_with(&today)) {
                return;
            }
            // …and only if the log has actually changed since the newest one we hold.
            // Length first (a `stat` each); only equal lengths pay for a byte compare, and
            // this whole branch runs at most once a day.
            if let Some(newest) = snaps.last() {
                if same_file_contents(path, &dir.join(newest)) {
                    return;
                }
            }
        }

        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let name = if shrinking {
            // A distinct suffix so the operator can see WHICH copy was taken because the log
            // was about to get smaller — that is the one they will want.
            format!("{stem}-{day}-{h:02}{mi:02}{s:02}-shrink.adi")
        } else {
            format!("{stem}-{day}-{h:02}{mi:02}{s:02}.adi")
        };
        // Read + rewrite rather than `fs::copy`, for two reasons that are one reason. A copy
        // carries the LOG's mode across, and a logbook backup has no reader but its owner;
        // and a copy of a file `scrub_log_in_place` had to back off from would put a
        // pre-1.11 stamp tail into a brand-new snapshot.
        let Ok(body) = std::fs::read(path) else {
            return;
        };
        let scrubbed = scrub_upload_stamps(&body);
        if replace_private(&dir.join(&name), scrubbed.as_deref().unwrap_or(&body)).is_err() {
            return;
        }
        snaps.push(name);
        // The LARGER of the two: a purge shrinks the log to nothing, and a ceiling taken from
        // the new length would then evict the very copies of the log it shrank from.
        Self::rotate_snapshots(&dir, snaps, keep, total_cap(cur_len.max(new_len)));
    }

    /// The snapshot file names in `dir` for the log named `stem`, oldest first. The name
    /// carries `YYYYMMDD-HHMMSS`, so lexicographic order IS chronological order — deliberately
    /// not mtime, which a copy tool or a restore can rewrite.
    fn snapshot_names(dir: &Path, stem: &str) -> Vec<String> {
        let prefix = format!("{stem}-");
        let mut names: Vec<String> = match std::fs::read_dir(dir) {
            Ok(rd) => rd
                .flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.starts_with(&prefix) && n.ends_with(".adi"))
                .collect(),
            Err(_) => Vec::new(),
        };
        names.sort();
        names
    }

    /// Drop the oldest snapshots until the folder is inside BOTH bounds. Best-effort.
    fn rotate_snapshots(dir: &Path, snaps: Vec<String>, keep: usize, total_cap: u64) {
        let mut live: Vec<(String, u64)> = snaps
            .into_iter()
            .map(|n| {
                let len = std::fs::metadata(dir.join(&n))
                    .map(|m| m.len())
                    .unwrap_or(0);
                (n, len)
            })
            .collect();
        let drop_oldest = |live: &mut Vec<(String, u64)>| {
            let (name, _) = live.remove(0);
            let _ = std::fs::remove_file(dir.join(name));
        };
        while live.len() > keep {
            drop_oldest(&mut live);
        }
        // The newest snapshot is never dropped, even if it ALONE exceeds the ceiling:
        // deleting the copy we just took to satisfy a disk-space rule would be strictly
        // worse than being over it, and the operator would have no snapshot at all.
        while live.len() > 1 && live.iter().map(|(_, n)| n).sum::<u64>() > total_cap {
            drop_oldest(&mut live);
        }
    }

    /// Append one record to the ADIF file (creating it with a header if new).
    /// Keeps the in-memory copy in sync — call after [`Logbook::add`].
    pub fn append(path: &Path, rec: &QsoRecord) -> std::io::Result<()> {
        Self::append_impl(path, rec, false).map(drop)
    }

    /// Retain the exact appended file for a later sync. Callers must release
    /// station/engine locks before waiting for storage. A failed append or sync
    /// may have written bytes; never automatically repeat the append.
    pub fn append_for_sync(path: &Path, rec: &QsoRecord) -> std::io::Result<LogAppendReceipt> {
        Self::append_impl(path, rec, true)
    }

    /// [`Self::append_for_sync`] to a file that is there: one that has just gone, its share
    /// unmounted, is an error and never made anew. `text` is the record, or what is left to write
    /// of it, with what the file needs before it ([`file_end`]).
    pub(crate) fn append_to_existing(
        path: &Path,
        text: &[u8],
    ) -> std::io::Result<LogAppendReceipt> {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new().append(true).open(path)?;
        file.write_all(text)?;
        Ok(LogAppendReceipt {
            inner: Receipt::File { file, parent: None },
        })
    }

    fn append_impl(
        path: &Path,
        rec: &QsoRecord,
        receipt: bool,
    ) -> std::io::Result<LogAppendReceipt> {
        use std::io::Write;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let new = !path.exists();
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)?;
        if new {
            file.write_all(adif_header().as_bytes())?;
        }
        // The operator's OWN log as it leaves Nexus: everything they typed, private note
        // included, and not the path Nexus graded ([`Audience::OwnFile`]).
        file.write_all(adif_record_own_file(rec).as_bytes())?;
        let mut parent = None;
        #[cfg(unix)]
        if receipt && new {
            if let Some(dir) = path.parent() {
                parent = Some(std::fs::File::open(dir)?);
            }
        }
        #[cfg(not(unix))]
        let _ = (receipt, new, &mut parent);
        Ok(LogAppendReceipt {
            inner: Receipt::File { file, parent },
        })
    }

    /// Rewrite the entire ADIF file from the in-memory records (write-tmp +
    /// rename, so a crash mid-write can't truncate the log). Needed after a
    /// [`merge_report`](Self::merge_report), which mutates existing records (unlike
    /// the append-only [`append`](Self::append)).
    /// Returns the persisted file's (mtime, byte length) — the recovery-gate
    /// fingerprint. Statted on the TMP, before the rename: rename preserves the
    /// mtime, and statting the final path AFTER the rename races another
    /// instance's own rename (recording THEIR stamp as ours would make the gate
    /// skip their write). The length rides along because mtime alone is only as
    /// fine as the filesystem's clock — 2 s on FAT/SMB shares, where a shared
    /// NAS log is a supported deployment — and a same-tick sibling write would
    /// otherwise be invisible.
    pub fn save(&self, path: &Path) -> std::io::Result<Option<(std::time::SystemTime, u64)>> {
        self.save_with(path, now_unix(), BACKUP_KEEP, &backup_total_cap)
    }

    /// [`save`](Self::save) with the clock and the backup bounds injected, the byte ceiling a
    /// fixed number. The snapshot rules are CALENDAR-day rules over a bounded ring, and a test
    /// can neither wait a day nor write 64 MiB of fixtures to watch the ceiling bite.
    #[cfg(test)]
    fn save_at(
        &self,
        path: &Path,
        now_unix: u64,
        keep: usize,
        total_cap: u64,
    ) -> std::io::Result<Option<(std::time::SystemTime, u64)>> {
        self.save_with(path, now_unix, keep, &|_| total_cap)
    }

    /// The save itself: the ring's byte ceiling is `total_cap` of the log's size.
    fn save_with(
        &self,
        path: &Path,
        now_unix: u64,
        keep: usize,
        total_cap: &dyn Fn(u64) -> u64,
    ) -> std::io::Result<Option<(std::time::SystemTime, u64)>> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        match Self::write_whole(path, &self.adif(), now_unix, keep, total_cap, &|| true)? {
            Saved::Replaced(stamp) => Ok(stamp),
            // Never: nothing here calls it off.
            Saved::CalledOff => Ok(None),
        }
    }

    /// [`save`](Self::save) of a log held somewhere else — `body` is [`Self::adif`] of it, made
    /// by whoever holds it — with every rule of a save: the dated snapshot, the per-process
    /// temporary file synced before the rename, the rename, the folder synced after. What the
    /// `log.adi` lane of a session on the 1.13 path writes from the store that holds its log
    /// ([`logfile`]), so the file is the file [`save`](Self::save) wrote.
    ///
    /// `still` is asked once the new file is written and synced, the moment before the rename:
    /// `false` calls the save off, and the file is left as it is ([`Saved::CalledOff`]). The folder
    /// must be there: one that is not is a share that is away, and never made here.
    pub fn save_text(path: &Path, body: &str, still: &dyn Fn() -> bool) -> std::io::Result<Saved> {
        Self::write_whole(
            path,
            body,
            now_unix(),
            BACKUP_KEEP,
            &backup_total_cap,
            still,
        )
    }

    /// The write of a save, once the folder exists.
    fn write_whole(
        path: &Path,
        body: &str,
        now_unix: u64,
        keep: usize,
        total_cap: &dyn Fn(u64) -> u64,
        still: &dyn Fn() -> bool,
    ) -> std::io::Result<Saved> {
        // Snapshot the file we are about to replace, BEFORE the rename publishes the new one.
        // This is the only trigger — load takes no snapshot, so launch stays free of it (see
        // the module header). Best-effort by construction: it returns `()`, so nothing here can
        // fail a save.
        Self::snapshot_before_save(path, body.len() as u64, now_unix, keep, total_cap);
        // Per-PROCESS tmp name: two instances sharing one log.adi can each be mid-save at the
        // same instant; a fixed "log.adi.tmp" would let them interleave writes into one tmp and
        // publish a corrupted file on rename. `log.adi.<pid>.tmp` gives each its own scratch, and
        // the rename onto the final path stays atomic (last writer wins the whole file, intact).
        let tmp = path.with_extension(format!("adi.{}.tmp", std::process::id()));
        // FSYNC BEFORE THE RENAME. `fs::write` only hands the bytes to the page cache; the
        // rename that publishes them is a separate metadata operation, and on ext4/xfs it can
        // reach the disk FIRST. Lose power in that window and the machine comes back with
        // `log.adi` pointing at an unwritten tmp — a zero-length or garbage file where the
        // operator's whole station log was. This is a full REWRITE of every QSO ever logged,
        // so the window is worth the sync: an append can lose its tail, this can lose the book.
        write_sync(&tmp, body.as_bytes())?;
        let stamp = std::fs::metadata(&tmp)
            .ok()
            .and_then(|m| m.modified().ok().map(|t| (t, m.len())));
        if !still() {
            let _ = std::fs::remove_file(&tmp);
            return Ok(Saved::CalledOff);
        }
        std::fs::rename(&tmp, path)?;
        // …and the directory entry, so the rename itself survives the same power loss. Without
        // it the log is intact but is still the PRE-save one — a merge or a mark-all the
        // operator watched succeed, silently undone. Best-effort: the save has already
        // succeeded, so a filesystem that refuses the directory open (and Windows, which has
        // no directory handle to sync) must not turn a durability upgrade into a failed save.
        sync_parent_dir(path);
        Ok(Saved::Replaced(stamp))
    }

    /// Merge a confirmation/credit report (ADIF — e.g. a LoTW export) into the
    /// log: monotonically upgrade matched QSOs' confirmation + credit state, and
    /// report confirmations that match no logged QSO. The fix for "re-importing a
    /// report drops new confirmations on already-logged QSOs". Pure merge — call
    /// [`save`](Self::save) to persist.
    pub fn merge_report(&mut self, text: &str) -> crate::reconcile::ReconcileSummary {
        crate::reconcile::reconcile(&mut self.records[..], &report_rows(text))
    }

    /// [`merge_report`](Self::merge_report) for a LoTW report: each row lands only on a contact
    /// made under the call it names, `settings_call` being the call in Settings, which a contact
    /// or row naming none of its own is taken to be under ([`crate::reconcile::reconcile_lotw`]).
    /// LoTW's downloads hold every call on the account. Pure merge — call [`save`](Self::save) to
    /// persist.
    pub fn merge_lotw_report(
        &mut self,
        text: &str,
        settings_call: Option<&str>,
    ) -> crate::reconcile::ReconcileSummary {
        crate::reconcile::reconcile_lotw(&mut self.records[..], &report_rows(text), settings_call)
    }

    /// Import ADIF's "Add the unmatched rows as new contacts" for a LoTW report: the rows
    /// [`merge_lotw_report`](Self::merge_lotw_report) counts as matching no contact appended as
    /// contacts, marked uploaded to LoTW at `when_unix`
    /// ([`crate::reconcile::add_lotw_orphans`]). How many it added. Pure merge — call
    /// [`save`](Self::save) to persist.
    pub fn add_lotw_orphans(
        &mut self,
        text: &str,
        settings_call: Option<&str>,
        when_unix: i64,
    ) -> usize {
        let before = self.records.len();
        let added = crate::reconcile::add_lotw_orphans(
            &mut *self.records,
            &report_rows(text),
            settings_call,
            when_unix,
        );
        self.settle_new_ids(before);
        added.len()
    }

    /// Two-way merge of a DOWNLOADED logbook (a QRZ Logbook FETCH — the operator's own
    /// book pulled back down). Unlike [`merge_report`] (confirmations only, unmatched
    /// rows become orphans), this ADDS the QSOs the download has that the local log
    /// lacks AND upgrades confirmations on the ones already present — in a single
    /// consume-once pass keyed at reconcile (mode-class) granularity, so a mode-spelling
    /// difference can't double-log the same contact. A row confirms with QRZ's own
    /// confirmation alone, never with its copies of other services', and brings no LoTW
    /// upload mark ([`crate::reconcile::merge_and_add`]). Returns `(added_records, summary)`; call
    /// [`save`](Self::save) to persist.
    pub fn merge_downloaded(
        &mut self,
        text: &str,
    ) -> (Vec<QsoRecord>, crate::reconcile::ReconcileSummary) {
        let incoming = parse_adif(text);
        let before = self.records.len();
        let merged = crate::reconcile::merge_and_add(&mut *self.records, incoming);
        self.settle_new_ids(before);
        merged
    }

    /// Logbook ▸ Check confirmations' gains from a downloaded QRZ book (a QRZ Logbook FETCH):
    /// QRZ's own confirmation put on each contact one of its confirming rows pairs with, and
    /// nothing else ([`crate::reconcile::check::gain_qrz_confirmations`]). Unlike
    /// [`merge_downloaded`](Self::merge_downloaded), it adds no contact and takes nothing else a
    /// row carries. How many contacts gained it. Pure merge — call [`save`](Self::save) to persist.
    pub fn gain_qrz_confirmations(&mut self, text: &str) -> usize {
        crate::reconcile::check::gain_qrz_confirmations(&mut self.records[..], &report_rows(text))
    }

    /// Merge a LoTW **own-QSO** report (`qso_qsl=no` ADIF — your records LoTW holds
    /// but the partner hasn't matched). Promotes matched QSOs' LoTW upload state to
    /// `Accepted` (your side is on file → "waiting on partner"), each only on a contact made
    /// under the call its row names (`settings_call`: as [`merge_lotw_report`](Self::merge_lotw_report)).
    /// Returns the count newly promoted. Pure merge — call [`save`](Self::save) to persist.
    pub fn merge_own_echo(
        &mut self,
        text: &str,
        when_unix: i64,
        settings_call: Option<&str>,
    ) -> usize {
        let own = parse_adif(text);
        crate::reconcile::promote_own_echo(&mut self.records[..], &own, when_unix, settings_call)
    }

    /// Index of the NEWEST logged QSO matching `pushed`'s key (call/band/mode-class/
    /// UTC-day) — the just-logged QSO in the auto-push-at-log-time flow. `None` if no
    /// match (e.g. the QSO isn't in this log).
    fn newest_match_index(&self, pushed: &QsoRecord) -> Option<usize> {
        self.records
            .iter()
            .enumerate()
            .rev()
            .find(|(_, r)| same_push_key(r, pushed))
            .map(|(i, _)| i)
    }

    /// The row a connector stamp belongs on.
    ///
    /// ⛔ **A push of a row the log holds NAMES that row, by its id, and the stamp lands
    /// there.** The key alone cannot say which of two contacts with one station on one band
    /// and mode on one UTC day was pushed, and taking the newest put a catch-up push's stamp
    /// on a later twin while the contact actually pushed stayed unsent forever.
    ///
    /// Only while the named row is still the contact that was pushed — the same key
    /// [`Self::newest_match_index`] matches on: one corrected since holds a contact the
    /// service never received, and one deleted since holds nothing, so either way nothing is
    /// stamped, rather than a twin that happens to share the old key. A push that names no row
    /// (from a page older than the ids) keeps the rule every push had: the newest match.
    fn stamp_target(&self, pushed: &QsoRecord) -> Option<usize> {
        let Some(id) = pushed.id else {
            return self.newest_match_index(pushed);
        };
        let i = self.records.iter().position(|r| r.id == Some(id))?;
        same_push_key(&self.records[i], pushed).then_some(i)
    }

    /// Stamp `status` on `service`'s leg of the QSO that was pushed ([`Self::stamp_target`]) —
    /// [`stamped`], the one implementation of a stamp. Returns whether a record was stamped.
    fn stamp_pushed(
        &mut self,
        pushed: &QsoRecord,
        service: UploadService,
        status: UploadStatus,
    ) -> bool {
        match self.stamp_target(pushed) {
            Some(i) => {
                stamped(
                    Arc::make_mut(&mut self.records.write_as(OpClass::Stamp)[i]),
                    service,
                    status,
                );
                true
            }
            None => false,
        }
    }

    /// Stamp a QRZ Logbook push outcome onto the QSO that was pushed ([`Self::stamp_target`]).
    /// Returns whether a record was stamped. Pure — call `save` to persist.
    pub fn stamp_qrz_upload(&mut self, pushed: &QsoRecord, status: UploadStatus) -> bool {
        self.stamp_pushed(pushed, UploadService::Qrz, status)
    }

    /// Stamp a ClubLog realtime push outcome onto the QSO that was pushed
    /// ([`Self::stamp_target`]). Returns whether a record was stamped. Pure — call `save` to
    /// persist.
    pub fn stamp_clublog_upload(&mut self, pushed: &QsoRecord, status: UploadStatus) -> bool {
        self.stamp_pushed(pushed, UploadService::Clublog, status)
    }

    /// Stamp an eQSL ADIF-upload outcome onto the QSO that was pushed ([`Self::stamp_target`]).
    /// Returns whether a record was stamped. Pure — call `save` to persist.
    pub fn stamp_eqsl_upload(&mut self, pushed: &QsoRecord, status: UploadStatus) -> bool {
        self.stamp_pushed(pushed, UploadService::Eqsl, status)
    }

    /// What actually happened, per connector, the last time Nexus talked to it.
    ///
    /// The Settings ▸ Connections panel used to answer a different question than the one
    /// it was built for: its dot came from a keychain read, so a revoked ClubLog password
    /// or a rotated QRZ key stayed green forever — the secret was still there. This is the
    /// answer it should always have been reading, and it costs nothing: the per-QSO
    /// `APP_TEMPO_UL_*` stamps are already written on every push and already round-trip
    /// through `log.adi`, so the history SURVIVES A RESTART and an upgrading operator sees
    /// real history immediately rather than a blank panel.
    ///
    /// One pass, borrowed — never clone the record vector for this; the panel polls it
    /// every 5 s under the engine lock.
    pub fn upload_health(&self) -> UploadHealth {
        let mut h = UploadHealth::default();
        for r in &self.records {
            h.add(r);
        }
        h
    }

    /// UTC date (`YYYY-MM-DD`) of the oldest QSO whose LoTW upload is awaiting the
    /// echo (`Pending`) — the lower bound for an own-QSO (`qso_qsl=no`) pull so a
    /// sync never scans the whole log. `None` when nothing is in flight (the caller
    /// then skips the own-pull entirely).
    pub fn oldest_pending_lotw_date(&self) -> Option<String> {
        self.records
            .iter()
            .filter_map(|r| lotw_pending_since(r))
            .min()
            .map(lotw_pull_date)
    }

    /// The whole logbook as ADIF text (header + records).
    pub fn adif(&self) -> String {
        self.adif_in_range(None, None)
    }

    /// The logbook as ADIF, restricted to QSOs whose start time falls in
    /// `[from_unix, to_unix]` (inclusive; either bound absent = unbounded, both
    /// absent = the whole log, byte-identical to [`Self::adif`]). The date-range
    /// export (#98): an operator uploading "just this weekend's activation" was
    /// hand-editing the full file.
    pub fn adif_in_range(&self, from_unix: Option<u64>, to_unix: Option<u64>) -> String {
        self.export(ExportKind::Adif {
            from: from_unix,
            to: to_unix,
        })
    }

    /// The export `kind` of this log: every record through [`Export`], in log order — the one
    /// place each export's rule lives, whichever holds the log.
    fn export(&self, kind: ExportKind) -> String {
        let mut e = Export::new(kind);
        for r in &self.records {
            e.add(r);
        }
        e.finish()
    }

    /// Every distinct operator in the log, uppercased and sorted (#25).
    ///
    /// POTA and Field Day both require each operator to submit their OWN log, and until the
    /// operator was stamped on the record there was nothing to split on — the choice was losing
    /// the second op's credit or hand-editing the exported ADIF. This is the list a per-operator
    /// export offers.
    ///
    /// Contacts with no operator are NOT represented here. That is the single-op case (the stamp
    /// is deliberately absent rather than defaulted to the station call), and inventing a bucket
    /// named after the station would claim someone said something they never did. Callers that
    /// need those records have the combined export, which is every record either way.
    pub fn operators(&self) -> Vec<String> {
        let mut ops = Operators::default();
        for r in &self.records {
            ops.add(r);
        }
        ops.finish()
    }

    /// The log as ADIF, containing ONLY the contacts `operator` made.
    ///
    /// Case- and whitespace-insensitive, because the operator is typed by a human mid-activation
    /// and `w1abc` and `W1ABC ` are the same person. A caller asking for an operator with no
    /// contacts gets a valid, EMPTY ADIF file (header and nothing else) rather than an error —
    /// an empty log is a real answer, and an export that silently produced the whole log instead
    /// would upload one operator's contacts under another's name.
    pub fn adif_for_operator(&self, operator: &str) -> String {
        self.export(ExportKind::Operator(operator.to_string()))
    }

    /// Every distinct activation in the log — YOUR reference × UTC day × the callsign it was
    /// worked under — newest first, with the contact count each one holds.
    ///
    /// That triple is the unit, not the date. POTA credits "a minimum of 10 QSOs from a park in
    /// the designated list within a single UTC day (Zulu day)" (docs.pota.app/docs/rules.html,
    /// read 2026-09-09), and its own filename convention is `callsign@parkNumber-activationDate`
    /// — the same three fields. An activator who worked one park in the morning, drove to a
    /// second in the afternoon, and ragchewed from home in the evening has three buckets here and
    /// two submittable files; a date range has one bucket and cannot separate them. That is the
    /// whole reason this exists beside [`Self::adif_in_range`].
    ///
    /// Only the ACTIVATOR side counts. A hunter contact — the other station was in a park, you
    /// were not (`their_ref` set, `my_ref` empty) — is not an activation of yours and never
    /// appears here, because keying on `my_ref` is what "your park" means.
    ///
    /// A record whose callsign is unknown (neither `STATION_CALLSIGN` nor `OPERATOR`, which is
    /// every record logged before the station-call stamp existed) buckets under `None` rather
    /// than being defaulted to the current call — same ruling as [`Self::operators`]: inventing
    /// a callsign would claim the operator signed something they never did.
    pub fn activations(&self) -> Vec<LoggedActivation> {
        let mut found = Activations::default();
        for r in &self.records {
            found.add(r);
        }
        found.finish()
    }

    /// The log as ADIF containing ONLY one activation's contacts: `reference`, worked on the UTC
    /// day containing `day_start_unix`, under `callsign`. The three bounds a [`LoggedActivation`]
    /// carries, fed straight back.
    ///
    /// The day is HALF-OPEN — `[day, day + 86_400)` — which is what "a single UTC day" means and
    /// what keeps an activation that ran through midnight in two files rather than one. POTA
    /// accepts a file spanning several UTC days ("A single ADIF file may contain multiple UTC
    /// days" — docs.pota.app/docs/activator_reference/submitting_logs.html, read 2026-09-09), so
    /// splitting is a choice, not a requirement: it is made here because each file is then
    /// exactly one thing POTA credits, and the count beside it in the picker is the count that
    /// has to reach ten.
    ///
    /// `my_ref` is rewritten to the requested reference on the way out. Normally that is a
    /// no-op case fold, but it is what makes a two-fer submittable: a record carrying two
    /// references (see [`my_refs`]) must not export `MY_SIG_INFO` holding both, because POTA
    /// reads one park per log and would take the pair as a park name.
    ///
    /// An activation with no contacts yields a valid, EMPTY ADIF (header only) rather than an
    /// error or the whole log — same contract, and the same reason, as
    /// [`Self::adif_for_operator`].
    pub fn adif_for_activation(
        &self,
        reference: &str,
        day_start_unix: u64,
        callsign: Option<&str>,
    ) -> String {
        self.export(ExportKind::Activation {
            reference: reference.to_string(),
            day_start_unix,
            callsign: callsign.map(str::to_string),
        })
    }

    /// The whole logbook as RFC-4180 CSV (for spreadsheet / quick export).
    pub fn csv(&self) -> String {
        self.csv_in_range(None, None)
    }

    /// CSV restricted to `[from_unix, to_unix]` — same contract as [`Self::adif_in_range`].
    pub fn csv_in_range(&self, from_unix: Option<u64>, to_unix: Option<u64>) -> String {
        self.export(ExportKind::Csv {
            from: from_unix,
            to: to_unix,
        })
    }
}

/// Which export an [`Export`] builds: the Logbook's four, each with the bounds its caller chose.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportKind {
    /// ADIF of the QSOs whose start time falls in `[from, to]` — inclusive, either bound absent
    /// = unbounded, both absent = the whole log (#98). [`Logbook::adif_in_range`].
    Adif { from: Option<u64>, to: Option<u64> },
    /// RFC-4180 CSV of the same range. [`Logbook::csv_in_range`].
    Csv { from: Option<u64>, to: Option<u64> },
    /// ADIF of ONE operator's contacts (#25). [`Logbook::adif_for_operator`].
    Operator(String),
    /// ADIF of ONE activation — a reference, the UTC day containing `day_start_unix`, and the
    /// callsign it was worked under. [`Logbook::adif_for_activation`].
    Activation {
        reference: String,
        day_start_unix: u64,
        callsign: Option<String>,
    },
    /// ADIF of exactly the contacts whose ids are listed — the rows the operator selected in the
    /// Logbook — in log order. An id no contact holds adds nothing.
    Selected(std::collections::HashSet<RecordId>),
}

/// One export, built a contact at a time, in log order — THE rules of the Logbook's exports,
/// written once for whoever holds the log: [`Logbook`] hands it its records, and a reader of the
/// logbook store hands it the rows it streams (SPEC-2 v3 C15), so the two cannot come out
/// different. The operator's own copy of every record as it leaves Nexus
/// ([`adif_record_own_file`]): a backup that dropped their private notes would lose them for good
/// on the next re-import. Only the path Nexus graded stays behind.
#[derive(Debug, Clone)]
pub struct Export {
    rule: ExportRule,
    /// Only the contacts made under this call, or the ones that record none; `None` is every one.
    made_as: Option<query::MyCall>,
    out: String,
    /// Each ADIF record for another logging program ([`adif_record_plain`]) and not the backup.
    plain: bool,
}

/// An [`ExportKind`] with its bounds normalised once, before the first record.
#[derive(Debug, Clone)]
enum ExportRule {
    Adif {
        from: Option<u64>,
        to: Option<u64>,
    },
    Csv {
        from: Option<u64>,
        to: Option<u64>,
    },
    Operator {
        want: String,
    },
    /// `want` is empty for an activation that names no reference, which holds no contact.
    Activation {
        want: String,
        day: u64,
        want_call: Option<String>,
    },
    Selected {
        ids: std::collections::HashSet<RecordId>,
    },
}

impl Export {
    /// An export of `kind`, holding its header and no record yet.
    pub fn new(kind: ExportKind) -> Export {
        let (rule, out) = match kind {
            ExportKind::Adif { from, to } => (ExportRule::Adif { from, to }, adif_header()),
            ExportKind::Csv { from, to } => (
                ExportRule::Csv { from, to },
                String::from(
                    "Call,Grid,Band,Freq_MHz,Mode,RST_Sent,RST_Rcvd,Name,QTH,Comment,DateTimeUTC,\
                     Confirmed\n",
                ),
            ),
            ExportKind::Operator(operator) => (
                ExportRule::Operator {
                    want: operator.trim().to_ascii_uppercase(),
                },
                adif_header(),
            ),
            ExportKind::Activation {
                reference,
                day_start_unix,
                callsign,
            } => (
                ExportRule::Activation {
                    want: reference.trim().to_ascii_uppercase(),
                    day: day_start(day_start_unix),
                    want_call: callsign
                        .map(|c| c.trim().to_ascii_uppercase())
                        .filter(|c| !c.is_empty()),
                },
                adif_header(),
            ),
            ExportKind::Selected(ids) => (ExportRule::Selected { ids }, adif_header()),
        };
        Export {
            rule,
            made_as: None,
            out,
            plain: false,
        }
    }

    /// This export, narrowed to the contacts `made_as` holds ([`query::MyCall`]) on top of what
    /// its kind already asks: a date range and a call are the contacts in both. A contact that
    /// records no call is written as it is, never given one.
    pub fn made_as(self, made_as: Option<query::MyCall>) -> Export {
        Export { made_as, ..self }
    }

    /// An export of `kind` for ANOTHER logging program (#600): the same contacts, each ADIF record
    /// in standard fields only ([`adif_record_plain`]). A CSV has no `APP_` fields, so is the same.
    pub fn for_other_logger(kind: ExportKind) -> Export {
        Export {
            plain: true,
            ..Export::new(kind)
        }
    }

    /// `r` as this export writes an ADIF record.
    fn record(&self, r: &QsoRecord) -> String {
        if self.plain {
            adif_record_plain(r)
        } else {
            adif_record_own_file(r)
        }
    }

    /// Take the next record of the log, in log order: written if the export holds it.
    pub fn add(&mut self, r: &QsoRecord) {
        if self.made_as.as_ref().is_some_and(|c| !c.holds(r)) {
            return;
        }
        let in_range = |from: Option<u64>, to: Option<u64>| {
            from.is_none_or(|f| r.when_unix >= f) && to.is_none_or(|t| r.when_unix <= t)
        };
        match &self.rule {
            ExportRule::Adif { from, to } => {
                if in_range(*from, *to) {
                    self.out.push_str(&self.record(r));
                }
            }
            ExportRule::Csv { from, to } => {
                if in_range(*from, *to) {
                    let (y, mo, d, h, mi, se) = datetime_utc(r.when_unix);
                    let dt = format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{se:02}Z");
                    let cells = [
                        csv_cell(&r.call),
                        csv_cell(r.grid.as_deref().unwrap_or("")),
                        csv_cell(&r.band),
                        format!("{:.6}", r.freq_mhz),
                        csv_cell(&r.mode),
                        csv_cell(r.rst_sent.as_deref().unwrap_or("")),
                        csv_cell(r.rst_rcvd.as_deref().unwrap_or("")),
                        csv_cell(r.name.as_deref().unwrap_or("")),
                        csv_cell(r.qth.as_deref().unwrap_or("")),
                        csv_cell(r.comment.as_deref().unwrap_or("")),
                        dt,
                        if r.confirmed { "Y" } else { "N" }.to_string(),
                    ];
                    self.out.push_str(&cells.join(","));
                    self.out.push('\n');
                }
            }
            ExportRule::Operator { want } => {
                let is_theirs = r
                    .operator
                    .as_deref()
                    .map(|o| o.trim().to_ascii_uppercase() == *want)
                    .unwrap_or(false);
                if is_theirs {
                    self.out.push_str(&self.record(r));
                }
            }
            ExportRule::Activation {
                want,
                day,
                want_call,
            } => {
                if want.is_empty()
                    || r.when_unix < *day
                    || r.when_unix >= *day + 86_400
                    || worked_under(r) != *want_call
                    || !my_refs(r).contains(want)
                {
                    return;
                }
                let mut one = QsoRecord::clone(r);
                one.ota.my_ref = Some(want.clone());
                // ⭐ A HUNTER'S TWO-FER IS ONE ROW PER PARK HERE, one `SIG_INFO` each, as POTA's
                // park-to-park page asks: POTA credits each row, and one row naming the pair
                // would credit only the first. The log keeps the one contact.
                let theirs = hot::their_pota_parks(
                    one.ota.their_program.as_deref(),
                    one.ota.their_ref.as_deref(),
                );
                if theirs.len() < 2 {
                    self.out.push_str(&self.record(&one));
                    return;
                }
                for park in theirs {
                    one.ota.their_ref = Some(park);
                    self.out.push_str(&self.record(&one));
                }
            }
            ExportRule::Selected { ids } => {
                if r.id.is_some_and(|id| ids.contains(&id)) {
                    self.out.push_str(&self.record(r));
                }
            }
        }
    }

    /// The export's text.
    pub fn finish(self) -> String {
        self.out
    }
}

/// The distinct operators of a log, taken a contact at a time — [`Logbook::operators`]' rule,
/// for whoever holds the log. Holds the distinct names, never the records.
#[derive(Debug, Clone, Default)]
pub struct Operators(std::collections::BTreeSet<String>);

impl Operators {
    /// Take the next record of the log.
    pub fn add(&mut self, r: &QsoRecord) {
        if let Some(o) = r.operator.as_deref() {
            let o = o.trim().to_ascii_uppercase();
            if !o.is_empty() {
                self.0.insert(o);
            }
        }
    }

    /// Every distinct operator, uppercased and sorted.
    pub fn finish(self) -> Vec<String> {
        self.0.into_iter().collect()
    }
}

/// An activation's key — your reference, its UTC day, the callsign it was worked under — and
/// what [`Activations`] keeps against it: the program its first contact named, and its contacts'
/// [`hot::pota_key`].
pub type ActivationKey = (String, u64, Option<String>);
type ActivationTally = (Option<String>, std::collections::HashSet<hot::PotaKey>);

/// The activations one record belongs to — each reference of yours it names ([`my_refs`]), its UTC
/// day and the callsign it was worked under — keyed exactly as [`Activations`] keys them, so the
/// per-activation file a record is in is the one its key names. Empty for a record naming none.
pub fn activation_keys(r: &QsoRecord) -> Vec<ActivationKey> {
    let call = worked_under(r);
    let day = day_start(r.when_unix);
    my_refs(r)
        .into_iter()
        .map(|reference| (reference, day, call.clone()))
        .collect()
}

/// The distinct activations of a log, taken a contact at a time IN LOG ORDER —
/// [`Logbook::activations`]' rule, for whoever holds the log. Holds one entry per activation,
/// never the records. The order matters: an activation's program is its first contact's.
#[derive(Debug, Clone, Default)]
pub struct Activations(std::collections::HashMap<ActivationKey, ActivationTally>);

impl Activations {
    /// Take the next record of the log.
    pub fn add(&mut self, r: &QsoRecord) {
        self.add_under(r, worked_under(r));
    }

    /// Take the next record of the log as worked under `call` rather than its own — the POTA
    /// account its activations are credited to (`crate::pota_awards::add`).
    pub fn add_under(&mut self, r: &QsoRecord, call: Option<String>) {
        let day = day_start(r.when_unix);
        let key = hot::pota_key(&r.call, &r.band, &r.mode);
        for reference in my_refs(r) {
            let slot = self.0.entry((reference, day, call.clone())).or_default();
            if slot.0.is_none() {
                slot.0 = r
                    .ota
                    .my_program
                    .as_deref()
                    .map(|p| p.trim().to_ascii_uppercase())
                    .filter(|p| !p.is_empty());
            }
            slot.1.insert(key.clone());
        }
    }

    /// Every activation, newest first.
    pub fn finish(self) -> Vec<LoggedActivation> {
        let mut out: Vec<LoggedActivation> = self
            .0
            .into_iter()
            .map(|((reference, day_start_unix, callsign), (program, keys))| {
                let (y, mo, d, ..) = datetime_utc(day_start_unix);
                LoggedActivation {
                    program,
                    reference,
                    day_start_unix,
                    date: format!("{y:04}-{mo:02}-{d:02}"),
                    callsign,
                    qsos: keys.len(),
                }
            })
            .collect();
        // Newest first — the activation the operator just finished is the one they came to
        // export. Reference then callsign break a tie so two parks on one day list in a stable
        // order instead of the hash map's.
        out.sort_by(|a, b| {
            b.day_start_unix
                .cmp(&a.day_start_unix)
                .then_with(|| a.reference.cmp(&b.reference))
                .then_with(|| a.callsign.cmp(&b.callsign))
        });
        out
    }
}

/// Where the contact was, as its call's callbook entry or LoTW's QSL detail gave it: the CQ and
/// ITU zones, continent and county. A corrected call takes them off with the call ([`edited`]).
const OLD_CALL_PLACE: [&str; 4] = ["CQZ", "ITUZ", "CONT", "CNTY"];

/// Whether a field of a contact's `extra` names an upload a service holds under the call a
/// callsign correction replaces ([`edited`]): an imported `LOTW_QSL_SENT=Y` or `EQSL_QSL_SENT=Y`
/// (with its `EQSL_QSLSDATE`), which the parse would read back as an upload the service holds, so
/// the corrected contact would never be sent under its right call. They go with the stamps.
fn busted_call_upload(name: &str) -> bool {
    matches!(name, "LOTW_QSL_SENT" | "EQSL_QSL_SENT" | "EQSL_QSLSDATE")
}

/// The contact `old` corrected by an operator edit whose fields are `rec` — a busted call, a
/// wrong band, a name. The sync-DERIVED state (confirmed / award_confirmed / credit / upload) is
/// preserved from `old` so an edit can never fabricate a confirmation; the next reconcile
/// re-validates it against the corrected key.
///
/// ★ THE one implementation of an edit (SPEC-2 v3 §4.6): [`LogOp::Edit`] applied to one row, in
/// the in-memory log and in a plan made off the Engine lock on the row read from the store alike.
pub(crate) fn edited(old: &QsoRecord, mut rec: QsoRecord) -> QsoRecord {
    // An edit is the same row, corrected: it keeps the row's identity.
    rec.id = old.id;
    // A field-edit must not wipe an operator-declared QSL-sent mark —
    // only `mark_qsl_sent` mutates it. (Kept even on a call fix: the
    // card WAS mailed; that's history, not credit.)
    rec.qsl_sent = old.qsl_sent;
    // TRIMMED comparison: an imported record can carry a padded
    // CALL, while the edit form always sends a trimmed one — an
    // untrimmed compare would read every ordinary edit of such a
    // record as a callsign correction and strip its confirmations.
    let call_changed = !rec.call.trim().eq_ignore_ascii_case(old.call.trim());
    if !call_changed {
        // Ordinary edit (band/grid/name/…): derived state rides along.
        rec.confirmed = old.confirmed;
        rec.award_confirmed = old.award_confirmed;
        rec.qsl_rcvd = old.qsl_rcvd;
        rec.credit_granted = old.credit_granted.clone();
        rec.credit_submitted = old.credit_submitted.clone();
        rec.upload = old.upload.clone();
    } else {
        // CALLSIGN correction — operator ruling (2026-07-30): the
        // services hold the OLD call, so clearing the upload stamps
        // re-queues the corrected QSO to every one of them; and a
        // confirmation (or granted credit) matched against the busted
        // call is credit this QSO never earned — stripped, never
        // silently carried over. (LoTW itself still holds the
        // old-call record; nothing we send can retract it.)
        rec.confirmed = false;
        rec.award_confirmed = false;
        rec.qsl_rcvd = QslRcvd::default();
        rec.credit_granted = Vec::new();
        rec.credit_submitted = Vec::new();
        rec.upload = UploadState::default();
        // The RESURRECTION guard: an imported LOTW_QSL_SENT=Y rides
        // in `extra`, and the parser's fallback would re-derive
        // upload.lotw = Accepted from it on the next load — quietly
        // undoing the clear above and excluding the corrected QSO
        // from the LoTW batch forever. It described the BUSTED
        // call's upload; it goes with the stamps. The same for an imported
        // EQSL_QSL_SENT=Y and its date ([`busted_call_upload`]).
        rec.extra.retain(|(k, _)| !busted_call_upload(k));
        // Call-derived identity re-derives from the NEW call: the
        // busted call's entity/state must not ride along. dxcc/state
        // stay empty until a lookup supplies them. The country is the
        // edit's own: whoever makes the edit names the corrected call's
        // (the station resolves it, whatever a whole-contact edit sent
        // back), and the stored one is never written back below.
        rec.dxcc = None;
        // …but a State the edit itself changed is the operator's, typed beside the corrected
        // call: kept. Only the old call's, sent back as it was, goes.
        let state = |s: &Option<String>| {
            s.as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_ascii_uppercase)
        };
        let typed = state(&rec.state);
        if typed.is_none() || typed == state(&old.state) {
            rec.state = None;
        }
    }
    // Never clobber a known country/state to None on an ORDINARY
    // edit (the form doesn't carry them) — but on a call correction
    // the old values describe the busted call and are not restored.
    if !call_changed {
        if rec.country.is_none() {
            rec.country = old.country.clone();
        }
        if rec.state.is_none() {
            rec.state = old.state.clone();
        }
    }
    // An incoming record with no end time means LEAVE ALONE, never "clear it" —
    // preserve the stored TIME_OFF rather than wiping it on a name/grid edit.
    // The Logbook form does carry the field since #329, so an operator can SET
    // and CORRECT an end time here; a producer that knows nothing about it (a
    // per-row connector push, the remote edit, a contest merge) still cannot
    // drop one. Clearing an end time altogether is deliberately not offered.
    if rec.time_off_unix.is_none() {
        rec.time_off_unix = old.time_off_unix;
    }
    // Nor does it carry the SPLIT receive leg (#163): the form edits one
    // frequency, so a name/RST fix would silently turn a split contact into a
    // simplex one and drop `FREQ_RX` from the record and every future export.
    // Same rule as TIME_OFF and the park refs above.
    if rec.freq_rx_mhz.is_none() {
        rec.freq_rx_mhz = old.freq_rx_mhz;
    }
    // Preserve the stored POTA/SOTA park refs when the edit leaves them empty (a
    // busted-call/RST fix must not silently drop the park from the record + ADIF).
    let incoming_ota_empty = rec.ota.my_program.is_none()
        && rec.ota.my_ref.is_none()
        && rec.ota.their_program.is_none()
        && rec.ota.their_ref.is_none();
    if incoming_ota_empty {
        // …but an IOTA reference the edit does carry is the edit's (the Logbook form has a box
        // for it, beside the park boxes); an empty one keeps the stored, like the parks.
        let iota = rec.ota.iota.take();
        rec.ota = old.ota.clone();
        if iota.is_some() {
            rec.ota.iota = iota;
        }
    }
    // Nor the contest block: the edit form carries none of it (the desktop
    // DTO hard-sets `contest: None`), so without this an ordinary edit drops
    // CONTEST_ID, STX/SRX, both exchange vectors and APP_NEXUS_SESSION. The
    // last one is why this is worse than a lost column — it is the key merge
    // idempotence is keyed on. Preserved on a CALLSIGN correction too, unlike
    // country/state/dxcc: the exchange is what went over the air, and a busted
    // call does not change what was sent or received.
    if rec.contest.is_none() {
        rec.contest = old.contest.clone();
    }
    // The edit form carries none of the import-carried identity —
    // an edit must never bleach it off the record. (dxcc is
    // call-derived: preserved on an ordinary edit only.)
    if !call_changed && rec.dxcc.is_none() {
        rec.dxcc = old.dxcc;
    }
    if rec.prop_mode.is_none() {
        rec.prop_mode = old.prop_mode.clone();
    }
    if rec.sat_name.is_none() {
        rec.sat_name = old.sat_name.clone();
    }
    if rec.operator.is_none() {
        rec.operator = old.operator.clone();
    }
    if rec.station_callsign.is_none() {
        rec.station_callsign = old.station_callsign.clone();
    }
    // #239: same rule — an edit that leaves them empty keeps what the record had.
    if rec.my_grid.is_none() {
        rec.my_grid = old.my_grid.clone();
    }
    if rec.my_rig.is_none() {
        rec.my_rig = old.my_rig.clone();
    }
    if rec.extra.is_empty() {
        rec.extra = old.extra.clone();
        if call_changed {
            // The preservation must not undo the resurrection guard
            // above: the busted call's LOTW_QSL_SENT goes, whether
            // the extra set came from the payload or from `old`.
            rec.extra.retain(|(k, _)| !busted_call_upload(k));
        }
    }
    if call_changed {
        // What described the OLD call goes with it (operator ruling): what LoTW and eQSL matched
        // under it beside their confirmations (stripped above) — their received dates, eQSL's
        // Authenticity-Guaranteed mark and LoTW's DXCC, which the awards count before the log's
        // own number — and its zones, continent and county. A value the edit itself changed is
        // the edit's; only one the row held as it is goes. The fill marks follow below.
        rec.extra.retain(|(k, v)| {
            let of_old_call = cleanup::ELECTRONIC_EXTRAS.contains(&k.as_str())
                || OLD_CALL_PLACE.contains(&k.as_str());
            !(of_old_call && old.extra.iter().any(|(ok, ov)| ok == k && ov == v))
        });
        // The paper card's received mark went above, and its received date goes with it, as an
        // untick takes it ([`qsl_card_marked`]): a card not received has no received date. Only
        // a card the row held: a date with no card mark is left as it is.
        if old.qsl_rcvd.card {
            rec.extra.retain(|(k, _)| k != CARD_RCVD_DATE);
        }
    }
    // A grid or state Nexus filled in itself that the operator has now changed is the operator's:
    // it goes to LoTW like one they typed ([`SELF_FILLED_FIELD`]).
    let grid_of = |g: &Option<String>| g.as_deref().map(|g| g.trim().to_ascii_uppercase());
    if grid_of(&rec.my_grid) != grid_of(&old.my_grid) {
        unmark_self_filled(&mut rec, "MY_GRIDSQUARE");
    }
    // …and the same for the state and a station profile's location, kept as written.
    for tag in SELF_FILLED_TAGS.iter().filter(|t| **t != "MY_GRIDSQUARE") {
        let of = |r: &QsoRecord| extra_value(r, tag).map(str::to_ascii_uppercase);
        if of(&rec) != of(old) {
            unmark_self_filled(&mut rec, tag);
        }
    }
    // The same for a field a callbook lookup filled at log time ([`callbook::CALLBOOK_FILLED_FIELD`]),
    // and for an IOTA reference Nexus filled at log time ([`offer::OFFER_HELD_FIELD`]).
    callbook::unmark_edited(old, &mut rec);
    offer::unmark_edited(old, &mut rec);
    // An island is one group's: a group changed or cleared without a new pick takes it off.
    offer::drop_stale_island(old, &mut rec);
    // The same resurrection, for a park. A side's OTHER programme's reference rides
    // in `extra` (the POTA pair beside a summit, the POTA_REF beside a WWFF park — see
    // `take_ota_side`), and it described the reference the side HAD. An edit that
    // changes the side takes it along: left behind, it is written after the edited
    // reference, a repeated tag's last copy is the one a reader keeps, and the next
    // read would put the old park back over the correction, or bring back a park the
    // operator removed.
    if (&rec.ota.my_program, &rec.ota.my_ref) != (&old.ota.my_program, &old.ota.my_ref) {
        rec.extra.retain(|(k, _)| {
            !matches!(
                k.as_str(),
                "MY_SIG" | "MY_SIG_INFO" | "MY_SOTA_REF" | "MY_POTA_REF" | "MY_WWFF_REF"
            )
        });
    }
    if (&rec.ota.their_program, &rec.ota.their_ref) != (&old.ota.their_program, &old.ota.their_ref)
    {
        rec.extra.retain(|(k, _)| {
            !matches!(
                k.as_str(),
                "SIG" | "SIG_INFO" | "SOTA_REF" | "POTA_REF" | "WWFF_REF"
            )
        });
    }
    // The same, for a mode. A SUBMODE the reader does not promote rides in `extra` (fldigi's PSK31
    // under MODE=PSK, Log4OM's USB under SSB, a VARA variant under DYNAMIC) and describes the mode
    // the row HAD. An edit that changes the mode takes it along, or the row is written as
    // `MODE=CW SUBMODE=PSK31` ([`submode_for_new_mode`]).
    if !rec.mode.trim().eq_ignore_ascii_case(old.mode.trim()) {
        submode_for_new_mode(&mut rec);
    }
    // An edit that did not touch the TIME OF DAY must not fabricate
    // time-knowledge onto an imported, time-less record — keyed on
    // the time-of-day, not the whole timestamp, so a DATE fix on a
    // date-only import stays honestly time-unknown.
    if rec.when_unix % 86_400 == old.when_unix % 86_400 {
        rec.time_known = old.time_known;
    }
    // An edit is held in the log's one form like every contact ([`canonical`]): a band typed in
    // capitals, a sideband picked as the mode. Last, so the SUBMODE has already followed the mode
    // the form gave.
    canonical::contact(&mut rec);
    // The same row, corrected: it stays where it is, but its keys may have moved.
    rec
}

/// Record — or WITHDRAW — the operator's declaration that they sent a QSL for `rec`.
///
/// `Some(via)` marks it sent (bureau/direct/electronic) on `date_unix`. `None` CLEARS the
/// mark: there was previously no way to undo one at all, while the received side has taken
/// a bool since #152, so an operator who ticked the wrong row was stuck with it.
///
/// Never touches `confirmed`/`qsl_rcvd` in either direction — a request is not a
/// confirmation, and withdrawing one is not un-confirming anything.
///
/// ⚠️ A CLEAR IS RECORDED AS A DECISION, not as an absence: `date_unix` doubles as the
/// moment of the clear in [`QslSent::cleared_unix`], which is what stops a later import of
/// a pre-clear export from quietly restoring the mark (see [`QslSent::merge`]). And a
/// genuine re-send RETIRES that decision — the operator who clears a mistake and then
/// really posts a card gets an ordinary monotonic sent mark back, not one permanently
/// shadowed by their own correction.
///
/// A card that goes out leaves the cards-to-send queue ([`qsl_card_queued`]): ADIF holds one
/// `QSL_SENT`, and `Y` replaces the `Q` or `R` it held. A withdrawal leaves the queue as it is.
///
/// ★ THE one implementation of [`LogOp::MarkQslSent`] (SPEC-2 v3 §4.6), in the in-memory log and
/// in a plan made on the row read from the store alike.
pub(crate) fn qsl_sent_marked(rec: &mut QsoRecord, via: Option<QslVia>, date_unix: u64) {
    if via.is_some() {
        set_extra(rec, QSL_QUEUE_FIELD, None);
    }
    rec.qsl_sent = match via {
        Some(via) => QslSent {
            sent: true,
            via: Some(via),
            date_unix: Some(date_unix),
            cleared_unix: None,
        },
        None => QslSent {
            sent: false,
            via: None,
            date_unix: None,
            cleared_unix: Some(date_unix),
        },
    };
}

/// Record that a PAPER card for `rec` did or did not arrive (ADIF `QSL_RCVD`).
///
/// The operator is the only possible authority here: LoTW, eQSL and QRZ report their own
/// confirmations and Nexus syncs those, but nothing on the internet knows a card landed in
/// somebody's letterbox. Until this existed a paper QSL could not be entered at all (#152),
/// which mattered more than it sounds: `QslRcvd::award` counts card OR LoTW, so a card that
/// makes a DXCC entity countable was unrecordable and the award view stayed wrong.
///
/// Unlike [`QslRcvd::merge`], which is monotonic because a service only ever ADDS what it
/// has matched, this can also clear — an operator who ticks the wrong row must be able to
/// untick it. A later service sync cannot silently undo the correction either: merge ORs
/// per source, and no service reports the card field.
///
/// `confirmed` and `award_confirmed` follow the channels, as the parser, the store and
/// `log.adi` all read them back: every fold counts a contact by `award_confirmed`, so a
/// card that set only its channel counted for nothing until a restart re-read the log.
///
/// The card's received date (ADIF `QSLRDATE`) goes with it. A card that arrives is dated
/// `date_unix`'s UTC day — unless the contact already holds a date, as an imported log's card
/// does: the day that log names is the better one. A card that is taken back takes its date
/// with it, whoever wrote the date — a card not received has no received date, and the history
/// keeps the old value for an undo. A tick that changes nothing (a card held, ticked again; an
/// untick with no card) leaves the date as it is.
///
/// ★ THE one implementation of [`LogOp::MarkQslCard`] (SPEC-2 v3 §4.6).
pub(crate) fn qsl_card_marked(rec: &mut QsoRecord, received: bool, date_unix: u64) {
    let was = rec.qsl_rcvd.card;
    rec.qsl_rcvd.card = received;
    rec.confirmed = rec.qsl_rcvd.any();
    rec.award_confirmed = rec.qsl_rcvd.award();
    match (was, received) {
        (false, true) => {
            let (y, m, d, ..) = datetime_utc(date_unix);
            fill_extra(rec, CARD_RCVD_DATE, format!("{y:04}{m:02}{d:02}"));
        }
        (true, false) => rec.extra.retain(|(k, _)| k != CARD_RCVD_DATE),
        _ => {}
    }
}

/// ADIF `QSLRDATE`: the day a PAPER card arrived ([`qsl_card_marked`]). LoTW's and eQSL's own
/// received dates are `LOTW_QSLRDATE` and `EQSL_QSLRDATE`.
const CARD_RCVD_DATE: &str = "QSLRDATE";

/// Set — or REMOVE — the satellite tag on `rec`: ADIF `PROP_MODE=SAT` + `SAT_NAME`.
///
/// `Some(name)` tags the contact as worked through that bird, `None` removes the tag, and
/// NOT CALLING THIS leaves it alone. That third state is the point. The edit form reads a
/// blank field as "leave alone" on purpose — so that a busted-call fix cannot silently
/// strip a satellite tag off a contact that earned it (see [`edited`]) — and two more boxes
/// on that form would give a blank box two meanings at once. A removal has to be something
/// the operator SAYS, not something a form submits by omission, which is the same shape as
/// [`qsl_sent_marked`]'s withdrawal and [`qsl_card_marked`]'s untick: an operator-declared
/// fact, reversible only by the operator.
///
/// ⚠️ **BOTH FIELDS OR NEITHER, in both directions.** TQSL validates the two as a PAIR
/// and hard-errors on a lone member; through the `-a compliant` funnel a lone field would
/// wedge the whole signed batch as Rejected. So this writes the pair or removes the pair,
/// and refuses a blank name rather than leaving `PROP_MODE=SAT` standing on its own.
///
/// ⚠️ It does NOT vet the name against LoTW's accepted list — that table lives with the
/// catalog that feeds it (`Engine::LOTW_ACCEPTED_SATS`), and this crate has no business
/// holding a second copy of it. The caller gates the name; this stores what it is given.
///
/// Returns false, leaving `rec` untouched, when the name is blank.
///
/// ★ THE one implementation of [`LogOp::SetSatTag`] (SPEC-2 v3 §4.6).
pub(crate) fn sat_tagged(rec: &mut QsoRecord, sat_name: Option<&str>) -> bool {
    let name = match sat_name {
        // A tag with no name is the lone `PROP_MODE=SAT` TQSL rejects. Refused here
        // rather than written, for the same reason an empty QSL-sent code is an error
        // and not a withdrawal: an empty control is a non-choice, not a decision.
        Some(n) if n.trim().is_empty() => return false,
        Some(n) => Some(n.trim().to_string()),
        None => None,
    };
    match name {
        Some(n) => {
            rec.prop_mode = Some("SAT".into());
            rec.sat_name = Some(n);
        }
        None => {
            rec.sat_name = None;
            // Only OUR tag. A contact carrying `PROP_MODE=EME`/`MS`/`TEP` and a
            // stray `SAT_NAME` is making a different claim about how it got
            // there, and that claim is not this op's to withdraw.
            if rec
                .prop_mode
                .as_deref()
                .is_some_and(|p| p.trim().eq_ignore_ascii_case("SAT"))
            {
                rec.prop_mode = None;
                // …and the bird's uplink goes with the bird (#163).
                unsplit_satellite_legs(rec);
            }
        }
    }
    true
}

/// Set — or CLEAR — by hand the DXCC entity `rec` counts toward: ADIF `DXCC`, the number the
/// awards count a contact by before its call. An old log's record that carries none (a 1×1 call
/// like K1N, which cty.dat places in the United States whatever year it was) counts as the entity
/// the operator names.
///
/// `Some(code)` sets the number, `None` clears it so the contact counts by its call again, and
/// NOT CALLING THIS leaves it alone — the satellite tag's three states ([`sat_tagged`]), for its
/// reason: the edit form reads a blank as "leave alone", so a clear has to be something the
/// operator says.
///
/// LoTW's number, kept beside the log's where LoTW confirmed the contact under another entity
/// ([`LOTW_DXCC_FIELD`]), is never overwritten: it still counts, and the Awards view lists the
/// two. A number that agrees with it drops it, as a LoTW download that agrees does
/// ([`crate::reconcile::reconcile_lotw`]). A clear leaves the log holding LoTW's, as a LoTW
/// download fills a contact that has none: LoTW's counts wherever the log keeps it.
///
/// `COUNTRY` follows the number: `country` is the name the number this leaves gives the contact,
/// or its call's entity where it is left with none, so the two never disagree. `None` leaves it
/// as it is. Only this, the operator's own change, writes it — a contact the operator does not
/// touch keeps the `COUNTRY` it was stored with.
///
/// ⚠️ It does not check the number names an entity, nor name the country — that table is
/// `propagation`'s, which the caller consults ([`sat_tagged`] leaves its own list to its caller
/// the same way).
///
/// ★ THE one implementation of [`LogOp::SetDxcc`] (SPEC-2 v3 §4.6).
pub(crate) fn dxcc_set(rec: &mut QsoRecord, dxcc: Option<u32>, country: Option<&str>) {
    let lotw = record_lotw_dxcc(rec);
    rec.dxcc = dxcc.or(lotw);
    if lotw.is_some() && rec.dxcc == lotw {
        set_extra(rec, LOTW_DXCC_FIELD, None);
    }
    if let Some(country) = country {
        rec.country = Some(country.to_string());
    }
}

/// Stamp `status` on `rec`'s `service` leg: what that connector answered the last time this
/// contact was pushed to it.
///
/// ★ THE one implementation of [`LogOp::Stamp`] and of the connector stamps (SPEC-2 v3 §4.6).
pub(crate) fn stamped(rec: &mut QsoRecord, service: UploadService, status: UploadStatus) {
    let slot = match service {
        UploadService::Lotw => &mut rec.upload.lotw,
        UploadService::Eqsl => &mut rec.upload.eqsl,
        UploadService::Qrz => &mut rec.upload.qrz,
        UploadService::Clublog => &mut rec.upload.clublog,
    };
    *slot = Some(status);
}

/// Whether `r` is, by the key a connector stamp matches on, the contact `pushed` describes:
/// the same call and band (ASCII case aside), the same mode class, the same UTC day. One
/// predicate for the named push and the unnamed one, so the two cannot drift apart — and one
/// for a `Logbook` and the station's plan on the store's rows (SPEC-2 v3 C19).
pub fn same_push_key(r: &QsoRecord, pushed: &QsoRecord) -> bool {
    r.call.eq_ignore_ascii_case(&pushed.call)
        && r.band.eq_ignore_ascii_case(&pushed.band)
        && crate::reconcile::mode_class(&r.mode) == crate::reconcile::mode_class(&pushed.mode)
        && r.when_unix / 86_400 == pushed.when_unix / 86_400
}

/// ADIF file header (`<EOH>`-terminated) — `pub` so an upload payload can be built
/// as `adif_header()` + N×`adif_record()` (TQSL needs a full ADIF file, not bare
/// records).
pub fn adif_header() -> String {
    "Nexus logbook\n<ADIF_VER:5>3.1.8\n<PROGRAMID:5>Nexus\n<EOH>\n".to_string()
}

/// `s` with each run of line breaks (CR, LF, CRLF, blank lines) turned into one space.
fn one_line(s: &str) -> std::borrow::Cow<'_, str> {
    if !s.contains(['\r', '\n']) {
        return std::borrow::Cow::Borrowed(s);
    }
    let mut out = String::with_capacity(s.len());
    let mut in_break = false;
    for ch in s.chars() {
        if ch == '\r' || ch == '\n' {
            if !in_break {
                out.push(' ');
            }
            in_break = true;
        } else {
            out.push(ch);
            in_break = false;
        }
    }
    std::borrow::Cow::Owned(out)
}

/// One `<FIELD:len>value` tag.
fn field(name: &str, val: &str) -> String {
    format!("<{}:{}>{}", name, val.len(), val)
}

/// A `APP_TEMPO_UL_*` upload-state field as `"{outcome}|{when}|{detail}"` (or empty
/// if `None`).
///
/// ⛔ All three parts are tokens this file defines — see [`UploadDetail`]. Nothing a service
/// said reaches here, because this string is exported inside the TQSL-signed LoTW batch.
fn upload_field(name: &str, st: &Option<UploadStatus>) -> String {
    match st {
        Some(s) => field(
            name,
            &format!(
                "{}|{}|{}",
                s.outcome.code(),
                s.when_unix,
                s.detail.map(UploadDetail::code).unwrap_or("")
            ),
        ),
        None => String::new(),
    }
}

/// Who a serialized record is being written FOR — the one thing that decides whether the
/// operator's private note rides along.
///
/// ⭐ **The product already makes a two-field promise and only the wire broke it.** The log row
/// labels `COMMENT` "Comment (shared on the QSL)" and `NOTES` "Private note"
/// (`logbook.row.notes.title` / `.private`, in all five shipped languages, with a "has a
/// private note" ARIA flag beside it). The labels were right; the emission was not — every
/// logbook service got the private note verbatim.
///
/// ⛔ **THE DEFAULT IS WITHHELD, AND THAT IS THE WHOLE MECHANISM.** [`adif_record`] — the name
/// anyone reaches for, and the one every future connector will reach for — is the OUTBOUND
/// one. Keeping the note takes saying so, with [`adif_record_own_log`]. The alternative shape
/// (a plain `adif_record` beside an opt-in `adif_record_for_upload`) is exactly what lets the
/// next person adding a connector pick the wrong one, and picking wrong there is a breach of
/// a promise the UI made in five languages.
///
/// The inverted risk is real but it is the survivable one: miss an OWN-LOG site and the
/// operator loses a note from their own ADIF mirror — visible to them, and not a publication.
/// Miss an OUTBOUND site and the note is on someone else's server forever.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Audience {
    /// The operator's own record as Nexus holds it — the store's own round trips, the edit
    /// history, the integrity re-derivations of a row. Everything they typed, and what Nexus keeps
    /// beside it for its own use.
    OwnLog,
    /// The operator's own record as it LEAVES Nexus while staying theirs: `log.adi`, every file
    /// export (the Logbook's, an operator's, an activation's, the selected rows) and the logging
    /// programs Nexus hands a contact to (DXKeeper, HRD Logbook). [`Self::OwnLog`] less what is
    /// Nexus's alone: the path it graded for a contact ([`path_stamp`]), the model's opinion,
    /// which Nexus keeps in the operator's log for its own use and lets out nowhere.
    OwnFile,
    /// Anything Nexus sends off the machine BY ITSELF: every logbook service (QRZ, ClubLog,
    /// eQSL, HRDLog.net, Cloudlog/Wavelog, LoTW) and the broadcast sinks. Private fields are
    /// withheld.
    Outbound,
}

/// The operator's OWN copy of a record — every field they typed, private note included.
///
/// For `log.adi`, the file exports, and anything that must reproduce those bytes. Everything
/// else wants [`adif_record`], which withholds the private fields.
pub fn adif_record_own_log(r: &QsoRecord) -> String {
    adif_record_for(r, Audience::OwnLog)
}

/// The operator's own record for anything that leaves Nexus while staying theirs: `log.adi`,
/// every file export, and the logging programs on their machine ([`Audience::OwnFile`]). Their
/// private note and everything they typed, without the path Nexus graded.
pub fn adif_record_own_file(r: &QsoRecord) -> String {
    adif_record_for(r, Audience::OwnFile)
}

/// ★ The operator's own record for a logging program on their own machine (DXKeeper, HRD
/// Logbook): [`adif_record_own_log`], private note included, but **never a grid for the distance
/// and the map only** ([`counted_grid`]), nor its marks. Such a program counts the grid toward
/// VUCC and its own totals, and can upload the contact itself (operator decision, 2026-10-27).
/// An IOTA reference Nexus filled at log time goes like any other (operator ruling, 2026-11-10).
pub fn adif_record_own_logger(r: &QsoRecord) -> String {
    if !callbook::is_map_only_grid(r) {
        return adif_record_own_file(r);
    }
    let mut kept = r.clone();
    kept.grid = None;
    callbook::unmark_callbook_filled(&mut kept, "GRIDSQUARE");
    adif_record_own_file(&kept)
}

/// One QSO as an ADIF record, **safe to send** — the private note is withheld.
///
/// This is the default on purpose; see [`Audience`]. To write the operator's own log, say so
/// with [`adif_record_own_log`].
pub fn adif_record(r: &QsoRecord) -> String {
    adif_record_for(r, Audience::Outbound)
}

/// ★ One QSO for ANOTHER logging program (#600): the standard ADIF fields of
/// [`adif_record_own_logger`] and nothing else — every application-defined field (`APP_…`) left
/// out, Nexus's own and any an import carried in from elsewhere alike.
///
/// Built on the record a logging program on the operator's own machine is handed, because that
/// is this file's audience ([`Audience::OwnFile`]): the private note goes, and a grid for the map
/// only does not (the operator decision recorded on [`adif_record_own_logger`]). Every field a
/// service is denied beyond those two is an `APP_` one, so it is gone here anyway. `COMMENT` goes
/// on one line, as ADIF's String type has it, for a program that reads the standard strictly.
/// A program that does not know an `APP_` field may say so for every record; this file gives it
/// nothing to say. Loaded back into Nexus it matches the contacts it came from by call, band, mode
/// and time ([`Logbook::import_adif`]), as any other logger's file does; what only the `APP_`
/// fields carried (upload stamps, the record's id) is not in it, which is why the full export
/// stays the backup.
pub fn adif_record_plain(r: &QsoRecord) -> String {
    let lined = r.comment.as_deref().map(one_line);
    if let Some(std::borrow::Cow::Owned(c)) = lined {
        let mut kept = r.clone();
        kept.comment = Some(c);
        return without_app_fields(&adif_record_own_logger(&kept));
    }
    without_app_fields(&adif_record_own_logger(r))
}

/// `rec` — one record as [`adif_record_for`] writes it — less every field whose name starts with
/// `APP_`. Steps field by field on each tag's own length, so a value holding a `<` is never read
/// as a tag.
fn without_app_fields(rec: &str) -> String {
    let mut out = String::with_capacity(rec.len());
    let mut rest = rec;
    while let Some(open) = rest.find('<') {
        out.push_str(&rest[..open]);
        let tag = &rest[open..];
        let Some(close) = tag.find('>') else {
            out.push_str(tag);
            return out;
        };
        let mut spec = tag[1..close].split(':');
        let name = spec.next().unwrap_or("");
        let len = spec
            .next()
            .and_then(|n| n.parse::<usize>().ok())
            .unwrap_or(0);
        let Some(whole) = tag.get(..close + 1 + len) else {
            out.push_str(tag);
            return out;
        };
        if !name.to_ascii_uppercase().starts_with("APP_") {
            out.push_str(whole);
        }
        rest = &tag[whole.len()..];
    }
    out.push_str(rest);
    out
}

/// #163: the BAND a record goes out under when it is a CROSS-BAND split — a satellite contact,
/// whose uplink and downlink are on different bands — or `None` for every other record, which
/// writes its own band as BAND as it always has.
///
/// ADIF pairs BAND with FREQ (the logging station's TRANSMIT frequency) and BAND_RX with FREQ_RX
/// (its receive frequency); TQSL checks each pair, and LoTW matches a satellite contact on its
/// uplink band. Inside Nexus the record's [`band`](QsoRecord::band) is the RECEIVE leg, the band
/// awards, Needed, B4 and dupes count it on, and nothing there changes: the writer takes BAND
/// from FREQ and writes the record's band as BAND_RX, and [`parse_adif`] maps BAND_RX back.
///
/// Only when that is provably what the record holds: a receive leg on the record's own band, and
/// a transmit leg on another band of the table. A row an older build imported with the uplink as
/// its band (BAND_RX parked in `extra`), a same-band split, an off-table uplink — `None`, written
/// exactly as before.
fn cross_band_tx_band(r: &QsoRecord) -> Option<&'static str> {
    let rx = r.freq_rx_mhz.filter(|v| v.is_finite() && *v > 0.0)?;
    if !(r.freq_mhz.is_finite() && r.freq_mhz > 0.0) || r.band.is_empty() {
        return None;
    }
    let tx_band = query::ui_band_for_mhz(r.freq_mhz);
    let rx_band = query::ui_band_for_mhz(rx);
    (!tx_band.is_empty()
        && !tx_band.eq_ignore_ascii_case(&r.band)
        && rx_band.eq_ignore_ascii_case(&r.band))
    .then_some(tx_band)
}

/// The shared body of the two public serializers. PRIVATE on purpose: a third public name
/// taking the audience as an argument is a third thing for the next person to pick wrong.
fn adif_record_for(r: &QsoRecord, audience: Audience) -> String {
    let (y, mo, d, h, mi, s) = datetime_utc(r.when_unix);
    let mut out = String::new();
    out.push_str(&field("CALL", &r.call));
    // `Some("")` is the same malformed shape as an empty MODE below — an import that
    // carried the tag with nothing in it. Filter rather than emit `<GRIDSQUARE:0>`.
    // A grid for the distance and the map only stays in the operator's own log and goes to no
    // service ([`counted_grid`]).
    let withheld = audience == Audience::Outbound && callbook::is_map_only_grid(r);
    if let Some(g) = r
        .grid
        .as_ref()
        .filter(|g| !g.trim().is_empty() && !withheld)
    {
        out.push_str(&field("GRIDSQUARE", g));
    }
    if let Some(c) = &r.country {
        out.push_str(&field("COUNTRY", c));
    }
    // ⭐ **The duplicate-`STATE` guard, and the ruling behind it: the EXCHANGE WINS,
    // and it writes once** (§2.1.1). `r.state` is the DXCC/callbook resolver's guess;
    // a received QSO-party `QTH` that matched the `us_ca` domain is what the other
    // operator actually TOLD me on the air, which is the contest's own datum and what
    // a log checker compares. Two writers, one tag — and a duplicate hands TQSL the
    // "undefined territory" the `MY_GRIDSQUARE` guard below already names. Same shape
    // as that one: the contest column is written and the resolver's is skipped.
    let contest_adif: &[(String, String)] = r
        .contest
        .as_deref()
        .map(|c| c.adif.as_slice())
        .unwrap_or(&[]);
    let contest_wrote = |tag: &str| contest_adif.iter().any(|(t, _)| t == tag);
    if let Some(st) = r.state.as_ref().filter(|_| !contest_wrote("STATE")) {
        out.push_str(&field("STATE", st));
    }
    // BAND only when we have one: a record made on an off-band-table dial (a 47 GHz
    // transverter shot, a satellite leg above the table) carries band = "", and
    // `<BAND:0>` with an empty value is exactly the malformed field LoTW/TQSL reject —
    // FREQ below still identifies the RF. Same absent-not-guessed rule as FREQ.
    //
    // #163: A CROSS-BAND SPLIT — a satellite contact — goes out as TQSL and LoTW read one: BAND
    // the band of FREQ (the uplink, what we transmitted on) and BAND_RX the record's own band (the
    // downlink, which is the band Nexus counts the contact on). See [`cross_band_tx_band`].
    let tx_band = cross_band_tx_band(r);
    if let Some(tx) = tx_band {
        out.push_str(&field("BAND", tx));
        out.push_str(&field("BAND_RX", &r.band));
    } else if !r.band.is_empty() {
        out.push_str(&field("BAND", &r.band));
    }
    // FREQ only when we actually have one. Imported QSOs (QRZ/LoTW give BAND, not frequency)
    // carry freq_mhz = 0, and `<FREQ:8>0.000000` is not a valid amateur frequency — Swisslog,
    // DXKeeper and other loggers REJECT a zero-frequency record on import, which is how an
    // operator's oldest imported contacts silently fail to land in the destination logbook.
    // BAND alone is valid ADIF (every logger derives the band from it), so omit FREQ rather
    // than emit a zero that gets the whole record thrown away.
    if r.freq_mhz.is_finite() && r.freq_mhz > 0.0 {
        out.push_str(&field("FREQ", &format!("{:.6}", r.freq_mhz)));
    }
    // FREQ_RX — the RECEIVE leg of a split contact, and only when there is one. Same
    // absent-not-guessed rule as FREQ and BAND above: a simplex contact emits nothing here,
    // because `<FREQ_RX>` equal to `<FREQ>` is not a harmless duplicate — it is a claim that
    // the QSO was worked split, carried into every logger the export lands in.
    if let Some(rx) = r.freq_rx_mhz.filter(|v| v.is_finite() && *v > 0.0) {
        out.push_str(&field("FREQ_RX", &format!("{rx:.6}")));
    }
    // A mode whose own spelling is not in the ADIF Mode enumeration rides as its REGISTERED
    // PARENT + a SUBMODE. The enumeration is CLOSED (47 values; "DATA" is not among them —
    // that exists only inside LoTW), so a bare <MODE:9>TempoFast is rejected outright by
    // TQSL: its cascade is MODE%SUBMODE -> SUBMODE -> MODE, all three miss, and the record
    // is dropped with "Invalid MODE". SUBMODE is data type String and is explicitly NOT
    // validated against its enumeration, so a parent MODE + an unregistered SUBMODE is
    // spec-legal today with no coordination.
    // The parent comes from the table, it is NOT always MFSK: MFSK is the honest family for
    // the Tempo protocols and FT2 (TempoFast is 4-CPM h=1/2 BT=0.3, the same continuous-phase
    // FSK family as FST4 (4-GFSK), which already lives under MFSK), but FreeDV's parent is
    // DIGITALVOICE and the VARA family's is DYNAMIC — see `adif_submode` for #68.
    // APP_TEMPO_MODE preserves the exact protocol for round-trip fidelity into our own log;
    // it is never the primary carrier, because an APP_-only mode is invisible to every
    // uploader.
    // ⛔ AND MODE OBEYS THE SAME ABSENT-NOT-EMPTY RULE AS BAND AND FREQ ABOVE (operator
    // review of 1.15.0, finding A4). An imported record whose source omitted MODE — which a
    // spreadsheet or paper-log conversion ordinarily does — stored `mode = ""` and
    // re-exported as `<MODE:0>`: a present-but-zero-length ENUMERATION field, which is
    // exactly the malformed shape the two guards above exist to avoid. Omitting it is both
    // honest and safer; a reader that needs a mode can see there is none.
    match adif_submode(&r.mode).filter(|_| freedv_parent(r).is_none()) {
        Some((parent, sub)) => {
            out.push_str(&field("MODE", parent));
            out.push_str(&field("SUBMODE", sub));
            out.push_str(&field("APP_TEMPO_MODE", &r.mode));
        }
        None => {
            if let Some(mode) = adif_mode(r) {
                out.push_str(&field("MODE", mode));
            }
            // SSB's sideband, which the log holds as its SUBMODE ([`canonical`]), is written
            // beside it — where the pair above writes every other submode — and not again among
            // the passthrough fields at the end.
            if let Some(side) = ssb_sideband(r) {
                out.push_str(&field("SUBMODE", side));
            }
        }
    }
    out.push_str(&field("QSO_DATE", &format!("{y:04}{mo:02}{d:02}")));
    // NEVER assert a time nobody measured: an imported record with no time of
    // day used to re-emit <TIME_ON:6>000000 as fact on every export and upload,
    // and LoTW/eQSL (which match on time) then held it unmatched forever.
    if r.time_known {
        out.push_str(&field("TIME_ON", &format!("{h:02}{mi:02}{s:02}")));
    }
    // TIME_OFF / QSO_DATE_OFF — the contact's end (closing 73/RR73), when recorded.
    if let Some(off) = r.time_off_unix {
        let (oy, omo, od, oh, omi, os) = datetime_utc(off);
        out.push_str(&field("QSO_DATE_OFF", &format!("{oy:04}{omo:02}{od:02}")));
        out.push_str(&field("TIME_OFF", &format!("{oh:02}{omi:02}{os:02}")));
    }
    if let Some(rs) = &r.rst_sent {
        out.push_str(&field("RST_SENT", rs));
    }
    if let Some(rr) = &r.rst_rcvd {
        out.push_str(&field("RST_RCVD", rr));
    }
    if let Some(n) = &r.name {
        out.push_str(&field("NAME", n));
    }
    if let Some(q) = &r.qth {
        out.push_str(&field("QTH", q));
    }
    // COMMENT is an ADIF String, which has no line breaks (NOTES below is the MultilineString).
    // The comment box never stores one, but an imported comment keeps what its file had, so a
    // service gets it on one line. The operator's own log keeps it exactly as stored.
    if let Some(c) = &r.comment {
        match audience {
            Audience::OwnLog | Audience::OwnFile => out.push_str(&field("COMMENT", c)),
            Audience::Outbound => out.push_str(&field("COMMENT", &one_line(c))),
        }
    }
    // ⛔ THE PRIVATE FIELD — the only one this function withholds, and the reason [`Audience`]
    // exists. `COMMENT` directly above is labelled "shared on the QSL" and goes everywhere;
    // `NOTES` is labelled "Private note" and must not leave the machine. It cannot arrive by
    // another door: the parser CONSUMES the tags it models (`f.remove("NOTES")`), so an
    // imported NOTES lands here and never in `extra`.
    if let Some(n) = r.notes.as_ref().filter(|_| audience != Audience::Outbound) {
        out.push_str(&field("NOTES", n));
    }
    if let Some(p) = r.tx_power {
        out.push_str(&field("TX_PWR", &format!("{p}")));
    }
    // Award-relevant identity carried through imports: the NUMERIC entity id,
    // the satellite pair LoTW requires for satellite credit, and who operated /
    // which station logged it.
    if let Some(x) = r.dxcc {
        out.push_str(&field("DXCC", &x.to_string()));
    }
    if let Some(p) = &r.prop_mode {
        out.push_str(&field("PROP_MODE", p));
    }
    if let Some(sn) = &r.sat_name {
        out.push_str(&field("SAT_NAME", sn));
    }
    if let Some(op) = &r.operator {
        out.push_str(&field("OPERATOR", op));
    }
    if let Some(sc) = &r.station_callsign {
        out.push_str(&field("STATION_CALLSIGN", sc));
    }
    if let Some(g) = &r.my_grid {
        out.push_str(&field("MY_GRIDSQUARE", g));
    }
    if let Some(rig) = &r.my_rig {
        out.push_str(&field("MY_RIG", rig));
    }
    // Emit each confirming channel FAITHFULLY (the old two-bool collapse
    // rewrote paper cards as LOTW_QSL_RCVD on every save). Legacy in-memory
    // records (bools set, per-source empty) keep the old best-guess emission
    // so their round-trip is unchanged until a sync refreshes them.
    if r.qsl_rcvd.any() {
        if r.qsl_rcvd.card {
            out.push_str(&field("QSL_RCVD", "Y"));
        }
        if r.qsl_rcvd.lotw {
            out.push_str(&field("LOTW_QSL_RCVD", "Y"));
        }
        if r.qsl_rcvd.eqsl {
            out.push_str(&field("EQSL_QSL_RCVD", "Y"));
        }
        if r.qsl_rcvd.qrz {
            // QRZ Logbook native confirmation. APP_-namespaced so other loggers ignore it and it
            // never masquerades as an award-grade QSL_RCVD; round-trips back to `qrz` on import.
            out.push_str(&field("APP_QRZLOG_STATUS", "C"));
        }
    } else if r.award_confirmed {
        out.push_str(&field("LOTW_QSL_RCVD", "Y"));
    } else if r.confirmed {
        out.push_str(&field("EQSL_QSL_RCVD", "Y"));
    }
    // Operator-declared OUTBOUND QSL request (I sent a card/request) — standard
    // ADIF so any logger imports it. Emitted only when actually sent; the via/date
    // ride along when recorded. NOT a confirmation.
    if r.qsl_sent.sent {
        out.push_str(&field("QSL_SENT", "Y"));
        if let Some(via) = r.qsl_sent.via {
            out.push_str(&field("QSL_SENT_VIA", via.code()));
        }
        if let Some(ts) = r.qsl_sent.date_unix {
            let (sy, smo, sd, ..) = datetime_utc(ts);
            out.push_str(&field("QSLSDATE", &format!("{sy:04}{smo:02}{sd:02}")));
        }
    }
    // The operator's WITHDRAWAL of a sent mark, when they made one. Standard ADIF has no way
    // to say "deliberately not sent" — absence is the only spelling, and absence is also what
    // "never sent" looks like — so the decision rides an APP_ field beside the `APP_TEMPO_UL_*`
    // upload stamps. Without it the clear would live only until the next restart, and the next
    // import of a pre-clear export would put the mark back (see `QslSent::merge`).
    //
    // Full seconds, not a QSLSDATE-style date: it is compared against `QSLSDATE` midnights to
    // decide which came later, and a same-day clear must still beat that day's sent mark.
    // Emitted only while the record is actually cleared — a re-send retires the decision, so
    // there is never a stale one in the file.
    if !r.qsl_sent.sent {
        if let Some(ts) = r.qsl_sent.cleared_unix {
            out.push_str(&field("APP_TEMPO_QSL_SENT_CLEARED", &ts.to_string()));
        }
    }
    // Credit state round-trips so a reconciled log re-exports its granted/applied
    // awards (and re-imports back to the same state).
    if !r.credit_granted.is_empty() {
        out.push_str(&field("CREDIT_GRANTED", &r.credit_granted.join(",")));
    }
    if !r.credit_submitted.is_empty() {
        out.push_str(&field("CREDIT_SUBMITTED", &r.credit_submitted.join(",")));
    }
    // Outbound upload state (APP_-namespaced; other loggers ignore it).
    out.push_str(&upload_field("APP_TEMPO_UL_LOTW", &r.upload.lotw));
    out.push_str(&upload_field("APP_TEMPO_UL_EQSL", &r.upload.eqsl));
    out.push_str(&upload_field("APP_TEMPO_UL_QRZ", &r.upload.qrz));
    out.push_str(&upload_field("APP_TEMPO_UL_CLUBLOG", &r.upload.clublog));
    // eQSL's upload again, in the fields every logger reads: `EQSL_QSL_SENT` "Y" ("uploaded to,
    // and accepted by, the online service") and `EQSL_QSLSDATE`, the stamp's day, when eQSL took
    // the contact or already held it. Never "N", which ADIF defines as "do not upload" and no
    // stamp says. Each only where the record carries none of its own: one imported from another
    // logger carries that logger's, written from `extra` below, and a field twice is undefined
    // territory (the `MY_GRIDSQUARE` guard's reason). A mark with no date writes no date. Only on
    // a copy that leaves Nexus: the operator's own copy ([`Audience::OwnLog`]) carries the stamp
    // itself, and read back these would be fields of the record's own, so it would not round-trip.
    if let Some(sent) = r.upload.eqsl.as_ref().filter(|s| {
        audience != Audience::OwnLog
            && matches!(
                s.outcome,
                UploadOutcome::Accepted | UploadOutcome::Duplicate
            )
    }) {
        if extra_field(r, "EQSL_QSL_SENT").is_none() {
            out.push_str(&field("EQSL_QSL_SENT", "Y"));
            if sent.when_unix > 0 && extra_field(r, "EQSL_QSLSDATE").is_none() {
                let (sy, smo, sd, ..) = datetime_utc(sent.when_unix as u64);
                out.push_str(&field("EQSL_QSLSDATE", &format!("{sy:04}{smo:02}{sd:02}")));
            }
        }
    }
    // Parks/Summits On The Air — standard ADIF so pota.app / the SOTA DB accept the
    // export. POTA (and WWFF) → SIG/SIG_INFO, each beside its dedicated field (*_POTA_REF,
    // *_WWFF_REF); SOTA → its dedicated *_SOTA_REF fields.
    out.push_str(&ota_fields(OTA_MY_TAGS, &r.ota.my_program, &r.ota.my_ref));
    out.push_str(&ota_fields(
        OTA_THEIR_TAGS,
        &r.ota.their_program,
        &r.ota.their_ref,
    ));
    // IOTA island-group reference — the standard ADIF `IOTA` field, so exports round-trip
    // and upload cleanly (LoTW/QRZ/ClubLog all recognize it). One Nexus filled at log time from a
    // spot or the callbook goes like one typed (operator ruling, 2026-11-10); its mark does not.
    if let Some(iota) = r
        .ota
        .iota
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        out.push_str(&field("IOTA", iota));
    }
    // Contest provenance — the standard ADIF contest fields under their real names,
    // and the exchange vectors under the four `APP_NEXUS_*` tags (ADIF's
    // application-defined namespace). ⚠️ The write list is NOT the read list.
    // `parse_contest` consumes the tags it names; the exchange's own standard columns
    // ([`ContestFields::adif`]) are written here and deliberately read back as the
    // ordinary ADIF they are — `STATE` into `state`, `MY_ARRL_SECT` and friends into
    // `extra`, re-emitted from there exactly once. That is the honest shape, not a
    // gap: see the field's own doc comment, which is where this is explained.
    out.push_str(&contest_fields(r));
    // The record's identity (APP_-namespaced; other loggers ignore it, and one that drops it
    // hands back a row the next load gives a provisional id).
    if let Some(id) = &r.id {
        out.push_str(&field("APP_NEXUS_ID", &id.to_string()));
    }
    // Fields this build does not model, preserved from import verbatim — see
    // [`QsoRecord::extra`]. Emitted last so modelled fields always lead; SSB's sideband was
    // written beside its MODE.
    let sideband_written = ssb_sideband(r).is_some();
    for (k, v) in &r.extra {
        if sideband_written && k == "SUBMODE" {
            continue;
        }
        // Written beside BAND above; a passthrough copy would be a second one.
        if tx_band.is_some() && k == "BAND_RX" {
            continue;
        }
        // Which own-station fields Nexus filled itself is for its own LoTW upload, never a
        // service's business ([`SELF_FILLED_FIELD`]); nor is which fields a callbook filled
        // ([`callbook::CALLBOOK_FILLED_FIELD`], [`callbook::MAP_ONLY_GRID_FIELD`]).
        // Nor the path Nexus graded for a new contact ([`path_stamp`]): the model's opinion,
        // not the operator's antenna data, and no service's business. Nor which program a
        // contact came in from ([`VIA_FIELD`]): Nexus's own bookkeeping.
        if audience == Audience::Outbound
            && (k == SELF_FILLED_FIELD
                || k == callbook::CALLBOOK_FILLED_FIELD
                || k == offer::OFFER_HELD_FIELD
                || k == callbook::MAP_ONLY_GRID_FIELD
                || k == VIA_FIELD
                || path_stamp::is_path_field(k))
        {
            continue;
        }
        // The graded path leaves Nexus by no door: not in a file, not to a logging program.
        if audience == Audience::OwnFile && path_stamp::is_path_field(k) {
            continue;
        }
        // Nor ever a history-only tag ([`history::HISTORY_ONLY_PREFIX`]), for any audience: only a
        // build from before it could have left one in the passthrough, and a read heals it
        // ([`history::heal_history_only`]); this keeps it out of every file and upload anyway.
        if k.starts_with(history::HISTORY_ONLY_PREFIX) {
            continue;
        }
        // Nor a tag the contest exchange already wrote (`contest_fields` writes every non-empty
        // one): a confirmation download used to fill a CQ zone or county here beside the one
        // the station sent, and the file then carried two, which can disagree. The exchange's
        // is the one [`record_field`] reads; the other stays in the store.
        if contest_adif.iter().any(|(t, cv)| t == k && !cv.is_empty()) {
            continue;
        }
        // A card still to go and a sent mark cannot both be written: ADIF holds one `QSL_SENT`,
        // and a sent mark is the later truth ([`qsl_card_queued`]).
        if r.qsl_sent.sent && k == QSL_QUEUE_FIELD {
            continue;
        }
        // Nor a `WWFF_REF` / `MY_WWFF_REF` a WWFF side already wrote ([`ota_fields`]): a row
        // imported before Nexus knew the field holds the logger's copy here beside its side, and
        // one that disagrees with the side ([`take_ota_side`] keeps it). The file carries one,
        // the side's; the other stays in the store, as a contest tag the exchange wrote does.
        if wwff_side_writes(r, k) {
            continue;
        }
        out.push_str(&field(k, v));
    }
    out.push_str("<EOR>\n");
    out
}

/// The contest half of [`adif_record`] — every tag omitted when it has nothing to say,
/// so a record with `contest: None` (and one whose contest block is empty) writes
/// exactly the bytes it wrote before this existed.
fn contest_fields(r: &QsoRecord) -> String {
    let Some(c) = r.contest.as_deref() else {
        return String::new();
    };
    let mut out = String::new();
    let mut text = |name: &str, val: &str| {
        if !val.is_empty() {
            out.push_str(&field(name, val));
        }
    };
    text("CONTEST_ID", &c.contest_id);
    if let Some(n) = c.stx {
        text("STX", &n.to_string());
    }
    if let Some(s) = &c.stx_string {
        text("STX_STRING", s);
    }
    if let Some(n) = c.srx {
        text("SRX", &n.to_string());
    }
    if let Some(s) = &c.srx_string {
        text("SRX_STRING", s);
    }
    // The exchange's own standard columns, already directed (§2.1.1). Written before
    // the `APP_NEXUS_*` carrier so a reader that stops at the modelled fields still
    // gets the section, the county and the state under the tags every logger knows.
    //
    // ⭐ Minus a received grid, name or QTH the record already wrote from its own field: the
    // duplicate-`STATE` guard's other half, the other way round. A contact merged before the
    // merge moved those into the record's own fields still holds them here, and once the
    // operator gives it a grid of their own in the Logbook (an edit keeps the stored contest
    // block) the upload would carry two conflicting `GRIDSQUARE` tags. The field is the one the
    // operator can edit, so it wins; [`record_field`] reads them in the same order.
    let wrote_own = |tag: &str| {
        let own = match tag {
            "GRIDSQUARE" => &r.grid,
            "NAME" => &r.name,
            "QTH" => &r.qth,
            _ => return false,
        };
        own.as_deref().is_some_and(|v| !v.trim().is_empty())
    };
    for (tag, val) in &c.adif {
        if !wrote_own(tag) {
            text(tag, val);
        }
    }
    text("APP_NEXUS_SESSION", &c.session);
    text("APP_NEXUS_QID", &c.qid);
    text(
        "APP_NEXUS_MYEX",
        &crate::contest::carrier::encode_pairs(&c.sent),
    );
    text(
        "APP_NEXUS_EX",
        &crate::contest::carrier::encode_pairs(&c.rcvd),
    );
    out
}

/// The read direction of [`contest_fields`] — `remove` for every tag it names, in the
/// same order.
///
/// ⚠️ **Not every tag [`contest_fields`] writes, and the difference is deliberate.**
/// The exchange's own standard columns ([`ContestFields::adif`]) are emitted there and
/// NOT restored here: they are ordinary ADIF, so on re-import `STATE` lands in
/// [`QsoRecord::state`] and `MY_ARRL_SECT` and friends land in [`QsoRecord::extra`],
/// and a re-export writes each exactly once from there. That field's doc comment has
/// the reasoning. An earlier wording here claimed the two lists were one and that no
/// tag written could reach `extra`; two reviews read it as a round-trip guarantee it
/// never was.
///
/// `None` when the record carried not one of them, which is nearly every record in a
/// lifetime log: a `Some` here is a claim that this contact belonged to a contest, and
/// an empty block would make that claim of every ordinary QSO.
fn parse_contest(f: &mut std::collections::HashMap<String, String>) -> Option<Box<ContestFields>> {
    let text = |f: &mut std::collections::HashMap<String, String>, name: &str| -> String {
        f.remove(name)
            .map(|s| s.trim().to_string())
            .unwrap_or_default()
    };
    let contest_id = text(f, "CONTEST_ID");
    let stx = f.remove("STX").and_then(|s| s.trim().parse().ok());
    let stx_string = Some(text(f, "STX_STRING")).filter(|s| !s.is_empty());
    let srx = f.remove("SRX").and_then(|s| s.trim().parse().ok());
    let srx_string = Some(text(f, "SRX_STRING")).filter(|s| !s.is_empty());
    let session = text(f, "APP_NEXUS_SESSION");
    let qid = text(f, "APP_NEXUS_QID");
    let sent = crate::contest::carrier::decode_pairs(&text(f, "APP_NEXUS_MYEX"));
    let rcvd = crate::contest::carrier::decode_pairs(&text(f, "APP_NEXUS_EX"));
    let empty = contest_id.is_empty()
        && stx.is_none()
        && stx_string.is_none()
        && srx.is_none()
        && srx_string.is_none()
        && session.is_empty()
        && qid.is_empty()
        && sent.is_empty()
        && rcvd.is_empty();
    (!empty).then(|| {
        Box::new(ContestFields {
            session,
            contest_id,
            stx,
            stx_string,
            srx,
            srx_string,
            sent,
            rcvd,
            // Not read back: these are ordinary ADIF columns and the parser has
            // already put each where this build models it — `STATE` in `state`, the
            // rest in `extra`. See the field's own doc comment.
            adif: Vec::new(),
            qid,
        })
    })
}

/// Normalize + validate an ADIF `IOTA` reference ("NA-001") — a two-letter continent
/// (AN/AF/AS/EU/NA/OC/SA), a hyphen, then three digits. Returns the uppercased canonical
/// form, or `None` for a malformed value (so junk never counts toward the award).
fn valid_iota(raw: &str) -> Option<String> {
    let s = raw.trim().to_ascii_uppercase();
    let (cont, num) = s.split_once('-')?;
    let cont_ok = matches!(cont, "AN" | "AF" | "AS" | "EU" | "NA" | "OC" | "SA");
    let num_ok = num.len() == 3 && num.bytes().all(|b| b.is_ascii_digit());
    (cont_ok && num_ok).then_some(s)
}

/// Like [`adif_record`] but with the operator's `STATION_CALLSIGN` + `MY_GRIDSQUARE` inserted —
/// required for LoTW to sign against the location EMBEDDED IN THE ADIF (TQSL's "use the location
/// in the ADIF file" mode), the traveling-operator workflow where no named TQSL Station Location
/// exists. Blank identity fields are skipped. Only used on the LoTW upload path, so ordinary ADIF
/// export is unchanged.
pub fn adif_record_with_station(r: &QsoRecord, station_call: &str, my_grid: &str) -> String {
    let base = adif_record(r);
    let mut extra = String::new();
    let call = station_call.trim();
    let grid = my_grid.trim();
    // The record may already carry its own STATION_CALLSIGN (imported multi-op
    // logs) — emitted by adif_record. Don't append a second one: TQSL takes the
    // record's own; a duplicate field is undefined territory.
    if !call.is_empty() && r.station_callsign.is_none() {
        extra.push_str(&field("STATION_CALLSIGN", call));
    }
    // Same duplicate-field guard for MY_GRIDSQUARE: a record carrying its own (#239 modelled
    // it; an import used to park it in `extra`) has it emitted by adif_record already —
    // appending a second, conflicting one hands TQSL undefined territory on the
    // award-signing path. The `extra` check stays for a record built before the field existed;
    // a merged VHF contest contact carries the grid it SENT (a rover's, at that moment) in its
    // contest columns ([`record_field`]), and that one is the contact's too.
    if !grid.is_empty()
        && r.my_grid.is_none()
        && !r.extra.iter().any(|(k, _)| k == "MY_GRIDSQUARE")
        && record_field(r, "MY_GRIDSQUARE").is_none()
    {
        extra.push_str(&field("MY_GRIDSQUARE", grid));
    }
    if extra.is_empty() {
        return base;
    }
    // Insert the station fields just before the record terminator (`<EOR>` is ASCII, so the
    // byte offset from an uppercased search is valid on the original string).
    match base.to_ascii_uppercase().rfind("<EOR>") {
        Some(pos) => format!("{}{}{}", &base[..pos], extra, &base[pos..]),
        None => format!("{base}{extra}"),
    }
}

/// Whether [`ota_fields`] writes `tag` (`WWFF_REF` or `MY_WWFF_REF`) for its side itself: the
/// side is WWFF and names a reference.
fn wwff_side_writes(r: &QsoRecord, tag: &str) -> bool {
    let (program, reference) = match tag {
        "WWFF_REF" => (&r.ota.their_program, &r.ota.their_ref),
        "MY_WWFF_REF" => (&r.ota.my_program, &r.ota.my_ref),
        _ => return false,
    };
    program
        .as_deref()
        .is_some_and(|p| p.eq_ignore_ascii_case("WWFF"))
        && reference.as_deref().is_some_and(|r| !r.is_empty())
}

/// A `WWFF_REF` / `MY_WWFF_REF` in the passthrough that only repeats its WWFF side's reference
/// is taken out: a row imported before Nexus knew the field kept the logger's copy there, and the
/// store hands it back as it was. A value that differs from the side stays (see
/// [`take_ota_side`]); the writer skips it either way ([`wwff_side_writes`]).
pub(crate) fn heal_wwff_twin(r: &mut QsoRecord) {
    let their = r
        .ota
        .their_ref
        .clone()
        .filter(|_| wwff_side_writes(r, "WWFF_REF"));
    let mine = r
        .ota
        .my_ref
        .clone()
        .filter(|_| wwff_side_writes(r, "MY_WWFF_REF"));
    let twin = |side: &Option<String>, v: &str| {
        side.as_deref()
            .is_some_and(|s| s.trim().eq_ignore_ascii_case(v.trim()))
    };
    r.extra.retain(|(k, v)| match k.as_str() {
        "WWFF_REF" => !twin(&their, v),
        "MY_WWFF_REF" => !twin(&mine, v),
        _ => true,
    });
}

/// One OTA side's ADIF tags: `SIG`, `SIG_INFO`, the dedicated `SOTA_REF`, `POTA_REF` and
/// `WWFF_REF`, or the `MY_` five.
pub(crate) struct OtaTags {
    pub sig: &'static str,
    pub sig_info: &'static str,
    pub sota: &'static str,
    pub pota: &'static str,
    pub wwff: &'static str,
}

/// The operator's side.
pub(crate) const OTA_MY_TAGS: OtaTags = OtaTags {
    sig: "MY_SIG",
    sig_info: "MY_SIG_INFO",
    sota: "MY_SOTA_REF",
    pota: "MY_POTA_REF",
    wwff: "MY_WWFF_REF",
};

/// The worked station's side.
pub(crate) const OTA_THEIR_TAGS: OtaTags = OtaTags {
    sig: "SIG",
    sig_info: "SIG_INFO",
    sota: "SOTA_REF",
    pota: "POTA_REF",
    wwff: "WWFF_REF",
};

/// Emit the ADIF fields for one OTA side. SOTA uses its dedicated `*_SOTA_REF` field;
/// every other program (POTA, WWFF) uses the generic `SIG`/`SIG_INFO` pair, POTA and WWFF
/// each with their dedicated field beside it. Empty when not activating/hunting that side.
/// The ADIF `(MODE, SUBMODE)` pair for a mode whose OWN spelling is not in the ADIF Mode
/// enumeration, or `None` for anything already in it (FT8, CW, SSB, RTTY, ...), which is
/// emitted verbatim.
///
/// A PAIR, not a bare submode: the parent used to be hardcoded to `MODE=MFSK` at the call
/// site, which is right for the Tempo protocols and FT2 and wrong for everything else.
/// #68 (rogerloxton) is exactly that gap — FreeDV and VarAC QSOs exported as
/// `<MODE:6>FREEDV` / `<MODE:7>VARA HF`, spellings that miss the Mode enumeration and get
/// the record dropped by TQSL for the same reason a bare `<MODE:9>TempoFast` is, and
/// neither of their registered parents is MFSK.
///
/// Uppercase on the wire: TQSL uppercases everything anyway, ADIF enumeration values are
/// case-insensitive, and house style for new submodes is uppercase (FST4W, SCAMP_FAST).
pub(crate) fn adif_submode(mode: &str) -> Option<(&'static str, &'static str)> {
    match mode.trim().to_ascii_uppercase().as_str() {
        "TEMPOFAST" => Some(("MFSK", "TEMPOFAST")),
        "TEMPODEEP" => Some(("MFSK", "TEMPODEEP")),
        // ⭐ FT2 RIDES HERE FOR THE SAME REASON THE TEMPO MODES DO, and leaving it
        // out would have LOST CONTACTS. FT2 is Decodium's mode, not WSJT-X's, so it
        // is in neither the ADIF MODE enumeration nor TQSL's own mode table — a
        // bare <MODE:3>FT2 misses all three legs of the MODE%SUBMODE -> SUBMODE ->
        // MODE cascade and the record is DROPPED with "Invalid MODE", exactly as
        // the writer's note above describes for TempoFast.
        //
        // MFSK is the honest family here too, not a flag of convenience: FT2 is
        // 4-GFSK at 41.67 baud — the same continuous-phase FSK family as FST4,
        // which already lives under MFSK, and as FT4, whose symbol time it halves.
        "FT2" => Some(("MFSK", "FT2")),
        // JS8 is a registered ADIF SUBMODE under MFSK (JS8Call logs it that way too); a bare
        // MODE=JS8 misses the MODE enumeration and TQSL drops it, exactly as for FT2.
        "JS8" => Some(("MFSK", "JS8")),
        // ⭐⭐ THE WSJT-X FAMILY, AND THIS TABLE WAS THE ONLY HALF OF THE ROUND TRIP MISSING
        // THEM (operator-review finding A1, 2026-09-21; operator approved the fix same day).
        //
        // FT4, Q65, FST4 and FST4W are registered ADIF **submodes of MFSK**, exactly as FT2
        // and JS8 above are — and `promoted_submode` below has listed all four since it was
        // written. So Nexus READ `<mode:4>MFSK <submode:3>FT4` correctly, stored mode="FT4",
        // and then WROTE it back as a bare `<MODE:3>FT4`: a one-directional loss, with the
        // knowledge sitting forty lines further down the same file.
        //
        // `Tier::Ft4` is a TRANSMITTING tier, so this was not an import-only edge — every FT4
        // contact Nexus logged itself went out this way, to log.adi, the QRZ insert, eQSL, the
        // TQSL/LoTW batch, Club Log, the HRD datagram and the WSJT-X type-12 LoggedADIF
        // datagram that JTAlert and Log4OM read. A bare FT4 misses the MODE enumeration and so
        // misses all three legs of the MODE%SUBMODE -> SUBMODE -> MODE cascade, which is the
        // same failure this table's own notes describe for TempoFast and FT2.
        //
        // WSJT-X is this project's standard for the FT modes and writes precisely this, naming
        // the same four (logbook/logbook.cpp): FT4, FST4 and Q65 take `<mode:4>MFSK` plus a
        // submode, everything else takes a bare mode. FST4W rides with FST4.
        "FT4" => Some(("MFSK", "FT4")),
        "Q65" => Some(("MFSK", "Q65")),
        "FST4" => Some(("MFSK", "FST4")),
        "FST4W" => Some(("MFSK", "FST4W")),
        // JTTY, WSJT-X's keyboard mode: a submode of MFSK since ADIF 3.1.8. An older log's bare
        // `MODE=JTTY` (WSJT-X's own spelling) is still read as JTTY, as any bare MODE is.
        "JTTY" => Some(("MFSK", "JTTY")),
        // -- The phone SIDEBAND (operator report, 2026-09-15) ------------------------
        // The sideband a phone contact was worked on is what HRD and the other loggers
        // track, and until now nothing here recorded it: a phone QSO was stored and
        // exported as plain SSB, so no record Nexus wrote — the local log, the export, or
        // the QRZ/LoTW/ClubLog/eQSL push, which all share this writer — said upper or
        // lower. What a given site then DISPLAYS for a submode-less SSB record is its own
        // business and is not asserted here; the defect on this side is that the sideband
        // was never emitted at all.
        //
        // This is the one entry in this table with NO guesswork in it. The parent is
        // certain, and unlike TEMPOFAST or a bare VARA the submode spelling is REGISTERED:
        // `SSB -> LSB, USB` is the Mode enumeration's own submode column (ADIF 3.0.4,
        // 2013-08-04, the release that introduced SUBMODE; still so in 3.1.7).
        //
        // The direction that matters is the one the rest of the table already takes — the
        // sideband must NOT reach MODE. MODE's data type is *Enumeration* and neither
        // spelling is in it, so a bare `<MODE:3>USB` misses all three legs of TQSL's
        // MODE%SUBMODE -> SUBMODE -> MODE cascade and the record is DROPPED; SUBMODE's data
        // type is *String* ("use enumeration values for interoperability"), which is why the
        // sideband is safe there. That trap was already REACHABLE before this entry existed:
        // an imported Log4OM/N1MM row writes USB/LSB in MODE, `import_adif` stores it as-is,
        // and the export re-emitted it verbatim straight into it.
        //
        // `APP_TEMPO_MODE` (emitted by the caller for every pair here) is what carries the
        // sideband back through our own file on import — `promoted_submode` deliberately
        // still does NOT promote a phone submode, so a FOREIGN logger's SSB+USB row keeps
        // MODE=SSB and round-trips its submode verbatim through `extra`, exactly as before.
        //
        // The log itself now holds every such contact in that foreign shape, SSB with the
        // sideband in `extra` ([`canonical`]), so a contact in the log reaches these two only
        // if something wrote it without going through the log.
        "USB" => Some(("SSB", "USB")),
        "LSB" => Some(("SSB", "LSB")),
        // -- #68 (rogerloxton): FreeDV and VarAC ------------------------------------
        // Neither program's mode name is a MODE value; both are SUBMODE values whose
        // parent IS in the enumeration. FreeDV's parent is DIGITALVOICE (it is digital
        // voice, and the awards/propagation side already classes FREEDV as Phone —
        // that classification reads `QsoRecord::mode`, which this does not touch).
        "FREEDV" | "FREE DV" => Some(("DIGITALVOICE", "FREEDV")),
        // Every VARA variant hangs off DYNAMIC. The registered submode spellings carry
        // the variant, and VARA FM carries its SPEED as part of the name — so an exact
        // typed spelling gets the exact registered submode.
        "VARA HF" | "VARAHF" => Some(("DYNAMIC", "VARA HF")),
        "VARA FM 1200" | "VARAFM1200" => Some(("DYNAMIC", "VARA FM 1200")),
        "VARA FM 9600" | "VARAFM9600" => Some(("DYNAMIC", "VARA FM 9600")),
        "VARA SATELLITE" | "VARASATELLITE" | "VARA SAT" => Some(("DYNAMIC", "VARA SATELLITE")),
        // Bare "VARA" / "VARA FM": the PARENT is certain (all of them are DYNAMIC), the
        // registered submode is not — bare "VARA" does not say HF, FM or satellite, and
        // "VARA FM" is registered only with a speed. Guessing one would put a bit rate
        // nobody measured in somebody else's database, so the operator's own words ride
        // as an unregistered SUBMODE instead: MODE=DYNAMIC is what makes the record land
        // (TQSL's cascade falls through an unmatched SUBMODE to it), which is the same
        // ground TEMPOFAST stands on.
        "VARA" => Some(("DYNAMIC", "VARA")),
        "VARA FM" | "VARAFM" => Some(("DYNAMIC", "VARA FM")),
        _ => None,
    }
}

/// Submodes the PARSER promotes to the record's mode — the reverse of
/// [`adif_submode`]'s cascade, plus the WSJT-X family submodes that are
/// first-class modes here (WSJT-X writes FT4/Q65/FST4/FST4W as MODE=MFSK +
/// SUBMODE). Returns the canonical in-app spelling.
///
/// Deliberately NOT every SUBMODE: Log4OM-style phone submodes (SSB+USB/LSB)
/// must not rename phone rows — SSB is the mode the log carries and the one we
/// should keep storing, and the sideband spellings already meet each other in
/// [`dedup_mode`], so promoting them would buy nothing.
/// The registry of SUBMODE values that are safe to adopt as a row's actual mode on the way
/// back IN — i.e. exactly those whose next export re-emits a valid parent `MODE` + `SUBMODE`
/// pair through [`adif_submode`]. Anything not here stays as its parent MODE, because
/// re-emitting an unregistered value as a bare `<MODE>` is what TQSL rejects outright.
/// fldigi's PSK submodes are adopted too, by [`psk_submode`], which has its own way back out.
///
/// `pub(crate)` for the contest journal, which faced the identical read-side loss: see
/// `fieldday::FieldDayLog::merge_adif`.
pub(crate) fn promoted_submode(sub: &str) -> Option<&'static str> {
    match sub.trim().to_ascii_uppercase().as_str() {
        "TEMPOFAST" => Some("TempoFast"),
        "TEMPODEEP" => Some("TempoDeep"),
        "FT4" => Some("FT4"),
        // The read side of the FT2 cascade above — without it our own export
        // re-imports as bare "MFSK" and the mode is lost on the next full save.
        "FT2" => Some("FT2"),
        // The read side of the JS8 pair above, and how JS8Call itself logs it. Without it a
        // JS8Call import was stored as bare "MFSK", a contact no window could say the mode of.
        "JS8" => Some("JS8"),
        "Q65" => Some("Q65"),
        "FST4" => Some("FST4"),
        "FST4W" => Some("FST4W"),
        "JTTY" => Some("JTTY"),
        _ => None,
    }
}

/// The submodes of `PSK` in the ADIF Mode enumeration (3.1.6), in its spelling. fldigi, where most
/// PSK contacts are logged, writes each of its PSK modes as `MODE=PSK` plus one of these.
const ADIF_PSK_SUBMODES: [&str; 60] = [
    "8PSK125",
    "8PSK125F",
    "8PSK125FL",
    "8PSK250",
    "8PSK250F",
    "8PSK250FL",
    "8PSK500",
    "8PSK500F",
    "8PSK1000",
    "8PSK1000F",
    "8PSK1200F",
    "FSK31",
    "PSK10",
    "PSK31",
    "PSK63",
    "PSK63F",
    "PSK63RC4",
    "PSK63RC5",
    "PSK63RC10",
    "PSK63RC20",
    "PSK63RC32",
    "PSK125",
    "PSK125C12",
    "PSK125R",
    "PSK125RC10",
    "PSK125RC12",
    "PSK125RC16",
    "PSK125RC4",
    "PSK125RC5",
    "PSK250",
    "PSK250C6",
    "PSK250R",
    "PSK250RC2",
    "PSK250RC3",
    "PSK250RC5",
    "PSK250RC6",
    "PSK250RC7",
    "PSK500",
    "PSK500C2",
    "PSK500C4",
    "PSK500R",
    "PSK500RC2",
    "PSK500RC3",
    "PSK500RC4",
    "PSK800C2",
    "PSK800RC2",
    "PSK1000",
    "PSK1000C2",
    "PSK1000R",
    "PSK1000RC2",
    "PSKAM10",
    "PSKAM31",
    "PSKAM50",
    "PSKFEC31",
    "QPSK31",
    "QPSK63",
    "QPSK125",
    "QPSK250",
    "QPSK500",
    "SIM31",
];

/// A submode of `PSK` ([`ADIF_PSK_SUBMODES`]) in the enumeration's spelling, or `None`.
///
/// ⭐ NOT IN [`promoted_submode`], ON PURPOSE. A row read as `MODE=PSK SUBMODE=PSK31` is stored as
/// PSK31, the mode it was, but the PSK cockpit stores its own contacts as PSK31 and QPSK31 too, and
/// writes them as a bare `<MODE:5>PSK31`. A pair in [`adif_submode`] would move every one of those
/// as well. So the imported row keeps its own SUBMODE (in `extra`, verbatim, as before), and the
/// writer puts `MODE=PSK` back for a row whose SUBMODE still names its mode ([`psk_parent`]): the
/// export, and every upload, carry the contact in the shape it arrived in.
fn psk_submode(sub: &str) -> Option<&'static str> {
    let up = sub.trim().to_ascii_uppercase();
    ADIF_PSK_SUBMODES.into_iter().find(|s| *s == up)
}

/// `PSK` for a row stored as a PSK submode whose own SUBMODE names that mode: one read as
/// `MODE=PSK` plus the submode ([`psk_submode`]), written back under its parent as it came. A row
/// with no SUBMODE, as the PSK cockpit logs them, keeps its bare MODE.
fn psk_parent(r: &QsoRecord) -> Option<&'static str> {
    let (_, sub) = r.extra.iter().find(|(k, _)| k == "SUBMODE")?;
    (psk_submode(&r.mode).is_some() && sub.trim().eq_ignore_ascii_case(r.mode.trim()))
        .then_some("PSK")
}

/// The MODE [`adif_record`] writes for `r` — the parent of a registered pair, the parent a
/// passthrough SUBMODE asks for, or the stored mode itself — or `None` when the row has no mode
/// (an empty MODE is omitted, never written as `<MODE:0>`).
pub(crate) fn adif_mode(r: &QsoRecord) -> Option<&str> {
    match adif_submode(&r.mode).filter(|_| freedv_parent(r).is_none()) {
        Some((parent, _)) => Some(parent),
        None if r.mode.trim().is_empty() => None,
        None => Some(
            psk_parent(r)
                .or_else(|| freedv_parent(r))
                .unwrap_or(&r.mode),
        ),
    }
}

/// `DIGITALVOICE` for a FreeDV row read as `MODE=DIGITALVOICE SUBMODE=FREEDV` from another
/// logger: stored as FREEDV with that SUBMODE kept, and written back under its parent as it came,
/// the SUBMODE among the passthrough fields where it always was. A FreeDV row of Nexus's own (no
/// SUBMODE kept) takes the ordinary pair and its APP_TEMPO_MODE.
fn freedv_parent(r: &QsoRecord) -> Option<&'static str> {
    let (_, sub) = r.extra.iter().find(|(k, _)| k == "SUBMODE")?;
    (r.mode.trim().eq_ignore_ascii_case("FREEDV") && sub.trim().eq_ignore_ascii_case("FREEDV"))
        .then_some("DIGITALVOICE")
}

/// The sideband of an SSB contact — the `USB` or `LSB` the log holds as its SUBMODE
/// ([`canonical`]), as written — or `None` for any other row.
fn ssb_sideband(r: &QsoRecord) -> Option<&str> {
    if !r.mode.trim().eq_ignore_ascii_case("SSB") {
        return None;
    }
    let (_, sub) = r.extra.iter().find(|(k, _)| k == "SUBMODE")?;
    let side = sub.trim();
    (side.eq_ignore_ascii_case("USB") || side.eq_ignore_ascii_case("LSB")).then_some(sub.as_str())
}

/// The passthrough SUBMODE of a row an edit has just given a new mode ([`edited`]). A PSK submode
/// follows the row to its new PSK mode, so an fldigi PSK31 contact corrected to PSK63 is still
/// written `MODE=PSK SUBMODE=PSK63` ([`psk_parent`]). Any other is kept only while this file's
/// tables still make it a submode of the new mode (USB under SSB, PSK31 under a bare PSK).
/// Otherwise it goes: a record with no SUBMODE is valid ADIF, and one whose SUBMODE contradicts
/// its MODE is not.
fn submode_for_new_mode(rec: &mut QsoRecord) {
    let Some(at) = rec.extra.iter().position(|(k, _)| k == "SUBMODE") else {
        return;
    };
    let mode = rec.mode.trim();
    let sub = rec.extra[at].1.trim();
    if psk_submode(sub).is_some() {
        if let Some(new) = psk_submode(mode) {
            rec.extra[at].1 = new.to_string();
            return;
        }
    }
    let still_its_submode = adif_submode(sub)
        .is_some_and(|(parent, _)| parent.eq_ignore_ascii_case(mode))
        || (mode.eq_ignore_ascii_case("PSK") && psk_submode(sub).is_some());
    if !still_its_submode {
        rec.extra.remove(at);
    }
}

fn ota_fields(tags: OtaTags, program: &Option<String>, reference: &Option<String>) -> String {
    let OtaTags {
        sig,
        sig_info,
        sota,
        pota,
        wwff,
    } = tags;
    match (program.as_deref(), reference.as_deref()) {
        (Some(p), Some(r)) if p.eq_ignore_ascii_case("SOTA") => field(sota, r),
        // POTA emits BOTH conventions. SIG/SIG_INFO is what pota.app's own exports use and
        // is understood everywhere, but it is overloaded (WWFF and special events use it
        // too), which is exactly why ADIF 3.1.4 added the dedicated POTA_REF/MY_POTA_REF.
        // Loggers that key on the dedicated field — HRDLog among them — see no park at all
        // from SIG_INFO alone. Emitting both is safe: an ADIF reader ignores tags it does
        // not know. (Our own parser already READS POTA_REF; this closes the read/write gap.)
        // ⛔ **A TWO-FER IS TWO PARKS, AND `MY_SIG_INFO` HOLDS ONE** (operator review of
        // 1.15.0, finding A2). This wrote the pair as a single value —
        // `<MY_SIG_INFO:15>US-1234,US-5678` — so the lifetime log, and every upload built
        // on it (QRZ, Club Log, eQSL, any handed-out .adi), named a park that resolves to
        // nothing. `adif_for_activation` already gets this right by rewriting `my_ref` to
        // the one park being submitted, which is why the POTA submission was correct and
        // only the lifetime log was wrong — the rule was enforced in exactly one place.
        //
        // The DEDICATED field keeps the whole list: this file's own parser documents
        // `POTA_REF` as a field that "may hold a comma list, verbatim", so the two-fer is
        // not lost — it moves to the tag that can represent it.
        (Some(p), Some(r)) if p.eq_ignore_ascii_case("POTA") => {
            let first = r
                .split([',', ';'])
                .map(str::trim)
                .find(|s| !s.is_empty())
                .unwrap_or("");
            field(sig, p) + &field(sig_info, first) + &field(pota, r)
        }
        // WWFF the same way: `SIG`/`SIG_INFO`, which every logger reads, and the dedicated
        // `WWFF_REF` ADIF has carried since 3.1.3, which a WWFF-aware logger keys on.
        (Some(p), Some(r)) if p.eq_ignore_ascii_case("WWFF") => {
            field(sig, p) + &field(sig_info, r) + &field(wwff, r)
        }
        (Some(p), Some(r)) => field(sig, p) + &field(sig_info, r),
        _ => String::new(),
    }
}

/// One RFC-4180 CSV cell (quote if it contains a comma, quote, or newline).
fn csv_cell(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// Import dedup identity: call (upper) + band (lower) + mode (canonical spelling,
/// see [`dedup_mode`]) + the exact contact second.
/// Needs-grade (preserves distinct QSOs, ignores re-imports), not award-grade.
type DedupKey = (String, String, String, u64);
/// Import-dedup identity: call + band + mode + the EXACT contact time. It once keyed
/// on the UTC *day* (`when_unix / 86_400`), which silently dropped genuinely distinct
/// QSOs that share a day — a rover working the same station from two grids hours apart,
/// or any second QSO after a band/opening change (measured: 35% of a real rover log,
/// 511 of an 11k master log). Keying on the exact second still collapses a true
/// re-import (identical timestamps) while preserving those distinct contacts. A
/// same-QSO pair whose sources disagree by a few seconds is now kept twice — benign
/// over-retention the operator can merge, versus the old silent data loss.
fn dedup_key(r: &QsoRecord) -> DedupKey {
    (
        r.call.to_ascii_uppercase(),
        // The band the contact is COUNTED on ([`counted_band`]): a satellite contact an older
        // build imported (uplink as its band, BAND_RX parked) and the same row read now (mapped
        // onto its downlink) are one contact, so a re-import or a restore finds it.
        counted_band(r).to_ascii_lowercase(),
        dedup_mode(&r.mode),
        r.when_unix,
    )
}

/// [`dedup_key`] under each band in [`known_bands`] other than the one it is counted on — the
/// other keys a row is found by, and looks for its twin by.
fn twin_keys(r: &QsoRecord) -> Vec<DedupKey> {
    let own = dedup_key(r);
    known_bands(r)
        .into_iter()
        .filter(|b| *b != own.1)
        .map(|b| {
            let mut k = own.clone();
            k.1 = b;
            k
        })
        .collect()
}

/// Canonical mode SPELLING for [`dedup_key`] — the sideband names USB and LSB are
/// spellings of one mode, not modes of their own. ADIF says phone is `MODE=SSB` with
/// the sideband as a SUBMODE, but plenty of loggers write USB/LSB in the MODE field,
/// so a log round-tripped through one of them came back as a second copy of every
/// phone QSO. Folding them costs no discrimination: the key already carries the exact
/// second, and one station cannot be worked twice on one band in one second.
///
/// Nothing else is folded, on purpose. AM/FM/digital voice are genuinely different
/// modes, and the data modes are handled by the legacy-MFSK bridge in
/// [`Logbook::import_adif`] — keying on [`crate::reconcile::mode_class`] instead would
/// make every data mode one token, and since a row with no `TIME_ON` parks at
/// 00:00:00, two distinct digital QSOs with one station on one band on one date would
/// collapse and one real contact would vanish. Over-retention is the failure this
/// module prefers.
fn dedup_mode(mode: &str) -> String {
    let m = mode.trim().to_ascii_uppercase();
    match m.as_str() {
        "USB" | "LSB" => "SSB".to_string(),
        // Same provably-one-mode rule: BPSK31 is a common logger spelling of ADIF's
        // PSK31 (the B is the modulation the mode already means). The #31 record's last
        // unfolded example; the broad data-mode respellings stay handled by the
        // legacy-MFSK bridge in import_adif, and everything else stays unfolded —
        // over-retention remains the failure this module prefers.
        "BPSK31" => "PSK31".to_string(),
        _ => m,
    }
}

/// How many dated snapshots the `backups/` ring keeps. Ten is roughly a fortnight of an
/// active operator's saves — long enough that "my log looks wrong" is still recoverable when
/// they notice, short enough that the folder stays something a person can read. It is the
/// bound that normally binds; the byte ceiling below takes over for a very large log.
const BACKUP_KEEP: usize = 10;

/// The floor of the byte ceiling over the whole `backups/` ring (see [`backup_total_cap`]). For
/// a log of ~26,000 QSOs — about 7 MB — 64 MiB is ~9 snapshots: the ceiling binds before the
/// count does exactly when a snapshot is expensive, and the count binds first for the ordinary
/// few-thousand-QSO log (~600 KB, well under). Either way the folder is bounded by a number,
/// not by "prune when it feels big".
const BACKUP_TOTAL_BYTES: u64 = 64 * 1024 * 1024;

/// How many copies of the log the ring's byte ceiling makes room for, however big the log is.
const BACKUP_LOG_COPIES: u64 = 4;

/// The byte ceiling over the `backups/` ring for a log of `log_len` bytes: room for
/// [`BACKUP_LOG_COPIES`] copies of it, and never less than [`BACKUP_TOTAL_BYTES`].
///
/// A fixed 64 MiB was sized for the biggest logs of its day. A lifetime log of 150,000 contacts
/// is a 64 MB `log.adi`, and under a fixed ceiling its ring held ONE copy — so the day a delete
/// or a lost row shrank the log, the pre-shrink copy replaced yesterday's, and "what did my
/// log look like last week" had no answer. Four copies of the log is several days of history at
/// any size (operator ruling, 2026-09-23: about +192 MB beside a 150,000-contact log, +640 MB
/// beside 500,000).
fn backup_total_cap(log_len: u64) -> u64 {
    BACKUP_TOTAL_BYTES.max(log_len.saturating_mul(BACKUP_LOG_COPIES))
}

/// Wall clock, Unix seconds. `0` if the system clock is before the epoch — a nonsense stamp
/// is still a usable file name, and a backup must never fail over a clock.
fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Whether two files hold the same bytes. Length first (one `stat` each), so only a genuine
/// length match pays for the read. Any IO error answers `false` — "cannot prove they match"
/// must fall through to taking the snapshot, never to skipping it.
fn same_file_contents(a: &Path, b: &Path) -> bool {
    let (Ok(ma), Ok(mb)) = (std::fs::metadata(a), std::fs::metadata(b)) else {
        return false;
    };
    if ma.len() != mb.len() {
        return false;
    }
    match (std::fs::read(a), std::fs::read(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// What the safety-copy gates read as a log's records: the whole slice when it has no header
/// ([`import::header_end`] finds no `<EOH>` tag), otherwise everything after the FIRST `<EOH>`
/// text. Byte-level (and case-insensitive, as ADIF tags are) so it can answer "does this file
/// carry records?" for a log whose text is NOT valid UTF-8: that question is what
/// [`Logbook::backup_once`] and the pre-SQLite copy gate on, and answering it on a decoded string
/// is what made a CP1253 log look empty and skip its own safety copy.
///
/// Deliberately the LARGER of two readings, never the parser's split. A header-less log whose
/// note says `<EOH>` is all body (the copy the first-text reading used to skip). But where the
/// walk loses step — a header field stating more bytes than it has — it can step over the real
/// tag onto a later note's `<EOH>` and read an empty body in a file whose records follow the
/// first `<EOH>`; that file had its copy before the walk, and a gate may only ever add copies.
/// The walk's tag is never earlier than the first `<EOH>` text, so this body holds the walk's.
fn body_after_eoh(bytes: &[u8]) -> &[u8] {
    if import::header_end(bytes).is_none() {
        return bytes;
    }
    match bytes
        .windows(5)
        .position(|w| w.eq_ignore_ascii_case(b"<EOH>"))
    {
        Some(i) => &bytes[i + 5..],
        None => bytes,
    }
}

/// Minimal ADIF parser: reads `<NAME:len>value` tags, splitting records on
/// `<EOR>`. Tolerant of the header (everything up to `<EOH>` is skipped).
/// Re-key a LoTW report's bare `QSL_RCVD` onto the LoTW channel (#180).
///
/// A LoTW status report carries a plain `<QSL_RCVD:1>Y` — not `LOTW_QSL_RCVD`; the project's
/// own LoTW fixture is the proof. Parsed by FIELD NAME alone that landed in
/// [`QslRcvd::card`], so every LoTW confirmation an operator fetched was recorded — and
/// re-exported — as a paper card they never received.
///
/// ⚠️ THE FIELD NAME IS NOT THE DISCRIMINATOR, AND THAT IS THE WHOLE POINT. `QSL_RCVD` in a
/// hand-imported third-party ADIF genuinely IS a paper card, so this can never be a global
/// remap of the field: it keys off the FETCH SOURCE — the documented status banner a LoTW
/// report begins with, the same marker [`crate::lotw::is_lotw_adif`] validates the download
/// with. An eQSL report (its own `EQSL_QSL_RCVD`), a QRZ fetch and every hand import miss the
/// banner and are untouched, which is why this sits at the REPORT boundary and not in
/// `parse_adif` or [`Logbook::import_adif`].
///
/// Award credit is identical either way — [`QslRcvd::award`] accepts card and LoTW alike — so
/// nothing here moves an award count. What it fixes is the truth of the claim: the badge the
/// operator reads, and the confirmation channel an export asserts to every other logger.
///
/// Deliberately a MOVE, not a copy: a LoTW report is not evidence of a card, and leaving
/// `card` set would export the same false claim it was written to stop. A card already held
/// on the LOGGED record is untouched — this only rewrites the incoming report rows, and
/// [`QslRcvd::merge`] is monotonic.
///
/// The date each confirmation carries moves with it, for the same reason: LoTW spells it a bare
/// `QSLRDATE`, the paper card's tag, and it is LoTW's received date — `LOTW_QSLRDATE`.
fn lotw_channel_fixup(text: &str, incoming: &mut [QsoRecord]) {
    if !crate::lotw::is_lotw_adif(text) {
        return;
    }
    for r in incoming.iter_mut() {
        if let Some(date) = extra_value(r, CARD_RCVD_DATE).map(str::to_string) {
            r.extra.retain(|(k, _)| k != CARD_RCVD_DATE);
            if !date.is_empty() {
                fill_extra(r, "LOTW_QSLRDATE", date);
            }
        }
        if r.qsl_rcvd.card {
            r.qsl_rcvd.card = false;
            r.qsl_rcvd.lotw = true;
            // The derived booleans are unchanged by construction (both channels are
            // award-grade), but recompute rather than assume — they are what the awards
            // path reads.
            r.confirmed = r.qsl_rcvd.any();
            r.award_confirmed = r.qsl_rcvd.award();
        }
    }
}

/// An eQSL InBox's rows as what they are: cards OTHER stations sent.
///
/// eQSL's DownloadInBox spec puts `QSL_SENT` ("always Y") and `QSL_SENT_VIA` ("always E") on
/// every row, the SENDER's side of the card. Parsed by field name they became the operator's own
/// outbound mark ([`QslSent`]), and the merge adopts a sent mark a contact lacks, so every contact
/// a sync or Check confirmations matched showed "QSL sent, electronic" and exported it to every
/// other logger. An InBox row brings no sent mark.
///
/// A row from a listener (`APP_EQSL_SWL`, "only present if sender is SWL and then always Y") is
/// no QSO: it neither confirms a contact nor names one the log lacks, so it is dropped. Nexus's
/// InBox request does not filter listeners out (eQSL's `HamOnly`).
///
/// Every other row is a card sent to the operator, so it confirms its contact by eQSL with or
/// without `EQSL_QSL_RCVD`: the spec sends that field (and `EQSL_QSLRDATE`) only "if we have
/// stored the date this record was added", so an older card carries neither.
///
/// The sender's message (`QSLMSG`, or `QSLMSG_INTL` with international characters) is renamed
/// [`crate::eqsl::MESSAGE`] (`APP_NEXUS_EQSL_QSLMSG`): ADIF's `QSLMSG` is the message on the card the
/// operator SENDS, and an export or a re-upload would pass the sender's words off as theirs.
///
/// Keyed on the FETCH SOURCE, as [`lotw_channel_fixup`] is, for the same reason: the same fields
/// in another program's ADIF are that program's own, and [`crate::reconcile`]'s sent-mark merge is
/// what a shared log's recovery from disk needs, so neither the parse nor the merge can do this.
fn eqsl_inbox_fixup(text: &str, incoming: &mut Vec<QsoRecord>) {
    if !crate::eqsl::is_eqsl_adif(text) {
        return;
    }
    incoming.retain(|r| {
        !r.extra
            .iter()
            .any(|(k, v)| k == "APP_EQSL_SWL" && v.trim().eq_ignore_ascii_case("Y"))
    });
    for r in incoming.iter_mut() {
        r.qsl_sent = QslSent::default();
        // eQSL is no award channel, so `award_confirmed` is unchanged; an Authenticity-Guaranteed
        // mark stays the card's own field.
        r.qsl_rcvd.eqsl = true;
        r.confirmed = r.qsl_rcvd.any();
        let message = ["QSLMSG_INTL", "QSLMSG"]
            .into_iter()
            .filter_map(|name| extra_field(r, name))
            .find(|m| !m.trim().is_empty())
            .map(str::to_string);
        r.extra.retain(|(k, _)| k != "QSLMSG" && k != "QSLMSG_INTL");
        set_extra(r, crate::eqsl::MESSAGE, message);
    }
}

/// A confirmation report's rows exactly as [`Logbook::merge_report`] reads them: the parse, a
/// LoTW report's bare `QSL_RCVD` on the LoTW channel ([`lotw_channel_fixup`]), and an eQSL
/// InBox's cards without their senders' sent marks or its listeners' reports
/// ([`eqsl_inbox_fixup`]). For a reader that must never disagree with the merge about which
/// channel a row confirms: a check of a download against the log ([`crate::reconcile::check`]).
pub fn report_rows(text: &str) -> Vec<QsoRecord> {
    let mut incoming = parse_adif(text);
    lotw_channel_fixup(text, &mut incoming);
    eqsl_inbox_fixup(text, &mut incoming);
    incoming
}

/// The records an ADIF text holds, as every import reads them — a pure parse: nothing deduped,
/// no id minted (a record carries the id it brought, if any). What a bulk change reads the calls
/// and ids of before it is planned on the rows of those calls (SPEC-2 v3 C19 Part B).
pub fn parse_adif(text: &str) -> Vec<QsoRecord> {
    parse_adif_spans(text)
        .into_iter()
        .map(|(rec, _)| rec)
        .collect()
}

/// The calls of the records a `log.adi`'s text holds, and each record's id as a load of the file
/// gives it — its own, or a provisional one from its text ([`Logbook::reconcile_disk_except`]'s
/// ids): what a take-in of the file is planned by, on the rows of those calls (SPEC-2 v3 C19).
pub fn file_calls_and_ids(text: &str) -> (Vec<String>, Vec<RecordId>) {
    let mut rows = parse_adif_spans(text);
    id::settle_file_ids(rows.iter_mut().map(|(r, span)| (&mut r.id, *span)));
    let ids = rows.iter().filter_map(|(r, _)| r.id).collect();
    (rows.into_iter().map(|(r, _)| r.call).collect(), ids)
}

/// [`parse_adif`], with each record's own text beside it: after the previous `<EOR>` (or the
/// header) through this record's `<EOR>`. A provisional id hashes that span (see `id`).
fn parse_adif_spans(text: &str) -> Vec<(QsoRecord, &str)> {
    // One tokenizer for the import and for its preview and report (`import::adif_records`), so
    // what the preview counts is what the import reads. A tag repeated in one record: the last
    // one wins, as it always has (`collect` into the map inserts in order).
    import::adif_records(text)
        .records
        .into_iter()
        .filter_map(|raw| record_from(raw.fields.into_iter().collect()).map(|rec| (rec, raw.span)))
        .collect()
}

/// ADIF Time: 6 digits HHMMSS **or 4 digits HHMM** — both legal per the spec.
/// The 4-digit form used to be silently discarded to midnight. `.get()` slicing:
/// the value is arbitrary UTF-8 from the file, so a multibyte char inside the
/// fixed offsets must degrade, never panic.
fn parse_adif_time(t: &str) -> Option<(u32, u32, u32)> {
    let t = t.trim();
    let two = |a: usize| t.get(a..a + 2).and_then(|x| x.parse::<u32>().ok());
    match t.len() {
        4 => Some((two(0)?, two(2)?, 0)),
        n if n >= 6 => Some((
            two(0).unwrap_or(0),
            two(2).unwrap_or(0),
            two(4).unwrap_or(0),
        )),
        _ => None,
    }
}

/// Consume an ADIF Y/N flag ("Y" = true). `remove`, not `get`: consumed =
/// modelled, and whatever record_from leaves in the map becomes
/// [`QsoRecord::extra`].
fn take_yes(f: &mut std::collections::HashMap<String, String>, k: &str) -> bool {
    f.remove(k).is_some_and(|v| v.eq_ignore_ascii_case("Y"))
}

/// Consume `QSL_SENT`: `Y` is the sent mark. A card still TO GO — `Q` (queued) or `R` (the other
/// station asked for one), ADIF's own spellings — is left in the record's passthrough, written
/// back as it came and read by [`qsl_card_queued`]: the cards-to-send list, and another logger's
/// queue, survive an import. Anything else (`N`, `I`) is the absence of a mark, as before.
fn take_qsl_sent(f: &mut std::collections::HashMap<String, String>) -> bool {
    if f.get("QSL_SENT").is_some_and(|v| is_card_queue_value(v)) {
        return false;
    }
    take_yes(f, "QSL_SENT")
}

/// The passthrough field that holds a card still to go out (ADIF `QSL_SENT` = `Q` or `R`).
pub const QSL_QUEUE_FIELD: &str = "QSL_SENT";

/// A `QSL_SENT` value that means a paper card is still to go out: `Q` (queued) or `R` (requested).
fn is_card_queue_value(v: &str) -> bool {
    let v = v.trim();
    v.eq_ignore_ascii_case("Q") || v.eq_ignore_ascii_case("R")
}

/// Whether a paper QSL card is waiting to go out for `r`: its `QSL_SENT` says `Q` or `R` and it
/// is not marked sent. A sent mark always wins — a card that went out is not still to go.
pub fn qsl_card_queued(r: &QsoRecord) -> bool {
    !r.qsl_sent.sent && extra_value(r, QSL_QUEUE_FIELD).is_some_and(is_card_queue_value)
}

/// Consume a `*_QSL_RCVD` flag. ADIF's `QSL_Rcvd` enumeration spells a confirmation
/// the importer HOLDS two ways, not one: `Y` (received) and `V` (verified — an award
/// credit has been granted against it), the value Club Log and DXKeeper write for a
/// credited QSO in the logs they export. Reading only `Y` silently demoted exactly
/// the operator's best QSOs to unconfirmed. Everything else is NOT a confirmation
/// and must never promote one — `N`, `R` (requested: asked for, not received) and
/// `I` (ignore/invalid) all stay false. Trimmed, so a padded value from a sloppy
/// export still states what it states.
///
/// LoTW's own report emits only `Y`/`N` (ARRL's published field table), so `V` is
/// about third-party logs, not about a LoTW download.
fn take_confirmed(f: &mut std::collections::HashMap<String, String>, k: &str) -> bool {
    f.remove(k).is_some_and(|v| {
        let v = v.trim();
        v.eq_ignore_ascii_case("Y") || v.eq_ignore_ascii_case("V")
    })
}

/// The one field family whose value a pre-1.11 build could have filled with a service's own
/// words. ADIF tag names are case-insensitive, so the match is too.
const UPLOAD_FIELD_PREFIX: &[u8] = b"APP_TEMPO_UL_";

/// The file name of `p` as the key used in the `.scrubbed` manifest. The copies are the `.bak`
/// anchor and dated ring snapshots, whose names are distinct, so the file name alone is a safe key.
fn file_name_key(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// The `(size, mtime)` signature `stat` reports for `p`, or `None` if it cannot be read. `mtime`
/// is nanoseconds since the Unix epoch; a pre-epoch or unavailable time reads as `0`, which simply
/// makes the copy look "changed" and be re-swept — the safe direction, never a skipped sweep.
fn file_sig(p: &Path) -> Option<(u64, u128)> {
    let m = std::fs::metadata(p).ok()?;
    let mtime = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((m.len(), mtime))
}

/// Read the `.scrubbed` manifest: the `(size, mtime)` of each copy the last sweep confirmed clean,
/// keyed by file name. A missing, unreadable, non-file (a directory), empty, or garbled marker
/// reads as an EMPTY map — nothing is trusted, so every present copy is swept (the safe direction;
/// this is why a stale/foreign/attacker-planted marker cannot suppress a sweep). Lines that do not
/// parse are skipped individually.
fn read_scrub_manifest(marker: &Path) -> BTreeMap<String, (u64, u128)> {
    let mut m = BTreeMap::new();
    let Ok(text) = std::fs::read_to_string(marker) else {
        return m;
    };
    for line in text.lines() {
        let mut f = line.split('\t');
        if let (Some(name), Some(len), Some(mtime)) = (f.next(), f.next(), f.next()) {
            if let (Ok(len), Ok(mtime)) = (len.parse::<u64>(), mtime.parse::<u128>()) {
                if !name.is_empty() {
                    m.insert(name.to_string(), (len, mtime));
                }
            }
        }
    }
    m
}

/// Write the `.scrubbed` manifest — one `name\tsize\tmtime` line per copy confirmed clean this
/// sweep. Best-effort: a marker that cannot be written just means the next load re-stats and, if a
/// copy still differs, re-sweeps (the safe direction). Holds no credential — only file metadata.
fn write_scrub_manifest(marker: &Path, sigs: &BTreeMap<String, (u64, u128)>) {
    let mut text = String::new();
    for (name, (len, mtime)) in sigs {
        // Our own generated copy names contain neither a tab nor a newline.
        text.push_str(name);
        text.push('\t');
        text.push_str(&len.to_string());
        text.push('\t');
        text.push_str(&mtime.to_string());
        text.push('\n');
    }
    let _ = std::fs::write(marker, text.as_bytes());
}

/// Rewrite every `APP_TEMPO_UL_*` value in a raw ADIF byte stream so it holds only tokens
/// this file defines, leaving every other byte exactly as it was. `None` when there was
/// nothing to change — which is the ordinary case, and is what keeps this off the cost of a
/// launch.
///
/// # ⛔ Why this exists ON TOP of the parse-time filter in [`take_upload`]
///
/// That filter cleans what an EXPORT can quote, and nothing else. The bytes stay on disk —
/// and [`Logbook::load`] copies them into the anchor `.bak` before the parser ever runs, so
/// a machine that ran an affected 1.x build has the key in a second file that is never
/// overwritten and never cleaned, plus one copy per snapshot in `backups/`. Cleaning has to
/// happen on the BYTES, upstream of the copy, or it only fixes the file that was going to be
/// rewritten anyway.
///
/// # Why it is a byte rewrite and not a parse-and-re-emit
///
/// Re-emitting from [`parse_adif`] would push the operator's whole log through the very
/// parser whose lossiness the anchor exists to insure against — a scrub that silently drops
/// a record it could not assemble would be a far worse bug than the one it fixes. So this is
/// a copier with one exception: the tail of a stamp no build of this file could have written.
/// Everything else, including a record the parser would refuse and a field in CP1253, is
/// passed through untouched.
///
/// # A well-formed length is trusted; a corrupt one is resynced, never trusted-and-copied
///
/// The scan walks `<NAME:len>value` sequentially and skips each value by its own length, so a
/// stamp-shaped tag QUOTED inside another field's value is data and is left alone. A length that
/// over-runs the whole file (or overflows) is unambiguous corruption — its declared count cannot be
/// believed. It is NOT stopped-at-and-copied-verbatim, because that routes a poisoned stamp AFTER
/// the corruption straight past the scrub and into a fresh anchor (round 7 F5); instead the scan
/// resyncs at the next `<` and keeps going, exactly as [`parse_adif`] does. `<` cannot occur inside
/// a UTF-8 multibyte sequence, and only a corrupt file can over-run the file length, so no
/// well-formed field is ever skipped by the resync.
fn scrub_upload_stamps(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut changed = false;
    let mut pos = 0usize;
    while pos < bytes.len() {
        let Some(rel) = bytes[pos..].iter().position(|&b| b == b'<') else {
            break;
        };
        let open = pos + rel;
        let Some(rel_gt) = bytes[open..].iter().position(|&b| b == b'>') else {
            break;
        };
        let close = open + rel_gt;
        out.extend_from_slice(&bytes[pos..=close]);
        pos = close + 1;

        // `<NAME:len>` or `<NAME:len:TYPE>`. Anything else — `<EOR>`, `<EOH>`, an angle
        // bracket in prose — carries no length and no value to skip.
        let spec = &bytes[open + 1..close];
        let mut parts = spec.split(|&b| b == b':');
        let (Some(name), Some(len_s)) = (parts.next(), parts.next()) else {
            continue;
        };
        let Some(len) = std::str::from_utf8(len_s)
            .ok()
            .and_then(|s| s.parse::<usize>().ok())
        else {
            continue;
        };
        // A length that over-runs the file — or overflows `usize` on an attacker-supplied count
        // (parse_adif's `saturating_add` hazard, but here a bare `pos + len` would panic in debug)
        // — is corrupt. Resync at the next `<` rather than trusting the count: `continue` leaves
        // `pos` just past this tag's `>`, so the loop resumes there and the partial value is copied
        // by the next iteration. See the doc's resync note (round 7 F5/F11).
        let value = match pos.checked_add(len) {
            Some(end) if end <= bytes.len() => {
                let v = &bytes[pos..end];
                pos = end;
                v
            }
            _ => continue,
        };
        match scrubbed_stamp(name, value) {
            None => out.extend_from_slice(value),
            Some(v) => {
                // Re-emit the spec with the new length: drop the header just copied, keep
                // the name and any type suffix byte for byte.
                out.truncate(out.len() - (close - open + 1));
                out.push(b'<');
                out.extend_from_slice(name);
                out.push(b':');
                out.extend_from_slice(v.len().to_string().as_bytes());
                for suffix in spec.split(|&b| b == b':').skip(2) {
                    out.push(b':');
                    out.extend_from_slice(suffix);
                }
                out.push(b'>');
                out.extend_from_slice(&v);
                changed = true;
            }
        }
    }
    out.extend_from_slice(&bytes[pos..]);
    changed.then_some(out)
}

/// The value one `APP_TEMPO_UL_*` field should hold, or `None` to leave it alone. The same
/// decision [`take_upload`] makes on the way in, made on bytes: the outcome and the timestamp
/// are kept, and a detail that is not a [`UploadDetail`] code is dropped.
fn scrubbed_stamp(name: &[u8], value: &[u8]) -> Option<Vec<u8>> {
    if name.len() < UPLOAD_FIELD_PREFIX.len()
        || !name[..UPLOAD_FIELD_PREFIX.len()].eq_ignore_ascii_case(UPLOAD_FIELD_PREFIX)
    {
        return None;
    }
    let mut segs = value.splitn(3, |&b| b == b'|');
    let (Some(outcome), Some(when)) = (segs.next(), segs.next()) else {
        // No separator at all: a value no build of this file ever wrote, and one
        // `take_upload` will refuse whole. Nothing in it can be read back, so nothing in
        // it is worth keeping.
        return (!value.is_empty()).then(Vec::new);
    };
    let detail = segs.next().unwrap_or(b"");
    // The outcome and the timestamp are kept VERBATIM below, so validate them exactly as
    // [`take_upload`] does before trusting them. A stamp whose outcome is not a code, or whose
    // second segment is not a timestamp, is not one any build of this file wrote — a one-pipe
    // `outcome|reason` shape lands here with the service's reason in the `when` slot. `take_upload`
    // refuses such a stamp whole; its bytes cannot be read back, so keep none of them.
    let head_is_a_stamp = std::str::from_utf8(outcome)
        .ok()
        .and_then(UploadOutcome::from_code)
        .is_some()
        && std::str::from_utf8(when)
            .ok()
            .and_then(|w| w.parse::<i64>().ok())
            .is_some();
    if !head_is_a_stamp {
        return (!value.is_empty()).then(Vec::new);
    }
    if detail.is_empty()
        || std::str::from_utf8(detail)
            .ok()
            .and_then(UploadDetail::from_code)
            .is_some()
    {
        return None;
    }
    let mut v = Vec::with_capacity(outcome.len() + when.len() + 2);
    v.extend_from_slice(outcome);
    v.push(b'|');
    v.extend_from_slice(when);
    v.push(b'|');
    Some(v)
}

/// Replace a logbook SAFETY COPY with `bytes`, owner-only, write-tmp + rename.
///
/// Three things, and each is here for its own reason. **Rename**, because a truncate-in-place
/// that dies half way through destroys the copy the operator would be reaching for. **0600 from
/// the first byte**, because a logbook backup has no reader but its owner and the ones written
/// before 1.11 hold whatever QRZ and ClubLog echoed back. The temp is *created* owner-only
/// (`OpenOptions::mode`), not created world-readable and chmod'd after — the tmp can briefly hold
/// a poisoned anchor's raw bytes (the desync branch of [`scrub_upload_stamps`]), and a chmod-after
/// leaves a window, however small, in which every account on the machine could read them. The
/// explicit `set_permissions` after the write is the belt to that suspenders: it pins the exact
/// mode against a slack umask or a stale same-PID tmp. On non-unix the profile dir's ACL governs
/// the mode, exactly as it does the final file's. **Per-process tmp name**, for the same reason
/// [`Logbook::save_at`] uses one: two instances can share one log.
///
/// Not used for `log.adi` itself, which keeps whatever mode the operator's other tools gave
/// it — see [`Logbook::scrub_log_in_place`].
fn replace_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("nexus{}.tmp", std::process::id()));
    let write = (|| {
        #[cfg(unix)]
        {
            use std::io::Write;
            use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
            let mut f = std::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .mode(0o600)
                .open(&tmp)?;
            f.write_all(bytes)?;
            f.set_permissions(std::fs::Permissions::from_mode(0o600))?;
        }
        #[cfg(not(unix))]
        {
            std::fs::write(&tmp, bytes)?;
        }
        std::fs::rename(&tmp, path)
    })();
    if write.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    write
}

/// Consume an `APP_TEMPO_UL_*` upload stamp: "{outcome}|{when}|{detail}".
///
/// # ⛔ THE CLEAN RUNS HERE, ON THE WAY IN
///
/// Writing only [`UploadDetail`] codes says nothing about the bytes ALREADY in the file. Up
/// to and including 1.10.x this tail held QRZ's `REASON` and ClubLog's response body
/// verbatim, so an operator upgrading has whatever those services echoed — an API key
/// among it — sitting in their log today. Keeping what is found would let it ride out
/// through the next TQSL-signed batch, under the operator's own certificate.
///
/// So a tail that is not a class token is DROPPED, and the outcome and timestamp are kept:
/// the operator still learns that this QSO's upload bounced and when, which is the part of
/// the stamp that was ever trustworthy. It happens at parse time, which is upstream of every
/// export — see `a_key_already_in_the_log_is_dropped_when_the_record_is_read`.
fn take_upload(f: &mut std::collections::HashMap<String, String>, k: &str) -> Option<UploadStatus> {
    let v = f.remove(k)?;
    let mut it = v.splitn(3, '|');
    let outcome = UploadOutcome::from_code(it.next()?)?;
    let when_unix = it.next()?.parse::<i64>().ok()?;
    let detail = it.next().and_then(UploadDetail::from_code);
    Some(UploadStatus {
        outcome,
        when_unix,
        detail,
    })
}

/// Consume one OTA side (my_* or their_*): a SOTA ref (dedicated field) takes
/// precedence; else, on a POTA side, the ADIF 3.1.4 dedicated POTA_REF when SIG_INFO
/// agrees with it; else a SIG=POTA/WWFF pair; else a lone POTA_REF (what pota.app's
/// exports carry — may hold a comma list, verbatim); else a lone WWFF_REF.
///
/// On a WWFF side a `WWFF_REF` that agrees with it is consumed ([`ota_fields`] writes it back);
/// one that disagrees, and one beside any other programme, is left in the map like the other
/// programmes' tags below (a parked one beside a WWFF side is kept, never written: see
/// [`wwff_side_writes`]).
///
/// ⛔ **A TWO-FER'S LIST IS IN `POTA_REF`, SO THAT IS WHERE IT IS READ** (the read half of
/// operator-review finding A2). [`ota_fields`] names ONE park in `SIG_INFO` and keeps the whole
/// list in the dedicated field, and this reader took `SIG_INFO` first: every two-fer this build
/// wrote, and every file another logger lays out the same way, read back as its first park, the
/// second gone for good. The list now wins on a POTA side (`SIG` is POTA in any case, or absent)
/// whenever `SIG_INFO` names only parks the list also names — the writer's own shape. A
/// `SIG_INFO` naming a park the list does not (a disagreement, or the same park written with the
/// `@location` suffix ADIF's POTARef type allows) is not settled by the list, and reads as before.
///
/// A side holds ONE programme, so another programme's reference beside the winner — the POTA
/// tags beside a summit, the `POTA_REF` beside a WWFF park — is left in the map: it lands in
/// [`QsoRecord::extra`] and goes back out verbatim, the rule an unpromoted `SUBMODE` already
/// follows. It used to be removed here and dropped. The winner's own tags are consumed, since
/// [`ota_fields`] writes them back.
fn take_ota_side(
    f: &mut std::collections::HashMap<String, String>,
    tags: OtaTags,
) -> (Option<String>, Option<String>) {
    let OtaTags {
        sig,
        sig_info,
        sota,
        pota,
        wwff,
    } = tags;
    let sota_v = f.remove(sota).filter(|s| !s.is_empty());
    let (sig_v, sig_info_v) = (f.remove(sig), f.remove(sig_info));
    let pota_v = f.remove(pota).filter(|s| !s.is_empty());
    let wwff_v = f.remove(wwff).filter(|s| !s.trim().is_empty());
    let parks = |s: &str| -> Vec<String> {
        s.split([',', ';'])
            .map(|p| p.trim().to_ascii_uppercase())
            .filter(|p| !p.is_empty())
            .collect()
    };
    let pota_side = sig_v
        .as_deref()
        .map(str::trim)
        .is_none_or(|p| p.is_empty() || p.eq_ignore_ascii_case("POTA"));
    let list_wins = pota_side
        && pota_v.as_deref().is_some_and(|list| {
            let listed = parks(list);
            sig_info_v
                .as_deref()
                .is_none_or(|info| parks(info).iter().all(|p| listed.contains(p)))
        });
    let mut park = |k: &str, v: Option<String>| {
        if let Some(v) = v.filter(|v| !v.is_empty()) {
            f.insert(k.to_string(), v);
        }
    };
    if let Some(r) = sota_v {
        park(sig, sig_v);
        park(sig_info, sig_info_v);
        park(pota, pota_v);
        park(wwff, wwff_v);
        (Some("SOTA".to_string()), Some(r.to_ascii_uppercase()))
    } else if list_wins {
        park(wwff, wwff_v);
        (
            Some("POTA".to_string()),
            pota_v.map(|r| r.to_ascii_uppercase()),
        )
    } else if let (Some(p), Some(r)) = (sig_v, sig_info_v) {
        if !pota_side {
            park(pota, pota_v);
        }
        // On a WWFF side the dedicated field is the side's own and is consumed when it agrees.
        // `SIG_INFO` wins a disagreement, as it does over `POTA_REF` on a POTA side, and the
        // other value is KEPT, parked, never dropped: the writer skips a parked one beside a WWFF
        // side ([`wwff_side_writes`]), so the file still carries one. Beside any other programme
        // it rides along.
        let agrees = wwff_v
            .as_deref()
            .is_some_and(|w| w.trim().eq_ignore_ascii_case(r.trim()));
        if !(p.trim().eq_ignore_ascii_case("WWFF") && agrees) {
            park(wwff, wwff_v);
        }
        (Some(p.to_ascii_uppercase()), Some(r.to_ascii_uppercase()))
    } else if let Some(r) = pota_v {
        park(wwff, wwff_v);
        (Some("POTA".to_string()), Some(r.to_ascii_uppercase()))
    } else if let Some(r) = wwff_v {
        (
            Some("WWFF".to_string()),
            Some(r.trim().to_ascii_uppercase()),
        )
    } else {
        (None, None)
    }
}

/// Build a record from one ADIF record's fields, CONSUMING the map: every
/// modelled field is `remove`d, and the remainder becomes [`QsoRecord::extra`]
/// verbatim — losslessness by construction, not by a hand-kept census.
fn record_from(mut f: std::collections::HashMap<String, String>) -> Option<QsoRecord> {
    let f = &mut f;
    // TRIMMED at the boundary: a whitespace-padded CALL from a sloppy export
    // otherwise never compares equal to the UI's trimmed edit payload, and an
    // ordinary edit would then read as a callsign CORRECTION — stripping the
    // record's confirmations under the H19 ruling.
    let call = f
        .remove("CALL")
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())?;
    // The county the log held when Nexus exported the file, over the one written for TQSL.
    if let Some(stored) = f.remove(MY_CNTY_STORED_FIELD) {
        f.insert("MY_CNTY".to_string(), stored);
    }
    // `.get()` slicing (not `s[a..b]`): arbitrary UTF-8 from the file — a
    // multibyte char inside the fixed date offsets must degrade, never panic.
    let (y, mo, d) = f
        .remove("QSO_DATE")
        .filter(|s| s.len() >= 8)
        .map(|s| {
            (
                s.get(0..4).and_then(|x| x.parse().ok()).unwrap_or(1970),
                s.get(4..6).and_then(|x| x.parse().ok()).unwrap_or(1),
                s.get(6..8).and_then(|x| x.parse().ok()).unwrap_or(1),
            )
        })
        .unwrap_or((1970, 1, 1));
    // Time of day is OPTIONAL knowledge: absent (or unparseable) TIME_ON keeps
    // the date's midnight anchor for ordering but records `time_known = false`
    // — the writer then emits NO fabricated time and the LoTW/eQSL batches
    // exclude the record. (`time_known` is finalized at the record build below,
    // where the off-time is in scope — see the fabricated-midnight note there.)
    let time_on = f.remove("TIME_ON").as_deref().and_then(parse_adif_time);
    let (h, mi, s) = time_on.unwrap_or((0, 0, 0));
    // Per-source truth first; the two consumption booleans derive from it
    // (any-channel for display, LoTW+paper for award counting — never eQSL/QRZ).
    // A QRZ Logbook FETCH marks a native confirmation in APP_QRZLOG_STATUS=C (some exports use
    // Y). Map that to the QRZ channel — deliberately NOT to `card`, so a QRZ-only confirmation
    // never wrongly earns award credit. The LOTW_QSL_RCVD, EQSL_QSL_RCVD and QSL_RCVD that QRZ
    // re-reports parse to their own channels here, as any file's do; the merge of a QRZ download
    // takes none of them (`reconcile::merge_and_add`).
    let qrz_status = f
        .remove("APP_QRZLOG_STATUS")
        .is_some_and(|v| v.eq_ignore_ascii_case("C") || v.eq_ignore_ascii_case("Y"));
    let qsl_rcvd = QslRcvd {
        card: take_confirmed(f, "QSL_RCVD"),
        lotw: take_confirmed(f, "LOTW_QSL_RCVD"),
        eqsl: take_confirmed(f, "EQSL_QSL_RCVD"),
        qrz: qrz_status,
    };
    let confirmed = qsl_rcvd.any();
    let award_confirmed = qsl_rcvd.award();
    // Operator-declared OUTBOUND QSL request. Absent fields ⇒ default (not sent),
    // matching the QslRcvd legacy tolerance. QSLSDATE is date-only → UTC midnight.
    let qsl_sent = QslSent {
        sent: take_qsl_sent(f),
        via: f.remove("QSL_SENT_VIA").and_then(|v| QslVia::from_code(&v)),
        date_unix: f.remove("QSLSDATE").filter(|s| s.len() >= 8).map(|s| {
            let (sy, smo, sd) = (
                s.get(0..4).and_then(|x| x.parse().ok()).unwrap_or(1970),
                s.get(4..6).and_then(|x| x.parse().ok()).unwrap_or(1),
                s.get(6..8).and_then(|x| x.parse().ok()).unwrap_or(1),
            );
            unix_from_ymdhms(sy, smo, sd, 0, 0, 0)
        }),
        // The operator's withdrawal of a sent mark, if this file carries one. ABSENT IS NOT A
        // CLEAR: a log written before this field existed, and every log from every other
        // program, parse to `None` and behave exactly as they did. Only meaningful while the
        // record is not sent — a file that somehow claims both is read as sent, because the
        // writer only ever emits the decision on a cleared record.
        cleared_unix: f
            .remove("APP_TEMPO_QSL_SENT_CLEARED")
            .and_then(|v| v.trim().parse().ok()),
    };
    let credit_granted = f
        .remove("CREDIT_GRANTED")
        .map(|s| parse_credit(&s))
        .unwrap_or_default();
    let credit_submitted = f
        .remove("CREDIT_SUBMITTED")
        .map(|s| parse_credit(&s))
        .unwrap_or_default();
    let upload = UploadState {
        // Prefer Nexus's own upload record; otherwise honor the standard ADIF
        // `LOTW_QSL_SENT=Y` — the QSO was already uploaded to LoTW by whatever tool
        // wrote the ADIF, so an imported log isn't counted as needing a LoTW upload it
        // already had (the inflated "Upload to LoTW (N)" count on an imported log).
        // LOTW_QSL_SENT itself is only INSPECTED (get, not remove): it stays in
        // `extra` and round-trips verbatim for other loggers. QRZ's book re-reports it, and
        // it parses the same here; the merge of a QRZ download takes no LoTW mark from a row,
        // and drops the field (`reconcile::merge_and_add`).
        lotw: take_upload(f, "APP_TEMPO_UL_LOTW").or_else(|| {
            f.get("LOTW_QSL_SENT")
                .is_some_and(|v| v.eq_ignore_ascii_case("Y"))
                .then_some(UploadStatus {
                    outcome: UploadOutcome::Accepted,
                    when_unix: 0,
                    detail: Some(UploadDetail::OperatorDeclared),
                })
        }),
        // The same for eQSL: `EQSL_QSL_SENT=Y` from another logger is an eQSL upload already
        // made, so the catch-up and the "never uploaded to eQSL" diagnostic pass it by. Inspected
        // too, never consumed: it stays in `extra`, its `EQSL_QSLSDATE` beside it, and both
        // round-trip as that file wrote them (the writer adds none over them).
        eqsl: take_upload(f, "APP_TEMPO_UL_EQSL").or_else(|| {
            f.get("EQSL_QSL_SENT")
                .is_some_and(|v| v.eq_ignore_ascii_case("Y"))
                .then_some(UploadStatus {
                    outcome: UploadOutcome::Accepted,
                    when_unix: 0,
                    detail: Some(UploadDetail::OperatorDeclared),
                })
        }),
        qrz: take_upload(f, "APP_TEMPO_UL_QRZ"),
        clublog: take_upload(f, "APP_TEMPO_UL_CLUBLOG"),
    };
    let (my_program, my_ref) = take_ota_side(f, OTA_MY_TAGS);
    let (their_program, their_ref) = take_ota_side(f, OTA_THEIR_TAGS);
    let ota = Ota {
        my_program,
        my_ref,
        their_program,
        their_ref,
        iota: f.remove("IOTA").and_then(|s| valid_iota(&s)),
    };
    // TIME_OFF / QSO_DATE_OFF (optional contact end). Per ADIF, QSO_DATE_OFF falls back
    // to QSO_DATE when only TIME_OFF is present; the 4-digit HHMM form is legal here too.
    let off_date = f.remove("QSO_DATE_OFF");
    let time_off_unix = f
        .remove("TIME_OFF")
        .as_deref()
        .and_then(parse_adif_time)
        .map(|(oh, omi, os)| {
            let (oy, omo, od) = off_date
                .filter(|s| s.len() >= 8)
                .map(|s| {
                    (
                        s.get(0..4).and_then(|x| x.parse().ok()).unwrap_or(y),
                        s.get(4..6).and_then(|x| x.parse().ok()).unwrap_or(mo),
                        s.get(6..8).and_then(|x| x.parse().ok()).unwrap_or(d),
                    )
                })
                .unwrap_or((y, mo, d));
            unix_from_ymdhms(oy, omo, od, oh, omi, os)
        });
    // The WRITER's identity cascade, mirrored: APP_TEMPO_MODE (the exact
    // protocol, ours) → a promoted SUBMODE (see promoted_submode) → MODE.
    // Reading MODE alone collapsed every Tempo QSO to bare "MFSK" on the
    // next load, and the next full save wrote that collapse back to disk.
    // All three are consumed either way (the writer re-derives them from
    // `mode`); an UNpromoted submode (Log4OM's SSB+USB) goes back into the
    // map so it lands in `extra` and round-trips verbatim.
    let app_mode = f.remove("APP_TEMPO_MODE");
    let submode = f.remove("SUBMODE");
    let mode_field = f.remove("MODE");
    // FreeDV as other loggers write it: `MODE=DIGITALVOICE SUBMODE=FREEDV`, with no
    // APP_TEMPO_MODE of ours. Stored as FREEDV, the mode it is, with the SUBMODE kept so the
    // row is written back exactly as it came ([`freedv_parent`]) — fldigi's PSK precedent.
    let freedv_import = app_mode.is_none()
        && mode_field
            .as_deref()
            .is_some_and(|m| m.trim().eq_ignore_ascii_case("DIGITALVOICE"))
        && submode
            .as_deref()
            .is_some_and(|s| s.trim().eq_ignore_ascii_case("FREEDV"));
    let mode = app_mode
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty())
        .or_else(|| {
            submode
                .as_deref()
                .and_then(promoted_submode)
                .map(str::to_string)
        })
        // fldigi's PSK modes: `MODE=PSK` and the mode itself in SUBMODE. The SUBMODE is kept below
        // (it is not promoted, and the writer derives none for it), which is what writes this row
        // back as `MODE=PSK` ([`psk_parent`]).
        .or_else(|| {
            mode_field
                .as_deref()
                .filter(|m| m.trim().eq_ignore_ascii_case("PSK"))
                .and(submode.as_deref())
                .and_then(psk_submode)
                .map(str::to_string)
        })
        .or_else(|| freedv_import.then(|| "FREEDV".to_string()))
        .or_else(|| mode_field.clone())
        .unwrap_or_default();
    // #68 (rogerloxton): "the writer re-derives them" is only true for a submode the
    // PROMOTION consumes. FREEDV / VARA are deliberately not promoted (see
    // `promoted_submode`), so their SUBMODE used to park in `extra` and be emitted a
    // SECOND time next to the one `adif_submode` regenerates — a two-SUBMODE record on
    // the re-export of our own file. Drop a submode the writer will re-derive from the
    // resolved mode; a foreign one (Log4OM's SSB+USB, an imported VarAC row whose MODE
    // we keep as DYNAMIC) is untouched and still round-trips verbatim.
    if let Some(sub) = submode.filter(|s| {
        freedv_import
            || (promoted_submode(s).is_none()
                && !adif_submode(&mode).is_some_and(|(_, w)| w.eq_ignore_ascii_case(s.trim())))
    }) {
        f.insert("SUBMODE".to_string(), sub);
    }
    let mut rec = QsoRecord {
        // Consumed before the `extra` drain like every modelled field. Only the canonical
        // text parses; anything else is a row without an id, which the loader gives one.
        id: f.remove("APP_NEXUS_ID").and_then(|s| s.trim().parse().ok()),
        call,
        grid: f.remove("GRIDSQUARE"),
        country: f
            .remove("COUNTRY")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        state: f
            .remove("STATE")
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty()),
        band: receive_band(f),
        freq_mhz: f.remove("FREQ").and_then(|s| s.parse().ok()).unwrap_or(0.0),
        // Absent (every log written before this existed, and every simplex contact) ⇒ `None`,
        // never a zero: a 0.0 here would read as "worked split on 0 MHz". A zero or negative
        // value from a malformed import is discarded for the same reason.
        freq_rx_mhz: f
            .remove("FREQ_RX")
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v > 0.0),
        mode,
        // RST is a string (CW "599" / phone "59" / digital "-12") per ADIF.
        rst_sent: f
            .remove("RST_SENT")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        rst_rcvd: f
            .remove("RST_RCVD")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        name: f
            .remove("NAME")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        qth: f
            .remove("QTH")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        comment: f
            .remove("COMMENT")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        notes: f
            .remove("NOTES")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        tx_power: f.remove("TX_PWR").and_then(|s| s.trim().parse().ok()),
        when_unix: unix_from_ymdhms(y, mo, d, h, mi, s),
        // FABRICATED-MIDNIGHT MIGRATION: every date-only import that earlier
        // builds wrote carries an invented `<TIME_ON:6>000000` — reading that
        // back as a measured time would cement the fabrication for the whole
        // legacy corpus (11k+ rows in the reference log) and leave the LoTW
        // exclusion inert exactly where it matters. A midnight WITH an off-time
        // is a real, natively-logged 00:00 UTC contact (the native writer always
        // records both); a midnight with NO off-time is a date-only import and
        // reads as time-unknown. The false-negative (a genuine midnight QSO from
        // a source with no off-times) shows up honestly in the excluded count
        // and is one edit away from uploading.
        time_known: time_on.is_some() && !((h, mi, s) == (0, 0, 0) && time_off_unix.is_none()),
        time_off_unix,
        confirmed,
        award_confirmed,
        qsl_rcvd,
        qsl_sent,
        credit_granted,
        credit_submitted,
        upload,
        ota,
        dxcc: f.remove("DXCC").and_then(|s| s.trim().parse().ok()),
        prop_mode: f
            .remove("PROP_MODE")
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty()),
        sat_name: f
            .remove("SAT_NAME")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        operator: f
            .remove("OPERATOR")
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty()),
        station_callsign: f
            .remove("STATION_CALLSIGN")
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty()),
        // #239: consumed like the two above, so `extra` never carries a modelled tag.
        my_grid: f
            .remove("MY_GRIDSQUARE")
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty()),
        my_rig: f
            .remove("MY_RIG")
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        // ⭐ The contest block is CONSUMED, exactly as OPERATOR and STATION_CALLSIGN
        // above are — `remove` before the `drain` that fills `extra` — which is what
        // makes the merge idempotent across a restart: `APP_NEXUS_QID` comes back on
        // read.
        //
        // ⚠️ It consumes the tags it NAMES, not everything `contest_fields` writes.
        // The exchange's standard columns ([`ContestFields::adif`]) come back as the
        // ordinary ADIF they are — `STATE` into `state` above, `MY_ARRL_SECT` and
        // friends into `extra` — and are re-emitted from there exactly once. See that
        // field's doc comment.
        contest: parse_contest(f),
        // Whatever the parser did not consume is a field it does not model —
        // preserved verbatim, by construction. Sorted: deterministic writes.
        extra: {
            let mut extra: Vec<(String, String)> = f.drain().collect();
            extra.sort();
            extra
        },
    };
    // A history-only tag an older build left in the passthrough goes back where it belongs.
    history::heal_history_only(&mut rec);
    // Every ADIF read hands back a contact in the log's one form: another logger's `20M` and a
    // sideband in MODE included ([`canonical`]).
    canonical::contact(&mut rec);
    Some(rec)
}

/// #163: the band a contact is COUNTED on — its receive leg. The record's band, except on a row
/// an older build imported from another logger before the reader mapped BAND_RX: that one holds
/// the uplink as its band with BAND_RX parked in the passthrough, and the parked BAND_RX is the
/// band it is the same contact on. The one rule dedup, reconcile and Log Check share, so a legacy
/// row and the same row read now are never two contacts.
pub fn counted_band(r: &QsoRecord) -> &str {
    r.extra
        .iter()
        .find(|(k, v)| k == "BAND_RX" && !v.trim().is_empty())
        .map_or(r.band.as_str(), |(_, v)| v.trim())
}

/// #163: every band a contact is the same contact on, lower-cased, the band it is counted on
/// ([`counted_band`]) first: also its own BAND when a parked BAND_RX makes the two differ, and the
/// transmit band of a cross-band record ([`cross_band_tx_band`]: a satellite contact, or another
/// logger's TQSL-shaped row mapped onto its downlink) — the band a source that writes BAND alone
/// gives it. Dedup and reconcile both find a contact by any of these, in either direction, as they
/// found it by its one BAND before BAND_RX was read.
pub fn known_bands(r: &QsoRecord) -> Vec<String> {
    let mut bands = vec![counted_band(r).to_ascii_lowercase()];
    let mut push = |b: String| {
        if !bands.contains(&b) {
            bands.push(b);
        }
    };
    push(r.band.trim().to_ascii_lowercase());
    if let Some(tx) = cross_band_tx_band(r) {
        push(tx.to_ascii_lowercase());
    }
    bands
}

/// #163: undo a cross-band leg split on a contact that is no longer a satellite one — FREQ back
/// to the downlink it was heard on (FREQ_RX), FREQ_RX gone — so it does not go out as a cross-band
/// contact on an uplink the operator never used.
///
/// What it does and does not reach, exactly:
/// - A CROSS-BAND split in this build's shape (the receive leg on the record's band, the transmit
///   leg on another) is undone. That is the stamp's own split, and ALSO a satellite row this build
///   imported from another logger (mapped onto its downlink), which on the record cannot be told
///   from it: that logger's real uplink is dropped, and a re-import does not bring it back. That
///   is the intended behaviour (operator decision, 2026-11-05): a contact that is no longer a
///   satellite one has only the frequency it was heard on.
/// - A row an older build imported (uplink as its band, BAND_RX parked) keeps its legs.
/// - A SAME-BAND split is left as it is, the stamp's included (a U/U channel's made-up uplink
///   stays in FREQ); the band does not move.
pub fn unsplit_satellite_legs(rec: &mut QsoRecord) {
    if cross_band_tx_band(rec).is_none() || rec.extra.iter().any(|(k, _)| k == "BAND_RX") {
        return;
    }
    if let Some(rx) = rec.freq_rx_mhz.take() {
        rec.freq_mhz = rx;
    }
}

/// #163: the band a parsed contact is counted on — the RECEIVE leg. BAND as before, except for
/// a cross-band split written as TQSL writes one (BAND/FREQ the uplink, BAND_RX/FREQ_RX the
/// downlink): then BAND_RX, consumed, which is how Nexus holds its own satellite contacts and the
/// exact inverse of the writer ([`cross_band_tx_band`]). Mapped only when each band is the band
/// of its own frequency, so the writer rebuilds BAND from FREQ and the record goes back out as it
/// came; otherwise BAND_RX stays in the passthrough, as it always has. Reads `f` before the
/// fields are consumed.
fn receive_band(f: &mut std::collections::HashMap<String, String>) -> String {
    let band = f.remove("BAND").unwrap_or_default();
    let mhz = |k: &str| {
        f.get(k)
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite() && *v > 0.0)
    };
    let of = |v: Option<f64>| v.map(query::ui_band_for_mhz).unwrap_or("");
    let (tx, rx) = (of(mhz("FREQ")), of(mhz("FREQ_RX")));
    let band_rx = f
        .get("BAND_RX")
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let mapped = !band_rx.is_empty()
        && !band_rx.eq_ignore_ascii_case(band.trim())
        && !tx.is_empty()
        && tx.eq_ignore_ascii_case(band.trim())
        && rx.eq_ignore_ascii_case(&band_rx);
    if mapped {
        f.remove("BAND_RX");
        band_rx
    } else {
        band
    }
}

/// Parse an ADIF credit list (`CREDIT_GRANTED`/`CREDIT_SUBMITTED`): comma-separated
/// entries, each `AWARD` or `AWARD:source` (sources `&`-joined) — keep the award
/// code, drop the source, normalize (upper, sorted, deduped).
fn parse_credit(s: &str) -> Vec<String> {
    let mut v: Vec<String> = s
        .split(',')
        .map(|t| {
            t.split(':')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_uppercase()
        })
        .filter(|t| !t.is_empty())
        .collect();
    v.sort();
    v.dedup();
    v
}

// The UTC calendar the logbook's records and the app's log are stamped by: tempo-base's, below
// the engine, so that a build without it has the log.
pub use tempo_base::datetime_utc;

/// Inclusive Unix bounds of one UTC calendar day, from `"YYYY-MM-DD"` (the wire format of an
/// HTML date input) — `(00:00:00, 23:59:59)` of that day. `None` for anything unparseable,
/// and the CALLER must treat that as an error, never as "no bound": a malformed bound that
/// silently exported the whole log would ship a file the operator believes is filtered (#98).
pub fn day_bounds_utc(date: &str) -> Option<(u64, u64)> {
    let mut it = date.split('-');
    let y: i32 = it.next()?.parse().ok()?;
    let m: u32 = it.next()?.parse().ok()?;
    let d: u32 = it.next()?.parse().ok()?;
    if it.next().is_some() || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((
        unix_from_ymdhms(y, m, d, 0, 0, 0),
        unix_from_ymdhms(y, m, d, 23, 59, 59),
    ))
}

/// Inverse of [`datetime_utc`] — (y,m,d,h,mi,s) UTC → Unix seconds.
fn unix_from_ymdhms(y: i32, m: u32, d: u32, h: u32, mi: u32, s: u32) -> u64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + (h as i64) * 3600 + (mi as i64) * 60 + s as i64;
    secs.max(0) as u64
}

/// [`std::fs::write`] that does not return until the bytes are on the disk.
///
/// The whole-file rewrite paths ([`Logbook::save_at`], [`Logbook::scrub_log_in_place`]) write a
/// scratch file and rename it onto `log.adi`. The rename is what makes that all-or-nothing, but
/// only against a CRASH: against power loss it is not enough on its own, because the rename and
/// the scratch file's data blocks are separate transactions and the filesystem may commit them
/// in either order. Publishing a file whose contents never landed is how a full rewrite turns
/// into an empty logbook.
fn write_sync(path: &Path, body: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut f = std::fs::File::create(path)?;
    f.write_all(body)?;
    f.sync_all()
}

/// Best-effort `fsync` of the directory holding `path`, so a rename INTO it is durable.
///
/// Best-effort on purpose, and only ever called after the write it protects has already
/// succeeded: this upgrades "the save happened" to "the save survives a power cut", and a
/// filesystem that will not open a directory for sync (or Windows, which has no directory
/// handle to sync at all) must not turn that upgrade into a failed save.
///
/// The small journals' writer (`crate::journal`) calls it after its rename too.
pub(crate) fn sync_parent_dir(path: &Path) {
    #[cfg(test)]
    dir_sync_seam::record(path);
    #[cfg(unix)]
    if let Some(dir) = path.parent() {
        if let Ok(d) = std::fs::File::open(dir) {
            let _ = d.sync_all();
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

/// ⭐ **The test seam for [`sync_parent_dir`]**: every path it was asked to sync the folder
/// of, on every platform, so a test can see that a writer asked for the folder's fsync after
/// its rename. Global to the test binary; a test looks for a path under a folder of its own.
#[cfg(test)]
pub(crate) mod dir_sync_seam {
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    static SYNCED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

    pub(crate) fn record(path: &Path) {
        SYNCED
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(path.to_path_buf());
    }

    /// How many times the folder of `path` was asked to be synced for `path`.
    pub(crate) fn count(path: &Path) -> usize {
        SYNCED
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .iter()
            .filter(|p| p.as_path() == path)
            .count()
    }
}

/// Proof-to-be that one append reached the disk: taken under the engine lock, redeemed with
/// [`LogAppendReceipt::sync`] after it is released, because the wait can be slow.
///
/// Two kinds, because the log has two owners. Against a bare `log.adi` it is the append's open
/// file handles (never a path to reopen later). Against the logbook database it is the
/// writer's [`writer::Ticket`] for the change, and `sync` waits for that transaction to commit
/// — the same promise, "this contact survives pulling the plug", kept by the store that holds it.
#[derive(Debug)]
pub struct LogAppendReceipt {
    inner: Receipt,
}

#[derive(Debug)]
enum Receipt {
    File {
        file: std::fs::File,
        parent: Option<std::fs::File>,
    },
    Durable {
        writer: Arc<writer::LogWriter>,
        ticket: writer::Ticket,
        /// On the 1.13 path the store is in memory and `log.adi` is where the contact survives:
        /// its lane has to have written the change too ([`logfile`]) — every change up to the
        /// number the lane gave it.
        file: Option<(Arc<logfile::LogFileWriter>, u64)>,
        deadline: std::time::Duration,
    },
}

impl LogAppendReceipt {
    /// A receipt redeemed by the store's writer: `sync` returns once `ticket`'s change is
    /// committed, or fails at `deadline` naming what the writer is doing.
    pub fn durable(
        writer: Arc<writer::LogWriter>,
        ticket: writer::Ticket,
        deadline: std::time::Duration,
    ) -> LogAppendReceipt {
        LogAppendReceipt {
            inner: Receipt::Durable {
                writer,
                ticket,
                file: None,
                deadline,
            },
        }
    }

    /// A receipt for an append on the 1.13 path, where the store is in memory: `sync` returns
    /// once `ticket`'s change is committed AND in `log.adi` — every change up to `n`, the number
    /// `file`, its lane, gave it — or fails at `deadline` saying which is still to come.
    pub fn durable_in_file(
        writer: Arc<writer::LogWriter>,
        ticket: writer::Ticket,
        file: Arc<logfile::LogFileWriter>,
        n: u64,
        deadline: std::time::Duration,
    ) -> LogAppendReceipt {
        LogAppendReceipt {
            inner: Receipt::Durable {
                writer,
                ticket,
                file: Some((file, n)),
                deadline,
            },
        }
    }

    /// Block until the append is on disk. ⚠️ Never call it holding a lock.
    pub fn sync(self) -> std::io::Result<()> {
        io_fence::off_engine_lock("a wait for an append to reach the disk");
        match self.inner {
            Receipt::File { file, parent } => {
                file.sync_all()?;
                if let Some(parent) = parent {
                    parent.sync_all()?;
                }
                Ok(())
            }
            Receipt::Durable {
                writer,
                ticket,
                file,
                deadline,
            } => {
                let start = std::time::Instant::now();
                writer
                    .wait_durable(&ticket, deadline)
                    .map_err(std::io::Error::other)?;
                match file {
                    Some((file, n)) => file
                        .wait_saved(n, deadline.saturating_sub(start.elapsed()))
                        .map_err(std::io::Error::other),
                    None => Ok(()),
                }
            }
        }
    }
}

#[cfg(test)]
mod via_field_tests {
    use super::*;

    /// ⛔ Which program a contact came in from (`APP_NEXUS_VIA`) is Nexus's own bookkeeping: it is
    /// kept in the operator's own log and files, and goes to no service. CONTROL: the rest of the
    /// record goes as it did.
    #[test]
    fn the_via_mark_stays_in_the_own_log_and_goes_to_no_service() {
        let mut r = parse_adif(
            "<CALL:5>W1ABC<QSO_DATE:8>20261014<TIME_ON:4>0102<BAND:3>20m<MODE:2>CW\
             <APP_NEXUS_VIA:6>WSJT-X<EOR>",
        )
        .pop()
        .unwrap();
        r.id = None;
        assert!(adif_record_own_log(&r).contains("<APP_NEXUS_VIA:6>WSJT-X"));
        let out = adif_record(&r);
        assert!(!out.contains("APP_NEXUS_VIA"), "{out}");
        assert!(out.contains("<CALL:5>W1ABC"), "CONTROL: {out}");
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn chunked_read_identity_tracks_mutation_and_clone_divergence_without_changing_adif() {
        let mut book = Logbook::new();
        book.add(rec("W1AW", "20m", 100));
        let before = book.adif();
        let token = book.read_token();
        assert_eq!(book.records().len(), 1);
        assert!(std::sync::Arc::ptr_eq(&token, &book.read_token()));
        assert_eq!(
            book.adif(),
            before,
            "retaining a read identity cannot change stored contacts"
        );
        let mut copy = book.clone();
        Arc::make_mut(&mut copy.records_mut(OpClass::Upgrade)[0]).notes =
            Some("different copy".into());
        assert!(std::sync::Arc::ptr_eq(&token, &book.read_token()));
        assert!(!std::sync::Arc::ptr_eq(&token, &copy.read_token()));
        assert_eq!(book.adif(), before);
        for mutate in [
            (|b: &mut Logbook| {
                b.mark_qsl_card(0, true, 1_700_000_000);
            }) as fn(&mut Logbook),
            |b| {
                Arc::make_mut(&mut b.records_mut(OpClass::Upgrade)[0]).notes =
                    Some("new note".into());
            },
            |b| {
                b.add(rec("K1ABC", "40m", 200));
            },
            |b| {
                b.delete(0);
            },
            |b| {
                b.reconcile_disk(&adif_record(&rec("ZL1ABC", "20m", 300)));
            },
            |b| {
                b.clear();
            },
        ] {
            let old = book.read_token();
            mutate(&mut book);
            assert!(!std::sync::Arc::ptr_eq(&old, &book.read_token()));
        }
        let replacement = Logbook::new();
        assert!(!std::sync::Arc::ptr_eq(
            &book.read_token(),
            &replacement.read_token()
        ));
    }

    /// ⛔ A CONNECTOR STAMP LANDS ON THE CONTACT THAT WAS PUSHED, never on a newer twin.
    ///
    /// Two contacts with one station on one band and mode on one UTC day — a second QSO that
    /// evening — share the key a stamp found its row by, and the stamp took the NEWEST. That is
    /// the just-logged contact in a push made at log time, and the wrong one for every other
    /// push: the catch-up sweep re-pushes the OLDER contact first, its stamp landed on the
    /// newer, and the older stayed unsent, to be pushed again at every sweep while the newer
    /// was marked sent before it ever went. A push of a row the log holds names that row by
    /// id, and the stamp now lands exactly there — and only while the row is still the contact
    /// that was pushed. A push that names no row (a page from an older station) keeps the rule
    /// it had.
    #[test]
    fn a_stamp_lands_on_the_contact_that_was_pushed_not_on_a_newer_twin() {
        type Stamp = fn(&mut Logbook, &QsoRecord, UploadStatus) -> bool;
        type Stamped = fn(&QsoRecord) -> bool;
        let services: [(&str, Stamp, Stamped); 3] = [
            ("QRZ", Logbook::stamp_qrz_upload, |r| r.upload.qrz.is_some()),
            ("ClubLog", Logbook::stamp_clublog_upload, |r| {
                r.upload.clublog.is_some()
            }),
            ("eQSL", Logbook::stamp_eqsl_upload, |r| {
                r.upload.eqsl.is_some()
            }),
        ];
        let status = || UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1_788_100_000,
            detail: None,
        };
        // 10:40 and 14:40 UTC on one day: one station, one band, one mode.
        let twins = || {
            let mut book = Logbook::new();
            book.add(rec("W1TWIN", "20m", 1_788_000_000));
            book.add(rec("W1TWIN", "20m", 1_788_000_000 + 4 * 3_600));
            book
        };
        for (what, stamp, stamped) in services {
            // The older twin, pushed first by a catch-up sweep, as the queue carries it.
            let mut book = twins();
            let pushed = book.records()[0].as_ref().clone();
            assert!(
                pushed.id.is_some(),
                "premise: a row the log holds has an id"
            );
            assert!(
                stamp(&mut book, &pushed, status()),
                "{what}: a stamp was made"
            );
            assert!(
                stamped(&book.records()[0]),
                "{what}: the contact that was pushed carries the stamp"
            );
            assert!(
                !stamped(&book.records()[1]),
                "{what}: its twin, not pushed yet, does not"
            );

            // The pushed contact was corrected while the push was in flight: the service holds
            // the old version, so neither the corrected row nor a twin with the old key is
            // stamped. (The correction re-queues the contact, and that push stamps it.)
            let mut book = twins();
            let pushed = book.records()[0].as_ref().clone();
            let mut corrected = pushed.clone();
            corrected.call = "W1TWIM".into();
            assert!(book.update_record(0, corrected));
            assert!(
                !stamp(&mut book, &pushed, status()),
                "{what}: nothing stamped"
            );
            assert!(
                !stamped(&book.records()[0]) && !stamped(&book.records()[1]),
                "{what}: neither the corrected contact nor its old twin"
            );

            // The pushed contact was deleted: nothing is stamped in its place.
            let mut book = twins();
            let pushed = book.records()[0].as_ref().clone();
            assert!(book.delete(0));
            assert!(
                !stamp(&mut book, &pushed, status()),
                "{what}: nothing stamped"
            );
            assert!(!stamped(&book.records()[0]), "{what}: not the twin");

            // A push that names no row keeps the rule it had: the newest matching contact.
            let mut book = twins();
            let mut anonymous = book.records()[0].as_ref().clone();
            anonymous.id = None;
            assert!(
                stamp(&mut book, &anonymous, status()),
                "{what}: a stamp was made"
            );
            assert!(
                stamped(&book.records()[1]) && !stamped(&book.records()[0]),
                "{what}: an unnamed push stamps the newest match, as before"
            );
        }
    }

    /// A snapshot is the log at one revision and stays exactly that: a later write copies the
    /// record it touches rather than changing the one the snapshot holds. Every record the write
    /// did NOT touch stays shared, not copied, and a record no snapshot holds is written in
    /// place. That is what lets a reader take a snapshot under the engine lock and do its real
    /// work after releasing it, without the log paying a copy of itself per write.
    #[test]
    fn a_snapshot_survives_later_writes_and_shares_every_untouched_record() {
        let mut book = Logbook::new();
        for (i, call) in ["W1AW", "K1ABC", "DL1ZZZ"].into_iter().enumerate() {
            book.add(rec(call, "20m", 100 * (i as u64 + 1)));
        }
        let snap = book.snapshot();
        assert_eq!(snap.revision, book.revision());
        assert_eq!(snap.records.len(), 3);
        let stamp = |when_unix| UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix,
            detail: None,
        };

        let pushed = book.records()[1].as_ref().clone();
        assert!(book.stamp_qrz_upload(&pushed, stamp(5)));
        assert!(
            snap.records[1].upload.qrz.is_none(),
            "the snapshot still holds the row as it was"
        );
        assert!(
            book.records()[1].upload.qrz.is_some(),
            "the log holds the stamp"
        );
        assert!(
            !Arc::ptr_eq(&snap.records[1], &book.records()[1]),
            "the written row was copied"
        );
        assert!(
            Arc::ptr_eq(&snap.records[0], &book.records()[0])
                && Arc::ptr_eq(&snap.records[2], &book.records()[2]),
            "the rows the write did not touch are shared, not copied"
        );

        // No snapshot holds the new row 1, so the next write to it happens in place.
        let at = Arc::as_ptr(&book.records()[1]);
        assert!(book.stamp_clublog_upload(&pushed, stamp(6)));
        assert_eq!(
            Arc::as_ptr(&book.records()[1]),
            at,
            "unshared, it is written in place"
        );

        // An edit and a delete leave the snapshot whole as well.
        let mut edited = book.records()[0].as_ref().clone();
        edited.comment = Some("fixed".into());
        assert!(book.update_record(0, edited));
        assert!(book.delete(2));
        let calls: Vec<&str> = snap.records.iter().map(|r| r.call.as_str()).collect();
        assert_eq!(calls, ["W1AW", "K1ABC", "DL1ZZZ"]);
        assert_eq!(snap.records[0].comment, None);
        assert_eq!(book.records()[0].comment.as_deref(), Some("fixed"));
    }

    /// The revision is what every whole-log cache and the UI's log delta are held against, so
    /// it must move on EVERY write and must tell an append apart from everything else. Each
    /// rewrite below is a real method of this type: if one stopped moving the revision, a cache
    /// would keep serving the log as it stood before that write, and if one passed for an
    /// append, the UI would keep a row that no longer exists.
    #[test]
    fn the_revision_moves_on_every_write_and_tells_an_append_from_a_rewrite() {
        let mut book = Logbook::new();
        let born = book.revision();
        assert!(born < 1 << 53, "the UI holds it as a JS number, exactly");
        assert!(
            born > 1_600_000_000_000_000,
            "counted from this process's start time in µs, not from 1"
        );
        let _ = (book.adif(), book.worked_call_set(), book.read_token());
        assert_eq!(book.revision(), born, "reading is not a write");

        // Appends: the log only grew, so a reader at any earlier revision keeps its rows.
        book.add(rec("W1AW", "20m", 100));
        let one = book.revision();
        assert_ne!(one, born, "an append moves the revision");
        assert!(book.appended_only_since(born) && book.appended_only_since(one));
        let text = adif_header() + &adif_record(&rec("K1ABC", "40m", 200));
        let (added, _, merged) = book.import_adif(&text);
        assert_eq!(
            (added.len(), merged),
            (1, 0),
            "fixture: one new row, nothing upgraded"
        );
        assert_ne!(book.revision(), one);
        assert!(
            book.appended_only_since(born),
            "an import that only adds rows is an append"
        );

        // Re-importing rows the log already holds changes nothing, so nothing moves.
        let settled = book.revision();
        let (added, skipped, merged) = book.import_adif(&book.adif());
        assert_eq!(
            (added.len(), skipped, merged),
            (0, 2, 0),
            "fixture: all dupes"
        );
        assert_eq!(
            book.revision(),
            settled,
            "an import that changes nothing moves nothing"
        );
        // Nor does a write the log refuses.
        assert!(!book.delete(99));
        assert_eq!(book.revision(), settled, "a refused delete is not a write");

        // Every rewrite moves the revision and ends append-only.
        type Rewrite = (&'static str, fn(&mut Logbook));
        let rewrites: Vec<Rewrite> = vec![
            ("an edit", |b| {
                let mut r = b.records()[0].as_ref().clone();
                r.comment = Some("fixed".into());
                assert!(b.update_record(0, r));
            }),
            ("a QSL-sent mark", |b| {
                assert!(b.mark_qsl_sent(0, Some(QslVia::Bureau), 300));
            }),
            ("a QSL-card mark", |b| {
                assert!(b.mark_qsl_card(0, true, 1_700_000_000))
            }),
            ("an import that upgrades a held row", |b| {
                let mut r = b.records()[0].as_ref().clone();
                r.state = Some("VT".into());
                let (_, _, merged) = b.import_adif(&(adif_header() + &adif_record(&r)));
                assert_eq!(
                    merged, 1,
                    "fixture: the dupe carries a STATE the row lacked"
                );
            }),
            ("a confirmation merge", |b| {
                let _ = b.merge_report(&adif_record(&b.records()[0]));
            }),
            ("a downloaded-log merge", |b| {
                let _ = b.merge_downloaded(&adif_record(&rec("ZL1ABC", "20m", 400)));
            }),
            ("an own-QSO echo merge", |b| {
                let _ = b.merge_own_echo(&adif_record(&b.records()[0]), 500, None);
            }),
            ("a disk reconcile", |b| {
                b.reconcile_disk(&adif_record(&rec("VK2ABC", "20m", 600)));
            }),
            ("an upload stamp", |b| {
                let pushed = b.records()[0].as_ref().clone();
                let status = UploadStatus {
                    outcome: UploadOutcome::Accepted,
                    when_unix: 700,
                    detail: None,
                };
                assert!(b.stamp_qrz_upload(&pushed, status));
            }),
            ("a park stamp", |b| {
                let mut r = b.records()[0].as_ref().clone();
                r.ota.their_program = Some("POTA".into());
                r.ota.their_ref = Some("US-0001".into());
                assert_eq!(b.stamp_ota_refs(&adif_record(&r)).0, 1, "fixture: stamped");
            }),
            ("in-place access", |b| {
                Arc::make_mut(&mut b.records_mut(OpClass::Upgrade)[0]).notes = Some("note".into());
            }),
            ("a delete", |b| assert!(b.delete(0))),
            ("a clear", |b| assert_eq!(b.clear(), 2)),
        ];
        for (what, write) in rewrites {
            let mut b = Logbook::new();
            b.add(rec("W1AW", "20m", 100));
            b.add(rec("K1ABC", "40m", 200));
            let before = b.revision();
            write(&mut b);
            assert_ne!(b.revision(), before, "{what} must move the revision");
            assert!(
                !b.appended_only_since(before),
                "{what} is a rewrite, not an append"
            );
            assert!(
                b.appended_only_since(b.revision()),
                "{what}: append-only again from its own revision"
            );
        }

        // A revision this log never held: one from its future, or from the log it replaced.
        assert!(!book.appended_only_since(book.revision() + 1));
        let reloaded = Logbook::new();
        assert!(
            reloaded.revision() > book.revision(),
            "a replacement never repeats a revision"
        );
        assert!(!reloaded.appended_only_since(book.revision()));

        // A clone is the same records at the same revision; a write moves only the one written.
        let mut copy = book.clone();
        assert_eq!(copy.revision(), book.revision());
        copy.add(rec("VK2XYZ", "15m", 800));
        assert_ne!(copy.revision(), book.revision());
    }

    /// #31's last unfolded example: BPSK31 is a logger spelling of ADIF's PSK31 — one mode,
    /// two strings. Re-importing a log round-tripped through such a logger must not double it.
    #[test]
    fn a_bpsk31_respelling_does_not_double_the_qso_on_reimport() {
        let adif_a = "Nexus\n<EOH>\n<CALL:5>W9XYZ<BAND:3>20m<MODE:5>PSK31<QSO_DATE:8>20260801<TIME_ON:6>121500<EOR>";
        let adif_b = "Nexus\n<EOH>\n<CALL:5>W9XYZ<BAND:3>20m<MODE:6>BPSK31<QSO_DATE:8>20260801<TIME_ON:6>121500<EOR>";
        let mut lb = Logbook::new();
        let (added, _, _) = lb.import_adif(adif_a);
        assert_eq!(added.len(), 1, "control: the first import stores the QSO");
        let (added2, skipped2, _) = lb.import_adif(adif_b);
        assert_eq!(
            (added2.len(), skipped2),
            (0, 1),
            "the respelled twin is the duplicate it is — one contact, two spellings"
        );
    }

    use super::*;

    // Regression for the operator's "export drops oldest QSOs" report (2026-07-23). Root
    // cause was import dedup keying on the UTC DAY, which collapsed genuinely distinct QSOs
    // sharing a day — measured 35% loss on a real rover log (same station worked from two
    // grids hours apart). Two contacts an hour apart must BOTH survive; an exact re-import
    // of the same second must still collapse to one.
    #[test]
    fn import_keeps_distinct_qsos_same_day_but_dedups_identical_timestamp() {
        // Build an ADIF record for N7ABC on 6m FT8 at `secs`-past-midnight on 2025-07-19.
        let mk = |secs: u64| {
            let hhmmss = (secs / 3600) * 10_000 + ((secs % 3600) / 60) * 100 + (secs % 60);
            format!(
                "<CALL:5>N7ABC<BAND:2>6m<MODE:3>FT8<QSO_DATE:8>20250719<TIME_ON:6>{hhmmss:06}<EOR>\n"
            )
        };
        // Same station/band/mode/day, but 14:00:00 and 15:00:00 — two distinct contacts.
        let adif = format!("Nexus\n<EOH>\n{}{}", mk(14 * 3600), mk(15 * 3600));
        let mut lb = Logbook::new();
        let (added, skipped, _) = lb.import_adif(&adif);
        assert_eq!(
            added.len(),
            2,
            "two distinct-time QSOs must both import (was 1 — data loss)"
        );
        assert_eq!(skipped, 0);
        // An identical second (a true re-import of the very same QSO) still collapses to one.
        let same = format!("Nexus\n<EOH>\n{}{}", mk(14 * 3600), mk(14 * 3600));
        let mut lb2 = Logbook::new();
        let (added2, skipped2, _) = lb2.import_adif(&same);
        assert_eq!(
            added2.len(),
            1,
            "identical-timestamp duplicate must dedup to one"
        );
        assert_eq!(skipped2, 1);
    }

    /// A grid a callbook filled for a contact logged with none stays in the operator's own log,
    /// is sent to no service, and counts toward nothing ([`counted_grid`]); the same grid with no
    /// mark is sent and counted. An edit of it makes it the operator's: sent and counted.
    #[test]
    fn a_map_only_grid_is_kept_counted_by_nothing_and_never_sent() {
        let mut plain = rec("W1AW", "20m", 100);
        plain.grid = Some("FN31pr".into());
        let mut filled = plain.clone();
        filled.grid = None;
        callbook::fill_gridless_from_callbook(
            &mut filled,
            &callbook::CallbookAnswer {
                call: "W1AW".into(),
                grid: Some("FN31pr".into()),
                ..Default::default()
            },
        );
        assert_eq!(filled.grid.as_deref(), Some("FN31pr"), "premise: filled");
        assert!(callbook::is_map_only_grid(&filled), "premise: map only");
        assert_eq!(counted_grid(&filled), None);
        assert!(
            !adif_record(&filled).contains(callbook::MAP_ONLY_GRID_FIELD),
            "the mark is never sent"
        );
        assert!(adif_record_own_log(&filled).contains(callbook::MAP_ONLY_GRID_FIELD));
        assert!(!adif_record(&filled).contains("<GRIDSQUARE:"), "never sent");
        assert!(
            adif_record_own_log(&filled).contains("<GRIDSQUARE:6>FN31pr"),
            "kept"
        );
        assert_eq!(counted_grid(&plain), Some("FN31pr"));
        assert!(adif_record(&plain).contains("<GRIDSQUARE:6>FN31pr"));
        let mut edited = filled.clone();
        edited.grid = Some("FN32".into());
        callbook::unmark_edited(&filled, &mut edited);
        assert!(!callbook::is_map_only_grid(&edited));
        assert_eq!(counted_grid(&edited), Some("FN32"), "the operator's now");
        assert!(adif_record(&edited).contains("<GRIDSQUARE:4>FN32"));
    }

    /// ★ A grid a callbook filled before the map-only mark existed (today's mark: a callsign-card
    /// lookup at log time, or Update from callbook) counts and is sent exactly as it always was:
    /// nobody's totals drop on update (operator decision, 2026-10-27).
    #[test]
    fn a_grid_with_todays_callbook_mark_counts_and_is_sent_as_before() {
        let mut r = rec("W1AW", "20m", 100);
        set_extra(
            &mut r,
            callbook::CALLBOOK_FILLED_FIELD,
            Some("GRIDSQUARE".into()),
        );
        r.grid = Some("FN31pr".into());
        assert!(callbook::is_callbook_filled(&r, "GRIDSQUARE"), "premise");
        assert_eq!(counted_grid(&r), Some("FN31pr"));
        assert!(adif_record(&r).contains("<GRIDSQUARE:6>FN31pr"), "sent");
    }

    fn rec(call: &str, band: &str, when: u64) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: Some("EN37".into()),
            country: None,
            state: None,
            band: band.into(),
            freq_mhz: 14.0905,
            freq_rx_mhz: None,
            mode: "TempoFast".into(),
            rst_sent: Some("-10".into()),
            rst_rcvd: Some("-12".into()),
            name: None,
            qth: None,
            comment: None,
            notes: None,
            tx_power: None,
            when_unix: when,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Default::default(),
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    /// ★ A contact merged from a contest before the merge put the received grid, name and QTH in
    /// the record's own fields holds them only in its contest columns. Its file writes each of
    /// them ONCE, and every reader of the field sees it; and once the operator gives it one of
    /// their own (a Logbook edit keeps the stored contest block), the file writes the operator's
    /// and not the old exchange column beside it: two conflicting `GRIDSQUARE` tags in an
    /// upload are undefined territory to every service that reads them.
    #[test]
    fn an_older_merged_rows_grid_name_and_qth_are_written_once() {
        let mut old = rec("K1ABC", "2m", 1_782_583_500);
        (old.grid, old.name, old.qth) = (None, None, None);
        old.contest = Some(Box::new(ContestFields {
            contest_id: "ARRL-VHF-JAN".into(),
            adif: vec![
                ("MY_GRIDSQUARE".into(), "EN53".into()),
                ("GRIDSQUARE".into(), "FN31".into()),
                ("NAME".into(), "BOB".into()),
                ("QTH".into(), "BOSTON".into()),
            ],
            ..Default::default()
        }));
        let out = adif_record(&old);
        for (tag, want) in [("GRIDSQUARE", "FN31"), ("NAME", "BOB"), ("QTH", "BOSTON")] {
            assert_eq!(out.matches(&format!("<{tag}:")).count(), 1, "{tag}: {out}");
            assert!(
                out.contains(&format!("<{tag}:{}>{want}", want.len())),
                "{out}"
            );
            assert_eq!(record_field(&old, tag), Some(want), "{tag}");
        }

        // The operator's own grid and name, given later: the file and every reader agree on them.
        let mut edited = old.clone();
        (edited.grid, edited.name) = (Some("FN32".into()), Some("ROBERT".into()));
        let out = adif_record(&edited);
        for (tag, want) in [
            ("GRIDSQUARE", "FN32"),
            ("NAME", "ROBERT"),
            ("QTH", "BOSTON"),
        ] {
            assert_eq!(out.matches(&format!("<{tag}:")).count(), 1, "{tag}: {out}");
            assert!(
                out.contains(&format!("<{tag}:{}>{want}", want.len())),
                "{out}"
            );
            assert_eq!(record_field(&edited, tag), Some(want), "{tag}");
        }
        // The sent grid is another tag, and stays.
        assert_eq!(out.matches("<MY_GRIDSQUARE:4>EN53").count(), 1, "{out}");
    }

    /// ★ The one-time copy of a merged contact's received grid, name and QTH: each into its own
    /// field ONLY where that field is blank, its contest column left as it was; a field holding
    /// anything is never touched; a contact with nothing to copy is not changed at all. The
    /// upload carries the same one GRIDSQUARE, NAME and QTH before and after.
    #[test]
    fn the_contest_column_copy_fills_only_blank_fields() {
        let merged = |grid: Option<&str>, adif: &[(&str, &str)]| {
            let mut r = rec("K1ABC", "2m", 1_782_583_500);
            (r.grid, r.name, r.qth) = (grid.map(str::to_string), None, None);
            r.contest = Some(Box::new(ContestFields {
                contest_id: "ARRL-VHF-JAN".into(),
                session: "s".into(),
                adif: adif
                    .iter()
                    .map(|(t, v)| (t.to_string(), v.to_string()))
                    .collect(),
                ..Default::default()
            }));
            r
        };
        let all = [
            ("MY_GRIDSQUARE", "EN53"),
            ("GRIDSQUARE", "FN31"),
            ("NAME", "BOB"),
            ("QTH", "BOSTON"),
        ];
        let upload = |r: &QsoRecord| {
            let out = adif_record(r);
            ["GRIDSQUARE", "NAME", "QTH"].map(|tag| {
                assert!(out.matches(&format!("<{tag}:")).count() <= 1, "{out}");
                record_field(r, tag).map(str::to_string)
            })
        };

        // Blank fields: all three are copied, and every column stays.
        let blank = merged(None, &all);
        let copied = with_contest_columns_copied(&blank).expect("copies");
        assert_eq!(
            (
                copied.grid.as_deref(),
                copied.name.as_deref(),
                copied.qth.as_deref()
            ),
            (Some("FN31"), Some("BOB"), Some("BOSTON"))
        );
        assert_eq!(copied.contest, blank.contest, "the columns are untouched");
        assert_eq!(upload(&copied), upload(&blank));
        let mut rest = copied.clone();
        (rest.grid, rest.name, rest.qth) = (None, None, None);
        assert_eq!(rest, blank, "nothing else changed");

        // A grid of the operator's own: never touched; the blank name and QTH are still copied.
        let own = merged(Some("FN42"), &all);
        let copied = with_contest_columns_copied(&own).expect("the name and QTH are copied");
        assert_eq!(copied.grid.as_deref(), Some("FN42"));
        assert_eq!(
            (copied.name.as_deref(), copied.qth.as_deref()),
            (Some("BOB"), Some("BOSTON"))
        );
        assert_eq!(copied.contest, own.contest);
        assert_eq!(upload(&copied), upload(&own));

        // Nothing to copy: no contest block, no such column, or a blank one.
        let mut plain = rec("K1ABC", "2m", 1_782_583_500);
        plain.grid = None;
        assert_eq!(with_contest_columns_copied(&plain), None);
        assert_eq!(with_contest_columns_copied(&merged(None, &all[..1])), None);
        assert_eq!(
            with_contest_columns_copied(&merged(None, &[("GRIDSQUARE", " ")])),
            None
        );
        // And a second run over a copied contact copies nothing.
        assert_eq!(
            with_contest_columns_copied(&with_contest_columns_copied(&blank).unwrap()),
            None
        );
    }

    /// ★ The one reading of a field by its ADIF name answers what the record's own upload file
    /// says for that tag: the modelled field, else a contest exchange's column, else the
    /// passthrough — except STATE, where the exchange's column is what the file writes. Every
    /// value disagrees with every other, so a reader taking the wrong one fails.
    #[test]
    fn record_field_reads_what_the_file_writes() {
        let mut r = rec("W1AW", "20m", 1_782_583_500);
        r.state = Some("NY".into());
        r.extra = vec![
            ("CNTY".into(), "MA,ESSEX".into()),
            ("CQZ".into(), "5".into()),
            ("ITUZ".into(), "8".into()),
        ];
        r.contest = Some(Box::new(ContestFields {
            adif: vec![
                ("CQZ".into(), "3".into()),
                ("STATE".into(), "CA".into()),
                ("ARRL_SECT".into(), "SV".into()),
                ("GRIDSQUARE".into(), "CM87".into()),
            ],
            ..Default::default()
        }));
        let out = adif_record(&r);
        for (tag, want) in [
            ("CQZ", Some("3")),
            ("STATE", Some("CA")),
            ("ARRL_SECT", Some("SV")),
            ("GRIDSQUARE", Some("EN37")),
            ("CNTY", Some("MA,ESSEX")),
            ("ITUZ", Some("8")),
            ("CLASS", None),
        ] {
            assert_eq!(record_field(&r, tag), want, "{tag}");
            let first = out
                .split(&format!("<{tag}:"))
                .nth(1)
                .map(|rest| &rest[rest.find('>').unwrap() + 1..])
                .map(|v| &v[..v.find('<').unwrap_or(v.len())]);
            assert_eq!(first, want, "the first {tag} the file writes: {out}");
            // And the only one: a zone a service filled beside the one the station sent is
            // never uploaded beside it.
            let count = out.matches(&format!("<{tag}:")).count();
            assert_eq!(count, usize::from(want.is_some()), "{tag}: {out}");
        }
        assert_eq!(record_cq_zone(&r), Some(3));
        // A blank value is none, wherever it is.
        r.contest.as_mut().unwrap().adif[0].1 = " ".into();
        assert_eq!(record_field(&r, "CQZ"), Some("5"));
    }

    /// A hunter contact's state rides with its park through the ADIF this log writes and reads
    /// back: STATE beside SIG/SIG_INFO and the dedicated POTA_REF for a park, beside SOTA_REF for
    /// a summit. Each record's state and park differ from the other's, so a swap would show.
    #[test]
    fn a_parks_state_round_trips_with_its_park_fields() {
        let mut park = rec("W8OH", "20m", 1_700_000_000);
        park.state = Some("ND".into());
        park.ota.their_program = Some("POTA".into());
        park.ota.their_ref = Some("US-0001".into());
        let mut summit = rec("W8OH", "40m", 1_700_000_600);
        summit.state = Some("AZ".into());
        summit.ota.their_program = Some("SOTA".into());
        summit.ota.their_ref = Some("W7A/MN-001".into());
        let text = format!(
            "{}{}",
            adif_record_own_log(&park),
            adif_record_own_log(&summit)
        );
        for tag in [
            "<STATE:2>ND",
            "<SIG:4>POTA",
            "<SIG_INFO:7>US-0001",
            "<POTA_REF:7>US-0001",
            "<STATE:2>AZ",
            "<SOTA_REF:10>W7A/MN-001",
        ] {
            assert!(text.contains(tag), "{tag}: {text}");
        }
        let back = parse_adif(&text);
        let read = |r: &QsoRecord| {
            (
                r.state.clone(),
                r.ota.their_program.clone(),
                r.ota.their_ref.clone(),
            )
        };
        assert_eq!(
            back.iter().map(read).collect::<Vec<_>>(),
            [
                (
                    Some("ND".into()),
                    Some("POTA".into()),
                    Some("US-0001".into())
                ),
                (
                    Some("AZ".into()),
                    Some("SOTA".into()),
                    Some("W7A/MN-001".into())
                ),
            ]
        );
    }

    /// The BOUNDARY control for the busted-call report: a callsign reaches the wire whole, at
    /// every length an amateur call actually takes — 4 up to a full slash-prefixed DX call
    /// with a portable suffix. Written because the report ("the last character is missing")
    /// pointed at a truncation here; it measures that there is none, so the serializer is
    /// ruled out by evidence rather than by reading. Both directions and both consumers: the
    /// ADIF the export writes, the record a re-load parses back, and the QRZ INSERT body the
    /// Logbook push actually POSTs (percent-encoded, so the call is asserted in that form).
    #[test]
    fn a_call_of_any_length_reaches_adif_and_the_qrz_payload_whole() {
        for call in [
            "AD9BX",        // 5
            "WW9WTF",       // 6 — the reported call
            "KD9TAW/P",     // 8, portable suffix
            "WW9WTF/M",     // 8
            "VP2E/K5WAF",   // 10, slash prefix
            "SV9/KD9TAW/P", // 12, prefix AND suffix
        ] {
            let r = rec(call, "20m", 1_700_000_000);
            let adif = adif_record(&r);
            assert!(
                adif.contains(&format!("<CALL:{}>{call}<", call.len())),
                "ADIF CALL field is whole for {call}: {adif}"
            );
            let back = parse_adif(&format!("Nexus\n<EOH>\n{adif}"));
            assert_eq!(back.len(), 1, "one record parses back for {call}");
            assert_eq!(back[0].call, call, "{call} survives the ADIF round trip");

            let body = crate::qrz::build_insert_body("KEY", &adif, false);
            // `<CALL:n>` percent-encoded is `%3CCALL%3A{n}%3E`; the call itself is
            // alphanumeric plus `/` (`%2F`), so it appears verbatim apart from the slashes.
            let wire = call.replace('/', "%2F");
            assert!(
                body.contains(&format!("%3CCALL%3A{}%3E{wire}%3C", call.len())),
                "the QRZ INSERT body carries {call} whole: {body}"
            );
        }
    }

    // #98 — the date-range export. Three QSOs on three UTC days: the range keeps exactly the
    // in-range ones (bounds inclusive, whole-day), and NO range is byte-identical to the
    // unbounded export — the pre-#98 behavior, which callers with no dates must still get.
    #[test]
    fn export_range_keeps_exactly_the_in_range_days_and_no_range_is_the_whole_log() {
        let mut lb = Logbook::new();
        // 2026-08-10, -11, -12, each mid-day UTC.
        let (d10, _) = day_bounds_utc("2026-08-10").unwrap();
        let (d11, _) = day_bounds_utc("2026-08-11").unwrap();
        let (d12, _) = day_bounds_utc("2026-08-12").unwrap();
        lb.add(rec("W1AAA", "20m", d10 + 43_200));
        lb.add(rec("W2BBB", "20m", d11 + 43_200));
        lb.add(rec("W3CCC", "20m", d12 + 43_200));

        // Middle day only: exactly the one QSO, not its neighbours.
        let (from, to) = day_bounds_utc("2026-08-11").unwrap();
        let one = lb.adif_in_range(Some(from), Some(to));
        assert!(one.contains("W2BBB"), "the in-range QSO is kept");
        assert!(
            !one.contains("W1AAA") && !one.contains("W3CCC"),
            "out-of-range days are excluded"
        );

        // From-only and to-only bound one side each.
        let tail = lb.adif_in_range(Some(day_bounds_utc("2026-08-11").unwrap().0), None);
        assert!(!tail.contains("W1AAA") && tail.contains("W2BBB") && tail.contains("W3CCC"));
        let head = lb.adif_in_range(None, Some(day_bounds_utc("2026-08-11").unwrap().1));
        assert!(head.contains("W1AAA") && head.contains("W2BBB") && !head.contains("W3CCC"));

        // No range at all = the whole log, byte-identical to the unbounded export.
        assert_eq!(lb.adif_in_range(None, None), lb.adif());
        assert_eq!(lb.csv_in_range(None, None), lb.csv());

        // CSV takes the same filter (one header line + one row).
        let csv = lb.csv_in_range(Some(from), Some(to));
        assert_eq!(csv.trim_end().lines().count(), 2);
        assert!(csv.contains("W2BBB"));
    }

    // #98 — a malformed bound must parse to None (the command turns that into an ERROR;
    // silently exporting the whole log under a filter the operator believes applied is
    // the failure this guards).
    #[test]
    fn day_bounds_rejects_malformed_dates() {
        assert!(day_bounds_utc("2026-08-11").is_some());
        for bad in [
            "",
            "2026",
            "2026-13-01",
            "2026-00-10",
            "2026-08-32",
            "2026-08-11-05",
            "next-tuesday",
        ] {
            assert!(day_bounds_utc(bad).is_none(), "{bad:?} must not parse");
        }
        // The bounds cover the whole UTC day, inclusive.
        let (lo, hi) = day_bounds_utc("2023-11-14").unwrap();
        assert_eq!(hi - lo, 86_399);
        assert!(
            lo <= 1_700_000_000 && 1_700_000_000 <= hi,
            "22:13:20 UTC falls inside its day"
        );
    }

    #[test]
    fn reconcile_disk_unions_both_instances_state_never_clobbers() {
        // The two-instance shared-log invariant. This instance ("B") holds QSO X unconfirmed but
        // with its OWN ClubLog upload stamp. "Disk" (written by instance A) has the SAME QSO X
        // now award-confirmed + QRZ-uploaded, plus a NEW QSO Y that A logged.
        let mut mem = Logbook::new();
        mem.add(rec("DL1ABC", "20m", 1_700_000_000));
        Arc::make_mut(&mut mem.records_mut(OpClass::Stamp)[0])
            .upload
            .clublog = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1_700_000_050,
            detail: None,
        });

        let mut x = rec("DL1ABC", "20m", 1_700_000_000);
        x.award_confirmed = true;
        x.confirmed = true;
        x.qsl_rcvd.lotw = true;
        x.upload.qrz = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1_700_000_100,
            detail: None,
        });
        let y = rec("JA1XYZ", "40m", 1_700_000_500);
        let disk = adif_header() + &adif_record(&x) + &adif_record(&y);

        mem.reconcile_disk(&disk);

        // Y appended; X upgraded IN PLACE (not skipped, not duplicated).
        assert_eq!(mem.len(), 2, "the other instance's new QSO Y is added");
        let gx = mem.records().iter().find(|r| r.call == "DL1ABC").unwrap();
        // UNION: B's ClubLog stamp AND A's LoTW confirmation AND A's QRZ stamp all survive.
        assert!(
            gx.award_confirmed && gx.qsl_rcvd.lotw,
            "A's LoTW confirmation folded in"
        );
        assert_eq!(
            gx.upload.qrz.as_ref().map(|u| u.outcome),
            Some(UploadOutcome::Accepted),
            "A's QRZ upload stamp survives B's rewrite"
        );
        assert_eq!(
            gx.upload.clublog.as_ref().map(|u| u.outcome),
            Some(UploadOutcome::Accepted),
            "B's own ClubLog stamp is NOT clobbered"
        );
    }

    /// Build the two-instance divergence the recovery has to survive: the shared file
    /// holds A's contact (award-confirmed) AND B's own later contact, while B's MEMORY
    /// holds only its own — B appended without re-reading. Returns (B's logbook, disk text).
    fn two_instance_same_station(a_when: u64, b_when: u64) -> (Logbook, String) {
        let mut a_row = rec("W1AW", "20m", a_when);
        a_row.mode = "FT8".into();
        a_row.award_confirmed = true;
        a_row.confirmed = true;
        a_row.qsl_rcvd.lotw = true;
        let mut b_row = rec("W1AW", "20m", b_when);
        b_row.mode = "FT8".into();

        let disk = adif_header() + &adif_record(&a_row) + &adif_record(&b_row);
        let mut mem = Logbook::new();
        mem.add(b_row); // B's memory: ONLY its own, later QSO
        (mem, disk)
    }

    fn assert_both_survive_confirmation_on_the_right_row(mem: &Logbook, a_when: u64, b_when: u64) {
        let mut times: Vec<u64> = mem.records().iter().map(|r| r.when_unix).collect();
        times.sort_unstable();
        assert_eq!(
            times,
            vec![a_when, b_when],
            "both QSOs survive with their OWN timestamps (day-keyed matching folded A's row \
             onto B's and re-appended B's as a second copy)"
        );
        let a = mem
            .records()
            .iter()
            .find(|r| r.when_unix == a_when)
            .expect("A's QSO");
        let b = mem
            .records()
            .iter()
            .find(|r| r.when_unix == b_when)
            .expect("B's QSO");
        assert!(
            a.award_confirmed && a.qsl_rcvd.lotw,
            "the confirmation stays on the contact it was earned by"
        );
        assert!(
            !b.award_confirmed && !b.qsl_rcvd.lotw,
            "and is NOT folded onto the other contact with that station"
        );
    }

    #[test]
    fn reconcile_disk_pairs_our_own_rows_by_exact_time_not_by_utc_day() {
        // Two QSOs with ONE station on ONE band inside ONE UTC day — routine FT8.
        // The report matcher buckets by UTC DAY, so recovering our own file paired A's
        // 06:00 row with B's 18:00 row: the confirmation landed on the wrong contact,
        // the 06:00 QSO vanished and the 18:00 QSO was duplicated.
        let day = 20_000u64 * 86_400;
        let (mut mem, disk) = two_instance_same_station(day + 6 * 3600, day + 18 * 3600);
        mem.reconcile_disk(&disk);
        assert_both_survive_confirmation_on_the_right_row(&mem, day + 6 * 3600, day + 18 * 3600);
    }

    #[test]
    fn reconcile_disk_pairs_our_own_rows_across_adjacent_days() {
        // Same defect one day apart: the ±1-day midnight tolerance (right for a report
        // whose timestamps legitimately differ) pairs two of OUR OWN rows that differ by
        // 30 hours. Nothing about our own file needs that tolerance — we wrote both.
        let a_when = 20_000u64 * 86_400 + 6 * 3600; // day N, 06:00
        let b_when = 20_001u64 * 86_400 + 12 * 3600; // day N+1, 12:00
        let (mut mem, disk) = two_instance_same_station(a_when, b_when);
        mem.reconcile_disk(&disk);
        assert_both_survive_confirmation_on_the_right_row(&mem, a_when, b_when);
    }

    #[test]
    fn reconcile_disk_keeps_two_date_only_contacts_from_one_day() {
        // The exact-second key assumes the second is a MEASURED one. A date-only source (a
        // paper log, an old export) carries QSO_DATE and no TIME_ON, so every row of that
        // day parks at 00:00:00 UTC — and two distinct contacts with one station on one band
        // share the key. The two-instance divergence the exact key was built for then came
        // straight back through it: B holds only its own row, disk holds both, and pairing by
        // ORDER folded A's confirmation onto B's contact and appended a second copy of B —
        // A's contact destroyed by the next full rewrite.
        let day = 20_000u64 * 86_400;
        let mut a = rec("W1AW", "20m", day);
        a.mode = "CW".into();
        a.time_known = false; // date-only: no TIME_ON in the source
        a.rst_sent = Some("599".into());
        a.award_confirmed = true;
        a.confirmed = true;
        a.qsl_rcvd.lotw = true;
        let mut b = rec("W1AW", "20m", day);
        b.mode = "CW".into();
        b.time_known = false;
        b.rst_sent = Some("339".into());

        let disk = adif_header() + &adif_record(&a) + &adif_record(&b);
        // The collision is the WRITER's and PARSER's, not the fixture's: round-tripped, both
        // rows really do come back time-unknown at the same fabricated midnight.
        assert!(
            parse_adif(&disk)
                .iter()
                .all(|r| !r.time_known && r.when_unix == day),
            "date-only rows round-trip as time-unknown at 00:00:00"
        );

        let mut mem = Logbook::new();
        mem.add(b); // B's memory: only its own contact
        mem.reconcile_disk(&disk);

        assert_eq!(mem.len(), 2, "both contacts survive");
        let with = |rst: &str| -> Vec<&QsoRecord> {
            mem.records()
                .iter()
                .map(|r| &**r)
                .filter(|r| r.rst_sent.as_deref() == Some(rst))
                .collect()
        };
        assert_eq!(with("599").len(), 1, "A's contact, once");
        assert_eq!(with("339").len(), 1, "B's contact, once");
        assert!(
            with("599")[0].award_confirmed && with("599")[0].qsl_rcvd.lotw,
            "the confirmation stays on the contact that earned it"
        );
        assert!(
            !with("339")[0].award_confirmed,
            "and is not folded onto the other contact"
        );
    }

    #[test]
    fn reconcile_disk_does_not_resurrect_a_deleted_qso() {
        // The operator deleted a mis-logged contact; the recovery runs BEFORE the rewrite
        // that persists the deletion, so the row is still on disk. Exact-identity matching
        // must not treat "gone from memory" as "new on disk" — the caller's contract is
        // that our copy still holds the record being changed, and the delete happens after.
        let day = 20_000u64 * 86_400;
        let (mut mem, disk) = two_instance_same_station(day + 6 * 3600, day + 18 * 3600);
        mem.reconcile_disk(&disk); // fold in A's row while we still hold ours
        assert_eq!(mem.len(), 2);
        let i = mem
            .records()
            .iter()
            .position(|r| r.when_unix == day + 18 * 3600)
            .unwrap();
        assert!(mem.delete(i));
        assert_eq!(mem.len(), 1, "the deleted QSO is gone and stays gone");
        assert_eq!(mem.records()[0].when_unix, day + 6 * 3600);
    }

    #[test]
    fn upload_state_merge_keeps_the_more_recent_per_source() {
        let older = UploadStatus {
            outcome: UploadOutcome::Pending,
            when_unix: 100,
            detail: None,
        };
        let newer = UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 200,
            detail: None,
        };
        let mut a = UploadState {
            lotw: Some(older.clone()),
            ..Default::default()
        };
        let b = UploadState {
            lotw: Some(newer.clone()),
            qrz: Some(newer.clone()),
            ..Default::default()
        };
        a.merge_recent(&b);
        assert_eq!(a.lotw, Some(newer.clone()), "newer LoTW status wins");
        assert_eq!(a.qrz, Some(newer.clone()), "absent-locally qrz is adopted");
        // A more-recent local status is NOT downgraded by an older incoming one.
        let mut c = UploadState {
            lotw: Some(newer.clone()),
            ..Default::default()
        };
        c.merge_recent(&UploadState {
            lotw: Some(older),
            ..Default::default()
        });
        assert_eq!(c.lotw.map(|u| u.outcome), Some(UploadOutcome::Accepted));
    }

    #[test]
    fn tempofast_rides_as_an_mfsk_submode_not_a_bare_invalid_mode() {
        // <MODE:9>TempoFast is rejected outright by TQSL — its cascade is MODE%SUBMODE ->
        // SUBMODE -> MODE, all three miss, "Invalid MODE", record dropped. MODE=MFSK resolves
        // to LoTW's DATA group and uploads.
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.mode = "TempoFast".into();
        let adif = adif_record(&r);
        assert!(adif.contains("<MODE:4>MFSK"), "must ride as MFSK: {adif}");
        assert!(adif.contains("TEMPOFAST"), "submode missing: {adif}");
        assert!(
            !adif.contains("<MODE:9>TempoFast"),
            "must NOT emit the bare invalid mode: {adif}"
        );
        // Round-trip fidelity: our own log can still tell TempoFast from TempoDeep.
        assert!(adif.contains("APP_TEMPO_MODE"), "app field missing: {adif}");
    }

    /// JS8 rides out as MODE=MFSK SUBMODE=JS8 — JS8 IS in the ADIF SUBMODE enumeration under
    /// MFSK (ADIF 3.1.x lists JS8 as an MFSK submode), and a bare <MODE:3>JS8 is not a MODE
    /// value, so TQSL would drop it exactly as it drops a bare FT2.
    #[test]
    fn js8_rides_out_as_mfsk_submode() {
        assert_eq!(adif_submode("JS8"), Some(("MFSK", "JS8")));
        assert_eq!(
            adif_submode("js8"),
            Some(("MFSK", "JS8")),
            "case-insensitive on the way in"
        );
    }

    /// #68 (rogerloxton): FreeDV and VarAC QSOs exported with an invalid ADIF mode.
    /// The typed spelling went straight into MODE — `<MODE:6>FREEDV`, `<MODE:7>VARA HF` —
    /// and neither is in the ADIF Mode enumeration, so TQSL drops the record exactly as it
    /// drops a bare `<MODE:9>TempoFast`. Both have a REGISTERED parent that is NOT MFSK:
    /// FreeDV is a DIGITALVOICE submode, the whole VARA family is DYNAMIC.
    #[test]
    fn freedv_and_vara_ride_as_their_registered_parent_mode_plus_submode() {
        for (typed, parent, submode) in [
            ("FreeDV", "DIGITALVOICE", "FREEDV"),
            ("FREEDV", "DIGITALVOICE", "FREEDV"),
            ("VARA HF", "DYNAMIC", "VARA HF"),
            ("VARAHF", "DYNAMIC", "VARA HF"),
            ("VARA FM 1200", "DYNAMIC", "VARA FM 1200"),
            ("VARA FM 9600", "DYNAMIC", "VARA FM 9600"),
            ("VARA SATELLITE", "DYNAMIC", "VARA SATELLITE"),
            // No registered submode says which VARA this was, so the operator's own
            // words ride as an unregistered SUBMODE — the parent is what makes the
            // record land, and nothing invents a speed or a band nobody measured.
            ("VARA", "DYNAMIC", "VARA"),
            ("VARA FM", "DYNAMIC", "VARA FM"),
        ] {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.mode = typed.into();
            let adif = adif_record(&r);
            assert!(
                adif.contains(&field("MODE", parent)),
                "{typed} must ride as MODE={parent}: {adif}"
            );
            assert!(
                adif.contains(&field("SUBMODE", submode)),
                "{typed} must carry SUBMODE={submode}: {adif}"
            );
            assert!(
                !adif.contains(&field("MODE", typed)),
                "{typed} must NOT emit the bare invalid mode: {adif}"
            );
            // Round-trip: our own file must still say what was actually worked, with the
            // operator's own spelling intact (APP_TEMPO_MODE, same cascade the Tempo modes use).
            let back = &parse_adif(&(adif_header() + &adif))[0];
            assert_eq!(back.mode, typed, "the typed mode must survive our own file");
            // ...and re-exporting that record must not emit the SUBMODE twice. FREEDV/VARA are
            // deliberately NOT in `promoted_submode`, so without the writer-derived filter in
            // `record_from` the parsed submode parks in `extra` and is re-emitted alongside the
            // one the writer regenerates — a malformed two-SUBMODE record on the second export.
            let again = adif_record(back);
            assert_eq!(
                again.matches("<SUBMODE:").count(),
                1,
                "{typed}: exactly one SUBMODE on re-export: {again}"
            );
        }
    }

    /// #68 guard: `adif_submode` returning a (MODE, SUBMODE) pair instead of a bare submode
    /// sits on the path EVERY export and EVERY upload crosses, so no mode that already worked
    /// may move a single byte. These goldens are the pre-#68 writer's exact output.
    #[test]
    fn existing_modes_emit_byte_identical_adif_mode_blocks() {
        for (mode, golden) in [
            ("FT8", "<MODE:3>FT8"),
            // ⤴ FT4 and Q65 were `<MODE:3>FT4` / `<MODE:3>Q65` here until 2026-09-21. That was
            // not a golden protecting correct output — it was this guard freezing a defect
            // along with the behaviour it meant to protect, which is the hazard of capturing
            // "the writer's exact output" rather than the output the spec asks for. Both are
            // MFSK submodes; see `adif_submode`.
            ("FT4", "<MODE:4>MFSK<SUBMODE:3>FT4"),
            ("CW", "<MODE:2>CW"),
            ("SSB", "<MODE:3>SSB"),
            ("RTTY", "<MODE:4>RTTY"),
            ("PSK31", "<MODE:5>PSK31"),
            // The PSK cockpit's other sub-mode. Neither carries a SUBMODE when the cockpit logs
            // it, so neither is written under PSK (see `psk_submode`).
            ("QPSK31", "<MODE:6>QPSK31"),
            ("SSTV", "<MODE:4>SSTV"),
            ("MFSK", "<MODE:4>MFSK"),
            ("Q65", "<MODE:4>MFSK<SUBMODE:3>Q65"),
            ("WSPR", "<MODE:4>WSPR"),
            (
                "TempoFast",
                "<MODE:4>MFSK<SUBMODE:9>TEMPOFAST<APP_TEMPO_MODE:9>TempoFast",
            ),
            (
                "TempoDeep",
                "<MODE:4>MFSK<SUBMODE:9>TEMPODEEP<APP_TEMPO_MODE:9>TempoDeep",
            ),
            ("FT2", "<MODE:4>MFSK<SUBMODE:3>FT2<APP_TEMPO_MODE:3>FT2"),
        ] {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.mode = mode.into();
            let adif = adif_record(&r);
            assert!(
                adif.contains(golden),
                "{mode}: the mode block moved — expected {golden} in {adif}"
            );
            // One MODE field, and a SUBMODE exactly when the golden has one (a mode that
            // never carried a submode must not grow one). `<APP_TEMPO_MODE:` does not
            // contain `<MODE:`, so the count is honest.
            assert_eq!(adif.matches("<MODE:").count(), 1, "{mode}: {adif}");
            assert_eq!(
                adif.matches("<SUBMODE:").count(),
                usize::from(golden.contains("<SUBMODE:")),
                "{mode}: {adif}"
            );
        }
    }

    /// ⭐ FLDIGI'S PSK CONTACTS ARE STORED AS THE MODE THEY WERE, AND WRITTEN BACK AS FLDIGI WROTE
    /// THEM. fldigi logs ADIF 3's `<MODE:3>PSK <SUBMODE:5>PSK31`, and the reader kept only the PSK,
    /// so the "new mode" need read a PSK31 station as new against a PSK31 contact. Stored as PSK31
    /// now, the contact still leaves in the shape it came in: the operator's own file and what an
    /// upload sends both carry `MODE=PSK` and the submode, once each, so a service receives it in
    /// the form it always did.
    #[test]
    fn an_fldigi_psk_contact_is_stored_as_its_submode_and_written_back_as_fldigi_wrote_it() {
        for sub in ["PSK31", "PSK63", "PSK125", "QPSK31", "8PSK125F"] {
            let src = format!(
                "<CALL:5>C56YK<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m\
                 <MODE:3>PSK<SUBMODE:{}>{sub}<EOR>",
                sub.len()
            );
            let got = parse_adif(&(adif_header() + &src));
            assert_eq!(got.len(), 1, "{src}");
            assert_eq!(got[0].mode, sub, "stored as the submode");
            for out in [adif_record(&got[0]), adif_record_own_log(&got[0])] {
                assert!(
                    out.contains("<MODE:3>PSK<"),
                    "MODE is the PSK parent: {out}"
                );
                let submode = format!("<SUBMODE:{}>{sub}<", sub.len());
                assert!(out.contains(&submode), "{submode} in {out}");
                assert_eq!(out.matches("<MODE:").count(), 1, "{out}");
                assert_eq!(out.matches("<SUBMODE:").count(), 1, "{out}");
                // Read back, it is the same contact, and it writes the same bytes again.
                let back = parse_adif(&(adif_header() + &out));
                assert_eq!(back[0].mode, sub, "{out}");
                assert_eq!(adif_record_own_log(&back[0]), adif_record_own_log(&got[0]));
            }
        }
    }

    /// ⭐ JTTY GOES OUT AS ADIF 3.1.8 SPELLS IT, AND COMES IN UNDER EITHER SPELLING. ADIF 3.1.8
    /// adds JTTY as a submode of MFSK, so a JTTY contact goes out as `MODE=MFSK SUBMODE=JTTY`, to
    /// the file and to every upload, as FT4 does. An older log's bare `MODE=JTTY` (WSJT-X's own
    /// spelling) is still read as JTTY, and both spellings go back out the same way.
    #[test]
    fn jtty_goes_out_under_mfsk_and_comes_in_under_either_spelling() {
        let mut own = rec("K1ABC", "20m", 1_782_583_500);
        own.mode = "JTTY".into();
        for out in [adif_record(&own), adif_record_own_log(&own)] {
            assert!(out.contains("<MODE:4>MFSK<"), "MODE is MFSK: {out}");
            assert!(out.contains("<SUBMODE:4>JTTY<"), "SUBMODE is JTTY: {out}");
            assert_eq!(out.matches("<MODE:").count(), 1, "{out}");
            assert_eq!(out.matches("<SUBMODE:").count(), 1, "{out}");
        }
        for spelling in [
            "<MODE:4>JTTY",
            "<MODE:4>MFSK<SUBMODE:4>JTTY",
            "<MODE:4>mfsk<SUBMODE:4>jtty",
        ] {
            let src = format!(
                "<CALL:5>C56YK<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m{spelling}<EOR>"
            );
            let got = parse_adif(&(adif_header() + &src));
            assert_eq!(got.len(), 1, "{src}");
            assert_eq!(got[0].mode, "JTTY", "{spelling} is stored as JTTY");
            for out in [adif_record(&got[0]), adif_record_own_log(&got[0])] {
                assert!(out.contains("<MODE:4>MFSK<"), "{spelling}: {out}");
                assert!(out.contains("<SUBMODE:4>JTTY<"), "{spelling}: {out}");
                assert_eq!(out.matches("<MODE:").count(), 1, "{out}");
                assert_eq!(out.matches("<SUBMODE:").count(), 1, "{out}");
                let back = parse_adif(&(adif_header() + &out));
                assert_eq!(back[0].mode, "JTTY", "{out}");
                assert_eq!(adif_record_own_log(&back[0]), adif_record_own_log(&got[0]));
            }
        }
    }

    /// ⭐ A FREEDV CONTACT ANOTHER LOGGER WROTE IS STORED AS FREEDV, AND WRITTEN BACK AS IT CAME.
    /// The ADIF form is `<MODE:12>DIGITALVOICE <SUBMODE:6>FREEDV` (ADIF 3.1.4+). The reader kept
    /// only the DIGITALVOICE, so a FreeDV station on the Needed board could never be cleared by a
    /// FreeDV contact imported from another logger. Stored as FREEDV now (fldigi's PSK
    /// precedent), the row leaves in exactly the bytes it left in while it was stored as
    /// DIGITALVOICE: the same MODE and SUBMODE once each, and no APP_TEMPO_MODE it never had.
    #[test]
    fn an_imported_digitalvoice_freedv_contact_is_freedv_and_written_back_as_it_came() {
        for (mode, sub) in [("DIGITALVOICE", "FREEDV"), ("digitalvoice", "FreeDV")] {
            let src = format!(
                "<CALL:5>W5FDV<QSO_DATE:8>20261014<TIME_ON:6>010203<BAND:3>20m\
                 <MODE:{}>{mode}<SUBMODE:{}>{sub}<EOR>",
                mode.len(),
                sub.len()
            );
            let got = parse_adif(&(adif_header() + &src));
            assert_eq!(got.len(), 1, "{src}");
            assert_eq!(got[0].mode, "FREEDV", "stored as FreeDV: {src}");
            // What the same row wrote while it was stored under its parent.
            let mut before = got[0].clone();
            before.mode = mode.to_string();
            for (out, was) in [
                (adif_record(&got[0]), adif_record(&before)),
                (adif_record_own_log(&got[0]), adif_record_own_log(&before)),
            ] {
                // Byte-identical for the registered spelling. A lower-case source's MODE leaves in
                // the registered spelling, as fldigi's lower-case `psk` does (`psk_parent`); every
                // other byte is the same.
                if mode == "DIGITALVOICE" {
                    assert_eq!(out, was, "byte-identical to the DIGITALVOICE row");
                } else {
                    assert_eq!(out, was.replace(mode, "DIGITALVOICE"), "only MODE's case");
                }
                assert_eq!(out.matches("<MODE:").count(), 1, "{out}");
                assert_eq!(out.matches("<SUBMODE:").count(), 1, "{out}");
                assert!(!out.contains("APP_TEMPO_MODE"), "{out}");
                let back = parse_adif(&(adif_header() + &out));
                assert_eq!(back[0].mode, "FREEDV", "{out}");
                assert_eq!(adif_record_own_log(&back[0]), out_own(&got[0]));
            }
        }
        // Another DIGITALVOICE submode is not FreeDV, and stays as it was.
        let dmr = parse_adif(
            &(adif_header()
                + "<CALL:5>W1DMR<QSO_DATE:8>20261014<TIME_ON:6>010203<BAND:2>2m\
                   <MODE:12>DIGITALVOICE<SUBMODE:3>DMR<EOR>"),
        );
        assert_eq!(dmr[0].mode, "DIGITALVOICE");
    }

    fn out_own(r: &QsoRecord) -> String {
        adif_record_own_log(r)
    }

    /// ⭐ THE WSJT-X FAMILY ROUND-TRIPS, AND THE EXPORT IS THE HALF THAT WAS BROKEN.
    ///
    /// `promoted_submode` has listed FT4, Q65, FST4 and FST4W since it was written, so Nexus
    /// READ `<mode:4>MFSK <submode:3>FT4` correctly and stored mode="FT4" — and then wrote it
    /// back as a bare `<MODE:3>FT4`, a MODE the closed enumeration does not contain. One
    /// direction of a round trip the other direction already knew.
    ///
    /// Asserted as a ROUND TRIP rather than on the export alone, because the export string on
    /// its own cannot tell a fixed writer from a writer that now loses the mode a different
    /// way — the failure `promoted_submode`'s own comment describes ("our own export re-imports
    /// as bare MFSK and the mode is lost on the next full save").
    /// ⛔ **A TWO-FER NAMES ONE PARK IN `MY_SIG_INFO`** (operator review of 1.15.0, A2).
    ///
    /// The pair went out as a single value, so every consumer of the lifetime log read a
    /// park id that resolves to nothing. `adif_for_activation` was already correct — the
    /// rule was stated and enforced in exactly one place, and tested only there.
    #[test]
    fn a_two_fer_names_one_park_in_my_sig_info_and_keeps_both_in_the_dedicated_field() {
        let mut r = rec("K1ABC", "20m", 1_782_583_500);
        r.ota.my_program = Some("POTA".into());
        r.ota.my_ref = Some("US-1234,US-5678".into());
        let adi = adif_record(&r);

        assert!(
            adi.contains("<MY_SIG_INFO:7>US-1234"),
            "MY_SIG_INFO must name ONE park: {adi}"
        );
        assert!(
            !adi.contains("US-1234,US-5678") || !adi.contains("MY_SIG_INFO:15"),
            "the comma pair must not be one MY_SIG_INFO value: {adi}"
        );
        // Nothing is LOST: the dedicated field is the one that can hold a list, and this
        // file's own parser reads it that way.
        assert!(
            adi.contains("<MY_POTA_REF:15>US-1234,US-5678"),
            "the second park must survive in MY_POTA_REF: {adi}"
        );
        // Control: a single-park activation is untouched by the split.
        let mut one = rec("K2DEF", "20m", 1_782_583_500);
        one.ota.my_program = Some("POTA".into());
        one.ota.my_ref = Some("US-1234".into());
        let adi1 = adif_record(&one);
        assert!(adi1.contains("<MY_SIG_INFO:7>US-1234"), "{adi1}");
        assert!(adi1.contains("<MY_POTA_REF:7>US-1234"), "{adi1}");
    }

    /// ⛔ **…AND A TWO-FER READS BACK AS TWO PARKS** — the read half the test above left open.
    ///
    /// The writer moved the pair out of `(MY_)SIG_INFO` into `(MY_)POTA_REF`, and the reader kept
    /// preferring `SIG_INFO` — `remove`ing `POTA_REF` as it did, so the list did not even reach
    /// `extra`. Reading back what this build wrote kept the first park and lost the second for
    /// good: `log.adi` re-read, an export re-imported, the logbook-database conversion. Asserted
    /// on the RECORD, on both sides, with DIFFERENT parks on each so a reader that crossed the
    /// two sides could not pass.
    #[test]
    fn a_two_fer_reads_back_with_both_parks_on_either_side() {
        let mut r = rec("K1ABC", "20m", 1_782_583_500);
        r.ota = Ota {
            my_program: Some("POTA".into()),
            my_ref: Some("US-1234,US-5678".into()),
            their_program: Some("POTA".into()),
            their_ref: Some("US-2222,US-3333".into()),
            iota: None,
        };
        let mut lb = Logbook::new();
        lb.add(r.clone());
        let exported = lb.adif();
        let mut back = Logbook::new();
        back.import_adif(&exported);
        let got = &back.records()[0];
        assert_eq!(
            got.ota.my_ref.as_deref(),
            Some("US-1234,US-5678"),
            "my second park was lost: {exported}"
        );
        assert_eq!(
            got.ota.their_ref.as_deref(),
            Some("US-2222,US-3333"),
            "their second park was lost: {exported}"
        );
        assert_eq!(got.ota, r.ota);
        // A POTA side's three tags are all re-derived by the writer, so none is parked…
        assert!(
            !got.extra
                .iter()
                .any(|(k, _)| k.contains("SIG") || k.contains("_REF")),
            "{:?}",
            got.extra
        );
        // …and the next full save writes the same parks again: a fixed point, not a slow leak.
        assert_eq!(parse_adif(&back.adif())[0].ota, r.ota);
    }

    /// The same read, of a file ANOTHER logger wrote the way ADIF 3.1.4 lays a two-fer out: one
    /// park in `SIG_INFO`, the whole list in the dedicated `POTA_REF`. `SIG` in any case, or
    /// absent — the dedicated field names the programme by itself.
    #[test]
    fn a_spec_style_two_fer_from_another_logger_keeps_both_parks() {
        let text = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <MY_SIG:4>POTA<MY_SIG_INFO:7>US-1234<MY_POTA_REF:15>US-1234,US-5678\
                    <SIG:4>pota<SIG_INFO:7>US-2222<POTA_REF:15>US-2222,US-3333<EOR>\n\
                    <CALL:5>K2DEF<QSO_DATE:8>20260909<TIME_ON:6>130000<BAND:3>20m<MODE:3>SSB\
                    <SIG_INFO:7>US-2222<POTA_REF:15>US-2222,US-3333<EOR>\n";
        let recs = parse_adif(text);
        assert_eq!(recs.len(), 2);
        assert_eq!(recs[0].ota.my_program.as_deref(), Some("POTA"));
        assert_eq!(recs[0].ota.my_ref.as_deref(), Some("US-1234,US-5678"));
        assert_eq!(recs[0].ota.their_program.as_deref(), Some("POTA"));
        assert_eq!(recs[0].ota.their_ref.as_deref(), Some("US-2222,US-3333"));
        assert_eq!(recs[1].ota.their_program.as_deref(), Some("POTA"));
        assert_eq!(recs[1].ota.their_ref.as_deref(), Some("US-2222,US-3333"));
    }

    /// GUARD: the files that already exist. 1.14.0 wrote a two-fer into BOTH `MY_SIG_INFO` and
    /// `MY_POTA_REF`; a writer from before the dedicated field — and a logger that never uses it
    /// — puts it in `MY_SIG_INFO` alone. Both still read as two parks.
    #[test]
    fn a_two_fer_written_before_the_split_still_reads_both_parks() {
        let text = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <MY_SIG:4>POTA<MY_SIG_INFO:15>US-1234,US-5678<MY_POTA_REF:15>US-1234,US-5678\
                    <SIG:4>POTA<SIG_INFO:15>US-2222,US-3333<POTA_REF:15>US-2222,US-3333<EOR>\n\
                    <CALL:5>K2DEF<QSO_DATE:8>20260909<TIME_ON:6>130000<BAND:3>20m<MODE:3>SSB\
                    <MY_SIG:4>POTA<MY_SIG_INFO:15>US-1234,US-5678\
                    <SIG:4>POTA<SIG_INFO:15>US-2222,US-3333<EOR>\n";
        let recs = parse_adif(text);
        assert_eq!(recs.len(), 2);
        for r in &recs {
            assert_eq!(
                r.ota.my_ref.as_deref(),
                Some("US-1234,US-5678"),
                "{}",
                r.call
            );
            assert_eq!(
                r.ota.their_ref.as_deref(),
                Some("US-2222,US-3333"),
                "{}",
                r.call
            );
        }
    }

    /// GUARD: the precedence the two-fer fix must NOT move. A SOTA reference still wins over a
    /// POTA pair on the same side; a `SIG` that is not POTA (WWFF) still reads its own
    /// `SIG_INFO`, not the `POTA_REF` beside it; and a `SIG_INFO` that names a park the list
    /// does NOT — here the same park, written with the location suffix ADIF's POTARef type
    /// allows (`xxxx-nnnnn@yyyyyy`) — is read as before. Every candidate carries a DIFFERENT
    /// value, so each assertion names its winner.
    #[test]
    fn sota_still_wins_and_a_sig_the_list_does_not_agree_with_still_reads_its_own_info() {
        let text = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <SOTA_REF:10>W7A/MN-001<SIG:4>POTA<SIG_INFO:7>US-1234\
                    <POTA_REF:15>US-1234,US-5678<MY_SOTA_REF:10>W7A/MN-002<MY_SIG:4>POTA\
                    <MY_SIG_INFO:7>US-4444<MY_POTA_REF:7>US-4444<EOR>\n\
                    <CALL:5>K2DEF<QSO_DATE:8>20260909<TIME_ON:6>130000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>WWFF<SIG_INFO:8>KFF-1234<POTA_REF:7>US-1234\
                    <MY_SIG:4>WWFF<MY_SIG_INFO:8>KFF-4444<MY_POTA_REF:7>US-4444<EOR>\n\
                    <CALL:5>K3GHI<QSO_DATE:8>20260909<TIME_ON:6>140000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>POTA<SIG_INFO:7>US-4567<POTA_REF:13>US-4567@US-VA<EOR>\n";
        let recs = parse_adif(text);
        assert_eq!(recs.len(), 3);
        let side = |program: &Option<String>, reference: &Option<String>| {
            (program.clone(), reference.clone())
        };
        let (sota, wwff, located) = (&recs[0].ota, &recs[1].ota, &recs[2].ota);
        assert_eq!(
            side(&sota.their_program, &sota.their_ref),
            (Some("SOTA".into()), Some("W7A/MN-001".into()))
        );
        assert_eq!(
            side(&sota.my_program, &sota.my_ref),
            (Some("SOTA".into()), Some("W7A/MN-002".into()))
        );
        assert_eq!(
            side(&wwff.their_program, &wwff.their_ref),
            (Some("WWFF".into()), Some("KFF-1234".into()))
        );
        assert_eq!(
            side(&wwff.my_program, &wwff.my_ref),
            (Some("WWFF".into()), Some("KFF-4444".into()))
        );
        assert_eq!(
            side(&located.their_program, &located.their_ref),
            (Some("POTA".into()), Some("US-4567".into()))
        );
    }

    /// The reference a side cannot hold is PARKED in `extra`, not dropped. A side holds one
    /// programme, so a WWFF park that is also a POTA park, or a summit inside a park, reads as
    /// the one that wins above — and the reader used to `remove` the other programme's tags and
    /// throw them away on every import. Nothing models them, which is what `extra` is for:
    /// kept verbatim, written back out once, and read the same way again.
    #[test]
    fn the_reference_a_side_cannot_hold_rides_in_extra_instead_of_being_dropped() {
        let text = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <SOTA_REF:10>W7A/MN-001<SIG:4>POTA<SIG_INFO:7>US-1234\
                    <POTA_REF:15>US-1234,US-5678<MY_SOTA_REF:10>W7A/MN-002<MY_SIG:4>POTA\
                    <MY_SIG_INFO:7>US-4444<MY_POTA_REF:7>US-4444<EOR>\n\
                    <CALL:5>K2DEF<QSO_DATE:8>20260909<TIME_ON:6>130000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>WWFF<SIG_INFO:8>KFF-1234<POTA_REF:7>US-1234\
                    <MY_SIG:4>WWFF<MY_SIG_INFO:8>KFF-4444<MY_POTA_REF:7>US-4444<EOR>\n";
        let recs = parse_adif(text);
        assert_eq!(recs.len(), 2);
        let parked = |r: &QsoRecord, k: &str| {
            r.extra
                .iter()
                .find(|(name, _)| name == k)
                .map(|(_, v)| v.clone())
        };
        let (summit, wwff) = (&recs[0], &recs[1]);
        assert_eq!(parked(wwff, "POTA_REF").as_deref(), Some("US-1234"));
        assert_eq!(parked(wwff, "MY_POTA_REF").as_deref(), Some("US-4444"));
        assert_eq!(parked(summit, "SIG").as_deref(), Some("POTA"));
        assert_eq!(parked(summit, "SIG_INFO").as_deref(), Some("US-1234"));
        assert_eq!(
            parked(summit, "POTA_REF").as_deref(),
            Some("US-1234,US-5678")
        );
        assert_eq!(parked(summit, "MY_SIG").as_deref(), Some("POTA"));
        assert_eq!(parked(summit, "MY_SIG_INFO").as_deref(), Some("US-4444"));
        assert_eq!(parked(summit, "MY_POTA_REF").as_deref(), Some("US-4444"));
        // What wins is modelled, never parked as well.
        assert_eq!(parked(summit, "SOTA_REF"), None);
        assert_eq!(parked(wwff, "SIG"), None);
        for r in &recs {
            let out = adif_record(r);
            for tag in [
                "SIG",
                "SIG_INFO",
                "SOTA_REF",
                "POTA_REF",
                "MY_SIG",
                "MY_SIG_INFO",
                "MY_SOTA_REF",
                "MY_POTA_REF",
            ] {
                assert!(
                    out.matches(&format!("<{tag}:")).count() <= 1,
                    "{tag} written twice: {out}"
                );
            }
            let again = &parse_adif(&out)[0];
            assert_eq!(again.ota, r.ota, "{out}");
            assert_eq!(again.extra, r.extra, "{out}");
        }
    }

    /// ⭐ WWFF GOES OUT IN ITS DEDICATED FIELD AS WELL, AND COMES IN FROM IT. ADIF (3.1.3 on, and
    /// 3.1.8, the version this writer declares) has `WWFF_REF`/`MY_WWFF_REF`; a WWFF side is
    /// written as `SIG`=WWFF/`SIG_INFO` (what every logger reads) AND the dedicated field, the
    /// way a POTA side writes `POTA_REF` beside its pair. Read back, a lone `WWFF_REF` is the
    /// side's WWFF reference, and one agreeing with `SIG_INFO` is consumed rather than parked, so
    /// it is written once. One beside another programme's side (a POTA park that is also a WWFF
    /// area) still rides in `extra`.
    #[test]
    fn wwff_is_written_to_and_read_from_its_dedicated_field() {
        let mut r = rec("DL0XYZ", "20m", 1_790_000_000);
        r.ota.their_program = Some("WWFF".into());
        r.ota.their_ref = Some("DLFF-0001".into());
        r.ota.my_program = Some("WWFF".into());
        r.ota.my_ref = Some("KFF-1234".into());
        let out = adif_record(&r);
        for want in [
            "<SIG:4>WWFF<SIG_INFO:9>DLFF-0001<WWFF_REF:9>DLFF-0001",
            "<MY_SIG:4>WWFF<MY_SIG_INFO:8>KFF-1234<MY_WWFF_REF:8>KFF-1234",
        ] {
            assert!(out.contains(want), "{want} missing: {out}");
        }
        let back = &parse_adif(&out)[0];
        assert_eq!(back.ota, r.ota, "{out}");
        assert!(back.extra.is_empty(), "{:?}", back.extra);
        assert_eq!(adif_record(back).matches("<WWFF_REF:").count(), 1);

        // A file with the dedicated fields alone (another logger's, or a WWFF log search export).
        let lone = "<CALL:6>DL0XYZ<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <WWFF_REF:9>dlff-0001<MY_WWFF_REF:8>KFF-1234<EOR>\n";
        let rec = &parse_adif(lone)[0];
        assert_eq!(
            (
                rec.ota.their_program.as_deref(),
                rec.ota.their_ref.as_deref()
            ),
            (Some("WWFF"), Some("DLFF-0001"))
        );
        assert_eq!(
            (rec.ota.my_program.as_deref(), rec.ota.my_ref.as_deref()),
            (Some("WWFF"), Some("KFF-1234"))
        );
        assert!(rec.extra.is_empty(), "{:?}", rec.extra);

        // CONTROL: beside a POTA park the WWFF area is not the side; it rides along, once.
        let both = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>POTA<SIG_INFO:7>US-1234<WWFF_REF:8>KFF-1234<EOR>\n";
        let rec = &parse_adif(both)[0];
        assert_eq!(rec.ota.their_program.as_deref(), Some("POTA"));
        assert_eq!(rec.ota.their_ref.as_deref(), Some("US-1234"));
        assert_eq!(
            rec.extra,
            vec![("WWFF_REF".to_string(), "KFF-1234".to_string())]
        );
        assert_eq!(adif_record(rec).matches("<WWFF_REF:").count(), 1);
    }

    /// ⭐ A ROW IMPORTED BEFORE NEXUS KNEW `WWFF_REF` IS WRITTEN WITH ONE. Such an import stored the
    /// side as WWFF and parked the logger's own `WWFF_REF` in `extra` beside it, and the store keeps
    /// that row as it was. The side writes its own `WWFF_REF` now, so the parked copy is skipped:
    /// the same value would be a duplicate, and a different one a second reference in the file. As
    /// with a contest tag the exchange already wrote, the side's is the one written and the other
    /// stays in the store, where the contact card shows it. The `MY_` side the same way. Beside a
    /// POTA side the parked `WWFF_REF` is the only one, and is written (the control).
    #[test]
    fn a_parked_wwff_ref_beside_a_wwff_side_is_not_written_twice() {
        let mut r = rec("DL0XYZ", "20m", 1_790_000_000);
        r.ota.their_program = Some("WWFF".into());
        r.ota.their_ref = Some("DLFF-0001".into());
        r.ota.my_program = Some("WWFF".into());
        r.ota.my_ref = Some("KFF-1234".into());
        r.extra = vec![
            ("MY_WWFF_REF".into(), "KFF-1234".into()),
            ("WWFF_REF".into(), "DLFF-0001".into()),
        ];
        let out = adif_record(&r);
        assert_eq!(out.matches("<WWFF_REF:").count(), 1, "{out}");
        assert_eq!(out.matches("<MY_WWFF_REF:").count(), 1, "{out}");
        // A parked value that disagrees with the side is not written either: the side's is.
        r.extra = vec![("WWFF_REF".into(), "DLFF-0002".into())];
        let out = adif_record(&r);
        assert_eq!(out.matches("<WWFF_REF:").count(), 1, "{out}");
        assert!(out.contains("<WWFF_REF:9>DLFF-0001"), "{out}");
        // CONTROL: beside a POTA side it is the only WWFF_REF, and goes out.
        r.ota.their_program = Some("POTA".into());
        r.ota.their_ref = Some("US-1234".into());
        assert!(adif_record(&r).contains("<WWFF_REF:9>DLFF-0002"));
    }

    /// A `WWFF_REF` that disagrees with the `SIG_INFO` of a WWFF side is KEPT, in `extra`, not
    /// dropped: `SIG_INFO` names the side (as it wins over `POTA_REF` on a POTA side), and the
    /// other value stays on the contact for the operator to see. It is written once, the side's.
    #[test]
    fn a_disagreeing_wwff_ref_on_a_wwff_side_is_kept_not_dropped() {
        let text = "<CALL:6>DL0XYZ<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>WWFF<SIG_INFO:9>DLFF-0001<WWFF_REF:9>DLFF-0002<EOR>\n";
        let r = &parse_adif(text)[0];
        assert_eq!(r.ota.their_ref.as_deref(), Some("DLFF-0001"));
        assert_eq!(
            r.extra,
            vec![("WWFF_REF".to_string(), "DLFF-0002".to_string())]
        );
        let out = adif_record(r);
        assert_eq!(out.matches("<WWFF_REF:").count(), 1, "{out}");
        assert!(out.contains("<WWFF_REF:9>DLFF-0001"), "{out}");
    }

    /// An edit that moves a side to WWFF takes along a `WWFF_REF` the side carried beside its old
    /// park: left behind, the record would be written with two of them, and the first one, the
    /// old area, is what a reader keeping the first copy takes.
    #[test]
    fn an_edit_to_a_wwff_side_writes_one_wwff_reference() {
        let text = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>POTA<SIG_INFO:7>US-1234<WWFF_REF:8>KFF-1234<EOR>\n";
        let mut lb = Logbook::new();
        lb.import_adif(text);
        let mut edited = lb.records()[0].as_ref().clone();
        edited.extra = Vec::new(); // the edit payload always arrives without it
        edited.ota.their_program = Some("WWFF".into());
        edited.ota.their_ref = Some("KFF-9999".into());
        assert!(lb.update_record(0, edited));
        let out = lb.adif();
        assert_eq!(out.matches("<WWFF_REF:").count(), 1, "{out}");
        assert!(out.contains("<WWFF_REF:8>KFF-9999"), "{out}");
    }

    /// ⭐ AN EDIT THAT CHANGES THE MODE TAKES ALONG A SUBMODE THE NEW MODE DOES NOT HAVE. A SUBMODE
    /// the reader does not promote rides in `extra` (fldigi's PSK31 under MODE=PSK, Log4OM's USB
    /// under SSB) and describes the mode the row HAD. Left behind, an fldigi PSK31 contact corrected
    /// to CW went out as `MODE=CW SUBMODE=PSK31`, a record that contradicts itself, in the file and
    /// in every upload. A PSK submode follows the row to its new PSK mode instead, so the contact
    /// keeps the shape it was imported in.
    #[test]
    fn an_edit_that_changes_the_mode_takes_along_a_submode_the_new_mode_does_not_have() {
        let row = |mode: &str, sub: Option<&str>| {
            let sub = sub.map_or(String::new(), |s| format!("<SUBMODE:{}>{s}", s.len()));
            format!(
                "<CALL:5>C56YK<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m\
                 <MODE:{}>{mode}{sub}<EOR>\n",
                mode.len()
            )
        };
        // An edit as the Logbook form sends one: every field, and no passthrough fields.
        let edit_in = |lb: &mut Logbook, change: &dyn Fn(&mut QsoRecord)| {
            let mut r = lb.records()[0].as_ref().clone();
            r.extra = Vec::new();
            change(&mut r);
            assert!(lb.update_record(0, r));
            lb.adif()
        };
        let edit = |text: &str, change: &dyn Fn(&mut QsoRecord)| {
            let mut lb = Logbook::new();
            lb.import_adif(text);
            edit_in(&mut lb, change)
        };
        let submodes = |out: &str| out.matches("<SUBMODE:").count();
        let to = |mode: &'static str| move |r: &mut QsoRecord| r.mode = mode.into();

        // fldigi's PSK31, corrected to CW: a CW contact, with no SUBMODE.
        let out = edit(&row("PSK", Some("PSK31")), &to("CW"));
        assert!(out.contains("<MODE:2>CW<"), "{out}");
        assert_eq!(
            submodes(&out),
            0,
            "a CW contact names no PSK31 submode: {out}"
        );

        // Corrected to PSK63: still MODE=PSK, with the new submode.
        let out = edit(&row("PSK", Some("PSK31")), &to("PSK63"));
        assert!(out.contains("<MODE:3>PSK<"), "{out}");
        assert!(out.contains("<SUBMODE:5>PSK63<"), "{out}");
        assert_eq!(submodes(&out), 1, "{out}");
        assert_eq!(parse_adif(&out)[0].mode, "PSK63", "{out}");

        // A row an earlier build imported, stored as PSK with its SUBMODE beside it, is mended by
        // its next edit as well.
        let mut old = parse_adif(&row("PSK", Some("PSK31"))).remove(0);
        old.mode = "PSK".into();
        for (mode, tag, sub) in [
            ("CW", "<MODE:2>CW<", None),
            ("PSK63", "<MODE:3>PSK<", Some("<SUBMODE:5>PSK63<")),
        ] {
            let mut form = old.clone();
            form.extra = Vec::new();
            form.mode = mode.into();
            let out = adif_record_own_log(&edited(&old, form));
            assert!(out.contains(tag), "{mode}: {out}");
            assert_eq!(submodes(&out), usize::from(sub.is_some()), "{mode}: {out}");
            assert!(sub.is_none_or(|s| out.contains(s)), "{mode}: {out}");
        }

        // Corrected to a bare PSK: PSK31 is still a submode of it, and stays.
        let out = edit(&row("PSK", Some("PSK31")), &to("PSK"));
        assert!(out.contains("<MODE:3>PSK<"), "{out}");
        assert!(out.contains("<SUBMODE:5>PSK31<"), "{out}");
        assert_eq!(submodes(&out), 1, "{out}");

        // Log4OM's sideband goes when the mode leaves phone, and stays when a generic phone mode
        // is corrected to the one it is a submode of.
        let out = edit(&row("SSB", Some("USB")), &to("CW"));
        assert_eq!(submodes(&out), 0, "{out}");
        let out = edit(&row("PH", Some("USB")), &to("SSB"));
        assert!(out.contains("<MODE:3>SSB<"), "{out}");
        assert!(out.contains("<SUBMODE:3>USB<"), "{out}");
        assert_eq!(submodes(&out), 1, "{out}");

        // The PSK cockpit's own contact carries no SUBMODE, and gains none.
        let out = edit(&row("PSK31", None), &to("PSK63"));
        assert!(out.contains("<MODE:5>PSK63<"), "{out}");
        assert_eq!(submodes(&out), 0, "{out}");

        // CONTROLS — an edit of any other field leaves the SUBMODE exactly as it was, and the
        // pairs the writer derives (FT4 and JS8 under MFSK) are untouched.
        let named = |r: &mut QsoRecord| r.name = Some("Hiram".into());
        for (text, keep) in [
            (row("PSK", Some("PSK31")), "<MODE:3>PSK<"),
            (row("SSB", Some("USB")), "<MODE:3>SSB<"),
            (row("MFSK", Some("FT4")), "<MODE:4>MFSK<SUBMODE:3>FT4<"),
            (row("MFSK", Some("JS8")), "<MODE:4>MFSK<SUBMODE:3>JS8<"),
            // A submode none of this file's tables knows: an edit of the mode would drop it, an
            // edit of anything else must not.
            (row("OLIVIA", Some("OLIVIA 8/250")), "<MODE:6>OLIVIA<"),
        ] {
            let mut lb = Logbook::new();
            lb.import_adif(&text);
            let before = lb.adif();
            let out = edit_in(&mut lb, &named);
            assert!(out.contains(keep), "{out}");
            assert_eq!(submodes(&out), 1, "{out}");
            assert_eq!(
                out.replace("<NAME:5>Hiram", ""),
                before,
                "only the name moved: {out}"
            );
        }
    }

    /// An edit that CHANGES a side takes that side's parked reference with it. The parked tag
    /// described the reference the side had; left in `extra` it is written AFTER the edited one,
    /// and a repeated tag's LAST copy is the one a reader keeps. So the next read of the log would
    /// put the old park back over the operator's correction — or bring back a park they removed.
    #[test]
    fn an_edit_that_changes_a_side_takes_its_parked_reference_with_it() {
        let text = "<CALL:5>K2DEF<QSO_DATE:8>20260909<TIME_ON:6>130000<BAND:3>20m<MODE:3>SSB\
                    <SIG:4>WWFF<SIG_INFO:8>KFF-1234<POTA_REF:7>US-1234\
                    <MY_SIG:4>WWFF<MY_SIG_INFO:8>KFF-4444<MY_POTA_REF:7>US-4444<EOR>\n";
        let mut lb = Logbook::new();
        lb.import_adif(text);
        // Their park corrected to a different POTA park, and my own park removed.
        let mut edited = lb.records()[0].as_ref().clone();
        edited.extra = Vec::new(); // the edit payload always arrives without it
        edited.ota.their_program = Some("POTA".into());
        edited.ota.their_ref = Some("US-9999".into());
        edited.ota.my_program = None;
        edited.ota.my_ref = None;
        assert!(lb.update_record(0, edited));
        let out = lb.adif();
        assert_eq!(out.matches("<POTA_REF:").count(), 1, "{out}");
        let back = &parse_adif(&out)[0];
        assert_eq!(
            back.ota.their_ref.as_deref(),
            Some("US-9999"),
            "the correction did not hold: {out}"
        );
        assert_eq!(
            (back.ota.my_program.as_deref(), back.ota.my_ref.as_deref()),
            (None, None),
            "the removed park came back: {out}"
        );

        // Where the stale copy WINS the read: a summit hunted inside a park, corrected to a
        // different park. The parked POTA pair agrees with itself, so left behind it would be
        // read back in place of the correction.
        let summit = "<CALL:5>K1ABC<QSO_DATE:8>20260909<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB\
                      <SOTA_REF:10>W7A/MN-001<SIG:4>POTA<SIG_INFO:7>US-1234\
                      <POTA_REF:15>US-1234,US-5678<EOR>\n";
        let mut lb = Logbook::new();
        lb.import_adif(summit);
        let mut edited = lb.records()[0].as_ref().clone();
        edited.extra = Vec::new();
        edited.ota.their_program = Some("POTA".into());
        edited.ota.their_ref = Some("US-9999".into());
        assert!(lb.update_record(0, edited));
        let out = lb.adif();
        assert_eq!(
            parse_adif(&out)[0].ota.their_ref.as_deref(),
            Some("US-9999"),
            "the old park came back over the correction: {out}"
        );

        // CONTROL — an edit that leaves the parks alone keeps what rides with them.
        let mut lb = Logbook::new();
        lb.import_adif(text);
        let mut named = lb.records()[0].as_ref().clone();
        named.extra = Vec::new();
        named.name = Some("Hiram".into());
        assert!(lb.update_record(0, named));
        let kept = &lb.records()[0];
        assert!(
            kept.extra
                .contains(&("POTA_REF".to_string(), "US-1234".to_string())),
            "{:?}",
            kept.extra
        );
        assert!(
            kept.extra
                .contains(&("MY_POTA_REF".to_string(), "US-4444".to_string())),
            "{:?}",
            kept.extra
        );
    }

    /// ⛔ **AN EMPTY ENUMERATION FIELD IS NEVER EMITTED** (operator review of 1.15.0, A4).
    ///
    /// An import whose source omitted MODE — an ordinary spreadsheet or paper-log
    /// conversion — stored `mode = ""` and re-exported `<MODE:0>`, the same malformed shape
    /// this function already guards BAND and FREQ against. GRIDSQUARE had the same hole.
    #[test]
    fn a_record_with_no_mode_omits_the_tag_rather_than_emitting_an_empty_one() {
        let mut r = rec("K1ABC", "20m", 1_782_583_500);
        r.mode = String::new();
        r.grid = Some("   ".into());
        let adi = adif_record(&r);
        assert!(
            !adi.contains("<MODE:0>"),
            "an empty MODE was emitted: {adi}"
        );
        assert!(!adi.contains("MODE:0"), "{adi}");
        assert!(
            !adi.contains("GRIDSQUARE:0"),
            "an empty GRIDSQUARE was emitted: {adi}"
        );
        // ⚠️ CONTROL, and it is the half that says the filter is not just deleting the
        // field: a record that HAS a mode still emits it, and the record is still valid.
        let ok = rec("K2DEF", "20m", 1_782_583_500);
        let adi_ok = adif_record(&ok);
        assert!(
            adi_ok.contains("<MODE:"),
            "the control lost its mode too — the filter is too wide: {adi_ok}"
        );
        assert!(
            adi.contains("<CALL:5>K1ABC"),
            "the rest of the record survives: {adi}"
        );
    }

    #[test]
    fn the_wsjtx_mfsk_submodes_survive_the_adif_round_trip() {
        for mode in ["FT4", "Q65", "FST4", "FST4W"] {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.mode = mode.into();
            let adif = adif_record(&r);

            // The parent is MFSK and the spelling rides SUBMODE, exactly as WSJT-X writes it.
            assert!(
                adif.contains("<MODE:4>MFSK"),
                "{mode} must export under its registered parent: {adif}"
            );
            assert!(
                adif.contains(&format!("<SUBMODE:{}>{mode}", mode.len())),
                "{mode} must ride SUBMODE: {adif}"
            );
            // And the bare form is GONE — the thing TQSL drops.
            assert!(
                !adif.contains(&format!("<MODE:{}>{mode}", mode.len())),
                "{mode} must not also appear as a bare MODE: {adif}"
            );

            // Back in, and the mode Nexus stores is the one it started with.
            let back = parse_adif(&adif);
            assert_eq!(back.len(), 1, "{mode}: one record back out");
            assert_eq!(back[0].mode, mode, "{mode} was lost on re-import: {adif}");
        }
    }

    /// The control for the test above: a mode that is NOT an MFSK submode must still export
    /// bare. Without this, "wrap everything in MFSK" would pass the round trip too.
    #[test]
    fn a_registered_parent_mode_still_exports_bare() {
        for mode in ["FT8", "CW", "RTTY", "WSPR"] {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.mode = mode.into();
            let adif = adif_record(&r);
            assert!(
                adif.contains(&format!("<MODE:{}>{mode}", mode.len())),
                "{mode} is its own ADIF MODE and must not be wrapped: {adif}"
            );
            assert!(
                !adif.contains("<SUBMODE:"),
                "{mode} has no submode to emit: {adif}"
            );
        }
    }

    /// ⭐ A PHONE CONTACT CARRIES THE SIDEBAND IT WAS ACTUALLY WORKED ON (operator report,
    /// 2026-09-15). Every phone QSO reached QRZ, LoTW and the ADIF export as plain `SSB`, so
    /// no record this writer produced said whether the contact was upper or lower. What a
    /// given site DISPLAYS for a submode-less SSB record is its own business (the operator
    /// sees "USB" on QRZ for all of them) and is not what this pins; what it pins is that the
    /// sideband is now EMITTED. HRD and the loggers he compares against track U/L.
    ///
    /// MODE stays `SSB` — that half of the old reasoning is right and is not being undone.
    /// USB and LSB are not in the closed ADIF Mode enumeration, so a bare `<MODE:3>USB` misses
    /// all three legs of TQSL's MODE%SUBMODE -> SUBMODE -> MODE cascade and the record is
    /// DROPPED, exactly as a bare `<MODE:9>TempoFast` is. The sideband belongs in SUBMODE,
    /// where both spellings ARE registered.
    #[test]
    fn a_phone_qso_rides_as_mode_ssb_plus_the_sideband_as_submode() {
        for (typed, golden) in [
            ("LSB", "<MODE:3>SSB<SUBMODE:3>LSB"),
            ("USB", "<MODE:3>SSB<SUBMODE:3>USB"),
            ("lsb", "<MODE:3>SSB<SUBMODE:3>LSB"),
            (" usb ", "<MODE:3>SSB<SUBMODE:3>USB"),
        ] {
            let mut r = rec("W1AW", "40m", 1_700_000_000);
            r.mode = typed.into();
            let adif = adif_record(&r);
            assert!(
                adif.contains(golden),
                "{typed} must ride as {golden}: {adif}"
            );
            // The bare sideband must never reach MODE — that is the record TQSL drops.
            assert!(
                !adif.contains("<MODE:3>USB") && !adif.contains("<MODE:3>LSB"),
                "{typed} emitted the bare invalid mode: {adif}"
            );
            assert_eq!(adif.matches("<MODE:").count(), 1, "{typed}: {adif}");
            assert_eq!(adif.matches("<SUBMODE:").count(), 1, "{typed}: {adif}");
        }
        // AM AND FM ARE NOT SIDEBANDS AND MUST NOT GROW ONE — nor may plain SSB, which is
        // what a record with no sideband evidence behind it still says.
        //
        // The POSITIVE CONTROL for these three "no SUBMODE" assertions is the loop above:
        // it runs the SAME `adif_record` against USB/LSB and REQUIRES a SUBMODE, so a writer
        // that had stopped emitting SUBMODE altogether fails there before it can pass here.
        for mode in ["AM", "FM", "SSB"] {
            let mut r = rec("W1AW", "40m", 1_700_000_000);
            r.mode = mode.into();
            let adif = adif_record(&r);
            assert!(
                adif.contains(&field("MODE", mode)),
                "{mode} must ride as its own MODE: {adif}"
            );
            assert!(
                !adif.contains("<SUBMODE:"),
                "{mode} is not a sideband and must carry no SUBMODE: {adif}"
            );
        }
    }

    /// The sideband survives Nexus's own file, and re-exporting the record it read back emits
    /// exactly one SUBMODE (the two-SUBMODE shape #68 found for FreeDV/VarAC).
    #[test]
    fn a_phone_sideband_survives_the_adif_round_trip() {
        for typed in ["USB", "LSB"] {
            let mut r = rec("W1AW", "40m", 1_700_000_000);
            r.mode = typed.into();
            let adif = adif_header() + &adif_record(&r);
            let back = &parse_adif(&adif)[0];
            // Read back in the log's one form ([`canonical`]): SSB, the sideband its SUBMODE.
            let sub = back.extra.iter().find(|(k, _)| k == "SUBMODE");
            assert_eq!(
                (back.mode.as_str(), sub.map(|(_, v)| v.as_str())),
                ("SSB", Some(typed)),
                "the sideband must survive our own file"
            );
            let again = adif_record(back);
            assert!(
                again.contains(&field("MODE", "SSB")),
                "{typed} re-export lost MODE=SSB: {again}"
            );
            assert!(
                again.contains(&field("SUBMODE", typed)),
                "{typed} re-export lost the sideband: {again}"
            );
            assert_eq!(
                again.matches("<SUBMODE:").count(),
                1,
                "{typed}: exactly one SUBMODE on re-export: {again}"
            );
        }
        // DEDUP STILL FOLDS THE SIDEBANDS. `dedup_mode` is what keeps a log round-tripped
        // through a logger that writes USB/LSB in MODE from coming back as a second copy of
        // every phone QSO, and a record now STORED as a sideband must meet a plain-SSB one on
        // the same key — including the phone contacts already in the operator's log, which
        // this change does not rewrite.
        assert_eq!(dedup_mode("USB"), "SSB");
        assert_eq!(dedup_mode("LSB"), "SSB");
        assert_eq!(dedup_mode("SSB"), "SSB");
        // The control: the fold is the sideband spellings only.
        assert_eq!(dedup_mode("AM"), "AM");
        assert_eq!(dedup_mode("FM"), "FM");
    }

    #[test]
    fn every_loggable_mode_round_trips_through_its_own_adif() {
        // The old assertion here was write-side only — it checked the identity
        // fields were EMITTED and never parsed the record back, which is exactly
        // the half that was broken: every restart re-read a TempoFast QSO as
        // bare "MFSK" and the next full save made that permanent on disk.
        for mode in [
            "FT8",
            "FT4",
            "FT2",
            "TempoFast",
            "TempoDeep",
            "Q65",
            "FST4",
            "FST4W",
            "WSPR",
            "MSK144",
            "JT65",
            "CW",
            "SSB",
            "RTTY",
            "SSTV",
        ] {
            let mut r = rec("W1AW", "20m", 1_753_500_000);
            r.mode = mode.into();
            let adif = adif_header() + &adif_record(&r);
            let back = &parse_adif(&adif)[0];
            assert_eq!(
                back.mode, mode,
                "mode identity must survive the app's own file"
            );
        }
        // The WSJT-X shape for the family submodes (their FT4/Q65/FST4 ride
        // MODE=MFSK + SUBMODE) resolves to the first-class mode on import.
        let wsjtx = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345\
                     <BAND:3>20m<MODE:4>MFSK<SUBMODE:3>FT4<EOR>";
        assert_eq!(parse_adif(wsjtx)[0].mode, "FT4");
        // A phone submode must NOT rename the row — the import dedup key is the
        // RAW mode + exact second, so promoting SSB→USB would duplicate every
        // phone row on the next re-import of the same log.
        let ssb = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345\
                   <BAND:3>20m<MODE:3>SSB<SUBMODE:3>USB<EOR>";
        assert_eq!(parse_adif(ssb)[0].mode, "SSB");
    }

    #[test]
    fn unknown_time_is_never_fabricated_and_hhmm_is_accepted() {
        // ADIF's Time type is legally 6 digits (HHMMSS) OR 4 (HHMM). The old
        // parse discarded the 4-digit form to midnight, and an absent TIME_ON
        // became midnight too — then the writer re-asserted <TIME_ON:6>000000 as
        // fact on every export and upload. LoTW matches on the two operators'
        // times agreeing within 30 minutes, so those records could never
        // confirm, forever, on every service.
        //
        // 4-digit HHMM parses to the real time.
        let hhmm = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:4>1423<BAND:3>20m<MODE:3>FT8<EOR>";
        let r = &parse_adif(hhmm)[0];
        assert!(r.time_known, "a 4-digit time IS a time");
        assert_eq!(r.when_unix % 86_400, 14 * 3600 + 23 * 60);

        // Absent TIME_ON → the date is kept for ordering, the time is UNKNOWN,
        // and the writer emits QSO_DATE with NO fabricated TIME_ON.
        let dateonly = "<CALL:4>K1JT<QSO_DATE:8>20260701<BAND:3>20m<MODE:3>FT8<EOR>";
        let r = &parse_adif(dateonly)[0];
        assert!(
            !r.time_known,
            "no TIME_ON → time unknown, not midnight-as-fact"
        );
        assert_eq!(r.when_unix % 86_400, 0, "date keeps its midnight anchor");
        let out = adif_record(r);
        assert!(
            !out.contains("TIME_ON"),
            "never assert a time nobody measured: {out}"
        );
        assert!(out.contains("<QSO_DATE:8>20260701"), "{out}");
        // And it round-trips as still-unknown.
        let back = &parse_adif(&(adif_header() + &out))[0];
        assert!(!back.time_known);

        // THE FABRICATED-MIDNIGHT MIGRATION: earlier builds wrote an invented
        // <TIME_ON:6>000000 on every date-only import — 11k+ rows in the
        // reference log — so a bare midnight reads back as time-UNKNOWN, or the
        // whole legacy corpus would cement its fabrication and the LoTW
        // exclusion would be inert exactly where it matters. A midnight WITH an
        // off-time is a real, natively-logged 00:00 UTC contact and stays known.
        let bare_midnight =
            "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>000000<BAND:3>20m<MODE:3>FT8<EOR>";
        assert!(
            !parse_adif(bare_midnight)[0].time_known,
            "a bare 000000 is the legacy fabrication, not a measurement"
        );
        let real_midnight = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>000000\
                             <TIME_OFF:6>000130<BAND:3>20m<MODE:3>FT8<EOR>";
        assert!(
            parse_adif(real_midnight)[0].time_known,
            "a midnight with an off-time is a genuine 00:00 UTC contact"
        );

        // TIME_OFF accepts the 4-digit form too.
        let off4 = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345\
                    <TIME_OFF:4>0130<BAND:3>20m<MODE:3>FT8<EOR>";
        let r = &parse_adif(off4)[0];
        assert_eq!(r.time_off_unix.map(|t| t % 86_400), Some(3600 + 30 * 60));
    }

    #[test]
    fn a_qso_nexus_logged_writes_neither_satellite_field() {
        // The ADIF half of the removed engine stamp. Nexus writes PROP_MODE /
        // SAT_NAME for no contact it logs itself — satellite tagging is not
        // done yet, and every push path (LoTW/eQSL/ClubLog/QRZ/Cloudlog)
        // serializes through this function, so a leak here tags an operator's
        // whole upload with a bird that was never in the sky. Records that
        // ARRIVE with the pair still carry it: that is the next assertion pair.
        let r = rec("W1AW", "20m", 1_700_000_000);
        assert_eq!(r.prop_mode, None, "a fresh record carries a prop mode");
        assert_eq!(r.sat_name, None, "a fresh record carries a satellite");
        let adif = adif_record(&r);
        assert!(!adif.contains("PROP_MODE"), "PROP_MODE on the wire: {adif}");
        assert!(!adif.contains("SAT_NAME"), "SAT_NAME on the wire: {adif}");

        // An operator-supplied / imported pair is written, so a record repaired
        // by hand round-trips and can still be uploaded for satellite credit.
        let mut sat = rec("W1AW", "70cm", 1_700_000_000);
        sat.prop_mode = Some("SAT".into());
        sat.sat_name = Some("RS-44".into());
        let adif = adif_record(&sat);
        assert!(adif.contains("<PROP_MODE:3>SAT"), "no PROP_MODE in {adif}");
        assert!(adif.contains("<SAT_NAME:5>RS-44"), "no SAT_NAME in {adif}");
    }

    #[test]
    fn foreign_adif_fields_survive_a_round_trip_verbatim() {
        // A third-party master log carries decades of fields this parser does
        // not model. They must ride through import → save → re-read untouched —
        // the old parser silently discarded them at import, permanently.
        let rich = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m\
                    <MODE:3>FT8<DXCC:3>291<PROP_MODE:3>SAT<SAT_NAME:5>RS-44\
                    <OPERATOR:6>KD9TAW<STATION_CALLSIGN:6>KD9TAW\
                    <CONTEST_ID:6>ARRL-B<SRX:3>042<QSL_VIA:6>BUREAU<EOR>";
        let r = &parse_adif(rich)[0];
        assert_eq!(r.dxcc, Some(291), "numeric DXCC is modelled now");
        assert_eq!(r.prop_mode.as_deref(), Some("SAT"));
        assert_eq!(r.sat_name.as_deref(), Some("RS-44"));
        assert_eq!(r.operator.as_deref(), Some("KD9TAW"));
        assert_eq!(r.station_callsign.as_deref(), Some("KD9TAW"));
        // ⚠️ CONTEST_ID and SRX used to be asserted HERE, in `extra` — and they
        // survived precisely because this build did not model them. It models them
        // now, which removes them from `extra` and from this test's reach, so the
        // proof moved rather than being left standing (see the contest round-trip
        // test below). What stays here is the mechanism itself, on a field that is
        // still unmodelled.
        let extra: std::collections::HashMap<_, _> = r.extra.iter().cloned().collect();
        assert_eq!(extra.get("QSL_VIA").map(String::as_str), Some("BUREAU"));
        assert!(
            !extra.contains_key("CONTEST_ID") && !extra.contains_key("SRX"),
            "a tag this build models must never reach `extra`: {:?}",
            r.extra
        );
        // And the writer re-emits all of it, exactly once.
        let out = adif_header() + &adif_record(r);
        let back = &parse_adif(&out)[0];
        assert_eq!(back.dxcc, Some(291));
        assert_eq!(back.extra, r.extra, "foreign fields survive the round trip");
        assert_eq!(out.matches("CONTEST_ID").count(), 1, "no duplication");
    }

    /// ⭐ The REPLACEMENT proof the modelled contest fields owe (§3): the tags
    /// `foreign_adif_fields_survive_a_round_trip_verbatim` used to cover from `extra`
    /// now round-trip through [`QsoRecord::contest`], named explicitly.
    ///
    /// A foreign row that carries only the STANDARD contest fields is a real record —
    /// this build reads them, and re-emits them, without ever having seen the session
    /// that made them.
    #[test]
    fn the_modelled_contest_fields_round_trip_through_the_record() {
        let text = "<CALL:5>K1ABC<QSO_DATE:8>20260627<TIME_ON:6>180500<BAND:3>20m<MODE:2>CW\
                    <CONTEST_ID:14>ARRL-FIELD-DAY<STX:1>7<STX_STRING:5>3A WI\
                    <SRX:2>12<SRX_STRING:6>2A EMA\
                    <APP_NEXUS_SESSION:5>sess1<APP_NEXUS_QID:11>sess1:pos:3\
                    <APP_NEXUS_MYEX:21>CLASS::3A;SECTION::WI\
                    <APP_NEXUS_EX:22>CLASS::2A;SECTION::EMA<EOR>";
        let r = &parse_adif(text)[0];
        let c = r.contest.as_deref().expect("the contest block is modelled");
        assert_eq!(c.contest_id, "ARRL-FIELD-DAY");
        assert_eq!((c.stx, c.srx), (Some(7), Some(12)));
        assert_eq!(c.stx_string.as_deref(), Some("3A WI"));
        assert_eq!(c.srx_string.as_deref(), Some("2A EMA"));
        assert_eq!(c.session, "sess1");
        assert_eq!(c.qid, "sess1:pos:3");
        assert_eq!(
            c.sent,
            vec![
                ("CLASS".to_string(), "3A".to_string()),
                ("SECTION".to_string(), "WI".to_string())
            ]
        );
        assert_eq!(
            c.rcvd,
            vec![
                ("CLASS".to_string(), "2A".to_string()),
                ("SECTION".to_string(), "EMA".to_string())
            ]
        );
        assert!(r.extra.is_empty(), "nothing modelled leaked: {:?}", r.extra);
        // Lossless through the writer as well as the reader.
        let back = &parse_adif(&(adif_header() + &adif_record(r)))[0];
        assert_eq!(back.contest, r.contest);
        // POSITIVE CONTROL — an ordinary contact must NOT acquire a contest block, or
        // the assertions above would be true of every record in the log.
        let plain = &parse_adif("<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<EOR>")[0];
        assert!(plain.contest.is_none());
        assert!(!adif_record(plain).contains("APP_NEXUS"));
    }

    /// #239: the operator's own location and rig are per-contact facts a DX/awards log keeps
    /// (ADIF `MY_GRIDSQUARE`, `MY_RIG`). They were not modelled — an import parked them in
    /// `extra`, where no form could show or edit them. Modelled, a parser CONSUMES them, so
    /// `extra` never carries a tag this build models (its own doc comment's claim).
    #[test]
    fn my_gridsquare_and_my_rig_are_modelled_not_parked_in_extra() {
        let r = &parse_adif(
            "<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<MY_GRIDSQUARE:6>en52xa<MY_RIG:6>IC-705<EOR>",
        )[0];
        let parked: Vec<&str> = r.extra.iter().map(|(k, _)| k.as_str()).collect();
        assert!(
            !parked.contains(&"MY_GRIDSQUARE") && !parked.contains(&"MY_RIG"),
            "a modelled field must not ride in extra: {parked:?}"
        );
    }

    /// #239: the edit form sends the record back; an edit that leaves the two new fields empty must
    /// not strip what the record carried — the rule TIME_OFF, FREQ_RX and the park refs follow.
    #[test]
    fn an_edit_that_leaves_my_grid_and_rig_empty_keeps_them() {
        let mut lb = Logbook::new();
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.my_grid = Some("EN52XA".into());
        r.my_rig = Some("IC-705".into());
        lb.add(r);

        let mut edited = lb.records()[0].as_ref().clone();
        edited.name = Some("Hiram".into());
        edited.my_grid = None;
        edited.my_rig = None;
        assert!(lb.update_record(0, edited));
        let r = &lb.records()[0];
        assert_eq!(r.name.as_deref(), Some("Hiram"), "the edit landed");
        assert_eq!(r.my_grid.as_deref(), Some("EN52XA"));
        assert_eq!(r.my_rig.as_deref(), Some("IC-705"));

        // An edit that sets a new value takes it.
        let mut changed = lb.records()[0].as_ref().clone();
        changed.my_rig = Some("FT-991A".into());
        assert!(lb.update_record(0, changed));
        assert_eq!(lb.records()[0].my_rig.as_deref(), Some("FT-991A"));
    }

    /// #239: both fields survive the record's own round trip, each written once, and an ordinary
    /// contact that carries neither gets no empty tag.
    #[test]
    fn my_gridsquare_and_my_rig_round_trip_through_adif() {
        let first = &parse_adif(
            "<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<MY_GRIDSQUARE:6>en52xa<MY_RIG:6>IC-705<EOR>",
        )[0];
        assert_eq!(first.my_grid.as_deref(), Some("EN52XA"));
        assert_eq!(first.my_rig.as_deref(), Some("IC-705"));
        let out = adif_record(first);
        assert_eq!(out.matches("MY_GRIDSQUARE").count(), 1, "{out}");
        assert!(out.contains("<MY_GRIDSQUARE:6>EN52XA"), "{out}");
        assert_eq!(out.matches("MY_RIG").count(), 1, "{out}");
        assert!(out.contains("<MY_RIG:6>IC-705"), "{out}");
        let again = &parse_adif(&out)[0];
        assert_eq!(again, first, "the record survives its own round trip");

        let plain = &parse_adif("<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<EOR>")[0];
        let out = adif_record(plain);
        assert!(
            !out.contains("MY_GRIDSQUARE") && !out.contains("MY_RIG"),
            "no empty tag on a contact that carries neither: {out}"
        );
        // The LoTW ADIF-location path adds the live grid only when the record has none of its own.
        let signed = adif_record_with_station(first, "KD9TAW", "FN31");
        assert_eq!(signed.matches("MY_GRIDSQUARE").count(), 1, "{signed}");
        assert!(signed.contains("<MY_GRIDSQUARE:6>EN52XA"), "{signed}");
    }

    /// Which own-station fields Nexus filled itself survives the operator's own log (so a
    /// restart still knows to keep them out of LoTW), is withheld from what goes to the services,
    /// and the LoTW copy drops exactly those fields — a grid somebody else put there stays.
    #[test]
    fn a_self_filled_station_field_survives_the_own_log_and_stays_out_of_lotw() {
        let mut filled = rec("W1AW", "20m", 1_700_000_000);
        filled.my_grid = Some("EN52XA".into());
        mark_self_filled(&mut filled, "MY_GRIDSQUARE");
        assert!(fill_extra(&mut filled, "MY_STATE", "WI".into()));
        mark_self_filled(&mut filled, "MY_STATE");
        assert!(
            !fill_extra(&mut filled, "MY_STATE", "IL".into()),
            "a field the record has is kept"
        );
        assert_eq!(self_filled(&filled), ["MY_GRIDSQUARE", "MY_STATE"]);

        let own = adif_record_own_log(&filled);
        assert!(
            own.contains("<APP_NEXUS_SELF_FILLED:22>MY_GRIDSQUARE,MY_STATE"),
            "{own}"
        );
        let reborn = &parse_adif(&own)[0];
        assert_eq!(self_filled(reborn), ["MY_GRIDSQUARE", "MY_STATE"]);
        assert_eq!(reborn.my_grid.as_deref(), Some("EN52XA"));
        assert_eq!(extra_field(reborn, "MY_STATE"), Some("WI"));

        let sent = adif_record(&filled);
        assert!(!sent.contains("SELF_FILLED"), "{sent}");
        assert!(sent.contains("<MY_GRIDSQUARE:6>EN52XA"), "{sent}");
        assert!(sent.contains("<MY_STATE:2>WI"), "{sent}");

        let lotw = adif_record(&without_self_filled(reborn));
        assert!(
            !lotw.contains("MY_GRIDSQUARE") && !lotw.contains("MY_STATE"),
            "{lotw}"
        );
        // …and in ADIF-location mode the live grid is stamped as it always was.
        let signed = adif_record_with_station(&without_self_filled(reborn), "KD9TAW", "FN31");
        assert!(signed.contains("<MY_GRIDSQUARE:4>FN31"), "{signed}");

        // POSITIVE CONTROL: a grid the operator or WSJT-X put there carries no mark and goes.
        let mut theirs = rec("W1AW", "20m", 1_700_000_000);
        theirs.my_grid = Some("FN20".into());
        let lotw = adif_record(&without_self_filled(&theirs));
        assert!(lotw.contains("<MY_GRIDSQUARE:4>FN20"), "{lotw}");
    }

    /// A Nexus export re-imported leaves out of LoTW exactly the fields Nexus filled, as before;
    /// a marker in an imported file that names any other field strips nothing but itself.
    #[test]
    fn only_the_fields_nexus_fills_are_left_out_of_lotw() {
        let mut filled = rec("W1AW", "20m", 1_700_000_000);
        filled.my_grid = Some("EN52XA".into());
        mark_self_filled(&mut filled, "MY_GRIDSQUARE");
        assert!(fill_extra(&mut filled, "MY_STATE", "WI".into()));
        mark_self_filled(&mut filled, "MY_STATE");
        assert!(fill_extra(&mut filled, "MY_CNTY", "WI,DANE".into()));
        let reborn = parse_adif(&adif_record_own_log(&filled)).remove(0);
        let mut want = reborn.clone();
        want.my_grid = None;
        set_extra(&mut want, "MY_STATE", None);
        set_extra(&mut want, SELF_FILLED_FIELD, None);
        assert_eq!(without_self_filled(&reborn), want);
        // A station profile's county, filled and marked by Nexus, is left out the same way; one
        // carried unmarked (above) goes as it always did.
        mark_self_filled(&mut filled, "MY_CNTY");
        let reborn = parse_adif(&adif_record_own_log(&filled)).remove(0);
        set_extra(&mut want, "MY_CNTY", None);
        assert_eq!(without_self_filled(&reborn), want);

        let imported = parse_adif(
            "<CALL:4>W1AW<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8\
             <MY_GRIDSQUARE:4>EN52<MY_STATE:2>WI<MY_ANTENNA:4>EFHW<MY_SIG_INFO:6>K-1234\
             <APP_NEXUS_SELF_FILLED:53>CALL,QSO_DATE,BAND,MODE,MY_ANTENNA,MY_SIG_INFO,MY_RIG<EOR>",
        )
        .remove(0);
        let mut want = imported.clone();
        set_extra(&mut want, SELF_FILLED_FIELD, None);
        assert_eq!(without_self_filled(&imported), want);
    }

    /// An edit that CHANGES a grid Nexus filled makes it the operator's — it then goes to
    /// LoTW like a typed one — and an edit that leaves it alone keeps the mark.
    #[test]
    fn an_edit_of_a_self_filled_grid_makes_it_the_operators() {
        let mut lb = Logbook::new();
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.my_grid = Some("EN52XA".into());
        mark_self_filled(&mut r, "MY_GRIDSQUARE");
        assert!(fill_extra(&mut r, "MY_STATE", "WI".into()));
        mark_self_filled(&mut r, "MY_STATE");
        lb.add(r);

        let mut name_only = lb.records()[0].as_ref().clone();
        name_only.name = Some("Hiram".into());
        name_only.extra = Vec::new();
        name_only.my_grid = Some("en52xa".into());
        assert!(lb.update_record(0, name_only));
        assert_eq!(
            self_filled(&lb.records()[0]),
            ["MY_GRIDSQUARE", "MY_STATE"],
            "the same grid, retyped in another case, is still Nexus's"
        );

        let mut moved = lb.records()[0].as_ref().clone();
        moved.extra = Vec::new();
        moved.my_grid = Some("EN61".into());
        assert!(lb.update_record(0, moved));
        let r = &lb.records()[0];
        assert_eq!(self_filled(r), ["MY_STATE"]);
        assert!(adif_record(&without_self_filled(r)).contains("<MY_GRIDSQUARE:4>EN61"));
    }

    /// The same for a state Nexus filled: an edit that CHANGES it makes it the operator's, and it
    /// goes to LoTW; one that keeps it, in another case, leaves the mark.
    #[test]
    fn an_edit_of_a_self_filled_state_makes_it_the_operators() {
        let mut lb = Logbook::new();
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.my_grid = Some("EN52XA".into());
        mark_self_filled(&mut r, "MY_GRIDSQUARE");
        assert!(fill_extra(&mut r, "MY_STATE", "WI".into()));
        mark_self_filled(&mut r, "MY_STATE");
        lb.add(r);

        let mut same = lb.records()[0].as_ref().clone();
        set_extra(&mut same, "MY_STATE", Some("wi".into()));
        assert!(lb.update_record(0, same));
        assert_eq!(
            self_filled(&lb.records()[0]),
            ["MY_GRIDSQUARE", "MY_STATE"],
            "the same state, in another case, is still Nexus's"
        );

        let mut moved = lb.records()[0].as_ref().clone();
        set_extra(&mut moved, "MY_STATE", Some("IL".into()));
        assert!(lb.update_record(0, moved));
        let r = &lb.records()[0];
        assert_eq!(self_filled(r), ["MY_GRIDSQUARE"]);
        let lotw = adif_record(&without_self_filled(r));
        assert!(lotw.contains("<MY_STATE:2>IL"), "{lotw}");
        assert!(
            !lotw.contains("MY_GRIDSQUARE"),
            "the grid stays Nexus's: {lotw}"
        );
    }

    /// The cost ruling, pinned: the contest block costs ONE POINTER on a record that
    /// does not carry one. If this number moves, somebody inlined the fields — which
    /// is ≈184 bytes on every record in a lifetime log, against 8.
    #[test]
    fn the_contest_block_costs_one_pointer_per_record() {
        assert_eq!(
            std::mem::size_of::<Option<Box<ContestFields>>>(),
            std::mem::size_of::<usize>(),
            "the null-pointer optimisation is what makes the box free on a non-contest row"
        );
        assert_eq!(
            std::mem::size_of::<QsoRecord>(),
            QSO_RECORD_SIZE,
            "QsoRecord's inline size is what every dupe sweep pays, per record"
        );
    }

    /// `size_of::<QsoRecord>()` as of this batch. A deliberate change updates it in
    /// one place, with the diff saying so; an accidental one is a red test.
    ///
    /// 768 → 816 (#239): `my_grid` and `my_rig`, two `Option<String>` at 24 bytes each — modelled
    /// ADIF fields the log shows and edits, not a contest block inlined.
    ///
    /// 816 → 840 (SPEC-1 C2): `id`, the record's stable identity — 24 bytes, and the price of
    /// being able to address a change to THE row instead of to a position.
    const QSO_RECORD_SIZE: usize = 840;

    #[test]
    fn tempodeep_gets_its_own_submode_not_tempofasts() {
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.mode = "TempoDeep".into();
        let adif = adif_record(&r);
        assert!(adif.contains("TEMPODEEP"), "{adif}");
        assert!(
            !adif.contains("TEMPOFAST"),
            "must not collapse the two: {adif}"
        );
    }

    #[test]
    fn standard_modes_are_emitted_verbatim() {
        // FT8/CW/SSB are real ADIF enumeration values — they must NOT be rewritten to MFSK.
        for m in ["FT8", "CW", "SSB", "RTTY"] {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.mode = m.into();
            let adif = adif_record(&r);
            assert!(
                adif.contains(&format!("<MODE:{}>{m}", m.len())),
                "{m}: {adif}"
            );
            assert!(
                !adif.contains("SUBMODE"),
                "{m} must not gain a submode: {adif}"
            );
        }
    }

    /// AN AM QSO MUST REACH THE SERVICES AS AM (operator report, 2026-09-10: an AM contact
    /// on 14.286 — the 20 m AM calling frequency — was written to the log as SSB). The
    /// cockpit half of that defect is fixed in `PhoneCockpit`; this is the rest of the path
    /// the corrected value now travels, asserted end to end because AM had never been on it.
    ///
    /// AM is the FIRST row of the ADIF 3.1.7 Mode enumeration (adif.org/317, read
    /// 2026-09-10) — a Mode in its own right, with no submodes and no import-only marking —
    /// so it rides verbatim: no MFSK parent, no SUBMODE, and no folding into SSB the way the
    /// USB/LSB *submodes* fold. Every upload leg (QRZ, LoTW, ClubLog, eQSL) and every export
    /// crosses `adif_record`, so this one assertion covers all of them.
    #[test]
    fn am_is_its_own_mode_end_to_end() {
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.mode = "AM".into();
        let adif = adif_header() + &adif_record(&r);
        assert!(adif.contains("<MODE:2>AM"), "{adif}");
        assert!(!adif.contains("SUBMODE"), "AM has no submode: {adif}");
        assert_eq!(
            parse_adif(&adif)[0].mode,
            "AM",
            "AM must survive the app's own file"
        );
        // The dedup key keeps AM apart from SSB. Folding them (as USB/LSB fold into SSB)
        // would make an AM contact the SAME QSO as a phone contact in the same second, and
        // one of the two would vanish on the next import.
        assert_ne!(dedup_mode("AM"), dedup_mode("SSB"));
        // …while the awards/needs axis still classes it as phone, not as an unknown data
        // mode — otherwise an AM contact's LoTW confirmation would never match it.
        assert_eq!(crate::reconcile::mode_class("AM"), "Phone");
    }

    #[test]
    fn pota_emits_both_sig_info_and_the_dedicated_pota_ref() {
        // HRDLog (and other loggers) key on the ADIF 3.1.4 dedicated POTA_REF and see
        // nothing from SIG_INFO alone — that was a real "my park is missing" bug. pota.app
        // still wants SIG/SIG_INFO, so both must go out.
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.ota.their_program = Some("POTA".into());
        r.ota.their_ref = Some("K-1234".into());
        r.ota.my_program = Some("POTA".into());
        r.ota.my_ref = Some("K-5678".into());
        let adif = adif_record(&r);
        for tag in [
            "SIG:",
            "SIG_INFO:",
            "POTA_REF:",
            "MY_SIG:",
            "MY_SIG_INFO:",
            "MY_POTA_REF:",
        ] {
            assert!(adif.contains(tag), "missing {tag} in {adif}");
        }
        assert!(adif.contains("K-1234"), "their park ref missing");
        assert!(adif.contains("K-5678"), "my park ref missing");
    }

    #[test]
    fn sota_still_uses_only_its_dedicated_ref() {
        // SOTA must NOT gain a POTA_REF — the dedicated-field branch is per-program.
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.ota.their_program = Some("SOTA".into());
        r.ota.their_ref = Some("W7A/MN-001".into());
        let adif = adif_record(&r);
        assert!(adif.contains("SOTA_REF:"), "SOTA ref missing");
        assert!(
            !adif.contains("POTA_REF:"),
            "SOTA must not emit POTA_REF: {adif}"
        );
    }

    #[test]
    fn adif_record_with_station_injects_my_fields_before_eor() {
        let r = rec("W1AW", "20m", 1_700_000_000);
        let out = adif_record_with_station(&r, "KD9TAW", "EN61");
        assert!(
            out.contains("<STATION_CALLSIGN:6>KD9TAW"),
            "station call emitted: {out}"
        );
        assert!(
            out.contains("<MY_GRIDSQUARE:4>EN61"),
            "operator grid emitted: {out}"
        );
        // The station fields go INSIDE the record (before its <EOR> terminator).
        let eor = out.to_ascii_uppercase().rfind("<EOR>").unwrap();
        assert!(
            out[..eor].contains("STATION_CALLSIGN"),
            "inside the record, not after"
        );
        assert_eq!(out.matches("<EOR>").count(), 1, "still exactly one record");
        // Blank identity → unchanged from the plain record (named-location mode).
        assert_eq!(adif_record_with_station(&r, "", ""), adif_record(&r));
    }

    #[test]
    fn import_honors_lotw_qsl_sent_so_uploaded_qsos_arent_recounted() {
        // The inflated "Upload to LoTW (N)" fix: a QSO the ADIF says was already sent to LoTW
        // (LOTW_QSL_SENT=Y) is marked already-uploaded on import, so it's not re-offered.
        let mut lb = Logbook::default();
        let adif = "<CALL:5>W1ABC<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<TIME_ON:6>120000<LOTW_QSL_SENT:1>Y<EOR>\n\
                    <CALL:5>W2DEF<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<TIME_ON:6>130000<EOR>\n";
        lb.import_adif(adif);
        let sent = lb.records().iter().find(|r| r.call == "W1ABC").unwrap();
        let unsent = lb.records().iter().find(|r| r.call == "W2DEF").unwrap();
        assert!(
            sent.upload
                .lotw
                .as_ref()
                .is_some_and(|s| s.outcome.is_sent()),
            "LOTW_QSL_SENT=Y → counts as already on LoTW"
        );
        assert!(
            unsent.upload.lotw.is_none(),
            "no field → still needs uploading"
        );
    }

    /// ⭐ THE CONNECTOR-HEALTH SOURCE. The Connections panel's dot used to come from a
    /// keychain read, so a revoked password stayed green forever. These stamps are what it
    /// should have been reading — and unlike the keychain they are per-connector, dated,
    /// and carry a failure CLASS (never the service's own reason — see [`UploadDetail`]).
    #[test]
    fn upload_health_reads_the_last_real_outcome_per_connector() {
        fn stamped(call: &str, when: u64, outcome: UploadOutcome, at: i64) -> QsoRecord {
            let mut r = rec(call, "20m", when);
            r.upload.lotw = Some(UploadStatus {
                outcome,
                when_unix: at,
                detail: Some(UploadDetail::Credentials),
            });
            r
        }
        let mut lb = Logbook::new();
        // Never touched: all-None. This is the case the panel used to render GREEN.
        assert_eq!(lb.upload_health().lotw, SourceHealth::default());
        assert_eq!(lb.upload_health().qrz, SourceHealth::default());

        // Newest wins, per half, and the two halves are independent — a later failure must
        // not erase the earlier success, or "working until 3pm, broken since" is unsayable.
        lb.add(stamped("W1AW", 1_700_000_000, UploadOutcome::Accepted, 100));
        lb.add(stamped(
            "W2AAA",
            1_700_000_100,
            UploadOutcome::Duplicate,
            300,
        ));
        lb.add(stamped(
            "W3BBB",
            1_700_000_200,
            UploadOutcome::AuthFail,
            200,
        ));
        let h = lb.upload_health();
        assert_eq!(
            h.lotw.last_success_unix,
            Some(300),
            "Duplicate is a SUCCESS — the service confirming it already holds the QSO \
             proves both the credentials and the record"
        );
        assert_eq!(h.lotw.last_failure_unix, Some(200));
        assert_eq!(
            h.lotw.last_failure_detail,
            Some(UploadDetail::Credentials),
            "the failure CLASS rides along, or the operator is sent to the log to guess"
        );
        // Untouched connectors stay untouched — one connector's history is not another's.
        assert_eq!(h.eqsl, SourceHealth::default());

        // THE 1970 TRAP. An imported legacy log carrying LOTW_QSL_SENT=Y synthesises a
        // stamp with when_unix = 0 (see the ADIF reader). Counting it would tell every
        // operator with an imported log that their last LoTW upload was 1 Jan 1970.
        let mut imported = Logbook::new();
        imported.import_adif(
            "<CALL:5>W1ABC<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<TIME_ON:6>120000\
             <LOTW_QSL_SENT:1>Y<EOR>\n",
        );
        assert!(
            imported.records()[0]
                .upload
                .lotw
                .as_ref()
                .is_some_and(|s| s.when_unix == 0),
            "control: the import really does synthesise a zero-dated stamp, so the \
             assertion below is testing something"
        );
        assert_eq!(
            imported.upload_health().lotw.last_success_unix,
            None,
            "an undated import is not evidence that an upload ever happened"
        );
    }

    #[test]
    fn qsl_sent_round_trips_through_adif() {
        // Standard ADIF QSL_SENT / QSL_SENT_VIA / QSLSDATE, not APP_-fields.
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.qsl_sent = QslSent {
            sent: true,
            via: Some(QslVia::Bureau),
            date_unix: Some(unix_from_ymdhms(2024, 3, 9, 0, 0, 0)),
            cleared_unix: None,
        };
        let adif = adif_header() + &adif_record(&r);
        assert!(adif.contains("<QSL_SENT:1>Y"));
        assert!(adif.contains("<QSL_SENT_VIA:1>B"));
        assert!(adif.contains("<QSLSDATE:8>20240309"));
        let back = &parse_adif(&adif)[0];
        assert_eq!(
            back.qsl_sent, r.qsl_sent,
            "QSL-sent survives the round-trip"
        );
        // A request is NOT a confirmation.
        assert!(!back.confirmed && !back.award_confirmed);

        // Direct with no recorded date: sent + via survive, date stays None.
        let mut d = rec("K2DEF", "40m", 1_700_000_100);
        d.qsl_sent = QslSent {
            sent: true,
            via: Some(QslVia::Direct),
            date_unix: None,
            cleared_unix: None,
        };
        let dback = &parse_adif(&(adif_header() + &adif_record(&d)))[0];
        assert_eq!(dback.qsl_sent.via, Some(QslVia::Direct));
        assert!(dback.qsl_sent.sent && dback.qsl_sent.date_unix.is_none());
    }

    #[test]
    fn qsl_sent_absent_fields_default_to_not_sent() {
        // Legacy record with no QSL_SENT tags (like every log before this feature)
        // parses back as the default — never spuriously "sent".
        let adif = "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<EOR>\n";
        let back = &parse_adif(adif)[0];
        assert_eq!(back.qsl_sent, QslSent::default());
        assert!(!back.qsl_sent.sent);
        // And such a record emits NO QSL_SENT field on write-back.
        assert!(!adif_record(back).contains("QSL_SENT"));
    }

    #[test]
    fn mark_qsl_sent_declares_request_without_confirming() {
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        assert!(lb.mark_qsl_sent(0, Some(QslVia::Electronic), 1_700_000_000));
        let r = &lb.records()[0];
        assert!(r.qsl_sent.sent);
        assert_eq!(r.qsl_sent.via, Some(QslVia::Electronic));
        // Marking a request must NEVER fabricate a confirmation.
        assert!(!r.confirmed && !r.award_confirmed && !r.qsl_rcvd.any());
        // Out-of-range is a no-op false.
        assert!(!lb.mark_qsl_sent(9, Some(QslVia::Bureau), 1_700_000_000));
    }

    /// A card still to go out — ADIF `QSL_SENT` `Q` (queued) or `R` (requested) — survives an
    /// import and is written back as it came; `N` is still the absence of a mark.
    #[test]
    fn a_queued_or_requested_card_survives_the_round_trip() {
        for value in ["Q", "R", "q"] {
            let adif = format!(
                "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<QSO_DATE:8>20240101<QSL_SENT:1>{value}<EOR>\n"
            );
            let back = &parse_adif(&adif)[0];
            assert!(!back.qsl_sent.sent, "{value} is not a sent mark");
            assert!(qsl_card_queued(back), "{value} is a card to send");
            let out = adif_record(back);
            assert!(
                out.contains(&format!("<QSL_SENT:1>{value}")),
                "{value}: {out}"
            );
            assert_eq!(out.matches("QSL_SENT:").count(), 1, "{out}");
        }
        let no = &parse_adif("<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<QSL_SENT:1>N<EOR>\n")[0];
        assert!(!qsl_card_queued(no) && !no.qsl_sent.sent);
        assert!(!adif_record(no).contains("QSL_SENT"));
    }

    /// Marking a queued card sent ends the queue, and changes nothing else about the contact.
    #[test]
    fn sending_a_queued_card_ends_the_queue_and_nothing_else() {
        let mut queued = rec("W1AW", "20m", 1_700_000_000);
        queued.rst_sent = Some("599".into());
        queued.extra = vec![
            ("CNTY".into(), "MA,MIDDLESEX".into()),
            (QSL_QUEUE_FIELD.into(), "Q".into()),
            ("QSL_VIA".into(), "W1XYZ".into()),
        ];
        let mut lb = Logbook::new();
        lb.add(queued);
        let before = lb.records()[0].as_ref().clone();
        assert!(qsl_card_queued(&before));

        assert!(lb.mark_qsl_sent(0, Some(QslVia::Bureau), 1_700_086_400));
        let after = lb.records()[0].as_ref().clone();
        assert!(after.qsl_sent.sent && !qsl_card_queued(&after));
        let mut expect = before.clone();
        expect.qsl_sent = after.qsl_sent;
        expect.extra.retain(|(k, _)| k != QSL_QUEUE_FIELD);
        assert_eq!(after, expect, "only the QSL-sent mark moved");
        let out = adif_record(&after);
        assert!(
            out.contains("<QSL_SENT:1>Y") && out.matches("QSL_SENT:").count() == 1,
            "{out}"
        );

        // A withdrawal leaves a queue alone.
        let mut lb = Logbook::new();
        lb.add(before.clone());
        assert!(lb.mark_qsl_sent(0, None, 1_700_086_400));
        assert!(qsl_card_queued(&lb.records()[0]));
    }

    /// A contact holding a sent mark AND a stale queue value (a merge of two copies) is sent: it is
    /// not listed to send, and its ADIF carries one `QSL_SENT`, the `Y`.
    #[test]
    fn a_sent_mark_outranks_a_stale_queue_value() {
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.qsl_sent.sent = true;
        r.extra = vec![(QSL_QUEUE_FIELD.into(), "Q".into())];
        assert!(!qsl_card_queued(&r));
        let out = adif_record(&r);
        assert_eq!(out.matches("QSL_SENT:").count(), 1, "{out}");
        assert!(out.contains("<QSL_SENT:1>Y"), "{out}");
    }

    /// #163 — `FREQ_RX` round-trips through ADIF, and is ABSENT when there is nothing to say.
    ///
    /// The standard field name, so every other logger reads it: ADIF pairs `FREQ` (the logging
    /// station's transmit frequency) with `FREQ_RX` (its receive frequency).
    #[test]
    fn freq_rx_round_trips_through_adif_and_is_omitted_when_absent() {
        // A split contact: two different legs, both written.
        let mut split = rec("W1AW", "20m", 1_700_000_000);
        split.freq_mhz = 14.027_5;
        split.freq_rx_mhz = Some(14.025_0);
        let mut lb = Logbook::new();
        lb.add(split);
        let out = lb.adif();
        assert!(out.contains("<FREQ:9>14.027500"), "the TX leg: {out}");
        assert!(out.contains("<FREQ_RX:9>14.025000"), "the RX leg: {out}");
        let back = parse_adif(&out);
        assert_eq!(back[0].freq_rx_mhz, Some(14.025_0), "and it parses back");
        assert!((back[0].freq_mhz - 14.027_5).abs() < 1e-9);

        // A simplex contact writes NO FREQ_RX. An empty field is correct; a duplicate of FREQ
        // is a lie that propagates into every logger the export reaches.
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let out = lb.adif();
        assert!(!out.contains("FREQ_RX"), "no fabricated RX leg: {out}");
        assert_eq!(parse_adif(&out)[0].freq_rx_mhz, None);

        // An existing log, written before the field existed, parses to None — absence is
        // absence, not a zero.
        let legacy = "<EOH>\n<CALL:4>W1AW<BAND:3>20m<MODE:9>TempoFast\
             <QSO_DATE:8>20231114<FREQ:9>14.074000<EOR>\n";
        let old = parse_adif(legacy);
        assert_eq!(old[0].freq_rx_mhz, None);
        assert!((old[0].freq_mhz - 14.074).abs() < 1e-9, "FREQ still reads");
    }

    /// #163 — A CROSS-BAND SATELLITE CONTACT GOES OUT AS TQSL AND LOTW READ ONE: `FREQ` and `BAND`
    /// the uplink (what we transmitted on), `FREQ_RX` and `BAND_RX` the downlink. Inside Nexus the
    /// record's `band` stays the downlink, the band the contact is counted on for awards, Needed,
    /// B4 and dupes, so the writer takes `BAND` from `FREQ` and writes the record's band as
    /// `BAND_RX`, and the reader maps `BAND_RX` back. Round trip both ways, byte for byte.
    fn so50() -> QsoRecord {
        let mut r = rec("W1AW", "70cm", 1_700_000_000);
        r.mode = "FM".into();
        r.freq_mhz = 145.85;
        r.freq_rx_mhz = Some(436.795);
        r.prop_mode = Some("SAT".into());
        r.sat_name = Some("SO-50".into());
        r
    }
    fn tags<'a>(out: &'a str, name: &str) -> Vec<&'a str> {
        let open = format!("<{name}:");
        out.match_indices(&open)
            .map(|(i, _)| {
                let rest = &out[i + open.len()..];
                let (len, tail) = rest.split_once('>').unwrap();
                &tail[..len.parse::<usize>().unwrap()]
            })
            .collect()
    }

    #[test]
    fn a_cross_band_satellite_contact_exports_band_from_the_uplink_and_band_rx_from_the_downlink() {
        let out = adif_record(&so50());
        assert_eq!(tags(&out, "BAND"), ["2m"], "BAND is the uplink's: {out}");
        assert_eq!(
            tags(&out, "BAND_RX"),
            ["70cm"],
            "BAND_RX the downlink's: {out}"
        );
        assert_eq!(tags(&out, "FREQ"), ["145.850000"], "{out}");
        assert_eq!(tags(&out, "FREQ_RX"), ["436.795000"], "{out}");

        // …and it reads back as the contact Nexus holds: counted on the downlink band.
        let back = &parse_adif(&(adif_header() + &out))[0];
        assert_eq!(back.band, "70cm", "the internal band is the downlink");
        assert!((back.freq_mhz - 145.85).abs() < 1e-9);
        assert_eq!(back.freq_rx_mhz, Some(436.795));
        assert!(
            !back
                .extra
                .iter()
                .any(|(k, _)| k == "BAND_RX" || k == "BAND"),
            "BAND_RX is consumed, not parked: {:?}",
            back.extra
        );
        assert_eq!(adif_record(back), out, "and it writes back byte for byte");
    }

    #[test]
    fn another_loggers_satellite_contact_imports_on_its_downlink_band_and_exports_unchanged() {
        // As TQSL, SatPC32-fed loggers and LoTW itself write one: BAND/FREQ up, BAND_RX/FREQ_RX down.
        let foreign = "<EOH>\n<CALL:4>W1AW<QSO_DATE:8>20231114<TIME_ON:4>1200<MODE:2>FM\
             <BAND:2>2m<BAND_RX:4>70cm<FREQ:7>145.850<FREQ_RX:7>436.795\
             <PROP_MODE:3>SAT<SAT_NAME:5>SO-50<EOR>\n";
        let r = &parse_adif(foreign)[0];
        assert_eq!(
            r.band, "70cm",
            "counted where Nexus counts its own satellite contacts"
        );
        let out = adif_record(r);
        assert_eq!(tags(&out, "BAND"), ["2m"], "{out}");
        assert_eq!(tags(&out, "BAND_RX"), ["70cm"], "{out}");
    }

    /// #163 review: untagging a satellite contact in the Logbook takes the bird's uplink with it —
    /// FREQ back to the downlink it was heard on, FREQ_RX gone — so it does not go out as a
    /// terrestrial cross-band contact on a frequency the operator never used. A row an older build
    /// imported with the uplink as its band (BAND_RX parked) is another logger's claim, and keeps
    /// its frequencies.
    #[test]
    fn untagging_a_satellite_contact_puts_back_the_heard_frequency() {
        let mut r = so50();
        assert!(sat_tagged(&mut r, None));
        assert_eq!(
            (r.prop_mode.as_deref(), r.sat_name.as_deref()),
            (None, None)
        );
        assert!((r.freq_mhz - 436.795).abs() < 1e-9, "{}", r.freq_mhz);
        assert_eq!(r.freq_rx_mhz, None);
        assert!(tags(&adif_record(&r), "BAND_RX").is_empty());

        let mut legacy = so50();
        legacy.band = "2m".into();
        legacy.extra = vec![("BAND_RX".into(), "70cm".into())];
        assert!(sat_tagged(&mut legacy, None));
        assert!((legacy.freq_mhz - 145.85).abs() < 1e-9);
        assert_eq!(legacy.freq_rx_mhz, Some(436.795));
    }

    #[test]
    fn a_band_rx_the_writer_could_not_rebuild_is_left_as_it_came() {
        // No FREQ to take BAND from: mapping BAND_RX in would lose the uplink band on the way out.
        // The row stays as it was before this change, and goes out exactly as it came in.
        let no_freq = "<EOH>\n<CALL:4>W1AW<QSO_DATE:8>20231114<MODE:2>FM\
             <BAND:2>2m<BAND_RX:4>70cm<PROP_MODE:3>SAT<SAT_NAME:5>SO-50<EOR>\n";
        let r = &parse_adif(no_freq)[0];
        assert_eq!(r.band, "2m");
        let out = adif_record(r);
        assert_eq!(tags(&out, "BAND"), ["2m"], "{out}");
        assert_eq!(
            tags(&out, "BAND_RX"),
            ["70cm"],
            "once, from the passthrough: {out}"
        );

        // A row an older build imported is held that way too (BAND_RX parked in `extra`, the band
        // the uplink's): it writes out exactly as before, BAND and BAND_RX once each.
        let mut legacy = so50();
        legacy.band = "2m".into();
        legacy.extra = vec![("BAND_RX".into(), "70cm".into())];
        let out = adif_record(&legacy);
        assert_eq!(tags(&out, "BAND"), ["2m"], "{out}");
        assert_eq!(tags(&out, "BAND_RX"), ["70cm"], "{out}");

        // A same-band split (a pile-up UP 2) has one band: no BAND_RX, as before.
        let mut split = rec("W1AW", "20m", 1_700_000_000);
        split.freq_mhz = 14.027;
        split.freq_rx_mhz = Some(14.025);
        let out = adif_record(&split);
        assert_eq!(tags(&out, "BAND"), ["20m"], "{out}");
        assert!(tags(&out, "BAND_RX").is_empty(), "{out}");
        // …and one whose uplink is off the band table keeps the record's band alone.
        let mut far = so50();
        far.freq_mhz = 47_088.0;
        let out = adif_record(&far);
        assert_eq!(tags(&out, "BAND"), ["70cm"], "{out}");
        assert!(tags(&out, "BAND_RX").is_empty(), "{out}");
    }

    /// An ordinary field edit must not silently turn a SPLIT contact into a simplex one.
    ///
    /// The edit form carries one frequency and has no control for the receive leg, so a
    /// record coming back from it leaves `freq_rx_mhz` empty. Taken at face value that drops
    /// `FREQ_RX` from the record and from every future export — a fix to the operator's NAME
    /// quietly rewriting what their radio did. Same rule `update_record` already applies to
    /// TIME_OFF and the park refs.
    #[test]
    fn an_edit_keeps_the_split_receive_leg_the_form_does_not_carry() {
        let mut lb = Logbook::new();
        let mut split = rec("W1AW", "20m", 1_700_000_000);
        split.freq_mhz = 14.027_5;
        split.freq_rx_mhz = Some(14.025_0);
        lb.add(split);

        // The edit form sends the record back with a corrected name and no receive leg.
        let mut edited = lb.records()[0].as_ref().clone();
        edited.name = Some("Hiram".into());
        edited.freq_rx_mhz = None;
        assert!(lb.update_record(0, edited));

        let r = &lb.records()[0];
        assert_eq!(r.name.as_deref(), Some("Hiram"), "the edit landed");
        assert_eq!(
            r.freq_rx_mhz,
            Some(14.025_0),
            "and the split receive leg survived it"
        );
        // …and is still in the export, which is where the loss would have been noticed.
        assert!(lb.adif().contains("<FREQ_RX:9>14.025000"));
    }

    /// AN OPERATOR'S DELIBERATE CLEAR OF A QSL-SENT MARK OUTRANKS AN IMPORT.
    ///
    /// There was no way to undo a QSL-sent mark at all: the received side takes a bool and
    /// `false` clears, the sent side had no clear path anywhere. Adding one is two lines; the
    /// hard part is that [`QslSent::merge`] is deliberately monotonic ("never un-sends") and
    /// ADIF carries `QSL_SENT`, so re-importing a log exported BEFORE the clear would silently
    /// restore the mark and hand the reporter his bug back.
    ///
    /// THE OPERATOR RULING: the clear wins. It is recorded as a DECISION with a timestamp
    /// (`cleared_unix`), not as an absence, so merge can tell "never sent" from "the operator
    /// un-sent this" — and merge is NOT made non-monotonic, which the operator explicitly
    /// rejected. It still never un-sends; it now also refuses to RE-send what was un-sent,
    /// unless the incoming mark is genuinely newer than the clear.
    ///
    /// All four required properties are asserted here, (b) with its own control.
    #[test]
    fn an_operator_clear_of_a_qsl_sent_mark_outranks_a_later_import() {
        const SENT: u64 = 1_700_100_000;
        const CLEARED: u64 = 1_700_200_000;
        const RESENT: u64 = 1_700_300_000;

        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        assert!(lb.mark_qsl_sent(0, Some(QslVia::Direct), SENT));
        assert!(lb.records()[0].qsl_sent.sent, "fixture: the mark is on");

        // An export taken WHILE it was marked sent — the file that causes the regression.
        let exported_while_sent = lb.adif();
        assert!(
            exported_while_sent.contains("<QSL_SENT:1>Y"),
            "fixture: the export really claims sent"
        );

        // THE NEW VERB: clearing it.
        assert!(lb.mark_qsl_sent(0, None, CLEARED));
        let r = &lb.records()[0];
        assert!(!r.qsl_sent.sent, "the mark is cleared");
        assert_eq!(r.qsl_sent.via, None, "and so is the method");
        assert_eq!(r.qsl_sent.date_unix, None, "and the date");
        assert_eq!(
            r.qsl_sent.cleared_unix,
            Some(CLEARED),
            "recorded as a DECISION, not as an absence"
        );

        // (a) THE REGRESSION: re-importing the pre-clear export must NOT restore the mark.
        lb.import_adif(&exported_while_sent);
        assert_eq!(lb.records().len(), 1, "fixture: it deduped, not appended");
        assert!(
            !lb.records()[0].qsl_sent.sent,
            "an operator's clear outranks an import that still says sent"
        );

        // (c) ROUND-TRIP: the decision survives our own save/reload, or (a) comes back after
        // the next restart. It rides an APP_ field, so other loggers ignore it.
        let out = lb.adif();
        assert!(
            !out.contains("<QSL_SENT:1>Y"),
            "a cleared record exports no QSL_SENT: {out}"
        );
        let reloaded = parse_adif(&out);
        assert_eq!(
            reloaded[0].qsl_sent.cleared_unix,
            Some(CLEARED),
            "the clear decision round-trips through ADIF"
        );
        assert!(!reloaded[0].qsl_sent.sent);

        // …and it still holds AFTER a reload, which is the case that matters.
        let mut fresh = Logbook::new();
        fresh.add(reloaded[0].clone());
        fresh.import_adif(&exported_while_sent);
        assert!(
            !fresh.records()[0].qsl_sent.sent,
            "the clear still outranks the import after a restart"
        );

        // (c) OLD FILES: a log written before this field existed must load unchanged — not
        // reset, not defaulted into a clear decision.
        let legacy = "<EOH>\n<CALL:4>W1AW<BAND:3>20m<MODE:9>TempoFast\
             <QSO_DATE:8>20231114<QSL_SENT:1>Y<QSL_SENT_VIA:1>B<QSLSDATE:8>20231114<EOR>\n";
        let old = parse_adif(legacy);
        assert!(old[0].qsl_sent.sent, "an existing log still reads as sent");
        assert_eq!(old[0].qsl_sent.via, Some(QslVia::Bureau));
        assert_eq!(
            old[0].qsl_sent.cleared_unix, None,
            "absence of the field is NOT a clear decision"
        );

        // (b) THE MONOTONIC PROTECTION SURVIVES — the control, and the half a careless fix
        // would break. Nothing here makes merge able to un-send.
        //   b1: a record that never held a mark still ADOPTS an incoming one.
        let mut never = QslSent::default();
        never.merge(&QslSent {
            sent: true,
            via: Some(QslVia::Bureau),
            date_unix: Some(SENT),
            cleared_unix: None,
        });
        assert!(never.sent, "an unmarked record still adopts a sent mark");
        //   b2: a GENUINE sent mark is never downgraded by a stale/partial import.
        let mut genuine = QslSent {
            sent: true,
            via: Some(QslVia::Direct),
            date_unix: Some(SENT),
            cleared_unix: None,
        };
        genuine.merge(&QslSent::default());
        assert!(genuine.sent, "merge still never un-sends");
        assert_eq!(genuine.via, Some(QslVia::Direct), "and does not blank it");

        // (d) CLEAR THEN GENUINELY RE-SEND: the operator posts a real card afterwards.
        assert!(lb.mark_qsl_sent(0, Some(QslVia::Bureau), RESENT));
        let r = &lb.records()[0];
        assert!(r.qsl_sent.sent, "a genuine re-send marks it sent again");
        assert_eq!(r.qsl_sent.via, Some(QslVia::Bureau));
        assert_eq!(
            r.qsl_sent.cleared_unix, None,
            "and RETIRES the clear — the decision it recorded is superseded"
        );
        // …so ordinary monotonic merging is fully back in force for this record.
        lb.import_adif(&exported_while_sent);
        assert!(lb.records()[0].qsl_sent.sent);
    }

    #[test]
    fn ota_round_trips_through_adif() {
        // POTA hunter contact while activating a SOTA summit (a P2P-ish mixed case):
        // my side = SOTA (dedicated ref field), their side = POTA (SIG/SIG_INFO).
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.ota = Ota {
            my_program: Some("SOTA".into()),
            my_ref: Some("W7A/MN-001".into()),
            their_program: Some("POTA".into()),
            their_ref: Some("K-1234".into()),
            iota: Some("NA-001".into()),
        };
        let adif = adif_header() + &adif_record(&r);
        // Standard ADIF tags (so pota.app / SOTA DB accept the export), not APP_-fields.
        assert!(adif.contains("<MY_SOTA_REF:10>W7A/MN-001"));
        assert!(adif.contains("<SIG:4>POTA"));
        assert!(adif.contains("<SIG_INFO:6>K-1234"));
        assert!(adif.contains("<IOTA:6>NA-001"));
        let back = &parse_adif(&adif)[0];
        assert_eq!(back.ota, r.ota, "OTA context survives the ADIF round-trip");

        // A pure POTA activation (my side POTA via SIG, no hunter side).
        let mut p = rec("K2DEF", "40m", 1_700_000_100);
        p.ota.my_program = Some("POTA".into());
        p.ota.my_ref = Some("K-5678".into());
        let padif = adif_header() + &adif_record(&p);
        assert!(padif.contains("<MY_SIG:4>POTA"));
        assert!(padif.contains("<MY_SIG_INFO:6>K-5678"));
        let pback = &parse_adif(&padif)[0];
        assert_eq!(pback.ota.my_program.as_deref(), Some("POTA"));
        assert_eq!(pback.ota.my_ref.as_deref(), Some("K-5678"));
        assert_eq!(pback.ota.their_program, None);
    }

    #[test]
    fn a_call_correction_requeues_the_upload_and_strips_wrong_call_credit() {
        // Operator ruling (2026-07-30). Work a new one, mis-copy the call, it
        // uploads as W1AX; fix it to W1AW. The services still hold W1AX — the
        // record must RE-QUEUE (upload stamps cleared), and any confirmation
        // matched against the busted call is credit this QSO never earned, so
        // it goes too. The old behavior preserved both: Nexus showed W1AW,
        // LoTW held W1AX forever, and the QSO could never confirm.
        let mut lb = Logbook::new();
        let mut original = rec("W1AX", "20m", 1_700_000_000); // busted call: should be W1AW
        original.confirmed = true;
        original.award_confirmed = true;
        original.qsl_rcvd.lotw = true;
        original.credit_granted = vec!["DXCC".into()];
        original.qsl_sent = QslSent {
            sent: true,
            via: Some(QslVia::Direct),
            date_unix: Some(1_700_000_000),
            cleared_unix: None,
        };
        original.upload.lotw = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1,
            detail: None,
        });
        lb.add(original);

        let fixed = rec("W1AW", "20m", 1_700_000_000);
        assert!(lb.update_record(0, fixed));

        let r = &lb.records()[0];
        assert_eq!(r.call, "W1AW", "human field corrected");
        assert!(
            r.upload.lotw.is_none(),
            "upload stamps cleared — the corrected QSO re-queues to every service"
        );
        assert!(
            !r.confirmed && !r.award_confirmed && !r.qsl_rcvd.lotw,
            "a confirmation matched on the busted call is stripped"
        );
        assert!(
            r.credit_granted.is_empty(),
            "granted credit rode the stripped confirmation"
        );
        assert!(
            r.qsl_sent.sent,
            "the operator's own outbound-card mark is history, not credit — kept"
        );
        assert!(
            !lb.update_record(9, rec("X", "20m", 1)),
            "out-of-range is false"
        );
    }

    /// ★ A corrected call takes off what belonged to the old one (operator ruling): LoTW's DXCC
    /// for it (which the awards count first), its zones, continent and county, and LoTW's and
    /// eQSL's received dates and eQSL's Authenticity-Guaranteed mark — whether the edit carries
    /// the extras or leaves them to the row. A value the edit itself changes is the edit's, and
    /// whatever did not describe the old call stays exactly. An ordinary edit takes nothing off.
    #[test]
    fn a_call_correction_clears_what_the_old_call_carried() {
        let old_call: &[(&str, &str)] = &[
            (LOTW_DXCC_FIELD, "182"),
            ("CQZ", "8"),
            ("ITUZ", "11"),
            ("CONT", "NA"),
            ("CNTY", "MA,ESSEX"),
            ("LOTW_QSLRDATE", "20150301"),
            ("EQSL_QSLRDATE", "20150302"),
            (EQSL_AG_FIELD, "Y"),
        ];
        let kept: &[(&str, &str)] = &[
            ("PFX", "K1"),
            ("APP_OTHER_X", "1"),
            ("QSLRDATE", "20150303"),
        ];
        let mut original = rec("K1N", "20m", 1_423_571_640);
        original.dxcc = Some(291);
        original.country = Some("United States".into());
        original.qsl_rcvd.lotw = true;
        original.qsl_rcvd.eqsl = true;
        original.confirmed = true;
        original.award_confirmed = true;
        for (k, v) in old_call.iter().chain(kept) {
            original.extra.push((k.to_string(), v.to_string()));
        }
        original.grid = Some("FN42".into());
        original.extra.push((
            callbook::CALLBOOK_FILLED_FIELD.into(),
            "CQZ,GRIDSQUARE".into(),
        ));
        original.extra.sort(); // as a read keeps them: in name order
        let held = |r: &QsoRecord| {
            let mut x: Vec<(String, String)> = r.extra.clone();
            x.sort();
            x
        };
        let mut want: Vec<(String, String)> = kept
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        // The callbook's mark names what it still filled: the grid, not the zone.
        want.push((callbook::CALLBOOK_FILLED_FIELD.into(), "GRIDSQUARE".into()));
        want.sort();

        // The edit form's payload (extras empty, taken from the row) and a whole-contact edit's
        // (the row's extras sent back) alike.
        for sent_back in [false, true] {
            let mut lb = Logbook::new();
            lb.add(original.clone());
            let mut fixed = rec("K1NX", "20m", 1_423_571_640);
            fixed.grid = Some("FN42".into());
            if sent_back {
                fixed.extra = original.extra.clone();
            }
            assert!(lb.update_record(0, fixed));
            let r = &lb.records()[0];
            assert_eq!(held(r), want, "sent back: {sent_back}");
            assert_eq!(record_lotw_dxcc(r), None);
            assert_eq!((r.dxcc, r.qsl_rcvd.any()), (None, false));
        }

        // A zone the whole-contact edit changes with the call is the edit's.
        let mut lb = Logbook::new();
        lb.add(original.clone());
        let mut fixed = rec("K1NX", "20m", 1_423_571_640);
        fixed.extra = original.extra.clone();
        fixed.extra.retain(|(k, _)| k != "CQZ");
        fixed.extra.push(("CQZ".into(), "5".into()));
        assert!(lb.update_record(0, fixed));
        assert_eq!(extra_value(&lb.records()[0], "CQZ"), Some("5"));

        // An ordinary edit keeps every one of them.
        let mut lb = Logbook::new();
        lb.add(original.clone());
        let mut named = rec("K1N", "20m", 1_423_571_640);
        named.name = Some("Bob".into());
        named.grid = Some("FN42".into());
        assert!(lb.update_record(0, named));
        assert_eq!(held(&lb.records()[0]), held(&original));
    }

    /// ★ A corrected call takes the paper card's received mark off, and the card's received date
    /// (`QSLRDATE`) goes with it: a card not received has no received date. LoTW's and eQSL's
    /// dates go with their confirmations the same way, whether the edit carries the extras or
    /// leaves them to the row. An ordinary edit keeps every confirmation and every date, and the
    /// contact the operator did not correct is left exactly as it was.
    #[test]
    fn a_call_correction_takes_each_cleared_confirmations_date_with_it() {
        let dates = [
            ("QSLRDATE", "20150303"),
            ("LOTW_QSLRDATE", "20150301"),
            ("EQSL_QSLRDATE", "20150302"),
        ];
        let mut original = rec("K1N", "20m", 1_423_571_640);
        original.qsl_rcvd = QslRcvd {
            card: true,
            lotw: true,
            eqsl: true,
            qrz: false,
        };
        original.confirmed = true;
        original.award_confirmed = true;
        for (k, v) in dates.iter().chain(&[("PFX", "K1"), ("QSL_RCVD_VIA", "B")]) {
            original.extra.push((k.to_string(), v.to_string()));
        }
        let mut other = original.clone();
        other.call = "W1AW".into();
        other.when_unix += 600;
        let names = |r: &QsoRecord| -> Vec<String> {
            let mut x: Vec<String> = r.extra.iter().map(|(k, _)| k.clone()).collect();
            x.sort();
            x
        };
        let w1aw = |lb: &Logbook| lb.records().iter().find(|r| r.call == "W1AW").cloned();

        for sent_back in [false, true] {
            let mut lb = Logbook::new();
            lb.add(original.clone());
            lb.add(other.clone());
            let untouched = w1aw(&lb).expect("W1AW logged");
            let at = lb.records().iter().position(|r| r.call == "K1N").unwrap();
            let mut fixed = rec("K1NX", "20m", 1_423_571_640);
            if sent_back {
                fixed.extra = original.extra.clone();
            }
            assert!(lb.update_record(at, fixed));
            let r = lb.records().iter().find(|r| r.call == "K1NX").unwrap();
            assert!(!r.qsl_rcvd.any(), "sent back: {sent_back}");
            assert_eq!(
                names(r),
                ["PFX", "QSL_RCVD_VIA"],
                "every cleared confirmation's date goes, nothing else: sent back {sent_back}"
            );
            assert_eq!(w1aw(&lb), Some(untouched), "the other contact is untouched");
        }

        // A card held alone: its date goes with it.
        let mut card_only = original.clone();
        card_only.qsl_rcvd = QslRcvd {
            card: true,
            ..QslRcvd::default()
        };
        card_only
            .extra
            .retain(|(k, _)| k != "LOTW_QSLRDATE" && k != "EQSL_QSLRDATE");
        let mut lb = Logbook::new();
        lb.add(card_only);
        assert!(lb.update_record(0, rec("K1NX", "20m", 1_423_571_640)));
        assert_eq!(names(&lb.records()[0]), ["PFX", "QSL_RCVD_VIA"]);

        // An ordinary edit keeps the confirmations, and every date with them.
        let mut lb = Logbook::new();
        lb.add(original.clone());
        let mut named = rec("K1N", "20m", 1_423_571_640);
        named.name = Some("Bob".into());
        assert!(lb.update_record(0, named));
        let r = &lb.records()[0];
        assert_eq!(r.qsl_rcvd, original.qsl_rcvd);
        assert_eq!(names(r), names(&original));
        for (k, v) in dates {
            assert_eq!(extra_value(r, k), Some(v), "{k} stays");
        }
    }

    /// ★ A corrected call drops the old call's State only where the edit leaves it as it was: a
    /// State typed in the same save is the operator's, and stays. Upper/lower case and padding
    /// are the same state.
    #[test]
    fn a_call_correction_keeps_a_state_typed_in_the_same_save() {
        let mut original = rec("K1N", "20m", 1_423_571_640);
        original.state = Some("MA".into());
        for (typed, want) in [
            (Some("CT"), Some("CT")),
            (Some("MA"), None),
            (Some(" ma "), None),
            (Some("  "), None),
            (None, None),
        ] {
            let mut lb = Logbook::new();
            lb.add(original.clone());
            let mut fixed = rec("K1NX", "20m", 1_423_571_640);
            fixed.state = typed.map(str::to_string);
            assert!(lb.update_record(0, fixed));
            assert_eq!(lb.records()[0].state.as_deref(), want, "typed {typed:?}");
        }
    }

    #[test]
    fn a_call_correction_survives_a_save_and_reload_uncleared() {
        // The resurrection the adversarial review caught: an imported
        // LOTW_QSL_SENT=Y rode in `extra`, was re-emitted on save, and the
        // parser's fallback re-derived upload.lotw = Accepted on the next load
        // — quietly undoing the correction's clear and excluding the corrected
        // QSO from the LoTW batch forever.
        let adif = "<CALL:4>W1AX<QSO_DATE:8>20260101<TIME_ON:6>120000<BAND:3>20m\
                    <MODE:3>FT8<LOTW_QSL_RCVD:1>Y<LOTW_QSL_SENT:1>Y<EOR>";
        let mut lb = Logbook::new();
        lb.import_adif(&(adif_header() + adif));
        assert!(
            lb.records()[0].upload.lotw.is_some(),
            "precondition: imported as already-sent"
        );
        let mut fixed = lb.records()[0].as_ref().clone();
        fixed.call = "W1AW".into();
        fixed.extra = Vec::new(); // the edit payload always arrives with extra empty
        assert!(lb.update_record(0, fixed));
        assert!(lb.records()[0].upload.lotw.is_none());
        // Save → reload: the clear must STICK.
        let back = parse_adif(&(adif_header() + &adif_record(&lb.records()[0])));
        assert!(
            back[0].upload.lotw.is_none(),
            "LOTW_QSL_SENT must not resurrect the cleared upload stamp"
        );
        assert!(!back[0].confirmed, "nor the stripped confirmation");

        // And a PADDED imported call is trimmed at the boundary, so an ordinary
        // edit of such a record never reads as a call correction.
        let padded =
            "<CALL:6> W1AW <QSO_DATE:8>20260101<TIME_ON:6>120000<BAND:3>20m<MODE:3>FT8<EOR>";
        assert_eq!(parse_adif(padded)[0].call, "W1AW");
    }

    #[test]
    fn reimporting_a_wsjtx_log_after_submode_promotion_adds_no_duplicates() {
        // Rows imported by a pre-promotion build are stored as their bare parent
        // ("MFSK", "PSK"); the same source row now parses as "FT4" (WSJT-X), "JS8"
        // (JS8Call) or "PSK31" (fldigi). The legacy-twin probe must treat the promoted
        // row as the duplicate it is.
        for (parent, sub) in [
            ("MFSK", "FT4"),
            ("MFSK", "JS8"),
            ("PSK", "PSK31"),
            ("PSK", "QPSK31"),
        ] {
            let legacy = format!(
                "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m\
                 <MODE:{}>{parent}<EOR>",
                parent.len()
            );
            let promoted = format!(
                "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m\
                 <MODE:{}>{parent}<SUBMODE:{}>{sub}<EOR>",
                parent.len(),
                sub.len()
            );
            assert_eq!(
                parse_adif(&promoted)[0].mode,
                sub,
                "premise: {sub} is promoted"
            );
            let mut lb = Logbook::new();
            lb.import_adif(&(adif_header() + &legacy));
            let (added, skipped, _) = lb.import_adif(&(adif_header() + &promoted));
            assert!(added.is_empty(), "the promoted {sub} twin is the same QSO");
            assert_eq!(skipped, 1);
            assert_eq!(lb.records().len(), 1);
        }
    }

    #[test]
    fn reimporting_a_phone_qso_under_another_sideband_spelling_adds_no_duplicate() {
        // One contact, two loggers: ADIF says the mode is SSB and the sideband is a
        // SUBMODE, but plenty of programs write USB/LSB as the MODE. Round-tripping a
        // log through one of them re-imported a second copy of every phone QSO.
        let row = |mode: &str| {
            format!(
                "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m<MODE:{}>{mode}<EOR>",
                mode.len()
            )
        };
        for (first, second) in [("USB", "SSB"), ("SSB", "USB"), ("LSB", "SSB")] {
            let mut lb = Logbook::new();
            lb.import_adif(&(adif_header() + &row(first)));
            let (added, skipped, _) = lb.import_adif(&(adif_header() + &row(second)));
            assert!(
                added.is_empty(),
                "{first} then {second} is one QSO, not two"
            );
            assert_eq!(skipped, 1, "{first} then {second}");
            assert_eq!(lb.records().len(), 1, "{first} then {second}");
        }
        // The fold is the sideband spellings only — FM is a different mode, and
        // collapsing it into phone would lose a real contact.
        let mut lb = Logbook::new();
        lb.import_adif(&(adif_header() + &row("SSB")));
        let (added, _, _) = lb.import_adif(&(adif_header() + &row("FM")));
        assert_eq!(added.len(), 1, "FM is not a spelling of SSB");
    }

    #[test]
    fn import_keeps_two_distinct_digital_qsos_that_share_a_date_only_stamp() {
        // Why the dedup key must NOT be rebuilt on `reconcile::mode_class`: it calls
        // every data mode "Digital", and a row with no TIME_ON parks at 00:00:00, so
        // an FT8 and an RTTY contact with one station on one band on one date would
        // share a key and one real QSO would disappear on import.
        let row = |mode: &str| {
            format!(
                "<CALL:4>K1JT<QSO_DATE:8>20260701<BAND:3>20m<MODE:{}>{mode}<EOR>",
                mode.len()
            )
        };
        let mut lb = Logbook::new();
        let (added, skipped, _) = lb.import_adif(&(adif_header() + &row("FT8") + &row("RTTY")));
        assert_eq!(added.len(), 2, "two modes, two contacts");
        assert_eq!(skipped, 0);
        // The premise these two rows rest on: both parked at the same second.
        assert_eq!(lb.records()[0].when_unix, lb.records()[1].when_unix);
        assert!(lb.records().iter().all(|r| !r.time_known));
    }

    #[test]
    fn the_lotw_signing_path_never_emits_two_my_gridsquares() {
        // An imported record's own MY_GRIDSQUARE rides in `extra` and is emitted
        // by adif_record; the station appender must not add a second, conflicting
        // one — a duplicate field hands TQSL undefined territory.
        let rich = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m\
                    <MODE:3>FT8<MY_GRIDSQUARE:6>EN61AB<EOR>";
        let r = &parse_adif(rich)[0];
        let out = adif_record_with_station(r, "KD9TAW", "EN52XX");
        assert_eq!(out.matches("MY_GRIDSQUARE").count(), 1, "{out}");
        assert!(out.contains("EN61AB"), "the record's own grid wins: {out}");
        // A record WITHOUT its own grid still gets the station's.
        let bare = "<CALL:4>K1JT<QSO_DATE:8>20260701<TIME_ON:6>012345<BAND:3>20m<MODE:3>FT8<EOR>";
        let r = &parse_adif(bare)[0];
        let out = adif_record_with_station(r, "KD9TAW", "EN52XX");
        assert_eq!(out.matches("MY_GRIDSQUARE").count(), 1);
        assert!(out.contains("EN52XX"));
        // A merged VHF contest contact sent its grid in the exchange: that one is signed.
        let mut rover = r.clone();
        rover.contest = Some(Box::new(ContestFields {
            adif: vec![("MY_GRIDSQUARE".into(), "EN53".into())],
            ..Default::default()
        }));
        let out = adif_record_with_station(&rover, "KD9TAW", "EN52XX");
        assert_eq!(out.matches("MY_GRIDSQUARE").count(), 1, "{out}");
        assert!(out.contains("<MY_GRIDSQUARE:4>EN53"), "{out}");
    }

    #[test]
    fn an_ordinary_edit_preserves_derived_state() {
        // A band/grid/name fix (call unchanged) keeps confirmations, credit,
        // upload stamps, the QSL-sent mark — and the import-carried identity
        // the edit form never carries (extra fields, DXCC, satellite pair).
        let mut lb = Logbook::new();
        let mut original = rec("W1AW", "20m", 1_700_000_000);
        original.confirmed = true;
        original.award_confirmed = true;
        original.credit_granted = vec!["DXCC".into()];
        original.qsl_sent = QslSent {
            sent: true,
            via: Some(QslVia::Direct),
            date_unix: Some(1_700_000_000),
            cleared_unix: None,
        };
        original.upload.lotw = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1,
            detail: None,
        });
        original.dxcc = Some(291);
        original.sat_name = Some("RS-44".into());
        original.extra = vec![("CONTEST_ID".into(), "ARRL-B".into())];
        original.time_known = false; // an imported, time-less record
        lb.add(original);

        // The edit form's payload: band fixed, call unchanged, none of the
        // derived/import-carried fields present, when_unix untouched.
        let mut edit = rec("W1AW", "40m", 1_700_000_000);
        edit.confirmed = false;
        edit.award_confirmed = false;
        assert!(lb.update_record(0, edit));

        let r = &lb.records()[0];
        assert_eq!(r.band, "40m");
        assert!(r.confirmed && r.award_confirmed, "confirmation preserved");
        assert_eq!(r.credit_granted, vec!["DXCC".to_string()]);
        assert_eq!(
            r.upload.lotw.as_ref().map(|s| s.outcome),
            Some(UploadOutcome::Accepted),
            "upload state preserved on an ordinary edit"
        );
        assert!(r.qsl_sent.sent && r.qsl_sent.via == Some(QslVia::Direct));
        assert_eq!(r.dxcc, Some(291), "import-carried DXCC survives an edit");
        assert_eq!(r.sat_name.as_deref(), Some("RS-44"));
        assert_eq!(r.extra.len(), 1, "foreign fields survive an edit");
        assert!(
            !r.time_known,
            "an unchanged time must not fabricate time-knowledge"
        );
    }

    #[test]
    fn update_record_preserves_country_and_state_when_edit_omits_them() {
        let mut lb = Logbook::new();
        let mut original = rec("DL1XYZ", "20m", 1_700_000_000);
        original.country = Some("Germany".into());
        original.state = Some("NY".into());
        lb.add(original);

        // Edit payload (from the UI form) carries neither country nor state.
        let mut edit = rec("DL1XYZ", "40m", 1_700_000_000);
        edit.country = None;
        edit.state = None;
        assert!(lb.update_record(0, edit));

        let r = &lb.records()[0];
        assert_eq!(r.band, "40m", "human field edited");
        assert_eq!(
            r.country.as_deref(),
            Some("Germany"),
            "country preserved, not clobbered"
        );
        assert_eq!(
            r.state.as_deref(),
            Some("NY"),
            "state preserved, not clobbered"
        );

        // An edit that DOES carry a new country overrides it.
        let mut edit2 = rec("DL1XYZ", "40m", 1_700_000_000);
        edit2.country = Some("Fed. Rep. of Germany".into());
        assert!(lb.update_record(0, edit2));
        assert_eq!(
            lb.records()[0].country.as_deref(),
            Some("Fed. Rep. of Germany")
        );
    }

    #[test]
    fn update_record_preserves_the_contest_block_the_edit_form_never_carries() {
        // The edit form carries no contest block at all — the desktop DTO hard-sets
        // `contest: None` (tempo-app `dto.rs`). Same rule as TIME_OFF, the split leg
        // and the park refs: an edit must not bleach off what it does not carry.
        // This one bites hardest because APP_NEXUS_QID is the merge-idempotence key.
        let mut lb = Logbook::new();
        let mut original = rec("K1ABC", "20m", 1_782_583_600);
        original.contest = Some(Box::new(ContestFields {
            session: "fd-2026".into(),
            contest_id: "ARRL-FIELD-DAY".into(),
            stx: Some(41),
            srx: Some(17),
            sent: vec![("CLASS".into(), "2A".into())],
            rcvd: vec![("SECTION".into(), "WI".into())],
            ..ContestFields::default()
        }));
        lb.add(original);

        // An ORDINARY edit (fixing the received report).
        let mut edit = rec("K1ABC", "20m", 1_782_583_600);
        edit.rst_rcvd = Some("-08".into());
        edit.contest = None;
        assert!(lb.update_record(0, edit));

        let c = lb.records()[0]
            .contest
            .as_deref()
            .expect("an ordinary edit must not drop the contest block");
        assert_eq!(c.contest_id, "ARRL-FIELD-DAY");
        assert_eq!(
            c.stx,
            Some(41),
            "the serial we sent is history, not a form field"
        );
        assert_eq!(c.srx, Some(17));
        assert_eq!(c.sent, vec![("CLASS".to_string(), "2A".to_string())]);
        assert_eq!(c.rcvd, vec![("SECTION".to_string(), "WI".to_string())]);
        assert_eq!(
            c.session, "fd-2026",
            "APP_NEXUS_SESSION is the merge-idempotence key — losing it costs more than this row"
        );
        assert_eq!(
            lb.records()[0].rst_rcvd.as_deref(),
            Some("-08"),
            "the edited field still took effect"
        );

        // A CALLSIGN correction too: the exchange is what went over the air, and a
        // busted call does not change it. Unlike country/state/dxcc, it is not
        // call-derived, so it survives the correction path as well.
        let mut fix = rec("K1ABD", "20m", 1_782_583_600);
        fix.contest = None;
        assert!(lb.update_record(0, fix));
        let c = lb.records()[0]
            .contest
            .as_deref()
            .expect("a callsign correction must not drop the contest block either");
        assert_eq!(c.contest_id, "ARRL-FIELD-DAY");
        assert_eq!(c.stx, Some(41));
        assert_eq!(c.session, "fd-2026");

        // Positive control: an edit that DOES carry a block overrides the stored one,
        // so this test cannot pass by the field being unwritable.
        let mut edit3 = rec("K1ABD", "20m", 1_782_583_600);
        edit3.contest = Some(Box::new(ContestFields {
            contest_id: "CQ-WW-RTTY".into(),
            ..ContestFields::default()
        }));
        assert!(lb.update_record(0, edit3));
        assert_eq!(
            lb.records()[0].contest.as_deref().unwrap().contest_id,
            "CQ-WW-RTTY",
            "an incoming block still wins"
        );
    }

    /// ⭐ THE MIS-TAG AN OPERATOR COULD NOT UNDO. A contact wrongly carrying
    /// `PROP_MODE`/`SAT_NAME` could be repaired only by closing Nexus and hand-editing
    /// `log.adi` — the edit form carries neither field, and the test below shows why it must
    /// not start to: a blank box would then be ambiguous between "leave it alone" and "clear
    /// it", and the first reading is what stops a busted-call fix stripping a tag the contact
    /// earned. So the way out is not a box on the form but an act the operator can only reach
    /// by SAYING SO — `Some(name)` tags, `None` REMOVES, and not calling it leaves it alone.
    ///
    /// ⚠️ BOTH FIELDS OR NEITHER, in both directions. TQSL validates the two as a pair and
    /// hard-errors on a lone member, which through the `-a compliant` funnel wedges the whole
    /// signed batch — so a half-written or half-cleared tag is worse than either state.
    #[test]
    fn an_operator_can_correct_or_remove_a_satellite_tag_by_saying_so() {
        let mut lb = Logbook::new();
        let mut wrong = rec("K1ABC", "70cm", 1_782_583_600);
        wrong.prop_mode = Some("SAT".into());
        wrong.sat_name = Some("RS-44".into());
        lb.add(wrong);

        // 1. CORRECT a wrong designator. The stored name and the new one DISAGREE, so the
        //    assertion fails if the write is a no-op.
        assert!(lb.set_sat_tag(0, Some("AO-91")));
        assert_eq!(lb.records()[0].sat_name.as_deref(), Some("AO-91"));
        assert_eq!(
            lb.records()[0].prop_mode.as_deref(),
            Some("SAT"),
            "a tag is the PAIR — TQSL hard-errors on a lone member"
        );

        // 2. REMOVE the tag from a contact that never earned it. Both fields go, together.
        assert!(lb.set_sat_tag(0, None));
        assert_eq!(
            lb.records()[0].sat_name,
            None,
            "the operator said remove it and it is still there"
        );
        assert_eq!(
            lb.records()[0].prop_mode,
            None,
            "SAT_NAME went and PROP_MODE=SAT stayed — the lone member TQSL rejects"
        );

        // 3. TAG a contact that has none (the bird our table could not name at log time —
        //    the guide's "add it by hand" case, now in the app).
        lb.add(rec("W9XYZ", "2m", 1_782_583_700));
        assert!(lb.set_sat_tag(1, Some("SO-50")));
        assert_eq!(lb.records()[1].sat_name.as_deref(), Some("SO-50"));
        assert_eq!(lb.records()[1].prop_mode.as_deref(), Some("SAT"));
        assert_eq!(
            lb.records()[0].sat_name,
            None,
            "and no other contact was touched"
        );

        // 4. A NON-SATELLITE prop mode is not this op's to remove. Clearing the satellite
        //    tag off a meteor-scatter contact that also carried a stray SAT_NAME must take
        //    the name and leave `PROP_MODE=MS` — it is a different claim about the contact.
        let mut ms = rec("DL1ABC", "6m", 1_782_583_800);
        ms.prop_mode = Some("MS".into());
        ms.sat_name = Some("RS-44".into());
        lb.add(ms);
        assert!(lb.set_sat_tag(2, None));
        assert_eq!(lb.records()[2].sat_name, None);
        assert_eq!(
            lb.records()[2].prop_mode.as_deref(),
            Some("MS"),
            "a meteor-scatter contact is not a satellite tag to clear"
        );

        // 5. An index that names no row changes nothing and says so.
        assert!(!lb.set_sat_tag(9, Some("AO-91")), "out-of-range is false");
        assert!(!lb.set_sat_tag(9, None), "out-of-range is false");
    }

    /// ⭐ THE INVARIANT THE OP ABOVE EXISTS TO PRESERVE (`docs/guide/satellites.md`): an
    /// edit that leaves the satellite fields blank *preserves* what is stored, so an ordinary
    /// busted-call fix cannot silently strip a satellite tag off a record that earned it.
    ///
    /// This is the reason `set_sat_tag` is a separate act and not two more boxes on the edit
    /// form. Add the boxes and a blank one has two meanings at once; the form submits blanks
    /// for every field the operator did not touch, so the tag would come off contacts nobody
    /// was editing the tag of.
    #[test]
    fn an_edit_that_carries_no_satellite_fields_preserves_the_stored_tag() {
        let mut lb = Logbook::new();
        let mut earned = rec("K1ABC", "70cm", 1_782_583_600);
        earned.prop_mode = Some("SAT".into());
        earned.sat_name = Some("SO-50".into());
        lb.add(earned);

        // An ORDINARY edit (fixing the received report). The form carries neither field.
        let mut edit = rec("K1ABC", "70cm", 1_782_583_600);
        edit.rst_rcvd = Some("-08".into());
        edit.prop_mode = None;
        edit.sat_name = None;
        assert!(lb.update_record(0, edit));
        assert_eq!(
            lb.records()[0].sat_name.as_deref(),
            Some("SO-50"),
            "an ordinary edit stripped a satellite tag the contact earned"
        );
        assert_eq!(lb.records()[0].prop_mode.as_deref(), Some("SAT"));
        assert_eq!(
            lb.records()[0].rst_rcvd.as_deref(),
            Some("-08"),
            "the edited field still took effect"
        );

        // A CALLSIGN correction — THE case the guide names. It clears the confirmations and
        // upload stamps the busted call earned, and must still not touch these two: what the
        // contact was worked THROUGH does not change because the call was mistyped.
        let mut fix = rec("K1ABD", "70cm", 1_782_583_600);
        fix.prop_mode = None;
        fix.sat_name = None;
        assert!(lb.update_record(0, fix));
        assert_eq!(
            lb.records()[0].sat_name.as_deref(),
            Some("SO-50"),
            "a busted-call fix stripped a satellite tag"
        );
        assert_eq!(lb.records()[0].prop_mode.as_deref(), Some("SAT"));
        assert_eq!(lb.records()[0].call, "K1ABD", "the correction took effect");

        // Positive control, with DISAGREEING values: a payload that DOES carry the fields
        // still wins, so neither assertion above can pass by the field being unwritable.
        let mut carries = rec("K1ABD", "70cm", 1_782_583_600);
        carries.prop_mode = Some("SAT".into());
        carries.sat_name = Some("AO-91".into());
        assert!(lb.update_record(0, carries));
        assert_eq!(
            lb.records()[0].sat_name.as_deref(),
            Some("AO-91"),
            "an incoming satellite name still wins"
        );

        // …and the explicit op is the ONLY way from tagged to untagged. Asserted here, in
        // the preserve test, so the two halves of the decision are read together.
        assert!(lb.set_sat_tag(0, None));
        assert_eq!(lb.records()[0].sat_name, None);
        assert_eq!(lb.records()[0].prop_mode, None);
    }

    #[test]
    fn delete_removes_and_shifts() {
        let mut lb = Logbook::new();
        lb.add(rec("A", "20m", 1));
        lb.add(rec("B", "20m", 2));
        lb.add(rec("C", "20m", 3));
        assert!(lb.delete(1)); // remove B
        let calls: Vec<_> = lb.records().iter().map(|r| r.call.as_str()).collect();
        assert_eq!(calls, vec!["A", "C"], "B removed, C shifted down");
        assert!(!lb.delete(5), "out-of-range is false");
    }

    #[test]
    fn stamp_ota_refs_stamps_matches_and_never_creates_or_overwrites() {
        let mut lb = Logbook::new();
        // Local log: a QSO with no park ref (14:03Z), one with a ref already, and a
        // different band that must NOT match.
        let day = 1_752_000_000u64 - (1_752_000_000 % 86_400); // some UTC midnight
        lb.add(rec("K2DEF", "20m", day + 14 * 3600 + 3 * 60));
        let mut has = rec("W9XYZ", "40m", day + 9 * 3600);
        has.ota.their_program = Some("POTA".into());
        has.ota.their_ref = Some("US-0001".into());
        lb.add(has);
        lb.add(rec("K2DEF", "40m", day + 14 * 3600 + 3 * 60));
        let n_before = lb.len();

        // pota.app hunter export: K2DEF at 14:10Z (within the ±30 min window) on 20m
        // with a POTA_REF; W9XYZ row matches but the local already has the ref; a
        // third row matches nothing local.
        let d = {
            let dt = day + 14 * 3600 + 10 * 60;
            let days = dt / 86_400;
            // civil date for the ADIF stamp
            let (y, m, dd) = {
                // 1970-01-01 + days — reuse a simple civil conversion for the test
                let mut y = 1970i64;
                let mut rem = days as i64;
                loop {
                    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
                    let len = if leap { 366 } else { 365 };
                    if rem < len {
                        break;
                    }
                    rem -= len;
                    y += 1;
                }
                let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
                let ml = [
                    31,
                    if leap { 29 } else { 28 },
                    31,
                    30,
                    31,
                    30,
                    31,
                    31,
                    30,
                    31,
                    30,
                    31,
                ];
                let mut m = 0usize;
                while rem >= ml[m] {
                    rem -= ml[m];
                    m += 1;
                }
                (y, m + 1, rem + 1)
            };
            format!("{y:04}{m:02}{dd:02}")
        };
        let adif = format!(
            "<CALL:5>K2DEF<QSO_DATE:8>{d}<TIME_ON:6>141000<BAND:3>20m<MODE:3>SSB<POTA_REF:7>US-4566<EOR>\n\
             <CALL:5>W9XYZ<QSO_DATE:8>{d}<TIME_ON:6>090500<BAND:3>40m<MODE:3>SSB<POTA_REF:7>US-9999<EOR>\n\
             <CALL:5>N0CAL<QSO_DATE:8>{d}<TIME_ON:6>120000<BAND:3>20m<MODE:3>SSB<POTA_REF:7>US-1111<EOR>\n"
        );
        let (stamped, already, unmatched) = lb.stamp_ota_refs(&adif);
        assert_eq!(stamped, 1, "K2DEF 20m got the park stamped");
        assert_eq!(
            already, 1,
            "W9XYZ kept its existing ref (never overwritten)"
        );
        assert_eq!(unmatched, 1, "N0CAL matched nothing");
        assert_eq!(lb.len(), n_before, "stamp-only: no records created");
        let k = lb
            .records()
            .iter()
            .find(|q| q.call == "K2DEF" && q.band == "20m")
            .unwrap();
        assert_eq!(k.ota.their_ref.as_deref(), Some("US-4566"));
        assert_eq!(k.ota.their_program.as_deref(), Some("POTA"));
        let w = lb.records().iter().find(|q| q.call == "W9XYZ").unwrap();
        assert_eq!(
            w.ota.their_ref.as_deref(),
            Some("US-0001"),
            "existing ref untouched"
        );
        // And the 40 m K2DEF (same call, wrong band) stayed unstamped.
        let k40 = lb
            .records()
            .iter()
            .find(|q| q.call == "K2DEF" && q.band == "40m")
            .unwrap();
        assert!(k40.ota.their_ref.is_none(), "band mismatch never stamps");
    }

    /// A unique scratch path under the OS temp dir — no external tempfile crate, and no
    /// `Date`/random (a static counter keeps runs from colliding).
    fn scratch_adi() -> std::path::PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("tempo_logtest_{}_{n}.adi", std::process::id()))
    }

    /// The import refuses a record of more than `import::MAX_FIELDS` fields, but the log's own
    /// reads never do: a record of `log.adi` past that many is still the operator's contact, read
    /// whole, its last `CALL` and `BAND` (fields 2,000 and 2,001) the ones the file means. Capped,
    /// it would vanish from the log on the next load.
    #[test]
    fn the_logs_own_reads_keep_a_record_of_any_number_of_fields() {
        let mut fields = String::from(
            "<CALL:5>K1AAA<BAND:3>15m<QSO_DATE:8>20240101<TIME_ON:6>120000<MODE:3>FT8",
        );
        for i in 5..import::MAX_FIELDS - 1 {
            fields.push_str(&format!("<APP_X_F:{}>{i}", i.to_string().len()));
        }
        fields.push_str("<CALL:5>W9BBB<BAND:3>40m<EOR>\n");
        let text = format!("{}{fields}", adif_header());
        let row = |r: &QsoRecord| (r.call.clone(), r.band.clone());
        let want = vec![("W9BBB".to_string(), "40m".to_string())];
        assert_eq!(parse_adif(&text).iter().map(row).collect::<Vec<_>>(), want);
        assert_eq!(file_calls_and_ids(&text).0, ["W9BBB"]);
        let mut lb = Logbook::default();
        lb.reconcile_disk(&text);
        assert_eq!(
            lb.records().iter().map(|r| row(r)).collect::<Vec<_>>(),
            want
        );
        let mut lb = Logbook::default();
        lb.import_adif(&text);
        assert_eq!(
            lb.records().iter().map(|r| row(r)).collect::<Vec<_>>(),
            want
        );

        let path = scratch_adi();
        std::fs::write(&path, &text).unwrap();
        let lb = Logbook::load(&path);
        let loaded: Vec<_> = lb.records().iter().map(|r| row(r)).collect();
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("adi.bak"));
        assert_eq!(loaded, want);
        let read = import::adif_records(&text);
        assert_eq!(read.records[0].fields.len(), import::MAX_FIELDS + 1);
    }

    /// THE DATA-LOSS REGRESSION. A file with a record `parse_adif` cannot assemble (no `CALL`)
    /// loads lossily; a save then rewrites the file from the surviving records, which on the
    /// real pipeline is how the operator's oldest QSOs vanished from disk. The `.bak` written at
    /// load time must still hold the ORIGINAL bytes, so nothing is ever permanently destroyed.
    #[test]
    fn a_lossy_load_then_save_cannot_destroy_the_original() {
        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);

        // Two records; the second has no CALL, so record_from drops it.
        let raw = format!(
            "{}{}<QSO_DATE:8>20240101<TIME_ON:6>120000<BAND:3>20m<MODE:3>FT8<EOR>\n",
            adif_header(),
            adif_record(&rec("W1AW", "20m", 1_700_000_000)),
        );
        std::fs::write(&path, &raw).unwrap();

        let lb = Logbook::load(&path);
        assert_eq!(
            lb.records().len(),
            1,
            "the CALL-less record was dropped on load"
        );

        // The save that would truncate the file on disk.
        lb.save(&path).unwrap();
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(
            !on_disk.contains("120000"),
            "precondition: the save DID drop the unparseable record from log.adi"
        );

        // …but the backstop preserved the original verbatim.
        let saved = std::fs::read_to_string(&bak).expect(".bak was written at load time");
        assert_eq!(saved, raw, ".bak holds the original bytes, loss and all");

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
    }

    #[test]
    fn the_backup_is_written_once_and_never_clobbered_by_a_shrinking_file() {
        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);

        let full = adif_header()
            + &adif_record(&rec("W1AW", "20m", 1))
            + &adif_record(&rec("K2DEF", "40m", 2));
        std::fs::write(&path, &full).unwrap();
        let _ = Logbook::load(&path); // first load → backup captures the full file
        assert_eq!(std::fs::read_to_string(&bak).unwrap(), full);

        // A later session loads a SHRUNKEN file (a truncating save already ran). The backup
        // must NOT be overwritten — the earliest copy is the most complete.
        let shrunk = adif_header() + &adif_record(&rec("W1AW", "20m", 1));
        std::fs::write(&path, &shrunk).unwrap();
        let _ = Logbook::load(&path);
        assert_eq!(
            std::fs::read_to_string(&bak).unwrap(),
            full,
            "the second load must not clobber the more-complete backup"
        );

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
    }

    #[test]
    fn an_empty_or_missing_file_writes_no_backup() {
        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&bak);
        // Missing file.
        let _ = Logbook::load(&path);
        assert!(!bak.exists(), "a missing log needs no backup");
        // Header-only (no QSOs) file.
        std::fs::write(&path, adif_header()).unwrap();
        let _ = Logbook::load(&path);
        assert!(!bak.exists(), "an empty log needs no backup");
        let _ = std::fs::remove_file(&path);
    }

    /// The backup gate reads a file's header end off its TAGS, never off the text `<EOH>`. A log
    /// with no header whose last record was cut off mid-write — its note saying `<EOH>` — still
    /// carries the contact before it: the parser reads that one, so the gate must protect it. A
    /// substring search took the note for the end of a header, saw nothing after it, and skipped
    /// the safety copy of a log with a contact in it.
    #[test]
    fn an_eoh_inside_a_value_does_not_make_a_log_look_empty_to_the_backup() {
        let torn_tail = "<CALL:5>K2DEF<NOTES:5><EOH>";
        for (what, text) in [
            ("no header", adif_record(&rec("W1AW", "20m", 1)) + torn_tail),
            (
                "a header",
                adif_header() + &adif_record(&rec("W1AW", "20m", 1)) + torn_tail,
            ),
            (
                "a lowercase header",
                "Some logger\n<eoh>\n".to_string()
                    + &adif_record(&rec("W1AW", "20m", 1))
                    + torn_tail,
            ),
        ] {
            assert_eq!(parse_adif(&text).len(), 1, "{what}: the parser reads W1AW");
            let path = scratch_adi();
            let bak = path.with_extension("adi.bak");
            let _ = std::fs::remove_file(&bak);
            std::fs::write(&path, &text).unwrap();
            let _ = Logbook::load(&path);
            let backed_up = std::fs::read_to_string(&bak).ok();
            let _ = std::fs::remove_file(&path);
            let _ = std::fs::remove_file(&bak);
            assert_eq!(
                backed_up.as_deref(),
                Some(text.as_str()),
                "{what}: a log with a contact in it is backed up"
            );
        }
        // Control: a lowercase `<eoh>` header with nothing after it is still an empty log.
        assert!(body_after_eoh(b"Some logger\n<eoh>\n")
            .iter()
            .all(|b| b.is_ascii_whitespace()));
        // And a header-less record whose note says `<EOH>` is all body.
        let one = b"<CALL:4>W1AW<NOTES:5><EOH><EOR>\n";
        assert_eq!(body_after_eoh(one), &one[..]);
    }

    /// The gate before the tag walk: the bytes after the FIRST `<EOH>` text, or the whole
    /// slice when there is none, carry something that is not whitespace. Kept here as the oracle
    /// the backup gate is held to — it must take every copy this took.
    fn first_eoh_text_gate(bytes: &[u8]) -> bool {
        let body = match bytes
            .windows(5)
            .position(|w| w.eq_ignore_ascii_case(b"<EOH>"))
        {
            Some(i) => &bytes[i + 5..],
            None => bytes,
        };
        !body.iter().all(|b| b.is_ascii_whitespace())
    }

    /// A header field stating too long a length, and a torn last record whose note says `<EOH>`:
    /// the stated length carries the tag walk past the real `<EOH>` and onto the note's, so the
    /// walk reads an empty body. The first `<EOH>` text still has the W1AW record after it, the
    /// gate before the walk took this copy, and it is the only copy there is — the parser reads
    /// no contact from this file.
    #[test]
    fn a_header_length_that_overruns_onto_a_note_saying_eoh_is_still_backed_up() {
        let record =
            "<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20260101<TIME_ON:6>000000<EOR>\n";
        let text = (6..400)
            .map(|n| format!("Log\n<PROGRAMID:{n}>Nexus<EOH>\n{record}<CALL:5>K2DEF<NOTES:5><EOH>"))
            .find(|t| import::header_end(t.as_bytes()) == Some(t.len()))
            .expect("some overrun lands the walk on the note's <EOH>");
        assert!(first_eoh_text_gate(text.as_bytes()), "the old gate took it");

        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&bak);
        std::fs::write(&path, &text).unwrap();
        let _ = Logbook::load(&path);
        let backed_up = std::fs::read_to_string(&bak).ok();
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
        assert_eq!(backed_up.as_deref(), Some(text.as_str()), "{text:?}");
    }

    mod backup_gate_props {
        use super::*;
        use proptest::prelude::*;

        /// Pieces of an ADIF text: headers (well formed, lowercase, with a length that overruns
        /// or falls short), records, values and notes that say `<EOH>`, torn tags, a byte-order
        /// mark, a byte that is not UTF-8, and whitespace.
        fn a_piece() -> impl Strategy<Value = Vec<u8>> {
            prop_oneof![
                prop::sample::select(vec![
                    "Log\n",
                    "Some logger",
                    "<EOH>",
                    "<eoh>",
                    "<EOH>\n",
                    "\n",
                    " ",
                    "\u{feff}",
                    "<",
                    ">",
                    "<EOR>",
                    "<CALL:4>W1AW",
                    "<CALL:5>K2DEF",
                    "<NOTES:5><EOH>",
                    "<NOTES:5><eoh>",
                    "<BAND:3>20m<MODE:3>FT8<EOR>\n",
                    "<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<EOR>\n",
                    "<12:30>",
                    "Nexus",
                ])
                .prop_map(|s| s.as_bytes().to_vec()),
                (
                    prop::sample::select(vec!["PROGRAMID", "NOTES", "CALL", "ADIF_VER"]),
                    0usize..90
                )
                    .prop_map(|(name, n)| format!("<{name}:{n}>").into_bytes()),
                Just(vec![0xE9u8]),
            ]
        }

        /// A log as a logger writes it — a header whose field may state any length (so it may
        /// overrun into the records), then records, some with a note saying `<EOH>` — or any run
        /// of [`a_piece`]s. The first shape is what reaches a stated length that lands the walk
        /// on a later note's `<EOH>`; random pieces alone rarely line one up.
        fn a_text() -> impl Strategy<Value = Vec<u8>> {
            let record = (any::<bool>(), any::<bool>()).prop_map(|(note, lower)| {
                let eoh = if lower { "<eoh>" } else { "<EOH>" };
                let note = if note {
                    format!("<NOTES:5>{eoh}")
                } else {
                    String::new()
                };
                format!("<CALL:4>W1AW<BAND:3>20m{note}<MODE:3>FT8<EOR>\n")
            });
            let logged = (
                prop::option::of(0usize..200),
                prop::collection::vec(record, 0..4),
                prop::option::of(prop::sample::select(vec![
                    "<CALL:5>K2DEF<NOTES:5><EOH>",
                    "<CALL:5>K2DEF<NOTES:5><eoh>",
                    "<CALL:5>K2D",
                ])),
            )
                .prop_map(|(header, records, tail)| {
                    let mut s = header
                        .map(|n| format!("Log\n<PROGRAMID:{n}>Nexus<EOH>\n"))
                        .unwrap_or_default();
                    s.push_str(&records.concat());
                    s.push_str(tail.unwrap_or(""));
                    s.into_bytes()
                });
            prop_oneof![
                logged,
                prop::collection::vec(a_piece(), 0..24).prop_map(|p| p.concat()),
            ]
        }

        proptest! {
            /// The backup gate takes a copy whenever the gate before the tag walk did.
            #[test]
            fn prop_the_backup_gate_takes_every_copy_the_first_eoh_gate_took(
                text in a_text(),
                cut in any::<prop::sample::Index>(),
                torn in any::<bool>(),
            ) {
                let mut bytes = text;
                if torn && !bytes.is_empty() {
                    bytes.truncate(cut.index(bytes.len() + 1));
                }
                let new = !body_after_eoh(&bytes).iter().all(|b| b.is_ascii_whitespace());
                prop_assert!(
                    !first_eoh_text_gate(&bytes) || new,
                    "skipped a copy the old gate took: {:?}",
                    String::from_utf8_lossy(&bytes)
                );
            }
        }
    }

    /// ★ THE GREEK-WINDOWS DATA DESTROYER (operator report, 2026-08: a Greek Windows 11
    /// user could not launch at all, and the investigation found this on the way past).
    ///
    /// A `log.adi` holding ANY non-UTF-8 byte — exactly what a Greek/German/French Windows
    /// logger writes into `NAME`/`QTH`/`COMMENT` in CP1253/CP1252 — made `read_to_string`
    /// return `Err`. `unwrap_or_default()` turned that into `""`, so the logbook loaded as
    /// EMPTY, `backup_once` skipped (empty body → nothing to lose), and the next `save()`
    /// rewrote `log.adi` from zero records. Every QSO gone, silently, with no copy.
    ///
    /// Two things are pinned here, and both are load-bearing: the records still PARSE, and
    /// the anchor `.bak` still gets the ORIGINAL BYTES. The fixture is real CP1253 —
    /// `Γιώργος` / `Αθήνα` / `Καλή επιτυχία` in NAME/QTH/COMMENT of the middle QSO.
    #[test]
    fn a_non_utf8_log_loads_its_records_and_is_still_backed_up() {
        // Committed fixture, not a string literal: a `&str` in this file cannot hold the
        // invalid bytes that ARE the bug.
        const CP1253: &[u8] = include_bytes!("../tests/fixtures/logbook-cp1253.adi");
        // clippy's `invalid_from_utf8` fires because it can evaluate the fixture at compile
        // time and sees the call can only ever return Err. That is EXACTLY the assertion: this
        // is the positive control proving the fixture really is non-UTF-8, without which the
        // rest of the test would pass just as happily against a plain-ASCII file and prove
        // nothing. The lint is right in general and wrong here, so it is allowed at the one
        // call site with the reason, never crate-wide. (It is a rustc lint, not a clippy one —
        // `clippy::invalid_from_utf8` is not a real lint name and `-D warnings` rejects it.)
        #[allow(invalid_from_utf8)]
        let fixture_is_not_utf8 = std::str::from_utf8(CP1253).is_err();
        assert!(
            fixture_is_not_utf8,
            "positive control: the fixture must actually be non-UTF-8, or this test proves nothing"
        );

        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
        std::fs::write(&path, CP1253).unwrap();

        let lb = Logbook::load(&path);
        let calls: Vec<&str> = lb.records().iter().map(|r| r.call.as_str()).collect();
        assert_eq!(
            calls,
            ["W1AW", "SV1AB", "SV2XYZ"],
            "every QSO must survive a log with non-UTF-8 bytes in it"
        );

        // …and the untouched original is on disk, byte for byte, before any save can run.
        let saved = std::fs::read(&bak).expect(".bak was written at load time");
        assert_eq!(
            saved, CP1253,
            ".bak holds the ORIGINAL bytes — including the ones that are not UTF-8"
        );

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
    }

    // ── The bounded backup ring (operator request, 2026-08: "periodic logbook backups, and
    //    they must not accumulate forever — and launch must not pay for a big log") ──────────

    /// A unique, EMPTY scratch DIRECTORY to hold one `log.adi`. The ring lives in a `backups/`
    /// folder beside the log, so each test needs its own parent or they would rotate each
    /// other's snapshots. (Under the OS temp dir; nothing here touches the checkout.)
    fn scratch_log_dir() -> std::path::PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("tempo_logbak_{}_{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 2026-01-01T00:00:00Z — a fixed epoch so "day N" in these tests is a real calendar day.
    const D0: u64 = 1_767_225_600;
    const DAY: u64 = 86_400;

    /// The snapshot file names in `<dir>/backups`, oldest first.
    fn snaps(dir: &Path) -> Vec<String> {
        Logbook::snapshot_names(&dir.join("backups"), "log")
    }

    /// A log seeded on disk with `n` records, loaded back (which writes the anchor `.bak`).
    fn seeded(dir: &Path, n: usize) -> (Logbook, std::path::PathBuf) {
        let path = dir.join("log.adi");
        let mut raw = adif_header();
        for i in 0..n {
            let mut r = rec(&format!("W{i}AAA"), "20m", 1_700_000_000 + i as u64);
            // The seed carries ids, like any file this build has already written. Giving a row
            // its first id IS a change to the bytes, and the ring tests below are about what a
            // save does when nothing changed.
            r.id = Some(RecordId::Minted {
                posid: 0,
                nonce: 0x5eed,
                seq: i as u32 + 1,
            });
            raw.push_str(&adif_record(&r));
        }
        std::fs::write(&path, &raw).unwrap();
        let lb = Logbook::load(&path);
        assert_eq!(lb.records().len(), n, "seed loaded");
        (lb, path)
    }

    /// ★ THE LOAD PATH WRITES NOTHING. The operator's constraint on this whole batch: a big
    /// log must not make launch slow, so no snapshot may be taken at load time. Once the
    /// one-time anchor exists, opening the logbook must touch the disk for reads only — and
    /// it must NEVER create the `backups/` ring, on any load.
    #[test]
    fn loading_the_logbook_writes_nothing_and_never_creates_the_ring() {
        let dir = scratch_log_dir();
        let (_, path) = seeded(&dir, 3); // first load writes the anchor, and only the anchor

        let after_first: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        let mut sorted = after_first.clone();
        sorted.sort();
        assert_eq!(
            sorted,
            ["log.adi", "log.adi.bak", "log.adi.scrubbed"],
            "the first load writes the anchor and the one-time sweep marker — no backups/ folder"
        );

        // A second (and third) load, with the anchor and marker already there: nothing at all.
        // The marker is what keeps the copy sweep from reading the ring on every launch.
        let before = std::fs::metadata(&path).unwrap().len();
        let _ = Logbook::load(&path);
        let _ = Logbook::load(&path);
        let mut now: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        now.sort();
        assert_eq!(now, sorted, "a load with the anchor present writes no file");
        assert!(
            !dir.join("backups").exists(),
            "LOAD must never create the backup ring — that is the startup cost the operator ruled out"
        );
        assert_eq!(
            std::fs::metadata(&path).unwrap().len(),
            before,
            "load does not rewrite log.adi either"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Rotation drops the OLDEST dated snapshot, and the anchor is untouchable. Twelve daily
    /// saves against the SHIPPED bounds: ten survive, and they are the ten most recent.
    #[test]
    fn the_ring_keeps_the_newest_and_never_touches_the_anchor() {
        let dir = scratch_log_dir();
        let (mut lb, path) = seeded(&dir, 1);
        let anchor = dir.join("log.adi.bak");
        let anchor_bytes = std::fs::read(&anchor).unwrap();

        // One save a day for twelve days, each adding a QSO so the content genuinely changes.
        for day in 0..12u64 {
            lb.add(rec(&format!("K{day}XX"), "40m", 1_800_000_000 + day));
            lb.save_at(&path, D0 + day * DAY, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
                .unwrap();
        }

        let kept = snaps(&dir);
        assert_eq!(
            kept.len(),
            BACKUP_KEEP,
            "the ring is capped at {BACKUP_KEEP}"
        );
        // Days 0 and 1 snapshotted the file as it stood BEFORE those saves; they are the two
        // that must have been dropped, and every survivor is newer.
        assert!(
            !kept
                .iter()
                .any(|n| n.contains("20260101") || n.contains("20260102")),
            "the two oldest were dropped, not two arbitrary ones: {kept:?}"
        );
        assert!(
            kept.iter().any(|n| n.contains("20260112")),
            "the newest survives: {kept:?}"
        );
        assert_eq!(
            std::fs::read(&anchor).unwrap(),
            anchor_bytes,
            "the anchor is not in backups/ and is never eligible for rotation"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The ring's byte ceiling for a log of a given size: four copies of it, never under 64 MiB.
    #[test]
    fn the_rings_ceiling_is_four_copies_of_the_log_and_never_under_64_mib() {
        const MIB: u64 = 1024 * 1024;
        assert_eq!(backup_total_cap(0), 64 * MIB, "an empty log");
        assert_eq!(
            backup_total_cap(7_000_000),
            64 * MIB,
            "a 26,000-contact log"
        );
        assert_eq!(backup_total_cap(16 * MIB), 64 * MIB, "the crossover");
        assert_eq!(backup_total_cap(20 * MIB), 80 * MIB);
        assert_eq!(
            backup_total_cap(63_933_561),
            4 * 63_933_561,
            "a 150,000-contact log"
        );
        assert_eq!(backup_total_cap(u64::MAX), u64::MAX, "no overflow");
    }

    /// A folder where the ring already holds four dated copies of a big `log.adi` — sparse
    /// files: the ring counts a copy by its length, so the fixture costs no disk.
    pub(super) fn ring_of_four_big_copies(dir: &Path, len: u64) {
        let backups = dir.join("backups");
        std::fs::create_dir_all(&backups).unwrap();
        for day in 1..=4 {
            let f = std::fs::File::create(backups.join(format!("log-2026010{day}-120000.adi")))
                .unwrap();
            f.set_len(len).unwrap();
        }
        let log = std::fs::File::create(dir.join("log.adi")).unwrap();
        log.set_len(len).unwrap();
    }

    /// ★ A BIG LOG KEEPS SEVERAL DATED COPIES AGAIN — the 1.13 path's save. A 20 MiB log is
    /// saved as an empty one, a shrink: the file it replaces joins the four copies already in
    /// the ring. Under the old fixed 64 MiB ceiling the ring kept three of the five; its ceiling
    /// is now four copies of the log, so it keeps four — and the new copy is one of them.
    #[test]
    fn a_big_logs_ring_keeps_four_copies_through_a_save() {
        const LEN: u64 = 20 * 1024 * 1024;
        let dir = scratch_log_dir();
        ring_of_four_big_copies(&dir, LEN);
        Logbook::new().save(&dir.join("log.adi")).unwrap();
        let kept = snaps(&dir);
        assert_eq!(kept.len(), 4, "four copies of the log: {kept:?}");
        assert!(
            !kept.iter().any(|n| n.contains("20260101")),
            "the oldest made room: {kept:?}"
        );
        assert!(
            kept.iter().any(|n| n.ends_with("-shrink.adi")),
            "the copy taken before the shrink is kept: {kept:?}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The byte ceiling bites: with a cap smaller than the ring would otherwise fill, the
    /// oldest go until the folder is back under it — and the newest is never the one dropped.
    #[test]
    fn the_total_size_ceiling_drops_the_oldest_until_it_fits() {
        let dir = scratch_log_dir();
        let (mut lb, path) = seeded(&dir, 4);
        // Cap chosen against a real snapshot size so the ceiling, not the count, is what bites.
        let one = std::fs::metadata(&path).unwrap().len();
        let cap = one * 3;

        for day in 0..8u64 {
            lb.add(rec(&format!("N{day}YY"), "15m", 1_900_000_000 + day));
            lb.save_at(&path, D0 + day * DAY, 100, cap).unwrap(); // count bound deliberately slack
        }

        let kept = snaps(&dir);
        let total: u64 = kept
            .iter()
            .map(|n| {
                std::fs::metadata(dir.join("backups").join(n))
                    .unwrap()
                    .len()
            })
            .sum();
        assert!(!kept.is_empty(), "the ceiling never empties the ring");
        assert!(
            total <= cap,
            "ring is {total} bytes, over the {cap}-byte cap: {kept:?}"
        );
        assert!(kept.len() < 8, "the ceiling actually bit: {kept:?}");
        assert!(
            kept.last().unwrap().contains("20260108"),
            "the survivors are the NEWEST: {kept:?}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A second save on the SAME calendar day takes no second snapshot — that is the rule that
    /// keeps a busy logging session from filling the ring in an afternoon.
    #[test]
    fn a_second_save_on_the_same_day_takes_no_second_snapshot() {
        let dir = scratch_log_dir();
        let (mut lb, path) = seeded(&dir, 2);

        lb.save_at(&path, D0, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(snaps(&dir).len(), 1, "the day's first save snapshots");

        lb.add(rec("W9ZZZ", "20m", 1_700_500_000));
        lb.save_at(&path, D0 + 3 * 3600, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(
            snaps(&dir).len(),
            1,
            "a later save the same day adds nothing"
        );

        // Positive control: the NEXT day does snapshot, so the rule is a day gate and not a
        // "one snapshot ever" bug.
        lb.add(rec("W8ZZZ", "20m", 1_700_600_000));
        lb.save_at(&path, D0 + DAY, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(snaps(&dir).len(), 2, "a new day snapshots again");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A new day whose content is IDENTICAL to the newest snapshot takes no snapshot — the
    /// ring holds versions, not days, so an idle week must not push real history out of it.
    #[test]
    fn an_unchanged_log_takes_no_second_snapshot() {
        let dir = scratch_log_dir();
        let (mut lb, path) = seeded(&dir, 2);

        lb.save_at(&path, D0, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(snaps(&dir).len(), 1);

        // Three more days of saves with nothing changed.
        for day in 1..4u64 {
            lb.save_at(&path, D0 + day * DAY, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
                .unwrap();
        }
        assert_eq!(
            snaps(&dir).len(),
            1,
            "identical bytes are never snapshotted twice"
        );

        // Positive control — and it says exactly what the ring holds. A snapshot preserves the
        // file the save is ABOUT TO REPLACE, so adding a QSO is not visible to the check until
        // that save has landed: day 4 still sees the old bytes on disk and skips, day 5 sees
        // the four-record file and copies it. The ring lags one save behind by design; the
        // shrink trigger is what makes that safe.
        lb.add(rec("VE3ABC", "40m", 1_700_700_000));
        lb.save_at(&path, D0 + 4 * DAY, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(
            snaps(&dir).len(),
            1,
            "the day-4 save had nothing new ON DISK to preserve yet"
        );
        lb.save_at(&path, D0 + 5 * DAY, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(snaps(&dir).len(), 2, "changed content does snapshot");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// ★ THE MOST VALUABLE TRIGGER. A save that SHRINKS the log snapshots unconditionally —
    /// same day, same minute, doesn't matter. Shrinking is exactly the shape of the failure
    /// that lost the operator's oldest QSOs, and the calendar rule would have sailed past it
    /// because the day already had its snapshot.
    #[test]
    fn a_shrinking_save_snapshots_even_on_a_day_already_snapshotted() {
        let dir = scratch_log_dir();
        let (mut lb, path) = seeded(&dir, 5);

        lb.save_at(&path, D0, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();
        assert_eq!(snaps(&dir).len(), 1, "the day's ordinary snapshot");
        let before = std::fs::read(&path).unwrap();

        // The truncating save: four QSOs vanish from memory, and the rewrite takes them off
        // disk. Same calendar day as the snapshot above.
        lb.records.truncate(1);
        lb.save_at(&path, D0 + 600, BACKUP_KEEP, BACKUP_TOTAL_BYTES)
            .unwrap();

        let kept = snaps(&dir);
        assert_eq!(
            kept.len(),
            2,
            "the shrink is snapshotted regardless: {kept:?}"
        );
        let shrink = kept.iter().find(|n| n.contains("-shrink")).expect(
            "the shrink snapshot is named so the operator can see which copy is the interesting one",
        );
        assert_eq!(
            std::fs::read(dir.join("backups").join(shrink)).unwrap(),
            before,
            "and it holds the log as it was BEFORE the truncating save"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clear_purges_all_and_reports_count() {
        let mut lb = Logbook::new();
        lb.add(rec("A", "20m", 1));
        lb.add(rec("B", "40m", 2));
        lb.add(rec("C", "15m", 3));
        assert_eq!(lb.clear(), 3, "returns the number removed");
        assert!(lb.is_empty(), "every record gone");
        // ADIF of an empty log is header-only — saving truncates the file cleanly.
        assert!(
            !lb.adif().contains("<CALL:"),
            "no QSO records remain in the ADIF"
        );
        assert_eq!(lb.clear(), 0, "purging an empty log removes nothing");
    }

    /// An imported QSO (QRZ/LoTW give BAND, not frequency) has `freq_mhz = 0`. Emitting
    /// `<FREQ:8>0.000000` makes a downstream logger (Swisslog, DXKeeper) reject the whole
    /// record — the mechanism behind an operator's oldest imported contacts silently failing to
    /// land in the destination log. BAND alone is valid ADIF, so a zero freq must be OMITTED,
    /// not written as zero.
    #[test]
    fn a_zero_frequency_is_omitted_so_downstream_loggers_do_not_reject_the_record() {
        let mut r = rec("VO1KVT", "10m", 1_700_000_000);
        r.freq_mhz = 0.0;
        let adif = adif_record(&r);
        assert!(
            !adif.contains("<FREQ"),
            "a zero FREQ must not be written: {adif}"
        );
        assert!(
            adif.contains("<BAND:3>10m"),
            "BAND still carries the band: {adif}"
        );
        // And it still round-trips — the band survives, freq stays absent (parses to 0).
        let back = parse_adif(&(adif_header() + &adif));
        assert_eq!(back.len(), 1);
        assert_eq!(back[0].band, "10m");
        assert_eq!(back[0].freq_mhz, 0.0);

        // A real frequency is still written, unchanged (6-decimal format).
        let good = rec("W1AW", "20m", 1_700_000_000);
        assert!(adif_record(&good).contains("<FREQ:9>14.090500"));
    }

    #[test]
    fn upload_state_round_trips_through_adif() {
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.upload.lotw = Some(UploadStatus {
            outcome: UploadOutcome::Rejected,
            when_unix: 1_700_000_500,
            detail: Some(UploadDetail::BatchPartlySigned),
        });
        let adif = adif_header() + &adif_record(&r);
        let back = parse_adif(&adif);
        assert_eq!(back.len(), 1);
        let u = back[0]
            .upload
            .lotw
            .as_ref()
            .expect("lotw upload state survived");
        assert_eq!(u.outcome, UploadOutcome::Rejected);
        assert_eq!(u.when_unix, 1_700_000_500);
        assert_eq!(u.detail, Some(UploadDetail::BatchPartlySigned));
        assert!(back[0].upload.eqsl.is_none());
    }

    /// ⛔ NOTHING A SERVICE SAID CAN REACH AN UPLOAD STAMP.
    ///
    /// The counterpart of `conn-health.json`'s allow-list, at the sink that is categorically
    /// worse: this one is exported inside the TQSL-signed LoTW batch and uploaded to ARRL
    /// under the operator's own certificate.
    ///
    /// **The strongest half of the rule is not tested here and cannot be** — the assignment
    /// that would leak no longer type-checks, and the three push sites had to be rewritten to
    /// keep compiling. What is left to check at run time is that every decider in front of
    /// the sink launders nothing through: each connector's whole result domain, driven with a
    /// hostile answer, must come out as one of this file's own class tokens.
    #[test]
    fn no_service_reply_can_reach_the_adif_upload_stamp() {
        const KEY: &str = "c0nnect0rk3yAbCdEf0123456789xyzQR";
        // A reply of the shape an echoing service sends, wrapped in the format characters
        // that rewrite a row on screen.
        let hostile = format!("\u{202e}rejected: key={KEY}\u{200b}");

        let mut details: Vec<Option<UploadDetail>> = Vec::new();

        // QRZ Logbook: every RESULT token it sends, plus one it has never sent, each with
        // the hostile text in REASON — which is exactly where QRZ echoes the request back.
        for result in ["OK", "REPLACE", "AUTH", "FAIL", "SOMETHING_NEW"] {
            let body = format!("RESULT={result}&COUNT=0&REASON={hostile}");
            details.push(
                crate::qrz::parse_push_response(&body)
                    .result
                    .to_upload_detail(),
            );
        }
        // ClubLog: every status class, with the hostile text as the body.
        for status in [200u16, 400, 403, 500, 503, 418] {
            details.push(
                crate::clublog::classify_response(status, &hostile)
                    .result
                    .to_upload_detail(),
            );
        }
        // TQSL: every exit code it documents, plus one it does not, with the hostile text on
        // stderr. 0..=12 covers the whole published range and then some.
        for code in -1..=12 {
            details.push(crate::lotw_upload::tqsl_detail(code, &hostile));
        }
        // eQSL: every answer its upload classifier reads, plus one it has never sent, each with
        // the hostile text beside it on the page.
        for marker in [
            "Result: 1 out of 1 records added",
            "Result: 0 out of 1 records added",
            "Warning: Y=2026 M=06 D=07 Bad record: Duplicate",
            "Error: No match on eQSL_User/eQSL_Pswd",
            "Error: No match on eQSL_User/eQSL_Pswd for date 20190314 18:22",
            "Error: Multiple accounts match eQSL_User/eQSL_Pswd for date 20190314 18:22",
            "Error: something new",
        ] {
            details.push(
                crate::eqsl::classify_upload(&format!("{marker}<BR>\n{hostile}"))
                    .and_then(|(_, detail)| detail),
            );
        }

        // The positive control, and this test is worthless without it: the same predicate run
        // over the thing that WOULD leak has to trip.
        assert!(
            hostile.contains(KEY) && hostile.contains('\u{202e}'),
            "control: the hostile answer must actually carry the key and the override"
        );
        // …and the hostile text must not be a class token, or the read filter would let it
        // straight back in.
        assert!(UploadDetail::from_code(&hostile).is_none());

        for d in &details {
            let mut r = rec("W9XYZ", "20m", 1_700_000_000);
            r.upload.clublog = Some(UploadStatus {
                outcome: UploadOutcome::Rejected,
                when_unix: 1_700_000_500,
                detail: *d,
            });
            let adif = adif_record(&r);
            assert!(
                !adif.contains(KEY),
                "an API key the service echoed reached the signed ADIF: {adif:?}"
            );
            assert!(
                !adif.contains('\u{202e}') && !adif.contains('\u{200b}'),
                "a service's format characters reached the signed ADIF: {adif:?}"
            );
        }

        // …and a failure still SAYS something. A mapping that answered `None` for every
        // failure would satisfy every assertion above and leave the operator with a bounced
        // upload and no reason at all.
        assert_eq!(
            crate::qrz::parse_push_response(&format!("RESULT=AUTH&REASON={hostile}"))
                .result
                .to_upload_detail(),
            Some(UploadDetail::Credentials),
            "a QRZ key QRZ turned down must still send the operator at their credentials"
        );
        assert_eq!(
            crate::clublog::classify_response(400, &hostile)
                .result
                .to_upload_detail(),
            Some(UploadDetail::RecordRefused)
        );
        assert_eq!(
            crate::lotw_upload::tqsl_detail(9, &hostile),
            Some(UploadDetail::BatchPartlySigned),
            "TQSL dropping part of a batch is the one thing the outcome alone cannot say"
        );
        assert_eq!(
            crate::eqsl::classify_upload(&format!(
                "Error: No match on eQSL_User/eQSL_Pswd for date 20190314 18:22<BR>\n{hostile}"
            ))
            .and_then(|(_, detail)| detail),
            Some(UploadDetail::AccountDates),
            "a contact outside the eQSL account's dates must still say so"
        );
        for d in UploadDetail::ALL {
            assert!(!d.sentence().trim().is_empty(), "{d:?} says nothing");
        }
    }

    /// Every class survives the ADIF round trip, driven off `ALL` — so a class added without
    /// a `from_code` arm is a failure here rather than a stamp that silently loses its reason
    /// on the next restart.
    #[test]
    fn every_upload_detail_class_survives_the_adif_round_trip() {
        for d in UploadDetail::ALL {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.upload.qrz = Some(UploadStatus {
                outcome: UploadOutcome::Rejected,
                when_unix: 1_700_000_500,
                detail: Some(d),
            });
            let back = parse_adif(&(adif_header() + &adif_record(&r)));
            assert_eq!(
                back[0].upload.qrz.as_ref().and_then(|u| u.detail),
                Some(d),
                "{d:?} did not survive a restart"
            );
        }
        // The control on the other side: a tail this build could not have written is the one
        // thing that must NOT survive, or "clean on read" could be satisfied by keeping
        // everything.
        assert!(UploadDetail::from_code("Unable to add QSO: duplicate").is_none());
        assert!(UploadDetail::from_code("").is_none());
    }

    /// ⛔ A KEY ALREADY IN `log.adi` MUST NOT SURVIVE BEING READ.
    ///
    /// The leak this closes is pre-existing shipped behaviour, so every operator running a
    /// 1.x build has whatever QRZ and ClubLog echoed back sitting in `APP_TEMPO_UL_*` today.
    /// Fixing only the WRITE side would leave those bytes to ride out through the next
    /// TQSL-signed batch — under the operator's own certificate, to ARRL, unrecallable.
    ///
    /// So the clean runs on the way IN, at `take_upload`: the field carries a class token,
    /// and anything that is not one is dropped when the record is parsed — which is before
    /// any export can reach it.
    #[test]
    fn a_key_already_in_the_log_is_dropped_when_the_record_is_read() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let poisoned = format!("Unable to add QSO: bad key={KEY}");
        let stamp = format!("rejected|1700000500|{poisoned}");
        let disk = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
            + &field("APP_TEMPO_UL_QRZ", &stamp)
            + "<eor>\n";

        // The control, and this test is worth nothing without it: the file really does
        // carry the key, in the field the exports read.
        assert!(
            disk.contains(KEY),
            "control: the poisoned log must actually hold the key"
        );

        let back = parse_adif(&disk);
        assert_eq!(back.len(), 1);
        let out = adif_record(&back[0]);
        assert!(
            !out.contains(KEY),
            "a key already in log.adi rode out through an export: {out:?}"
        );
        // The FAILURE is not thrown away with the prose — the operator still learns that
        // this QSO's QRZ upload bounced, and when.
        let u = back[0].upload.qrz.as_ref().expect("the stamp survived");
        assert_eq!(u.outcome, UploadOutcome::Rejected);
        assert_eq!(u.when_unix, 1_700_000_500);
    }

    /// ★ THE COPY ALREADY ON DISK (round 6, and it is a SHIPPED exposure).
    ///
    /// The parse-time filter above cleans what an EXPORT can quote, and nothing else.
    /// [`Logbook::load`] took the anchor `.bak` **before** `parse_adif` ran, so on any
    /// machine that ran an affected 1.x build the poisoned `log.adi` was copied verbatim
    /// into a sibling that is never overwritten and never cleaned — and the ring in
    /// `backups/` (shipped 1.10.0) holds the same bytes, at mode 0644.
    ///
    /// So the clean runs on the BYTES, at load, before the anchor is taken, and over every
    /// safety copy already beside the log. The records are untouched: only the tail of an
    /// `APP_TEMPO_UL_*` field that no build of this file could have written goes.
    #[test]
    fn an_upgrade_leaves_no_key_in_the_log_or_any_of_its_backups() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let stamp = format!("rejected|1700000500|Unable to add QSO: bad key={KEY}");
        let poisoned = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
            + &field("APP_TEMPO_UL_QRZ", &stamp)
            + "<eor>\n";

        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let dir = path.parent().expect("scratch has a parent").join("backups");
        let stem = path
            .file_stem()
            .expect("scratch has a stem")
            .to_string_lossy()
            .into_owned();
        let snap = dir.join(format!("{stem}-20260101-000000.adi"));
        std::fs::create_dir_all(&dir).unwrap();
        for f in [&path, &bak, &snap] {
            std::fs::write(f, &poisoned).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(f, std::fs::Permissions::from_mode(0o644)).unwrap();
            }
        }

        // The control, and nothing below means anything without it: all three files really
        // do carry the key, at the mode the shipped build left them.
        for f in [&path, &bak, &snap] {
            assert!(
                String::from_utf8_lossy(&std::fs::read(f).unwrap()).contains(KEY),
                "control: {} must actually hold the key",
                f.display()
            );
        }

        let lb = Logbook::load(&path);
        assert_eq!(lb.records.len(), 1, "the QSO survives the clean");

        for f in [&path, &bak, &snap] {
            let raw = std::fs::read(f).unwrap();
            let text = String::from_utf8_lossy(&raw).into_owned();
            assert!(
                !text.contains(KEY),
                "a key a service echoed is still on disk in {}: {text:?}",
                f.display()
            );
            // A backup is a RECOVERY file, so the fix cannot be to delete it: the QSO, and
            // the part of the stamp the operator can act on, are both still there.
            assert!(
                text.contains("W9XYZ"),
                "{} lost the QSO it exists to preserve",
                f.display()
            );
            assert!(
                text.contains("rejected|1700000500|"),
                "{} lost the outcome and timestamp with the prose: {text:?}",
                f.display()
            );
        }

        // A file that HELD credential material must not be left readable by every account
        // on the machine.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for f in [&bak, &snap] {
                let mode = std::fs::metadata(f).unwrap().permissions().mode() & 0o777;
                assert_eq!(
                    mode,
                    0o600,
                    "{} is still world-readable after being rewritten",
                    f.display()
                );
            }
        }

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
        let _ = std::fs::remove_file(&snap);
    }

    /// ⛔ **A poisoned COPY beside an already-CLEAN log must still be swept (#round7 F1).**
    ///
    /// Round 6 gated the sweep on `log.adi` itself being poisoned. A copy can be poisoned while the
    /// log is clean: an intermediate build cleaned `log.adi` on a save (the parse-time filter drops
    /// the service detail) but never swept the copies, and the anchor is world-readable (0644) and
    /// written ONCE — so it would keep the key forever. The sweep is now gated on a one-time
    /// marker, not on the log, so it runs on this branch too.
    #[test]
    fn a_poisoned_copy_is_swept_even_when_the_log_is_already_clean() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let stamp = format!("rejected|1700000500|Unable to add QSO: bad key={KEY}");
        // A CLEAN log — no service bytes in it at all…
        let clean_log = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8<eor>\n";
        // …but a poisoned anchor and ring snapshot beside it, at the world-readable mode a
        // pre-1.11 / round-5 build left them.
        let poisoned = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
            + &field("APP_TEMPO_UL_QRZ", &stamp)
            + "<eor>\n";

        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let marker = path.with_extension("adi.scrubbed");
        let dir = path.parent().expect("scratch has a parent").join("backups");
        let stem = path
            .file_stem()
            .expect("scratch has a stem")
            .to_string_lossy()
            .into_owned();
        let snap = dir.join(format!("{stem}-20260101-000000.adi"));
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(&marker);
        std::fs::write(&path, &clean_log).unwrap();
        for f in [&bak, &snap] {
            std::fs::write(f, &poisoned).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(f, std::fs::Permissions::from_mode(0o644)).unwrap();
            }
        }

        // The controls: the copies really hold the key, and the LOG really does NOT — this is the
        // clean-log branch, the one round 6 skipped the sweep on.
        for f in [&bak, &snap] {
            assert!(
                String::from_utf8_lossy(&std::fs::read(f).unwrap()).contains(KEY),
                "control: {} must actually hold the key before load",
                f.display()
            );
        }
        assert!(
            !String::from_utf8_lossy(&std::fs::read(&path).unwrap()).contains(KEY),
            "control: the log is already clean — the branch round 6 did not sweep"
        );

        let lb = Logbook::load(&path);
        assert_eq!(lb.records.len(), 1, "the QSO survives");

        for f in [&bak, &snap] {
            let text = String::from_utf8_lossy(&std::fs::read(f).unwrap()).into_owned();
            assert!(
                !text.contains(KEY),
                "a poisoned copy beside a clean log kept the key: {} → {text:?}",
                f.display()
            );
            assert!(text.contains("W9XYZ"), "{} lost the QSO", f.display());
            assert!(
                text.contains("rejected|1700000500|"),
                "{} lost the outcome and timestamp",
                f.display()
            );
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = std::fs::metadata(f).unwrap().permissions().mode() & 0o777;
                assert_eq!(
                    mode,
                    0o600,
                    "{} left world-readable after the sweep",
                    f.display()
                );
            }
        }

        // Remove only OUR files — `backups/` sits under the shared temp dir and other tests are
        // writing their own snapshots into it concurrently.
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
        let _ = std::fs::remove_file(&snap);
        let _ = std::fs::remove_file(&marker);
    }

    /// The operator who has no anchor yet — the clean has to run BEFORE the copy is taken,
    /// not after. `backup_once` is called from `load` ahead of `parse_adif`, so the copy is
    /// of the raw file; taking it first and cleaning it second would put the key on disk in
    /// a second place, which is the whole shape of this bug.
    #[test]
    fn the_anchor_taken_during_the_upgrade_is_clean_when_it_is_written() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let stamp = format!("rejected|1700000500|Unable to add QSO: bad key={KEY}");
        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&bak);
        std::fs::write(
            &path,
            adif_header()
                + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
                + &field("APP_TEMPO_UL_QRZ", &stamp)
                + "<eor>\n",
        )
        .unwrap();
        assert!(!bak.exists(), "control: there is no anchor to clean");

        let _ = Logbook::load(&path);

        let written =
            String::from_utf8(std::fs::read(&bak).expect("the anchor was taken")).unwrap();
        assert!(
            !written.contains(KEY),
            "the anchor was taken from the poisoned bytes: {written:?}"
        );
        assert!(
            written.contains("W9XYZ"),
            "the anchor lost the QSO: {written:?}"
        );
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
    }

    /// The other direction, and it is the control on the one above: a log with nothing to
    /// clean must not be REWRITTEN. `load` runs at launch, and a whole-file write there is
    /// the cost the module header rules out for a big log. The scrub is a one-time upgrade
    /// step, not a load-time habit.
    ///
    /// Checked on the INODE, not the mtime: the write and the load land in the same
    /// millisecond on any real filesystem, so an mtime comparison would pass whether or not
    /// the file was replaced.
    #[test]
    #[cfg(unix)]
    fn a_clean_log_is_never_rewritten_at_load() {
        use std::os::unix::fs::MetadataExt;
        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let _ = std::fs::remove_file(&bak);
        let clean = adif_header() + &adif_record(&rec("W1AW", "20m", 1_700_000_000));
        std::fs::write(&path, &clean).unwrap();
        let before = std::fs::metadata(&path).unwrap().ino();

        let _ = Logbook::load(&path);

        assert_eq!(
            std::fs::metadata(&path).unwrap().ino(),
            before,
            "load replaced a log that had nothing to clean"
        );
        assert_eq!(std::fs::read(&path).unwrap(), clean.as_bytes());

        // …and the control that the check can trip at all: the same load over a poisoned
        // file DOES replace it, atomically (a new inode = write-tmp + rename, never a
        // truncate in place of the operator's log).
        let stamp = "rejected|1700000500|bad key=qrz10gb00kk3y0123456789ABCDEFxyz";
        std::fs::write(
            &path,
            adif_header()
                + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
                + &field("APP_TEMPO_UL_QRZ", stamp)
                + "<eor>\n",
        )
        .unwrap();
        let before = std::fs::metadata(&path).unwrap().ino();
        let _ = Logbook::load(&path);
        assert_ne!(
            std::fs::metadata(&path).unwrap().ino(),
            before,
            "control: a poisoned log must be replaced, and by rename"
        );

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
    }

    /// The byte scrub rewrites ONE field family and is otherwise a copier — it runs over the
    /// operator's live log, so "leaves everything else alone" is the load-bearing half.
    ///
    /// Three things a naive `str::replace` would get wrong are pinned here: a value that
    /// merely CONTAINS a stamp-shaped tag is skipped by the length prefix, a type-suffixed
    /// spec keeps its suffix, and a length that over-runs the file stops the rewrite instead
    /// of guessing at offsets.
    #[test]
    fn the_byte_scrub_rewrites_the_stamp_and_nothing_else() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";

        // Nothing to do → no copy, no write. (The control for the "never rewritten" test.)
        let clean = adif_header() + &adif_record(&rec("W1AW", "20m", 1_700_000_000));
        assert!(
            scrub_upload_stamps(clean.as_bytes()).is_none(),
            "a clean file must report nothing to change"
        );

        // A COMMENT that quotes a stamp is data, not a field: the length prefix says so, and
        // rewriting inside it would corrupt the record that contains it.
        let inner = format!("<APP_TEMPO_UL_QRZ:9>key={KEY}");
        let quoted = format!(
            "{}<CALL:5>W9XYZ{}<eor>\n",
            adif_header(),
            field("COMMENT", &inner)
        );
        assert!(
            scrub_upload_stamps(quoted.as_bytes()).is_none(),
            "the scrub reached inside another field's value"
        );

        // The real thing, with a type suffix and a neighbour on each side.
        let poisoned = format!("rejected|1700000500|bad key={KEY}");
        let disk = format!(
            "{}<CALL:5>W9XYZ<APP_TEMPO_UL_QRZ:{}:S>{}<NOTES:2>hi<eor>\n",
            adif_header(),
            poisoned.len(),
            poisoned
        );
        let out = scrub_upload_stamps(disk.as_bytes()).expect("a poisoned stamp is a change");
        let out = String::from_utf8(out).expect("ASCII in, ASCII out");
        assert!(!out.contains(KEY), "the key survived: {out:?}");
        assert!(
            out.contains("<APP_TEMPO_UL_QRZ:20:S>rejected|1700000500|<NOTES:2>hi"),
            "the spec lost its type suffix or its neighbour: {out:?}"
        );
        assert!(out.contains("<CALL:5>W9XYZ"));

        // A length prefix that over-runs the file is corrupt (round 7 F5): the scan must NOT stop
        // and copy the poisoned stamp AFTER it verbatim — that is what routed the key into a fresh
        // anchor. It resyncs at the next `<` and scrubs the stamp; the record is left corrupt (the
        // over-running CALL cannot be repaired) but the key is gone.
        let ragged = format!(
            "{}<CALL:900>W9XYZ{}",
            adif_header(),
            field("APP_TEMPO_UL_QRZ", &poisoned)
        );
        let out = scrub_upload_stamps(ragged.as_bytes())
            .expect("a poisoned stamp after a corrupt length is still a change");
        assert!(
            !String::from_utf8_lossy(&out).contains(KEY),
            "the scrub left the key on the far side of a corrupt length: {:?}",
            String::from_utf8_lossy(&out)
        );
    }

    /// F3 (round 7): the scrub keeps the outcome and timestamp segments only when they ARE an
    /// outcome and a timestamp — the same check [`take_upload`] makes. A stamp shape no build
    /// wrote (a one-pipe `outcome|reason`, or a non-code outcome) puts a service's bytes into a
    /// segment the scrub used to keep verbatim, so it must be dropped whole.
    #[test]
    fn the_scrub_keeps_no_segment_of_a_stamp_no_build_wrote() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let name = b"APP_TEMPO_UL_QRZ";

        // Control: a well-formed 3-segment stamp keeps `outcome|when|` and drops only the detail,
        // so "drop it whole" is not being satisfied by dropping every stamp.
        let ok = format!("rejected|1700000500|bad key={KEY}");
        let out = scrubbed_stamp(name, ok.as_bytes()).expect("a poisoned detail is a change");
        assert_eq!(
            out, b"rejected|1700000500|",
            "the readable head must survive"
        );

        // The two-segment shape: a valid outcome, but the reason lands in the WHEN position, which
        // is not a timestamp — the `when` check catches it and keeps nothing.
        let two = format!("rejected|bad key={KEY}");
        let out = scrubbed_stamp(name, two.as_bytes())
            .expect("a non-timestamp second segment is a change");
        assert!(
            out.is_empty(),
            "a one-pipe stamp kept its reason: {:?}",
            String::from_utf8_lossy(&out)
        );

        // A non-code outcome with a numeric when — the OTHER segment the scrub used to keep.
        let bad_outcome = format!("{KEY}|1700000500|");
        let out =
            scrubbed_stamp(name, bad_outcome.as_bytes()).expect("a non-code outcome is a change");
        assert!(
            out.is_empty(),
            "a garbage outcome survived: {:?}",
            String::from_utf8_lossy(&out)
        );

        // Idempotence: the scrubbed (empty) value is stable — a second pass reports no change.
        assert!(
            scrubbed_stamp(name, b"").is_none(),
            "an already-empty value must report nothing to change"
        );
    }

    /// F5 (round 7): a length prefix that over-runs the file, AHEAD of a poisoned stamp, must not
    /// route the stamp into a brand-new anchor. Pre-fix `scrub_upload_stamps` stopped at the
    /// over-run and returned `None`, so `load` copied the RAW poisoned bytes into a fresh anchor no
    /// future load would sweep. It now resyncs at the next `<`, scrubs the stamp, and the anchor is
    /// taken from CLEANED bytes.
    #[test]
    fn a_desync_before_a_stamp_does_not_create_a_poisoned_anchor() {
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let poisoned_stamp = format!("rejected|1700000500|bad key={KEY}");
        // A COMMENT whose declared length over-runs the whole file, followed by the poisoned stamp.
        let corrupt = format!(
            "{}<CALL:5>W9XYZ<COMMENT:99999>x{}<eor>\n",
            adif_header(),
            field("APP_TEMPO_UL_QRZ", &poisoned_stamp)
        );

        let path = scratch_adi();
        let bak = path.with_extension("adi.bak");
        let marker = path.with_extension("adi.scrubbed");
        let _ = std::fs::remove_file(&bak);
        let _ = std::fs::remove_file(&marker);
        std::fs::write(&path, &corrupt).unwrap();
        assert!(!bak.exists(), "control: there is no anchor before the load");

        let _ = Logbook::load(&path);

        let anchor = String::from_utf8_lossy(&std::fs::read(&bak).expect("the anchor was taken"))
            .into_owned();
        assert!(
            !anchor.contains(KEY),
            "a corrupt length routed the key into a fresh anchor: {anchor:?}"
        );
        let log = String::from_utf8_lossy(&std::fs::read(&path).unwrap()).into_owned();
        assert!(
            !log.contains(KEY),
            "the log kept the key past the corrupt length: {log:?}"
        );

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bak);
        let _ = std::fs::remove_file(&marker);
    }

    /// F11 (round 7): an attacker-supplied length near `usize::MAX` must not panic the scrub inside
    /// `Logbook::load` (a debug-build `attempt to add with overflow`). The sibling `parse_adif`
    /// documents exactly this hazard and uses a checked add; the scrub now matches it.
    #[test]
    fn a_huge_length_prefix_does_not_panic_the_scrub() {
        let huge = format!("{}<COMMENT:{}>tail<eor>\n", adif_header(), usize::MAX);
        // The assertion is that this returns rather than panicking; a clean tail means no change.
        let _ = scrub_upload_stamps(huge.as_bytes());

        // And with a poisoned stamp after the overflowing length, the resync still scrubs it.
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let with_stamp = format!(
            "{}<COMMENT:{}>{}<eor>\n",
            adif_header(),
            usize::MAX,
            field(
                "APP_TEMPO_UL_QRZ",
                &format!("rejected|1700000500|bad key={KEY}")
            )
        );
        let out = scrub_upload_stamps(with_stamp.as_bytes())
            .expect("the stamp after an overflowing length is scrubbed, not skipped");
        assert!(
            !String::from_utf8_lossy(&out).contains(KEY),
            "an overflowing length left the key unscrubbed"
        );
    }

    /// F4 (round 7) / F2·F3 (round 8): the copy sweep is not one-shot. A copy that could not be
    /// rewritten this load (a read-only `backups/`) is retried on a later load. Under the manifest
    /// design the retry is per-copy: the failed snapshot is simply left OUT of the `.scrubbed`
    /// record, so its `stat` still fails to match and it is re-read next time — while the copies
    /// that DID clean (the anchor) are recorded and not re-read.
    #[test]
    #[cfg(unix)]
    fn an_unwritable_ring_snapshot_is_retried_on_a_later_load() {
        use std::os::unix::fs::PermissionsExt;
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let poisoned = adif_header()
            + "<CALL:5>W9XYZ"
            + &field(
                "APP_TEMPO_UL_QRZ",
                &format!("rejected|1700000500|bad key={KEY}"),
            )
            + "<eor>\n";

        // An ISOLATED log dir — this test chmods its `backups/`, so it must not share the one under
        // the temp dir that other tests write snapshots into.
        let base = scratch_log_dir();
        let path = base.join("log.adi");
        let marker = path.with_extension("adi.scrubbed");
        let dir = base.join("backups");
        let snap = dir.join("log-20260101-000000.adi");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, &poisoned).unwrap();
        std::fs::write(&snap, &poisoned).unwrap();

        // The ring cannot be written this load.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        let _ = Logbook::load(&path);
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();

        // The log was cleaned, the snapshot was NOT (control) — the unwritable ring left it poisoned.
        assert!(
            !String::from_utf8_lossy(&std::fs::read(&path).unwrap()).contains(KEY),
            "the log itself was cleaned"
        );
        assert!(
            String::from_utf8_lossy(&std::fs::read(&snap).unwrap()).contains(KEY),
            "control: the snapshot really was left poisoned by the unwritable ring"
        );
        // The point: the snapshot is NOT recorded as clean, so a later load retries IT specifically.
        // The manifest may exist (the anchor cleaned fine) but must not name the snapshot.
        let manifest = std::fs::read_to_string(&marker).unwrap_or_default();
        assert!(
            !manifest.contains("log-20260101-000000.adi"),
            "the unswept snapshot was recorded as clean — no retry would run: {manifest:?}"
        );

        // The retry: a later load, ring now writable, cleans the snapshot and records it.
        let _ = Logbook::load(&path);
        assert!(
            !String::from_utf8_lossy(&std::fs::read(&snap).unwrap()).contains(KEY),
            "the snapshot was never retried"
        );
        let manifest = std::fs::read_to_string(&marker).unwrap_or_default();
        assert!(
            manifest.contains("log-20260101-000000.adi"),
            "a clean sweep records the snapshot: {manifest:?}"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    /// ⛔ **A poisoned copy RESTORED after the first sweep is still swept (round 8 F2).**
    ///
    /// Round 7's one-time marker made the sweep one-shot: a poisoned `log.adi.bak` dropped beside a
    /// clean log by a restore / profile sync / laptop migration AFTER the marker existed was never
    /// swept, and the key sat at 0644 forever. The manifest sweep is driven by "has this copy
    /// changed", so a copy that appears (or changes) after the record is not the signature we stored
    /// and IS swept.
    #[test]
    #[cfg(unix)]
    fn a_poisoned_copy_restored_after_the_first_sweep_is_still_swept() {
        use std::os::unix::fs::PermissionsExt;
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let stamp = format!("rejected|1700000500|Unable to add QSO: bad key={KEY}");
        let clean_log = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8<eor>\n";
        let poisoned = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
            + &field("APP_TEMPO_UL_QRZ", &stamp)
            + "<eor>\n";

        let base = scratch_log_dir();
        let path = base.join("log.adi");
        let bak = path.with_extension("adi.bak");
        std::fs::write(&path, &clean_log).unwrap();

        // First load of a CLEAN install: writes the anchor (clean) and records the manifest.
        let _ = Logbook::load(&path);
        assert!(
            !String::from_utf8_lossy(&std::fs::read(&bak).unwrap()).contains(KEY),
            "control: the anchor the first load took is clean"
        );

        // NOW a restore drops a pre-1.11 poisoned anchor over it, world-readable — after the marker.
        std::fs::write(&bak, &poisoned).unwrap();
        std::fs::set_permissions(&bak, std::fs::Permissions::from_mode(0o644)).unwrap();
        // Control: the restored copy really holds the key, at 0644, before the next load.
        assert!(
            String::from_utf8_lossy(&std::fs::read(&bak).unwrap()).contains(KEY),
            "control: the restored anchor holds the key before the load"
        );

        // The next load must catch it — the one-time marker did not.
        let _ = Logbook::load(&path);
        let text = String::from_utf8_lossy(&std::fs::read(&bak).unwrap()).into_owned();
        assert!(
            !text.contains(KEY),
            "a poisoned anchor restored after the first sweep kept the key: {text:?}"
        );
        assert!(text.contains("W9XYZ"), "the anchor lost the QSO: {text:?}");
        let mode = std::fs::metadata(&bak).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            mode, 0o600,
            "the swept anchor is left world-readable at {mode:o}"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    /// ⛔ **A stale / empty / foreign marker cannot suppress the sweep (round 8 F3).**
    ///
    /// Round 7 trusted the marker's mere existence, so a zero-byte `log.adi.scrubbed` present before
    /// the first 1.11 load — a leftover, or a whole-profile sync where machine A wrote the marker and
    /// machine B still holds its own local poisoned anchor — made the first-ever sweep a no-op. The
    /// manifest reads an empty/foreign marker as "nothing recorded", so every present copy is swept.
    #[test]
    #[cfg(unix)]
    fn a_stale_or_empty_marker_does_not_suppress_the_first_sweep() {
        use std::os::unix::fs::PermissionsExt;
        const KEY: &str = "qrz10gb00kk3y0123456789ABCDEFxyz";
        let stamp = format!("rejected|1700000500|Unable to add QSO: bad key={KEY}");
        let clean_log = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8<eor>\n";
        let poisoned = adif_header()
            + "<CALL:5>W9XYZ<QSO_DATE:8>20231114<TIME_ON:6>221320<BAND:3>20m<MODE:3>FT8"
            + &field("APP_TEMPO_UL_QRZ", &stamp)
            + "<eor>\n";

        let base = scratch_log_dir();
        let path = base.join("log.adi");
        let bak = path.with_extension("adi.bak");
        let marker = path.with_extension("adi.scrubbed");
        std::fs::write(&path, &clean_log).unwrap();
        // A poisoned anchor already beside the log (this machine's own pre-1.11 copy)…
        std::fs::write(&bak, &poisoned).unwrap();
        std::fs::set_permissions(&bak, std::fs::Permissions::from_mode(0o644)).unwrap();
        // …and a pre-existing EMPTY marker (a leftover, or one synced from another machine).
        std::fs::write(&marker, b"").unwrap();

        // Controls: the copy holds the key and the marker exists but is empty (the F1 hole reopener).
        assert!(
            String::from_utf8_lossy(&std::fs::read(&bak).unwrap()).contains(KEY),
            "control: the anchor holds the key before load"
        );
        assert!(
            marker.exists(),
            "control: a marker is present before the first sweep"
        );
        assert_eq!(
            std::fs::read(&marker).unwrap().len(),
            0,
            "control: the pre-existing marker is empty"
        );

        // The first sweep must run regardless of the marker's existence.
        let _ = Logbook::load(&path);
        let text = String::from_utf8_lossy(&std::fs::read(&bak).unwrap()).into_owned();
        assert!(
            !text.contains(KEY),
            "an empty marker suppressed the first sweep and the key survived: {text:?}"
        );
        let mode = std::fs::metadata(&bak).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            mode, 0o600,
            "the swept anchor is left world-readable at {mode:o}"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn worked_before_any_and_per_band() {
        let mut lb = Logbook::new();
        lb.add(rec("W9XYZ", "20m", 1_700_000_000));
        assert!(lb.worked_before("w9xyz")); // case-insensitive
        assert!(lb.worked_before_band("W9XYZ", "20m"));
        assert!(!lb.worked_before_band("W9XYZ", "40m"));
        assert!(!lb.worked_before("N0ABC"));
    }

    /// ⭐ §3.1 — the session-scoped sweep is BOUNDED, and a record that cannot supply
    /// a slot the rule names is advisory, never a DUPE refusal.
    #[test]
    fn the_session_sweep_is_bounded_and_an_ordinary_contact_is_only_advisory() {
        const QSO_PARTY: crate::contest::DupeRule = crate::contest::DupeRule {
            by_call: true,
            by_band: true,
            by_mode_class: true,
            by_fields: &["QTH"],
            by_sent_fields: &[],
            mode_class_groups: &[],
            log_dupes: false,
            satellite_is_a_band: false,
            fm_satellite_once: false,
        };
        let mut lb = Logbook::new();
        // Last year's contact — outside the window.
        lb.add(rec("K1OLD", "20m", 1_700_000_000));
        // This session: an ordinary contact, carrying no exchange at all.
        lb.add(rec("W1AW", "20m", 1_782_583_500));
        // …and one merged from an earlier session of the same contest, which can.
        let mut merged = rec("K1ABC", "20m", 1_782_583_600);
        merged.contest = Some(Box::new(ContestFields {
            rcvd: vec![("QTH".into(), "FRAN".into())],
            ..ContestFields::default()
        }));
        lb.add(merged);

        let w = lb.worked_keys_since(1_782_000_000, &QSO_PARTY);
        assert!(
            !w.worked_this_session.contains("K1OLD"),
            "the cutoff bounds the sweep — last year is not a dupe this year"
        );
        assert!(w.worked_this_session.contains("W1AW"));
        assert!(
            !w.exact.iter().any(|k| k[0] == "W1AW"),
            "an ordinary contact cannot supply the county, so it is advisory only"
        );
        assert!(w.exact.contains(&vec![
            "K1ABC".to_string(),
            "20M".to_string(),
            // `rec` logs FT8, whose contest class is DIG.
            "DIG".to_string(),
            "FRAN".to_string(),
        ]));
        // …and the LIFETIME index still sees every one of them, which is the half a
        // session-scoped sweep must not quietly replace.
        let lifetime = lb.worked_call_set();
        for call in ["K1OLD", "W1AW", "K1ABC"] {
            assert!(
                lifetime.contains(call),
                "{call} missing from the lifetime B4"
            );
        }
        // POSITIVE CONTROL: under FIELD DAY's rule, which names no exchange slot, the
        // very same ordinary contact DOES key exactly — so the exclusion above is the
        // missing county and not a sweep that never keys anything.
        const FD: crate::contest::DupeRule = crate::contest::DupeRule {
            by_fields: &[],
            ..QSO_PARTY
        };
        assert!(lb
            .worked_keys_since(1_782_000_000, &FD)
            .exact
            .contains(&vec![
                "W1AW".to_string(),
                "20M".to_string(),
                "DIG".to_string()
            ]));
    }

    /// One sweep, counted by the instrument that caught the waterfall stall — the
    /// per-record dereference of the contest box is INSIDE it, not another one.
    #[cfg(debug_assertions)]
    #[test]
    fn the_session_sweep_costs_exactly_one_pass() {
        const FD: crate::contest::DupeRule = crate::contest::DupeRule {
            by_call: true,
            by_band: true,
            by_mode_class: true,
            by_fields: &[],
            by_sent_fields: &[],
            mode_class_groups: &[],
            log_dupes: false,
            satellite_is_a_band: false,
            fm_satellite_once: false,
        };
        let mut lb = Logbook::new();
        for i in 0..50 {
            lb.add(rec("W1AW", "20m", 1_782_583_500 + i));
        }
        LOG_SWEEPS.with(|c| c.set(0));
        let _ = lb.worked_keys_since(0, &FD);
        assert_eq!(LOG_SWEEPS.with(|c| c.get()), 1);
    }

    #[test]
    fn adif_round_trips() {
        let mut lb = Logbook::new();
        lb.add(rec("W9XYZ", "20m", 1_700_000_000));
        lb.add(rec("K2DEF", "40m", 1_700_003_600));
        let text = lb.adif();
        assert!(text.contains("<EOH>") && text.contains("<CALL:5>W9XYZ"));
        let back = parse_adif(&text);
        assert_eq!(back.len(), 2);
        assert_eq!(back[0].call, "W9XYZ");
        assert_eq!(back[0].band, "20m");
        assert_eq!(back[0].rst_rcvd.as_deref(), Some("-12"));
        assert!((back[0].freq_mhz - 14.0905).abs() < 1e-6);
        // time round-trips to the same unix second
        assert_eq!(back[0].when_unix, 1_700_000_000);
    }

    #[test]
    fn time_off_round_trips_through_adif() {
        // A record with a distinct end time emits TIME_OFF/QSO_DATE_OFF and parses back.
        let mut r = rec("W9XYZ", "20m", 1_700_000_000);
        r.time_off_unix = Some(1_700_000_075); // ~75 s later (the contact's end)
        let mut lb = Logbook::new();
        lb.add(r);
        let text = lb.adif();
        assert!(
            text.contains("TIME_OFF") && text.contains("QSO_DATE_OFF"),
            "emits TIME_OFF + QSO_DATE_OFF"
        );
        let back = parse_adif(&text);
        assert_eq!(back[0].when_unix, 1_700_000_000, "TIME_ON = start");
        assert_eq!(
            back[0].time_off_unix,
            Some(1_700_000_075),
            "TIME_OFF = end, round-trips to the same second"
        );

        // A record with no end time omits the fields and parses back None.
        let mut lb2 = Logbook::new();
        lb2.add(rec("K2DEF", "40m", 1_700_000_000));
        let back2 = parse_adif(&lb2.adif());
        assert_eq!(
            back2[0].time_off_unix, None,
            "no end time → no TIME_OFF emitted"
        );
    }

    #[test]
    fn confirmation_is_source_aware() {
        // eQSL is NOT award-eligible: confirmed=true but award_confirmed=false
        // (the bug fix — an eQSL-only QSO must NOT count toward DXCC/Challenge).
        let eqsl = "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<EQSL_QSL_RCVD:1>Y<EOR>\n";
        let e = &parse_adif(eqsl)[0];
        assert!(e.confirmed, "eQSL is a confirmation...");
        assert!(!e.award_confirmed, "...but eQSL is NOT award-eligible");

        // LoTW and paper QSL both count toward awards.
        let lotw = "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<LOTW_QSL_RCVD:1>Y<EOR>\n";
        assert!(
            parse_adif(lotw)[0].award_confirmed,
            "LoTW is award-eligible"
        );
        let paper = "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<QSL_RCVD:1>Y<EOR>\n";
        assert!(
            parse_adif(paper)[0].award_confirmed,
            "paper QSL is award-eligible"
        );

        // Unconfirmed by default.
        let n = rec("N0ABC", "20m", 1_700_000_000);
        assert!(!n.confirmed && !n.award_confirmed);
    }

    #[test]
    fn qrz_native_confirmation_is_not_award_eligible() {
        // A QRZ Logbook FETCH marks a native match in APP_QRZLOG_STATUS=C. It must land
        // `confirmed` (both ops logged it) but NOT `award_confirmed` — and critically it
        // must NOT promote the paper `card` channel (which would wrongly earn DXCC/WAS).
        let qrz = "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<APP_QRZLOG_STATUS:1>C<EOR>\n";
        let q = &parse_adif(qrz)[0];
        assert!(q.confirmed, "QRZ native match is a confirmation...");
        assert!(!q.award_confirmed, "...but QRZ is NOT award-eligible");
        assert!(q.qsl_rcvd.qrz, "the QRZ channel is set");
        assert!(
            !q.qsl_rcvd.card,
            "QRZ status must NOT promote the paper card channel"
        );
        assert!(!q.qsl_rcvd.lotw && !q.qsl_rcvd.eqsl);

        // It round-trips back to the QRZ channel (APP_-namespaced), not QSL_RCVD.
        let mut lb = Logbook::new();
        lb.add(q.clone());
        let text = lb.adif();
        assert!(text.contains("<APP_QRZLOG_STATUS:1>C"));
        assert!(
            !text.contains("<QSL_RCVD:"),
            "must not masquerade as a paper QSL"
        );
        let back = &parse_adif(&text)[0];
        assert!(back.qsl_rcvd.qrz && back.confirmed && !back.award_confirmed);
    }

    #[test]
    fn award_confirmation_round_trips() {
        // An award-confirmed (LoTW/paper) record re-emits a LoTW field and
        // parses back award-eligible; an eQSL-only one round-trips as eQSL.
        let mut r = rec("W9XYZ", "20m", 1_700_000_000);
        r.confirmed = true;
        r.award_confirmed = true;
        let mut lb = Logbook::new();
        lb.add(r);
        let text = lb.adif();
        assert!(text.contains("<LOTW_QSL_RCVD:1>Y"));
        let back = parse_adif(&text);
        assert!(back[0].confirmed && back[0].award_confirmed);

        // eQSL-only record → emits eQSL → round-trips confirmed but not award.
        let mut e = rec("K2DEF", "40m", 1_700_003_600);
        e.confirmed = true; // award_confirmed stays false
        let mut lb2 = Logbook::new();
        lb2.add(e);
        let t2 = lb2.adif();
        assert!(t2.contains("<EQSL_QSL_RCVD:1>Y"));
        let b2 = parse_adif(&t2);
        assert!(b2[0].confirmed && !b2[0].award_confirmed);
    }

    #[test]
    fn country_round_trips_through_adif() {
        // Parses COUNTRY; serialize re-emits it; re-parse preserves.
        let recs =
            parse_adif("<EOH>\n<CALL:6>DL1XYZ<BAND:3>20m<MODE:3>FT8<COUNTRY:7>Germany<EOR>\n");
        assert_eq!(recs[0].country.as_deref(), Some("Germany"));
        let mut lb = Logbook::new();
        lb.add(recs[0].clone());
        let text = lb.adif();
        assert!(
            text.contains("<COUNTRY:7>Germany"),
            "emits the country field"
        );
        assert_eq!(parse_adif(&text)[0].country.as_deref(), Some("Germany"));
        // No COUNTRY → no field emitted.
        let none = rec("K2DEF", "40m", 1_700_000_000);
        let mut lb2 = Logbook::new();
        lb2.add(none);
        assert!(!lb2.adif().contains("<COUNTRY"));
    }

    #[test]
    fn state_parses_uppercased_and_round_trips() {
        // Parse uppercases + trims; serialize re-emits <STATE>; re-parse preserves.
        let recs = parse_adif("<EOH>\n<CALL:5>W9XYZ<BAND:3>20m<MODE:3>FT8<STATE:2>ny<EOR>\n");
        assert_eq!(recs[0].state.as_deref(), Some("NY"));
        let mut lb = Logbook::new();
        lb.add(recs[0].clone());
        let text = lb.adif();
        assert!(text.contains("<STATE:2>NY"), "emits the state field");
        assert_eq!(parse_adif(&text)[0].state.as_deref(), Some("NY"));
        // No STATE → no field emitted, parses back None.
        let none = rec("K2DEF", "40m", 1_700_000_000);
        let mut lb2 = Logbook::new();
        lb2.add(none);
        assert!(!lb2.adif().contains("<STATE"));
    }

    #[test]
    fn adif_parser_is_panic_and_dos_safe() {
        // A2: a field length near usize::MAX must not overflow `i + len` (would panic in
        // debug / wrap into an infinite loop in release). Must simply terminate.
        let overflow = "<CALL:4>TEST<NOTE:18446744073709551615>x<EOR>";
        let _ = parse_adif(overflow);

        // A1: a multibyte char straddling a fixed TIME_ON byte offset must not panic.
        // "0é12345" is 8 bytes; the old t[0..2] slice cut through 'é' → panic.
        let multibyte = "<CALL:4>TEST<QSO_DATE:8>20240704<TIME_ON:8>0é12345<EOR>";
        let recs = parse_adif(multibyte);
        assert_eq!(recs.len(), 1);
        assert_eq!(recs[0].call, "TEST");

        // A1b: the same multibyte guard on the OFF pair — TIME_OFF/QSO_DATE_OFF parse the
        // same fixed offsets and are fed by the same untrusted inlets (file import, LoTW/
        // eQSL/QRZ merges, and a WSJT-X LoggedADIF datagram inside the radio loop).
        let off_time = "<CALL:4>TEST<QSO_DATE:8>20240704<TIME_ON:6>131500<TIME_OFF:7>1é3456<EOR>";
        let recs = parse_adif(off_time);
        assert_eq!(recs.len(), 1);
        let off_date = "<CALL:4>TEST<QSO_DATE:8>20240704<TIME_ON:6>131500\
                        <TIME_OFF:6>131622<QSO_DATE_OFF:9>202é0701<EOR>";
        let recs = parse_adif(off_date);
        assert_eq!(recs.len(), 1);

        // Regression: a normal record still parses cleanly.
        let ok = "<CALL:6>KD9TAW<QSO_DATE:8>20240704<TIME_ON:6>131500<BAND:3>20M<MODE:3>FT8<EOR>";
        let recs = parse_adif(ok);
        assert_eq!(recs.len(), 1);
        assert_eq!(recs[0].call, "KD9TAW");
    }

    #[test]
    fn adif_parser_survives_arbitrary_field_soup() {
        // Deterministic pseudo-fuzz (xorshift, fixed seed — reproducible, no dependency):
        // ADIF-shaped records whose values mix digits, multibyte chars and lying length
        // prefixes. A lying prefix hands later fields bytes from the middle of earlier
        // ones — exactly how a fixed-offset field picks up arbitrary UTF-8. Every parse
        // must degrade, never panic: this input is reachable from a hand-edited file or
        // an inbound LoggedADIF datagram.
        let mut s = 0x243F_6A88_85A3_08D3u64;
        let mut rng = move |m: usize| -> usize {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            (s % m as u64) as usize
        };
        const CHARS: [&str; 12] = ["0", "1", "9", "é", "°", "☃", "z", "-", ".", " ", "<", ">"];
        const FIELDS: [&str; 9] = [
            "CALL",
            "QSO_DATE",
            "TIME_ON",
            "TIME_OFF",
            "QSO_DATE_OFF",
            "MODE",
            "BAND",
            "GRIDSQUARE",
            "FREQ",
        ];
        for _ in 0..2000 {
            let mut rec = String::new();
            for _ in 0..1 + rng(6) {
                let name = FIELDS[rng(FIELDS.len())];
                let mut val = String::new();
                for _ in 0..rng(12) {
                    val.push_str(CHARS[rng(CHARS.len())]);
                }
                let lie = (val.len() + rng(5)).saturating_sub(2);
                rec.push_str(&format!("<{name}:{lie}>{val}"));
            }
            rec.push_str("<EOR>");
            let _ = parse_adif(&rec);
        }
    }

    #[test]
    fn credit_fields_parse_and_round_trip() {
        // CREDIT_GRANTED with :source annotations → award codes only, normalized.
        let adif = "<EOH>\n<CALL:5>K2DEF<BAND:3>20m<MODE:3>FT8<LOTW_QSL_RCVD:1>Y\
                    <CREDIT_GRANTED:23>DXCC:lotw,WAS:card&lotw<CREDIT_SUBMITTED:4>IOTA<EOR>\n";
        let recs = parse_adif(adif);
        assert_eq!(
            recs[0].credit_granted,
            vec!["DXCC".to_string(), "WAS".to_string()]
        );
        assert_eq!(recs[0].credit_submitted, vec!["IOTA".to_string()]);
        // round-trips through serialize → parse.
        let mut lb = Logbook::new();
        lb.add(recs[0].clone());
        let back = parse_adif(&lb.adif());
        assert_eq!(
            back[0].credit_granted,
            vec!["DXCC".to_string(), "WAS".to_string()]
        );
        assert_eq!(back[0].credit_submitted, vec!["IOTA".to_string()]);
    }

    #[test]
    fn merge_report_upgrades_existing_qso_and_flags_orphan() {
        // The regression "clean sync" fixes: a report confirming an ALREADY-logged
        // QSO must upgrade it (plain dedup-import would skip and lose it).
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000)); // logged, unconfirmed
        assert!(!lb.records()[0].award_confirmed);

        let (y, mo, d, ..) = datetime_utc(1_700_000_000);
        let date = format!("{y:04}{mo:02}{d:02}");
        // Report: confirms W1AW (submode differs MFSK→Digital) + DXCC credit, plus
        // a confirmation for a never-logged call.
        let report = format!(
            "<EOH>\n<CALL:4>W1AW<BAND:3>20m<MODE:4>MFSK<QSO_DATE:8>{date}<LOTW_QSL_RCVD:1>Y\
             <CREDIT_GRANTED:4>DXCC<EOR>\n\
             <CALL:5>K9ZZZ<BAND:3>40m<MODE:2>CW<QSO_DATE:8>{date}<LOTW_QSL_RCVD:1>Y<EOR>\n"
        );
        let s = lb.merge_report(&report);
        assert_eq!(s.newly_confirmed, 1);
        assert_eq!(s.newly_credited, 1);
        assert!(lb.records()[0].award_confirmed);
        assert_eq!(lb.records()[0].credit_granted, vec!["DXCC".to_string()]);
        assert_eq!(s.orphans.len(), 1, "K9ZZZ has no logged QSO");
        assert!(s.orphans[0].reason.contains("K9ZZZ"));
    }

    /// #180 — A LoTW CONFIRMATION MUST NOT BE RECORDED AS A PAPER CARD.
    ///
    /// A real LoTW status report carries a plain `<QSL_RCVD:1>Y`, not `LOTW_QSL_RCVD` — the
    /// project's own fixture says so (`crate::lotw` REPORT_HEADER). Parsed by field name
    /// alone that lands in [`QslRcvd::card`], so the badge showed a paper card the operator
    /// never received and an ADIF export carried that false claim into every other logger.
    ///
    /// ⚠️ THE WHOLE DIFFICULTY IS THAT THE FIELD NAME IS NOT THE ANSWER. `QSL_RCVD` in a
    /// hand-imported THIRD-PARTY ADIF genuinely IS a paper card, so this must never become a
    /// global remap. The channel is keyed off the FETCH SOURCE — the LoTW status banner the
    /// report itself begins with — and both halves are pinned here, because a fix that only
    /// showed the LoTW half would silently relabel every card an operator ever imported.
    ///
    /// Award credit is unaffected either way (card and LoTW are both award-grade); the only
    /// thing at stake is telling the operator the truth about how a QSO was confirmed.
    #[test]
    fn a_lotw_report_confirms_via_lotw_and_a_third_party_adif_still_means_a_card() {
        let (y, mo, d, ..) = datetime_utc(1_700_000_000);
        let date = format!("{y:04}{mo:02}{d:02}");
        let row = format!(
            "<CALL:4>W1AW<BAND:3>20m<MODE:9>TempoFast<QSO_DATE:8>{date}<QSL_RCVD:1>Y<EOR>\n"
        );

        // A LoTW STATUS REPORT — the banner is what names the channel, exactly as
        // `lotw::is_lotw_adif` (and Cloudlog) identify one.
        let report = format!(
            "ARRL Logbook of the World Status Report\n\
             <PROGRAMID:4>LoTW\n\
             <APP_LoTW_LASTQSL:19>2026-03-01 12:34:56\n\
             <APP_LoTW_NUMREC:1>1\n\
             <eoh>\n{row}"
        );
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let s = lb.merge_report(&report);
        assert_eq!(s.newly_confirmed, 1, "the QSO is confirmed either way");
        let r = &lb.records()[0];
        assert!(r.qsl_rcvd.lotw, "a LoTW report confirms via LoTW");
        assert!(
            !r.qsl_rcvd.card,
            "and NOT as a paper card the operator never received"
        );
        assert!(r.award_confirmed, "LoTW is award-grade, as a card is");
        // …and the export must not carry the false claim onward.
        let out = lb.adif();
        assert!(
            out.contains("<LOTW_QSL_RCVD:1>Y"),
            "exported as LoTW: {out}"
        );
        assert!(
            !out.contains("<QSL_RCVD:1>Y"),
            "no fabricated paper card in the export: {out}"
        );

        // THE CONTROL, and it is the half that must not break: the SAME field in a
        // hand-imported third-party ADIF (no LoTW banner) is a genuine card.
        let third_party = format!("<EOH>\n{row}");
        let mut lb2 = Logbook::new();
        lb2.add(rec("W1AW", "20m", 1_700_000_000));
        let s2 = lb2.merge_report(&third_party);
        assert_eq!(s2.newly_confirmed, 1);
        let r2 = &lb2.records()[0];
        assert!(r2.qsl_rcvd.card, "a plain ADIF's QSL_RCVD is still a card");
        assert!(!r2.qsl_rcvd.lotw, "and is NOT relabelled as LoTW");

        // Same control on the IMPORT path (a hand-imported log, not a fetch).
        let mut lb3 = Logbook::new();
        lb3.import_adif(&third_party);
        assert!(lb3.records()[0].qsl_rcvd.card);
        assert!(!lb3.records()[0].qsl_rcvd.lotw);
    }

    /// A report's rows as its merge reads them ([`report_rows`]): a LoTW report's bare `QSL_RCVD`
    /// is LoTW's confirmation, a third-party file's is still a card, and the merge reads exactly
    /// these rows. A check of a download against the log reads them here, so it can never
    /// disagree with the merge about which channel a row confirms.
    #[test]
    fn a_report_reads_as_its_merge_reads_it() {
        let (y, mo, d, ..) = datetime_utc(1_700_000_000);
        let row = format!(
            "<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>{y:04}{mo:02}{d:02}<QSL_RCVD:1>Y\
             <CREDIT_GRANTED:4>DXCC<EOR>\n"
        );
        let report = format!(
            "ARRL Logbook of the World Status Report\n<PROGRAMID:4>LoTW\n<eoh>\n{row}\
             <APP_LoTW_EOF>\n"
        );
        let third_party = format!("<EOH>\n{row}");
        let rows = report_rows(&report);
        assert_eq!(rows.len(), 1);
        assert_eq!(
            rows[0].qsl_rcvd,
            QslRcvd {
                lotw: true,
                ..QslRcvd::default()
            },
            "LoTW's own channel, not a card"
        );
        assert_eq!(
            report_rows(&third_party)[0].qsl_rcvd,
            QslRcvd {
                card: true,
                ..QslRcvd::default()
            },
            "a third-party file's QSL_RCVD is a card"
        );
        for text in [&report, &third_party] {
            let mut merged = Logbook::new();
            merged.add(rec("W1AW", "20m", 1_700_000_000));
            // The same contact, its id included, merged with the rows read here.
            let mut by_rows = vec![QsoRecord::clone(&merged.records()[0])];
            merged.merge_report(text);
            crate::reconcile::reconcile(&mut by_rows, &report_rows(text));
            assert_eq!(*merged.records()[0], by_rows[0], "{text}");
        }
    }

    /// eQSL's InBox as its download reads: the banner, then `rows`.
    fn eqsl_inbox(rows: &[String]) -> String {
        format!(
            "Received eQSLs for K2DEF\n<PROGRAMID:21>eQSL.cc DownloadInBox\n<ADIF_Ver:5>3.1.6\n\
             <EOH>\n{}",
            rows.concat()
        )
    }

    /// One card of eQSL's InBox from `call`, for the contact `rec(call, "20m", 1_700_000_000)`
    /// makes, with `more`: the fields eQSL's DownloadInBox spec lists, in its order, the sender's
    /// `QSL_SENT` ("always Y") and `QSL_SENT_VIA` ("always E") among them.
    fn inbox_card(call: &str, more: &str) -> String {
        let (y, mo, d, h, mi, _) = datetime_utc(1_700_000_000);
        format!(
            "<CALL:{}>{call}<QSO_DATE:8>{y:04}{mo:02}{d:02}<TIME_ON:4>{h:02}{mi:02}<BAND:3>20M\
             <MODE:3>FT8<RST_SENT:3>-10<RST_RCVD:0><QSL_SENT:1>Y<QSL_SENT_VIA:1>E{more}\
             <EQSL_QSL_RCVD:1>Y<EQSL_QSLRDATE:8>{y:04}{mo:02}{d:02}<EOR>\n",
            call.len()
        )
    }

    /// ★ A card from eQSL's InBox confirms the contact and leaves the operator's own QSL mark
    /// alone. Its `QSL_SENT`/`QSL_SENT_VIA` describe the station that sent the card, and the merge
    /// took them for the operator's: every contact a sync matched showed "QSL sent, electronic"
    /// whether the operator sent anything or not, and its export told every other logger so.
    #[test]
    fn an_eqsl_card_brings_its_confirmation_and_not_the_senders_sent_mark() {
        let inbox = eqsl_inbox(&[inbox_card("W1AW", "<APP_EQSL_AG:1>Y")]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let s = lb.merge_report(&inbox);
        assert_eq!(s.newly_confirmed_any, 1, "premise: the card confirms it");
        let r = &lb.records()[0];
        assert!(r.qsl_rcvd.eqsl && r.confirmed && !r.award_confirmed);
        assert_eq!(
            r.qsl_sent,
            QslSent::default(),
            "the operator sent nothing: {:?}",
            r.qsl_sent
        );
        let out = lb.adif();
        assert!(
            !out.contains("<QSL_SENT"),
            "nor does the export say so: {out}"
        );
        assert_eq!(
            report_rows(&inbox)[0].qsl_sent,
            QslSent::default(),
            "Check confirmations reads the rows the merge reads"
        );

        // Controls. A mark the operator made stays as it was.
        let mut marked = Logbook::new();
        let mut card_sent = rec("W1AW", "20m", 1_700_000_000);
        card_sent.qsl_sent = QslSent {
            sent: true,
            via: Some(QslVia::Bureau),
            ..QslSent::default()
        };
        marked.add(card_sent.clone());
        marked.merge_report(&inbox);
        assert_eq!(marked.records()[0].qsl_sent, card_sent.qsl_sent);
        // The same row in a file that is not eQSL's InBox is that file's own sent mark, as a
        // third-party ADIF's QSL_RCVD stays a card.
        let third_party = format!("<EOH>\n{}", inbox_card("W1AW", ""));
        let mut other = Logbook::new();
        other.add(rec("W1AW", "20m", 1_700_000_000));
        other.merge_report(&third_party);
        assert!(other.records()[0].qsl_sent.sent);
    }

    /// ★ Import of eQSL's InBox, downloaded by hand at eqsl.cc, reads it as Sync eQSL does: a card
    /// confirms the contact it pairs with, brings none of its sender's sent mark, and adds no
    /// contact. Read as a log, a card timed by its sender missed its contact's second and came in
    /// as a second contact carrying the sender's mark, and a card for a contact the log lacks came
    /// in as a QSO the operator never logged.
    #[test]
    fn importing_an_eqsl_inbox_confirms_contacts_and_adds_none() {
        let inbox = eqsl_inbox(&[inbox_card("W1AW", ""), inbox_card("K9ZZZ", "")]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let (added, skipped, merged) = lb.import_adif(&inbox);
        assert_eq!(
            (added.len(), skipped, merged, lb.records().len()),
            (0, 1, 1, 1),
            "{added:?}"
        );
        let r = &lb.records()[0];
        assert!(
            r.qsl_rcvd.eqsl && r.confirmed && !r.award_confirmed,
            "{r:?}"
        );
        assert_eq!(r.qsl_sent, QslSent::default(), "the operator sent nothing");
        assert_eq!(
            lb.import_adif(&inbox),
            (Vec::new(), 1, 0),
            "the same file again changes nothing"
        );

        // Control: another program's ADIF holding the same rows is a log, and imports as one:
        // each row a contact of that log, its sent mark that log's own.
        let other = format!(
            "Exported by another logger\n<PROGRAMID:6>Log4OM<EOH>\n{}{}",
            inbox_card("W1AW", ""),
            inbox_card("K9ZZZ", "")
        );
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let (added, skipped, _) = lb.import_adif(&other);
        assert_eq!((added.len(), skipped), (2, 0), "{added:?}");
        assert!(added.iter().all(|r| r.qsl_sent.sent), "{added:?}");
    }

    /// "Import new only" of an InBox leaves every contact exactly as it is: it adds none, so it
    /// writes nothing, and counts the cards that pair.
    #[test]
    fn importing_an_eqsl_inbox_new_only_changes_nothing() {
        let inbox = eqsl_inbox(&[inbox_card("W1AW", ""), inbox_card("K9ZZZ", "")]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let before = lb.records()[0].clone();
        assert_eq!(lb.import_adif_new_only(&inbox), (Vec::new(), 1, 0));
        assert_eq!(lb.records().len(), 1);
        assert_eq!(lb.records()[0], before);
    }

    /// ★ THE SENT MARK A CARD LEFT IS LISTED, AND NO OTHER ([`crate::eqsl::holds_card_sent_mark`]).
    /// Until an InBox row stopped bringing its sender's mark, the merge took it whole onto each
    /// contact a card matched that held no mark: read here as every InBox was read then, the same
    /// rows under another program's header. Of six contacts on that log only W1AW is listed.
    /// K1BUR's bureau mark and K1DAT's electronic one are the operator's, set in Nexus before the
    /// cards came; K1NOC took the mark from a card eQSL holds no received date for, which
    /// confirmed nothing then, so it holds no eQSL card; K1CRD's card came after the fix and
    /// brought no mark; the operator cleared K1CLR's. W1AW's mark is exactly what the copy wrote,
    /// by value, and the log as Nexus saves it reads back with the same one listed.
    #[test]
    fn only_the_sent_mark_an_eqsl_card_left_is_listed() {
        use crate::eqsl::{holds_card_sent_mark, CARD_SENT_MARK};
        let at = 1_700_000_000;
        let calls = ["W1AW", "K1BUR", "K1NOC", "K1CRD", "K1DAT", "K1CLR"];
        let mut lb = Logbook::new();
        for call in calls {
            lb.add(rec(call, "20m", at));
        }
        let index =
            |lb: &Logbook, call: &str| lb.records().iter().position(|r| r.call == call).unwrap();
        assert!(lb.mark_qsl_sent(index(&lb, "K1BUR"), Some(QslVia::Bureau), at));
        assert!(lb.mark_qsl_sent(index(&lb, "K1DAT"), Some(QslVia::Electronic), at));
        let (y, mo, d, h, mi, _) = datetime_utc(at);
        let undated_card = format!(
            "<CALL:5>K1NOC<QSO_DATE:8>{y:04}{mo:02}{d:02}<TIME_ON:4>{h:02}{mi:02}<BAND:3>20M\
             <MODE:3>FT8<RST_SENT:3>-10<RST_RCVD:0><QSL_SENT:1>Y<QSL_SENT_VIA:1>E<EOR>\n"
        );
        let as_read_then = format!(
            "<EOH>\n{}{}{undated_card}{}{}",
            inbox_card("W1AW", ""),
            inbox_card("K1BUR", ""),
            inbox_card("K1DAT", ""),
            inbox_card("K1CLR", ""),
        );
        lb.merge_report(&as_read_then);
        lb.merge_report(&eqsl_inbox(&[inbox_card("K1CRD", "")]));
        assert!(lb.mark_qsl_sent(index(&lb, "K1CLR"), None, at + 60));
        let mark = |sent, via, date_unix, cleared_unix| QslSent {
            sent,
            via,
            date_unix,
            cleared_unix,
        };
        let held = calls.map(|call| {
            let r = &lb.records()[index(&lb, call)];
            (r.qsl_rcvd.eqsl, r.qsl_sent)
        });
        assert_eq!(
            held,
            [
                (true, CARD_SENT_MARK),
                (true, mark(true, Some(QslVia::Bureau), Some(at), None)),
                (false, CARD_SENT_MARK),
                (true, QslSent::default()),
                (true, mark(true, Some(QslVia::Electronic), Some(at), None)),
                (true, mark(false, None, None, Some(at + 60))),
            ],
            "premise: each contact's eQSL card and sent mark, the copy's as it wrote it"
        );
        let listed = |records: &[QsoRecord]| -> Vec<String> {
            records
                .iter()
                .filter(|r| holds_card_sent_mark(r))
                .map(|r| r.call.clone())
                .collect()
        };
        let now: Vec<QsoRecord> = lb.records().iter().map(|r| QsoRecord::clone(r)).collect();
        assert_eq!(listed(&now), ["W1AW"]);
        assert_eq!(
            listed(&parse_adif(&lb.adif())),
            ["W1AW"],
            "and so from the log as Nexus saves it"
        );
    }

    /// One extra field of `r`, owned: what the eQSL upload-mark tests compare.
    fn extra_of(r: &QsoRecord, name: &str) -> Option<String> {
        extra_field(r, name).map(str::to_string)
    }

    /// ★ An export says which contacts went to eQSL, in the fields every logger reads:
    /// `EQSL_QSL_SENT` "Y" and `EQSL_QSLSDATE`, the day of the upload eQSL took or already held.
    /// Never "N", which ADIF defines as "do not upload": a contact never sent, refused, or not yet
    /// answered says nothing. A contact carrying its own (imported from another logger) writes
    /// each once, as it carries them, and a mark with no date writes no date. Both the operator's
    /// file copy (`log.adi`, the exports) and the one sent to a service; never the operator's own
    /// copy, which holds the stamp itself (`a_records_own_copy_round_trips_with_its_eqsl_stamp`).
    #[test]
    fn an_export_says_which_contacts_went_to_eqsl() {
        let stamp = |outcome, when_unix, detail| {
            Some(UploadStatus {
                outcome,
                when_unix,
                detail,
            })
        };
        let (y, mo, d, ..) = datetime_utc(1_700_100_000);
        let day = format!("{y:04}{mo:02}{d:02}");
        // What one contact's export says of eQSL: each field's count, and its value read back.
        let said = |upload: Option<UploadStatus>, own: &[(&str, &str)]| {
            let mut r = rec("W1AW", "20m", 1_700_000_000);
            r.upload.eqsl = upload;
            r.extra = own
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect();
            [adif_record_own_file(&r), adif_record(&r)].map(|out| {
                let back = &parse_adif(&out)[0];
                (
                    out.matches("<EQSL_QSL_SENT:").count(),
                    extra_of(back, "EQSL_QSL_SENT"),
                    out.matches("<EQSL_QSLSDATE:").count(),
                    extra_of(back, "EQSL_QSLSDATE"),
                )
            })
        };
        let sent = (1, Some("Y".to_string()), 1, Some(day.clone()));
        for outcome in [UploadOutcome::Accepted, UploadOutcome::Duplicate] {
            assert_eq!(
                said(stamp(outcome, 1_700_100_000, None), &[]),
                [sent.clone(), sent.clone()],
                "{outcome:?}"
            );
        }
        let nothing = (0, None, 0, None);
        for upload in [
            None,
            stamp(
                UploadOutcome::Rejected,
                1_700_100_000,
                Some(UploadDetail::RecordRefused),
            ),
            stamp(
                UploadOutcome::AuthFail,
                1_700_100_000,
                Some(UploadDetail::Credentials),
            ),
            stamp(UploadOutcome::Pending, 1_700_100_000, None),
        ] {
            assert_eq!(
                said(upload.clone(), &[]),
                [nothing.clone(), nothing.clone()],
                "{upload:?}"
            );
        }
        let undated = (1, Some("Y".to_string()), 0, None);
        assert_eq!(
            said(
                stamp(
                    UploadOutcome::Accepted,
                    0,
                    Some(UploadDetail::OperatorDeclared)
                ),
                &[]
            ),
            [undated.clone(), undated]
        );
        let own = (1, Some("Y".to_string()), 1, Some("20200101".to_string()));
        assert_eq!(
            said(
                stamp(UploadOutcome::Accepted, 1_700_100_000, None),
                &[("EQSL_QSLSDATE", "20200101"), ("EQSL_QSL_SENT", "Y")]
            ),
            [own.clone(), own.clone()]
        );
        // A date of its own and no mark: the mark is written, the date only once, its own.
        assert_eq!(
            said(
                stamp(UploadOutcome::Accepted, 1_700_100_000, None),
                &[("EQSL_QSLSDATE", "20200101")]
            ),
            [own.clone(), own]
        );
    }

    /// ★ The operator's own copy of a record ([`Audience::OwnLog`]: the store's round trips and the
    /// edit history's snapshots) carries Nexus's eQSL stamp alone, never the `EQSL_QSL_SENT` and
    /// `EQSL_QSLSDATE` an export derives from it: read back, they would be fields of the record's
    /// own, and the record would not be the one it was. A record with an accepted eQSL stamp reads
    /// back from its own copy exactly as it was.
    #[test]
    fn a_records_own_copy_round_trips_with_its_eqsl_stamp() {
        let mut r = rec("W1AW", "20m", 1_700_000_000);
        r.upload.eqsl = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1_700_100_000,
            detail: None,
        });
        let own = adif_record_own_log(&r);
        assert!(!own.contains("<EQSL_QSL_SENT:"), "{own}");
        let back = parse_adif(&(adif_header() + &own))[0].clone();
        assert_eq!(back.extra, r.extra);
        assert_eq!(back.upload.eqsl, r.upload.eqsl);
    }

    /// ★ Another logger's file saying a contact went to eQSL (`EQSL_QSL_SENT` "Y") reads as an
    /// upload already made, as `LOTW_QSL_SENT` does for LoTW: the catch-up and the "never uploaded
    /// to eQSL" diagnostic pass it by, so moving a log from another program does not send it to
    /// eQSL again. Its "N" ("do not upload") and a contact with no mark are owed, as before. The
    /// fields stay as that file wrote them and round-trip once each, and the mark is no upload
    /// Nexus made, so it dates no last eQSL upload.
    #[test]
    fn another_loggers_eqsl_sent_mark_reads_as_an_upload_made() {
        let file = "<EOH>\n\
            <CALL:5>W1ABC<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<TIME_ON:6>120000\
            <EQSL_QSL_SENT:1>Y<EQSL_QSLSDATE:8>20240102<EOR>\n\
            <CALL:5>W1XYZ<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<TIME_ON:6>130000\
            <EQSL_QSL_SENT:1>N<EOR>\n\
            <CALL:5>K1DEF<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<TIME_ON:6>140000<EOR>\n";
        let declared = Some(UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 0,
            detail: Some(UploadDetail::OperatorDeclared),
        });
        let eqsl = |lb: &Logbook| -> Vec<Option<UploadStatus>> {
            lb.records().iter().map(|r| r.upload.eqsl.clone()).collect()
        };
        let mut lb = Logbook::new();
        lb.import_adif(file);
        assert_eq!(eqsl(&lb), [declared.clone(), None, None]);
        assert_eq!(lb.upload_health().eqsl.last_success_unix, None);
        let out = lb.adif();
        assert_eq!(
            (
                out.matches("<EQSL_QSL_SENT:1>Y").count(),
                out.matches("<EQSL_QSL_SENT:1>N").count(),
                out.matches("<EQSL_QSLSDATE:").count(),
                out.matches("<EQSL_QSLSDATE:8>20240102").count()
            ),
            (1, 1, 1, 1),
            "{out}"
        );
        let mut again = Logbook::new();
        again.import_adif(&out);
        assert_eq!(eqsl(&again), [declared, None, None]);
        assert_eq!(again.adif(), out, "and it round-trips as it was");
    }

    /// ★ A callsign correction takes an imported `EQSL_QSL_SENT` "Y" and its date with the upload
    /// stamps it clears, as it takes `LOTW_QSL_SENT`: left in the record, the next read of its ADIF
    /// would mark the corrected contact uploaded to eQSL again, and it would never be sent under
    /// its right call. Whether the edit carries the record's fields or none.
    #[test]
    fn a_call_correction_takes_an_imported_eqsl_sent_mark_with_it() {
        for carried in [true, false] {
            let mut lb = Logbook::new();
            lb.import_adif(
                "<EOH>\n<CALL:4>W1AX<QSO_DATE:8>20260101<TIME_ON:6>120000<BAND:3>20m<MODE:3>FT8\
                 <EQSL_QSL_SENT:1>Y<EQSL_QSLSDATE:8>20260102<EOR>\n",
            );
            assert!(
                lb.records()[0].upload.eqsl.is_some(),
                "premise: imported as sent"
            );
            let mut fixed = lb.records()[0].as_ref().clone();
            fixed.call = "W1AW".into();
            if !carried {
                fixed.extra = Vec::new();
            }
            assert!(lb.update_record(0, fixed));
            let back = parse_adif(&(adif_header() + &adif_record_own_log(&lb.records()[0])));
            assert_eq!(
                (
                    lb.records()[0].upload.eqsl.clone(),
                    back[0].upload.eqsl.clone(),
                    extra_of(&back[0], "EQSL_QSLSDATE")
                ),
                (None, None, None),
                "the edit carried the record's fields: {carried}"
            );
        }
    }

    /// The sender's message and grid a card brings to the contact it confirms, as the log keeps them.
    fn message_and_grid(r: &QsoRecord) -> (Option<String>, Option<String>) {
        (
            extra_field(r, "APP_NEXUS_EQSL_QSLMSG").map(str::to_string),
            r.grid.clone(),
        )
    }

    /// ★ A card brings the sender's message and, to a contact with none, the sender's grid: kept
    /// in the contact's own fields, under ADIF's names, and written out with it. A grid that is no
    /// Maidenhead locator fills nothing.
    #[test]
    fn an_eqsl_card_brings_its_message_and_grid() {
        let inbox = eqsl_inbox(&[
            inbox_card("W1AW", "<QSLMSG:10>TNX QSO 73<GRIDSQUARE:6>FN31pr"),
            inbox_card("K2XYZ", "<GRIDSQUARE:4>JJJJ"),
        ]);
        let mut lb = Logbook::new();
        for call in ["W1AW", "K2XYZ"] {
            let mut r = rec(call, "20m", 1_700_000_000);
            r.grid = None;
            lb.add(r);
        }
        lb.merge_report(&inbox);
        assert_eq!(
            message_and_grid(&lb.records()[0]),
            (Some("TNX QSO 73".into()), Some("FN31pr".into()))
        );
        assert_eq!(message_and_grid(&lb.records()[1]), (None, None));
        let out = adif_record(&lb.records()[0]);
        for field in [
            "<APP_NEXUS_EQSL_QSLMSG:10>TNX QSO 73",
            "<GRIDSQUARE:6>FN31pr",
        ] {
            assert!(out.contains(field), "{field} in {out}");
        }
        assert_eq!(
            message_and_grid(&report_rows(&inbox)[0]).0,
            message_and_grid(&lb.records()[0]).0,
            "Check confirmations reads the rows the merge reads"
        );
    }

    /// ★ The sender's message never becomes the operator's own. eQSL sends it as `QSLMSG`, or as
    /// `QSLMSG_INTL` when it has international characters, and ADIF gives `QSLMSG` to "a message
    /// for the contacted station's operator": the operator's message for the card THEY send. Kept
    /// under that name, an export would hand it to every logger as the operator's words, and a
    /// re-upload would print it on the operator's own eQSL. It is kept as eQSL's own field
    /// ([`crate::eqsl::MESSAGE`]). Another program's `QSLMSG` stays its own.
    #[test]
    fn the_senders_message_never_becomes_the_operators_qslmsg() {
        let intl = "Grüße aus Köln, 73";
        let inbox = eqsl_inbox(&[inbox_card(
            "W1AW",
            &format!("<QSLMSG_INTL:{}>{intl}", intl.len()),
        )]);
        let row = &report_rows(&inbox)[0];
        assert_eq!(
            (
                extra_field(row, "APP_NEXUS_EQSL_QSLMSG"),
                extra_field(row, "QSLMSG"),
                extra_field(row, "QSLMSG_INTL")
            ),
            (Some(intl), None, None)
        );
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        lb.merge_report(&inbox);
        let out = adif_record(&lb.records()[0]);
        assert!(
            !out.contains("<QSLMSG:") && !out.contains("<QSLMSG_INTL:"),
            "{out}"
        );
        assert!(
            out.contains(&format!("<APP_NEXUS_EQSL_QSLMSG:{}>{intl}", intl.len())),
            "{out}"
        );

        // Control: in a file that is not eQSL's InBox, `QSLMSG` is that file's own message.
        let third_party = format!("<EOH>\n{}", inbox_card("W1AW", "<QSLMSG:3>TNX"));
        let row = &report_rows(&third_party)[0];
        assert_eq!(
            (
                extra_field(row, "QSLMSG"),
                extra_field(row, "APP_NEXUS_EQSL_QSLMSG")
            ),
            (Some("TNX"), None)
        );
    }

    /// ★ What a card brings is set where the contact has none, and what the contact holds stays:
    /// a later card, or the same InBox read again, never rewrites the message or a grid the
    /// contact has.
    #[test]
    fn a_later_card_rewrites_no_message_or_grid() {
        let (y, mo, d, _, _, _) = datetime_utc(1_700_000_000);
        let date = format!("{y:04}{mo:02}{d:02}");
        let first = eqsl_inbox(&[inbox_card("W1AW", "<QSLMSG:5>FIRST<GRIDSQUARE:4>FN31")]);
        let (_, _, _, h2, mi2, _) = datetime_utc(1_700_000_060);
        let later = eqsl_inbox(&[format!(
            "<CALL:4>W1AW<QSO_DATE:8>{date}<TIME_ON:4>{h2:02}{mi2:02}<BAND:3>20M<MODE:3>FT8\
             <QSL_SENT:1>Y<QSL_SENT_VIA:1>E<QSLMSG:5>LATER<GRIDSQUARE:4>JN58\
             <EQSL_QSL_RCVD:1>Y<EQSL_QSLRDATE:8>20991231<EOR>\n"
        )]);
        let mut lb = Logbook::new();
        let mut held = rec("W1AW", "20m", 1_700_000_000);
        held.grid = None;
        lb.add(held);
        lb.merge_report(&first);
        let kept = (Some("FIRST".to_string()), Some("FN31".to_string()));
        assert_eq!(message_and_grid(&lb.records()[0]), kept, "premise");
        lb.merge_report(&later);
        assert_eq!(message_and_grid(&lb.records()[0]), kept);
    }

    /// ★ A callsign correction takes what a card said of itself with the confirmation it strips:
    /// the card was matched to the busted call, and its facts, left behind, would stand in for the
    /// right call's own card, which a merge sets only where the contact has none. Whether the edit
    /// carries the record's fields or none.
    #[test]
    fn a_call_correction_takes_the_cards_facts_with_its_confirmation() {
        let facts: Vec<(String, String)> = [
            ("APP_EQSL_AG", "Y"),
            ("APP_NEXUS_EQSL_QSLMSG", "WRONG CALL"),
            ("APP_OTHERLOG_KEEP", "kept"),
            ("EQSL_QSLRDATE", "20231115"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        for carried in [true, false] {
            let mut busted = rec("W1AX", "20m", 1_700_000_000);
            busted.qsl_rcvd.eqsl = true;
            busted.confirmed = true;
            busted.extra = facts.clone();
            let mut lb = Logbook::new();
            lb.add(busted);
            let mut fixed = lb.records()[0].as_ref().clone();
            fixed.call = "W1AW".into();
            if !carried {
                fixed.extra = Vec::new();
            }
            assert!(lb.update_record(0, fixed));
            assert_eq!(
                lb.records()[0].extra,
                [("APP_OTHERLOG_KEEP".to_string(), "kept".to_string())],
                "the edit carried the record's fields: {carried}"
            );
            lb.merge_report(&eqsl_inbox(&[inbox_card("W1AW", "<QSLMSG:5>RIGHT")]));
            assert_eq!(
                extra_field(&lb.records()[0], "APP_NEXUS_EQSL_QSLMSG"),
                Some("RIGHT")
            );
        }
    }

    /// ★ A card from an Authenticity-Guaranteed eQSL member keeps that mark (`APP_EQSL_AG:Y`) on
    /// the contact it confirms: CQ's WAZ credits such a card where the ARRL's awards credit no
    /// eQSL at all, and the merge used to drop it with the rest of the row. A card from a member
    /// who is not AG marks nothing, and the mark goes out in the export and comes back on a load.
    #[test]
    fn an_authenticity_guaranteed_eqsl_card_keeps_its_mark_on_the_contact() {
        let inbox = eqsl_inbox(&[
            inbox_card("W1AW", "<APP_EQSL_AG:1>Y"),
            inbox_card("K1ABC", ""),
        ]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        lb.add(rec("K1ABC", "20m", 1_700_000_000));
        let s = lb.merge_report(&inbox);
        assert_eq!(s.newly_confirmed_any, 2, "premise: both cards confirm");
        fn marked<R: std::borrow::Borrow<QsoRecord>>(records: &[R], call: &str) -> Option<bool> {
            records
                .iter()
                .map(|r| r.borrow())
                .find(|r| r.call == call)
                .map(|r| r.extra.iter().any(|(k, v)| k == "APP_EQSL_AG" && v == "Y"))
        }
        assert_eq!(
            (marked(lb.records(), "W1AW"), marked(lb.records(), "K1ABC")),
            (Some(true), Some(false))
        );
        let back = parse_adif(&lb.adif());
        assert_eq!(
            (marked(&back, "W1AW"), marked(&back, "K1ABC")),
            (Some(true), Some(false)),
            "and it survives the export"
        );
        // Control: the mark qualifies an eQSL card. A report row that confirms by another channel
        // and happens to carry it marks nothing.
        let card = format!(
            "<EOH>\n{}",
            inbox_card("W1AW", "<APP_EQSL_AG:1>Y").replace("<EQSL_QSL_RCVD:1>Y", "<QSL_RCVD:1>Y")
        );
        let mut other = Logbook::new();
        other.add(rec("W1AW", "20m", 1_700_000_000));
        let s = other.merge_report(&card);
        assert_eq!(s.newly_confirmed, 1, "premise: the card confirms it");
        assert_eq!(marked(other.records(), "W1AW"), Some(false));
    }

    /// ★ LoTW's report dates each confirmation in a bare `QSLRDATE` (the detail Nexus asks for),
    /// as it spells the confirmation itself a bare `QSL_RCVD`: LoTW's received date, which the
    /// contact keeps as `LOTW_QSLRDATE` — the "LoTW received" column. Never as `QSLRDATE`, which
    /// is a paper card's. It fills a date the contact lacks and never replaces one it holds.
    #[test]
    fn a_lotw_confirmation_brings_its_received_date() {
        let (y, mo, d, ..) = datetime_utc(1_700_000_000);
        let report = |calls: &[&str]| {
            let rows: String = calls
                .iter()
                .map(|c| {
                    format!(
                        "<CALL:{}>{c}<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>{y:04}{mo:02}{d:02}\
                         <QSL_RCVD:1>Y<QSLRDATE:8>20240315<EOR>\n",
                        c.len()
                    )
                })
                .collect();
            format!(
                "ARRL Logbook of the World Status Report\n<PROGRAMID:4>LoTW\n\
                 <APP_LoTW_NUMREC:1>{}\n<eoh>\n{rows}",
                calls.len()
            )
        };
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        // Held already: a LoTW date from an earlier sync, and a paper card's own date.
        let mut dated = rec("K1ABC", "20m", 1_700_000_000);
        set_extra(&mut dated, "LOTW_QSLRDATE", Some("20231201".into()));
        set_extra(&mut dated, "QSLRDATE", Some("20230101".into()));
        dated.qsl_rcvd.card = true;
        lb.add(dated);
        let s = lb.merge_report(&report(&["W1AW", "K1ABC"]));
        assert_eq!(s.matched, 2, "premise: both rows land");
        let of = |call: &str, tag: &str| {
            let r = lb.records().iter().find(|r| r.call == call).unwrap();
            extra_field(r, tag).map(str::to_string)
        };
        assert_eq!(of("W1AW", "LOTW_QSLRDATE").as_deref(), Some("20240315"));
        assert_eq!(of("W1AW", "QSLRDATE"), None, "no paper-card date from LoTW");
        assert_eq!(
            of("K1ABC", "LOTW_QSLRDATE").as_deref(),
            Some("20231201"),
            "a date held is not replaced"
        );
        assert_eq!(of("K1ABC", "QSLRDATE").as_deref(), Some("20230101"));
        // Control: in another program's file a bare `QSLRDATE` is a paper card's, and it does
        // not become LoTW's.
        let third_party = format!(
            "<EOH>\n<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>{y:04}{mo:02}{d:02}\
             <QSL_RCVD:1>Y<QSLRDATE:8>20240315<EOR>\n"
        );
        let mut other = Logbook::new();
        other.add(rec("W1AW", "20m", 1_700_000_000));
        assert_eq!(other.merge_report(&third_party).matched, 1);
        assert_eq!(extra_field(&other.records()[0], "LOTW_QSLRDATE"), None);
    }

    /// The same for eQSL: its InBox dates each card in `EQSL_QSLRDATE`, which the contact keeps —
    /// the "eQSL received" column — where it holds none.
    #[test]
    fn an_eqsl_card_brings_its_received_date() {
        let (y, mo, d, ..) = datetime_utc(1_700_000_000);
        let date = format!("{y:04}{mo:02}{d:02}");
        // W1AW's card also carries a LoTW date: a date goes with its own service's confirmation,
        // and this row confirms by eQSL alone.
        let inbox = eqsl_inbox(&[
            inbox_card("W1AW", "<LOTW_QSLRDATE:8>20240101"),
            inbox_card("K1ABC", ""),
        ]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let mut dated = rec("K1ABC", "20m", 1_700_000_000);
        set_extra(&mut dated, "EQSL_QSLRDATE", Some("20200202".into()));
        lb.add(dated);
        assert_eq!(
            lb.merge_report(&inbox).matched,
            2,
            "premise: both cards land"
        );
        let of = |call: &str| {
            let r = lb.records().iter().find(|r| r.call == call).unwrap();
            extra_field(r, "EQSL_QSLRDATE").map(str::to_string)
        };
        assert_eq!(of("W1AW"), Some(date));
        assert_eq!(
            of("K1ABC").as_deref(),
            Some("20200202"),
            "a date held is kept"
        );
        let w1aw = lb.records().iter().find(|r| r.call == "W1AW").unwrap();
        assert_eq!(
            extra_field(w1aw, "LOTW_QSLRDATE"),
            None,
            "no LoTW date without LoTW's confirmation"
        );
    }

    /// An InBox row without `EQSL_QSLRDATE` (eQSL sends it only when it stored the day the record
    /// arrived) leaves the contact without an eQSL date: the QSO date is no stand-in for it.
    #[test]
    fn an_eqsl_card_without_a_date_leaves_the_date_empty() {
        let undated = without_field(&inbox_card("W1AW", ""), "EQSL_QSLRDATE");
        assert!(!undated.contains("EQSL_QSLRDATE"), "premise: {undated}");
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let s = lb.merge_report(&eqsl_inbox(&[undated]));
        assert_eq!(s.newly_confirmed_any, 1, "premise: the card still confirms");
        assert!(lb.records()[0].qsl_rcvd.eqsl);
        assert_eq!(extra_field(&lb.records()[0], "EQSL_QSLRDATE"), None);
    }

    /// `row` without its `<TAG:n>value` field.
    fn without_field(row: &str, tag: &str) -> String {
        let open = format!("<{tag}:");
        let Some(at) = row.find(&open) else {
            return row.to_string();
        };
        let rest = &row[at + open.len()..];
        let close = rest.find('>').expect("a tag closes");
        let len: usize = rest[..close].parse().expect("a length");
        let end = at + open.len() + close + 1 + len;
        format!("{}{}", &row[..at], &row[end..])
    }

    /// ★ A listener's report in eQSL's InBox (`APP_EQSL_SWL`) is no QSO: it neither confirms a
    /// contact nor names one the log lacks. Nexus's InBox request does not filter them out, and
    /// they read as cards: one confirmed a contact with the same call, and one from a listener's
    /// call came back as a confirmation of a QSO missing from the log.
    #[test]
    fn an_eqsl_listener_report_is_no_qso() {
        let listened = eqsl_inbox(&[
            inbox_card("W1AW", "<APP_EQSL_SWL:1>Y"),
            inbox_card("ONL4567", "<APP_EQSL_SWL:1>Y"),
        ]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let s = lb.merge_report(&listened);
        assert_eq!(
            (s.matched, s.newly_confirmed_any, s.orphans.len()),
            (0, 0, 0),
            "{s:?}"
        );
        assert!(!lb.records()[0].confirmed);
        assert!(report_rows(&listened).is_empty(), "nor are they checked");

        // Control: the same two rows from hams are a card and a QSO the log lacks.
        let worked = eqsl_inbox(&[inbox_card("W1AW", ""), inbox_card("ONL4567", "")]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let s = lb.merge_report(&worked);
        assert_eq!(
            (s.matched, s.newly_confirmed_any, s.orphans.len()),
            (1, 1, 1)
        );
    }

    /// ★ An older eQSL card confirms its contact. eQSL's DownloadInBox spec sends `EQSL_QSL_RCVD`
    /// and `EQSL_QSLRDATE` only for a record whose upload date eQSL stored, so an older card
    /// carries neither. Read by field name it was no confirmation: it confirmed nothing, and with
    /// no contact to match it was not even reported as a QSO the log lacks. A card in the InBox
    /// is one sent to the operator, so the InBox itself is the confirmation.
    #[test]
    fn an_older_eqsl_card_without_its_received_fields_still_confirms() {
        let old = |call: &str, more: &str| {
            let row = without_field(&inbox_card(call, more), "EQSL_QSL_RCVD");
            without_field(&row, "EQSL_QSLRDATE")
        };
        let inbox = eqsl_inbox(&[
            old("W1AW", ""),
            old("K1ABC", "<APP_EQSL_AG:1>Y"),
            old("N0NE", ""),
        ]);
        assert!(
            !inbox.contains("EQSL_QSL_RCVD") && !inbox.contains("EQSL_QSLRDATE"),
            "premise: {inbox}"
        );
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        lb.add(rec("K1ABC", "20m", 1_700_000_000));
        let s = lb.merge_report(&inbox);
        assert_eq!(
            (s.matched, s.newly_confirmed_any, s.orphans.len()),
            (2, 2, 1),
            "{s:?}"
        );
        assert!(s.orphans[0].reason.contains("N0NE"), "{s:?}");
        let by_call = |call: &str| {
            lb.records()
                .iter()
                .find(|r| r.call == call)
                .map(|r| QsoRecord::clone(r))
                .expect("logged")
        };
        let (w1aw, k1abc) = (by_call("W1AW"), by_call("K1ABC"));
        assert!(w1aw.qsl_rcvd.eqsl && w1aw.confirmed);
        assert_eq!(
            extra_field(&w1aw, "EQSL_QSLRDATE"),
            None,
            "no date stands in for the one eQSL did not send"
        );
        // An eQSL card is no award confirmation, and only an AG member's card is marked AG.
        assert!(!w1aw.award_confirmed && !k1abc.award_confirmed);
        assert_eq!(
            (record_eqsl_ag(&w1aw), record_eqsl_ag(&k1abc)),
            (false, true)
        );
        assert!(
            report_rows(&inbox).iter().all(|r| r.qsl_rcvd.eqsl),
            "Check confirmations reads the rows the merge reads"
        );

        // Controls. An older listener's report is still no QSO.
        let listened = eqsl_inbox(&[
            old("W1AW", "<APP_EQSL_SWL:1>Y"),
            old("ONL4567", "<APP_EQSL_SWL:1>Y"),
        ]);
        let mut lb = Logbook::new();
        lb.add(rec("W1AW", "20m", 1_700_000_000));
        let s = lb.merge_report(&listened);
        assert_eq!(
            (s.matched, s.newly_confirmed_any, s.orphans.len()),
            (0, 0, 0),
            "{s:?}"
        );
        assert!(!lb.records()[0].confirmed);
        // The same row in a file that is not eQSL's InBox states no confirmation.
        let third_party = format!("<EOH>\n{}", old("W1AW", ""));
        let mut other = Logbook::new();
        other.add(rec("W1AW", "20m", 1_700_000_000));
        let s = other.merge_report(&third_party);
        assert_eq!((s.newly_confirmed_any, s.orphans.len()), (0, 0), "{s:?}");
        assert!(!other.records()[0].confirmed);
    }

    #[test]
    fn csv_has_header_and_quotes() {
        let mut lb = Logbook::new();
        lb.add(rec("W9XYZ", "20m", 1_700_000_000));
        let csv = lb.csv();
        let mut lines = csv.lines();
        assert_eq!(
            lines.next().unwrap(),
            "Call,Grid,Band,Freq_MHz,Mode,RST_Sent,RST_Rcvd,Name,QTH,Comment,DateTimeUTC,Confirmed"
        );
        let row = lines.next().unwrap();
        assert!(
            row.starts_with("W9XYZ,EN37,20m,14.090500,TempoFast,-10,-12,,,,2023-11-14T22:13:20Z,N")
        );
    }

    #[test]
    fn multimode_report_and_notes_round_trip_through_adif() {
        let mut r = rec("K2DEF", "20m", 1_700_000_000);
        r.mode = "SSB".into();
        r.rst_sent = Some("59".into()); // phone RS
        r.rst_rcvd = Some("599".into()); // (a CW-style RST, proving free strings)
        r.name = Some("Jim".into());
        r.qth = Some("Dayton, OH".into());
        r.comment = Some("nice signal".into());
        r.notes = Some("IC-7300, 100W, G5RV — talked antennas".into());
        r.tx_power = Some(100.0);
        // The operator's own round trip — NOTES is asserted below, and only the own-log
        // serializer carries it (see `Audience`).
        let back = parse_adif(&(adif_header() + &adif_record_own_log(&r)));
        assert_eq!(back.len(), 1);
        let b = &back[0];
        assert_eq!(b.rst_sent.as_deref(), Some("59"));
        assert_eq!(b.rst_rcvd.as_deref(), Some("599"));
        assert_eq!(b.name.as_deref(), Some("Jim"));
        assert_eq!(b.qth.as_deref(), Some("Dayton, OH"));
        assert_eq!(b.comment.as_deref(), Some("nice signal"));
        assert_eq!(
            b.notes.as_deref(),
            Some("IC-7300, 100W, G5RV — talked antennas")
        );
        assert_eq!(b.tx_power, Some(100.0));
    }

    #[test]
    fn import_merges_dedups_and_reads_confirmations() {
        let mut lb = Logbook::new();
        let adif = "<EOH>\n\
            <CALL:5>C91RU<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20250101<EOR>\n\
            <CALL:5>JA1XX<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20250101<LOTW_QSL_RCVD:1>Y<EOR>\n";
        let (added, skipped, _) = lb.import_adif(adif);
        assert_eq!(added.len(), 2);
        assert_eq!(skipped, 0);
        assert_eq!(lb.len(), 2);
        assert!(lb.worked_before("C91RU"));
        // JA1XX came in confirmed via LoTW → award-eligible.
        assert!(lb
            .records()
            .iter()
            .any(|r| r.call == "JA1XX" && r.confirmed && r.award_confirmed));

        // Re-importing the same text adds nothing (all dupes).
        let (added2, skipped2, _) = lb.import_adif(adif);
        assert_eq!(added2.len(), 0);
        assert_eq!(skipped2, 2);
        assert_eq!(lb.len(), 2);

        // A NEW band for an existing call is a distinct slot → imported.
        let more = "<EOH>\n<CALL:5>C91RU<BAND:3>40m<MODE:3>FT8<QSO_DATE:8>20250102<EOR>\n";
        let (added3, ..) = lb.import_adif(more);
        assert_eq!(added3.len(), 1);
        assert!(lb.worked_before_band("C91RU", "40m"));
    }

    #[test]
    fn date_conversion_is_correct() {
        // 2023-11-14 22:13:20 UTC = 1_700_000_000
        assert_eq!(datetime_utc(1_700_000_000), (2023, 11, 14, 22, 13, 20));
        assert_eq!(unix_from_ymdhms(2023, 11, 14, 22, 13, 20), 1_700_000_000);
        // epoch
        assert_eq!(datetime_utc(0), (1970, 1, 1, 0, 0, 0));
    }

    #[test]
    fn per_source_qsl_round_trips_faithfully() {
        // THE regression: a paper-card confirmation must survive a save/load
        // cycle AS a card — the old writer re-emitted it as LOTW_QSL_RCVD.
        let card = "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<QSL_RCVD:1>Y<EOR>\n";
        let mut lb = Logbook::new();
        lb.import_adif(card);
        let r = &lb.records()[0];
        assert!(r.qsl_rcvd.card && !r.qsl_rcvd.lotw && !r.qsl_rcvd.eqsl);
        assert!(r.award_confirmed && r.confirmed);
        let out = lb.adif();
        assert!(out.contains("<QSL_RCVD:1>Y"), "card stays a card: {out}");
        assert!(
            !out.contains("LOTW_QSL_RCVD"),
            "never rewritten as LoTW: {out}"
        );

        // Multi-channel: LoTW + eQSL both emit; no card is fabricated.
        let both =
            "<EOH>\n<CALL:5>K2DEF<BAND:3>40m<MODE:3>FT8<LOTW_QSL_RCVD:1>Y<EQSL_QSL_RCVD:1>Y<EOR>\n";
        let mut lb2 = Logbook::new();
        lb2.import_adif(both);
        let out2 = lb2.adif();
        assert!(out2.contains("<LOTW_QSL_RCVD:1>Y") && out2.contains("<EQSL_QSL_RCVD:1>Y"));
        assert!(
            !out2.contains("<QSL_RCVD:1>Y"),
            "no fabricated card: {out2}"
        );
    }

    #[test]
    fn legacy_bools_without_sources_keep_the_old_emission() {
        // A record whose sync predates the per-source split (bools set, sources
        // empty) must round-trip exactly as before until a sync refreshes it.
        let mut r = rec("K2DEF", "40m", 1_700_000_000);
        r.confirmed = true;
        r.award_confirmed = true;
        let mut lb = Logbook::new();
        lb.add(r);
        let out = lb.adif();
        assert!(
            out.contains("<LOTW_QSL_RCVD:1>Y"),
            "legacy best-guess kept: {out}"
        );
    }

    // ---- LoTW download → confirmations (operator report, 2026-08-05) --------
    //
    // The fixtures below are shaped like LoTW's ACTUAL output, not like this
    // parser's expectations — that inversion is how the bug shipped. Layout and
    // field set follow ARRL's published response table
    // (lotw.arrl.org/lotw-help/developer-query-qsos-qsls): one field per line,
    // the `APP_LoTW_*` fields interleaved, UPPERCASE band labels, lowercase
    // `<eor>`, an `<APP_LoTW_EOF>` trailer — and, per that table, `QSL_RCVD` is
    // "Y" when LoTW matched the QSO and "N" when it did not, with the QSL-detail
    // block (DXCC / COUNTRY / STATE / GRIDSQUARE) present ONLY on a matched row.

    /// One ADIF field as LoTW writes it. The declared length is COMPUTED: a
    /// fixture that miscounts it desyncs the scan and would "prove" whatever the
    /// parser happened to do with the wreckage.
    fn fld(name: &str, value: &str) -> String {
        format!("<{name}:{}>{value}\n", value.len())
    }

    /// One `lotwreport.adi` QSO record.
    fn lotw_row(call: &str, band: &str, mode: &str, date: &str, st: &str, matched: bool) -> String {
        let mut s = String::new();
        s.push_str(&fld("STATION_CALLSIGN", "NT9E"));
        s.push_str(&fld("CALL", call));
        s.push_str(&fld("BAND", band));
        s.push_str(&fld("MODE", mode));
        s.push_str(&fld("APP_LoTW_MODEGROUP", "DATA"));
        s.push_str(&fld("QSO_DATE", date));
        s.push_str(&fld("TIME_ON", "010203"));
        s.push_str(&fld("APP_LoTW_RXQSO", "2024-02-01 00:00:00"));
        if matched {
            s.push_str(&fld("QSL_RCVD", "Y"));
            s.push_str(&fld("QSLRDATE", "20240210"));
            s.push_str(&fld("APP_LoTW_RXQSL", "2024-02-10 11:22:33"));
            // ADIF CreditList: each credit may carry a `:QSLMedium` qualifier.
            s.push_str(&fld("CREDIT_GRANTED", "DXCC:LOTW,DXCC_BAND:LOTW"));
            s.push_str(&fld("COUNTRY", "UNITED STATES OF AMERICA"));
            s.push_str(&fld("GRIDSQUARE", "FN31PR"));
            if !st.is_empty() {
                s.push_str(&fld("STATE", st));
            }
        } else {
            s.push_str(&fld("QSL_RCVD", "N"));
        }
        s.push_str("<eor>\n");
        s
    }

    /// (call, LoTW band label, mode, date, state, LoTW matched it)
    const LOTW_FIXTURE: [(&str, &str, &str, &str, &str, bool); 4] = [
        ("W1AW", "20M", "FT8", "20240101", "CT", true),
        ("K5XYZ", "40M", "SSB", "20240102", "TX", true),
        ("DL1ABC", "160M", "CW", "20240103", "", true),
        ("VK3AAA", "30M", "FT8", "20240104", "", false),
    ];

    fn lotw_download() -> String {
        let mut s = String::from("ARRL Logbook of the World Status Report\nfor nt9e\n");
        s.push_str(&fld("PROGRAMID", "LoTW"));
        s.push_str(&fld("APP_LoTW_LASTQSL", "2026-08-04 21:12:44"));
        s.push_str("<eoh>\n\n");
        for (c, b, m, d, st, ok) in LOTW_FIXTURE {
            s.push_str(&lotw_row(c, b, m, d, st, ok));
        }
        s.push_str("<APP_LoTW_EOF>\n");
        s
    }

    /// The same contacts as a third-party master log holds them: no QSL fields at
    /// all, lowercase band, same call/mode/second (this log is what was uploaded).
    fn master_log() -> String {
        let mut s = String::from("Some Other Logger\n<EOH>\n");
        for (c, b, m, d, _, _) in LOTW_FIXTURE {
            s.push_str(&fld("CALL", c));
            s.push_str(&fld("BAND", &b.to_ascii_lowercase()));
            s.push_str(&fld("MODE", m));
            s.push_str(&fld("QSO_DATE", d));
            s.push_str(&fld("TIME_ON", "010203"));
            s.push_str("<eor>\n");
        }
        s
    }

    /// ⭐ THE OPERATOR'S REPORT (2026-08-05): after a purge and a re-download from
    /// LoTW his QSO count is right and his confirmations are not — "816 of 26007".
    /// This is that shape at four records: the master log first, then the LoTW
    /// download through the SAME "Import ADIF" path. Every LoTW row deduped
    /// against the QSO already logged and was discarded WHOLE — confirmation,
    /// `CREDIT_GRANTED`, and the STATE/COUNTRY that only a matched row carries.
    /// A dupe means "don't add a second contact", never "throw away what this row
    /// knows about the one we have".
    #[test]
    fn a_lotw_download_confirms_the_qsos_already_logged() {
        let mut lb = Logbook::new();
        let (added, skipped, _) = lb.import_adif(&master_log());
        assert_eq!((added.len(), skipped), (4, 0), "the master log imports");

        let (added2, skipped2, merged) = lb.import_adif(&lotw_download());
        assert_eq!(added2.len(), 0, "LoTW re-states contacts we already hold");
        assert_eq!(skipped2, 4, "…so none is added");
        assert_eq!(merged, 3, "the three MATCHED rows upgrade what we hold");
        assert_eq!(lb.len(), 4, "and the QSO count is untouched");

        let by = |call: &str| {
            lb.records()
                .iter()
                .find(|r| r.call == call)
                .unwrap_or_else(|| panic!("{call} missing"))
        };
        // The three LoTW matched it: award-eligible, credited, and enriched with
        // the detail fields the confirmation row carries.
        for call in ["W1AW", "K5XYZ", "DL1ABC"] {
            let r = by(call);
            assert!(r.confirmed && r.award_confirmed, "{call} confirmed");
            assert_eq!(r.credit_granted, vec!["DXCC", "DXCC_BAND"], "{call} credit");
            assert_eq!(r.country.as_deref(), Some("UNITED STATES OF AMERICA"));
        }
        assert_eq!(by("W1AW").state.as_deref(), Some("CT"), "STATE drives WAS");
        assert_eq!(by("K5XYZ").state.as_deref(), Some("TX"));
        // …and the one LoTW has NOT matched stays unconfirmed. `QSL_RCVD:N` is a
        // statement, not an absence, and it must never read as a confirmation.
        let vk = by("VK3AAA");
        assert!(
            !vk.confirmed && !vk.award_confirmed,
            "QSL_RCVD=N is not a QSL"
        );
        assert!(vk.credit_granted.is_empty());
    }

    /// The over-correction guard. Everything here is a row that looks confirmation-
    /// adjacent and is NOT one; a merge that promotes any of them would hand the
    /// operator a DXCC application ARRL rejects, which is worse than under-counting.
    #[test]
    fn an_import_never_invents_a_confirmation() {
        let mut lb = Logbook::new();
        lb.import_adif(&master_log());
        // 1. An outbound QSL REQUEST (`QSL_SENT`) — a card we mailed, not one we hold.
        // 2. `QSL_RCVD:R` — requested. Not received.
        // 3. eQSL — a real confirmation, but never award-eligible.
        let sneaky = format!(
            "<EOH>\n{}{}{}",
            format_args!(
                "{}{}{}{}{}{}<eor>\n",
                fld("CALL", "W1AW"),
                fld("BAND", "20M"),
                fld("MODE", "FT8"),
                fld("QSO_DATE", "20240101"),
                fld("TIME_ON", "010203"),
                fld("QSL_SENT", "Y")
            ),
            format_args!(
                "{}{}{}{}{}{}<eor>\n",
                fld("CALL", "K5XYZ"),
                fld("BAND", "40M"),
                fld("MODE", "SSB"),
                fld("QSO_DATE", "20240102"),
                fld("TIME_ON", "010203"),
                fld("QSL_RCVD", "R")
            ),
            format_args!(
                "{}{}{}{}{}{}<eor>\n",
                fld("CALL", "DL1ABC"),
                fld("BAND", "160M"),
                fld("MODE", "CW"),
                fld("QSO_DATE", "20240103"),
                fld("TIME_ON", "010203"),
                fld("EQSL_QSL_RCVD", "Y")
            ),
        );
        let (added, _, merged) = lb.import_adif(&sneaky);
        assert_eq!(added.len(), 0);
        // Two rows change the record — the eQSL confirmation and the outbound
        // request, which is recorded AS a request. The `R` row changes nothing:
        // "I asked for a card" is not news about a card.
        assert_eq!(merged, 2);
        let by = |c: &str| lb.records().iter().find(|r| r.call == c).unwrap();
        assert!(!by("W1AW").confirmed, "a QSL we SENT is not a QSL we hold");
        assert!(
            by("W1AW").qsl_sent.sent,
            "…it is recorded as the request it is"
        );
        assert!(
            !by("K5XYZ").confirmed,
            "QSL_RCVD=R is requested, not received"
        );
        let dl = by("DL1ABC");
        assert!(dl.confirmed, "eQSL confirms the contact");
        assert!(!dl.award_confirmed, "…but never earns DXCC/WAZ/WAS credit");
    }

    /// A later import can only ever ADD. A LoTW pull taken before the partner
    /// uploaded says `QSL_RCVD:N` about a QSO a previous pull confirmed — and must
    /// leave it confirmed. (`reconcile` already guaranteed this for the sync path;
    /// the import path now shares it.)
    #[test]
    fn an_unconfirmed_row_never_clears_a_confirmation() {
        let mut lb = Logbook::new();
        lb.import_adif(&master_log());
        lb.import_adif(&lotw_download());
        assert!(lb.records().iter().filter(|r| r.award_confirmed).count() == 3);

        // The same download, but with LoTW having matched nothing.
        let mut stale = String::from("ARRL Logbook of the World Status Report\n<eoh>\n");
        for (c, b, m, d, st, _) in LOTW_FIXTURE {
            stale.push_str(&lotw_row(c, b, m, d, st, false));
        }
        let (_, _, merged) = lb.import_adif(&stale);
        assert_eq!(merged, 0, "nothing to add — and nothing to take away");
        assert_eq!(
            lb.records().iter().filter(|r| r.award_confirmed).count(),
            3,
            "confirmations are monotonic"
        );
        assert_eq!(lb.records()[0].credit_granted, vec!["DXCC", "DXCC_BAND"]);
    }

    /// ADIF's `QSL_Rcvd` enumeration has THREE confirmation-bearing spellings, not
    /// one: "Y", and "V" — verified, i.e. an award credit was granted against it —
    /// which Club Log and DXKeeper both write into the logs they export. LoTW's own
    /// report emits only Y/N (ARRL's field table), so this is not what the operator
    /// hit; it is the same class of miss, in the same predicate, for anyone whose
    /// master log came from one of those. A padded value must not read as "no"
    /// either.
    #[test]
    fn a_verified_qsl_is_a_confirmation_and_a_padded_one_still_parses() {
        let mut lb = Logbook::new();
        let adif = "<EOH>\n\
            <CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20240101<QSL_RCVD:1>V<EOR>\n\
            <CALL:5>K5XYZ<BAND:3>40m<MODE:3>SSB<QSO_DATE:8>20240102<LOTW_QSL_RCVD:1>V<EOR>\n\
            <CALL:6>DL1ABC<BAND:4>160m<MODE:2>CW<QSO_DATE:8>20240103<QSL_RCVD:2>Y <EOR>\n\
            <CALL:6>JA1XYZ<BAND:3>15m<MODE:3>FT8<QSO_DATE:8>20240104<QSL_RCVD:1>I<EOR>\n";
        lb.import_adif(adif);
        let by = |c: &str| lb.records().iter().find(|r| r.call == c).unwrap();
        assert!(by("W1AW").award_confirmed, "QSL_RCVD=V is a confirmation");
        assert!(by("K5XYZ").qsl_rcvd.lotw, "LOTW_QSL_RCVD=V likewise");
        assert!(by("DL1ABC").award_confirmed, "a padded Y is still a Y");
        assert!(!by("JA1XYZ").confirmed, "I = ignore/invalid is not a QSL");
    }
}

#[cfg(test)]
mod operator_split_tests {
    use super::*;

    fn rec(call: &str, operator: Option<&str>) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: None,
            country: None,
            state: None,
            band: "20m".into(),
            freq_mhz: 14.074,
            freq_rx_mhz: None,
            mode: "FT8".into(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            qth: None,
            comment: None,
            notes: None,
            tx_power: None,
            when_unix: 1_700_000_000,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Default::default(),
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: operator.map(|o| o.to_string()),
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    /// #25: POTA and Field Day both want each operator to submit their own log. Before the
    /// operator was stamped there was nothing to split on.
    #[test]
    fn operators_lists_each_distinct_operator_once() {
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                rec("W9AAA", Some("W1ABC")),
                rec("W9BBB", Some("G0PQR")),
                rec("W9CCC", Some("W1ABC")),
            ]
            .into(),
        };
        assert_eq!(
            lb.operators(),
            vec!["G0PQR".to_string(), "W1ABC".to_string()]
        );
    }

    /// The single-op case, and the one that must NOT grow a bucket: an unstamped contact belongs
    /// to nobody in particular, and naming a bucket after the station would claim the operator
    /// said something they never did.
    #[test]
    fn operators_invents_no_bucket_for_unstamped_contacts() {
        let lb = Logbook {
            minter: Default::default(),
            records: vec![rec("W9AAA", None), rec("W9BBB", Some("  "))].into(),
        };
        assert!(lb.operators().is_empty());
    }

    #[test]
    fn an_operators_export_carries_only_their_contacts() {
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                rec("W9AAA", Some("W1ABC")),
                rec("W9BBB", Some("G0PQR")),
                rec("W9CCC", None),
            ]
            .into(),
        };
        let out = lb.adif_for_operator("W1ABC");
        assert!(out.contains("W9AAA"), "their own contact is missing");
        assert!(
            !out.contains("W9BBB"),
            "another operator's contact leaked into this export"
        );
        assert!(
            !out.contains("W9CCC"),
            "an unstamped contact was attributed to someone"
        );
    }

    /// Typed by a human, mid-activation, on a phone in a car park.
    #[test]
    fn matching_an_operator_ignores_case_and_stray_spaces() {
        let lb = Logbook {
            minter: Default::default(),
            records: vec![rec("W9AAA", Some(" w1abc "))].into(),
        };
        assert!(lb.adif_for_operator("W1ABC").contains("W9AAA"));
        assert_eq!(lb.operators(), vec!["W1ABC".to_string()]);
    }

    /// An operator with nothing logged gets a valid EMPTY file. The failure this forbids is
    /// falling back to the whole log, which would upload one operator's contacts under another's
    /// name — worse than an empty file, and silent.
    #[test]
    fn an_operator_with_no_contacts_gets_an_empty_file_not_everyone_elses() {
        let lb = Logbook {
            minter: Default::default(),
            records: vec![rec("W9AAA", Some("W1ABC"))].into(),
        };
        let out = lb.adif_for_operator("K9NOBODY");
        assert!(!out.contains("W9AAA"));
        assert!(
            out.contains("<EOH>"),
            "still a valid ADIF file, just an empty one"
        );
    }
}

#[cfg(test)]
mod qsl_card_tests {
    use super::*;

    /// A minimal record. `QsoRecord` has no `Default`, and spelling every field here would bury
    /// what these tests are about — the two QSL fields.
    fn rec() -> QsoRecord {
        QsoRecord {
            id: None,
            call: "K1ABC".into(),
            grid: None,
            country: None,
            state: None,
            band: "20m".into(),
            freq_mhz: 14.074,
            freq_rx_mhz: None,
            mode: "FT8".into(),
            rst_sent: Some("-10".into()),
            rst_rcvd: Some("-12".into()),
            name: None,
            comment: None,
            notes: None,
            qth: None,
            tx_power: None,
            when_unix: 1_700_000_000,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Default::default(),
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    /// #152 (rgoiko): "I can't edit the QSL status in the Logbook. There's no field where I can
    /// select, for example, whether I received the QSL card on paper."
    ///
    /// He was right, and it cost more than a checkbox. `QslRcvd::award` is card OR LoTW, so a
    /// paper card is one of only two things that make a contact countable for DXCC — and it was
    /// the one channel no service can report and the operator could not enter.
    #[test]
    fn an_operator_can_record_a_paper_card_and_it_counts_for_awards() {
        let mut lb = Logbook::default();
        lb.records.push(rec());
        assert!(!lb.records[0].qsl_rcvd.card, "starts unconfirmed");
        assert!(!lb.records[0].qsl_rcvd.award(), "and unclaimable");

        assert!(lb.mark_qsl_card(0, true, 1_700_000_000));
        assert!(lb.records[0].qsl_rcvd.card);
        assert!(
            lb.records[0].qsl_rcvd.award(),
            "a card is award-eligible — that is the whole point of being able to enter it"
        );
        assert!(lb.records[0].qsl_rcvd.any());
    }

    /// A mis-tick must be correctable. This is the one confirmation channel with no service
    /// behind it, so if the operator cannot undo it, nothing can.
    #[test]
    fn a_mistaken_card_can_be_taken_back() {
        let mut lb = Logbook::default();
        lb.records.push(rec());
        assert!(lb.mark_qsl_card(0, true, 1_700_000_000));
        assert!(lb.mark_qsl_card(0, false, 1_700_000_000));
        assert!(!lb.records[0].qsl_rcvd.card);
        assert!(!lb.records[0].qsl_rcvd.award());
    }

    /// It must touch ONLY the card, and only the row asked for. A confirmation is the operator's
    /// award evidence; a write that reached further than the row they clicked would be silent
    /// corruption of exactly the data they cannot reconstruct.
    #[test]
    fn it_touches_only_the_card_field_of_only_that_row() {
        let mut lb = Logbook::default();
        let mut with_lotw = rec();
        with_lotw.qsl_rcvd.lotw = true;
        lb.records.push(with_lotw);
        lb.records.push(rec());

        assert!(lb.mark_qsl_card(0, true, 1_700_000_000));
        assert!(
            lb.records[0].qsl_rcvd.lotw,
            "LoTW's own confirmation is untouched"
        );
        assert!(!lb.records[0].qsl_rcvd.eqsl);
        assert!(!lb.records[1].qsl_rcvd.card, "the other row is untouched");
        // A card is not a request: marking one received must not claim we sent one.
        assert!(!lb.records[0].qsl_sent.sent);
    }

    /// ★ #152's missing half: a card marked received COUNTS, at once. The award, needs and
    /// Journey folds read the record's `award_confirmed`, not its channels — and a mark that set
    /// only the channel left the contact uncounted until a restart read it back, since the store
    /// and `log.adi` both derive the two flags from the channels. The test above asks
    /// `qsl_rcvd.award()`, which no fold reads, so it passed all along. Found by SPEC-2 C14's
    /// parity test, where the store answered one way and memory the other.
    #[test]
    fn a_card_marked_received_counts_at_once_and_an_untick_takes_back_only_the_card() {
        let mut lb = Logbook::default();
        lb.records.push(rec());
        assert!(lb.mark_qsl_card(0, true, 1_700_000_000));
        assert!(
            lb.records[0].award_confirmed && lb.records[0].confirmed,
            "the flags the folds read"
        );
        assert!(lb.mark_qsl_card(0, false, 1_700_000_000));
        assert!(!lb.records[0].award_confirmed && !lb.records[0].confirmed);

        // An untick takes back only what the card gave: an eQSL confirmation stays.
        let mut eqsl = rec();
        eqsl.qsl_rcvd.eqsl = true;
        eqsl.confirmed = true;
        lb.records.push(eqsl);
        assert!(lb.mark_qsl_card(1, true, 1_700_000_000));
        assert!(lb.records[1].award_confirmed);
        assert!(lb.mark_qsl_card(1, false, 1_700_000_000));
        assert!(lb.records[1].confirmed && !lb.records[1].award_confirmed);

        // Each record reads as the store and `log.adi` read it back.
        for r in lb.records.iter() {
            assert_eq!(
                (r.confirmed, r.award_confirmed),
                (r.qsl_rcvd.any(), r.qsl_rcvd.award())
            );
        }
    }

    /// ★ A card marked received carries the day it was marked (ADIF `QSLRDATE`, UTC), which the
    /// Logbook's "Card received" column shows and every export writes. Before, the mark set the
    /// channel and nothing else: the column stayed empty however many cards were entered. An
    /// untick takes the date off with the card — a card not received has no received date.
    #[test]
    fn a_card_marked_received_is_dated_and_an_untick_takes_the_date_off() {
        let mut lb = Logbook::default();
        lb.records.push(rec());
        // 2023-11-14 22:13:20 UTC.
        assert!(lb.mark_qsl_card(0, true, 1_700_000_000));
        assert_eq!(extra_field(&lb.records[0], "QSLRDATE"), Some("20231114"));
        assert!(
            lb.adif().contains("<QSLRDATE:8>20231114"),
            "the export carries it"
        );
        assert!(lb.mark_qsl_card(0, false, 1_700_100_000));
        assert_eq!(extra_field(&lb.records[0], "QSLRDATE"), None);
        assert!(!lb.adif().contains("QSLRDATE"));
    }

    /// A received date the contact already holds is the better one: an imported log's card came
    /// on the day that log says, not the day the operator ticked it here. And a card already on
    /// the record is not dated by a second tick, nor is a date touched by an untick of a card
    /// that was never there.
    #[test]
    fn a_card_date_the_contact_holds_is_kept() {
        let mut lb = Logbook::default();
        let mut imported = rec();
        set_extra(&mut imported, "QSLRDATE", Some("20200101".into()));
        lb.records.push(imported.clone());
        assert!(lb.mark_qsl_card(0, true, 1_700_000_000));
        assert_eq!(extra_field(&lb.records[0], "QSLRDATE"), Some("20200101"));
        // Taken back, it goes all the same, whoever wrote it: the card is no longer received.
        assert!(lb.mark_qsl_card(0, false, 1_700_000_000));
        assert_eq!(extra_field(&lb.records[0], "QSLRDATE"), None);

        // A card held with no date (an older log): ticking it again invents none.
        let mut held = rec();
        held.qsl_rcvd.card = true;
        lb.records.push(held);
        assert!(lb.mark_qsl_card(1, true, 1_700_000_000));
        assert_eq!(extra_field(&lb.records[1], "QSLRDATE"), None);

        // No card on the record: an untick changes nothing, the date included.
        lb.records.push(imported);
        assert!(lb.mark_qsl_card(2, false, 1_700_000_000));
        assert_eq!(extra_field(&lb.records[2], "QSLRDATE"), Some("20200101"));
    }

    /// Out of range is false, not a panic — the UI holds indices that shift under it.
    #[test]
    fn an_index_that_is_gone_reports_false() {
        let mut lb = Logbook::default();
        assert!(!lb.mark_qsl_card(0, true, 1_700_000_000));
        lb.records.push(rec());
        assert!(!lb.mark_qsl_card(7, true, 1_700_000_000));
        assert!(
            lb.mark_qsl_card(0, true, 1_700_000_000),
            "control: a real index still works"
        );
    }
}

/// Per-ACTIVATION export: (your park) × (UTC day) × (your callsign).
///
/// From a real activation (2026-09-09): 17 SSB contacts from one park, uploaded fine, but the
/// operator could not get a file holding only those 17 — his own non-POTA contacts from earlier
/// the same UTC day came out with them, because the only filter the export had was a date range.
/// A second park later the same day had no answer at all. That is what these guard.
#[cfg(test)]
mod activation_split_tests {
    use super::*;

    /// 00:00:00 UTC of a `YYYY-MM-DD`.
    fn day(date: &str) -> u64 {
        day_bounds_utc(date).unwrap().0
    }

    /// A contact at `when`, activating `my_ref` (None = not activating), signed `call_used`.
    fn act(call: &str, when: u64, my_ref: Option<&str>, call_used: Option<&str>) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: None,
            country: None,
            state: None,
            band: "20m".into(),
            freq_mhz: 14.250,
            freq_rx_mhz: None,
            mode: "SSB".into(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            qth: None,
            comment: None,
            notes: None,
            tx_power: None,
            when_unix: when,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Ota {
                my_program: my_ref.map(|_| "POTA".to_string()),
                my_ref: my_ref.map(|r| r.to_string()),
                ..Default::default()
            },
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: call_used.map(|c| c.to_string()),
            extra: Vec::new(),
            contest: None,
        }
    }

    /// Records in an exported ADIF.
    fn qsos(adif: &str) -> usize {
        adif.matches("<EOR>").count()
    }

    /// ⭐ THE REPORTED SCENARIO. 17 POTA contacts and a handful of ordinary ones on the SAME UTC
    /// day; the activation file must hold exactly the 17.
    ///
    /// The second half is the positive control: the date-range export — the only tool he had —
    /// really does sweep the non-POTA contacts in. Without it a broken activation filter that
    /// merely returned everything could still pass the first half on a log that happened to be
    /// all-POTA, and this test would be measuring nothing.
    #[test]
    fn seventeen_pota_contacts_export_without_the_same_days_non_pota_contacts() {
        let d = day("2026-09-09");
        let mut records: Vec<QsoRecord> = (0..17)
            .map(|i| {
                act(
                    &format!("W9P{i:02}"),
                    d + 15 * 3600 + i * 60,
                    Some("US-1234"),
                    Some("KD9TAW"),
                )
            })
            .collect();
        // Earlier the same UTC day, from home: no park, no business in the submission.
        records.push(act("K1HOME", d + 2 * 3600, None, Some("KD9TAW")));
        records.push(act("K2HOME", d + 3 * 3600, None, Some("KD9TAW")));
        let lb = Logbook {
            minter: Default::default(),
            records: records.into(),
        };

        let adif = lb.adif_for_activation("US-1234", d, Some("KD9TAW"));
        assert_eq!(qsos(&adif), 17, "the activation file is not exactly the 17");
        assert!(
            !adif.contains("K1HOME") && !adif.contains("K2HOME"),
            "a non-POTA contact from the same UTC day leaked into the activation file"
        );

        // Positive control: the date range genuinely cannot do this.
        let (from, to) = day_bounds_utc("2026-09-09").unwrap();
        let ranged = lb.adif_in_range(Some(from), Some(to));
        assert_eq!(qsos(&ranged), 19, "the control did not reproduce the bug");
        assert!(ranged.contains("K1HOME"), "the control did not trip");
    }

    /// His explicit second question: two parks in one UTC day. Two activations, two files, and
    /// neither carries the other's contacts.
    #[test]
    fn two_parks_in_one_utc_day_are_two_activations_and_two_files() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                act("W9AAA", d + 14 * 3600, Some("US-1234"), Some("KD9TAW")),
                act("W9BBB", d + 15 * 3600, Some("US-1234"), Some("KD9TAW")),
                act("W9CCC", d + 20 * 3600, Some("US-5678"), Some("KD9TAW")),
            ]
            .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 2, "two parks in a day is two activations");
        assert_eq!(acts[0].reference, "US-1234");
        assert_eq!(acts[0].qsos, 2);
        assert_eq!(acts[1].reference, "US-5678");
        assert_eq!(acts[1].qsos, 1);

        let first = lb.adif_for_activation("US-1234", d, Some("KD9TAW"));
        assert!(first.contains("W9AAA") && first.contains("W9BBB"));
        assert!(
            !first.contains("W9CCC"),
            "the afternoon park's contact rode along in the morning park's file"
        );
        let second = lb.adif_for_activation("US-5678", d, Some("KD9TAW"));
        assert_eq!(qsos(&second), 1);
        assert!(second.contains("W9CCC"));
    }

    /// POTA credits a park per Zulu day, so an activation that runs through 0000Z is two
    /// activations. Two rows in the picker, two files, and the counts say which day made ten.
    #[test]
    fn an_activation_across_utc_midnight_is_two_days_not_one() {
        let first = day("2026-09-09");
        let second = day("2026-09-10");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                act(
                    "W9AAA",
                    first + 23 * 3600 + 50 * 60,
                    Some("US-1234"),
                    Some("KD9TAW"),
                ),
                act("W9BBB", second + 5 * 60, Some("US-1234"), Some("KD9TAW")),
            ]
            .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 2, "one park across midnight is two activations");
        assert_eq!(acts[0].date, "2026-09-10", "newest first");
        assert_eq!(acts[1].date, "2026-09-09");
        assert_eq!(
            qsos(&lb.adif_for_activation("US-1234", first, Some("KD9TAW"))),
            1
        );
        assert_eq!(
            qsos(&lb.adif_for_activation("US-1234", second, Some("KD9TAW"))),
            1
        );
    }

    /// A hunter contact — THEY were in a park, you were at home. It is not your activation, it
    /// must never enumerate as one, and it must never reach an activator file.
    #[test]
    fn a_hunter_contact_is_not_an_activation_of_yours() {
        let d = day("2026-09-09");
        let mut hunted = act("W9HUNT", d + 16 * 3600, None, Some("KD9TAW"));
        hunted.ota.their_program = Some("POTA".into());
        hunted.ota.their_ref = Some("US-9999".into());
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                hunted,
                act("W9AAA", d + 17 * 3600, Some("US-1234"), Some("KD9TAW")),
            ]
            .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 1);
        assert_eq!(acts[0].reference, "US-1234");
        assert!(
            !lb.adif_for_activation("US-1234", d, Some("KD9TAW"))
                .contains("W9HUNT"),
            "a park you HUNTED was submitted as a park you activated"
        );
        assert_eq!(
            qsos(&lb.adif_for_activation("US-9999", d, Some("KD9TAW"))),
            0,
            "the hunted park is not a file you can submit"
        );
    }

    /// POTA needs ten. A short activation is not an error — it is a real day at a park that did
    /// not qualify — so it enumerates with its count and the operator sees it before uploading.
    #[test]
    fn a_short_activation_is_listed_with_the_count_that_falls_short() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: (0..4)
                .map(|i| {
                    act(
                        &format!("W9A{i}"),
                        d + 3600 + i * 60,
                        Some("US-1234"),
                        Some("KD9TAW"),
                    )
                })
                .collect::<Vec<_>>()
                .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 1);
        assert_eq!(acts[0].qsos, 4, "the count POTA will measure against ten");
    }

    /// The picker's count is POTA's, the one the activation strip counts: a contact repeated on
    /// the same band and mode (USB is SSB, the call's case aside) adds nothing, nor does the same
    /// call again from a park of theirs; another band or a portable call is a new one. The file
    /// still holds every row.
    #[test]
    fn the_listed_count_is_unique_contacts_by_potas_rule_not_rows() {
        let d = day("2026-09-09");
        let at = |call: &str, i: u64, band: &str, mode: &str, theirs: Option<&str>| QsoRecord {
            band: band.into(),
            mode: mode.into(),
            ota: Ota {
                their_program: theirs.map(|_| "POTA".to_string()),
                their_ref: theirs.map(str::to_string),
                ..act(call, 0, Some("US-1234"), Some("KD9TAW")).ota
            },
            ..act(call, d + 3600 + i * 60, Some("US-1234"), Some("KD9TAW"))
        };
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                at("W9AAA", 0, "20m", "SSB", None),
                at("W9AAA", 1, "20m", "SSB", None),
                at("w9aaa", 2, "20m", "USB", None),
                at("W9AAA", 3, "40m", "SSB", None),
                at("W9AAA/P", 4, "20m", "SSB", None),
                at("W9AAA", 5, "20m", "SSB", Some("US-0001")),
            ]
            .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 1);
        assert_eq!(
            acts[0].qsos, 3,
            "three repeats of W9AAA on 20m SSB, one from a park of theirs, count once"
        );
        assert_eq!(
            qsos(&lb.adif_for_activation("US-1234", d, Some("KD9TAW"))),
            6,
            "the file keeps every contact"
        );
    }

    /// A two-fer: one QSO at a site where two park boundaries overlap. POTA permits it and wants
    /// a SEPARATE log per park, the same QSO in both. `my_ref` is one ADIF value, so the only
    /// way to say it today is both references in the one field — and then each file must carry
    /// ONLY its own reference, or POTA reads the pair as a park name.
    #[test]
    fn a_two_fer_exports_one_file_per_park_each_naming_only_its_own() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![act(
                "W9AAA",
                d + 16 * 3600,
                Some("US-1234,US-5678"),
                Some("KD9TAW"),
            )]
            .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 2, "a two-fer is two submittable activations");
        assert_eq!(acts[0].reference, "US-1234");
        assert_eq!(acts[1].reference, "US-5678");
        assert_eq!(acts[0].qsos, 1, "the QSO counts toward BOTH parks");
        assert_eq!(acts[1].qsos, 1);

        let first = lb.adif_for_activation("US-1234", d, Some("KD9TAW"));
        assert!(first.contains("<MY_SIG_INFO:7>US-1234"), "got: {first}");
        assert!(
            !first.contains("US-5678"),
            "the other park's reference rode along inside MY_SIG_INFO"
        );
        let second = lb.adif_for_activation("US-5678", d, Some("KD9TAW"));
        assert!(second.contains("<MY_SIG_INFO:7>US-5678"), "got: {second}");
        assert!(!second.contains("US-1234"));
    }

    /// ⭐ A HUNTER'S TWO-FER (the other station in two parks) is ONE row in the log and, in the
    /// activation's file, one row per park of theirs with that park alone as `SIG_INFO` and
    /// `POTA_REF`, as POTA's park-to-park page asks — so each park's P2P credit reaches POTA. The
    /// export picker's count is still ONE contact for it toward the ten. Every other export keeps
    /// the one row, and a summit on the other side is never split or counted as a park.
    #[test]
    fn a_hunters_two_fer_exports_one_row_per_park_of_theirs_and_counts_once() {
        let d = day("2026-09-09");
        let mut p2p = act("W9AAA", d + 3600, Some("US-1234"), Some("KD9TAW"));
        p2p.ota.their_program = Some("POTA".into());
        p2p.ota.their_ref = Some("US-0001, us-0002".into());
        let mut summit = act("W9BBB", d + 3700, Some("US-1234"), Some("KD9TAW"));
        summit.ota.their_program = Some("SOTA".into());
        summit.ota.their_ref = Some("W9/WI-001".into());
        let lb = Logbook {
            minter: Default::default(),
            records: vec![p2p, summit].into(),
        };
        assert_eq!(lb.records().len(), 2, "the log keeps one row per contact");
        let acts = lb.activations();
        assert_eq!(acts[0].qsos, 2, "the two-fer counts once toward the ten");

        let file = lb.adif_for_activation("US-1234", d, Some("KD9TAW"));
        let rows = parse_adif(&file);
        let theirs: Vec<(String, Option<String>)> = rows
            .iter()
            .map(|r| (r.call.clone(), r.ota.their_ref.clone()))
            .collect();
        assert_eq!(
            theirs,
            [
                ("W9AAA".to_string(), Some("US-0001".to_string())),
                ("W9AAA".to_string(), Some("US-0002".to_string())),
                ("W9BBB".to_string(), Some("W9/WI-001".to_string())),
            ],
            "{file}"
        );
        assert!(file.contains("<SIG_INFO:7>US-0001"), "{file}");
        assert!(file.contains("<SIG_INFO:7>US-0002"), "{file}");
        assert!(!file.contains("US-0001,"), "no row names the pair: {file}");
        assert_eq!(
            rows.iter().filter(|r| r.call == "W9AAA").count(),
            2,
            "one row per park of theirs"
        );
        assert_eq!(
            qsos(&lb.adif()),
            2,
            "the whole-log export keeps the one row"
        );
    }

    /// Two callsigns at one park on one day — a club weekend, or an operator who signs /P
    /// portable. POTA's file is named for the callsign given over the air, so these are two
    /// submissions, not one.
    #[test]
    fn two_callsigns_at_one_park_on_one_day_are_two_activations() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                act("W9AAA", d + 14 * 3600, Some("US-1234"), Some("KD9TAW")),
                act("W9BBB", d + 15 * 3600, Some("US-1234"), Some("KD9TAW/P")),
            ]
            .into(),
        };
        let acts = lb.activations();
        assert_eq!(acts.len(), 2);
        let calls: Vec<&str> = acts.iter().filter_map(|a| a.callsign.as_deref()).collect();
        assert_eq!(calls, vec!["KD9TAW", "KD9TAW/P"]);
        let portable = lb.adif_for_activation("US-1234", d, Some("KD9TAW/P"));
        assert_eq!(qsos(&portable), 1);
        assert!(portable.contains("W9BBB"));
    }

    /// The station call is the file's identity, but `OPERATOR` alone is what an older record (or
    /// a Field Day style multi-op row) carries — POTA accepts "STATION_CALLSIGN or OPERATOR", in
    /// that order, and so does this.
    #[test]
    fn the_operator_stands_in_when_no_station_call_was_stamped() {
        let d = day("2026-09-09");
        let mut r = act("W9AAA", d + 14 * 3600, Some("US-1234"), None);
        r.operator = Some("w1abc".into());
        let unstamped = act("W9BBB", d + 15 * 3600, Some("US-1234"), None);
        let lb = Logbook {
            minter: Default::default(),
            records: vec![r, unstamped].into(),
        };
        let acts = lb.activations();
        assert_eq!(
            acts.len(),
            2,
            "a stamped and an unstamped row are not one file"
        );
        let with_call = lb.adif_for_activation("US-1234", d, Some("W1ABC"));
        assert!(with_call.contains("W9AAA") && !with_call.contains("W9BBB"));
        let without = lb.adif_for_activation("US-1234", d, None);
        assert!(without.contains("W9BBB") && !without.contains("W9AAA"));
    }

    /// Typed by a human, mid-activation, on a phone in a car park.
    #[test]
    fn matching_a_reference_ignores_case_and_stray_spaces() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![act(
                "W9AAA",
                d + 14 * 3600,
                Some(" us-1234 "),
                Some(" kd9taw "),
            )]
            .into(),
        };
        assert_eq!(lb.activations()[0].reference, "US-1234");
        assert_eq!(lb.activations()[0].callsign.as_deref(), Some("KD9TAW"));
        assert!(lb
            .adif_for_activation("us-1234", d, Some("kd9taw"))
            .contains("W9AAA"));
    }

    /// Any point inside the day identifies it — the caller hands back what `activations()` gave,
    /// but a mid-day second must not silently produce an empty file.
    #[test]
    fn any_second_within_the_day_selects_that_days_activation() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![act("W9AAA", d + 14 * 3600, Some("US-1234"), Some("KD9TAW"))].into(),
        };
        assert_eq!(
            qsos(&lb.adif_for_activation("US-1234", d + 20 * 3600, Some("KD9TAW"))),
            1
        );
    }

    /// A park with nothing logged gets a valid EMPTY file. The failure this forbids is falling
    /// back to the whole log, which is exactly the bug being fixed — silently, and uploaded.
    #[test]
    fn an_unknown_activation_gets_an_empty_file_not_the_whole_log() {
        let d = day("2026-09-09");
        let lb = Logbook {
            minter: Default::default(),
            records: vec![act("W9AAA", d + 14 * 3600, Some("US-1234"), Some("KD9TAW"))].into(),
        };
        for out in [
            lb.adif_for_activation("US-0000", d, Some("KD9TAW")),
            lb.adif_for_activation("US-1234", day("2026-09-08"), Some("KD9TAW")),
            lb.adif_for_activation("US-1234", d, Some("K9NOBODY")),
            lb.adif_for_activation("", d, Some("KD9TAW")),
        ] {
            assert!(!out.contains("W9AAA"), "the whole log leaked out");
            assert!(out.contains("<EOH>"), "still a valid ADIF file, just empty");
        }
    }

    /// An empty log offers nothing to pick, and a log with no activator side offers nothing
    /// either — the picker must not appear for a hunter-only station.
    #[test]
    fn a_log_with_no_activations_enumerates_none() {
        let d = day("2026-09-09");
        assert!(Logbook::default().activations().is_empty());
        let lb = Logbook {
            minter: Default::default(),
            records: vec![act("W9AAA", d, None, Some("KD9TAW"))].into(),
        };
        assert!(lb.activations().is_empty());
    }

    /// Newest first: the activation just finished is the one being exported.
    #[test]
    fn activations_list_newest_first() {
        let lb = Logbook {
            minter: Default::default(),
            records: vec![
                act(
                    "W9AAA",
                    day("2026-08-01") + 3600,
                    Some("US-1111"),
                    Some("KD9TAW"),
                ),
                act(
                    "W9BBB",
                    day("2026-09-09") + 3600,
                    Some("US-2222"),
                    Some("KD9TAW"),
                ),
                act(
                    "W9CCC",
                    day("2026-09-01") + 3600,
                    Some("US-3333"),
                    Some("KD9TAW"),
                ),
            ]
            .into(),
        };
        let acts = lb.activations();
        let dates: Vec<&str> = acts.iter().map(|a| a.date.as_str()).collect();
        assert_eq!(dates, vec!["2026-09-09", "2026-09-01", "2026-08-01"]);
    }

    /// The program tag rides along so the caller can name a SOTA file plainly instead of under
    /// POTA's convention. A summit is an activation too, and enumerating it is free.
    #[test]
    fn a_sota_summit_enumerates_with_its_own_program() {
        let d = day("2026-09-09");
        let mut r = act("W9AAA", d + 3600, Some("W7A/MN-001"), Some("KD9TAW"));
        r.ota.my_program = Some("SOTA".into());
        let lb = Logbook {
            minter: Default::default(),
            records: vec![r].into(),
        };
        let acts = lb.activations();
        assert_eq!(acts[0].program.as_deref(), Some("SOTA"));
        assert_eq!(acts[0].reference, "W7A/MN-001");
    }
}

/// The record-identity proofs (`APP_NEXUS_ID`, see [`id`]). The property that matters to the
/// operator is that a row's id is the SAME on every instance and every load, without the two
/// instances talking and without opening the log writing anything — an id is how a change is
/// addressed to THE row, so an id that moves is a change landing on the wrong contact.
#[cfg(test)]
mod record_id_tests {
    use super::*;

    /// A unique scratch directory under the OS temp dir; a static counter keeps concurrent
    /// runs of this module apart (each test wants its own `log.adi` beside its own backups).
    fn scratch_dir() -> std::path::PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("tempo_logid_{}_{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A minimal record. `QsoRecord` has no `Default` and spelling every field per test would
    /// bury what these are about — the id.
    fn rec(call: &str, when: u64) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: None,
            country: None,
            state: None,
            band: "20m".into(),
            freq_mhz: 14.074,
            freq_rx_mhz: None,
            mode: "FT8".into(),
            rst_sent: Some("-10".into()),
            rst_rcvd: Some("-12".into()),
            name: None,
            comment: None,
            notes: None,
            qth: None,
            tx_power: None,
            when_unix: when,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Default::default(),
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    /// A pre-1.14 log: real rows, no `APP_NEXUS_ID` anywhere.
    fn legacy(path: &Path, calls: &[&str]) {
        let mut raw = adif_header();
        for (i, c) in calls.iter().enumerate() {
            raw.push_str(&adif_record(&rec(c, 1_700_000_000 + i as u64)));
        }
        assert!(!raw.contains("APP_NEXUS_ID"), "the fixture is a legacy log");
        std::fs::write(path, raw).unwrap();
    }

    fn ids(lb: &Logbook) -> Vec<RecordId> {
        lb.records().iter().map(|r| r.id.unwrap()).collect()
    }

    /// ★ Opening a log WRITES NOTHING — the ids a load assigns live in memory only. A legacy
    /// log on a read-only stick, or one the operator opens and closes, must come back byte for
    /// byte as it was: id assignment is not a reason to rewrite the operator's file.
    #[test]
    fn opening_a_log_assigns_every_id_and_writes_none_of_them() {
        let dir = scratch_dir();
        let path = dir.join("log.adi");
        legacy(&path, &["W1AW", "K5XYZ", "DL1ABC"]);
        let before = std::fs::read(&path).unwrap();

        let lb = Logbook::load(&path);
        assert_eq!(lb.records().len(), 3);
        assert!(
            lb.records().iter().all(|r| r.id.is_some()),
            "every row leaves the loader with an id"
        );
        assert_eq!(
            std::fs::read(&path).unwrap(),
            before,
            "...and the file is untouched"
        );
    }

    /// R2. The provisional id is a function of the FILE, so every load of one file agrees —
    /// which is the whole point: two instances holding one log name the same row the same way
    /// without talking to each other.
    #[test]
    fn every_load_of_one_file_settles_on_the_same_ids() {
        let dir = scratch_dir();
        let path = dir.join("log.adi");
        legacy(&path, &["W1AW", "K5XYZ", "DL1ABC"]);

        let first = ids(&Logbook::load(&path));
        let second = ids(&Logbook::load(&path));
        assert_eq!(first, second, "one file, one set of ids");
        assert!(
            first
                .iter()
                .all(|id| matches!(id, RecordId::Provisional { .. })),
            "a legacy row is provisional: {first:?}"
        );
        assert_eq!(
            first.iter().collect::<std::collections::HashSet<_>>().len(),
            3,
            "and distinct within the file"
        );
    }

    /// R2. A provisional id hashes the row's text AS THE FILE HOLDS IT, never a re-serialization
    /// of the parsed record — so changing what `adif_record` emits (a new field, a different
    /// order) cannot move the id of a row that was never rewritten.
    #[test]
    fn a_provisional_id_is_the_files_own_text_not_our_serializers() {
        let dir = scratch_dir();
        let path = dir.join("log.adi");
        // Another logger's spelling of one contact: different field order, upper-case band,
        // tags we keep in `extra`. Our own emitter would write none of it this way.
        let row = "<CALL:4>W1AW<QSO_DATE:8>20241101<TIME_ON:6>120000<BAND:3>20M\
                   <MODE:3>FT8<PROGRAMID:5>OTHER<EOR>\n";
        std::fs::write(&path, format!("{}{row}", adif_header())).unwrap();

        let lb = Logbook::load(&path);
        assert_eq!(
            lb.records()[0].id,
            Some(RecordId::Provisional {
                hash: id::fnv1a64(row.trim().as_bytes()),
                ordinal: 0
            }),
            "the id is the file's bytes"
        );
        assert_ne!(
            lb.records()[0].id,
            Some(RecordId::Provisional {
                hash: id::fnv1a64(adif_record(&lb.records()[0]).trim().as_bytes()),
                ordinal: 0
            }),
            "...and this fixture proves it, because our own emitter differs"
        );
    }

    /// The decode is lossy but DETERMINISTIC, so a log carrying bytes that are not UTF-8 — a
    /// note pasted from a Windows-1252 editor is the usual way — still has the same ids at
    /// every load. (The caveat the module header records is the other half: a change to the
    /// DECODER would move an id that was never persisted.)
    #[test]
    fn a_non_utf8_log_settles_on_the_same_ids_at_every_load() {
        let dir = scratch_dir();
        let path = dir.join("log.adi");
        let mut raw = adif_header().into_bytes();
        raw.extend_from_slice(
            b"<CALL:4>W1AW<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20241101<COMMENT:5>caf\xe9!<EOR>\n",
        );
        raw.extend_from_slice(b"<CALL:5>K5XYZ<BAND:3>40m<MODE:3>FT8<QSO_DATE:8>20241102<EOR>\n");
        std::fs::write(&path, &raw).unwrap();
        assert!(
            std::str::from_utf8(&raw).is_err(),
            "the fixture is not UTF-8"
        );

        let first = ids(&Logbook::load(&path));
        assert_eq!(first.len(), 2);
        assert_eq!(first, ids(&Logbook::load(&path)), "stable across loads");
    }

    /// R2. A stamp is an in-memory change; if the process ends before anything rewrites the
    /// file, the file is as it was, so the reload settles on exactly the same ids. Only the
    /// stamp is lost, and a stamp is re-derivable.
    #[test]
    fn a_stamp_that_never_reached_the_file_leaves_the_ids_where_they_were() {
        let dir = scratch_dir();
        let path = dir.join("log.adi");
        legacy(&path, &["W1AW", "K5XYZ"]);

        let before = ids(&Logbook::load(&path));
        let mut lb = Logbook::load(&path);
        assert!(lb.mark_qsl_sent(0, None, 1_700_100_000));
        drop(lb); // ...and the process ends here: nothing was saved.
        assert_eq!(ids(&Logbook::load(&path)), before);
    }

    /// R2. The first rewrite persists every id AS IT IS — a provisional id is written, read
    /// back and kept, never converted to a minted one. From then on the id no longer depends
    /// on the row's text, so an edit cannot move it.
    #[test]
    fn the_first_rewrite_persists_every_id_and_later_loads_read_it_back() {
        let dir = scratch_dir();
        let path = dir.join("log.adi");
        legacy(&path, &["W1AW", "K5XYZ"]);

        let lb = Logbook::load(&path);
        let settled = ids(&lb);
        lb.save(&path).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        for id in &settled {
            assert!(
                text.contains(&format!("<APP_NEXUS_ID:{}>{id}", id.to_string().len())),
                "the rewrite carries {id}"
            );
        }
        let reloaded = Logbook::load(&path);
        assert_eq!(ids(&reloaded), settled, "read back, not re-derived");
        assert!(
            settled
                .iter()
                .all(|id| matches!(id, RecordId::Provisional { .. })),
            "still provisional — a persisted id is never converted"
        );

        // Persisted, the id no longer tracks the text: correct the call and it stays put.
        let mut lb = reloaded;
        let mut fixed = QsoRecord::clone(&lb.records()[0]);
        fixed.call = "W1AWX".into();
        assert!(lb.update_record(0, fixed));
        assert_eq!(lb.records()[0].id, Some(settled[0]), "an edit keeps the id");
        assert_eq!(lb.records()[0].call, "W1AWX");
    }

    /// An import keeps the id a row brings — that is what makes a Nexus export round trip —
    /// unless this log already holds that id, in which case the arriving row is a DIFFERENT
    /// contact and gets one of its own. An id is unique within a log or it addresses nothing.
    #[test]
    fn an_import_keeps_a_free_id_and_re_mints_one_the_log_already_holds() {
        let mut lb = Logbook::new();
        let held = lb.add(rec("W1AW", 1_700_000_000));

        // One arriving row claims the id we already gave W1AW; the other brings a free one.
        let mut clash = rec("K5XYZ", 1_700_000_100);
        clash.id = Some(held);
        let free = RecordId::Minted {
            posid: 9,
            nonce: 0xabc,
            seq: 4,
        };
        let mut brought = rec("DL1ABC", 1_700_000_200);
        brought.id = Some(free);
        let text = format!(
            "{}{}{}",
            adif_header(),
            adif_record(&clash),
            adif_record(&brought)
        );
        let (added, _, _) = lb.import_adif(&text);
        assert_eq!(added.len(), 2, "two new contacts");

        let by = |c: &str| {
            lb.records()
                .iter()
                .find(|r| r.call == c)
                .unwrap()
                .id
                .unwrap()
        };
        assert_eq!(by("W1AW"), held, "the row that had it keeps it");
        assert_ne!(by("K5XYZ"), held, "the clash is re-minted");
        assert_eq!(by("DL1ABC"), free, "a free id survives the import");
        assert_eq!(
            lb.records()
                .iter()
                .filter_map(|r| r.id)
                .collect::<std::collections::HashSet<_>>()
                .len(),
            3,
            "every id unique in the log"
        );
    }

    /// Export → import round trip: a log written out and read into an empty one carries every
    /// row's id through unchanged.
    #[test]
    fn an_export_then_import_round_trips_every_id() {
        let mut lb = Logbook::new();
        for (i, c) in ["W1AW", "K5XYZ", "DL1ABC"].iter().enumerate() {
            lb.add(rec(c, 1_700_000_000 + i as u64));
        }
        let exported = lb.adif();

        let mut fresh = Logbook::new();
        fresh.import_adif(&exported);
        assert_eq!(ids(&fresh), ids(&lb), "the ids came across");
    }

    /// Two instances each gave one row an id of its own (both opened a log that had none, and
    /// one of them rewrote it). Reconciling with the file converges on the smaller id from
    /// either side, so the two instances agree without talking.
    #[test]
    fn two_instances_converge_on_one_id_for_one_row() {
        let mine = RecordId::Minted {
            posid: 1,
            nonce: 2,
            seq: 3,
        };
        let theirs = RecordId::Minted {
            posid: 1,
            nonce: 1,
            seq: 9,
        };
        assert_eq!(RecordId::adopt(mine, theirs), theirs, "theirs is smaller");

        let settle = |ours: RecordId, disk: RecordId| {
            let mut r = rec("W1AW", 1_700_000_000);
            r.id = Some(ours);
            let mut lb = Logbook {
                minter: Default::default(),
                records: vec![r.clone()].into(),
            };
            let mut on_disk = r;
            on_disk.id = Some(disk);
            lb.reconcile_disk(&format!("{}{}", adif_header(), adif_record(&on_disk)));
            assert_eq!(lb.records().len(), 1, "one contact, not two");
            lb.records()[0].id.unwrap()
        };
        assert_eq!(settle(mine, theirs), theirs, "we adopt the smaller");
        assert_eq!(settle(theirs, mine), theirs, "...and so do they");
    }
}

/// What each kind of write COSTS: the watermarks it moves, and — for the narrow classes — the
/// promise that it left row identity alone. A class is a promise to every cache keyed on a
/// watermark, so each promise is a test rather than a comment: naming a write narrower than it
/// is serves a stale answer, and nothing else in the tree would notice.
#[cfg(test)]
mod watermark_tests {
    use super::*;

    /// A minimal record; `QsoRecord` has no `Default` and the fields that matter here are the
    /// four that make a row's identity.
    fn rec_of(call: &str, band: &str, when: u64) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: Some("EN37".into()),
            country: None,
            state: None,
            band: band.into(),
            freq_mhz: 14.074,
            freq_rx_mhz: None,
            mode: "FT8".into(),
            rst_sent: Some("-10".into()),
            rst_rcvd: Some("-12".into()),
            name: None,
            comment: None,
            notes: None,
            qth: None,
            tx_power: None,
            when_unix: when,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Default::default(),
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    fn seeded() -> Logbook {
        let mut lb = Logbook::new();
        lb.add(rec_of("W1AW", "20m", 1_700_000_000));
        lb.add(rec_of("K5XYZ", "20m", 1_700_000_001));
        lb
    }

    /// ⛔ A LOG BUILT FROM A LIST OF RECORDS HOLDS ONE POINTER PER RECORD, AND NOTHING MORE.
    ///
    /// `Records::from` turns a `Vec<QsoRecord>` into a `Vec<Arc<QsoRecord>>`, and Rust's
    /// in-place collection reuses the source buffer for the pointers — keeping the CAPACITY
    /// of 840-byte records for 8-byte pointers. A lifetime log loaded from the store (a `Vec`
    /// grown by doubling) then carried a dead buffer as big as every record's struct for the
    /// whole session: measured 210 MiB at 150,000 contacts, 420 MiB at 500,000. Both loads
    /// go through `Records::from`: the store's (`from_store`) and `log.adi`'s (`load`).
    #[test]
    fn a_log_built_from_records_holds_one_pointer_per_record_and_no_spare_buffer() {
        // Grown by pushing, as `load_all` and the parser grow theirs: spare capacity.
        let mut rows = Vec::new();
        for i in 0..1_000u64 {
            rows.push(rec_of(&format!("K{i}ABC"), "20m", 1_700_000_000 + i));
        }
        assert!(rows.capacity() > rows.len(), "premise: spare capacity");
        let from_store = Logbook::from_store(rows);
        assert_eq!(
            from_store.records.capacity(),
            from_store.records.len(),
            "the store's load keeps a buffer of {} pointers for {} records",
            from_store.records.capacity(),
            from_store.records.len()
        );

        // A folder of this test's own: `load` also leaves its anchor and sweep marker beside
        // the log, and all of it goes with the folder.
        let dir = std::env::temp_dir().join(format!(
            "nexus-records-capacity-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos())
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("log.adi");
        let mut text = adif_header();
        for r in from_store.records() {
            text.push_str(&adif_record_own_log(r));
        }
        std::fs::write(&path, text).unwrap();
        let loaded = Logbook::load(&path);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(loaded.len(), 1_000, "premise: the file loaded");
        assert_eq!(
            loaded.records.capacity(),
            loaded.records.len(),
            "log.adi's load keeps a buffer of {} pointers for {} records",
            loaded.records.capacity(),
            loaded.records.len()
        );
    }

    /// Everything a dupe check, a worked-before sweep or a contest dupe key reads — the row
    /// identity `key_rev` promises to track.
    fn keys(lb: &Logbook) -> Vec<String> {
        lb.records()
            .iter()
            .map(|r| {
                format!(
                    "{}|{}|{}|{}|{:?}",
                    r.call, r.band, r.mode, r.when_unix, r.contest
                )
            })
            .collect()
    }

    /// The four narrow watermarks after a write that began at `from`, in the order
    /// `[content, index, key, shape]`. `content` is asked the way a reader asks it: are the
    /// rows I held still held, unchanged and in order?
    fn moved(lb: &Logbook, from: [u64; 4]) -> [bool; 4] {
        [
            !lb.appended_only_since(from[0]),
            lb.index_rev() != from[1],
            lb.key_rev() != from[2],
            lb.shape_rev() != from[3],
        ]
    }

    fn watermarks(lb: &Logbook) -> [u64; 4] {
        [lb.revision(), lb.index_rev(), lb.key_rev(), lb.shape_rev()]
    }

    type Write = fn(&mut Logbook);

    /// Every classified write, against the watermarks its class allows it to move — and, for
    /// the ones that claim a key-based cache survives them, against the keys themselves.
    #[test]
    fn each_kind_of_write_moves_exactly_the_watermarks_its_class_claims() {
        // (name, write, [content, index, key, shape], may move a row's identity)
        let cases: Vec<(&str, Write, [bool; 4], bool)> = vec![
            (
                "an append",
                |lb| {
                    lb.add(rec_of("DL1ABC", "40m", 1_700_000_100));
                },
                [false, true, true, false],
                true,
            ),
            (
                "an upload stamp",
                |lb| {
                    let pushed = lb.records()[0].as_ref().clone();
                    assert!(lb.stamp_qrz_upload(
                        &pushed,
                        UploadStatus {
                            outcome: UploadOutcome::Accepted,
                            when_unix: 1_700_000_500,
                            detail: None,
                        }
                    ));
                },
                [true, false, false, false],
                false,
            ),
            (
                "a QSL-sent mark",
                |lb| assert!(lb.mark_qsl_sent(0, Some(QslVia::Bureau), 1_700_000_500)),
                [true, false, false, false],
                false,
            ),
            (
                "a QSL card arriving",
                |lb| assert!(lb.mark_qsl_card(0, true, 1_700_000_000)),
                [true, true, false, false],
                false,
            ),
            (
                "an edit",
                |lb| {
                    let mut fixed = lb.records()[0].as_ref().clone();
                    fixed.band = "15m".into();
                    assert!(lb.update_record(0, fixed));
                },
                [true, true, true, true],
                true,
            ),
            (
                "a delete",
                |lb| assert!(lb.delete(0)),
                [true, true, true, true],
                true,
            ),
            (
                "a purge",
                |lb| assert_eq!(lb.clear(), 2),
                [true, true, true, true],
                true,
            ),
        ];

        for (name, write, claims, identity_may_move) in cases {
            let mut lb = seeded();
            let (before, keys_before) = (watermarks(&lb), keys(&lb));
            write(&mut lb);
            assert_ne!(
                lb.revision(),
                before[0],
                "{name}: every write moves the revision"
            );
            let got = moved(&lb, before);
            for (i, mark) in ["content", "index", "key", "shape"].iter().enumerate() {
                assert_eq!(
                    got[i], claims[i],
                    "{name}: {mark}_rev moved={}, its class claims {}",
                    got[i], claims[i]
                );
            }
            if !identity_may_move {
                assert_eq!(
                    keys(&lb),
                    keys_before,
                    "{name}: its class promises a key-based cache survives it, so it must not \
                     have touched a row's identity"
                );
            }
        }
    }

    /// ⭐ THE PROPERTY EVERY NARROW CLASS RESTS ON, pinned by name. `apply_match` is the body
    /// of every report merge, download merge and import upgrade; `stamp_ota_refs` is the
    /// park/summit pull-back. Both take the conservative class today and both are meant to
    /// become `Upgrade` with the store — which is sound only while they leave row IDENTITY
    /// alone, because a cache keyed on `key_rev` (the worked-before sets, the contest DUPE
    /// sweep) then survives them. Give either one a field that touches the call, the band, the
    /// mode, the contact time or the contest exchange and this fails before the narrowing can
    /// serve a stale answer.
    #[test]
    fn the_upgrade_paths_never_touch_a_rows_identity() {
        // `apply_match`: an incoming row differing from ours in every identity field there is,
        // and in every field it IS allowed to copy.
        let mut held = rec_of("W1AW", "20m", 1_700_000_000);
        let identity = format!(
            "{}|{}|{}|{}|{:?}",
            held.call, held.band, held.mode, held.when_unix, held.contest
        );
        let mut inc = rec_of("N0BODY", "80m", 1_700_009_999);
        inc.mode = "SSB".into();
        inc.contest = Some(Box::new(ContestFields {
            session: "s".into(),
            contest_id: "ARRL-FIELD-DAY".into(),
            srx_string: Some("2A WI".into()),
            ..Default::default()
        }));
        inc.confirmed = true;
        inc.award_confirmed = true;
        inc.qsl_rcvd.card = true;
        inc.state = Some("WI".into());
        inc.country = Some("United States".into());
        let mut tally = crate::reconcile::ReconcileSummary::default();
        crate::reconcile::apply_match(&mut held, &inc, &mut tally);
        assert_eq!(
            format!(
                "{}|{}|{}|{}|{:?}",
                held.call, held.band, held.mode, held.when_unix, held.contest
            ),
            identity,
            "apply_match moved a row's identity"
        );
        assert!(
            held.award_confirmed && held.state.is_some() && held.country.is_some(),
            "...and it did upgrade the row, so the check above is not vacuous"
        );

        // `stamp_ota_refs`: a park the operator hunted, pulled back onto the contact.
        let mut lb = seeded();
        let identities = keys(&lb);
        let mut hunted = lb.records()[0].as_ref().clone();
        hunted.ota.their_program = Some("POTA".into());
        hunted.ota.their_ref = Some("US-1234".into());
        // The pull-back file is another logger's, so it carries no id of ours.
        hunted.id = None;
        let (stamped, _, _) =
            lb.stamp_ota_refs(&format!("{}{}", adif_header(), adif_record(&hunted)));
        assert_eq!(
            stamped, 1,
            "the park landed, so the check below is not vacuous"
        );
        assert_eq!(lb.records()[0].ota.their_ref.as_deref(), Some("US-1234"));
        assert_eq!(
            keys(&lb),
            identities,
            "stamp_ota_refs moved a row's identity"
        );
    }

    /// The unclassified write — a `&mut` borrow of the records whose shape this module cannot
    /// see — costs the WIDEST class, so nothing keyed on a watermark can be stale after it.
    /// Narrowing any of these is a deliberate act that fails here first.
    #[test]
    fn a_write_whose_shape_we_cannot_see_costs_every_watermark() {
        let cases: Vec<(&str, Write)> = vec![
            ("a disk reconcile", |lb| {
                let row = rec_of("ZL1ABC", "20m", 1_700_000_900);
                lb.reconcile_disk(&format!("{}{}", adif_header(), adif_record(&row)));
            }),
            ("a report merge", |lb| {
                let mut row = lb.records()[0].as_ref().clone();
                row.award_confirmed = true;
                lb.merge_report(&format!("{}{}", adif_header(), adif_record(&row)));
            }),
            ("an import that upgrades a held row", |lb| {
                let mut row = lb.records()[0].as_ref().clone();
                row.award_confirmed = true;
                let (added, _, merged) =
                    lb.import_adif(&format!("{}{}", adif_header(), adif_record(&row)));
                assert!(added.is_empty(), "the row is already held");
                assert_eq!(merged, 1, "...and the import upgraded it");
            }),
            ("an in-place borrow", |lb| {
                Arc::make_mut(&mut lb.records_mut(OpClass::Structural)[0]).notes =
                    Some("edited".into());
            }),
        ];
        for (name, write) in cases {
            let mut lb = seeded();
            let before = watermarks(&lb);
            write(&mut lb);
            assert_ne!(lb.revision(), before[0], "{name}: the revision");
            let got = moved(&lb, before);
            for (i, mark) in ["content", "index", "key", "shape"].iter().enumerate() {
                assert!(
                    got[i],
                    "{name}: {mark}_rev must move for a write we cannot see the shape of"
                );
            }
        }
    }
}

/// ⭐ **The private note must not leave the machine.** The product makes a two-field promise
/// the wire has to keep: `COMMENT` is labelled "Comment (shared on the QSL)" and `NOTES` is
/// labelled "Private note" (`logbook.row.notes.title` / `.private`, in all five shipped
/// languages, with a "has a private note" ARIA flag beside it in the log row). These tests
/// hold both halves of that promise down — the note is withheld from everything Nexus sends
/// by itself, AND it survives in the operator's own log, which is the half that is easy to
/// break silently.
///
/// Every absence assertion here carries its **positive control in the same invocation**: the
/// shared `COMMENT` marker must be PRESENT in the very bytes the private marker is absent
/// from. Without it a builder that returned an empty string would pass the privacy half
/// perfectly.
#[cfg(test)]
mod private_note_tests {
    use super::*;

    /// The operator's own words, distinctive and alphanumeric so they survive
    /// percent-encoding verbatim and can be searched for in a form body as-is.
    const PRIVATE: &str = "ZZPRIVATEZZ";
    const SHARED: &str = "ZZSHAREDZZ";

    /// Every operator-authored free-text field populated — the classification test below
    /// asserts each one BY VALUE, so a field left `None` here would make its assertion
    /// vacuous rather than failing loudly.
    fn noted() -> QsoRecord {
        let mut r = mk("W1AW");
        r.comment = Some(format!("{SHARED} nice signal"));
        r.notes = Some(format!("{PRIVATE} he is going through a divorce"));
        r.name = Some("Hiram".into());
        r.qth = Some("Newington".into());
        r
    }

    fn mk(call: &str) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: Some("EN37".into()),
            country: None,
            state: None,
            band: "20m".into(),
            freq_mhz: 14.0905,
            freq_rx_mhz: None,
            mode: "FT8".into(),
            rst_sent: Some("-10".into()),
            rst_rcvd: Some("-12".into()),
            name: None,
            qth: None,
            comment: None,
            notes: None,
            tx_power: None,
            when_unix: 1_700_000_000,
            time_off_unix: None,
            confirmed: false,
            award_confirmed: false,
            qsl_rcvd: Default::default(),
            qsl_sent: Default::default(),
            credit_granted: Vec::new(),
            credit_submitted: Vec::new(),
            upload: Default::default(),
            ota: Default::default(),
            time_known: true,
            dxcc: None,
            prop_mode: None,
            sat_name: None,
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    /// Assert on the BYTES a service actually receives: the operator's private words appear
    /// nowhere in them, and — the control, on the same bytes — their shared words do. Checking
    /// the words rather than the `<NOTES:` tag is deliberate: it cannot be defeated by a
    /// different spelling, a different encoding, or the note riding some other field.
    fn assert_withheld(service: &str, body: &str) {
        assert!(
            body.contains(SHARED),
            "{service}: POSITIVE CONTROL FAILED — the shared COMMENT is missing from the \
             payload too, so this test cannot tell a privacy fix from an empty body: {body}"
        );
        assert!(
            !body.contains(PRIVATE),
            "{service}: the operator's PRIVATE note is in the outbound payload: {body}"
        );
    }

    /// The four logbook services whose request body is built in this crate, each through the
    /// real builder the push path calls.
    #[test]
    fn no_logbook_service_receives_the_private_note() {
        let adif = adif_record(&noted());

        assert_withheld(
            "QRZ Logbook",
            &crate::qrz::build_insert_body("KEY", &adif, false),
        );

        assert_withheld(
            "eQSL",
            &crate::eqsl::build_upload_body("KD9TAW", "pw", &adif, Some("Home"), "1.18.0"),
        );

        assert_withheld(
            "HRDLog.net",
            &crate::hrdlog::build_upload_body(&crate::hrdlog::HrdLogQuery {
                callsign: "KD9TAW".into(),
                code: "code".into(),
                app: "Nexus".into(),
                adif: adif.clone(),
            }),
        );

        assert_withheld(
            "ClubLog",
            &crate::clublog::build_realtime_body(&crate::clublog::ClubLogQuery {
                email: "op@example.com".into(),
                password: "pw".into(),
                callsign: "KD9TAW".into(),
                api_key: "key".into(),
                adif: adif.clone(),
            }),
        );

        // Cloudlog/Wavelog and LoTW have no pure body builder in this crate — Cloudlog's JSON
        // is assembled inside the live POST and LoTW's batch is built in `tempo-app` — but both
        // carry exactly this string, so the record itself is the thing to assert on.
        assert_withheld("the outbound ADIF record", &adif);
        assert_withheld(
            "the LoTW-signed record",
            &adif_record_with_station(&noted(), "KD9TAW", "EN37"),
        );
    }

    /// The other half, and the one that is easy to break silently: the operator's OWN log keeps
    /// what they typed. A round trip proves it — write the record as the log writes it, read it
    /// back, and the note is still there.
    #[test]
    fn the_operators_own_log_keeps_the_private_note() {
        let r = noted();
        let own = adif_record_own_log(&r);
        assert!(
            own.contains(PRIVATE),
            "the operator's own log must keep their private note: {own}"
        );
        assert!(own.contains(SHARED), "…and the shared comment: {own}");

        let back = &parse_adif(&(adif_header() + &own))[0];
        assert_eq!(
            back.notes, r.notes,
            "the private note survives the operator's own round trip"
        );
        assert_eq!(back.comment, r.comment, "and so does the comment");
    }

    /// The file exports are the operator saving their own logbook — a backup that silently
    /// dropped every private note would lose the data on the next re-import.
    #[test]
    fn the_file_exports_keep_the_private_note() {
        let mut lb = Logbook::new();
        let mut r = noted();
        r.operator = Some("KD9TAW".into());
        r.ota.my_program = Some("POTA".into());
        r.ota.my_ref = Some("US-1234".into());
        lb.add(r);

        let day = 1_700_000_000 - (1_700_000_000 % 86_400);
        for (what, text) in [
            ("the whole-log export", lb.adif()),
            ("the per-operator export", lb.adif_for_operator("KD9TAW")),
            // The callsign is NOT optional here in practice: `adif_for_activation` matches on
            // `worked_under`, so a record logged under a call and a `None` filter select
            // nothing. Passing it is what makes this row assert anything at all — the
            // positive control caught the empty export when it did not.
            (
                "the per-activation export",
                lb.adif_for_activation("US-1234", day, Some("KD9TAW")),
            ),
        ] {
            assert!(
                text.contains(SHARED),
                "{what}: POSITIVE CONTROL FAILED — the export is empty or has no comment: {text}"
            );
            assert!(
                text.contains(PRIVATE),
                "{what} must keep the operator's private note: {text}"
            );
        }
    }

    /// COMMENT is an ADIF String — one line — where NOTES is the MultilineString. A comment that
    /// holds line breaks (an imported one: the parser keeps what the file had) goes to a service
    /// on one line, each run of breaks a single space. The operator's own log keeps it exactly.
    #[test]
    fn an_uploaded_comment_is_one_line_and_the_own_log_keeps_it() {
        let mut r = mk("W1AW");
        r.comment = Some("first line\nsecond\r\n\r\nthird".into());
        let flat = "first line second third";

        for (what, adif) in [
            ("the outbound ADIF record", adif_record(&r)),
            (
                "the LoTW-signed record",
                adif_record_with_station(&r, "KD9TAW", "EN37"),
            ),
        ] {
            assert!(
                adif.contains(&format!("<COMMENT:{}>{flat}", flat.len())),
                "{what}: the comment must go out on one line: {adif:?}"
            );
            let back = &parse_adif(&(adif_header() + &adif))[0];
            assert_eq!(
                back.comment.as_deref(),
                Some(flat),
                "{what} reads back one line"
            );
        }

        let own = adif_record_own_log(&r);
        let back = &parse_adif(&(adif_header() + &own))[0];
        assert_eq!(
            back.comment, r.comment,
            "the operator's own log keeps the comment as stored"
        );
    }

    /// ⭐ **Nothing unclassified is ever exposed.** Destructuring `QsoRecord` field by field
    /// means a field added later does not COMPILE here until someone decides which side of the
    /// promise it falls on. That is the guard: not that today's six connectors are patched, but
    /// that tomorrow's field and tomorrow's connector cannot quietly opt out.
    ///
    /// The operator-authored free-text fields — the only ones that can carry prose about
    /// another human — are classified individually and asserted by value. The rest are
    /// structural, derived or numeric (a callsign, a band, a timestamp, an upload stamp): they
    /// hold no prose to leak, and they are named here so that adding one is a decision.
    #[test]
    fn every_modelled_field_is_classified_before_it_can_go_outbound() {
        let r = noted();
        let QsoRecord {
            // ---- WITHHELD: the operator's alone, never sent ------------------------------
            notes,
            // ---- SHARED free text: the operator writes it KNOWING it is shared -----------
            comment,
            name,
            qth,
            // ---- Structural / derived / numeric: no operator prose ----------------------
            id: _,
            call: _,
            grid: _,
            country: _,
            state: _,
            band: _,
            freq_mhz: _,
            freq_rx_mhz: _,
            mode: _,
            rst_sent: _,
            rst_rcvd: _,
            tx_power: _,
            when_unix: _,
            time_known: _,
            time_off_unix: _,
            confirmed: _,
            award_confirmed: _,
            qsl_rcvd: _,
            qsl_sent: _,
            credit_granted: _,
            credit_submitted: _,
            upload: _,
            ota: _,
            dxcc: _,
            prop_mode: _,
            sat_name: _,
            operator: _,
            station_callsign: _,
            my_grid: _,
            my_rig: _,
            // Unmodelled ADIF tags, re-emitted verbatim. It can never hold NOTES: the parser
            // CONSUMES every tag it models (`f.remove("NOTES")`) and only the remainder lands
            // here, so the withheld field has no way in through this door.
            extra: _,
            contest: _,
        } = r.clone();

        let outbound = adif_record(&r);

        // A `Vec` rather than an array because the withheld set is a LIST that a later
        // classification joins — today it holds exactly one field.
        let withheld: Vec<(&str, Option<String>)> = vec![("NOTES", notes)];
        for (what, value) in withheld {
            let v = value.expect("the fixture must populate every classified field");
            assert!(
                !outbound.contains(&v),
                "{what} is classified WITHHELD but reached the outbound record: {outbound}"
            );
        }
        for (what, value) in [("COMMENT", comment), ("NAME", name), ("QTH", qth)] {
            let v = value.expect("the fixture must populate every classified field");
            assert!(
                outbound.contains(&v),
                "{what} is classified SHARED but is missing from the outbound record — either \
                 the emitter dropped it or this test has stopped being able to tell: {outbound}"
            );
        }
    }
}

/// ★ SPEC-2 v3 C15: the export rules moved out of [`Logbook`] into [`Export`], [`Operators`] and
/// [`Activations`], so a reader of the logbook store runs them too. Nothing about their output
/// may change: the ruling is that an export is byte-identical. The oracles below are the four
/// export bodies and the two splits AS THEY WERE before the move, verbatim but for `self`, and
/// every export of random logs — ranges bounded at contact times and a second either side,
/// every operator in the log in other spellings, every activation listed and some that are not
/// — is compared with them byte for byte.
#[cfg(test)]
mod export_rule_tests {
    use super::*;

    // ── the oracles: each body as it was before C15 ──────────────────────────

    fn records_in_range_old(
        lb: &Logbook,
        from: Option<u64>,
        to: Option<u64>,
    ) -> impl Iterator<Item = &QsoRecord> {
        lb.records.iter().map(|r| &**r).filter(move |r| {
            from.is_none_or(|f| r.when_unix >= f) && to.is_none_or(|t| r.when_unix <= t)
        })
    }

    fn adif_in_range_old(lb: &Logbook, from_unix: Option<u64>, to_unix: Option<u64>) -> String {
        let mut s = adif_header();
        for r in records_in_range_old(lb, from_unix, to_unix) {
            s.push_str(&adif_record_own_log(r));
        }
        s
    }

    fn operators_old(lb: &Logbook) -> Vec<String> {
        let mut v: Vec<String> = lb
            .records
            .iter()
            .filter_map(|r| r.operator.as_deref())
            .map(|o| o.trim().to_ascii_uppercase())
            .filter(|o| !o.is_empty())
            .collect();
        v.sort();
        v.dedup();
        v
    }

    fn adif_for_operator_old(lb: &Logbook, operator: &str) -> String {
        let want = operator.trim().to_ascii_uppercase();
        let mut s = adif_header();
        for r in &lb.records {
            let is_theirs = r
                .operator
                .as_deref()
                .map(|o| o.trim().to_ascii_uppercase() == want)
                .unwrap_or(false);
            if is_theirs {
                s.push_str(&adif_record_own_log(r));
            }
        }
        s
    }

    fn activations_old(lb: &Logbook) -> Vec<LoggedActivation> {
        type Key = (String, u64, Option<String>);
        type Keys = std::collections::HashSet<hot::PotaKey>;
        let mut seen: std::collections::HashMap<Key, (Option<String>, Keys)> =
            std::collections::HashMap::new();
        for r in &lb.records {
            let call = worked_under(r);
            let day = day_start(r.when_unix);
            for reference in my_refs(r) {
                let slot = seen.entry((reference, day, call.clone())).or_default();
                if slot.0.is_none() {
                    slot.0 = r
                        .ota
                        .my_program
                        .as_deref()
                        .map(|p| p.trim().to_ascii_uppercase())
                        .filter(|p| !p.is_empty());
                }
                slot.1.insert(hot::pota_key(&r.call, &r.band, &r.mode));
            }
        }
        let mut out: Vec<LoggedActivation> = seen
            .into_iter()
            .map(|((reference, day_start_unix, callsign), (program, keys))| {
                let (y, mo, d, ..) = datetime_utc(day_start_unix);
                LoggedActivation {
                    program,
                    reference,
                    day_start_unix,
                    date: format!("{y:04}-{mo:02}-{d:02}"),
                    callsign,
                    qsos: keys.len(),
                }
            })
            .collect();
        out.sort_by(|a, b| {
            b.day_start_unix
                .cmp(&a.day_start_unix)
                .then_with(|| a.reference.cmp(&b.reference))
                .then_with(|| a.callsign.cmp(&b.callsign))
        });
        out
    }

    fn adif_for_activation_old(
        lb: &Logbook,
        reference: &str,
        day_start_unix: u64,
        callsign: Option<&str>,
    ) -> String {
        let want = reference.trim().to_ascii_uppercase();
        let day = day_start(day_start_unix);
        let want_call = callsign
            .map(|c| c.trim().to_ascii_uppercase())
            .filter(|c| !c.is_empty());
        let mut s = adif_header();
        if want.is_empty() {
            return s;
        }
        for r in &lb.records {
            if r.when_unix < day || r.when_unix >= day + 86_400 {
                continue;
            }
            if worked_under(r) != want_call {
                continue;
            }
            if !my_refs(r).contains(&want) {
                continue;
            }
            let mut one = QsoRecord::clone(r);
            one.ota.my_ref = Some(want.clone());
            s.push_str(&adif_record_own_log(&one));
        }
        s
    }

    fn csv_in_range_old(lb: &Logbook, from_unix: Option<u64>, to_unix: Option<u64>) -> String {
        let mut s = String::from(
            "Call,Grid,Band,Freq_MHz,Mode,RST_Sent,RST_Rcvd,Name,QTH,Comment,DateTimeUTC,Confirmed\n",
        );
        for r in records_in_range_old(lb, from_unix, to_unix) {
            let (y, mo, d, h, mi, se) = datetime_utc(r.when_unix);
            let dt = format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{se:02}Z");
            let cells = [
                csv_cell(&r.call),
                csv_cell(r.grid.as_deref().unwrap_or("")),
                csv_cell(&r.band),
                format!("{:.6}", r.freq_mhz),
                csv_cell(&r.mode),
                csv_cell(r.rst_sent.as_deref().unwrap_or("")),
                csv_cell(r.rst_rcvd.as_deref().unwrap_or("")),
                csv_cell(r.name.as_deref().unwrap_or("")),
                csv_cell(r.qth.as_deref().unwrap_or("")),
                csv_cell(r.comment.as_deref().unwrap_or("")),
                dt,
                if r.confirmed { "Y" } else { "N" }.to_string(),
            ];
            s.push_str(&cells.join(","));
            s.push('\n');
        }
        s
    }

    // ── random logs ──────────────────────────────────────────────────────────

    /// A seeded xorshift: the same log for the same seed, every run.
    struct Gen(u64);
    impl Gen {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n.max(1) as u64) as usize
        }
        fn pick<'a>(&mut self, from: &[&'a str]) -> &'a str {
            from[self.below(from.len())]
        }
        fn maybe(&mut self, from: &[&str]) -> Option<String> {
            let i = self.below(from.len() + 1);
            from.get(i).map(|s| s.to_string())
        }
    }

    /// Three UTC days, starting on a day boundary.
    const DAY0: u64 = 1_788_220_800;

    fn random_log(g: &mut Gen) -> Logbook {
        let mut lb = Logbook::default();
        let n = g.below(60);
        for i in 0..n {
            // Every contact on one of three days; some exactly at midnight or a second before.
            let when = match g.below(4) {
                0 => DAY0 + 86_400 * g.below(3) as u64,
                1 => DAY0 + 86_400 * (1 + g.below(2) as u64) - 1,
                _ => DAY0 + g.below(3 * 86_400) as u64,
            };
            let mut r = parse_adif(
                "<CALL:4>W1AW<QSO_DATE:8>20260901<TIME_ON:6>120000<BAND:3>20m<MODE:3>FT8<EOR>",
            )
            .remove(0);
            r.id = Some(RecordId::Provisional {
                hash: i as u64,
                ordinal: 0,
            });
            r.call = g
                .pick(&["W1AW", "K2DEF", "VE3XYZ", "JA1ABC/P", "DL2ZZZ"])
                .into();
            r.band = g.pick(&["20m", "40m", "2m"]).into();
            r.mode = g.pick(&["FT8", "SSB", "CW"]).into();
            r.freq_mhz = [14.074, 7.0305, 144.174][g.below(3)];
            r.when_unix = when;
            r.grid = g.maybe(&["FN31", "EM10ab", ""]);
            r.name = g.maybe(&["José", "Bob, Jr.", "say \"hi\""]);
            r.qth = g.maybe(&["Line\nbreak", "Paris"]);
            r.comment = g.maybe(&["a,b", "plain", ""]);
            r.notes = g.maybe(&["private note"]);
            r.rst_sent = g.maybe(&["-10", "59"]);
            r.rst_rcvd = g.maybe(&["-15", "599"]);
            r.confirmed = g.below(2) == 0;
            r.operator = g.maybe(&["w1abc", " W1ABC ", "K9OP", "", "   "]);
            r.station_callsign = g.maybe(&["KD9TAW", " kd9taw", "N0CLUB", ""]);
            r.ota.my_ref = g.maybe(&["US-1234", "us-1234,US-5678", "US-5678; ", " ; ", ""]);
            r.ota.my_program = g.maybe(&["pota", "SOTA", ""]);
            r.extra = if g.below(3) == 0 {
                vec![("APP_OTHER_X".into(), "1".into())]
            } else {
                Vec::new()
            };
            lb.records.push(r);
        }
        lb
    }

    /// ★ Every export of 60 random logs, and both splits, byte for byte as before the move.
    #[test]
    fn every_export_and_split_is_what_it_was() {
        let mut compared = 0usize;
        let mut nonempty = 0usize;
        for seed in 1..=60u64 {
            let mut g = Gen(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let lb = random_log(&mut g);
            // Ranges: open, and bounded at every contact's time and a second either side.
            let mut bounds: Vec<Option<u64>> = vec![None];
            for r in lb.records.iter().take(6) {
                bounds.extend([r.when_unix - 1, r.when_unix, r.when_unix + 1].map(Some));
            }
            for &from in &bounds {
                for &to in &bounds {
                    assert_eq!(
                        lb.adif_in_range(from, to),
                        adif_in_range_old(&lb, from, to),
                        "seed {seed}: adif {from:?}..{to:?}"
                    );
                    assert_eq!(
                        lb.csv_in_range(from, to),
                        csv_in_range_old(&lb, from, to),
                        "seed {seed}: csv {from:?}..{to:?}"
                    );
                    compared += 2;
                }
            }
            assert_eq!(lb.adif(), adif_in_range_old(&lb, None, None));
            assert_eq!(lb.csv(), csv_in_range_old(&lb, None, None));
            assert_eq!(lb.operators(), operators_old(&lb), "seed {seed}: operators");
            let mut ops = operators_old(&lb);
            ops.extend(["w1abc", " W1ABC", "nobody", "", " "].map(String::from));
            for op in &ops {
                let got = lb.adif_for_operator(op);
                assert_eq!(got, adif_for_operator_old(&lb, op), "seed {seed}: {op:?}");
                nonempty += usize::from(got != adif_header());
                compared += 1;
            }
            let listed = activations_old(&lb);
            assert_eq!(lb.activations(), listed, "seed {seed}: activations");
            let mut asks: Vec<(String, u64, Option<String>)> = listed
                .iter()
                .map(|a| (a.reference.clone(), a.day_start_unix, a.callsign.clone()))
                .collect();
            asks.extend([
                ("us-1234".into(), DAY0 + 3_600, Some(" kd9taw ".into())),
                ("US-5678".into(), DAY0 + 86_400, None),
                ("".into(), DAY0, Some("KD9TAW".into())),
                ("US-9999".into(), DAY0, Some("KD9TAW".into())),
            ]);
            for (reference, day, call) in &asks {
                let got = lb.adif_for_activation(reference, *day, call.as_deref());
                assert_eq!(
                    got,
                    adif_for_activation_old(&lb, reference, *day, call.as_deref()),
                    "seed {seed}: {reference:?} {day} {call:?}"
                );
                nonempty += usize::from(got != adif_header());
                compared += 1;
            }
        }
        // Premises, so the comparisons above were not all of empty files.
        assert!(compared > 20_000, "{compared}");
        assert!(nonempty > 200, "the splits held contacts: {nonempty}");
    }
}
