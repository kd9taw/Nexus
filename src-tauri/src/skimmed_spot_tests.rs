//! A click on a spot goes by the mode word the SKIMMER put on the wire (#823): an RTTY spot on 7.0898
//! opened Phone, because the click went by a guess from the frequency.
//!
//! Three halves, from the feed's own line to the radio's dial: the word a Needed row and a map dot carry,
//! where the Work puts the dial so the opened screen hears the station, and Enable TX, which no click may
//! arm that did not before. The Work goes through the station's own command runner with the arguments the
//! window sends; the windows' half is `ui/src/App.skimmedSpots.test.tsx`.

use crate::command_dispatch::{tauri_runner, Runner};
use crate::{engine_lock, SharedEngine, SharedSpots};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tempo_app::engine::Engine;
use tempo_app::settings::{LicenseClass, Settings};
use tempo_core::psk::{PskConfig, PskDemodulator};
use tempo_core::rtty::{BaudotEncoder, RttyConfig, RttyDemod, RttyDemodulator};

/// The feed's line for `call` at `khz`, as it is parsed. `rbn`: from a skimmer, else a human's.
fn line(call: &str, khz: f64, comment: &str, rbn: bool) -> tempo_net::cluster::ClusterSpot {
    let wire = format!("DX de W3LPL-#: {khz:.1} {call} {comment} 0312Z");
    let mut spot = tempo_net::cluster::parse_dx_spot(&wire).expect("a spot line");
    spot.rbn = rbn;
    spot
}

struct Shack {
    engine: SharedEngine,
    spots: SharedSpots,
    runner: Runner,
    _app: tauri::App<tauri::test::MockRuntime>,
}

