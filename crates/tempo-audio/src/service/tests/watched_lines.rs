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
#[derive(Clone, Copy)]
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
        std::fs::write(dir.join("dump"), dump).unwrap();
        let at = dir.display();
        script(&dir, "rigctl", &format!("#!/bin/sh\nexec cat {at}/dump\n"));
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
        // The stand-in writes its line down as it starts: give it time before it is stopped.
        let until = std::time::Instant::now() + Duration::from_secs(3);
        while !log.exists() && std::time::Instant::now() < until {
            std::thread::sleep(Duration::from_millis(20));
        }
        drop(opened);
        std::fs::read_to_string(&log)
            .ok()
            .map(|s| s.trim().to_string())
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
    type Set = fn(&mut RadioProfile);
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
    let plain: fn(&mut RadioProfile) = |_| {};
    let powered: fn(&mut RadioProfile) = |r| high(&mut r.cat_rts_state);
    let boxed: fn(&mut RadioProfile) = |r| r.cat_rts_keys_ptt = true;
    let by_rts: fn(&mut RadioProfile) = |r| r.ptt_method = "rts".into();
    let own_port: fn(&mut RadioProfile) = |r| {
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
    let changes: [(&str, fn(&mut RadioProfile)); 5] = [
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
