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

mod held_press;

/// The band, the receiver or the radio changed on a repeater.
mod band_change;

/// The lines of `rigctl -m <model> -u` (Hamlib 4.7.1) this turns on, verbatim (line ends aside).
const IC705: &str = "Caps dump for model: 3085\nModel name:\tIC-705\nMfg name:\tIcom\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL SBKIN FBKIN ANF NR MON MN LOCK RIT SCOPE TUNER XIT \
    TRANSCEIVE SPECTRUM SPECTRUM_HOLD SEND_MORSE SEND_VOICE_MEM OVF_STATUS \n";
const IC7100: &str = "Caps dump for model: 3070\nModel name:\tIC-7100\nMfg name:\tIcom\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL FBKIN ANF NR MN LOCK VSC AFC SCOPE RESUME TUNER \n";
/// Its lines in Hamlib 4.6.5.
const IC9700: &str = "Caps dump for model: 3081\nModel name:\tIC-9700\nMfg name:\tIcom\n\
    Can get VFO:\tN\n\
    Set functions: NB COMP VOX TONE TSQL SBKIN FBKIN ANF NR MON MN LOCK RIT AFC SATMODE SCOPE \
    DUAL_WATCH TRANSCEIVE SPECTRUM SPECTRUM_HOLD SEND_MORSE SEND_VOICE_MEM OVF_STATUS \n";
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
/// Two radios with a second receiver that Hamlib reads the receiver in use from: by name, and as VFO B.
const FTX1: &str = "Caps dump for model: 1051\nModel name:\tFTX-1\nMfg name:\tYaesu\n\
    Can set VFO:\tY\nCan get VFO:\tY\nCan get Split VFO:\tY\n\
    Set functions: NB COMP VOX TONE TSQL FBKIN ANF NR LOCK TUNER \n";
const FT450: &str = "Caps dump for model: 1027\nModel name:\tFT-450\nMfg name:\tYaesu\n\
    Can set VFO:\tY\nCan get VFO:\tY\nCan get Split VFO:\tY\n\
    Set functions: NB COMP VOX TONE TSQL FBKIN ANF NR LOCK TUNER \n";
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
    dial: u64,
    mode: String,
    shift: String,
    offset: String,
    tone_tenths: u32,
    tone_on: bool,
    /// What each key-down went out on: dial, shift, offset, and the tone sent (0 = none).
    overs: Vec<(u64, String, String, u32)>,
    /// The second receiver is in use. The other one keeps a dial, mode, shift, offset and tone.
    second: bool,
    other: OneReceiver,
    split: bool,
}

#[derive(Default)]
struct OneReceiver {
    dial: u64,
    mode: String,
    shift: String,
    offset: String,
    tone_tenths: u32,
    tone_on: bool,
}

impl Heard {
    /// The radio is put on its second receiver, or on its first.
    fn press(&mut self, second: bool) {
        use std::mem::swap;
        if std::mem::replace(&mut self.second, second) != second {
            swap(&mut self.dial, &mut self.other.dial);
            swap(&mut self.mode, &mut self.other.mode);
            swap(&mut self.shift, &mut self.other.shift);
            swap(&mut self.offset, &mut self.other.offset);
            swap(&mut self.tone_tenths, &mut self.other.tone_tenths);
            swap(&mut self.tone_on, &mut self.other.tone_on);
        }
    }
}

