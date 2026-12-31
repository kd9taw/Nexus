//! Whose sound card is it? Made-up stations on each system: what is plugged in where, and the
//! card each radio must get, or the word that Nexus does not know.
//!
//! The names and places are written as each system writes them (`usbplace`). No station here was
//! read from a real radio: that a radio with a chip for CAT and one for sound is a hub with both
//! behind it was measured on a Mac with an FT-710 and an FTX-1 (`usbtopo`); for the others it is
//! assumed.

use std::collections::HashMap;
use tempo_audio::audiodev::{devices_from_cpal_names, AudioDevice};
use tempo_audio::ports::UsbPort;
use tempo_audio::usbplace::{PlacedDevice, UsbPlace};
use tempo_audio::usbrig::{detect_rigs, pair_sound_cards, HostOs, SoundCard};
use HostOs::{Linux, MacOs, Windows};
use SoundCard::{Found, Likely, Missing, Unclear};

const SYSTEMS: [HostOs; 3] = [Linux, MacOs, Windows];
const CP2105: (u16, u16, &str) = (0x10C4, 0xEA70, "CP2105 Dual USB to UART Bridge Controller");
const CP2102: (u16, u16, &str) = (0x10C4, 0xEA60, "CP2102 USB to UART Bridge Controller");
const CODEC: &str = "USB AUDIO CODEC";

/// The sockets on the way to a device (`2.1`), as `system` writes them.
fn at(system: HostOs, sockets: &str) -> Option<UsbPlace> {
    let way: Vec<u32> = sockets.split('.').map(|s| s.parse().unwrap()).collect();
    match system {
        Linux => UsbPlace::from_linux(&format!("1-{sockets}")),
        Windows => {
            let way: String = way.iter().map(|s| format!("#USB({s})")).collect();
            UsbPlace::from_windows(&format!("PCIROOT(0)#PCI(1400)#USBROOT(0){way}#USBMI(0)"))
        }
        MacOs => UsbPlace::from_macos(
            way.iter()
                .enumerate()
                .fold(0x1400_0000, |id, (i, s)| id | s << (20 - 4 * i)),
        ),
    }
}

#[derive(Default)]
struct Station {
    ports: Vec<UsbPort>,
    places: HashMap<String, UsbPlace>,
    /// The card's own name and its place, in the system's order.
    cards: Vec<(String, Option<UsbPlace>)>,
}

/// What a port got: the word, and the places of its two cards.
type Got = (
    SoundCard,
    Option<Option<UsbPlace>>,
    Option<Option<UsbPlace>>,
);

impl Station {
    fn port(
        mut self,
        system: HostOs,
        name: &str,
        chip: (u16, u16, &str),
        serial: &str,
        i: u8,
        way: &str,
    ) -> Self {
        self.ports.push(UsbPort {
            port_name: name.into(),
            vid: chip.0,
            pid: chip.1,
            product: chip.2.into(),
            manufacturer: "Silicon Labs".into(),
            serial: serial.into(),
            interface: Some(i),
        });
        if let Some(place) = (!way.is_empty()).then(|| at(system, way)).flatten() {
            self.places.insert(name.into(), place);
        }
        self
    }

    /// A Yaesu with two ports on one chip, and its sound card, behind a hub of its own.
    fn yaesu(self, system: HostOs, ports: (&str, &str), serial: &str, hub: &str) -> Self {
        let chip = format!("{hub}.1");
        self.port(system, ports.0, CP2105, serial, 0, &chip)
            .port(system, ports.1, CP2105, serial, 1, &chip)
            .card(system, CODEC, &format!("{hub}.2"))
    }

    fn card(mut self, system: HostOs, name: &str, way: &str) -> Self {
        let place = (!way.is_empty()).then(|| at(system, way)).flatten();
        self.cards.push((name.into(), place));
        self
    }

