//! THE REPEATER TONE SWITCHED ON, THROUGH THE RADIO LOOP: what reaches a Hamlib radio when a
//! channel with a CTCSS tone is tuned, and when one without is.
//!
//! Hamlib's tone command (`C`) means two things. Its Yaesu drivers set the tone AND switch it on
//! (`C 0` switches it off). Its Icom and Kenwood drivers only set the tone's frequency; the switch
//! is a function of its own, `U TONE <0|1>`, and `C 0` sends a tone of 0.0 Hz (Icom) or a tone number
//! past the end of the radio's list (Kenwood). Read in Hamlib 4.7.1: `icom_set_ctcss_tone`,
//! `kenwood_set_ctcss_tone_tn`, `newcat_set_ctcss_tone`, `ft857_set_ctcss_tone`. That a real Icom
//! refuses the 0.0 Hz is an assumption of the radio below, not a reading.

use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

/// The lines of `rigctl -m <model> -u` (Hamlib 4.7.1) this turns on, verbatim (line ends aside).
const IC705: &str = "Caps dump for model: 3085\nModel name:\tIC-705\nMfg name:\tIcom\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL SBKIN FBKIN ANF NR MON MN LOCK RIT SCOPE TUNER XIT \
    TRANSCEIVE SPECTRUM SPECTRUM_HOLD SEND_MORSE SEND_VOICE_MEM OVF_STATUS \n";
const TS2000: &str = "Caps dump for model: 2014\nModel name:\tTS-2000\nMfg name:\tKenwood\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL FBKIN ANF NR MON LOCK BC RIT TUNER XIT BC2 \n";
/// A Kenwood whose driver has no tone switch to offer.
const TS590SG: &str = "Caps dump for model: 2037\nModel name:\tTS-590SG\nMfg name:\tKenwood\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX FBKIN NR MON LOCK BC RIT TUNER XIT BC2 \n";
/// A Yaesu lists TONE as well, though its `C` already switches the tone.
const FT991: &str = "Caps dump for model: 1035\nModel name:\tFT-991\nMfg name:\tYaesu\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL FBKIN ANF NR APF MON MN LOCK RIT TUNER XIT CSQL \n";
/// Nexus's own CI-V daemon's answer to `\dump_caps`.
const NEXUS_CIV: &str = "RPRT -11\n";

/// How the radio behind `rigctld` takes `C`.
#[derive(Clone, Copy, PartialEq)]
enum Takes {
    /// Icom: the frequency only; tone 0 is refused (assumed).
    Icom,
    /// Kenwood: the frequency only; tone 0 is taken as a number past the list.
    Kenwood,
    /// Yaesu, and Nexus's own CI-V: the frequency and the switch.
    Both,
}

#[derive(Default)]
struct Heard {
    lines: Vec<String>,
    shift: String,
    offset: String,
    tone_tenths: u32,
    tone_on: bool,
}

/// A radio behind a `rigctld`: keeps what it is told, and answers `RPRT -9` to a line starting with
/// `refuse`. A `caps` of "" never answers `\dump_caps`.
struct Radio {
    heard: Arc<Mutex<Heard>>,
    refuse: Arc<Mutex<Option<&'static str>>>,
    ptt: Arc<AtomicBool>,
    addr: String,
}

fn radio(takes: Takes, caps: &'static str) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let r = Radio {
        heard: Arc::default(),
        refuse: Arc::default(),
        ptt: Arc::default(),
        addr,
    };
    let (heard, refuse, ptt) = (r.heard.clone(), r.refuse.clone(), r.ptt.clone());
    std::thread::spawn(move || {
        let (mut dial, mut mode) = (145_310_000u64, "FM".to_string());
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            let Ok(mut out) = stream.try_clone() else {
                continue;
            };
            for line in BufReader::new(stream).lines() {
                let Ok(l) = line else { break };
                let mut h = heard.lock().unwrap();
                h.lines.push(l.clone());
                let ok = "RPRT 0\n".to_string();
                let (verb, rest) = l.split_once(' ').unwrap_or((l.as_str(), ""));
                let reply = match (verb, rest) {
                    _ if refuse.lock().unwrap().is_some_and(|r| l.starts_with(r)) => {
                        "RPRT -9\n".to_string()
                    }
                    ("\\dump_caps", _) => caps.to_string(),
                    ("f", _) => format!("{dial}\n"),
                    ("m", _) => format!("{mode}\n15000\n"),
                    ("t", _) => format!("{}\n", u8::from(ptt.load(Ordering::SeqCst))),
                    ("F", hz) => {
                        dial = hz.parse().unwrap();
                        ok
                    }
                    ("M", m) => {
                        mode = m.split(' ').next().unwrap().to_string();
                        ok
                    }
                    ("R", s) => {
                        h.shift = s.to_string();
                        ok
                    }
                    ("O", hz) => {
                        h.offset = hz.to_string();
                        ok
                    }
                    ("C", "0") if takes == Takes::Icom => "RPRT -9\n".to_string(),
                    ("C", tenths) => {
                        h.tone_tenths = tenths.parse().unwrap();
                        if takes == Takes::Both {
                            h.tone_on = h.tone_tenths > 0;
                        }
                        ok
                    }
                    ("U", f) if f.starts_with("TONE ") => {
                        h.tone_on = f == "TONE 1";
                        ok
                    }
                    ("l" | "u" | "s" | "v", _) => "RPRT -11\n".to_string(),
                    _ => ok,
                };
                drop(h);
                if out.write_all(reply.as_bytes()).is_err() {
                    break;
                }
            }
        }
    });
    r
}

