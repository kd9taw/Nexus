//! AFSK RTTY on either sideband keeps the standard on-air sense: mark HIGH on RF, space 170 Hz
//! below it. On LSB the mark is the lower audio tone (RF = dial − audio); on USB the audio maps
//! to RF the other way up (RF = dial + audio), so the tones swap. Reverse inverts whichever sense
//! that is, for an upside-down station.

use super::*;
use crate::test_util::StoredLog;

fn station(side: &str, reverse: bool) -> Engine {
    let mut e = Engine::new("K1ABC", "EN50", 0);
    e.set_license_class("extra");
    let mut s = e.settings().clone();
    s.rtty_afsk_sideband = side.into();
    s.rtty_reverse = reverse;
    e.apply_settings(s);
    e.set_operating_mode("rtty", false);
    e
}

/// (mark, space) on RF, in Hz from the dial: the tone pair both TX sites in the radio loop build
/// (`tone_pair(rtty_center_hz, rtty_shift_hz, rtty_reverse)`), placed on the side of the dial the
/// commanded mode puts the audio.
fn emitted(e: &Engine) -> (f32, f32) {
    let (mark, space) = tempo_core::rtty::tone_pair(
        e.rtty_center_hz(),
        e.rtty_shift_hz() as f32,
        e.rtty_reverse(),
    );
    match e.rig_mode_effective().as_str() {
        "PKTUSB" => (mark, space),
        "PKTLSB" => (-mark, -space),
        other => panic!("AFSK RTTY commanded {other}"),
    }
}

#[test]
fn afsk_puts_mark_high_on_rf_on_either_sideband() {
    for (side, mode, rf) in [
        ("lsb", "PKTLSB", (-2125.0, -2295.0)),
        ("usb", "PKTUSB", (2295.0, 2125.0)),
    ] {
        let e = station(side, false);
        assert_eq!(e.rig_mode_effective(), mode, "{side}");
        assert_eq!(emitted(&e), rf, "{side}: (mark, space) on RF from the dial");
        assert!(rf.0 > rf.1, "{side}: mark is the higher RF");
        // The waterfall cursors are the same pair, and the privilege gate judges the same side.
        let st = e.rtty_state();
        assert_eq!(
            (st.mark_hz, st.space_hz),
            (rf.0.abs(), rf.1.abs()),
            "{side} cursors"
        );
        assert_eq!(
            e.rtty_afsk_usb_side(),
            Some(side == "usb"),
            "{side} gate side"
        );
    }
}

/// LSB + Reverse sends the audio pair USB sends, and USB + Reverse sends LSB's: Reverse inverts
/// the on-air sense on both sides, so mark lands LOW on RF.
#[test]
fn reverse_composes_with_the_sideband() {
    let audio = |e: &Engine| {
        tempo_core::rtty::tone_pair(
            e.rtty_center_hz(),
            e.rtty_shift_hz() as f32,
            e.rtty_reverse(),
        )
    };
    assert_eq!(audio(&station("lsb", true)), audio(&station("usb", false)));
    assert_eq!(audio(&station("usb", true)), audio(&station("lsb", false)));
    assert_eq!(audio(&station("lsb", true)), (2295.0, 2125.0));
    assert_eq!(audio(&station("usb", true)), (2125.0, 2295.0));
    for side in ["lsb", "usb"] {
        let (mark, space) = emitted(&station(side, true));
        assert!(
            mark < space,
            "{side} + Reverse: mark LOW on RF, got {mark} vs {space}"
        );
    }
}

/// True FSK ignores the AFSK sideband: the rig's own RTTY mode, and the operator's Reverse alone.
#[test]
fn fsk_ignores_the_afsk_sideband() {
    for side in ["lsb", "usb"] {
        let mut e = station(side, false);
        let mut s = e.settings().clone();
        s.rtty_backend = "fsk".into();
        e.apply_settings(s);
        assert_eq!(e.rig_mode_effective(), "RTTY", "{side}");
        assert!(!e.rtty_reverse(), "{side}");
    }
}

/// A station with a saved tone pair: the low tone in Settings, nothing netted.
fn saved_pair(low: u32) -> Engine {
    let mut e = station("lsb", false);
    let mut s = e.settings().clone();
    s.rtty_low_tone_hz = low;
    e.apply_settings(s);
    e
}

