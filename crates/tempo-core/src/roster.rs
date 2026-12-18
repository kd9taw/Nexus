//! Presence: a roster of recently-heard stations, built passively from decodes.
//!
//! Any decoded frame that carries a sender callsign (CQ/beacon or a standard
//! directed frame) updates the roster with the station's last-heard time (as a
//! slot index), signal report, and grid when available. This is the off-grid
//! "who's out there" view.

use crate::message::Msg;
use modes::{Decode, ModeKind};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// The kind of frame a station sent last, read off the parsed message so the roster can say
/// "calling CQ" apart from "in a contact with" and "just finished": `calling` keeps who was
/// addressed, never what was said. Serialised lowercase (`"cq"`, `"call"`, …) for the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MsgKind {
    /// `CQ <de> <grid>`, any CQ modifier.
    Cq,
    /// `<to> <de> <grid>`: a plain answer or call to somebody (Tx1).
    Call,
    /// A signal report, with or without the R (Tx2, Tx3), or a Field Day exchange, which
    /// stands in the report's place.
    Report,
    /// `RRR`: the report is rogered and a 73 is still to come, so the contact is not over.
    Roger,
    /// `RR73` or `73`: the frames that END a contact, exactly as `Msg::is_signoff` counts them.
    Signoff,
    /// Free text, or anything the parser could not place; also a WSPR/FST4W beacon, which
    /// answers no one and cannot be answered as a CQ.
    Other,
}

impl MsgKind {
    /// The kind of `m`, by the parser's own classification.
    pub fn of(m: &Msg) -> Self {
        match m {
            Msg::Cq { .. } => Self::Cq,
            Msg::Grid { .. } => Self::Call,
            Msg::Report { .. } | Msg::RReport { .. } | Msg::FieldDay { .. } => Self::Report,
            Msg::Rrr { .. } => Self::Roger,
            Msg::Rr73 { .. } | Msg::Bye73 { .. } => Self::Signoff,
            Msg::Other(_) => Self::Other,
        }
    }
}

/// A station we have heard.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeardStation {
    pub call: String,
    pub grid: Option<String>,
    pub snr: i32,
    /// Slot index when last heard (monotonic; avoids wall-clock for testability).
    pub last_heard_slot: u64,
    pub heard_count: u32,
    /// The protocol/mode this station was LAST heard on (`Decode.mode`): `Some(Ft1)` etc.,
    /// `None` for DX1's robust path or an unknown companion mode. Lets the UI show only
    /// Tempo-protocol (FT1) stations in the Tempo roster while Operate shows all.
    pub mode: Option<ModeKind>,
    /// Audio offset (Hz) of the station's LAST decode — where on the waterfall they were
    /// heard, so a roster click can move RX/TX there like a Band Activity double-click.
    /// Whole Hz (`Eq` needs an integer; sub-Hz is meaningless here). `None` for stations
    /// known only from free-text attribution ([`mark_heard`](Roster::mark_heard) carries
    /// no frequency).
    pub freq_hz: Option<i32>,
    /// Who this station was last heard CALLING — the addressee of its last structured
    /// frame, so it follows the exchange (`W1ABC` while working W1ABC, back to `None`
    /// on their next CQ). `None` means "addressed nobody": a CQ or beacon, which the
    /// roster renders as "CQ" the way GridTracker does. A station known ONLY from
    /// free-text attribution is also `None` — `mark_heard` carries no addressee, the
    /// same treatment `freq_hz` gets — so it reads as CQ until a structured frame
    /// says otherwise.
    pub calling: Option<String>,
    /// The CQ MODIFIER of the last frame, when that frame was a CQ: `DX`, `NA`, `POTA`,
    /// `TEST`, a zone number… `None` when the station is not calling CQ, or is calling an
    /// undirected one.
    ///
    /// Operator request 2026-08-21: the roster said only "CQ", so a CQ **DX** looked exactly
    /// like a general call. He clicked one from CONUS, then saw "CQ DX" over in Band Activity
    /// — a call that DX station will ignore, and one it is a little rude to answer. The
    /// parser has carried `dir` all along; nothing forwarded it.
    pub cq_dir: Option<String>,
    /// The kind of this station's LAST frame, by the same last-frame-wins rule as `calling`
    /// and `cq_dir`. Free-text attribution ([`mark_heard`](Roster::mark_heard)) is a frame
    /// too, and reads [`MsgKind::Other`], so a station known only that way no longer looks
    /// like a CQ. `None` only before any frame has been classified.
    ///
    /// Strictly it is the last frame the roster could PLACE: a frame with no sender is skipped
    /// whole, as it is for `calling`. Contest exchanges other than Field Day (RTTY Roundup
    /// `W9XYZ K2DEF 579 WI`, EU VHF `W9XYZ K2DEF 570123 IO91`, NA VHF `W9XYZ K2DEF R FN31`)
    /// parse as free text with no sender, so they leave this field at its older value — a
    /// station that sent `CQ TEST` keeps reading `cq` through those exchanges until its RR73.
    pub last_kind: Option<MsgKind>,
}

