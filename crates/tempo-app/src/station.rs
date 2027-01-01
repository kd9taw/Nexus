//! Station-wide state — the half of the engine that belongs to the OPERATOR, not to a radio.
//!
//! [`Engine`](crate::engine::Engine) mixes two kinds of state: things that are true of the
//! STATION (one logbook, one ADIF file, one connector-upload funnel, one DXCC table, one
//! POTA activation, one PC clock) and things that are true of ONE RECEIVE/TRANSMIT CHAIN
//! (this waterfall, this slot clock, this dial, this TX queue). Only the second kind can
//! meaningfully exist more than once.
//!
//! `StationCore` is the first kind, lifted out verbatim. Today [`Engine`](crate::engine::Engine)
//! owns exactly one by value and the chain count is hard-capped at one, so this is a pure
//! relocation with no behavior change — the point is that the seam now EXISTS and the
//! compiler enforces which side each field is on. When a second chain arrives, N engines
//! share one core instead of each growing a divergent copy of the operator's log.
//!
//! What is deliberately NOT here: `settings`, `app` (identity/roster/conversations),
//! `pending_log`, `highlights`, `clear_tick`, `work_tick`, `broker_ptt` and `radio_live`.
//! Each is genuinely both-sided and needs a design ruling, not a default; they stay on
//! [`Engine`](crate::engine::Engine) untouched.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tempo_core::logbook::hot::{HotIndex, HotKeys, RowPair};
use tempo_core::logbook::writer::Change;
use tempo_core::logbook::{
    FieldEdit, LogOp, Logbook, Minter, OpClass, QsoEdit, QsoRecord, RecordId, RowAfter,
    UploadService, Watermarks, WorkedSince,
};

use crate::logstore::{LogStore, Opened, SessionRows};

use crate::engine::{
    now_unix_secs, LotwResolver, PendingUpload, HUNT_TTL_SECS, MAX_UPLOAD_RETRIES, SSTV_GALLERY_CAP,
};

/// How many uploads the connector queue holds. See [`StationCore::enqueue_upload`] for what
/// goes when it is full.
const UPLOAD_QUEUE_CAP: usize = 256;

/// One contact of a LoTW upload batch, as TQSL was handed it. See
/// [`StationCore::stamp_lotw_batch`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LotwSigned {
    id: tempo_core::logbook::RecordId,
    fingerprint: u64,
}

impl LotwSigned {
    /// The contact `r` as a batch hands it to TQSL: its id and its fingerprint. `None` for a row
    /// with no id, which could not be named later — every row the log holds carries one.
    pub fn of(r: &QsoRecord) -> Option<LotwSigned> {
        Some(LotwSigned {
            id: r.id?,
            fingerprint: lotw_fingerprint(r),
        })
    }
}

/// What [`StationCore::stamp_lotw_batch`] did with a batch.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LotwStamped {
    /// Contacts stamped with the batch's outcome.
    pub stamped: usize,
    /// Contacts still in the log that changed after TQSL was handed them — not stamped.
    pub changed: usize,
    /// Contacts no longer in the log.
    pub gone: usize,
    /// Contacts whose result could not be recorded at all: the logbook could not be read, or
    /// kept changing under the stamp ([`RowRefusal::Busy`]). They stay unsent, and the next
    /// batch signs them again (LoTW dedupes what it already has).
    pub unrecorded: usize,
}

/// What the confirmation diagnostics read ([`StationCore::diagnostics_inputs`]), held apart
/// from the engine so the diagnosis — a pass over the whole log with a DXCC lookup per contact —
/// runs with the engine lock released, reading the log from the store (SPEC-2 v3 C14).
#[derive(Debug, Clone)]
pub struct DiagnosticsInputs {
    rows: crate::logstore::LogRows,
    recents: Vec<tempo_core::reconcile::ReconcileSummary>,
}

/// What the diagnosis reads of each contact: [`tempo_core::diagnostics::DiagRow`]'s fields —
/// the four confirmation channels are what `confirmed` and `award_confirmed` are read from.
const DIAGNOSIS: tempo_core::logbook::sqlite::Narrow = tempo_core::logbook::sqlite::Narrow {
    columns: &[
        "call",
        "band",
        "mode",
        "when_unix",
        "state",
        "qsl_card_rcvd_raw",
        "lotw_rcvd_raw",
        "eqsl_rcvd_raw",
        "qrz_status_raw",
        "credit_granted",
    ],
    uploads: true,
};

impl DiagnosticsInputs {
    /// How many contacts the log holds — a count, not a read of them.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub fn log_len(&self) -> Result<usize, String> {
        self.rows
            .count()
            .map(|(n, _)| usize::try_from(n).unwrap_or(usize::MAX))
            .map_err(|e| e.to_string())
    }

    /// The diagnosis, exactly as [`StationCore::confirmation_diagnostics`] has always made it,
    /// and how many contacts it diagnosed — every index in the report is a position among them.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub fn diagnose(
        &self,
        now: i64,
        resolve: impl Fn(&str) -> Option<String>,
    ) -> Result<(tempo_core::diagnostics::DiagnosticsReport, usize), String> {
        let (report, rows, _) = self.diagnosis(now, resolve)?;
        Ok((report, rows.len()))
    }

    /// [`Self::diagnose`] for the desktop: every contact the report points at named by its id,
    /// and each diagnosed contact shown as its list shows it (SPEC-2 v2 §3, C17a), so the Awards
    /// view asks for a row and uploads by id with no log held. The Remote's report is sent as
    /// [`Self::diagnose`] makes it: its page admits no key it does not know.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub fn diagnose_named(
        &self,
        now: i64,
        resolve: impl Fn(&str) -> Option<String>,
    ) -> Result<crate::dto::DiagnosticsReportDto, String> {
        let (report, rows, ids) = self.diagnosis(now, resolve)?;
        let mut named = crate::dto::DiagnosticsReportDto::from(report);
        named.name_rows(&rows, &ids);
        Ok(named)
    }

    /// The one pass both make: the report, and what it read of each contact — its row and its
    /// id — in log order, where every index in the report points.
    #[allow(clippy::type_complexity)] // one pass's three results, taken apart by its two callers
    fn diagnosis(
        &self,
        now: i64,
        resolve: impl Fn(&str) -> Option<String>,
    ) -> Result<
        (
            tempo_core::diagnostics::DiagnosticsReport,
            Vec<tempo_core::diagnostics::DiagRow>,
            Vec<Option<RecordId>>,
        ),
        String,
    > {
        tempo_core::logbook::io_fence::whole_log_off_engine_lock("the confirmation diagnostics");
        let mut rows = Vec::new();
        let mut ids = Vec::new();
        let mut entities = Vec::new();
        self.rows
            .each(
                DIAGNOSIS,
                tempo_core::logbook::sqlite::Scope::All,
                tempo_core::logbook::sqlite::Order::Log,
                &mut |r| {
                    entities.push(resolve(&r.call));
                    rows.push(tempo_core::diagnostics::DiagRow::from(r));
                    ids.push(r.id);
                    std::ops::ControlFlow::Continue(())
                },
            )
            .map_err(|e| e.to_string())?
            // Never a diagnosis without a contact logged before it was asked (P4).
            .or_refuse()?;
        let recents: Vec<&tempo_core::reconcile::ReconcileSummary> = self.recents.iter().collect();
        let report = tempo_core::diagnostics::diagnose_rows(
            &rows,
            &entities,
            &recents,
            now,
            &tempo_core::diagnostics::DiagCfg::default(),
        );
        Ok((report, rows, ids))
    }
}

/// The catch-up sweep's pick (#290): the first `room` logged contacts, in log order, whose
/// upload on one of `legs` has NOT succeeded — never stamped, or stamped a failure — each with
/// the legs it is short of ([`unsent_legs`]). Read from the store: every contact's stamps, then
/// only the chosen contacts, whole, since it is the whole record an upload sends.
///
/// ⛔ Only the legs that leave a per-QSO upload stamp can be swept — see [`unsent_legs`] for
/// which three, and why the other four are refused. Asking for only those picks nothing.
///
/// ⚠️ It reads the store: never under the Engine lock. Take `rows` ([`StationCore::log_rows`])
/// and `room` ([`StationCore::catch_up_room`]) under it, and queue what this picks with
/// [`StationCore::requeue_catch_up`]. A contact another change removes between the two reads
/// is simply not picked; the next sweep looks again.
///
/// A contact made before a service's start point ([`UploadStart`]) is not owed to it: the
/// operator answered "Only contacts made from now on" when the login was first saved.
pub fn catch_up_records(
    rows: &crate::logstore::LogRows,
    legs: u8,
    room: usize,
    start: UploadStart,
) -> Result<Vec<(QsoRecord, u8)>, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Narrow, Order, Scope};
    const STAMPS: Narrow = Narrow {
        columns: &["when_unix"],
        uploads: true,
    };
    if room == 0 {
        return Ok(Vec::new());
    }
    let mut owed: Vec<(tempo_core::logbook::RecordId, u8)> = Vec::new();
    rows.each(STAMPS, Scope::All, Order::Log, &mut |r| {
        match (unsent_legs(r, start.open_legs(legs, r.when_unix)), r.id) {
            (0, _) | (_, None) => {}
            (legs, Some(id)) => owed.push((id, legs)),
        }
        if owed.len() >= room {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    })
    .map_err(|e| e.to_string())?;
    let ids: Vec<tempo_core::logbook::RecordId> = owed.iter().map(|(id, _)| *id).collect();
    let short_of: HashMap<tempo_core::logbook::RecordId, u8> = owed.into_iter().collect();
    let (whole, _) = rows.rows_by_ids(&ids).map_err(|e| e.to_string())?;
    Ok(whole
        .into_iter()
        .filter_map(|r| {
            let legs = r.id.and_then(|id| short_of.get(&id).copied())?;
            Some((r, legs))
        })
        .collect())
}

/// How many logged contacts have not been sent on `legs` ([`unsent_legs`]), whatever the start
/// points say: the number the first login saved for a service asks about ("Send N contacts not
/// yet sent to QRZ Logbook?"), whose answer sets or clears that service's start point. Read from
/// the store, so never under the Engine lock (as [`catch_up_records`]).
pub fn backlog_count(rows: &crate::logstore::LogRows, legs: u8) -> Result<usize, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Narrow, Order, Scope};
    const STAMPS: Narrow = Narrow {
        columns: &[],
        uploads: true,
    };
    let mut n = 0usize;
    rows.each(STAMPS, Scope::All, Order::Log, &mut |r| {
        if unsent_legs(r, legs) != 0 {
            n += 1;
        }
        ControlFlow::Continue(())
    })
    .map_err(|e| e.to_string())?;
    Ok(n)
}

/// Where each service's automatic uploads start, in Unix seconds: a contact made before a
/// service's start point is never sent to it automatically. Kept beside the shared log
/// ([`crate::upload_start`]), so every window sharing the log honours the same ones. `None` is no
/// start point, every contact not yet sent is owed: what every station had before, and still has
/// unless it answered "Only contacts made from now on" when it first saved a login.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct UploadStart {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qrz: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clublog: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eqsl: Option<u64>,
}

impl UploadStart {
    /// The start points an earlier build of this change left in one window's settings file
    /// ([`Settings::qrz_logbook_upload_from`](crate::settings::Settings::qrz_logbook_upload_from)),
    /// to be moved beside the log.
    pub fn left_in(s: &crate::settings::Settings) -> Self {
        Self {
            qrz: s.qrz_logbook_upload_from,
            clublog: s.clublog_upload_from,
            eqsl: s.eqsl_upload_from,
        }
    }

    /// The start point of the one service on `leg`.
    pub fn of_leg(&self, leg: u8) -> Option<u64> {
        use crate::engine::upload_legs as l;
        match leg {
            l::QRZ => self.qrz,
            l::CLUBLOG => self.clublog,
            l::EQSL => self.eqsl,
            _ => None,
        }
    }

    /// The operator's answer to the first login's question for the service on `leg`: "Send them"
    /// (`send_old`) clears its start point; "Only contacts made from now on" puts it at `now_unix`,
    /// or keeps an earlier one already there (operator ruling "Keep the earlier point"), so a
    /// contact made between two answers that never reached the service is still owed.
    pub fn answer(&mut self, leg: u8, send_old: bool, now_unix: u64) {
        use crate::engine::upload_legs as l;
        let slot = match leg {
            l::QRZ => &mut self.qrz,
            l::CLUBLOG => &mut self.clublog,
            l::EQSL => &mut self.eqsl,
            _ => return,
        };
        *slot = if send_old {
            None
        } else {
            Some(slot.map_or(now_unix, |held| held.min(now_unix)))
        };
    }

    /// Each service's earlier start point of the two, or the one there is.
    pub fn keep_earliest(self, other: Self) -> Self {
        let early = |a: Option<u64>, b: Option<u64>| match (a, b) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        Self {
            qrz: early(self.qrz, other.qrz),
            clublog: early(self.clublog, other.clublog),
            eqsl: early(self.eqsl, other.eqsl),
        }
    }

    /// `other`'s start point only for a service that has none here.
    pub fn fill_from(self, other: Self) -> Self {
        Self {
            qrz: self.qrz.or(other.qrz),
            clublog: self.clublog.or(other.clublog),
            eqsl: self.eqsl.or(other.eqsl),
        }
    }

    /// Which of `legs` a contact made at `when_unix` may still be sent on automatically: all of
    /// them, less each service whose start point is after it.
    pub fn open_legs(&self, legs: u8, when_unix: u64) -> u8 {
        use crate::engine::upload_legs as l;
        let mut open = legs;
        for (leg, from) in [
            (l::QRZ, self.qrz),
            (l::CLUBLOG, self.clublog),
            (l::EQSL, self.eqsl),
        ] {
            if from.is_some_and(|from| when_unix < from) {
                open &= !leg;
            }
        }
        open
    }
}

/// Fill a contact's country and state from the station's resolvers where it carries none —
/// what every insert does before it writes (SPEC-2 v3 D2-A), so the store holds exactly what
/// every screen shows. The record's own values always win, and a resolver that cannot place the
/// call leaves the field empty. The same rule `Engine::log_qso` applies to a contact it logs.
///
/// The country follows the contact's DXCC number where it carries one ([`country_from`]): K1N
/// arriving with 182 is filled as Navassa Island, not as the United States its call names.
///
/// Never the state of a contact with a hunted park or summit ([`call_places_state`]).
#[allow(clippy::type_complexity)]
pub(crate) fn fill_with(
    r: &mut QsoRecord,
    country: Option<&(dyn Fn(&str) -> Option<String> + Send + Sync)>,
    number: Option<&DxccCountry>,
    state: Option<&(dyn Fn(&str, Option<&str>) -> Option<String> + Send + Sync)>,
) {
    if r.country.is_none() {
        r.country = country_from(number, country, &r.call, r.dxcc);
    }
    if r.state.is_none() && call_places_state(r) {
        r.state = state.and_then(|resolve| resolve(&r.call, r.grid.as_deref()));
    }
}

/// Whether a contact's missing state may be filled from its callsign. Not for one with a hunted
/// park or summit: the park places that contact, and the call places only where the activator
/// LIVES (their licence's address). The log funnel gave it the park's state when it was logged;
/// one without a state is a park on a state line the operator has not picked, or a contact from
/// before the park's state was known, and filling it from the call is the error the park's state
/// replaced. The operator picks it, or the Logbook's park-state check offers the park's own.
pub(crate) fn call_places_state(r: &QsoRecord) -> bool {
    r.ota.their_ref.is_none()
}

/// Fill every contact of `log` — a log nothing holds yet — with its country and state from the
/// resolvers where it carries none ([`fill_with`]'s rule, row by row): the 1.13 path's load fills
/// its rows so before they go into the store in memory (SPEC-2 v3 C19). Whether anything was
/// filled. Resolved first and written only if something resolved: a mutable borrow of the rows
/// marks the log rewritten, which every view reads as a whole new log.
#[allow(clippy::type_complexity)]
fn fill_loaded(
    log: &mut Logbook,
    country: Option<&(dyn Fn(&str) -> Option<String> + Send + Sync)>,
    number: Option<&DxccCountry>,
    state: Option<&(dyn Fn(&str, Option<&str>) -> Option<String> + Send + Sync)>,
) -> bool {
    let fills: Vec<(usize, Option<String>, Option<String>)> = log
        .records()
        .iter()
        .enumerate()
        .filter_map(|(i, r)| {
            let c = r
                .country
                .is_none()
                .then(|| country_from(number, country, &r.call, r.dxcc))
                .flatten();
            let st = (r.state.is_none() && call_places_state(r))
                .then(|| state.and_then(|f| f(&r.call, r.grid.as_deref())))
                .flatten();
            (c.is_some() || st.is_some()).then_some((i, c, st))
        })
        .collect();
    if fills.is_empty() {
        return false;
    }
    // An upgrade: a filled country or state is content an index and a needs fold read, and no
    // row moves.
    let rows = log.records_mut(OpClass::Upgrade);
    for (i, c, st) in fills {
        let r = Arc::make_mut(&mut rows[i]);
        if c.is_some() {
            r.country = c;
        }
        if st.is_some() {
            r.state = st;
        }
    }
    true
}

/// One fill the background job found for a stored contact that lacked it — see
/// [`StationCore::apply_log_fills`]. `None` is "nothing found", never "clear it".
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogFill {
    /// The contact.
    pub id: tempo_core::logbook::RecordId,
    /// Its country, if it had none and the resolver placed the call.
    pub country: Option<String>,
    /// Its state, if it had none and the resolver placed the call.
    pub state: Option<String>,
}

/// A LoTW batch's measure of "the contact that was signed": the row as the upload serialises
/// it — [`tempo_core::logbook::adif_record`], the outbound form, so a private note the upload
/// withholds is no part of it — hashed, WITHOUT its connector stamps: another connector on
/// auto-upload stamping the contact while TQSL runs changes nothing LoTW received. The station
/// fields a location-in-ADIF upload adds come from Settings, not from the row, and are no part
/// of it either.
fn lotw_fingerprint(r: &QsoRecord) -> u64 {
    use std::hash::Hasher;
    let mut row = r.clone();
    row.upload = Default::default();
    let mut h = std::hash::DefaultHasher::new();
    h.write(tempo_core::logbook::adif_record(&row).as_bytes());
    h.finish()
}

/// Whether a contact is owed to LoTW: award-unconfirmed AND either never uploaded or a prior
/// bounce. `UploadState` IS the per-QSO cursor — Pending/Accepted/Duplicate are excluded (don't
/// re-send).
///
/// LoTW matches on both operators' times agreeing (±30 min): a record with NO known time can
/// never match, so signing and sending it just parks it at LoTW as unmatched forever — and,
/// being re-sendable, it kept the "Upload to LoTW (N)" count from ever clearing.
///
/// THE rule, as [`lotw_unsent`] asks it of the store.
pub fn owed_to_lotw(r: &QsoRecord) -> bool {
    !r.award_confirmed
        && r.upload.lotw.as_ref().is_none_or(|s| !s.outcome.is_sent())
        && r.time_known
}

/// What [`owed_to_lotw`] reads of each contact: the four confirmation channels (which
/// `award_confirmed` is read from), whether its time is known, and the upload stamps.
const OWED_TO_LOTW: tempo_core::logbook::sqlite::Narrow = tempo_core::logbook::sqlite::Narrow {
    columns: &[
        "time_known",
        "qsl_card_rcvd_raw",
        "lotw_rcvd_raw",
        "eqsl_rcvd_raw",
        "qrz_status_raw",
    ],
    uploads: true,
};

/// The contacts owed to LoTW ([`owed_to_lotw`]), whole, in log order — the default batch an
/// upload signs, read from the store (SPEC-2 v3 C15) with the Engine lock released: a narrow
/// pass names them, and they are read whole by id.
///
/// ⚠️ It reads the store: never under the Engine lock. Take `rows` ([`StationCore::log_rows`])
/// under it. A contact another change removes between the two reads is simply not in the
/// batch; a change still on its way to the store is in the next batch.
pub fn lotw_unsent(rows: &crate::logstore::LogRows) -> Result<Vec<QsoRecord>, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Order, Scope};
    let mut owed = Vec::new();
    rows.each(OWED_TO_LOTW, Scope::All, Order::Log, &mut |r| {
        if let Some(id) = r.id.filter(|_| owed_to_lotw(r)) {
            owed.push(id);
        }
        ControlFlow::Continue(())
    })
    .map_err(|e| e.to_string())?;
    let (whole, _) = rows.rows_by_ids(&owed).map_err(|e| e.to_string())?;
    // The rows as they stand at the second read: one a change settled meanwhile is not owed.
    Ok(whole.into_iter().filter(owed_to_lotw).collect())
}

/// What [`lotw_sat_band_fixes`] reads of each contact: what [`tempo_core::lotw_sat_fix::sat_band_fix`]
/// asks — the satellite tag, the band and both frequencies, whether its time is known, the
/// confirmations (`award_confirmed` is read from them) and the upload stamps.
const SAT_BAND_FIX: tempo_core::logbook::sqlite::Narrow = tempo_core::logbook::sqlite::Narrow {
    columns: &[
        "band",
        "freq_mhz",
        "freq_rx_mhz",
        "prop_mode",
        "sat_name",
        "time_known",
        "qsl_card_rcvd_raw",
        "lotw_rcvd_raw",
        "eqsl_rcvd_raw",
        "qrz_status_raw",
    ],
    uploads: true,
};

/// #163: the past satellite contacts that went to LoTW with the wrong band — the downlink's — and
/// can go again corrected ([`tempo_core::lotw_sat_fix::sat_band_fix`]), by id, in log order. What
/// the LoTW controls offer; nothing is changed or sent until the operator takes the offer.
///
/// ⚠️ It reads the store: never under the Engine lock, as [`lotw_unsent`].
pub fn lotw_sat_band_fixes(rows: &crate::logstore::LogRows) -> Result<Vec<RecordId>, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Order, Scope};
    let mut ids = Vec::new();
    rows.each(SAT_BAND_FIX, Scope::All, Order::Log, &mut |r| {
        if let Some(id) =
            r.id.filter(|_| tempo_core::lotw_sat_fix::sat_band_fix(r).is_some())
        {
            ids.push(id);
        }
        ControlFlow::Continue(())
    })
    .map_err(|e| e.to_string())?;
    Ok(ids)
}

/// The contacts `ids` names, whole and read from the store, in the order `ids` names them — what
/// a LoTW batch chosen by id signs, as the log in memory answered the same ids: a contact the log
/// no longer holds is left out, and one named twice is there twice.
///
/// ⚠️ It reads the store: never under the Engine lock, as [`lotw_unsent`].
pub fn rows_named(
    rows: &crate::logstore::LogRows,
    ids: &[RecordId],
) -> Result<Vec<QsoRecord>, String> {
    let (found, _) = rows.rows_by_ids(ids).map_err(|e| e.to_string())?;
    let by_id: HashMap<RecordId, QsoRecord> =
        found.into_iter().filter_map(|r| Some((r.id?, r))).collect();
    Ok(ids.iter().filter_map(|id| by_id.get(id).cloned()).collect())
}

/// Whether any contact is owed to LoTW — the automatic batch's question before it starts TQSL,
/// answered from the store at the first one owed.
///
/// ⚠️ It reads the store: never under the Engine lock, as [`lotw_unsent`].
pub fn lotw_owed(rows: &crate::logstore::LogRows) -> Result<bool, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Order, Scope};
    let mut any = false;
    rows.each(OWED_TO_LOTW, Scope::All, Order::Log, &mut |r| {
        any = owed_to_lotw(r);
        if any {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    })
    .map_err(|e| e.to_string())?;
    Ok(any)
}

/// `r` as an upload or an export carries it, where that is not the record as stored: its `MY_CNTY`
/// in the form TQSL takes for the country it was made from, or left out (#730,
/// [`crate::settings::station_profiles::county_sent`]). `None`: as it is. The country is that of
/// the call the contact was made under (`live_call` where it names none), by `entity`. The log is
/// not changed.
pub fn with_county_sent(r: &QsoRecord, live_call: &str, entity: &DxccResolve) -> Option<QsoRecord> {
    let stored = tempo_core::logbook::record_field(r, "MY_CNTY")?;
    let call = r
        .station_callsign
        .as_deref()
        .filter(|c| !c.trim().is_empty())
        .unwrap_or(live_call);
    let sent =
        crate::settings::station_profiles::county_sent(call, entity(call).as_deref(), stored);
    if sent == Some(stored) {
        return None;
    }
    let mut out = r.clone();
    out.extra.retain(|(k, _)| k != "MY_CNTY");
    if let Some(c) = out.contest.as_deref_mut() {
        c.adif.retain(|(k, _)| k != "MY_CNTY");
    }
    if let Some(county) = sent {
        tempo_core::logbook::fill_extra(&mut out, "MY_CNTY", county.to_string());
    }
    Some(out)
}

/// The ADIF upload payload for TQSL: the header, then `batch` in its order.
///
/// In ADIF-location mode (`adif_location`), each record is stamped with STATION_CALLSIGN +
/// MY_GRIDSQUARE so TQSL can sign from the ADIF (no named `-l` location). Named-location mode is
/// byte-identical to before (no MY_ fields), so existing uploads are unchanged.
///
/// `call` is the FALLBACK, not the answer: `adif_record_with_station` skips its own stamp when
/// the record carries a STATION_CALLSIGN of its own (which `adif_record` has already emitted),
/// so a batch uploaded after the operator sets their home call back still signs each contact
/// under the call that made it. Records that carry none (written before that stamp existed, or
/// imported without one) are signed as `call` only once the operator has said so: the upload asks
/// before it puts one in `batch` ([`lotw_no_call`]).
///
/// ⭐ The own-station fields Nexus filled in itself from Settings (`MY_GRIDSQUARE`, `MY_STATE`;
/// [`tempo_core::logbook::SELF_FILLED_FIELD`]) are left out with a named Station Location, so TQSL
/// signs every such contact from it exactly as it did before Nexus filled them. Its `-a compliant`
/// check would otherwise skip, without a word, every contact whose filled grid is not the
/// certificate's location. A field the operator typed or another program logged is not Nexus's and
/// goes as it always has.
///
/// ⭐ ADIF-location mode is the exception: TQSL signs from the place in the file, so each contact
/// goes with the place stored on it, filled or not. The grid stamped is the contact's own, and
/// `grid` (the live one) only for a contact with none; the state, county, zones and IOTA Nexus
/// filled go as stored ([`tempo_core::logbook::without_self_filled_grid`]), and a contact with
/// none goes without, as before. A portable contact keeps the place it was made from, whatever
/// the station has when it is uploaded.
///
/// `batch` comes with each contact's county already as TQSL takes it ([`with_county_sent`]).
pub fn lotw_batch_adif(batch: &[QsoRecord], adif_location: bool, call: &str, grid: &str) -> String {
    let mut out = tempo_core::logbook::adif_header();
    for stored in batch {
        let mut r = if adif_location {
            tempo_core::logbook::without_self_filled_grid(stored)
        } else {
            tempo_core::logbook::without_self_filled(stored)
        };
        if adif_location {
            // A blank station call is none ([`lotw_no_call`]): left in, TQSL would read it beside
            // the one put in here.
            r.station_callsign = r.station_callsign.filter(|c| !c.trim().is_empty());
            let grid = stored.my_grid.as_deref().unwrap_or(grid);
            out.push_str(&tempo_core::logbook::adif_record_with_station(
                &r, call, grid,
            ));
        } else {
            out.push_str(&tempo_core::logbook::adif_record(&r));
        }
    }
    out
}

/// The contacts of `batch`, to be signed from the ADIF, that record no station call, and what
/// [`lotw_batch_adif`] would sign them with: the station's `call` now, and its `grid` where one of
/// them has none. `None` when every contact says its call.
///
/// The rule is the one LoTW's confirmations are paired by
/// ([`tempo_core::reconcile::lotw_own_call`]), so a contact is signed under the call its
/// confirmation is looked for under. An OPERATOR does not answer for the station call: TQSL would
/// sign under some values of it and not others, and it may be a guest at the station.
pub fn lotw_no_call(batch: &[QsoRecord], call: &str, grid: &str) -> Option<crate::dto::LotwNoCall> {
    let call = call.trim();
    let none: Vec<&QsoRecord> = batch
        .iter()
        .filter(|r| tempo_core::reconcile::lotw_own_call(r, None).is_none())
        .collect();
    let another = |r: &&&QsoRecord| {
        let operator = r.operator.as_deref().unwrap_or_default().trim();
        !operator.is_empty() && !operator.eq_ignore_ascii_case(call)
    };
    let no_grid = |r: &&QsoRecord| {
        r.my_grid.is_none() && tempo_core::logbook::record_field(r, "MY_GRIDSQUARE").is_none()
    };
    (!none.is_empty()).then(|| crate::dto::LotwNoCall {
        count: none.len(),
        operators: none.iter().filter(another).count(),
        call: call.to_string(),
        grid: if none.iter().any(no_grid) {
            grid.trim()
        } else {
            ""
        }
        .to_string(),
        ids: none
            .iter()
            .filter_map(|r| r.id)
            .map(|id| id.to_string())
            .collect(),
    })
}

/// One TQSL run of a LoTW upload: the Station Location it signs with, and its contacts in the
/// batch's order. `location` is `None` to sign from the location in the ADIF, and `Some("")` when
/// the station's own location is needed and none is set.
#[derive(Debug, Clone, PartialEq)]
pub struct LotwRun {
    pub location: Option<String>,
    pub batch: Vec<QsoRecord>,
}

/// Split a LoTW batch into one TQSL run per Station Location: each contact signed with the
/// location of the station profile it was logged under, and with the station's own
/// (`station`: the named location, or `None` to sign from the ADIF) when that profile names none.
/// One run per location, in the order each first appears; a batch that needs one location is one
/// run, as before profiles. Also answers how many contacts took the station's own because no
/// profile told which location signs them ([`LotwFallback`]).
///
/// A contact records no profile id. The profile it was logged under is the one whose call and grid
/// it carries: the log stamps the station's call (`STATION_CALLSIGN`) and grid (`MY_GRIDSQUARE`) on
/// every contact, and those are the active profile's. That is also what a TQSL Station Location
/// is: a call and a place. A profile fits on the call and the 4-character grid square; the whole
/// grid decides only between profiles of one square naming different locations. A contact with no
/// call or grid of its own, or one no profile fits, takes the station's own. `profiles` must carry the live call and grid for the active profile
/// ([`crate::settings::Settings::sync_active_station_from_flat`]).
pub fn lotw_runs(
    batch: Vec<QsoRecord>,
    station: Option<&str>,
    profiles: &[crate::settings::StationProfile],
) -> (Vec<LotwRun>, LotwFallback) {
    let station = station.map(|l| l.trim().to_string());
    // Fitting no profile is worth saying only where a profile names a location: otherwise every
    // contact is signed as Settings says, as before profiles, and nothing was left to chance.
    let any_named = profiles.iter().any(|p| !p.lotw_location.trim().is_empty());
    let mut runs: Vec<LotwRun> = Vec::new();
    let mut fallback = LotwFallback::default();
    for r in batch {
        let location = match lotw_profile_location(&r, profiles, station.as_deref()) {
            Fit::Profile(location) => location,
            Fit::None => {
                fallback.unmatched += usize::from(any_named);
                station.clone()
            }
            Fit::Tie => {
                fallback.tie += 1;
                station.clone()
            }
        };
        match runs.iter_mut().find(|run| run.location == location) {
            Some(run) => run.batch.push(r),
            None => runs.push(LotwRun {
                location,
                batch: vec![r],
            }),
        }
    }
    (runs, fallback)
}

/// The contacts of a LoTW batch signed with the station's own Station Location because no station
/// profile told which signs them. The operator is told both counts: a contact signed with a
/// location it was not made at is one LoTW never matches.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LotwFallback {
    /// Fit two or more profiles (the same call and grid square) that name different locations,
    /// and the whole grid tells none of them apart.
    pub tie: usize,
    /// Fit no profile, while a profile names a location: no call or grid of its own, or a call
    /// and grid no profile has (an imported contact, one made before the profile was).
    pub unmatched: usize,
}

/// Which profile a contact fits, by its call and grid.
enum Fit {
    /// One profile, or several naming the same location: the location it signs with.
    Profile(Option<String>),
    /// No profile.
    None,
    /// Profiles naming different locations.
    Tie,
}

/// Which profile `r` fits (see [`lotw_runs`]), and the Station Location that signs it: the
/// profile's, or `station` when the profile names none.
fn lotw_profile_location(
    r: &QsoRecord,
    profiles: &[crate::settings::StationProfile],
    station: Option<&str>,
) -> Fit {
    let call = r.station_callsign.as_deref().map(str::trim).unwrap_or("");
    let grid = r
        .my_grid
        .as_deref()
        .or_else(|| tempo_core::logbook::record_field(r, "MY_GRIDSQUARE"))
        .map(str::trim)
        .unwrap_or("");
    let station = || station.map(str::to_string);
    if call.is_empty() || grid.is_empty() {
        return Fit::None;
    }
    // A profile fits on the 4-character grid square, in any case: a contact made in another
    // subsquare of the profile's square (a GPS fix that moved) is still the profile's.
    let square = |g: &str| g.chars().take(4).collect::<String>().to_ascii_uppercase();
    let fits: Vec<(&str, Option<String>)> = profiles
        .iter()
        .filter(|p| p.call.trim().eq_ignore_ascii_case(call))
        .filter(|p| !p.grid.trim().is_empty() && square(p.grid.trim()) == square(grid))
        .map(|p| {
            let location = match p.lotw_location.trim() {
                "" => station(),
                named => Some(named.to_string()),
            };
            (p.grid.trim(), location)
        })
        .collect();
    let agreed = |fits: &[(&str, Option<String>)]| match fits.split_first() {
        Some(((_, first), rest)) if rest.iter().all(|(_, l)| l == first) => Some(first.clone()),
        _ => None,
    };
    if fits.is_empty() {
        return Fit::None;
    }
    if let Some(location) = agreed(&fits) {
        return Fit::Profile(location);
    }
    // Profiles of the call share the square and name different locations: the whole grid (6
    // characters or more on both, one the other written to more characters) tells them apart.
    let whole = |p: &str| {
        let (a, b) = (p.to_ascii_uppercase(), grid.to_ascii_uppercase());
        a.len() >= 6 && b.len() >= 6 && (a.starts_with(&b) || b.starts_with(&a))
    };
    let narrowed: Vec<_> = fits.into_iter().filter(|(g, _)| whole(g)).collect();
    match agreed(&narrowed) {
        Some(location) => Fit::Profile(location),
        None => Fit::Tie,
    }
}

/// Canonical band key for the per-band worked indices.
///
/// Lower-cased, because the band spellings sources write differ (Nexus writes "20m", a
/// LoTW export "20M"); the log holds one (`tempo_core::logbook::canonical`), and the fold
/// stays because it is right on any input, the live band included. The band-plan's FM
/// channel suffix is stripped ("2m-fm" → "2m") since FM on 2 m is still 2 m for award
/// purposes. The result is
/// byte-identical to `propagation::Band::label()` for every band that crate models,
/// so this side and the awards/needs side agree on what "2 m" is without tempo-app
/// having to depend on the propagation crate (it deliberately does not — see
/// [`StationCore::set_dxcc_resolver`]). A record with no BAND keys as `""`.
///
/// ⚠️ `""` IS A KEY IN THE INDEX, AND IT IS NOT A BAND. It arrives from any log row with no
/// BAND field — an ADIF import (`logbook.rs`: `f.remove("BAND").unwrap_or_default()`) is the
/// common source. The old wording here claimed it "matches no live band and so never
/// suppresses a need", and that was true only while the LIVE band was always a real label.
/// It is not: off the ham bands `settings.band` is `""` too, so asking a per-band question
/// with an empty band would match those phantom rows and answer CONFIRMED for a station the
/// operator has never worked on any band anyone can name.
///
/// The contract, therefore: **the per-band lookups are only ever ASKED with a named band.**
/// The one production caller (the decode-feed badges in `Engine::snapshot`) holds an
/// `Option<&str>` that is `None` off the bands and does not ask at all. Keep it that way —
/// a guard inside these methods cannot work, because their consumers want opposite
/// polarities of the answer (see the comment at that call site).
fn band_key(band: &str) -> String {
    // THE canonicaliser (bandplan::canonical_band), then lower-cased: the old
    // hand-rolled strip here handled only "-fm", so a legacy "6m-2"/"2m-call"
    // row keyed as its own phantom band and never suppressed a need.
    crate::bandplan::canonical_band(band).to_ascii_lowercase()
}

/// Which of `want`'s legs this record has NOT successfully uploaded — never stamped, or
/// stamped an outcome that is not [`UploadOutcome::is_sent`]. The catch-up sweep's
/// per-record question (#290); see [`catch_up_records`].
///
/// ⛔ **The three legs below are the whole list, and the omissions are deliberate.** They
/// are exactly the ones that leave a per-QSO stamp in
/// [`UploadState`](tempo_core::logbook::UploadState), so "has this contact already reached
/// the service?" has an answer. HRDLog, N3FJP, Cloudlog and WRL keep no such stamp: adding
/// one of them here could only answer "never sent" for every record in the log, and a
/// sweep would re-push the whole book on every credential save, forever. LoTW is not a leg
/// at all — it goes out as a TQSL-signed batch, not through this queue. A leg that is not
/// here contributes nothing rather than reading as unsent, so asking for only those
/// queues nothing.
pub(crate) fn unsent_legs(rec: &QsoRecord, want: u8) -> u8 {
    use crate::engine::upload_legs as legs;
    fn sent(s: &Option<tempo_core::logbook::UploadStatus>) -> bool {
        s.as_ref().is_some_and(|u| u.outcome.is_sent())
    }
    let mut owed = 0u8;
    for (leg, status) in [
        (legs::QRZ, &rec.upload.qrz),
        (legs::CLUBLOG, &rec.upload.clublog),
        (legs::EQSL, &rec.upload.eqsl),
    ] {
        if want & leg != 0 && !sent(status) {
            owed |= leg;
        }
    }
    owed
}

/// What the hot index needs from the station: the band a badge is keyed on, and the live DXCC
/// resolver. The store's launch build keys the index the same way
/// ([`crate::logstore::HotBuild`]).
pub(crate) struct StationKeys<'a>(pub(crate) Option<&'a DxccResolve>);

/// A callsign → DXCC entity resolver, as [`StationCore::dxcc_resolve`] holds it.
pub type DxccResolve = dyn Fn(&str) -> Option<String> + Send + Sync;

/// A DXCC number → the country (ADIF `COUNTRY`) it gives a contact, the name of the entity it
/// names; `None` for a number that names none — as [`StationCore::dxcc_country`] holds it.
pub type DxccCountry = dyn Fn(u32) -> Option<String> + Send + Sync;

/// A `COUNTRY` text → the DXCC number of the entity it names; `None` for a text that names no
/// entity, or entities of different numbers — as [`StationCore::country_dxcc`] holds it.
pub type CountryDxcc = dyn Fn(&str) -> Option<u32> + Send + Sync;

/// THE country a contact with `call`, carrying the DXCC number `dxcc`, is named under: the name the
/// number gives it (`number`), else the entity its call places it in (`by_call`). What every insert
/// and fill writes where a contact has no country, and what the operator's own changes write
/// ([`StationCore::country_for`]). `None` when neither names one.
pub(crate) fn country_from<N, C>(
    number: Option<&N>,
    by_call: Option<&C>,
    call: &str,
    dxcc: Option<u32>,
) -> Option<String>
where
    N: Fn(u32) -> Option<String> + ?Sized,
    C: Fn(&str) -> Option<String> + ?Sized,
{
    dxcc.and_then(|code| number.and_then(|name| name(code)))
        .or_else(|| by_call.and_then(|resolve| resolve(call)))
}

impl HotKeys for StationKeys<'_> {
    fn band_key(&self, band: &str) -> String {
        band_key(band)
    }
    fn entity(&self, call: &str) -> Option<String> {
        self.0.and_then(|resolve| resolve(call))
    }
}

/// The hot index ([`tempo_core::logbook::hot`]) — the index of the log as the station holds it —
/// held for as long as this lives: see [`StationCore::hot`]. Asked in the station's own terms: a
/// band is the label as logged or dialled, keyed here the way the index was.
pub(crate) struct Hot<'a>(std::sync::MutexGuard<'a, HotIndex>);

impl std::ops::Deref for Hot<'_> {
    type Target = HotIndex;
    fn deref(&self) -> &HotIndex {
        &self.0
    }
}

impl Hot<'_> {
    /// Is this grid already worked ON THIS BAND? (`band` is the raw band label — canonicalized
    /// here.) A grid worked only on another band reads as NOT worked, which is the point:
    /// per-band is how grids are awarded.
    pub(crate) fn grid_worked_on(&self, grid: &str, band: &str) -> bool {
        self.0.grid_worked_on(grid, &band_key(band))
    }

    /// Is this DXCC entity already worked ON THIS BAND? Per band, like
    /// [`grid_worked_on`](Self::grid_worked_on).
    pub(crate) fn entity_worked_on(&self, entity: &str, band: &str) -> bool {
        self.0.entity_worked_on(entity, &band_key(band))
    }

    /// Is this DXCC entity CONFIRMED (award-grade) ON THIS BAND? Drives the decode panes'
    /// hide-confirmed filter (F4MQS).
    pub(crate) fn entity_confirmed_on(&self, entity: &str, band: &str) -> bool {
        self.0.entity_confirmed_on(entity, &band_key(band))
    }
}

/// Whether two DXCC resolvers are the same one — both absent, or one shared `Arc`. A hot index
/// keyed by one is the index of the other only then: two closures cannot be compared.
fn same_resolver(a: &Option<Arc<DxccResolve>>, b: &Option<Arc<DxccResolve>>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => Arc::ptr_eq(a, b),
        _ => false,
    }
}

/// The hot index behind its lock, for a write through `&mut` — which no guard can be holding. A
/// panic while one was held may have left it half-changed: it is let go of, and built again from
/// the store by the freshness poll ([`crate::engine::sync_shared_log`]).
fn hot_mut(hot: &mut std::sync::Mutex<HotIndex>) -> &mut HotIndex {
    match hot.get_mut() {
        Ok(hot) => hot,
        Err(poisoned) => {
            let hot = poisoned.into_inner();
            hot.invalidate();
            hot
        }
    }
}

/// The revision of the log the hot index holds, asked without the checks
/// [`StationCore::hot`] makes — by the freshness poll, which is what builds again an index that
/// has let go of the log. `None` for one a panic left half-changed.
fn hot_at(hot: &std::sync::Mutex<HotIndex>) -> Option<u64> {
    match hot.try_lock() {
        Ok(hot) => hot.at(),
        Err(std::sync::TryLockError::Poisoned(_)) => None,
        Err(std::sync::TryLockError::WouldBlock) => panic!(
            "the hot index was asked for while this thread already holds it: take it once and \
             pass it down (see StationCore::hot)"
        ),
    }
}

/// The contest session the hot index keeps a sweep for ([`HotIndex::session_key`]), asked as
/// [`hot_at`] asks.
fn hot_session_key(
    hot: &std::sync::Mutex<HotIndex>,
) -> Option<(u64, tempo_core::contest::DupeRule)> {
    match hot.try_lock() {
        Ok(hot) => hot.session_key(),
        Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner().session_key(),
        Err(std::sync::TryLockError::WouldBlock) => panic!(
            "the hot index was asked for while this thread already holds it: take it once and \
             pass it down (see StationCore::hot)"
        ),
    }
}

/// What a connector's push must read of a row to tell whether it is the contact pushed
/// ([`tempo_core::logbook::same_push_key`], and the station call it is uploaded under).
const PUSH_KEY: tempo_core::logbook::sqlite::Narrow = tempo_core::logbook::sqlite::Narrow {
    columns: &["call", "band", "mode", "when_unix", "station_callsign"],
    uploads: false,
};

/// The row a connector's push names, as `plan` reads the log (SPEC-2 v3 C16's rule, read off
/// the store — C19):
///
/// ⛔ **A push of a row the log holds NAMES that row, by its id, and the stamp lands there** —
/// only while it is still the contact that was pushed (the same push key, under the same station
/// call — its STATION_CALLSIGN, else `settings_call`, the call in Settings, a portable `/P` aside
/// as the clean-up tools compare it, `tempo_core::logbook::cleanup::station_call`): one corrected since,
/// or given another station call since, holds a contact the service never received, and one
/// deleted since holds nothing. A push that
/// names no row (from a page older than the ids) keeps the rule every push had, F9's fallback:
/// the NEWEST contact with its push key — the store's candidates for its call, then the Rust
/// match ([`LogPlan::newest`]).
///
/// ⚠️ It reads the store: never under the Engine lock.
pub fn push_target(
    plan: &LogPlan,
    pushed: &QsoRecord,
    settings_call: Option<&str>,
) -> Result<Option<Arc<QsoRecord>>, String> {
    use tempo_core::logbook::cleanup::station_call;
    use tempo_core::logbook::same_push_key;
    let sent_under = station_call(pushed, settings_call);
    let same =
        |r: &QsoRecord| same_push_key(r, pushed) && station_call(r, settings_call) == sent_under;
    match pushed.id {
        Some(id) => Ok(plan.row(id)?.filter(|r| same(r))),
        None => plan.newest(&pushed.call, PUSH_KEY, same),
    }
}

/// `rows`, each with `service`'s leg stamped `status` — a planned change's pairs. `None` when
/// there is nothing to stamp.
pub(crate) fn stamped_rows(
    rows: &[Arc<QsoRecord>],
    service: UploadService,
    status: &tempo_core::logbook::UploadStatus,
) -> Option<Vec<MadeRow>> {
    let pairs: Vec<MadeRow> = rows
        .iter()
        .filter_map(|row| {
            let id = row.id?;
            let op = LogOp::Stamp {
                id,
                service,
                status: status.clone(),
            };
            let (_, after) = ops_on(row, &[op])?;
            Some((Arc::clone(row), after.map(Arc::new)))
        })
        .collect();
    (!pairs.is_empty()).then_some(pairs)
}

/// The `LOTW_QSL_SENT` mark `r` carries (another logger's record of a LoTW upload), as kept.
fn lotw_qsl_sent(r: &QsoRecord) -> Option<&str> {
    r.extra
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("LOTW_QSL_SENT"))
        .map(|(_, v)| v.as_str())
}

/// What the undo of a callsign correction gives each service ([`StationCore::correction_undone`]).
#[derive(Debug, Default, PartialEq)]
pub(crate) struct CorrectionUndone {
    /// The upload stamps the contact comes back with: each service's from before the correction
    /// where that service has not taken the corrected call, none where it has or may have.
    pub upload: tempo_core::logbook::UploadState,
    /// `LOTW_QSL_SENT` from before the correction, put back with LoTW's marks.
    pub lotw_qsl_sent: Option<String>,
    /// The services that took the corrected call, or may have: left marked not uploaded, named.
    pub reached: Vec<&'static str>,
}

/// What a change that answers [`RowRefusal::Busy`] says where a string is the answer.
pub const LOG_BUSY: &str = "The logbook kept changing while this was being saved, so it was not \
                            saved. Try again.";

/// The contacts owed to LoTW ([`owed_to_lotw`]), by id, in log order — the "already uploaded"
/// declaration's pick, read from the store (SPEC-2 v3 C19) with the Engine lock released.
///
/// ⚠️ It reads the store: never under the Engine lock. Take `rows` ([`StationCore::log_rows`])
/// under it.
pub fn lotw_unsent_ids(rows: &crate::logstore::LogRows) -> Result<Vec<RecordId>, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Order, Scope};
    let mut owed = Vec::new();
    rows.each(OWED_TO_LOTW, Scope::All, Order::Log, &mut |r| {
        if let Some(id) = r.id.filter(|_| owed_to_lotw(r)) {
            owed.push(id);
        }
        ControlFlow::Continue(())
    })
    .map_err(|e| e.to_string())?;
    Ok(owed)
}

/// A LoTW batch's stamps, planned (SPEC-2 v3 C19): the contacts of the batch TQSL signed, found
/// BY ID as `plan` reads the log, each stamped only where the row is still the one that was
/// signed — and what that makes of the batch.
///
/// TQSL runs for tens of seconds with the engine lock released, and the log moves under it:
/// the operator deletes or corrects a contact, another window's commit is taken in. A stamp
/// addressed by position lands on whatever row slid into the gap — a contact LoTW never saw,
/// marked sent, and so never uploaded at all. By id, a deleted contact is simply not found. A
/// contact changed since it was signed is not stamped either: LoTW holds the version that was
/// signed, so the row stays unsent and the next batch signs it as it now stands (LoTW dedupes
/// what it already has). What is left unstamped is counted, for the caller to report.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub fn stamp_lotw_batch_plan(
    plan: &LogPlan,
    batch: &[LotwSigned],
    status: &tempo_core::logbook::UploadStatus,
) -> Result<(LotwStamped, Option<Vec<MadeRow>>), String> {
    let ids: Vec<RecordId> = batch.iter().map(|s| s.id).collect();
    let rows = plan.rows(&ids)?;
    let mut signed: HashMap<RecordId, u64> = batch.iter().map(|s| (s.id, s.fingerprint)).collect();
    let mut report = LotwStamped::default();
    let mut hits = Vec::new();
    // In the batch's order, each contact once.
    for s in batch {
        let Some(fingerprint) = signed.remove(&s.id) else {
            continue;
        };
        match rows.get(&s.id) {
            Some(row) if lotw_fingerprint(row) == fingerprint => hits.push(Arc::clone(row)),
            Some(_) => report.changed += 1,
            None => report.gone += 1,
        }
    }
    report.stamped = hits.len();
    Ok((report, stamped_rows(&hits, UploadService::Lotw, status)))
}

/// The fill job's fills (SPEC-2 v3 D2-A) laid over `rows`, the rows as a plan read them: a pair
/// for each row that still lacks a field the job found, with it filled. A fill lands only in a
/// field the row still lacks — one edited, filled or deleted since the job read it keeps what it
/// has now — and never clears one (`None` is "nothing found").
pub(crate) fn fill_pairs(
    rows: &HashMap<RecordId, Arc<QsoRecord>>,
    fills: &[LogFill],
) -> Vec<MadeRow> {
    fills
        .iter()
        .filter_map(|f| {
            let row = rows.get(&f.id)?;
            let country = f.country.clone().filter(|_| row.country.is_none());
            let state = f.state.clone().filter(|_| row.state.is_none());
            if country.is_none() && state.is_none() {
                return None;
            }
            let mut now = QsoRecord::clone(row);
            if country.is_some() {
                now.country = country;
            }
            if state.is_some() {
                now.state = state;
            }
            Some((Arc::clone(row), Some(Arc::new(now))))
        })
        .collect()
}

/// One contact the operator ticked in the Logbook's park-state check: `id`, which held the state
/// `from` when the check listed it, takes its park's own state `to` ([`park_state_pairs`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParkStateChange {
    pub id: RecordId,
    pub from: Option<String>,
    pub to: String,
}

/// The rows the park-state check's changes make: each contact still holding the state the check
/// listed (`from`, compared without case or padding), whose park `places` still puts in exactly
/// the state `to`, given that state. A contact changed since the check listed it, gone, or no
/// longer placed in `to` is left as it is: the operator ticked the change they were shown, and
/// only the park, never the caller, can name a park's state.
pub(crate) fn park_state_pairs(
    rows: &HashMap<RecordId, Arc<QsoRecord>>,
    changes: &[ParkStateChange],
    places: &dyn Fn(&str, &str) -> Vec<String>,
) -> Vec<MadeRow> {
    let norm = |s: Option<&str>| {
        s.map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty())
    };
    changes
        .iter()
        .filter_map(|c| {
            let row = rows.get(&c.id)?;
            let reference = row.ota.their_ref.as_deref()?;
            // The state the check listed: the one every reader counts (`record_field`).
            if norm(tempo_core::logbook::record_field(row, "STATE")) != norm(c.from.as_deref()) {
                return None;
            }
            let program = row.ota.their_program.as_deref().unwrap_or("POTA");
            let to = match places(program, reference).as_slice() {
                [one] if crate::engine::place_state(one).eq_ignore_ascii_case(c.to.trim()) => {
                    crate::engine::place_state(one).to_ascii_uppercase()
                }
                _ => return None,
            };
            // Written as a State edit is: a merged contest exchange's STATE becomes it too.
            let mut now = QsoRecord::clone(row);
            let (state, contest) = tempo_core::logbook::edited_state(&Some(to), row);
            now.state = state;
            if contest.is_some() {
                now.contest = contest;
            }
            Some((Arc::clone(row), Some(Arc::new(now))))
        })
        .collect()
}

/// What [`holding_card_sent_marks`] reads of each contact: what the Logbook lists of it (its call,
/// time, band and mode), and what [`tempo_core::eqsl::holds_card_sent_mark`] decides by, eQSL's
/// confirmation and the whole sent mark, its method, date and clear included.
const CARD_SENT_MARKS: tempo_core::logbook::sqlite::Narrow = tempo_core::logbook::sqlite::Narrow {
    columns: &[
        "call",
        "when_unix",
        "band",
        "mode",
        "eqsl_rcvd_raw",
        "qsl_sent",
        "qsl_sent_via",
        "qsl_sent_date_unix",
        "qsl_sent_cleared_unix",
    ],
    uploads: false,
};

/// The contacts holding the sent mark an eQSL card left ([`tempo_core::eqsl::holds_card_sent_mark`]),
/// newest first, as one narrow pass reads them: the Logbook's eQSL sent-mark review, read from the
/// store with the Engine lock released. It writes nothing: a mark is cleared only by the
/// operator's tick ([`card_sent_pairs`]).
///
/// ⚠️ It reads the store: never under the Engine lock. Take `rows` ([`StationCore::log_rows`])
/// under it.
pub fn holding_card_sent_marks(rows: &crate::logstore::LogRows) -> Result<Vec<QsoRecord>, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{Order, Scope};
    let mut held = Vec::new();
    rows.each(CARD_SENT_MARKS, Scope::All, Order::Log, &mut |r| {
        if tempo_core::eqsl::holds_card_sent_mark(r) {
            held.push(r.clone());
        }
        ControlFlow::Continue(())
    })
    .map_err(|e| e.to_string())?;
    held.sort_by(|a, b| b.when_unix.cmp(&a.when_unix));
    Ok(held)
}

/// What the Logbook's eQSL sent-mark review makes of a contact it names ([`card_sent_pairs`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CardSentChange {
    /// Clear the sent mark a card left, as the row's QSL menu clears one ([`LogOp::MarkQslSent`]
    /// with no method): the operator's decision, at `now_unix`, which keeps a later import of a
    /// file still holding the mark from putting it back
    /// ([`tempo_core::logbook::QslSent::merge`]).
    Clear { now_unix: u64 },
    /// Undo a [`Self::Clear`] made at `cleared_unix`: the mark it took off, back as it was.
    Restore { cleared_unix: u64 },
}

/// The rows `change` makes of `rows`: each contact still holding what the change takes, changed in
/// its sent mark alone. A clear takes the mark a card left
/// ([`tempo_core::eqsl::holds_card_sent_mark`]); a restore takes exactly the clear made at its
/// time, and puts back [`tempo_core::eqsl::CARD_SENT_MARK`], the one mark a clear here takes off.
/// A contact changed since (marked or cleared by hand, its card taken off) is left as it is: the
/// operator ticked the mark they were shown.
pub(crate) fn card_sent_pairs(rows: &[Arc<QsoRecord>], change: CardSentChange) -> Vec<MadeRow> {
    rows.iter()
        .filter_map(|row| {
            let id = row.id?;
            let now = match change {
                CardSentChange::Clear { now_unix } => {
                    if !tempo_core::eqsl::holds_card_sent_mark(row) {
                        return None;
                    }
                    let clear = LogOp::MarkQslSent {
                        id,
                        via: None,
                        date_unix: now_unix,
                    };
                    ops_on(row, &[clear])?.1?
                }
                CardSentChange::Restore { cleared_unix } => {
                    let made = tempo_core::logbook::QslSent {
                        cleared_unix: Some(cleared_unix),
                        ..Default::default()
                    };
                    if row.qsl_sent != made {
                        return None;
                    }
                    let mut now = QsoRecord::clone(row);
                    now.qsl_sent = tempo_core::eqsl::CARD_SENT_MARK;
                    now
                }
            };
            Some((Arc::clone(row), Some(Arc::new(now))))
        })
        .collect()
}

/// What a check of one service ([`check_lotw_confirmations`] and the others) reads of a contact it
/// only counts: its call, the call it was logged under (the station call, else the operator), its
/// confirmations and its upload marks. LoTW's check reads every contact's station call in the same
/// pass, for the calls the log holds.
const CHECK_COUNTED: tempo_core::logbook::sqlite::Narrow = tempo_core::logbook::sqlite::Narrow {
    columns: &[
        "call",
        "station_callsign",
        "operator",
        "qsl_card_rcvd_raw",
        "lotw_rcvd_raw",
        "eqsl_rcvd_raw",
        "qrz_status_raw",
    ],
    uploads: true,
};

/// ★ Logbook ▸ Check confirmations, for LoTW (`tempo_core::reconcile::check`): LoTW's downloads
/// checked against the log, read with the Engine lock released. `report` is LoTW's whole
/// confirmation history, read exactly as its merge reads it
/// ([`tempo_core::logbook::report_rows`]); `own` is LoTW's whole own-QSO list, read as its own
/// merge reads it. Both hold every call on the account, and a row pairs only with a contact made
/// under the call it names, as the merges pair them; `own_call` is the call in Settings, which a
/// contact or row naming none is taken to be under, and a contact logged under another call is
/// counted, not judged. It writes nothing.
///
/// The contacts it checks are every contact of a call either download names, in log order: the
/// candidate sub-log ([`LogPlan::candidates`]), which holds every contact a row can pair with
/// and every one 1.17.0's matcher could have put a row on. After them come the other contacts
/// holding LoTW's confirmation or its `Accepted` upload mark, read narrow ([`CHECK_COUNTED`]).
/// No row names their call, so the check only counts them, and a count needs no more. Its lines
/// carry their contacts; its gains are places in contacts the caller never sees, so they come
/// back by id ([`ServiceCheck`]).
///
/// ⚠️ It reads the store: never under the Engine lock.
pub fn check_lotw_confirmations(
    plan: &LogPlan,
    report: &str,
    own: &str,
    own_call: Option<&str>,
) -> Result<ServiceCheck, String> {
    check_downloaded(
        plan,
        tempo_core::reconcile::check::Channel::Lotw,
        &tempo_core::logbook::report_rows(report),
        &tempo_core::logbook::parse_adif(own),
        own_call,
    )
}

/// ★ Logbook ▸ Check confirmations, for eQSL: eQSL's whole InBox (`inbox`, the cards sent to the
/// operator, read exactly as its merge reads them) checked against the log, read with the Engine
/// lock released, as [`check_lotw_confirmations`] checks LoTW's. A card carries its sender's time,
/// so eQSL holds no record of the operator's own to compare, and no upload mark is checked.
/// `own_call` is the call the InBox is for. It writes nothing.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub fn check_eqsl_confirmations(
    plan: &LogPlan,
    inbox: &str,
    own_call: Option<&str>,
) -> Result<ServiceCheck, String> {
    check_downloaded(
        plan,
        tempo_core::reconcile::check::Channel::Eqsl,
        &tempo_core::logbook::report_rows(inbox),
        &[],
        own_call,
    )
}

/// ★ Logbook ▸ Check confirmations, for QRZ: QRZ's whole book (`book`, a FETCH's ADIF, read
/// exactly as its merge reads it) checked against the log, read with the Engine lock released, as
/// [`check_lotw_confirmations`] checks LoTW's. The book is QRZ's record of each of the operator's
/// contacts, confirmed or not, so it is also the service's own record a mark is compared with.
/// Only QRZ's own confirmation in it is evidence: its copies of other services' confirmations are
/// not (`tempo_core::reconcile::check`). `own_call` is the call the book is taken to be for. It
/// writes nothing.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub fn check_qrz_confirmations(
    plan: &LogPlan,
    book: &str,
    own_call: Option<&str>,
) -> Result<ServiceCheck, String> {
    let rows = tempo_core::logbook::report_rows(book);
    check_downloaded(
        plan,
        tempo_core::reconcile::check::Channel::Qrz,
        &rows,
        &rows,
        own_call,
    )
}

/// What Logbook ▸ Check confirmations found for one service ([`check_lotw_confirmations`],
/// [`check_eqsl_confirmations`], [`check_qrz_confirmations`]).
#[derive(Debug, Clone, PartialEq)]
pub struct ServiceCheck {
    /// The check (`tempo_core::reconcile::check`). Its lines carry their contacts.
    pub check: tempo_core::reconcile::check::ConfirmationCheck,
    /// The contacts its gains are, by id, in log order: each lacks the confirmation a row of the
    /// download pairs with it, which Apply's merge adds.
    pub gains: Vec<RecordId>,
    /// LoTW's confirmations for a call the log holds no contact under (each contact under its
    /// STATION_CALLSIGN, else the call in Settings, compared as LoTW's pairing compares them, a
    /// portable suffix taken off: `tempo_core::reconcile::lotw_pairing_call`): a club call on the
    /// account, say. They change nothing. None for eQSL or QRZ, whose rows the merge pairs without
    /// a call.
    pub other_call_records: usize,
}

/// The check of one service's download (`rows`, its confirmations, and `own_rows`, its own record
/// of the operator's contacts) against the contacts of every call the two name, and the other
/// contacts holding the service's mark, which it only counts ([`check_lotw_confirmations`]). For
/// LoTW, the same pass over the log reads the calls its contacts were made under, and LoTW's
/// confirmations for any other call are counted ([`ServiceCheck::other_call_records`]).
///
/// ⚠️ It reads the store: never under the Engine lock.
fn check_downloaded(
    plan: &LogPlan,
    channel: tempo_core::reconcile::check::Channel,
    rows: &[QsoRecord],
    own_rows: &[QsoRecord],
    own_call: Option<&str>,
) -> Result<ServiceCheck, String> {
    use std::ops::ControlFlow;
    use tempo_core::logbook::sqlite::{call_norm_of, Order, Scope};
    use tempo_core::logbook::UploadOutcome;
    use tempo_core::reconcile::check::{check_report, Channel};
    use tempo_core::reconcile::lotw_pairing_call;
    let calls: std::collections::BTreeSet<String> = rows
        .iter()
        .chain(own_rows)
        .map(|r| call_norm_of(&r.call))
        .collect();
    let mut local = plan.candidates(&calls)?;
    let counted = |r: &QsoRecord| {
        !calls.contains(&call_norm_of(&r.call))
            && (channel.held(&r.qsl_rcvd)
                || (channel == Channel::Lotw
                    && r.upload
                        .lotw
                        .as_ref()
                        .is_some_and(|s| s.outcome == UploadOutcome::Accepted)))
    };
    // The calls the log's contacts were made under, as LoTW's pairing compares them: read for LoTW
    // alone.
    let made_under = |r: &QsoRecord| {
        (channel == Channel::Lotw)
            .then(|| lotw_pairing_call(r, own_call))
            .flatten()
    };
    let mut held: HashSet<String> = HashSet::new();
    let mut others: Vec<Arc<QsoRecord>> = Vec::new();
    // The rows this process changed that the store holds: read below as they now stand.
    let mut changed_here: HashSet<RecordId> = HashSet::new();
    let mut keep = |r: &QsoRecord| {
        match r.id.and_then(|id| plan.pending.row(id)) {
            Some(mine) => {
                changed_here.extend(r.id);
                held.extend(mine.as_deref().and_then(made_under));
                others.extend(mine.filter(|m| counted(m)));
            }
            None => {
                held.extend(made_under(r));
                if counted(r) {
                    others.push(Arc::new(r.clone()));
                }
            }
        }
        ControlFlow::Continue(())
    };
    let crate::logstore::LogRows::Store(reads) = &plan.rows;
    reads
        .read(std::time::Duration::ZERO, |db| {
            db.each_narrow(CHECK_COUNTED, Scope::All, Order::Log, &mut keep)
        })
        .map_err(|e| e.to_string())?;
    // Rows on their way that the store has not taken at all.
    for r in plan
        .pending
        .rows_matching(|_| true)
        .into_iter()
        .filter(|r| r.id.is_some_and(|id| !changed_here.contains(&id)))
    {
        held.extend(made_under(&r));
        if counted(&r) {
            others.push(r);
        }
    }
    local.extend(others);
    let check = check_report(&local, rows, own_rows, channel, own_call);
    let gains = check.gains.iter().filter_map(|&i| local[i].id).collect();
    let other_call_records = rows
        .iter()
        .filter(|r| made_under(r).is_some_and(|call| !held.contains(&call)))
        .count();
    Ok(ServiceCheck {
        check,
        gains,
        other_call_records,
    })
}

/// The rows the lines the operator ticked in Check confirmations make
/// (`tempo_core::reconcile::check::uncheck`), `rows` being the contacts as a plan read them: each
/// contact still holding what its lines showed, once, with every one of its lines' changes. A
/// contact changed since the check listed it, or gone, is left as it is: the operator ticked the
/// change they were shown, on the contact they were shown.
pub(crate) fn unchecked_pairs(
    rows: &HashMap<RecordId, Arc<QsoRecord>>,
    lines: &[tempo_core::reconcile::check::CheckLine],
) -> Vec<MadeRow> {
    use tempo_core::reconcile::check::uncheck;
    let mut made: Vec<(Arc<QsoRecord>, QsoRecord)> = Vec::new();
    let mut at: HashMap<RecordId, usize> = HashMap::new();
    for line in lines {
        let Some((id, row)) = line.contact.id.and_then(|id| Some((id, rows.get(&id)?))) else {
            continue;
        };
        match at.get(&id) {
            Some(&k) => {
                if let Some(after) = uncheck(&made[k].1, line) {
                    made[k].1 = after;
                }
            }
            None => {
                if let Some(after) = uncheck(row, line) {
                    at.insert(id, made.len());
                    made.push((Arc::clone(row), after));
                }
            }
        }
    }
    made.into_iter()
        .map(|(before, after)| (before, Some(Arc::new(after))))
        .collect()
}

/// The class of a fill change: an upgrade — content a fold reads (a state, an entity's
/// country), and no row moves — or, for a change that fills nothing and only records that the
/// job has run, a stamp, which no fold is kept against.
pub(crate) fn fill_class(filled: usize) -> OpClass {
    if filled > 0 {
        OpClass::Upgrade
    } else {
        OpClass::Stamp
    }
}

/// Why a change addressed to one contact — by its id and the edit key of the version the caller
/// holds ([`QsoEdit::key`]) — was not made. See [`StationCore::fresh_row`].
#[derive(Debug, Clone, PartialEq)]
pub enum RowRefusal {
    /// No row carries that id: it was deleted, or was never in this log.
    Gone,
    /// The row is there, but changed since the caller read it — here as it now stands, for the
    /// caller to show and retry against.
    Changed(Arc<QsoRecord>),
    /// `LogBusy` (SPEC-1 v2 R5, SPEC-2 v3 §4.6): the row kept changing under the change — made
    /// so here, or in another window — every time it was planned ([`PLANS`] times), so nothing
    /// was changed. New with the write path's plan off the Engine lock, and rare: another writer
    /// has to change the row inside each plan's few milliseconds, four times running.
    Busy,
}

/// How many times a change is planned before it answers [`RowRefusal::Busy`]: once, and three
/// times again (SPEC-2 v3 §4.6).
pub const PLANS: usize = 4;

/// Past this many calls, a bulk change's candidate rows are found in one pass over the log rather
/// than a look-up per call ([`LogPlan::candidates`]): a whole foreign `log.adi` names most of it.
const CANDIDATE_SEEKS: usize = 2_000;

/// This process's recent changes to the log, newest last, each by the revision it left the log
/// at — what a commit's precondition reads ([`StationCore::unchanged_since`], SPEC-2 v3 §4.6). A
/// change reaches it where every change reaches the hot index ([`StationCore::follow`]).
///
/// Kept as far back as [`RECENT_CHANGES`] changes: a plan taken before the oldest cannot be
/// checked, and plans again — a plan lives for milliseconds, so that is a plan that watched two
/// hundred changes go by.
#[derive(Debug, Default)]
struct Recent {
    /// `(revision, the rows it touched)` — each row as it stood before the change and as the
    /// change left it, by id and by call as the store keys one
    /// ([`tempo_core::logbook::sqlite::call_norm_of`]) — `None` for a change of more rows than
    /// [`RECENT_ROWS`] (a merge, an import, a purge, another window's commits taken in, a write
    /// the station did not make), which a plan reads as touching every row.
    changes: VecDeque<(u64, Option<Vec<Touched>>)>,
    /// The revision of the newest change that has left `changes`: a plan taken before it can no
    /// longer be checked.
    floor: u64,
}

/// One row a change touched, as [`Recent`] keeps it: its id, and its call as the store keys one.
type Touched = (Option<RecordId>, String);

/// How many changes [`Recent`] keeps.
const RECENT_CHANGES: usize = 256;
/// Past this many rows a change is kept as touching every row.
const RECENT_ROWS: usize = 64;

impl Recent {
    /// A change that left the log at `revision`, touching the rows of `pairs`.
    fn note(&mut self, revision: u64, pairs: &[RowPair]) {
        let rows = (pairs.len() <= RECENT_ROWS).then(|| {
            pairs
                .iter()
                .flat_map(|(b, a)| [b, a])
                .flatten()
                .map(|r| (r.id, tempo_core::logbook::sqlite::call_norm_of(&r.call)))
                .collect()
        });
        self.push(revision, rows);
    }

    /// A change that left the log at `revision`, touching rows nobody listed.
    fn note_any(&mut self, revision: u64) {
        self.push(revision, None);
    }

    fn push(&mut self, revision: u64, rows: Option<Vec<Touched>>) {
        self.changes.push_back((revision, rows));
        while self.changes.len() > RECENT_CHANGES {
            if let Some((gone, _)) = self.changes.pop_front() {
                self.floor = self.floor.max(gone);
            }
        }
    }

    /// Whether no change since `revision` touched any of `ids`.
    fn untouched_since(&self, revision: u64, ids: &[RecordId]) -> bool {
        // A set, so a run's undo of every contact of a big log asks each change since in constant
        // time per row, not a scan of the run.
        let ids: HashSet<RecordId> = ids.iter().copied().collect();
        self.untouched_since_by(revision, |(id, _)| id.is_some_and(|id| ids.contains(&id)))
    }

    /// Whether no change since `revision` touched any of `ids`, or a row whose call is one of
    /// `calls` (as the store keys a call: [`tempo_core::logbook::sqlite::call_norm_of`]) — a bulk
    /// change's precondition: a row added or changed under a call it read is a row it did not
    /// plan on.
    fn untouched_since_calls(
        &self,
        revision: u64,
        ids: &HashSet<RecordId>,
        calls: &std::collections::BTreeSet<String>,
    ) -> bool {
        self.untouched_since_by(revision, |(id, call)| {
            id.is_some_and(|id| ids.contains(&id)) || calls.contains(call)
        })
    }

    /// The ids of every row a change since `revision` touched — `None` when one of them touched
    /// rows nobody listed, or `revision` is older than the oldest change kept.
    fn ids_since(&self, revision: u64) -> Option<HashSet<RecordId>> {
        if revision < self.floor {
            return None;
        }
        let mut ids = HashSet::new();
        for (_, rows) in self.changes.iter().filter(|(at, _)| *at > revision) {
            ids.extend(rows.as_ref()?.iter().filter_map(|(id, _)| *id));
        }
        Some(ids)
    }

    /// Whether no change since `revision` touched a row `hits` names.
    fn untouched_since_by(&self, revision: u64, hits: impl Fn(&Touched) -> bool) -> bool {
        revision >= self.floor
            && self
                .changes
                .iter()
                .filter(|(at, _)| *at > revision)
                .all(|(_, rows)| rows.as_ref().is_some_and(|rows| !rows.iter().any(&hits)))
    }
}

/// What the freshness poll has to do off the Engine lock (SPEC-2 v3 C19, D4-A) — asked for under
/// it ([`StationCore::shared_log_job`]: atomics and handles, no I/O), done with it released
/// ([`Self::run`]), and made under it again ([`StationCore::take_shared_log`]).
pub(crate) enum SharedLogJob {
    /// Build the hot index again from the store: another window changed what it reads, or it has
    /// let go of the log.
    Rebuild(crate::logstore::IndexRead),
    /// Take in a `log.adi` something other than Nexus wrote.
    TakeIn(FileTakeIn),
}

/// A `log.adi` to take in: the plan's handles, the file, and which path it is on.
pub(crate) struct FileTakeIn {
    plan: LogPlan,
    path: PathBuf,
    from: FileFrom,
}

/// A `log.adi` the store could not account for at the open, and its take-in planned there, off
/// the lock (SPEC-2 v3 C19) — made at the attach ([`StationCore::attach_store`]).
pub(crate) struct AttachTakeIn {
    plan: LogPlan,
    planned: Result<((usize, usize, usize), Planned), String>,
    file: crate::logstore::ForeignLog,
}

impl AttachTakeIn {
    /// Plan the take-in of `file` on `store`'s rows: an import ([`plan_import`]).
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub(crate) fn plan(store: &LogStore, file: crate::logstore::ForeignLog) -> AttachTakeIn {
        let plan = LogPlan {
            rows: crate::logstore::LogRows::Store(store.reads()),
            pending: store.pending(),
            rev: 0,
            foreign: store.foreign_commits(),
        };
        let planned = plan_import(&plan, &file.text);
        AttachTakeIn {
            plan,
            planned,
            file,
        }
    }
}

/// The poll's look at `log.adi`: its length and time as they stand. On a network folder the answer
/// comes when the share gives it, and a sleeping one takes seconds.
///
/// ⚠️ So never under the Engine lock, which the radio loop needs to end an over (a debug build
/// panics).
fn look_at_log_file(path: &std::path::Path) -> Option<tempo_core::logbook::mirror::FileStamp> {
    #[cfg(test)]
    look_seam::looking(path);
    tempo_core::logbook::io_fence::off_engine_lock("a look at log.adi");
    tempo_core::logbook::mirror::file_stamp(path)
}

/// The test seam for [`look_at_log_file`]: what a test runs on this thread just before each look.
#[cfg(test)]
pub(crate) mod look_seam {
    use std::cell::RefCell;
    use std::path::Path;

    type Hook = Box<dyn FnMut(&Path)>;
    thread_local! {
        static BEFORE: RefCell<Option<Hook>> = const { RefCell::new(None) };
    }

    /// Run `f` with `hook` called before every look this thread makes.
    pub(crate) fn before_each<T>(hook: impl FnMut(&Path) + 'static, f: impl FnOnce() -> T) -> T {
        BEFORE.with(|b| *b.borrow_mut() = Some(Box::new(hook)));
        let out = f();
        BEFORE.with(|b| *b.borrow_mut() = None);
        out
    }

    pub(super) fn looking(path: &Path) {
        // Out of its place while it runs: what it does may look at the file itself.
        let hook = BEFORE.with(|b| b.borrow_mut().take());
        if let Some(mut hook) = hook {
            hook(path);
            BEFORE.with(|b| *b.borrow_mut() = Some(hook));
        }
    }
}

/// Which path a `log.adi` to take in is on, and so how it is taken in.
pub(crate) enum FileFrom {
    /// The 1.13 path: another machine sharing the data folder wrote to the file this session's
    /// lane keeps. 1.13's merge ([`Logbook::reconcile_disk_except`]: the other machine's contacts
    /// added, shared ones brought up to date, nothing removed); its rows came from the file, so
    /// the lane writes nothing for them. `lagging`: the lane still owed the file this log's
    /// changes when it was asked. `known` and `writes`: the file the lane knew then and how often
    /// it had begun to write it. The file is looked at after the lock is released, so these say
    /// whether what is found there is news ([`FileTakeIn::run`]).
    Lane {
        lane: Arc<tempo_core::logbook::logfile::LogFileWriter>,
        lagging: bool,
        known: Option<tempo_core::logbook::mirror::FileStamp>,
        writes: u64,
    },
    /// The database path: the mirror refused to replace a file something other than Nexus wrote
    /// mid-session — a 1.13 instance on the same folder. An import, with an import's rules; `stamp`
    /// is the file the mirror refused.
    Mirror {
        stamp: Option<tempo_core::logbook::mirror::FileStamp>,
        /// What this window's last picture of the file held
        /// ([`tempo_core::logbook::mirror::Status::pictured`]).
        pictured: Option<i64>,
    },
    /// The database path: the file the launch read and could not take in at the attach
    /// ([`StationCore::take_in_at_attach`]) — taken in from the text the launch read, whatever
    /// the file holds now. An import, as the attach's would have been.
    Launch { file: crate::logstore::ForeignLog },
}

/// What [`SharedLogJob::run`] read and planned, for [`StationCore::take_shared_log`] to make.
pub(crate) enum SharedLogReady {
    /// The hot index, built again from the store.
    Rebuilt(Box<crate::logstore::IndexRows>),
    /// A take-in, planned on the store's rows.
    Planned(Box<TakenIn>),
    /// Nothing to take in after all: the file had changed again, or could not be read — it is
    /// looked at again on the next poll.
    Nothing,
    /// The store could not be read.
    Failed(String),
}

/// A take-in of a `log.adi`, planned.
pub(crate) struct TakenIn {
    plan: LogPlan,
    planned: Planned,
    from: FileFrom,
    /// On the 1.13 path, the file's stamp as it was read and the id of every row it holds — what
    /// the lane is told it may now replace.
    file_ids: Option<(tempo_core::logbook::mirror::FileStamp, HashSet<RecordId>)>,
    /// An import's `(added, merged, left out)`, for the diagnostic log.
    counts: Option<(usize, usize, usize)>,
}

/// What [`StationCore::take_shared_log`] made of what was read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Taken {
    /// Taken in: made.
    Made,
    /// The log changed since it was read: ask again.
    Again,
    /// The store had not yet taken every change the station made when it was read — a big write
    /// on its way: the next poll asks again.
    Later,
    /// Nothing to take in, or it could not be.
    Nothing,
}

impl SharedLogJob {
    /// Read, and plan, with the Engine lock released.
    ///
    /// ⚠️ Disk I/O: never under the Engine lock (a debug build panics).
    pub(crate) fn run(self) -> SharedLogReady {
        match self {
            SharedLogJob::Rebuild(read) => match read.read(crate::logstore::INDEX_READ_WAIT) {
                Ok(rows) => SharedLogReady::Rebuilt(Box::new(rows)),
                Err(e) => SharedLogReady::Failed(e),
            },
            SharedLogJob::TakeIn(take) => take.run(),
        }
    }
}

impl FileTakeIn {
    fn run(self) -> SharedLogReady {
        let FileTakeIn { plan, path, from } = self;
        // Statted before it is read: a write that lands during the read leaves it unaccounted,
        // and it is read again.
        let folder = match &from {
            FileFrom::Lane { lane, .. } => Some(lane.folder()),
            _ => None,
        };
        let stamp = look_at_log_file(&path);
        if let FileFrom::Mirror { stamp: refused, .. } = &from {
            // Only the file the mirror refused: one that has changed again since is refused
            // again, and taken in on the next poll — never replaced on the strength of an older
            // read.
            if stamp.is_none() || stamp != *refused {
                return SharedLogReady::Nothing;
            }
        }
        if let FileFrom::Lane {
            lane,
            known,
            writes,
            ..
        } = &from
        {
            // The file as the lane last wrote it or the station last took it in, or another log's
            // that was read already: nothing to do. One the lane has written since it was asked is
            // this log's own, or read on the next poll.
            let now = lane.status();
            if (stamp.is_some() && (stamp == *known || stamp == now.another))
                || now.writes != *writes
            {
                return SharedLogReady::Nothing;
            }
        }
        let text = match &from {
            FileFrom::Launch { file } => std::borrow::Cow::Borrowed(file.text.as_str()),
            // Bytes, then a lossy decode, for 1.13's reason: a CP1252 `log.adi` is not UTF-8.
            _ => match std::fs::read(&path) {
                Ok(bytes) => std::borrow::Cow::Owned(String::from_utf8_lossy(&bytes).into_owned()),
                Err(_) => return SharedLogReady::Nothing,
            },
        };
        let planned = match &from {
            FileFrom::Lane { lane, lagging, .. } => {
                // With the lane idle the file holds every change this log made, and the merge is
                // 1.13's. With the lane still owing it changes, the file lags this log: a row it
                // held when this log last accounted for it is this log's own, as it stood before
                // those changes — a contact since edited or deleted here — and not another
                // machine's news, so it is not merged back. What another machine added is.
                let lagging = *lagging;
                plan_file_merge(&plan, &text, &|id| lagging && lane.holds(id)).map(
                    |(ids, planned)| {
                        let file_ids = stamp.map(|stamp| (stamp, ids));
                        (planned, file_ids, None)
                    },
                )
            }
            FileFrom::Mirror { pictured, .. } => plan_mirror_take_in(&plan, &text, *pictured).map(
                |((added, _, merged, left_out), planned)| {
                    (planned, None, Some((added, merged, left_out)))
                },
            ),
            FileFrom::Launch { .. } => plan_import(&plan, &text)
                .map(|((added, _, merged), planned)| (planned, None, Some((added, merged, 0)))),
        };
        // Under a share's mount point may stand another log: nothing of it comes into this one.
        if let (FileFrom::Lane { lane, .. }, Some(folder), Ok((_, Some((stamp, ids)), _))) =
            (&from, folder, &planned)
        {
            if lane.is_anothers(folder, *stamp, ids) {
                return SharedLogReady::Nothing;
            }
        }
        match planned {
            Ok((planned, file_ids, counts)) => SharedLogReady::Planned(Box::new(TakenIn {
                plan,
                planned,
                from,
                file_ids,
                counts,
            })),
            Err(e) => SharedLogReady::Failed(e),
        }
    }
}

/// A take-in of a `log.adi` another machine wrote to, on the 1.13 path (SPEC-2 v3 C19, D1-A):
/// 1.13's merge ([`Logbook::reconcile_disk_except`], leaving out the rows `skip` names), planned
/// on the rows of the file's calls ([`plan_on_candidates`]). The id of every row the file holds,
/// and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_file_merge(
    plan: &LogPlan,
    text: &str,
    skip: &dyn Fn(RecordId) -> bool,
) -> Result<(HashSet<RecordId>, Planned), String> {
    let (calls, ids) = tempo_core::logbook::file_calls_and_ids(text);
    plan_on_candidates(plan, calls, &ids, OpClass::Upgrade, |log| {
        log.reconcile_disk_except(text, skip)
    })
}

/// What a change planned off the Engine lock reads — the log's rows, and this process's own
/// changes the store may not hold yet — with where the log stood when it was taken: taken under
/// the lock by [`StationCore::log_plan`], read after it is released, and handed back to the
/// commit, which makes the change only if nothing it read has changed since (SPEC-2 v3 §4.6).
#[derive(Debug, Clone)]
pub struct LogPlan {
    rows: crate::logstore::LogRows,
    pending: crate::logstore::Pending,
    /// The station's revision when the plan was taken.
    rev: u64,
    /// The store's count of another process's commits then.
    foreign: u64,
}

impl LogPlan {
    /// The rows `ids` name, as this process knows them — the store's (on the 1.13 path, the log
    /// in memory's), with this process's changes the store may not hold yet laid over them
    /// ([`crate::logstore::Pending`]) — by id. An id no row carries is absent.
    ///
    /// It reads the store AS IT STANDS, without waiting for the writer to take this process's
    /// changes (SPEC-2 v3 P4's wait): every one it has not taken is laid over what it holds, so a
    /// plan never waits for a stalled write.
    ///
    /// ⚠️ It reads the store: never under the Engine lock (a debug build panics).
    pub fn rows(&self, ids: &[RecordId]) -> Result<HashMap<RecordId, Arc<QsoRecord>>, String> {
        let crate::logstore::LogRows::Store(reads) = &self.rows;
        let found = reads
            .read(std::time::Duration::ZERO, |db| db.rows_by_ids(ids))
            .map(|(found, _)| found)
            .map_err(|e| e.to_string())?;
        let mut rows: HashMap<RecordId, Arc<QsoRecord>> = found
            .into_iter()
            .filter_map(|r| Some((r.id?, Arc::new(r))))
            .collect();
        for &id in ids {
            match self.pending.row(id) {
                Some(Some(row)) => {
                    rows.insert(id, row);
                }
                Some(None) => {
                    rows.remove(&id);
                }
                None => {}
            }
        }
        Ok(rows)
    }

    /// The row `id` names, as [`Self::rows`] reads it: `None` when no row carries it.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub fn row(&self, id: RecordId) -> Result<Option<Arc<QsoRecord>>, String> {
        Ok(self.rows(&[id])?.remove(&id))
    }

    /// The NEWEST row, in log order, that `call` might name and `is` accepts — as this process
    /// knows the log, like [`Self::rows`]. The candidates are the store's rows whose `call_norm`
    /// is `call`'s ([`tempo_core::logbook::sqlite::Scope::CallNorm`]), so `is` must accept only
    /// rows whose call is `call` up to ASCII case and surrounding spaces — SQL narrows, Rust
    /// decides (SPEC-2 v3 P2). `fields` are the columns `is` reads.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub fn newest(
        &self,
        call: &str,
        fields: tempo_core::logbook::sqlite::Narrow,
        is: impl Fn(&QsoRecord) -> bool,
    ) -> Result<Option<Arc<QsoRecord>>, String> {
        use std::ops::ControlFlow;
        use tempo_core::logbook::sqlite::{call_norm_of, Order, Scope};
        let norm = call_norm_of(call);
        // This process's own rows the store may not have yet: appends on their way are the
        // newest rows of all, and a row changed here is read as it now stands.
        if !self.pending.is_empty() {
            let mine = self
                .pending
                .rows_matching(|r| call_norm_of(&r.call) == norm);
            let ids: Vec<RecordId> = mine.iter().filter_map(|r| r.id).collect();
            let (stored, _) = self.rows.rows_by_ids(&ids).map_err(|e| e.to_string())?;
            let stored: HashSet<RecordId> = stored.iter().filter_map(|r| r.id).collect();
            if let Some(newest) = mine
                .iter()
                .rev()
                .find(|r| r.id.is_some_and(|id| !stored.contains(&id)) && is(r))
            {
                return Ok(Some(Arc::clone(newest)));
            }
        }
        let mut hit: Option<RecordId> = None;
        self.rows
            .each(
                fields,
                Scope::CallNorm(&norm),
                Order::NewestFirst,
                &mut |r| {
                    let Some(id) = r.id else {
                        return ControlFlow::Continue(());
                    };
                    let accepted = match self.pending.row(id) {
                        Some(Some(mine)) => is(&mine),
                        Some(None) => false,
                        None => is(r),
                    };
                    if accepted {
                        hit = Some(id);
                        ControlFlow::Break(())
                    } else {
                        ControlFlow::Continue(())
                    }
                },
            )
            .map_err(|e| e.to_string())?;
        match hit {
            Some(id) => self.row(id),
            None => Ok(None),
        }
    }

    /// Every merge identity the log holds (`APP_NEXUS_QID`, a contest row's `qid`), with when its
    /// contact was made, as this process knows the log ([`Self::rows`]): what the Field Day merge
    /// reads to skip a row already there — one narrow pass over the store's `contest_qid` and
    /// `when_unix`, whatever the log's size. The time is what tells a copy merged under an
    /// earlier build's name for this running from one of last year's
    /// ([`tempo_core::contest::MergeIdentity::names`]). Each copy once, as this process's
    /// changes leave it — so a delete can count a contact's copies
    /// ([`crate::engine::Engine::contest_row_deleted`]).
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub(crate) fn merge_identities(&self) -> Result<Vec<(String, u64)>, String> {
        use std::ops::ControlFlow;
        use tempo_core::logbook::sqlite::{Narrow, Order, Scope};
        const QIDS: Narrow = Narrow {
            columns: &["contest_qid", "when_unix"],
            uploads: false,
        };
        let qid = |r: &QsoRecord| {
            r.contest
                .as_deref()
                .filter(|c| !c.qid.is_empty())
                .map(|c| (c.qid.clone(), r.when_unix))
        };
        let mut seen = Vec::new();
        // The rows already answered for, so that none is answered twice.
        let mut read = HashSet::new();
        let mut keep = |r: &QsoRecord| {
            // This process's own version of the row, where one is on its way: a row it deleted
            // is not there, and one it changed carries what the change left.
            match r.id.and_then(|id| self.pending.row(id)) {
                Some(Some(mine)) => seen.extend(qid(&mine)),
                Some(None) => {}
                None => seen.extend(qid(r)),
            }
            read.extend(r.id);
            ControlFlow::Continue(())
        };
        let crate::logstore::LogRows::Store(reads) = &self.rows;
        reads
            .read(std::time::Duration::ZERO, |db| {
                db.each_narrow(QIDS, Scope::All, Order::Log, &mut keep)
            })
            .map_err(|e| e.to_string())?;
        // Rows on their way the store has not taken at all — each once, as the newest of this
        // process's changes leaves it.
        for r in self.pending.rows_matching(|r| qid(r).is_some()) {
            match r.id {
                Some(id) if !read.insert(id) => {}
                Some(id) => seen.extend(self.pending.row(id).flatten().and_then(|mine| qid(&mine))),
                None => seen.extend(qid(&r)),
            }
        }
        Ok(seen)
    }

    /// The merge identities [`Self::merge_identities`] reads that are on disk: the store's
    /// copies that no change of this process's is held for ([`crate::logstore::Pending`]) — a
    /// copy the store does not hold yet, one this process has changed or deleted since, and one
    /// it wrote whose landing the station has not yet taken in (it does at its next change to the
    /// log, and a launch starts with none) are not among them. What a contest contact the
    /// journal keeps past its window is let go on ([`tempo_core::contest::settle_aged`]): its
    /// copy must be sure to outlive a crash before the journal's own may not.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub(crate) fn durable_merge_identities(&self) -> Result<Vec<(String, u64)>, String> {
        use std::ops::ControlFlow;
        use tempo_core::logbook::sqlite::{Narrow, Order, Scope};
        const QIDS: Narrow = Narrow {
            columns: &["contest_qid", "when_unix"],
            uploads: false,
        };
        let mut seen = Vec::new();
        let mut keep = |r: &QsoRecord| {
            let untouched = r.id.is_some_and(|id| self.pending.row(id).is_none());
            if let Some(c) = r
                .contest
                .as_deref()
                .filter(|c| untouched && !c.qid.is_empty())
            {
                seen.push((c.qid.clone(), r.when_unix));
            }
            ControlFlow::Continue(())
        };
        let crate::logstore::LogRows::Store(reads) = &self.rows;
        reads
            .read(std::time::Duration::ZERO, |db| {
                db.each_narrow(QIDS, Scope::All, Order::Log, &mut keep)
            })
            .map_err(|e| e.to_string())?;
        Ok(seen)
    }

    /// The upload marks on the log's copies of the contest rows `rows` names, under this build's
    /// name or an earlier build's ([`tempo_core::contest::MergeIdentity::names`]), as this
    /// process knows the log ([`Self::rows`]): what a removal from the contest log reports and
    /// cannot take back. The same narrow pass as [`Self::merge_identities`], with the upload
    /// stamps.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub(crate) fn merged_uploads(
        &self,
        rows: &[tempo_core::contest::MergeIdentity],
    ) -> Result<Vec<tempo_core::logbook::UploadState>, String> {
        use std::ops::ControlFlow;
        use tempo_core::logbook::sqlite::{Narrow, Order, Scope};
        const COPIES: Narrow = Narrow {
            columns: &["contest_qid", "when_unix"],
            uploads: true,
        };
        let named = |r: &QsoRecord| {
            r.contest.as_deref().is_some_and(|c| {
                !c.qid.is_empty() && rows.iter().any(|id| id.names(&c.qid, r.when_unix))
            })
        };
        let mut found = Vec::new();
        let mut keep = |r: &QsoRecord| {
            // This process's own version of the row, where one is on its way, as above.
            match r.id.and_then(|id| self.pending.row(id)) {
                Some(Some(mine)) if named(&mine) => found.push(mine.upload.clone()),
                Some(_) => {}
                None if named(r) => found.push(r.upload.clone()),
                None => {}
            }
            ControlFlow::Continue(())
        };
        let crate::logstore::LogRows::Store(reads) = &self.rows;
        reads
            .read(std::time::Duration::ZERO, |db| {
                db.each_narrow(COPIES, Scope::All, Order::Log, &mut keep)
            })
            .map_err(|e| e.to_string())?;
        found.extend(
            self.pending
                .rows_matching(|r| named(r))
                .iter()
                .map(|r| r.upload.clone()),
        );
        Ok(found)
    }

    /// The rows of the log whose call is one `calls` names — each a call as the store keys it,
    /// trimmed and ASCII-uppercased ([`tempo_core::logbook::sqlite::call_norm_of`]) — as this
    /// process knows them ([`Self::rows`]), in log order: the CANDIDATE SUB-LOG a bulk change is
    /// planned on (SPEC-2 v3 §4.6, C19 Part B), read by the `qso_callhist` index.
    ///
    /// ★ It holds every row a bulk change can pair with a row it brings. Every matcher those
    /// changes use compares calls up to ASCII case — untrimmed (`reconcile`'s keys, the import's
    /// dedup key) or with `eq_ignore_ascii_case` (the POTA stamps) — and two calls equal under
    /// either are equal trimmed and ASCII-uppercased: they share a `call_norm`. A call with
    /// characters outside ASCII is no exception, since ASCII case leaves those alone on both
    /// sides alike.
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    pub(crate) fn candidates(
        &self,
        calls: &std::collections::BTreeSet<String>,
    ) -> Result<Vec<Arc<QsoRecord>>, String> {
        self.candidates_seeking(calls, CANDIDATE_SEEKS)
    }

    /// [`Self::candidates`], looking each call up in the store only while there are no more than
    /// `seeks` of them — a test's handle on the one-pass read.
    fn candidates_seeking(
        &self,
        calls: &std::collections::BTreeSet<String>,
        seeks: usize,
    ) -> Result<Vec<Arc<QsoRecord>>, String> {
        use std::ops::ControlFlow;
        use tempo_core::logbook::sqlite::{call_norm_of, Narrow, Order, Scope};
        const CALL_ONLY: Narrow = Narrow {
            columns: &["call"],
            uploads: false,
        };
        let mut ids: Vec<RecordId> = Vec::new();
        let mut keep = |r: &QsoRecord| {
            if calls.contains(&call_norm_of(&r.call)) {
                ids.extend(r.id);
            }
            ControlFlow::Continue(())
        };
        let crate::logstore::LogRows::Store(reads) = &self.rows;
        reads
            .read(std::time::Duration::ZERO, |db| {
                if calls.len() > seeks {
                    // Too many calls to look each up (a whole foreign log.adi): one pass.
                    return db.each_narrow(CALL_ONLY, Scope::All, Order::Log, &mut keep);
                }
                for call in calls {
                    db.each_narrow(CALL_ONLY, Scope::CallNorm(call), Order::Log, &mut keep)?;
                }
                Ok(())
            })
            .map_err(|e| e.to_string())?;
        // This process's rows on their way that carry one of these calls now: an append the store
        // has not taken yet, or a row an edit gave one of these calls — read by id below, so a row
        // the store holds keeps its place in the log.
        let mine = self
            .pending
            .rows_matching(|r| calls.contains(&call_norm_of(&r.call)));
        ids.extend(mine.iter().filter_map(|r| r.id));
        let crate::logstore::LogRows::Store(reads) = &self.rows;
        let stored = reads
            .read(std::time::Duration::ZERO, |db| db.rows_by_ids(&ids))
            .map(|(found, _)| found)
            .map_err(|e| e.to_string())?;
        let mut seen: HashSet<RecordId> = HashSet::with_capacity(stored.len());
        let mut rows = Vec::with_capacity(stored.len());
        for r in stored {
            let Some(id) = r.id else { continue };
            seen.insert(id);
            let row = match self.pending.row(id) {
                Some(Some(mine)) => mine,
                Some(None) => continue,
                None => Arc::new(r),
            };
            // A row an edit on its way took off these calls is not one of theirs any more.
            if calls.contains(&call_norm_of(&row.call)) {
                rows.push(row);
            }
        }
        // Appends the store has not taken: the newest rows of all, in the order they were made.
        rows.extend(
            mine.into_iter()
                .filter(|r| r.id.is_some_and(|id| seen.insert(id))),
        );
        Ok(rows)
    }
}

/// Why a planned change was not made: a row it read is not the row it read any more — changed
/// here, or in another window — and the caller plans again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stale;

/// One change to the log as the station makes it — THE shape of every write (SPEC-2 v3 C19):
/// the rows it takes out and puts in, as the hot index and the store are both told them.
pub(crate) struct RowChange {
    /// What kind of change it is: which watermarks it moves ([`OpClass`]).
    pub(crate) class: OpClass,
    /// The rows it takes out and puts in, in log order ([`RowPair`]).
    pub(crate) pairs: Vec<RowPair>,
    /// A purge: every row goes — no pairs, for the store deletes them in one statement and the
    /// hot index empties at once (SPEC-2 v3 C19, flag (c)). The rows it took out are the index as
    /// it stood, handed to the store whole ([`crate::logstore::LogStore::submit_purge`]), so a
    /// purge the store refused and sends again takes out those rows and no row logged after it.
    pub(crate) purged: bool,
    /// Written in the writer's bulk lane.
    pub(crate) bulk: bool,
    /// `log_meta` keys the store sets with its last chunk (the fill job's `fill_ver`).
    pub(crate) meta: Vec<(&'static str, i64)>,
    /// Whether the store checks that each row the change writes or takes out is still the row its
    /// plan read ([`tempo_core::logbook::writer::Change::expect`]) and turns the change back when
    /// another window changed one since. Every planned change is checked but a take-in of
    /// `log.adi`: its file is accepted as soon as the change is made, before the store holds it,
    /// so a take-in turned back would leave the file's contacts to the mirror to write over.
    pub(crate) checked: bool,
}

/// A change to one row: the row as the plan read it, and as the change leaves it (`None`: the row
/// goes) — planned, or made.
pub type MadeRow = (Arc<QsoRecord>, Option<Arc<QsoRecord>>);

/// What a plan for one row decides, handed the row as it stands: `Ok(Some)` — the change's class
/// and the row as it leaves it (`None`: the row goes); `Ok(None)` — nothing to change;
/// `Err` — refused, changing nothing.
pub type Decided = Result<Option<(OpClass, Option<QsoRecord>)>, RowRefusal>;

/// What `ops`, made in order on `row`, leave: the widest class among them and the row as they
/// leave it (`None`: removed) — or `None` when none of them changes anything (a satellite tag
/// with a blank name). Each op's rule is its one implementation ([`LogOp::apply_to`]).
pub fn ops_on(row: &QsoRecord, ops: &[LogOp]) -> Option<(OpClass, Option<QsoRecord>)> {
    let mut now = Some(row.clone());
    let mut class: Option<OpClass> = None;
    for op in ops {
        let Some(r) = &now else { break };
        match op.apply_to(r) {
            RowAfter::Now(next) => now = Some(*next),
            RowAfter::Gone => now = None,
            RowAfter::Unchanged => continue,
        }
        class = Some(class.map_or(op.class(), |c| wider(c, op.class())));
    }
    class.map(|c| (c, now))
}

/// A bulk change planned on the candidate sub-log ([`plan_on_candidates`]): what it read, and what
/// it makes of it (SPEC-2 v3 §4.6, C19 Part B). Made under the Engine lock by
/// [`StationCore::commit_bulk`], only while nothing it read — and no row of a call it read — has
/// changed since.
#[derive(Debug)]
pub(crate) struct Planned {
    /// The rows it read, each as it read them.
    read: Vec<Arc<QsoRecord>>,
    /// The calls whose rows it read, as the store keys a call: a change since to a row of one of
    /// them — an append included — plans again.
    calls: std::collections::BTreeSet<String>,
    /// The ids rows it appends brought and keep, which the log held nowhere when it looked: one
    /// taken since plans again.
    kept: Vec<RecordId>,
    /// What it changes: each held row it upgrades (as it read it, as it leaves it), in log order,
    /// then each row it appends — whose id is `None` until the commit mints one.
    pairs: Vec<RowPair>,
    /// What a change to a held row is.
    class: OpClass,
}

impl Planned {
    /// Whether it changes nothing: no row upgraded and none appended.
    pub(crate) fn is_empty(&self) -> bool {
        self.pairs.is_empty()
    }

    /// How many held rows it upgrades.
    pub(crate) fn upgraded(&self) -> usize {
        self.pairs
            .iter()
            .filter(|(before, _)| before.is_some())
            .count()
    }

    /// How many held rows it gives `channel`'s confirmation that lacked it: a merge's gains.
    pub(crate) fn gained(&self, channel: tempo_core::reconcile::check::Channel) -> usize {
        self.pairs
            .iter()
            .filter(|(before, after)| {
                before.as_ref().is_some_and(|b| !channel.held(&b.qsl_rcvd))
                    && after.as_ref().is_some_and(|a| channel.held(&a.qsl_rcvd))
            })
            .count()
    }
}

/// ★ Plan a bulk change — an import, a report merge, the POTA stamps — on the candidate sub-log:
/// the rows of the log whose call is one of `calls` (the calls of the rows it brings,
/// [`LogPlan::candidates`]), handed to `op`, THE implementation of the change as it has always run
/// on the whole log (`Logbook::import_adif_with`, `Logbook::merge_report`, …), on a log holding
/// only those rows. Every row the change can pair with is one of them, so it decides exactly
/// what it would decide over the whole log.
///
/// `ids` are the ids the rows it brings carry. A row keeps its own id only where the whole log
/// holds that id nowhere — the rule `op` applies, which the sub-log alone cannot see — and every
/// other row it appends is minted an id when the change is made. `class` is what a change to a
/// held row is. What `op` answered, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_on_candidates<R>(
    plan: &LogPlan,
    calls: impl IntoIterator<Item = String>,
    ids: &[RecordId],
    class: OpClass,
    op: impl FnOnce(&mut Logbook) -> R,
) -> Result<(R, Planned), String> {
    let calls: std::collections::BTreeSet<String> = calls
        .into_iter()
        .map(|c| tempo_core::logbook::sqlite::call_norm_of(&c))
        .collect();
    let read = plan.candidates(&calls)?;
    let held = plan.rows(ids)?;
    let free: HashSet<RecordId> = ids
        .iter()
        .filter(|id| !held.contains_key(id))
        .copied()
        .collect();
    let mut sub = Logbook::new();
    sub.replace_rows(read.clone());
    let out = op(&mut sub);
    let after = sub.records();
    let mut pairs: Vec<RowPair> = read
        .iter()
        .zip(after)
        .filter(|(b, a)| !Arc::ptr_eq(b, a) && ***b != ***a)
        .map(|(b, a)| (Some(Arc::clone(b)), Some(Arc::clone(a))))
        .collect();
    let mut kept = Vec::new();
    let mut taken = HashSet::new();
    for a in after.iter().skip(read.len()) {
        let mut row = QsoRecord::clone(a);
        match row.id {
            Some(id) if free.contains(&id) && taken.insert(id) => kept.push(id),
            _ => row.id = None,
        }
        pairs.push((None, Some(Arc::new(row))));
    }
    Ok((
        out,
        Planned {
            read,
            calls,
            kept,
            pairs,
            class,
        },
    ))
}

/// The calls and the ids of the records an ADIF text holds: what a bulk change bringing them is
/// planned by ([`plan_on_candidates`]).
fn calls_and_ids(text: &str) -> (Vec<String>, Vec<RecordId>) {
    let rows = tempo_core::logbook::parse_adif(text);
    let ids = rows.iter().filter_map(|r| r.id).collect();
    (rows.into_iter().map(|r| r.call).collect(), ids)
}

/// An ADIF import planned ([`plan_on_candidates`]): the contacts the log lacks appended, the ones
/// it holds upgraded from the rows restating them — `Logbook::import_adif`, on the rows of the
/// text's calls. `(added, skipped, merged)`, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_import(
    plan: &LogPlan,
    text: &str,
) -> Result<((usize, usize, usize), Planned), String> {
    let (calls, ids) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &ids, OpClass::Upgrade, |log| {
        let (added, skipped, merged) = log.import_adif(text);
        (added.len(), skipped, merged)
    })
}

/// An import's `(added, skipped, merged)`, and the rows left out of it ([`plan_mirror_take_in`]).
pub(crate) type MirrorCounts = (usize, usize, usize, usize);

/// [`plan_import`] for a `log.adi` found written by something else mid-session, which leaves out one
/// kind of row: a contact of this log exactly as this window's last picture of the file showed it
/// (`pictured`, [`tempo_core::logbook::mirror::Status::pictured`]), corrected or deleted by this
/// window since. Added, it would stand beside the corrected one, or be back whole.
///
/// ⛔ Every other row comes in as an import brings it: a contact counted twice can be deleted, one
/// that is missing is never noticed. So a row that says anything else than the picture did (another
/// program's contact or correction, a copied row), a contact the other window changed, and every
/// failure to find out are an import's. The fourth count is the rows left out.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_mirror_take_in(
    plan: &LogPlan,
    text: &str,
    pictured: Option<i64>,
) -> Result<(MirrorCounts, Planned), String> {
    // Only a file that still begins as Nexus wrote it, which a program adding a contact leaves: an
    // export somebody put there never does, and may hold the log as it was on purpose.
    let pictured = pictured.filter(|_| tempo_core::logbook::mirror::begins_as_written(text));
    let (calls, ids) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &ids, OpClass::Upgrade, |log| {
        let crate::logstore::LogRows::Store(reads) = &plan.rows;
        let now = std::time::Duration::ZERO;
        // Read after the log's rows were: a change committed between the two is in this.
        let changed = pictured
            .and_then(|seq| reads.read(now, |db| db.history_changed_since(seq)).ok())
            .map(|(changed, _)| changed)
            .unwrap_or_default();
        let left_out = std::cell::Cell::new(0);
        let stale = |row: &QsoRecord| {
            let (Some(id), Some(seq)) = (row.id, pictured) else {
                return false;
            };
            // The log holds no such contact any more, so one it held then has changed since; a
            // change the store has not taken yet is this window's own.
            let stale = (changed.contains_key(&id) || plan.pending.row(id).is_some())
                && reads
                    .read(now, |db| {
                        db.row_as_it_stood(row, seq, &|e| crate::loghistory::made_here(&e.run))
                    })
                    .is_ok_and(|(stood, _)| stood);
            left_out.set(left_out.get() + usize::from(stale));
            stale
        };
        let (added, skipped, merged) = log.import_adif_except(text, &stale);
        (added.len(), skipped, merged, left_out.get())
    })
}

/// What the diagnostic log says of a `log.adi` taken in: numbers, never a call. Nothing for a file
/// that held nothing the log did not.
pub(crate) fn taken_in_line(added: usize, merged: usize, left_out: usize) -> Option<String> {
    (added + merged + left_out > 0).then(|| {
        format!(
            "log.adi, written by something other than Nexus, was taken in: {added} added, {merged} \
             brought up to date, {left_out} left out (contacts as they were before Nexus changed \
             or deleted them)"
        )
    })
}

/// Every upload leg.
fn upload_legs_all() -> u8 {
    crate::engine::upload_legs::ALL
}

/// A Client's new contacts at Home planned ([`crate::sharelog`]): each record whose id the log does
/// not hold appended under that id; one whose id it holds left exactly as it is (a resend of what
/// Home took before the link dropped). **By id only**: never the import's same-contact rule, which
/// would fold two operators' real contacts of one station, logged on two computers in the same
/// second, into one — two ids are two contacts, as the shared log's conflict rules say. A record
/// with no id, or an id twice in one text, is not added. `(added, skipped, 0)`, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_append_by_id(
    plan: &LogPlan,
    text: &str,
) -> Result<((usize, usize, usize), Planned), String> {
    let rows = tempo_core::logbook::parse_adif(text);
    let ids: Vec<RecordId> = rows.iter().filter_map(|r| r.id).collect();
    let held = plan.rows(&ids)?;
    plan_on_candidates(plan, Vec::<String>::new(), &ids, OpClass::Append, |log| {
        let (mut added, mut skipped) = (0, 0);
        let mut taken = HashSet::new();
        for rec in rows {
            match rec.id {
                Some(id) if !held.contains_key(&id) && taken.insert(id) => {
                    log.add(rec);
                    added += 1;
                }
                _ => skipped += 1,
            }
        }
        (added, skipped, 0)
    })
}

/// Contacts that waited for the log planned: [`plan_append_by_id`], but one the log holds under
/// another id ([`tempo_core::reconcile::same_by_one_operator`]) reached it another way, and is not
/// added again. Nor is one of `added`, added by this session already: it is not there because it was
/// deleted since. Which those of another id are, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_waiting(
    plan: &LogPlan,
    text: &str,
    added: &HashSet<RecordId>,
) -> Result<(Vec<RecordId>, Planned), String> {
    let rows = tempo_core::logbook::parse_adif(text);
    let (calls, ids) = calls_and_ids(text);
    let held = plan.rows(&ids)?;
    plan_on_candidates(plan, calls, &ids, OpClass::Append, |log| {
        let before = log.records().to_vec();
        let mut taken = HashSet::new();
        let mut there = Vec::new();
        for rec in rows {
            let Some(id) = rec.id else { continue };
            if held.contains_key(&id) || added.contains(&id) || !taken.insert(id) {
                continue;
            }
            if before
                .iter()
                .any(|r| tempo_core::reconcile::same_by_one_operator(r, &rec))
            {
                there.push(id);
            } else {
                log.add(rec);
            }
        }
        there
    })
}

/// [`plan_import`] with "Import new only" (`Logbook::import_adif_new_only`): the contacts the log
/// lacks appended, and the ones it holds left exactly as they are.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_import_new_only(
    plan: &LogPlan,
    text: &str,
) -> Result<((usize, usize, usize), Planned), String> {
    let (calls, ids) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &ids, OpClass::Upgrade, |log| {
        let (added, skipped, merged) = log.import_adif_new_only(text);
        (added.len(), skipped, merged)
    })
}

/// A confirmation report planned (eQSL's): the logged contacts it matches upgraded —
/// `Logbook::merge_report`, on the rows of the report's calls. Its summary, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_report(
    plan: &LogPlan,
    text: &str,
) -> Result<(tempo_core::reconcile::ReconcileSummary, Planned), String> {
    let (calls, _) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &[], OpClass::Upgrade, |log| {
        log.merge_report(text)
    })
}

/// LoTW's confirmation report planned: the logged contacts it matches upgraded, each row only on
/// a contact made under the call it names, `settings_call` being the call in Settings —
/// `Logbook::merge_lotw_report`, on the rows of the report's calls. Its summary, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_lotw_report(
    plan: &LogPlan,
    text: &str,
    settings_call: Option<&str>,
) -> Result<(tempo_core::reconcile::ReconcileSummary, Planned), String> {
    let (calls, _) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &[], OpClass::Upgrade, |log| {
        log.merge_lotw_report(text, settings_call)
    })
}

/// Import ADIF's "Add the unmatched rows as new contacts" for a LoTW report planned: the rows
/// [`plan_lotw_report`] counts as matching no contact appended, marked uploaded to LoTW at
/// `when_unix` — `Logbook::add_lotw_orphans`, on the rows of the report's calls. How many it adds,
/// and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_lotw_orphans(
    plan: &LogPlan,
    text: &str,
    settings_call: Option<&str>,
    when_unix: i64,
) -> Result<(usize, Planned), String> {
    let (calls, _) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &[], OpClass::Upgrade, |log| {
        log.add_lotw_orphans(text, settings_call, when_unix)
    })
}

/// A downloaded logbook planned (QRZ's fetch): its contacts the log lacks appended, and the ones it
/// holds upgraded — `Logbook::merge_downloaded`, on the rows of the download's calls. How many it
/// added and its summary, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_download(
    plan: &LogPlan,
    text: &str,
) -> Result<((usize, tempo_core::reconcile::ReconcileSummary), Planned), String> {
    let (calls, ids) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &ids, OpClass::Upgrade, |log| {
        let (added, summary) = log.merge_downloaded(text);
        (added.len(), summary)
    })
}

/// QRZ's book planned for Apply in Check confirmations: QRZ's own confirmation put on each contact
/// a confirming row of the book pairs with — `Logbook::gain_qrz_confirmations`, on the rows of the
/// book's calls. Unlike Sync from QRZ ([`plan_download`]), it adds no contact and takes nothing
/// else a row carries. The plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_qrz_gains(plan: &LogPlan, text: &str) -> Result<((), Planned), String> {
    let (calls, _) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &[], OpClass::Upgrade, |log| {
        log.gain_qrz_confirmations(text);
    })
}

/// A pota.app export's park references planned onto the logged contacts they match —
/// `Logbook::stamp_ota_refs`, on the rows of the export's calls. `(stamped, already, unmatched)`,
/// and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_ota_refs(
    plan: &LogPlan,
    text: &str,
) -> Result<((usize, usize, usize), Planned), String> {
    let (calls, _) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &[], OpClass::Upgrade, |log| {
        log.stamp_ota_refs(text)
    })
}

/// LoTW's own-QSO report planned: the uploads it shows LoTW holds promoted to accepted, and the
/// ones already accepted stamped again with its time, each row only on a contact made under the
/// call it names (`settings_call`: as [`plan_lotw_report`]) — `Logbook::merge_own_echo`, on the
/// rows of the report's calls. How many were newly promoted, and the plan.
///
/// ⚠️ It reads the store: never under the Engine lock.
pub(crate) fn plan_own_echo(
    plan: &LogPlan,
    text: &str,
    when_unix: i64,
    settings_call: Option<&str>,
) -> Result<(usize, Planned), String> {
    let (calls, _) = calls_and_ids(text);
    plan_on_candidates(plan, calls, &[], OpClass::Stamp, |log| {
        log.merge_own_echo(text, when_unix, settings_call)
    })
}

/// The wider of two classes of change to held rows — the one whose watermarks cover both. Every
/// class a change to one row can have is one of a chain (`IdOnly`/`Stamp` ⊂ `Upgrade` ⊂ `Key` ⊂
/// `Structural`), so one of the two is always it; an append, which is not on the chain, is taken
/// as the widest.
fn wider(a: OpClass, b: OpClass) -> OpClass {
    fn rank(c: OpClass) -> u8 {
        match c {
            OpClass::IdOnly | OpClass::Stamp => 0,
            OpClass::Upgrade => 1,
            OpClass::Key => 2,
            OpClass::Structural | OpClass::Append => 3,
        }
    }
    match if rank(a) >= rank(b) { a } else { b } {
        OpClass::Append => OpClass::Structural,
        w => w,
    }
}

/// What a contact being logged reads for its IOTA reference and its group's name. Each runs under
/// the Engine lock, so they only read what the command layer holds in memory.
pub(crate) struct IotaAtLog {
    /// What the spots say for a call, band and start time.
    #[allow(clippy::type_complexity)]
    pub(crate) spots:
        Box<dyn Fn(&str, &str, u64) -> tempo_core::logbook::offer::SpotIota + Send + Sync>,
    /// Whether a reference is an island group.
    pub(crate) known: Box<dyn Fn(&str) -> bool + Send + Sync>,
    /// The name from the IOTA list for the contact's COMMENT: the picked island's (its
    /// `IOTA_ISLAND_ID`) when the list has it in that group, else the group's; `None` without the
    /// list.
    #[allow(clippy::type_complexity)]
    pub(crate) name: Box<dyn Fn(&str, Option<u32>) -> Option<String> + Send + Sync>,
}

/// A programme and its reference as the log holds a hunted one: the programme's code and the
/// reference in its one spelling, or why not. A reference is read by its OWN programme's rule, so
/// a summit can never be filed as a park.
pub(crate) fn hunted_reference(
    program: &str,
    reference: &str,
) -> Result<(&'static str, String), String> {
    if program.trim().eq_ignore_ascii_case("WWFF") {
        let r = tempo_core::pota::normalize_wwff_ref(reference)
            .ok_or_else(|| format!("invalid WWFF reference {reference:?}"))?;
        return Ok(("WWFF", r));
    }
    let prog = tempo_core::pota::OtaProgram::from_code(program)
        .ok_or_else(|| format!("unknown program {program:?} (POTA/SOTA/WWFF)"))?;
    let r = tempo_core::pota::normalize_ref(prog, reference)
        .ok_or_else(|| format!("invalid {} reference {reference:?}", prog.code()))?;
    Ok((prog.code(), r))
}

pub use tempo_core::message::same_station_place;

/// The park or summit a finished FT contact takes from the station's live spot, when the log has
/// no better answer: the same four facts a pending hunt carries ([`StationCore::pending_hunt`])
/// less the time, which the spot was already judged by. Serialized only into the confirm popup's
/// own journal.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct SpottedPark {
    /// "POTA", "SOTA" or "WWFF".
    pub program: String,
    pub reference: String,
    /// Where it is ("US-ND"); see [`StationCore::pending_hunt`].
    pub places: Vec<String>,
}

/// A finished contact, as the spots are asked about it ([`StationCore::park_at_log`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContactForPark<'a> {
    pub call: &'a str,
    pub band: &'a str,
    pub mode: &'a str,
    /// When the contact ended, unix seconds.
    pub ended_unix: u64,
}

/// What names the one park a contact was made with ([`StationCore::park_at_log`]).
pub(crate) type ParkAtLog = Box<dyn Fn(ContactForPark<'_>) -> Option<SpottedPark> + Send + Sync>;

/// The operator's station: one log, one identity of record, one set of outbound
/// connector queues — shared by every receive/transmit chain the app runs.
pub struct StationCore {
    /// What the station knows about its own clock: the corroborated NTP offset
    /// it is steering by, its age and expiry, and any measurement guard 3
    /// refused. See [`crate::clocksync`] — this is NOT a bare number, because a
    /// bare number cannot say "measured 40 minutes ago and about to stop being
    /// worth applying", which is the whole of what an off-grid operator needs.
    pub(crate) clock: crate::clocksync::ClockState,
    /// One operator-facing line saying WHO owns this machine's clock and what
    /// state it is in — the third-party client that is doing the work, the OS
    /// service that is stopped, the Pi that has never checked its clock against
    /// anything. Produced by `tempo_audio::clockdiag`, which is the layer that
    /// can run OS commands; the engine only carries it to the UI. Empty until a
    /// detection pass has run.
    pub(crate) clock_owner_note: String,
    /// The last detection pass found a real fault Windows can repair (its time
    /// service stopped, not synchronised, or the clock just jumped), and the repair
    /// has not been run. It runs only when the operator presses Repair clock;
    /// `tempo_audio` keeps the repair itself, and the engine carries the fact to
    /// the UI so the button shows.
    pub(crate) clock_repair_available: bool,
    /// A clock repair is running and holds transmit until this moment at the
    /// latest: nothing starts transmitting before then, unless the repair ends
    /// first and takes the hold off ([`crate::engine::Engine::hold_tx_for_clock_repair`]).
    /// Station-wide, because there is one PC clock. On the monotonic clock,
    /// because the repair is what may step the wall clock.
    pub(crate) clock_repair_tx_hold_until: Option<std::time::Instant>,
    /// Whether the device currently driving the station from afar is held from transmit (the
    /// 2026-10-23 sign-in decision): a device the account signed in and was auto-granted control to
    /// may connect, operate the receiver and hold station control, but no transmit ARM starts while
    /// this is set. Additive to every existing transmit guard; Stop and disarming are never touched
    /// ([`crate::engine::Engine::set_remote_transmit_held`]). The engine cannot tell one remote
    /// device from another, so the SERVICE decides — FAIL-CLOSED: a sign-in-granted controller is
    /// held unless a positive, still-valid waiver says otherwise — and sets this at each lease
    /// event; it is off whenever a device not under a hold (or none) controls.
    pub(crate) remote_transmit_held: bool,
    /// WSJT-X-format ALL.TXT decode lines pending flush to disk (when
    /// `settings.write_all_txt`). The engine is I/O-free, so the shell drains this via
    /// [`Self::take_all_txt_pending`] and appends to the log file. Capped so a
    /// never-draining shell can't grow it without bound.
    pub(crate) all_txt_pending: Vec<String>,
    /// ⭐ **Our own FT `Tx` lines, held until their over has ended** — `(unix second the over
    /// ends, line)`, at most [`ALL_TXT_HELD_TX_CAP`].
    ///
    /// The line is made when the over is PLANNED, just before its boundary, and the period
    /// before's boundary-pass decodes are folded after that. Written at once, the reply we
    /// answered read BELOW our answer, stamped 15 s earlier. WSJT-X writes its `Tx` line when PTT
    /// goes up, after those decodes. The line is not made any later, which would move nothing
    /// about when or what is transmitted; it waits here until the over is over (every decode of
    /// the period before is in by then) and goes into the file in time order
    /// ([`Self::take_all_txt_pending_at`]).
    pub(crate) all_txt_held_tx: Vec<(u64, String)>,
    /// Freshly-logged QSOs awaiting the shell's connector auto-upload worker
    /// (QRZ / ClubLog / eQSL). EVERY `Engine::log_qso` path queues here — the
    /// engine auto-log included — so "logged locally but never uploaded" can't
    /// happen for any log path. Drained by [`Self::take_pending_uploads`];
    /// bounded so a worker outage can't grow it without limit.
    pub(crate) pending_uploads: VecDeque<PendingUpload>,
    /// The contacts that have left the log since the engine last looked
    /// ([`Self::take_rows_gone`]), and whether a purge took them all. What the held list keeps
    /// is the engine's, and every change to the log passes [`Self::make`].
    rows_gone: Vec<RecordId>,
    every_row_gone: bool,
    /// Every contact deleted this session and not put back: [`Self::upload_cancelled`]. Off the
    /// lock, the upload worker holds a copy of what it drained, and a sweep what it picked; neither
    /// may send one of these or put it back on the queue.
    gone_ids: std::collections::HashSet<RecordId>,
    /// A purge since the worker's last drain: what it holds is cancelled, whatever its id, and
    /// nothing logged after the purge can be among it.
    purged_since_drain: bool,
    /// Uploads the full queue dropped (#290), held for the connector worker to report — see
    /// [`Self::enqueue_upload`]. Bounded like the queue.
    pub(crate) dropped_uploads: Vec<PendingUpload>,
    /// The callsign corrections made this session, by contact, the latest last: what each took
    /// off the contact, for an undo to put back service by service ([`Self::correction_undone`]).
    /// Memory-only, like the queue whose state it is read against: after a restart an undo knows
    /// nothing of what was sent, and is a correction: the contact is owed and queued to every
    /// service.
    pub(crate) corrections: HashMap<RecordId, Vec<crate::engine::CorrectedFrom>>,
    /// What the upload worker took off the queue this tick, by contact and call: in its hands
    /// until it ends the tick ([`Self::upload_tick_over`]), sent, put back or settled by then.
    in_hand: Vec<(RecordId, String, u8)>,
    /// The undos of a correction made while the worker held the contact's upload under the call
    /// the undo replaced, this tick: by contact, that call and the contact as the undo left it.
    /// What the worker puts back under that call goes as the contact is now
    /// ([`Self::enqueue_upload`]): the log no longer holds the call it carried.
    undone_in_hand: Vec<(RecordId, String, QsoRecord)>,
    /// LoTW batches running now (TQSL signing or sending): a contact one holds may reach LoTW
    /// before its stamp shows. See [`Self::lotw_batch_begun`].
    pub(crate) lotw_batches: u32,
    /// Earliest wall-clock second the NEXT catch-up upload may go out — the pacing slot
    /// allocator for [`UploadOrigin::CatchUp`] (#193). Bumped by
    /// [`CATCHUP_UPLOAD_SPACING_SECS`] every time a catch-up record is queued, so a scan
    /// that enqueues 81 records hands out 81 slots 15 s apart instead of 81 due-nows.
    /// Lives HERE, not in the caller, so every enqueue path is paced by construction —
    /// including the worker's transient-failure re-queue. Memory-only, like the queue it
    /// paces: nothing to restore at startup because nothing survives to be paced.
    pub(crate) catchup_slot_unix: i64,
    /// Last connector-upload outcome (operator-facing toast text) + whether it
    /// succeeded; `upload_tick` bumps on every note so the UI can toast changes.
    pub(crate) upload_note: Option<String>,
    pub(crate) upload_ok: bool,
    pub(crate) upload_tick: u32,
    /// The log's watermarks: the revision at which each kind of change last happened
    /// ([`Watermarks`]), which every cache over the log is kept against, and which move as each
    /// change is followed ([`Self::follow`]). A new log — a load, the attach — starts them fresh.
    marks: Watermarks,
    /// Mints the ids of the contacts the station logs, and the rows its imports and merges add,
    /// under its position id ([`Self::set_posid`]), clear of every nonce the log's minted ids
    /// already carry (SPEC-2 v3 C19).
    minter: Minter,
    /// This process's recent changes, by revision — what a commit's precondition reads.
    recent: Recent,
    /// Where the next change made comes from, when its maker says so in the hold of the lock
    /// that makes it — an undo, a job's run, the contest merge ([`crate::loghistory::Origin`]).
    /// Taken by that change; otherwise the change's own context names its source.
    pub(crate) origin: Option<crate::loghistory::Origin>,
    /// This computer's part in a shared station log ([`crate::sharelog`]): its own log (the
    /// default, and all there is unless the operator turns sharing on), the Home that holds the
    /// log, or a Client whose every change also goes to its outbox, in the change's transaction.
    pub(crate) share: crate::sharelog::Role,
    /// The store that owns the log — see [`crate::logstore`]: the operator's database, or on the
    /// 1.13 path a store in memory that `log.adi` is kept from. A new station holds an empty one in
    /// memory ([`LogStore::in_memory`]) until the launch gives it the operator's
    /// ([`Self::attach_store`]). There is no session without one (SPEC-2 v3 C19, C19L: a launch
    /// where not even a store in memory opens stops, and says why).
    pub(crate) store: LogStore,
    /// Why the store is not in use this session, when it was asked for and could not be opened.
    pub(crate) store_problem: Option<crate::dto::LogStoreProblem>,
    /// Contacts that had waited for this log and this session added ([`crate::logwrite::bring_in`]).
    pub(crate) brought_in: HashSet<RecordId>,
    /// Contacts kept for logs that are not open ([`crate::dto::AppSnapshot::log_waits`]).
    pub(crate) log_waits: Vec<crate::dto::LogWaits>,
    /// The hot index set ([`tempo_core::logbook::hot`]): the duplicate guard, the B4 sets, the
    /// badges, the partner's logged grid, "last worked", the activation count and the contest
    /// session's sweep, each followed row by row as the log changes instead of swept from it.
    /// Always the index of the log as the station holds it (SPEC-2 v3 C19): every change reaches
    /// it through [`Self::follow`], and a whole new picture is installed, never caught up with.
    /// A `Mutex` because the snapshot reads it through `&self` and may open a contest session
    /// there; it is only ever taken under the engine lock, so it never waits — see
    /// [`Self::hot`].
    pub(crate) hot: std::sync::Mutex<HotIndex>,
    /// A `log.adi` the launch read and could not take in at the attach — another window
    /// committed in between, or the read failed — taken in by the next freshness poll
    /// ([`Self::shared_log_job`]).
    pub(crate) pending_take_in: Option<crate::logstore::ForeignLog>,
    /// ADIF file the logbook is persisted to, if the shell set one.
    pub(crate) log_path: Option<PathBuf>,
    /// ADIF journal for the Field Day contest log, if the shell set one — the
    /// in-memory FD log (which lives only inside `Mode::FieldDay`) is
    /// rewritten here on every logged contact and merged back in when a Field
    /// Day mode starts, so a mid-event restart loses nothing.
    pub(crate) fd_log_path: Option<PathBuf>,
    /// Durable journal for the single QSO held by the prompt-to-log popup.
    pub(crate) pending_qso_path: Option<PathBuf>,
    /// How many times the held contacts changed what [`Self::pending_qso_path`] must hold
    /// ([`Engine::held_contacts_written`](crate::engine::Engine::held_contacts_written)).
    pub(crate) held_changes: std::cell::Cell<u64>,
    /// Journal path for the store-and-forward outbound queue (pending_msgs.json) —
    /// written on every queue mutation so held Tempo messages survive a restart.
    pub(crate) pending_msgs_path: Option<PathBuf>,
    /// The thread the two journals above are written on — the Field Day log's and the
    /// message queue's — and the JS8 inbox's (the engine's `js8_journal_path`), so the radio
    /// loop never waits on their fsync (see [`tempo_core::journal`]). No thread until the
    /// first write.
    pub(crate) journals: tempo_core::journal::JournalWriter,
    /// Callsign → DXCC entity resolver, injected by the command layer (which owns
    /// the cty.dat table) so tempo-app stays DXCC-free. `None` in headless tests
    /// (new-DXCC highlighting simply stays off). See [`Self::set_dxcc_resolver`]. Shared, so the
    /// launch can key the hot index it builds off the lock with this very resolver
    /// ([`crate::logstore::HotBuild`]).
    pub(crate) dxcc_resolve: Option<Arc<DxccResolve>>,
    /// DXCC number → the country a contact's record takes from it, injected by the command layer
    /// for [`Self::dxcc_resolve`]'s reason. `COUNTRY` follows the number: what the operator's own
    /// changes write beside it ([`Self::country_for`]), what every insert and fill writes where a
    /// contact has none ([`fill_with`]), and what an export names ([`crate::logexport`]). `None`
    /// in headless tests: `COUNTRY` is the call's, as before the number was followed. See
    /// [`Self::set_dxcc_country_resolver`].
    pub(crate) dxcc_country: Option<Arc<DxccCountry>>,
    /// A `COUNTRY` text → the DXCC number of the entity it names, injected by the command layer
    /// for [`Self::dxcc_resolve`]'s reason. What tells a stored country that names another entity
    /// than the contact's number from one that names the same entity, or none the table knows
    /// ([`Self::contradicted_country`]). `None` in headless tests: no stored country is corrected.
    /// See [`Self::set_country_dxcc_resolver`].
    pub(crate) country_dxcc: Option<Arc<CountryDxcc>>,
    /// (Callsign, heard grid) → US state resolver, injected by the command layer (which owns
    /// the FCC callsign index) — same pattern as [`Self::set_dxcc_resolver`], and injected for
    /// the same reason: tempo-app has no `propagation` dependency, so it cannot reach the index
    /// directly. `None` in headless tests (state simply stays unresolved, never guessed).
    ///
    /// ⚠️ It MUST take the same inputs as the heard side's `us_state_hint(call, grid)`. Passing
    /// only the call would re-open the exact split this exists to close: a call the FCC file
    /// does not list still resolves on the heard side via its grid, so a call-only resolver
    /// would leave `worked_states` unable to match it and NewState would stick forever.
    #[allow(clippy::type_complexity)]
    pub(crate) state_resolve:
        Option<Box<dyn Fn(&str, Option<&str>) -> Option<String> + Send + Sync>>,
    /// What a contact being logged reads for its IOTA reference
    /// ([`tempo_core::logbook::offer::fill_iota_at_log`]) and its group's name
    /// ([`tempo_core::logbook::offer::note_iota_in_comment`]). Injected by the command layer, which
    /// keeps the spots and the island list. `None` in headless tests (nothing is written).
    pub(crate) iota_at_log: Option<IotaAtLog>,
    /// The one park or summit the hunter feed has a finished contact's station at, or `None`.
    /// Injected by the command layer, which keeps the feed. It runs under the Engine lock, so it
    /// only reads what is held in memory. `None` in headless tests (no park is ever added).
    pub(crate) park_at_log: Option<ParkAtLog>,
    /// The log-time path grader, injected by the command layer (which holds the propagation
    /// model and the path card it last computed): for a contact being logged, its graded route
    /// ([`tempo_core::logbook::path_stamp`]). Same pattern as [`Self::set_state_resolver`], for
    /// the same reason — tempo-app has no `propagation` dependency. It runs under the Engine
    /// lock, so it only ever reads what the command layer already holds: no prediction, no
    /// no disk. Its second input is the worked station's decode lateness
    /// ([`crate::engine::Engine`]'s `late_dts_of`), for the grader's aggregate DT gate. `None` in
    /// headless tests (a contact logs with no grade).
    #[allow(clippy::type_complexity)]
    pub(crate) path_at_log: Option<
        Box<
            dyn Fn(
                    &tempo_core::logbook::QsoRecord,
                    &[f32],
                ) -> Option<tempo_core::logbook::path_stamp::PathStamp>
                + Send
                + Sync,
        >,
    >,
    /// Grid → rarity tier (0–3) resolver, injected by the command layer (which
    /// owns the geography table in the propagation crate) — same pattern as
    /// [`Self::set_dxcc_resolver`]. `None` in headless tests (gems stay off).
    #[allow(clippy::type_complexity)]
    pub(crate) grid_rarity_resolve: Option<Box<dyn Fn(&str) -> Option<u8> + Send + Sync>>,
    /// Injected "is this call an active LoTW uploader" check (the shell owns the
    /// ARRL user-activity file + recency window). Presentational only.
    pub(crate) lotw_resolve: Option<LotwResolver>,
    /// Park references the operator imported from their POTA "Hunted Parks.CSV"
    /// (uppercased). Unioned into `park_worked` so hunts made on CW — where the
    /// park ref is never in the exchange, so the log can't know it — still count
    /// as worked. Persisted by the shell; seeded on import + at startup.
    pub(crate) hunted_parks_import: HashSet<String>,
    /// Pending HUNT target (program, normalized ref, activator call, set-at
    /// unix, the places the park or summit is in): set by a one-click hunt; the next QSO logged
    /// with that call auto-tags SIG/SIG_INFO (their_*), takes its state from those places, and
    /// the pend clears. Expires after [`HUNT_TTL_SECS`] — activations end; a forgotten pend must
    /// never stamp a park on an unrelated contact hours later. Session-only.
    ///
    /// The places are the codes the hunter feed writes ("US-ND", "CA-ON"): every US state, DC or
    /// Canadian province the park is in, two or more for a park on a state line, none where the
    /// caller could not place it. The command layer resolves them, outside the Engine lock.
    pub(crate) pending_hunt: Option<(String, String, String, u64, Vec<String>)>,
    /// Per-launch salt for the hound pileup spread (stock re-randomizes each
    /// session; a pure callsign hash parked every operator on the same offset
    /// at every event).
    pub(crate) session_salt: u32,
    /// Directory for saved RX-period WAVs (settings.save_wav) — set by the shell.
    pub(crate) periods_dir: Option<String>,
    /// The latest reconcile summary from the last LoTW / eQSL sync (in-memory,
    /// this session) — its `orphans` drive the confirmation diagnostics. Per source
    /// so a later eQSL sync doesn't clobber the LoTW orphans. Resets on restart
    /// until the next sync.
    pub(crate) last_lotw_reconcile: Option<tempo_core::reconcile::ReconcileSummary>,
    pub(crate) last_eqsl_reconcile: Option<tempo_core::reconcile::ReconcileSummary>,
    /// Orphans from the last QRZ two-way sync (own its slot so an eQSL/LoTW sync
    /// doesn't clobber them). Resets on restart until the next sync.
    pub(crate) last_qrz_reconcile: Option<tempo_core::reconcile::ReconcileSummary>,
    /// The Parks/Summits On The Air activation running now ([`Activation`]) — when set, each
    /// logged QSO is tagged as your activation (POTA/SOTA). `None` = not activating. Kept in
    /// [`Self::activation_path`] on every change, so a restart, a crash or a battery swap in the
    /// field does not silently stop the tagging.
    pub(crate) activation: Option<Activation>,
    /// Where the activation is kept across a restart (`activation.json`, beside settings.json),
    /// if the shell set one. Its own file, never a Settings field: the Settings screen saves the
    /// whole of what it loaded, and an activation started or stopped since would be written back
    /// over.
    pub(crate) activation_path: Option<PathBuf>,
    /// The activation files already exported ([`crate::pota_exports`]), which the bulk edit's
    /// preview names when a change would put one out of date.
    pub(crate) pota_exports: crate::pota_exports::ExportedActivations,
    /// Session gallery of saved SSTV images, newest last. Seeded from the
    /// persisted `gallery.json` at startup; the decode thread appends on each
    /// completed image. Capped at [`SSTV_GALLERY_CAP`].
    pub(crate) sstv_gallery: Vec<crate::dto::SstvGalleryEntry>,
    /// Bumped by every change to [`Self::sstv_gallery`], so a gallery.json writer can tell an
    /// older snapshot from a newer one ([`crate::sstv_gallery::write_gallery_json`]).
    pub(crate) sstv_gallery_gen: u64,
}

/// A Parks/Summits On The Air activation as it runs ([`StationCore::activation`]), and as
/// `activation.json` keeps it across a restart.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Activation {
    /// "POTA" | "SOTA".
    pub program: String,
    /// The park or parks (a two-fer), normalized, in the order given; a summit is one.
    pub refs: Vec<String>,
    /// Where the park or summit is ("US-ND"; two or more for a park on a state line, none where
    /// the caller could not place it).
    #[serde(default)]
    pub places: Vec<String>,
    /// The state you are activating from: the park's own when it names one, else the one you
    /// picked of its states. Its contacts carry it as `MY_STATE`. Never invented: no place, no
    /// pick, no `MY_STATE`.
    #[serde(default)]
    pub state: Option<String>,
    /// The grid you are activating from — the park's, from the park directory, or one you typed —
    /// carried as the contacts' `MY_GRIDSQUARE` instead of the home grid. Never Settings'.
    #[serde(default)]
    pub grid: Option<String>,
    /// When it started, Unix seconds.
    pub started_at: u64,
    /// Taken up from the file at launch rather than started this session, and not yet confirmed
    /// with the screen's "Still activating" ([`StationCore::resume_activation`]). While set the
    /// activation is PAUSED: it stamps nothing on any contact, keys no park and spots nothing. A
    /// file left by a session that ended without Stop may be days old, and the contacts made at
    /// home since are not the park's. Not kept: every launch asks again.
    #[serde(skip)]
    pub restored: bool,
    /// The station profile the station was on before this activation put it on its park's, and
    /// the one it put it on: Stop goes back to the first while the station is still on the
    /// second. Kept in the file with the activation, so Stop after a restart still goes back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station_profile_return: Option<(String, String)>,
}

impl Activation {
    /// The reference the contacts carry as `MY_SIG_INFO`: the park, or a two-fer's parks as a
    /// comma list (the form the writer and the per-park export already read).
    pub fn my_ref(&self) -> String {
        self.refs.join(",")
    }
}

/// The log a new station holds until the launch gives it the operator's: an empty store in memory
/// (SPEC-2 v3 C19, D1-A), so every station keeps its log in a store and a pass over it has one
/// home to read. It resolves no entity: the operator's store is opened with cty.dat's resolver,
/// and this one is replaced by it. Opening one costs about a millisecond. `Err` is why SQLite
/// could not open even that, in words for the operator.
fn open_empty_store() -> Result<LogStore, String> {
    let cannot = |why: &dyn std::fmt::Display| {
        format!("The logbook could not be opened even in memory, so Nexus cannot keep a log: {why}")
    };
    #[cfg(any(test, feature = "test-util"))]
    if EMPTY_STORES_FAIL.with(std::cell::Cell::get) {
        return Err(cannot(&"a test failed the open"));
    }
    let resolve: crate::logstore::StoreResolve =
        Arc::new(|_: &QsoRecord| tempo_core::logbook::sqlite::Resolved::default());
    LogStore::in_memory(resolve).map_err(|e| cannot(&e))
}

/// ⛔ THE LAUNCH'S PRE-CHECK (SPEC-2 v3 C19, C19L — the operator's "stop with a clear message":
/// Nexus refuses to start and says why). Whether this machine can keep a log at all: the empty
/// store in memory every station starts with, opened as `StationCore::new` opens it, and closed
/// again. `Err` is the reason, for the launch to show before it exits cleanly. The launch asks it
/// BEFORE it builds the Engine, so a machine that cannot keep a log never reaches the panic that
/// stands behind it (in `StationCore::new`).
pub fn can_keep_a_log() -> Result<(), String> {
    open_empty_store().map(drop)
}

/// [`open_empty_store`] for [`StationCore::new`], which cannot refuse. A machine that cannot open
/// even an in-memory database is one the launch refused to start on ([`can_keep_a_log`]), so this
/// panic is an invariant: a path that reaches it skipped that check. No session runs without a
/// store.
fn empty_store() -> LogStore {
    open_empty_store().unwrap_or_else(|why| panic!("{why}"))
}

#[cfg(any(test, feature = "test-util"))]
thread_local! {
    /// A test's fault: every open of the empty store in memory on this thread fails
    /// ([`fail_empty_stores_on_this_thread`]).
    static EMPTY_STORES_FAIL: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// FOR TESTS — tempo-app's, and through `test-util` another crate's: while `fail` is set, every
/// open of the empty store in memory on this thread fails, as on a machine where SQLite cannot
/// open even an in-memory database. [`can_keep_a_log`] then answers `Err`, and a station built on
/// this thread panics — so a launch that shows the reason and exits without building its Engine is
/// one this proves never built it. Other threads, and the operator's own store, are untouched.
#[cfg(any(test, feature = "test-util"))]
pub fn fail_empty_stores_on_this_thread(fail: bool) {
    EMPTY_STORES_FAIL.with(|f| f.set(fail));
}

impl StationCore {
    /// A fresh station: an empty log in an empty store in memory, no paths, no injected
    /// resolvers. The shell wires the real ones in at startup (the operator's store, cty.dat /
    /// rarity / LoTW resolvers, journals).
    pub(crate) fn new() -> Self {
        let marks = Watermarks::fresh();
        Self {
            clock: crate::clocksync::ClockState::default(),
            clock_owner_note: String::new(),
            clock_repair_available: false,
            clock_repair_tx_hold_until: None,
            remote_transmit_held: false,
            all_txt_pending: Vec::new(),
            all_txt_held_tx: Vec::new(),
            pending_uploads: VecDeque::new(),
            rows_gone: Vec::new(),
            every_row_gone: false,
            gone_ids: std::collections::HashSet::new(),
            purged_since_drain: false,
            dropped_uploads: Vec::new(),
            corrections: HashMap::new(),
            in_hand: Vec::new(),
            undone_in_hand: Vec::new(),
            lotw_batches: 0,
            catchup_slot_unix: 0,
            upload_note: None,
            upload_ok: false,
            upload_tick: 0,
            marks,
            minter: Minter::new(0, &HashSet::new()),
            recent: Recent::default(),
            origin: None,
            share: crate::sharelog::Role::Own,
            store: empty_store(),
            store_problem: None,
            brought_in: HashSet::new(),
            log_waits: Vec::new(),
            pending_take_in: None,
            // The index of the empty log, at the log's revision: current from the start, so the
            // station never has to build one from the log it holds (SPEC-2 v3 C19).
            hot: std::sync::Mutex::new(HotIndex::default().holding(marks.revision)),
            log_path: None,
            fd_log_path: None,
            pending_qso_path: None,
            held_changes: std::cell::Cell::new(0),
            pending_msgs_path: None,
            journals: Default::default(),
            dxcc_resolve: None,
            dxcc_country: None,
            country_dxcc: None,
            state_resolve: None,
            iota_at_log: None,
            park_at_log: None,
            path_at_log: None,
            grid_rarity_resolve: None,
            lotw_resolve: None,
            hunted_parks_import: HashSet::new(),
            pending_hunt: None,
            session_salt: now_unix_secs() as u32,
            periods_dir: None,
            last_lotw_reconcile: None,
            last_eqsl_reconcile: None,
            last_qrz_reconcile: None,
            activation: None,
            activation_path: None,
            pota_exports: Default::default(),
            sstv_gallery: Vec::new(),
            sstv_gallery_gen: 0,
        }
    }

    /// Where saved RX-period WAVs go (the shell passes `<recordings>/periods`).
    pub fn set_periods_dir(&mut self, dir: &str) {
        self.periods_dir = Some(dir.to_string());
    }

    pub fn periods_dir(&self) -> Option<String> {
        self.periods_dir.clone()
    }

    /// Point the logbook at an ADIF file and load any existing contacts from it — the 1.13
    /// path, where `log.adi` IS the log's durable home. The shell takes it only when the store
    /// cannot be opened ([`Self::attach_store`] is the ordinary launch). With no entity resolver
    /// for the store: see [`Self::set_log_path_resolved`], which the launch uses.
    pub fn set_log_path(&mut self, path: PathBuf) {
        if let Err(why) = self.set_log_path_resolved(
            path,
            Arc::new(|_: &QsoRecord| tempo_core::logbook::sqlite::Resolved::default()),
        ) {
            panic!("{why}");
        }
    }

    /// [`Self::set_log_path`], with cty.dat's answer for the columns the store writes beside each
    /// contact (its entity and CQ zone), as the operator's own store is opened with.
    ///
    /// ★ SPEC-2 v3 C19, D1-A — the operator's "Same code, in-memory database". The contacts are
    /// read as 1.13 read them ([`Logbook::load`]: the anchor copy, the sweep of the copies, the
    /// scrub, the ids), then loaded into a store in this process's memory
    /// ([`LogStore::fallback`]), so every reader of the log reads a store on either path. The
    /// store's lane keeps `log.adi` with 1.13's rules: a pure append appended, anything else
    /// rewritten whole, a change saved once it is in the file, and a file another machine
    /// changed taken in before it is replaced ([`crate::engine::sync_shared_log`]).
    ///
    /// The loaded rows go into the store and the hot index, and nowhere else: no copy of the log
    /// is kept (SPEC-2 v3 C19). `Err` — why — when not even a store in memory opens: the launch
    /// stops and says so (C19L).
    pub fn set_log_path_resolved(
        &mut self,
        path: PathBuf,
        resolve: crate::logstore::StoreResolve,
    ) -> Result<(), String> {
        // The file as the load reads it — statted first, so a write that lands during the load
        // leaves it unaccounted, and it is read again before anything replaces it.
        let folder = tempo_core::logbook::logfile::Folder::of(&path);
        let read = tempo_core::logbook::mirror::file_stamp(&path);
        let mut log = Logbook::load(&path);
        // Each contact's country and state, filled from the resolvers where it carries none, as
        // 1.13's load filled them — before the rows go anywhere, so the store in memory, the hot
        // index and every screen hold the same rows. A load that filled anything writes `log.adi`
        // whole with them, as 1.13's did, once the store holds them.
        let filled = fill_loaded(
            &mut log,
            self.dxcc_resolve.as_deref(),
            self.dxcc_country.as_deref(),
            self.state_resolve.as_deref(),
        );
        let store = LogStore::fallback(&path, folder, read, log.records(), resolve)
            .map_err(|e| format!("log.adi could not be loaded into a store in memory: {e}"))?;
        // The index of exactly the rows loaded, built from them as they are handed on.
        let index = HotIndex::from_rows(
            log.records().iter().map(|r| &**r),
            &StationKeys(self.dxcc_resolve.as_deref()),
        );
        drop(log);
        self.store = store;
        self.install_log(index);
        self.log_path = Some(path);
        if filled {
            self.store.rewrite_log_file();
        }
        Ok(())
    }

    /// Make the store the owner of the log — the ordinary launch since the logbook moved into
    /// its database (see [`crate::logstore`]). The rows come from the store; `log.adi` is not
    /// read, and is from here on a mirror of them.
    ///
    /// ★ THE LOG IS THE STORE'S, FILLS INCLUDED (SPEC-2 v3 D2-A, the operator's choice). The
    /// country and state a contact's call places it in are written INTO the store: every
    /// insert fills both before it writes ([`Self::fill_record`]), and what an older build left
    /// unfilled is filled once, after the window is up, by a background job
    /// ([`crate::logfill`], [`Self::apply_log_fills`]) that runs again only when the resolvers'
    /// data changes. So this attach fills nothing and writes nothing, and memory, the store and
    /// every screen reading either hold the same rows. The one write an open itself can make is
    /// taking in a `log.adi` the store cannot account for ([`Self::take_in_at_attach`]) —
    /// contacts that are in no store at all.
    ///
    /// Hands back the rows a contest session restored at launch is swept from, which the open set
    /// aside in the same picture of the store as the index ([`crate::logstore::HotBuild`]):
    /// they are this log's rows until it next changes.
    ///
    /// Builds nothing and reads nothing: the open built the hot index off the lock, and the log
    /// is the store's alone — no copy of it is kept (SPEC-2 v3 C19).
    pub fn attach_store(&mut self, opened: Opened) -> Option<SessionRows> {
        let Opened {
            store,
            take_in,
            hot,
            outcome,
        } = opened;
        let crate::logstore::Prebuilt {
            index,
            entity,
            recent,
            bound,
        } = hot;
        self.store = store;
        self.store_problem = None;
        self.log_path = self.store.log_path().map(Path::to_path_buf);
        self.install_log(index);
        // The index the open built is keyed by the resolver the launch handed it — this
        // station's own, the one `Arc` ([`crate::logstore::HotBuild`]). One keyed by any other
        // (a test's open) is keyed again, from the store: a read, for an owner holding no Engine
        // guard ([`Self::rekey_hot`]).
        let session_rows = if same_resolver(&entity, &self.dxcc_resolve) {
            Some(SessionRows {
                rows: recent,
                bound,
                marks: self.marks,
                exact: true,
            })
        } else {
            self.rekey_hot();
            None
        };
        if let Some(take_in) = take_in {
            self.take_in_at_attach(take_in);
        }
        // The conversion's last step, once: `log.adi` is still the file it read, which is not
        // the store's picture, and left so every launch until the first change would read it
        // and take it in again — an import, which can write (see `take_in_at_attach`).
        if matches!(
            outcome,
            tempo_core::logbook::migrate::Outcome::Converted { .. }
        ) {
            self.store.refresh_mirror();
        }
        session_rows
    }

    /// A take-in of a `log.adi`'s `text` in one breath — for an owner holding the station with no
    /// Engine guard (a test's lockstep against the write path before C19 B): an import planned on
    /// the store's rows ([`plan_import`]) and made, planned again while the rows it read keep
    /// changing, then the file accepted for the mirror, as the launch's take-in is
    /// ([`Self::take_in_at_attach`], which plans it during the open instead).
    ///
    /// ⚠️ It reads the store: never under the Engine lock.
    #[cfg(test)]
    pub(crate) fn take_in_log_file(
        &mut self,
        text: &str,
        stamp: Option<tempo_core::logbook::mirror::FileStamp>,
    ) {
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let Ok((_, planned)) = plan_import(&plan, text) else {
                return;
            };
            if planned.is_empty()
                || self
                    .commit_bulk_as(&plan, planned, "take in log.adi", false, false)
                    .is_ok()
            {
                if let Some(stamp) = stamp {
                    self.store.accept_log_file(stamp);
                    self.store.refresh_mirror();
                }
                return;
            }
        }
    }

    /// Make the take-in of a `log.adi` the store could not account for, planned at the open
    /// off the lock ([`AttachTakeIn::plan`]) — a file a 1.13 instance wrote to, the operator's own
    /// log from before the store, a restore — so the mirror may replace it without taking
    /// anything with it.
    ///
    /// An IMPORT, with an import's rules: a contact the log lacks is added, one it holds is
    /// brought up to date monotonically (a confirmation, a stamp), and nothing is removed or
    /// un-confirmed. So a 1.13 instance's new contacts arrive; its edits arrive as the import
    /// rules have always treated a restated contact, and a contact it deleted stays — the
    /// visible trades a shared `log.adi` has always made, and never a contact lost.
    ///
    /// Made only while the store's rows are the rows the plan read. Another window committing
    /// between the open and the attach, or a read that failed, leaves the file to the freshness
    /// poll ([`crate::engine::sync_shared_log`]), which plans it again off the lock; until its
    /// contacts are in, the mirror leaves the file where it is.
    fn take_in_at_attach(&mut self, take_in: AttachTakeIn) {
        let AttachTakeIn {
            plan,
            planned,
            file,
        } = take_in;
        let plan = LogPlan {
            rev: self.marks.revision,
            ..plan
        };
        let made = match planned {
            Ok(((added, _, merged), planned)) => {
                if planned.is_empty() {
                    Some((0, 0))
                } else {
                    self.commit_bulk_as(&plan, planned, "take in log.adi", false, false)
                        .ok()
                        .map(|_| (added, merged))
                }
            }
            Err(e) => {
                tempo_core::applog::warn(
                    "logbook",
                    &format!("log.adi could not be taken in at launch ({e}); it is taken in later"),
                );
                None
            }
        };
        let Some((added, merged)) = made else {
            self.pending_take_in = Some(file);
            return;
        };
        if added > 0 || merged > 0 {
            tempo_core::applog::info(
                "logbook",
                &format!(
                    "log.adi held contacts the logbook database did not: {added} added, {merged} \
                     brought up to date"
                ),
            );
        }
        if let Some(stamp) = file.stamp {
            self.store.accept_log_file(stamp);
            // Its contacts are in: the mirror replaces it now, whether or not it held anything
            // new, so it is not read and taken in again at every launch.
            self.store.refresh_mirror();
        }
    }

    // ─── The write path: plan off the Engine lock, make under it (SPEC-2 v3 §4.6, C19 Part B) ───
    //
    // Every write the station makes is ONE `RowChange` — the rows it takes out and puts in — and
    // reaches the store and the hot index as that one change
    // ([`Self::commit`]). A change to rows the log already holds is PLANNED off the Engine lock,
    // on the rows read from the store ([`Self::log_plan`], [`LogPlan::rows`]), and MADE under it
    // only while those rows are still the rows it read ([`Self::unchanged_since`]); otherwise it
    // is planned again, and after [`PLANS`] plans it answers [`RowRefusal::Busy`]. An append reads
    // nothing: the FT auto-log builds its row, takes the duplicate guard's answer from the hot
    // index, and commits — no SQL, so the radio loop never waits on the disk ([`Self::append`]).
    //
    // There is no log in memory (SPEC-2 v3 C19): the store holds the log, and the hot index
    // follows each change as it is made.

    /// What a change planned off the Engine lock reads: the log's rows ([`Self::log_rows`]), this
    /// process's changes the store may not hold yet, and where the log stands. Taken under the
    /// lock — handles and pointers, no I/O — and read after it is released ([`LogPlan::rows`]).
    ///
    /// Another window's commits are NOT taken in here (SPEC-2 v3 C19, D4-A): the plan reads the
    /// store, which holds them — its read is the store's word on the rows — and the change is
    /// made only from rows the hot index holds as the plan read them
    /// ([`Self::unchanged_since`]); the index takes them in off the lock
    /// ([`crate::engine::sync_shared_log`]).
    pub fn log_plan(&mut self) -> LogPlan {
        // A change the store turned back leaves what the plan reads first.
        self.store.take_in_conflicts();
        self.log_view()
    }

    /// The plan a change made in one breath starts from — for an owner holding the station with
    /// no Engine guard (a test's own station or engine): another window's commits and a
    /// `log.adi` something else wrote are taken in first ([`Self::take_in_shared_log`]), as
    /// [`crate::engine::log_plan`] takes them in off the lock for a command.
    ///
    /// ⚠️ It READS THE STORE when something changed: never under the Engine lock.
    pub(crate) fn plan_in_breath(&mut self) -> LogPlan {
        self.take_in_shared_log();
        self.log_plan()
    }

    /// [`Self::log_plan`], for the LoTW batch's stamps, which used to re-read another window's
    /// commits in a way that could move rows. Nothing is re-read into memory any more (SPEC-2
    /// v3 C19), so the two are one.
    pub fn log_plan_moving(&mut self) -> LogPlan {
        self.log_plan()
    }

    /// [`Self::log_plan`] with nothing taken in first — what a READ of rows by id takes under the
    /// lock (the Logbook's answer to a change it just made, a test's look at a row), and the
    /// plan's handles. Pointers and no I/O; read after the lock is released.
    pub fn log_view(&self) -> LogPlan {
        LogPlan {
            rows: self.log_rows(),
            pending: self.store.pending(),
            rev: self.marks.revision,
            foreign: self.store.foreign_commits(),
        }
    }

    /// ★ The commit's precondition (SPEC-2 v3 §4.6): whether the rows a plan read — `rows`, as it
    /// read them — are still those rows. Under the Engine lock, and no I/O.
    ///
    /// - **This process's changes**: none made since the plan was taken touched one of them
    ///   ([`Recent`]).
    /// - **Another window's** (SPEC-2 v3 C19, flag (b), the operator's (a)): none committed since
    ///   the plan was taken. When one has, the change plans again and never writes over it: the
    ///   plan's own read is the store's word on the rows. The cost, named: another window's
    ///   stream of commits (a bulk import, in chunks) can keep a change here planning until it
    ///   answers [`RowRefusal::Busy`].
    /// - **The hot index** holds each of them as the plan read it ([`HotIndex::holds`]): the
    ///   change's pairs can be followed only from rows it holds. A row another window changed
    ///   before the plan, which this window has not taken in yet ([`crate::engine::sync_shared_log`]),
    ///   is read one way and held another, and the change plans again.
    pub(crate) fn unchanged_since(&self, plan: &LogPlan, rows: &[Arc<QsoRecord>]) -> bool {
        let ids: Vec<RecordId> = rows.iter().filter_map(|r| r.id).collect();
        if !self.recent.untouched_since(plan.rev, &ids) {
            return false;
        }
        if self.store.foreign_commits() != plan.foreign {
            return false;
        }
        let hot = self.hot();
        rows.iter().all(|r| hot.holds(r))
    }

    /// Whether the hot index holds every row `pairs` take out or change, as the change read it —
    /// [`Self::unchanged_since`]'s third half, for a bulk change.
    fn holds_as_read(&self, pairs: &[RowPair]) -> bool {
        let hot = self.hot();
        pairs
            .iter()
            .filter_map(|(before, _)| before.as_deref())
            .all(|b| hot.holds(b))
    }

    /// Whether the log has not changed at all since `plan` was taken — here or in another window:
    /// the precondition of a change whose plan read something no row by row check can hold (the
    /// Field Day merge's "already there", read off every row's merge identity).
    pub(crate) fn unchanged_at_all_since(&self, plan: &LogPlan) -> bool {
        self.marks.revision == plan.rev && self.store.foreign_commits() == plan.foreign
    }

    /// ★ Make one change — THE way a row of the log changes (SPEC-2 v3 C19). Under the Engine
    /// lock, no I/O: the station's watermarks move by the change's class; the hot index follows
    /// its pairs ([`Self::follow`]); and it goes to the writer as one [`Change`] built from the
    /// same pairs — a channel send, which on the 1.13 path the lane carries on to `log.adi`. The
    /// ticket, when the store took it: none for a change that writes nothing.
    pub(crate) fn commit(
        &mut self,
        change: RowChange,
        context: &str,
    ) -> Option<tempo_core::logbook::writer::Ticket> {
        self.commit_as(change, context, false)
    }

    /// [`Self::commit`]; `from_file` for a change whose rows came FROM `log.adi` (the 1.13
    /// path's take-in): the lane writes nothing for it.
    fn commit_as(
        &mut self,
        change: RowChange,
        context: &str,
        from_file: bool,
    ) -> Option<tempo_core::logbook::writer::Ticket> {
        // Where it came from, for each contact's history: the maker's word, or the context's.
        let origin = self.origin.take();
        let whole = origin.as_ref().is_some_and(|o| o.whole);
        let note = crate::loghistory::note(origin, context);
        let (marks, taken) = self.make(&change);
        let appends = !change.purged && change.pairs.iter().all(|(before, _)| before.is_none());
        let store = &mut self.store;
        let mut c = Change::of_pairs(marks, change.purged, &change.pairs, store.resolved());
        if !change.checked {
            c.expect.clear();
        }
        if change.bulk {
            c = c.in_bulk();
        }
        c.meta = change.meta;
        c.history = Some(note);
        c.whole = whole;
        // A Client's change goes to its outbox in the same transaction; Home's apply of a Client's
        // change carries its acknowledgement; a Client's take of Home's feed, its cursor.
        c.share = crate::sharelog::share_tag(self.share, &change.pairs);
        // A stamp on held rows, and nothing else, moves nothing a hot index reads: it costs
        // another window sharing the store no rebuild (SPEC-2 v3 C19, D4-A).
        c.stamp_only = change.class == OpClass::Stamp
            && change
                .pairs
                .iter()
                .all(|(before, after)| before.is_some() && after.is_some());
        // On the 1.13 path the store's lane keeps `log.adi` by the rule below: rows only appended
        // are appended to it (SPEC-2 v3 C19, D1-A), and rows that came from it are not written
        // back. The database takes any of them as any change.
        // A purge names no row: one statement deletes them all, and the rows it took out go with it
        // as the index held them — moved, never listed under the lock (SPEC-2 v3 §4.11).
        if change.purged {
            store.submit_purge(c, taken)
        } else if from_file {
            store.submit_quietly(c)
        } else if appends {
            store.submit_appended(c)
        } else {
            store.submit(c)
        }
    }

    /// A change, made in memory: the watermarks it moves the log to, and the hot index following
    /// its pairs — the half of [`Self::commit`] and [`Self::append`] that does not touch the
    /// disk. A purge hands back the index as it stood, for its rows ([`Self::follow_purge`]).
    fn make(&mut self, change: &RowChange) -> (Watermarks, Option<HotIndex>) {
        self.note_rows_gone(change);
        // The pairs start where the index does: nothing reached the log around the station.
        let at = hot_mut(&mut self.hot).at();
        self.check_in_step(at);
        let mut marks = self.marks;
        marks.mark(change.class);
        // A change that also appends rows after the rows it changed (an import's new contacts
        // beside the ones it upgraded) moves an append's watermarks too, after its own.
        if change.class != OpClass::Append
            && change
                .pairs
                .iter()
                .any(|(before, after)| before.is_none() && after.is_some())
        {
            marks.mark(OpClass::Append);
        }
        if change.purged {
            debug_assert!(
                change.pairs.is_empty(),
                "a purge is told with no row pairs: it takes out every row"
            );
            return (marks, self.follow_purge(marks));
        }
        self.follow(&change.pairs, marks);
        (marks, None)
    }

    /// A contact that leaves the log, by any change, leaves every upload not yet sent: it comes off
    /// the queue here at once, whatever it owes, and the engine takes it off the held list and HRD's
    /// queue ([`crate::engine::Engine::settle_gone_rows`]). A contact put back is no longer
    /// cancelled, though what was cancelled is not queued again. Only that contact's entries go: no
    /// other's legs, and none of the upload stamps on the rows, which are what stop a duplicate.
    fn note_rows_gone(&mut self, change: &RowChange) {
        let start = self.rows_gone.len();
        for (before, after) in &change.pairs {
            match (before, after) {
                (Some(row), None) => {
                    if let Some(id) = row.id {
                        self.rows_gone.push(id);
                        self.gone_ids.insert(id);
                    }
                }
                (None, Some(row)) if !self.gone_ids.is_empty() => {
                    if let Some(id) = row.id {
                        self.gone_ids.remove(&id);
                    }
                }
                _ => {}
            }
        }
        if change.purged {
            self.every_row_gone = true;
            self.purged_since_drain = true;
            self.pending_uploads.clear();
        } else if self.rows_gone.len() != start {
            let gone = &self.rows_gone[start..];
            self.pending_uploads
                .retain(|p| !p.rec.id.is_some_and(|id| gone.contains(&id)));
        }
    }

    /// Whether `rec`, a copy held off the lock, has been cancelled by its contact leaving the log.
    pub(crate) fn upload_cancelled(&self, rec: &QsoRecord) -> bool {
        self.purged_since_drain || self.deleted(rec)
    }

    /// Whether the contact of `rec` was deleted this session and not put back. A purge names no ids:
    /// each drain says for itself whether one happened since it took its copies.
    pub(crate) fn deleted(&self, rec: &QsoRecord) -> bool {
        rec.id.is_some_and(|id| self.gone_ids.contains(&id))
    }

    /// The contacts that have left the log since the last call, and whether every one has.
    pub(crate) fn take_rows_gone(&mut self) -> (Vec<RecordId>, bool) {
        (
            std::mem::take(&mut self.rows_gone),
            std::mem::take(&mut self.every_row_gone),
        )
    }

    /// ★ Make a change planned off the Engine lock (SPEC-2 v3 §4.6) — under it. `rows` are the
    /// plan's pairs: each row as the plan read it, and as the change leaves it (`None`: it goes).
    /// [`Stale`], changing nothing, when one of the rows it read is no longer the row the plan
    /// read ([`Self::unchanged_since`]): the caller plans again.
    pub(crate) fn commit_planned(
        &mut self,
        plan: &LogPlan,
        class: OpClass,
        rows: Vec<MadeRow>,
        bulk: bool,
        meta: Vec<(&'static str, i64)>,
        context: &str,
    ) -> Result<Option<tempo_core::logbook::writer::Ticket>, Stale> {
        let read: Vec<Arc<QsoRecord>> = rows.iter().map(|(b, _)| Arc::clone(b)).collect();
        if !self.unchanged_since(plan, &read) {
            return Err(Stale);
        }
        let pairs = rows.into_iter().map(|(b, a)| (Some(b), a)).collect();
        Ok(self.commit(
            RowChange {
                class,
                pairs,
                purged: false,
                bulk,
                meta,
                checked: true,
            },
            context,
        ))
    }

    /// Make an undo planned off the Engine lock ([`crate::loghistory`]) — under it, from `origin`.
    /// `pairs` are each contact as the plan read it (`None`: absent, for one put back) and as the
    /// undo leaves it. [`Stale`], changing nothing, when a row it read has changed since, or a
    /// contact it puts back has been changed here since the plan (another window's is the store's
    /// to refuse: every pair is checked as it is written).
    ///
    /// **A contact it would put back that was logged again after it was deleted is left out**
    /// (`restores`, read off the lock from the history): one of the contacts added since its
    /// delete, not by an undo, that the log's duplicate rule calls the same contact, asked of the
    /// hot index here, under the lock — the rows the undo itself takes out not among them. A
    /// contact the log held beside it before the delete never blocks it: the log held both. A
    /// change made here since the plan, which the history read may not have seen, that touched
    /// such a contact makes it [`Stale`], to be planned again. `restores.anyway` puts every one
    /// back. The ids left out come back beside the ticket; the rest is made.
    ///
    /// `pairs` and `origin` are taken only when the change is made: on [`Stale`] they are left
    /// with the caller, to be dropped once the lock is released — a run's are the whole run.
    pub(crate) fn commit_undo(
        &mut self,
        plan: &LogPlan,
        class: OpClass,
        pairs: &mut Vec<RowPair>,
        origin: &mut Option<crate::loghistory::Origin>,
        restores: &crate::loghistory::Restores,
    ) -> Result<(Option<tempo_core::logbook::writer::Ticket>, Vec<RecordId>), Stale> {
        let read: Vec<Arc<QsoRecord>> = pairs.iter().filter_map(|(b, _)| b.clone()).collect();
        let put_back: Vec<RecordId> = pairs
            .iter()
            .filter(|(b, _)| b.is_none())
            .filter_map(|(_, a)| a.as_ref().and_then(|a| a.id))
            .collect();
        if !self.unchanged_since(plan, &read) || !self.recent.untouched_since(plan.rev, &put_back) {
            return Err(Stale);
        }
        let mut duplicates = Vec::new();
        if !put_back.is_empty() && !restores.anyway {
            let Some(since_plan) = self.recent.ids_since(plan.rev) else {
                return Err(Stale);
            };
            // Nothing added since the deletes, and nothing changed here since the plan: no
            // contact can block one, and a whole run's put-backs are not each asked.
            if restores.logged_since.is_empty() && since_plan.is_empty() {
                return self.commit_undo_made(class, pairs, origin, duplicates);
            }
            let taken_out: HashSet<RecordId> = pairs
                .iter()
                .filter(|(_, a)| a.is_none())
                .filter_map(|(b, _)| b.as_ref().and_then(|b| b.id))
                .collect();
            let hot = self.hot();
            let mut stale = false;
            pairs.retain(|(before, after)| match (before, after) {
                (None, Some(a)) => {
                    let deleted_at =
                        a.id.and_then(|id| restores.deleted_at.get(&id).copied())
                            .unwrap_or(i64::MIN);
                    let logged_again = hot.is_duplicate_among(a, |id| {
                        !taken_out.contains(&id)
                            && restores
                                .logged_since
                                .get(&id)
                                .is_some_and(|&seq| seq > deleted_at)
                    });
                    if logged_again {
                        duplicates.extend(a.id);
                        return false;
                    }
                    stale |= !since_plan.is_empty()
                        && hot.is_duplicate_among(a, |id| {
                            !taken_out.contains(&id) && since_plan.contains(&id)
                        });
                    true
                }
                _ => true,
            });
            if stale {
                return Err(Stale);
            }
        }
        self.commit_undo_made(class, pairs, origin, duplicates)
    }

    /// [`Self::commit_undo`]'s change, made: what is left of `pairs`, from `origin`.
    fn commit_undo_made(
        &mut self,
        class: OpClass,
        pairs: &mut Vec<RowPair>,
        origin: &mut Option<crate::loghistory::Origin>,
        duplicates: Vec<RecordId>,
    ) -> Result<(Option<tempo_core::logbook::writer::Ticket>, Vec<RecordId>), Stale> {
        if pairs.is_empty() {
            return Ok((None, duplicates));
        }
        let pairs = std::mem::take(pairs);
        let bulk = pairs.len() > tempo_core::logbook::writer::CHUNK_ROWS;
        self.origin = origin.take();
        let ticket = self.commit(
            RowChange {
                class,
                pairs,
                purged: false,
                bulk,
                meta: Vec::new(),
                checked: true,
            },
            "undo",
        );
        Ok((ticket, duplicates))
    }

    /// ★ Make a bulk change planned off the Engine lock on the candidate sub-log
    /// ([`plan_on_candidates`]) — under it, in the writer's bulk lane. [`Stale`], changing
    /// nothing, when a row it read has changed since, a row of a call it read was added or
    /// changed, an id it keeps was taken, or another window committed: the caller plans again.
    ///
    /// Each row it appends is filled (its country and US state, SPEC-2 v3 D2-A) and given an id
    /// here, as every insert is — the station mints the ones it did not keep its own of. A change
    /// that only appends is an append; one that upgrades held rows is `planned`'s class, and its
    /// appends move an append's watermarks after it ([`Self::make`]). What it made: the ticket,
    /// and the rows it appended, as appended.
    pub(crate) fn commit_bulk(
        &mut self,
        plan: &LogPlan,
        planned: Planned,
        context: &str,
    ) -> Result<
        (
            Option<tempo_core::logbook::writer::Ticket>,
            Vec<Arc<QsoRecord>>,
        ),
        Stale,
    > {
        self.commit_bulk_as(plan, planned, context, false, true)
    }

    /// [`Self::commit_bulk`]; `from_file` for a change whose rows came FROM `log.adi` — the 1.13
    /// path taking in what another machine wrote to it — for which the lane writes nothing
    /// ([`LogStore::submit_quietly`]).
    #[allow(clippy::type_complexity)]
    fn commit_bulk_as(
        &mut self,
        plan: &LogPlan,
        planned: Planned,
        context: &str,
        from_file: bool,
        checked: bool,
    ) -> Result<
        (
            Option<tempo_core::logbook::writer::Ticket>,
            Vec<Arc<QsoRecord>>,
        ),
        Stale,
    > {
        let mut ids: HashSet<RecordId> = planned.read.iter().filter_map(|r| r.id).collect();
        ids.extend(&planned.kept);
        if !self
            .recent
            .untouched_since_calls(plan.rev, &ids, &planned.calls)
            || self.store.foreign_commits() != plan.foreign
            || !self.holds_as_read(&planned.pairs)
        {
            return Err(Stale);
        }
        let class = if planned.upgraded() == 0 {
            OpClass::Append
        } else {
            planned.class
        };
        let (country, number, state) = (
            self.dxcc_resolve.as_deref(),
            self.dxcc_country.as_deref(),
            self.state_resolve.as_deref(),
        );
        let mut appended = Vec::new();
        let mut pairs = Vec::with_capacity(planned.pairs.len());
        for (before, after) in planned.pairs {
            match (before, after) {
                (None, Some(row)) => {
                    let mut row = QsoRecord::clone(&row);
                    fill_with(&mut row, country, number, state);
                    if row.id.is_none() {
                        row.id = Some(self.minter.mint());
                    }
                    let row = Arc::new(row);
                    appended.push(Arc::clone(&row));
                    pairs.push((None, Some(row)));
                }
                pair => pairs.push(pair),
            }
        }
        let ticket = self.commit_as(
            RowChange {
                class,
                pairs,
                purged: false,
                bulk: true,
                meta: Vec::new(),
                checked,
            },
            context,
            from_file,
        );
        Ok((ticket, appended))
    }

    /// ★ Add contacts to the log — the append every logged contact makes (the FT auto-log, the
    /// cockpit's Log button, the manual form, Remote) and the contest merge's rows — and hand them
    /// back with their ids: the one each carries, or one the station mints.
    ///
    /// ⛔ **NO SQL, and no pass over the log** (SPEC-2 v3 §4.6; the FT gate): the rows are built
    /// in memory, taken by the hot index, and handed to the writer as they are
    /// ([`Change::appended`]) — a channel send — so the radio loop never waits on the disk. The
    /// duplicate guard was asked of the hot index before this, by the caller.
    ///
    /// With `receipt`, a receipt per change for a caller that proves it on disk after releasing
    /// the lock (Remote); `None` when nothing was handed on (no row to append).
    pub(crate) fn append(
        &mut self,
        mut recs: Vec<QsoRecord>,
        receipt: bool,
    ) -> (
        Vec<QsoRecord>,
        Option<Vec<tempo_core::logbook::LogAppendReceipt>>,
    ) {
        for r in &mut recs {
            if r.id.is_none() {
                r.id = Some(self.minter.mint());
            }
            // In the log's one form whoever hands the row over (`Engine::log_qso` has already
            // made it so, for its duplicate guard): the hot index holds the row as the writer
            // stores it, and the store reads every row back in that form, so a row taken in any
            // other way would be held one way here and read another there.
            tempo_core::logbook::canonical::contact(r);
        }
        let rows: Vec<Arc<QsoRecord>> = recs.iter().cloned().map(Arc::new).collect();
        let pairs: Vec<RowPair> = rows.iter().map(|r| (None, Some(Arc::clone(r)))).collect();
        let (marks, _) = self.make(&RowChange {
            class: OpClass::Append,
            pairs: pairs.clone(),
            purged: false,
            bulk: false,
            meta: Vec::new(),
            // An append reads nothing, and goes to the store as it is ([`Change::appended`]).
            checked: false,
        });
        // An append: on the 1.13 path its rows are appended to `log.adi`, as 1.13 appended them
        // (SPEC-2 v3 C19, D1-A), where the database takes them as any change.
        // A contact logged from a Remote client proves itself on disk (`receipt`); every other
        // append is the operator's here, unless its maker said otherwise (the contest merge).
        let origin = self.origin.take().unwrap_or_else(|| {
            crate::loghistory::Origin::from(if receipt {
                tempo_core::logbook::history::Source::Remote
            } else {
                tempo_core::logbook::history::Source::Operator
            })
        });
        let note = crate::loghistory::note(Some(origin), "append");
        let store = &mut self.store;
        let mut change = Change::appended(&rows, marks, store.resolved());
        change.history = Some(note);
        // The door every logged contact passes: a Client's goes to its outbox with it.
        change.share = crate::sharelog::share_tag(self.share, &pairs);
        let ticket = store.submit_appended(change);
        let receipts = match (ticket, receipt) {
            // Redeemed once the change is safe: committed, and on the 1.13 path in `log.adi` too.
            (Some(ticket), true) => Some(vec![store.receipt(ticket)]),
            (Some(_), false) => Some(Vec::new()),
            (None, _) => None,
        };
        (recs, receipts)
    }

    /// Point the Field Day contest log at its durable ADIF journal. Called once
    /// by the shell at startup (beside [`Self::set_log_path`]); the journal is
    /// rewritten on every FD contact and restored when FD mode starts.
    pub fn set_fd_log_path(&mut self, path: PathBuf) {
        self.fd_log_path = Some(path);
    }

    /// Point the prompt-to-log hold at its durable journal. Called once by the shell at
    /// startup, beside [`Self::set_fd_log_path`].
    pub fn set_pending_qso_path(&mut self, path: PathBuf) {
        self.pending_qso_path = Some(path);
    }

    pub fn set_pending_msgs_path(&mut self, path: PathBuf) {
        self.pending_msgs_path = Some(path);
    }

    /// Inject the callsign → DXCC entity resolver (the command layer passes
    /// `propagation::dxcc::resolve`-backed closure). Rebuilds the worked-entity
    /// index so new-DXCC decode highlighting works from the next snapshot.
    pub fn set_dxcc_resolver(
        &mut self,
        resolve: impl Fn(&str) -> Option<String> + Send + Sync + 'static,
    ) {
        self.set_dxcc_resolver_shared(Arc::new(resolve));
    }

    /// [`Self::set_dxcc_resolver`], with a resolver the caller shares — the launch, which keys
    /// the hot index it has the store build with the same one ([`crate::logstore::HotBuild`]).
    pub fn set_dxcc_resolver_shared(&mut self, resolve: Arc<DxccResolve>) {
        self.dxcc_resolve = Some(resolve);
        // Every row's entity comes from the resolver, so a new one re-keys the hot index. The
        // rows' own country is the store's (SPEC-2 v3 D2-A): each insert fills it, and the fill
        // job fills what an older build left.
        self.rekey_hot();
    }

    /// Inject the DXCC number → country resolver (the command layer passes a closure over
    /// `propagation::dxcc::country_by_dxcc`). No index is keyed by it, so nothing is rebuilt: it
    /// names the `COUNTRY` the operator's next change writes, an insert's fill, and an export's.
    pub fn set_dxcc_country_resolver(
        &mut self,
        country: impl Fn(u32) -> Option<String> + Send + Sync + 'static,
    ) {
        self.dxcc_country = Some(Arc::new(country));
    }

    /// Inject the `COUNTRY` text → DXCC number resolver (the command layer passes
    /// `propagation::dxcc::dxcc_by_name`). Nothing is keyed by it: it is read by an edit, to tell
    /// a stored country that contradicts the contact's DXCC number ([`Self::contradicted_country`]).
    pub fn set_country_dxcc_resolver(
        &mut self,
        number: impl Fn(&str) -> Option<u32> + Send + Sync + 'static,
    ) {
        self.country_dxcc = Some(Arc::new(number));
    }

    /// The `COUNTRY` a contact with `call`, left holding the DXCC number `dxcc`, takes when the
    /// operator changes it: the name that number gives it, so the two never disagree; else, with
    /// no number or one that names no entity, its call's entity, as every edit has always written.
    /// `None` when neither resolver names one (a headless test's station).
    pub(crate) fn country_for(&self, call: &str, dxcc: Option<u32>) -> Option<String> {
        country_from(
            self.dxcc_country.as_deref(),
            self.dxcc_resolve.as_deref(),
            call,
            dxcc,
        )
    }

    /// The DXCC number the awards count `stored` under, as they choose it: the first of LoTW's
    /// ([`tempo_core::logbook::record_lotw_dxcc`]) and the log's own that names an entity — a
    /// number naming none is passed over — and none at all at 0, the number of no entity, which
    /// the awards count under nothing. `None` too where no number names one, or with no table.
    fn counted_dxcc(&self, stored: &QsoRecord) -> Option<u32> {
        let name = self.dxcc_country.as_deref()?;
        for number in [tempo_core::logbook::record_lotw_dxcc(stored), stored.dxcc]
            .into_iter()
            .flatten()
        {
            if number == 0 {
                return None;
            }
            if name(number).is_some() {
                return Some(number);
            }
        }
        None
    }

    /// The `COUNTRY` an edit writes over `stored`'s own, where that names ANOTHER DXCC entity than
    /// the number the awards count the contact under — LoTW's where the contact carries one
    /// ([`tempo_core::logbook::record_lotw_dxcc`]), else the log's own: that number's name.
    /// `None` — the stored text stays exactly as it is — for a contact with no number or one that
    /// names no entity, and for a text naming the number's own entity in any spelling the table
    /// knows, or naming none it knows ("Germany"), or spelling the number's own name in another
    /// case (a deleted entity's "Palestine", whose current namesake is another number): only a
    /// text the table places elsewhere is known to be wrong.
    fn contradicted_country(&self, stored: &QsoRecord) -> Option<String> {
        let number = self.counted_dxcc(stored)?;
        let text = stored.country.as_deref()?;
        let named = self.country_dxcc.as_deref()?(text)?;
        if named == number {
            return None;
        }
        let name = self.dxcc_country.as_deref()?(number)?;
        let folded = |s: &str| {
            s.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase()
        };
        (folded(&name) != folded(text)).then_some(name)
    }

    /// Build the hot index again under the DXCC resolver the station now holds, which keys
    /// every row's entity (SPEC-2 v3 C19). An index of no row is the same under any resolver,
    /// and that is the launch's case: it sets the resolver before the log is attached, and the
    /// attach installs an index keyed by it. Otherwise the index is built from the store, and
    /// one the store cannot build in time is let go of, to be built by the freshness poll
    /// ([`crate::engine::sync_shared_log`]).
    ///
    /// ⚠️ With rows it READS THE STORE, so it is for an owner holding no Engine guard (a test's
    /// engine); the launch holds no row when it calls it.
    fn rekey_hot(&mut self) {
        let session = {
            let hot = hot_mut(&mut self.hot);
            if hot.rows() == 0 {
                return;
            }
            hot.session_key()
        };
        let index = self
            .store
            .index_read(self.dxcc_resolve.clone(), session, self.marks)
            .read(crate::logstore::INDEX_READ_WAIT)
            .ok()
            .filter(|built| built.exact && built.marks == self.marks)
            .map(|built| built.index);
        match index {
            Some(index) => self.install_hot(index),
            None => hot_mut(&mut self.hot).invalidate(),
        }
    }

    /// Inject the (callsign, heard grid) → US state resolver (the command layer passes a
    /// closure over the FCC callsign index — the SAME `us_state_hint` the heard side uses). The
    /// store's rows carry their states (SPEC-2 v3 D2-A): each insert fills its own, and the fill
    /// job fills what an older build left, so the needed board, WAS and the awards matrix all see
    /// the states already worked; the 1.13 path's load fills its rows as it loads them.
    ///
    /// No rebuild of the hot index here, unlike [`Self::set_dxcc_resolver`]: worked STATES are
    /// not part of it (that holds entities/grids/parks). They are folded into
    /// `propagation::LogNeeds` from the records themselves, so backfilling the records is
    /// exactly what the needs side reads.
    pub fn set_state_resolver(
        &mut self,
        resolve: impl Fn(&str, Option<&str>) -> Option<String> + Send + Sync + 'static,
    ) {
        self.state_resolve = Some(Box::new(resolve));
    }

    /// Inject what a contact being logged reads for its IOTA reference ([`Self::iota_at_log`]).
    pub fn set_iota_at_log(
        &mut self,
        spots: impl Fn(&str, &str, u64) -> tempo_core::logbook::offer::SpotIota + Send + Sync + 'static,
        known: impl Fn(&str) -> bool + Send + Sync + 'static,
        name: impl Fn(&str, Option<u32>) -> Option<String> + Send + Sync + 'static,
    ) {
        self.iota_at_log = Some(IotaAtLog {
            spots: Box::new(spots),
            known: Box::new(known),
            name: Box::new(name),
        });
    }

    /// Inject what names the park of a finished contact from the spots ([`Self::park_at_log`]).
    pub fn set_park_at_log(
        &mut self,
        park: impl Fn(ContactForPark<'_>) -> Option<SpottedPark> + Send + Sync + 'static,
    ) {
        self.park_at_log = Some(Box::new(park));
    }

    /// Inject the log-time path grader ([`Self::path_at_log`]).
    pub fn set_path_grader(
        &mut self,
        grade: impl Fn(
                &tempo_core::logbook::QsoRecord,
                &[f32],
            ) -> Option<tempo_core::logbook::path_stamp::PathStamp>
            + Send
            + Sync
            + 'static,
    ) {
        self.path_at_log = Some(Box::new(grade));
    }

    /// Inject the grid → rarity-tier (0–3) resolver (the command layer passes a
    /// `propagation::gridrarity::tier_u8`-backed closure). Purely presentational
    /// — decodes/roster gain their rarity gems from the next snapshot.
    pub fn set_grid_rarity_resolver(
        &mut self,
        resolve: impl Fn(&str) -> Option<u8> + Send + Sync + 'static,
    ) {
        self.grid_rarity_resolve = Some(Box::new(resolve));
    }

    /// Rarity of a heard grid via the injected resolver; `None` when unwired,
    /// grid-less, or invalid.
    pub(crate) fn rarity_of(&self, grid: Option<&str>) -> Option<crate::dto::GridRarity> {
        let g = grid?.trim();
        if g.is_empty() {
            return None;
        }
        let f = self.grid_rarity_resolve.as_ref()?;
        f(g).map(crate::dto::GridRarity::from_tier)
    }

    /// Inject the callsign → active-LoTW-uploader check (the shell backs it with
    /// ARRL's lotw-user-activity.csv + the operator's recency window). Purely
    /// presentational — decodes/roster gain their LoTW marks from the next snapshot.
    pub fn set_lotw_resolver(&mut self, resolve: impl Fn(&str) -> bool + Send + Sync + 'static) {
        self.lotw_resolve = Some(Box::new(resolve));
    }

    /// Whether a heard call uploads to LoTW (via the injected resolver); `false`
    /// when unwired — the honest default is no highlight, never a guess. Asked about the call
    /// inside a hash's brackets ([`lookup_call`](tempo_core::message::lookup_call)), as WSJT-X
    /// asks about the bracket-stripped call; the unresolved `<...>` is nobody.
    pub(crate) fn lotw_user(&self, call: Option<&str>) -> bool {
        let (Some(c), Some(f)) = (call, self.lotw_resolve.as_ref()) else {
            return false;
        };
        tempo_core::message::lookup_call(c).is_some_and(|c| f(&c))
    }

    /// Write the fills the background job found (SPEC-2 v3 D2-A, [`crate::logfill`]) into the
    /// log, in one breath, as ONE change in the writer's bulk lane — with `fill_ver` on that
    /// change's last chunk, so the store names the resolver data its fills come from only once
    /// every one of them is on disk. Returns how many contacts gained a field. The job itself
    /// plans its fills with the Engine lock released ([`crate::logwrite::fill`]); this is the
    /// same plan and commit for an owner with the log in hand.
    ///
    /// Each fill lands only in a field the contact still lacks, as the plan reads it: one edited,
    /// filled or deleted since the job read it keeps what it has now ([`fill_pairs`]). Nothing on
    /// the 1.13 path, where the job never runs.
    pub fn apply_log_fills(&mut self, fills: &[LogFill], fill_ver: i64) -> usize {
        let ids: Vec<RecordId> = fills.iter().map(|f| f.id).collect();
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let rows = match plan.rows(&ids) {
                Ok(rows) => rows,
                Err(e) => {
                    tempo_core::applog::error(
                        "logbook",
                        &format!("the fill job could not read the logbook: {e}"),
                    );
                    return 0;
                }
            };
            let pairs = fill_pairs(&rows, fills);
            let n = pairs.len();
            let meta = vec![(crate::logfill::FILL_VER, fill_ver)];
            if self
                .commit_planned(&plan, fill_class(n), pairs, true, meta, "fill")
                .is_ok()
            {
                return n;
            }
        }
        tempo_core::applog::warn(
            "logbook",
            "the fill job's contacts kept changing under it; it runs again at the next launch",
        );
        0
    }

    /// One-click HUNT: remember the activator + park so the NEXT QSO logged
    /// with that call auto-tags `SIG`/`SIG_INFO` (POTA) / `SOTA_REF` — the
    /// hunter-side ADIF credit. Validates like [`Self::set_activation`]; a WWFF
    /// area is hunted too ([`tempo_core::pota::normalize_wwff_ref`]), and it alone,
    /// since WWFF is no programme an activation runs under.
    ///
    /// `places` are where the park or summit is ("US-ND"; see [`Self::pending_hunt`]): the
    /// contact's state comes from them, never from the activator's licence.
    pub fn set_hunt_target(
        &mut self,
        call: &str,
        program: &str,
        reference: &str,
        places: Vec<String>,
    ) -> Result<(), String> {
        let (code, normalized) = hunted_reference(program, reference)?;
        let c = call.trim().to_uppercase();
        if c.is_empty() {
            return Err("no activator callsign".into());
        }
        self.pending_hunt = Some((code.to_string(), normalized, c, now_unix_secs(), places));
        Ok(())
    }

    /// Drop the pending hunt target (operator cancelled / moved on).
    pub fn clear_hunt_target(&mut self) {
        self.pending_hunt = None;
    }

    /// The pending hunt (program, reference, activator call), for the UI chip.
    /// An expired pend reads as None (and is dropped lazily).
    pub fn hunt_target(&self) -> Option<(String, String, String)> {
        self.pending_hunt
            .as_ref()
            .filter(|(_, _, _, at, _)| now_unix_secs().saturating_sub(*at) <= HUNT_TTL_SECS)
            .map(|(p, r, c, _, _)| (p.clone(), r.clone(), c.clone()))
    }

    /// The places the pending hunt's park or summit is in ("US-ND"), for the log form; empty
    /// with no pend, an expired one, or a park the hunt could not place.
    pub fn hunt_places(&self) -> Vec<String> {
        self.pending_hunt
            .as_ref()
            .filter(|(_, _, _, at, _)| now_unix_secs().saturating_sub(*at) <= HUNT_TTL_SECS)
            .map(|(_, _, _, _, places)| places.clone())
            .unwrap_or_default()
    }

    /// True when this POTA/SOTA reference is already worked — either in the log
    /// (hunter side) OR in the operator's imported POTA "Hunted Parks.CSV" (which
    /// covers CW hunts the log can't know about, since the park ref isn't exchanged).
    pub fn park_worked(&self, reference: &str) -> bool {
        let key = reference.trim().to_uppercase();
        self.hot().park_in_log(&key) || self.hunted_parks_import.contains(&key)
    }

    /// Unix seconds of the most recent QSO with this station, on any band or mode —
    /// matched on the base call, so `W6A/P` and `W6A` are one station. `None` when the log
    /// holds no contact with it.
    pub fn last_worked_unix(&self, call: &str) -> Option<u64> {
        self.hot().last_worked(call)
    }

    /// See [`tempo_core::logbook::hot::HotIndex::worked_on_band`].
    pub fn worked_on_band(&self, call: &str, band: &str) -> bool {
        self.hot().worked_on_band(call, band)
    }

    /// Seed the imported hunted-parks set from a POTA "Hunted Parks.CSV" (the shell
    /// parses the reference column). Replaces the set wholesale (a re-import is the
    /// full current picture). References are uppercased to match `park_worked`.
    pub fn set_hunted_parks_import(&mut self, refs: impl IntoIterator<Item = String>) {
        self.hunted_parks_import = refs
            .into_iter()
            .filter_map(|r| {
                let r = r.trim().to_uppercase();
                (!r.is_empty()).then_some(r)
            })
            .collect();
    }

    /// How many parks the operator has imported from their Hunted Parks.CSV.
    pub fn hunted_parks_import_count(&self) -> usize {
        self.hunted_parks_import.len()
    }

    /// What the snapshot reports as `log_tick`: the low 32 bits of the log's revision, so it
    /// moves on EVERY write to the records — an append, a rewrite (edit, delete, QSL mark,
    /// import, sync, upload stamp), another instance's appends folded in, or a load. (A write
    /// that turns out to change nothing can move it too; that costs a reload, never a miss.)
    /// The log views reload when it moves. It exists because Remote made the log a two-writer
    /// resource: the view used to load once and address rows by position, and a browser's
    /// delete shifted every later row under the operator's next click.
    ///
    /// It used to be a counter bumped by hand in each write path, and two paths had no bump: a
    /// log loaded by [`Self::set_log_path`], and a LoTW own-QSO echo that re-stamps rows already
    /// on file without counting them as promoted. Read off the revision, a write path cannot
    /// forget it.
    pub(crate) fn log_tick(&self) -> u32 {
        self.marks.revision as u32
    }

    /// The log's watermarks, as the station keeps them — see [`Watermarks`] and [`Self::follow`].
    pub(crate) fn marks(&self) -> Watermarks {
        self.marks
    }

    /// The station's position id, which the ids of the contacts it logs from now on carry (see
    /// [`RecordId`]); 0 until the profile has one.
    pub(crate) fn set_posid(&mut self, posid: u32) {
        self.minter.set_posid(posid);
    }

    /// The hot index set ([`tempo_core::logbook::hot`]), held until the returned guard drops.
    ///
    /// ⚠️ **Take it once and pass it down.** The lock is only ever taken under the engine lock,
    /// by one thread, so it never waits — which means a second take on the same thread while
    /// the first guard lives can only be a re-entry, and waiting for it would hang the radio
    /// loop forever. It panics instead, naming the mistake.
    ///
    /// ★ It is the index of the log as the station holds it, with nothing to catch up (SPEC-2
    /// v3 C19): every change the station makes reaches it as it is made ([`Self::follow`]), and
    /// a whole new picture — a load, the attach, another window's commits — is installed whole.
    /// A debug build checks that here ([`Self::check_in_step`]). One that has let go of the log (a panic while it was
    /// held, a change it could not follow) answers from what it holds until the freshness poll
    /// builds it again from the store ([`crate::engine::sync_shared_log`]).
    pub(crate) fn hot(&self) -> Hot<'_> {
        let hot = match self.hot.try_lock() {
            Ok(hot) => hot,
            Err(std::sync::TryLockError::Poisoned(poisoned)) => {
                // A panic while it was held may have left it half-changed: it is let go of, and
                // built again from the store.
                let mut hot = poisoned.into_inner();
                hot.invalidate();
                hot
            }
            Err(std::sync::TryLockError::WouldBlock) => panic!(
                "the hot index was asked for while this thread already holds it: take it once \
                 and pass it down (see StationCore::hot)"
            ),
        };
        self.check_in_step(hot.at());
        Hot(hot)
    }

    /// DEBUG BUILDS: the index holds the log as the station holds it — every change reached it
    /// through [`Self::follow`], and a whole new picture was installed whole. A change that went
    /// round it is a panic that names it.
    fn check_in_step(&self, at: Option<u64>) {
        debug_assert_eq!(
            at,
            Some(self.marks.revision),
            "hot index: not the log the station holds — a change reached it some way other than \
             StationCore::follow, or it was let go of and not built again"
        );
    }

    /// ★ THE way a change to the log reaches the hot index (SPEC-2 v3 C19): `pairs`, the rows it
    /// took out and put in ([`RowPair`]), and `now`, the watermarks it left the log at, which the
    /// station keeps from here. Every change the station makes ends here — the append
    /// ([`Self::append`]) and every change it commits ([`Self::commit`]) — so the index hears of
    /// each as it is made, row by row. A purge is followed as one ([`Self::follow_purge`]), and
    /// another window's changes by building the index again ([`Self::take_shared_log`]).
    pub(crate) fn follow(&mut self, pairs: &[RowPair], now: Watermarks) {
        self.recent.note(now.revision, pairs);
        let keys = StationKeys(self.dxcc_resolve.as_deref());
        let hot = hot_mut(&mut self.hot);
        hot.follow(pairs, self.marks.revision, now.revision, &keys);
        self.marks = now;
        // The index holds the log as the station holds it, and a change's pairs name rows it
        // holds as it holds them ([`Self::unchanged_since`]): one it had to let go of is a bug.
        debug_assert_eq!(
            hot.at(),
            Some(now.revision),
            "hot index: a change the station made could not be followed"
        );
    }

    /// ★ The purge reaching the hot index (SPEC-2 v3 C19, flag (c)): every row taken out at once,
    /// told with no row pairs, so the purge of a 500,000-row log costs the index one swap and not
    /// a pair per row ([`HotIndex::purge_taking`]): the index as it stood is handed back, for the
    /// rows the purge took out, and never freed here under the Engine lock. `now` is the
    /// watermarks it left the log at. It touched every row, so a plan spanning it plans again.
    fn follow_purge(&mut self, now: Watermarks) -> Option<HotIndex> {
        self.recent.note_any(now.revision);
        let hot = hot_mut(&mut self.hot);
        let taken = hot.purge_taking(self.marks.revision, now.revision);
        self.marks = now;
        debug_assert_eq!(
            hot.at(),
            Some(now.revision),
            "hot index: the purge could not be followed"
        );
        debug_assert_eq!(hot.rows(), 0, "hot index: a purge leaves no row");
        taken
    }

    /// Make `index` — the index of the log as it stands, built again elsewhere (the store, under
    /// a new resolver) — the one the station follows the log with from here. The log did not
    /// change, so neither do the watermarks.
    fn install_hot(&mut self, index: HotIndex) {
        *hot_mut(&mut self.hot) = index.holding(self.marks.revision);
    }

    /// Make `index` — the index of a whole new log, built from its rows where they were (the
    /// open's pass over the store, the 1.13 load's rows) — the one the station follows the log
    /// with from here. The watermarks start fresh, so every cache over the log before reads the
    /// new one and a plan taken against it plans again; and the minter draws clear of the nonce
    /// of every id the new log's rows carry, so no row logged from here takes one of theirs.
    fn install_log(&mut self, index: HotIndex) {
        self.minter = Minter::clear_of(self.minter.posid(), index.ids().iter());
        self.marks = Watermarks::fresh();
        self.recent.note_any(self.marks.revision);
        *hot_mut(&mut self.hot) = index.holding(self.marks.revision);
    }

    /// Open the contest session's sweep — from `cutoff`, keyed by `rule` — from `rows`, the log's
    /// rows from a bound at or before `cutoff` read off the lock (SPEC-2 v3 C19). The caller has
    /// checked they are still this log's rows ([`crate::engine::Engine::open_session_from`]).
    pub(crate) fn install_session(
        &mut self,
        cutoff: u64,
        rule: tempo_core::contest::DupeRule,
        rows: &[QsoRecord],
    ) {
        hot_mut(&mut self.hot).install_session(cutoff, rule, rows);
    }

    /// `log_qso`'s duplicate guard: whether `rec` is a contact the log already holds, from the
    /// hot index's station lists (see [`tempo_core::logbook::dedup`]). The FT gate's guard: its
    /// parity with the scan it replaced is `hot.rs`'s property, over every kind of change.
    pub(crate) fn is_duplicate(&self, rec: &QsoRecord) -> bool {
        self.hot().is_duplicate(rec)
    }

    /// The grid logged for `call`'s station where `call` says it is: the NEWEST row's, in log
    /// order, of those made from the same place ([`same_station_place`]), if that row has one —
    /// from the hot index's station lists. Its parity with the scan it replaced is
    /// `hot.rs`'s property.
    pub(crate) fn newest_logged_grid(&self, call: &str) -> Option<String> {
        self.hot().newest_grid(call)
    }

    /// The contest session's sweep of the general log ([`Logbook::worked_keys_since`]'s answer),
    /// from the hot index: opened from the store's rows by the command that opens the session
    /// ([`crate::engine::with_session_rows`]) and followed row by row after that. It sweeps
    /// nothing (SPEC-2 v3 C19, the operator's "retry briefly, then refuse"): `None` when no such
    /// session was opened — which a command that could not read the rows refused to do.
    pub(crate) fn worked_since(
        &self,
        cutoff: u64,
        rule: &tempo_core::contest::DupeRule,
    ) -> Option<WorkedSince> {
        let mut hot = self.hot();
        hot.0.session(cutoff, rule)
    }

    /// Drain the freshly-logged QSOs awaiting connector auto-upload (FIFO).
    /// Called by the shell's upload worker; empty when nothing was logged.
    pub fn take_pending_uploads(&mut self) -> Vec<PendingUpload> {
        self.purged_since_drain = false;
        let here = self.legs_here(upload_legs_all());
        let taken: Vec<PendingUpload> = self
            .pending_uploads
            .drain(..)
            .filter_map(|mut u| {
                u.legs &= here;
                (u.legs != 0).then_some(u)
            })
            .collect();
        self.in_hand = taken
            .iter()
            .filter_map(|u| Some((u.rec.id?, u.rec.call.clone(), u.legs)))
            .collect();
        self.undone_in_hand.clear();
        taken
    }

    /// The upload worker's tick is over: what it took is sent, back on the queue, or settled.
    pub fn upload_tick_over(&mut self) {
        self.in_hand.clear();
        self.undone_in_hand.clear();
    }

    /// ★ Whether this computer uploads to the services at all: not on a Client of a shared
    /// station log, where Home holds the log and the logins and is the only one that uploads
    /// (`crate::sharelog`). Every service timer — the LoTW batch, the QRZ sync — asks this.
    pub fn uploads_here(&self) -> bool {
        !matches!(self.share, crate::sharelog::Role::Client { .. })
    }

    /// Of `legs`, the ones this computer may run: all of them, or on a Client only the local
    /// programs beside it (DXKeeper, N3FJP), which are the computer's that made the contact.
    /// The upload queue's door, its drain and the catch-up sweep all pass through it, so a
    /// Client's service settings stay as they are and simply do nothing while it is a Client.
    pub(crate) fn legs_here(&self, legs: u8) -> u8 {
        use crate::engine::upload_legs::{DXKEEPER, N3FJP};
        if self.uploads_here() {
            legs
        } else {
            legs & (DXKEEPER | N3FJP)
        }
    }

    /// THE QUEUE'S ONE DOOR (#290). Every upload enters here — a live contact from
    /// `log_qso`, a catch-up record, a retry — so the cap has one rule and nothing it drops
    /// goes unreported.
    ///
    /// When the queue is full, what goes is the oldest CATCH-UP entry, the arriving one
    /// included; a live entry only when no catch-up entry is left. Catch-up is history that
    /// stays unsent in the log for the next sweep, and live is the contact at the key, so a
    /// catch-up can never cost a live contact its place.
    ///
    /// What is dropped waits in [`Self::take_dropped_uploads`] for the connector worker to
    /// name it in the Connections log.
    ///
    /// ⛔ ONE ENTRY OWES A SERVICE A CONTACT, never two. A contact the queue already owes a
    /// service is not queued for it again, so it cannot be sent there twice: the catch-up sweep
    /// a saved key runs picks every contact the log shows unsent, which is every contact still
    /// waiting for that key. The legs another entry of the contact owes are taken off the one
    /// arriving, which is left out once it owes nothing. Except that a contact's FRESH entry (due
    /// at once, never tried: a correction's re-send) gives up its legs to one the upload worker
    /// already took and put back, whose wait is a decision of the worker's (a held key, a service
    /// switched off). And a copy of a contact whose call was corrected since goes as corrected.
    pub(crate) fn enqueue_upload(&mut self, mut upload: PendingUpload) {
        upload.legs = self.legs_here(upload.legs);
        if upload.legs == 0 {
            return;
        }
        if let Some(id) = upload.rec.id {
            // A copy the worker held while a correction of the contact was undone goes as the undo
            // left the contact, under the call the log holds.
            // In the order they were made: one undone after another goes as the last left it.
            for (i, left, to) in &self.undone_in_hand {
                if *i == id && left.trim().eq_ignore_ascii_case(upload.rec.call.trim()) {
                    upload.rec = to.clone();
                }
            }
            // A copy the worker held while the contact's call was corrected goes as corrected: as
            // the correction's own entry carries it, or not at all once none is left (the
            // correction's re-send owed every service).
            let same = |a: &str, b: &str| a.trim().eq_ignore_ascii_case(b.trim());
            // It was waiting for the contact when the call was corrected, so the correction's undo
            // gives it back as it came, with the services it still owes once it is queued.
            let mut waited = None;
            if let Some(to) = self.latest_correction(id).map(|c| c.to.clone()) {
                if !same(&upload.rec.call, &to) {
                    let Some(newer) = self
                        .pending_uploads
                        .iter()
                        .find(|p| p.rec.id == Some(id) && same(&p.rec.call, &to))
                        .map(|p| p.rec.clone())
                    else {
                        return;
                    };
                    waited = Some(std::mem::replace(&mut upload.rec, newer));
                }
            }
            let taken = upload.retry_after_unix != 0;
            for p in self
                .pending_uploads
                .iter_mut()
                .filter(|p| p.rec.id == Some(id))
            {
                let both = p.legs & upload.legs;
                if taken && p.retry_after_unix == 0 && p.attempts == 0 {
                    p.legs &= !both;
                } else {
                    upload.legs &= !both;
                }
            }
            self.pending_uploads.retain(|p| p.legs != 0);
            if upload.legs == 0 {
                return;
            }
            if let (Some(rec), Some(c)) = (
                waited,
                self.corrections.get_mut(&id).and_then(|c| c.last_mut()),
            ) {
                c.waiting.push((rec, upload.legs));
            }
        }
        self.pending_uploads.push_back(upload);
        if self.pending_uploads.len() <= UPLOAD_QUEUE_CAP {
            return;
        }
        let oldest_catchup = self
            .pending_uploads
            .iter()
            .position(|u| u.origin == crate::engine::UploadOrigin::CatchUp);
        let Some(dropped) = self.pending_uploads.remove(oldest_catchup.unwrap_or(0)) else {
            return;
        };
        if self.dropped_uploads.len() < UPLOAD_QUEUE_CAP {
            self.dropped_uploads.push(dropped);
        } else {
            // A whole queue's worth of reports that nothing has collected: say it where it
            // can still be read, rather than hold more.
            tempo_core::applog::error(
                "upload",
                &format!(
                    "upload queue full — dropped the QSO with {} without sending it",
                    dropped.rec.call
                ),
            );
        }
    }

    /// Drain the uploads [`Self::enqueue_upload`] dropped since the last call.
    pub fn take_dropped_uploads(&mut self) -> Vec<PendingUpload> {
        std::mem::take(&mut self.dropped_uploads)
    }

    /// Re-queue an upload for ONLY the legs that transiently failed (network down,
    /// service busy), so the worker retries them without re-pushing the legs that
    /// already succeeded — a permanently-rejected or successful leg is never in
    /// `legs`. Dropped once past [`MAX_UPLOAD_RETRIES`] or with nothing owed.
    pub fn requeue_upload(&mut self, rec: tempo_core::logbook::QsoRecord, legs: u8, attempts: u8) {
        self.requeue_upload_at(rec, legs, attempts, 0, crate::engine::UploadOrigin::Live);
    }

    /// As [`requeue_upload`](Self::requeue_upload) but stamping when the record is next
    /// DUE — the exponential-backoff not-before time the worker honours. `now_unix + 0`
    /// means "due immediately"; the transient-retry path passes `now + upload_backoff_secs`.
    pub fn requeue_upload_at(
        &mut self,
        rec: tempo_core::logbook::QsoRecord,
        legs: u8,
        attempts: u8,
        retry_after_unix: i64,
        origin: crate::engine::UploadOrigin,
    ) {
        if legs == 0
            || attempts >= MAX_UPLOAD_RETRIES
            || rec.id.is_some_and(|id| self.gone_ids.contains(&id))
        {
            return;
        }
        // PACING, and only for catch-up (#193). An UNSTAMPED catch-up record (`0` = due
        // now, the sentinel this API already uses) is handed the next free slot — never
        // sooner than the last catch-up queued plus the spacing, never in the past — so
        // the drain worker's existing not-due check trickles them out one every
        // CATCHUP_UPLOAD_SPACING_SECS instead of pushing the lot in a single tick.
        //
        // ⚠️ ONLY when unstamped. The worker puts a not-yet-due record straight back on the
        // queue every 2 s tick; re-slotting one that already holds a due time would shove
        // every waiting record another spacing into the future on every tick, and a
        // catch-up of any size would march away from the present and never drain. A stamp
        // already set — a slot from this scan, or a transient-failure backoff — is kept.
        //
        // A Live record is untouched by all of it: it keeps the stamp it was given, which
        // for a fresh contact is 0 = go now. That is the whole point of realtime upload.
        let due = if origin == crate::engine::UploadOrigin::CatchUp && retry_after_unix == 0 {
            let slot = self.catchup_slot_unix.max(now_unix_secs() as i64);
            self.catchup_slot_unix = slot + crate::engine::CATCHUP_UPLOAD_SPACING_SECS;
            slot
        } else {
            retry_after_unix
        };
        self.enqueue_upload(crate::engine::PendingUpload {
            rec,
            origin,
            legs,
            attempts,
            retry_after_unix: due,
        });
    }

    /// Take `legs` off every queued upload of a contact made before `from_unix`, and drop the ones
    /// left owing nothing: what was waiting to go when a service's start point was set
    /// ([`UploadStart`]) — a contact logged while every upload was off is held here, and turning
    /// one on would otherwise send it.
    pub(crate) fn unqueue_before(&mut self, legs: u8, from_unix: u64) {
        for p in self.pending_uploads.iter_mut() {
            if p.rec.when_unix < from_unix {
                p.legs &= !legs;
            }
        }
        self.pending_uploads.retain(|p| p.legs != 0);
    }

    /// How many records the catch-up sweep may queue now: the connector queue's FREE room
    /// (#290 — past the cap a catch-up record would only be dropped again, and what is not
    /// queued stays unsent in the log for the next sweep). No log read; take it under the lock
    /// with [`Self::log_rows`], pick with [`catch_up_records`] after releasing it, and queue with
    /// [`Self::requeue_catch_up`].
    pub fn catch_up_room(&self) -> usize {
        UPLOAD_QUEUE_CAP.saturating_sub(self.pending_uploads.len())
    }

    /// Re-queue the records the catch-up sweep picked ([`catch_up_records`]), each on the legs
    /// it is short of — the F4MQS "nothing retried after I fixed the password" gap. PACED:
    /// these go out as [`UploadOrigin::CatchUp`], one every [`CATCHUP_UPLOAD_SPACING_SECS`],
    /// because the log holds ADIF-imported history as well as this session's contacts and
    /// ClubLog objects to history arriving through the realtime endpoint in a burst (#193).
    /// Returns how many RECORDS were queued.
    ///
    /// Each record carries only what it is actually short of, so a contact that reached QRZ
    /// but not eQSL is re-pushed to eQSL alone rather than duplicated at QRZ.
    pub fn requeue_catch_up(&mut self, stale: Vec<(QsoRecord, u8)>) -> usize {
        let mut n = 0;
        for (rec, owed) in stale {
            let owed = self.legs_here(owed);
            if owed == 0 {
                continue;
            }
            self.requeue_upload_at(rec, owed, 0, 0, crate::engine::UploadOrigin::CatchUp);
            n += 1;
        }
        n
    }

    /// Re-queue a record whose upload just FAILED, at no earlier than `earliest_due`.
    ///
    /// ⚠️ A FAILURE IS A FRESH SCHEDULING DECISION, which is why it does not go through
    /// [`Self::requeue_upload_at`]'s unstamped-only pacing. That guard exists so the drain
    /// worker's every-tick put-back of a not-yet-due record cannot shove the whole queue
    /// further into the future; it is not a statement that a stamped record is already
    /// paced. A transient failure stamps `now + backoff`, and taking that at face value let
    /// a catch-up record leave the pacing lane for good on its first blip — after which it
    /// was rationed only by the shared backoff, which flattens at 300 s.
    ///
    /// That is how the pacing turned back into a burst, and a worse one: ClubLog throttling
    /// us IS a transient failure, so an outage sends every due record down the ladder, and
    /// on recovery they are all due in the past and the worker pushes the lot inside one
    /// 2 s tick. Pacing here keeps a recovering catch-up a trickle instead of the very
    /// burst the pacing was added to prevent.
    ///
    /// A Live record keeps its backoff untouched: a just-worked contact that failed should
    /// retry as soon as the ladder allows.
    pub fn requeue_after_failure(
        &mut self,
        rec: tempo_core::logbook::QsoRecord,
        legs: u8,
        attempts: u8,
        earliest_due: i64,
        origin: crate::engine::UploadOrigin,
    ) {
        if origin != crate::engine::UploadOrigin::CatchUp {
            self.requeue_upload_at(rec, legs, attempts, earliest_due, origin);
            return;
        }
        // Never before its backoff, and never on top of another catch-up record.
        let slot = self.catchup_slot_unix.max(earliest_due);
        self.catchup_slot_unix = slot + crate::engine::CATCHUP_UPLOAD_SPACING_SECS;
        // Already stamped, so `requeue_upload_at` leaves the slot alone.
        self.requeue_upload_at(rec, legs, attempts, slot, origin);
    }

    /// Give each queued catch-up record that owes `legs` alone its slot in the catch-up's pacing
    /// again, never before it is due nor in the past: once, when a leg held back on the queue is
    /// let go. While held, those records keep a plain time of their own and take no slot, so
    /// the other services' catch-up is not slowed by records that send nothing; this puts them
    /// back in line so they go one at a time, not in a burst.
    pub fn repace_catch_up(&mut self, legs: u8) {
        let now = now_unix_secs() as i64;
        for p in self
            .pending_uploads
            .iter_mut()
            .filter(|p| p.origin == crate::engine::UploadOrigin::CatchUp && p.legs == legs)
        {
            let slot = self.catchup_slot_unix.max(p.retry_after_unix).max(now);
            self.catchup_slot_unix = slot + crate::engine::CATCHUP_UPLOAD_SPACING_SECS;
            p.retry_after_unix = slot;
        }
    }

    /// Record a connector-upload outcome for the operator (toast text + level).
    /// Bumps `upload_tick` so the UI's snapshot poll notices the change.
    pub fn note_upload(&mut self, note: impl Into<String>, ok: bool) {
        self.upload_note = Some(note.into());
        self.upload_ok = ok;
        self.upload_tick = self.upload_tick.wrapping_add(1);
    }

    /// Begin a Parks/Summits On The Air activation — every QSO logged afterward is
    /// tagged as your activation until [`clear_activation`](Self::clear_activation).
    /// Validates + normalizes the reference; returns the normalized `(program, ref)`
    /// or an error string for an unknown program / malformed reference.
    ///
    /// A POTA `reference` may name several parks — a two-fer, "US-1234, US-5678" (commas,
    /// semicolons or spaces) — each checked on its own; the contacts carry them as one comma list
    /// in `MY_SIG_INFO`, which the per-park export splits into one file per park. A summit is one.
    /// The returned reference is that list.
    ///
    /// `places` are where the park or summit is ([`Activation::places`]): one names the
    /// state its contacts carry as `MY_STATE`; on a state line the operator picks it
    /// ([`Self::set_activation_state`]). The grid starts empty
    /// ([`Self::set_activation_grid`]).
    pub fn set_activation(
        &mut self,
        program: &str,
        reference: &str,
        places: Vec<String>,
    ) -> Result<(String, String), String> {
        let prog = tempo_core::pota::OtaProgram::from_code(program)
            .ok_or_else(|| format!("Unknown program '{program}' — use POTA or SOTA."))?;
        let mut refs: Vec<String> = Vec::new();
        for one in reference
            .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
            .filter(|one| !one.is_empty())
        {
            let normalized = tempo_core::pota::normalize_ref(prog, one)
                .ok_or_else(|| format!("'{one}' isn't a valid {} reference.", prog.code()))?;
            if !refs.contains(&normalized) {
                refs.push(normalized);
            }
        }
        match (prog, refs.len()) {
            (_, 0) => {
                return Err(format!(
                    "'{reference}' isn't a valid {} reference.",
                    prog.code()
                ))
            }
            (tempo_core::pota::OtaProgram::Sota, 2..) => {
                return Err("A SOTA activation is one summit.".into());
            }
            _ => {}
        }
        let state = match places.as_slice() {
            [one] => Some(crate::engine::place_state(one).to_string()),
            _ => None,
        };
        let activation = Activation {
            program: prog.code().to_string(),
            refs,
            places,
            state,
            grid: None,
            started_at: now_unix_secs(),
            restored: false,
            station_profile_return: None,
        };
        let out = (activation.program.clone(), activation.my_ref());
        self.activation = Some(activation);
        self.persist_activation();
        Ok(out)
    }

    /// The state you are activating from, picked from the park's own when it is on a state line.
    /// Refused with no activation, and for a state that is not one of the park's: a state the
    /// park is not in would be a `MY_STATE` nobody operated from.
    pub fn set_activation_state(&mut self, state: &str) -> Result<(), String> {
        let Some(activation) = self.activation.as_mut() else {
            return Err("Not activating.".into());
        };
        let wanted = state.trim().to_ascii_uppercase();
        let place = activation
            .places
            .iter()
            .map(|p| crate::engine::place_state(p))
            .find(|st| *st == wanted)
            .ok_or_else(|| format!("'{state}' is not one of this park's states."))?;
        activation.state = Some(place.to_string());
        self.persist_activation();
        Ok(())
    }

    /// The grid you are activating from — the contacts' `MY_GRIDSQUARE` while the activation runs,
    /// in place of Settings' home grid. Never written to Settings, so it goes with the activation.
    /// Blank clears it (the contacts then carry no grid rather than the home one); anything but a
    /// 4- or 6-character locator is refused. Refused with no activation.
    pub fn set_activation_grid(&mut self, grid: &str) -> Result<(), String> {
        let Some(activation) = self.activation.as_mut() else {
            return Err("Not activating.".into());
        };
        let grid = grid.trim().to_ascii_uppercase();
        if !grid.is_empty() && !tempo_core::message::is_valid_grid(&grid) {
            return Err(format!("'{grid}' isn't a grid square."));
        }
        activation.grid = (!grid.is_empty()).then_some(grid);
        self.persist_activation();
        Ok(())
    }

    /// Where the activation's park or summit is ("US-ND"), as the activation was started with.
    pub fn activation_places(&self) -> Vec<String> {
        self.activation
            .as_ref()
            .map(|a| a.places.clone())
            .unwrap_or_default()
    }

    /// The state the activation's contacts carry as `MY_STATE` ("ND"), if one is known.
    pub fn activation_state(&self) -> Option<String> {
        self.activation.as_ref().and_then(|a| a.state.clone())
    }

    /// End the current activation (subsequent QSOs are untagged), and forget it on disk.
    pub fn clear_activation(&mut self) {
        self.activation = None;
        self.persist_activation();
    }

    /// The operator's "Still activating": an activation taken up at launch
    /// ([`Activation::restored`]) stamps the contacts from now on. Refused with no activation.
    pub fn resume_activation(&mut self) -> Result<(), String> {
        let Some(activation) = self.activation.as_mut() else {
            return Err("Not activating.".into());
        };
        activation.restored = false;
        Ok(())
    }

    /// The current activation `(program, reference)`, if one is live — the reference as the
    /// contacts carry it: one park, or a two-fer's parks as a comma list. `None` while paused
    /// ([`Activation::restored`]).
    pub fn activation(&self) -> Option<(String, String)> {
        self.live_activation()
            .map(|a| (a.program.clone(), a.my_ref()))
    }

    /// Where Stop takes the station profile back to ([`Activation::station_profile_return`]).
    pub fn activation_station_profile_return(&self) -> Option<(String, String)> {
        self.activation
            .as_ref()
            .and_then(|a| a.station_profile_return.clone())
    }

    /// Note where Stop takes the station profile back to, and keep it on disk with the
    /// activation. Nothing with no activation.
    pub fn set_activation_station_profile_return(&mut self, back: Option<(String, String)>) {
        if let Some(activation) = self.activation.as_mut() {
            activation.station_profile_return = back;
            self.persist_activation();
        }
    }

    /// The activation, whole, paused or not — what the screen shows.
    pub fn activation_record(&self) -> Option<&Activation> {
        self.activation.as_ref()
    }

    /// The activation that stamps contacts now: `None` with none, and while one taken up at
    /// launch waits for the operator's "Still activating" ([`Activation::restored`]).
    pub fn live_activation(&self) -> Option<&Activation> {
        self.activation.as_ref().filter(|a| !a.restored)
    }

    /// Each park of the running activation with its contacts on the UTC day of `now` — distinct
    /// by POTA's rule ([`tempo_core::logbook::hot::pota_key`]), so a dupe adds nothing — and how
    /// many of them were park to park. Empty when not activating. At 00:00Z the day moves on and
    /// every count starts again from what the new day holds, as POTA counts it.
    pub fn activation_day_counts(&self, now: u64) -> Vec<(String, usize, usize)> {
        let Some(activation) = &self.activation else {
            return Vec::new();
        };
        let day = now / 86_400;
        let hot = self.hot();
        activation
            .refs
            .iter()
            .map(|park| {
                (
                    park.clone(),
                    hot.activation_day_count(park, day),
                    hot.activation_day_p2p(park, day),
                )
            })
            .collect()
    }

    /// Point the activation at the file it is kept in. Called once by the shell at startup,
    /// before [`Self::restore_activation`].
    pub fn set_activation_path(&mut self, path: PathBuf) {
        self.activation_path = Some(path);
    }

    /// Take up the activation a previous session left running, from [`Self::activation_path`],
    /// PAUSED ([`Activation::restored`]) until the operator says it is still on. A missing
    /// file is no activation; one this build cannot read is left where it is, said in the
    /// diagnostic log, and not taken up — an activation it cannot read is one it cannot stamp.
    pub fn restore_activation(&mut self) {
        let Some(path) = &self.activation_path else {
            return;
        };
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(e) => {
                tempo_core::applog::warn("activation", &format!("{}: {e}", path.display()));
                return;
            }
        };
        match serde_json::from_str::<Activation>(&text) {
            Ok(mut activation) if !activation.refs.is_empty() => {
                activation.restored = true;
                self.activation = Some(activation);
            }
            Ok(_) => {}
            Err(e) => {
                tempo_core::applog::warn(
                    "activation",
                    &format!("{} could not be read: {e}", path.display()),
                );
            }
        }
    }

    /// Keep the activation as it is now in [`Self::activation_path`]: written whole (temporary
    /// file, fsync, rename, so a crash mid-write leaves the old one), or removed when none runs —
    /// on the journals' own thread ([`tempo_core::journal`]), which the shell waits for with the
    /// Engine lock released before it answers.
    fn persist_activation(&self) {
        let Some(path) = &self.activation_path else {
            return;
        };
        let Some(activation) = &self.activation else {
            self.journals.remove(path);
            return;
        };
        let Ok(text) = serde_json::to_string_pretty(activation) else {
            return;
        };
        self.journals.replace(
            path,
            path.with_extension("json.tmp"),
            text.into_bytes(),
            "tempo: the activation was not kept",
        );
    }

    /// Whether this session is on the 1.13 path with its log in a store in memory — `log.adi`
    /// kept by the store's lane ([`LogStore::fallback`]).
    pub(crate) fn on_log_file(&self) -> bool {
        self.store.lane().is_some()
    }

    // ─── Another window's commits, and a `log.adi` something else wrote (SPEC-2 v3 C19, D4-A) ───
    //
    // Taken in off the Engine lock, in three steps: what there is to do, asked under the lock
    // ([`Self::shared_log_job`] — atomics and handles, no I/O); the look at the file, the read,
    // and the plan, made with it released ([`SharedLogJob::run`]); and the result made under it again
    // ([`Self::take_shared_log`]) — only while it is still the station's log's, and otherwise
    // asked for again. [`crate::engine::sync_shared_log`] runs the three.

    /// ★ Another window's stamps, taken in under the Engine lock at no cost: a commit of another
    /// window's that moved nothing a hot index reads ([`LogStore::foreign_index_moves`] where it
    /// was) leaves the index as it is. The station's watermarks move by a stamp, so every view
    /// keyed on them reads the store again. Whether there were any.
    pub(crate) fn take_in_foreign_stamps(&mut self) -> bool {
        let store = &mut self.store;
        // The count first, then its kind: the writer counts a look's index moves before the
        // look's commits, so a commit read here is never short of its index move
        // ([`LogWriter::foreign_index_moves`]).
        if !store.foreign_changed() || store.foreign_index_changed() {
            return false;
        }
        store.foreign_stamps_taken();
        let mut marks = self.marks;
        marks.mark(OpClass::Stamp);
        self.recent.note_any(marks.revision);
        let hot = hot_mut(&mut self.hot);
        hot.follow(&[], self.marks.revision, marks.revision, &StationKeys(None));
        self.marks = marks;
        true
    }

    /// What there is to take in off the Engine lock, asked under it — no I/O: a `log.adi`
    /// something other than Nexus may have written (whether it did is for the look at it, made
    /// with the lock released: [`FileTakeIn::run`]), the hot index to build again from the store,
    /// or nothing. See [`crate::engine::sync_shared_log`].
    pub(crate) fn shared_log_job(&self, files: bool) -> Option<SharedLogJob> {
        let store = &self.store;
        let path = self.log_path.clone().filter(|_| files);
        // The file the launch read and could not take in at the attach.
        if let (Some(file), Some(path)) = (&self.pending_take_in, path.clone()) {
            return Some(SharedLogJob::TakeIn(FileTakeIn {
                plan: self.log_view(),
                path,
                from: FileFrom::Launch { file: file.clone() },
            }));
        }
        // The 1.13 path: `log.adi` changed by something other than this session's lane.
        if let (Some(lane), Some(path)) = (store.lane().cloned(), path.clone()) {
            let lane_now = lane.status();
            // The lane is writing this log's own changes: the file is in motion, and it is ours.
            // It is looked at once the lane is done — or once the lane finds it changed by
            // something else, and holds its rewrite for exactly this.
            if !lane_now.pending() || lane_now.foreign_write {
                return Some(SharedLogJob::TakeIn(FileTakeIn {
                    plan: self.log_view(),
                    path,
                    from: FileFrom::Lane {
                        lagging: lane_now.pending(),
                        known: lane_now.known,
                        writes: lane_now.writes,
                        lane,
                    },
                }));
            }
        }
        // The database path: the mirror refused to replace `log.adi`, which something other
        // than Nexus wrote mid-session — a 1.13 instance on the same folder.
        if let (Some(status), Some(path)) = (store.mirror_status(), path) {
            if status.foreign_write && status.foreign_stamp.is_some() {
                return Some(SharedLogJob::TakeIn(FileTakeIn {
                    plan: self.log_view(),
                    path,
                    from: FileFrom::Mirror {
                        stamp: status.foreign_stamp,
                        pictured: status.pictured,
                    },
                }));
            }
        }
        // Another window changed what the index reads, the index let go of the log, or the store
        // turned back a change of this window's that the index had followed.
        let current = hot_at(&self.hot) == Some(self.marks.revision);
        if !current || store.foreign_index_changed() || store.index_owed() {
            return Some(SharedLogJob::Rebuild(store.index_read(
                self.dxcc_resolve.clone(),
                hot_session_key(&self.hot),
                self.marks,
            )));
        }
        None
    }

    /// ★ Make what [`SharedLogJob::run`] read and planned, under the Engine lock: only while it
    /// is still the log's — the station has made no change since the index read, a take-in's
    /// rows are still the rows it read — and otherwise [`Taken::Again`], for it to be asked
    /// for again.
    pub(crate) fn take_shared_log(&mut self, ready: SharedLogReady) -> Taken {
        match ready {
            SharedLogReady::Nothing => Taken::Nothing,
            SharedLogReady::Failed(why) => {
                tempo_core::applog::error(
                    "logbook",
                    &format!("another change to the logbook could not be taken in: {why}"),
                );
                Taken::Nothing
            }
            SharedLogReady::Rebuilt(rows) => {
                if !rows.exact {
                    return Taken::Later;
                }
                if rows.marks != self.marks || rows.session != hot_session_key(&self.hot) {
                    return Taken::Again;
                }
                self.install_rebuilt(*rows);
                Taken::Made
            }
            SharedLogReady::Planned(taken) => {
                let TakenIn {
                    plan,
                    planned,
                    from,
                    file_ids,
                    counts,
                } = *taken;
                // A file holding nothing the log lacks changes nothing: it is only accounted for.
                if !planned.is_empty() {
                    let from_file = matches!(from, FileFrom::Lane { .. });
                    if self
                        .commit_bulk_as(&plan, planned, "take in log.adi", from_file, false)
                        .is_err()
                    {
                        return Taken::Again;
                    }
                }
                match from {
                    FileFrom::Lane { lane, writes, .. } => {
                        if let Some((stamp, ids)) = file_ids {
                            lane.accept(stamp, ids, writes);
                        }
                    }
                    FileFrom::Mirror { stamp, .. } => {
                        if let Some(stamp) = stamp {
                            self.store.accept_log_file(stamp);
                            // Its contacts are in: the mirror replaces it now, whether or not it
                            // held anything new, so it is not read and taken in again.
                            self.store.refresh_mirror();
                        }
                    }
                    FileFrom::Launch { file } => {
                        self.pending_take_in = None;
                        if let Some(stamp) = file.stamp {
                            self.store.accept_log_file(stamp);
                            self.store.refresh_mirror();
                        }
                    }
                }
                if let Some(line) = counts.and_then(|(a, m, l)| taken_in_line(a, m, l)) {
                    tempo_core::applog::info("logbook", &line);
                }
                Taken::Made
            }
        }
    }

    /// Install a hot index built again from the store ([`crate::logstore::IndexRead`]): the
    /// station's watermarks move as for any change, so every view keyed on them reads the store
    /// again, and a plan spanning it plans again; the other windows' commits the read followed
    /// are taken in.
    fn install_rebuilt(&mut self, rows: crate::logstore::IndexRows) {
        let mut marks = self.marks;
        marks.mark(OpClass::Structural);
        self.recent.note_any(marks.revision);
        *hot_mut(&mut self.hot) = rows.index.holding(marks.revision);
        self.marks = marks;
        self.store
            .foreign_taken(rows.foreign, rows.foreign_index, rows.conflicts);
    }

    /// ★ The freshness poll in one breath — [`crate::engine::sync_shared_log`] for an owner
    /// holding the station with no Engine guard (a test's own station or engine): another
    /// window's commits, and a `log.adi` something other than Nexus wrote, taken in — read and
    /// planned here, made here. Whether anything was taken in.
    ///
    /// It is what keeps a MONITORING radio (parked, not logging) from showing a DXCC as
    /// "needed" that the other radio just worked, with no save or restart required. When
    /// nothing changed it costs a few atomic reads and, on the 1.13 path, one `stat`.
    ///
    /// ⚠️ It READS THE STORE when something changed: never under the Engine lock (a debug build
    /// panics).
    pub(crate) fn take_in_shared_log(&mut self) -> bool {
        self.store.take_in_conflicts();
        let mut took = self.take_in_foreign_stamps();
        let mut files = true;
        // One pass for the look at the file, then the tries.
        for _ in 0..=PLANS {
            let Some(job) = self.shared_log_job(files) else {
                break;
            };
            // A file is taken in once a poll: after that, only the index is asked about.
            let file = matches!(job, SharedLogJob::TakeIn(_));
            files &= !file;
            match self.take_shared_log(job.run()) {
                Taken::Made => took = true,
                Taken::Again => {}
                Taken::Nothing if file => {}
                Taken::Nothing | Taken::Later => break,
            }
            took |= self.take_in_foreign_stamps();
        }
        took
    }

    /// ★ Plan and make a change to the contact `id` in one breath — for an owner holding the
    /// station with no Engine guard (a test's own station or engine): the plan's read of the
    /// store is made here, then the change, and the change is planned again while the row keeps
    /// changing under it, [`PLANS`] times in all. A command holding the Engine lock makes the same
    /// plan with the lock released and the same commit under it ([`crate::logwrite`]).
    ///
    /// `decide` is handed the row as it stands and answers what to make of it ([`Decided`]).
    /// `Err` when the store could not be read; `Ok(Err)` when no row carries `id`, `decide`
    /// refused, or the row kept changing ([`RowRefusal`]); `Ok(Ok(None))` when `decide` found
    /// nothing to change; otherwise the row as the plan read it and as the change left it.
    pub(crate) fn change_by_id(
        &mut self,
        id: RecordId,
        context: &str,
        mut decide: impl FnMut(&Self, &Arc<QsoRecord>) -> Decided,
    ) -> Result<Result<Option<MadeRow>, RowRefusal>, String> {
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let Some(before) = plan.row(id)? else {
                return Ok(Err(RowRefusal::Gone));
            };
            let (class, after) = match decide(self, &before) {
                Ok(Some(made)) => made,
                Ok(None) => return Ok(Ok(None)),
                Err(refusal) => return Ok(Err(refusal)),
            };
            let after = after.map(Arc::new);
            let rows = vec![(Arc::clone(&before), after.clone())];
            if self
                .commit_planned(&plan, class, rows, false, Vec::new(), context)
                .is_ok()
            {
                return Ok(Ok(Some((before, after))));
            }
        }
        Ok(Err(RowRefusal::Busy))
    }

    /// Make `ops` on the contact `id`, in one breath ([`Self::change_by_id`]): whether a row
    /// carries `id` and took them. A row that kept changing under them is not changed, and says
    /// so in the diagnostic log.
    fn change_row(&mut self, id: RecordId, ops: &[LogOp], context: &str) -> bool {
        match self.change_by_id(id, context, |_, row| Ok(ops_on(row, ops))) {
            Ok(Ok(made)) => made.is_some(),
            Ok(Err(RowRefusal::Busy)) => {
                tempo_core::applog::warn(
                    "logbook",
                    &format!("{context}: the contact kept changing under the change; not made"),
                );
                false
            }
            Ok(Err(_)) => false,
            Err(e) => {
                tempo_core::applog::error(
                    "logbook",
                    &format!("{context}: the logbook could not be read: {e}"),
                );
                false
            }
        }
    }

    /// The contact `id` names, if it is still the version whose edit key is `edit_key` — the
    /// check every change addressed by a `RowRef` makes first, on the row as it stands.
    ///
    /// A key rather than the whole row, so the writes that happen on their own — an upload
    /// stamp, a confirmation from LoTW — never refuse an operator's edit ([`QsoEdit::key`]).
    pub fn fresh_row(row: &Arc<QsoRecord>, edit_key: &str) -> Result<(), RowRefusal> {
        if QsoEdit::project(row).key() == edit_key {
            Ok(())
        } else {
            Err(RowRefusal::Changed(Arc::clone(row)))
        }
    }

    /// Edit the contact `id` (a correction — busted call, wrong band, etc). Sync-derived
    /// state is preserved by the edit ([`tempo_core::logbook::LogOp::Edit`]). Returns false if
    /// no row carries `id`.
    pub fn update_qso(&mut self, id: RecordId, rec: QsoRecord) -> bool {
        self.update_row(id, rec).is_some()
    }

    /// [`Self::update_qso`], handing back the contact as the edit left it.
    pub(crate) fn update_row(&mut self, id: RecordId, rec: QsoRecord) -> Option<Arc<QsoRecord>> {
        let made = self.change_by_id(id, "update_qso", |sc, before| {
            Ok(ops_on(before, &[sc.edit_op(id, rec.clone(), before)]))
        });
        match made {
            Ok(Ok(Some((before, Some(after))))) => {
                self.requeue_if_corrected(&before, &after);
                Some(after)
            }
            Ok(Ok(Some((_, None)))) | Ok(Ok(None)) | Ok(Err(_)) => None,
            Err(e) => {
                tempo_core::applog::error(
                    "logbook",
                    &format!("update_qso: the logbook could not be read: {e}"),
                );
                None
            }
        }
    }

    /// The edit `rec` of the contact `id`, stored as `stored`, as an op. A corrected call takes
    /// the new call's country whatever the edit carries: a whole-contact edit (a Remote browser's
    /// round trip of the row it was shown) sends back the old call's, and the edit keeps what it
    /// is given. With the call unchanged, a country the edit leaves as stored (or sends none of)
    /// takes the edit form's rules ([`Self::edit_ops`]): a contact holding none is filled by the
    /// number the awards count and else its call, and one naming another entity than the number the awards count
    /// takes that number's name ([`Self::contradicted_country`]); otherwise it stays exactly. A
    /// country the client changed is the client's.
    pub(crate) fn edit_op(&self, id: RecordId, mut rec: QsoRecord, stored: &QsoRecord) -> LogOp {
        if !rec.call.trim().eq_ignore_ascii_case(stored.call.trim()) {
            rec.country = self.country_for(&rec.call, None);
        } else if rec.country.is_none() || rec.country == stored.country {
            let no_country = stored
                .country
                .as_deref()
                .is_none_or(|c| c.trim().is_empty());
            if no_country {
                let number = self.counted_dxcc(stored).or(stored.dxcc);
                rec.country = self.country_for(&rec.call, number).or(rec.country);
            } else if let Some(named) = self.contradicted_country(stored) {
                rec.country = Some(named);
            }
        }
        LogOp::Edit {
            id,
            rec: Box::new(rec),
        }
    }

    /// A contact whose CALLSIGN a change just corrected — `before` as the row stood, `after` as
    /// the edit left it — queued to every connector again, as the edit left it.
    ///
    /// A CALLSIGN correction is the one edit the services have to hear about again. The edit
    /// clears the upload stamps for exactly that reason — "the services hold the OLD call, so
    /// clearing the upload stamps re-queues the corrected QSO to every one of them" — but
    /// clearing a stamp queues nothing, and nothing else ever re-scans for an unstamped record.
    /// So a busted call fixed in the log stayed busted at QRZ/ClubLog/eQSL/… for good, with the
    /// stamps that were the only evidence anything was owed now erased. Read under the edit's
    /// own trimmed, case-insensitive rule, so the two can never disagree about what counts as a
    /// correction. The STORED record, not the incoming payload: the edit merges the fields the
    /// form does not carry (park refs, TIME_OFF, the split leg), and the connectors must send
    /// the whole contact, not the form's half of it.
    pub(crate) fn requeue_if_corrected(&mut self, before: &QsoRecord, after: &QsoRecord) {
        if !after.call.trim().eq_ignore_ascii_case(before.call.trim()) {
            // Every leg: every stamp was just cleared, so every connector is owed. The disabled
            // ones are dropped by the worker's own toggle check, the same way a freshly logged
            // contact's are. Live and due now, as `requeue_upload` queues it, with the marks the
            // correction took off kept for its undo.
            if let Some(id) = after.id {
                // What already waits for this contact (a key held, a service switched off, a
                // retry) goes as corrected, when its wait ends, and the re-send owes only what it
                // does not: the busted call is never sent after the correction, nor the contact
                // twice. Each is kept as it waited, for the correction's undo to give back.
                let waiting = self
                    .pending_uploads
                    .iter_mut()
                    .filter(|p| p.rec.id == Some(id))
                    .map(|p| (std::mem::replace(&mut p.rec, after.clone()), p.legs))
                    .collect();
                self.corrections
                    .entry(id)
                    .or_default()
                    .push(crate::engine::CorrectedFrom {
                        call: before.call.clone(),
                        station_callsign: before.station_callsign.clone(),
                        to: after.call.clone(),
                        upload: before.upload.clone(),
                        lotw_qsl_sent: lotw_qsl_sent(before).map(str::to_string),
                        waiting,
                        held: Vec::new(),
                        tried: 0,
                    });
            }
            self.enqueue_upload(crate::engine::PendingUpload {
                rec: after.clone(),
                origin: crate::engine::UploadOrigin::Live,
                legs: crate::engine::upload_legs::ALL,
                attempts: 0,
                retry_after_unix: 0,
            });
        }
    }

    /// What an undo of a callsign correction does, service by service (operator rulings):
    /// `current` is the contact as the correction left it, `restored` as the undo would leave
    /// it, `on` the legs the connector worker sends to ([`crate::engine::upload_legs::on`]).
    ///
    /// For each service the correction's re-send fans out to, and LoTW:
    /// - **Not sent** — the contact gets back that service's marks from before the correction
    ///   (its stamp; LoTW's with `LOTW_QSL_SENT`), and its waiting re-send is cancelled.
    /// - **Sent, or may have been** — it stays marked not uploaded there, and is named.
    ///
    /// A service may have the corrected call once the upload worker started sending it there
    /// ([`Self::upload_tried`]), or while the worker holds the contact's upload to it, taken off
    /// the queue in the tick under way and not yet back on it ([`Self::upload_tick_over`]), and
    /// is switched on. Otherwise it was not sent it: an upload on the queue is not in flight,
    /// and one the worker put back untried (not yet due, or waiting for a key) or dropped
    /// unsent (its service off, the queue full) never went. A stamp of the service taking the
    /// corrected call says it has it, whatever else is known. A refusal stamp (rejected, sign-in refused) is an answer
    /// that it did not take it. LoTW is not on the queue: it has the corrected call where its
    /// stamp says so, or another logger's `LOTW_QSL_SENT` does, and may have it while a batch
    /// runs.
    ///
    /// `None` when this session holds no record of the correction, or the undo does not put back
    /// the call and station call the marks were earned under: nothing can be shown, so the
    /// contact stays owed to every service, as a corrected call is.
    pub(crate) fn correction_undone(
        &self,
        current: &QsoRecord,
        restored: &QsoRecord,
        on: u8,
    ) -> Option<CorrectionUndone> {
        use crate::engine::upload_legs as legs;
        let id = current.id?;
        let from = self.latest_correction(id)?;
        let same = |a: &str, b: &str| a.trim().eq_ignore_ascii_case(b.trim());
        let station = |s: &Option<String>| s.as_deref().map(|s| s.trim().to_ascii_uppercase());
        if !same(&from.to, &current.call)
            || !same(&from.call, &restored.call)
            || station(&from.station_callsign) != station(&restored.station_callsign)
        {
            return None;
        }
        // The legs queued under the corrected call, and those the worker holds under it now.
        let legs_of = |p: &PendingUpload| {
            (p.rec.id == Some(id) && same(&p.rec.call, &current.call)).then_some(p.legs)
        };
        let queued = self
            .pending_uploads
            .iter()
            .filter_map(legs_of)
            .fold(0, |mask, legs| mask | legs);
        let in_hand = self
            .in_hand
            .iter()
            .filter(|(i, call, _)| *i == id && same(call, &current.call))
            .fold(0, |mask, (_, _, legs)| mask | legs);
        // Sent the corrected call, or may have been: started once, or in the worker's hands.
        let may_have = |leg: u8| (from.tried | (in_hand & !queued & on)) & leg != 0;
        // `Some(true)`: the service took the corrected call; `Some(false)`: it refused it.
        let took =
            |s: &Option<tempo_core::logbook::UploadStatus>| s.as_ref().map(|u| u.outcome.is_sent());
        let mut out = CorrectionUndone::default();
        if took(&current.upload.lotw) == Some(true)
            || lotw_qsl_sent(current).is_some()
            || self.lotw_batches > 0
        {
            out.reached.push("LoTW");
        } else {
            out.upload.lotw = from.upload.lotw.clone();
            out.lotw_qsl_sent = from.lotw_qsl_sent.clone();
        }
        let stamped = [
            (
                legs::QRZ,
                "QRZ",
                &current.upload.qrz,
                &from.upload.qrz,
                &mut out.upload.qrz,
            ),
            (
                legs::CLUBLOG,
                "Club Log",
                &current.upload.clublog,
                &from.upload.clublog,
                &mut out.upload.clublog,
            ),
            (
                legs::EQSL,
                "eQSL",
                &current.upload.eqsl,
                &from.upload.eqsl,
                &mut out.upload.eqsl,
            ),
        ];
        for (leg, name, now, before, put) in stamped {
            match took(now) {
                Some(true) => out.reached.push(name),
                Some(false) => *put = before.clone(),
                None if may_have(leg) => out.reached.push(name),
                None => *put = before.clone(),
            }
        }
        // No stamp to put back: named where the worker may have sent it the corrected call.
        for (leg, name) in [
            (legs::HRDLOG, "HRDLog.net"),
            (legs::N3FJP, "N3FJP"),
            (legs::CLOUDLOG, "Cloudlog/Wavelog"),
            (legs::WRL, "World Radio League"),
        ] {
            if may_have(leg) {
                out.reached.push(name);
            }
        }
        Some(out)
    }

    /// The latest callsign correction of the contact `id` this session recorded.
    fn latest_correction(&self, id: RecordId) -> Option<&crate::engine::CorrectedFrom> {
        self.corrections.get(&id).and_then(|c| c.last())
    }

    /// The undo of the latest correction of the contact `id` ([`Self::correction_undone`] answered)
    /// moved it off the call `left`, onto `to` as the undo leaves it, and takes that correction's
    /// record: each upload that waited for the contact when the call was corrected, and waits
    /// still, goes back as it waited, on the services it still owes. What the worker holds under
    /// `left` this tick goes back as `to` when it puts it back. Before
    /// [`Self::cancel_queued_uploads`], which takes off what is left under `left`: the
    /// correction's own re-send ([`crate::engine::Engine::correction_call_undone`]). Returned: the
    /// held list's copies as the correction found them, for their calls to be put back.
    pub(crate) fn give_back_waiting_uploads(
        &mut self,
        id: RecordId,
        left: &str,
        to: &QsoRecord,
    ) -> Vec<crate::engine::ContestHeld> {
        let same = |a: &str| a.trim().eq_ignore_ascii_case(left.trim());
        let mine = |p: &PendingUpload| p.rec.id == Some(id) && same(&p.rec.call);
        if self
            .in_hand
            .iter()
            .any(|(i, call, _)| *i == id && same(call))
        {
            self.undone_in_hand.push((id, left.to_string(), to.clone()));
        }
        let Some(from) = self.corrections.get_mut(&id).and_then(|c| c.pop()) else {
            return Vec::new();
        };
        if self.corrections.get(&id).is_some_and(|c| c.is_empty()) {
            self.corrections.remove(&id);
        }
        for p in self.pending_uploads.iter_mut().filter(|p| mine(p)) {
            if let Some((rec, legs)) = from.waiting.iter().find(|(_, legs)| p.legs & legs != 0) {
                p.rec = rec.clone();
                p.legs &= legs;
            }
        }
        from.held
    }

    /// Take off the queue the contact `id`'s uploads under `call`: an undo moved the contact off
    /// that call, and what is queued would send a call the log no longer holds.
    pub(crate) fn cancel_queued_uploads(&mut self, id: RecordId, call: &str) {
        let same = |a: &str| a.trim().eq_ignore_ascii_case(call.trim());
        self.pending_uploads
            .retain(|p| p.rec.id != Some(id) || !same(&p.rec.call));
    }

    /// The upload worker started sending `rec` to the `legs` services: under a call a correction
    /// gave the contact, those services may have it from now on ([`Self::correction_undone`]).
    pub fn upload_tried(&mut self, rec: &QsoRecord, legs: u8) {
        let Some(c) = rec
            .id
            .and_then(|id| self.corrections.get_mut(&id))
            .and_then(|c| c.last_mut())
        else {
            return;
        };
        if c.to.trim().eq_ignore_ascii_case(rec.call.trim()) {
            c.tried |= legs;
        }
    }

    /// The held list's `copies` of the contact `id` as its latest correction found them, before it
    /// moved them to the corrected call: kept with the correction, for its undo to move them back.
    pub(crate) fn correction_took_held(
        &mut self,
        id: RecordId,
        copies: Vec<crate::engine::ContestHeld>,
    ) {
        if let Some(c) = self.corrections.get_mut(&id).and_then(|c| c.last_mut()) {
            c.held.extend(copies);
        }
    }

    /// The contact `id` as an upload queued for it under `call` carries it: what the worker would
    /// send, and hand back to the held list when it is done ([`crate::engine::Engine::contest_upload_done`]).
    pub(crate) fn queued_rec(&self, id: RecordId, call: &str) -> Option<QsoRecord> {
        self.pending_uploads
            .iter()
            .find(|p| p.rec.id == Some(id) && p.rec.call.trim().eq_ignore_ascii_case(call.trim()))
            .map(|p| p.rec.clone())
    }

    /// Take `legs` off the contact `id`'s fresh uploads under `call` (due at once and never tried:
    /// a correction's re-send), and drop the ones left owing nothing: another owes them.
    pub(crate) fn unqueue_fresh(&mut self, id: RecordId, call: &str, legs: u8) {
        let same = |a: &str| a.trim().eq_ignore_ascii_case(call.trim());
        for p in self.pending_uploads.iter_mut().filter(|p| {
            p.rec.id == Some(id) && same(&p.rec.call) && p.retry_after_unix == 0 && p.attempts == 0
        }) {
            p.legs &= !legs;
        }
        self.pending_uploads.retain(|p| p.legs != 0);
    }

    /// A LoTW batch starts: until [`Self::lotw_batch_over`], a contact it holds may reach LoTW
    /// with no stamp yet to show it.
    pub fn lotw_batch_begun(&mut self) {
        self.lotw_batches += 1;
    }

    /// The batch [`Self::lotw_batch_begun`] counted is over, its stamps made or not.
    pub fn lotw_batch_over(&mut self) {
        self.lotw_batches = self.lotw_batches.saturating_sub(1);
    }

    /// The Logbook form's edit of the contact `id`, as ops on the row as it stands: the field
    /// edit, and the QSL-sent and paper-card marks where the edit changes them — what the form
    /// used to send as three commands, each its own write (`QsoEdit`'s header). Refused when the
    /// row is no longer the version whose key is `edit_key`; `Err` for an edit the caller must not
    /// send again as it is (its QSL-sent code is not one the form offers).
    ///
    /// `fields`: the contact card's changes to fields kept as written ([`FieldEdit`]), made in the
    /// same change as one more op after the field edit. Each is refused — the whole change with it
    /// — when the contact no longer holds the value it was made against (`Changed`), and is an
    /// `Err` when it names a field the card may not write. Empty from the edit form.
    pub(crate) fn edit_ops(
        &self,
        id: RecordId,
        edit_key: &str,
        edit: &QsoEdit,
        fields: &[FieldEdit],
        stored: &Arc<QsoRecord>,
    ) -> Result<Result<Vec<LogOp>, RowRefusal>, String> {
        if let Err(refusal) = Self::fresh_row(stored, edit_key) {
            return Ok(Err(refusal));
        }
        for (i, f) in fields.iter().enumerate() {
            f.check()?;
            f.check_on(stored)?;
            if fields[..i].iter().any(|g| g.tag == f.tag) {
                return Err(format!("{} is changed twice in one save.", f.tag));
            }
        }
        if !fields.iter().all(|f| f.is_fresh(stored)) {
            return Ok(Err(RowRefusal::Changed(Arc::clone(stored))));
        }
        let sent = edit.qsl_sent_change(stored)?;
        // An IOTA box holding something that is not a reference: refused, never stored as junk.
        edit.iota()?;
        let card = edit.qsl_card_change(stored);
        let mut rec = edit.record(stored);
        // The form does not carry the country. It is named again only where the stored one cannot
        // stand: a corrected call takes the new call's entity, as an insert fills it — the stored
        // DXCC number went with the old call (`edited` drops it); a contact holding none is filled
        // by the number the awards count it under (LoTW's before the log's, `counted_dxcc`), else
        // its call — the number the next edit judges it against, so that edit leaves it; and one
        // whose country names another entity than that number takes the number's name. Otherwise
        // the edit leaves it
        // empty and the edit policy (`edited`) writes the stored one back exactly: an imported
        // "Germany" is not respelled by an edit of the name.
        let call_changed = !rec.call.trim().eq_ignore_ascii_case(stored.call.trim());
        let no_country = stored
            .country
            .as_deref()
            .is_none_or(|c| c.trim().is_empty());
        rec.country = if call_changed {
            self.country_for(&rec.call, None)
        } else if no_country {
            self.country_for(&rec.call, self.counted_dxcc(stored).or(stored.dxcc))
        } else {
            self.contradicted_country(stored)
        };
        let mut ops = vec![LogOp::Edit {
            id,
            rec: Box::new(rec),
        }];
        if !fields.is_empty() {
            ops.push(LogOp::SetFields {
                id,
                fields: fields.iter().map(|f| (f.tag.clone(), f.value())).collect(),
            });
        }
        if let Some(via) = sent {
            ops.push(LogOp::MarkQslSent {
                id,
                via,
                date_unix: now_unix_secs(),
            });
        }
        if let Some(received) = card {
            ops.push(LogOp::MarkQslCard {
                id,
                received,
                date_unix: now_unix_secs(),
            });
        }
        Ok(Ok(ops))
    }

    /// The DXCC number set — or cleared, `None` — by hand on the contact `id`, as the op that makes
    /// it on the row as it stands: the number, and the `COUNTRY` that goes with the number it
    /// leaves ([`Self::country_for`]), so the two never disagree. Refused when the row is no longer
    /// the version whose key is `edit_key`.
    pub(crate) fn dxcc_ops(
        &self,
        id: RecordId,
        edit_key: &str,
        dxcc: Option<u32>,
        stored: &Arc<QsoRecord>,
    ) -> Result<Vec<LogOp>, RowRefusal> {
        Self::fresh_row(stored, edit_key)?;
        // The number the op leaves — on a clear, LoTW's where the log keeps it — read off the
        // op's own rule rather than restated here.
        let left = match (LogOp::SetDxcc {
            id,
            dxcc,
            country: None,
        })
        .apply_to(stored)
        {
            RowAfter::Now(row) => row.dxcc,
            RowAfter::Gone | RowAfter::Unchanged => stored.dxcc,
        };
        Ok(vec![LogOp::SetDxcc {
            id,
            dxcc,
            country: self.country_for(&stored.call, left),
        }])
    }

    /// The Logbook form's edit of the contact `id`, as ONE change ([`Self::edit_ops`]), in one
    /// breath ([`Self::change_by_id`]). Refused — changing nothing — when no row carries `id`,
    /// when the row is no longer the version whose key is `edit_key`, or when it kept changing.
    /// `Err` for an edit the caller must not send again as it is, or a store that could not be
    /// read. What it made: the row as it was, and as the edit left it.
    pub fn edit_qso(
        &mut self,
        id: RecordId,
        edit_key: &str,
        edit: &QsoEdit,
    ) -> Result<Result<MadeRow, RowRefusal>, String> {
        let mut bad = None;
        let mut edited = None;
        let made = self.change_by_id(id, "edit_qso", |sc, stored| {
            match sc.edit_ops(id, edit_key, edit, &[], stored) {
                Ok(Ok(ops)) => {
                    // The row as the field edit alone leaves it — what a corrected call goes back
                    // out to the connectors as, below.
                    edited = ops.first().and_then(|op| match op.apply_to(stored) {
                        RowAfter::Now(row) => Some(*row),
                        RowAfter::Gone | RowAfter::Unchanged => None,
                    });
                    Ok(ops_on(stored, &ops))
                }
                Ok(Err(refusal)) => Err(refusal),
                Err(e) => {
                    bad = Some(e);
                    Ok(None)
                }
            }
        })?;
        if let Some(e) = bad {
            return Err(e);
        }
        match made {
            Ok(Some((before, after))) => {
                // A corrected call goes back out to the connectors as the EDIT left the contact
                // — as it did when the two marks were commands of their own that came after it.
                if let Some(edited) = edited {
                    self.requeue_if_corrected(&before, &edited);
                }
                Ok(Ok((before, after)))
            }
            Ok(None) => Ok(Err(RowRefusal::Gone)),
            Err(refusal) => Ok(Err(refusal)),
        }
    }

    /// Record — or WITHDRAW — the operator's QSL-sent declaration for the contact `id`.
    /// `Some(via)` marks it sent (bureau/direct/electronic, dated now); `None` clears the mark,
    /// which until now had no path at all while the received side has taken a bool since #152.
    /// Never touches confirmation state in either direction. A clear MUST be written, since it
    /// carries the operator decision that keeps a later import from restoring the mark. Returns
    /// false if no row carries `id`.
    pub fn mark_qsl_sent(
        &mut self,
        id: RecordId,
        via: Option<tempo_core::logbook::QslVia>,
    ) -> bool {
        self.change_row(
            id,
            &[LogOp::MarkQslSent {
                id,
                via,
                date_unix: now_unix_secs(),
            }],
            "mark_qsl_sent",
        )
    }

    /// Record whether a PAPER QSL card arrived for the contact `id` (#152) — an award-eligible
    /// confirmation, which the needs/awards model and the hot index both read.
    pub fn mark_qsl_card(&mut self, id: RecordId, received: bool) -> bool {
        self.change_row(
            id,
            &[LogOp::MarkQslCard {
                id,
                received,
                date_unix: now_unix_secs(),
            }],
            "mark_qsl_card",
        )
    }

    /// Set — or REMOVE — the satellite tag on the contact `id` (`PROP_MODE=SAT` + `SAT_NAME`).
    /// `Some(name)` tags the contact, `None` removes the tag; the name has already been
    /// gated against LoTW's accepted list by the command layer that owns the table.
    ///
    /// A removal MUST be written: the wrongly tagged record is what LoTW and the
    /// Satellite-VUCC fold are reading, and until the store says otherwise the contact keeps
    /// claiming a bird it was never worked through. `PROP_MODE=SAT` diverts a grid out of the
    /// per-band terrestrial sets into the band-independent satellite one, which the hot index
    /// follows. Returns false if no row carries `id`, and for a blank name.
    pub fn set_sat_tag(&mut self, id: RecordId, sat_name: Option<&str>) -> bool {
        self.change_row(
            id,
            &[LogOp::SetSatTag {
                id,
                sat_name: sat_name.map(str::to_string),
            }],
            "set_sat_tag",
        )
    }

    /// Delete the contact `id` (a mis-logged contact). Returns false if no row carries it.
    ///
    /// Another instance's commits are taken in BEFORE the delete is planned
    /// ([`Self::log_plan`]), so only THIS record goes and the other writer's QSOs stay.
    pub fn delete_qso(&mut self, id: RecordId) -> bool {
        self.delete_row(id).is_some()
    }

    /// [`Self::delete_qso`], answering the contact as it was before it went — what the contest
    /// log's own row is found by ([`crate::engine::Engine::delete_qso`]).
    pub(crate) fn delete_row(&mut self, id: RecordId) -> Option<Arc<QsoRecord>> {
        match self.change_by_id(id, "delete_qso", |_, row| {
            Ok(ops_on(row, &[LogOp::Delete(id)]))
        }) {
            Ok(Ok(Some((before, None)))) => Some(before),
            Ok(Err(RowRefusal::Busy)) => {
                tempo_core::applog::warn(
                    "logbook",
                    "delete_qso: the contact kept changing under the change; not made",
                );
                None
            }
            Ok(_) => None,
            Err(e) => {
                tempo_core::applog::error(
                    "logbook",
                    &format!("delete_qso: the logbook could not be read: {e}"),
                );
                None
            }
        }
    }

    /// Purge the ENTIRE logbook (operator-confirmed, destructive, irreversible).
    /// Clears every contact, empties the store (one statement) and `log.adi` with it, and
    /// resets the worked-entity/grid sets (so the roster B4 highlighting and the needs/awards
    /// model reset too). Returns the number of contacts removed.
    ///
    /// A purge is ONE change, with no plan to make and no row named: it reads nothing the store
    /// holds, whatever the log holds when it runs is what goes, and how many that is is the hot
    /// index's count of the rows it holds (SPEC-2 v3 C19, flag (c)).
    pub fn clear_logbook(&mut self) -> usize {
        let n = self.hot().rows();
        self.commit(
            RowChange {
                class: OpClass::Structural,
                pairs: Vec::new(),
                purged: n > 0,
                bulk: true,
                meta: Vec::new(),
                checked: true,
            },
            "clear_logbook",
        );
        n
    }

    /// Import an external ADIF logbook: merge (deduped) into the persistent log,
    /// persist it, and return `(added, skipped, updated, total)` — where `updated`
    /// counts records ALREADY logged that the import upgraded. The next propagation
    /// snapshot derives real "needs" from the enlarged log (and roster B4
    /// highlighting updates).
    ///
    /// Two effects in ONE change: new contacts are APPENDED, and the records already in the
    /// log that the import restates — the confirmations and credits a LoTW/eQSL/QRZ download
    /// carries — are upgraded in place. Planned on the rows of the calls it brings
    /// ([`plan_import`]), in one breath here; a command plans it with the Engine lock released
    /// ([`crate::logwrite::import_adif`]), which merges a LoTW report as Sync confirmations' file
    /// button does instead.
    ///
    /// ORDER — another instance's commits are taken in before the import is planned
    /// ([`Self::log_plan`]), as before every change. A confirmation report is about contacts
    /// already logged, some of them perhaps only by the OTHER instance: taken in first, such a
    /// row matches the recovered record and confirms it; after, the import reads it as a
    /// brand-new contact and logs it a second time.
    ///
    /// A new row's COUNTRY and STATE are resolved BEFORE it joins the log, so it is appended
    /// complete — and an imported US contact carries its state from the moment it is imported,
    /// in the store as on every screen (SPEC-2 v3 D2-A). Companion mode imports one record per
    /// contact WSJT-X logs, and WSJT-X writes no COUNTRY: filled afterwards, every such contact
    /// was an in-place write — a rewrite of the log's revision (a full reload for every log view)
    /// and a whole-log `save` of log.adi, fsync included, per contact.
    pub fn import_adif(&mut self, text: &str) -> (usize, usize, usize, usize) {
        let (added, skipped, merged) =
            match self.bulk("import_adif", |plan| plan_import(plan, text)) {
                Ok((counts, _)) => counts,
                Err(e) => {
                    tempo_core::applog::error("logbook", &format!("an import was not made: {e}"));
                    (0, 0, 0)
                }
            };
        (added, skipped, merged, self.log_len())
    }

    /// Reconcile a confirmation/credit report (ADIF — e.g. a LoTW export) INTO the
    /// existing log: monotonically upgrade matched QSOs' confirmation + credit
    /// (which a plain dedup-import would skip and lose), and return the reconcile summary
    /// (newly confirmed/credited + unmatched orphans). Each row lands only on a contact made under
    /// the call it names, `settings_call` being the call in Settings. Planned on the rows of the
    /// report's calls ([`plan_lotw_report`]).
    pub fn merge_lotw_report(
        &mut self,
        text: &str,
        settings_call: Option<&str>,
    ) -> tempo_core::reconcile::ReconcileSummary {
        let summary = self.bulk_or_log("merge_lotw_report", |plan| {
            plan_lotw_report(plan, text, settings_call)
        });
        self.last_lotw_reconcile = Some(summary.clone());
        summary
    }

    /// Stamp POTA/SOTA park refs from a pota.app hunter/activator export onto matching
    /// existing QSOs (stamp-only: never creates records, never overwrites a ref — the
    /// reviewed-adds half is a separate feature). Returns (stamped, already, unmatched).
    pub fn import_pota_log(&mut self, text: &str) -> (usize, usize, usize) {
        self.bulk_or_log("import_pota_log", |plan| plan_ota_refs(plan, text))
    }

    /// Merge a LoTW own-QSO report (`qso_qsl=no`) INTO the log: promote in-flight
    /// uploads (Pending / never-marked) to `Accepted` where LoTW confirms it holds
    /// your record — the step that turns a just-uploaded QSO into "waiting on the
    /// partner" (R2) and clears false "never uploaded" (R1) for out-of-band uploads, each row
    /// only on a contact made under the call it names (`settings_call`: as
    /// [`Self::merge_lotw_report`]). Persists the log when one is promoted ([`plan_own_echo`]).
    /// Returns the count newly promoted.
    pub fn merge_lotw_own_echo(
        &mut self,
        text: &str,
        when_unix: i64,
        settings_call: Option<&str>,
    ) -> usize {
        self.bulk_or_log("merge_lotw_own_echo", |plan| {
            plan_own_echo(plan, text, when_unix, settings_call)
        })
    }

    /// Record a QRZ Logbook push outcome on the just-pushed QSO (`upload.qrz`), so
    /// the diagnostics can show "never uploaded to QRZ" (R1) / "QRZ upload bounced"
    /// (R9). Returns whether a record was stamped. See [`Self::stamp_push`].
    pub fn stamp_qrz_upload(
        &mut self,
        pushed: &QsoRecord,
        settings_call: Option<&str>,
        outcome: tempo_core::logbook::UploadOutcome,
        when_unix: i64,
        detail: Option<tempo_core::logbook::UploadDetail>,
    ) -> bool {
        let status = tempo_core::logbook::UploadStatus {
            outcome,
            when_unix,
            detail,
        };
        self.stamp_push(pushed, settings_call, UploadService::Qrz, status)
    }

    /// Record a ClubLog realtime push outcome on the just-pushed QSO
    /// (`upload.clublog`). Returns whether a record was stamped. See [`Self::stamp_push`].
    pub fn stamp_clublog_upload(
        &mut self,
        pushed: &QsoRecord,
        settings_call: Option<&str>,
        outcome: tempo_core::logbook::UploadOutcome,
        when_unix: i64,
        detail: Option<tempo_core::logbook::UploadDetail>,
    ) -> bool {
        let status = tempo_core::logbook::UploadStatus {
            outcome,
            when_unix,
            detail,
        };
        self.stamp_push(pushed, settings_call, UploadService::Clublog, status)
    }

    /// Record an eQSL ADIF-upload outcome on the just-pushed QSO (`upload.eqsl`).
    /// Returns whether a record was stamped. See [`Self::stamp_push`].
    pub fn stamp_eqsl_upload(
        &mut self,
        pushed: &QsoRecord,
        settings_call: Option<&str>,
        outcome: tempo_core::logbook::UploadOutcome,
        when_unix: i64,
        detail: Option<tempo_core::logbook::UploadDetail>,
    ) -> bool {
        let status = tempo_core::logbook::UploadStatus {
            outcome,
            when_unix,
            detail,
        };
        self.stamp_push(pushed, settings_call, UploadService::Eqsl, status)
    }

    /// Stamp a connector's answer for the QSO it was pushed (`pushed`) on the row that push
    /// names ([`push_target`]), in one breath: planned on the store, made under the lock the
    /// caller holds, planned again while the row keeps changing. Whether a record was stamped.
    /// A command holding the Engine lock does the same with the lock released for the plan
    /// ([`crate::logwrite::stamp_push`]).
    pub(crate) fn stamp_push(
        &mut self,
        pushed: &QsoRecord,
        settings_call: Option<&str>,
        service: UploadService,
        status: tempo_core::logbook::UploadStatus,
    ) -> bool {
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let target = match push_target(&plan, pushed, settings_call) {
                Ok(Some(row)) => row,
                Ok(None) => return false,
                Err(e) => {
                    tempo_core::applog::error(
                        "logbook",
                        &format!("an upload stamp could not read the logbook: {e}"),
                    );
                    return false;
                }
            };
            let Some(rows) = stamped_rows(&[target], service, &status) else {
                return false;
            };
            if self
                .commit_planned(
                    &plan,
                    OpClass::Stamp,
                    rows,
                    false,
                    Vec::new(),
                    "upload stamp",
                )
                .is_ok()
            {
                return true;
            }
        }
        tempo_core::applog::warn(
            "logbook",
            "an upload stamp's contact kept changing under it; not stamped",
        );
        false
    }

    /// Merge an eQSL confirmation report into the log. Same generic reconcile path
    /// as [`Self::merge_lotw_report`]; the award-grade distinction lives in the
    /// ADIF (eQSL carries `EQSL_QSL_RCVD`, not `QSL_RCVD`/`LOTW_QSL_RCVD`), so an
    /// eQSL confirmation lands `confirmed` but NOT `award_confirmed` by construction.
    pub fn merge_eqsl_report(&mut self, text: &str) -> tempo_core::reconcile::ReconcileSummary {
        let summary = self.bulk_or_log("merge_eqsl_report", |plan| plan_report(plan, text));
        self.last_eqsl_reconcile = Some(summary.clone());
        summary
    }

    /// Two-way QRZ Logbook sync: merge a QRZ **FETCH** ADIF (the operator's whole
    /// book) INTO the log. QRZ returns both QSOs the operator logged elsewhere (e.g.
    /// a phone app in the field) AND confirmation status, so this adds the QSOs QRZ has that
    /// we lack AND upgrades confirmations on the ones already present, in ONE consume-once
    /// pass keyed identically, so a mode-spelling difference (e.g. a phone QSO re-uploaded as
    /// USB vs our SSB) can't double-log the same contact ([`plan_download`]). A QRZ-native
    /// confirmation (`APP_QRZLOG_STATUS`) lands `confirmed` but NOT `award_confirmed`, by
    /// construction of the `qrz` channel, so it can't inflate DXCC/WAS counts. Returns
    /// `(added, reconcile_summary)`.
    pub fn merge_qrz_report(
        &mut self,
        text: &str,
    ) -> (usize, tempo_core::reconcile::ReconcileSummary) {
        let (added, summary) =
            self.bulk_or_log("merge_qrz_report", |plan| plan_download(plan, text));
        self.last_qrz_reconcile = Some(summary.clone());
        (added, summary)
    }

    /// ★ Plan a bulk change on the candidate sub-log and make it, in one breath — for an owner
    /// holding the station with no Engine guard (a test's own station or engine; a command
    /// plans with the lock released, [`crate::logwrite`]). Planned again while what it read keeps
    /// changing, [`PLANS`] plans in all. What the plan answered and the rows it appended, or why
    /// not.
    pub(crate) fn bulk<R>(
        &mut self,
        context: &str,
        mut plan_it: impl FnMut(&LogPlan) -> Result<(R, Planned), String>,
    ) -> Result<(R, Vec<Arc<QsoRecord>>), String> {
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let (out, planned) = plan_it(&plan)?;
            if planned.is_empty() {
                return Ok((out, Vec::new()));
            }
            if let Ok((_, appended)) = self.commit_bulk(&plan, planned, context) {
                return Ok((out, appended));
            }
        }
        Err(LOG_BUSY.into())
    }

    /// [`Self::bulk`] for a change whose answer is a report: one that could not be made says so
    /// in the diagnostic log and answers an empty report.
    fn bulk_or_log<R: Default>(
        &mut self,
        context: &str,
        plan_it: impl FnMut(&LogPlan) -> Result<(R, Planned), String>,
    ) -> R {
        match self.bulk(context, plan_it) {
            Ok((out, _)) => out,
            Err(e) => {
                tempo_core::applog::error("logbook", &format!("{context} was not made: {e}"));
                R::default()
            }
        }
    }

    /// How many contacts the log holds — read with no Engine guard, as a count of the store is.
    fn log_len(&self) -> usize {
        match self.log_rows().count() {
            Ok((n, _)) => n as usize,
            Err(e) => {
                tempo_core::applog::error("logbook", &format!("the log could not be counted: {e}"));
                0
            }
        }
    }

    /// Run the silent match-failure diagnostics over the log (Phase 1a). `resolve`
    /// maps a callsign to its DXCC entity name (for R4d's US-family gate) — the
    /// command layer passes `propagation::dxcc::resolve`, keeping the entity table
    /// out of tempo-app. Reads the last LoTW + eQSL reconcile orphans (this session).
    ///
    /// A pass over the whole log, read from the store, with a DXCC lookup per contact (780 ms
    /// at 500,000), so a caller holding the engine lock takes [`Self::diagnostics_inputs`]
    /// instead and runs [`DiagnosticsInputs::diagnose`] after releasing it. This is the two in
    /// one breath, for a caller that holds no Engine guard.
    pub fn confirmation_diagnostics(
        &self,
        now: i64,
        resolve: impl Fn(&str) -> Option<String>,
    ) -> Result<tempo_core::diagnostics::DiagnosticsReport, String> {
        self.diagnostics_inputs()
            .diagnose(now, resolve)
            .map(|(report, _)| report)
    }

    /// The log's rows for a pass over them, taken under the lock this is called under and read
    /// after it is released — see [`crate::logstore::LogRows`]: the store's handles, on either
    /// path. The ONE way the folds, lookups and sweeps reach the log (SPEC-2 v3 C14).
    pub(crate) fn log_rows(&self) -> crate::logstore::LogRows {
        crate::logstore::LogRows::Store(self.store.reads())
    }

    /// What the confirmation diagnostics read: the log's rows ([`Self::log_rows`] — handles)
    /// and the latest LoTW, eQSL and QRZ reconcile summaries. Cheap enough
    /// for the engine lock; the diagnosis itself reads and runs after it is released.
    pub fn diagnostics_inputs(&self) -> DiagnosticsInputs {
        DiagnosticsInputs {
            rows: self.log_rows(),
            // In this order — LoTW, eQSL, QRZ — as the diagnosis has always been handed them.
            recents: [
                &self.last_lotw_reconcile,
                &self.last_eqsl_reconcile,
                &self.last_qrz_reconcile,
            ]
            .into_iter()
            .flatten()
            .cloned()
            .collect(),
        }
    }

    /// Stamp `upload.lotw` on the contacts `ids` names — the operator's "already uploaded"
    /// declaration — in one breath: planned on the store, made under the lock the caller holds,
    /// planned again while a contact keeps changing. By id, so a contact deleted since the ids
    /// were taken is simply not found; a batch TQSL signed goes through
    /// [`Self::stamp_lotw_batch`], which also refuses a contact changed since it was signed.
    /// How many were stamped; none — said in the diagnostic log — when the store could not be
    /// read or the contacts kept changing ([`RowRefusal::Busy`]).
    pub fn stamp_lotw_upload(
        &mut self,
        ids: &[RecordId],
        outcome: tempo_core::logbook::UploadOutcome,
        when_unix: i64,
        detail: Option<tempo_core::logbook::UploadDetail>,
    ) -> usize {
        let status = tempo_core::logbook::UploadStatus {
            outcome,
            when_unix,
            detail,
        };
        self.stamp_lotw_ids(ids, &status).unwrap_or_else(|e| {
            tempo_core::applog::warn("logbook", &format!("a LoTW upload stamp: {e}"));
            0
        })
    }

    /// [`Self::stamp_lotw_upload`]'s plan and commit.
    fn stamp_lotw_ids(
        &mut self,
        ids: &[RecordId],
        status: &tempo_core::logbook::UploadStatus,
    ) -> Result<usize, String> {
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let found = plan.rows(ids)?;
            // In the order `ids` names them, each once.
            let mut seen = HashSet::new();
            let rows: Vec<Arc<QsoRecord>> = ids
                .iter()
                .filter(|id| seen.insert(**id))
                .filter_map(|id| found.get(id).cloned())
                .collect();
            let Some(pairs) = stamped_rows(&rows, UploadService::Lotw, status) else {
                return Ok(0);
            };
            let n = pairs.len();
            let bulk = n > tempo_core::logbook::writer::CHUNK_ROWS;
            if self
                .commit_planned(
                    &plan,
                    OpClass::Stamp,
                    pairs,
                    bulk,
                    Vec::new(),
                    "lotw upload stamp",
                )
                .is_ok()
            {
                return Ok(n);
            }
        }
        Err(LOG_BUSY.into())
    }

    /// Stamp `upload.lotw` on the contacts of a batch TQSL signed — found BY ID, and only where
    /// the row is still the one that was signed — in one breath (see [`stamp_lotw_batch_plan`]
    /// for the rule; a command holding the Engine lock plans with it released,
    /// [`crate::logwrite::stamp_lotw_batch`]).
    pub fn stamp_lotw_batch(
        &mut self,
        batch: &[LotwSigned],
        outcome: tempo_core::logbook::UploadOutcome,
        when_unix: i64,
        detail: Option<tempo_core::logbook::UploadDetail>,
    ) -> LotwStamped {
        let status = tempo_core::logbook::UploadStatus {
            outcome,
            when_unix,
            detail,
        };
        for _ in 0..PLANS {
            let plan = self.plan_in_breath();
            let (report, pairs) = match stamp_lotw_batch_plan(&plan, batch, &status) {
                Ok(planned) => planned,
                Err(e) => {
                    tempo_core::applog::error(
                        "logbook",
                        &format!("a LoTW upload's stamps could not read the logbook: {e}"),
                    );
                    return LotwStamped {
                        unrecorded: batch.len(),
                        ..LotwStamped::default()
                    };
                }
            };
            let Some(pairs) = pairs else {
                return report;
            };
            let bulk = pairs.len() > tempo_core::logbook::writer::CHUNK_ROWS;
            if self
                .commit_planned(
                    &plan,
                    OpClass::Stamp,
                    pairs,
                    bulk,
                    Vec::new(),
                    "lotw upload stamp",
                )
                .is_ok()
            {
                return report;
            }
        }
        LotwStamped {
            unrecorded: batch.len(),
            ..LotwStamped::default()
        }
    }

    /// Append a completed SSTV image to the session gallery (newest last),
    /// capped at [`SSTV_GALLERY_CAP`]. Decode-thread only.
    ///
    /// A picture already listed under the same path is replaced, not listed twice. The decoder
    /// saves the file before it takes the lock to push, so a gallery delete reading the folder in
    /// between can adopt the file first as a bare entry; the decoder's record (frequency, lines)
    /// then takes its place. Compared as strings: both build the path by joining the file name
    /// onto the gallery folder, and no file lookup may run under the Engine lock.
    pub fn push_sstv_gallery(&mut self, entry: crate::dto::SstvGalleryEntry) {
        self.sstv_gallery_gen += 1;
        if let Some(listed) = self.sstv_gallery.iter_mut().find(|e| e.path == entry.path) {
            *listed = entry;
            return;
        }
        self.sstv_gallery.push(entry);
        if self.sstv_gallery.len() > SSTV_GALLERY_CAP {
            let excess = self.sstv_gallery.len() - SSTV_GALLERY_CAP;
            self.sstv_gallery.drain(0..excess);
        }
    }

    /// Attach a decoded FSK callsign ID to the newest gallery entry whose
    /// `path` matches (the image was just saved, so it's at/near the tail).
    /// Best-effort — a no-op if no entry matches (e.g. the gallery rolled past
    /// its cap before the burst decoded). Decode-thread only, like the other
    /// `sstv_gallery` mutators.
    /// Drop one image from the gallery by path. `true` when it was there. The FILE is the
    /// shell's business — this is only the in-memory index, and the two are kept in step by the
    /// single command that does both (`sstv_delete_image`), so they cannot drift the way the
    /// index and the directory used to.
    pub fn remove_sstv_gallery(&mut self, path: &str) -> bool {
        let before = self.sstv_gallery.len();
        self.sstv_gallery.retain(|e| e.path != path);
        let removed = self.sstv_gallery.len() != before;
        if removed {
            self.sstv_gallery_gen += 1;
        }
        removed
    }

    pub fn set_sstv_gallery_fsk_id(&mut self, path: &str, fsk_id: String) {
        if let Some(entry) = self.sstv_gallery.iter_mut().rev().find(|e| e.path == path) {
            entry.fsk_id = Some(fsk_id);
            self.sstv_gallery_gen += 1;
        }
    }

    /// Seed the session gallery from the persisted `gallery.json` (startup).
    pub fn load_sstv_gallery(&mut self, mut entries: Vec<crate::dto::SstvGalleryEntry>) {
        if entries.len() > SSTV_GALLERY_CAP {
            let excess = entries.len() - SSTV_GALLERY_CAP;
            entries.drain(0..excess);
        }
        self.sstv_gallery = entries;
        self.sstv_gallery_gen += 1;
    }

    /// The session SSTV gallery, oldest first.
    pub fn sstv_gallery(&self) -> &[crate::dto::SstvGalleryEntry] {
        &self.sstv_gallery
    }

    /// The gallery and its generation, for a gallery.json write made after the Engine lock is
    /// released ([`crate::sstv_gallery::write_gallery_json`]).
    pub fn sstv_gallery_snapshot(&self) -> (u64, Vec<crate::dto::SstvGalleryEntry>) {
        (self.sstv_gallery_gen, self.sstv_gallery.clone())
    }

    /// Adopt a corroborated NTP measurement (`tempo_net::sntp::measure`), sizing
    /// its hold window from this machine's own measured drift when the probe has
    /// one. Guard 3's 60 s ceiling is applied inside
    /// [`crate::clocksync::ClockState::publish`].
    pub fn publish_clock_offset(&mut self, offset_ms: i64, servers: u8, rate_ppm: Option<f64>) {
        self.clock
            .publish(offset_ms, servers, rate_ppm, std::time::Instant::now());
    }

    /// Drop the current offset. `reprobe` asks the probe thread to measure
    /// immediately rather than sleep out its interval — raised when the OS
    /// stepped the clock under us (resume from sleep), not when the operator
    /// merely turned the check off.
    pub fn clear_clock_offset(&mut self, reprobe: bool) {
        self.clock.clear(reprobe);
    }

    /// Take the pending re-probe request raised by [`Self::clear_clock_offset`].
    pub fn take_clock_reprobe(&mut self) -> bool {
        self.clock.take_reprobe()
    }

    /// The full clock picture for the UI: the held measurement (fresh or not)
    /// and any offset guard 3 refused to steer by.
    pub fn clock_state(&self) -> &crate::clocksync::ClockState {
        &self.clock
    }

    /// Record who owns this machine's clock (see [`Self::clock_owner_note`]).
    pub fn set_clock_owner_note(&mut self, note: String) {
        self.clock_owner_note = note;
    }

    /// The clock-ownership line, empty until a detection pass has run.
    pub fn clock_owner_note(&self) -> &str {
        &self.clock_owner_note
    }

    /// Record whether a clock repair is on offer (see [`Self::clock_repair_available`]).
    pub fn set_clock_repair_available(&mut self, available: bool) {
        self.clock_repair_available = available;
    }

    /// Whether a clock repair is on offer, for the Repair clock button.
    pub fn clock_repair_available(&self) -> bool {
        self.clock_repair_available
    }

    /// A clock repair is running: hold transmit until `until` at the latest.
    pub fn hold_tx_for_clock_repair(&mut self, until: std::time::Instant) {
        self.clock_repair_tx_hold_until = Some(until);
    }

    /// The clock repair has ended: take its hold off.
    pub fn end_clock_repair_hold(&mut self) {
        self.clock_repair_tx_hold_until = None;
    }

    /// Whether a clock repair holds transmit at `now`. Past its bound it does
    /// not, whether or not the repair has ended.
    pub fn clock_repair_holds_tx(&self, now: std::time::Instant) -> bool {
        self.clock_repair_tx_hold_until
            .is_some_and(|until| now < until)
    }

    /// Set whether the device driving from afar is held from transmit (the 2026-10-23 sign-in
    /// decision). `true` refuses every transmit ARM; `false` lifts it. Stop and disarming are never
    /// held — this only ever refuses a start. The service re-asserts it at each lease event from the
    /// controller's fail-closed waiver state.
    pub fn set_remote_transmit_held(&mut self, held: bool) {
        self.remote_transmit_held = held;
    }

    /// Whether a sign-in transmit hold refuses a transmission start right now.
    pub fn remote_transmit_held(&self) -> bool {
        self.remote_transmit_held
    }

    /// Set the offset directly, bypassing the probe. `Some` publishes it as a
    /// measurement taken now with the default hold window; `None` clears.
    ///
    /// ⚠️ Guard 3 still applies — a value beyond
    /// [`crate::clocksync::MAX_STEER_MS`] is refused here exactly as it is on the
    /// probe path, so a test cannot arrange a skew the shipped app would never
    /// steer by.
    pub fn set_clock_offset_ms(&mut self, ms: Option<i64>) {
        match ms {
            Some(ms) => self.publish_clock_offset(ms, 0, None),
            None => self.clear_clock_offset(false),
        }
    }

    /// The PC-clock-vs-UTC offset (ms) to steer by right now, `local − UTC`
    /// (positive = the PC clock is ahead of UTC). `None` when the NTP check is
    /// off, no round has ever agreed, the last measurement has aged out of its
    /// hold window, or guard 3 refused it. The radio loop subtracts this from the
    /// system clock so TX/RX slots land on the true UTC grid even when the OS
    /// clock is skewed.
    pub fn clock_offset_ms(&self) -> Option<i64> {
        self.clock.offset_ms(std::time::Instant::now())
    }

    /// Drain the WSJT-X-format ALL.TXT lines buffered since the last call (the shell
    /// appends them to the on-disk log). Empty when ALL.TXT logging is off.
    pub fn take_all_txt_pending(&mut self) -> Vec<String> {
        self.take_all_txt_pending_at(now_unix_secs())
    }

    /// [`Self::take_all_txt_pending`] at `now` (unix seconds): the lines buffered since the last
    /// call, with every held `Tx` line whose over has ended by `now`
    /// ([`Self::all_txt_held_tx`]). When any is released the batch is put in time order — by its
    /// `yyMMdd_hhmmss` stamp, stably, so lines of one second keep the order they came in.
    pub(crate) fn take_all_txt_pending_at(&mut self, now: u64) -> Vec<String> {
        let mut out = std::mem::take(&mut self.all_txt_pending);
        let held = std::mem::take(&mut self.all_txt_held_tx);
        let (due, wait): (Vec<_>, Vec<_>) = held.into_iter().partition(|(end, _)| *end <= now);
        self.all_txt_held_tx = wait;
        if !due.is_empty() {
            out.extend(due.into_iter().map(|(_, line)| line));
            out.sort_by(|a, b| a.get(..13).cmp(&b.get(..13)));
        }
        out
    }

    /// Hold our own FT `Tx` line until `over_end` ([`Self::all_txt_held_tx`]).
    pub(crate) fn hold_all_txt_tx(&mut self, over_end: u64, line: String) {
        if self.all_txt_held_tx.len() >= ALL_TXT_HELD_TX_CAP {
            self.all_txt_held_tx.remove(0);
        }
        self.all_txt_held_tx.push((over_end, line));
    }
}

/// How many `Tx` lines [`StationCore::all_txt_held_tx`] holds: one over's, with room for a few
/// mid-over switches, and a bound for a shell that never drains.
const ALL_TXT_HELD_TX_CAP: usize = 16;

#[cfg(test)]
mod grid_tests {
    use super::*;
    use crate::test_util::StoredLog;
    use tempo_core::logbook::QsoRecord;

    fn rec(call: &str, band: &str, grid: &str) -> QsoRecord {
        QsoRecord {
            id: None,
            call: call.into(),
            grid: Some(grid.into()),
            country: None,
            state: None,
            band: band.into(),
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
            operator: None,
            my_grid: None,
            my_rig: None,
            station_callsign: None,
            extra: Vec::new(),
            contest: None,
        }
    }

    /// Every badge question the snapshot asks, for a fixed set of probes — what two stations can
    /// be compared by.
    fn badge_answers(sc: &StationCore) -> Vec<bool> {
        let hot = sc.hot();
        let mut out = Vec::new();
        for band in ["20m", "40m", "2m"] {
            for grid in ["FN31", "JO31", "FN42"] {
                out.push(hot.grid_worked_on(grid, band));
            }
            for entity in ["W1", "DL", "K1"] {
                out.push(hot.entity_worked_on(entity, band));
                out.push(hot.entity_confirmed_on(entity, band));
            }
        }
        for entity in ["W1", "DL", "K1"] {
            out.push(hot.entity_worked_ever(entity));
        }
        drop(hot);
        for park in ["US-0001", "US-0002"] {
            out.push(sc.park_worked(park));
        }
        out
    }

    /// The badge index follows the log row by row: ONE DXCC lookup per logged contact — not one
    /// per row of the whole log, under the engine lock, on every contact — and NONE to take a
    /// contact out, because a row leaves under the entity it was counted with. Either way the
    /// answers are a fresh station's over the same rows, or a NEW DXCC / NEW GRID / NEW PARK
    /// badge lies.
    #[test]
    fn the_badges_follow_each_contact_with_one_lookup_and_equal_a_rebuild() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        fn counting(
            lookups: Arc<AtomicUsize>,
        ) -> impl Fn(&str) -> Option<String> + Send + Sync + 'static {
            move |call| {
                lookups.fetch_add(1, Ordering::Relaxed);
                call.get(..2).map(str::to_string)
            }
        }
        fn rebuilt(sc: &StationCore) -> Vec<bool> {
            let mut fresh = StationCore::new();
            fresh.set_dxcc_resolver(counting(Arc::new(AtomicUsize::new(0))));
            // A station that logged the same rows, in the same order, from nothing.
            fresh.append(sc.stored_records(), false);
            badge_answers(&fresh)
        }
        let lookups = Arc::new(AtomicUsize::new(0));
        let mut sc = StationCore::new();
        sc.set_dxcc_resolver(counting(lookups.clone()));

        // Confirmed as a contact is: through a channel (LoTW), which is what makes it
        // award-confirmed — the store derives the flags from the channel it keeps.
        let mut confirmed = rec("DL1ABC", "20m", "JO31");
        confirmed.qsl_rcvd.lotw = true;
        confirmed.confirmed = true;
        confirmed.award_confirmed = true;
        let mut park = rec("K1ABC", "40m", "FN42");
        park.ota.their_ref = Some("US-0001".into());
        park.when_unix += 60;
        let rows = [
            rec("W1AW", "20m", "FN31PR"),
            confirmed,
            park,
            rec("W1AW", "40m", "FN31"),
        ];
        for (i, r) in rows.into_iter().enumerate() {
            let before = lookups.load(Ordering::Relaxed);
            sc.append(vec![r], false);
            assert_eq!(
                lookups.load(Ordering::Relaxed) - before,
                1,
                "row {i}: one lookup for one appended row"
            );
            assert_eq!(
                badge_answers(&sc),
                rebuilt(&sc),
                "row {i}: the followed index IS the rebuild"
            );
        }
        assert!(sc.hot().entity_confirmed_on("DL", "20m"), "premise");

        // A delete, through the station: the deleted row's slots leave the index, and no row is
        // looked up again.
        let before = lookups.load(Ordering::Relaxed);
        assert!(sc.delete_qso(sc.stored_log()[1].id.unwrap()));
        assert_eq!(
            lookups.load(Ordering::Relaxed) - before,
            0,
            "a delete looks nothing up"
        );
        assert_eq!(badge_answers(&sc), rebuilt(&sc));
        assert!(
            !sc.hot().entity_confirmed_on("DL", "20m"),
            "the deleted row was the only confirmation"
        );
    }

    #[test]
    fn a_six_char_logged_grid_matches_a_four_char_decode() {
        // The bug this pins: QRZ/LoTW imports log "FN31PR" while a decode carries "FN31",
        // so the index and the lookup never met and NEW GRID fired forever on every such
        // square. Both sides now normalize to the 4-char square grids are awarded at.
        let mut sc = StationCore::new();
        sc.append(vec![rec("W1AW", "20m", "FN31PR")], false);

        assert!(
            sc.hot().grid_worked_on("FN31", "20m"),
            "a 6-char logged grid must satisfy a 4-char decode on the same band"
        );
        // And the per-band rule still holds on top of it.
        assert!(
            !sc.hot().grid_worked_on("FN31", "2m"),
            "worked on 20m only — still NEW on 2m"
        );
    }

    #[test]
    fn a_two_fer_hunt_marks_both_parks_worked() {
        // NEW PARK asks whether a reference is anywhere on the hunter side of the log. A two-fer
        // record carries both parks in one field, and indexed whole it answered "never logged"
        // for both — a NEW PARK badge on a park the operator had just worked.
        let mut sc = StationCore::new();
        let mut r = rec("K1ABC", "20m", "FN31");
        r.ota.their_ref = Some("US-0001,US-0002".into());
        sc.append(vec![r], false);
        assert!(sc.park_worked("US-0001"), "the first park");
        assert!(sc.park_worked("us-0002"), "…and the second");
        assert!(
            !sc.park_worked("US-0003"),
            "control: a park outside the pair"
        );
    }

    #[test]
    fn the_last_qso_with_a_station_is_indexed_by_base_call() {
        // The Spots panel asks the log one question per row: when did I last work this station,
        // on any band or mode? The log writes the call as it was worked — W6A/P for a
        // special-event portable — while the cluster spots W6A.
        let mut sc = StationCore::new();
        assert_eq!(sc.last_worked_unix("W6A"), None, "control: an empty log");

        let mut late = rec("W6A/P", "40m", "DM04");
        late.when_unix = 5_000;
        let mut early = rec("w6a", "20m", "DM04");
        early.when_unix = 1_000;
        // The later contact goes in FIRST, so "latest wins" cannot be "last row wins".
        sc.append(vec![late, early], false);
        assert_eq!(
            sc.last_worked_unix("W6A"),
            Some(5_000),
            "the most recent of two QSOs, on any band"
        );
        assert_eq!(
            sc.last_worked_unix("w6a/p"),
            Some(5_000),
            "the portable form names the same station"
        );
        assert_eq!(sc.last_worked_unix("K1ABC"), None, "a call never worked");

        // Deleting the later contact falls back to the earlier one — the answer follows the
        // rows, it does not accumulate.
        assert!(sc.delete_qso(sc.stored_log()[0].id.unwrap()));
        assert_eq!(sc.last_worked_unix("W6A"), Some(1_000));
    }

    #[test]
    fn a_malformed_grid_never_counts_as_worked() {
        let mut sc = StationCore::new();
        sc.append(vec![rec("W1AW", "20m", "FN")], false);
        assert!(
            !sc.hot().grid_worked_on("FN", "20m"),
            "a 2-char fragment is not a square"
        );
    }

    /// A companion import on the 1.13 path, its log in a store in memory (SPEC-2 v3 C19, D1-A):
    /// the file the launch loaded is the file the lane may replace, so nothing reads it again; a
    /// companion import of one contact is APPENDED to it, as 1.13's was — the file is the same
    /// file, grown — and leaves it accounted, so the look before the next change does not
    /// re-read the whole log either. Companion mode imports one ADIF per contact WSJT-X logs:
    /// when 57bd9dba put a look in front of `import_adif` and the append left the file
    /// unaccounted, that look re-read the whole log on every contact — 132.7 ms per contact on a
    /// 26,007-record, 3.67 MB log.
    #[cfg(unix)]
    #[test]
    fn a_companion_import_on_the_1_13_path_is_appended_and_leaves_the_gate_shut() {
        use std::os::unix::fs::MetadataExt;
        use tempo_core::logbook::{adif_header, adif_record_own_log};
        let dir =
            std::env::temp_dir().join(format!("nexus_append_stamp_d1a_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("log.adi");
        std::fs::write(
            &path,
            format!(
                "{}{}",
                adif_header(),
                adif_record_own_log(&rec("W1AW", "20m", "FN31"))
            ),
        )
        .unwrap();
        let mut sc = StationCore::new();
        sc.set_log_path(path.clone());
        let lane = std::sync::Arc::clone(sc.store.lane().unwrap());
        assert!(
            !sc.take_in_shared_log(),
            "the file the launch read is not read again"
        );
        let file = std::fs::metadata(&path).unwrap().ino();
        let (added, _, merged, _) = sc.import_adif(
            "<EOH>\n<CALL:5>K5XYZ<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20260804<TIME_ON:6>120000<EOR>\n",
        );
        assert_eq!(
            (added, merged),
            (1, 0),
            "fixture: one contact added, none upgraded"
        );
        let st = lane.flush(std::time::Duration::from_secs(60));
        assert!(!st.pending(), "{st:?}");
        assert_eq!(
            std::fs::metadata(&path).unwrap().ino(),
            file,
            "appended to the file, not a new file renamed over it"
        );
        let calls: Vec<String> = Logbook::load(&path)
            .records()
            .iter()
            .map(|r| r.call.clone())
            .collect();
        assert_eq!(calls, ["W1AW", "K5XYZ"], "the contact is in it");
        assert!(
            !sc.take_in_shared_log(),
            "our own append must not reopen the gate — every later call would re-read the log"
        );
        assert_eq!(
            sc.stored_log().len(),
            2,
            "and nothing was re-read or double-counted"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The other half, and it is the half that must never be traded for the first: an append
    /// may carry the file's accounting forward ONLY while every byte on disk is accounted for. On
    /// the 1.13 path, its log in a store in memory (SPEC-2 v3 C19, D1-A), our contact is appended
    /// by the lane onto a file another instance appended to since we last looked; the file is
    /// then not accounted, so the look before the next change reads it and takes the other
    /// contact in, and the rewrite that change makes keeps it. A file recorded as ours that we
    /// do not hold would skip that look, and the rewrite would delete the other instance's
    /// contact: the fault 57bd9dba exists to prevent.
    #[test]
    fn an_append_onto_a_file_that_moved_under_us_leaves_it_unaccounted_on_the_1_13_path() {
        use tempo_core::logbook::{adif_header, adif_record_own_log};
        let dir =
            std::env::temp_dir().join(format!("nexus_append_stale_d1a_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("log.adi");
        std::fs::write(
            &path,
            format!(
                "{}{}",
                adif_header(),
                adif_record_own_log(&rec("W1AW", "20m", "FN31"))
            ),
        )
        .unwrap();
        let mut sc = StationCore::new();
        sc.set_log_path(path.clone());
        let lane = std::sync::Arc::clone(sc.store.lane().unwrap());
        let wait = std::time::Duration::from_secs(60);

        // Instance A appends a contact we never see in memory.
        Logbook::append(&path, &rec("W3CCC", "40m", "IO91")).unwrap();

        // We log our own contact through the station's append, as log_qso does.
        let _ = sc.append(vec![rec("K5XYZ", "20m", "FN31")], false);
        let st = lane.flush(wait);
        assert!(!st.pending(), "{st:?}");
        assert_eq!(
            st.known, None,
            "a file we cannot account for is not recorded as ours"
        );

        // The next change to a contact the log holds: the look before it takes A's in.
        let w1 = sc.stored_log()[0].id.unwrap();
        assert!(sc.mark_qsl_sent(w1, Some(tempo_core::logbook::QslVia::Direct)));
        let st = lane.flush(wait);
        assert!(!st.pending(), "{st:?}");
        let on_disk = Logbook::load(&path);
        let calls: Vec<&str> = on_disk.records().iter().map(|r| r.call.as_str()).collect();
        assert!(
            calls.contains(&"W3CCC"),
            "another instance's append survives our rewrite (on disk: {calls:?})"
        );
        assert_eq!(on_disk.len(), 3, "...and nothing is double-logged");
        assert!(
            on_disk.records()[0].qsl_sent.sent,
            "and our change is in it"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The freshness watcher on the 1.13 path, its log in a store in memory (SPEC-2 v3 C19,
    /// D1-A): another instance's append to `log.adi` is taken in, worked-before at once with no
    /// restart; with nothing changed the look is a no-op (a `stat`), so it is safe on every
    /// Needed-board poll.
    #[test]
    fn freshness_watcher_folds_in_another_instances_appends_and_no_ops_when_unchanged() {
        use tempo_core::logbook::{adif_header, adif_record_own_log};
        let dir = std::env::temp_dir().join(format!("nexus_sync_watcher_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("log.adi");
        // The shared log starts with just QSO X.
        let x = rec("DL1ABC", "20m", "JO31");
        std::fs::write(&path, adif_header() + &adif_record_own_log(&x)).unwrap();
        let mut sc = StationCore::new();
        sc.set_log_path(path.clone());
        assert_eq!(sc.stored_log().len(), 1);
        assert!(sc.hot().grid_worked_on("JO31", "20m"), "X is worked-before");
        assert!(
            !sc.take_in_shared_log(),
            "the file the launch read is not read again"
        );

        // The OTHER instance appends QSO Y.
        Logbook::append(&path, &rec("JA1XYZ", "40m", "PM95")).unwrap();
        assert!(sc.take_in_shared_log(), "a changed log is re-read");
        assert_eq!(
            sc.stored_log().len(),
            2,
            "the other instance's new QSO is folded in"
        );
        assert!(
            sc.hot().grid_worked_on("PM95", "40m"),
            "Y is now worked-before without a restart"
        );

        // Nothing changed → a cheap no-op (stat only), so it's safe on every Needed-board poll.
        assert!(!sc.take_in_shared_log(), "unchanged → no re-read");

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod diagnostics_tests {
    //! The confirmation diagnosis runs with the engine lock released (SPEC-2 v3's C12): the
    //! engine hands out what it reads ([`StationCore::diagnostics_inputs`]) and the diagnosis
    //! runs on that ([`DiagnosticsInputs::diagnose`]). The report must be the one the old body
    //! made, reproduced below verbatim as the oracle.
    use super::*;
    use crate::test_util::StoredLog;
    use tempo_core::diagnostics::DiagnosticsReport;
    use tempo_core::reconcile::{OrphanConfirmation, ReconcileSummary};

    /// Award-confirmed, never uploaded, one to be told about three ways, eQSL-only, one
    /// uploaded an hour before `NOW` (lag, not yet a failure) and one uploaded long before it
    /// (waiting on the partner).
    const LOG: &str = "\
        <CALL:5>JA1AA<BAND:3>20m<MODE:3>FT8<QSO_DATE:8>20260101<TIME_ON:6>010000<LOTW_QSL_RCVD:1>Y<EOR>\n\
        <CALL:5>DL1AB<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20260102<TIME_ON:6>020000<EOR>\n\
        <CALL:5>W1ABC<BAND:3>20m<MODE:3>SSB<QSO_DATE:8>20260104<TIME_ON:6>030000<STATE:2>MA<EOR>\n\
        <CALL:6>PY2ABC<BAND:3>10m<MODE:3>FT8<QSO_DATE:8>20260106<TIME_ON:6>050000<EQSL_QSL_RCVD:1>Y<EOR>\n\
        <CALL:5>K5XYZ<BAND:3>40m<MODE:3>FT8<QSO_DATE:8>20260109<TIME_ON:6>230000<LOTW_QSL_SENT:1>Y<EOR>\n\
        <CALL:5>G4ABC<BAND:3>17m<MODE:4>RTTY<QSO_DATE:8>20251201<TIME_ON:6>070000<LOTW_QSL_SENT:1>Y<EOR>\n";

    /// 2026-01-10 00:00 UTC.
    const NOW: i64 = 1_768_003_200;

    /// A stand-in for the DXCC table, which tempo-app cannot name.
    fn entity(call: &str) -> Option<String> {
        let name = match call.as_bytes().first()? {
            b'W' | b'K' => "United States",
            b'J' => "Japan",
            b'D' => "Germany",
            b'P' => "Brazil",
            _ => return None,
        };
        Some(name.to_string())
    }

    /// A confirmation of the W1ABC contact that names the wrong band.
    fn orphan(band: &str) -> ReconcileSummary {
        ReconcileSummary {
            orphans: vec![OrphanConfirmation {
                call: "W1ABC".into(),
                band: band.into(),
                mode: "Phone".into(),
                when_unix: 1_767_495_600,
                reason: String::new(),
            }],
            ..Default::default()
        }
    }

    /// `StationCore::confirmation_diagnostics` as it was before C12, verbatim.
    fn old_diagnosis(
        sc: &StationCore,
        now: i64,
        resolve: impl Fn(&str) -> Option<String>,
    ) -> DiagnosticsReport {
        let records = sc.stored_log();
        let entities: Vec<Option<String>> = records.iter().map(|r| resolve(&r.call)).collect();
        let mut recents: Vec<&tempo_core::reconcile::ReconcileSummary> = Vec::new();
        if let Some(s) = &sc.last_lotw_reconcile {
            recents.push(s);
        }
        if let Some(s) = &sc.last_eqsl_reconcile {
            recents.push(s);
        }
        if let Some(s) = &sc.last_qrz_reconcile {
            recents.push(s);
        }
        tempo_core::diagnostics::diagnose(
            &records,
            &entities,
            &recents,
            now,
            &tempo_core::diagnostics::DiagCfg::default(),
        )
    }

    /// ★ The diagnosis made from the handed-out inputs is the old one: the same rows in the
    /// same order, the same entity per row, the same clock, and the three services' reconcile
    /// summaries in the same order. The three disagree on purpose — each names a different
    /// wrong band for one contact, and the diagnosis keeps the first it is handed — so a
    /// reordering changes the report.
    #[test]
    fn the_diagnosis_off_the_lock_is_the_one_the_old_body_made() {
        let mut sc = StationCore::new();
        sc.import_adif(LOG);
        assert_eq!(sc.stored_log().len(), 6, "premise: every contact imported");
        sc.last_lotw_reconcile = Some(orphan("15m"));
        sc.last_eqsl_reconcile = Some(orphan("17m"));
        sc.last_qrz_reconcile = Some(orphan("12m"));

        let old = old_diagnosis(&sc, NOW, entity);
        let old_text = format!("{old:?}");
        assert!(
            old_text.contains("expected: \"15m\""),
            "premise: the first summary's claim is the one kept"
        );
        assert!(
            old.pending_lag > 0 && old.waiting_on_partner > 0,
            "premise: the clock reaches the report, both ways"
        );
        assert!(
            !old.one_away.is_empty(),
            "premise: the entity lookup reaches the report: {old_text}"
        );
        assert!(
            old.diagnoses.len() > 1,
            "premise: several rows are diagnosed"
        );

        let inputs = sc.diagnostics_inputs();
        assert_eq!(inputs.log_len(), Ok(6));
        let (report, diagnosed) = inputs.diagnose(NOW, entity).expect("the log reads");
        assert_eq!(diagnosed, 6, "every contact diagnosed");
        assert_eq!(format!("{report:?}"), old_text);
        assert_eq!(
            format!(
                "{:?}",
                sc.confirmation_diagnostics(NOW, entity)
                    .expect("the log reads")
            ),
            old_text,
            "the two-in-one-breath form is the same diagnosis"
        );
    }

    /// ★ POSITIVE CONTROL: the diagnosis run while the engine lock is held is refused.
    #[test]
    #[cfg(debug_assertions)]
    #[should_panic(
        expected = "io_fence: the confirmation diagnostics is a pass over the whole log"
    )]
    fn the_diagnosis_under_the_engine_lock_is_refused() {
        let engine = std::sync::Mutex::new(crate::engine::Engine::new("KD9TAW", "EN52", 0));
        let eng = crate::engine::engine_lock(&engine);
        let _ = eng.confirmation_diagnostics(NOW, entity);
    }
}

// Debug builds only: it reads the index's rebuild counter, which a release build compiles away.
#[cfg(all(test, debug_assertions))]
mod hot_parity_tests {
    //! SPEC-2's C13 at the station: the hot index, followed through the station's OWN write
    //! paths — every kind the app has — answers exactly as the code before C13 did, after every
    //! change, and is never rebuilt to do it. The oracles are that code, verbatim, over the
    //! in-memory log the station still holds.
    use super::*;
    use crate::test_util::StoredLog;
    use tempo_core::logbook::dedup::scan_for_duplicate;
    use tempo_core::logbook::{adif_header, adif_record, QslVia, UploadOutcome};
    use tempo_core::message::{base_call, same_station_place};

    /// SplitMix64 — a deterministic stream, so a failing seed replays.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            z ^ (z >> 31)
        }
        fn below(&mut self, n: usize) -> usize {
            (self.next() % n as u64) as usize
        }
        fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
            xs[self.below(xs.len())]
        }
        fn chance(&mut self, percent: u64) -> bool {
            self.next() % 100 < percent
        }
    }

    const CALLS: &[&str] = &[
        "W1AW",
        "w1aw",
        "W1AW/P",
        "KH6/W1AW",
        "<W1AW>",
        "K1ABC",
        "K1ABC/MM",
        "VP2E/AA9A",
        "AA9A",
        "DL1ZZZ/4",
        "dl1zzz",
        "JA1XYZ",
        "<...>",
        "N0OLD",
    ];
    const BANDS: &[&str] = &["20m", "20M", "40m", "2m", "6m", ""];
    const MODES: &[&str] = &["FT8", "ft8", "FT4", "CW", "SSB"];
    const GRIDS: &[Option<&str>] = &[
        None,
        Some(""),
        Some("FN31"),
        Some("fn31pr"),
        Some("JO3"),
        Some("EM12"),
        Some(" IO91 "),
    ];
    const PROPS: &[Option<&str>] = &[None, None, None, Some("SAT")];
    const THEIR: &[Option<&str>] = &[
        None,
        None,
        Some("US-0001"),
        Some("US-0001,US-0002"),
        Some(" k-0001 "),
    ];
    const MINE: &[Option<&str>] = &[None, None, Some("US-1234")];
    const T0: u64 = 1_788_000_000;
    const FD: tempo_core::contest::DupeRule = tempo_core::contest::DupeRule {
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

    fn resolve(call: &str) -> Option<String> {
        let base = base_call(call);
        (base.len() >= 3).then(|| base[..2].to_string())
    }

    fn contact(rng: &mut Rng) -> QsoRecord {
        let mut r = QsoRecord {
            id: None,
            call: String::new(),
            grid: None,
            country: None,
            state: None,
            band: String::new(),
            freq_mhz: 14.074,
            freq_rx_mhz: None,
            mode: String::new(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            qth: None,
            comment: None,
            notes: None,
            tx_power: None,
            when_unix: 0,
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
        };
        r.call = rng.pick(CALLS).to_string();
        r.band = rng.pick(BANDS).to_string();
        r.mode = rng.pick(MODES).to_string();
        r.when_unix = T0 + rng.below(4_000) as u64;
        r.grid = rng.pick(GRIDS).map(str::to_string);
        r.prop_mode = rng.pick(PROPS).map(str::to_string);
        r.ota.their_ref = rng.pick(THEIR).map(str::to_string);
        r.ota.my_ref = rng.pick(MINE).map(str::to_string);
        r
    }

    /// One row of the log, as a report or an export would restate it, with `extra` tags.
    fn restated(sc: &StationCore, rng: &mut Rng, extra: &str) -> Option<String> {
        let log = sc.stored_log();
        let n = log.len();
        (n > 0).then(|| {
            let row = adif_record(&log[rng.below(n)]);
            let at = row.rfind("<EOR>").expect("a record ends");
            format!("{}{}{extra}{}", adif_header(), &row[..at], &row[at..])
        })
    }

    /// The id of the contact at `at`: how the property names a row it picked by place.
    fn id_at(sc: &StationCore, at: usize) -> RecordId {
        sc.stored_log()[at]
            .id
            .expect("every row the log holds carries an id")
    }

    /// Every change the station makes to its log, through the method the app calls.
    fn change(sc: &mut StationCore, rng: &mut Rng) -> &'static str {
        let n = sc.stored_log().len();
        match rng.below(18) {
            0..=4 => {
                // `Engine::log_qso`'s append: the station's, one change.
                sc.append(vec![contact(rng)], false);
                "log a contact"
            }
            5 if n > 0 => {
                let id = id_at(sc, rng.below(n));
                sc.update_qso(id, contact(rng));
                "edit"
            }
            6 if n > 0 => {
                let id = id_at(sc, rng.below(n));
                sc.delete_qso(id);
                "delete"
            }
            7 if rng.chance(15) => {
                sc.clear_logbook();
                "purge"
            }
            8 => {
                let rows: Vec<QsoRecord> = (0..1 + rng.below(3)).map(|_| contact(rng)).collect();
                let mut text = adif_header();
                for r in &rows {
                    text.push_str(&adif_record(r));
                }
                sc.import_adif(&text);
                "import"
            }
            9 => match restated(sc, rng, "<LOTW_QSL_RCVD:1>Y") {
                Some(report) => {
                    sc.merge_lotw_report(&report, Some("K2DEF"));
                    "LoTW confirmation"
                }
                None => "nothing",
            },
            10 => match restated(sc, rng, "<EQSL_QSL_RCVD:1>Y") {
                Some(report) => {
                    sc.merge_eqsl_report(&report);
                    "eQSL confirmation"
                }
                None => "nothing",
            },
            11 => match restated(sc, rng, "<QSL_RCVD:1>Y") {
                Some(report) => {
                    sc.merge_qrz_report(&report);
                    "QRZ download"
                }
                None => "nothing",
            },
            12 if n > 0 => {
                // A POTA export naming a park for a contact that has none.
                let mut r = QsoRecord::clone(&sc.stored_log()[rng.below(n)]);
                r.ota.their_program = Some("POTA".into());
                r.ota.their_ref = Some("US-0002".into());
                sc.import_pota_log(&format!("{}{}", adif_header(), adif_record(&r)));
                "POTA park stamp"
            }
            13 if n > 0 => {
                let pushed = QsoRecord::clone(&sc.stored_log()[rng.below(n)]);
                match rng.below(3) {
                    0 => sc.stamp_qrz_upload(&pushed, None, UploadOutcome::Accepted, 1, None),
                    1 => sc.stamp_clublog_upload(&pushed, None, UploadOutcome::Accepted, 1, None),
                    _ => sc.stamp_eqsl_upload(&pushed, None, UploadOutcome::Accepted, 1, None),
                };
                "connector stamp"
            }
            14 if n > 0 => {
                let id = id_at(sc, rng.below(n));
                sc.stamp_lotw_upload(&[id], UploadOutcome::Accepted, 1, None);
                "LoTW stamp"
            }
            15 if n > 0 => {
                let id = id_at(sc, rng.below(n));
                if rng.chance(50) {
                    sc.mark_qsl_sent(id, Some(QslVia::Bureau));
                    "QSL sent"
                } else {
                    sc.mark_qsl_card(id, rng.chance(70));
                    "QSL card"
                }
            }
            16 if n > 0 => {
                let id = id_at(sc, rng.below(n));
                sc.set_sat_tag(id, rng.chance(50).then_some("SO-50"));
                "satellite tag"
            }
            17 => {
                sc.set_state_resolver(|call, _| call.starts_with('W').then(|| "MA".into()));
                "state backfill"
            }
            _ => "nothing",
        }
    }

    /// Every answer the hot index gives, against the code it replaced — run over the log the
    /// store holds (SPEC-2 v3 C19: the oracle is the store's rows, not the log in memory).
    fn assert_parity(sc: &StationCore, rng: &mut Rng, what: &str) {
        let log = Logbook::from_store(sc.stored_records());
        let log = &log;
        // The oracles.
        let calls = log.worked_call_set();
        let bands = log.worked_band_set(false);
        let band_modes = log.worked_band_set(true);
        let mut old_grids = HashSet::new();
        let mut old_entities = HashSet::new();
        let mut old_confirmed = HashSet::new();
        let mut old_parks = HashSet::new();
        let mut old_last = HashMap::new();
        for r in log.records() {
            let base = base_call(&r.call);
            if !base.is_empty() {
                let at = old_last.entry(base).or_insert(r.when_unix);
                *at = (*at).max(r.when_unix);
            }
            if let Some(refs) = &r.ota.their_ref {
                for p in refs.split([',', ';']) {
                    let p = p.trim();
                    if !p.is_empty() {
                        old_parks.insert(p.to_uppercase());
                    }
                }
            }
            let band = band_key(&r.band);
            if let Some(g) = &r.grid {
                let sat = r
                    .prop_mode
                    .as_deref()
                    .is_some_and(|p| p.trim().eq_ignore_ascii_case("SAT"));
                let g4: String = g.trim().to_ascii_uppercase().chars().take(4).collect();
                if !sat && g4.len() == 4 {
                    old_grids.insert((g4, band.clone()));
                }
            }
            if let Some(entity) = resolve(&r.call) {
                if r.award_confirmed {
                    old_confirmed.insert((entity.clone(), band.clone()));
                }
                old_entities.insert((entity, band));
            }
        }

        let hot = sc.hot();
        // The duplicate guard: probes, and every row logged again.
        let mut probes: Vec<QsoRecord> = (0..6).map(|_| contact(rng)).collect();
        probes.extend(log.records().iter().map(|r| QsoRecord::clone(r)));
        for p in &probes {
            assert_eq!(
                hot.is_duplicate(p),
                scan_for_duplicate(log, p),
                "after {what}: dedup {:?} {} {} @{}",
                p.call,
                p.band,
                p.mode,
                p.when_unix
            );
        }
        for call in CALLS {
            let up = call.to_ascii_uppercase();
            assert_eq!(
                hot.worked_call(&up),
                calls.contains(&up),
                "after {what}: B4 {up}"
            );
            for band in BANDS {
                for mode in MODES {
                    for (fold, set) in [(false, &bands), (true, &band_modes)] {
                        let key = Logbook::band_key(band, mode, fold);
                        assert_eq!(
                            hot.worked_call_band(&up, &key, fold),
                            set.contains(&(up.clone(), key.clone())),
                            "after {what}: B4 {up} {key:?}"
                        );
                    }
                }
            }
            // The partner's grid: the newest row made from the same place.
            let old_grid = log
                .records()
                .iter()
                .rev()
                .find(|r| same_station_place(&r.call, call))
                .and_then(|r| r.grid.clone())
                .filter(|g| !g.trim().is_empty());
            assert_eq!(
                hot.newest_grid(call),
                old_grid,
                "after {what}: grid of {call}"
            );
            assert_eq!(
                hot.last_worked(call),
                old_last.get(&base_call(call)).copied(),
                "after {what}: last worked {call}"
            );
        }
        for band in BANDS {
            for grid in ["FN31", "JO31", "EM12", "IO91", "fn31pr"] {
                let g4: String = grid.to_ascii_uppercase().chars().take(4).collect();
                assert_eq!(
                    hot.grid_worked_on(grid, band),
                    old_grids.contains(&(g4, band_key(band))),
                    "after {what}: grid {grid} on {band:?}"
                );
            }
            for entity in ["W1", "K1", "AA", "DL", "JA", "N0", "VP", "KH"] {
                let slot = (entity.to_string(), band_key(band));
                assert_eq!(
                    hot.entity_worked_on(entity, band),
                    old_entities.contains(&slot),
                    "after {what}: {entity} on {band:?}"
                );
                assert_eq!(
                    hot.entity_confirmed_on(entity, band),
                    old_confirmed.contains(&slot),
                    "after {what}: {entity} confirmed on {band:?}"
                );
                assert_eq!(
                    hot.entity_worked_ever(entity),
                    old_entities.iter().any(|(e, _)| e == entity),
                    "after {what}: {entity} ever"
                );
            }
        }
        drop(hot);
        for park in ["US-0001", "us-0002", "K-0001", "US-9999"] {
            let key = park.trim().to_uppercase();
            assert_eq!(
                sc.park_worked(park),
                old_parks.contains(&key) || sc.hunted_parks_import.contains(&key),
                "after {what}: park {park}"
            );
        }
        assert_eq!(
            sc.activation_day_counts(T0)[0].1,
            log.records()
                .iter()
                .filter(|r| r.ota.my_ref.as_deref() == Some("US-1234"))
                .map(|r| tempo_core::logbook::hot::pota_key(&r.call, &r.band, &r.mode))
                .collect::<HashSet<_>>()
                .len(),
            "after {what}: activation count"
        );
        assert_eq!(
            sc.worked_since(T0 + 1_000, &FD)
                .expect("the session was opened on the empty log"),
            log.worked_keys_since(T0 + 1_000, &FD),
            "after {what}: the session sweep"
        );
    }

    /// The watermarks the store holds, once it holds every change the station has made — written
    /// in the transaction of each change's last chunk, as the station moved them.
    fn stored_marks(sc: &StationCore) -> Option<i64> {
        sc.store
            .reads()
            .read(crate::test_util::TEST_WAIT, |db| db.meta("revision"))
            .expect("the store reads")
            .0
    }

    /// ★ Seeded random runs of every write the station makes, with the oracles asked after each
    /// — and every change, the stamps and the merges included, followed row by row through ONE
    /// door ([`StationCore::follow`], SPEC-2 v3 C19): after every write the index already holds
    /// the log, before anything asks it — there is no catch-up from the log left to hide a write
    /// that went around it (the control below) — and a change the store took moved the
    /// station's watermarks, which every view keyed on them reads.
    #[test]
    fn the_station_answers_as_before_c13_through_every_write_path_without_a_rebuild() {
        for seed in 0..24u64 {
            let mut rng = Rng(seed);
            let mut sc = StationCore::new();
            sc.set_dxcc_resolver(resolve);
            sc.set_hunted_parks_import(["K-0001".to_string()]);
            sc.set_activation("POTA", "US-1234", Vec::new()).unwrap();
            // A contest session opened on the empty log, which needs no rows read: every write
            // below is followed into its sweep too.
            assert!(sc.worked_since(T0 + 1_000, &FD).is_some());
            for step in 0..60 {
                let before = (sc.marks(), stored_marks(&sc));
                let what = change(&mut sc, &mut rng);
                let at = format!("seed {seed} step {step}: {what}");
                assert_eq!(
                    sc.hot.lock().expect("not poisoned").at(),
                    Some(sc.marks().revision),
                    "{at}: the index does not hold the log — the write was not followed"
                );
                let stored = stored_marks(&sc);
                if stored != before.1 {
                    assert_eq!(
                        stored,
                        Some(sc.marks().revision as i64),
                        "{at}: the store took a change the station's watermarks did not follow"
                    );
                    assert_ne!(sc.marks(), before.0, "{at}: the watermarks moved");
                }
                assert_parity(&sc, &mut rng, &at);
            }
        }
    }

    /// ★ THE POSITIVE CONTROL for the index having nothing to catch up (SPEC-2 v3 C19): a write
    /// that moves the log around [`StationCore::follow`] — a path not yet taught — is named by a
    /// debug build at the next look at the index. A catch-up from the log in memory used to take
    /// such a write in, and so hid it; the run above is what pins that no write the station
    /// makes goes around it.
    #[test]
    #[cfg(debug_assertions)]
    #[should_panic(expected = "hot index: not the log the station holds")]
    fn a_write_around_the_station_is_named_at_the_next_look_at_the_index() {
        let mut rng = Rng(7);
        let mut sc = StationCore::new();
        sc.set_dxcc_resolver(resolve);
        for _ in 0..5 {
            sc.append(vec![contact(&mut rng)], false);
        }
        let _ = sc.hot().is_duplicate(&contact(&mut rng));
        // Around the station: the log's watermarks moved by a write the index was not told of.
        sc.marks.mark(OpClass::Append);
        let _ = sc.hot().is_duplicate(&contact(&mut rng));
    }

    /// The station mints every id the log hands out (SPEC-2 v3 C19) — the contacts it logs and
    /// the rows an import adds (C19 Part B) — under its position id and from one sequence, so no
    /// two rows are ever handed one id.
    #[test]
    fn what_the_station_logs_and_what_an_import_adds_are_minted_under_one_position() {
        let mut rng = Rng(3);
        let mut sc = StationCore::new();
        sc.set_posid(0x00c0_ffee);
        let mut logged = contact(&mut rng);
        logged.call = "W1AW".into();
        let logged = sc.append(vec![logged], false).0[0]
            .id
            .expect("the station minted it");
        let mut imported = contact(&mut rng);
        imported.call = "K1ABC".into();
        sc.import_adif(&format!("{}{}", adif_header(), adif_record(&imported)));
        let imported = sc.stored_log()[1]
            .id
            .expect("an import's row carries an id");
        match (logged, imported) {
            (
                RecordId::Minted {
                    posid: a,
                    nonce: x,
                    seq: m,
                },
                RecordId::Minted {
                    posid: b,
                    nonce: y,
                    seq: n,
                },
            ) => {
                assert_eq!((a, b), (0x00c0_ffee, 0x00c0_ffee), "the station's position");
                assert_eq!(x, y, "one minter");
                assert!(n > m, "the import's id is the next in its sequence");
            }
            other => panic!("both minted here: {other:?}"),
        }
    }

    /// The partner's logged grid is the NEWEST row's. Two rows of one station with different
    /// grids are what tell "newest" from "oldest" (the parity with the scan the index replaced is
    /// `hot.rs`'s property).
    #[test]
    fn the_logged_grid_is_the_newest_rows() {
        let mut sc = StationCore::new();
        let mut older = contact(&mut Rng(1));
        older.call = "W1AW".into();
        older.grid = Some("FN31".into());
        let mut newer = older.clone();
        newer.call = "W1AW/P".into();
        newer.grid = Some("EM12".into());
        sc.append(vec![older, newer], false);
        assert_eq!(sc.newest_logged_grid("w1aw").as_deref(), Some("EM12"));
        assert!(sc.is_duplicate(&sc.stored_log()[0].as_ref().clone()));
    }
}

#[cfg(test)]
mod bulk_tests;

#[cfg(test)]
mod park_state_tests {
    use super::*;
    use tempo_core::logbook::{record_field, ContestFields, RecordId};

    /// ★ The park-state check on a merged contest contact compares and writes the state every
    /// reader counts: it applies only while the exchange's state is the one it listed, and the
    /// state it writes is the exchange's as well as the record's own.
    #[test]
    fn a_park_state_change_on_a_merged_contact_reaches_its_exchange() {
        let mut r = tempo_core::logbook::parse_adif(
            "<CALL:5>K2ABC<QSO_DATE:8>20240101<TIME_ON:4>1200<BAND:3>20m<MODE:2>CW\
             <STATE:2>NJ<POTA_REF:7>US-1234<EOR>",
        )
        .remove(0);
        r.id = Some(RecordId::Provisional {
            hash: 5,
            ordinal: 0,
        });
        r.contest = Some(Box::new(ContestFields {
            contest_id: "NAQP-CW".into(),
            adif: vec![("STATE".into(), "NY".into())],
            ..Default::default()
        }));
        let id = r.id.unwrap();
        let rows = HashMap::from([(id, Arc::new(r))]);
        let places = |_: &str, _: &str| vec!["US-PA".to_string()];
        let change = |from: &str| ParkStateChange {
            id,
            from: Some(from.into()),
            to: "PA".into(),
        };
        assert!(
            park_state_pairs(&rows, &[change("NJ")], &places).is_empty(),
            "listed by the looked-up state, which no reader counts: not the contact's"
        );
        let made = park_state_pairs(&rows, &[change("NY")], &places);
        let now = made[0].1.as_deref().expect("changed");
        assert_eq!(now.state.as_deref(), Some("PA"));
        assert_eq!(record_field(now, "STATE"), Some("PA"));
        assert_eq!(
            now.contest.as_deref().unwrap().adif,
            [("STATE".to_string(), "PA".to_string())]
        );
    }
}

#[cfg(test)]
mod edit_ops_tests {
    use super::*;
    use tempo_core::logbook::{ContestFields, RecordId};

    /// A station whose resolver names every call's entity "United States".
    fn station() -> StationCore {
        let mut sc = StationCore::new();
        sc.set_dxcc_resolver(|_| Some("United States".to_string()));
        sc
    }

    /// K1ABC, stored with `country` (as an import or a callbook left it).
    fn stored(country: Option<&str>) -> Arc<QsoRecord> {
        let mut r = tempo_core::logbook::parse_adif(
            "<CALL:5>K1ABC<QSO_DATE:8>20240101<TIME_ON:4>1200<BAND:3>20m<MODE:2>CW<EOR>",
        )
        .remove(0);
        r.id = Some(RecordId::Provisional {
            hash: 9,
            ordinal: 0,
        });
        r.country = country.map(str::to_string);
        Arc::new(r)
    }

    /// The contact as `edit` (with the card's `fields`) leaves it, through the edit's own ops.
    fn edited(
        sc: &StationCore,
        row: &Arc<QsoRecord>,
        edit: &QsoEdit,
        fields: &[FieldEdit],
    ) -> Result<QsoRecord, String> {
        let id = row.id.unwrap();
        let key = QsoEdit::project(row).key();
        let ops = sc
            .edit_ops(id, &key, edit, fields, row)?
            .unwrap_or_else(|r| panic!("refused: {r:?}"));
        Ok(ops_on(row, &ops).expect("a change").1.expect("a row"))
    }

    fn cnty(new: &str) -> FieldEdit {
        FieldEdit {
            tag: "CNTY".into(),
            old: None,
            new: Some(new.into()),
        }
    }

    /// ★ An edit that leaves the call alone writes the stored country back exactly — the edit
    /// form's and the contact card's alike — even where the resolver would name it otherwise. It
    /// is resolved again where the contact holds none, and a corrected call never keeps it.
    #[test]
    fn country_is_resolved_again_only_for_a_new_call_or_an_empty_one() {
        let sc = station();
        let germany = stored(Some("Germany"));
        let mut name = QsoEdit::project(&germany);
        name.name = Some("Hans".into());
        for fields in [&[][..], &[cnty("MA,ESSEX")][..]] {
            let after = edited(&sc, &germany, &name, fields).unwrap();
            assert_eq!(after.name.as_deref(), Some("Hans"));
            assert_eq!(
                after.country.as_deref(),
                Some("Germany"),
                "an unrelated edit leaves the stored country ({} card fields)",
                fields.len()
            );
        }

        let mut call = QsoEdit::project(&germany);
        call.call = "K2XYZ".into();
        // The stored one describes the busted call: the corrected call's own is named instead.
        assert_eq!(
            edited(&sc, &germany, &call, &[])
                .unwrap()
                .country
                .as_deref(),
            Some("United States"),
            "a corrected call takes its own country, not the old call's"
        );

        for empty in [None, Some("")] {
            let none = stored(empty);
            let mut name = QsoEdit::project(&none);
            name.name = Some("Hans".into());
            assert_eq!(
                edited(&sc, &none, &name, &[]).unwrap().country.as_deref(),
                Some("United States"),
                "an empty country ({empty:?}) is filled"
            );
        }
    }

    /// A station that knows three entities, as the launch wires it: K calls are in the United
    /// States (291) and DL calls in the Fed. Rep. of Germany (230), Navassa Island is 182, and a
    /// `COUNTRY` text names the entity whose name it is, case and spacing aside. "Germany" is no
    /// entity's name.
    fn known() -> StationCore {
        let mut sc = StationCore::new();
        sc.set_dxcc_resolver(|call| {
            if call.starts_with("DL") {
                Some("Fed. Rep. of Germany".to_string())
            } else if call.starts_with('K') {
                Some("United States".to_string())
            } else {
                None
            }
        });
        let table = [
            (182, "Navassa Island"),
            (230, "Fed. Rep. of Germany"),
            (291, "United States"),
        ];
        sc.set_dxcc_country_resolver(move |n| {
            table
                .iter()
                .find(|(code, _)| *code == n)
                .map(|(_, name)| name.to_string())
        });
        sc.set_country_dxcc_resolver(move |text| {
            let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
            table
                .iter()
                .find(|(_, name)| name.eq_ignore_ascii_case(&text))
                .map(|(code, _)| *code)
        });
        sc
    }

    /// `call`, stored with the DXCC number `dxcc` and `country`.
    fn stored_as(call: &str, dxcc: Option<u32>, country: Option<&str>) -> Arc<QsoRecord> {
        let mut r = QsoRecord::clone(&stored(country));
        r.call = call.into();
        r.dxcc = dxcc;
        Arc::new(r)
    }

    fn named(row: &QsoRecord) -> QsoEdit {
        let mut edit = QsoEdit::project(row);
        edit.name = Some("Hans".into());
        edit
    }

    /// ★ An edit — the form's or the card's — corrects a stored country that names ANOTHER entity
    /// than the contact's DXCC number to the number's name: K1N, 182, "United States" is Navassa
    /// Island. Text naming the number's own entity (in any case or spacing), text naming no entity
    /// the table knows ("Germany"), and a contact with no number keep the text exactly.
    #[test]
    fn a_stored_country_the_dxcc_number_contradicts_is_corrected_on_an_edit() {
        let sc = known();
        let k1n = stored_as("K1N", Some(182), Some("United States"));
        for fields in [&[][..], &[cnty("MA,ESSEX")][..]] {
            let after = edited(&sc, &k1n, &named(&k1n), fields).unwrap();
            assert_eq!(
                (after.dxcc, after.country.as_deref(), after.name.as_deref()),
                (Some(182), Some("Navassa Island"), Some("Hans")),
                "the number's name ({} card fields)",
                fields.len()
            );
        }
        for (call, dxcc, country) in [
            ("DL1ABC", Some(230), "Germany"),
            ("DL1ABC", Some(230), "  fed. rep. of   GERMANY "),
            ("K1N", Some(182), "navassa island"),
            ("K1N", Some(182), "Narnia"),
            ("K1N", None, "Navassa Island"),
            ("K1ABC", Some(999), "United States"),
        ] {
            let row = stored_as(call, dxcc, Some(country));
            let after = edited(&sc, &row, &named(&row), &[cnty("MA,ESSEX")]).unwrap();
            assert_eq!(
                (after.dxcc, after.country.as_deref()),
                (dxcc, Some(country)),
                "{call} {dxcc:?} {country:?} stays as stored"
            );
        }
    }

    /// ★ A corrected callsign leaves the contact with the NEW call's country — the form's edit and
    /// the card's — never empty where the new call resolves, never the old call's. The DXCC number,
    /// which went with the old call, is dropped as before; a call nothing places has no country.
    #[test]
    fn a_corrected_call_takes_the_new_calls_country() {
        let sc = known();
        let dl = stored_as("DL1ABC", Some(230), Some("Fed. Rep. of Germany"));
        for fields in [&[][..], &[cnty("MA,ESSEX")][..]] {
            let mut edit = QsoEdit::project(&dl);
            edit.call = "K1ABC".into();
            let after = edited(&sc, &dl, &edit, fields).unwrap();
            assert_eq!(
                (after.call.as_str(), after.dxcc, after.country.as_deref()),
                ("K1ABC", None, Some("United States")),
                "the new call's country ({} card fields)",
                fields.len()
            );
        }
        let mut edit = QsoEdit::project(&dl);
        edit.call = "XX9XX".into();
        assert_eq!(edited(&sc, &dl, &edit, &[]).unwrap().country, None);
    }

    /// ★ The whole-contact edit — a Remote browser's round trip of the row it was shown, which
    /// sends back the country it saw — never carries the old call's country onto a corrected call:
    /// the contact takes the new call's. One that leaves the call alone keeps what it sends.
    #[test]
    fn a_whole_contact_edit_of_the_call_takes_the_new_calls_country() {
        let sc = known();
        let dl = stored_as("DL1ABC", Some(230), Some("Fed. Rep. of Germany"));
        let id = dl.id.unwrap();
        let whole = |call: &str, sc: &StationCore| {
            let mut sent = QsoRecord::clone(&dl);
            sent.call = call.into();
            let op = sc.edit_op(id, sent, &dl);
            ops_on(&dl, &[op]).expect("a change").1.expect("a row")
        };
        let after = whole("K1ABC", &sc);
        assert_eq!(
            (after.dxcc, after.country.as_deref()),
            (None, Some("United States"))
        );
        assert_eq!(whole("XX9XX", &sc).country, None, "never the old call's");
        assert_eq!(
            whole("XX9XX", &StationCore::new()).country,
            None,
            "nor with no resolver"
        );
        let mut sent = QsoRecord::clone(&dl);
        sent.name = Some("Hans".into());
        let op = sc.edit_op(id, sent, &dl);
        let after = ops_on(&dl, &[op]).expect("a change").1.expect("a row");
        assert_eq!(after.country.as_deref(), Some("Fed. Rep. of Germany"));
    }

    /// `row` with LoTW's DXCC `lotw` kept beside the log's, as a LoTW merge keeps it.
    fn with_lotw(row: &Arc<QsoRecord>, lotw: u32) -> Arc<QsoRecord> {
        let mut r = QsoRecord::clone(row);
        r.extra.push((
            tempo_core::logbook::LOTW_DXCC_FIELD.into(),
            lotw.to_string(),
        ));
        Arc::new(r)
    }

    /// ★ The stored country is judged against the number the awards count — LoTW's where the
    /// contact carries one, else the log's own. K1N logged 291 and confirmed by LoTW as 182 keeps
    /// "Navassa Island" exactly (it names LoTW's entity), and "United States" on it takes LoTW's
    /// entity's name. Without LoTW's number the log's own decides, as before.
    #[test]
    fn a_stored_country_is_judged_against_the_number_the_awards_count() {
        let sc = known();
        for (country, want) in [
            ("Navassa Island", "Navassa Island"),
            ("navassa  ISLAND", "navassa  ISLAND"),
            ("United States", "Navassa Island"),
            ("Narnia", "Narnia"),
        ] {
            let row = with_lotw(&stored_as("K1N", Some(291), Some(country)), 182);
            for fields in [&[][..], &[cnty("MA,ESSEX")][..]] {
                let after = edited(&sc, &row, &named(&row), fields).unwrap();
                assert_eq!(
                    (after.dxcc, after.country.as_deref()),
                    (Some(291), Some(want)),
                    "{country:?} ({} card fields)",
                    fields.len()
                );
            }
        }
        let row = stored_as("K1N", Some(291), Some("Navassa Island"));
        let after = edited(&sc, &row, &named(&row), &[]).unwrap();
        assert_eq!(
            after.country.as_deref(),
            Some("United States"),
            "no LoTW number"
        );
    }

    /// ★ A country naming the number's own entity is never respelled — not even where the text
    /// resolves elsewhere, as a deleted entity's name does to the current entity of that name: a
    /// contact carrying deleted 196 as "Palestine" stays "Palestine", never "PALESTINE".
    #[test]
    fn a_deleted_entitys_name_is_left_exactly_as_stored() {
        let mut sc = StationCore::new();
        sc.set_dxcc_resolver(|_| None);
        sc.set_dxcc_country_resolver(|n| (n == 196).then(|| "PALESTINE".to_string()));
        sc.set_country_dxcc_resolver(|text| text.eq_ignore_ascii_case("palestine").then_some(510));
        for country in ["Palestine", "palestine", "PALESTINE"] {
            let row = stored_as("4X1A", Some(196), Some(country));
            let after = edited(&sc, &row, &named(&row), &[]).unwrap();
            assert_eq!(after.country.as_deref(), Some(country));
            let op = sc.edit_op(row.id.unwrap(), QsoRecord::clone(&row), &row);
            let after = ops_on(&row, &[op]).map(|(_, r)| r.expect("a row"));
            assert_eq!(
                after.map_or(Some(country.to_string()), |r| r.country),
                Some(country.to_string()),
                "the whole-contact edit"
            );
        }
    }

    /// ★ The whole-contact edit (a Remote browser's) applies the edit form's country rules when it
    /// leaves the call alone and sends back the country it was shown: a contradicted country takes
    /// the number's name (LoTW's where the contact has one), one naming the number's entity or one
    /// the table cannot place stays exactly, and an empty one is filled by the number before the
    /// call. A country the client changed is the client's.
    #[test]
    fn a_whole_contact_edit_applies_the_country_rules_of_the_form() {
        let sc = known();
        let whole = |row: &Arc<QsoRecord>, country: Option<&str>| {
            let mut sent = QsoRecord::clone(row);
            sent.name = Some("Hans".into());
            sent.country = country.map(str::to_string);
            let op = sc.edit_op(row.id.unwrap(), sent, row);
            ops_on(row, &[op])
                .expect("a change")
                .1
                .expect("a row")
                .country
        };
        let k1n = stored_as("K1N", Some(182), Some("United States"));
        assert_eq!(
            whole(&k1n, Some("United States")).as_deref(),
            Some("Navassa Island")
        );
        assert_eq!(
            whole(&k1n, Some("Wonderland")).as_deref(),
            Some("Wonderland"),
            "the client's own change"
        );
        let lotw = with_lotw(&stored_as("K1N", Some(291), Some("Navassa Island")), 182);
        assert_eq!(
            whole(&lotw, Some("Navassa Island")).as_deref(),
            Some("Navassa Island")
        );
        let germany = stored_as("DL1ABC", Some(230), Some("Germany"));
        assert_eq!(whole(&germany, Some("Germany")).as_deref(), Some("Germany"));
        let empty = stored_as("K1N", Some(182), None);
        assert_eq!(whole(&empty, None).as_deref(), Some("Navassa Island"));
    }

    /// ★ An empty country is filled with the name of the number the awards count — LoTW's where
    /// the contact carries one naming an entity, else the log's own — so the next edit, which
    /// judges the stored country against that same number, leaves it alone. K1N logged as 291 and
    /// confirmed by LoTW as 182, with no country, is filled "Navassa Island" and stays so through a
    /// second unrelated edit: the form's, the card's and the whole-contact edit's.
    #[test]
    fn an_empty_country_is_filled_by_the_number_the_awards_count_and_stays() {
        let sc = known();
        let row = with_lotw(&stored_as("K1N", Some(291), None), 182);
        for fields in [&[][..], &[cnty("MA,ESSEX")][..]] {
            let first = Arc::new(edited(&sc, &row, &named(&row), fields).unwrap());
            assert_eq!(
                first.country.as_deref(),
                Some("Navassa Island"),
                "filled ({} card fields)",
                fields.len()
            );
            let mut again = QsoEdit::project(&first);
            again.name = Some("Joe".into());
            let second = edited(&sc, &first, &again, &[]).unwrap();
            assert_eq!(
                (second.dxcc, second.country.as_deref()),
                (Some(291), Some("Navassa Island")),
                "a second edit leaves it ({} card fields)",
                fields.len()
            );
        }
        let whole = |row: &Arc<QsoRecord>, name: &str| {
            let mut sent = QsoRecord::clone(row);
            sent.name = Some(name.into());
            let op = sc.edit_op(row.id.unwrap(), sent, row);
            Arc::new(ops_on(row, &[op]).expect("a change").1.expect("a row"))
        };
        let first = whole(&row, "Hans");
        assert_eq!(first.country.as_deref(), Some("Navassa Island"));
        let second = whole(&first, "Joe");
        assert_eq!(second.country.as_deref(), Some("Navassa Island"));
    }

    /// ★ A State typed in the same save as a corrected call is kept — the form's, the card's and a
    /// Remote browser's edit alike — while the old call's State, sent back as it was, goes.
    #[test]
    fn a_call_correction_keeps_a_state_typed_beside_it() {
        let sc = known();
        let mut r = QsoRecord::clone(&stored_as("K1N", Some(291), Some("United States")));
        r.state = Some("MA".into());
        let row = Arc::new(r);
        for (typed, want) in [("CT", Some("CT")), ("MA", None)] {
            for fields in [&[][..], &[cnty("CT,HARTFORD")][..]] {
                let mut edit = QsoEdit::project(&row);
                edit.call = "K1NX".into();
                edit.state = Some(typed.into());
                let after = edited(&sc, &row, &edit, fields).unwrap();
                assert_eq!(
                    after.state.as_deref(),
                    want,
                    "{typed} ({} card fields)",
                    fields.len()
                );
            }
            let mut sent = QsoRecord::clone(&row);
            sent.call = "K1NX".into();
            sent.state = Some(typed.into());
            let op = sc.edit_op(row.id.unwrap(), sent, &row);
            let after = ops_on(&row, &[op]).expect("a change").1.expect("a row");
            assert_eq!(after.state.as_deref(), want, "{typed} (Remote)");
        }
    }

    /// ★ A LoTW number that names no entity counts as none, as it does in the awards: the log's
    /// own number decides. K1N logged as 182 with LoTW's 999 is Navassa Island — a stored "United
    /// States" is corrected and an empty country filled so — while LoTW's 0 (no entity) leaves the
    /// stored text exactly, as the awards count it under nothing.
    #[test]
    fn a_lotw_number_naming_no_entity_falls_back_to_the_logs() {
        let sc = known();
        let row = with_lotw(&stored_as("K1N", Some(182), Some("United States")), 999);
        let after = edited(&sc, &row, &named(&row), &[]).unwrap();
        assert_eq!(after.country.as_deref(), Some("Navassa Island"));
        let mut sent = QsoRecord::clone(&row);
        sent.name = Some("Hans".into());
        let op = sc.edit_op(row.id.unwrap(), sent, &row);
        let after = ops_on(&row, &[op]).expect("a change").1.expect("a row");
        assert_eq!(after.country.as_deref(), Some("Navassa Island"), "Remote");

        let empty = with_lotw(&stored_as("K1N", Some(182), None), 999);
        let first = Arc::new(edited(&sc, &empty, &named(&empty), &[]).unwrap());
        assert_eq!(first.country.as_deref(), Some("Navassa Island"), "filled");

        let none = with_lotw(&stored_as("K1N", Some(182), Some("United States")), 0);
        let after = edited(&sc, &none, &named(&none), &[]).unwrap();
        assert_eq!(after.country.as_deref(), Some("United States"), "LoTW's 0");
    }

    /// A field the contact's contest exchange holds is refused on the card — with nothing made —
    /// because the exchange's value is the one every export, upload and award reads.
    #[test]
    fn a_card_change_to_a_contest_exchange_field_is_refused() {
        let sc = station();
        let mut r = QsoRecord::clone(&stored(Some("United States")));
        r.contest = Some(Box::new(ContestFields {
            contest_id: "OH-QSO-PARTY".into(),
            adif: vec![("CNTY".into(), "OH,FRANKLIN".into())],
            ..Default::default()
        }));
        let r = Arc::new(r);
        let edit = QsoEdit::project(&r);
        let e = edited(&sc, &r, &edit, &[cnty("OH,DELAWARE")]).expect_err("refused");
        assert!(e.contains("CNTY") && e.contains("contest exchange"), "{e}");
        let other = FieldEdit {
            tag: "ITUZ".into(),
            old: None,
            new: Some("8".into()),
        };
        assert!(
            edited(&sc, &r, &edit, &[other]).is_ok(),
            "a field it does not hold"
        );
    }
}
