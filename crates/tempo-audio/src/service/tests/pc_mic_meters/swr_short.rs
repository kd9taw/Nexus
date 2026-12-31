//! ⛔ THE HIGH-SWR CUTOFF IN AN OVER KEPT SHORT OF SOUND AHEAD, on Nexus's own Icom USB connection.
//!
//! That connection is marked a slow link, where a transmit meter is asked only with 600 ms of the
//! over left ([`TX_METER_OVER_MIN_LEFT_SLOW_MS`]). A microphone's over, a TCI program's and RTTY
//! typed live at 75 baud never have that much ahead, so with the cutoff switched on not one SWR reading
//! came in and it could not act. Same loop, same sound card, same clock of the test's own as the
//! module above.
use super::*;
use tempo_app::mic::{MicFeed, MicFrame, MIC, TCI_OVER};
use tempo_app::remote_control::{ptt_hold::PttHold, transmit::TransmitAuthority};
use tempo_net::tci::{server::KeyKind, wire::Word};

const PROGRAM: u64 = 1;

/// What keys the transmitter.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Over {
    PcMic,
    RemoteMic,
    Program,
    /// Typed live, at this many baud.
    Rtty(u32),
    /// Typed live, PSK31.
    Psk,
    VoiceKeyer,
    Tune,
}
use Over::*;

/// The overs with less than 600 ms of sound ahead, always.
const SHORT: [Over; 4] = [PcMic, RemoteMic, Program, Rtty(75)];
/// …and those that have it part of the time: the slower a character, the longer the two or three
/// that are always ready.
const SOMETIMES: [Over; 2] = [Rtty(45), Psk];

/// An over on [`Air`], and the voice still coming in for it.
struct Talk {
    a: Air,
    over: Over,
    hold: PttHold,
    feed: MicFeed,
    seq: u64,
    next: f64,
}

/// Nexus's own connection to an IC-7300 at `baud`, the cutoff at `limit` (`None`: switched off).
/// Every meter answers 1.5.
fn own_icom(over: Over, baud: u32, limit: Option<f32>) -> impl FnOnce(&mut Settings) {
    move |s| {
        icom(s);
        s.baud = baud;
        s.icom_native_cat = true;
        s.swr_stop_enabled = limit.is_some();
        s.swr_stop_threshold = limit.unwrap_or(1.0);
        s.pc_mic = over == PcMic;
        s.tci_server_tx = true;
        if let Rtty(baud) = over {
            s.rtty_baud = f64::from(baud);
        }
    }
}

impl Talk {
    fn new(over: Over, answer_ms: f64, baud: u32, limit: Option<f32>) -> Self {
        Self::on(Air::new(answer_ms, own_icom(over, baud, limit)), over)
    }

    fn on(mut a: Air, over: Over) -> Self {
        // The clock well past any beat of the reads before the key, as a real one always is.
        a.run(800.0);
        let mut t = Self {
            next: a.now,
            a,
            over,
            hold: PttHold::default(),
            feed: MicFeed::default(),
            seq: 0,
        };
        t.start();
        t
    }

    /// The operator (or the program) starts it.
    fn start(&mut self) {
        let origin = self.a.state.mono_now(self.a.now);
        self.next = self.a.now;
        let mut e = self.a.engine.lock().unwrap();
        match self.over {
            PcMic => e.set_ptt(true),
            RemoteMic => {
                e.set_remote_ptt_hold(self.hold.clone());
                e.set_remote_mic_feed(self.feed.clone());
                let permit = TransmitAuthority::default()
                    .permit(origin + Duration::from_secs(60))
                    .unwrap();
                assert!(e.hold_remote_presence(permit, origin));
            }
            Program => {
                e.tci_note_modulation(PROGRAM, &Word::new("usb").unwrap());
                e.tci_key(PROGRAM, KeyKind::Tci, true).unwrap();
            }
            Rtty(_) => {
                e.set_operating_mode("rtty", false);
                e.set_tx_enabled(true);
                e.set_rtty_latched(true).unwrap();
            }
            Psk => {
                e.set_operating_mode("keyboard", false);
                e.set_tx_enabled(true);
                e.set_psk_latched(true).unwrap();
            }
            VoiceKeyer => e.send_voice(vec![VOICE; 12_000 * 20]).unwrap(),
            Tune => e.set_tune(true),
        }
    }

