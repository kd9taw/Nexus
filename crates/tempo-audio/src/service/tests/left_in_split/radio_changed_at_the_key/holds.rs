//! ⛔ EVERY HOLD THAT CAN KEEP A KEY WAITING, not only the change of radio itself: a press keys once the
//! hold is over, or it is dropped after [`KEY_WAIT_MAX`] and said. Never a wait with no limit and no
//! word, never a press lost with no word.
use super::*;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

/// [`Bench::press`], for one the engine may refuse to the operator's face (JTTY, on a dial it judges in
/// the middle of a change). `false`: refused so.
fn pressed(road: Road, engine: &Arc<Mutex<Engine>>) -> bool {
    if road == Jtty {
        engine.lock().unwrap().set_tx_enabled(true);
        return jtty_tx::send_text(engine, "CQ CQ DE W9XYZ", "").is_ok();
    }
    Bench::press(road, engine);
    true
}

fn slots(road: Road) -> bool {
    [Ft, Js8].contains(&road)
}

impl Bench {
    /// Nexus's split on, 5 kHz up, and in the radio.
    pub(super) fn split_on(&mut self) {
        let mut e = self.s.engine.lock().unwrap();
        let up = e.settings().dial_mhz + 0.005;
        e.request_operator_split(Some(up)).expect("allowed");
        drop(e);
        self.run(1_000.0);
        assert!(self.s.a.lock().unwrap().split, "premise");
    }

    fn polls_at(&mut self, at: f64) {
        self.s.state.last_rig_poll = at;
        self.s.state.last_freq_poll = at;
        self.s.state.last_smeter_poll = at;
        self.s.state.last_ptt_poll = at;
    }

    fn tx_on(&self) -> bool {
        self.s.engine.lock().unwrap().tx_enabled()
    }

    /// Dropped after the limit: nothing stands, TX is off and the screen says so.
    pub(super) fn dropped_and_said(&self) -> Result<(), String> {
        if self.asked() || self.tx_on() || !self.says("Not sent: ") {
            return Err(format!(
                "not dropped and said: stands {}, TX on {}, {:?}",
                self.asked(),
                self.tx_on(),
                self.line()
            ));
        }
        Ok(())
    }
}

/// ⛔ The radio left is in Nexus's split. The change writes split off to the new one, whose dial is then
/// to be read before any key: what is pressed inside that very pass, at any line of it, keys the new
/// radio. A CW message stood for good, as its own standing kept that read from going out, and
/// continuous RTTY and PSK and JTTY were lost, all with no word.
#[test]
fn a_press_in_the_change_from_a_radio_in_split_keys_the_new_one() {
    on_every_waiting_road(|road| {
        let mut taken = 0;
        for nth in (0..8).step_by(if slots(road) { 4 } else { 1 }) {
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            b.split_on();
            let (new, to) = (b.s.b.clone(), b.s.b_id);
            let at = Arc::new(Mutex::new(None));
            {
                let (e, at, n) = (b.s.engine.clone(), at.clone(), AtomicUsize::new(0));
                new.lock().unwrap().at_each_line = Some(Arc::new(move |line: &str| {
                    let done = at.lock().unwrap().is_some();
                    // The loop may hold the engine while it waits for this very answer.
                    if !done && n.fetch_add(1, SeqCst) >= nth && e.try_lock().is_ok() {
                        *at.lock().unwrap() = Some((line.to_string(), pressed(road, &e)));
                    }
                }));
            }
            b.s.engine.lock().unwrap().set_active_radio(to);
            for _ in 0..50 {
                b.tick();
                if at.lock().unwrap().is_some() {
                    break;
                }
            }
            let at = at.lock().unwrap().clone().expect("premise: pressed");
            if !at.1 {
                continue;
            }
            taken += 1;
            if !b.keys_within(&new) {
                return Err(format!(
                    "line {nth}, {at:?}: never keyed, stands {}, {:?}",
                    b.asked(),
                    b.line()
                ));
            }
            let split = new.lock().unwrap().split;
            if split || !Bench::keys(&b.s.a).is_empty() {
                return Err(format!("line {nth}: in split {split}, or the radio left"));
            }
        }
        if taken < 2 {
            return Err(format!("premise: {taken} taken"));
        }
        Ok(())
    });
}

