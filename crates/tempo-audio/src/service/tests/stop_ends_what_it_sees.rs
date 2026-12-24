//! ⛔ A STOP ENDS A TRANSMISSION NEXUS SEES, ALSO ONE IT THINKS IT HAS ENDED. A key of Nexus's can
//! be carried out by the radio after its unkey was confirmed: a copy of it still queued somewhere
//! on the link. Nexus then reads the radio as on the air while it holds no key, and Stop TX sent
//! only the CW and voice-memory stops, for as long as the operator cared to press it.
//!
//! The rig is a rigctld with a radio behind it whose transmitter the test can also key by itself:
//! that is the late key, or the operator's own microphone. The loop is the real `RadioLoop::step`.

use super::cw_stop::step;
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

/// What a key-down gets: the answer, and how long it takes.
type Answer = (&'static str, u64);

const OK: Answer = ("RPRT 0\n", 0);
const TIMED_OUT: Answer = ("RPRT -5\n", 0);
/// Hamlib said so only after its own tries.
const TIMED_OUT_LATE: Answer = ("RPRT -5\n", 1_500);
/// Accepted, so late that Hamlib may have sent it twice.
const SLOW: Answer = ("RPRT 0\n", 600);

#[derive(Default)]
struct Radio {
    on: AtomicBool,
    /// A microphone that keeps the radio on the air whatever `T 0` says.
    held: AtomicBool,
    /// The radio does not say whether it is on the air.
    no_ptt_read: AtomicBool,
    log: Mutex<Vec<String>>,
}

impl Radio {
    fn serve(self: &Arc<Radio>, key: Answer) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let radio = Arc::clone(self);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let radio = Arc::clone(&radio);
                std::thread::spawn(move || {
                    let mut out = stream.try_clone().unwrap();
                    for line in BufReader::new(stream).lines().map_while(Result::ok) {
                        radio.log.lock().unwrap().push(line.clone());
                        let answer = match line.as_str() {
                            "f" => "14074000\n".to_string(),
                            "m" => "USB\n2400\n".to_string(),
                            "t" if radio.no_ptt_read.load(SeqCst) => "RPRT -11\n".to_string(),
                            "t" => format!("{}\n", u8::from(radio.on.load(SeqCst))),
                            "T 1" | "T 3" => {
                                std::thread::sleep(Duration::from_millis(key.1));
                                radio.on.fetch_or(key.0 == "RPRT 0\n", SeqCst);
                                key.0.to_string()
                            }
                            "T 0" => {
                                radio.on.store(radio.held.load(SeqCst), SeqCst);
                                "RPRT 0\n".to_string()
                            }
                            _ => "RPRT 0\n".to_string(),
                        };
                        if out.write_all(answer.as_bytes()).is_err() {
                            return;
                        }
                    }
                });
            }
        });
        addr
    }
}

struct Scene {
    radio: Arc<Radio>,
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    started: Instant,
}

