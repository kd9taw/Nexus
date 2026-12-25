//! A RADIO ON ONE OF ITS OWN MEMORY CHANNELS, SPLIT OFF, with "Follow the radio's split" on.
//! Hamlib 4.6.5 and 4.7.1, asked of an FT-991 in memory mode with `FT0;`, answer `s` with
//! "1 / MEM" and `i` with VFO B's dial (measured with the real rigctld). Nothing
//! transmits there, so the transmit frequency is unknown and the key is refused.

use super::*;
use std::io::{BufRead, BufReader, Write};

struct Mem {
    dial: u64,
    vfo_b: u64,
    split: &'static str,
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

struct Judged {
    allowed: bool,
    mhz: Option<f64>,
    on_memory: bool,
}

/// 20 s of the loop: a Technician on Phone FM.
fn judged(follow: bool, dial: u64, vfo_b: u64, split: &'static str) -> Judged {
    let radio = Arc::new(Mutex::new(Mem { dial, vfo_b, split }));
    let log = Arc::new(Mutex::new(Vec::new()));
    let addr = rigctld(Arc::clone(&radio), Arc::clone(&log));
    let engine = engine_on(1035);
    {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.split_detect_enabled = follow;
        e.apply_settings(s);
        e.set_license_class("technician");
        e.set_operating_mode("phone", false);
        let band = if dial > 100_000_000 { "2m" } else { "40m" };
        e.set_frequency(dial as f64 / 1e6, band, "FM");
    }
    ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, |s| {
        s.cat_ok = Some(true);
        s.rig_keyed = false;
    });
    let asked = log.lock().unwrap().iter().any(|l| l == "s");
    assert_eq!(
        asked, follow,
        "control: the split is read when it is followed"
    );
    let e = engine.lock().unwrap();
    let radio = e.snapshot().radio;
    Judged {
        allowed: e.tx_allowed(),
        mhz: radio.tx_emission_mhz,
        on_memory: radio.tx_locked_on_memory,
    }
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