    /// One direction's list as the pickers show it.
    fn list(&self, system: HostOs, direction: &str) -> Vec<PlacedDevice> {
        let names = self.cards.iter().map(|(n, _)| n.clone());
        let devices: Vec<AudioDevice> = match system {
            // ALSA's own names, one for each card.
            Linux => names
                .enumerate()
                .map(|(i, label)| AudioDevice {
                    name: format!("plughw:CARD=card{i},DEV=0"),
                    label,
                })
                .collect(),
            MacOs => devices_from_cpal_names(names.collect()),
            Windows => {
                devices_from_cpal_names(names.map(|n| format!("{direction} ({n})")).collect())
            }
        };
        let places = self.cards.iter().map(|(_, p)| p.clone());
        (devices.into_iter().zip(places))
            .map(|(device, place)| PlacedDevice { device, place })
            .collect()
    }

    /// What each port gets, by its name. A card is told by its place, never by its name.
    fn got(&self, system: HostOs) -> HashMap<String, Got> {
        let mut rigs = detect_rigs(&self.ports, system);
        let (input, output) = (
            self.list(system, "Microphone"),
            self.list(system, "Speakers"),
        );
        pair_sound_cards(&mut rigs, &self.places, &input, &output);
        let place = |list: &[PlacedDevice], name: &Option<String>| {
            let name = name.as_ref()?;
            let of_it: Vec<_> = list.iter().filter(|c| c.device.name == *name).collect();
            assert_eq!(of_it.len(), 1, "{name} names one card");
            Some(of_it[0].place.clone())
        };
        rigs.iter()
            .map(|r| {
                let word = r.sound_card.expect("looked at");
                let cards = (
                    place(&input, &r.suggested_audio),
                    place(&output, &r.suggested_audio_out),
                );
                (r.port_name.clone(), (word, cards.0, cards.1))
            })
            .collect()
    }
}

fn found(system: HostOs, way: &str) -> Got {
    (Found, Some(at(system, way)), Some(at(system, way)))
}

/// The only card named as a radio's, for the only radio: filled in, and said to be checked.
fn likely(system: HostOs, way: &str) -> Got {
    (Likely, Some(at(system, way)), Some(at(system, way)))
}

#[track_caller]
fn check(system: HostOs, station: &Station, want: &[(&str, Got)]) {
    let want: HashMap<String, Got> = want
        .iter()
        .map(|(p, g)| (p.to_string(), g.clone()))
        .collect();
    assert_eq!(station.got(system), want, "{system:?}");
}

const NONE: Got = (Missing, None, None);
const NOT_KNOWN: Got = (Unclear, None, None);

#[test]
fn an_ftdx10_gets_the_card_behind_its_own_hub() {
    for s in SYSTEMS {
        let station = Station::default()
            .card(s, "Realtek High Definition Audio", "")
            .yaesu(s, ("cat", "key"), "00A5B1C2", "2");
        check(
            s,
            &station,
            &[("cat", found(s, "2.2")), ("key", found(s, "2.2"))],
        );
    }
}

/// The two show the same name for everything, and the system lists the cards in the other order.
#[test]
fn two_identical_radios_each_get_their_own_card() {
    for s in SYSTEMS {
        for (one, two) in [("00A5B1C2", "00B7D3E4"), ("", "")] {
            let mut station = Station::default()
                .yaesu(s, ("cat1", "key1"), one, "2")
                .yaesu(s, ("cat2", "key2"), two, "3");
            let want = [
                ("cat1", found(s, "2.2")),
                ("key1", found(s, "2.2")),
                ("cat2", found(s, "3.2")),
                ("key2", found(s, "3.2")),
            ];
            check(s, &station, &want);
            station.cards.reverse();
            check(s, &station, &want);
        }
    }
}

/// Both radios on one hub on the desk: each still has its own hub inside.
#[test]
fn two_identical_radios_on_one_hub_each_get_their_own_card() {
    for s in SYSTEMS {
        let mut station = Station::default()
            .yaesu(s, ("cat1", "key1"), "", "4.1")
            .yaesu(s, ("cat2", "key2"), "", "4.2");
        station.cards.reverse();
        let want = [
            ("cat1", found(s, "4.1.2")),
            ("key1", found(s, "4.1.2")),
            ("cat2", found(s, "4.2.2")),
            ("key2", found(s, "4.2.2")),
        ];
        check(s, &station, &want);
    }
}

