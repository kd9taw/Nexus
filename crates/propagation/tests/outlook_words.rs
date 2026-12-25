//! What the Outlook box says about an opening, over the reports the station really holds.
//!
//! The band's usual rate cannot be trusted yet: a busy feed's buffer reaches back minutes, not the
//! detector's two hours, and cluster rows and own decodes keep one fresh row per station. So the
//! box may say that a band is open, who is active and since when at least, and never that the
//! activity changed.
use propagation::model::{Band, SpaceWx};
use propagation::{
    detect_openings_tracked, generate_insights, InsightKind, LiveSpots, OpeningTracker, PathSpot,
};

const START: i64 = 1_700_000_000; // November: no Es line
const ME: &str = "N0CALL";
const GRID: &str = "EN52";

fn spot(time: i64, tx: (&str, Option<&str>), rx: (&str, Option<&str>)) -> PathSpot {
    PathSpot {
        time,
        tx_call: tx.0.to_string(),
        tx_grid: tx.1.map(str::to_string),
        rx_call: rx.0.to_string(),
        rx_grid: rx.1.map(str::to_string),
        band: Band::B20,
        mode: Some("FT8".to_string()),
        snr: None,
        freq_mhz: None,
    }
}

/// One poll of the station: the sentence and the small line of the opening, and of the one-way
/// warning, if they are drawn.
fn poll(
    now: i64,
    heard: &[PathSpot],
    tracker: &mut OpeningTracker,
    region: bool,
) -> Vec<(String, String)> {
    let wx = SpaceWx::default();
    let views = detect_openings_tracked(ME, GRID, now, heard, &wx, tracker, region);
    generate_insights(now, &wx, None, &[], &views, None, None)
        .into_iter()
        .filter(|i| {
            matches!(
                i.kind,
                InsightKind::OpeningMomentum | InsightKind::Reciprocity
            )
        })
        .map(|i| (i.plain, i.technical))
        .collect()
}

fn claims_no_change(lines: &[(String, String)]) {
    for (plain, small) in lines {
        for claim in ["building", "usual", "quiet", "hour", "heard in"] {
            assert!(
                !plain.contains(claim) && !small.contains(claim),
                "{claim:?} in {plain:?} / {small:?}"
            );
        }
    }
}

fn pair(plain: &str, small: &str) -> (String, String) {
    (plain.to_string(), small.to_string())
}

/// A level that never moves, through a region buffer whose cap holds 16 minutes of it (the real
/// cap and an operator's measured 3636 reports a minute, both a tenth here), for over six hours.
#[test]
fn a_steady_busy_band_is_open_and_nothing_more() {
    let mut buffer = LiveSpots::new(6_000);
    let mut tracker = OpeningTracker::default();
    let (mut n, mut lines) = (0usize, Vec::new());
    for min in 0..375 {
        let now = START + min * 60;
        for k in 0..364usize {
            n += 1;
            let t = now - 59 + (k as i64 * 59 / 364);
            let far = (format!("DL{}EU", n / 2 % 150), Some("JN58"));
            let far = (far.0.as_str(), far.1);
            let near = format!("W9{}X", k % 20);
            buffer.push(match k {
                0..=3 if k % 2 == 0 => spot(t, (ME, Some(GRID)), far),
                0..=3 => spot(t, far, (ME, Some(GRID))),
                _ => spot(t, far, (&near, Some("EN61"))),
            });
        }
        buffer.trim_older_than(now - 7_800);
        if min % 5 != 0 && min < 355 {
            continue;
        }
        let heard = buffer.recent(now, 7_200);
        if min == 120 {
            let reach = (now - heard[0].time) / 60;
            assert_eq!(reach, 16, "control: the count reaches back minutes");
        }
        lines.extend(poll(now, &heard, &mut tracker, true));
    }
    claims_no_change(&lines);
    assert!(lines[0].0.starts_with("20m to your NE is open — "));
    assert_eq!(lines[0].1, "how long it has been open is not known");
    // The tracker ends an opening at six hours and takes the same band up again as a new one.
    let again = lines
        .iter()
        .position(|l| l.0.contains(" just opened "))
        .expect("control: the band is taken up again");
    let later = &lines[again + 3];
    assert!(later.0.starts_with("20m to your NE is open — about "));
    assert!(later.0.ends_with(" both ways with you"), "{later:?}");
    assert_eq!(later.1, "open for at least 3 minutes");
}

/// A hundred skimmer rows, always fresh (the cluster keeps one per station), with `region` reports
/// a minute beside them, and four stations decoded here from minute 180 on.
fn steady_skimmers(region: usize) -> Vec<(String, String)> {
    let mut tracker = OpeningTracker::default();
    let mut reports = Vec::new();
    let mut lines = Vec::new();
    for min in 0..195 {
        let now = START + min * 60;
        for k in 0..region {
            let far = format!("G{k}ABC");
            reports.push(spot(
                now - k as i64,
                (&far, Some("IO91")),
                ("W9XYZ", Some("EN61")),
            ));
        }
        reports.retain(|s| s.time >= now - 7_200);
        let mut heard = reports.clone();
        if min >= 180 {
            for k in 0..4 {
                let far = format!("DL{k}EU");
                heard.push(spot(now - 5, (&far, Some("JN58")), (ME, Some(GRID))));
            }
        }
        for k in 0..100 {
            heard.push(spot(now, (&format!("EA{k}RB"), None), ("W3LPL", None)));
        }
        lines.extend(poll(now, &heard, &mut tracker, region > 0));
    }
    lines
}

