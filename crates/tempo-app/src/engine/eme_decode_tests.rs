//! JT65's and Q65's own controls on the FT screen (Submode, F Tol, and JT65's Sync): each reaches
//! the engine, is kept for the next start, and is there on those two tiers alone.

use super::*;
use crate::dto::EmeDecode;
use crate::settings::EME_FTOL_VALUES_HZ;

fn on(tier: Tier) -> Engine {
    let mut e = Engine::new("W9XYZ", "EN37", 0);
    e.set_tier(tier);
    e
}

fn shown(e: &Engine) -> Option<EmeDecode> {
    e.eme_decode()
}

#[test]
fn they_are_shown_on_jt65_and_q65_only_and_start_at_wsjtxs_defaults() {
    let start = |sync| {
        Some(EmeDecode {
            submode: 0,
            ftol_hz: 50,
            sync,
        })
    };
    assert_eq!(shown(&on(Tier::Jt65)), start(Some(0)));
    assert_eq!(
        shown(&on(Tier::Q65)),
        start(None),
        "WSJT-X has no Sync there"
    );
    for tier in [Tier::Ft8, Tier::Ft4, Tier::Msk144, Tier::Fst4, Tier::Wspr] {
        assert_eq!(shown(&on(tier)), None, "{tier:?}");
    }
}

#[test]
fn each_reaches_the_engine_for_its_own_mode_and_survives_a_restart() {
    let mut e = on(Tier::Jt65);
    e.set_eme_ftol(Tier::Jt65, 200);
    e.set_eme_ftol(Tier::Q65, 20);
    e.set_jt65_sync(-1);
    e.set_eme_submode(Tier::Jt65, 1);
    e.set_eme_submode(Tier::Q65, 4);
    let jt65 = Some(EmeDecode {
        submode: 1,
        ftol_hz: 200,
        sync: Some(-1),
    });
    let q65 = Some(EmeDecode {
        submode: 4,
        ftol_hz: 20,
        sync: None,
    });
    assert_eq!(shown(&e), jt65);
    // A Settings save carries what its form last read: the live F Tol and Sync stay.
    let mut form = e.settings().clone();
    (form.jt65_ftol_hz, form.q65_ftol_hz, form.jt65_sync) = (50, 50, 0);
    e.apply_settings(form);
    assert_eq!(shown(&e), jt65, "after a settings save");

    let saved = serde_json::to_string(e.settings()).unwrap();
    let mut next = Engine::with_settings(serde_json::from_str(&saved).unwrap());
    next.set_tier(Tier::Jt65);
    assert_eq!(shown(&next), jt65, "after a restart");
    next.set_tier(Tier::Q65);
    assert_eq!(shown(&next), q65, "after a restart");
}

#[test]
fn a_value_wsjtx_does_not_offer_is_not_taken() {
    let mut e = on(Tier::Jt65);
    for hz in EME_FTOL_VALUES_HZ {
        e.set_eme_ftol(Tier::Jt65, hz);
        assert_eq!(shown(&e).unwrap().ftol_hz, hz);
    }
    e.set_eme_ftol(Tier::Jt65, 1350);
    assert_eq!(shown(&e).unwrap().ftol_hz, 50);
    e.set_jt65_sync(99);
    assert_eq!(shown(&e).unwrap().sync, Some(10));
    // JT65 has no D: the letter in use stays.
    e.set_eme_submode(Tier::Jt65, 2);
    e.set_eme_submode(Tier::Jt65, 3);
    assert_eq!(shown(&e).unwrap().submode, 2);
    // A settings file from before these controls, and one edited by hand.
    let mut old = serde_json::to_value(e.settings()).unwrap();
    for key in ["jt65FtolHz", "q65FtolHz", "jt65Sync"] {
        assert!(old.as_object_mut().unwrap().remove(key).is_some(), "{key}");
    }
    let mut old: Settings = serde_json::from_value(old).unwrap();
    assert_eq!(
        (old.jt65_ftol_hz, old.q65_ftol_hz, old.jt65_sync),
        (50, 50, 0)
    );
    (old.jt65_ftol_hz, old.jt65_sync) = (1350, 44);
    let mut odd = Engine::with_settings(old);
    odd.set_tier(Tier::Jt65);
    let odd = shown(&odd).unwrap();
    assert_eq!((odd.ftol_hz, odd.sync), (50, Some(0)));
}