    fn tick(&mut self) {
        let cost = self.step();
        self.a.pass(cost);
    }

    /// One step of the loop, with the voice that has come in since the last one.
    fn step(&mut self) -> f64 {
        let now = self.a.state.mono_now(self.a.now);
        if self.over == RemoteMic {
            self.hold.hold(MIC_PRESS, now);
        }
        while self.next <= self.a.now {
            let at = self.a.state.mono_now(self.next);
            self.seq += 1;
            match self.over {
                RemoteMic => {
                    let _ = self.feed.push(MicFrame {
                        seq: self.seq,
                        media: MIC.samples(20) * self.seq,
                        arrived: at,
                        samples: vec![VOICE; MIC.samples(20) as usize],
                    });
                }
                Program => {
                    let frame = vec![VOICE; TCI_OVER.samples(20) as usize];
                    self.a
                        .engine
                        .lock()
                        .unwrap()
                        .tci_tx_audio(PROGRAM, &frame, at);
                }
                _ => {}
            }
            self.next += 20.0;
        }
        self.a.step()
    }

    fn run(&mut self, ms: f64) {
        let end = self.a.now + ms;
        while self.a.now < end {
            self.tick();
        }
    }

    /// The times of the SWR reads.
    fn swr(&self) -> Vec<f64> {
        let swr = self.a.reads.iter().filter(|r| r.1 == 0);
        swr.map(|r| r.0).collect()
    }

    /// From the key to the unkey (ms), if anything ends the over within ten seconds.
    fn keyed_for(&mut self) -> Option<f64> {
        let (from, mut keyed) = (self.a.now, None);
        while self.a.now < from + 10_000.0 {
            let at = self.a.now;
            self.tick();
            match keyed {
                None if self.a.rig.keyed => keyed = Some(at),
                Some(k) if !self.a.rig.keyed => return Some(at - k),
                _ => {}
            }
        }
        assert!(keyed.is_some(), "{:?}: premise: it keys", self.over);
        None
    }
}

/// ⭐ SWR over the limit unkeys every one of them on its second reading, about as soon after the key
/// as a tune carrier on the same link.
#[test]
fn swr_over_the_limit_unkeys_every_short_over_as_soon_as_a_tune() {
    let mut bad = Vec::new();
    for baud in [19_200, 115_200] {
        for answer in [5.0, 10.0, 20.0, 40.0, 60.0] {
            let took = |over| {
                let mut t = Talk::new(over, answer, baud, Some(1.0));
                (t.keyed_for(), t.swr().len())
            };
            let (tune, _) = took(Tune);
            let tune = tune.expect("premise: the cutoff ends a tune");
            for over in SHORT.into_iter().chain(SOMETIMES) {
                let (ms, reads) = took(over);
                println!("{baud} baud, {answer} ms: {over:?} {ms:?} ms, {reads} SWR reads; Tune {tune:.0}");
                let ok = ms.is_some_and(|ms| ms <= tune + 100.0) && reads == 2;
                if !ok {
                    bad.push((baud, answer, over, ms, reads));
                }
            }
        }
    }
    assert!(
        bad.is_empty(),
        "(baud, answer, over, unkeyed after, reads): {bad:?}"
    );
}