/// A headset with the same kind of chip, listed first: in the computer, and on the radio's desk hub.
#[test]
fn a_headset_is_never_taken_for_the_radios_card() {
    for s in SYSTEMS {
        for (radio, headset) in [("2", "3"), ("4.1", "4.2")] {
            for name in ["USB AUDIO CODEC", "USB PnP Sound Device", "Headset"] {
                let station = Station::default().card(s, name, headset).yaesu(
                    s,
                    ("cat", "key"),
                    "00A5B1C2",
                    radio,
                );
                let own = found(s, &format!("{radio}.2"));
                check(s, &station, &[("cat", own.clone()), ("key", own)]);
            }
        }
    }
}

/// A cable without sound gets no card, whatever else is plugged in.
#[test]
fn a_plain_cable_has_no_card_of_its_own() {
    for s in SYSTEMS {
        let cable = || Station::default().port(s, "cat", CP2102, "0001", 0, "2");
        check(s, &cable(), &[("cat", NONE)]);
        let beside = cable().card(s, "Realtek High Definition Audio", "").card(
            s,
            "USB PnP Sound Device",
            "3",
        );
        check(s, &beside, &[("cat", NONE)]);
        // Beside it on a hub: a headset that does not look like a radio's card, then two cables.
        let hub = || Station::default().port(s, "cat", CP2102, "0001", 0, "2.1");
        let headset = hub().card(s, "Headset", "2.2");
        check(s, &headset, &[("cat", NOT_KNOWN)]);
        let two = hub()
            .port(s, "other", CP2102, "0001", 0, "2.3")
            .card(s, CODEC, "2.2");
        check(s, &two, &[("cat", NOT_KNOWN), ("other", NOT_KNOWN)]);
    }
}

/// Two devices behind the one hub in the cable: a serial chip and a sound chip.
#[test]
fn a_digirig_gets_its_own_sound_chip() {
    for s in SYSTEMS {
        let station = Station::default()
            .card(s, "USB PnP Sound Device", "3")
            .port(s, "cat", CP2102, "0001", 0, "2.1")
            .card(s, "USB PnP Sound Device", "2.3");
        check(s, &station, &[("cat", found(s, "2.3"))]);
    }
}

#[test]
fn an_ic_7300_gets_its_own_card_beside_a_second_icom() {
    for s in SYSTEMS {
        let station = Station::default()
            .card(s, "USB Audio CODEC", "3.4")
            .port(s, "7300", CP2102, "IC-7300_02012345", 0, "2.1")
            .card(s, "USB Audio CODEC", "2.2")
            // A radio with a chip for each of its two ports.
            .port(s, "9700a", CP2102, "IC-9700 13001234 A", 0, "3.1")
            .port(s, "9700b", CP2102, "IC-9700 13001234 B", 0, "3.2");
        let want = [
            ("7300", found(s, "2.2")),
            ("9700a", found(s, "3.4")),
            ("9700b", found(s, "3.4")),
        ];
        check(s, &station, &want);
    }
}

/// One USB device with the port and the card in it, straight at the computer: the name of the
/// card does not matter.
#[test]
fn a_radio_that_is_one_usb_device_gets_the_card_in_it() {
    for s in SYSTEMS {
        let ic705 = (0x0C26, 0x0036, "IC-705");
        let station = Station::default()
            .card(s, "USB AUDIO CODEC", "1")
            .port(s, "cat", ic705, "IC-705 12001234 A", 0, "5")
            .card(s, "IC-705", "5");
        check(s, &station, &[("cat", found(s, "5"))]);
    }
}

/// The old Windows sound calls cut a name after 31 characters.
#[test]
fn a_name_that_windows_cut_short_is_no_hindrance() {
    for name in ["USB AUDIO  CODEC", "USB AUDIO CODE", "USB PnP Sound De"] {
        let mut station = Station::default().yaesu(Windows, ("cat", "key"), "00A5B1C2", "2");
        station.cards[0].0 = name.into();
        let own = found(Windows, "2.2");
        check(Windows, &station, &[("cat", own.clone()), ("key", own)]);
    }
}

