//! The channels of RADEV2 where the station is, with a country file loaded (a process of its own: it
//! is loaded once).

use tempo_app::engine::Engine;
use tempo_app::freedv_native::FreedvChannelLock;
use tempo_app::settings::{LicenseClass, Settings};
use tempo_core::contest::callsign::{install_call_resolver, CallLocation};

#[test]
fn a_channel_outside_the_band_of_the_country_is_locked() {
    fn at(entity: &'static str, continent: &'static str) -> Option<CallLocation> {
        Some(CallLocation {
            entity,
            continent,
            cq_zone: None,
        })
    }
    install_call_resolver(|call| match call {
        "DL1ABC" => at("Fed. Rep. of Germany", "EU"),
        "VK2ABC" => at("Australia", "OC"),
        "JA1ABC" => at("Japan", "AS"),
        _ => None,
    })
    .unwrap();
    for (call, locked, check) in [
        ("DL1ABC", &[3.800][..], &[1.867, 5.4035, 5.3685][..]),
        ("VK2ABC", &[], &[5.4035, 5.3685]),
        ("JA1ABC", &[], &[1.867, 3.800, 5.4035, 5.3685]),
        ("W1AW", &[], &[]),
    ] {
        let mut e = Engine::with_settings(Settings {
            mycall: call.into(),
            license_class: LicenseClass::Open,
            ..Settings::default()
        });
        e.freedv_link().provide(true);
        e.set_operating_mode("phone", false);
        e.select_freedv(true);
        let list = e.snapshot().freedv_native.unwrap().channels;
        assert_eq!(list.len(), if call == "W1AW" { 16 } else { 17 }, "{call}");
        let of = |f: &dyn Fn(&tempo_app::freedv_native::FreedvChannelDto) -> bool| -> Vec<f64> {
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
