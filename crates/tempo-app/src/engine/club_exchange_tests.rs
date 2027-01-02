//! A Field Day laptop set to another class or section than its club's host
//! (`Engine::fd_other_exchange`), through the engine with no sockets: the host's club line put on
//! the mirror as the pump puts it there. `tests/club_other_class.rs` runs it over 127.0.0.1.

use super::*;
use tempo_core::rtty::DecodedChar;

/// A station in `event` sending `class` from Wisconsin, in the contest, joined to a club.
fn laptop(event: &str, class: &str) -> Engine {
    let mut e = Engine::new("W9ABC", "EN61", 0);
    save(&mut e, |s| {
        s.fd_active = true;
        s.fd_event = event.into();
        s.fd_class = class.into();
        s.fd_section = "WI".into();
        s.fd_join_addr = "192.168.1.10:42073".into();
    });
    e.set_mode("fieldday-sp").expect("the contest runs");
    e
}

fn save(e: &mut Engine, edit: impl FnOnce(&mut Settings)) {
    let mut s = e.settings().clone();
    edit(&mut s);
    e.apply_settings(s);
}

/// The host's club line, saying it sends `ex`.
fn hears(e: &mut Engine, ex: &str) {
    e.fd_mirror.on_link(true, 1);
    e.fd_mirror.welcomed = true;
    e.fd_mirror.apply(&tempo_net::fdsync::ClubState {
        reset: true,
        ex: ex.into(),
        ..Default::default()
    });
}

/// What the laptop offers to take, if it says anything.
fn offered(e: &Engine) -> Option<String> {
    e.fd_other_exchange().map(|o| o.club)
}

fn take(e: &mut Engine, class: &str) {
    e.contest_i_moved(vec![
        ("CLASS".into(), class.into()),
        ("SECTION".into(), "WI".into()),
    ])
    .expect("taken");
}

/// One over of RTTY Auto's, played out.
fn over(e: &mut Engine) -> String {
    let text = e.poll_rtty_one().expect("an over is queued");
    e.set_rtty_sending(false);
    e.rtty_auto_service();
    text
}

fn copies(e: &mut Engine, text: &str) {
    let chars: Vec<DecodedChar> = text
        .chars()
        .map(|ch| DecodedChar {
            ch,
            confidence: 0.9,
        })
        .collect();
    e.push_rtty_decode(&chars, 0.0, true);
}

/// The class and section each logged contact says it was sent, oldest first.
fn logged(e: &Engine) -> Vec<String> {
    let log = e.fd_sync_log().expect("the contest's log");
    log.qsos()
        .iter()
        .map(|q| tempo_core::contest::sent_exchange_string(q, log.session.exchange))
        .collect()
}

/// A winter laptop on 1H in RTTY with Auto on, whose club sends 3O.
fn auto_on_the_wrong_class() -> Engine {
    let mut e = laptop("wfd", "1H");
    e.set_operating_mode("rtty", false);
    e.set_rtty_auto(true).unwrap();
    hears(&mut e, "3O WI");
    e
}

/// W1AW answers the CQ and is worked; what we sent as our exchange.
fn answered(e: &mut Engine) -> String {
    copies(e, "W9ABC DE W1AW W1AW K\n");
    let sent = over(e);
    copies(e, "W9ABC DE W1AW R 2O EMA 2O EMA K\n");
    over(e);
    sent
}

/// ⭐ **After the press a resting RTTY Auto sends the new class, and the log says the same**: before
/// its first contact, and parked after one. The press keys nothing and leaves Auto on.
#[test]
fn a_resting_rtty_auto_sends_what_the_press_took() {
    for parked in [false, true] {
        let mut e = auto_on_the_wrong_class();
        if parked {
            e.rtty_auto_cq().unwrap();
            over(&mut e);
            assert!(answered(&mut e).contains("1H WI"), "CONTROL: before it");
            assert_eq!(e.rtty_state().seq_state, "done", "premise");
        }
        let before = (e.tx_enabled(), e.settings.dial_mhz, e.rtty_state().auto);
        take(&mut e, "3O");
        assert_eq!(e.poll_rtty_one(), None, "parked {parked}: the press keyed");
        assert_eq!(
            (e.tx_enabled(), e.settings.dial_mhz, e.rtty_state().auto),
            before
        );

        e.fd_log_manual("K9ZZZ", "2O", "IL", "CW").unwrap();
        e.rtty_auto_cq().unwrap();
        over(&mut e);
        let sent = answered(&mut e);
        assert!(sent.contains("3O WI"), "parked {parked}: {sent:?}");
        assert_eq!(logged(&e).last().unwrap(), "3O WI", "parked {parked}");
    }
}

