//! ⛔ STOP TX IS FAST ALSO WHEN THE RADIO DOES NOT ANSWER. What keys the radio past its CAT link, VOX by
//! Nexus's own sound, a serial line, a CW keyer beside it, goes on transmitting while the loop waits
//! for a radio that is gone. The loop is the real `RadioLoop::step`; the radio is a rigctld that can
//! go away in every way a real one does.

use super::cw_tune_keyer::winkeyer::Wire;
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering::SeqCst};

/// How the radio is gone.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Gone {
    /// It answers: the control.
    Not = 0,
    /// Nothing listens any more: rigctld has ended.
    Refused,
    /// rigctld answers that the port is gone (a USB lead pulled).
    Pulled,
    /// The port is open and the radio silent: Hamlib says so after its own tries.
    HamlibSilent,
    /// Connected, and never an answer.
    Silent,
    /// A network that swallows everything, a new connection too.
    Hole,
    /// Not gone: each answer takes 400 ms.
    OnlySlow,
    /// …or 850 ms, past the 700 ms deadline and inside the read window it falls in.
    Late,
    /// …or 800 ms each, one after another: a rigctld at work on one line starts no other.
    OneByOne,
}

struct Radio {
    over: AtomicBool,
    at_work: Mutex<()>,
    gone: AtomicU8,
    log: Mutex<Vec<(Instant, String)>>,
    streams: Mutex<Vec<std::net::TcpStream>>,
}

impl Radio {
    fn is(&self, gone: Gone) -> bool {
        self.gone.load(SeqCst) == gone as u8
    }

