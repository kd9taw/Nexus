//! A SWITCH PRESSED AT THE RADIO SHOWS WITHIN SECONDS (#768). NB, NR, the two notches, COMP, VOX
//! and the monitor have no message of their own: Nexus sees a press only when it asks. It asked
//! for one of the seven every third second, so a press could take 21 seconds to show, and an Icom's
//! NOTCH key, stepped from auto to manual, lit both notches for up to twelve. Now one switch the
//! radio has answered for is asked first in every receive-time poll.
//!
//! Driven through the real `RadioLoop::step` on the test's clock, over both roads an Icom takes:
//! Nexus's own CI-V daemon on a pretend IC-7300, and a `rigctld`.
use super::*;
use crate::civ::broker::CivDaemon;
use crate::civ::commands::IcomModel;
use crate::civ::engine::tests_support::FakeRadio;

/// The switches, in the order of [`RIG_FUNCS`], as the operator knows them.
const NAMES: [&str; N_FUNCS] = [
    "NB",
    "NR",
    "Auto notch",
    "COMP",
    "VOX",
    "Manual notch",
    "Monitor",
];
/// …and the CI-V register (`16 xx`) of each (IC-7300 Full Manual, "Command table").
const CIV_SUB: [u8; N_FUNCS] = [0x22, 0x40, 0x41, 0x44, 0x46, 0x48, 0x45];
const ANF: usize = 2;
const MN: usize = 5;

/// The loop's own tick, ms.
const TICK: f64 = 20.0;
/// A press shows within this, ms: a round of seven polls 750 ms apart, and the poll under way.
const SHOWS_WITHIN: f64 = 6_000.0;
/// One round of the switches, ms: seven polls, each due on the first tick past its 750 ms.
const ROUND: f64 = 7.0 * (RIG_POLL_MS + TICK);

type OnLine = Box<dyn FnMut(&str) + Send>;

/// What the pretend rigctld does.
#[derive(Default)]
struct Radio {
    on: [bool; N_FUNCS],
    /// The switches it answers "no such function" for.
    refuses: [bool; N_FUNCS],
    /// Split set at its own panel, and VFO B selected.
    split: bool,
    on_b: bool,
    log: Vec<String>,
}

struct Shack {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    rig: Rig,
    now: f64,
    press: Box<dyn Fn(usize, bool)>,
    /// The rigctld's side (`None` on the CI-V daemon).
    radio: Arc<Mutex<Radio>>,
}

fn phone_engine() -> Arc<Mutex<Engine>> {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    {
        let mut e = engine.lock().unwrap();
        e.set_license_class("extra");
        e.set_operating_mode("phone", false);
        e.set_frequency(14.250, "20m", "USB");
    }
    engine
}

