//! A radio LEFT IN SPLIT when the operator switched to another one. Nothing turned that split off,
//! and nothing remembered it: back on that radio Nexus showed no split and judged the licence on
//! the dial, while the next PTT went out on the split. And the split the radio last READ: kept
//! past a confirmed split off, it was still judged while the radio sent on its dial.
//!
//! Both rules here: where the radio transmits is where Nexus judged it, or Nexus does not key.
//! The two radios are rigctlds in front of radios that keep a dial, a VFO B and a split of their
//! own and note where each key went out; the switch and the loop are the real
//! `handoff_if_switched` and `RadioLoop::step`.
use super::*;
use tempo_app::engine::TxFreqVerdict;

/// How the radio answers `S 0`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum SplitOff {
    #[default]
    Taken,
    /// `RPRT -9`, and not taken.
    Refused,
    /// `RPRT -11`: it has no such command.
    NoCommand,
    /// No answer at all, and not taken.
    Silent,
}

#[derive(Default)]
struct Radio {
    vfo_a: u64,
    vfo_b: u64,
    split: bool,
    /// Its own microphone is keyed.
    mic: bool,
    /// Nexus has it keyed.
    keyed: bool,
    off: SplitOff,
    /// It cannot report its PTT (`t` is `RPRT -11`).
    no_ptt_read: bool,
    /// It answers nothing at all (switched off).
    dead: bool,
    /// Each key: where it went out, and whether in split.
    keys: Vec<(u64, bool)>,
    /// Every split off that came while its own microphone was keyed.
    off_under_mic: usize,
    /// Every split, TX dial, dial and PTT line.
    wire: Vec<String>,
}

impl Radio {
    fn answer(&mut self, line: &str) -> Option<String> {
        if self.dead {
            return None;
        }
        if ["S ", "I ", "F ", "T "].iter().any(|v| line.starts_with(v)) {
            self.wire.push(line.to_string());
        }
        let ptt = u8::from(self.mic || self.keyed);
        match line {
            "f" => return Some(format!("{}\n", self.vfo_a)),
            "m" => return Some("USB\n2400\n".into()),
            "s" => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            "i" => return Some(format!("{}\n", self.vfo_b)),
            "t" if self.no_ptt_read => return Some("RPRT -11\n".into()),
            "t" => return Some(format!("{ptt}\n")),
            "T 0" => self.keyed = false,
            _ if line.starts_with("T ") => {
                self.keyed = true;
                let at = if self.split { self.vfo_b } else { self.vfo_a };
                self.keys.push((at, self.split));
            }
            _ if line.starts_with("S 0") => {
                self.off_under_mic += usize::from(self.mic);
                match self.off {
                    SplitOff::Taken => self.split = false,
                    SplitOff::Refused => return Some("RPRT -9\n".into()),
                    SplitOff::NoCommand => return Some("RPRT -11\n".into()),
                    SplitOff::Silent => return None,
                }
            }
            _ if line.starts_with("S 1") => self.split = true,
            _ if line.starts_with("F ") => self.vfo_a = line[2..].parse().unwrap(),
            _ if line.starts_with("I ") => self.vfo_b = line[2..].parse().unwrap(),
            _ => {}
        }
        Some("RPRT 0\n".into())
    }
}