/// THE SAVED TONE PAIR IS WHERE RTTY SITS: the decoder's cursors, the AFSK transmitter's tones
/// and the privilege gate all read the one centre, and un-netted it is the saved pair.
#[test]
fn a_saved_1275_pair_is_where_the_decoder_and_the_transmitter_sit() {
    // CONTROL: nothing saved is the 2125/2295 standard, as before the setting existed.
    let e = station("lsb", false);
    let st = e.rtty_state();
    assert_eq!((st.mark_hz, st.space_hz), (2125.0, 2295.0));

    let e = saved_pair(1275);
    assert_eq!(e.rtty_center_hz(), 1360.0);
    let st = e.rtty_state();
    assert_eq!((st.mark_hz, st.space_hz), (1275.0, 1445.0), "the cursors");
    assert_eq!(
        emitted(&e),
        (-1275.0, -1445.0),
        "the AFSK tones, below the dial on LSB"
    );
    assert_eq!(
        e.rtty_tx_mark_hz(),
        1275.0,
        "what the privilege gate judges"
    );
    // On USB the same saved pair swaps, so mark stays high on RF — the low tone is not "mark".
    let mut s = e.settings().clone();
    s.rtty_afsk_sideband = "usb".into();
    let mut u = e;
    u.apply_settings(s);
    assert_eq!(
        emitted(&u),
        (1445.0, 1275.0),
        "USB: the same two tones, mark the upper"
    );
}

/// The privilege gate judges the SAVED pair, not 2125: a dial where the standard pair sits just
/// inside the top of the 20 m data segment puts a 1275 pair 850 Hz higher on RF, outside it.
#[test]
fn the_privilege_gate_judges_the_saved_pair() {
    let dial = 14.1514; // LSB: the 2125 pair tops out at 14.149275, the 1275 pair at 14.150125
    assert!(
        station("lsb", false).rtty_emission_ok(dial),
        "control: 2125 is inside"
    );
    assert!(
        !saved_pair(1275).rtty_emission_ok(dial),
        "a 1275 pair at this dial lands above 14.150 and must be refused"
    );
}

/// A waterfall net still moves RTTY for the session; a save that MOVES the saved pair re-homes
/// onto it, and a save that leaves the pair alone (any other setting) keeps the net.
#[test]
fn a_net_holds_until_a_save_moves_the_saved_pair() {
    let mut e = saved_pair(1275);
    e.rtty_net(1800.0).expect("unkeyed: the net is taken");
    assert_eq!(e.rtty_center_hz(), 1800.0);
    // An unrelated save keeps the net.
    let mut s = e.settings().clone();
    s.rtty_shift_hz = 170;
    s.cw_wpm = s.cw_wpm.saturating_add(1);
    e.apply_settings(s);
    assert_eq!(
        e.rtty_center_hz(),
        1800.0,
        "an unrelated save dropped the net"
    );
    // Moving the pair re-homes onto it.
    let mut s = e.settings().clone();
    s.rtty_low_tone_hz = 2125;
    e.apply_settings(s);
    assert_eq!(
        e.rtty_center_hz(),
        2210.0,
        "the new saved pair, not the old net"
    );
}

/// A saved low tone outside 300–2700 Hz (a cleared box, a hand-edited file, a Remote write) is
/// not used: RTTY sits on the 2125/2295 standard instead of a pair at the passband's edge.
#[test]
fn an_out_of_range_saved_tone_falls_back_to_the_standard_pair() {
    for bad in [0, 10, 2701, 9000] {
        let e = saved_pair(bad);
        assert_eq!(e.rtty_center_hz(), 2210.0, "stored {bad}");
        assert_eq!(
            e.rtty_tx_mark_hz(),
            2125.0,
            "what the gate judges, stored {bad}"
        );
    }
    // CONTROL: the range edges are used as saved.
    assert_eq!(saved_pair(300).rtty_center_hz(), 385.0);
    assert_eq!(saved_pair(2700).rtty_center_hz(), 2785.0);
}

/// A Flex on Nexus's own client with AFSK in the radio's own RTTY mode.
fn flex_rtty(low: u32) -> Engine {
    let mut e = saved_pair(low);
    let mut s = e.settings().clone();
    s.rig_model = 2036;
    s.rig_conn = "network".into();
    s.flex_radio_ip = "192.0.2.10".into();
    s.flex_native_cat = true;
    s.ptt_method = "cat".into();
    s.rtty_afsk_sideband = "rtty".into();
    e.apply_settings(s);
    e
}

/// Where the log writes the mark, as `logged_signal_offset` gives it.
fn logged_mark(e: &Engine, dial: f64) -> f64 {
    let (offset, below) = e.logged_signal_offset();
    if below {
        dial - offset
    } else {
        dial + offset
    }
}

