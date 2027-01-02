//! Tempo's proposed calling-frequency band plan.
//!
//! Tempo is a NEW narrow weak-signal text mode (FT1 ~150 Hz, DX1 ~50 Hz), so it
//! must **not** sit on the established FT8 / FT4 / JS8 / WSPR / PSK watering holes
//! (mutual QRM), and it must stay clear of CW activity and the VHF/UHF FM calling
//! / satellite / repeater segments.
//!
//! Every entry here was chosen so that — for a USB signal with the usual ~1500 Hz
//! audio offset, i.e. an emission ~1.5 kHz above the dial — the **emission falls
//! inside the US General-class data privileges** (General has the HF data
//! sub-bands and full privileges on 160 m / 6 m and band-wide data above 50 MHz),
//! and sits clear of the CW calling frequencies. These are **proposed, editable
//! defaults** to coordinate with the community — the operator can override any
//! frequency manually.
//!
//! HF placement = "upper shoulder of the digital cluster" (a few kHz above
//! FT8/JS8/FT4, below WSPR). VHF/UHF = a USB weak-signal calling freq and, where
//! it fits a band-plan digital/experimental segment, an FM-simplex DATA channel
//! for FM-HT users — always offset clear of the FM national calling freqs
//! (146.520 / 446.000 / 223.500), APRS, satellite, and repeater sub-bands.

use serde::{Deserialize, Serialize};
use tempo_core::contest::callsign::CallLocation;

mod licensed;
pub use licensed::{licensed_bands, licensed_bands_for};

/// One Tempo calling channel: a band, a recommended dial frequency, and the mode
/// the radio should be in.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BandChannel {
    /// Band label, e.g. "20m", "2m".
    pub band: String,
    /// Grouping for the UI: "HF" | "VHF" | "UHF".
    pub group: String,
    /// Recommended Tempo calling dial frequency (MHz, suppressed carrier).
    pub dial_mhz: f64,
    /// Rig mode for this channel: "USB" (weak-signal) or "FM" (simplex data).
    pub mode: String,
    /// Display label for the selector, e.g. "2 m · FM simplex".
    pub label: String,
    /// Short note: what it sits near / clearance / privilege flag.
    pub note: String,
    /// May THIS operator's licence class transmit here? (#184, akhepcat)
    ///
    /// ⚠️ FALSE MEANS RECEIVE-ONLY, NOT HIDDEN. The band dropdowns used to drop a band the
    /// class held no transmit segment for, which applied a TRANSMIT rule to a TUNING list:
    /// no licence restricts LISTENING, and the radio itself will happily tune there. A US
    /// General was therefore unable to select 4 m at all, rather than being able to listen
    /// and being refused the over.
    ///
    /// This field is DISPLAY ONLY and the transmit gate does not read it —
    /// [`crate::privileges::tx_allowed`] is still the only thing that decides whether an
    /// over may be keyed, and it is unchanged. Defaults true so every existing plan entry
    /// and any stored JSON keeps its current meaning.
    #[serde(default = "yes")]
    pub tx: bool,
}

fn yes() -> bool {
    true
}

fn ch(band: &str, group: &str, dial_mhz: f64, mode: &str, label: &str, note: &str) -> BandChannel {
    BandChannel {
        band: band.to_string(),
        group: group.to_string(),
        dial_mhz,
        mode: mode.to_string(),
        label: label.to_string(),
        note: note.to_string(),
        tx: true,
    }
}

/// The AWARD/ADIF band identity for a band-plan channel token. Channel ids may
/// carry a suffix that distinguishes CHANNELS on one band ("2m-fm", "6m-2",
/// "2m-call", "40m-dx", "80m-eu") — presentation ids, never band identities.
/// The suffix must not reach stored state: `settings.band` feeds
/// `QsoRecord.band`, the ADIF file and every upload verbatim, and the award/
/// interop readers accept only the base label. THE one place the suffix is
/// stripped — call this at the state boundary rather than hand-splitting.
pub fn canonical_band(token: &str) -> String {
    let t = token.trim();
    t.split('-').next().unwrap_or(t).to_string()
}

/// The worldwide 60 m FT8 dial (#175): inside the WRC-15 segment 5351.5–5366.5 kHz, the
/// allocation most of the world shares. What the 60 m band button tunes for a station whose
/// callsign is not a US one — see [`is_us_callsign`] and `Engine::band_plan_for_tier`.
pub const SIXTY_M_FT8_WORLDWIDE_MHZ: f64 = 5.357;

/// Is this station callsign a US (FCC-issued) one, operating in the US? The ITU gave the
/// United States the whole K, N and W blocks and AA–AL; FCC calls in the territories
/// (KH6, KL7, KP4, …) are in them too. The OPERATING prefix decides a portable call, read
/// through the CQ WPX rules the contest code already implements: `DL/W1AW` is operating in
/// Germany and `W1AW/VE3` in Canada, while `/P`, `/M` and a bare call-area digit are not a
/// country. An empty or unparseable call answers `true` — "no evidence of another country" —
/// so a station that has not entered a callsign keeps today's US dial.
pub fn is_us_callsign(call: &str) -> bool {
    let Some(prefix) = tempo_core::contest::callsign::wpx_prefix(call) else {
        return true;
    };
    let b = prefix.as_bytes();
    match b.first() {
        Some(b'K' | b'N' | b'W') => true,
        Some(b'A') => matches!(b.get(1), Some(c) if (b'A'..=b'L').contains(c)),
        _ => false,
    }
}

/// The proposed Tempo band plan — verified US General-legal + CW-clear (judged on
/// the emission ≈ dial + 1.5 kHz). Ordered low band → high.
pub fn band_plan() -> Vec<BandChannel> {
    vec![
        // --- HF (USB weak-signal, "upper shoulder" of the digital cluster) ---
        ch("160m", "HF", 1.8460, "USB", "160 m", "above the FT8 (1.840) and JS8 (1.8435) watering holes and PSK31 1.838; emission ~1.8475, ~4 kHz above the JS8 dial"),
        ch("80m", "HF", 3.5935, "USB", "80 m", "above the PSK31/RTTY hole 3.580–3.590 (~5 kHz) and below the 3.600 data edge; clear of FT8/FT4 3.573/3.575"),
        ch("40m", "HF", 7.0430, "USB", "40 m", "in the notch between QRP CW 7.040 (~4.5 kHz below emission) and FT4 7.0475 (~3 kHz above); IARU NB segment"),
        ch("30m", "HF", 10.1425, "USB", "30 m", "data half, ~3 kHz above FT4 10.140 / PSK 10.141, ~6 kHz below the 10.150 edge; secondary band — tread lightly"),
        // ⚠️ JTTY (WSJT-X's keyboard mode) calls on 14.090 and 21.090 ([`jtty_band_plan`]), so its
        // passband now covers this channel's and the 15 m one's: the ".09 shoulder" became a shared
        // calling frequency. Left where they are by the operator's ruling (2026-10-08), to revisit
        // once JTTY's real occupancy is seen; moving them is a Tempo protocol change.
        ch("20m", "HF", 14.0905, "USB", "20 m", "the .09 shoulder: ~9 kHz above the 14.074–14.083 cluster, ~3.6 kHz below WSPR 14.0956"),
        ch("17m", "HF", 18.0955, "USB", "17 m", "cramped band — in the only notch (~3 kHz below FT8 18.100, ~1 kHz above QRP CW 18.096), clear of the FT4/JS8/WSPR pileup at 18.104+; DX1 (50 Hz) only"),
        ch("15m", "HF", 21.0905, "USB", "15 m", "~14 kHz above JS8 21.078, ~2.6 kHz below WSPR 21.0946; FT4 is far away at 21.140"),
        ch("12m", "HF", 24.9115, "USB", "12 m", "cramped — in the notch ~2 kHz below FT8 24.915 and ~3 kHz above SKCC CW 24.910, clear of FT4 24.919; DX1 (50 Hz) only"),
        ch("10m", "HF", 28.1000, "USB", "10 m", "roomy; ~20 kHz above the FT8 cluster, ~18 kHz below PSK 28.120 — Technician-accessible (≤200 W)"),
        // --- 6 m (USB; Technician-accessible) ---
        ch("6m", "VHF", 50.3450, "USB", "6 m", "above the FT8/JS8/MSK144 cluster (ends ~50.328), below 50.620 digital — Tech-OK"),
        // --- 2 m ---
        ch("2m", "VHF", 144.2350, "USB", "2 m · SSB/weak-signal", "in the 144.200–144.275 weak-signal segment; clear of SSB call 144.200, FT8 144.174, beacons 144.275+"),
        ch("2m-fm", "VHF", 145.5600, "FM", "2 m · FM simplex (HT)", "in the 145.50–145.80 experimental segment; far from 146.520, APRS 144.39, sat 145.8+ — verify local channel"),
        // --- 1.25 m ---
        ch("1.25m-fm", "VHF", 223.5600, "FM", "1.25 m · FM simplex (HT)", "in the 223.52–223.64 digital segment (purpose-built); ~20 kHz above the 223.540 FM call — verify local channel"),
        ch("1.25m", "VHF", 222.1300, "USB", "1.25 m · SSB/weak-signal", "alt: 222.10–222.15 weak-signal segment, above 222.100 call + FT8 222.065"),
        // --- 70 cm ---
        ch("70cm", "UHF", 432.4500, "USB", "70 cm · SSB/weak-signal", "in 432.40–433.00 mixed-mode; far from SSB call 432.100, sat 435–438, beacons 432.3–432.4"),
        // --- 33 cm --- (ARRL band plan, arrl.org/band-plan: 903.100 is the CW/SSB weak-signal
        // calling frequency, 903.000–903.100 beacons, 903.100–903.400 CW/SSB weak signal.)
        ch("33cm", "UHF", 903.2000, "USB", "33 cm · SSB/weak-signal", "in the 903.100–903.400 weak-signal segment; clear of the 903.100 call and the 903.000–903.100 beacons. 902.100 is the other regional calling option — check your area"),
        // --- 23 cm --- (ARRL band plan, arrl.org/band-plan: 1295.800–1296.080 EME,
        // 1296.080–1296.200 CW/SSB weak signal with the 1296.100 calling frequency,
        // 1296.200–1296.400 beacons.) Moved off 1296.200, the beacon segment's bottom edge.
        // 1296.185 keeps a 3 kHz USB passband ~5 kHz above FT2's (1296.177) and ~12 kHz below
        // the beacons. The channel is this fixed table, not negotiated on the air, so a build
        // from before the move still calls on 1296.200 and the two do not hear each other.
        ch("23cm", "UHF", 1296.1850, "USB", "23 cm · SSB/weak-signal", "in the 1296.080–1296.200 weak-signal segment, below the 1296.200–1296.400 beacons; clear of the 1296.100 call, FT8 1296.174 and FT2 1296.177. Older Nexus builds called on 1296.200"),
        ch("70cm-fm", "UHF", 445.9500, "FM", "70 cm · FM simplex (HT)", "local-option only — 70 cm has no national digital segment; below 446.000 call. Check your coordinator"),
    ]
}

/// The **standard WSJT-X FT8 dial frequencies** — so that on the FT8 tier a band
/// pick lands you on the canonical watering hole (14.074 etc.) where the FT8 world
/// calls, not Nexus's native off-cluster channel. USB, suppressed-carrier dials.
pub fn ft8_band_plan() -> Vec<BandChannel> {
    let n = "standard FT8 calling frequency (WSJT-X default)";
    vec![
        ch("160m", "HF", 1.840, "USB", "160 m · FT8", n),
        ch("80m", "HF", 3.573, "USB", "80 m · FT8", n),
        // ⚠️ NOT `n` — 60 m has no WSJT-X default to be "the" standard. Upstream's
        // `models/FrequencyList.cpp` ships NO 5 MHz row at all, so this value is ours.
        // 5.3715 is the USB dial for the US 60 m channel centred on 5373.0 kHz
        // (suppressed-carrier dial = centre − 1.5 kHz), operator's choice 2026-08-05.
        //
        // ⭐ #175 SAID THIS TUNES THE WRONG FREQUENCY, AND THE ANSWER IS "NOT ANY MORE".
        // Researched 2026-09-07 against ARRL "60 Meter Band" (arrl.org/60-meter-band), "60M
        // Channel Allocation" (arrl.org/60m-channel-allocation) and the ARRL news item "New
        // 60-Meter Frequencies Available as of February 13"; all three agree. An FCC Report &
        // Order of December 2025 took effect 0000 EST on 2026-02-13 and split US 60 m in two:
        // FOUR channels survive at 100 W ERP (centres 5332.0 / 5348.0 / 5373.0 / 5405.0 kHz,
        // USB dial = centre − 1.5 kHz), and a new 15 kHz segment 5351.5–5366.5 kHz is open to
        // General and above at 9.15 W ERP (15 W EIRP), 2.8 kHz max. The 5358.5 kHz channel —
        // the one 5.357 dialled, and where 60 m FT8 lived worldwide — was ELIMINATED as a
        // channel and folded into the low-power segment.
        //
        // So when the report was filed, 5.3715 was the wrong dial and 5.357 was the right one.
        // Today neither is right for everyone, and the two answers differ by REGION and by
        // POWER, which is why this stays one row rather than becoming a guess:
        //   5.3715 — US channel, 100 W ERP, and where US FT8 moved to keep that power after the
        //            change (w3pie.org, 2026-02-13, read 2026-09-07). US-ONLY: most of the world
        //            has no allocation at 5373 at all.
        //   5.357  — inside the WRC-15 segment, which is the allocation most of the world has,
        //            so it is where the DX is — but 9.15 W ERP for a US station.
        //
        // IT STAYS 5.3715 FOR A US STATION. A band button is a TRANSMIT decision, and moving it to
        // 5.357 would drop a US operator's legal ceiling by roughly 10 dB with nothing on screen
        // saying so — (#175, 2026-09-14: a station whose callsign is NOT a US one gets 5.357 from
        // `Engine::band_plan_for_tier`, via `is_us_callsign`; this table row stays the US value.)
        //
        // Nexus cannot know their antenna gain, so it cannot enforce the lower limit either. The
        // note below states the choice instead of hiding it, and 5.357 is one click away as a
        // Memories preset (`ui/src/features/packs.ts`, shipped 1.10.3 for this same report).
        // ⚠️ Do NOT "fix" this to 5.357 without re-reading those sources: on a US channel the
        // Report & Order also wants the emission CENTRED on the channel centre, i.e. 1500 Hz
        // audio, which is a real constraint on how FT8 is operated here and a separate question.
        ch(
            "60m",
            "HF",
            5.3715,
            "USB",
            "60 m · FT8",
            "US 60 m channel at 5373.0 kHz center (dial = center - 1.5 kHz), 100 W ERP - since \
             13 Feb 2026 this is where US FT8 runs. Outside the US, and for QRP, use 5.357 in \
             the worldwide 5351.5-5366.5 kHz segment instead (9.15 W ERP): it is a Memories \
             preset. 60 m differs country to country - check your own band plan",
        ),
        ch("40m", "HF", 7.074, "USB", "40 m · FT8", n),
        ch("30m", "HF", 10.136, "USB", "30 m · FT8", n),
        ch("20m", "HF", 14.074, "USB", "20 m · FT8", n),
        ch("17m", "HF", 18.100, "USB", "17 m · FT8", n),
        ch("15m", "HF", 21.074, "USB", "15 m · FT8", n),
        ch("12m", "HF", 24.915, "USB", "12 m · FT8", n),
        ch("10m", "HF", 28.074, "USB", "10 m · FT8", n),
        ch("6m", "VHF", 50.313, "USB", "6 m · FT8", n),
        // ⚠️ 4 m IS NOT A WORLDWIDE BAND, and it is the only one in this table that
        // is not. It exists on a CEPT secondary basis (footnote ECA9, 69.9–70.5 MHz)
        // in IARU Region 1 only, with national edges that differ by tens of kHz —
        // 70.154 is inside DL's 70.150–70.210 by 4 kHz and OUTSIDE CT, I and LY
        // altogether — and the US has NO 4 m allocation at any class. The dial is
        // WSJT-X's own R1 default (`models/FrequencyList.cpp`, flagged `preferred`;
        // it is row 52 of that default table, the one this plan is
        // generated from, and was simply dropped in transcription — the other three
        // 4 m rows from that file ship in the MSK144/JT65/WSPR plans below). The note
        // is the tooltip an operator reads before keying, so it says so.
        ch("4m", "VHF", 70.154, "USB", "4 m · FT8", "standard FT8 calling frequency (WSJT-X default) — IARU Region 1 only, no US allocation; 4 m band edges vary widely by country, confirm yours before transmitting"),
        ch("2m", "VHF", 144.174, "USB", "2 m · FT8", n),
        ch("70cm", "UHF", 432.065, "USB", "70 cm · FT8", n),
        // No 33 cm row: neither the ARRL band plan nor the FT8 default frequency list names an
        // FT8 frequency between 902 and 928 MHz, and this table does not invent one.
        ch("23cm", "UHF", 1296.174, "USB", "23 cm · FT8", n),
    ]
}