/// Roster of heard stations, keyed by callsign.
#[derive(Debug, Default)]
pub struct Roster {
    stations: HashMap<String, HeardStation>,
    /// The grid each station last SENT ON THE AIR this session (its CQ, its call to anyone, its
    /// beacon), keyed by callsign as decoded, with the UTC second it was heard. Unlike `stations`
    /// it survives [`Self::clear`]: a band or mode change moves the operator, not the station, so
    /// a station heard calling CQ on 20 m and worked with a bare report on 17 m still logs the
    /// grid it sent ([`Self::sent_grid`]). Bounded by [`SENT_GRIDS_CAP`].
    sent_grids: HashMap<String, (String, u64)>,
}

/// The most stations [`Roster::sent_grid`] remembers in one session: far more than a day on the
/// bands hears; past it a station not yet remembered is not added (one already is still updated).
pub const SENT_GRIDS_CAP: usize = 50_000;

/// ★ How far apart in time a grid a station sent and a contact with it may be for the contact to
/// take that grid as the station's own: 24 hours, which takes in the whole UTC day. Further apart,
/// a portable or roving station, or one that has moved, may well be somewhere else (operator
/// decision, 2026-10-27). Nexus is often left running for days, so a grid heard this session is
/// held to it too ([`Roster::sent_grid`]).
pub const SENT_GRID_MAX_AGE_SECS: u64 = 86_400;

/// Whether a grid heard at `heard` may be taken for a contact at `when` ([`SENT_GRID_MAX_AGE_SECS`]).
pub fn heard_near(heard: u64, when: u64) -> bool {
    heard.abs_diff(when) <= SENT_GRID_MAX_AGE_SECS
}

impl Roster {
    pub fn new() -> Self {
        Self::default()
    }

    /// Forget every heard station — a band QSY makes the old band's roster
    /// stale (those stations aren't on the new frequency). The grids they sent stay
    /// ([`Self::sent_grid`]).
    pub fn clear(&mut self) {
        self.stations.clear();
    }

    /// The grid `call` last sent on the air this session, if it sent one within
    /// [`SENT_GRID_MAX_AGE_SECS`] of `now_unix`: what a contact logged with no grid in the exchange
    /// takes, and counts as any logged grid (it is the station's own word, as the exchange's would
    /// be). An older one is the station's word about where it was then, not now.
    pub fn sent_grid(&self, call: &str, now_unix: u64) -> Option<&str> {
        self.sent_grid_heard(call)
            .filter(|(at, _)| heard_near(*at, now_unix))
            .map(|(_, g)| g)
    }

    /// The grid `call` last sent on the air this session, and the UTC second it was heard,
    /// however long ago.
    pub fn sent_grid_heard(&self, call: &str) -> Option<(u64, &str)> {
        self.sent_grids.get(call).map(|(g, at)| (*at, g.as_str()))
    }

