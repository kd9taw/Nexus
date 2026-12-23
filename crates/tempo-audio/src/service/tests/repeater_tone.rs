//! THE REPEATER TONE SWITCHED ON, THROUGH THE RADIO LOOP: what reaches a Hamlib radio when a
//! channel with a CTCSS tone is tuned, and when one without is.
//!
//! Hamlib's tone command (`C`) means two things. Its Yaesu drivers set the tone AND switch it on
//! (`C 0` switches it off). Its Icom and Kenwood drivers only set the tone's frequency; the switch
//! is a function of its own, `U TONE <0|1>`, and `C 0` sends a tone of 0.0 Hz (Icom) or a tone number
//! past the end of the radio's list (Kenwood). Read in Hamlib 4.7.1: `icom_set_ctcss_tone`,
//! `kenwood_set_ctcss_tone_tn`, `newcat_set_ctcss_tone`, `ft857_set_ctcss_tone`. That a real Icom
//! refuses the 0.0 Hz is an assumption of the radio below, not a reading.
//!
//! One radio also switches its tone off by itself when its frequency is written: the IC-705, by the
//! comment in `icom_set_freq` ("IC-705 as of 2024-02-01 turn off TONE on freq change"). The radio
//! below does so when its capability list is the IC-705's.

use super::*;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

/// The lines of `rigctl -m <model> -u` (Hamlib 4.7.1) this turns on, verbatim (line ends aside).
const IC705: &str = "Caps dump for model: 3085\nModel name:\tIC-705\nMfg name:\tIcom\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL SBKIN FBKIN ANF NR MON MN LOCK RIT SCOPE TUNER XIT \
    TRANSCEIVE SPECTRUM SPECTRUM_HOLD SEND_MORSE SEND_VOICE_MEM OVF_STATUS \n";
const IC7100: &str = "Caps dump for model: 3070\nModel name:\tIC-7100\nMfg name:\tIcom\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL FBKIN ANF NR MN LOCK VSC AFC SCOPE RESUME TUNER \n";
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
    /// What each key-down went out on: dial, shift, offset, and the tone sent (0 = none).
    overs: Vec<(u64, String, String, u32)>,
}

/// A radio behind a `rigctld`: keeps what it is told, and answers `RPRT -9` to a line starting with
/// `refuse`. A `caps` of "" never answers `\dump_caps`; `cut` stops the list ahead of its functions;
/// `late` is how many unkeys to come it answers past Nexus's deadline.
struct Radio {
    takes: Takes,
    heard: Arc<Mutex<Heard>>,
    refuse: Arc<Mutex<Option<&'static str>>>,
    cut: Arc<AtomicBool>,
    ptt: Arc<AtomicBool>,
    late: Arc<AtomicUsize>,
    addr: String,
}

