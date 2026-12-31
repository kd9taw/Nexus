//! ⛔ WHAT IS ASKED OF A RADIO GOES TO THAT RADIO, OR TO NONE, AND A RADIO KEEPS ITS OWN XIT
//! (`tempo_app::engine::radio_requests`). Two stand-in radios that hold their own VFOs, RIT and XIT
//! and note where they transmit at each key; the app's own handoff and radio loop between them.
//!
//! The levels (power, gains, AGC) are one value for the station and go to whichever radio is in use:
//! they are not asked of a radio, and are not here.
use super::*;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

mod xit_before_a_key;

type Hook = (String, Box<dyn FnOnce() + Send>);

#[derive(Default, Debug)]
struct Held {
    vfo: [i64; 2],
    b: bool,
    xit: i64,
    xit_on: bool,
    rit: i64,
    split: bool,
    mic_keyed: bool,
    vox: bool,
    /// RIT and XIT are one offset, as on a Yaesu, a Kenwood and an Icom.
    one_offset: bool,
    /// The lines that start so get this answer instead, and change nothing. "" closes the link.
    answers: Vec<(&'static str, &'static str)>,
    /// Where the radio was at each `T 1`.
    keyed_on: Vec<i64>,
}
impl Held {
    fn tx(&self) -> i64 {
        let v = self.vfo[usize::from(self.b != self.split)];
        v + if self.xit_on { self.xit } else { 0 }
    }
}

struct Radio {
    model: u32,
    addr: String,
    port: u16,
    log: Arc<Mutex<Vec<(Instant, String)>>>,
    held: Arc<Mutex<Held>>,
    hook: Arc<Mutex<Option<Hook>>>,
}

fn radio(model: u32, a: i64, b: i64) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = crate::stand_in::listen();
    let port = listener.local_addr().unwrap().port();
    let r = Radio {
        model,
        addr: format!("127.0.0.1:{port}"),
        port,
        log: Arc::default(),
        held: Arc::new(Mutex::new(Held {
            vfo: [a, b],
            ..Held::default()
        })),
        hook: Arc::default(),
    };
    let (log, held, hook) = (Arc::clone(&r.log), Arc::clone(&r.held), Arc::clone(&r.hook));
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let (log, held, hook) = (Arc::clone(&log), Arc::clone(&held), Arc::clone(&hook));
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let l = line.trim().to_string();
                    log.lock().unwrap().push((Instant::now(), l.clone()));
                    let due = hook.lock().unwrap().take_if(|(at, _)| *at == l);
                    if let Some((_, act)) = due {
                        act();
                    }
                    let mut h = held.lock().unwrap();
                    let other = h.answers.iter().find(|(at, _)| l.starts_with(at)).copied();
                    if let Some((_, answer)) = other {
                        drop(h);
                        if answer.is_empty() || stream.write_all(answer.as_bytes()).is_err() {
                            break;
                        }
                        continue;
                    }
                    let num = |s: &str| s.trim().parse::<f64>().unwrap_or(0.0) as i64;
                    let cur = usize::from(h.b);
                    let reply = match l.split_once(' ') {
                        None => match l.as_str() {
                            "f" => format!("{}\n", h.vfo[cur]),
                            "m" => "USB\n2400\n".into(),
                            "v" => format!("{}\n", if h.b { "VFOB" } else { "VFOA" }),
                            "t" => format!("{}\n", u8::from(h.mic_keyed)),
                            "s" => "0\nVFOA\n".into(),
                            "\\dump_caps" => {
                                format!("Caps dump for model: {model}\nCan get VFO:\tY\n")
                            }
                            _ => "RPRT 0\n".into(),
                        },
                        Some((c, arg)) => {
                            match c {
                                "F" => h.vfo[cur] = num(arg),
                                "V" => h.b = arg == "VFOB",
                                "I" => h.vfo[1 - cur] = num(arg),
                                "S" => h.split = arg.starts_with('1'),
                                "Z" | "J" if h.one_offset => {
                                    (h.xit, h.rit) = (num(arg), num(arg));
                                }
                                "Z" => h.xit = num(arg),
                                "J" => h.rit = num(arg),
                                "U" if arg.starts_with("VOX") => h.vox = arg.ends_with('1'),
                                "U" if arg.starts_with("XIT") => h.xit_on = arg.ends_with('1'),
                                "T" | "b" if arg != "0" => {
                                    let tx = h.tx();
                                    h.keyed_on.push(tx);
                                }
                                _ => {}
                            }
                            match c {
                                "u" => format!("{}\n", u8::from(arg == "VOX" && h.vox)),
                                _ => "RPRT 0\n".into(),
                            }
                        }
                    };
                    drop(h);
                    if stream.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            });
        }
    });
    r
}

impl Radio {
    fn mark(&self) -> usize {
        self.log.lock().unwrap().len()
    }
    fn keyed(&self) -> Vec<i64> {
        self.held.lock().unwrap().keyed_on.clone()
    }
    fn got(&self, line: &str) -> bool {
        self.log.lock().unwrap().iter().any(|(_, l)| l == line)
    }
    /// What was SET on the radio since `mark`: no reads, and no unkey.
    fn sets(&self, mark: usize) -> Vec<String> {
        self.log.lock().unwrap()[mark..]
            .iter()
            .map(|(_, l)| l.clone())
            .filter(|l| l.starts_with(|c: char| c.is_uppercase()) && !l.starts_with("T "))
            .collect()
    }
}

/// Radio A (0, an FTDX10, 14.250 USB) in use, radio B (an IC-7300, 14.260 USB) watched.
struct Scene {
    engine: Arc<Mutex<Engine>>,
    pool: MonitorPool,
    rig: Rig,
    state: RadioLoop,
    backend: MockBackend,
    last_active: u32,
    b_id: u32,
    a: Radio,
    b: Radio,
    now: f64,
}

const A_DIAL: i64 = 14_250_000;
const B_DIAL: i64 = 14_260_000;
/// Both radios' VFO B: 14.100, no phone there for any US class.
const VFO_B: i64 = 14_100_000;

