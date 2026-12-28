//! PSK Reporter **MQTT firehose** semantics — the live "who hears me / who I
//! hear" upgrade to the rate-limited XML query ([`crate::live::pskreporter`]).
//!
//! Pure (no network): the subscription topic filters + a parser that turns a
//! `pskr/filter/v2/...` topic into a [`PathSpot`] the advisor already consumes.
//! The MQTT transport itself is `tempo_net::mqtt`. The topic carries band / mode
//! / calls / locators, so we score paths from the topic alone (SNR + exact
//! frequency live only in the JSON payload, which the advisor doesn't need).
//!
//! Topic layout (verified against the official mqtt.pskreporter.info `v2` feed —
//! 11 segments; trailing fields are ADIF **DXCC numbers**, NOT regions; the
//! **frequency is NOT in the topic** — it's payload-only):
//! `pskr/filter/v2/{band}/{mode}/{txCall}/{rxCall}/{txGrid}/{rxGrid}/{txDxcc}/{rxDxcc}`
//! A `/` in a callsign is written as `.` in the topic (DL1AA/P is `DL1AA.P`), in a subscription
//! too. A [`PathSpot`] keeps the topic's spelling, and its country is worked out from that: with the
//! slash, the country rules would read an ending such as /SDR or /U as a place. Getting Out puts the
//! slash back in the calls it names, and [`PathSpot::side`] knows the operator's own call either way.

use crate::model::{Band, PathSpot};
use std::collections::VecDeque;

/// A bounded buffer of recent live PSK Reporter [`PathSpot`]s (from the MQTT
/// firehose), merged into the propagation advisory. No dedup — the advisor
/// dedupes "who hears me / who I hear" by callsign via sets.
///
/// Eviction is by COUNT (oldest-first), but [`Self::recent`] reads by TIME. The
/// cap is sized so that the read window stays fully covered even for a very
/// well-heard station during a contest/opening: the firehose only carries the
/// operator's OWN two topic filters (who-hears-me + who-I-hear), so a worst-case
/// of a few thousand reports per 30 min fits inside the cap with margin. At
/// ~100 B/spot the buffer is well under ~3 MB, so we keep it generous rather
/// than letting a count cap silently truncate the requested time window.
#[derive(Debug, Clone)]
pub struct LiveSpots {
    spots: VecDeque<PathSpot>,
    cap: usize,
}

impl Default for LiveSpots {
    fn default() -> Self {
        Self::new(20_000)
    }
}

impl LiveSpots {
    pub fn new(cap: usize) -> Self {
        Self {
            spots: VecDeque::new(),
            cap: cap.max(1),
        }
    }
    pub fn push(&mut self, spot: PathSpot) {
        self.spots.push_back(spot);
        while self.spots.len() > self.cap {
            self.spots.pop_front();
        }
    }
    /// Spots no older than `window_secs` as of `now` (Unix secs).
    pub fn recent(&self, now: i64, window_secs: i64) -> Vec<PathSpot> {
        self.recent_iter(now, window_secs).cloned().collect()
    }
    /// Borrow recent reports for bounded display projections without copying
    /// unrelated callsigns, locations or comments into another cache.
    pub fn recent_iter(&self, now: i64, window_secs: i64) -> impl Iterator<Item = &PathSpot> {
        let cutoff = now - window_secs;
        self.spots.iter().filter(move |s| s.time >= cutoff)
    }
    pub fn len(&self) -> usize {
        self.spots.len()
    }
    pub fn is_empty(&self) -> bool {
        self.spots.is_empty()
    }
    /// Evict spots older than `cutoff` (Unix secs) from the front. The regional
    /// opening buffer calls this on push so a wide opening can't push the baseline
    /// window out via the count cap (which would evict quiet baseline bins ahead of
    /// the hot ones and manufacture a false-normal). The count cap then serves only
    /// as a hard memory backstop.
    pub fn trim_older_than(&mut self, cutoff: i64) {
        while let Some(front) = self.spots.front() {
            if front.time < cutoff {
                self.spots.pop_front();
            } else {
                break;
            }
        }
    }
}

