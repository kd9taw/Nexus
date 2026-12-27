//! Shared domain types for the propagation pillars: bands, world regions, a
//! two-ended path spot, space-weather, and the small enums the advisor /
//! detector / dxped tracker share. Pure data + cheap geo glue.

use serde::{Deserialize, Serialize};

use crate::geo::maidenhead_to_latlon;

/// HF/VHF/UHF bands Nexus reasons about (FT8/FT4 relevant, and the UHF bands an
/// IC-9700-class station logs and chases grids on).
///
/// `Ord` follows declaration order (low band → high) and exists so collections
/// keyed on Band can be `BTreeMap`/`BTreeSet`: several operator-visible answers
/// (the advisor's region/bearing, the single "go now" opening alert) were
/// decided by HashMap iteration order on ties — a coin flip re-rolled per poll.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Band {
    B160,
    B80,
    B60,
    B40,
    B30,
    B20,
    B17,
    B15,
    B12,
    B10,
    B6,
    B4,
    B2,
    /// 70 cm (420–450 MHz).
    B70cm,
    /// 33 cm (902–928 MHz) — an ITU Region 2 allocation.
    B33cm,
    /// 23 cm (1240–1300 MHz).
    B23cm,
}

impl Band {
    pub const ALL: [Band; 16] = [
        Band::B160,
        Band::B80,
        Band::B60,
        Band::B40,
        Band::B30,
        Band::B20,
        Band::B17,
        Band::B15,
        Band::B12,
        Band::B10,
        Band::B6,
        Band::B4,
        Band::B2,
        Band::B70cm,
        Band::B33cm,
        Band::B23cm,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Band::B160 => "160m",
            Band::B80 => "80m",
            Band::B60 => "60m",
            Band::B40 => "40m",
            Band::B30 => "30m",
            Band::B20 => "20m",
            Band::B17 => "17m",
            Band::B15 => "15m",
            Band::B12 => "12m",
            Band::B10 => "10m",
            Band::B6 => "6m",
            Band::B4 => "4m",
            Band::B2 => "2m",
            Band::B70cm => "70cm",
            Band::B33cm => "33cm",
            Band::B23cm => "23cm",
        }
    }

    /// Representative center frequency (MHz).
    pub fn center_mhz(self) -> f64 {
        match self {
            Band::B160 => 1.9,
            Band::B80 => 3.6,
            Band::B60 => 5.36,
            Band::B40 => 7.1,
            Band::B30 => 10.13,
            Band::B20 => 14.1,
            Band::B17 => 18.1,
            Band::B15 => 21.2,
            Band::B12 => 24.9,
            Band::B10 => 28.5,
            Band::B6 => 50.2,
            Band::B4 => 70.2,
            Band::B2 => 144.2,
            Band::B70cm => 432.1,
            Band::B33cm => 903.1,
            Band::B23cm => 1296.1,
        }
    }

    /// Is this a VHF/UHF band (6 m and up), where "openings" — not the MUF — are the story?
    /// Every HF model (MUF, absorption, the path likelihood) skips these bands.
    pub fn is_vhf(self) -> bool {
        matches!(self, Band::B6 | Band::B4 | Band::B2) || self.is_uhf()
    }

    /// Is this a UHF band (70 cm and up)? These open by tropospheric enhancement only:
    /// sporadic-E, F2 and aurora do not reach them in practice, so the opening classifier
    /// and the advisor never claim those modes here.
    pub fn is_uhf(self) -> bool {
        matches!(self, Band::B70cm | Band::B33cm | Band::B23cm)
    }

    /// Parse a band label ("20m", "160M") back to a [`Band`] (inverse of
    /// [`Band::label`], case-insensitive). Used when ingesting ADIF log rows.
    pub fn from_label(s: &str) -> Option<Band> {
        Some(match s.trim().to_ascii_lowercase().as_str() {
            "160m" => Band::B160,
            "80m" => Band::B80,
            "60m" => Band::B60,
            "40m" => Band::B40,
            "30m" => Band::B30,
            "20m" => Band::B20,
            "17m" => Band::B17,
            "15m" => Band::B15,
            "12m" => Band::B12,
            "10m" => Band::B10,
            "6m" => Band::B6,
            "4m" => Band::B4,
            "2m" => Band::B2,
            "70cm" => Band::B70cm,
            "33cm" => Band::B33cm,
            "23cm" => Band::B23cm,
            _ => return None,
        })
    }

    /// Parse a band label the way the LOG and the AIR both spell it — as
    /// [`from_label`](Self::from_label), but also accepting the band-plan's FM
    /// channel token ("2m-fm" → 2 m). Both sides of a per-band award comparison
    /// must canonicalize identically, or a contact worked on an FM channel would
    /// never suppress the need it satisfies; this is the one parser they share.
    pub fn from_band_token(s: &str) -> Option<Band> {
        let t = s.trim().to_ascii_lowercase();
        Band::from_label(t.strip_suffix("-fm").unwrap_or(&t))
    }

    /// Map a frequency (MHz) to its band.
    ///
    /// Wherever the engine's `bandplan::band_for_dial` names a band this enum has, this names the
    /// same one (src-tauri's `the_award_band_table_names_every_band_the_engine_does` sweeps it):
    /// 60 m is the ADIF 5.06–5.5, so a UK 60 m spot (5.2585 up) is a 60 m spot. Some arms are
    /// wider than the engine's, which only labels a spot. The bands the enum does not count
    /// (2200 m, 630 m, 8 m, 5 m, 1.25 m and the microwaves) stay `None` here.
    pub fn from_mhz(f: f64) -> Option<Band> {
        let b = match f {
            x if (1.8..2.0).contains(&x) => Band::B160,
            x if (3.5..4.0).contains(&x) => Band::B80,
            x if (5.06..5.5).contains(&x) => Band::B60,
            x if (7.0..7.3).contains(&x) => Band::B40,
            x if (10.1..10.15).contains(&x) => Band::B30,
            x if (14.0..14.35).contains(&x) => Band::B20,
            x if (18.0..18.2).contains(&x) => Band::B17,
            x if (21.0..21.45).contains(&x) => Band::B15,
            x if (24.8..25.0).contains(&x) => Band::B12,
            x if (28.0..29.7).contains(&x) => Band::B10,
            x if (50.0..54.0).contains(&x) => Band::B6,
            x if (70.0..71.0).contains(&x) => Band::B4,
            x if (144.0..148.0).contains(&x) => Band::B2,
            x if (420.0..450.0).contains(&x) => Band::B70cm,
            x if (902.0..928.0).contains(&x) => Band::B33cm,
            x if (1240.0..1300.0).contains(&x) => Band::B23cm,
            _ => return None,
        };
        Some(b)
    }
}

/// DXCC mode-award class. The award totals count by class — CW / Phone / Digital — not by
/// individual mode, as ARRL does. A "new mode" need does NOT: it compares exact modes
/// ([`mode_key`]), and falls back to the class only for a station heard in a class alone
/// ([`exact_mode`]) or while the operator has asked for a new mode to be counted by class too
/// ([`crate::dxped::LogNeeds::count_new_mode_by_class`]). Nexus's work-now cards evaluate
/// [`ModeClass::Digital`]; an imported ADIF log's CW/SSB contacts still classify correctly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ModeClass {
    Cw,
    Phone,
    Digital,
}

impl ModeClass {
    /// Classify an ADIF MODE string. Anything not clearly CW or phone (incl.
    /// FT8/FT4/FT1/RTTY/PSK/JT* and blank) is treated as Digital.
    ///
    /// The phone arm carries more than the ADIF enumeration on purpose: this runs over
    /// IMPORTED logs, and the loggers operators import from write their own house
    /// spellings. `PH` is what the N3FJP family emits for phone (a real 11k-QSO log
    /// audited 2026-07-29 held 8 of them) and every digital-voice flavour is a voice
    /// contact. Getting one of these wrong costs twice: the QSO credits a DIGITAL mode
    /// slot it never earned (hiding a real digital need) AND leaves the phone slot
    /// looking unworked (fabricating a phantom "new mode" on phone).
    pub fn from_adif(mode: &str) -> ModeClass {
        match mode.trim().to_ascii_uppercase().as_str() {
            "CW" => ModeClass::Cw,
            "SSB" | "USB" | "LSB" | "AM" | "FM" | "PHONE" | "PH" | "DV" | "C4FM"
            | "DIGITALVOICE" | "DSTAR" | "FUSION" | "M17" | "FREEDV" => ModeClass::Phone,
            _ => ModeClass::Digital,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ModeClass::Cw => "CW",
            ModeClass::Phone => "Phone",
            ModeClass::Digital => "Digital",
        }
    }
}