impl Scene {
    /// Phone, TX on, the radio read as off the air.
    fn new(key: Answer) -> Scene {
        let radio = Arc::new(Radio::default());
        let addr = radio.serve(key);
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_model = 3073;
            s.rig_conn = "serial".into();
            s.serial_port = "/dev/ttyUSB0".into();
            s.baud = 38_400;
            e.apply_settings(s);
            e.set_operating_mode("phone", false);
            e.set_tx_enabled(true);
            e.take_cw_abort();
            e.take_slot_tx_abort();
        }
        let mut state = loop_state_for(&engine);
        state.applied = Transport::from_settings(engine.lock().unwrap().settings());
        let mut s = Scene {
            radio,
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            started: Instant::now(),
        };
        // Through the capability reads of a fresh connection, which hold the loop up once.
        s.run(2_500);
        s
    }

    fn tick(&mut self) {
        let t = 5_000.0 + self.started.elapsed().as_secs_f64() * 1e3;
        step(
            &mut self.state,
            &self.engine,
            &mut self.backend,
            &mut self.rig,
            t,
        );
    }

    fn run(&mut self, ms: u64) {
        self.run_until(ms, |_| false);
    }

    /// Run until `done`, at most `ms`; how long it took.
    fn run_until(&mut self, ms: u64, done: impl Fn(&Scene) -> bool) -> Duration {
        let began = Instant::now();
        while began.elapsed() < Duration::from_millis(ms) && !done(self) {
            self.tick();
            std::thread::sleep(Duration::from_millis(15));
        }
        began.elapsed()
    }

    fn on(&self) -> bool {
        self.radio.on.load(SeqCst)
    }

    /// A key of nobody's in hand reaches the radio: a late copy, or a microphone.
    fn land(&self) {
        self.radio.on.store(true, SeqCst);
    }

    /// PTT for `ms`, then let go of, confirmed.
    fn key_and_release(&mut self, ms: u64) {
        self.engine.lock().unwrap().set_ptt(true);
        self.run(ms);
        self.engine.lock().unwrap().set_ptt(false);
        self.run(60);
        assert!(
            !self.on() && !self.rig.keyed,
            "premise: the unkey was taken"
        );
    }

    fn sent(&self) -> usize {
        self.radio.log.lock().unwrap().len()
    }

    fn since(&self, from: usize) -> Vec<String> {
        self.radio.log.lock().unwrap()[from..].to_vec()
    }

    fn unkeys_since(&self, from: usize) -> usize {
        self.since(from).iter().filter(|l| *l == "T 0").count()
    }

    fn line(&self) -> (Option<AudioErrorKind>, String) {
        let e = self.engine.lock().unwrap();
        (
            e.audio_error_kind(),
            e.snapshot().radio.audio_error.unwrap_or_default(),
        )
    }

    fn says_unkeyed_a_late_key(&self) -> bool {
        self.line().1.contains("Nexus unkeyed it")
    }
}

