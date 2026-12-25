//! ⛔ AFTER B IS PRESSED IN NEXUS, NOTHING KEYS UNTIL THE RADIO SAYS IT TRANSMITS ON B.
//!
//! Hamlib's FT-991 driver answers the select with "OK" and sends the radio nothing; asked which VFO
//! is in use it repeats the press, and it reads the dial of the VFO it was told. So the radio
//! stayed on VFO A, 7.200, while Nexus judged VFO B, 146.550, and let a Technician key. Each test
//! runs the real loop against a rigctld that keeps what the radio does apart from what its driver
//! says.

use super::*;
use std::io::{BufRead, BufReader, Write};

const A: u64 = 7_200_000;
const B: u64 = 146_550_000;

/// The answer to `v`.
#[derive(Clone, Copy, PartialEq)]
enum Says {
    /// Read from the radio.
    Radio,
    /// The driver's note of the last press.
    Note,
    /// The radio cannot be asked (`Can get VFO: N`).
    Nothing,
    /// The name of a receiver, read from the radio.
    Receiver,
}

/// What becomes of `V`.
#[derive(Clone, Copy, PartialEq)]
enum Press {
    Taken,
    /// "OK", and nothing is sent.
    Swallowed,
    Refused,
    /// The radio takes it, and the answer is lost.
    Unanswered,
}

#[derive(Clone)]
struct Radio {
    model: Option<u32>,
    says: Says,
    press: Press,
    split: bool,
    a: u64,
    b: u64,
    /// The VFO the radio is on, and the one its driver was told.
    on_b: bool,
    told_b: bool,
    tick: usize,
    log: Vec<(usize, String)>,
    /// How many of the next `v` or `s` get no answer from the radio.
    mute: Option<(&'static str, usize)>,
    /// Hamlib's cache: for 500 ms after a `V`, `v` answers with that select, not from the radio.
    cached_until: usize,
    /// The receive range the radio declared, if any.
    covers: Option<(u64, u64)>,
    /// The select takes half a second, and the cache begins behind it.
    slow: bool,
}

impl Radio {
    fn new(model: u32, says: Says, press: Press) -> Self {
        Radio {
            model: Some(model),
            says,
            press,
            split: false,
            a: A,
            b: B,
            on_b: false,
            told_b: false,
            tick: 0,
            log: Vec::new(),
            mute: None,
            cached_until: 0,
            covers: None,
            slow: false,
        }
    }

    /// The Yaesu FT-991 behind Hamlib.
    fn ft991() -> Self {
        Self::new(1035, Says::Note, Press::Swallowed)
    }

    /// A Yaesu FTDX10 behind Hamlib: the press is sent, and `v` and `s` are read from the radio.
    fn ftdx10() -> Self {
        Self::new(1042, Says::Radio, Press::Taken)
    }

    fn answer(&mut self, line: &str) -> String {
        self.log.push((self.tick, line.to_string()));
        if let Some((_, left)) = self.mute.as_mut().filter(|(l, n)| *l == line && *n > 0) {
            *left -= 1;
            return "RPRT -5\n".into();
        }
        let by_driver = if self.says == Says::Note || self.tick < self.cached_until {
            self.told_b
        } else {
            self.on_b
        };
        match line {
            "\\dump_caps" => format!(
                "{}Can get VFO:\t{}\nTargetable features: FREQ\nCan get Split VFO:\tY\n\
                 Can get Split Freq:\tY\n",
                self.model
                    .map(|m| format!("Caps dump for model: {m}\n"))
                    .unwrap_or_default(),
                if self.says == Says::Nothing { 'N' } else { 'Y' }
            ),
            "V VFOA" | "V VFOB" => {
                let b = line.ends_with('B');
                if self.press == Press::Refused {
                    return "RPRT -11\n".into();
                }
                self.told_b = b;
                self.cached_until = self.tick + 25;
                if self.slow {
                    std::thread::sleep(Duration::from_millis(500));
                    self.cached_until += 25;
                }
                if self.press != Press::Swallowed {
                    self.on_b = b;
                }
                if self.press == Press::Unanswered && b {
                    return "RPRT -5\n".into();
                }
                "RPRT 0\n".into()
            }
            "v" if self.says == Says::Receiver => {
                format!("{}\n", if self.on_b { "Sub" } else { "Main" })
            }
            "v" => format!("VFO{}\n", if by_driver { 'B' } else { 'A' }),
            "f" => format!("{}\n", if by_driver { self.b } else { self.a }),
            "m" => "FM\n16000\n".into(),
            "t" => "0\n".into(),
            "s" => format!(
                "{}\nVFO{}\n",
                u8::from(self.split),
                if by_driver { 'B' } else { 'A' }
            ),
            _ => "RPRT 0\n".into(),
        }
    }

