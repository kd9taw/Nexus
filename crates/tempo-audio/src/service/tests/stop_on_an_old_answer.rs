//! ⛔ A STOP DOES NOT BELIEVE AN ANSWER FROM BEFORE. Nexus's own CI-V daemon and its OmniRig shim answer
//! a PTT read the radio left unanswered with what they last knew, so a radio on the air that missed one
//! read was "off" to the loop, and Stop TX sent it nothing and said nothing. The rest of the rule, on a
//! rigctld, is in `stop_ends_what_it_sees`.
//!
//! The loop is the real `RadioLoop::step`, and what is judged is what the radio was sent.

use super::omnirig_coverage::OmniScene;
use super::*;
use crate::civ::broker::CivDaemon;
use crate::civ::commands::IcomModel;
use crate::civ::engine::tests_support::FakeRadio;
use crate::omnirig::OmniStatus;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};

fn press(engine: &Arc<Mutex<Engine>>) {
    let mut e = engine.lock().unwrap();
    e.halt_tx();
    e.note_stop_tx_pressed();
}

fn said(engine: &Arc<Mutex<Engine>>) -> bool {
    engine.lock().unwrap().audio_error_kind() == Some(AudioErrorKind::UnkeyUnconfirmed)
}

/// The transmitter of the Icom behind the daemon.
#[derive(Default)]
struct Transmitter {
    on: AtomicBool,
    /// It leaves the PTT read unanswered.
    mute: AtomicBool,
    /// It has no PTT read: every one is refused.
    no_read: AtomicBool,
    unkeys: AtomicUsize,
}

/// [`FakeRadio`] with a transmitter that is keyed, let go of and read over `1C 00`.
struct Icom {
    inner: FakeRadio,
    tx: Arc<Transmitter>,
    answer: Vec<u8>,
}

impl std::io::Write for Icom {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        // FE FE <to> <from> 1C 00 [<on>] FD
        match buf.get(4..) {
            Some([0x1C, 0x00, 0xFD]) if !self.tx.no_read.load(SeqCst) => {
                if !self.tx.mute.load(SeqCst) {
                    let on = u8::from(self.tx.on.load(SeqCst));
                    self.answer = vec![0xFE, 0xFE, 0xE0, 0x94, 0x1C, 0x00, on, 0xFD];
                }
                return Ok(buf.len());
            }
            Some([0x1C, 0x00, on, 0xFD]) => {
                self.tx.on.store(*on != 0, SeqCst);
                self.tx.unkeys.fetch_add(usize::from(*on == 0), SeqCst);
            }
            _ => {}
        }
        self.inner.write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

impl std::io::Read for Icom {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.answer.is_empty() {
            return self.inner.read(buf);
        }
        let n = self.answer.len().min(buf.len());
        buf[..n].copy_from_slice(&self.answer[..n]);
        self.answer.drain(..n);
        Ok(n)
    }
}

struct Native {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    rig: Rig,
    backend: MockBackend,
    tx: Arc<Transmitter>,
}

impl Native {
    fn new(no_read: bool) -> Native {
        let (inner, _push) = FakeRadio::new(0x94);
        inner.regs().lock().unwrap().ack_ptt = true;
        let tx = Arc::new(Transmitter::default());
        tx.no_read.store(no_read, SeqCst);
        let radio = Icom {
            inner,
            tx: tx.clone(),
            answer: Vec::new(),
        };
        let d =
            CivDaemon::start_with_io(Box::new(radio), 0x94, 0, 1, Some(IcomModel::Ic7300)).unwrap();
        let rig = Rig::rigctld(&format!("127.0.0.1:{}", d.local_addr().port()));
        let engine = engine_on(3073);
        engine.lock().unwrap().set_operating_mode("phone", false);
        let mut state = loop_state_for(&engine);
        state.rigctld_proc = Some(CatDaemon::Native(d));
        let mut s = Native {
            engine,
            state,
            rig,
            backend: MockBackend::new(),
            tx,
        };
        s.run(2_500);
        s
    }

    fn run(&mut self, ms: u64) {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until {
            let (sinks, mut audio, mut rig) = (no_sinks(), mock_reopen_audio(), mock_reopen_rig());
            self.state
                .step(
                    &self.engine,
                    &mut self.backend,
                    &mut self.rig,
                    &sinks,
                    now_unix_ms(),
                    &mut audio,
                    &mut rig,
                    &mut StationSinks::new(),
                )
                .unwrap();
            std::thread::sleep(Duration::from_millis(15));
        }
    }
}

/// One missed read is enough: the press comes before the next one.
#[test]
fn stop_tx_ends_what_an_icom_on_nexuss_own_ci_v_does_not_answer_for() {
    let mut s = Native::new(false);
    assert!(
        s.state.reads_ptt && !s.state.rig_keyed,
        "premise: read as off"
    );
    // Control: answered, a press on a quiet radio sends nothing and says nothing.
    press(&s.engine);
    s.run(300);
    assert_eq!(s.tx.unkeys.load(SeqCst), 0, "a press on a quiet radio");
    s.tx.on.store(true, SeqCst);
    s.tx.mute.store(true, SeqCst);
    press(&s.engine);
    s.run(1_500);
    assert!(!s.tx.on.load(SeqCst), "left on the air");
    assert_eq!(s.tx.unkeys.load(SeqCst), 1, "one press, one unkey");
    assert!(said(&s.engine), "and nobody knows whether it took it");
    s.tx.mute.store(false, SeqCst);
    s.run(1_500);
    assert!(!said(&s.engine), "it reads as off");
}

/// …and one that has never said whether it is on the air is not asked to stop at every Esc.
#[test]
fn an_icom_with_no_ptt_read_gets_no_unkey_and_no_line_from_a_press() {
    let mut s = Native::new(true);
    press(&s.engine);
    s.run(1_500);
    assert_eq!(s.tx.unkeys.load(SeqCst), 0);
    assert!(!said(&s.engine));
}

/// OmniRig holds the last PTT state it read while the radio behind it does not respond.
#[test]
fn stop_tx_ends_what_an_omnirig_radio_that_does_not_respond_may_be_sending() {
    let run = |s: &mut OmniScene, ms: u64| {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until {
            s.step();
            std::thread::sleep(Duration::from_millis(15));
        }
    };
    let mut s = OmniScene::over(Arc::new(crate::omnirig::tests::MockOmni::online()));
    run(&mut s, 1_500);
    let unkeys = |s: &OmniScene| {
        let calls = s.mock.calls.lock().unwrap();
        calls.iter().filter(|c| *c == "set_ptt false").count()
    };
    let before = unkeys(&s);
    press(&s.engine);
    run(&mut s, 300);
    assert_eq!(unkeys(&s), before, "control: a press on a quiet radio");
    *s.mock.status.lock().unwrap() = (OmniStatus::NotResponding, String::new());
    press(&s.engine);
    run(&mut s, 300);
    assert_eq!(unkeys(&s), before + 1, "nothing was sent");
    assert!(said(&s.engine));
}
