//! The computer microphone's over while the loop reads the radio's transmit meters, on the samples
//! the sound card is given.
//!
//! A meter read holds the radio loop until the radio answers, and the loop is what feeds the
//! transmit audio: with less audio queued than the answer takes, the card ran dry and the over had
//! a hole every 150 ms. Here the real `RadioLoop::step`, the real transmit audio route and the real
//! output callback run on a clock of the test's own: a tick costs what the loop's own sleep and the
//! radio's meter answers cost, the card and the microphone run on meanwhile, and nothing waits on
//! the computer the test runs on.
use super::*;
use crate::device::{fill_tx_block, TxProducer};
use crate::monitor::SpscRing;
use std::sync::atomic::{AtomicBool, AtomicU32};
use tempo_app::mic::PC_MIC;

/// The high-SWR cutoff where the over has little sound ahead.
mod swr_short;

const DEVICE: &str = "plughw:CARD=Headset,DEV=0";
/// The card: 48 kHz, a block every 10 ms.
const RATE: usize = 48_000;
const BLOCK_MS: f64 = 10.0;
/// What a loop tick costs without a meter read: the loop's 20 ms of sleep and its own work.
const TICK_MS: f64 = 22.0;
const VOICE: f32 = 0.5;

/// What makes a scene's radio another one than the FTDX10.
type Edit = fn(&mut Settings);

/// The sound card: a microphone, and the output's ring behind the real producer.
struct Card {
    tx: TxProducer,
    ring: Arc<SpscRing>,
    level: AtomicU32,
    unit_end: Arc<AtomicBool>,
    mic: Vec<f32>,
    mic_open: bool,
    mic_lost: bool,
}

impl AudioBackend for Card {
    fn capture(&mut self) -> Vec<f32> {
        self.tx.tick(&self.ring);
        Vec::new()
    }
    fn play(&mut self, samples: &[f32]) {
        self.tx.play(None, &self.ring, true, samples);
    }
    fn mark_unit_end(&mut self) {
        self.tx.mark_unit_end(None);
    }
    fn flush_output(&mut self) -> usize {
        self.tx.flush(None, &self.ring, true)
    }
    fn set_pc_mic(&mut self, device: Option<&str>, _rate_hz: u32) -> Result<(), String> {
        self.mic.clear();
        self.mic_open = device.is_some();
        Ok(())
    }
    fn pc_mic_capture(&mut self) -> Result<Vec<f32>, String> {
        if self.mic_lost {
            return Err("device unplugged".into());
        }
        Ok(std::mem::take(&mut self.mic))
    }
}

/// A radio on CAT, its meters answering after `answer_ms`, and the operator at the microphone.
struct Air {
    engine: Arc<Mutex<Engine>>,
    state: RadioLoop,
    card: Card,
    rig: Rig,
    log: Arc<Mutex<Vec<String>>>,
    seen: usize,
    answer_ms: f64,
    now: f64,
    blocks: usize,
    voice: f32,
    /// Everything the card played, one channel.
    heard: Vec<f32>,
    /// Every transmit meter read: the time of its tick, and which meter.
    reads: Vec<(f64, usize)>,
    /// The longest PTT hold any keyed tick left past its own time, once audio was flowing.
    longest_hold: f64,
}

impl Air {
    /// The radio `edit` describes (an FTDX10 at 38,400 baud until it says otherwise).
    fn new(answer_ms: f64, edit: impl FnOnce(&mut Settings)) -> Self {
        let mut settings = Settings {
            pc_mic: true,
            pc_mic_device: DEVICE.into(),
            rig_model: 1042,
            rig_conn: "serial".into(),
            serial_port: "/dev/ttyUSB0".into(),
            baud: 38_400,
            dial_mhz: 14.250,
            band: "20m".into(),
            ..Settings::default()
        };
        edit(&mut settings);
        let engine = Arc::new(Mutex::new(Engine::with_settings(settings)));
        engine.lock().unwrap().set_operating_mode("phone", false);
        let (addr, log) = mock_rigctld_ptt(14_250_000, true, "0\n");
        let mut state = loop_state_for(&engine);
        state.applied = Transport::from_settings(engine.lock().unwrap().settings());
        state.mono_origin = Some(Instant::now());
        let mut rig = Rig::rigctld(&addr);
        // As the open marks it.
        rig.set_slow_transport(
            native_civ_addr(&state.applied).is_some() || state.applied.is_slow_serial_link(),
        );
        let tx = TxProducer::new(RATE as u32);
        let mut air = Self {
            engine,
            state,
            card: Card {
                unit_end: tx.unit_flag().clone(),
                tx,
                ring: Arc::new(SpscRing::new(RATE * 20)),
                level: AtomicU32::new(1.0f32.to_bits()),
                mic: Vec::new(),
                mic_open: false,
                mic_lost: false,
            },
            rig,
            log,
            seen: 0,
            answer_ms,
            now: 0.0,
            blocks: 0,
            voice: VOICE,
            heard: Vec::new(),
            reads: Vec::new(),
            longest_hold: 0.0,
        };
        air.run(200.0);
        air.engine.lock().unwrap().set_tx_enabled(true);
        air
    }

