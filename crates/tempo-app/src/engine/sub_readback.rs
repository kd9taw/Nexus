//! ⭐ THE SUB RECEIVER READ BACK — what the radio says its second receiver is doing.
//!
//! Until this module the Sub carried only what Nexus had told it ([`super::sub_controls`]: the
//! levels the radio accepted) and the one dial the engine knew (the uplink an acknowledged
//! satellite split wrote into the Sub band). This is the other direction: the Sub's dial, mode,
//! S-meter and receive levels as the RADIO reports them.
//!
//! ## Who reads, and how often ([`SubReadRoute`])
//! The radio loop reads; this module only says when, and keeps what came back. How a read
//! reaches the Sub decides how often it may run:
//!
//! - **[`SubReadRoute::Live`]** — the command names the Sub on the wire and nothing on the
//!   radio moves: the IC-7610's `25 01` / `26 01` and its band-directed `29 01 …` (CI-V
//!   Reference Guide A7380-7EX-4 pp. 9, 13). Read every [`SUB_LIVE_READ_MS`].
//! - **[`SubReadRoute::OnRequest`]** — every read SELECTS the Sub band, reads it and hands the
//!   selection back (the IC-9700, which has no band-directed form: A7508-3EX-4 stops at `28`).
//!   Operator ruling (2026-11-30): "On request, or slowly while the dial is still". So it runs
//!   when the operator presses Read, or — only when the operator chose
//!   [`SubReadMode::Slowly`] — every [`SUB_STILL_READ_MS`] once Main's dial has not moved for
//!   [`SUB_DIAL_STILL_MS`]: never at the normal poll rate, and never while the operator is
//!   tuning, because a MAIN DIAL turn that lands inside the Sub window tunes the Sub.
//!
//! ## The operator's choice ([`SubReadMode`], `Settings::sub_read_mode`)
//! Operator ruling (2026-12-01): "Add a choice, default 'On request only'". Each mode only turns
//! reads DOWN; none adds a command, and none touches a transmit path or the daemon's key gate:
//! - **Off** — nothing reads the Sub, on either route, not even Read ([`SubReadRefusal::Off`]).
//!   [`Engine::sub_read_ask`] still records the route, so the Sub row can say reads are off,
//!   and drops the last reading, which nothing refreshes any more.
//! - **On request only** (the default) — a read that moves the selection runs only on Read. A
//!   Live Sub moves nothing and reads on as before.
//! - **Slowly** — the slow read as well (the behaviour before the choice).
//!
//! [`sub_read_due`] is that rule, pure, so it is tested without a clock.
//!
//! ## What a reading is worth
//! A reading is the radio's word at the moment it was read. On a [`SubReadRoute::OnRequest`]
//! radio that can be minutes ago; the snapshot says which route served it so the cockpit can say
//! so. A level Nexus set on the Sub AFTER the read and the radio accepted is newer than the
//! reading and replaces it ([`Engine::note_sub_level_accepted`]).
//!
//! ## Whose Sub
//! Keyed to (radio id, Hamlib model), like the Sub's controls: a radio switch or a model edit
//! starts from nothing read, and a reading taken for one radio is never credited to another —
//! the loop reads with the engine lock released, so the answer carries the owner it was asked
//! for ([`SubReadAsk`]).
//!
//! ## ⛔ Display only
//! Nothing here reaches a transmit path or the licence gate. The gate judges the TX source from
//! what Nexus COMMANDED (`Engine::tx_source_verdict`); a Sub dial read back never becomes the
//! transmit frequency, and a test in this module holds the verdict unchanged by a reading.

use super::Engine;
use crate::dualrx;
pub use crate::settings::SubReadMode;

/// How often a [`SubReadRoute::Live`] Sub's read cycle starts, ms. The Sub row is a monitor, not
/// a tuning aid: once a second keeps its S-meter alive without adding a meter's worth of CAT
/// traffic to the bus Main's dial and meter already share. A cycle reads ONE [`SubItem`] per loop
/// tick, never all of them in one, so it never stacks six blocking reads into a tick that might
/// be the one before a key.
pub const SUB_LIVE_READ_MS: f64 = 1_000.0;

/// How often a [`SubReadRoute::OnRequest`] Sub is read on its own, ms, once the dial is still —
/// "slowly". Each read flips the radio's selection over and back once.
pub const SUB_STILL_READ_MS: f64 = 5_000.0;

