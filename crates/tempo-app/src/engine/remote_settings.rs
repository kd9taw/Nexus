//! Narrow, host-owned persistence after Remote authority and configuration
//! preconditions have been checked. A sanitized browser Settings form is never
//! accepted here. Keep native policy, decoder state and other profiles intact.
use super::Engine;
use crate::dto::{SourceKind, Tier};
use crate::remote_control::{Permit, Reason};
use crate::settings::writer::SettingsWriter;
use crate::settings::OperatingMode;
use std::sync::TryLockError;
use std::time::Instant;

mod gain;

#[derive(Clone, Copy)]
enum DecoderSetting {
    Js8Speed { expected: u8, speed: u8 },
    Msk144Period { expected: u16, secs: u16 },
    Depth { tier: Tier, expected: u8, depth: u8 },
    RxOffset { tier: Tier, expected: f32, hz: f32 },
}

#[cfg(test)]
mod tests;

impl Engine {
    pub fn save_remote_decode_depth(
        &mut self,
        tier: Tier,
        expected: u8,
        depth: u8,
        connection: u64,
        permit: &Permit,
    ) -> Result<(), Reason> {
        self.save_remote_decoder_setting(
            DecoderSetting::Depth {
                tier,
                expected,
                depth,
            },
            connection,
            permit,
        )
    }

    pub fn save_remote_rx_offset(
        &mut self,
        tier: Tier,
        expected: f32,
        hz: f32,
        connection: u64,
        permit: &Permit,
    ) -> Result<(), Reason> {
        self.save_remote_decoder_setting(
            DecoderSetting::RxOffset { tier, expected, hz },
            connection,
            permit,
        )
    }

    pub fn save_remote_js8_speed(
        &mut self,
        expected: u8,
        speed: u8,
        connection: u64,
        permit: &Permit,
    ) -> Result<(), Reason> {
        self.save_remote_decoder_setting(
            DecoderSetting::Js8Speed { expected, speed },
            connection,
            permit,
        )
    }

    pub fn save_remote_msk144_period(
        &mut self,
        expected: u16,
        secs: u16,
        connection: u64,
        permit: &Permit,
    ) -> Result<(), Reason> {
        self.save_remote_decoder_setting(
            DecoderSetting::Msk144Period { expected, secs },
            connection,
            permit,
        )
    }

