//! The channels of RADEV2 where the station is, with a country file loaded (a process of its own: it
//! is loaded once).

use tempo_app::engine::Engine;
use tempo_app::freedv_native::{FreedvChannelDto, FreedvChannelLock};
use tempo_app::settings::{LicenseClass, Settings};
use tempo_core::contest::callsign::{install_call_resolver, CallLocation};

fn at(entity: &'static str, continent: &'static str) -> Option<CallLocation> {
    Some(CallLocation {
        entity,
        continent,
        cq_zone: None,
    })
}

fn countries() {
    let _ = install_call_resolver(|call| match call {
        "JA1ABC" => at("Japan", "AS"),
        "JD1ABC" => at("Ogasawara", "AS"),
        "VK2ABC" => at("Australia", "OC"),
        "ZL1ABC" => at("New Zealand", "OC"),
        "VE3ABC" => at("Canada", "NA"),
        "DL1ABC" => at("Fed. Rep. of Germany", "EU"),
        "ZS1ABC" => at("South Africa", "AF"),
        "HL1ABC" => at("Republic of Korea", "AS"),
        "YB0ABC" => at("Indonesia", "OC"),
        "PY2ABC" => at("Brazil", "SA"),
        "CO2ABC" => at("Cuba", "NA"),
        _ => None,
    });
}

/// On the Phone screen, where a band pick has somewhere to go from.
fn station(call: &str, radev2: bool) -> Engine {
    countries();
    let mut e = Engine::with_settings(Settings {
        mycall: call.into(),
        license_class: LicenseClass::Open,
        ..Settings::default()
    });
    e.freedv_link().provide(true);
    e.set_operating_mode("phone", false);
    e.set_frequency(144.2, "2m", "USB");
    e.select_freedv(radev2);
    e
}

fn channels(call: &str) -> Vec<FreedvChannelDto> {
    station(call, true)
        .snapshot()
        .freedv_native
        .unwrap()
        .channels
}

const ON_160_80_60: [f64; 8] = [1.867, 3.622, 3.640, 3.690, 3.694, 3.800, 5.4035, 5.3685];

/// Every channel for every group of countries: locked, only where allowed, and the rest is allowed.
#[test]
fn a_channel_is_locked_outside_the_band_and_asked_about_where_nobody_knows() {
    let unknown = &ON_160_80_60[..];
    for (call, locked, check) in [
        (
            "JA1ABC",
            &[3.622, 3.640, 3.690, 3.694, 5.4035, 5.3685][..],
            &[][..],
        ),
        ("JD1ABC", &[3.622, 3.640, 3.690, 3.694, 5.4035, 5.3685], &[]),
        ("VK2ABC", &[3.800, 5.4035, 5.3685], &[]),
        ("ZL1ABC", &[5.4035, 5.3685], &[]),
        ("VE3ABC", &[5.3685], &[]),
        ("DL1ABC", &[3.800], &[1.867, 5.4035, 5.3685]),
        (
            "ZS1ABC",
            &[3.800],
            &[1.867, 3.622, 3.640, 3.690, 3.694, 5.4035, 5.3685],
        ),
        ("HL1ABC", &[], unknown),
        ("YB0ABC", &[], unknown),
        ("PY2ABC", &[], &[1.867, 3.800, 5.4035, 5.3685]),
        ("CO2ABC", &[], &[1.867, 3.800, 5.4035, 5.3685]),
        ("ZZ1ABC", &[], unknown),
        ("W1AW", &[], &[]),
    ] {
        let list = channels(call);
        assert_eq!(list.len(), if call == "W1AW" { 16 } else { 17 }, "{call}");
        let of = |f: &dyn Fn(&FreedvChannelDto) -> bool| -> Vec<f64> {
            list.iter().filter(|c| f(c)).map(|c| c.mhz).collect()
        };
        assert_eq!(
            of(&|c| c.locked == Some(FreedvChannelLock::Country)),
            locked,
            "{call}"
        );
        assert_eq!(of(&|c| c.locked.is_some()), locked, "{call}");
        assert_eq!(of(&|c| c.check), check, "{call}");
    }
}

