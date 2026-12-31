//! A RADIO THAT IS ONLY WATCHED IS OPENED WITH ITS OWN RTS AND DTR LINES, and never with a line
//! that keys it.
//!
//! The monitor holds a read-only CAT connection to each radio not in use. It used to open them all
//! with the radio in use's lines: a line held high there for a CI-V converter's power was raised
//! on the watched radio's port too, and where that radio keys on it, it went into transmit and
//! stayed there, with nothing on that connection ever to unkey it. What is asserted is what the
//! CAT program was really started with: a stand-in `rigctld` writes its command line down and
//! opens nothing.

use super::*;
use tempo_app::settings::{CwKeyerBackend, RadioProfile};

/// What a stand-in Hamlib says of a rig (`-L`): its serial handshake.
#[derive(Clone, Copy, Debug)]
enum Backend {
    /// No flow control (a TS-480).
    Free,
    /// RTS/CTS flow control unless told otherwise (a TS-2000, an FTDX10).
    Hardware,
    /// A handshake word this Nexus does not know, so no hold on RTS can be confirmed.
    Unknown,
}

/// A stand-in Hamlib for this test's thread: `rigctl -L` answers a recorded dump, `rigctld`
/// writes its command line down and stays up. No port is opened.
struct Hamlib {
    dir: std::path::PathBuf,
}

impl Hamlib {
    fn new(backend: Backend) -> Self {
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "nexus-watched-lines-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let was = "serial_handshake: \"Serial port handshake\"\n\tDefault: None, Value: None";
        let dump = include_str!("../../../tests/fixtures/rigctld/showconf_ft847.log")
            .replace("\r\n", "\n");
        assert!(dump.contains(was), "premise: the recorded dump");
        let value = match backend {
            Backend::Free => "None",
            Backend::Hardware => "Hardware",
            Backend::Unknown => "Sideways",
        };
        let dump = dump.replace(was, &was.replace("Value: None", &format!("Value: {value}")));
        // Asked with `-P`, Hamlib answers with that line as the one it keys with.
        let ptt = "Default: RIG, Value: RIG\n";
        assert!(dump.contains(ptt), "premise: the recorded dump");
        for line in ["RTS", "DTR"] {
            let keyed = dump.replace(ptt, &ptt.replace("Value: RIG", &format!("Value: {line}")));
            std::fs::write(dir.join(format!("dump-{line}")), keyed).unwrap();
        }
        std::fs::write(dir.join("dump"), dump).unwrap();
        let at = dir.display();
        script(
            &dir,
            "rigctl",
            &format!(
                "#!/bin/sh\ncase \"$*\" in\n*'-P RTS'*) exec cat {at}/dump-RTS;;\n\
                 *'-P DTR'*) exec cat {at}/dump-DTR;;\nesac\nexec cat {at}/dump\n"
            ),
        );
        script(
            &dir,
            "rigctld",
            &format!("#!/bin/sh\necho \"$*\" >> {at}/launches\nexec sleep 30\n"),
        );
        crate::rigctld_proc::RIGCTLD_FOR_TEST.set(Some(dir.join("rigctld")));
        Hamlib { dir }
    }

    /// The command line `open` starts the CAT program with; `None` when it starts none.
    fn started_by<T>(&self, open: impl FnOnce() -> T) -> Option<String> {
        let log = self.dir.join("launches");
        let _ = std::fs::remove_file(&log);
        let opened = open();
        // The stand-in writes its line down as it starts: give it time before it is stopped. Its
        // shell makes the file first and writes the line after, so what is waited for is the whole
        // line, never the file alone.
        let until = std::time::Instant::now() + Duration::from_secs(3);
        let mut written = std::fs::read_to_string(&log).ok();
        while !written.as_ref().is_some_and(|s| s.ends_with('\n'))
            && std::time::Instant::now() < until
        {
            std::thread::sleep(Duration::from_millis(20));
            written = std::fs::read_to_string(&log).ok();
        }
        drop(opened);
        let line = written?;
        assert!(
            line.ends_with('\n'),
            "the stand-in started but wrote no whole command line within 3 s: {line:?}"
        );
        Some(line.trim().to_string())
    }
}