/// The decoder and the next over take the new letter with the tier still in use, and a contact in
/// progress is not ended by it, as a settings save would end it.
#[test]
fn a_new_submode_is_what_is_decoded_and_sent_and_ends_no_contact() {
    let mut e = on(Tier::Jt65);
    e.start_cq(None).unwrap();
    let running = std::mem::discriminant(&e.mode);
    let before = e.decode_epoch;
    e.set_eme_submode(Tier::Jt65, 1);
    assert_eq!(
        e.tier_mode_kind(Tier::Jt65),
        Some(modes::ModeKind::Jt65 { submode: 1 })
    );
    assert_ne!(e.decode_epoch, before, "the decoder still reads JT65A");
    assert_eq!(std::mem::discriminant(&e.mode), running);
    // The same letter again, and the other mode's letter, leave the decoder alone.
    let before = e.decode_epoch;
    e.set_eme_submode(Tier::Jt65, 1);
    e.set_eme_submode(Tier::Q65, 2);
    assert_eq!(e.decode_epoch, before);
}

/// A submode picked while an over is being built: that over is not keyed in the old letter, as after a
/// settings save, and the same slot is planned again in the new one.
#[test]
fn an_over_planned_in_the_old_letter_is_not_keyed_after_a_pick() {
    let over = |pick: Option<u8>| {
        let mut e = on(Tier::Jt65);
        e.set_frequency(144.120, "2m", "USB");
        e.set_tx_enabled(true);
        e.start_cq(None).unwrap();
        let plan = (0..4)
            .find_map(|s| e.plan_tx(s))
            .expect("an over is planned");
        let wave = plan.waveform.build();
        if let Some(letter) = pick {
            e.set_eme_submode(Tier::Jt65, letter);
        }
        let keyed = !e.commit_tx(&plan, wave.clone(), plan.slot).is_empty();
        let again = e.plan_tx(plan.slot).map(|p| p.waveform.build());
        (keyed, again.is_some_and(|w| w != wave))
    };
    assert!(over(None).0, "the control: nothing picked, it keys");
    let (keyed, again_in_b) = over(Some(1));
    assert!(!keyed, "keyed in JT65A with JT65B picked");
    assert!(again_in_b, "the slot is not planned again in JT65B");
}

/// `on`, with WSJT-X's "VHF and submode features" set.
fn vhf(tier: Tier) -> Engine {
    let mut e = on(tier);
    e.settings.vhf_features = true;
    e
}

fn job(e: &Engine) -> DecodeJob {
    e.build_decode_job(Vec::new(), 10, DecodePass::Boundary)
}

/// The calls, the step and the grid a job hands the decoder.
fn told(job: &DecodeJob) -> (&str, &str, i32, Option<&str>) {
    let vhf = job.eme.as_ref().and_then(|r| r.vhf.as_ref());
    let grid = vhf.map(|r| r.hisgrid.as_str());
    (&job.mycall, &job.hiscall, job.nqso_progress, grid)
}

/// Off at first, and off means nothing: the FT screen does not show them, and the decoder is asked
/// for JT65 and Q65 as it was before the setting existed, on every band and in a contact too.
#[test]
fn with_the_setting_off_nothing_is_shown_and_the_decoder_is_asked_as_before() {
    assert!(!Settings::default().vhf_features);
    assert!(!Settings::default().eme_delay);
    for tier in [Tier::Jt65, Tier::Q65] {
        for (mhz, band) in [(14.076, "20m"), (144.12, "2m"), (432.065, "70cm")] {
            let mut e = on(tier);
            e.set_frequency(mhz, band, "USB");
            e.call_station_with_grid("K1ABC", Some("FN42"));
            e.set_eme_ftol(tier, 200);
            assert_eq!(e.snapshot().radio.eme_decode, None, "{tier:?} on {band}");
            let job = job(&e);
            assert_eq!(told(&job), ("", "", 0, None), "{tier:?} on {band}");
            assert_eq!(job.eme, None, "{tier:?} on {band}");
        }
    }
}

