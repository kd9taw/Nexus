//! What ends an over while its key still waits for the radio's report: the radio answers every
//! write at once and reports it `late` milliseconds after, as over a slow link.

use super::*;

/// [`whole_radio`], its dial and its other modes reported `late`.
fn late_radio(late: u64) -> SimSession {
    let mut s = whole_radio();
    s.rules.push((
        Pattern::Exact("slice tune 0 14.250000".into()),
        vec![Rule {
            code: "0".to_string(),
            message: String::new(),
            items: vec![Item::Send("S{h}|slice 0 RF_frequency=14.250000".into())],
        }],
    ));
    for (p, rules) in &mut s.rules {
        if let Pattern::Exact(c) = p {
            if c.starts_with("slice tune") || c == "slice set 0 mode=USB" {
                rules[0].items.insert(0, Item::Wait(late));
            }
        }
    }
    s
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Press {
    Over,
    Continuous,
    Tune,
    /// The operator's PTT on Phone, just after leaving RTTY.
    Leaving,
}

/// Back in RTTY with the radio reporting it, on the other dial than `mhz`.
fn at_rest(s: &mut FlexScene, mhz: f64) {
    let other = if mhz == 14.085 { 14.080 } else { 14.085 };
    {
        let mut e = s.engine.lock().unwrap();
        e.set_operating_mode("rtty", false);
        e.set_frequency(other, "20m", "RTTY");
    }
    // …and the last over let go of: until then the client refuses every key, as on any section.
    run_until(s, "at rest in RTTY", |s| {
        let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
        let snap = d.expect("the client").session().snapshot();
        let idle = tempo_net::flex::admission::transmitter_idle(&snap.model).is_ok();
        slice(s) == ("RTTY".into(), 2125.0, other) && !snap.keyed && idle
    });
    s.run(100);
}

/// Move what the key must wait for, then press.
fn press(s: &FlexScene, what: Press, mhz: f64) {
    let mut e = s.engine.lock().unwrap();
    if what == Press::Leaving {
        e.set_operating_mode("phone", false);
        e.set_frequency(14.250, "20m", "USB");
        e.set_tx_enabled(true);
        e.set_ptt(true);
        return;
    }
    e.set_frequency(mhz, "20m", "RTTY");
    e.set_tx_enabled(true);
    match what {
        Press::Over => e.rtty_send_text(&"RY".repeat(20)).unwrap(),
        Press::Continuous => {
            e.set_rtty_latched(true).unwrap();
        }
        _ => e.set_tune(true),
    }
}

/// A PTT on Phone just after RTTY can come before the radio has its microphone back from Nexus's
/// audio: that press is refused, on any screen that used it, and the operator presses again.
fn press_again_if_the_mic_was_not_back(s: &mut FlexScene, what: Press) {
    if what == Press::Leaving && s.state.manual_ptt_refused {
        s.engine.lock().unwrap().set_ptt(false);
        s.run(100);
        s.engine.lock().unwrap().set_ptt(true);
        s.run(200);
    }
}

/// The radio reports what the key waits for.
fn reported(s: &FlexScene, what: Press, mhz: f64) -> bool {
    let (mode, mark, dial) = slice(s);
    if what == Press::Leaving {
        mode != "RTTY"
    } else {
        (mode.as_str(), mark, dial) == ("RTTY", 2125.0, mhz)
    }
}

fn sent_since(s: &FlexScene, from: Instant) -> Vec<String> {
    s.log()
        .iter()
        .filter(|(t, _)| *t >= from)
        .filter_map(|(_, e)| match e {
            SimEvent::Command { text, .. } => Some(text.clone()),
            _ => None,
        })
        .collect()
}

fn keyed_at(s: &FlexScene, from: Instant) -> Vec<Instant> {
    s.log()
        .iter()
        .filter(|(t, e)| *t >= from && command(e, "xmit 1"))
        .map(|(t, _)| *t)
        .collect()
}

/// When the radio sent the report the key waits for.
fn reported_at(s: &FlexScene, what: Press, mhz: f64, from: Instant) -> Option<Instant> {
    let report = match what {
        Press::Leaving => "slice 0 mode=USB".to_string(),
        _ => format!("slice 0 RF_frequency={mhz:.6}"),
    };
    let sent = |e: &SimEvent| matches!(e, SimEvent::Sent { line, .. } if line.ends_with(&report));
    let log = s.log();
    let at = log.iter().find(|(t, e)| *t >= from && sent(e));
    at.map(|(t, _)| *t)
}

/// ⭐ A Stop 0 to 400 ms after the press, in steps of 20 ms, with the radio's report `late`: a Stop
/// that came before the report the key waits for is never followed by that key. (One that comes
/// after it can still cross a key already on its way, as on every radio.)
fn stop_against_a_waiting_key(what: Press) {
    let scenes = [15u64, 150, 280, 600].map(|late| {
        std::thread::spawn(move || {
            let mut s = ready(rtty_scene(late_radio(late), "rtty", 2125), "rtty");
            let mut wrong = Vec::new();
            for n in 0..=20u64 {
                let mhz = if n % 2 == 0 { 14.080 } else { 14.085 };
                at_rest(&mut s, mhz);
                let from = Instant::now();
                press(&s, what, mhz);
                let e = s.engine.clone();
                let stop = std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(n * 20));
                    let mut e = e.lock().unwrap();
                    e.halt_tx();
                    Instant::now()
                });
                s.run(late.max(n * 20) + 250);
                let stopped = stop.join().unwrap();
                let report = reported_at(&s, what, mhz, from);
                for key in keyed_at(&s, from) {
                    if key > stopped && report.is_none_or(|r| stopped < r) {
                        wrong.push(format!(
                            "report {late} ms late, Stop at {}: keyed {:?} after it",
                            n * 20,
                            key - stopped
                        ));
                    }
                }
                let e = s.engine.lock().unwrap();
                assert!(!e.tx_enabled(), "premise: stopped");
                if n * 20 < 280 {
                    let said = e.snapshot().radio.audio_error;
                    assert_eq!(said, None, "a Stop is no fault of the radio's");
                }
                drop(e);
            }
            // Without a Stop the key goes out once the radio has reported, or says why not.
            for mhz in [14.080, 14.085, 14.080, 14.085] {
                at_rest(&mut s, mhz);
                let from = Instant::now();
                press(&s, what, mhz);
                s.run(late + 600);
                if late < 300 {
                    press_again_if_the_mic_was_not_back(&mut s, what);
                }
                let sent = sent_since(&s, from);
                let keys = sent.iter().filter(|c| *c == "xmit 1").count();
                let want = usize::from(late < 300);
                assert_eq!(keys, want, "{what:?}, {late} ms late: {sent:?}");
                s.engine.lock().unwrap().halt_tx();
                s.run(300);
            }
            wrong
        })
    });
    let wrong: Vec<String> = scenes
        .into_iter()
        .flat_map(|t| t.join().expect("the scene runs"))
        .collect();
    assert!(wrong.is_empty(), "{what:?}: {wrong:#?}");
}