/// A contact RTTY Auto has under way at the press goes on with the class it began with.
#[test]
fn a_contact_rtty_auto_has_under_way_goes_on_as_it_began() {
    let mut e = auto_on_the_wrong_class();
    e.rtty_auto_answer("W1AW").unwrap();
    over(&mut e);
    take(&mut e, "3O");
    assert_eq!(e.rtty_state().seq_state, "answering", "not cut short");
    copies(&mut e, "W9ABC DE W1AW 2O EMA 2O EMA K\n");
    let sent = over(&mut e);
    assert!(sent.contains("1H WI"), "{sent:?}");
}

/// What RTTY Auto sent and what the log says of it: each contact's class as it went out, its
/// repeats with it, and as logged.
#[derive(Debug, PartialEq)]
struct OnAir {
    sent: Vec<Vec<&'static str>>,
    logged: Vec<String>,
}

/// Auto works W1AW, who asks for our exchange once more, and then K2DEF, with "Use 3O WI" pressed
/// at the step `press`. `running`: on our own CQ, else answering theirs.
fn worked_with_the_press_at(press: &str, running: bool) -> OnAir {
    let mut e = auto_on_the_wrong_class();
    let mut sent = Vec::new();
    for (call, last) in [("W1AW", false), ("K2DEF", true)] {
        let mut overs = Vec::new();
        // One over: on the air, then out. The press never changes the over it falls in.
        let mut over = |e: &mut Engine, step: &str| {
            let text = e.poll_rtty_one().expect(step);
            e.set_rtty_sending(true);
            overs.extend(["1H WI", "3O WI"].into_iter().filter(|x| text.contains(x)));
            for (at, on_air) in [("on the air", true), ("out", false)] {
                if !on_air {
                    e.set_rtty_sending(false);
                    e.rtty_auto_service();
                }
                if !last && press == format!("{step} {at}") {
                    let before = e.rtty_state().seq_state;
                    take(e, "3O");
                    assert_eq!(e.poll_rtty_one(), None, "{press}: the press keyed");
                    assert_eq!(e.rtty_state().seq_state, before, "{press}: cut short");
                }
            }
        };
        if !last && press == "at rest" {
            take(&mut e, "3O");
        }
        if running {
            e.rtty_auto_cq().unwrap();
            over(&mut e, "CQ");
            copies(&mut e, &format!("W9ABC DE {call} {call} K\n"));
        } else {
            e.rtty_auto_answer(call).unwrap();
            over(&mut e, "call");
            copies(&mut e, &format!("W9ABC DE {call} 2O EMA 2O EMA K\n"));
        }
        over(&mut e, "exchange");
        copies(&mut e, "W9ABC AGN AGN\n");
        over(&mut e, "repeat");
        if running {
            copies(&mut e, &format!("W9ABC DE {call} R 2O EMA 2O EMA K\n"));
        } else {
            copies(&mut e, "W9ABC QSL TU 73\n");
        }
        over(&mut e, "TU");
        assert_eq!(e.rtty_state().seq_state, "done", "premise: {press}");
        sent.push(overs);
    }
    let logged = logged(&e);
    OnAir { sent, logged }
}

