//! A stand-in for OmniRig that DROPS WRITES AS ITS SOURCE DOES (`CustRig.pas`, `AutoRig.pas`), and
//! the split writes against it (#676). `MockOmni` takes every write; OmniRig skips a `FreqA`,
//! `FreqB` or split write equal to what it last polled, and says it was done.
use super::tests::{age, ft1000mp, reply};
use super::*;
use std::sync::atomic::AtomicU64;

/// The radio, or OmniRig's polled copy of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Vfos {
    pub a: u64,
    pub b: u64,
    pub split: bool,
    pub keyed: bool,
}

pub struct DropOmni {
    /// The radio's states, each with when it took it.
    states: Mutex<Vec<(Instant, Vfos)>>,
    /// OmniRig's poll: how often, and how long the radio takes to answer. `None` = it never comes.
    poll: Mutex<Option<(Duration, Duration)>>,
    /// The copy a stopped poll left ([`Self::stop_polling`]).
    stuck: Mutex<Vfos>,
    start: Instant,
    pub params: Mutex<VfoParams>,
    /// A radio whose one `Freq` follows the transmitter.
    pub freq_follows_tx: AtomicBool,
    pub offline: AtomicBool,
    /// OmniRig.exe has gone: the object answers every call with an error, as COM does once its
    /// server process is no more.
    pub gone: AtomicBool,
    /// OmniRig.exe is running but turns calls away, as COM does while its server is busy.
    pub busy: AtomicBool,
    /// What reached the radio, in order.
    pub radio_log: Mutex<Vec<String>>,
    /// The splits OmniRig was asked for (`SetSplitMode`), those it dropped too: each also turns RIT
    /// off.
    pub splits_asked: AtomicU64,
    /// Where the radio transmitted at each key.
    pub keyed_on: Mutex<Vec<u64>>,
    /// How long OmniRig takes over the rig file's params, the first thing a write asks, and over a
    /// split write before it reaches the radio: a slow or wedged COM server.
    pub slow_params: Mutex<Duration>,
    pub slow_write: Mutex<Duration>,
    /// OmniRig fails the next split write, after [`Self::slow_write`] and before it reaches the
    /// radio.
    pub fail_split: AtomicBool,
    /// OmniRig has not read the radio's split: a newly started OmniRig.exe, before the status
    /// command that carries it is answered. Its `Split` is then neither on nor off.
    pub split_unread: AtomicBool,
    /// Run once at the next split read, on OmniRig's thread, before it answers: what happens
    /// between a read being asked for and answered.
    pub at_split_read: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

impl DropOmni {
    /// Receiving on 14.074 MHz, VFO B on 40 m, polled every `poll_ms` and answered `answer_ms` later.
    pub fn polled_every(poll_ms: u64, answer_ms: u64) -> Arc<Self> {
        let now = Vfos {
            a: 14_074_000,
            b: 7_000_000,
            split: false,
            keyed: false,
        };
        let start = Instant::now();
        Arc::new(DropOmni {
            states: Mutex::new(vec![(start, now)]),
            poll: Mutex::new(Some((
                Duration::from_millis(poll_ms),
                Duration::from_millis(answer_ms),
            ))),
            stuck: Mutex::new(now),
            start,
            params: Mutex::new(ft1000mp()),
            freq_follows_tx: AtomicBool::new(false),
            offline: AtomicBool::new(false),
            gone: AtomicBool::new(false),
            busy: AtomicBool::new(false),
            radio_log: Mutex::default(),
            splits_asked: AtomicU64::new(0),
            keyed_on: Mutex::default(),
            slow_params: Mutex::default(),
            slow_write: Mutex::default(),
            fail_split: AtomicBool::new(false),
            split_unread: AtomicBool::new(false),
            at_split_read: Mutex::default(),
        })
    }

    /// As OmniRig reads the radio now, and not again until [`Self::poll_again`].
    pub fn stop_polling(&self) {
        *self.stuck.lock().unwrap() = self.radio();
        *self.poll.lock().unwrap() = None;
    }

    pub fn poll_again(&self, poll_ms: u64) {
        *self.poll.lock().unwrap() =
            Some((Duration::from_millis(poll_ms), Duration::from_millis(0)));
    }

    pub fn radio(&self) -> Vfos {
        self.states.lock().unwrap().last().unwrap().1
    }

    fn polled(&self) -> Vfos {
        let Some((every, answer)) = *self.poll.lock().unwrap() else {
            return *self.stuck.lock().unwrap();
        };
        let states = self.states.lock().unwrap();
        let since = self.start.elapsed().saturating_sub(answer);
        let polls = since.as_millis() / every.as_millis();
        let asked = self.start + every * polls as u32;
        states
            .iter()
            .rfind(|(at, _)| *at <= asked)
            .unwrap_or(&states[0])
            .1
    }

    /// Change the radio, at its own front panel (`None`) or by a write that reached it.
    pub fn change(&self, wrote: Option<String>, f: impl FnOnce(&mut Vfos)) {
        let mut states = self.states.lock().unwrap();
        let mut now = states.last().unwrap().1;
        f(&mut now);
        states.push((Instant::now(), now));
        if let Some(wrote) = wrote {
            self.radio_log.lock().unwrap().push(wrote);
        }
    }

    fn writes(&self, bit: i32) -> bool {
        self.params
            .lock()
            .unwrap()
            .writeable
            .is_some_and(|w| w & bit == bit)
    }

    pub(crate) fn backend(self: &Arc<Self>) -> (OmniBackend, OmniWorker) {
        let m = self.clone();
        let (link, w) =
            OmniWorker::start(Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>))).unwrap();
        (
            OmniBackend::new(link, RigSlot::Rig1, Arc::new(AtomicBool::new(false))),
            w,
        )
    }
}

impl OmniRigClient for Arc<DropOmni> {
    fn status(&self) -> Result<(OmniStatus, String), OmniError> {
        if self.gone.load(Ordering::Relaxed) {
            return Err(OmniError::ServerGone(
                "the RPC server is unavailable (0x800706BA)".into(),
            ));
        }
        if self.busy.load(Ordering::Relaxed) {
            return Err(OmniError::Com(
                "the call was rejected by the callee (0x80010001)".into(),
            ));
        }
        let st = if self.offline.load(Ordering::Relaxed) {
            OmniStatus::NotResponding
        } else {
            OmniStatus::Online
        };
        Ok((st, String::new()))
    }
    fn freq_hz(&self) -> Result<u64, OmniError> {
        let p = self.polled();
        let follows = self.freq_follows_tx.load(Ordering::Relaxed);
        Ok(if follows && p.keyed && p.split {
            p.b
        } else {
            p.a
        })
    }
    fn set_freq_hz(&self, hz: u64) -> Result<(), OmniError> {
        // `SetFreq` is never skipped; `SetFreqA` is (`CustRig.pas`).
        if self.writes(param::PM_FREQ) || self.polled().a != hz {
            self.change(Some(format!("A {hz}")), |v| v.a = hz);
        }
        Ok(())
    }
    fn mode(&self) -> Result<Option<OmniMode>, OmniError> {
        Ok(Some(OmniMode::SsbU))
    }
    fn set_mode(&self, _: OmniMode) -> Result<(), OmniError> {
        Ok(())
    }
    fn ptt(&self) -> Result<bool, OmniError> {
        Ok(self.polled().keyed)
    }
    fn set_ptt(&self, on: bool) -> Result<(), OmniError> {
        self.change(Some(format!("key {on}")), |v| v.keyed = on);
        if on {
            let v = self.radio();
            let hz = if v.split { v.b } else { v.a };
            self.keyed_on.lock().unwrap().push(hz);
        }
        Ok(())
    }
    /// OmniRig's `Split` value, read as the COM client reads it ([`split_from_param`]).
    fn split(&self) -> Result<bool, OmniError> {
        let hook = self.at_split_read.lock().unwrap().take();
        if let Some(f) = hook {
            f();
        }
        split_from_param(if self.split_unread.load(Ordering::Relaxed) {
            param::PM_UNKNOWN
        } else if self.polled().split {
            param::PM_SPLITON
        } else {
            param::PM_SPLITOFF
        })
    }
    fn set_split(&self, on: bool) -> Result<(), OmniError> {
        std::thread::sleep(std::mem::take(&mut *self.slow_write.lock().unwrap()));
        if self.fail_split.swap(false, Ordering::Relaxed) {
            return Err(OmniError::Com("the split write failed".into()));
        }
        let bit = if on {
            param::PM_SPLITON
        } else {
            param::PM_SPLITOFF
        };
        if self.writes(bit) && self.polled().split != on {
            self.change(Some(format!("split {on}")), |v| v.split = on);
        }
        Ok(())
    }
    fn set_split_mode(&self, rx_hz: u64, tx_hz: u64) -> Result<(), OmniError> {
        use param::*;
        self.splits_asked.fetch_add(1, Ordering::Relaxed);
        std::thread::sleep(std::mem::take(&mut *self.slow_write.lock().unwrap()));
        let p = self.polled();
        let pair = self.writes(PM_FREQA | PM_FREQB | PM_VFOAB);
        let by_freq = self.writes(PM_FREQ | PM_VFOEQUAL)
            || self.writes(PM_VFOB | PM_FREQ | PM_VFOA)
            || self.writes(PM_FREQ | PM_VFOSWAP);
        if pair {
            self.change(Some("split true".into()), |v| v.split = true);
        }
        let a = if pair || !by_freq { Some(p.a) } else { None };
        let b = if pair || !by_freq { Some(p.b) } else { None };
        if a != Some(rx_hz) {
            self.change(Some(format!("A {rx_hz}")), |v| v.a = rx_hz);
        }
        if b != Some(tx_hz) {
            self.change(Some(format!("B {tx_hz}")), |v| v.b = tx_hz);
        }
        self.set_split(true)
    }
    fn vfo_dials(&self) -> (Option<u64>, Option<u64>) {
        let p = self.polled();
        (Some(p.a), Some(p.b))
    }
    fn vfo_params(&self) -> Option<VfoParams> {
        std::thread::sleep(*self.slow_params.lock().unwrap());
        Some(*self.params.lock().unwrap())
    }
}

