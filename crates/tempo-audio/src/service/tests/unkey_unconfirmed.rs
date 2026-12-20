//! An unkey the radio does not confirm is said, in the log and on the station's PTT line.
//!
//! The unkey that ends a Tune threw its answer away (`let _ = rig.ptt(false)`), and every other
//! unkey Nexus does not get confirmed is retried by the idle self-heal with a diagnostic note only.
//! The retries were always right: the rig's `keyed` belief clears only on a confirmed unkey, and
//! the self-heal sends the unkey again on every tick until the radio takes it. What was missing
//! was the operator being told. A Tune release whose unkey failed, or a radio that has gone on
//! being keyed for seconds with nothing of Nexus's holding it, left a transmitter on the air (or a
//! radio that only did not answer) with a blank status lane. Now a Tune release that fails says so
//! at once, an unkey owed for more than [`OWED_SAID_AFTER_MS`] says so once per episode whatever
//! over it ended, and the line goes once the radio confirms the unkey. Nothing about when or how
//! the unkey is sent changes.
//!
//! The rig is a rigctld that accepts the key and answers the unkey (`T 0`) as each test says; the
//! loop is the real `RadioLoop::step`. The log lines are read from a child process of this test
//! binary, because the diagnostic log is one per process (`applog::init` is a one-shot).

use super::*;
use std::sync::atomic::{AtomicU8, Ordering};

/// What the rigctld answers to `T 0`, switchable while the scene runs.
const ACCEPT: u8 = 0;
/// `RPRT -1`: the radio said no.
const REFUSE: u8 = 1;
/// Nothing at all, to any line, while set: a rigctld held up (Hamlib retrying a radio that keeps
/// saying it is transmitting from another source).
const SILENT: u8 = 2;

/// How long an unkey may be owed before it is said: mirrors `UNKEY_OWED_SAID_AFTER_MS`.
const OWED_SAID_AFTER_MS: f64 = 2_000.0;

/// The PTT line for a Tune release the radio did not confirm.
const TUNE_LINE: &str = "Tune ended but the radio did not confirm it stopped transmitting. If it \
                         is still on the air, unkey it at the radio.";

/// The PTT line for any other unkey still owed after [`OWED_SAID_AFTER_MS`].
const OWED_LINE: &str = "The radio has not confirmed it stopped transmitting. If it is still on \
                         the air, unkey it at the radio.";

/// A rigctld that accepts every key and answers `T 0` as `unkey` says, `f` with a 20 m dial and
/// everything else `RPRT 0`, logging every line.
fn rigctld(unkey: Arc<AtomicU8>) -> (String, Arc<Mutex<Vec<String>>>) {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::<String>::new()));
    let log2 = Arc::clone(&log);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let unkey = Arc::clone(&unkey);
            let log2 = Arc::clone(&log2);
            // One thread per connection: a rig that gives up on a silent one opens another.
            std::thread::spawn(move || {
                let mut reader = BufReader::new(match stream.try_clone() {
                    Ok(r) => r,
                    Err(_) => return,
                });
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let l = line.trim().to_string();
                    log2.lock().unwrap().push(l.clone());
                    let mode = unkey.load(Ordering::SeqCst);
                    if mode == SILENT {
                        continue;
                    }
                    let reply = if l == "f" {
                        "14250000\n".to_string()
                    } else if l == "T 0" && mode == REFUSE {
                        "RPRT -1\n".to_string()
                    } else {
                        "RPRT 0\n".to_string()
                    };
                    if stream.write_all(reply.as_bytes()).is_err() {
                        break;
                    }
                }
            });
        }
    });
    (addr, log)
}

/// The radio loop on that rigctld, in Phone on 20 m.
struct Scene {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    unkey: Arc<AtomicU8>,
    log: Arc<Mutex<Vec<String>>>,
    t: f64,
}

impl Scene {
    fn new(unkey: u8) -> Scene {
        let unkey = Arc::new(AtomicU8::new(unkey));
        let (addr, log) = rigctld(Arc::clone(&unkey));
        let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", true);
            e.set_frequency(14.250, "20m", "USB");
        }
        Scene {
            engine,
            state: loop_state(),
            backend: MockBackend::new(),
            rig: Rig::rigctld(&addr),
            unkey,
            log,
            t: 100.0,
        }
    }

    /// Run the loop, a 20 ms tick at a time, to `until` ms.
    fn run_to(&mut self, until: f64) {
        self.run_by(until, 20.0);
    }

    /// Run the loop to `until` ms, `step` ms a tick: for a silent rigctld, where every tick
    /// waits out the PTT deadline in real time.
    fn run_by(&mut self, until: f64, step: f64) {
        let (sinks, mut ra, mut rr) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
        let mut station = StationSinks::new();
        while self.t <= until {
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
            self.t += step;
        }
    }

    fn tune(&self, on: bool) {
        self.engine.lock().unwrap().set_tune(on);
    }

    fn line(&self) -> Option<String> {
        self.engine.lock().unwrap().snapshot().radio.audio_error
    }

    /// The kind the snapshot gives that line, as the UI reads it off the wire (`Null` = none).
    fn kind(&self) -> serde_json::Value {
        let snapshot = self.engine.lock().unwrap().snapshot();
        serde_json::to_value(snapshot).unwrap()["radio"]["audioErrorKind"].clone()
    }

    fn unkeys(&self) -> usize {
        self.log
            .lock()
            .unwrap()
            .iter()
            .filter(|l| *l == "T 0")
            .count()
    }
}