#[test]
fn with_the_setting_on_both_modes_decode_with_the_operators_f_tol_and_sync() {
    let mut e = vhf(Tier::Jt65);
    e.set_eme_ftol(Tier::Jt65, 200);
    e.set_jt65_sync(3);
    let request = |ftol_hz, sync| {
        let hisgrid = String::new();
        Some(modes::EmeRequest {
            vhf: Some(modes::VhfRequest {
                ftol_hz,
                sync,
                hisgrid,
            }),
            eme_delay: false,
        })
    };
    assert_eq!(job(&e).eme, request(200, 3));
    assert_eq!(e.snapshot().radio.eme_decode, e.eme_decode());
    let mut e = vhf(Tier::Q65);
    assert_eq!(job(&e).eme, request(50, 0));
    e.set_eme_ftol(Tier::Q65, 300);
    assert_eq!(job(&e).eme, request(300, 0));
    assert_eq!(e.snapshot().radio.eme_decode, e.eme_decode());
    // Every other mode decodes as if the setting were not there.
    for tier in [Tier::Ft8, Tier::Ft4, Tier::Msk144, Tier::Fst4] {
        let e = vhf(tier);
        assert_eq!(job(&e).eme, None, "{tier:?}");
        assert_eq!(e.snapshot().radio.eme_decode, None, "{tier:?}");
    }
}

/// "Decode after EME delay" is a setting by itself, as in WSJT-X: alone it tells the decoder that and
/// nothing else, and it stays with the settings.
#[test]
fn the_eme_delay_reaches_the_decoder_with_and_without_the_vhf_features() {
    for tier in [Tier::Jt65, Tier::Q65] {
        let mut e = late(tier);
        e.call_station_with_grid("K1ABC", Some("FN42"));
        let alone = Some(modes::EmeRequest {
            vhf: None,
            eme_delay: true,
        });
        assert_eq!(job(&e).eme, alone, "{tier:?}");
        assert_eq!(told(&job(&e)), ("", "", 0, None), "{tier:?}");
        assert_eq!(e.snapshot().radio.eme_decode, None, "{tier:?}");
        e.settings.vhf_features = true;
        let both = job(&e).eme.unwrap();
        assert!(both.eme_delay && both.vhf.is_some(), "{tier:?}: {both:?}");
    }
    for tier in [Tier::Ft8, Tier::Ft4, Tier::Msk144, Tier::Fst4] {
        assert_eq!(job(&late(tier)).eme, None, "{tier:?}");
    }
    let saved = serde_json::to_string(late(Tier::Q65).settings()).unwrap();
    assert!(serde_json::from_str::<Settings>(&saved).unwrap().eme_delay);
}

/// `on`, with "Decode after EME delay" set.
fn late(tier: Tier) -> Engine {
    let mut e = on(tier);
    e.settings.eme_delay = true;
    e
}

/// ⭐ The whole way from the sound to the pane: a Q65 station off the Moon, 2.5 s late, is read with
/// the setting on and not with it off, and stands there with the DT it was heard at.
#[test]
fn a_q65_echo_reaches_the_pane_with_the_eme_delay_on_and_not_with_it_off() {
    let mode = modes::make_mode(modes::ModeKind::Q65 {
        period_s: 60,
        submode: 0,
    });
    let echo = minute_of(
        &mode.gen_wave(&mode.encode("CQ K1ABC FN42"), 12_000.0, 1500.0),
        2.5,
    );
    let shown = |mut e: Engine| -> Vec<(String, f32)> {
        e.settings.q65_period_s = 60;
        e.set_tier(Tier::Q65);
        e.set_frequency(144.120, "2m", "USB");
        e.ingest(&echo, 10);
        let rows = e.snapshot().recent_decodes;
        rows.into_iter().map(|r| (r.message, r.dt_sec)).collect()
    };
    let rows = shown(late(Tier::Q65));
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0].0, "CQ K1ABC FN42");
    assert!((2.3..2.7).contains(&rows[0].1), "{rows:?}");
    assert_eq!(shown(on(Tier::Q65)), []);
    assert_eq!(shown(vhf(Tier::Q65)), [], "F Tol alone is not the delay");
}