/// ⭐ THE RADIO'S RTTY MODE: its dial reads the mark. So the plan's frequency is the dial, a
/// contact is logged on the dial, and the gate judges mark and space at and below it, whatever
/// the saved tones; the tones keep LSB's order. A waterfall net moves all three by what it moved.
#[test]
fn in_the_radios_rtty_mode_the_dial_is_the_mark() {
    for low in [2125, 1275] {
        let mut e = flex_rtty(low);
        assert_eq!(e.rig_mode_effective(), "RTTY", "{low}");
        assert!(!e.rtty_reverse(), "{low}: mark is the lower tone");
        assert!((e.rtty_plan_dial(14.083) - 14.083).abs() < 1e-9, "{low}");
        assert!((logged_mark(&e, 14.083) - 14.083).abs() < 1e-9, "{low}");
        // 20 m data ends at 14.150: the mark on the dial, the space 170 Hz below it.
        assert!(e.rtty_emission_ok(14.1499), "{low}: inside");
        assert!(!e.rtty_emission_ok(14.1501), "{low}: the mark is outside");
        assert!(e.rtty_emission_allowed(14.1499, "RTTY"), "{low}");
        assert!(!e.rtty_emission_allowed(14.1501, "RTTY"), "{low}");
        assert!(!e.rtty_emission_ok(14.0001), "{low}: the space is outside");
        // Netted 100 Hz up in audio: 100 Hz down on the air.
        e.rtty_net(low as f32 + 85.0 + 100.0).expect("unkeyed");
        assert!((logged_mark(&e, 14.083) - 14.0829).abs() < 1e-9, "{low}");
        assert!((e.rtty_plan_dial(14.083) - 14.0831).abs() < 1e-9, "{low}");
        assert!(e.rtty_emission_ok(14.15005), "{low}: netted back inside");
    }
}

/// Only Nexus's own Flex client, keying by CAT, can put the radio's tones where Nexus needs them
/// and check them: any other radio with the choice saved stays on the LSB data mode, as an older
/// Nexus reads it.
#[test]
fn the_radios_rtty_mode_is_the_flex_clients_alone() {
    let on = |f: fn(&mut crate::settings::Settings)| {
        let mut e = flex_rtty(2125);
        let mut s = e.settings().clone();
        f(&mut s);
        e.apply_settings(s);
        (
            e.rig_mode_effective(),
            e.rtty_reverse(),
            format!("{:.6}", logged_mark(&e, 14.085)),
        )
    };
    let today = ("PKTLSB".to_string(), false, "14.082875".to_string());
    assert_eq!(on(|_| {}).0, "RTTY", "control");
    assert_eq!(on(|s| s.flex_native_cat = false), today);
    assert_eq!(on(|s| s.rig_model = 3073), today);
    assert_eq!(on(|s| s.rig_conn = "tci".into()), today);
    assert_eq!(on(|s| s.ptt_method = "vox".into()), today);
    assert_eq!(on(|s| s.rtty_afsk_sideband = "lsb".into()), today);
}

/// ⭐ A VOICE MESSAGE FROM THE RTTY SECTION: the radio's own RTTY mode transmits the audio it is
/// sent, so a voice is judged as one there, never let through as "the radio takes no audio". For
/// every class and frequency it is never allowed where LSB refuses it, and refused where LSB
/// allows it only within a voice's width of the top of a phone segment: in that mode a voice comes
/// out up to the mark tone ABOVE the dial.
#[test]
fn in_the_radios_rtty_mode_a_voice_is_licensed_as_on_lsb() {
    let width = crate::privileges::SSB_BW_MHZ;
    for class in ["technician", "general", "extra", "open"] {
        let station = |side: &str| {
            let mut e = flex_rtty(2125);
            let mut s = e.settings().clone();
            s.rtty_afsk_sideband = side.into();
            e.apply_settings(s);
            e.set_license_class(class);
            e
        };
        let (mut lsb, mut own) = (station("lsb"), station("rtty"));
        assert_eq!(own.rig_mode_effective(), "RTTY", "premise");
        let mut seen = [0, 0];
        for (lo, hi) in [
            (1_795, 2_005),
            (3_495, 4_005),
            (5_325, 5_410),
            (6_995, 7_305),
            (10_095, 10_155),
            (13_995, 14_355),
            (18_060, 18_175),
            (20_995, 21_455),
            (24_885, 24_995),
            (27_995, 29_705),
            (49_995, 54_005),
        ] {
            for step in 0..(hi - lo) * 2 {
                let dial = f64::from(lo) / 1e3 + f64::from(step) * 0.0005;
                let at = |e: &mut Engine| {
                    e.settings.dial_mhz = dial;
                    e.voice_allowed()
                };
                let (main, ours) = (at(&mut lsb), at(&mut own));
                seen[usize::from(main)] += 1;
                assert!(main || !ours, "{class}, {dial:.4}: refused on LSB");
                if main && !ours {
                    let mut above = |mhz: f64| {
                        lsb.settings.dial_mhz = dial + mhz;
                        lsb.voice_allowed()
                    };
                    let top = !above(width + 0.0005);
                    assert!(top, "{class}, {dial:.4}: allowed on LSB");
                }
            }
        }
        assert!(seen[0] > 0 || class == "open", "{class}: some refused");
        assert!(seen[1] > 0, "{class}: some allowed");
    }
}