impl Shack {
    /// Phone on 20 m behind a rigctld that takes `delay_ms` over every answer. `on_line` sees every
    /// line before it is answered.
    fn hamlib(delay_ms: u64, mut on_line: impl FnMut(&Arc<Mutex<Engine>>) -> OnLine) -> Self {
        use std::io::{BufRead, BufReader, Write};
        let engine = phone_engine();
        let mut on_line = on_line(&engine);
        let radio = Arc::new(Mutex::new(Radio::default()));
        let listener = crate::stand_in::listen();
        let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
        let theirs = Arc::clone(&radio);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let Ok(r) = stream.try_clone() else { continue };
                let mut reader = BufReader::new(r);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let l = line.trim();
                    on_line(l);
                    std::thread::sleep(Duration::from_millis(delay_ms));
                    let mut r = theirs.lock().unwrap();
                    r.log.push(l.to_string());
                    let func = |t: Option<&str>| RIG_FUNCS.iter().position(|f| Some(*f) == t);
                    let mut w = l.split_whitespace();
                    let reply = match (w.next(), w.next(), w.next()) {
                        (Some("f"), ..) if r.on_b => "14270000\n".to_string(),
                        (Some("f"), ..) => "14250000\n".into(),
                        (Some("i"), ..) => "14260000\n".into(),
                        (Some("s"), ..) => format!(
                            "{}\nVFO{}\n",
                            u8::from(r.split),
                            if r.split != r.on_b { "B" } else { "A" }
                        ),
                        (Some("m"), ..) => "USB\n2400\n".into(),
                        (Some("t"), ..) => "0\n".into(),
                        (Some("v"), ..) if r.on_b => "VFOB\n".into(),
                        (Some("v"), ..) => "VFOA\n".into(),
                        (Some("V"), vfo, _) => {
                            r.on_b = vfo == Some("VFOB");
                            "RPRT 0\n".into()
                        }
                        (Some("l"), Some("STRENGTH"), _) => "-3\n".into(),
                        (Some("l"), Some("NOTCHF"), _) => "1000\n".into(),
                        (Some("l"), Some("AGC"), _) => "5\n".into(),
                        (Some("l"), Some("ATT" | "PREAMP"), _) => "0\n".into(),
                        (Some("l"), ..) => "0.5\n".into(),
                        (Some("u"), t, _) => match func(t) {
                            Some(i) if !r.refuses[i] => format!("{}\n", u8::from(r.on[i])),
                            _ => "RPRT -11\n".into(),
                        },
                        (Some("U"), t, Some(v)) => match func(t) {
                            Some(i) if !r.refuses[i] => {
                                r.on[i] = v == "1";
                                "RPRT 0\n".into()
                            }
                            _ => "RPRT -11\n".into(),
                        },
                        _ => "RPRT 0\n".into(),
                    };
                    drop(r);
                    if stream.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            }
        });
        let mut state = loop_state();
        state.rx_ranges_probed = true; // multi-line answers this stand-in does not have
        state.tuner_probed = true;
        state.vfo_read_native = Some(false);
        let ours = Arc::clone(&radio);
        Shack {
            engine,
            state,
            rig: Rig::rigctld(&addr),
            now: now_unix_ms(),
            press: Box::new(move |i, on| ours.lock().unwrap().on[i] = on),
            radio,
        }
    }

    fn plain_hamlib() -> Self {
        Self::hamlib(0, |_| Box::new(|_| {}))
    }

    /// The same shack on Nexus's own Icom link, behind a pretend IC-7300.
    fn icom() -> Self {
        const ADDR: u8 = 0x94;
        let engine = phone_engine();
        let settings = {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_model = 3073; // IC-7300
            s.baud = 115_200;
            s.ptt_method = "cat".into();
            e.apply_settings(s);
            e.settings().clone()
        };
        let (radio, _) = FakeRadio::new(ADDR);
        let regs = radio.regs();
        {
            let mut r = regs.lock().unwrap();
            r.no_satmode = true;
            r.main_hz = 14_250_000;
            r.funcs.extend(CIV_SUB.map(|sub| (sub, 0)));
        }
        let daemon =
            CivDaemon::start_with_io(Box::new(radio), ADDR, 0, 1, Some(IcomModel::Ic7300)).unwrap();
        let rig = Rig::rigctld(&format!("127.0.0.1:{}", daemon.local_addr().port()));
        let cfg = RadioConfig {
            rig_model: settings.rig_model,
            ..RadioConfig::default()
        };
        let state = RadioLoop::new(
            Transport::from_settings(&settings),
            Some(CatDaemon::Native(daemon)),
            &cfg,
        );
        Shack {
            engine,
            state,
            rig,
            now: now_unix_ms(),
            press: Box::new(move |i, on| {
                regs.lock().unwrap().funcs.insert(CIV_SUB[i], u8::from(on));
            }),
            radio: Arc::default(),
        }
    }

    fn tick(&mut self) {
        let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
        let mut rr = |_: &Transport, _: bool| -> RigOpen { panic!("the loop rebuilt its link") };
        let (mut backend, mut station) = (MockBackend::new(), StationSinks::new());
        self.now += TICK;
        self.state
            .step(
                &self.engine,
                &mut backend,
                &mut self.rig,
                &sinks,
                self.now,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
    }

    fn run(&mut self, ms: f64) {
        let end = self.now + ms;
        while self.now < end {
            self.tick();
        }
    }

    /// Ticks until `done`, and how long that took on the test's clock; `limit` if it never came.
    fn until(&mut self, limit: f64, done: impl Fn(&[Option<bool>; N_FUNCS]) -> bool) -> f64 {
        let from = self.now;
        while !done(&shown(&self.engine)) && self.now - from < limit {
            self.tick();
        }
        self.now - from
    }

    /// Connected, and every switch on the screen.
    fn settled(mut self) -> Self {
        let took = self.until(60_000.0, |s| s.iter().all(Option::is_some));
        assert!(took < 60_000.0, "premise: {:?}", shown(&self.engine));
        self
    }

    /// How often each of the switches was asked for since line `from`.
    fn asked(&self, from: usize) -> [usize; N_FUNCS] {
        let r = self.radio.lock().unwrap();
        RIG_FUNCS.map(|f| {
            let q = format!("u {f}");
            r.log[from..].iter().filter(|l| **l == q).count()
        })
    }
    fn mark(&self) -> usize {
        self.radio.lock().unwrap().log.len()
    }
    /// How many receive-time polls there were since line `from`: each reads the RF power once.
    fn polls(&self, from: usize) -> usize {
        let r = self.radio.lock().unwrap();
        r.log[from..].iter().filter(|l| *l == "l RFPOWER").count()
    }
}