/// The **standard WSJT-X FT4 dial frequencies**. USB, suppressed-carrier dials.
pub fn ft4_band_plan() -> Vec<BandChannel> {
    let n = "standard FT4 calling frequency (WSJT-X default)";
    vec![
        ch("80m", "HF", 3.575, "USB", "80 m · FT4", n),
        ch("40m", "HF", 7.0475, "USB", "40 m · FT4", n),
        ch("30m", "HF", 10.140, "USB", "30 m · FT4", n),
        ch("20m", "HF", 14.080, "USB", "20 m · FT4", n),
        ch("17m", "HF", 18.104, "USB", "17 m · FT4", n),
        ch("15m", "HF", 21.140, "USB", "15 m · FT4", n),
        ch("12m", "HF", 24.919, "USB", "12 m · FT4", n),
        ch("10m", "HF", 28.180, "USB", "10 m · FT4", n),
        ch("6m", "VHF", 50.318, "USB", "6 m · FT4", n),
        ch("2m", "VHF", 144.170, "USB", "2 m · FT4", n),
    ]
}

/// The **standard RTTY activity frequencies** — the classic watering holes where
/// RTTY actually happens (contest/DX activity windows), so a band pick in the RTTY
/// cockpit lands in the action like WSJT-X's per-mode dials do. Dials are LSB per
/// the RTTY convention (mark = higher RF / lower audio); the cockpit's rig-mode
/// policy handles FSK-mode rigs separately.
pub fn rtty_band_plan() -> Vec<BandChannel> {
    vec![
        ch("160m", "HF", 1.838, "LSB", "160 m · RTTY", "RTTY is rare here; shared with PSK31 1.838 — listen first"),
        ch("80m", "HF", 3.590, "LSB", "80 m · RTTY", "the classic 3.580–3.600 RTTY window; 3.585/3.590 are the DX calling spots — 3.580 itself is PSK31's home"),
        ch("40m", "HF", 7.080, "LSB", "40 m · RTTY (US)", "US activity 7.080–7.100 (ARRL RTTY/data 7.080–7.125)"),
        ch("40m-dx", "HF", 7.045, "LSB", "40 m · RTTY (EU/DX)", "IARU R1 digimode window 7.040–7.047, DX calling 7.040/7.045; WSPR sits at 7.0386 — stay high"),
        ch("30m", "HF", 10.142, "LSB", "30 m · RTTY", "10.140–10.150 data half; secondary band — tread lightly"),
        ch("20m", "HF", 14.083, "LSB", "20 m · RTTY", "the 14.080–14.090 RTTY window, above the FT4 cluster at 14.080"),
        ch("17m", "HF", 18.105, "LSB", "17 m · RTTY", "18.100–18.108 window, above FT8 18.100's audio cluster"),
        ch("15m", "HF", 21.083, "LSB", "15 m · RTTY", "the 21.080–21.100 RTTY window, above JS8 21.078"),
        ch("12m", "HF", 24.920, "LSB", "12 m · RTTY", "the 24.920–24.925 RTTY window (IARU digimodes 24.915–24.929), clear of FT8 24.915"),
        ch("10m", "HF", 28.083, "LSB", "10 m · RTTY", "the 28.080–28.100 RTTY window — Technician-accessible"),
    ]
}

/// The **standard PSK31 watering holes** — the classic G3PLX-era calling
/// frequencies where PSK31 actually happens, so a band pick in the Keyboard
/// Modes cockpit lands in the action like the RTTY plan does. Dials are USB on
/// EVERY band (the PSK31 convention — unlike RTTY's LSB): activity sits ~1 kHz
/// up in the audio passband, so the emission is ≈ dial + 1 kHz. Several of
/// these frequencies are already cited in this file's other plans' notes
/// (160 m "PSK31 1.838", 80 m "3.580 itself is PSK31's home", 30 m "PSK
/// 10.141", 10 m "PSK 28.120") — the entries below are those same conventions
/// made pickable.
pub fn psk_band_plan() -> Vec<BandChannel> {
    vec![
        ch("160m", "HF", 1.838, "USB", "160 m · PSK31", "the 160 m digimode hole — shared with RTTY and JT65 1.838; listen first"),
        ch("80m", "HF", 3.580, "USB", "80 m · PSK31", "THE 80 m PSK31 home (this file's RTTY plan keeps clear of it at 3.590)"),
        ch("40m", "HF", 7.070, "USB", "40 m · PSK31 (US)", "the classic US/R2 40 m PSK31 watering hole 7.070–7.072"),
        ch("40m-dx", "HF", 7.040, "USB", "40 m · PSK31 (EU/DX)", "IARU R1 digimode window 7.040–7.047 — WSPR sits at 7.0386, stay high; same US/EU split as the RTTY plan's 7.080/7.045"),
        ch("30m", "HF", 10.141, "USB", "30 m · PSK31", "the 10.140–10.142 PSK cluster (the native plan's note cites PSK 10.141); secondary band — tread lightly"),
        ch("20m", "HF", 14.070, "USB", "20 m · PSK31", "THE worldwide PSK31 watering hole, 14.070–14.072 — just below the FT8 cluster at 14.074"),
        ch("17m", "HF", 18.097, "USB", "17 m · PSK31", "the historical 17 m PSK31 spot moved BELOW FT8: 18.100's FT8 audio cluster now owns 18.100–18.103, so activity sits ~18.097–18.099 — listen first"),
        ch("15m", "HF", 21.070, "USB", "15 m · PSK31", "the classic 15 m PSK31 hole 21.070–21.072, below FT8 21.074"),
        ch("12m", "HF", 24.920, "USB", "12 m · PSK31", "the 24.920 digimode spot (IARU digimodes 24.915–24.929), clear of FT8 24.915 — shared with the RTTY window"),
        ch("10m", "HF", 28.120, "USB", "10 m · PSK31", "the classic 10 m PSK31 watering hole — Technician-accessible (10 m data 28.0–28.3)"),
        ch("6m", "VHF", 50.290, "USB", "6 m · PSK31", "the conventional 6 m PSK31 spot, just below WSPR 50.293; activity follows sporadic-E openings — Tech-OK"),
    ]
}

/// The ISS's SSTV downlinks, MHz: 145.800 (ARISS's usual PD120 events) and 437.550 (Robot 36;
/// listed by ARISS among its frequencies in use, and where the 22–26 October 2026 RS0ISS event
/// ran from the Service Module). Receive-only space channels: the SSTV screen never tunes one on
/// its own and asks before a picture is sent on one.
pub const ISS_SSTV_DOWNLINKS_MHZ: [f64; 2] = [145.800, 437.550];

/// Is this dial one of the ISS's SSTV downlinks ([`ISS_SSTV_DOWNLINKS_MHZ`]), within the 1.5 kHz
/// the SSTV screen counts as being on a channel?
pub fn is_iss_sstv_downlink(dial_mhz: f64) -> bool {
    ISS_SSTV_DOWNLINKS_MHZ
        .iter()
        .any(|f| (f - dial_mhz).abs() < 0.0015)
}

/// The **standard SSTV calling frequencies** — where images actually appear,
/// including the ISS downlinks (the biggest SSTV driver: ARISS events transmit
/// PD120 on 145.800 FM, and some Robot 36 on 437.550 FM). Phone-segment dials,
/// phone sideband conventions.
pub fn sstv_band_plan() -> Vec<BandChannel> {
    vec![
        ch("160m", "HF", 1.890, "LSB", "160 m · SSTV", "the conventional 160 m image frequency — rare, and a winter-night band"),
        ch("80m", "HF", 3.845, "LSB", "80 m · SSTV (US)", "NA SSTV calling frequency"),
        ch("80m-eu", "HF", 3.730, "LSB", "80 m · SSTV (EU)", "EU SSTV calling (IARU R1 image center 3.735) — below US General phone; Extra-class or DX"),
        ch("40m", "HF", 7.171, "LSB", "40 m · SSTV (US)", "US SSTV calling frequency"),
        ch("40m-eu", "HF", 7.165, "LSB", "40 m · SSTV (EU)", "EU/IARU R1 SSTV calling"),
        ch("20m", "HF", 14.230, "USB", "20 m · SSTV", "THE worldwide SSTV calling frequency — where images actually appear"),
        // ⚠️ THE OVERFLOW FREQUENCIES ARE CHANNELS, NOT PROSE. 14.233 and 14.236 were
        // named only inside 14.230's note, so an operator working the overflow (the field
        // report came from 14.236) found their own frequency nowhere in the app. If a
        // watering hole is real enough to sit on, it is real enough to be pickable.
        ch("20m-alt", "HF", 14.233, "USB", "20 m · SSTV (alt)", "the first overflow when 14.230 is busy"),
        ch("20m-alt2", "HF", 14.236, "USB", "20 m · SSTV (alt 2)", "the second overflow — commonly used during contests and nets; also FreeDV's 20 m center (digital voice), so listen first"),
        ch("17m", "HF", 18.160, "USB", "17 m · SSTV", "the conventional 17 m image frequency"),
        ch("15m", "HF", 21.340, "USB", "15 m · SSTV", "worldwide 15 m SSTV calling"),
        ch("12m", "HF", 24.975, "USB", "12 m · SSTV", "the conventional 12 m image frequency"),
        // ⚠️ NOT a Technician frequency. US Technicians hold 10 m phone/image only
        // 28.300–28.500, so 28.680 is General and above — the privilege filter is
        // per-BAND, and a Tech is shown this channel. Saying otherwise on screen
        // would be the app itself giving wrong licensing advice.
        ch("10m", "HF", 28.680, "USB", "10 m · SSTV", "worldwide 10 m SSTV calling (General and above — Technicians have 10 m image only 28.300–28.500)"),
        ch("6m", "VHF", 50.680, "USB", "6 m · SSTV", "the 6 m image frequency; activity follows sporadic-E openings"),
        ch("2m", "VHF", 145.800, "FM", "2 m · ISS downlink", "ARISS events transmit PD120 images here — the SSTV event of the year, FM"),
        ch("2m-call", "VHF", 144.500, "FM", "2 m · SSTV calling", "terrestrial VHF SSTV calling (regional conventions vary — check locally)"),
        // ⚠️ "70cm-iss", NOT "70cm": the screen-open tune takes a band's bare row as its SSTV
        // frequency (`sstvChannelOnOpen`), and a downlink is never where opening the screen goes.
        // The note is the in-app hint: on 70 cm the ISS's Doppler (about ±10 kHz) pushes the
        // signal out of an FM filter on a fixed dial for much of the pass.
        ch("70cm-iss", "UHF", 437.550, "FM", "70 cm · ISS downlink", "the ISS's 70 cm SSTV downlink, used for some ARISS events (Robot 36 in October 2026) — check the event announcement. Doppler is about ±10 kHz here: track the ISS on Satellites and pick its 437.550 SSTV row so the dial is corrected"),
    ]
}

/// What is known of a channel of FreeDV's list in the country of a station.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FreedvChannelThere {
    /// Its signal is inside the band.
    Inside,
    /// Its signal is outside the band in the whole region.
    Outside,
    /// Some countries allow it and others do not.
    DependsOnTheCountry,
}

/// The kHz a country gives its amateurs on 160, 80 and 60 m, for the countries whose own table is
/// known here, by the country file's names. Japan and Australia cut 80 m into pieces, and neither has
/// 60 m. Sources: JARL band plan (17 July 2025); WIA band plan (February 2026); New Zealand's
/// general user radio licence for amateurs (2025); Canada's RBR-4 (July 2022), whose four 60 m channels
/// are 2.8 kHz wide.
fn own_low_bands_khz(entity: &str) -> Option<&'static [(f64, f64)]> {
    Some(match entity {
        "Japan" | "Ogasawara" | "Minami Torishima" => &[
            (1800.0, 1875.0),
            (3500.0, 3580.0),
            (3599.0, 3612.0),
            (3662.0, 3687.0),
            (3702.0, 3716.0),
            (3745.0, 3770.0),
            (3791.0, 3805.0),
        ],
        "Australia" => &[(1800.0, 1875.0), (3500.0, 3700.0), (3776.0, 3800.0)],
        "New Zealand" => &[(1800.0, 1950.0), (3500.0, 3900.0), (5351.5, 5366.5)],
        "Canada" => &[
            (1800.0, 2000.0),
            (3500.0, 4000.0),
            (5330.6, 5333.4),
            (5346.6, 5349.4),
            (5351.5, 5366.5),
            (5371.6, 5374.4),
            (5403.6, 5406.4),
        ],
        _ => return None,
    })
}

/// Where the channel at `mhz` of [`freedv_band_plan`] stands for a station outside the US that is `at`
/// a place (`None`: not known). The whole signal has to be inside, not the dial alone.
///
/// A country with a table of its own is judged by it. For any other only the continent is known, and
/// a channel is allowed there only where no country is known to keep it back: from 40 m up, where the
/// band is the amateurs' own; on 80 m in Europe, by the European table (ERC Report 25), and below 3.750
/// in the Americas, where it is the amateurs' alone. The rest of 160, 80 and 60 m is shared with other
/// services, and some countries keep part of it back.
pub fn freedv_channel_there(mhz: f64, at: Option<CallLocation>) -> FreedvChannelThere {
    use FreedvChannelThere::*;
    let band = band_for_dial(mhz);
    if !matches!(band, Some("160m" | "80m" | "60m")) {
        return Inside;
    }
    if let Some(own) = at.and_then(|a| own_low_bands_khz(a.entity)) {
        let (lo, hi) = (mhz * 1000.0 + 0.8, mhz * 1000.0 + 2.3);
        let inside = own.iter().any(|b| b.0 <= lo && hi <= b.1);
        return if inside { Inside } else { Outside };
    }
    match (band, at.map(|a| a.continent)) {
        // IARU Region 1, where 80 m ends at 3.800.
        (Some("80m"), Some("EU" | "AF")) if mhz >= 3.8 => Outside,
        (Some("80m"), Some("EU")) => Inside,
        (Some("80m"), Some("NA" | "SA")) if mhz < 3.75 => Inside,
        _ => DependsOnTheCountry,
    }
}

