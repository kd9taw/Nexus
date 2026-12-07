//! Nexus's spots on a Flex radio's panadapter: what the plan sends for an offer (pure, on a
//! made-up clock), and what reaches the SmartSDR simulator (`tempo-flexsim`) over real TCP on
//! loopback, read back from the simulator's own log as exact wire text.

use std::time::Duration;

use tempo_flexsim::session::{Item, Pattern, Rule};
use tempo_flexsim::{Config as SimConfig, Fault, Session as SimSession, Simulator};
use tempo_net::flex::encode::Station;
use tempo_net::flex::session;

use super::*;
use crate::flex::STATION;

/// The longest any one expected thing may take here.
const WAIT: Duration = Duration::from_secs(10);

/// The Needed board's colour for a new one.
const MAGENTA: u32 = 0xFFF2_3EC0;

fn spot(call: &str, hz: i64, heard_unix: i64) -> PanadapterSpot {
    PanadapterSpot {
        call: call.into(),
        hz,
        mode: "CW".into(),
        argb: MAGENTA,
        text: "New one".into(),
        heard_unix,
    }
}

/// The `n`th of a run of callsigns: `K1AAA`, `K1AAB`, …
fn nth(n: i64) -> String {
    let letter = |k: i64| char::from(b'A' + u8::try_from(k % 26).expect("below 26"));
    format!("K1{}{}{}", letter(n / 676), letter(n / 26), letter(n))
}

fn offer(generation: u64, spots: Vec<PanadapterSpot>) -> PanadapterSpots {
    PanadapterSpots {
        generation,
        spots: spots.into(),
    }
}

/// The wire text of each op: a remove by its index, `-` for one with none.
fn texts(ops: &[Op]) -> Vec<String> {
    ops.iter()
        .map(|op| match op {
            Op::Subscribe => "sub spot all".to_string(),
            Op::Remove(_, index) => format!("spot remove {index}"),
            Op::Forget(call) => format!("- {call}"),
            Op::Add(up) => render(&up.command()).unwrap().text().to_string(),
        })
        .collect()
}

fn up(call: &str, hz: i64) -> Up {
    Up::of(&spot(call, hz, 0)).expect("a spot that can go out")
}

/// A state with `offer` made and renewed at `at`, and ours `shown` (each with its index) since
/// `since`.
fn state(
    offer: Option<PanadapterSpots>,
    at: Instant,
    shown: &[(Up, u32)],
    since: Instant,
) -> State {
    State {
        offer,
        renewed: Some(at),
        shown: shown
            .iter()
            .map(|(u, index)| {
                (
                    u.call.as_str().to_string(),
                    Shown {
                        up: u.clone(),
                        index: Some(*index),
                        since,
                    },
                )
            })
            .collect(),
        subscribed: at.checked_sub(SETTLE),
        // The radio reports its spots: the gate before that has its own test.
        reported: true,
        ..State::default()
    }
}

/// The radio's status as it reports `s`'s spots: each index Nexus's.
fn nexus(s: &State) -> Radio {
    s.shown
        .values()
        .filter_map(|shown| shown.index)
        .map(|index| {
            let spot = SpotDelta {
                source: Some(SPOT_SOURCE.into()),
                ..SpotDelta::default()
            };
            (index, spot)
        })
        .collect()
}

/// The plan, the radio reporting every one of ours as Nexus's.
fn planned(s: &State, now: Instant, now_unix: i64) -> Vec<Op> {
    plan(s, &nexus(s), now, now_unix)
}

const K1ABC: &str = "spot add rx_freq=14.025000 callsign=K1ABC mode=CW color=#FFF23EC0 \
                     source=Nexus lifetime_seconds=900 comment=New\u{7f}one trigger_action=None";
const W1AW: &str = "spot add rx_freq=7.030000 callsign=W1AW mode=CW color=#FFF23EC0 \
                    source=Nexus lifetime_seconds=900 comment=New\u{7f}one trigger_action=None";

// ── The plan, on a made-up clock ─────────────────────────────────────────────────────────────

/// ⭐ An offer puts up each spot as the documented `spot add`, with a lifetime and the trigger
/// action off; nothing at all goes out while the switch is off. CONTROL: one already up is not
/// sent again.
#[test]
fn an_offer_puts_each_spot_up_and_no_offer_sends_nothing() {
    let t = Instant::now();
    let now = 1_000_000;
    let two = offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    );
    assert!(planned(&state(None, t, &[], t), t, now).is_empty(), "off");
    assert_eq!(
        texts(&planned(&state(Some(two.clone()), t, &[], t), t, now)),
        [K1ABC, W1AW]
    );
    assert_eq!(
        texts(&planned(
            &state(Some(two), t, &[(up("K1ABC", 14_025_000), 37)], t),
            t,
            now
        )),
        [W1AW],
        "control: K1ABC is up already"
    );
}

/// What goes, goes first, by the index the radio gave it: a spot no longer offered is removed
/// before anything is put up, so the panadapter never holds more than the cap; one that moved is
/// removed and put up again; one unchanged is left.
#[test]
fn what_goes_is_removed_first_and_what_moved_is_put_up_again() {
    let t = Instant::now();
    let now = 1_000_000;
    let shown = [
        (up("K1ABC", 14_025_000), 3),
        (up("W1AW", 7_030_000), 4),
        (up("N0CALL", 3_530_000), 5),
    ];
    let next = offer(
        2,
        vec![
            spot("K1ABC", 14_025_000, now),
            spot("W1AW", 7_031_000, now),
            spot("G3XYZ", 21_025_000, now),
        ],
    );
    let ops = texts(&planned(&state(Some(next), t, &shown, t), t, now));
    assert_eq!(&ops[..2], ["spot remove 5", "spot remove 4"], "{ops:?}");
    assert_eq!(ops.len(), 4, "{ops:?}");
    assert!(ops[2].contains("callsign=W1AW") && ops[2].contains("rx_freq=7.031000"));
    assert!(ops[3].contains("callsign=G3XYZ"));
}