/// ⛔ The same with ONE radio and no change at all: split turned off and the press made in the same
/// moment. It keys, out of split.
#[test]
fn a_press_in_the_moment_split_goes_off_keys_the_radio() {
    on_every_road(|road| {
        let mut b = Bench::new(road, true);
        b.on_the_tests_clock();
        b.split_on();
        b.s.split(None);
        Bench::press(road, &b.s.engine);
        let a = b.s.a.clone();
        let keyed = b.keys_within(&a);
        let programs = [TciOver, VoiceMemory].contains(&road);
        if !keyed && !(ENDED.contains(&road) && (programs || !b.told().is_empty())) {
            return Err(format!("stands {}, {:?}", b.asked(), b.told()));
        }
        if keyed && a.lock().unwrap().split {
            return Err("keyed in split".into());
        }
        Ok(())
    });
}

/// ⛔ The dial cannot be read after a split change: what waits for that read is dropped after ten
/// seconds and said, and does not go out when the radio reads again. FT8, FT4 and JS8 stay armed.
#[test]
fn what_waits_for_the_dial_after_a_split_change_is_dropped_after_ten_seconds() {
    on_every_waiting_road(|road| {
        for secs in [4.0, 60.0] {
            let row = format!("{secs} s");
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            b.split_on();
            let a = b.s.a.clone();
            // Answered, but with no dial in it.
            a.lock().unwrap().says = vec![("f", "RPRT -9\n")];
            b.s.split(None);
            Bench::press(road, &b.s.engine);
            b.run(1_500.0);
            if b.line().is_none() {
                return Err(format!("{row}: nothing said"));
            }
            b.run((secs - 1.5) * 1000.0);
            if !Bench::keys(&a).is_empty() {
                return Err(format!("{row}: keyed on a dial nobody read"));
            }
            let late = secs > 10.0;
            if late && slots(road) {
                if !b.tx_on() {
                    return Err(format!("{row}: disarmed, {:?}", b.line()));
                }
                continue;
            }
            if late {
                b.dropped_and_said().map_err(|e| format!("{row}: {e}"))?;
            }
            a.lock().unwrap().says.clear();
            // Longer than the breaker's own wait before it looks at the radio again.
            b.run(if late { 40_000.0 } else { 3_000.0 });
            if !late {
                // The link may have been marked down meanwhile: keyed, or dropped and said.
                if Bench::keys(&a).is_empty() && !b.keys_within(&a) {
                    b.run(12_000.0);
                    b.dropped_and_said().map_err(|e| format!("{row}: {e}"))?;
                }
                continue;
            }
            if !Bench::keys(&a).is_empty() {
                return Err(format!("{row}: keyed late"));
            }
            Bench::press(road, &b.s.engine);
            if !b.keys_within(&a) {
                return Err(format!("{row}: a new press, {:?}", b.line()));
            }
        }
        Ok(())
    });
}

/// ⛔ The radio left is slow to let go of its key, and the new one is on the air at its own microphone,
/// on another frequency than Nexus shows: nothing is keyed until it has stopped, and what was pressed
/// for it, with the change or once it is in hand, waits no longer than the change itself may take.
#[test]
fn what_waits_for_a_new_radio_on_its_own_microphone_is_dropped_after_ten_seconds() {
    on_every_waiting_road(|road| {
        if slots(road) || road == Sstv {
            // Armed, as with no change of radio; a second picture is refused at the press.
            return Ok(());
        }
        for (secs, later) in [(4.0, false), (60.0, false), (60.0, true)] {
            let row = format!("{secs} s, pressed later {later}");
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            let (a, new, to) = (b.s.a.clone(), b.s.b.clone(), b.s.b_id);
            Bench::press(road, &b.s.engine);
            if !b.keys_within(&a) {
                return Err(format!("{row}: premise"));
            }
            if !a.lock().unwrap().keyed {
                return Ok(()); // the radio's own keyer: no unkey to refuse
            }
            a.lock().unwrap().refuses_unkey = true;
            b.run(200.0);
            {
                let mut r = new.lock().unwrap();
                r.mic = true;
                r.vfo_a += 3_000;
            }
            b.s.engine.lock().unwrap().set_active_radio(to);
            if !later {
                Bench::press(road, &b.s.engine);
            }
            b.run(1_500.0); // long enough for its answer to be read: it is still on the air
            a.lock().unwrap().refuses_unkey = false;
            b.run(500.0);
            if later {
                b.run(3_000.0);
                Bench::press(road, &b.s.engine);
            }
            b.audio_comes();
            b.run(1_000.0);
            if b.line().is_none() || !b.asked() {
                return Err(format!("{row}: stands {}, {:?}", b.asked(), b.line()));
            }
            b.run((secs - 1.5) * 1000.0);
            let late = secs > 10.0;
            if late {
                b.dropped_and_said().map_err(|e| format!("{row}: {e}"))?;
            }
            if !Bench::keys(&new).is_empty() {
                return Err(format!("{row}: keyed on top of its microphone"));
            }
            new.lock().unwrap().mic = false;
            if b.keys_within(&new) == late {
                return Err(format!("{row}: keyed {}, {:?}", !late, b.line()));
            }
        }
        Ok(())
    });
}