#[test]
fn the_decoder_is_told_the_contact_in_progress_and_nothing_outside_one() {
    for tier in [Tier::Jt65, Tier::Q65] {
        let mut e = vhf(tier);
        assert_eq!(
            told(&job(&e)),
            ("", "", 0, Some("")),
            "{tier:?}, no contact"
        );
        e.call_station_with_grid("K1ABC", Some("FN42"));
        let job = job(&e);
        let (my, his, _, grid) = told(&job);
        assert_eq!(
            (my, his, grid),
            ("W9XYZ", "K1ABC", Some("FN42")),
            "{tier:?}"
        );
    }
}

/// A row the decoder hands on.
fn row(message: &str, dt: f32) -> modes::Decode {
    modes::Decode {
        message: message.into(),
        sync: 5.0,
        snr: -20,
        dt,
        freq: 1500.0,
        nap: 0,
        qual: 0.0,
        rv: None,
        mode: Some(modes::ModeKind::Jt65 { submode: 1 }),
        raw: None,
        unchecked: false,
    }
}

/// What a decode could move: the contact, its step and the over it sends next, whether TX is on,
/// and the log.
fn moved(e: &Engine) -> String {
    let s = e.snapshot();
    let (qso, logged) = (s.qso, (s.logged_tick, s.auto_logged_tick));
    format!("{:?} {qso:?} {} {logged:?}", s.mode, e.tx_enabled())
}

/// OOO, RO, RRR and 73, and a row without text, are read and nothing more: at no step of a contact
/// do they change a Tx row, start an over or log anything. Each step's own message is the control.
#[test]
fn the_short_messages_and_ooo_move_no_contact() {
    fn start() -> Engine {
        let mut e = vhf(Tier::Jt65);
        e.set_frequency(144.120, "2m", "USB");
        e.set_tx_enabled(true);
        e
    }
    fn calling() -> Engine {
        let mut e = start();
        e.call_station_with_grid("K1ABC", Some("FN42"));
        e
    }
    type Step = (&'static str, fn() -> Engine, &'static str);
    let steps: Vec<Step> = vec![
        (
            "calling CQ",
            || {
                let mut e = start();
                e.start_cq(None).unwrap();
                e
            },
            "W9XYZ K1ABC FN42",
        ),
        ("waiting for a report", calling, "W9XYZ K1ABC -20"),
        (
            "waiting for a roger",
            || {
                let mut e = start();
                e.start_cq(None).unwrap();
                e.fold_decode_for_test(row("W9XYZ K1ABC FN42", 2.5), 10);
                e
            },
            "W9XYZ K1ABC R-20",
        ),
        (
            "waiting for RR73",
            || {
                let mut e = calling();
                e.fold_decode_for_test(row("W9XYZ K1ABC -20", 2.5), 10);
                e
            },
            "W9XYZ K1ABC RRR",
        ),
    ];
    for (step, at, own) in steps {
        let mut e = at();
        let before = moved(&e);
        for text in [
            "W9XYZ K1ABC FN42 OOO",
            "CQ K1ABC FN42 OOO",
            "RO",
            "RRR",
            "73",
            "",
        ] {
            e.fold_decode_for_test(row(text, 2.5), 12);
            assert_eq!(moved(&e), before, "{step}: {text:?} moved something");
        }
        e.fold_decode_for_test(row(own, 2.5), 14);
        assert_ne!(
            moved(&e),
            before,
            "{step}: the control, {own:?}, moved nothing"
        );
    }
    // Nor out of a contact, with TX on.
    let mut e = start();
    let before = moved(&e);
    for text in ["W9XYZ K1ABC FN42 OOO", "RO", "RRR", "73", ""] {
        e.fold_decode_for_test(row(text, 2.5), 12);
        assert_eq!(moved(&e), before, "listening: {text:?} moved something");
    }
}

