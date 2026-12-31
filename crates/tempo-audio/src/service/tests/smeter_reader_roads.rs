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
        Self::press_on(self.road, &mut e);
    }

    fn press_on(road: Road, e: &mut Engine) {
        match road {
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

    /// The operator's TX On or TX Off.
    fn tx(&self, on: bool) {
        let mut e = self.b.engine.lock().unwrap();
        e.set_tx_enabled_by_operator(on);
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

/// The roads with a press that is held.
const HELD: [Road; 5] = [
    Road::Ptt,
    Road::Broker,
    Road::RemoteMic,
    Road::TciOver,
    Road::PcMic,
];

/// ⛔ TX Off drops a press that waits for a radio that does not answer: with TX back on, at once or a
/// while later, the radio's answer keys nothing, though the press is still held. A new press keys.
#[test]
fn a_waiting_press_tx_off_dropped_never_keys_when_the_radio_answers() {
    on_every_road(|road| {
        if !HELD.contains(&road) {
            return Ok(());
        }
        for off_ms in [0, 200] {
            let mut s = Station::without_a_reader(road);
            s.until_silent(60_000);
            let pressed = Instant::now();
            s.press();
            s.run(1_000);
            s.tx(false);
            if off_ms > 0 {
                s.run(off_ms);
            }
            s.tx(true);
            s.run(300);
            *s.b.daemon.deaf_until.lock().unwrap() = Some(Instant::now());
            s.run(2_500);
            if s.keyed_after(pressed).is_some() {
                return Err(format!("off {off_ms} ms: the old press keyed by itself"));
            }
            Station::let_go(road, &s.b.engine);
            s.run(100);
            s.press();
            s.run(1_500);
            if s.keyed_after(pressed).is_none() {
                return Err(format!("off {off_ms} ms: a new press never keyed"));
            }
        }
        Ok(())
    });
}

/// ⛔ TX Off, TX On and a new press while the older one's key still asks the radio: the older never
/// keys, and the new one is not dropped in its place. It keys, and nobody is told it failed.
#[test]
fn a_new_press_made_while_the_older_ones_key_asks_keys() {
    on_every_road(|road| {
        if !HELD.contains(&road) && road != Road::Tune {
            return Ok(());
        }
        let mut s = Station::without_a_reader(road);
        s.b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
        s.b.state.last_freq_poll = f64::MAX;
        s.b.state.last_smeter_poll = f64::MAX;
        s.b.state.last_ptt_poll = f64::MAX;
        s.b.state.rig_asserted = false; // the mode goes out with the key
        *s.b.daemon.deaf_on.lock().unwrap() = Some("M ");
        s.b.daemon.deaf_ms.store(900, SeqCst);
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
            if road == Road::Tune {
                engine.lock().unwrap().halt_tx();
            }
            engine.lock().unwrap().set_tx_enabled_by_operator(false);
            engine.lock().unwrap().set_tx_enabled_by_operator(true);
            Station::let_go(road, &engine);
            Station::press_on(road, &mut engine.lock().unwrap());
            let again = Instant::now();
            std::thread::sleep(Duration::from_millis(400));
            daemon.took_ms.store(2, SeqCst);
            Ok(again)
        });
        while !hand.is_finished() {
            s.step();
        }
        let again = hand.join().unwrap()?;
        let until = Instant::now() + Duration::from_secs(4);
        while s.keyed_after(again).is_none() && Instant::now() < until {
            s.step();
        }
        if s.keyed_after(again).is_none() || !s.told().is_empty() {
            return Err(format!(
                "keyed {:?}, told {:?}",
                s.keyed_after(again).map(|at| at - again),
                s.told()
            ));
        }
        Ok(())
    });
}

/// What a radio that has just left a command unanswered does with the key's own question about it.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Asked {
    Answers,
    AnswersLater,
    NeverAnswers,
}

/// What stops a send: the operator's TX Off and Stop TX, or its own screen's stop alone.
#[derive(Clone, Copy, Debug, PartialEq)]
enum StoppedBy {
    TxOff,
    StopTx,
    ItsOwn,
}

/// What the screens say of a send, every line of them.
fn on_screen(s: &Station) -> Vec<String> {
    let mut said = s.told();
    let e = s.b.engine.lock().unwrap();
    let radio = e.snapshot().radio;
    said.extend(radio.audio_error);
    said.extend(e.jtty_state().tx.notice);
    said.extend(e.cw_keyer_error());
    said.extend(e.rtty_state().keyer_error);
    said.extend(e.psk_state().keyer_error);
    said
}