/// A mode's own identity: what a "new mode" need compares, on the worked side (a logged
/// contact's stored mode) and the heard side (the mode a station is heard in) alike. FT8, FT4,
/// RTTY and PSK31 are four modes here, as they are on the callsign card.
///
/// Spellings of one identical mode fold together and nothing else does: both sidebands are SSB
/// (ADIF's own submodes of it), BPSK31 and BPSK63 are PSK31 and PSK63. FM and AM stay apart from
/// SSB, and FT4 from FT8. A token that does not say which mode it was, a bare `MFSK` or N3FJP's
/// generic `PH`, is left as it is and never guessed into one.
///
/// This is the UI's `modeKey` (`ui/src/features/callHistory.ts`) and the card's engine answer
/// (`tempo_core::logbook::query::mode_key`), to the character: ECMAScript's `trim()` (U+FEFF
/// yes, U+0085 no) and its full Unicode upper-casing. `ui/src/features/__fixtures__/mode-keys.json`
/// holds all three to one table.
pub fn mode_key(mode: &str) -> String {
    let m = mode
        .trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
        .to_uppercase();
    match m.as_str() {
        "USB" | "LSB" => "SSB".to_string(),
        "BPSK31" => "PSK31".to_string(),
        "BPSK63" => "PSK63".to_string(),
        _ => m,
    }
}

/// Whether `name`, trimmed and upper-cased, is one mode a contact is logged in: the modes a "new
/// mode" need may judge as modes of their own ([`exact_mode`], [`feed_mode`]).
///
/// A list, not a rule: judged as a mode of its own, a name no contact is ever logged under can
/// never be worked, and its need would never clear. Each spelling here is one a contact Nexus logs
/// or imports carries for that mode. Not here, so judged by its class: a class (`PHONE`, `PH`,
/// `DATA`, `DIGI`, a voice `DV`), a family (`PSK`, a bare `MFSK`), a retired name (`FT1`, `DX1`), a
/// beacon nobody works (`WSPR`, `FST4W`), and another program's own name for something no contact
/// here is logged as — PSK Reporter passes on whatever the reporting program calls its mode
/// (`VARAC`, `SAFECOM`). A mode the log can hold that is not named here (the rarer PSK
/// submodes) is judged by its class as well. `JTTY` is a mode of its own: a JTTY contact is stored
/// as JTTY, whether its log spelled it as a bare `MODE=JTTY` or `MODE=MFSK SUBMODE=JTTY`. `FREEDV`
/// is named too: Nexus logs FreeDV contacts under that name (FreeDV's own app hands them over, and
/// an imported `DIGITALVOICE`/`FREEDV` row is stored as it), and PSK Reporter's FreeDV reports say
/// `FREEDV`, so both sides meet in one key.
fn names_a_contact_mode(name: &str) -> bool {
    matches!(
        name,
        "CW" | "SSB"
            | "USB"
            | "LSB"
            | "AM"
            | "FM"
            | "FT8"
            | "FT4"
            | "FT2"
            | "TEMPOFAST"
            | "TEMPODEEP"
            | "Q65"
            | "FST4"
            | "RTTY"
            | "PSK31"
            | "PSK63"
            | "PSK125"
            | "QPSK31"
            | "JT65"
            | "JT9"
            | "JS8"
            | "JTTY"
            | "MSK144"
            | "OLIVIA"
            | "SSTV"
            | "FREEDV"
    )
}

/// The mode a station heard in `mode` is in, by [`mode_key`] ("FT8", "CW", "SSB" for "USB"), or
/// `None` when `mode` names no one mode a contact is logged in ([`names_a_contact_mode`]). A
/// cluster spot placed in the band plan by its frequency arrives as "Phone" or "Digital", a source
/// with no mode at all as "", and a PSK Reporter report as whatever the reporting program calls
/// it, "WSPR" for a beacon or "VARAC". The log cannot answer for such a mode, so the one mode need
/// it can back is "never worked this entity in any mode of the class" ([`ModeClass::from_adif`] of
/// the same `mode`).
pub fn exact_mode(mode: &str) -> Option<String> {
    let key = mode_key(mode);
    names_a_contact_mode(&key).then_some(key)
}

/// The one mode a structured feed's mode token names, by [`mode_key`]: a POTA or SOTA activator
/// spot's `mode`, or a mode a DXpedition announced. `None` for a token that names no one mode a
/// contact is logged in ([`names_a_contact_mode`]); such a station is judged by class, as a
/// cluster spot placed by its frequency is. Each name the list holds is one the activator feed's
/// own classifier names explicitly rather than placing by frequency.
pub(crate) fn feed_mode(token: &str) -> Option<String> {
    let m = token.trim().to_ascii_uppercase();
    names_a_contact_mode(&m).then(|| mode_key(&m))
}

/// Standard FT8 / FT4 / MSK144 DIGITAL "watering holes" (dial MHz). Checked FIRST because on
/// VHF these sit INSIDE the SSB window (6m 50.313, 2m 144.174) and would otherwise read as
/// voice, and on HF they pin the exact data spot regardless of band-edge fuzz. A spot of one of
/// these signals is reported at the dial up to ~+3.5 kHz (dial + audio offset), so each hole
/// matches a small window from 1 kHz below to 4 kHz above.
/// The digital watering holes, each WITH THE MODE IT IS. The mode used to live only in the
/// comments here, which is why a cluster spot on 14.074 reached the Needed board labelled
/// "Digital" while a PSK Reporter row for the same station said "FT8" — the board showed both,
/// on the same band, and the operator could not tell why (reported on 1.0.3).
const DIGITAL_HOLES: &[(f64, &str)] = &[
    (1.840, "FT8"), // 160m
    (3.573, "FT8"), // 80m
    (3.575, "FT4"),
    // 60 m carries TWO FT8 dials and has done since 2026-02-13, so BOTH are holes. A spot on
    // 5.357 was classified as bare "Digital" before this line existed, which on the busier of
    // the two dials is the wrong answer — see the ruling on `band_digital_mhz` below.
    (5.357, "FT8"),  // 60m WRC-15 worldwide segment 5351.5-5366.5 kHz (US: 9.15 W ERP)
    (5.3715, "FT8"), // 60m US channel, 5373.0 kHz centre (100 W ERP; US-only)
    (7.074, "FT8"),  // 40m
    (7.0475, "FT4"),
    (10.136, "FT8"), // 30m
    (10.140, "FT4"),
    (14.074, "FT8"), // 20m
    (14.080, "FT4"),
    (18.100, "FT8"), // 17m
    (18.104, "FT4"),
    (21.074, "FT8"), // 15m
    (21.140, "FT4"),
    (24.915, "FT8"), // 12m
    (24.919, "FT4"),
    (28.074, "FT8"), // 10m
    (28.180, "FT4"),
    (50.260, "MSK144"), // 6m
    (50.313, "FT8"),
    (50.318, "FT4"), // the 6 m FT4 dial `ft4_band_plan` tunes
    (50.323, "FT8"),
    (144.150, "MSK144"), // 2m
    (144.170, "FT4"),
    (144.174, "FT8"),
];

/// The SPECIFIC digital mode a frequency identifies, or `None` when it is not a watering hole.
///
/// The band plan is the only thing a comment-only cluster spot lets us believe, and on these
/// frequencies it says more than "digital" — 14.074 is FT8, 14.080 is FT4. Everywhere else the
/// class is genuinely all that is knowable, and the caller keeps using it.
///
/// Neighbouring windows overlap (FT4 3.575 sits inside FT8 3.573's), so of the holes whose window
/// holds the frequency the one named is the HIGHEST DIAL AT OR BELOW it — a signal is reported at
/// its dial plus its audio offset, never under its dial — and, when every one is above it, the
/// nearest (the 1 kHz allowance for a spotter's rounding). Taking the first match in table order
/// labelled 3.575, 18.104 and 24.919 FT8. On a Work click the UI opens the FT screen on the tier
/// this names, so it is more than a label.
pub fn digital_hole_mode(freq_mhz: f64) -> Option<&'static str> {
    // A dial typed as the spot's own frequency counts as at or below it despite rounding.
    let at_or_below = |h: f64| h <= freq_mhz + 1e-9;
    DIGITAL_HOLES
        .iter()
        .filter(|&&(h, _)| freq_mhz >= h - 0.001 && freq_mhz <= h + 0.004)
        .min_by(|&&(a, _), &&(b, _)| {
            at_or_below(b)
                .cmp(&at_or_below(a))
                .then((freq_mhz - a).abs().total_cmp(&(freq_mhz - b).abs()))
        })
        .map(|&(_, mode)| mode)
}