#[test]
fn steady_skimmers_are_never_a_rise() {
    for region in [5, 0] {
        let lines = steady_skimmers(region);
        claims_no_change(&lines);
        assert_eq!(
            lines[0],
            pair(
                "20m just opened toward your NE — jump on it now",
                "about 110 stations active, no two-way reports with you right now"
            )
        );
        assert_eq!(
            lines[3],
            pair(
                "20m to your NE is open — about 110 stations active, no two-way reports with you right now",
                "open for at least 3 minutes"
            )
        );
    }
}

/// Five stations heard me and I heard none: the count holds them and my own call. Two readers (the
/// main window and the TV page) ask in the second the opening starts.
#[test]
fn stations_that_only_heard_me_and_two_readers_in_one_second() {
    let mut tracker = OpeningTracker::default();
    let mut at = |secs: i64| {
        let now = START + secs;
        let heard: Vec<PathSpot> = (0..5)
            .map(|k| {
                let far = format!("DL{k}EU");
                spot(now - k, (ME, Some(GRID)), (&far, Some("JN58")))
            })
            .collect();
        poll(
            now,
            if secs == 0 { &[] } else { &heard },
            &mut tracker,
            false,
        )
    };
    assert!(at(0).is_empty());
    assert!(at(7_200).is_empty());
    let open = "20m to your NE is open — 6 stations active, no two-way reports with you right now";
    assert_eq!(
        at(7_230),
        [pair(
            "20m just opened toward your NE — jump on it now",
            "6 stations active, no two-way reports with you right now"
        )]
    );
    // The second reader knows no less than the poll half a minute later.
    let unsaid = "how long it has been open is not known";
    assert_eq!(at(7_230), [pair(open, unsaid)]);
    assert_eq!(at(7_260), [pair(open, unsaid)]);
    assert_eq!(at(7_290), [pair(open, "open for at least 1 minute")]);
    assert_eq!(
        at(7_890),
        [pair(
            "20m to your NE is open, but Nexus has no two-way reports with you right now. Try more power or another band.",
            "6 stations active"
        )]
    );
}

/// Five stations heard me and I decoded the same five, beside eight that only heard me. A band
/// change at `change` seconds clears my own decodes; the reports of who heard me stay.
fn both_ways_until(change: i64, at: &[i64]) -> Vec<Vec<(String, String)>> {
    let mut tracker = OpeningTracker::default();
    assert!(poll(START, &[], &mut tracker, false).is_empty());
    at.iter()
        .map(|&secs| {
            let now = START + secs;
            let mut heard = Vec::new();
            for k in 0..5 {
                let far = format!("DL{k}EU");
                let far = (far.as_str(), Some("JN58"));
                heard.push(spot(START + 7_190 + k, (ME, Some(GRID)), far));
                if secs < change {
                    heard.push(spot(now - k, far, (ME, Some(GRID))));
                }
            }
            for k in 0..8 {
                let far = format!("F{k}EU");
                heard.push(spot(now - k, (ME, Some(GRID)), (&far, Some("JN18"))));
            }
            poll(now, &heard, &mut tracker, false)
        })
        .collect()
}

/// The box counts the reports held now, so it may not say "yet" or "no station there": they were
/// both ways minutes ago.
#[test]
fn a_band_change_that_clears_my_decodes_does_not_deny_what_was_two_way() {
    let two_way = pair(
        "20m to your NE is open — 14 stations active, 5 both ways with you",
        "open for at least 1 minute",
    );
    let young = both_ways_until(7_350, &[7_200, 7_230, 7_290, 7_350]);
    assert_eq!(
        young[2],
        std::slice::from_ref(&two_way),
        "control: two-way before"
    );
    assert_eq!(
        young[3],
        [pair(
            "20m to your NE is open — 14 stations active, no two-way reports with you right now",
            "open for at least 2 minutes"
        )]
    );
    let old = both_ways_until(8_130, &[7_200, 7_230, 7_290, 7_890, 8_130]);
    assert_eq!(old[2], [two_way], "control: two-way before");
    assert_eq!(old[3], [], "a two-way opening needs no warning");
    assert_eq!(
        old[4],
        [pair(
            "20m to your NE is open, but Nexus has no two-way reports with you right now. Try more power or another band.",
            "14 stations active"
        )]
    );
}

/// 6 m opened by my own decodes alone, then a band change clears them. The tracker holds the
/// opening on for minutes, with no station and no bearing left (which would read as N).
#[test]
fn an_opening_with_no_station_left_has_no_line() {
    let mut tracker = OpeningTracker::default();
    let mut held_empty = 0;
    for secs in [0, 7_200, 7_230, 7_260, 7_290, 7_320, 7_500, 7_800, 7_860] {
        let now = START + secs;
        let mut heard = Vec::new();
        if (7_200..7_290).contains(&secs) {
            for k in 0..5 {
                let far = format!("W4{k}ES");
                let mut s = spot(now - k, (&far, Some("EM73")), (ME, Some(GRID)));
                s.band = Band::B6;
                heard.push(s);
            }
        }
        let wx = SpaceWx::default();
        let views = detect_openings_tracked(ME, GRID, now, &heard, &wx, &mut tracker, false);
        held_empty += views.iter().filter(|o| o.stations == 0).count();
        let lines: Vec<String> = generate_insights(now, &wx, None, &[], &views, None, None)
            .into_iter()
            .filter(|i| i.band.as_deref() == Some("6m"))
            .map(|i| i.plain)
            .collect();
        match secs {
            7_230 => assert_eq!(lines, ["6m just opened toward your S — jump on it now"]),
            7_260 => assert_eq!(lines.len(), 1, "control: a line while there are stations"),
            _ => assert_eq!(lines, [""; 0], "at {secs} s"),
        }
    }
    assert!(held_empty >= 3, "control: the tracker held it empty");
}
