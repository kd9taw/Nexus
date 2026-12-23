//! What a self-update waits on, for every way Nexus can put a transmitter on the air: Install is
//! refused while any of them is down or not known to be up, and allowed again within a few seconds
//! of the proof, with no restart. The proof is the radio's own answer on the line that keyed it, a
//! key line's or keyer's own write going out, or the end of what the radio sends by itself.
//!
//! The update reads the engine (`update_block` in the app): nothing on the air by any word of an
//! over's, and nothing owed ([`Engine::unkey_owed`]). Each scene runs the real `RadioLoop::step`.
//! WinKeyers are ptys, so this runs on Linux only.
#![cfg(all(target_os = "linux", feature = "serial"))]

use super::cw_shared_port;
use super::cw_stop::{logging_rigctld, step};
use super::cw_tune_keyer::winkeyer;
use super::unkey_unconfirmed::{self as unkey, update_reads, TwoRadios, ACCEPT, REFUSE};
use super::*;
use crate::control_line::fake_ports;
use std::sync::atomic::{AtomicBool, Ordering};

/// A scene the update is asked in.
trait Station {
    fn engine(&self) -> &Arc<Mutex<Engine>>;
    /// Run the loop for `ms` of its own clock, a 20 ms tick at a time.
    fn run(&mut self, ms: f64);
}

/// ⛔ THE PROMISE: refused for as long as the row is not proven up (3 s here, past every threshold),
/// allowed within 3 s of `prove`, on the same running loop.
fn holds_until_proven<S: Station>(row: &str, mut s: S, prove: impl FnOnce(&mut S)) {
    for _ in 0..30 {
        s.run(100.0);
        assert_eq!(update_reads(s.engine()), (true, true), "{row}: held");
    }
    prove(&mut s);
    s.run(3_000.0);
    assert_eq!(update_reads(s.engine()), (true, false), "{row}: proven");
}

/// The loop on a rigctld whose stops (`T 0`, `\stop_morse`, `\stop_voice_mem`) are refused while
/// `refuse`, whose CW words go unanswered while `mute`, and whose `t` answers off only once `says`.
struct Bench {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    refuse: Arc<AtomicBool>,
    mute: Arc<AtomicBool>,
    says: Arc<AtomicBool>,
    log: Arc<Mutex<Vec<String>>>,
    t: f64,
}

impl Station for Bench {
    fn engine(&self) -> &Arc<Mutex<Engine>> {
        &self.engine
    }
    fn run(&mut self, ms: f64) {
        let until = self.t + ms;
        while self.t < until {
            step(
                &mut self.state,
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                self.t,
            );
            // The keying threads keep real time.
            std::thread::sleep(Duration::from_millis(1));
            self.t += 20.0;
        }
    }
}

impl Bench {
    fn on(engine: Arc<Mutex<Engine>>, cw: bool) -> Bench {
        let [refuse, mute, says] = [(); 3].map(|()| Arc::new(AtomicBool::new(false)));
        let (r, m, s) = (Arc::clone(&refuse), Arc::clone(&mute), Arc::clone(&says));
        let (addr, log) = logging_rigctld(move |l| {
            let stop = matches!(l, "T 0" | "\\stop_morse" | "\\stop_voice_mem");
            if stop && r.load(Ordering::SeqCst) {
                return Some("RPRT -1\n".into());
            }
            if (l.starts_with("b ") || l.contains("send_morse")) && m.load(Ordering::SeqCst) {
                return Some(String::new());
            }
            match l {
                "t" if !s.load(Ordering::SeqCst) => Some("RPRT -11\n".into()),
                "u TUNER" => Some("0\n".into()),
                "f" if !cw => Some("14250000\n".into()),
                "m" if !cw => Some("USB\n2400\n".into()),
                _ => None,
            }
        });
        let state = loop_state_for(&engine);
        Bench {
            engine,
            state,
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            refuse,
            mute,
            says,
            log,
            t: 100.0,
        }
    }