/// The band's primary digital (FT8) watering-hole dial (MHz) — the frequency a
/// digital-first prediction engine models the band at. VHF returns the FT8
/// call frequency for completeness (the P.533 engine excludes VHF anyway).
pub fn band_digital_mhz(band: Band) -> f64 {
    match band {
        Band::B160 => 1.840,
        Band::B80 => 3.573,
        // 60 m, and it is the one band where this constant needs a ruling rather than a lookup.
        //
        // ⭐ WHAT CHANGED, read 2026-09-07 from ARRL "60 Meter Band" (arrl.org/60-meter-band),
        // "60M Channel Allocation" (arrl.org/60m-channel-allocation) and the ARRL news item
        // "New 60-Meter Frequencies Available as of February 13", all three of which agree: an
        // FCC Report & Order of December 2025 took effect at 0000 EST on 2026-02-13 and split
        // US 60 m in two. FOUR channels survive at 100 W ERP — centres 5332.0, 5348.0, 5373.0
        // and 5405.0 kHz, USB dial = centre - 1.5 kHz — and a new 15 kHz segment,
        // 5351.5-5366.5 kHz, is open to General and above at 9.15 W ERP (15 W EIRP) with 2.8 kHz
        // of bandwidth. The old 5358.5 kHz channel — the one 5.357 dialled, and where 60 m FT8
        // lived worldwide — is ELIMINATED as a channel and absorbed into the low-power segment.
        //
        // So neither dial is "the" 60 m FT8 frequency any more, and which is right depends on
        // where the operator is and how much power they run:
        //   5.357   → inside the WRC-15 segment, which is the allocation MOST OF THE WORLD has,
        //             so it is where the DX is — but 9.15 W ERP for a US station, and FT8's
        //             ordinary many-signals-per-slot behaviour is only unambiguously legal here
        //             (the channels require the emission CENTRED on the channel centre, i.e.
        //             one signal at exactly 1500 Hz audio).
        //   5.3715  → US channel 5373.0, still 100 W ERP, and community reporting after the
        //             change (w3pie.org, 2026-02-13, read 2026-09-07) is that US DXers moved
        //             their 60 m FT8 here to keep the power. US-only: most of the world has no
        //             allocation at 5373 at all.
        //
        // THE RULING (2026-09-07, #175). This constant is the dial a digital-first PROPAGATION
        // model uses to represent the band; 14.5 kHz at 5 MHz changes nothing it computes, so
        // it stays on the same number `bandplan::ft8_band_plan` tunes — one 60 m dial in the
        // app, not two that disagree. The reason THAT number is 5.3715 and not 5.357 is a
        // transmit decision and it is argued where it is made, in `bandplan.rs`: moving the
        // band button to 5.357 would drop a US station's legal ceiling by ~10 dB without
        // telling them. Both dials are holes above, because CLASSIFYING a spot carries no such
        // risk and 5.357 is busy.
        Band::B60 => 5.3715,
        Band::B40 => 7.074,
        Band::B30 => 10.136,
        Band::B20 => 14.074,
        Band::B17 => 18.100,
        Band::B15 => 21.074,
        Band::B12 => 24.915,
        Band::B10 => 28.074,
        Band::B6 => 50.313,
        Band::B4 => 70.154,
        Band::B2 => 144.174,
        // The same dials `bandplan::ft8_band_plan` tunes. 33 cm has no FT8 dial there (no
        // published one was found), so it is modelled at the ARRL band plan's CW/SSB
        // weak-signal calling frequency.
        Band::B70cm => 432.065,
        Band::B33cm => 903.1,
        Band::B23cm => 1296.174,
    }
}

fn is_digital_hole(freq_mhz: f64) -> bool {
    digital_hole_mode(freq_mhz).is_some()
}

/// Classify the operating-mode CLASS of a raw DX-cluster / RBN spot for ROUTING (which cockpit)
/// PURELY from its FREQUENCY against the band plan. The free-text comment is NEVER consulted:
/// spotters put anything there — band/mode-change requests ("QSY 20 SSB"), chit-chat, "up 2",
/// UTC times, "loud in FM" — and trusting it is exactly what routed FT8 spots into the CW/phone
/// cockpits. The band plan is authoritative: 21.074 is FT8 (Digital), 14.030 is CW, 14.250 is
/// voice, full stop. Structured mode data from the networks (PSK Reporter / POTA / SOTA carry a
/// real mode field) is trusted on its OWN path — this fn serves only the comment-only cluster/
/// RBN wire, where the number on the dial is the one thing we can believe.
///
/// WHOSE BAND PLAN: the spotted station's own. `dx_call` is the callsign spotted, and it picks
/// the HF lines ([`hf_segment`]): a station in the US (the United States, Alaska, Hawaii) is
/// read by the FCC sub-band edges, which bind it by law (no US station may talk below 7.125 MHz),
/// and every other station by the IARU Region 1 HF band plan, whose phone starts lower (40 m
/// phone from 7.053, 15 m from 21.151). One set of US edges for the whole world classed every
/// European, African, Asian and Pacific SSB station between those lines as Digital: it fell out
/// of the phone health pill and wore the wrong mode on the Needed board. The call is read
/// through the DXCC resolver, never the comment; a call it cannot place gets the worldwide lines.
pub fn classify_spot_mode(freq_mhz: f64, dx_call: &str) -> ModeClass {
    // 1. Exact FT8/FT4/MSK digital watering holes (they sit inside CW/SSB windows on VHF).
    if is_digital_hole(freq_mhz) {
        return ModeClass::Digital;
    }
    // 2. HF band sections (CW / data-digital / phone), by the station's own plan.
    let us = crate::dxcc::resolve(dx_call)
        .and_then(|i| i.dxcc)
        .is_some_and(crate::dxcc::is_us_state_dxcc);
    let lines = if us { HfLines::Fcc } else { HfLines::Iaru };
    if let Some(class) = hf_segment(freq_mhz, lines) {
        return class;
    }
    // 3. VHF sections (6m/2m CW & SSB windows), else Digital.
    vhf_segment(freq_mhz)
}

/// The VHF/UHF section for a frequency. Only the 6m and 2m weak-signal CW/SSB windows are
/// encoded (the FT8/MSK holes are matched before this); everything else — FM simplex/repeaters,
/// 70cm, the digital sub-bands — returns Digital so a bare VHF frequency can never FABRICATE a
/// phone/CW need (and a VHF Digital need is itself gated out downstream). This is the only place
/// voice is inferred from a VHF frequency, and only inside the tight 6m/2m SSB calling windows.
fn vhf_segment(freq_mhz: f64) -> ModeClass {
    match freq_mhz {
        f if (50.0..50.1).contains(&f) => ModeClass::Cw, // 6m CW / beacon sub-band
        f if (50.1..50.3).contains(&f) => ModeClass::Phone, // 6m SSB (calling 50.125)
        f if (144.0..144.1).contains(&f) => ModeClass::Cw, // 2m CW
        f if (144.1..144.3).contains(&f) => ModeClass::Phone, // 2m SSB (calling 144.200)
        _ => ModeClass::Digital,
    }
}

/// Which HF band plan [`hf_segment`] draws its lines from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HfLines {
    /// The US FCC sub-band edges (47 CFR 97.305), for a station in the US.
    Fcc,
    /// The IARU Region 1 HF band plan (2023 revision), for every other station. Region 3's plan
    /// draws the same CW and data lines on 80, 20, 17, 15 and 12 m and starts 40 m phone a
    /// little lower; Region 1's are used for both, so a station is never read by US edges.
    Iaru,
}

