//! TX4'S RRR OR RR73 — WSJT-X 3.0.2's rule for which one Tx4 sends, for the FT sequencer (`qso::QsoStation`'s
//! `confirm_with_rrr`, set by the engine wherever a station starts). The UI's twin, for the Tx panel's messages, is
//! `ui/src/components/tx4Final.ts`; a UI test holds the two tables equal.
//!
//! Derived from WSJT-X 3.0.2 (<https://github.com/WSJTX/wsjtx>, tag v3.0.2; GPLv3; Copyright (C) 2001-2026
//! Joseph Taylor, K1JT, and other members of the WSJT Development Group), `widgets/mainwindow.cpp`:
//! `on_txrb4_doubleClicked` (RR73 refused for a compound call not on the short list), `readSettings` (which
//! re-applies that to the stored choice), the FT4 switch's `m_send_RR73=true`, `shortList` and its `m_pfx` / `m_sfx` tables, and
//! `Radio::base_callsign` (`Radio.cpp`). The prefix table is also in the vendored `lib/pfx.f90`; this is the GUI's
//! copy, the one `shortList` reads.
//!
//! WHAT IT GUARANTEES. Tx4 is RRR while my call is a compound call off the short list, RR73 always in FT4, and
//! otherwise what Settings' RRR choice (`prefer_rrr`) says. WSJT-X keeps one flag that its toggle, its settings
//! load and its FT4 switch rewrite; Nexus leaves the stored choice as the operator set it and applies the rule
//! where Tx4 is decided, which sends the same message.