    /// The dial the radio would transmit on.
    fn transmits_on(&self) -> u64 {
        if self.on_b != self.split {
            self.b
        } else {
            self.a
        }
    }
}

fn rigctld(radio: Arc<Mutex<Radio>>) -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let radio = Arc::clone(&radio);
            std::thread::spawn(move || {
                for line in BufReader::new(stream.try_clone().unwrap()).lines() {
                    let Ok(line) = line else { return };
                    let reply = radio.lock().unwrap().answer(&line);
                    if stream.write_all(reply.as_bytes()).is_err() {
                        return;
                    }
                }
            });
        }
    });
    addr
}

/// When the press under test comes: 6 s in, with everything about the radio read.
const PRESS: usize = 300;
/// Ticks of 20 ms in a run: 20 s.
const RUN: usize = 1_000;

type Act = Box<dyn FnMut(usize, &mut Engine, &mut Radio) + Send>;

struct Ran {
    /// Could Nexus key, at each tick?
    allowed: Vec<bool>,
    /// Was that with the radio on a dial a Technician may not use?
    unlawful: Vec<usize>,
    engine: Arc<Mutex<Engine>>,
    radio: Radio,
}

impl Ran {
    fn sent(&self, line: &str) -> Vec<usize> {
        self.radio
            .log
            .iter()
            .filter(|(_, l)| l == line)
            .map(|(tick, _)| *tick)
            .collect()
    }

    fn snapshot(&self) -> tempo_app::dto::AppSnapshot {
        self.engine.lock().unwrap().snapshot()
    }
}

/// A Technician on Phone FM, `act` run ahead of every tick.
fn run(radio: Radio, follow: bool, mut act: Act) -> Ran {
    let engine = engine_on(radio.model.unwrap_or(2));
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.split_detect_enabled = follow;
        e.apply_settings(s);
        e.set_license_class("technician");
        e.set_operating_mode("phone", false);
        let band = if radio.a > 100_000_000 { "2m" } else { "40m" };
        e.set_frequency(radio.a as f64 / 1e6, band, "FM");
        e.set_tx_enabled(true);
    }
    let radio = Arc::new(Mutex::new(radio));
    let addr = rigctld(Arc::clone(&radio));
    let seen = Arc::new(Mutex::new((Vec::new(), Vec::new())));
    let (e2, r2, s2) = (Arc::clone(&engine), Arc::clone(&radio), Arc::clone(&seen));
    let mut tick = 0;
    ticks_20ms(&engine, Rig::rigctld(&addr), None, RUN, move |s| {
        s.cat_ok = Some(true);
        let (mut e, mut r) = (e2.lock().unwrap(), r2.lock().unwrap());
        r.tick = tick;
        if let Some(range) = r.covers {
            s.rx_ranges = Some(vec![range]);
        }
        act(tick, &mut e, &mut r);
        let mut seen = s2.lock().unwrap();
        let allowed = e.tx_allowed();
        seen.0.push(allowed);
        if allowed && r.transmits_on() < 100_000_000 {
            seen.1.push(tick);
        }
        tick += 1;
    });
    let radio = radio.lock().unwrap().clone();
    let (allowed, unlawful) = seen.lock().unwrap().clone();
    Ran {
        allowed,
        unlawful,
        engine,
        radio,
    }
}