const OK: &str = "RPRT 0\n";

/// The Phone and CW screens' split on a TX dial, as the radio loop sends it: `S 1`, then `I`.
fn press(b: &OmniBackend, tx: u64) -> bool {
    reply("S 1 VFOB", b) == OK && reply(&format!("I {tx}"), b) == OK
}

/// ⭐ +5, +10, +5 AGAIN, QUICKLY, THEN PTT: the key goes out on +5, or not at all. OmniRig drops the
/// last +5 while it still reads the first. It is held for the reading, and refused when that never
/// comes: then nothing keys until the split is settled.
#[test]
fn a_split_stepped_up_and_back_keys_the_dial_it_was_answered_for_or_nothing() {
    for (what, poll, kept) in [
        ("the usual poll", Some((500, 60)), true),
        ("a fast poll", Some((100, 20)), true),
        ("no poll", None, false),
    ] {
        let (every, answer) = poll.unwrap_or((100, 0));
        let m = DropOmni::polled_every(every, answer);
        let (b, _w) = m.backend();
        assert!(press(&b, 14_205_000), "{what}: +5");
        std::thread::sleep(Duration::from_millis(every + answer + 50));
        if poll.is_none() {
            m.stop_polling();
        }
        assert!(press(&b, 14_210_000), "{what}: +10");
        assert_eq!(press(&b, 14_205_000), kept, "{what}: back to +5");
        assert_eq!(reply("T 1", &b) == OK, kept, "{what}: keyed");
        let on = m.keyed_on.lock().unwrap().clone();
        assert!(on.iter().all(|&hz| hz == 14_205_000), "{what}: {on:?}");
        assert_eq!(reply("T 0", &b), OK, "{what}: an unkey always goes");
        if !kept {
            // Split off settles it, and a key is simplex on the receive dial.
            assert_eq!(reply("S 0 VFOA", &b), OK);
            assert_eq!(reply("T 1", &b), OK);
            assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000]);
        }
    }
}

/// The receive dial, on a rig file that writes VFO A by its own command: up and back inside a poll
/// ends on the dial that was answered as done, and one OmniRig would drop for good is refused.
#[test]
fn a_dial_stepped_up_and_back_ends_where_it_was_answered() {
    let m = DropOmni::polled_every(500, 60);
    let (b, _w) = m.backend();
    for hz in [14_076_000, 14_074_000, 14_076_000] {
        assert_eq!(reply(&format!("F {hz}"), &b), OK);
        assert_eq!(m.radio().a, hz);
    }
    std::thread::sleep(Duration::from_millis(600));
    m.stop_polling();
    assert_eq!(reply("F 14074000", &b), OK);
    assert_eq!(reply("F 14076000", &b), "RPRT -1\n");
    assert!(b.dial_refusal().unwrap().contains("not read"));
    // With the general dial command OmniRig skips nothing, so nothing waits.
    let m = DropOmni::polled_every(500, 60);
    m.params.lock().unwrap().writeable = Some(param::PM_FREQ);
    m.stop_polling();
    let (b, _w) = m.backend();
    let asked = Instant::now();
    for hz in [14_076_000, 14_074_000] {
        assert_eq!(reply(&format!("F {hz}"), &b), OK);
        assert_eq!(m.radio().a, hz);
    }
    assert!(asked.elapsed() < Duration::from_secs(1));
}

/// ⭐ OMNIRIG'S POLL MAY BE AS SLOW AS 2000 ms, AND THE ANSWER COMES LATER STILL. A write that long
/// after the one before it, the reading still old, is not answered as done.
#[test]
fn a_reading_two_seconds_behind_is_still_behind() {
    let behind = Duration::from_millis(2_100);
    // Split off, then on.
    let m = DropOmni::polled_every(100, 0);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_075_000));
    std::thread::sleep(Duration::from_millis(150));
    m.stop_polling();
    assert_eq!(reply("S 0 VFOA", &b), OK);
    age(&b, behind);
    assert!(!press(&b, 14_075_000), "split on, dropped");
    // …nor one later still: what was dropped is never called done because time has passed.
    age(&b, SETTLE);
    assert_ne!(reply("S 1 VFOB", &b), OK, "split on, dropped later");
    // Split on, then off.
    let m = DropOmni::polled_every(100, 0);
    m.stop_polling();
    let (b, _w) = m.backend();
    assert!(press(&b, 14_075_000));
    age(&b, behind);
    assert_ne!(reply("S 0 VFOA", &b), OK, "split off, dropped");
    assert!(m.radio().split);
    // The transmit dial, up and back.
    let m = DropOmni::polled_every(100, 0);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_075_000));
    std::thread::sleep(Duration::from_millis(150));
    m.stop_polling();
    assert!(press(&b, 14_076_000));
    age(&b, behind);
    assert!(!press(&b, 14_075_000), "the transmit dial, dropped");
    // The receive dial after an over, on a radio whose one reading follows the transmitter.
    let m = DropOmni::polled_every(100, 0);
    m.freq_follows_tx.store(true, Ordering::Relaxed);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_075_000));
    *locked(&b.last_tx) = Some(Instant::now());
    assert_eq!(reply("T 1", &b), OK);
    std::thread::sleep(Duration::from_millis(150));
    m.stop_polling();
    assert_eq!(reply("T 0", &b), OK);
    age(&b, behind);
    assert_eq!(reply("f", &b), "14074000\n", "the transmit dial, read");
}

/// Once OmniRig has read a write back, a dial it shows after that is the radio's own: one put back by
/// hand is taken at once, and asking for it again is no drop.
#[test]
fn a_dial_put_back_at_the_radio_after_a_write_was_read_is_the_radios_own() {
    let m = DropOmni::polled_every(50, 0);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_205_000));
    std::thread::sleep(Duration::from_millis(80));
    assert_eq!(reply("F 14200000", &b), OK);
    assert!(press(&b, 14_210_000));
    std::thread::sleep(Duration::from_millis(80));
    b.confirm();
    m.change(None, |v| (v.a, v.b) = (14_074_000, 14_205_000));
    std::thread::sleep(Duration::from_millis(80));
    assert_eq!(reply("f", &b), "14074000\n");
    let asked = Instant::now();
    assert!(press(&b, 14_205_000));
    assert!(asked.elapsed() < Duration::from_millis(500), "held");
    assert_eq!((m.radio().a, m.radio().b), (14_074_000, 14_205_000));
}