/// The HF band-plan SECTION for a frequency: `Cw` below the CW/data line, `Digital` in the
/// RTTY/FT8 data middle, `Phone` at/above the phone line — or `None` when the frequency is off
/// the HF plan (VHF/UHF, 60m, or a band gap), where [`classify_spot_mode`] falls through to
/// [`vhf_segment`]. 30 m has no phone in any plan.
fn hf_segment(freq_mhz: f64, lines: HfLines) -> Option<ModeClass> {
    // (cw_top, phone_bottom) MHz per HF band.
    let (cw_top, phone_bottom) = match (lines, freq_mhz) {
        (HfLines::Fcc, f) if (1.8..2.0).contains(&f) => (1.810, 1.843), // CW < .810, data .810–.843 (FT8 1.840)
        (HfLines::Fcc, f) if (3.5..4.0).contains(&f) => (3.570, 3.600),
        (HfLines::Fcc, f) if (7.0..7.3).contains(&f) => (7.070, 7.125), // CW < .070 (DX window), data .070–.125 (FT4 7.0475 is a digital hole, matched first)
        (HfLines::Fcc, f) if (10.1..10.15).contains(&f) => (10.130, 10.151), // CW < .130, data .130–.150
        (HfLines::Fcc, f) if (14.0..14.35).contains(&f) => (14.070, 14.150),
        (HfLines::Fcc, f) if (18.06..18.17).contains(&f) => (18.095, 18.110),
        (HfLines::Fcc, f) if (21.0..21.45).contains(&f) => (21.070, 21.200),
        (HfLines::Fcc, f) if (24.89..24.99).contains(&f) => (24.915, 24.930),
        (HfLines::Fcc, f) if (28.0..29.7).contains(&f) => (28.070, 28.300),
        // IARU Region 1: CW to the first line; narrow data and beacons to the second; all modes,
        // phone included, above it.
        (HfLines::Iaru, f) if (1.8..2.0).contains(&f) => (1.838, 1.843),
        (HfLines::Iaru, f) if (3.5..4.0).contains(&f) => (3.570, 3.600),
        (HfLines::Iaru, f) if (7.0..7.3).contains(&f) => (7.040, 7.053),
        (HfLines::Iaru, f) if (10.1..10.15).contains(&f) => (10.130, 10.151),
        (HfLines::Iaru, f) if (14.0..14.35).contains(&f) => (14.070, 14.112),
        (HfLines::Iaru, f) if (18.06..18.17).contains(&f) => (18.095, 18.111),
        (HfLines::Iaru, f) if (21.0..21.45).contains(&f) => (21.070, 21.151),
        (HfLines::Iaru, f) if (24.89..24.99).contains(&f) => (24.915, 24.931),
        (HfLines::Iaru, f) if (28.0..29.7).contains(&f) => (28.070, 28.225),
        _ => return None, // off the HF plan (VHF/UHF, 60m, gaps) — the comment decides
    };
    Some(if freq_mhz < cw_top {
        ModeClass::Cw
    } else if freq_mhz >= phone_bottom {
        ModeClass::Phone
    } else {
        ModeClass::Digital
    })
}

/// Coarse world region (for "point NE at Europe" style guidance).
///
/// `Ord` (declaration order) exists for deterministic tie-breaks — see [`Band`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Region {
    NorthAmerica,
    SouthAmerica,
    Europe,
    Africa,
    Asia,
    Oceania,
    Unknown,
}

impl Region {
    pub fn label(self) -> &'static str {
        match self {
            Region::NorthAmerica => "North America",
            Region::SouthAmerica => "South America",
            Region::Europe => "Europe",
            Region::Africa => "Africa",
            Region::Asia => "Asia",
            Region::Oceania => "Oceania",
            Region::Unknown => "—",
        }
    }

    /// Crude continent binning from lat/lon (good enough for direction hints).
    pub fn from_latlon(lat: f64, lon: f64) -> Region {
        // Order matters; first matching box wins.
        if (35.0..72.0).contains(&lat) && (-12.0..40.0).contains(&lon) {
            Region::Europe
        } else if (5.0..75.0).contains(&lat) && (40.0..180.0).contains(&lon) {
            Region::Asia
        } else if (-50.0..5.0).contains(&lat) && (110.0..180.0).contains(&lon) {
            Region::Oceania
        } else if (-35.0..37.0).contains(&lat) && (-18.0..52.0).contains(&lon) {
            Region::Africa
        } else if (-56.0..14.0).contains(&lat) && (-82.0..-34.0).contains(&lon) {
            Region::SouthAmerica
        } else if (5.0..75.0).contains(&lat) && (-170.0..-50.0).contains(&lon) {
            Region::NorthAmerica
        } else {
            Region::Unknown
        }
    }

    pub fn from_grid(grid: &str) -> Region {
        maidenhead_to_latlon(grid)
            .map(|(lat, lon)| Region::from_latlon(lat, lon))
            .unwrap_or(Region::Unknown)
    }
}

/// A two-ended reception report (PSK Reporter style): `tx` was heard by `rx`.
/// The detector consumes the simpler [`crate::Spot`] (the far end); the advisor
/// and dxped tracker use this so they can tell "who hears me" from "who I hear".
#[derive(Debug, Clone)]
pub struct PathSpot {
    pub time: i64,
    pub tx_call: String,
    pub tx_grid: Option<String>,
    pub rx_call: String,
    pub rx_grid: Option<String>,
    pub band: Band,
    pub mode: Option<String>,
    pub snr: Option<f32>,
    /// Exact spot frequency (MHz) when the source carries one (DX cluster / RBN).
    /// PSK Reporter MQTT is band-level → `None`. Lets map click-to-work land ON the
    /// spot (a CW DX at 14.0235 must be worked there, not at a band default).
    pub freq_mhz: Option<f64>,
}

/// Which side of a path the operator is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    /// Operator transmitted; the far end heard us ("who hears me").
    HeardMe,
    /// Operator received; we heard the far end ("who I hear").
    IHeard,
    /// Neither end is the operator.
    Neither,
}

/// Whether `call`, as a report writes it, is the operator's own (`me`, as they sign). PSK Reporter's
/// live feed writes the slash in a call as a dot (`crate::pskr_mqtt`), so KD9TAW.P is KD9TAW/P. The
/// whole call: KD9TAW is not KD9TAW/P. Ask this of a report, never compare the two as text.
pub fn is_own_call(call: &str, me: &str) -> bool {
    let (call, me) = (call.to_uppercase(), me.to_uppercase());
    call == me || (call.contains('.') && call.replace('.', "/") == me)
}

impl PathSpot {
    /// Which side of this path the operator (`me`) is on ([`is_own_call`]).
    pub fn side(&self, me: &str) -> Side {
        if is_own_call(&self.tx_call, me) {
            Side::HeardMe
        } else if is_own_call(&self.rx_call, me) {
            Side::IHeard
        } else {
            Side::Neither
        }
    }

    /// The far-end callsign relative to the operator.
    pub fn far_call(&self, me: &str) -> Option<&str> {
        match self.side(me) {
            Side::HeardMe => Some(&self.rx_call),
            Side::IHeard => Some(&self.tx_call),
            Side::Neither => None,
        }
    }

    /// The far-end grid relative to the operator.
    pub fn far_grid(&self, me: &str) -> Option<&str> {
        match self.side(me) {
            Side::HeardMe => self.rx_grid.as_deref(),
            Side::IHeard => self.tx_grid.as_deref(),
            Side::Neither => None,
        }
    }
}

/// Current space-weather snapshot (from NOAA SWPC).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SpaceWx {
    /// Solar flux index (10.7 cm).
    pub sfi: f32,
    /// 12-month smoothed sunspot number (R12) from the solar-cycle feed, when
    /// available. `None` → consumers derive it from SFI (Covington inversion).
    /// Serde-default so persisted/cached snapshots stay compatible.
    #[serde(default)]
    pub ssn: Option<f32>,
    /// Planetary K-index (0–9).
    pub kp: f32,
    /// Planetary A-index.
    pub a_index: f32,
    /// GOES long-band X-ray flux (W/m²); ≥ 1e-5 is an M-class flare.
    pub xray_long: f32,
}

impl Default for SpaceWx {
    fn default() -> Self {
        // Benign mid-cycle defaults.
        Self {
            sfi: 120.0,
            ssn: None,
            kp: 2.0,
            a_index: 8.0,
            xray_long: 1e-7,
        }
    }
}

impl SpaceWx {
    /// True if an M-class (or larger) flare is in progress (low-band fadeout risk).
    pub fn flare_in_progress(&self) -> bool {
        self.xray_long >= 1e-5
    }

    /// Flare class letter (A/B/C/M/X) for display.
    pub fn xray_class(&self) -> char {
        match self.xray_long {
            x if x >= 1e-4 => 'X',
            x if x >= 1e-5 => 'M',
            x if x >= 1e-6 => 'C',
            x if x >= 1e-7 => 'B',
            _ => 'A',
        }
    }
}