#[test]
fn a_stop_while_the_key_waits_keys_no_over() {
    stop_against_a_waiting_key(Press::Over);
}

#[test]
fn a_stop_while_the_key_waits_keys_no_continuous_tx() {
    stop_against_a_waiting_key(Press::Continuous);
}

#[test]
fn a_stop_while_the_key_waits_keys_no_tune() {
    stop_against_a_waiting_key(Press::Tune);
}

#[test]
fn a_stop_while_the_key_waits_keys_nothing_just_after_leaving_rtty() {
    stop_against_a_waiting_key(Press::Leaving);
}

/// A fresh client on the same radio in the place of the one in hand, as a lost link is replaced.
fn replace_the_link(s: &mut FlexScene) {
    drop(s.state.rigctld_proc.take());
    let d = FlexDaemon::start(s.sim.tcp_addr(), 0, false).expect("a new client");
    s.rig = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
    s.state.rigctld_proc = Some(CatDaemon::Flex(d));
    s.state.rig_asserted = false;
}

/// ⭐ Everything else that ends an over ends one whose key still waits: nothing keys, not when the
/// radio reports what the key waited for, and not on a new link.
/// (The report of a new dial, too, comes while the key could still wait for it.)
#[test]
fn whatever_ends_an_over_ends_one_whose_key_waits() {
    type End = fn(&mut Engine, Press);
    let ends: [(&str, End); 7] = [
        ("TX off", |e, _| e.set_tx_enabled(false)),
        ("let go", |e, what| match what {
            Press::Continuous => e.set_rtty_latched(false).unwrap(),
            Press::Tune => e.set_tune(false),
            Press::Leaving => e.set_ptt(false),
            Press::Over => e.rtty_stop(),
        }),
        ("the watchdog", |e, what| {
            // A tune and a PTT held down have a limit of their own, counted from the key.
            if matches!(what, Press::Tune | Press::Leaving) {
                e.halt_tx();
            } else {
                e.age_tx_watchdog_for_test(100_000);
            }
        }),
        ("a new dial", |e, what| {
            // Phone keys on a new dial, on this radio as on every other.
            if what == Press::Leaving {
                e.set_ptt(false);
            }
            e.set_frequency(14.074, "20m", "RTTY");
        }),
        ("another section", |e, _| e.set_operating_mode("cw", false)),
        (A_NEW_LINK, |_, _| ()),
        ("nothing", |_, _| ()),
    ];
    let whats = [Press::Over, Press::Continuous, Press::Tune, Press::Leaving];
    let runs = whats.map(|what| {
        std::thread::spawn(move || {
            let mut s = ready(rtty_scene(late_radio(150), "rtty", 2125), "rtty");
            s.replace_on_rebuild = true;
            for (how, end) in ends {
                at_rest(&mut s, 14.080);
                let from = Instant::now();
                press(&s, what, 14.080);
                // From another thread, as the operator's hand is: it does not wait for the loop.
                let e = s.engine.clone();
                let ended = std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(60));
                    end(&mut e.lock().unwrap(), what);
                });
                s.run(90);
                ended.join().unwrap();
                if how == A_NEW_LINK {
                    replace_the_link(&mut s);
                }
                s.run(1_500);
                if how == "nothing" {
                    press_again_if_the_mic_was_not_back(&mut s, what);
                }
                let keys = keyed_at(&s, from).len();
                assert_eq!(keys, usize::from(how == "nothing"), "{what:?}, {how}");
                s.engine.lock().unwrap().halt_tx();
                s.run(300);
            }
        })
    });
    for run in runs {
        run.join().expect("the scene runs");
    }
}