    fn serve() -> (Arc<Radio>, String) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        listener.set_nonblocking(true).unwrap();
        let radio = Arc::new(Radio {
            over: AtomicBool::new(false),
            at_work: Mutex::new(()),
            gone: AtomicU8::new(0),
            log: Mutex::default(),
            streams: Mutex::default(),
        });
        let served = Arc::clone(&radio);
        std::thread::spawn(move || loop {
            if served.is(Gone::Refused) || served.over.load(SeqCst) {
                for s in served.streams.lock().unwrap().iter() {
                    let _ = s.shutdown(std::net::Shutdown::Both);
                }
                return;
            }
            if served.is(Gone::Hole) {
                // A full queue swallows the next SYN, as a network that is gone does.
                // SAFETY: a listening socket alive for this call.
                unsafe { libc::listen(listener.as_raw_fd(), 0) };
                let at = listener.local_addr().unwrap();
                let _fill: Vec<_> = (0..3)
                    .map(|_| std::net::TcpStream::connect_timeout(&at, Duration::from_millis(50)))
                    .collect();
                while !served.over.load(SeqCst) {
                    std::thread::sleep(Duration::from_millis(20));
                }
                return;
            }
            match listener.accept() {
                Ok((s, _)) => {
                    s.set_nonblocking(false).unwrap();
                    served.streams.lock().unwrap().push(s.try_clone().unwrap());
                    let radio = Arc::clone(&served);
                    std::thread::spawn(move || radio.talk(s));
                }
                Err(_) => std::thread::sleep(Duration::from_millis(5)),
            }
        });
        (radio, addr)
    }

    fn talk(&self, stream: std::net::TcpStream) {
        let mut out = stream.try_clone().unwrap();
        for line in BufReader::new(stream).lines().map_while(Result::ok) {
            self.log
                .lock()
                .unwrap()
                .push((Instant::now(), line.clone()));
            let answer = if self.is(Gone::Silent) || self.is(Gone::Hole) {
                continue;
            } else if self.is(Gone::HamlibSilent) {
                std::thread::sleep(Duration::from_millis(1_600));
                "RPRT -5\n"
            } else if self.is(Gone::Pulled) {
                "RPRT -6\n"
            } else {
                if self.is(Gone::OnlySlow) {
                    std::thread::sleep(Duration::from_millis(400));
                } else if self.is(Gone::Late) {
                    std::thread::sleep(Duration::from_millis(850));
                } else if self.is(Gone::OneByOne) {
                    let _alone = self.at_work.lock().unwrap();
                    std::thread::sleep(Duration::from_millis(800));
                }
                match line.as_str() {
                    "f" => "14290000\n",
                    "m" => "USB\n2400\n",
                    "t" => "0\n",
                    l if l.starts_with("l ") => "0.5\n",
                    l if l.starts_with("u ") => "0\n",
                    "s" => "0\nVFOA\n",
                    _ => "RPRT 0\n",
                }
            };
            if out.write_all(answer.as_bytes()).is_err() {
                return;
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Key {
    Vox,
    Rts,
    Dtr,
    Cat,
    SerialCw,
    WinKeyer,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Over {
    /// A voice-keyer message: Nexus's own sound.
    Voice,
    /// The operator's PTT.
    Ptt,
    Cw,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Stop {
    /// Stop TX.
    Pressed,
    TxOff,
    LetGo,
}

/// Milliseconds from the press, `None`: not within the scene.
#[derive(Clone, Debug, Default)]
struct Row {
    sound: Option<u128>,
    line: Option<u128>,
    unkey: Option<u128>,
    /// Until the engine had the press: the loop may hold its lock.
    heard: u128,
    pass: u128,
}

const LINE: &str = "fake-stop-gone";

struct Scene {
    radio: Arc<Radio>,
    addr: String,
    slow: bool,
    mode: PttMode,
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    wire: Option<Wire>,
    /// How long opening the link again takes.
    opening: Duration,
}

impl Drop for Scene {
    fn drop(&mut self) {
        self.radio.over.store(true, SeqCst);
        // The keyer's end first: its port waits for what it is sent to be read.
        self.wire = None;
    }
}

impl Scene {
    fn new(slow: bool, key: Key, over: Over) -> Scene {
        crate::control_line::fake_ports::install(LINE);
        let (radio, addr) = Radio::serve();
        let serial = |line| PttMode::Serial {
            port: LINE.into(),
            line,
        };
        let mode = match key {
            Key::Rts => serial(crate::rig::SerialLine::Rts),
            Key::Dtr => serial(crate::rig::SerialLine::Dtr),
            Key::Cat => PttMode::Cat,
            _ => PttMode::Vox,
        };
        let wire = (key == Key::WinKeyer).then(Wire::new);
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_model = 3073;
            s.rig_conn = "serial".into();
            s.serial_port = "/dev/ttyUSB0".into();
            s.baud = 38_400;
            s.cw_key_port = LINE.into();
            if let Some(w) = &wire {
                s.winkeyer_port = w.port.clone();
            }
            e.apply_settings(s);
            e.set_license_class("extra");
            if over == Over::Cw {
                e.set_cw_keyer(
                    if key == Key::WinKeyer {
                        "winkeyer"
                    } else {
                        "serial"
                    },
                    600.0,
                );
                e.set_operating_mode("cw", false);
                e.set_frequency(14.03, "20m", "CW");
                e.set_cw_wpm(5);
            } else {
                e.set_operating_mode("phone", false);
                e.set_frequency(14.290, "20m", "USB");
            }
            e.set_tx_enabled(true);
            e.take_cw_abort();
            e.take_slot_tx_abort();
        }
        let mut state = loop_state_for(&engine);
        state.applied = Transport::from_settings(engine.lock().unwrap().settings());
        let mut rig = Rig::with_control(Some(addr.clone()), mode.clone());
        rig.set_slow_transport(slow);
        let mut s = Scene {
            radio,
            addr,
            slow,
            mode,
            engine,
            state,
            backend: MockBackend::new(),
            rig,
            wire,
            opening: Duration::ZERO,
        };
        s.run(2_500, |_| false);
        s
    }

    fn step(&mut self) {
        let (addr, slow, mode) = (self.addr.clone(), self.slow, self.mode.clone());
        let opening = self.opening;
        let mut reopen = move |_: &Transport, _: bool| -> RigOpen {
            std::thread::sleep(opening);
            let mut rig = Rig::with_control(Some(addr.clone()), mode.clone());
            rig.set_slow_transport(slow);
            (rig, None, CatProbe::status(Some(false), ""))
        };
        let (sinks, mut audio) = (no_sinks(), mock_reopen_audio());
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                now_unix_ms(),
                &mut audio,
                &mut reopen,
                &mut StationSinks::new(),
            )
            .unwrap();
    }

    /// The loop as `run_radio` turns it, for `ms` or until `done`; the longest pass.
    fn run(&mut self, ms: u64, mut done: impl FnMut(&mut Scene) -> bool) -> u128 {
        let (until, mut longest) = (Instant::now() + Duration::from_millis(ms), 0);
        while Instant::now() < until && !done(self) {
            let began = Instant::now();
            self.step();
            longest = longest.max(began.elapsed().as_millis());
            std::thread::sleep(Duration::from_millis(20));
        }
        longest
    }

    fn start(&mut self, over: Over) {
        {
            let mut e = self.engine.lock().unwrap();
            match over {
                Over::Voice => e.send_voice(vec![0.05; 12_000 * 40]).unwrap(),
                Over::Ptt => e.set_ptt(true),
                Over::Cw => e.send_cw("TTTTTTTTTTTT TTTTTTTTTTTT TTTTTTTTTTTT"),
            }
        }
        self.run(400, |_| false);
        match over {
            Over::Voice => {
                assert!(!self.backend.played.is_empty(), "premise: it plays");
                assert!(self.rig.keyed, "premise: keyed");
            }
            Over::Ptt => assert!(self.rig.keyed, "premise: keyed"),
            Over::Cw => assert!(self.state.cw_keying_until > now_unix_ms(), "premise: CW"),
        }
    }
}

/// One over, the radio going as it runs, and the stop `after` ms later.
fn press(gone: Gone, slow: bool, key: Key, over: Over, stop: Stop, after: u64) -> Row {
    let mut s = Scene::new(slow, key, over);
    s.start(over);
    s.radio.gone.store(gone as u8, SeqCst);
    let engine = Arc::clone(&s.engine);
    let at = Arc::new(Mutex::new(None));
    let told = Arc::clone(&at);
    let hand = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(after));
        let handle = engine.lock().unwrap().stop_tx_handle();
        let pressed = Instant::now();
        *told.lock().unwrap() = Some(pressed);
        match stop {
            Stop::Pressed => handle.press(),
            Stop::TxOff => handle.press_tx_off(),
            Stop::LetGo => {}
        }
        let mut e = engine.lock().unwrap();
        let heard = pressed.elapsed().as_millis();
        match stop {
            Stop::Pressed => {
                e.halt_tx();
                e.note_stop_tx_pressed();
            }
            Stop::TxOff => e.set_tx_enabled_by_operator(false),
            Stop::LetGo => e.set_ptt(false),
        }
        heard
    });
    let watch = s.wire.as_ref().map(|w| {
        let pull = w.puller();
        let at = Arc::clone(&at);
        std::thread::spawn(move || {
            let end = Instant::now() + Duration::from_secs(20);
            while Instant::now() < end {
                let sent = pull();
                let pressed = *at.lock().unwrap();
                if let Some(pressed) = pressed {
                    if sent.contains(&crate::winkeyer::CLEAR_BUFFER[0]) {
                        return Some(pressed.elapsed().as_millis());
                    }
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            None
        })
    });
    let quiet = |s: &Scene, pressed: Instant| -> Row {
        let since = |t: Instant| (t >= pressed).then(|| (t - pressed).as_millis());
        let asked = crate::control_line::fake_ports::asked(LINE);
        let up = |a: &crate::control_line::fake_ports::Asked| match key {
            Key::Rts => a.rts,
            _ => a.dtr,
        };
        let last_on = asked.iter().rposition(up);
        Row {
            sound: s.backend.flushed_at.iter().find_map(|t| since(*t)),
            line: last_on
                .and_then(|i| asked.get(i + 1))
                .map(|a| a.at.saturating_duration_since(pressed).as_millis()),
            unkey: s
                .radio
                .log
                .lock()
                .unwrap()
                .iter()
                .filter(|(_, l)| l == "T 0")
                .find_map(|(t, _)| since(*t)),
            ..Row::default()
        }
    };
    let want_unkey = key == Key::Cat && !matches!(gone, Gone::Refused | Gone::Hole);
    let pass = s.run(16_000, |s| {
        let Some(pressed) = *at.lock().unwrap() else {
            return false;
        };
        let r = quiet(s, pressed);
        let line = match key {
            Key::Rts | Key::Dtr | Key::SerialCw => {
                r.line.is_some() && pressed.elapsed() > Duration::from_millis(900)
            }
            Key::WinKeyer => watch.as_ref().unwrap().is_finished(),
            _ => true,
        };
        (over != Over::Voice || r.sound.is_some()) && line && (!want_unkey || r.unkey.is_some())
    });
    let heard = hand.join().unwrap();
    if std::env::var("SG_TRACE").is_ok() {
        let pressed = at.lock().unwrap().unwrap();
        for (t, l) in s.radio.log.lock().unwrap().iter() {
            let ms = t.saturating_duration_since(pressed).as_millis() as i64
                - pressed.saturating_duration_since(*t).as_millis() as i64;
            if ms > -4_000 {
                println!("SGT {gone:?} {key:?} {over:?} {stop:?} {after}: {ms} {l}");
            }
        }
    }
    let pressed = at.lock().unwrap().unwrap();
    let mut row = quiet(&s, pressed);
    if let Some(w) = watch {
        row.line = w.join().unwrap();
    }
    Row { heard, pass, ..row }
}

/// The measurement behind the promises below: every way to be gone, every way to key.
#[test]
#[ignore = "a measurement of minutes, run by hand"]
fn measure_every_way_a_radio_is_gone() {
    let n: u64 = std::env::var("SG_N").map_or(20, |s| s.parse().unwrap());
    let only = std::env::var("SG_ONLY").unwrap_or_default();
    let links = [
        (Gone::Not, false),
        (Gone::Refused, false),
        (Gone::Pulled, false),
        (Gone::HamlibSilent, false),
        (Gone::Silent, false),
        (Gone::Silent, true),
        (Gone::Hole, true),
        (Gone::OnlySlow, false),
        (Gone::OnlySlow, true),
    ];
    let mut cells = Vec::new();
    for (gone, slow) in links {
        for (key, over, stop) in [
            (Key::Vox, Over::Voice, Stop::Pressed),
            (Key::Rts, Over::Voice, Stop::Pressed),
            (Key::Dtr, Over::Voice, Stop::Pressed),
            (Key::Cat, Over::Voice, Stop::Pressed),
            (Key::SerialCw, Over::Cw, Stop::Pressed),
            (Key::WinKeyer, Over::Cw, Stop::Pressed),
            (Key::Vox, Over::Voice, Stop::TxOff),
            (Key::Rts, Over::Ptt, Stop::Pressed),
            (Key::Rts, Over::Ptt, Stop::TxOff),
            (Key::Rts, Over::Ptt, Stop::LetGo),
            (Key::Cat, Over::Ptt, Stop::LetGo),
            (Key::SerialCw, Over::Cw, Stop::TxOff),
        ] {
            let name = format!("{gone:?}/slow={slow}/{key:?}/{over:?}/{stop:?}");
            if name.contains(&only) {
                cells.push((name, gone, slow, key, over, stop));
            }
        }
    }
    let jobs: Vec<_> = (0..n)
        .flat_map(|i| (0..cells.len()).map(move |c| (c, i)))
        .collect();
    let (next, rows) = (
        std::sync::atomic::AtomicUsize::new(0),
        Mutex::new(Vec::new()),
    );
    std::thread::scope(|sc| {
        for _ in 0..24 {
            sc.spawn(|| loop {
                let Some(&(c, i)) = jobs.get(next.fetch_add(1, SeqCst)) else {
                    return;
                };
                let (_, gone, slow, key, over, stop) = cells[c].clone();
                // One thread for each scene: the fake ports are a thread's own.
                let row =
                    std::thread::spawn(move || press(gone, slow, key, over, stop, 50 + i * 150));
                let row = row.join().ok();
                rows.lock().unwrap().push((c, i, row));
            });
        }
    });
    let rows = rows.into_inner().unwrap();
    for (c, cell) in cells.iter().enumerate() {
        let of = |f: fn(&Row) -> Option<u128>| {
            let got = rows
                .iter()
                .filter(|r| r.0 == c)
                .filter_map(|r| r.2.as_ref());
            let mut v: Vec<_> = got.filter_map(f).collect();
            v.sort_unstable();
            match v.len() {
                0 => "-".to_string(),
                n => format!("{}/{} n{n}", v[n / 2], v[n - 1]),
            }
        };
        let lost = rows.iter().filter(|r| r.0 == c && r.2.is_none()).count();
        println!(
            "SG {} | sound {} | line {} | unkey {} | heard {} | pass {} | failed {lost}",
            cell.0,
            of(|r| r.sound),
            of(|r| r.line),
            of(|r| r.unkey),
            of(|r| Some(r.heard)),
            of(|r| Some(r.pass)),
        );
    }
}

/// What a stop may take with the radio gone: the 250 ms a question may still wait, and a busy PC.
const AT_ONCE: u128 = 700;

fn at_once(what: &str, took: Option<u128>) {
    assert!(took.is_some_and(|ms| ms < AT_ONCE), "{what}: {took:?} ms");
}

/// ⛔ STOP TX CUTS THE SOUND AT ONCE WITH THE RADIO GONE. By VOX the sound is what keys the radio,
/// and it played on until a question the radio never answered had run out: up to 2.5 s a question.
#[test]
fn stop_tx_and_tx_off_cut_the_sound_at_once_with_the_radio_silent() {
    for stop in [Stop::Pressed, Stop::TxOff] {
        let r = press(Gone::Silent, true, Key::Vox, Over::Voice, stop, 300);
        at_once("the sound", r.sound);
    }
}

/// ⛔ …AND A KEYING LINE FALLS AT ONCE, whichever holds the radio: RTS or DTR under a message, the
/// operator's own PTT, the serial keyer's and the WinKeyer's CW.
#[test]
fn a_keying_line_falls_at_once_with_the_radio_silent() {
    // Side by side: the loop's own waits after each stop take seconds. (The ports are per thread.)
    std::thread::scope(|on| {
        for (key, over, stop) in [
            (Key::Rts, Over::Voice, Stop::Pressed),
            (Key::Dtr, Over::Voice, Stop::Pressed),
            (Key::Rts, Over::Ptt, Stop::Pressed),
            (Key::Rts, Over::Ptt, Stop::TxOff),
            (Key::Rts, Over::Ptt, Stop::LetGo),
            (Key::SerialCw, Over::Cw, Stop::Pressed),
            (Key::WinKeyer, Over::Cw, Stop::Pressed),
        ] {
            on.spawn(move || {
                let r = press(Gone::Silent, true, key, over, stop, 300);
                at_once(&format!("{key:?} {over:?} {stop:?}"), r.line);
            });
        }
    });
}

/// ⛔ …AND THE UNKEY LEAVES AT ONCE, also where Hamlib is still at work on the question: it does not
/// queue behind that one.
#[test]
fn the_unkey_leaves_at_once_with_the_radio_silent() {
    for (gone, slow) in [(Gone::Silent, true), (Gone::HamlibSilent, true)] {
        for (over, stop) in [(Over::Voice, Stop::Pressed), (Over::Ptt, Stop::LetGo)] {
            let r = press(gone, slow, Key::Cat, over, stop, 300);
            at_once(&format!("{gone:?} {over:?}"), r.unkey);
        }
    }
}

/// ⛔ …AND NO CONNECT IS WAITED OUT: the network to the radio's computer gone, a new connection takes
/// three seconds to fail.
#[test]
fn a_connect_nobody_answers_does_not_hold_up_a_stop() {
    let r = press(
        Gone::Hole,
        true,
        Key::Rts,
        Over::Voice,
        Stop::Pressed,
        2_900,
    );
    at_once("the sound", r.sound);
    at_once("the line", r.line);
}

/// ⛔ THE UNKEY IS STILL TRIED AGAIN, AND THE RADIO STILL TAKEN FOR KEYED, until it answers one.
#[test]
fn the_unkey_goes_on_until_the_radio_answers_it() {
    let mut s = Scene::new(false, Key::Cat, Over::Voice);
    s.start(Over::Voice);
    s.radio.gone.store(Gone::HamlibSilent as u8, SeqCst);
    s.run(200, |_| false);
    s.engine.lock().unwrap().halt_tx();
    let unkeys = |s: &Scene| {
        let log = s.radio.log.lock().unwrap();
        log.iter().filter(|(_, l)| l == "T 0").count()
    };
    s.run(6_000, |s| unkeys(s) >= 2);
    assert!(unkeys(&s) >= 2, "one unkey, never tried again");
    assert!(s.rig.keyed, "taken for unkeyed on no answer");
    s.radio.gone.store(Gone::Not as u8, SeqCst);
    s.run(6_000, |s| !s.rig.keyed);
    assert!(!s.rig.keyed, "the answer never ended it");
}

/// A radio that is only slow keeps every wait it had while nobody stops anything: its questions are
/// answered on the one connection. Stopped, its unkey is still waited for and confirmed.
#[test]
fn a_slow_radio_is_waited_for_as_before_and_its_unkey_confirmed() {
    let mut s = Scene::new(false, Key::Cat, Over::Voice);
    s.radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    s.start(Over::Voice);
    let drops = s.rig.connection_drops();
    s.run(3_000, |_| false);
    assert_eq!(s.rig.connection_drops(), drops, "a wait cut with no stop");
    s.engine.lock().unwrap().halt_tx();
    s.run(3_000, |s| !s.rig.keyed);
    assert!(!s.rig.keyed);
    let log = s.radio.log.lock().unwrap();
    let unkeys = log.iter().filter(|(_, l)| l == "T 0").count();
    assert_eq!(unkeys, 1, "sent again to a radio that was answering");
}

/// ⛔ STOPS NEVER MARK A SLOW RADIO AS DOWN: a dial read one cut short, or kept from the radio, is no
/// CAT miss, of which three in a row take CAT down and open the link again. Here the unkey is still
/// owed and the operator presses Stop TX again and again, each time as the dial is read.
#[test]
fn a_question_a_stop_cut_short_is_not_held_against_the_link() {
    let mut s = Scene::new(false, Key::Cat, Over::Voice);
    s.radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    let mut cut = 0;
    for _ in 0..6 {
        s.rig.owe_unkey();
        s.state.last_freq_poll = 0.0;
        let engine = Arc::clone(&s.engine);
        let hand = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(60));
            engine.lock().unwrap().halt_tx();
        });
        let drops = s.rig.connection_drops();
        s.step();
        hand.join().unwrap();
        cut += s.rig.connection_drops() - drops;
        assert_eq!(s.state.freq_misses, 0, "held against the link");
        assert_ne!(s.state.cat_ok, Some(false), "marked down");
    }
    assert!(cut > 0, "premise: a stop cut a question short");
}

