//! The broker against real rigctld: Hamlib's extended response protocol, several commands on one
//! line, and the program-control reads, each checked byte for byte against what Hamlib 4.6.5's
//! own `rigctld -m 1` (its dummy radio) answered to the same line.
//!
//! The backend below is set to the dummy radio's state where the dummy's answer is the one being
//! compared (145 MHz, FM, a 15 kHz passband, no split), so a difference in these strings is a
//! difference in the protocol, never in the radio.

use super::*;
use std::sync::Mutex;

/// A backend answering like Hamlib's dummy radio, which counts every setter it is handed.
struct Dummyish {
    freq: Mutex<u64>,
    mode: Mutex<(String, u32)>,
    ptt: Mutex<bool>,
    /// Every setter call, by name: the "no new write path" promise reads this.
    writes: Mutex<Vec<String>>,
    split: Option<(bool, String)>,
}

impl Default for Dummyish {
    fn default() -> Self {
        Dummyish {
            freq: Mutex::new(145_000_000),
            mode: Mutex::new(("FM".into(), 15_000)),
            ptt: Mutex::new(false),
            writes: Mutex::new(Vec::new()),
            split: Some((false, "None".into())),
        }
    }
}

impl Dummyish {
    fn wrote(&self, what: &str) {
        self.writes.lock().unwrap().push(what.to_string());
    }
    fn writes(&self) -> Vec<String> {
        self.writes.lock().unwrap().clone()
    }
}

impl RigBackend for Dummyish {
    fn freq_hz(&self) -> u64 {
        *self.freq.lock().unwrap()
    }
    fn mode(&self) -> (String, u32) {
        self.mode.lock().unwrap().clone()
    }
    fn ptt(&self) -> bool {
        *self.ptt.lock().unwrap()
    }
    fn set_freq(&self, hz: u64) -> bool {
        self.wrote("set_freq");
        *self.freq.lock().unwrap() = hz;
        true
    }
    fn set_mode(&self, mode: &str, pbw: u32) -> bool {
        self.wrote("set_mode");
        let mut m = self.mode.lock().unwrap();
        // The dummy keeps its passband for a width of 0 ("the radio's default").
        let pbw = if pbw == 0 { m.1 } else { pbw };
        *m = (mode.to_string(), pbw);
        true
    }
    fn set_ptt(&self, on: bool) -> bool {
        self.wrote("set_ptt");
        *self.ptt.lock().unwrap() = on;
        true
    }
    fn set_vfo(&self, vfo: &str) -> bool {
        self.wrote("set_vfo");
        vfo == "VFOA"
    }
    fn try_split(&self) -> Option<(bool, String)> {
        self.split.clone()
    }
    fn split_freq_hz(&self) -> Option<u64> {
        Some(0)
    }
    fn split_mode(&self) -> Option<(String, u32)> {
        Some((String::new(), 0))
    }
    fn rit_hz(&self) -> Option<i32> {
        Some(0)
    }
    fn xit_hz(&self) -> Option<i32> {
        Some(0)
    }
    fn level(&self, name: &str) -> Option<String> {
        match name {
            "STRENGTH" => Some("-44".into()),
            "SWR" => Some("0".into()),
            "RFPOWER_METER_WATTS" => Some("32.8125".into()),
            _ => None,
        }
    }
    fn readable_levels(&self) -> &'static [&'static str] {
        &["SWR", "STRENGTH"]
    }
    fn func(&self, token: &str) -> Option<bool> {
        (token == "FAGC").then_some(false)
    }
    fn set_func(&self, _token: &str, _on: bool) -> Option<bool> {
        self.wrote("set_func");
        Some(true)
    }
    fn set_level(&self, _name: &str, _value: &str) -> Option<bool> {
        self.wrote("set_level");
        Some(true)
    }
    fn send_morse(&self, _text: &str) -> Option<bool> {
        self.wrote("send_morse");
        // The dummy has no keyer: RPRT -1.
        Some(false)
    }
    fn stop_morse(&self) -> Option<bool> {
        self.wrote("stop_morse");
        Some(true)
    }
    fn send_voice_mem(&self, _ch: u32) -> Option<bool> {
        self.wrote("send_voice_mem");
        Some(true)
    }
    fn set_split(&self, _on: bool, _tx_vfo: &str) -> Option<bool> {
        self.wrote("set_split");
        Some(true)
    }
    fn set_split_freq(&self, _hz: u64) -> Option<bool> {
        self.wrote("set_split_freq");
        Some(true)
    }
    fn set_split_mode(&self, _mode: &str, _pbw: i32) -> Option<bool> {
        self.wrote("set_split_mode");
        Some(true)
    }
    fn set_rit(&self, _hz: i32) -> Option<bool> {
        self.wrote("set_rit");
        Some(true)
    }
    fn set_xit(&self, _hz: i32) -> Option<bool> {
        self.wrote("set_xit");
        Some(true)
    }
    fn set_rptr_shift(&self, _s: &str) -> Option<bool> {
        self.wrote("set_rptr_shift");
        Some(true)
    }
    fn set_rptr_offset(&self, _hz: i64) -> Option<bool> {
        self.wrote("set_rptr_offset");
        Some(true)
    }
    fn set_ctcss(&self, _t: u32) -> Option<bool> {
        self.wrote("set_ctcss");
        Some(true)
    }
    fn vfo_info(&self, vfo: &str) -> Option<VfoInfo> {
        (vfo == "VFOA").then(|| {
            let (mode, width) = self.mode();
            VfoInfo {
                hz: self.freq_hz(),
                mode,
                width,
                split: false,
                sat_mode: false,
            }
        })
    }
    fn vfo_list(&self) -> Option<&'static [&'static str]> {
        Some(&[
            "VFOA", "VFOB", "VFOC", "SubA", "SubB", "MainA", "MainB", "Sub", "Main", "MEM",
        ])
    }
    fn settable_vfos(&self) -> Option<&'static [&'static str]> {
        self.vfo_list()
    }
    fn mode_names(&self) -> Option<&'static str> {
        Some("AM CW USB LSB RTTY FM WFM CWR RTTYR")
    }
}

