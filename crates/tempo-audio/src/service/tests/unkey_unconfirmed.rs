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
pub(super) const ACCEPT: u8 = 0;
/// `RPRT -1`: the radio said no.
pub(super) const REFUSE: u8 = 1;
/// Nothing at all, to any line, while set: a rigctld held up (Hamlib retrying a radio that keeps
/// saying it is transmitting from another source).
const SILENT: u8 = 2;
/// `RPRT 0` to `T 0`, but only after a second: past the unkey's deadline, so a later exchange
/// (the next poll) reads it.
const LATE: u8 = 3;
/// [`REFUSE`], and `t` says the radio is keyed.
const REFUSE_KEYED: u8 = 4;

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
                    } else if l == "T 0" && mode == LATE {
                        std::thread::sleep(std::time::Duration::from_millis(1_000));
                        "RPRT 0\n".to_string()
                    } else if l == "t" && mode == REFUSE_KEYED {
                        "1\n".to_string()
                    } else if l == "T 0" && matches!(mode, REFUSE | REFUSE_KEYED) {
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
pub(super) struct Scene {
    pub(super) engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    backend: MockBackend,
    pub(super) rig: Rig,
    pub(super) unkey: Arc<AtomicU8>,
    pub(super) log: Arc<Mutex<Vec<String>>>,
    pub(super) t: f64,
}

impl Scene {
    pub(super) fn new(unkey: u8) -> Scene {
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
    pub(super) fn run_to(&mut self, until: f64) {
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

    pub(super) fn unkeys(&self) -> usize {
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

/// ⛔ THE REASON A WARN GIVES IS THE RADIO'S OWN ANSWER, NOT "NO ANSWER YET". On a link whose daemon
/// retries an unanswered unkey, the self-heal is spaced out, so the tick the episode is said on is
/// often one it skipped. The radio had refused the unkey, plainly, and the WARN said it had not
/// answered.
#[test]
fn the_owed_warn_gives_the_refusal_not_no_answer() {
    let Some(log) = diag_log("the_owed_warn_gives_the_refusal_not_no_answer", || {
        let mut s = Scene::new(REFUSE);
        s.rig.set_unkey_retried(true);
        s.engine
            .lock()
            .unwrap()
            .send_voice(vec![0.05; 12_000])
            .unwrap();
        s.run_to(6_000.0);
        assert!(s.rig.keyed, "premise: the unkey is still owed");
        assert_eq!(s.line().as_deref(), Some(OWED_LINE), "premise: said");
    }) else {
        return;
    };
    let warned = unkey_warnings(&log);
    assert_eq!(warned.len(), 1, "one WARN for the episode:\n{log}");
    assert!(
        !warned[0].contains("no answer yet"),
        "a refusal read as no answer: {}",
        warned[0]
    );
    assert!(warned[0].contains("RPRT -1"), "{}", warned[0]);
}

/// The radio loop serving one of two radios, each on its own rigctld: "Radio A" and "Radio B",
/// two different models. A switch is the operator's (`set_active_radio`), and the
/// rebuild reopens whichever radio the loop now wants, on that radio's rigctld.
pub(super) struct TwoRadios {
    pub(super) engine: Arc<Mutex<Engine>>,
    pub(super) state: RadioLoop,
    backend: MockBackend,
    rig: Rig,
    pub(super) a: Arc<AtomicU8>,
    a_log: Arc<Mutex<Vec<String>>>,
    b_log: Arc<Mutex<Vec<String>>>,
    pub(super) a_id: u32,
    pub(super) b_id: u32,
    a_addr: String,
    b_addr: String,
    /// Radio A's link opens with no CAT channel (its port gone).
    a_unreachable: bool,
    /// The radio the app's switch step last saw active ([`run_as_set`]).
    last_active: u32,
    pub(super) t: f64,
}

const MODEL_A: u32 = 2014;
const MODEL_B: u32 = 3073;

impl TwoRadios {
    /// On Radio A, whose `T 0` answers as `a` says; Radio B takes every unkey.
    pub(super) fn new(a: u8) -> TwoRadios {
        let a = Arc::new(AtomicU8::new(a));
        let (a_addr, a_log) = rigctld(Arc::clone(&a));
        let (b_addr, b_log) = rigctld(Arc::new(AtomicU8::new(ACCEPT)));
        let mut st = tempo_app::settings::Settings {
            mycall: "KD9TAW".into(),
            mygrid: "EN52".into(),
            ptt_method: "cat".into(),
            rig_model: MODEL_A,
            serial_port: "/dev/tempo-test-radio-a".into(),
            ..tempo_app::settings::Settings::default()
        };
        st.ensure_radio_profiles();
        let a_id = st.active_radio;
        st.radios[0].name = "Radio A".into();
        let b_id = st.add_radio_profile();
        {
            let b = st.radios.iter_mut().find(|p| p.id == b_id).unwrap();
            b.name = "Radio B".into();
            b.ptt_method = "cat".into();
            b.rig_model = MODEL_B;
            b.serial_port = "/dev/tempo-test-radio-b".into();
        }
        let engine = Arc::new(Mutex::new(Engine::with_settings(st)));
        {
            let mut e = engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode("phone", true);
            e.set_frequency(14.250, "20m", "USB");
        }
        let mut s = TwoRadios {
            engine,
            state: loop_state(),
            backend: MockBackend::new(),
            rig: Rig::vox(),
            a,
            a_log,
            b_log,
            a_id,
            b_id,
            a_addr,
            b_addr,
            a_unreachable: false,
            last_active: a_id,
            t: 100.0,
        };
        // The first tick opens Radio A.
        s.run_to(200.0);
        assert!(s.rig.has_control(), "premise: Radio A open");
        s
    }

    pub(super) fn run_to(&mut self, until: f64) {
        let (a, b) = (self.a_addr.clone(), self.b_addr.clone());
        let a_unreachable = self.a_unreachable;
        self.run_opening(until, move |t| {
            if t.rig_model == MODEL_A && a_unreachable {
                return Rig::with_control(None, crate::rig::PttMode::Cat);
            }
            Rig::rigctld(if t.rig_model == MODEL_A { &a } else { &b })
        });
    }

    /// Run the loop to `until`, a rebuild opening the link `open` gives for the transport (a link
    /// with no CAT channel reads as a failed open).
    fn run_opening(&mut self, until: f64, open: impl Fn(&Transport) -> Rig) {
        let (sinks, mut ra) = (no_sinks(), mock_reopen_audio());
        let mut rr = move |t: &Transport, _c: bool| {
            let rig = open(t);
            let probe = if rig.has_control() {
                CatProbe::status(Some(true), "reopened")
            } else {
                CatProbe::status(Some(false), "no port")
            };
            (rig, None, probe)
        };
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
            self.t += 20.0;
        }
    }

    /// Radio A's unkey refused: Tune on, and off with Radio A refusing.
    pub(super) fn owe_radio_a_an_unkey(&mut self) {
        self.engine.lock().unwrap().set_tune(true);
        let t = self.t + 300.0;
        self.run_to(t);
        assert!(self.engine.lock().unwrap().tuning(), "premise: tuning");
        self.a.store(REFUSE, Ordering::SeqCst);
        self.engine.lock().unwrap().set_tune(false);
        let t = self.t + 40.0;
        self.run_to(t);
        assert!(self.rig.keyed, "premise: Radio A's unkey is owed");
    }

    pub(super) fn switch_to(&mut self, id: u32) {
        self.engine.lock().unwrap().set_active_radio(id);
        let t = self.t + 200.0;
        self.run_to(t);
    }

    /// The transmitter alarms on screen, as the screen receives them.
    fn alarms(&self) -> Vec<serde_json::Value> {
        let snap = serde_json::to_value(self.engine.lock().unwrap().snapshot()).unwrap();
        snap["txAlarms"].as_array().cloned().unwrap_or_default()
    }

    /// The alarms about an unkey a radio left behind did not confirm.
    fn left_alarms(&self) -> Vec<serde_json::Value> {
        self.alarms()
            .into_iter()
            .filter(|a| a["words"] == "unkeyLeftUnconfirmed")
            .collect()
    }

    fn line(&self) -> Option<String> {
        self.engine.lock().unwrap().snapshot().radio.audio_error
    }

    /// Edit radio `id`'s profile, as the screen's profile save does.
    fn edit_profile(
        &self,
        id: u32,
        edit: impl FnOnce(&mut tempo_app::settings::RadioProfilePatch),
    ) {
        let mut e = self.engine.lock().unwrap();
        let p = e
            .settings()
            .radios
            .iter()
            .find(|p| p.id == id)
            .unwrap()
            .clone();
        let mut patch: tempo_app::settings::RadioProfilePatch =
            serde_json::from_value(serde_json::to_value(&p).unwrap()).expect("profile as a patch");
        edit(&mut patch);
        e.update_radio_profile(id, patch).unwrap();
    }
}

/// The link the app opens for a transport: its rigctld (Radio A's for [`MODEL_A`], Radio B's
/// otherwise), keying as the transport's PTT method says (`ptt_mode_for`), as `open_rig` does.
fn keying_as_set(a: &str, b: &str) -> impl Fn(&Transport) -> Rig {
    let (a, b) = (a.to_string(), b.to_string());
    move |t| {
        let addr = if t.rig_model == MODEL_A { &a } else { &b };
        Rig::with_control(Some(addr.clone()), ptt_mode_for(t))
    }
}

/// ⛔ A SWITCH TO ANOTHER RADIO WITH THE OLD ONE'S UNKEY UNCONFIRMED KEEPS THE WARNING, NAMING IT.
/// The new radio's confirmed unkey cleared the line and logged "the radio took the unkey": a false
/// all-clear, while the radio left behind may still be on the air.
/// Now the warning stays up, about that radio by its name, and the new radio's unkey neither clears
/// it nor is logged as that radio's. The control: the same switch after Radio A took its unkey
/// raises nothing.
#[test]
fn a_switch_away_from_an_unconfirmed_unkey_keeps_the_warning_naming_that_radio() {
    let Some(log) = diag_log(
        "a_switch_away_from_an_unconfirmed_unkey_keeps_the_warning_naming_that_radio",
        || {
            let mut s = TwoRadios::new(ACCEPT);
            s.engine.lock().unwrap().set_tune(true);
            s.run_to(500.0);
            s.engine.lock().unwrap().set_tune(false);
            s.run_to(700.0);
            assert!(!s.rig.keyed, "control: Radio A took its unkey");
            s.switch_to(s.b_id);
            assert!(s.left_alarms().is_empty(), "control: {:?}", s.alarms());
            assert_eq!(s.line(), None, "control");
            tempo_core::applog::info("test", "the control is over");

            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            s.switch_to(s.b_id);
            assert!(
                s.b_log.lock().unwrap().iter().any(|l| l == "T 0"),
                "premise: Radio B was sent the unkey"
            );
            assert!(!s.rig.keyed, "premise: Radio B took it");
            let left = s.left_alarms();
            assert_eq!(left.len(), 1, "no warning about Radio A: {:?}", s.alarms());
            assert_eq!(left[0]["radioId"], s.a_id);
            assert_eq!(left[0]["radioName"], "Radio A");
            // …and it stays, whatever Radio B does.
            let t = s.t + OWED_SAID_AFTER_MS * 2.0;
            s.run_to(t);
            assert_eq!(
                s.left_alarms().len(),
                1,
                "the warning went: {:?}",
                s.alarms()
            );
            assert_eq!(s.line(), None, "the old radio's line was left as Radio B's");
        },
    ) else {
        return;
    };
    let (control, scene) = log.split_once(SPLIT).expect("the child wrote its marker");
    assert!(
        !control.contains("before Nexus let go of the line"),
        "control:\n{log}"
    );
    let warned: Vec<_> = scene
        .lines()
        .filter(|l| l.contains("WARN") && l.contains("before Nexus let go of the line"))
        .collect();
    assert_eq!(warned.len(), 1, "one WARN for the switch:\n{log}");
    assert!(warned[0].contains("Radio A"), "{}", warned[0]);
    assert!(
        !scene.contains("took the unkey"),
        "Radio B's unkey was logged as Radio A's:\n{log}"
    );
}

/// ⛔ …AND SO DOES A SWITCH INSIDE THE TWO SECONDS. A voice over ends with Radio A refusing its
/// unkey, and the operator switches before the owed unkey would have been said: the warning about
/// Radio A comes at the switch.
#[test]
fn a_switch_inside_the_threshold_still_warns() {
    let mut s = TwoRadios::new(REFUSE);
    s.engine
        .lock()
        .unwrap()
        .send_voice(vec![0.05; 12_000])
        .unwrap();
    let mut owed_at = None;
    while owed_at.is_none() && s.t < 5_000.0 {
        let next = s.t;
        s.run_to(next);
        if s.rig.keyed && s.state.tx_until_ms.is_none() {
            owed_at = Some(s.t);
        }
    }
    assert!(
        owed_at.is_some(),
        "premise: the over ended with its unkey refused"
    );
    assert_eq!(s.line(), None, "premise: not said yet");
    s.switch_to(s.b_id);
    assert!(
        s.t - owed_at.unwrap() < OWED_SAID_AFTER_MS,
        "premise: inside it"
    );
    let left = s.left_alarms();
    assert_eq!(left.len(), 1, "no warning about Radio A: {:?}", s.alarms());
    assert_eq!(left[0]["radioName"], "Radio A");
}

/// ⛔ THE WARNING GOES WHEN THE OPERATOR SWITCHES BACK AND THAT RADIO TAKES THE UNKEY, AND NOT
/// BEFORE. Back on Radio A while it still refuses: the warning stays. Away and back again once it
/// takes the unkey: it goes, and the log says Radio A took it.
#[test]
fn the_warning_goes_when_that_radio_confirms_on_return() {
    let Some(log) = diag_log(
        "the_warning_goes_when_that_radio_confirms_on_return",
        || {
            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            s.switch_to(s.b_id);
            assert_eq!(s.left_alarms().len(), 1, "premise: warned");
            s.switch_to(s.a_id);
            assert_eq!(
                s.left_alarms().len(),
                1,
                "cleared while Radio A still refuses: {:?}",
                s.alarms()
            );
            s.switch_to(s.b_id);
            s.a.store(ACCEPT, Ordering::SeqCst);
            s.switch_to(s.a_id);
            assert!(!s.rig.keyed, "premise: Radio A took the unkey");
            assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());
        },
    ) else {
        return;
    };
    let took: Vec<_> = log
        .lines()
        .filter(|l| l.contains("took the unkey"))
        .collect();
    assert_eq!(took.len(), 1, "{log}");
    assert!(took[0].contains("Radio A"), "{}", took[0]);
}

/// ⛔ A RETURN THAT CANNOT REACH THAT RADIO CLEARS NOTHING. Back on Radio A with its port gone, the
/// link has no CAT channel and `ptt` answers Ok having sent nothing: no confirmation, so the
/// warning stays.
#[test]
fn a_return_with_no_link_to_that_radio_leaves_the_warning() {
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.switch_to(s.b_id);
    assert_eq!(s.left_alarms().len(), 1, "premise: warned");
    s.a.store(ACCEPT, Ordering::SeqCst);
    s.a_unreachable = true;
    s.switch_to(s.a_id);
    assert!(
        !s.rig.has_control(),
        "premise: Radio A's link has no CAT channel"
    );
    assert_eq!(
        s.left_alarms().len(),
        1,
        "cleared by an unkey that reached nothing"
    );
}

/// ⛔ THE OPERATOR'S DISMISSAL CLEARS IT, AND IT DOES NOT COME BACK ON ITS OWN.
#[test]
fn the_operator_dismisses_the_warning() {
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.switch_to(s.b_id);
    let left = s.left_alarms();
    assert_eq!(left.len(), 1, "premise: warned");
    let id = left[0]["id"].as_u64().unwrap();
    s.engine.lock().unwrap().dismiss_tx_alarm(id);
    let t = s.t + OWED_SAID_AFTER_MS * 2.0;
    s.run_to(t);
    assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());
}

/// ⛔ AN UNKEY THAT WENT OUT ON NO LINE CONFIRMS NOTHING: THE PTT METHOD CHANGED TO VOX WITH THE
/// UNKEY OWED. Radio A refuses its unkey and the operator, the natural thing to try, sets its PTT
/// method to VOX. The rebuild's unkey on a VOX link sends nothing and answers Ok, which took the
/// warning down and logged that the radio took the unkey: a false all-clear about a transmitter
/// that may still be on the air. The line that keyed it is the one being left, so the warning
/// becomes the alarm naming Radio A, and the log never says it took the unkey.
#[test]
fn a_ptt_method_changed_to_vox_with_an_owed_unkey_keeps_the_warning() {
    let Some(log) = diag_log(
        "a_ptt_method_changed_to_vox_with_an_owed_unkey_keeps_the_warning",
        || {
            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            assert!(s.line().is_some(), "premise: the Tune line is up");
            s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into());
            let t = s.t + 400.0;
            let open = keying_as_set(&s.a_addr, &s.b_addr);
            s.run_opening(t, open);
            assert_eq!(
                *s.rig.ptt_mode(),
                crate::rig::PttMode::Vox,
                "premise: rebuilt"
            );
            assert!(!s.rig.keyed, "premise: the VOX unkey answered Ok");
            let left = s.left_alarms();
            assert_eq!(left.len(), 1, "the warning went: {:?}", s.alarms());
            assert_eq!(left[0]["radioName"], "Radio A");
        },
    ) else {
        return;
    };
    assert!(
        !log.contains("took the unkey"),
        "the log says the radio took an unkey never sent:\n{log}"
    );
}

/// ⛔ …AND A RETURN TO THAT RADIO, NOW KEYED ANOTHER WAY, DOES NOT CLEAR ITS ALARM. Radio A left
/// owing its unkey, its PTT method set to VOX, the operator back on it with Radio A still refusing
/// `T 0`: the VOX unkey reached nothing, so the alarm stays.
#[test]
fn a_return_to_a_radio_keyed_another_way_keeps_its_alarm() {
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.switch_to(s.b_id);
    assert_eq!(s.left_alarms().len(), 1, "premise: warned");
    s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into());
    s.engine.lock().unwrap().set_active_radio(s.a_id);
    let t = s.t + 400.0;
    let open = keying_as_set(&s.a_addr, &s.b_addr);
    s.run_opening(t, open);
    assert_eq!(*s.rig.ptt_mode(), crate::rig::PttMode::Vox, "premise");
    assert!(s.rig.has_control(), "premise: Radio A's CAT link is up");
    assert_eq!(s.a.load(Ordering::SeqCst), REFUSE, "premise");
    assert_eq!(
        s.left_alarms().len(),
        1,
        "cleared by a VOX unkey that sent nothing: {:?}",
        s.alarms()
    );
}

