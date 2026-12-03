//! Property tests for this crate's parsers of outside data: the POTA, SOTA and WWFF spot feeds
//! (JSON from their servers), PSK Reporter (MQTT topics and payloads; the HTTP reply's XML with
//! `--features live`), and a downloaded cty.dat.
//!
//! - ROUND TRIP: a spot row in a feed's own shape reads back as the spot it says; a PSK Reporter
//!   topic and payload, and an XML reception report, read back as the report they say.
//! - NEVER PANICS: a valid feed damaged any way (cut, characters inserted or removed, values
//!   replaced by huge, negative, non-finite or wrongly typed ones) is read or refused; what is
//!   read is usable: a frequency that is a positive, finite number, a position on the globe.
//! - A cty.dat cut and damaged any way is validated or refused, never a panic.
//!
//! Every test is named `prop_…`: `cargo test -p propagation prop_` runs them (with
//! `--features live` for the XML one).

use crate::model::Band;
use crate::pota::{parse_pota_spots, parse_sota_spots, parse_wwff_spots, spot_country, OtaSpot};
use crate::pskr_mqtt::parse_mqtt_report_payload;
use proptest::prelude::*;
use serde_json::{json, Value};

/// A spot as a feed row gives it.
#[derive(Debug, Clone)]
struct Row {
    activator: String,
    reference: String,
    name: String,
    /// Tenths of a kHz.
    freq: u64,
    mode: String,
    spotter: String,
    comment: String,
    lat: f64,
    lon: f64,
    time: (i64, i64, i64, i64, i64, i64),
}

fn a_row() -> impl Strategy<Value = Row> {
    (
        "[A-Z0-9]{1,3}[0-9][A-Z]{1,3}(/P)?",
        "[A-Z]{1,2}-[0-9]{4,5}",
        "\\PC{1,20}",
        1u64..5_000_000,
        "[A-Z0-9]{1,5}",
        "[A-Z0-9]{3,8}",
        "\\PC{1,30}",
        (-90.0f64..=90.0, -180.0f64..=180.0),
        (
            2000i64..2100,
            1i64..=12,
            1i64..=28,
            0i64..24,
            0i64..60,
            0i64..60,
        ),
    )
        .prop_map(
            |(activator, reference, name, freq, mode, spotter, comment, (lat, lon), time)| Row {
                activator,
                reference,
                name,
                freq,
                mode,
                spotter,
                comment,
                lat,
                lon,
                time,
            },
        )
}

fn khz(tenths: u64) -> String {
    format!("{}.{}", tenths / 10, tenths % 10)
}

fn stamp((y, mo, d, h, mi, s): (i64, i64, i64, i64, i64, i64)) -> String {
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}")
}

fn pota_json(rows: &[Row]) -> Value {
    Value::Array(
        rows.iter()
            .map(|r| {
                json!({
                    "activator": r.activator, "reference": r.reference, "name": r.name,
                    "frequency": khz(r.freq), "mode": r.mode, "spotter": r.spotter,
                    "comments": r.comment, "spotTime": stamp(r.time), "grid6": "FN20jc",
                    "latitude": r.lat, "longitude": r.lon, "locationDesc": "US-PA",
                })
            })
            .collect(),
    )
}

fn sota_json(rows: &[Row]) -> Value {
    Value::Array(
        rows.iter()
            .map(|r| {
                json!({
                    "activatorCallsign": r.activator, "associationCode": "W7A",
                    "summitCode": r.reference, "summitDetails": r.name,
                    "frequency": format!("{}", r.freq as f64 / 10_000.0), "mode": r.mode,
                    "callsign": r.spotter, "comments": r.comment, "timeStamp": stamp(r.time),
                })
            })
            .collect(),
    )
}

fn wwff_json(rows: &[Row]) -> Value {
    Value::Array(
        rows.iter()
            .map(|r| {
                json!({
                    "activator": r.activator, "reference": r.reference,
                    "reference_name": r.name, "frequency_khz": r.freq as f64 / 10.0,
                    "mode": r.mode, "spotter": r.spotter, "remarks": r.comment,
                    "latitude": r.lat, "longitude": r.lon, "spot_time": 1_700_000_000,
                })
            })
            .collect(),
    )
}

/// What a read spot must be, whatever the feed said.
fn check_spot(s: &OtaSpot) -> Result<(), TestCaseError> {
    prop_assert!(
        s.freq_khz.is_finite() && s.freq_khz > 0.0,
        "a frequency of {} kHz",
        s.freq_khz
    );
    prop_assert!(!s.activator.is_empty() && !s.reference.is_empty());
    if let Some(lat) = s.lat {
        prop_assert!(lat.is_finite() && lat.abs() <= 90.0);
    }
    if let Some(lon) = s.lon {
        prop_assert!(lon.is_finite() && lon.abs() <= 180.0);
    }
    let _ = spot_country(s);
    Ok(())
}