/// The radio went off line and came back: the reading is from before that, however long it was.
#[test]
fn a_reading_from_before_the_radio_went_off_line_is_still_behind() {
    let m = DropOmni::polled_every(100, 0);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_075_000));
    std::thread::sleep(Duration::from_millis(150));
    m.stop_polling();
    assert!(press(&b, 14_076_000));
    m.offline.store(true, Ordering::Relaxed);
    assert_eq!(reply("f", &b), "0\n");
    age(&b, Duration::from_secs(60));
    m.offline.store(false, Ordering::Relaxed);
    // The pair alone: an `S 1` ahead of it would send the last pair again, and start the wait anew.
    assert_ne!(reply("I 14075000", &b), OK);
}

/// ⭐ A SPLIT CHANGE ASKED FOR WHILE THE RADIO TRANSMITS GOES OUT WHEN IT STOPS, as another program on
/// the port asks for it: split on, off and the transmit dial, only the last one, keyed through the
/// shim, on another line, or at the radio. It is answered as done and nothing moves meanwhile. An
/// unkey never waits for it, and no key goes ahead of it.
#[test]
fn a_split_change_during_a_transmission_goes_out_when_it_ends() {
    for keyed_by in ["the shim", "another line", "the radio"] {
        for (standing, asked, after) in [
            (true, vec!["I 14210000", "I 14215000"], (14_215_000, true)),
            (true, vec!["S 0 VFOA"], (14_205_000, false)),
            (false, vec!["S 1 VFOB", "I 14210000"], (14_210_000, true)),
            (false, vec!["I 14210000", "S 1 VFOB"], (14_210_000, true)),
            (true, vec!["S 0 VFOA", "I 14210000"], (14_210_000, true)),
            (true, vec!["I 14210000", "S 0 VFOA"], (14_205_000, false)),
        ] {
            let what = format!("{keyed_by}: {asked:?}");
            let m = DropOmni::polled_every(50, 0);
            let (b, _w) = m.backend();
            assert!(press(&b, 14_205_000));
            std::thread::sleep(Duration::from_millis(100));
            if !standing {
                assert_eq!(reply("S 0 VFOA", &b), OK);
                std::thread::sleep(Duration::from_millis(100));
            }
            match keyed_by {
                "the shim" => assert_eq!(reply("T 1", &b), OK),
                "another line" => b.on_air.store(true, Ordering::Relaxed),
                _ => m.change(None, |v| v.keyed = true),
            }
            std::thread::sleep(Duration::from_millis(100));
            let before = m.radio();
            for line in &asked {
                assert_eq!(reply(line, &b), OK, "{what}");
            }
            b.send_held_split();
            assert_eq!(m.radio(), before, "{what}: sent during the transmission");
            let up = Instant::now();
            assert_eq!(reply("T 0", &b), OK, "{what}");
            assert!(up.elapsed() < Duration::from_millis(500), "{what}: waited");
            b.on_air.store(false, Ordering::Relaxed);
            std::thread::sleep(Duration::from_millis(100));
            assert_ne!(reply("T 1", &b), OK, "{what}: keyed ahead of it");
            b.send_held_split();
            let v = m.radio();
            assert_eq!((v.b, v.split), after, "{what}");
            assert_eq!(reply("T 1", &b), OK, "{what}: keyed after it");
            let tx = if after.1 { after.0 } else { 14_074_000 };
            assert_eq!(m.keyed_on.lock().unwrap().last(), Some(&tx), "{what}");
        }
    }
}

/// What cannot be done is refused when it is asked for, transmitting or not: a radio off line, and
/// split on a rig file that has no way to it. One asked for after the key went up replaces the one
/// kept, and the daemon sends the kept one by itself.
#[test]
fn a_split_change_during_a_transmission_is_refused_where_it_cannot_be_done() {
    let m = DropOmni::polled_every(50, 0);
    let (b, _w) = m.backend();
    assert_eq!(reply("T 1", &b), OK);
    m.offline.store(true, Ordering::Relaxed);
    assert_ne!(reply("I 14210000", &b), OK);
    m.offline.store(false, Ordering::Relaxed);
    m.params.lock().unwrap().writeable = Some(param::PM_FREQA);
    for line in ["S 1 VFOB", "I 14210000"] {
        assert_ne!(reply(line, &b), OK, "{line}");
    }
    *m.params.lock().unwrap() = ft1000mp();
    assert_eq!(reply("I 14210000", &b), OK);
    assert_eq!(reply("T 0", &b), OK);
    assert!(press(&b, 14_205_000));
    b.send_held_split();
    assert_eq!(m.radio().b, 14_205_000);

    let m = DropOmni::polled_every(50, 0);
    let client = m.clone();
    let d = OmniDaemon::start_with(
        Box::new(move || Ok(Box::new(client) as Box<dyn OmniRigClient>)),
        RigSlot::Rig1,
        0,
    )
    .unwrap();
    assert_eq!(reply("T 1", d.backend.as_ref()), OK);
    assert_eq!(reply("I 14210000", d.backend.as_ref()), OK);
    std::thread::sleep(Duration::from_millis(200));
    assert!(!m.radio().split);
    assert_eq!(reply("T 0", d.backend.as_ref()), OK);
    std::thread::sleep(Duration::from_millis(300));
    assert!(m.radio().split && m.radio().b == 14_210_000);
}

/// ⛔ NOTHING WAITS IN FRONT OF AN UNKEY. With a key down, here or on another line, a split write is
/// answered at once; and one already waiting on OmniRig's reading gives up when a key goes down, and
/// never holds up an unkey.
#[test]
fn no_write_is_held_while_a_key_is_down_and_an_unkey_never_waits() {
    let held = || {
        let m = DropOmni::polled_every(100, 0);
        let (b, w) = m.backend();
        assert!(press(&b, 14_205_000));
        std::thread::sleep(Duration::from_millis(150));
        m.stop_polling();
        assert!(press(&b, 14_210_000));
        (m, Arc::new(b), w)
    };
    let soon = Duration::from_millis(1_000);
    for line in ["this shim", "another line"] {
        let (_m, b, _w) = held();
        if line == "this shim" {
            assert_eq!(reply("T 1", b.as_ref()), OK);
        } else {
            b.on_air.store(true, Ordering::Relaxed);
        }
        let asked = Instant::now();
        assert_eq!(reply("I 14205000", b.as_ref()), OK, "{line}");
        assert!(asked.elapsed() < soon, "{line}: held");
    }
    let (m, b, _w) = held();
    let writer = {
        let b = b.clone();
        std::thread::spawn(move || (reply("I 14205000", b.as_ref()), Instant::now()))
    };
    std::thread::sleep(Duration::from_millis(200));
    let asked = Instant::now();
    assert_eq!(reply("T 0", b.as_ref()), OK);
    assert!(asked.elapsed() < soon, "the unkey waited");
    assert_eq!(reply("T 1", b.as_ref()), OK);
    let (answer, done) = writer.join().unwrap();
    assert_ne!(answer, OK);
    assert!(done.saturating_duration_since(asked) < soon, "still held");
    assert_eq!(*m.keyed_on.lock().unwrap(), [14_210_000]);
}