/// ⛔ A SERIAL PTT LINE MOVED TO ANOTHER PORT LEAVES THE LINE THAT KEYED THE RADIO. Radio A keys by
/// RTS on one port, whose release fails; the operator moves PTT to another port, whose release goes
/// out. The radio was keyed on the first port, and nothing on the second says it stopped: the
/// warning becomes the alarm naming Radio A, and stays. The control: PTT back on the first port,
/// whose release now goes out, clears it.
#[cfg(feature = "serial")]
#[test]
fn a_serial_ptt_moved_to_another_port_keeps_the_alarm() {
    use crate::control_line::fake_ports;
    const PORT_X: &str = "/dev/tempo-test-ptt-x";
    const PORT_Y: &str = "/dev/tempo-test-ptt-y";
    fake_ports::install(PORT_X);
    fake_ports::install(PORT_Y);
    let mut s = TwoRadios::new(ACCEPT);
    s.edit_profile(s.a_id, |p| {
        p.ptt_method = "rts".into();
        p.ptt_serial_port = PORT_X.into();
    });
    let open = keying_as_set(&s.a_addr, &s.b_addr);
    let t = s.t + 200.0;
    s.run_opening(t, &open);
    assert!(
        matches!(s.rig.ptt_mode(), crate::rig::PttMode::Serial { port, .. } if port == PORT_X),
        "premise: keyed by RTS on X: {:?}",
        s.rig.ptt_mode()
    );
    s.engine.lock().unwrap().set_tune(true);
    let t = s.t + 300.0;
    s.run_opening(t, &open);
    assert!(fake_ports::state(PORT_X).rts, "premise: keyed on X");
    fake_ports::fail_writes(PORT_X, true);
    s.engine.lock().unwrap().set_tune(false);
    let t = s.t + 100.0;
    s.run_opening(t, &open);
    assert!(s.rig.keyed, "premise: the release on X failed");
    assert!(s.line().is_some(), "premise: said");

    s.edit_profile(s.a_id, |p| p.ptt_serial_port = PORT_Y.into());
    let t = s.t + 400.0;
    s.run_opening(t, &open);
    assert!(
        matches!(s.rig.ptt_mode(), crate::rig::PttMode::Serial { port, .. } if port == PORT_Y),
        "premise: rebuilt onto Y"
    );
    assert!(!s.rig.keyed, "premise: the release on Y went out");
    assert!(fake_ports::state(PORT_X).rts, "premise: X is still keyed");
    let left = s.left_alarms();
    assert_eq!(left.len(), 1, "the warning went: {:?}", s.alarms());
    assert_eq!(left[0]["radioName"], "Radio A");

    // The control: back on X, whose release goes out now.
    fake_ports::fail_writes(PORT_X, false);
    s.edit_profile(s.a_id, |p| p.ptt_serial_port = PORT_X.into());
    let t = s.t + 400.0;
    s.run_opening(t, &open);
    assert!(!fake_ports::state(PORT_X).rts, "control: X released");
    assert!(
        s.left_alarms().is_empty(),
        "control: the release on X itself did not clear it: {:?}",
        s.alarms()
    );
}

