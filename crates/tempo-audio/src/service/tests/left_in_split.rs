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

mod other_answers;
mod radio_changed_at_the_key;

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

type Told = Arc<dyn Fn(&str) + Send + Sync>;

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
    /// Dead until a line starting with this one comes, which it answers.
    wakes_on: Option<&'static str>,
    /// This many of the next dial and mode writes are left without an answer.
    leaves_writes: u32,
    /// Every line that came while it was dead.
    lost: Vec<String>,
    /// It holds each `T 0` for a refusal, still keyed (its unkey stays owed).
    refuses_unkey: bool,
    /// Every split off that came while Nexus had it keyed.
    off_under_key: usize,
    /// Each key: where it went out, and whether in split.
    keys: Vec<(u64, bool)>,
    /// Every split off that came while its own microphone was keyed.
    off_under_mic: usize,
    /// Every split, TX dial, dial and PTT line.
    wire: Vec<String>,
    /// Every line that keys the radio: its PTT, its own keyer, its voice memories, its tuner.
    keyed_by: Vec<String>,
    /// It refuses every split TX frequency (`I`), split itself taken.
    refuses_split_freq: bool,
    /// Told every line that comes, before its answer goes out.
    at_each_line: Option<Told>,
    /// Done once, when a line starting so has come and its answer has not gone out yet.
    before_answer: Option<BeforeAnswer>,
    /// What it answers to a line starting so, ahead of everything below.
    says: Vec<(&'static str, &'static str)>,
    /// Every line that came.
    asked: Vec<String>,
}