/// Buffer cap for the near-region opening feed (Phase 2) — larger than the
/// own-call default since the region's reports during an opening are much wider.
/// Backstop only; `LiveSpots::trim_older_than` is the primary (time-based) evictor.
pub const REGION_SPOT_CAP: usize = 60_000;

/// MQTT topic filters for the operator's own paths: "who hears me" (we're the
/// sender) and "who I hear" (we're the receiver). `#` matches the trailing topic
/// levels so it's robust to PSK Reporter schema tweaks. A slash call is asked for as the feed
/// writes it: with the slash it would be two topic levels, which no report matches.
pub fn mqtt_topics(mycall: &str) -> Vec<String> {
    let c = topic_call(mycall.trim());
    vec![
        format!("pskr/filter/v2/+/+/{c}/#"), // sender == me  → who heard me
        format!("pskr/filter/v2/+/+/+/{c}/#"), // receiver == me → who I hear
    ]
}

/// The bands the near-region feed covers: the HF F2 bands of the "openings around you"
/// census and the Es/opening bands. 30 m is skipped (thin FT8 traffic, little census value).
const REGION_BANDS: [&str; 9] = ["40m", "20m", "17m", "15m", "12m", "10m", "6m", "4m", "2m"];

/// GRID-TARGETED topic filters for the near-region feed (Phase 2), on every band it covers.
/// The topic scheme carries the 4-character grids as segments
/// (`pskr/filter/v2/{band}/{mode}/{tx}/{rx}/{txgrid}/{rxgrid}/…`), so we subscribe only the
/// grid4 cells within `radius_km` of the operator, on the sender AND the receiver side, and the
/// broker delivers only in-region reports. No band is ever taken whole: the feed's terms name
/// thousands of copies each subscribing to whole bands as what has taken the service down, and a
/// band's worldwide stream is not self-limiting either (10 m near solar maximum carries a large
/// share of every report). The set a cell is in is exactly the set [`near_region`] keeps, so the
/// opening detector, HEARD NEAR YOU, the path grader and the grid census lose nothing.
/// Empty when the grid is unset — no region, no census, honestly nothing.
pub fn region_topics(mygrid: &str, radius_km: f64) -> Vec<String> {
    let Some(me) = crate::geo::maidenhead_to_latlon(mygrid.trim()) else {
        return Vec::new();
    };
    let mut cells: Vec<String> = Vec::new();
    for f1 in b'A'..=b'R' {
        for d1 in b'0'..=b'9' {
            for f2 in b'A'..=b'R' {
                for d2 in b'0'..=b'9' {
                    let g = String::from_utf8(vec![f1, f2, d1, d2]).unwrap();
                    if let Some(c) = crate::geo::maidenhead_to_latlon(&g) {
                        if crate::geo::haversine_km(me, c) <= radius_km {
                            cells.push(g);
                        }
                    }
                }
            }
        }
    }
    let mut out = Vec::with_capacity(cells.len() * REGION_BANDS.len() * 2);
    for band in REGION_BANDS {
        for g in &cells {
            // Sender in the region ("someone near me is being heard on 20m")…
            out.push(format!("pskr/filter/v2/{band}/+/+/+/{g}/#"));
            // …and receiver in the region ("someone near me hears 20m").
            out.push(format!("pskr/filter/v2/{band}/+/+/+/+/{g}/#"));
        }
    }
    out
}

/// Whether a near-region report is kept: at least one end's grid within `radius_km` of the
/// operator's grid, failing CLOSED (no grid, no keep). The one gate every consumer of the
/// region feed reads through, and the set [`region_topics`] asks the broker for.
pub fn near_region(mygrid: &str, spot: &PathSpot, radius_km: f64) -> bool {
    [spot.tx_grid.as_deref(), spot.rx_grid.as_deref()]
        .into_iter()
        .flatten()
        .any(|g| crate::geo::grid_distance_km(mygrid, g).is_some_and(|d| d <= radius_km))
}