/// A spot comes off once its station has not been heard for fifteen minutes. CONTROL: one heard a
/// second inside that stays.
#[test]
fn a_spot_comes_off_once_its_station_has_not_been_heard_for_fifteen_minutes() {
    let t = Instant::now();
    let now = 1_000_000;
    let shown = [(up("K1ABC", 14_025_000), 7)];
    let at = |heard| offer(1, vec![spot("K1ABC", 14_025_000, heard)]);
    assert_eq!(
        texts(&planned(
            &state(Some(at(now - MAX_AGE_SECS - 1)), t, &shown, t),
            t,
            now
        )),
        ["spot remove 7"]
    );
    assert!(
        planned(&state(Some(at(now - MAX_AGE_SECS)), t, &shown, t), t, now).is_empty(),
        "control: still inside the window"
    );
}

/// ⭐ Every one of ours comes off when the offer is withdrawn (the switch off) or lapses (the radio
/// loop stopped renewing it: another radio in use); one whose index the radio never named is only
/// forgotten, and leaves by its lifetime.
#[test]
fn an_offer_withdrawn_or_lapsed_takes_ours_down() {
    let t = Instant::now();
    let now = 1_000_000;
    let shown = [(up("K1ABC", 14_025_000), 1), (up("W1AW", 7_030_000), 2)];
    let o = offer(1, vec![spot("K1ABC", 14_025_000, now)]);
    let off = state(None, t, &shown, t);
    assert_eq!(
        texts(&planned(&off, t, now)),
        ["spot remove 1", "spot remove 2"]
    );
    let lapsed = state(Some(o.clone()), t, &shown, t);
    assert_eq!(
        texts(&planned(&lapsed, t + LEASE, now)),
        ["spot remove 1", "spot remove 2"]
    );
    assert_eq!(
        texts(&planned(&lapsed, t + LEASE - Duration::from_millis(1), now)),
        ["spot remove 2"],
        "control: inside the lease only W1AW goes"
    );
    let mut lost = state(None, t, &shown, t);
    lost.shown.get_mut("W1AW").unwrap().index = None;
    assert_eq!(texts(&planned(&lost, t, now)), ["spot remove 1", "- W1AW"]);
}

/// One still wanted is put up again before the radio's lifetime takes it: removed and added at
/// [`REFRESH`], never before. The refresh comes before the lifetime runs out.
#[test]
fn a_spot_still_wanted_is_put_up_again_before_its_lifetime_is_over() {
    assert!(REFRESH < Duration::from_secs(u64::from(LIFETIME_SECS)));
    let t = Instant::now();
    let now = 1_000_000;
    let o = offer(1, vec![spot("K1ABC", 14_025_000, now)]);
    let shown = [(up("K1ABC", 14_025_000), 9)];
    let s = state(Some(o), t + REFRESH, &shown, t);
    assert!(
        planned(&s, t + REFRESH - Duration::from_millis(1), now).is_empty(),
        "control: not yet due"
    );
    assert_eq!(
        texts(&planned(&s, t + REFRESH, now)),
        ["spot remove 9", K1ABC]
    );
}

/// At most the cap go up, the best first, one per call; a call that is not a callsign, and a
/// frequency no radio has, are never sent.
#[test]
fn at_most_the_cap_go_the_best_first_one_per_call() {
    let t = Instant::now();
    let now = 1_000_000;
    let mut spots: Vec<PanadapterSpot> = (0..i64::try_from(TCI_SPOTS_MAX).unwrap() + 20)
        .map(|n| spot(&nth(n), 14_000_000 + n * 1_000, now))
        .collect();
    spots.insert(0, spot("K1AAA", 7_000_000, now));
    spots.insert(0, spot("not a call", 7_001_000, now));
    spots.insert(0, spot("W1AW", 0, now));
    let ops = planned(&state(Some(offer(1, spots)), t, &[], t), t, now);
    assert_eq!(ops.len(), TCI_SPOTS_MAX);
    let first = texts(&ops[..1]);
    assert!(
        first[0].contains("callsign=K1AAA") && first[0].contains("rx_freq=7.000000"),
        "{first:?}"
    );
    assert!(texts(&ops)
        .iter()
        .all(|t| !t.contains("W1AW") && !t.contains("not")));
}

/// Nothing goes up before the radio took `sub spot all`, nor for a [`SETTLE`] after it (its report
/// of the spots already up may follow the reply); a refused subscription is not asked again for
/// [`REFUSED_WAIT`]. CONTROL: settled, the spots go up.
#[test]
fn the_subscription_comes_first_and_the_spots_a_settle_after_it() {
    let t = Instant::now();
    let now = 1_000_000;
    let o = offer(1, vec![spot("K1ABC", 14_025_000, now)]);
    let mut s = state(Some(o), t, &[], t);
    s.subscribed = None;
    assert_eq!(texts(&planned(&s, t, now)), ["sub spot all"]);
    s.subscribe_after = Some(t + REFUSED_WAIT);
    assert!(planned(&s, t, now).is_empty(), "refused: asked again later");
    s.subscribed = Some(t);
    assert!(planned(&s, t, now).is_empty(), "not settled");
    assert_eq!(texts(&planned(&s, t + SETTLE, now)), [K1ABC], "control");
}