/// When each number in a [`SpaceWx`] was measured, as NOAA's own product stamps it (Unix
/// seconds, UTC) — the "is this real, and how old is it" half of a space-weather reading.
///
/// `None` means Nexus has no reading of that quantity: the number beside it is a stand-in
/// the model runs on ([`SpaceWx::default`]), and it is never shown as a reading, written into
/// a logged contact, or turned into band advice, an alert or a toast. `Some` is the sample's
/// own time, never the time Nexus fetched it, so a feed that stops updating ages honestly.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceWxStamps {
    /// The 10.7 cm solar flux reading (Penticton's local-noon reading, 20:00 UT).
    #[serde(default)]
    pub sfi_at: Option<i64>,
    /// The 1-minute estimated planetary Kp.
    #[serde(default)]
    pub kp_at: Option<i64>,
    /// The GOES long-band (0.1–0.8 nm) X-ray sample.
    #[serde(default)]
    pub xray_at: Option<i64>,
    /// 00:00 UT of the day the daily planetary A belongs to (NOAA issues a day's A after it
    /// ends, so this is normally yesterday).
    #[serde(default)]
    pub a_day: Option<i64>,
}

impl SpaceWxStamps {
    /// Whether any of the four numbers is a reading NOAA answered.
    pub fn any(&self) -> bool {
        self.sfi_at.is_some()
            || self.kp_at.is_some()
            || self.xray_at.is_some()
            || self.a_day.is_some()
    }

    /// The stamp of `key`'s number (`None` = a stand-in).
    pub fn at(&self, key: WxKey) -> Option<i64> {
        match key {
            WxKey::Sfi => self.sfi_at,
            WxKey::Kp => self.kp_at,
            WxKey::Xray => self.xray_at,
            WxKey::A => self.a_day,
        }
    }

    /// Whether `key`'s number may speak for `now`: measured, and younger than
    /// [`WxKey::fresh_secs`]. The server's copy of the UI's `wxUsable`, with the same limits, so
    /// a line the station builds (an insight, a banner, a model word, the cap edge) cannot speak
    /// from a reading the gauge beside it draws as old. A future stamp reads as fresh.
    pub fn usable(&self, key: WxKey, now: i64) -> bool {
        self.at(key).is_some_and(|at| now - at < key.fresh_secs())
    }

    /// Whether the propagation model may give a word: it rests on the solar flux and, for the
    /// polar, auroral and VHF words, on the Kp, so both must be usable. Otherwise a band says
    /// only what was heard ([`crate::PropAdvisor::without_model`]).
    pub fn model_usable(&self, now: i64) -> bool {
        self.usable(WxKey::Sfi, now) && self.usable(WxKey::Kp, now)
    }
}

/// Which number of a [`SpaceWx`] a stamp belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WxKey {
    Sfi,
    Kp,
    Xray,
    A,
}

impl WxKey {
    /// How long a reading speaks for "now", in seconds: the product's cadence plus the station's
    /// poll — the UI's `WX_STALE_SECS`. Kp is a 1-minute product behind a 5-minute snapshot; GOES
    /// X-ray is 1-minute; the SFI is one noon reading a day; the daily A is issued at 00:30 UT
    /// for the day before, and its stamp is that day's 00:00.
    pub const fn fresh_secs(self) -> i64 {
        match self {
            WxKey::Kp => 15 * 60,
            WxKey::Xray => 10 * 60,
            WxKey::Sfi => 48 * 3600,
            WxKey::A => 50 * 3600,
        }
    }
}

impl SpaceWx {
    /// This reading with every Kp and X-ray that may not speak for `now` replaced by the quiet
    /// stand-in ([`SpaceWx::default`]): what the insights, banners, opening detector and model
    /// run on, so an hours-old Kp 6 raises no storm line and a GOES gap's last flux no flare
    /// line. The gauges still show the measured numbers, aged, from the snapshot's view.
    pub fn speaking_now(&self, stamps: &SpaceWxStamps, now: i64) -> SpaceWx {
        let quiet = SpaceWx::default();
        SpaceWx {
            kp: if stamps.usable(WxKey::Kp, now) {
                self.kp
            } else {
                quiet.kp
            },
            xray_long: if stamps.usable(WxKey::Xray, now) {
                self.xray_long
            } else {
                quiet.xray_long
            },
            ..*self
        }
    }
}

/// NOAA radio-blackout R-scale (0 = none) from the GOES long X-ray flux (W/m²):
/// R1 ≥ M1 (1e-5), R2 ≥ M5 (5e-5), R3 ≥ X1 (1e-4), R4 ≥ X10 (1e-3), R5 ≥ X20 (2e-3).
/// An M/X flare raises daytime D-layer absorption → sunlit-side HF blackout (low bands).
pub fn r_scale(xray_long: f32) -> u8 {
    match xray_long {
        x if x >= 2e-3 => 5,
        x if x >= 1e-3 => 4,
        x if x >= 1e-4 => 3,
        x if x >= 5e-5 => 2,
        x if x >= 1e-5 => 1,
        _ => 0,
    }
}

/// NOAA D-RAP subsolar "Highest Affected Frequency" (MHz, ≥0) for a GOES long
/// X-ray flux: HAF = 10·log10(flux) + 65 (anchors M1 → 15 MHz, X1 → 25 MHz).
/// Away from the subsolar point it tapers as cos(solar zenith)^0.75 — the map
/// layer does the geography; this is the ceiling the flare insight quotes.
/// Quiet sun (A/B-class) yields 0 — nothing in HF is affected.
pub fn flare_haf_mhz(xray_long: f32) -> f32 {
    if xray_long <= 0.0 {
        return 0.0;
    }
    (10.0 * xray_long.log10() + 65.0).max(0.0)
}

/// The propagation mode behind an opening (grounded in the research thresholds).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PropMode {
    SporadicE,
    F2,
    Aurora,
    MeteorScatter,
    Tropo,
    Unknown,
}

impl PropMode {
    pub fn label(self) -> &'static str {
        match self {
            PropMode::SporadicE => "Sporadic-E",
            PropMode::F2 => "F2",
            PropMode::Aurora => "Aurora",
            PropMode::MeteorScatter => "Meteor scatter",
            PropMode::Tropo => "Tropo",
            PropMode::Unknown => "Unknown",
        }
    }
}

/// Honest confidence word tied to observed evidence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Confidence {
    Strong,
    Likely,
    Marginal,
}

impl Confidence {
    pub fn label(self) -> &'static str {
        match self {
            Confidence::Strong => "Strong",
            Confidence::Likely => "Likely",
            Confidence::Marginal => "Marginal",
        }
    }

    /// From an observed unique-station count + whether the path is two-way.
    pub fn from_evidence(unique: usize, bidirectional: bool) -> Confidence {
        if unique >= 10 && bidirectional {
            Confidence::Strong
        } else if unique >= 3 {
            Confidence::Likely
        } else {
            Confidence::Marginal
        }
    }
}

/// Per-band activity tier for the band ladder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ActivityTier {
    Active,
    Moderate,
    Quiet,
    Closed,
}

impl ActivityTier {
    pub fn label(self) -> &'static str {
        match self {
            ActivityTier::Active => "Active",
            ActivityTier::Moderate => "Moderate",
            ActivityTier::Quiet => "Quiet",
            ActivityTier::Closed => "Closed",
        }
    }

    pub fn from_score(score: f32) -> ActivityTier {
        if score >= 0.6 {
            ActivityTier::Active
        } else if score >= 0.25 {
            ActivityTier::Moderate
        } else if score > 0.03 {
            ActivityTier::Quiet
        } else {
            ActivityTier::Closed
        }
    }
}

/// Classify the propagation mode behind a VHF opening from geometry + space
/// weather (research thresholds): Es ≈ 500–2350 km single-hop & SFI-independent;
/// F2 > 4000 km & SFI ≥ 150; aurora Kp-gated & ≤ 1800 km.
pub fn classify_vhf_mode(median_km: f64, max_km: f64, wx: &SpaceWx) -> PropMode {
    if wx.kp >= 5.0 && max_km <= 1800.0 {
        PropMode::Aurora
    } else if max_km > 4000.0 && wx.sfi >= 150.0 {
        PropMode::F2
    } else if (480.0..=5000.0).contains(&median_km) {
        // 500–2350 single-hop, up to ~5000 multi-hop.
        PropMode::SporadicE
    } else if median_km < 480.0 && max_km < 2200.0 {
        PropMode::MeteorScatter
    } else {
        PropMode::Unknown
    }
}

#[cfg(test)]
mod tests {