#[test]
fn a_row_with_ooo_is_that_station_calling_whom_it_calls() {
    let mut e = vhf(Tier::Jt65);
    e.fold_decode_for_test(row("W9XYZ K1ABC FN42 OOO", 2.5), 12);
    let shown = e.snapshot().recent_decodes.remove(0);
    assert_eq!(shown.message, "W9XYZ K1ABC FN42 OOO");
    assert_eq!(shown.from.as_deref(), Some("K1ABC"));
    assert!(shown.directed_to_me);
    assert_eq!(shown.grid.as_deref(), Some("FN42"));
}

/// WSJT-X shows a signal it saw and could not decode. So does the pane; a logger, the spots and the
/// list of stations have nothing to take from it.
#[test]
fn a_row_without_text_is_shown_and_goes_no_further() {
    let mut e = vhf(Tier::Jt65);
    e.settings.write_all_txt = true;
    e.fold_decode_for_test(row("", 2.5), 12);
    let rows = e.snapshot().recent_decodes;
    assert_eq!(rows.len(), 1);
    assert_eq!((rows[0].message.as_str(), rows[0].snr), ("", -20));
    assert_eq!(e.take_all_txt_pending().len(), 1);
    assert!(e.wire_decodes().is_empty());
    assert_eq!(e.band_activity().count(), 0);
    e.fold_decode_for_test(row("CQ K1ABC FN42", 2.5), 13);
    assert_eq!(e.wire_decodes().len(), 1, "the control");
}

/// An echo is 2.5 s late with every clock right.
#[test]
fn an_echo_does_not_say_the_clock_is_wrong() {
    let steady = |mut e: Engine| {
        for slot in 10..16 {
            e.fold_decode_for_test(row("CQ K1ABC FN42", 2.5), slot);
        }
        e.time_sync_ok()
    };
    assert!(steady(vhf(Tier::Jt65)));
    assert!(steady(late(Tier::Jt65)));
    assert!(!steady(on(Tier::Jt65)), "the control: off, as before");
}

/// The whole way from the sound to the pane, with the setting on and off.
#[test]
fn the_report_ooo_reaches_the_pane_with_the_setting_on_and_not_with_it_off() {
    let wave = jt65_minute("K1ABC W1AW FN31 OOO");
    let shown = |mut e: Engine| -> Vec<String> {
        e.set_eme_submode(Tier::Jt65, 1);
        e.set_frequency(144.120, "2m", "USB");
        e.ingest(&wave, 10);
        let rows = e.snapshot().recent_decodes;
        rows.into_iter().map(|r| r.message).collect()
    };
    assert_eq!(shown(vhf(Tier::Jt65)), ["K1ABC W1AW FN31 OOO"]);
    assert!(!shown(on(Tier::Jt65)).iter().any(|m| m.contains("OOO")));
}

/// A minute with `text` in it at 1500 Hz in JT65B, strong, over noise the decoder can measure.
fn jt65_minute(text: &str) -> Vec<f32> {
    let mode = modes::make_mode(modes::ModeKind::Jt65 { submode: 1 });
    minute_of(&mode.gen_wave(&mode.encode(text), 12_000.0, 1500.0), 0.0)
}

/// A minute with `wave` in it, strong, `late` seconds after its time.
fn minute_of(wave: &[f32], late: f32) -> Vec<f32> {
    let from = (late * 12_000.0) as usize;
    let mut x = 0x5EED_u32;
    (0..720_000_usize)
        .map(|i| {
            x = x.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = (x >> 16) as f32 / 65_536.0 - 0.5;
            let heard = i.checked_sub(from).and_then(|i| wave.get(i));
            0.1 * noise + 0.02 * heard.copied().unwrap_or(0.0)
        })
        .collect()
}