/// One way to damage a feed's text.
#[derive(Debug, Clone)]
enum Damage {
    Cut(prop::sample::Index),
    Insert(prop::sample::Index, String),
    Remove(prop::sample::Index, usize),
}

fn damage() -> impl Strategy<Value = Damage> {
    let inserted = prop_oneof![
        prop::sample::select(vec![
            "\"inf\"",
            "\"NaN\"",
            "\"-1\"",
            "\"1e999\"",
            "1e308",
            "-0",
            "null",
            "[]",
            "{}",
            "\"\"",
            "\"99999999999999999999\"",
            "18446744073709551616",
            ",",
            "\"",
            "\\u0000",
            "\\ud800",
            "]",
            "[",
            ":",
            "\"Infinity\"",
            "\"1e306\"",
        ])
        .prop_map(str::to_string),
        "\\PC{1,4}",
    ];
    prop_oneof![
        any::<prop::sample::Index>().prop_map(Damage::Cut),
        (any::<prop::sample::Index>(), inserted).prop_map(|(i, s)| Damage::Insert(i, s)),
        (any::<prop::sample::Index>(), 1usize..12).prop_map(|(i, n)| Damage::Remove(i, n)),
    ]
}

fn apply(text: &str, damages: &[Damage]) -> String {
    let mut chars: Vec<char> = text.chars().collect();
    for d in damages {
        match d {
            Damage::Cut(i) => chars.truncate(i.index(chars.len() + 1)),
            Damage::Insert(i, s) => {
                let at = i.index(chars.len() + 1);
                chars.splice(at..at, s.chars());
            }
            Damage::Remove(i, n) => {
                if !chars.is_empty() {
                    let at = i.index(chars.len());
                    let end = (at + n).min(chars.len());
                    chars.drain(at..end);
                }
            }
        }
    }
    chars.into_iter().collect()
}

/// A value a feed could put in any field: the wrong type, out of range, not finite.
fn an_odd_value() -> impl Strategy<Value = Value> {
    prop_oneof![
        Just(Value::Null),
        Just(json!("inf")),
        Just(json!("-inf")),
        Just(json!("NaN")),
        Just(json!("1e999")),
        Just(json!("1e306")),
        Just(json!(1e306)),
        Just(json!(-1)),
        Just(json!(0)),
        Just(json!(u64::MAX)),
        Just(json!(i64::MIN)),
        Just(json!([])),
        Just(json!({})),
        Just(json!(true)),
        "\\PC{0,12}".prop_map(Value::String),
    ]
}

