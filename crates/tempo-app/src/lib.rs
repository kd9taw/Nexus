//! Tempo application logic — the UI-facing layer that wraps [`tempo_core`].
//!
//! [`AppState`] owns the operator's identity, an [`inbox::Inbox`] (roster +
//! attributed inbound chat), a [`store::StoreForward`] queue for outbound
//! directed messages, per-peer [`dto::Conversation`] threads, and the current
//! [`dto::RadioStatus`] / [`dto::LinkState`]. Its public methods are the command
//! surface a Tauri shell (or a test harness) drives; they return serializable
//! [`dto`] types so the frontend renders directly from them.
//!
//! This crate is deliberately **pure logic**: no Tauri, no audio devices, no
//! threads. A real engine pumps decoded [`tempo_fast::Decode`]s in via [`AppState::observe`]
//! and reads [`AppState::snapshot`] out; here those edges are exercised by unit
//! tests over synthetic decodes.

pub mod adaptive;
pub mod alltxt;
pub mod bandplan;
pub mod call_history;
pub mod callbook_update;
pub mod clocksync;
pub mod club_firewall;
pub mod club_journal;
pub mod clubclock;
pub mod connect_web;
pub mod contest_table;
pub mod custom_contests;
pub mod decode_load;
pub mod dto;
pub mod dualrx;
pub mod engine;
pub mod fd_scoreboard;
pub mod fdbridge;
pub mod fdevent;
pub mod freedv;
pub mod freedv_native;
pub mod held_contacts;
pub mod keyboard;
pub mod log_intake;
pub mod logcopy;
pub mod logexport;
pub mod logfill;
pub mod loghistory;
pub mod logstore;
pub mod logtools;
pub mod logwrite;
pub mod mic;
pub mod needed_alert;
pub mod osn;
pub mod osn_card;
pub mod osn_figures;
pub mod osn_heard;
pub mod osn_outbox;
pub mod osn_outcome;
pub mod pota_exports;
pub mod presence;
pub mod privileges;
pub mod radio_claim;
pub mod remote_control;
pub mod remote_monitor;
pub mod rig_modes;
pub mod scp;
pub mod screen_probe;
pub mod serial_port;
pub mod sharelog;
pub mod sstv_gallery;
#[cfg(test)]
mod stage1_tests;
pub mod station;
#[cfg(any(test, feature = "test-util"))]
pub mod test_ports;
#[cfg(any(test, feature = "test-util"))]
pub mod test_util;
pub mod update;
pub mod upload_start;
pub mod watchlist;
pub mod window_geometry;
pub mod winlink;

use std::collections::HashMap;

use modes::Decode;
use tempo_core::inbox::{ChatMessage as CoreChatMessage, Inbox};
use tempo_core::roster::HeardStation;
use tempo_core::store::StoreForward;

use dto::{
    AppSnapshot, ChatMessage, Conversation, LinkState, OpMode, Presence, RadioStatus, Station, Tier,
};

pub mod settings;

/// Seconds within which a station counts as [`Presence::Active`]. WALL CLOCK, not
/// slots: these were slot counts (4 and 16) sized for FT8's 15 s period, which read
/// as 60 s / 240 s — and then FT2's 3.75 s slots aged the whole roster 4× too fast
/// (Active ≤ 15 s, gone in a minute; on-air report 2026-08-16). The presence a human
/// reads is about time, so the windows are seconds and each tier converts.
const ACTIVE_WINDOW_SECS: f32 = 60.0;
/// Seconds within which (past the active window) a station counts as [`Presence::Idle`].
const IDLE_WINDOW_SECS: f32 = 240.0;

/// Max store-and-forward send attempts before a message is purged (so a message to a
/// station that never rogers doesn't resend forever — the resend-loop backstop).
const MAX_SEND_ATTEMPTS: u32 = 8;

/// Conversation caps — bound both the IN-MEMORY hot state and the on-disk file so an
/// always-on station can't grow without limit. The in-memory threads are deep-cloned in
/// full on every ~300 ms snapshot poll, so the hot path needs the same bound the
/// persistence path has always had: at most [`MAX_THREAD_MSGS`] messages per thread (keep
/// the most-recent tail) and at most [`MAX_THREADS`] directed threads (most-recently-active
/// win). Shared so what's in memory is exactly what gets persisted (see
/// [`AppState::bound_conversations`] / [`AppState::export_conversations`]).
const MAX_THREAD_MSGS: usize = 200;
const MAX_THREADS: usize = 200;

/// If `msg` is a directed roger (RR73 / RRR) addressed to `mycall`, return the SENDER's
/// call — a delivery ACK for a message we queued to them (Tempo-to-Tempo chat).
fn ack_sender_for(msg: &str, mycall: &str) -> Option<String> {
    use tempo_core::message::{same_call, Msg};
    let (to, de) = match Msg::parse(msg) {
        Msg::Rr73 { to, de } | Msg::Rrr { to, de } => (to, de),
        _ => return None,
    };
    if !de.is_empty() && same_call(&to, mycall) {
        Some(de.to_uppercase())
    } else {
        None
    }
}

/// The whole application's mutable state, owned by the shell on one thread.
pub struct AppState {
    mycall: String,
    mygrid: String,
    /// Roster + inbound-attribution engine.
    inbox: Inbox,
    /// Outbound directed-message queue (presence-gated store-and-forward).
    store: StoreForward,
    /// Per-peer conversation threads, keyed by peer callsign.
    conversations: HashMap<String, Conversation>,
    /// Monotonic slot counter — the latest slot observed/sent.
    slot: u64,
    /// The peer the operator currently has selected, if any.
    active_peer: Option<String>,
    /// Current radio / slot status.
    radio: RadioStatus,
    /// Current link state (updated from the strongest decode each slot).
    link: LinkState,
    /// Number of inbound messages already drained from the inbox into threads.
    drained: usize,
    /// ACKs we owe: each directed-to-me message we fully received, as `(sender, chunk-id,
    /// incurred-slot)`. The engine drains this each poll and sends one id-bearing
    /// `"<sender> <me> RR73 <id>"` per entry (dropping any past their TTL so ACKs banked
    /// while TX was off don't flush as a stale burst). Re-incurred on a heard resend, so a
    /// lost ACK recovers; the id lets the sender confirm exactly that message.
    pending_acks: Vec<(String, char, u64)>,
    /// Implicit-ACK enabled (Settings `chat_implicit_ack`, default on): a peer's completed
    /// directed message to us confirms our in-flight messages to them (stops resends).
    implicit_ack: bool,
}

impl AppState {
    /// Build a fresh state for an operator.
    /// Update the displayed grid (UDP Location / GPS feeders) without
    /// rebuilding the whole app state.
    pub fn set_mygrid(&mut self, grid: &str) {
        self.mygrid = grid.to_uppercase();
    }

    /// Rebind the operator identity (callsign + grid) IN PLACE, preserving
    /// conversation history, the roster, the slot counter, and the active peer.
    /// Used when the operator edits their call/grid in Settings — a typo fix or a
    /// grid update must NOT blank the chat or the `*` band feed (contrast
    /// [`AppState::new`], which starts fresh). Future decodes attribute against the
    /// new call; already-threaded messages keep their historical directed-to-me flag
    /// (correct — they were/weren't addressed to who you were at the time).
    pub fn set_identity(&mut self, mycall: &str, mygrid: &str) {
        self.mycall = mycall.to_string();
        self.mygrid = mygrid.to_string();
        self.inbox.mycall = mycall.to_string();
        self.store.set_identity(mycall, mygrid);
    }

    /// Toggle implicit-ACK (Settings `chat_implicit_ack`).
    pub fn set_implicit_ack(&mut self, on: bool) {
        self.implicit_ack = on;
    }

    /// Forget the heard-stations roster (band QSY: the old band's stations aren't
    /// on the new frequency). Conversations, the inbox threads, the `*` band feed,
    /// and the active peer are all preserved — only presence resets.
    pub fn clear_stations(&mut self) {
        self.inbox.roster.clear();
    }

    /// Delete a conversation thread — drops it from the in-memory thread map, cancels any
    /// still-queued outbound messages for that peer, and clears the active peer if it was
    /// selected. A deliberate operator action (the recents-list ✕).
    ///
    /// Dropping the store-and-forward entries is the part that matters ON THE AIR: without
    /// it, deleting a thread left the radio transmitting its queued messages for up to
    /// [`MAX_SEND_ATTEMPTS`] releases, and a message to a never-heard peer (`attempts == 0`,
    /// which `purge` never collects) would have queued indefinitely.
    ///
    /// The thread is not suppressed: the `*` band feed re-creates on the next broadcast, and
    /// a directed peer re-creates if that station transmits to us again. That is intended —
    /// this deletes history, it does not block a station.
    ///
    /// (Wire name kept as `archive_conversation` across the Tauri/TS boundary; renaming it
    /// would touch six files for zero behavior change.)
    pub fn archive_conversation(&mut self, peer: &str) {
        self.conversations.remove(peer);
        self.store.drop_for(peer);
        if self.active_peer.as_deref() == Some(peer) {
            self.active_peer = None;
        }
    }

