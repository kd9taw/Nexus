//! What a band's row says after an opening is held against what is true on the air: made-up
//! evenings in which the band, the feeds, the radio and the computer change at random, and the test
//! knows what the band really does. No network, no clock.

use propagation::model::{Band, PathSpot, SpaceWx};
use propagation::{
    detect_openings_tracked, Feeds, Listening, LiveSpots, OpeningTracker, Receiver, Standing,
};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const START: i64 = 1_700_000_000;
const ME: &str = "N0CALL";
const GRID: &str = "EN52";
const NEAR: [&str; 4] = ["EN61", "EN43", "EM59", "EN50"];
const DX: [&str; 4] = ["JN58", "IO91", "PM95", "GG66"];
const ES: [&str; 4] = ["FM18", "EL98", "DM79", "FN42"];

/// The opening begins here: the band's usual is known by then.
const OPENS: usize = 150;
/// What Nexus can only count shows once its ten minutes are full. What it is told of (band, mode,
/// a feed, sound, rig control, a sleep) has no such delay.
const DELAY: usize = 15;
/// So long after it, the row is that of any other band.
const AFTER: usize = 120;

/// One thing that changes.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Change {
    /// The band: 0 closed, 1 its usual, 4 an opening, and what is between.
    Height(f64),
    /// The operator is on it, or on 20 m.
    OnBand(bool),
    /// In FT4, where few are, or in FT8.
    Ft4(bool),
    Region(bool),
    Skimmers(bool),
    /// The feeds stay connected and send nothing.
    Mute(bool),
    /// The radio with its sound; and one that is off while the sound interface runs on.
    Radio(bool),
    DeadRadio(bool),
    RigControl(bool),
    /// The computer sleeps for so many minutes.
    Sleep(usize),
    /// The clock is set by so many seconds.
    Clock(i64),
    Restart,
}
use Change::*;

struct Evening {
    band: Band,
    /// Far stations the operator decodes when the band is as usual, and reports of others a minute.
    own: f64,
    region: f64,
    skimmers: f64,
    /// The region feed's reports a minute from 20 m, which is always the same.
    elsewhere: f64,
    changes: Vec<(usize, Change)>,
    minutes: usize,
    seed: u64,
}

/// One minute's row after the opening was announced.
#[derive(Clone, Copy, Debug)]
struct Row {
    minute: usize,
    /// `None` = off the list, `Some(None)` = an opening.
    says: Option<Option<Standing>>,
    untrue: bool,
}

struct Random(u64);
impl Random {
    fn u(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }
    fn count(&mut self, mean: f64) -> usize {
        let (floor, mut p, mut n) = ((-mean).exp(), self.u(), 0);
        while p > floor {
            p *= self.u();
            n += 1;
        }
        n
    }
    fn one_of<T: Copy>(&mut self, of: &[T]) -> T {
        of[(self.u() * of.len() as f64) as usize]
    }
}

/// `usual` as the band stands at `height`: an opening brings stations to a dead band too.
fn level(usual: f64, least: f64, height: f64) -> f64 {
    if height > 1.0 {
        usual + (height - 1.0) / 3.0 * (3.0 * usual).max(least)
    } else {
        usual * height
    }
}

fn spot(
    time: i64,
    tx: String,
    txg: Option<&str>,
    rx: String,
    rxg: Option<&str>,
    band: Band,
) -> PathSpot {
    PathSpot {
        time,
        tx_call: tx,
        tx_grid: txg.map(str::to_string),
        rx_call: rx,
        rx_grid: rxg.map(str::to_string),
        band,
        mode: None,
        snr: None,
        freq_mhz: None,
    }
}