const FIELDS: &[&str] = &[
    "activator",
    "reference",
    "name",
    "frequency",
    "frequency_khz",
    "mode",
    "spotter",
    "comments",
    "remarks",
    "spotTime",
    "timeStamp",
    "spot_time",
    "latitude",
    "longitude",
    "locationDesc",
    "grid4",
    "grid6",
    "activatorCallsign",
    "associationCode",
    "summitCode",
    "summitDetails",
    "callsign",
];

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

    /// A spot row in each feed's own shape reads back as the spot it says.
    #[test]
    fn prop_ota_spot_rows_round_trip(rows in prop::collection::vec(a_row(), 0..5)) {
        let pota = parse_pota_spots(&pota_json(&rows).to_string());
        let sota = parse_sota_spots(&sota_json(&rows).to_string());
        let wwff = parse_wwff_spots(&wwff_json(&rows).to_string());
        prop_assert_eq!((pota.len(), sota.len(), wwff.len()), (rows.len(), rows.len(), rows.len()));
        for (((r, p), s), w) in rows.iter().zip(&pota).zip(&sota).zip(&wwff) {
            let freq = r.freq as f64 / 10.0;
            for spot in [p, s, w] {
                check_spot(spot)?;
                prop_assert_eq!(&spot.activator, &r.activator);
                prop_assert_eq!(&spot.name, &r.name);
                prop_assert_eq!(&spot.mode, &r.mode);
                prop_assert_eq!(spot.spotter.as_deref(), Some(r.spotter.as_str()));
                prop_assert_eq!(spot.comment.as_deref(), Some(r.comment.as_str()));
                prop_assert!((spot.freq_khz - freq).abs() < 1e-6, "{} vs {}", spot.freq_khz, freq);
            }
            prop_assert_eq!(&p.reference, &r.reference);
            prop_assert_eq!(&s.reference, &format!("W7A/{}", r.reference));
            // To the float text's precision: the JSON reader may read a float one unit off.
            for spot in [p, w] {
                let (lat, lon) = (spot.lat.unwrap_or(f64::NAN), spot.lon.unwrap_or(f64::NAN));
                prop_assert!((lat - r.lat).abs() < 1e-9 && (lon - r.lon).abs() < 1e-9);
            }
            prop_assert!(p.spot_time_unix.is_some() && p.spot_time_unix == s.spot_time_unix);
        }
    }

    /// A valid feed whose fields are replaced by odd values — wrong types, out of range, not
    /// finite — is read as usable spots or none.
    #[test]
    fn prop_ota_odd_field_values_are_refused_or_usable(
        rows in prop::collection::vec(a_row(), 1..4),
        odd in prop::collection::vec(
            (any::<prop::sample::Index>(), prop::sample::select(FIELDS), an_odd_value()),
            1..6,
        ),
    ) {
        for mut feed in [pota_json(&rows), sota_json(&rows), wwff_json(&rows)] {
            let arr = feed.as_array_mut().unwrap();
            for (i, field, value) in &odd {
                let n = arr.len();
                arr[i.index(n)][*field] = value.clone();
            }
            let text = feed.to_string();
            for spot in parse_pota_spots(&text)
                .iter()
                .chain(&parse_sota_spots(&text))
                .chain(&parse_wwff_spots(&text))
            {
                check_spot(spot)?;
            }
        }
    }

    /// A valid feed's text damaged any number of ways is read as usable spots or none.
    #[test]
    fn prop_ota_damaged_feeds_never_panic(
        rows in prop::collection::vec(a_row(), 1..4),
        damages in prop::collection::vec(damage(), 1..6),
    ) {
        for feed in [pota_json(&rows), sota_json(&rows), wwff_json(&rows)] {
            let text = apply(&feed.to_string(), &damages);
            for spot in parse_pota_spots(&text)
                .iter()
                .chain(&parse_sota_spots(&text))
                .chain(&parse_wwff_spots(&text))
            {
                check_spot(spot)?;
            }
        }
    }

    /// A PSK Reporter topic and payload read back as the report they say.
    #[test]
    fn prop_pskr_mqtt_reports_round_trip(
        band in prop::sample::select(Band::ALL.to_vec()),
        mode in "[A-Z0-9]{1,6}",
        tx in "[A-Z0-9]{1,3}[0-9][A-Z]{1,3}",
        rx in "[A-Z0-9]{1,3}[0-9][A-Z]{1,3}",
        tx_grid in "([A-R]{2}[0-9]{2}([a-x]{2})?)?",
        rx_grid in "([A-R]{2}[0-9]{2}([a-x]{2})?)?",
        rp in -40i32..40,
        hz in 1u64..10_000_000_000,
        now: i64,
    ) {
        let topic = format!("pskr/filter/v2/{}/{mode}/{tx}/{rx}/{tx_grid}/{rx_grid}/291/1", band.label());
        let payload = json!({ "rp": rp, "f": hz }).to_string();
        let Some(spot) = parse_mqtt_report_payload(&topic, payload.as_bytes(), now) else {
            return Err(TestCaseError::fail(format!("a report reads as a report: {topic}")));
        };
        prop_assert_eq!(spot.band, band);
        prop_assert_eq!((spot.tx_call.as_str(), spot.rx_call.as_str()), (tx.as_str(), rx.as_str()));
        prop_assert_eq!(spot.tx_grid, Some(tx_grid).filter(|g| !g.is_empty()));
        prop_assert_eq!(spot.rx_grid, Some(rx_grid).filter(|g| !g.is_empty()));
        prop_assert_eq!(spot.mode.as_deref(), Some(mode.as_str()));
        prop_assert_eq!(spot.snr, Some(rp as f32));
        prop_assert_eq!(spot.freq_mhz, Some(hz as f64 / 1_000_000.0));
        prop_assert_eq!(spot.time, now);
    }

    /// A PSK Reporter topic and payload damaged any way are read as a usable report or none.
    #[test]
    fn prop_pskr_mqtt_damaged_reports_never_panic(
        band in prop::sample::select(Band::ALL.to_vec()),
        topic_damage in prop::collection::vec(damage(), 0..5),
        payload_damage in prop::collection::vec(damage(), 0..5),
        f in an_odd_value(),
        rp in an_odd_value(),
        raw in prop::collection::vec(any::<u8>(), 0..40),
        use_raw: bool,
    ) {
        let topic = apply(&format!("pskr/filter/v2/{}/FT8/K1ABC/W9XYZ/FN42/EN52/291/291", band.label()), &topic_damage);
        let payload = if use_raw {
            raw
        } else {
            apply(&json!({ "rp": rp, "f": f }).to_string(), &payload_damage).into_bytes()
        };
        if let Some(spot) = parse_mqtt_report_payload(&topic, &payload, 0) {
            prop_assert!(!spot.tx_call.is_empty() && !spot.rx_call.is_empty());
            if let Some(mhz) = spot.freq_mhz {
                prop_assert!(mhz.is_finite() && mhz > 0.0, "a frequency of {} MHz", mhz);
            }
            if let Some(snr) = spot.snr {
                prop_assert!(snr.is_finite(), "an SNR of {} dB", snr);
            }
        }
    }

    /// A cty.dat cut to any run of its lines and damaged any way is validated or refused.
    #[test]
    fn prop_cty_damaged_files_never_panic(
        from: prop::sample::Index,
        lines in 0usize..300,
        damages in prop::collection::vec(damage(), 0..8),
    ) {
        static CTY: &str = include_str!("../data/cty.dat");
        let all: Vec<&str> = CTY.lines().collect();
        let start = from.index(all.len());
        let end = (start + lines).min(all.len());
        let text = apply(&all[start..end].join("\n"), &damages);
        let _ = crate::dxcc::validate(&text);
    }
}