/// The reports a feed has already taken, by the payload's `sq`, so a report the broker delivers
/// twice counts once. Two filters of one subscription can both match a report — the region feed
/// asks for each nearby cell on the sender side AND the receiver side, so a report with both ends
/// near the operator matches two, and the own-call feed's two filters both match a station that
/// hears itself — and the broker then sends it once per matching filter. The feed's own page says
/// so, and says to remove the repeats with `sq` ("unique to each spot"). Every consumer counts
/// raw reports (the opening detector's rates, the grid census, HEARD NEAR YOU), so a repeat would
/// read as twice the activity.
///
/// Bounded twice. The copies of one report go out back to back in one dispatch, so a repeat
/// arrives within moments of the first copy; [`Self::WINDOW_SECS`] (60 s) is ample margin for a
/// slow read and still forgets everything once a minute. [`Self::CAP`] (20,000) is a memory
/// backstop only: it holds 60 s of more than 300 reports a second, well past what the region's
/// cells carry in an opening, at about 32 bytes a remembered report (well under 1 MB).
/// A payload without an `sq` cannot be matched and is always taken: dropping it would lose a
/// report to save a duplicate.
#[derive(Debug, Default)]
pub struct SeenReports {
    order: VecDeque<(i64, u64)>,
    seen: std::collections::HashSet<u64>,
}

impl SeenReports {
    pub const WINDOW_SECS: i64 = 60;
    pub const CAP: usize = 20_000;

    pub fn new() -> Self {
        Self::default()
    }

    /// Whether this payload is a report not taken before (and remember it). `now` in Unix secs.
    pub fn first_sighting(&mut self, payload: &[u8], now: i64) -> bool {
        let Some(sq) = serde_json::from_slice::<serde_json::Value>(payload)
            .ok()
            .and_then(|v| v.get("sq").and_then(serde_json::Value::as_u64))
        else {
            return true;
        };
        // Forget what is past the window first, so an old sq is a new report again.
        while let Some(&(t, old)) = self.order.front() {
            if t >= now - Self::WINDOW_SECS {
                break;
            }
            self.order.pop_front();
            self.seen.remove(&old);
        }
        if self.seen.contains(&sq) {
            return false;
        }
        if self.order.len() >= Self::CAP {
            if let Some((_, old)) = self.order.pop_front() {
                self.seen.remove(&old);
            }
        }
        self.order.push_back((now, sq));
        self.seen.insert(sq);
        true
    }

    /// How many reports are remembered.
    pub fn len(&self) -> usize {
        self.seen.len()
    }

    pub fn is_empty(&self) -> bool {
        self.seen.is_empty()
    }
}

/// A callsign as the feed's topics write it.
fn topic_call(call: &str) -> String {
    call.to_ascii_uppercase().replace('/', ".")
}

fn non_empty(s: &str) -> Option<String> {
    let s = s.trim();
    if s.is_empty() {
        None
    } else {
        Some(s.to_string())
    }
}

/// Parse a PSK Reporter MQTT topic into a [`PathSpot`] stamped `now` (Unix secs).
/// `None` if it isn't a `pskr/filter/v2` reception report on a band we model.
/// (SNR + exact frequency are payload-only, so SNR is left `None`; the band comes
/// from the topic's band-label segment and the advisor treats SNR as optional.)
pub fn parse_mqtt_report(topic: &str, now: i64) -> Option<PathSpot> {
    let p: Vec<&str> = topic.split('/').collect();
    if p.len() < 11 || p[0] != "pskr" || p[1] != "filter" || p[2] != "v2" {
        return None;
    }
    let band = Band::from_label(p[3])?; // band label, e.g. "20m"
    let mode = p[4];
    let sender = p[5];
    let receiver = p[6];
    // A real published topic carries concrete calls, never the +/# wildcards.
    if sender.is_empty()
        || receiver.is_empty()
        || sender.contains(['+', '#'])
        || receiver.contains(['+', '#'])
    {
        return None;
    }
    Some(PathSpot {
        time: now,
        tx_call: sender.to_ascii_uppercase(),
        tx_grid: non_empty(p[7]),
        rx_call: receiver.to_ascii_uppercase(),
        rx_grid: non_empty(p[8]),
        band,
        mode: non_empty(mode),
        snr: None,
        freq_mhz: None, // MQTT topic is band-level — no exact frequency
    })
}