    /// Snapshot the conversation threads for on-disk persistence — BOUNDED two ways
    /// so the file can't grow without limit on an always-on station: at most
    /// [`MAX_THREAD_MSGS`] messages per thread, and at most [`MAX_THREADS`] directed
    /// threads (the most-recently-active win) plus the `*` band feed. The in-memory
    /// state is already held to these same caps by [`AppState::bound_conversations`],
    /// so this is a stable projection. Pairs with [`AppState::load_conversations`].
    pub fn export_conversations(&self) -> Vec<Conversation> {
        let trim = |c: &Conversation| {
            let start = c.messages.len().saturating_sub(MAX_THREAD_MSGS);
            Conversation {
                peer: c.peer.clone(),
                messages: c.messages[start..].to_vec(),
            }
        };
        let mut out: Vec<Conversation> = Vec::new();
        // Always keep the band feed.
        if let Some(band) = self.conversations.get("*") {
            out.push(trim(band));
        }
        // Then the most-recently-active directed threads (by last-message slot), capped.
        let mut directed: Vec<&Conversation> = self
            .conversations
            .values()
            .filter(|c| c.peer != "*")
            .collect();
        directed.sort_by_key(|c| std::cmp::Reverse(c.messages.last().map(|m| m.slot).unwrap_or(0)));
        out.extend(directed.into_iter().take(MAX_THREADS).map(trim));
        out
    }

    /// Restore persisted conversation threads at startup (the in-memory map is empty
    /// then), so chat history survives an app restart. Keyed by peer.
    pub fn load_conversations(&mut self, convs: Vec<Conversation>) {
        for mut c in convs {
            // Drop PHANTOM threads persisted before the FT1 gate above: a directed
            // conversation whose messages are ALL inbound and explicitly tagged with a
            // non-FT1 tier (folded FT8/FT4 QSO fragments — never a real chat). Keep the
            // `*` band feed and any thread with operator participation (an outbound
            // message) or a genuine FT1 message, so a real unanswered inbound chat
            // survives. An untagged message (`tier: None`, written before ChatMessage
            // carried a tier) is KEPT — we can't prove it was a decode leak, and dropping
            // a real old chat is the worse error. This cleans an operator's existing
            // conversations.json of the leaked decode "chats" on next launch.
            let phantom = c.peer != "*"
                && !c.messages.is_empty()
                && c.messages
                    .iter()
                    .all(|m| !m.outbound && matches!(m.tier, Some(t) if t != Tier::TempoFast));
            if phantom {
                continue;
            }
            // The store-and-forward queue IS persisted now (pending_msgs.json journal;
            // restore it BEFORE conversations). A held bubble stays HELD when its message
            // really is still queued — it will transmit when the peer is next heard, which
            // is the whole point of store-and-forward. Only a bubble whose message is NOT
            // in the restored queue (pre-journal sessions, a missing/corrupt journal) is
            // marked ABANDONED, so it can never render as a false "Sent". Messages already
            // on the air (`stored == false`) are untouched: those genuinely were sent.
            for m in &mut c.messages {
                if m.stored && !self.store.has_pending(&c.peer, &m.text) {
                    m.stored = false;
                    m.abandoned = true;
                }
            }
            self.conversations.insert(c.peer.clone(), c);
        }
    }

    pub fn new(mycall: &str, mygrid: &str) -> Self {
        Self {
            mycall: mycall.to_string(),
            mygrid: mygrid.to_string(),
            inbox: Inbox::new(mycall),
            store: StoreForward::new(mycall, mygrid),
            conversations: HashMap::new(),
            slot: 0,
            active_peer: None,
            radio: RadioStatus {
                rig_confirmed: false,
                flex_dax_tx: false,
                flex_radio_has_mic: false,
                flex_tune: None,
                flex_tune_refused: false,
                tune_tone_refused: false,
                ptt_vox: false,
                tune_over_refused: false,
                tune_left_at_pct: None,
                tune_power_not_settable: false,
                no_power_out: false,
                no_power_menu: None,
                atu_carrier_refused_mhz: None,
                flex_atu: None,
                flex_atu_refused: false,
                flex_meter_stream: false,
                swr_stop_unread: false,
                rated_watts: 100,
                dial_mhz: 14.074, // FT8 20m (default mode)
                band: "20m".to_string(),
                sideband: "USB".to_string(),
                operating_mode: "digital".to_string(),
                // The engine fills it from the Keyboard section's modem every snapshot.
                keyboard_mode: String::new(),
                // …and this one from the mode it commands in Phone.
                phone_mode: String::new(),
                held_log_mode: String::new(),
                sat_section_mode: false,
                sstv: false,
                rig_keyed: false,
                hrd_link_up: None,
                hrd_queued: 0,
                adif_tcp_link_up: None,
                adif_tcp_queued: 0,
                amp: None,
                // The engine builds these from its receiver model on every snapshot.
                receivers: None,
                transmitting: false,
                // Nobody holds the transmitter at construction — the engine recomputes this
                // from `tx_owner()` every snapshot.
                tx_busy_reason: None,
                stream_mic: None,
                stream_mic_ended: None,
                // The engine recomputes this from `ptt_refusal()` every snapshot.
                ptt_refusal: None,
                tx_hold: None,
                voice_playing: false,
                slot: 0,
                next_slot_ms: 0,
                // Optimistic until the engine has seen decodes to judge from
                // (the engine recomputes this from recent DT each snapshot).
                time_sync_ok: true,
                rf_power: None,     // engine fills from command/read-back
                mic_gain: None,     // engine fills from command/read-back
                af_gain: None,      // engine fills from command/read-back
                rf_gain: None,      // engine fills from command/read-back
                squelch: None,      // engine fills from command/read-back
                monitor: None,      // engine fills from the CAT MON func poll
                monitor_gain: None, // engine fills from command/read-back
                att_db: None,       // engine fills from the CAT ATT read-back
                preamp_db: None,    // engine fills from the CAT PREAMP read-back
                att_steps_db: None, // engine fills from the radio's own \dump_state
                preamp_steps_db: None,
                nr_level: None,  // engine fills from CAT NR-level read-back
                agc: None,       // engine fills from CAT AGC read-back
                smeter_db: None, // engine fills from CAT STRENGTH read-back
                tx_swr: None,    // engine fills from the keyed-only TX-meter poll
                tx_alc: None,
                tx_alc_zone: None,
                tx_po_w: None,
                tx_po_derived: false,
                tx_comp_db: None,
                pa_temp_c: None,
                pa_temp_meter: None,
                tx_bw_steps: Vec::new(),
                tx_bw: None,
                tx_proc_switch: false,
                swr_scale_verified: false,
                rig_mode: None, // engine fills from CAT mode read-back (display-only)
                sideband_override: None, // engine fills from the cockpit mode picker (transient)
                phone_seg_lo: None, // engine fills from license privileges for the current band
                phone_seg_hi: None,
                nb: None, // engine fills from the CAT func probe + read-back
                nr: None,
                notch: None,
                comp: None,
                vox: None,
                manual_notch: None,
                comp_level: None,
                notch_freq_hz: None,
                atu: None, // engine fills from the CAT TUNER probe (None = no ATU on this rig)
                atu_start_tune_unsupported: false, // …and with it, whether it can be STARTED
                atu_switch_out: false, // …and whether it can be switched out
                filter_width_hz: None, // engine fills from the CAT `m` passband read-back
                if_shift_hz: None, // engine fills from the CAT `l IF` read
                if_shift_range: None, // and the radio's own capability list
                notch_pos: None, // engine fills on a radio that reports one
                contour: None, // the engine fills it on a radio that declared one
                rit_hz: 0,
                xit_hz: 0,
                xit_unsupported: false, // engine fills from the active radio's model
                active_vfo: String::new(), // engine fills ("A"/"B")
                receiver: None,         // engine fills
                receiver_moved_tick: 0, // engine fills
                receiver_unsaid_tick: 0, // engine fills
                split_dropped_tick: 0,  // engine fills
                sat_pick_refused_tick: 0, // engine fills
                sat_pick_refused: None, // engine fills
                rx_level: 0.0,
                tx_level: 0.9,
                tx_enabled: true,
                tx_allowed: true,
                tx_refusal: None,
                tx_emission_mhz: None,
                repeater_not_taken: None,
                phone_usb_only: false,
                phone_mode_refused: false,
                tx_other_dial: None,
                tx_locked_on_memory: false,
                tx_vfo_b_unconfirmed: false,
                tx_vfo_a_unconfirmed: false,
                tx_split_unconfirmed: false,
                tx_sat_receive_only: false,
                tx_sat_uplink_missing: false,
                tx_sat_uplink_refused: false,
                tx_xit_remembered: false,
                data_mode_refusal: None,
                tx_lock_reason: None,
                fm_channel: false,
                tuning: false,
                tx_watchdog: false,
                slot_key_refused: None,
                slot_unkey_failed: None,
                slot_audio_lost: None,
                companion_not_opened: None,
                slot_over_dropped: None,
                ptt_refused: None,
                ptt_dropped: None,
                pc_mic_ended: None,
                voice_dropped: None,
                atu_failed: None,
                decode_depth: 3,
                msk144_ftol_hz: 50,
                eme_decode: None,
                moon_steer: None,
                qso_recording: false,
                cat_ok: None,
                cat_detail: String::new(),
                rx_ranges_mhz: Vec::new(),
                refused_dial_mhz: None,
                refused_agc: None,
                cw_keyer: "cat".to_string(),
                cw_wpm: 25,
                split_tx_mhz: None,
                split_waiting: None,
                split_uplink_steered: false,
                vfo_b: None,
                audio_error: None,
                audio_error_kind: None,
                cat_share_error: None,
                cat_share_port: None,
                tci_server: None,
                scope_error: None,
                scope_span_refused: None,
                scope_mode_code: None,
                scope_fix_start_mhz: None,
                scope_rate: None,
                radio_config_warning: None,
                tx_power_zero: false,
                recording_warning: None,
                tx_even: true,
                tx_cycle_auto: true,
                tr_period_secs: 0.0,
                beacon: false,
                rx_offset_hz: 1500.0,
                tx_offset_hz: 1500.0,
                rtty_mark_offset_hz: None,
                hold_tx_freq: false,
                skip_tx1: false,
                clock_offset_ms: None,
                clock_age_secs: None,
                clock_servers: None,
                clock_gross_ms: None,
                clock_owner_note: String::new(),
                clock_repair_available: false,
                clock_repair_tx_held: false,
                tx_on_held: false,
                source: crate::dto::SourceKind::Native,
                source_label: String::new(),
            },
            link: LinkState {
                // Default to FT8 on startup — the mode the overwhelming majority of
                // operators use. (Tier is runtime state, not persisted, so every
                // launch starts on FT8.)
                tier: Tier::Ft8,
                period_secs: 15.0,
                snr_db: 0.0,
                dt_sec: 0.0,
                freq_hz: 0.0,
                rv: -1,
                state: "idle".to_string(),
                quality: 0.0,
            },
            drained: 0,
            pending_acks: Vec::new(),
            implicit_ack: true,
        }
    }