/// ⛔ There and back while the radio does not let go of its key: it is the one in use again, still on
/// the air by its own word, and what is pressed then waits no longer than after any other change.
#[test]
fn a_press_after_going_back_to_a_radio_that_holds_its_key_is_dropped_after_ten_seconds() {
    let waited = [AtomicUsize::new(0), AtomicUsize::new(0)];
    on_every_waiting_road(|road| {
        if slots(road) || road == Sstv {
            return Ok(()); // armed as ever; a second picture is refused at the press
        }
        for away in [4_000.0, 0.0] {
            let row = format!("away {away} ms");
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            let (a, to) = (b.s.a.clone(), b.s.b_id);
            Bench::press(road, &b.s.engine);
            if !b.keys_within(&a) {
                return Err(format!("{row}: premise"));
            }
            if !a.lock().unwrap().keyed {
                return Ok(()); // the radio's own keyer: no unkey to refuse
            }
            a.lock().unwrap().refuses_unkey = true;
            b.run(200.0);
            b.s.engine.lock().unwrap().set_active_radio(to);
            b.run(away);
            {
                // By saved settings put back, on another frequency than it is on.
                let mut e = b.s.engine.lock().unwrap();
                let mut saved = e.settings().clone();
                saved.active_radio = 0;
                saved.sync_flat_from_active();
                saved.dial_mhz += 0.003;
                e.apply_restored_settings(saved);
            }
            Bench::press(road, &b.s.engine);
            let keys = Bench::keys(&a).len();
            b.run(8_000.0);
            if Bench::keys(&a).len() != keys {
                continue; // it went out at once, on the radio in use
            }
            if away == 0.0 && [Ptt, Broker, Tune].contains(&road) {
                continue; // let go of and held again inside one pass: still on the air, as asked
            }
            waited[usize::from(away > 0.0)].fetch_add(1, SeqCst);
            b.audio_comes();
            b.run(4_000.0);
            b.dropped_and_said().map_err(|e| format!("{row}: {e}"))?;
            a.lock().unwrap().refuses_unkey = false;
            b.run(6_000.0);
            if Bench::keys(&a).len() != keys {
                return Err(format!("{row}: keyed late"));
            }
        }
        Ok(())
    });
    for (row, n) in waited.iter().enumerate() {
        assert!(n.load(SeqCst) > 0, "premise, row {row}: none waited");
    }
}

/// ⛔ Changed again, and back, before the sound card was opened for the new radio: it opens for a radio
/// already in hand, and what was pressed since the last change is not dropped with it.
#[test]
fn a_press_after_a_change_and_back_outlives_the_sound_card_opened_for_it() {
    on_every_waiting_road(|road| {
        let mut b = Bench::new(road, true);
        let (new, to) = (b.s.b.clone(), b.s.b_id);
        let engine = b.s.engine.clone();
        let away = Arc::new(AtomicUsize::new(0));
        {
            let (engine, away) = (engine.clone(), away.clone());
            let act = move || {
                engine.lock().unwrap().set_active_radio(0);
                away.fetch_add(1, SeqCst);
            };
            new.lock().unwrap().before_answer = Some(("", Box::new(act)));
        }
        engine.lock().unwrap().set_active_radio(to);
        for _ in 0..20 {
            b.tick();
            if away.load(SeqCst) > 0 {
                break;
            }
        }
        if away.load(SeqCst) == 0 {
            return Err("premise: the new radio was not asked".into());
        }
        if b.s.state.handed_over != Some(to) {
            return Err("premise: it is in hand".into());
        }
        engine.lock().unwrap().set_active_radio(to);
        Bench::press(road, &engine);
        if !b.keys_within(&new) {
            return Err(format!("lost, {:?}", b.told()));
        }
        Ok(())
    });
}