/// ⛔ A FAILED UNKEY'S OWN HALT KEEPS NO QUESTION FROM THE RADIO. Hamlib's "the rig did not answer" to
/// an unkey halts TX; the next thing the loop does is ask the radio's PTT, and a radio that answers
/// says it is still keyed. Held back, the loop lost the link and its word for the radio.
#[test]
fn a_radio_marked_silent_is_still_asked_after_a_halt() {
    let engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
    rig.set_stop_tx(engine.stop_tx_handle());
    rig.begin_pass(true);
    rig.read_freq().unwrap();
    rig.fall_silent_for_test();
    engine.stop_tx_handle().press();
    assert_eq!(rig.read_ptt(), Some(false), "not asked");
    radio.over.store(true, SeqCst);
}

/// Looking for a stop shortens no wait: an answer that comes 850 ms after its question, inside the
/// window an ordinary wait has always run to, is taken during an over as at any other time, and a
/// link let go to the monitor is never cut by a stop.
#[test]
fn a_late_answer_is_taken_during_an_over_as_without_one() {
    let engine = Engine::new("W9XYZ", "EN37", 0);
    let late = |on_air: bool, let_go: bool, stop: bool| {
        let (radio, addr) = Radio::serve();
        let mut rig = Rig::rigctld(&addr);
        rig.set_stop_tx(engine.stop_tx_handle());
        rig.begin_pass(on_air);
        rig.read_freq().unwrap();
        radio.gone.store(Gone::Late as u8, SeqCst);
        if let_go {
            rig.begin_pass(false);
        }
        if stop {
            engine.stop_tx_handle().press();
        }
        let read = rig.read_freq();
        radio.over.store(true, SeqCst);
        read.ok()
    };
    assert_eq!(
        late(false, false, false),
        Some(14_290_000),
        "control: at rest"
    );
    assert_eq!(late(true, false, false), Some(14_290_000), "during an over");
    assert_eq!(
        late(true, true, true),
        Some(14_290_000),
        "let go, and a stop"
    );
    assert_eq!(late(true, false, true), None, "control: a stop ends it");
}