/// ⭐ THE CHOICE COUNTS FOR A VOICE ONLY IN THE RTTY SECTION, the one that puts the radio in its own
/// RTTY mode. In every other section, for every class and dial, a voice is answered exactly as with
/// LSB, and no other answer of the licence check moves either.
#[test]
fn outside_the_rtty_section_the_choice_changes_no_licence_answer() {
    for class in ["technician", "general", "advanced", "extra", "open"] {
        for section in ["phone", "cw", "digital", "keyboard"] {
            let station = |side: &str| {
                let mut e = flex_rtty(2125);
                let mut s = e.settings().clone();
                s.rtty_afsk_sideband = side.into();
                e.apply_settings(s);
                e.set_license_class(class);
                e.set_operating_mode(section, false);
                e
            };
            let (mut lsb, mut own) = (station("lsb"), station("rtty"));
            assert!(own.settings.rtty_radio_mode(), "premise: chosen");
            if section == "cw" {
                assert_eq!(
                    own.rig_mode_effective(),
                    "CW",
                    "premise: the radio's own CW"
                );
            }
            let mut allowed = 0;
            for (lo, hi) in [
                (1_795, 2_005),
                (3_495, 4_005),
                (5_325, 5_410),
                (6_995, 7_305),
                (10_095, 10_155),
                (13_995, 14_355),
                (18_060, 18_175),
                (20_995, 21_455),
                (24_885, 24_995),
                (27_995, 29_705),
                (49_995, 54_005),
            ] {
                for khz in lo..hi {
                    let dial = f64::from(khz) / 1e3;
                    let at = |e: &mut Engine| {
                        e.settings.dial_mhz = dial;
                        let mode = e.tx_mode_effective();
                        (e.voice_allowed(), e.tx_allowed(), mode)
                    };
                    let (main, ours) = (at(&mut lsb), at(&mut own));
                    assert_eq!(ours, main, "{class}, {section}, {dial:.4}");
                    // What makes the section the whole question: only RTTY's puts it in RTTY.
                    assert!(!ours.2.starts_with("RTTY"), "{section}, {dial:.4}");
                    allowed += usize::from(ours.0);
                }
            }
            assert!(allowed > 0, "{class}, {section}: some allowed");
        }
    }
}

/// ⭐ AN RTTY CHANNEL IS ONE PLACE ON THE BAND, whatever keys it: the pair's upper frequency on the plan's
/// and the lower one a shift below it, on either sideband, normal and reversed, with every shift the
/// settings offer, a saved pair and a net. With AFSK on USB every pick sent the pair the tones ABOVE
/// where LSB puts it: 14.083 went out on 14.08742.
#[test]
fn an_rtty_channel_is_the_same_place_on_the_band_on_either_sideband() {
    let plan = crate::bandplan::rtty_band_plan();
    for (backend, side) in [
        ("afsk", "lsb"),
        ("afsk", "usb"),
        ("fsk", "lsb"),
        ("fsk", "usb"),
    ] {
        for reverse in [false, true] {
            for shift in [170, 425, 850] {
                for (low, net) in [(2125, None), (1275, None), (2125, Some(1700.0))] {
                    let at = format!("{backend} {side} reverse={reverse} {shift} {low} {net:?}");
                    let fresh = || {
                        let mut e = station(side, reverse);
                        let mut s = e.settings().clone();
                        s.rtty_backend = backend.into();
                        s.rtty_shift_hz = shift;
                        s.rtty_low_tone_hz = low;
                        e.apply_settings(s);
                        e.set_operating_mode("digital", false);
                        e.set_frequency(7.074, "40m", "USB");
                        if let Some(center) = net {
                            e.rtty_net(center).expect("unkeyed");
                        }
                        e
                    };
                    // The pair goes out with its upper frequency on `mhz` and a shift between the two.
                    let on = |e: &Engine, mhz: f64, what: &str| {
                        let (mark, space) = match backend {
                            "fsk" => (0.0, -(shift as f32)),
                            _ => emitted(e),
                        };
                        assert_eq!((mark - space).abs(), shift as f32, "{at}: {what}");
                        let upper = e.settings().dial_mhz * 1e6 + f64::from(mark.max(space));
                        assert!((upper - mhz * 1e6).abs() < 0.01, "{at}: {what} on {upper}");
                    };
                    // The cockpit's own list, every row of it.
                    let mut e = fresh();
                    e.set_operating_mode("rtty", false);
                    let rows = e.rtty_channel_plan();
                    assert_eq!(rows.len(), plan.len());
                    for (row, c) in rows.iter().zip(&plan) {
                        e.set_frequency(row.dial_mhz, &row.band, &row.mode);
                        on(&e, c.dial_mhz, &c.label);
                        assert!(e.tx_allowed(), "{at}: {} is a data channel", c.label);
                    }
                    let mut e = fresh();
                    e.set_operating_mode("rtty", false);
                    e.pick_band("20m", Some("rtty"));
                    on(&e, 14.083, "a band pick");
                    let mut e = fresh();
                    e.set_operating_mode("rtty", true);
                    on(&e, 7.080, "RTTY entered on 40 m");
                }
            }
        }
    }
}

