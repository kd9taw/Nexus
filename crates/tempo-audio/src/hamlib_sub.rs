//! ⭐ THE SUB RECEIVER OVER HAMLIB — the FTDX101D/MP and the TS-990S, read (and on the FTDX101,
//! set) through the bundled `rigctld`'s raw CAT pass-through, because Nexus's `rigctld` link runs
//! without Hamlib's VFO mode (`\chk_vfo` 0), so no verb on it can name a VFO.
//!
//! Operator ruling (2026-11-30, "FTDX101 and TS-990S together"): the SUB row opens for these two
//! radios on the Hamlib path, reversing the 2026-09-23 "Hide it" ruling for them only.
//!
//! ## Where every command comes from
//! ⛔ HAMLIB'S OWN SOURCE, 4.7.1 (the build the installer bundles), and nothing else. Each is the
//! string Hamlib itself sends for the Sub (`RIG_VFO_SUB`), with the reply decoded the way Hamlib
//! decodes it. Yaesu's and Kenwood's own CAT references have NOT been read for this module: every
//! command here is UNVERIFIED against the vendor, and the bench sheet says so.
//!
//! | Item | FTDX101D/MP (`rigs/yaesu/newcat.c`) | TS-990S (`rigs/kenwood/ts990s.c`, `kenwood.c`) |
//! |---|---|---|
//! | dial | `FB;` → `FB` + digits (`newcat_get_freq`: `RIG_VFO_SUB` → `'B'`) | `FB;` → `FB` + 11 digits (`kenwood_get_freq`: `RIG_VFO_SUB` → `'B'`) |
//! | mode | `MD1;` → the mode character at `[3]` (`newcat_get_mode`, `newcat_mode_conv`) | `OM1;` → the mode character at `[3]` (`kenwood_get_mode`, `ts990s_mode_table`) |
//! | S-meter | `SM1;` → 0–255 through `FTDX101D_STR_CAL` (`ftdx101.h`) | `SM1;` → 0–70, `× 54 / 70 − 54` (`ts990s_get_level`) |
//! | RF gain | `RG1;` → 0–255 (`level_gran_yaesu.h`: step 1/255) | not read: no Sub control to show it on (writes, below) |
//! | AF gain | `AG1;` → 0–255 (step 1/255) | not read: no vendor statement of the Sub's own audio stage (D7) |
//! | squelch | `SQ1;` → 0–100 (`ftdx101.c` `LVL_SQL` step 1/100) | not read (D7) |
//!
//! The FTDX101's caps say `RIG_TARGETABLE_FREQ | MODE | LEVEL` (`ftdx101.c`), so Hamlib itself
//! names the Sub on the wire for each of these and never moves the radio's selection: the route
//! is [`SubReadRoute::Live`]. The TS-990S's say `FREQ | MODE` only, but its level reads take the
//! Sub by name (`ts990s_get_level`), and every read here is one of those.
//!
//! ## Writes: the FTDX101 only
//! `RG1nnn;`, `AG1nnn;`, `SQ1nnn;` (`newcat_set_level` with `main_sub_vfo` `'1'`), sent with
//! `W … 0` so `rigctld` waits for no answer a Yaesu never gives a set. The TS-990S gets none:
//! Hamlib's own TS-990S level write (`kenwood_set_level`) sends `RG%03d` with no receiver in it,
//! so no Sub-named write can be sourced from Hamlib, and none is invented here.
//!
//! ## What it never does
//! Nothing here keys, selects a VFO, swaps receivers, or sets a dial or a mode. The radio loop
//! sends these at receive time only, under the same gates as Nexus's own CI-V daemon's Sub reads.

use tempo_app::engine::sub_controls::SubLevel;
use tempo_app::engine::sub_readback::{SubItem, SubReadRoute, SubReading};

/// The two Hamlib radios whose Sub this module reaches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HamlibSub {
    /// FTDX101D (Hamlib 1040) and FTDX101MP (1044) — `newcat`.
    Ftdx101,
    /// TS-990S (Hamlib 2039) — `kenwood`.
    Ts990s,
}

impl HamlibSub {
    /// The family for a Hamlib model number, or `None` for every other radio.
    pub fn for_model(model: u32) -> Option<HamlibSub> {
        match model {
            1040 | 1044 => Some(HamlibSub::Ftdx101),
            2039 => Some(HamlibSub::Ts990s),
            _ => None,
        }
    }

