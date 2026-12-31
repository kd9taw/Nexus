//! While FreeDV is Phone's mode nothing but Tune may key the radio, whoever asks, and whoever has
//! not picked it notices nothing. And FreeDV ends where the radio goes to FM.
use super::*;
use crate::freedv_native::{FreedvHelper, FreedvNativeDto, FreedvTxRefusal};
use crate::mic::{MicFeed, MicFrame, MicTick, MIC, PC_MIC};
use crate::remote_control::ptt_hold::PttHold;
use crate::remote_control::transmit::TransmitAuthority;
use tempo_net::tci::server::{KeyKind, Mic, Refusal};

/// On 40 m Phone with TX on, everything allowed, and programs allowed to key.
pub(super) fn station(set: fn(&mut Settings)) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    let mut s = e.settings.clone();
    s.ensure_radio_profiles();
    s.cat_broker_ptt = true;
    set(&mut s);
    s.sync_active_from_flat();
    e.apply_restored_settings(s);
    e.set_license_class("extra");
    e.freedv_link().provide(true);
    e.set_operating_mode("phone", false);
    e.set_frequency(7.177, "40m", "LSB");
    e.settings.tci_server_tx = true;
    arm(&mut e);
    e
}

/// The operator's own TX Off and TX On, which let a program key again as well.
fn arm(e: &mut Engine) {
    e.set_tx_enabled(false);
    e.set_tx_enabled_by_operator(true);
    assert!(e.tx_enabled());
}

/// The radio's mode in RADEV2: DATA on the upper sideband in a build that sends it, for the radio to
/// take the computer's audio, and USB in one that only receives.
pub(super) fn radev2_word(e: &Engine) -> &'static str {
    match e.freedv_transmit_built {
        true => "PKTUSB",
        false => "USB",
    }
}

struct Road {
    what: &'static str,
    set: fn(&mut Settings),
    /// Presses, and says whether it keys the radio.
    key: fn(&mut Engine) -> bool,
}

pub(super) fn mic_on(s: &mut Settings) {
    s.pc_mic = true;
    s.pc_mic_device = "Desk Microphone".into();
    s.audio_in = "Radio Codec".into();
}

const TUNE: &str = "Tune";

const ROADS: [Road; 10] = [
    Road {
        what: "PTT, the radio's microphone",
        set: |_| (),
        key: |e| {
            e.set_ptt(true);
            e.manual_ptt()
        },
    },
    Road {
        what: "Space, a page's numbered press",
        set: |_| (),
        key: |e| {
            e.set_ptt_from_page(true, "page".into(), 1);
            e.manual_ptt()
        },
    },
    Road {
        what: "PTT, this computer's microphone",
        set: mic_on,
        key: |e| {
            e.set_ptt(true);
            let t = Instant::now();
            let _ = e.poll_pc_mic(t, 20.0, 1);
            e.push_pc_mic(&vec![0.25; PC_MIC.samples(40) as usize], t);
            e.poll_pc_mic(t, 20.0, 1) == MicTick::Key
        },
    },
    Road {
        what: "the voice keyer",
        set: |_| (),
        key: |e| e.send_voice(vec![0.2; 12_000]).is_ok() && e.poll_voice().is_some(),
    },
    Road {
        what: "the Remote microphone",
        set: |_| (),
        key: |e| {
            let transmit = TransmitAuthority::default();
            e.set_remote_transmit_revocation(transmit.revocation());
            e.set_remote_ptt_hold(PttHold::default());
            let feed = MicFeed::default();
            e.set_remote_mic_feed(feed.clone());
            let t = Instant::now();
            let presence = TransmitAuthority::default();
            let presence = presence.permit(t + Duration::from_secs(5)).unwrap();
            assert!(e.hold_remote_presence(presence, t));
            if !e.arm_remote_mic(t) {
                return false;
            }
            feed.push(MicFrame {
                seq: 1,
                media: 0,
                arrived: t,
                samples: vec![0.5; MIC.samples(20) as usize],
            })
            .unwrap();
            e.poll_mic(t, 20.0, 1) == MicTick::Key
        },
    },
    Road {
        what: "a logger's key on the shared CAT port",
        set: |_| (),
        key: |e| e.broker_ptt(true) && e.manual_ptt(),
    },
    Road {
        what: "a logger's voice memory",
        set: |_| (),
        key: |e| {
            e.request_voice_mem(1) && e.take_voice_mem().is_some() && e.confirm_voice_mem_play()
        },
    },
    Road {
        what: "a program's key on the TCI server",
        set: |_| (),
        key: |e| e.tci_key(1, KeyKind::Mic(Mic::Selected), false).is_ok() && e.manual_ptt(),
    },
    Road {
        what: "a program's own audio on the TCI server",
        set: |_| (),
        key: |e| {
            e.tci_note_modulation(1, &tempo_net::tci::wire::Word::new("usb").unwrap());
            e.tci_key(1, KeyKind::Tci, true).is_ok() && e.tci_over_armed()
        },
    },
    Road {
        what: TUNE,
        set: |_| (),
        key: |e| {
            e.set_tune(true);
            e.tuning()
        },
    },
];

