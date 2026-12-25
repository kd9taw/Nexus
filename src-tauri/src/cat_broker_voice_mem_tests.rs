//! ⛔ A voice memory asked for over the shared CAT port transmits: the radio keys itself for it. So
//! it passes exactly what a program's own key (`T 1`) passes. Every state that refuses the one must
//! refuse the other, over a real connection, from one program and from two at once; and nothing
//! else a program can send on that port may start a transmission.

use crate::{engine_lock, EngineRig, SharedEngine};
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempo_app::engine::VoiceMemCmd;

/// Phone on 14.290 USB, an Extra, transmit on, programs allowed to key: a program's key is granted.
fn armed() -> SharedEngine {
    let shared: SharedEngine = Arc::new(std::sync::Mutex::new(tempo_app::engine::Engine::new(
        "KD9TAW", "EN52", 0,
    )));
    {
        let mut e = engine_lock(&shared);
        e.set_license_class("extra");
        let mut s = e.settings().clone();
        s.cat_broker_ptt = true;
        e.apply_settings(s);
        e.set_frequency(14.290, "20m", "USB");
        e.set_operating_mode("phone", false);
        e.set_tx_enabled(true);
        assert!(
            e.tx_enabled() && e.tx_allowed() && !e.on_air(),
            "premise: armed, legal and idle"
        );
    }
    shared
}

/// The shared port on a free loopback address.
fn broker(shared: &SharedEngine) -> SocketAddr {
    let backend: Arc<dyn tempo_audio::rigctld_server::RigBackend> =
        Arc::new(EngineRig::new(shared.clone()));
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || tempo_audio::rigctld_server::serve(listener, backend));
    addr
}

/// One connected program.
struct Program(TcpStream, BufReader<TcpStream>);

impl Program {
    fn connect(addr: SocketAddr) -> Self {
        let s = TcpStream::connect(addr).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let r = BufReader::new(s.try_clone().unwrap());
        Self(s, r)
    }

    /// Send a line; everything answered before the `\chk_vfo` sent after it.
    fn ask(&mut self, line: &str) -> String {
        self.0
            .write_all(format!("{line}\n\\chk_vfo\n").as_bytes())
            .unwrap();
        let mut out = String::new();
        loop {
            let mut reply = String::new();
            assert_ne!(self.1.read_line(&mut reply).unwrap(), 0, "hung up: {line}");
            if reply == "CHKVFO 0\n" {
                return out;
            }
            out.push_str(&reply);
        }
    }
}

const PLAY: &str = "\\send_voice_mem 1";

/// Other ways to spell the same request. Whether the port understands them or not, none of them may
/// play anything where a key is refused.
const OTHER_SPELLINGS: [&str; 5] = [
    "+\\send_voice_mem 1",
    ";\\send_voice_mem 1",
    "f \\send_voice_mem 1",
    "\\send_voice_mem 1 \\send_voice_mem 2",
    "T 0 \\send_voice_mem 1",
];

type Setup = fn(&SharedEngine);

