//! One radio intent owned by the existing radio worker. Preparation never
//! changes station state; only fresh, matching hardware readings permit the
//! native commit. Frequency/section changes also save Settings; tier selection
//! keeps native live-state semantics. A failed/expired intent is never replayed.
use super::{DecoderMutation, Engine};
use crate::dto::Tier;
use crate::remote_control::{Completion, Evidence, Outcome, Permit, Reason, WritePermission};
use crate::settings::writer::SettingsWriter;
use crate::settings::OperatingMode;
use std::path::PathBuf;
use std::sync::TryLockError;
use std::time::Instant;

mod dsp;
mod filter;
mod level;
pub use level::RadioLevel;
mod aprs;
mod phone_mode;
mod recall;
mod repeater;
mod scope;
pub use scope::{RemoteScope, ScopeFamily, ICOM_SCOPE_SPANS_HZ, YAESU_SCOPE_HALF_SPANS_HZ};
mod split;
mod spot;
mod sub_level;
mod workspace;
pub use dsp::{AgcSpeed, ReceiverDsp, ReceiverFunction};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Workspace {
    Ft,
    Tempo,
    Js8,
}

enum Intent {
    Level {
        mode: OperatingMode,
        level: RadioLevel,
        expected: f32,
        value: f32,
        expected_native: Option<f32>,
    },
    PhoneMode {
        expected_override: Option<String>,
        override_mode: Option<String>,
        expected_native_mode: String,
        expected_cat_mode: String,
    },
    Frequency,
    Spot {
        mode: String,
        call: String,
    },
    /// FT8/FT4 Work: `original` is the tier admission saw; a later local pick retires it.
    DigitalSpot {
        tier: Tier,
        original: Tier,
        call: String,
    },
    /// An FM repeater tune: the machine the browser asked for (`offset_override` as the desktop
    /// verb takes it, `offset` as the rig will key it) and the input that offset transmits on.
    Repeater {
        shift: String,
        offset_override: i64,
        offset: i64,
        tone: f32,
        input_mhz: f64,
    },
    /// An APRS tune: a regional APRS channel on 2 m FM simplex, exactly as the desktop's pick.
    Aprs,
    /// A memory recall: the section, the Settings patch the desktop recall writes (phone mode and
    /// an FM machine as `(shift, offset override, tone)`), the memory's own sideband, the FM tuple
    /// the rig will key and, for an FM machine, the input that tuple transmits on.
    Recall {
        section: String,
        phone_mode: Option<String>,
        fm: Option<(String, i64, f32)>,
        sideband: Option<String>,
        repeater: Option<(String, i64, f32)>,
        input_mhz: Option<f64>,
    },
    FilterWidth {
        mode: OperatingMode,
        expected: u32,
        hz: u32,
    },
    ReceiverDsp {
        mode: OperatingMode,
        expected: ReceiverDsp,
        value: ReceiverDsp,
    },
    Band {
        mode: String,
    },
    Tier(Tier),
    Workspace {
        workspace: Workspace,
        tier: Tier,
        follow_frequency: bool,
    },
    Mode {
        mode: String,
        follow_frequency: bool,
    },
}

impl Intent {
    /// Browser retunes whose own QSY ends a channel hold (FM repeater or APRS) that a remote tune set.
    fn crosses_remote_fm_hold(&self) -> bool {
        matches!(
            self,
            Intent::Frequency
                | Intent::Spot { .. }
                | Intent::DigitalSpot { .. }
                | Intent::Band { .. }
                | Intent::Mode { .. }
                | Intent::Repeater { .. }
                | Intent::Recall { .. }
                | Intent::Aprs
        )
    }
}

struct Target {
    hz: u64,
    mode: String,
    band: String,
    sideband: String,
    power_limit: Option<f32>,
    intent: Intent,
}

pub struct Request {
    expected_hz: u64,
    expected_mode: String,
    target_hz: u64,
    target_mode: String,
    band: String,
    sideband: String,
    power_limit: Option<f32>,
    expected_power: Option<f32>,
    repeater: Option<(String, i64, f32)>,
    intent: Intent,
    radio: u32,
    connection: u64,
    prior_read: u64,
    permission: WritePermission,
    completion: Completion,
}

impl Engine {
    /// Installed by the native host, never supplied over Remote. Tests and
    /// embedded hosts must explicitly provide their own isolated settings file.
    pub fn configure_remote_settings_store(&mut self, path: PathBuf) {
        self.remote_actuation.revoke();
        self.remote_settings_path = Some(path);
    }

    pub(super) fn remote_radio_idle(&self) -> Result<(), Reason> {
        self.remote_radio_idle_with(false)
    }

    /// A browser retune (frequency, band, mode, Work, repeater): the same checks, except that the
    /// FM channel hold a committed remote repeater tune set does not strand that browser. Its QSY
    /// ends the hold exactly as the desktop's own does. Every other hold still refuses.
    pub(super) fn remote_radio_retune_idle(&self) -> Result<(), Reason> {
        self.remote_radio_idle_with(true)
    }

    fn remote_radio_idle_with(&self, retune: bool) -> Result<(), Reason> {
        if self.tx_enabled() || self.tx_owner().is_some() || self.sstv_in_flight() {
            return Err(Reason::StationBusy);
        }
        self.remote_save_idle()?;
        self.remote_radio_context_check(retune)
    }