/// A radio behind a `rigctld`: keeps what it is told, and answers `RPRT -9` to a line starting with
/// `refuse`, `RPRT -5` (the radio did not answer) to one starting with any of `silent`. A `caps` of ""
/// never answers `\dump_caps`, nor does it while `lost`; `cut` stops the list ahead of its functions;
/// `late` is how many unkeys to come it answers past Nexus's deadline.
struct Radio {
    takes: Takes,
    heard: Arc<Mutex<Heard>>,
    refuse: Arc<Mutex<Option<&'static str>>>,
    silent: Arc<Mutex<Vec<&'static str>>>,
    cut: Arc<AtomicBool>,
    lost: Arc<AtomicBool>,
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
        silent: Arc::default(),
        cut: Arc::default(),
        lost: Arc::default(),
        ptt: Arc::default(),
        late: Arc::default(),
        addr,
    };
    let (heard, refuse, ptt) = (r.heard.clone(), r.refuse.clone(), r.ptt.clone());
    let (cut, late, silent) = (r.cut.clone(), r.late.clone(), r.silent.clone());
    let lost = r.lost.clone();
    {
        let mut h = heard.lock().unwrap();
        (h.dial, h.mode) = (145_310_000, "FM".to_string());
    }
    let drops_tone = caps.contains("model: 3085\n");
    let names = match caps {
        FTX1 => Some(["Main", "Sub"]),
        FT450 => Some(["VFOA", "VFOB"]),
        _ => None,
    };
    // A new connection is answered while the old one is still open, as by a `rigctld`; the radio behind
    // them does one thing at a time.
    let radio = Mutex::new(());
    let serve = Arc::new(move |stream: std::net::TcpStream| {
        if let Ok(mut out) = stream.try_clone() {
            for line in BufReader::new(stream).lines() {
                let Ok(l) = line else { break };
                let _one_at_a_time = radio.lock().unwrap();
                let mut h = heard.lock().unwrap();
                h.lines.push(l.clone());
                let ok = "RPRT 0\n".to_string();
                let (verb, rest) = l.split_once(' ').unwrap_or((l.as_str(), ""));
                let reply = match (verb, rest) {
                    _ if refuse.lock().unwrap().is_some_and(|r| l.starts_with(r)) => {
                        "RPRT -9\n".to_string()
                    }
                    _ if silent.lock().unwrap().iter().any(|s| l.starts_with(s)) => {
                        "RPRT -5\n".to_string()
                    }
                    ("\\dump_caps", _) if lost.load(Ordering::SeqCst) => String::new(),
                    ("\\dump_caps", _) if cut.load(Ordering::SeqCst) => {
                        caps.split("Set functions:").next().unwrap().to_string()
                    }
                    ("\\dump_caps", _) => caps.to_string(),
                    ("f", _) => format!("{}\n", h.dial),
                    ("m", _) => format!("{}\n15000\n", h.mode),
                    ("t", _) => format!("{}\n", u8::from(ptt.load(Ordering::SeqCst))),
                    ("T", key) if key != "0" => {
                        let tone = if h.tone_on { h.tone_tenths } else { 0 };
                        let over = (h.dial, h.shift.clone(), h.offset.clone(), tone);
                        h.overs.push(over);
                        ok
                    }
                    ("F", hz) => {
                        h.dial = hz.parse().unwrap();
                        h.tone_on &= !drops_tone;
                        ok
                    }
                    ("M", m) => {
                        h.mode = m.split(' ').next().unwrap().to_string();
                        ok
                    }
                    ("R", s) => {
                        h.shift = s.to_string();
                        ok
                    }
                    // The FTX-1's offset menus, in steps of 50 kHz.
                    ("W", menu) if menu.starts_with("EX01031") => {
                        let steps: u64 = menu[8..12].parse().unwrap();
                        h.offset = (steps * 50_000).to_string();
                        format!("{}\n", menu.split(' ').next().unwrap())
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
                    ("X", m) if names.is_some() => {
                        h.other.mode = m.split(' ').next().unwrap().to_string();
                        ok
                    }
                    ("S", on) if names.is_some() => {
                        h.split = on.starts_with('1');
                        ok
                    }
                    ("I", hz) if names.is_some() => {
                        h.other.dial = hz.parse().unwrap();
                        ok
                    }
                    ("V", vfo) if names.is_some() || h.other.dial != 0 => {
                        h.press(vfo == "VFOB");
                        ok
                    }
                    ("v", _) if names.is_some() => {
                        format!("{}\n", names.unwrap()[usize::from(h.second)])
                    }
                    ("s", _) if names.is_some() || h.other.dial != 0 => {
                        let split = u8::from(h.split);
                        let names = names.unwrap_or(["VFOA", "VFOB"]);
                        format!("{split}\n{}\n", names[usize::from(h.second)])
                    }
                    ("+\\get_vfo_info", who) if names.is_some() => format!(
                        "get_vfo_info: {who}\nFreq: {}\nMode: FM\nWidth: 0\nSplit: {}\nSatMode: 0\nRPRT 0\n",
                        if (who == "Sub") == h.second { h.dial } else { h.other.dial },
                        u8::from(h.split)
                    ),
                    // An IC-9700 is asked, before VFO B may key, whether it is in satellite mode.
                    ("u", "SATMODE") if caps == IC9700 => "0\n".to_string(),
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
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { return };
            let serve = serve.clone();
            std::thread::spawn(move || serve(stream));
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
    /// Keyed on a line of its own (RTS, DTR, VOX), not over CAT.
    own_line: bool,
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
            own_line: false,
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
        let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
        // A link opened again reaches the same radio.
        let addr = self.radio.addr.clone();
        let own_line = self.own_line;
        let mut rr = move |t: &Transport, _: bool| -> RigOpen {
            if t.rig_model == 0 {
                return (Rig::vox(), None, probe_cat(&mut Rig::vox(), t));
            }
            let mut rig = Rig::rigctld(&addr);
            if own_line {
                rig.set_ptt_mode(PttMode::Vox);
            }
            let probe = probe_cat(&mut rig, t);
            (rig, None, probe)
        };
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
    /// The radio does not answer a line starting with any of these.
    fn silent(&self, lines: &[&'static str]) {
        *self.radio.silent.lock().unwrap() = lines.to_vec();
    }
    /// The operator turns the radio's own knob, or recalls one of its memories.
    fn at_the_radio(&self, dial: u64, mode: &str) {
        let mut h = self.radio.heard.lock().unwrap();
        (h.dial, h.mode) = (dial, mode.to_string());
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
            ["R None", "U TONE 0", "U TSQL 0"],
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

/// A shared server that never answers the question need not be Hamlib's: asked twice, as one silence
/// may be a link that was lost for a moment, and then sent the tone's frequency alone, as ever.
#[test]
fn a_shared_server_that_never_lists_its_functions_is_sent_what_it_always_was() {
    let mut s = Scene::new(2, Takes::Both, "");
    s.steps(4);
    let machine = ["R -", "O 600000", "C 1035"];
    assert_eq!(s.sent(0), [machine, machine].concat());
    assert_eq!(s.tone(), Some(1035));
    assert!(!s.cat_detail().contains("repeater shift/offset/tone"));
}

/// …and one whose answer was lost once has the tone switched on when it does answer.
#[test]
fn a_shared_server_whose_list_was_lost_once_has_the_tone_switched_on() {
    let mut s = Scene::new(2, Takes::Icom, IC705);
    s.radio.lost.store(true, Ordering::SeqCst);
    s.steps(1);
    s.radio.lost.store(false, Ordering::SeqCst);
    s.steps(4);
    assert_eq!(s.tone(), Some(1035));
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
    assert_eq!(
        s.sent(mark),
        ["R None", "U TONE 0", "U TSQL 0"],
        "after the unkey"
    );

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

/// ⛔ A repeater waits for its own frequency, on every radio: the dial cannot move under the app's
/// PTT, so a Yaesu too is sent another repeater's shift and tone when the over is done, never on the
/// old one's dial.
#[test]
fn a_yaesu_is_sent_a_repeater_picked_under_the_app_s_ptt_with_its_frequency() {
    let mut s = Scene::new(1035, Takes::Both, FT991);
    s.in_phone();
    s.steps(4);
    s.engine.lock().unwrap().set_ptt(true);
    s.steps(2);
    assert!(s.rig.keyed, "scene: keyed");
    let mark = s.mark();
    s.pick(SAME_BAND);
    s.steps(2);
    assert_eq!(s.sent(mark), Vec::<String>::new(), "keyed on the old dial");
    // Let go and keyed again in the same pass, the next key goes out on the whole new repeater.
    {
        let mut e = s.engine.lock().unwrap();
        e.set_ptt(false);
        e.set_tune(true);
    }
    s.steps_of(4, 20.0);
    assert_eq!(s.sent(mark), ["R +", "O 600000", "C 885"]);
    let overs = s.radio.heard.lock().unwrap().overs.clone();
    assert_eq!(overs[1..], [over_on(SAME_BAND)]);
}

/// Control: another tone on the same dial reaches a Yaesu under the app's PTT at once, as ever.
#[test]
fn a_yaesu_is_sent_another_tone_on_the_same_dial_at_once() {
    let mut s = Scene::new(1035, Takes::Both, FT991);
    s.in_phone();
    s.steps(4);
    s.engine.lock().unwrap().set_ptt(true);
    s.steps(2);
    assert!(s.rig.keyed, "scene: keyed");
    let mark = s.mark();
    s.pick((145.310, "minus", 600_000, 88.5));
    s.steps(2);
    assert_eq!(s.sent(mark), ["R -", "O 600000", "C 885"]);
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
        s.arm();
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
    /// [`Self::press`] where the station may refuse it.
    fn try_to_press(&mut self) {
        let mut e = self.s.engine.lock().unwrap();
        match self.again {
            Again::Ptt => e.set_ptt(true),
            Again::Voice => drop(e.send_voice(vec![0.1; 12_000])),
            Again::Tune => e.set_tune(true),
            Again::Aprs => drop(e.aprs_beacon(41.88, -87.63, '/', '>', "", &[])),
            Again::Sstv => drop(e.sstv_send(vec![0.05; 12_000], "Scottie 1".into())),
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
    /// Another band turns transmit off; the operator turns it on again to key. Not when it is on: that
    /// has the mode and the dial written again.
    fn arm(&mut self) {
        let mut e = self.engine.lock().unwrap();
        if !e.tx_enabled() {
            e.set_tx_enabled(true);
        }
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
        k.s.engine
            .lock()
            .unwrap()
            .age_held_presses_for_test(KEY_WAIT_MAX + Duration::from_secs(1));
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

/// ⛔ One count for all that a key waits for: a moment in which nothing waits does not start it afresh.
/// So the ten seconds over, it is dropped at the next wait, and a press that is held never keys even
/// where nothing is left to wait for.
#[test]
fn a_pause_between_two_waits_does_not_start_the_ten_seconds_again() {
    for again in AGAIN.into_iter().filter(|a| *a != Again::Aprs) {
        for ready in [false, true] {
            if ready && matches!(again, Again::Voice | Again::Sstv) {
                continue;
            }
            let what = format!("{again:?}, ready {ready}");
            let s = Scene::new(3085, Takes::Icom, IC705);
            let mut k = KeyedAgain::new(again, s, SAME_BAND);
            k.run(2);
            // A press that is held is looked at once more right before its key, and only that.
            let held = !matches!(again, Again::Voice | Again::Sstv);
            assert_eq!(!k.s.state.waiting_presses.is_empty(), held, "{what}");
            assert_eq!(k.s.state.key_counted_from.is_none(), held, "{what}");
            k.s.state.key_waiting_since = None;
            if held {
                let mut e = k.s.engine.lock().unwrap();
                e.age_held_presses_for_test(KEY_WAIT_MAX + Duration::from_secs(1));
            } else {
                k.s.state.key_counted_from = Instant::now().checked_sub(KEY_WAIT_MAX);
            }
            if ready {
                k.s.refuse(None);
            }
            k.run(1);
            assert!(!k.s.engine.lock().unwrap().tx_enabled(), "{what}: dropped");
            k.page = None;
            k.s.refuse(None);
            k.run(20);
            assert_eq!(k.overs(), [], "{what}");
        }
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

/// What the scene's key-down number `before` went out on.
fn first_over(s: &Scene, before: usize) -> Option<(u64, String, String, u32)> {
    s.radio.heard.lock().unwrap().overs.get(before).cloned()
}

/// The `ways` to key, on a repeater the scene has set up: the first key-down goes out on `to`.
fn each_way_keys_on(ways: &[Again], what: &str, to: Machine, scene: impl Fn() -> Scene) {
    for &again in ways {
        let mut s = scene();
        s.arm();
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
        k.keys_on(&format!("{what}, {again:?}"), to);
    }
}

const RADIOS: [(&str, u32, Takes, &str); 4] = [
    ("IC-705", 3085, Takes::Icom, IC705),
    ("TS-2000", 2014, Takes::Kenwood, TS2000),
    ("IC-705 behind NET rigctl", 2, Takes::Icom, IC705),
    ("FT-991", 1035, Takes::Both, FT991),
];

/// ⛔ The operator goes to 20 m and the radio's own knob brings it back to the repeater. The mode is
/// then still to be written, and is, with the dial, at the next key: an IC-705 drops its tone there,
/// after the repeater was sent. The key goes out with the tone on.
#[test]
fn a_repeater_the_radio_s_own_knob_brought_back_is_keyed_with_its_tone() {
    for (what, model, takes, caps) in RADIOS {
        each_way_keys_on(&AGAIN, what, SAME_BAND, || {
            let mut s = Scene::new(model, takes, caps);
            s.in_phone();
            s.pick(SAME_BAND);
            s.steps(4);
            s.engine.lock().unwrap().set_frequency(14.250, "20m", "USB");
            s.steps(4);
            s.at_the_radio(146_940_000, "FM");
            s.steps(4);
            assert!(s.state.mode_adopted_unwritten, "scene: the mode is owed");
            s
        });
    }
}

/// …also when the radio refuses that mode: the key goes, as it always has, and with the tone.
#[test]
fn a_mode_refused_at_the_key_leaves_the_tone_on() {
    let mut s = Scene::new(3085, Takes::Icom, IC705);
    s.in_phone();
    s.pick(SAME_BAND);
    s.steps(4);
    s.engine.lock().unwrap().set_frequency(14.250, "20m", "USB");
    s.steps(4);
    s.at_the_radio(146_940_000, "FM");
    s.steps(4);
    assert!(s.state.mode_adopted_unwritten, "scene: the mode is owed");
    s.arm();
    s.refuse(Some("M "));
    s.engine.lock().unwrap().set_ptt(true);
    s.steps_of(5, 20.0);
    assert_eq!(first_over(&s, 0), Some(over_on(SAME_BAND)));
}

/// …and an FT over on an FM channel, which keys on its own clock with nobody pressing, has the mode,
/// the dial and the repeater written ahead of it too.
#[test]
fn an_ft_over_on_an_fm_channel_goes_out_with_the_tone() {
    for owed_from_the_knob in [true, false] {
        let mut s = Scene::new(3085, Takes::Icom, IC705);
        {
            let mut e = s.engine.lock().unwrap();
            e.set_operating_mode("digital", false);
            e.repeater_tune(145.310, "minus", 600_000, 103.5).unwrap();
        }
        s.steps(4);
        s.arm();
        s.engine.lock().unwrap().start_cq(None).unwrap();
        s.steps_of(2, 20.0);
        if owed_from_the_knob {
            s.state.mode_adopted_unwritten = true;
        } else {
            // As after a link opened again.
            s.state.rig_asserted = false;
            s.state.forget_repeater();
            s.radio.heard.lock().unwrap().tone_on = false;
        }
        s.steps_of(3_000, 20.0);
        assert_eq!(
            first_over(&s, 0),
            Some(over_on(FIRST)),
            "{owed_from_the_knob}"
        );
    }
}

/// ⛔ An FT over waits for a repeater the radio has not taken yet, as every other key does: it never
/// goes out on the last one's shift and tone. CONTROL: taken, it keys on the new one.
#[test]
fn an_ft_over_waits_for_the_repeater() {
    for taken in [false, true] {
        let mut s = Scene::new(3085, Takes::Icom, IC705);
        {
            let mut e = s.engine.lock().unwrap();
            e.set_operating_mode("digital", false);
            e.repeater_tune(145.310, "minus", 600_000, 103.5).unwrap();
        }
        s.steps(4);
        s.arm();
        s.pick(SAME_BAND);
        s.arm();
        if !taken {
            s.silent(&["R ", "O ", "C ", "U TONE"]);
        }
        s.engine.lock().unwrap().start_cq(None).unwrap();
        for _ in 0..1_600 {
            if !taken {
                s.state.fm_push_misses = 0; // still trying, as in the first ticks of it
            }
            s.steps_of(1, 20.0);
            if s.rig.keyed {
                break;
            }
        }
        let over = taken.then(|| over_on(SAME_BAND));
        assert_eq!(first_over(&s, 0), over, "taken {taken}");
        assert!(taken || s.state.repeater_first(), "premise: it still waits");
    }
}

/// ⛔ A LINK OPENED AGAIN KNOWS NOTHING of what the last one was told: the first key on it, and the
/// next repeater with the same shift, offset and tone, both go out with the tone on.
#[test]
fn a_link_opened_again_is_sent_the_repeater_again() {
    for (what, model, takes, caps) in RADIOS {
        let reopened = || {
            let mut s = Scene::new(model, takes, caps);
            {
                // The loop's own idea of the connection, so that only the baud rate changes.
                let mut e = s.engine.lock().unwrap();
                let mut to = e.settings().clone();
                to.rig_model = model;
                e.apply_settings(to);
            }
            s.steps(2);
            s.in_phone();
            s.steps(4);
            // Set back at the radio meanwhile: what the last link was told proves nothing.
            s.radio.heard.lock().unwrap().tone_on = false;
            let mut e = s.engine.lock().unwrap();
            let mut to = e.settings().clone();
            to.baud = 19_200;
            e.apply_settings(to);
            drop(e);
            s.steps(4);
            assert_eq!(s.state.applied.baud, 19_200, "scene: opened again");
            s
        };
        let ways = [Again::Ptt, Again::Voice];
        each_way_keys_on(&ways, &format!("{what}, the first key"), FIRST, reopened);
        // …the key right behind an open whose own probe found the radio, settings unchanged: as after
        // a Test CAT had the port.
        let mut s = reopened();
        s.arm();
        s.steps(4);
        s.radio.heard.lock().unwrap().tone_on = false;
        s.state.cat_hold_active = true;
        s.steps_of(1, 20.0);
        assert!(!s.state.cat_hold_active, "scene, {what}: opened again");
        s.arm();
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(20, 20.0);
        assert_eq!(first_over(&s, 0), Some(over_on(FIRST)), "{what}, at once");
        let next = format!("{what}, the next one");
        each_way_keys_on(&ways[..1], &next, SAME_SETTINGS, || {
            let mut s = reopened();
            s.pick(SAME_SETTINGS);
            s.steps(2);
            s
        });
    }
}

/// ⛔ A LINE THE RADIO DID NOT ANSWER IS NOT A REFUSAL and uses up none of the repeater's tries: it
/// goes out again for as long as it takes, a key waits for it, and nothing says it was refused.
#[test]
fn a_link_lost_under_the_repeater_costs_it_none_of_its_tries() {
    for (what, model, takes, caps) in RADIOS {
        // The dial cannot be read either: it is the link, not one line.
        for lost in [
            &["R ", "f"][..],
            &["O ", "f"],
            &["C ", "f"],
            &["U TONE", "f"],
        ] {
            if lost[0] == "U TONE" && takes == Takes::Both {
                continue;
            }
            let what = format!("{what}, {lost:?}");
            let mut s = Scene::new(model, takes, caps);
            s.in_phone();
            s.steps(4);
            s.silent(lost);
            s.pick(SAME_BAND);
            s.engine.lock().unwrap().set_ptt(true);
            s.steps_of(3 * FM_PUSH_MISS_LIMIT as usize, 20.0);
            assert_eq!(first_over(&s, 0), None, "{what}: keyed ahead of it");
            assert!(
                !s.cat_detail().contains("repeater shift/offset/tone"),
                "{what}: nothing was refused: {}",
                s.cat_detail()
            );
            s.silent(&[]);
            s.steps_of(5, 20.0);
            assert_eq!(first_over(&s, 0), Some(over_on(SAME_BAND)), "{what}");
        }
    }
}

/// …but a line the radio never answers, while it answers every read, is a command it does not have:
/// its tries, the word on the CAT line, and the key goes, as for one it refuses.
#[test]
fn a_repeater_line_the_radio_never_answers_does_not_hold_a_key_for_good() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.silent(&["C "]);
        s.pick(SAME_BAND);
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(FM_PUSH_MISS_LIMIT as usize + 1, 20.0);
        assert!(first_over(&s, 0).is_some(), "{what}");
        assert!(
            s.cat_detail().contains("repeater shift/offset/tone"),
            "{what}: {}",
            s.cat_detail()
        );
    }
}

/// ⛔ A link that was down and answers again is sent the repeater again, whatever it was told before:
/// one picked just ahead of the outage, and one the radio lost with its power.
#[test]
fn a_link_that_was_down_is_sent_the_repeater_again() {
    for (what, model, takes, caps) in RADIOS {
        for to in [SAME_BAND, FIRST] {
            let what = format!("{what}, {}", to.0);
            let mut s = Scene::new(model, takes, caps);
            s.in_phone();
            s.steps(4);
            s.silent(&[""]);
            if to != FIRST {
                s.pick(to);
            }
            for _ in 0..40 {
                s.steps(1);
                if s.state.cat_ok == Some(false) {
                    break;
                }
            }
            assert_eq!(s.state.cat_ok, Some(false), "scene, {what}: down");
            if to == FIRST {
                s.radio.heard.lock().unwrap().tone_on = false;
            }
            s.silent(&[]);
            s.engine.lock().unwrap().set_tx_enabled(true);
            // The press comes ahead of the read that finds the radio again.
            s.engine.lock().unwrap().set_ptt(true);
            for _ in 0..120 {
                s.steps(1);
                if s.rig.keyed {
                    break;
                }
            }
            assert_eq!(first_over(&s, 0), Some(over_on(to)), "{what}");
        }
    }
}

/// ⛔ A frequency the radio never took, refused or not answered, leaves it on the dial it had, which
/// Nexus then shows and the CAT line says. That dial is the repeater's that was left, which has its own
/// shift and tone there again, so that the radio transmits as shown, and no key is held up.
#[test]
fn a_frequency_given_up_leaves_the_shift_and_tone_shown_on_the_dial_the_radio_stayed_on() {
    for (what, model, takes, caps) in RADIOS {
        for refused in [true, false] {
            let what = format!("{what}, refused {refused}");
            let mut s = Scene::new(model, takes, caps);
            s.in_phone();
            s.steps(4);
            let mark = s.mark();
            if refused {
                s.refuse(Some("F "));
            } else {
                s.silent(&["F "]);
            }
            s.pick(SAME_BAND);
            s.steps_of(6, 20.0);
            s.refuse(None);
            s.silent(&[]);
            s.steps(4);
            let dial = s.engine.lock().unwrap().settings().dial_mhz;
            assert_eq!(dial, FIRST.0, "scene, {what}: read back");
            assert!(s.sent(mark).contains(&"R +".to_string()), "{what}");
            assert!(
                s.cat_detail().contains("still on 145.3100 MHz"),
                "{what}: {}",
                s.cat_detail()
            );
            s.engine.lock().unwrap().set_tx_enabled(true);
            s.engine.lock().unwrap().set_ptt(true);
            s.steps_of(3, 20.0);
            assert_eq!(first_over(&s, 0), Some(over_on(FIRST)), "{what}");
            let shown = s.transmits_on().0;
            assert!((shown - 144.710).abs() < 1e-6, "{what}: shows {shown}");
            // Picked again, it goes out whole.
            s.engine.lock().unwrap().set_ptt(false);
            s.steps(2);
            s.pick(SAME_BAND);
            s.engine.lock().unwrap().set_tx_enabled(true);
            s.engine.lock().unwrap().set_ptt(true);
            s.steps_of(5, 20.0);
            assert_eq!(first_over(&s, 1), Some(over_on(SAME_BAND)), "{what}");
        }

        // The same shift and tone, picked on the dial the radio stayed on: that is a pick of its own.
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.refuse(Some("F "));
        s.pick(SAME_BAND);
        s.steps_of(6, 20.0);
        s.refuse(None);
        let here = (FIRST.0, SAME_BAND.1, SAME_BAND.2, SAME_BAND.3);
        s.pick(here);
        s.arm();
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(5, 20.0);
        assert_eq!(first_over(&s, 0), Some(over_on(here)), "{what}");
    }
}

/// ⛔ A frequency the radio did not answer, and could not be asked about either, is still wanted: it
/// goes out again once the radio answers a read, then the repeater, then the key that waits.
#[test]
fn a_frequency_lost_with_the_link_goes_out_again_ahead_of_the_repeater() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.silent(&["F ", "f"]);
        s.pick(SAME_BAND);
        s.steps_of(6, 20.0);
        assert_eq!(s.state.dial_giveup, Some(146_940_000), "scene, {what}");
        assert_ne!(s.state.cat_ok, Some(false), "scene, {what}: not down");
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(3, 20.0);
        assert_eq!(first_over(&s, 0), None, "{what}: keyed on the old dial");
        s.silent(&[]);
        // A key that waits has the radio asked again by the clock on the wall, so a tick lasts one.
        for _ in 0..150 {
            s.steps_of(1, 20.0);
            std::thread::sleep(Duration::from_millis(20));
            if s.rig.keyed {
                break;
            }
        }
        assert_eq!(first_over(&s, 0), Some(over_on(SAME_BAND)), "{what}");
    }
}

/// Every repeater has the three tries of its own, whatever became of the last one.
#[test]
fn a_repeater_after_one_that_was_given_up_has_all_its_tries() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.refuse(Some("R "));
        s.pick(SAME_BAND);
        s.steps(10);
        assert!(s.cat_detail().contains("repeater shift/offset/tone"));
        s.pick(FIRST);
        s.steps(1);
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(1, 20.0);
        assert_eq!(first_over(&s, 0), None, "{what}: one try was enough");
        s.refuse(None);
        s.steps_of(3, 20.0);
        assert_eq!(first_over(&s, 0), Some(over_on(FIRST)), "{what}");

        // Another pick ahead of the give-up starts afresh as well.
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.refuse(Some("R "));
        s.pick(SAME_BAND);
        s.steps(FM_PUSH_MISS_LIMIT as usize - 1);
        let mark = s.mark();
        s.pick(OTHER_BAND);
        s.steps(10);
        let tries = s.sent(mark).iter().filter(|l| *l == "R +").count();
        assert_eq!(tries, FM_PUSH_MISS_LIMIT as usize, "{what}");
    }
}

/// ⛔ A repeater the radio took only a part of is on top of the last one: picked again, that one is sent
/// again, or the key would go out with its shift and the other one's offset or tone.
#[test]
fn a_repeater_picked_again_after_one_taken_in_part_is_sent_again() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.refuse(Some("R "));
        s.pick(OTHER_BAND);
        s.steps_of(1, 20.0);
        s.refuse(None);
        s.pick(FIRST);
        s.arm();
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(5, 20.0);
        assert_eq!(first_over(&s, 0), Some(over_on(FIRST)), "{what}");
    }
}

/// ⛔ A dial the loop reads at the radio in the very tick of a press brings the shift of its band with
/// it: the key waits for that too.
#[test]
fn a_knob_turned_to_another_band_just_ahead_of_the_key_has_that_band_s_offset() {
    let mut s = Scene::new(1035, Takes::Both, FT991);
    s.in_phone();
    s.pick((145.310, "minus", 0, 103.5));
    s.steps(4);
    s.at_the_radio(443_500_000, "FM");
    // Until the tick that reads it: the press is already down when that tick starts.
    s.state.last_rig_poll = 0.0;
    s.state.last_freq_poll = 0.0;
    s.engine.lock().unwrap().set_ptt(true);
    s.steps_of(1, 1_000.0);
    if s.engine.lock().unwrap().settings().dial_mhz == 443.5 {
        s.engine.lock().unwrap().set_tx_enabled(true);
        s.engine.lock().unwrap().set_ptt(true);
    }
    s.steps_of(5, 20.0);
    let over = first_over(&s, 0).expect("keyed");
    assert_eq!((over.0, over.2.as_str()), (443_500_000, "5000000"));
}

/// ⛔ A repeater picked after this tick's retune is not in the radio yet: a key asked for behind it waits
/// for the next one.
#[test]
fn a_key_behind_a_repeater_picked_in_the_same_tick_waits_for_it() {
    let mut s = Scene::new(1035, Takes::Both, FT991);
    s.in_phone();
    s.steps(4);
    let ahead_of_a_key = |s: &mut Scene| {
        let engine = s.engine.clone();
        s.state
            .repeater_before_a_key(&engine, &mut s.rig, s.t, true);
        s.state.may_key()
    };
    assert!(ahead_of_a_key(&mut s), "nothing is due");
    s.pick(SAME_BAND);
    let mark = s.mark();
    assert!(!ahead_of_a_key(&mut s), "picked, and not sent");
    assert_eq!(s.sent(mark), Vec::<String>::new());
    s.steps(1);
    assert!(ahead_of_a_key(&mut s), "sent");
}

/// ⛔ Never held for a radio that has not answered CAT at all and is keyed some other way: nothing
/// would ever end the wait. As ever, the CAT line says the link is down.
#[test]
fn a_radio_that_never_answered_cat_is_not_held_by_the_repeater() {
    let radio = radio(Takes::Both, FT991);
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    let mut state = loop_state_for(&engine);
    let mut rig = Rig::with_control(Some(radio.addr.clone()), PttMode::Vox);
    *radio.silent.lock().unwrap() = vec![""];
    state.cat_ok = Some(false);
    state.cat_down_link_fault = true;
    let mut s = Scene {
        radio,
        engine,
        state,
        rig: Rig::vox(),
        backend: MockBackend::new(),
        t: 0.0,
        own_line: false,
    };
    std::mem::swap(&mut s.rig, &mut rig);
    s.engine.lock().unwrap().set_license_class("extra");
    s.in_phone();
    s.steps(4);
    assert!(!s.state.rig_asserted, "scene: it never took a mode");
    s.engine.lock().unwrap().set_ptt(true);
    s.steps(2);
    assert!(s.rig.keyed);
}

/// …nor for one that is silent from the start, its PTT on a line of its own: once the link is found
/// down the key goes out, as ever.
#[test]
fn a_radio_silent_from_the_start_is_not_held_by_the_repeater() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::on(model, radio(takes, caps));
        s.edit(|to| to.rig_model = model);
        s.own_line = true;
        s.state.last_rig_poll = 0.0; // the scene's clock, not the wall's
        s.link_goes_down();
        s.in_phone();
        s.steps_of(4, 20.0);
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(10, 20.0);
        assert!(s.rig.keyed, "{what}");
    }
}

/// The radio holds the first repeater, minus 600 kHz, and its own knob has it on 144.390 MHz, where
/// a key goes out on 143.790 MHz, below the band.
fn knob_off_the_repeater(model: u32, takes: Takes, caps: &'static str) -> Scene {
    let mut s = Scene::new(model, takes, caps);
    s.edit(|to| to.rig_model = model);
    s.steps(2);
    s.in_phone();
    s.steps(4);
    let ways = s.a_program_a_voice_memory_and_the_tuner_may_key();
    assert_eq!(ways, [true; 3], "scene: on the repeater");
    s.at_the_radio(144_390_000, "FM");
    s.steps(6);
    assert!(s.locked_on(143.790), "scene: {:?}", s.transmits_on());
    s
}

impl Scene {
    /// The transmit frequency Nexus shows, and whether the licence check lets a key out.
    fn transmits_on(&self) -> (f64, bool) {
        let radio = self.engine.lock().unwrap().snapshot().radio;
        (radio.tx_emission_mhz.unwrap(), radio.tx_allowed)
    }
    fn locked_on(&self, mhz: f64) -> bool {
        let (on, allowed) = self.transmits_on();
        (on - mhz).abs() < 1e-6 && !allowed
    }
    /// The roads to a key that are not Nexus's own presses, each asked its own question.
    fn a_program_a_voice_memory_and_the_tuner_may_key(&self) -> [bool; 3] {
        let mut e = self.engine.lock().unwrap();
        let mut to = e.settings().clone();
        to.cat_broker_ptt = true;
        e.apply_settings(to);
        e.set_tx_enabled(true);
        e.observe_rig_tuner(Some(true), true);
        [
            e.program_may_key(),
            e.program_may_start_voice_mem(),
            e.atu_tune_gate().is_ok(),
        ]
    }
    /// Simplex on 70 cm, on a radio that does not take that frequency.
    fn pick_one_out_of_its_range(&mut self) {
        self.refuse(Some("F "));
        self.pick((446.000, "simplex", 0, 0.0));
        self.arm();
    }
}

/// ⛔ Whichever way the operator keys, nothing is keyed and nothing played. `scene` leaves it ready
/// for the press.
fn no_way_keys(what: &str, scene: impl Fn() -> Scene) {
    for again in AGAIN {
        let mut s = scene();
        s.arm();
        s.backend.played.clear();
        let mark = s.mark();
        let page = (again == Again::RemoteMic).then(|| Page::open(&mut s));
        let mut k = KeyedAgain {
            s,
            again,
            page,
            mark,
        };
        k.try_to_press();
        k.run(40);
        assert_eq!(k.overs(), [], "{what}, {again:?}");
        assert!(k.s.backend.played.is_empty(), "{what}, {again:?}: played");
    }
}

/// ⛔ THE LICENCE IS JUDGED WHERE THE RADIO TRANSMITS. A frequency the radio refused leaves it on its
/// dial, and the shift shown is sent there: every way to key goes out on what the screen shows, never on
/// the last repeater's shift below the band, pressed after the refusal or ahead of it.
#[test]
fn a_key_after_a_refused_frequency_goes_out_on_the_shift_shown() {
    for (what, model, takes, caps) in RADIOS {
        for ahead in [false, true] {
            for again in AGAIN {
                let what = format!("{what}, ahead {ahead}, {again:?}");
                let mut s = knob_off_the_repeater(model, takes, caps);
                s.pick_one_out_of_its_range();
                if !ahead {
                    s.steps_of(8, 20.0);
                    assert_eq!(s.engine.lock().unwrap().settings().dial_mhz, 144.390);
                    assert_eq!(s.transmits_on(), (144.390, true), "{what}");
                    let ways = s.a_program_a_voice_memory_and_the_tuner_may_key();
                    assert_eq!(ways, [true; 3], "{what}");
                }
                s.arm();
                let mark = s.mark();
                let page = (again == Again::RemoteMic).then(|| Page::open(&mut s));
                let mut k = KeyedAgain {
                    s,
                    again,
                    page,
                    mark,
                };
                k.try_to_press();
                k.run(40);
                let overs = k.overs();
                assert!(ahead || !overs.is_empty(), "{what}: no key");
                for over in overs {
                    assert_eq!((over.0, over.1.as_str()), (144_390_000, "None"), "{what}");
                }
            }
        }
    }
}

/// …also where the radio does not say what frequency it stayed on: it is on the last one it took or
/// was read on, whatever dial Nexus shows, and the shift shown goes out there.
#[test]
fn a_refused_frequency_not_read_back_is_judged_on_the_dial_the_radio_was_on() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = knob_off_the_repeater(model, takes, caps);
        s.silent(&["f"]);
        s.pick_one_out_of_its_range();
        s.steps_of(4, 20.0);
        assert_eq!(s.engine.lock().unwrap().settings().dial_mhz, 446.000);
        assert_eq!(s.transmits_on(), (144.390, true), "{what}");
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(10, 20.0);
        let over = first_over(&s, 0).expect(what);
        assert_eq!((over.0, over.1.as_str()), (144_390_000, "None"), "{what}");
    }
}

/// What the radio holds in place of one repeater says nothing of the next one picked: that is judged,
/// and shown, as its own from the moment it is picked, so a press right behind the pick is taken.
#[test]
fn a_repeater_picked_after_a_refused_one_is_judged_as_its_own_at_once() {
    for (what, model, takes, caps) in RADIOS {
        for read_back in [true, false] {
            let what = format!("{what}, read back {read_back}");
            let mut s = knob_off_the_repeater(model, takes, caps);
            if !read_back {
                s.silent(&["f"]);
            }
            s.pick_one_out_of_its_range();
            s.steps_of(12, 20.0);
            assert_eq!(s.transmits_on(), (144.390, true), "{what}: scene");
            s.refuse(None);
            s.silent(&[]);
            s.pick(SAME_BAND);
            let radio = s.engine.lock().unwrap().snapshot().radio;
            assert!(radio.tx_allowed, "{what}");
            assert_eq!(radio.repeater_not_taken, None, "{what}");
            assert!(
                (radio.tx_emission_mhz.unwrap() - 147.540).abs() < 1e-6,
                "{what}"
            );
            s.engine.lock().unwrap().set_ptt(true);
            s.steps_of(20, 20.0);
            assert_eq!(first_over(&s, 0), Some(over_on(SAME_BAND)), "{what}");
        }
    }
}

/// ⛔ …and after a refused SHIFT, which leaves the last one in the radio as well.
#[test]
fn a_key_after_a_refused_shift_is_judged_on_the_shift_the_radio_holds() {
    for (what, model, takes, caps) in RADIOS {
        for ahead in [false, true] {
            no_way_keys(&format!("{what}, ahead {ahead}"), || {
                let mut s = Scene::new(model, takes, caps);
                s.in_phone();
                s.steps(4);
                s.refuse(Some("R "));
                s.pick((144.390, "simplex", 0, 0.0));
                s.arm();
                if !ahead {
                    s.steps_of(10, 20.0);
                    assert!(s.locked_on(143.790), "{what}: {:?}", s.transmits_on());
                }
                s
            });
        }
    }
}

/// ⛔ A link opened again knows nothing of the shift the radio holds, so the one shown is sent, though
/// its frequency was refused on the last link: the radio and the check then agree.
#[test]
fn a_link_opened_again_after_a_refused_frequency_lets_no_key_out_below_the_band() {
    for (what, model, takes, caps) in RADIOS {
        for test_cat in [false, true] {
            let what = format!("{what}, Test CAT {test_cat}");
            let mut s = knob_off_the_repeater(model, takes, caps);
            {
                let mut e = s.engine.lock().unwrap();
                let mut to = e.settings().clone();
                to.rig_model = model;
                e.apply_settings(to);
            }
            s.steps(2);
            s.pick_one_out_of_its_range();
            s.steps_of(8, 20.0);
            s.refuse(None);
            if test_cat {
                s.rig = Rig::vox();
                s.state.cat_hold_active = true;
            } else {
                let mut e = s.engine.lock().unwrap();
                let mut to = e.settings().clone();
                to.baud = 19_200;
                e.apply_settings(to);
            }
            s.steps(4);
            s.arm();
            s.engine.lock().unwrap().set_ptt(true);
            s.steps_of(20, 20.0);
            let over = first_over(&s, 0).expect(&what);
            assert_eq!((over.0, over.1.as_str()), (144_390_000, "None"), "{what}");
        }
    }
}

/// What the screen is told of a repeater the radio does not hold: `Holds` with the transmit frequency
/// the radio is on, `Unknown` where its shift was never confirmed, nothing where the radio holds it.
#[test]
fn the_screen_is_told_where_a_repeater_the_radio_did_not_take_transmits() {
    use tempo_app::dto::RepeaterNotTaken::{Holds, Unknown};
    let said = |s: &Scene| {
        let r = s.engine.lock().unwrap().snapshot().radio;
        let mhz = (r.tx_emission_mhz.unwrap() * 1e4).round() / 1e4;
        (r.repeater_not_taken, mhz)
    };
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        assert_eq!(said(&s), (None, 144.710), "{what}: the radio holds it");

        // The frequency refused: still on the first repeater's dial, with that one's own shift.
        s.refuse(Some("F "));
        s.pick(SAME_BAND);
        s.steps_of(8, 20.0);
        assert_eq!(said(&s), (None, 144.710), "{what}: the frequency");
        assert!((s.radio_transmits_on() - 144.710).abs() < 1e-6, "{what}");

        // Taken after all.
        s.refuse(None);
        s.pick(SAME_BAND);
        s.steps(2);
        assert_eq!(said(&s), (None, 147.540), "{what}: taken");

        // The shift refused, on the new frequency.
        s.refuse(Some("R "));
        s.pick(FIRST);
        s.steps(8);
        assert_eq!(said(&s), (Some(Holds), 145.910), "{what}: the shift");

        // Only the tone refused: said as well, on the right frequency.
        s.refuse(Some("C "));
        s.pick(SAME_BAND);
        s.steps(1);
        s.pick((146.940, "plus", 600_000, 100.0));
        s.steps(8);
        assert_eq!(said(&s), (Some(Holds), 147.540), "{what}: the tone");

        // Picked under PTT: the over goes on where it was until the release.
        s.refuse(None);
        s.pick(FIRST);
        s.steps(4);
        s.arm();
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(3, 20.0);
        assert_eq!(said(&s), (None, 144.710), "{what}: keyed");
        s.pick(SAME_BAND);
        s.steps_of(3, 20.0);
        assert!(s.rig.keyed, "{what}: the over goes on");
        assert_eq!(said(&s), (Some(Holds), 144.710), "{what}: under PTT");
        s.engine.lock().unwrap().set_ptt(false);
        s.steps(3);
        assert_eq!(said(&s), (None, 147.540), "{what}: at the release");

        // Another mode has no repeater.
        s.refuse(Some("R "));
        s.pick(FIRST);
        s.steps(8);
        s.engine.lock().unwrap().set_frequency(14.250, "20m", "USB");
        s.steps(4);
        assert_eq!(said(&s), (None, 14.250), "{what}: off FM");

        // A radio that never took a shift: nothing is known of it, and nothing is refused for it.
        let s = Scene::on(model, radio(takes, caps));
        s.refuse(Some("R "));
        let mut s = s;
        s.in_phone();
        s.steps(8);
        assert_eq!(said(&s), (Some(Unknown), 144.710), "{what}: never");
        assert!(s.transmits_on().1, "{what}: judged as ever");
        s.channel_without_a_tone();
        s.steps(8);
        assert_eq!(said(&s).0, None, "{what}: and no shift is no news");
    }
}

/// A radio whose shift is not known is sent the one shown even where it refused its frequency, on the
/// dial it stayed on: the licence is judged on that, and the radio then agrees.
#[test]
fn a_shift_not_known_is_sent_though_the_frequency_was_refused() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::on(model, radio(takes, caps));
        // Left there by the last session.
        s.radio.heard.lock().unwrap().shift = "-".into();
        s.radio.heard.lock().unwrap().offset = "600000".into();
        s.at_the_radio(144_390_000, "FM");
        s.engine.lock().unwrap().set_operating_mode("phone", false);
        s.pick_one_out_of_its_range();
        s.steps_of(12, 20.0);
        s.engine.lock().unwrap().set_ptt(true);
        s.steps_of(12, 20.0);
        let over = first_over(&s, 0).expect(what);
        assert_eq!((over.0, over.1.as_str()), (144_390_000, "None"), "{what}");
    }
}