    fn phone() -> Bench {
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.cat_broker_ptt = true;
            e.apply_settings(s);
            e.set_license_class("extra");
            e.set_operating_mode("phone", true);
            e.set_frequency(14.250, "20m", "USB");
            e.set_tx_enabled(true);
        }
        Bench::on(engine, false)
    }

    /// In CW on `model`, its own keyer keying, with one word queued.
    fn cat_cw(model: u32) -> Bench {
        let engine = super::cw_stop::cw_engine(model, "cat", |_| {});
        Bench::on(engine, true)
    }

    fn sent(&self, line: &str) -> usize {
        let log = self.log.lock().unwrap();
        log.iter().filter(|l| *l == line).count()
    }

    fn halt(&mut self) {
        self.engine.lock().unwrap().halt_tx();
        self.run(40.0);
    }

    /// What the radio sends by itself comes to its end: the wait is told to be over now.
    fn time_is_up(&mut self) {
        let now = Some(Instant::now());
        assert!(
            self.state.radio_sending_until > now,
            "premise: a time held it"
        );
        self.state.radio_sending_until = now;
    }
}

impl Station for unkey::Scene {
    fn engine(&self) -> &Arc<Mutex<Engine>> {
        &self.engine
    }
    fn run(&mut self, ms: f64) {
        let t = self.t + ms;
        self.run_to(t);
    }
}

impl Station for TwoRadios {
    fn engine(&self) -> &Arc<Mutex<Engine>> {
        &self.engine
    }
    fn run(&mut self, ms: f64) {
        let t = self.t + ms;
        self.run_to(t);
    }
}

/// The CW line on DTR and serial PTT on RTS of one fake port, on the loop.
fn key_lines(port: &str) -> Bench {
    let (engine, state, backend, rig) = cw_shared_port::scene(port, |_| {});
    Bench {
        state,
        backend,
        rig,
        ..Bench::on(engine, true)
    }
}

/// The WinKeyer scene as a bench: its engine, loop and rig.
fn on_winkeyer(port: &str) -> Bench {
    let port = port.to_string();
    let engine = super::cw_tune_keyer::tune_engine("winkeyer", move |s| s.winkeyer_port = port);
    let mut s = Bench::on(engine, true);
    s.run(20.0);
    assert!(s.state.winkeyer.is_some(), "premise: the keyer is open");
    s
}

/// Wait (real time) for the port's CW line to be down.
fn wait_key_down(port: &str) {
    let start = Instant::now();
    while !fake_ports::state(port).dtr && start.elapsed() < Duration::from_secs(5) {
        std::thread::sleep(Duration::from_millis(2));
    }
    assert!(fake_ports::state(port).dtr, "premise: key down");
}

