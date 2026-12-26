//! An opening alert is news, once: the whole path the app runs (the region buffer, the detector,
//! the tracker, what the screens get), over hours of made-up traffic. No network, no clock.

use propagation::model::{Band, PathSpot, SpaceWx};
use propagation::{
    detect_openings_tracked, Feeds, Listening, LiveSpots, OpeningEpisode, OpeningTracker,
    OpeningView, Standing,
};
use std::collections::{HashMap, HashSet};

/// The feeds of a station whose cluster is off.
const REGION: Feeds = Feeds {
    region: true,
    rbn: false,
    nodes: false,
};
const START: i64 = 1_700_000_000;
const ME: &str = "N0CALL";
const GRID: &str = "EN52";
const POLL: i64 = 60;
const NEAR: [&str; 4] = ["EN61", "EN43", "EM59", "EN50"];
const DX: [&str; 4] = ["JN58", "IO91", "PM95", "GG66"];
const ES: [&str; 4] = ["FM18", "EL98", "DM79", "FN42"];

/// Reports a minute, by hours since the start.
type Level = fn(f64) -> f64;

fn steady(_: f64) -> f64 {
    8.0
}
fn off(_: f64) -> f64 {
    0.0
}

/// A made-up station and its surroundings.
struct Shack {
    /// The region feed's traffic, per band.
    region: Vec<(Band, Level)>,
    /// The region feed's traffic between neighbours, per band.
    local: Vec<(Band, Level)>,
    /// CW stations the skimmers hear on 20 m, all the time.
    skimmed: usize,
    /// Stations the operator's receiver decodes, per band.
    own: Vec<(Band, Level)>,
    /// The band and mode the operator listens on.
    on: fn(f64) -> (Band, &'static str),
    /// Receivers that report the operator's own signal, every five minutes.
    hear_me: Level,
    /// The feeds reconnect every nine minutes: never there for ten at a stretch.
    flaps: bool,
    /// Hours in which every feed is dead.
    lost: Option<(f64, f64)>,
    /// Hours in which the feeds stay connected and send nothing.
    mute: Option<(f64, f64)>,
    /// The hour at which the clock is set back an hour.
    set_back: Option<f64>,
    /// Hours in which the computer sleeps.
    asleep: Option<(f64, f64)>,
    /// How many reports the region buffer holds. A busy grid fills it in minutes.
    cap: usize,
    seed: u64,
}

impl Default for Shack {
    fn default() -> Self {
        Self {
            region: vec![],
            local: vec![],
            skimmed: 0,
            own: vec![],
            on: |_| (Band::B20, "FT8"),
            hear_me: off,
            flaps: false,
            lost: None,
            mute: None,
            set_back: None,
            asleep: None,
            cap: 60_000,
            seed: 1,
        }
    }
}

/// What the app said, poll by poll.
struct Said {
    polls: Vec<(f64, Vec<OpeningView>)>,
    log: Vec<OpeningEpisode>,
}

impl Said {
    /// The openings announced as new: band and hour.
    fn alerts(&self) -> Vec<(String, f64)> {
        let fresh = |o: &&OpeningView| o.is_new && o.onset_secs == 0;
        self.polls
            .iter()
            .flat_map(|(h, os)| os.iter().filter(fresh).map(|o| (o.band.clone(), *h)))
            .collect()
    }
    /// Polls that list a band with no station.
    fn listed_empty(&self) -> Vec<(f64, String)> {
        let empty = |o: &&OpeningView| o.stations == 0;
        self.polls
            .iter()
            .flat_map(|(h, os)| os.iter().filter(empty).map(|o| (*h, o.band.clone())))
            .collect()
    }
    fn listed(&self, band: &str, from: f64, to: f64) -> (usize, usize) {
        let span = self.polls.iter().filter(|(h, _)| *h >= from && *h <= to);
        let on = span
            .clone()
            .filter(|(_, os)| os.iter().any(|o| o.band == band));
        (on.count(), span.count())
    }
}

impl Shack {
    fn run(&self, hours: f64) -> Said {
        let mut x = self.seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut u = move || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x >> 11) as f64 / (1u64 << 53) as f64
        };
        let wx = SpaceWx {
            sfi: 160.0,
            kp: 2.0,
            ..SpaceWx::default()
        };
        let path =
            |time, tx: String, txg: Option<&str>, rx: String, rxg: Option<&str>, band| PathSpot {
                time,
                tx_call: tx,
                tx_grid: txg.map(str::to_string),
                rx_call: rx,
                rx_grid: rxg.map(str::to_string),
                band,
                mode: None,
                snr: None,
                freq_mhz: None,
            };
        let mut region = LiveSpots::new(self.cap);
        // One row per station at its latest time, as the app's own buffers keep them.
        let mut spots: HashMap<usize, i64> = HashMap::new();
        let mut roster: HashMap<usize, i64> = HashMap::new();
        let mut live = LiveSpots::default();
        let mut tracker = OpeningTracker::default();
        let mut said = Said {
            polls: vec![],
            log: vec![],
        };
        let mut on = (self.on)(0.0);
        for k in 1..=(hours * 3600.0) as i64 / POLL {
            let h = (k * POLL) as f64 / 3600.0;
            let back = self.set_back.is_some_and(|at| h >= at);
            let now = START + k * POLL - if back { 3600 } else { 0 };
            if self.asleep.is_some_and(|(a, b)| h >= a && h < b) {
                continue;
            }
            let lost = self.lost.is_some_and(|(a, b)| h >= a && h < b);
            let connected = !(lost || self.flaps && k % 9 == 0);
            let up = connected && !self.mute.is_some_and(|(a, b)| h >= a && h < b);
            for &(band, level) in self.region.iter().filter(|_| up) {
                // Independent reports: a Poisson count, one minute's worth.
                let (floor, mut p) = ((-level(h)).exp(), u());
                while p > floor {
                    let (n, f) = ((u() * 9.0) as usize, (u() * 40.0) as usize);
                    let far = if band.is_vhf() { &ES } else { &DX };
                    let (near, dx) = (format!("W9N{n}"), format!("F{f}AR"));
                    let (ng, fg) = (Some(NEAR[n % 4]), Some(far[f % 4]));
                    region.push(if u() < 0.5 {
                        path(now, dx, fg, near, ng, band)
                    } else {
                        path(now, near, ng, dx, fg, band)
                    });
                    p *= u();
                }
            }
            for &(band, level) in self.local.iter().filter(|_| up) {
                for n in 0..level(h) as usize {
                    let (tx, rx) = (format!("W9N{}", n % 9), format!("W9N{}", (n + 1) % 9));
                    let (tg, rg) = (Some(NEAR[n % 4]), Some(NEAR[(n + 1) % 4]));
                    region.push(path(now, tx, tg, rx, rg, band));
                }
            }
            region.trim_older_than(now - 7800);
            for s in 0..self.skimmed {
                if up && u() < 0.3 {
                    spots.insert(s, now);
                }
            }
            spots.retain(|_, t| now - *t < 1200);
            if (self.on)(h) != on {
                on = (self.on)(h);
                roster.clear();
            }
            let decodes = self.own.iter().find(|(b, _)| *b == on.0);
            let decodes = decodes.map_or(0, |(_, l)| l(h) as usize);
            for s in 0..decodes {
                // Each of them is somebody else after twenty minutes, not all at once.
                if on.1 == "FT8" && u() < 0.5 {
                    roster.insert(s + (k as usize + s) / 20 * 100, now);
                }
            }
            if up && k % 5 == 0 {
                for s in 0..(self.hear_me)(h) as usize {
                    let rx = Some(DX[s % 4]);
                    live.push(path(now, ME.into(), Some(GRID), format!("R{s}X"), rx, on.0));
                }
            }

            // What the operator decoded comes back as a report on the own-call feed.
            for (s, _) in roster
                .iter()
                .filter(|(s, t)| up && **t == now && (*s + k as usize).is_multiple_of(3))
            {
                let far = if on.0.is_vhf() { &ES } else { &DX };
                let (tx, tg) = (format!("F{s}OW"), Some(far[s % 4]));
                live.push(path(now, tx, tg, ME.into(), Some(GRID), on.0));
            }

            let mut all = live.recent(now, 7200);
            let reg = region.recent(now, 7200);
            let regional = !reg.is_empty();
            all.extend(reg);
            all.extend(
                roster
                    .iter()
                    .filter(|(_, t)| now - **t < 7200)
                    .map(|(s, t)| {
                        let far = if on.0.is_vhf() { &ES } else { &DX };
                        path(
                            *t,
                            format!("F{s}OW"),
                            Some(far[s % 4]),
                            ME.into(),
                            Some(GRID),
                            on.0,
                        )
                    }),
            );
            all.extend(
                spots.iter().map(|(s, t)| {
                    path(*t, format!("K{s}CW"), None, "W3LPL".into(), None, Band::B20)
                }),
            );
            let listening = Listening {
                band: on.0,
                mode: on.1.into(),
            };
            let views = detect_openings_tracked(
                ME,
                GRID,
                now,
                &all,
                &wx,
                &mut tracker,
                regional,
                Feeds {
                    region: connected,
                    rbn: connected && self.skimmed > 0,
                    nodes: false,
                },
                Some(listening),
            );
            said.polls.push((h, views));
            said.log.extend(tracker.drain_closed());
        }
        said.log
            .extend(tracker.close_all(START + (hours * 3600.0) as i64));
        said
    }
}