    /// Update the roster from a decode heard at `slot`, now.
    pub fn observe(&mut self, d: &Decode, slot: u64) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |t| t.as_secs());
        self.observe_at(d, slot, now);
    }

    /// [`Self::observe`], heard at the UTC second `now_unix`.
    pub fn observe_at(&mut self, d: &Decode, slot: u64, now_unix: u64) {
        // #55/#101d: a WSPR spot is "CALL GRID DBM" — a different grammar entirely.
        // Through the FT8 parser the trailing dBm (typ. 23–47, inside the −50..=49
        // report range) reads as a signal report and the GRID lands in the sender
        // slot, so "TI4JWC EK70 30" filed a roster station called "EK70". The
        // recent-decodes feed has carried this special-case since #55; this ingest
        // was still guessing. WSPR rows parse by the WSPR field order, and a
        // beacon addresses nobody. #408: FST4W carries the same lines, and a Type 2
        // beacon (`KI4TWB/0 23`, a compound call) has no grid, where the second word
        // used to be filed as one.
        let (sender, grid, calling, cq_dir, kind) = if crate::beacon::is_beacon_mode(d.mode) {
            let Some(beacon) = crate::beacon::parse_report(&d.message) else {
                return;
            };
            (
                beacon.call.to_string(),
                beacon.grid.map(str::to_string),
                None,
                // A beacon addresses nobody, directs at nobody, and is no CQ to answer.
                None,
                MsgKind::Other,
            )
        } else {
            let m = Msg::parse(&d.message);
            let Some(sender) = m.sender() else { return };
            let grid = match &m {
                // A non-empty grid only — an i3=4 compound CQ/call carries none (empty), and
                // a roster grid of Some("") would be a phantom empty grid.
                Msg::Cq { grid, .. } | Msg::Grid { grid, .. } if !grid.is_empty() => {
                    Some(grid.clone())
                }
                _ => None,
            };
            // The modifier only when THIS frame is a CQ, so a station that stops calling
            // CQ DX and answers somebody clears it — the same last-frame-wins rule `calling`
            // follows below.
            let cq_dir = match &m {
                Msg::Cq { dir, .. } if !dir.is_empty() => Some(dir.clone()),
                _ => None,
            };
            (
                sender.to_string(),
                grid,
                m.addressee().map(str::to_string),
                cq_dir,
                MsgKind::of(&m),
            )
        };
        let entry = self
            .stations
            .entry(sender.clone())
            .or_insert_with(|| HeardStation {
                call: sender,
                grid: None,
                snr: d.snr,
                last_heard_slot: slot,
                heard_count: 0,
                mode: d.mode,
                freq_hz: None,
                calling: None,
                cq_dir: None,
                last_kind: None,
            });
        entry.snr = d.snr;
        entry.last_heard_slot = slot;
        entry.heard_count += 1;
        // Last frame wins, INCLUDING back to None: a station that finished its QSO and is
        // calling CQ again must stop showing the call it was working.
        entry.calling = calling;
        entry.cq_dir = cq_dir; // same rule, including back to None
        entry.last_kind = Some(kind); // same rule
        entry.mode = d.mode; // last-heard protocol wins (FT8→FT1 re-tags as Tempo)
        entry.freq_hz = Some(d.freq.round() as i32); // last heard HERE on the waterfall
        if let Some(g) = &grid {
            if self.sent_grids.len() < SENT_GRIDS_CAP || self.sent_grids.contains_key(&entry.call) {
                self.sent_grids
                    .insert(entry.call.clone(), (g.clone(), now_unix));
            }
        }
        if grid.is_some() {
            entry.grid = grid;
        }
    }

    /// Refresh presence for a station the inbox attributed from a FREE-TEXT or broadcast
    /// frame — content that carries no structured sender, so [`observe`](Self::observe)
    /// skipped it (`Msg::sender()` is `None` for `Msg::Other`). The inbox knows the sender by
    /// temporal association or a `DE <CALL>` prefix; calling this keeps the roster — which the
    /// store-and-forward release gate reads via [`is_active`](Self::is_active) — in step with
    /// the peer the operator actually sees in the conversation. Without it, replying to a peer
    /// heard only via chat/broadcast never releases (the "message stuck waiting" bug). No grid
    /// (free text carries none); keeps any grid already learned from a prior structured frame.
    pub fn mark_heard(&mut self, call: &str, slot: u64, snr: i32, mode: Option<ModeKind>) {
        let entry = self
            .stations
            .entry(call.to_string())
            .or_insert_with(|| HeardStation {
                call: call.to_string(),
                grid: None,
                snr,
                last_heard_slot: slot,
                heard_count: 0,
                mode,
                freq_hz: None,
                calling: None,
                cq_dir: None,
                last_kind: None,
            });
        entry.snr = snr;
        entry.last_heard_slot = slot;
        entry.heard_count += 1;
        entry.mode = mode;
        // No freq and no addressee: free text carries neither — keep both from the last
        // structured decode. Its KIND is known, though: this frame was free text, and a
        // station known only this way must not read as a CQ.
        entry.last_kind = Some(MsgKind::Other);
    }

    pub fn get(&self, call: &str) -> Option<&HeardStation> {
        self.stations.get(call)
    }

    /// True if `call` was heard within `window` slots of `now_slot`.
    pub fn is_active(&self, call: &str, now_slot: u64, window: u64) -> bool {
        self.stations
            .get(call)
            .is_some_and(|s| now_slot.saturating_sub(s.last_heard_slot) <= window)
    }

    /// Heard stations, most-recently-heard first.
    pub fn by_recent(&self) -> Vec<&HeardStation> {
        let mut v: Vec<&HeardStation> = self.stations.values().collect();
        v.sort_by(|a, b| b.last_heard_slot.cmp(&a.last_heard_slot));
        v
    }

    pub fn len(&self) -> usize {
        self.stations.len()
    }

    pub fn is_empty(&self) -> bool {
        self.stations.is_empty()
    }
}