/// ⛔ WITH A STOP TO CARRY OUT, NO SECOND QUESTION goes to a radio that left the first unanswered: a
/// pass asks many, and each would hold the stop up again. Once it is carried out they go again.
#[test]
fn a_radio_that_left_a_question_unanswered_is_asked_nothing_more_before_the_stop() {
    let engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
    let stop = engine.stop_tx_handle();
    rig.set_stop_tx(stop.clone());
    rig.begin_pass(true);
    rig.read_freq().unwrap();
    radio.gone.store(Gone::Silent as u8, SeqCst);
    stop.press();
    let asked = |line: &str| {
        let log = radio.log.lock().unwrap();
        log.iter().filter(|(_, l)| l == line).count()
    };
    assert!(rig.read_freq().is_err());
    for _ in 0..5 {
        assert!(rig.read_freq().is_err());
    }
    assert_eq!(asked("f"), 2, "asked again before the stop");
    let _ = rig.ptt(false);
    assert_eq!(asked("T 0"), 1, "the unkey was held back");
    // The engine acts on the press, and a whole pass goes by.
    let mut acted = engine;
    acted.halt_tx();
    rig.begin_pass(true);
    rig.stops_carried_out();
    radio.gone.store(Gone::Not as u8, SeqCst);
    rig.reconnect_for_test();
    assert!(rig.read_freq().is_ok(), "never asked again");
    radio.over.store(true, SeqCst);
}