/// ⛔ A HELD SWITCH NAMES THE RADIO BEING LEFT (operator decision: stay up, naming it). In the app
/// the handoff runs before every step, and it holds a switch while the radio being left is still
/// keyed: the screen already shows the new radio, Nexus stays on the old one and keeps sending its
/// unkey. The warning named no radio. Now, while the switch is held, it names the radio being left
/// by its profile name, and the new radio is not touched; once that radio confirms, the switch
/// lands, the warning goes, and no alarm is left behind.
#[test]
fn a_held_switch_names_the_radio_being_left() {
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![]));
    let pending = std::sync::atomic::AtomicBool::new(false);
    let mut last_active = s.a_id;
    s.engine.lock().unwrap().set_active_radio(s.b_id);
    // As `run` does: the handoff, then the step, each tick.
    let tick = |s: &mut TwoRadios, last_active: &mut u32| {
        handoff_if_switched(
            &s.engine,
            &pool,
            &mut s.rig,
            &mut s.backend,
            &mut s.state,
            last_active,
            &pending,
        );
        let t = s.t;
        s.run_to(t);
    };
    let end = s.t + 3_000.0;
    while s.t <= end {
        tick(&mut s, &mut last_active);
    }
    assert!(s.state.handoff_deferred, "premise: the switch is held");
    assert_eq!(last_active, s.a_id, "premise");
    let b_unkeys = || {
        s.b_log
            .lock()
            .unwrap()
            .iter()
            .filter(|l| *l == "T 0")
            .count()
    };
    assert_eq!(b_unkeys(), 0, "Radio B was reached while held");
    let line = s.line().unwrap_or_default();
    assert!(
        line.contains("Radio A"),
        "the warning does not name the radio being left: {line:?}"
    );
    assert!(line.contains("confirm"), "{line:?}");
    assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());

    s.a.store(ACCEPT, Ordering::SeqCst);
    let end = s.t + 1_500.0;
    while s.t <= end {
        tick(&mut s, &mut last_active);
    }
    assert_eq!(last_active, s.b_id, "the switch did not land");
    // (The new radio's own lines, its sound card reopening, are not this warning.)
    let line = s.line().unwrap_or_default();
    assert!(
        !line.contains("confirm"),
        "the warning stayed after Radio A confirmed: {line:?}"
    );
    assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());
}

/// ⛔ A MODEL CHANGE ON THE SAME RADIO PROFILE FOLLOWS ITS NEW LINK. Radio A's unkey owed and said,
/// the operator picks another rig model for it (what one tries when a radio will not unkey). It is
/// the same radio, on the same CAT line: when the new link confirms the unkey the warning goes and
/// the log says the radio took it; when the new link does not, the warning stays, saying the radio
/// has not confirmed, never that Nexus let go of the line that keyed it, and no alarm about a
/// radio left is raised. (The operator's decision: a model or CAT port change of the same radio profile is the
/// same radio, and the warning clears when its new link confirms the unkey.)
#[test]
fn a_model_change_on_the_same_radio_follows_its_new_link() {
    let Some(log) = diag_log(
        "a_model_change_on_the_same_radio_follows_its_new_link",
        || {
            // The new link does not confirm: the warning stays, worded as before.
            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            s.edit_profile(s.a_id, |p| p.rig_model = MODEL_B);
            let a = s.a_addr.clone();
            let t = s.t + OWED_SAID_AFTER_MS * 1.5;
            s.run_opening(t, move |_| Rig::rigctld(&a));
            assert_eq!(s.state.applied.rig_model, MODEL_B, "premise: rebuilt");
            assert!(s.rig.keyed, "premise: still refused");
            let line = s.line().unwrap_or_default();
            assert!(line.contains("confirm"), "the warning went: {line:?}");
            assert!(!line.contains("let go of the line"), "{line:?}");
            assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());
            tempo_core::applog::info("test", "the control is over");

            // The new link confirms: the warning goes.
            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            s.edit_profile(s.a_id, |p| p.rig_model = MODEL_B);
            let t = s.t + 400.0;
            s.run_to(t);
            assert_eq!(s.state.applied.rig_model, MODEL_B, "premise: rebuilt");
            assert!(!s.rig.keyed, "premise: the new link took the unkey");
            assert_eq!(s.line(), None, "the warning stayed");
            assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());
        },
    ) else {
        return;
    };
    let (control, scene) = log.split_once(SPLIT).expect("the child wrote its marker");
    assert!(!control.contains("took the unkey"), "{log}");
    assert!(scene.contains("took the unkey"), "{log}");
    assert!(!log.contains("before Nexus let go of the line"), "{log}");
}

/// ⛔ AN UNKEY THE RADIO CONFIRMS LATE TAKES THE WARNING DOWN. On a link whose daemon retries an
/// unanswered unkey (the self-heal is spaced out there), the radio's `RPRT 0` to the Tune's `T 0`
/// comes after the deadline and is read by the next poll, which clears the keyed belief. The radio
/// took the unkey on the line that keys it: the warning goes and the log says so. It used to stay
/// up for good, as nothing else is ever sent once the radio is believed unkeyed.
#[test]
fn a_late_confirmed_unkey_read_by_a_poll_takes_the_warning_down() {
    let Some(log) = diag_log(
        "a_late_confirmed_unkey_read_by_a_poll_takes_the_warning_down",
        || {
            let mut s = Scene::new(ACCEPT);
            s.rig.set_unkey_retried(true);
            s.tune(true);
            s.run_to(400.0);
            s.unkey.store(LATE, Ordering::SeqCst);
            s.tune(false);
            let t = s.t + 40.0;
            s.run_to(t);
            assert!(s.rig.keyed, "premise: the answer missed the deadline");
            assert_eq!(s.line().as_deref(), Some(TUNE_LINE), "premise: said");
            s.unkey.store(ACCEPT, Ordering::SeqCst);
            for _ in 0..40 {
                std::thread::sleep(std::time::Duration::from_millis(100));
                let t = s.t + 100.0;
                s.run_by(t, 100.0);
            }
            assert_eq!(
                s.unkeys(),
                1,
                "premise: the late answer, not a retry, settled it"
            );
            assert!(!s.rig.keyed, "premise: the radio's late RPRT 0 was read");
            assert!(s.rig.last_release_confirmed());
            assert_eq!(
                s.line(),
                None,
                "the warning stayed after the radio confirmed"
            );
            assert_eq!(s.kind(), serde_json::Value::Null);
        },
    ) else {
        return;
    };
    assert!(log.contains("the radio took the unkey"), "{log}");
}

/// ⛔ AN UNKEY THE OLD LINK CONFIRMS AS NEXUS LETS GO OF IT ENDS THE WARNING, WHATEVER THE NEW LINK
/// IS. Radio A refused its unkey and it was said; the radio now takes it, and the operator's PTT
/// method change to VOX is rebuilt on the same tick, so the last unkey through the still-live CAT
/// link is the one the radio confirms. Nothing is left owed (no alarm), and the warning goes: the
/// new VOX link could never confirm anything, so the warning used to stay up for good.
#[test]
fn an_unkey_confirmed_by_the_old_link_at_a_rebuild_ends_the_warning() {
    let Some(log) = diag_log(
        "an_unkey_confirmed_by_the_old_link_at_a_rebuild_ends_the_warning",
        || {
            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            let t = s.t + OWED_SAID_AFTER_MS * 1.25;
            s.run_to(t);
            assert!(s.line().is_some(), "premise: said");
            s.a.store(ACCEPT, Ordering::SeqCst);
            s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into());
            let open = keying_as_set(&s.a_addr, &s.b_addr);
            let t = s.t + 3_000.0;
            s.run_opening(t, open);
            assert_eq!(
                *s.rig.ptt_mode(),
                crate::rig::PttMode::Vox,
                "premise: rebuilt"
            );
            assert!(
                s.left_alarms().is_empty(),
                "premise: not left: {:?}",
                s.alarms()
            );
            assert_eq!(s.line(), None, "the warning stayed after Radio A confirmed");
        },
    ) else {
        return;
    };
    assert!(log.contains("took the unkey"), "{log}");
}