    fn remote_radio_context_check(&self, retune: bool) -> Result<(), Reason> {
        if self.remote_settings_path.is_none() {
            return Err(Reason::UnsupportedAction);
        }
        // These contexts require their own transaction: do not silently clear
        // a held channel, split, pending local retune or radio-routing intent.
        if self.sat_dial_owner.is_some()
            || self.sat_mode.is_some()
            // An APRS context a committed remote APRS tune set does not strand that browser either.
            || (self.aprs_fm && !(retune && self.remote_aprs_hold_matches()))
            || (self.fm_channel && !(retune && self.remote_fm_hold_matches()))
            // The same remote tune parked its band (machinery provenance). An operator retune ends
            // that park exactly as the desktop's own QSY does; any other park still refuses.
            || (self.machinery_park.is_some()
                && !(retune
                    && (self.remote_fm_hold_matches() || self.remote_aprs_hold_matches())
                    && self.machinery_park.as_deref() == Some(self.settings.band.as_str())))
            || self.split_tx_mhz.is_some()
            || self.split_dirty
            || self.observed_split.is_some_and(|s| s.0)
            || self.route_intent.is_some()
            || self.route_target.is_some()
            || self.rit_dirty
            || self.xit_dirty
            || self.vfo_dirty
            || self.immediate_retune
            || self.cat_port_hold()
        {
            return Err(Reason::StationBusy);
        }
        Ok(())
    }

    // Same bandless, peg and station routing rules as the native QSY owner.
    pub(super) fn remote_frequency_route(&self, dial_mhz: f64, band: &str) -> Option<u32> {
        if self.settings.radio_pegged {
            return None;
        }
        let mode = self.route_mode(band, dial_mhz);
        if band.is_empty() {
            self.settings.route_radio_bandless(mode)
        } else {
            self.settings.route_radio(band, mode)
        }
    }

    pub fn queue_remote_frequency(
        &mut self,
        dial_mhz: f64,
        band: &str,
        sideband: &str,
        connection: u64,
        permit: Permit,
    ) -> Result<Completion, Reason> {
        self.remote_radio_retune_idle()?;
        if !dial_mhz.is_finite()
            || !(0.0..=250000.0).contains(&dial_mhz)
            || crate::bandplan::band_for_dial(dial_mhz).unwrap_or("") != band
            || !matches!(sideband, "USB" | "LSB" | "FM" | "AM")
        {
            return Err(Reason::InvalidAction);
        }
        let target_hz = (dial_mhz * 1e6).round() as u64;
        let dial_mhz = target_hz as f64 / 1e6;
        if target_hz == 0 || crate::bandplan::band_for_dial(dial_mhz).unwrap_or("") != band {
            return Err(Reason::InvalidAction);
        }
        if let Some(id) = self
            .remote_frequency_route(dial_mhz, band)
            .filter(|id| *id != self.settings.active_radio)
        {
            return self
                .queue_remote_routed_frequency(id, dial_mhz, band, sideband, connection, permit);
        }
        let target_mode = if self.settings.operating_mode == OperatingMode::Phone
            && !self.context_band_transition(band).0
        {
            self.sideband_override
                .clone()
                .unwrap_or_else(|| self.settings.rig_mode_at(dial_mhz, sideband))
        } else {
            self.settings.rig_mode_at(dial_mhz, sideband)
        };
        self.queue_remote_target(
            Target {
                hz: target_hz,
                mode: target_mode,
                band: band.into(),
                sideband: sideband.into(),
                power_limit: None,
                intent: Intent::Frequency,
            },
            connection,
            permit,
        )
    }

    pub fn queue_remote_band(
        &mut self,
        band: &str,
        mode: &str,
        connection: u64,
        permit: Permit,
    ) -> Result<Completion, Reason> {
        self.remote_radio_retune_idle()?;
        let om = match mode {
            "cw" => OperatingMode::Cw,
            "phone" => OperatingMode::Phone,
            _ => return Err(Reason::InvalidAction),
        };
        if self.settings.operating_mode != om || self.source_kind != crate::dto::SourceKind::Native
        {
            return Err(Reason::ContextChanged);
        }
        if !crate::bandplan::licensed_bands(self.settings.license_class, om)
            .iter()
            .any(|c| c.band == band)
        {
            return Err(Reason::InvalidAction);
        }
        if self.band_pick_stays(band, om) {
            // The band the radio is on: done, with nothing for the radio, as at the station.
            if self
                .remote_radio_command
                .as_ref()
                .is_some_and(|r| matches!(r.completion.outcome(), Outcome::Pending))
            {
                return Err(Reason::StationBusy);
            }
            self.remote_radio_link(connection)?;
            let receipt = Completion::guarded(permit);
            receipt.finish(Outcome::Applied {
                evidence: Evidence::ReceiverState,
            });
            return Ok(receipt);
        }
        let (dial, sideband) = self
            .prepare_band_pick(band, om)
            .ok_or(Reason::UnsupportedAction)?;
        // The existing frequency transaction owns routing, authority, mode and
        // readback. Only its final verb differs: native pick must bank/recall.
        let routed = self
            .remote_frequency_route(dial, band)
            .is_some_and(|id| id != self.settings.active_radio);
        let receipt = self.queue_remote_frequency(dial, band, &sideband, connection, permit)?;
        if routed {
            self.remote_radio_selection
                .as_mut()
                .expect("queued routed frequency")
                .bind_band_pick(mode);
        } else {
            self.remote_radio_command
                .as_mut()
                .expect("queued frequency")
                .intent = Intent::Band { mode: mode.into() };
        }
        Ok(receipt)
    }

