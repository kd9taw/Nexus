//! The radio's receiver follows the Moon (`tempo_app::engine::moon_steer`), through the real
//! `RadioLoop::step` on an IC-9700 at 1296.1 MHz: on Nexus's own CI-V, on the Icom network
//! connection, and behind a rigctld. An hour of it is a clock stepped by [`TICK`], with a figure
//! that moves 17 Hz a minute.

use super::cw_stop::logging_rigctld;
use super::*;
use tempo_app::engine::moon_steer::{MoonFigures, MoonMethod};

const SKED: u64 = 1_296_100_000;
/// A whole hour, UTC, in ms.
const T0: f64 = 1_800_000_000_000.0;
const TICK: f64 = 100.0;
const HOUR: f64 = 3_600_000.0;
/// The two Icom connections answer in real time, where an hour takes minutes: theirs is a part of
/// one, in longer ticks.
const ICOM_TICK: f64 = 500.0;
const IC9700: u32 = 3081;

/// The Rx figure at `ms`: 1500 Hz at [`T0`], 17 Hz a minute more after it.
fn rx_at(ms: f64) -> i64 {
    self_dop((ms / 1e3) as i64).round() as i64 / 2
}
fn self_dop(unix: i64) -> f64 {
    2.0 * (1_500.0 + 17.0 / 60.0 * (unix as f64 - T0 / 1e3))
}
fn moving(_: &str, _: Option<&str>, _: f64, unix: i64) -> Option<(f64, Option<f64>)> {
    Some((self_dop(unix), None))
}
/// Five hertz a second, as on the bands above.
fn fast(_: &str, _: Option<&str>, _: f64, unix: i64) -> Option<(f64, Option<f64>)> {
    Some((2_000.0 + 10.0 * (unix as f64 - T0 / 1e3), None))
}
fn still(_: &str, _: Option<&str>, _: f64, _: i64) -> Option<(f64, Option<f64>)> {
    Some((3_000.0, None))
}

/// The radio behind a rigctld.
#[derive(Default)]
struct Hamlib {
    dial: u64,
    /// Its tuning step: what it is sent is rounded to it.
    step: u64,
    keyed: bool,
    /// Dial writes it does not answer, and whether it is off altogether.
    deaf_to_writes: bool,
    /// …the next so many alone.
    deaf_to_next: u32,
    off: bool,
    /// Each dial write, and whether it was keyed then.
    writes: Vec<(u64, bool)>,
}

/// The radio, and each line its rigctld was sent.
type Shared = (Arc<Mutex<Hamlib>>, Arc<Mutex<Vec<String>>>);

fn hamlib(step: u64) -> (String, Shared) {
    let radio = Arc::new(Mutex::new(Hamlib {
        dial: SKED,
        step,
        ..Hamlib::default()
    }));
    let r = Arc::clone(&radio);
    let (addr, log) = logging_rigctld(move |line| {
        let mut r = r.lock().unwrap();
        if let Some(hz) = line.strip_prefix("F ") {
            let (hz, keyed) = (hz.parse::<f64>().unwrap() as u64, r.keyed);
            r.writes.push((hz, keyed));
            let missed = r.deaf_to_next > 0;
            r.deaf_to_next = r.deaf_to_next.saturating_sub(1);
            if !r.off && !r.deaf_to_writes && !missed {
                r.dial = (hz + r.step / 2) / r.step * r.step;
                return Some("RPRT 0\n".into());
            }
        }
        // Hamlib's word for a radio that did not answer.
        if r.off || line.starts_with("F ") {
            return Some("RPRT -5\n".into());
        }
        match line {
            "f" => Some(format!("{}\n", r.dial)),
            "m" => Some("PKTUSB\n2400\n".into()),
            "t" => Some(format!("{}\n", u8::from(r.keyed))),
            "T 1" | "T 3" => {
                r.keyed = true;
                None
            }
            "T 0" => {
                r.keyed = false;
                None
            }
            _ => None,
        }
    });
    (addr, (radio, log))
}

struct Bench {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    /// Where the loop finds the radio when it opens the link again.
    addr: Option<String>,
    now: f64,
    tick: f64,
}