/// Something would key the radio now, or the radio plays a memory nobody has stopped.
fn anything_keys(e: &mut Engine) -> bool {
    let t = Instant::now();
    e.manual_ptt()
        || e.poll_voice().is_some()
        || e.poll_pc_mic(t, 20.0, 1) == MicTick::Key
        || e.poll_mic(t, 20.0, 1) == MicTick::Key
        || e.program_voice_mem_sent
        || e.tci_over_armed()
        || e.tx_owner().is_some_and(|o| o != TxOwner::Tune)
}

/// In a build that receives only, and in one that sends FreeDV with its program running: there PTT with
/// this computer's microphone arms an over, and the plain voice pushed into it here keys nothing.
#[test]
fn in_freedv_nothing_keys_but_tune() {
    let mut wrong = String::new();
    for road in &ROADS {
        for (freedv, sends) in [(false, false), (true, false), (false, true), (true, true)] {
            let mut e = station(road.set);
            if sends {
                e.build_freedv_transmit_for_test();
            }
            e.select_freedv(freedv);
            e.freedv_link().show(FreedvNativeDto {
                helper: FreedvHelper::Ready,
                ..Default::default()
            });
            e.freedv_tick();
            assert!(e.tx_enabled() && e.freedv_link().selected() == freedv);
            let keyed = (road.key)(&mut e);
            let what = format!("FreeDV {freedv}, sends it {sends}, {}", road.what);
            eprintln!("{what} | keys {keyed}");
            if keyed != (!freedv || road.what == TUNE) {
                wrong += &format!("{what}: keyed {keyed}\n");
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

#[test]
fn a_key_held_when_freedv_is_picked_ends_and_does_not_come_back() {
    let mut wrong = String::new();
    for road in &ROADS {
        let mut e = station(road.set);
        assert!((road.key)(&mut e), "{}", road.what);
        if road.what == "the voice keyer" {
            e.set_voice_on_air(true);
        }
        let _ = e.take_voice_mem_halt();
        e.slot_tx_abort = false;
        e.select_freedv(true);
        if road.what == TUNE {
            assert!(e.tuning(), "Tune may go on");
            e.set_tune(false);
            assert!(!e.tuning());
            continue;
        }
        // The loop's word after it has cut what was on the air.
        let cut = match road.what {
            "the voice keyer" => e.slot_tx_abort,
            "PTT, this computer's microphone" => e.take_pc_mic_abort(),
            "the Remote microphone" => e.take_mic_abort(),
            "a logger's voice memory" => e.take_voice_mem_halt(),
            _ => true,
        };
        e.set_voice_on_air(false);
        let held = anything_keys(&mut e);
        e.select_freedv(false);
        let back = anything_keys(&mut e);
        eprintln!("{} | cut {cut} | held {held} | back {back}", road.what);
        if !cut || held || back {
            wrong += &format!("{}: cut {cut}, held {held}, back {back}\n", road.what);
        }
        assert!(e.tx_enabled(), "{}: the operator's TX On stays", road.what);
        arm(&mut e);
        assert!((road.key)(&mut e), "{}: a new press keys", road.what);
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// The same for one that waits behind a Tune, which hides it from the arbiter.
#[test]
fn a_key_behind_a_tune_does_not_wait_for_the_end_of_freedv() {
    let mut wrong = String::new();
    for road in ROADS.iter().filter(|r| r.what != TUNE) {
        let mut e = station(road.set);
        e.set_tune(true);
        assert!(e.tuning());
        let keyed = (road.key)(&mut e);
        if road.what == "the voice keyer" {
            // The loop has not taken this one.
            e.set_voice_on_air(false);
            e.voice_tx = Some(vec![0.2; 12_000]);
        }
        e.select_freedv(true);
        e.set_tune(false);
        let held = anything_keys(&mut e);
        e.select_freedv(false);
        let back = anything_keys(&mut e);
        eprintln!(
            "behind a Tune | {} | {keyed} | held {held} | back {back}",
            road.what
        );
        if held || back {
            wrong += &format!("{}: held {held}, back {back}\n", road.what);
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// Each road is refused in words of its own, never as the licence's doing, and the screen's Tune
/// stays offered.
#[test]
fn a_refused_key_says_that_it_is_freedv() {
    let mut e = station(mic_on);
    e.set_remote_mic_feed(MicFeed::default());
    let refused = |e: &Engine| e.snapshot().freedv_native.unwrap().refusal;
    let remote = |e: &Engine| e.snapshot().radio.ptt_refusal;
    assert_eq!(refused(&e), None);
    e.select_freedv(true);
    // In a build that only receives, and in one that sends, where its program is not running here.
    for (sends, why) in [
        (false, FreedvTxRefusal::NotYet),
        (true, FreedvTxRefusal::NotRunning),
    ] {
        e.freedv_transmit_built = sends;
        assert_eq!(refused(&e), Some(why));
    }
    assert_eq!(remote(&e), Some(crate::dto::PttRefusal::FreedvNotYet));
    assert_eq!(e.send_voice(vec![0.2; 100]), Err(FREEDV_ONLY_BY_PTT.into()));
    // The log's words for a program on the shared CAT port, and for this computer's microphone.
    assert_eq!(
        e.other_dial_lock_text().as_deref(),
        Some(FREEDV_ONLY_BY_PTT)
    );
    assert_eq!(e.dial_lock_log(), Some(FREEDV_ONLY_BY_PTT));
    assert_eq!(
        e.tci_key(1, KeyKind::Mic(Mic::Selected), false),
        Err(Refusal::FreeDv)
    );
    e.rig_tuner = Some(false);
    assert_eq!(e.atu_tune_gate(), Err(FREEDV_ONLY_BY_PTT.into()));
    let radio = e.snapshot().radio;
    assert!(radio.tx_allowed && !radio.phone_mode_refused && radio.tx_other_dial.is_none());
    // The names `ui/src/types.ts` has.
    use FreedvTxRefusal::*;
    let names = serde_json::to_value([NotYet, Licence, TxOff, NoCall, NotRunning, NoMic]).unwrap();
    let expected = [
        "notYet",
        "licence",
        "txOff",
        "noCall",
        "notRunning",
        "noMic",
    ];
    assert_eq!(names, serde_json::json!(expected));
    // Where the licence refuses as well, Tune is refused and the lock is the licence's.
    e.set_frequency(7.35, "40m", "LSB");
    assert!(e.freedv_link().selected());
    e.set_tune(true);
    assert!(!e.tuning() && !e.snapshot().radio.tx_allowed);
}

/// A release and every stop go out in FreeDV, whatever its program does.
#[test]
fn a_release_and_a_stop_are_never_refused_in_freedv() {
    use crate::freedv_native::FreedvHelper::*;
    for helper in [Ready, NotAnswering, GaveUp, Absent] {
        let mut e = station(|_| ());
        e.select_freedv(true);
        e.freedv_link().show(FreedvNativeDto {
            helper,
            ..Default::default()
        });
        assert_eq!(e.snapshot().freedv_native.unwrap().helper, helper);
        assert!(e.broker_ptt(false), "a program's release");
        e.tci_release(1);
        e.set_ptt(false);
        e.set_tune(true);
        assert!(e.tuning());
        e.set_tune(false);
        assert!(!e.tuning());
        e.set_tune(true);
        e.slot_tx_abort = false;
        e.halt_tx();
        assert!(!e.tuning() && !e.tx_enabled() && e.slot_tx_abort);
        assert!(e.take_voice_mem_halt() && e.freedv_link().selected());
    }
}

/// ⛔ Whatever its program does, given up included, where the radio's plain sound is in the speaker
/// again: no way of keying is let through, and a pick of another mode lets PTT key at once. In a build
/// that sends FreeDV too, but for the one over it is for: this computer's microphone, the program ready.
#[test]
fn whatever_the_program_does_a_key_is_refused_until_freedv_is_left() {
    use crate::freedv_native::FreedvHelper::*;
    let programs = [Starting, Ready, NotAnswering, Restarting, GaveUp, Absent];
    for (helper, sends) in programs.into_iter().flat_map(|p| [(p, false), (p, true)]) {
        let show = |e: &mut Engine| {
            e.freedv_transmit_built = sends;
            e.select_freedv(true);
            e.freedv_link().show(FreedvNativeDto {
                helper,
                ..Default::default()
            });
            e.freedv_tick();
        };
        for road in ROADS.iter().filter(|r| r.what != TUNE) {
            let mut e = station(road.set);
            show(&mut e);
            assert!(!(road.key)(&mut e), "{helper:?} {sends}: {}", road.what);
            let its_over = e.freedv_over().is_some();
            let may = sends && helper == Ready && road.what.contains("this computer's");
            assert_eq!(its_over, may, "{helper:?} {sends}: {}", road.what);
            assert!(may || !anything_keys(&mut e), "{helper:?}: {}", road.what);
        }
        let mut e = station(|_| ());
        show(&mut e);
        let shown = e.snapshot().freedv_native.unwrap();
        let why = match (sends, helper) {
            (false, _) => FreedvTxRefusal::NotYet,
            (true, Ready) => FreedvTxRefusal::NoMic,
            (true, _) => FreedvTxRefusal::NotRunning,
        };
        assert_eq!(shown.refusal, Some(why), "{helper:?} {sends}");
        e.request_sideband_override(Some("LSB"));
        e.set_ptt(true);
        assert!(e.manual_ptt(), "{helper:?}: LSB keys at once");
    }
}

/// FreeDV stays Phone's mode while another section is worked: that section keys as ever, and what
/// it holds ends at the way back.
#[test]
fn freedv_holds_back_no_other_section_and_a_key_does_not_cross_into_it() {
    let mut e = station(|_| ());
    e.select_freedv(true);
    e.set_operating_mode("cw", false);
    e.set_frequency(7.03, "40m", "CW");
    e.freedv_tick();
    assert!(e.freedv_link().selected() && e.tx_allowed());
    e.send_cw("TEST");
    assert!(e.cw_sending(), "CW keys as ever");
    e.halt_tx();
    arm(&mut e);
    e.set_ptt(true);
    assert!(e.manual_ptt());
    e.set_operating_mode("phone", false);
    e.set_frequency(7.177, "40m", "LSB");
    e.freedv_tick();
    assert!(!e.manual_ptt(), "in FreeDV");
    e.select_freedv(false);
    assert!(!e.manual_ptt(), "nobody pressed it here");
}

/// An idle station's pick changes nothing for a program that keys later.
#[test]
fn an_idle_pick_leaves_programs_and_tx_as_they_were() {
    let mut e = station(|_| ());
    e.select_freedv(true);
    assert!(e.tx_enabled());
    e.request_sideband_override(Some("USB"));
    assert!(e.broker_ptt(true) && e.manual_ptt());
}

#[test]
fn freedv_ends_where_the_radio_goes_to_fm() {
    type Change = fn(&mut Engine);
    // What, how, and whether the radio is then in FM: on a station whose Phone mode is SSB, and on
    // one whose is FM.
    let changes: [(&str, Change, [bool; 2]); 9] = [
        (
            "20 m",
            |e| e.set_frequency(14.236, "20m", "USB"),
            [false; 2],
        ),
        (
            "an FM channel on 2 m",
            |e| e.set_frequency(146.52, "2m", "FM"),
            [false, true],
        ),
        (
            "an FM channel on 10 m",
            |e| e.set_frequency(29.6, "10m", "FM"),
            [false, true],
        ),
        (
            "an FM channel on 10 m, from 10 m",
            |e| {
                e.set_frequency(28.72, "10m", "USB");
                assert!(e.freedv_link().selected());
                e.set_frequency(29.6, "10m", "FM");
            },
            [false, true],
        ),
        (
            "the knob, to 2 m",
            |e| {
                e.immediate_retune = false;
                e.observe_rig_freq(146_520_000);
            },
            [false, true],
        ),
        (
            "the knob, up 10 m",
            |e| {
                e.set_frequency(28.72, "10m", "USB");
                e.immediate_retune = false;
                e.observe_rig_freq(29_600_000);
            },
            [false, true],
        ),
        (
            "the ISS voice channel",
            |e| e.tune_channel(145.8, "2m", "FM"),
            [true; 2],
        ),
        ("APRS", |e| e.aprs_tune(144.39).unwrap(), [true; 2]),
        (
            "another radio, on 2 m",
            |e| e.set_active_radio(1),
            [false, true],
        ),
    ];
    let mut wrong = String::new();
    for (what, change, fm) in changes {
        for (station_fm, fm) in [false, true].into_iter().zip(fm) {
            let mut e = station(|s| {
                let mut other = s.radios[0].clone();
                (other.id, other.name) = (1, "VHF".into());
                other.last_dial_mhz = 146.52;
                other.last_band = "2m".into();
                other.last_sideband = "FM".into();
                s.radios.push(other);
            });
            if station_fm {
                e.settings.phone_mode = "fm".into();
            }
            e.select_freedv(true);
            change(&mut e);
            e.freedv_tick();
            let got = (
                e.rig_mode_effective(),
                e.freedv_link().selected(),
                e.freedv_link().wants_speaker(),
            );
            let expected = match fm {
                true => ("FM".to_string(), false, false),
                false => (radev2_word(&e).to_string(), true, true),
            };
            eprintln!("Phone in FM {station_fm} | {what} | {got:?}");
            if got != expected {
                wrong += &format!("Phone in FM {station_fm}, {what}: {got:?}\n");
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// Picked on a station whose Phone mode is FM, or on an FM channel, it leaves FM and stays.
#[test]
fn a_pick_on_an_fm_channel_takes_the_radio_out_of_fm() {
    let mut e = station(|_| ());
    e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap();
    assert_eq!(e.rig_mode_effective(), "FM");
    e.select_freedv(true);
    assert_eq!(e.rig_mode_effective(), radev2_word(&e));
    e.set_frequency(144.24, "2m", "USB");
    assert_eq!(e.rig_mode_effective(), radev2_word(&e));
    assert!(e.freedv_link().selected(), "a move within the band");
}

pub(super) type Do = fn(&mut Engine);

/// The ways out of FreeDV, and what is no way out. A key held at the pick and never let go comes
/// back by none of them; the next press keys where FreeDV is left, with no new TX On.
#[test]
fn no_way_out_brings_a_held_key_back_or_refuses_the_next_press() {
    // What, how, and whether FreeDV is left by it.
    let ways: [(&str, Do, bool); 15] = [
        ("RADEV2 off", |e| e.select_freedv(false), true),
        ("USB", |e| e.request_sideband_override(Some("USB")), true),
        ("LSB", |e| e.request_sideband_override(Some("LSB")), true),
        ("AM", |e| e.request_sideband_override(Some("AM")), true),
        ("automatic", |e| e.request_sideband_override(None), true),
        ("a phone spot", |e| e.work_spot("phone", 7.2, "40m"), true),
        (
            "a phone spot on 20 m",
            |e| e.work_spot("phone", 14.2, "20m"),
            true,
        ),
        (
            "a CW spot, then Phone",
            |e| {
                e.work_spot("cw", 7.03, "40m");
                e.set_operating_mode("phone", true);
            },
            true,
        ),
        (
            "a repeater",
            |e| e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap(),
            true,
        ),
        (
            "APRS, then Phone",
            |e| {
                e.aprs_tune(144.39).unwrap();
                e.set_operating_mode("phone", true);
            },
            true,
        ),
        (
            "an SSTV channel",
            |e| e.sstv_tune(7.171, "40m", "LSB"),
            true,
        ),
        (
            "CW, then Phone",
            |e| {
                e.set_operating_mode("cw", true);
                e.set_operating_mode("phone", true);
            },
            false,
        ),
        (
            "FT8, then Phone",
            |e| {
                e.set_operating_mode("digital", true);
                e.set_operating_mode("phone", true);
            },
            false,
        ),
        ("20 m", |e| e.set_frequency(14.236, "20m", "USB"), false),
        ("another radio", |e| e.set_active_radio(1), false),
    ];
    let mut wrong = String::new();
    for (what, way, left) in ways {
        let mut e = station(|s| {
            let mut other = s.radios[0].clone();
            (other.id, other.name) = (1, "HF 2".into());
            other.last_dial_mhz = 14.2;
            other.last_band = "20m".into();
            other.last_sideband = "USB".into();
            s.radios.push(other);
        });
        e.set_ptt(true);
        assert!(e.manual_ptt());
        e.select_freedv(true);
        e.freedv_tick();
        way(&mut e);
        e.freedv_tick();
        let back = e.manual_ptt();
        e.set_ptt(false);
        e.set_ptt(true);
        let next = e.manual_ptt();
        eprintln!("{what} | back {back} | the next press keys {next}");
        if back || next != left || e.freedv_link().selected() == left {
            wrong += &format!("{what}: back {back}, the next press {next}\n");
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

pub(super) fn cat(s: &mut Settings) {
    s.rig_model = 1035;
}

/// An FM satellite, its uplink asked of the radio.
fn satellite(e: &mut Engine) {
    use tempo_core::doppler::{DownlinkClass, Transponder};
    e.confirm_sat_uplink(None, Some(crate::settings::SatVfoMap::ADownBUp));
    let pick = SatPick {
        label: "ISS|FM voice".into(),
        index: 0,
        transponder: Transponder::channel(144_490_000, 145_800_000),
        alt_uplinks: Vec::new(),
        single_channel_fm: false,
        uplink_cw: false,
        uplink_sideband: None,
        receive_only: false,
        class: DownlinkClass::Fm,
        seen: None,
    };
    e.pick_sat(pick, 1_000).expect("held");
}

/// What the gate says without FreeDV's own refusal, and what a press does.
#[derive(PartialEq, Debug)]
struct Gate {
    allowed: bool,
    tune: bool,
    armed: bool,
    ptt: bool,
}

fn gate(e: &mut Engine) -> Gate {
    let (allowed, tune) = (e.tx_allowed_but_for_freedv(), e.tune_allowed());
    e.set_ptt(true);
    let ptt = e.manual_ptt();
    e.set_ptt(false);
    Gate {
        allowed,
        tune,
        armed: e.tx_enabled(),
        ptt,
    }
}

/// What locks the transmitter, or ends an over.
pub(super) const LOCKS: [(&str, Do); 14] = [
    ("nothing", |_| ()),
    ("VFO B pressed", |e| e.request_vfo(true)),
    ("the VFOs swapped", |e| e.request_swap_vfo()),
    ("outside the band", |e| e.set_frequency(7.35, "40m", "LSB")),
    ("a Technician on 40 m", |e| {
        e.set_license_class("technician");
    }),
    ("a General in the Extra part", |e| {
        e.set_license_class("general");
        e.set_frequency(14.16, "20m", "USB");
    }),
    ("split asked", |e| {
        e.request_operator_split(Some(7.19)).unwrap()
    }),
    ("split at the radio, outside the band", |e| {
        e.observe_rig_split(true, Some(7_350_000))
    }),
    ("a memory channel", |e| e.observe_rig_on_memory()),
    ("a repeater", |e| {
        e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap()
    }),
    ("a satellite, its uplink asked", satellite),
    ("a satellite, its uplink refused", |e| {
        satellite(e);
        let up = e.take_split_request().flatten().expect("asked");
        e.split_rejected(up);
    }),
    ("Stop TX", |e| e.halt_tx()),
    ("TX Off", |e| e.set_tx_enabled(false)),
];

/// ⛔ Every other lock on the transmitter stands in FreeDV as it does in USB, Tune's too, set before
/// the pick or after it, and stands again after each way out.
#[test]
fn every_other_lock_stands_in_freedv_and_after_it() {
    let mut wrong = String::new();
    let mut shut = 0;
    for (what, lock) in LOCKS {
        for first in [true, false] {
            let make = |freedv: bool| {
                let mut e = station(cat);
                if first {
                    lock(&mut e);
                }
                match freedv {
                    true => e.select_freedv(true),
                    false => e.request_sideband_override(Some("USB")),
                }
                if !first {
                    lock(&mut e);
                }
                e.freedv_tick();
                e
            };
            let (mut usb, mut fdv) = (make(false), make(true));
            // A repeater or a satellite picked in FreeDV ends it.
            let on = fdv.freedv_tx_refusal().is_some();
            let (a, b) = (gate(&mut usb), gate(&mut fdv));
            shut += u32::from(!a.allowed);
            eprintln!("{what} | before the pick {first} | FreeDV {on} | {a:?} | {b:?}");
            if (on && b.ptt) || (a.allowed, a.tune, a.armed) != (b.allowed, b.tune, b.armed) {
                wrong += &format!("{what}, before {first}: {a:?} {b:?}\n");
            }
            for way in [Some("USB"), Some("LSB"), None] {
                let (mut usb, mut fdv) = (make(false), make(true));
                usb.request_sideband_override(way);
                fdv.request_sideband_override(way);
                let (a, b) = (gate(&mut usb), gate(&mut fdv));
                if a != b || fdv.freedv_link().selected() {
                    wrong += &format!("{what}, before {first}, out by {way:?}: {a:?} {b:?}\n");
                }
            }
        }
    }
    assert!(shut >= 10, "the locks lock: {shut}");
    assert!(wrong.is_empty(), "{wrong}");
}

/// A satellite picked in FreeDV ends it, and the key waits for the satellite's uplink.
#[test]
fn a_satellite_ends_freedv_with_its_own_lock_shut() {
    let mut e = station(cat);
    e.select_freedv(true);
    satellite(&mut e);
    assert!(!e.freedv_link().selected() && !e.tx_allowed());
    let up = e.take_split_request().flatten().expect("asked");
    e.rig_split_applied((up * 1e6).round() as u64);
    assert!(e.tx_allowed());
    e.select_freedv(true);
    assert!(!e.tx_allowed(), "FreeDV picked with the satellite held");
}

/// RADEV2 is sent under the lower of the limits for Phone and for the digital modes, whichever that is.
/// A build that only receives it stays under Phone's.
#[test]
fn the_lower_power_limit_is_radev2s() {
    let power = |phone, digital, pick: Do| {
        let mut e = station(|_| ());
        e.settings.max_power_phone = Some(phone);
        e.settings.max_power_digital = Some(digital);
        e.settings.max_power_am = Some(0.1);
        e.set_rf_power(1.0);
        pick(&mut e);
        let asked = e.rf_power_to_command();
        (e.active_power_ceiling(), e.rf_power(), asked)
    };
    let usb: Do = |e| e.request_sideband_override(Some("USB"));
    let sends: Do = |e| {
        e.freedv_transmit_built = true;
        e.select_freedv(true);
    };
    let receives: Do = |e| {
        e.freedv_transmit_built = false;
        e.select_freedv(true);
    };
    for (phone, digital) in [(0.4, 0.2), (0.2, 0.4)] {
        let (ceiling, set, asked) = power(phone, digital, sends);
        assert_eq!((ceiling, set), (0.2, Some(0.2)), "{phone}, {digital}");
        assert_eq!(asked.map(|a| a.0), Some(0.2), "{phone}, {digital}");
        let in_usb = power(phone, digital, usb);
        assert_eq!(in_usb.0, phone, "control: USB has Phone's");
        assert_eq!(power(phone, digital, receives), in_usb);
        let am = power(phone, digital, |e| e.request_sideband_override(Some("AM")));
        assert_ne!(am, in_usb, "control: AM has its own");
    }
}

/// ⛔ Nothing queued goes out in FreeDV, nor when it is left: queued in another section or in Phone,
/// with FreeDV picked after it or Phone's mode already.
#[test]
fn nothing_queued_goes_out_in_freedv_or_after_it() {
    let queues: [(&str, Do); 8] = [
        ("cw", |e| {
            e.set_operating_mode("cw", false);
            e.set_frequency(7.03, "40m", "CW");
            e.send_cw("CQ CQ TEST DE W9XYZ");
        }),
        ("rtty", |e| {
            e.set_operating_mode("rtty", false);
            e.set_frequency(7.08, "40m", "LSB");
            let _ = e.rtty_send_text("CQ TEST");
        }),
        ("psk", |e| {
            e.set_operating_mode("keyboard", false);
            e.set_frequency(7.07, "40m", "USB");
            let _ = e.psk_send_text("CQ TEST");
        }),
        ("sstv", |e| {
            e.sstv_tune(7.171, "40m", "LSB");
            e.sstv_send(vec![0.1; 12_000], "Robot 36".into()).unwrap();
        }),
        ("aprs", |e| {
            e.aprs_tune(144.39).unwrap();
            e.aprs_send_message("W1AW", "HELLO").unwrap();
        }),
        ("slot", |e| {
            e.set_operating_mode("digital", false);
            e.set_frequency(7.074, "40m", "USB");
            e.set_tx_enabled_by_operator(true);
            let _ = e.start_cq(None);
        }),
        ("voice", |e| e.send_voice(vec![0.2; 12_000]).unwrap()),
        ("atu", |e| {
            e.rig_tuner = Some(true);
            let _ = e.atu_tune();
        }),
    ];
    // What the radio loop would send now.
    let sent = |e: &mut Engine| {
        let asked = [
            ("cw", e.poll_cw_one().is_some()),
            ("rtty", e.poll_rtty_one().is_some()),
            ("psk", e.poll_psk_one().is_some()),
            ("sstv", e.poll_sstv_tx().is_some()),
            ("aprs", e.poll_aprs_tx().is_some()),
            ("voice", e.poll_voice().is_some()),
            ("slot", (0..4).any(|s| !e.poll_tx(s).is_empty())),
            ("atu", e.take_atu_tune()),
        ];
        let out = asked.into_iter().filter(|(_, out)| *out);
        out.map(|(what, _)| what).collect::<Vec<_>>()
    };
    let mut wrong = String::new();
    for (what, queue) in queues {
        let mut control = station(cat);
        queue(&mut control);
        assert_eq!(sent(&mut control), [what], "control");
        for already in [false, true] {
            let mut e = station(cat);
            if already {
                e.select_freedv(true);
                e.set_operating_mode("cw", false);
                arm(&mut e);
            }
            queue(&mut e);
            if e.settings.operating_mode != crate::settings::OperatingMode::Phone {
                e.set_operating_mode("phone", false);
            }
            e.select_freedv(true);
            e.freedv_tick();
            assert!(e.freedv_tx_refusal().is_some(), "{what}");
            let under = sent(&mut e);
            e.set_frequency(7.177, "40m", "LSB");
            e.request_sideband_override(Some("LSB"));
            arm(&mut e);
            let after = sent(&mut e);
            if !under.is_empty() || !after.is_empty() {
                wrong += &format!("{what}, already {already}: {under:?}, after {after:?}\n");
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// ⛔ A CW message or the tuner asked for WHILE FreeDV is on does not reach the radio, in FreeDV or
/// after it. Without FreeDV each does.
#[test]
fn no_cw_message_or_tuner_pressed_in_freedv_goes_out() {
    type Sent = fn(&mut Engine) -> bool;
    let senders: [(&str, Do, Sent); 2] = [
        (
            "a CW message",
            |e| e.send_cw("CQ TEST"),
            |e| e.poll_cw_one().is_some(),
        ),
        (
            "the tuner",
            |e| {
                e.rig_tuner = Some(true);
                let _ = e.atu_tune();
            },
            |e| e.take_atu_tune(),
        ),
    ];
    let mut wrong = String::new();
    for (what, send, sent) in senders {
        for freedv in [false, true] {
            let mut e = station(cat);
            e.select_freedv(freedv);
            e.freedv_tick();
            send(&mut e);
            let under = sent(&mut e);
            e.request_sideband_override(Some("LSB"));
            arm(&mut e);
            let after = sent(&mut e);
            if under == freedv || after {
                wrong += &format!("{what}, FreeDV {freedv}: {under}, after {after}\n");
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// ⛔ A key pressed in FreeDV while Tune is on, and held, never keys: not when Tune ends, and not when
/// FreeDV is left.
#[test]
fn a_key_pressed_during_a_tune_in_freedv_never_keys() {
    let mut wrong = String::new();
    for road in ROADS.iter().filter(|r| r.what != TUNE) {
        let mut e = station(road.set);
        e.select_freedv(true);
        e.set_tune(true);
        assert!(e.tuning());
        let pressed = (road.key)(&mut e);
        e.set_tune(false);
        let held = anything_keys(&mut e);
        e.select_freedv(false);
        let back = anything_keys(&mut e);
        if pressed || held || back {
            wrong += &format!("{}: {pressed}, held {held}, back {back}\n", road.what);
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}
