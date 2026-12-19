//! The Open Spotting Network trial's three engine hooks, driven by a real FT8 contact.
//!
//! Two live engines work each other over the FT8 modem, as `engine_modes.rs` works its contact
//! over the Tempo modem: W9XYZ runs (calls CQ), K2DEF answers it, and the runner's sequencer logs
//! the contact. The trial is told what each engine did through [`Engine::set_osn`]: the overs
//! `commit_tx` handed to the radio, what was decoded (the decode fold) and the contact logged
//! (`log_qso_inner`). What it is told comes back as the outbox lines a record is kept as.
//!
//! The period index of each over is put a few minutes in the past, so that the contact the
//! sequencer stamps with the wall clock when it logs it ends after the overs that made it, as on
//! the air.

use serde_json::Value;
use tempo_app::dto::Tier;
use tempo_app::engine::Engine;
use tempo_app::osn::{Context, Osn, OsnShared, Reply, StationFacts, Switches};

const FT8_S: u64 = 15;

/// An FT8 engine for `call` at `grid` on 20 m, transmitting on even periods or odd ones.
fn ft8(call: &str, grid: &str, parity: u64) -> Engine {
    let mut e = Engine::new(call, grid, parity);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e
}

/// What the shell tells the trial's client: `call` at `grid` on 20 m FT8, taking part or not, with
/// `selected` the station selected for calling.
fn ctx(call: &str, grid: &str, take_part: bool, selected: Option<&str>) -> Context {
    Context {
        switches: Switches {
            take_part,
            show_scores: false,
            heard: false,
        },
        call: call.into(),
        grid: grid.into(),
        band: Some("20m".into()),
        mode: "FT8".into(),
        selected: selected.map(str::to_string),
        station: StationFacts::default(),
        read_at_half: 0,
    }
}

/// The trial's client, configured as [`ctx`] says.
fn client(call: &str, grid: &str, take_part: bool, selected: &str) -> OsnShared {
    let osn = Osn::shared("test");
    tempo_app::osn::lock(&osn).configure(ctx(call, grid, take_part, Some(selected)));
    osn
}