impl Bench {
    /// JT65 on the sked frequency, CAT up and the radio on it, the minute before [`T0`] gone by.
    fn new(rig: Rig, daemon: Option<CatDaemon>, tick: f64) -> Self {
        let engine = engine_on(IC9700);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("digital", false);
            e.set_tier(Tier::Jt65);
            e.set_frequency(SKED as f64 / 1e6, "23cm", "USB");
        }
        let mut state = loop_state_for(&engine);
        state.rigctld_proc = daemon;
        let mut b = Bench {
            engine,
            state,
            backend: MockBackend::new(),
            rig,
            addr: None,
            now: T0 - 60_000.0,
            tick,
        };
        b.run(60_000.0);
        assert_eq!(b.state.cat_ok, Some(true), "premise: CAT is up");
        assert_eq!(b.state.last_dial, SKED, "premise: the radio is on the sked");
        b
    }

    fn on_hamlib(step: u64) -> (Self, Shared) {
        let (addr, (radio, log)) = hamlib(step);
        let mut b = Self::new(Rig::rigctld(&addr), None, TICK);
        b.addr = Some(addr);
        radio.lock().unwrap().writes.clear();
        (b, (radio, log))
    }

    fn e(&self) -> tempo_app::engine::EngineGuard<'_> {
        engine_lock(&self.engine)
    }

    fn pick(&self, figures: MoonFigures) {
        let mut e = self.e();
        e.moon_pick(Some(MoonMethod::Constant), "", figures)
            .unwrap();
    }

    fn tick(&mut self) {
        self.now += self.tick;
        let addr = self.addr.clone();
        let mut reopen = move |_: &Transport, _: bool| {
            let rig = addr.as_deref().map_or_else(Rig::vox, Rig::rigctld);
            (rig, None, CatProbe::status(None, ""))
        };
        let (sinks, mut audio) = (no_sinks(), mock_reopen_audio());
        let (engine, backend, rig) = (&self.engine, &mut self.backend, &mut self.rig);
        let mut station = StationSinks::new();
        (self.state)
            .step(
                engine,
                backend,
                rig,
                &sinks,
                self.now,
                &mut audio,
                &mut reopen,
                &mut station,
            )
            .unwrap();
    }

    fn run(&mut self, ms: f64) {
        let until = self.now + ms;
        while self.now < until {
            self.tick();
        }
    }

    fn sked(&self) -> u64 {
        self.e().settings().dial_hz()
    }

    fn says(&self) -> String {
        let shown = self.e().snapshot().radio.moon_steer;
        shown.map_or_else(|| "none".into(), |m| m.state)
    }
}

/// From [`T0`] for `ms`: each write's time and frequency, `each` called before every tick.
fn hour(
    b: &mut Bench,
    ms: f64,
    writes: impl Fn() -> Vec<u64>,
    mut each: impl FnMut(&mut Bench),
) -> Vec<(f64, u64)> {
    let mut at = Vec::new();
    while b.now < T0 + ms {
        each(b);
        b.tick();
        for hz in writes().into_iter().skip(at.len()) {
            at.push((b.now, hz));
        }
    }
    at
}

/// What an hour's writes have to be, on whichever connection.
fn judge(ms: f64, writes: &[(f64, u64)]) {
    // 17 Hz a minute with five seconds of each left out, a tenth of it keyed or rounded away.
    assert!(writes.len() as f64 > 800.0 * ms / HOUR, "{}", writes.len());
    for pair in writes.windows(2) {
        assert!(
            pair[1].0 - pair[0].0 >= 1_000.0,
            "two in a second: {pair:?}"
        );
        assert_ne!(pair[0].1, pair[1].1, "nothing changed: {pair:?}");
    }
    for &(at, hz) in writes {
        let second = (at / 1e3) % 60.0;
        assert!(second < 55.0, "at second {second}");
        assert_eq!(hz as i64, SKED as i64 + rx_at(at), "at {at}");
    }
}