/// ⛔ A RADIO LEFT OWING ITS UNKEY ON TWO LINES KEEPS ITS ALARM UNTIL BOTH CONFIRM. The loop keeps
/// every line a radio was left keyed on, but the screen has one alarm per radio: the radio's return
/// to one of its lines, confirmed there, took that one alarm down while the other line was still
/// keyed (a false all-clear about a transmitter that may still be on the air). Radio A is keyed by
/// RTS on X, whose release fails, then moved to Y; keyed by RTS on Y, whose release fails too, then
/// moved to VOX. Back on X, whose release goes out: the alarm stays, as Y is still keyed. Back on
/// Y, whose release goes out now: the alarm goes.
#[cfg(feature = "serial")]
#[test]
fn a_radio_left_on_two_lines_keeps_its_alarm_until_both_confirm() {
    use crate::control_line::fake_ports;
    const PORT_X: &str = "/dev/tempo-test-unkey-two-lines-x";
    const PORT_Y: &str = "/dev/tempo-test-unkey-two-lines-y";
    fake_ports::install(PORT_X);
    fake_ports::install(PORT_Y);
    let mut s = TwoRadios::new(ACCEPT);
    let open = keying_as_set(&s.a_addr, &s.b_addr);
    // Keyed by RTS on X; the release on X fails.
    s.edit_profile(s.a_id, |p| {
        p.ptt_method = "rts".into();
        p.ptt_serial_port = PORT_X.into();
    });
    let t = s.t + 200.0;
    s.run_opening(t, &open);
    s.engine.lock().unwrap().set_tune(true);
    let t = s.t + 300.0;
    s.run_opening(t, &open);
    assert!(fake_ports::state(PORT_X).rts, "premise: keyed on X");
    fake_ports::fail_writes(PORT_X, true);
    s.engine.lock().unwrap().set_tune(false);
    let t = s.t + 100.0;
    s.run_opening(t, &open);
    assert!(s.rig.keyed, "premise: the release on X failed");
    // Moved to Y: X is left keyed.
    s.edit_profile(s.a_id, |p| p.ptt_serial_port = PORT_Y.into());
    let t = s.t + 400.0;
    s.run_opening(t, &open);
    assert_eq!(s.left_alarms().len(), 1, "premise: X left");
    // Keyed on Y; the release on Y fails.
    s.engine.lock().unwrap().set_tune(true);
    let t = s.t + 300.0;
    s.run_opening(t, &open);
    assert!(fake_ports::state(PORT_Y).rts, "premise: keyed on Y");
    fake_ports::fail_writes(PORT_Y, true);
    s.engine.lock().unwrap().set_tune(false);
    let t = s.t + 100.0;
    s.run_opening(t, &open);
    assert!(s.rig.keyed, "premise: the release on Y failed");
    // Moved to VOX: Y is left keyed too, and the screen still has one alarm about Radio A.
    s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into());
    let t = s.t + 400.0;
    s.run_opening(t, &open);
    assert_eq!(*s.rig.ptt_mode(), crate::rig::PttMode::Vox, "premise");
    assert_eq!(s.left_alarms().len(), 1, "premise: one alarm about A");
    assert_eq!(s.state.unkey_left.len(), 2, "premise: two lines left");
    // Back on X, whose release goes out now. Y is still keyed: the alarm stays.
    fake_ports::fail_writes(PORT_X, false);
    s.edit_profile(s.a_id, |p| {
        p.ptt_method = "rts".into();
        p.ptt_serial_port = PORT_X.into();
    });
    let t = s.t + 400.0;
    s.run_opening(t, &open);
    assert!(!fake_ports::state(PORT_X).rts, "premise: X released");
    assert!(fake_ports::state(PORT_Y).rts, "premise: Y is still keyed");
    assert_eq!(
        s.left_alarms().len(),
        1,
        "the alarm went while Radio A on Y never confirmed: {:?}",
        s.alarms()
    );
    // Back on Y, whose release goes out now: both lines confirmed, the alarm goes.
    fake_ports::fail_writes(PORT_Y, false);
    s.edit_profile(s.a_id, |p| p.ptt_serial_port = PORT_Y.into());
    let t = s.t + 400.0;
    s.run_opening(t, &open);
    assert!(!fake_ports::state(PORT_Y).rts, "premise: Y released");
    assert!(s.state.unkey_left.is_empty(), "{:?}", s.state.unkey_left);
    assert!(
        s.left_alarms().is_empty(),
        "the alarm stayed after both lines confirmed: {:?}",
        s.alarms()
    );
}

/// The switch from Radio A, its unkey owed, to Radio B, with Radio B live in the monitor pool (the
/// steady state with both radios configured), so the switch ADOPTS Radio B's connection rather
/// than rebuilding. `b_ptt` is Radio B's PTT method. The switch is held while Radio A owes the
/// unkey; Radio A then takes it, and the switch lands.
fn switch_adopting_radio_b_after_radio_a_confirms(b_ptt: &str) -> TwoRadios {
    let mut s = TwoRadios::new(ACCEPT);
    s.edit_profile(s.b_id, |p| p.ptt_method = b_ptt.into());
    s.owe_radio_a_an_unkey();
    s.engine.lock().unwrap().set_active_radio(s.b_id);
    let want_b = {
        let e = s.engine.lock().unwrap();
        Transport::from_station(e.settings(), e.cat_share_port())
    };
    let b_conn = MonitorConn {
        id: s.b_id,
        transport: want_b,
        rig: Rig::rigctld(&s.b_addr),
        rigctld_proc: None,
        last_poll: 0.0,
        ticks: 0,
        smeter_supported: None,
        freq_misses: 0,
        open_failures: 0,
        retry_after_ms: 0.0,
    };
    let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![b_conn]));
    let pending = std::sync::atomic::AtomicBool::new(false);
    let mut last_active = s.a_id;
    let run = |s: &mut TwoRadios, last_active: &mut u32, ms: f64| {
        let end = s.t + ms;
        while s.t <= end {
            handoff_if_switched(
                &s.engine,
                &pool,
                &mut s.rig,
                &mut s.backend,
                &mut s.state,
                last_active,
                &pending,
            );
            let t = s.t;
            s.run_to(t);
        }
    };
    run(&mut s, &mut last_active, 3_000.0);
    assert!(s.state.handoff_deferred, "premise: the switch is held");
    assert!(s.state.unkey_owed_said, "premise: said");
    let held = s.line().unwrap_or_default();
    assert!(held.contains("Radio A"), "premise: named {held:?}");
    s.a.store(ACCEPT, Ordering::SeqCst);
    run(&mut s, &mut last_active, 3_000.0);
    assert_eq!(last_active, s.b_id, "premise: Radio B adopted");
    assert_eq!(s.state.remote_radio_id, Some(s.b_id), "premise: adopted");
    s
}

/// ⛔ A SWITCH THAT ADOPTS THE NEXT RADIO DOES NOT CARRY THE OLD RADIO'S EPISODE ONTO IT. The held
/// switch lands on the tick Radio A takes the unkey, before the watch that ends the episode on a
/// confirmed unkey has seen it; the episode used to ride onto Radio B. Keyed by VOX, Radio B's
/// unkey confirms nothing, so it stood for good: Radio A's "took the unkey" never logged, and the
/// next unconfirmed unkey on Radio B said at once instead of after the threshold. Keyed by CAT,
/// Radio B's own unkey ended it, logged as if Radio B had taken Radio A's unkey. Now the switch
/// ends it as Radio A's, both ways.
#[test]
fn a_switch_that_adopts_the_next_radio_ends_the_old_radios_episode() {
    let Some(log) = diag_log(
        "a_switch_that_adopts_the_next_radio_ends_the_old_radios_episode",
        || {
            for b_ptt in ["vox", "cat"] {
                let s = switch_adopting_radio_b_after_radio_a_confirms(b_ptt);
                assert_eq!(
                    s.state.unkey_owed_since, None,
                    "B on {b_ptt}: Radio A's episode rode onto Radio B"
                );
                assert!(!s.state.unkey_owed_said, "B on {b_ptt}");
                let line = s.line().unwrap_or_default();
                assert!(!line.contains("confirm"), "B on {b_ptt}: {line:?}");
                assert!(s.left_alarms().is_empty(), "B on {b_ptt}: {:?}", s.alarms());
                assert!(s.state.unkey_left.is_empty(), "B on {b_ptt}");
                tempo_core::applog::info("test", "the control is over");
            }
        },
    ) else {
        return;
    };
    let scenes: Vec<&str> = log.split(SPLIT).collect();
    for scene in &scenes[..2] {
        assert!(
            scene.contains("Radio A took the unkey as Nexus let go"),
            "Radio A's unkey was not logged as Radio A's: {log}"
        );
        assert!(!scene.contains("the radio took the unkey"), "{log}");
    }
}

/// ⛔ …AND AN EPISODE THE RADIO BEING LEFT NEVER CONFIRMED BECOMES ITS ALARM, NEVER AN ALL-CLEAR. A
/// switch lets go only of a radio not believed keyed, so an episode still open then ended on a
/// release that went out on no line (VOX, no CAT channel) and confirmed nothing: Nexus can no
/// longer send that radio anything, as for a radio left owing its unkey at a rebuild. No scene
/// reaches this today (such a release never fails, so it never opens an episode); the state is set
/// by hand.
#[test]
fn a_switch_that_adopts_the_next_radio_leaves_an_unconfirmed_episode_as_an_alarm() {
    let mut s = TwoRadios::new(ACCEPT);
    s.rig.set_ptt_mode(crate::rig::PttMode::Vox);
    s.rig.ptt(false).unwrap();
    assert!(!s.rig.keyed && !s.rig.last_release_confirmed(), "premise");
    s.state.unkey_owed_since = Some(s.t);
    s.state.unkey_owed_said = true;
    s.engine.lock().unwrap().set_active_radio(s.b_id);
    let want_b = {
        let e = s.engine.lock().unwrap();
        Transport::from_station(e.settings(), e.cat_share_port())
    };
    let b_conn = MonitorConn {
        id: s.b_id,
        transport: want_b,
        rig: Rig::rigctld(&s.b_addr),
        rigctld_proc: None,
        last_poll: 0.0,
        ticks: 0,
        smeter_supported: None,
        freq_misses: 0,
        open_failures: 0,
        retry_after_ms: 0.0,
    };
    let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![b_conn]));
    let mut last_active = s.a_id;
    handoff_if_switched(
        &s.engine,
        &pool,
        &mut s.rig,
        &mut s.backend,
        &mut s.state,
        &mut last_active,
        &std::sync::atomic::AtomicBool::new(false),
    );
    assert_eq!(last_active, s.b_id, "premise: Radio B adopted");
    assert_eq!(
        s.state.unkey_owed_since, None,
        "the episode rode onto Radio B"
    );
    let left = s.left_alarms();
    assert_eq!(left.len(), 1, "no alarm about Radio A: {:?}", s.alarms());
    assert_eq!(left[0]["radioId"], s.a_id, "{left:?}");
    assert_eq!(s.state.unkey_left, [(s.a_id, None)]);
}

/// Radio B live in the monitor pool, for a switch to ADOPT its connection rather than rebuild.
fn radio_b_pooled(s: &TwoRadios) -> MonitorPool {
    let want_b = {
        let e = s.engine.lock().unwrap();
        Transport::from_station(e.settings(), e.cat_share_port())
    };
    let b_conn = MonitorConn {
        id: s.b_id,
        transport: want_b,
        rig: Rig::rigctld(&s.b_addr),
        rigctld_proc: None,
        last_poll: 0.0,
        ticks: 0,
        smeter_supported: None,
        freq_misses: 0,
        open_failures: 0,
        retry_after_ms: 0.0,
    };
    Arc::new(MonitorConnections::new(vec![b_conn]))
}

/// Radio A owes a refused unkey, said, and the operator starts Test CAT: the hold has taken the
/// port, and the link in its place is a stand-in with no CAT channel, believed unkeyed.
fn hold_test_cat_with_radio_a_unconfirmed(s: &mut TwoRadios) {
    s.owe_radio_a_an_unkey();
    assert!(
        s.line().is_some_and(|l| l.contains("confirm")),
        "premise: said {:?}",
        s.line()
    );
    s.engine.lock().unwrap().hold_cat_port();
    let t = s.t + 200.0;
    s.run_to(t);
    assert!(
        s.engine.lock().unwrap().cat_port_released(),
        "premise: hold acked"
    );
    assert!(!s.rig.has_control(), "premise: the stand-in link");
    assert!(
        s.state.unkey_owed_since.is_some(),
        "premise: episode open in the hold"
    );
}