type Stop = (&'static str, fn(&mut Engine));

const STOPS: [Stop; 4] = [
    ("Stop TX", |e| e.halt_tx()),
    ("TX Off", |e| e.set_tx_enabled(false)),
    ("a cockpit's own stop", |e| e.stop_cw()),
    // The one-shot a watchdog's trip arms, and nothing else.
    ("the slot abort alone", |e| e.sstv_stop()),
];

/// Long after a healthy over a late key lands: nothing on the wire tells it from the
/// microphone, so nothing is unkeyed by itself, but each press of a stop unkeys it, before its CW
/// stop. The second landing is the second press's.
#[test]
fn every_press_of_a_stop_unkeys_a_radio_nexus_has_keyed_and_sees_on_the_air() {
    std::thread::scope(|scope| {
        for (name, stop) in STOPS {
            scope.spawn(move || {
                let mut s = Scene::new(OK);
                s.key_and_release(200);
                s.run(1_800);
                // The third press comes before the loop has read the radio as on.
                for press in 1..=3 {
                    s.land();
                    if press < 3 {
                        s.run_until(2_500, |s| s.state.rig_keyed);
                        assert!(
                            s.state.rig_keyed && s.on(),
                            "{name} {press}: premise: seen, and left alone"
                        );
                    }
                    let from = s.sent();
                    {
                        let mut e = s.engine.lock().unwrap();
                        e.set_tx_enabled(true);
                        let _ = (e.take_cw_abort(), e.take_slot_tx_abort());
                        stop(&mut e);
                    }
                    s.tick();
                    assert!(!s.on(), "{name}, press {press}: {:?}", s.since(from));
                    let sent = s.since(from);
                    let at = |want: &str| sent.iter().position(|l| l == want);
                    // (Not read as on yet, the radio is asked first, behind the CW stop.)
                    assert!(
                        press == 3 || at("T 0") < at("\\stop_morse").or(Some(usize::MAX)),
                        "{name}, press {press}: {sent:?}"
                    );
                    // Read as off again, and past the look after a release.
                    s.run(2_600);
                    assert!(!s.state.rig_keyed, "{name}: premise");
                    // …and past the ten seconds a stop that ended something watches by itself.
                    s.state.stopped_until = None;
                }
            });
        }
    });
}

/// A radio that never says whether it is on the air: after a key of Nexus's each press
/// sends the unkey, for nothing has said it is off.
#[test]
fn a_stop_unkeys_a_radio_that_has_not_been_read_off_since_nexus_keyed_it() {
    let mut s = Scene::new(OK);
    s.radio.no_ptt_read.store(true, SeqCst);
    s.key_and_release(200);
    for press in 1..=2 {
        s.run(1_700);
        s.land();
        s.engine.lock().unwrap().halt_tx();
        s.tick();
        assert!(!s.on(), "press {press}");
    }
}

/// A key answered "timed out", slowly, or at once, whose copy lands after its unkey: the
/// loop unkeys it by itself and says so. The control for the measure is the landing itself.
#[test]
fn a_key_that_lands_after_its_confirmed_unkey_is_unkeyed_by_itself_and_said() {
    let scenes = [
        ("timed out", TIMED_OUT, 300, 60),
        ("timed out", TIMED_OUT, 300, 8_500),
        ("timed out after its tries", TIMED_OUT_LATE, 300, 60),
        ("timed out after its tries", TIMED_OUT_LATE, 300, 8_500),
        ("answered slowly", SLOW, 300, 60),
        ("answered slowly", SLOW, 300, 8_500),
        ("answered at once", OK, 300, 60),
        // Read as off the air between the two.
        ("answered at once", OK, 1_200, 300),
    ];
    std::thread::scope(|scope| {
        for (name, key, hold, after) in scenes {
            scope.spawn(move || {
                let mut s = Scene::new(key);
                s.engine.lock().unwrap().set_ptt(true);
                s.run(hold);
                s.engine.lock().unwrap().set_ptt(false);
                s.run_until(4_000, |s| !s.rig.keyed);
                assert!(!s.on(), "{name}: premise");
                s.run(after);
                let from = s.sent();
                s.land();
                let took = s.run_until(4_000, |s| !s.on());
                assert!(!s.on(), "{name}, {after} ms after: left on the air");
                assert!(
                    took < Duration::from_millis(1_700),
                    "{name}, {after} ms: {took:?}"
                );
                assert!(
                    s.says_unkeyed_a_late_key(),
                    "{name}, {after} ms: {:?}",
                    s.line()
                );
                s.run(700);
                assert_eq!(s.unkeys_since(from), 1, "{name}, {after} ms: once");
            });
        }
    });
}

/// Stop TX ended the over, so a key landing long after is unkeyed without another press,
/// though the radio answered it at once. A stop on a quiet radio, as Esc often is, starts no watch.
#[test]
fn a_key_that_lands_after_a_stop_that_ended_the_over_is_unkeyed_by_itself() {
    for (ends_the_over, after) in [(true, 3_000), (true, 8_500), (false, 3_000)] {
        let mut s = Scene::new(OK);
        s.engine.lock().unwrap().set_ptt(true);
        s.run(300);
        if !ends_the_over {
            s.engine.lock().unwrap().set_ptt(false);
            s.run(1_800);
        }
        s.engine.lock().unwrap().halt_tx();
        s.run(after);
        let from = s.sent();
        assert_eq!(s.unkeys_since(0), 1, "a stop on a quiet radio sends none");
        s.land();
        s.run(1_800);
        assert_eq!(s.on(), !ends_the_over, "{after} ms: {:?}", s.since(from));
        assert_eq!(s.says_unkeyed_a_late_key(), ends_the_over, "{:?}", s.line());
    }
}

/// The operator's own microphone holds the radio through the unkey: a few unkeys
/// within about a second, then none, and the screen says the radio may be on the air until it is
/// read as off.
#[test]
fn a_radio_that_stays_on_the_air_is_said_and_not_fought_over() {
    for key in [OK, TIMED_OUT] {
        let mut s = Scene::new(key);
        s.key_and_release(200);
        s.radio.held.store(true, SeqCst);
        s.land();
        s.run(3_500);
        assert!(s.on(), "premise: the microphone holds it");
        let sent = s.unkeys_since(0);
        assert!(
            (2..=6).contains(&sent),
            "{key:?}: {sent} unkeys, the release's included"
        );
        assert_eq!(
            s.line().0,
            Some(AudioErrorKind::UnkeyUnconfirmed),
            "{key:?}: {:?}",
            s.line()
        );
        s.run(3_000);
        assert_eq!(s.unkeys_since(0), sent, "{key:?}: hammered");
        // Still a stop at each press, and the line stands while the radio is on.
        s.engine.lock().unwrap().halt_tx();
        s.run(200);
        assert_eq!(s.unkeys_since(0), sent + 1, "{key:?}: Stop TX");
        assert_eq!(
            s.line().0,
            Some(AudioErrorKind::UnkeyUnconfirmed),
            "{key:?}: {:?}",
            s.line()
        );
        // The microphone is let go of.
        s.radio.held.store(false, SeqCst);
        s.radio.on.store(false, SeqCst);
        s.run(1_500);
        assert_eq!(s.line().0, None, "{key:?}: {:?}", s.line());
    }
}

/// The microphone a moment after an over that went as it should: left alone.
#[test]
fn the_microphone_after_a_healthy_over_is_left_alone() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.run(1_800);
    let from = s.sent();
    s.land();
    s.run(3_000);
    assert!(s.on(), "{:?}", s.since(from));
    assert_eq!(s.unkeys_since(from), 0);
    assert_eq!(s.line().0, None, "{:?}", s.line());
    // A band change stops what is Nexus's, never the microphone.
    s.engine.lock().unwrap().halt_tx_for_context_change("test");
    s.run(200);
    assert_eq!(s.unkeys_since(from), 0, "a context change is no stop");
    assert!(s.on());
}

