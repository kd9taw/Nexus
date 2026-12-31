//! Made-up stations on a pretend clock. Nothing here opens a socket.
use super::*;
use proptest::prelude::*;
use serde_json::json;

/// The server's clock at the caller's zero.
const T0: i64 = 1_798_710_000_000;

/// The server's stamp `secs` after [`T0`].
fn stamp(secs: i64) -> String {
    let t = T0 / 1000 + secs;
    let (h, m, s) = (t / 3600 % 24, t / 60 % 60, t % 60);
    format!("2026-12-31T{h:02}:{m:02}:{s:02}.123456+00:00")
}

struct List {
    session: Session,
    now: u64,
}

impl List {
    fn new() -> Self {
        let mut session = Session::default();
        session.take(r#"0{"pingInterval":5000,"pingTimeout":5000}"#, 0);
        session.take("40", 0);
        Self { session, now: 0 }
    }
    fn at(&mut self, secs: u64) -> &mut Self {
        self.now = secs * 1000;
        self
    }
    fn say(&mut self, name: &str, mut args: Value) -> &mut Self {
        if args.get("last_update").is_none() {
            args["last_update"] = json!(stamp((self.now / 1000) as i64));
        }
        let step = self
            .session
            .take(&format!("42{}", json!([name, args])), self.now);
        assert_eq!(step, Step::Nothing, "an event asks for nothing to be sent");
        self
    }
    /// A station on the list with a dial, in `mode`.
    fn station(&mut self, sid: &str, call: &str, hz: u64, mode: &str) -> &mut Self {
        self.say(
            "new_connection",
            json!({"sid": sid, "callsign": call, "grid_square": "EN52", "rx_only": false}),
        );
        self.say(
            "freq_change",
            json!({"sid": sid, "callsign": call, "freq": hz, "sideband": "USB"}),
        );
        self.tx(sid, call, mode, false, None)
    }
    fn tx(&mut self, sid: &str, call: &str, mode: &str, on: bool, last: Option<i64>) -> &mut Self {
        self.say(
            "tx_report",
            json!({"sid": sid, "callsign": call, "mode": mode, "transmitting": on,
                   "last_tx": last.map(stamp)}),
        )
    }
    fn heard(&mut self, sid: &str, by: &str, call: &str, mode: &str, snr: f64) -> &mut Self {
        self.say(
            "rx_report",
            json!({"sid": sid, "receiver_callsign": by, "receiver_grid_square": "EN52ab",
                   "callsign": call, "mode": mode, "snr": snr}),
        )
    }
    fn spots(&self) -> Vec<FreedvSpot> {
        self.session.roster.spots(self.now)
    }
    fn calls(&self) -> Vec<String> {
        self.spots().into_iter().map(|s| s.call).collect()
    }
}

const D20: u64 = 14_236_000;

#[test]
fn a_station_that_sends_is_a_spot_and_stays_one_ten_minutes() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2");
    assert!(l.spots().is_empty(), "listed and never sent is no spot");
    l.at(5).tx("a", "K1AAA", "RADEV2", true, None);
    let s = &l.spots()[0];
    assert_eq!(
        (s.call.as_str(), s.freq_hz, s.mode.as_str()),
        ("K1AAA", D20, "RADEV2")
    );
    assert!(s.sending && s.sent_ago.is_none() && s.age_secs() == 0);
    assert_eq!(s.grid.as_deref(), Some("EN52"));
    l.at(65).tx("a", "K1AAA", "RADEV2", false, None);
    l.at(65 + 240);
    let s = &l.spots()[0];
    assert!(!s.sending);
    assert_eq!((s.sent_ago, s.age_secs()), (Some(240), 240));
    l.at(65 + FRESH_SECS - 1);
    assert_eq!(l.calls(), ["K1AAA"]);
    l.at(65 + FRESH_SECS + 1);
    assert!(
        l.spots().is_empty(),
        "gone ten minutes after its last evidence"
    );
}