/// ⛔ AN UNKEY EPISODE ENDS ONLY ON ITS OWN RADIO'S CONFIRMATION, ON ITS OWN LINE. Test CAT's hold
/// swaps the link for a stand-in that has no line and believes nothing keyed. A switch to Radio B
/// made during the hold (the rebuild way) used to carry Radio A's episode onto Radio B, whose own
/// confirmed unkey then ended it: the line went and the log said "the radio took the unkey", about
/// a radio that never confirmed. Now the switch leaves it as Radio A's alarm, on the line that
/// keyed Radio A, Radio B's answer does not touch it, and it goes when Radio A, back on that line,
/// confirms.
#[test]
fn a_switch_during_a_test_cat_hold_keeps_the_left_radios_alarm_until_it_confirms() {
    let Some(log) = diag_log(
        "a_switch_during_a_test_cat_hold_keeps_the_left_radios_alarm_until_it_confirms",
        || {
            let mut s = TwoRadios::new(ACCEPT);
            hold_test_cat_with_radio_a_unconfirmed(&mut s);
            s.switch_to(s.b_id);
            s.engine.lock().unwrap().release_cat_port();
            let t = s.t + 600.0;
            s.run_to(t);
            assert_eq!(s.state.remote_radio_id, Some(s.b_id), "premise: on Radio B");
            assert!(
                s.b_log.lock().unwrap().iter().any(|l| l == "T 0"),
                "premise: Radio B was sent the unkey"
            );
            assert!(s.rig.last_release_confirmed(), "premise: Radio B confirmed");
            let t = s.t + OWED_SAID_AFTER_MS * 2.0;
            s.run_to(t);
            let left = s.left_alarms();
            assert_eq!(
                left.len(),
                1,
                "FALSE ALL-CLEAR: Radio A never confirmed: line {:?}, {:?}",
                s.line(),
                s.alarms()
            );
            assert_eq!(left[0]["radioId"], s.a_id, "{left:?}");
            assert_eq!(
                s.state.unkey_left,
                [(s.a_id, Some(crate::rig::ReleasePath::Cat))],
                "the line that keyed Radio A"
            );
            assert_eq!(s.state.unkey_owed_since, None, "carried onto Radio B");
            tempo_core::applog::info("test", "the control is over");

            // Radio A, back on its CAT line, confirms: its alarm goes.
            s.a.store(ACCEPT, Ordering::SeqCst);
            s.switch_to(s.a_id);
            let t = s.t + 400.0;
            s.run_to(t);
            assert_eq!(
                s.state.remote_radio_id,
                Some(s.a_id),
                "premise: back on Radio A"
            );
            assert!(
                s.left_alarms().is_empty(),
                "Radio A confirmed on its line: {:?}",
                s.alarms()
            );
            assert!(s.state.unkey_left.is_empty());
        },
    ) else {
        return;
    };
    let scenes: Vec<&str> = log.split(SPLIT).collect();
    assert!(
        !scenes[0].contains("took the unkey"),
        "Radio B's answer was logged as Radio A's:\n{log}"
    );
    assert!(
        scenes[0].contains("Radio A did not confirm the unkey"),
        "Radio A's alarm was not said:\n{log}"
    );
}

/// The control: the same hold with no switch, Radio A still refusing once the hold ends, keeps
/// the warning.
#[test]
fn a_test_cat_hold_on_the_same_radio_still_refusing_keeps_the_warning() {
    let mut s = TwoRadios::new(ACCEPT);
    hold_test_cat_with_radio_a_unconfirmed(&mut s);
    s.engine.lock().unwrap().release_cat_port();
    let t = s.t + 600.0 + OWED_SAID_AFTER_MS * 2.0;
    s.run_to(t);
    assert_eq!(s.state.remote_radio_id, Some(s.a_id), "premise: on Radio A");
    assert!(s.rig.has_control(), "premise: Radio A's link rebuilt");
    assert!(
        s.line().is_some_and(|l| l.contains("confirm")),
        "Radio A still refusing went quiet: {:?}",
        s.line()
    );
    assert!(
        s.left_alarms().is_empty(),
        "the same radio on the same line is not left: {:?}",
        s.alarms()
    );
    assert!(s.state.unkey_owed_since.is_some(), "the episode stands");
}

/// ⛔ A SWITCH THAT ADOPTS THE NEXT RADIO DURING THE HOLD LEAVES THE ALARM ON THE LINE THAT KEYED
/// THE RADIO LEFT. The stand-in has no line, and the alarm was recorded against it: Radio A, back
/// and confirming on its CAT line, never matched it, so only the operator's ✕ could end it. Now it
/// records Radio A's CAT line, and goes when Radio A confirms there.
#[test]
fn an_adoption_during_a_test_cat_hold_clears_when_the_left_radio_confirms_on_its_line() {
    let mut s = TwoRadios::new(ACCEPT);
    hold_test_cat_with_radio_a_unconfirmed(&mut s);
    s.engine.lock().unwrap().set_active_radio(s.b_id);
    let pool = radio_b_pooled(&s);
    let mut last_active = s.a_id;
    handoff_if_switched(
        &s.engine,
        &pool,
        &mut s.rig,
        &mut s.backend,
        &mut s.state,
        &mut last_active,
        &std::sync::atomic::AtomicBool::new(false),
    );
    assert_eq!(last_active, s.b_id, "premise: adopted");
    let left = s.left_alarms();
    assert_eq!(left.len(), 1, "no alarm about Radio A: {:?}", s.alarms());
    assert_eq!(left[0]["radioId"], s.a_id, "{left:?}");
    assert_eq!(
        s.state.unkey_left,
        [(s.a_id, Some(crate::rig::ReleasePath::Cat))],
        "the line that keyed Radio A"
    );
    // In the app the handoff runs before every step.
    let run = |s: &mut TwoRadios, last_active: &mut u32, ms: f64| {
        let end = s.t + ms;
        while s.t <= end {
            handoff_if_switched(
                &s.engine,
                &pool,
                &mut s.rig,
                &mut s.backend,
                &mut s.state,
                last_active,
                &std::sync::atomic::AtomicBool::new(false),
            );
            let t = s.t;
            s.run_to(t);
        }
    };
    s.engine.lock().unwrap().release_cat_port();
    run(&mut s, &mut last_active, 400.0);
    assert_eq!(
        s.left_alarms().len(),
        1,
        "Radio B's link cleared it: {:?}",
        s.alarms()
    );
    s.a.store(ACCEPT, Ordering::SeqCst);
    s.engine.lock().unwrap().set_active_radio(s.a_id);
    run(&mut s, &mut last_active, 800.0);
    assert_eq!(
        s.state.remote_radio_id,
        Some(s.a_id),
        "premise: back on Radio A"
    );
    assert!(
        s.rig.last_release_confirmed(),
        "premise: Radio A confirmed on CAT"
    );
    assert!(
        s.left_alarms().is_empty(),
        "STALE ALARM: Radio A confirmed on its CAT line: {:?}",
        s.alarms()
    );
    assert!(s.state.unkey_left.is_empty());
}

/// ⛔ A PTT METHOD CHANGED DURING THE HOLD IS ANOTHER LINE. Radio A, keyed by CAT, owes its unkey;
/// during Test CAT's hold the operator moves its PTT to RTS on a port whose release goes out. The
/// new line's confirmation says nothing about the CAT line that keyed the radio: the warning
/// becomes Radio A's alarm on its CAT line, and stays.
#[cfg(feature = "serial")]
#[test]
fn a_ptt_method_changed_during_a_test_cat_hold_keeps_the_alarm() {
    use crate::control_line::fake_ports;
    const PORT: &str = "/dev/tempo-test-ptt-hold";
    fake_ports::install(PORT);
    let mut s = TwoRadios::new(ACCEPT);
    hold_test_cat_with_radio_a_unconfirmed(&mut s);
    s.edit_profile(s.a_id, |p| {
        p.ptt_method = "rts".into();
        p.ptt_serial_port = PORT.into();
    });
    s.engine.lock().unwrap().release_cat_port();
    let open = keying_as_set(&s.a_addr, &s.b_addr);
    let t = s.t + 600.0 + OWED_SAID_AFTER_MS * 2.0;
    s.run_opening(t, &open);
    assert!(
        matches!(s.rig.ptt_mode(), crate::rig::PttMode::Serial { port, .. } if port == PORT),
        "premise: keyed by RTS now: {:?}",
        s.rig.ptt_mode()
    );
    assert!(
        s.rig.last_release_confirmed(),
        "premise: the new line confirmed"
    );
    let left = s.left_alarms();
    assert_eq!(
        left.len(),
        1,
        "FALSE ALL-CLEAR: the CAT line that keyed Radio A never confirmed: line {:?}, {:?}",
        s.line(),
        s.alarms()
    );
    assert_eq!(left[0]["radioId"], s.a_id, "{left:?}");
    assert_eq!(
        s.state.unkey_left,
        [(s.a_id, Some(crate::rig::ReleasePath::Cat))]
    );
}

/// ⛔ THE WATCH ENDS AN EPISODE ONLY ON ITS OWN LINE. A link changed under the loop without a
/// rebuild (here Radio A's keying moved to RTS on a port whose release goes out; Test CAT's
/// stand-in is the shipped case) confirms a release on another line: that says nothing about the
/// CAT line that keyed the radio, and the warning stays. The control: a release confirmed on the
/// CAT line itself ends it.
#[cfg(feature = "serial")]
#[test]
fn a_confirmation_on_another_line_of_the_same_link_does_not_end_the_episode() {
    use crate::control_line::fake_ports;
    const PORT: &str = "/dev/tempo-test-ptt-swapped";
    fake_ports::install(PORT);
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.rig.set_ptt_mode(crate::rig::PttMode::Serial {
        port: PORT.into(),
        line: crate::rig::SerialLine::Rts,
    });
    s.rig.ptt(false).unwrap();
    assert!(
        !s.rig.keyed && s.rig.last_release_confirmed(),
        "premise: confirmed on the serial line"
    );
    let t = s.t + OWED_SAID_AFTER_MS * 2.0;
    s.run_to(t);
    assert!(
        s.line().is_some_and(|l| l.contains("confirm")),
        "FALSE ALL-CLEAR: the CAT line that keyed Radio A never confirmed: {:?}",
        s.line()
    );
    assert!(s.state.unkey_owed_since.is_some(), "the episode ended");
    assert_eq!(
        update_reads(&s.engine),
        (true, true),
        "a self-update waits for Radio A too"
    );

    // The control: Radio A takes the unkey on its CAT line.
    s.rig.set_ptt_mode(crate::rig::PttMode::Cat);
    s.a.store(ACCEPT, Ordering::SeqCst);
    s.rig.ptt(false).unwrap();
    assert!(s.rig.last_release_confirmed(), "premise: confirmed on CAT");
    let t = s.t + 200.0;
    s.run_to(t);
    assert_eq!(s.line(), None, "control: Radio A confirmed on its line");
    assert_eq!(s.state.unkey_owed_since, None);
    assert_eq!(update_reads(&s.engine), (true, false), "control");
}