/// The radio loop on `radio`, opened as `model`, in FM on a 2 m repeater: minus 600 kHz, 103.5 Hz.
struct Scene {
    radio: Radio,
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    rig: Rig,
    backend: MockBackend,
    t: f64,
}

impl Scene {
    fn new(model: u32, takes: Takes, caps: &'static str) -> Self {
        Self::on(model, radio(takes, caps))
    }
    fn on(model: u32, radio: Radio) -> Self {
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        engine.lock().unwrap().set_license_class("extra");
        let mut state = loop_state_for(&engine);
        state.rx_ranges_probed = true;
        state.tuner_probed = true;
        let mut rig = Rig::rigctld(&radio.addr);
        let opened = Transport::from_settings(&Settings {
            rig_model: model,
            ..test_settings()
        });
        assert_eq!(probe_cat(&mut rig, &opened).ok, Some(true));
        let mut s = Scene {
            radio,
            engine,
            state,
            rig,
            backend: MockBackend::new(),
            t: 0.0,
        };
        s.repeater();
        s
    }
    fn repeater(&mut self) {
        let mut e = self.engine.lock().unwrap();
        e.repeater_tune(145.310, "minus", 600_000, 103.5).unwrap();
    }
    fn channel_without_a_tone(&mut self) {
        self.engine.lock().unwrap().sstv_tune(145.800, "2m", "FM");
    }
    fn steps(&mut self, n: usize) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        for _ in 0..n {
            self.t += 500.0;
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    self.t,
                    &mut ra,
                    &mut rr,
                    &mut station,
                )
                .unwrap();
        }
    }
    fn mark(&self) -> usize {
        self.radio.heard.lock().unwrap().lines.len()
    }
    /// The shift, offset, tone and tone-switch lines sent since `from`, in order.
    fn sent(&self, from: usize) -> Vec<String> {
        self.radio.heard.lock().unwrap().lines[from..]
            .iter()
            .filter(|l| {
                ["R ", "O ", "C ", "U TONE", "U TSQL"]
                    .iter()
                    .any(|p| l.starts_with(p))
            })
            .cloned()
            .collect()
    }
    /// How often the capability list was asked for ahead of a repeater push; the poll asks for the
    /// same list on its own account.
    fn asked_caps(&self) -> usize {
        let h = self.radio.heard.lock().unwrap();
        h.lines
            .windows(2)
            .filter(|w| w[0] == "\\dump_caps" && w[1].starts_with("R "))
            .count()
    }
    /// The tone the radio sends: its frequency in tenths of Hz, or `None` with the tone off.
    fn tone(&self) -> Option<u32> {
        let h = self.radio.heard.lock().unwrap();
        h.tone_on.then_some(h.tone_tenths)
    }
    fn cat_detail(&self) -> String {
        self.engine.lock().unwrap().snapshot().radio.cat_detail
    }
}

/// ⭐ An Icom and a Kenwood transmit the repeater's tone: its frequency first, then the switch. A
/// channel with no tone switches it off and never sends tone 0; the next repeater has it on again.
#[test]
fn an_icom_and_a_kenwood_have_the_tone_on_after_a_repeater_and_off_after_a_channel_without_one() {
    // 2 = NET rigctl: the shared rigctld's own list says which radio it drives.
    for (model, takes, caps) in [
        (3085, Takes::Icom, IC705),
        (2014, Takes::Kenwood, TS2000),
        (2, Takes::Icom, IC705),
    ] {
        let mut s = Scene::new(model, takes, caps);
        s.steps(4);
        assert_eq!(
            s.sent(0),
            ["R -", "O 600000", "C 1035", "U TONE 1"],
            "model {model}: the repeater"
        );
        assert_eq!(s.tone(), Some(1035), "model {model}: 103.5 Hz is on");

        let mark = s.mark();
        s.channel_without_a_tone();
        s.steps(4);
        assert_eq!(
            s.sent(mark),
            ["R None", "U TONE 0"],
            "model {model}: the channel"
        );
        assert_eq!(s.tone(), None, "model {model}: the tone is off");
        assert!(
            !s.cat_detail().contains("repeater shift/offset/tone"),
            "model {model}: nothing was refused: {}",
            s.cat_detail()
        );

        s.repeater();
        s.steps(4);
        assert_eq!(s.tone(), Some(1035), "model {model}: on again");
        assert_eq!(s.asked_caps(), 1, "model {model}: asked once a connection");
    }
}

