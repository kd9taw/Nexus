//! ⭐ **JTTY's exchange keys send the running contest's exchange, in every contest Nexus knows** —
//! the same exchange the RTTY and PSK keys send (`{EXCH}`, the snapshot's `sent_exchange`), with the
//! 599 in front where the contest sends a report, on the air and read back by our own receiver.
//!
//! Until this was written only ARRL Field Day's went out. In every other contest F2, F6 and F8 sent
//! JTTY's own serial number, so a Winter Field Day station answered with `599 001`.
//!
//! Own process: the CQ contests need a country file, and `install_call_resolver` is process-wide.

use std::collections::BTreeMap;
use std::sync::Mutex;

use tempo_app::engine::jtty_tx::{send_fkey, JttyTick};
use tempo_app::engine::{engine_lock, Engine};
use tempo_core::contest::{install_call_resolver, CallLocation};

/// A stub country file: what CQ WW and CQ WPX refuse to start without.
fn place(call: &str) -> Option<CallLocation> {
    let (entity, continent) = match call.trim().to_ascii_uppercase().chars().next()? {
        'W' | 'K' => ("United States", "NA"),
        'D' => ("Fed. Rep. of Germany", "EU"),
        _ => return None,
    };
    Some(CallLocation {
        entity,
        continent,
        cq_zone: None,
    })
}

fn resolver() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        install_call_resolver(place).expect("the first install in this test binary");
    });
}