    /// Get a mutable handle to the conversation with `peer`, creating it empty
    /// if it does not yet exist.
    fn conversation_mut(&mut self, peer: &str) -> &mut Conversation {
        self.conversations
            .entry(peer.to_string())
            .or_insert_with(|| Conversation {
                peer: peer.to_string(),
                messages: Vec::new(),
            })
    }

    // ----- command surface ------------------------------------------------

    /// Queue a directed free-text message to `peer` and append it to that peer's
    /// conversation as an outbound [`dto::ChatMessage`]. The store-and-forward
    /// queue releases it on air once the peer is heard present. Returns its id in the queue.
    pub fn send_message(&mut self, peer: &str, text: &str) -> char {
        let ack_id = self.store.queue(peer, text, self.slot);
        let msg = ChatMessage {
            from: Some(self.mycall.clone()),
            to: Some(peer.to_string()),
            text: text.to_string(),
            slot: self.slot,
            directed_to_me: false,
            outbound: true,
            snr: None,
            freq_hz: None,
            dt_sec: None,
            tier: Some(self.link.tier),
            incomplete: None,
            delivered: false, // flips true when the recipient's id-bearing ACK arrives
            attempts: 0,      // bumped per release ("sending k/N")
            confirmed: false,
            no_ack: false,        // terminal after chat_max_cycles unacknowledged
            ack_id: Some(ack_id), // confirm THIS message by its store chunk-id
            stored: true,         // HELD until the peer is heard and the queue releases it
            abandoned: false,
        };
        self.conversation_mut(peer).messages.push(msg);
        ack_id
    }

    /// Drop the message `id` to `peer` from the store-and-forward queue while it is still to be
    /// sent or acknowledged, and mark its bubble abandoned, so it never keys again and the
    /// operator can send it again. Whether it was dropped: one already delivered, or given up
    /// on, is left as it is.
    pub fn abandon_queued(&mut self, peer: &str, id: char) -> bool {
        if !self.store.drop_one(peer, id) {
            return false;
        }
        if let Some(m) = self.conversations.get_mut(peer).and_then(|c| {
            c.messages
                .iter_mut()
                .find(|m| m.outbound && m.ack_id == Some(id))
        }) {
            m.stored = false;
            m.abandoned = true;
        }
        true
    }

    /// Echo an outbound open broadcast into the band-activity feed (the
    /// conversation keyed `*`, where inbound broadcasts also land). The text is
    /// the human body (without the `DE <MYCALL>` wire prefix).
    pub fn note_broadcast(&mut self, text: &str) {
        let mycall = self.mycall.clone();
        let tier = self.link.tier;
        let slot = self.slot;
        let msg = ChatMessage {
            from: Some(mycall),
            to: None,
            text: text.to_string(),
            slot,
            directed_to_me: false,
            outbound: true,
            snr: None,
            freq_hz: None,
            dt_sec: None,
            tier: Some(tier),
            incomplete: None,
            delivered: false, // broadcasts have no per-recipient ACK
            attempts: 0,
            confirmed: false,
            no_ack: false,
            ack_id: None,
            stored: false, // broadcasts go out directly, never via the store queue
            abandoned: false,
        };
        self.conversation_mut("*").messages.push(msg);
    }

    /// Select the peer whose conversation the UI is focused on. Creates the
    /// thread if it does not exist yet so the UI has somewhere to render.
    pub fn select_peer(&mut self, peer: &str) {
        self.conversation_mut(peer);
        self.active_peer = Some(peer.to_string());
    }

    /// Clear the active peer (deselect) — the UI's null selection must round-trip
    /// so backend consumers of `active_peer` never act on a stale one.
    pub fn clear_peer(&mut self) {
        self.active_peer = None;
    }

    /// Switch the link/messaging tier (FT1 / FT8 / FT4 / DX1).
    ///
    /// All tiers are now live: FT1/FT8/FT4 decode+encode natively through the
    /// `modes` pipeline (see [`Tier::mode_kind`]); DX1 uses FT1's robust
    /// non-coherent path. The engine ([`crate::engine::Engine::set_tier`]) also
    /// swaps its active signal source and resizes the slot clock / capture window
    /// to match the selected mode.
    pub fn set_tier(&mut self, tier: Tier) {
        self.link.tier = tier;
    }

    /// The active link tier (selects which waveform the engine modulates/decodes).
    pub fn tier(&self) -> Tier {
        self.link.tier
    }

    // ----- engine-facing surface (driven by the live TX/RX engine) --------

    /// A presence/beacon message ("CQ MYCALL MYGRID").
    pub fn beacon_text(&self) -> String {
        format!("CQ {} {}", self.mycall, self.mygrid)
    }

    /// On-air text frames the store-and-forward queue wants to send now: for any
    /// undelivered message whose recipient is present (heard within `window`) and
    /// out of `backoff`, the identify frame + free-text chunks. Marks attempts.
    /// Frames to transmit now PLUS the logical bodies of any messages released for the
    /// FIRST time this call — the engine records one own-TX band-activity row per released
    /// message (so a store-and-forward message shows when it actually goes on the air, not
    /// at compose time, and not once per resend).
    pub fn due_frames(
        &mut self,
        slot: u64,
        window: u64,
        backoff: u64,
        max_attempts: u32,
    ) -> (Vec<String>, Vec<String>) {
        // `self.store` and `self.inbox.roster` are disjoint fields, so this
        // mutable/immutable split borrow is sound.
        let mut frames = Vec::new();
        let mut bodies = Vec::new();
        // A `Some(body)` is the message's FIRST release — it just went on the air, so the
        // held bubble stops saying "waiting". Collected here and applied AFTER the loop:
        // calling a `&mut self` helper inside would break the split borrow above.
        let mut released_to = Vec::new();
        let mut released_attempts = Vec::new();
        for r in self
            .store
            .due(&self.inbox.roster, slot, window, backoff, max_attempts)
        {
            if let Some(b) = r.body {
                bodies.push(b);
                released_to.push(r.to.clone());
            }
            released_attempts.push((r.to, r.id, r.attempts));
            frames.extend(r.frames);
        }
        for peer in released_to {
            self.mark_conversation_on_air(&peer);
        }
        // Stamp each released bubble's cycle count (exact ack_id match — "sending k/N").
        for (peer, id, attempts) in released_attempts {
            self.mark_conversation_attempts(&peer, id, attempts);
        }
        // Messages that just exhausted their budget go terminal: stamp the bubble
        // "no-ack" (exact id match). The store entry stays briefly ACK-matchable so a
        // late RR73 can still flip it to Delivered; purge_stale (ACK-in path) bounds it.
        for (peer, id) in self.store.take_no_acks(max_attempts) {
            self.mark_conversation_no_ack(&peer, id);
        }
        (frames, bodies)
    }

    /// One-click RESEND of a no-ack / abandoned outbound bubble: re-queue the same text
    /// through store-and-forward with a FRESH cycle budget and re-point the SAME bubble at
    /// the new queue entry (new ack_id; attempts/flags reset) — no re-typing, no duplicate
    /// bubble. Returns its new id in the queue, or `None` if no matching outbound bubble exists.
    pub fn resend_message(&mut self, peer: &str, ack_id: Option<char>) -> Option<char> {
        let peer_up = peer.to_uppercase();
        let slot = self.slot;
        let conv = self.conversations.get_mut(&peer_up)?;
        // Match by exact id when given; else the newest terminal (no-ack/abandoned) bubble.
        let m = conv.messages.iter_mut().rev().find(|m| {
            m.outbound
                && match ack_id {
                    Some(id) => m.ack_id == Some(id),
                    None => m.no_ack || m.abandoned,
                }
        })?;
        let text = m.text.clone();
        let new_id = self.store.queue(&peer_up, &text, slot);
        m.ack_id = Some(new_id);
        m.attempts = 0;
        m.no_ack = false;
        m.confirmed = false;
        m.delivered = false;
        m.abandoned = false;
        m.stored = true; // held until the peer is heard, exactly like a fresh send
        Some(new_id)
    }