impl Evening {
    fn run(&self) -> Vec<Row> {
        let mut r = Random(self.seed);
        let far = if self.band.is_vhf() { ES } else { DX };
        let wx = SpaceWx {
            sfi: 160.0,
            kp: 2.0,
            ..SpaceWx::default()
        };
        let (mut feeds, mut tracker) = (LiveSpots::new(60_000), OpeningTracker::default());
        // The stations on the air, in FT8 and in FT4; those decoded, with the time.
        let mut air: [Vec<usize>; 2] = [vec![], vec![]];
        let mut roster: HashMap<usize, i64> = HashMap::new();
        // The same by the test's own clock.
        let mut decoded: HashMap<usize, usize> = HashMap::new();
        let (mut next, mut clock, mut asleep_until) = (0, 0, 0);
        let (mut height, mut on, mut ft4) = (1.0, true, false);
        let (mut region, mut skimmers, mut mute) = (self.region > 0.0, self.skimmers > 0.0, false);
        let (mut radio, mut dead, mut rig) = (true, false, true);
        // When something last changed that Nexus is not told of, and when anything but the band did.
        let (mut untold, mut changed, mut announced) = (0, 0, None);
        // The last minute it stood as an opening, and the last at which Nexus could not know.
        let (mut opening, mut unsure) = (0, 0);
        let mut rows = vec![];
        for minute in 1..=self.minutes {
            for (_, change) in self.changes.iter().filter(|(at, _)| *at == minute) {
                match *change {
                    Height(h) => height = h,
                    OnBand(b) => on = b,
                    Ft4(b) => ft4 = b,
                    Region(b) => region = b && self.region > 0.0,
                    Skimmers(b) => skimmers = b && self.skimmers > 0.0,
                    Mute(b) => mute = b,
                    Radio(b) => radio = b,
                    DeadRadio(b) => dead = b,
                    RigControl(b) => rig = b,
                    Sleep(m) => asleep_until = minute + m,
                    Clock(s) => {
                        clock += s;
                        // What it heard has the wrong time now.
                        decoded.clear();
                    }
                    Restart => (tracker, announced) = (OpeningTracker::default(), None),
                }
                if matches!(change, OnBand(_) | Ft4(_) | Restart) {
                    roster.clear();
                    decoded.clear();
                }
                if matches!(change, Height(_) | Mute(_) | DeadRadio(_) | Radio(_)) {
                    untold = minute;
                }
                if !matches!(change, Height(_) | RigControl(_)) {
                    changed = changed.max(minute).max(asleep_until);
                }
                // The hour before comes round again.
                if let Clock(s) = *change {
                    changed = changed.max(minute + (-s / 60).max(0) as usize);
                }
            }
            let now = START + minute as i64 * 60 + clock;
            for (mode, air) in air.iter_mut().enumerate() {
                let want = level(self.own, 20.0, height) / if mode == 1 { 8.0 } else { 1.0 };
                let mut have = air.len() as f64;
                air.retain(|_| {
                    let goes = r.u() < if have > 1.3 * want + 1.0 { 0.25 } else { 0.01 };
                    have -= goes as usize as f64;
                    !goes
                });
                for _ in 0..r.count((want - have).max(0.0) * 0.3) {
                    next += 1;
                    air.push(next);
                }
            }
            if minute < asleep_until {
                continue;
            }
            // What an opening brings at least; a feed of a report or two an hour does not show it.
            let few = if self.region < 0.1 { 0.0 } else { 4.0 };
            for (up, a_minute, grids) in [
                (region, level(self.region, few, height), true),
                (skimmers, level(self.skimmers, 2.0, height), false),
            ] {
                for (rate, band) in [(a_minute, self.band), (self.elsewhere, Band::B20)] {
                    for _ in 0..if up && !mute { r.count(rate) } else { 0 } {
                        let (n, f) = ((r.u() * 9.0) as usize, (r.u() * 40.0) as usize);
                        let (near, dx) = (format!("W9N{n}"), format!("F{f}AR"));
                        let there = if band == Band::B20 { DX } else { far };
                        let (ng, fg) = (Some(NEAR[n % 4]), Some(there[f % 4]));
                        feeds.push(match (grids, r.u() < 0.5) {
                            (false, _) => spot(now, dx, None, near, None, band),
                            (_, true) => spot(now, dx, fg, near, ng, band),
                            (_, false) => spot(now, near, ng, dx, fg, band),
                        });
                    }
                }
            }
            feeds.trim_older_than(now - 7800);
            if on && radio && !dead {
                for &station in &air[ft4 as usize] {
                    if r.u() < 0.5 {
                        roster.insert(station, now);
                        decoded.insert(station, minute);
                    }
                }
            }
            let mut all = feeds.recent(now, 7200);
            let scope = !all.is_empty();
            all.extend(
                roster
                    .iter()
                    .filter(|(_, t)| now - **t < 7200)
                    .map(|(n, t)| {
                        let to = (ME.to_string(), Some(GRID));
                        spot(
                            *t,
                            format!("K{}O{n}", n % 10),
                            Some(far[n % 4]),
                            to.0,
                            to.1,
                            self.band,
                        )
                    }),
            );
            let hears = tracker.hears(Receiver {
                radio: 1,
                level: if radio { 0.02 } else { 0.0 },
                cat_ok: Some(rig && radio),
                decoded: roster.values().any(|t| now - t < 600),
                transmitting: false,
            });
            let connected = Feeds {
                region,
                rbn: skimmers,
                nodes: false,
            };
            let listening = Listening {
                band: if on { self.band } else { Band::B20 },
                mode: if ft4 { "FT4" } else { "FT8" }.into(),
            };
            let listening = Some(listening).filter(|_| hears);
            let views = detect_openings_tracked(
                ME,
                GRID,
                now,
                &all,
                &wx,
                &mut tracker,
                scope,
                connected,
                listening,
            );
            let row = views.iter().find(|o| o.band == self.band.label());
            if row.is_some_and(|o| o.is_new) {
                announced = announced.or(Some(minute));
            }
            if announced.is_none() {
                continue;
            }
            let heard = decoded.values().filter(|at| minute - **at < 10).count();
            let settled = minute - untold >= DELAY;
            let says = row.map(|o| o.standing);
            if says == Some(None) {
                opening = minute;
            } else if minute - opening >= AFTER {
                announced = None;
                continue;
            }
            let all_there = self.own > 0.0 && on && !ft4 && radio && !dead && !mute;
            let all_there = all_there && region == (self.region > 0.0);
            let all_there = all_there && skimmers == (self.skimmers > 0.0);
            if !all_there || height > 1.0 || says != Some(Some(Standing::Unknown)) {
                unsure = minute;
            }
            let untrue = match says {
                None => false,
                Some(None | Some(Standing::Above)) => settled && height <= 1.0,
                Some(Some(Standing::Usual)) => settled && height >= 3.0,
                // With everything there and the band at its usual, for longer than chance does it. (A
                // receiver that usually decodes nobody there does not show that it hears.)
                Some(Some(Standing::Unknown)) => minute > unsure.max(changed) + DELAY,
                // Three far stations are enough to list a band.
                Some(Some(Standing::Quiet)) => heard >= 6,
            };
            rows.push(Row {
                minute,
                says,
                untrue,
            });
        }
        rows
    }
}

