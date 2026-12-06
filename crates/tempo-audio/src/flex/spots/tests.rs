//! Nexus's spots on a Flex radio's panadapter: what the plan sends for an offer (pure, on a
//! made-up clock), and what reaches the SmartSDR simulator (`tempo-flexsim`) over real TCP on
//! loopback, read back from the simulator's own log as exact wire text.

use std::time::Duration;

use tempo_flexsim::session::{Pattern, Rule};
use tempo_flexsim::{Config as SimConfig, Session as SimSession, Simulator};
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
            Op::Remove(_, Some(index)) => format!("spot remove {index}"),
            Op::Remove(call, None) => format!("- {call}"),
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
        ..State::default()
    }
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
    assert!(plan(&state(None, t, &[], t), t, now).is_empty(), "off");
    assert_eq!(
        texts(&plan(&state(Some(two.clone()), t, &[], t), t, now)),
        [K1ABC, W1AW]
    );
    assert_eq!(
        texts(&plan(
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
    let ops = texts(&plan(&state(Some(next), t, &shown, t), t, now));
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
        texts(&plan(
            &state(Some(at(now - MAX_AGE_SECS - 1)), t, &shown, t),
            t,
            now
        )),
        ["spot remove 7"]
    );
    assert!(
        plan(&state(Some(at(now - MAX_AGE_SECS)), t, &shown, t), t, now).is_empty(),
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
        texts(&plan(&off, t, now)),
        ["spot remove 1", "spot remove 2"]
    );
    let lapsed = state(Some(o.clone()), t, &shown, t);
    assert_eq!(
        texts(&plan(&lapsed, t + LEASE, now)),
        ["spot remove 1", "spot remove 2"]
    );
    assert_eq!(
        texts(&plan(&lapsed, t + LEASE - Duration::from_millis(1), now)),
        ["spot remove 2"],
        "control: inside the lease only W1AW goes"
    );
    let mut lost = state(None, t, &shown, t);
    lost.shown.get_mut("W1AW").unwrap().index = None;
    assert_eq!(texts(&plan(&lost, t, now)), ["spot remove 1", "- W1AW"]);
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
        plan(&s, t + REFRESH - Duration::from_millis(1), now).is_empty(),
        "control: not yet due"
    );
    assert_eq!(texts(&plan(&s, t + REFRESH, now)), ["spot remove 9", K1ABC]);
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
    let ops = plan(&state(Some(offer(1, spots)), t, &[], t), t, now);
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

/// The bundled session, its `spot add` answered with indexes 1, 2, 3, … (or as `add` says) and
/// its `spot remove` with success.
fn sim(add: &[(&str, &str)]) -> Simulator {
    let mut s = SimSession::v4_gui_client();
    s.rules.push(rules("spot add ", add));
    s.rules.push(rules("spot remove ", &[("0", "")]));
    Simulator::start(
        s,
        SimConfig {
            keepalive_timeout: Duration::from_secs(120),
            ..SimConfig::default()
        },
    )
    .expect("the simulator starts")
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
    let until = Instant::now() + WAIT;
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

/// ⭐ PROMISE 2 and 3: a radio that refuses every spot (firmware with no spots) is asked once, not
/// once a tick, and the session lives on: the CAT it carries still answers. CONTROL: the same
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
        [K1ABC],
        "one try, then a minute's wait"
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

/// ⭐ PROMISE 3: putting spots up and taking them down sends nothing but `spot add` and `spot
/// remove`; nothing that tunes, keys, or changes a mode, and every spot goes up with the trigger
/// action off. Measured against the same session with the switch never on.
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
    let others: Vec<&String> = all.iter().filter(|c| !c.starts_with("spot ")).collect();
    assert_eq!(
        others,
        baseline.iter().collect::<Vec<_>>(),
        "nothing else changed"
    );
    let spots: Vec<&String> = all.iter().filter(|c| c.starts_with("spot ")).collect();
    assert_eq!(spots.len(), 4, "{spots:?}");
    for c in &spots {
        assert!(
            c.starts_with("spot remove ")
                || (c.starts_with("spot add ") && c.ends_with(" trigger_action=None")),
            "{c}"
        );
    }
}