#[test]
fn an_hour_behind_hamlib_follows_the_moon_and_never_under_a_key() {
    let (mut b, (radio, log)) = Bench::on_hamlib(1);
    let sent = log.lock().unwrap().len();
    b.pick(moving);
    let r = Arc::clone(&radio);
    let writes = move || r.lock().unwrap().writes.iter().map(|w| w.0).collect();
    let r = Arc::clone(&radio);
    let at = hour(&mut b, HOUR, writes, |b| {
        // Every fifth minute the operator keys at the radio, for half of it.
        let s = (b.now - T0) / 1e3;
        r.lock().unwrap().keyed = s % 300.0 > 130.0 && s % 300.0 < 160.0;
        assert_eq!(b.sked(), SKED);
    });
    judge(HOUR, &at);
    let radio = radio.lock().unwrap();
    assert!(radio.writes.iter().all(|w| !w.1), "a write under a key");
    let log = log.lock().unwrap();
    let other: Vec<_> = (log[sent..].iter())
        .filter(|l| ["V", "S", "I", "X", "G", "M"].contains(&l.split(' ').next().unwrap()))
        .collect();
    assert!(other.is_empty(), "only the dial is written: {other:?}");
}

#[test]
fn a_figure_that_moves_every_second_is_written_once_a_second_at_most() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    // In the middle of a second: its next figure is due half a second after the first write.
    b.run(500.0);
    b.pick(fast);
    let r = Arc::clone(&radio);
    let writes = move || r.lock().unwrap().writes.iter().map(|w| w.0).collect();
    let at = hour(&mut b, HOUR / 20.0, writes, |_| {});
    assert!(at.len() > 100, "premise: it followed: {}", at.len());
    assert!(at.windows(2).all(|w| w[1].0 - w[0].0 >= 1_000.0), "{at:?}");
    assert!(at.iter().all(|w| (w.0 / 1e3) % 60.0 < 55.0), "{at:?}");
}

#[test]
fn an_hour_on_a_radio_that_rounds_leaves_the_sked_alone_and_the_knob_moves_it() {
    let (mut b, (radio, _)) = Bench::on_hamlib(10);
    b.pick(moving);
    let r = Arc::clone(&radio);
    let writes = move || r.lock().unwrap().writes.iter().map(|w| w.0).collect();
    judge(
        HOUR,
        &hour(&mut b, HOUR, writes, |b| assert_eq!(b.sked(), SKED)),
    );
    radio.lock().unwrap().dial += 1_000;
    b.run(5_000.0);
    assert_eq!(b.sked(), SKED + 1_000);
    b.run(60_000.0);
    assert_eq!(b.sked(), SKED + 1_000);
    let on = radio.lock().unwrap().writes.last().unwrap().0;
    assert!(on.abs_diff((SKED + 1_000).saturating_add_signed(rx_at(b.now))) < 3);
}

/// The dial is read every 180 ms, and once more with the PTT just before a write: a turn that no
/// reading had seen yet is not written over.
#[test]
fn a_knob_turned_just_before_a_write_is_not_lost() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(moving);
    let mut turned = 0;
    while turned < 200 {
        b.run(4_300.0);
        while b.state.moon_asked_ptt {
            b.tick();
        }
        radio.lock().unwrap().dial += 100;
        turned += 1;
        b.run(1_000.0);
        assert_eq!(b.sked(), SKED + 100 * turned, "turn {turned}");
    }
}

#[test]
fn a_figure_that_stands_still_is_written_once() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(still);
    let r = Arc::clone(&radio);
    let writes = move || r.lock().unwrap().writes.iter().map(|w| w.0).collect();
    let at = hour(&mut b, HOUR, writes, |_| {});
    assert_eq!(at.iter().map(|w| w.1).collect::<Vec<_>>(), [SKED + 1_500]);
}

/// The frames an IC-9700 may be sent for this: a dial write or a read of anything, and never one
/// for its satellite mode, its Sub, a band exchange, the other VFO or a split.
fn only_the_dial(frames: &[(u8, Vec<u8>)]) {
    for (cmd, data) in frames {
        let writes = match cmd {
            0x07 | 0x0E | 0x0F => !data.is_empty(),
            0x16 => data.first() == Some(&0x5A) && data.len() > 1,
            0x25 | 0x26 => data.first() == Some(&0x01) && data.len() > 1,
            _ => false,
        };
        assert!(!writes, "{cmd:02X} {data:02X?}");
    }
}

