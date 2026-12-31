//! Repeater configuration inside the caller's original CAT permission.
//! rigctld r/o/c report shift, offset Hz and tone tenths of Hz respectively.
//! https://hamlib.sourceforge.net/snapshots/man1/rigctld.1.html
//! An FTX-1 on 2 m or 70 cm is the exception (#642): the bundled Hamlib gets `O`/`o` wrong in
//! its offset menus, so its offset is written and read in that menu directly, as the desktop does.
use super::*;

/// Native repeater choices at the existing formatter's wire precision.
/// This is neither a persisted preference nor authorization to transmit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RepeaterConfig {
    shift: &'static str,
    offset_hz: i64,
    tone_tenths: u32,
}
impl super::super::HeldRepeater {
    /// As the radio itself reads it back.
    fn read(actual: &RepeaterConfig) -> Self {
        Self {
            sign: super::super::Held::taken(tempo_app::settings::rptr_shift_sign(actual.shift)),
            offset_hz: super::super::Held::taken(actual.offset_hz),
            tone_tenths: Some(actual.tone_tenths),
        }
    }
}

impl RepeaterConfig {
    pub fn new(shift: &str, offset_hz: i64, tone_hz: f32) -> Result<Self, Reason> {
        let shift = match shift.trim().to_ascii_lowercase().as_str() {
            "simplex" | "none" => "simplex",
            "plus" | "+" => "plus",
            "minus" | "-" => "minus",
            _ => return Err(Reason::InvalidAction),
        };
        let tone = (tone_hz * 10.0).round();
        if offset_hz < 0
            || !tone_hz.is_finite()
            || tone_hz < 0.0
            || !tone.is_finite()
            || tone as f64 > u32::MAX as f64
        {
            return Err(Reason::InvalidAction);
        }
        Ok(Self {
            shift,
            offset_hz,
            tone_tenths: tone as u32,
        })
    }
    pub fn shift(&self) -> &'static str {
        self.shift
    }
    pub fn offset_hz(&self) -> i64 {
        self.offset_hz
    }
    pub fn tone_hz(&self) -> f32 {
        self.tone_tenths as f32 / 10.0
    }
}

