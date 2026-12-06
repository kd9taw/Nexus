//! The Open Spotting Network trial's outcome tracker, fed from what the engine really did.
//!
//! While the operator takes part in the trial, Nexus reports how each FT8 or FT4 call ended,
//! so the project can test whether a score predicts contacts. **What counts as a call, and when
//! it is settled, is not decided here**: it is the shared rules library `osn-outcome`, which
//! every program taking part uses so all of them measure the same thing. This module only
//! translates engine events into that library's calls, and must never grow a rule of its own.
//!
//! - [`Outcomes::on_keyed`]: an over `commit_tx` handed to the radio (not one merely queued). It
//!   counts as sent from there, though a later PTT refusal, a dropped late key or Stop TX can mean
//!   it never aired.
//!   Its text says whether it was a CQ ([`osn_outcome::Tracker::on_cq`]) or addressed to a
//!   station ([`osn_outcome::Tracker::on_tx`]).
//! - [`Outcomes::on_decoded`]: a message the operator's own radio decoded. A sign-off (RR73, RRR
//!   or 73) addressed to the operator is also [`osn_outcome::Tracker::on_sign_off`].
//! - [`Outcomes::on_logged`]: a contact written to the log, at the contact's own time.
//! - [`Outcomes::on_band_click`]: the operator sent the radio to a station's band from a list
//!   ([`osn_outcome::Tracker::on_band_click`]); the library decides whether it is a band change.
//! - [`Outcomes::tick`]: time passing; settled records, each given once.
//!
//! **No side effects.** Nothing here touches a radio, a file, the network or a clock: times are
//! passed in (seconds since 1970). It reads what the engine did and writes nothing back, so it
//! can never key, sequence or tune anything. Which settled records are kept, and where they go,
//! is `crate::osn`'s and `crate::osn_outbox`'s business, not this module's.
//!
//! Only FT8 and FT4 are reported, and only under those exact names: an event in any other mode
//! is ignored, as is a "call" that is not shaped like a callsign (an unresolved hash `<...>`,
//! free text). A tracker is made for one callsign and locator; when either changes the owner
//! makes a new one, and open attempts are lost, which is right.

use osn_outcome::Tracker;
pub use osn_outcome::{base_call, Record, Score};
use tempo_core::message::Msg;

/// How often [`Outcomes::tick`] is called, in seconds.
pub const TICK_S: u64 = 5;

/// The `app` every record carries, and the user agent: `nexus/<version>`, with the dots of a
/// prerelease dropped, so the beta `1.26.0-beta.6` is `nexus/1.26.0-beta6`.
pub fn app_name(version: &str) -> String {
    match version.split_once('-') {
        Some((base, pre)) => format!("nexus/{base}-{}", pre.replace('.', "")),
        None => format!("nexus/{version}"),
    }
}

/// The mode as the trial names it, for the two modes it reports: exactly `"FT8"` or `"FT4"`.
/// `None` for every other mode, which is not reported at all.
pub fn reported_mode(mode: &str) -> Option<&'static str> {
    match mode.trim() {
        m if m.eq_ignore_ascii_case("FT8") => Some("FT8"),
        m if m.eq_ignore_ascii_case("FT4") => Some("FT4"),
        _ => None,
    }
}

/// The trial server's rule for a station's callsign: 3 to 11 characters of capitals, digits and
/// `/`, with at least one letter and one digit. The server refuses a whole score request for one
/// target that breaks it, so nothing that breaks it is asked about or tracked.
pub fn is_reportable_call(s: &str) -> bool {
    (3..=11).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'/')
        && s.bytes().any(|b| b.is_ascii_uppercase())
        && s.bytes().any(|b| b.is_ascii_digit())
}

/// The lists a band change can be made from, as a record names them.
pub const SURFACES: [&str; 4] = ["needed", "spots", "pounce", "map"];