/// The dial an Icom is sent, `05` or `25 00` with it in BCD.
fn icom_dials(log: &[(u8, Vec<u8>)]) -> Vec<u64> {
    log.iter()
        .filter_map(|(cmd, data)| match (cmd, data.as_slice()) {
            (0x00 | 0x05, bcd) if bcd.len() == 5 => Some(crate::civ::frame::bcd_to_freq(bcd)),
            (0x25, [0x00, bcd @ ..]) if bcd.len() == 5 => Some(crate::civ::frame::bcd_to_freq(bcd)),
            _ => None,
        })
        .collect()
}

fn followed_on_an_icom(ms: f64, rig: Rig, daemon: CatDaemon, regs: &Arc<Mutex<Regs>>) {
    regs.lock().unwrap().main_hz = SKED;
    let mut b = Bench::new(rig, Some(daemon), ICOM_TICK);
    regs.lock().unwrap().log.clear();
    b.pick(moving);
    let r = Arc::clone(regs);
    let at = hour(&mut b, ms, || icom_dials(&r.lock().unwrap().log), |_| {});
    judge(ms, &at);
    assert_eq!(b.sked(), SKED);
    only_the_dial(&regs.lock().unwrap().log);
    assert!(!regs.lock().unwrap().satmode);
}

#[test]
fn on_nexuss_own_civ_only_the_dial_is_written() {
    let (d, rig, regs) = civ_daemon_rig(false);
    followed_on_an_icom(HOUR / 4.0, rig, CatDaemon::Native(d), &regs);
}

#[test]
fn over_the_icom_network_connection_only_the_dial_is_written() {
    let radio = crate::icomlan::tests::LoopRadio::ic9700();
    let port = radio.daemon.local_addr().port();
    let rig = Rig::rigctld(&format!("127.0.0.1:{port}"));
    let (daemon, regs) = (radio.daemon, Arc::clone(&radio.regs));
    followed_on_an_icom(HOUR / 60.0, rig, CatDaemon::IcomLan(daemon), &regs);
}

#[test]
fn a_radio_that_answers_no_more_gets_three_writes_and_is_followed_again_when_it_is_back() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(moving);
    b.run(10_000.0);
    // One write lost: the next one is of its own second, and the panel says it waits meanwhile.
    radio.lock().unwrap().deaf_to_writes = true;
    let had = radio.lock().unwrap().writes.len();
    while radio.lock().unwrap().writes.len() == had {
        b.tick();
    }
    assert_eq!(b.says(), "waiting");
    radio.lock().unwrap().deaf_to_writes = false;
    b.run(1_500.0);
    assert_eq!(b.says(), "follows");
    let next = *radio.lock().unwrap().writes.last().unwrap();
    assert!(b.now - 1_500.0 < b.now && next.0.abs_diff(SKED + rx_at(b.now) as u64) <= 1);
    assert_eq!(b.sked(), SKED);
    // Off: three at most before CAT is called down, and none after.
    radio.lock().unwrap().off = true;
    let had = radio.lock().unwrap().writes.len();
    let mut down = false;
    for _ in 0..600 {
        b.tick();
        down |= b.state.cat_ok == Some(false);
        let sent = radio.lock().unwrap().writes.len() - had;
        assert!(sent <= 3, "{sent} writes");
    }
    assert!(down, "premise: CAT was called down");
    assert_eq!(b.says(), "catDown");
    radio.lock().unwrap().off = false;
    b.run(60_000.0);
    assert_eq!(b.says(), "follows");
    assert_eq!(b.sked(), SKED);
    let on = radio.lock().unwrap().dial;
    assert!(on.abs_diff(SKED + rx_at(b.now) as u64) <= 2, "{on}");
}