#[test]
fn the_first_list_brings_what_was_sent_before_we_came() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2")
        .tx("a", "K1AAA", "RADEV2", false, Some(-180));
    l.station("b", "K1BBB", D20, "RADEV2")
        .tx("b", "K1BBB", "RADEV2", false, Some(-3600));
    assert_eq!(l.calls(), ["K1AAA"]);
    assert_eq!(l.spots()[0].sent_ago, Some(180));
}

#[test]
fn a_station_somebody_heard_is_a_spot_with_its_hearers() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2");
    l.station("h", "K9HHH", 7_177_000, "RADEV2");
    l.heard("h", "K9HHH", "K1AAA", "RADEV2", 12.4);
    l.at(30).heard("i", "K9III", "K1AAA", "RADEV2", -3.0);
    let s = l.spots().remove(0);
    assert_eq!(s.freq_hz, D20, "its own dial, not the hearer's");
    let by: Vec<_> = s
        .heard
        .iter()
        .map(|h| (h.call.as_str(), h.snr, h.ago))
        .collect();
    assert_eq!(by, [("K9III", Some(-3), 0), ("K9HHH", Some(12), 30)]);
    assert_eq!(s.heard[0].grid.as_deref(), Some("EN52AB"));
    assert_eq!(s.age_secs(), 0);
    l.at(31).heard("i", "K9III", "K1AAA", "RADEV2", 4.0);
    assert_eq!(
        l.spots()[0].heard.len(),
        2,
        "one line for each hearer, the newest"
    );
}

#[test]
fn a_heard_station_off_the_list_takes_the_hearers_dial() {
    let mut l = List::new();
    l.station("h", "K9HHH", 7_177_000, "RADEV2");
    l.heard("h", "K9HHH", "K1AAA", "RADEV1", 1.0);
    let s = l.spots().remove(0);
    assert_eq!(
        (s.call.as_str(), s.freq_hz, s.mode.as_str()),
        ("K1AAA", 7_177_000, "RADEV1")
    );
    assert_eq!(s.grid, None);
    l.heard("nobody", "K9ZZZ", "K1CCC", "RADEV2", 1.0);
    assert_eq!(l.calls(), ["K1AAA"], "nobody's dial known: no spot");
}

#[test]
fn a_receive_only_station_hears_but_is_never_a_spot() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2");
    l.station("r", "K9RRR", D20, "RADEV2").say(
        "new_connection",
        json!({"sid": "r", "callsign": "K9RRR", "rx_only": true}),
    );
    l.heard("r", "K9RRR", "K1AAA", "RADEV2", 1.0);
    l.heard("a", "K1AAA", "K9RRR", "RADEV2", 1.0);
    l.tx("r", "K9RRR", "RADEV2", true, None);
    assert_eq!(l.calls(), ["K1AAA"]);
    assert_eq!(l.spots()[0].heard[0].call, "K9RRR");
}

#[test]
fn no_mode_and_no_dial_are_no_spot() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "")
        .tx("a", "K1AAA", "", true, None);
    assert!(l.spots().is_empty(), "nobody has named its mode");
    l.heard("h", "K9HHH", "K1AAA", "700D", 1.0);
    assert_eq!(l.spots()[0].mode, "700D", "a report names it");
    l.station("b", "K1BBB", 0, "RADEV2")
        .tx("b", "K1BBB", "RADEV2", true, None);
    l.heard("h", "K9HHH", "K1BBB", "RADEV2", 1.0);
    assert_eq!(
        l.calls(),
        ["K1AAA"],
        "a station that says no dial goes with its reports"
    );
}