/// `road`'s own send, on its way over a radio that leaves `deaf_on` unanswered, is stopped while its
/// key asks the radio about it, and `new` is asked for before the answer. What reached the air of the
/// old one is `old_words`' to say.
fn a_new_start_while_the_older_ones_key_asks(
    road: Road,
    ready: impl Fn(&mut Station) + Sync,
    deaf_on: &'static str,
    new: impl Fn(&Mutex<Engine>) + Sync,
    old_words: &'static str,
    stops: &[StoppedBy],
) {
    use Asked::*;
    let _modem = super::remote_radio::selection::selection_test_lock();
    let once = |stop: StoppedBy, radio: Asked| -> Result<bool, String> {
        let mut s = Station::without_a_reader(road);
        ready(&mut s);
        s.b.state.last_rig_poll = f64::MAX; // the loop's own reads stand down
        s.b.state.last_freq_poll = f64::MAX;
        s.b.state.last_smeter_poll = f64::MAX;
        s.b.state.last_ptt_poll = f64::MAX;
        if deaf_on == "M " {
            s.b.state.rig_asserted = false; // the mode goes out with the key
        } else {
            s.b.state.last_cat_wpm = 0; // the speed goes out with the word
        }
        s.b.rig.test_reply_deadline_ms = Some(5_000);
        *s.b.daemon.deaf_on.lock().unwrap() = Some(deaf_on);
        let deaf_ms = if radio == Answers { 900 } else { 60_000 };
        s.b.daemon.deaf_ms.store(deaf_ms, SeqCst);
        s.press();
        let (engine, daemon) = (Arc::clone(&s.b.engine), Arc::clone(&s.b.daemon));
        let new = &new;
        let (stopped, again, in_time) = std::thread::scope(|t| {
            let hand = t.spawn(move || {
                let until = Instant::now() + Duration::from_secs(10);
                let asks = |d: &crate::smeter_reader::tests::Daemon| {
                    let served = d.served.lock().unwrap();
                    let deaf = served.iter().rposition(|c| c.line.starts_with(deaf_on))?;
                    let ask = served[deaf..].iter().find(|c| c.line == "f")?;
                    Some(ask.began)
                };
                while daemon.deaf_until.lock().unwrap().is_none() {
                    if Instant::now() > until {
                        return Err("premise: the command never went out".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(1));
                }
                daemon.took_ms.store(1_500, SeqCst); // the answer to the key's question
                let asked = loop {
                    if let Some(at) = asks(&daemon) {
                        break at;
                    }
                    if Instant::now() > until {
                        return Err("premise: the key never asked".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(1));
                };
                let stopped = Instant::now();
                {
                    let mut e = engine.lock().unwrap();
                    match (stop, road) {
                        (StoppedBy::TxOff, _) => e.set_tx_enabled_by_operator(false),
                        (StoppedBy::StopTx, _) => e.halt_tx(),
                        (_, Road::RttyLatch) => e.rtty_stop(),
                        (_, Road::PskLatch) => e.psk_stop(),
                        (_, Road::Jtty) => e.jtty_stop(),
                        _ => e.stop_cw(),
                    }
                    e.set_tx_enabled_by_operator(true);
                }
                new(&engine);
                let again = Instant::now();
                let window = if radio == Answers { 1_500 } else { 900 };
                let in_time = asked.elapsed() < Duration::from_millis(window - 100);
                daemon.took_ms.store(2, SeqCst);
                if radio == AnswersLater {
                    *daemon.deaf_until.lock().unwrap() = Some(again + Duration::from_secs(2));
                }
                Ok((stopped, again, in_time))
            });
            while !hand.is_finished() {
                s.step();
            }
            hand.join().unwrap()
        })?;
        if !in_time {
            return Ok(false);
        }
        let until = again + Duration::from_secs(if radio == NeverAnswers { 16 } else { 6 });
        while Instant::now() < until && s.keyed_after(stopped).is_none() {
            s.step();
        }
        let keyed = s.keyed_after(stopped).map(|at| at - stopped);
        let said = on_screen(&s);
        let sent: Vec<_> = {
            let served = s.b.daemon.served.lock().unwrap();
            let since = served.iter().filter(|c| c.began >= stopped);
            since.map(|c| c.line.clone()).collect()
        };
        let old = !old_words.is_empty() && sent.iter().any(|l| l.contains(old_words));
        let right = if radio == NeverAnswers {
            keyed.is_none()
                && said.contains(&PTT_UNCONFIRMED_DROPPED.1.to_string())
                && !s.b.engine.lock().unwrap().key_waiting()
        } else {
            keyed.is_some() && said.is_empty()
        };
        if right && !old {
            return Ok(true);
        }
        Err(format!("keyed {keyed:?}, said {said:?}, sent {sent:?}"))
    };
    let wrong: Vec<_> = std::thread::scope(|t| {
        let runs: Vec<_> = [Answers, AnswersLater, NeverAnswers]
            .into_iter()
            .flat_map(|radio| stops.iter().map(move |stop| (*stop, radio)))
            .map(|(stop, radio)| {
                let once = &once;
                let run = move || {
                    // Again where a busy machine made the new start only after the answer.
                    for _ in 0..8 {
                        if once(stop, radio)? {
                            return Ok(());
                        }
                    }
                    Err("premise: never in time".to_string())
                };
                (stop, radio, t.spawn(run))
            })
            .collect();
        runs.into_iter()
            .filter_map(|(stop, radio, run)| run.join().unwrap().err().map(|e| (stop, radio, e)))
            .collect()
    });
    assert!(wrong.is_empty(), "{road:?}: {wrong:#?}");
}

const EVERY_STOP: [StoppedBy; 3] = [StoppedBy::TxOff, StoppedBy::StopTx, StoppedBy::ItsOwn];

fn soundcard_cw(s: &mut Station) {
    let mut e = s.b.engine.lock().unwrap();
    e.set_cw_keyer("soundcard", 600.0);
    drop(e);
    s.run(800);
}

fn contest_enter(engine: &Mutex<Engine>) {
    let mut e = engine.lock().unwrap();
    e.send_cw_armed("NEWONE").expect("it is taken");
}

/// ⛔ A stop drops the send whose key still asks the radio, and nothing asked for after it: that one
/// keys once the radio answers, or is dropped after ten seconds and said. Continuous RTTY.
#[test]
fn a_new_rtty_latch_made_while_the_older_ones_key_asks_is_not_lost() {
    let road = Road::RttyLatch;
    let new = |e: &Mutex<Engine>| Station::press_on(road, &mut e.lock().unwrap());
    a_new_start_while_the_older_ones_key_asks(road, |_| (), "M ", new, "", &EVERY_STOP);
}

/// ⛔ The same where a keyline carries the RTTY.
#[test]
fn a_new_rtty_latch_on_a_keyline_is_not_lost() {
    let road = Road::RttyLatch;
    let keyline = |s: &mut Station| {
        let mut e = s.b.engine.lock().unwrap();
        let mut set = e.settings().clone();
        set.rtty_backend = "fsk".into();
        set.rtty_fsk_port = "port".into();
        set.rtty_fsk_line = "dtr".into();
        e.apply_settings(set);
        drop(e);
        s.run(800);
        let keyer = crate::rtty_fsk::FskKeyer::keying(|_| ());
        s.b.state.rtty_keyer = Some(("port".into(), "dtr".into(), keyer));
    };
    let new = |e: &Mutex<Engine>| Station::press_on(road, &mut e.lock().unwrap());
    a_new_start_while_the_older_ones_key_asks(road, keyline, "M ", new, "", &EVERY_STOP);
}

/// ⛔ The same for continuous PSK.
#[test]
fn a_new_psk_latch_made_while_the_older_ones_key_asks_is_not_lost() {
    let road = Road::PskLatch;
    let new = |e: &Mutex<Engine>| Station::press_on(road, &mut e.lock().unwrap());
    a_new_start_while_the_older_ones_key_asks(road, |_| (), "M ", new, "", &EVERY_STOP);
}

/// ⛔ The same for the contest strip's Enter with the soundcard keyer, whose contact is in the log.
#[test]
fn a_new_contest_enter_made_while_the_older_words_key_asks_is_not_lost() {
    a_new_start_while_the_older_ones_key_asks(
        Road::Cw,
        soundcard_cw,
        "M ",
        contest_enter,
        "",
        &EVERY_STOP,
    );
}

/// ⛔ The same on the radio's own keyer.
#[test]
fn a_new_contest_enter_made_while_the_radios_keyer_is_asked_is_not_lost() {
    a_new_start_while_the_older_ones_key_asks(
        Road::Cw,
        |_| (),
        "L KEYSPD",
        contest_enter,
        "TEST",
        &EVERY_STOP,
    );
}

/// ⛔ …and an F-key there sends its own message, never the word the stop dropped.
#[test]
fn a_new_cw_message_never_brings_back_the_word_a_stop_dropped() {
    let new = |e: &Mutex<Engine>| e.lock().unwrap().send_cw("NEWONE");
    a_new_start_while_the_older_ones_key_asks(
        Road::Cw,
        |_| (),
        "L KEYSPD",
        new,
        "TEST",
        &[StoppedBy::TxOff, StoppedBy::StopTx],
    );
}

/// ⛔ The same for JTTY, which laid it on the PTT method.
#[test]
fn a_new_jtty_message_made_while_the_older_ones_key_asks_is_not_lost() {
    let new = |e: &Mutex<Engine>| {
        jtty_tx::send_text(e, "NEW DE W9XYZ", "").expect("it is taken");
    };
    a_new_start_while_the_older_ones_key_asks(Road::Jtty, |_| (), "M ", new, "", &EVERY_STOP);
}

/// ⛔ A Tune that TX Off caught while its key still asked the radio does not go out like a light: the
/// screen says to press Tune again. One the operator let go of says nothing.
#[test]
fn a_tune_tx_off_caught_on_its_way_is_said() {
    for let_go in [false, true] {
        let mut s = Station::without_a_reader(Road::Tune);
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
            while daemon.deaf_until.lock().unwrap().is_none() {
                std::thread::sleep(Duration::from_millis(1));
            }
            daemon.took_ms.store(400, SeqCst); // the answer to the key's question
            std::thread::sleep(Duration::from_millis(1_050));
            if let_go {
                Station::let_go(Road::Tune, &engine);
            }
            engine.lock().unwrap().set_tx_enabled_by_operator(false);
            std::thread::sleep(Duration::from_millis(400));
            daemon.took_ms.store(2, SeqCst);
        });
        while !hand.is_finished() {
            s.step();
        }
        hand.join().unwrap();
        s.run(1_500);
        assert_eq!(s.keyed_after(pressed), None, "let go {let_go}");
        assert!(!s.b.engine.lock().unwrap().tuning(), "let go {let_go}");
        let line = s.b.engine.lock().unwrap().snapshot().radio.audio_error;
        let want = (!let_go).then(|| TUNE_STOPPED.1.to_string());
        assert_eq!(line, want, "let go {let_go}");
    }
}