/// A rule's name as a record may carry it: 1 to 24 printable characters, no spaces.
pub fn is_rule_name(s: &str) -> bool {
    (1..=24).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_graphic())
}

/// A callsign from an over or a decode, as the trial wants it: unhashed, in capitals, and only
/// if it is shaped like a callsign. An unresolved hash (`<...>`) is none.
fn station(call: &str) -> Option<String> {
    let call = tempo_core::message::unhash_call(call)
        .trim()
        .to_ascii_uppercase();
    is_reportable_call(&call).then_some(call)
}

/// The tracker for one callsign and locator, fed from engine events.
pub struct Outcomes {
    tracker: Tracker,
    /// The operator's callsign without prefix or suffix: a decode is addressed to the operator
    /// when its addressee's base call is this.
    my_base: String,
}

impl Outcomes {
    /// A tracker for `my_call` at `my_locator`. The library keeps only the locator's first four
    /// characters, whatever finer one is passed. `app` is [`app_name`]'s.
    pub fn new(my_call: &str, my_locator: &str, app: &str) -> Self {
        Self {
            tracker: Tracker::new(my_call, my_locator, app),
            my_base: base_call(my_call),
        }
    }

    /// An over with text `text` was handed to the radio at `t` (`commit_tx`), on `band` (`"20m"`) in
    /// `mode`; counted as sent from there, whether or not it then aired.
    /// `score_for` is asked, with the addressee's base call, for the score Nexus holds for that
    /// station now; it is not asked for a CQ, or for an over that is not reported.
    pub fn on_keyed(
        &mut self,
        t: u64,
        text: &str,
        band: &str,
        mode: &str,
        score_for: impl FnOnce(&str) -> Option<Score>,
    ) {
        let Some(mode) = reported_mode(mode) else {
            return;
        };
        let msg = Msg::parse(text);
        if matches!(msg, Msg::Cq { .. }) {
            self.tracker.on_cq(t);
            return;
        }
        let Some(to) = msg.addressee().and_then(station) else {
            return;
        };
        let score = score_for(&base_call(&to));
        self.tracker.on_tx(t, &to, band, mode, score);
    }

    /// The operator's radio decoded `text` at `t` with `snr` dB, on `band` in `mode`.
    pub fn on_decoded(&mut self, t: u64, text: &str, snr: i32, band: &str, mode: &str) {
        let Some(mode) = reported_mode(mode) else {
            return;
        };
        let msg = Msg::parse(text);
        let Some(from) = msg.sender().and_then(station) else {
            return;
        };
        let to_me = msg
            .addressee()
            .and_then(station)
            .is_some_and(|to| base_call(&to) == self.my_base);
        self.tracker.on_decode(t, &from, snr, to_me, band);
        if to_me && matches!(msg, Msg::Rr73 { .. } | Msg::Rrr { .. } | Msg::Bye73 { .. }) {
            self.tracker.on_sign_off(t, &from, band, mode);
        }
    }

    /// A contact with `call` on `band` in `mode` went into the log. `qso_time` is the contact's
    /// own end time, not when it was written: with confirm-before-log that can be much later.
    pub fn on_logged(&mut self, qso_time: u64, call: &str, band: &str, mode: &str) {
        let (Some(mode), Some(call)) = (reported_mode(mode), station(call)) else {
            return;
        };
        self.tracker.on_logged(qso_time, &call, band, mode);
    }

