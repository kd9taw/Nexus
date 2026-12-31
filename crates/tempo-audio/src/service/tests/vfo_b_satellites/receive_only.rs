//! ⛔ A SATELLITE THAT ONLY SENDS, PICKED WITH THE RADIO ON THE AIR AND NOT: the real loop, with what
//! the radio is sent. An over is not cut by the pick, nothing keys behind it, and a lock that falls
//! under a key ends it as the licence does.

use super::*;
use tempo_app::engine::SatPick;

/// Meteor-M2 4's picture downlink. No uplink.
const METEOR: Transponder = Transponder {
    uplink_centre_hz: 0,
    downlink_centre_hz: 137_900_000,
    invert: false,
    half_width_hz: 0,
};

fn pick(e: &mut Engine, now: u64) {
    e.pick_sat(
        SatPick {
            label: "METEOR M2-4|LRPT".into(),
            index: 0,
            transponder: METEOR,
            alt_uplinks: Vec::new(),
            single_channel_fm: false,
            uplink_cw: false,
            uplink_sideband: None,
            receive_only: true,
            class: FM_BIRD,
            seen: None,
        },
        now,
    )
    .expect("the pick");
}

#[derive(Clone, Copy, Debug)]
enum Key {
    Ptt,
    Tune,
    Program,
}

const KEYS: [Key; 3] = [Key::Ptt, Key::Tune, Key::Program];

fn press(e: &mut Engine, key: Key, on: bool) {
    match key {
        Key::Ptt => e.set_ptt(on),
        Key::Tune => e.set_tune(on),
        Key::Program => {
            e.broker_ptt(on);
        }
    }
}

/// A station with programs allowed to key, and no satellite picked.
fn station(class: &str) -> Pass {
    let mut p = Pass::new(FT991);
    p.go(5, |e| {
        let mut s = e.settings().clone();
        s.cat_broker_ptt = true;
        e.apply_settings(s);
        e.set_license_class(class);
        e.set_tx_enabled(true);
    });
    p
}

impl Pass {
    fn on_air(&self) -> bool {
        match &self.on {
            On::Hamlib(v, _) => v.lock().unwrap().keyed,
            On::Civ(_) => panic!("scene"),
        }
    }

    /// Steps until the radio is keyed, or `false`.
    fn keys(&mut self, key: Key) -> bool {
        for _ in 0..40 {
            self.go(1, |e| press(e, key, true));
            if self.on_air() {
                return true;
            }
        }
        false
    }
}

#[test]
fn picked_during_an_over_it_cuts_nothing_and_nothing_keys_behind_it() {
    // "open": the class that has a key on 137 MHz.
    for class in ["open", "extra"] {
        for key in KEYS {
            let case = format!("{key:?}, {class}");
            let mut p = station(class);
            assert!(p.keys(key), "scene: {case}");
            let (now, from, on) = (p.clock_ms, p.wire().len(), p.transmits_on());
            p.go(10, |e| pick(e, now));
            assert!(p.on_air(), "{case}: the over goes on");
            assert_eq!(p.transmits_on(), on, "{case}: where it was");
            assert!(
                !p.wire()[from..].iter().any(|l| l == "T 0"),
                "{case}: not cut"
            );
            p.go(1, |e| press(e, key, false));
            p.go(6, |_| {});
            assert!(!p.on_air(), "{case}: it ends where the operator ends it");
            assert_eq!(p.receives_on(), METEOR.downlink_centre_hz, "{case}");
            let keyed = p.keyed_hz().len();
            p.go(1, |e| e.set_tx_enabled(true));
            for next in KEYS {
                assert!(!p.keys(next), "{case}: then {next:?} keyed");
                p.go(2, |e| press(e, next, false));
            }
            assert_eq!(p.keyed_hz().len(), keyed, "{case}");
            // Let go, the dial left on 137 MHz: as before.
            p.go(6, |e| e.set_sat_transponder(None));
            assert_eq!(p.keys(Key::Ptt), class == "open", "{case}: let go");
        }
    }
}

/// The lock falls under a key, which no pick does: the radio is unkeyed within the same steps as when
/// the licence class is changed under it.
#[test]
fn a_lock_under_a_key_unkeys_the_radio_as_the_licence_does() {
    for key in KEYS {
        let unkeyed_after = |shut: fn(&mut Engine)| {
            let mut p = station("open");
            // The operator arms again after the tune, which holds programs' keys until then.
            p.go(6, |e| {
                e.set_frequency(137.9, "", "FM");
                e.set_tx_enabled(true);
            });
            assert!(p.keys(key), "scene: {key:?}");
            p.go(1, shut);
            let mut steps = 1;
            while p.on_air() {
                p.go(1, |_| {});
                steps += 1;
                assert!(steps < 20, "{key:?}: a carrier left up");
            }
            steps
        };
        let licence = unkeyed_after(|e| {
            e.set_license_class("extra");
        });
        let satellite = unkeyed_after(|e| {
            e.set_sat_transponder(Some(("METEOR M2-4|LRPT".into(), 0, METEOR)));
            e.set_sat_receive_only(true);
        });
        assert_eq!(satellite, licence, "{key:?}");
        assert!(satellite <= 2, "{key:?}: {satellite} steps");
    }
}