/// The PSK Reporter HTTP reply's XML, with `--features live`.
#[cfg(feature = "live")]
mod live {
    use super::*;
    use crate::live::pskreporter::parse_reply;

    fn attr() -> impl Strategy<Value = String> {
        "[A-Za-z0-9/ .-]{0,12}"
    }

    proptest! {
        #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

        /// A reception report row reads back as the report it says.
        #[test]
        fn prop_pskr_xml_reports_round_trip(
            rows in prop::collection::vec(
                (attr(), attr(), attr(), attr(), 1_800_000u64..450_000_000, any::<i64>(), attr(), -40i32..40),
                0..5,
            ),
            seq: i64,
        ) {
            let mut xml = format!("<?xml version=\"1.0\"?>\n<receptionReports>\n<lastSequenceNumber value=\"{seq}\"/>\n");
            for (rc, rl, sc, sl, f, t, m, snr) in &rows {
                xml.push_str(&format!(
                    "<receptionReport receiverCallsign=\"{rc}\" receiverLocator=\"{rl}\" senderCallsign=\"{sc}\" senderLocator=\"{sl}\" frequency=\"{f}\" flowStartSeconds=\"{t}\" mode=\"{m}\" sNR=\"{snr}\" />\n"
                ));
            }
            xml.push_str("</receptionReports>");
            let reply = parse_reply(&xml);
            prop_assert_eq!(reply.last_seqno, Some(seq));
            prop_assert_eq!(reply.rows, rows.len());
            let on_a_band: Vec<_> = rows
                .iter()
                .filter(|r| Band::from_mhz(r.4 as f64 / 1e6).is_some())
                .collect();
            prop_assert_eq!(reply.spots.len(), on_a_band.len());
            for (spot, (rc, rl, sc, sl, f, t, m, snr)) in reply.spots.iter().zip(on_a_band) {
                prop_assert_eq!(&spot.rx_call, rc);
                prop_assert_eq!(&spot.tx_call, sc);
                prop_assert_eq!(spot.rx_grid.as_deref(), Some(rl.as_str()).filter(|s| !s.is_empty()));
                prop_assert_eq!(spot.tx_grid.as_deref(), Some(sl.as_str()).filter(|s| !s.is_empty()));
                prop_assert_eq!(spot.freq_mhz, Some(*f as f64 / 1e6));
                prop_assert_eq!(spot.time, *t);
                prop_assert_eq!(spot.mode.as_deref(), Some(m.as_str()));
                prop_assert_eq!(spot.snr, Some(*snr as f32));
            }
        }

        /// A reply damaged any way is read as usable reports or none.
        #[test]
        fn prop_pskr_xml_damaged_replies_never_panic(
            f in prop_oneof![Just("14074000".to_string()), Just("inf".to_string()), Just("NaN".to_string()), Just("1e400".to_string()), "\\PC{0,8}"],
            snr in prop_oneof![Just("-3".to_string()), Just("inf".to_string()), Just("NaN".to_string()), Just("1e400".to_string()), "\\PC{0,8}"],
            damages in prop::collection::vec(damage(), 0..8),
        ) {
            let xml = format!(
                "<?xml version=\"1.0\"?><receptionReports><lastSequenceNumber value=\"7\"/><receptionReport receiverCallsign=\"K1ABC\" senderCallsign=\"W9XYZ\" frequency=\"{f}\" flowStartSeconds=\"1700000000\" mode=\"FT8\" sNR=\"{snr}\"/></receptionReports>"
            );
            for spot in parse_reply(&apply(&xml, &damages)).spots {
                if let Some(mhz) = spot.freq_mhz {
                    prop_assert!(mhz.is_finite() && mhz > 0.0, "a frequency of {} MHz", mhz);
                }
                if let Some(snr) = spot.snr {
                    prop_assert!(snr.is_finite(), "an SNR of {} dB", snr);
                }
            }
        }
    }
}
