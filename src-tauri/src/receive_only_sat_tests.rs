//! Weather satellites that send pictures on 137 MHz (#773): in the list, marked receive only, with
//! passes, track and transmitters like any bird, never offered as one to work, and never keyed on.

use super::*;
use propagation::sat::Tle;

/// The real rows the publisher's rule was read from.
const ROWS: &str = include_str!("../../scripts/fixtures/weather-satellites.json");
const METEOR_3: u32 = 57_166;
const METEOR_4: u32 = 59_051;

/// Meteor-M2 4's elements with today's epoch, so the 30-day ceiling lets them through on any day.
fn meteor() -> Tle {
    let now = now_unix();
    let (year, jan1) = (1970..2100)
        .map(|y| (y, jan1_unix(y)))
        .take_while(|(_, t)| *t <= now)
        .last()
        .unwrap();
    let day = (now - jan1) as f64 / 86_400.0 + 1.0;
    let body = format!(
        "1 59051U 24039A   {:02}{day:012.8} -.00000032  00000+0  53053-5 0  999",
        year % 100
    );
    let sum: u32 = body
        .chars()
        .map(|c| {
            if c == '-' {
                1
            } else {
                c.to_digit(10).unwrap_or(0)
            }
        })
        .sum();
    Tle {
        name: "METEOR-M2 4".into(),
        line1: format!("{body}{}", sum % 10),
        line2: "2 59051  98.7301 314.3654 0006936 352.2989   7.8081 14.22446726146135".into(),
    }
}

fn jan1_unix(year: i64) -> i64 {
    let y = year - 1;
    let days = y * 365 + y / 4 - y / 100 + y / 400 - 719_162;
    days * 86_400
}

fn snapshot(receive_only: Option<Vec<Tle>>) -> TleSnapshot {
    TleSnapshot {
        schema: 1,
        fetched_at: now_unix(),
        source: "mirror".into(),
        generated: None,
        etag: None,
        count: 0,
        elements: Vec::new(),
        catalog: Vec::new(),
        receive_only,
        imported: Vec::new(),
        aliases: Default::default(),
    }
}

fn transmitters() -> Vec<propagation::live::satnogs::Transmitter> {
    transmitters_of(METEOR_4)
}

fn transmitters_of(norad: u32) -> Vec<propagation::live::satnogs::Transmitter> {
    let rows: serde_json::Value = serde_json::from_str(ROWS).unwrap();
    propagation::live::satnogs::parse_transmitters(&rows["transmitters"].to_string())
        .into_iter()
        .filter(|t| t.norad == norad)
        .collect()
}

#[test]
fn the_list_has_it_marked_receive_only_with_its_passes() {
    let snap = snapshot(Some(vec![meteor()]));
    let view = tauri::async_runtime::block_on(satellite_view_from_inputs(
        "JN58td".into(),
        tle_merged_elements(&snap),
        snap.fetched_at,
        snap.source.clone(),
        catalog_of(&snap),
    ))
    .unwrap()
    .expect("a view");
    let b = view.birds.first().expect("in the list");
    assert_eq!((b.name.as_str(), b.norad), ("METEOR-M2 4", Some(METEOR_4)));
    assert!(b.receive_only);
    assert!(b.track.len() > 20, "its ground track");
    // In orbit, and nothing to work: what every "work this" surface already passes over.
    assert_eq!(b.status.as_deref(), Some("in orbit"));
    assert_eq!((b.amateur, b.classes.as_deref()), (false, Some(&[][..])));
    assert!(view.passes.len() >= 2, "a polar orbit passes every day");
    let json = serde_json::to_value(b).unwrap();
    assert_eq!(json["receiveOnly"], serde_json::json!(true));
}

#[test]
fn a_bird_to_work_is_never_marked_and_its_row_is_what_it_was() {
    let mut snap = snapshot(Some(vec![meteor()]));
    snap.catalog = vec![propagation::live::tle::SatCatalogEntry {
        norad: METEOR_4,
        name: "WORKABLE".into(),
        status: "alive".into(),
        amateur: true,
        decayed: false,
        classes: Some(vec!["fm".into()]),
        src: None,
        receive_only: false,
    }];
    let cat = catalog_of(&snap);
    assert!(!is_receive_only(&cat, Some(METEOR_4)));
    assert_eq!(cat[&METEOR_4], snap.catalog[0]);
    assert!(!is_receive_only(&cat, Some(27_607)), "one nobody knows");
    assert!(!is_receive_only(&cat, None));
}