fn es_from_4_to_12(h: f64) -> f64 {
    if (4.0..12.0).contains(&h) {
        10.0
    } else {
        0.0
    }
}

#[test]
fn a_band_open_all_day_is_never_announced() {
    for (what, region, own, skimmed, cap) in [
        ("no feeds, own decodes only", off as Level, 20.0, 0, 60_000),
        ("skimmers only", off, 20.0, 60, 60_000),
        ("a quiet grid", steady, 20.0, 0, 60_000),
        ("a quiet grid and skimmers", steady, 20.0, 60, 60_000),
        (
            "a busy grid: the buffer holds a quarter of an hour",
            steady,
            0.0,
            0,
            120,
        ),
        ("a busy grid and skimmers", steady, 20.0, 60, 120),
    ] {
        let said = Shack {
            region: vec![(Band::B20, region)],
            own: vec![(Band::B20, if own > 0.0 { |_| 20.0 } else { off })],
            skimmed,
            cap,
            ..Shack::default()
        }
        .run(24.0);
        assert_eq!(said.alerts(), vec![], "{what}");
        let (on, all) = said.listed("20m", 1.0, 24.0);
        assert!(
            on * 100 >= all * 98,
            "{what}: open, so listed: {on} of {all}"
        );
        assert!(
            said.log.len() <= 1,
            "{what}: {} log entries",
            said.log.len()
        );
    }
}