/// The ports are there first. Until the card has come, another one is at most the only one here,
/// never said to be the radio's own.
#[test]
fn a_card_that_comes_later_than_the_port_is_found_when_it_is_there() {
    for s in SYSTEMS {
        let mut station = Station::default()
            .yaesu(s, ("cat", "key"), "00A5B1C2", "2")
            .card(s, "USB AUDIO CODEC", "3");
        let card = station.cards.remove(0);
        let other = likely(s, "3");
        check(s, &station, &[("cat", other.clone()), ("key", other)]);
        station.cards.push(card);
        let own = found(s, "2.2");
        check(s, &station, &[("cat", own.clone()), ("key", own)]);
    }
}

/// The system does not say where one of the two is: a name of the radio's own is proof for one
/// radio, and anything else is not known.
#[test]
fn without_a_place_only_the_radios_own_name_counts() {
    for s in SYSTEMS {
        let ic705 = (0x0C26, 0x0036, "IC-705");
        let one = || Station::default().port(s, "cat", ic705, "IC-705 12001234 A", 0, "");
        let own = (Found, Some(None), Some(None));
        check(s, &one().card(s, "IC-705 Audio", ""), &[("cat", own)]);
        for name in ["USB PnP Sound Device", "USB Audio Device"] {
            check(s, &one().card(s, name, ""), &[("cat", NOT_KNOWN)]);
            check(s, &one().card(s, name, "3"), &[("cat", NOT_KNOWN)]);
        }
        check(s, &one().card(s, "Realtek", ""), &[("cat", NONE)]);
        let two = one()
            .port(s, "cat2", ic705, "IC-705 12005678 A", 0, "")
            .card(s, "IC-705 Audio", "");
        check(s, &two, &[("cat", NOT_KNOWN), ("cat2", NOT_KNOWN)]);
    }
}

/// A card that so far shows one direction only, or has the other switched off: nothing is picked for
/// one direction with the other left to the operator, who is told to choose both.
#[test]
fn a_card_with_one_direction_is_not_half_picked() {
    for s in SYSTEMS {
        let station = Station::default().yaesu(s, ("cat", "key"), "0001", "2");
        let mut rigs = detect_rigs(&station.ports, s);
        let input = station.list(s, "Microphone");
        pair_sound_cards(&mut rigs, &station.places, &input, &[]);
        for r in &rigs {
            let got = (r.sound_card, &r.suggested_audio, &r.suggested_audio_out);
            assert_eq!(got, (Some(SoundCard::Unclear), &None, &None), "{s:?}");
        }
    }
}

/// An older radio on a CAT cable, with its sound in a box of its own in another socket: the box is
/// the only card here with a radio's name, and the row asks to check it.
#[test]
fn one_radio_and_one_radio_card_apart_are_put_together_and_to_be_checked() {
    for s in SYSTEMS {
        let cable = || {
            Station::default()
                .card(s, "Realtek High Definition Audio", "")
                .port(s, "cat", CP2102, "0001", 0, "2")
        };
        // SignaLink and most RIGblasters; two spaces, as Windows and Linux write it; renamed.
        for name in [
            CODEC,
            "USB AUDIO  CODEC",
            "USB Audio CODEC",
            "SignaLink USB",
        ] {
            let station = cable().card(s, name, "3");
            check(s, &station, &[("cat", likely(s, "3"))]);
        }
        // Beside a headset, a webcam and a screen, none of which has a radio's name.
        let desk = cable()
            .card(s, "USB PnP Sound Device", "5")
            .card(s, "USB Audio Device", "6")
            .card(s, "HD Pro Webcam C920", "7")
            .card(s, CODEC, "3");
        check(s, &desk, &[("cat", likely(s, "3"))]);
        // On one desk hub with the cable and a headset, the place does not tell the two apart.
        let hub = Station::default()
            .port(s, "cat", CP2102, "0001", 0, "4.1")
            .card(s, "USB PnP Sound Device", "4.2")
            .card(s, CODEC, "4.3");
        check(s, &hub, &[("cat", likely(s, "4.3"))]);
    }
}

/// The dock's own sound is on the hub the cable is on. It is the computer's, so the box counts.
#[test]
fn the_docks_own_sound_is_not_the_cables() {
    for s in SYSTEMS {
        let dock = || {
            Station::default()
                .port(s, "cat", CP2102, "0001", 0, "4.1")
                .card(s, "Realtek USB Audio", "4.4")
        };
        check(s, &dock(), &[("cat", NOT_KNOWN)]);
        check(s, &dock().card(s, CODEC, "3"), &[("cat", likely(s, "3"))]);
    }
}