    /// Stamp a released outbound bubble's transmit-cycle count (exact ack-id match).
    fn mark_conversation_attempts(&mut self, peer: &str, id: char, attempts: u32) {
        if let Some(conv) = self.conversations.get_mut(peer) {
            if let Some(m) = conv
                .messages
                .iter_mut()
                .find(|m| m.outbound && m.ack_id == Some(id))
            {
                m.attempts = attempts;
            }
        }
    }

    /// Stamp an outbound bubble "confirmed" (exact ack-id match) — the implicit ACK.
    fn mark_conversation_confirmed(&mut self, peer: &str, id: char) {
        if let Some(conv) = self.conversations.get_mut(peer) {
            if let Some(m) = conv
                .messages
                .iter_mut()
                .find(|m| m.outbound && m.ack_id == Some(id) && !m.delivered)
            {
                m.confirmed = true;
            }
        }
    }

    /// Stamp an outbound bubble terminal "no-ack" (exact ack-id match). A late RR73 that
    /// still matches the store entry flips `delivered` — the UI shows Delivered over no-ack.
    fn mark_conversation_no_ack(&mut self, peer: &str, id: char) {
        if let Some(conv) = self.conversations.get_mut(peer) {
            if let Some(m) = conv
                .messages
                .iter_mut()
                .find(|m| m.outbound && m.ack_id == Some(id) && !m.delivered)
            {
                m.no_ack = true;
            }
        }
    }

    /// Mark all queued messages for `peer` delivered (e.g. on an ack).
    /// Undelivered-message count (drives the engine's persist-on-change check).
    pub fn pending_count(&self) -> usize {
        self.store.pending()
    }

    /// A directed message is still to be sent, or sent again: not delivered, confirmed or given up.
    pub fn has_unsent(&self) -> bool {
        let unsent = |p: &tempo_core::store::Pending| !p.delivered && !p.confirmed && !p.no_acked;
        self.store.export().iter().any(unsent)
    }

    /// The undelivered outbound queue, for the engine's restart journal.
    pub fn export_pending(&self) -> Vec<tempo_core::store::Pending> {
        self.store.export()
    }

    /// Restore the journaled outbound queue at startup — call BEFORE
    /// [`Self::load_conversations`], whose held-vs-abandoned decision reads it.
    pub fn restore_pending(&mut self, items: Vec<tempo_core::store::Pending>) {
        self.store.restore(items);
    }

    pub fn mark_delivered(&mut self, peer: &str) {
        self.store.mark_delivered(peer);
    }

    /// Reflect TX state in the radio status (shown in the UI).
    pub fn set_transmitting(&mut self, on: bool) {
        self.radio.transmitting = on;
    }

    /// Whether the radio is transmitting right now (the `set_transmitting` mirror).
    pub fn transmitting(&self) -> bool {
        self.radio.transmitting
    }

    /// Set the RX input audio level (0.0–1.0) shown in the UI meter.
    pub fn set_rx_level(&mut self, level: f32) {
        self.radio.rx_level = level.clamp(0.0, 1.0);
    }

    /// Reflect transmit-enable / tuning / watchdog flags into the radio status.
    pub fn set_tx_flags(&mut self, tx_enabled: bool, tuning: bool, tx_watchdog: bool) {
        self.radio.tx_enabled = tx_enabled;
        self.radio.tuning = tuning;
        self.radio.tx_watchdog = tx_watchdog;
    }

    /// Set the time-sync health flag (engine computes it from recent decode DT).
    pub fn set_time_sync_ok(&mut self, ok: bool) {
        self.radio.time_sync_ok = ok;
    }

    /// Update the slot-timing readout the TopBar renders: milliseconds until the
    /// next T/R boundary. Driven by the radio loop's slot clock.
    pub fn set_slot_timing(&mut self, next_slot_ms: u64) {
        self.radio.next_slot_ms = next_slot_ms;
    }

    /// Feed a slot's worth of decodes through the core: updates the roster and
    /// inbound attribution, folds newly-attributed inbound messages into the
    /// right conversation threads, advances the slot counter, and refreshes the
    /// [`LinkState`] from the strongest decode in the batch.
    pub fn observe(&mut self, decodes: &[Decode], slot: u64) {
        self.slot = slot;
        self.radio.slot = slot;

        // Update the link from the strongest (highest-SNR) decode this slot.
        // SNR is integer dB, so ties are routine — break to the LOWEST audio
        // frequency (stable, and the readout's DT/freq then belong to the same
        // decode on every identical batch, not to whichever came last).
        if let Some(best) = decodes
            .iter()
            .max_by_key(|d| (d.snr, std::cmp::Reverse(d.freq as i64)))
        {
            self.link.snr_db = best.snr as f32;
            self.link.dt_sec = best.dt;
            self.link.freq_hz = best.freq;
            // DTO wire contract keeps rv as i32 (-1 = N/A); modes::Decode.rv is
            // Option<i32>, so collapse None -> -1 at this boundary.
            self.link.rv = best.rv.unwrap_or(-1);
            self.link.quality = best.qual;
            self.link.state = "rx".to_string();
        }

        self.inbox.observe(decodes, slot);
        // Retire chunk sets that never completed, so a message one chunk short surfaces as
        // "2 of 3 received" instead of vanishing (the operator watched exactly that happen on
        // the first two-station QSO). Generous by design: a sender's full retry budget is ~3
        // cycles and a burst can be several frames, so a late chunk arriving many slots after
        // its siblings is NORMAL. Ageing out early would discard a set about to complete —
        // hence a whole-minutes floor rather than a tight one.
        const INCOMPLETE_MAX_AGE_SLOTS: u64 = 60;
        self.inbox.sweep_incomplete(slot, INCOMPLETE_MAX_AGE_SLOTS);
        // ACK obligations the inbox just incurred: each directed-to-me message we received
        // (incl. a heard resend) → owe an id-bearing ACK to its sender. Bounded so a long
        // monitor session can't grow the list. (An incoming ACK is consumed by the inbox as
        // attribution, never folded as chat, so it can't itself owe an ACK — no loop.)
        const MAX_PENDING_ACKS: usize = 32;
        for (from, id) in self.inbox.take_owed_acks() {
            let peer = from.to_uppercase();
            // IMPLICIT ACK (narrowed per the 2026-07 review): a COMPLETED inbound directed
            // message from this peer — the same event that makes us owe them an ACK — proves
            // they hear us. Stop resending our in-flight messages to them; the bubbles show
            // "confirmed" (inferred), never "Delivered ✓" (the id-bearing RR73 alone earns
            // that). A peer's bare Grid identify frame does NOT reach here (no completion),
            // so a leading burst frame can't false-confirm.
            if self.implicit_ack {
                for cid in self.store.confirm_in_flight(&peer) {
                    self.mark_conversation_confirmed(&peer, cid);
                }
            }
            self.pending_acks.push((peer, id, self.slot));
        }
        if self.pending_acks.len() > MAX_PENDING_ACKS {
            let drop = self.pending_acks.len() - MAX_PENDING_ACKS;
            self.pending_acks.drain(0..drop);
        }
        // ACK-in: a directed RR73 addressed to us confirms a message we queued to that
        // sender arrived → mark it delivered (stops its resend) + stamp the conversation
        // for a real "Delivered ✓"; then drop spent queue entries. Chat tiers only —
        // WAS `== TempoFast`, which left TempoDeep chat resending unbounded and
        // permanently undeliverable (2026-07 cadence review; Deep shares the Chat path).
        if self.link.tier.is_chat() {
            let mut acked: Vec<String> = decodes
                .iter()
                .filter_map(|d| ack_sender_for(&d.message, &self.mycall))
                .collect();
            acked.sort();
            acked.dedup(); // one RR73 may be decoded twice in a slot
            for from in acked {
                if self.store.mark_one_delivered(&from) {
                    self.mark_conversation_delivered(&from);
                }
            }
            self.store.purge(MAX_SEND_ATTEMPTS);
            // Bound the no-ack late-ACK grace: a terminal message stays ACK-matchable
            // for ~150 slots after its last transmission (10 min at FT1's 4 s), then
            // drops — so stale terminals can't accumulate as FIFO zombies that would
            // eat an ACK meant for a newer message.
            self.store.purge_stale(self.slot, 150);
        }
        // Conversation threads are a Tempo feature. FT8 / FT4 decodes are QSO traffic —
        // folding their CQ/exchange/free-text fragments into per-peer threads turned the
        // recents list into a feed of phantom "chats" the operator never started. Keep
        // `inbox.observe` above (it feeds the shared roster used by Operate too), but only
        // FOLD into conversations on the chat tiers (TempoFast AND TempoDeep — Deep chats
        // were silently discarded by the old `== TempoFast` gate); otherwise advance the
        // cursor so this slot's frames are discarded (and can't replay on a tier switch).
        // Outbound chats (send_message) bypass this — they push directly.
        if self.link.tier.is_chat() {
            self.drain_inbox();
        } else {
            self.drained = self.inbox.messages.len();
        }
        // Keep the in-memory threads bounded so the hot state (deep-cloned in full on
        // every ~300 ms snapshot poll) can't grow without limit over a long session.
        self.bound_conversations();
    }

    /// An ACK we owe is still within its `ttl` slots.
    pub fn owes_ack(&self, ttl: u64) -> bool {
        let now = self.slot;
        self.pending_acks
            .iter()
            .any(|(_, _, at)| now.saturating_sub(*at) <= ttl)
    }

