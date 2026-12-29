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

/// Whether a dial or mode ordered so far is still to be reported, `late` after its order.
fn report_on_its_way(s: &FlexScene, late: u64) -> bool {
    let ordered = |e: &SimEvent| matches!(e, SimEvent::Command { text, .. } if text.starts_with("slice tune 0 ") || text == "slice set 0 mode=USB");
    let report = |e: &SimEvent| matches!(e, SimEvent::Sent { line, .. } if line.contains("|slice 0 RF_frequency=") || line.ends_with("|slice 0 mode=USB"));
    let log = s.log();
    let last = log.iter().rfind(|(_, e)| ordered(e)).map(|(t, _)| *t);
    last.is_some_and(|last| {
        let due = last + Duration::from_millis(late);
        !log.iter().any(|(t, e)| *t >= due && report(e))
    })
}

/// Back in RTTY with the radio reporting it, on the other dial than `mhz`, and every report of an
/// earlier order in, so that the key waits for one report. Orders that cross their reports are
/// [`a_key_does_not_go_out_on_the_report_of_an_earlier_dial`]'s.
fn at_rest(s: &mut FlexScene, mhz: f64, late: u64) {
    let other = if mhz == 14.085 { 14.080 } else { 14.085 };
    {
        let mut e = s.engine.lock().unwrap();
        e.set_operating_mode("rtty", false);
        e.set_frequency(other, "20m", "RTTY");
    }
    // …and the last over let go of: until then the client refuses every key, as on any section.
    let rests = |s: &FlexScene| {
        let d = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
        let snap = d.expect("the client").session().snapshot();
        let idle = tempo_net::flex::admission::transmitter_idle(&snap.model).is_ok();
        slice(s) == ("RTTY".into(), 2125.0, other)
            && !snap.keyed
            && idle
            && !report_on_its_way(s, late)
    };
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        run_until(s, "at rest in RTTY", rests);
        s.run(100);
        // The loop can have written the dial once more since: then that report is waited for too.
        if rests(s) {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "never at rest in RTTY for 100 ms"
        );
    }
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

/// How long Nexus may hold a key back for the radio's report. ⛔ The test's own number, never read from
/// Nexus: a limit that moved with Nexus's would pass a key two seconds after the press.
const HELD_BACK_AT_MOST: Duration = Duration::from_millis(300);

/// What the radio's report left Nexus to do with a key.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Due {
    /// The report was in before Nexus gave up its wait: the key goes out.
    Key,
    /// Nexus gave up its wait, and the report was not in: the key is refused.
    Refusal,
    /// One pass of the loop took as long as the whole wait, the report came in during the pass that
    /// gave up, or neither came: this press tells nothing.
    Untold,
}

