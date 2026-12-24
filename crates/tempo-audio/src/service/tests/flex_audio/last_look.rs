//! ⛔ No key goes to a Flex once Stop TX or TX Off has come, whatever the loop had decided: the last
//! look is made on the client's own thread, right before the key is written
//! ([`tempo_app::engine::StopTx::overtook`]).
//!
//! Each scene holds a stop where the operator's click stands while the loop is busy: counted, and
//! still waiting for the engine. The loop takes the over in that time, and nothing may key.

use super::*;

type Press = fn(&mut Engine);

/// What puts the radio on the air, on the wire since `from`.
fn starts(s: &FlexScene, from: Instant) -> Vec<String> {
    s.log()
        .into_iter()
        .filter(|(t, _)| *t >= from)
        .filter_map(|(_, e)| match e {
            SimEvent::Command { text, .. } => Some(text),
            _ => None,
        })
        .filter(|t| t == "xmit 1" || t == "transmit tune 1" || t.starts_with("cwx send"))
        .collect()
}

fn beta() -> tempo_net::flex::session::Config {
    let mut config = tempo_net::flex::session::Config::new(Station::new("Nexus").unwrap());
    config.beta = true;
    config
}

fn phone() -> FlexScene {
    let mut s = FlexScene::with_session(true, reports(&["USB"]));
    s.run(1_500);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_operating_mode("phone", false);
        e.set_frequency(14.250, "20m", "USB");
    }
    s.run(1_500);
    s
}

fn tuning() -> FlexScene {
    let radio = FlexScene::radio(SimSession::v4_gui_client(), vec![]);
    let mut s = FlexScene::on(radio, true, beta());
    s.run(3_000);
    s
}

fn cw() -> FlexScene {
    let mut s = cw_scene(vec![], beta());
    s.run(1_000);
    s
}

/// ⭐ A Stop TX or a TX Off still waiting for the engine keeps the operator's PTT, the radio's own
/// tune carrier and a CW word off the air, with nothing said of a refused key; and the press after
/// the stop goes out.
#[test]
fn a_stop_waiting_for_the_engine_keeps_every_key_off_and_the_next_press_goes_out() {
    let scenes: [(&str, FlexScene, Press); 3] = [
        ("PTT", phone(), |e| e.set_ptt(true)),
        ("Tune", tuning(), |e| {
            e.set_tune(true);
        }),
        ("CW", cw(), |e| e.send_cw("CQ TEST")),
    ];
    for (what, mut s, press) in scenes {
        let stop = s.engine.lock().unwrap().stop_tx_handle();
        for tx_off in [false, true] {
            let from = Instant::now();
            {
                let mut e = s.engine.lock().unwrap();
                e.set_tx_enabled(true);
                press(&mut e);
            }
            if tx_off {
                stop.press_tx_off();
            } else {
                stop.press();
            }
            s.run(200);
            let went_out = starts(&s, from);
            assert!(went_out.is_empty(), "{what}, {tx_off}: {went_out:?}");
            let said = s.engine.lock().unwrap().snapshot().radio;
            assert_eq!((cw_line(&s), said.audio_error), (None, None), "{what}");
            // The engine gets to it…
            {
                let mut e = s.engine.lock().unwrap();
                e.halt_tx();
                e.set_tx_enabled_by_operator(false);
            }
            s.run(300);
            assert!(starts(&s, from).is_empty(), "{what}, {tx_off}");
            // …and the operator presses again.
            {
                let mut e = s.engine.lock().unwrap();
                e.set_tx_enabled(true);
                press(&mut e);
            }
            s.run(400);
            assert!(
                !starts(&s, from).is_empty(),
                "{what}, {tx_off}: a new press"
            );
            s.engine.lock().unwrap().halt_tx();
            s.run(1_200);
        }
    }
}

/// ⭐ And an FT8 over at its boundary; TX halted with it, as Stop TX always leaves it.
#[test]
fn a_stop_waiting_for_the_engine_keeps_an_ft8_over_off() {
    let mut s = on_dax();
    let stop = s.engine.lock().unwrap().stop_tx_handle();
    let boundary = first_boundary();
    let mut pressed = false;
    one_over(&mut s, boundary, 900.0, false, 700.0, &mut |_, rel| {
        if !pressed && rel >= -100.0 {
            pressed = true;
            stop.press();
        }
    });
    assert_eq!(keys(&s), 0);
    assert_eq!(refusal(&s).0, None, "no key was refused");
    s.engine.lock().unwrap().halt_tx();
    s.run(200);
    s.engine.lock().unwrap().set_tx_enabled(true);
    one_over(
        &mut s,
        boundary + 30_000.0,
        900.0,
        false,
        700.0,
        &mut |_, _| {},
    );
    assert_eq!(keys(&s), 1, "the next over, armed again");
}

/// ⛔ An unkey is never asked about a stop: PTT let go goes out with one still waiting.
#[test]
fn a_stop_waiting_for_the_engine_holds_no_unkey() {
    let mut s = phone();
    s.engine.lock().unwrap().set_ptt(true);
    run_until(&mut s, "keyed", |s| keys(s) == 1);
    {
        let mut e = s.engine.lock().unwrap();
        e.stop_tx_handle().press();
        e.set_ptt(false);
    }
    s.run(200);
    let unkeys = s.log().iter().filter(|(_, e)| command(e, "xmit 0")).count();
    assert_eq!(unkeys, 1);
}