    /// Every read names the Sub on the wire: nothing on the radio moves.
    pub fn route(self) -> SubReadRoute {
        SubReadRoute::Live
    }

    /// May a Sub level be SET on this radio — is there a Sub-named write in Hamlib's source?
    pub fn commandable(self) -> bool {
        matches!(self, HamlibSub::Ftdx101)
    }

    /// The raw read for `item`, or `None` where Hamlib's source gives none for the Sub.
    pub fn read_command(self, item: SubItem) -> Option<&'static str> {
        Some(match (self, item) {
            (_, SubItem::Dial) => "FB;",
            (HamlibSub::Ftdx101, SubItem::Mode) => "MD1;",
            (HamlibSub::Ts990s, SubItem::Mode) => "OM1;",
            (_, SubItem::Smeter) => "SM1;",
            (HamlibSub::Ftdx101, SubItem::RfGain) => "RG1;",
            (HamlibSub::Ftdx101, SubItem::AfGain) => "AG1;",
            (HamlibSub::Ftdx101, SubItem::Squelch) => "SQ1;",
            // The TS-990S's Sub has no control here to show a level on (no Sub-named write in
            // Hamlib, below), so none is read; AF and squelch are not credited to it either (D7).
            (HamlibSub::Ts990s, SubItem::RfGain | SubItem::AfGain | SubItem::Squelch) => {
                return None
            }
        })
    }

    /// The radio's reply to [`Self::read_command`] for `item`, decoded as Hamlib decodes it. A
    /// reply that is not that command's answer (`?;`, an echo of another command, a short line)
    /// reads as nothing.
    pub fn parse(self, item: SubItem, reply: &str) -> SubReading {
        let mut r = SubReading::default();
        let Some(cmd) = self.read_command(item) else {
            return r;
        };
        let head = &cmd[..cmd.len() - 1]; // the command less its `;`
        let body = reply
            .trim()
            .strip_prefix(head)
            .map(|b| b.trim_end_matches(';'))
            .filter(|b| !b.is_empty() && b.chars().all(|c| c.is_ascii_alphanumeric()));
        let Some(body) = body else { return r };
        let number = || body.parse::<u32>().ok();
        match item {
            SubItem::Dial => r.dial_hz = body.parse::<u64>().ok(),
            SubItem::Mode => {
                let c = body.chars().next();
                r.mode = c
                    .and_then(|c| match self {
                        HamlibSub::Ftdx101 => newcat_mode(c),
                        HamlibSub::Ts990s => ts990s_mode(c),
                    })
                    .map(str::to_string);
            }
            SubItem::Smeter => {
                r.smeter_db = number().map(|raw| match self {
                    HamlibSub::Ftdx101 => interp(raw, FTDX101D_STR_CAL).round() as i32,
                    // `(val * 54. / 70.) - 54` into an int: C truncates toward zero.
                    HamlibSub::Ts990s => (f64::from(raw) * 54.0 / 70.0 - 54.0) as i32,
                })
            }
            SubItem::RfGain => r.rf_gain = number().map(|v| v as f32 / 255.0),
            SubItem::AfGain => r.af_gain = number().map(|v| v as f32 / 255.0),
            SubItem::Squelch => r.squelch = number().map(|v| v as f32 / 100.0),
        }
        r
    }

    /// The raw SET for a Sub level, `frac` 0..1, in Hamlib's own format and scale — `None` where
    /// Hamlib's source has no Sub-named write ([`Self::commandable`]).
    pub fn set_command(self, level: SubLevel, frac: f32) -> Option<String> {
        // A level that is no number (NaN, ±∞) sets nothing: `clamp` passes NaN through and the
        // cast below would turn it into a zero.
        if !self.commandable() || !frac.is_finite() {
            return None;
        }
        let f = frac.clamp(0.0, 1.0);
        // `fpf = (int)((val.f / level_info->step.f) + 0.5f)`, newcat_set_level.
        let steps = |per: f32| (f * per + 0.5) as u32;
        Some(match level {
            SubLevel::Rf => format!("RG1{:03};", steps(255.0)),
            SubLevel::Af => format!("AG1{:03};", steps(255.0)),
            SubLevel::Sql => format!("SQ1{:03};", steps(100.0)),
        })
    }
}