/// A station another program shows on the same frequency is not put up (the `spot add` would
/// take that program's spot over), nor is one whose source the radio did not report. CONTROL: the
/// same call on another frequency, and the same spot reported as Nexus's, go up.
#[test]
fn a_station_another_program_shows_is_not_put_up() {
    let t = Instant::now();
    let now = 1_000_000;
    let o = offer(1, vec![spot("K1ABC", 14_025_000, now)]);
    let s = state(Some(o), t, &[], t);
    let radio = |mhz: f64, source: Option<&str>| -> Radio {
        let spot = SpotDelta {
            rx_freq_mhz: Some(mhz),
            callsign: Some("k1abc".into()),
            source: source.map(str::to_string),
            ..SpotDelta::default()
        };
        [(5, spot)].into_iter().collect()
    };
    assert!(plan(&s, &radio(14.025, Some("Cluster")), t, now).is_empty());
    assert!(plan(&s, &radio(14.025, None), t, now).is_empty());
    assert_eq!(
        texts(&plan(&s, &radio(14.026, Some("Cluster")), t, now)),
        [K1ABC]
    );
    assert_eq!(
        texts(&plan(&s, &radio(14.025, Some("Nexus")), t, now)),
        [K1ABC]
    );
}

/// One of ours comes off by its index only while the radio reports that index as Nexus's: one it
/// does not report is held for [`CONFIRM`] (its status may still be on the way), then forgotten;
/// one reported as another program's is forgotten at once. Nothing is sent for either.
#[test]
fn only_an_index_the_radio_reports_as_nexuss_is_removed() {
    let t = Instant::now();
    let now = 1_000_000;
    let s = state(None, t, &[(up("K1ABC", 14_025_000), 3)], t);
    assert_eq!(texts(&planned(&s, t, now)), ["spot remove 3"], "control");
    let none = Radio::new();
    assert!(plan(&s, &none, t, now).is_empty(), "unconfirmed: held");
    assert_eq!(texts(&plan(&s, &none, t + CONFIRM, now)), ["- K1ABC"]);
    let theirs: Radio = [(
        3,
        SpotDelta {
            source: Some("Cluster".into()),
            ..SpotDelta::default()
        },
    )]
    .into_iter()
    .collect();
    assert_eq!(texts(&plan(&s, &theirs, t, now)), ["- K1ABC"]);
    // Past the radio's own lifetime the radio has dropped it: forgotten, never removed.
    let old = t + Duration::from_secs(u64::from(LIFETIME_SECS));
    assert_eq!(texts(&plan(&s, &none, old, now)), ["- K1ABC"]);
}

/// A call the radio refused waits [`REFUSED_WAIT`] and holds back nothing else. CONTROL: past the
/// wait it is asked again.
#[test]
fn a_refused_call_waits_and_holds_back_nothing_else() {
    let t = Instant::now();
    let now = 1_000_000;
    let o = offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    );
    let mut s = state(Some(o), t, &[], t);
    s.refused.insert("K1ABC".into(), t + REFUSED_WAIT);
    assert_eq!(texts(&planned(&s, t, now)), [W1AW]);
    s.renewed = Some(t + REFUSED_WAIT);
    assert_eq!(texts(&planned(&s, t + REFUSED_WAIT, now)), [K1ABC, W1AW]);
}

/// The radio reporting one of ours with a trigger action other than `None` is found; `None` in
/// any case, or no trigger action reported, is not. Once stopped, the plan only takes ours down.
#[test]
fn a_trigger_action_on_is_found_and_stops_the_spots() {
    let t = Instant::now();
    let now = 1_000_000;
    let o = offer(1, vec![spot("K1ABC", 14_025_000, now)]);
    let mut s = state(Some(o), t, &[(up("K1ABC", 14_025_000), 3)], t);
    let with = |action: Option<&str>| -> Radio {
        let spot = SpotDelta {
            source: Some(SPOT_SOURCE.into()),
            trigger_action: action.map(str::to_string),
            ..SpotDelta::default()
        };
        [(3, spot)].into_iter().collect()
    };
    assert_eq!(
        trigger_on(&s, &with(Some("Tune")), t).as_deref(),
        Some("Tune")
    );
    assert_eq!(trigger_on(&s, &with(Some("none")), t), None);
    assert_eq!(trigger_on(&s, &with(Some("None")), t), None);
    assert_eq!(trigger_on(&s, &with(None), t), None);
    assert!(planned(&s, t, now).is_empty(), "control: up and wanted");
    s.stopped = true;
    assert_eq!(texts(&planned(&s, t, now)), ["spot remove 3"]);
}