    /// One loop tick, and what it cost; the card and the microphone do not wait for it.
    fn tick(&mut self) {
        let cost = self.step();
        self.pass(cost);
    }

    /// The loop's step alone. Returns how long the tick lasts.
    fn step(&mut self) -> f64 {
        let (sinks, mut rr) = (no_sinks(), mock_reopen_rig());
        let mut ra = |_: &Transport| Err::<Card, String>("no other card".into());
        let mut station = StationSinks::new();
        self.state
            .step(
                &self.engine,
                &mut self.card,
                &mut self.rig,
                &sinks,
                self.now,
                &mut ra,
                &mut rr,
                &mut station,
            )
            .unwrap();
        let lines = self.log.lock().unwrap()[self.seen..].to_vec();
        self.seen += lines.len();
        let before = self.reads.len();
        for l in &lines {
            if let Some(i) = TX_METERS.iter().position(|m| *l == format!("l {m}")) {
                self.reads.push((self.now, i));
            }
        }
        if let (true, Some(until)) = (
            self.state.pc_mic_busy_until > self.now,
            self.state.tx_until_ms,
        ) {
            self.longest_hold = self.longest_hold.max(until - self.now);
        }
        TICK_MS + (self.reads.len() - before) as f64 * self.answer_ms
    }

    /// `ms` go by: the microphone delivers and the card plays, a block at a time.
    fn pass(&mut self, ms: f64) {
        self.now += ms;
        while (self.blocks + 1) as f64 * BLOCK_MS <= self.now {
            self.blocks += 1;
            if self.card.mic_open {
                let n = PC_MIC.samples(BLOCK_MS as u64) as usize;
                self.card.mic.extend(std::iter::repeat_n(self.voice, n));
            }
            let mut block = vec![0.0f32; RATE * BLOCK_MS as usize / 1000];
            fill_tx_block(
                &mut block,
                1,
                &self.card.ring,
                &self.card.level,
                &self.card.unit_end,
            );
            self.heard.extend(block);
        }
    }

    fn run(&mut self, ms: f64) {
        let end = self.now + ms;
        while self.now < end {
            self.tick();
        }
    }

    fn press(&mut self) {
        self.engine.lock().unwrap().set_ptt(true);
    }

    /// The operator lets go now.
    fn release(&mut self) {
        let at = self.state.mono_now(self.now);
        let mut e = self.engine.lock().unwrap();
        e.release_pc_mic_at(at);
        e.set_ptt(false);
    }

    /// A keyed over that has run for `ms`.
    fn talking(mut self, ms: f64) -> Self {
        self.press();
        self.run(ms);
        assert!(self.rig.keyed, "premise: the over is keyed");
        assert!(self.heard.iter().any(|x| *x > 0.4), "premise: it is heard");
        self
    }

    /// The silences inside the over, in ms each: from its first to its last sample of voice.
    fn holes(&self) -> Vec<f64> {
        let loud = |x: &f32| *x != 0.0;
        let first = self.heard.iter().position(loud).expect("a voice");
        let last = self.heard.iter().rposition(loud).unwrap();
        self.heard[first..=last]
            .split(loud)
            .filter(|run| !run.is_empty())
            .map(|run| run.len() as f64 * 1000.0 / RATE as f64)
            .collect()
    }
}

fn icom(s: &mut Settings) {
    s.rig_model = 3073;
    s.baud = 115_200;
}

/// The built-in Icom connection, where the high-SWR cutoff may be switched on, and every meter
/// answers over its limit.
fn icom_with_cutoff(s: &mut Settings) {
    icom(s);
    s.icom_native_cat = true;
    s.swr_stop_enabled = true;
    s.swr_stop_threshold = 1.0;
}