fn name(says: Option<Option<Standing>>) -> &'static str {
    match says {
        None => "not listed",
        Some(None) => "an opening",
        Some(Some(s)) => s.words(),
    }
}

/// A random evening: an opening, then something else every few minutes.
fn walk(seed: u64) -> Evening {
    let mut r = Random(seed);
    let band = r.one_of(&[Band::B15, Band::B15, Band::B6]);
    let mut changes = vec![(OPENS, Height(4.0))];
    let mut at = OPENS + 20;
    let mut is = HashMap::new();
    while at < 480 {
        let flip = r.one_of(&[
            OnBand(true),
            OnBand(true),
            Ft4(false),
            Region(true),
            Region(true),
            Skimmers(true),
            Mute(false),
            Radio(true),
            DeadRadio(false),
            RigControl(true),
            Height(0.0),
            Height(0.0),
            Height(0.0),
            Sleep(0),
            Clock(0),
            Restart,
        ]);
        let mut other = |of: fn(bool) -> Change, now: bool| {
            let state = is.entry(format!("{:?}", of(true))).or_insert(now);
            *state = !*state;
            of(*state)
        };
        let change = match flip {
            OnBand(now) => other(OnBand, now),
            Ft4(now) => other(Ft4, now),
            Region(now) => other(Region, now),
            Skimmers(now) => other(Skimmers, now),
            Mute(now) => other(Mute, now),
            Radio(now) => other(Radio, now),
            DeadRadio(now) => other(DeadRadio, now),
            RigControl(now) => other(RigControl, now),
            Height(_) => Height(r.one_of(&[0.0, 0.05, 1.0, 1.0, 1.75, 4.0, 4.0])),
            Sleep(_) => Sleep(r.one_of(&[5, 15, 40, 90])),
            Clock(_) => Clock(r.one_of(&[-3600, 3600])),
            Restart if r.u() < 0.8 => continue,
            Restart => Restart,
        };
        changes.push((at, change));
        at += r.one_of(&[2, 5, 10, 20, 40]);
    }
    Evening {
        band,
        own: r.one_of(&[0.0, 5.0, 10.0, 20.0]),
        region: r.one_of(&[0.0, 0.5, 1.5, 3.0, 8.0]),
        skimmers: r.one_of(&[0.0, 0.0, 1.0]),
        elsewhere: 6.0,
        changes,
        minutes: 520,
        seed: seed ^ 0xA5A5,
    }
}

const WALKS: u64 = 60;
const SEED: u64 = 1;
/// Evenings in which the words hang on something rare: a mute feed after two hours, a clock that was
/// set back, a second opening soon after the first, and a band that is still above its usual.
const RARE: [u64; 8] = [158, 369, 762, 963, 473, 582, 242, 338];

/// Minutes said and untrue ones, by sentence, and the evenings with an untrue one.
type Said = BTreeMap<&'static str, (usize, usize, BTreeSet<u64>)>;