/// Until the radio has reported one of ours, one spot goes up on the session: one before the
/// first add, none after it, whether that spot is still up or already forgotten. CONTROL:
/// reported, all of them go up.
#[test]
fn until_the_radio_reports_one_of_ours_one_spot_goes_up_on_the_session() {
    let t = Instant::now();
    let now = 1_000_000;
    let two = offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    );
    let mut s = state(Some(two.clone()), t, &[], t);
    s.reported = false;
    assert_eq!(texts(&plan(&s, &Radio::new(), t, now)), [K1ABC]);
    s.probe = Some((Some(1), t));
    assert!(
        plan(&s, &Radio::new(), t, now).is_empty(),
        "the first spot already forgotten"
    );
    let mut s = state(Some(two.clone()), t, &[(up("K1ABC", 14_025_000), 1)], t);
    s.reported = false;
    s.probe = Some((Some(1), t));
    assert!(
        plan(&s, &Radio::new(), t, now).is_empty(),
        "K1ABC unreported"
    );
    s.reported = true;
    assert_eq!(texts(&planned(&s, t, now)), [W1AW], "control");
}

/// The radio's spots status is judged by the session's first spot: reported with a source, it
/// reports spots at once; unreported, reported without a source, or with no index, for a
/// [`CONFIRM`], it does not, even once that spot is no longer among ours; before that, not known.
/// Judged so, the plan puts nothing up and takes nothing down by index.
#[test]
fn a_radio_that_does_not_report_ours_is_found_and_gets_nothing_more() {
    let t = Instant::now();
    let now = 1_000_000;
    let o = offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    );
    let mut s = state(Some(o), t, &[(up("K1ABC", 14_025_000), 1)], t);
    s.reported = false;
    s.probe = Some((Some(1), t));
    let with = |source: Option<&str>| -> Radio {
        let spot = SpotDelta {
            source: source.map(str::to_string),
            ..SpotDelta::default()
        };
        [(1, spot)].into_iter().collect()
    };
    let later = t + CONFIRM;
    assert_eq!(reports_spots(&s, &with(Some("Nexus")), t), Some(true));
    assert_eq!(reports_spots(&s, &with(Some("Cluster")), t), Some(true));
    assert_eq!(reports_spots(&s, &Radio::new(), t), None, "not yet");
    assert_eq!(reports_spots(&s, &with(None), t), None, "not yet");
    assert_eq!(reports_spots(&s, &Radio::new(), later), Some(false));
    assert_eq!(reports_spots(&s, &with(None), later), Some(false));
    let blind = State {
        probe: Some((None, t)),
        ..State::default()
    };
    assert_eq!(reports_spots(&blind, &Radio::new(), t), None, "not yet");
    assert_eq!(reports_spots(&blind, &Radio::new(), later), Some(false));
    let forgotten = State {
        probe: Some((Some(1), t)),
        ..State::default()
    };
    assert_eq!(reports_spots(&forgotten, &with(None), later), Some(false));
    assert_eq!(reports_spots(&State::default(), &Radio::new(), later), None);
    s.no_status = true;
    s.renewed = Some(later);
    assert_eq!(texts(&plan(&s, &with(None), later, now)), ["- K1ABC"]);
    assert!(
        plan(&s, &Radio::new(), t, now).is_empty(),
        "held, never removed"
    );
}

/// The radio's reply names the spot's index (`R<seq>|0|<index>`); a reply with none is no index.
#[test]
fn the_index_is_read_from_the_reply() {
    let reply = |message: &str| Reply {
        seq: 1,
        code: 0,
        message: message.into(),
    };
    assert_eq!(index_of(&reply("37")), Some(37));
    assert_eq!(index_of(&reply(" 12|debug")), Some(12));
    assert_eq!(index_of(&reply("")), None);
    assert_eq!(index_of(&reply("x")), None);
}

// ── Against the simulator ────────────────────────────────────────────────────────────────────

/// `pattern` answered by `rules`, each in turn (then the last again).
fn rules(pattern: &str, answers: &[(&str, &str)]) -> (Pattern, Vec<Rule>) {
    (
        Pattern::Prefix(pattern.to_string()),
        answers
            .iter()
            .map(|(code, message)| Rule {
                code: (*code).to_string(),
                message: (*message).to_string(),
                items: Vec::new(),
            })
            .collect(),
    )
}

/// `command` exactly, answered with `code` and `message`, then the status `lines`.
fn exact(command: &str, code: &str, message: &str, lines: &[&str]) -> (Pattern, Vec<Rule>) {
    (
        Pattern::Exact(command.to_string()),
        vec![Rule {
            code: code.to_string(),
            message: message.to_string(),
            items: lines.iter().map(|l| Item::Send((*l).to_string())).collect(),
        }],
    )
}

/// The radio's status for one of Nexus's spots: what a radio that took `trigger_action=None`
/// reports.
fn ours(index: &str) -> String {
    format!("S0|spot {index} source=Nexus trigger_action=None")
}

/// The bundled session, its `sub spot all` answered with `subscribed` (each a status line, the
/// spots already up), its `spot add` answered with indexes 1, 2, 3, … (or as `add` says), each
/// reported as Nexus's, and its `spot remove <index>` with success and the removal, then `more`.
fn sim_with(
    add: &[(&str, &str)],
    subscribed: &[&str],
    more: Vec<(Pattern, Vec<Rule>)>,
    faults: Vec<Fault>,
) -> Simulator {
    let mut s = SimSession::v4_gui_client();
    s.rules.push(exact("sub spot all", "0", "", subscribed));
    s.rules.push((
        Pattern::Prefix("spot add ".to_string()),
        add.iter()
            .map(|(code, message)| Rule {
                code: (*code).to_string(),
                message: (*message).to_string(),
                items: if *code == "0" {
                    vec![Item::Send(ours(message))]
                } else {
                    Vec::new()
                },
            })
            .collect(),
    ));
    s.rules.push(rules("spot remove ", &[("0", "")]));
    for (code, index) in add {
        if *code == "0" {
            let remove = format!("spot remove {index}");
            s.rules
                .retain(|(p, _)| *p != Pattern::Exact(remove.clone()));
            s.rules.push(exact(
                &remove,
                "0",
                "",
                &[&format!("S0|spot {index} removed")],
            ));
        }
    }
    for r in more {
        s.rules.retain(|(p, _)| *p != r.0);
        s.rules.push(r);
    }
    Simulator::start(
        s,
        SimConfig {
            faults,
            keepalive_timeout: Duration::from_secs(120),
            ..SimConfig::default()
        },
    )
    .expect("the simulator starts")
}