    /// At `t` the operator sent the radio to `call`'s `band` from `surface` (one of [`SURFACES`]),
    /// where `rule` had put the station. `score_for` is asked, with the station's base call, for
    /// the score Nexus holds for it on that band (usually none: scores are asked for the band the
    /// radio is on). A click in another mode than FT8 or FT4, on a call not shaped like one, from
    /// a surface not listed, with a rule that is no name, or on a band that is not one of the
    /// engine's band names ([`crate::bandplan::BAND_NAMES`]), is not reported.
    #[allow(clippy::too_many_arguments)]
    pub fn on_band_click(
        &mut self,
        t: u64,
        call: &str,
        band: &str,
        mode: &str,
        surface: &str,
        rule: &str,
        score_for: impl FnOnce(&str) -> Option<Score>,
    ) {
        let (Some(mode), Some(call)) = (reported_mode(mode), station(call)) else {
            return;
        };
        if !SURFACES.contains(&surface)
            || !is_rule_name(rule)
            || !crate::bandplan::BAND_NAMES.contains(&band)
        {
            return;
        }
        let score = score_for(&base_call(&call));
        self.tracker
            .on_band_click(t, &call, band, mode, surface, rule, score);
    }

    /// The records settled by `now`, each given once.
    pub fn tick(&mut self, now: u64) -> Vec<Record> {
        self.tracker.tick(now)
    }
}

#[cfg(test)]
mod tests {
    //! Scripted engine events, checked against what the library's own tests expect of the
    //! same calls. The library's rules are not re-tested here; what is tested is that the
    //! engine's words (over texts, decode texts, log rows) reach it as the right calls.
    use super::*;
    use osn_outcome::{CallRecord, Init};

    const BAND: &str = "20m";

    fn outcomes() -> Outcomes {
        Outcomes::new("W9XYZ", "EN52", "nexus/test")
    }

    fn none(_: &str) -> Option<Score> {
        None
    }

    fn calls(records: &[Record]) -> Vec<&CallRecord> {
        records
            .iter()
            .filter_map(|r| match r {
                Record::Call(c) => Some(c),
                _ => None,
            })
            .collect()
    }

    /// Two overs to K1ABC, 30 s apart, starting at `t`.
    fn call_twice(o: &mut Outcomes, t: u64) {
        o.on_keyed(t, "K1ABC W9XYZ EN52", BAND, "FT8", none);
        o.on_keyed(t + 30, "K1ABC W9XYZ R-12", BAND, "FT8", none);
    }

    #[test]
    fn a_call_logged_within_ten_minutes_is_one_successful_record() {
        let mut o = outcomes();
        o.on_decoded(990, "CQ K1ABC FN42", -12, BAND, "FT8");
        call_twice(&mut o, 1000);
        o.on_logged(1090, "K1ABC", BAND, "FT8");
        let out = o.tick(1100);
        let c = calls(&out);
        assert_eq!(c.len(), 1);
        assert_eq!(
            (
                c[0].t,
                c[0].ntx,
                c[0].snr,
                c[0].snr_age,
                c[0].ok,
                c[0].logged
            ),
            (1000, 2, Some(-12), Some(10), true, true)
        );
        assert_eq!((c[0].dx.as_str(), c[0].init), ("K1ABC", Init::Me));
        assert!(o.tick(5000).is_empty(), "a record is given once");
    }

    #[test]
    fn their_rr73_to_me_is_a_contact_without_a_log_entry() {
        let mut o = outcomes();
        call_twice(&mut o, 1000);
        o.on_decoded(1090, "W9XYZ K1ABC RR73", -8, BAND, "FT8");
        assert!(
            o.tick(1100).is_empty(),
            "the log entry usually follows: it waits"
        );
        let out = o.tick(1900);
        assert_eq!((calls(&out)[0].ok, calls(&out)[0].logged), (true, false));
    }

    #[test]
    fn rrr_and_73_to_me_are_sign_offs_too_and_to_someone_else_are_not() {
        for (text, ok) in [
            ("W9XYZ K1ABC RRR", true),
            ("W9XYZ K1ABC 73", true),
            ("W9XYZ/P K1ABC RR73", true),
            ("N0CALL K1ABC RR73", false),
            ("W9XYZ K1ABC R-10", false),
        ] {
            let mut o = outcomes();
            call_twice(&mut o, 1000);
            o.on_decoded(1090, text, -8, BAND, "FT8");
            assert_eq!(calls(&o.tick(1900))[0].ok, ok, "{text}");
        }
    }