/// How long Main's dial must have been still before a [`SubReadRoute::OnRequest`] Sub is read
/// without being asked, ms. A dial that moved inside this is a hand on the knob.
pub const SUB_DIAL_STILL_MS: f64 = 3_000.0;

/// How long after anything was last keyed a [`SubReadRoute::OnRequest`] window may open, ms —
/// the operator's Read too. A Phone operator in a quick exchange keys again within moments of
/// letting go, and a window that opened in that gap would hold their next key behind it.
pub const SUB_AFTER_UNKEY_MS: f64 = 1_500.0;

/// How old the Sub's S-meter may grow before it is no reading at all, ms: three Live cycles, or
/// on an [`SubReadRoute::OnRequest`] radio two slow reads after the dial settles. A radio that
/// stops answering the S-meter, or a Sub not read while the operator tunes, shows none rather
/// than the last signal it heard. The dial, mode and levels stay: they change only when someone
/// changes them.
pub fn sub_smeter_max_age_ms(route: SubReadRoute) -> f64 {
    match route {
        SubReadRoute::Live => 3.0 * SUB_LIVE_READ_MS,
        SubReadRoute::OnRequest => SUB_DIAL_STILL_MS + 2.0 * SUB_STILL_READ_MS,
    }
}

/// How a read reaches the Sub on the CAT path serving the radio — see the module note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubReadRoute {
    /// The Sub is named on the wire; nothing on the radio moves. Read at the loop's cadence.
    Live,
    /// Every read selects the Sub and hands the selection back. On request, or slowly while the
    /// dial is still.
    OnRequest,
}

/// One thing a Sub read asks the radio — one CAT command on a [`SubReadRoute::Live`] path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubItem {
    Dial,
    Mode,
    Smeter,
    RfGain,
    AfGain,
    Squelch,
}

impl SubItem {
    /// Every item, in the order a cycle reads them.
    pub const ALL: [SubItem; 6] = [
        SubItem::Dial,
        SubItem::Mode,
        SubItem::Smeter,
        SubItem::RfGain,
        SubItem::AfGain,
        SubItem::Squelch,
    ];

    /// The items worth asking a radio whose Sub the capability table credits with `stages`
    /// (D7): the dial, mode and S-meter always; RF gain only with its own front end; AF and
    /// squelch only with its own audio stage. A level of a stage nobody documented per receiver
    /// is not asked for — it would be read as the Sub's and might be the radio's.
    pub fn for_model(model: u32) -> Vec<SubItem> {
        use dualrx::{ReceiverId, RxStage, StageOwner};
        let own = |stage| dualrx::stage_on(model, ReceiverId::Sub, stage) == StageOwner::Own;
        SubItem::ALL
            .into_iter()
            .filter(|item| match item {
                SubItem::Dial | SubItem::Mode | SubItem::Smeter => true,
                SubItem::RfGain => own(RxStage::FrontEnd),
                SubItem::AfGain | SubItem::Squelch => own(RxStage::Audio),
            })
            .collect()
    }
}

/// What the radio reported about its Sub in one read. Every value is `None` where the radio
/// did not answer it or this path does not read it — never a zero.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SubReading {
    /// The Sub's dial, Hz.
    pub dial_hz: Option<u64>,
    /// The Sub's mode, in the names the rest of Nexus speaks (`USB`, `PKTUSB`, `FM`, `CW`…).
    pub mode: Option<String>,
    /// The Sub's S-meter, dB relative to S9.
    pub smeter_db: Option<i32>,
    /// RF (receive) gain, 0..1.
    pub rf_gain: Option<f32>,
    /// AF gain, 0..1.
    pub af_gain: Option<f32>,
    /// Squelch, 0..1.
    pub squelch: Option<f32>,
}

impl SubReading {
    /// Did the radio answer anything at all?
    pub fn is_empty(&self) -> bool {
        *self == SubReading::default()
    }