    /// The server's freshness rule is the UI's: usable strictly before the limit, a stand-in
    /// never, a future stamp always.
    /// The operator is known on either end of a path, in the spelling they sign and in the live
    /// feed's, and nobody else is taken for them.
    #[test]
    fn the_operator_is_known_on_both_ends_in_either_spelling() {
        let path = |tx: &str, rx: &str| PathSpot {
            time: 0,
            tx_call: tx.into(),
            tx_grid: None,
            rx_call: rx.into(),
            rx_grid: None,
            band: Band::B20,
            mode: None,
            snr: None,
            freq_mhz: None,
        };
        for (me, own) in [
            ("KD9TAW", "kd9taw"),
            ("KD9TAW/P", "KD9TAW/P"),
            ("kd9taw/p", "KD9TAW.P"),
            ("VE3/KD9TAW", "VE3.KD9TAW"),
        ] {
            assert_eq!(path(own, "DL1AA").side(me), Side::HeardMe, "{own} sends");
            assert_eq!(path("DL1AA", own).side(me), Side::IHeard, "{own} receives");
            assert_eq!(path("DL1AA", own).far_call(me), Some("DL1AA"));
        }
        for (me, other) in [
            ("KD9TAW", "KD9TAW.P"),
            ("KD9TAW/P", "KD9TAW"),
            ("KD9TAW/P", "KD9TAW.7"),
        ] {
            assert_eq!(path(other, "DL1AA").side(me), Side::Neither, "{me}");
            assert_eq!(path("DL1AA", other).side(me), Side::Neither, "{me}");
        }
    }

    #[test]
    fn a_reading_speaks_for_now_only_inside_its_products_limit() {
        use super::{SpaceWxStamps, WxKey};
        const NOW: i64 = 1_761_800_000;
        for key in [WxKey::Sfi, WxKey::Kp, WxKey::Xray, WxKey::A] {
            let at = |t: i64| {
                let mut s = SpaceWxStamps::default();
                match key {
                    WxKey::Sfi => s.sfi_at = Some(t),
                    WxKey::Kp => s.kp_at = Some(t),
                    WxKey::Xray => s.xray_at = Some(t),
                    WxKey::A => s.a_day = Some(t),
                }
                s
            };
            let lim = key.fresh_secs();
            assert!(at(NOW - lim + 1).usable(key, NOW), "{key:?} just inside");
            assert!(!at(NOW - lim).usable(key, NOW), "{key:?} at the limit");
            assert!(at(NOW + 60).usable(key, NOW), "{key:?} future-stamped");
            assert!(
                !SpaceWxStamps::default().usable(key, NOW),
                "{key:?} stand-in"
            );
        }
        assert_eq!(WxKey::Kp.fresh_secs(), 900);
        assert_eq!(WxKey::Xray.fresh_secs(), 600);
        assert_eq!(WxKey::Sfi.fresh_secs(), 48 * 3600);
        assert_eq!(WxKey::A.fresh_secs(), 50 * 3600);
    }

    /// An hours-old storm Kp and a GOES gap's flare flux are replaced by the quiet stand-ins
    /// for everything that interprets them; fresh ones pass through; the SFI is untouched.
    #[test]
    fn only_fresh_kp_and_xray_reach_the_lines_that_interpret_them() {
        use super::{SpaceWx, SpaceWxStamps};
        const NOW: i64 = 1_761_800_000;
        let storm = SpaceWx {
            sfi: 90.0,
            ssn: None,
            kp: 6.0,
            a_index: 40.0,
            xray_long: 2e-4,
        };
        let old = SpaceWxStamps {
            sfi_at: Some(NOW - 3600),
            kp_at: Some(NOW - 2 * 3600),
            xray_at: Some(NOW - 2 * 3600),
            a_day: None,
        };
        let q = storm.speaking_now(&old, NOW);
        assert_eq!(q.kp, SpaceWx::default().kp);
        assert_eq!(q.xray_long, SpaceWx::default().xray_long);
        assert!(!q.flare_in_progress());
        assert_eq!(q.sfi, 90.0);
        let fresh = SpaceWxStamps {
            kp_at: Some(NOW - 60),
            xray_at: Some(NOW - 60),
            ..old
        };
        let f = storm.speaking_now(&fresh, NOW);
        assert_eq!((f.kp, f.xray_long), (6.0, 2e-4));
        // The model needs both a usable flux and a usable Kp.
        assert!(fresh.model_usable(NOW));
        assert!(!old.model_usable(NOW), "stale Kp: no model word");
        let no_sfi = SpaceWxStamps {
            sfi_at: None,
            ..fresh
        };
        assert!(!no_sfi.model_usable(NOW));
    }

    /// Reported on 1.0.3: the Needed board showed "Digital" for some rows and "FT8" for others,
    /// on the same band — and the "Digital" ones were FT8 when clicked.
    ///
    /// Two producers fill that column. A PSK Reporter row carries the real mode ("FT8"); a
    /// cluster spot was stamped with `classify_spot_mode().label()`, which is only ever the CLASS.
    /// The band plan knows better on these frequencies and always did — the mode was sitting in
    /// the comments of the hole table instead of in the data.
    #[test]
    fn a_watering_hole_names_the_mode_it_actually_is() {
        assert_eq!(digital_hole_mode(14.074), Some("FT8"));
        assert_eq!(digital_hole_mode(14.080), Some("FT4"));
        assert_eq!(digital_hole_mode(7.074), Some("FT8"));
        assert_eq!(digital_hole_mode(7.0475), Some("FT4"));
        assert_eq!(digital_hole_mode(144.174), Some("FT8"));
        assert_eq!(digital_hole_mode(144.150), Some("MSK144"));
        // The tolerance the classifier already used: a spot a little off the centre still counts.
        assert_eq!(digital_hole_mode(14.0745), Some("FT8"));
        // #175 — BOTH 60 m FT8 dials, which is the point: the US kept four 100 W channels AND
        // gained the 5351.5-5366.5 kHz worldwide segment on 2026-02-13, so FT8 is on two dials
        // and a table with one of them stamps the other "Digital". A spot at the dial and a
        // spot at the dial + an audio offset must both land.
        assert_eq!(
            digital_hole_mode(5.357),
            Some("FT8"),
            "the WRC-15 segment dial"
        );
        assert_eq!(
            digital_hole_mode(5.3585),
            Some("FT8"),
            "…and a signal 1.5 kHz up in it"
        );
        assert_eq!(
            digital_hole_mode(5.3715),
            Some("FT8"),
            "the US 5373.0 kHz channel dial"
        );
        assert_eq!(
            digital_hole_mode(5.373),
            Some("FT8"),
            "…and its channel centre"
        );
    }

    /// Off a hole there is genuinely nothing more specific to say, and the caller keeps using the
    /// class. This is the half that stops the fix inventing a mode from a bare frequency.
    #[test]
    fn a_frequency_that_is_not_a_hole_names_no_mode() {
        assert_eq!(digital_hole_mode(14.030), None); // 20m CW
        assert_eq!(digital_hole_mode(14.250), None); // 20m phone
        assert_eq!(digital_hole_mode(14.100), None); // NCDXF beacons, not a hole
        assert_eq!(digital_hole_mode(0.0), None);
        // The 60 m control. Two holes on one small band must not smear into one another or into
        // the CW/voice channels between them — 5.3465 is US channel 2's dial, 5.3625 is inside
        // the WRC-15 segment but above the FT8 window, and neither is an FT8 spot.
        assert_eq!(
            digital_hole_mode(5.3465),
            None,
            "60m channel 2 is not an FT8 hole"
        );
        assert_eq!(
            digital_hole_mode(5.3625),
            None,
            "the rest of the WRC-15 segment is not one"
        );
        assert_eq!(
            digital_hole_mode(5.3305),
            None,
            "60m channel 1 is not one either"
        );
    }

