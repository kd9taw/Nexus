//! ⛔ A STOP ENDS A TRANSMISSION NEXUS SEES, ALSO ONE IT THINKS IT HAS ENDED. A key of Nexus's can
//! be carried out by the radio after its unkey was confirmed: a copy of it still queued somewhere
//! on the link. Nexus then reads the radio as on the air while it holds no key, and Stop TX sent
//! only the CW and voice-memory stops, for as long as the operator cared to press it.
//!
//! The rig is a rigctld with a radio behind it whose transmitter the test can also key by itself:
//! that is the late key, or the operator's own microphone. The loop is the real `RadioLoop::step`.

use super::*;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};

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
    /// It refuses every unkey.
    refuses: AtomicBool,
    /// The radio does not answer its PTT read (`mute_ptt`), or anything (`deaf`).
    mute_ptt: AtomicBool,
    deaf: AtomicBool,
    /// It goes `deaf` with the next unkey, which it never hears.
    deaf_at_unkey: AtomicBool,
    /// It does what it is told at once and answers its PTT read this many milliseconds late, or with
    /// `all_late` everything.
    late: AtomicU64,
    all_late: AtomicBool,
    log: Mutex<Vec<String>>,
}

impl Radio {
    fn serve(self: &Arc<Radio>, key: Answer) -> String {
        let listener = crate::stand_in::listen();
        let addr = listener.local_addr().unwrap().to_string();
        let radio = Arc::clone(self);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let radio = Arc::clone(&radio);
                std::thread::spawn(move || {
                    let mut out = stream.try_clone().unwrap();
                    for line in BufReader::new(stream).lines().map_while(Result::ok) {
                        radio.log.lock().unwrap().push(line.clone());
                        if line == "T 0" && radio.deaf_at_unkey.swap(false, SeqCst) {
                            radio.deaf.store(true, SeqCst);
                        }
                        // Hamlib answers for a radio that does not, once it has given it up; what it
                        // was asked is lost.
                        let deaf = radio.deaf.load(SeqCst);
                        while radio.deaf.load(SeqCst) {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        if deaf || (line == "t" && radio.mute_ptt.load(SeqCst)) {
                            if out.write_all(b"RPRT -5\n").is_err() {
                                return;
                            }
                            continue;
                        }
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
                            "T 0" if radio.refuses.load(SeqCst) => "RPRT -9\n".to_string(),
                            "T 0" => {
                                radio.on.store(radio.held.load(SeqCst), SeqCst);
                                "RPRT 0\n".to_string()
                            }
                            _ => "RPRT 0\n".to_string(),
                        };
                        if line == "t" || radio.all_late.load(SeqCst) {
                            std::thread::sleep(Duration::from_millis(radio.late.load(SeqCst)));
                        }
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
    addr: String,
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    started: Instant,
}

impl Scene {
    /// Phone, TX on, the radio read as off the air.
    fn new(key: Answer) -> Scene {
        Scene::keyed_by(key, PttMode::Cat)
    }

    fn keyed_by(key: Answer, ptt: PttMode) -> Scene {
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
            rig: Rig::with_control(Some(addr.clone()), ptt),
            addr,
            started: Instant::now(),
        };
        // Through the capability reads of a fresh connection, which hold the loop up once.
        s.run(2_500);
        s
    }

    /// One pass. A link the loop gives up on is opened again to the same radio, if one is set up.
    fn tick(&mut self) {
        let t = 5_000.0 + self.started.elapsed().as_secs_f64() * 1e3;
        let (addr, up) = (self.addr.clone(), !self.radio.deaf.load(SeqCst));
        let mut reopen = move |want: &Transport, _: bool| -> RigOpen {
            let rig = match want.cat_available() {
                true => Rig::rigctld(&addr),
                false => Rig::vox(),
            };
            (rig, None, CatProbe::status(Some(up), ""))
        };
        let (sinks, mut audio) = (no_sinks(), mock_reopen_audio());
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                t,
                &mut audio,
                &mut reopen,
                &mut StationSinks::new(),
            )
            .unwrap();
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

    /// One tick that meets a logger's Halt Tx on the WSJT-X UDP feed.
    fn halt_tx_from_a_logger(&mut self) {
        let mut logger = super::ft_midover::Logger::new();
        logger.send(&super::failed_unkey::halt_tx_datagram());
        // Loopback need not deliver before the send returns.
        std::thread::sleep(Duration::from_millis(20));
        let sinks = Sinks {
            wsjtx: Some(&logger.server),
            ..no_sinks()
        };
        let t = 5_000.0 + self.started.elapsed().as_secs_f64() * 1e3;
        let (mut audio, mut rig) = (mock_reopen_audio(), mock_reopen_rig());
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                t,
                &mut audio,
                &mut rig,
                &mut logger.station,
            )
            .unwrap();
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

/// A key answered "timed out", or slowly, whose copy lands after its unkey: the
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
        press(&s);
        s.run(after);
        let from = s.sent();
        assert_eq!(s.unkeys_since(0), 1, "a stop on a quiet radio sends none");
        s.land();
        s.run(1_800);
        assert_eq!(s.on(), !ends_the_over, "{after} ms: {:?}", s.since(from));
        assert_eq!(s.says_unkeyed_a_late_key(), ends_the_over, "{:?}", s.line());
    }
}

/// ⛔ A CW word handed to the radio's own keyer is a new transmission, as a new key is: it ends those ten
/// seconds. A keyer slower than the speed Nexus reckons with is still sending when the word should be
/// over, and was cut near its end as a late key. A late key itself is still ended by one press.
#[test]
fn a_cw_word_in_the_radios_keyer_ends_the_watch_of_the_stop_before_it() {
    for new_word in [true, false] {
        let mut s = Scene::new(OK);
        {
            let mut e = s.engine.lock().unwrap();
            e.set_operating_mode("cw", false);
            e.set_cw_keyer("cat", 600.0);
            e.set_cw_wpm(20);
            e.set_tx_enabled(true);
            e.set_tune(true);
        }
        s.run_until(3_000, Scene::on);
        assert!(s.on(), "premise: the Tune is on the air");
        s.run(300);
        press(&s);
        s.run_until(3_000, |s| !s.on());
        s.run(300);
        if new_word {
            let mut e = s.engine.lock().unwrap();
            e.set_tx_enabled(true);
            e.send_cw("TEST");
        }
        let words = |s: &Scene| s.since(0).iter().filter(|l| l.starts_with("b ")).count();
        s.run_until(1_000, |s| words(s) > 0);
        assert_eq!(words(&s), usize::from(new_word), "premise");
        // The radio's keyer sends for longer than the word should take, and its hang time.
        s.land();
        let from = s.sent();
        s.run(9_000);
        assert_eq!(s.on(), new_word, "{:?}", s.since(from));
        assert_eq!(s.unkeys_since(from), usize::from(!new_word));
        assert_eq!(s.says_unkeyed_a_late_key(), !new_word, "{:?}", s.line());
        // ⛔ Left on, it is said where every screen's alarm is, and what ends it.
        let named = s.line().1.starts_with("Press Stop TX if your CW has ended");
        assert_eq!(named, new_word, "{:?}", s.line());
        press(&s);
        s.run(200);
        assert!(!s.on(), "one press ends it");
        s.run(2_000);
        assert!(
            !s.line().1.starts_with("Press Stop TX"),
            "off: {:?}",
            s.line()
        );
    }
}

/// ⛔ …but not for a late key already on the air as the word goes: that is still unkeyed by itself.
#[test]
fn a_late_key_that_landed_ahead_of_a_cw_word_is_still_unkeyed() {
    let mut s = Scene::new(OK);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_operating_mode("cw", false);
        e.set_cw_keyer("cat", 600.0);
        e.set_cw_wpm(20);
        e.set_tx_enabled(true);
        e.set_tune(true);
    }
    s.run_until(3_000, Scene::on);
    s.run(300);
    press(&s);
    s.run_until(3_000, |s| !s.on());
    s.land();
    s.run_until(2_000, |s| s.state.rig_keyed);
    assert!(s.on() && s.state.rig_keyed, "premise: seen");
    {
        let mut e = s.engine.lock().unwrap();
        e.set_tx_enabled(true);
        e.send_cw("TEST");
    }
    s.run(7_000);
    let words = s.since(0).iter().filter(|l| l.starts_with("b ")).count();
    assert_eq!(words, 1, "premise");
    assert!(!s.on(), "left on");
}

/// The operator's own microphone holds the radio through the unkey: a few unkeys
/// within about a second, then none, and the screen says the radio may be on the air until it is
/// read as off.
#[test]
fn a_radio_that_stays_on_the_air_is_said_and_not_fought_over() {
    for key in [SLOW, TIMED_OUT] {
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

/// ⛔ After an over that went as it should Nexus never unkeys by itself
/// (`RadioLoop::may_unkey_by_itself`): not the microphone, from the moment the over ends, whether the
/// radio was read as off in between or not. Nor after one TX Off or the watchdog ended. One press ends it.
#[test]
fn the_microphone_after_a_healthy_over_is_left_alone() {
    type Ends = (&'static str, fn(&mut Engine));
    let ends: [Ends; 3] = [
        ("let go", |e| e.set_ptt(false)),
        ("TX Off", |e| e.set_tx_enabled_by_operator(false)),
        ("a halt of Nexus's own", |e| e.halt_tx()),
    ];
    std::thread::scope(|scope| {
        for (name, end) in ends {
            for after in [0, 300, 1_000, 3_000] {
                scope.spawn(move || {
                    let mut s = Scene::new(OK);
                    s.engine.lock().unwrap().set_ptt(true);
                    s.run(300);
                    end(&mut s.engine.lock().unwrap());
                    s.run_until(2_000, |s| !s.on() && !s.rig.keyed);
                    s.run(after);
                    let from = s.sent();
                    s.land();
                    s.run(3_500);
                    let sent = s.since(from);
                    assert!(s.on(), "{name}, {after} ms: {sent:?}");
                    assert_eq!(s.unkeys_since(from), 0, "{name}, {after} ms");
                    assert_eq!(s.line().0, None, "{name}, {after}: {:?}", s.line());
                    // A band change stops what is Nexus's, never the microphone.
                    s.engine.lock().unwrap().halt_tx_for_context_change("test");
                    s.run(200);
                    assert_eq!(s.unkeys_since(from), 0, "a context change is no stop");
                    press(&s);
                    s.tick();
                    assert!(!s.on(), "{name}, {after} ms: the press");
                });
            }
        }
    });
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

/// The operator's own press of Stop TX, as the button makes it.
fn press(s: &Scene) {
    let mut e = s.engine.lock().unwrap();
    e.halt_tx();
    e.note_stop_tx_pressed();
}

/// ⛔ STOP TX ENDS WHAT THE RADIO SAYS IS ON THE AIR, WHOEVER KEYED IT (operator decision,
/// 2026-12-24): a microphone, a foot switch or another program, on a radio Nexus has never keyed,
/// keyed an over ago, or switched to. One press is one unkey, ahead of the CW stop, whether the
/// radio lets go or the microphone holds it; between presses nothing is sent.
#[test]
fn each_press_of_stop_tx_sends_one_unkey_whoever_keyed_the_radio() {
    std::thread::scope(|scope| {
        for radio in ["never keyed", "keyed an over ago", "switched to"] {
            // `unread`: the press that comes before the loop has read the radio as on.
            for (held, unread) in [(true, 1), (true, 3), (false, 1), (false, 3)] {
                scope.spawn(move || {
                    let mut s = Scene::new(OK);
                    if radio != "never keyed" {
                        s.key_and_release(200);
                        s.run(1_800);
                    }
                    if radio == "switched to" {
                        s.state.reset_for_handoff();
                        s.run(1_500);
                    }
                    s.radio.held.store(held, SeqCst);
                    for n in 1..=3 {
                        s.land();
                        let from = s.sent();
                        if n != unread {
                            s.run(2_500);
                            assert!(s.state.rig_keyed && s.on(), "{radio} {n}: premise");
                            assert_eq!(s.unkeys_since(from), 0, "{radio} {n}: by itself");
                        }
                        press(&s);
                        s.tick();
                        let sent = s.since(from);
                        let at = |want: &str| sent.iter().position(|l| l == want);
                        assert_eq!(s.unkeys_since(from), 1, "{radio} {n}: {sent:?}");
                        assert!(
                            n == unread || at("T 0") < at("\\stop_morse"),
                            "{radio} {n}: {sent:?}"
                        );
                        assert_eq!(s.on(), held, "{radio} {n}");
                        // The microphone comes back a moment after: nobody has pressed again.
                        s.run(700);
                        s.land();
                        s.run(3_000);
                        assert_eq!(s.unkeys_since(from), 1, "{radio} {n}, held {held}: more");
                        s.radio.on.store(false, SeqCst);
                        s.run(2_600);
                        assert!(!s.state.rig_keyed, "{radio} {n}: premise");
                    }
                });
            }
        }
    });
}

/// A press that did not end it is said, until the radio reads as off.
#[test]
fn a_radio_still_on_the_air_after_a_press_of_stop_tx_is_said() {
    let mut s = Scene::new(OK);
    s.radio.held.store(true, SeqCst);
    s.land();
    s.run(2_500);
    assert_eq!(s.line().0, None, "premise: {:?}", s.line());
    press(&s);
    s.run(2_000);
    assert_eq!(
        s.line().0,
        Some(AudioErrorKind::UnkeyUnconfirmed),
        "{:?}",
        s.line()
    );
    s.radio.on.store(false, SeqCst);
    s.run(1_500);
    assert_eq!(s.line().0, None, "{:?}", s.line());
}

/// What Nexus stops by itself never touches a radio it has not keyed, nor does a press on a quiet
/// one or on one that does not say whether it is on the air.
#[test]
fn no_halt_of_nexuss_own_and_no_press_on_a_quiet_radio_unkeys_one_it_never_keyed() {
    for (name, stop) in STOPS {
        let mut s = Scene::new(OK);
        s.land();
        s.run(2_000);
        stop(&mut s.engine.lock().unwrap());
        s.run(1_800);
        assert!(s.on() && s.unkeys_since(0) == 0, "{name}: {:?}", s.since(0));
    }
    for silent in [false, true] {
        let mut s = Scene::new(OK);
        s.radio.no_ptt_read.store(silent, SeqCst);
        if silent {
            s.state.forget_keys_sent(); // nor has it ever said
        }
        s.run(1_500);
        press(&s);
        s.run(2_000);
        assert_eq!(s.unkeys_since(0), 0, "silent {silent}: {:?}", s.since(0));
    }
}

/// The CAT line promises it on a radio Nexus has never keyed as well.
#[test]
fn the_cat_line_says_stop_tx_reaches_a_radio_nexus_never_keyed() {
    let mut s = Scene::new(OK);
    s.land();
    s.run(2_000);
    let said = s.engine.lock().unwrap().snapshot().radio.cat_detail;
    assert!(
        said.contains(KEYED_ELSEWHERE) && said.contains("Stop TX sends it an unkey"),
        "{said}"
    );
}

/// One press reaches the loop as two stops: a cockpit sends its own stop and Stop TX, a tick or
/// two apart, and a logger's Halt Tx unkeys at once and is acted on again the next tick. It is one
/// unkey all the same, also on a radio Nexus has keyed, whose microphone is held; and two presses
/// in quick succession are two.
#[test]
fn one_press_that_comes_as_two_stops_is_one_unkey() {
    std::thread::scope(|scope| {
        for ours in [false, true] {
            for (how, presses) in [("a cockpit", 1), ("a cockpit", 2), ("a logger", 1)] {
                scope.spawn(move || {
                    let mut s = Scene::new(OK);
                    if ours {
                        s.key_and_release(200);
                        s.run(1_800);
                    }
                    s.radio.held.store(true, SeqCst);
                    s.land();
                    s.run(2_500);
                    assert!(s.state.rig_keyed, "premise");
                    let from = s.sent();
                    if how == "a logger" {
                        s.halt_tx_from_a_logger();
                    } else {
                        for _ in 0..presses {
                            s.engine.lock().unwrap().stop_cw();
                            s.run(40);
                            press(&s);
                            s.run(40);
                        }
                    }
                    s.run(3_000);
                    assert_eq!(
                        s.unkeys_since(from),
                        presses,
                        "{how}, {presses}, keyed by Nexus before: {ours}"
                    );
                    assert_eq!(s.line().0, Some(AudioErrorKind::UnkeyUnconfirmed), "{how}");
                });
            }
        }
    });
}

/// The microphone let go of after the press and taken up again is a new key: it is not said to be
/// the one Stop TX could not end.
#[test]
fn a_microphone_taken_up_again_after_a_press_is_not_said_to_be_left_on() {
    let mut s = Scene::new(OK);
    s.land();
    s.run_until(2_500, |s| s.state.rig_keyed);
    press(&s);
    s.tick();
    assert!(!s.on(), "premise");
    // Read at once, as on a satellite pass.
    s.state.last_ptt_poll = 0.0;
    s.run_until(500, |s| !s.state.rig_keyed);
    assert!(!s.state.rig_keyed, "premise: read as off");
    s.run(500);
    s.land();
    s.state.last_ptt_poll = 0.0;
    s.run(300);
    assert!(s.state.rig_keyed, "premise: read as on");
    s.run(1_000);
    assert_eq!(s.line().0, None, "{:?}", s.line());
}

/// ⛔ A RADIO THAT REFUSES THE UNKEY IS NOT ASKED WITHOUT END: what Nexus unkeys by itself may be the
/// operator's microphone. A few tries, then the line, and nothing more until Stop TX is pressed,
/// which is one unkey again. `unanswered`: the watch after a key with no answer at all, which
/// asks for as long as it runs and no longer.
#[test]
fn a_radio_that_refuses_the_unkey_gets_a_few_and_is_said() {
    let mut s = Scene::new(TIMED_OUT);
    s.key_and_release(200);
    s.run(700);
    s.radio.refuses.store(true, SeqCst);
    let from = s.sent();
    s.land();
    s.run(3_500);
    let sent = s.unkeys_since(from);
    assert!((1..=5).contains(&sent), "{sent} unkeys");
    assert!(!s.rig.keyed, "still asking");
    let line = s.line();
    assert_eq!(line.0, Some(AudioErrorKind::UnkeyUnconfirmed), "{line:?}");
    s.run(2_000);
    assert_eq!(s.unkeys_since(from), sent, "hammered");
    press(&s);
    s.run(1_500);
    let pressed = s.unkeys_since(from) - sent;
    assert!((1..=5).contains(&pressed), "{pressed}, a press");
    // It takes the next one.
    s.radio.refuses.store(false, SeqCst);
    press(&s);
    s.tick();
    assert!(!s.on());
    s.run(1_500);
    assert_eq!(s.line().0, None, "{:?}", s.line());
}

/// ⛔ …and that is for a guess alone: the unkey of a key Nexus itself held, refused, goes on until the
/// radio takes it, also while a late copy of that key is watched for.
#[test]
fn a_refused_unkey_of_a_key_nexus_held_goes_on() {
    // The last one is answered long after the loop has given its connection up.
    for key in [TIMED_OUT, OK, ("RPRT 0\n", 4_000)] {
        let mut s = Scene::new(key);
        s.engine.lock().unwrap().set_ptt(true);
        s.run(300);
        s.land();
        s.radio.refuses.store(true, SeqCst);
        s.engine.lock().unwrap().set_ptt(false);
        s.run(14_000);
        let at = s.sent();
        s.run(1_000);
        assert!(s.rig.keyed && s.on(), "{key:?}: premise: owed");
        assert!(s.unkeys_since(at) > 10, "{key:?}: given up on");
        s.radio.refuses.store(false, SeqCst);
        s.run(100);
        assert!(!s.on() && !s.rig.keyed, "{key:?}");
    }
}

/// ⛔ The control for it: an unkey with NO ANSWER stays owed until the radio answers, however long,
/// for that radio may never have heard it.
#[test]
fn an_unkey_nobody_answered_stays_owed_until_the_radio_answers() {
    let mut s = Scene::new(TIMED_OUT);
    s.key_and_release(200);
    s.run(700);
    s.radio.deaf_at_unkey.store(true, SeqCst);
    s.land();
    s.run(12_000);
    assert!(s.on() && s.rig.keyed, "premise: owed");
    s.radio.deaf.store(false, SeqCst);
    s.run_until(6_000, |s| !s.on());
    assert!(!s.on(), "left on the air");
}

/// ⛔ A PRESS OF STOP TX IS NEVER TAKEN FOR THE REST OF ANOTHER STOP: right behind a TX Off, or behind
/// a halt Nexus made by itself, it sends its own unkey.
#[test]
fn stop_tx_right_after_tx_off_sends_its_own_unkey() {
    std::thread::scope(|scope| {
        type Stop = (&'static str, fn(&mut Engine), &'static [u64]);
        let stops: [Stop; 3] = [
            (
                "TX Off",
                |e| e.set_tx_enabled_by_operator(false),
                &[0, 100, 300],
            ),
            ("a halt of Nexus's own", |e| e.halt_tx(), &[0, 100, 300]),
            // The Stop key of a keyboard screen, and Stop TX itself a moment later.
            ("a screen's own stop", |e| e.psk_stop(), &[300, 400]),
        ];
        for (name, stop, gaps) in stops {
            for &gap in gaps {
                scope.spawn(move || {
                    let mut s = Scene::new(OK);
                    s.key_and_release(200);
                    s.run(1_800);
                    s.radio.held.store(true, SeqCst);
                    s.land();
                    s.run_until(2_500, |s| s.state.rig_keyed);
                    let from = s.sent();
                    stop(&mut s.engine.lock().unwrap());
                    s.tick();
                    assert_eq!(s.unkeys_since(from), 1, "{name} {gap}: premise");
                    s.run(gap);
                    press(&s);
                    s.tick();
                    s.tick();
                    let sent = s.since(from);
                    assert_eq!(s.unkeys_since(from), 2, "{name} {gap}: {sent:?}");
                });
            }
        }
    });
}

/// ⛔ A PRESS THE RADIO DOES NOT ANSWER IS SAID. Last read as off the air, it is asked at the press
/// whether it is on; with no answer nobody knows, so the line stands until it reads as off.
/// `deaf`: it has answered nothing for so long that the link reads as down.
#[test]
fn a_press_the_radio_does_not_answer_is_said() {
    std::thread::scope(|scope| {
        for (deaf, keyed) in [(false, true), (true, true), (false, false)] {
            scope.spawn(move || {
                let mut s = Scene::new(OK);
                if keyed {
                    s.key_and_release(200);
                }
                s.run(1_800);
                assert!(!s.state.rig_keyed && !s.state.keyed_unread, "premise: off");
                s.radio.mute_ptt.store(true, SeqCst);
                s.radio.deaf.store(deaf, SeqCst);
                s.land();
                if deaf {
                    s.run_until(30_000, |s| s.state.cat_ok == Some(false));
                    assert_eq!(s.state.cat_ok, Some(false), "premise: the link is down");
                }
                assert_ne!(s.line().0, Some(AudioErrorKind::UnkeyUnconfirmed));
                press(&s);
                s.tick();
                let said = |s: &Scene| s.line().0 == Some(AudioErrorKind::UnkeyUnconfirmed);
                assert!(said(&s), "deaf {deaf}: {:?}", s.line());
                s.run(1_500);
                assert!(said(&s), "deaf {deaf}, later: {:?}", s.line());
                s.radio.on.store(false, SeqCst);
                s.radio.mute_ptt.store(false, SeqCst);
                s.radio.deaf.store(false, SeqCst);
                s.state.cat_retry_at = 0.0; // a link read as down is asked again only now and then
                s.run_until(20_000, |s| !said(s));
                assert!(!said(&s), "deaf {deaf}, off again: {:?}", s.line());
            });
        }
    });
}

/// ⛔ …AND THE UNKEY GOES OUT ALL THE SAME: last read as off is not known to be off. A copy of a key
/// lands after its confirmed unkey, or the microphone is taken up, on a radio whose answers come later
/// than Nexus waits for them: each stop ends it, though no answer ever says there is anything to end.
/// `all`: every answer is late, so that the link reads as down in time.
#[test]
fn a_stop_ends_what_is_on_the_air_though_the_radio_answers_too_late() {
    let button: Stop = ("the Stop TX button", |e| {
        e.halt_tx();
        e.note_stop_tx_pressed();
    });
    std::thread::scope(|scope| {
        for (name, stop) in STOPS.into_iter().chain([button]) {
            for (all, ours) in [(false, true), (true, true), (false, false), (true, false)] {
                // Any other stop leaves a radio Nexus never keyed alone.
                if !ours && name != button.0 {
                    continue;
                }
                scope.spawn(move || {
                    let mut s = Scene::new(OK);
                    if ours {
                        s.key_and_release(200);
                    }
                    s.run(1_800);
                    assert!(!s.state.rig_keyed && !s.state.keyed_unread, "premise: off");
                    s.radio.late.store(1_500, SeqCst);
                    s.radio.all_late.store(all, SeqCst);
                    for press in 1..=3 {
                        s.land();
                        s.run(if press == 3 { 9_000 } else { 2_500 });
                        let told = format!("{name}, all late {all}, keyed before {ours}, {press}");
                        assert!(s.on() && !s.state.rig_keyed, "{told}: premise: unseen");
                        {
                            let mut e = s.engine.lock().unwrap();
                            e.set_tx_enabled(true);
                            let _ = (e.take_cw_abort(), e.take_slot_tx_abort());
                            stop(&mut e);
                        }
                        // (With every answer late the CW stop ahead of it is waited for as well.)
                        let from = s.sent();
                        s.run_until(if all { 9_000 } else { 1_900 }, |s| !s.on());
                        assert!(!s.on(), "{told}: left on the air ({:?})", s.state.cat_ok);
                        if name == "TX Off" || name == "the slot abort alone" {
                            continue;
                        }
                        // It waits for one question at most, the one the press met.
                        let voice =
                            |s: &Scene| s.since(from).iter().any(|l| l == "\\stop_voice_mem");
                        s.run_until(
                            if name == "a cockpit's own stop" {
                                100
                            } else {
                                3_000
                            },
                            voice,
                        );
                        let sent = s.since(from);
                        let ahead =
                            |l: &&String| *l != "T 0" && !l.starts_with("\\stop") && *l != "t";
                        let waits = sent.iter().take_while(|l| *l != "T 0").filter(ahead);
                        assert!(waits.count() <= 1, "{told}: {sent:?}");
                        // …and holds the stop of a voice memory back from nobody.
                        if name != "a cockpit's own stop" {
                            assert!(voice(&s), "{told}: {sent:?}");
                        }
                    }
                });
            }
        }
    });
}

/// ⛔ An unkey that a silent radio never heard is made good once it answers again: on the air then, it
/// is unkeyed with no other press. And what is only a guess holds nothing up: a radio that is off
/// or unplugged is owed no unkey, so another one can be picked.
#[test]
fn a_press_a_silent_radio_never_heard_ends_the_key_once_it_answers() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.run(1_800);
    s.radio.deaf.store(true, SeqCst);
    s.land();
    press(&s);
    s.run(1_500);
    assert!(s.on(), "premise: not heard");
    assert!(!s.rig.keyed, "owed to a radio that may be switched off");
    s.radio.deaf.store(false, SeqCst);
    s.run_until(6_000, |s| !s.on());
    assert!(!s.on(), "left on the air: {:?}", s.line());
}

/// …and only that: not a press the radio answers, not TX Off, and not a radio that never says
/// whether it is on the air, where every Esc would say it.
#[test]
fn a_press_with_nothing_to_say_says_nothing() {
    for (name, never_reads, mute, pressed) in [
        ("answered", false, false, true),
        ("no PTT read", true, false, true),
        ("TX Off", false, true, false),
        ("CAT taken out of Settings", false, false, true),
    ] {
        let mut s = Scene::new(OK);
        if never_reads {
            s.radio.no_ptt_read.store(true, SeqCst);
            s.state.forget_keys_sent(); // nor has it ever said
        }
        s.run(1_200);
        s.radio.mute_ptt.store(mute, SeqCst);
        if name == "CAT taken out of Settings" {
            let mut e = s.engine.lock().unwrap();
            let mut none = e.settings().clone();
            none.rig_model = 0;
            e.apply_settings(none);
            drop(e);
            s.run(1_500);
            assert!(!s.rig.has_control(), "premise: no CAT");
        }
        if pressed {
            press(&s);
        } else {
            s.engine.lock().unwrap().set_tx_enabled_by_operator(false);
        }
        s.run(1_500);
        assert_eq!(s.line().0, None, "{name}: {:?}", s.line());
    }
}

/// ⛔ A PRESS IS NOT LOST TO A KEY THAT WAITS. While a press of PTT waits for a radio that does not
/// answer, the loop's own polls stand still; Stop TX pressed in the middle of such a pass still
/// asks whether the radio is on the air, and ends what it finds.
#[test]
fn stop_tx_pressed_while_a_key_waits_for_the_radio_still_ends_what_is_on_the_air() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.run(1_800);
    s.rig.fall_silent_for_test();
    s.engine.lock().unwrap().set_ptt(true);
    s.run(100);
    assert!(s.state.key_asks(), "premise: the key waits");
    s.land();
    let from = s.sent();
    s.state.test_ahead_of_stops = Some(|e| {
        e.halt_tx();
        e.note_stop_tx_pressed();
    });
    s.tick();
    assert!(s.state.test_ahead_of_stops.is_none(), "premise: pressed");
    let sent = s.since(from);
    assert!(!sent.iter().any(|l| l == "T 1"), "premise: {sent:?}");
    assert!(!s.on(), "the press was lost: {sent:?}");
}

/// Keyed by VOX or a serial line, Nexus has no unkey to send over CAT: the CAT line promises none.
#[test]
fn the_cat_line_promises_no_unkey_where_nexus_does_not_key_over_cat() {
    let mut s = Scene::keyed_by(OK, PttMode::Vox);
    s.land();
    s.run(2_000);
    let said = s.engine.lock().unwrap().snapshot().radio.cat_detail;
    assert!(
        said.contains(KEYED_ELSEWHERE) && !said.contains("Stop TX"),
        "{said}"
    );
}

/// ⛔ A late key that lands behind a slow one while a long CQ goes out in the radio's own keyer outlasts
/// the ten seconds with that CQ. Nothing is unkeyed by itself then, and the screen says what ends it. Not
/// after CW alone, nor while the CW still goes out: a microphone taken up after it is no late key.
#[test]
fn a_late_key_that_outlasts_the_watch_behind_a_long_cq_is_said() {
    std::thread::scope(|scope| {
        for watched in [true, false] {
            scope.spawn(move || {
                let mut s = Scene::new(if watched { SLOW } else { OK });
                {
                    let mut e = s.engine.lock().unwrap();
                    e.set_operating_mode("cw", false);
                    e.set_cw_keyer("cat", 600.0);
                    e.set_cw_wpm(20);
                    e.set_tx_enabled(true);
                    e.set_tune(true);
                }
                s.run_until(3_000, Scene::on);
                s.run(300);
                s.engine.lock().unwrap().set_tune(false);
                s.run_until(3_000, |s| !s.on());
                s.run(700);
                s.engine.lock().unwrap().send_cw("CQ CQ DE W9XYZ W9XYZ K");
                s.run(1_000);
                s.land();
                let from = s.sent();
                let still = s.engine.lock().unwrap();
                assert_eq!(still.audio_error_kind(), None, "premise");
                drop(still);
                let words = |s: &Scene| s.since(0).iter().filter(|l| l.starts_with("b ")).count();
                s.run_until(30_000, |s| words(s) == 6);
                assert_eq!(words(&s), 6, "premise");
                assert_eq!(s.line().0, None, "said over the CW: {:?}", s.line());
                s.run_until(8_000, |s| s.line().0.is_some());
                // Its keyer may be slower than Nexus reckons, and holds the radio for its hang time.
                let past =
                    5_000.0 + s.started.elapsed().as_secs_f64() * 1e3 - s.state.cw_keying_until;
                assert!(past >= 3_000.0, "said {past:.0} ms after the CW");
                assert!(s.on() && s.unkeys_since(from) == 0, "{:?}", s.since(from));
                let named = s.line().1.starts_with("Press Stop TX if your CW has ended");
                assert_eq!(named, watched, "{:?}", s.line());
                press(&s);
                s.run(200);
                assert!(!s.on(), "{watched}: one press ends it");
            });
        }
    });
}

/// ⛔ A link opened again carries a guess over as a guess: a microphone the radio will not let go of is
/// not unkeyed without end on the new link either.
#[test]
fn a_guess_stays_one_when_the_link_is_opened_again() {
    let mut s = Scene::new(OK);
    s.radio.held.store(true, SeqCst);
    s.land();
    s.run_until(2_500, |s| s.state.rig_keyed);
    s.radio.deaf_at_unkey.store(true, SeqCst);
    press(&s);
    s.run(300);
    assert!(s.rig.keyed, "premise: no answer, so owed");
    {
        // Another baud rate: the same radio on a new link.
        let mut e = s.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.baud = 19_200;
        e.apply_settings(set);
    }
    s.radio.refuses.store(true, SeqCst);
    s.run(300);
    s.radio.deaf.store(false, SeqCst);
    s.run(3_000);
    let from = s.sent();
    s.run(1_500);
    assert_eq!(s.state.applied.baud, 19_200, "premise: opened again");
    assert!(s.on(), "premise: held");
    assert_eq!(s.unkeys_since(from), 0, "asked without end");
}

/// ⛔ Stop TX pressed while the radio says nothing is a guess, but a key of Nexus's given up on that
/// turns out to have landed is not: its unkey is owed, refused or not.
#[test]
fn a_key_that_lands_behind_a_press_is_unkeyed_however_often_the_radio_refuses() {
    let mut s = Scene::new(OK);
    s.key_and_release(200);
    s.run(1_800);
    s.land();
    s.run_until(2_500, |s| s.state.rig_keyed);
    s.radio.deaf_at_unkey.store(true, SeqCst);
    press(&s);
    s.run_until(3_000, |s| s.rig.keyed);
    assert!(s.rig.keyed_is_a_guess(), "premise: no answer");
    s.rig.land_late_key_for_test(Duration::from_secs(1));
    s.tick();
    s.radio.refuses.store(true, SeqCst);
    s.radio.deaf.store(false, SeqCst);
    s.run(2_500);
    assert!(s.on(), "premise: refused");
    s.radio.refuses.store(false, SeqCst);
    s.run_until(3_000, |s| !s.on());
    assert!(!s.on(), "given up, and left on the air");
}