/// The station types the word and the server checks it nowhere. FT8, CW or RTTY would open that screen
/// on a click, so a word FreeDV's document does not name stands as plain FREEDV, which opens none.
#[test]
fn only_freedvs_own_modes_keep_their_name() {
    let shown = |mode: &str| {
        let mut l = List::new();
        l.station("a", "K1AAA", D20, mode)
            .tx("a", "K1AAA", mode, true, None);
        l.spots()[0].mode.clone()
    };
    for own in [
        "RADEV1", "RADEV2", "700D", "700E", "1600", "700C", "800XA", "2020",
    ] {
        assert_eq!(shown(own), own);
    }
    for other in ["FT8", "FT4", "CW", "RTTY", "PSK31", "RADEV3"] {
        assert_eq!(shown(other), "FREEDV", "{other}");
    }
}

#[test]
fn a_station_that_leaves_goes_at_once() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2")
        .tx("a", "K1AAA", "RADEV2", true, None);
    // The hearer stays, with a dial of its own: its report alone would still place the station.
    l.station("h", "K9HHH", D20, "RADEV2");
    l.heard("h", "K9HHH", "K1AAA", "RADEV2", 1.0);
    assert_eq!(l.calls(), ["K1AAA"]);
    l.say(
        "remove_connection",
        json!({"sid": "a", "callsign": "K1AAA"}),
    );
    assert!(l.spots().is_empty());
    assert_eq!(l.session.roster.counts(), (1, 0));
}

#[test]
fn a_station_that_changes_band_leaves_its_evidence_behind() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2")
        .tx("a", "K1AAA", "RADEV2", true, None)
        .tx("a", "K1AAA", "RADEV2", false, None);
    l.heard("h", "K9HHH", "K1AAA", "RADEV2", 1.0);
    l.say(
        "freq_change",
        json!({"sid": "a", "callsign": "K1AAA", "freq": D20 + 500}),
    );
    assert_eq!(
        l.spots()[0].freq_hz,
        D20 + 500,
        "a nudge is the same frequency"
    );
    l.say(
        "freq_change",
        json!({"sid": "a", "callsign": "K1AAA", "freq": 7_177_000}),
    );
    assert!(
        l.spots().is_empty(),
        "nothing was sent or heard on the new one"
    );
}

#[test]
fn ages_are_by_the_servers_clock() {
    // The pretend clock starts at 0 and the server says 2026: only differences count.
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2");
    l.at(100).say(
        "rx_report",
        json!({"sid": "h", "receiver_callsign": "K9HHH", "callsign": "K1AAA", "mode": "RADEV2",
               "snr": 3, "last_update": stamp(-20)}),
    );
    assert_eq!(l.spots()[0].heard[0].ago, 120);
}

#[test]
fn a_bulk_update_is_its_events() {
    let mut l = List::new();
    let up = stamp(0);
    let bulk = json!(["bulk_update", [
        ["new_connection", {"sid": "a", "callsign": "k1aaa", "last_update": up}],
        ["freq_change", {"sid": "a", "callsign": "K1AAA", "freq": D20}],
        ["message_update", {"sid": "a", "message": "K1ZZZ"}],
        ["chat_message", {"username": "K1YYY", "content": "hi"}],
        "nonsense",
        ["tx_report", {"sid": "a", "callsign": "K1AAA", "mode": "RADEV2", "transmitting": true}],
    ]]);
    l.session.take(&format!("42{bulk}"), 0);
    assert_eq!(l.calls(), ["K1AAA"]);
    assert_eq!(l.session.roster.counts(), (1, 1));
}

#[test]
fn status_messages_and_chat_are_never_read() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2")
        .tx("a", "K1AAA", "RADEV2", true, None);
    l.say(
        "message_update",
        json!({"sid": "a", "message": "SECRETWORD"}),
    );
    l.say(
        "chat_message",
        json!({"username": "K1BBB", "content": "SECRETWORD"}),
    );
    l.say(
        "qsy_request",
        json!({"sid": "a", "message": "SECRETWORD", "frequency": 1}),
    );
    let held = format!("{:?} {:?}", l.session, l.spots());
    assert!(
        held.contains("K1AAA") && !held.contains("SECRETWORD"),
        "{held}"
    );
}