#[test]
fn every_way_nexus_keys_holds_the_update_until_it_is_proven_up() {
    // CAT PTT refused.
    let mut s = Bench::phone();
    s.engine.lock().unwrap().set_tune(true);
    s.run(200.0);
    s.refuse.store(true, Ordering::SeqCst);
    s.engine.lock().unwrap().set_tune(false);
    s.run(40.0);
    holds_until_proven("CAT PTT", s, |s| s.refuse.store(false, Ordering::SeqCst));

    // Serial PTT and the serial CW line, both refused by one port.
    let port = "tempo-test-update-both-lines";
    let mut s = key_lines(port);
    s.engine.lock().unwrap().set_tune(true);
    s.run(40.0);
    wait_key_down(port);
    fake_ports::fail_writes(port, true);
    s.engine.lock().unwrap().set_tune(false);
    s.run(40.0);
    holds_until_proven("serial PTT and CW line", s, |_| {
        fake_ports::fail_writes(port, false)
    });

    // The serial CW line alone, its keyer still there.
    let port = "tempo-test-update-cw-line";
    let mut s = key_lines(port);
    let refuse = Arc::new(AtomicBool::new(true));
    let r = Arc::clone(&refuse);
    let keyer = crate::serial_keyer::SerialKeyer::keying_checked(move |down| {
        down || !r.load(Ordering::SeqCst)
    });
    keyer.hold(Duration::from_millis(5));
    std::thread::sleep(Duration::from_millis(30));
    s.state.serial_keyer = Some((port.into(), "dtr".into(), keyer));
    s.run(20.0);
    holds_until_proven("serial CW line", s, |s| {
        let said = s.engine.lock().unwrap().cw_keyer_error();
        assert!(
            said.is_some_and(|w| w.contains("stuck down")),
            "the warning"
        );
        refuse.store(false, Ordering::SeqCst)
    });

    // …and its keyer gone, serial PTT keeping the port open.
    let port = "tempo-test-update-cw-line-left";
    let s = left_key_line(port);
    holds_until_proven("serial CW line left", s, |_| {
        fake_ports::fail_writes(port, false)
    });

    // A WinKeyer gone in the middle of a Tune: its own watchdog ends it.
    let mut wire = winkeyer::Wire::new();
    let mut s = on_winkeyer(&wire.port);
    s.engine.lock().unwrap().set_tune(true);
    s.run(60.0);
    wire.unplug();
    s.engine.lock().unwrap().set_tune(false);
    s.run(40.0);
    holds_until_proven("WinKeyer Tune", s, |s| {
        let (_, ends) = s.state.winkeyer_unstopped.as_mut().unwrap();
        let left = *ends - Instant::now();
        assert!(
            left > Duration::from_secs(80),
            "its watchdog is 100 s: {left:?}"
        );
        *ends = Instant::now();
    });

    // A CW word in the radio's own keyer, its stop refused: the word's end.
    let mut s = Bench::cat_cw(3073);
    s.engine.lock().unwrap().send_cw("PARIS PARIS PARIS");
    s.run(20.0);
    s.refuse.store(true, Ordering::SeqCst);
    s.halt();
    s.refuse.store(false, Ordering::SeqCst);
    // Real time: a word at 20 wpm takes seconds, this run of the loop's clock a fraction of one.
    holds_until_proven("CAT CW", s, Bench::time_is_up);

    // A voice memory a program played, its stop refused: the radio reads as off.
    let mut s = Bench::phone();
    s.run(100.0);
    assert!(s.engine.lock().unwrap().request_voice_mem(1), "premise");
    s.run(40.0);
    assert!(s.state.voice_mem_played.is_some(), "premise: played");
    s.refuse.store(true, Ordering::SeqCst);
    s.halt();
    holds_until_proven("voice memory", s, |s| s.says.store(true, Ordering::SeqCst));

    // The antenna tuner's cycle: its own end.
    let mut s = Bench::phone();
    s.run(100.0);
    {
        let mut e = s.engine.lock().unwrap();
        e.observe_rig_tuner(Some(false), true);
        e.atu_tune().expect("premise");
    }
    s.run(1_500.0);
    assert!(
        s.sent("U TUNER 2") == 1,
        "premise: {:?}",
        s.log.lock().unwrap()
    );
    holds_until_proven("antenna tuner", s, Bench::time_is_up);

    // A key that reached the radio late, its unkey refused.
    let mut s = unkey::Scene::new(REFUSE);
    s.run(200.0);
    s.rig.land_late_key_for_test(Duration::from_secs(5));
    s.run(1_500.0);
    holds_until_proven("late key", s, |s| s.unkey.store(ACCEPT, Ordering::SeqCst));

    // An over Test CAT cut, the radio refusing when the port comes back too.
    let mut s = TwoRadios::new(ACCEPT);
    s.engine.lock().unwrap().set_tune(true);
    s.run(300.0);
    s.a.store(REFUSE, Ordering::SeqCst);
    s.engine.lock().unwrap().hold_cat_port();
    s.run(200.0);
    s.engine.lock().unwrap().release_cat_port();
    s.run(400.0);
    holds_until_proven("Test CAT", s, |s| s.a.store(ACCEPT, Ordering::SeqCst));

    // A radio left before it confirmed, back on its line and refusing at first.
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.switch_to(s.b_id);
    s.switch_to(s.a_id);
    holds_until_proven("radio left", s, |s| s.a.store(ACCEPT, Ordering::SeqCst));

    // A Flex or TCI client let go of keyed: its own word, which its connection goes on giving.
    let s = TwoRadios::new(ACCEPT);
    let keyed = Arc::new(AtomicBool::new(true));
    let word = Arc::clone(&keyed);
    let mut s = s;
    s.state.clients_left_keyed.push((
        (s.b_id, Some(crate::rig::ReleasePath::Cat)),
        Box::new(move || word.load(Ordering::SeqCst)),
    ));
    s.run(20.0);
    holds_until_proven("Flex or TCI client", s, |_| {
        keyed.store(false, Ordering::SeqCst)
    });
}