/// Asked again for the dial the radio already reads on, the shim writes nothing, so a key after it
/// goes at once and RIT stays on. A VFO B moved at the radio is put back first.
#[test]
fn the_split_dial_asked_for_again_is_written_only_when_the_radio_is_not_on_it() {
    let m = DropOmni::polled_every(50, 0);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_205_000));
    std::thread::sleep(Duration::from_millis(100));
    m.radio_log.lock().unwrap().clear();
    assert_eq!(reply("I 14205000", &b), OK);
    assert!(m.radio_log.lock().unwrap().is_empty());
    for change in [(|v: &mut Vfos| v.b = 14_250_000) as fn(&mut Vfos), |v| {
        v.split = false
    }] {
        m.change(None, change);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(reply("I 14205000", &b), OK);
        let v = m.radio();
        assert_eq!((v.a, v.b, v.split), (14_074_000, 14_205_000, true));
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// The daemon on `slot`, started as the radio loop starts it on every (re)connect.
fn daemon_on(m: &Arc<DropOmni>, slot: RigSlot) -> OmniDaemon {
    let client = m.clone();
    OmniDaemon::start_on_slot(
        Box::new(move || Ok(Box::new(client) as Box<dyn OmniRigClient>)),
        slot,
        0,
    )
    .unwrap()
}

/// ⭐ A RECONNECT INSIDE ONE OMNIRIG POLL. OmniRig's polled copy of the radio outlives Nexus's
/// connection to it (Test CAT, a settings change, a CAT recovery), so what was sent to the slot
/// before must still count: +5 read by the poll, +10 sent, a new connection, +5 again is held for
/// the reading, and no key goes out on +10 with the screen on +5.
#[test]
fn a_reconnect_inside_one_poll_keeps_what_omnirig_may_drop() {
    let m = DropOmni::polled_every(500, 60);
    {
        let d = daemon_on(&m, RigSlot::Rig2);
        assert!(press(&d.backend, 14_205_000));
        std::thread::sleep(Duration::from_millis(700));
        m.stop_polling(); // OmniRig reads +5 and no more
        assert!(press(&d.backend, 14_210_000));
    }
    let d = daemon_on(&m, RigSlot::Rig2);
    let answered = press(&d.backend, 14_205_000);
    let key = reply("T 1", d.backend.as_ref());
    let on = m.keyed_on.lock().unwrap().clone();
    assert!(
        !answered || on.iter().all(|&hz| hz == 14_205_000),
        "answered done for 14205000, keyed on {on:?}"
    );
    assert!(
        key != OK || on == [14_205_000] || (!answered && on == [14_210_000]),
        "{on:?}"
    );
    // One memory per OmniRig slot: the other slot is another radio.
    assert!(Arc::ptr_eq(
        &slot_memory(RigSlot::Rig2),
        &slot_memory(RigSlot::Rig2)
    ));
    assert!(!Arc::ptr_eq(
        &slot_memory(RigSlot::Rig1),
        &slot_memory(RigSlot::Rig2)
    ));
}

/// Where a key after a split TX dial asked for at `asked` goes out: on the dial the asker believes,
/// which is `asked_hz` only when the answer was `RPRT 0` within the radio loop's deadline, else the
/// one before (`before_hz`), or not at all.
fn keys_where_believed(
    m: &DropOmni,
    b: &OmniBackend,
    answer: (String, Instant),
    asked: Instant,
    (asked_hz, before_hz): (u64, u64),
) {
    let (answer, at) = answer;
    let in_time = at.duration_since(asked) < ANSWER_BY;
    let believed = if answer == OK && in_time {
        asked_hz
    } else {
        before_hz
    };
    let key = reply("T 1", b);
    let on = m.keyed_on.lock().unwrap().clone();
    assert!(
        key != OK || on.last() == Some(&believed),
        "answered {answer:?} after {:?}, keyed on {on:?}, believed {believed}",
        at.duration_since(asked)
    );
    let _ = reply("T 0", b);
}

/// ⭐ A WRITE THE RADIO LOOP HAS GIVEN UP ON NEVER GOES OUT AFTERWARDS. It waits 2.5 s for these
/// answers; a write that reaches the radio later moves it while Nexus believes it did not.
/// (1) Queued behind another program's held write, then held itself: refused at its own deadline.
#[test]
fn a_write_queued_and_held_past_the_loops_deadline_is_never_sent() {
    let m = DropOmni::polled_every(100, 0);
    let (b, _w) = m.backend();
    let b = Arc::new(b);
    assert!(press(&b, 14_205_000));
    std::thread::sleep(Duration::from_millis(150));
    m.stop_polling();
    assert!(press(&b, 14_210_000));
    // Another program on the port steps back to +5, which OmniRig would drop: held.
    let other = {
        let b = b.clone();
        std::thread::spawn(move || reply("I 14205000", b.as_ref()))
    };
    std::thread::sleep(Duration::from_millis(100));
    // Nexus asks the same while that one waits, and OmniRig reads the radio again only later.
    let poll = {
        let m = m.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(2_900));
            m.poll_again(50);
        })
    };
    let asked = Instant::now();
    let answer = reply("I 14205000", b.as_ref());
    let at = Instant::now();
    let _ = other.join();
    poll.join().unwrap();
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(moved_after(&m, asked + ANSWER_BY), 0, "answered {answer:?}");
    keys_where_believed(&m, &b, (answer, at), asked, (14_205_000, 14_210_000));
}

/// How often the radio moved after `t`.
fn moved_after(m: &DropOmni, t: Instant) -> usize {
    let states = m.states.lock().unwrap();
    states.iter().filter(|(when, _)| *when > t).count()
}

/// (2) Held, then let go by the reading just in time, but OmniRig slow over the params ahead of the
/// write: the COM thread itself does not send it once the deadline has passed.
#[test]
fn a_write_that_reaches_the_com_thread_after_its_deadline_is_not_sent() {
    let m = DropOmni::polled_every(100, 0);
    let (b, _w) = m.backend();
    assert!(press(&b, 14_205_000));
    std::thread::sleep(Duration::from_millis(150));
    m.stop_polling();
    assert!(press(&b, 14_210_000));
    let poll = {
        let m = m.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(1_900));
            *m.slow_params.lock().unwrap() = Duration::from_millis(700);
            m.poll_again(20);
        })
    };
    let asked = Instant::now();
    let answer = reply("I 14205000", &b);
    let at = Instant::now();
    poll.join().unwrap();
    *m.slow_params.lock().unwrap() = Duration::ZERO;
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(moved_after(&m, asked + ANSWER_BY), 0, "answered {answer:?}");
    keys_where_believed(&m, &b, (answer, at), asked, (14_205_000, 14_210_000));
}

/// (3) OmniRig too slow to answer within the call budget: the asker hears no, and the write the COM
/// thread still had queued is not sent after that.
#[test]
fn a_write_whose_call_ran_out_of_time_is_not_sent_later() {
    let m = DropOmni::polled_every(50, 0);
    let (b, _w) = m.backend();
    *m.slow_params.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
    let asked = Instant::now();
    let answer = reply("I 14205000", &b);
    let at = Instant::now();
    *m.slow_params.lock().unwrap() = Duration::ZERO;
    std::thread::sleep(Duration::from_millis(600));
    assert_ne!(answer, OK);
    assert_eq!(m.radio().b, 7_000_000, "sent after the answer said no");
    keys_where_believed(&m, &b, (answer, at), asked, (14_205_000, 14_074_000));
}

/// (4) The write went out, but its answer did not come in time: a COM call that hangs past the call
/// budget, or a held write sent just in time whose answer comes past the loop's deadline. No key
/// until a split write settles where the radio transmits.
#[test]
fn a_split_write_that_went_out_unanswered_keys_nothing_until_settled() {
    for case in ["a call past its budget", "an answer past the deadline"] {
        let m = DropOmni::polled_every(50, 0);
        let (b, _w) = m.backend();
        let before = if case == "a call past its budget" {
            *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
            14_074_000
        } else {
            assert!(press(&b, 14_205_000));
            std::thread::sleep(Duration::from_millis(100));
            m.stop_polling();
            assert!(press(&b, 14_210_000));
            *m.slow_write.lock().unwrap() = Duration::from_millis(700);
            let m = m.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1_900));
                m.poll_again(20);
            });
            14_210_000
        };
        let asked = Instant::now();
        let answer = reply("I 14205000", &b);
        let at = Instant::now();
        std::thread::sleep(Duration::from_millis(600));
        assert_eq!(m.radio().b, 14_205_000, "{case}: the write did go out");
        keys_where_believed(&m, &b, (answer, at), asked, (14_205_000, before));
        // Settled by a split write taken in time.
        assert!(press(&b, 14_205_000), "{case}");
        assert_eq!(reply("T 1", &b), OK, "{case}");
        assert_eq!(
            m.keyed_on.lock().unwrap().last(),
            Some(&14_205_000),
            "{case}"
        );
        let _ = reply("T 0", &b);
    }
}