#[test]
fn fields_that_are_not_what_they_should_be_are_dropped() {
    let mut l = List::new();
    let long = "K1".repeat(5_000);
    for call in ["", "HELLO", "12345", "K1<b>", "K1A A", long.as_str()] {
        l.say(
            "tx_report",
            json!({"sid": "x", "callsign": call, "mode": "RADEV2", "transmitting": true}),
        );
    }
    l.say(
        "tx_report",
        json!({"sid": long, "callsign": "K1AAA", "mode": "RADEV2", "transmitting": true}),
    );
    assert_eq!(l.session.roster.counts(), (0, 0));
    l.station("a", "K1AAA", D20, "RADEV2");
    l.say(
        "new_connection",
        json!({"sid": "a", "callsign": "K1AAA", "grid_square": "<script>"}),
    );
    l.say(
        "rx_report",
        json!({"receiver_callsign": "K9HHH", "receiver_grid_square": "ZZ99",
                             "callsign": "K1AAA", "mode": "<b>", "snr": 1e30}),
    );
    let s = l.spots().remove(0);
    assert_eq!(s.grid.as_deref(), Some("EN52"));
    assert_eq!((&s.heard[0].grid, s.heard[0].snr), (&None, None));
    l.tx("a", "K1AAA", &long, true, None);
    assert_eq!(l.session.roster.stations["a"].mode, None);
}

#[test]
fn the_table_is_bounded() {
    let mut l = List::new();
    for i in 0..MAX_STATIONS + 50 {
        l.say(
            "tx_report",
            json!({"sid": format!("s{i}"), "callsign": format!("K1A{i}"), "mode": "RADEV2"}),
        );
        l.heard("h", "K9HHH", &format!("K2A{i}"), "RADEV2", 1.0);
    }
    assert_eq!(l.session.roster.counts().0, MAX_STATIONS);
    assert_eq!(l.session.roster.reports.len(), MAX_STATIONS);
    for i in 0..100 {
        l.at(i)
            .heard("h", &format!("K9H{i}"), "K2A1", "RADEV2", 1.0);
    }
    let kept = &l.session.roster.reports["K2A1"];
    assert_eq!(kept.len(), MAX_HEARERS);
    assert!(kept.iter().any(|r| r.hearer == "K9H99") && kept.iter().all(|r| r.hearer != "K9H0"));
    l.at(99 + FRESH_SECS + 1).say("tx_report", json!({}));
    assert!(
        l.session.roster.reports.is_empty(),
        "old reports are forgotten"
    );
    let mut s = Session::default();
    s.take(
        &format!(
            "42[\"tx_report\",{{\"x\":\"{}\"}}]",
            "a".repeat(MAX_MESSAGE)
        ),
        0,
    );
    assert_eq!(s.roster.counts(), (0, 0));
}