/// ⭐ **The log says what RTTY Auto sent, wherever in a contact the class is taken.** The contact
/// under way ends with the class it began with, its repeat too, and is logged with that one; every
/// contact begun after the press sends the new one and is logged with it. A CQ names no class, so
/// the station that answers it gets the new one.
#[test]
fn rtty_auto_logs_the_class_it_sent_wherever_the_press_falls() {
    let (new, old) = ("3O WI", "1H WI");
    let mut wrong = Vec::new();
    for (press, running, first) in [
        ("at rest", true, new),
        ("CQ on the air", true, new),
        ("CQ out", true, new),
        ("exchange on the air", true, old),
        ("exchange out", true, old),
        ("repeat on the air", true, old),
        ("repeat out", true, old),
        ("TU on the air", true, old),
        ("TU out", true, old),
        ("at rest", false, new),
        ("call on the air", false, old),
        ("call out", false, old),
        ("exchange on the air", false, old),
        ("exchange out", false, old),
        ("repeat out", false, old),
        ("TU on the air", false, old),
        ("TU out", false, old),
    ] {
        let got = worked_with_the_press_at(press, running);
        println!("running {running}, press {press}: {got:?}");
        let want = OnAir {
            // The exchange as `{EXCH} {EXCH}` in one over, then its repeat.
            sent: vec![vec![first; 2], vec![new; 2]],
            logged: vec![first.into(), new.into()],
        };
        if got != want {
            wrong.push(format!("running {running}, press {press}: {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// ⭐ A run that gives a silent station up and calls CQ again by itself sends the next station the
/// class taken meanwhile, and so does one whose CQ nobody answers for a while.
#[test]
fn a_run_that_calls_cq_again_by_itself_sends_the_new_class() {
    for answered in [true, false] {
        let mut e = auto_on_the_wrong_class();
        e.rtty_auto_cq().unwrap();
        over(&mut e);
        if answered {
            copies(&mut e, "W9ABC DE W1AW W1AW K\n");
            assert!(over(&mut e).contains("1H WI"), "CONTROL");
        }
        take(&mut e, "3O");
        e.rtty_seq.as_mut().unwrap().cfg.timeout_ms = 0; // nobody comes back
        while !e.poll_rtty_one().is_some_and(|t| t.contains("CQ FD")) {
            e.rtty_auto_service();
        }
        e.rtty_seq.as_mut().unwrap().cfg.timeout_ms = 30_000;
        copies(&mut e, "W9ABC DE K2DEF K2DEF K\n");
        let sent = over(&mut e);
        assert!(sent.contains("3O WI"), "answered {answered}: {sent:?}");
        copies(&mut e, "W9ABC DE K2DEF R 2O EMA 2O EMA K\n");
        assert_eq!(logged(&e), ["3O WI"], "answered {answered}");
    }
}

/// The same for "I moved", and for a section saved in Settings, on a laptop in no club: the
/// contact under way ends, and is logged, in the section it began in, and the next one sends the
/// new section.
#[test]
fn i_moved_during_an_rtty_auto_contact_reaches_the_next_one() {
    for saved in [false, true] {
        let mut e = laptop("wfd", "1H");
        save(&mut e, |s| s.fd_join_addr = String::new());
        e.set_operating_mode("rtty", false);
        e.set_rtty_auto(true).unwrap();
        for (call, section) in [("W1AW", "WI"), ("K2DEF", "IL")] {
            e.rtty_auto_cq().unwrap();
            over(&mut e);
            copies(&mut e, &format!("W9ABC DE {call} {call} K\n"));
            let sent = over(&mut e);
            assert!(sent.contains(&format!("1H {section}")), "{sent:?}");
            if saved {
                save(&mut e, |s| s.fd_section = "IL".into());
            } else {
                e.contest_i_moved(vec![("SECTION".into(), "IL".into())])
                    .expect("IL is a section");
            }
            copies(&mut e, &format!("W9ABC DE {call} R 2O EMA 2O EMA K\n"));
            over(&mut e);
            let last = logged(&e).last().cloned();
            assert_eq!(last, Some(format!("1H {section}")), "saved {saved}");
        }
    }
}

/// ⭐ **A host is judged by its own settings, never by its last club line**: for up to a heartbeat
/// after it corrects its class that line still says the old one, and its screen offered to undo
/// the correction. CONTROL: a class saved while the contest runs is what the host tells the club,
/// and its log still sends the other, so it is told.
#[test]
fn a_host_that_corrects_itself_is_not_offered_the_old_class() {
    let mut e = laptop("wfd", "1H");
    save(&mut e, |s| s.fd_host_enable = true);
    hears(&mut e, "1H WI");
    take(&mut e, "3O");
    assert_eq!(offered(&e), None, "before its next club line");
    hears(&mut e, "3O WI");
    assert_eq!(offered(&e), None, "and after it");

    save(&mut e, |s| s.fd_class = "4O".into());
    hears(&mut e, "4O WI");
    assert_eq!(offered(&e).as_deref(), Some("4O WI"), "CONTROL");
}

/// ⭐ **Only a class of that event is offered**: a winter host still on June's 3A, or a June host
/// on winter's 3O, has no laptop take it, nor does a word that is no class. The letters are the
/// rules' own. CONTROL: each event's own classes are offered.
#[test]
fn only_a_class_of_that_event_is_offered() {
    use tempo_core::contest::{field_day, FieldKind};
    use tempo_core::fieldday::FdEvent;
    for (event, mine, letters) in [
        (FdEvent::WinterFd, "1H", "HIOM"),
        (FdEvent::ArrlFd, "1D", "ABCDEF"),
    ] {
        let Some(FieldKind::Pattern { re }) = field_day(event).field("CLASS").map(|f| f.kind)
        else {
            panic!("the rules have a pattern for the class");
        };
        assert_eq!(
            re,
            format!("^[0-9]{{1,2}}[{letters}]$"),
            "premise: the rules' letters"
        );
        for on in [true, false] {
            let mut e = laptop(event.code(), mine);
            save(&mut e, |s| s.fd_active = on);
            for letter in 'A'..='Z' {
                let club = format!("12{letter} IL");
                hears(&mut e, &club);
                let own = letters.contains(letter).then_some(club);
                assert_eq!(offered(&e), own, "{event:?}, mode on {on}");
            }
            for odd in [
                "A WI",
                "123A WI",
                "123H WI",
                "99Z WI",
                "{MYCALL} WI",
                "3 WI",
                "H3 WI",
            ] {
                hears(&mut e, odd);
                assert_eq!(offered(&e), None, "{event:?}: {odd}");
            }
        }
    }
}

/// A laptop the host turns away is told that alone, and the host's own laptop reports no class to
/// its club, so the host never names itself. CONTROL: the same laptop, in the club.
#[test]
fn neither_a_laptop_turned_away_nor_the_host_itself_is_another_class_in_the_club() {
    let mut e = laptop("wfd", "1H");
    hears(&mut e, "3O WI");
    assert_eq!(offered(&e).as_deref(), Some("3O WI"), "CONTROL");
    assert_eq!(e.fd_position_report().ex, "1H WI", "CONTROL");

    e.fd_mirror.on_link(false, 2);
    e.fd_mirror.last_error = Some("The host removed this position".into());
    assert_eq!(offered(&e), None, "turned away");

    save(&mut e, |s| s.fd_host_enable = true);
    assert_eq!(e.fd_position_report().ex, "", "the host's own laptop");
}

/// ⭐ Pointed at another host, a laptop is offered nothing until that host says its class.
#[test]
fn another_join_address_forgets_the_last_hosts_class() {
    let mut e = laptop("wfd", "1H");
    hears(&mut e, "3O WI");
    save(&mut e, |s| s.fd_operator = "K9OPB".into());
    assert_eq!(offered(&e).as_deref(), Some("3O WI"), "CONTROL: a save");
    save(&mut e, |s| s.fd_join_addr = "192.168.1.30:42073".into());
    assert_eq!(offered(&e), None);
    hears(&mut e, "4O WI");
    assert_eq!(offered(&e).as_deref(), Some("4O WI"));
}

/// The count is of the club's contacts: one made on another call never reaches its log.
#[test]
fn a_contact_on_another_call_is_not_counted() {
    let mut e = laptop("wfd", "1H");
    hears(&mut e, "3O WI");
    e.fd_log_manual("K1ABC", "2O", "EMA", "CW").unwrap();
    let counted = |e: &Engine| e.fd_other_exchange().expect("told").logged;
    e.fd_mirror.host_call = "W9ABC".into();
    assert_eq!(counted(&e), 1, "CONTROL: on the club's call");
    e.fd_mirror.host_call = "W9XYZ".into();
    assert_eq!(counted(&e), 0);
}
