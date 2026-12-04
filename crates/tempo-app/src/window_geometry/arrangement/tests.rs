//! Where every window goes, on the monitors it was left on and on others, each rule as the test
//! that holds it.

use super::*;
use crate::window_geometry::{restore, MIN_INNER};

/// The generic pop-out minimum (`panel_min_inner` in the shell).
const POP_MIN: (f64, f64) = (420.0, 360.0);

fn mon(name: &str, x: f64, y: f64, w: f64, h: f64, scale: f64) -> Monitor {
    Monitor {
        name: name.into(),
        x,
        y,
        w,
        h,
        scale,
    }
}

/// A screen whose work area is the monitor less a 40 px (physical) taskbar along the bottom.
fn screen(m: Monitor) -> Screen {
    let work = WorkArea {
        x: m.x,
        y: m.y,
        w: m.w,
        h: m.h - 40.0,
        scale: m.scale,
    };
    Screen { monitor: m, work }
}

/// The shack: a 1920×1080 in the middle, a 2560×1440 to its right, a 1920×1080 to its left.
fn shack() -> Vec<Screen> {
    vec![
        screen(mon("\\\\.\\DISPLAY1", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("\\\\.\\DISPLAY2", 1920.0, 0.0, 2560.0, 1440.0, 1.0)),
        screen(mon("\\\\.\\DISPLAY3", -1920.0, 0.0, 1920.0, 1080.0, 1.0)),
    ]
}

/// The laptop alone: 1366×768.
fn laptop() -> Vec<Screen> {
    vec![screen(mon("Built-in", 0.0, 0.0, 1366.0, 768.0, 1.0))]
}

fn geom(w: f64, h: f64, x: f64, y: f64) -> WindowGeometry {
    WindowGeometry {
        w,
        h,
        x,
        y,
        maximized: false,
    }
}

fn works(screens: &[Screen]) -> Vec<WorkArea> {
    screens.iter().map(|s| s.work).collect()
}

/// Open `name` on `screens` the way the shell does: find, then place, with the fallback on the
/// first screen (where the main window is, in these fixtures).
fn open_on(file: &WindowsFile, screens: &[Screen], name: &str, n: usize) -> Option<Restored> {
    place(
        file.find(screens, name).as_ref(),
        screens,
        Some(screens[0].work),
        Some((screens[0].work, n)),
        POP_MIN,
        (0.0, 0.0),
    )
}

// ---- every pop-out remembers, and the band map's dock rides along -------------------------

#[test]
fn every_window_name_remembers_and_the_dock_survives_a_save_and_a_load() {
    let mut file = WindowsFile::default();
    for name in [
        "spots",
        "operate",
        "operatemap",
        "waterfall",
        "dxped",
        "sats",
        "memories",
        "pota",
        "fieldday",
        "boardmydxH1",
        "somethingnew",
        "connect-r2",
    ] {
        assert!(
            file.record(
                &shack(),
                name,
                geom(800.0, 600.0, 2000.0, 100.0),
                false,
                None,
                1
            ),
            "{name} is recorded"
        );
        let found = file.find(&shack(), name).expect("and found again");
        assert_eq!(found.origin, Origin::Exact);
        assert_eq!(found.placement.geom, geom(800.0, 600.0, 2000.0, 100.0));
    }
    file.set_flags(&shack(), "bandmapCw", 1, |p| p.dock = "left".into());
    file.record(
        &shack(),
        "bandmapCw",
        geom(420.0, 1040.0, 0.0, 0.0),
        false,
        None,
        2,
    );
    let path = tmp("dock");
    save(&path, &file).unwrap();
    let Loaded::File(back) = load(&path) else {
        panic!("a saved file loads")
    };
    assert_eq!(back, file);
    assert_eq!(
        back.find(&shack(), "bandmapCw").unwrap().placement.dock,
        "left"
    );
    let _ = std::fs::remove_file(&path);
}

// ---- two set-ups, two arrangements --------------------------------------------------------

#[test]
fn two_set_ups_keep_two_arrangements_and_one_never_writes_the_other() {
    let mut file = WindowsFile::default();
    file.record(
        &shack(),
        "needed",
        geom(900.0, 1200.0, 3400.0, 100.0),
        false,
        None,
        1,
    );
    let shack_before = file.setups[&setup_key(&monitors_of(&shack()))].clone();
    // A day away: the laptop arrangement is its own.
    file.record(
        &laptop(),
        "needed",
        geom(600.0, 500.0, 100.0, 100.0),
        false,
        None,
        2,
    );
    file.record(
        &laptop(),
        "needed",
        geom(620.0, 520.0, 120.0, 90.0),
        false,
        None,
        3,
    );
    assert_eq!(file.setups.len(), 2);
    let shack_after = &file.setups[&setup_key(&monitors_of(&shack()))];
    assert_eq!(
        shack_after.windows, shack_before.windows,
        "the shack's arrangement is untouched"
    );
    assert_eq!(
        file.find(&laptop(), "needed").unwrap().placement.geom,
        geom(620.0, 520.0, 120.0, 90.0)
    );
}

// ---- the same set-up again ----------------------------------------------------------------

#[test]
fn a_set_up_seen_before_puts_every_window_back_exactly_then_checks_it() {
    let mut file = WindowsFile::default();
    file.record(
        &shack(),
        "needed",
        geom(900.0, 1200.0, 3400.0, 100.0),
        false,
        None,
        1,
    );
    file.record(
        &shack(),
        "spots",
        geom(960.0, 660.0, -1800.0, 40.0),
        false,
        None,
        1,
    );
    file.record(
        &laptop(),
        "spots",
        geom(700.0, 500.0, 10.0, 10.0),
        false,
        None,
        2,
    );
    // Monitors listed in another order: the same set-up.
    let mut again = shack();
    again.reverse();
    let r = open_on(&file, &again, "needed", 0).unwrap();
    assert_eq!(
        (r.w, r.h, r.position),
        (900.0, 1200.0, Some((3400.0, 100.0)))
    );
    let found = file.find(&again, "spots").unwrap();
    assert_eq!(found.origin, Origin::Exact);
    assert_eq!(found.placement.geom.x, -1800.0);
    // Still through the open-time check: a taskbar grown since cuts the box to the work area.
    let mut taller_bar = shack();
    taller_bar[1].work.h = 1000.0;
    let r = place(
        file.find(&taller_bar, "needed").as_ref(),
        &taller_bar,
        Some(taller_bar[0].work),
        None,
        POP_MIN,
        (0.0, 0.0),
    )
    .unwrap();
    assert_eq!(r.h, 1000.0, "capped to the work area present now");
}

// ---- a new set-up whose monitor is here, elsewhere ----------------------------------------

#[test]
fn a_monitor_moved_on_the_desktop_keeps_the_window_at_its_offset_from_that_monitors_corner() {
    let mut file = WindowsFile::default();
    // On the 2560 to the right, 80 px in and 100 down from its corner.
    file.record(
        &shack(),
        "needed",
        geom(900.0, 1200.0, 2000.0, 100.0),
        false,
        None,
        1,
    );
    // The 2560 is now to the LEFT of the 1920 (the two swapped in the display settings), and the
    // third monitor is away.
    let swapped = vec![
        screen(mon("\\\\.\\DISPLAY1", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("\\\\.\\DISPLAY2", -2560.0, 0.0, 2560.0, 1440.0, 1.0)),
    ];
    let found = file.find(&swapped, "needed").unwrap();
    assert_eq!(found.origin, Origin::Moved);
    assert_eq!(
        (found.placement.geom.x, found.placement.geom.y),
        (-2560.0 + 80.0, 100.0)
    );
    let r = open_on(&file, &swapped, "needed", 0).unwrap();
    assert_eq!(r.position, Some((-2480.0, 100.0)));
    assert_eq!((r.w, r.h), (900.0, 1200.0));
}

// ---- a new set-up whose monitor is gone ---------------------------------------------------

#[test]
fn a_window_whose_monitor_is_gone_opens_on_the_main_windows_monitor_fitted_and_whole() {
    let mut file = WindowsFile::default();
    // A big box on the 2560 that the laptop does not have.
    file.record(
        &shack(),
        "connect",
        geom(2400.0, 1300.0, 2000.0, 40.0),
        false,
        None,
        1,
    );
    let found = file.find(&laptop(), "connect").unwrap();
    assert_eq!(found.origin, Origin::Lost);
    let r = open_on(&file, &laptop(), "connect", 0).unwrap();
    let (x, y) = r.position.expect("placed, not left to chance");
    let work = laptop()[0].work;
    assert!(x >= work.x && y >= work.y, "on the laptop");
    assert!(
        x + r.w <= work.x + work.w && y + r.h <= work.y + work.h,
        "whole on it"
    );
    // A tiny work area: never under the window's own minimum.
    let tiny = vec![screen(mon("Tiny", 0.0, 0.0, 640.0, 480.0, 1.0))];
    let r = open_on(&file, &tiny, "connect", 0).unwrap();
    assert!(r.w >= POP_MIN.0 && r.h >= POP_MIN.1);
}

// ---- six lost windows, six places -------------------------------------------------------

#[test]
fn lost_windows_are_stepped_apart_with_every_title_bar_on_the_work_area() {
    let mut file = WindowsFile::default();
    let names: Vec<String> = (0..9).map(|i| format!("win{i}")).collect();
    for name in &names {
        file.record(
            &shack(),
            name,
            geom(760.0, 660.0, 2100.0, 200.0),
            false,
            None,
            1,
        );
    }
    let work = laptop()[0].work;
    let mut seen = Vec::new();
    for (n, name) in names.iter().enumerate() {
        let r = open_on(&file, &laptop(), name, n).unwrap();
        let (x, y) = r.position.unwrap();
        // The title bar (a step tall, across the top of the window) is on the work area.
        assert!(
            x >= work.x
                && y >= work.y
                && x + STEP <= work.x + work.w
                && y + STEP <= work.y + work.h,
            "window {n} at ({x}, {y}) has its title bar on screen"
        );
        assert!(
            x + r.w <= work.w && y + r.h <= work.h,
            "window {n} is whole on screen"
        );
        assert!(
            !seen.contains(&(x, y)),
            "window {n} is not on top of another"
        );
        seen.push((x, y));
    }
    // The seventh wraps to a new column, back at the top rather than further down.
    assert_eq!(seen[6].1, seen[0].1);
    assert!(seen[6].0 > seen[0].0);
}

// ---- two identical monitors ---------------------------------------------------------------

#[test]
fn two_identical_monitors_are_told_apart_by_position_then_name_deterministically() {
    let twins = vec![
        screen(mon("A", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("B", 1920.0, 0.0, 1920.0, 1080.0, 1.0)),
    ];
    let mut file = WindowsFile::default();
    file.record(
        &twins,
        "spots",
        geom(800.0, 600.0, 2000.0, 100.0),
        false,
        None,
        1,
    );
    // A third monitor added on the left: both twins are where they were. Position wins.
    let three = vec![
        screen(mon("C", -1366.0, 0.0, 1366.0, 768.0, 1.0)),
        screen(mon("B", 1920.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("A", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
    ];
    let found = file.find(&three, "spots").unwrap();
    assert_eq!(found.origin, Origin::Moved);
    assert_eq!(found.placement.geom.x, 2000.0, "the same twin, by position");
    // Twins both moved, and A is now first in set-up order: the name breaks the tie, not the order.
    let moved = vec![
        screen(mon("B", 1920.0, 500.0, 1920.0, 1080.0, 1.0)),
        screen(mon("A", 0.0, 500.0, 1920.0, 1080.0, 1.0)),
    ];
    let a = file.find(&moved, "spots").unwrap();
    assert_eq!(
        (a.placement.geom.x, a.placement.geom.y),
        (2000.0, 600.0),
        "B, by name"
    );
    // And the answer is the same however the monitors are listed.
    let mut shuffled = moved.clone();
    shuffled.reverse();
    assert_eq!(file.find(&shuffled, "spots"), Some(a));
    // No names at all: set-up order, every time.
    let unnamed = vec![
        screen(mon("", 0.0, 500.0, 1920.0, 1080.0, 1.0)),
        screen(mon("", 1920.0, 500.0, 1920.0, 1080.0, 1.0)),
    ];
    let mut file = WindowsFile::default();
    let named_less = vec![
        screen(mon("", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("", 1920.0, 0.0, 1920.0, 1080.0, 1.0)),
    ];
    file.record(
        &named_less,
        "spots",
        geom(800.0, 600.0, 2000.0, 100.0),
        false,
        None,
        1,
    );
    let one = file.find(&unnamed, "spots").unwrap();
    assert_eq!(one, file.find(&unnamed, "spots").unwrap());
    // Each twin to the twin in the same place in set-up order: never both onto one.
    assert_eq!(one.placement.geom.x, 2000.0);
}

// ---- a scaling change -----------------------------------------------------------------------

#[test]
fn a_scaling_change_is_a_new_set_up_and_the_window_keeps_its_logical_size_capped() {
    let at100 = vec![screen(mon("P", 0.0, 0.0, 2560.0, 1440.0, 1.0))];
    let at150 = vec![screen(mon("P", 0.0, 0.0, 2560.0, 1440.0, 1.5))];
    assert_ne!(
        setup_key(&monitors_of(&at100)),
        setup_key(&monitors_of(&at150)),
        "scale is part of the set-up"
    );
    let mut file = WindowsFile::default();
    file.record(
        &at100,
        "connect",
        geom(1600.0, 1000.0, 200.0, 100.0),
        false,
        None,
        1,
    );
    let found = file.find(&at150, "connect").unwrap();
    assert_eq!(found.origin, Origin::Moved, "the same monitor, scaled");
    let r = open_on(&file, &at150, "connect", 0).unwrap();
    // 2560×1400 physical at 150 % is 1706.7×933.3 logical: the width fits, the height is cut.
    assert_eq!(r.w, 1600.0, "its logical width kept");
    assert!(
        (r.h - 1400.0 / 1.5).abs() < 0.01,
        "its height cut to the work area"
    );
    let (x, y) = r.position.unwrap();
    assert!(x + r.w <= 2560.0 / 1.5 + 0.01 && y + r.h <= 1400.0 / 1.5 + 0.01);
    // The 100 % arrangement is still there, untouched, when the scaling goes back.
    file.record(
        &at150,
        "connect",
        geom(1000.0, 700.0, 50.0, 50.0),
        false,
        None,
        2,
    );
    assert_eq!(
        file.find(&at100, "connect").unwrap().placement.geom,
        geom(1600.0, 1000.0, 200.0, 100.0)
    );
}

// ---- minimised and maximised --------------------------------------------------------------

#[test]
fn minimised_records_nothing_and_maximised_keeps_the_restore_box_and_the_flag() {
    let mut file = WindowsFile::default();
    file.record(
        &shack(),
        "operate",
        geom(1140.0, 760.0, 100.0, 80.0),
        false,
        None,
        1,
    );
    let before = file.clone();
    assert!(!file.record(
        &shack(),
        "operate",
        geom(1140.0, 760.0, -32000.0, -32000.0),
        true,
        None,
        2
    ));
    assert_eq!(file, before, "a close while minimised writes nothing");
    let maxed = WindowGeometry {
        maximized: true,
        ..geom(1920.0, 1040.0, 0.0, 0.0)
    };
    file.record(&shack(), "operate", maxed, false, None, 3);
    let p = file.find(&shack(), "operate").unwrap().placement;
    assert_eq!(
        p.geom,
        WindowGeometry {
            maximized: true,
            ..geom(1140.0, 760.0, 100.0, 80.0)
        }
    );
    let r = open_on(&file, &shack(), "operate", 0).unwrap();
    assert!(r.maximized);
    assert_eq!(
        (r.w, r.h),
        (1140.0, 760.0),
        "un-maximise gives the restore box back"
    );
}

// ---- a broken file -------------------------------------------------------------------------

#[test]
fn a_torn_empty_hand_edited_or_newer_file_is_nothing_saved_and_never_panics() {
    for text in [
        "",
        "{",
        "{\"version\": 1, \"setups\": {\"k\": {\"windows\": {\"a\": {\"w\": 9",
        "[]",
        "null",
        "{\"setups\": {}}",
        "{\"version\": 0, \"setups\": {}}",
        "{\"version\": \"1\"}",
        "{\"version\": 1, \"setups\": {\"k\": {\"windows\": {\"a\": {\"h\": 500}}}}}",
    ] {
        assert_eq!(parse(text), Loaded::Unusable, "{text:?}");
    }
    assert_eq!(parse("{\"version\": 2, \"setups\": {}}"), Loaded::Newer);
    assert_eq!(load(&tmp("missing")), Loaded::Missing);
    // Hand-edited numbers that parse: still never off screen, never under the minimum.
    let key = setup_key(&monitors_of(&laptop()));
    let text = format!(
        "{{\"version\":1,\"setups\":{{\"{key}\":{{\"lastUsed\":1,\"monitors\":[],\"windows\":{{\
         \"far\":{{\"w\":900,\"h\":700,\"x\":90000,\"y\":-90000}},\
         \"tiny\":{{\"w\":250,\"h\":210,\"x\":10,\"y\":10}},\
         \"huge\":{{\"w\":1e12,\"h\":1e12,\"x\":0,\"y\":0}},\
         \"neg\":{{\"w\":-5,\"h\":700,\"x\":0,\"y\":0}},\
         \"bad\":{{\"w\":900,\"h\":700,\"x\":0,\"y\":0,\"monitor\":99}}}}}}}}}}"
    );
    let Loaded::File(file) = parse(&text) else {
        panic!("the shape is right: {text}")
    };
    let work = laptop()[0].work;
    for name in ["far", "tiny", "huge", "bad", "neg"] {
        if let Some(r) = open_on(&file, &laptop(), name, 0) {
            assert!(
                r.w >= POP_MIN.0 && r.h >= POP_MIN.1,
                "{name} not under its minimum"
            );
            if let Some((x, y)) = r.position {
                assert!(
                    x >= work.x - 32.0
                        && y >= work.y - 32.0
                        && x + r.w <= work.w + 0.01
                        && y + r.h <= work.h + 0.01,
                    "{name} on screen"
                );
            }
            assert!(r.w <= work.w && r.h <= work.h, "{name} fits");
        }
    }
    assert_eq!(
        open_on(&file, &laptop(), "neg", 0),
        None,
        "an unbelievable box is no box"
    );
}

// ---- migration -----------------------------------------------------------------------------

/// Migration and the five kinds that remembered before: each old record, filed under the set-up
/// present, opens exactly as the old per-window file did on that same single monitor.
#[test]
fn migration_keeps_every_field_and_opens_exactly_as_the_old_files_did() {
    let one = vec![screen(mon(
        "\\\\.\\DISPLAY1",
        0.0,
        0.0,
        1920.0,
        1080.0,
        1.0,
    ))];
    let old = vec![
        (
            "main".to_string(),
            Placement {
                geom: WindowGeometry {
                    maximized: true,
                    ..geom(1600.0, 1000.0, 40.0, 30.0)
                },
                ..Placement::default()
            },
        ),
        (
            "connect".to_string(),
            Placement {
                geom: geom(1600.0, 1000.0, 100.0, 20.0),
                behind: true,
                ..Placement::default()
            },
        ),
        (
            "contestlog".to_string(),
            Placement {
                geom: geom(700.0, 500.0, 1300.0, 600.0),
                on_top: true,
                ..Placement::default()
            },
        ),
        (
            "needed".to_string(),
            Placement {
                geom: geom(900.0, 1200.0, 3400.0, 100.0),
                ..Placement::default()
            },
        ),
        (
            "contestscreen".to_string(),
            Placement {
                geom: geom(300.0, 250.0, 40.0, 40.0),
                ..Placement::default()
            },
        ),
        (
            "boardmydxH1".to_string(),
            Placement {
                geom: geom(1200.0, 800.0, 200.0, 100.0),
                ..Placement::default()
            },
        ),
        (
            "connect-r2".to_string(),
            Placement {
                geom: geom(800.0, 600.0, 10.0, 10.0),
                ..Placement::default()
            },
        ),
    ];
    let file = migrated(old.clone(), &one, 7).expect("something to migrate");
    assert_eq!(file.version, VERSION);
    assert_eq!(file.setups.len(), 1);
    for (name, p) in &old {
        let found = file.find(&one, name).expect("migrated");
        assert_eq!(found.origin, Origin::Exact);
        assert_eq!(found.placement.geom, p.geom, "{name}'s box");
        assert_eq!(
            (
                found.placement.behind,
                found.placement.on_top,
                found.placement.open
            ),
            (p.behind, p.on_top, false),
            "{name}'s choices kept, none open"
        );
        // Opened from the new file exactly as from the old one: same monitors, same minimum.
        let min = if name == "main" { MIN_INNER } else { POP_MIN };
        let old_way = restore(Some(p.geom), &works(&one), Some(one[0].work), min);
        let new_way = place(Some(&found), &one, Some(one[0].work), None, min, (0.0, 0.0));
        assert_eq!(new_way, old_way, "{name} opens as it did");
    }
    // Nothing on a computer with no monitor to file under (the old files are read again next time).
    assert_eq!(migrated(old, &[], 7), None);
}

// ---- the cap -------------------------------------------------------------------------------

#[test]
fn the_set_up_list_is_capped_least_recently_used_first_never_the_one_in_use() {
    let mut file = WindowsFile::default();
    for i in 0..(MAX_SETUPS + 3) {
        let s = vec![screen(mon("M", 0.0, 0.0, 1000.0 + i as f64, 800.0, 1.0))];
        file.record(
            &s,
            "spots",
            geom(500.0, 400.0, 10.0, 10.0),
            false,
            None,
            100 + i as u64,
        );
    }
    assert_eq!(file.setups.len(), MAX_SETUPS);
    let widths: Vec<f64> = file.setups.values().map(|s| s.monitors[0].w).collect();
    for gone in 0..3 {
        assert!(!widths.contains(&(1000.0 + gone as f64)), "the oldest went");
    }
    // A set-up in use is kept even when its clock says it is the oldest (a clock set back).
    let old_clock = vec![screen(mon("M", 0.0, 0.0, 999.0, 800.0, 1.0))];
    file.record(
        &old_clock,
        "spots",
        geom(500.0, 400.0, 10.0, 10.0),
        false,
        None,
        1,
    );
    assert_eq!(file.setups.len(), MAX_SETUPS);
    assert!(file
        .setups
        .contains_key(&setup_key(&monitors_of(&old_clock))));
}

// ---- open at the quit ----------------------------------------------------------------------

#[test]
fn open_is_true_exactly_for_the_windows_open_as_the_quit_began() {
    let mut file = WindowsFile::default();
    for name in ["spots", "needed", "connect", "boardmydxH1"] {
        file.record(
            &shack(),
            name,
            geom(800.0, 600.0, 100.0, 100.0),
            false,
            Some(true),
            1,
        );
    }
    // The operator closed Spots with its own X during the session.
    file.record(
        &shack(),
        "spots",
        geom(800.0, 600.0, 120.0, 100.0),
        false,
        Some(false),
        2,
    );
    // The quit: three windows open, one never recorded before (minimised all session).
    let open = vec![
        "needed".to_string(),
        "connect".to_string(),
        "operate".to_string(),
    ];
    file.mark_open(&shack(), &open, 3);
    // Then the main window's close closes them: each close records its box and leaves open alone.
    for name in &open {
        file.record(
            &shack(),
            name,
            geom(800.0, 600.0, 140.0, 100.0),
            false,
            None,
            4,
        );
    }
    assert_eq!(file.reopen_list(), vec!["connect", "needed", "operate"]);
}

/// The next start, on other monitors, with a real clock: the list is read as the start begins,
/// before anything of this run is recorded, and it is the quit's. Then the main window settles
/// on the laptop, which makes the laptop the newest set-up, and a list read after that would be
/// the laptop's (empty) — which is why the shell reads it once, before the main window is
/// restored, and serves that.
#[test]
fn the_list_read_as_the_next_start_begins_is_the_quits_on_any_monitors() {
    let mut file = WindowsFile::default();
    for name in ["spots", "needed"] {
        file.record(
            &shack(),
            name,
            geom(800.0, 600.0, 100.0, 100.0),
            false,
            Some(true),
            100,
        );
    }
    file.record(
        &shack(),
        "main",
        geom(1200.0, 800.0, 0.0, 0.0),
        false,
        None,
        150,
    );
    file.mark_open(&shack(), &["spots".to_string(), "needed".to_string()], 200);
    // The next start, a day later, on the laptop alone: read first.
    let at_start = file.reopen_list();
    assert_eq!(at_start, vec!["needed", "spots"]);
    // Then the main window's restore moves it, and two seconds later its place is recorded.
    file.record(
        &laptop(),
        "main",
        geom(1000.0, 700.0, 0.0, 0.0),
        false,
        None,
        86_600,
    );
    assert_eq!(
        file.reopen_list(),
        Vec::<String>::new(),
        "read after the main window settles, the list is the new set-up's"
    );
    // The windows the list names still find their places from the shack's arrangement.
    for name in &at_start {
        assert!(file.find(&laptop(), name).is_some(), "{name} has a place");
    }
}

// ---- a board that is gone ------------------------------------------------------------------

#[test]
fn a_board_that_is_gone_leaves_every_set_up_and_the_open_list() {
    let mut file = WindowsFile::default();
    for s in [shack(), laptop()] {
        for name in ["boardgone", "boardkept", "spots"] {
            file.record(
                &s,
                name,
                geom(800.0, 600.0, 100.0, 100.0),
                false,
                Some(true),
                1,
            );
        }
    }
    let removed = file.forget(|n| n == "boardgone");
    assert_eq!(removed, 2);
    for setup in file.setups.values() {
        assert!(!setup.windows.contains_key("boardgone"));
        assert!(setup.windows.contains_key("boardkept"));
    }
    assert!(!file.reopen_list().contains(&"boardgone".to_string()));
}

// ---- the flags and the timer ---------------------------------------------------------------------

#[test]
fn a_choice_made_on_one_set_up_holds_on_every_set_up() {
    let mut file = WindowsFile::default();
    file.record(
        &shack(),
        "contestlog",
        geom(700.0, 500.0, 2000.0, 100.0),
        false,
        None,
        1,
    );
    file.record(
        &laptop(),
        "contestlog",
        geom(600.0, 400.0, 10.0, 10.0),
        false,
        None,
        2,
    );
    file.set_flags(&laptop(), "contestlog", 3, |p| p.on_top = true);
    assert!(file.find(&shack(), "contestlog").unwrap().placement.on_top);
    // Pressed before the window was ever closed on a new set-up: kept, with no box.
    let other = vec![screen(mon("X", 0.0, 0.0, 3840.0, 2160.0, 2.0))];
    file.set_flags(&other, "connect", 4, |p| p.behind = true);
    let found = file.find(&other, "connect").unwrap();
    assert!(found.placement.behind);
    assert_eq!(
        open_on(&file, &other, "connect", 0),
        None,
        "no box: the default size"
    );
    // A close on a new set-up carries the pin over from the arrangement it was derived from.
    let at_club = vec![screen(mon("Club", 0.0, 0.0, 1920.0, 1080.0, 1.0))];
    file.record(
        &at_club,
        "contestlog",
        geom(700.0, 500.0, 30.0, 30.0),
        false,
        None,
        5,
    );
    assert!(file.find(&at_club, "contestlog").unwrap().placement.on_top);
}

#[test]
fn the_timer_records_once_per_pause_and_never_per_drag_frame() {
    let t0 = Instant::now();
    let mut settle = Settle::default();
    // A drag: sixty frames over one second.
    for i in 0..60 {
        settle.note("panel-spots", t0 + Duration::from_millis(i * 16));
    }
    let last = t0 + Duration::from_millis(59 * 16);
    assert!(
        settle.due(last + Duration::from_millis(1999)).is_empty(),
        "still settling"
    );
    assert_eq!(settle.due(last + SETTLE), vec!["panel-spots"]);
    assert!(
        settle.due(last + SETTLE * 3).is_empty(),
        "once, until it moves again"
    );
    assert!(settle.is_empty());
    // Two windows settle on their own clocks.
    settle.note("main", t0);
    settle.note("panel-needed", t0 + Duration::from_secs(1));
    assert_eq!(settle.due(t0 + SETTLE), vec!["main"]);
    assert_eq!(
        settle.due(t0 + SETTLE + Duration::from_secs(1)),
        vec!["panel-needed"]
    );
}

#[test]
fn the_key_is_the_monitors_in_order_without_their_names() {
    let a = monitors_of(&shack());
    let mut renamed = shack();
    for s in &mut renamed {
        s.monitor.name = "renamed".into();
    }
    assert_eq!(setup_key(&a), setup_key(&monitors_of(&renamed)));
    assert_eq!(
        setup_key(&a),
        "1920x1080@-1920,0*1.00|1920x1080@0,0*1.00|2560x1440@1920,0*1.00"
    );
}

// ---- one of two identical monitors unplugged ----------------------------------------------------

/// Twins side by side, and the right one unplugged: its windows are on a monitor that is gone and
/// step onto the main window's monitor; they never land exactly over the left twin's windows at
/// the same offsets. The left twin's windows stay where they were.
#[test]
fn one_twin_unplugged_sends_its_windows_to_the_fallback_not_onto_the_other_twin() {
    let twins = vec![
        screen(mon("A", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("B", 1920.0, 0.0, 1920.0, 1080.0, 1.0)),
    ];
    let mut file = WindowsFile::default();
    file.record(
        &twins,
        "needed",
        geom(800.0, 600.0, 80.0, 100.0),
        false,
        None,
        1,
    );
    file.record(
        &twins,
        "spots",
        geom(800.0, 600.0, 2000.0, 100.0),
        false,
        None,
        1,
    );
    let left_only = vec![screen(mon("A", 0.0, 0.0, 1920.0, 1080.0, 1.0))];
    let needed = file.find(&left_only, "needed").unwrap();
    assert_eq!(needed.origin, Origin::Moved);
    assert_eq!(
        (needed.placement.geom.x, needed.placement.geom.y),
        (80.0, 100.0)
    );
    let spots = file.find(&left_only, "spots").unwrap();
    assert_eq!(spots.origin, Origin::Lost, "the right twin is gone");
    let r = open_on(&file, &left_only, "spots", 0).unwrap();
    assert_ne!(r.position, Some((80.0, 100.0)), "not on top of Needed");
    // Unnamed twins, the same: the one still at its place is the left one, so the right one is gone.
    let unnamed = vec![
        screen(mon("", 0.0, 0.0, 1920.0, 1080.0, 1.0)),
        screen(mon("", 1920.0, 0.0, 1920.0, 1080.0, 1.0)),
    ];
    let mut file = WindowsFile::default();
    file.record(
        &unnamed,
        "spots",
        geom(800.0, 600.0, 2000.0, 100.0),
        false,
        None,
        1,
    );
    let one = vec![screen(mon("", 0.0, 0.0, 1920.0, 1080.0, 1.0))];
    assert_eq!(file.find(&one, "spots").unwrap().origin, Origin::Lost);
}

// ---- reading and writing the file ------------------------------------------------------------------

/// A file that is there but cannot be read right now (a sharing violation while another program
/// holds it, a permission) is not a broken file: it is reported as unreadable, so the shell
/// leaves it alone rather than writing an empty arrangement over every saved place.
#[test]
fn a_file_that_cannot_be_read_is_unreadable_not_broken() {
    let dir = std::env::temp_dir().join(format!("nexus_windows_dir_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // Nothing but unreadable: not missing, not broken, not a file of any version.
    let got = load(&dir);
    assert!(
        !matches!(
            got,
            Loaded::Missing | Loaded::Unusable | Loaded::Newer | Loaded::File(_)
        ),
        "a folder where the file should be cannot be read: {got:?}"
    );
    let _ = std::fs::remove_dir(&dir);
    // Bytes that are not text are a broken file, as before.
    let bad = tmp("not-text");
    std::fs::write(&bad, [0xff, 0xfe, 0x00, 0x7b]).unwrap();
    assert_eq!(load(&bad), Loaded::Unusable);
    let _ = std::fs::remove_file(&bad);
}

/// The temporary file is flushed to the disk before it is renamed over the real one, so a power
/// cut can never leave the new name in place with nothing behind it. Source-read: no test can
/// pull the power.
#[test]
fn the_new_file_is_on_the_disk_before_it_takes_the_name() {
    let src = include_str!("../arrangement.rs");
    let body = &src[src.find("\npub fn save(").unwrap()..];
    let body = &body[..body.find("\n}\n").unwrap()];
    let at = |n: &str| body.find(n).unwrap_or_else(|| panic!("`{n}` in save"));
    assert!(at(".sync_all()") < at("std::fs::rename("));
    let roundtrip = tmp("synced");
    let mut file = WindowsFile::default();
    file.record(
        &laptop(),
        "spots",
        geom(800.0, 600.0, 10.0, 10.0),
        false,
        None,
        1,
    );
    save(&roundtrip, &file).unwrap();
    assert_eq!(load(&roundtrip), Loaded::File(file));
    let _ = std::fs::remove_file(&roundtrip);
}

fn tmp(name: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("nexus_windows_{name}_{}.json", std::process::id()))
}
