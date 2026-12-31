//! AN OMNIRIG RADIO'S RANGE IS UNKNOWN TO THE ENGINE, as a native CI-V radio's is, never the wide
//! row the CAT broker's `\dump_state` carries for WSJT-X (135.7 kHz to 1.3 GHz). Checked through
//! the real `RadioLoop::step`, a `Rig` over TCP and Nexus's OmniRig shim in front of the COM
//! boundary's mock (`crate::omnirig::tests::MockOmni`): what the loop's capability probe hands the
//! engine.
use super::*;
use crate::omnirig::tests::MockOmni;
use crate::omnirig::{OmniDaemon, OmniRigClient, OmniStatus, RigSlot};

/// ⭐ THE SHIM DECLARES NO RANGE, so its `\dump_state` carries an empty RX list and the probe hands
/// the engine "unknown": every caller fails open and the radio answers for itself. The shim reads
/// no range through its COM boundary, so it has none to declare. It served the broker's wide row,
/// which the probe took as this radio's range, 2 m included whatever the radio. The pads and
/// preamps further down the same reply are the control.
#[test]
fn an_omnirig_radios_range_is_unknown_to_the_engine() {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    let settings = {
        let mut e = engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.rig_conn = "omnirig".into();
        s.ptt_method = "cat".into();
        e.apply_settings(s);
        e.settings().clone()
    };
    let mock = Arc::new(MockOmni::online());
    let daemon = OmniDaemon::start_with(
        Box::new(move || Ok(Box::new(mock) as Box<dyn OmniRigClient>)),
        RigSlot::Rig1,
        0,
    )
    .unwrap();
    let mut rig = Rig::rigctld(&format!("127.0.0.1:{}", daemon.local_addr().port()));
    let cfg = RadioConfig {
        rig_model: settings.rig_model,
        ..RadioConfig::default()
    };
    // The same settings the transport is built from, so the loop never rebuilds the link.
    let mut state = RadioLoop::new(
        Transport::from_settings(&settings),
        Some(CatDaemon::Omni(daemon)),
        &cfg,
    );
    let mut backend = MockBackend::new();
    let rebuilt = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let deadline = Instant::now() + Duration::from_secs(5);
    while !state.rx_ranges_probed && Instant::now() < deadline {
        let sinks = no_sinks();
        let mut station = StationSinks::new();
        let mut reopen_audio = mock_reopen_audio();
        let flag = rebuilt.clone();
        let mut reopen_rig = move |_t: &Transport, _coexist: bool| {
            flag.store(true, std::sync::atomic::Ordering::Relaxed);
            (Rig::vox(), None, CatProbe::status(None, ""))
        };
        state
            .step(
                &engine,
                &mut backend,
                &mut rig,
                &sinks,
                now_unix_ms(),
                &mut reopen_audio,
                &mut reopen_rig,
                &mut station,
            )
            .unwrap();
        std::thread::sleep(Duration::from_millis(20));
    }
    let e = engine.lock().unwrap();
    let snap = e.snapshot();
    assert_eq!(
        (
            rebuilt.load(std::sync::atomic::Ordering::Relaxed),
            state.rx_ranges_probed,
            state.rx_ranges.clone(),
            e.rig_covers_mhz(145.0),
            snap.radio.rx_ranges_mhz,
            snap.radio.att_steps_db,
            snap.radio.preamp_steps_db,
        ),
        (false, true, None, None, vec![], Some(vec![]), Some(vec![]))
    );
}

/// The radio loop on Nexus's OmniRig shim in front of `mock`, settled: its range probed, ten ticks more.
pub(super) struct OmniScene<M = MockOmni> {
    pub engine: Arc<Mutex<Engine>>,
    pub state: RadioLoop,
    pub rig: Rig,
    pub backend: MockBackend,
    pub mock: Arc<M>,
    rebuilt: Arc<std::sync::atomic::AtomicBool>,
}