    /// Drain the id-bearing ACKs we owe. The engine sends one `"<sender> <me> RR73 <id>"`
    /// per entry. Cleared each poll.
    pub fn take_pending_acks(&mut self) -> Vec<(String, char, u64)> {
        std::mem::take(&mut self.pending_acks)
    }

    /// Stamp the OLDEST still-undelivered outbound message to `peer` as delivered (one
    /// RR73 confirms one message, FIFO) — drives the real "Delivered ✓". A late ACK that
    /// lands on a no-ack bubble clears the no-ack (Delivered wins).
    fn mark_conversation_delivered(&mut self, peer: &str) {
        if let Some(conv) = self.conversations.get_mut(peer) {
            if let Some(m) = conv
                .messages
                .iter_mut()
                .find(|m| m.outbound && !m.delivered)
            {
                m.delivered = true;
                m.no_ack = false;
            }
        }
    }

    /// Clear `stored` on the OLDEST still-held outbound message to `peer` — it just went on
    /// the air for the first time (one release clears one bubble, FIFO, mirroring
    /// `mark_conversation_delivered`).
    fn mark_conversation_on_air(&mut self, peer: &str) {
        if let Some(conv) = self.conversations.get_mut(peer) {
            if let Some(m) = conv.messages.iter_mut().find(|m| m.outbound && m.stored) {
                m.stored = false;
            }
        }
    }

    /// Fold any inbound messages the inbox has newly attributed into per-peer
    /// conversation threads. Idempotent across calls via the `drained` cursor.
    fn drain_inbox(&mut self) {
        let new: Vec<CoreChatMessage> = self.inbox.messages[self.drained..].to_vec();
        self.drained = self.inbox.messages.len();
        for m in new {
            // Directed traffic (a named recipient) threads under its sender —
            // the peer we're conversing with. Non-directed free text (no
            // recipient, e.g. an open `DE <CALL>` broadcast) lands in the
            // band-activity feed, the conversation keyed `*`.
            let peer = match &m.to {
                Some(_) => m
                    .from
                    .clone()
                    .or_else(|| m.to.clone())
                    .unwrap_or_else(|| "*".to_string()),
                None => "*".to_string(),
            };
            // NOTE: the ACK obligation is no longer derived here — it's incurred by the
            // inbox on EVERY directed-to-me completion (incl. resends we dedup from the
            // display) and drained in `observe`, so a lost ACK recovers.
            let msg = ChatMessage {
                from: m.from,
                to: m.to,
                text: m.text,
                slot: m.slot,
                directed_to_me: m.directed_to_me,
                outbound: false,
                snr: None,
                freq_hz: None,
                dt_sec: None,
                tier: Some(self.link.tier),
                incomplete: m.incomplete,
                delivered: false,
                attempts: 0,
                confirmed: false,
                no_ack: false,
                ack_id: None,  // inbound — no outbound id to confirm
                stored: false, // inbound — nothing of ours is queued
                abandoned: false,
            };
            self.conversation_mut(&peer).messages.push(msg);
        }
    }

    /// Hold the in-memory conversation threads to a constant size so the hot state —
    /// deep-cloned in full on every ~300 ms snapshot poll — can't grow without bound on
    /// an always-on station. Trims each thread to the most-recent [`MAX_THREAD_MSGS`]
    /// messages and evicts the least-recently-active directed threads past
    /// [`MAX_THREADS`]. The `*` band feed and the active peer's thread are always kept.
    /// Called each slot from [`AppState::observe`]; mirrors [`AppState::export_conversations`].
    fn bound_conversations(&mut self) {
        // Trim each thread to a rolling tail of its most-recent messages.
        for conv in self.conversations.values_mut() {
            let len = conv.messages.len();
            if len > MAX_THREAD_MSGS {
                conv.messages.drain(0..len - MAX_THREAD_MSGS);
            }
        }
        // Evict least-recently-active directed threads past the cap. The `*` band feed
        // and the active peer's thread are protected (never counted, never removed).
        let active = self.active_peer.clone();
        let mut directed: Vec<(String, u64)> = self
            .conversations
            .iter()
            .filter(|(peer, _)| peer.as_str() != "*" && active.as_deref() != Some(peer.as_str()))
            .map(|(peer, conv)| {
                (
                    peer.clone(),
                    conv.messages.last().map(|m| m.slot).unwrap_or(0),
                )
            })
            .collect();
        if directed.len() > MAX_THREADS {
            // Most-recently-active first; drop everything past the cap.
            directed.sort_by_key(|(_, slot)| std::cmp::Reverse(*slot));
            for (peer, _) in directed.into_iter().skip(MAX_THREADS) {
                self.conversations.remove(&peer);
            }
        }
    }

    // ----- projection -----------------------------------------------------

    /// Project a core [`HeardStation`] into a DTO [`Station`] with a bucketed
    /// presence relative to the current slot.
    fn station_dto(&self, h: &HeardStation) -> Station {
        let age = self.slot.saturating_sub(h.last_heard_slot);
        // Display bucketing only, so the DEFAULT period per tier suffices — the
        // parameterised modes (Q65/FST4/MSK144 at non-default periods) shift a
        // presence bucket edge by a factor the eye doesn't read, and threading the
        // live period settings into AppCore for a colour would be plumbing for its
        // own sake.
        let slot_secs: f32 = match self.link.tier {
            Tier::Ft4 => 7.5,
            Tier::Ft2 => 3.75,
            Tier::TempoFast => 4.0,
            Tier::Msk144 => 15.0,
            // JS8's period follows the transmit speed (30/15/10/6 s); 15 s (Normal, the
            // default) is fine for a presence colour — the same trade the Q65/FST4 line makes.
            Tier::Js8 => 15.0,
            Tier::Q65 | Tier::Fst4 | Tier::Fst4w | Tier::Jt65 | Tier::Wspr => 60.0,
            _ => 15.0,
        };
        let slot_secs = slot_secs.max(0.1);
        let active_slots = (ACTIVE_WINDOW_SECS / slot_secs).round().max(1.0) as u64;
        let idle_slots = (IDLE_WINDOW_SECS / slot_secs).round().max(2.0) as u64;
        let presence = if age <= active_slots {
            Presence::Active
        } else if age <= idle_slots {
            Presence::Idle
        } else {
            Presence::Stale
        };
        Station {
            call: h.call.clone(),
            grid: h.grid.clone(),
            snr: h.snr,
            last_heard_slot: h.last_heard_slot,
            heard_count: h.heard_count,
            lotw_user: false, // stamped by the engine snapshot loop (resolver lives there)
            presence,
            // Set by the engine from the logbook (worked-before); default false here.
            worked: false,
            worked_band: false,
            worked_last: None,
            worked_band_earlier: false,
            worked_ago_secs: None,
            worked_today_utc: false,
            // Resolved by the engine from the DXCC resolver; None at this layer.
            country: None,
            tier: h.mode.map(Tier::from_mode_kind),
            // Stamped by the engine from the grid-rarity resolver; None here.
            grid_rarity: None,
            freq_hz: h.freq_hz,
            calling: h.calling.clone(),
            cq_dir: h.cq_dir.clone(),
            last_kind: h.last_kind,
            // Stamped by the engine from the subdivision resolver; None at this layer.
            state: None,
        }
    }

    /// Build the full UI snapshot. Stations are ordered most-recently-heard
    /// first; conversations are sorted by peer for stable rendering.
    pub fn snapshot(&self) -> AppSnapshot {
        let stations: Vec<Station> = self
            .inbox
            .roster
            .by_recent()
            .into_iter()
            .map(|h| self.station_dto(h))
            .collect();

        let mut conversations: Vec<Conversation> = self.conversations.values().cloned().collect();
        conversations.sort_by(|a, b| a.peer.cmp(&b.peer));

        AppSnapshot {
            ai_cw: crate::dto::AiCwStatus::default(),
            mycall: self.mycall.clone(),
            mygrid: self.mygrid.clone(),
            // Mode + per-mode status are owned by the Engine; default here and
            // let `engine::Engine::snapshot` fill them in.
            mode: OpMode::Chat,
            radio: self.radio.clone(),
            // Multi-radio summaries are owned by the Engine (fills them in snapshot()).
            radios: Vec::new(),
            active_radio_id: 0,
            radio_pegged: false,
            station_profiles: Vec::new(),
            active_station_profile: String::new(),
            station_profile_locked: false,
            auto_radio_switch: None,
            ft8_step_down: None,
            decode_load: None,
            b4_match_mode: false,
            b4_since: 0,
            new_mode_by_class: false,
            link: self.link.clone(),
            chat_cq: String::new(), // Engine fills the run state in snapshot()
            chat_busy: false,
            stations,
            conversations,
            active_peer: self.active_peer.clone(),
            qso: None,
            // Work-a-spot navigation hint — owned by the engine (fills in snapshot()).
            work_tick: 0,
            work_view: None,
            work_call: None,
            work_park: None,
            work_afar: false,
            spots_rev: 0,
            field_day: None,
            // The engine's club link (fills in snapshot()).
            club_link: None,
            contest_exchange: None,
            // Filled by the engine from its last decodes; empty at the AppState layer.
            recent_decodes: Vec::new(),
            earlier_decodes: Vec::new(),
            late_decodes: None,
            highlights: Vec::new(),
            clear_tick: 0,
            udp_free_text: None,
            rx_freq_clear_tick: 0,
            logged_tick: 0,
            auto_logged_tick: 0,
            spotted_park_logged: None,
            band_change_tick: 0,
            hunt: None,
            activation: None,
            // Filled by the engine while coordinated QSY is enabled; None here.
            qsy: None,
            // Filled by the engine from its session HARQ tally; 0 at this layer.
            harq_rescues: 0,
            // Filled by the engine when a QSO awaits confirm-before-log; None here.
            pending_log: None,
            pending_qso_log_key: None,
            pending_logs_waiting: 0,
            log_qso_waiting: 0,
            pending_logs_auto_logged: 0,
            // Filled by the engine from its last connector-upload note; empty here.
            upload_note: None,
            upload_ok: false,
            upload_tick: 0,
            log_tick: 0,
            // Filled by the engine when the logbook database could not be opened; None here.
            log_store_problem: None,
            // Filled by the engine while the database has refused a change; None here.
            log_save_trouble: None,
            // Filled by the engine while contacts wait for a log that is not open; none here.
            log_waits: Vec::new(),
            // Filled by the engine from the files this run kept rather than save over; none here.
            kept_files: Vec::new(),
            // Filled by the engine while Parsec presence mode is on; None here.
            parsec_presence: None,
            // Filled by the engine while a transmitter alarm waits for the operator; none here.
            tx_alarms: Vec::new(),
            // Filled by the engine while the contest logger window is open; none here.
            contest_entry: None,
            // Filled by the engine while a contest runs whose FT8/FT4 messages apply; none here.
            contest_cq: None,
            contest_cq_typed: false,
            cq_type: None,
            contest_tx_now: None,
            tx_on_air: None,
            freedv: None,
            freedv_native: None,
        }
    }