// ── What a self-update waits on: the engine's word that an unkey is owed (`Engine::unkey_owed`) ──

/// The update's reads of the engine: (nothing on the air by any word of an over's, an unkey owed).
pub(super) fn update_reads(engine: &Arc<Mutex<Engine>>) -> (bool, bool) {
    let e = engine.lock().unwrap();
    (!e.on_air() && !e.loop_keyed(), e.unkey_owed())
}

/// ⛔ EVERY OVER WHOSE UNKEY THE RADIO DOES NOT CONFIRM LEAVES THE UNKEY OWED IN THE ENGINE, however
/// it ended (its own end, a Tune released, Stop TX, TX off, PTT let go) and whether the radio
/// refuses or says nothing, from the tick the over's own word falls until the radio confirms. A
/// self-update read only the over's word, and installed over a radio that could still be on the
/// air. CONTROL: the same over confirmed owes nothing.
#[test]
fn every_over_whose_unkey_is_not_confirmed_is_owed_until_the_radio_confirms() {
    type Act = fn(&mut Scene);
    let voice = |s: &mut Scene| {
        s.engine
            .lock()
            .unwrap()
            .send_voice(vec![0.05; 12_000])
            .unwrap()
    };
    let ways: [(&str, Act, Act); 5] = [
        ("its own end", voice, |_| {}),
        ("Stop TX", voice, |s| s.engine.lock().unwrap().halt_tx()),
        ("TX off", voice, |s| {
            s.engine.lock().unwrap().set_tx_enabled_by_operator(false)
        }),
        ("Tune released", |s| s.tune(true), |s| s.tune(false)),
        (
            "PTT let go",
            |s| s.engine.lock().unwrap().set_ptt(true),
            |s| s.engine.lock().unwrap().set_ptt(false),
        ),
    ];
    for (way, start, end) in ways {
        for answer in [ACCEPT, REFUSE, SILENT] {
            let what = format!("{way}, answer {answer}");
            let mut s = Scene::new(ACCEPT);
            start(&mut s);
            s.run_to(200.0);
            let next = s.t;
            s.run_to(next);
            assert!(s.rig.keyed, "{what}: premise, keyed");
            assert!(!update_reads(&s.engine).0, "{what}: premise, an over");
            s.unkey.store(answer, Ordering::SeqCst);
            end(&mut s);
            // Tick by tick: no gap between the over's word falling and the unkey's.
            let step = if answer == SILENT { 500.0 } else { 20.0 };
            let until = s.t + 5_000.0;
            let mut quiet = 0;
            while s.t < until && quiet < 5 {
                let next = s.t;
                s.run_by(next, step);
                let (idle, owed) = update_reads(&s.engine);
                if idle {
                    quiet += 1;
                    assert_eq!(owed, answer != ACCEPT, "{what}: at {}", s.t);
                    assert_eq!(s.rig.keyed, answer != ACCEPT, "{what}: premise");
                }
            }
            assert_eq!(quiet, 5, "{what}: premise, the over ended");
            if answer == SILENT {
                // Its answers are waited for up to half a minute; one that comes late ends it as
                // `an_owed_unkey_confirmed_late_is_owed_no_more` has it.
                continue;
            }
            s.unkey.store(ACCEPT, Ordering::SeqCst);
            let next = s.t + 40.0;
            s.run_to(next);
            assert!(!s.rig.keyed, "{what}: premise, confirmed");
            assert_eq!(update_reads(&s.engine), (true, false), "{what}: confirmed");
        }
    }
}

/// An unkey confirmed late, its answer read by a poll, ends it too.
#[test]
fn an_owed_unkey_confirmed_late_is_owed_no_more() {
    let mut s = Scene::new(ACCEPT);
    s.rig.set_unkey_retried(true);
    s.tune(true);
    s.run_to(400.0);
    s.unkey.store(LATE, Ordering::SeqCst);
    s.tune(false);
    let t = s.t + 60.0;
    s.run_to(t);
    assert!(s.rig.keyed, "premise: the answer missed the deadline");
    assert_eq!(update_reads(&s.engine), (true, true));
    s.unkey.store(ACCEPT, Ordering::SeqCst);
    for _ in 0..40 {
        std::thread::sleep(std::time::Duration::from_millis(100));
        let t = s.t + 100.0;
        s.run_by(t, 100.0);
    }
    assert_eq!(s.unkeys(), 1, "premise: the late answer settled it");
    assert_eq!(update_reads(&s.engine), (true, false));
}

/// ⛔ A RADIO LET GO OF BEFORE IT CONFIRMED STAYS OWED: switched away from, deleted, its PTT method
/// changed to VOX, its CAT turned off. Nexus can no longer send it the unkey, so only a restart
/// ends it, or that radio back on the line that keyed it, confirming (the switch).
#[test]
fn a_radio_let_go_of_before_it_confirms_stays_owed_until_it_does() {
    type LetGo = fn(&mut TwoRadios);
    let ways: [(&str, LetGo); 4] = [
        ("switched", |s| s.switch_to(s.b_id)),
        ("deleted", |s| {
            s.switch_to(s.b_id);
            let a = s.a_id;
            let mut e = s.engine.lock().unwrap();
            assert!(e.remove_radio(a), "premise: deleted");
        }),
        ("VOX", |s| {
            s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into())
        }),
        ("CAT off", |s| s.edit_profile(s.a_id, |p| p.rig_model = 0)),
    ];
    for (way, let_go) in ways {
        let mut s = TwoRadios::new(ACCEPT);
        s.owe_radio_a_an_unkey();
        let_go(&mut s);
        let (a, b) = (s.a_addr.clone(), s.b_addr.clone());
        let as_set = keying_as_set(&a, &b);
        let open = move |t: &Transport| {
            if t.rig_model == 0 {
                Rig::vox()
            } else {
                as_set(t)
            }
        };
        let t = s.t + OWED_SAID_AFTER_MS * 2.0;
        s.run_opening(t, &open);
        assert!(!s.rig.keyed, "{way}: premise, the link now in hand is idle");
        assert_eq!(s.left_alarms().len(), 1, "{way}: premise, let go of");
        assert_eq!(update_reads(&s.engine), (true, true), "{way}");
        // The operator's dismissal takes the alarm off the screen; the radio has still not said.
        let id = s.left_alarms()[0]["id"].as_u64().unwrap();
        s.engine.lock().unwrap().dismiss_tx_alarm(id);
        let t = s.t + 100.0;
        s.run_opening(t, &open);
        assert_eq!(update_reads(&s.engine), (true, true), "{way}: dismissed");
        if way == "switched" {
            s.a.store(ACCEPT, Ordering::SeqCst);
            s.switch_to(s.a_id);
            let t = s.t + 100.0;
            s.run_to(t);
            assert_eq!(
                update_reads(&s.engine),
                (true, false),
                "Radio A back, confirmed"
            );
        }
    }
}

/// A switch that is held for the owed unkey (the next radio adopted from the monitor pool) owes it
/// while it is held, and no longer once the radio being left has confirmed.
#[test]
fn a_switch_that_lands_on_the_confirmation_owes_nothing() {
    let mut s = switch_adopting_radio_b_after_radio_a_confirms("cat");
    let t = s.t + 100.0;
    s.run_to(t);
    assert_eq!(update_reads(&s.engine), (true, false));
}

/// ⛔ THE RADIO SWITCHED OFF AND ITS LINK REOPENED: the fresh link carries the unkey, still owed.
#[test]
fn a_rebuild_of_the_same_radio_carries_the_owed_unkey() {
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.edit_profile(s.a_id, |p| p.baud = 4_800);
    let t = s.t + 400.0;
    s.run_to(t);
    assert!(s.left_alarms().is_empty(), "premise: the same radio");
    assert_eq!(update_reads(&s.engine), (true, true));
    s.a.store(ACCEPT, Ordering::SeqCst);
    let t = s.t + 100.0;
    s.run_to(t);
    assert_eq!(update_reads(&s.engine), (true, false));
}

/// ⛔ TEST CAT'S STAND-IN HIDES NO OWED UNKEY: not one already owed when the test took the port, and
/// not that of an over the test itself cut, which the stand-in's fresh belief used to drop.
#[test]
fn a_test_cat_hold_keeps_the_owed_unkey_until_the_radio_confirms() {
    for cuts_an_over in [false, true] {
        let mut s = TwoRadios::new(ACCEPT);
        if cuts_an_over {
            s.engine.lock().unwrap().set_tune(true);
            let t = s.t + 300.0;
            s.run_to(t);
            assert!(s.rig.keyed, "premise: keyed");
            s.a.store(REFUSE, Ordering::SeqCst);
            s.engine.lock().unwrap().hold_cat_port();
            let t = s.t + 200.0;
            s.run_to(t);
            assert!(!s.rig.has_control(), "premise: the stand-in link");
        } else {
            hold_test_cat_with_radio_a_unconfirmed(&mut s);
        }
        assert_eq!(update_reads(&s.engine), (true, true), "{cuts_an_over}");
        s.engine.lock().unwrap().release_cat_port();
        let t = s.t + 400.0;
        s.run_to(t);
        assert!(s.rig.has_control(), "premise: reopened");
        assert_eq!(
            update_reads(&s.engine),
            (true, true),
            "{cuts_an_over}: still refusing after the test"
        );
        // Test CAT again, the radio answering now: its unkey through the reopened link confirms.
        s.a.store(ACCEPT, Ordering::SeqCst);
        s.engine.lock().unwrap().hold_cat_port();
        let t = s.t + 100.0;
        s.run_to(t);
        s.engine.lock().unwrap().release_cat_port();
        let t = s.t + 400.0;
        s.run_to(t);
        assert_eq!(update_reads(&s.engine), (true, false), "{cuts_an_over}");
    }
}

