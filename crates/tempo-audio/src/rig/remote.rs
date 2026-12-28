//! Bounded Remote retuning through the existing CAT connection owner.
//!
//! The caller resolves station policy first. This module reads the expected
//! position and PTT, writes mode before dial, permits one in-command correction
//! for a band-stack override, and reads back the reported result. Every write
//! carries the original permission to Rig's final socket boundary.
//!
//! A returned readback is not a committed station setting or a receipt of RF
//! output. The owning worker must still validate the native context and commit
//! the station state before completing the operation. No caller may retry an
//! uncertain transaction. Radio capability is not advertised by this module.

use super::tuning::{hamlib_mode_width, passband_for, retune_passband, same_named_band};
use super::Rig;
use std::time::Instant;
use tempo_app::engine::remote_radio::{AgcSpeed, ReceiverDsp};
use tempo_app::remote_control::{Reason, WritePermission};

mod dsp;
mod filter;
mod fm;
pub use fm::RepeaterConfig;
mod handoff;
pub use handoff::{Handoff, HandoffReadback};
mod level;
mod release;

/// A station-resolved CAT position, not an arbitrary browser command string.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    dial_hz: u64,
    mode: String,
}

impl Position {
    pub fn new(dial_hz: u64, mode: &str) -> Result<Self, Reason> {
        if dial_hz == 0 || !supported_mode(mode) {
            return Err(Reason::InvalidAction);
        }
        Ok(Self {
            dial_hz,
            mode: mode.into(),
        })
    }

    pub fn dial_hz(&self) -> u64 {
        self.dial_hz
    }

    pub fn mode(&self) -> &str {
        &self.mode
    }
}

fn supported_mode(mode: &str) -> bool {
    matches!(
        mode,
        "USB"
            | "LSB"
            | "CW"
            | "CWR"
            | "RTTY"
            | "RTTYR"
            | "PKTUSB"
            | "PKTLSB"
            | "AM"
            | "FM"
            | "PKTFM"
    )
}

/// Consumed once by the radio owner; no deferred settings mutation or retry.
pub struct Retune {
    expected: Position,
    target: Position,
    power_limit: Option<f32>,
}

impl Retune {
    pub fn new(expected: Position, target: Position) -> Self {
        Self {
            expected,
            target,
            power_limit: None,
        }
    }

    /// A mode-entry ceiling, not a request to raise the radio's current power.
    pub fn with_power_limit(mut self, limit: f32) -> Result<Self, Reason> {
        if !limit.is_finite() || !(0.0..=1.0).contains(&limit) {
            return Err(Reason::InvalidAction);
        }
        self.power_limit = Some(limit);
        Ok(self)
    }
}

/// Only the readback path constructs this value. Freshness and station identity
/// still need checking at the caller's canonical-state commit boundary.
#[derive(Debug)]
pub struct Readback {
    position: Position,
    sampled_at: Instant,
    power: Option<f32>,
    passband: Option<u32>,
    receiver_dsp: Option<ReceiverDsp>,
    level: Option<f32>,
    repeater: Option<RepeaterConfig>,
}

impl Readback {
    pub fn repeater(&self) -> Option<&RepeaterConfig> {
        self.repeater.as_ref()
    }
    pub fn position(&self) -> &Position {
        &self.position
    }

    pub fn sampled_at(&self) -> Instant {
        self.sampled_at
    }
    pub fn power(&self) -> Option<f32> {
        self.power
    }
    pub fn passband(&self) -> Option<u32> {
        self.passband
    }
    pub fn level(&self) -> Option<f32> {
        self.level
    }
    pub fn receiver_dsp(&self) -> Option<ReceiverDsp> {
        self.receiver_dsp
    }
}

impl Rig {
    /// Read the current position and prove reported PTT/split idle without
    /// writing mode, dial or PTT. Selection can use this on each owned connection;
    /// a same-position retune is unsuitable because it still reasserts mode.
    /// The sample starts before I/O so a slow read cannot look newly measured.
    pub fn remote_idle_position(
        &mut self,
        permission: &WritePermission,
    ) -> Result<Readback, Reason> {
        self.remote_idle_position_as("", permission)
    }