/// The CW line left down on a port serial PTT keeps open: its key-ups refused, then its keyer
/// switched away from, which joins the keying thread.
fn left_key_line(port: &str) -> Bench {
    let mut s = key_lines(port);
    s.rig.ptt(true).unwrap();
    s.rig.ptt(false).unwrap();
    s.engine.lock().unwrap().send_cw("TTTTT");
    s.run(20.0);
    wait_key_down(port);
    fake_ports::fail_writes(port, true);
    {
        let mut e = s.engine.lock().unwrap();
        e.halt_tx();
        e.set_cw_keyer("cat", 600.0);
    }
    s.run(40.0);
    assert!(s.state.serial_keyer.is_none(), "premise: the keyer went");
    assert!(!s.rig.keyed, "premise: PTT is up");
    assert!(fake_ports::state(port).held && fake_ports::state(port).dtr);
    s
}

/// ⛔ A LINE ITS KEYER LEFT DOWN IS LOWERED BY THE LOOP, WHICH NEVER RAISES ONE: nobody else asks it
/// once the keyer has gone and serial PTT keeps the port open.
#[test]
fn a_key_line_left_down_is_lowered_and_nothing_is_raised() {
    let port = "tempo-test-update-lowered";
    let mut s = left_key_line(port);
    let from = fake_ports::log(port).len();
    fake_ports::fail_writes(port, false);
    s.run(1_200.0);
    let state = fake_ports::state(port);
    assert!(!state.dtr, "the line is still down");
    assert!(
        fake_ports::log(port)[from..]
            .iter()
            .all(|l| !l.dtr && !l.rts),
        "a line was raised: {:?}",
        &fake_ports::log(port)[from..]
    );
    assert!(s.state.cw_lines_left.is_empty());

    // …and not while the loop holds the transmitter: the same line may be the PTT's.
    let port = "tempo-test-update-not-while-keyed";
    let mut s = left_key_line(port);
    s.state.tx_until_ms = Some(1e12);
    let asked = fake_ports::asked(port).len();
    let now = s.t + 60_000.0;
    s.state.retry_left_key_lines(now);
    assert_eq!(fake_ports::asked(port).len(), asked, "asked during an over");
    s.state.tx_until_ms = None;
    s.state.retry_left_key_lines(now);
    assert!(
        fake_ports::asked(port).len() > asked,
        "CONTROL: asked after"
    );
}

/// ⛔ A LATE KEY'S UNKEY THE RADIO REFUSED IS SENT AGAIN UNTIL IT IS TAKEN, and nothing keys.
#[test]
fn a_late_keys_refused_unkey_goes_on_being_sent_and_keys_nothing() {
    let mut s = unkey::Scene::new(REFUSE);
    s.run(200.0);
    s.rig.land_late_key_for_test(Duration::from_secs(5));
    s.run(500.0);
    let sent = s.unkeys();
    s.run(500.0);
    assert!(s.unkeys() > sent + 5, "asked once and never again");
    s.unkey.store(ACCEPT, Ordering::SeqCst);
    s.run(100.0);
    let sent = s.unkeys();
    s.run(1_000.0);
    assert_eq!(s.unkeys(), sent, "taken: no more are sent");
    let log = s.log.lock().unwrap();
    assert!(
        !log.iter().any(|l| l.starts_with("T ") && l != "T 0"),
        "{log:?}"
    );
}

/// ⛔ WHAT A CAT CW STOP PROVES. Taken by a radio whose stop is sure, the word is over at once. On a
/// model it may never reach, the word plays to its end whatever is answered; and a word that went
/// unanswered may be playing with no stop to come. A word the radio plays out by itself owes
/// nothing.
#[test]
fn a_cat_cw_word_is_owed_unless_a_sure_stop_was_taken() {
    // (what, model, the stop refused, the word unanswered) -> owed after Stop TX
    for (what, model, refused, mute, owed) in [
        ("a sure stop, taken", 3073, false, false, false),
        ("a sure stop, refused", 3073, true, false, true),
        ("no sure stop", 1035, false, false, true),
        ("an unanswered word", 3073, false, true, true),
    ] {
        let mut s = Bench::cat_cw(model);
        s.refuse.store(refused, Ordering::SeqCst);
        s.mute.store(mute, Ordering::SeqCst);
        s.run(20.0);
        let handed = s.log.lock().unwrap().iter().any(|l| l.contains("TEST"));
        assert!(handed, "{what}: premise, a word was handed over");
        s.halt();
        assert!(s.sent("\\stop_morse") >= 1, "{what}: premise, stopped");
        assert_eq!(update_reads(&s.engine), (true, owed), "{what}");
        if owed {
            s.time_is_up();
            s.run(40.0);
            assert_eq!(update_reads(&s.engine), (true, false), "{what}: over");
        }
    }
}