/// LSB and FSK tune, to the last bit, what they did.
#[test]
fn an_rtty_channel_on_lsb_or_fsk_is_the_dial_it_was() {
    for reverse in [false, true] {
        for (shift, low) in [(170, 2125), (425, 2125), (850, 1275)] {
            let mut e = station("lsb", reverse);
            let mut s = e.settings().clone();
            s.rtty_shift_hz = shift;
            s.rtty_low_tone_hz = low;
            e.apply_settings(s.clone());
            s.rtty_backend = "fsk".into();
            s.rtty_afsk_sideband = "usb".into();
            let mut fsk = station("usb", reverse);
            fsk.apply_settings(s);
            for c in crate::bandplan::rtty_band_plan() {
                let lsb = c.dial_mhz + f64::from(low) / 1_000_000.0;
                assert_eq!(e.rtty_plan_dial(c.dial_mhz).to_bits(), lsb.to_bits());
                assert_eq!(
                    fsk.rtty_plan_dial(c.dial_mhz).to_bits(),
                    c.dial_mhz.to_bits()
                );
            }
        }
    }
}

/// THE LICENSE LOCK JUDGES WHAT GOES OUT. On USB the pair is above the dial: with the upper tone just
/// inside the top of the 20 m data segment it is allowed and just above it refused, where the dial itself
/// is inside both times. And a pick lands whatever mode the radio last reported.
#[test]
fn on_usb_the_lock_judges_the_pair_a_pick_sends() {
    for reverse in [false, true] {
        for shift in [170, 425, 850] {
            let mut e = station("usb", reverse);
            let mut s = e.settings().clone();
            s.rtty_shift_hz = shift;
            e.apply_settings(s);
            for (mhz, allowed) in [(14.1499, true), (14.1501, false)] {
                e.set_frequency(e.rtty_plan_dial(mhz), "20m", "LSB");
                assert_eq!(e.tx_allowed(), allowed, "{shift} {reverse} {mhz}");
                assert!(e.settings().dial_mhz < 14.150);
            }
        }
    }
    for class in ["general", "extra", "open"] {
        for reported in [
            None,
            Some("PKTUSB"),
            Some("PKTLSB"),
            Some("LSB"),
            Some("CW"),
            Some("FM"),
        ] {
            // One button a band: "40m-dx" is a second row of 40 m's.
            let plan = crate::bandplan::rtty_band_plan();
            for c in plan.iter().filter(|c| !c.band.contains('-')) {
                let mut e = station("usb", false);
                e.set_license_class(class);
                e.set_operating_mode("digital", false);
                e.rig_mode = reported.map(str::to_string);
                e.pick_band(&c.band, Some("rtty"));
                let mark = (e.settings().dial_mhz * 1e6 + 2295.0).round();
                let on_plan = plan
                    .iter()
                    .any(|r| r.band.starts_with(&c.band) && (r.dial_mhz * 1e6).round() == mark);
                assert!(on_plan, "{class} {reported:?} {}: {mark}", c.band);
            }
        }
    }
}

/// Everything RTTY's readers answer, in one line: the tones, the Tune tone, the mode word, the
/// check at three dials, the log and the plan.
fn answers(e: &Engine) -> String {
    format!(
        "{} {} {} {} {} {} {:?} {:?} {:.6} {:?}",
        e.rig_mode_effective(),
        e.rtty_reverse(),
        e.rtty_shift_hz(),
        e.rtty_baud(),
        e.rtty_center_hz(),
        e.tune_tone_hz(),
        e.rtty_radio_tones(),
        [13.9999, 14.0005, 14.1501].map(|d| e.rtty_emission_ok(d)),
        e.rtty_plan_dial(14.083),
        e.logged_signal_offset(),
    )
}