/// Held behind a reading that has not caught up, let go at 1.9 s and slow over the write itself: a
/// split write whose answer comes past what the radio loop waits for. The radio has split on, VFO B on
/// +5, before it is asked; `line` is then sent and answered late.
fn answered_late(line: &str) -> (Arc<DropOmni>, OmniBackend, OmniWorker, String, Duration) {
    let m = DropOmni::polled_every(50, 0);
    let (b, w) = m.backend();
    if line.starts_with('S') {
        std::thread::sleep(Duration::from_millis(60));
        m.stop_polling(); // OmniRig reads split off and no more
        assert!(press(&b, 14_205_000));
    } else {
        assert!(press(&b, 14_205_000));
        std::thread::sleep(Duration::from_millis(100));
        m.stop_polling(); // …reads +5 and no more
        assert!(press(&b, 14_210_000));
    }
    *m.slow_write.lock().unwrap() = Duration::from_millis(700);
    let poll = {
        let m = m.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(1_900));
            m.poll_again(20);
        })
    };
    let asked = Instant::now();
    let answer = reply(line, &b);
    let took = asked.elapsed();
    poll.join().unwrap();
    std::thread::sleep(Duration::from_millis(300));
    (m, b, w, answer, took)
}

/// ⭐ A SPLIT TX DIAL ANSWERED `RPRT 0` LATER THAN THE RADIO LOOP MAY HAVE WAITED, AND TAKEN BY IT: the
/// loop then sends `I` alone before every Phone or CW key (`omnirig_split_before_key`), OmniRig reads
/// the radio on that dial, and the key goes at the first press, on it. It was refused at every press
/// until a QSY.
#[test]
fn a_late_yes_on_the_split_dial_keys_at_the_next_phone_press() {
    let (m, b, _w, answer, took) = answered_late("I 14205000");
    assert_eq!(answer, OK, "scene: answered yes, after {took:?}");
    assert!(took >= ANSWER_BY, "scene: late, after {took:?}");
    assert!(
        locked(&b.sent).tx_dial_unknown,
        "scene: where it transmits is not known"
    );
    assert_eq!((m.radio().b, m.radio().split), (14_205_000, true));
    for press in 1..=2 {
        assert_eq!(reply("I 14205000", &b), OK, "press {press}");
        assert_eq!(reply("T 1", &b), OK, "press {press}");
        assert_eq!(reply("T 0", &b), OK);
    }
    assert_eq!(*m.keyed_on.lock().unwrap(), [14_205_000, 14_205_000]);
}

/// ⭐ A SPLIT OFF THAT WENT OUT NEVER HOLDS A KEY: with split off, VFO B does not transmit. Answered yes
/// too late, or no after it went out (a call past its budget), the radio is simplex and keys on the
/// receive dial. Both were refused, the first until a split write was taken.
#[test]
fn a_split_off_that_went_out_never_holds_a_key() {
    let (m, b, _w, answer, took) = answered_late("S 0 VFOA");
    assert_eq!(answer, OK, "scene: answered yes, after {took:?}");
    assert!(took >= ANSWER_BY, "scene: late, after {took:?}");
    let m2 = DropOmni::polled_every(50, 0);
    let (b2, _w2) = m2.backend();
    assert!(press(&b2, 14_205_000));
    std::thread::sleep(Duration::from_millis(100));
    *m2.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
    assert_ne!(
        reply("S 0 VFOA", &b2),
        OK,
        "scene: no answer within the call budget"
    );
    std::thread::sleep(Duration::from_millis(600));
    for (what, m, b) in [("late yes", &m, &b), ("call past its budget", &m2, &b2)] {
        assert!(!m.radio().split, "{what}: scene, the split off went out");
        assert_eq!(reply("T 1", b), OK, "{what}");
        assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000], "{what}");
        assert_eq!(reply("T 0", b), OK);
    }
}

/// ⭐ OMNIRIG.EXE RESTARTED WITH A WRITE STILL IN ITS QUEUE: the new one reads the radio afresh, so what
/// was sent to the old one says nothing about its copy, and the dial shown is the radio's. Only what
/// the radio itself may do outlives it: a split whose transmit dial is unknown still keys nothing. A
/// reconnect Nexus makes with OmniRig still running keeps it all
/// (`a_reconnect_inside_one_poll_keeps_what_omnirig_may_drop`).
#[test]
fn an_omnirig_restart_forgets_what_the_old_one_was_sent() {
    let start = |m: &Arc<DropOmni>, mem: &Arc<Mutex<Sent>>| {
        let client = m.clone();
        OmniDaemon::start_remembering(
            Box::new(move || Ok(Box::new(client) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
            mem.clone(),
        )
        .unwrap()
    };
    for unknown in [false, true] {
        let mem: Arc<Mutex<Sent>> = Arc::default();
        let m1 = DropOmni::polled_every(100, 0);
        {
            let d = start(&m1, &mem);
            assert_eq!(reply("F 14076000", d.backend.as_ref()), OK);
            locked(&mem).tx_dial_unknown = unknown;
            m1.gone.store(true, Ordering::Relaxed);
            assert_eq!(
                reply("f", d.backend.as_ref()),
                "0\n",
                "the old one answers nothing"
            );
        }
        // The new OmniRig.exe reads the radio, which never got the write.
        let m2 = DropOmni::polled_every(100, 0);
        let d = start(&m2, &mem);
        std::thread::sleep(Duration::from_millis(250));
        assert_eq!(
            reply("f", d.backend.as_ref()),
            "14074000\n",
            "unknown {unknown}"
        );
        let key = reply("T 1", d.backend.as_ref());
        assert_eq!(key == OK, !unknown, "unknown {unknown}: {key:?}");
    }
}

/// ⭐ AN ANSWER IS JUDGED AGAINST WHEN THE RADIO LOOP CAN NO LONGER BE SURE TO HAVE IT, NOT WHEN IT
/// STOPS WAITING. The loop's 2.5 s starts at its write and the shim's at the line it read, and the
/// answer still has to travel back: an answer the shim gives just short of 2.5 s can reach a loop that
/// has given up, which then shows simplex while the radio has the split. So a split write that went
/// out and was answered inside the last [`ANSWER_MARGIN`] counts as unanswered.
#[test]
fn a_split_write_answered_just_short_of_the_loops_deadline_counts_as_late() {
    let went_out = |ago: Duration| {
        let go = Go::new(true);
        let go = Go {
            asked: Instant::now().checked_sub(ago).unwrap(),
            ..go
        };
        go.state.store(Go::SENT, Ordering::Relaxed);
        go
    };
    assert!(
        !went_out(Duration::from_millis(2_300)).lost(true),
        "in time"
    );
    assert!(
        went_out(Duration::from_millis(2_450)).lost(true),
        "inside the margin"
    );
    assert!(
        went_out(Duration::from_millis(2_600)).lost(true),
        "past the deadline"
    );
    assert!(
        went_out(Duration::from_millis(100)).lost(false),
        "answered no"
    );
}

/// ⭐ A SPLIT ON THAT WENT OUT AND WAS ANSWERED NO (its call ran past the budget), THEN A SPLIT OFF
/// INSIDE ONE OMNIRIG POLL: OmniRig still reads split off, so it would drop the split off and say it was
/// done, and the radio would key VFO B on another band while every asker believes simplex. The split
/// off is not called done and nothing keys until OmniRig has read the radio; then the split off is
/// taken and the key goes out on the receive dial. The same for the split TX dial sent alone (`I`, as
/// an FT over sends it), whose `SetSplitMode` turns split on.
#[test]
fn a_split_on_answered_no_after_it_went_out_is_never_undone_by_a_split_off_omnirig_drops() {
    for first in ["S 1 VFOB", "I 14205000"] {
        let m = DropOmni::polled_every(50, 0);
        let (b, _w) = m.backend();
        std::thread::sleep(Duration::from_millis(100));
        m.stop_polling(); // OmniRig reads split off and no more: one poll
        *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(200);
        assert_ne!(reply(first, &b), OK, "{first}: scene, answered no");
        let off = reply("S 0 VFOA", &b);
        let key = reply("T 1", &b);
        assert_eq!(reply("T 0", &b), OK, "{first}: an unkey always goes");
        assert!(m.radio().split, "{first}: scene, the split went out");
        let on = m.keyed_on.lock().unwrap().clone();
        assert!(
            on.is_empty(),
            "{first}: {key:?}, keyed on {on:?}, split off {off:?}"
        );
        assert_ne!(off, OK, "{first}: a split off OmniRig drops is called done");
        // OmniRig reads the radio: the split off a settle sends is taken, and the key is simplex.
        m.poll_again(20);
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(reply("S 0 VFOA", &b), OK, "{first}");
        assert!(!m.radio().split, "{first}");
        assert_eq!(reply("T 1", &b), OK, "{first}");
        assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000], "{first}");
        assert_eq!(reply("T 0", &b), OK);
    }
}