/// **FreeDV's channels** — where FreeDV stations are: the frequencies FreeDV's own app lists as
/// its default reporting frequencies (freedv-gui, read as data; nothing of its code is here),
/// 160 m to 10 m. The list is FreeDV 3's, and every row is USB: FreeDV 3 is USB on every band.
/// FreeDV 2.4 used LSB below 10 MHz (60 m excepted), and 3.0 moved those dials down 3 kHz, so the
/// signal, centred 1.5 kHz from the dial, stays where it was: 7.177 LSB and 7.174 USB are one place.
///
/// FreeDV is PHONE (47 CFR 97.3(c)(5): digital voice), so these sit in the phone segments, and the
/// transmit gate judges them as phone. The 80 m channels below 3.700 are in the US Extra-only
/// phone segment, and the gate refuses a US General on 3.800 and 7.174 too, whose dials stand at and
/// below a General phone edge; their notes say so.
///
/// ⚠️ FreeDV's list is one list for the whole world, and four of its channels are outside the band
/// somewhere (ITU Radio Regulations Article 5, the IARU's "Amateur and Amateur-Satellite Service
/// Spectrum" table). In IARU Region 1 (Europe, Africa, the Middle East and northern Asia) 80 m ends
/// at 3.800, so the signal of the 3.800 channel is above the band, and the 160 m allocation is
/// 1.810-1.850, so 1.867 is there only by a country's own rules. Both 60 m channels are above the
/// worldwide 5351.5-5366.5 kHz segment, in every region. Their notes say so, and
/// `freedv_channels_outside_a_regions_band_say_so` works them all out.
///
/// ⚠️ 60 m DIFFERS BY COUNTRY, and what a US station is offered follows it. 5.4035 is the US channel
/// centred on 5405.0 kHz (dial = centre − 1.5 kHz). 5.3685 is in neither a US channel nor the US
/// 5351.5–5366.5 kHz segment, so a US station (`us_station`, from [`is_us_callsign`]) is not
/// offered it; everyone else gets both, with a note to check their own band plan.
///
/// 14.236 is FreeDV's 20 m centre and also the second SSTV overflow; [`sstv_band_plan`]'s note on
/// that channel says whose frequency it is.
///
/// The band menu lists these while RADEV2 is Phone's mode ([`crate::freedv_native::FreedvChannelDto`]).
pub fn freedv_band_plan(us_station: bool) -> Vec<BandChannel> {
    let n = "a FreeDV channel (FreeDV's own frequency list)";
    let extra =
        "a FreeDV channel (FreeDV's own frequency list) - US Extra class only (phone below 3.700)";
    let mut plan = vec![
        ch(
            "160m",
            "HF",
            1.867,
            "USB",
            "160 m · FreeDV",
            "a FreeDV channel (FreeDV's own frequency list) - in Europe, Africa and the rest of IARU \
             Region 1 only where your country allows 160 m above 1.850",
        ),
        ch("80m", "HF", 3.622, "USB", "80 m · FreeDV 3.622", extra),
        ch("80m-2", "HF", 3.640, "USB", "80 m · FreeDV 3.640", extra),
        ch("80m-3", "HF", 3.690, "USB", "80 m · FreeDV 3.690", extra),
        ch("80m-4", "HF", 3.694, "USB", "80 m · FreeDV 3.694", extra),
        // ⚠️ A US General's phone begins at this dial, so the signal is theirs, and in RADEV2 the gate
        // allows it once the radio says that it is on USB. With USB picked, as for FreeDV's own app, it
        // refuses them: below 10 MHz Phone's own side is LSB, and it judges that passband beside the
        // picked USB one, down to 3.7972.
        ch(
            "80m-5",
            "HF",
            3.800,
            "USB",
            "80 m · FreeDV 3.800",
            "a FreeDV channel (FreeDV's own frequency list) - not in Europe, Africa or the rest of \
             IARU Region 1: 80 m ends at 3.800 there and this signal is above it; not for a US \
             General with USB picked: Nexus also judges the LSB side, which reaches below 3.800",
        ),
        ch(
            "60m",
            "HF",
            5.4035,
            "USB",
            "60 m · FreeDV 5.4035",
            "a FreeDV channel (FreeDV's own frequency list) - the US channel centered on 5405.0 kHz; \
             above the worldwide 60 m band (5.3515-5.3665), and 60 m differs country to country - \
             check your own band plan; 60 m is USB",
        ),
        ch(
            "60m-2",
            "HF",
            5.3685,
            "USB",
            "60 m · FreeDV 5.3685",
            "a FreeDV channel (FreeDV's own frequency list) - not a US channel; above the \
             worldwide 60 m band (5.3515-5.3665), and 60 m differs country to country - check your \
             own band plan; 60 m is USB",
        ),
        // ⚠️ US General phone begins at 7.175, 1 kHz above this dial. The gate does not know where in
        // the sideband a program puts its audio, so it judges from the dial up and refuses a
        // General here. Measured in `freedv_channels_sit_in_phone_privileges`.
        ch(
            "40m",
            "HF",
            7.174,
            "USB",
            "40 m · FreeDV 7.174",
            "a FreeDV channel (FreeDV's own frequency list) - not for a US General: the dial is \
             below the 7.175 phone edge; 7.194 is clear",
        ),
        ch("40m-2", "HF", 7.194, "USB", "40 m · FreeDV 7.194", n),
        ch("20m", "HF", 14.236, "USB", "20 m · FreeDV 14.236", "FreeDV's 20 m center (FreeDV's own frequency list) - also the second SSTV overflow"),
        ch("20m-2", "HF", 14.240, "USB", "20 m · FreeDV 14.240", n),
        ch("17m", "HF", 18.118, "USB", "17 m · FreeDV", n),
        ch("15m", "HF", 21.313, "USB", "15 m · FreeDV", n),
        ch("12m", "HF", 24.933, "USB", "12 m · FreeDV", n),
        ch("10m", "HF", 28.330, "USB", "10 m · FreeDV 28.330", n),
        ch("10m-2", "HF", 28.720, "USB", "10 m · FreeDV 28.720", n),
    ];
    if us_station {
        plan.retain(|c| c.band != "60m-2");
    }
    plan
}

/// The band/calling plan for the active tier.
///
/// ⭐ EVERY WSJT-X MODE HAS ITS OWN FREQUENCIES, and they are NOT the FT8 ones.
/// An earlier version of this function mapped all six new tiers to
/// `ft8_band_plan()` with a comment calling it a knowing placeholder. It was
/// worse than the comment admitted:
///   * MSK144 has NO HF PRESENCE AT ALL — it is 6 m/4 m/2 m/70 cm meteor
///     scatter. Handing it 14.074 points the rig at a band the mode is not used
///     on.
///   * Q65 is likewise VHF+ (6 m through 1.2 cm); its HF entries do not exist.
///   * FST4 is LF/MF — 2200 m, 630 m, 160 m — the opposite end of the spectrum
///     from FT8. FST4W sits on WSPR's beacon dials, 2200 m to 2 m.
///   * WSPR's HF frequencies differ from FT8's everywhere (20 m is 14.0956, not
///     14.074), so an operator on "20 m WSPR" would have been listening to FT8.
///   * JT65 is 14.076 on 20 m, not 14.074.
///
/// The per-mode plans below are GENERATED from WSJT-X's own frequency table —
/// by a script that reads the FrequenciesForRegionModes
/// blob out of a real WSJT-X.ini — rather than typed from memory. Roughly ninety
/// amateur frequencies is exactly the volume where one transposed digit hides in
/// a table and looks authoritative.
///
/// ⚠️ ONE EXCEPTION, and it has to be: **FT2's plan comes from DECODIUM**, not
/// WSJT-X, which has no FT2 rows at all. The on-air FT2 population runs Decodium,
/// so Decodium's `models/FrequencyList.cpp` is the authority for that mode the
/// same way WSJT-X's .ini is for the rest. See [`ft2_band_plan`]. MSK144 also
/// carries one row beyond WSJT-X's table, 50.280 — see [`msk144_band_plan`].
pub fn band_plan_for(tier: crate::dto::Tier) -> Vec<BandChannel> {
    use crate::dto::Tier;
    match tier {
        Tier::Ft8 => ft8_band_plan(),
        Tier::Ft4 => ft4_band_plan(),
        Tier::Ft2 => ft2_band_plan(),
        Tier::Q65 => q65_band_plan(),
        Tier::Msk144 => msk144_band_plan(),
        Tier::Fst4 => fst4_band_plan(),
        Tier::Fst4w => fst4w_band_plan(),
        Tier::Jt65 => jt65_band_plan(),
        Tier::Wspr => wspr_band_plan(),
        Tier::Js8 => js8_band_plan(),
        // TempoFast/TempoDeep use Nexus's native off-cluster plan — new narrow
        // modes that must avoid mutual QRM with the WSJT-X watering holes.
        Tier::TempoFast | Tier::TempoDeep => band_plan(),
    }
}

/// **FT2** calling frequencies, taken verbatim from DECODIUM's own default
/// frequency table — `models/FrequencyList.cpp` in the decodium3 tree, which is
/// where the on-air FT2 population's dials come from. 16 entries.
///
/// ⚠️ NOT WSJT-X's table, and that is the whole point: WSJT-X has no FT2 rows at
/// all. Every row below is one `Modes::FT2` entry from `default_frequency_list`,
/// cited by line, and every one of them is flagged `preferred_` (the last field)
/// — Decodium ships FT2 as a first-class band-plan mode, not an experiment.
///
/// The pattern is consistent and worth reading: FT2 sits a few kHz ABOVE the FT8
/// watering hole on every HF band (20 m 14.084 against FT8's 14.074) and 3 kHz
/// above it on VHF+ (2 m 144.177 against 144.174), i.e. in the shoulder past the
/// FT8 cluster — the same "don't share a passband" placement Nexus's own native
/// plan uses.
pub fn ft2_band_plan() -> Vec<BandChannel> {
    let n = "Decodium FT2 calling frequency (from Decodium's default table, \
             models/FrequencyList.cpp)";
    vec![
        // FrequencyList.cpp:74
        ch("160m", "HF", 1.843000, "USB", "160 m · FT2", n),
        // :107
        ch("80m", "HF", 3.578000, "USB", "80 m · FT2", n),
        // :116 — ⚠️ 60 m is CHANNELISED in the US and several other
        // administrations and the channels differ country to country. Decodium
        // ships a bare 5.360 dial (US channel 5.3585-5.3665 territory); an
        // operator outside the US must check their own plan, so the note says so
        // rather than inheriting the flat `n`.
        ch(
            "60m",
            "HF",
            5.360000,
            "USB",
            "60 m · FT2",
            "Decodium FT2 calling frequency (models/FrequencyList.cpp:116); 60 m is channelized \
             and the channels differ by country - check your own band plan",
        ),
        // :154
        ch("40m", "HF", 7.062000, "USB", "40 m · FT2", n),
        // :189
        ch("30m", "HF", 10.144000, "USB", "30 m · FT2", n),
        // :236
        ch("20m", "HF", 14.084000, "USB", "20 m · FT2", n),
        // :272
        ch("17m", "HF", 18.108000, "USB", "17 m · FT2", n),
        // :280
        ch("15m", "HF", 21.144000, "USB", "15 m · FT2", n),
        // :290
        ch("12m", "HF", 24.923000, "USB", "12 m · FT2", n),
        // :298
        ch("10m", "HF", 28.184000, "USB", "10 m · FT2", n),
        // :321
        ch("6m", "VHF", 50.316000, "USB", "6 m · FT2", n),
        // :330 — the ONLY IARU-Region-1 row in Decodium's FT2 table
        // (`IARURegions::R1`, where every other FT2 row is `ALL`). 4 m exists on a
        // CEPT secondary basis in R1 only, with national edges differing by tens
        // of kHz, and the US has no 4 m allocation at any class — the same caveat
        // the FT8 plan's 4 m row carries, for the same reason.
        ch("4m", "VHF", 70.157000, "USB", "4 m · FT2", "Decodium FT2 calling frequency (models/FrequencyList.cpp:330) — IARU Region 1 only, no US allocation; 4 m band edges vary widely by country, confirm yours before transmitting"),
        // :338
        ch("2m", "VHF", 144.177000, "USB", "2 m · FT2", n),
        // :349 — IARU Region 2 only (`IARURegions::R2`): 222 MHz is a US/Canadian
        // allocation and does not exist in R1 or R3.
        ch("1.25m", "VHF", 222.177000, "USB", "1.25 m · FT2", "Decodium FT2 calling frequency (models/FrequencyList.cpp:349) — IARU Region 2 only; 222 MHz is a North American allocation"),
        // :354
        ch("70cm", "UHF", 432.177000, "USB", "70cm · FT2", n),
        // :367
        ch("23cm", "UHF", 1296.177000, "USB", "23cm · FT2", n),
    ]
}

/// **JTTY** (WSJT-X's keyboard mode): JTTY's published dial table, taken as it is — eleven USB
/// dials, one worldwide table with no region split, 20 m (14.090) the main meeting place. The
/// table is marked preliminary; until it changes, interoperating with the stations using it is the
/// point of the mode, so no dial here moves for any other reason. Dials are USB (the Keyboard
/// section's PKTUSB); the signal sits at the audio offset above the dial, about 125 Hz wide.
///
/// Where the table meets Nexus's other plans — dials it SHARES with another mode, so an operator
/// on one of them may hear both: 160 m is the PSK31, RTTY and JT65 dial, 80 m FT4's, 30 m FT4's,
/// 17 m FT8's, 12 m the RTTY/PSK31 spot; 40 m sits inside the US RTTY activity 7.080–7.100; and on
/// 20 m and 15 m the passband covers Tempo's own channels (see [`band_plan`]).
pub fn jtty_band_plan() -> Vec<BandChannel> {
    vec![
        ch("160m", "HF", 1.838, "USB", "160 m · JTTY", "JTTY's published dial; the same dial as PSK31, RTTY and JT65 1.838"),
        ch("80m", "HF", 3.575, "USB", "80 m · JTTY", "JTTY's published dial; the same dial as FT4 3.575, 2 kHz above FT8 3.573"),
        ch("40m", "HF", 7.090, "USB", "40 m · JTTY", "JTTY's published dial, inside the US RTTY activity 7.080–7.100"),
        ch("30m", "HF", 10.140, "USB", "30 m · JTTY", "JTTY's published dial, the RTTY spot (the 10.150 band edge leaves no room above); the same dial as FT4 10.140"),
        ch("20m", "HF", 14.090, "USB", "20 m · JTTY", "JTTY's published dial and its main meeting place, 10 kHz above the RTTY spot; Tempo's 20 m channel (14.0905) shares this passband"),
        ch("17m", "HF", 18.100, "USB", "17 m · JTTY", "JTTY's published dial; the same dial as FT8 18.100, so FT8 signals share this passband"),
        ch("15m", "HF", 21.090, "USB", "15 m · JTTY", "JTTY's published dial, 10 kHz above the RTTY spot; Tempo's 15 m channel (21.0905) shares this passband"),
        ch("12m", "HF", 24.920, "USB", "12 m · JTTY", "JTTY's published dial, the RTTY spot (the US narrow data segment 24.920–24.925 leaves no room above)"),
        ch("10m", "HF", 28.090, "USB", "10 m · JTTY", "JTTY's published dial, 10 kHz above the RTTY spot — Technician-accessible"),
        ch("6m", "VHF", 50.160, "USB", "6 m · JTTY", "JTTY's published dial — Tech-OK"),
        ch("2m", "VHF", 144.160, "USB", "2 m · JTTY", "JTTY's published dial, 10 kHz above MSK144 144.150"),
    ]
}

/// **JS8** dial frequencies — JS8Call 3.0.3's own default table (`JS8_Main/FrequencyList.cpp:30-43`
/// at JS8Call-improved `v3.0.3`), transcribed as a FACT (NOTICE credits it). 12 rows, IARU all
/// regions, every one USB: JS8 is an audio-passband mode like FT8 and the heartbeat sub-band
/// (500–1000 Hz) sits INSIDE the passband, so the dial never moves for an HB. The plan is what
/// makes JS8 work unconfigured — entering the view retunes to the row for the current band
/// (`Engine::set_tier`, stay-on-miss like FT8/FT4/FT2).
///
/// 3.x changed two rows of the 2.3 table (`models/FrequencyList.cpp:29-39` at js8call/js8call
/// @ a7ff1be0): 160 m moved from 1.842 up to 1.8435 MHz (3.5 kHz above FT8's 1.840), and 60 m
/// was added at 5.363 MHz. The rest are unchanged, 4 kHz above the FT8 watering holes on HF
/// (14.078 vs 14.074): the same "don't share a passband" placement Decodium and Nexus's native
/// plan use.
///
/// An operator's own list (Settings ▸ JS8, [`js8_plan_from`]) replaces this table
/// wherever it is read.
pub fn js8_band_plan() -> Vec<BandChannel> {
    let n = "JS8Call default dial (from JS8Call 3.0.3's own table, JS8_Main/FrequencyList.cpp)";
    vec![
        ch("160m", "HF", 1.843500, "USB", "160 m · JS8", n),
        ch("80m", "HF", 3.578000, "USB", "80 m · JS8", n),
        // 60 m — ⚠️ CHANNELISED in the US and several other administrations, and the channels
        // and power limits differ country to country. 5.363 + the passband (to ~5.366) lies in
        // the WRC-15 segment 5351.5–5366.5 kHz, which the US adopted in 2026 (`privileges.rs`);
        // the note says to check your own plan rather than inheriting the flat `n`, as FT2's
        // 60 m row does.
        ch(
            "60m",
            "HF",
            5.363000,
            "USB",
            "60 m · JS8",
            "JS8Call 3.0.3 default dial (JS8_Main/FrequencyList.cpp); 60 m is channelized and \
             the channels and power limits differ by country - check your own band plan",
        ),
        ch("40m", "HF", 7.078000, "USB", "40 m · JS8", n),
        // 30 m: the passband (10.130–10.134) sits BELOW the WSPR guard band 10.1399–10.14032
        // MHz that JS8Call itself refuses to transmit in (mainwindow.cpp). Said here so an
        // operator who nudges the dial up knows why JS8Call will not key there.
        ch(
            "30m",
            "HF",
            10.130000,
            "USB",
            "30 m · JS8",
            "JS8Call default dial (JS8_Main/FrequencyList.cpp) — stay below the WSPR \
             guard band 10.1399–10.14032 MHz, which JS8Call refuses to transmit in",
        ),
        ch("20m", "HF", 14.078000, "USB", "20 m · JS8", n),
        ch("17m", "HF", 18.104000, "USB", "17 m · JS8", n),
        ch("15m", "HF", 21.078000, "USB", "15 m · JS8", n),
        ch("12m", "HF", 24.922000, "USB", "12 m · JS8", n),
        ch("10m", "HF", 28.078000, "USB", "10 m · JS8", n),
        ch("6m", "VHF", 50.318000, "USB", "6 m · JS8", n),
        ch("2m", "VHF", 144.178000, "USB", "2 m · JS8", n),
    ]
}