#[test]
fn chance_alone_is_never_announced() {
    for seed in 1..=8 {
        for level in [(|_| 0.5) as Level, |_| 2.0, |_| 6.0] {
            let said = Shack {
                region: vec![(Band::B20, level)],
                seed,
                ..Shack::default()
            }
            .run(10.0);
            assert_eq!(
                said.alerts(),
                vec![],
                "seed {seed}, {} a minute",
                level(0.0)
            );
        }
    }
}

#[test]
fn an_eight_hour_opening_is_announced_once_logged_once_and_listed_throughout() {
    let said = Shack {
        region: vec![(Band::B20, steady), (Band::B6, es_from_4_to_12)],
        ..Shack::default()
    }
    .run(15.0);
    let alerts = said.alerts();
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert_eq!(alerts[0].0, "6m");
    assert!((4.0..4.25).contains(&alerts[0].1), "{alerts:?}");
    let (on, all) = said.listed("6m", 4.25, 12.0);
    assert_eq!(on, all, "listed for all of it");
    let (on, _) = said.listed("6m", 12.5, 15.0);
    assert_eq!(on, 0, "and gone when the activity has ended");
    let six: Vec<_> = said.log.iter().filter(|e| e.band == "6m").collect();
    assert_eq!(six.len(), 1, "one log entry");
    assert!(six[0].onset_known);
    assert!((7 * 3600..9 * 3600).contains(&six[0].duration_secs));
}

/// The neighbours an opening brought to 6 m go on talking to each other: that is no opening.
#[test]
fn an_opening_on_six_metres_ends_with_its_distances() {
    let said = Shack {
        region: vec![(Band::B20, steady), (Band::B6, es_from_4_to_12)],
        local: vec![(Band::B6, |h| if h >= 4.0 { 3.0 } else { 0.0 })],
        ..Shack::default()
    }
    .run(15.0);
    assert_eq!(said.alerts().len(), 1, "{:?}", said.alerts());
    assert_eq!(said.listed("6m", 12.5, 15.0).0, 0);
}

#[test]
fn a_band_that_was_open_before_you_came_to_it_is_listed_and_not_announced() {
    // 10 m and 15 m are full of stations all day; only your own receiver can tell.
    let said = Shack {
        region: vec![(Band::B20, steady)],
        own: vec![
            (Band::B20, |_| 20.0),
            (Band::B10, |_| 20.0),
            (Band::B15, |_| 20.0),
        ],
        on: |h| match h {
            h if h < 3.0 => (Band::B20, "FT8"),
            h if h < 5.0 => (Band::B10, "FT8"),
            h if h < 7.0 => (Band::B15, "FT8"),
            _ => (Band::B20, "FT8"),
        },
        ..Shack::default()
    }
    .run(9.0);
    assert_eq!(said.alerts(), vec![]);
    let (on, all) = said.listed("10m", 3.2, 5.0);
    assert_eq!(on, all, "listed while you are there");
    let ten = said.polls.iter().find(|(h, _)| *h >= 3.5).unwrap();
    let ten = ten.1.iter().find(|o| o.band == "10m").unwrap();
    assert_eq!((ten.is_new, ten.onset_secs), (false, 0));
    assert!(ten.note.contains("not known"), "{}", ten.note);
    assert!(
        said.log.iter().all(|e| e.band == "20m"),
        "coming to a band is no opening for the log"
    );
}

#[test]
fn feeds_that_come_back_after_an_hour_announce_nothing() {
    let quiet_grid = vec![(Band::B20, steady as Level), (Band::B6, |_| 3.0)];
    for (skimmed, region) in [
        (0, quiet_grid.clone()),
        (60, quiet_grid),
        (60, vec![]),
        (0, vec![]),
    ] {
        let near = region.len();
        // The connection is lost, or it stands and the server sends nothing.
        for (lost, mute) in [
            (Some((5.0, 6.0)), None),
            (None, Some((5.0, 6.0))),
            (None, Some((5.0, 6.5))),
        ] {
            let said = Shack {
                region: region.clone(),
                own: vec![(Band::B20, |_| 30.0)],
                skimmed,
                lost,
                mute,
                ..Shack::default()
            }
            .run(9.0);
            assert_eq!(
                said.alerts(),
                vec![],
                "{skimmed} skimmed, region feed on {near} bands, silent: {mute:?}"
            );
        }
    }
}