// ---- what a radio holds of a repeater stays believed until that radio says otherwise ----

/// Simplex on the dial [`knob_off_the_repeater`] leaves the radio on: 144.390, or 143.790 with the last
/// repeater's shift.
const HERE: Machine = (144.390, "simplex", 0, 0.0);
/// Simplex as well, on another dial: the same shift, offset and tone. With the last repeater's shift
/// it is out of the band too (143.820).
const ALSO_SIMPLEX: Machine = (144.420, "simplex", 0, 0.0);

/// What became of the shift picked on [`HERE`].
#[derive(Clone, Copy, Debug, PartialEq)]
enum Shift {
    Refused,
    /// Never answered, while the radio answers every read.
    Unanswered,
}

impl Scene {
    fn edit(&mut self, change: impl FnOnce(&mut Settings)) {
        let mut e = self.engine.lock().unwrap();
        let mut to = e.settings().clone();
        change(&mut to);
        e.apply_settings(to);
    }
    /// The radio's PTT is on a line of its own, not over CAT: a key goes out whatever CAT does.
    fn key_on_a_line_of_its_own(&mut self) {
        self.own_line = true;
        self.rig.set_ptt_mode(PttMode::Vox);
    }
    /// It answers nothing, and Nexus has seen it.
    fn link_goes_down(&mut self) {
        self.silent(&[""]);
        for _ in 0..40 {
            self.steps(1);
            if self.state.cat_link_down() {
                break;
            }
        }
        assert!(self.state.cat_link_down(), "scene: down");
    }
    /// …but for the lines it goes on not answering.
    fn link_comes_back(&mut self, still: &[&'static str]) {
        self.silent(still);
        for _ in 0..200 {
            self.steps(1);
            if self.state.cat_ok == Some(true) {
                break;
            }
        }
        assert_eq!(self.state.cat_ok, Some(true), "scene: back");
        self.steps(8);
    }
    /// No key: neither over CAT nor on a line of the radio's own.
    fn nothing_keys(&mut self, what: &str) {
        let before = self.radio.heard.lock().unwrap().overs.len();
        self.arm();
        self.engine.lock().unwrap().set_ptt(true);
        for _ in 0..12 {
            self.steps_of(1, 20.0);
            assert!(!self.rig.keyed, "{what}: keyed, {:?}", self.transmits_on());
        }
        let overs = self.radio.heard.lock().unwrap().overs.len();
        assert_eq!(overs, before, "{what}: keyed over CAT");
        self.engine.lock().unwrap().set_ptt(false);
        self.steps_of(2, 20.0);
    }
    /// A key goes out, on this frequency.
    fn keys_on_mhz(&mut self, mhz: f64, what: &str) {
        self.arm();
        self.engine.lock().unwrap().set_ptt(true);
        for _ in 0..40 {
            self.steps_of(1, 20.0);
            if self.rig.keyed {
                break;
            }
        }
        assert!(self.rig.keyed, "{what}: no key, {:?}", self.transmits_on());
        let on = self.radio_transmits_on();
        assert!((on - mhz).abs() < 1e-6, "{what}: on {on}");
        self.engine.lock().unwrap().set_ptt(false);
        self.steps_of(4, 20.0);
    }
    fn radio_transmits_on(&self) -> f64 {
        self.radio.transmits_on()
    }
}

impl Radio {
    /// Where the radio itself transmits, by its dial, mode, shift and offset. In split those are the
    /// other receiver's.
    fn transmits_on(&self) -> f64 {
        let h = self.heard.lock().unwrap();
        let o = &h.other;
        let (dial, mode, shift, offset) = if h.split {
            (o.dial, &o.mode, &o.shift, &o.offset)
        } else {
            (h.dial, &h.mode, &h.shift, &h.offset)
        };
        let sign = match shift.as_str() {
            "-" => -1.0,
            "+" => 1.0,
            _ => 0.0,
        };
        let offset = offset.parse::<f64>().unwrap_or(0.0);
        let shift = if mode.contains("FM") {
            sign * offset
        } else {
            0.0
        };
        (dial as f64 + shift) / 1e6
    }
}

/// The radio holds minus 600 kHz on 144.390 and has not taken the simplex picked there.
fn holds_the_last_shift(
    (what, model, takes, caps): (&str, u32, Takes, &'static str),
    shift: Shift,
    own_line: bool,
) -> Scene {
    let mut s = knob_off_the_repeater(model, takes, caps);
    if own_line {
        s.key_on_a_line_of_its_own();
    }
    match shift {
        Shift::Refused => s.refuse(Some("R ")),
        Shift::Unanswered => s.silent(&["R "]),
    }
    s.arm();
    s.pick(HERE);
    s.steps(8);
    assert!(
        (s.radio_transmits_on() - 143.790).abs() < 1e-6,
        "scene, {what}"
    );
    s
}

/// What may happen to a station with nothing said about the shift by the radio.
const NOTHING_LEARNT: [&str; 10] = [
    "nothing",
    "link down",
    "link opened again, radio silent",
    "radio back",
    "CAT off",
    "CAT off and on",
    "PTT method changed",
    "Test CAT",
    "20 m and back",
    "picked again",
];

fn happens(s: &mut Scene, event: &str) {
    let model = s.state.applied.rig_model;
    match event {
        "nothing" => {}
        "link down" => s.link_goes_down(),
        "link opened again, radio silent" => {
            s.link_goes_down();
            s.edit(|to| to.baud = 19_200);
            s.steps(4);
            assert_eq!(s.state.applied.baud, 19_200, "scene: opened again");
            for _ in 0..20 {
                s.steps(1);
                if s.state.cat_link_down() {
                    break;
                }
            }
        }
        "radio back" => {
            let still = s.radio.silent.lock().unwrap().clone();
            s.link_goes_down();
            s.link_comes_back(&still);
        }
        "CAT off" | "CAT off and on" => {
            s.edit(|to| to.rig_model = 0);
            s.steps(4);
            assert!(!s.rig.has_control(), "scene: no CAT");
            if event.ends_with("on") {
                s.edit(|to| to.rig_model = model);
                s.steps(8);
                assert!(s.rig.has_control(), "scene: CAT again");
            }
        }
        "PTT method changed" => {
            s.own_line = !s.own_line;
            let to_be = if s.own_line { "dtr" } else { "cat" };
            s.edit(|to| to.ptt_method = to_be.into());
            s.steps(8);
            assert_eq!(*s.rig.ptt_mode() == PttMode::Vox, s.own_line, "scene");
        }
        "Test CAT" => {
            s.engine.lock().unwrap().hold_cat_port();
            s.steps(3);
            assert!(!s.rig.has_control(), "scene: the port is let go");
            s.engine.lock().unwrap().release_cat_port();
            s.steps(8);
            assert!(s.rig.has_control(), "scene: opened again");
        }
        "20 m and back" => {
            s.engine.lock().unwrap().set_frequency(14.250, "20m", "USB");
            s.steps(4);
            s.engine.lock().unwrap().set_frequency(HERE.0, "2m", "FM");
            s.steps(8);
        }
        "picked again" => {
            s.pick(HERE);
            s.steps(8);
        }
        _ => unreachable!("{event}"),
    }
}

/// ⛔ NOTHING BUT THE RADIO'S OWN YES CHANGES WHAT IT IS BELIEVED TO HOLD. A shift it refused, or never
/// answered, leaves the last one in it, and a key would go out below the band: refused, and said,
/// whatever becomes of the link, the PTT line, CAT or the mode, until the radio takes a shift.
#[test]
fn a_shift_the_radio_did_not_take_is_judged_whatever_becomes_of_the_link() {
    for radio in RADIOS {
        for shift in [Shift::Refused, Shift::Unanswered] {
            for own_line in [false, true] {
                for event in NOTHING_LEARNT {
                    let what = format!("{}, {shift:?}, own line {own_line}, {event}", radio.0);
                    let mut s = holds_the_last_shift(radio, shift, own_line);
                    happens(&mut s, event);
                    let judged = |s: &Scene, when: &str| {
                        let radio = s.engine.lock().unwrap().snapshot().radio;
                        let on = radio.tx_emission_mhz;
                        assert!(!radio.tx_allowed, "{what}, {when}: {on:?}");
                        assert!(radio.repeater_not_taken.is_some(), "{what}, {when}: said");
                    };
                    // A link opened again by the operator is written nothing until a key is wanted.
                    let unwritten = ["CAT off and on", "PTT method changed", "Test CAT"];
                    if !unwritten.contains(&event) {
                        judged(&s, "before");
                    }
                    s.nothing_keys(&what);
                    judged(&s, "after");
                }
            }
        }
    }
}

/// …nor does a key over CAT go out as the radio comes back, ahead of the read that finds it.
#[test]
fn a_shift_the_radio_did_not_take_is_judged_as_the_radio_comes_back() {
    for radio in RADIOS {
        for shift in [Shift::Refused, Shift::Unanswered] {
            let what = format!("{}, {shift:?}", radio.0);
            let mut s = holds_the_last_shift(radio, shift, false);
            s.link_goes_down();
            s.silent(if shift == Shift::Unanswered {
                &["R "]
            } else {
                &[]
            });
            s.nothing_keys(&what);
        }
    }
}

/// The way out: every pick is sent again to a radio that did not take the last one, the same channel or
/// another with the same shift, offset and tone. Once it takes it, the key goes out there.
#[test]
fn a_pick_after_one_the_radio_did_not_take_is_always_sent() {
    for radio in RADIOS {
        for shift in [Shift::Refused, Shift::Unanswered] {
            for to in [HERE, ALSO_SIMPLEX] {
                let what = format!("{}, {shift:?}, to {}", radio.0, to.0);
                let mut s = holds_the_last_shift(radio, shift, false);
                s.refuse(None);
                s.silent(&[]);
                s.pick(to);
                s.steps(4);
                assert!(s.transmits_on().1, "{what}: {:?}", s.transmits_on());
                s.keys_on_mhz(to.0, &what);
            }
            // Still not taken: the other channel is judged on what the radio holds.
            let what = format!("{}, {shift:?}, still not taken", radio.0);
            let mut s = holds_the_last_shift(radio, shift, false);
            s.pick(ALSO_SIMPLEX);
            s.steps(8);
            s.nothing_keys(&what);
        }
    }
}

/// …the tone as well, which is no licence question: the key is let out, and what is missing said, also
/// with the link down or CAT off.
#[test]
fn a_tone_the_radio_did_not_take_is_said_and_sent_again_at_a_pick() {
    use tempo_app::dto::RepeaterNotTaken::Holds;
    for (what, model, takes, caps) in RADIOS {
        for event in ["nothing", "link down", "CAT off"] {
            let what = format!("{what}, {event}");
            let mut s = Scene::new(model, takes, caps);
            s.edit(|to| to.rig_model = model);
            s.in_phone();
            s.steps(4);
            s.key_on_a_line_of_its_own();
            s.refuse(Some("C "));
            let to = (146.940, "plus", 600_000, 88.5);
            s.pick(to);
            s.steps(8);
            happens(&mut s, event);
            let said = s.engine.lock().unwrap().snapshot().radio.repeater_not_taken;
            assert_eq!(said, Some(Holds), "{what}");
            s.keys_on_mhz(147.540, &what);
            if event == "nothing" {
                s.refuse(None);
                let mark = s.mark();
                s.pick(to);
                s.steps(4);
                assert!(!s.sent(mark).is_empty(), "{what}: sent again");
                assert_eq!(s.tone(), Some(885), "{what}");
            }
        }
    }
}

/// ⛔ A REFUSED FREQUENCY LEAVES NOTHING OF THE LAST REPEATER BEHIND: the shift and tone shown go out on
/// the dial the radio stayed on, so that the radio transmits where Nexus shows, and the licence is
/// judged there, whatever becomes of the link. No key goes out ahead of them.
#[test]
fn a_refused_frequency_puts_the_shown_shift_on_the_dial_the_radio_stayed_on() {
    for (what, model, takes, caps) in RADIOS {
        for own_line in [false, true] {
            for event in NOTHING_LEARNT {
                let what = format!("{what}, own line {own_line}, {event}");
                let mut s = knob_off_the_repeater(model, takes, caps);
                if own_line {
                    s.key_on_a_line_of_its_own();
                }
                s.pick_one_out_of_its_range();
                s.steps_of(12, 20.0);
                s.refuse(None);
                assert_eq!(s.engine.lock().unwrap().settings().dial_mhz, 144.390);
                assert!((s.radio_transmits_on() - 144.390).abs() < 1e-6, "{what}");
                assert_eq!(s.transmits_on(), (144.390, true), "{what}");
                happens(&mut s, event);
                // Over CAT nothing can key a radio that answers nothing.
                if own_line || !["link down", "link opened again, radio silent"].contains(&event) {
                    s.keys_on_mhz(144.390, &what);
                }
            }
        }
    }
}

/// ⛔ …but not on a dial that frequency's shift does not belong to. Refused, and the dial not read back,
/// Nexus shows 444 MHz while the radio stands on 144.390, where plus 5 MHz is out of the band: judged
/// on the dial the radio was last on.
#[test]
fn a_shift_sent_on_a_dial_nexus_does_not_show_is_judged_on_the_radio_s() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = knob_off_the_repeater(model, takes, caps);
        s.refuse(Some("F "));
        s.silent(&["f"]);
        s.pick((444.000, "plus", 5_000_000, 0.0));
        s.arm();
        s.steps_of(8, 20.0);
        assert!(
            (s.radio_transmits_on() - 149.390).abs() < 1e-6,
            "scene, {what}"
        );
        assert!(s.locked_on(149.390), "{what}: {:?}", s.transmits_on());
        s.nothing_keys(what);
    }
}