impl Rig {
    /// The FTX-1 offset menu for `dial_hz` when this rig is an FTX-1 on 2 m or 70 cm (#642).
    fn remote_ftx1_offset_menu(&self, dial_hz: u64) -> Option<&'static str> {
        (self.hamlib_model == crate::rigmodels::FTX1)
            .then(|| super::super::ftx1_rptr_offset_menu(dial_hz))
            .flatten()
    }

    /// The line that writes `offset_hz` on this rig at `dial_hz`, and the offset the read-back
    /// must then show: `O <hz>` and the offset itself, or on an FTX-1 on 2 m / 70 cm the desktop's
    /// own menu write and the 50 kHz step it holds. An offset that menu cannot hold is refused.
    fn remote_offset_write(&self, dial_hz: u64, offset_hz: i64) -> Result<(String, i64), Reason> {
        if self.remote_ftx1_offset_menu(dial_hz).is_none() {
            return Ok((super::super::rptr_offset_line(offset_hz), offset_hz));
        }
        let raw = super::super::ftx1_rptr_offset_menu_write(dial_hz, offset_hz)
            .flatten()
            .ok_or(Reason::InvalidAction)?;
        let held =
            super::super::ftx1_rptr_offset_menu_hz(&raw, dial_hz).ok_or(Reason::InvalidAction)?;
        Ok((format!("W {raw} 0\n"), held))
    }

    pub(super) fn remote_read_repeater(
        &mut self,
        dial_hz: u64,
        permission: &WritePermission,
    ) -> Result<RepeaterConfig, Reason> {
        let menu = self.remote_ftx1_offset_menu(dial_hz);
        let switched_apart = self.tone_switch == Some(true);
        let mut query = |line: &str| {
            permission.check(Instant::now())?;
            let reply = self.command(line).map_err(|_| Reason::ReadingUnavailable)?;
            permission.check(Instant::now())?;
            // A numeric value next to an explicit failure is not confirmation.
            if reply
                .lines()
                .any(|line| line.starts_with("RPRT ") && line.trim() != "RPRT 0")
            {
                return Err(Reason::ReadingUnavailable);
            }
            Ok(reply)
        };
        let shift_reply = query("r\n")?;
        let shift = match shift_reply.lines().next().map(str::trim) {
            Some("+") => "plus",
            Some("-") => "minus",
            Some("None") => "simplex",
            _ => return Err(Reason::ReadingUnavailable),
        };
        let offset_hz = match menu {
            Some(item) => super::super::ftx1_rptr_offset_menu_hz(
                query(&format!("w {item};\n"))?.trim(),
                dial_hz,
            ),
            None => query("o\n")?
                .lines()
                .find_map(|s| s.trim().parse::<i64>().ok()),
        }
        .filter(|v| *v >= 0)
        .ok_or(Reason::ReadingUnavailable)?;
        let mut number = |line: &str| {
            query(line)?
                .lines()
                .find_map(|s| s.trim().parse::<u32>().ok())
                .ok_or(Reason::ReadingUnavailable)
        };
        // A tone switched off is no tone, whatever frequency the radio keeps for it.
        let tone_tenths = if switched_apart && number("u TONE\n")? == 0 {
            0
        } else {
            number("c\n")?
        };
        Ok(RepeaterConfig {
            shift,
            offset_hz,
            tone_tenths,
        })
    }

    /// Configure the existing FM choices once and read them back. Zero offset
    /// preserves the radio's offset, exactly like native set_fm_repeater.
    /// The owner must adopt its requested-value cache only after commit; the
    /// returned values are the actual radio readings, including a retained offset.
    pub fn remote_fm_repeater(
        &mut self,
        expected_position: Position,
        target: &RepeaterConfig,
        permission: &WritePermission,
    ) -> Result<Readback, Reason> {
        let result = (|| {
            permission.check(Instant::now())?;
            if !matches!(expected_position.mode(), "FM" | "PKTFM") {
                return Err(Reason::InvalidAction);
            }
            if self.control.is_none() {
                return Err(Reason::HardwareUnavailable);
            }
            if self.keyed {
                return Err(Reason::StationBusy);
            }
            if self.remote_reported_position(expected_position.mode(), permission)?
                != expected_position
            {
                return Err(Reason::ContextChanged);
            }
            self.remote_require_idle(permission)?;
            let dial_hz = expected_position.dial_hz();
            // Refused before any write: an offset this radio cannot hold is not half-configured.
            let (offset_line, offset_hz) = self.remote_offset_write(dial_hz, target.offset_hz)?;
            let before = self.remote_read_repeater(dial_hz, permission)?;
            let expected = RepeaterConfig {
                offset_hz: if target.offset_hz > 0 {
                    offset_hz
                } else {
                    before.offset_hz
                },
                ..target.clone()
            };
            // As the desktop's own push: the frequency, then the switch where it is apart.
            let retone = before.tone_tenths != target.tone_tenths;
            let on = target.tone_tenths > 0;
            let apart = self.tone_switch == Some(true);
            // Not known to be on until the whole configuration is read back, below. Until then the rest
            // is as just read, or as sent from here on.
            self.tone_switched(false);
            self.held = super::super::HeldRepeater::read(&before);
            self.held.may_be(target.shift, offset_hz);
            let changes = [
                (
                    before.shift != target.shift,
                    super::super::rptr_shift_line(target.shift),
                ),
                (
                    target.offset_hz > 0 && before.offset_hz != offset_hz,
                    offset_line,
                ),
                (
                    retone && (on || !apart),
                    format!("C {}\n", target.tone_tenths),
                ),
                (
                    retone && apart,
                    super::super::func_line("TONE", u8::from(on)),
                ),
            ];
            for (needed, line) in changes {
                if !needed {
                    continue;
                }
                if self.remote_reported_position(expected_position.mode(), permission)?
                    != expected_position
                {
                    return Err(Reason::ContextChanged);
                }
                self.remote_require_idle(permission)?;
                let reply = self
                    .command_permitted(&line, None, Some(permission))
                    .map_err(|_| Reason::HardwareUnconfirmed)?;
                // A raw menu write is answered by a bare terminator; the read-back below is what
                // confirms the radio took it.
                let taken = if line.starts_with("W ") {
                    super::super::raw_set_taken(&reply)
                } else {
                    super::super::reply_ok(&reply)
                };
                if !taken {
                    return Err(Reason::HardwareUnconfirmed);
                }
            }
            let sampled_at = Instant::now();
            let actual = self
                .remote_read_repeater(dial_hz, permission)
                .map_err(|_| Reason::HardwareUnconfirmed)?;
            if actual != expected {
                return Err(Reason::HardwareUnconfirmed);
            }
            let position = self.remote_reported_position(expected_position.mode(), permission)?;
            if position != expected_position {
                return Err(Reason::HardwareUnconfirmed);
            }
            self.remote_require_idle(permission)?;
            self.tone_switched(on);
            self.held = super::super::HeldRepeater::read(&actual);
            Ok(Readback {
                position,
                sampled_at,
                power: None,
                passband: None,
                receiver_dsp: None,
                level: None,
                repeater: Some(actual),
            })
        })();
        if let Err(reason) = result {
            permission.refuse(reason);
        }
        result
    }
}
