//! The region strips' sweep, kept: the fixed DX regions' path over the day from the operator's
//! grid ([`propagation::sweep_regions`]), computed once and served from memory and disk.
//!
//! # Budget
//!
//! With P.533 a sweep is ten or eleven regions × two routes of the full prediction chain — about two
//! seconds of pure compute, on a blocking thread, with no lock held but this module's own. The
//! answer is a monthly-median climatology, so it is kept for six hours or until the inputs move
//! (UTC day, grid, engine, power and antenna gain, sunspot number), and written beside
//! `settings.json` so a restart does not sweep again. Every sweep writes the file, so nothing
//! needs flushing at quit. One sweep runs at a time: a second ask waits for the first and is
//! served what it kept.
//!
//! The heuristic engine is microseconds a prediction and reads the current Kp, so it is swept
//! fresh on every ask and never kept.
//!
//! # What is kept, and what is made current
//!
//! Kept: each region's cells (both routes' reliability and the route the model favours per band
//! and hour) and its MUF. Made current on every serve, from the Kp outlook held at that moment:
//! each hour's Kp, its source and the polar-cap crossings ([`propagation::refresh_regions`]). So a
//! kept sweep never serves a stale Kp.
//!
//! A file read back is used only when its key matches, it is younger than six hours (and not
//! from the future), and every day in it is well formed; anything else is ignored and swept again.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use propagation::{KpForecast, PathDay, RegionDay, SpaceWx, PATH_REGIONS};
use serde::{Deserialize, Serialize};

/// The largest kept-sweep file read back (a sweep is ~190 KB).
pub(crate) const MAX_FILE_BYTES: u64 = 1 << 20;

/// How long a P.533 sweep is kept.
pub(crate) const TTL_SECS: i64 = 6 * 3600;

/// A kept sweep, as held in memory and on disk.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Stored {
    pub(crate) key: String,
    pub(crate) computed_unix: i64,
    pub(crate) engine: String,
    pub(crate) regions: Vec<RegionDay>,
    /// The storm correction laid over the sweep ([`propagation::storm`]), kept with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) storm: Option<propagation::storm::StormNote>,
}

/// One region as the strips get it: the fixed anchor and zones beside its day.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegionView {
    pub(crate) id: &'static str,
    pub(crate) lat: f64,
    pub(crate) lon: f64,
    /// CQ zones the region counts (the strips order by the operator's needs and contacts in them).
    pub(crate) zones: &'static [u8],
    pub(crate) day: PathDay,
}

/// `get_path_regions`' answer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PathRegionsView {
    pub(crate) engine: String,
    /// When the model part was computed (unix seconds) — the hours are always current.
    pub(crate) computed_unix: i64,
    pub(crate) regions: Vec<RegionView>,
    /// The configured engine could not run and `engine` is the heuristic that answered
    /// ([`propagation::with_fallback`]). Such a sweep is never kept. Absent when false.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(crate) engine_fallback: bool,
    /// The storm correction laid over the sweep served. Absent when none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) storm: Option<propagation::storm::StormNote>,
    /// The transmit power the sweep assumes, set by the command. Absent until it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) power: Option<propagation::AssumedPower>,
}

/// Everything a sweep's answer depends on, besides the clock's hour. The number of regions this
/// build knows is part of it, so a sweep kept by a build with fewer is not served.
pub(crate) fn sweep_key(
    t: i64,
    mygrid: &str,
    engine: &str,
    station_power_w: Option<f64>,
    ant_gain_dbi: f64,
    wx: &SpaceWx,
) -> String {
    format!(
        "{}|{}|{engine}|{ant_gain_dbi}|{station_power_w:?}|{}|{}",
        t.div_euclid(86_400),
        mygrid.trim().to_ascii_uppercase(),
        crate::ssn_key(wx),
        PATH_REGIONS.len(),
    )
}

/// The kept sweep's file, beside `settings.json`.
pub(crate) fn file_path() -> PathBuf {
    crate::settings_path()
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
        .join("path_regions.json")
}