fn at(press: usize, what: fn(&mut Engine)) -> Act {
    Box::new(move |tick, e, _| {
        if tick == press {
            what(e)
        }
    })
}

fn press_b(e: &mut Engine) {
    e.request_vfo(true);
}

/// ⛔ The report: A 7.200, B 146.550, a Technician, B pressed. The radio is on A, so nothing keys,
/// whatever "Follow the radio's split" says, by the button and by the swap key.
#[test]
fn b_pressed_on_a_radio_that_never_gets_the_press_keys_nothing() {
    for follow in [false, true] {
        for press in [press_b as fn(&mut Engine), |e| e.request_swap_vfo()] {
            let ran = run(Radio::ft991(), follow, at(PRESS, press));
            assert!(!ran.sent("V VFOB").is_empty(), "scene: the press went out");
            assert!(!ran.radio.on_b, "scene: the radio is on A");
            assert_eq!(ran.unlawful, Vec::<usize>::new(), "follow {follow}");
            let shown = ran.snapshot().radio;
            assert_eq!(shown.active_vfo, "B", "scene: Nexus was told B");
            assert!(shown.tx_vfo_b_unconfirmed, "and the lock says why");
            assert!(!shown.tx_locked_on_memory && shown.tx_other_dial.is_none());
        }
    }
}

/// CONTROL, and the time it takes: a radio that takes the press and says so keys on B. Locked from
/// the press itself, so a PTT at once is refused, until the radio was asked more than half a second
/// after the select, for Hamlib answers from its own note until then. Pressed at every point of the
/// poll.
#[test]
fn a_radio_that_says_it_is_on_b_keys_there_within_two_seconds() {
    let mut took = Vec::new();
    for (follow, press) in (0..10).map(|n| (n % 2 == 0, PRESS + n * 4)) {
        let act: Act = Box::new(move |tick, e, _| {
            if tick == press {
                e.request_vfo(true);
                e.set_ptt(true);
                assert!(!e.manual_ptt(), "a PTT at once is refused");
            }
        });
        let ran = run(Radio::ftdx10(), follow, act);
        assert_eq!(ran.unlawful, Vec::<usize>::new());
        let open = ran.allowed.iter().position(|a| *a).expect("B is confirmed");
        let sent = ran.sent("V VFOB")[0];
        took.push(((open - press) * 20, (open - sent) * 20));
        assert!(ran.allowed[open..].iter().all(|a| *a), "and it stays open");
        assert!(!ran.snapshot().radio.tx_vfo_b_unconfirmed);
    }
    eprintln!("ms locked (after the press, after the select): {took:?}");
    assert!(took.iter().all(|(_, select)| *select >= 600), "{took:?}");
    assert!(took.iter().all(|(press, _)| *press <= 2_000), "{took:?}");
}

/// An answer lost on the way is asked for again at the next poll, not three seconds later.
#[test]
fn a_lost_answer_is_asked_for_again_at_once() {
    // At four points of the slow cadence, so that it cannot come to help each time.
    for (question, press) in ["v", "s"]
        .into_iter()
        .flat_map(|q| (0..4).map(move |n| (q, PRESS + n * 38)))
    {
        let ran = run(
            Radio::ftdx10(),
            false,
            Box::new(move |tick, e, r| {
                if tick == press {
                    e.request_vfo(true);
                    r.mute = Some((question, 1));
                }
            }),
        );
        assert_eq!(ran.radio.mute, Some((question, 0)), "scene: one was lost");
        let open = ran.allowed.iter().position(|a| *a).expect("B is confirmed");
        assert!((open - press) * 20 <= 2_800, "{question}: {}", open - press);
    }
}