    pub fn queue_remote_mode(
        &mut self,
        mode: &str,
        follow_frequency: bool,
        connection: u64,
        permit: Permit,
    ) -> Result<Completion, Reason> {
        self.remote_radio_retune_idle()?;
        if !matches!(mode, "digital" | "phone" | "cw" | "rtty" | "keyboard") {
            return Err(Reason::InvalidAction);
        }
        if self.source_kind != crate::dto::SourceKind::Native {
            return Err(Reason::UnsupportedAction);
        }
        let entry = self.prepare_mode_entry(mode, follow_frequency);
        // A temporary policy projection only: never apply/save this clone over
        // the live station. Commit calls the existing native verb under its lock.
        let mut projected = self.settings.clone();
        projected.operating_mode = entry.mode;
        if let Some((dial, sideband)) = &entry.frequency {
            projected.dial_mhz = *dial;
            projected.sideband = sideband.clone();
        } else if entry.mode == OperatingMode::Digital
            && projected.sideband.eq_ignore_ascii_case("LSB")
        {
            projected.sideband = "USB".into();
        }
        let mode_override = (entry.mode == OperatingMode::Phone)
            .then_some(self.sideband_override.as_deref())
            .flatten();
        let target_mode = mode_override
            .map(str::to_string)
            .unwrap_or_else(|| projected.rig_mode());
        let ceiling = if mode_override.is_some_and(|m| m.eq_ignore_ascii_case("AM")) {
            projected.rf_power_ceiling_am()
        } else {
            projected.rf_power_ceiling()
        };
        let power_limit = (ceiling < 1.0).then(|| self.rf_power_under(ceiling));
        if power_limit.is_some_and(|p| !p.is_finite() || !(0.0..=1.0).contains(&p)) {
            return Err(Reason::ReadingUnavailable);
        }
        // Native section entry routes only through its optional QSY. Merely
        // entering a section with follow-frequency off keeps the active radio.
        if entry.frequency.is_some() && !projected.radio_pegged {
            if let Some(id) = projected
                .route_radio(
                    &projected.band,
                    self.route_mode_for(&projected.band, projected.dial_mhz, entry.mode),
                )
                .filter(|id| *id != projected.active_radio)
            {
                return self.queue_remote_routed_mode(
                    id,
                    mode,
                    follow_frequency,
                    power_limit,
                    connection,
                    permit,
                );
            }
        }
        self.queue_remote_target(
            Target {
                hz: projected.dial_hz(),
                mode: target_mode,
                band: projected.band,
                sideband: projected.sideband,
                power_limit,
                intent: Intent::Mode {
                    mode: mode.into(),
                    follow_frequency,
                },
            },
            connection,
            permit,
        )
    }

    pub fn queue_remote_tier(
        &mut self,
        tier: Tier,
        connection: u64,
        permit: Permit,
    ) -> Result<Completion, Reason> {
        self.remote_radio_idle()?;
        if !permit.valid(Instant::now()) {
            return Err(Reason::AuthorityExpired);
        }
        if self.source_kind != crate::dto::SourceKind::Native
            || self.settings.operating_mode != OperatingMode::Digital
        {
            return Err(Reason::UnsupportedAction);
        }
        if self.tier() == tier {
            // Native same-tier selection is a complete no-op, including when
            // the operator has tuned away from the tier's default channel.
            if self
                .remote_radio_command
                .as_ref()
                .is_some_and(|r| matches!(r.completion.outcome(), Outcome::Pending))
            {
                return Err(Reason::StationBusy);
            }
            self.remote_radio_link(connection)?;
            let receipt = Completion::guarded(permit);
            receipt.finish(Outcome::Applied {
                evidence: Evidence::ReceiverState,
            });
            return Ok(receipt);
        }
        // Decline an already-running decode before any CAT write. A decode can
        // still start after this check; commit therefore uses try_lock again.
        if matches!(self.source.try_lock(), Err(TryLockError::WouldBlock)) {
            return Err(Reason::StationBusy);
        }
        let target = self.prepare_tier_frequency(tier);
        let (dial, band, sideband) = target.as_ref().map_or(
            (
                self.settings.dial_mhz,
                self.settings.band.as_str(),
                self.settings.sideband.as_str(),
            ),
            |ch| (ch.dial_mhz, ch.band.as_str(), ch.mode.as_str()),
        );
        // Native tier selection routes only when it has a destination channel.
        // A missing channel preserves the dial and active radio.
        if target.is_some() {
            if let Some(id) = self
                .remote_frequency_route(dial, band)
                .filter(|id| *id != self.settings.active_radio)
            {
                return self.queue_remote_routed_tier(id, tier, connection, permit);
            }
        }
        self.queue_remote_target(
            Target {
                hz: (dial * 1e6).round() as u64,
                mode: self.settings.rig_mode_at(dial, sideband),
                band: band.into(),
                sideband: sideband.into(),
                power_limit: None,
                intent: Intent::Tier(tier),
            },
            connection,
            permit,
        )
    }