/// A kept sweep is usable for `key` at `now`.
fn fresh(s: &Stored, key: &str, now: i64) -> bool {
    s.key == key && s.computed_unix <= now && now - s.computed_unix < TTL_SECS
}

/// The kept sweep in `path`, when it is usable for `key` at `now` and every day in it is well
/// formed. A missing, unreadable, stale or malformed file is `None`: the caller sweeps again.
pub(crate) fn load(path: &Path, key: &str, now: i64) -> Option<Stored> {
    // A sweep is ~190 KB; anything far past that is not one, and is not read into memory.
    if std::fs::metadata(path).ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    let s: Stored = serde_json::from_str(&text).ok()?;
    let known = |d: &RegionDay| PATH_REGIONS.iter().any(|r| r.id == d.id);
    (fresh(&s, key, now)
        && !s.regions.is_empty()
        && s.regions
            .iter()
            .all(|d| known(d) && propagation::day_is_well_formed(&d.day)))
    .then_some(s)
}

/// Write the kept sweep (tmp + rename; best effort — a failed write only means the next start
/// sweeps again).
pub(crate) fn save(path: &Path, s: &Stored) {
    let Ok(text) = serde_json::to_string(s) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        let _ = std::fs::rename(&tmp, path);
    }
}

/// The sweep in memory, and the gate that lets one sweep run at a time.
static KEPT: Mutex<Option<Stored>> = Mutex::new(None);
static SWEEPING: Mutex<()> = Mutex::new(());

/// What one ask needs: the operator, the engine, and the live space weather held.
pub(crate) struct Ask {
    pub(crate) me: (f64, f64),
    pub(crate) key: String,
    pub(crate) engine: Box<dyn propagation::PathPredictor>,
    pub(crate) t: i64,
    pub(crate) wx: SpaceWx,
    /// The Kp SWPC last reported; `None` when none is held (the hours then say unknown).
    pub(crate) kp_now: Option<f32>,
    pub(crate) forecast: Option<KpForecast>,
}