/// ⛔ Test CAT has the radio's port, with a change of radio in it or none: what is pressed meanwhile is
/// dropped at once and said, and does not go out when the port is back. A new press does.
#[test]
fn a_press_while_the_cat_test_has_the_port_is_dropped_and_said() {
    on_every_waiting_road(|road| {
        if slots(road) {
            return Ok(()); // armed, as ever
        }
        for (changed, before) in [(false, false), (true, false), (false, true)] {
            let row = format!("radio changed {changed}, pressed before the test {before}");
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            let (radio, addr, to) = if changed {
                b.s.pool.lock().unwrap().clear();
                let vfo_a = b.s.b.lock().unwrap().vfo_a;
                let (addr, _, new) = serve(Radio {
                    vfo_a,
                    ..Radio::default()
                });
                (new, addr, b.s.b_id)
            } else {
                (b.s.a.clone(), b.s.a_addr.clone(), 0)
            };
            if before {
                Bench::press(road, &b.s.engine);
            }
            b.s.engine.lock().unwrap().hold_cat_port();
            b.run(100.0);
            assert!(b.s.state.cat_hold_active, "premise");
            if changed {
                b.s.engine.lock().unwrap().set_active_radio(to);
            }
            if !before {
                Bench::press(road, &b.s.engine);
            }
            b.run(60.0);
            b.audio_comes();
            if b.asked() || !b.says("Not sent: Nexus was testing the CAT link") {
                return Err(format!("{row}: stands {}, {:?}", b.asked(), b.line()));
            }
            b.s.engine.lock().unwrap().release_cat_port();
            for _ in 0..300 {
                b.s.backend.queue_capture(vec![0.01; 960]);
                b.s.tick_opening(Some(&addr));
            }
            let keys = Bench::keys(&radio);
            if !keys.is_empty() {
                return Err(format!("{row}: keyed after the test, {keys:?}"));
            }
            Bench::press(road, &b.s.engine);
            for _ in 0..300 {
                b.s.tick_opening(Some(&addr));
            }
            if Bench::keys(&radio).is_empty() || b.says("Not sent") {
                return Err(format!("{row}: a new press, {:?}", b.line()));
            }
        }
        Ok(())
    });
}

/// ⛔ One wait, not two: a change held up for a while, and then a new radio that answers nothing, keep a
/// press no longer than ten seconds between them. And a radio silent for its own ten seconds after a
/// quick change has its reason on screen. Neither goes out when the radio answers again.
#[test]
fn a_silent_radio_after_a_slow_change_is_the_same_wait() {
    on_every_waiting_road(|road| {
        if slots(road) {
            return Ok(()); // a slot over is not held by a silence of its radio
        }
        for held in [9_960.0, 100.0] {
            let row = format!("change held {held} ms");
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            let (new, to, pool) = (b.s.b.clone(), b.s.b_id, b.s.pool.clone());
            let busy = pool.lock().unwrap();
            b.s.engine.lock().unwrap().set_active_radio(to);
            Bench::press(road, &b.s.engine);
            b.run(held);
            if !b.asked() {
                return Err(format!("{row}: premise, {:?}", b.line()));
            }
            new.lock().unwrap().dead = true;
            drop(busy);
            // Each pass waits out the silence for real: the radio's own limit runs on that clock.
            let from = Instant::now();
            let (within, words) = if held > 5_000.0 {
                (KEY_WAIT_MAX.as_secs() - 2, "Not sent: the change to")
            } else {
                (KEY_WAIT_MAX.as_secs() + 8, "didn't confirm PTT")
            };
            while b.asked() && from.elapsed() < Duration::from_secs(within) {
                b.s.backend.queue_capture(vec![0.01; 960]); // the sound card delivers
                b.tick();
                if held < 5_000.0 && from.elapsed().as_secs() == 5 && b.asked() {
                    // The change is over, and its line with it: the radio's silence has its own.
                    if !b.says(words) {
                        return Err(format!("{row}: waits, said {:?}", b.line()));
                    }
                }
            }
            if b.asked() {
                return Err(format!("{row}: stands after {:?}", from.elapsed()));
            }
            b.audio_comes();
            if !b.says(words) {
                return Err(format!("{row}: dropped, said {:?}", b.line()));
            }
            new.lock().unwrap().dead = false;
            b.run(6_000.0);
            if !Bench::keys(&new).is_empty() {
                return Err(format!("{row}: keyed late"));
            }
        }
        Ok(())
    });
}