    #[test]
    fn one_over_is_not_a_call() {
        let mut o = outcomes();
        o.on_keyed(1000, "K1ABC W9XYZ EN52", BAND, "FT8", none);
        assert!(o.tick(2000).is_empty());
    }

    #[test]
    fn a_station_answering_my_keyed_cq_is_marked_cq_and_not_counted() {
        let mut o = outcomes();
        o.on_keyed(1000, "CQ W9XYZ EN52", BAND, "FT8", none);
        o.on_decoded(1015, "W9XYZ K1ABC FN42", -5, BAND, "FT8");
        call_twice(&mut o, 1030);
        o.on_logged(1100, "K1ABC", BAND, "FT8");
        let out = o.tick(1100);
        assert_eq!(calls(&out)[0].init, Init::Cq);
        assert!(!out[0].counts());
    }

    #[test]
    fn a_station_that_called_me_with_no_cq_of_mine_is_a_tail() {
        let mut o = outcomes();
        o.on_decoded(1015, "W9XYZ K1ABC FN42", -5, BAND, "FT8");
        call_twice(&mut o, 1030);
        let out = o.tick(2000);
        assert_eq!(calls(&out)[0].init, Init::Tail);
        assert!(out[0].counts());
    }

    #[test]
    fn a_decode_addressed_to_another_station_is_not_addressed_to_me() {
        let mut o = outcomes();
        o.on_decoded(1015, "N0CALL K1ABC FN42", -5, BAND, "FT8");
        call_twice(&mut o, 1030);
        assert_eq!(calls(&o.tick(2000))[0].init, Init::Me);
    }

    #[test]
    fn the_score_asked_for_is_the_addressees_base_call_and_the_first_is_recorded() {
        let mut o = outcomes();
        let mut asked = Vec::new();
        o.on_keyed(1000, "K1ABC/P W9XYZ EN52", BAND, "FT8", |c| {
            asked.push(c.to_string());
            Some(Score {
                p: 0.25,
                shown: false,
            })
        });
        o.on_keyed(1030, "K1ABC W9XYZ R-12", BAND, "FT8", |c| {
            asked.push(c.to_string());
            Some(Score {
                p: 0.9,
                shown: true,
            })
        });
        assert_eq!(asked, ["K1ABC", "K1ABC"]);
        let out = o.tick(2000);
        assert_eq!(
            (calls(&out)[0].p, calls(&out)[0].shown),
            (Some(0.25), Some(false))
        );
    }

    #[test]
    fn a_cq_asks_for_no_score() {
        let mut o = outcomes();
        o.on_keyed(1000, "CQ W9XYZ EN52", BAND, "FT8", |_| {
            panic!("a CQ is addressed to nobody")
        });
    }

    #[test]
    fn other_modes_and_unresolved_hashes_are_not_reported() {
        let mut o = outcomes();
        for mode in ["JT65", "FT2", "Q65", ""] {
            o.on_keyed(1000, "K1ABC W9XYZ EN52", BAND, mode, none);
            o.on_keyed(1030, "K1ABC W9XYZ R-12", BAND, mode, none);
            o.on_logged(1090, "K1ABC", BAND, mode);
        }
        o.on_keyed(1000, "<...> W9XYZ EN52", BAND, "FT8", none);
        o.on_keyed(1030, "<...> W9XYZ R-12", BAND, "FT8", none);
        assert!(o.tick(5000).is_empty());
        // CONTROL: the same overs in FT4 are a call.
        o.on_keyed(6000, "K1ABC W9XYZ EN52", BAND, "ft4", none);
        o.on_keyed(6030, "K1ABC W9XYZ R-12", BAND, "FT4", none);
        assert_eq!(calls(&o.tick(9000))[0].mode, "FT4");
    }