/// The JS8 plan JS8 reads: the operator's own list ([`crate::settings::Settings::js8_frequencies`])
/// when there is one, else JS8Call 3.0.3's table ([`js8_band_plan`]). An own row keeps its list
/// order (the first row of a band is the one entering JS8 tunes to, as JS8Call's band pick takes
/// the first working frequency of the band), its band and group come from the dial, its label
/// carries the description, and the note says it is the operator's. Every row is USB; the
/// transmit gate still judges each one at key-down.
pub fn js8_plan_from(own: Option<&[crate::settings::Js8Freq]>) -> Vec<BandChannel> {
    let Some(own) = own else {
        return js8_band_plan();
    };
    own.iter()
        .filter(|f| f.mhz.is_finite() && f.mhz > 0.0)
        .map(|f| {
            let band = band_for_dial(f.mhz).unwrap_or("");
            let group = if f.mhz < 30.0 {
                "HF"
            } else if f.mhz < 300.0 {
                "VHF"
            } else {
                "UHF"
            };
            // "40m" → "40 m", as the stock labels read; centimetre bands stay as they are.
            let shown = match band.strip_suffix('m') {
                Some(n) if !band.ends_with("cm") => format!("{n} m"),
                _ => band.to_string(),
            };
            let head = if shown.is_empty() {
                "JS8".to_string()
            } else {
                format!("{shown} · JS8")
            };
            // At most 80 characters, as the editor's field holds: a hand-edited file cannot
            // stretch the band picker.
            let description: String = f.description.trim().chars().take(80).collect();
            let label = if description.is_empty() {
                head
            } else {
                format!("{head} · {description}")
            };
            let note = if description.is_empty() {
                "Your own JS8 frequency (Settings ▸ JS8)".to_string()
            } else {
                format!("{description} (your own JS8 frequency, Settings ▸ JS8)")
            };
            ch(band, group, f.mhz, "USB", &label, &note)
        })
        .collect()
}

/// Q65 calling/beacon frequencies, taken verbatim from WSJT-X's own
/// frequency table (see the module note). 14 entries.
pub fn q65_band_plan() -> Vec<BandChannel> {
    let n = "WSJT-X Q65 calling frequency (from WSJT-X's default table)";
    vec![
        ch("6m", "VHF", 50.211000, "USB", "6 m · Q65", n),
        ch("6m-2", "VHF", 50.275000, "USB", "6 m · Q65", n),
        ch("2m", "VHF", 144.116000, "USB", "2 m · Q65", n),
        ch("1.25m", "VHF", 222.065000, "USB", "1.25 m · Q65", n),
        ch("70cm", "VHF", 432.065000, "USB", "70cm · Q65", n),
        ch("33cm", "VHF", 902.065000, "USB", "33cm · Q65", n),
        ch("23cm", "VHF", 1296.065000, "USB", "23cm · Q65", n),
        ch("13cm", "VHF", 2301.065000, "USB", "13cm · Q65", n),
        ch("13cm-2", "VHF", 2304.065000, "USB", "13cm · Q65", n),
        ch("13cm-3", "VHF", 2320.065000, "USB", "13cm · Q65", n),
        ch("9cm", "VHF", 3400.065000, "USB", "9cm · Q65", n),
        ch("6cm", "VHF", 5760.200000, "USB", "6cm · Q65", n),
        ch("3cm", "VHF", 10368.200000, "USB", "3cm · Q65", n),
        ch("1.25cm", "VHF", 24048.200000, "USB", "1.25cm · Q65", n),
    ]
}

/// MSK144 calling/beacon frequencies: WSJT-X's own frequency table (see the
/// module note), taken verbatim, plus one row it does not have — 50.280, the
/// European 6 m meteor-scatter frequency, added on request as a deliberate
/// difference from WSJT-X. 7 entries. 50.280 sits after 50.260 so the first
/// 6 m row, the one a band pick and the fall-back QSY land on, stays WSJT-X's
/// 50.260, and its own id ("6m-3") leaves every existing row's id as it was.
pub fn msk144_band_plan() -> Vec<BandChannel> {
    let n = "WSJT-X MSK144 calling frequency (from WSJT-X's default table)";
    vec![
        ch("6m", "VHF", 50.260000, "USB", "6 m · MSK144", n),
        ch(
            "6m-3",
            "VHF",
            50.280000,
            "USB",
            "6 m · MSK144",
            "European 6 m meteor-scatter frequency (not in WSJT-X's default table)",
        ),
        ch("6m-2", "VHF", 50.380000, "USB", "6 m · MSK144", n),
        ch("4m", "VHF", 70.230000, "USB", "4 m · MSK144", n),
        ch("2m", "VHF", 144.150000, "USB", "2 m · MSK144", n),
        ch("2m-2", "VHF", 144.360000, "USB", "2 m · MSK144", n),
        ch("70cm", "VHF", 432.360000, "USB", "70cm · MSK144", n),
    ]
}

/// FST4 calling/beacon frequencies, taken verbatim from WSJT-X's own
/// frequency table (see the module note). 3 entries.
pub fn fst4_band_plan() -> Vec<BandChannel> {
    let n = "WSJT-X FST4 calling frequency (from WSJT-X's default table)";
    vec![
        ch("2200m", "HF", 0.136000, "USB", "2200 m · FST4", n),
        ch("630m", "HF", 0.474200, "USB", "630 m · FST4", n),
        ch("160m", "HF", 1.839000, "USB", "160 m · FST4", n),
    ]
}

/// FST4W beacon frequencies: WSJT-X's whole FST4W table, row for row (#184). Source: WSJT-X
/// release v3.0.2 (github.com/WSJTX/wsjtx, the WSJT development team's own repository),
/// `models/FrequencyList.cpp`, the `Modes::FST4W` rows at lines 60, 66, 69, 107, 148, 187, 229,
/// 270, 277, 286, 293, 306-307, 317 and 330. The HF/VHF rows came in with WSJT-X 3.0 (commit
/// 2506a3e1e); 2.7.0 and the SourceForge-era mirrors of it carry only the first three. 14
/// frequencies; WSJT-X lists 50.293 twice (Regions 2 and 3 only) and 70.091 for Region 1 only,
/// which the notes say. Every dial is shared with WSPR ([`wspr_band_plan`]) except 160 m (1.8368
/// against WSPR's 1.8366). Listing a channel is not a permission: the transmit gate judges each.
pub fn fst4w_band_plan() -> Vec<BandChannel> {
    let n = "WSJT-X FST4W beacon frequency (from WSJT-X's default table)";
    vec![
        ch("2200m", "HF", 0.136000, "USB", "2200 m · FST4W", n),
        ch("630m", "HF", 0.474200, "USB", "630 m · FST4W", n),
        ch("160m", "HF", 1.836800, "USB", "160 m · FST4W", n),
        ch("80m", "HF", 3.568600, "USB", "80 m · FST4W", n),
        ch("40m", "HF", 7.038600, "USB", "40 m · FST4W", n),
        ch("30m", "HF", 10.138700, "USB", "30 m · FST4W", n),
        ch("20m", "HF", 14.095600, "USB", "20 m · FST4W", n),
        ch("17m", "HF", 18.104600, "USB", "17 m · FST4W", n),
        ch("15m", "HF", 21.094600, "USB", "15 m · FST4W", n),
        ch("12m", "HF", 24.924600, "USB", "12 m · FST4W", n),
        ch("10m", "HF", 28.124600, "USB", "10 m · FST4W", n),
        ch("6m", "VHF", 50.293000, "USB", "6 m · FST4W", "WSJT-X FST4W beacon frequency (from WSJT-X's default table) — listed there for IARU Regions 2 and 3"),
        ch("4m", "VHF", 70.091000, "USB", "4 m · FST4W", "WSJT-X FST4W beacon frequency (from WSJT-X's default table) — IARU Region 1 only, no US allocation; 4 m band edges vary widely by country, confirm yours before transmitting"),
        ch("2m", "VHF", 144.489000, "USB", "2 m · FST4W", n),
    ]
}

/// JT65 calling/beacon frequencies, taken verbatim from WSJT-X's own
/// frequency table (see the module note). 22 entries.
pub fn jt65_band_plan() -> Vec<BandChannel> {
    let n = "WSJT-X JT65 calling frequency (from WSJT-X's default table)";
    vec![
        ch("160m", "HF", 1.838000, "USB", "160 m · JT65", n),
        ch("80m", "HF", 3.570000, "USB", "80 m · JT65", n),
        ch("40m", "HF", 7.076000, "USB", "40 m · JT65", n),
        ch("30m", "HF", 10.138000, "USB", "30 m · JT65", n),
        ch("20m", "HF", 14.076000, "USB", "20 m · JT65", n),
        ch("17m", "HF", 18.102000, "USB", "17 m · JT65", n),
        ch("15m", "HF", 21.076000, "USB", "15 m · JT65", n),
        ch("12m", "HF", 24.917000, "USB", "12 m · JT65", n),
        ch("10m", "HF", 28.076000, "USB", "10 m · JT65", n),
        ch("6m", "VHF", 50.276000, "USB", "6 m · JT65", n),
        ch("6m-2", "VHF", 50.310000, "USB", "6 m · JT65", n),
        ch("4m", "VHF", 70.102000, "USB", "4 m · JT65", n),
        ch("2m", "VHF", 144.120000, "USB", "2 m · JT65", n),
        ch("1.25m", "VHF", 222.065000, "USB", "1.25 m · JT65", n),
        ch("70cm", "VHF", 432.065000, "USB", "70cm · JT65", n),
        ch("33cm", "VHF", 902.065000, "USB", "33cm · JT65", n),
        ch("23cm", "VHF", 1296.065000, "USB", "23cm · JT65", n),
        ch("13cm", "VHF", 2301.065000, "USB", "13cm · JT65", n),
        ch("13cm-2", "VHF", 2304.065000, "USB", "13cm · JT65", n),
        ch("13cm-3", "VHF", 2320.065000, "USB", "13cm · JT65", n),
        ch("9cm", "VHF", 3400.065000, "USB", "9cm · JT65", n),
        ch("6cm", "VHF", 5760.065000, "USB", "6cm · JT65", n),
    ]
}

/// WSPR calling/beacon frequencies, taken verbatim from WSJT-X's own
/// frequency table (see the module note). 16 entries.
pub fn wspr_band_plan() -> Vec<BandChannel> {
    let n = "WSPR beacon frequency (from WSJT-X's default table)";
    vec![
        ch("2200m", "HF", 0.136000, "USB", "2200 m · WSPR", n),
        ch("630m", "HF", 0.474200, "USB", "630 m · WSPR", n),
        ch("160m", "HF", 1.836600, "USB", "160 m · WSPR", n),
        ch("80m", "HF", 3.568600, "USB", "80 m · WSPR", n),
        ch("40m", "HF", 7.038600, "USB", "40 m · WSPR", n),
        ch("30m", "HF", 10.138700, "USB", "30 m · WSPR", n),
        ch("20m", "HF", 14.095600, "USB", "20 m · WSPR", n),
        ch("17m", "HF", 18.104600, "USB", "17 m · WSPR", n),
        ch("15m", "HF", 21.094600, "USB", "15 m · WSPR", n),
        ch("12m", "HF", 24.924600, "USB", "12 m · WSPR", n),
        ch("10m", "HF", 28.124600, "USB", "10 m · WSPR", n),
        ch("6m", "VHF", 50.293000, "USB", "6 m · WSPR", n),
        ch("4m", "VHF", 70.091000, "USB", "4 m · WSPR", n),
        ch("2m", "VHF", 144.489000, "USB", "2 m · WSPR", n),
        ch("70cm", "VHF", 432.300000, "USB", "70cm · WSPR", n),
        ch("23cm", "VHF", 1296.500000, "USB", "23cm · WSPR", n),
    ]
}

/// Where CW ACTIVITY concentrates on each band (the general-CW / QRP / SKCC watering holes),
/// so the CW cockpit parks the operator IN the action instead of on the dead band edge (the
/// 20 m CW segment starts at 14.000, but nobody works there — activity is ~14.030+). The
/// caller clamps this to the licensed CW-segment start, so it never drops below privileges.
pub fn cw_activity_mhz(band: &str) -> Option<f64> {
    Some(match band {
        "160m" => 1.810,
        "80m" => 3.550,
        // 60 m: inside the IARU Region 1 plan's CW and narrow-mode slice, 5.3515-5.354 MHz.
        // A US class's 60 m is channelised and has no segment start of its own; it parks here
        // only as `licensed_bands`' listening dial, where the gate still decides keying.
        "60m" => 5.3525,
        "40m" => 7.030,
        "30m" => 10.110,
        "20m" => 14.030,
        "17m" => 18.080,
        "15m" => 21.030,
        "12m" => 24.900,
        "10m" => 28.030,
        "6m" => 50.090, // 6 m CW calling frequency
        // 4 m is IARU Region 1 only (no US allocation — only the `Open` class is offered the
        // band at all). 70.100–70.250 is the narrowband window; 70.200 is its SSB/CW calling
        // frequency, and the R1 4 m operator's dial.
        "4m" => 70.200,
        "2m" => 144.050,
        "1.25m" => 222.050,
        // 70 cm, 33 cm and 23 cm: the ARRL band plan's CW/SSB calling frequencies
        // (arrl.org/band-plan), each clear of the band's EME segment — 432.00–432.07 and
        // 1295.800–1296.080, where the 432.050 and 1296.050 these replaced sat. On 33 cm the
        // plan lists 902.100 and 903.100 as regional options; 903.100 is the one the band
        // picker's listening dial already uses.
        "70cm" => 432.100,
        "33cm" => 903.100,
        "23cm" => 1296.100,
        _ => return None,
    })
}

