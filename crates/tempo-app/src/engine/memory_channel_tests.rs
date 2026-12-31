//! A radio on one of its own memory channels, its split followed: transmit is locked, and every
//! press says that and never the licence. Where it is the licence, the licence is still named.
use super::*;

pub(super) type Press = fn(&mut Engine) -> String;
pub(super) type Row = (
    &'static str,
    &'static str,
    f64,
    f64,
    &'static str,
    fn(&mut Engine),
    Press,
);

fn hz(mhz: f64) -> u64 {
    (mhz * 1e6).round() as u64
}

/// A General in `section`, transmit on, following the radio's split, which is off.
pub(super) fn station(section: &str, dial: f64, band: &str, mode: &str) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    e.set_license_class("general");
    e.set_cw_keyer("cat", 600.0);
    e.set_operating_mode(section, false);
    e.set_frequency(dial, band, mode);
    let _ = e.take_split_request();
    e.settings.split_detect_enabled = true;
    e.observe_rig_split(false, None);
    e.set_tx_enabled(true);
    e
}

/// What is said when the lock drops what waits: `poll` hands nothing out.
fn dropped(keyed: bool, said: Option<&str>) -> String {
    assert!(!keyed, "it keyed");
    said.expect("a dropped send says why").to_string()
}

/// Every press an operator reads an answer to from the engine: its section, a legal dial, one
/// outside a General's licence, the mode, what is queued first while transmit is allowed, the press.
pub(super) const PRESSES: [Row; 14] = [
    (
        "voice keyer",
        "phone",
        14.250,
        14.200,
        "USB",
        |_| {},
        |e| e.send_voice(vec![0.1; 4800]).unwrap_err(),
    ),
    (
        "SSTV",
        "phone",
        14.250,
        14.200,
        "USB",
        |_| {},
        |e| {
            e.sstv_send(vec![0.1; 4800], "Scottie 1".into())
                .unwrap_err()
        },
    ),
    (
        "SSTV waiting",
        "phone",
        14.250,
        14.200,
        "USB",
        |e| e.sstv_send(vec![0.1; 4800], "Scottie 1".into()).unwrap(),
        |e| dropped(e.poll_sstv_tx().is_some(), e.sstv_tx_notice()),
    ),
    (
        "APRS",
        "phone",
        144.390,
        144.050,
        "FM",
        |_| {},
        |e| e.aprs_beacon(41.9, -87.6, '/', '>', "", &[]).unwrap_err(),
    ),
    (
        "APRS waiting",
        "phone",
        144.390,
        144.050,
        "FM",
        |e| e.aprs_beacon(41.9, -87.6, '/', '>', "", &[]).unwrap(),
        |e| dropped(e.poll_aprs_tx().is_some(), e.aprs_tx_notice()),
    ),
    (
        "ATU",
        "phone",
        14.250,
        14.200,
        "USB",
        |_| {},
        |e| {
            e.observe_rig_tuner(Some(false), true);
            e.atu_tune().unwrap_err()
        },
    ),
    (
        "CW by Enter",
        "cw",
        14.040,
        14.010,
        "CW",
        |_| {},
        |e| e.send_cw_armed("TEST").unwrap_err(),
    ),
    (
        "CW waiting",
        "cw",
        14.040,
        14.010,
        "CW",
        |e| e.send_cw("TEST"),
        |e| dropped(e.poll_cw_one().is_some(), e.cw_keyer_error().as_deref()),
    ),
    (
        "RTTY",
        "rtty",
        14.085,
        14.010,
        "LSB",
        |_| {},
        |e| e.rtty_send_text("CQ").unwrap_err(),
    ),
    (
        "RTTY waiting",
        "rtty",
        14.085,
        14.010,
        "LSB",
        |e| e.rtty_send_text("CQ").unwrap(),
        |e| {
            dropped(
                e.poll_rtty_one().is_some(),
                e.rtty_state().keyer_error.as_deref(),
            )
        },
    ),
    (
        "PSK",
        "keyboard",
        14.070,
        14.010,
        "USB",
        |_| {},
        |e| e.psk_send_text("CQ").unwrap_err(),
    ),
    (
        "PSK waiting",
        "keyboard",
        14.070,
        14.010,
        "USB",
        |e| e.psk_send_text("CQ").unwrap(),
        |e| {
            dropped(
                e.poll_psk_one().is_some(),
                e.psk_state().keyer_error.as_deref(),
            )
        },
    ),
    (
        "JTTY",
        "jtty",
        14.090,
        14.010,
        "USB",
        |_| {},
        |e| e.jtty_plan_send("CQ", "", None).unwrap_err(),
    ),
    (
        "JS8 waiting",
        "digital",
        14.078,
        14.020,
        "USB",
        |e| {
            e.js8_enter();
            e.set_frequency(14.078, "20m", "USB");
            e.set_tx_enabled(true);
            e.js8_send(None, "HELLO".into()).unwrap();
        },
        |e| {
            e.js8_tick(tempo_core::timing::now_unix_ms() as u64);
            assert!(e.js8_state().queue.is_empty(), "it was held");
            e.js8_state().last_error.expect("a dropped send says why")
        },
    ),
];