fn serve(radio: Radio) -> (String, u16, Arc<Mutex<Radio>>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let radio = Arc::new(Mutex::new(radio));
    let served = Arc::clone(&radio);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            let mut out = stream.try_clone().unwrap();
            for line in BufReader::new(stream).lines() {
                let Ok(line) = line else { break };
                let Some(reply) = served.lock().unwrap().answer(line.trim()) else {
                    continue;
                };
                if out.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    (format!("127.0.0.1:{port}"), port, radio)
}

/// Radio A (id 0) on 14.250 USB and radio B on 7.200 LSB, both connected; Nexus is on A.
struct Station {
    engine: Arc<Mutex<Engine>>,
    pool: MonitorPool,
    rig: Rig,
    state: RadioLoop,
    backend: MockBackend,
    last_active: u32,
    b_id: u32,
    a: Arc<Mutex<Radio>>,
    b: Arc<Mutex<Radio>>,
    /// Nexus can read the radios' split directly.
    reads_split: bool,
    now: f64,
}

impl Station {
    fn new(reads_split: bool) -> Station {
        let (a_addr, a_port, a) = serve(Radio {
            vfo_a: 14_250_000,
            ..Radio::default()
        });
        let (b_addr, b_port, b) = serve(Radio {
            vfo_a: 7_200_000,
            ..Radio::default()
        });
        let (engine, pool, rig, mut state, b_id) =
            w0_scene((&a_addr, a_port), (&b_addr, b_port), false);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("general");
            for radio in [b_id, 0] {
                e.set_active_radio(radio);
                let mut s = e.settings().clone();
                s.split_detect_enabled = reads_split;
                e.apply_settings(s);
            }
            e.set_active_radio(b_id);
            e.set_frequency(7.200, "40m", "LSB");
            e.set_active_radio(0);
        }
        state.rx_ranges_probed = true;
        state.tuner_probed = true;
        state.smeter_supported = Some(true);
        state.level_supported = [Some(false); N_LEVELS];
        state.cat_ok = Some(true);
        let mut s = Station {
            engine,
            pool,
            rig,
            state,
            backend: MockBackend::new(),
            last_active: 0,
            b_id,
            a,
            b,
            reads_split,
            now: 5_000.0,
        };
        s.run(3_000.0);
        s
    }

    /// Radio A in a split Nexus set, 14.280, and the operator on radio B since.
    fn a_left_in_split() -> Station {
        let mut s = Station::new(false);
        s.split(Some(14.280));
        s.run(500.0);
        assert!(s.a.lock().unwrap().split, "premise");
        s.to(s.b_id);
        s.run(3_000.0);
        assert!(s.a.lock().unwrap().split, "premise: nothing turned it off");
        s.a.lock().unwrap().wire.clear();
        s
    }

    fn tick(&mut self) {
        use crate::baud_ladder::SplitDetect;
        self.now += 20.0;
        self.state.split_detect = Some(if self.reads_split {
            SplitDetect::Native
        } else {
            SplitDetect::Absent
        });
        loop_tick(
            &self.engine,
            &self.pool,
            &mut self.rig,
            &mut self.state,
            &mut self.last_active,
            &mut self.backend,
            self.now,
        );
    }

    fn run(&mut self, ms: f64) {
        for _ in 0..(ms / 20.0) as u32 {
            self.tick();
        }
    }

    fn to(&self, id: u32) {
        self.engine.lock().unwrap().set_active_radio(id);
    }

    fn dial(&self, mhz: f64) {
        self.engine.lock().unwrap().set_frequency(mhz, "20m", "USB");
    }

    fn split(&self, tx: Option<f64>) {
        self.engine
            .lock()
            .unwrap()
            .request_operator_split(tx)
            .unwrap();
    }

    fn ptt(&self, on: bool) {
        let mut e = self.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.set_ptt(on);
    }

    /// A second and a half of PTT on radio A (a press the loop holds is tried again within one): where it went out and whether in split, with the frequency
    /// Nexus judged as the key went down; `None` when Nexus did not key it.
    fn over(&mut self) -> Option<((u64, bool), u64)> {
        let before = self.a.lock().unwrap().keys.len();
        self.ptt(true);
        let mut judged = None;
        for _ in 0..75 {
            self.tick();
            if judged.is_none() && self.a.lock().unwrap().keys.len() > before {
                judged = Some(self.judged());
            }
        }
        self.ptt(false);
        self.run(200.0);
        assert!(!self.a.lock().unwrap().keyed, "unkeyed at the release");
        let at = self.a.lock().unwrap().keys.get(before).copied()?;
        Some((at, judged.unwrap()))
    }

    fn judged(&self) -> u64 {
        let verdict = self.engine.lock().unwrap().tx_freq_verdict();
        match verdict {
            TxFreqVerdict::Simplex(f) | TxFreqVerdict::Split(f) => (f * 1e6).round() as u64,
            TxFreqVerdict::SplitUnverified => 0,
        }
    }

    fn allowed(&self) -> bool {
        self.engine.lock().unwrap().tx_allowed()
    }

    fn told(&self) -> String {
        self.engine.lock().unwrap().snapshot().radio.cat_detail
    }

    fn offs(&self) -> usize {
        let a = self.a.lock().unwrap();
        a.wire.iter().filter(|l| l.starts_with("S 0")).count()
    }
}

/// An over on the dial `hz`, in simplex, judged there.
fn on_the_dial(hz: u64) -> Option<((u64, bool), u64)> {
    Some(((hz, false), hz))
}