/// Runs the loop for `ms` after a press, as [`FlexScene::run`] does, and tells what was due by what
/// the client had been told at each pass, not by the time the report was meant to take.
///
/// ⛔ When Nexus began its wait and whether it still waits are read from the loop, so that a slow pass
/// is told from a wrong wait; how long it may last is not: a wait given up early, and one still going
/// on past [`HELD_BACK_AT_MOST`], are reds here.
fn run_and_judge(s: &mut FlexScene, what: Press, mhz: f64, pressed: Instant, ms: u64) -> Due {
    let wait = HELD_BACK_AT_MOST;
    // Nexus's wait starts between the press and the end of the first pass.
    let mut started = None;
    let mut due = None;
    let end = pressed + Duration::from_millis(ms);
    while Instant::now() < end {
        let (began, was_in) = (Instant::now(), reported(s, what, mhz));
        s.step(now_unix_ms());
        let ended = Instant::now();
        if due.is_none() {
            let since = s.state.rtty_wait.as_ref().map(|w| w.since);
            if ended - began >= wait {
                due = Some(Due::Untold);
            } else if was_in {
                due = Some(Due::Key);
            } else if let (Some(since), false) = (since, s.state.rtty_key_waits) {
                assert!(
                    ended - since >= wait,
                    "{what:?}: the wait for the report given up after {:?}",
                    ended - since
                );
                let came = reported(s, what, mhz);
                due = Some(if came { Due::Untold } else { Due::Refusal });
            } else if !reported(s, what, mhz) {
                let since = started.unwrap_or(ended);
                assert!(
                    began < since + wait,
                    "{what:?}: still waiting for the report {:?} on",
                    began - since
                );
            }
        }
        started.get_or_insert(ended);
        std::thread::sleep(Duration::from_millis(20));
    }
    due.unwrap_or(Due::Untold)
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

/// A press nothing ends, judged by what was due. One that tells nothing ([`Due::Untold`]) is made
/// again: a PC that held the loop once does so by chance, a loop held that long at every press is a red.
fn press_until_told(s: &mut FlexScene, what: Press, mhz: f64, late: u64, ms: u64) {
    for _ in 0..5 {
        at_rest(s, mhz, late);
        let from = Instant::now();
        press(s, what, mhz);
        let due = run_and_judge(s, what, mhz, from, ms);
        if due == Due::Key {
            press_again_if_the_mic_was_not_back(s, what);
        }
        judge(s, what, mhz, late, from, due);
        s.engine.lock().unwrap().halt_tx();
        s.run(300);
        if due != Due::Untold {
            return;
        }
    }
    panic!("{what:?}, {late} ms late: none of 5 presses told anything, a pass of the loop took the wait");
}

/// A press nothing ended keys once, after the report it waited for, or not at all where the wait ran
/// out ([`Due`]).
fn judge(s: &FlexScene, what: Press, mhz: f64, late: u64, from: Instant, due: Due) {
    let report = reported_at(s, what, mhz, from);
    let keys = keyed_at(s, from);
    let told = format!(
        "{what:?}, {late} ms late, {due:?}: the report {:?} and the keys {:?} after the press \
         (PTT taken {}, refused {}, said {:?}): {:?}",
        report.map(|r| r - from),
        keys.iter().map(|k| *k - from).collect::<Vec<_>>(),
        s.state.manual_ptt_applied,
        s.state.manual_ptt_refused,
        s.engine.lock().unwrap().snapshot().radio.audio_error,
        sent_since(s, from)
    );
    assert!(
        keys.iter().all(|k| report.is_some_and(|r| r <= *k)),
        "keyed before the report: {told}"
    );
    match due {
        Due::Key => assert_eq!(keys.len(), 1, "{told}"),
        Due::Refusal => assert_eq!(keys.len(), 0, "{told}"),
        Due::Untold => assert!(keys.len() <= 1, "{told}"),
    }
}

/// ⭐ A Stop 0 to 400 ms after the press, in steps of 20 ms, with the radio's report `late`: a Stop
/// that came before the report the key waits for is never followed by that key. (One that comes
/// after it can still cross a key already on its way, as on every radio.)
fn stop_against_a_waiting_key(what: Press) {
    let scenes = [15u64, 150, 280, 600].map(|late| {
        std::thread::spawn(move || {
            let mut s = ready(rtty_scene(late_radio(late), "rtty", 2125), "rtty");
            for n in 0..=20u64 {
                let mhz = if n % 2 == 0 { 14.080 } else { 14.085 };
                at_rest(&mut s, mhz, late);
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
                // Ahead of every other check, so that no other red can hide it.
                for key in keyed_at(&s, from) {
                    assert!(
                        key <= stopped || report.is_some_and(|r| r <= stopped),
                        "{what:?}, report {late} ms late, Stop at {}: keyed {:?} after it, the \
                         report {:?} after the press",
                        n * 20,
                        key - stopped,
                        report.map(|r| r - from)
                    );
                }
                let e = s.engine.lock().unwrap();
                assert!(!e.tx_enabled(), "premise: stopped");
                if stopped - from < Duration::from_millis(280) {
                    let said = e.snapshot().radio.audio_error;
                    assert_eq!(said, None, "a Stop is no fault of the radio's");
                }
                drop(e);
            }
            // Without a Stop the key goes out once the radio has reported, or says why not.
            for mhz in [14.080, 14.085, 14.080, 14.085] {
                press_until_told(&mut s, what, mhz, late, late + 600);
            }
        })
    });
    for scene in scenes {
        scene.join().expect("the scene runs");
    }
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
                if how == "nothing" {
                    press_until_told(&mut s, what, 14.080, 150, 1_580);
                    continue;
                }
                let mut presses = 0;
                let from = loop {
                    at_rest(&mut s, 14.080, 150);
                    let from = Instant::now();
                    press(&s, what, 14.080);
                    // The loop has seen the press, and its key waits.
                    s.run(60);
                    // TX off leaves a Tune on the air alone, so it has to meet one whose key still
                    // waits. On a slow pass the report, and the key with it, came first: once more.
                    if how != "TX off" || !s.state.tuning_keyed {
                        break from;
                    }
                    presses += 1;
                    assert!(
                        presses < 5,
                        "{what:?}, {how}: the key was out first {presses} times"
                    );
                    s.engine.lock().unwrap().halt_tx();
                    s.run(300);
                };
                end(&mut s.engine.lock().unwrap(), what);
                let mut ended = Instant::now();
                s.run(20);
                if how == A_NEW_LINK {
                    replace_the_link(&mut s);
                    ended = Instant::now();
                }
                s.run(1_500);
                // By the order of the log: on a slow pass the report can come before the end does,
                // and the key with it. Then the end takes that key back.
                let report = reported_at(&s, what, 14.080, from);
                for key in keyed_at(&s, from) {
                    let told = format!(
                        "{what:?}, {how}: the report {:?}, the end {:?} and the key {:?} after the \
                         press",
                        report.map(|r| r - from),
                        ended - from,
                        key - from
                    );
                    assert!(report.is_some_and(|r| r <= ended.min(key)), "{told}");
                    let unkey = |(t, e): &(Instant, SimEvent)| *t >= key && command(e, "xmit 0");
                    assert!(s.log().iter().any(unkey), "never taken back: {told}");
                }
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

/// [`whole_radio`], which reports 14.080 only once [`hand`] asks for it.
fn radio_that_reports_when_told() -> SimSession {
    let mut s = whole_radio();
    let to = Pattern::Exact("slice tune 0 14.080000".into());
    let (_, tune) = s.rules.iter_mut().find(|(p, _)| *p == to).unwrap();
    let report = std::mem::take(&mut tune[0].items);
    let now = Pattern::Exact(format!("slice set 0 audio_level={REPORT}"));
    let answer = Rule {
        code: "0".to_string(),
        message: String::new(),
        items: report,
    };
    s.rules.push((now, vec![answer]));
    s
}

/// The level that stands for the report, beside [`HANDS`].
const REPORT: u8 = 39;

/// The reason a press was refused can be read, though the radio reports what was wanted a moment
/// later: it stays some seconds, or until the next press, and then goes by itself.
/// (The report is held back until the refusal is on the screen, so no slow pass can let it in first.)
#[test]
fn the_reason_for_a_refused_press_can_be_read() {
    for next_press in [false, true] {
        let mut s = ready(
            rtty_scene(radio_that_reports_when_told(), "rtty", 2125),
            "rtty",
        );
        at_rest(&mut s, 14.080, 0);
        let from = Instant::now();
        press(&s, Press::Over, 14.080);
        // The passes of 900 ms.
        for _ in 0..45 {
            if screen(&s).is_none() {
                s.run(1);
            }
        }
        assert!(!reported(&s, Press::Over, 14.080), "premise");
        assert!(screen(&s).is_some(), "no reason given");
        hand(&s, REPORT);
        run_until(&mut s, "the report", |s| reported(s, Press::Over, 14.080));
        assert!(keyed_at(&s, from).is_empty(), "refused");
        loop {
            let said = screen(&s).unwrap_or_default();
            if from.elapsed() >= Duration::from_millis(3_000) {
                break;
            }
            assert!(said.contains("not keying RTTY"), "{said:?}");
            s.run(100);
        }
        assert!(keyed_at(&s, from).is_empty(), "refused for good");
        if next_press {
            s.engine.lock().unwrap().rtty_send_text("RYRY").unwrap();
            // The passes of 300 ms.
            for _ in 0..15 {
                s.run(1);
            }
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
        at_rest(&mut s, 14.080, 0);
        let from = Instant::now();
        let client = s.state.rigctld_proc.as_ref().and_then(CatDaemon::flex);
        let client = client.expect("the client");
        client.set_stop_tx(stop.clone());
        if pressed {
            s.engine.lock().unwrap().halt_tx();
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

/// ⛔ A REPORT OF AN EARLIER ORDER DOES NOT ANSWER FOR THE LAST ONE. The dial goes away and back, or
/// back and forth, and RTTY is keyed at once, with the radio's reports of all of it still on their
/// way: what it last reported is already the dial wanted. Keyed on that, the over is cut short when
/// the other dial's report comes in. So the key waits for the last order's own report.
#[test]
fn a_key_does_not_go_out_on_the_report_of_an_earlier_dial() {
    let scenes = [40u64, 150, 250, 600].map(|late| {
        std::thread::spawn(move || {
            let mut s = ready(rtty_scene(late_radio(late), "rtty", 2125), "rtty");
            let scenes = [
                (Press::Over, &[14.090][..]),
                (Press::Tune, &[14.090]),
                (Press::Over, &[14.080, 14.085]),
            ];
            // A pass of the loop as long as the whole wait refuses a key: that press is made again.
            let (mut n, mut tries) = (0, 0);
            while let Some((what, hops)) = scenes.get(n) {
                // At rest on 14.085, every report in.
                at_rest(&mut s, 14.080, late);
                let from = Instant::now();
                for mhz in *hops {
                    s.engine.lock().unwrap().set_frequency(*mhz, "20m", "RTTY");
                    let order = format!("slice tune 0 {mhz:.6}");
                    run_until(&mut s, "the order", |s| {
                        sent_since(s, from).contains(&order)
                    });
                }
                let mhz = if hops.len() == 1 { 14.085 } else { 14.080 };
                let pressed = Instant::now();
                press(&s, *what, mhz);
                s.run(late + 700);
                let told = format!("{what:?}, {late} ms late, {hops:?}");
                let keys = keyed_at(&s, from);
                let order = format!("slice tune 0 {mhz:.6}");
                let log = s.log();
                let ordered = log.iter().rfind(|(_, e)| command(e, &order));
                let ordered = ordered.expect("the last order").0;
                assert!(
                    ordered >= pressed,
                    "premise: ordered with the press: {told}"
                );
                // Its own report comes `late` after it, and not before.
                let early = keys
                    .iter()
                    .filter(|k| **k < ordered + Duration::from_millis(late));
                assert_eq!(early.count(), 0, "{told}: keyed on an older report");
                tries += 1;
                if late > 150 || keys.len() == 1 {
                    (n, tries) = (n + 1, 0);
                }
                assert!(tries < 3, "{told}: no key: {:?}", sent_since(&s, from));
                let cut = |(t, e): &(Instant, SimEvent)| *t >= from && command(e, "xmit 0");
                assert!(!log.iter().any(cut), "{told}: the over was cut short");
                s.engine.lock().unwrap().halt_tx();
                s.run(300);
            }
        })
    });
    let red: Vec<_> = scenes.into_iter().filter_map(|s| s.join().err()).collect();
    assert!(red.is_empty(), "{} of 4 delays", red.len());
}

/// …and a radio that reports once for a dial that went away and came back holds no key for good.
#[test]
fn a_radio_that_leaves_a_report_out_still_keys_soon_after() {
    let mut radio = late_radio(150);
    for (p, rules) in &mut radio.rules {
        if *p == Pattern::Exact("slice tune 0 14.090000".into()) {
            rules[0].items.clear();
        }
    }
    let mut s = ready(rtty_scene(radio, "rtty", 2125), "rtty");
    at_rest(&mut s, 14.080, 150);
    let from = Instant::now();
    s.engine
        .lock()
        .unwrap()
        .set_frequency(14.090, "20m", "RTTY");
    run_until(&mut s, "the order", |s| {
        sent_since(s, from).contains(&"slice tune 0 14.090000".to_string())
    });
    s.engine
        .lock()
        .unwrap()
        .set_frequency(14.085, "20m", "RTTY");
    s.run(2_300);
    press(&s, Press::Over, 14.085);
    s.run(600);
    assert_eq!(keyed_at(&s, from).len(), 1, "{:?}", sent_since(&s, from));
}
