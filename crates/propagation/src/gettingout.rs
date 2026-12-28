//! "Am I getting out?" — who is hearing the operator *right now*, from PSK
//! Reporter (and RBN) reception reports where the operator is the TX side. This
//! is pure OBSERVED truth (not a model): the strongest, most reassuring live
//! signal a station can get — "12 stations hear you, furthest 6,400 km NE."

use std::collections::{BTreeMap, HashMap};

use serde::Serialize;

use crate::geo::{bearing_deg, compass_octant, haversine_km, maidenhead_to_latlon};
use crate::model::{PathSpot, Side};

/// One receiver who decoded the operator.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeardMe {
    pub call: String,
    pub grid: Option<String>,
    pub band: String,
    /// The SNR they reported decoding ME at (dB), if known.
    pub snr: Option<i32>,
    pub bearing_deg: f32,
    pub km: u32,
    pub octant: String,
    pub age_secs: i64,
}

/// One receiver's newest report of the operator on one band in one mode: what a decode row or a
/// roster row of that station, on that band and in that mode, may be marked with.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeardMeOn {
    pub call: String,
    pub band: String,
    pub mode: String,
    /// When the report reached Nexus (Unix secs), not when they heard the operator: the feed is
    /// stamped as it comes in, often a minute or more after the transmission.
    pub time: i64,
    /// The SNR they reported decoding the operator at (dB), if known.
    pub snr: Option<i32>,
}

/// The "getting out" summary: who hears the operator + how far.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GettingOut {
    /// Distinct receivers who heard the operator in the window.
    pub count: u32,
    /// Furthest reception (km).
    pub max_km: u32,
    /// Per-receiver reports, most-distant first.
    pub reports: Vec<HeardMe>,
    /// The same reports kept apart by band and mode, the newest of each, by callsign. `reports`
    /// holds one per receiver, so a station that heard the operator on 20 m and then on 40 m has
    /// lost its 20 m report there. A report that names no mode is left out: it cannot say which
    /// rows it speaks for.
    pub marks: Vec<HeardMeOn>,
}