/// Every state that refuses a program's `T 1`.
fn refusing() -> [(&'static str, Setup); 17] {
    [
        ("programs may not key", |s| {
            let mut e = engine_lock(s);
            let mut c = e.settings().clone();
            c.cat_broker_ptt = false;
            e.apply_settings(c);
        }),
        ("TX off", |s| engine_lock(s).set_tx_enabled(false)),
        ("Stop TX or Esc", |s| engine_lock(s).halt_tx()),
        ("outside the licence", |s| {
            let mut e = engine_lock(s);
            e.set_license_class("general");
            e.set_frequency(14.200, "20m", "USB");
            e.set_tx_enabled(true);
        }),
        ("passband over the band edge", |s| {
            let mut e = engine_lock(s);
            e.set_frequency(14.3485, "20m", "USB");
            e.set_tx_enabled(true);
        }),
        ("a Technician on 28.400", |s| {
            let mut e = engine_lock(s);
            e.set_license_class("technician");
            e.set_frequency(28.400, "10m", "USB");
            e.set_tx_enabled(true);
            assert!(e.tx_allowed(), "premise: the operator's own voice may");
        }),
        ("split off not confirmed", |s| {
            engine_lock(s).rig_split_unknown()
        }),
        ("split on, its frequency not known", |s| {
            engine_lock(s).observe_rig_split(true, None)
        }),
        ("a memory channel", |s| {
            let mut e = engine_lock(s);
            let mut c = e.settings().clone();
            c.split_detect_enabled = true;
            e.apply_settings(c);
            e.set_tx_enabled(true);
            assert!(e.tx_allowed(), "premise: allowed on a VFO");
            e.observe_rig_on_memory();
        }),
        ("split outside the licence", |s| {
            let mut e = engine_lock(s);
            e.set_license_class("general");
            e.set_tx_enabled(true);
            assert!(e.tx_allowed(), "premise: the dial itself is inside");
            e.rig_split_applied(14_160_000);
        }),
        ("band changed since the last arm", |s| {
            let mut e = engine_lock(s);
            e.set_frequency(7.200, "40m", "LSB");
            assert!(e.tx_enabled() && e.tx_allowed(), "premise: the hold alone");
        }),
        ("the operator's own mic", |s| engine_lock(s).set_ptt(true)),
        ("Tune", |s| engine_lock(s).set_tune(true)),
        ("an FT over on the air", |s| {
            engine_lock(s).app.set_transmitting(true)
        }),
        ("clock repair", |s| {
            engine_lock(s).hold_tx_for_clock_repair(Instant::now() + Duration::from_secs(600))
        }),
        ("a Remote device not approved", |s| {
            engine_lock(s).set_remote_transmit_held(true)
        }),
        ("high SWR stopped transmit", |s| {
            let mut e = engine_lock(s);
            let mut c = e.settings().clone();
            c.swr_stop_enabled = true;
            c.rig_model = 3081;
            c.rig_conn = "serial".into();
            c.icom_native_cat = true;
            c.swr_stop_threshold = 2.5;
            e.apply_settings(c);
            e.set_tx_enabled(true);
            assert!(e.broker_ptt(true), "premise: keyed");
            for _ in 0..3 {
                e.observe_rig_tx_meters(Some(9.0), None, None, None);
            }
            assert!(!e.tx_enabled(), "premise: the cutoff stopped it");
        }),
    ]
}

/// ⛔ In every state that refuses `T 1`, a voice memory is refused with the same reply and nothing
/// is queued for the radio: one program asking, then two at once.
#[test]
fn a_voice_memory_is_refused_wherever_a_programs_key_is() {
    let mut wrong = Vec::new();
    for (state, set) in refusing() {
        let shared = armed();
        let addr = broker(&shared);
        set(&shared);
        let (mut a, mut b) = (Program::connect(addr), Program::connect(addr));
        assert_eq!(a.ask("T 1"), "RPRT -1\n", "premise: {state} refuses a key");

        let one = a.ask(PLAY);
        if one != "RPRT -1\n" {
            wrong.push(format!("{state}: one program was answered {one:?}"));
        }
        let queued = engine_lock(&shared).take_voice_mem();
        if queued.is_some() {
            wrong.push(format!("{state}: one program queued {queued:?}"));
        }

        let (two_a, two_b) = std::thread::scope(|s| {
            let a = s.spawn(|| (0..20).map(|_| a.ask(PLAY)).collect::<Vec<_>>());
            let b = s.spawn(|| (0..20).map(|_| b.ask(PLAY)).collect::<Vec<_>>());
            (a.join().unwrap(), b.join().unwrap())
        });
        if two_a.iter().chain(&two_b).any(|r| r != "RPRT -1\n") {
            wrong.push(format!("{state}: two programs at once, one was accepted"));
        }
        for line in OTHER_SPELLINGS {
            a.ask(line);
        }
        let queued = engine_lock(&shared).take_voice_mem();
        if queued.is_some() {
            wrong.push(format!(
                "{state}: two programs, or a spelling, queued {queued:?}"
            ));
        }
    }
    assert!(
        wrong.is_empty(),
        "a program played a voice memory:\n  {}",
        wrong.join("\n  ")
    );
}

/// CONTROL: with nothing refusing, it plays, for one program and for a second one.
#[test]
fn a_voice_memory_plays_when_nothing_refuses() {
    let shared = armed();
    let addr = broker(&shared);
    for ch in [1, 2] {
        assert_eq!(
            Program::connect(addr).ask(&format!("\\send_voice_mem {ch}")),
            "RPRT 0\n"
        );
        assert_eq!(
            engine_lock(&shared).take_voice_mem(),
            Some(VoiceMemCmd::Play(ch))
        );
    }
}

/// The operator reads why, in the connection log, in the words a refused key gets there.
#[test]
fn a_refused_voice_memory_says_why_in_the_words_a_refused_key_does() {
    for (state, set) in refusing() {
        let shared = armed();
        set(&shared);
        let rig = EngineRig::new(shared);
        use tempo_audio::rigctld_server::RigBackend;
        assert!(!rig.set_ptt(true), "premise: {state}");
        assert_eq!(rig.send_voice_mem(1), Some(false), "{state}");
        let said = |slot: &std::sync::Mutex<Option<String>>, lead: &str| {
            let line = slot.lock().unwrap().clone();
            line.and_then(|l| l.strip_prefix(lead).map(str::to_string))
                .unwrap_or_else(|| panic!("{state}: nothing said after {lead:?}"))
        };
        let key = said(&rig.last_ptt_refusal, "refused PTT from a client: ");
        let play = said(
            &rig.last_voice_mem_refusal,
            "refused a voice memory from a client: ",
        );
        assert_eq!(play, key, "{state}");
        assert_eq!(
            play.contains("on a memory channel") && !play.contains("license"),
            state == "a memory channel",
            "{state}: {play}"
        );
        let line = format!("refused a voice memory from a client: {play}");
        assert!(
            crate::get_connection_log()
                .iter()
                .any(|e| e.connector == "CAT broker" && e.message == line),
            "{state}: the connection log says it: {line}"
        );
    }
}

/// ⛔ Nothing else on the port starts a transmission. CW text, the radio's tuner, VOX, DTMF and the
/// raw passthroughs are not served: each is answered "not implemented", and nothing is keyed or
/// queued, on a station where a key would be granted.
#[test]
fn no_other_command_on_the_port_starts_a_transmission() {
    let shared = armed();
    let mut p = Program::connect(broker(&shared));
    for line in [
        "b CQ TEST",
        "\\send_morse CQ TEST",
        "U TUNER 1",
        "U TUNER 2",
        "\\set_func TUNER 2",
        "U VOX 1",
        "U TONE 1",
        "L VOXGAIN 1",
        "L RFPOWER 1",
        "\\send_dtmf 123",
        "w TX1;",
        "\\send_cmd TX1;",
        "W TX1; 0",
        "\\send_raw ; TX1;",
        "G TUNE",
        "\\vfo_op TUNE",
        "g VOX",
        "S 1 VFOB",
        "\\set_powerstat 1",
        "* 1",
    ] {
        assert_eq!(p.ask(line), "RPRT -11\n", "{line}");
        let mut e = engine_lock(&shared);
        assert!(
            !e.on_air() && e.tx_owner().is_none() && !e.take_atu_tune(),
            "{line}: something transmits"
        );
        assert_eq!(e.take_voice_mem(), None, "{line}");
    }
    assert_eq!(p.ask("T 1"), "RPRT 0\n", "control: a key is granted here");
}

/// A memory refused because a program on the port holds PTT itself says so: the operator's own mic
/// is not held, and words naming it would send them to look for the fault in the wrong place.
/// CONTROL: refused under the operator's own mic, the words name the mic.
#[test]
fn a_memory_refused_under_a_programs_own_key_says_the_program_holds_it() {
    use tempo_audio::rigctld_server::RigBackend;
    let said = |rig: &EngineRig| {
        rig.last_voice_mem_refusal
            .lock()
            .unwrap()
            .clone()
            .expect("a refusal is said")
    };

    let rig = EngineRig::new(armed());
    assert!(rig.set_ptt(true), "premise: the program keys");
    assert_eq!(rig.send_voice_mem(1), Some(false), "refused under its key");
    let line = said(&rig);
    assert!(
        line.contains("holding PTT itself") && !line.contains("Mic PTT"),
        "{line}"
    );

    let shared = armed();
    engine_lock(&shared).set_ptt(true);
    let rig = EngineRig::new(shared);
    assert_eq!(
        rig.send_voice_mem(1),
        Some(false),
        "premise: the mic refuses"
    );
    let line = said(&rig);
    assert!(line.contains("Mic PTT is held"), "control: {line}");
}