/// The switches as the screen has them, in the order of [`RIG_FUNCS`].
fn shown(engine: &Arc<Mutex<Engine>>) -> [Option<bool>; N_FUNCS] {
    let r = engine.lock().unwrap().snapshot().radio;
    [
        r.nb,
        r.nr,
        r.notch,
        r.comp,
        r.vox,
        r.manual_notch,
        r.monitor,
    ]
}

/// All seven at once, so that the one whose turn has just gone by is among them: pressed one after
/// the other in the order they are read, each would be next in turn.
fn every_switch_shows_within_six_seconds(mut s: Shack) {
    let mut late = Vec::new();
    for (lap, on) in [true, false, true, false].into_iter().enumerate() {
        s.run(ROUND + 210.0 * lap as f64); // another moment of the poll each time
        for i in 0..N_FUNCS {
            (s.press)(i, on);
        }
        let (from, mut seen) = (s.now, [None; N_FUNCS]);
        while seen.contains(&None) && s.now - from < 30_000.0 {
            s.tick();
            for (at, shown) in seen.iter_mut().zip(shown(&s.engine)) {
                if at.is_none() && shown == Some(on) {
                    *at = Some(s.now - from);
                }
            }
        }
        for (name, at) in NAMES.iter().zip(seen) {
            if at.is_none_or(|ms| ms > SHOWS_WITHIN) {
                late.push(format!("{name} {on}: after {at:?} ms"));
            }
        }
    }
    assert!(late.is_empty(), "shown too late: {late:#?}");
}

/// ⭐ Each of the seven, pressed on and off at the radio, is on the screen within six seconds.
#[test]
fn a_switch_pressed_at_the_radio_shows_within_six_seconds_on_nexuss_icom_link() {
    every_switch_shows_within_six_seconds(Shack::icom().settled());
}

#[test]
fn a_switch_pressed_at_the_radio_shows_within_six_seconds_through_hamlib() {
    every_switch_shows_within_six_seconds(Shack::plain_hamlib().settled());
}

/// An Icom's NOTCH key steps from auto to manual: pressed before each of the polls of a round.
/// Only a press that falls between the two reads leaves both lit for the round; at any other
/// moment the second notch follows the first on the next poll.
fn the_notch_key_never_shows_both_for_longer_than_a_round(mut s: Shack) {
    let mut long = 0;
    for polls in 0..N_FUNCS {
        (s.press)(MN, false);
        (s.press)(ANF, true);
        s.until(60_000.0, |n| n[ANF] == Some(true) && n[MN] == Some(false));
        s.run(polls as f64 * RIG_POLL_MS);
        (s.press)(ANF, false);
        (s.press)(MN, true);
        let (from, mut both, mut wrong) = (s.now, 0.0, 0.0);
        loop {
            let n = shown(&s.engine);
            if (n[ANF], n[MN]) == (Some(false), Some(true)) {
                break;
            }
            both += TICK * f64::from(u8::from((n[ANF], n[MN]) == (Some(true), Some(true))));
            wrong += TICK * f64::from(u8::from(n[ANF] == n[MN])); // both, or neither
            assert!(s.now - from < 60_000.0, "never shown");
            s.tick();
        }
        assert!(
            both <= ROUND && s.now - from <= SHOWS_WITHIN,
            "pressed {polls} polls on: both notches shown for {:.1} s, right after {:.1} s",
            both / 1000.0,
            (s.now - from) / 1000.0
        );
        long += usize::from(wrong > 2.0 * RIG_POLL_MS);
    }
    assert!(
        long <= 1,
        "both or neither for long, {long} times in {N_FUNCS}"
    );
}

