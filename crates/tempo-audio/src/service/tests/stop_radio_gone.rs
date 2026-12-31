//! ⛔ STOP TX IS FAST ALSO WHEN THE RADIO DOES NOT ANSWER. What keys the radio past its CAT link, VOX by
//! Nexus's own sound, a serial line, a CW keyer beside it, goes on transmitting while the loop waits
//! for a radio that is gone. The loop is the real `RadioLoop::step`; the radio is a rigctld that can
//! go away in every way a real one does.

use super::cw_tune_keyer::winkeyer::Wire;
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize, Ordering::SeqCst};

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
    /// It plays a voice memory of its own, which no `T 0` ends (the IC-7300's manual names none).
    playing: AtomicBool,
    /// So many of the connections made are dead, unknown to Nexus: only a later one is served.
    dead: AtomicUsize,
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
            playing: AtomicBool::new(false),
            dead: AtomicUsize::new(0),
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
                    let nth = {
                        let mut streams = served.streams.lock().unwrap();
                        streams.push(s.try_clone().unwrap());
                        streams.len()
                    };
                    let radio = Arc::clone(&served);
                    std::thread::spawn(move || radio.talk(s, nth));
                }
                Err(_) => std::thread::sleep(Duration::from_millis(5)),
            }
        });
        (radio, addr)
    }

    fn talk(&self, stream: std::net::TcpStream, nth: usize) {
        let mut out = stream.try_clone().unwrap();
        for line in BufReader::new(stream).lines().map_while(Result::ok) {
            if nth <= self.dead.load(SeqCst) {
                continue;
            }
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
                if line.contains("_voice_mem") {
                    self.playing.store(line.starts_with("\\send"), SeqCst);
                }
                match line.as_str() {
                    "f" => "14290000\n",
                    "m" => "USB\n2400\n",
                    "t" if self.playing.load(SeqCst) => "1\n",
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
            s.cat_broker_ptt = true;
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

/// `act` by the operator's hand as the next question is out, and that pass of the loop, in which the
/// stop cuts the question short.
fn cut_a_question(s: &mut Scene, act: impl FnOnce(&mut Engine) + Send + 'static) {
    s.radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    let (radio, engine) = (Arc::clone(&s.radio), Arc::clone(&s.engine));
    let asked = move || radio.log.lock().unwrap().len();
    let (before, drops) = (asked(), s.rig.connection_drops());
    let hand = std::thread::spawn(move || {
        while asked() == before {
            std::thread::sleep(Duration::from_millis(2));
        }
        act(&mut engine.lock().unwrap());
    });
    while !hand.is_finished() {
        s.step();
    }
    hand.join().unwrap();
    assert!(
        s.rig.connection_drops() > drops,
        "premise: a question was cut"
    );
}

/// ⛔ EVERY STOP COMMAND IS SENT, OR STAYS PENDING UNTIL IT IS. The radio plays a voice memory of its
/// own, which no unkey ends, and one answer comes late just as the operator presses Stop TX, or as
/// the logger that started it unkeys and stops it. The stop of the memory was kept from the radio
/// with the questions, and forgotten: the radio played on to the memory's end.
#[test]
fn a_voice_memory_of_the_radio_is_stopped_also_after_a_question_cut_short() {
    fn stop_tx(e: &mut Engine) {
        e.halt_tx();
    }
    fn logger(e: &mut Engine) {
        e.broker_ptt(false);
        e.request_voice_mem_stop();
    }
    for (who, act) in [
        ("Stop TX", stop_tx as fn(&mut Engine)),
        ("the logger", logger),
    ] {
        let mut s = Scene::new(false, Key::Cat, Over::Ptt);
        assert!(s.engine.lock().unwrap().request_voice_mem(1), "premise");
        s.run(3_000, |s| s.state.rig_keyed);
        assert!(s.state.rig_keyed, "premise: it plays, and Nexus sees it");
        cut_a_question(&mut s, act);
        s.run(6_000, |s| !s.radio.playing.load(SeqCst));
        assert!(!s.radio.playing.load(SeqCst), "{who}: it plays on");
    }
}

/// ⛔ …AND AT A SWITCH OF RADIOS, the last stop the radio being left ever gets from Nexus.
#[test]
fn a_voice_memory_is_stopped_on_a_radio_being_left_after_a_question_cut_short() {
    let (radio, addr) = Radio::serve();
    let (other, other_addr) = Radio::serve();
    let port = |a: &str| a.rsplit(':').next().unwrap().parse().unwrap();
    let (engine, pool, mut rig, mut state, to) = w0_scene(
        (&addr, port(&addr)),
        (&other_addr, port(&other_addr)),
        false,
    );
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.cat_broker_ptt = true;
        e.apply_settings(s);
        e.set_tx_enabled(true);
    }
    let (mut active, mut backend) = (0, MockBackend::new());
    let mut tick = |state: &mut RadioLoop, rig: &mut Rig| {
        let now = now_unix_ms();
        loop_tick(&engine, &pool, rig, state, &mut active, &mut backend, now);
        std::thread::sleep(Duration::from_millis(20));
    };
    let wait = Instant::now() + Duration::from_secs(5);
    let mut asked = false;
    while !state.rig_keyed && Instant::now() < wait {
        tick(&mut state, &mut rig);
        asked = asked || engine.lock().unwrap().request_voice_mem(1);
    }
    assert!(state.rig_keyed, "premise: it plays, and Nexus sees it");
    radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    let before = radio.log.lock().unwrap().len();
    let drops = rig.connection_drops();
    let (hand, at) = (Arc::clone(&engine), Arc::clone(&radio));
    let hand = std::thread::spawn(move || {
        while at.log.lock().unwrap().len() == before {
            std::thread::sleep(Duration::from_millis(2));
        }
        hand.lock().unwrap().set_active_radio(to);
    });
    while !hand.is_finished() {
        tick(&mut state, &mut rig);
    }
    hand.join().unwrap();
    assert!(
        rig.connection_drops() > drops,
        "premise: a question was cut"
    );
    let wait = Instant::now() + Duration::from_secs(6);
    while radio.playing.load(SeqCst) && Instant::now() < wait {
        tick(&mut state, &mut rig);
    }
    assert!(!radio.playing.load(SeqCst), "it plays on");
    for r in [radio, other] {
        r.over.store(true, SeqCst);
    }
}

/// A LEVEL THE STOP KEPT FROM THE RADIO IS SENT AFTER IT. Every one the operator moved as the over
/// ended (the power waits for that end) went into the pass of the cut question, was taken for refused
/// by the radio, and never sent again: the radio kept its old power.
#[test]
fn a_level_moved_as_an_over_ends_reaches_a_slow_radio() {
    let mut s = Scene::new(false, Key::Cat, Over::Ptt);
    s.start(Over::Ptt);
    cut_a_question(&mut s, |e| {
        e.observe_rig_db_steps(Some(vec![12]), Some(vec![10]));
        e.set_rf_power(0.21);
        e.set_mic_gain(0.22);
        e.set_af_gain(0.23);
        e.set_rf_gain(0.24);
        e.set_squelch(0.25);
        e.set_monitor_gain(0.26);
        assert!(e.set_att_db(12) && e.set_preamp_db(10));
        e.set_comp_level(0.27);
        e.set_notch_freq_hz(1_234.0);
        e.set_nr_level(0.28);
        e.set_agc("slow");
        e.set_ptt(false);
    });
    let want = [
        "RFPOWER 0.210",
        "MICGAIN 0.220",
        "AF 0.230",
        "RF 0.240",
        "SQL 0.250",
        "MONITOR_GAIN 0.260",
        "ATT 12",
        "PREAMP 10",
        "COMP 0.270",
        "NOTCHF 1234",
        "NR 0.280",
        "AGC 3",
    ];
    let missing = |s: &Scene| {
        let log = s.radio.log.lock().unwrap();
        let sent = |w: &&str| log.iter().any(|(_, l)| l == &format!("L {w}"));
        want.into_iter().filter(|w| !sent(w)).collect::<Vec<_>>()
    };
    let mut said = String::new();
    s.run(15_000, |s| {
        let word = s.engine.lock().unwrap().snapshot().radio.cat_detail.clone();
        if word.contains("couldn't") {
            said = word;
        }
        missing(s).is_empty()
    });
    assert_eq!(missing(&s), Vec::<&str>::new(), "never sent");
    assert_eq!(said, "", "a write the stop cut is no refusal");
}

/// …AND A PICTURE WAITS FOR ITS LIMIT THAT WAS KEPT BACK SO. Sent together with a press of the
/// microphone key, it stands behind that over; the limit went into the pass of the cut question, was
/// taken for sent, and the picture went out at 90 %.
#[test]
fn a_picture_behind_an_over_let_go_on_a_slow_radio_goes_out_at_its_limit() {
    let mut s = Scene::new(false, Key::Cat, Over::Ptt);
    {
        let mut e = s.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.max_power_digital = Some(0.5);
        e.apply_settings(set);
        e.set_rf_power(0.9);
    }
    s.run(2_500, |_| false);
    let mark = s.radio.log.lock().unwrap().len();
    {
        let mut e = s.engine.lock().unwrap();
        e.sstv_send(vec![0.1; 24_000], "Robot 36".into()).unwrap();
        e.set_ptt(true);
    }
    s.run(400, |_| false);
    assert!(s.rig.keyed && s.engine.lock().unwrap().sstv_sending());
    cut_a_question(&mut s, |e| e.set_ptt(false));
    let keyed_at = |s: &Scene| {
        let log = s.radio.log.lock().unwrap();
        let (mut on, mut keys) = ("0.900".to_string(), Vec::new());
        for (_, line) in &log[mark..] {
            if let Some(power) = line.strip_prefix("L RFPOWER ") {
                on = power.into();
            } else if line == "T 1" {
                keys.push(on.clone());
            }
        }
        keys
    };
    s.run(9_000, |s| keyed_at(s).len() > 1);
    assert_eq!(keyed_at(&s), ["0.900", "0.500"], "the voice, the picture");
}

/// …and one the stop did not wait for, sent and not yet answered, is not taken for refused either: it
/// goes again, and so does the old value when the operator moves back to it.
#[test]
fn a_level_on_its_way_as_the_stop_comes_is_no_refusal() {
    let mut s = Scene::new(false, Key::Cat, Over::Ptt);
    s.engine.lock().unwrap().set_af_gain(0.8);
    s.start(Over::Ptt);
    let count = |radio: &Radio, what: &str| {
        let log = radio.log.lock().unwrap();
        log.iter().filter(|(_, l)| l == what).count()
    };
    assert_eq!(count(&s.radio, "L AF 0.800"), 1, "premise");
    s.radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    s.engine.lock().unwrap().set_af_gain(0.2);
    let (engine, radio) = (Arc::clone(&s.engine), Arc::clone(&s.radio));
    let hand = std::thread::spawn(move || {
        while !radio
            .log
            .lock()
            .unwrap()
            .iter()
            .any(|(_, l)| l == "L AF 0.200")
        {
            std::thread::sleep(Duration::from_millis(2));
        }
        engine.lock().unwrap().set_ptt(false);
    });
    s.run(8_000, |s| s.state.last_af_gain == Some(0.2));
    hand.join().unwrap();
    assert_eq!(s.state.last_af_gain, Some(0.2), "taken for refused");
    assert_eq!(s.state.af_gain_giveup, None);
    s.engine.lock().unwrap().set_af_gain(0.8);
    s.run(4_000, |s| count(&s.radio, "L AF 0.800") == 2);
    assert_eq!(count(&s.radio, "L AF 0.800"), 2, "the way back");
}

/// A radio slow at every answer is not gone: a new connection costs one slow answer more before
/// rigctld takes the unkey (it asks the radio its frequency first), so the unkey goes out behind the
/// question on the connection there is, and no later answer is taken for another's.
#[test]
fn a_radio_slow_at_every_answer_keeps_its_connection_through_a_stop() {
    let engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
    let stop = engine.stop_tx_handle();
    rig.set_stop_tx(stop.clone());
    rig.ptt(true).unwrap();
    radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    assert_eq!(rig.read_freq().ok(), Some(14_290_000), "premise: only slow");
    let drops = rig.connection_drops();
    stop.press();
    assert!(rig.read_freq().is_err(), "premise: cut short");
    rig.ptt(false).unwrap();
    assert!(!rig.keyed);
    assert_eq!(rig.connection_drops(), drops, "a new connection");
    let mut acted = engine;
    acted.halt_tx();
    rig.begin_pass(true);
    rig.stops_carried_out();
    assert_eq!(rig.read_ptt(), Some(false), "another line's answer");
    assert_eq!(rig.read_freq().ok(), Some(14_290_000));
    // A question of two lines is not owed: only answers of one line can be counted.
    rig.begin_pass(true);
    stop.press();
    assert!(rig.read_mode().is_none(), "premise: cut short");
    rig.ptt(false).expect("another line's answer");
    radio.over.store(true, SeqCst);
}

/// ⛔ …AND A CONNECTION SO KEPT HOLDS NO SECOND UNKEY. It may be dead (the network changed under it)
/// where a new one is not: an unkey not answered on it gives it up.
#[test]
fn an_unkey_unanswered_behind_a_cut_question_opens_a_new_connection() {
    let engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
    rig.set_stop_tx(engine.stop_tx_handle());
    rig.ptt(true).unwrap();
    radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    rig.read_freq().unwrap();
    let made = radio.streams.lock().unwrap().len();
    radio.dead.store(made, SeqCst);
    engine.stop_tx_handle().press();
    assert!(rig.read_freq().is_err(), "premise: cut short");
    assert!(rig.ptt(false).is_err(), "premise: nobody there");
    assert!(rig.keyed, "taken for unkeyed on no answer");
    rig.ptt(false)
        .expect("the next unkey went to the dead connection");
    assert!(!rig.keyed);
    radio.over.store(true, SeqCst);
}

/// ⛔ …BUT NEVER A KEY: one not answered in time behind such a question may still be carried out, so
/// its release follows it on the same connection, as behind any late key.
#[test]
fn a_late_key_behind_a_cut_question_keeps_its_connection() {
    let mut engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Cat);
    let stop = engine.stop_tx_handle();
    rig.set_stop_tx(stop.clone());
    rig.begin_pass(true);
    radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    rig.read_freq().unwrap();
    stop.press();
    assert!(rig.read_freq().is_err(), "premise: cut short");
    engine.halt_tx();
    rig.begin_pass(true);
    rig.stops_carried_out();
    stop.note();
    radio.gone.store(Gone::Silent as u8, SeqCst);
    let drops = rig.connection_drops();
    assert!(rig.ptt(true).is_err() && rig.keyed, "premise: a late key");
    assert!(rig.ptt(false).is_err(), "premise: nobody answers");
    assert_eq!(rig.connection_drops(), drops, "the release overtakes it");
    radio.over.store(true, SeqCst);
}

/// …nor on a link whose daemon sends an unanswered unkey again by itself (Nexus's own on wfview's
/// port): nothing at all is asked there while an answer is owed, and each question not asked would
/// count as a CAT miss.
#[test]
fn a_link_that_repeats_its_unkeys_is_asked_again_right_after_a_stop() {
    let mut engine = Engine::new("W9XYZ", "EN37", 0);
    let (radio, addr) = Radio::serve();
    let mut rig = Rig::with_control(Some(addr), PttMode::Vox);
    rig.set_unkey_retried(true);
    let stop = engine.stop_tx_handle();
    rig.set_stop_tx(stop.clone());
    rig.begin_pass(true);
    radio.gone.store(Gone::OnlySlow as u8, SeqCst);
    rig.read_freq().unwrap();
    stop.press();
    assert!(rig.read_freq().is_err(), "premise: cut short");
    engine.halt_tx();
    rig.begin_pass(false);
    rig.stops_carried_out();
    assert_eq!(rig.read_freq().ok(), Some(14_290_000), "not asked");
    radio.over.store(true, SeqCst);
}

/// ⛔ …AND A QUESTION NEVER ANSWERED THERE DOES NOT KEEP CAT FROM THE RADIO. Keyed by RTS or DTR no
/// unkey follows on that connection to give it up, and every question after waited behind the lost
/// one: no CAT for half a minute after the operator let go of PTT.
#[test]
fn a_cut_question_never_answered_under_a_keying_line_gives_its_connection_up() {
    crate::control_line::fake_ports::install(LINE);
    for line in [crate::rig::SerialLine::Rts, crate::rig::SerialLine::Dtr] {
        let mut engine = Engine::new("W9XYZ", "EN37", 0);
        let (radio, addr) = Radio::serve();
        let mode = PttMode::Serial {
            port: LINE.into(),
            line,
        };
        let mut rig = Rig::with_control(Some(addr), mode);
        rig.set_stop_tx(engine.stop_tx_handle());
        rig.ptt(true).unwrap();
        radio.gone.store(Gone::OnlySlow as u8, SeqCst);
        rig.read_freq().unwrap();
        let made = radio.streams.lock().unwrap().len();
        radio.dead.store(made, SeqCst);
        engine.stop_tx_handle().press();
        let drops = rig.connection_drops();
        assert!(rig.read_freq().is_err(), "premise: cut short");
        assert_eq!(rig.connection_drops(), drops, "premise: kept");
        rig.ptt(false).unwrap();
        assert!(!rig.keyed, "premise: the line is down");
        engine.halt_tx();
        rig.begin_pass(false);
        rig.stops_carried_out();
        assert!(rig.read_freq().is_err(), "premise: waits for the lost one");
        assert_eq!(
            rig.read_freq().ok(),
            Some(14_290_000),
            "still behind the question nobody answers"
        );
        radio.over.store(true, SeqCst);
    }
}