    /// Every dial names its own mode, even where a neighbour's window reaches it. The lookup used
    /// to return the FIRST hole whose window held the frequency, and an FT4 dial 2–4 kHz above
    /// an FT8 one sits inside the FT8 window: a cluster spot on 3.575, 18.104 or 24.919 came back
    /// "FT8", and a Work click on it opened the FT screen on FT8 at an FT4 dial. 10.140 and
    /// 144.174 were right only because `dial + 0.004` happened to round just below them.
    ///
    /// The list is the app's own FT8/FT4 plans (`tempo-app` `bandplan.rs`), typed out here, not
    /// read back from `DIGITAL_HOLES`, so a wrong row in the table cannot agree with itself.
    #[test]
    fn every_dial_names_its_own_mode_even_beside_a_neighbour() {
        let dials: &[(f64, &str)] = &[
            (1.840, "FT8"),
            (3.573, "FT8"),
            (3.575, "FT4"),
            (5.357, "FT8"),
            (5.3715, "FT8"),
            (7.074, "FT8"),
            (7.0475, "FT4"),
            (10.136, "FT8"),
            (10.140, "FT4"),
            (14.074, "FT8"),
            (14.080, "FT4"),
            (18.100, "FT8"),
            (18.104, "FT4"),
            (21.074, "FT8"),
            (21.140, "FT4"),
            (24.915, "FT8"),
            (24.919, "FT4"),
            (28.074, "FT8"),
            (28.180, "FT4"),
            (50.260, "MSK144"),
            (50.313, "FT8"),
            (50.318, "FT4"), // 6 m FT4, as `ft4_band_plan` tunes it
            (50.323, "FT8"),
            (144.150, "MSK144"),
            (144.170, "FT4"),
            (144.174, "FT8"),
        ];
        for &(dial, mode) in dials {
            // The dial itself, a hair either side of it (the float-luck cases flip on a few Hz),
            // and a signal 1.5 kHz up the passband — unless that reaches the next dial up.
            for off in [0.0, -0.000_001, 0.000_001, 0.0015] {
                let f = dial + off;
                let passes_another = dials.iter().any(|&(d, _)| d > dial && d <= f + 1e-9);
                if off > 0.0 && passes_another {
                    continue;
                }
                // A hair under a dial with another dial within 4 kHz below it belongs to that
                // lower dial (the rule is "the highest dial at or below"), so it is not this
                // dial's case to assert.
                if off < 0.0 && dials.iter().any(|&(d, _)| d < dial && d >= f - 0.004) {
                    continue;
                }
                assert_eq!(digital_hole_mode(f), Some(mode), "{dial} + {off} MHz");
            }
        }
        // Between two dials: the dial below wins, as the signal is reported above its own dial.
        assert_eq!(
            digital_hole_mode(3.574),
            Some("FT8"),
            "1 kHz up from FT8 3.573"
        );
        assert_eq!(
            digital_hole_mode(3.576),
            Some("FT4"),
            "1 kHz up from FT4 3.575"
        );
        assert_eq!(
            digital_hole_mode(18.1035),
            Some("FT8"),
            "3.5 kHz up from FT8 18.100"
        );
        assert_eq!(
            digital_hole_mode(144.1735),
            Some("FT4"),
            "3.5 kHz up from FT4 144.170"
        );
        // Below every dial in reach: the nearest dial above (the 1 kHz rounding allowance).
        assert_eq!(
            digital_hole_mode(3.5725),
            Some("FT8"),
            "0.5 kHz under FT8 3.573"
        );
        assert_eq!(
            digital_hole_mode(50.3175),
            Some("FT4"),
            "0.5 kHz under FT4 50.318, past the top of FT8 50.313's window"
        );
    }

    /// The fix changes which hole NAMES a frequency, never whether it is one: the set of
    /// frequencies inside some hole's window is what `classify_spot_mode` routes on, and it must
    /// be exactly what it was. Swept in 10 Hz steps across every window and its surroundings.
    #[test]
    fn which_frequencies_are_holes_is_unchanged() {
        let in_a_window = |f: f64| {
            DIGITAL_HOLES
                .iter()
                .any(|&(h, _)| f >= h - 0.001 && f <= h + 0.004)
        };
        for &(dial, _) in DIGITAL_HOLES {
            let mut step = -300;
            while step <= 800 {
                let f = dial + f64::from(step) * 0.000_01;
                assert_eq!(digital_hole_mode(f).is_some(), in_a_window(f), "{f} MHz");
                step += 1;
            }
        }
    }

    /// The classifier itself is untouched — it still answers with the class, so every existing
    /// routing and gating decision built on it behaves exactly as before.
    #[test]
    fn naming_the_mode_did_not_change_how_a_spot_is_classified() {
        assert_eq!(classify_spot_mode(14.074, "W1AW"), ModeClass::Digital);
        assert_eq!(classify_spot_mode(14.080, "W1AW"), ModeClass::Digital);
        assert_eq!(classify_spot_mode(14.030, "W1AW"), ModeClass::Cw);
        assert_eq!(classify_spot_mode(14.250, "W1AW"), ModeClass::Phone);
    }
    use super::*;

    #[test]
    fn band_from_mhz() {
        assert_eq!(Band::from_mhz(50.313), Some(Band::B6));
        assert_eq!(Band::from_mhz(14.074), Some(Band::B20));
        assert_eq!(Band::from_mhz(144.174), Some(Band::B2));
        assert_eq!(Band::from_mhz(5.0), None);
    }

    /// 60 m is the engine's band (`bandplan::band_for_dial`, the ADIF edges): from 5.06 MHz,
    /// where the UK's 60 m (5.2585 up) sits, to 5.5. A spot there is a 60 m spot.
    #[test]
    fn sixty_metres_has_the_engine_edges() {
        for f in [5.06, 5.2585, 5.2999, 5.357, 5.45, 5.4999] {
            assert_eq!(Band::from_mhz(f), Some(Band::B60), "{f} MHz");
        }
        for f in [5.0599, 5.5] {
            assert_eq!(Band::from_mhz(f), None, "{f} MHz");
        }
    }

    #[test]
    fn band_from_label_roundtrips() {
        for b in Band::ALL {
            assert_eq!(Band::from_label(b.label()), Some(b));
        }
        assert_eq!(Band::from_label("20M"), Some(Band::B20)); // case-insensitive
        assert_eq!(Band::from_label("13cm"), None);
    }

    /// 70 cm, 33 cm and 23 cm are bands Nexus names, both ways: a frequency inside the US
    /// allocation (420–450, 902–928, 1240–1300 MHz) lands on the band, the band's label parses
    /// back to it, and a frequency just outside each edge lands on nothing.
    #[test]
    fn the_uhf_bands_map_both_ways() {
        let at = |f: f64| Band::from_mhz(f).map(|b| b.label());
        for (lo, hi, label) in [
            (420.0, 449.999, "70cm"),
            (902.0, 927.999, "33cm"),
            (1240.0, 1299.999, "23cm"),
        ] {
            assert_eq!(at(lo), Some(label), "{lo} MHz");
            assert_eq!(at(hi), Some(label), "{hi} MHz");
            assert_eq!(at(lo - 0.001), None, "just below {label}");
            assert_eq!(
                at(hi + 0.001),
                None,
                "the top edge of {label} is outside it"
            );
            let b = Band::from_label(label).unwrap_or_else(|| panic!("{label} parses"));
            assert_eq!(b.label(), label);
            assert_eq!(Band::from_band_token(&label.to_uppercase()), Some(b));
            assert!(b.is_vhf(), "{label} is skipped by every HF model");
        }
    }

    #[test]
    fn band_token_accepts_every_spelling_the_log_and_band_plan_use() {
        // Per-band award comparisons hinge on both sides canonicalizing alike, so
        // every form that reaches a BAND field must land on the same Band.
        for s in ["2m", "2M", " 2m ", "2m-fm", "2M-FM"] {
            assert_eq!(Band::from_band_token(s), Some(Band::B2), "{s}");
        }
        assert_eq!(Band::from_band_token("20m"), Some(Band::B20));
        // Bands the model doesn't cover stay None (the caller fails open).
        assert_eq!(Band::from_band_token("13cm"), None);
        assert_eq!(
            Band::from_band_token("70cm-fm").map(|b| b.label()),
            Some("70cm"),
            "the 70 cm FM channel token is 70 cm"
        );
        assert_eq!(Band::from_band_token(""), None);
    }

    #[test]
    fn flare_haf_hits_the_drap_anchors() {
        assert!((flare_haf_mhz(1e-5) - 15.0).abs() < 1e-3); // M1 → 15 MHz
        assert!((flare_haf_mhz(1e-4) - 25.0).abs() < 1e-3); // X1 → 25 MHz
        assert_eq!(flare_haf_mhz(1e-7), 0.0); // B1: 10·(−7)+65 < 0 → clamped
        assert_eq!(flare_haf_mhz(0.0), 0.0);
    }

    #[test]
    fn mode_class_from_adif() {
        assert_eq!(ModeClass::from_adif("CW"), ModeClass::Cw);
        assert_eq!(ModeClass::from_adif("SSB"), ModeClass::Phone);
        assert_eq!(ModeClass::from_adif("usb"), ModeClass::Phone);
        assert_eq!(ModeClass::from_adif("FT8"), ModeClass::Digital);
        assert_eq!(ModeClass::from_adif("RTTY"), ModeClass::Digital);
        assert_eq!(ModeClass::from_adif(""), ModeClass::Digital);
    }