/// A feed that reconnects again and again still says what is usual.
#[test]
fn an_opening_is_news_though_the_feed_keeps_reconnecting() {
    let said = Shack {
        region: vec![
            (Band::B20, steady),
            (
                Band::B6,
                |h| if (5.0..7.0).contains(&h) { 6.0 } else { 0.0 },
            ),
        ],
        flaps: true,
        ..Shack::default()
    }
    .run(8.0);
    let alerts = said.alerts();
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert!((5.0..5.4).contains(&alerts[0].1), "{alerts:?}");
}

/// A feed switched on for the first time, or back after longer than the notes reach, brings the
/// reports of a band that was busy all along.
#[test]
fn a_feed_that_was_switched_on_announces_nothing() {
    for lost in [(0.0, 4.0), (2.0, 5.0)] {
        for skimmed in [0, 60] {
            let said = Shack {
                region: vec![(Band::B20, steady), (Band::B6, |_| 3.0)],
                own: vec![(Band::B20, |_| 6.0)],
                skimmed,
                lost: Some(lost),
                ..Shack::default()
            }
            .run(9.0);
            assert_eq!(said.alerts(), vec![], "{lost:?}, {skimmed} skimmed");
        }
    }
}

#[test]
fn an_opening_the_feeds_lost_for_an_hour_is_the_same_opening() {
    let said = Shack {
        region: vec![(Band::B20, steady), (Band::B6, es_from_4_to_12)],
        lost: Some((7.0, 8.0)),
        ..Shack::default()
    }
    .run(14.0);
    assert_eq!(said.alerts().len(), 1, "{:?}", said.alerts());
    let six: Vec<_> = said.log.iter().filter(|e| e.band == "6m").collect();
    assert_eq!(six.len(), 1);
    assert!(six[0].duration_secs > 7 * 3600, "{}", six[0].duration_secs);
    assert_eq!(
        said.listed("6m", 7.3, 8.0).0,
        0,
        "not claimed without a report"
    );
    let (on, all) = said.listed("6m", 8.3, 12.0);
    assert_eq!(on, all, "listed again with the first reports");
    let mut after = said.polls.iter().filter(|(h, _)| (8.3..12.0).contains(h));
    assert!(
        after.all(|(_, os)| os.iter().any(|o| o.band == "6m" && o.standing.is_none())),
        "as the opening it was"
    );
}

#[test]
fn starting_to_call_or_to_decode_is_no_opening() {
    let calling = Shack {
        region: vec![(Band::B15, |_| 0.5)],
        hear_me: |h| if h >= 4.0 { 40.0 } else { 0.0 },
        ..Shack::default()
    }
    .run(7.0);
    assert_eq!(calling.alerts(), vec![], "you started calling");
    let decoding = Shack {
        own: vec![(Band::B20, |_| 20.0)],
        on: |h| (Band::B20, if h < 4.0 { "CW" } else { "FT8" }),
        ..Shack::default()
    }
    .run(7.0);
    assert_eq!(decoding.alerts(), vec![], "you went from CW to FT8");
}

#[test]
fn own_decodes_alone_announce_an_opening_on_the_band_you_have_been_watching() {
    let said = Shack {
        own: vec![(
            Band::B6,
            |h| if (4.0..5.5).contains(&h) { 10.0 } else { 0.0 },
        )],
        on: |_| (Band::B6, "FT8"),
        ..Shack::default()
    }
    .run(8.0);
    assert_eq!(said.alerts().len(), 1, "{:?}", said.alerts());
}

/// A band is listed plainly at its quiet level from the start on; its opening is still news.
#[test]
fn a_morning_opening_after_a_night_of_a_few_reports_is_announced_once() {
    let said = Shack {
        region: vec![(
            Band::B20,
            |h| {
                if (5.0..17.0).contains(&h) {
                    8.0
                } else {
                    1.0
                }
            },
        )],
        ..Shack::default()
    }
    .run(22.0);
    let (on, all) = said.listed("20m", 4.0, 5.0);
    assert_eq!(on, all, "listed as open before it opens");
    let alerts = said.alerts();
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert!((5.0..5.5).contains(&alerts[0].1), "{alerts:?}");
    let known = said.log.iter().filter(|e| e.onset_known).count();
    assert_eq!(known, 1, "{:?}", said.log);
}