/// The system gives no place for the port, or none for the card: a radio alone with its card.
#[test]
fn one_radio_and_one_radio_card_without_a_place_are_put_together_and_to_be_checked() {
    for s in SYSTEMS {
        let mut no_port = Station::default().yaesu(s, ("cat", "key"), "0001", "2");
        no_port.places.clear();
        let got = likely(s, "2.2");
        check(s, &no_port, &[("cat", got.clone()), ("key", got)]);
        let mut no_card = Station::default().yaesu(s, ("cat", "key"), "0001", "2");
        no_card.cards[0].1 = None;
        let got = (Likely, Some(None), Some(None));
        check(s, &no_card, &[("cat", got.clone()), ("key", got)]);
        // A cable that names itself: its chip has the name of cheap headsets, which count for no other.
        let digirig = (0x10C4, 0xEA60, "Digirig Mobile");
        let cable = Station::default()
            .port(s, "cat", digirig, "0001", 0, "")
            .card(s, "USB PnP Sound Device", "2.3");
        check(s, &cable, &[("cat", likely(s, "2.3"))]);
    }
}

/// Two radios or two such cards: which belongs to which is not known, so nothing is filled in.
#[test]
fn two_radios_or_two_radio_cards_are_never_put_together() {
    for s in SYSTEMS {
        let cable = || Station::default().port(s, "cat", CP2102, "0001", 0, "2");
        let cards = cable().card(s, CODEC, "3").card(s, CODEC, "5");
        check(s, &cards, &[("cat", NONE)]);
        let radios = cable()
            .port(s, "other", CP2102, "0002", 0, "3")
            .card(s, CODEC, "5");
        check(s, &radios, &[("cat", NONE), ("other", NONE)]);
        // The second radio's own card is never the cable's, nor is a box beside it.
        let own = Station::default()
            .yaesu(s, ("cat2", "key2"), "00A5B1C2", "3")
            .port(s, "cat", CP2102, "0001", 0, "2");
        let its = [("cat2", found(s, "3.2")), ("key2", found(s, "3.2"))];
        let want = [its[0].clone(), its[1].clone(), ("cat", NONE)];
        check(s, &own, &want);
        check(s, &own.card(s, CODEC, "5"), &want);
    }
}

/// Something on USB that is no radio does not stand in the way, and gets no sound card. A card in
/// that very device is its own, whatever it is called.
#[test]
fn a_device_that_is_no_radio_gets_no_card_and_keeps_its_own() {
    let gps = (0x1546, 0x01A7, "u-blox 7 - GPS/GNSS Receiver");
    for s in SYSTEMS {
        let station = || {
            Station::default()
                .port(s, "cat", CP2102, "0001", 0, "2")
                .port(s, "gps", gps, "", 0, "4")
        };
        let beside = station().card(s, CODEC, "3");
        check(s, &beside, &[("cat", likely(s, "3")), ("gps", NONE)]);
        let no_radio = Station::default()
            .port(s, "gps", gps, "", 0, "4")
            .card(s, CODEC, "3");
        check(s, &no_radio, &[("gps", NONE)]);
        let inside = station().card(s, CODEC, "4");
        check(s, &inside, &[("cat", NONE), ("gps", found(s, "4"))]);
    }
}

/// One card that only receives and another that only sends are not one radio's.
#[test]
fn two_halves_of_two_cards_are_never_put_together() {
    for s in SYSTEMS {
        let station = |way: &str| {
            Station::default()
                .port(s, "cat", CP2102, "0001", 0, "2")
                .card(s, CODEC, way)
        };
        let (one, other) = (station("3"), station("5"));
        let mut rigs = detect_rigs(&one.ports, s);
        let (input, output) = (one.list(s, "Microphone"), other.list(s, "Speakers"));
        pair_sound_cards(&mut rigs, &one.places, &input, &output);
        let got = (
            rigs[0].sound_card,
            &rigs[0].suggested_audio,
            &rigs[0].suggested_audio_out,
        );
        assert_eq!(got, (Some(Missing), &None, &None), "{s:?}");
    }
}