#[test]
fn its_detail_has_the_next_pass_the_sky_track_and_the_picture_downlinks() {
    let snap = snapshot(Some(vec![meteor()]));
    let data = SatnogsSnapshot {
        fetched_at: now_unix(),
        norads: vec![METEOR_4],
        statuses: Vec::new(),
        transmitters: transmitters(),
    };
    let d = tauri::async_runtime::block_on(satellite_detail_from_inputs(
        "JN58td".into(),
        "METEOR-M2 4".into(),
        tle_merged_elements(&snap),
        Default::default(),
        Some(data),
    ))
    .expect("a detail");
    assert_eq!(d.norad, Some(METEOR_4));
    assert!(d.pass.is_some() && d.pass_track.len() > 5 && d.pass_rates.len() == 3);
    assert!(d
        .transmitters
        .iter()
        .any(|t| t.downlink_low_hz == Some(137_900_000)));
    assert!(d.transmitters.iter().all(|t| t.uplink_low_hz.is_none()));
}

/// The real pick, with the real catalogue row, after a repeater whose uplink was on the radio.
#[test]
fn picking_it_puts_no_uplink_on_the_radio() {
    let rows = transmitters();
    let i = rows
        .iter()
        .position(|t| t.mode.as_deref() == Some("LRPT"))
        .unwrap();
    let mut e = tempo_app::engine::Engine::new("W9XYZ", "EN37", 0);
    // The radio's profile, as a launch makes it: the uplink consent is recorded for it.
    let settings = e.settings().clone();
    e.apply_settings(settings);
    e.set_operating_mode("phone", false);
    e.set_frequency(146.52, "2m", "FM");
    e.confirm_sat_uplink(None, Some(tempo_app::settings::SatVfoMap::ADownBUp));
    e.set_sat_transponder(Some((
        "SO-50|FM voice".into(),
        0,
        tempo_core::doppler::Transponder::channel(145_850_000, 436_795_000),
    )));
    e.sat_tune_nominal(tempo_core::doppler::DownlinkClass::Fm, 1_000);
    let up = e
        .take_split_request()
        .flatten()
        .expect("the repeater's uplink");
    e.rig_split_applied((up * 1e6).round() as u64);
    let shared: SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(e));
    let refs: Vec<_> = rows.iter().collect();
    hold_sat_row(&shared, "METEOR-M2 4", &refs, i, None).expect("held");
    let mut e = engine_lock(&shared);
    assert_eq!(
        e.take_split_request(),
        Some(None),
        "the old uplink comes off"
    );
    e.rig_split_cleared();
    assert_eq!(e.take_split_request(), None, "and no new one is asked for");
    assert!(!e.sat_doppler_legs().uplink);
}

