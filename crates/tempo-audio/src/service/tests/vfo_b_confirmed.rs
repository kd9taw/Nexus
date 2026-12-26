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
    /// Satellite mode at the radio, and as Hamlib last read it: while Hamlib has it on, `V VFOB`
    /// answers "OK" and nothing is sent.
    satmode: bool,
    satmode_known: bool,
    /// Keyed at the radio itself.
    keyed: bool,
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
            satmode: false,
            satmode_known: false,
            keyed: false,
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

    /// An Icom behind Hamlib: it cannot be asked for its VFO, and answers the select itself.
    fn icom(model: u32) -> Self {
        Self::new(model, Says::Nothing, Press::Taken)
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
                if self.press != Press::Swallowed && !self.satmode_known {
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
            "t" => format!("{}\n", u8::from(self.keyed)),
            "u SATMODE" => {
                self.satmode_known = self.satmode;
                format!("{}\n", u8::from(self.satmode))
            }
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
    let refused = |model| Radio::new(model, Says::Nothing, Press::Refused);
    let unanswered = |model| Radio::new(model, Says::Nothing, Press::Unanswered);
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
        ("IC-7300, refused", refused(3073)),
        ("IC-705, no answer", unanswered(3085)),
        // Their split cannot be read, so "split off" is not theirs to say.
        ("IC-7000", Radio::icom(3060)),
        ("IC-7200", Radio::icom(3061)),
        ("IC-706MKIIG", Radio::icom(3011)),
        ("IC-718", Radio::icom(3013)),
        ("IC-910", Radio::icom(3044)),
        ("Xiegu X108G", Radio::icom(3076)),
        ("Xiegu X6100", Radio::icom(3087)),
        ("Xiegu G90", Radio::icom(3088)),
        ("Xiegu X5105", Radio::icom(3089)),
        ("Xiegu X6200", Radio::icom(3091)),
        ("FT-857", Radio::icom(1022)),
        ("TS-950SDX, no split read", Radio::icom(2013)),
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

/// Nor is a radio keyed at its own microphone asked: from when Nexus reads that key until it reads
/// its end, no `v` and no `s`. Then it is asked, and B opens.
#[test]
fn a_radio_keyed_at_its_own_microphone_is_not_asked() {
    const UP: usize = PRESS + 300;
    // Keyed before the question is due, and with it asked in vain already.
    for down in [PRESS + 5, PRESS + 60] {
        let ran = run(
            Radio::ftdx10(),
            false,
            Box::new(move |tick, e, r| {
                if tick == PRESS {
                    press_b(e);
                    r.mute = Some(("s", if down > PRESS + 30 { 1_000 } else { 0 }));
                }
                r.keyed = (down..UP).contains(&tick);
                if tick == UP {
                    r.mute = None;
                }
            }),
        );
        let known = *ran.sent("t").iter().find(|t| **t >= down).expect("read");
        for ask in ["v", "s"] {
            let asked = ran.sent(ask);
            if down > PRESS + 30 {
                let before = asked.iter().any(|t| (PRESS..down).contains(t));
                assert!(before, "{ask}: control, it was being asked");
            }
            let during: Vec<_> = asked
                .into_iter()
                .filter(|t| (known + 1..UP).contains(t))
                .collect();
            assert_eq!(during, Vec::<usize>::new(), "{ask}, keyed from {down}");
        }
        assert!(ran.allowed[PRESS..UP].iter().all(|a| !a), "from {down}");
        assert!(ran.allowed[RUN - 1], "asked behind the over, from {down}");
    }
}

/// …nor one whose key Nexus only infers, from a dial that jumped to the transmit frequency: its poll
/// goes on, for the dial read is what ends that inference, but asks neither `v` nor `s`.
#[test]
fn a_radio_that_seems_keyed_is_not_asked() {
    for keyed in [false, true] {
        let radio = Arc::new(Mutex::new(Radio {
            on_b: true,
            told_b: true,
            ..Radio::ftdx10()
        }));
        let mut rig = Rig::rigctld(&rigctld(Arc::clone(&radio)));
        let engine = engine_on(1042);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(146.55, "2m", "FM");
            e.request_vfo(true);
            assert_eq!(e.take_vfo_apply(), Some(true), "scene");
        }
        let mut s = loop_state_for(&engine);
        s.vfo_confirm.caps_read(rig.read_caps().as_ref());
        s.vfo_select_written(&engine, true, &Ok(()), 0.0);
        let dial = engine.lock().unwrap().settings().dial_hz();
        s.vfo_dial_read(&mut engine.lock().unwrap(), dial);
        s.split_inferred_keyed = keyed;
        s.owe_vfo_question(1_000.0);
        let asks = s.read_turns.take_owed(HeavyRead::Vfo, true);
        assert_eq!(asks, !keyed, "`v`, keyed {keyed}");
        s.vfo_answered(&engine, &mut rig, Some(VfoAnswer::Vfo(true)), 1_000.0);
        let asked = radio.lock().unwrap().log.iter().any(|(_, l)| l == "s");
        assert_eq!(asked, !keyed, "`s`, keyed {keyed}");
        assert_eq!(engine.lock().unwrap().tx_allowed(), !keyed);
    }
}

/// On a satellite pass the receiver rule stands aside, so a receiver's name is no word on VFO B.
#[test]
fn a_receiver_s_name_on_a_pass_confirms_nothing() {
    let mut radio = Radio::new(1040, Says::Receiver, Press::Taken);
    radio.a = 146_520_000;
    let ran = run(
        radio,
        false,
        Box::new(|tick, e, _| match tick {
            200 => e.set_sat_pass_engaged(true),
            PRESS => press_b(e),
            _ => {}
        }),
    );
    let asked = ran.sent("v").into_iter().any(|t| t > PRESS + 30);
    assert!(asked, "scene: it named its receiver");
    assert!(ran.allowed[PRESS - 1], "control, A was open");
    assert!(ran.allowed[PRESS..].iter().all(|a| !a));
}

/// The Icoms whose split Hamlib reads from the radio, by its model numbers: IC-7700, IC-7100,
/// IC-7300, IC-705, IC-905, IC-7300MKII, IC-9100, IC-9700.
const ICOMS: [u32; 8] = [3062, 3070, 3073, 3085, 3090, 3094, 3068, 3081];

/// ⛔ An IC-7760 answers "OK" and selects its SUB receiver, and goes on transmitting on MAIN: B is
/// never open there, and A opens it again.
#[test]
fn an_ic_7760_has_no_vfo_b_to_confirm() {
    let mut radio = Radio::icom(3092);
    radio.a = 146_520_000;
    let ran = run(
        radio,
        false,
        Box::new(|tick, e, _| match tick {
            PRESS => press_b(e),
            800 => e.request_vfo(false),
            _ => {}
        }),
    );
    assert!(ran.sent("V VFOB")[0] >= PRESS, "scene: the select went out");
    assert!(ran.allowed[PRESS..800].iter().all(|a| !a));
    assert!(ran.allowed[RUN - 1], "A ends it");
}

/// ⭐ AN ICOM CANNOT BE ASKED FOR ITS VFO, AND ANSWERS THE SELECT ITSELF: its "OK" is its word, once
/// it also says that split is off.
#[test]
fn an_icom_s_own_ok_opens_b_with_split_off() {
    for (n, model) in ICOMS.into_iter().enumerate() {
        let press = PRESS + n * 4;
        let ran = run(Radio::icom(model), n % 2 == 0, at(press, press_b));
        assert_eq!(ran.unlawful, Vec::<usize>::new(), "model {model}");
        assert!(!ran.allowed[press], "model {model}: locked at the press");
        let open = ran.allowed.iter().position(|a| *a);
        let open = open.unwrap_or_else(|| panic!("model {model}: never opened"));
        assert!(open - press <= 100, "model {model}: {} ticks", open - press);
        assert!(ran.allowed[open..].iter().all(|a| *a), "model {model}");
        let asked = ran.sent("s");
        let after = |t: &usize| *t >= ran.sent("V VFOB")[0] + 30;
        assert!(asked.iter().any(after), "model {model}: split was asked");
    }
}

/// …and not with split on, in satellite mode, or where Hamlib may have sent nothing because the
/// radio was in satellite mode at the press.
#[test]
fn an_icom_s_ok_is_not_enough_under_split_or_in_satellite_mode() {
    for model in ICOMS {
        let mut radio = Radio::icom(model);
        radio.split = true;
        radio.a = 146_520_000;
        let ran = run(radio, false, at(PRESS, press_b));
        assert!(ran.allowed[PRESS..].iter().all(|a| !a), "{model}: split on");
    }
    for (model, off_at) in [(3068, RUN), (3081, RUN), (3081, PRESS + 45), (3081, 600)] {
        let mut radio = Radio::icom(model);
        radio.a = 146_520_000;
        radio.satmode = true;
        radio.satmode_known = true;
        let ran = run(
            radio,
            false,
            Box::new(move |tick, e, r| {
                if tick == off_at {
                    r.satmode = false;
                }
                if tick == PRESS {
                    press_b(e);
                }
            }),
        );
        assert!(ran.allowed[PRESS - 1], "{model}: control, A was open");
        let shut = ran.allowed[PRESS..].iter().all(|a| !a);
        assert!(shut, "{model}: satellite mode, off at {off_at}");
    }
    // Switched on at the radio between the press and the question.
    let mut radio = Radio::icom(3081);
    radio.a = 146_520_000;
    let ran = run(
        radio,
        false,
        Box::new(|tick, e, r| match tick {
            PRESS => press_b(e),
            310 => r.satmode = true,
            _ => {}
        }),
    );
    assert!(ran.allowed[PRESS..].iter().all(|a| !a), "satellite mode");
}

/// ⛔ …and no answer about satellite mode is not "off", at the press or with the split.
#[test]
fn an_icom_that_does_not_say_whether_it_is_in_satellite_mode_is_not_confirmed() {
    for from in [PRESS, PRESS + 10] {
        let ran = run(
            Radio::icom(3081),
            false,
            Box::new(move |tick, e, r| {
                if tick == PRESS {
                    press_b(e);
                }
                if tick == from {
                    r.mute = Some(("u SATMODE", RUN));
                }
            }),
        );
        let asked = ran.sent("u SATMODE").iter().any(|t| *t > PRESS + 10);
        assert!(asked || from == PRESS, "scene: it was asked");
        assert!(ran.allowed[PRESS..].iter().all(|a| !a), "from {from}");
    }
}

/// A lost answer about split or satellite mode is asked for again.
#[test]
fn an_icom_s_lost_answer_is_asked_for_again() {
    for question in ["s", "u SATMODE"] {
        let ran = run(
            Radio::icom(3081),
            false,
            Box::new(move |tick, e, r| {
                if tick == PRESS {
                    press_b(e);
                }
                if tick == PRESS + 10 {
                    r.mute = Some((question, 2));
                }
            }),
        );
        assert_eq!(ran.unlawful, Vec::<usize>::new());
        let open = ran.allowed.iter().position(|a| *a).expect("opened");
        assert!(open - PRESS <= 200, "{question}: {} ticks", open - PRESS);
    }
}

/// Nexus's own CI-V: the radio's `FB` to the select, its split read with `0F`, for what this daemon
/// answers `s` with is its own note, and its satellite mode off.
#[test]
fn an_icom_on_nexus_s_own_civ_opens_b_the_same_way() {
    for (what, split, satmode, opens) in [
        ("split off", false, false, true),
        ("split on at the radio", true, false, false),
        ("satellite mode at the radio", false, true, false),
    ] {
        let (d, rig, regs) = civ_daemon_rig(false);
        let engine = engine_on(3081);
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(145.0, "2m", "FM");
        }
        {
            let mut r = regs.lock().unwrap();
            (r.split, r.satmode) = (split, satmode);
            (r.main_hz, r.unselected_hz) = (145_000_000, 146_520_000);
        }
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (e2, s2) = (Arc::clone(&engine), Arc::clone(&seen));
        let mut tick = 0;
        ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 700, move |_| {
            let mut e = e2.lock().unwrap();
            if tick == PRESS {
                press_b(&mut e);
            }
            s2.lock().unwrap().push(e.tx_allowed());
            tick += 1;
        });
        let seen = seen.lock().unwrap();
        assert!(seen[PRESS - 1], "{what}: control, A was open");
        assert!(!seen[PRESS], "{what}: locked at the press");
        assert_eq!(seen[PRESS + 100..].iter().all(|a| *a), opens, "{what}");
        assert_eq!(seen[PRESS..].iter().any(|a| *a), opens, "{what}");
        let selected = regs.lock().unwrap().log.contains(&(0x07, vec![0x01]));
        assert!(selected, "{what}: scene: the radio got the select");
    }
}