/// The whole reply to one line, as the connection writes it.
fn answer(line: &str, b: &dyn RigBackend) -> String {
    handle_line(line, b).reply
}

/// ⭐ P1: EVERY EXTENDED-RESPONSE FORM, BYTE FOR BYTE AS RIGCTLD 4.6.5 ANSWERED IT. Each pair is a
/// line sent to `rigctld -m 1 -t 14601` (Hamlib 4.6.5) and the bytes it wrote back, on a fresh
/// connection, in the order sent: the dummy's state moves with the writes exactly as this
/// backend's does. Hamlib's `rigctld(1)` names four prefixes: `+` (one item per line) and
/// `;` `|` `,` (that character between items).
#[test]
fn extended_replies_are_rigctlds_bytes() {
    let b = Dummyish::default();
    for (line, want) in [
        ("f", "145000000\n"),
        ("+f", "get_freq:\nFrequency: 145000000\nRPRT 0\n"),
        (";f", "get_freq:;Frequency: 145000000;RPRT 0\n"),
        ("|f", "get_freq:|Frequency: 145000000|RPRT 0\n"),
        (",f", "get_freq:,Frequency: 145000000,RPRT 0\n"),
        ("+\\get_freq", "get_freq:\nFrequency: 145000000\nRPRT 0\n"),
        ("m", "FM\n15000\n"),
        ("+m", "get_mode:\nMode: FM\nPassband: 15000\nRPRT 0\n"),
        (";m", "get_mode:;Mode: FM;Passband: 15000;RPRT 0\n"),
        ("+t", "get_ptt:\nPTT: 0\nRPRT 0\n"),
        ("v", "VFOA\n"),
        ("+v", "get_vfo:\nVFO: VFOA\nRPRT 0\n"),
        ("s", "0\nNone\n"),
        ("+s", "get_split_vfo:\nSplit: 0\nTX VFO: None\nRPRT 0\n"),
        (";s", "get_split_vfo:;Split: 0;TX VFO: None;RPRT 0\n"),
        ("i", "0\n"),
        ("+i", "get_split_freq:\nTX Frequency: 0\nRPRT 0\n"),
        ("x", "\n0\n"),
        ("+x", "get_split_mode:\nTX Mode: \nTX Passband: 0\nRPRT 0\n"),
        ("j", "0\n"),
        ("+j", "get_rit:\nRIT: 0\nRPRT 0\n"),
        (";j", "get_rit:;RIT: 0;RPRT 0\n"),
        ("z", "0\n"),
        ("+z", "get_xit:\nXIT: 0\nRPRT 0\n"),
        ("\\get_powerstat", "1\n"),
        (
            "+\\get_powerstat",
            "get_powerstat:\nPower Status: 1\nRPRT 0\n",
        ),
        (
            ",\\get_powerstat",
            "get_powerstat:,Power Status: 1,RPRT 0\n",
        ),
        ("+\\chk_vfo", "ChkVFO: 0\n"),
        (";\\chk_vfo", "ChkVFO: 0\n\n"),
        ("\\get_lock_mode", "0\nRPRT 0\n"),
        ("+\\get_lock_mode", "get_lock_mode:\nLocked: 0\nRPRT 0\n"),
        (";\\get_lock_mode", "get_lock_mode:;Locked: 0\nRPRT 0\n"),
        ("l STRENGTH", "-44\n"),
        ("+l STRENGTH", "get_level: STRENGTH\n-44\nRPRT 0\n"),
        (";l STRENGTH", "get_level: STRENGTH;-44;RPRT 0\n"),
        ("+l SWR", "get_level: SWR\n0\nRPRT 0\n"),
        (
            "+l RFPOWER_METER_WATTS",
            "get_level: RFPOWER_METER_WATTS\n32.8125\nRPRT 0\n",
        ),
        ("u FAGC", "0\n"),
        ("+u FAGC", "get_func: FAGC\n0\nRPRT 0\n"),
        (";u FAGC", "get_func: FAGC;0;RPRT 0\n"),
        ("M ?", "AM CW USB LSB RTTY FM WFM CWR RTTYR\nRPRT 0\n"),
        (
            "+M ?",
            "set_mode: ?\nAM CW USB LSB RTTY FM WFM CWR RTTYR\nRPRT 0\n",
        ),
        (
            ";M ?",
            "set_mode: ?;AM CW USB LSB RTTY FM WFM CWR RTTYR\nRPRT 0\n",
        ),
        (
            "V ?",
            "VFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \nRPRT 0\n",
        ),
        (
            "+V ?",
            "set_vfo: ?\nVFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \nRPRT 0\n",
        ),
        (
            ";V ?",
            "set_vfo: ?;VFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \nRPRT 0\n",
        ),
        (
            "\\get_vfo_list",
            "VFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \x00\n",
        ),
        (
            "+\\get_vfo_list",
            "get_vfo_list:\nVFOs: VFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \x01\nRPRT 0\n",
        ),
        (
            ";\\get_vfo_list",
            "get_vfo_list:;VFOs: VFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \x01\nRPRT 0\n",
        ),
        // The writes, in the order rigctld was sent them.
        ("F 14074000", "RPRT 0\n"),
        ("+F 14074000", "set_freq: 14074000\nRPRT 0\n"),
        (";F 14074000", "set_freq: 14074000;RPRT 0\n"),
        ("+F 14074000.000000", "set_freq: 14074000.000000\nRPRT 0\n"),
        ("+F abc", "set_freq: abc\nRPRT -1\n"),
        ("+\\set_freq 14074000", "set_freq: 14074000\nRPRT 0\n"),
        ("M USB 0", "RPRT 0\n"),
        ("+M USB 0", "set_mode: USB 0\nRPRT 0\n"),
        ("+T 0", "set_ptt: 0\nRPRT 0\n"),
        ("+V VFOA", "set_vfo: VFOA\nRPRT 0\n"),
        ("+S 0 VFOA", "set_split_vfo: 0 VFOA\nRPRT 0\n"),
        (";S 0 VFOA", "set_split_vfo: 0 VFOA;RPRT 0\n"),
        ("+I 14074000", "set_split_freq: 14074000\nRPRT 0\n"),
        ("+X USB 0", "set_split_mode: USB 0\nRPRT 0\n"),
        ("+J 0", "set_rit: 0\nRPRT 0\n"),
        ("+Z 0", "set_xit: 0\nRPRT 0\n"),
        ("+L RFPOWER 0.5", "set_level: RFPOWER 0.5\nRPRT 0\n"),
        ("+U FAGC 0", "set_func: FAGC 0\nRPRT 0\n"),
        ("+R +", "set_rptr_shift: +\nRPRT 0\n"),
        ("+O 600", "set_rptr_offs: 600\nRPRT 0\n"),
        ("+C 885", "set_ctcss_tone: 885\nRPRT 0\n"),
        ("+\\stop_morse", "stop_morse:\nRPRT 0\n"),
        ("+\\send_voice_mem 1", "send_voice_mem: 1\nRPRT 0\n"),
        ("+b hello", "send_morse: hello\nRPRT -1\n"),
        (";b hello", "send_morse: hello;RPRT -1\n"),
        ("+\\send_morse hello", "send_morse: hello\nRPRT -1\n"),
        // After the dial and mode writes above, as the dummy answered then.
        ("\\get_vfo_info VFOA", "14074000\nUSB\n15000\n0\n0\n"),
        (
            "+\\get_vfo_info VFOA",
            "get_vfo_info: VFOA\nFreq: 14074000\nMode: USB\nWidth: 15000\nSplit: 0\nSatMode: 0\nRPRT 0\n",
        ),
        (
            ";\\get_vfo_info VFOA",
            "get_vfo_info: VFOA;Freq: 14074000;Mode: USB;Width: 15000;Split: 0;SatMode: 0;RPRT 0\n",
        ),
    ] {
        assert_eq!(answer(line, &b), want, "{line:?}");
    }
}