/// ⭐ ONE DESCRIPTION, HELD FROM THE KEY TO THE UNKEY: whatever is saved or netted meanwhile, every
/// reader answers as at the key; let go of, every one answers as saved.
#[test]
fn an_rtty_over_in_the_radios_mode_is_held_whole_until_the_unkey() {
    let edits: [fn(&mut crate::settings::Settings); 7] = [
        |s| s.rtty_low_tone_hz = 1275,
        |s| s.rtty_shift_hz = 850,
        |s| s.rtty_reverse = true,
        |s| s.rtty_baud = 75.0,
        |s| s.rtty_afsk_sideband = "lsb".into(),
        |s| s.rtty_afsk_sideband = "usb".into(),
        |s| s.rtty_backend = "fsk".into(),
    ];
    for (n, edit) in edits.into_iter().enumerate() {
        let mut e = flex_rtty(2125);
        let before = answers(&e);
        e.hold_rtty().unwrap();
        let mut s = e.settings().clone();
        edit(&mut s);
        e.apply_settings(s);
        assert_eq!(answers(&e), before, "edit {n}: held");
        assert_eq!(e.rtty_over_broken(), None, "edit {n}");
        e.release_rtty();
        assert_ne!(answers(&e), before, "edit {n}: counts after the unkey");
    }
    let mut e = flex_rtty(2125);
    let before = answers(&e);
    e.hold_rtty().unwrap();
    e.rtty_net(1500.0).unwrap();
    assert_eq!(answers(&e), before, "a net waits too");
}

/// A new dial, section or radio cannot wait: the over is broken, ended once, and nothing keys on it
/// again until it is let go of. The operator's TX switch is left alone.
#[test]
fn an_over_that_cannot_go_on_is_ended_and_keys_nothing_more() {
    let mut e = flex_rtty(2125);
    e.set_frequency(14.083, "20m", "RTTY");
    e.set_tx_enabled(true);
    e.hold_rtty().unwrap();
    e.hold_rtty().expect("the over's next word");
    e.set_frequency(14.084, "20m", "RTTY");
    assert!(e.rtty_over_broken().is_some());
    assert!(e.hold_rtty().is_err(), "no key on it");
    e.end_rtty_over("the frequency was changed");
    assert!(!e.rtty_over_held() && e.hold_rtty().is_err());
    assert!(e.tx_enabled());
    e.release_rtty();
    e.hold_rtty().expect("the next over");
    e.set_operating_mode("digital", false);
    assert!(e.rtty_over_broken().is_some(), "another section");
}

/// ⭐ The choice counts only while Nexus's own Flex client serves the radio: without it every reader
/// answers exactly as with LSB, and the RTTY screen says why.
#[test]
fn without_the_flex_client_the_choice_is_lsb_and_the_screen_says_so() {
    let mut e = flex_rtty(2125);
    let mut lsb = flex_rtty(2125);
    let mut s = lsb.settings().clone();
    s.rtty_afsk_sideband = "lsb".into();
    lsb.apply_settings(s);
    let own = answers(&e);
    e.observe_flex_client(false);
    lsb.observe_flex_client(false);
    assert_eq!(answers(&e), answers(&lsb));
    let line = e.rtty_state().keyer_error.expect("said");
    assert!(
        line.contains("not in use") && line.contains("LSB"),
        "{line}"
    );
    assert_eq!(lsb.rtty_state().keyer_error, None);
    e.observe_flex_client(true);
    assert_eq!(answers(&e), own);
    assert_eq!(e.rtty_state().keyer_error, None);
}

/// With the choice off nothing is held: a setting saved during an over counts at once, a new dial
/// ends nothing, and every reader answers as if no over were on the air.
#[test]
fn with_the_choice_off_an_rtty_over_holds_nothing() {
    for side in ["lsb", "usb"] {
        let station = || {
            let mut e = flex_rtty(2125);
            let mut s = e.settings().clone();
            s.rtty_afsk_sideband = side.into();
            e.apply_settings(s);
            e
        };
        let (mut idle, mut keyed) = (station(), station());
        keyed.hold_rtty().unwrap();
        for e in [&mut idle, &mut keyed] {
            let mut s = e.settings().clone();
            s.rtty_low_tone_hz = 1275;
            s.rtty_shift_hz = 850;
            s.rtty_reverse = true;
            e.apply_settings(s);
            e.set_frequency(14.090, "20m", "RTTY");
        }
        assert_eq!(answers(&keyed), answers(&idle), "{side}");
        assert_eq!(keyed.rtty_over_broken(), None, "{side}");
        assert!(
            !keyed.rtty_over_held() && keyed.hold_rtty().is_ok(),
            "{side}"
        );
    }
}

