//! ⛔ Every road that can key, over a radio that owes the S-meter's own reader an answer: a press
//! still wanted goes out as soon as the radio answers, one let go of never does, and only a radio
//! that is not the operator's ends one. Beside it, the door after an outage.

use super::smeter_reader::Bench;
use super::*;
use std::sync::atomic::Ordering::SeqCst;
use tempo_app::mic::{MicFeed, MicFrame};
use tempo_app::remote_control::transmit::TransmitAuthority;
use tempo_net::tci::server::KeyKind;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Road {
    Ptt,
    Broker,
    Tune,
    Voice,
    Cw,
    RttyText,
    RttyLatch,
    PskText,
    PskLatch,
    Jtty,
    Aprs,
    Sstv,
    RemoteMic,
    TciOver,
    PcMic,
}

const ROADS: [Road; 15] = [
    Road::Ptt,
    Road::Broker,
    Road::Tune,
    Road::Voice,
    Road::Cw,
    Road::RttyText,
    Road::RttyLatch,
    Road::PskText,
    Road::PskLatch,
    Road::Jtty,
    Road::Aprs,
    Road::Sstv,
    Road::RemoteMic,
    Road::TciOver,
    Road::PcMic,
];

/// The six that end an over on a radio that is not the operator's, where the others wait.
const ENDED_OFF_THE_RADIO: [Road; 6] = [
    Road::RttyLatch,
    Road::PskLatch,
    Road::Jtty,
    Road::RemoteMic,
    Road::TciOver,
    Road::PcMic,
];

/// A station set for one road, and the page's or program's audio that road needs.
struct Station {
    road: Road,
    b: Bench,
    feed: MicFeed,
    _presence: TransmitAuthority,
    frames: u64,
    no_reader: bool,
}

impl Station {
    fn new(road: Road) -> Self {
        let mut station = Self::on(road);
        station.b.until_reading();
        station.run(300);
        station
    }

    /// The same on a link that has no S-meter reader.
    fn without_a_reader(road: Road) -> Self {
        let mut station = Self::on(road);
        station.no_reader = true;
        station.run(1_500);
        assert!(station.b.state.smeter_reader.is_none(), "premise");
        station
    }

    fn on(road: Road) -> Self {
        let b = Bench::new(2);
        let (feed, presence) = (MicFeed::default(), TransmitAuthority::default());
        {
            let mut e = b.engine.lock().unwrap();
            let mut s = e.settings().clone();
            if road == Road::PcMic {
                s.pc_mic = true;
                s.pc_mic_device = "plughw:CARD=Headset,DEV=0".into();
            }
            s.tci_server_tx = true;
            e.apply_settings(s);
            e.set_license_class("extra");
            let dial = |hz| b.daemon.dial.store(hz, SeqCst);
            match road {
                Road::Cw => e.set_operating_mode("cw", false),
                Road::RttyText | Road::RttyLatch => {
                    e.set_operating_mode("rtty", false);
                    e.rtty_auto_arm();
                    dial(14_085_000);
                    e.set_frequency(14.085, "20m", "USB");
                }
                Road::PskText | Road::PskLatch => {
                    e.set_operating_mode("keyboard", false);
                    e.psk_auto_arm();
                    dial(14_070_500);
                    e.set_frequency(14.0705, "20m", "USB");
                }
                Road::Jtty => {
                    e.set_operating_mode("jtty", false);
                    dial(14_090_000);
                    e.set_frequency(14.090, "20m", "USB");
                }
                Road::Aprs => e.set_operating_mode("aprs", false),
                _ => {
                    e.set_operating_mode("phone", false);
                    dial(14_250_000);
                    e.set_frequency(14.250, "20m", "USB");
                }
            }
            let usb = tempo_net::tci::wire::Word::new("usb").expect("a mode word");
            e.tci_note_modulation(1, &usb);
            e.set_remote_mic_feed(feed.clone());
            let now = Instant::now();
            let permit = presence.permit(now + Duration::from_secs(120)).unwrap();
            assert!(e.hold_remote_presence(permit, now));
            e.set_tx_enabled(true);
        }
        Station {
            road,
            b,
            feed,
            _presence: presence,
            frames: 0,
            no_reader: false,
        }
    }