/// ⭐ At the microphone, the radio answering its meters in up to 60 ms: no hole, and every meter is
/// read as often as ever.
/// CONTROL: a radio that takes 200 ms leaves holes, so the card's silence is seen.
#[test]
fn reading_the_meters_makes_no_hole_in_a_computer_microphone_over() {
    let radios: [(&str, Edit); 2] = [("FTDX10", |_| {}), ("IC-7300", icom)];
    let mut bad = Vec::new();
    for (radio, edit) in radios {
        for answer in [0.0, 5.0, 10.0, 20.0, 40.0, 60.0] {
            let air = Air::new(answer, edit).talking(12_000.0);
            let (holes, reads) = (air.holes(), air.reads.len());
            println!(
                "{radio} {answer} ms: {} holes, {:.0} ms in all, {reads} reads, hold {:.0} ms",
                holes.len(),
                holes.iter().sum::<f64>(),
                air.longest_hold
            );
            for (i, meter) in TX_METERS.iter().enumerate() {
                let n = air.reads.iter().filter(|r| r.1 == i).count();
                assert!(
                    n >= 12,
                    "{radio} {answer} ms: {meter} read {n} times in 12 s"
                );
            }
            if !holes.is_empty() {
                bad.push((radio, answer, holes.len()));
            }
        }
    }
    let slow = Air::new(200.0, |_| {}).talking(10_000.0);
    assert!(!slow.holes().is_empty(), "control: a hole is seen");
    assert!(bad.is_empty(), "holes in the over: {bad:?}");
}

/// ⛔ Every stop, pressed as a 60 ms meter read begins: the next tick unkeys, nothing is heard after
/// it, and nothing of the old over opens the next one.
#[test]
fn a_stop_during_a_meter_read_leaves_no_sound_queued() {
    type Stop = fn(&mut Air);
    let stops: [(&str, Stop); 6] = [
        ("Stop TX", |a| a.engine.lock().unwrap().halt_tx()),
        ("TX Off", |a| a.engine.lock().unwrap().set_tx_enabled(false)),
        ("the microphone went away", |a| a.card.mic_lost = true),
        ("a watchdog trip", |a| {
            a.engine.lock().unwrap().trip_tx_watchdog_for_test()
        }),
        ("leaving Phone", |a| {
            let mut e = a.engine.lock().unwrap();
            e.set_operating_mode("digital", false);
        }),
        ("the application closing", |_| {}),
    ];
    for (name, stop) in stops {
        let mut a = Air::new(60.0, |_| {}).talking(3_000.0);
        let cost = loop {
            let cost = a.step();
            if cost > TICK_MS {
                break cost;
            }
            a.pass(cost);
        };
        stop(&mut a);
        a.pass(cost);
        let from = a.log.lock().unwrap().len();
        if name == "the application closing" {
            let engine = Arc::clone(&a.engine);
            a.state.stop_for_shutdown(&engine, &mut a.card, &mut a.rig);
        } else {
            a.step();
        }
        let sent = a.log.lock().unwrap()[from..].to_vec();
        assert!(
            sent.iter().any(|l| l == "T 0"),
            "{name}: not unkeyed: {sent:?}"
        );
        let stopped = a.heard.len();
        a.pass(500.0);
        let after = a.heard[stopped..].iter().filter(|x| **x != 0.0).count();
        assert_eq!(after, 0, "{name}: samples heard after the stop");
        if name == "the application closing" {
            continue;
        }
        // The next over, in another voice.
        {
            let mut e = a.engine.lock().unwrap();
            e.set_ptt(false);
            e.set_operating_mode("phone", false);
            e.set_tx_enabled(true);
        }
        a.card.mic_lost = false;
        a.voice = -VOICE;
        a.run(400.0);
        let mut a = a.talking_again();
        // (The route's own filter keeps under 3 ms of what it last played, on every stop there is,
        // and that sounds inside the next over's silent pre-roll.)
        let old = a.heard[stopped..].iter().filter(|x| **x > 0.01).count();
        println!("{name}: {old} samples of the old over in the next");
        assert!(
            old <= 3 * RATE / 1000,
            "{name}: {old} samples of the old over were heard in the next one"
        );
        a.release();
    }
}

impl Air {
    fn talking_again(mut self) -> Self {
        let from = self.heard.len();
        self.press();
        self.run(1_500.0);
        assert!(self.rig.keyed, "premise: the next over is keyed");
        assert!(
            self.heard[from..].iter().any(|x| *x < -0.4),
            "premise: the next over is heard"
        );
        self
    }
}

/// ⛔ The PTT release: off the air within its own 200 ms and a tick, whatever a meter read costs,
/// and silent from then on. The PTT hold a keyed tick leaves is no longer than the 40 ms of
/// look-ahead and the 250 ms tail, so a loop that stops coming is out of the over as soon as it was
/// and a radio that never answers a meter holds a stop no longer.
#[test]
fn the_release_and_the_hold_are_as_short_as_ever() {
    for answer in [0.0, 5.0, 10.0, 20.0, 40.0, 60.0] {
        let mut a = Air::new(answer, |_| {}).talking(3_000.0);
        assert!(
            a.longest_hold <= PC_MIC.ahead_ms as f64 + crate::slot::TX_TAIL_MS + 0.001,
            "{answer} ms: PTT held {} ms ahead",
            a.longest_hold
        );
        a.release();
        let released = a.now;
        while a.rig.keyed {
            a.tick();
            assert!(a.now - released < 1_000.0, "{answer} ms: still keyed");
        }
        let took = a.now - released;
        println!("{answer} ms: released to unkeyed {took:.0} ms");
        let bound = 200.0 + 2.0 * (TICK_MS + answer);
        assert!(took <= bound, "{answer} ms: unkeyed after {took} ms");
        let stopped = a.heard.len();
        a.pass(500.0);
        assert!(a.heard[stopped..].iter().all(|x| *x == 0.0), "{answer} ms");
    }
}