impl Drop for Hamlib {
    fn drop(&mut self) {
        crate::rigctld_proc::RIGCTLD_FOR_TEST.set(None);
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// Written by a child, so no descriptor of this process keeps the file busy while another test
/// forks (`ETXTBSY`).
fn script(dir: &std::path::Path, name: &str, body: &str) {
    let ok = tempo_core::process::command("/bin/sh")
        .args(["-c", "printf %s \"$1\" > \"$0\" && chmod 755 \"$0\""])
        .arg(dir.join(name))
        .arg(body)
        .status()
        .unwrap()
        .success();
    assert!(ok, "write the stand-in {name}");
}

/// What a test sets on one radio.
type Set = fn(&mut RadioProfile);

const B_PORT: &str = "/dev/nexus-test-none-b";

/// Radio 0 in use, set up by `a`; radio 1 watched, set up by `b`. Every line at its default first.
fn station(a: impl FnOnce(&mut RadioProfile), b: impl FnOnce(&mut RadioProfile)) -> Settings {
    let radio = |id: u32, port: &str| RadioProfile {
        id,
        name: format!("Radio {id}"),
        rig_model: 2028,
        ptt_method: "cat".into(),
        serial_port: port.into(),
        rigctld_port: 4760 + id as u16,
        ..RadioProfile::default()
    };
    let (mut in_use, mut watched) = (radio(0, "/dev/nexus-test-none-a"), radio(1, B_PORT));
    a(&mut in_use);
    b(&mut watched);
    let mut s = Settings {
        radios: vec![in_use, watched],
        ..Settings::default()
    };
    switch(&mut s, 0);
    s
}

/// Make radio `id` the one in use, the flat fields its own, as a radio switch does.
fn switch(s: &mut Settings, id: u32) {
    s.active_radio = id;
    s.sync_flat_from_active();
}

/// Radio `id`'s transport as the monitor thread builds it.
fn watched(s: &Settings, id: u32) -> Transport {
    let (_, want) = monitor_want(s, None, None);
    want.into_iter().find(|(i, _)| *i == id).unwrap().1
}

/// What the watch of radio 1 starts the CAT program with.
fn watch_args(h: &Hamlib, s: &Settings) -> Option<String> {
    let t = watched(s, 1);
    h.started_by(|| open_monitor(&t))
}

fn high(line: &mut String) {
    *line = "high".into();
}

/// ⛔ The seven setups measured, and which line keys radio B in each: whatever the radio in use
/// asks for, B's keying line is held low, and B is opened.
#[test]
fn a_watched_radio_is_never_opened_with_a_keying_line_raised() {
    let h = Hamlib::new(Backend::Free);
    let by_rts: Set = |b| b.ptt_method = "rts".into();
    let by_dtr: Set = |b| b.ptt_method = "dtr".into();
    let by_box: Set = |b| b.cat_rts_keys_ptt = true;
    let rows: [(&str, Set, Set); 7] = [
        ("A all default", |_| {}, by_rts),
        ("A holds RTS high", |a| high(&mut a.cat_rts_state), by_rts),
        ("A holds DTR high", |a| high(&mut a.cat_dtr_state), by_dtr),
        (
            "A holds RTS high, B by the box",
            |a| high(&mut a.cat_rts_state),
            by_box,
        ),
        (
            "A leaves both lines untouched",
            |a| {
                a.cat_rts_state = "untouched".into();
                a.cat_dtr_state = "untouched".into();
            },
            by_rts,
        ),
        (
            "A handshake Hardware",
            |a| a.cat_serial_handshake = "hardware".into(),
            by_rts,
        ),
        (
            "A handshake Hardware, B by the box",
            |a| a.cat_serial_handshake = "hardware".into(),
            by_box,
        ),
    ];
    let mut wrong = Vec::new();
    for (what, a, b) in rows {
        let args = watch_args(&h, &station(a, b)).unwrap_or_else(|| "not opened".into());
        let held = args.contains("rts_state=OFF") && args.contains("dtr_state=OFF");
        // A watch is read-only: no `-P`.
        if !held || args.contains("Hardware") || args.contains("-P") {
            wrong.push(format!("{what}: {args}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ The watched radio's OWN choices cannot raise its keying line either: held high, or left to
/// the driver (which raises both on opening), on whichever line keys it. Its other line is its own.
#[test]
fn a_watched_radios_own_setting_never_raises_its_keying_line() {
    let h = Hamlib::new(Backend::Free);
    for state in ["high", "untouched"] {
        for (ptt, by_box, keys, other) in [
            ("rts", false, "rts", "dtr"),
            ("dtr", false, "dtr", "rts"),
            ("cat", true, "rts", "dtr"),
        ] {
            let s = station(
                |_| {},
                |b| {
                    b.ptt_method = ptt.into();
                    b.cat_rts_keys_ptt = by_box;
                    b.cat_rts_state = state.into();
                    b.cat_dtr_state = state.into();
                },
            );
            let args = watch_args(&h, &s).expect("opened");
            let what = format!("PTT {ptt}, box {by_box}, lines {state}: {args}");
            assert!(args.contains(&format!("{keys}_state=OFF")), "{what}");
            assert_eq!(
                args.contains(&format!("{other}_state=ON")),
                state == "high",
                "{what}"
            );
        }
    }
    // A CW key line on DTR of the watched radio's CAT port, its own or the radio in use's.
    let key = |r: &mut RadioProfile| {
        r.cw_keyer = CwKeyerBackend::Serial;
        r.cw_key_line = "dtr".into();
        r.cw_key_port = B_PORT.into();
    };
    for s in [
        station(
            |_| {},
            |b| {
                key(b);
                high(&mut b.cat_dtr_state)
            },
        ),
        station(key, |b| high(&mut b.cat_dtr_state)),
    ] {
        let args = watch_args(&h, &s).expect("opened");
        assert!(args.contains("dtr_state=OFF"), "CW key line on DTR: {args}");
    }
}

/// ⛔ A rig whose Hamlib uses RTS/CTS flow control by itself, every line at its default: where RTS
/// keys the watched radio, the flow control is dropped and RTS held low, as it is for the radio in
/// use. Where RTS keys nothing, the flow control is the rig's and stays.
#[test]
fn flow_control_never_raises_a_watched_radios_keying_line() {
    let h = Hamlib::new(Backend::Hardware);
    let by_rts = station(|_| {}, |b| b.ptt_method = "rts".into());
    let by_box = station(|_| {}, |b| b.cat_rts_keys_ptt = true);
    for (what, s) in [("PTT by RTS", by_rts), ("the box", by_box)] {
        let args = watch_args(&h, &s).expect("opened");
        assert!(args.contains("serial_handshake=None"), "{what}: {args}");
        assert!(args.contains("rts_state=OFF"), "{what}: {args}");
    }
    let args = watch_args(&h, &station(|_| {}, |_| {})).expect("opened");
    assert!(!args.contains("handshake"), "keyed by CAT: {args}");
    assert!(!args.contains("rts_state"), "keyed by CAT: {args}");
}

/// A radio that takes its converter's power from a line keeps it when watched, whatever the radio
/// in use has: keyed by CAT, keyed on the other line, or keyed on a port of its own.
#[test]
fn a_watched_radio_keeps_a_line_it_needs_high_for_power() {
    let h = Hamlib::new(Backend::Free);
    let by_cat = station(|_| {}, |b| high(&mut b.cat_rts_state));
    let other_line = station(
        |_| {},
        |b| {
            b.ptt_method = "dtr".into();
            high(&mut b.cat_rts_state);
        },
    );
    let own_port = station(
        |_| {},
        |b| {
            b.ptt_method = "rts".into();
            b.ptt_serial_port = "/dev/nexus-test-none-key".into();
            high(&mut b.cat_rts_state);
        },
    );
    for (what, s) in [("CAT", by_cat), ("DTR", other_line), ("own port", own_port)] {
        let args = watch_args(&h, &s).expect("opened");
        assert!(args.contains("rts_state=ON"), "keyed by {what}: {args}");
        assert!(args.contains("dtr_state=OFF"), "keyed by {what}: {args}");
    }
}

/// Its own Hardware handshake: honoured where RTS keys nothing (its PTT on a port of its own
/// included), and refused where RTS keys it, whatever the radio in use has.
#[test]
fn a_watched_radios_own_hardware_handshake_is_judged_by_its_own_keying() {
    let h = Hamlib::new(Backend::Free);
    let hardware = |b: &mut RadioProfile| b.cat_serial_handshake = "hardware".into();
    for own_port in [false, true] {
        let s = station(
            |_| {},
            |b| {
                hardware(b);
                if own_port {
                    b.ptt_method = "rts".into();
                    b.ptt_serial_port = "/dev/nexus-test-none-key".into();
                }
            },
        );
        let args = watch_args(&h, &s).expect("opened");
        assert!(args.contains("serial_handshake=Hardware"), "{args}");
        assert!(!hamlib_launch_refused(&watched(&s, 1)));
    }
    for by_box in [false, true] {
        let s = station(
            |_| {},
            |b| {
                hardware(b);
                b.cat_rts_keys_ptt = by_box;
                b.ptt_method = if by_box { "cat" } else { "rts" }.into();
            },
        );
        assert_eq!(watch_args(&h, &s), None, "box {by_box}: not opened");
        assert!(hamlib_launch_refused(&watched(&s, 1)), "its pill says why");
    }
}

/// Every other setting on the command line is the watched radio's too, none the radio in use's.
#[test]
fn nothing_a_watch_is_started_with_comes_from_the_radio_in_use() {
    let h = Hamlib::new(Backend::Free);
    let s = station(
        |a| {
            a.rig_model = 3073;
            a.baud = 115_200;
            a.civ_addr = "A2".into();
            a.ptt_method = "rts".into();
        },
        |b| {
            b.rig_model = 3070;
            b.baud = 9600;
            b.civ_addr = "74".into();
        },
    );
    let own = format!(
        "-vvv -m 3070 -r {B_PORT} -s 9600 -C rts_state=OFF -C dtr_state=OFF \
         -T 127.0.0.1 -t 4761 -c 116"
    );
    assert_eq!(watch_args(&h, &s), Some(own));
}

/// NO CHANGE ON THE WIRE with default lines: the radio in use and a watched radio keyed by CAT are
/// started with exactly the command lines they always were.
#[test]
fn default_lines_start_both_radios_exactly_as_before() {
    let h = Hamlib::new(Backend::Free);
    let s = station(|_| {}, |_| {});
    let line = |port: &str, tcp: u16| {
        Some(format!(
            "-vvv -m 2028 -r {port} -s 38400 -C rts_state=OFF -C dtr_state=OFF \
             -T 127.0.0.1 -t {tcp}"
        ))
    };
    assert_eq!(watch_args(&h, &s), line(B_PORT, 4761));
    let in_use = Transport::from_settings(&s);
    let port = in_use.serial_port.clone();
    let args = h.started_by(|| spawn_cat_daemon(&in_use, &port, false, None));
    assert_eq!(args, line("/dev/nexus-test-none-a", 4760));
}

/// Switching radios: each connection is kept, not closed and reopened, when nothing about that
/// radio's own port changed, even where the two radios' lines differ.
#[test]
fn a_switch_reopens_neither_radio_for_the_other_ones_lines() {
    let plain: Set = |_| {};
    let powered: Set = |r| high(&mut r.cat_rts_state);
    let boxed: Set = |r| r.cat_rts_keys_ptt = true;
    let by_rts: Set = |r| r.ptt_method = "rts".into();
    let own_port: Set = |r| {
        r.ptt_method = "rts".into();
        r.ptt_serial_port = "/dev/nexus-test-none-key".into();
    };
    for (what, a) in [
        ("plain", plain),
        ("powered", powered),
        ("box", boxed),
        ("PTT by RTS", by_rts),
        ("own PTT port", own_port),
    ] {
        let mut s = station(a, plain);
        let (mut a_in_use, b_watched) = (Transport::from_settings(&s), watched(&s, 1));
        switch(&mut s, 1);
        // As the handoff compares and hands over: a watch carries no keying port.
        a_in_use.ptt_serial_port = String::new();
        assert!(
            !a_in_use.rig_differs(&watched(&s, 0)),
            "{what}: the radio left"
        );
        assert!(
            !b_watched.rig_differs(&Transport::from_settings(&s)),
            "{what}: the radio taken"
        );
    }
}

/// Changing a line, the handshake, the box or the PTT port of a WATCHED radio reopens its watch
/// with the new setting; changing the radio in use's reopens nothing here.
#[test]
fn a_changed_line_setting_reopens_the_watch_it_belongs_to_and_no_other() {
    let base = || {
        station(
            |_| {},
            |b| {
                b.ptt_method = "rts".into();
                b.ptt_serial_port = "/dev/nexus-test-none-key".into();
            },
        )
    };
    let before = watched(&base(), 1);
    let changes: [(&str, Set); 5] = [
        ("RTS", |r| high(&mut r.cat_rts_state)),
        ("DTR", |r| high(&mut r.cat_dtr_state)),
        ("handshake", |r| r.cat_serial_handshake = "none".into()),
        ("the box", |r| r.cat_rts_keys_ptt = true),
        ("PTT port", |r| r.ptt_serial_port = String::new()),
    ];
    for (what, change) in changes {
        let mut s = base();
        change(&mut s.radios[1]);
        assert!(
            before.rig_differs(&watched(&s, 1)),
            "{what}: the watch reopens"
        );
        let mut s = base();
        change(&mut s.radios[0]);
        s.sync_flat_from_active();
        assert!(
            !before.rig_differs(&watched(&s, 1)),
            "{what}: of the radio in use"
        );
    }
}

/// ⛔ Where this Hamlib cannot confirm that the watched radio's keying line will be held, its port
/// is not opened at all, and its pill says why. A radio whose lines key nothing is opened as before.
#[test]
fn a_watch_whose_keying_line_cannot_be_held_is_not_opened_and_says_so() {
    let h = Hamlib::new(Backend::Unknown);
    let watch = |s: Settings| {
        let want = monitor_want(&s, None, None).1;
        let engine = Arc::new(Mutex::new(Engine::with_settings(s)));
        let pool: MonitorPool = Arc::new(MonitorConnections::new(Vec::new()));
        let started = h.started_by(|| reconcile_pool(&pool, &want, 0, &engine, 0.0));
        pool.lock().unwrap().clear();
        let radios = engine.lock().unwrap().snapshot().radios;
        let pill = radios.iter().find(|r| r.id == 1).unwrap().clone();
        (started, pill)
    };
    let (started, pill) = watch(station(|_| {}, |b| b.ptt_method = "rts".into()));
    assert_eq!(started, None, "not opened");
    assert_eq!(
        (pill.cat_ok, pill.cat_unconfirmed, pill.cat_refused),
        (Some(false), true, false)
    );

    let (started, pill) = watch(station(|_| {}, |_| {}));
    assert!(started.is_some(), "keyed by CAT: opened");
    assert!(!pill.cat_unconfirmed);
}

/// ⛔ Two set-ups of one serial port: a line that keys EITHER of them is held low on the watch,
/// whatever the watched one asks for. The other set-up keys by its PTT with the PTT port left blank
/// (which is its CAT port), by its RTS box, or by its CW key line; it may be the radio in use or a
/// third radio, watched as well. The line that keys nobody is the watched radio's own.
#[test]
fn a_line_that_keys_another_radio_on_the_same_port_is_held_low() {
    let h = Hamlib::new(Backend::Free);
    let keyed_by: [(&str, &str, Set); 4] = [
        ("PTT RTS", "rts", |r| r.ptt_method = "rts".into()),
        ("PTT DTR", "dtr", |r| r.ptt_method = "dtr".into()),
        ("the box", "rts", |r| r.cat_rts_keys_ptt = true),
        ("CW key line", "dtr", |r| {
            r.cw_keyer = CwKeyerBackend::Serial;
            r.cw_key_line = "dtr".into();
            r.cw_key_port = B_PORT.into();
        }),
    ];
    let mut wrong = Vec::new();
    for (what, line, keyed) in keyed_by {
        for in_use in [true, false] {
            for state in ["high", "untouched"] {
                let mut s = station(
                    |_| {},
                    |b| {
                        b.cat_rts_state = state.into();
                        b.cat_dtr_state = state.into();
                    },
                );
                if !in_use {
                    let mut third = s.radios[0].clone();
                    (third.id, third.rigctld_port) = (2, 4762);
                    s.radios.push(third);
                }
                let other = &mut s.radios[if in_use { 0 } else { 2 }];
                other.serial_port = B_PORT.into();
                keyed(other);
                s.sync_flat_from_active();
                let args = watch_args(&h, &s).unwrap_or_else(|| "not opened".into());
                let own = if line == "rts" { "dtr" } else { "rts" };
                if !args.contains(&format!("{line}_state=OFF"))
                    || args.contains(&format!("{own}_state=ON")) != (state == "high")
                {
                    wrong.push(format!("{what}, in use {in_use}, lines {state}: {args}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// What became of radio 1 when it was in use, keyed, and then left for radio 0.
struct Left {
    /// What the CAT program was started with while radio 1 was in use.
    in_use: String,
    /// …and again once it was left; `None` when its connection was kept, or closed for good.
    again: Option<String>,
    kept: bool,
    unconfirmed: bool,
}

/// The real switch and the real monitor pass, on a station whose radio 1 is in use and keyed.
fn leave(h: &Hamlib, mut s: Settings) -> Left {
    switch(&mut s, 1);
    let engine = Arc::new(Mutex::new(Engine::with_settings(s)));
    let (cat_a, _, _) = mock_logging_rigctld();
    let (cat_b, _, said_to_b) = mock_logging_rigctld();
    let mut state = loop_state();
    state.applied = Transport::from_station(engine.lock().unwrap().settings(), None);
    state.remote_radio_id = Some(1);
    let port = state.applied.serial_port.clone();
    let line = cat_port_ptt_line(&state.applied);
    let in_use = h.started_by(|| {
        let (daemon, _) = spawn_cat_daemon(&state.applied, &port, false, line).unwrap();
        state.rigctld_proc = Some(daemon);
    });
    let mut rig = Rig::with_control(Some(cat_b), PttMode::Cat);
    rig.ptt(true).unwrap();
    let a = watched(engine.lock().unwrap().settings(), 0);
    let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![live_monitor(0, a, &cat_a)]));
    engine.lock().unwrap().set_active_radio(0);
    let mut last_active = 1;
    handoff_if_switched(
        &engine,
        &pool,
        &mut rig,
        &mut MockBackend::new(),
        &mut state,
        &mut last_active,
        &std::sync::atomic::AtomicBool::new(false),
    );
    assert_eq!(last_active, 0, "switched");
    let said = said_to_b.lock().unwrap().clone();
    let key = said.iter().rfind(|c| c.starts_with("T "));
    assert_eq!(key.map(String::as_str), Some("T 0"), "unkeyed first");
    let daemon_of_b = |pool: &MonitorPool| {
        let mut p = pool.lock().unwrap();
        let c = p.iter_mut().find(|c| c.id == 1).expect("in the pool");
        (
            c.rig.has_control(),
            c.rigctld_proc.as_mut().is_some_and(CatDaemon::is_alive),
        )
    };
    assert_eq!(
        daemon_of_b(&pool),
        (true, true),
        "handed to the monitor alive"
    );
    let want = monitor_want(engine.lock().unwrap().settings(), None, None).1;
    let again = h.started_by(|| reconcile_pool(&pool, &want, 0, &engine, 0.0));
    // A second pass changes nothing: whatever the first left there is what a watch would have.
    let settled = pool.lock().unwrap()[0].keep_for(&want[0].1, 1.0);
    assert!(settled, "settled after one pass");
    let kept = daemon_of_b(&pool) == (true, true);
    let radios = engine.lock().unwrap().snapshot().radios;
    Left {
        in_use: in_use.expect("opened while in use"),
        again,
        kept,
        unconfirmed: radios.iter().find(|r| r.id == 1).unwrap().cat_unconfirmed,
    }
}

/// B's own CW key line on RTS of its CAT port.
fn cw_on_rts(r: &mut RadioProfile) {
    r.cw_keyer = CwKeyerBackend::Serial;
    r.cw_key_line = "rts".into();
    r.cw_key_port = B_PORT.into();
}

/// ⛔ A radio that was in use and is then left is held to the rules of one watched from the start.
/// Where its connection has a line up that keys a transmitter, that connection is closed, once the
/// radio is unkeyed, and opened again as a watch: with that line low.
#[test]
fn a_radio_left_with_a_keying_line_up_is_opened_again_as_a_watch() {
    let plain: Set = |_| {};
    let on_b_port: Set = |a| {
        a.ptt_method = "rts".into();
        a.ptt_serial_port = B_PORT.into();
    };
    // By the box: a radio keyed by RTS on its CAT port is opened fresh at a switch, and the radio
    // left is then closed with it.
    let same_port: Set = |a| {
        a.cat_rts_keys_ptt = true;
        a.serial_port = B_PORT.into();
    };
    let high_box: Set = |b| {
        b.cat_rts_keys_ptt = true;
        high(&mut b.cat_rts_state);
    };
    let high_rts: Set = |b| high(&mut b.cat_rts_state);
    let keyed_high: Set = |b| {
        b.ptt_method = "rts".into();
        b.cat_ptt_line_state = "high".into();
    };
    let rows: [(&str, Backend, Set, Set); 6] = [
        (
            "PTT RTS, Keying line high",
            Backend::Free,
            plain,
            keyed_high,
        ),
        (
            "flow control, CW key line",
            Backend::Hardware,
            plain,
            cw_on_rts,
        ),
        (
            "flow control, A's PTT port",
            Backend::Hardware,
            on_b_port,
            plain,
        ),
        (
            "flow control, A on the same port",
            Backend::Hardware,
            same_port,
            plain,
        ),
        ("RTS high, the box", Backend::Free, plain, high_box),
        (
            "RTS high, A on the same port",
            Backend::Free,
            same_port,
            high_rts,
        ),
    ];
    let mut wrong = Vec::new();
    for (what, backend, a, b) in rows {
        let h = Hamlib::new(backend);
        let left = leave(&h, station(a, b));
        assert!(!left.in_use.contains("rts_state=OFF"), "premise: {what}");
        let fresh = watch_args(&h, &station(a, b));
        if left.again.is_none() || left.again != fresh || !left.kept {
            wrong.push(format!("{what}: again {:?}, fresh {fresh:?}", left.again));
        } else {
            assert!(fresh.unwrap().contains("rts_state=OFF"), "{what}");
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ A level stated for the line Hamlib keys with ("Keying line") makes Hamlib refuse the open and
/// stay up all the same: that daemon never answers and never held the port, whatever level was
/// asked. A radio left on one is opened again as a watch, which states none, and answers.
#[test]
fn a_radio_left_with_a_level_stated_for_its_keying_line_is_opened_again() {
    let mut wrong = Vec::new();
    for backend in [Backend::Free, Backend::Hardware] {
        for (line, state) in [
            ("rts", "low"),
            ("rts", "high"),
            ("dtr", "low"),
            ("dtr", "high"),
        ] {
            let h = Hamlib::new(backend);
            let mut s = station(|_| {}, |b| b.ptt_method = line.into());
            s.radios[1].cat_ptt_line_state = state.into();
            let fresh = watch_args(&h, &s);
            let left = leave(&h, s);
            let level = if state == "low" { "OFF" } else { "ON" };
            assert!(
                left.in_use.contains(&format!("{line}_state={level}")),
                "premise: {}",
                left.in_use
            );
            if left.again.is_none() || left.again != fresh || !left.kept {
                let again = left.again;
                wrong.push(format!("{backend:?}, {line} {state}: again {again:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ …and a recognised keying cable, which only the port can tell: its RTS set high, no setting
/// saying that it keys.
#[test]
fn a_radio_left_on_a_recognised_keying_cable_is_opened_again_with_rts_low() {
    let h = Hamlib::new(Backend::Free);
    let powered: Set = |b| high(&mut b.cat_rts_state);
    crate::usbrig::KEYING_CABLE_FOR_TEST.set(Some(B_PORT.into()));
    let left = leave(&h, station(|_| {}, powered));
    crate::usbrig::KEYING_CABLE_FOR_TEST.set(None);
    assert!(
        left.in_use.contains("rts_state=ON"),
        "premise: {}",
        left.in_use
    );
    let again = left.again.expect("opened again");
    assert!(again.contains("rts_state=OFF"), "{again}");
    // The same settings on a cable that is none: its own line, and its connection, are kept.
    let left = leave(&h, station(|_| {}, powered));
    assert_eq!((left.again, left.kept), (None, true));
}

/// ⛔ Where a watch of it would be refused, the radio left is closed too, and its button says why.
#[test]
fn a_radio_left_whose_keying_line_cannot_be_held_is_closed_and_says_so() {
    for by_box in [true, false] {
        let h = Hamlib::new(Backend::Unknown);
        let s = station(
            |_| {},
            |b| {
                b.cat_rts_keys_ptt = by_box;
                b.ptt_method = if by_box { "cat" } else { "rts" }.into();
            },
        );
        let left = leave(&h, s);
        assert_eq!(left.again, None, "box {by_box}: not opened again");
        assert!(!left.kept, "box {by_box}: closed");
        assert!(left.unconfirmed, "box {by_box}: its button says why");
    }
}

/// A radio whose keying line is already low when it is left, or whose raised lines key nobody,
/// keeps its connection: no port is reopened, so no line blinks.
#[test]
fn a_radio_left_with_its_keying_line_low_keeps_its_connection() {
    let rows: [(&str, Backend, Set); 7] = [
        ("all default", Backend::Free, |_| {}),
        ("PTT RTS", Backend::Free, |b| b.ptt_method = "rts".into()),
        ("PTT DTR", Backend::Free, |b| b.ptt_method = "dtr".into()),
        ("the box", Backend::Free, |b| b.cat_rts_keys_ptt = true),
        ("RTS high for power", Backend::Free, |b| {
            high(&mut b.cat_rts_state)
        }),
        ("flow control, keyed by CAT", Backend::Hardware, |_| {}),
        ("flow control, PTT RTS", Backend::Hardware, |b| {
            b.ptt_method = "rts".into()
        }),
    ];
    for (what, backend, b) in rows {
        let h = Hamlib::new(backend);
        let left = leave(&h, station(|_| {}, b));
        assert_eq!((left.again, left.kept), (None, true), "{what}");
    }
}

/// "Keying line" is the idle level of the line the radio in use keys with; a watch keys none. So
/// saving it for a watched radio reopens nothing, and neither does a switch to or from it.
#[test]
fn the_keying_line_setting_reopens_no_watch() {
    for ptt in ["cat", "rts"] {
        for state in ["low", "high"] {
            let base = station(|_| {}, |b| b.ptt_method = ptt.into());
            let mut s = base.clone();
            s.radios[1].cat_ptt_line_state = state.into();
            let before = watched(&base, 1);
            assert!(
                !before.rig_differs(&watched(&s, 1)),
                "{ptt}, {state}: saved"
            );
            switch(&mut s, 1);
            let in_use = Transport::from_settings(&s);
            if ptt == "cat" {
                assert!(!before.rig_differs(&in_use), "{state}: switched to");
            }
            switch(&mut s, 0);
            assert!(!in_use.rig_differs(&watched(&s, 1)), "{ptt}, {state}: left");
        }
    }
}

/// Taken over from its watch, the radio in use is exactly what its settings say, with nothing of
/// the watch left on it: no rebuild follows, and a Remote selection finds the context it expects.
#[test]
fn a_radio_taken_over_from_its_watch_carries_nothing_of_the_watch() {
    let rows: [(&str, Set); 3] = [
        ("CW key line on DTR", |b| {
            b.cw_keyer = CwKeyerBackend::Serial;
            b.cw_key_line = "dtr".into();
            b.cw_key_port = B_PORT.into();
        }),
        ("CW key line on RTS", cw_on_rts),
        ("Keying line high", |b| b.cat_ptt_line_state = "high".into()),
    ];
    for (what, b) in rows {
        let s = station(|_| {}, b);
        let (cat, _, _) = mock_logging_rigctld();
        // Opened before the Keying line was saved, which reopens no watch.
        let mut then = s.clone();
        then.radios[1].cat_ptt_line_state = "untouched".into();
        let conn = live_monitor(1, watched(&then, 1), &cat);
        let engine = Arc::new(Mutex::new(Engine::with_settings(s)));
        let mut state = loop_state();
        state.applied = Transport::from_station(engine.lock().unwrap().settings(), None);
        state.remote_radio_id = Some(0);
        let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![conn]));
        engine.lock().unwrap().set_active_radio(1);
        let mut last_active = 0;
        handoff_if_switched(
            &engine,
            &pool,
            &mut Rig::vox(),
            &mut MockBackend::new(),
            &mut state,
            &mut last_active,
            &std::sync::atomic::AtomicBool::new(false),
        );
        assert_eq!(state.remote_radio_id, Some(1), "{what}: taken over");
        let want = Transport::from_station(engine.lock().unwrap().settings(), None);
        assert!(state.applied == want, "{what}");
    }
}
