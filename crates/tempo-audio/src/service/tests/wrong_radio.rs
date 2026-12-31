//! ⛔ NEXUS NEVER KEYS ANOTHER PROGRAM'S RADIO. A CAT port can change hands while Nexus runs: the
//! rigctld it shared ends and one for another radio takes the port, its own rigctld ends and another
//! program is quicker, or two listen there at once and a connection reaches the other one (by chance
//! on Linux; on Windows the one listening on 127.0.0.1 first got them all).
//! Each new connection is asked which model answers before anything but a release goes out on it
//! (`Rig::know_the_radio`), and Nexus starts no rigctld beside a listener
//! (`rigctld_proc::port_must_be_free`).
use super::*;
use std::io::{BufRead, BufReader, Write};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

/// This radio's model, and another program's radio.
const OURS: u32 = 3073;
const OTHER: u32 = 1035;
const OTHER_SAID: &str = "is serving Hamlib model 1035, but this radio is model 3073";

/// What a rigctld answers to `q`, the plain `\dump_state` or its extended form.
fn dump(q: &str, model: u32) -> String {
    let dump = include_str!("../../../tests/fixtures/dump_state_ic7300.txt").replacen(
        &format!("\n{OURS}\n"),
        &format!("\n{model}\n"),
        1,
    );
    match q.strip_prefix('+') {
        Some(_) => format!("dump_state:\n{dump}RPRT 0\n"),
        None => dump,
    }
}

/// How a stand-in answers the question which model it serves.
#[derive(Clone, Copy, PartialEq)]
enum Says {
    Model,
    Late(u64),
    Nothing,
    Refused,
    Nonsense,
}

/// A stand-in rigctld on `port`, writing down every line it is sent.
struct Peer {
    over: Arc<AtomicBool>,
    log: Arc<Mutex<Vec<String>>>,
    thread: Option<std::thread::JoinHandle<()>>,
    port: u16,
}
impl Peer {
    fn on(port: u16, model: u32) -> Peer {
        Peer::saying(port, model, Says::Model)
    }
    fn saying(port: u16, model: u32, says: Says) -> Peer {
        let l = (0..200)
            .find_map(|_| {
                std::net::TcpListener::bind(("127.0.0.1", port))
                    .ok()
                    .or_else(|| {
                        std::thread::sleep(Duration::from_millis(5));
                        None
                    })
            })
            .expect("the port");
        let port = l.local_addr().unwrap().port();
        l.set_nonblocking(true).unwrap();
        let (over, log) = (
            Arc::new(AtomicBool::new(false)),
            Arc::new(Mutex::new(vec![])),
        );
        let (o, g) = (over.clone(), log.clone());
        let thread = std::thread::spawn(move || {
            let mut open: Vec<std::net::TcpStream> = vec![];
            while !o.load(SeqCst) {
                let Ok((s, _)) = l.accept() else {
                    std::thread::sleep(Duration::from_millis(3));
                    continue;
                };
                s.set_nonblocking(false).unwrap();
                open.push(s.try_clone().unwrap());
                let g = g.clone();
                std::thread::spawn(move || {
                    let mut out = s.try_clone().unwrap();
                    for line in BufReader::new(s).lines().map_while(Result::ok) {
                        g.lock().unwrap().push(line.clone());
                        let a = match line.as_str() {
                            "f" => "14290000\n".into(),
                            "m" => "USB\n2400\n".into(),
                            "t" => "0\n".into(),
                            "s" => "0\nVFOA\n".into(),
                            "\\chk_vfo" => "CHKVFO 0\n".into(),
                            q if q.ends_with("\\dump_state") => match says {
                                Says::Nothing => continue,
                                Says::Refused => "RPRT -11\n".into(),
                                Says::Nonsense => "dump_state:\nhello\nworld\nRPRT 0\n".into(),
                                Says::Late(ms) => {
                                    std::thread::sleep(Duration::from_millis(ms));
                                    dump(q, model)
                                }
                                Says::Model => dump(q, model),
                            },
                            l if l.starts_with("l ") => "0.5\n".into(),
                            l if l.starts_with("u ") => "0\n".into(),
                            _ => "RPRT 0\n".into(),
                        };
                        if out.write_all(a.as_bytes()).is_err() {
                            return;
                        }
                    }
                });
            }
            for s in &open {
                let _ = s.shutdown(std::net::Shutdown::Both);
            }
        });
        Peer {
            over,
            log,
            thread: Some(thread),
            port,
        }
    }
    /// The (keys, unkeys) it was sent.
    fn keys(&self) -> (usize, usize) {
        let log = self.log.lock().unwrap();
        let unkeys = log.iter().filter(|l| *l == "T 0").count();
        let all = log.iter().filter(|l| l.starts_with("T ")).count();
        (all - unkeys, unkeys)
    }
    fn asked(&self) -> bool {
        let log = self.log.lock().unwrap();
        log.iter().any(|l| l == "+\\dump_state")
    }
    fn go(mut self) {
        self.over.store(true, SeqCst);
        let _ = self.thread.take().unwrap().join();
    }
}
impl Drop for Peer {
    fn drop(&mut self) {
        self.over.store(true, SeqCst);
    }
}