impl Scene {
    fn new() -> Self {
        Self::with_vfo_b(VFO_B)
    }
    fn with_vfo_b(vfo_b: i64) -> Self {
        let (a, b) = (radio(1042, A_DIAL, vfo_b), radio(3073, B_DIAL, vfo_b));
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        let setup = |e: &mut Engine, model: u32, dev: &str, port: u16| {
            let mut s = e.settings().clone();
            s.ptt_method = "cat".to_string();
            s.rig_model = model;
            s.serial_port = format!("/dev/tempo-test-cat-{dev}");
            s.rigctld_port = port;
            s.audio_in = format!("{dev} codec");
            s.audio_out = format!("{dev} codec");
            e.apply_settings(s);
        };
        let (b_id, b_profile, a_transport) = {
            let mut e = engine.lock().unwrap();
            e.set_license_class("general");
            setup(&mut e, a.model, "a", a.port);
            let id = e.add_radio();
            e.set_active_radio(id);
            setup(&mut e, b.model, "b", b.port);
            e.set_operating_mode("phone", true);
            e.set_frequency(B_DIAL as f64 / 1e6, "20m", "USB");
            let p = e
                .settings()
                .radios
                .iter()
                .find(|p| p.id == id)
                .unwrap()
                .clone();
            e.set_active_radio(0);
            e.set_operating_mode("phone", true);
            e.set_frequency(A_DIAL as f64 / 1e6, "20m", "USB");
            (id, p, Transport::from_settings(e.settings()))
        };
        let mut state = loop_state();
        state.applied = a_transport;
        state.remote_radio_id = Some(0);
        let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![MonitorConn {
            id: b_id,
            transport: Transport::from_profile(&b_profile),
            rig: Rig::with_control(Some(b.addr.clone()), PttMode::Vox),
            rigctld_proc: None,
            last_poll: 0.0,
            ticks: 0,
            smeter_supported: None,
            freq_misses: 0,
            open_failures: 0,
            retry_after_ms: 0.0,
        }]));
        let rig = Rig::with_control(Some(a.addr.clone()), PttMode::Cat);
        let mut s = Scene {
            engine,
            pool,
            rig,
            state,
            backend: MockBackend::new(),
            last_active: 0,
            b_id,
            a,
            b,
            now: 5_000.0,
        };
        s.quiet();
        s.polls(5);
        assert_eq!(s.eng().settings().active_radio, 0);
        assert_eq!(s.a.held.lock().unwrap().vfo[0], A_DIAL, "premise");
        s
    }
    fn eng(&self) -> std::sync::MutexGuard<'_, Engine> {
        self.engine.lock().unwrap()
    }
    /// Nothing but what the scene is about is probed.
    fn quiet(&mut self) {
        self.state.rx_ranges_probed = true;
        self.state.tuner_probed = true;
        self.state.level_supported = [Some(false); N_LEVELS];
        self.state.if_shift_caps = Some(crate::baud_ladder::IfShiftCaps {
            min_hz: -1_200,
            max_hz: 1_200,
            step_hz: 20,
        });
        self.state.contour_caps = Some(crate::baud_ladder::ContourCaps {
            freq: Some(crate::baud_ladder::ExtRange {
                min: 10,
                max: 3_200,
                step: 1,
            }),
            level: None,
        });
    }
    fn tick(&mut self, ms: f64) {
        self.now += ms;
        handoff_if_switched(
            &self.engine,
            &self.pool,
            &mut self.rig,
            &mut self.backend,
            &mut self.state,
            &mut self.last_active,
            &AtomicBool::new(false),
        );
        self.step();
    }
    fn step(&mut self) {
        self.quiet();
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                self.now,
                &mut ra,
                &mut rr,
                &mut StationSinks::new(),
            )
            .unwrap();
    }
    /// `n` passes far enough apart that each is a full CAT poll.
    fn polls(&mut self, n: usize) {
        for _ in 0..n {
            self.tick(1_000.0);
        }
    }
    fn to(&self, id: u32) {
        self.eng().set_active_radio(id);
        assert_eq!(self.eng().settings().active_radio, id, "premise: switched");
    }
    /// The operator's PTT, two passes, let go: where the radio in hand keyed.
    fn key(&mut self, on_b: bool, ms: f64) -> (Option<i64>, bool) {
        let r = if on_b { &self.b } else { &self.a };
        let held = Arc::clone(&r.held);
        let n = held.lock().unwrap().keyed_on.len();
        let allowed = self.eng().tx_allowed();
        self.eng().set_ptt(true);
        self.tick(ms);
        self.tick(ms);
        self.eng().set_ptt(false);
        self.tick(ms);
        let on = held.lock().unwrap().keyed_on.get(n).copied();
        (on, allowed)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum When {
    /// Asked for the NEW radio while the switch waits for the monitor's read to end.
    HandoffWaits,
    /// Asked for the NEW radio, the switch and the press both inside the old radio's poll.
    InsideThePoll,
    /// Asked for the NEW radio, the switch behind the tick's handoff.
    BehindTheHandoff,
    /// Asked for the OLD radio, then switched before the loop's next poll.
    JustBefore,
}
use When::*;

type Press = (&'static str, fn(&mut Engine), &'static [&'static str]);

/// Every request the loop drains from the engine, and the start of the lines it is sent as.
fn presses() -> Vec<Press> {
    vec![
        ("RIT", |e| e.request_rit(120), &["U RIT 1", "J 120"]),
        ("XIT", |e| e.request_xit(5_000), &["U XIT 1", "Z 5000"]),
        ("VFO B", |e| e.request_vfo(true), &["V VFOB"]),
        ("A/B swap", |e| e.request_swap_vfo(), &["V VFOB"]),
        ("NB", |e| e.request_rig_func("nb", true), &["U NB 1"]),
        ("NR", |e| e.request_rig_func("nr", true), &["U NR 1"]),
        (
            "auto notch",
            |e| e.request_rig_func("notch", true),
            &["U ANF 1"],
        ),
        (
            "COMP on",
            |e| e.request_rig_func("comp", true),
            &["U COMP 1"],
        ),
        ("VOX on", |e| e.request_rig_func("vox", true), &["U VOX 1"]),
        (
            "manual notch on",
            |e| e.request_rig_func("manualnotch", true),
            &["U MN 1"],
        ),
        (
            "TX monitor on",
            |e| e.request_rig_func("monitor", true),
            &["U MON 1"],
        ),
        (
            "filter width",
            |e| e.request_filter_width(1_800),
            &["M USB 1800"],
        ),
        (
            "IF shift",
            |e| assert!(e.request_if_shift(400), "premise"),
            &["L IF 400"],
        ),
        (
            "contour",
            |e| assert!(e.request_contour_freq(1_500), "premise"),
            &["L CONTOUR_FREQ 1500"],
        ),
        (
            "split TX 14.270",
            |e| e.request_split(Some(14.270)),
            &["I 14270000", "S 1"],
        ),
        (
            "mode LSB",
            |e| e.request_sideband_override(Some("LSB")),
            &["M LSB"],
        ),
        (
            "dial 14.300",
            |e| e.set_frequency(14.300, "20m", "USB"),
            &["F 14300000"],
        ),
        (
            "ATU tune-up",
            |e| {
                e.observe_rig_tuner(Some(true), true);
                e.atu_tune().expect("premise: the ATU press is taken");
            },
            &["U TUNER 2"],
        ),
    ]
}

/// What the old and the new radio were sent of `press`, made at `when`. The switch is finished.
fn sent(when: When, press: fn(&mut Engine), lines: &[&str]) -> (Vec<String>, Vec<String>) {
    let mut s = Scene::new();
    let (ma, mb) = (s.a.mark(), s.b.mark());
    match when {
        HandoffWaits => {
            s.to(s.b_id);
            press(&mut s.eng());
            let pool = Arc::clone(&s.pool);
            let held = pool.lock().unwrap();
            s.polls(4);
            assert!(s.state.handoff_deferred, "premise");
            drop(held);
        }
        InsideThePoll => {
            let (engine, b, in_time) = (
                Arc::clone(&s.engine),
                s.b_id,
                Arc::new(AtomicBool::new(false)),
            );
            let ok = Arc::clone(&in_time);
            *s.a.hook.lock().unwrap() = Some((
                "f".into(),
                Box::new(move || {
                    let end = Instant::now() + Duration::from_millis(400);
                    while Instant::now() < end {
                        if let Ok(mut e) = engine.try_lock() {
                            e.set_active_radio(b);
                            press(&mut e);
                            ok.store(true, SeqCst);
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(1));
                    }
                }),
            ));
            s.polls(1);
            assert!(in_time.load(SeqCst), "premise: switched inside the read");
        }
        BehindTheHandoff => {
            s.now += 1_000.0;
            handoff_if_switched(
                &s.engine,
                &s.pool,
                &mut s.rig,
                &mut s.backend,
                &mut s.state,
                &mut s.last_active,
                &AtomicBool::new(false),
            );
            s.to(s.b_id);
            press(&mut s.eng());
            s.step();
        }
        JustBefore => {
            // The loop has just polled; the next poll is 750 ms away.
            press(&mut s.eng());
            s.tick(20.0);
            s.to(s.b_id);
        }
    }
    s.tick(20.0);
    s.polls(5);
    assert_eq!(s.last_active, s.b_id, "premise: handed over");
    let of = |sets: Vec<String>| -> Vec<String> {
        // For RIT and XIT their "off" too: it is a write to that clarifier.
        let also: &[&str] = match lines[0] {
            "U RIT 1" => &["U RIT 0", "J 0"],
            "U XIT 1" => &["U XIT 0", "Z 0"],
            _ => &[],
        };
        sets.into_iter()
            .filter(|l| lines.iter().chain(also).any(|w| l.starts_with(w)))
            .collect()
    };
    (of(s.a.sets(ma)), of(s.b.sets(mb)))
}

/// Table for one window. Right: the radio asked for gets it and the other one gets none of it.
fn table(when: When) {
    let mut wrong = Vec::new();
    for (name, press, lines) in presses() {
        let (old, new) = sent(when, press, lines);
        // Asked for the new radio, it also has to arrive there. A keying press is never held.
        let astray = match when {
            JustBefore => !new.is_empty(),
            _ => !old.is_empty() || (new.is_empty() && name != "ATU tune-up"),
        };
        if astray {
            wrong.push((name, old, new));
        }
    }
    assert!(
        wrong.is_empty(),
        "{when:?}: (request, old radio got, new radio got): {wrong:#?}"
    );
}

#[test]
fn t1_asked_for_the_new_radio_while_the_switch_waits() {
    table(HandoffWaits);
}
#[test]
fn t2_asked_for_the_new_radio_inside_the_old_ones_poll() {
    table(InsideThePoll);
}
#[test]
fn t3_asked_for_the_new_radio_behind_the_handoff() {
    table(BehindTheHandoff);
}
#[test]
fn t4_asked_for_the_old_radio_just_before_the_switch() {
    table(JustBefore);
}

/// CONTROL: with no switch, every request reaches the radio in use, and only it.
#[test]
fn t0_control_no_switch() {
    let mut missed = Vec::new();
    for (name, press, lines) in presses() {
        let mut s = Scene::new();
        let (ma, mb) = (s.a.mark(), s.b.mark());
        press(&mut s.eng());
        s.polls(5);
        let of = |v: Vec<String>| -> Vec<String> {
            v.into_iter()
                .filter(|l| lines.iter().any(|w| l.starts_with(w)))
                .collect()
        };
        let (a, b) = (of(s.a.sets(ma)), of(s.b.sets(mb)));
        if a.is_empty() || !b.is_empty() {
            missed.push(name);
        }
    }
    assert!(missed.is_empty(), "control: {missed:?}");
}

/// VFO B pressed on A, radio switched before the next poll, then PTT on B at once.
#[test]
fn x1_vfo_b_for_the_old_radio_moves_the_new_ones_transmitter() {
    let mut bad = Vec::new();
    for passes in 1usize..=60 {
        let mut s = Scene::new();
        s.eng().request_vfo(true);
        s.tick(20.0);
        s.to(s.b_id);
        for _ in 0..passes {
            s.tick(20.0);
        }
        let (on, _) = s.key(true, 20.0);
        if on.is_some_and(|hz| hz != B_DIAL) {
            bad.push((passes * 20, on));
        }
    }
    assert!(
        bad.is_empty(),
        "keyed off the dial shown and judged: {bad:?}"
    );
}

/// …and nobody presses PTT: what the screen settles on.
#[test]
fn x2_vfo_b_for_the_old_radio_what_the_screen_then_says() {
    let mut s = Scene::new();
    s.eng().request_vfo(true);
    s.tick(20.0);
    s.to(s.b_id);
    s.polls(6);
    assert!(
        !s.b.held.lock().unwrap().b,
        "the new radio was put on VFO B"
    );
}

/// XIT asked for the new radio while the switch waits: each radio keyed afterwards.
#[test]
fn x3_xit_for_the_new_radio_lands_on_the_old_one() {
    let mut s = Scene::new();
    s.to(s.b_id);
    s.eng().request_xit(5_000);
    let pool = Arc::clone(&s.pool);
    let held = pool.lock().unwrap();
    s.polls(2);
    drop(held);
    s.polls(4);
    let (on_b, _) = s.key(true, 1_000.0);
    s.to(0);
    s.polls(6);
    let (on_a, _) = s.key(false, 1_000.0);
    assert_eq!((on_b, on_a), (Some(B_DIAL + 5_000), Some(A_DIAL)));
}

/// No race at all: XIT set and taken by A, to B, back to A, PTT.
#[test]
fn x4_xit_stands_on_a_radio_switched_away_from_and_back() {
    let mut s = Scene::new();
    s.eng().set_frequency(14.346, "20m", "USB");
    s.eng().request_xit(5_000);
    s.polls(5);
    s.to(s.b_id);
    s.polls(5);
    s.to(0);
    s.polls(8);
    let (on, allowed) = s.key(false, 1_000.0);
    assert_eq!(
        (on, allowed),
        (None, false),
        "14.351 is outside 20 m: no key may go out there"
    );
}

/// A on 14.223, outside a General's phone, with XIT +3 kHz: legal, and taken. To B, and back.
fn back_with_xit_into_the_segment(meanwhile: impl FnOnce(&Radio)) -> Scene {
    let mut s = Scene::new();
    s.eng().set_radio_pegged(true);
    s.eng().set_frequency(14.223, "20m", "USB");
    s.polls(3);
    assert_eq!(s.key(false, 1_000.0), (None, false), "scene");
    s.eng().request_xit(3_000);
    s.polls(3);
    assert_eq!(s.key(false, 1_000.0), (Some(14_226_000), true), "scene");
    s.to(s.b_id);
    s.polls(4);
    meanwhile(&s.a);
    s.to(0);
    s.polls(5);
    assert_eq!(s.eng().snapshot().radio.xit_hz, 3_000);
    s
}

/// ⛔ The radio lost its XIT while the other one was in use: no key goes out on the bare dial.
#[test]
fn an_xit_the_radio_lost_meanwhile_opens_nothing() {
    let mut s = back_with_xit_into_the_segment(|a| {
        let mut h = a.held.lock().unwrap();
        (h.xit, h.xit_on) = (0, false);
    });
    assert_eq!(s.key(false, 1_000.0), (None, false), "it is on 14.223");
    assert!(s.eng().snapshot().radio.tx_xit_remembered);
    // Pressed again, it is the radio's, and transmit opens.
    s.eng().request_xit(3_010);
    s.polls(2);
    assert_eq!(s.key(false, 1_000.0), (Some(14_226_010), true));
}

/// The radio still has it: the same lock, since Nexus cannot tell. An answer that is lost, or a "no",
/// opens nothing.
#[test]
fn a_remembered_xit_waits_for_the_radios_ok() {
    for (line, answer) in [
        ("U XIT", "RPRT -9\n"),
        ("Z ", "RPRT -9\n"),
        ("Z ", "RPRT -5\n"),
        ("U XIT", ""),
    ] {
        let mut s = back_with_xit_into_the_segment(|_| {});
        assert_eq!(s.key(false, 1_000.0), (None, false));
        s.a.held.lock().unwrap().answers = vec![(line, answer)];
        s.eng().request_xit(3_010);
        s.polls(2);
        assert!(!s.key(false, 1_000.0).1, "{line}: {answer:?}");
        s.a.held.lock().unwrap().answers.clear();
        s.polls(3);
        assert_eq!(s.key(false, 1_000.0), (None, false), "{line}: {answer:?}");
        s.eng().request_xit(3_020);
        s.polls(2);
        assert_eq!(s.key(false, 1_000.0), (Some(14_226_020), true), "{line}");
    }
}

/// The link to the radio is lost and comes back after the return, the radio switched off and on: it
/// is not an answer.
#[test]
fn a_reconnect_does_not_confirm_a_remembered_xit() {
    let mut s = back_with_xit_into_the_segment(|_| {});
    s.a.held.lock().unwrap().answers = vec![("", "")];
    s.polls(4);
    {
        let mut h = s.a.held.lock().unwrap();
        h.answers.clear();
        (h.xit, h.xit_on) = (0, false);
    }
    s.polls(4);
    assert_eq!(s.key(false, 1_000.0), (None, false));
}

/// A radio that refuses XIT never had it: back on it, none is shown, and the key goes where it says.
#[test]
fn an_xit_the_radio_refused_is_not_remembered() {
    let mut s = Scene::new();
    s.eng().set_frequency(14.346, "20m", "USB");
    s.a.held.lock().unwrap().answers = vec![("U XIT", "RPRT -11\n")];
    s.eng().request_xit(5_000);
    s.polls(3);
    s.to(s.b_id);
    s.polls(4);
    s.to(0);
    s.polls(5);
    assert_eq!(s.eng().snapshot().radio.xit_hz, 0);
    assert_eq!(s.key(false, 1_000.0), (Some(14_346_000), true));
}

/// It took the switch and refused the offset: XIT is switched off again. ⛔ Where it refuses that too,
/// XIT may be on, so it is judged as if it were.
#[test]
fn an_xit_taken_in_part_is_switched_off_or_remembered() {
    for (off, shown, key) in [
        (None, 0, (Some(14_346_000), true)),
        (Some(("U XIT 0", "RPRT -9\n")), 5_000, (None, false)),
    ] {
        let mut s = Scene::new();
        s.eng().set_frequency(14.346, "20m", "USB");
        s.a.held.lock().unwrap().answers = [("Z ", "RPRT -9\n")].into_iter().chain(off).collect();
        s.eng().request_xit(5_000);
        s.polls(3);
        assert_eq!(s.a.held.lock().unwrap().xit_on, off.is_some(), "premise");
        s.to(s.b_id);
        s.polls(4);
        s.to(0);
        s.polls(5);
        assert_eq!(s.eng().snapshot().radio.xit_hz, shown);
        assert_eq!(s.key(false, 1_000.0), key);
    }
}

/// The radio changes while the old one is answering its XIT: that answer is not the new one's.
#[test]
fn an_answer_that_comes_after_the_switch_is_not_the_new_radios() {
    let mut s = Scene::new();
    s.to(s.b_id);
    s.polls(4);
    s.eng().request_xit(700);
    s.polls(3);
    s.to(0);
    s.polls(4);
    let (engine, b) = (Arc::clone(&s.engine), s.b_id);
    *s.a.hook.lock().unwrap() = Some((
        "Z 5000".into(),
        Box::new(move || engine.lock().unwrap().set_active_radio(b)),
    ));
    s.eng().request_xit(5_000);
    s.polls(5);
    assert_eq!(s.eng().settings().active_radio, s.b_id, "premise");
    for (id, xit) in [(0, 5_000), (s.b_id, 700)] {
        s.to(id);
        s.polls(5);
        assert_eq!(s.eng().snapshot().radio.xit_hz, xit, "radio {id}");
    }
}

/// While Nexus has no link to the radio in hand, nothing is sent: no "OK" of the radio's.
#[test]
fn an_xit_written_to_no_link_is_not_the_radios() {
    let mut s = back_with_xit_into_the_segment(|a| {
        let mut h = a.held.lock().unwrap();
        (h.xit, h.xit_on) = (0, false);
    });
    let link = std::mem::replace(&mut s.rig, Rig::with_control(None, PttMode::Cat));
    s.eng().request_xit(3_010);
    s.polls(2);
    let waits = s.eng().take_xit_apply();
    s.rig = link;
    assert!(
        !s.eng().tx_allowed(),
        "sent nowhere (still asked: {waits:?})"
    );
}

/// The A select owed to one radio is not asked for by the loop while it still has another in hand: it
/// would be a press nobody made, and hold up a change of radio from a Remote.
#[test]
fn a_waiting_switch_asks_for_no_a_select_of_the_new_radio() {
    let mut s = Scene::new();
    s.to(s.b_id);
    s.polls(4);
    s.b.held.lock().unwrap().answers = vec![("V VFOA", "RPRT -9\n")];
    s.eng().request_vfo(true);
    s.polls(3);
    s.eng().request_vfo(false);
    s.polls(2);
    assert!(s.eng().vfo_a_is_wanted(), "premise: it did not take A");
    s.to(0);
    s.polls(4);
    s.to(s.b_id);
    assert!(!s.eng().vfo_press_waits(), "premise");
    let pool = Arc::clone(&s.pool);
    let held = pool.lock().unwrap();
    s.polls(4);
    assert!(s.state.handoff_deferred, "premise");
    assert!(!s.eng().vfo_press_waits(), "nobody pressed A");
    drop(held);
    s.b.held.lock().unwrap().answers.clear();
    s.polls(6);
    assert!(!s.b.held.lock().unwrap().b, "in hand, it is put on A");
}

/// The same station with no switch: the licence check does see the XIT.
#[test]
fn x5_control_the_licence_check_sees_xit() {
    let mut s = Scene::new();
    s.eng().set_frequency(14.346, "20m", "USB");
    s.polls(5);
    let plain = s.key(false, 1_000.0);
    s.eng().request_xit(5_000);
    s.polls(5);
    let (on, allowed) = s.key(false, 1_000.0);
    assert_eq!(plain, (Some(14_346_000), true));
    assert_eq!((on, allowed), (None, false));
}

/// VFO B for the new radio lands on the old one: the old one's transmitter, on the way back.
#[test]
fn x6_vfo_b_for_the_new_radio_lands_on_the_old_one() {
    let mut s = Scene::new();
    s.to(s.b_id);
    s.eng().request_vfo(true);
    let pool = Arc::clone(&s.pool);
    let held = pool.lock().unwrap();
    s.polls(2);
    drop(held);
    s.polls(4);
    let (on_b, _) = s.key(true, 1_000.0);
    s.to(0);
    for _ in 0..3 {
        s.tick(20.0);
    }
    let (on_a, _) = s.key(false, 20.0);
    let b = s.a.held.lock().unwrap().b;
    assert!(!b, "the old radio was put on VFO B");
    assert_eq!(
        (on_b, on_a),
        (None, Some(A_DIAL)),
        "B was pressed for the new one, and waits"
    );
}

/// VFO B pressed while A is keyed at its own microphone waits for the unkey; the switch comes first.
#[test]
fn x7_a_press_kept_through_an_over_goes_to_the_next_radio() {
    let mut s = Scene::new();
    s.a.held.lock().unwrap().mic_keyed = true;
    s.polls(4);
    let ma = s.a.mark();
    s.eng().request_vfo(true);
    s.polls(10);
    let kept = s.a.sets(ma);
    s.a.held.lock().unwrap().mic_keyed = false;
    s.to(s.b_id);
    s.polls(4);
    let b = s.b.held.lock().unwrap().b;
    let a_got = [kept, s.a.sets(ma)].concat();
    assert!(
        !a_got.contains(&"V VFOB".to_string()),
        "into the over: {a_got:?}"
    );
    assert!(
        !b,
        "the new radio took a VFO press made 10 s before the switch"
    );
}

/// X1's key, held for ten seconds: how long it stays on the wrong frequency.
#[test]
fn x8_the_wrong_key_held() {
    let mut s = Scene::new();
    s.eng().request_vfo(true);
    s.tick(20.0);
    s.to(s.b_id);
    s.tick(20.0);
    s.eng().set_ptt(true);
    for _ in 0..500 {
        s.tick(20.0);
    }
    let keyed = s.b.held.lock().unwrap().keyed_on.clone();
    assert_eq!(keyed, vec![B_DIAL], "keyed off the dial shown");
}

/// The XIT and RIT a radio was left with, on the screen as in the radio, each radio its own.
#[test]
fn each_radio_comes_back_with_its_own_xit_and_rit() {
    let mut s = Scene::new();
    let shown = |s: &Scene| {
        let r = s.eng().snapshot().radio;
        (i64::from(r.xit_hz), i64::from(r.rit_hz))
    };
    let held = |r: &Radio| {
        let h = r.held.lock().unwrap();
        (h.xit, h.rit)
    };
    s.eng().request_xit(1_500);
    s.eng().request_rit(-300);
    s.polls(3);
    s.to(s.b_id);
    assert_eq!(shown(&s), (0, 0), "nothing was ever sent this one");
    s.polls(5);
    s.eng().request_xit(-700);
    s.polls(3);
    // Asked of B and never sent: B keeps what it has.
    s.eng().request_xit(4_000);
    s.eng().request_rit(90);
    let ma = s.a.mark();
    s.to(0);
    assert_eq!(shown(&s), (1_500, -300), "A as it was left, at once");
    s.polls(6);
    assert_eq!((shown(&s), held(&s.a)), ((1_500, -300), (1_500, -300)));
    let sets = s.a.sets(ma);
    let clarifier =
        |l: &String| l.contains("XIT") || l.contains("RIT") || l.starts_with(['Z', 'J']);
    assert!(
        !sets.iter().any(clarifier),
        "nothing is sent for it: {sets:?}"
    );
    assert_eq!(s.key(false, 1_000.0), (Some(A_DIAL + 1_500), true));
    s.to(s.b_id);
    s.polls(6);
    assert_eq!((shown(&s), held(&s.b)), ((-700, 0), (-700, 0)));
    assert_eq!(s.key(true, 1_000.0), (Some(B_DIAL - 700), true));
}

/// Away and back before the loop has looked: what was asked of either goes nowhere.
#[test]
fn away_and_back_at_once_sends_neither_press() {
    let mut s = Scene::new();
    let (ma, mb) = (s.a.mark(), s.b.mark());
    s.eng().request_vfo(true);
    s.to(s.b_id);
    s.eng().request_xit(5_000);
    s.eng().request_rig_func("nb", true);
    s.to(0);
    s.polls(6);
    let astray: Vec<String> = (s.a.sets(ma).into_iter().chain(s.b.sets(mb)))
        .filter(|l| {
            ["V VFOB", "U XIT", "Z ", "U NB"]
                .iter()
                .any(|w| l.starts_with(w))
        })
        .collect();
    assert_eq!(astray, Vec::<String>::new());
    assert_eq!(s.key(false, 20.0), (Some(A_DIAL), true));
}

/// The switch comes while the radio is answering a B select it has taken: back on it, no key goes
/// out until A is pressed.
#[test]
fn a_select_on_its_way_at_the_switch_locks_that_radio() {
    let mut s = Scene::new();
    let (engine, b) = (Arc::clone(&s.engine), s.b_id);
    *s.a.hook.lock().unwrap() = Some((
        "V VFOB".into(),
        Box::new(move || engine.lock().unwrap().set_active_radio(b)),
    ));
    s.eng().request_vfo(true);
    s.polls(5);
    assert!(s.a.held.lock().unwrap().b, "premise: it is on B");
    assert_eq!(
        s.key(true, 20.0),
        (Some(B_DIAL), true),
        "the other radio is not locked"
    );
    s.to(0);
    assert_eq!(
        s.eng().snapshot().radio.active_vfo,
        "B",
        "the screen says so"
    );
    for _ in 0..3 {
        let (on, _) = s.key(false, 20.0);
        assert!(on.is_none(), "keyed on {on:?}");
    }
    s.eng().request_vfo(false);
    s.polls(5);
    assert_eq!(s.key(false, 1_000.0), (Some(A_DIAL), true), "A opens it");
}

/// One tick with a switch that waits for the monitor's read to end, after `ask` of the new radio.
fn deferred_tick(
    engine: &Arc<Mutex<Engine>>,
    pool: &MonitorPool,
    rig: &mut Rig,
    state: &mut RadioLoop,
    to: u32,
    ask: impl FnOnce(&mut Engine),
) {
    let (mut last_active, mut backend) = (0u32, MockBackend::new());
    let pending = AtomicBool::new(false);
    handoff_if_switched(
        engine,
        pool,
        rig,
        &mut backend,
        state,
        &mut last_active,
        &pending,
    );
    {
        let mut e = engine.lock().unwrap();
        e.set_active_radio(to);
        ask(&mut e);
    }
    let _held = pool.lock().unwrap();
    handoff_if_switched(
        engine,
        pool,
        rig,
        &mut backend,
        state,
        &mut last_active,
        &pending,
    );
    assert!(state.handoff_deferred, "premise: the switch waits");
    state.last_rig_poll = 0.0;
    state.rx_ranges_probed = true;
    state.tuner_probed = true;
    let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
    state
        .step(
            engine,
            &mut backend,
            rig,
            &sinks,
            1_000.0,
            &mut ra,
            &mut rr,
            &mut StationSinks::new(),
        )
        .unwrap();
}

/// The scope of an Icom on Nexus's own CI-V: what is asked while the switch waits is the new
/// radio's.
#[test]
fn a_waiting_switch_leaves_the_outgoing_icoms_scope_alone() {
    let (daemon, _, regs) = civ_daemon_rig(false);
    let port = daemon.local_addr().port();
    let (new_addr, new_port, _log) = mock_polled_rigctld();
    let (engine, pool, mut rig, mut state, new) = w0_scene(
        (&format!("127.0.0.1:{port}"), port),
        (&new_addr, new_port),
        false,
    );
    state.rigctld_proc = Some(CatDaemon::Native(daemon));
    deferred_tick(&engine, &pool, &mut rig, &mut state, new, |e| {
        e.request_scope_fixed(true);
        e.request_scope_span(25_000);
        e.request_scope_ref(-50);
    });
    assert!(!regs.lock().unwrap().scope_fixed, "the old radio's scope");
    let mut e = engine.lock().unwrap();
    assert_eq!(
        (
            e.take_scope_fixed_request(),
            e.take_scope_span_request(),
            e.take_scope_ref_request()
        ),
        (Some(true), Some(25_000), Some(-50)),
        "they wait for the new radio"
    );
}

/// …and the FT-710's.
#[test]
fn a_waiting_switch_leaves_the_outgoing_ft710s_scope_alone() {
    let (old_addr, old_port, old_log) = mock_polled_rigctld();
    let (new_addr, new_port, _log) = mock_polled_rigctld();
    let (engine, pool, mut rig, mut state, new) =
        w0_scene((&old_addr, old_port), (&new_addr, new_port), false);
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.rig_model = 1049;
        s.yaesu_rf_scope = true;
        e.apply_settings(s);
    }
    state.applied.rig_model = 1049;
    state.yaesu_wf_key = Some((1049, state.applied.serial_port.clone()));
    state.yaesu_wf = Some(crate::yaesu_wf::YaesuWaterfall::start(
        Box::new(crate::yaesu_wf::MockWaterfall::ramp()),
        state.spectrum_feed.clone(),
        state.yaesu_wf_meta.clone(),
        Duration::from_millis(50),
    ));
    let before = old_log.lock().unwrap().len();
    deferred_tick(&engine, &pool, &mut rig, &mut state, new, |e| {
        e.request_scope_span(25_000);
        e.request_yaesu_scope_mode(b'4');
    });
    let sent = old_log.lock().unwrap()[before..].to_vec();
    let set =
        |l: &&String| l.contains("SS0") && !l.starts_with("w SS05;") && !l.starts_with("w SS06;");
    assert_eq!(
        sent.iter().find(set),
        None,
        "set on the old radio: {sent:?}"
    );
    let mut e = engine.lock().unwrap();
    assert_eq!(
        (
            e.take_scope_span_request(),
            e.take_yaesu_scope_mode_request()
        ),
        (Some(25_000), Some(b'4')),
        "they wait for the new radio"
    );
}

/// Whether the old radio's link can name a Sub says nothing of the new one's.
#[test]
fn a_waiting_switch_does_not_say_whether_the_new_radio_can_name_its_sub() {
    let mut s = Scene::new();
    assert_eq!(
        s.eng().sub_commandable(),
        Some(false),
        "premise: A has said"
    );
    s.to(s.b_id);
    let pool = Arc::clone(&s.pool);
    let held = pool.lock().unwrap();
    s.polls(2);
    drop(held);
    assert_eq!(s.eng().sub_commandable(), None);
}

/// ⭐ RANDOM ORDERS OF SWITCHES, PRESSES AND KEYS. At every key-down the radio transmits where the
/// screen says and the licence was judged; a press reaches the radio it was made for or none; and at
/// the end each radio's XIT and RIT are the ones shown for it.
///
/// Left out: a key pressed while an XIT asked of that same radio still waits for the next poll. That
/// needs no switch, and is counted (`waiting`).
///
/// `RADIO_SEARCH_SEED` and `RADIO_SEARCH_N` run others.
#[test]
fn a_search_over_orders_of_switches_presses_and_keys() {
    let env = |k: &str, d: u64| {
        std::env::var(k)
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(d)
    };
    let (first, n) = (env("RADIO_SEARCH_SEED", 1), env("RADIO_SEARCH_N", 40));
    let next = std::sync::atomic::AtomicU64::new(first);
    let found = Mutex::new((Vec::<String>::new(), 0, 0));
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| loop {
                let seed = next.fetch_add(1, SeqCst);
                if seed >= first + n {
                    return;
                }
                let (bad, keys, waiting) = session(seed);
                let mut f = found.lock().unwrap();
                f.0.extend(bad.into_iter().map(|b| format!("seed {seed}: {b}")));
                f.1 += keys;
                f.2 += waiting;
            });
        }
    });
    let (bad, keys, waiting) = found.into_inner().unwrap();
    println!(
        "SEARCH {n} sessions, {keys} keys, {waiting} waiting, {} faults",
        bad.len()
    );
    assert!(keys > n, "the search has to key: {keys}");
    assert!(bad.is_empty(), "{} faults:\n{}", bad.len(), bad.join("\n"));
}