/// How a station sends RTTY, its dial, and where its MARK goes out, Hz, worked out by hand: on LSB (and
/// in a radio's RTTY mode) audio lands below the dial, on USB above it. In the normal sense the mark is the
/// upper of the two on the air, with Reverse the lower.
struct MarkCase {
    backend: &'static str,
    side: &'static str,
    reverse: bool,
    shift: u32,
    low: u32,
    /// Netted on the waterfall to this centre, Hz.
    net: Option<f32>,
    dial_mhz: f64,
    mark_hz: u64,
}

impl MarkCase {
    fn name(&self) -> String {
        let Self {
            backend,
            side,
            reverse,
            shift,
            low,
            net,
            ..
        } = self;
        format!("{backend} {side} reverse={reverse} shift {shift} low {low} net {net:?}")
    }

    fn station(&self) -> Engine {
        let mut e = match self.side {
            "rtty" => flex_rtty(self.low),
            side => station(side, false),
        };
        let mut s = e.settings().clone();
        s.rtty_backend = self.backend.into();
        s.rtty_reverse = self.reverse;
        s.rtty_shift_hz = self.shift;
        s.rtty_low_tone_hz = self.low;
        e.apply_settings(s);
        e.set_frequency(self.dial_mhz, "20m", "LSB");
        if let Some(center) = self.net {
            e.rtty_net(center).expect("unkeyed");
        }
        e
    }
}

#[rustfmt::skip]
fn mark_cases() -> Vec<MarkCase> {
    let case = |(backend, side, reverse, shift, low, net, dial_mhz, mark_hz)| MarkCase {
        backend, side, reverse, shift, low, net, dial_mhz, mark_hz,
    };
    [
        // LSB, dial 14085.125: the mark is the low tone below it. 14085125 - 2125 = 14083000.
        ("afsk", "lsb", false, 170, 2125, None, 14.085125, 14_083_000),
        ("afsk", "lsb", false, 425, 2125, None, 14.085125, 14_083_000),
        ("afsk", "lsb", false, 850, 2125, None, 14.085125, 14_083_000),
        ("afsk", "lsb", false, 170, 1275, None, 14.085125, 14_083_850), // - 1275
        ("afsk", "lsb", false, 170, 2125, Some(1500.0), 14.085125, 14_083_710), // - (1500 - 85)
        // Reversed, it is the high tone: low + shift below the dial.
        ("afsk", "lsb", true, 170, 2125, None, 14.085125, 14_082_830), // - 2295
        ("afsk", "lsb", true, 425, 2125, None, 14.085125, 14_082_575), // - 2550
        ("afsk", "lsb", true, 850, 2125, None, 14.085125, 14_082_150), // - 2975
        ("afsk", "lsb", true, 170, 1275, None, 14.085125, 14_083_680), // - 1445
        ("afsk", "lsb", true, 170, 2125, Some(1500.0), 14.085125, 14_083_540), // - (1500 + 85)
        // USB, dial 14080.705: the mark is the high tone above it. 14080705 + 2295 = 14083000.
        ("afsk", "usb", false, 170, 2125, None, 14.080705, 14_083_000),
        ("afsk", "usb", false, 425, 2125, None, 14.080705, 14_083_255), // + 2550
        ("afsk", "usb", false, 850, 2125, None, 14.080705, 14_083_680), // + 2975
        ("afsk", "usb", false, 170, 1275, None, 14.080705, 14_082_150), // + 1445
        ("afsk", "usb", false, 170, 2125, Some(1500.0), 14.080705, 14_082_290), // + (1500 + 85)
        // Reversed, the low tone.
        ("afsk", "usb", true, 170, 2125, None, 14.080705, 14_082_830), // + 2125
        ("afsk", "usb", true, 425, 2125, None, 14.080705, 14_082_830),
        ("afsk", "usb", true, 850, 2125, None, 14.080705, 14_082_830),
        ("afsk", "usb", true, 170, 1275, None, 14.080705, 14_081_980), // + 1275
        ("afsk", "usb", true, 170, 2125, Some(1500.0), 14.080705, 14_082_120), // + (1500 - 85)
        // True FSK: the dial reads the mark, whatever AFSK is set to. Reverse inverts the key line, so
        // the mark goes out where the space was, a shift below the dial.
        ("fsk", "lsb", false, 170, 2125, None, 14.083, 14_083_000),
        ("fsk", "usb", false, 850, 1275, None, 14.083, 14_083_000),
        ("fsk", "lsb", true, 170, 2125, None, 14.083, 14_082_830),
        ("fsk", "usb", true, 850, 1275, None, 14.083, 14_082_150),
        // A Flex in its own RTTY mode: the dial reads the low tone.
        ("afsk", "rtty", false, 170, 2125, None, 14.083, 14_083_000),
        ("afsk", "rtty", true, 170, 1275, None, 14.083, 14_082_830),
    ]
    .into_iter()
    .map(case)
    .collect()
}