/// ⭐ SWR under the limit: the voice has no hole for the readings, only SWR is asked, and no more
/// often than the cutoff has it anywhere else.
#[test]
fn the_cutoffs_readings_leave_no_hole_in_a_voice() {
    let mut bad = Vec::new();
    for over in [PcMic, RemoteMic, Program] {
        for baud in [19_200, 115_200] {
            for answer in [5.0, 10.0, 20.0, 40.0, 60.0] {
                let mut t = Talk::new(over, answer, baud, Some(9.0));
                t.run(12_000.0);
                assert!(t.a.rig.keyed, "{over:?} {answer} ms: premise: on the air");
                let (holes, swr) = (t.a.holes(), t.swr());
                println!(
                    "{over:?} {baud} baud, {answer} ms: {} holes, {:.0} ms, {} reads",
                    holes.len(),
                    holes.iter().sum::<f64>(),
                    swr.len()
                );
                assert_eq!(swr.len(), t.a.reads.len(), "{over:?}: only SWR");
                if !holes.is_empty() || swr.len() < 15 {
                    bad.push((over, baud, answer, holes.len(), swr.len()));
                }
                assert!(
                    swr.windows(2).all(|w| w[1] - w[0] >= 600.0),
                    "{over:?}: {swr:?}"
                );
            }
        }
    }
    assert!(
        bad.is_empty(),
        "(over, baud, answer, holes, reads): {bad:?}"
    );
}

/// ⛔ The cutoff switched off, as it is until the operator turns it on: not one meter is asked in any
/// of them, on this connection. CONTROL: the voice keyer, with its whole message ahead, reads all four.
#[test]
fn with_the_cutoff_off_nothing_more_goes_to_the_radio() {
    for baud in [19_200, 115_200] {
        for over in SHORT {
            let mut t = Talk::new(over, 20.0, baud, None);
            t.run(5_000.0);
            assert!(t.a.rig.keyed, "{over:?}: premise: on the air");
            assert!(t.a.reads.is_empty(), "{over:?} at {baud}: {:?}", t.a.reads);
        }
        let mut t = Talk::new(VoiceKeyer, 20.0, baud, None);
        t.run(5_000.0);
        assert!(t.a.reads.len() > 20, "control: {}", t.a.reads.len());
    }
}

/// ⛔ Every stop, pressed as a reading begins: the very next step unkeys, and no sound follows.
#[test]
fn a_stop_during_a_reading_is_taken_by_the_next_step() {
    type Stop = fn(&mut Talk);
    let stops: [(&str, Stop); 4] = [
        ("Stop TX", |t| t.a.engine.lock().unwrap().halt_tx()),
        ("TX Off", |t| {
            t.a.engine.lock().unwrap().set_tx_enabled(false)
        }),
        ("a watchdog trip", |t| {
            t.a.engine.lock().unwrap().trip_tx_watchdog_for_test()
        }),
        ("leaving the screen", |t| {
            let mut e = t.a.engine.lock().unwrap();
            e.set_operating_mode("digital", false);
        }),
    ];
    for over in SHORT {
        for (name, stop) in stops {
            let mut t = Talk::new(over, 60.0, 115_200, Some(9.0));
            t.run(3_000.0);
            assert!(t.a.rig.keyed, "{over:?}: premise: on the air");
            let give_up = t.a.now + 2_000.0;
            let cost = loop {
                let cost = t.step();
                if cost > TICK_MS {
                    break cost;
                }
                t.a.pass(cost);
                assert!(t.a.now < give_up, "{over:?}: premise: a reading");
            };
            stop(&mut t);
            t.a.pass(cost);
            t.a.step();
            assert!(!t.a.rig.keyed, "{over:?}, {name}: still keyed");
            let stopped = t.a.heard.len();
            t.a.pass(500.0);
            assert!(
                t.a.heard[stopped..].iter().all(|x| *x == 0.0),
                "{over:?}, {name}: sound after the stop"
            );
        }
    }
}