    #[test]
    fn classify_spot_mode_is_frequency_only() {
        // THE bug (both directions): the classifier must NOT read the comment. It no longer
        // takes one — a digital watering hole is Digital, a CW freq is CW, a voice freq is
        // Phone, period. 21.074 is FT8, so it can never route to the CW/phone cockpit again.
        assert_eq!(classify_spot_mode(21.074, "W1AW"), ModeClass::Digital); // 15m FT8
        assert_eq!(classify_spot_mode(14.074, "W1AW"), ModeClass::Digital); // 20m FT8
        assert_eq!(classify_spot_mode(21.140, "W1AW"), ModeClass::Digital); // 15m FT4 (sits above CW, below phone)
                                                                            // Voice freq → Phone; CW freq → CW.
        assert_eq!(classify_spot_mode(14.250, "W1AW"), ModeClass::Phone); // 20m phone segment
        assert_eq!(classify_spot_mode(14.025, "W1AW"), ModeClass::Cw); // 20m CW segment
        assert_eq!(classify_spot_mode(7.030, "W1AW"), ModeClass::Cw); // 40m CW (below the data edge)
                                                                      // 40m CW DX window (7.040–7.070) — classic split-CW DXpedition territory. cw_top is
                                                                      // 7.070 (the x.070 pattern), so these are CW, not Digital. FT4 (7.0475) stays a hole.
        assert_eq!(classify_spot_mode(7.055, "W1AW"), ModeClass::Cw); // 40m CW DX window
        assert_eq!(classify_spot_mode(7.045, "W1AW"), ModeClass::Cw); // 40m CW DX window
        assert_eq!(classify_spot_mode(7.0475, "W1AW"), ModeClass::Digital); // FT4 hole stays Digital
    }

    /// A station outside the US is read by the IARU band plan, not by US edges: a European,
    /// Australian or Japanese SSB station on 40 m between 7.053 and 7.125 is Phone, where the
    /// US lines (which bind only a US station) made it Digital. The US station on the same
    /// frequency keeps its own lines (the controls), and a digital watering hole is Digital for
    /// everyone.
    #[test]
    fn a_spot_is_classified_by_the_spotted_stations_own_band_plan() {
        for call in ["G4ABC", "VK2ABC", "JA1ABC", "DL1ABC", "ZS6ABC", ""] {
            assert_eq!(
                classify_spot_mode(7.090, call),
                ModeClass::Phone,
                "{call} 40 m SSB"
            );
            assert_eq!(classify_spot_mode(7.060, call), ModeClass::Phone, "{call}");
            assert_eq!(
                classify_spot_mode(14.130, call),
                ModeClass::Phone,
                "{call} 20 m"
            );
            assert_eq!(
                classify_spot_mode(21.160, call),
                ModeClass::Phone,
                "{call} 15 m"
            );
            assert_eq!(
                classify_spot_mode(28.250, call),
                ModeClass::Phone,
                "{call} 10 m"
            );
            // The narrow-data middle and the CW bottom stay what they are.
            assert_eq!(
                classify_spot_mode(7.045, call),
                ModeClass::Digital,
                "{call}"
            );
            assert_eq!(classify_spot_mode(7.020, call), ModeClass::Cw, "{call}");
            assert_eq!(
                classify_spot_mode(1.825, call),
                ModeClass::Cw,
                "{call} 160 m CW"
            );
            assert_eq!(
                classify_spot_mode(14.100, call),
                ModeClass::Digital,
                "{call}"
            );
            // Holes first, and 30 m has no phone in any plan.
            assert_eq!(
                classify_spot_mode(7.074, call),
                ModeClass::Digital,
                "{call}"
            );
            assert_eq!(
                classify_spot_mode(10.145, call),
                ModeClass::Digital,
                "{call}"
            );
        }
        // Controls: a US station on the same frequencies is read by the FCC edges.
        for call in ["W1AW", "KL7ABC", "KH6ABC"] {
            assert_eq!(
                classify_spot_mode(7.090, call),
                ModeClass::Digital,
                "{call}"
            );
            assert_eq!(
                classify_spot_mode(14.130, call),
                ModeClass::Digital,
                "{call}"
            );
            assert_eq!(
                classify_spot_mode(21.160, call),
                ModeClass::Digital,
                "{call}"
            );
            assert_eq!(classify_spot_mode(7.200, call), ModeClass::Phone, "{call}");
        }
    }

    #[test]
    fn classify_spot_mode_hf_sections() {
        assert_eq!(classify_spot_mode(14.080, "W1AW"), ModeClass::Digital); // 20m FT4 hole
        assert_eq!(classify_spot_mode(14.100, "W1AW"), ModeClass::Digital); // 20m data middle (RTTY)
        assert_eq!(classify_spot_mode(7.020, "W1AW"), ModeClass::Cw); // 40m CW
        assert_eq!(classify_spot_mode(7.200, "W1AW"), ModeClass::Phone); // 40m phone
        assert_eq!(classify_spot_mode(10.136, "W1AW"), ModeClass::Digital); // 30m FT8 (no phone alloc)
        assert_eq!(classify_spot_mode(3.510, "W1AW"), ModeClass::Cw); // 80m CW
        assert_eq!(classify_spot_mode(3.800, "W1AW"), ModeClass::Phone); // 80m phone
        assert_eq!(classify_spot_mode(1.805, "W1AW"), ModeClass::Cw); // 160m CW
        assert_eq!(classify_spot_mode(1.840, "W1AW"), ModeClass::Digital); // 160m FT8 hole
        assert_eq!(classify_spot_mode(28.320, "W1AW"), ModeClass::Phone); // 10m phone
        assert_eq!(classify_spot_mode(21.300, "W1AW"), ModeClass::Phone); // 15m phone
                                                                          // Accepted trade-off: 40m DX SSB parked below the US phone edge falls in the data
                                                                          // window and reads Digital (we won't trust an "SSB" comment to rescue it).
        assert_eq!(classify_spot_mode(7.085, "W1AW"), ModeClass::Digital);
    }

    #[test]
    fn classify_spot_mode_vhf() {
        // 6m/2m: FT8/MSK holes are Digital; the tight SSB calling windows are Phone; the low
        // CW sub-bands are CW; everything else (FM simplex/repeaters) is Digital (never a
        // fabricated voice need from a bare VHF frequency).
        assert_eq!(classify_spot_mode(50.313, "W1AW"), ModeClass::Digital); // 6m FT8 hole (inside no window)
        assert_eq!(classify_spot_mode(50.260, "W1AW"), ModeClass::Digital); // 6m MSK144 (inside the SSB window)
        assert_eq!(classify_spot_mode(50.125, "W1AW"), ModeClass::Phone); // 6m SSB calling
        assert_eq!(classify_spot_mode(50.090, "W1AW"), ModeClass::Cw); // 6m CW calling
        assert_eq!(classify_spot_mode(144.174, "W1AW"), ModeClass::Digital); // 2m FT8 hole
        assert_eq!(classify_spot_mode(144.200, "W1AW"), ModeClass::Phone); // 2m SSB calling
        assert_eq!(classify_spot_mode(144.050, "W1AW"), ModeClass::Cw); // 2m CW
        assert_eq!(classify_spot_mode(146.520, "W1AW"), ModeClass::Digital); // 2m FM simplex → not a voice need
        assert_eq!(classify_spot_mode(5.350, "W1AW"), ModeClass::Digital); // 60m, off the HF sections → safe default
    }

    #[test]
    fn region_binning() {
        assert_eq!(Region::from_grid("JN58"), Region::Europe); // Munich
        assert_eq!(Region::from_grid("EN52"), Region::NorthAmerica); // WI
        assert_eq!(Region::from_grid("PM95"), Region::Asia); // Japan-ish
    }

    #[test]
    fn vhf_classifier() {
        let calm = SpaceWx {
            sfi: 90.0,
            kp: 1.0,
            ..Default::default()
        };
        assert_eq!(
            classify_vhf_mode(1500.0, 2000.0, &calm),
            PropMode::SporadicE
        );
        let high = SpaceWx {
            sfi: 180.0,
            kp: 1.0,
            ..Default::default()
        };
        assert_eq!(classify_vhf_mode(5000.0, 6000.0, &high), PropMode::F2);
        let storm = SpaceWx {
            sfi: 100.0,
            kp: 6.0,
            ..Default::default()
        };
        assert_eq!(classify_vhf_mode(1200.0, 1500.0, &storm), PropMode::Aurora);
    }
}