/// ⛔ A KEY GIVEN UP ON THAT REACHED THE RADIO LATE, WHOSE UNKEY THE RADIO REFUSES: nothing of the
/// loop's keyed belief shows it, and the radio is on the air because of Nexus. Owed until the radio
/// takes an unkey.
#[test]
fn a_late_keys_refused_unkey_is_owed() {
    // The late key's own answer, or the watch after a key given up on reading the radio keyed.
    for watched in [false, true] {
        let mut s = Scene::new(REFUSE);
        s.run_to(300.0);
        assert_eq!(update_reads(&s.engine), (true, false), "premise: idle");
        if watched {
            s.unkey.store(REFUSE_KEYED, Ordering::SeqCst);
            s.rig.arm_key_watch_for_test();
        } else {
            s.rig
                .land_late_key_for_test(std::time::Duration::from_secs(5));
        }
        let sent = s.log.lock().unwrap().iter().filter(|l| *l == "T 0").count();
        let t = s.t + 1_500.0;
        s.run_to(t);
        let now = s.log.lock().unwrap().iter().filter(|l| *l == "T 0").count();
        assert!(now > sent, "premise: unkeyed again");
        assert!(s.engine.lock().unwrap().unkey_owed(), "watched: {watched}");
        // The radio takes one of those the loop goes on sending: it has let go.
        s.unkey.store(ACCEPT, Ordering::SeqCst);
        let t = s.t + 1_500.0;
        s.run_to(t);
        assert!(!s.engine.lock().unwrap().unkey_owed(), "watched: {watched}");
        // (This radio's `t` says nothing readable now, so the next over's end is what says it is off.)
        s.tune(true);
        let t = s.t + 200.0;
        s.run_to(t);
        s.tune(false);
        let t = s.t + 100.0;
        s.run_to(t);
        assert_eq!(update_reads(&s.engine), (true, false), "watched: {watched}");
    }
}

/// ⛔ A LOOP THAT ENDS ON AN ERROR LEAVES ITS OWED UNKEY OWED, for good unless the radio took the
/// last one it sends on its way out: nothing sends another until Nexus restarts.
#[test]
fn a_loop_that_ends_leaves_its_owed_unkey_unless_the_radio_took_the_last_one() {
    for confirms in [false, true] {
        let mut s = Scene::new(ACCEPT);
        s.tune(true);
        s.run_to(300.0);
        s.unkey.store(REFUSE, Ordering::SeqCst);
        s.tune(false);
        s.run_to(500.0);
        assert_eq!(update_reads(&s.engine), (true, true), "premise: owed");
        if confirms {
            s.unkey.store(ACCEPT, Ordering::SeqCst);
        }
        loop_error_exit(&s.engine, &mut s.state, &mut s.backend, &mut s.rig);
        assert_eq!(s.rig.keyed, !confirms, "premise: what the radio did");
        assert_eq!(update_reads(&s.engine), (true, !confirms));

        // Ended in the middle of an over, before any unkey of the over's own was owed.
        let mut s = Scene::new(ACCEPT);
        s.tune(true);
        s.run_to(300.0);
        if !confirms {
            s.unkey.store(REFUSE, Ordering::SeqCst);
        }
        loop_error_exit(&s.engine, &mut s.state, &mut s.backend, &mut s.rig);
        assert_eq!(s.rig.keyed, !confirms, "premise: what the radio did");
        assert_eq!(update_reads(&s.engine).1, !confirms, "ended mid-over");
    }
}

/// An over on the radio in hand, its unkey confirmed on CAT.
fn a_confirmed_over(s: &mut TwoRadios) {
    s.engine.lock().unwrap().set_tune(true);
    let t = s.t + 300.0;
    s.run_to(t);
    assert!(s.rig.keyed, "premise: keyed");
    s.engine.lock().unwrap().set_tune(false);
    let t = s.t + 200.0;
    s.run_to(t);
    assert!(!s.rig.keyed && s.rig.last_release_confirmed(), "premise");
}

/// ⛔ A RADIO LEFT BEFORE IT CONFIRMED IS SETTLED BY ANY LATER CONFIRMATION ON ITS LINE, with its
/// alarm: not only by the first unkey of the link that is rebuilt for it. Back by a rebuild, or
/// adopted from the monitor pool; refusing at first, or confirming at once. While it refuses it is
/// asked again. Radio B's confirmations settle nothing.
#[test]
fn a_radio_left_is_settled_whenever_it_confirms_on_its_line() {
    for adopted in [false, true] {
        for first in [REFUSE, ACCEPT] {
            let what = format!("adopted {adopted}, first answer {first}");
            let mut s = TwoRadios::new(ACCEPT);
            s.owe_radio_a_an_unkey();
            s.switch_to(s.b_id);
            a_confirmed_over(&mut s);
            assert_eq!(s.left_alarms().len(), 1, "{what}: Radio B answered for A");
            assert_eq!(update_reads(&s.engine), (true, true), "{what}: B");
            s.a.store(first, Ordering::SeqCst);
            if adopted {
                s.engine.lock().unwrap().set_active_radio(s.a_id);
                let transport = {
                    let e = s.engine.lock().unwrap();
                    Transport::from_station(e.settings(), e.cat_share_port())
                };
                let pool: MonitorPool = Arc::new(MonitorConnections::new(vec![MonitorConn {
                    id: s.a_id,
                    transport,
                    rig: Rig::rigctld(&s.a_addr),
                    rigctld_proc: None,
                    last_poll: 0.0,
                    ticks: 0,
                    smeter_supported: None,
                    freq_misses: 0,
                    open_failures: 0,
                    retry_after_ms: 0.0,
                }]));
                let mut last_active = s.b_id;
                handoff_if_switched(
                    &s.engine,
                    &pool,
                    &mut s.rig,
                    &mut s.backend,
                    &mut s.state,
                    &mut last_active,
                    &std::sync::atomic::AtomicBool::new(false),
                );
                let t = s.t + 40.0;
                s.run_to(t);
            } else {
                s.switch_to(s.a_id);
            }
            assert_eq!(s.state.remote_radio_id, Some(s.a_id), "{what}: back on A");
            if first == REFUSE {
                assert_eq!(update_reads(&s.engine), (true, true), "{what}: refusing");
                assert_eq!(s.left_alarms().len(), 1, "{what}: refusing");
                s.a.store(ACCEPT, Ordering::SeqCst);
                let t = s.t + 200.0;
                s.run_to(t);
            }
            assert_eq!(update_reads(&s.engine), (true, false), "{what}: confirmed");
            assert!(s.left_alarms().is_empty(), "{what}: {:?}", s.alarms());
            assert!(s.state.unkey_left.is_empty(), "{what}");
        }
    }
}

/// ⛔ …AND THE SAME WITH ONE RADIO: its PTT method tried as VOX and put back, the radio refusing the
/// reopened link's first unkey. VOX's own releases settle nothing.
#[test]
fn a_ptt_method_tried_and_put_back_settles_on_the_next_confirmation() {
    for first in [REFUSE, ACCEPT] {
        let mut s = TwoRadios::new(ACCEPT);
        s.owe_radio_a_an_unkey();
        let open = keying_as_set(&s.a_addr, &s.b_addr);
        s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into());
        let t = s.t + 400.0;
        s.run_opening(t, &open);
        assert!(s.engine.lock().unwrap().unkey_owed(), "owed under VOX");
        s.a.store(first, Ordering::SeqCst);
        s.edit_profile(s.a_id, |p| p.ptt_method = "cat".into());
        let t = s.t + 400.0;
        s.run_opening(t, &open);
        if first == REFUSE {
            assert_eq!(update_reads(&s.engine), (true, true), "refusing");
            s.a.store(ACCEPT, Ordering::SeqCst);
            let t = s.t + 200.0;
            s.run_opening(t, &open);
        }
        assert_eq!(update_reads(&s.engine), (true, false), "first {first}");
        assert!(s.left_alarms().is_empty(), "{:?}", s.alarms());
    }
}

// ── An owed unkey across every rebuild of the link that owes it ──

/// How many times that rigctld was sent the unkey.
fn unkeys_in(log: &Arc<Mutex<Vec<String>>>) -> usize {
    log.lock().unwrap().iter().filter(|l| *l == "T 0").count()
}

/// Whether that rigctld was sent a key since its line `from`.
fn keyed_since(log: &Arc<Mutex<Vec<String>>>, from: usize) -> bool {
    log.lock().unwrap()[from..]
        .iter()
        .any(|l| l.starts_with("T ") && l != "T 0")
}

/// Run the loop `ms` on as the app does, its switch step (`handoff_if_switched`, no other radio
/// connected yet) before each tick, and each link opened as its transport says: no rig model has no
/// link, Radio A has no CAT channel while `a_unreachable`. Gives back the serial ports opened.
fn run_as_set(s: &mut TwoRadios, ms: f64) -> Vec<String> {
    let as_set = keying_as_set(&s.a_addr, &s.b_addr);
    let gone = s.a_unreachable;
    let opened = std::cell::RefCell::new(Vec::new());
    let open = |t: &Transport| {
        if t.rig_model == 0 {
            return Rig::vox();
        }
        opened.borrow_mut().push(t.serial_port.clone());
        if t.rig_model == MODEL_A && gone {
            return Rig::with_control(None, crate::rig::PttMode::Cat);
        }
        as_set(t)
    };
    let pool: MonitorPool = Arc::new(MonitorConnections::new(Vec::new()));
    let until = s.t + ms;
    while s.t <= until {
        handoff_if_switched(
            &s.engine,
            &pool,
            &mut s.rig,
            &mut s.backend,
            &mut s.state,
            &mut s.last_active,
            &std::sync::atomic::AtomicBool::new(false),
        );
        let tick = s.t;
        s.run_opening(tick, open);
    }
    opened.into_inner()
}

/// Test CAT takes the port. While it has it Nexus opens no port and sends the radio nothing.
fn hold_the_port(s: &mut TwoRadios) {
    s.engine.lock().unwrap().hold_cat_port();
    run_as_set(s, 40.0);
    assert!(
        s.engine.lock().unwrap().cat_port_released() && !s.rig.has_control(),
        "premise: the port handed over"
    );
    let sent = s.a_log.lock().unwrap().len();
    let opened = run_as_set(s, 200.0);
    assert_eq!(opened, Vec::<String>::new(), "a port opened under Test CAT");
    assert_eq!(s.a_log.lock().unwrap().len(), sent, "sent under Test CAT");
}

fn give_the_port_back(s: &mut TwoRadios) {
    s.engine.lock().unwrap().release_cat_port();
}

/// The CAT breaker has given up on a silent link and a reopen is due, its port still there.
fn trip_the_breaker(s: &mut TwoRadios) {
    s.state.cat_port_present = None;
    s.state.cat_port_check_at = f64::MAX;
    s.state.cat_ok = Some(false);
    s.state.cat_dead_probes = CAT_DEAD_PROBES_BEFORE_REBUILD;
    s.state.cat_rebuild_at = 0.0;
}