    fn press(&mut self) {
        let engine = Arc::clone(&self.b.engine);
        if self.road == Road::Jtty {
            jtty_tx::send_text(&engine, "CQ CQ DE W9XYZ", "").expect("it is taken");
            return;
        }
        let mut e = engine.lock().unwrap();
        match self.road {
            Road::Ptt | Road::PcMic => e.set_ptt(true),
            Road::Broker => assert!(e.broker_ptt(true)),
            Road::Tune => e.set_tune(true),
            Road::Voice => e.send_voice(vec![0.1; 12_000]).expect("it is taken"),
            Road::Cw => e.send_cw("TEST"),
            Road::RttyText => e.rtty_send_text("CQ CQ TEST").expect("it is taken"),
            Road::PskText => e.psk_send_text("CQ CQ TEST").expect("it is taken"),
            Road::RttyLatch => {
                e.set_rtty_latched(true).expect("it is taken");
                e.rtty_type("CQ CQ").expect("it is taken");
            }
            Road::PskLatch => {
                e.set_psk_latched(true).expect("it is taken");
                e.psk_type("CQ CQ").expect("it is taken");
            }
            Road::Aprs => {
                e.aprs_beacon(41.88, -87.63, '/', '>', "x", &[])
                    .expect("it is taken");
            }
            Road::Sstv => e
                .sstv_send(vec![0.05; 12_000], "Scottie 1".into())
                .expect("it is taken"),
            Road::RemoteMic => assert!(e.arm_remote_mic(Instant::now())),
            Road::TciOver => assert_eq!(e.tci_key(1, KeyKind::Tci, true), Ok(())),
            Road::Jtty => unreachable!(),
        }
    }

    /// The operator's hand, which the loop's tick never holds up.
    fn let_go(road: Road, engine: &Mutex<Engine>) {
        let mut e = engine.lock().unwrap();
        match road {
            Road::Ptt | Road::PcMic => e.set_ptt(false),
            Road::Broker => {
                e.broker_ptt(false);
            }
            Road::Tune => e.set_tune(false),
            Road::Voice => e.stop_voice(),
            Road::Cw => e.stop_cw(),
            // Its own button, not a stop: what was typed has not begun to go out.
            Road::RttyLatch => e.set_rtty_latched(false).unwrap(),
            Road::PskLatch => e.set_psk_latched(false).unwrap(),
            Road::RttyText => e.rtty_stop(),
            Road::PskText => e.psk_stop(),
            Road::Jtty => e.jtty_stop(),
            Road::Aprs => e.halt_tx(),
            Road::Sstv => e.sstv_stop(),
            Road::RemoteMic => e.release_remote_mic(),
            Road::TciOver => {
                e.tci_release(1);
            }
        }
    }

    fn step(&mut self) {
        let now = Instant::now();
        if self.no_reader {
            self.b.state.smeter_port_virtual = Some(true);
        }
        match self.road {
            Road::PcMic if self.b.backend.pc_mic_open => {
                let voice = vec![0.3; tempo_app::mic::PC_MIC.samples(20) as usize];
                self.b.backend.queue_pc_mic(voice);
            }
            Road::RemoteMic => {
                self.frames += 1;
                let _ = self.feed.push(MicFrame {
                    seq: self.frames,
                    media: MIC.samples(20) * self.frames,
                    arrived: now,
                    samples: vec![0.3; MIC.samples(20) as usize],
                });
            }
            Road::TciOver => {
                let mut e = self.b.engine.lock().unwrap();
                let _ = e.tci_tx_audio(1, &[0.3; 240], now);
            }
            _ => {}
        }
        self.b.step();
    }

    fn run(&mut self, ms: u64) {
        let until = Instant::now() + Duration::from_millis(ms);
        while Instant::now() < until {
            self.step();
        }
    }

    /// When the first key after `since` reached the radio.
    fn keyed_after(&self, since: Instant) -> Option<Instant> {
        let served = self.b.daemon.served.lock().unwrap();
        let key =
            |l: &str| l == "T 1" || l == "T 3" || l.starts_with("b ") || l.contains("send_morse");
        let mut keys = served.iter().filter(|s| key(&s.line) && s.began >= since);
        keys.next().map(|s| s.began)
    }

    /// Until the reader's next S-meter read is at the radio, the loop's own standing down for it.
    fn until_a_read_is_out(&mut self) {
        let (polls, dials) = (self.b.state.last_rig_poll, self.b.state.last_freq_poll);
        self.b.state.last_rig_poll = f64::MAX;
        self.b.state.last_freq_poll = f64::MAX;
        let before = self.b.daemon.reads().len();
        let deadline = Instant::now() + Duration::from_secs(10);
        while self.b.daemon.reads().len() == before {
            assert!(Instant::now() < deadline, "no read");
            self.b.state.smeter_reader.as_ref().unwrap().gate().open();
            std::thread::sleep(Duration::from_millis(1));
        }
        self.b.state.last_rig_poll = polls;
        self.b.state.last_freq_poll = dials;
    }