/// A score reply arriving at `t`, as the server gives one while the score is still being learned
/// (no score for anyone). A call record is kept only with a reply in the three minutes before it,
/// to a request on its band and mode that named the station called. A request names only stations
/// decoded on its band and mode, so `called` (the station this side will call) and a third
/// station, each heard calling CQ 100 s before, give it those to ask about before the contact's
/// own decodes (both too old to be asked about by the time [`asked`] looks for the contact's).
fn reply_at(osn: &OsnShared, t: u64, called: &str) {
    let mut o = tempo_app::osn::lock(osn);
    o.on_decoded(t - 100, "CQ G4AAA IO91", -10, "20m", "FT8");
    o.on_decoded(t - 100, &format!("CQ {called} FN42"), -10, "20m", "FT8");
    assert!(o.score_request(t).is_some(), "premise: a request is due");
    o.score_done(
        t,
        Ok(Reply {
            status: 200,
            body: format!(
                r#"{{"v":1,"asOf":{t},"ttl":120,"me":null,"scores":[{{"call":"G4AAA","p":null,"show":false}}],"attribution":""}}"#
            ),
            ..Default::default()
        }),
    );
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

/// A whole FT8 period at 12 kHz, as the decoder takes it.
const FT8_FRAME: usize = 180_000;

/// The FT8 over `wave` as the other engine's capture hands it in: the wave the transmitter built
/// (slot-positioned, its own lead-in), at the level the engine's own frame builder uses, then
/// quiet to the end of the period.
fn heard(wave: &[f32]) -> Vec<f32> {
    let mut frame: Vec<f32> = wave.iter().map(|s| s * 0.0305).collect();
    frame.resize(FT8_FRAME.max(frame.len()), 0.0);
    frame
}

/// Run the contact from period `from` until the runner has logged it and the caller is done,
/// then a few periods more, as `engine_modes.rs` lets its runner go back to calling CQ.
/// Returns the period after the last one run.
fn work(runner: &mut Engine, caller: &mut Engine, from: u64) -> u64 {
    let done = |r: &Engine, c: &Engine| {
        r.snapshot().logged_tick > 0 && c.snapshot().qso.map(|q| q.state == "Done").unwrap_or(false)
    };
    let mut extra = None;
    for slot in from..from + 40 {
        if slot % 2 == 0 {
            for w in runner.poll_tx(slot) {
                caller.ingest(&heard(&w), slot + 1);
            }
        } else {
            for w in caller.poll_tx(slot) {
                runner.ingest(&heard(&w), slot + 1);
            }
        }
        match extra {
            None if done(runner, caller) => extra = Some(slot + 4),
            Some(end) if slot >= end => return slot + 1,
            _ => {}
        }
    }
    panic!(
        "the contact did not finish: runner {:?}, caller {:?}",
        runner.snapshot().qso,
        caller.snapshot().qso
    );
}

fn lines(osn: &OsnShared, at: u64) -> Vec<Value> {
    tempo_app::osn::lock(osn)
        .tick(at)
        .iter()
        .map(|l| serde_json::from_str(l).expect("a record line is JSON"))
        .collect()
}

/// One FT8 contact, W9XYZ running and K2DEF answering, each engine reporting to a client of its
/// own that takes part in the trial or not. Returns both clients and the first period run.
fn contact(take_part: bool) -> (OsnShared, OsnShared, u64) {
    // Even, and far enough back that the whole contact lies before the wall clock.
    let from = (now() - 300) / FT8_S / 2 * 2;
    let mut runner = ft8("W9XYZ", "EN37", 0);
    let mut caller = ft8("K2DEF", "FN31", 1);
    let (r_osn, c_osn) = (
        client("W9XYZ", "EN37", take_part, "K2DEF"),
        client("K2DEF", "FN31", take_part, "W9XYZ"),
    );
    runner.set_osn(r_osn.clone());
    caller.set_osn(c_osn.clone());
    if take_part {
        reply_at(&r_osn, from * FT8_S - 5, "K2DEF");
        reply_at(&c_osn, from * FT8_S - 5, "W9XYZ");
    }
    runner.set_mode("qso-run").unwrap();
    caller.call_station("W9XYZ");
    work(&mut runner, &mut caller, from);
    (r_osn, c_osn, from)
}

/// Past the library's longest wait for a call nobody logged (ten minutes and five of grace), and
/// well inside how long the client remembers the reply that keeps a record.
fn settled(from: u64) -> u64 {
    from * FT8_S + 1000
}

#[test]
fn a_contact_over_ft8_is_one_correct_call_record_on_each_side() {
    let (r_osn, c_osn, from) = contact(true);
    let start = from * FT8_S;
    // CONTROL for the test below: the decodes were kept, so with no station selected there is
    // still someone to ask about.
    {
        let mut o = tempo_app::osn::lock(&r_osn);
        o.configure(ctx("W9XYZ", "EN37", true, None));
        assert!(o.score_request(asked(from)).is_some());
    }
    let (r, c) = (lines(&r_osn, settled(from)), lines(&c_osn, settled(from)));
    assert_eq!(r.len(), 1, "one record on the runner's side: {r:?}");
    assert_eq!(c.len(), 1, "one record on the caller's side: {c:?}");
    let (r, c) = (&r[0], &c[0]);

    // The runner called CQ, K2DEF answered it, and the runner's sequencer logged the contact:
    // a contact, logged, started by their answer to my CQ (recorded, not counted). Its first over
    // to K2DEF (the report) and the RR73 are the two transmissions.
    for (k, v) in [
        ("kind", "call"),
        ("call", "W9XYZ"),
        ("dx", "K2DEF"),
        ("me", "EN37"),
        ("band", "20m"),
        ("mode", "FT8"),
        ("init", "cq"),
        ("app", "nexus/test"),
    ] {
        assert_eq!(r[k], v, "runner {k}: {r}");
    }
    assert_eq!(
        (&r["ok"], &r["logged"], &r["ntx"]),
        (&true.into(), &true.into(), &2.into()),
        "{r}"
    );
    // The caller called W9XYZ off its CQ, and its own sequencer logged the contact too.
    for (k, v) in [
        ("call", "K2DEF"),
        ("dx", "W9XYZ"),
        ("me", "FN31"),
        ("init", "me"),
    ] {
        assert_eq!(c[k], v, "caller {k}: {c}");
    }
    assert_eq!(
        (&c["ok"], &c["logged"]),
        (&true.into(), &true.into()),
        "{c}"
    );
    assert!(c["ntx"].as_u64().unwrap() >= 2, "{c}");
    // Each first over is a period of the run, the caller's (odd) one before the runner's answer.
    let (rt, ct) = (r["t"].as_u64().unwrap(), c["t"].as_u64().unwrap());
    assert!(
        start < ct && ct < rt && rt < start + 20 * FT8_S,
        "{start} {ct} {rt}"
    );
    assert_eq!(
        (ct % (2 * FT8_S), rt % (2 * FT8_S)),
        (FT8_S, 0),
        "on each side's own period"
    );
    // Each heard the other's over before its own first one: how strongly, and how long before.
    for x in [r, c] {
        assert!(
            x["snr"].is_i64() && x["snrAge"].as_u64() == Some(FT8_S),
            "{x}"
        );
    }
    // While the score is being learned there is none, and none was shown.
    assert!(r["p"].is_null() && r["shown"].is_null(), "{r}");
    assert!(
        lines(&r_osn, settled(from) + 60).is_empty(),
        "a record is given once"
    );
}

/// A score request a few minutes after the contact, while its decodes are still recent.
fn asked(from: u64) -> u64 {
    from * FT8_S + 200
}

/// With the trial off the hooks are told everything and keep nothing: the client holds no
/// tracker, so the same contact leaves no record, nothing to ask about, and nothing for a tracker
/// made afterwards to find.
#[test]
fn with_the_trial_off_the_same_contact_leaves_nothing() {
    let (r_osn, c_osn, from) = contact(false);
    for (osn, call, grid) in [(&r_osn, "W9XYZ", "EN37"), (&c_osn, "K2DEF", "FN31")] {
        let mut o = tempo_app::osn::lock(osn);
        assert!(o.tick(settled(from)).is_empty(), "{call}");
        o.configure(ctx(call, grid, true, None));
        assert!(
            o.score_request(asked(from)).is_none(),
            "{call}: no decode was kept to ask about"
        );
        assert!(o.tick(settled(from) + 3600).is_empty(), "{call}");
    }
}