#[test]
fn every_press_on_a_memory_channel_says_so_and_never_the_licence() {
    let mut wrong = Vec::new();
    for (press, section, legal, outside, mode, before, key) in PRESSES {
        let band = if legal > 100.0 { "2m" } else { "20m" };
        // The dial may be inside the licence or outside it: where it transmits is not known.
        for (state, dial, on_memory) in [
            ("on a memory channel", legal, true),
            ("…with the dial outside the licence", outside, true),
            ("control: on a VFO outside the licence", outside, false),
        ] {
            let mut e = station(section, legal, band, mode);
            before(&mut e);
            assert!(e.tx_allowed(), "premise: {press} is allowed on {legal}");
            // The dial alone: a QSY of the operator's own drops what waits before it is polled.
            e.settings.dial_mhz = dial;
            if on_memory {
                e.observe_rig_on_memory();
            }
            assert!(!e.tx_allowed(), "premise: {press}, {state}");
            let said = key(&mut e);
            let (memory, licence) = (
                said.contains("on a memory channel") && said.contains("Press V/M"),
                said.contains("license") || said.contains("licence"),
            );
            if (memory, licence) != (on_memory, !on_memory) {
                wrong.push(format!("{press}, {state}: {said}"));
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// ⛔ …and with B pressed and not confirmed every press names B: not the licence, whatever the dial,
/// and, on a memory channel as well, not that, for the screen says B first.
#[test]
fn every_press_while_b_waits_for_the_radio_names_b_and_never_the_licence() {
    let mut wrong = Vec::new();
    for (press, section, legal, outside, mode, before, key) in PRESSES {
        let band = if legal > 100.0 { "2m" } else { "20m" };
        for (state, dial, on_memory) in [
            ("B pressed", legal, false),
            ("…with the dial outside the licence", outside, false),
            ("…on a memory channel", legal, true),
        ] {
            let mut e = station(section, legal, band, mode);
            before(&mut e);
            assert!(e.tx_allowed(), "premise: {press} is allowed on {legal}");
            e.settings.dial_mhz = dial;
            e.request_vfo(true);
            if on_memory {
                e.observe_rig_on_memory();
            }
            assert!(!e.tx_allowed(), "premise: {press}, {state}");
            let said = key(&mut e);
            let b = said.contains("transmits on VFO B") && said.contains("Press A in Nexus");
            if !b
                || ["license", "licence", "memory"]
                    .iter()
                    .any(|w| said.contains(w))
            {
                wrong.push(format!("{press}, {state}: {said}"));
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The radio took B, and A is pressed: it has not taken that yet.
fn a_waits(e: &mut Engine) {
    e.request_vfo(true);
    e.take_vfo_apply();
    e.vfo_select_written(true, VfoSelect::Taken);
    e.request_vfo(false);
}

/// The radio is on B by its own word, and a split is asked for, which goes out behind VFO A.
fn split_waits(e: &mut Engine) {
    e.request_vfo(true);
    e.take_vfo_apply();
    e.vfo_select_written(true, VfoSelect::Taken);
    e.vfo_b_confirmed();
    assert!(e.tx_allowed(), "premise: B is confirmed");
    e.request_split(Some(e.settings.dial_mhz));
}

/// …and on the way to VFO A, or with the split behind it still to be taken, every press says that: it
/// names neither the licence nor a B press, which the operator may never have made.
#[test]
fn every_press_while_vfo_a_or_its_split_waits_says_so_and_names_no_b_press() {
    type Case = (&'static str, fn(&mut Engine), &'static str);
    let cases: [Case; 2] = [
        ("A waits", a_waits, "putting the radio on VFO A"),
        ("a split waits", split_waits, "setting the split"),
    ];
    let mut wrong = Vec::new();
    for (press, section, legal, _, mode, before, key) in PRESSES {
        let band = if legal > 100.0 { "2m" } else { "20m" };
        for (state, wait, words) in cases {
            let mut e = station(section, legal, band, mode);
            before(&mut e);
            wait(&mut e);
            assert!(!e.tx_allowed(), "premise: {press}, {state}");
            let radio = e.snapshot().radio;
            assert!(!radio.tx_vfo_b_unconfirmed, "{press}, {state}");
            assert!(
                radio.tx_vfo_a_unconfirmed != radio.tx_split_unconfirmed,
                "one of the two: {press}, {state}"
            );
            let said = key(&mut e);
            if !said.contains(words)
                || ["license", "licence", "memory", "pressed B"]
                    .iter()
                    .any(|w| said.contains(w))
            {
                wrong.push(format!("{press}, {state}: {said}"));
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// …and with SPLIT off during a satellite pass every press says that the radio would transmit on the
/// downlink, and what to press.
#[test]
fn every_press_on_a_satellites_downlink_says_so_and_never_the_licence() {
    let mut wrong = Vec::new();
    for (press, section, legal, _, mode, before, key) in PRESSES {
        let band = if legal > 100.0 { "2m" } else { "20m" };
        // An APRS beacon is refused for as long as a satellite is held, before this lock is asked.
        if press.starts_with("APRS") {
            continue;
        }
        let mut e = station(section, legal, band, mode);
        sat_split_tests::pass_on_this_dial(&mut e);
        assert!(e.tx_allowed(), "premise: {press}, on the uplink");
        before(&mut e);
        e.request_operator_split(None).unwrap();
        assert_eq!(e.take_split_request(), Some(None), "{press}");
        e.rig_split_cleared();
        let radio = e.snapshot().radio;
        let said = key(&mut e);
        if radio.tx_allowed
            || !radio.tx_sat_uplink_missing
            || !said.contains("Turn SPLIT on")
            || ["license", "licence", "memory", "VFO A", "VFO B"]
                .iter()
                .any(|w| said.contains(w))
        {
            wrong.push(format!("{press}: {said}"));
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// The two that only the log hears: a program's held key ended, and the computer's microphone.
#[test]
fn the_log_names_b_first_as_the_screen_does() {
    let mut e = station("phone", 14.250, "20m", "USB");
    e.request_vfo(true);
    let b = e.refused_dial_log();
    assert!(b.contains("VFO B"), "{b}");
    e.observe_rig_on_memory();
    assert_eq!(e.refused_dial_log(), b);
    assert_eq!(e.dial_lock_log(), Some(b));
    e.request_vfo(false);
    assert!(e.dial_lock_log().unwrap().contains("memory channel"));
}

/// PTT, Tune and FT8 answer on the screen, from the snapshot: locked, by the memory channel.
#[test]
fn ptt_tune_and_ft8_are_refused_and_the_snapshot_says_why() {
    for (section, dial) in [("phone", 14.250), ("digital", 14.074), ("cw", 14.040)] {
        let mut e = station(section, dial, "20m", "USB");
        e.observe_rig_on_memory();
        e.set_ptt(true);
        e.set_tune(true);
        assert!(!e.manual_ptt() && !e.tuning(), "{section}");
        let radio = e.snapshot().radio;
        assert!(!radio.tx_allowed && radio.tx_locked_on_memory, "{section}");
    }
}

/// ⛔ The radio's word that it is on a memory channel is newer than a split it took from Nexus: it
/// refuses. Only that word: every other reading leaves the confirmed split what it was.
#[test]
fn a_memory_channel_outranks_a_confirmed_split_and_no_other_reading_does() {
    for sat in [false, true] {
        let split = || {
            let mut e = station("cw", 14.040, "20m", "CW");
            e.request_split(Some(14.045));
            assert_eq!(e.take_split_request(), Some(Some(14.045)));
            e.rig_split_applied(hz(14.045));
            e.sat_pass_engaged = sat;
            assert!(e.tx_allowed(), "control");
            e
        };
        let confirmed = TxFreqVerdict::Split(14.045);
        let mut e = split();
        for read in [Some(hz(14.045)), Some(hz(14.010)), None] {
            e.observe_rig_split(true, read);
            assert_eq!(
                e.tx_freq_verdict(),
                confirmed,
                "sat {sat}: split on {read:?}"
            );
        }
        e.observe_rig_on_memory();
        assert_eq!(e.tx_freq_verdict(), TxFreqVerdict::SplitUnverified);
        assert!(!e.tx_allowed(), "sat {sat}: on a memory channel");
        assert!(e.snapshot().radio.tx_locked_on_memory);
        // Back on a VFO in split: the split Nexus set is judged again, as before.
        e.observe_rig_split(true, Some(hz(14.045)));
        assert_eq!(e.tx_freq_verdict(), confirmed, "sat {sat}");
        assert!(e.tx_allowed() && !e.snapshot().radio.tx_locked_on_memory);
    }
}

/// Working a pile-up spot split from a memory channel: Nexus tunes, which takes the radio to a VFO,
/// and the split it then confirms is judged as ever.
#[test]
fn pile_up_split_work_from_a_memory_channel_is_as_before() {
    let mut e = station("cw", 14.040, "20m", "CW");
    e.observe_rig_on_memory();
    e.work_spot_split("cw", 14.026, "20m", Some(2.0));
    assert_eq!(e.take_split_request(), Some(Some(14.028)));
    e.rig_split_applied(hz(14.028));
    assert_eq!(e.tx_freq_verdict(), TxFreqVerdict::Split(14.028));
    assert!(e.tx_allowed());
}

/// SPLIT pressed on a memory channel is judged at the split asked for, as before, and is not refused
/// in the licence's name; the key stays locked by the memory channel, also once the radio took it.
#[test]
fn split_pressed_on_a_memory_channel_is_judged_as_before_and_opens_no_key() {
    let mut e = station("cw", 14.040, "20m", "CW");
    e.observe_rig_on_memory();
    e.request_operator_split(Some(14.045)).unwrap();
    assert!(
        e.request_operator_split(Some(14.010)).is_err(),
        "an Extra's"
    );
    assert!(!e.tx_allowed(), "the judgement left the lock as it was");
    e.rig_split_applied(hz(14.045));
    assert!(!e.tx_allowed());
}

/// "Follow the radio's split" switched off ends the lock. From then on transmit is judged exactly
/// as on a station that never had it on; a real split read at the radio still refuses.
#[test]
fn switching_follow_off_ends_the_memory_lock_and_only_that() {
    let follow = |e: &mut Engine, on: bool| {
        let mut s = e.settings().clone();
        s.split_detect_enabled = on;
        e.apply_settings(s);
        e.set_tx_enabled(true);
    };
    for dial in [14.040, 14.010] {
        for nexus_split in [None, Some(14.045), Some(14.010)] {
            let at = |e: &mut Engine| {
                e.settings.dial_mhz = dial;
                if let Some(tx) = nexus_split {
                    e.rig_split_applied(hz(tx));
                }
            };
            let mut never = station("cw", 14.040, "20m", "CW");
            follow(&mut never, false);
            at(&mut never);
            let mut e = station("cw", 14.040, "20m", "CW");
            at(&mut e);
            e.observe_rig_on_memory();
            assert!(!e.tx_allowed(), "locked on {dial}, {nexus_split:?}");
            follow(&mut e, false);
            let judged = |e: &Engine| (e.tx_freq_verdict(), e.tx_allowed());
            assert_eq!(judged(&e), judged(&never), "{dial}, {nexus_split:?}");
            assert_eq!(e.tx_allowed(), nexus_split.unwrap_or(dial) > 14.025);
            assert!(!e.snapshot().radio.tx_locked_on_memory);
        }
    }
    // A split read at the radio is not forgotten: it transmits elsewhere than the dial.
    for read in [Some(hz(14.045)), Some(hz(14.010)), None] {
        let mut e = station("cw", 14.040, "20m", "CW");
        e.observe_rig_on_memory();
        e.observe_rig_split(true, read);
        follow(&mut e, false);
        assert!(!e.tx_allowed(), "a split at the radio on {read:?}");
    }
}

/// A retune made on a memory channel and dropped: the radio's word from before it comes back whole,
/// so the lock says the memory channel, and not the licence.
#[test]
fn a_dropped_retune_puts_the_memory_channel_back_with_the_split() {
    let mut e = station("phone", 14.250, "20m", "USB");
    let _ = e.take_immediate_retune();
    e.observe_rig_on_memory();
    e.set_frequency(7.250, "40m", "LSB");
    e.observe_rig_split(true, Some(hz(7.260)));
    e.drop_retune_for_receiver(14_250_000, true, None);
    assert!(!e.tx_allowed());
    assert_eq!(e.other_dial_lock_text().as_deref(), Some(ON_MEMORY_LOCKED));
}
