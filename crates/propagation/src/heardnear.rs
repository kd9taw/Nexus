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
//! - **Near is per band group, and so is the cap.** HF and 6 m and up each have their own
//!   radius (a sporadic-E patch is small, so VHF's is the shorter) and their own row cap, so
//!   a busy HF window can never push a 6 m station out of the list. The totals say how many
//!   stations each group really has, whatever the cap kept.
//!
//! It ranks nothing by need and filters nothing by licence: it is a measurement.

use std::collections::HashMap;

use serde::Serialize;

use crate::geo::{haversine_km, maidenhead_to_latlon};
use crate::model::{PathSpot, Side};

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

/// How near is near, and how many rows are kept, for each band group.
#[derive(Debug, Clone, Copy)]
pub struct NearLimits {
    /// Radius for the HF bands (km).
    pub hf_km: f64,
    /// Radius for 6 m and up (km).
    pub vhf_km: f64,
    /// Rows kept PER GROUP (HF, and 6 m and up), the freshest.
    pub rows_per_group: usize,
}

/// The list, with how many stations each band group really has (the rows are capped per
/// group; the totals are not).
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeardNearList {
    /// Freshest first, HF and VHF together.
    pub rows: Vec<HeardNear>,
    pub hf_total: u32,
    pub vhf_total: u32,
}