/// Seen on the air with nothing of Nexus's in hand, armed or not, the CAT line says what
/// it is and, where Stop TX reaches it, that it does.
#[test]
fn the_cat_line_says_who_keys_the_radio_and_what_ends_it() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.engine.lock().unwrap().set_tx_enabled(false);
    s.run(1_800);
    s.land();
    s.run(1_500);
    let said = s.engine.lock().unwrap().snapshot().radio.cat_detail;
    assert!(
        said.contains(KEYED_ELSEWHERE) && said.contains("Stop TX"),
        "{said}"
    );
}

/// A radio Nexus has never keyed: the microphone is left alone, and a stop sends what it
/// always has, no unkey.
#[test]
fn a_radio_nexus_never_keyed_gets_no_unkey() {
    let mut s = Scene::new(OK);
    s.land();
    s.run(2_500);
    s.engine.lock().unwrap().halt_tx();
    s.run(200);
    assert!(s.on());
    assert_eq!(s.unkeys_since(0), 0, "{:?}", s.since(0));
    assert_eq!(s.line().0, None);
}

/// Another radio adopted: what Nexus keyed on the last one says nothing about its
/// microphone.
#[test]
fn a_radio_switched_to_starts_with_no_key_of_nexuss() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.run(1_800);
    s.state.reset_for_handoff();
    s.run(1_500);
    s.land();
    s.run_until(3_000, |s| s.state.rig_keyed);
    assert!(s.state.rig_keyed, "premise: seen on the air");
    let from = s.sent();
    s.engine.lock().unwrap().halt_tx();
    s.run(200);
    assert_eq!(s.unkeys_since(from), 0, "{:?}", s.since(from));
}

/// A word in the radio's own keyer is stopped at once on a radio Nexus has keyed before:
/// its stop is the first line, with no unkey ahead of it nor behind it.
#[test]
fn a_word_in_the_radios_keyer_is_stopped_without_waiting_for_an_unkey() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.run(1_800);
    s.state.cw_keying_until = 1e12;
    s.land(); // the radio's keyer has it on the air
    let from = s.sent();
    s.engine.lock().unwrap().halt_tx();
    s.tick();
    let sent = s.since(from);
    let first = sent
        .iter()
        .find(|l| *l == "T 0" || *l == "\\stop_morse")
        .map(String::as_str);
    assert_eq!(first, Some("\\stop_morse"), "{sent:?}");
    assert_eq!(s.unkeys_since(from), 0, "{sent:?}");
}

/// A healthy over ended by Stop TX: one unkey, and no more PTT reads than ever.
#[test]
fn a_healthy_stop_adds_nothing_to_the_wire() {
    let mut s = Scene::new(OK);
    s.engine.lock().unwrap().set_ptt(true);
    s.run(300);
    let from = s.sent();
    s.engine.lock().unwrap().halt_tx();
    s.run(2_500);
    assert_eq!(s.unkeys_since(from), 1, "{:?}", s.since(from));
    let reads = s.since(from).iter().filter(|l| *l == "t").count();
    assert!(reads <= 3, "{reads} PTT reads in 2.5 s");
}