    /// [`Self::remote_idle_position`] where the radio is expected in the mode `want`
    /// ([`Self::remote_reads_as`]).
    pub fn remote_idle_position_as(
        &mut self,
        want: &str,
        permission: &WritePermission,
    ) -> Result<Readback, Reason> {
        let result = (|| {
            permission.check(Instant::now())?;
            if self.control.is_none() {
                return Err(Reason::HardwareUnavailable);
            }
            if self.keyed {
                return Err(Reason::StationBusy);
            }
            let sampled_at = Instant::now();
            let position = self.remote_reported_position(want, permission)?;
            self.remote_require_idle(permission)?;
            Ok(Readback {
                position,
                sampled_at,
                power: None,
                passband: None,
                receiver_dsp: None,
                level: None,
                repeater: None,
            })
        })();
        if let Err(reason) = &result {
            permission.refuse(*reason);
        }
        result
    }

    fn remote_read_power(&mut self, permission: &WritePermission) -> Result<f32, Reason> {
        permission.check(Instant::now())?;
        let value = self.read_level("RFPOWER");
        permission.check(Instant::now())?;
        value
            .ok()
            .filter(|p| p.is_finite() && (0.0..=1.0).contains(p))
            .ok_or(Reason::ReadingUnavailable)
    }

    fn remote_limit_power(
        &mut self,
        limit: f32,
        permission: &WritePermission,
    ) -> Result<f32, Reason> {
        self.remote_require_idle(permission)?;
        let before = self.remote_read_power(permission)?;
        if before > limit + 0.001 {
            self.remote_require_idle(permission)?;
            let reply = self
                .command_permitted(
                    &super::level_line("RFPOWER", &format!("{:.3}", limit)),
                    None,
                    Some(permission),
                )
                .map_err(|_| Reason::HardwareUnconfirmed)?;
            if !super::reply_ok(&reply) {
                return Err(Reason::HardwareUnconfirmed);
            }
        }
        let after = self.remote_read_power(permission)?;
        if after > limit + 0.001 {
            return Err(Reason::HardwareUnconfirmed);
        }
        Ok(after)
    }

    /// The mode `read` off the radio, where `want` is expected. Hamlib reads a DATA mode back as its
    /// plain one on a radio whose DATA flag Nexus sends itself ([`Rig::set_civ_data_flag`]), so there
    /// `USB` answers for a wanted `PKTUSB`. Every other word, and every other radio's, is as read.
    fn remote_reads_as(&self, read: String, want: &str) -> String {
        if self.civ_data_flag.is_some() && want.strip_prefix("PKT") == Some(&read) {
            want.into()
        } else {
            read
        }
    }

    /// The radio's mode now, where `want` is expected ([`Self::remote_reads_as`]).
    fn remote_reported_mode(
        &mut self,
        want: &str,
        permission: &WritePermission,
    ) -> Result<String, Reason> {
        permission.check(Instant::now())?;
        let mode = self.read_mode();
        permission.check(Instant::now())?;
        mode.filter(|m| supported_mode(m))
            .map(|read| self.remote_reads_as(read, want))
            .ok_or(Reason::ReadingUnavailable)
    }

    fn remote_reported_position(
        &mut self,
        want: &str,
        permission: &WritePermission,
    ) -> Result<Position, Reason> {
        permission.check(Instant::now())?;
        let dial = self.read_freq();
        permission.check(Instant::now())?;
        let dial_hz = dial.map_err(|_| Reason::ReadingUnavailable)?;
        let mode = self.remote_reported_mode(want, permission)?;
        Position::new(dial_hz, &mode)
    }