struct Station {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
}
impl Station {
    /// A radio (model 3073) on rigctld TCP Port `port`, opened as the program opens it.
    fn new(port: u16, daemon: Option<CatDaemon>) -> Station {
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_model = 3073;
            s.ptt_method = "cat".into();
            s.rig_conn = "serial".into();
            s.serial_port = "/dev/nexus-test-none".into();
            s.baud = 38_400;
            s.rigctld_port = port;
            s.icom_native_cat = false;
            e.apply_settings(s);
            e.set_license_class("extra");
            e.set_operating_mode("phone", false);
            e.set_frequency(14.290, "20m", "USB");
            e.set_tx_enabled(true);
            e.take_cw_abort();
            e.take_slot_tx_abort();
        }
        let t = Transport::from_settings(engine.lock().unwrap().settings());
        assert_eq!(t.rigctld_port, port, "premise");
        let owned = daemon.is_some();
        let (rig, proc, probe) = open_rig(&t, true);
        assert!(owned || rig.has_control(), "premise: {}", probe.detail);
        let mut state = loop_state_for(&engine);
        state.applied = t;
        state.rigctld_proc = daemon.or(proc);
        let mut s = Station {
            engine,
            state,
            backend: MockBackend::new(),
            rig,
        };
        s.run(1_500);
        s
    }
    fn run(&mut self, ms: u64) {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until {
            let mut reopen = open_rig;
            let (sinks, mut audio) = (no_sinks(), mock_reopen_audio());
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    now_unix_ms(),
                    &mut audio,
                    &mut reopen,
                    &mut StationSinks::new(),
                )
                .unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    fn ptt(&mut self, on: bool) {
        self.engine.lock().unwrap().set_ptt(on);
        self.run(900);
    }
    fn cat_line(&self) -> String {
        self.engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .cat_detail
            .clone()
    }
    /// Run until the screen's radio state is `there`, 40 s at most.
    fn run_until(&mut self, there: impl Fn(&tempo_app::dto::RadioStatus) -> bool) {
        let until = Instant::now() + Duration::from_secs(40);
        while !there(&self.engine.lock().unwrap().snapshot().radio) {
            assert!(Instant::now() < until, "still says {:?}", self.cat_line());
            self.run(200);
        }
    }
    fn run_until_it_says(&mut self, words: &str) {
        self.run_until(|r| r.cat_detail.contains(words));
    }
}
fn stand_in_rigctld(dir: &std::path::Path) {
    std::fs::create_dir_all(dir).unwrap();
    for (n, body) in [
        ("rigctld", "#!/bin/sh\nexec sleep 60\n"),
        ("rigctl", "#!/bin/sh\nexit 1\n"),
    ] {
        let ok = tempo_core::process::command("/bin/sh")
            .args(["-c", "printf %s \"$1\" > \"$0\" && chmod 755 \"$0\""])
            .arg(dir.join(n))
            .arg(body)
            .status()
            .unwrap()
            .success();
        assert!(ok);
    }
    crate::rigctld_proc::RIGCTLD_FOR_TEST.set(Some(dir.join("rigctld")));
}
fn child() -> CatDaemon {
    CatDaemon::Spawned(crate::rigctld_proc::RigctldProc::from_child_for_test(
        tempo_core::process::command("sleep")
            .arg("60")
            .spawn()
            .unwrap(),
    ))
}

/// The shared rigctld ends and another radio's takes the port: a press keys nothing there and says
/// why, and once this radio's rigctld is back Nexus keys it again, with no restart.
#[test]
fn a_shared_rigctld_that_becomes_another_radios_is_not_keyed() {
    let a = Peer::on(0, OURS);
    let port = a.port;
    let mut s = Station::new(port, None);
    s.ptt(true);
    s.ptt(false);
    assert_eq!(a.keys().0, 1, "premise: this radio is keyed");
    a.go();
    let b = Peer::on(port, OTHER);
    s.run(300);
    s.ptt(true);
    s.ptt(false);
    assert_eq!(b.keys().0, 0, "ANOTHER RADIO WAS KEYED");
    s.run_until_it_says(OTHER_SAID);
    s.ptt(true);
    s.ptt(false);
    assert_eq!(b.keys().0, 0, "ANOTHER RADIO WAS KEYED");
    b.go();
    let a = Peer::on(port, OURS);
    s.run_until(|r| r.cat_ok == Some(true));
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.ptt(true);
    s.ptt(false);
    let (keys, unkeys) = a.keys();
    assert!(
        keys == 1 && unkeys >= 1,
        "this radio is back: {keys} {unkeys}"
    );
}