/// Parse a v2 report and enrich SNR + exact frequency from the JSON **payload** (the
/// topic is band-level; `rp` = signal report in dB and `f` = Hz live only in the
/// payload — verified against the official mqtt.pskreporter.info v2 feed). Falls back
/// to the topic-derived fields when the payload is missing/unparseable, so a malformed
/// payload never drops an otherwise-valid spot.
pub fn parse_mqtt_report_payload(topic: &str, payload: &[u8], now: i64) -> Option<PathSpot> {
    let mut spot = parse_mqtt_report(topic, now)?;
    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(payload) {
        // `rp` (signal report, dB) — integer in practice; accept any JSON number.
        // Finite as an `f32`: a number past its range casts to infinity.
        if let Some(rp) = v.get("rp").and_then(serde_json::Value::as_f64) {
            spot.snr = Some(rp as f32).filter(|r| r.is_finite());
        }
        // `f` (Hz) → MHz — the exact spot frequency (lets a consumer land on the spot).
        if let Some(f_hz) = v.get("f").and_then(serde_json::Value::as_f64) {
            if f_hz > 0.0 {
                spot.freq_mhz = Some(f_hz / 1_000_000.0);
            }
        }
    }
    Some(spot)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A signal report too large for an `f32` is no report: `1e306` cast to `f32` is infinity,
    /// which then sits in every average the nowcast takes. The spot is kept, without an SNR.
    #[test]
    fn an_snr_that_is_not_finite_is_no_snr() {
        let topic = "pskr/filter/v2/20m/FT8/K1ABC/W9XYZ/FN42/EN52/291/291";
        let spot = parse_mqtt_report_payload(topic, br#"{"rp":1e306,"f":14074000}"#, 0).unwrap();
        assert_eq!(spot.snr, None);
        assert_eq!(spot.freq_mhz, Some(14.074));
        // Positive control.
        let ok = parse_mqtt_report_payload(topic, br#"{"rp":-12}"#, 0).unwrap();
        assert_eq!(ok.snr, Some(-12.0));
    }

    #[test]
    fn topics_cover_both_directions() {
        let t = mqtt_topics("kd9taw");
        assert_eq!(t[0], "pskr/filter/v2/+/+/KD9TAW/#"); // who heard me (sender slot)
        assert_eq!(t[1], "pskr/filter/v2/+/+/+/KD9TAW/#"); // who I hear (receiver slot)
    }

    /// A report in the form the feed sent one with a slash call on 27 Dec 2026: the topic writes the
    /// slash as a dot, the payload keeps it. The calls are made up (`tx`, `rx` as the payload spells
    /// them) and the locators cut short.
    fn sent(tx: &str, rx: &str) -> (String, String) {
        let dotted = |c: &str| c.replace('/', ".");
        (
            format!(
                "pskr/filter/v2/30m/CW/{}/{}/JN55/JO11/248/209",
                dotted(tx),
                dotted(rx)
            ),
            format!(
                r#"{{"sq":76394270298,"f":10129500,"md":"CW","rp":3,"t":1798369599,"t_tx":1798369599,"sc":"{tx}","sl":"JN55","rc":"{rx}","rl":"JO11","sa":248,"ra":209,"b":"30m"}}"#
            ),
        )
    }

    /// The country of a slash call is worked out from the call as the topic writes it. With the slash
    /// back, the country rules would read these endings as places: SDR as Sweden, RE and U as Russia,
    /// one letter as none. Getting Out still shows each station as it signs.
    #[test]
    fn a_slash_call_from_the_feed_keeps_its_country() {
        for (call, country) in [
            ("LA1AA/SDR", "Norway"),
            ("F4AAA/SDR", "France"),
            ("DL5AAA/SDR", "Fed. Rep. of Germany"),
            ("HB9AAA/RE", "Switzerland"),
            ("F4AAA/U", "France"),
            ("KX4AA/T", "United States"),
            ("IW5AAA/S", "Italy"),
            ("OE3AAA/Q", "Austria"),
            ("IZ3AAA/B", "Italy"),
            ("VP2V/N3A", "British Virgin Islands"),
            ("DL1AA/P", "Fed. Rep. of Germany"),
        ] {
            let read = |tx: &str, rx: &str| {
                let (topic, payload) = sent(tx, rx);
                parse_mqtt_report_payload(&topic, payload.as_bytes(), 1000).unwrap()
            };
            let (heard_me, sending) = (read("KD9TAW", call), read(call, "ON6AAA"));
            for spot in [&heard_me, &sending] {
                let map = crate::build_map_spots(1000, "KD9TAW", std::slice::from_ref(spot), 9);
                assert_eq!(map[0].entity.as_deref(), Some(country), "{call}");
            }
            let near = crate::heard_near_me(&[sending], (51.5, 3.0));
            let log = crate::LogNeeds::new();
            let needs = crate::rank_needs(&near, &log, &log.slots());
            assert_eq!(needs[0].entity, country, "{call}");
            let out = crate::getting_out("KD9TAW", "EN52", &[heard_me], 1000, None);
            assert_eq!((&*out.reports[0].call, &*out.marks[0].call), (call, call));
        }
    }

    /// An operator who signs with a slash asks for that one call as the feed writes it, both ways,
    /// and for nothing more: not the home call, not another portable one. Their reports then count
    /// as theirs.
    #[test]
    fn an_operator_with_a_slash_gets_their_own_reports_and_no_others() {
        let me = "kd9taw/p";
        let filters = mqtt_topics(me);
        assert_eq!(
            filters,
            [
                "pskr/filter/v2/+/+/KD9TAW.P/#",
                "pskr/filter/v2/+/+/+/KD9TAW.P/#"
            ]
        );
        let delivered = |tx: &str, rx: &str| {
            let (topic, _) = sent(tx, rx);
            filters.iter().any(|f| filter_matches(f, &topic))
        };
        assert!(delivered("KD9TAW/P", "DL1AA") && delivered("DL1AA", "KD9TAW/P"));
        assert!(!delivered("KD9TAW", "DL1AA") && !delivered("KD9TAW/7", "DL1AA"));
        assert!(!delivered("KD9TAW", "P"));
        let (topic, payload) = sent("KD9TAW/P", "DL1AA/P");
        let spot = parse_mqtt_report_payload(&topic, payload.as_bytes(), 1000).unwrap();
        let got = crate::getting_out(me, "EN52", &[spot], 1000, None);
        assert_eq!(got.count, 1);
        assert_eq!(got.marks[0].call, "DL1AA/P");
    }

    /// An MQTT topic filter applied as the broker applies it: `+` is one level, `#` the rest.
    fn filter_matches(filter: &str, topic: &str) -> bool {
        let mut t = topic.split('/');
        for f in filter.split('/') {
            if f == "#" {
                return true;
            }
            match t.next() {
                Some(seg) if f == "+" || f == seg => {}
                _ => return false,
            }
        }
        t.next().is_none()
    }

    #[test]
    fn the_filter_matcher_is_the_brokers() {
        let topic = "pskr/filter/v2/6m/FT8/K1ABC/JA1XYZ/EN52/PM95/291/339";
        assert!(filter_matches("pskr/filter/v2/6m/#", topic));
        assert!(filter_matches("pskr/filter/v2/6m/+/+/+/EN52/#", topic));
        assert!(filter_matches("pskr/filter/v2/6m/+/+/+/+/PM95/#", topic));
        assert!(!filter_matches("pskr/filter/v2/6m/+/+/+/+/EN52/#", topic));
        assert!(!filter_matches("pskr/filter/v2/2m/#", topic));
    }

    const REGION_KM: f64 = 800.0;
    const REGION_BANDS_ALL: [&str; 9] =
        ["40m", "20m", "17m", "15m", "12m", "10m", "6m", "4m", "2m"];

    /// Every grid4 cell, as the topic carries it.
    fn all_cells() -> Vec<String> {
        let mut out = Vec::new();
        for f1 in b'A'..=b'R' {
            for f2 in b'A'..=b'R' {
                for d1 in b'0'..=b'9' {
                    for d2 in b'0'..=b'9' {
                        out.push(String::from_utf8(vec![f1, f2, d1, d2]).unwrap());
                    }
                }
            }
        }
        out
    }

    /// The feed's terms: thousands of copies each taking a whole band is what has taken the
    /// service down. Every filter the region feed asks for names a grid cell near the operator;
    /// none is a band's worldwide stream, the opening bands included.
    #[test]
    fn the_region_feed_takes_no_band_whole() {
        for grid in ["EN52", "JO62", "EM12", "PM95"] {
            let t = region_topics(grid, REGION_KM);
            assert!(!t.is_empty());
            for f in &t {
                let p: Vec<&str> = f.split('/').collect();
                let named = |i: usize| p.get(i).is_some_and(|s| !matches!(*s, "+" | "#"));
                assert!(named(7) || named(8), "{f} names no grid cell");
            }
            for band in REGION_BANDS_ALL {
                assert!(t.contains(&format!("pskr/filter/v2/{band}/+/+/+/{grid}/#")));
                assert!(t.contains(&format!("pskr/filter/v2/{band}/+/+/+/+/{grid}/#")));
            }
            assert!(!t.iter().any(|f| f.contains("/30m/")), "30 m stays out");
        }
        // No grid, no region, no filters.
        assert!(region_topics("not a grid", REGION_KM).is_empty());
    }

    /// No feature loss: the opening detector, HEARD NEAR YOU, the path grader and the grid census
    /// read only reports the near gate keeps. On every band the feed covers, and every grid cell
    /// out to 1,500 km as the sender or the receiver, the broker delivers a report exactly when
    /// the gate keeps it: nothing they read is lost, and nothing is fetched only to be dropped.
    #[test]
    fn the_region_feed_delivers_exactly_what_the_near_gate_keeps() {
        let me = "EN52";
        let here = crate::geo::maidenhead_to_latlon(me).unwrap();
        let topics = region_topics(me, REGION_KM);
        let far = "PM95";
        let (mut kept, mut dropped) = (0, 0);
        for cell in all_cells() {
            let c = crate::geo::maidenhead_to_latlon(&cell).unwrap();
            if crate::geo::haversine_km(here, c) > 1_500.0 {
                continue;
            }
            for band in REGION_BANDS_ALL {
                let by_band: Vec<&String> = topics
                    .iter()
                    .filter(|f| f.starts_with(&format!("pskr/filter/v2/{band}/")))
                    .collect();
                for (tx, rx) in [(cell.as_str(), far), (far, cell.as_str())] {
                    let topic = format!("pskr/filter/v2/{band}/FT8/K1ABC/JA1XYZ/{tx}/{rx}/291/339");
                    let spot = parse_mqtt_report(&topic, 0).unwrap();
                    let keep = near_region(me, &spot, REGION_KM);
                    let delivered = by_band.iter().any(|f| filter_matches(f, &topic));
                    assert_eq!(
                        delivered, keep,
                        "{topic}: delivered {delivered}, kept {keep}"
                    );
                    if keep {
                        kept += 1
                    } else {
                        dropped += 1
                    }
                }
            }
        }
        // Positive controls: the sweep reached both sides of the gate.
        assert!(
            kept > 1_000 && dropped > 1_000,
            "kept {kept}, dropped {dropped}"
        );
    }

    /// The figures in the change's notes: filters per install, before and after.
    #[test]
    fn region_filter_counts_per_install() {
        for grid in ["EN52", "JO62", "EM12", "PM95"] {
            println!("{grid}: {} filters", region_topics(grid, REGION_KM).len());
        }
    }

    #[test]
    fn trim_older_than_evicts_only_out_of_window() {
        let mut buf = LiveSpots::new(100);
        let mk = |t: i64| PathSpot {
            time: t,
            tx_call: "A".into(),
            tx_grid: Some("FN42".into()),
            rx_call: "B".into(),
            rx_grid: Some("FN31".into()),
            band: Band::B6,
            mode: None,
            snr: None,
            freq_mhz: None,
        };
        for k in 0..10i64 {
            buf.push(mk(1_000 + k * 600)); // 1000, 1600, ..., 6400 (oldest first)
        }
        buf.trim_older_than(4_000); // drop everything before t=4000
        let kept = buf.recent(10_000, 100_000);
        assert!(kept.iter().all(|s| s.time >= 4_000), "only in-window kept");
        assert_eq!(kept.len(), 5, "t = 4000,4600,5200,5800,6400");
    }

    #[test]
    fn parses_a_reception_report_topic() {
        // Real v2 layout: …/{band}/{mode}/{tx}/{rx}/{txGrid}/{rxGrid}/{txDxcc}/{rxDxcc}
        // (trailing fields are ADIF DXCC numbers; no frequency segment).
        let topic = "pskr/filter/v2/20m/FT8/W1AW/JA1XYZ/FN31/PM95/291/339";
        let s = parse_mqtt_report(topic, 1_700_000_000).unwrap();
        assert_eq!(s.tx_call, "W1AW");
        assert_eq!(s.rx_call, "JA1XYZ");
        assert_eq!(s.tx_grid.as_deref(), Some("FN31"));
        assert_eq!(s.rx_grid.as_deref(), Some("PM95"));
        assert_eq!(s.band, Band::B20); // from the "20m" label segment
        assert_eq!(s.mode.as_deref(), Some("FT8"));
        assert_eq!(s.time, 1_700_000_000);
    }

    #[test]
    fn payload_enriches_snr_and_exact_frequency() {
        let topic = "pskr/filter/v2/20m/FT8/W1AW/JA1XYZ/FN31/PM95/291/339";
        let payload = br#"{"sq":42,"f":14074123,"md":"FT8","rp":-12,"t":1700000000}"#;
        let s = parse_mqtt_report_payload(topic, payload, 1_700_000_000).unwrap();
        assert_eq!(s.snr, Some(-12.0)); // rp → SNR dB
        assert!((s.freq_mhz.unwrap() - 14.074123).abs() < 1e-6); // f Hz → MHz
        assert_eq!(s.tx_call, "W1AW"); // topic fields still parsed
    }

    #[test]
    fn malformed_payload_falls_back_to_topic_only() {
        let topic = "pskr/filter/v2/20m/FT8/W1AW/JA1XYZ/FN31/PM95/291/339";
        let s = parse_mqtt_report_payload(topic, b"not json at all", 1).unwrap();
        assert_eq!(s.snr, None); // no SNR, but the spot is NOT dropped
        assert_eq!(s.freq_mhz, None);
        assert_eq!(s.rx_call, "JA1XYZ");
    }

    #[test]
    fn rejects_non_pskr_or_malformed_topics() {
        assert!(parse_mqtt_report("foo/bar/baz", 0).is_none());
        assert!(parse_mqtt_report("pskr/filter/v2/20m/FT8/W1AW", 0).is_none()); // too short
                                                                                // unknown band label → not a band we model.
        assert!(
            parse_mqtt_report("pskr/filter/v2/zz/FT8/W1AW/JA1XYZ/FN31/PM95/291/339", 0).is_none()
        );
    }

    #[test]
    fn live_spots_keeps_recent_and_caps() {
        let mut b = LiveSpots::new(3);
        let mk = |call: &str, t: i64| PathSpot {
            time: t,
            tx_call: call.into(),
            tx_grid: None,
            rx_call: "ME".into(),
            rx_grid: None,
            band: Band::B20,
            mode: Some("FT8".into()),
            snr: None,
            freq_mhz: None,
        };
        b.push(mk("A", 1000)); // old
        b.push(mk("B", 5000));
        b.push(mk("C", 5001));
        // window: as of t=5500, keep within 1000s → drops A(1000).
        let recent = b.recent(5500, 1000);
        let calls: Vec<&str> = recent.iter().map(|s| s.tx_call.as_str()).collect();
        assert_eq!(calls, vec!["B", "C"]);
        // cap 3: a 4th push evicts the oldest (A).
        b.push(mk("D", 5002));
        assert_eq!(b.len(), 3);
        assert!(b.recent(0, i64::MAX).iter().all(|s| s.tx_call != "A"));
    }

    #[test]
    fn empty_locator_becomes_none() {
        let topic = "pskr/filter/v2/40m/CW/DL1ABC/W1AW///230/291";
        let s = parse_mqtt_report(topic, 0).unwrap();
        assert_eq!(s.tx_call, "DL1ABC");
        assert!(s.tx_grid.is_none());
        assert!(s.rx_grid.is_none());
        assert_eq!(s.band, Band::B40);
    }

    fn report(sq: u64) -> Vec<u8> {
        format!(r#"{{"sq":{sq},"f":14074123,"md":"FT8","rp":-12,"t":1700000000}}"#).into_bytes()
    }

    /// The same report delivered twice (two overlapping filters) is taken once; distinct
    /// reports are each taken.
    #[test]
    fn a_report_delivered_twice_counts_once() {
        let mut seen = SeenReports::new();
        assert!(seen.first_sighting(&report(42), 1000), "first copy taken");
        assert!(
            !seen.first_sighting(&report(42), 1000),
            "second copy dropped"
        );
        assert!(
            seen.first_sighting(&report(43), 1000),
            "a different sq is taken"
        );
        assert!(
            !seen.first_sighting(&report(43), 1001),
            "and its repeat dropped"
        );
    }

    /// A payload with no `sq` cannot be matched, so it is never dropped.
    #[test]
    fn a_report_without_sq_is_always_taken() {
        let mut seen = SeenReports::new();
        assert!(seen.first_sighting(br#"{"rp":-12}"#, 1000));
        assert!(seen.first_sighting(br#"{"rp":-12}"#, 1000));
        assert!(seen.first_sighting(b"not json", 1000));
        assert!(seen.first_sighting(b"not json", 1000));
    }

    /// Bounded in time and in count: an sq older than the window is forgotten, and the set
    /// never holds more than the cap.
    #[test]
    fn the_seen_set_is_bounded() {
        let mut seen = SeenReports::new();
        assert!(seen.first_sighting(&report(7), 1000));
        assert!(!seen.first_sighting(&report(7), 1000 + SeenReports::WINDOW_SECS - 1));
        assert!(
            seen.first_sighting(&report(7), 1000 + SeenReports::WINDOW_SECS + 1),
            "forgotten after the window"
        );
        let mut seen = SeenReports::new();
        for sq in 0..(SeenReports::CAP as u64 + 10) {
            assert!(seen.first_sighting(&report(sq), 2000));
        }
        assert_eq!(seen.len(), SeenReports::CAP);
        assert!(
            seen.first_sighting(&report(0), 2000),
            "the oldest went first"
        );
        assert!(!seen.first_sighting(&report(SeenReports::CAP as u64 + 9), 2000));
    }
}