/// Where Phone and CW ACTIVITY sits on the bands whose licensed segment starts AT THE BAND'S OWN
/// EDGE, per licence regime, so neither home is that edge. For Phone, the bottom of the passband
/// (the dial on USB); for CW, the carrier. `None` = no override, and the caller keeps its own
/// answer (`cw_activity_mhz`, the segment start). [`crate::privileges::phone_home`] and
/// [`crate::privileges::cw_home`] take a value only where the class may key it.
///
/// THE QO-100 REPORT: entering Phone on 3 cm with no remembered dial commanded the radio to
/// 10000.000 MHz, the segment start. The risk, not verified against SDR Console: if it is set to
/// derive the satellite's uplink from the downlink dial by the transponder's 8089.500 MHz offset,
/// that dial could have meant an uplink near 1910.5 MHz, which is not amateur spectrum. Every
/// value here was checked on 2026-11-07:
/// - US classes: the ARRL band plan (arrl.org/band-plan) calling frequencies, "222.1 SSB & CW
///   calling frequency", "432.10", 903.100 (the regional option the 33 cm listening dial already
///   uses), "1296.100", and the National Weak-Signal Calling Frequencies 2304.100, 5760.1 and
///   10368.100; 160 m phone from "1.843-2.000 SSB, SSTV and other wideband modes".
/// - `Open` on 3 cm and 13 cm: the QO-100 narrowband transponder (AMSAT-DL, "QO-100 NB
///   Transponder Bandplan and Operating Guidelines"). Phone 10489.700 down / 2400.200 up, in
///   "SSB only" 10489.650-10489.745 / 2400.150-2400.245, clear of the middle beacon (10489.750,
///   guard 10489.745-10489.755); CW 10489.520 / 2400.020, in "CW only" 10489.505-10489.540 /
///   2400.005-2400.040. The legs differ by the 8089.500 MHz translation, non-inverting. The
///   US is outside the footprint, so a US class calls terrestrially there.
/// - `Open` on 160 m CW: the IARU Region 1 HF plan's "1836 kHz QRP Centre of Activity" in its
///   1810-1838 CW segment. 1.810, every class's CW dial, is Region 1's band bottom.
/// - 6 cm: the ARRL's 5760.1 for `Open` too, inside its 5650-5850 parking and the narrowband
///   segment WSJT-X's default frequency list (v3.0.2, `models/FrequencyList.cpp`) calls in at
///   5760.065-5760.200.
/// - 9 cm and 1.25 cm: that list's narrowband dials, 3400.065 and 24048.200 (no US class holds
///   9 cm; the ARRL plan names no 24 GHz calling frequency). 3400.100 is the Region 1 narrowband
///   calling frequency as commonly quoted, not read from a plan today.
///
/// `rig_model` (Hamlib's number; 0 = none or unknown) picks the 3 cm home for `Open` (operator,
/// 2026-11-07): a radio that transmits on 3 cm itself ([`transmits_on_3cm`]) homes to the
/// 10368.100 terrestrial calling frequency, since keyed directly 10489.700 is a terrestrial signal
/// in QO-100's downlink. Every other radio keeps the transponder: an SDR program such as SDR
/// Console (2056) reports the downlink and maps the uplink itself, and a radio Nexus does not
/// know keeps the rule it had. 13 cm needs no split: keyed directly, 2400.200 is the uplink.
pub fn activity_home_mhz(
    class: crate::settings::LicenseClass,
    band: &str,
    mode: crate::settings::OperatingMode,
    rig_model: u32,
) -> Option<f64> {
    use crate::settings::{LicenseClass::Open, OperatingMode::*};
    let open = matches!(class, Open);
    let qo100_downlink = open && !transmits_on_3cm(rig_model);
    Some(match (band, mode) {
        ("160m", Phone) => 1.843,
        ("160m", Cw) if open => 1.836,
        ("1.25m", Phone) => 222.100,
        ("70cm", Phone) => 432.100,
        ("33cm", Phone) => 903.100,
        ("23cm", Phone) => 1296.100,
        ("13cm", Phone) if open => 2400.200,
        ("13cm", Cw) if open => 2400.020,
        ("13cm", Phone | Cw) => 2304.100,
        ("9cm", Phone | Cw) => 3400.100,
        ("6cm", Phone | Cw) => 5760.100,
        ("3cm", Phone) if qo100_downlink => 10489.700,
        ("3cm", Cw) if qo100_downlink => 10489.520,
        ("3cm", Phone | Cw) => 10368.100,
        ("1.25cm", Phone | Cw) => 24048.200,
        _ => return None,
    })
}

/// Does this radio transmit on 3 cm ITSELF, as opposed to a program or converter that maps its 3 cm
/// dial elsewhere? By Hamlib model: the Icom IC-905 (3090), 10 GHz with its CX-10G unit, the one
/// listed transceiver that covers the band. Nexus has no transverter setting to read, so a
/// transverter station reads as its IF radio, which is not on 3 cm. Unknown = `false`.
pub fn transmits_on_3cm(rig_model: u32) -> bool {
    const DIRECT_3CM: &[u32] = &[3090]; // Icom IC-905
    DIRECT_3CM.contains(&rig_model)
}

/// The Tempo channel whose dial matches `dial_mhz` (within 500 Hz), if any — used
/// by the UI to highlight the active band channel.
pub fn channel_for_dial(dial_mhz: f64) -> Option<BandChannel> {
    band_plan()
        .into_iter()
        .find(|c| (c.dial_mhz - dial_mhz).abs() < 0.0005)
}

/// The amateur band label for an ARBITRARY dial frequency (MHz) — for live VFO read-back,
/// where the operator may tune anywhere on a band, not just the band-plan watering holes.
/// `None` if the frequency is off any ham band.
///
/// ⛔ TRANSMIT PATH. This table feeds the off-band halt (`Engine::observe_rig_freq` cuts an over
/// when the knob leaves every band named here) and the 60 m sideband rules
/// (`privileges::lsb_phone_allowed` / `wide_phone_allowed` test `== Some("60m")`). Its edges are
/// the ADIF 3.1 "Band" enumeration's, so a non-US operator's own band is a band: 2200 m, 630 m,
/// 60 m from 5.06 MHz (the UK's 60 m starts at 5.2585; the table used to start at 5.3, which cut
/// that operator's over and blanked the label), 8 m and 5 m. An edge the table already had wider
/// than ADIF's (17 m from 18.06, 60 m to 5.5) is kept: narrowing one would start cutting overs
/// that run today. ADIF's 560 m (501–504 kHz) is left out: no amateur allocation sits there.
/// Naming a band grants no US privilege: a US class keys only where `privileges.rs` gives it a
/// segment, and `the_newly_named_spectrum_grants_no_us_class_anything` holds that.
///
/// ADIF calls the 135.7–137.8 kHz band "2190m"; it is "2200m" here because that is the name the
/// WSPR and FST4 plans tune it by and the UI colours it by, and a read-back that renamed the band
/// a plan pick had just set would read as a band change and halt the over.
pub fn band_for_dial(dial_mhz: f64) -> Option<&'static str> {
    let b = match dial_mhz {
        f if (0.1357..0.1378).contains(&f) => "2200m",
        f if (0.472..0.479).contains(&f) => "630m",
        f if (1.8..2.0).contains(&f) => "160m",
        f if (3.5..4.0).contains(&f) => "80m",
        f if (5.06..5.5).contains(&f) => "60m",
        f if (7.0..7.3).contains(&f) => "40m",
        f if (10.1..10.15).contains(&f) => "30m",
        f if (14.0..14.35).contains(&f) => "20m",
        f if (18.06..18.17).contains(&f) => "17m",
        f if (21.0..21.45).contains(&f) => "15m",
        f if (24.89..24.99).contains(&f) => "12m",
        f if (28.0..29.7).contains(&f) => "10m",
        f if (40.0..45.0).contains(&f) => "8m",
        f if (50.0..54.0).contains(&f) => "6m",
        f if (54.0..69.9).contains(&f) => "5m",
        f if (70.0..71.0).contains(&f) => "4m",
        f if (144.0..148.0).contains(&f) => "2m",
        f if (222.0..225.0).contains(&f) => "1.25m",
        f if (420.0..450.0).contains(&f) => "70cm",
        f if (902.0..928.0).contains(&f) => "33cm",
        f if (1240.0..1300.0).contains(&f) => "23cm",
        // The microwave bands (Batch 3, the QO-100 field report): ADIF's registered
        // band names and edges, because `settings.band` reaches the ADIF BAND field and
        // LoTW validates it — "13cm" spans BOTH US segments (2300–2310 / 2390–2450, the
        // gap is privilege-gated, not band-gated), and 5760 is ADIF "6cm", not the
        // colloquial "5cm". US TX privileges above 23 cm live in `privileges.rs` and are
        // NOT implied by a label existing here — 9 cm carries a label (EU/QO-100-class
        // operating, honest logging) with no US segments at all (the 3.3–3.5 GHz
        // amateur allocation was removed).
        f if (2300.0..2450.0).contains(&f) => "13cm",
        f if (3300.0..3500.0).contains(&f) => "9cm",
        f if (5650.0..5925.0).contains(&f) => "6cm",
        f if (10_000.0..10_500.0).contains(&f) => "3cm",
        f if (24_000.0..24_250.0).contains(&f) => "1.25cm",
        // Everything higher (47 GHz+) stays None on purpose: `ab_cross_band_refusal`
        // and the typed-dial commits fail closed on an unnamed dial, and that guard
        // must keep holding for bands this table still does not know.
        _ => return None,
    };
    Some(b)
}

/// Every band [`band_for_dial`] names, low to high: the names a stored list of bands may hold
/// ([`crate::settings::Settings::hidden_bands`]). A test walks the table against this list.
pub const BAND_NAMES: [&str; 26] = [
    "2200m", "630m", "160m", "80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "8m",
    "6m", "5m", "4m", "2m", "1.25m", "70cm", "33cm", "23cm", "13cm", "9cm", "6cm", "3cm", "1.25cm",
];

/// Is phone on the LOWER sideband at this dial? The convention is LSB below 10 MHz and USB
/// from 10 MHz up, with 60 m the exception: it is USB. 47 CFR 97.303(h) sets the J3E carrier
/// 1.5 kHz below each channel centre with the emission held to 2.8 kHz, which only upper
/// sideband fits, and the IARU Region 1 and RAC band plans call for USB there too. The 60 m
/// edges are [`band_for_dial`]'s, so the commanded mode and the band label cannot disagree.
pub fn phone_is_lsb(dial_mhz: f64) -> bool {
    dial_mhz < 10.0 && band_for_dial(dial_mhz) != Some("60m")
}

#[cfg(test)]
mod tests {
    /// 4 m is the one band Nexus ships that exists ALMOST EVERYWHERE EXCEPT THE US
    /// (IARU Region 1 only; CEPT footnote ECA9), so it is the band where a
    /// US-table-shaped assumption shows up. Drive the resolution the operator
    /// actually performs — pick 4 m on a tier, get a dial — rather than restating
    /// the constants.
    #[test]
    fn the_4m_band_exists_end_to_end() {
        use crate::dto::Tier;
        // (band, mode) → dial, through the same dispatch the cockpit uses.
        let dial = |t: Tier| -> Option<f64> {
            band_plan_for(t)
                .into_iter()
                .find(|c| canonical_band(&c.band) == "4m")
                .map(|c| c.dial_mhz)
        };
        // The four WSJT-X modes with a 70 MHz row in their default table, and only
        // those four (WSJT-X `models/FrequencyList.cpp`).
        assert_eq!(dial(Tier::Ft8), Some(70.154));
        assert_eq!(dial(Tier::Jt65), Some(70.102));
        assert_eq!(dial(Tier::Msk144), Some(70.230));
        assert_eq!(dial(Tier::Wspr), Some(70.091));
        // FT4 and Q65 have NO 4 m frequency upstream — an invented one would point
        // an operator at a dial nobody watches, in a band whose national edges vary.
        assert_eq!(dial(Tier::Ft4), None);
        assert_eq!(dial(Tier::Q65), None);
        // Every one of those dials must name itself back as 4 m, or the label the
        // ADIF/interop wire carries disagrees with the dial the rig is on.
        for f in [70.091, 70.102, 70.154, 70.230] {
            assert_eq!(super::band_for_dial(f), Some("4m"), "{f} MHz is 4 m");
        }
    }

    /// ⚠️ THE US OPERATOR HAS NO 4 m ALLOCATION AT ALL — no class, no segment, no
    /// exception. The 4 m channels are shipped for the app's Region-1 users, so the
    /// guarantee is that they stay *pickable* while remaining *unkeyable* for a US
    /// class: the existing TX lockout answers, the same way it does for a Technician
    /// on 20 m phone. Nothing here may become `true` without an FCC allocation.
    #[test]
    fn no_us_license_class_may_key_a_4m_channel() {
        use crate::privileges::{phone_home, segment_start, tx_allowed};
        use crate::settings::{LicenseClass, OperatingMode};
        let us = crate::privileges::US_CLASSES;
        // Judge the EMISSION, not the dial: USB data sits ~1.5 kHz above the dial.
        let off = 0.0015;
        for class in us {
            for f in [70.091, 70.102, 70.154, 70.230] {
                assert!(
                    !tx_allowed(class, f + off, OperatingMode::Digital),
                    "{class:?} must not key 4 m data at {f}"
                );
            }
            assert!(!tx_allowed(class, 70.200, OperatingMode::Phone));
            assert!(!tx_allowed(class, 70.200, OperatingMode::Cw));
            // No home dial either — the band drops out of every picker rather than
            // publishing a start the transmit gate would then refuse.
            for m in [
                OperatingMode::Digital,
                OperatingMode::Cw,
                OperatingMode::Phone,
            ] {
                assert_eq!(segment_start(class, "4m", m), None, "{class:?} 4 m {m:?}");
            }
            assert_eq!(phone_home(class, "4m"), None);
        }
        // The non-US class keys it — that is who the band is for.
        assert!(tx_allowed(
            LicenseClass::Open,
            70.154 + off,
            OperatingMode::Digital
        ));
    }

    /// The other half of that pair: the operator the 4 m channels ARE for. Keying it is not
    /// enough — every picker has to be able to PARK on it, or 4 m is an FT-only band that
    /// disappears the moment its Region-1 owner switches to SSB or CW (#75). The homes come
    /// from the parking list `Open` alone carries; `extra()` must never gain its 4 m rows, or
    /// the test above goes red on a US privilege that does not exist.
    #[test]
    fn the_region_1_operator_gets_a_4m_home_in_every_mode() {
        use crate::privileges::{phone_home, segment_start};
        use crate::settings::{LicenseClass::Open, OperatingMode};
        // 70.000–70.100 is the beacon/narrowband slice (WSPR sits at 70.091), so phone
        // starts at 70.100 — the same shape as 6 m's CW-only 50.0–50.1 below 50.100.
        assert_eq!(phone_home(Open, "4m"), Some((70.100, "USB")));
        assert_eq!(
            segment_start(Open, "4m", OperatingMode::Phone),
            Some(70.100)
        );
        // CW and data reach the whole band, and a CW pick then lifts off the dead 70.000
        // edge onto the R1 SSB/CW calling frequency — the 14.000 → 14.030 move.
        for m in [OperatingMode::Cw, OperatingMode::Digital] {
            assert_eq!(segment_start(Open, "4m", m), Some(70.000), "{m:?}");
        }
        let lo = segment_start(Open, "4m", OperatingMode::Cw).unwrap();
        let cw = cw_activity_mhz("4m").map(|a| a.max(lo));
        assert_eq!(
            cw,
            Some(70.200),
            "the CW pick parks on the 4 m calling frequency, not the band edge"
        );
        // Both homes must name themselves back as 4 m, or a picker parks the rig on a dial
        // the rest of the app — the log, the ADIF file, the interop wire — calls something
        // else. The FT8 dial the other dropdown publishes is checked the same way above.
        for f in [phone_home(Open, "4m").unwrap().0, cw.unwrap()] {
            assert_eq!(band_for_dial(f), Some("4m"), "{f} MHz");
        }
    }

    /// ⛔ THE BAND TABLE REACHES THE ADIF EDGES (ADIF 3.1 "Band" enumeration). It feeds the
    /// off-band transmit halt and the 60 m sideband rules, and it used to stop 60 m at 5.3 MHz and
    /// name no 2200 m, 630 m, 8 m or 5 m at all: a UK operator on their own 60 m at 5.2585 MHz, or
    /// anyone on 630 m, had transmit cut and the band label blanked. An existing edge is never
    /// narrowed, and the 2200 m band keeps the name the WSPR and FST4 plans tune it by.
    #[test]
    fn the_band_table_reaches_the_adif_band_edges() {
        for (mhz, band) in [
            (0.1357, "2200m"),
            (0.1360, "2200m"),
            (0.13779, "2200m"),
            (0.472, "630m"),
            (0.4742, "630m"),
            (0.47899, "630m"),
            (5.06, "60m"),
            (5.2585, "60m"),
            (5.2999, "60m"),
            (5.4999, "60m"), // the old top, kept
            (40.0, "8m"),
            (40.68, "8m"),
            (44.999, "8m"),
            (54.0, "5m"),
            (60.0, "5m"),
            (69.899, "5m"),
            (70.0, "4m"),
            (70.999, "4m"),
            (18.061, "17m"), // the old 17 m edges, wider than ADIF's, kept
        ] {
            assert_eq!(band_for_dial(mhz), Some(band), "{mhz} MHz");
        }
        // Outside them, still nothing: the halt keeps cutting an over there.
        for mhz in [
            0.1356, 0.1378, 0.4719, 0.479, 0.502, 1.0, 5.0, 5.0599, 39.99, 45.0, 69.9, 69.95, 71.0,
        ] {
            assert_eq!(band_for_dial(mhz), None, "{mhz} MHz");
        }
        // 60 m is upper sideband from its new bottom too.
        assert!(!phone_is_lsb(5.2585));
        assert!(phone_is_lsb(3.8));
    }