/// ⭐ P2: SEVERAL COMMANDS ON ONE LINE, each answered in turn, as rigctld 4.6.5 answered them.
/// Hamlib reads a one-letter verb as ONE character, so `;f;m` is two commands, and a prefix
/// belongs to the command it stands in front of: `+f m` extends only the first.
#[test]
fn several_commands_on_a_line_are_each_answered_as_rigctld_answers_them() {
    let b = Dummyish::default();
    *b.freq.lock().unwrap() = 146_000_000;
    for (line, want) in [
        ("f m", "146000000\nFM\n15000\n"),
        ("f m v", "146000000\nFM\n15000\nVFOA\n"),
        (
            "+f +m +v",
            "get_freq:\nFrequency: 146000000\nRPRT 0\nget_mode:\nMode: FM\nPassband: 15000\nRPRT 0\nget_vfo:\nVFO: VFOA\nRPRT 0\n",
        ),
        ("+f m", "get_freq:\nFrequency: 146000000\nRPRT 0\nFM\n15000\n"),
        (
            ";f;m",
            "get_freq:;Frequency: 146000000;RPRT 0\nget_mode:;Mode: FM;Passband: 15000;RPRT 0\n",
        ),
        (
            ";f ;m",
            "get_freq:;Frequency: 146000000;RPRT 0\nget_mode:;Mode: FM;Passband: 15000;RPRT 0\n",
        ),
        ("f;m", "146000000\nget_mode:;Mode: FM;Passband: 15000;RPRT 0\n"),
        (
            "+M ? +f",
            "set_mode: ?\nAM CW USB LSB RTTY FM WFM CWR RTTYR\nRPRT 0\nget_freq:\nFrequency: 146000000\nRPRT 0\n",
        ),
        (
            "V ? f",
            "VFOA VFOB VFOC SubA SubB MainA MainB Sub Main MEM \nRPRT 0\n146000000\n",
        ),
        ("F 14074000 f", "RPRT 0\n14074000\n"),
        (
            "F 14074000 +f",
            "RPRT 0\nget_freq:\nFrequency: 14074000\nRPRT 0\n",
        ),
        ("M USB 0 m", "RPRT 0\nUSB\n15000\n"),
        (
            "+M USB 0 +m",
            "set_mode: USB 0\nRPRT 0\nget_mode:\nMode: USB\nPassband: 15000\nRPRT 0\n",
        ),
        ("T 0 t", "RPRT 0\n0\n"),
    ] {
        assert_eq!(answer(line, &b), want, "{line:?}");
    }
}

