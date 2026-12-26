//! A RADIO ON ONE OF ITS OWN MEMORY CHANNELS, SPLIT OFF, with "Follow the radio's split" on.
//! Hamlib 4.6.5 and 4.7.1, asked of an FT-991 in memory mode with `FT0;`, answer `s` with
//! "1 / MEM" and `i` with VFO B's dial (measured with the real rigctld). Nothing
//! transmits there, so the transmit frequency is unknown and the key is refused.

use super::*;
use std::io::{BufRead, BufReader, Write};
use tempo_app::settings::SplitMode;

struct Mem {
    dial: u64,
    vfo_b: u64,
    split: &'static str,
    /// Run once as the split is asked for, before it is answered.
    as_asked: Option<Box<dyn FnOnce() + Send>>,
}

fn rigctld(radio: Arc<Mutex<Mem>>, log: Arc<Mutex<Vec<String>>>) -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let (radio, log) = (Arc::clone(&radio), Arc::clone(&log));
            std::thread::spawn(move || {
                for line in BufReader::new(stream.try_clone().unwrap()).lines() {
                    let Ok(line) = line else { return };
                    if line == "s" {
                        let run = radio.lock().unwrap().as_asked.take();
                        if let Some(run) = run {
                            run();
                        }
                    }
                    let reply = {
                        let r = radio.lock().unwrap();
                        match line.as_str() {
                            "\\dump_caps" => "Can get VFO:\tY\nTargetable features: FREQ\n\
                                Can get Split VFO:\tY\nCan get Split Freq:\tY\n"
                                .to_string(),
                            "v" => "VFOA\n".to_string(),
                            "f" => format!("{}\n", r.dial),
                            "m" => "FM\n16000\n".to_string(),
                            "t" => "0\n".to_string(),
                            "s" => r.split.to_string(),
                            "i" if r.split.starts_with('1') => format!("{}\n", r.vfo_b),
                            "i" => "0\n".to_string(),
                            _ => "RPRT 0\n".to_string(),
                        }
                    };
                    log.lock().unwrap().push(line);
                    if stream.write_all(reply.as_bytes()).is_err() {
                        return;
                    }
                }
            });
        }
    });
    addr
}

#[derive(Debug, PartialEq)]
struct Judged {
    allowed: bool,
    mhz: Option<f64>,
    on_memory: bool,
}

fn engine_judged(engine: &Mutex<Engine>) -> Judged {
    let e = engine.lock().unwrap();
    let radio = e.snapshot().radio;
    Judged {
        allowed: e.tx_allowed(),
        mhz: radio.tx_emission_mhz,
        on_memory: radio.tx_locked_on_memory,
    }
}

/// 20 s of the loop: a Technician on Phone FM. The same with Split Operation = Rig, whose reads take
/// another road through the loop.
fn judged(follow: bool, dial: u64, vfo_b: u64, split: &'static str) -> Judged {
    let [none, rig] = [SplitMode::None, SplitMode::Rig].map(|mode| {
        let (engine, addr, log, _) = station(follow, mode, dial, vfo_b, split);
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, |s| {
            s.cat_ok = Some(true);
            s.rig_keyed = false;
        });
        let asked = log.lock().unwrap().iter().any(|l| l == "s");
        assert_eq!(
            asked,
            follow || mode == SplitMode::Rig,
            "control: the split is read when it is followed"
        );
        engine_judged(&engine)
    });
    assert_eq!(none, rig, "Split Operation None and Rig");
    none
}

type Station = (
    Arc<Mutex<Engine>>,
    String,
    Arc<Mutex<Vec<String>>>,
    Arc<Mutex<Mem>>,
);

fn station(
    follow: bool,
    split_mode: SplitMode,
    dial: u64,
    vfo_b: u64,
    split: &'static str,
) -> Station {
    let radio = Arc::new(Mutex::new(Mem {
        dial,
        vfo_b,
        split,
        as_asked: None,
    }));
    let log = Arc::new(Mutex::new(Vec::new()));
    let addr = rigctld(Arc::clone(&radio), Arc::clone(&log));
    let engine = engine_on(1035);
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.split_detect_enabled = follow;
        s.split_mode = split_mode;
        e.apply_settings(s);
        e.set_license_class("technician");
        e.set_operating_mode("phone", false);
        let band = if dial > 100_000_000 { "2m" } else { "40m" };
        e.set_frequency(dial as f64 / 1e6, band, "FM");
    }
    (engine, addr, log, radio)
}

#[test]
fn controls_the_radio_on_its_vfo() {
    let (a, b) = (146_520_000, 7_568_800);
    assert!(
        judged(true, a, b, "0\nVFOA\n").allowed,
        "split off: the dial is judged"
    );
    assert!(
        !judged(true, a, b, "1\nVFOB\n").allowed,
        "a real split on B is refused"
    );
    assert!(
        judged(false, a, b, "1\nMEM\n").allowed,
        "not followed: the dial is judged"
    );
}

/// ⛔ VFO B is not where a radio on a memory channel transmits: a legal one opens nothing.
#[test]
fn a_legal_vfo_b_opens_no_key_on_a_memory_channel_outside_the_licence() {
    assert!(
        !judged(false, 7_200_000, 146_550_000, "1\nMEM\n").allowed,
        "control"
    );
    assert!(!judged(true, 7_200_000, 146_550_000, "1\nMEM\n").allowed);
}