    #[test]
    fn the_23cm_band_exists_end_to_end() {
        // IC-9700 support: dial→band, the FT8 channel at the verified 1296.174,
        // and a CW dial — a band missing any of these is invisible to QSY/UI.
        assert_eq!(super::band_for_dial(1296.174), Some("23cm"));
        assert_eq!(super::cw_activity_mhz("23cm"), Some(1296.1));
        let has_ft8_23 = super::ft8_band_plan()
            .iter()
            .any(|c| c.band == "23cm" && (c.dial_mhz - 1296.174).abs() < 1e-6);
        assert!(has_ft8_23, "23cm FT8 channel at 1296.174");
    }

    /// The list of band names is the table's own: a sweep of the dial from 100 kHz to 25 GHz
    /// meets exactly these names, in this order. A band added to one and not the other fails here.
    #[test]
    fn the_band_names_list_is_the_dial_tables_own() {
        let mut met: Vec<&str> = Vec::new();
        let mut see = |mhz: f64| {
            if let Some(b) = band_for_dial(mhz) {
                if met.last() != Some(&b) {
                    met.push(b);
                }
            }
        };
        // 1 kHz steps below 100 MHz (2200 m is 2.1 kHz wide), 0.5 MHz steps above it.
        for khz in 100..100_000 {
            see(f64::from(khz) / 1000.0);
        }
        for half_mhz in 200..50_000 {
            see(f64::from(half_mhz) / 2.0);
        }
        assert_eq!(met, BAND_NAMES);
    }

    /// 33 cm (902–928 MHz) and 23 cm (1240–1300 MHz) both ways: every dial inside the US
    /// allocation names the band and nothing just outside does, and the dials a band pick
    /// parks on name the band back. The CW and weak-signal dials are the ARRL band plan's
    /// (arrl.org/band-plan): the CW/SSB calling frequencies 903.100, 1296.100 and 432.100,
    /// each clear of its band's EME segment (432.00–432.07, 1295.800–1296.080).
    #[test]
    fn the_33cm_and_23cm_bands_map_both_ways() {
        for (lo, hi, band) in [(902.0, 927.999, "33cm"), (1240.0, 1299.999, "23cm")] {
            assert_eq!(band_for_dial(lo), Some(band), "{lo} MHz");
            assert_eq!(band_for_dial(hi), Some(band), "{hi} MHz");
            assert_eq!(band_for_dial(lo - 0.001), None, "just below {band}");
            assert_eq!(band_for_dial(hi + 0.001), None, "the top edge of {band}");
        }
        for (band, cw) in [("70cm", 432.1), ("33cm", 903.1), ("23cm", 1296.1)] {
            assert_eq!(cw_activity_mhz(band), Some(cw), "{band} CW calling dial");
            assert_eq!(band_for_dial(cw), Some(band));
            let weak = band_plan()
                .into_iter()
                .find(|c| canonical_band(&c.band) == band && c.mode == "USB")
                .unwrap_or_else(|| panic!("{band} has a weak-signal channel"));
            assert_eq!(band_for_dial(weak.dial_mhz), Some(band), "{}", weak.label);
            assert!(
                (weak.dial_mhz - cw).abs() > 0.05,
                "{band}: the Tempo channel sits clear of the calling frequency"
            );
        }
    }

    /// The 23 cm Tempo channel is in the ARRL plan's CW/SSB weak-signal segment,
    /// 1296.080–1296.200 (arrl.org/band-plan), judged on a whole 3 kHz USB passband: not
    /// in the 1296.200–1296.400 beacon segment above it, not in the 1295.800–1296.080 EME
    /// segment below it, and not on the FT2 passband just under it.
    #[test]
    fn the_23cm_tempo_channel_sits_below_the_beacons_and_above_eme() {
        let c = band_plan()
            .into_iter()
            .find(|c| c.band == "23cm")
            .expect("a 23 cm Tempo channel");
        let (lo, hi) = (c.dial_mhz, c.dial_mhz + 0.003);
        assert!(hi < 1296.200, "{lo} MHz reaches the beacon segment");
        assert!(lo > 1296.080, "{lo} MHz is in the EME segment");
        assert!(
            (lo - 1296.100).abs() > 0.05,
            "{lo} MHz is on the calling frequency"
        );
        let ft2 = ft2_band_plan()
            .into_iter()
            .find(|c| c.band == "23cm")
            .unwrap()
            .dial_mhz;
        assert!(
            lo > ft2 + 0.003,
            "{lo} MHz overlaps the FT2 passband at {ft2}"
        );
        // Both ways: the dial names the band and the channel, and the old dial no longer
        // names a Tempo channel.
        assert_eq!(band_for_dial(c.dial_mhz), Some("23cm"));
        assert_eq!(channel_for_dial(c.dial_mhz).unwrap().band, "23cm");
        assert!(channel_for_dial(1296.200).is_none());
    }

    /// Every Tempo channel's dial and mode, pinned. Only 23 cm moved (1296.200 → 1296.185);
    /// a change to any other row is a Tempo protocol change and has to be made here on purpose.
    #[test]
    fn the_tempo_plan_is_the_golden_table() {
        let golden: &[(&str, f64, &str)] = &[
            ("160m", 1.8460, "USB"),
            ("80m", 3.5935, "USB"),
            ("40m", 7.0430, "USB"),
            ("30m", 10.1425, "USB"),
            ("20m", 14.0905, "USB"),
            ("17m", 18.0955, "USB"),
            ("15m", 21.0905, "USB"),
            ("12m", 24.9115, "USB"),
            ("10m", 28.1000, "USB"),
            ("6m", 50.3450, "USB"),
            ("2m", 144.2350, "USB"),
            ("2m-fm", 145.5600, "FM"),
            ("1.25m-fm", 223.5600, "FM"),
            ("1.25m", 222.1300, "USB"),
            ("70cm", 432.4500, "USB"),
            ("33cm", 903.2000, "USB"),
            ("23cm", 1296.1850, "USB"),
            ("70cm-fm", 445.9500, "FM"),
        ];
        let plan: Vec<(String, f64, String)> = band_plan()
            .into_iter()
            .map(|c| (c.band, c.dial_mhz, c.mode))
            .collect();
        let want: Vec<(String, f64, String)> = golden
            .iter()
            .map(|(b, f, m)| (b.to_string(), *f, m.to_string()))
            .collect();
        assert_eq!(plan, want);
    }

    use super::*;

    /// Every channel Nexus can put an operator on: every TIER's plan, plus the
    /// two plans no tier dispatches to.
    ///
    /// ⚠️ THE TIER HALF IS CLOSED; THE OTHER TWO ARE NOT, AND THE DIFFERENCE IS
    /// THE POINT. Driving `band_plan_for` over `Tier::ALL` means a NEW TIER
    /// cannot slip past these tests: `band_plan_for`'s own `match` is
    /// exhaustive, so adding a variant fails to compile until it is dispatched,
    /// and `Tier::ALL` is asserted complete against that match below. That is a
    /// real guarantee.
    ///
    /// `rtty_band_plan`, `sstv_band_plan`, `psk_band_plan` and `jtty_band_plan` are appended BY
    /// NAME because no tier reaches them — RTTY, SSTV and the Keyboard Modes
    /// are sections, not tiers. So a plan added for some future section IS
    /// guarded only if somebody adds it here, exactly as the whole list used
    /// to be. Said plainly rather than left to be assumed: the previous
    /// version of this comment claimed one census guarded everything, and it
    /// guarded whatever the list happened to hold.
    fn every_shipped_channel() -> Vec<BandChannel> {
        let mut plans: Vec<Vec<BandChannel>> = crate::dto::Tier::ALL
            .iter()
            .map(|t| band_plan_for(*t))
            .collect();
        plans.push(rtty_band_plan());
        plans.push(sstv_band_plan());
        plans.push(psk_band_plan());
        plans.push(jtty_band_plan());
        plans.push(freedv_band_plan(true));
        plans.push(freedv_band_plan(false));
        plans.into_iter().flatten().collect()
    }

    /// `Tier::ALL` really is every variant — the thing `every_shipped_channel`'s
    /// closure claim rests on. The exhaustive `match` is what fails to compile
    /// when a variant is added without being listed.
    #[test]
    fn tier_all_lists_every_tier() {
        use crate::dto::Tier;
        for t in Tier::ALL {
            #[allow(clippy::match_single_binding)]
            match t {
                Tier::TempoFast
                | Tier::TempoDeep
                | Tier::Ft8
                | Tier::Ft4
                | Tier::Ft2
                | Tier::Fst4
                | Tier::Fst4w
                | Tier::Q65
                | Tier::Msk144
                | Tier::Jt65
                | Tier::Wspr
                | Tier::Js8 => {}
            }
        }
        assert_eq!(
            Tier::ALL.len(),
            12,
            "a tier was added or removed — update Tier::ALL and the match above, \
             then re-check every test that drives every_shipped_channel()"
        );
    }

    #[test]
    fn every_channel_token_canonicalises_to_a_plain_band_label() {
        // Walk every token every plan ships: the canonical form must carry no
        // channel suffix, be non-empty, and — when the channel's dial maps to a
        // band at all — agree with the dial-derived band. This is the census
        // that keeps the presentation-id / band-identity split honest as
        // channels are added.
        for c in every_shipped_channel() {
            let canon = canonical_band(&c.band);
            assert!(!canon.is_empty(), "{}: empty canonical band", c.band);
            assert!(
                !canon.contains('-'),
                "{}: canonical band must carry no channel suffix",
                c.band
            );
            if let Some(by_dial) = band_for_dial(c.dial_mhz) {
                assert_eq!(
                    canon, by_dial,
                    "{} @ {}: canonical band must agree with the dial's band",
                    c.band, c.dial_mhz
                );
            }
        }
    }

    #[test]
    fn no_shipped_channel_reaches_the_interop_wire_as_a_band_it_is_not_on() {
        // ⚠️ THE REACHABILITY HALF of `tempo_net::band_for_interop`'s rule, and
        // the reason that rule is not speculative. The N1MM `<contactinfo>`
        // `band`, the N3FJP `fldBand` and the N3FJP band report all carry a
        // METRE count, and every one of them gets it from `settings.band` — a
        // band-plan channel's own label, canonicalised (`tune_dial`/`pick_band`
        // call `canonical_band` at the state boundary and nothing else touches
        // it). By THREE routes, not one: the band report reads it straight off
        // the snapshot (`snap.radio.band`, which `set_radio` mirrors); the
        // Field Day emitter reads it by way of `FieldDayLog::band`, which
        // `sync_fd_band` keeps equal to it and which stamps every contact; and
        // the STANDING N1MM broadcast reads the `QsoRecord` the cockpit log
        // strips build from that same band. Full census in `band_for_interop`'s
        // own doc.
        //
        // So every label in the census below is one the wire can carry. The
        // centimetre ones are the point: the alpha-strip that used to be the
        // catch-all left 13 cm as "13" and 3 cm as "3" — bare numbers a
        // metres-bucketed field cannot read as anything but metres. Q65 ships
        // 13/9/5/3/1.2 cm channels TODAY (JT65 the first three), so this is a
        // census, not a hypothetical; it fails the moment the rule or a channel
        // moves.
        let mut cm_seen = Vec::new();
        for c in every_shipped_channel() {
            let band = canonical_band(&c.band);
            let wire = tempo_net::band_for_interop(&band);
            match band.strip_suffix("cm") {
                Some(n) => {
                    let n: f64 = n
                        .parse()
                        .unwrap_or_else(|_| panic!("{band}: unparsable cm"));
                    assert_eq!(
                        wire,
                        format!("{}", n / 100.0),
                        "{band} must reach the interop wire in metres"
                    );
                    assert_ne!(
                        wire,
                        n.to_string(),
                        "{band} goes out as the bare number {n}"
                    );
                    cm_seen.push(band);
                }
                // A metre label is already the metre count — strip the unit only.
                None => assert_eq!(
                    wire,
                    band.trim_end_matches(|ch: char| ch.is_alphabetic()),
                    "{band} must reach the interop wire unchanged"
                ),
            }
        }
        cm_seen.sort();
        cm_seen.dedup();
        // Named so a reader can see WHICH microwave channels are in play — and
        // so deleting them all (rather than fixing the wire) cannot quietly turn
        // the loop above into a no-op.
        assert_eq!(
            cm_seen,
            ["1.25cm", "13cm", "23cm", "33cm", "3cm", "6cm", "70cm", "9cm"],
            "the centimetre channels Nexus ships"
        );
    }

    /// The JTTY plan IS JTTY's published dial table, dial for dial, all USB, every band once,
    /// every dial inside its band.
    #[test]
    fn the_jtty_plan_is_the_published_jtty_dial_table() {
        let plan = jtty_band_plan();
        let rows: Vec<(&str, f64, &str)> = plan
            .iter()
            .map(|c| (c.band.as_str(), c.dial_mhz, c.mode.as_str()))
            .collect();
        assert_eq!(
            rows,
            [
                ("160m", 1.838, "USB"),
                ("80m", 3.575, "USB"),
                ("40m", 7.090, "USB"),
                ("30m", 10.140, "USB"),
                ("20m", 14.090, "USB"),
                ("17m", 18.100, "USB"),
                ("15m", 21.090, "USB"),
                ("12m", 24.920, "USB"),
                ("10m", 28.090, "USB"),
                ("6m", 50.160, "USB"),
                ("2m", 144.160, "USB"),
            ]
        );
        for c in &plan {
            assert_eq!(
                band_for_dial(c.dial_mhz),
                Some(c.band.as_str()),
                "{}",
                c.label
            );
            assert!(
                !c.note.is_empty() && c.label.ends_with("· JTTY"),
                "{}",
                c.label
            );
        }
    }