/// `l ?` lists the levels the backend reads, each followed by a space, then the separator and a
/// newline, as rigctld 4.6.5 prints its own list (`get_level`'s `?` branch).
#[test]
fn the_level_list_has_rigctlds_shape() {
    let b = Dummyish::default();
    assert_eq!(answer("l ?", &b), "SWR STRENGTH \n\n");
    assert_eq!(
        answer("+l ?", &b),
        "get_level: ?\nSWR STRENGTH \n\nRPRT 0\n"
    );
    assert_eq!(answer(";l ?", &b), "get_level: ?;SWR STRENGTH ;\nRPRT 0\n");
}

/// `\get_rig_info`'s last line is a CRC-32 of the lines above it (Hamlib's `rig_get_rig_info`).
/// CONTROL first: the dummy's own answer, captured from rigctld 4.6.5, checks out under this
/// module's CRC. Then this backend's answer, laid out as Hamlib lays it out.
#[test]
fn rig_info_carries_hamlibs_crc() {
    let dummy = "VFO=VFOA Freq=14074000 Mode=USB Width=2400 RX=1 TX=1\n\
                 VFO=VFOB Freq=146000000 Mode=FM Width=15000 RX=0 TX=0\n\
                 Split=0 SatMode=0\nRig=Dummy\nApp=Hamlib\nVersion=20241103 1.1.0\nModel=1\n";
    assert_eq!(crc32(dummy.as_bytes()), 0x1b84552e);
    let b = Dummyish::default();
    let body = "VFO=VFOA Freq=145000000 Mode=FM Width=15000 RX=1 TX=1\n\
                VFO=VFOB Freq=0 Mode=None Width=0 RX=0 TX=0\n\
                Split=0 SatMode=0\nRig=NET rigctl\nApp=Hamlib\nVersion=20241103 1.1.0\nModel=2\n";
    let want = format!("{body}CRC=0x{:08x}\n\n", crc32(body.as_bytes()));
    assert_eq!(answer("\\get_rig_info", &b), want);
    assert_eq!(
        answer("+\\get_rig_info", &b),
        format!("get_rig_info:\n{want}RPRT 0\n")
    );
}