/// The stations heard in an opening are still held two hours later. They do not make news of the
/// next few chance reports.
#[test]
fn what_was_heard_in_an_opening_that_ended_does_not_announce_it_again() {
    for seed in 1..=8 {
        let said = Shack {
            region: vec![
                (Band::B20, steady),
                (
                    Band::B12,
                    |h| {
                        if (4.0..8.0).contains(&h) {
                            3.0
                        } else {
                            0.1
                        }
                    },
                ),
            ],
            own: vec![(
                Band::B12,
                |h| {
                    if (4.0..8.0).contains(&h) {
                        15.0
                    } else {
                        0.0
                    }
                },
            )],
            on: |_| (Band::B12, "FT8"),
            seed,
            ..Shack::default()
        }
        .run(12.0);
        let alerts = said.alerts();
        assert_eq!(alerts.len(), 1, "seed {seed}: {alerts:?}");
        assert!((4.0..4.5).contains(&alerts[0].1), "{alerts:?}");
    }
}

/// The main window asks every 30 seconds, a pop-out or another computer every 10, all of one
/// tracker. Whoever comes first takes nothing away.
#[test]
fn the_main_window_is_told_whoever_asked_first() {
    let wx = SpaceWx::default();
    let start = START + 3 * 3600;
    for (mine, theirs) in (0..30).flat_map(|m| (0..10).map(move |t| (m, t))) {
        let mut tracker = OpeningTracker::default();
        // The band's usual: two hours and more of a few reports elsewhere.
        for k in 0..=18 {
            let quiet = [report(START + k * 600, k, Band::B20)];
            let at = START + k * 600;
            detect_openings_tracked(ME, GRID, at, &quiet, &wx, &mut tracker, true, REGION, None);
        }
        let mut told = [HashSet::new(), HashSet::new()];
        for s in 0..300 {
            let spots: Vec<_> = (0..=s / 3)
                .map(|k| report(start + k * 3, k, Band::B6))
                .collect();
            for (who, due) in [(0, s % 30 == mine), (1, s % 10 == theirs)] {
                if due {
                    let at = start + s;
                    for o in detect_openings_tracked(
                        ME,
                        GRID,
                        at,
                        &spots,
                        &wx,
                        &mut tracker,
                        true,
                        REGION,
                        None,
                    ) {
                        if o.is_new {
                            told[who].insert((o.band, o.opened_utc));
                        }
                    }
                }
            }
        }
        assert_eq!((told[0].len(), told[1].len()), (1, 1), "{mine} {theirs}");
    }
}

/// One of many reports of a far station by one of five near the operator.
fn report(time: i64, k: i64, band: Band) -> PathSpot {
    PathSpot {
        time,
        tx_call: format!("F{}ES", k % 9),
        tx_grid: Some("FN42".into()),
        rx_call: format!("W9N{}", k % 5),
        rx_grid: Some("EN61".into()),
        band,
        mode: None,
        snr: None,
        freq_mhz: None,
    }
}

/// The maps draw an opening's wedge to `typical_km`: the tracker's own judgement leaves it alone.
#[test]
fn the_wedge_distance_is_the_detectors_own() {
    let spots: Vec<PathSpot> = (0..40)
        .map(|k| PathSpot {
            time: START - k * 9,
            tx_call: format!("F{k}AR"),
            tx_grid: Some(ES[k as usize % 4].into()),
            rx_call: format!("W9N{}", k % 5),
            rx_grid: Some(NEAR[k as usize % 4].into()),
            band: Band::B6,
            mode: None,
            snr: None,
            freq_mhz: None,
        })
        .collect();
    let wx = SpaceWx::default();
    let cfg = propagation::OpeningConfig {
        regional_scope: true,
        ..Default::default()
    };
    let bands = [Band::B6];
    let found = propagation::detect_openings_v2(&spots, ME, GRID, START, &wx, &cfg, &bands);
    let mut tracker = OpeningTracker::default();
    let views = detect_openings_tracked(
        ME,
        GRID,
        START,
        &spots,
        &wx,
        &mut tracker,
        true,
        REGION,
        None,
    );
    assert!(found[0].features.typical_km > 500.0);
    assert_eq!(views[0].typical_km, found[0].features.typical_km as f32);
    assert_eq!(views[0].max_km, found[0].features.max_km as f32);
}

/// An openings log written by 1.26.
#[test]
fn an_older_openings_log_loads() {
    let kept = r#"[{"band":"6m","mode":"Sporadic-E","startedUtc":1750000000,"endedUtc":1750021600,
        "durationSecs":21600,"onsetKnown":true,"peakZ":56.2,"maxKm":1850.5,"peakStations":31,
        "bearingDeg":140.0,"octant":"SE"}]"#;
    let log: Vec<OpeningEpisode> = serde_json::from_str(kept).unwrap();
    assert_eq!((log[0].band.as_str(), log[0].duration_secs), ("6m", 21600));
    let again: serde_json::Value = serde_json::to_value(&log).unwrap();
    let was: serde_json::Value = serde_json::from_str(kept).unwrap();
    let names = |v: &serde_json::Value| -> Vec<String> {
        v[0].as_object().unwrap().keys().cloned().collect()
    };
    assert_eq!(
        names(&again),
        names(&was),
        "and an older Nexus can read ours"
    );
}

