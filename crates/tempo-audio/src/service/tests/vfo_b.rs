//! THE RADIO'S VFO B ON THE PHONE AND CW SCREENS (#649): the loop reads it at receive time, with
//! split off, from a radio that names its VFO B on the wire, so the radio is never moved to read it.

use super::*;
use crate::civ::commands::IcomModel;
use tempo_app::dto::VfoBStatus;

/// An IC-7300 on Nexus's own CI-V that keys when told to, its VFO B on 7.0251 MHz.
fn icom() -> (CivDaemon, Rig, Arc<Mutex<Regs>>) {
    let (d, rig, regs) = civ_daemon_rig_at(0x94, IcomModel::Ic7300);
    let mut r = regs.lock().unwrap();
    r.unselected_hz = 7_025_100;
    r.ack_ptt = true;
    drop(r);
    (d, rig, regs)
}

fn station(model: u32, section: &str) -> Arc<Mutex<Engine>> {
    let engine = engine_on(model);
    let mut e = engine.lock().unwrap();
    e.set_license_class("extra");
    e.set_operating_mode(section, false);
    e.set_frequency(7.200, "40m", if section == "cw" { "CW" } else { "LSB" });
    drop(e);
    engine
}

fn shown(engine: &Arc<Mutex<Engine>>) -> Option<VfoBStatus> {
    engine.lock().unwrap().snapshot().radio.vfo_b
}

/// A frame that asks for VFO B.
fn asks((cmd, data): &(u8, Vec<u8>)) -> bool {
    (*cmd == 0x25 || *cmd == 0x26) && data.as_slice() == [0x01]
}

fn reads(regs: &Arc<Mutex<Regs>>) -> usize {
    regs.lock().unwrap().log.iter().filter(|f| asks(f)).count()
}

fn connected(s: &mut RadioLoop) {
    s.cat_ok = Some(true);
    s.rig_keyed = false;
}

/// …with a read due on every tick, so only the scene itself can stop one.
fn always_due(s: &mut RadioLoop) {
    connected(s);
    s.vfo_b.last_read = None;
}

/// Over Hamlib a radio's VFO B is not read by name at all: on some radios Hamlib would select it
/// to read it. The panel says why it has none.
#[test]
fn a_hamlib_radio_is_never_asked_for_its_vfo_b_and_the_panel_says_so() {
    use std::io::{BufRead, BufReader, Write};
    for section in ["phone", "cw"] {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let log = Arc::new(Mutex::new(Vec::<String>::new()));
        let connections = Arc::new(Mutex::new(0));
        let (seen, made) = (Arc::clone(&log), Arc::clone(&connections));
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                *made.lock().unwrap() += 1;
                let seen = Arc::clone(&seen);
                std::thread::spawn(move || {
                    for line in BufReader::new(stream.try_clone().unwrap()).lines() {
                        let Ok(line) = line else { return };
                        let reply = match line.as_str() {
                            "\\dump_caps" => {
                                "Can get VFO:\tY\nTargetable features: FREQ MODE\nCan get Split VFO:\tE\n"
                            }
                            "v" => "VFOA\n",
                            "\\chk_vfo" => "1\n",
                            "f" => "7200000\n",
                            "f VFOB" => "7025100\n",
                            "m" | "m VFOB" => "CW\n500\n",
                            "t" => "0\n",
                            _ => "RPRT 0\n",
                        };
                        seen.lock().unwrap().push(line);
                        if stream.write_all(reply.as_bytes()).is_err() {
                            return;
                        }
                    }
                });
            }
        });
        let engine = station(1035, section);
        ticks_20ms(&engine, Rig::rigctld(&addr), None, 1_000, connected); // 20 s
        let b = shown(&engine).unwrap_or_else(|| panic!("{section}: says why"));
        assert!(b.unreadable && b.mhz.is_none(), "{section}: {b:?}");
        let log = log.lock().unwrap();
        assert!(
            log.iter().any(|l| l == "v"),
            "control: the loop ran: {log:?}"
        );
        let moving: Vec<_> = log
            .iter()
            .filter(|l| {
                l.contains("VFOB")
                    || l.contains("vfo_opt")
                    || l.starts_with("\\get_vfo_info")
                    || matches!(l.split(' ').next(), Some("V" | "S" | "I" | "X" | "G" | "W"))
            })
            .collect();
        assert!(moving.is_empty(), "{section}: {moving:?}");
        assert_eq!(
            *connections.lock().unwrap(),
            1,
            "the one link, the one that keys"
        );
    }
}

/// An Icom on Nexus's own CI-V: `25 01` and `26 01` name the VFO that is not selected.
#[test]
fn a_native_icom_shows_its_vfo_b_frequency_and_mode_and_never_selects_it() {
    for section in ["phone", "cw"] {
        let (d, rig, regs) = icom();
        let engine = station(3073, section);
        ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 1_000, connected); // 20 s
        let b = shown(&engine).expect("read");
        assert_eq!((b.mhz, b.mode.as_deref()), (Some(7.0251), Some("LSB")));
        let log = regs.lock().unwrap().log.clone();
        let selects: Vec<_> = log
            .iter()
            .filter(|(c, d)| *c == 0x07 && !d.is_empty() && d[0] != 0xD0)
            .collect();
        assert!(selects.is_empty(), "{selects:02x?}");
        let n = reads(&regs);
        assert!((2..=10).contains(&n), "{section}: {n} reads in 20 s");
        let e = engine.lock().unwrap();
        assert_eq!(e.split_tx_mhz(), None, "no transmit dial came of it");
    }
}