/// Serve an ask — blocking (P.533 sweeps here): call it from a blocking thread. `path` is the
/// kept file.
pub(crate) fn serve(ask: Ask, path: &Path) -> PathRegionsView {
    let engine = ask.engine.name().to_string();
    let sweep = || {
        propagation::sweep_regions(
            ask.engine.as_ref(),
            ask.me,
            ask.t,
            &ask.wx,
            ask.kp_now,
            ask.forecast.as_ref(),
        )
    };
    let (computed_unix, mut regions, storm) = if engine != "p533" {
        (ask.t, sweep(), None)
    } else {
        let _one = SWEEPING.lock().unwrap_or_else(|e| e.into_inner());
        let held = KEPT
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
            .filter(|s| fresh(s, &ask.key, ask.t))
            .or_else(|| load(path, &ask.key, ask.t));
        let s = held.unwrap_or_else(|| {
            let s = Stored {
                key: ask.key.clone(),
                computed_unix: ask.t,
                engine: engine.clone(),
                regions: sweep(),
                storm: ask.engine.storm_note(),
            };
            // A stand-in for an engine that could not run is not kept: the next ask tries again.
            if !ask.engine.fell_back() {
                save(path, &s);
            }
            s
        });
        if !ask.engine.fell_back() {
            *KEPT.lock().unwrap_or_else(|e| e.into_inner()) = Some(s.clone());
        }
        (s.computed_unix, s.regions, s.storm)
    };
    propagation::refresh_regions(
        &mut regions,
        ask.me,
        ask.t,
        ask.kp_now,
        ask.forecast.as_ref(),
    );
    let engine_fallback = ask.engine.fell_back();
    PathRegionsView {
        engine: if engine_fallback {
            "heuristic".to_string()
        } else {
            engine
        },
        engine_fallback,
        storm,
        power: None,
        computed_unix,
        regions: PATH_REGIONS
            .iter()
            .filter_map(|r| {
                let d = regions.iter().find(|d| d.id == r.id)?;
                Some(RegionView {
                    id: r.id,
                    lat: r.lat,
                    lon: r.lon,
                    zones: r.zones,
                    day: d.day.clone(),
                })
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOSTON: (f64, f64) = (42.36, -71.06);
    /// 2026-05-15 12:00 UTC.
    const T: i64 = 1_778_846_400;

    fn heuristic_sweep() -> Vec<RegionDay> {
        let eng = propagation::HeuristicEngine::new(Some(BOSTON));
        propagation::sweep_regions(&eng, BOSTON, T, &SpaceWx::default(), Some(2.0), None)
    }

    fn stored(key: &str, at: i64) -> Stored {
        Stored {
            key: key.into(),
            computed_unix: at,
            engine: "p533".into(),
            regions: heuristic_sweep(),
            storm: None,
        }
    }

    #[test]
    fn a_saved_sweep_reads_back_while_it_is_fresh_and_for_its_key_only() {
        let dir = crate::test_dirs::root();
        let path = dir.join("path_regions.json");
        let s = stored("k", T);
        save(&path, &s);
        assert_eq!(load(&path, "k", T + 60), Some(s.clone()));
        assert_eq!(load(&path, "k", T + TTL_SECS - 1), Some(s));
        assert_eq!(load(&path, "k", T + TTL_SECS), None, "six hours old");
        assert_eq!(load(&path, "other", T + 60), None, "another key");
        assert_eq!(load(&path, "k", T - 1), None, "from the future");
        assert_eq!(load(&dir.join("absent.json"), "k", T), None);
    }

    #[test]
    fn a_malformed_or_foreign_file_is_never_used() {
        let dir = crate::test_dirs::root();
        let path = dir.join("path_regions.json");
        let mut s = stored("k", T);
        s.regions[0].day.bands[0].cells.truncate(5);
        save(&path, &s);
        assert_eq!(load(&path, "k", T), None, "a band without 24 hours");
        let mut s = stored("k", T);
        s.regions[3].id = "atlantis".into();
        save(&path, &s);
        assert_eq!(
            load(&path, "k", T),
            None,
            "a region this build does not know"
        );
        let mut s = stored("k", T);
        s.regions.clear();
        save(&path, &s);
        assert_eq!(load(&path, "k", T), None, "no regions");
        // Over the size cap: refused before it is read.
        let mut big = serde_json::to_string(&stored("k", T)).unwrap();
        big.push_str(&" ".repeat(MAX_FILE_BYTES as usize));
        std::fs::write(&path, big).unwrap();
        assert_eq!(load(&path, "k", T), None, "a file over the size cap");
        std::fs::write(&path, "{ not json").unwrap();
        assert_eq!(load(&path, "k", T), None);
        // Positive control: the same file, well formed, is used.
        save(&path, &stored("k", T));
        assert!(load(&path, "k", T).is_some());
    }

    #[test]
    fn the_key_moves_with_every_input_and_not_with_the_hour() {
        let k = |t, g: &str, e: &str, p, a, s: Option<f32>| {
            sweep_key(
                t,
                g,
                e,
                p,
                a,
                &SpaceWx {
                    ssn: s,
                    ..SpaceWx::default()
                },
            )
        };
        let base = k(T, "FN42", "p533", Some(100.0), 0.0, Some(105.0));
        assert_eq!(
            base,
            k(T + 3600, "fn42 ", "p533", Some(100.0), 0.0, Some(105.2))
        );
        for other in [
            k(T + 86_400, "FN42", "p533", Some(100.0), 0.0, Some(105.0)),
            k(T, "FN43", "p533", Some(100.0), 0.0, Some(105.0)),
            k(T, "FN42", "heuristic", Some(100.0), 0.0, Some(105.0)),
            k(T, "FN42", "p533", Some(10.0), 0.0, Some(105.0)),
            k(T, "FN42", "p533", Some(100.0), 3.0, Some(105.0)),
            k(T, "FN42", "p533", Some(100.0), 0.0, Some(80.0)),
        ] {
            assert_ne!(base, other);
        }
    }

    /// A sweep kept by a Nexus that knew ten regions is swept again, not served without the eleventh
    /// until it is six hours old.
    #[test]
    fn a_sweep_kept_before_a_region_was_added_is_not_served() {
        let old_key = "20588|IO91|p533|0|Some(100.0)|ssn105";
        let key = sweep_key(
            T,
            "IO91",
            "p533",
            Some(100.0),
            0.0,
            &SpaceWx {
                ssn: Some(105.0),
                ..SpaceWx::default()
            },
        );
        assert!(
            key.starts_with(old_key),
            "CONTROL: the rest is as it was: {key}"
        );
        let path = crate::test_dirs::root().join("path_regions.json");
        save(&path, &stored(old_key, T));
        assert!(load(&path, old_key, T).is_some(), "CONTROL");
        assert_eq!(load(&path, &key, T), None);
    }

    #[test]
    fn with_no_sunspot_number_held_an_sfi_change_is_another_key_and_misses_the_file() {
        let at = |sfi: f32, ssn: Option<f32>| {
            sweep_key(
                T,
                "FN42",
                "p533",
                None,
                0.0,
                &SpaceWx {
                    sfi,
                    ssn,
                    ..SpaceWx::default()
                },
            )
        };
        assert_ne!(at(70.0, None), at(200.0, None));
        assert_eq!(at(70.0, Some(105.0)), at(200.0, Some(105.0)));
        // The kept file carries the key it was swept under: a sweep at SFI 70 is not read back
        // for SFI 200.
        let path = crate::test_dirs::root().join("path_regions.json");
        save(&path, &stored(&at(70.0, None), T));
        assert!(load(&path, &at(70.0, None), T).is_some());
        assert!(load(&path, &at(200.0, None), T).is_none());
    }

    /// The tests that leave a sweep in the module's memory take turns, so one never serves
    /// another's.
    static MEMORY: std::sync::Mutex<()> = std::sync::Mutex::new(());

    /// A P.533 sweep in a storm carries its correction's note, and keeps it with the sweep: on disk
    /// and in memory, so a sweep served from either still says so.
    #[test]
    fn a_storm_corrected_sweep_says_so_and_keeps_saying_so() {
        let _memory = MEMORY.lock().unwrap_or_else(|e| e.into_inner());
        // The heuristic's answers named as P.533's: fast, and the correction takes them.
        struct LikeP533(propagation::HeuristicEngine);
        impl propagation::PathPredictor for LikeP533 {
            fn name(&self) -> &'static str {
                "p533"
            }
            fn predict(&self, dx: (f64, f64), t: i64, wx: &SpaceWx) -> propagation::PathPrediction {
                let mut p = self.0.predict(dx, t, wx);
                p.engine = "p533".into();
                p
            }
        }
        let path = crate::test_dirs::root().join("path_regions_storm.json");
        let key = "storm-sweep-test";
        let ask = || Ask {
            me: BOSTON,
            key: key.into(),
            engine: propagation::storm::with_storm_correction(
                Box::new(LikeP533(propagation::HeuristicEngine::new(Some(BOSTON)))),
                Some(BOSTON),
                T,
                Some(7.0),
                None,
            ),
            t: T,
            wx: SpaceWx::default(),
            kp_now: Some(7.0),
            forecast: None,
        };
        let swept = serve(ask(), &path);
        let note = swept.storm.expect("the sweep was corrected");
        assert_eq!(note.kp, 7.0);
        assert!(
            note.hours_without_kp,
            "no forecast: later hours are not corrected"
        );
        assert_eq!(
            load(&path, key, T).and_then(|s| s.storm),
            Some(note),
            "on disk"
        );
        assert_eq!(serve(ask(), &path).storm, Some(note), "served again");
        std::fs::remove_file(&path).unwrap();
    }

    /// A P.533 ask whose engine cannot run: the strips get the heuristic's day, named as such,
    /// and nothing is kept, so the next ask tries P.533 again rather than serving this for hours.
    #[test]
    fn a_sweep_whose_engine_cannot_run_says_so_and_is_not_kept() {
        struct Broken;
        impl propagation::PathPredictor for Broken {
            fn name(&self) -> &'static str {
                "p533"
            }
            fn predict(&self, _: (f64, f64), _: i64, _: &SpaceWx) -> propagation::PathPrediction {
                panic!("broken on purpose")
            }
        }
        let path = crate::test_dirs::root().join("path_regions_broken.json");
        let key = "broken-sweep-test";
        let view = serve(
            Ask {
                me: BOSTON,
                key: key.into(),
                engine: propagation::with_fallback(Broken, Some(BOSTON)),
                t: T,
                wx: SpaceWx::default(),
                kp_now: Some(2.0),
                forecast: None,
            },
            &path,
        );
        assert!(view.engine_fallback);
        assert_eq!(view.engine, "heuristic");
        assert_eq!(view.regions.len(), 10, "an answer, not a blank");
        assert!(
            !path.exists(),
            "a stand-in is not written beside the settings"
        );
        assert!(
            KEPT.lock()
                .unwrap_or_else(|e| e.into_inner())
                .as_ref()
                .is_none_or(|s| s.key != key),
            "a stand-in is not held in memory"
        );
    }

    #[test]
    fn a_heuristic_ask_is_swept_fresh_in_region_order_and_writes_nothing() {
        let path = crate::test_dirs::root().join("path_regions.json");
        let view = serve(
            Ask {
                me: BOSTON,
                key: "k".into(),
                engine: Box::new(propagation::HeuristicEngine::new(Some(BOSTON))),
                t: T,
                wx: SpaceWx::default(),
                kp_now: Some(2.0),
                forecast: None,
            },
            &path,
        );
        assert_eq!(view.engine, "heuristic");
        let ids: Vec<&str> = view.regions.iter().map(|r| r.id).collect();
        let ten = PATH_REGIONS.iter().map(|r| r.id).filter(|id| *id != "na");
        assert_eq!(ids, ten.collect::<Vec<_>>(), "Boston is in North America");
        assert!(view.regions.iter().all(|r| r.day.hours.len() == 24));
        assert!(!path.exists(), "the heuristic is never kept");
    }

    /// The P.533 path end to end without a sweep: a kept file is served (no prediction runs — a
    /// sweep would take seconds and stamp a new time), then held in memory, its hours made
    /// current from the Kp at the ask. The only test that reaches the P.533 branch, so the
    /// in-memory copy it leaves cannot meet another test's key.
    #[test]
    fn a_kept_p533_sweep_is_served_from_disk_then_memory_with_current_hours() {
        let _memory = MEMORY.lock().unwrap_or_else(|e| e.into_inner());
        let path = crate::test_dirs::root().join("path_regions.json");
        let key = "kept-sweep-test";
        let s = stored(key, T - 3600);
        save(&path, &s);
        let ask = |kp: f32| Ask {
            me: BOSTON,
            key: key.into(),
            engine: propagation::make_predictor("p533", Some(BOSTON), None, 0.0),
            t: T,
            wx: SpaceWx::default(),
            kp_now: Some(kp),
            forecast: None,
        };
        let started = std::time::Instant::now();
        let v = serve(ask(9.0), &path);
        assert_eq!(v.computed_unix, T - 3600, "the kept sweep, not a new one");
        assert_eq!(v.regions.len(), 10);
        assert!(v
            .regions
            .iter()
            .all(|r| r.day.hours.iter().all(|h| h.kp == Some(9.0))));
        std::fs::remove_file(&path).unwrap();
        let v = serve(ask(1.0), &path);
        assert_eq!(v.computed_unix, T - 3600, "held in memory once read");
        assert!(v
            .regions
            .iter()
            .all(|r| r.day.hours.iter().all(|h| h.kp == Some(1.0))));
        assert!(started.elapsed().as_secs() < 5, "no P.533 sweep ran");
    }
}