fn es_4_to_6(h: f64) -> f64 {
    f64::from(u8::from((4.0..6.0).contains(&h)))
}

/// On a grid with few reports the feed says nothing for ten minutes at a time, and is there all the
/// same. An opening is told, whoever hears it, and told once although it comes and goes.
#[test]
fn a_thin_feed_neither_hides_an_opening_nor_repeats_it() {
    for (who, near, own) in [
        (
            "you hear it",
            (|h| 0.4 * es_4_to_6(h)) as Level,
            (|h| 12.0 * es_4_to_6(h)) as Level,
        ),
        ("only others hear it", |h| 0.5 * es_4_to_6(h), off),
    ] {
        for seed in 1..=12 {
            let said = Shack {
                region: vec![(Band::B20, |_| 0.1), (Band::B6, near)],
                own: vec![(Band::B6, own)],
                on: |_| (Band::B6, "FT8"),
                seed,
                ..Shack::default()
            }
            .run(8.0);
            let alerts = said.alerts();

            assert_eq!(alerts.len(), 1, "{who}, seed {seed}: {alerts:?}");
            assert!((4.0..5.0).contains(&alerts[0].1), "{alerts:?}");
        }
    }
}

/// After its last station an opening is off the list, stays off, and the log has its real length.
#[test]
fn an_opening_that_ended_does_not_come_back_and_the_log_has_its_length() {
    let said = Shack {
        region: vec![(
            Band::B6,
            |h| {
                if (4.1..4.3).contains(&h) {
                    2.0
                } else {
                    0.0
                }
            },
        )],
        own: vec![(
            Band::B6,
            |h| {
                if (4.0..4.3).contains(&h) {
                    10.0
                } else {
                    0.0
                }
            },
        )],
        on: |_| (Band::B6, "FT8"),
        ..Shack::default()
    }
    .run(9.0);
    assert_eq!(said.alerts().len(), 1, "{:?}", said.alerts());
    assert_eq!(said.listed_empty(), vec![]);
    assert_eq!(said.listed("6m", 4.65, 9.0).0, 0);
    assert_eq!(said.log.len(), 1, "{:?}", said.log);
    let mins = said.log[0].duration_secs / 60;
    assert!((14..=18).contains(&mins), "18 minutes, logged as {mins}");
}

/// The same when you change band and your own decodes go at one stroke, and when the feeds are lost
/// before the opening has ended.
#[test]
fn no_band_is_listed_without_a_station() {
    let left = Shack {
        region: vec![(Band::B20, steady)],
        own: vec![(Band::B6, |h| if h >= 4.0 { 12.0 } else { 0.0 })],
        on: |h| (if h < 4.1 { Band::B6 } else { Band::B20 }, "FT8"),
        ..Shack::default()
    }
    .run(6.0);
    let lost = Shack {
        region: vec![(Band::B6, |h| 6.0 * es_4_to_6(h))],
        lost: Some((4.4, 7.0)),
        ..Shack::default()
    }
    .run(10.0);
    for said in [&left, &lost] {
        assert_eq!(said.alerts().len(), 1, "{:?}", said.alerts());
        assert_eq!(said.listed_empty(), vec![]);
        assert_eq!(said.listed("6m", 4.7, 10.0).0, 0);
        let six = said.log.iter().find(|e| e.band == "6m").unwrap();
        assert!(six.duration_secs <= 30 * 60, "{}", six.duration_secs);
    }
}

/// One station at a time through the night is no open band; three in ten minutes are.
#[test]
fn a_nearly_dead_band_is_not_listed_as_open() {
    for (what, region, own) in [
        ("6 reports an hour", (|_| 0.1) as Level, off as Level),
        ("one station heard", off, |_| 1.0),
        ("both", |_| 0.1, |_| 1.0),
    ] {
        let said = Shack {
            region: vec![(Band::B20, region)],
            own: vec![(Band::B20, own)],
            ..Shack::default()
        }
        .run(10.0);
        let (on, all) = said.listed("20m", 1.0, 10.0);
        assert!(on * 50 <= all, "{what}: {on} of {all}");
    }
    let said = Shack {
        own: vec![(Band::B20, |_| 5.0)],
        ..Shack::default()
    }
    .run(10.0);
    let (on, all) = said.listed("20m", 1.0, 10.0);
    assert_eq!(on, all, "control: five stations are listed");
}