/// Build a presence/beacon message (a CQ carrying my grid).
pub fn beacon(mycall: &str, grid: &str) -> Msg {
    Msg::Cq {
        de: mycall.to_string(),
        grid: grid.to_string(),
        dir: String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dec(msg: &str, snr: i32) -> Decode {
        Decode {
            message: msg.to_string(),
            sync: 1.0,
            snr,
            dt: 0.0,
            freq: 1500.0,
            nap: 0,
            qual: 1.0,
            rv: None,
            raw: None,
            unchecked: false,
            mode: None,
        }
    }

    #[test]
    fn records_and_retags_the_heard_mode() {
        // The roster tags each station with the protocol it was last heard on, so the UI
        // can show only Tempo (FT1) stations in the Tempo roster.
        let mut r = Roster::new();
        let mut d = dec("CQ W9XYZ EN37", -5);
        d.mode = Some(ModeKind::Ft8);
        r.observe(&d, 1);
        assert_eq!(r.get("W9XYZ").unwrap().mode, Some(ModeKind::Ft8));
        // Heard again on FT1 → re-tagged (last-heard protocol wins).
        let mut d2 = dec("CQ W9XYZ EN37", -5);
        d2.mode = Some(ModeKind::TempoFast);
        r.observe(&d2, 2);
        assert_eq!(r.get("W9XYZ").unwrap().mode, Some(ModeKind::TempoFast));
    }

    #[test]
    fn remembers_where_a_station_was_last_heard() {
        // The roster carries each station's last decode offset so a roster click can move
        // RX/TX onto them like a Band Activity double-click (the field report: clicking the
        // Call Roster didn't move the waterfall marks). Last decode wins — stations QSY.
        let mut r = Roster::new();
        let mut d = dec("CQ W9XYZ EN37", -5);
        d.freq = 1512.4;
        r.observe(&d, 1);
        assert_eq!(r.get("W9XYZ").unwrap().freq_hz, Some(1512));
        d.freq = 655.0;
        r.observe(&d, 2);
        assert_eq!(r.get("W9XYZ").unwrap().freq_hz, Some(655));
        // Free-text attribution carries no frequency — the structured offset stands.
        r.mark_heard("W9XYZ", 3, -7, None);
        assert_eq!(r.get("W9XYZ").unwrap().freq_hz, Some(655));
        // A station never heard structurally has no offset to claim.
        r.mark_heard("K2DEF", 3, -9, None);
        assert_eq!(r.get("K2DEF").unwrap().freq_hz, None);
    }

    #[test]
    fn records_who_a_station_is_calling() {
        // The roster's Calling column (GridTracker parity): who is this station working?
        // The addressee of its LAST structured frame, so it tracks the exchange; a CQ
        // addresses nobody, which the roster renders as "CQ".
        let mut r = Roster::new();
        r.observe(&dec("W9XYZ K2DEF FN31", -12), 1);
        assert_eq!(r.get("K2DEF").unwrap().calling.as_deref(), Some("W9XYZ"));
        // Still in the exchange — the report frame carries the same addressee.
        r.observe(&dec("W9XYZ K2DEF -07", -12), 2);
        assert_eq!(r.get("K2DEF").unwrap().calling.as_deref(), Some("W9XYZ"));
        // Done: back to CQ, so the old addressee must NOT linger.
        r.observe(&dec("CQ K2DEF FN31", -12), 4);
        assert_eq!(r.get("K2DEF").unwrap().calling, None);
        // Free-text attribution carries no addressee — it leaves the field alone.
        r.observe(&dec("W1ABC K2DEF RR73", -12), 5);
        r.mark_heard("K2DEF", 6, -9, None);
        assert_eq!(r.get("K2DEF").unwrap().calling.as_deref(), Some("W1ABC"));
    }

    /// The kind of the sender's frame, heard as its only frame.
    fn kind_of(msg: &str, sender: &str) -> Option<MsgKind> {
        let mut r = Roster::new();
        r.observe(&dec(msg, -10), 1);
        r.get(sender).unwrap().last_kind
    }

    #[test]
    fn a_cq_reads_cq() {
        assert_eq!(kind_of("CQ K2DEF FN31", "K2DEF"), Some(MsgKind::Cq));
        assert_eq!(kind_of("CQ DX K2DEF FN31", "K2DEF"), Some(MsgKind::Cq));
        assert_eq!(kind_of("CQ POTA K2DEF FN31", "K2DEF"), Some(MsgKind::Cq));
    }

    #[test]
    fn a_grid_answer_reads_call() {
        assert_eq!(kind_of("W9XYZ K2DEF FN31", "K2DEF"), Some(MsgKind::Call));
    }

    #[test]
    fn a_report_with_or_without_r_reads_report() {
        assert_eq!(kind_of("W9XYZ K2DEF -07", "K2DEF"), Some(MsgKind::Report));
        assert_eq!(kind_of("W9XYZ K2DEF R-07", "K2DEF"), Some(MsgKind::Report));
        assert_eq!(kind_of("W9XYZ K2DEF +12", "K2DEF"), Some(MsgKind::Report));
    }

    #[test]
    fn rrr_reads_roger() {
        assert_eq!(kind_of("W9XYZ K2DEF RRR", "K2DEF"), Some(MsgKind::Roger));
    }

    #[test]
    fn rr73_and_73_read_signoff() {
        assert_eq!(kind_of("W9XYZ K2DEF RR73", "K2DEF"), Some(MsgKind::Signoff));
        assert_eq!(kind_of("W9XYZ K2DEF 73", "K2DEF"), Some(MsgKind::Signoff));
    }

    /// `signoff` must mean exactly what the parser's `is_signoff` means (RR73 and 73 end a
    /// QSO, RRR does not), or the roster and Band Activity would disagree about who has
    /// finished. The corpus covers every `Msg` variant: the exhaustive match below stops
    /// compiling when a variant is added, and the final assert fails if one has no example.
    #[test]
    fn signoff_agrees_with_the_parsers_is_signoff() {
        let corpus = [
            "CQ K2DEF FN31",
            "CQ DX K2DEF FN31",
            "CQ TEST K2DEF FN31",
            "W9XYZ K2DEF FN31",
            "W9XYZ K2DEF -07",
            "W9XYZ K2DEF R-07",
            "W9XYZ K2DEF RRR",
            "W9XYZ K2DEF RR73",
            "W9XYZ K2DEF 73",
            "W9XYZ K2DEF 3A WI",
            "W9XYZ K2DEF R 3A WI",
            "W9XYZ K2DEF 579 WI",
            "W9XYZ K2DEF 570123 IO91",
            "W9XYZ K2DEF R FN31",
            "HPE CUAGN 73",
            "TNX FER QSO",
        ];
        let mut seen = [false; 9];
        for text in corpus {
            let m = Msg::parse(text);
            seen[match m {
                Msg::Cq { .. } => 0,
                Msg::Grid { .. } => 1,
                Msg::Report { .. } => 2,
                Msg::RReport { .. } => 3,
                Msg::Rr73 { .. } => 4,
                Msg::Rrr { .. } => 5,
                Msg::Bye73 { .. } => 6,
                Msg::FieldDay { .. } => 7,
                Msg::Other(_) => 8,
            }] = true;
            assert_eq!(
                MsgKind::of(&m) == MsgKind::Signoff,
                m.is_signoff(),
                "{text:?} parsed as {m:?}"
            );
        }
        assert!(
            seen.iter().all(|&s| s),
            "every Msg variant needs an example: {seen:?}"
        );
    }

    /// The `last_kind` doc's honest limit: contest exchanges other than Field Day carry no
    /// sender the roster can place, so they leave the older kind standing.
    #[test]
    fn a_non_field_day_contest_exchange_leaves_the_kind_alone() {
        for exch in [
            "W9XYZ K2DEF 579 WI",
            "W9XYZ K2DEF 570123 IO91",
            "W9XYZ K2DEF R FN31",
        ] {
            let mut r = Roster::new();
            r.observe(&dec("CQ TEST K2DEF FN31", -12), 1);
            r.observe(&dec(exch, -12), 2);
            let s = r.get("K2DEF").unwrap();
            assert_eq!(s.last_kind, Some(MsgKind::Cq), "{exch}");
            assert_eq!(s.last_heard_slot, 1, "{exch}: the frame was skipped whole");
        }
    }

    #[test]
    fn free_text_attribution_reads_other() {
        let mut r = Roster::new();
        r.mark_heard("K2DEF", 1, -9, None);
        let s = r.get("K2DEF").unwrap();
        assert_eq!(
            s.calling, None,
            "premise: no addressee, which reads as CQ alone"
        );
        assert_eq!(s.last_kind, Some(MsgKind::Other), "not a CQ");
    }

    #[test]
    fn the_kind_follows_the_last_frame() {
        let mut r = Roster::new();
        r.observe(&dec("CQ K2DEF FN31", -12), 1);
        r.observe(&dec("W9XYZ K2DEF -07", -12), 2);
        assert_eq!(r.get("K2DEF").unwrap().last_kind, Some(MsgKind::Report));
        r.observe(&dec("W9XYZ K2DEF 73", -12), 3);
        assert_eq!(r.get("K2DEF").unwrap().last_kind, Some(MsgKind::Signoff));
        r.observe(&dec("CQ K2DEF FN31", -12), 4);
        assert_eq!(r.get("K2DEF").unwrap().last_kind, Some(MsgKind::Cq));
        // A free-text frame after a structured one is the last frame too.
        r.mark_heard("K2DEF", 5, -9, None);
        assert_eq!(r.get("K2DEF").unwrap().last_kind, Some(MsgKind::Other));
    }

    #[test]
    fn tracks_senders_and_grids() {
        let mut r = Roster::new();
        r.observe(&dec("CQ W9XYZ EN37", -5), 0);
        r.observe(&dec("W9XYZ K2DEF FN31", -12), 1);
        r.observe(&dec("CQ W9XYZ EN37", -3), 4); // heard again, newer + stronger

        assert_eq!(r.len(), 2);
        let w = r.get("W9XYZ").unwrap();
        assert_eq!(w.grid.as_deref(), Some("EN37"));
        assert_eq!(w.snr, -3);
        assert_eq!(w.last_heard_slot, 4);
        assert_eq!(w.heard_count, 2);
        assert_eq!(r.get("K2DEF").unwrap().grid.as_deref(), Some("FN31"));

        // Most-recent first.
        assert_eq!(r.by_recent()[0].call, "W9XYZ");
        assert!(r.is_active("K2DEF", 4, 10));
        assert!(!r.is_active("K2DEF", 100, 10));
    }

    /// The grid a station sent survives the roster's clear (a band or mode change), and the last
    /// one it sent wins; a frame with no grid takes none away.
    #[test]
    fn the_grid_a_station_sent_survives_a_clear() {
        const NOW: u64 = 1_767_268_800;
        let mut r = Roster::new();
        r.observe_at(&dec("CQ K2DEF FN31", -12), 1, NOW);
        r.observe_at(&dec("W9XYZ K2DEF -07", -12), 2, NOW);
        r.clear();
        assert!(r.get("K2DEF").is_none(), "premise: cleared");
        assert_eq!(r.sent_grid("K2DEF", NOW), Some("FN31"));
        r.observe_at(&dec("W9XYZ K2DEF FN32", -12), 3, NOW + 60);
        assert_eq!(
            r.sent_grid("K2DEF", NOW + 60),
            Some("FN32"),
            "its call to anyone"
        );
        assert_eq!(r.sent_grid("W9XYZ", NOW), None);
    }

    /// ★ A grid a station sent is its word for 24 hours: a session left running for days does not
    /// give a contact made days later the grid it sent then (operator decision, 2026-10-27).
    #[test]
    fn the_grid_a_station_sent_holds_for_a_day() {
        const NOW: u64 = 1_767_268_800;
        let mut r = Roster::new();
        r.observe_at(&dec("CQ K2DEF FN31", -12), 1, NOW);
        assert_eq!(
            r.sent_grid("K2DEF", NOW + SENT_GRID_MAX_AGE_SECS),
            Some("FN31")
        );
        assert_eq!(r.sent_grid("K2DEF", NOW + SENT_GRID_MAX_AGE_SECS + 1), None);
        assert_eq!(r.sent_grid("K2DEF", NOW + 3 * 86_400), None, "days later");
        assert_eq!(
            r.sent_grid_heard("K2DEF"),
            Some((NOW, "FN31")),
            "still known, with when"
        );
    }
}