/// Run `scene` in a child process of this test binary with the diagnostic log open, and give back
/// what it wrote: `None` in the child itself, which runs the scene (and its asserts) and returns.
fn diag_log(test: &str, scene: impl FnOnce()) -> Option<String> {
    const CHILD: &str = "NEXUS_TEST_UNKEY_UNCONFIRMED_LOG";
    if let Some(path) = std::env::var_os(CHILD) {
        tempo_core::applog::init(path.into());
        scene();
        tempo_core::applog::flush();
        return None;
    }
    let dir = std::env::temp_dir().join(format!(
        "nexus-unkey-unconfirmed-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("nexus-diag.log");
    let me = format!(
        "{}::{test}",
        module_path!().split_once("::").map_or("", |(_, rest)| rest)
    );
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args([me.as_str(), "--exact", "--test-threads=1"])
        .env(CHILD, &path)
        .output()
        .expect("run the child");
    let shown = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        shown.contains("running 1 test"),
        "control: the child ran no test, so it proved nothing:\n{shown}"
    );
    assert!(out.status.success(), "the child failed:\n{shown}");
    let log = std::fs::read_to_string(&path).unwrap_or_default();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(
        log.contains("diagnostic log opened"),
        "control: the child wrote this log:\n{log}"
    );
    Some(log)
}

/// The WARN lines that say an unkey was not confirmed.
fn unkey_warnings(log: &str) -> Vec<&str> {
    log.lines()
        .filter(|l| l.contains("WARN") && l.contains("confirm the unkey"))
        .collect()
}

/// The marker the child writes between a control and its scene.
const SPLIT: &str = "test: the control is over";

/// ⛔ A TUNE WHOSE UNKEY THE RADIO DOES NOT CONFIRM SAYS SO. The release threw the answer away and
/// said nothing; the radio could stay on the air with a blank status lane. Now the release's
/// failure is one WARN and the PTT line, and the rig is still believed keyed, so the unkey goes on
/// being sent. The control: the same tune whose unkey is accepted shows no line and logs nothing.
#[test]
fn a_tune_whose_unkey_is_not_confirmed_says_so() {
    let Some(log) = diag_log("a_tune_whose_unkey_is_not_confirmed_says_so", || {
        let mut s = Scene::new(ACCEPT);
        s.tune(true);
        s.run_to(300.0);
        assert!(
            s.engine.lock().unwrap().tuning(),
            "control: premise, tuning"
        );
        s.tune(false);
        s.run_to(600.0);
        assert!(!s.rig.keyed, "control: the unkey was taken");
        assert_eq!(s.line(), None, "control: a line for a confirmed unkey");
        assert_eq!(s.kind(), serde_json::Value::Null);
        tempo_core::applog::info("test", "the control is over");

        let mut s = Scene::new(REFUSE);
        s.tune(true);
        s.run_to(300.0);
        assert!(s.engine.lock().unwrap().tuning(), "premise: tuning");
        assert_eq!(s.line(), None, "premise: no line while tuning");
        s.tune(false);
        s.run_to(340.0);
        assert!(s.unkeys() >= 1, "premise: the release sent the unkey");
        assert!(s.rig.keyed, "the rig is no longer believed keyed");
        assert_eq!(s.line().as_deref(), Some(TUNE_LINE));
        assert_eq!(s.kind(), "unkeyUnconfirmed");
        // The self-heal goes on sending the unkey, every tick, past the episode's own threshold,
        // and the line stays.
        let before = s.unkeys();
        s.run_to(340.0 + OWED_SAID_AFTER_MS + 1_000.0);
        assert!(
            s.unkeys() > before + 50,
            "the self-heal stopped sending the unkey"
        );
        assert!(s.rig.keyed);
        assert_eq!(s.line().as_deref(), Some(TUNE_LINE));
    }) else {
        return;
    };
    let (control, scene) = log.split_once(SPLIT).expect("the child wrote its marker");
    assert_eq!(
        unkey_warnings(control),
        Vec::<&str>::new(),
        "control:\n{log}"
    );
    let warned = unkey_warnings(scene);
    assert_eq!(warned.len(), 1, "one WARN for the episode:\n{log}");
    assert!(warned[0].contains("tune ended"), "{}", warned[0]);
}

/// ⛔ THE LINE GOES WHEN THE SELF-HEAL'S UNKEY IS CONFIRMED. The radio takes the unkey at last:
/// the rig is believed unkeyed and the PTT line is clear on that same tick.
#[test]
fn the_line_clears_when_the_self_heal_unkeys() {
    let mut s = Scene::new(REFUSE);
    s.tune(true);
    s.run_to(300.0);
    s.tune(false);
    s.run_to(1_000.0);
    assert!(s.rig.keyed, "premise: the unkey is still owed");
    assert_eq!(s.line().as_deref(), Some(TUNE_LINE), "premise: said");
    s.unkey.store(ACCEPT, Ordering::SeqCst);
    let next = s.t;
    s.run_to(next);
    assert!(!s.rig.keyed, "the self-heal's unkey was not taken");
    assert_eq!(s.line(), None, "the line outlived the confirmed unkey");
    assert_eq!(s.kind(), serde_json::Value::Null);
}

/// ⛔ A RIGCTLD THAT ANSWERS NOTHING AFTER A RELEASE IS SAID ONCE. Every tick's unkey goes
/// unanswered; the operator gets one line and the log one WARN for the episode, not one a tick.
#[test]
fn a_silent_rigctld_after_a_release_is_said_once() {
    let Some(log) = diag_log("a_silent_rigctld_after_a_release_is_said_once", || {
        let mut s = Scene::new(ACCEPT);
        s.tune(true);
        s.run_to(300.0);
        assert!(s.engine.lock().unwrap().tuning(), "premise: tuning");
        s.unkey.store(SILENT, Ordering::SeqCst);
        s.tune(false);
        // Half-second ticks: each waits out the PTT deadline on the real clock.
        s.run_by(300.0 + OWED_SAID_AFTER_MS * 2.0, 500.0);
        assert!(s.unkeys() >= 3, "premise: the unkey went on being sent");
        assert!(s.rig.keyed, "the rig is no longer believed keyed");
        assert_eq!(s.line().as_deref(), Some(TUNE_LINE));
        assert_eq!(s.kind(), "unkeyUnconfirmed");
    }) else {
        return;
    };
    let warned = unkey_warnings(&log);
    assert_eq!(warned.len(), 1, "one WARN for the episode:\n{log}");
}

/// ⛔ ANY OTHER OVER'S UNKEY STILL OWED AFTER TWO SECONDS IS SAID, ONCE, AND CLEARED. A voice
/// message ends and its unkey is refused: nothing is said before the threshold (a radio a moment
/// slow to take the unkey is no alarm), one WARN and the PTT line after it, and the line goes once
/// the radio takes the unkey. The control: the same message whose unkey is taken says nothing.
#[test]
fn an_overs_unkey_owed_past_the_threshold_is_said_once_and_cleared() {
    let Some(log) = diag_log(
        "an_overs_unkey_owed_past_the_threshold_is_said_once_and_cleared",
        || {
            let voice = |s: &Scene| {
                s.engine
                    .lock()
                    .unwrap()
                    .send_voice(vec![0.05; 12_000])
                    .unwrap();
            };
            let mut s = Scene::new(ACCEPT);
            voice(&s);
            s.run_to(2_000.0 + OWED_SAID_AFTER_MS * 2.0);
            assert_eq!(
                s.backend.played.len(),
                12_000,
                "control: premise, the message"
            );
            assert!(!s.rig.keyed, "control: the unkey was taken");
            assert_eq!(s.line(), None, "control: a line for a confirmed unkey");
            tempo_core::applog::info("test", "the control is over");

            let mut s = Scene::new(REFUSE);
            voice(&s);
            // Until the over has ended and its unkey has been refused.
            let mut owed_at = None;
            while owed_at.is_none() && s.t < 5_000.0 {
                let next = s.t;
                s.run_to(next);
                if s.rig.keyed && s.state.tx_until_ms.is_none() {
                    owed_at = Some(s.t);
                }
            }
            let owed_at = owed_at.expect("premise: the over ended with its unkey refused");
            assert_eq!(s.backend.played.len(), 12_000, "premise: the message");
            s.run_to(owed_at + OWED_SAID_AFTER_MS - 200.0);
            assert_eq!(s.line(), None, "said before the threshold");
            s.run_to(owed_at + OWED_SAID_AFTER_MS + 200.0);
            assert_eq!(s.line().as_deref(), Some(OWED_LINE));
            assert_eq!(s.kind(), "unkeyUnconfirmed");
            s.run_to(owed_at + OWED_SAID_AFTER_MS * 3.0);
            assert_eq!(s.line().as_deref(), Some(OWED_LINE));
            s.unkey.store(ACCEPT, Ordering::SeqCst);
            let next = s.t;
            s.run_to(next);
            assert!(!s.rig.keyed, "the self-heal's unkey was not taken");
            assert_eq!(s.line(), None, "the line outlived the confirmed unkey");
        },
    ) else {
        return;
    };
    let (control, scene) = log.split_once(SPLIT).expect("the child wrote its marker");
    assert_eq!(
        unkey_warnings(control),
        Vec::<&str>::new(),
        "control:\n{log}"
    );
    let warned = unkey_warnings(scene);
    assert_eq!(warned.len(), 1, "one WARN for the episode:\n{log}");
    assert!(!warned[0].contains("tune ended"), "{}", warned[0]);
}