/// ⭐ From auto notch to manual at the radio: the screen shows both for a round at most.
#[test]
fn the_radios_notch_key_does_not_leave_both_notches_lit_on_nexuss_icom_link() {
    the_notch_key_never_shows_both_for_longer_than_a_round(Shack::icom().settled());
}

#[test]
fn the_radios_notch_key_does_not_leave_both_notches_lit_through_hamlib() {
    the_notch_key_never_shows_both_for_longer_than_a_round(Shack::plain_hamlib().settled());
}

/// ⛔ ON A SLOW LINK THE SWITCH DOES NOT EAT THE POLL (#385's fault again). Where the dial read and
/// one more answer use up the budget, a switch read ahead of everything else would be the only
/// read-back there ever is: no S-meter, no mode, no split, no sliders. Every one still gets its
/// turn, and so do the switches.
#[test]
fn a_slow_link_still_reads_everything_else() {
    let mut s = Shack::hamlib(140, |_| Box::new(|_| {}));
    s.state.last_mode = s.engine.lock().unwrap().rig_mode_effective();
    s.state.last_dial = 14_250_000;
    s.now += RIG_POLL_MS;
    s.tick(); // connected
    s.state.func_supported = [Some(true); N_FUNCS];
    let from = s.mark();
    let missing = |s: &Shack| -> Vec<&str> {
        let r = s.radio.lock().unwrap();
        [
            "l RFPOWER",
            "l MICGAIN",
            "l COMP",
            "l NOTCHF",
            "l AF",
            "l RF",
            "l SQL",
            "l MONITOR_GAIN",
            "l ATT",
            "l PREAMP",
            "l NR",
            "l AGC",
            "l STRENGTH",
            "m",
            "u NB",
            "u NR",
        ]
        .into_iter()
        .filter(|w| !r.log[from..].iter().any(|l| l == w))
        .collect()
    };
    for _ in 0..60 {
        s.now += RIG_POLL_MS; // every step a poll
        s.tick();
        if missing(&s).is_empty() {
            break;
        }
    }
    let never = missing(&s);
    assert!(never.is_empty(), "never asked for: {never:?}");
}

/// A radio over the internet, `delay_ms` an answer, that says itself which VFO it is on and whether
/// it is split; every switch answered for, "Follow the radio's split" on.
fn far_away(delay_ms: u64) -> Shack {
    let mut s = Shack::hamlib(delay_ms, |_| Box::new(|_| {}));
    {
        let mut e = s.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.split_detect_enabled = true;
        e.apply_settings(set);
        e.set_tx_enabled(true);
    }
    s.now += RIG_POLL_MS;
    s.tick(); // connected
    s.state.split_detect = Some(crate::baud_ladder::SplitDetect::Native);
    s.state.vfo_read_native = Some(true);
    let caps = crate::baud_ladder::RigCaps {
        model: Some(1042),
        ..Default::default()
    };
    s.state.vfo_confirm.caps_read(Some(&caps));
    s.state.func_supported = [Some(true); N_FUNCS];
    s
}

/// The next receive-time poll. `followed`: with the switch at its head. Without, a switch is read
/// on the slow turn alone, one every fourth poll at most.
fn next_poll(s: &mut Shack, followed: bool) {
    if !followed {
        s.state.func_supported = [None; N_FUNCS];
    }
    s.now += RIG_POLL_MS;
    s.tick();
}