#[test]
fn no_key_of_any_kind_has_a_write_under_it() {
    type Keyed = (&'static str, fn(&mut RadioLoop, &mut Rig, f64));
    let keys: [Keyed; 6] = [
        ("an over", |s, _, now| s.tx_until_ms = Some(now + 9e9)),
        ("Tune", |s, _, _| s.tuning_keyed = true),
        ("PTT in Nexus", |s, _, _| s.manual_ptt_applied = true),
        ("a CW message", |s, _, now| s.cw_keying_until = now + 9e9),
        ("the radio's own PTT", |s, _, _| s.rig_keyed = true),
        ("an unkey not taken", |_, rig, _| rig.keyed = true),
    ];
    for (what, key) in keys {
        let mut state = loop_state();
        state.cat_ok = Some(true);
        let mut rig = Rig::vox();
        let engine = engine_on(IC9700);
        let mut e = engine.lock().unwrap();
        e.set_operating_mode("digital", false);
        e.set_tier(Tier::Jt65);
        e.set_frequency(SKED as f64 / 1e6, "23cm", "USB");
        e.set_cat_status(Some(true), String::new());
        e.moon_pick(Some(MoonMethod::Constant), "", still).unwrap();
        let can_retune = |s: &RadioLoop| s.tx_until_ms.is_none() && !s.tuning_keyed;
        key(&mut state, &mut rig, T0);
        state.moon_step(&mut e, &rig, T0, can_retune(&state));
        assert_eq!(e.rig_dial_hz(), SKED, "{what}");
        // CONTROL: the same with the key up.
        let mut state = loop_state();
        state.cat_ok = Some(true);
        state.moon_step(&mut e, &Rig::vox(), T0, true);
        assert_eq!(e.rig_dial_hz(), SKED + 1_500, "{what}");
    }
}

/// The PTT poll is up to a second old, so a key at the radio just before a write is found by a
/// reading of now.
#[test]
fn a_key_at_the_radio_just_before_a_write_stops_it() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(moving);
    b.run(20_000.0);
    let mut kept = 0;
    for _ in 0..40 {
        // Keyed the moment a poll said it is not: the last word the loop has is "off".
        while b.now - b.state.last_ptt_poll > TICK || b.state.moon_asked_ptt {
            b.tick();
        }
        radio.lock().unwrap().keyed = true;
        let had = radio.lock().unwrap().writes.len();
        b.run(900.0);
        kept += radio.lock().unwrap().writes[had..]
            .iter()
            .filter(|w| w.1)
            .count();
        radio.lock().unwrap().keyed = false;
        b.run(2_100.0);
    }
    assert_eq!(kept, 0, "writes under a key");
}

/// JT65 with a CQ waiting: with None it is keyed, and with a method neither it nor Tune is. (JT65 and
/// Q65 have no late over: `Engine::tx_over_secs` is their whole period, so one waits for the next.)
#[test]
fn neither_an_over_nor_tune_keys_while_a_method_is_picked() {
    for (picked, tune) in [(false, false), (false, true), (true, false), (true, true)] {
        let (mut b, (_, log)) = Bench::on_hamlib(1);
        if picked {
            b.pick(still);
        }
        b.run(3_000.0);
        let from = log.lock().unwrap().len();
        {
            let mut e = b.e();
            e.set_tx_enabled(true);
            if tune {
                e.set_tune(true);
            } else {
                let _ = e.start_cq(None);
            }
        }
        b.run(180_000.0); // three periods: one of each parity from its start
        let log = log.lock().unwrap();
        let keyed = log[from..].iter().any(|l| l == "T 1" || l == "T 3");
        assert_eq!(keyed, !picked, "picked {picked}, tune {tune}");
    }
}