type BeforeAnswer = (&'static str, Box<dyn FnOnce() + Send>);

impl Radio {
    fn answer(&mut self, line: &str) -> Option<String> {
        if self.dead && self.wakes_on.is_some_and(|l| line.starts_with(l)) {
            self.dead = false;
        }
        if self.dead {
            self.lost.push(line.to_string());
            return None;
        }
        self.asked.push(line.to_string());
        if self.leaves_writes > 0 && ["F ", "M "].iter().any(|v| line.starts_with(v)) {
            self.leaves_writes -= 1;
            return None;
        }
        if let Some((_, says)) = self.says.iter().find(|(l, _)| line.starts_with(l)) {
            return Some(says.to_string());
        }
        if ["S ", "I ", "F ", "T "].iter().any(|v| line.starts_with(v)) {
            self.wire.push(line.to_string());
        }
        if line != "T 0"
            && ["T ", "b ", "\\send_", "U TUNER 2"]
                .iter()
                .any(|v| line.starts_with(v))
        {
            self.keyed_by.push(line.to_string());
        }
        let ptt = u8::from(self.mic || self.keyed);
        match line {
            "f" => return Some(format!("{}\n", self.vfo_a)),
            "m" => return Some("USB\n2400\n".into()),
            "s" => return Some(format!("{}\nVFOB\n", u8::from(self.split))),
            "i" => return Some(format!("{}\n", self.vfo_b)),
            "t" if self.no_ptt_read => return Some("RPRT -11\n".into()),
            "t" => return Some(format!("{ptt}\n")),
            "T 0" if self.refuses_unkey => return Some("RPRT -1\n".into()),
            "T 0" => self.keyed = false,
            _ if line.starts_with("T ") => {
                self.keyed = true;
                let at = if self.split { self.vfo_b } else { self.vfo_a };
                self.keys.push((at, self.split));
            }
            _ if line.starts_with("S 0") => {
                self.off_under_mic += usize::from(self.mic);
                self.off_under_key += usize::from(self.keyed);
                match self.off {
                    SplitOff::Taken => self.split = false,
                    SplitOff::Refused => return Some("RPRT -9\n".into()),
                    SplitOff::NoCommand => return Some("RPRT -11\n".into()),
                    SplitOff::Silent => return None,
                }
            }
            _ if line.starts_with("S 1") => self.split = true,
            _ if line.starts_with("F ") => self.vfo_a = line[2..].parse().unwrap(),
            _ if line.starts_with("I ") && self.refuses_split_freq => {
                return Some("RPRT -9\n".into())
            }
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
                let (reply, before_answer, each) = {
                    let mut radio = served.lock().unwrap();
                    let reply = radio.answer(line.trim());
                    let due = |(start, _): &mut BeforeAnswer| line.starts_with(*start);
                    let once = radio.before_answer.take_if(due);
                    (reply, once, radio.at_each_line.clone())
                };
                if let Some(told) = each {
                    told(line.trim());
                }
                if let Some((_, act)) = before_answer {
                    act();
                }
                let Some(reply) = reply else {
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
    a_addr: String,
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
            a_addr,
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

    /// A tick in which a radio with no connection is opened at `opens`, or fails to open.
    fn tick_opening(&mut self, opens: Option<&str>) {
        self.tick_opening_in(opens, 0);
    }

    /// …the open taking `took` ms of the tick, on the test's clock.
    fn tick_opening_in(&mut self, opens: Option<&str>, took: u64) {
        self.tick_opening_with(opens, took, || {});
    }

    /// …and `meanwhile` happens as the port has come open.
    fn tick_opening_with(&mut self, opens: Option<&str>, took: u64, meanwhile: impl Fn()) {
        self.now += 20.0;
        let into_tick = self.state.tick_ms.clone();
        let pending = std::sync::atomic::AtomicBool::new(false);
        handoff_if_switched(
            &self.engine,
            &self.pool,
            &mut self.rig,
            &mut self.backend,
            &mut self.state,
            &mut self.last_active,
            &pending,
        );
        let mut reopen = |_: &Transport, _: bool| {
            into_tick.store(took, std::sync::atomic::Ordering::SeqCst);
            meanwhile();
            match opens {
                Some(addr) => (
                    Rig::with_control(Some(addr.to_string()), PttMode::Cat),
                    None,
                    CatProbe::status(Some(true), "CAT OK"),
                ),
                None => (Rig::vox(), None, CatProbe::status(Some(false), "no CAT")),
            }
        };
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &no_sinks(),
                self.now,
                &mut mock_reopen_audio(),
                &mut reopen,
                &mut StationSinks::new(),
            )
            .unwrap();
        self.state
            .tick_ms
            .store(0, std::sync::atomic::Ordering::SeqCst);
        self.now += took as f64;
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

    /// `act` on the engine once, between radio A taking a line that starts so and its answer.
    fn before_a_answers(&self, line: &'static str, act: impl FnOnce(&mut Engine) + Send + 'static) {
        let engine = Arc::clone(&self.engine);
        let act = Box::new(move || act(&mut engine.lock().unwrap()));
        self.a.lock().unwrap().before_answer = Some((line, act));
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

/// ⛔ Back on A, left in split, while B still owes Nexus an answer: to the split off that went with
/// the switch, or to a read of its split. B's answer was taken for A's, so A's split off went out
/// without asking whether A was keyed, and moved an over at A's own microphone. Whenever B
/// answers, or does not, and whenever the way back is taken, the over stays where it is; A's split
/// goes off once it is over, and the next PTT is on the dial.
#[test]
fn an_answer_of_the_radio_just_left_is_not_taken_for_the_one_switched_to() {
    for (line, follow) in [("S 0", false), ("s", true)] {
        for (answers_after, back_meanwhile) in [
            (20, true),
            (300, true),
            (1_200, true),
            (20, false),
            (1_200, false),
        ] {
            let row = format!("{line}, {answers_after} ms, meanwhile: {back_meanwhile}");
            let mut s = Station::new(follow);
            s.split(Some(14.280));
            s.run(3_000.0);
            if line == "s" {
                s.to(s.b_id);
                s.run(3_000.0);
            }
            s.a.lock().unwrap().mic = true;
            let engine = Arc::clone(&s.engine);
            let half = std::time::Duration::from_millis(answers_after / 2);
            let answer = Box::new(move || {
                std::thread::sleep(half);
                if back_meanwhile {
                    engine.lock().unwrap().set_active_radio(0);
                }
                std::thread::sleep(half);
            });
            s.b.lock().unwrap().before_answer = Some((line, answer));
            if line == "S 0" {
                s.to(s.b_id);
            }
            for _ in 0..200 {
                s.tick();
                if s.b.lock().unwrap().before_answer.is_none() {
                    break;
                }
            }
            assert!(
                s.b.lock().unwrap().before_answer.is_none(),
                "premise: {row}"
            );
            if !back_meanwhile {
                s.run(500.0);
                s.to(0);
            }
            s.run(3_000.0);
            {
                let a = s.a.lock().unwrap();
                assert_eq!((a.off_under_mic, a.split), (0, true), "{row}");
            }
            assert!(!s.allowed(), "no key from Nexus meanwhile: {row}");
            s.a.lock().unwrap().mic = false;
            s.run(2_000.0);
            assert!(!s.a.lock().unwrap().split, "{row}");
            assert_eq!(s.over(), on_the_dial(14_250_000), "{row}");
        }
    }
}

/// The other way round: A's answers that come once Nexus is on B say nothing of B. A split A takes
/// is not B's, and one A refuses does not hold B's transmit.
#[test]
fn an_answer_about_the_split_of_the_radio_left_says_nothing_of_the_other() {
    for (refuses, off) in [
        (false, SplitOff::Taken),
        (true, SplitOff::Taken),
        (true, SplitOff::Refused),
    ] {
        for line in ["S 1", "I ", "S 0"] {
            if line == "S 0" && !refuses {
                continue;
            }
            let row = format!("{line}, A refuses the frequency: {refuses}, split off: {off:?}");
            let mut s = Station::new(false);
            {
                let mut a = s.a.lock().unwrap();
                a.refuses_split_freq = refuses;
                a.off = off;
            }
            s.b.lock().unwrap().off = SplitOff::Refused;
            s.split(Some(14.280));
            let b = s.b_id;
            // The switch, and what B's own transmit is judged by at once after A's answer.
            s.before_a_answers(line, move |e| e.set_active_radio(b));
            for _ in 0..50 {
                s.tick();
                if s.a.lock().unwrap().before_answer.is_none() {
                    break;
                }
            }
            {
                let e = s.engine.lock().unwrap();
                assert_eq!(e.standing_split(), None, "{row}");
                assert!(!e.split_unknown(), "{row}");
            }
            assert_eq!(s.judged(), 7_200_000, "{row}");
            // A is still known to be in split, or in doubt.
            s.a.lock().unwrap().off = SplitOff::Taken;
            s.run(1_000.0);
            s.to(0);
            s.run(2_000.0);
            assert!(!s.a.lock().unwrap().split, "{row}");
            assert_eq!(s.over(), on_the_dial(14_250_000), "{row}");
            // B was in no split, so nothing is owed to it on its own return, also when it refused
            // the split off that went with the switch.
            s.b.lock().unwrap().wire.clear();
            s.to(b);
            s.run(1_000.0);
            let b = s.b.lock().unwrap();
            assert!(!b.wire.iter().any(|l| l.starts_with("S ")), "{row}");
        }
    }
}

/// A split asked of A in the tick that also moves its dial, and the radio changed while A takes the
/// dial: the split is sent no more, to neither radio.
#[test]
fn a_split_asked_for_before_the_switch_is_not_sent_after_it() {
    let mut s = Station::new(false);
    s.dial(14.260);
    s.split(Some(14.280));
    let b = s.b_id;
    s.before_a_answers("F 14260000", move |e| e.set_active_radio(b));
    s.run(3_000.0);
    assert!(s.a.lock().unwrap().before_answer.is_none(), "premise");
    for radio in [&s.a, &s.b] {
        let radio = radio.lock().unwrap();
        assert!(!radio.wire.iter().any(|l| l.starts_with("S 1")));
    }
    s.to(0);
    s.run(1_000.0);
    assert_eq!(s.over(), on_the_dial(14_260_000));
}

/// Away and back before the loop makes either switch, a microphone keyed on A since its PTT was
/// last read: A is asked again before its split off.
#[test]
fn away_and_back_before_the_loop_looks_asks_the_microphone_again() {
    let mut s = Station::new(false);
    s.split(Some(14.280));
    s.run(500.0);
    for _ in 0..40 {
        s.a.lock().unwrap().mic = true;
        s.to(s.b_id);
        s.to(0);
        s.tick();
        s.tick();
        assert_eq!(s.a.lock().unwrap().off_under_mic, 0);
        s.a.lock().unwrap().mic = false;
        s.run(1_000.0);
        assert!(!s.a.lock().unwrap().split);
        s.split(Some(14.280));
        s.run(520.0);
        assert!(s.a.lock().unwrap().split, "premise");
    }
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

/// Switched off while Nexus was on the other radio, and on again some time after the return. Held
/// for as long as it is in split, and free only once it has taken split off. Which of the two it is
/// depends on what the radio hears first when it is back, so each is made to come first here:
/// - Nexus's dial write: the link never read as down, the split off lost before it is not sent
///   again by itself, and the operator reads why transmit is held. A frequency change frees it.
/// - a dial read, the re-probe of a link found down: the dial goes out again with the split off,
///   the radio takes it, and Nexus is free on the dial.
#[test]
fn a_radio_off_at_the_return_that_hears_the_dial_first_is_held_until_it_takes_split_off() {
    off_at_the_return(2, "F ");
}

/// The other order, above.
#[test]
fn a_radio_off_at_the_return_that_is_read_first_takes_split_off_and_is_free() {
    off_at_the_return(2, "f");
}

fn off_at_the_return(off_s: u32, first: &'static str) {
    let what = format!("off for {off_s} s, {first:?} heard first");
    let mut s = Station::a_left_in_split();
    s.a.lock().unwrap().dead = true;
    s.to(0);
    s.run(f64::from(off_s) * 1_000.0);
    assert!(!s.allowed(), "{what}: held while it is off");
    s.a.lock().unwrap().wakes_on = Some(first);
    // A link found down is asked again at most every `CAT_RETRY_MAX_MS`.
    for _ in 0..(CAT_RETRY_MAX_MS * 2.0 / 20.0) as u32 {
        assert!(!s.allowed() || !s.a.lock().unwrap().split, "{what}");
        if !s.a.lock().unwrap().dead && s.state.cat_ok == Some(true) {
            break;
        }
        s.tick();
    }
    assert!(!s.a.lock().unwrap().dead, "premise: {what}");
    assert_eq!(s.state.cat_ok, Some(true), "premise: {what}: CAT is back");
    // The line of the very step CAT came back in: a later note would say it again.
    let told = s.told();
    let why = told.starts_with(SPLIT_OFF_UNCONFIRMED);
    assert!(s.allowed() || why, "{what}, as CAT comes back: {told}");
    for _ in 0..500 {
        s.tick();
        assert!(!s.allowed() || !s.a.lock().unwrap().split, "{what}");
    }
    // The radio's own state decides. Read first, it is always sent split off; a dial it hears first
    // recovers the link with no split off, unless the answer came too late to count as one.
    let taken = !s.a.lock().unwrap().split;
    assert!(taken || first != "f", "{what}: split off sent");
    assert_eq!(s.offs(), usize::from(taken), "{what}");
    if taken {
        assert_eq!(s.over(), on_the_dial(14_250_000), "{what}: free");
        return;
    }
    assert!(!s.allowed(), "{what}: held");
    assert_eq!(s.over(), None, "{what}: held");
    let told = s.told();
    assert!(told.starts_with(SPLIT_OFF_UNCONFIRMED), "{what}: {told}");
    s.dial(14.260);
    s.run(1_000.0);
    assert_eq!(s.over(), on_the_dial(14_260_000), "{what}: freed");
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
            // (With the bird still held its uplink is asked for again behind the split off:
            // `vfo_b_satellites::not_confirmed`.)
            e.set_sat_transponder(None);
            e.set_active_radio(here);
        }
    });
    let r = regs.lock().unwrap();
    assert!(!r.satmode, "out of satellite mode");
    assert!(
        !r.log.iter().any(|(cmd, d)| *cmd == 0x0F && !d.is_empty()),
        "never a 0F write at a radio in satellite mode"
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

/// ⛔ A SPLIT THE OPERATOR SET AT THE RADIO'S OWN PANEL, with "Follow the radio's split" on, is
/// theirs: Nexus never made it, so away and back it stays on and is followed, as it always was.
#[test]
fn a_split_set_at_the_radios_panel_stays_on_and_is_followed_on_the_way_back() {
    let mut s = Station::new(true);
    {
        let mut a = s.a.lock().unwrap();
        (a.split, a.vfo_b) = (true, 14_280_000);
    }
    s.run(5_000.0);
    assert_eq!(s.judged(), 14_280_000, "premise: read and followed");
    s.to(s.b_id);
    s.run(3_000.0);
    s.a.lock().unwrap().wire.clear();
    s.to(0);
    s.run(5_000.0);
    assert_eq!(s.offs(), 0, "no split off sent");
    assert!(s.a.lock().unwrap().split, "still on");
    let split = Some(((14_280_000, true), 14_280_000));
    assert_eq!(s.over(), split, "followed: sent and judged on it");
}

/// A split NEXUS set goes off on the way back with "Follow the radio's split" on as well, though
/// the radio reads that split on too.
#[test]
fn a_split_nexus_set_goes_off_on_the_way_back_with_follow_on() {
    let mut s = Station::new(true);
    s.split(Some(14.280));
    s.run(5_000.0);
    assert_eq!(s.judged(), 14_280_000, "premise");
    s.to(s.b_id);
    s.run(3_000.0);
    assert!(s.a.lock().unwrap().split, "premise: left in it");
    s.to(0);
    s.run(1_000.0);
    assert!(!s.a.lock().unwrap().split, "turned off");
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// ⛔ Whose split is it, over a switch away and back? One that stood in Nexus's own goes off; one the
/// operator made at the panel after Nexus's was off (pressed off, or read off) is theirs and stays.
/// What cannot be told from Nexus's own goes off. Each way one radio's splits can follow each other,
/// with "Follow the radio's split" on and off: whether it is still in split back on it, and how many
/// split offs it was sent.
#[test]
fn only_a_split_that_is_still_nexuss_own_goes_off_on_the_way_back() {
    #[derive(Clone, Copy, PartialEq)]
    enum Do {
        /// SPLIT in Nexus on 14.280, or off.
        Nexus(bool),
        /// Split at the radio's panel on 14.290, or off.
        Panel(bool),
    }
    use Do::{Nexus, Panel};
    // Done before leaving, done at the panel while away, then (in split, split offs) back on it
    // with Follow on, and with it off, where Nexus never reads what the panel did.
    type Row = (&'static [Do], Option<Do>, (bool, usize), (bool, usize));
    let rows: [Row; 8] = [
        (&[Panel(true)], None, (true, 0), (true, 0)),
        (
            &[Nexus(true), Nexus(false), Panel(true)],
            None,
            (true, 0),
            (true, 0),
        ),
        (&[], Some(Panel(true)), (true, 0), (true, 0)),
        (
            &[Nexus(true), Panel(false), Panel(true)],
            None,
            (true, 0),
            (false, 1),
        ),
        (
            &[Nexus(true), Panel(false)],
            Some(Panel(true)),
            (true, 0),
            (false, 1),
        ),
        (&[Nexus(true), Panel(false)], None, (false, 0), (false, 1)),
        (&[Nexus(true), Panel(true)], None, (false, 1), (false, 1)),
        (&[Nexus(true)], Some(Panel(true)), (false, 1), (false, 1)),
    ];
    let back = |(before, away, on, off): Row, follow: bool| {
        let want = if follow { on } else { off };
        let mut s = Station::new(follow);
        let act = |s: &Station, what: Do| match what {
            Nexus(on) => s.split(on.then_some(14.280)),
            Panel(on) => {
                let mut a = s.a.lock().unwrap();
                (a.split, a.vfo_b) = (on, 14_290_000);
            }
        };
        for what in before {
            act(&s, *what);
            s.run(5_000.0);
        }
        s.to(s.b_id);
        s.run(1_000.0);
        if let Some(what) = away {
            act(&s, what);
        }
        s.run(1_000.0);
        s.a.lock().unwrap().wire.clear();
        s.to(0);
        s.run(5_000.0);
        let split = s.a.lock().unwrap().split;
        let got = (split, s.offs());
        // Where the next over goes, and where Nexus judged it. A panel split Nexus may not read is
        // not known to it, as ever.
        let at = match split {
            true if follow => Some(((14_290_000, true), 14_290_000)),
            true => Some(((14_290_000, true), 14_250_000)),
            false => on_the_dial(14_250_000),
        };
        let over = s.over();
        (got != want || over != at)
            .then(|| format!("{got:?}, want {want:?}; over {over:?}, want {at:?}"))
    };
    // Each with a station of its own, side by side: they mostly wait for their radios.
    let wrong: Vec<String> = std::thread::scope(|scope| {
        let runs: Vec<_> = (0..rows.len() * 2)
            .map(|i| (i / 2, i % 2 == 0))
            .map(|(n, follow)| (n, follow, scope.spawn(move || back(rows[n], follow))))
            .collect();
        runs.into_iter()
            .filter_map(|(n, follow, run)| {
                let wrong = run.join().unwrap()?;
                Some(format!("row {n}, follow {follow}: {wrong}"))
            })
            .collect()
    });
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// ⛔ The radio changed while the split Nexus asked for is on its way to it: taken by the loop, not
/// yet acknowledged. The radio may have it, so back on it the split is unknown until it is off, also
/// when its panel's split had been read off before that.
#[test]
fn a_split_on_its_way_to_the_radio_at_the_switch_counts_as_left() {
    for read_off_before in [false, true] {
        let mut e = Engine::new("W9XYZ", "EN52", 0);
        let first = e.settings().active_radio;
        let other = e.add_radio();
        if read_off_before {
            e.request_split(Some(14.270));
            assert_eq!(e.take_split_request(), Some(Some(14.270)));
            e.rig_split_applied(14_270_000);
            e.observe_rig_split(false, None);
        }
        e.request_split(Some(14.280));
        assert_eq!(e.take_split_request(), Some(Some(14.280)), "on its way");
        e.set_active_radio(other);
        e.set_active_radio(first);
        assert!(e.split_unknown(), "read off before: {read_off_before}");
    }
}

/// ⛔ The same with something pressed in between: SPLIT off, another split, another dial. Each of
/// them replaces the split asked for, in Nexus, while the radio is still taking that split. The radio
/// was forgotten, and the next PTT back on it went out on 14.280 in split, judged on the dial. With
/// split on and its frequency each on its way, and "Follow the radio's split" on and off.
#[test]
fn a_split_on_its_way_and_replaced_before_the_switch_counts_as_left() {
    type Press = fn(&mut Engine);
    let presses: [(&str, Press, u64); 4] = [
        ("nothing", |_| {}, 14_250_000),
        (
            "SPLIT off",
            |e| e.request_operator_split(None).unwrap(),
            14_250_000,
        ),
        (
            "another split",
            |e| e.request_operator_split(Some(14.270)).unwrap(),
            14_250_000,
        ),
        (
            "another dial",
            |e| e.set_frequency(14.240, "20m", "USB"),
            14_240_000,
        ),
    ];
    let back = |line: &'static str, follow: bool, press: Press, dial: u64| {
        let mut s = Station::new(follow);
        let b = s.b_id;
        s.before_a_answers(line, move |e| {
            press(e);
            e.set_active_radio(b);
        });
        s.split(Some(14.280));
        s.run(3_000.0);
        {
            let a = s.a.lock().unwrap();
            assert!(a.before_answer.is_none(), "premise: changed on its way");
            assert!(a.split, "premise: left in it");
        }
        s.to(0);
        s.run(1_000.0);
        let over = s.over();
        let split = s.a.lock().unwrap().split;
        (split || over != on_the_dial(dial)).then(|| format!("in split {split}, over {over:?}"))
    };
    let wrong: Vec<String> = std::thread::scope(|scope| {
        let mut runs = Vec::new();
        for (what, press, dial) in presses {
            for line in ["S 1", "I "] {
                for follow in [false, true] {
                    let run = scope.spawn(move || back(line, follow, press, dial));
                    runs.push((format!("{what}, {line:?} on its way, follow {follow}"), run));
                }
            }
        }
        runs.into_iter()
            .filter_map(|(case, run)| Some(format!("{case}: {}", run.join().unwrap()?)))
            .collect()
    });
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// ⛔ The radio took split on and refused its frequency, and is changed while the split off that
/// follows is on its way, which it does not take either: it is still in split, so it is remembered,
/// and back on it an over at its own microphone is not moved to the dial.
#[test]
fn a_refused_split_whose_split_off_is_on_its_way_at_the_switch_counts_as_left() {
    let mut s = Station::new(false);
    let b = s.b_id;
    {
        let mut a = s.a.lock().unwrap();
        (a.vfo_b, a.refuses_split_freq, a.off) = (14_290_000, true, SplitOff::Refused);
    }
    s.before_a_answers("S 0", move |e| {
        e.set_active_radio(b);
    });
    s.split(Some(14.280));
    s.run(3_000.0);
    {
        let mut a = s.a.lock().unwrap();
        assert!(a.before_answer.is_none(), "premise: changed on its way");
        assert!(a.split, "premise: left in it");
        (a.off, a.mic, a.off_under_mic) = (SplitOff::Taken, true, 0);
    }
    s.to(0);
    s.run(3_000.0);
    {
        let a = s.a.lock().unwrap();
        assert_eq!((a.off_under_mic, a.split), (0, true), "the over goes on");
    }
    assert!(!s.allowed());
    s.a.lock().unwrap().mic = false;
    s.run(2_000.0);
    assert!(!s.a.lock().unwrap().split);
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// A split that never got to the radio leaves nothing behind: refused before it was sent, the radio
/// is not remembered, so back on it nothing is held.
#[test]
fn a_split_refused_before_it_was_sent_does_not_count_as_left() {
    type Refused = fn(&mut Engine);
    let refusals: [(&str, Refused); 2] = [
        ("rejected", |e| e.split_rejected(14.280)),
        ("refused under a key", |e| {
            e.split_refused_while_keyed(14.280)
        }),
    ];
    for (what, refuse) in refusals {
        let mut e = Engine::new("W9XYZ", "EN52", 0);
        let first = e.settings().active_radio;
        let other = e.add_radio();
        e.request_split(Some(14.280));
        assert_eq!(e.take_split_request(), Some(Some(14.280)));
        refuse(&mut e);
        e.set_active_radio(other);
        e.set_active_radio(first);
        assert!(!e.split_unknown(), "{what}");
    }
}

/// ⛔ The radio changed while Test CAT has the port, the new one keyed at its own microphone: what
/// stands in for the radio meanwhile answers nothing, and that is not the radio's answer. It is
/// asked once the port is back, before its split off.
#[test]
fn a_radio_changed_to_during_test_cat_is_asked_before_its_split_off() {
    for held_first in [true, false] {
        let mut s = Station::a_left_in_split();
        drop_pooled(&mut s.pool.lock().unwrap(), &s.engine, |c| c.id == 0);
        s.a.lock().unwrap().mic = true;
        let addr = s.a_addr.clone();
        let run = |s: &mut Station, ticks: u32| {
            for _ in 0..ticks {
                s.tick_opening(Some(&addr));
            }
        };
        if held_first {
            s.engine.lock().unwrap().hold_cat_port();
            run(&mut s, 5);
            s.to(0);
        } else {
            s.to(0);
            s.engine.lock().unwrap().hold_cat_port();
        }
        run(&mut s, 60);
        s.engine.lock().unwrap().release_cat_port();
        run(&mut s, 200);
        {
            let a = s.a.lock().unwrap();
            assert_eq!(
                (a.off_under_mic, a.split),
                (0, true),
                "held first {held_first}: the over goes on in split"
            );
        }
        assert!(!s.allowed(), "held first {held_first}");
        s.a.lock().unwrap().mic = false;
        run(&mut s, 100);
        assert!(!s.a.lock().unwrap().split, "held first {held_first}");
        assert!(s.allowed(), "held first {held_first}");
    }
}

/// SPLIT pressed off and the radio changed before the split off went out: that radio is still in
/// split.
#[test]
fn a_split_off_not_yet_sent_at_the_switch_is_owed_on_the_way_back() {
    let mut s = Station::new(false);
    s.split(Some(14.280));
    s.run(500.0);
    s.split(None);
    s.to(s.b_id);
    s.run(3_000.0);
    assert!(s.a.lock().unwrap().split, "premise: it never got it");
    s.to(0);
    s.run(1_000.0);
    assert!(!s.a.lock().unwrap().split);
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// A split asked for under a key, kept until the unkey, and the radio changed before that: whether
/// the radio got it is not known to be no, so back on it its split is unknown until it is off.
#[test]
fn a_split_kept_for_the_unkey_counts_as_left() {
    let mut e = Engine::new("W9XYZ", "EN52", 0);
    let first = e.settings().active_radio;
    let other = e.add_radio();
    e.hold_split_changes(true);
    e.request_split(Some(14.280));
    assert_eq!(e.split_tx_mhz(), None, "premise: kept, not asked yet");
    e.set_active_radio(other);
    e.set_active_radio(first);
    assert!(e.split_unknown());
}

/// Back on a radio whose CAT does not open: nothing can ask it whether it is transmitting, so that
/// is not waited for. The operator reads that split off cannot be sent, and it goes out as soon as
/// CAT is there.
#[test]
fn a_radio_whose_cat_does_not_open_on_the_way_back_is_said_and_freed_once_it_does() {
    let mut s = Station::a_left_in_split();
    drop_pooled(&mut s.pool.lock().unwrap(), &s.engine, |c| c.id == 0);
    s.to(0);
    for _ in 0..50 {
        s.tick_opening(None);
    }
    assert!(!s.allowed(), "held");
    assert_eq!(s.told(), SPLIT_OFF_NO_CAT_LINK);
    // The next try is due, with the port there.
    s.state.cat_port_present = None;
    s.state.cat_port_check_at = f64::MAX;
    s.state.cat_reopen_at = 0.0;
    let addr = s.a_addr.clone();
    for _ in 0..100 {
        s.tick_opening(Some(&addr));
    }
    assert!(!s.a.lock().unwrap().split, "taken once CAT opened");
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// ⛔ The same wait for a radio whose connection is opened afresh on the way back (one that keys on
/// its CAT port always is): it is asked first too, and the other radio's answer is not taken for its.
#[test]
fn a_radio_opened_afresh_on_the_way_back_is_asked_before_its_split_off() {
    for (mic_a, mic_b) in [(true, false), (false, true)] {
        let mut s = Station::a_left_in_split();
        drop_pooled(&mut s.pool.lock().unwrap(), &s.engine, |c| c.id == 0);
        s.a.lock().unwrap().mic = mic_a;
        s.b.lock().unwrap().mic = mic_b;
        s.run(2_000.0);
        assert_eq!(s.state.rig_keyed, mic_b, "premise");
        let addr = s.a_addr.clone();
        s.to(0);
        for _ in 0..10 {
            s.tick_opening(Some(&addr));
        }
        let a = s.a.lock().unwrap();
        assert_eq!((a.off_under_mic, a.split), (0, mic_a), "A's mic {mic_a}");
    }
}

/// Its unkey still owed, away and back: the unkey goes on being sent, the split off never goes to
/// the radio while it says it is keyed, and once it has unkeyed it takes split off and is free.
#[test]
fn an_unkey_still_owed_goes_ahead_of_the_split_off() {
    let mut s = Station::new(false);
    s.split(Some(14.280));
    s.run(500.0);
    s.ptt(true);
    s.run(500.0);
    assert!(s.a.lock().unwrap().keyed, "premise");
    s.a.lock().unwrap().refuses_unkey = true;
    s.ptt(false);
    s.run(2_000.0);
    assert!(s.rig.keyed && s.a.lock().unwrap().keyed, "premise: owed");
    s.to(s.b_id);
    s.run(500.0);
    s.to(0);
    let from = s.a.lock().unwrap().wire.len();
    s.run(3_000.0);
    {
        let a = s.a.lock().unwrap();
        let unkeys = a.wire[from..].iter().filter(|l| *l == "T 0").count();
        assert!(unkeys > 50, "asked for on every tick: {unkeys}");
        assert_eq!((a.off_under_key, a.split), (0, true));
    }
    assert!(!s.allowed());
    s.a.lock().unwrap().refuses_unkey = false;
    s.run(RIG_PTT_POLL_MS + 500.0);
    assert!(!s.a.lock().unwrap().keyed);
    assert_eq!(s.over(), on_the_dial(14_250_000));
}

/// While split off waits for a radio that says it is transmitting, the operator reads that it is
/// split off that waits, and that SPLIT on and off ends it. Nothing says at the same time that
/// Nexus will key on top of it.
#[test]
fn the_wait_for_split_off_is_said_with_its_way_out_and_without_a_contradiction() {
    let on_top = "will key on top of it";
    // Its microphone pressed after the return, and one held all the while with no change of radio
    // seen by the loop.
    for seen in [true, false] {
        let mut s = Station::new(false);
        s.split(Some(14.280));
        s.run(500.0);
        s.engine.lock().unwrap().set_tx_enabled(true);
        s.a.lock().unwrap().mic = true;
        if seen {
            s.a.lock().unwrap().mic = false;
            s.to(s.b_id);
            s.run(1_000.0);
            s.a.lock().unwrap().mic = true;
            s.engine.lock().unwrap().set_tx_enabled(true);
            s.to(0);
            s.engine.lock().unwrap().set_tx_enabled(true);
        } else {
            s.run(2_000.0);
            assert!(s.told().contains(on_top), "control: said with no hold");
            s.to(s.b_id);
            s.to(0);
            s.engine.lock().unwrap().set_tx_enabled(true);
        }
        s.run(2_000.0);
        // The switch reopened the sound card, whose own line goes with the first audio.
        s.backend.queue_capture(vec![0.1; 1_200]);
        s.run(100.0);
        assert!(!s.allowed(), "premise: held, seen {seen}");
        assert_eq!(s.state.hold_line.as_deref(), Some(SPLIT_OFF_WAITS));
        {
            let e = s.engine.lock().unwrap();
            assert_eq!(e.audio_error_kind(), Some(AudioErrorKind::SplitOffHeld));
        }
        assert!(!s.told().contains(on_top), "seen {seen}: {}", s.told());
        s.a.lock().unwrap().mic = false;
        s.run(RIG_PTT_POLL_MS + 200.0);
        assert_eq!(s.state.hold_line, None, "gone with the wait");
        assert_eq!(s.engine.lock().unwrap().audio_error_kind(), None);
    }
}

/// A radio that refused split off keeps its CAT line, with the way out, when its own microphone is
/// pressed: Nexus will not key on top of that one either.
#[test]
fn a_microphone_pressed_does_not_take_down_why_transmit_is_held() {
    let mut s = Station::a_left_in_split();
    s.a.lock().unwrap().off = SplitOff::Refused;
    s.to(0);
    s.run(1_000.0);
    assert_eq!(s.told(), SPLIT_OFF_UNCONFIRMED, "premise");
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.a.lock().unwrap().mic = true;
    s.run(2_000.0);
    assert!(s.state.rig_keyed, "premise: read");
    assert_eq!(s.told(), SPLIT_OFF_UNCONFIRMED);
}
