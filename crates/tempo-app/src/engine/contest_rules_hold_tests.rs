//! The contests a newer rules file may not change while the app runs
//! ([`Engine::running_contest_ids`]): the one Contest mode is on for, and the one whose session
//! is open.

use super::*;

fn station(contest: &str, on: bool) -> Engine {
    let mut e = Engine::new("K1ABC", "FN42", 0);
    let mut s = e.settings().clone();
    s.fd_event = contest.into();
    s.fd_active = on;
    s.fd_class = "1D".into();
    s.fd_section = "WI".into();
    e.apply_settings(s);
    e
}

#[test]
fn the_contest_mode_is_on_for_and_the_open_session_are_running() {
    assert!(
        station("ohqp", false).running_contest_ids().is_empty(),
        "a contest picked with Contest mode off is not running"
    );
    assert_eq!(station("ohqp", true).running_contest_ids(), vec!["ohqp"]);
    assert_eq!(
        station("", true).running_contest_ids(),
        vec!["arrlfd"],
        "a fresh install's contest is ARRL Field Day"
    );

    // An open session is running on its own: with the switch read as off, its contest still is.
    let mut e = station("arrlfd", true);
    assert_eq!(e.set_mode("fieldday-run"), Ok(()));
    assert!(matches!(&e.mode, Mode::FieldDay { .. }));
    e.settings.fd_active = false;
    assert_eq!(e.running_contest_ids(), vec!["arrlfd"]);
}
