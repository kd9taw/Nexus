//! ⭐ **The exchange a screen offers to put in a message** (`AppSnapshot::contest_exchange`): the
//! words RTTY's F2 sends for it, for JS8, Tempo and SSTV, whose text is typed. It is read and
//! nothing else: Tempo runs outside the contest, and asking there must leave it there.
//!
//! Own process: the CQ contests need a country file, and `install_call_resolver` is process-wide.

use tempo_app::dto::OpMode;
use tempo_app::engine::Engine;
use tempo_core::contest::{install_call_resolver, CallLocation};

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

/// `call` in `state` with Contest mode on for `event`, as Settings starts it.
fn in_contest(event: &str, call: &str, state: &str) -> Engine {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        install_call_resolver(place).expect("the first install in this test binary");
    });
    let mut e = Engine::new(call, "EN52", 0);
    let mut s = e.settings().clone();
    s.fd_active = true;
    s.fd_event = event.into();
    s.fd_class = if event == "wfd" { "1H" } else { "3A" }.into();
    s.fd_section = "WI".into();
    s.contest_qth_state = state.into();
    s.contest_check = "74".into();
    s.contest_cq_zone = 4;
    s.contest_itu_zone = 8;
    s.contest_category_operator = "SINGLE-OP".into();
    s.contest_category_power = "LOW".into();
    s.contest_category_assisted = "NON-ASSISTED".into();
    e.apply_settings(s);
    assert_eq!(
        e.snapshot().mode,
        OpMode::FieldDay,
        "{event} does not start"
    );
    e
}

#[test]
fn what_is_filled_in_by_value() {
    for (event, call, state, want) in [
        ("wfd", "W9XYZ", "WI", Some("1H WI")),
        ("arrlfd", "W9XYZ", "WI", Some("3A WI")),
        // A state party and the other contests with a report: what F2 sends, `{RST} {EXCH}`.
        ("ohqp", "W9XYZ", "WI", Some("599 WI")),
        ("cqww_rtty", "W9XYZ", "WI", Some("599 4 WI")),
        ("arrlvhf_jan", "W9XYZ", "WI", Some("EN52")),
        // A serial number belongs to one contact; a text waiting in a box or on a picture can
        // outlive it. Not offered.
        ("waedc_rtty", "W9XYZ", "WI", None),
        ("arrlrtty", "DL1ABC", "DX", None),
    ] {
        let e = in_contest(event, call, state);
        assert_eq!(
            e.snapshot().contest_exchange.as_deref(),
            want,
            "{event} ({call})"
        );
    }
}

/// In every contest the words are those of RTTY's F2: the snapshot's `{EXCH}`, the report before it
/// where the contest sends one; and never a serial number.
#[test]
fn in_every_contest_it_is_what_rttys_f2_sends() {
    let (mut offered, mut serial) = (0, 0);
    for event in tempo_core::fd_rules::rulesets().iter().map(|rs| rs.event) {
        let snap = in_contest(event, "W9XYZ", "WI").snapshot();
        let fd = snap.field_day.expect("the contest is running");
        // The report is the contest's own: 599, and 59 in the two voice-only contests.
        let f2 = match fd.composing.iter().find(|v| v.key == "RST") {
            Some(report) => format!("{} {}", report.raw, fd.sent_exchange),
            None => fd.sent_exchange,
        };
        if fd.sends_serial {
            serial += 1;
            assert_eq!(snap.contest_exchange, None, "{event}");
        } else {
            offered += 1;
            assert_eq!(snap.contest_exchange, Some(f2), "{event}");
        }
    }
    assert!(
        offered > 5 && serial > 0,
        "{offered} offered, {serial} with a serial"
    );
}

/// ⭐ Opening Tempo takes the station out of the contest. The exchange is still known there, and
/// reading it changes nothing: no contest, no transmission, no TX, the same dial.
#[test]
fn tempo_knows_it_and_stays_out_of_the_contest() {
    let mut e = in_contest("wfd", "W9XYZ", "WI");
    e.set_mode("chat").expect("Tempo opens");
    e.set_frequency(14.078, "20m", "USB");
    for _ in 0..3 {
        let s = e.snapshot();
        assert_eq!(s.contest_exchange.as_deref(), Some("1H WI"));
        assert_eq!(s.mode, OpMode::Chat);
        assert!(s.field_day.is_none(), "still out of the contest");
        assert!(!s.radio.tx_enabled && !s.radio.transmitting);
        assert_eq!(s.radio.dial_mhz, 14.078);
        assert_eq!(s.chat_cq, "off");
    }
}

/// The exchange as it stands now: after "I moved", and after the contest itself is changed.
#[test]
fn it_follows_the_contest() {
    let mut e = in_contest("wfd", "W9XYZ", "WI");
    e.contest_i_moved(vec![("SECTION".into(), "IL".into())])
        .expect("moved");
    e.set_mode("chat").unwrap();
    assert_eq!(e.snapshot().contest_exchange.as_deref(), Some("1H IL"));

    let mut s = e.settings().clone();
    s.fd_event = "ohqp".into();
    e.apply_settings(s);
    e.set_mode("chat").unwrap();
    assert_eq!(e.snapshot().contest_exchange.as_deref(), Some("599 WI"));
}

#[test]
fn nothing_outside_a_contest() {
    let e = Engine::new("W9XYZ", "EN52", 0);
    assert_eq!(e.snapshot().contest_exchange, None);
    // Nor on the wire: the snapshot of a station with no contest is what it was.
    let wire = serde_json::to_string(&e.snapshot()).unwrap();
    assert!(!wire.contains("contestExchange"));

    let mut e = in_contest("wfd", "W9XYZ", "WI");
    let wire = serde_json::to_string(&e.snapshot()).unwrap();
    assert!(wire.contains(r#""contestExchange":"1H WI""#));
    let mut s = e.settings().clone();
    s.fd_active = false;
    e.apply_settings(s);
    assert_eq!(e.snapshot().contest_exchange, None, "Contest mode off");
}