#[test]
fn it_ends_on_the_sked_frequency_at_a_mode_change_and_when_nexus_closes() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(still);
    b.run(3_000.0);
    assert_eq!(radio.lock().unwrap().dial, SKED + 1_500, "premise");
    b.e().request_rit(100);
    b.run(1_000.0);
    assert_eq!(
        (b.says().as_str(), radio.lock().unwrap().dial),
        ("rit", SKED)
    );
    b.e().request_rit(0);
    b.run(1_000.0);
    b.pick(still);
    b.run(3_000.0);
    b.e().set_tier(Tier::Ft8);
    b.run(1_000.0);
    assert_eq!(
        (b.says().as_str(), radio.lock().unwrap().dial),
        ("mode", b.sked())
    );

    b.e().set_tier(Tier::Jt65);
    b.e().set_frequency(SKED as f64 / 1e6, "23cm", "USB");
    b.run(1_000.0);
    b.pick(still);
    b.run(3_000.0);
    assert_eq!(radio.lock().unwrap().dial, SKED + 1_500, "premise");
    let engine = Arc::clone(&b.engine);
    (b.state).stop_for_shutdown(&engine, &mut b.backend, &mut b.rig);
    assert_eq!(radio.lock().unwrap().dial, SKED);

    // …and never under a key at the radio.
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(still);
    b.run(3_000.0);
    // The mic held at the radio: Nexus's own unkey does not end it.
    let mut state = std::mem::replace(&mut b.state, loop_state());
    state.cat_ok = Some(true);
    radio.lock().unwrap().keyed = true;
    let had = radio.lock().unwrap().writes.len();
    state.moon_leaves_the_radio(&mut b.rig, Some(SKED));
    assert_eq!(radio.lock().unwrap().writes.len(), had);
}

#[test]
fn a_radio_that_is_left_gets_the_sked_frequency() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    let (here, other) = {
        let mut e = b.e();
        let here = e.settings().active_radio;
        let other = e.add_radio();
        e.set_active_radio(here);
        (here, other)
    };
    b.run(3_000.0);
    b.pick(still);
    b.run(3_000.0);
    assert_eq!(radio.lock().unwrap().dial, SKED + 1_500, "premise");
    let pool: MonitorPool = Arc::new(MonitorConnections::new(Vec::new()));
    let (mut last, pending) = (here, std::sync::atomic::AtomicBool::new(false));
    b.e().set_active_radio(other);
    handoff_if_switched(
        &b.engine,
        &pool,
        &mut b.rig,
        &mut b.backend,
        &mut b.state,
        &mut last,
        &pending,
    );
    assert_eq!(last, other, "premise: handed over");
    assert_eq!(radio.lock().unwrap().dial, SKED);
}

/// With None the loop takes the dial it always took: no write, no PTT reading of its own, no lock.
#[test]
fn with_none_picked_the_loop_does_nothing_new() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.e().moon_pick(None, "", moving).unwrap();
    for _ in 0..1_200 {
        b.tick();
        assert!(!b.state.moon_asked_ptt);
        assert_eq!(b.e().rig_dial_hz(), SKED);
    }
    assert!(radio.lock().unwrap().writes.is_empty());
    assert!(b.e().tx_allowed());
    assert_eq!(b.says(), "none");
}

/// What other programs and the spots are told is the sked frequency: everything in the loop goes by
/// `Settings::dial_hz`, and only the push asks for the steered dial.
#[test]
fn udp_and_spots_carry_the_sked_frequency() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    let before = wsjtx_status(&b.e(), 0, "W9XYZ", "EN37", 0, false);
    b.pick(still);
    b.run(3_000.0);
    assert_eq!(radio.lock().unwrap().dial, SKED + 1_500, "premise");
    let told = wsjtx_status_change(&before, &b.e()).expect("a change");
    assert_eq!(told.dial_freq, SKED);
    let source = include_str!("../../service.rs");
    assert_eq!(source.matches("rig_dial_hz()").count(), 1);
}

/// Another radio is chosen just as this one misses one answer: it is asked a second time, so it is
/// on the sked frequency when it is chosen again, and that is what Nexus takes from it.
#[test]
fn a_radio_that_is_left_with_one_answer_lost_still_gets_the_sked_frequency() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(still);
    b.run(3_000.0);
    assert_eq!(radio.lock().unwrap().dial, SKED + 1_500, "premise");
    radio.lock().unwrap().deaf_to_next = 1;
    b.state.moon_leaves_the_radio(&mut b.rig, Some(SKED));
    assert_eq!(radio.lock().unwrap().dial, SKED);
    // A radio that answers nothing is not asked for ever.
    radio.lock().unwrap().deaf_to_writes = true;
    let had = radio.lock().unwrap().writes.len();
    b.state.moon_leaves_the_radio(&mut b.rig, Some(SKED));
    assert_eq!(radio.lock().unwrap().writes.len(), had + 2);
}