/// `scene` at 70 and 100 ms an answer, each with the followed switch and without it, all four side
/// by side so that a busy computer slows them alike: `(ms, with, without)`.
fn with_and_without<T: Send + 'static>(scene: fn(u64, bool) -> T) -> Vec<(u64, T, T)> {
    let run = |ms, followed| std::thread::spawn(move || scene(ms, followed));
    [70, 100]
        .map(|ms| (ms, run(ms, true), run(ms, false)))
        .into_iter()
        .map(|(ms, with, without)| (ms, with.join().unwrap(), without.join().unwrap()))
        .collect()
}

/// ⛔ A SPLIT SET AT THE RADIO STAYS TRUSTED ON A SLOW LINK. The engine keys on the radio's own word
/// about its split for six seconds, then refuses. The split is read once in a round of the poll's
/// reads. Where a poll has room for two or three reads, a switch read in every one made that round
/// up to twice as long, and PTT was refused half of the time at 100 ms an answer.
#[test]
fn a_split_set_at_the_radio_stays_trusted_on_a_slow_link() {
    /// The share of a minute of receive in which the last split read is older than six seconds.
    fn refused(ms: u64, followed: bool) -> f64 {
        let mut s = far_away(ms);
        s.radio.lock().unwrap().split = true;
        let (mut read_at, mut reads, mut old, mut polls) = (s.now, 0, 0, 0);
        let mut from = s.mark();
        let end = s.now + 75_000.0; // the first round, and a minute
        while s.now < end {
            next_poll(&mut s, followed);
            if s.radio.lock().unwrap().log[from..].iter().any(|l| l == "s") {
                read_at = s.now;
                reads += 1;
            }
            from = s.mark();
            if reads > 0 {
                polls += 1;
                old += usize::from(s.now - read_at > 6_000.0);
            }
        }
        assert!(reads > 2, "premise: the split is read, {reads} times");
        old as f64 / polls as f64
    }
    for (ms, with, without) in with_and_without(refused) {
        println!("{ms} ms an answer: refused {with:.2} of the time, {without:.2} without");
        assert!(
            with <= without + 0.05,
            "{ms} ms an answer: PTT refused {with:.2} of the time, {without:.2} without the switch"
        );
    }
}

/// ⛔ …AND VFO B, PRESSED IN NEXUS, OPENS TRANSMIT AS SOON, but for one poll: the radio must first say
/// that it is on B, and that question waits for its place in the round too. It came six polls later.
#[test]
fn vfo_b_opens_transmit_as_soon_on_a_slow_link() {
    /// Polls from each B press to transmit open.
    fn opens_after(ms: u64, followed: bool) -> Vec<usize> {
        let mut s = far_away(ms);
        let until = |s: &mut Shack, on_b: bool| {
            s.engine.lock().unwrap().request_vfo(on_b);
            (1..=60)
                .find(|_| {
                    next_poll(s, followed);
                    s.radio.lock().unwrap().on_b == on_b && s.engine.lock().unwrap().tx_allowed()
                })
                .expect("transmit opens")
        };
        (0..8)
            .map(|press| {
                until(&mut s, false);
                (0..press).for_each(|_| next_poll(&mut s, followed));
                until(&mut s, true)
            })
            .collect()
    }
    for (ms, with, without) in with_and_without(opens_after) {
        println!("{ms} ms an answer: open after {with:?} polls, {without:?} without");
        let later = with.iter().sum::<usize>() as f64 - without.iter().sum::<usize>() as f64;
        assert!(
            later < 2.0 * with.len() as f64,
            "{ms} ms an answer: open after {with:?} polls, {without:?} without the switch"
        );
    }
}