#[test]
fn the_conversation_is_the_sign_in_and_pongs() {
    let mut s = Session::default();
    assert!(
        !s.is_dead(20_000) && s.is_dead(20_001),
        "nor does it wait on silence"
    );
    assert_eq!(
        s.take(r#"0{"sid":"q","pingInterval":5000,"pingTimeout":5000}"#, 0),
        Step::Send(SIGN_IN)
    );
    assert_eq!(s.signed_in(), None);
    assert_eq!(s.take(r#"40{"sid":"q"}"#, 10), Step::Nothing);
    assert_eq!(s.signed_in(), Some(10));
    assert_eq!(s.take("2", 5_000), Step::Send(PONG));
    assert!(!s.is_settled(3_010), "the list is still coming");
    assert!(s.is_settled(3_011));
    s.take(r#"42["connection_successful"]"#, 20);
    assert!(s.is_settled(20));
    assert!(!s.is_dead(15_000));
    assert!(s.is_dead(15_001), "ten seconds without a ping is dead");
    assert_eq!(s.take(r#"44{"message":"no"}"#, 0), Step::End(End::Refused));
    assert_eq!(s.take("1", 0), Step::End(End::Lost));
    assert_eq!(s.take("41", 0), Step::End(End::Lost));
    let said: Value = serde_json::from_str(&SIGN_IN[2..]).unwrap();
    assert_eq!(said, json!({"role": "view", "protocol_version": 2}));
}

#[test]
fn the_wait_doubles_to_five_minutes_and_starts_over_after_a_good_minute() {
    let mut r = Retry::default();
    let mut waits = |end, up| r.after(end, up, 0.5).as_secs();
    let lost: Vec<u64> = (0..9).map(|_| waits(End::Lost, 0)).collect();
    assert_eq!(lost, [5, 10, 20, 40, 80, 160, 300, 300, 300]);
    assert_eq!(
        waits(End::Lost, 59_999),
        300,
        "a connection that drops at once is no recovery"
    );
    assert_eq!(waits(End::Lost, 60_000), 5);
    let mut r = Retry::default();
    let no: Vec<u64> = (0..6)
        .map(|_| r.after(End::Refused, 0, 0.5).as_secs())
        .collect();
    assert_eq!(no, [60, 120, 240, 480, 900, 900]);
    let spread = |roll| Retry::default().after(End::Refused, 0, roll).as_secs();
    assert_eq!((spread(0.0), spread(1.0)), (48, 72));
}

#[test]
fn a_spot_ages_without_news() {
    let mut l = List::new();
    l.station("a", "K1AAA", D20, "RADEV2")
        .tx("a", "K1AAA", "RADEV2", false, Some(-30));
    l.heard("h", "K9HHH", "K1AAA", "RADEV2", 1.0);
    let s = l.spots().remove(0);
    let later = s.aged(580).unwrap();
    assert_eq!((later.sent_ago, later.heard[0].ago), (None, 580));
    assert_eq!(s.aged(FRESH_SECS), None);
}

#[test]
fn stamps() {
    assert_eq!(utc_ms("1970-01-01T00:00:00+00:00"), Some(0));
    assert_eq!(
        utc_ms("2024-02-29T12:00:00.5+00:00"),
        Some(1_709_208_000_000)
    );
    assert_eq!(utc_ms("2026-12-31T00:00:01Z"), Some(1_798_675_201_000));
    for bad in [
        "",
        "yesterday",
        "2026-13-01T00:00:00Z",
        "2026-12-31T00:00:00+05:00",
        "2026-12-31T00:00:00",
    ] {
        assert_eq!(utc_ms(bad), None, "{bad}");
    }
}

proptest! {
    #[test]
    fn no_message_panics(text in "\\PC*", head in "(0|1|2|40|41|42|44)?") {
        let mut s = Session::default();
        s.take(&format!("{head}{text}"), 0);
        s.roster.spots(1);
        let _ = utc_ms(&text);
    }

    #[test]
    fn no_event_panics(
        name in "(bulk_update|new_connection|remove_connection|tx_report|rx_report|freq_change)",
        key in "(sid|callsign|receiver_callsign|freq|snr|mode|last_tx|last_update|grid_square)",
        word in "\\PC{0,30}", n in any::<f64>(), pick in 0..4,
    ) {
        let v = match pick { 0 => json!(word), 1 => json!(n), 2 => Value::Null, _ => json!([[word]]) };
        let mut args = json!({"sid": "a", "callsign": "K1AAA", "receiver_callsign": "K9HHH",
            "freq": 14_236_000, "mode": "RADEV2", "transmitting": true, "last_update": stamp(0)});
        args[key.as_str()] = v;
        let mut s = Session::default();
        for now in [0, u64::MAX] {
            s.take(&format!("42{}", json!([name, args])), now);
            s.roster.spots(now);
        }
    }
}