    fn save_remote_decoder_setting(
        &mut self,
        setting: DecoderSetting,
        connection: u64,
        permit: &Permit,
    ) -> Result<(), Reason> {
        self.remote_radio_idle()?;
        self.remote_radio_link(connection)?;
        if self.source_kind != SourceKind::Native
            || self.settings.operating_mode != OperatingMode::Digital
        {
            return Err(Reason::UnsupportedAction);
        }
        let mut next = self.settings.clone();
        match setting {
            DecoderSetting::Depth {
                tier,
                expected,
                depth,
            } => {
                // Match the native snapshot's clamped value, including a
                // legacy preference outside the supported depth range.
                if !(1..=3).contains(&expected) || !(1..=3).contains(&depth) || expected == depth {
                    return Err(Reason::InvalidAction);
                }
                if self.tier() != tier || self.settings.decode_depth.clamp(1, 3) != expected {
                    return Err(Reason::ContextChanged);
                }
                next.decode_depth = depth;
            }
            DecoderSetting::RxOffset { tier, expected, hz } => {
                if !expected.is_finite()
                    || !hz.is_finite()
                    || !(200.0..=4000.0).contains(&hz)
                    || expected == hz
                {
                    return Err(Reason::InvalidAction);
                }
                if self.tier() != tier || self.rx_offset_hz() != expected {
                    return Err(Reason::ContextChanged);
                }
                // Save exactly what `set_rx_offset` will apply below (#101): on WSPR the marker
                // is clamped to the 200 Hz sub-band, and a raw write here would persist a
                // preference the native engine never holds.
                let (lo, hi) = Self::rx_offset_bounds(tier);
                next.rx_offset_hz = hz.clamp(lo, hi);
            }
            DecoderSetting::Js8Speed { expected, speed } => {
                if modes::Js8Speed::from_index(expected).is_none()
                    || modes::Js8Speed::from_index(speed).is_none()
                    || expected == speed
                {
                    return Err(Reason::InvalidAction);
                }
                // Bind the value the native cockpit displays, including its
                // documented Normal fallback for a legacy invalid stored index.
                if self.tier() != Tier::Js8 || self.js8_tx_speed().index() != expected {
                    return Err(Reason::ContextChanged);
                }
                next.js8_speed = speed;
            }
            DecoderSetting::Msk144Period { expected, secs } => {
                let periods = modes::mode::ModeKind::MSK144_PERIODS;
                if !periods.contains(&expected) || !periods.contains(&secs) || expected == secs {
                    return Err(Reason::InvalidAction);
                }
                // The native slot period likewise resolves invalid stored
                // values to the mode's default before displaying them.
                if self.tier() != Tier::Msk144 || self.active_slot_secs() != f64::from(expected) {
                    return Err(Reason::ContextChanged);
                }
                next.msk144_period_s = secs;
            }
        }
        // Speed replacement must use the existing stable source mutex, without
        // parking Engine behind an active decode. The other native narrow
        // receiver verbs do not replace the source or reset QSO/queue/slot policy.
        let source = self.source.clone();
        let mut slot = if matches!(setting, DecoderSetting::Js8Speed { .. }) {
            Some(match source.try_lock() {
                Ok(slot) => slot,
                Err(TryLockError::Poisoned(error)) => error.into_inner(),
                Err(TryLockError::WouldBlock) => return Err(Reason::StationBusy),
            })
        } else {
            None
        };
        self.remote_radio_link(connection)?;
        if !permit.valid(Instant::now()) {
            return Err(Reason::AuthorityExpired);
        }
        // Save the one-field projection before publishing runtime state. A
        // failed save changes neither the decoder nor the visible preference.
        // Once this atomic save is admitted it may finish after disconnection;
        // it is a saved choice, never a deferred or replayable hardware write.
        SettingsWriter::of(
            self.remote_settings_path
                .as_ref()
                .ok_or(Reason::UnsupportedAction)?,
        )
        .save_now(&next)
        .map_err(|_| Reason::PersistenceFailed)?;
        match setting {
            DecoderSetting::Js8Speed { speed, .. } => self
                .js8_set_speed_with_installer(speed, |engine, source| {
                    engine.install_source_into(slot.as_mut().expect("JS8 decoder lock"), source)
                })
                .expect("speed validated before saving"),
            DecoderSetting::Msk144Period { secs, .. } => self.set_msk144_period(secs),
            DecoderSetting::Depth { depth, .. } => self.set_decode_depth(depth),
            DecoderSetting::RxOffset { hz, .. } => self.set_rx_offset(hz),
        }
        Ok(())
    }

    pub fn save_remote_amp_follow_band(
        &mut self,
        radio_id: u32,
        expected: bool,
        follow: bool,
        permit: &Permit,
    ) -> Result<(), Reason> {
        if radio_id != self.settings.active_radio
            || self.settings.amp_follow_band != expected
            || self
                .settings
                .active_profile()
                .is_none_or(|p| p.amp_follow_band != expected)
        {
            return Err(Reason::ContextChanged);
        }
        if expected == follow {
            return Err(Reason::InvalidAction);
        }
        let path = self
            .remote_settings_path
            .as_ref()
            .ok_or(Reason::UnsupportedAction)?;
        let mut next = self.settings.clone();
        next.amp_follow_band = follow;
        next.radios
            .iter_mut()
            .find(|p| p.id == radio_id)
            .ok_or(Reason::ContextChanged)?
            .amp_follow_band = follow;
        // Admission ends here. This one persistent choice may finish saving
        // after a disconnect; it does not become a pending hardware command or
        // roll back the operator's preference on lease expiry.
        if !permit.valid(Instant::now()) {
            return Err(Reason::AuthorityExpired);
        }
        self.remote_actuation.revoke();
        SettingsWriter::of(path)
            .save_now(&next)
            .map_err(|_| Reason::PersistenceFailed)?;
        // Publish only after the native atomic save succeeds. Do not run the
        // broad form-apply path or copy an old Settings snapshot over live state.
        self.settings.amp_follow_band = follow;
        self.settings
            .radios
            .iter_mut()
            .find(|p| p.id == radio_id)
            .expect("profile checked under the same Engine borrow")
            .amp_follow_band = follow;
        Ok(())
    }