/// VFO B outside the licence is not what refuses 146.520 on a memory channel: the transmit
/// frequency is unknown, and the screen says that instead of naming the licence or VFO B.
#[test]
fn a_memory_channel_is_refused_as_unknown_and_not_for_vfo_b() {
    let got = judged(true, 146_520_000, 7_568_800, "1\nMEM\n");
    assert!(!got.allowed, "unknown is refused");
    assert_ne!(
        got.mhz,
        Some(7.5688),
        "judged on VFO B, where nothing transmits"
    );
    assert!(got.on_memory, "the lock says why");
    let real = judged(true, 146_520_000, 7_568_800, "1\nVFOB\n");
    assert!(
        !real.on_memory,
        "control: a split on VFO B is the licence's own refusal"
    );
    let open = judged(false, 146_520_000, 7_568_800, "1\nMEM\n");
    assert!(open.allowed && !open.on_memory, "control: not followed");
}

/// "Follow the radio's split" switched off on a memory channel ends the lock at once, and for good:
/// transmit is judged on the dial, as on a station that never followed the radio, so a dial outside
/// the licence stays refused. A real split read at the radio is not forgotten: it still refuses.
#[test]
fn switching_follow_off_ends_the_memory_lock_and_judges_the_dial() {
    const OFF: usize = 1_000;
    let (legal, outside) = (146_520_000, 7_200_000);
    for (dial, vfo_b, split, ends) in [
        (legal, 7_568_800, "1\nMEM\n", true),
        (legal, 146_550_000, "1\nMEM\n", true),
        (outside, 146_550_000, "1\nMEM\n", true),
        (legal, 7_568_800, "1\nVFOB\n", false),
    ] {
        let (engine, addr, ..) = station(true, SplitMode::None, dial, vfo_b, split);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (eng, told, mut tick) = (Arc::clone(&engine), Arc::clone(&seen), 0);
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 2 * OFF, move |s| {
            s.cat_ok = Some(true);
            s.rig_keyed = false;
            tick += 1;
            if tick == OFF {
                told.lock().unwrap().push(engine_judged(&eng));
                let mut e = eng.lock().unwrap();
                let mut c = e.settings().clone();
                c.split_detect_enabled = false;
                e.apply_settings(c);
                drop(e);
                told.lock().unwrap().push(engine_judged(&eng));
            }
        });
        let what = format!("dial {dial}, VFO B {vfo_b}, {split:?}");
        let never = judged(false, dial, vfo_b, split);
        let seen = seen.lock().unwrap();
        assert!(!seen[0].allowed, "{what}: refused while followed");
        assert_eq!(seen[0].on_memory, ends, "{what}");
        for after in [&seen[1], &engine_judged(&engine)] {
            if ends {
                assert_eq!(*after, never, "{what}: as if never followed");
                assert_eq!(after.mhz, Some(dial as f64 / 1e6), "{what}: the dial");
                assert_eq!(after.allowed, dial == legal, "{what}");
            } else {
                assert!(!after.allowed, "{what}: a real split");
            }
        }
    }
}

/// ⛔ A split Nexus set, which the radio took, does not open a key once the radio says it is on a
/// memory channel. CONTROL: with any other answer the split is judged as before.
#[test]
fn a_memory_channel_refuses_over_a_split_nexus_confirmed() {
    for (split, allowed) in [("1\nVFOB\n", true), ("1\nMEM\n", false)] {
        let (engine, addr, ..) = station(true, SplitMode::None, 7_200_000, 146_550_000, split);
        let (eng, mut tick) = (Arc::clone(&engine), 0);
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, move |s| {
            s.cat_ok = Some(true);
            s.rig_keyed = false;
            tick += 1;
            if tick == 400 {
                eng.lock().unwrap().rig_split_applied(146_550_000);
            }
        });
        assert_eq!(engine_judged(&engine).allowed, allowed, "{split:?}");
    }
}

/// An ATU press taken while transmit was allowed, and the radio's word that it is on a memory
/// channel read before the press was sent: it is not sent, and the reason is the memory channel.
#[test]
fn an_atu_press_overtaken_by_the_memory_channel_says_so() {
    let (engine, addr, log, radio) =
        station(true, SplitMode::None, 146_520_000, 7_568_800, "1\nMEM\n");
    let (eng, pressed) = (Arc::clone(&engine), Arc::new(Mutex::new(None)));
    let press = Arc::clone(&pressed);
    radio.lock().unwrap().as_asked = Some(Box::new(move || {
        let mut e = eng.lock().unwrap();
        e.observe_rig_tuner(Some(false), true);
        *press.lock().unwrap() = Some(e.atu_tune());
    }));
    ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, |s| {
        s.cat_ok = Some(true);
        s.rig_keyed = false;
    });
    assert_eq!(*pressed.lock().unwrap(), Some(Ok(())), "premise: accepted");
    assert!(
        !log.lock().unwrap().iter().any(|l| l.starts_with("U TUNER")),
        "the radio was asked to tune"
    );
    let failed = engine.lock().unwrap().snapshot().radio.atu_failed;
    let why = failed.and_then(|f| f.why).expect("the press says why");
    assert!(why.contains("on a memory channel"), "{why}");
    assert!(!why.contains("license"), "{why}");
}