/// ⛔ …also where the sound card opened for the new radio has the line all that time: what a silent
/// radio had dropped is said once the sound comes.
#[test]
fn a_press_a_silent_radio_drops_under_the_sound_cards_line_is_said() {
    on_every_waiting_road(|road| {
        if slots(road) {
            return Ok(()); // a slot over is not held by a silence of its radio
        }
        let mut b = Bench::new(road, true);
        b.on_the_tests_clock();
        let (new, to, pool) = (b.s.b.clone(), b.s.b_id, b.s.pool.clone());
        let busy = pool.lock().unwrap();
        b.s.engine.lock().unwrap().set_active_radio(to);
        Bench::press(road, &b.s.engine);
        b.run(100.0);
        new.lock().unwrap().dead = true;
        drop(busy);
        let from = Instant::now();
        while b.asked() && from.elapsed() < Duration::from_secs(20) {
            b.tick(); // …and no sound
        }
        if b.asked() || b.says("didn't confirm PTT") || !Bench::keys(&new).is_empty() {
            return Err(format!("premise: {:?}", b.line()));
        }
        b.audio_comes();
        b.run(200.0);
        if !b.says("didn't confirm PTT") {
            return Err(format!("dropped, said {:?}", b.line()));
        }
        Ok(())
    });
}

/// ⛔ Let go of, or stopped, while it waits for the dial read: it keys nothing when that comes.
#[test]
fn what_is_let_go_of_while_it_waits_for_the_dial_keys_nothing() {
    on_every_waiting_road(|road| {
        let mut b = Bench::new(road, true);
        b.on_the_tests_clock();
        b.split_on();
        let a = b.s.a.clone();
        a.lock().unwrap().says = vec![("f", "RPRT -9\n")];
        b.s.split(None);
        Bench::press(road, &b.s.engine);
        b.run(400.0);
        {
            let mut e = b.s.engine.lock().unwrap();
            match road {
                Ptt => e.set_ptt(false),
                Broker => drop(e.broker_ptt(false)),
                Tune => e.set_tune(false),
                RttyLatch => drop(e.set_rtty_latched(false)),
                PskLatch => drop(e.set_psk_latched(false)),
                _ => e.halt_tx(),
            }
        }
        a.lock().unwrap().says.clear();
        b.run(8_000.0);
        let keys = Bench::keys(&a);
        if !keys.is_empty() {
            return Err(format!("{keys:?}"));
        }
        Ok(())
    });
}

/// A press on `road` with `leaves` dial and mode writes left unanswered, the key's own among them, and
/// what `meanwhile` makes of the bench done, with a new press, as Nexus asks about it: the bench then,
/// and whether that press was taken. `None`: not asked.
pub(super) fn asked_again<F: FnOnce() + Send + 'static>(
    road: Road,
    leaves: u32,
    meanwhile: impl FnOnce(&Bench) -> F,
) -> Option<(Bench, bool)> {
    asked_again_on(Bench::new(road, true), road, leaves, meanwhile)
}

/// …on a bench made ready for it.
pub(super) fn asked_again_on<F: FnOnce() + Send + 'static>(
    mut b: Bench,
    road: Road,
    leaves: u32,
    meanwhile: impl FnOnce(&Bench) -> F,
) -> Option<(Bench, bool)> {
    let a = b.s.a.clone();
    let act = meanwhile(&b);
    let engine = b.s.engine.clone();
    b.s.state.rig_asserted = false; // the key asserts the mode ahead of itself
    b.polls_at(f64::MAX); // the loop's own reads stand down for that tick
    a.lock().unwrap().leaves_writes = leaves;
    let fired = Arc::new(Mutex::new(None));
    {
        let (engine, fired) = (engine.clone(), fired.clone());
        b.s.rig.asked_again_for_test = Some(Box::new(move || {
            act();
            *fired.lock().unwrap() = Some(pressed(road, &engine));
        }));
    }
    Bench::press(road, &engine);
    for _ in 0..100 {
        b.tick();
        if fired.lock().unwrap().is_some() {
            break;
        }
    }
    b.polls_at(0.0);
    let taken = *fired.lock().unwrap();
    taken.map(|taken| (b, taken))
}