/// Radio A's port, gone when the link was reopened, is there again and the next reopen is due.
fn the_port_is_back(s: &mut TwoRadios) {
    s.a_unreachable = false;
    s.state.cat_port_present = None;
    s.state.cat_port_check_at = f64::MAX;
    s.state.cat_reopen_at = 0.0;
}

/// ⛔ NO REBUILD OF THE LINK FORGETS AN UNKEY THE RADIO HAS NOT TAKEN, AND STOP TX STILL SENDS IT. The
/// link rebuilt after Test CAT's port hold started from a stand-in that believes nothing keyed: with
/// the radio refusing the rebuild's own unkey too, no other was ever sent, not by the idle
/// self-heal and not by Stop TX, whose cut asks that same belief. So did CAT turned off and on, VOX
/// tried and put back, and a radio switched away from during the hold and back to. (Any other switch
/// waits for the radio to take its unkey, and always did.) Whatever rebuilt it, and whether
/// the unkey was owed before or by an over the rebuild cut: the radio goes on being asked, Stop TX
/// asks it too, nothing keys it, and one accepted unkey ends it.
#[test]
fn no_rebuild_forgets_an_owed_unkey_and_stop_tx_still_sends_it() {
    type Way = fn(&mut TwoRadios);
    let ways: [(&str, Way); 15] = [
        ("control: nothing rebuilt", |_| {}),
        ("Test CAT that needs no port", |s| {
            s.engine.lock().unwrap().request_cat_reprobe();
        }),
        ("Test CAT's hold", |s| {
            hold_the_port(s);
            give_the_port_back(s);
        }),
        ("two holds", |s| {
            for _ in 0..2 {
                hold_the_port(s);
                give_the_port_back(s);
                run_as_set(s, 400.0);
            }
        }),
        ("Stop TX during the hold", |s| {
            hold_the_port(s);
            s.engine.lock().unwrap().halt_tx();
            run_as_set(s, 100.0);
            give_the_port_back(s);
        }),
        ("the port changed during the hold", |s| {
            hold_the_port(s);
            s.edit_profile(s.a_id, |p| {
                p.serial_port = "/dev/tempo-test-radio-a2".into()
            });
            run_as_set(s, 100.0);
            give_the_port_back(s);
        }),
        ("a hold whose reopen fails at first", |s| {
            hold_the_port(s);
            s.a_unreachable = true;
            give_the_port_back(s);
            run_as_set(s, 400.0);
            assert!(!s.rig.has_control(), "premise: the reopen failed");
            the_port_is_back(s);
        }),
        ("the port changed", |s| {
            s.edit_profile(s.a_id, |p| {
                p.serial_port = "/dev/tempo-test-radio-a2".into()
            })
        }),
        ("the baud rate changed", |s| {
            s.edit_profile(s.a_id, |p| p.baud = 4_800)
        }),
        ("CAT off and on", |s| {
            s.edit_profile(s.a_id, |p| p.rig_model = 0);
            run_as_set(s, 40.0);
            let opened = run_as_set(s, 400.0);
            assert_eq!(opened, Vec::<String>::new(), "a port opened with CAT off");
            s.edit_profile(s.a_id, |p| p.rig_model = MODEL_A);
        }),
        ("PTT by VOX and back", |s| {
            s.edit_profile(s.a_id, |p| p.ptt_method = "vox".into());
            run_as_set(s, 400.0);
            s.edit_profile(s.a_id, |p| p.ptt_method = "cat".into());
        }),
        ("the breaker's rebuild", |s| {
            trip_the_breaker(s);
            assert_eq!(run_as_set(s, 40.0).len(), 1, "premise: reopened");
        }),
        ("a breaker rebuild that fails at first", |s| {
            s.a_unreachable = true;
            trip_the_breaker(s);
            run_as_set(s, 400.0);
            assert!(!s.rig.has_control(), "premise: the reopen failed");
            the_port_is_back(s);
        }),
        ("a switch to Radio B, waiting, and back", |s| {
            let (on_a, on_b) = (unkeys_in(&s.a_log), unkeys_in(&s.b_log));
            s.engine.lock().unwrap().set_active_radio(s.b_id);
            run_as_set(s, 1_000.0);
            assert_eq!(s.state.remote_radio_id, Some(s.a_id), "premise: it waits");
            assert!(unkeys_in(&s.a_log) >= on_a + 40, "Radio A, waited for");
            assert_eq!(unkeys_in(&s.b_log), on_b, "Radio B, not reached yet");
            s.engine.lock().unwrap().set_active_radio(s.a_id);
        }),
        ("a switch to Radio B during the hold, and back", |s| {
            hold_the_port(s);
            let before = unkeys_in(&s.b_log);
            s.engine.lock().unwrap().set_active_radio(s.b_id);
            run_as_set(s, 100.0);
            give_the_port_back(s);
            run_as_set(s, 400.0);
            assert_eq!(s.state.remote_radio_id, Some(s.b_id), "premise: on Radio B");
            let on_a = unkeys_in(&s.a_log);
            s.engine.lock().unwrap().halt_tx();
            run_as_set(s, 1_000.0);
            assert_eq!(
                unkeys_in(&s.b_log) - before,
                1,
                "Radio B was sent Radio A's unkey, not only its own reopen's"
            );
            assert_eq!(unkeys_in(&s.a_log), on_a, "Radio A reached from Radio B");
            s.engine.lock().unwrap().set_active_radio(s.a_id);
        }),
    ];
    for (way, rebuild) in ways {
        for cuts_an_over in [false, true] {
            // Nothing in the first two cuts an over, and the breaker's rebuild waits one out.
            if cuts_an_over
                && ["control", "no port", "breaker"]
                    .iter()
                    .any(|w| way.contains(w))
            {
                continue;
            }
            let what = format!("{way}, cuts an over: {cuts_an_over}");
            let mut s = TwoRadios::new(ACCEPT);
            if cuts_an_over {
                s.engine.lock().unwrap().set_tune(true);
                run_as_set(&mut s, 300.0);
                assert!(s.rig.keyed, "{what}: premise, keyed");
                s.a.store(REFUSE, Ordering::SeqCst);
            } else {
                s.owe_radio_a_an_unkey();
            }
            let from = s.a_log.lock().unwrap().len();
            rebuild(&mut s);
            run_as_set(&mut s, 600.0);
            assert!(s.rig.has_control(), "{what}: premise, the link is open");
            assert!(!s.engine.lock().unwrap().tuning(), "{what}: premise, idle");

            let before = unkeys_in(&s.a_log);
            run_as_set(&mut s, 1_000.0);
            assert!(
                unkeys_in(&s.a_log) >= before + 40,
                "{what}: {} unkeys in a second",
                unkeys_in(&s.a_log) - before
            );
            // Stop TX's own, on the tick it is pressed: one more than that tick's self-heal.
            assert_eq!(s.last_active, s.a_id, "{what}: premise, no switch waiting");
            let before = unkeys_in(&s.a_log);
            s.engine.lock().unwrap().halt_tx();
            let next = s.t;
            let as_set = keying_as_set(&s.a_addr, &s.b_addr);
            s.run_opening(next, as_set);
            assert_eq!(unkeys_in(&s.a_log) - before, 2, "{what}: Stop TX");
            assert_eq!(update_reads(&s.engine), (true, true), "{what}: owed");

            s.a.store(ACCEPT, Ordering::SeqCst);
            let before = unkeys_in(&s.a_log);
            run_as_set(&mut s, 1_000.0);
            assert_eq!(unkeys_in(&s.a_log) - before, 1, "{what}: accepted");
            assert!(!s.rig.keyed, "{what}: accepted");
            assert_eq!(update_reads(&s.engine), (true, false), "{what}: accepted");
            assert!(!keyed_since(&s.a_log, from), "{what}: Radio A was keyed");
        }
    }
}

/// ⛔ …NOR ONE A SILENT RADIO NEVER ANSWERED, the radio Test CAT takes the port for: silent as the port
/// is taken, as it comes back and after. (Every silent tick waits out the CAT deadline on the real
/// clock, and a connection waits up to half a minute for answers owed, so the scene ends silent.)
#[test]
fn a_silent_radio_is_still_unkeyed_after_test_cats_hold() {
    let mut s = TwoRadios::new(ACCEPT);
    s.owe_radio_a_an_unkey();
    s.a.store(SILENT, Ordering::SeqCst);
    hold_the_port(&mut s);
    give_the_port_back(&mut s);
    assert_eq!(run_as_set(&mut s, 60.0).len(), 1, "premise: reopened");
    let before = unkeys_in(&s.a_log);
    run_as_set(&mut s, 60.0);
    assert!(
        unkeys_in(&s.a_log) >= before + 2,
        "{} unkeys to the silent radio",
        unkeys_in(&s.a_log) - before
    );
    assert_eq!(update_reads(&s.engine), (true, true), "still owed");
}

/// ⛔ A CLIENT LET GO OF KEYED COUNTS FOR ITS OWN RADIO AND LINE, AND ONLY WHILE ITS WORD STANDS. A link
/// that refuses the unkey its opening sends is asked again only where that client served that
/// radio and still says a key of ours may be up. Another radio is never sent repeats for it.
#[test]
fn a_client_let_go_of_keyed_is_owed_only_on_its_own_link_while_it_says_so() {
    let cat = Some(crate::rig::ReleasePath::Cat);
    for (own_radio, still_says, asked_again) in [
        (true, true, true),
        (true, false, false),
        (false, true, false),
    ] {
        let what = format!("its own radio: {own_radio}, still says so: {still_says}");
        let mut s = TwoRadios::new(ACCEPT);
        let radio = if own_radio { s.a_id } else { s.b_id };
        s.a.store(REFUSE, Ordering::SeqCst);
        s.state
            .clients_left_keyed
            .push(((radio, cat.clone()), Box::new(move || still_says)));
        s.edit_profile(s.a_id, |p| p.baud = 4_800);
        let before = unkeys_in(&s.a_log);
        assert_eq!(
            run_as_set(&mut s, 0.0).len(),
            1,
            "{what}: premise, reopened"
        );
        assert!(unkeys_in(&s.a_log) > before, "{what}: the opening's unkey");
        let before = unkeys_in(&s.a_log);
        run_as_set(&mut s, 1_000.0);
        let sent = unkeys_in(&s.a_log) - before;
        if asked_again {
            assert!(sent >= 40, "{what}: {sent} unkeys in a second");
        } else {
            assert_eq!(sent, 0, "{what}");
        }
    }
}