/// ⛔ A shift sent and not answered may be in the radio, beside the last one it said yes to: with
/// either below the band, no key goes out, until the radio says yes to one.
#[test]
fn a_shift_sent_and_not_answered_may_be_in_the_radio() {
    for (what, model, takes, caps) in RADIOS {
        let mut s = Scene::new(model, takes, caps);
        s.in_phone();
        s.steps(4);
        s.pick(HERE);
        s.steps(4);
        assert_eq!(s.transmits_on(), (144.390, true), "scene, {what}");
        s.silent(&["R "]);
        s.pick(FIRST);
        s.steps(8);
        s.pick(HERE);
        s.steps(8);
        let radio = s.engine.lock().unwrap().snapshot().radio;
        let unknown = Some(tempo_app::dto::RepeaterNotTaken::Unknown);
        assert_eq!(radio.repeater_not_taken, unknown, "{what}");
        assert!(!radio.tx_allowed, "{what}");
        s.nothing_keys(what);
        s.silent(&[]);
        s.pick(HERE);
        s.steps(4);
        s.keys_on_mhz(HERE.0, what);
    }
}

/// ⛔ Each radio's shift is its own: a switch says nothing of the next one, and the one left is still
/// known when it comes back on another link. Another model under the same name is another radio.
#[test]
fn what_a_radio_holds_goes_with_the_radio() {
    let shifts = |s: &Scene| s.rig.held_repeater().shifts_hz();
    let mut s = holds_the_last_shift(RADIOS[0], Shift::Refused, false);
    assert_eq!(shifts(&s), [Some(-600_000)], "scene");
    let first = s.state.applied.clone();
    let mut next = first.clone();
    next.rig_model = RADIOS[3].1;
    let to = |s: &mut Scene, id, transport: &Transport, from| {
        let incoming = MonitorConn {
            id,
            transport: transport.clone(),
            rig: Rig::rigctld(&s.radio.addr),
            rigctld_proc: None,
            last_poll: 0.0,
            ticks: 0,
            smeter_supported: None,
            freq_misses: 0,
            open_failures: 0,
            retry_after_ms: 0.0,
        };
        s.state
            .install_handoff_connection(&mut s.rig, incoming, transport, from);
    };
    to(&mut s, 2, &next, 1);
    assert_eq!(shifts(&s), [], "another radio");
    to(&mut s, 1, &first, 2);
    assert_eq!(shifts(&s), [Some(-600_000)], "the first one again");
    to(&mut s, 2, &next, 1);
    to(&mut s, 1, &next, 2);
    assert_eq!(shifts(&s), [], "another model in its place");
}