/// ⛔ A SWITCH THE RADIO DOES NOT HAVE IS NOT ASKED FOR ANY FASTER: its refusal can cost a whole CAT
/// timeout. It keeps the slow turn (one switch every fourth poll, so its own every 28th) and the
/// growing pauses, and one that answered and then stopped goes back there after ONE more question.
/// Its last state stays on the screen, as it did, until the third miss.
#[test]
fn a_switch_the_radio_refuses_is_asked_no_faster() {
    let mut s = Shack::plain_hamlib();
    s.radio.lock().unwrap().refuses[MN] = true;
    s.run(200_000.0);
    let polls = s.polls(0);
    let asked = s.asked(0);
    assert!(polls > 200, "premise: {polls} polls");
    assert!(
        asked[MN] >= 3 && asked[MN] <= polls / 28 + 1,
        "never answered: asked {} times in {polls} polls",
        asked[MN]
    );
    assert!(asked[ANF] > polls / 8, "control: {asked:?}");
    assert_eq!(shown(&s.engine)[MN], None, "and no button for it");

    let (from, before) = (s.mark(), shown(&s.engine)[ANF]);
    s.radio.lock().unwrap().refuses[ANF] = true;
    s.run(ROUND + RIG_POLL_MS);
    assert!(s.asked(from)[ANF] >= 1, "premise: asked again");
    assert_eq!(shown(&s.engine)[ANF], before, "one miss hides nothing");
    s.run(200_000.0);
    let (polls, asked) = (s.polls(from), s.asked(from)[ANF]);
    assert!(
        asked <= polls / 28 + 2,
        "it stopped answering: asked {asked} times in {polls} polls"
    );
    assert_eq!(shown(&s.engine)[ANF], None);

    // It answers again: found by the slow turn, and quick again from then on.
    s.radio.lock().unwrap().refuses[ANF] = false;
    s.until(400_000.0, |n| n[ANF].is_some());
    (s.press)(ANF, true);
    let took = s.until(30_000.0, |n| n[ANF] == Some(true));
    assert!(took <= SHOWS_WITHIN, "{took} ms after it came back");
}

/// ⛔ NOTHING IS ASKED WHILE TRANSMITTING. With Nexus's PTT held no switch is read at all. And the
/// poll that does run through a CW message, to find a dial the fast reader has lost, does not read
/// one ahead of its own reads either.
#[test]
fn no_switch_is_asked_for_while_transmitting() {
    let mut s = Shack::plain_hamlib().settled();
    s.engine.lock().unwrap().set_ptt(true);
    s.tick();
    assert!(s.rig.keyed, "premise: keyed");
    let from = s.mark();
    s.run(2.0 * ROUND);
    assert!(s.rig.keyed, "premise: still keyed");
    assert_eq!(s.asked(from), [0; N_FUNCS], "keyed by PTT");
    s.engine.lock().unwrap().set_ptt(false);
    s.run(ROUND);
    assert!(s.asked(from).iter().sum::<usize>() > 0, "control: released");

    s.now += RIG_POLL_MS;
    s.state.cw_keying_until = s.now + 60_000.0;
    s.state.freq_misses = 1;
    s.state.rig_poll_ticks = 4; // not the slow turn's poll
    s.state.read_turns = ReadTurns::default();
    let from = s.mark();
    s.tick();
    assert_eq!(s.polls(from), 1, "premise: the poll ran in the message");
    assert_eq!(s.asked(from), [0; N_FUNCS], "in a CW message");
}

/// ⛔ A CLICK IN NEXUS IS NOT TURNED BACK BY AN OLDER ANSWER. The click lands while the radio is
/// answering for that very switch, with the state it had before: the button stays as clicked, and
/// the radio gets it.
#[test]
fn a_click_is_not_turned_back_by_the_answer_under_way() {
    use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
    let armed = Arc::new(AtomicBool::new(false));
    let turned_back = Arc::new(Mutex::new(None::<String>));
    let (arm, back) = (Arc::clone(&armed), Arc::clone(&turned_back));
    let mut s = Shack::hamlib(0, move |engine| {
        let (engine, armed, turned_back) = (engine.clone(), arm.clone(), back.clone());
        let mut clicked = false;
        Box::new(move |line| {
            if clicked && shown(&engine)[ANF] != Some(true) {
                turned_back.lock().unwrap().get_or_insert(line.into());
            }
            if line == "u ANF" && armed.swap(false, SeqCst) {
                engine.lock().unwrap().request_rig_func("notch", true);
                clicked = true;
            }
        })
    })
    .settled();
    armed.store(true, SeqCst);
    s.run(30_000.0);
    assert!(!armed.load(SeqCst), "premise: clicked");
    assert_eq!(
        *turned_back.lock().unwrap(),
        None,
        "the button had jumped back when the radio was next asked this"
    );
    assert_eq!(shown(&s.engine)[ANF], Some(true));
    assert!(s.radio.lock().unwrap().on[ANF], "and the radio has it");
}