/// A slow radio behind a rigctld that does one thing at a time: the unkey waits there for the
/// question the stop did not wait for, and its answer is still waited for and taken.
#[test]
fn the_unkey_after_a_question_cut_short_waits_that_much_longer_for_its_answer() {
    let engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
    rig.set_slow_transport(true);
    rig.set_stop_tx(engine.stop_tx_handle());
    rig.ptt(true).unwrap();
    radio.gone.store(Gone::OneByOne as u8, SeqCst);
    engine.stop_tx_handle().press();
    assert!(rig.read_freq().is_err(), "premise: cut short");
    rig.ptt(false)
        .expect("the unkey's answer was not waited for");
    assert!(!rig.keyed);
    radio.over.store(true, SeqCst);
}

/// ⛔ THE CAT PROGRAM GONE DURING NEXUS'S OWN CW: opening it again takes seconds, on the loop's own
/// thread, and the serial keyer sent on for all of them, Stop TX or not. It stops first.
#[test]
fn a_cw_keyer_stops_before_a_lost_link_is_opened_again() {
    let mut s = Scene::new(false, Key::SerialCw, Over::Cw);
    s.start(Over::Cw);
    // A settings change of the link: the rebuild a lost daemon makes too.
    s.radio.gone.store(Gone::Refused as u8, SeqCst);
    let mut other = s.state.applied.clone();
    other.baud = 19_200;
    s.state.applied = other;
    s.opening = Duration::from_secs(3);
    let began = Instant::now();
    s.step();
    assert!(
        began.elapsed() >= s.opening,
        "premise: the link was opened again"
    );
    let asked = crate::control_line::fake_ports::asked(LINE);
    let after = asked
        .iter()
        .rfind(|a| a.dtr)
        .map(|a| a.at.saturating_duration_since(began).as_millis());
    assert!(after.is_none_or(|ms| ms < AT_ONCE), "keyed {after:?} ms in");
}