/// ⭐ A SPLIT OFF THAT WENT OUT AND WAS ANSWERED NO LETS THE NEXT ONE END A SPLIT WHOSE TRANSMIT DIAL
/// WAS UNKNOWN: with split off, VFO B does not transmit, so a simplex radio is refused only until the
/// radio loop's resend is answered. The split on before it was answered no after going out, or yes too
/// late; either way the radio was in split when the split off went out. The resend used to be held
/// behind the split on noted before it, for up to half a minute. The split off answered no ends
/// nothing by itself: OmniRig may yet fail it
/// (`a_split_off_omnirig_fails_after_its_budget_keys_nothing_until_one_is_taken`).
#[test]
fn a_split_off_that_went_out_unanswered_ends_an_unknown_split() {
    for first in ["answered no", "answered yes too late"] {
        let m = DropOmni::polled_every(50, 0);
        let (b, _w) = m.backend();
        if first == "answered no" {
            std::thread::sleep(Duration::from_millis(100));
            *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(200);
            assert_ne!(reply("S 1 VFOB", &b), OK, "scene");
        } else {
            assert!(press(&b, 14_205_000));
            std::thread::sleep(Duration::from_millis(150));
            m.stop_polling(); // OmniRig reads split on and no more
            assert_eq!(reply("S 0 VFOA", &b), OK);
            // Split on, held behind that reading, let go at 1.9 s and slow over the write.
            *m.slow_write.lock().unwrap() = Duration::from_millis(700);
            let poll = {
                let m = m.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(1_900));
                    m.poll_again(20);
                })
            };
            let asked = Instant::now();
            assert_eq!(reply("S 1 VFOB", &b), OK, "scene");
            assert!(asked.elapsed() >= ANSWER_BY, "scene: late");
            poll.join().unwrap();
        }
        std::thread::sleep(Duration::from_millis(300));
        assert!(m.radio().split, "{first}: scene, split on at the radio");
        assert!(locked(&b.sent).tx_dial_unknown, "{first}: scene, marked");
        *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(200);
        assert_ne!(reply("S 0 VFOA", &b), OK, "{first}: scene, answered no");
        std::thread::sleep(Duration::from_millis(300));
        assert!(!m.radio().split, "{first}: scene, the split off went out");
        // The radio loop sends a split off it has no answer to again; that one is not held.
        assert_eq!(reply("S 0 VFOA", &b), OK, "{first}: the resend");
        let key = reply("T 1", &b);
        assert_eq!(reply("T 0", &b), OK);
        assert_eq!(key, OK, "{first}: a simplex radio refused");
        assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000], "{first}");
    }
}

/// ⭐ A SPLIT OFF THAT WENT OUT, RAN PAST ITS BUDGET AND THAT OMNIRIG THEN FAILED, ENDS NOTHING: the
/// radio may still be in split on a VFO B nobody asked for, so no key is taken from any program on the
/// port until a split off is answered yes. The radio loop sends one again every 2 s by itself.
#[test]
fn a_split_off_omnirig_fails_after_its_budget_keys_nothing_until_one_is_taken() {
    let m = DropOmni::polled_every(50, 0);
    let (b, _w) = m.backend();
    std::thread::sleep(Duration::from_millis(100));
    *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
    assert_ne!(reply("S 1 VFOB", &b), OK, "scene: answered no");
    std::thread::sleep(Duration::from_millis(600));
    assert!(m.radio().split && locked(&b.sent).tx_dial_unknown, "scene");
    *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
    m.fail_split.store(true, Ordering::Relaxed);
    assert_ne!(reply("S 0 VFOA", &b), OK, "scene: answered no");
    std::thread::sleep(Duration::from_millis(600));
    assert!(
        m.radio().split,
        "scene: the split off never reached the radio"
    );
    let key = reply("T 1", &b);
    assert_eq!(reply("T 0", &b), OK, "an unkey always goes");
    let on = m.keyed_on.lock().unwrap().clone();
    assert!(
        on.is_empty(),
        "{key:?}: keyed on {on:?}, the radio in split"
    );
    // The split off sent again is taken: simplex, and the key goes out on the receive dial.
    assert_eq!(reply("S 0 VFOA", &b), OK, "the resend");
    assert!(!m.radio().split);
    assert_eq!(reply("T 1", &b), OK);
    assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000]);
    assert_eq!(reply("T 0", &b), OK);
}

/// ⭐ A SPLIT GIVEN UP ON, THEN TURNED OFF AT THE RADIO, KEYS SIMPLEX: the PTT line offers that way out,
/// so it must work. It counts only once OmniRig has read the radio in the split and then off: a reading
/// of off that may still be from before the split on (OmniRig has not read the radio since) is no
/// proof, and keys nothing, however long it lasts.
#[test]
fn a_split_given_up_on_then_turned_off_at_the_radio_keys_simplex_once_omnirig_reads_it() {
    let m = DropOmni::polled_every(50, 0);
    let d = daemon_on(&m, RigSlot::Rig1);
    let b = d.backend.as_ref();
    std::thread::sleep(Duration::from_millis(100));
    m.stop_polling(); // OmniRig reads split off and no more
    *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
    assert_ne!(reply("S 1 VFOB", b), OK, "scene: answered no");
    std::thread::sleep(Duration::from_millis(600));
    assert!(m.radio().split && locked(&b.sent).tx_dial_unknown, "scene");
    for wait in [0, 1_000] {
        std::thread::sleep(Duration::from_millis(wait));
        let key = reply("T 1", b);
        assert_eq!(reply("T 0", b), OK);
        assert_ne!(
            key, OK,
            "a reading from before the split on, after {wait} ms"
        );
    }
    // OmniRig reads the radio in split: still refused.
    m.poll_again(50);
    std::thread::sleep(Duration::from_millis(500));
    assert_ne!(reply("T 1", b), OK, "the radio reads in split");
    assert_eq!(reply("T 0", b), OK);
    assert!(m.keyed_on.lock().unwrap().is_empty(), "keyed in split");
    // Split off at the front panel, read by OmniRig: the key goes out on the receive dial.
    m.change(None, |v| v.split = false);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(reply("T 1", b), OK, "a simplex radio refused");
    assert_eq!(reply("T 0", b), OK);
    assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000]);
    assert!(!locked(&b.sent).tx_dial_unknown);
}

/// OmniRig's `Split` is on or off only when it says so; anything else (`PM_UNKNOWN`: not read yet)
/// is no answer, never "off".
#[test]
fn omnirigs_split_reads_off_only_when_it_says_off() {
    assert_eq!(split_from_param(param::PM_SPLITON).ok(), Some(true));
    assert_eq!(split_from_param(param::PM_SPLITOFF).ok(), Some(false));
    for v in [0, param::PM_UNKNOWN, param::PM_SPLITON | param::PM_SPLITOFF] {
        assert!(split_from_param(v).is_err(), "{v:#x} read as an answer");
    }
}

/// The daemon as the radio loop starts it, on a slot memory the test holds.
fn daemon_remembering(m: &Arc<DropOmni>, mem: &Arc<Mutex<Sent>>) -> OmniDaemon {
    let client = m.clone();
    OmniDaemon::start_remembering(
        Box::new(move || Ok(Box::new(client) as Box<dyn OmniRigClient>)),
        RigSlot::Rig1,
        0,
        mem.clone(),
    )
    .unwrap()
}

/// A split on that went out and was answered no, read by OmniRig: the radio in split on VFO B
/// (7 MHz), its transmit dial unknown, the key refused.
fn split_given_up_on(m: &Arc<DropOmni>, b: &OmniBackend) {
    std::thread::sleep(Duration::from_millis(100));
    *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
    assert_ne!(reply("S 1 VFOB", b), OK, "scene: answered no");
    std::thread::sleep(Duration::from_millis(600));
    assert!(m.radio().split && locked(&b.sent).tx_dial_unknown, "scene");
    assert_ne!(reply("T 1", b), OK, "scene: refused");
    assert_eq!(reply("T 0", b), OK);
}