/// What the screen says of a press TX Off dropped while it waited for the radio: to let go and press
/// again, for as long as it is held, the radio's answer included. A new press into the same silence
/// is said to wait, and keys once the radio answers.
#[test]
fn a_dropped_press_that_waited_is_said_until_it_is_let_go() {
    let line = |s: &Station| s.b.engine.lock().unwrap().snapshot().radio.audio_error;
    for new_press in [false, true] {
        let mut s = Station::without_a_reader(Road::Ptt);
        s.until_silent(60_000);
        let pressed = Instant::now();
        s.press();
        s.run(1_000);
        let waits = Some(PTT_UNCONFIRMED_DROPPED.1.to_string());
        assert_eq!(line(&s), waits, "premise: it waits, and is said to");
        s.tx(false);
        s.run(100);
        s.tx(true);
        s.run(100);
        let stopped = Some(PTT_STOPPED.1.to_string());
        assert_eq!(line(&s), stopped, "press again");
        if new_press {
            Station::let_go(s.road, &s.b.engine);
            s.press();
            s.run(300);
            assert_eq!(line(&s), waits, "the new press waits");
        }
        *s.b.daemon.deaf_until.lock().unwrap() = Some(Instant::now());
        s.run(2_000);
        assert_eq!(s.keyed_after(pressed).is_some(), new_press);
        let after = if new_press { None } else { stopped };
        assert_eq!(line(&s), after, "after the answer, new press {new_press}");
        Station::let_go(s.road, &s.b.engine);
        s.run(300);
        assert_eq!(line(&s), None, "let go");
    }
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