fn sim(add: &[(&str, &str)]) -> Simulator {
    sim_with(add, &[], Vec::new(), Vec::new())
}

fn daemon(sim: &Simulator) -> FlexDaemon {
    let mut c = session::Config::new(Station::new(STATION).unwrap());
    c.unkey_deadline_ms = 1500;
    c.teardown_timeout_ms = 1000;
    FlexDaemon::start_with(sim.tcp_addr(), 0, c).expect("the daemon starts")
}

/// The spot commands on the wire, in order.
fn spot_commands(sim: &Simulator) -> Vec<String> {
    sim.commands()
        .into_iter()
        .filter(|c| c.starts_with("spot "))
        .collect()
}

/// Renew `o` as the radio loop does, every 20 ms, for `ms`.
fn renew(d: &FlexDaemon, o: &Option<PanadapterSpots>, ms: u64) {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until {
        d.offer_spots(o.clone());
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Renew `o` until `done` holds on the simulator, at most [`WAIT`].
fn renew_until(
    d: &FlexDaemon,
    o: &Option<PanadapterSpots>,
    sim: &Simulator,
    what: &str,
    done: impl Fn(&[String]) -> bool,
) {
    renew_within(d, o, sim, what, WAIT, done);
}

/// Renew `o` until `done` holds on the simulator, at most `limit`.
fn renew_within(
    d: &FlexDaemon,
    o: &Option<PanadapterSpots>,
    sim: &Simulator,
    what: &str,
    limit: Duration,
    done: impl Fn(&[String]) -> bool,
) {
    let until = Instant::now() + limit;
    while !done(&spot_commands(sim)) {
        assert!(
            Instant::now() < until,
            "timed out waiting for {what}: {:?}",
            spot_commands(sim)
        );
        renew(d, o, 20);
    }
}

/// ⭐ PROMISE 1 and 2 on the wire: with the switch on, each spot goes up as the exact documented
/// `spot add`; withdrawn, each comes off by the index the radio gave it; and the client's close
/// takes down what is still up, by index, before the session ends. CONTROL: nothing goes out
/// before the first offer.
#[test]
fn spots_go_up_as_spot_add_and_come_off_by_index_and_at_close() {
    let sim = sim(&[("0", "1"), ("0", "2"), ("0", "3")]);
    let d = daemon(&sim);
    renew(&d, &None, 200);
    assert!(spot_commands(&sim).is_empty(), "control: the switch is off");
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, &sim, "two spots up", |c| c.len() >= 2);
    assert_eq!(spot_commands(&sim), [K1ABC, W1AW]);
    let one = Some(offer(2, vec![spot("W1AW", 7_030_000, now)]));
    renew_until(&d, &one, &sim, "K1ABC off", |c| c.len() >= 3);
    assert_eq!(spot_commands(&sim)[2], "spot remove 1");
    let three = Some(offer(
        3,
        vec![spot("W1AW", 7_030_000, now), spot("G3XYZ", 21_025_000, now)],
    ));
    renew_until(&d, &three, &sim, "G3XYZ up", |c| c.len() >= 4);
    assert!(spot_commands(&sim)[3].contains("callsign=G3XYZ"));
    drop(d);
    let after = spot_commands(&sim);
    assert_eq!(after.len(), 6, "{after:?}");
    let mut removed = after[4..].to_vec();
    removed.sort();
    assert_eq!(
        removed,
        ["spot remove 2", "spot remove 3"],
        "both of ours, at close"
    );
}

/// ⭐ PROMISE 2 and 3: a radio that refuses every spot is asked once for each, not once a tick, and
/// the session lives on: the CAT it carries still answers. CONTROL: the same
/// offer to a radio that takes spots puts both up at once.
#[test]
fn a_refused_spot_is_not_asked_again_at_once_and_never_ends_the_session() {
    let sim = sim(&[("50000015", "")]);
    let d = daemon(&sim);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, &sim, "the first try", |c| !c.is_empty());
    renew(&d, &two, 2_500);
    assert_eq!(
        spot_commands(&sim),
        [K1ABC, W1AW],
        "one try each, then a minute's wait"
    );
    assert!(d.is_alive(), "a refused spot never ends the session");
    let before = sim.commands().len();
    assert!(
        d.session().request(Command::Info, REPLY_WAIT).is_ok(),
        "the session still carries commands"
    );
    assert!(sim.commands().len() > before);

    let ok = self::sim(&[("0", "1"), ("0", "2")]);
    let d2 = daemon(&ok);
    renew_until(&d2, &two, &ok, "control: both up", |c| c.len() >= 2);
    assert_eq!(spot_commands(&ok), [K1ABC, W1AW]);
}