    /// Update the dial frequency / band / sideband shown in the UI.
    pub fn set_radio(&mut self, dial_mhz: f64, band: &str, sideband: &str) {
        self.radio.dial_mhz = dial_mhz;
        self.radio.band = band.to_string();
        self.radio.sideband = sideband.to_string();
    }

    /// Operator callsign / grid (for sequencers and beacons).
    pub fn identity(&self) -> (&str, &str) {
        (&self.mycall, &self.mygrid)
    }

    /// The peer the operator currently has selected, if any (the coordinated-QSY
    /// partner defaults to this).
    pub fn active_peer(&self) -> Option<&str> {
        self.active_peer.as_deref()
    }

    /// Serialize [`AppState::snapshot`] to a `serde_json::Value` for shells that
    /// prefer to hand the UI an opaque JSON blob.
    pub fn snapshot_json(&self) -> serde_json::Value {
        serde_json::to_value(self.snapshot()).expect("AppSnapshot serializes")
    }

    /// The conversation with `peer`, if one exists.
    pub fn conversation(&self, peer: &str) -> Option<&Conversation> {
        self.conversations.get(peer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempo_core::text;

    fn dec(msg: &str, snr: i32) -> Decode {
        Decode {
            message: msg.to_string(),
            sync: 1.0,
            snr,
            dt: 0.1,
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
    fn send_message_queues_outbound_into_right_conversation() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.send_message("W9XYZ", "MEET AT THE REPEATER AT NOON");

        let conv = app
            .conversation("W9XYZ")
            .expect("conversation created for peer");
        assert_eq!(conv.peer, "W9XYZ");
        assert_eq!(conv.messages.len(), 1);

        let m = &conv.messages[0];
        assert!(m.outbound, "queued message must be outbound");
        assert_eq!(m.from.as_deref(), Some("K2DEF"));
        assert_eq!(m.to.as_deref(), Some("W9XYZ"));
        assert_eq!(m.text, "MEET AT THE REPEATER AT NOON");
        assert!(!m.directed_to_me);
        // It also landed in the store-and-forward queue.
        assert_eq!(app.store.pending(), 1);
    }

    #[test]
    fn set_identity_preserves_conversations_roster_and_band_feed() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.send_message("W9XYZ", "MEET AT THE REPEATER"); // directed thread + store queue
        app.note_broadcast("CQ FN31"); // the `*` band feed
        assert!(app.conversation("W9XYZ").is_some());
        assert!(app.conversation("*").is_some());
        let pending_before = app.store.pending();

        // Fix a typo'd callsign (and bump the grid) — an in-place rebind must keep
        // ALL history (the reported "Settings save blanks the band feed" defect).
        app.set_identity("K2DEFX", "FN42");
        assert_eq!(app.mycall, "K2DEFX");
        assert_eq!(app.mygrid, "FN42");
        assert_eq!(
            app.inbox.mycall, "K2DEFX",
            "inbox attribution rebound to the new call"
        );
        assert!(
            app.conversation("W9XYZ").is_some(),
            "directed thread preserved"
        );
        assert!(app.conversation("*").is_some(), "band feed preserved");
        assert_eq!(
            app.store.pending(),
            pending_before,
            "pending queue preserved"
        );
    }

    #[test]
    fn conversations_round_trip_through_export_load() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.send_message("W9XYZ", "MEET AT NOON");
        app.note_broadcast("CQ FN31");
        let saved = app.export_conversations();
        assert_eq!(saved.len(), 2, "directed thread + the * band feed");

        // A fresh session (e.g. app restart) restores them.
        let mut restored = AppState::new("K2DEF", "FN31");
        restored.load_conversations(saved);
        assert!(
            restored.conversation("W9XYZ").is_some(),
            "directed thread restored"
        );
        assert!(restored.conversation("*").is_some(), "band feed restored");
        assert_eq!(
            restored.conversation("W9XYZ").unwrap().messages[0].text,
            "MEET AT NOON"
        );
    }

    #[test]
    fn export_conversations_bounds_thread_count_and_keeps_band_feed() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.note_broadcast("CQ"); // the `*` band feed
        for i in 0..250 {
            app.send_message(&format!("W{i}AA"), "HI");
        }
        let saved = app.export_conversations();
        assert!(
            saved.len() <= 201,
            "thread count bounded (200 directed + band), got {}",
            saved.len()
        );
        assert!(
            saved.iter().any(|c| c.peer == "*"),
            "band feed is always kept"
        );
    }

    #[test]
    fn observe_bounds_in_memory_thread_message_count() {
        // Regression: the in-memory thread is deep-cloned in full on every snapshot
        // poll, so an always-on station's messages must stay bounded (keeping the
        // most-recent tail) — not just the on-disk copy. Overfill one thread, then let
        // a quiet slot tick trim it.
        let mut app = AppState::new("K2DEF", "FN31");
        for i in 0..(MAX_THREAD_MSGS + 50) {
            app.send_message("W9XYZ", &format!("MSG {i}"));
        }
        assert!(
            app.conversation("W9XYZ").unwrap().messages.len() > MAX_THREAD_MSGS,
            "precondition: thread overfilled before a slot tick trims it"
        );

        app.observe(&[], 1); // a quiet slot tick runs the in-memory bound

        let conv = app.conversation("W9XYZ").unwrap();
        assert_eq!(
            conv.messages.len(),
            MAX_THREAD_MSGS,
            "in-memory thread trimmed to the rolling cap"
        );
        assert_eq!(
            conv.messages.last().unwrap().text,
            format!("MSG {}", MAX_THREAD_MSGS + 50 - 1),
            "the most-recent message is retained (tail, not head)"
        );
    }

    #[test]
    fn observe_bounds_in_memory_thread_count_keeping_band_and_active_peer() {
        // Regression: the number of in-memory directed threads must also stay bounded,
        // while the `*` band feed and the operator's currently-selected peer are never
        // evicted.
        let mut app = AppState::new("K2DEF", "FN31");
        app.note_broadcast("CQ"); // the `*` band feed
        for i in 0..(MAX_THREADS + 50) {
            app.send_message(&format!("W{i}AA"), "HI");
        }
        app.select_peer("W5AA"); // protect one thread as the active peer

        app.observe(&[], 1); // a quiet slot tick runs the in-memory bound

        let directed = app
            .conversations
            .keys()
            .filter(|k| k.as_str() != "*")
            .count();
        assert!(
            directed <= MAX_THREADS + 1,
            "directed threads bounded (cap + protected active peer), got {directed}"
        );
        assert!(app.conversation("*").is_some(), "band feed always kept");
        assert!(
            app.conversation("W5AA").is_some(),
            "active peer's thread is never evicted"
        );
    }