    /// The Keyboard Modes (PSK31) plan against the privilege model — the
    /// Part 97 half of Phase 2. Judged on the EMISSION (dial + ~1 kHz audio,
    /// the PSK31 convention), through the same `tx_allowed` the transmit gate
    /// runs, with `OperatingMode::Keyboard` — the flat section policy variant.
    #[test]
    fn psk_plan_pins_the_watering_holes_and_the_privilege_sweep_catches_them() {
        use crate::privileges::tx_allowed;
        use crate::settings::{LicenseClass, OperatingMode};
        let psk = psk_band_plan();
        // The identity anchors: the frequencies this file's other plans already
        // cite in prose, now pickable.
        let dial = |band: &str| {
            psk.iter()
                .find(|c| c.band == band)
                .map(|c| c.dial_mhz)
                .unwrap_or_else(|| panic!("{band} needs a PSK31 channel"))
        };
        assert_eq!(dial("20m"), 14.070, "THE PSK31 watering hole");
        assert_eq!(
            dial("80m"),
            3.580,
            "PSK31's 80 m home (cited at band_plan's 80 m note)"
        );
        assert_eq!(dial("160m"), 1.838);
        assert_eq!(dial("40m"), 7.070);
        assert_eq!(
            dial("40m-dx"),
            7.040,
            "the US/EU split, the RTTY plan's pattern"
        );
        assert_eq!(
            dial("30m"),
            10.141,
            "the native plan's own '(PSK 10.141)' citation"
        );
        assert_eq!(dial("15m"), 21.070);
        assert_eq!(dial("10m"), 28.120, "cited at band_plan's 10 m note");
        // USB on EVERY band — the PSK31 convention, and the opposite of RTTY's.
        assert!(
            psk.iter().all(|c| c.mode == "USB"),
            "PSK31 channels are USB"
        );
        // The emission (dial + 1 kHz) must be GENERAL-legal on every channel —
        // the same claim the module header makes for the native plan.
        let off = 0.001;
        for c in &psk {
            assert!(
                tx_allowed(
                    LicenseClass::General,
                    c.dial_mhz + off,
                    OperatingMode::Keyboard
                ),
                "{}: a General cannot key the PSK31 emission at {}",
                c.band,
                c.dial_mhz
            );
        }
        // THE SWEEP THE PLAN WARNS ABOUT, exercised: a Technician on 20 m PSK
        // is refused (no 20 m data privilege), and on the two channels inside
        // Technician data privileges (10 m / 6 m) they key legitimately.
        assert!(
            !tx_allowed(
                LicenseClass::Technician,
                dial("20m") + off,
                OperatingMode::Keyboard
            ),
            "a Technician must not key 20 m PSK31"
        );
        assert!(
            !tx_allowed(
                LicenseClass::Technician,
                dial("40m") + off,
                OperatingMode::Keyboard
            ),
            "a Technician must not key 40 m PSK31"
        );
        assert!(
            tx_allowed(
                LicenseClass::Technician,
                dial("10m") + off,
                OperatingMode::Keyboard
            ),
            "10 m 28.120 is inside Technician data privileges"
        );
        assert!(
            tx_allowed(
                LicenseClass::Technician,
                dial("6m") + off,
                OperatingMode::Keyboard
            ),
            "6 m is band-wide data at every class"
        );
        // Keyboard is judged as a DATA emission, not phone: in the 20 m phone
        // segment (no data authorization) even an Extra is refused.
        assert!(!tx_allowed(
            LicenseClass::Extra,
            14.300,
            OperatingMode::Keyboard
        ));
    }

    #[test]
    fn cw_activity_is_inside_the_band_and_off_the_edge() {
        // 20 m CW activity sits above the dead 14.000 edge and inside the CW segment.
        let f = cw_activity_mhz("20m").unwrap();
        assert!(
            f > 14.0 && f < 14.15,
            "20m CW activity {f} should be in the CW segment"
        );
        // Every HF band the picker offers has a CW activity centre.
        for b in [
            "160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m",
        ] {
            assert!(
                cw_activity_mhz(b).is_some(),
                "{b} needs a CW activity frequency"
            );
        }
        assert!(cw_activity_mhz("bogus").is_none());
    }

    #[test]
    fn plan_is_nonempty_and_well_formed() {
        let plan = band_plan();
        assert!(plan.len() >= 14, "expect HF + VHF/UHF channels");
        for c in &plan {
            assert!(
                c.dial_mhz > 1.0 && c.dial_mhz < 1400.0, // 23 cm tops the plan (1296)
                "{} dial sane",
                c.band
            );
            assert!(c.mode == "USB" || c.mode == "FM", "{} mode USB/FM", c.band);
            assert!(matches!(c.group.as_str(), "HF" | "VHF" | "UHF"));
        }
    }

    /// ⚠️ "EVERY DIGITAL-TIER CHANNEL COMMANDS USB" IS TRUE OF THE WSJT-X TIERS
    /// AND FALSE OF THE TEMPO ONES — pinned because the Satellites section's log
    /// strip folds the COMMANDED SIDEBAND into the record's ADIF mode
    /// (`adifModeFromStation`), and the CHANGELOG plus docs/guide/satellites.md
    /// describe what that produces. On a WSJT-X tier it is `SSB`; on the three
    /// FM simplex channels this plan ships it is `FM`. Both name an analogue
    /// voice mode for a data-mode contact — one defect — but a doc that says
    /// only "it records SSB" is wrong for a third of the Tempo VHF/UHF plan.
    #[test]
    fn the_tempo_plan_ships_fm_channels_and_the_wsjtx_tiers_do_not() {
        use crate::dto::Tier;
        let fm: Vec<&str> = band_plan()
            .iter()
            .filter(|c| c.mode == "FM")
            .map(|c| canonical_band(&c.band))
            .map(|b| match b.as_str() {
                "2m" => "2m",
                "1.25m" => "1.25m",
                "70cm" => "70cm",
                other => panic!("a new FM channel on {other} — check the guide's wording"),
            })
            .collect();
        assert_eq!(
            fm,
            ["2m", "1.25m", "70cm"],
            "the FM simplex channels the mode-fold docs name"
        );
        for tier in [
            Tier::Ft8,
            Tier::Ft4,
            Tier::Q65,
            Tier::Jt65,
            Tier::Msk144,
            Tier::Fst4,
            Tier::Fst4w,
            Tier::Wspr,
        ] {
            for c in band_plan_for(tier) {
                assert_eq!(
                    c.mode, "USB",
                    "{tier:?} {} commands {} — the SSB claim needs revisiting",
                    c.band, c.mode
                );
            }
        }
    }

    #[test]
    fn known_dials_round_trip_to_channels() {
        assert_eq!(channel_for_dial(14.0905).unwrap().band, "20m");
        assert_eq!(channel_for_dial(50.3450).unwrap().band, "6m");
        assert_eq!(channel_for_dial(145.5600).unwrap().mode, "FM");
        assert!(
            channel_for_dial(14.074).is_none(),
            "FT8 dial is not a Tempo-native channel"
        );
    }

    #[test]
    fn tier_aware_plan_uses_standard_ft8_ft4_dials() {
        use crate::dto::Tier;
        // FT8 tier → the standard 14.074 watering hole (where the FT8 world calls).
        let ft8_20 = band_plan_for(Tier::Ft8)
            .into_iter()
            .find(|c| c.band == "20m")
            .unwrap();
        assert!((ft8_20.dial_mhz - 14.074).abs() < 1e-9, "FT8 20m = 14.074");
        // FT4 tier → 14.080.
        let ft4_20 = band_plan_for(Tier::Ft4)
            .into_iter()
            .find(|c| c.band == "20m")
            .unwrap();
        assert!((ft4_20.dial_mhz - 14.080).abs() < 1e-9, "FT4 20m = 14.080");
        // FT1/DX1 keep the native off-cluster plan (must avoid mutual QRM).
        let ft1_20 = band_plan_for(Tier::TempoFast)
            .into_iter()
            .find(|c| c.band == "20m")
            .unwrap();
        assert!(
            (ft1_20.dial_mhz - 14.0905).abs() < 1e-9,
            "FT1 20m stays native .0905"
        );
        // The full standard set is present (13 + 4 m + 23 cm for the IC-9700 class).
        assert_eq!(ft8_band_plan().len(), 15);
        assert!(ft8_band_plan().iter().all(|c| c.mode == "USB"));
    }

    #[test]
    fn rtty_and_sstv_plans_pin_the_standard_watering_holes() {
        // RTTY: classic activity windows, LSB convention (mark = higher RF).
        let rtty = rtty_band_plan();
        let r20 = rtty.iter().find(|c| c.band == "20m").unwrap();
        assert!(
            (r20.dial_mhz - 14.083).abs() < 1e-9,
            "20m RTTY in the .080–.090 window"
        );
        assert!(
            rtty.iter().all(|c| c.mode == "LSB"),
            "RTTY channels are LSB"
        );
        // 40 m runs 7.080+ in the US but 7.040–7.047 in IARU R1 / DX — both
        // watering holes must be offered (three-persona rule: DX chasers too).
        assert!(
            rtty.iter()
                .any(|c| c.band == "40m" && (c.dial_mhz - 7.080).abs() < 1e-9),
            "40m US RTTY at 7.080"
        );
        assert!(
            rtty.iter()
                .any(|c| c.band == "40m-dx" && (c.dial_mhz - 7.045).abs() < 1e-9),
            "40m EU/DX RTTY at 7.045"
        );
        // SSTV: 14.230 is THE calling frequency; the ISS downlink must be present
        // (ARISS events are the biggest SSTV driver) and FM.
        let sstv = sstv_band_plan();
        let s20 = sstv.iter().find(|c| c.band == "20m").unwrap();
        assert!((s20.dial_mhz - 14.230).abs() < 1e-9, "20m SSTV = 14.230");
        let iss = sstv.iter().find(|c| c.band == "2m").unwrap();
        assert!(
            (iss.dial_mhz - 145.800).abs() < 1e-9,
            "ISS downlink 145.800"
        );
        assert_eq!(iss.mode, "FM");
        // 80 m SSTV splits US/EU: 3.845 NA and 3.730 EU — both entries, both LSB.
        let s80 = sstv.iter().find(|c| c.band == "80m").unwrap();
        assert!((s80.dial_mhz - 3.845).abs() < 1e-9, "80m US SSTV = 3.845");
        let s80eu = sstv.iter().find(|c| c.band == "80m-eu").unwrap();
        assert!((s80eu.dial_mhz - 3.730).abs() < 1e-9, "80m EU SSTV = 3.730");
        assert_eq!(s80.mode, "LSB");
        assert_eq!(s80eu.mode, "LSB");
        // ⚠️ The 20 m OVERFLOW frequencies are pickable channels, not a note. A field
        // report came from 14.236 — an operator on a real watering hole that existed
        // nowhere in the app, so nothing on screen could name where they were.
        for mhz in [14.233_f64, 14.236] {
            assert!(
                sstv.iter().any(|c| (c.dial_mhz - mhz).abs() < 1e-9),
                "20m SSTV overflow {mhz} must be its own channel"
            );
        }
        // 40 m splits US/EU exactly like 80 m does.
        assert!(
            sstv.iter()
                .any(|c| c.band == "40m-eu" && (c.dial_mhz - 7.165).abs() < 1e-9),
            "40m EU SSTV at 7.165"
        );
        // Every HF band an operator might be sitting on has an SSTV channel, so the
        // view can always name the frequency for the band they are on.
        for band in [
            "160m", "80m", "40m", "20m", "17m", "15m", "12m", "10m", "6m", "2m",
        ] {
            assert!(
                sstv.iter().any(|c| c.band.starts_with(band)),
                "{band} needs an SSTV calling frequency"
            );
        }
    }

    /// FreeDV's channels, by value: the frequencies FreeDV's own app lists as where FreeDV is
    /// (FreeDV 3's default reporting-frequency list, read as data), every one USB. 14.236 is
    /// FreeDV's 20 m centre, which the app once knew only as an SSTV overflow.
    #[test]
    fn freedv_channels_are_freedvs_own_list_all_on_usb() {
        let got = |us: bool| -> Vec<(String, f64, String)> {
            freedv_band_plan(us)
                .into_iter()
                .map(|c| (c.band, c.dial_mhz, c.mode))
                .collect()
        };
        let row = |b: &str, f: f64, m: &str| (b.to_string(), f, m.to_string());
        let world = vec![
            row("160m", 1.867, "USB"),
            row("80m", 3.622, "USB"),
            row("80m-2", 3.640, "USB"),
            row("80m-3", 3.690, "USB"),
            row("80m-4", 3.694, "USB"),
            row("80m-5", 3.800, "USB"),
            row("60m", 5.4035, "USB"),
            row("60m-2", 5.3685, "USB"),
            row("40m", 7.174, "USB"),
            row("40m-2", 7.194, "USB"),
            row("20m", 14.236, "USB"),
            row("20m-2", 14.240, "USB"),
            row("17m", 18.118, "USB"),
            row("15m", 21.313, "USB"),
            row("12m", 24.933, "USB"),
            row("10m", 28.330, "USB"),
            row("10m-2", 28.720, "USB"),
        ];
        assert_eq!(got(false), world, "a station outside the US");
        // 5.3685 is no US channel (the US has four 60 m channels and the 5351.5-5366.5 segment;
        // 5368.5 is in neither), so a US station is not offered it. 5.4035 is the US channel
        // centred on 5405.0 kHz.
        let us: Vec<_> = world.into_iter().filter(|r| r.0 != "60m-2").collect();
        assert_eq!(got(true), us, "a US station");
    }

    /// Every US FreeDV channel is one an Extra may key from FreeDV as PHONE (FreeDV is phone, 47 CFR
    /// 97.3(c)(5)), asked of the engine's own answer to a program's key with the Phone screen set
    /// to USB. A General is refused by the same gate on the 80 m channels and on 7.174; their notes
    /// say so, and on no other channel.
    #[test]
    fn freedv_channels_sit_in_phone_privileges() {
        use crate::settings::{LicenseClass, OperatingMode, Settings};
        let may = |class: LicenseClass, c: &BandChannel| {
            let mut e = crate::engine::Engine::with_settings(Settings {
                operating_mode: OperatingMode::Phone,
                band: band_for_dial(c.dial_mhz).unwrap().into(),
                dial_mhz: c.dial_mhz,
                sideband: c.mode.clone(),
                cat_broker_ptt: true,
                license_class: class,
                ..Settings::default()
            });
            e.set_tx_enabled(true);
            e.request_sideband_override(Some(&c.mode));
            e.program_may_key()
        };
        for c in freedv_band_plan(true) {
            assert!(
                may(LicenseClass::Extra, &c),
                "{}: an Extra cannot key FreeDV",
                c.band
            );
            let general = may(LicenseClass::General, &c);
            let not_general = c.band.starts_with("80m") || c.dial_mhz == 7.174;
            assert_eq!(
                general, !not_general,
                "{}: General at {}",
                c.band, c.dial_mhz
            );
            assert_eq!(
                c.note.contains("Extra class only") || c.note.contains("not for a US General"),
                not_general,
                "{}: the note names a channel a General cannot key: {}",
                c.band,
                c.note
            );
        }
    }

    /// FreeDV's list is the same all over the world, and the amateur bands are not. Each channel's
    /// signal (0.8 to 2.3 kHz above the dial) is held against the amateur allocation of the three
    /// regions (ITU Radio Regulations Article 5, as the IARU's "Amateur and Amateur-Satellite
    /// Service Spectrum" of January 2020 prints it), and one outside it names the region.
    #[test]
    fn freedv_channels_outside_a_regions_band_say_so() {
        // Band, then Region 1, 2 and 3 in kHz.
        let same = |lo: f64, hi: f64| [(lo, hi); 3];
        let bands = [
            (
                "160m",
                [(1810.0, 1850.0), (1800.0, 2000.0), (1800.0, 2000.0)],
            ),
            (
                "80m",
                [(3500.0, 3800.0), (3500.0, 4000.0), (3500.0, 3900.0)],
            ),
            ("60m", same(5351.5, 5366.5)),
            (
                "40m",
                [(7000.0, 7200.0), (7000.0, 7300.0), (7000.0, 7200.0)],
            ),
            ("20m", same(14000.0, 14350.0)),
            ("17m", same(18068.0, 18168.0)),
            ("15m", same(21000.0, 21450.0)),
            ("12m", same(24890.0, 24990.0)),
            ("10m", same(28000.0, 29700.0)),
        ];
        let mut outside = Vec::new();
        for c in freedv_band_plan(false) {
            let name = c.band.split('-').next().unwrap();
            let (_, regions) = bands.iter().find(|(b, _)| *b == name).expect("a band");
            let khz = c.dial_mhz * 1000.0;
            let out: Vec<usize> = (1..=3)
                .filter(|r| {
                    let (lo, hi) = regions[r - 1];
                    khz + 0.8 < lo || khz + 2.3 > hi
                })
                .collect();
            let says = match out.as_slice() {
                [] => !c.note.contains("Region") && !c.note.contains("worldwide"),
                [1] => c.note.contains("Europe, Africa") && c.note.contains("Region 1"),
                _ => c.note.contains("above the worldwide 60 m band"),
            };
            assert!(says, "{} is outside {out:?}: {}", c.dial_mhz, c.note);
            // What the band menu goes by, in a country it has no table of: a channel outside a region is
            // never plainly allowed there.
            let at = |continent| CallLocation {
                entity: "",
                continent,
                cq_zone: None,
            };
            for (region, continent) in [(1, "EU"), (1, "AF"), (2, "NA"), (2, "SA"), (3, "OC")] {
                let there = freedv_channel_there(c.dial_mhz, Some(at(continent)));
                if out.contains(&region) {
                    assert_ne!(there, FreedvChannelThere::Inside, "{}", c.dial_mhz);
                }
                let locked = c.dial_mhz == 3.800 && region == 1;
                assert_eq!(there == FreedvChannelThere::Outside, locked);
            }
            // Asia is in two regions.
            for place in [Some(at("AS")), None] {
                let there = freedv_channel_there(c.dial_mhz, place);
                assert_ne!(there, FreedvChannelThere::Outside);
                if !out.is_empty() {
                    assert_ne!(there, FreedvChannelThere::Inside, "{}", c.dial_mhz);
                }
            }
            if !out.is_empty() {
                outside.push((c.dial_mhz, out));
            }
        }
        assert_eq!(
            outside,
            [
                (1.867, vec![1]),
                (3.800, vec![1]),
                (5.4035, vec![1, 2, 3]),
                (5.3685, vec![1, 2, 3]),
            ]
        );
    }