/// ⛔ One read that gets no answer is the last of that connection: each costs the loop, and so a
/// key pressed under it, the whole reply deadline.
#[test]
fn a_native_icom_that_does_not_answer_is_asked_once_and_one_that_refuses_three_times() {
    for (silent, n) in [(true, 1), (false, 3)] {
        let (d, rig, regs) = icom();
        {
            let mut r = regs.lock().unwrap();
            if silent {
                r.drop_vfo_b_reads = u32::MAX;
            } else {
                r.nak_vfo_b_reads = u32::MAX;
            }
        }
        let engine = station(3073, "phone");
        ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 500, always_due);
        assert_eq!(reads(&regs), n, "silent: {silent}");
        let b = shown(&engine).expect("says why");
        assert!(b.unreadable && b.mhz.is_none(), "silent: {silent}");
    }
}

/// A radio that answered for a while and then does not once: the last too.
#[test]
fn a_native_icom_that_stops_answering_is_not_asked_again() {
    let (d, rig, regs) = icom();
    let engine = station(3073, "phone");
    let (r, mut tick) = (Arc::clone(&regs), 0);
    ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 1_000, move |s| {
        always_due(s);
        tick += 1;
        if tick == 500 {
            let mut r = r.lock().unwrap();
            r.drop_vfo_b_reads = 1;
            r.log.clear();
        }
    });
    assert_eq!(reads(&regs), 1);
    assert!(shown(&engine).expect("says why").unreadable);
}

/// ⛔ RECEIVE TIME ONLY: a read due on every tick, and from the moment the radio is keyed, or
/// about to be, not one more goes out. The scene starts mid-run, on a tick that would have read.
#[test]
fn a_native_icom_is_never_asked_for_vfo_b_once_a_key_is_down_or_coming() {
    type Scene = (
        &'static str,
        &'static str,
        bool,
        fn(&mut Engine),
        fn(&mut RadioLoop),
    );
    let no: fn(&mut RadioLoop) = |_| {};
    let scenes: [Scene; 7] = [
        ("nothing", "phone", false, |_| {}, no),
        (
            "the mic key",
            "phone",
            false,
            |_| {},
            |s| s.rig_keyed = true,
        ),
        ("tuning", "phone", false, |_| {}, |s| s.tuning_keyed = true),
        (
            "a PTT press",
            "phone",
            true,
            |e| {
                e.set_ptt(true);
                assert!(e.manual_ptt(), "premise");
            },
            no,
        ),
        (
            "a Tune press",
            "phone",
            true,
            |e| {
                e.set_tune(true);
                assert!(e.tuning(), "premise");
            },
            no,
        ),
        ("split", "phone", false, |e| e.request_split(Some(7.21)), no),
        (
            "an FT8 slot",
            "phone",
            false,
            |e| e.set_operating_mode("digital", false),
            no,
        ),
    ];
    for (what, section, keys, press, hold) in scenes {
        let (d, rig, regs) = icom();
        let engine = station(3073, section);
        engine.lock().unwrap().set_tx_enabled(true);
        let (r, eng) = (Arc::clone(&regs), Arc::clone(&engine));
        let mut pressed = false;
        ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 400, move |s| {
            let held = s.rig_keyed;
            always_due(s);
            s.rig_keyed = held && pressed;
            // Once reads are running: the last tick's read went out.
            if !pressed && r.lock().unwrap().log.iter().filter(|f| asks(f)).count() >= 20 {
                pressed = true;
                r.lock().unwrap().log.clear();
                press(&mut eng.lock().unwrap());
            }
            if pressed {
                hold(s);
            }
        });
        let log = regs.lock().unwrap().log.clone();
        let n = log.iter().filter(|f| asks(f)).count();
        if what == "nothing" {
            assert!(n > 20, "control: still read: {n}");
            continue;
        }
        assert_eq!(n, 0, "{what}: {log:02x?}");
        assert!(!log.is_empty(), "{what}: the loop ran on");
        if keys {
            assert!(log.contains(&(0x1C, vec![0x00, 0x01])), "{what}: keyed");
        }
    }
}