/// Build the report from a window of spots (the live PSK Reporter / RBN firehose).
/// Keeps the most-recent report per receiver; sorts most-distant first.
///
/// `since` (Unix secs) is the operator's "Start fresh" time: a report received before it
/// is left out of everything here (count, furthest, the per-receiver list), so an antenna
/// change can be judged on what was heard after it. Nothing is dropped from the buffer.
pub fn getting_out(
    me_call: &str,
    me_grid: &str,
    spots: &[PathSpot],
    now: i64,
    since: Option<i64>,
) -> GettingOut {
    let me = maidenhead_to_latlon(me_grid);
    let mut best: HashMap<String, HeardMe> = HashMap::new();
    let mut newest: BTreeMap<(String, String, String), HeardMeOn> = BTreeMap::new();

    for s in spots {
        // HeardMe = a spot where the operator transmitted and `far` received them.
        if s.side(me_call) != Side::HeardMe {
            continue;
        }
        if since.is_some_and(|t| s.time < t) {
            continue;
        }
        let Some(call) = s.far_call(me_call) else {
            continue;
        };
        // As the station signs: the live feed writes the slash as a dot, and no callsign has a dot.
        let call = call.to_uppercase().replace('.', "/");
        if let Some(mode) = s.mode.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
            let on = HeardMeOn {
                call: call.clone(),
                band: s.band.label().to_string(),
                mode: mode.to_uppercase(),
                time: s.time,
                snr: s.snr.map(|x| x.round() as i32),
            };
            newest
                .entry((on.call.clone(), on.band.clone(), on.mode.clone()))
                .and_modify(|e| {
                    if on.time > e.time {
                        *e = on.clone();
                    }
                })
                .or_insert(on);
        }
        let grid = s.far_grid(me_call).map(|g| g.to_string());
        let (bearing, km) = match (me, grid.as_deref().and_then(maidenhead_to_latlon)) {
            (Some(m), Some(f)) => (bearing_deg(m, f) as f32, haversine_km(m, f).round() as u32),
            _ => (0.0, 0),
        };
        let rep = HeardMe {
            call: call.clone(),
            grid,
            band: s.band.label().to_string(),
            snr: s.snr.map(|x| x.round() as i32),
            bearing_deg: bearing,
            km,
            octant: compass_octant(bearing as f64).to_string(),
            age_secs: (now - s.time).max(0),
        };
        best.entry(call)
            .and_modify(|e| {
                if rep.age_secs < e.age_secs {
                    *e = rep.clone();
                }
            })
            .or_insert(rep);
    }

    let mut reports: Vec<HeardMe> = best.into_values().collect();
    reports.sort_by(|a, b| b.km.cmp(&a.km));
    let max_km = reports.iter().map(|r| r.km).max().unwrap_or(0);
    GettingOut {
        count: reports.len() as u32,
        max_km,
        reports,
        marks: newest.into_values().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Band;

    const NOW: i64 = 1_700_000_000;

    fn heard_me(rx: &str, rxg: &str, secs_ago: i64) -> PathSpot {
        PathSpot {
            time: NOW - secs_ago,
            tx_call: "KD9TAW".to_string(), // operator transmitted...
            tx_grid: Some("EN52".to_string()),
            rx_call: rx.to_string(), // ...and rx heard them
            rx_grid: Some(rxg.to_string()),
            band: Band::B20,
            mode: Some("FT8".to_string()),
            snr: Some(-14.0),
            freq_mhz: None,
        }
    }

    #[test]
    fn collects_receivers_furthest_first_and_dedups() {
        let spots = vec![
            heard_me("DL1AA", "JN58", 60),  // Munich ~7000 km
            heard_me("VK3AA", "QF22", 120), // Australia ~16000 km (furthest)
            heard_me("DL1AA", "JN58", 30),  // same DL — newer, should dedup
            // A spot where I'm the RECEIVER (I heard them) must be ignored here.
            PathSpot {
                time: NOW - 10,
                tx_call: "W1AW".to_string(),
                tx_grid: Some("FN31".to_string()),
                rx_call: "KD9TAW".to_string(),
                rx_grid: Some("EN52".to_string()),
                band: Band::B20,
                mode: Some("FT8".to_string()),
                snr: Some(-5.0),
                freq_mhz: None,
            },
        ];
        let go = getting_out("KD9TAW", "EN52", &spots, NOW, None);
        assert_eq!(go.count, 2, "two distinct receivers (DL deduped)");
        assert_eq!(go.reports[0].call, "VK3AA", "furthest first");
        assert!(go.reports[0].km > go.reports[1].km);
        // The deduped DL report keeps the NEWER (30 s) one.
        let dl = go.reports.iter().find(|r| r.call == "DL1AA").unwrap();
        assert_eq!(dl.age_secs, 30);
        assert!(go.max_km > 10_000);
    }

    #[test]
    fn empty_when_nobody_heard_me() {
        let go = getting_out("KD9TAW", "EN52", &[], NOW, None);
        assert_eq!(go.count, 0);
        assert_eq!(go.max_km, 0);
        assert!(go.reports.is_empty());
    }

    #[test]
    fn start_fresh_leaves_out_reports_before_the_start_time() {
        let spots = vec![
            heard_me("VK3AA", "QF22", 600), // furthest, but before the start
            heard_me("DL1AA", "JN58", 500), // before the start...
            heard_me("DL1AA", "JN58", 100), // ...and again after it
            heard_me("W1AW", "FN31", 50),
        ];
        let since = NOW - 300;
        let go = getting_out("KD9TAW", "EN52", &spots, NOW, Some(since));
        let calls: Vec<&str> = go.reports.iter().map(|r| r.call.as_str()).collect();
        assert_eq!(
            calls,
            ["DL1AA", "W1AW"],
            "only receivers heard at or after the start"
        );
        assert_eq!(go.count, 2);
        let dl = go.reports.iter().find(|r| r.call == "DL1AA").unwrap();
        assert_eq!(
            dl.age_secs, 100,
            "the after-start report, never the earlier one"
        );
        assert_eq!(
            go.max_km, dl.km,
            "furthest is DL now that VK is before the start"
        );
        // A report AT the start time counts.
        let at = getting_out(
            "KD9TAW",
            "EN52",
            &[heard_me("W1AW", "FN31", 300)],
            NOW,
            Some(since),
        );
        assert_eq!(at.count, 1);
        // "Show all" (no start time) brings everything back.
        let all = getting_out("KD9TAW", "EN52", &spots, NOW, None);
        assert_eq!(all.count, 3);
        assert_eq!(all.reports[0].call, "VK3AA");
    }

    /// The live feed spells DL1AA/P with a dot, another source with the slash: one station, shown as
    /// it signs. DL1AA is another.
    #[test]
    fn a_slash_call_is_one_station_in_either_spelling() {
        let spots = [
            heard_me("DL1AA.P", "JN58", 60),
            heard_me("DL1AA/P", "JN58", 90),
            heard_me("DL1AA", "JN58", 30),
        ];
        let go = getting_out("KD9TAW", "EN52", &spots, NOW, None);
        let mut calls: Vec<&str> = go.reports.iter().map(|r| r.call.as_str()).collect();
        calls.sort_unstable();
        assert_eq!(calls, ["DL1AA", "DL1AA/P"]);
        let marked: Vec<&str> = go.marks.iter().map(|m| m.call.as_str()).collect();
        assert_eq!(marked, ["DL1AA", "DL1AA/P"]);
    }

    #[test]
    fn marks_keep_the_newest_report_of_each_band_and_mode() {
        let on = |rx: &str, band: Band, mode: Option<&str>, secs_ago: i64, snr: f32| PathSpot {
            band,
            mode: mode.map(str::to_string),
            snr: Some(snr),
            ..heard_me(rx, "JN58", secs_ago)
        };
        let spots = vec![
            on("DL1AA", Band::B20, Some("FT8"), 600, -20.0),
            on("dl1aa", Band::B20, Some("ft8"), 300, -14.0), // the same, newer
            on("DL1AA", Band::B20, Some("FT4"), 400, -9.0),
            on("DL1AA", Band::B40, Some("FT8"), 60, -3.0),
            on("W1AW", Band::B20, None, 30, -5.0), // names no mode
        ];
        let go = getting_out("KD9TAW", "EN52", &spots, NOW, None);
        let mark = |band: &str, mode: &str, secs_ago: i64, snr: i32| HeardMeOn {
            call: "DL1AA".to_string(),
            band: band.to_string(),
            mode: mode.to_string(),
            time: NOW - secs_ago,
            snr: Some(snr),
        };
        assert_eq!(
            go.marks,
            [
                mark("20m", "FT4", 400, -9),
                mark("20m", "FT8", 300, -14),
                mark("40m", "FT8", 60, -3),
            ]
        );
        assert_eq!(go.count, 2, "the box still counts receivers, not marks");
        // Start fresh leaves the earlier ones out of the marks too.
        let fresh = getting_out("KD9TAW", "EN52", &spots, NOW, Some(NOW - 100));
        assert_eq!(fresh.marks, [mark("40m", "FT8", 60, -3)]);
    }
}