/// What is said of a band that is only listed: nothing of its usual until that is known, then
/// that it is no more than that. An opening has no such words.
#[test]
fn a_listed_band_says_what_is_known_of_its_usual() {
    let said = Shack {
        region: vec![(Band::B20, steady), (Band::B6, es_from_4_to_12)],
        ..Shack::default()
    }
    .run(10.0);
    for (h, os) in &said.polls {
        for o in os {
            let want = match (o.band.as_str(), *h) {
                ("6m", _) => None,
                (_, h) if h < 1.3 => Some(Standing::Unknown),
                (_, h) if h > 1.6 => Some(Standing::Usual),
                _ => continue,
            };
            assert_eq!(o.standing, want, "{} at {h}", o.band);
            if let Some(s) = want {
                assert_eq!(o.note, s.words());
            }
        }
    }
    assert!(said.polls.last().unwrap().1.len() == 2, "control");
}

/// The usual is that of the last two hours, not of the whole day.
#[test]
fn an_evening_opening_after_a_quiet_spell_is_news_though_the_morning_was_as_busy() {
    let said = Shack {
        region: vec![(
            Band::B20,
            |h| {
                if (6.0..10.0).contains(&h) {
                    0.5
                } else {
                    10.0
                }
            },
        )],
        ..Shack::default()
    }
    .run(12.0);
    let alerts = said.alerts();
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert!((10.0..10.5).contains(&alerts[0].1), "{alerts:?}");
}

/// A band that comes up over an hour and a half is held against what it was before it began to.
#[test]
fn a_slow_opening_is_news() {
    for seed in 1..=6 {
        let said = Shack {
            region: vec![(Band::B20, |h| 1.0 + 6.0 * ((h - 4.0) / 1.5).clamp(0.0, 1.0))],
            seed,
            ..Shack::default()
        }
        .run(8.0);
        let alerts = said.alerts();
        assert_eq!(alerts.len(), 1, "seed {seed}: {alerts:?}");
        assert!((4.2..5.5).contains(&alerts[0].1), "{alerts:?}");
    }
}

/// Twelve minutes on each band in turn: the first minutes there are no measure of it.
#[test]
fn going_back_and_forth_between_two_open_bands_announces_neither() {
    for seed in 1..=4 {
        let said = Shack {
            own: vec![(Band::B20, |_| 25.0), (Band::B15, |_| 25.0)],
            on: |h| {
                let turn = (h * 5.0) as i64 % 2 == 0;
                (if turn { Band::B20 } else { Band::B15 }, "FT8")
            },
            seed,
            ..Shack::default()
        }
        .run(9.0);
        assert_eq!(said.alerts(), vec![], "seed {seed}");
    }
}

#[test]
fn a_band_open_at_the_start_is_in_the_log_with_its_start_unknown() {
    let said = Shack {
        region: vec![(Band::B20, |h| if h < 5.0 { 8.0 } else { 0.0 })],
        ..Shack::default()
    }
    .run(8.0);
    assert_eq!(said.log.len(), 1, "{:?}", said.log);
    assert!(!said.log[0].onset_known);
    let hours = said.log[0].duration_secs as f64 / 3600.0;
    assert!((4.7..5.1).contains(&hours), "{hours}");
}

/// A sleep says nothing of a band. One that is as it was is told of soon after waking when it opens;
/// one that opened meanwhile is listed, and not announced as just opened, however busy it was before.
#[test]
fn after_a_sleep_an_opening_is_news_and_what_opened_meanwhile_is_not() {
    for woke in [4.0, 5.0] {
        let day = |six: Level| Shack {
            region: vec![
                (Band::B20, steady),
                (Band::B15, |h| if h >= 3.5 { 8.0 } else { 2.0 }),
                (Band::B6, six),
            ],
            asleep: Some((3.0, woke)),
            ..Shack::default()
        };
        let later = day(|h| if (5.6..7.0).contains(&h) { 6.0 } else { 0.0 }).run(8.0);
        let alerts = later.alerts();
        assert_eq!(alerts.len(), 1, "awake at {woke}: {alerts:?}");
        assert!((5.6..5.8).contains(&alerts[0].1), "{alerts:?}");
        let meanwhile = day(|h| if (3.5..7.0).contains(&h) { 6.0 } else { 0.0 }).run(8.0);
        assert_eq!(meanwhile.alerts(), vec![], "awake at {woke}");
        let (on, all) = meanwhile.listed("6m", 5.3, 7.0);
        assert_eq!(on, all);
    }
}

/// The clock set back an hour: what was noted before still says what is usual.
#[test]
fn an_opening_after_the_clock_was_set_back_is_news() {
    let said = Shack {
        region: vec![
            (Band::B20, steady),
            (
                Band::B6,
                |h| if (5.0..7.0).contains(&h) { 6.0 } else { 0.0 },
            ),
        ],
        set_back: Some(4.0),
        ..Shack::default()
    }
    .run(8.0);
    let mut alerts = said.alerts();
    alerts.retain(|(band, _)| band == "6m");
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    assert!((5.0..5.3).contains(&alerts[0].1), "{alerts:?}");
}