/// The same swap during an over: the release still goes out, and no key does.
#[test]
fn a_swap_during_an_over_sends_the_other_radio_no_key() {
    let a = Peer::on(0, OURS);
    let port = a.port;
    let mut s = Station::new(port, None);
    s.ptt(true);
    assert_eq!(a.keys().0, 1, "premise: keyed");
    a.go();
    let b = Peer::on(port, OTHER);
    s.run(1_000);
    s.ptt(false);
    assert!(b.keys().1 >= 1, "the release never waits for the answer");
    s.ptt(true);
    s.ptt(false);
    assert_eq!(b.keys().0, 0, "ANOTHER RADIO WAS KEYED");
    s.run_until_it_says(OTHER_SAID);
}

/// Nexus's own rigctld ends, and a waiting program has the port before the new one.
#[test]
fn a_program_that_takes_the_port_of_nexus_own_rigctld_is_not_keyed() {
    let dir = std::env::temp_dir().join(format!("nexus-wrongradio-{}", std::process::id()));
    stand_in_rigctld(&dir);
    let a = Peer::on(0, OURS);
    let port = a.port;
    let mut s = Station::new(port, Some(child()));
    s.ptt(true);
    s.ptt(false);
    assert_eq!(a.keys().0, 1, "premise: this radio is keyed");
    a.go();
    if let Some(CatDaemon::Spawned(p)) = s.state.rigctld_proc.as_ref() {
        // SAFETY: this test's own child.
        unsafe { libc::kill(p.id() as i32, libc::SIGKILL) };
    }
    let b = Peer::on(port, OTHER);
    s.run(300);
    s.engine.lock().unwrap().set_tx_enabled(true);
    s.ptt(true);
    s.ptt(false);
    assert_eq!(b.keys().0, 0, "ANOTHER RADIO WAS KEYED");
    s.run_until_it_says("Another program is already listening on");
    crate::rigctld_proc::RIGCTLD_FOR_TEST.set(None);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(b.keys().0, 0, "ANOTHER RADIO WAS KEYED");
}

/// Two rigctlds on one port: the connection opened anew reaches the other one, and a key is the
/// first thing due on it. Kept back, it leaves no release owed to a radio that is not Nexus's.
#[test]
fn a_key_that_opens_the_connection_itself_asks_first() {
    let a = Peer::on(0, OURS);
    let mut t = cat_transport(a.port, None);
    t.rig_model = OURS;
    let (mut rig, _, probe) = open_rig(&t, true);
    assert_eq!(probe.ok, Some(true), "premise: {}", probe.detail);
    let port = a.port;
    a.go();
    let b = Peer::on(port, OTHER);
    rig.reconnect_for_test();
    let e = rig.ptt(true).expect_err("kept back");
    assert!(e.to_string().contains(OTHER_SAID), "{e}");
    assert!(rig.key_definitely_refused(&e) && !rig.keyed);
    assert_eq!(b.keys(), (0, 0), "ANOTHER RADIO WAS KEYED");
    b.go();
    let a = Peer::on(port, OURS);
    rig.ptt(true).expect("this radio is back");
    rig.ptt(false).unwrap();
    assert_eq!(a.keys(), (1, 1));
}

/// This radio's own rigctld that answers the question late, not at all, or with something else is
/// never refused: the first over on a new connection keys, and this is how much later.
#[test]
fn only_an_answer_naming_another_radio_costs_an_over() {
    for (says, most) in [
        (Says::Model, 300),
        (Says::Late(500), 900),
        (Says::Nothing, 1_500),
        (Says::Refused, 300),
        (Says::Nonsense, 300),
    ] {
        let a = Peer::saying(0, OURS, says);
        let mut rig = Rig::rigctld(&format!("127.0.0.1:{}", a.port));
        rig.set_hamlib_model(OURS);
        rig.radio_asked = Some(u64::MAX);
        let from = Instant::now();
        rig.ptt(true).expect("keyed");
        let took = from.elapsed().as_millis();
        println!("first key after {took} ms");
        assert!(took < most, "{took} ms");
        rig.ptt(false).unwrap();
        assert_eq!(a.keys(), (1, 1));
        assert!(a.asked(), "premise: it was asked");
        // …and one that never answers it costs a read once, not CAT.
        rig.reconnect_for_test();
        assert!(rig.read_freq().or_else(|_| rig.read_freq()).is_ok());
    }
}