    /// Until the radio has fallen silent on a read, for `deaf_ms` from its start: the reader's own, or
    /// without one the loop's, which has then been given up.
    fn until_silent(&mut self, deaf_ms: u64) {
        if !self.no_reader {
            self.b.daemon.deaf_ms.store(deaf_ms, SeqCst);
            return self.until_a_read_is_out();
        }
        *self.b.daemon.deaf_on.lock().unwrap() = Some("f");
        self.b.daemon.deaf_ms.store(deaf_ms, SeqCst);
        let deadline = Instant::now() + Duration::from_secs(10);
        while self.b.daemon.deaf_until.lock().unwrap().is_none() {
            assert!(Instant::now() < deadline, "no read");
            self.step();
        }
    }

    /// What the operator is told went wrong with an over: every place a road says it.
    fn told(&self) -> Vec<String> {
        let e = self.b.engine.lock().unwrap();
        let snap = e.snapshot();
        let mut told = Vec::new();
        told.extend(snap.radio.pc_mic_ended.map(|w| format!("{w:?}")));
        told.extend(self.feed.status().ended.map(|w| format!("{w:?}")));
        if self.road == Road::RemoteMic {
            told.extend(snap.radio.ptt_refusal.map(|w| format!("{w:?}")));
        }
        told.extend(e.jtty_state().notice);
        told
    }
}

/// Every road at once, each on its own station; what `what` says of each that went wrong.
fn on_every_road(what: impl Fn(Road) -> Result<(), String> + Sync) {
    let _modem = super::remote_radio::selection::selection_test_lock();
    let wrong: Vec<_> = std::thread::scope(|s| {
        let runs: Vec<_> = ROADS
            .iter()
            .map(|road| (road, s.spawn(|| what(*road))))
            .collect();
        runs.into_iter()
            .filter_map(|(road, run)| run.join().unwrap().err().map(|e| (road, e)))
            .collect()
    });
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// ⛔ One slow S-meter read on a healthy radio, at the moment of the press, loses no press: it goes
/// out behind that read, and nobody is told it did not.
#[test]
fn one_slow_read_loses_no_press() {
    on_every_road(|road| {
        for slow_ms in [130, 250] {
            let mut s = Station::new(road);
            s.b.daemon.meter_ms.store(slow_ms, SeqCst);
            s.b.daemon.meter_once.store(true, SeqCst);
            s.until_a_read_is_out();
            // Nor after it: one behind the slow read would wait it out for the press.
            s.b.state.last_rig_poll = f64::MAX;
            s.b.state.last_freq_poll = f64::MAX;
            let pressed = Instant::now();
            s.press();
            // From the press made, not begun: JTTY's renders its whole message first, which on a
            // busy machine is seconds of its own, with the radio not yet asked.
            let made = Instant::now();
            while s.keyed_after(pressed).is_none() {
                if made.elapsed() > Duration::from_secs(4) {
                    let waits = s.b.engine.lock().unwrap().key_waiting();
                    return Err(format!(
                        "{slow_ms} ms: never keyed (the press took {:?}, still waiting {waits}, \
                         the door shut {}), told {:?}",
                        made - pressed,
                        s.b.state.cat_key_waits,
                        s.told()
                    ));
                }
                s.step();
            }
            if !s.told().is_empty() {
                return Err(format!("{slow_ms} ms: keyed, and told {:?}", s.told()));
            }
        }
        Ok(())
    });
}

/// ⛔ A press on a radio that stops answering waits while it is held, and goes out once the radio
/// answers, not before.
#[test]
fn a_held_press_waits_for_the_radio() {
    on_every_road(|road| held_press_waits(Station::new(road), 1_500));
}

/// ⛔ The same where the loop itself asked, on a link that has no reader.
#[test]
fn a_held_press_waits_for_the_radio_without_a_reader() {
    on_every_road(|road| held_press_waits(Station::without_a_reader(road), 2_200));
}

fn held_press_waits(mut s: Station, deaf_ms: u64) -> Result<(), String> {
    s.until_silent(deaf_ms);
    let pressed = Instant::now();
    s.press();
    s.run(1_000);
    if !s.told().is_empty() {
        return Err(format!("still held, and told {:?}", s.told()));
    }
    let answers = s.b.daemon.deaf_until.lock().unwrap().unwrap();
    while s.keyed_after(pressed).is_none() {
        if answers.elapsed() > Duration::from_secs(4) {
            return Err(format!("never keyed, told {:?}", s.told()));
        }
        s.step();
    }
    if s.keyed_after(pressed).unwrap() < answers {
        return Err("a key into a radio that does not answer".into());
    }
    Ok(())
}

/// ⛔ …and let go of while it waits, it never goes out, a keyboard mode's typed text included.
#[test]
fn a_press_let_go_of_while_it_waits_is_gone() {
    on_every_road(|road| let_go_is_gone(road, Station::new));
}

/// ⛔ The same where the loop itself asked, on a link that has no reader.
#[test]
fn a_press_let_go_of_while_it_waits_is_gone_without_a_reader() {
    on_every_road(|road| let_go_is_gone(road, Station::without_a_reader));
}

fn let_go_is_gone(road: Road, station: fn(Road) -> Station) -> Result<(), String> {
    for held_ms in [300, 1_000] {
        let mut s = station(road);
        // Deaf until after the release, however long a busy machine takes to get there.
        s.until_silent(60_000);
        let pressed = Instant::now();
        s.press();
        let (engine, daemon) = (Arc::clone(&s.b.engine), Arc::clone(&s.b.daemon));
        let hand = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(held_ms));
            Station::let_go(road, &engine);
            let answers = Instant::now() + Duration::from_millis(600);
            *daemon.deaf_until.lock().unwrap() = Some(answers);
        });
        while !hand.is_finished() {
            s.step();
        }
        hand.join().unwrap();
        s.run(3_000);
        if let Some(at) = s.keyed_after(pressed) {
            return Err(format!("{held_ms} ms: keyed {:?} on", at - pressed));
        }
        if s.b.engine.lock().unwrap().key_waiting() {
            return Err(format!("{held_ms} ms: still waiting"));
        }
    }
    Ok(())
}