/// Two windows read one tracker. One that had to fetch took the time before it did, and is judged
/// after the other: that is no clock set back, and hides no opening.
#[test]
fn a_window_that_fetched_and_is_judged_late_hides_no_opening() {
    for late in [0, 1, 7, 120] {
        let mut tracker = OpeningTracker::default();
        let mut told = HashSet::new();
        for k in 1..=6 * 360 {
            let mut ask = |at: i64| {
                let heard: Vec<PathSpot> = (0..8)
                    .filter(|_| k > 4 * 360)
                    .map(|s| PathSpot {
                        time: at - s,
                        tx_call: format!("K4{s}ES"),
                        tx_grid: Some("EL98".into()),
                        rx_call: ME.into(),
                        rx_grid: Some(GRID.into()),
                        band: Band::B6,
                        mode: None,
                        snr: None,
                        freq_mhz: None,
                    })
                    .collect();
                let listening = Listening {
                    band: Band::B6,
                    mode: "FT8".into(),
                };
                for o in detect_openings_tracked(
                    ME,
                    GRID,
                    at,
                    &heard,
                    &SpaceWx::default(),
                    &mut tracker,
                    false,
                    REGION,
                    Some(listening),
                ) {
                    if o.is_new {
                        told.insert(o.opened_utc);
                    }
                }
            };
            let now = START + k * 10;
            ask(now);
            // Every five minutes the main window fetches; the other is answered meanwhile.
            if late > 0 && k % 30 == 0 {
                ask(now - late);
            }
        }
        assert_eq!(told.len(), 1, "{late} s late: {told:?}");
    }
}

/// What you decode yourself is judged against what you decoded yourself, where the feed of others'
/// reports has not been there long enough to know what is usual with it.
#[test]
fn an_opening_you_decode_yourself_is_news_soon_after_a_feed_came() {
    for (what, lost) in [
        ("away 45 minutes", (3.25, 4.0)),
        ("away an hour", (3.0, 4.0)),
        ("switched on in mid-session", (0.0, 4.0)),
    ] {
        for opens in [4.3, 4.5, 5.0] {
            let own: Level = match opens {
                4.3 => |h| if (4.3..6.0).contains(&h) { 10.0 } else { 0.0 },
                4.5 => |h| if (4.5..6.0).contains(&h) { 10.0 } else { 0.0 },
                _ => |h| if (5.0..6.0).contains(&h) { 10.0 } else { 0.0 },
            };
            let said = Shack {
                region: vec![(Band::B20, |_| 0.5)],
                own: vec![(Band::B6, own)],
                on: |_| (Band::B6, "FT8"),
                lost: Some(lost),
                ..Shack::default()
            }
            .run(8.0);
            let alerts = said.alerts();
            assert_eq!(alerts.len(), 1, "{what}, opens at {opens}: {alerts:?}");
            assert!((opens..opens + 0.3).contains(&alerts[0].1), "{alerts:?}");
        }
    }
}

/// Such an opening ends with your own decodes. The others' reports the feed brings all day are not
/// part of it, and do not keep it open.
#[test]
fn an_opening_you_decoded_yourself_ends_though_the_feed_goes_on() {
    let said = Shack {
        region: vec![(Band::B20, steady)],
        own: vec![(
            Band::B20,
            |h| if (4.5..5.5).contains(&h) { 60.0 } else { 6.0 },
        )],
        lost: Some((0.0, 4.0)),
        ..Shack::default()
    }
    .run(9.0);
    let alerts = said.alerts();
    assert_eq!(alerts.len(), 1, "{alerts:?}");
    let known: Vec<_> = said.log.iter().filter(|e| e.onset_known).collect();
    assert_eq!(known.len(), 1, "{:?}", said.log);
    let mins = known[0].duration_secs / 60;
    assert!(
        (40..=80).contains(&mins),
        "an hour, logged as {mins}: {alerts:?}"
    );
}

/// A quiet band's stations come and go; its row does not go with each of them. For the ten minutes
/// it stays without them it says so, is not NEW, and still has the stations it was last listed with.
#[test]
fn a_quiet_band_stays_on_the_list_between_its_stations() {
    for seed in 1..=6 {
        let said = Shack {
            region: vec![(Band::B15, |_| 1.0)],
            seed,
            ..Shack::default()
        }
        .run(12.0);
        let rows: Vec<Option<&OpeningView>> = said
            .polls
            .iter()
            .filter(|(h, _)| *h > 2.0)
            .map(|(_, os)| os.iter().find(|o| o.band == "15m"))
            .collect();
        let back = rows
            .windows(2)
            .filter(|w| w[0].is_none() && w[1].is_some())
            .count();
        assert!(back <= 6, "seed {seed}: it came back {back} times");
        let quiet: Vec<_> = rows
            .iter()
            .flatten()
            .filter(|o| o.standing == Some(Standing::Quiet))
            .collect();
        assert!(!quiet.is_empty(), "control");
        for o in quiet {
            assert!(!o.is_new && o.stations > 0);
            assert_eq!(o.note, Standing::Quiet.words());
        }
        assert_eq!(said.listed_empty(), vec![]);
    }
}