impl OmniScene {
    fn new() -> OmniScene {
        OmniScene::over(Arc::new(MockOmni::online()))
    }
}

impl<M> OmniScene<M>
where
    M: Send + Sync + 'static,
    Arc<M>: OmniRigClient,
{
    pub fn over(mock: Arc<M>) -> OmniScene<M> {
        let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
        let settings = {
            let mut e = engine.lock().unwrap();
            let mut s = e.settings().clone();
            s.rig_conn = "omnirig".into();
            s.ptt_method = "cat".into();
            e.apply_settings(s);
            e.set_operating_mode("phone", false);
            e.set_frequency(14.074, "20m", "USB");
            e.settings().clone()
        };
        let m = mock.clone();
        let daemon = OmniDaemon::start_with(
            Box::new(move || Ok(Box::new(m) as Box<dyn OmniRigClient>)),
            RigSlot::Rig1,
            0,
        )
        .unwrap();
        let mut rig = Rig::rigctld(&format!("127.0.0.1:{}", daemon.local_addr().port()));
        rig.set_writes_held(true); // as `open_cat` sets it on an OmniRig link
        let cfg = RadioConfig {
            rig_model: settings.rig_model,
            ..RadioConfig::default()
        };
        // The same settings the transport is built from, so the loop never rebuilds the link.
        let state = RadioLoop::new(
            Transport::from_settings(&settings),
            Some(CatDaemon::Omni(daemon)),
            &cfg,
        );
        let mut s = OmniScene {
            engine,
            state,
            rig,
            backend: MockBackend::new(),
            mock,
            rebuilt: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        };
        let deadline = Instant::now() + Duration::from_secs(3);
        while !s.state.rx_ranges_probed && Instant::now() < deadline {
            s.step();
            std::thread::sleep(Duration::from_millis(20));
        }
        for _ in 0..10 {
            s.step();
            std::thread::sleep(Duration::from_millis(20));
        }
        s
    }

    pub fn step(&mut self) {
        let sinks = no_sinks();
        let mut station = StationSinks::new();
        let mut reopen_audio = mock_reopen_audio();
        let rebuilt = self.rebuilt.clone();
        let mut reopen_rig = move |_t: &Transport, _coexist: bool| {
            rebuilt.store(true, std::sync::atomic::Ordering::Relaxed);
            (Rig::vox(), None, CatProbe::status(None, ""))
        };
        self.state
            .step(
                &self.engine,
                &mut self.backend,
                &mut self.rig,
                &sinks,
                now_unix_ms(),
                &mut reopen_audio,
                &mut reopen_rig,
                &mut station,
            )
            .unwrap();
        assert!(
            !self.rebuilt.load(std::sync::atomic::Ordering::Relaxed),
            "the loop rebuilt its transport: the shim under test is gone"
        );
    }

    /// The CAT status line and the dial the radio refused.
    fn told(&self) -> (String, Option<f64>) {
        let snap = self.engine.lock().unwrap().snapshot();
        (snap.radio.cat_detail, snap.radio.refused_dial_mhz)
    }
}