/// ⛔ Said to be on B, with a dial Nexus does not take over (outside the range the radio declared):
/// what is shown and judged is still A's, so the word opens nothing.
#[test]
fn b_is_not_confirmed_while_its_dial_is_not_the_one_judged() {
    let mut radio = Radio::ftdx10();
    (radio.a, radio.b) = (146_520_000, 7_200_000);
    radio.covers = Some((144_000_000, 148_000_000));
    let ran = run(radio, false, at(PRESS, press_b));
    assert!(ran.radio.on_b && ran.allowed[PRESS - 1], "scene");
    assert!(
        (ran.snapshot().radio.dial_mhz - 146.52).abs() < 1e-9,
        "scene"
    );
    assert_eq!(ran.unlawful, Vec::<usize>::new());
}

/// ⛔ Not from Hamlib's cache: it says B for half a second after ANY select, and behind a slow select
/// that reaches past the next poll.
#[test]
fn the_note_hamlib_keeps_for_half_a_second_is_no_answer() {
    let mut radio = Radio::new(1042, Says::Radio, Press::Swallowed);
    radio.slow = true;
    let ran = run(radio, false, at(PRESS, press_b));
    assert_eq!(ran.unlawful, Vec::<usize>::new());
    assert!(ran.snapshot().radio.tx_vfo_b_unconfirmed);
}

/// Both dials legal: the press locks all the same, for which one transmits is not known.
#[test]
fn the_press_locks_with_both_dials_inside_the_licence() {
    let mut radio = Radio::ft991();
    radio.a = 146_520_000;
    let ran = run(radio, false, at(PRESS, press_b));
    assert!(ran.allowed[PRESS - 1], "control: A was open");
    assert!(ran.allowed[PRESS..].iter().all(|a| !a), "locked for good");
}

/// ⛔ No word but the radio's own opens it: a driver's note, a radio that cannot be asked, one
/// Nexus does not know to answer for itself, one that says A, one that refused the select.
#[test]
fn nothing_but_the_radio_s_own_word_opens_it() {
    let mut unnamed = Radio::ftdx10();
    unnamed.model = None;
    for (what, radio) in [
        ("K3, a note", Radio::new(2029, Says::Note, Press::Swallowed)),
        (
            "FT-1000MP, a note",
            Radio::new(1024, Says::Note, Press::Swallowed),
        ),
        (
            "FT-1000, sent but a note",
            Radio::new(1002, Says::Note, Press::Taken),
        ),
        (
            "IC-7300, not asked",
            Radio::new(3073, Says::Nothing, Press::Taken),
        ),
        ("no model named", unnamed),
        (
            "K4, says A",
            Radio::new(2047, Says::Radio, Press::Swallowed),
        ),
        (
            "FTDX10, says A",
            Radio::new(1042, Says::Radio, Press::Swallowed),
        ),
        (
            "FT-891, refused",
            Radio::new(1036, Says::Nothing, Press::Refused),
        ),
    ] {
        let mut radio = radio;
        radio.a = 146_520_000;
        let ran = run(radio, false, at(PRESS, press_b));
        assert!(ran.allowed[PRESS - 1], "{what}: control, A was open");
        assert!(ran.allowed[PRESS..].iter().all(|a| !a), "{what}: opened");
    }
}