/// NET rigctl is whatever serves the address: it is not asked, and another model there is used.
#[test]
fn net_rigctl_is_never_asked() {
    let a = Peer::on(0, OTHER);
    let mut t = cat_transport(a.port, None);
    t.rig_model = 2;
    let (mut rig, _, probe) = open_rig(&t, true);
    assert_eq!(probe.ok, Some(true), "{}", probe.detail);
    rig.ptt(true).unwrap();
    rig.ptt(false).unwrap();
    assert_eq!(a.keys(), (1, 1));
    assert!(!a.asked());
}

/// Somebody listens on the port already: Nexus starts no rigctld of its own beside it, for the
/// radio in use or a watched one, whatever model answers there, and says why.
#[test]
fn nexus_starts_no_rigctld_on_a_taken_port() {
    let dir = std::env::temp_dir().join(format!("nexus-takenport-{}", std::process::id()));
    stand_in_rigctld(&dir);
    for model in [OTHER, OURS] {
        let b = Peer::on(0, model);
        let mut t = cat_transport(b.port, None);
        t.rig_model = OURS;
        let (rig, proc, probe) = open_cat(&t, PttMode::Cat, false, None);
        assert!(!rig.has_control() && proc.is_none(), "{}", probe.detail);
        let said = format!("Another program is already listening on :{}", b.port);
        assert!(probe.detail.starts_with(&said), "{}", probe.detail);
        t.watched = true;
        let (rig, proc, ok) = open_monitor(&t);
        assert!(!rig.has_control() && proc.is_none() && ok == Some(false));
        assert!(b.log.lock().unwrap().is_empty(), "nothing was sent there");
    }
    crate::rigctld_proc::RIGCTLD_FOR_TEST.set(None);
    let _ = std::fs::remove_dir_all(&dir);
}

/// A port the last server has just left, its connections still in TIME_WAIT, is free, many times
/// in a row. (Free within a second, where TIME_WAIT lasts a minute: another test starting a program
/// meanwhile holds a copy of this one's listener until that program runs. Nexus's rigctld is a
/// program of its own, and starts none.)
#[test]
fn a_port_just_let_go_of_is_free() {
    let port = tempo_app::test_ports::launch_port();
    for n in 0..40 {
        let until = Instant::now() + Duration::from_secs(1);
        while let Err(e) = crate::rigctld_proc::port_must_be_free(port) {
            assert!(Instant::now() < until, "{n}: {e}");
            std::thread::sleep(Duration::from_millis(5));
        }
        let a = Peer::on(port, OURS);
        let mut rig = Rig::rigctld(&format!("127.0.0.1:{port}"));
        rig.read_freq().unwrap();
        assert!(
            crate::rigctld_proc::port_must_be_free(port).is_err(),
            "{n}: taken"
        );
        a.go(); // the server's side closes first
    }
}

/// An SDR program behind a shared rigctld run as another model, a TS-2000 most often: the open lets
/// such a profile share it, so no later question may take it away.
#[test]
fn a_software_profile_shares_a_rigctld_of_another_model() {
    for want in [5, 7, 2036, 2040, 2048, 2051, 2054, 2056, 23005] {
        let a = Peer::on(0, 2014);
        let mut t = cat_transport(a.port, None);
        t.rig_model = want;
        let (mut rig, _, probe) = open_rig(&t, true);
        assert_eq!(probe.ok, Some(true), "{want}: {}", probe.detail);
        rig.reconnect_for_test();
        rig.ptt(true).expect("keyed");
        rig.ptt(false).unwrap();
        assert_eq!(a.keys(), (1, 1), "{want}");
    }
}

/// …and that door is theirs alone: a radio's own model, the numbers beside theirs among them, is
/// refused a rigctld of another one, at the open and on a later connection.
#[test]
fn a_radio_is_still_refused_a_shared_rigctld_of_another_model() {
    for want in [1035, 2014, 2037, 2041, 2050, 2057, OURS] {
        let other = if want == 2014 { OTHER } else { 2014 };
        let mut t = cat_transport(0, None);
        t.rig_model = want;

        let b = Peer::on(0, other);
        t.rigctld_port = b.port;
        let (rig, _, probe) = open_rig(&t, true);
        assert!(!rig.has_control(), "{want}: shared at the open");
        assert_eq!(probe.ok, Some(false), "{want}: {}", probe.detail);
        b.go();

        let a = Peer::on(0, want);
        t.rigctld_port = a.port;
        let (mut rig, _, probe) = open_rig(&t, true);
        assert_eq!(probe.ok, Some(true), "premise, {want}: {}", probe.detail);
        a.go();
        let b = Peer::on(t.rigctld_port, other);
        rig.reconnect_for_test();
        let e = rig.ptt(true).expect_err("kept back");
        let said = format!("is serving Hamlib model {other}, but this radio is model {want}");
        assert!(e.to_string().contains(&said), "{e}");
        assert_eq!(b.keys(), (0, 0), "{want}: ANOTHER RADIO WAS KEYED");
    }
}