    /// `newer` laid over this reading: every value it answered replaces this one's, every value
    /// it did not answer keeps this one's. A Live cycle arrives one item at a time.
    pub fn merge(&mut self, newer: SubReading) {
        let SubReading {
            dial_hz,
            mode,
            smeter_db,
            rf_gain,
            af_gain,
            squelch,
        } = newer;
        self.dial_hz = dial_hz.or(self.dial_hz);
        self.mode = mode.or(self.mode.take());
        self.smeter_db = smeter_db.or(self.smeter_db);
        self.rf_gain = rf_gain.or(self.rf_gain);
        self.af_gain = af_gain.or(self.af_gain);
        self.squelch = squelch.or(self.squelch);
    }
}

/// Is a Sub read due now? Pure — the radio loop passes its clock.
///
/// - `mode`: the operator's choice. A selecting read runs on its own only under
///   [`SubReadMode::Slowly`]; [`SubReadMode::Off`] reads nothing, asked or not (the engine
///   offers no ask then, and this says the same).
/// - `requested`: the operator pressed Read. Due at once on either route.
/// - `last_read_ms`: when the last read went out, `None` before the first.
/// - `dial_still_ms`: how long Main's dial has not moved.
///
/// ⚠️ A REQUEST DOES NOT WAIVE THE LOOP'S OWN GATES. The loop asks this only when nothing is
/// keyed, no over is running and the CAT link is healthy; a request waits for those.
pub fn sub_read_due(
    route: SubReadRoute,
    mode: SubReadMode,
    requested: bool,
    now_ms: f64,
    last_read_ms: Option<f64>,
    dial_still_ms: f64,
) -> bool {
    if mode == SubReadMode::Off {
        return false;
    }
    if requested {
        return true;
    }
    let since = last_read_ms.map_or(f64::INFINITY, |t| now_ms - t);
    match route {
        SubReadRoute::Live => since >= SUB_LIVE_READ_MS,
        SubReadRoute::OnRequest => {
            mode == SubReadMode::Slowly
                && dial_still_ms >= SUB_DIAL_STILL_MS
                && since >= SUB_STILL_READ_MS
        }
    }
}

/// Why a Read request was refused — each a reason no read could reach the Sub.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubReadRefusal {
    /// No Sub offered for this radio (UNKNOWN is never an offer, D3).
    NoSub,
    /// The CAT path serving the radio cannot read the Sub, or the radio loop has not said yet.
    NoRoute,
    /// The operator turned Sub reads off ([`SubReadMode::Off`]).
    Off,
}

impl std::fmt::Display for SubReadRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SubReadRefusal::NoSub => f.write_str("this radio has no sub receiver Nexus can read"),
            SubReadRefusal::NoRoute => f.write_str("this connection cannot read the sub receiver"),
            SubReadRefusal::Off => f.write_str(
                "reading the sub receiver is turned off (Settings ▸ Radio ▸ More radio settings, Read the sub receiver)",
            ),
        }
    }
}

/// One read the loop is about to make: whose Sub it is for, and whether the operator asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SubReadAsk {
    owner: (u32, u32),
    /// The operator pressed Read and nothing has answered it yet.
    pub requested: bool,
    /// How this path reaches the Sub.
    pub route: SubReadRoute,
    /// The operator's choice ([`SubReadMode`]); never [`SubReadMode::Off`], which offers no ask.
    pub mode: SubReadMode,
}

/// The Sub's read-back state for one (radio id, Hamlib model).
#[derive(Debug, Default)]
pub struct SubReadback {
    owner: Option<(u32, u32)>,
    /// How the CAT path serving this radio reads the Sub — the loop's answer; `None` = it cannot,
    /// or has not said.
    route: Option<SubReadRoute>,
    /// The operator pressed Read.
    requested: bool,
    /// The last reading the radio answered.
    reading: Option<SubReading>,
    /// The radio itself says it has a second receiver: an SDR program on TCI reporting two
    /// transceivers (`TciDaemon::second_receiver`). See [`Engine::observe_second_receiver`].
    reported: bool,
}

impl SubReadback {
    fn for_owner(&mut self, owner: (u32, u32)) -> &mut Self {
        if self.owner != Some(owner) {
            *self = SubReadback {
                owner: Some(owner),
                ..SubReadback::default()
            };
        }
        self
    }

    fn of(&self, owner: (u32, u32)) -> Option<&Self> {
        (self.owner == Some(owner)).then_some(self)
    }
}

impl Engine {
    fn sub_read_owner(&self) -> (u32, u32) {
        (self.settings.active_radio, self.settings.rig_model)
    }