/// ⛔ A WINKEYER IS UP ONCE A CLEAR BUFFER GOES OUT TO IT: at the stop, or as soon as it is reached
/// again, not only when its 100 s are over. A word it is not known to have dropped holds the update
/// for that word alone.
#[test]
fn a_winkeyer_reached_again_is_stopped_and_owes_nothing() {
    let dir = tempfile_dir("winkeyer");
    let link = dir.join("keyer");
    let mut wire = winkeyer::Wire::new();
    std::os::unix::fs::symlink(&wire.port, &link).unwrap();
    let mut s = on_winkeyer(link.to_str().unwrap());

    // CONTROL: a stop it takes leaves nothing.
    s.engine.lock().unwrap().send_cw("PARIS PARIS");
    s.run(20.0);
    s.halt();
    assert_eq!(update_reads(&s.engine), (true, false), "CONTROL: taken");

    s.engine.lock().unwrap().set_tune(true);
    s.run(60.0);
    wire.unplug();
    s.engine.lock().unwrap().set_tune(false);
    s.run(40.0);
    assert_eq!(update_reads(&s.engine), (true, true), "gone, keyed");

    let back = winkeyer::Wire::new();
    std::fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(&back.port, &link).unwrap();
    s.run(100.0);
    assert!(s.state.winkeyer.is_some(), "premise: reached again");
    assert!(
        back.sent().contains(&0x0A),
        "no Clear Buffer: {:02x?}",
        back.sent()
    );
    assert_eq!(update_reads(&s.engine), (true, false), "stopped");

    // A word in it as it goes.
    let mut wire = back;
    s.engine.lock().unwrap().send_cw("PARIS");
    s.run(20.0);
    wire.unplug();
    s.halt();
    let (_, ends) = s.state.winkeyer_unstopped.clone().expect("owed");
    assert!(
        ends < Instant::now() + Duration::from_secs(10),
        "a word's time"
    );
    assert_eq!(update_reads(&s.engine), (true, true), "gone with a word");
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A fresh directory of this test's own.
fn tempfile_dir(name: &str) -> std::path::PathBuf {
    let dir =
        std::env::temp_dir().join(format!("nexus-update-waits-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// ⛔ A LOOP THAT ENDS ON AN ERROR STOPS THE KEYERS TOO, and leaves what did not stop: a refused CAT
/// CW stop until the word's end, a CW line that will not come up until Nexus restarts.
#[test]
fn a_loop_that_ends_leaves_a_keyer_it_could_not_stop() {
    for refused in [false, true] {
        let mut s = Bench::cat_cw(3073);
        s.run(20.0);
        s.refuse.store(refused, Ordering::SeqCst);
        s.engine.lock().unwrap().observe_cw_keying(None);
        // The radio takes the unkey either way: it is the CW stop that is refused.
        loop_error_exit(&s.engine, &mut s.state, &mut s.backend, &mut s.rig);
        assert_eq!(s.sent("\\stop_morse"), 1, "the word is stopped");
        assert_eq!(update_reads(&s.engine).1, refused);
    }
    let port = "tempo-test-update-exit";
    let mut s = left_key_line(port);
    loop_error_exit(&s.engine, &mut s.state, &mut s.backend, &mut s.rig);
    assert_eq!(update_reads(&s.engine), (true, true));
}

/// A CONFIRMATION IS OF THE LINE IT CAME ON: another keying line has none of its own yet, and the
/// same one set again keeps it.
#[test]
fn a_confirmation_stays_with_the_line_it_came_on() {
    let (addr, _) = logging_rigctld(|_| None);
    let mut rig = Rig::rigctld(&addr);
    rig.ptt(false).unwrap();
    assert!(rig.last_release_confirmed(), "premise");
    rig.set_ptt_mode(rig.ptt_mode().clone());
    assert!(rig.last_release_confirmed(), "the same line");
    let cat = rig.ptt_mode().clone();
    rig.set_ptt_mode(crate::rig::PttMode::Vox);
    rig.set_ptt_mode(cat);
    assert!(!rig.last_release_confirmed(), "another line and back");
}