/// ⛔ A NEW OMNIRIG.EXE THAT HAS NOT READ THE SPLIT YET KEYS NOTHING ON VFO B. Restarted while Nexus
/// had no connection open (Test CAT, a settings change, a CAT recovery), no status read saw the old
/// one go, so what was sent to it still stands. The new one's `Split` is not read yet: that is no
/// reading of off. Once it reads the radio in split, still refused; split turned off at the radio
/// and read so, the key goes out on the receive dial.
#[test]
fn a_new_omnirig_that_has_not_read_the_split_keys_nothing_on_vfo_b() {
    let mem: Arc<Mutex<Sent>> = Arc::default();
    let m = DropOmni::polled_every(50, 0);
    {
        let d = daemon_remembering(&m, &mem);
        split_given_up_on(&m, d.backend.as_ref());
    }
    m.split_unread.store(true, Ordering::Relaxed);
    let d = daemon_remembering(&m, &mem);
    let b = d.backend.as_ref();
    let key = reply("T 1", b);
    assert_eq!(reply("T 0", b), OK, "an unkey always goes");
    let on = m.keyed_on.lock().unwrap().clone();
    assert!(
        on.is_empty(),
        "{key:?}: keyed on {on:?}, the radio in split"
    );
    m.split_unread.store(false, Ordering::Relaxed);
    std::thread::sleep(Duration::from_millis(300));
    assert_ne!(reply("T 1", b), OK, "the radio reads in split");
    assert_eq!(reply("T 0", b), OK);
    m.change(None, |v| v.split = false);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(reply("T 1", b), OK, "a simplex radio refused");
    assert_eq!(reply("T 0", b), OK);
    assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000]);
}

/// A split on (`split_on`: alone, or with its transmit dial) sent while OmniRig's `Split` is unread
/// or reads off; OmniRig's next reading is the off from before the split on reached the radio; then
/// a split off and a key. What the asker heard to the split off, whether the radio is in split, and
/// where the key went.
fn split_on_then_a_stale_off(split_on: &str, unread: bool) -> (String, bool, Vec<u64>) {
    let m = DropOmni::polled_every(50, 0);
    let (b, _w) = m.backend();
    std::thread::sleep(Duration::from_millis(100));
    m.stop_polling(); // OmniRig's copy: split off, from before the split on
    m.split_unread.store(unread, Ordering::Relaxed);
    assert_eq!(reply(split_on, &b), OK, "scene");
    assert!(m.radio().split, "scene: the split on reached the radio");
    m.split_unread.store(false, Ordering::Relaxed); // its first reading: the stale off
    let off = reply("S 0 VFOA", &b);
    std::thread::sleep(Duration::from_millis(200));
    let _ = reply("T 1", &b);
    assert_eq!(reply("T 0", &b), OK, "an unkey always goes");
    let split = m.radio().split;
    let on = m.keyed_on.lock().unwrap().clone();
    (off, split, on)
}

/// ⛔ A SPLIT ON SENT WHILE OMNIRIG HAS NOT READ THE SPLIT MAY STILL BE READ AS OFF FROM BEFORE IT.
/// A new OmniRig.exe's first reading of the split can be one taken before the split on reached the
/// radio, and OmniRig drops a split off against it. That split off is never answered yes with the
/// radio left in split, so no key goes out on VFO B while the asker believes simplex. The same as
/// when OmniRig read off at the split on (the control arms). Both ways a split on goes out: alone, and
/// with its transmit dial (the pair the radio loop sends again after an OmniRig restart).
#[test]
fn a_split_on_sent_while_omnirig_has_not_read_the_split_keeps_a_stale_off_from_proving_a_split_off()
{
    for split_on in ["S 1 VFOB", "I 14205000"] {
        for unread in [false, true] {
            let (off, split, on) = split_on_then_a_stale_off(split_on, unread);
            assert!(
                !(off == OK && split),
                "{split_on}, unread {unread}: the split off answered {off:?} with the radio in \
                 split; keyed on {on:?}"
            );
            assert_ne!(off, OK, "{split_on}, unread {unread}: keyed on {on:?}");
        }
    }
}

/// ⛔ A RIG FILE THAT READS SPLIT ONLY AS A VFO PAIR PROVES NO SPLIT OFF: OmniRig sets its `Split`
/// only from the `pmSplitOn`/`pmSplitOff` status flags, so with neither in the rig file its `Split`
/// is never the radio's, whatever it answers. Split turned off at the radio keys nothing.
#[test]
fn a_rig_file_that_reads_split_only_as_a_vfo_pair_proves_no_split_off() {
    let mem: Arc<Mutex<Sent>> = Arc::default();
    let m = DropOmni::polled_every(50, 0);
    m.params.lock().unwrap().readable = ft1000mp()
        .readable
        .map(|r| r & !(param::PM_SPLITON | param::PM_SPLITOFF));
    let d = daemon_remembering(&m, &mem);
    let b = d.backend.as_ref();
    split_given_up_on(&m, b);
    m.change(None, |v| v.split = false);
    std::thread::sleep(Duration::from_millis(300));
    let key = reply("T 1", b);
    assert_eq!(reply("T 0", b), OK);
    assert_ne!(key, OK, "a reading of off proved the split off");
    assert!(locked(&mem).tx_dial_unknown, "the mark was cleared");
}

/// ⛔ A SPLIT WRITE THAT LANDS WHILE A KEY READS THE SPLIT KEEPS ITS MARK. Split turned off at the
/// radio and read so would let the key go; between the key taking its record and OmniRig answering
/// the read, another program on the port sends split on, which runs past its budget, reaches the
/// radio and is noted unknown. OmniRig's answer is still the off from before it: the key is
/// refused.
#[test]
fn a_split_write_noted_while_a_key_reads_the_split_keeps_its_mark() {
    let mem: Arc<Mutex<Sent>> = Arc::default();
    let m = DropOmni::polled_every(50, 0);
    let d = daemon_remembering(&m, &mem);
    let b = d.backend.as_ref();
    split_given_up_on(&m, b);
    m.change(None, |v| v.split = false);
    std::thread::sleep(Duration::from_millis(300));
    m.stop_polling(); // OmniRig reads split off, and no more
    let (radio, memory) = (m.clone(), mem.clone());
    *m.at_split_read.lock().unwrap() = Some(Box::new(move || {
        // What the shim does for a split on that went out and ran past its budget.
        radio.change(Some("split true".into()), |v| v.split = true);
        let mut sent = locked(&memory);
        Written::note(&mut sent.split, true, Some(false));
        sent.tx_dial_unknown = true;
    }));
    let key = reply("T 1", b);
    assert_eq!(reply("T 0", b), OK);
    assert!(
        m.at_split_read.lock().unwrap().is_none(),
        "scene: the read ran"
    );
    assert!(m.radio().split, "scene: split on at the radio");
    let on = m.keyed_on.lock().unwrap().clone();
    assert!(
        on.is_empty(),
        "{key:?}: keyed on {on:?}, the radio in split"
    );
    assert!(locked(&mem).tx_dial_unknown, "the mark was cleared");
}

/// ⛔ A SPLIT OFF OMNIRIG FAILS LATE, WHILE ITS POLL IS STALLED, KEYS NOTHING. The split on before
/// it went out unanswered with OmniRig reading split off, and OmniRig has read nothing since; half
/// a minute on, the split off runs past its budget and OmniRig fails it. OmniRig's off is the one
/// it had when the split off went out, so it proves nothing. The same with the poll running
/// (OmniRig reads the radio in split).
#[test]
fn a_split_off_omnirig_fails_late_with_its_poll_stalled_keys_nothing() {
    for stalled in [true, false] {
        let m = DropOmni::polled_every(50, 0);
        let (b, _w) = m.backend();
        std::thread::sleep(Duration::from_millis(100));
        if stalled {
            m.stop_polling();
        }
        *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
        assert_ne!(reply("S 1 VFOB", &b), OK, "stalled {stalled}: scene");
        std::thread::sleep(Duration::from_millis(600));
        assert!(m.radio().split && locked(&b.sent).tx_dial_unknown, "scene");
        age(&b, DROP_WINDOW);
        *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(300);
        m.fail_split.store(true, Ordering::Relaxed);
        assert_ne!(reply("S 0 VFOA", &b), OK, "stalled {stalled}: scene");
        std::thread::sleep(Duration::from_millis(600));
        assert!(
            m.radio().split,
            "scene: the split off never reached the radio"
        );
        let key = reply("T 1", &b);
        assert_eq!(reply("T 0", &b), OK, "an unkey always goes");
        let on = m.keyed_on.lock().unwrap().clone();
        assert!(
            on.is_empty(),
            "stalled {stalled}: {key:?}: keyed on {on:?}, the radio in split"
        );
    }
}