/// ⭐ PROMISE 3: putting spots up and taking them down sends nothing but `sub spot all` (once),
/// `spot add` and `spot remove`; nothing that tunes, keys, or changes a mode, and every spot goes
/// up with the trigger action off. Measured against the same session with the switch never on.
#[test]
fn spots_send_nothing_but_spot_commands() {
    let quiet = sim(&[("0", "1")]);
    let d = daemon(&quiet);
    renew(&d, &None, 300);
    drop(d);
    let baseline: Vec<String> = quiet
        .commands()
        .into_iter()
        .filter(|c| c != "ping")
        // Each daemon's UDP port is the OS's choice.
        .map(|c| {
            if c.starts_with("client udpport ") {
                "client udpport".into()
            } else {
                c
            }
        })
        .collect();

    let busy = sim(&[("0", "1"), ("0", "2")]);
    let d = daemon(&busy);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, &busy, "both up", |c| c.len() >= 2);
    renew(&d, &None, 300);
    drop(d);
    let all: Vec<String> = busy
        .commands()
        .into_iter()
        .filter(|c| c != "ping")
        // Each daemon's UDP port is the OS's choice.
        .map(|c| {
            if c.starts_with("client udpport ") {
                "client udpport".into()
            } else {
                c
            }
        })
        .collect();
    let spotting = |c: &&String| c.starts_with("spot ") || c.as_str() == "sub spot all";
    let others: Vec<&String> = all.iter().filter(|c| !spotting(c)).collect();
    assert_eq!(
        others,
        baseline.iter().collect::<Vec<_>>(),
        "nothing else changed"
    );
    let spots: Vec<&String> = all.iter().filter(spotting).collect();
    assert_eq!(spots.len(), 5, "{spots:?}");
    assert_eq!(spots[0], "sub spot all", "once, before the first spot");
    for c in &spots[1..] {
        assert!(
            c.starts_with("spot remove ")
                || (c.starts_with("spot add ") && c.ends_with(" trigger_action=None")),
            "{c}"
        );
    }
}

// ── Another program's spots, and what the radio reports of ours ──────────────────────────────

const K1ABC_CLUSTER: &str =
    "S0|spot 5 rx_freq=14.025000 callsign=K1ABC source=Cluster lifetime_seconds=0";

/// ⭐ Another program's spot is never rewritten or removed. FlexRadio's `TCPIP-spot`: "Adding a new
/// spot with the same RX Frequency and Callsign will simply update the existing Spot's fields";
/// so with K1ABC already up from another program on the same frequency, a `spot add` for it would
/// take that spot over (the radio answers with its index, 5) and a later `spot remove 5` would
/// delete it. Nexus sends neither: the station is on the panadapter already. CONTROL: W1AW, which
/// no one else shows, goes up and, the radio reporting it as Nexus's, comes off at switch-off.
#[test]
fn another_programs_spot_on_the_same_call_and_frequency_is_never_touched() {
    let sim = sim_with(
        &[("0", "6")],
        &[K1ABC_CLUSTER],
        vec![exact(
            K1ABC,
            "0",
            "5",
            &["S0|spot 5 source=Nexus lifetime_seconds=900 trigger_action=None"],
        )],
        Vec::new(),
    );
    let d = daemon(&sim);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, &sim, "W1AW up", |c| c.iter().any(|c| c == W1AW));
    renew(&d, &two, 1_500);
    assert_eq!(spot_commands(&sim), [W1AW], "K1ABC is the other program's");
    renew_until(&d, &None, &sim, "W1AW off", |c| {
        c.iter().any(|c| c == "spot remove 6")
    });
    renew(&d, &None, 500);
    drop(d);
    assert_eq!(
        spot_commands(&sim),
        [W1AW, "spot remove 6"],
        "nothing for index 5, ever"
    );
}

/// ⭐ An index the radio no longer reports as Nexus's is never removed: the radio dropped ours (its
/// lifetime, a restart) and gave the index to another program's spot. W1AW, still wanted, may be
/// put up again meanwhile, and the radio gives that one index 2. CONTROL: the previous test's
/// W1AW, still reported as Nexus's, is removed.
#[test]
fn an_index_the_radio_gave_to_another_programs_spot_is_not_removed() {
    let reused = Rule {
        code: "0".into(),
        message: "1".into(),
        items: [
            ours("1"),
            "S0|spot 1 removed".into(),
            "S0|spot 1 rx_freq=21.025000 callsign=G3XYZ source=Cluster".into(),
        ]
        .into_iter()
        .map(Item::Send)
        .collect(),
    };
    let again = Rule {
        code: "0".into(),
        message: "2".into(),
        items: vec![Item::Send(ours("2"))],
    };
    let sim = sim_with(
        &[],
        &[],
        vec![
            (Pattern::Exact(W1AW.into()), vec![reused, again]),
            exact("spot remove 1", "0", "", &["S0|spot 1 removed"]),
            exact("spot remove 2", "0", "", &["S0|spot 2 removed"]),
        ],
        Vec::new(),
    );
    let d = daemon(&sim);
    let now = unix_now();
    let one = Some(offer(1, vec![spot("W1AW", 7_030_000, now)]));
    renew_until(&d, &one, &sim, "W1AW up", |c| c.iter().any(|c| c == W1AW));
    let until = Instant::now() + WAIT;
    while d
        .session()
        .read(|s| s.model.spots.get(&1).and_then(|s| s.source.clone()) != Some("Cluster".into()))
    {
        assert!(
            Instant::now() < until,
            "the index never went to the other program"
        );
        renew(&d, &one, 20);
    }
    renew(&d, &None, 1_500);
    drop(d);
    let sent = spot_commands(&sim);
    assert_eq!(sent[0], W1AW);
    assert!(
        !sent.iter().any(|c| c == "spot remove 1"),
        "index 1 is not ours any more: {sent:?}"
    );
}