/// ⭐ A DIAL TO A RIG OMNIRIG SAYS IS NOT RESPONDING IS NOT CALLED REFUSED. The radio goes quiet,
/// OmniRig says so, and the operator QSYs to 21.074 MHz. The loop sends the dial three times, as
/// it did when the shim answered the silence as a refusal, says each time that the rig did not
/// reply, then gives the dial up without recording a refusal. Nothing reaches the radio either
/// way. It was "the radio refused 21.0740 MHz — it does not cover that frequency".
#[test]
fn a_dial_to_a_rig_omnirig_says_is_not_responding_is_not_called_refused() {
    let mut s = OmniScene::new();
    let written = s.mock.calls.lock().unwrap().len();
    *s.mock.status.lock().unwrap() = (
        OmniStatus::NotResponding,
        "RIG 1 is not responding".to_string(),
    );
    s.engine.lock().unwrap().set_frequency(21.074, "15m", "USB");
    let (mut said, mut held_ms) = (Vec::new(), Vec::new());
    let mut last = s.told().0;
    let deadline = Instant::now() + Duration::from_secs(5);
    while s.state.dial_giveup.is_none() && Instant::now() < deadline {
        let started = Instant::now();
        s.step();
        held_ms.push(started.elapsed().as_millis());
        let line = s.told().0;
        if line != last {
            said.push(line.clone());
            last = line;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    eprintln!(
        "a dial to a rig OmniRig says is not responding: the steps held the loop {held_ms:?} ms"
    );
    let said: Vec<String> = said.into_iter().filter(|l| l.contains("21.0740")).collect();
    let written = s.mock.calls.lock().unwrap()[written..].to_vec();
    assert_eq!(
        (
            said.clone(),
            said.iter().any(|l| l.contains("refused")),
            written,
            s.told().1,
            s.state.dial_giveup,
        ),
        (
            vec![
                "21.0740 MHz not sent — no reply from the rig (1/3)".to_string(),
                "21.0740 MHz not sent — no reply from the rig (2/3)".to_string(),
                "21.0740 MHz not sent — no reply from the rig after 3 tries".to_string(),
            ],
            false,
            Vec::<String>::new(),
            None,
            Some(21_074_000),
        )
    );
}

/// ⭐ A MODE TO A RIG OMNIRIG SAYS IS NOT RESPONDING GIVES UP IN WORDS THAT FIT OMNIRIG. The radio
/// goes quiet, OmniRig says so, and the operator moves Phone to Digital; past the switch's own tick
/// the dial is left given up, so only the mode goes out, and the steady loop's budget starts two
/// short, so it gives up in two tries, with nothing written. The give-up says the rig did not answer
/// and points at the radio and OmniRig's own setup. It told the operator to raise the rig's CI-V
/// baud and turn CI-V Transceive off, settings an OmniRig link does not have in Nexus.
#[test]
fn a_mode_to_a_rig_omnirig_says_is_not_responding_gives_up_in_words_that_fit_omnirig() {
    let mut s = OmniScene::new();
    let written = s.mock.calls.lock().unwrap().len();
    *s.mock.status.lock().unwrap() = (
        OmniStatus::NotResponding,
        "RIG 1 is not responding".to_string(),
    );
    s.engine
        .lock()
        .unwrap()
        .set_operating_mode("digital", false);
    s.step();
    s.state.dial_giveup = Some(14_074_000);
    s.state.mode_fail_count = MODE_SET_MAX_TRIES - 2;
    let deadline = Instant::now() + Duration::from_secs(5);
    while s.state.mode_giveup.is_none() && Instant::now() < deadline {
        s.step();
        std::thread::sleep(Duration::from_millis(20));
    }
    let written = s.mock.calls.lock().unwrap()[written..].to_vec();
    assert_eq!(
        (s.state.mode_giveup.clone(), s.told().0, written),
        (
            Some("PKTUSB".to_string()),
            "couldn't set PKTUSB: no reply over CAT — OmniRig says the rig is not responding; \
             check the radio is on and its CAT settings match OmniRig — gave up"
                .to_string(),
            Vec::<String>::new(),
        )
    );
}

/// The RTTY AFSK sideband reaches OmniRig as DigL, then DigU once the operator picks USB.
#[test]
fn rtty_afsk_follows_the_sideband_setting_through_omnirig() {
    use crate::omnirig::OmniMode;
    let mut s = OmniScene::new();
    for (side, want) in [("lsb", OmniMode::DigL), ("usb", OmniMode::DigU)] {
        {
            let mut e = s.engine.lock().unwrap();
            let mut st = e.settings().clone();
            st.rtty_afsk_sideband = side.into();
            e.apply_settings(st);
            e.set_operating_mode("rtty", false);
        }
        let deadline = Instant::now() + Duration::from_secs(3);
        while *s.mock.mode.lock().unwrap() != Some(want) && Instant::now() < deadline {
            s.step();
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(*s.mock.mode.lock().unwrap(), Some(want), "AFSK on {side}");
    }
}

/// ⛔ A REFUSED SPLIT THROUGH OMNIRIG NEVER LEAVES THE RADIO KEYING VFO B. OmniRig takes split on
/// and fails the transmit frequency (`SetSplitMode`), so the split is refused. OmniRig also drops
/// a split off while its last poll still reads off, and says it was done: the split off sent right
/// behind the split on is one. So transmit is held, the split off goes out again once OmniRig has
/// read the split, and only then does the PTT key, in simplex on the receive dial.
#[test]
fn a_refused_split_through_omnirig_is_off_at_the_radio_before_the_ptt_keys() {
    for poll_behind in [false, true] {
        let mut s = OmniScene::new();
        *s.mock.split_polled.lock().unwrap() = poll_behind.then_some(false);
        s.mock
            .split_mode_fails
            .store(true, std::sync::atomic::Ordering::Relaxed);
        let run = |s: &mut OmniScene, ms: u64| {
            let end = Instant::now() + Duration::from_millis(ms);
            while Instant::now() < end {
                s.step();
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        {
            let mut e = s.engine.lock().unwrap();
            let mut st = e.settings().clone();
            st.license_class = tempo_app::settings::LicenseClass::Extra;
            e.apply_settings(st);
            e.set_frequency(14.250, "20m", "USB");
            e.set_tx_enabled(true);
        }
        run(&mut s, 400);
        s.engine.lock().unwrap().request_split(Some(14.255));
        run(&mut s, 400);
        assert_eq!(
            *s.mock.split.lock().unwrap(),
            poll_behind,
            "{:?}",
            s.mock.calls.lock().unwrap()
        );
        s.engine.lock().unwrap().set_ptt(true);
        run(&mut s, 200);
        assert_eq!(
            *s.mock.ptt.lock().unwrap(),
            !poll_behind,
            "never keyed while the radio may be in split"
        );
        s.engine.lock().unwrap().set_ptt(false);
        run(&mut s, 200);
        // OmniRig reads the radio: split on.
        *s.mock.split_polled.lock().unwrap() = None;
        run(&mut s, 2_500);
        assert!(
            !*s.mock.split.lock().unwrap(),
            "split off reached the radio"
        );
        s.engine.lock().unwrap().set_ptt(true);
        run(&mut s, 200);
        assert!(*s.mock.ptt.lock().unwrap(), "{}", s.told().0);
    }
}

/// ⛔ A SPLIT ON OMNIRIG DID NOT CONFIRM IS OFF AT THE RADIO BEFORE THE PTT KEYS. The split went out
/// and the COM call then failed, as one OmniRig answers past its call budget does: the shim calls it
/// refused, Nexus shows SPLIT off, and the radio is in split. Split off goes out at once, and the
/// PTT keys in simplex.
#[test]
fn a_split_on_omnirig_failed_after_it_went_out_is_off_before_the_ptt_keys() {
    let mut s = OmniScene::new();
    *s.mock.split_on_fails.lock().unwrap() = true;
    let run = |s: &mut OmniScene, ms: u64| {
        let end = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < end {
            s.step();
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = tempo_app::settings::LicenseClass::Extra;
        e.apply_settings(st);
        e.set_frequency(14.250, "20m", "USB");
        e.set_tx_enabled(true);
    }
    run(&mut s, 400);
    s.engine.lock().unwrap().request_split(Some(14.255));
    run(&mut s, 400);
    let splits: Vec<String> = s
        .mock
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.starts_with("set_split"))
        .cloned()
        .collect();
    assert_eq!(splits, ["set_split true", "set_split false"]);
    assert!(
        !*s.mock.split.lock().unwrap(),
        "split off reached the radio"
    );
    assert_eq!(s.engine.lock().unwrap().split_tx_mhz(), None);
    s.engine.lock().unwrap().set_ptt(true);
    run(&mut s, 200);
    assert!(*s.mock.ptt.lock().unwrap(), "{}", s.told().0);
}

/// ⛔ …AND THE SPLIT OFF BEHIND IT IS NOT DROPPED AND ANSWERED DONE. The same failed split on, with
/// OmniRig's poll still reading split off: OmniRig would drop the split off the loop sends at once
/// against that poll and report it done, leaving the radio keying VFO B. The shim holds it as after
/// a split on taken, so transmit is held; once OmniRig reads the radio the owed split off lands
/// and the PTT keys in simplex.
#[test]
fn a_split_on_omnirig_failed_with_its_poll_behind_never_keys_in_split() {
    let mut s = OmniScene::new();
    *s.mock.split_on_fails.lock().unwrap() = true;
    *s.mock.split_polled.lock().unwrap() = Some(false);
    let run = |s: &mut OmniScene, ms: u64| {
        let end = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < end {
            s.step();
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = tempo_app::settings::LicenseClass::Extra;
        e.apply_settings(st);
        e.set_frequency(14.250, "20m", "USB");
        e.set_tx_enabled(true);
    }
    run(&mut s, 400);
    s.engine.lock().unwrap().request_split(Some(14.255));
    run(&mut s, 400);
    s.engine.lock().unwrap().set_ptt(true);
    run(&mut s, 200);
    let keyed = *s.mock.ptt.lock().unwrap();
    let split = *s.mock.split.lock().unwrap();
    s.engine.lock().unwrap().set_ptt(false);
    run(&mut s, 200);
    assert!(
        !(keyed && split),
        "keyed with the radio in split (VFO B): {:?}",
        s.mock.calls.lock().unwrap()
    );
    // OmniRig reads the radio: the owed split off lands and the key is simplex.
    *s.mock.split_polled.lock().unwrap() = None;
    run(&mut s, 2_500);
    assert!(
        !*s.mock.split.lock().unwrap(),
        "split off reached the radio"
    );
    s.engine.lock().unwrap().set_ptt(true);
    run(&mut s, 200);
    assert!(*s.mock.ptt.lock().unwrap(), "{}", s.told().0);
}

/// ⛔ A SPLIT OFF OMNIRIG FAILS IS SENT AGAIN BY ONE TIMER, ONCE EVERY 2 S. The refused split's
/// resend (`RadioLoop::refused_split_off_at`) is the only one: a second, OmniRig-only timer for the
/// same owed split off sent each one twice, a tick apart. Transmit stays held throughout, and the
/// split off taken at last ends the hold.
#[test]
fn a_split_off_omnirig_fails_is_sent_again_by_one_timer() {
    use std::sync::atomic::Ordering::Relaxed;
    let mut s = OmniScene::new();
    let run = |s: &mut OmniScene, ms: u64| {
        let end = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < end {
            s.step();
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = tempo_app::settings::LicenseClass::Extra;
        e.apply_settings(st);
        e.set_frequency(14.250, "20m", "USB");
        e.set_tx_enabled(true);
    }
    run(&mut s, 400);
    s.engine.lock().unwrap().request_split(Some(14.255));
    run(&mut s, 400);
    assert!(*s.mock.split.lock().unwrap(), "scene: split on");
    s.mock.split_off_fails.store(true, Relaxed);
    s.mock.calls.lock().unwrap().clear();
    s.engine.lock().unwrap().request_split(None);
    run(&mut s, 5_000);
    let offs = |s: &OmniScene| {
        s.mock
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|c| *c == "set_split false")
            .count()
    };
    // The split off at once, then one resend every 2 s: at about 0, 2 and 4 s.
    assert_eq!(offs(&s), 3, "{:?}", s.mock.calls.lock().unwrap());
    s.engine.lock().unwrap().set_ptt(true);
    run(&mut s, 200);
    assert!(
        !*s.mock.ptt.lock().unwrap(),
        "keyed with the radio in split"
    );
    s.engine.lock().unwrap().set_ptt(false);
    run(&mut s, 200);
    // OmniRig takes the next one: split off, and the key is simplex.
    s.mock.split_off_fails.store(false, Relaxed);
    run(&mut s, 2_500);
    assert!(
        !*s.mock.split.lock().unwrap(),
        "split off reached the radio"
    );
    s.engine.lock().unwrap().set_ptt(true);
    run(&mut s, 200);
    assert!(*s.mock.ptt.lock().unwrap(), "{}", s.told().0);
    s.engine.lock().unwrap().set_ptt(false);
    run(&mut s, 200);
}

/// Split Operation Fake It on the digital screen with the radio in split, through the shim in front
/// of the mock whose rig file reads `readable`. OmniRig's split is unread (`unread`) or read on/off
/// (`split`). Tune: every key and split call that reached OmniRig.
fn fake_it_tune(s: &mut OmniScene, readable: i32, split: bool, unread: bool) -> Vec<String> {
    *s.mock.vfo_params.lock().unwrap() = Some(crate::omnirig::VfoParams {
        vfo: None,
        readable: Some(readable),
        writeable: None,
    });
    *s.mock.split.lock().unwrap() = split;
    *s.mock.split_unread.lock().unwrap() = unread;
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = tempo_app::settings::LicenseClass::Extra;
        st.split_mode = tempo_app::settings::SplitMode::FakeIt;
        e.apply_settings(st);
        e.set_operating_mode("digital", false);
        e.set_frequency(14.074, "20m", "USB");
        e.set_tx_enabled(true);
    }
    let go = |s: &mut OmniScene, ms: u64| {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until {
            s.step();
            std::thread::sleep(Duration::from_millis(5));
        }
    };
    go(s, 600);
    s.mock.calls.lock().unwrap().clear();
    s.engine.lock().unwrap().set_tune(true);
    go(s, 600);
    s.engine.lock().unwrap().set_tune(false);
    go(s, 300);
    s.mock
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.starts_with("set_ptt") || c.contains("split"))
        .cloned()
        .collect()
}

/// ⛔ FAKE IT NEVER KEYS ON VFO B WHILE OMNIRIG HAS NOT READ THE SPLIT. A freshly started OmniRig
/// holds the radio's split as unknown until it answers the status command that carries it, and
/// the shim answered that as off: with the radio in split, Tune (and an FT over, through the same
/// gate) went out on VFO B. Once OmniRig reads the split off, Fake It keys as before.
#[test]
fn fake_it_does_not_key_while_omnirig_has_not_read_the_split() {
    use crate::omnirig::param::{PM_FREQA, PM_SPLITOFF, PM_SPLITON};
    let mut s = OmniScene::new();
    let reads_split = PM_FREQA | PM_SPLITON | PM_SPLITOFF;
    let keys = fake_it_tune(&mut s, reads_split, true, true);
    assert!(
        !keys.iter().any(|c| c == "set_ptt true"),
        "Tune keyed with the radio in split and OmniRig's split unread: {keys:?}"
    );
    // The operator takes the radio out of split and OmniRig reads it off: Tune keys.
    let keys = fake_it_tune(&mut s, reads_split, false, false);
    assert!(
        keys.iter().any(|c| c == "set_ptt true"),
        "Tune refused after OmniRig read the split off: {keys:?}"
    );
}

/// A Tune Fake It refused while OmniRig has not read the split SAYS THAT, not that the radio's
/// SPLIT is on: the radio may well be simplex, and the refusal ends by itself once OmniRig reads it.
/// A split OmniRig has read on still gets the line that says to turn SPLIT off.
#[test]
fn a_tune_refused_while_omnirig_has_not_read_the_split_says_so() {
    use crate::omnirig::param::{PM_FREQA, PM_SPLITOFF, PM_SPLITON};
    let mut s = OmniScene::new();
    let reads_split = PM_FREQA | PM_SPLITON | PM_SPLITOFF;
    let banner = |s: &OmniScene| {
        s.engine
            .lock()
            .unwrap()
            .snapshot()
            .radio
            .audio_error
            .unwrap_or_default()
    };
    let keys = fake_it_tune(&mut s, reads_split, false, true);
    assert!(!keys.iter().any(|c| c == "set_ptt true"), "{keys:?}");
    let line = banner(&s);
    assert!(
        line.contains("OmniRig has not read the radio's split yet"),
        "unread: {line:?}"
    );
    assert!(!line.contains("SPLIT is on"), "unread: {line:?}");
    // Read on: the radio's SPLIT is on, and the line says so.
    let keys = fake_it_tune(&mut s, reads_split, true, false);
    assert!(!keys.iter().any(|c| c == "set_ptt true"), "{keys:?}");
    let line = banner(&s);
    assert!(line.contains("SPLIT is on"), "read on: {line:?}");
}

/// Split Operation Fake It on FT4 through the shim, OmniRig's split read on/off (`split`) or unread
/// (`unread`) by a rig file that reads it: Call CQ at the start of a period, keyed by the next
/// boundary (`at_boundary`) or at once in the period just begun. The refused key on screen, as the
/// UI gets it, once TX has halted (`null` if it never did).
fn fake_it_over(split: bool, unread: bool, at_boundary: bool) -> serde_json::Value {
    use crate::omnirig::param::{PM_FREQA, PM_SPLITOFF, PM_SPLITON};
    let mut s = OmniScene::new();
    *s.mock.vfo_params.lock().unwrap() = Some(crate::omnirig::VfoParams {
        vfo: None,
        readable: Some(PM_FREQA | PM_SPLITON | PM_SPLITOFF),
        writeable: None,
    });
    *s.mock.split.lock().unwrap() = split;
    *s.mock.split_unread.lock().unwrap() = unread;
    {
        let mut e = s.engine.lock().unwrap();
        let mut st = e.settings().clone();
        st.license_class = tempo_app::settings::LicenseClass::Extra;
        st.split_mode = tempo_app::settings::SplitMode::FakeIt;
        e.apply_settings(st);
        e.set_operating_mode("digital", false);
        e.set_frequency(14.080, "20m", "USB");
        e.set_tier(Tier::Ft4);
    }
    let period_ms = 7_500.0;
    let until = Instant::now() + Duration::from_secs(10);
    while now_unix_ms().rem_euclid(period_ms) > 300.0 && Instant::now() < until {
        s.step();
        std::thread::sleep(Duration::from_millis(5));
    }
    let even_now = ((now_unix_ms() / period_ms).floor() as u64).is_multiple_of(2);
    {
        let mut e = s.engine.lock().unwrap();
        e.set_tx_even(even_now != at_boundary);
        e.set_tx_enabled(true);
        e.start_cq(None).expect("Call CQ");
        if at_boundary {
            let _ = e.take_immediate_tx();
        }
    }
    let until = Instant::now() + Duration::from_secs(10);
    while s.engine.lock().unwrap().tx_enabled() && Instant::now() < until {
        s.step();
        std::thread::sleep(Duration::from_millis(5));
    }
    let radio = serde_json::to_value(s.engine.lock().unwrap().snapshot().radio).unwrap();
    radio["slotKeyRefused"].clone()
}

/// An FT over Fake It refused while OmniRig has not read the split SAYS THAT on its banner, not
/// that the radio's SPLIT is on, at a boundary and at once alike: the UI is told
/// (`splitUnread`), as the Tune line is.
#[test]
fn an_ft_over_refused_while_omnirig_has_not_read_the_split_says_so() {
    for at_boundary in [true, false] {
        let refused = fake_it_over(false, true, at_boundary);
        assert_eq!(
            refused["splitReadsOn"], true,
            "boundary {at_boundary}: {refused}"
        );
        assert_eq!(
            refused["splitUnread"], true,
            "boundary {at_boundary}: {refused}"
        );
    }
}

/// The control: a split OmniRig has read on keeps the banner that says to turn SPLIT off.
#[test]
fn an_ft_over_refused_for_a_split_omnirig_read_on_keeps_its_banner() {
    let refused = fake_it_over(true, false, true);
    assert_eq!(refused["splitReadsOn"], true, "{refused}");
    assert_eq!(refused.get("splitUnread"), None, "{refused}");
}

/// A rig file that cannot read split never fills OmniRig's split, so it answers off as before
/// and Fake It keys: nothing changes for those radios.
#[test]
fn fake_it_keys_as_before_where_the_rig_file_cannot_read_split() {
    use crate::omnirig::param::{PM_FREQA, PM_VFOAB};
    let mut s = OmniScene::new();
    let keys = fake_it_tune(&mut s, PM_FREQA | PM_VFOAB, false, true);
    assert!(
        keys.iter().any(|c| c == "set_ptt true"),
        "Tune refused on a rig file without split status: {keys:?}"
    );
}

/// ⛔ A RADIO ONLY WATCHED KEEPS ITS OWN KEYS. Another program keys an OmniRig radio on its own port:
/// between a change to another radio and the hand-over nothing keys it, the unkey goes through, and
/// once it is a watched radio that program keys it again, whatever radio Nexus is on.
#[test]
fn a_watched_radio_is_keyed_by_its_own_program_after_a_change_of_radio() {
    let mut s = OmniScene::new();
    let port = s.state.rigctld_proc.as_ref().and_then(CatDaemon::omni);
    let port = port.expect("the shim").local_addr();
    let mut program = Rig::rigctld(&port.to_string());
    let on_air = |s: &OmniScene| *s.mock.ptt.lock().unwrap();
    let other = s.engine.lock().unwrap().add_radio();
    s.engine.lock().unwrap().set_active_radio(0);
    s.step();
    program.ptt(true).expect("control: it keys");
    assert!(on_air(&s), "control");
    // The change itself, before the hand-over: the unkey is never held back, a key is.
    s.engine.lock().unwrap().set_active_radio(other);
    program.ptt(false).expect("the unkey");
    assert!(!on_air(&s), "the unkey went to it");
    s.engine.lock().unwrap().note_stops(); // the change's own stop is not what keeps it off
    let _ = program.ptt(true);
    assert!(!on_air(&s), "no key between the change and the hand-over");
    let _ = program.ptt(false);
    // Handed over: watched from here on.
    let want = cat_transport(4600, None);
    let incoming = MonitorConn {
        id: other,
        transport: want.clone(),
        rig: Rig::vox(),
        rigctld_proc: None,
        last_poll: 0.0,
        ticks: 0,
        smeter_supported: None,
        freq_misses: 0,
        open_failures: 0,
        retry_after_ms: 0.0,
    };
    let _watched = s
        .state
        .install_handoff_connection(&mut s.rig, incoming, &want, 0);
    for back in [false, true] {
        s.engine
            .lock()
            .unwrap()
            .set_active_radio(if back { 0 } else { other });
        // A change is a stop too, until the loop's next pass has seen it, as it always was.
        s.engine.lock().unwrap().note_stops();
        program.ptt(true).expect("its own program keys it");
        assert!(on_air(&s), "changed again: {back}");
        program.ptt(false).expect("and unkeys it");
        assert!(!on_air(&s), "changed again: {back}");
    }
}