    /// Is a Sub offered for the radio in play: the capability table's offer (independent
    /// receivers with a vendor citation, D2), or the radio's own report of a second receiver
    /// ([`Self::observe_second_receiver`]).
    pub(super) fn sub_offered(&self) -> bool {
        dualrx::sub_receiver_offered(self.settings.rig_model) || self.sub_reported_by_radio()
    }

    /// The radio itself reports a second receiver: an SDR program on TCI with two transceivers.
    pub(super) fn sub_reported_by_radio(&self) -> bool {
        self.sub_readback
            .of(self.sub_read_owner())
            .is_some_and(|rb| rb.reported)
    }

    /// The radio loop's word, every poll: does the radio ITSELF report a second receiver (an SDR
    /// program on TCI saying `trx_count` is two or more)? That is a statement from the radio, the
    /// one kind of source besides a vendor manual this model takes for a Sub (D3): the Sub is
    /// then offered for display, with every stage UNKNOWN (no statement says what it owns), so no
    /// control is offered on it. A radio that stops saying so loses its Sub and its reading.
    pub fn observe_second_receiver(&mut self, reported: bool) {
        let owner = self.sub_read_owner();
        let rb = self.sub_readback.for_owner(owner);
        if rb.reported && !reported {
            rb.reading = None;
        }
        rb.reported = reported;
    }

    /// The operator's Read: read the Sub on the next tick the loop may. Refused where no read
    /// could reach it.
    pub fn request_sub_read(&mut self) -> Result<(), SubReadRefusal> {
        let owner = self.sub_read_owner();
        if !self.sub_offered() {
            return Err(SubReadRefusal::NoSub);
        }
        let off = self.settings.sub_read_mode == SubReadMode::Off;
        let rb = self.sub_readback.for_owner(owner);
        if rb.route.is_none() {
            return Err(SubReadRefusal::NoRoute);
        }
        if off {
            return Err(SubReadRefusal::Off);
        }
        rb.requested = true;
        Ok(())
    }

    /// The radio loop's side, every poll: record how the CAT path serving the radio reads the
    /// Sub (`None` = it cannot), and say what a read now would be for. `None` back = nothing to
    /// read: no Sub offered, no route, or the operator turned Sub reads off
    /// ([`SubReadMode::Off`], whose route is still recorded so the Sub row can say so). A path
    /// that cannot read, or may not, forgets the last reading, so a value nothing can refresh is
    /// never shown as the radio's.
    pub fn sub_read_ask(&mut self, route: Option<SubReadRoute>) -> Option<SubReadAsk> {
        let owner = self.sub_read_owner();
        let offered = self.sub_offered();
        let mode = self.settings.sub_read_mode;
        let rb = self.sub_readback.for_owner(owner);
        let route = route.filter(|_| offered);
        rb.route = route;
        if route.is_none() || mode == SubReadMode::Off {
            rb.reading = None;
            rb.requested = false;
        }
        if mode == SubReadMode::Off {
            return None;
        }
        Some(SubReadAsk {
            owner,
            requested: rb.requested,
            route: route?,
            mode,
        })
    }

    /// What the radio answered to the read `ask` was for, laid over the last reading: a value it
    /// answered replaces the old one, a value it did not keeps it. `None` (no answer, or a
    /// selection the radio would not hand back) keeps the whole last reading. A request is
    /// answered either way, so a radio that does not answer is not asked again on every tick.
    pub fn observe_sub_reading(&mut self, ask: SubReadAsk, reading: Option<SubReading>) {
        if self.sub_read_owner() != ask.owner || self.sub_readback.owner != Some(ask.owner) {
            return; // a radio switch landed while the loop read: not this radio's Sub
        }
        let rb = &mut self.sub_readback;
        if ask.requested {
            rb.requested = false;
        }
        if let Some(r) = reading.filter(|r| !r.is_empty()) {
            rb.reading.get_or_insert_with(SubReading::default).merge(r);
        }
    }

    /// The Sub's S-meter has grown too old to show ([`sub_smeter_max_age_ms`], the radio loop's
    /// clock): drop it from the reading, and keep the rest.
    pub fn forget_sub_smeter(&mut self) {
        let owner = self.sub_read_owner();
        if let Some(r) = self
            .sub_readback
            .owner
            .filter(|o| *o == owner)
            .and(self.sub_readback.reading.as_mut())
        {
            r.smeter_db = None;
        }
    }