const A_NEW_LINK: &str = "a new link";

/// The reason a press was refused can be read, though the radio reports what was wanted a moment
/// later: it stays some seconds, or until the next press, and then goes by itself.
#[test]
fn the_reason_for_a_refused_press_can_be_read() {
    for next_press in [false, true] {
        let mut s = ready(rtty_scene(late_radio(600), "rtty", 2125), "rtty");
        at_rest(&mut s, 14.080);
        let from = Instant::now();
        press(&s, Press::Over, 14.080);
        s.run(900);
        assert!(reported(&s, Press::Over, 14.080), "premise");
        assert!(keyed_at(&s, from).is_empty(), "refused");
        while from.elapsed() < Duration::from_millis(3_000) {
            let said = screen(&s).unwrap_or_default();
            assert!(said.contains("not keying RTTY"), "{said:?}");
            s.run(100);
        }
        if next_press {
            s.engine.lock().unwrap().rtty_send_text("RYRY").unwrap();
            s.run(300);
            assert_eq!((keyed_at(&s, from).len(), screen(&s)), (1, None));
        } else {
            s.run(4_000);
            assert_eq!(screen(&s), None, "gone by itself");
        }
    }
}

/// ⛔ The mark and the shift are never written to a keyed radio, whatever asks for them: they wait
/// for the unkey.
#[test]
fn no_mark_or_shift_is_written_to_a_keyed_radio() {
    let mut s = scene("rtty");
    start(&mut s, Kind::Continuous);
    let had = s.log().len();
    let tones = crate::flex::RttyTones {
        mark: 1275,
        shift: 850,
        low: 1275.0,
        dial_hz: 14_085_000,
    };
    let ask = |s: &FlexScene| {
        let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
        let d = d.expect("the client");
        d.set_rtty_tones(Some(tones), false);
        d.sync_tx_routing(false, false);
        // …and with the mode set again, which writes both whatever the radio last reported.
        let mut rig = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
        let _ = rig.set_mode("RTTY", 0);
        d.sync_tx_routing(false, false);
    };
    let written = |s: &FlexScene| -> Vec<String> {
        s.log()[had..]
            .iter()
            .filter_map(|(_, e)| match e {
                SimEvent::Command { text, .. } if text.contains("rtty_") => Some(text.clone()),
                _ => None,
            })
            .collect()
    };
    ask(&s);
    assert_eq!(unkeys(&s), 0, "premise: still keyed");
    assert!(written(&s).is_empty(), "{:?}", written(&s));
    // Control: the same ask after the unkey writes both.
    assert!(s.rig.ptt(false).is_ok());
    let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
    let session = d.expect("the client").session();
    assert!(session.wait_until(Duration::from_secs(2), |s| !s.keyed));
    ask(&s);
    let w = written(&s);
    assert!(
        w.iter().any(|c| c.ends_with("rtty_mark=1275"))
            && w.iter().any(|c| c.ends_with("rtty_shift=850")),
        "{w:?}"
    );
}

/// ⭐ Nor does a key Stop TX overtook between the loop's look at it and the key itself: the loop
/// builds an over's audio in between.
#[test]
fn a_stop_since_the_loop_looked_keeps_the_key_off_the_air() {
    use tempo_net::flex::{admission::Refusal, encode::StartKind};
    let mut s = ready(rtty_scene(whole_radio(), "rtty", 2125), "rtty");
    let stop = s.engine.lock().unwrap().stop_tx_handle();
    for pressed in [true, false] {
        at_rest(&mut s, 14.080);
        let from = Instant::now();
        let client = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
        let client = client.expect("the client");
        client.set_stop_seen(Some((stop.clone(), stop.presses())));
        if pressed {
            stop.press();
        }
        // The radio's own carrier is switched off here: a tune no Stop overtook is refused for
        // that, by the session itself.
        let tune = client.tune_on(1_000).expect_err("switched off").unwrap();
        let switched_off = tune == Refusal::NoReadback(StartKind::Tune);
        assert_eq!(switched_off, !pressed, "{tune:?}");
        assert_eq!(s.rig.key_awaiting_answer(false).is_ok(), !pressed);
        s.run(300);
        let sent = sent_since(&s, from);
        assert_eq!(sent.contains(&"xmit 1".to_string()), !pressed, "{sent:?}");
    }
}