    /// The CW cockpit's AI decoder switch from Remote. The same persisted choice as the local
    /// switch; it needs no radio link because it neither tunes nor keys anything.
    pub fn save_remote_ai_cw(
        &mut self,
        expected: bool,
        on: bool,
        permit: &Permit,
    ) -> Result<(), Reason> {
        if expected == on {
            return Err(Reason::InvalidAction);
        }
        if self.settings.ai_cw_enabled != expected {
            return Err(Reason::ContextChanged);
        }
        let path = self
            .remote_settings_path
            .as_ref()
            .ok_or(Reason::UnsupportedAction)?;
        let mut next = self.settings.clone();
        next.ai_cw_enabled = on;
        if !permit.valid(Instant::now()) {
            return Err(Reason::AuthorityExpired);
        }
        // Publish only after the atomic save succeeds, through the native verb.
        SettingsWriter::of(path)
            .save_now(&next)
            .map_err(|_| Reason::PersistenceFailed)?;
        self.set_ai_cw_enabled(on);
        Ok(())
    }

    /// WSJT-X Decode from Remote: the native redecode of the retained period, receive-only.
    /// Refused while transmit is enabled or owned, so a browser gesture can never feed the FT
    /// sequencer's next over.
    pub fn remote_redecode(&mut self, expected_tier: Tier) -> Result<(), Reason> {
        if !matches!(expected_tier, Tier::Ft8 | Tier::Ft4) {
            return Err(Reason::InvalidAction);
        }
        if self.source_kind != SourceKind::Native
            || self.settings.operating_mode != OperatingMode::Digital
        {
            return Err(Reason::UnsupportedAction);
        }
        if self.tier() != expected_tier {
            return Err(Reason::ContextChanged);
        }
        if self.tx_enabled() || self.tx_owner().is_some() {
            return Err(Reason::StationBusy);
        }
        self.redecode();
        Ok(())
    }

    /// Save operating preferences a Remote browser changed, then publish exactly those fields.
    ///
    /// `allowed` is the station's allow-list; the caller has checked the lease, the grant and the
    /// Settings revision. The changes are applied to a copy of the current settings through serde,
    /// and the copy must serialize back to exactly the request: a value serde would coerce, clamp or
    /// default is refused, and so is anything that would move another field. Like the other remote
    /// preference saves, this never runs the broad form-apply path, so it cannot tune, key, rebuild
    /// the radio or touch the TX-enable latch. A failed save publishes nothing.
    pub fn save_remote_preferences(
        &mut self,
        values: &serde_json::Map<String, serde_json::Value>,
        allowed: &[&str],
    ) -> Result<(), Reason> {
        if values.is_empty() || values.keys().any(|key| !allowed.contains(&key.as_str())) {
            return Err(Reason::InvalidAction);
        }
        let path = self
            .remote_settings_path
            .clone()
            .ok_or(Reason::UnsupportedAction)?;
        let mut expected =
            serde_json::to_value(&self.settings).map_err(|_| Reason::InvalidAction)?;
        let fields = expected.as_object_mut().ok_or(Reason::InvalidAction)?;
        for (key, value) in values {
            // Only a field the settings already carry: a key serde would ignore is not a change.
            *fields.get_mut(key).ok_or(Reason::InvalidAction)? = value.clone();
        }
        let next: crate::settings::Settings =
            serde_json::from_value(expected.clone()).map_err(|_| Reason::InvalidAction)?;
        if serde_json::to_value(&next).map_err(|_| Reason::InvalidAction)? != expected {
            return Err(Reason::InvalidAction);
        }
        SettingsWriter::of(&path)
            .save_now(&next)
            .map_err(|_| Reason::PersistenceFailed)?;
        let link_refusals = std::mem::take(&mut self.settings.link_refusals);
        let rtty_run = self.settings.rtty_run;
        self.settings = next;
        self.settings.link_refusals = link_refusals;
        self.settings.rtty_run = rtty_run;
        Ok(())
    }
}