/// A opens it again, on every one of them, and never on B's dial.
#[test]
fn a_opens_it_again_once_the_radio_is_back_on_a() {
    for press in [
        Press::Swallowed,
        Press::Taken,
        Press::Refused,
        Press::Unanswered,
    ] {
        let mut radio = Radio::new(1035, Says::Note, press);
        radio.a = 146_520_000;
        radio.b = 147_000_000;
        let ran = run(
            radio,
            false,
            Box::new(|tick, e, _| match tick {
                PRESS => e.request_vfo(true),
                600 => e.request_vfo(false),
                _ => {}
            }),
        );
        assert!(ran.allowed[PRESS..600].iter().all(|a| !a), "scene");
        let open = 600
            + ran.allowed[600..]
                .iter()
                .position(|a| *a)
                .expect("A opens it");
        assert!((open - 600) * 20 <= 2_000, "{} ms", (open - 600) * 20);
        if press != Press::Refused {
            assert!(open >= ran.sent("V VFOA")[0], "open before A was sent");
        }
        assert!((ran.snapshot().radio.dial_mhz - 146.52).abs() < 1e-9);
    }
    // A 7.200: not for one tick on B's dial, though the last dial read was B's.
    let ran = run(
        Radio::ft991(),
        false,
        Box::new(|tick, e, _| match tick {
            PRESS => e.request_vfo(true),
            600 => e.request_vfo(false),
            _ => {}
        }),
    );
    assert_eq!(ran.unlawful, Vec::<usize>::new());
    assert_eq!(ran.snapshot().radio.active_vfo, "A");
}

/// Split on: the radio receives on B and transmits on the other VFO, so it does not transmit on B.
/// With the split off at the radio it does, and it says so.
#[test]
fn b_under_the_radio_s_split_waits_for_the_split_to_end() {
    let mut radio = Radio::ftdx10();
    radio.split = true;
    radio.b = B;
    let ran = run(
        radio,
        false,
        Box::new(|tick, e, r| {
            if tick == PRESS {
                e.request_vfo(true);
            }
            if tick == 600 {
                r.split = false;
            }
        }),
    );
    assert_eq!(ran.unlawful, Vec::<usize>::new());
    assert!(ran.allowed[PRESS..600].iter().all(|a| !a));
    assert!(ran.allowed[RUN - 1], "split off and on B: confirmed");
}

/// A radio that names its receiver is judged on every dial it may transmit on, as before.
#[test]
fn a_radio_that_names_its_receiver_keeps_that_rule() {
    let mut radio = Radio::new(1040, Says::Receiver, Press::Taken);
    radio.a = 146_520_000;
    let ran = run(radio, false, at(PRESS, press_b));
    assert!(!ran.allowed[PRESS], "locked at the press");
    assert_eq!(ran.snapshot().radio.receiver.as_deref(), Some("sub"));
    let on_main = Radio {
        a: 146_520_000,
        ..Radio::new(1040, Says::Receiver, Press::Swallowed)
    };
    let ran = run(on_main, false, at(PRESS, press_b));
    assert!(!ran.allowed[PRESS], "locked at the press");
    assert!(ran.allowed[RUN - 1], "on Main, judged by the receiver rule");
}

/// ⛔ An over in flight is not cut by the press and nothing more is asked of the radio while it
/// lasts: the select waits for its end, as ever, and only then is TX locked. Stop TX ends it.
#[test]
fn an_over_in_flight_goes_on_and_the_lock_begins_behind_it() {
    for stop in [false, true] {
        let mut radio = Radio::ft991();
        radio.a = 146_520_000;
        let held = Arc::new(Mutex::new(Vec::new()));
        let h = Arc::clone(&held);
        let ran = run(
            radio,
            false,
            Box::new(move |tick, e, _| {
                match tick {
                    200 => e.set_ptt(true),
                    PRESS => e.request_vfo(true),
                    500 if stop => e.halt_tx(),
                    500 => e.set_ptt(false),
                    _ => {}
                }
                h.lock().unwrap().push(e.manual_ptt());
            }),
        );
        let held = held.lock().unwrap().clone();
        assert!(held[200..500].iter().all(|k| *k), "the over goes on");
        assert!(!held[500], "and ends when it is ended");
        for ask in ["V VFOB", "v", "s"] {
            let during = ran.sent(ask).into_iter().filter(|t| (205..500).contains(t));
            assert_eq!(during.count(), 0, "{ask} during the over");
        }
        assert!(ran.sent("V VFOB")[0] >= 500, "the select waited");
        assert!(ran.allowed[505..].iter().all(|a| !a), "locked behind it");
    }
}