/// ⭐ ONLY OMNIRIG.EXE ENDING FORGETS ITS COPY. A COM failure with the server still running (it turned
/// a call away while busy) says nothing about what it has polled, so a reconnect after it keeps what
/// was sent: +5 read, +10 sent, one failed status read, a new connection, then +5 again as an FT over
/// sends it (`I` alone, then `S 1`) is held for the reading, and no key goes out on +10. A server that
/// has gone still makes the next connection start afresh
/// (`an_omnirig_restart_forgets_what_the_old_one_was_sent`).
#[test]
fn a_com_failure_with_omnirig_still_running_keeps_what_it_may_drop() {
    let start = |m: &Arc<DropOmni>, mem: &Arc<Mutex<Sent>>| {
        let client = m.clone();
        OmniDaemon::start_remembering(
            Box::new(move || Ok(Box::new(client) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
            mem.clone(),
        )
        .unwrap()
    };
    let mem: Arc<Mutex<Sent>> = Arc::default();
    let m = DropOmni::polled_every(500, 60);
    {
        let d = start(&m, &mem);
        assert!(press(&d.backend, 14_205_000));
        std::thread::sleep(Duration::from_millis(700));
        m.stop_polling(); // OmniRig reads +5 and no more
        assert!(press(&d.backend, 14_210_000));
        m.busy.store(true, Ordering::Relaxed);
        assert_eq!(
            reply("f", d.backend.as_ref()),
            "0\n",
            "scene: a failed read"
        );
        m.busy.store(false, Ordering::Relaxed);
    }
    let d = start(&m, &mem);
    let dial = reply("I 14205000", d.backend.as_ref());
    let on = reply("S 1 VFOB", d.backend.as_ref());
    let _ = reply("T 1", d.backend.as_ref());
    let keyed = m.keyed_on.lock().unwrap().clone();
    assert!(
        keyed.iter().all(|&hz| hz == 14_205_000),
        "answered {dial:?} {on:?} for 14205000, keyed on {keyed:?}"
    );
}

/// The COM errors that mean OmniRig.exe itself has gone, and only those, forget OmniRig's copy: the
/// RPC server is unavailable, the object disconnected from its clients, or no longer connected.
/// A call turned away while the server is busy, or any other failure, does not.
#[test]
fn only_the_errors_of_a_server_that_has_gone_say_omnirig_ended() {
    for code in [0x8007_06BA, 0x8001_0108, 0x8004_01FD] {
        assert!(server_gone(code), "{code:08X}");
    }
    for code in [0x8001_0001, 0x8001_010A, 0x8000_4005, 0x8002_0009, 0] {
        assert!(!server_gone(code), "{code:08X}");
    }
}

/// ⛔ A SPLIT ON ANSWERED TOO LATE WHILE OMNIRIG HAS NOT READ THE SPLIT KEEPS A STALE OFF FROM
/// PROVING A SPLIT OFF. The split on runs past its budget (answered no) and reaches the radio after;
/// it is noted as still on its way. OmniRig's first reading of the split is then the off from before
/// it. The split off after that is never answered yes with the radio left in split, and no key goes
/// out on VFO B. The same with OmniRig reading off when the split on went out (the control arm).
#[test]
fn a_split_on_answered_too_late_while_omnirig_has_not_read_the_split_keeps_a_stale_off_from_proving_a_split_off(
) {
    for unread in [false, true] {
        let m = DropOmni::polled_every(50, 0);
        let (b, _w) = m.backend();
        std::thread::sleep(Duration::from_millis(100));
        m.stop_polling(); // OmniRig's copy: split off, from before the split on
        m.split_unread.store(unread, Ordering::Relaxed);
        *m.slow_write.lock().unwrap() = CALL_TIMEOUT + Duration::from_millis(200);
        assert_ne!(
            reply("S 1 VFOB", &b),
            OK,
            "unread {unread}: scene: answered no"
        );
        std::thread::sleep(Duration::from_millis(600));
        assert!(
            m.radio().split,
            "unread {unread}: scene: the late split on reached the radio"
        );
        assert!(
            locked(&b.sent).tx_dial_unknown,
            "unread {unread}: scene: marked unknown"
        );
        m.split_unread.store(false, Ordering::Relaxed); // its first reading: the stale off
        let off = reply("S 0 VFOA", &b);
        std::thread::sleep(Duration::from_millis(200));
        let key = reply("T 1", &b);
        assert_eq!(reply("T 0", &b), OK, "an unkey always goes");
        let split = m.radio().split;
        let on = m.keyed_on.lock().unwrap().clone();
        assert!(
            !(off == OK && split),
            "unread {unread}: the split off answered {off:?} with the radio in split; keyed on {on:?}"
        );
        assert!(
            on.iter().all(|&hz| hz == 14_074_000),
            "unread {unread}: {key:?}: keyed on {on:?}"
        );
    }
}

/// ⛔ A SPLIT OFF KEPT DURING A KEY ON ANOTHER LINE THAT THEN DOES NOT GO OUT KEYS NOTHING ON VFO B.
/// The radio is keyed where the shim does not own the line (its microphone, a paddle, another
/// program's PTT); a split off asked for meanwhile is kept and answered yes. After the key up it is
/// sent, and OmniRig fails it, or the radio is briefly off line. The radio stays in split while the
/// asker believes simplex, so where it transmits is unknown: the next key is refused, and a split off
/// answered yes ends that. The control: the kept split off goes out, and the key goes out simplex.
#[test]
fn a_split_off_kept_during_a_key_elsewhere_that_does_not_go_out_keys_nothing_on_vfo_b() {
    for how in ["goes out", "fails", "offline"] {
        let mem: Arc<Mutex<Sent>> = Arc::default();
        let m = DropOmni::polled_every(50, 0);
        let d = daemon_remembering(&m, &mem);
        let b = d.backend.as_ref();
        std::thread::sleep(Duration::from_millis(100));
        assert!(press(b, 14_205_000), "{how}: scene: split +5 taken");
        std::thread::sleep(Duration::from_millis(300));
        m.change(None, |v| v.keyed = true); // the radio's own microphone
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(
            reply("S 0 VFOA", b),
            OK,
            "{how}: scene: kept and answered yes"
        );
        std::thread::sleep(Duration::from_millis(300));
        match how {
            "fails" => m.fail_split.store(true, Ordering::Relaxed),
            "offline" => m.offline.store(true, Ordering::Relaxed),
            _ => {}
        }
        m.change(None, |v| v.keyed = false); // key up at the microphone
        std::thread::sleep(Duration::from_millis(800)); // the kept split off is sent
        m.offline.store(false, Ordering::Relaxed);
        std::thread::sleep(Duration::from_millis(300));
        assert!(locked(&b.held).is_none(), "{how}: scene: still kept");
        let split = m.radio().split;
        let key = reply("T 1", b);
        assert_eq!(reply("T 0", b), OK, "an unkey always goes");
        let on = m.keyed_on.lock().unwrap().clone();
        if how == "goes out" {
            assert!(!split, "{how}: the kept split off did not go out");
            assert_eq!(on, [14_074_000], "{how}: {key:?}");
            continue;
        }
        assert!(split, "{how}: scene: the split off never reached the radio");
        assert!(
            on.is_empty(),
            "{how}: {key:?}: keyed on {on:?} (VFO B) with the asker told split off"
        );
        assert_eq!(
            reply("S 0 VFOA", b),
            OK,
            "{how}: a split off asked for again"
        );
        assert!(!m.radio().split, "{how}");
        assert_eq!(
            reply("T 1", b),
            OK,
            "{how}: split off answered yes, still refused"
        );
        assert_eq!(reply("T 0", b), OK);
        assert_eq!(*m.keyed_on.lock().unwrap(), [14_074_000], "{how}");
    }
}