/// …nor while a CW message Nexus is sending through the radio is on the air, its word gaps too.
#[test]
fn a_native_icom_is_not_asked_for_vfo_b_while_cw_is_sending() {
    let (d, rig, regs) = icom();
    let engine = station(3073, "cw");
    engine.lock().unwrap().set_tx_enabled(true);
    let (r, eng) = (Arc::clone(&regs), Arc::clone(&engine));
    let sent = Arc::new(Mutex::new(0)); // the frames that went out while it was sending
    let (end, mut pressed) = (Arc::clone(&sent), false);
    ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 600, move |s| {
        always_due(s);
        let mut e = eng.lock().unwrap();
        if !pressed && r.lock().unwrap().log.iter().filter(|f| asks(f)).count() >= 20 {
            pressed = true;
            r.lock().unwrap().log.clear();
            e.send_cw("CQ CQ TEST");
            assert!(e.cw_sending(), "premise");
        } else if pressed && e.cw_sending() {
            *end.lock().unwrap() = r.lock().unwrap().log.len();
        }
    });
    let log = regs.lock().unwrap().log.clone();
    let sending = &log[..*sent.lock().unwrap()];
    let words = sending.iter().filter(|f| f.0 == 0x17).count();
    assert!(words >= 2, "premise: word by word: {sending:02x?}");
    assert!(!sending.iter().any(asks), "{sending:02x?}");
    assert!(log.iter().any(asks), "control: read again after it");
}

/// …nor while another program holds the radio keyed through Nexus's CAT port.
#[test]
fn a_native_icom_is_not_asked_for_vfo_b_while_another_program_holds_the_key() {
    let (d, rig, regs) = icom();
    let mut program = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
    let engine = station(3073, "phone");
    let (r, mut pressed) = (Arc::clone(&regs), false);
    ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 400, move |s| {
        always_due(s);
        if !pressed && r.lock().unwrap().log.iter().filter(|f| asks(f)).count() >= 20 {
            pressed = true;
            program.ptt(true).unwrap();
            r.lock().unwrap().log.clear();
        }
    });
    assert_eq!(reads(&regs), 0);
    assert!(!regs.lock().unwrap().log.is_empty(), "the loop ran on");
}

/// A radio that takes `reply` to answer a VFO B read, and tells `out` as each goes out.
struct SlowB {
    inner: FakeRadio,
    reply: Duration,
    asked: Option<std::time::Instant>,
    out: std::sync::mpsc::Sender<()>,
    keyed: std::sync::mpsc::Sender<std::time::Instant>,
}
impl std::io::Write for SlowB {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        // FE FE <to> <from> <cmd> <data…> FD
        self.asked = None;
        match buf.get(4..) {
            Some([0x25 | 0x26, 0x01, 0xFD]) => {
                self.asked = Some(std::time::Instant::now());
                let _ = self.out.send(());
            }
            Some([0x1C, 0x00, 0x01, 0xFD]) => {
                let _ = self.keyed.send(std::time::Instant::now());
            }
            _ => {}
        }
        self.inner.write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}
impl std::io::Read for SlowB {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.asked.is_some_and(|t| t.elapsed() < self.reply) {
            std::thread::sleep(Duration::from_millis(1));
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        self.inner.read(buf)
    }
}

/// ⛔ A key pressed while a read is out goes out when that one exchange ends, before any other
/// read of VFO B: after a normal reply (20 ms), or after the reply deadline (300 ms on a serial
/// bus) from a radio that says nothing, which then is not asked again.
#[test]
fn a_key_pressed_while_a_vfo_b_read_is_out_waits_for_that_exchange_and_no_more() {
    for reply in [Duration::from_millis(20), Duration::from_secs(3_600)] {
        let (radio, _push) = FakeRadio::new(0x94);
        let regs = radio.regs();
        regs.lock().unwrap().ack_ptt = true;
        let (out, is_out) = std::sync::mpsc::channel();
        let (keyed, is_keyed) = std::sync::mpsc::channel();
        let slow = SlowB {
            inner: radio,
            reply,
            asked: None,
            out,
            keyed,
        };
        let d =
            CivDaemon::start_with_io(Box::new(slow), 0x94, 0, 1, Some(IcomModel::Ic7300)).unwrap();
        let rig = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
        let engine = station(3073, "phone");
        engine.lock().unwrap().set_tx_enabled(true);
        let eng = Arc::clone(&engine);
        let press = std::thread::spawn(move || {
            is_out
                .recv_timeout(Duration::from_secs(30))
                .expect("a read went out");
            // The loop is inside the read, with the engine free.
            eng.lock().unwrap().set_ptt(true);
            std::time::Instant::now()
        });
        ticks_20ms(&engine, rig, Some(CatDaemon::Native(d)), 300, always_due);
        let pressed = press.join().unwrap();
        let waited = is_keyed
            .recv_timeout(Duration::from_secs(1))
            .expect("the key went out")
            - pressed;
        let log = regs.lock().unwrap().log.clone();
        let read = log.iter().position(asks).expect("the read");
        let key = log
            .iter()
            .position(|f| *f == (0x1C, vec![0x00, 0x01]))
            .expect("the key");
        assert!(read < key, "premise: the key came under the read");
        assert_eq!(
            log[..key].iter().filter(|f| asks(f)).count(),
            1,
            "{log:02x?}"
        );
        println!("a radio answering in {reply:?}: PTT went out {waited:?} after the press");
        let bound = reply.min(crate::civ::engine::REQUEST_DEADLINE);
        assert!(
            waited < bound + Duration::from_millis(250),
            "{waited:?} for a reply in {reply:?}"
        );
    }
}