/// Nexus's own client for a Flex or an SDR program loses its radio (`gone`) under a voice-keyer
/// message on the sound card, with Stop TX `after` ms later and three seconds to open the link
/// again: from the press (or from the loss, where the loop had ended the over by itself before it)
/// to the sound's end.
pub(super) fn client_lost_under_a_message(
    engine: &Arc<Mutex<Engine>>,
    state: &mut RadioLoop,
    rig: &mut Rig,
    gone: impl FnOnce(),
    after: u64,
) -> u128 {
    let mut backend = MockBackend::new();
    let mut turn = |ms: u64, backend: &mut MockBackend, until_quiet: Option<Instant>| {
        let end = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < end {
            let mut reopen = |_: &Transport, _: bool| -> RigOpen {
                std::thread::sleep(Duration::from_secs(3));
                (Rig::vox(), None, CatProbe::status(Some(false), ""))
            };
            let mut audio = mock_reopen_audio();
            state
                .step(
                    engine,
                    backend,
                    rig,
                    &no_sinks(),
                    now_unix_ms(),
                    &mut audio,
                    &mut reopen,
                    &mut StationSinks::new(),
                )
                .unwrap();
            if until_quiet.is_some_and(|from| backend.flushed_at.iter().any(|t| *t >= from)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    {
        let mut e = engine.lock().unwrap();
        e.set_operating_mode("phone", false);
        e.set_frequency(14.250, "20m", "USB");
        e.set_tx_enabled(true);
    }
    turn(1_000, &mut backend, None);
    let message = engine.lock().unwrap().send_voice(vec![0.05; 12_000 * 40]);
    message.unwrap();
    turn(700, &mut backend, None);
    assert!(!backend.played.is_empty(), "premise: it plays");
    let lost = Instant::now();
    gone();
    let hand = Arc::clone(engine);
    let press = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(after));
        let pressed = Instant::now();
        hand.lock().unwrap().halt_tx();
        pressed
    });
    turn(20_000, &mut backend, Some(lost));
    let pressed = press.join().unwrap();
    let quiet = backend.flushed_at.iter().find(|t| **t >= lost);
    let quiet = quiet.expect("the sound was never cut");
    if *quiet >= pressed {
        (*quiet - pressed).as_millis()
    } else {
        println!(
            "SGL ended by itself {} ms after the loss",
            (*quiet - lost).as_millis()
        );
        (*quiet - lost).as_millis()
    }
}

/// [`client_lost_under_a_message`], twenty presses (`SG_N`), printed.
pub(super) fn measure_client_lost(what: &str, mut once: impl FnMut(u64) -> u128) {
    let n: u64 = std::env::var("SG_N").map_or(20, |s| s.parse().unwrap());
    let mut took: Vec<u128> = (0..n).map(|i| once(i * 1_500 / n)).collect();
    took.sort_unstable();
    println!(
        "SG {what} | sound {}/{} n{n}",
        took[took.len() / 2],
        took[took.len() - 1]
    );
}