/// One session: what went wrong, the keys judged, and those with an XIT still waiting.
fn session(seed: u64) -> (Vec<String>, u64, u64) {
    let mut s = Scene::with_vfo_b(14_300_000);
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut roll = move |n: u64| {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x >> 11) % n
    };
    let (mut bad, mut keys, mut waiting) = (Vec::new(), 0, 0);
    // Every offset is asked once, so a line on the wire names its press.
    let mut asked: Vec<(char, i32, u32)> = Vec::new();
    let mut b_presses = [0usize; 2];
    let mut xit_waits: Option<(u32, i32)> = None;
    let pool = Arc::clone(&s.pool);
    let mut told = Vec::new();
    for step in 0..60i32 {
        let on = s.eng().settings().active_radio;
        let what = roll(12);
        told.push(format!("{what}@{on}"));
        match what {
            0..=2 => s.to(if on == 0 { s.b_id } else { 0 }),
            3 | 4 => {
                let hz = (1_000 + step * 40) * if roll(2) == 0 { 1 } else { -1 };
                s.eng().request_xit(hz);
                asked.push(('Z', hz, on));
                xit_waits = Some((on, hz));
            }
            5 => {
                let hz = 10 + step;
                s.eng().request_rit(hz);
                asked.push(('J', hz, on));
            }
            6 => {
                let b = roll(3) == 0;
                s.eng().request_vfo(b);
                b_presses[usize::from(on != 0)] += usize::from(b);
            }
            // The switch waits for the pool, with whatever is pressed meanwhile.
            7 => {
                let held = pool.lock().unwrap();
                s.to(if on == 0 { s.b_id } else { 0 });
                let hz = -(5_000 + step);
                if roll(2) == 0 {
                    let to = s.eng().settings().active_radio;
                    s.eng().request_xit(hz);
                    asked.push(('Z', hz, to));
                    xit_waits = Some((to, hz));
                }
                s.polls(1 + roll(2) as usize);
                drop(held);
            }
            // Keyed at its own microphone for a while: XIT and VFO presses wait.
            8 => {
                let r = if on == 0 { &s.a } else { &s.b };
                let mic = Arc::clone(&r.held);
                mic.lock().unwrap().mic_keyed = true;
                s.polls(3);
                if roll(2) == 0 {
                    s.eng().request_vfo(true);
                    b_presses[usize::from(on != 0)] += 1;
                }
                mic.lock().unwrap().mic_keyed = false;
                if roll(2) == 0 {
                    s.to(if on == 0 { s.b_id } else { 0 });
                }
            }
            _ => {}
        }
        // Dropped with the switch, it waits no more.
        let on = s.eng().settings().active_radio;
        xit_waits = xit_waits.filter(|(to, _)| *to == on);
        for _ in 0..roll(4) {
            s.tick(if roll(3) == 0 { 1_000.0 } else { 20.0 });
        }
        if roll(2) == 0 {
            continue;
        }
        let on = s.eng().settings().active_radio;
        let before = (s.a.keyed(), s.b.keyed());
        s.eng().set_ptt(true);
        s.tick(20.0);
        s.tick(20.0);
        let radio = s.eng().snapshot().radio;
        let judged = (radio.dial_mhz * 1e6).round() as i64 + i64::from(radio.xit_hz);
        let after = (s.a.keyed(), s.b.keyed());
        s.eng().set_ptt(false);
        s.tick(20.0);
        let (this, other) = if on == 0 {
            (&after.0[before.0.len()..], after.1.len() - before.1.len())
        } else {
            (&after.1[before.1.len()..], after.0.len() - before.0.len())
        };
        if other > 0 {
            bad.push(format!("step {step}: the radio not in use was keyed"));
        }
        let r = if on == 0 { &s.a } else { &s.b };
        let waits = xit_waits.is_some_and(|(to, hz)| to == on && !r.got(&format!("Z {hz}")));
        for &hz in this {
            if waits {
                waiting += 1;
                continue;
            }
            keys += 1;
            if hz != judged {
                bad.push(format!(
                    "step {step}: radio {on} keyed on {hz}, shown and judged {judged}; {}",
                    told.join(" ")
                ));
            }
        }
    }
    // Everything asked for went to its radio, or to none.
    for (i, r) in [&s.a, &s.b].into_iter().enumerate() {
        let sets = r.sets(0);
        for &(c, hz, to) in &asked {
            if usize::from(to != 0) != i && sets.contains(&format!("{c} {hz}")) {
                bad.push(format!("radio {i} got {c} {hz}, asked of the other"));
            }
        }
        for off in ["Z 0", "J 0"] {
            if sets.iter().any(|l| l == off) {
                bad.push(format!("radio {i} got {off}, and nobody asked for it"));
            }
        }
        let b = sets.iter().filter(|l| *l == "V VFOB").count();
        if b > b_presses[i] {
            bad.push(format!(
                "radio {i} got VFO B {b} times, pressed {}",
                b_presses[i]
            ));
        }
    }
    // …and each radio is as it is shown.
    for id in [0, s.b_id] {
        if s.eng().settings().active_radio != id {
            s.to(id);
        }
        s.polls(6);
        let r = s.eng().snapshot().radio;
        let h = if id == 0 { &s.a } else { &s.b }.held.lock().unwrap();
        let (shown, has) = ((r.xit_hz, r.rit_hz), (h.xit as i32, h.rit as i32));
        if shown != has {
            bad.push(format!(
                "radio {id} is shown with XIT, RIT {shown:?} and has {has:?}"
            ));
        }
    }
    (bad, keys, waiting)
}