/// Every radio whose `C` already switches the tone, and one with no switch to offer, is sent the
/// lines it always was, whichever way Nexus reaches it.
#[test]
fn a_yaesu_nexus_s_own_civ_and_a_radio_with_no_tone_switch_are_sent_what_they_always_were() {
    for (what, model, takes, caps) in [
        ("FT-991", 1035, Takes::Both, FT991),
        ("FT-991 behind NET rigctl", 2, Takes::Both, FT991),
        ("Nexus's own CI-V", 3081, Takes::Both, NEXUS_CIV),
        ("a shared server that never answers", 2, Takes::Both, ""),
        ("TS-590SG", 2037, Takes::Kenwood, TS590SG),
    ] {
        let mut s = Scene::new(model, takes, caps);
        s.steps(4);
        s.channel_without_a_tone();
        s.steps(4);
        assert_eq!(
            s.sent(0),
            ["R -", "O 600000", "C 1035", "R None", "C 0"],
            "{what}"
        );
        if model == 1035 {
            assert_eq!(s.asked_caps(), 0, "{what}: not even the question");
        }
    }
}

/// A refused switch is not booked as done: it is sent again, up to the same limit as a refused
/// tone, and then the CAT status says so. The shift and the offset stand all the same.
#[test]
fn a_refused_tone_switch_is_retried_and_said_and_costs_neither_shift_nor_offset() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    *s.radio.refuse.lock().unwrap() = Some("U TONE");
    s.steps(10);
    let tries = s.sent(0).iter().filter(|l| *l == "U TONE 1").count();
    assert_eq!(tries, FM_PUSH_MISS_LIMIT as usize, "{:?}", s.sent(0));
    assert!(
        s.cat_detail().contains("repeater shift/offset/tone"),
        "{}",
        s.cat_detail()
    );
    {
        let h = s.radio.heard.lock().unwrap();
        assert_eq!((h.shift.as_str(), h.offset.as_str()), ("-", "600000"));
    }

    // Refused once, taken the next time: the tone ends up on and nothing more is sent.
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    *s.radio.refuse.lock().unwrap() = Some("U TONE");
    s.steps(1);
    *s.radio.refuse.lock().unwrap() = None;
    s.steps(6);
    assert_eq!(s.tone(), Some(1035));
    let tries = s.sent(0).iter().filter(|l| *l == "U TONE 1").count();
    assert_eq!(tries, 2, "{:?}", s.sent(0));
}

/// A tone frequency the radio refused is never switched on: the radio would send whatever tone it
/// held before.
#[test]
fn a_refused_tone_frequency_is_not_switched_on() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    *s.radio.refuse.lock().unwrap() = Some("C ");
    s.steps(10);
    let sent = s.sent(0);
    let tries = sent.iter().filter(|l| *l == "C 1035").count();
    assert_eq!(tries, FM_PUSH_MISS_LIMIT as usize, "control: {sent:?}");
    assert!(!sent.iter().any(|l| l.starts_with("U TONE")), "{sent:?}");
}

/// A capability question nobody answered is not "no switch": the repeater is sent again, so the
/// tone is never booked as on when Nexus does not know that it is.
#[test]
fn an_unanswered_capability_question_does_not_book_the_tone_as_on() {
    let mut s = Scene::new(3085, Takes::Icom, "");
    s.steps(10);
    assert_eq!(s.asked_caps(), FM_PUSH_MISS_LIMIT as usize);
    assert!(
        s.cat_detail().contains("repeater shift/offset/tone"),
        "{}",
        s.cat_detail()
    );
}

/// ⛔ While the operator is transmitting, at the radio's own mic or with the app's PTT, a radio with
/// a tone switch of its own is asked nothing and told nothing: the repeater waits for the unkey.
#[test]
fn nothing_about_the_tone_is_sent_while_the_operator_transmits() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.steps(4);
    let mark = s.mark();
    s.radio.ptt.store(true, Ordering::SeqCst);
    s.state.rig_keyed = true;
    s.channel_without_a_tone();
    s.steps(4);
    assert!(s.state.rig_keyed, "scene: still keyed at the radio");
    assert_eq!(s.sent(mark), Vec::<String>::new(), "keyed at the radio");
    s.radio.ptt.store(false, Ordering::SeqCst);
    s.state.rig_keyed = false;
    s.steps(4);
    assert_eq!(s.sent(mark), ["R None", "U TONE 0"], "after the unkey");

    // …and the first repeater of a connection, whose capability question is still to come.
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.radio.ptt.store(true, Ordering::SeqCst);
    s.state.rig_keyed = true;
    s.steps(4);
    assert_eq!(
        (s.sent(0), s.asked_caps()),
        (vec![], 0),
        "keyed from the start"
    );
    s.radio.ptt.store(false, Ordering::SeqCst);
    s.state.rig_keyed = false;
    s.steps(4);
    assert_eq!(s.tone(), Some(1035));
}