/// ⛔ Letting go of the microphone: off the air as soon as [`the_release_and_the_hold_are_as_short_as_ever`]
/// has it, whatever a reading costs, and PTT held no further ahead than before.
#[test]
fn letting_go_is_as_quick_with_the_cutoffs_readings() {
    for answer in [5.0, 20.0, 60.0] {
        for late in 0..8 {
            let mut t = Talk::new(PcMic, answer, 115_200, Some(9.0));
            t.run(3_000.0 + 80.0 * f64::from(late));
            t.a.release();
            let (released, reads) = (t.a.now, t.swr().len());
            while t.a.rig.keyed {
                t.tick();
                assert!(t.a.now - released < 1_000.0, "{answer} ms: still keyed");
            }
            let took = t.a.now - released;
            assert!(took <= 200.0 + 2.0 * TICK_MS, "{answer} ms: {took}");
            assert_eq!(t.swr().len(), reads, "{answer} ms: asked after the release");
        }
    }
    for over in [RemoteMic, Program] {
        let mut t = Talk::new(over, 20.0, 115_200, Some(9.0));
        let mut longest = 0.0f64;
        while t.a.now < 4_000.0 {
            t.a.pass(0.0);
            let cost = t.step();
            if let (true, Some(until)) = (t.a.now > 1_500.0, t.a.state.tx_until_ms) {
                longest = longest.max(until - t.a.now);
            }
            t.a.pass(cost);
        }
        let most = MIC.ahead_ms as f64 + crate::slot::TX_TAIL_MS;
        assert!(
            longest > 200.0 && longest <= most + 0.001,
            "{over:?}: PTT held {longest} ms ahead"
        );
    }
}

/// ⛔ A radio that gives no SWR (each question costs the whole deadline): three questions in an over,
/// then the voice goes on without them. The next over asks again, and so does a tune: an over's
/// silence never says that the radio has no SWR meter.
#[test]
fn a_radio_that_gives_no_swr_is_asked_three_times_an_over() {
    for over in [PcMic, RemoteMic, Program] {
        let mut a = Air::new(
            TUNE_METER_DEADLINE_MS as f64,
            own_icom(over, 115_200, Some(2.0)),
        );
        let (addr, log) = mock_rigctld_ptt(14_250_000, false, "0\n");
        a.rig = Rig::rigctld(&addr);
        a.rig.set_slow_transport(true);
        (a.log, a.seen) = (log, 0);
        let mut t = Talk::on(a, over);
        t.run(5_000.0);
        let (reads, holes) = (t.swr(), t.a.holes());
        println!("{over:?}: asked at {reads:?}, holes {holes:?}");
        assert!(t.a.rig.keyed, "{over:?}: the voice goes on");
        assert_eq!(reads.len(), 3, "{over:?}: {reads:?}");
        assert!(
            holes.len() <= 3 && holes.iter().all(|ms| *ms <= 60.0),
            "{over:?}: {holes:?}"
        );
        assert_ne!(t.a.state.tx_meter_supported[0], Some(false), "{over:?}");

        t.a.engine.lock().unwrap().halt_tx();
        t.a.run(1_000.0);
        assert!(!t.a.rig.keyed, "{over:?}: premise: unkeyed");
        let before = t.swr().len();
        t.a.engine.lock().unwrap().set_tx_enabled(true);
        t.over = Tune;
        t.start();
        t.run(1_500.0);
        assert!(t.swr().len() > before, "{over:?}: a tune asks again");
    }
}

/// ⛔ The last 600 ms of an FT8 over are as they were: nothing is asked in them. CONTROL: the same
/// time left in an over that is no timed slot's.
#[test]
fn the_end_of_an_ft8_over_is_not_touched() {
    let mut a = Air::new(20.0, own_icom(Tune, 115_200, Some(2.0)));
    let end = a.now + 400.0;
    (a.state.tx_until_ms, a.state.slot_tx_until_ms) = (Some(end), end);
    assert!(a.state.holds_slot_over(), "premise");
    assert!(a.state.swr_alone_plan(&a.engine, Some(400.0)).is_none());
    a.state.slot_tx_until_ms = 0.0;
    let asks = |left| a.state.swr_alone_plan(&a.engine, Some(left)).is_some();
    assert!(asks(400.0), "control");
    assert!(!asks(149.0), "too little left for an answer");
}

/// Every question of the cutoff's own is a tune's: 120 ms, or a silent radio holds the loop longer.
#[test]
fn the_question_waits_no_longer_than_a_tunes() {
    let a = Air::new(20.0, own_icom(Tune, 115_200, Some(2.0)));
    let (plan, _) = a
        .state
        .swr_alone_plan(&a.engine, Some(400.0))
        .expect("premise: asked");
    assert_eq!(plan.deadline, TUNE_METER_DEADLINE_MS);
}