    fn remote_require_idle(&mut self, permission: &WritePermission) -> Result<(), Reason> {
        permission.check(Instant::now())?;
        if self.keyed {
            return Err(Reason::StationBusy);
        }
        let keyed = self.read_ptt();
        permission.check(Instant::now())?;
        match keyed {
            Some(false) => Ok(()),
            Some(true) => Err(Reason::StationBusy),
            None => Err(Reason::ReadingUnavailable),
        }?;
        // A cached simplex flag cannot protect a selected-VFO write. Read the
        // actual split state on this same connection at every retune boundary.
        let split = self.read_split();
        permission.check(Instant::now())?;
        match split {
            Some((false, _)) => Ok(()),
            Some((true, _)) => Err(Reason::StationBusy),
            None => Err(Reason::ReadingUnavailable),
        }
    }

    /// Execute one retune without changing Engine settings or retrying after a
    /// refusal. The completion stays pending until the caller commits the result.
    pub fn remote_retune(
        &mut self,
        retune: Retune,
        permission: &WritePermission,
    ) -> Result<Readback, Reason> {
        let result = self.remote_retune_inner(retune, permission);
        if let Err(reason) = result {
            permission.refuse(reason);
        }
        result
    }

    fn remote_retune_inner(
        &mut self,
        retune: Retune,
        permission: &WritePermission,
    ) -> Result<Readback, Reason> {
        let expected = retune.expected.mode();
        let before = self.remote_idle_position_as(expected, permission)?.position;
        if before != retune.expected {
            return Err(Reason::ContextChanged);
        }
        // Prove power can be observed before any mode/dial mutation. Some rigs
        // cannot report this level; they cannot confirm a capped transition.
        if retune.power_limit.is_some() {
            self.remote_read_power(permission)?;
        }
        let target = retune.target;
        let mode_changed = target.mode != before.mode;
        // Each mode write carries the width this radio's Hamlib driver needs, as the shack's do.
        let width = retune_passband(&target.mode, mode_changed, before.dial_hz, target.dial_hz);
        let width = hamlib_mode_width(&target.mode, self.hamlib_model, width);
        self.remote_set_mode(&target.mode, width, permission)
            .map_err(|_| Reason::HardwareUnconfirmed)?;
        // A mode acknowledgement alone does not establish the convention in
        // which the following dial would be interpreted (CW pitch-offset rigs).
        if self.remote_reported_mode(&target.mode, permission)? != target.mode {
            return Err(Reason::HardwareUnconfirmed);
        }
        if target.dial_hz != before.dial_hz || mode_changed {
            self.remote_require_idle(permission)?;
            self.remote_set_freq(target.dial_hz, permission)
                .map_err(|_| Reason::HardwareUnconfirmed)?;
            let after_mode = self.remote_reported_mode(&target.mode, permission)?;
            if after_mode != target.mode {
                if same_named_band(before.dial_hz, target.dial_hz) {
                    // A same-band discrepancy is not evidence of band stacking.
                    return Err(Reason::HardwareUnconfirmed);
                }
                self.remote_require_idle(permission)?;
                let width =
                    hamlib_mode_width(&target.mode, self.hamlib_model, passband_for(&target.mode));
                self.remote_set_mode(&target.mode, width, permission)
                    .map_err(|_| Reason::HardwareUnconfirmed)?;
                if self.remote_reported_mode(&target.mode, permission)? != target.mode {
                    return Err(Reason::HardwareUnconfirmed);
                }
                self.remote_require_idle(permission)?;
                self.remote_set_freq(target.dial_hz, permission)
                    .map_err(|_| Reason::HardwareUnconfirmed)?;
            }
        }
        // Mode/band registers may recall a power level. Apply the ceiling only
        // after reaching the target, and carry any already-lower level forward.
        let sampled_at = Instant::now();
        let power = retune
            .power_limit
            .map(|limit| self.remote_limit_power(limit, permission))
            .transpose()?;
        let after = self.remote_reported_position(&target.mode, permission)?;
        if after != target {
            return Err(Reason::HardwareUnconfirmed);
        }
        self.remote_require_idle(permission)?;
        Ok(Readback {
            position: after,
            sampled_at,
            power,
            passband: None,
            receiver_dsp: None,
            level: None,
            repeater: None,
        })
    }
}