/// The same against the countries' own tables, in kHz: the whole signal, 0.8 to 2.3 kHz above the
/// dial, is inside for a channel that is offered and is not for a locked one.
/// Japan: JARL band plan, 17 July 2025. Australia: WIA band plan, February 2026. New Zealand:
/// general user radio licence for amateurs, notice of 2025. Canada: RBR-4 issue 3, July 2022, whose
/// 60 m channels are 2.8 kHz wide.
#[test]
fn the_countries_with_a_table_of_their_own_are_judged_by_it() {
    let above_60 = [
        (14000.0, 14350.0),
        (18068.0, 18168.0),
        (21000.0, 21450.0),
        (24890.0, 24990.0),
        (28000.0, 29700.0),
    ];
    let tables: [(&str, &[(f64, f64)]); 4] = [
        (
            "JA1ABC",
            &[
                (1800.0, 1875.0),
                (1907.5, 1912.5),
                (3500.0, 3580.0),
                (3599.0, 3612.0),
                (3662.0, 3687.0),
                (3702.0, 3716.0),
                (3745.0, 3770.0),
                (3791.0, 3805.0),
                (7000.0, 7200.0),
            ],
        ),
        (
            "VK2ABC",
            &[
                (1800.0, 1875.0),
                (3500.0, 3700.0),
                (3776.0, 3800.0),
                (7000.0, 7300.0),
            ],
        ),
        (
            "ZL1ABC",
            &[
                (1800.0, 1950.0),
                (3500.0, 3900.0),
                (5351.5, 5366.5),
                (7000.0, 7300.0),
            ],
        ),
        (
            "VE3ABC",
            &[
                (1800.0, 2000.0),
                (3500.0, 4000.0),
                (5330.6, 5333.4),
                (5346.6, 5349.4),
                (5351.5, 5366.5),
                (5371.6, 5374.4),
                (5403.6, 5406.4),
                (7000.0, 7300.0),
            ],
        ),
    ];
    for (call, table) in tables {
        for c in channels(call) {
            let (lo, hi) = (c.mhz * 1000.0 + 0.8, c.mhz * 1000.0 + 2.3);
            let inside = table
                .iter()
                .chain(&above_60)
                .any(|b| b.0 <= lo && hi <= b.1);
            assert_eq!(c.locked.is_none(), inside, "{call} {}", c.mhz);
            assert!(!c.check, "{call} {}", c.mhz);
        }
    }
}

/// A press on a band goes to a channel only where it is surely allowed, else where Phone goes. The US
/// station here has no license class set, and goes where a General may.
#[test]
fn a_band_pick_never_goes_to_a_channel_that_may_not_be_allowed() {
    let goes = |call: &str, radev2: bool, band: &str| {
        let mut e = station(call, radev2);
        e.pick_band(band, Some("phone"));
        let s = e.settings();
        assert_eq!(s.band, band, "{call}");
        s.dial_mhz
    };
    for (call, m160, m80, m60) in [
        ("JA1ABC", Some(1.867), Some(3.800), None),
        ("VK2ABC", Some(1.867), Some(3.622), None),
        ("ZL1ABC", Some(1.867), Some(3.622), None),
        ("VE3ABC", Some(1.867), Some(3.622), Some(5.4035)),
        ("DL1ABC", None, Some(3.622), None),
        ("ZS1ABC", None, None, None),
        ("HL1ABC", None, None, None),
        ("YB0ABC", None, None, None),
        ("PY2ABC", None, Some(3.622), None),
        ("CO2ABC", None, Some(3.622), None),
        ("ZZ1ABC", None, None, None),
        ("W1AW", Some(1.867), Some(3.8028), Some(5.4035)),
    ] {
        let m40 = if call == "W1AW" { 7.194 } else { 7.174 };
        for (band, channel) in [
            ("160m", m160),
            ("80m", m80),
            ("60m", m60),
            ("40m", Some(m40)),
            ("20m", Some(14.236)),
            ("17m", Some(18.118)),
            ("15m", Some(21.313)),
            ("12m", Some(24.933)),
            ("10m", Some(28.330)),
        ] {
            let phones = goes(call, false, band);
            assert!(!ON_160_80_60.contains(&phones), "{call} {band}: {phones}");
            assert_eq!(
                goes(call, true, band),
                channel.unwrap_or(phones),
                "{call} {band}"
            );
        }
    }
}