/// ⭐ P2, the safety half: a key asked for with a prefix, or beside another command on its line,
/// is tracked like a plain `T 1`, so a client that drops keyed is unkeyed. The last `T` on a
/// line is the state the line leaves.
#[test]
fn a_prefixed_or_shared_line_key_is_tracked_for_the_drop_fail_safe() {
    let b = Dummyish::default();
    for (line, want) in [
        ("+T 1", Some(true)),
        (";\\set_ptt 1", Some(true)),
        ("f T 1", Some(true)),
        ("T 1 t", Some(true)),
        ("T 1 T 0", Some(false)),
        ("+f +m", None),
    ] {
        assert_eq!(handle_line(line, &b).ptt_set, want, "{line:?}");
    }
    // At the connection: `+T 1` keys, the client drops, the fail-safe unkeys.
    let backend: Arc<dyn RigBackend> = Arc::new(Dummyish::default());
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let srv = backend.clone();
    let server = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        serve_connection(stream, srv);
    });
    let mut client = TcpStream::connect(addr).unwrap();
    client.write_all(b"+T 1\n").unwrap();
    for _ in 0..200 {
        if backend.ptt() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert!(backend.ptt(), "the prefixed key reaches the backend");
    drop(client);
    server.join().unwrap();
    assert!(!backend.ptt(), "the drop fail-safe unkeys it");
}

/// ⭐ P7: A LINE WHOSE FIRST WORD IS NO RIGCTLD VERB, AND EVERY ONE-COMMAND PLAIN LINE, IS ANSWERED
/// EXACTLY AS BEFORE. These are the bytes this server wrote for each before the extended protocol
/// existed (each also `handle_command`'s own answer), including the shapes a real rigctld reads
/// differently (`zz` is two `z` to Hamlib) and the shapes Nexus's own radio loop sends that a
/// command-per-character reader would split (`L Sub AF 1`).
#[test]
fn unknown_lines_and_single_plain_commands_answer_as_before() {
    let b = crate::rigctld_server::tests::MockRig::default();
    for (line, want) in [
        ("\\warble", "RPRT -11\n"),
        ("\\foo bar", "RPRT -11\n"),
        ("zz", "RPRT -11\n"),
        ("fm", "RPRT -11\n"),
        ("hello world", "RPRT -11\n"),
        ("+zz", "RPRT -11\n"),
        ("f", "14074000\n"),
        ("F 14074000 extra", "RPRT 0\n"),
        ("M USB", "RPRT 0\n"),
        ("M", "RPRT -1\n"),
        ("T", "RPRT -1\n"),
        ("b", "RPRT -11\n"),
        ("w FA;", "RPRT -11\n"),
        ("L Sub AF 1", "RPRT -11\n"),
        ("L AF 1", "RPRT -11\n"),
        ("\\set_lock_mode 1", "RPRT -11\n"),
        ("\\get_dcd", "RPRT -11\n"),
        ("\\chk_vfo", "CHKVFO 0\n"),
        ("s", "0\nVFOA\n"),
        ("j", "RPRT -11\n"),
        ("z", "RPRT -11\n"),
        ("i", "RPRT -11\n"),
        ("\\get_vfo_info VFOA", "RPRT -11\n"),
        ("\\get_rig_info", "RPRT -11\n"),
        ("\\get_vfo_list", "RPRT -11\n"),
        ("l ?", "RPRT -11\n"),
        ("V ?", "RPRT 0\n"),
        ("M ?", "RPRT 0\n"),
    ] {
        let before = match handle_command(line, &b) {
            Handled::Reply(r) => r,
            Handled::Close => "<close>".into(),
        };
        assert_eq!(answer(line, &b), want, "{line:?} through the line reader");
        assert_eq!(before, want, "{line:?} through handle_command");
    }
    assert!(handle_line("q", &b).close);
}