/// ⛔ Split on A, over to B, back to A, PTT: A was still in split, so it went out on 14.280 while
/// Nexus showed 14.250 with no split and judged the licence there.
#[test]
fn back_on_a_radio_left_in_split_the_ptt_goes_out_where_nexus_shows() {
    for (how, wait) in [
        ("at once", 0.0),
        ("1 s", 1_000.0),
        ("5 s", 5_000.0),
        ("30 s", 30_000.0),
        ("dial change", 1_000.0),
    ] {
        let mut s = Station::a_left_in_split();
        s.to(0);
        s.run(wait);
        let mut dial = 14_250_000;
        if how == "dial change" {
            s.dial(14.260);
            s.run(1_000.0);
            dial = 14_260_000;
        }
        if how == "at once" {
            // Pressed in the instant of the switch: no key, and none on the split.
            assert_eq!(s.over(), None, "{how}");
        }
        assert_eq!(s.over(), on_the_dial(dial), "{how}");
        assert!(!s.a.lock().unwrap().split, "{how}");
    }
}

/// The same, away and back before the loop has made either switch: a press in that instant is
/// refused, the next one goes out on the dial.
#[test]
fn away_and_back_before_the_loop_looks_is_the_same() {
    let mut s = Station::new(false);
    s.split(Some(14.280));
    s.run(500.0);
    s.to(s.b_id);
    s.to(0);
    assert_eq!(s.over(), None);
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// ⛔ Split off, confirmed, and PTT at once, with "Follow the radio's split" on: the radio sends on
/// its dial, and Nexus went on judging the split it had read before. A General on 14.195 was sent
/// out there, outside the phone privileges, on the strength of 14.230.
#[test]
fn a_confirmed_split_off_is_judged_on_the_dial_at_once() {
    for mic in [false, true] {
        for (wait, dial, may) in [
            (20.0, 14.195, false),
            (1_000.0, 14.195, false),
            (20.0, 14.250, true),
        ] {
            let mut s = Station::new(true);
            s.dial(dial);
            s.run(1_000.0);
            s.split(Some(dial + 0.035));
            s.run(5_000.0);
            let split = ((dial + 0.035) * 1e6).round() as u64;
            assert_eq!(s.judged(), split, "premise: the split is judged");
            s.a.lock().unwrap().mic = mic;
            s.split(None);
            s.run(wait);
            s.a.lock().unwrap().mic = false;
            assert!(!s.a.lock().unwrap().split, "premise: taken");
            let hz = (dial * 1e6).round() as u64;
            let want = if may { on_the_dial(hz) } else { None };
            assert_eq!(s.over(), want, "mic {mic}, {wait} ms after, on {dial}");
        }
    }
}

/// A radio that refuses split off, or does not answer it, may still be in split: no key, and the
/// CAT line says why and what to do.
#[test]
fn a_radio_that_does_not_confirm_split_off_is_not_keyed() {
    for off in [SplitOff::Refused, SplitOff::Silent] {
        let mut s = Station::a_left_in_split();
        s.a.lock().unwrap().off = off;
        s.to(0);
        s.run(1_000.0);
        assert!(!s.allowed(), "{off:?}");
        assert_eq!(s.told(), SPLIT_OFF_UNCONFIRMED, "{off:?}");
        assert_eq!(s.over(), None, "{off:?}");
    }
}

/// One that has no split command has no split to be in, as WSJT-X takes it: not held.
#[test]
fn a_radio_with_no_split_off_command_is_not_held() {
    let mut s = Station::a_left_in_split();
    {
        let mut a = s.a.lock().unwrap();
        (a.off, a.split) = (SplitOff::NoCommand, false);
    }
    s.to(0);
    s.run(1_000.0);
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// Each way out of the hold: the radio takes a split off again (a frequency change, or SPLIT
/// pressed off), takes a new split, or itself reads "not in split".
#[test]
fn each_way_out_of_the_hold_frees_the_radio() {
    let held = |reads_split: bool| {
        let mut s = Station::a_left_in_split();
        s.a.lock().unwrap().off = SplitOff::Refused;
        s.to(0);
        s.run(1_000.0);
        assert!(!s.allowed(), "premise: held");
        s.reads_split = reads_split;
        s
    };
    let mut s = held(false);
    s.a.lock().unwrap().off = SplitOff::Taken;
    s.dial(14.260);
    s.run(200.0);
    assert_eq!(s.over(), on_the_dial(14_260_000), "a frequency change");

    let mut s = held(false);
    s.a.lock().unwrap().off = SplitOff::Taken;
    s.split(None);
    s.run(200.0);
    assert_eq!(s.over(), on_the_dial(14_250_000), "split off pressed");

    let mut s = held(false);
    s.split(Some(14.270));
    s.run(200.0);
    let split = Some(((14_270_000, true), 14_270_000));
    assert_eq!(s.over(), split, "a new split, though split off is refused");

    let mut s = held(true);
    {
        let mut e = s.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.split_detect_enabled = true;
        e.apply_settings(set);
    }
    s.run(4_000.0);
    assert!(!s.allowed(), "control: it reads its split on");
    s.a.lock().unwrap().split = false;
    s.run(4_000.0);
    assert_eq!(s.over(), on_the_dial(14_250_000), "turned off at the radio");
}

/// Switched off while Nexus was on the other radio, and on again some time after the return: held
/// until it answers, and a frequency change then frees it.
#[test]
fn a_radio_that_is_off_at_the_return_is_held_until_it_takes_split_off() {
    let mut s = Station::a_left_in_split();
    s.a.lock().unwrap().dead = true;
    s.to(0);
    s.run(2_000.0);
    assert!(!s.allowed());
    s.a.lock().unwrap().dead = false;
    s.run(60_000.0);
    assert!(!s.allowed(), "nothing has turned its split off");
    assert_eq!(
        s.told(),
        SPLIT_OFF_UNCONFIRMED,
        "and the operator reads why"
    );
    s.dial(14.260);
    s.run(1_000.0);
    assert_eq!(s.over(), on_the_dial(14_260_000));
}

/// A radio Nexus never put in split is sent no split off on the way back and is not held, whatever
/// else was on: a repeater's shift, XIT, or the FT screen with Split Operation on Rig or Fake It.
#[test]
fn a_radio_never_in_split_is_sent_nothing_and_not_held() {
    use tempo_app::settings::SplitMode;
    for what in ["phone", "repeater", "xit", "ft rig", "ft fake it"] {
        let mut s = Station::new(false);
        {
            let mut e = s.engine.lock().unwrap();
            let mut set = e.settings().clone();
            match what {
                "repeater" => set.rptr_shift = "plus".into(),
                "ft rig" => set.split_mode = SplitMode::Rig,
                "ft fake it" => set.split_mode = SplitMode::FakeIt,
                _ => {}
            }
            e.apply_settings(set);
            if what == "xit" {
                e.request_xit(200);
            }
            if what.starts_with("ft") {
                e.set_operating_mode("digital", false);
            }
        }
        s.run(1_000.0);
        s.to(s.b_id);
        s.run(2_000.0);
        s.a.lock().unwrap().wire.clear();
        s.a.lock().unwrap().off = SplitOff::Refused;
        s.to(0);
        s.run(1_000.0);
        assert_eq!(s.offs(), 0, "{what}");
        assert!(!s.engine.lock().unwrap().split_unknown(), "{what}");
    }
}

/// The split off the radio switched TO is sent, refused by one that was never in split, is no
/// reason to hold it again at every return.
#[test]
fn a_radio_never_in_split_that_refuses_split_off_is_free_on_the_next_return() {
    let mut s = Station::new(false);
    s.b.lock().unwrap().off = SplitOff::Refused;
    s.split(Some(14.280));
    s.run(500.0);
    s.to(s.b_id);
    s.run(2_000.0);
    assert!(
        s.engine.lock().unwrap().split_unknown(),
        "premise: the split off sent to the radio switched to was refused"
    );
    s.to(0);
    s.run(2_000.0);
    assert!(s.allowed(), "A took its split off");
    s.to(s.b_id);
    s.run(2_000.0);
    assert!(!s.engine.lock().unwrap().split_unknown());

    // Put in split since, and its split off refused: now it is one left in split.
    s.split(Some(7.230));
    s.run(500.0);
    s.split(None);
    s.run(500.0);
    s.to(0);
    s.run(2_000.0);
    s.to(s.b_id);
    s.run(2_000.0);
    assert!(!s.allowed(), "still in split, and not said to be out of it");
}

/// ⛔ The IC-9700 left in SATELLITE MODE, its uplink on the Sub: the same fault by the same road.
/// Its CI-V link remembers that the split is satellite mode, so the split off sent on the way back
/// takes the radio out of it, and never sends the A/B split off (`0F 00`) that would leave it there.
#[test]
fn an_icom_left_in_satellite_mode_is_taken_out_of_it_on_the_way_back() {
    let (d, rig, regs) = civ_daemon_rig(false);
    let engine = sat_pick_engine();
    let (e, r) = (Arc::clone(&engine), Arc::clone(&regs));
    let mut tick = 0;
    ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 100, move |_| {
        tick += 1;
        if tick == 50 {
            assert!(r.lock().unwrap().satmode, "premise: the uplink is on");
            let mut e = e.lock().unwrap();
            let here = e.settings().active_radio;
            let other = e.add_radio();
            e.set_active_radio(other);
            // The split off this switch owes goes to the other radio, which takes it.
            assert_eq!(e.take_split_request(), Some(None));
            e.rig_split_cleared();
            e.set_active_radio(here);
        }
    });
    let r = regs.lock().unwrap();
    assert!(!r.satmode, "out of satellite mode");
    assert!(
        !r.log.iter().any(|(cmd, _)| *cmd == 0x0F),
        "never 0F at a radio in satellite mode"
    );
    let e = engine.lock().unwrap();
    assert!(!e.split_unknown(), "confirmed");
    assert_eq!(
        e.tx_freq_verdict(),
        TxFreqVerdict::Simplex(e.settings().dial_mhz)
    );
}

/// A radio removed while it was left in split takes that with it: the next radio added gets the
/// same id, and is not held for a split it was never in.
#[test]
fn a_radio_added_with_a_removed_ones_id_is_not_held_for_its_split() {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    let first = e.settings().active_radio;
    let removed = e.add_radio();
    e.set_active_radio(removed);
    e.request_split(Some(14.280));
    e.set_active_radio(first);
    assert!(e.remove_radio(removed));
    assert_eq!(e.add_radio(), removed, "premise: the id is used again");
    e.set_active_radio(removed);
    assert!(!e.split_unknown());
}

/// ⛔ Radio A keyed at its OWN microphone, in the split it was left in, as the operator comes back
/// to it: split off now would move that voice from the split onto the receive frequency. Nexus asks
/// the radio first, keys nothing meanwhile, and sends it once the radio has unkeyed.
#[test]
fn split_off_on_the_way_back_waits_for_the_radios_own_microphone() {
    let mut s = Station::a_left_in_split();
    s.a.lock().unwrap().mic = true;
    s.to(0);
    s.run(5_000.0);
    assert_eq!(s.over(), None, "no key of Nexus's meanwhile");
    let said = s.state.hold_line.clone().expect("the operator is told");
    assert!(said.starts_with("Waiting for the radio"), "{said}");
    assert!(
        !said.contains("go back to"),
        "no way out that is none: {said}"
    );
    {
        let a = s.a.lock().unwrap();
        assert_eq!(
            (a.off_under_mic, a.split),
            (0, true),
            "the over goes on in split"
        );
    }
    s.a.lock().unwrap().mic = false;
    s.run(RIG_PTT_POLL_MS + 200.0);
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// A frequency picked during that wait is the one the radio is on after it, with split off: the
/// request waits in the engine, and nothing older than the pick is sent.
#[test]
fn a_frequency_picked_during_the_wait_is_where_the_next_ptt_goes() {
    let mut s = Station::a_left_in_split();
    s.a.lock().unwrap().mic = true;
    s.to(0);
    s.run(2_000.0);
    s.split(Some(14.300));
    s.dial(14.260);
    s.run(2_000.0);
    s.a.lock().unwrap().mic = false;
    s.run(RIG_PTT_POLL_MS + 500.0);
    assert_eq!(s.over(), on_the_dial(14_260_000));
}

/// A radio that cannot report its PTT is not waited for, and neither is one because of what the
/// OTHER radio's last read said: split off goes out as soon as the radio itself has been asked.
#[test]
fn only_the_radios_own_answer_makes_the_split_off_wait() {
    for no_ptt_read in [false, true] {
        let mut s = Station::a_left_in_split();
        s.a.lock().unwrap().no_ptt_read = no_ptt_read;
        s.to(0);
        s.run(100.0);
        assert!(!s.a.lock().unwrap().split, "no PTT read {no_ptt_read}");
        assert!(s.allowed(), "no PTT read {no_ptt_read}");
    }
    let mut s = Station::a_left_in_split();
    s.b.lock().unwrap().mic = true;
    s.run(2_000.0);
    assert!(s.state.rig_keyed, "premise: B reads keyed");
    s.to(0);
    s.run(100.0);
    assert!(s.allowed(), "B's microphone says nothing of A");
}

/// A PTT read stuck at "transmitting" is no hold for ever: SPLIT on and off ends it.
#[test]
fn split_pressed_on_and_off_ends_the_wait_on_a_stuck_ptt_read() {
    let mut s = Station::a_left_in_split();
    s.a.lock().unwrap().mic = true;
    s.to(0);
    s.run(3_000.0);
    assert!(!s.allowed(), "premise: waiting");
    s.split(Some(14.270));
    s.run(500.0);
    s.split(None);
    s.run(500.0);
    assert!(!s.a.lock().unwrap().split);
    assert!(s.allowed());
}