    #[test]
    fn a_resolved_hash_is_the_station() {
        let mut o = outcomes();
        o.on_keyed(1000, "<K1ABC/P> W9XYZ EN52", BAND, "FT8", none);
        o.on_keyed(1030, "K1ABC W9XYZ R-12", BAND, "FT8", none);
        o.on_logged(1090, "k1abc", BAND, "FT8");
        let out = o.tick(1100);
        assert_eq!(
            (
                calls(&out)[0].dx.as_str(),
                calls(&out)[0].ntx,
                calls(&out)[0].ok
            ),
            ("K1ABC", 2, true)
        );
    }

    #[test]
    fn the_late_confirmed_log_entry_counts_by_the_contacts_own_time() {
        let mut o = outcomes();
        call_twice(&mut o, 1000);
        assert!(o.tick(1650).is_empty());
        o.on_logged(1200, "K1ABC", BAND, "FT8");
        assert!(calls(&o.tick(1651))[0].ok);
    }

    /// The line the outbox will hold, exactly as the library's own wire test has it.
    #[test]
    fn the_record_serialises_to_the_agreed_wire_names() {
        let mut o = Outcomes::new("w9xyz/p", "EN52wa", "nexus/1.2.3");
        o.on_decoded(990, "CQ K1ABC FN42", -12, BAND, "FT8");
        o.on_keyed(1000, "K1ABC W9XYZ EN52", BAND, "FT8", |_| {
            Some(Score {
                p: 0.5,
                shown: true,
            })
        });
        o.on_keyed(1030, "K1ABC W9XYZ R-12", BAND, "FT8", none);
        o.on_logged(1090, "K1ABC", BAND, "FT8");
        let line = serde_json::to_string(&o.tick(1100)[0]).unwrap();
        assert_eq!(
            line,
            r#"{"kind":"call","v":1,"call":"W9XYZ","app":"nexus/1.2.3","t":1000,"band":"20m","mode":"FT8","me":"EN52","dx":"K1ABC","snr":-12,"snrAge":10,"ntx":2,"init":"me","p":0.5,"shown":true,"ok":true,"logged":true}"#
        );
    }

    /// A band change names a band the engine knows, or none is made: a band the server would
    /// refuse is never recorded.
    #[test]
    fn a_band_click_names_a_known_band_or_makes_no_record() {
        for (band, made) in [
            ("17m", true),
            ("70cm", true),
            ("1.25m", true),
            ("", false),
            ("banana", false),
            ("40m-dx", false),
            (" 20m", false),
            ("20M", false),
            ("123456789", false),
        ] {
            let mut o = outcomes();
            o.on_band_click(1000, "K1ABC", band, "FT8", "spots", "cluster", none);
            let out = o.tick(1000 + 3600);
            assert_eq!(out.len(), usize::from(made), "{band:?}");
        }
    }

    /// The `app` every record carries and the user agent: a prerelease's dots are dropped, so a
    /// beta names itself `nexus/1.26.0-beta6`; a release is its plain version.
    #[test]
    fn the_app_name_drops_the_dots_of_a_prerelease() {
        assert_eq!(app_name("1.26.0-beta.6"), "nexus/1.26.0-beta6");
        assert_eq!(app_name("1.26.0-rc.1.2"), "nexus/1.26.0-rc12");
        assert_eq!(app_name("1.7.0-test1"), "nexus/1.7.0-test1");
        assert_eq!(app_name("1.26.0"), "nexus/1.26.0");
    }

    #[test]
    fn reportable_calls_follow_the_servers_rule() {
        for ok in ["K1ABC", "VP9/K1ABC", "W9XYZ/P", "4X1AB", "K1A"] {
            assert!(is_reportable_call(ok), "{ok}");
        }
        for bad in [
            "k1abc",
            "<...>",
            "K1",
            "KKKKKKKKKKKK1",
            "ABCDE",
            "12345",
            "K1-AB",
            "",
        ] {
            assert!(!is_reportable_call(bad), "{bad}");
        }
        assert_eq!(app_name("1.26.0"), "nexus/1.26.0");
    }
}