/// ⭐ P8: NO NEW WRITE PATH. Every read this phase serves, in every spelling, reaches no setter;
/// and a prefixed write reaches exactly the setter its plain form does, once.
#[test]
fn reads_reach_no_setter_and_a_prefixed_write_reaches_only_its_own() {
    let b = Dummyish::default();
    for line in [
        "s",
        "+s",
        "i",
        "+i",
        "x",
        "+x",
        "j",
        "+j",
        "z",
        "+z",
        "l STRENGTH",
        "+l SWR",
        "l RFPOWER_METER_WATTS",
        "l ?",
        "+l ?",
        "M ?",
        "+M ?",
        "V ?",
        ";V ?",
        "\\get_vfo_list",
        "+\\get_vfo_list",
        "\\get_vfo_info VFOA",
        "+\\get_vfo_info VFOB",
        "\\get_rig_info",
        "+\\get_rig_info",
        "\\dump_state",
        "+\\dump_state",
        "+\\chk_vfo",
        "+\\get_lock_mode",
        "+t",
        "+v",
        "+f",
        "+m",
        "f m v",
        "+f +m +v",
        ";f;m",
        "\\get_dcd",
        "+\\get_dcd",
    ] {
        let _ = answer(line, &b);
        assert!(b.writes().is_empty(), "{line:?} wrote {:?}", b.writes());
    }
    for (line, setter) in [
        ("+F 7074000", "set_freq"),
        ("+M USB 0", "set_mode"),
        ("+T 0", "set_ptt"),
        (";V VFOA", "set_vfo"),
        ("+S 0 VFOA", "set_split"),
        ("+L RFPOWER 0.5", "set_level"),
        ("+b CQ TEST", "send_morse"),
    ] {
        b.writes.lock().unwrap().clear();
        let _ = answer(line, &b);
        assert_eq!(b.writes(), vec![setter.to_string()], "{line:?}");
    }
}

/// P4: `\dump_state` declares the levels a backend reads in its has_get_level line, the third of
/// the six capability masks, and nothing else moves: a backend that declares none sends the dump
/// it always sent.
#[test]
fn dump_state_declares_exactly_the_levels_read() {
    let b = Dummyish::default();
    let dump = match handle_command("\\dump_state", &b) {
        Handled::Reply(r) => r,
        Handled::Close => unreachable!(),
    };
    let tail: Vec<&str> = dump.lines().rev().take(6).collect();
    // From the end: set_parm, get_parm, set_level, get_level, set_func, get_func.
    assert_eq!(tail, ["0x0", "0x0", "0x0", "0x50000000", "0x0", "0x0"]);
    assert_eq!(dump.replace("0x50000000", "0x0"), DUMP_STATE);
    let plain = crate::rigctld_server::tests::MockRig::default();
    assert_eq!(
        match handle_command("\\dump_state", &plain) {
            Handled::Reply(r) => r,
            Handled::Close => unreachable!(),
        },
        DUMP_STATE
    );
}

/// Float levels print as rigctld prints them, C's `%g`: the dummy's `0.328125` and `32.8125`, a
/// meter's f32 reading without its binary tail, and the exponent form at the edges.
#[test]
fn float_levels_print_as_rigctld_prints_them() {
    for (v, want) in [
        (0.328125, "0.328125"),
        (32.8125, "32.8125"),
        (0.0, "0"),
        (f64::from(1.2f32), "1.2"),
        (f64::from(1.53f32), "1.53"),
        (100.0, "100"),
        (99.99999, "100"),
        (1234567.0, "1.23457e+06"),
        (0.00001234, "1.234e-05"),
        (0.0001, "0.0001"),
    ] {
        assert_eq!(hamlib_float(v).as_deref(), Some(want), "{v}");
    }
    assert_eq!(hamlib_float(f64::NAN), None);
    assert_eq!(hamlib_float(f64::INFINITY), None);
}