/// `FTDX101D_STR_CAL` (Hamlib 4.7.1 `rigs/yaesu/ftdx101.h`): raw S-meter → dB relative to S9.
const FTDX101D_STR_CAL: &[(u32, f64)] = &[
    (0, -60.0),
    (17, -54.0),
    (25, -48.0),
    (34, -42.0),
    (51, -36.0),
    (68, -30.0),
    (85, -24.0),
    (102, -18.0),
    (119, -12.0),
    (136, -6.0),
    (160, 0.0),
    (255, 60.0),
];

/// Hamlib's `rig_raw2val` (`src/cal.c`): linear between the two points around `raw`, held at
/// the ends.
fn interp(raw: u32, table: &[(u32, f64)]) -> f64 {
    let i = table
        .iter()
        .position(|(r, _)| raw < *r)
        .unwrap_or(table.len());
    if i == 0 {
        return table[0].1;
    }
    let (r0, v0) = table[i - 1];
    if raw == r0 || i >= table.len() {
        return v0;
    }
    let (r1, v1) = table[i];
    v1 - (f64::from(r1 - raw) * (v1 - v0)) / f64::from(r1 - r0)
}

/// `newcat_mode_conv` (Hamlib 4.7.1 `rigs/yaesu/newcat.c`), in the names Nexus speaks.
fn newcat_mode(c: char) -> Option<&'static str> {
    Some(match c {
        '1' => "LSB",
        '2' => "USB",
        '3' => "CW",
        '4' => "FM",
        '5' => "AM",
        '6' => "RTTY",
        '7' => "CWR",
        '8' => "PKTLSB",
        '9' => "RTTYR",
        'A' => "PKTFM",
        'B' => "FMN",
        'C' => "PKTUSB",
        'D' => "AMN",
        'E' => "C4FM",
        'F' => "PKTFMN",
        _ => return None,
    })
}