    /// Explicit entry into a complete digital workspace. Opening a browser tab
    /// never calls this. Resolve the native destination before any state change.
    pub fn queue_remote_workspace(
        &mut self,
        workspace: Workspace,
        connection: u64,
        permit: Permit,
    ) -> Result<Completion, Reason> {
        self.remote_radio_idle()?;
        if self.source_kind != crate::dto::SourceKind::Native {
            return Err(Reason::UnsupportedAction);
        }
        if matches!(self.source.try_lock(), Err(TryLockError::WouldBlock)) {
            return Err(Reason::StationBusy);
        }
        let plan = self.prepare_remote_workspace(workspace);
        let tier = plan.tier;
        let follow_frequency = plan.follow_frequency;
        let projected = plan.selection.settings();
        let ceiling = projected.rf_power_ceiling();
        let power_limit = (ceiling < 1.0).then(|| self.rf_power_under(ceiling));
        if power_limit.is_some_and(|p| !p.is_finite() || !(0.0..=1.0).contains(&p)) {
            return Err(Reason::ReadingUnavailable);
        }
        if plan.routed {
            return self.queue_remote_routed_workspace(workspace, power_limit, connection, permit);
        }
        self.queue_remote_target(
            Target {
                hz: projected.dial_hz(),
                mode: projected.rig_mode(),
                band: projected.band.clone(),
                sideband: projected.sideband.clone(),
                power_limit,
                intent: Intent::Workspace {
                    workspace,
                    tier,
                    follow_frequency,
                },
            },
            connection,
            permit,
        )
    }

    fn queue_remote_target(
        &mut self,
        target: Target,
        connection: u64,
        permit: Permit,
    ) -> Result<Completion, Reason> {
        if target.intent.crosses_remote_fm_hold() {
            self.remote_radio_retune_idle()?;
        } else {
            self.remote_radio_idle()?;
        }
        if self
            .remote_radio_command
            .as_ref()
            .is_some_and(|r| matches!(r.completion.outcome(), Outcome::Pending))
            || self
                .remote_radio_selection
                .as_ref()
                .is_some_and(|r| r.pending())
        {
            return Err(Reason::StationBusy);
        }
        let named_band = crate::bandplan::band_for_dial(target.hz as f64 / 1e6);
        // Native FST4/FST4W/WSPR plans include LF/MF channels which the
        // arbitrary-dial band table intentionally does not resolve. A tier
        // request carries no client frequency: admit only an exact stock
        // channel in that case, without widening arbitrary tuning or TX guards.
        let native_channel = match &target.intent {
            Intent::Tier(tier) | Intent::Workspace { tier, .. } if named_band.is_none() => {
                crate::bandplan::band_plan_for(*tier).iter().any(|c| {
                    c.band == target.band
                        && (c.dial_mhz * 1e6).round() as u64 == target.hz
                        && c.mode == target.sideband
                })
            }
            _ => false,
        };
        let bandless_receive = matches!(
            &target.intent,
            Intent::Frequency
                | Intent::Level { .. }
                | Intent::FilterWidth { .. }
                | Intent::ReceiverDsp { .. }
                | Intent::PhoneMode { .. }
        ) && target.band.is_empty()
            && named_band.is_none();
        if target.hz == 0
            || (named_band != Some(target.band.as_str()) && !native_channel && !bandless_receive)
        {
            return Err(Reason::InvalidAction);
        }
        // Receiver adjustments preserve the current FM configuration. Only a
        // tuning transaction may carry repeater writes and adopt its cache.
        let repeater = match &target.intent {
            Intent::Level { .. } | Intent::FilterWidth { .. } | Intent::ReceiverDsp { .. } => None,
            // A repeater tune carries the machine it asked for, not the saved configuration.
            Intent::Repeater {
                shift,
                offset,
                tone,
                ..
            } => Some((shift.clone(), *offset, *tone)),
            // A recall carries the machine its memory names, projected before any Settings patch.
            Intent::Recall { repeater, .. } => repeater.clone(),
            // APRS is simplex with no tone: what `fm_repeater_config` answers under `aprs_fm`.
            Intent::Aprs => Some(("simplex".into(), 0, 0.0)),
            _ => self.remote_target_repeater(target.hz, &target.mode),
        };
        let o = self.remote_monitor_observation();
        let cat = o.radio.readings.cat.ok_or(Reason::ReadingUnavailable)?;
        let completion = Completion::guarded(permit.clone());
        let request = Request {
            expected_hz: self.settings.dial_hz(),
            expected_mode: match &target.intent {
                Intent::PhoneMode {
                    expected_cat_mode, ..
                } => expected_cat_mode.clone(),
                Intent::FilterWidth { .. } | Intent::ReceiverDsp { .. } | Intent::Level { .. } => {
                    target.mode.clone()
                }
                _ => self.rig_mode_effective(),
            },
            target_hz: target.hz,
            target_mode: target.mode,
            band: target.band,
            sideband: target.sideband,
            power_limit: target.power_limit,
            expected_power: self.rf_power,
            repeater,
            intent: target.intent,
            radio: self.settings.active_radio,
            connection,
            prior_read: [
                Some(cat),
                o.radio.readings.dial,
                o.radio.readings.mode,
                o.radio.readings.ptt,
            ]
            .into_iter()
            .flatten()
            .map(|r| r.read_sequence)
            .max()
            .unwrap_or(cat.read_sequence),
            permission: WritePermission::new(
                permit.clone(),
                self.remote_actuation_permit(permit.deadline())
                    .ok_or(Reason::ContextChanged)?,
                completion.clone(),
            ),
            completion: completion.clone(),
        };
        request.validate(self)?;
        self.remote_radio_command = Some(request);
        Ok(completion)
    }