/// ⭐ A radio that reports one of ours with its trigger action on (it did not take `None`, so a
/// click would tune a slice) gets it removed at once, and no spot is sent again on this session,
/// whatever is offered. CONTROL: the first test's spots, reported with `None`, stay up until the
/// switch goes off.
#[test]
fn a_spot_the_radio_reports_with_its_trigger_action_on_comes_off_and_no_more_are_sent() {
    let sim = sim_with(
        &[],
        &[],
        vec![
            exact(
                K1ABC,
                "0",
                "1",
                &["S0|spot 1 rx_freq=14.025000 callsign=K1ABC source=Nexus trigger_action=Tune"],
            ),
            exact("spot remove 1", "0", "", &["S0|spot 1 removed"]),
        ],
        Vec::new(),
    );
    let d = daemon(&sim);
    let now = unix_now();
    let one = Some(offer(1, vec![spot("K1ABC", 14_025_000, now)]));
    renew_until(&d, &one, &sim, "K1ABC off again", |c| {
        c.iter().any(|c| c == "spot remove 1")
    });
    let more = Some(offer(
        2,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew(&d, &more, 2_500);
    assert_eq!(spot_commands(&sim), [K1ABC, "spot remove 1"]);
    assert!(d.is_alive(), "the session goes on");
}

/// ⭐ A refused spot holds back neither the spots after it nor the switch-off: W1AW goes up in the
/// same pass as K1ABC's refusal, K1ABC is not asked again at once, and the switch going off
/// inside the refusal's wait takes W1AW down within a couple of seconds.
#[test]
fn a_refused_spot_holds_back_neither_the_spots_after_it_nor_the_switch_off() {
    let sim = sim_with(
        &[("0", "2")],
        &[],
        vec![exact(K1ABC, "50000015", "", &[])],
        Vec::new(),
    );
    let d = daemon(&sim);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, &sim, "W1AW up after K1ABC's refusal", |c| {
        c.iter().any(|c| c == W1AW)
    });
    renew(&d, &two, 1_500);
    assert_eq!(spot_commands(&sim), [K1ABC, W1AW], "K1ABC asked once");
    renew_within(
        &d,
        &None,
        &sim,
        "W1AW off at switch-off",
        Duration::from_millis(2_500),
        |c| c.iter().any(|c| c == "spot remove 2"),
    );
}

/// ⭐ A run of failures is logged once: spots the radio never answers are retried, and the line
/// "spots not sent" appears once for the whole run, not once a try.
#[test]
fn a_run_of_failures_is_logged_once() {
    let sim = sim_with(
        &[("0", "1")],
        &[],
        Vec::new(),
        vec![Fault::Unanswered {
            starting: "spot add rx_freq=14.025000 callsign=K1ABC".into(),
            then_silent: false,
        }],
    );
    let d = daemon(&sim);
    let now = unix_now();
    let one = Some(offer(1, vec![spot("K1ABC", 14_025_000, now)]));
    renew_within(
        &d,
        &one,
        &sim,
        "three tries",
        Duration::from_secs(15),
        |c| c.len() >= 3,
    );
    let not_sent = |d: &FlexDaemon| {
        lock(&d.spots.logged)
            .iter()
            .filter(|l| l.contains("spots not sent"))
            .count()
    };
    assert_eq!(not_sent(&d), 1, "{:?}", lock(&d.spots.logged));
}

// ── A radio that does not report its spots ───────────────────────────────────────────────────

/// Offer K1ABC and W1AW to `sim` for longer than [`CONFIRM`], then switch off and close: what the
/// radio got, and the "cat" lines on the radio's spots status.
fn offered_past_confirm(sim: &Simulator) -> (Vec<String>, Vec<String>) {
    let d = daemon(sim);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, sim, "the first spot", |c| !c.is_empty());
    renew(
        &d,
        &two,
        (CONFIRM + Duration::from_millis(2_500)).as_millis() as u64,
    );
    let more = Some(offer(
        2,
        vec![spot("G3XYZ", 21_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew(&d, &more, 1_500);
    renew(&d, &None, 1_000);
    let lines: Vec<String> = lock(&d.spots.logged)
        .iter()
        .filter(|l| l.contains("does not report"))
        .cloned()
        .collect();
    drop(d);
    (spot_commands(sim), lines)
}

/// ⭐ A radio that takes `sub spot all` but never reports a spot's status: Nexus cannot tell its
/// own spots from another program's there (a `spot add` could take one over), so it puts up one
/// spot, and when the radio has not reported it within [`CONFIRM`] it sends nothing more on this
/// session (no add, and no remove of an index it cannot confirm as its own), and says so once.
/// CONTROL: the first test, whose radio reports each spot, puts up both and takes them down.
#[test]
fn a_radio_that_reports_no_spot_status_gets_one_spot_and_nothing_more() {
    let sim = sim_with(
        &[],
        &[],
        vec![rules("spot add ", &[("0", "1"), ("0", "2"), ("0", "3")])],
        Vec::new(),
    );
    let (sent, lines) = offered_past_confirm(&sim);
    assert_eq!(sent, [K1ABC], "one spot, then nothing");
    assert_eq!(lines.len(), 1, "logged once: {lines:?}");
}

/// ⭐ The same for a radio whose spot status carries no `source`: Nexus could not tell whose a
/// spot is, so after one spot nothing more goes up or comes down, logged once.
#[test]
fn a_radio_whose_spot_status_has_no_source_gets_one_spot_and_nothing_more() {
    let answer = |index: &str, call: &str| Rule {
        code: "0".into(),
        message: index.into(),
        items: vec![Item::Send(format!(
            "S0|spot {index} callsign={call} trigger_action=None"
        ))],
    };
    let sim = sim_with(
        &[],
        &[],
        vec![(
            Pattern::Prefix("spot add ".into()),
            vec![
                answer("1", "K1ABC"),
                answer("2", "W1AW"),
                answer("3", "G3XYZ"),
            ],
        )],
        Vec::new(),
    );
    let (sent, lines) = offered_past_confirm(&sim);
    assert_eq!(sent, [K1ABC], "one spot, then nothing");
    assert_eq!(lines.len(), 1, "logged once: {lines:?}");
}

/// The `spot add`s the radio got, and the "cat" lines on the radio's spots status, after
/// `d` was driven through a run of offers; `d` is closed first.
fn adds_and_lines(d: FlexDaemon, sim: &Simulator) -> (Vec<String>, Vec<String>) {
    let lines: Vec<String> = lock(&d.spots.logged)
        .iter()
        .filter(|l| l.contains("does not report"))
        .cloned()
        .collect();
    drop(d);
    let adds = spot_commands(sim)
        .into_iter()
        .filter(|c| c.starts_with("spot add "))
        .collect();
    (adds, lines)
}

/// A radio whose `spot add` reply is `answer(index, call)` for each of K1ABC, W1AW, G3XYZ in turn.
fn sim_answering(answer: impl Fn(&str, &str) -> Rule) -> Simulator {
    sim_with(
        &[],
        &[],
        vec![(
            Pattern::Prefix("spot add ".into()),
            vec![
                answer("1", "K1ABC"),
                answer("2", "W1AW"),
                answer("3", "G3XYZ"),
            ],
        )],
        Vec::new(),
    )
}

/// K1ABC put up, then about a second later its frequency moves (an FT station re-heard on another
/// audio offset), the first spot still inside [`CONFIRM`]; held past it, then off.
fn first_spot_then_it_moves(sim: &Simulator) -> (Vec<String>, Vec<String>) {
    let d = daemon(sim);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, sim, "the first spot", |c| !c.is_empty());
    renew(&d, &two, 1_000);
    let moved = Some(offer(
        2,
        vec![spot("K1ABC", 14_025_500, now), spot("W1AW", 7_030_000, now)],
    ));
    renew(
        &d,
        &moved,
        (CONFIRM + Duration::from_millis(2_500)).as_millis() as u64,
    );
    renew(&d, &None, 1_000);
    adds_and_lines(d, sim)
}

/// ⭐ Spot status with no `source`, and the first spot changes inside [`CONFIRM`]: still exactly
/// one `spot add` on the session, logged once. The first add is the session's, whatever becomes
/// of the spot it put up.
#[test]
fn a_first_spot_that_changes_before_it_is_judged_lets_no_second_one_up() {
    let sim = sim_answering(|index, call| Rule {
        code: "0".into(),
        message: index.into(),
        items: vec![Item::Send(format!(
            "S0|spot {index} callsign={call} trigger_action=None"
        ))],
    });
    let (adds, lines) = first_spot_then_it_moves(&sim);
    assert_eq!(adds, [K1ABC], "one spot add, then nothing");
    assert_eq!(lines.len(), 1, "logged once: {lines:?}");
}

/// ⭐ A radio whose reply to `spot add` names no index and that reports no spot status: the first
/// spot changes inside [`CONFIRM`], and still exactly one `spot add` goes out, logged once.
#[test]
fn a_reply_with_no_index_and_no_status_lets_one_spot_up_however_it_changes() {
    let sim = sim_answering(|_, _| Rule {
        code: "0".into(),
        message: String::new(),
        items: Vec::new(),
    });
    let (adds, lines) = first_spot_then_it_moves(&sim);
    assert_eq!(adds, [K1ABC], "one spot add, then nothing");
    assert_eq!(lines.len(), 1, "logged once: {lines:?}");
}

/// ⭐ Spot status with no `source`, and the switch goes off and on again inside [`CONFIRM`] of the
/// first spot: still exactly one `spot add` on the session, logged once.
#[test]
fn a_switch_off_and_on_before_the_first_spot_is_judged_lets_no_second_one_up() {
    let sim = sim_answering(|index, call| Rule {
        code: "0".into(),
        message: index.into(),
        items: vec![Item::Send(format!(
            "S0|spot {index} callsign={call} trigger_action=None"
        ))],
    });
    let d = daemon(&sim);
    let now = unix_now();
    let two = Some(offer(
        1,
        vec![spot("K1ABC", 14_025_000, now), spot("W1AW", 7_030_000, now)],
    ));
    renew_until(&d, &two, &sim, "the first spot", |c| !c.is_empty());
    renew(&d, &two, 500);
    renew(&d, &None, 500);
    renew(
        &d,
        &two,
        (CONFIRM + Duration::from_millis(2_500)).as_millis() as u64,
    );
    renew(&d, &None, 1_000);
    let (adds, lines) = adds_and_lines(d, &sim);
    assert_eq!(adds, [K1ABC], "one spot add, then nothing");
    assert_eq!(lines.len(), 1, "logged once: {lines:?}");
}