/// ⛔ The loop dies in the middle of an over: the card is silent within the look-ahead.
#[test]
fn a_loop_that_dies_leaves_at_most_the_look_ahead_on_the_card() {
    let mut a = Air::new(20.0, |_| {}).talking(3_000.0);
    a.step();
    let from = a.heard.len();
    a.pass(1_000.0);
    let last = a.heard[from..].iter().rposition(|x| *x != 0.0).unwrap_or(0);
    let ms = last as f64 * 1000.0 / RATE as f64;
    println!("heard {ms:.0} ms after the loop died");
    assert!(ms <= 120.0, "{ms} ms");
}

/// The voice reaches the card as long after the microphone as it always has.
#[test]
fn the_voice_is_no_later_on_the_air_for_it() {
    for answer in [0.0, 60.0] {
        let mut a = Air::new(answer, |_| {}).talking(3_000.0);
        a.voice = -VOICE;
        let from = a.heard.len();
        a.run(500.0);
        let at = a.heard[from..].iter().position(|x| *x < -0.1).unwrap();
        let ms = at as f64 * 1000.0 / RATE as f64;
        println!("{answer} ms: microphone to card {ms:.0} ms");
        assert!((80.0..=130.0).contains(&ms), "{answer} ms: {ms} ms late");
    }
}

/// ⛔ THE HIGH-SWR CUTOFF, on a link the over's meters are read on: it halts on its second SWR
/// reading, no later than it did when an over queued 40 ms of audio (the times here, from the start
/// of the scene).
#[test]
fn the_high_swr_cutoff_acts_as_soon_as_it_did() {
    for (answer, before) in [
        (0.0, 968.0),
        (5.0, 1_013.0),
        (10.0, 882.0),
        (20.0, 972.0),
        (40.0, 976.0),
        (60.0, 980.0),
    ] {
        let mut a = Air::new(answer, icom_with_cutoff);
        a.rig.set_slow_transport(false);
        a.press();
        let mut keyed = None;
        while a.now < 10_000.0 && (keyed.is_none() || a.rig.keyed) {
            a.tick();
            if a.rig.keyed && keyed.is_none() {
                keyed = Some(a.now);
            }
        }
        let swr: Vec<f64> = a.reads.iter().filter(|r| r.1 == 0).map(|r| r.0).collect();
        println!(
            "{answer} ms: keyed {keyed:?}, SWR read at {swr:?}, halted at {:.0}",
            a.now
        );
        assert_eq!(swr.len(), 2, "{answer} ms: halted on the second reading");
        assert!(
            a.now <= before,
            "{answer} ms: halted at {}, not {before}",
            a.now
        );
    }
}

/// Where the loop reads no meter in a microphone over (a radio at 19,200 baud, and the built-in Icom
/// connection as it is opened, both slow links), the screen has none: what a tune-up read just
/// before is not shown as this over's.
#[test]
fn an_over_whose_meters_are_not_read_shows_none() {
    let radios: [(&str, Edit); 2] = [
        ("FTDX10 at 19200", |s| s.baud = 19_200),
        ("built-in Icom", |s| {
            icom(s);
            s.icom_native_cat = true;
        }),
    ];
    for (radio, edit) in radios {
        let mut a = Air::new(10.0, edit);
        let shown = |a: &Air| {
            let r = a.engine.lock().unwrap().snapshot().radio;
            [r.tx_swr, r.tx_alc, r.tx_po_w, r.tx_comp_db]
        };
        a.engine.lock().unwrap().set_tune(true);
        a.run(2_000.0);
        assert_ne!(
            shown(&a),
            [None; 4],
            "{radio}: premise: read in the tune-up"
        );
        a.engine.lock().unwrap().set_tune(false);
        a.run(1_000.0);
        let reads = a.reads.len();
        let a = a.talking(3_000.0);
        assert_eq!(a.reads.len(), reads, "{radio}: premise: no meter is read");
        assert_eq!(shown(&a), [None; 4], "{radio}: an old reading is shown");
    }
}
