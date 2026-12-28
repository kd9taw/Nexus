//! While FreeDV is Phone's mode nothing but Tune may key the radio, whoever asks, and whoever has
//! not picked it notices nothing. And FreeDV ends where the radio goes to FM.
use super::*;
use crate::freedv_native::FreedvTxRefusal;
use crate::mic::{MicFeed, MicFrame, MicTick, MIC, PC_MIC};
use crate::remote_control::ptt_hold::PttHold;
use crate::remote_control::transmit::TransmitAuthority;
use tempo_net::tci::server::{KeyKind, Mic, Refusal};

/// On 40 m Phone with TX on, everything allowed, and programs allowed to key.
fn station(set: fn(&mut Settings)) -> Engine {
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

struct Road {
    what: &'static str,
    set: fn(&mut Settings),
    /// Presses, and says whether it keys the radio.
    key: fn(&mut Engine) -> bool,
}

fn mic_on(s: &mut Settings) {
    s.pc_mic = true;
    s.pc_mic_device = "Desk Microphone".into();
    s.audio_in = "Radio Codec".into();
}

const TUNE: &str = "Tune";

const ROADS: [Road; 9] = [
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
        || e.tx_owner().is_some_and(|o| o != TxOwner::Tune)
}

#[test]
fn in_freedv_nothing_keys_but_tune() {
    let mut wrong = String::new();
    for road in &ROADS {
        for freedv in [false, true] {
            let mut e = station(road.set);
            e.select_freedv(freedv);
            e.freedv_tick();
            assert!(e.tx_enabled() && e.freedv_link().selected() == freedv);
            let keyed = (road.key)(&mut e);
            eprintln!("FreeDV {freedv} | {} | keys {keyed}", road.what);
            if keyed != (!freedv || road.what == TUNE) {
                wrong += &format!("FreeDV {freedv}, {}: keyed {keyed}\n", road.what);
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
    assert_eq!(refused(&e), Some(FreedvTxRefusal::NotYet));
    assert_eq!(remote(&e), Some(crate::dto::PttRefusal::FreedvNotYet));
    assert_eq!(
        e.send_voice(vec![0.2; 100]),
        Err(FREEDV_RECEIVES_ONLY.into())
    );
    // The log's words for a program on the shared CAT port, and for this computer's microphone.
    assert_eq!(
        e.other_dial_lock_text().as_deref(),
        Some(FREEDV_RECEIVES_ONLY)
    );
    assert_eq!(e.dial_lock_log(), Some(FREEDV_RECEIVES_ONLY));
    assert_eq!(
        e.tci_key(1, KeyKind::Mic(Mic::Selected), false),
        Err(Refusal::FreeDv)
    );
    e.rig_tuner = Some(false);
    assert_eq!(e.atu_tune_gate(), Err(FREEDV_RECEIVES_ONLY.into()));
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
    use crate::freedv_native::{FreedvHelper::*, FreedvNativeDto};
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
/// again: no way of keying is let through, and a pick of another mode lets PTT key at once.
#[test]
fn whatever_the_program_does_a_key_is_refused_until_freedv_is_left() {
    use crate::freedv_native::{FreedvHelper::*, FreedvNativeDto};
    for helper in [Starting, Ready, NotAnswering, Restarting, GaveUp, Absent] {
        let show = |e: &mut Engine| {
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
            assert!(!(road.key)(&mut e), "{helper:?}: {}", road.what);
            assert!(!anything_keys(&mut e), "{helper:?}: {}", road.what);
        }
        let mut e = station(|_| ());
        show(&mut e);
        let shown = e.snapshot().freedv_native.unwrap();
        assert_eq!(shown.refusal, Some(FreedvTxRefusal::NotYet), "{helper:?}");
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
                false => ("USB".to_string(), true, true),
            };
            eprintln!("Phone in FM {station_fm} | {what} | {got:?}");
            if got != expected {
                wrong += &format!("Phone in FM {station_fm}, {what}: {got:?}\n");
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// Picked on a station whose Phone mode is FM, or on an FM channel, it is on USB and stays.
#[test]
fn a_pick_on_an_fm_channel_takes_the_radio_out_of_fm() {
    let mut e = station(|_| ());
    e.repeater_tune(146.94, "minus", 600_000, 100.0).unwrap();
    assert_eq!(e.rig_mode_effective(), "FM");
    e.select_freedv(true);
    assert_eq!(e.rig_mode_effective(), "USB");
    e.set_frequency(144.24, "2m", "USB");
    assert_eq!(e.rig_mode_effective(), "USB");
    assert!(e.freedv_link().selected(), "a move within the band");
}