/// A TUNE AT REDUCED POWER, AND THE RADIO CHANGED IN IT: the hand-over itself gives the radio left its own power
/// back, once, behind its unkey and behind a VOX off still owed. The radio changed to is sent no power.
#[test]
fn a_radio_changed_in_a_tune_gets_its_power_back_from_the_hand_over() {
    for vox in [false, true] {
        let mut s = Scene::new();
        {
            let mut e = s.eng();
            let mut set = e.settings().clone();
            set.tune_power_pct = Some(10);
            e.apply_settings(set);
            e.set_rf_power(0.5);
            e.set_tx_enabled(true);
        }
        s.polls(4);
        let mark = s.a.mark();
        s.eng().set_tune(true);
        for _ in 0..10 {
            s.tick(20.0);
        }
        assert_eq!(s.a.keyed().len(), 1, "premise: tuning");
        assert_eq!(s.a.sets(mark), ["L RFPOWER 0.100"], "premise");
        if vox {
            s.eng().request_rig_func("vox", false);
        }
        let (mark, mark_b) = (s.a.mark(), s.b.mark());
        s.to(s.b_id);
        s.tick(20.0);
        let left: Vec<String> = s.a.log.lock().unwrap()[mark..]
            .iter()
            .map(|(_, l)| l.clone())
            .collect();
        let at = |line: &str| left.iter().position(|l| l == line);
        let back = at("L RFPOWER 0.500").unwrap_or_else(|| panic!("not given back: {left:?}"));
        assert!(at("T 0").is_some_and(|off| off < back), "{left:?}");
        assert_eq!(at("U VOX 0").is_some_and(|off| off < back), vox, "{left:?}");
        s.polls(6);
        let power = |r: &Radio, mark| {
            let sent = r.sets(mark);
            sent.into_iter()
                .filter(|l| l.starts_with("L RFPOWER"))
                .count()
        };
        assert_eq!((power(&s.a, mark), power(&s.b, mark_b)), (1, 0));
    }
}