#[test]
fn what_the_mirror_did_not_say_keeps_what_there_is_and_an_empty_answer_empties_it() {
    let kept = |cache: Option<Vec<Tle>>, seed: Option<Vec<Tle>>| {
        let seed = propagation::live::tle::MirrorManifest {
            receive_only: seed,
            ..Default::default()
        };
        tle_seed_floor(Some(snapshot(cache)), seed, now_unix())
            .receive_only
            .map(|r| r.len())
    };
    assert_eq!(
        kept(None, Some(vec![meteor()])),
        Some(1),
        "an upgrade takes the bundled set"
    );
    assert_eq!(
        kept(Some(Vec::new()), Some(vec![meteor()])),
        Some(0),
        "told there are none"
    );
    assert_eq!(kept(Some(vec![meteor()]), None), Some(1));

    let mut mine = snapshot(None);
    tle_absorb_foreign(&mut mine, snapshot(Some(vec![meteor()])), now_unix());
    assert_eq!(mine.receive_only.map(|r| r.len()), Some(1));

    // A cache an older Nexus wrote has no such key, and one with it survives the disk.
    let old = serde_json::to_string(&snapshot(None)).unwrap();
    assert!(!old.contains("receiveOnly"));
    assert!(parse_tle_snapshot(&old).unwrap().receive_only.is_none());
    let new = serde_json::to_string(&snapshot(Some(vec![meteor()]))).unwrap();
    assert_eq!(
        parse_tle_snapshot(&new)
            .unwrap()
            .receive_only
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn an_older_name_of_it_still_finds_it_and_a_hand_import_does_not_double_it() {
    let mut snap = snapshot(Some(vec![meteor()]));
    tle_record_aliases(&mut snap);
    assert_eq!(snap.aliases.get("METEOR-M2 4"), Some(&METEOR_4));
    snap.imported = vec![Tle {
        name: "METEOR BY HAND".into(),
        ..meteor()
    }];
    assert_eq!(tle_merged_elements(&snap).len(), 1);
    snap.receive_only = None;
    snap.elements = vec![meteor()];
    snap.imported.clear();
    assert_eq!(
        tle_merged_elements(&snap).len(),
        1,
        "without the set, as before"
    );
}

/// ⛔ The command's pick shuts transmit on every live row of both satellites, whatever the row's own
/// frequency, and with no word from the list: that mark may be older than the satellite.
#[test]
fn picking_any_row_of_one_shuts_transmit_until_it_is_let_go() {
    for (name, norad) in [("METEOR-M2 3", METEOR_3), ("METEOR-M2 4", METEOR_4)] {
        let rows = transmitters_of(norad);
        let refs: Vec<_> = rows.iter().collect();
        let live = rows.iter().enumerate().filter(|(_, t)| t.alive);
        let mut picked = 0;
        for (i, row) in live {
            // No class set: every frequency is inside it.
            let shared: SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(
                tempo_app::engine::Engine::new("W9XYZ", "EN37", 0),
            ));
            engine_lock(&shared).set_operating_mode("phone", false);
            hold_sat_row(&shared, name, &refs, i, None).expect("held");
            let mut e = engine_lock(&shared);
            let what = format!("{name}: {}", row.description);
            e.set_ptt(true);
            assert!(!e.tx_allowed() && !e.manual_ptt(), "{what}");
            assert!(e.snapshot().radio.tx_sat_receive_only, "{what}");
            e.set_sat_transponder(None);
            e.set_ptt(true);
            assert!(e.manual_ptt(), "{what}: let go");
            picked += 1;
        }
        assert!(picked >= 2, "{name}: {picked} rows");
    }
}

/// …and only of those: with any live uplink it can be worked, and a picture elsewhere or a beacon
/// is no weather satellite of the list.
#[test]
fn a_satellite_that_can_be_worked_or_sends_no_weather_pictures_is_not_one() {
    let weather = transmitters();
    let says = |change: &dyn Fn(&mut propagation::live::satnogs::Transmitter)| {
        let mut rows = weather.clone();
        rows.iter_mut().for_each(change);
        only_sends_pictures(&rows.iter().collect::<Vec<_>>())
    };
    assert!(says(&|_| {}), "control");
    assert!(!says(&|t| t.uplink_low_hz = Some(145_900_000)));
    assert!(!says(&|t| t.downlink_low_hz = Some(145_935_000)));
    assert!(!says(&|t| t.mode = Some("CW".into())));
    assert!(!says(&|t| t.alive = false));
    let mut with_a_dead_uplink = weather.clone();
    let mut dead = weather[0].clone();
    (dead.alive, dead.uplink_low_hz) = (false, Some(145_900_000));
    with_a_dead_uplink.push(dead);
    assert!(only_sends_pictures(
        &with_a_dead_uplink.iter().collect::<Vec<_>>()
    ));
    assert!(!only_sends_pictures(&[]));
}

/// Meteor-M2 3 is in the amateur catalogue too, for telemetry in an amateur band and nothing to work:
/// it is receive only all the same.
#[test]
fn one_the_amateur_catalogue_has_as_a_beacon_only_is_receive_only() {
    let mut snap = snapshot(Some(vec![meteor()]));
    let entry = |classes: Option<&[&str]>| propagation::live::tle::SatCatalogEntry {
        norad: METEOR_4,
        name: "METEOR M2-4".into(),
        status: "in orbit".into(),
        amateur: true,
        decayed: false,
        classes: classes.map(|c| c.iter().map(|c| c.to_string()).collect()),
        src: None,
        receive_only: false,
    };
    for (classes, marked) in [
        (Some(&["beacon"][..]), true),
        (Some(&["beacon", "linear"][..]), false),
        (None, true),
    ] {
        snap.catalog = vec![entry(classes)];
        let cat = catalog_of(&snap);
        assert_eq!(is_receive_only(&cat, Some(METEOR_4)), marked, "{classes:?}");
    }
}