fn listen(seeds: impl Iterator<Item = u64>) -> Said {
    let mut said = Said::new();
    for seed in seeds {
        for row in walk(seed).run() {
            let s = said.entry(name(row.says)).or_default();
            s.0 += 1;
            if row.untrue {
                s.1 += 1;
                s.2.insert(seed);
            }
        }
    }
    said
}

#[test]
fn no_sentence_is_untrue_whatever_changes_after_an_opening() {
    let part = |n| {
        let seeds = (SEED..SEED + WALKS).chain(RARE);
        std::thread::spawn(move || listen(seeds.skip(n).step_by(4)))
    };
    let parts: Vec<_> = (0..4).map(part).collect();
    let mut said = Said::new();
    for part in parts {
        for (words, (minutes, untrue, seeds)) in part.join().unwrap() {
            let s = said.entry(words).or_default();
            s.0 += minutes;
            s.1 += untrue;
            s.2.extend(seeds);
        }
    }
    for (words, (minutes, untrue, seeds)) in &said {
        println!("{untrue:6} of {minutes:6} minutes untrue: {words} {seeds:?}");
    }
    // An opening and "more active than usual" are the detector's own judgement of a rise, with its
    // chance errors; they are counted here, and other tests hold them.
    for s in [Standing::Usual, Standing::Unknown, Standing::Quiet] {
        let (minutes, untrue, seeds) = said.get(s.words()).expect("said at all");
        assert!(*minutes > 100, "{}: {minutes} minutes", s.words());
        assert_eq!(*untrue, 0, "{}: evenings {seeds:?}", s.words());
    }
}

/// The plain cases one by one: an opening at its height, and one thing changes after forty minutes.
#[test]
fn a_band_you_or_a_feed_left_is_not_called_as_usual() {
    // `feed` = its reports a minute from the band, and from 20 m.
    let heard_by =
        |feed: (f64, f64), before: &[(usize, Change)], changes: &[(usize, Change)], seed| {
            let mut all = vec![(OPENS, Height(4.0))];
            all.extend(before);
            all.extend(changes.iter().map(|(after, c)| (OPENS + 40 + after, *c)));
            let evening = Evening {
                band: Band::B15,
                own: 20.0,
                region: feed.0,
                skimmers: 0.0,
                elsewhere: feed.1,
                changes: all,
                minutes: OPENS + 100,
                seed,
            };
            evening.run()
        };
    let row_says = |changes: &[(usize, Change)], seed| heard_by((1.5, 6.0), &[], changes, seed);
    let share = |rows: &[Row], from: usize, says: Option<Option<Standing>>| {
        let rows = rows.iter().filter(|r| r.minute >= OPENS + 40 + from);
        let of = rows.clone().filter(|r| r.says == says).count();
        of as f64 / rows.count() as f64
    };
    let (usual, unknown) = (Some(Some(Standing::Usual)), Some(Some(Standing::Unknown)));
    for (what, changes) in [
        ("you change band", &[(0, OnBand(false))][..]),
        ("the feed drops", &[(0, Region(false))]),
        ("the radio goes off", &[(0, Radio(false))]),
        ("the radio goes off without a sign", &[(0, DeadRadio(true))]),
        ("you go to FT4", &[(0, Ft4(true))]),
        (
            "away for ten minutes",
            &[(0, OnBand(false)), (10, OnBand(true))],
        ),
        ("asleep for a quarter of an hour", &[(0, Sleep(15))]),
        ("the clock is set", &[(0, Clock(3600))]),
    ] {
        for seed in 1..=4 {
            assert_eq!(
                share(&row_says(changes, seed), 0, usual),
                0.0,
                "{what}, {seed}"
            );
        }
    }
    for seed in 1..=4 {
        // The controls: with nothing missing it does say so, and again once you are back.
        let eased = row_says(&[(0, Height(1.0))], seed);
        assert!(share(&eased, 15, usual) > 0.9, "eased, {seed}");
        let thin = heard_by((0.02, 0.05), &[], &[(0, Height(1.0))], seed);
        assert!(
            share(&thin, 15, usual) > 0.9,
            "a report or two an hour, {seed}"
        );
        // The feed alone showed the opening, so nothing of yours is missing.
        let off = [(1, DeadRadio(true))];
        let feed = heard_by((3.0, 6.0), &off, &[(0, Height(1.0))], seed);
        let listed = |r: &&Row| r.says == unknown;
        assert_eq!(
            feed.iter().filter(listed).count(),
            0,
            "the feed alone, {seed}"
        );
        let changes = [(0, OnBand(false)), (0, Height(1.0)), (20, OnBand(true))];
        let back = row_says(&changes, seed);
        assert!(
            share(&back, 32, usual) > 0.9,
            "back for ten minutes, {seed}"
        );
        assert!(share(&back, 0, unknown) > 0.0, "back, {seed}");
    }
}