    #[test]
    fn archive_conversation_removes_only_the_targeted_thread() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.send_message("W9XYZ", "HI");
        app.send_message("K7ABC", "HELLO");
        app.select_peer("W9XYZ");
        app.archive_conversation("W9XYZ");
        assert!(
            app.conversation("W9XYZ").is_none(),
            "archived thread removed"
        );
        assert!(
            app.conversation("K7ABC").is_some(),
            "other threads preserved"
        );
        assert_eq!(
            app.active_peer, None,
            "active peer cleared when its thread is archived"
        );
    }

    #[test]
    fn deleting_a_thread_cancels_its_queued_traffic_but_not_other_peers() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.send_message("W9XYZ", "HI");
        app.send_message("W9XYZ", "AGAIN");
        app.send_message("K7ABC", "HELLO");
        assert_eq!(app.store.pending(), 3, "all three queued");

        app.archive_conversation("W9XYZ");
        assert_eq!(
            app.store.pending(),
            1,
            "deleting the thread cancels ONLY that peer's queued messages — otherwise the \
             radio keeps transmitting to a conversation the operator deleted"
        );

        // The surviving message must still be releasable: prove it by hearing K7ABC and
        // draining the queue. If drop_for had over-matched, there'd be no frames here.
        app.observe(&[dec("K2DEF K7ABC EN61", -5)], 1);
        let (frames, _) = app.due_frames(1, 30, 4, 8);
        assert!(
            frames.iter().any(|f| f.contains("K7ABC")),
            "K7ABC's message still releases after W9XYZ's thread was deleted: {frames:?}"
        );
    }

    #[test]
    fn a_held_message_is_marked_stored_until_it_first_goes_on_the_air() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::TempoFast);
        app.send_message("W9XYZ", "HI");

        let held = |a: &AppState| a.conversation("W9XYZ").unwrap().messages[0].stored;
        assert!(
            held(&app),
            "queued for a peer we have not heard — held, not on the air"
        );

        // Peer still unheard: the queue releases nothing, so it stays held.
        let (frames, _) = app.due_frames(1, 30, 4, 8);
        assert!(frames.is_empty(), "nothing releases for an absent peer");
        assert!(held(&app), "still held while the peer is absent");

        // Hear the peer → the message releases → the bubble stops claiming "waiting".
        app.observe(&[dec("K2DEF W9XYZ EN61", -5)], 2);
        let (frames, bodies) = app.due_frames(2, 30, 4, 8);
        assert!(!frames.is_empty(), "released once the peer is present");
        assert_eq!(bodies.len(), 1, "one first-release body");
        assert!(
            !held(&app),
            "cleared on FIRST release — it is now sent-awaiting-ACK, not held"
        );
        assert!(
            !app.conversation("W9XYZ").unwrap().messages[0].delivered,
            "on the air is NOT delivered — that still waits for the ACK"
        );
    }

    #[test]
    fn a_restored_held_message_is_marked_abandoned_not_sent() {
        // The queue journal is missing (pre-journal session, corrupt file): the bubbles come
        // back but the queue didn't. A message that was HELD can never transmit now. Clearing
        // `stored` alone made it render as a plain "Sent" — an INVISIBLE broken promise:
        // the operator believes it went out and never re-sends. It must say so instead.
        let mut app = AppState::new("K2DEF", "FN31");
        let mut sender = AppState::new("K2DEF", "FN31");
        sender.send_message("W9XYZ", "HI");
        let persisted = sender.export_conversations();
        assert!(
            persisted[0].messages[0].stored,
            "precondition: it was held when persisted"
        );

        app.load_conversations(persisted);
        assert_eq!(
            app.store.pending(),
            0,
            "precondition: the queue did NOT survive the restart"
        );
        let m = &app.conversation("W9XYZ").unwrap().messages[0];
        assert!(
            !m.stored,
            "no longer 'waiting to send' — there is no queue left to send it"
        );
        assert!(
            m.abandoned,
            "and it must SAY it was abandoned — rendering a never-transmitted message as \
             'Sent' is the app asserting something false"
        );
    }

    #[test]
    fn a_journaled_held_message_survives_the_restart_still_held() {
        // THE store-and-forward persistence fix (2026-07-21): when the queue journal
        // survives, a held message comes back still HELD — it will transmit when the
        // peer is next heard, which is the entire point of store-and-forward. Restore
        // order matters: queue BEFORE conversations, since the held-vs-abandoned
        // decision on each bubble reads the live queue.
        let mut sender = AppState::new("K2DEF", "FN31");
        sender.send_message("W9XYZ", "HI");
        let convs = sender.export_conversations();
        let journal = sender.export_pending();
        assert_eq!(journal.len(), 1, "precondition: one journaled entry");

        let mut app = AppState::new("K2DEF", "FN31");
        app.restore_pending(journal);
        app.load_conversations(convs);
        assert_eq!(app.store.pending(), 1, "the queue survived the restart");
        let m = &app.conversation("W9XYZ").unwrap().messages[0];
        assert!(
            m.stored,
            "still 'waiting to send' — the queue really does hold it"
        );
        assert!(
            !m.abandoned,
            "a live queued message must not read as abandoned"
        );

        // And a SECOND bubble whose message is NOT in the journal still goes abandoned —
        // the split is per-message, not per-session.
        let mut sender2 = AppState::new("K2DEF", "FN31");
        sender2.send_message("W9XYZ", "FIRST");
        sender2.send_message("W9XYZ", "SECOND");
        let convs2 = sender2.export_conversations();
        let mut journal2 = sender2.export_pending();
        journal2.retain(|p| p.text == "SECOND"); // FIRST's entry "lost"
        let mut app2 = AppState::new("K2DEF", "FN31");
        app2.restore_pending(journal2);
        app2.load_conversations(convs2);
        let msgs = &app2.conversation("W9XYZ").unwrap().messages;
        let first = msgs.iter().find(|m| m.text == "FIRST").unwrap();
        let second = msgs.iter().find(|m| m.text == "SECOND").unwrap();
        assert!(first.abandoned && !first.stored, "lost entry → abandoned");
        assert!(
            second.stored && !second.abandoned,
            "surviving entry → still held"
        );
    }

    #[test]
    fn restart_mid_burst_resumes_the_cycle_schedule_and_honors_the_cap() {
        // A message that transmitted once, journaled, and restored after a restart must
        // RESUME its schedule (attempts intact — not reset to a fresh budget) and still
        // go terminal at the cap.
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::TempoFast);
        app.observe(&[dec("CQ W9XYZ EN37", -8)], 0);
        app.send_message("W9XYZ", "SURVIVES RESTART");
        let (frames, _) = app.due_frames(1, 30, 4, 3);
        assert!(!frames.is_empty(), "released once (attempts = 1)");
        let journal = app.export_pending();
        assert_eq!(journal.len(), 1);
        assert_eq!(journal[0].attempts, 1, "the journal carries the used cycle");

        // "Restart": a fresh AppState restores the journal.
        let mut app2 = AppState::new("K2DEF", "FN31");
        app2.set_tier(Tier::TempoFast);
        app2.restore_pending(journal);
        assert_eq!(app2.pending_count(), 1);
        // Peer present again → exactly the REMAINING budget (2 of 3) releases.
        let mut releases = 0;
        for slot in 0..200u64 {
            app2.observe(&[dec("CQ W9XYZ EN37", -8)], slot);
            releases += usize::from(!app2.due_frames(slot, 60, 2, 3).0.is_empty());
        }
        assert_eq!(releases, 2, "resumed at attempts=1, capped at 3 total");
    }

    #[test]
    fn late_ack_after_cap_flips_no_ack_to_delivered() {
        // The cap+ACK race: the peer's RR73 lands AFTER the message went terminal
        // no-ack — within the grace window it must still upgrade to Delivered ✓.
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::TempoFast);
        app.observe(&[dec("CQ W9XYZ EN37", -8)], 0);
        app.send_message("W9XYZ", "LATE ACK");
        let mut slot = 1u64;
        for _ in 0..60 {
            app.observe(&[dec("CQ W9XYZ EN37", -8)], slot);
            let _ = app.due_frames(slot, 60, 2, 3);
            slot += 1;
        }
        let bubble = |a: &AppState| a.conversation("W9XYZ").unwrap().messages[0].clone();
        assert!(bubble(&app).no_ack, "terminal after the cap");
        assert!(!bubble(&app).delivered);
        // The late RR73 arrives inside the grace window.
        app.observe(&[dec("K2DEF W9XYZ RR73", -8)], slot);
        let b = bubble(&app);
        assert!(b.delivered, "late ACK still upgrades to Delivered");
        assert!(!b.no_ack, "Delivered wins — the no-ack warning clears");
    }

    #[test]
    fn implicit_ack_confirms_in_flight_but_never_claims_delivered() {
        // The narrowed implicit ACK: a COMPLETED inbound directed message from the peer
        // stops our in-flight resends ("confirmed"), but only the id-bearing RR73 may
        // show "Delivered". A bare identify frame must NOT confirm anything.
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::TempoFast);

        // Queue + release one message to W9XYZ (peer present → releases).
        app.observe(&[dec("CQ W9XYZ EN37", -8)], 0);
        app.send_message("W9XYZ", "HOW COPY?");
        let (frames, _) = app.due_frames(1, 30, 4, 3);
        assert!(!frames.is_empty(), "released");
        let bubble = |a: &AppState| a.conversation("W9XYZ").unwrap().messages[0].clone();
        assert!(!bubble(&app).confirmed && !bubble(&app).delivered);

        // A bare identify frame from the peer (the burst-leading Grid frame) does NOT
        // complete a message — no confirmation may fire from it alone.
        app.observe(&[dec("K2DEF W9XYZ EN37", -8)], 2);
        assert!(
            !bubble(&app).confirmed,
            "an identify frame alone must not implicitly ACK"
        );

        // The peer's chunked reply COMPLETES → implicit ACK: confirmed, resends stop,
        // but NOT delivered (no RR73 came).
        for (i, f) in text::chunk("QRV ES 73", 'B').iter().enumerate() {
            app.observe(&[dec(f, -8)], 4 + 2 * i as u64);
        }
        assert!(bubble(&app).confirmed, "completed reply confirms in flight");
        assert!(!bubble(&app).delivered, "confirmed is NOT Delivered");
        let (resend, _) = app.due_frames(40, 60, 1, 3);
        assert!(
            !resend.iter().any(|f| f.contains('!') || f.contains("HOW")),
            "confirmed message no longer resends: {resend:?}"
        );

        // The real RR73 still upgrades it to Delivered (and delivered wins over states).
        app.observe(&[dec("K2DEF W9XYZ RR73", -8)], 50);
        assert!(bubble(&app).delivered, "the id-bearing ACK still lands");
    }

    #[test]
    fn implicit_ack_off_keeps_resending() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::TempoFast);
        app.set_implicit_ack(false);
        app.observe(&[dec("CQ W9XYZ EN37", -8)], 0);
        app.send_message("W9XYZ", "HOW COPY?");
        let _ = app.due_frames(1, 30, 4, 3);
        for (i, f) in text::chunk("QRV", 'B').iter().enumerate() {
            app.observe(&[dec(f, -8)], 2 + 2 * i as u64);
        }
        assert!(
            !app.conversation("W9XYZ").unwrap().messages[0].confirmed,
            "toggle off: no implicit confirmation"
        );
    }

    #[test]
    fn observe_directed_decode_updates_roster_and_creates_attributed_inbound() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::TempoFast); // conversation folding is a Tempo (FT1) feature

        // W9XYZ identifies via a directed grid frame to me (establishes context),
        // then sends a chunked free-text message.
        app.observe(&[dec("K2DEF W9XYZ EN37", -8)], 0);
        let frames = text::chunk("MEET AT THE REPEATER AT NOON", 'A');
        for (i, f) in frames.iter().enumerate() {
            app.observe(&[dec(f, -8)], 2 * (i as u64) + 2);
        }

        // Roster learned about W9XYZ (and its grid).
        let station = app.inbox.roster.get("W9XYZ").expect("roster knows W9XYZ");
        assert_eq!(station.grid.as_deref(), Some("EN37"));

        // The inbound message was attributed to W9XYZ and threaded under it.
        let conv = app
            .conversation("W9XYZ")
            .expect("inbound conversation created");
        assert_eq!(conv.messages.len(), 1);
        let m = &conv.messages[0];
        assert!(!m.outbound, "received message must be inbound");
        assert!(m.directed_to_me, "message was addressed to me");
        assert_eq!(m.from.as_deref(), Some("W9XYZ"));
        assert_eq!(m.to.as_deref(), Some("K2DEF"));
        assert_eq!(m.text, text::normalize("MEET AT THE REPEATER AT NOON"));

        // LinkState picked up the decode parameters.
        assert_eq!(app.link.snr_db, -8.0);
        assert_eq!(app.link.freq_hz, 1500.0);
    }

    #[test]
    fn ft8_decodes_do_not_create_tempo_conversations() {
        // The reported leak: operating FT8, its decodes must NOT become phantom chats.
        let mut app = AppState::new("K2DEF", "FN31");
        app.set_tier(Tier::Ft8);
        // A directed-context frame + free text that WOULD thread under FT1.
        app.observe(&[dec("K2DEF W9XYZ EN37", -8)], 0);
        for (i, f) in text::chunk("TNX 73 GL DX", 'A').iter().enumerate() {
            app.observe(&[dec(f, -8)], 2 * (i as u64) + 2);
        }
        assert!(
            app.conversation("W9XYZ").is_none(),
            "FT8 decodes must not create a Tempo conversation"
        );
        // The roster still learns the station (inbox.observe runs for Operate).
        assert!(
            app.inbox.roster.get("W9XYZ").is_some(),
            "roster still updates"
        );
        // Switching to FT1 resumes real chat folding (no replay of the FT8 frames).
        app.set_tier(Tier::TempoFast);
        app.observe(&[dec("K2DEF N0ABC EM48", -8)], 10);
        for (i, f) in text::chunk("HI ALEX", 'B').iter().enumerate() {
            app.observe(&[dec(f, -8)], 12 + 2 * i as u64);
        }
        assert!(
            app.conversation("N0ABC").is_some(),
            "FT1 chat still threads"
        );
        assert!(
            app.conversation("W9XYZ").is_none(),
            "no FT8 replay on FT1 switch"
        );
    }

    #[test]
    fn load_conversations_drops_phantom_ft8_threads() {
        let mut app = AppState::new("K2DEF", "FN31");
        let inbound = |tier: Tier| ChatMessage {
            from: Some("W9XYZ".into()),
            to: Some("K2DEF".into()),
            text: "RR73".into(),
            slot: 0,
            directed_to_me: true,
            outbound: false,
            snr: None,
            freq_hz: None,
            dt_sec: None,
            tier: Some(tier),
            incomplete: None,
            delivered: false,
            attempts: 0,
            confirmed: false,
            no_ack: false,
            ack_id: None,
            stored: false,
            abandoned: false,
        };
        let outbound = ChatMessage {
            outbound: true,
            ..inbound(Tier::TempoFast)
        };
        app.load_conversations(vec![
            // Phantom: all inbound, FT8 tier → dropped.
            Conversation {
                peer: "PHANTOM".into(),
                messages: vec![inbound(Tier::Ft8)],
            },
            // Real FT1 inbound chat → kept.
            Conversation {
                peer: "REALRX".into(),
                messages: vec![inbound(Tier::TempoFast)],
            },
            // Operator participated (outbound), even if FT8 tier → kept.
            Conversation {
                peer: "REALTX".into(),
                messages: vec![outbound],
            },
            // The band feed is always kept.
            Conversation {
                peer: "*".into(),
                messages: vec![inbound(Tier::Ft8)],
            },
            // Untagged legacy message (persisted before ChatMessage carried a
            // tier) → kept; we can't prove it was a decode leak.
            Conversation {
                peer: "LEGACY".into(),
                messages: vec![ChatMessage {
                    tier: None,
                    ..inbound(Tier::TempoFast)
                }],
            },
        ]);
        assert!(app.conversation("PHANTOM").is_none(), "FT8 phantom dropped");
        assert!(
            app.conversation("REALRX").is_some(),
            "real FT1 inbound kept"
        );
        assert!(
            app.conversation("REALTX").is_some(),
            "operator-participated kept"
        );
        assert!(app.conversation("*").is_some(), "band feed kept");
        assert!(
            app.conversation("LEGACY").is_some(),
            "untagged legacy thread kept"
        );
    }

    #[test]
    fn observe_picks_strongest_decode_for_link() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.observe(
            &[
                dec("CQ W9XYZ EN37", -15),
                dec("CQ N0ABC EM48", -3), // strongest
                dec("CQ K1AAA FN42", -10),
            ],
            0,
        );
        assert_eq!(app.link.snr_db, -3.0);
    }

    #[test]
    fn set_tier_selects_all_modes() {
        // All tiers are now live-selectable: FT1/FT8/FT4 native, DX1 robust.
        let mut app = AppState::new("K2DEF", "FN31");
        for t in [
            Tier::TempoDeep,
            Tier::Ft8,
            Tier::Ft4,
            Tier::Ft2,
            Tier::TempoFast,
            Tier::Js8,
        ] {
            app.set_tier(t);
            assert_eq!(app.tier(), t);
        }
    }

    #[test]
    fn snapshot_serializes_with_camelcase_contract_fields() {
        let mut app = AppState::new("K2DEF", "FN31");
        app.observe(&[dec("CQ W9XYZ EN37", -5)], 0);
        app.send_message("W9XYZ", "HELLO");
        app.select_peer("W9XYZ");

        let v = app.snapshot_json();

        // Top-level AppSnapshot camelCase keys.
        for key in [
            "mycall",
            "mygrid",
            "radio",
            "link",
            "stations",
            "conversations",
            "activePeer",
        ] {
            assert!(v.get(key).is_some(), "missing top-level key {key}: {v}");
        }
        assert_eq!(v["mycall"], "K2DEF");
        assert_eq!(v["activePeer"], "W9XYZ");

        // RadioStatus camelCase keys.
        let radio = &v["radio"];
        for key in [
            "dialMhz",
            "band",
            "sideband",
            "transmitting",
            "slot",
            "nextSlotMs",
            "timeSyncOk",
        ] {
            assert!(radio.get(key).is_some(), "missing radio.{key}: {radio}");
        }

        // LinkState camelCase keys.
        let link = &v["link"];
        for key in ["tier", "snrDb", "dtSec", "freqHz", "rv", "state", "quality"] {
            assert!(link.get(key).is_some(), "missing link.{key}: {link}");
        }
        assert_eq!(link["tier"], "FT8"); // default mode is FT8

        // Station camelCase keys + presence enum value.
        let station = &v["stations"][0];
        for key in [
            "call",
            "grid",
            "snr",
            "lastHeardSlot",
            "heardCount",
            "presence",
            "freqHz",
        ] {
            assert!(
                station.get(key).is_some(),
                "missing station.{key}: {station}"
            );
        }
        assert_eq!(station["call"], "W9XYZ");
        assert_eq!(station["presence"], "active");

        // Conversation + ChatMessage camelCase keys.
        let conv = &v["conversations"][0];
        assert_eq!(conv["peer"], "W9XYZ");
        let msg = &conv["messages"][0];
        for key in [
            "from",
            "to",
            "text",
            "slot",
            "directedToMe",
            "outbound",
            "snr",
            "freqHz",
            "dtSec",
            "tier",
            "stored",
        ] {
            assert!(msg.get(key).is_some(), "missing message.{key}: {msg}");
        }
        assert_eq!(msg["outbound"], true);
        assert_eq!(msg["tier"], "FT8"); // default mode is FT8

        // Full round-trip back into the typed snapshot.
        let back: AppSnapshot = serde_json::from_value(v).expect("round-trips");
        assert_eq!(back.mycall, "K2DEF");
        assert_eq!(back.active_peer.as_deref(), Some("W9XYZ"));
    }
}