impl Shack {
    fn new(change: impl Fn(&mut Settings)) -> Self {
        let engine: SharedEngine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN52", 0)));
        let spots: SharedSpots = Arc::new(Mutex::new(tempo_net::cluster::SpotBuffer::new(8)));
        let app = tauri::test::mock_builder()
            .manage(engine.clone())
            .manage(spots.clone())
            .invoke_handler(tauri::generate_handler![
                crate::work_spot,
                crate::work_spot_recall
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("a mock app");
        tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("a main window");
        let runner = tauri_runner(app.handle().clone());
        {
            let mut e = engine_lock(&engine);
            e.set_license_class("extra");
            let mut s = e.settings().clone();
            change(&mut s);
            e.apply_settings(s);
            e.set_frequency(14.074, "20m", "USB");
        }
        Self {
            engine,
            spots,
            runner,
            _app: app,
        }
    }

    fn ask(&self, cmd: &str, args: Value) {
        let (answer, answered) = std::sync::mpsc::channel();
        (self.runner)(
            cmd.to_string(),
            args,
            Box::new(move |result| {
                let _ = answer.send(result);
            }),
        );
        answered
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("the handler answered")
            .unwrap_or_else(|why| panic!("{cmd}: {why}"));
    }

    /// The feed brings the spot, and a window works it in `section`.
    fn click(&self, section: &str, khz: f64, comment: &str, rbn: bool) {
        self.click_on("HI3K", section, khz, comment, rbn);
    }

    fn click_on(&self, call: &str, section: &str, khz: f64, comment: &str, rbn: bool) {
        self.spots
            .lock()
            .unwrap()
            .push(line(call, khz, comment, rbn));
        self.work_call(call, section, khz, true);
    }

    fn work(&self, section: &str, khz: f64, skimmed: bool) {
        self.work_call("HI3K", section, khz, skimmed);
    }

    /// `skimmed`: the window says the row clicked was a spot from the feed.
    fn work_call(&self, call: &str, section: &str, khz: f64, skimmed: bool) {
        let mhz = khz / 1000.0;
        let band = propagation::Band::from_mhz(mhz).expect("a band").label();
        self.ask(
            "work_spot",
            json!({"mode": section, "freqMhz": mhz, "band": band, "call": call,
                   "tier": null, "skimmed": skimmed}),
        );
    }

    fn dial_khz(&self) -> f64 {
        (engine_lock(&self.engine).settings().dial_mhz * 1e6).round() / 1e3
    }

    fn tx(&self) -> bool {
        engine_lock(&self.engine).tx_enabled()
    }

    /// The audio tone an RF frequency makes in this radio, Hz, or `None` outside what an SSB filter
    /// passes. In the radio's own RTTY mode the dial reads the mark, which the radio plays at 2125.
    fn audio(&self, rf_khz: f64) -> Option<f64> {
        let e = engine_lock(&self.engine);
        let above = rf_khz * 1e3 - e.settings().dial_mhz * 1e6;
        let hz = match e.rig_mode_effective().as_str() {
            "PKTLSB" => -above,
            "PKTUSB" => above,
            "RTTY" => 2125.0 - above,
            other => panic!("commanded {other}"),
        };
        (300.0..=3000.0).contains(&hz).then_some(hz)
    }

    /// What the RTTY screen prints of a station whose mark is on `mark_khz` (space 170 Hz below it).
    fn rtty_print(&self, mark_khz: f64) -> String {
        self.rtty_print_pair(mark_khz, mark_khz - 0.17)
    }

    fn rtty_print_pair(&self, mark_khz: f64, space_khz: f64) -> String {
        let (mark, space) = (self.audio(mark_khz), self.audio(space_khz));
        let codes = BaudotEncoder::new(true).encode_over("RYRYRY CQ TEST DE HI3K HI3K CQ CQ");
        let (mut out, mut phase, mut at, mut owed) = (Vec::new(), 0.0f64, 0usize, 0.0f64);
        let mut key = |level: bool, bits: f64| {
            owed += bits * 12_000.0 / 45.45;
            while (at as f64) < owed {
                let tone = if level { mark } else { space };
                phase += std::f64::consts::TAU * tone.unwrap_or(0.0) / 12_000.0;
                out.push(if tone.is_some() {
                    phase.sin() as f32 * 0.5
                } else {
                    0.0
                });
                at += 1;
            }
        };
        key(true, 20.0);
        for code in codes {
            key(false, 1.0);
            (0..5).for_each(|b| key(code >> b & 1 == 1, 1.0));
            key(true, 1.5);
        }
        key(true, 40.0);
        let state = engine_lock(&self.engine).rtty_state();
        let mut demod = RttyDemodulator::new(RttyConfig {
            mark_hz: state.mark_hz,
            space_hz: state.space_hz,
            ..Default::default()
        });
        demod.feed(&out).iter().map(|c| c.ch).collect()
    }

    /// What the PSK screen prints of a PSK31 station on `khz`.
    fn psk_print(&self, khz: f64) -> String {
        use tempo_core::psk::modulator::{bpsk_samples, psk_over_bits, PskTxConfig};
        let Some(tone) = self.audio(khz) else {
            return String::new();
        };
        let audio = bpsk_samples(
            &psk_over_bits("CQ CQ DE HI3K HI3K"),
            &PskTxConfig {
                center_hz: tone as f32,
                ..Default::default()
            },
        );
        let mut demod = PskDemodulator::new(PskConfig {
            center_hz: engine_lock(&self.engine).psk_center_hz(),
            ..Default::default()
        });
        use tempo_core::textmode::TextDemod;
        demod.feed(&audio).iter().map(|c| c.ch).collect()
    }
}

const RTTY: &str = "RTTY 22 dB 45 BPS CQ";

/// ⭐ THE STATION IS HEARD on the screen the click opens: its own RTTY, on the air where the spot says,
/// through the radio's sideband and filter into the decoder at the tones the screen listens on.
#[test]
fn an_rtty_spot_is_printed_by_the_screen_it_opens() {
    type Way = (&'static str, fn(&mut Settings), f64);
    let ways: [Way; 4] = [
        ("AFSK", |_| {}, 2.125),
        (
            "AFSK, saved tones 1275/1445",
            |s| s.rtty_low_tone_hz = 1275,
            1.275,
        ),
        (
            "AFSK on USB",
            |s| s.rtty_afsk_sideband = "usb".into(),
            -2.295,
        ),
        ("FSK", |s| s.rtty_backend = "fsk".into(), 0.0),
    ];
    for (way, change, above) in ways {
        for khz in [7089.8, 3585.0, 14085.0] {
            let shack = Shack::new(change);
            shack.click("rtty", khz, RTTY, true);
            let printed = shack.rtty_print(khz);
            assert!(printed.contains("HI3K"), "{way}, {khz}: {printed:?}");
            assert!(
                (shack.dial_khz() - (khz + above)).abs() < 1e-6,
                "{way}, {khz}"
            );
            assert!(engine_lock(&shack.engine).tx_allowed(), "{way}, {khz}");
        }
    }
}

/// The same for an RTTY CHANNEL picked on the screen: a station calling on the plan's frequency is printed,
/// on either sideband and with every shift, and with Reverse on, one that is upside down on the same pair.
#[test]
fn a_station_on_an_rtty_channel_is_printed_when_the_channel_is_picked() {
    for (backend, side) in [("afsk", "lsb"), ("afsk", "usb"), ("fsk", "lsb")] {
        for reverse in [false, true] {
            for shift in [170, 425, 850] {
                let shack = Shack::new(|s| {
                    s.rtty_backend = backend.into();
                    s.rtty_afsk_sideband = side.into();
                    s.rtty_reverse = reverse;
                    s.rtty_shift_hz = shift;
                });
                {
                    let mut e = engine_lock(&shack.engine);
                    e.set_operating_mode("rtty", false);
                    e.pick_band("20m", Some("rtty"));
                }
                let (upper, lower) = (14083.0, 14083.0 - f64::from(shift) / 1e3);
                let printed = if reverse {
                    shack.rtty_print_pair(lower, upper)
                } else {
                    shack.rtty_print_pair(upper, lower)
                };
                let way = format!("{backend} {side} reverse={reverse} {shift}");
                assert!(printed.contains("HI3K"), "{way}: {printed:?}");
            }
        }
    }
}

/// The same for PSK: the screen listens 1000 Hz above the dial until a click nets it elsewhere.
#[test]
fn a_psk_spot_is_printed_by_the_screen_it_opens() {
    for khz in [7071.4, 14071.4, 21071.4] {
        let shack = Shack::new(|_| {});
        shack.click("keyboard", khz, "PSK31 15 dB 31 BPS CQ", true);
        let printed = shack.psk_print(khz);
        assert!(printed.contains("HI3K"), "{khz}: {printed:?}");
        assert!((shack.dial_khz() - (khz - 1.0)).abs() < 1e-6, "{khz}");
    }
    let shack = Shack::new(|_| {});
    engine_lock(&shack.engine).psk_net(1500.0);
    shack.click("keyboard", 14071.4, "PSK31 15 dB 31 BPS CQ", true);
    assert!(shack.psk_print(14071.4).contains("HI3K"));
}

/// Every other Work puts the dial where it did: a memory (a dial already), a row no skimmer named (POTA,
/// PSK Reporter's at the band's channel, a human's words), another section, another station's spot.
#[test]
fn every_other_work_keeps_the_dial_it_was_given() {
    for section in ["rtty", "keyboard", "jtty", "cw", "phone", "digital"] {
        for comment in ["RTTY CQ TEST", "PSK31 CQ", "CW 599"] {
            let shack = Shack::new(|_| {});
            shack.click(section, 14085.0, comment, false);
            assert_eq!(shack.dial_khz(), 14085.0, "{section}, a human's {comment}");
        }
        let shack = Shack::new(|_| {});
        shack.work(section, 14085.0, true);
        assert_eq!(shack.dial_khz(), 14085.0, "{section}, no spot at all");
        for comment in [RTTY, "PSK31 15 dB 31 BPS CQ", "CW 22 dB 25 WPM CQ"] {
            let shack = Shack::new(|_| {});
            shack
                .spots
                .lock()
                .unwrap()
                .push(line("HI3K", 14085.0, comment, true));
            shack.work(section, 14085.0, false);
            assert_eq!(
                shack.dial_khz(),
                14085.0,
                "{section}, a row of another source"
            );
            assert_eq!(shack.tx(), section != "digital", "{section}, armed as ever");
        }
        if !matches!(section, "rtty") {
            shack.click(section, 14085.0, RTTY, true);
            assert_eq!(shack.dial_khz(), 14085.0, "{section}, tagged RTTY");
        }
        let shack = Shack::new(|_| {});
        shack
            .spots
            .lock()
            .unwrap()
            .push(line("HI3KX", 14085.0, RTTY, true));
        shack
            .spots
            .lock()
            .unwrap()
            .push(line("HI3K", 14095.0, RTTY, true));
        shack.work(section, 14085.0, true);
        assert_eq!(shack.dial_khz(), 14085.0, "{section}, somebody else's spot");
    }
    for section in ["rtty", "keyboard"] {
        let shack = Shack::new(|_| {});
        shack
            .spots
            .lock()
            .unwrap()
            .push(line("HI3K", 14085.0, RTTY, true));
        shack.ask(
            "work_spot_recall",
            json!({"mode": section, "freqMhz": 14.085, "band": "20m"}),
        );
        assert_eq!(shack.dial_khz(), 14085.0, "a memory recalled to {section}");
    }
}

/// ⛔ NO CLICK ARMS THAT DID NOT BEFORE. Where the frequency says data the click opened FT, which arms
/// nothing; the CW or PSK screen its word opens now would arm on entry. What was on stays on.
#[test]
fn a_word_that_opens_another_screen_arms_nothing_new() {
    let psk = "PSK31 15 dB 31 BPS CQ";
    // (section, kHz, the skimmer's comment, armed after the click from FT with TX off)
    for (section, khz, comment, arms) in [
        ("keyboard", 14071.4, psk, false),
        ("cw", 7045.0, "CW 22 dB 25 WPM CQ", false),
        // As before: CW where the band plan says CW or Phone, both of which armed; an RTTY row of the
        // Needed board; and every row no skimmer named.
        ("cw", 7020.0, "CW 22 dB 25 WPM CQ", true),
        ("cw", 7056.0, "CW 22 dB 25 WPM CQ", true),
        ("rtty", 14085.0, RTTY, true),
        ("phone", 14200.0, "", true),
        ("digital", 14074.0, "FT8 -5 dB", false),
    ] {
        let shack = Shack::new(|_| {});
        assert!(!shack.tx(), "premise: off");
        shack.click(section, khz, comment, true);
        assert_eq!(shack.tx(), arms, "{section} {khz} {comment}");
        if section == "digital" {
            continue; // leaving nothing: FT to FT
        }
        let shack = Shack::new(|_| {});
        engine_lock(&shack.engine).set_operating_mode("phone", false);
        assert!(shack.tx(), "premise: on");
        shack.click(section, khz, comment, true);
        assert!(shack.tx(), "{section} {khz}: what was on stays on");
    }
    let shack = Shack::new(|_| {});
    shack.work("keyboard", 14070.0, false);
    assert!(shack.tx(), "a PSK Reporter row arms as before");
    // A station on the air from a park: the park rides the click, and the word still counts.
    for (khz, arms) in [(7045.0, false), (7020.0, true)] {
        let shack = Shack::new(|_| {});
        let spot = line("HI3K", khz, "CW 22 dB 25 WPM CQ", true);
        shack.spots.lock().unwrap().push(spot);
        shack.ask(
            "work_spot",
            json!({"mode": "cw", "freqMhz": khz / 1e3, "band": "40m", "call": "HI3K", "tier": null,
                   "park": {"program": "POTA", "reference": "US-0001"}, "skimmed": true}),
        );
        assert_eq!(shack.tx(), arms, "CW on {khz} from a park");
        assert!(engine_lock(&shack.engine).snapshot().work_park.is_some());
    }
}

/// A call, a frequency, and what the band plan alone says of the two: a US call by the FCC's lines, any
/// other by IARU's. The windows' table (`ui/src/skimmedSpots.testkit.ts`) is over the same places.
const PLACES: [(&str, f64, &str); 8] = [
    ("HI3K", 3585.0, "Digital"),
    ("K1ABC", 3585.0, "Digital"),
    ("HI3K", 7089.8, "Phone"),
    ("K1ABC", 7089.8, "Digital"),
    ("HI3K", 7045.0, "Digital"),
    ("K1ABC", 7045.0, "CW"),
    ("HI3K", 14120.0, "Phone"),
    ("K1ABC", 14120.0, "Digital"),
];

/// ⭐ THE RADIO'S HALF OF THE TABLE: every word at every place, on its own screen. The mode commanded, the
/// dial, and Enable TX after a click made with it off.
#[test]
fn every_word_at_every_place_lands_the_radio_on_its_own_screen() {
    for (call, khz, guess) in PLACES {
        for (word, section, rtty, mode, above) in [
            ("CW", "cw", "afsk", "CW", 0.0),
            ("RTTY", "rtty", "afsk", "PKTLSB", 2.125),
            ("RTTY", "rtty", "fsk", "RTTY", 0.0),
            ("FT8", "digital", "afsk", "PKTUSB", 0.0),
            ("FT4", "digital", "afsk", "PKTUSB", 0.0),
            ("PSK", "keyboard", "afsk", "PKTUSB", -1.0),
            ("PSK31", "keyboard", "afsk", "PKTUSB", -1.0),
            ("PSK63", "keyboard", "afsk", "PKTUSB", -1.0),
        ] {
            let shack = Shack::new(|s| s.rtty_backend = rtty.into());
            shack.click_on(call, section, khz, &format!("{word} 20 dB CQ"), true);
            let at = format!("{call} {khz} {word} {rtty}");
            let commanded = engine_lock(&shack.engine).rig_mode_effective();
            assert_eq!(commanded, mode, "{at}");
            assert!(
                (shack.dial_khz() - (khz + above)).abs() < 1e-6,
                "{at}: {}",
                shack.dial_khz()
            );
            let arms = match section {
                "digital" => false,
                "rtty" => true,
                _ => guess != "Digital", // Phone's and CW's screens armed as FT's did not
            };
            assert_eq!(shack.tx(), arms, "{at}");
        }
    }
}

/// The licence lock is untouched and judges the mark, where the signal goes out, not the dial 2 kHz above it.
#[test]
fn the_licence_lock_judges_the_signal_and_not_the_dial() {
    for (khz, allowed) in [
        (14149.8, true),
        (14150.3, false),
        (7124.8, true),
        (7125.3, false),
    ] {
        let shack = Shack::new(|_| {});
        shack.click("rtty", khz, RTTY, true);
        assert_eq!(engine_lock(&shack.engine).tx_allowed(), allowed, "{khz}");
    }
}

/// The programs on Nexus's TCI server are told the SPOT's own frequency, not the dial that stands off it.
#[test]
fn programs_are_told_the_spots_own_frequency() {
    type Keying = fn(&mut Settings);
    let ways: [(&str, &str, Keying); 4] = [
        ("rtty", RTTY, |_| {}),
        ("rtty", RTTY, |s| s.rtty_afsk_sideband = "usb".into()),
        ("rtty", RTTY, |s| s.rtty_backend = "fsk".into()),
        ("keyboard", "PSK31 15 dB 31 BPS CQ", |_| {}),
    ];
    for (section, comment, keying) in ways {
        let shack = Shack::new(|s| {
            s.tci_server = true;
            s.tci_server_spots = true;
            keying(s);
        });
        shack.click(section, 14085.0, comment, true);
        let told = engine_lock(&shack.engine).take_tci_spot_clicks();
        assert_eq!(told, [("HI3K".to_string(), 14_085_000)], "{section}");
    }
}

/// "UP 5" with the dial off the spot: the transmit dial is 5 kHz above the RECEIVE dial, so the signal goes
/// out 5 kHz above the station's own, on either sideband.
#[test]
fn a_split_goes_with_the_dial_that_stands_off_the_spot() {
    type Keying = fn(&mut Settings);
    let ways: [(&str, &str, Keying, f64); 4] = [
        ("rtty", RTTY, |_| {}, 2.125),
        (
            "rtty",
            RTTY,
            |s| s.rtty_afsk_sideband = "usb".into(),
            -2.295,
        ),
        ("rtty", RTTY, |s| s.rtty_backend = "fsk".into(), 0.0),
        ("keyboard", "PSK31 15 dB 31 BPS CQ", |_| {}, -1.0),
    ];
    for (section, comment, keying, above) in ways {
        let shack = Shack::new(keying);
        // The offset is in a person's spot of the same station, a little off the skimmer's.
        let person = line("HI3K", 14088.0, "UP 5", false);
        shack.spots.lock().unwrap().push(person);
        shack.click(section, 14085.0, comment, true);
        let tx = engine_lock(&shack.engine).take_split_request().flatten();
        let tx_khz = tx.expect("a split is asked for") * 1e3;
        assert!(
            (shack.dial_khz() - (14085.0 + above)).abs() < 1e-6,
            "{section}"
        );
        assert!(
            (tx_khz - (14090.0 + above)).abs() < 1e-6,
            "{section}: {tx_khz}"
        );
    }
}

/// The mode the Needed board is told of a spot from the feed, or `None` when the row is not there.
fn needed(call: &str, khz: f64, comment: &str, rbn: bool, class: LicenseClass) -> Option<String> {
    let spots = [line(call, khz, comment, rbn)];
    let heard = crate::cluster_spot_heards(&spots, Some((42.0, -89.0)), "W9XYZ", class);
    heard.first().map(|h| h.mode.clone())
}

/// ⭐ EVERY WORD, a US and a DX call, three bands: what the Needed row says it is. Without a skimmer's
/// word, and with a word no screen is opened by, the row says what its frequency says, as before.
#[test]
fn a_needed_row_from_a_skimmer_says_its_own_mode() {
    let open = LicenseClass::Open;
    for (call, khz, guess) in PLACES {
        for word in ["CW", "RTTY", "FT8", "FT4", "PSK", "PSK31", "PSK63"] {
            let mode = needed(call, khz, &format!("{word} 20 dB CQ"), true, open).expect(word);
            assert_eq!(mode, word, "{call} {khz}");
        }
        for (comment, rbn) in [
            ("RTTY 20 dB CQ", false),
            ("CW tnx", false),
            ("FT8 loud", false),
            ("JS8 20 dB", true),
            ("JT65 20 dB", true),
            ("NCDXF 20 dB", true),
            ("", true),
        ] {
            let mode = needed(call, khz, comment, rbn, open).expect(comment);
            assert_eq!(mode, guess, "{call} {khz} {comment:?} skimmer={rbn}");
        }
    }
}

/// A map dot carries the word of the spot whose frequency it has, beside the band plan's guess, and no other.
#[test]
fn a_map_dot_carries_its_skimmers_word() {
    let dot = |call: &str, mhz: Option<f64>| {
        let heard = propagation::PathSpot {
            time: 100,
            tx_call: call.into(),
            tx_grid: None,
            rx_call: "W3LPL".into(),
            rx_grid: None,
            band: propagation::Band::B40,
            mode: Some("Phone".into()),
            snr: None,
            freq_mhz: mhz,
        };
        propagation::build_map_spots(100, "W9XYZ", &[heard], 9).remove(0)
    };
    let word = |dot: propagation::MapSpot, comment: &str, rbn: bool| {
        let mut dots = [dot];
        let spots: SharedSpots = Default::default();
        spots
            .lock()
            .unwrap()
            .push(line("HI3K", 7089.8, comment, rbn));
        crate::name_skimmed_map_spots(&mut dots, &spots, std::time::Duration::from_secs(1200));
        assert_eq!(dots[0].mode.as_deref(), Some("Phone"), "the guess stays");
        dots[0].skimmed.clone()
    };
    let here = Some(7.0898);
    for m in ["CW", "RTTY", "FT8", "FT4", "PSK", "PSK31", "PSK63"] {
        let comment = format!("{m} 20 dB CQ");
        assert_eq!(word(dot("HI3K", here), &comment, true).as_deref(), Some(m));
    }
    assert_eq!(
        word(dot("HI3K", here), RTTY, false),
        None,
        "a human's comment"
    );
    assert_eq!(word(dot("HI3K", here), "JS8 1 dB", true), None);
    assert_eq!(
        word(dot("HI3K", Some(7.074)), RTTY, true),
        None,
        "another report's frequency"
    );
    assert_eq!(word(dot("HI3K", None), RTTY, true), None, "no frequency");
    assert_eq!(word(dot("HI8X", here), RTTY, true), None, "another station");
}

/// The licence question the Needed board asks is about the mode the click opens: RTTY on 7.0898 is inside a
/// US operator's data segment, and Phone there is not. A row nobody named is judged as before.
#[test]
fn the_needed_board_judges_the_licence_in_the_mode_the_click_opens() {
    let extra = LicenseClass::Extra;
    let rtty = needed("HI3K", 7089.8, RTTY, true, extra);
    assert_eq!(rtty.as_deref(), Some("RTTY"));
    assert_eq!(needed("HI3K", 7089.8, RTTY, false, extra), None);
    assert_eq!(
        needed("HI3K", 14160.0, RTTY, true, extra),
        None,
        "no data there"
    );
}

/// The Spots boards' own question of the same kind, their My privileges filter: the row's class stays the
/// band plan's.
#[test]
fn my_privileges_asks_about_the_mode_the_click_opens() {
    let licensed = |khz, rbn| {
        let engine: SharedEngine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN52", 0)));
        engine_lock(&engine).set_license_class("extra");
        let spots: SharedSpots = Default::default();
        spots.lock().unwrap().push(line("HI3K", khz, RTTY, rbn));
        let rows = crate::read_spots_with(&spots, &[], &engine, false, &|| None).expect("rows");
        (rows[0].licensed, rows[0].mode.clone())
    };
    assert_eq!(licensed(7089.8, true), (true, "Phone".into()));
    assert_eq!(licensed(7089.8, false), (false, "Phone".into()));
    assert_eq!(licensed(14160.0, true), (false, "Phone".into()));
}