/// The stations receivers near `me` are copying, from the spot window `spots`: one row per
/// station and band, freshest first, each band group inside its own radius and its own cap.
pub fn heard_near(
    now: i64,
    me_call: &str,
    me: (f64, f64),
    spots: &[PathSpot],
    limits: NearLimits,
    max_age_secs: i64,
) -> HeardNearList {
    struct Acc {
        row: HeardNear,
        latest: i64,
        rx: Vec<String>,
        vhf: bool,
    }
    let mut by_key: HashMap<(String, &'static str), Acc> = HashMap::new();
    for s in spots {
        if now - s.time > max_age_secs {
            continue;
        }
        let tx = s.tx_call.to_uppercase();
        let rx = s.rx_call.to_uppercase();
        if tx.is_empty() || s.side(me_call) != Side::Neither {
            continue;
        }
        let Some(rx_ll) = s.rx_grid.as_deref().and_then(maidenhead_to_latlon) else {
            continue;
        };
        let km = haversine_km(me, rx_ll);
        let vhf = s.band.is_vhf();
        if km > if vhf { limits.vhf_km } else { limits.hf_km } {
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
                vhf,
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
    let mut all: Vec<(bool, HeardNear)> = by_key
        .into_values()
        .map(|a| {
            (
                a.vhf,
                HeardNear {
                    receivers: a.rx.len() as u32,
                    age_secs: (now - a.latest).max(0),
                    ..a.row
                },
            )
        })
        .collect();
    all.sort_by(|(_, a), (_, b)| {
        a.age_secs
            .cmp(&b.age_secs)
            .then_with(|| a.rx_km.total_cmp(&b.rx_km))
            .then_with(|| a.call.cmp(&b.call))
            .then_with(|| a.band.cmp(&b.band))
    });
    let vhf_total = all.iter().filter(|(v, _)| *v).count() as u32;
    let hf_total = all.len() as u32 - vhf_total;
    // Each group keeps its own freshest rows; the list stays freshest first across both.
    let (mut hf_kept, mut vhf_kept) = (0usize, 0usize);
    let rows = all
        .into_iter()
        .filter_map(|(vhf, row)| {
            let kept = if vhf { &mut vhf_kept } else { &mut hf_kept };
            if *kept >= limits.rows_per_group {
                return None;
            }
            *kept += 1;
            Some(row)
        })
        .collect();
    HeardNearList {
        rows,
        hf_total,
        vhf_total,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Band;

    const NOW: i64 = 1_800_000_000;
    /// EN52: southern Wisconsin.
    const ME: (f64, f64) = (42.5, -89.0);

    fn lim(hf_km: f64, vhf_km: f64, rows_per_group: usize) -> NearLimits {
        NearLimits {
            hf_km,
            vhf_km,
            rows_per_group,
        }
    }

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
        let got = heard_near(NOW, "KD9TAW", ME, &spots, lim(500.0, 400.0, 50), 900).rows;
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
        let wide = heard_near(NOW, "KD9TAW", ME, &spots, lim(2000.0, 400.0, 50), 900);
        assert_eq!(wide.rows.len(), 2);
    }

    /// PSK Reporter's live feed writes the slash in the operator's call as a dot: still their own
    /// decodes and their own signal, never a station heard nearby.
    #[test]
    fn an_operator_with_a_slash_is_no_station_heard_nearby() {
        for (me, fed) in [("KD9TAW/P", "KD9TAW.P"), ("VE3/KD9TAW", "VE3.KD9TAW")] {
            let mut spots = vec![spot("EA1XX", "K9NEAR", Some("EN61"), Band::B20, 60)];
            for own in [me, fed] {
                spots.push(spot("DL1XX", own, Some("EN52"), Band::B20, 60));
                spots.push(spot(own, "K9NEAR", Some("EN61"), Band::B20, 60));
            }
            let got = heard_near(NOW, me, ME, &spots, lim(500.0, 400.0, 50), 900);
            let calls: Vec<&str> = got.rows.iter().map(|r| r.call.as_str()).collect();
            assert_eq!((calls, got.hf_total), (vec!["EA1XX"], 1), "{me}");
        }
    }

    #[test]
    fn a_receiver_between_one_and_two_radii_away_is_not_near() {
        // EN82 (Detroit) is about 480 km from EN52: inside 500 km, outside 400 km, and far
        // inside twice either. The radius is the radius, not a multiple of it.
        let hf = [spot("DL1ABC", "W8MID", Some("EN82"), Band::B20, 60)];
        assert_eq!(
            heard_near(NOW, "KD9TAW", ME, &hf, lim(500.0, 400.0, 50), 900)
                .rows
                .len(),
            1
        );
        assert!(
            heard_near(NOW, "KD9TAW", ME, &hf, lim(300.0, 400.0, 50), 900)
                .rows
                .is_empty(),
            "480 km is not inside 300 km"
        );
        // The same receiver on 6 m is judged by the VHF radius, not the HF one.
        let vhf = [spot("W4ES", "W8MID", Some("EN82"), Band::B6, 60)];
        assert!(
            heard_near(NOW, "KD9TAW", ME, &vhf, lim(500.0, 400.0, 50), 900)
                .rows
                .is_empty(),
            "480 km is not inside the 400 km VHF radius"
        );
        assert_eq!(
            heard_near(NOW, "KD9TAW", ME, &vhf, lim(300.0, 500.0, 50), 900)
                .rows
                .len(),
            1
        );
    }

    #[test]
    fn a_busy_hf_window_never_pushes_a_6_m_station_out_and_the_totals_are_real() {
        // 200 HF stations, all fresher than the two 6 m ones.
        let mut spots: Vec<PathSpot> = (0..200)
            .map(|i| spot(&format!("K{i}HF"), "K9NEAR", Some("EN61"), Band::B20, 5 + i))
            .collect();
        spots.push(spot("W4ES", "K9NEAR", Some("EN61"), Band::B6, 600));
        spots.push(spot("K5STU", "K9NEAR", Some("EN61"), Band::B2, 700));
        let got = heard_near(NOW, "KD9TAW", ME, &spots, lim(500.0, 400.0, 40), 900);
        assert!(
            got.rows.iter().any(|r| r.call == "W4ES"),
            "6 m kept under 200 HF rows"
        );
        assert!(
            got.rows.iter().any(|r| r.call == "K5STU"),
            "2 m kept as well"
        );
        assert_eq!(
            got.rows.iter().filter(|r| r.band == "20m").count(),
            40,
            "HF capped at its own 40"
        );
        assert_eq!(got.rows.len(), 42);
        // The totals count every station, not the rows kept.
        assert_eq!((got.hf_total, got.vhf_total), (200, 2));
        // Still freshest first across both groups.
        assert!(got.rows.windows(2).all(|w| w[0].age_secs <= w[1].age_secs));
    }

    #[test]
    fn the_operators_own_decodes_and_own_signal_are_not_heard_near_you() {
        let spots = [
            spot("DL1ABC", "KD9TAW", Some("EN52"), Band::B20, 30), // I heard it
            spot("KD9TAW", "K9NEAR", Some("EN61"), Band::B20, 30), // they heard me
            spot("dl1abc", "kd9taw", Some("EN52"), Band::B20, 30), // case does not matter
        ];
        let got = heard_near(NOW, "kd9taw", ME, &spots, lim(500.0, 400.0, 50), 900);
        assert!(got.rows.is_empty());
        assert_eq!((got.hf_total, got.vhf_total), (0, 0));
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
        // A third receiver past the radius has it too: it is not one of the near receivers.
        let outside = spot("DL1ABC", "W1FAR", Some("FN42"), Band::B20, 10);
        let got = heard_near(
            NOW,
            "KD9TAW",
            ME,
            &[far, near, again, other_band, outside],
            lim(600.0, 400.0, 50),
            900,
        )
        .rows;
        assert_eq!(got.len(), 2, "20 m and 15 m are two rows");
        let r20 = got.iter().find(|r| r.band == "20m").unwrap();
        assert_eq!(r20.rx_call, "K9NEAR", "the nearest receiver is named");
        assert_eq!(
            r20.receivers, 2,
            "two distinct receivers inside the radius, however many reports"
        );
        assert_eq!(r20.snr, Some(31.0), "the best report");
        assert_eq!(r20.age_secs, 90, "the freshest near report");
        assert_eq!(
            r20.freq_mhz,
            Some(14.025),
            "the freshest report's frequency"
        );
        // Freshest first.
        assert_eq!(got[0].band, "15m");
    }

    #[test]
    fn an_old_report_is_left_out_by_its_age_alone() {
        // Two rows and a cap far above them: only the age can remove one.
        let spots = [
            spot("FRESH1", "K9NEAR", Some("EN61"), Band::B40, 900),
            spot("OLD1", "K9NEAR", Some("EN61"), Band::B40, 901),
        ];
        let got = heard_near(NOW, "KD9TAW", ME, &spots, lim(500.0, 400.0, 1000), 900);
        assert_eq!(
            got.rows.iter().map(|r| r.call.as_str()).collect::<Vec<_>>(),
            ["FRESH1"]
        );
        assert_eq!(got.hf_total, 1, "an old report is not in the total either");
    }

    #[test]
    fn the_list_is_capped_per_group_keeping_the_freshest() {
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
            .collect();
        let got = heard_near(NOW, "KD9TAW", ME, &spots, lim(500.0, 400.0, 12), 900);
        assert_eq!(got.rows.len(), 12);
        assert_eq!(got.rows[0].call, "K0AA", "the freshest leads");
        assert_eq!(got.hf_total, 30);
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
        let got = heard_near(
            NOW,
            "KD9TAW",
            ME,
            &[fresh, older],
            lim(500.0, 400.0, 50),
            900,
        );
        assert_eq!(got.rows.len(), 1);
        assert_eq!(got.rows[0].grid.as_deref(), Some("EM73"));
        assert_eq!(got.rows[0].freq_mhz, Some(50.313));
        assert_eq!(got.rows[0].mode.as_deref(), Some("FT8"));
        assert_eq!(got.rows[0].band, "6m");
        assert_eq!((got.hf_total, got.vhf_total), (0, 1));
    }
}