/// ⛔ The radio leaves the command just ahead of a key unanswered, Nexus asks it for its dial before
/// the key goes, and the radio is changed while that answer is waited for, with a new press: the old
/// one goes nowhere, and the new one is not dropped with it.
#[test]
fn a_change_while_the_radio_is_asked_again_ahead_of_a_key_keeps_the_press_made_after_it() {
    let asked = AtomicUsize::new(0);
    on_every_waiting_road(|road| {
        if slots(road) || road == Sstv {
            // A slot over asks nothing ahead of its key; a second picture is refused at the press.
            return Ok(());
        }
        // The key itself asserts the mode, and the dial with a new one, on most roads after a try
        // as TX is armed.
        let (mut b, fired) = [2, 1, 3, 4]
            .into_iter()
            .find_map(|leaves| {
                asked_again(road, leaves, |b| {
                    let (engine, to) = (b.s.engine.clone(), b.s.b_id);
                    move || engine.lock().unwrap().set_active_radio(to)
                })
            })
            .ok_or("premise: never asked")?;
        let (a, new) = (b.s.a.clone(), b.s.b.clone());
        if !fired {
            return Err("premise: refused".into());
        }
        asked.fetch_add(1, SeqCst);
        // The radio refused nothing: no screen says so.
        let warned = {
            let e = b.s.engine.lock().unwrap();
            let screens = [
                e.cw_keyer_error(),
                e.rtty_state().keyer_error,
                e.psk_state().keyer_error,
                e.snapshot().radio.audio_error,
            ];
            screens.into_iter().flatten().find(|w| {
                ["accept PTT", "check your PTT"]
                    .iter()
                    .any(|s| w.contains(s))
            })
        };
        if let Some(warned) = warned {
            return Err(format!("a key kept back for the change warns: {warned}"));
        }
        if !b.keys_within(&new) {
            return Err(format!("lost, {:?}", b.told()));
        }
        if !Bench::keys(&a).is_empty() {
            return Err("the radio left was keyed".into());
        }
        Ok(())
    });
    assert_eq!(asked.load(SeqCst), 12, "premise");
}

/// …and what the log is told is the change, not that the operator let go: also with the radio left
/// silent for good.
#[test]
fn a_key_kept_back_for_a_change_of_radio_names_the_change() {
    for silent_for_good in [false, true] {
        let mut b = Bench::new(Voice, true);
        let (a, engine, to) = (b.s.a.clone(), b.s.engine.clone(), b.s.b_id);
        engine.lock().unwrap().set_tx_enabled(true);
        a.lock().unwrap().leaves_writes = 1;
        assert!(b.s.rig.set_freq(14_251_000).is_err(), "premise: unanswered");
        let change = engine.clone();
        b.s.rig.asked_again_for_test = Some(Box::new(move || {
            a.lock().unwrap().dead = silent_for_good;
            change.lock().unwrap().set_active_radio(to);
        }));
        let state = &mut b.s.state;
        let key = state.split_ready_for_key(&engine, &mut b.s.rig, "voice", KeyAsked::Voice);
        assert!(b.s.rig.asked_again_for_test.is_none(), "premise: asked");
        let key = key.expect_err("another radio is in use");
        assert!(key.radio_left() && !key.warns(), "{key:?}");
    }
}

/// ⛔ A split change that has not settled, with nothing else on screen to say why a key waits, is said
/// within the second; a radio that takes it at once never shows it.
#[test]
fn a_key_that_waits_for_a_split_change_is_said_where_nothing_else_is() {
    let mut b = Bench::new(Ptt, true);
    b.on_the_tests_clock();
    b.split_on();
    b.s.split(None);
    Bench::press(Ptt, &b.s.engine);
    let mut said_at = None;
    for k in 1..=100 {
        // The dial is not due to be read, nor by the fast read, which a missed one pauses.
        b.polls_at(f64::MAX);
        b.s.state.freq_misses = 1;
        b.tick();
        if said_at.is_none() && b.says("until the split change") {
            said_at = Some(k * 20);
        }
    }
    assert!(matches!(said_at, Some(900..=1_200)), "{said_at:?}");
}