    /// A Sub level the radio ACCEPTED from Nexus is newer than any reading taken before it.
    pub(super) fn note_sub_level_accepted(&mut self, token: &str, value: f32) {
        let owner = self.sub_read_owner();
        let Some(r) = self
            .sub_readback
            .owner
            .filter(|o| *o == owner)
            .and(self.sub_readback.reading.as_mut())
        else {
            return;
        };
        match token {
            "RF" => r.rf_gain = Some(value),
            "AF" => r.af_gain = Some(value),
            "SQL" => r.squelch = Some(value),
            _ => {}
        }
    }

    /// The last reading of the radio in play's Sub.
    pub fn sub_reading(&self) -> Option<&SubReading> {
        self.sub_readback
            .of(self.sub_read_owner())
            .and_then(|rb| rb.reading.as_ref())
    }

    /// How the CAT path serving the radio in play reads its Sub — `None` = it cannot, or the
    /// loop has not said.
    pub fn sub_read_route(&self) -> Option<SubReadRoute> {
        self.sub_readback
            .of(self.sub_read_owner())
            .and_then(|rb| rb.route)
    }

    /// The operator pressed Read and the loop has not answered it yet.
    pub fn sub_read_pending(&self) -> bool {
        self.sub_readback
            .of(self.sub_read_owner())
            .is_some_and(|rb| rb.requested)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dualrx::ReceiverId;
    use crate::engine::tx_gate_table::station;

    fn reading(hz: u64) -> SubReading {
        SubReading {
            dial_hz: Some(hz),
            mode: Some("FM".into()),
            smeter_db: Some(-27),
            rf_gain: Some(0.12),
            af_gain: Some(0.20),
            squelch: Some(0.94),
        }
    }

    /// The rule of when: a Live Sub on the loop's cadence; an IC-9700's only on request or
    /// slowly with the dial still — never while the knob is moving, whatever the clock says.
    #[test]
    fn a_selecting_sub_is_read_only_on_request_or_slowly_while_the_dial_is_still() {
        use SubReadMode::Slowly;
        use SubReadRoute::*;
        // Live: the first read at once, then once a second.
        assert!(sub_read_due(Live, Slowly, false, 0.0, None, 0.0));
        assert!(!sub_read_due(Live, Slowly, false, 999.0, Some(0.0), 0.0));
        assert!(sub_read_due(Live, Slowly, false, 1_000.0, Some(0.0), 0.0));
        // On request: a press is due at once, dial moving or not.
        assert!(sub_read_due(OnRequest, Slowly, true, 10.0, Some(0.0), 0.0));
        // …and nothing else is due while the dial moves, however long since the last read.
        for still in [0.0, 1_000.0, 2_999.0] {
            assert!(
                !sub_read_due(OnRequest, Slowly, false, 1e9, Some(0.0), still),
                "dial still only {still} ms"
            );
        }
        // Still: slowly — once per SUB_STILL_READ_MS, never at the Live cadence.
        assert!(sub_read_due(OnRequest, Slowly, false, 0.0, None, 3_000.0));
        assert!(!sub_read_due(
            OnRequest,
            Slowly,
            false,
            1_000.0,
            Some(0.0),
            60_000.0
        ));
        assert!(!sub_read_due(
            OnRequest,
            Slowly,
            false,
            4_999.0,
            Some(0.0),
            60_000.0
        ));
        assert!(sub_read_due(
            OnRequest,
            Slowly,
            false,
            5_000.0,
            Some(0.0),
            60_000.0
        ));
    }

    /// ⭐ THE OPERATOR'S CHOICE (ruling 2026-12-01). "On request only", the default: an IC-9700's
    /// Sub is read on Read and never on its own, however long the dial sits still; a Live Sub
    /// moves nothing and reads on. "Off": nothing is due, a Read included, on either route.
    #[test]
    fn the_choice_turns_the_slow_read_off_by_default_and_every_read_off_when_off() {
        use SubReadRoute::*;
        assert_eq!(SubReadMode::default(), SubReadMode::OnRequest);
        let on_request = SubReadMode::OnRequest;
        // On request only: a press is due at once…
        assert!(sub_read_due(
            OnRequest,
            on_request,
            true,
            10.0,
            Some(0.0),
            0.0
        ));
        // …and nothing else, however still the dial and however long since the last read.
        for (now, last, still) in [
            (0.0, None, 3_000.0),
            (5_000.0, Some(0.0), 60_000.0),
            (1e9, Some(0.0), 1e9),
        ] {
            assert!(
                !sub_read_due(OnRequest, on_request, false, now, last, still),
                "an unasked selecting read at {now} ms"
            );
        }
        // A Live Sub moves nothing: it reads on its cadence as before.
        assert!(sub_read_due(Live, on_request, false, 0.0, None, 0.0));
        assert!(sub_read_due(
            Live,
            on_request,
            false,
            1_000.0,
            Some(0.0),
            0.0
        ));
        // Off: nothing, asked or not, on either route.
        for route in [Live, OnRequest] {
            for requested in [false, true] {
                assert!(!sub_read_due(
                    route,
                    SubReadMode::Off,
                    requested,
                    1e9,
                    None,
                    1e9
                ));
            }
        }
    }

    /// Off in the engine: Read is refused with its own reason, the loop is offered no ask, the
    /// last reading is dropped (nothing refreshes it), and the route is still recorded so the Sub
    /// row can say reads are off. Turned back on, Read works again.
    #[test]
    fn off_refuses_read_offers_no_ask_and_drops_the_reading() {
        let mut e = station(3081, "general", "phone", 145.500, "2m", "FM"); // IC-9700
        let ask = e
            .sub_read_ask(Some(SubReadRoute::OnRequest))
            .expect("offered");
        assert_eq!(ask.mode, SubReadMode::OnRequest, "the default");
        e.observe_sub_reading(ask, Some(reading(435_100_000)));
        assert_eq!(e.request_sub_read(), Ok(()));
        e.settings.sub_read_mode = SubReadMode::Off;
        assert!(e.sub_read_ask(Some(SubReadRoute::OnRequest)).is_none());
        assert!(!e.sub_read_pending(), "a pending press is dropped too");
        assert_eq!(e.request_sub_read(), Err(SubReadRefusal::Off));
        assert!(e.sub_reading().is_none(), "nothing refreshes it any more");
        assert_eq!(e.sub_read_route(), Some(SubReadRoute::OnRequest));
        let dto = e.receivers_dto();
        assert_eq!(dto.sub_read_mode, Some(SubReadMode::Off));
        assert!(e.receivers().sub.expect("Sub").dial_mhz.is_none());
        e.settings.sub_read_mode = SubReadMode::Slowly;
        let ask = e
            .sub_read_ask(Some(SubReadRoute::OnRequest))
            .expect("on again");
        assert_eq!(ask.mode, SubReadMode::Slowly);
        assert_eq!(e.request_sub_read(), Ok(()));
    }

    /// ⭐ A READING FILLS THE SUB — dial, band, mode, S-meter and levels — and Main is untouched.
    #[test]
    fn a_reading_fills_the_sub_and_leaves_main_alone() {
        let mut e = station(3081, "general", "phone", 145.500, "2m", "FM"); // IC-9700
        let main_before = e.receivers().main;
        let ask = e
            .sub_read_ask(Some(SubReadRoute::OnRequest))
            .expect("offered");
        e.observe_sub_reading(ask, Some(reading(435_100_000)));
        let rs = e.receivers();
        let sub = rs.sub.expect("IC-9700 Sub");
        assert_eq!(sub.dial_mhz, Some(435.1));
        assert_eq!(sub.band.as_deref(), Some("70cm"));
        assert_eq!(sub.rig_mode.as_deref(), Some("FM"));
        assert_eq!(sub.smeter_db, Some(-27));
        assert_eq!(sub.rf_gain, Some(0.12));
        assert_eq!(rs.main, main_before, "Main is not the Sub");
        // The snapshot says how it was read.
        let dto = e.receivers_dto();
        assert_eq!(
            dto.sub_read_route,
            Some(crate::dto::SubReadRouteDto::OnRequest)
        );
        assert_eq!(dto.sub_read_pending, Some(false));
    }

    /// A Read press is refused where nothing could answer it, and answered once.
    #[test]
    fn a_read_request_is_refused_without_a_route_and_answered_once() {
        let mut e = station(3081, "general", "phone", 145.500, "2m", "FM");
        assert_eq!(
            e.request_sub_read(),
            Err(SubReadRefusal::NoRoute),
            "loop not said"
        );
        assert!(e.sub_read_ask(None).is_none());
        assert_eq!(
            e.request_sub_read(),
            Err(SubReadRefusal::NoRoute),
            "no route"
        );
        let _ = e.sub_read_ask(Some(SubReadRoute::OnRequest));
        assert_eq!(e.request_sub_read(), Ok(()));
        assert!(e.sub_read_pending());
        let ask = e.sub_read_ask(Some(SubReadRoute::OnRequest)).unwrap();
        assert!(ask.requested);
        e.observe_sub_reading(ask, None); // the radio did not answer
        assert!(
            !e.sub_read_pending(),
            "answered, so not asked on every tick"
        );
        // One receiver: no Sub to read.
        let mut one = station(3073, "general", "phone", 14.250, "20m", "USB");
        assert_eq!(one.request_sub_read(), Err(SubReadRefusal::NoSub));
        assert!(
            one.sub_read_ask(Some(SubReadRoute::Live)).is_none(),
            "no Sub offered"
        );
    }

    /// A reading belongs to the radio it was taken from; a path that can no longer read
    /// forgets it; a later accepted level replaces the read one.
    #[test]
    fn a_reading_is_the_radios_it_was_read_from_and_no_staler_than_a_write() {
        let mut e = station(3078, "general", "phone", 14.250, "20m", "USB"); // IC-7610
        let ask = e.sub_read_ask(Some(SubReadRoute::Live)).unwrap();
        e.settings.rig_model = 3081; // a model edit lands while the loop reads
        e.observe_sub_reading(ask, Some(reading(7_100_000)));
        assert!(e.sub_reading().is_none(), "not credited to the new radio");
        e.settings.rig_model = 3078;
        assert!(e.sub_reading().is_none(), "…nor kept for the old one");

        let ask = e.sub_read_ask(Some(SubReadRoute::Live)).unwrap();
        e.observe_sub_reading(ask, Some(reading(7_100_000)));
        assert_eq!(e.receivers().sub.unwrap().af_gain, Some(0.20));
        // The operator sets the Sub's AF and the radio takes it: newer than the read.
        let _ = e.take_sub_level_requests(true);
        e.request_sub_level(super::super::sub_controls::SubLevel::Af, 0.6)
            .unwrap();
        for w in e.take_sub_level_requests(true) {
            e.observe_sub_level(w, true);
        }
        assert_eq!(e.receivers().sub.unwrap().af_gain, Some(0.6));
        // An empty reading changes nothing.
        let ask = e.sub_read_ask(Some(SubReadRoute::Live)).unwrap();
        e.observe_sub_reading(ask, Some(SubReading::default()));
        assert_eq!(e.receivers().sub.unwrap().dial_mhz, Some(7.1));
        // The route goes (a CAT path that cannot read): the reading goes with it.
        assert!(e.sub_read_ask(None).is_none());
        assert_eq!(e.receivers().sub.unwrap().dial_mhz, None);
    }

    /// A Live cycle lands one item at a time: each answer replaces its own value and no other.
    #[test]
    fn a_reading_arrives_item_by_item_and_a_silent_item_keeps_its_last_value() {
        let mut e = station(3078, "general", "phone", 14.250, "20m", "USB"); // IC-7610
        let mut land = |r: SubReading| {
            let ask = e.sub_read_ask(Some(SubReadRoute::Live)).unwrap();
            e.observe_sub_reading(ask, Some(r));
        };
        land(reading(7_100_000));
        land(SubReading {
            smeter_db: Some(5),
            ..SubReading::default()
        });
        land(SubReading {
            dial_hz: Some(7_150_000),
            ..SubReading::default()
        });
        let r = e.sub_reading().unwrap();
        assert_eq!(r.dial_hz, Some(7_150_000));
        assert_eq!(r.smeter_db, Some(5));
        assert_eq!(r.mode.as_deref(), Some("FM"), "not asked again, kept");
        assert_eq!(r.af_gain, Some(0.20));
        // Too old to show (the loop's clock says so): the S-meter goes, nothing else does.
        e.forget_sub_smeter();
        let r = e.sub_reading().unwrap();
        assert_eq!(r.smeter_db, None);
        assert_eq!(r.dial_hz, Some(7_150_000));
        // The S-meter's age limit: a few Live cycles; on an OnRequest radio, longer than the slow
        // read's own cadence, so a still dial's reading never flickers out between reads.
        assert_eq!(sub_smeter_max_age_ms(SubReadRoute::Live), 3_000.0);
        assert!(
            sub_smeter_max_age_ms(SubReadRoute::OnRequest) > SUB_DIAL_STILL_MS + SUB_STILL_READ_MS
        );
    }

    /// D7 decides what is asked: an IC-7610's Sub every item; an IC-9700's no AF or squelch (no
    /// vendor statement of its own audio stage); a radio with no Sub, the always-items only.
    #[test]
    fn only_the_levels_the_subs_own_stages_carry_are_read() {
        use SubItem::*;
        assert_eq!(SubItem::for_model(3078), SubItem::ALL.to_vec(), "IC-7610");
        assert_eq!(
            SubItem::for_model(3081),
            vec![Dial, Mode, Smeter, RfGain],
            "IC-9700"
        );
        assert_eq!(SubItem::for_model(1040), SubItem::ALL.to_vec(), "FTDX101D");
    }

    /// C5: an SDR program on TCI that reports two transceivers gets a Sub — display only, every
    /// stage unknown, no control offered — and loses it the moment it stops saying so.
    #[test]
    fn a_tci_program_with_two_transceivers_shows_its_second_as_the_sub() {
        // A radio the capability table offers no Sub for (an IC-7300's number, as a TCI radio
        // may carry any model).
        let mut e = station(3073, "general", "phone", 14.250, "20m", "USB");
        assert!(e.receivers().sub.is_none());
        e.observe_second_receiver(true);
        let rs = e.receivers();
        let sub = rs
            .sub
            .expect("the program says it has a second transceiver");
        assert_eq!(rs.sub_capability, dualrx::CapState::Present);
        assert_eq!(
            sub.stages,
            super::super::receivers::RxStages {
                front_end: dualrx::StageOwner::Unknown,
                dsp: dualrx::StageOwner::Unknown,
                audio: dualrx::StageOwner::Unknown,
            },
            "nothing says what the second transceiver owns"
        );
        let ask = e.sub_read_ask(Some(SubReadRoute::Live)).expect("offered");
        e.observe_sub_reading(ask, Some(reading(7_074_000)));
        assert_eq!(e.receivers().sub.unwrap().dial_mhz, Some(7.074));
        // No control: the Sub's levels are refused, whatever the route.
        assert!(e
            .request_sub_level(super::super::sub_controls::SubLevel::Af, 0.5)
            .is_err());
        // The program now says one transceiver: no Sub, no reading.
        e.observe_second_receiver(false);
        assert!(e.receivers().sub.is_none());
        assert!(e.sub_reading().is_none());
        assert!(e.sub_read_ask(Some(SubReadRoute::Live)).is_none());
    }

    /// ⛔ THE LICENCE GATE DOES NOT READ THE SUB'S READ-BACK. A Sub read on a frequency the
    /// licence does not cover changes neither the TX source nor its verdict.
    #[test]
    fn a_sub_reading_never_moves_the_licence_gate() {
        // Technician on 20 m phone: Main is outside privileges; the Sub reads 2 m, inside.
        let mut e = station(3078, "technician", "phone", 14.250, "20m", "USB");
        let before = e.tx_source_verdict();
        let ask = e.sub_read_ask(Some(SubReadRoute::Live)).unwrap();
        e.observe_sub_reading(ask, Some(reading(146_520_000)));
        assert_eq!(
            e.tx_source_verdict(),
            before,
            "the same source, the same verdict"
        );
        assert_eq!(before.source, ReceiverId::Main);
        // …and the other way: a General on 20 m phone, the Sub reading somewhere unlicensed.
        let mut e = station(3078, "general", "phone", 14.250, "20m", "USB");
        let before = e.tx_source_verdict();
        let ask = e.sub_read_ask(Some(SubReadRoute::Live)).unwrap();
        e.observe_sub_reading(ask, Some(reading(14_160_000)));
        assert_eq!(e.tx_source_verdict(), before);
        assert!(before.tx_allowed);
    }
}
