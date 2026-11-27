//! HEARD NEAR YOU — the stations that a receiver close to the operator is copying right now.
//!
//! The strongest evidence there is that a station can be worked from here: not a model, and
//! not a spot from another continent, but a skimmer or a monitoring station a few hundred
//! kilometres away that has the signal in its receiver. (A DX chaser filters spots by the
//! spotter's distance from the QTH for exactly this reason, and on VHF nothing else works.)
//!
//! What it guarantees:
//! - **A receiver with a known place, or no row.** A report counts only when its receiver's
//!   grid is known (a PSK Reporter monitor sends its own; an RBN skimmer's comes from the
//!   published skimmer table, [`crate::skimmer_grid`]) and that grid is within `radius_km`
//!   of the operator. A receiver that cannot be placed proves nothing about "near".
//! - **Other receivers only.** The operator's own decodes are not "near you": they are in
//!   the cockpit already. Reports of the operator's own signal are not stations heard.
//! - **Every row says who heard it and how far away they are**: the nearest receiver's call
//!   and its distance from the operator, and how many distinct near receivers have it.
//! - **Fresh.** Only reports inside `max_age_secs`; one row per station and band, carrying
//!   its freshest report's frequency and mode.
//!
//! It ranks nothing by need and filters nothing by licence: it is a measurement. A board
//! narrows it (to a band group, to a shorter distance) with the distance every row carries.

use std::collections::HashMap;

use serde::Serialize;

use crate::geo::{haversine_km, maidenhead_to_latlon};
use crate::model::PathSpot;

/// One station a near receiver is copying.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeardNear {
    pub call: String,
    /// Band label ("20m").
    pub band: String,
    /// The freshest report's mode, when its source named one.
    pub mode: Option<String>,
    /// The freshest report's frequency (MHz), when its source carried one.
    pub freq_mhz: Option<f64>,
    /// The station's own grid, when a report carried it.
    pub grid: Option<String>,
    /// The NEAREST receiver copying it, and how far that receiver is from the operator (km).
    pub rx_call: String,
    pub rx_km: f64,
    /// How many distinct near receivers have it.
    pub receivers: u32,
    /// The best signal report among them (dB), when any carried one.
    pub snr: Option<f32>,
    /// Seconds since the freshest report.
    pub age_secs: i64,
}