fn radio(takes: Takes, caps: &'static str) -> Radio {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap().to_string();
    let r = Radio {
        takes,
        heard: Arc::default(),
        refuse: Arc::default(),
        cut: Arc::default(),
        ptt: Arc::default(),
        late: Arc::default(),
        addr,
    };
    let (heard, refuse, ptt) = (r.heard.clone(), r.refuse.clone(), r.ptt.clone());
    let (cut, late) = (r.cut.clone(), r.late.clone());
    let drops_tone = caps.contains("model: 3085\n");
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
                    ("\\dump_caps", _) if cut.load(Ordering::SeqCst) => {
                        caps.split("Set functions:").next().unwrap().to_string()
                    }
                    ("\\dump_caps", _) => caps.to_string(),
                    ("f", _) => format!("{dial}\n"),
                    ("m", _) => format!("{mode}\n15000\n"),
                    ("t", _) => format!("{}\n", u8::from(ptt.load(Ordering::SeqCst))),
                    ("T", key) if key != "0" => {
                        let tone = if h.tone_on { h.tone_tenths } else { 0 };
                        let over = (dial, h.shift.clone(), h.offset.clone(), tone);
                        h.overs.push(over);
                        ok
                    }
                    ("F", hz) => {
                        dial = hz.parse().unwrap();
                        h.tone_on &= !drops_tone;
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
                if l == "T 0" && late.load(Ordering::SeqCst) > 0 {
                    late.fetch_sub(1, Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(4_000));
                }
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
    /// Another repeater, with the shift, the offset and the tone of the first one.
    fn next_repeater_with_the_same_tone(&mut self) {
        let mut e = self.engine.lock().unwrap();
        e.repeater_tune(145.330, "minus", 600_000, 103.5).unwrap();
    }
    fn channel_without_a_tone(&mut self) {
        self.engine.lock().unwrap().sstv_tune(145.800, "2m", "FM");
    }
    fn steps(&mut self, n: usize) {
        self.steps_of(n, 500.0);
    }
    fn steps_of(&mut self, n: usize, ms: f64) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        for _ in 0..n {
            self.t += ms;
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
    /// An over has ended and the radio refused its unkey once: Nexus owes it another.
    fn owe_an_unkey(&mut self) {
        self.rig.ptt(true).unwrap();
        self.refuse(Some("T 0"));
        assert!(self.rig.ptt(false).is_err());
        self.refuse(None);
        assert!(self.rig.keyed, "scene: the unkey is owed");
    }
    fn refuse(&self, line: Option<&'static str>) {
        *self.radio.refuse.lock().unwrap() = line;
    }
    /// Everything of a repeater push sent since `from` and ahead of the next unkey: the capability
    /// question, shift, offset, tone and switch.
    fn pushed_before_the_unkey(&self, from: usize) -> Vec<String> {
        let h = self.radio.heard.lock().unwrap();
        let lines = &h.lines[from..];
        let unkey = lines.iter().position(|l| l == "T 0");
        lines[..unkey.expect("the unkey was sent again")]
            .iter()
            .filter(|l| {
                ["\\dump_caps", "R ", "O ", "C ", "U TONE"]
                    .iter()
                    .any(|p| l.starts_with(p))
            })
            .cloned()
            .collect()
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

/// ⛔ An unkey the radio refused goes out again before anything of a repeater push does, on every
/// radio: a push is up to five lines, each waiting for its answer, with the transmitter still up.
/// The repeater follows once the radio has taken the unkey.
#[test]
fn an_owed_unkey_goes_out_before_any_of_a_repeater_push() {
    for (model, takes, caps) in [
        (3085, Takes::Icom, IC705),
        (2014, Takes::Kenwood, TS2000),
        (2, Takes::Icom, IC705),
        (1035, Takes::Both, FT991),
    ] {
        // The first FM channel of the connection (its question still to come), and a later one.
        for asked in [false, true] {
            let mut s = Scene::new(model, takes, caps);
            if asked {
                s.steps(4);
                s.channel_without_a_tone();
                s.steps(4);
                s.repeater();
            }
            s.owe_an_unkey();
            let mark = s.mark();
            s.steps(1);
            assert_eq!(
                s.pushed_before_the_unkey(mark),
                Vec::<String>::new(),
                "model {model}, asked before: {asked}"
            );
            assert!(!s.rig.keyed, "model {model}: the radio took it");
            s.steps(4);
            assert_eq!(
                s.tone(),
                Some(1035),
                "model {model}, asked before: {asked}: the repeater follows"
            );
        }
    }
}

/// ⛔ The same from the app's PTT: another repeater picked while it is held, let go, and the radio
/// refuses that unkey, tick after tick. Not one line of the push goes out until it is taken.
#[test]
fn a_repeater_picked_under_the_app_s_ptt_waits_for_an_unkey_the_radio_refuses() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.steps(4);
    s.engine.lock().unwrap().set_ptt(true);
    s.steps(2);
    assert!(s.rig.keyed, "scene: keyed");
    let mark = s.mark();
    {
        let mut e = s.engine.lock().unwrap();
        e.repeater_tune(146.940, "plus", 600_000, 88.5).unwrap();
    }
    s.steps(2);
    s.refuse(Some("T 0"));
    s.engine.lock().unwrap().set_ptt(false);
    s.steps(5);
    assert!(s.rig.keyed, "scene: refused every time");
    assert_eq!(s.sent(mark), Vec::<String>::new(), "the unkey is owed");
    s.refuse(None);
    s.steps(1);
    assert!(!s.rig.keyed, "taken on the next tick");
    assert_eq!(s.sent(mark), Vec::<String>::new(), "the unkey went first");
    s.steps(2);
    assert_eq!(s.sent(mark), ["R +", "O 600000", "C 885", "U TONE 1"]);
    assert_eq!(s.tone(), Some(885));
}

/// Control: under the app's PTT with no unkey owed, a Yaesu is sent a repeater picked mid-over at
/// once, as it always was.
#[test]
fn a_yaesu_is_sent_a_repeater_picked_under_the_app_s_ptt_as_it_always_was() {
    let mut s = Scene::new(1035, Takes::Both, FT991);
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.steps(4);
    s.engine.lock().unwrap().set_ptt(true);
    s.steps(2);
    assert!(s.rig.keyed, "scene: keyed");
    let mark = s.mark();
    {
        let mut e = s.engine.lock().unwrap();
        e.repeater_tune(146.940, "plus", 600_000, 88.5).unwrap();
    }
    s.steps(2);
    assert_eq!(s.sent(mark), ["R +", "O 600000", "C 885"]);
}

/// ⭐ An IC-705 switches its tone off when its frequency is written, so the next repeater with the
/// same shift, offset and tone, which is no new push, has it switched on again: the switch alone,
/// once a dial change. Every other radio keeps its tone and is sent nothing.
#[test]
fn the_tone_is_switched_on_again_after_a_dial_change_on_the_radio_that_drops_it() {
    for (what, model, takes, caps, resent) in [
        ("IC-705", 3085, Takes::Icom, IC705, true),
        ("IC-705 behind NET rigctl", 2, Takes::Icom, IC705, true),
        ("IC-7100", 3070, Takes::Icom, IC7100, false),
        ("TS-2000", 2014, Takes::Kenwood, TS2000, false),
        ("FT-991", 1035, Takes::Both, FT991, false),
    ] {
        let mut s = Scene::new(model, takes, caps);
        s.steps(4);
        let mark = s.mark();
        s.next_repeater_with_the_same_tone();
        s.steps(4);
        let on_again: &[&str] = if resent { &["U TONE 1"] } else { &[] };
        assert_eq!(s.sent(mark), on_again, "{what}: the next repeater");
        assert_eq!(s.tone(), Some(1035), "{what}: the tone is on");

        // A channel with no tone has nothing to switch on again, on whatever dial.
        s.channel_without_a_tone();
        s.steps(4);
        let mark = s.mark();
        s.engine.lock().unwrap().sstv_tune(144.500, "2m", "FM");
        s.steps(4);
        let h = s.radio.heard.lock().unwrap();
        assert!(h.lines[mark..].contains(&"F 144500000".into()), "{what}");
        drop(h);
        assert_eq!(s.sent(mark), Vec::<String>::new(), "{what}: no tone");
    }
}

/// ⛔ The tone switched on again waits behind an owed unkey as the push does.
#[test]
fn the_tone_switched_on_again_waits_for_an_owed_unkey() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.steps(4);
    s.next_repeater_with_the_same_tone();
    s.owe_an_unkey();
    let mark = s.mark();
    s.steps(1);
    assert_eq!(s.pushed_before_the_unkey(mark), Vec::<String>::new());
    s.steps(2);
    assert_eq!(s.sent(mark), ["U TONE 1"]);
    assert_eq!(s.tone(), Some(1035));
}

/// Refused, the tone switched on again is retried to the same limit as a push, and then said.
#[test]
fn a_tone_the_radio_will_not_switch_on_again_is_retried_and_said() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.steps(4);
    let mark = s.mark();
    s.refuse(Some("U TONE"));
    s.next_repeater_with_the_same_tone();
    s.steps(10);
    assert_eq!(s.sent(mark), ["U TONE 1"; FM_PUSH_MISS_LIMIT as usize]);
    assert!(
        s.cat_detail().contains("repeater shift/offset/tone"),
        "{}",
        s.cat_detail()
    );
}

/// A capability list cut short ahead of its functions line has not answered, also from a shared
/// server: the question is asked again, and the tone goes on.
#[test]
fn a_capability_list_cut_short_is_asked_again() {
    for model in [3085, 2] {
        let mut s = Scene::new(model, Takes::Icom, IC705);
        s.radio.cut.store(true, Ordering::SeqCst);
        s.steps(1);
        assert_eq!(s.asked_caps(), 1, "scene, model {model}: asked");
        assert_eq!(s.tone(), None, "scene, model {model}: cut short");
        s.radio.cut.store(false, Ordering::SeqCst);
        s.steps(4);
        assert_eq!(s.tone(), Some(1035), "model {model}");
        assert_eq!(s.asked_caps(), 2, "model {model}: and no more after that");
    }
}

/// The ways to key again.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Again {
    Ptt,
    Voice,
    Tune,
    Aprs,
    Sstv,
    RemoteMic,
}