/// `ts990s_mode_table` (Hamlib 4.7.1 `rigs/kenwood/ts990s.c`), the character read as
/// `kenwood_get_mode` reads it (`'0'`–`'9'`, then `'A'` = 10). D1–D3 are Nexus's PKT names.
fn ts990s_mode(c: char) -> Option<&'static str> {
    Some(match c {
        '1' => "LSB",
        '2' => "USB",
        '3' => "CW",
        '4' => "FM",
        '5' => "AM",
        '6' => "RTTY",
        '7' => "CWR",
        '9' => "RTTYR",
        'C' | 'G' | 'K' => "PKTLSB",
        'D' | 'H' | 'L' => "PKTUSB",
        'E' | 'I' | 'M' => "PKTFM",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_ftdx101_and_the_ts990s_are_reached() {
        assert_eq!(HamlibSub::for_model(1040), Some(HamlibSub::Ftdx101));
        assert_eq!(HamlibSub::for_model(1044), Some(HamlibSub::Ftdx101));
        assert_eq!(HamlibSub::for_model(2039), Some(HamlibSub::Ts990s));
        // An Icom on Hamlib, the FTDX5000, the IC-9100: no Sub through this module.
        for m in [3078, 3081, 1032, 3068, 1037] {
            assert_eq!(HamlibSub::for_model(m), None, "{m}");
        }
    }

    /// Every reply decoded exactly as Hamlib 4.7.1 decodes it.
    #[test]
    fn the_ftdx101s_sub_replies_decode_as_hamlib_decodes_them() {
        let y = HamlibSub::Ftdx101;
        assert_eq!(
            y.parse(SubItem::Dial, "FB014074000;").dial_hz,
            Some(14_074_000)
        );
        assert_eq!(
            y.parse(SubItem::Mode, "MD1C;").mode.as_deref(),
            Some("PKTUSB")
        );
        assert_eq!(y.parse(SubItem::Mode, "MD12;").mode.as_deref(), Some("USB"));
        // STR_CAL: 160 is S9, 255 is +60, 0 is -60; between two points, linear.
        assert_eq!(y.parse(SubItem::Smeter, "SM1160;").smeter_db, Some(0));
        assert_eq!(y.parse(SubItem::Smeter, "SM1255;").smeter_db, Some(60));
        assert_eq!(y.parse(SubItem::Smeter, "SM1000;").smeter_db, Some(-60));
        assert_eq!(y.parse(SubItem::Smeter, "SM1148;").smeter_db, Some(-3));
        assert_eq!(y.parse(SubItem::RfGain, "RG1255;").rf_gain, Some(1.0));
        assert_eq!(y.parse(SubItem::AfGain, "AG1051;").af_gain, Some(0.2));
        assert_eq!(y.parse(SubItem::Squelch, "SQ1050;").squelch, Some(0.5));
        // Not the answer to the command asked: nothing.
        for (item, reply) in [
            (SubItem::Dial, "?;"),
            (SubItem::Dial, "FA014074000;"),
            (SubItem::Mode, "MD02;"),
            (SubItem::Smeter, "SM0120;"),
            (SubItem::RfGain, ""),
            (SubItem::AfGain, "AG1;"),
        ] {
            assert!(y.parse(item, reply).is_empty(), "{item:?} {reply:?}");
        }
    }

    #[test]
    fn the_ts990s_sub_replies_decode_as_hamlib_decodes_them() {
        let k = HamlibSub::Ts990s;
        assert_eq!(
            k.parse(SubItem::Dial, "FB00007074000;").dial_hz,
            Some(7_074_000)
        );
        assert_eq!(
            k.parse(SubItem::Mode, "OM1D;").mode.as_deref(),
            Some("PKTUSB")
        );
        assert_eq!(k.parse(SubItem::Mode, "OM11;").mode.as_deref(), Some("LSB"));
        // 0..70 scaled to -54..0: 70 is S9, 35 is -27.
        assert_eq!(k.parse(SubItem::Smeter, "SM10070;").smeter_db, Some(0));
        assert_eq!(k.parse(SubItem::Smeter, "SM10035;").smeter_db, Some(-27));
        // No level read for the TS-990S's Sub: no command, nothing decoded.
        assert_eq!(k.read_command(SubItem::RfGain), None);
        assert_eq!(k.read_command(SubItem::AfGain), None);
        assert!(k.parse(SubItem::AfGain, "AG1100;").is_empty());
    }

    /// Writes in Hamlib's own form and scale, and none where Hamlib has no Sub-named write.
    #[test]
    fn only_the_ftdx101_sets_a_sub_level_and_in_hamlibs_form() {
        let y = HamlibSub::Ftdx101;
        assert_eq!(y.set_command(SubLevel::Rf, 0.5).as_deref(), Some("RG1128;"));
        assert_eq!(y.set_command(SubLevel::Af, 1.0).as_deref(), Some("AG1255;"));
        assert_eq!(
            y.set_command(SubLevel::Sql, 0.25).as_deref(),
            Some("SQ1025;")
        );
        assert_eq!(
            y.set_command(SubLevel::Af, 7.0).as_deref(),
            Some("AG1255;"),
            "clamped"
        );
        assert!(HamlibSub::Ts990s.set_command(SubLevel::Rf, 0.5).is_none());
        assert!(!HamlibSub::Ts990s.commandable());
        for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            assert_eq!(
                y.set_command(SubLevel::Rf, bad),
                None,
                "{bad}: sets nothing"
            );
        }
    }

    /// Nothing here could key, tune or select: every command is one of the Sub reads or level
    /// writes above.
    #[test]
    fn no_command_here_keys_tunes_or_selects() {
        for fam in [HamlibSub::Ftdx101, HamlibSub::Ts990s] {
            let mut sent: Vec<String> = SubItem::ALL
                .iter()
                .filter_map(|i| fam.read_command(*i).map(str::to_string))
                .collect();
            for l in SubLevel::ALL {
                sent.extend(fam.set_command(l, 0.5));
            }
            for c in &sent {
                let head: String = c.chars().take(2).collect();
                assert!(
                    ["FB", "MD", "OM", "SM", "RG", "AG", "SQ"].contains(&head.as_str()),
                    "{fam:?}: {c}"
                );
                // A read is the bare query; only RG/AG/SQ carry a value, and only on the FTDX101.
                assert!(
                    c.len() <= 4 || ["RG", "AG", "SQ"].contains(&head.as_str()),
                    "{fam:?}: {c}"
                );
            }
        }
    }
}