/// ⛔ …and let go of while the key itself asks a radio that left a command of its own tick unanswered,
/// it never goes out either, though the radio answers. CONTROL: held, it does.
#[test]
fn a_press_let_go_of_while_the_key_asks_is_gone() {
    on_every_road(|road| {
        for held in [true, false] {
            let mut s = Station::without_a_reader(road);
            s.b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
            s.b.state.last_freq_poll = f64::MAX;
            s.b.state.last_smeter_poll = f64::MAX;
            s.b.state.last_ptt_poll = f64::MAX;
            s.b.state.rig_asserted = false; // the mode goes out with the key
            *s.b.daemon.deaf_on.lock().unwrap() = Some("M ");
            s.b.daemon.deaf_ms.store(900, SeqCst);
            let pressed = Instant::now();
            s.press();
            let (engine, daemon) = (Arc::clone(&s.b.engine), Arc::clone(&s.b.daemon));
            let hand = std::thread::spawn(move || {
                let until = Instant::now() + Duration::from_secs(5);
                while daemon.deaf_until.lock().unwrap().is_none() {
                    if Instant::now() > until {
                        return Err("premise: no mode goes out with the key".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(1));
                }
                daemon.took_ms.store(400, SeqCst); // the answer to the key's question
                std::thread::sleep(Duration::from_millis(1_050));
                if !held {
                    Station::let_go(road, &engine);
                }
                std::thread::sleep(Duration::from_millis(400));
                daemon.took_ms.store(2, SeqCst);
                Ok(())
            });
            while !hand.is_finished() {
                s.step();
            }
            hand.join().unwrap()?;
            s.run(2_000);
            if s.keyed_after(pressed).is_some() != held {
                let served = s.b.daemon.served.lock().unwrap();
                let sent = served.iter().filter(|c| c.began >= pressed);
                let sent: Vec<_> = sent.map(|c| c.line.clone()).collect();
                return Err(format!("held {held}: {sent:?}, told {:?}", s.told()));
            }
        }
        Ok(())
    });
}

/// The control: a radio that is not the operator's still ends the six, at once.
#[test]
fn a_radio_that_is_not_the_operators_still_ends_the_six() {
    on_every_road(|road| {
        if !ENDED_OFF_THE_RADIO.contains(&road) {
            return Ok(());
        }
        let mut s = Station::new(road);
        s.press();
        s.b.engine.lock().unwrap().hold_cat_port();
        s.run(100);
        if s.b.engine.lock().unwrap().key_waiting() {
            return Err("still waiting".into());
        }
        Ok(())
    });
}

/// A computer microphone's press let go of while the radio does not answer blames neither the
/// microphone nor a radio switch.
#[test]
fn a_press_that_waited_for_the_radio_is_not_blamed_on_the_microphone() {
    let mut s = Station::new(Road::PcMic);
    s.b.daemon.deaf_ms.store(3_000, SeqCst);
    s.until_a_read_is_out();
    s.press();
    s.run(1_300);
    let line = s.b.engine.lock().unwrap().snapshot().radio.audio_error;
    assert_eq!(line.as_deref(), Some(PTT_UNCONFIRMED_DROPPED.1));
    Station::let_go(s.road, &s.b.engine);
    s.run(100);
    assert_eq!(s.told(), Vec::<String>::new());
}

/// ⛔ After an outage that marked CAT down, a press keys as soon as the radio answers, and not at
/// the loop's next look at it, up to eight seconds on.
#[test]
fn a_press_after_an_outage_does_not_wait_for_the_next_look_at_the_radio() {
    let mut s = Station::new(Road::Ptt);
    s.b.daemon.deaf_ms.store(7_000, SeqCst);
    s.until_a_read_is_out();
    let answers = s.b.daemon.deaf_until.lock().unwrap().unwrap();
    while Instant::now() < answers {
        s.step();
    }
    // Until the daemon is done with whatever it still had, and the loop's next look is far off.
    s.b.state.cat_retry_at = f64::MAX;
    s.run(1_200);
    assert_eq!(s.b.state.cat_ok, Some(false), "premise: CAT is marked down");
    let pressed = Instant::now();
    s.press();
    s.run(1_000);
    let keyed = s.keyed_after(pressed).expect("it never keyed") - pressed;
    assert!(keyed < Duration::from_millis(400), "{keyed:?}");
}

/// From a read going out (`owe`) to the loop's settling it: the shortest of three, a busy machine
/// only ever making it longer.
fn shortest_settle(b: &mut Bench, pressed: bool, owe: impl Fn()) -> Duration {
    let once = |_| {
        let (now, asked) = (b.now(), Instant::now());
        owe();
        b.state
            .settle_smeter_reader(&b.engine, &mut b.rig, now, pressed);
        asked.elapsed()
    };
    (0..3).map(once).min().unwrap()
}

/// ⛔ Nothing waits, and no door shuts, under a key already down: the next word of CW, the next
/// piece of an over and the release all go as ever, whatever the radio owes.
#[test]
fn nothing_waits_and_no_door_shuts_under_a_key() {
    type Key = fn(&mut Bench);
    let keys: [(&str, Key); 3] = [
        ("the rig keyed", |b| b.rig.keyed = true),
        ("an over", |b| b.state.tx_until_ms = Some(f64::MAX)),
        ("the operator's PTT", |b| b.state.manual_ptt_applied = true),
    ];
    for (what, key) in keys {
        for given_up in [false, true] {
            let mut b = Bench::new(2);
            b.until_reading();
            b.engine.lock().unwrap().set_operating_mode("phone", false);
            b.engine.lock().unwrap().set_tx_enabled(true);
            b.engine.lock().unwrap().set_ptt(true);
            let gate = Arc::clone(b.state.smeter_gate.as_deref().unwrap());
            key(&mut b);
            let took = shortest_settle(&mut b, true, || match given_up {
                true => gate.owe(),
                false => gate.owe_from_now(),
            });
            assert!(took < Duration::from_millis(50), "{what}: waited {took:?}");
            assert!(b.state.may_key() && b.state.may_key_by_command(), "{what}");
            // The control: with nothing keyed the same radio shuts it.
            b.rig.keyed = false;
            b.state.tx_until_ms = None;
            b.state.manual_ptt_applied = false;
            let now = b.now();
            b.state
                .settle_smeter_reader(&b.engine, &mut b.rig, now, true);
            assert!(!b.state.may_key(), "{what}: control");
        }
    }
}

/// With no key due the loop waits for no read, and one that is out shuts the door all the same.
#[test]
fn the_loop_waits_for_a_read_only_when_a_key_is_due() {
    let mut b = Station::new(Road::Ptt).b;
    let gate = Arc::clone(b.state.smeter_gate.as_deref().unwrap());
    b.state.smeter_reader = None;
    for due in [false, true] {
        b.engine.lock().unwrap().set_ptt(due);
        assert_eq!(b.engine.lock().unwrap().key_waiting(), due, "premise");
        let took = shortest_settle(&mut b, false, || gate.owe_from_now());
        let waited = took >= Duration::from_millis(90);
        assert_eq!(waited, due, "{took:?}");
        assert!(!b.state.may_key(), "due {due}");
    }
}