/// WSJT-X's `m_pfx`: the prefixes a compound call may carry and still send RR73.
const PFX: [&str; 339] = [
    "1A", "1S", "3A", "3B6", "3B8", "3B9", "3C", "3C0", "3D2", "3D2C", "3D2R", "3DA", "3V", "3W",
    "3X", "3Y", "3YB", "3YP", "4J", "4L", "4S", "4U1I", "4U1U", "4W", "4X", "5A", "5B", "5H", "5N",
    "5R", "5T", "5U", "5V", "5W", "5X", "5Z", "6W", "6Y", "7O", "7P", "7Q", "7X", "8P", "8Q", "8R",
    "9A", "9G", "9H", "9J", "9K", "9L", "9M2", "9M6", "9N", "9Q", "9U", "9V", "9X", "9Y", "A2",
    "A3", "A4", "A5", "A6", "A7", "A9", "AP", "BS7", "BV", "BV9", "BY", "C2", "C3", "C5", "C6",
    "C9", "CE", "CE0X", "CE0Y", "CE0Z", "CE9", "CM", "CN", "CP", "CT", "CT3", "CU", "CX", "CY0",
    "CY9", "D2", "D4", "D6", "DL", "DU", "E3", "E4", "E5", "EA", "EA6", "EA8", "EA9", "EI", "EK",
    "EL", "EP", "ER", "ES", "ET", "EU", "EX", "EY", "EZ", "F", "FG", "FH", "FJ", "FK", "FKC", "FM",
    "FO", "FOA", "FOC", "FOM", "FP", "FR", "FRG", "FRJ", "FRT", "FT5W", "FT5X", "FT5Z", "FW", "FY",
    "M", "MD", "MI", "MJ", "MM", "MU", "MW", "H4", "H40", "HA", "HB", "HB0", "HC", "HC8", "HH",
    "HI", "HK", "HK0", "HK0M", "HL", "HM", "HP", "HR", "HS", "HV", "HZ", "I", "IS", "IS0", "J2",
    "J3", "J5", "J6", "J7", "J8", "JA", "JDM", "JDO", "JT", "JW", "JX", "JY", "K", "KC4", "KG4",
    "KH0", "KH1", "KH2", "KH3", "KH4", "KH5", "KH5K", "KH6", "KH7", "KH8", "KH9", "KL", "KP1",
    "KP2", "KP4", "KP5", "LA", "LU", "LX", "LY", "LZ", "OA", "OD", "OE", "OH", "OH0", "OJ0", "OK",
    "OM", "ON", "OX", "OY", "OZ", "P2", "P4", "PA", "PJ2", "PJ7", "PY", "PY0F", "PT0S", "PY0T",
    "PZ", "R1F", "R1M", "S0", "S2", "S5", "S7", "S9", "SM", "SP", "ST", "SU", "SV", "SVA", "SV5",
    "SV9", "T2", "T30", "T31", "T32", "T33", "T5", "T7", "T8", "T9", "TA", "TF", "TG", "TI", "TI9",
    "TJ", "TK", "TL", "TN", "TR", "TT", "TU", "TY", "TZ", "UA", "UA2", "UA9", "UK", "UN", "UR",
    "V2", "V3", "V4", "V5", "V6", "V7", "V8", "VE", "VK", "VK0H", "VK0M", "VK9C", "VK9L", "VK9M",
    "VK9N", "VK9W", "VK9X", "VP2E", "VP2M", "VP2V", "VP5", "VP6", "VP6D", "VP8", "VP8G", "VP8H",
    "VP8O", "VP8S", "VP9", "VQ9", "VR", "VU", "VU4", "VU7", "XE", "XF4", "XT", "XU", "XW", "XX9",
    "XZ", "YA", "YB", "YI", "YJ", "YK", "YL", "YN", "YO", "YS", "YU", "YV", "YV0", "Z2", "Z3",
    "ZA", "ZB", "ZC4", "ZD7", "ZD8", "ZD9", "ZF", "ZK1N", "ZK1S", "ZK2", "ZK3", "ZL", "ZL7", "ZL8",
    "ZL9", "ZP", "ZS", "ZS8",
];
/// WSJT-X's `m_sfx`: the suffixes a compound call may carry and still send RR73.
const SFX: [&str; 12] = ["P", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A"];

/// WSJT-X's `Radio::base_callsign`: the longer side of the slash.
fn base_callsign(call: &str) -> &str {
    match call.find('/') {
        Some(i) if call.len() - i > i => &call[i + 1..],
        Some(i) => &call[..i],
        None => call,
    }
}

/// WSJT-X's `shortList`: the part before the first slash is a listed prefix, or the part after it a listed suffix.
fn short_list(call: &str) -> bool {
    let i = call.find('/').unwrap_or(call.len());
    let (head, tail) = (&call[..i], call.get(i + 1..).unwrap_or(""));
    PFX.contains(&head) || SFX.contains(&tail)
}

/// RR73 is refused for my call: a compound call not on the short list (`on_txrb4_doubleClicked`'s first clause).
pub fn rr73_refused(my_call: &str) -> bool {
    let my = my_call.trim().to_ascii_uppercase();
    my != base_callsign(&my) && !short_list(&my)
}

/// Tx4 sends RRR (true) or RR73 (false) — WSJT-X's `!m_send_RR73` — for my call, from Settings' choice. `ft4`: the
/// mode on the air is FT4, which always sends RR73.
pub fn tx4_rrr(prefer_rrr: bool, my_call: &str, ft4: bool) -> bool {
    if ft4 {
        return false;
    }
    rr73_refused(my_call) || prefer_rrr
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_compound_call_rule_is_wsjtxs_short_list() {
        for (call, refused) in [
            ("KD9TAW", false),
            ("KD9TAW/P", false),
            ("KD9TAW/A", false),
            ("kd9taw/9", false),
            ("DL/KD9TAW", false),
            ("VP2V/KD9TAW", false),
            ("MM/KD9TAW", false),
            ("KD9TAW/MM", true),
            ("KD9TAW/QRP", true),
            ("XX/KD9TAW", true),
            ("PJ4/KD9TAW", true),
        ] {
            assert_eq!(rr73_refused(call), refused, "{call}");
        }
    }

    /// FNV-1a 64 over the entries joined by commas, in order.
    fn fnv(xs: &[&str]) -> u64 {
        xs.join(",").bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3)
        })
    }

    /// THE TABLES ARE WSJT-X 3.0.2'S, ENTRY FOR ENTRY: counted and checksummed as diffed against `m_pfx` / `m_sfx`
    /// in `widgets/mainwindow.cpp`, so dropping, adding or reordering one entry fails here (the UI's copy is held
    /// equal to this one by `tx4Final.test.ts`).
    #[test]
    fn the_tables_are_wsjtxs_339_prefixes_and_12_suffixes() {
        assert_eq!((PFX.len(), SFX.len()), (339, 12));
        assert_eq!(fnv(&PFX), 0x9078_96f3_3d09_a832, "m_pfx changed");
        assert_eq!(fnv(&SFX), 0xd534_2b54_f0d2_5893, "m_sfx changed");
    }

    #[test]
    fn tx4_is_rrr_for_a_refused_call_and_rr73_in_ft4() {
        assert!(!tx4_rrr(false, "KD9TAW", false));
        assert!(tx4_rrr(true, "KD9TAW", false));
        assert!(tx4_rrr(false, "KD9TAW/MM", false));
        assert!(!tx4_rrr(false, "KD9TAW/P", false));
        assert!(!tx4_rrr(true, "KD9TAW", true));
        assert!(!tx4_rrr(false, "KD9TAW/MM", true));
    }
}