/// The stations receivers within `radius_km` of `me` are copying, from the spot window
/// `spots`: one row per station and band, freshest first, at most `cap` rows.
pub fn heard_near(
    now: i64,
    me_call: &str,
    me: (f64, f64),
    spots: &[PathSpot],
    radius_km: f64,
    max_age_secs: i64,
    cap: usize,
) -> Vec<HeardNear> {
    struct Acc {
        row: HeardNear,
        latest: i64,
        rx: Vec<String>,
    }
    let me_call = me_call.to_uppercase();
    let mut by_key: HashMap<(String, &'static str), Acc> = HashMap::new();
    for s in spots {
        if now - s.time > max_age_secs {
            continue;
        }
        let tx = s.tx_call.to_uppercase();
        let rx = s.rx_call.to_uppercase();
        if tx.is_empty() || tx == me_call || rx == me_call {
            continue;
        }
        let Some(rx_ll) = s.rx_grid.as_deref().and_then(maidenhead_to_latlon) else {
            continue;
        };
        let km = haversine_km(me, rx_ll);
        if km > radius_km {
            continue;
        }
        let acc = by_key
            .entry((tx.clone(), s.band.label()))
            .or_insert_with(|| Acc {
                row: HeardNear {
                    call: tx.clone(),
                    band: s.band.label().to_string(),
                    mode: None,
                    freq_mhz: None,
                    grid: None,
                    rx_call: rx.clone(),
                    rx_km: km,
                    receivers: 0,
                    snr: None,
                    age_secs: 0,
                },
                latest: i64::MIN,
                rx: Vec::new(),
            });
        if !acc.rx.contains(&rx) {
            acc.rx.push(rx.clone());
        }
        if km < acc.row.rx_km {
            acc.row.rx_km = km;
            acc.row.rx_call = rx;
        }
        if s.time > acc.latest {
            acc.latest = s.time;
            // The freshest report names the frequency and mode; an older one fills what it lacks.
            acc.row.freq_mhz = s.freq_mhz.or(acc.row.freq_mhz);
            acc.row.mode = s.mode.clone().or(acc.row.mode.take());
        } else {
            if acc.row.freq_mhz.is_none() {
                acc.row.freq_mhz = s.freq_mhz;
            }
            if acc.row.mode.is_none() {
                acc.row.mode = s.mode.clone();
            }
        }
        if acc.row.grid.is_none() {
            acc.row.grid = s.tx_grid.clone();
        }
        if let Some(snr) = s.snr {
            acc.row.snr = Some(acc.row.snr.map_or(snr, |b| b.max(snr)));
        }
    }
    let mut out: Vec<HeardNear> = by_key
        .into_values()
        .map(|a| HeardNear {
            receivers: a.rx.len() as u32,
            age_secs: (now - a.latest).max(0),
            ..a.row
        })
        .collect();
    out.sort_by(|a, b| {
        a.age_secs
            .cmp(&b.age_secs)
            .then_with(|| a.rx_km.total_cmp(&b.rx_km))
            .then_with(|| a.call.cmp(&b.call))
            .then_with(|| a.band.cmp(&b.band))
    });
    out.truncate(cap);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Band;

    const NOW: i64 = 1_800_000_000;
    /// EN52: southern Wisconsin.
    const ME: (f64, f64) = (42.5, -89.0);

    fn spot(tx: &str, rx: &str, rx_grid: Option<&str>, band: Band, ago: i64) -> PathSpot {
        PathSpot {
            time: NOW - ago,
            tx_call: tx.to_string(),
            tx_grid: None,
            rx_call: rx.to_string(),
            rx_grid: rx_grid.map(str::to_string),
            band,
            mode: Some("CW".to_string()),
            snr: None,
            freq_mhz: Some(14.025),
        }
    }

    #[test]
    fn a_station_counts_only_when_a_placed_receiver_inside_the_radius_has_it() {
        let spots = [
            // EN61 (Chicago, ~150 km) hears it: counts.
            spot("DL1ABC", "K9NEAR", Some("EN61"), Band::B20, 60),
            // FN42 (Boston, ~1500 km): too far.
            spot("JA1XYZ", "W1FAR", Some("FN42"), Band::B20, 60),
            // A receiver with no known place proves nothing about near.
            spot("ZS6AAA", "N0WHERE", None, Band::B20, 60),
        ];
        let got = heard_near(NOW, "KD9TAW", ME, &spots, 500.0, 900, 50);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].call, "DL1ABC");
        assert_eq!(got[0].rx_call, "K9NEAR");
        assert!(
            got[0].rx_km > 100.0 && got[0].rx_km < 250.0,
            "{}",
            got[0].rx_km
        );
        assert_eq!(got[0].receivers, 1);
        assert_eq!(got[0].age_secs, 60);
        // The same window with a continent-wide radius admits Boston: the radius is the rule.
        assert_eq!(
            heard_near(NOW, "KD9TAW", ME, &spots, 2000.0, 900, 50).len(),
            2
        );
    }

    #[test]
    fn the_operators_own_decodes_and_own_signal_are_not_heard_near_you() {
        let spots = [
            spot("DL1ABC", "KD9TAW", Some("EN52"), Band::B20, 30), // I heard it
            spot("KD9TAW", "K9NEAR", Some("EN61"), Band::B20, 30), // they heard me
            spot("dl1abc", "kd9taw", Some("EN52"), Band::B20, 30), // case does not matter
        ];
        assert!(heard_near(NOW, "kd9taw", ME, &spots, 500.0, 900, 50).is_empty());
    }

    #[test]
    fn one_row_per_station_and_band_naming_the_nearest_receiver_and_counting_them() {
        let mut far = spot("DL1ABC", "W8MID", Some("EN82"), Band::B20, 200); // Detroit, ~480 km
        far.snr = Some(12.0);
        let mut near = spot("DL1ABC", "K9NEAR", Some("EN61"), Band::B20, 400);
        near.snr = Some(31.0);
        near.freq_mhz = Some(14.030);
        let again = spot("DL1ABC", "K9NEAR", Some("EN61"), Band::B20, 90);
        let other_band = spot("DL1ABC", "K9NEAR", Some("EN61"), Band::B15, 50);
        let got = heard_near(
            NOW,
            "KD9TAW",
            ME,
            &[far, near, again, other_band],
            600.0,
            900,
            50,
        );
        assert_eq!(got.len(), 2, "20 m and 15 m are two rows");
        let r20 = got.iter().find(|r| r.band == "20m").unwrap();
        assert_eq!(r20.rx_call, "K9NEAR", "the nearest receiver is named");
        assert_eq!(
            r20.receivers, 2,
            "two distinct receivers, however many reports"
        );
        assert_eq!(r20.snr, Some(31.0), "the best report");
        assert_eq!(r20.age_secs, 90, "the freshest report");
        assert_eq!(
            r20.freq_mhz,
            Some(14.025),
            "the freshest report's frequency"
        );
        // Freshest first.
        assert_eq!(got[0].band, "15m");
    }

    #[test]
    fn old_reports_are_left_out_and_the_list_is_capped() {
        let spots: Vec<PathSpot> = (0..30)
            .map(|i| {
                spot(
                    &format!("K{i}AA"),
                    "K9NEAR",
                    Some("EN61"),
                    Band::B40,
                    10 + i,
                )
            })
            .chain([spot("OLD1", "K9NEAR", Some("EN61"), Band::B40, 901)])
            .collect();
        let got = heard_near(NOW, "KD9TAW", ME, &spots, 500.0, 900, 12);
        assert_eq!(got.len(), 12);
        assert!(got.iter().all(|r| r.call != "OLD1"));
        assert_eq!(got[0].call, "K0AA", "the freshest leads");
    }

    #[test]
    fn a_stations_own_grid_and_a_fill_from_an_older_report_ride_along() {
        let mut fresh = spot("W4ES", "K9NEAR", Some("EN61"), Band::B6, 20);
        fresh.freq_mhz = None;
        fresh.mode = None;
        fresh.tx_grid = Some("EM73".to_string());
        let mut older = spot("W4ES", "N9TWO", Some("EN52"), Band::B6, 300);
        older.freq_mhz = Some(50.313);
        older.mode = Some("FT8".to_string());
        let got = heard_near(NOW, "KD9TAW", ME, &[fresh, older], 400.0, 900, 50);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].grid.as_deref(), Some("EM73"));
        assert_eq!(got[0].freq_mhz, Some(50.313));
        assert_eq!(got[0].mode.as_deref(), Some("FT8"));
        assert_eq!(got[0].band, "6m");
    }
}