    // remote_radio_idle excludes APRS, satellite and channel holds. Resolve
    // ordinary Phone FM with the native Settings policy at the TARGET dial,
    // including the saved odd-split override. Preparation never changes Settings.
    fn remote_target_repeater(&self, hz: u64, mode: &str) -> Option<(String, i64, f32)> {
        if !matches!(mode, "FM" | "PKTFM") {
            return None;
        }
        Some(self.repeater_after_tune(hz as f64 / 1e6))
    }

    /// Only the active radio worker consumes this slot, before its settings
    /// reconciliation. There is no retry or transfer to a different worker.
    pub fn take_remote_radio(&mut self) -> Option<Request> {
        self.remote_radio_command.take()
    }

    pub(super) fn remote_radio_link(&self, connection: u64) -> Result<(), Reason> {
        let o = self.remote_monitor_observation();
        let cat = o.radio.readings.cat.ok_or(Reason::ReadingUnavailable)?;
        let ptt = o.radio.readings.ptt.ok_or(Reason::ReadingUnavailable)?;
        if cat.connection_generation != connection || ptt.connection_generation != connection {
            return Err(Reason::ContextChanged);
        }
        if o.radio.rig_keyed == Some(true) {
            return Err(Reason::StationBusy);
        }
        if o.radio.cat_connected != Some(true)
            || o.radio.rig_keyed != Some(false)
            || ptt.age_ms >= 1000
        {
            return Err(Reason::ReadingUnavailable);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;

impl Request {
    pub(super) fn pending(&self) -> bool {
        matches!(self.completion.outcome(), Outcome::Pending)
    }

    pub fn expected(&self) -> (u64, &str) {
        (self.expected_hz, &self.expected_mode)
    }
    pub fn target(&self) -> (u64, &str) {
        (self.target_hz, &self.target_mode)
    }
    pub fn permission(&self) -> &WritePermission {
        &self.permission
    }
    pub fn power_limit(&self) -> Option<f32> {
        self.power_limit
    }
    pub fn repeater(&self) -> Option<(&str, i64, f32)> {
        self.repeater
            .as_ref()
            .map(|(shift, offset, tone)| (shift.as_str(), *offset, *tone))
    }
    pub fn filter_width(&self) -> Option<(u32, u32)> {
        match self.intent {
            Intent::FilterWidth { expected, hz, .. } => Some((expected, hz)),
            _ => None,
        }
    }
    pub fn level(&self) -> Option<(RadioLevel, f32, f32)> {
        match self.intent {
            Intent::Level {
                level,
                expected,
                value,
                ..
            } => Some((level, expected, value)),
            _ => None,
        }
    }
    pub fn receiver_dsp(&self) -> Option<(ReceiverDsp, ReceiverDsp)> {
        match self.intent {
            Intent::ReceiverDsp {
                expected, value, ..
            } => Some((expected, value)),
            _ => None,
        }
    }
    /// Only tuning transactions own frequency, mode and repeater adoption.
    pub fn retuning(&self) -> bool {
        !matches!(
            self.intent,
            Intent::Level { .. } | Intent::FilterWidth { .. } | Intent::ReceiverDsp { .. }
        )
    }

    /// An attempted write without a confirmed commit cannot grant the normal
    /// radio loop permission to finish or retry the transaction later.
    pub fn uncertain(&self) -> bool {
        matches!(self.completion.outcome(), Outcome::Unknown { .. })
    }
    pub fn refuse(&self, reason: Reason) {
        self.completion.refuse(reason);
    }

    pub fn validate(&self, engine: &Engine) -> Result<(), Reason> {
        self.permission.check(Instant::now())?;
        if self.intent.crosses_remote_fm_hold() {
            engine.remote_radio_retune_idle()?;
        } else {
            engine.remote_radio_idle()?;
        }
        let mode_matches = if let Intent::PhoneMode {
            expected_override,
            override_mode,
            expected_native_mode,
            ..
        } = &self.intent
        {
            // The requested override changes the physical mode. Its later
            // readback is checked at commit; keep the original native policy
            // and displayed override bound independently from that CAT value.
            engine
                .remote_phone_mode_target(expected_override.as_deref(), override_mode.as_deref())?
                == self.target_mode
                && engine.rig_mode_effective() == *expected_native_mode
        } else if let Intent::Level {
            mode,
            level,
            expected,
            value,
            expected_native,
        } = self.intent
        {
            engine.validate_remote_level(mode, level, expected, value, expected_native)?;
            engine.remote_filter_mode(self.connection)? == self.expected_mode
        } else if let Intent::ReceiverDsp {
            mode,
            expected,
            value,
        } = self.intent
        {
            engine.validate_remote_receiver_dsp(mode, expected, value)?;
            engine.remote_filter_mode(self.connection)? == self.expected_mode
        } else if let Some((expected, hz)) = self.filter_width() {
            if !matches!(self.intent, Intent::FilterWidth { mode, .. } if mode == engine.settings.operating_mode)
            {
                return Err(Reason::ContextChanged);
            }
            engine.validate_remote_filter_width(expected, hz)?;
            engine.remote_filter_mode(self.connection)? == self.expected_mode
        } else {
            engine.rig_mode_effective() == self.expected_mode
        };
        if engine.settings.active_radio != self.radio
            || engine.settings.dial_hz() != self.expected_hz
            || !mode_matches
            || (self.retuning()
                && !matches!(
                    self.intent,
                    Intent::Repeater { .. } | Intent::Recall { .. } | Intent::Aprs
                )
                && engine.remote_target_repeater(self.target_hz, &self.target_mode)
                    != self.repeater)
            || (self.power_limit.is_some() && engine.rf_power != self.expected_power)
        {
            return Err(Reason::ContextChanged);
        }
        if let Intent::Band { mode } = &self.intent {
            let om = if mode == "cw" {
                OperatingMode::Cw
            } else {
                OperatingMode::Phone
            };
            let target = engine.prepare_band_pick(&self.band, om);
            if engine.settings.operating_mode != om
                || !target.is_some_and(|(dial, sideband)| {
                    (dial * 1e6).round() as u64 == self.target_hz && sideband == self.sideband
                })
            {
                return Err(Reason::ContextChanged);
            }
        }
        if let Intent::DigitalSpot { original, .. } = &self.intent {
            if engine.tier() != *original {
                return Err(Reason::ContextChanged);
            }
        }
        if let Intent::Recall {
            input_mhz: Some(input_mhz),
            ..
        } = &self.intent
        {
            // An FM memory's input is re-judged at the write and at commit, as a repeater tune is.
            if !engine.emission_allowed(OperatingMode::Phone, *input_mhz, "FM") {
                return Err(Reason::OutsidePrivileges);
            }
        }
        if let Intent::Repeater { input_mhz, .. } = &self.intent {
            // Everything admission judged is re-judged at the write and at commit: the radio a
            // hand-off would pick, the rig's coverage, and the licence at the machine's input.
            let output = self.target_hz as f64 / 1e6;
            if engine.rig_covers_mhz(output) == Some(false)
                || (!engine.settings.radio_pegged
                    && engine
                        .settings
                        .route_radio(&self.band, crate::settings::RouteMode::Fm)
                        .is_some_and(|id| id != engine.settings.active_radio))
            {
                return Err(Reason::ContextChanged);
            }
            if !engine.emission_allowed(OperatingMode::Phone, *input_mhz, "FM") {
                return Err(Reason::OutsidePrivileges);
            }
        }
        if matches!(self.intent, Intent::Aprs) {
            // Re-judged at the write and at commit: the channel, the rig's coverage and the radio a
            // FM hand-off on the channel's band would pick.
            let dial = self.target_hz as f64 / 1e6;
            if !aprs::APRS_CHANNELS_HZ.contains(&self.target_hz)
                || engine.rig_covers_mhz(dial) == Some(false)
                || (!engine.settings.radio_pegged
                    && engine
                        .settings
                        .route_radio(&self.band, crate::settings::RouteMode::Fm)
                        .is_some_and(|id| id != engine.settings.active_radio))
            {
                return Err(Reason::ContextChanged);
            }
        }
        engine.remote_radio_link(self.connection)
    }

    /// Called under the same Engine mutex used by local controls, after the
    /// worker publishes its final readback. True means canonical state changed,
    /// even if saving failed (the receipt then remains uncertain). The worker
    /// must adopt that confirmed position without scheduling another CAT write.
    pub fn commit(self, engine: &mut Engine) -> bool {
        self.commit_readback(engine, None)
    }

    /// Power is the owning worker's later CAT readback, not a browser argument.
    /// Mode entry may lower it to the new native ceiling, never raise it.
    pub fn commit_readback(self, engine: &mut Engine, power: Option<f32>) -> bool {
        self.commit_readings(engine, power, None, None, None, None)
    }

    pub fn commit_filter_readback(self, engine: &mut Engine, width: Option<u32>) -> bool {
        self.commit_readings(engine, None, width, None, None, None)
    }

    pub fn commit_receiver_dsp_readback(
        self,
        engine: &mut Engine,
        value: Option<ReceiverDsp>,
    ) -> bool {
        self.commit_readings(engine, None, None, value, None, None)
    }

    pub fn commit_level_readback(self, engine: &mut Engine, value: Option<f32>) -> bool {
        self.commit_readings(engine, None, None, None, value, None)
    }

    /// Repeater readings are supplied by the owning CAT transaction, never the
    /// browser. Zero requested offset preserves the rig's existing magnitude.
    pub fn commit_tuning_readback(
        self,
        engine: &mut Engine,
        power: Option<f32>,
        repeater: Option<(&str, i64, f32)>,
    ) -> bool {
        self.commit_readings(engine, power, None, None, None, repeater)
    }

    fn commit_readings(
        self,
        engine: &mut Engine,
        power: Option<f32>,
        width: Option<u32>,
        dsp: Option<ReceiverDsp>,
        level_readback: Option<f32>,
        repeater: Option<(&str, i64, f32)>,
    ) -> bool {
        let confirmed = (|| {
            self.validate(engine)?;
            if let Some((shift, offset, tone)) = self.repeater() {
                let expected_shift = match shift.trim().to_ascii_lowercase().as_str() {
                    "simplex" | "none" => "simplex",
                    "plus" | "+" => "plus",
                    "minus" | "-" => "minus",
                    _ => return Err(Reason::InvalidAction),
                };
                if !repeater.is_some_and(|(actual_shift, actual_offset, actual_tone)| {
                    actual_shift == expected_shift
                        && actual_offset >= 0
                        && (offset == 0 || actual_offset == offset)
                        && actual_tone.is_finite()
                        && actual_tone >= 0.0
                        && (actual_tone * 10.0).round() == (tone * 10.0).round()
                }) {
                    return Err(Reason::HardwareUnconfirmed);
                }
            }
            if let Some((level, _, desired)) = self.level() {
                let actual = level_readback.ok_or(Reason::HardwareUnconfirmed)?;
                if !level.valid_target(actual)
                    || !level.same_display_value(desired, actual)
                    || (level == RadioLevel::Power
                        && actual > engine.active_power_ceiling() + 0.001)
                {
                    return Err(Reason::HardwareUnconfirmed);
                }
            }
            if self.filter_width().is_some_and(|(_, hz)| width != Some(hz)) {
                return Err(Reason::HardwareUnconfirmed);
            }
            if self
                .receiver_dsp()
                .is_some_and(|(_, value)| dsp != Some(value))
            {
                return Err(Reason::HardwareUnconfirmed);
            }
            if let Some(limit) = self.power_limit {
                if !power.is_some_and(|p| p.is_finite() && p >= 0.0 && p <= limit + 0.001) {
                    return Err(Reason::HardwareUnconfirmed);
                }
            }
            let o = engine.remote_monitor_observation();
            for read in [
                o.radio.readings.dial,
                o.radio.readings.mode,
                o.radio.readings.ptt,
            ] {
                let read = read.ok_or(Reason::HardwareUnconfirmed)?;
                if read.connection_generation != self.connection
                    || read.read_sequence <= self.prior_read
                    || read.age_ms >= 1000
                {
                    return Err(Reason::HardwareUnconfirmed);
                }
            }
            if o.radio.rig_dial_mhz.map(|m| (m * 1e6).round() as u64) != Some(self.target_hz)
                || o.radio.rig_mode.as_deref() != Some(self.target_mode.as_str())
            {
                return Err(Reason::HardwareUnconfirmed);
            }
            Ok(())
        })();
        if let Err(reason) = confirmed {
            self.refuse(reason);
            return false;
        }
        // Do not wait behind an in-flight decoder after the final permission
        // check. Keep the original serialization mutex, with native poison recovery.
        let source = engine.source.clone();
        let mut source_slot = if matches!(&self.intent, Intent::Tier(_) | Intent::Workspace { .. })
            || matches!(&self.intent, Intent::DigitalSpot { tier, original, .. } if tier != original)
        {
            let slot = match source.try_lock() {
                Ok(slot) => slot,
                Err(TryLockError::Poisoned(error)) => error.into_inner(),
                Err(TryLockError::WouldBlock) => {
                    self.refuse(Reason::StationBusy);
                    return false;
                }
            };
            Some(slot)
        } else {
            None
        };
        if let Err(reason) = self.permission.check(Instant::now()) {
            self.refuse(reason);
            return false;
        }
        let receiver = self.filter_width().is_some()
            || self.receiver_dsp().is_some()
            || self.level().is_some();
        let persist = !matches!(
            &self.intent,
            Intent::Tier(_)
                | Intent::Level { .. }
                | Intent::FilterWidth { .. }
                | Intent::ReceiverDsp { .. }
                | Intent::PhoneMode { .. }
        );
        match self.intent {
            Intent::Level { level, value, .. } => {
                engine.commit_remote_level(level, value, level_readback.expect("validated level"))
            }
            Intent::PhoneMode { override_mode, .. } => {
                engine.request_sideband_override(override_mode.as_deref());
                if let Some(power) = power.filter(|_| self.power_limit.is_some()) {
                    engine.rf_power = Some(power);
                    engine.observe_rig_power(power);
                }
            }
            Intent::ReceiverDsp { value, .. } => engine.commit_remote_receiver_dsp(value),
            Intent::FilterWidth { hz, .. } => {
                // This is observed hardware state. Never create the native
                // pending/retry slot, a Settings mutation or a later CAT write.
                engine.remote_actuation.revoke();
                engine.observe_rig_passband(Some(hz));
            }
            Intent::Tier(tier) => engine.set_tier_with_installer(tier, |engine, decoder| {
                engine
                    .install_source_into(source_slot.as_mut().expect("tier decoder lock"), decoder);
            }),
            Intent::Frequency => {
                engine.set_frequency(self.target_hz as f64 / 1e6, &self.band, &self.sideband)
            }
            Intent::Spot { mode, call } => {
                engine.work_spot_split_with_arming(
                    &mode,
                    self.target_hz as f64 / 1e6,
                    &self.band,
                    None,
                    false,
                );
                engine.note_work_call(Some(call));
                if let Some(power) = power.filter(|_| self.power_limit.is_some()) {
                    engine.rf_power = Some(power);
                    engine.observe_rig_power(power);
                }
            }
            Intent::DigitalSpot {
                tier,
                original,
                call,
            } => {
                // The desktop's tiered Work order: the tier first, then the spot's exact dial, so
                // the tier's default channel is a transient nothing outside this lock observes.
                if tier != original {
                    engine.set_tier_with_installer(tier, |engine, decoder| {
                        engine.install_source_into(
                            source_slot.as_mut().expect("digital spot decoder lock"),
                            decoder,
                        );
                    });
                }
                engine.work_spot_split_with_arming(
                    "digital",
                    self.target_hz as f64 / 1e6,
                    &self.band,
                    None,
                    false,
                );
                engine.note_work_call(Some(call));
                if let Some(power) = power.filter(|_| self.power_limit.is_some()) {
                    engine.rf_power = Some(power);
                    engine.observe_rig_power(power);
                }
            }
            Intent::Repeater {
                shift,
                offset_override,
                tone,
                ..
            } => {
                // Validated above; the desktop verb re-checks its own gates before any change.
                if engine
                    .repeater_tune(self.target_hz as f64 / 1e6, &shift, offset_override, tone)
                    .is_err()
                {
                    self.completion.refuse(Reason::HardwareUnconfirmed);
                    return false;
                }
                engine.remote_fm_hold =
                    Some((engine.settings.dial_hz(), engine.fm_repeater_config()));
            }
            Intent::Aprs => {
                // Validated above; the desktop verb re-checks its own coverage gate before any change.
                if engine.aprs_tune(self.target_hz as f64 / 1e6).is_err() {
                    self.completion.refuse(Reason::HardwareUnconfirmed);
                    return false;
                }
                // Marked after the verb, which clears it: this APRS context is the browser's own.
                engine.remote_aprs_hold = Some(engine.settings.dial_hz());
            }
            Intent::Recall {
                section,
                phone_mode,
                fm,
                sideband,
                ..
            } => {
                // The desktop recall's order: its Settings patch, the atomic Work verb (no call,
                // no tier, and here no arming), then the memory's exact sideband.
                if let Some(phone_mode) = phone_mode {
                    engine.settings.phone_mode = phone_mode;
                }
                if let Some((shift, offset, tone)) = fm {
                    engine.repeater_replaced();
                    engine.settings.rptr_shift = shift;
                    engine.settings.rptr_offset_override_hz = offset;
                    engine.settings.ctcss_tone_hz = tone;
                    engine.settings.rptr_memory_mhz = self.target_hz as f64 / 1e6;
                }
                engine.work_spot_split_with_arming(
                    &section,
                    self.target_hz as f64 / 1e6,
                    &self.band,
                    None,
                    false,
                );
                engine.note_work_call(None);
                if let Some(sideband) = sideband {
                    engine.request_sideband_override(Some(&sideband));
                }
                if let Some(power) = power.filter(|_| self.power_limit.is_some()) {
                    engine.rf_power = Some(power);
                    engine.observe_rig_power(power);
                }
            }
            Intent::Band { mode } => engine.pick_band(&self.band, Some(&mode)),
            Intent::Workspace {
                workspace,
                follow_frequency,
                ..
            } => {
                engine.enter_remote_workspace_with_decoder(
                    workspace,
                    follow_frequency,
                    |engine, mutation| match mutation {
                        DecoderMutation::Install(source) => engine.install_source_into(
                            source_slot.as_mut().expect("workspace decoder lock"),
                            source,
                        ),
                        DecoderMutation::ResetHarq => Engine::harq_reset_serialized(
                            source_slot.as_ref().expect("workspace decoder lock"),
                        ),
                    },
                    modes::reset_ft8_a7,
                );
                if let Some(power) = power.filter(|_| self.power_limit.is_some()) {
                    engine.rf_power = Some(power);
                    engine.observe_rig_power(power);
                }
            }
            Intent::Mode {
                mode,
                follow_frequency,
            } => {
                engine.set_operating_mode_with_arming(&mode, follow_frequency, false);
                if let Some(power) = power.filter(|_| self.power_limit.is_some()) {
                    // Carry the actual lower level if the radio's mode register
                    // recalled one. Do not queue a later power increase to a cap.
                    engine.rf_power = Some(power);
                    engine.observe_rig_power(power);
                }
            }
        }
        // This QSY has ALREADY reached the radio. Consuming its one-shot under
        // the lock cannot consume a later local gesture's retune request.
        if !receiver {
            engine.take_immediate_retune();
        }
        // The native tier verb changes live tier/decoder state and does not
        // persist Settings. Frequency and section gestures retain their save.
        let saved = if persist {
            SettingsWriter::of(
                engine
                    .remote_settings_path
                    .as_ref()
                    .expect("validated store"),
            )
            .save_now(&engine.settings)
        } else {
            Ok(())
        };
        self.completion.finish(if saved.is_ok() {
            Outcome::Applied {
                evidence: Evidence::RadioReadback,
            }
        } else {
            Outcome::Unknown {
                reason: Reason::HardwareUnconfirmed,
            }
        });
        true
    }
}