/// `call` in `state` on the JTTY screen with contest `event` running, TX armed.
fn in_contest(event: &str, call: &str, state: &str) -> Mutex<Engine> {
    resolver();
    let mut e = Engine::new(call, "EN52", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_event = event.into();
    s.fd_class = if event == "wfd" { "2O" } else { "3A" }.into();
    s.fd_section = "WI".into();
    s.contest_qth_state = state.into();
    s.contest_check = "74".into();
    s.contest_cq_zone = 4;
    s.contest_itu_zone = 8;
    s.contest_category_operator = "SINGLE-OP".into();
    s.contest_category_power = "LOW".into();
    s.contest_category_assisted = "NON-ASSISTED".into();
    e.apply_settings(s);
    if let Err(r) = e.set_mode("fieldday-sp") {
        panic!("{event} does not start: {r}");
    }
    e.set_operating_mode("jtty", false);
    e.set_frequency(14.090, "20m", "USB");
    e.set_tx_enabled(true);
    Mutex::new(e)
}

/// Everything the radio loop would be handed until JTTY has nothing more.
fn drain(engine: &Mutex<Engine>) -> Vec<f32> {
    let mut out = Vec::new();
    for _ in 0..1000 {
        let tick = engine_lock(engine).poll_jtty(true, 0.0);
        match tick {
            JttyTick::Frame(f) => out.extend(f),
            JttyTick::Ahead => panic!("a frame was asked for"),
            JttyTick::Idle => return out,
        }
    }
    panic!("JTTY never ran dry")
}

/// The complete messages a receiver reads in `audio`, in the order they started.
fn receive(audio: &[f32]) -> Vec<String> {
    let mut pcm = vec![0i16; 24_000];
    pcm.extend(audio.iter().map(|s| (s * 9_000.0) as i16));
    pcm.extend(vec![0i16; 36_000]);
    let band = jtty::SearchBand {
        low_hz: 200,
        high_hz: 2800,
        center_hz: 1500.0,
        tolerance_hz: 50.0,
    };
    let mut rx = jtty::Receiver::new().expect("a free receive context");
    rx.begin(1, 0, 0);
    rx.process(&pcm, 0, pcm.len() as i64, u32::MAX, band)
        .expect("the audio is processed");
    rx.end(jtty::EndReason::ReceptionEnded);
    let mut last = BTreeMap::new();
    for u in rx.take_updates() {
        last.insert(u.message_id, u);
    }
    let mut messages: Vec<_> = last
        .into_values()
        .filter(|u| u.terminal == jtty::Terminal::Complete)
        .collect();
    messages.sort_by(|a, b| a.start_s.total_cmp(&b.start_s));
    messages.into_iter().map(|u| u.text).collect()
}

/// What the RTTY and PSK keys send for the exchange, `{RST} {EXCH}`, the report only where the
/// contest sends one: read off the same snapshot fields those screens read.
fn rtty_words(engine: &Mutex<Engine>) -> String {
    let fd = engine_lock(engine)
        .snapshot()
        .field_day
        .expect("the contest is running");
    if fd.composing.iter().any(|v| v.key == "RST") {
        format!("599 {}", fd.sent_exchange)
    } else {
        fd.sent_exchange
    }
}

#[test]
fn the_exchange_keys_send_the_contests_exchange_in_every_contest() {
    let mut wrong = Vec::new();
    for event in tempo_core::fd_rules::rulesets().iter().map(|rs| rs.event) {
        for (call, state) in [("W9XYZ", "WI"), ("DL1ABC", "DX")] {
            // Abroad matters only where a DX station sends something else.
            if state == "DX" && !matches!(event, "arrlrtty" | "arrl10" | "cqww_rtty") {
                continue;
            }
            let e = in_contest(event, call, state);
            let rtty = rtty_words(&e);
            // A report and a serial number alone are JTTY's own compact form, which a receiver
            // writes with three digits (WSJT-X's serial number): 599 1 reads 599 001.
            let want = match rtty.strip_prefix("599 ").map(str::parse::<u32>) {
                Some(Ok(n)) if engine_serial(&e) => format!("599 {n:03}"),
                _ => rtty.clone(),
            };
            for n in [2, 6, 8] {
                send_fkey(&e, n, "W1AW").unwrap_or_else(|r| panic!("{event} F{n}: {r}"));
            }
            let mut got = receive(&drain(&e));
            println!("| {event} ({call}) | {rtty} | {got:?} |");
            let all = [
                format!("W1AW {want}"),
                format!("TU NOW W1AW {want}"),
                want.clone(),
            ];
            // A frame of noise now and then passes JTTY's short checksum; it is no message of ours.
            got.retain(|m| all.contains(m));
            if got != all {
                wrong.push(format!(
                    "{event} ({call}): wanted {all:?}, read only {got:?}"
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Whether the running contest sends a serial number.
fn engine_serial(engine: &Mutex<Engine>) -> bool {
    engine_lock(engine)
        .snapshot()
        .field_day
        .is_some_and(|fd| fd.sends_serial)
}

/// By value, so that the exchange every screen shares cannot go wrong unseen here.
#[test]
fn what_the_exchange_keys_send_by_value() {
    for (event, call, state, want) in [
        ("wfd", "W9XYZ", "WI", "2O WI"),
        ("arrlfd", "W9XYZ", "WI", "3A WI"),
        ("arrlvhf_jan", "W9XYZ", "WI", "EN52"),
        ("arrlrtty", "W9XYZ", "WI", "599 WI"),
        ("arrlrtty", "DL1ABC", "DX", "599 001"),
        ("cqww_rtty", "W9XYZ", "WI", "599 4 WI"),
        ("cqww_rtty", "DL1ABC", "DX", "599 4"),
        ("waedc_rtty", "W9XYZ", "WI", "599 001"),
        ("ohqp", "W9XYZ", "WI", "599 WI"),
    ] {
        let e = in_contest(event, call, state);
        // CONTROL: JTTY's own counter standing at the CQ zone does not make the zone a serial.
        engine_lock(&e).set_jtty_serial(4).unwrap();
        send_fkey(&e, 8, "").unwrap_or_else(|r| panic!("{event}: {r}"));
        assert_eq!(receive(&drain(&e)), [want], "{event} ({call})");
    }
}

/// ⭐ The number sent is the one the contest log gives the contact, never JTTY's own counter: the
/// two disagreed as soon as one contact was logged. F2 and the # box show that number too.
#[test]
fn the_serial_is_the_contest_logs_own() {
    let e = in_contest("waedc_rtty", "W9XYZ", "WI");
    let sent = vec![
        ("RST".to_string(), "599".to_string()),
        ("NR".to_string(), "17".to_string()),
    ];
    assert!(engine_lock(&e)
        .contest_log_manual("DL1ABC", &sent, "DIG", Some("JTTY"))
        .expect("logged"));
    let tx = engine_lock(&e).jtty_state().tx;
    assert_eq!(tx.fkey_captions[1], "%H 599 002", "what F2 shows");
    assert_eq!(tx.serial, 2, "the # box");
    send_fkey(&e, 2, "DL2ABC").unwrap();
    // `%N`, in a key the operator wrote, is the same number.
    let typed = tempo_app::engine::jtty_tx::send_text(&e, "NR %N", "").unwrap();
    assert_eq!(typed.sent, "NR 002");
    assert_eq!(receive(&drain(&e)), ["DL2ABC 599 002", "NR 002"]);
}