const AGAIN: [Again; 6] = [
    Again::Ptt,
    Again::Voice,
    Again::Tune,
    Again::Aprs,
    Again::Sstv,
    Again::RemoteMic,
];

/// A repeater, and what a key-down on it must go out on.
type Machine = (f64, &'static str, i64, f32);
const SAME_BAND: Machine = (146.940, "plus", 600_000, 88.5);
const OTHER_BAND: Machine = (443.500, "plus", 5_000_000, 103.5);
/// The scene's own, already tuned.
const FIRST: Machine = (145.310, "minus", 600_000, 103.5);
/// Its shift, offset and tone on another dial.
const SAME_SETTINGS: Machine = (145.330, "minus", 600_000, 103.5);

fn over_on(m: Machine) -> (u64, String, String, u32) {
    let shift = if m.1 == "plus" { "+" } else { "-" };
    (
        (m.0 * 1e6).round() as u64,
        shift.to_string(),
        m.2.to_string(),
        (m.3 * 10.0).round() as u32,
    )
}

/// The browser's side of the Remote microphone, on the scene's clock.
struct Page {
    hold: tempo_app::remote_control::ptt_hold::PttHold,
    feed: tempo_app::mic::MicFeed,
    _presence: tempo_app::remote_control::transmit::TransmitAuthority,
    origin: Instant,
    seq: u64,
}

impl Page {
    fn open(s: &mut Scene) -> Self {
        let origin = Instant::now() - Duration::from_secs_f64(s.t / 1000.0);
        let hold = tempo_app::remote_control::ptt_hold::PttHold::default();
        let feed = tempo_app::mic::MicFeed::default();
        let presence = tempo_app::remote_control::transmit::TransmitAuthority::default();
        s.state.mono_origin = Some(origin);
        let mut e = s.engine.lock().unwrap();
        e.set_remote_ptt_hold(hold.clone());
        e.set_remote_mic_feed(feed.clone());
        let now = Instant::now();
        let permit = presence.permit(now + Duration::from_secs(60)).unwrap();
        assert!(e.hold_remote_presence(permit, now));
        Page {
            hold,
            feed,
            _presence: presence,
            origin,
            seq: 0,
        }
    }
    /// The page holds its PTT and sends the 20 ms frame due before the scene's next tick.
    fn speak(&mut self, t: f64) {
        let at = self.origin + Duration::from_secs_f64(t / 1000.0);
        self.hold.hold(MIC_PRESS, at);
        self.seq += 1;
        let _ = self.feed.push(tempo_app::mic::MicFrame {
            seq: self.seq,
            media: MIC.samples(20) * (t / 20.0).round() as u64,
            arrived: at,
            samples: vec![0.5; MIC.samples(20) as usize],
        });
    }
}

/// The app's PTT held, another repeater picked, let go, and the unkey not confirmed: then the
/// operator keys again.
struct KeyedAgain {
    s: Scene,
    again: Again,
    page: Option<Page>,
    mark: usize,
}

impl KeyedAgain {
    fn new(again: Again, s: Scene, to: Machine) -> Self {
        Self::after(again, s, to, |s| s.refuse(Some("T 0")))
    }
    /// `unconfirmed` keeps the radio from confirming the unkey.
    fn after(again: Again, mut s: Scene, to: Machine, unconfirmed: fn(&Scene)) -> Self {
        s.in_phone();
        s.steps(4);
        s.engine.lock().unwrap().set_ptt(true);
        s.steps(2);
        assert!(s.rig.keyed, "scene: keyed");
        unconfirmed(&s);
        // A Yaesu is sent a repeater picked under the app's PTT at once, so there it is picked
        // after it.
        let under_the_ptt = s.radio.takes != Takes::Both;
        if under_the_ptt {
            s.pick(to);
            s.steps(1);
        }
        s.engine.lock().unwrap().set_ptt(false);
        s.steps(1);
        if !under_the_ptt {
            s.pick(to);
        }
        Self::owed(again, s)
    }
    /// An unkey owed on a connection whose first repeater is still to be sent.
    fn first_of_a_connection(again: Again, mut s: Scene) -> Self {
        s.in_phone();
        s.rig.ptt(true).unwrap();
        s.refuse(Some("T 0"));
        assert!(s.rig.ptt(false).is_err());
        Self::owed(again, s)
    }
    fn owed(again: Again, mut s: Scene) -> Self {
        assert!(s.rig.keyed, "scene: the unkey is owed");
        // Another band turns transmit off; the operator turns it on again to key.
        let armed = s.engine.lock().unwrap().tx_enabled();
        if !armed {
            s.engine.lock().unwrap().set_tx_enabled(true);
        }
        s.backend.played.clear();
        let mark = s.mark();
        let page = (again == Again::RemoteMic).then(|| Page::open(&mut s));
        let mut k = KeyedAgain {
            s,
            again,
            page,
            mark,
        };
        k.press();
        k
    }
    fn press(&mut self) {
        let mut e = self.s.engine.lock().unwrap();
        match self.again {
            Again::Ptt => e.set_ptt(true),
            Again::Voice => e.send_voice(vec![0.1; 12_000]).expect("it is taken"),
            Again::Tune => e.set_tune(true),
            Again::Aprs => e
                .aprs_beacon(41.88, -87.63, '/', '>', "", &[])
                .expect("it is taken"),
            Again::Sstv => e
                .sstv_send(vec![0.05; 12_000], "Scottie 1".into())
                .expect("it is taken"),
            Again::RemoteMic => {}
        }
    }
    /// The radio loop, a tick of 20 ms at a time, the page's voice arriving with it.
    fn run(&mut self, ticks: usize) {
        for _ in 0..ticks {
            if let Some(page) = self.page.as_mut() {
                page.speak(self.s.t + 20.0);
            }
            self.s.steps_of(1, 20.0);
        }
    }
    /// The key-downs since the press.
    fn overs(&self) -> Vec<(u64, String, String, u32)> {
        let h = self.s.radio.heard.lock().unwrap();
        let before = h.lines[..self.mark]
            .iter()
            .filter(|l| l.starts_with("T ") && *l != "T 0")
            .count();
        h.overs[before..].to_vec()
    }
    fn said(&self) -> bool {
        let radio = self.s.engine.lock().unwrap().snapshot().radio;
        radio.audio_error.as_deref() == Some(REPEATER_NOT_TAKEN.1)
    }
}

impl Scene {
    /// In the Phone cockpit on the scene's repeater, transmit on.
    fn in_phone(&mut self) {
        let mut e = self.engine.lock().unwrap();
        e.set_operating_mode("phone", false);
        e.repeater_tune(145.310, "minus", 600_000, 103.5).unwrap();
        e.set_tx_enabled(true);
    }
    fn pick(&mut self, m: Machine) {
        let mut e = self.engine.lock().unwrap();
        e.repeater_tune(m.0, m.1, m.2, m.3).unwrap();
    }
}

/// ⛔ NO KEY GOES OUT ON THE LAST REPEATER'S SHIFT AND TONE. The dial has moved and the repeater
/// waits for an unkey the radio refuses: whichever way the operator keys again, nothing is keyed or
/// played and the line says why, the unkey goes on being sent every tick, and once it is taken the
/// repeater goes out and then the key.
fn waits_for_the_repeater(mut k: KeyedAgain, what: &str, to: Machine) {
    let what = format!("{what}, {:?}, to {}", k.again, to.0);
    k.run(10);
    assert_eq!(k.overs(), [], "{what}: keyed ahead of the repeater");
    assert!(k.s.backend.played.is_empty(), "{what}: played with no key");
    assert!(k.said(), "{what}: said");
    {
        let h = k.s.radio.heard.lock().unwrap();
        let unkeys = h.lines[k.mark..].iter().filter(|l| *l == "T 0").count();
        assert!(
            unkeys >= 10,
            "{what}: the unkey is sent every tick: {unkeys}"
        );
    }
    k.s.refuse(None);
    k.keys_on(&what, to);
}

impl KeyedAgain {
    fn keys_on(&mut self, what: &str, to: Machine) {
        for _ in 0..40 {
            self.run(1);
            if !self.overs().is_empty() {
                break;
            }
        }
        self.run(1);
        assert_eq!(self.overs().first(), Some(&over_on(to)), "{what}");
        assert!(!self.said(), "{what}: the line goes with the key");
        if self.again != Again::Ptt {
            self.run(20);
            assert!(!self.s.backend.played.is_empty(), "{what}: and is played");
        }
    }
}

/// On the same band and another one, as the first repeater of a connection, and where only the
/// tone's switch is due (the IC-705 dropped the tone with the dial).
fn every_way(again: Again) {
    for (what, model, takes, caps) in [
        ("IC-705", 3085, Takes::Icom, IC705),
        ("TS-2000", 2014, Takes::Kenwood, TS2000),
        ("IC-705 behind NET rigctl", 2, Takes::Icom, IC705),
        ("FT-991", 1035, Takes::Both, FT991),
    ] {
        for to in [SAME_BAND, OTHER_BAND] {
            let k = KeyedAgain::new(again, Scene::new(model, takes, caps), to);
            waits_for_the_repeater(k, what, to);
        }
        let first = KeyedAgain::first_of_a_connection(again, Scene::new(model, takes, caps));
        waits_for_the_repeater(first, &format!("{what}, first"), FIRST);
    }
    let k = KeyedAgain::new(again, Scene::new(3085, Takes::Icom, IC705), SAME_SETTINGS);
    waits_for_the_repeater(k, "IC-705, the switch", SAME_SETTINGS);

    // The unkey answered, but past Nexus's deadline: as owed as a refused one.
    for (what, model, takes, caps) in [
        ("IC-705, late", 3085, Takes::Icom, IC705),
        ("FT-991, late", 1035, Takes::Both, FT991),
    ] {
        let s = Scene::new(model, takes, caps);
        let late = |s: &Scene| s.radio.late.store(1, Ordering::SeqCst);
        let mut k = KeyedAgain::after(again, s, SAME_BAND, late);
        k.keys_on(what, SAME_BAND);
    }
}

#[test]
fn the_app_s_ptt_waits_for_the_repeater() {
    every_way(Again::Ptt);
}

#[test]
fn a_voice_message_waits_for_the_repeater() {
    every_way(Again::Voice);
}

#[test]
fn a_tune_waits_for_the_repeater() {
    every_way(Again::Tune);
}

#[test]
fn an_aprs_beacon_waits_for_the_repeater() {
    every_way(Again::Aprs);
}

#[test]
fn an_sstv_picture_waits_for_the_repeater() {
    every_way(Again::Sstv);
}

#[test]
fn the_remote_microphone_waits_for_the_repeater() {
    every_way(Again::RemoteMic);
}

/// ⛔ Stop TX and letting go win over a key that waits: nothing goes out when the radio is ready.
#[test]
fn a_stop_drops_a_key_that_waits_for_the_repeater() {
    for again in AGAIN {
        for halt in [true, false] {
            let s = Scene::new(3085, Takes::Icom, IC705);
            let mut k = KeyedAgain::new(again, s, SAME_BAND);
            k.run(2);
            {
                let mut e = k.s.engine.lock().unwrap();
                match again {
                    _ if halt => e.halt_tx(),
                    Again::Ptt => e.set_ptt(false),
                    Again::Voice => e.stop_voice(),
                    Again::Tune => e.set_tune(false),
                    Again::Sstv => e.sstv_stop(),
                    Again::RemoteMic | Again::Aprs => {}
                }
            }
            // The page lets go; a beacon has no stop of its own but Stop TX.
            k.page = None;
            if again == Again::Aprs && !halt {
                continue;
            }
            k.run(40);
            k.s.refuse(None);
            k.run(20);
            assert_eq!(k.overs(), [], "{again:?}, halt {halt}");
            assert!(k.s.backend.played.is_empty(), "{again:?}, halt {halt}");
            assert_eq!(k.s.tone(), Some(885), "{again:?}: the repeater follows");
        }
    }
}

/// ⛔ A key does not wait for ever for a radio that never takes the unkey: it is dropped and
/// transmit turned off, so nothing goes out on a press long forgotten.
#[test]
fn a_key_that_waits_too_long_for_the_repeater_is_dropped() {
    for again in AGAIN {
        let s = Scene::new(3085, Takes::Icom, IC705);
        let mut k = KeyedAgain::new(again, s, SAME_BAND);
        k.run(2);
        assert!(
            k.s.engine.lock().unwrap().tx_enabled(),
            "{again:?}: it waits"
        );
        let long_ago = Instant::now().checked_sub(KEY_WAIT_MAX);
        assert!(k.s.state.key_waiting_since.is_some(), "{again:?}: counted");
        k.s.state.key_waiting_since = long_ago;
        k.run(1);
        assert!(!k.s.engine.lock().unwrap().tx_enabled(), "{again:?}");
        assert!(k.said(), "{again:?}: the line stands while it is so");
        k.page = None;
        k.s.refuse(None);
        k.run(20);
        assert_eq!(k.overs(), [], "{again:?}");
        assert!(!k.said(), "{again:?}: and goes with it");
    }
}

/// A voice memory plays on one press: one the radio must not key now is dropped and said, never
/// kept. The radio's own keyer and tuner are behind the same door.
#[test]
fn a_voice_memory_is_not_played_on_the_last_repeater_s_shift() {
    let s = Scene::new(3085, Takes::Icom, IC705);
    let mut k = KeyedAgain::new(Again::Ptt, s, SAME_BAND);
    k.s.engine.lock().unwrap().set_ptt(false);
    assert!(k.s.engine.lock().unwrap().request_voice_mem(1));
    k.run(2);
    assert!(k.said());
    assert!(!k.s.state.may_key_by_command());
    k.s.refuse(None);
    k.run(6);
    assert!(k.s.state.may_key_by_command());
    let h = k.s.radio.heard.lock().unwrap();
    assert!(!h.lines.iter().any(|l| l.contains("send_voice_mem")));
}

/// A repeater the radio refuses holds a key for the push's own tries and no longer: a radio with no
/// repeater commands would never transmit in FM at all. The CAT status says to check the radio.
#[test]
fn a_refused_repeater_holds_a_key_for_its_tries_and_no_longer() {
    for (what, model, takes, caps, refused) in [
        ("IC-705", 3085, Takes::Icom, IC705, "R "),
        ("IC-705", 3085, Takes::Icom, IC705, "U TONE"),
        ("FT-991", 1035, Takes::Both, FT991, "C "),
    ] {
        for for_good in [true, false] {
            let what = format!("{what}, {refused}, for good: {for_good}");
            let mut s = Scene::new(model, takes, caps);
            s.engine.lock().unwrap().set_tx_enabled(true);
            s.steps(4);
            s.pick(SAME_BAND);
            s.refuse(Some(refused));
            s.engine.lock().unwrap().set_ptt(true);
            s.steps(1);
            assert!(!s.rig.keyed, "{what}: the push is tried again first");
            if !for_good {
                s.refuse(None);
            }
            s.steps(FM_PUSH_MISS_LIMIT as usize);
            assert!(s.rig.keyed, "{what}: the key goes out");
            assert_eq!(
                s.cat_detail().contains("repeater shift/offset/tone"),
                for_good,
                "{what}"
            );
            if !for_good {
                let over = s.radio.heard.lock().unwrap().overs[0].clone();
                assert_eq!(over, over_on(SAME_BAND), "{what}");
            }
        }
    }
}

/// ⛔ A repeater picked in the middle of an over holds nothing up: the over goes on, nothing says it
/// waits, and the clock that would turn transmit off never starts.
#[test]
fn an_over_goes_on_when_a_repeater_is_picked_under_it() {
    for again in AGAIN {
        let mut s = Scene::new(3085, Takes::Icom, IC705);
        s.in_phone();
        s.steps(4);
        let page = (again == Again::RemoteMic).then(|| Page::open(&mut s));
        let mark = s.mark();
        let mut k = KeyedAgain {
            s,
            again,
            page,
            mark,
        };
        k.press();
        k.run(10);
        assert!(k.s.rig.keyed, "{again:?}: scene: keyed");
        k.s.pick(SAME_BAND);
        k.run(10);
        assert!(k.s.rig.keyed, "{again:?}: the over goes on");
        assert_eq!(k.overs().len(), 1, "{again:?}: one key-down");
        assert!(!k.said(), "{again:?}");
        assert!(k.s.state.key_waiting_since.is_none(), "{again:?}");
        assert!(k.s.state.repeater_due, "{again:?}: scene: it is due");
    }
}

/// Control: with nothing owed, a repeater picked and keyed in the same moment keys on that tick.
#[test]
fn a_key_with_nothing_owed_waits_for_nothing() {
    for (model, takes, caps) in [
        (3085, Takes::Icom, IC705),
        (2014, Takes::Kenwood, TS2000),
        (1035, Takes::Both, FT991),
    ] {
        let mut s = Scene::new(model, takes, caps);
        s.engine.lock().unwrap().set_tx_enabled(true);
        s.steps(4);
        s.pick(SAME_BAND);
        s.engine.lock().unwrap().set_ptt(true);
        s.steps(1);
        assert!(s.rig.keyed, "model {model}: the same tick");
        assert_eq!(
            s.radio.heard.lock().unwrap().overs,
            [over_on(SAME_BAND)],
            "model {model}"
        );
    }
}