/// The PC clock set back ten minutes: the receiver goes on following.
#[test]
fn a_clock_set_back_is_followed_from_there() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(fast);
    b.run(5_000.0);
    b.now -= 600_000.0;
    radio.lock().unwrap().writes.clear();
    b.run(30_000.0);
    let had = radio.lock().unwrap().writes.len();
    assert!(had > 20, "{had} writes in half a minute");
    assert_eq!((b.sked(), b.says().as_str()), (SKED, "follows"));
}

/// CAT gone and the link opened again, with the radio still where it was steered to.
#[test]
fn a_link_opened_again_leaves_the_sked() {
    let (mut b, (radio, _)) = Bench::on_hamlib(1);
    b.pick(moving);
    for _ in 0..3 {
        b.run(5_000.0);
        radio.lock().unwrap().off = true;
        b.run(20_000.0);
        assert_eq!(b.says(), "catDown", "premise");
        radio.lock().unwrap().off = false;
        b.run(60_000.0);
        assert_eq!((b.sked(), b.says().as_str()), (SKED, "follows"));
    }
}

/// Tuned up and back, and again twenty minutes later over the same dials: the sked frequency goes by
/// what the knob was turned, and the radio stays where the operator stopped. Clicks of 100 Hz, and a
/// spin that covers more between two readings than a VFO is taken to be away from the other.
#[test]
fn a_knob_turned_over_the_same_dials_again_moves_the_sked_by_what_it_was_turned() {
    for by in [100, 15_000] {
        let (mut b, (radio, _)) = Bench::on_hamlib(1);
        b.pick(moving);
        b.run(20_000.0);
        let mut sked = SKED;
        for (lap, up) in [(1, true), (1, false), (2, true), (2, false)] {
            for i in 1..=20 {
                while b.state.moon_asked_ptt {
                    b.tick();
                }
                let to = SKED + 2_000 + by * if up { i } else { 20 - i };
                let was = std::mem::replace(&mut radio.lock().unwrap().dial, to);
                sked = sked + to - was;
                b.run(200.0);
            }
            let stopped = radio.lock().unwrap().dial;
            b.run(3_000.0);
            let ran = radio.lock().unwrap().dial.abs_diff(stopped);
            let what = format!("by {by}, lap {lap}, up {up}");
            assert_eq!(b.sked(), sked, "{what}");
            assert!(ran <= 2, "{what}: ran {ran} Hz from where it was stopped");
            if !up {
                b.run(1_200_000.0);
            }
        }
    }
}

/// While a VFO just selected has not been read nothing is written, and a "not keyed" heard before that
/// reading does not count for the write after it.
#[test]
fn a_write_held_for_a_vfo_just_selected_asks_for_the_ptt_again() {
    let mut state = loop_state();
    (state.cat_ok, state.reads_ptt) = (Some(true), true);
    let engine = engine_on(IC9700);
    let mut e = engine.lock().unwrap();
    e.set_operating_mode("digital", false);
    e.set_tier(Tier::Jt65);
    e.set_frequency(SKED as f64 / 1e6, "23cm", "USB");
    e.set_cat_status(Some(true), String::new());
    e.moon_pick(Some(MoonMethod::Constant), "", still).unwrap();
    let rig = Rig::vox();
    state.moon_step(&mut e, &rig, T0, true);
    assert_eq!(state.last_ptt_poll, 0.0, "premise: it asks first");
    state.last_ptt_poll = T0;
    state.vfo_select_unread = Some(true);
    state.moon_step(&mut e, &rig, T0 + 100.0, true);
    state.vfo_select_unread = None;
    state.moon_step(&mut e, &rig, T0 + 200.0, true);
    assert_eq!((e.rig_dial_hz(), state.last_ptt_poll), (SKED, 0.0));
    // CONTROL: the answer of now, and it goes out.
    state.last_ptt_poll = T0 + 200.0;
    state.moon_step(&mut e, &rig, T0 + 300.0, true);
    assert_eq!(e.rig_dial_hz(), SKED + 1_500);
}