/// ⭐ AN RTTY CONTACT IS LOGGED ON ITS MARK, whichever way it is sent. The contact the auto-sequencer logs
/// and the contest's row took the lower tone always: a shift low on USB, a shift high with Reverse on LSB.
#[test]
fn an_rtty_contact_nexus_logs_is_on_its_mark() {
    let mut wrong = Vec::new();
    for c in mark_cases() {
        let mut e = c.station();
        let logged = (e.rtty_qso_record("W1AW", &[]).freq_mhz * 1e6).round() as u64;
        if logged != c.mark_hz {
            wrong.push(format!("{}: {logged}, not {}", c.name(), c.mark_hz));
        }
        let mut s = e.settings().clone();
        s.fd_active = true;
        s.fd_class = "3A".into();
        s.fd_section = "WI".into();
        e.apply_settings(s);
        if let Some(center) = c.net {
            e.rtty_net(center).expect("unkeyed");
        }
        e.set_mode("fieldday-run").unwrap();
        assert!(e
            .fd_log_manual_submode("W1AW", "1D", "CT", "DIG", "RTTY")
            .unwrap());
        let Mode::FieldDay { station, .. } = &e.mode else {
            panic!("in Field Day");
        };
        let row = station.log.qsos().last().expect("a row").on_air_hz;
        if row != c.mark_hz {
            wrong.push(format!("{} contest: {row}, not {}", c.name(), c.mark_hz));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⭐ …and the log line of the RTTY screen adds what the snapshot says to the dial beside it, so a contact
/// entered by hand is on its mark too. It was logged on the dial, 2125 Hz above the mark on LSB.
#[test]
fn the_snapshot_says_how_far_the_mark_is_from_the_dial() {
    let mut wrong = Vec::new();
    for c in mark_cases() {
        let wire = serde_json::to_value(c.station().snapshot()).unwrap();
        let radio = &wire["radio"];
        let dial = radio["dialMhz"].as_f64().expect("a dial");
        let mark = radio["rttyMarkOffsetHz"].as_f64().map(|o| dial * 1e6 + o);
        if mark.map(|m| m.round() as u64) != Some(c.mark_hz) {
            wrong.push(format!("{}: {mark:?}, not {}", c.name(), c.mark_hz));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
    // No other section says it: what they log does not move.
    for section in ["digital", "phone", "cw", "keyboard", "jtty"] {
        let mut e = station("usb", true);
        e.set_operating_mode(section, false);
        let wire = serde_json::to_value(e.snapshot()).unwrap();
        assert_eq!(wire["radio"].get("rttyMarkOffsetHz"), None, "{section}");
    }
}

/// THE BAND OF THE MARK. The top 2 kHz of 30 m, by hand: mark 10148.5, so on LSB the dial is 10150.625,
/// which is on no band. The mark may be sent there, and its contact is a 30 m one, not one with no band
/// (which LoTW refuses).
#[test]
fn a_contact_with_the_mark_on_30_m_and_the_dial_above_it_is_a_30_m_contact() {
    let on_the_edge = || {
        let mut e = station("lsb", false);
        e.set_frequency(10.144125, "30m", "LSB");
        e.observe_rig_freq(10_150_625);
        assert_eq!(
            e.settings().band,
            "",
            "precondition: the dial names no band"
        );
        assert!(e.tx_allowed(), "precondition: the signal is inside 30 m");
        e
    };
    // Nexus's own, and one entered on the log line, whose band is the dial's too.
    let mut own = on_the_edge();
    own.log_qso(own.rtty_qso_record("W1AW", &[]));
    let mut typed = on_the_edge();
    let rec = QsoRecord {
        freq_mhz: 10.1485,
        band: String::new(),
        ..typed.rtty_qso_record("W1AW", &[])
    };
    typed.log_form_qso(rec, StateSource::Operator, Vec::new());
    for (e, how) in [(own, "own"), (typed, "typed")] {
        let log = e.stored_log();
        assert_eq!(log.len(), 1, "{how}");
        assert_eq!((log[0].freq_mhz * 1e6).round(), 10_148_500.0, "{how}");
        assert_eq!(log[0].band, "30m", "{how}");
    }
}