/// Three in a ROW: an answer between them starts the count again.
#[test]
fn an_answer_starts_the_count_again() {
    let mut t = Talk::new(PcMic, 20.0, 115_200, Some(9.0));
    t.run(1_500.0);
    t.a.state.swr_alone_misses = SWR_ALONE_MISSES - 1;
    let before = t.swr().len();
    t.run(1_500.0);
    assert!(t.swr().len() > before, "premise: asked again");
    assert_eq!(t.a.state.swr_alone_misses, 0);
}

/// After an over that gave up, the next VOICE over asks again.
#[test]
fn the_next_voice_over_asks_again() {
    let mut t = Talk::new(PcMic, 20.0, 115_200, Some(9.0));
    t.run(1_500.0);
    t.a.state.swr_alone_misses = SWR_ALONE_MISSES;
    let gave_up = t.swr().len();
    t.run(1_500.0);
    assert_eq!(t.swr().len(), gave_up, "premise: given up in this over");
    t.a.release();
    t.a.run(1_500.0);
    assert!(!t.a.rig.keyed, "premise: unkeyed");
    t.start();
    t.run(1_500.0);
    assert!(t.a.rig.keyed, "premise: keyed again");
    assert!(t.swr().len() > gave_up, "asked again");
}

/// A Flex streams its SWR: the loop asks it nothing, though its cutoff is in force too.
#[test]
fn a_flex_is_asked_nothing() {
    let mut a = Air::new(20.0, own_icom(Tune, 115_200, Some(2.0)));
    {
        let mut e = a.engine.lock().unwrap();
        let mut s = e.settings().clone();
        s.rig_model = 2036;
        s.rig_conn = "network".into();
        s.rig_addr = "192.0.2.50:4992".into();
        e.apply_settings(s);
        assert!(e.settings().swr_stop_ratio().is_some(), "premise: in force");
    }
    a.state.applied = Transport::from_settings(a.engine.lock().unwrap().settings());
    assert!(a.state.swr_alone_plan(&a.engine, Some(400.0)).is_none());
}

/// Cutoff off: the Remote microphone and a program have the look-ahead they always had.
#[test]
fn the_look_ahead_is_longer_only_with_the_readings() {
    let a = Air::new(20.0, own_icom(Tune, 115_200, None));
    let mut e = a.engine.lock().unwrap();
    for (reads, ahead) in [(false, 40), (true, 100), (false, 40)] {
        assert_eq!(
            (e.mic_reach_ms(reads), e.tci_reach_ms(reads)),
            (ahead, ahead)
        );
    }
}

/// A program that let go: no question while its last sound plays.
#[test]
fn nothing_is_asked_once_a_program_let_go() {
    let mut t = Talk::new(Program, 20.0, 115_200, Some(9.0));
    t.run(1_500.0);
    let asks = |t: &Talk| t.a.state.swr_alone_plan(&t.a.engine, Some(290.0)).is_some();
    assert!(asks(&t), "premise");
    t.a.engine.lock().unwrap().tci_release(PROGRAM);
    assert!(
        t.a.engine.lock().unwrap().voice_let_go(),
        "premise: it plays out"
    );
    assert!(!asks(&t));
}

/// While readings come, a long over is never said to be one the cutoff cannot act in.
#[test]
fn a_long_over_with_readings_is_not_said_to_have_none() {
    let mut t = Talk::new(PcMic, 20.0, 115_200, Some(9.0));
    t.run(1_500.0);
    // The engine counts by the wall clock: the readings have to come for longer than its limit.
    let from = Instant::now();
    while from.elapsed() < Duration::from_millis(2_600) {
        t.run(100.0);
        std::thread::sleep(Duration::from_millis(60));
    }
    assert!(t.a.rig.keyed && !t.a.engine.lock().unwrap().snapshot().radio.swr_stop_unread);
}