    /// 14.236 stays an SSTV channel (images are sent there), and its note says it is FreeDV's
    /// 20 m centre, so an operator picking it to send an image knows whose frequency it is.
    #[test]
    fn the_sstv_overflow_on_14_236_names_freedvs_centre() {
        let alt2 = sstv_band_plan()
            .into_iter()
            .find(|c| (c.dial_mhz - 14.236).abs() < 1e-9)
            .expect("14.236 stays an SSTV channel");
        assert!(alt2.note.contains("FreeDV"), "{}", alt2.note);
    }

    /// The ISS's 70 cm SSTV downlink is pickable (field report, 2026-11: a UK operator looking
    /// for 437.550 during the October 2026 RS0ISS event found no 70 cm row). ARISS lists
    /// "SSTV Downlink 437.550 MHz with Robot36" among its frequencies in use, and the
    /// 22–26 October 2026 event ran there from the Service Module. FM, like 145.800, and
    /// recognised as a downlink by the one predicate the screen-open tune and the engine read.
    #[test]
    fn the_iss_70cm_sstv_downlink_is_a_channel() {
        let iss70 = sstv_band_plan()
            .into_iter()
            .find(|c| (c.dial_mhz - 437.550).abs() < 1e-9)
            .expect("437.550 is the ISS's 70 cm SSTV downlink");
        assert_eq!(iss70.mode, "FM");
        assert_eq!(iss70.group, "UHF");
        assert_eq!(canonical_band(&iss70.band), "70cm");
        // NOT the bare "70cm" id: the SSTV screen's open-tune takes a band's bare row as that
        // band's SSTV frequency, and a downlink must never be where opening the screen tunes.
        assert_ne!(iss70.band, "70cm");
        // The note is the in-app hint: it must say the dial is not enough on 70 cm.
        assert!(iss70.note.contains("Doppler"), "{}", iss70.note);
        assert!(is_iss_sstv_downlink(437.550));
        assert!(is_iss_sstv_downlink(145.800));
        assert!(
            !is_iss_sstv_downlink(144.500),
            "the calling channel is not a downlink"
        );
        assert!(
            !is_iss_sstv_downlink(437.800),
            "the crossband repeater is not this row"
        );
    }
}

#[cfg(test)]
mod wsjtx_parity_tests {
    use super::*;
    use crate::dto::Tier;

    /// Anchors taken from WSJT-X's own table. These are not round numbers a typo
    /// would land on by accident, and two of them (WSPR 20 m / 30 m) also appear
    /// as literals in WSJT-X's own source (mainwindow.cpp's wsprFreq), so they
    /// are independently checkable.
    #[test]
    fn per_mode_frequencies_match_wsjtx() {
        let f = |t: Tier, band: &str| -> Option<f64> {
            band_plan_for(t)
                .into_iter()
                .find(|c| c.band == band)
                .map(|c| c.dial_mhz)
        };
        // The two production modes, unchanged.
        assert_eq!(f(Tier::Ft8, "20m"), Some(14.074));
        assert_eq!(f(Tier::Ft4, "20m"), Some(14.080));
        // WSPR is NOT on the FT8 frequency — this is the pair that would have
        // silently pointed a WSPR session at an FT8 watering hole.
        assert_eq!(f(Tier::Wspr, "20m"), Some(14.0956));
        assert_eq!(f(Tier::Wspr, "30m"), Some(10.1387));
        // JT65 sits 2 kHz above FT8 on 20 m.
        assert_eq!(f(Tier::Jt65, "20m"), Some(14.076));
        // Q65 and MSK144 are VHF+ modes.
        assert_eq!(f(Tier::Q65, "2m"), Some(144.116));
        assert_eq!(f(Tier::Msk144, "6m"), Some(50.260));
        assert_eq!(f(Tier::Msk144, "2m"), Some(144.150));
        // FST4/FST4W live at the bottom of the spectrum.
        assert_eq!(f(Tier::Fst4, "630m"), Some(0.4742));
        assert_eq!(f(Tier::Fst4w, "2200m"), Some(0.136));
        // ⚠️ FT2's anchors come from DECODIUM, not WSJT-X, which has no FT2 rows
        // at all — `models/FrequencyList.cpp` in the decodium3 tree. The
        // consistent "few kHz above the FT8 hole" placement is what makes a
        // transposed digit visible: 14.084 against FT8's 14.074, and 144.177
        // against 144.174.
        assert_eq!(f(Tier::Ft2, "20m"), Some(14.084));
        assert_eq!(f(Tier::Ft2, "2m"), Some(144.177));
        assert_eq!(f(Tier::Ft2, "6m"), Some(50.316));
    }

    /// MSK144 offers 50.280, the European 6 m meteor-scatter frequency, beside
    /// WSJT-X's own 50.260 and 50.380 — and adding it moves no default: the first
    /// 6 m row (the one a 6 m band pick and a fall-back QSY land on) is still 50.260.
    #[test]
    fn msk144_offers_the_european_6m_frequency_without_moving_the_default() {
        let six: Vec<f64> = band_plan_for(Tier::Msk144)
            .into_iter()
            .filter(|c| canonical_band(&c.band) == "6m")
            .map(|c| c.dial_mhz)
            .collect();
        assert_eq!(six, vec![50.260, 50.280, 50.380]);
        let plan = band_plan_for(Tier::Msk144);
        assert_eq!(plan.first().map(|c| c.dial_mhz), Some(50.260));
        assert_eq!(
            plan.iter().find(|c| c.band == "6m").map(|c| c.dial_mhz),
            Some(50.260)
        );
        // Every row's band id is unique, so a band pick reaches each one.
        let mut ids: Vec<_> = plan.iter().map(|c| c.band.clone()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), plan.len());
    }

    /// FT2 is a general-purpose slotted tier, not a specialty one — its plan spans
    /// HF through the microwave bands, and it is a SUPERSET of FT8's band coverage.
    ///
    /// That superset is not trivia: `Engine::set_tier` treats FT8/FT4/FT2 as the
    /// family that STAYS ON BAND when the plan has no row for the current band, and
    /// that is only the right call while a miss really does mean an exotic band.
    #[test]
    fn ft2_covers_every_band_ft8_does() {
        let ft2 = ft2_band_plan();
        for c in ft8_band_plan() {
            assert!(
                ft2.iter().any(|f| f.band == c.band),
                "FT2's plan is missing {} — Engine::set_tier's stay-on-miss rule \
                 assumes FT2 covers at least what FT8 does",
                c.band
            );
        }
        assert_eq!(ft2.len(), 16, "16 Modes::FT2 rows ship in Decodium's table");
        // Every row is USB, as every Decodium FT2 row is a suppressed-carrier dial.
        assert!(ft2.iter().all(|c| c.mode == "USB"));
        // Both region-restricted rows must keep the caveat an operator reads
        // BEFORE keying: 4 m is IARU R1 only (no US allocation) and 222 MHz is R2
        // only. A flat note here would be the app giving wrong licensing advice.
        for band in ["4m", "1.25m"] {
            let c = ft2.iter().find(|c| c.band == band).unwrap();
            assert!(
                c.note.contains("Region"),
                "{band} FT2 must name its IARU region restriction, got {:?}",
                c.note
            );
        }
    }

    /// JS8Call 3.0.3's default frequency table (`JS8_Main/FrequencyList.cpp:30-43`, transcribed
    /// as a fact — NOTICE credits it): the "works unconfigured" watering holes. Every row is
    /// USB (JS8 is an audio-passband mode like FT8), 20 m is 14.078, and the plan spans
    /// 160 m–2 m so `stay_on_miss` is the right band-change policy for it. 3.x moved 160 m up
    /// to 1.8435 MHz and added 60 m at 5.363 MHz; the rest are the 2.3 table's.
    #[test]
    fn js8_band_plan_is_js8calls_default_table() {
        let plan = js8_band_plan();
        let dials: Vec<(String, f64)> = plan.iter().map(|c| (c.band.clone(), c.dial_mhz)).collect();
        assert_eq!(
            dials,
            vec![
                ("160m".to_string(), 1.8435),
                ("80m".to_string(), 3.578),
                ("60m".to_string(), 5.363),
                ("40m".to_string(), 7.078),
                ("30m".to_string(), 10.130),
                ("20m".to_string(), 14.078),
                ("17m".to_string(), 18.104),
                ("15m".to_string(), 21.078),
                ("12m".to_string(), 24.922),
                ("10m".to_string(), 28.078),
                ("6m".to_string(), 50.318),
                ("2m".to_string(), 144.178),
            ]
        );
        assert!(plan
            .iter()
            .all(|c| c.mode == "USB" && c.tx && c.label.ends_with("· JS8")));
        assert!(plan.iter().take(10).all(|c| c.group == "HF"));
        assert!(plan.iter().skip(10).all(|c| c.group == "VHF"));
        assert_eq!(band_plan_for(crate::dto::Tier::Js8), plan);
        let note = |band: &str| plan.iter().find(|c| c.band == band).unwrap().note.clone();
        // 30 m: 10.130 sits BELOW the WSPR guard band 10.1399–10.14032 MHz that JS8Call
        // itself refuses to transmit in; the note must say so.
        assert!(note("30m").contains("WSPR"));
        // 60 m is channelised and differs by country: the note must say so, as FT2's does.
        assert!(note("60m").contains("channelized"), "{}", note("60m"));
    }

    /// The operator's own JS8 list replaces JS8Call's table: in its own order (the first row of a
    /// band is the one entering JS8 tunes), band and group from the dial, the description in the
    /// label and the note (at most 80 characters), USB. No list is JS8Call's table; a row with no
    /// usable dial is left out.
    #[test]
    fn js8_plan_from_reads_the_operators_own_list() {
        use crate::settings::Js8Freq;
        assert_eq!(js8_plan_from(None), js8_band_plan());
        let own = vec![
            Js8Freq {
                mhz: 7.095,
                description: " Net ".into(),
            },
            Js8Freq {
                mhz: 7.078,
                description: String::new(),
            },
            Js8Freq {
                mhz: f64::NAN,
                description: "bad".into(),
            },
            Js8Freq {
                mhz: 144.178,
                description: "x".repeat(200),
            },
            Js8Freq {
                mhz: 5.0,
                description: String::new(),
            },
        ];
        let plan = js8_plan_from(Some(&own));
        let rows: Vec<(&str, &str, f64, &str)> = plan
            .iter()
            .map(|c| {
                (
                    c.band.as_str(),
                    c.group.as_str(),
                    c.dial_mhz,
                    c.mode.as_str(),
                )
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                ("40m", "HF", 7.095, "USB"),
                ("40m", "HF", 7.078, "USB"),
                ("2m", "VHF", 144.178, "USB"),
                ("", "HF", 5.0, "USB"),
            ]
        );
        assert_eq!(plan[0].label, "40 m · JS8 · Net");
        assert!(plan[0].note.starts_with("Net (your own JS8 frequency"));
        assert_eq!(plan[1].label, "40 m · JS8");
        assert_eq!(plan[2].label, format!("2 m · JS8 · {}", "x".repeat(80)));
        assert_eq!(plan[3].label, "JS8");
        assert!(plan.iter().all(|c| c.tx));
        assert!(
            js8_plan_from(Some(&[])).is_empty(),
            "an empty own list stays empty"
        );
    }

    /// The regression this whole change exists to prevent: every new tier used to
    /// return ft8_band_plan(). If a future tier is added to Tier and forgotten in
    /// band_plan_for, the match is non-exhaustive and will not compile — but a
    /// lazy `_ => ft8_band_plan()` arm would compile and silently recreate the
    /// bug, so assert the distinctness directly.
    #[test]
    fn no_mode_silently_reuses_the_ft8_plan() {
        let ft8 = ft8_band_plan();
        for t in [
            Tier::Q65,
            Tier::Msk144,
            Tier::Ft2,
            Tier::Fst4,
            Tier::Fst4w,
            Tier::Jt65,
            Tier::Wspr,
        ] {
            let p = band_plan_for(t);
            assert!(!p.is_empty(), "{t:?} has an empty band plan");
            let same = p.len() == ft8.len()
                && p.iter()
                    .zip(ft8.iter())
                    .all(|(a, b)| a.dial_mhz == b.dial_mhz);
            assert!(!same, "{t:?} is still returning the FT8 band plan");
        }
    }

    /// MSK144 and Q65 are VHF+ modes. A stray HF entry would put the rig on a
    /// band where the mode simply is not used.
    #[test]
    fn vhf_only_modes_carry_no_hf_channels() {
        for t in [Tier::Msk144, Tier::Q65] {
            for c in band_plan_for(t) {
                assert!(
                    c.dial_mhz > 30.0,
                    "{t:?} has an HF channel at {} MHz ({})",
                    c.dial_mhz,
                    c.band
                );
            }
        }
    }

    /// FST4 is the converse: LF/MF, nothing above 160 m (WSJT-X's own FST4 rows are 136.0,
    /// 474.2 and 1839.0 kHz). FST4W is not: see `fst4w_is_wsjtx_own_table`.
    #[test]
    fn fst4_is_lf_mf_only() {
        for t in [Tier::Fst4] {
            for c in band_plan_for(t) {
                assert!(
                    c.dial_mhz < 2.0,
                    "{t:?} has a channel at {} MHz ({}) above the MF range",
                    c.dial_mhz,
                    c.band
                );
            }
        }
    }

    /// #184: FST4W carries WSJT-X's whole FST4W table, row for row (models/FrequencyList.cpp,
    /// `Modes::FST4W` rows; see `fst4w_band_plan`). It held only 2200 m, 630 m and 160 m.
    #[test]
    fn fst4w_is_wsjtx_own_table() {
        let got: Vec<(String, f64)> = band_plan_for(Tier::Fst4w)
            .into_iter()
            .map(|c| (c.band, c.dial_mhz))
            .collect();
        let want: Vec<(String, f64)> = [
            ("2200m", 0.136),
            ("630m", 0.4742),
            ("160m", 1.8368),
            ("80m", 3.5686),
            ("40m", 7.0386),
            ("30m", 10.1387),
            ("20m", 14.0956),
            ("17m", 18.1046),
            ("15m", 21.0946),
            ("12m", 24.9246),
            ("10m", 28.1246),
            ("6m", 50.293),
            ("4m", 70.091),
            ("2m", 144.489),
        ]
        .iter()
        .map(|(b, f)| (b.to_string(), *f))
        .collect();
        assert_eq!(got.len(), want.len(), "{got:?}");
        for ((gb, gf), (wb, wf)) in got.iter().zip(&want) {
            assert_eq!(gb, wb);
            assert!((gf - wf).abs() < 1e-9, "{gb}: {gf} != {wf}");
            assert_eq!(band_for_dial(*gf), Some(wb.as_str()), "{wf} MHz is on {wb}");
        }
        // The licence gate still judges every row: a listed channel is not a permission.
        use crate::privileges::tx_allowed;
        use crate::settings::{LicenseClass, OperatingMode};
        assert!(!tx_allowed(
            LicenseClass::Technician,
            14.0956 + 0.0015,
            OperatingMode::Digital
        ));
        assert!(tx_allowed(
            LicenseClass::General,
            14.0956 + 0.0015,
            OperatingMode::Digital
        ));
        assert!(
            !tx_allowed(LicenseClass::Extra, 70.091 + 0.0015, OperatingMode::Digital),
            "no US 4 m"
        );
    }
}
