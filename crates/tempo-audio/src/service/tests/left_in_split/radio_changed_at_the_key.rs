//! ⛔ A press right after a change of radio keys the radio now in use, or nothing. The loop worked out
//! once, at the top of a pass, which radio it had in hand; a change while it waited for that radio's
//! answer to a read left the rest of the pass keying the radio just left, with the licence judged
//! for the new one's dial.
use super::*;
use tempo_app::mic::{MicFeed, MicFrame};
use tempo_app::remote_control::transmit::TransmitAuthority;
use tempo_net::tci::server::KeyKind;

mod holds;
mod joined;
mod owed_unkey;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Road {
    Ptt,
    Broker,
    Tune,
    Voice,
    CwSound,
    CwRadio,
    RttyText,
    RttyLatch,
    PskText,
    PskLatch,
    Jtty,
    Aprs,
    Sstv,
    Ft,
    Js8,
    VoiceMemory,
    Atu,
    RemoteMic,
    TciOver,
    PcMic,
}
use Road::*;

const ROADS: [Road; 20] = [
    Ptt,
    Broker,
    Tune,
    Voice,
    CwSound,
    CwRadio,
    RttyText,
    RttyLatch,
    PskText,
    PskLatch,
    Jtty,
    Aprs,
    Sstv,
    Ft,
    Js8,
    VoiceMemory,
    Atu,
    RemoteMic,
    TciOver,
    PcMic,
];

/// Those a change of radio ends, and says so, where every other press waits for the new radio.
const ENDED: [Road; 5] = [VoiceMemory, Atu, RemoteMic, TciOver, PcMic];

/// Reads the loop makes of the radio in hand, ahead of the keys of the same pass.
const READS: [&str; 3] = ["f", "m", "l RFPOWER"];

struct Bench {
    s: Station,
    road: Road,
    feed: MicFeed,
    _presence: TransmitAuthority,
    frames: u64,
}

impl Bench {
    fn new(road: Road, one_card: bool) -> Bench {
        let s = Station::new(false);
        let (section, a, b, sideband) = match road {
            CwSound | CwRadio => ("cw", 14.030, 7.030, "USB"),
            RttyText | RttyLatch => ("rtty", 14.085, 7.085, "USB"),
            PskText | PskLatch => ("keyboard", 14.0705, 7.0705, "USB"),
            Jtty => ("jtty", 14.090, 7.090, "USB"),
            Ft => ("digital", 14.074, 7.074, "USB"),
            Js8 => ("digital", 14.078, 7.078, "USB"),
            Aprs => ("aprs", 144.390, 144.390, "FM"),
            _ => ("phone", 14.250, 7.200, "USB"),
        };
        let band = |mhz: f64| match mhz as u32 {
            7 => "40m",
            14 => "20m",
            _ => "2m",
        };
        let (feed, presence) = (MicFeed::default(), TransmitAuthority::default());
        s.a.lock().unwrap().vfo_a = (a * 1e6) as u64;
        s.b.lock().unwrap().vfo_a = (b * 1e6) as u64;
        {
            let mut e = s.engine.lock().unwrap();
            e.set_license_class("extra");
            e.set_operating_mode(section, false);
            for (radio, dial) in [(s.b_id, b), (0, a)] {
                e.set_active_radio(radio);
                let mut set = e.settings().clone();
                if one_card {
                    set.audio_in = "plughw:CARD=CODEC,DEV=0".into();
                    set.audio_out = "plughw:CARD=CODEC,DEV=0".into();
                }
                set.cat_broker_ptt = true;
                set.tci_server_tx = true;
                if road == PcMic {
                    set.pc_mic = true;
                    set.pc_mic_device = "plughw:CARD=Headset,DEV=0".into();
                }
                e.apply_settings(set);
                e.set_cw_keyer(if road == CwRadio { "cat" } else { "soundcard" }, 600.0);
                e.set_operating_mode(section, false);
                if road == Js8 {
                    e.js8_enter();
                }
                e.set_frequency(dial, band(dial), sideband);
            }
            let usb = tempo_net::tci::wire::Word::new("usb").expect("a mode word");
            e.tci_note_modulation(1, &usb);
            e.set_remote_mic_feed(feed.clone());
            let now = Instant::now();
            let permit = presence.permit(now + Duration::from_secs(120)).unwrap();
            assert!(e.hold_remote_presence(permit, now));
            e.set_tx_enabled(![Ft, Js8].contains(&road));
        }
        let mut bench = Bench {
            s,
            road,
            feed,
            _presence: presence,
            frames: 0,
        };
        if road == Js8 {
            // JS8's queue goes by the real clock, the slots by the later of the two.
            bench.s.now = ((now_unix_ms() + 300_000.0) / 30_000.0).ceil() * 30_000.0;
        }
        bench.run(3_000.0);
        bench.audio_comes();
        bench
    }

    /// The sound card delivers: until it does, its own line is the one on screen.
    fn audio_comes(&mut self) {
        self.s.backend.queue_capture(vec![0.01; 960]);
        self.tick();
        self.tick();
    }

    fn press(road: Road, engine: &Arc<Mutex<Engine>>) {
        if road == Jtty {
            engine.lock().unwrap().set_tx_enabled(true);
            jtty_tx::send_text(engine, "CQ CQ DE W9XYZ", "").expect("it is taken");
            return;
        }
        let mut e = engine.lock().unwrap();
        e.set_tx_enabled(true);
        match road {
            Ptt | PcMic => e.set_ptt(true),
            Broker => assert!(e.broker_ptt(true)),
            Tune => e.set_tune(true),
            Voice => e.send_voice(vec![0.1; 12_000]).expect("it is taken"),
            CwSound | CwRadio => e.send_cw("TEST"),
            RttyText => e.rtty_send_text("CQ CQ TEST").expect("it is taken"),
            PskText => e.psk_send_text("CQ CQ TEST").expect("it is taken"),
            RttyLatch => {
                e.set_rtty_latched(true).expect("it is taken");
                e.rtty_type("CQ CQ").expect("it is taken");
            }
            PskLatch => {
                e.set_psk_latched(true).expect("it is taken");
                e.psk_type("CQ CQ").expect("it is taken");
            }
            Aprs => {
                e.aprs_beacon(41.88, -87.63, '/', '>', "x", &[])
                    .expect("it is taken");
            }
            Sstv => e
                .sstv_send(vec![0.05; 12_000], "Scottie 1".into())
                .expect("it is taken"),
            Ft => e.broadcast("CQ KD9TAW EN52"),
            Js8 => e.js8_send(None, "HELLO TEST".into()).expect("it is taken"),
            VoiceMemory => assert!(e.request_voice_mem(1)),
            Atu => {
                e.observe_rig_tuner(Some(true), true);
                e.atu_tune().expect("it is taken");
            }
            RemoteMic => assert!(e.arm_remote_mic(Instant::now())),
            TciOver => assert_eq!(e.tci_key(1, KeyKind::Tci, true), Ok(())),
            Jtty => unreachable!(),
        }
    }

    fn tick(&mut self) {
        let now = Instant::now();
        match self.road {
            PcMic if self.s.backend.pc_mic_open => {
                let voice = vec![0.3; tempo_app::mic::PC_MIC.samples(20) as usize];
                self.s.backend.queue_pc_mic(voice);
            }
            RemoteMic => {
                self.frames += 1;
                let _ = self.feed.push(MicFrame {
                    seq: self.frames,
                    media: MIC.samples(20) * self.frames,
                    arrived: now,
                    samples: vec![0.3; MIC.samples(20) as usize],
                });
            }
            TciOver => {
                let mut e = self.s.engine.lock().unwrap();
                let _ = e.tci_tx_audio(1, &[0.3; 240], now);
            }
            _ => {}
        }
        self.s.tick();
    }

    fn run(&mut self, ms: f64) {
        for _ in 0..(ms / 20.0) as u32 {
            self.tick();
        }
    }

    fn keys(radio: &Mutex<Radio>) -> Vec<String> {
        radio.lock().unwrap().keyed_by.clone()
    }

    /// Until `radio` is keyed: an FT or JS8 over in a period or two, anything else within three seconds.
    fn keys_within(&mut self, radio: &Mutex<Radio>) -> bool {
        for _ in 0..if [Ft, Js8].contains(&self.road) {
            2_000
        } else {
            150
        } {
            if !Self::keys(radio).is_empty() {
                return true;
            }
            self.tick();
        }
        !Self::keys(radio).is_empty()
    }

    /// Ticks until what was put on radio A's next answer has happened, to the end of that tick.
    fn until_fired(&mut self) -> bool {
        for _ in 0..400 {
            self.tick();
            if self.s.a.lock().unwrap().before_answer.is_none() {
                return true;
            }
        }
        false
    }

    /// Everything on screen that can say why a press did not go out.
    fn told(&self) -> Vec<String> {
        let e = self.s.engine.lock().unwrap();
        let radio = e.snapshot().radio;
        let mut told = Vec::new();
        if e.audio_error_kind() == Some(AudioErrorKind::Ptt) {
            told.extend(radio.audio_error);
        }
        told.extend(radio.atu_failed.map(|w| format!("{w:?}")));
        told.extend(radio.pc_mic_ended.map(|w| format!("{w:?}")));
        told.extend(self.feed.status().ended.map(|w| format!("{w:?}")));
        if self.road == RemoteMic {
            told.extend(radio.ptt_refusal.map(|w| format!("{w:?}")));
        }
        told.extend(e.jtty_state().notice);
        told
    }
}

fn on_every_road(what: impl Fn(Road) -> Result<(), String> + Sync) {
    let _modem = super::super::remote_radio::selection::selection_test_lock();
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

/// The control: with no change of radio each of these presses keys the radio in use.
#[test]
fn every_road_keys_the_radio_in_use() {
    on_every_road(|road| {
        let mut b = Bench::new(road, true);
        Bench::press(road, &b.s.engine);
        let a = Arc::clone(&b.s.a);
        if !b.keys_within(&a) {
            return Err(format!("never keyed; told {:?}", b.told()));
        }
        Ok(())
    });
}

/// ⛔ The radio is changed, and the press made, while Nexus waits for an answer of the radio in hand:
/// that radio is never keyed. The press keys the new radio once it is in hand, or the screen says
/// why it did not.
#[test]
fn a_press_right_after_a_change_of_radio_never_keys_the_radio_left() {
    on_every_road(|road| {
        for one_card in [true, false] {
            for line in READS {
                let row = format!("{line}, one sound card: {one_card}");
                let mut b = Bench::new(road, one_card);
                let (engine, to) = (Arc::clone(&b.s.engine), b.s.b_id);
                let hand = Box::new(move || {
                    engine.lock().unwrap().set_active_radio(to);
                    Bench::press(road, &engine);
                });
                b.s.state.level_supported[LVL_RFPOWER] = None;
                b.s.a.lock().unwrap().before_answer = Some((line, hand));
                if !b.until_fired() {
                    return Err(format!("{row}: premise, never asked"));
                }
                let new = Arc::clone(&b.s.b);
                let keyed = b.keys_within(&new);
                let left = Bench::keys(&b.s.a);
                if !left.is_empty() {
                    return Err(format!("{row}: the radio left was keyed {left:?}"));
                }
                let told = b.told();
                // A program's: it is told on its own connection, or the log is.
                let programs = [TciOver, VoiceMemory].contains(&road);
                if !keyed && told.is_empty() && !programs {
                    return Err(format!("{row}: lost in silence"));
                }
                if !keyed && !ENDED.contains(&road) {
                    return Err(format!(
                        "{row}: it never keyed the new radio; told {told:?}"
                    ));
                }
            }
        }
        Ok(())
    });
}

/// ⛔ The radio left stands where the licence does not allow the over, the new one where it does:
/// the press judged there never goes out here.
#[test]
fn a_press_judged_on_the_new_radio_never_goes_out_on_the_dial_of_the_one_left() {
    for tune in [false, true] {
        let mut s = Station::new(false);
        s.dial(14.200); // outside a General's phone segment
        s.run(500.0);
        assert!(!s.allowed(), "premise");
        let to = s.b_id;
        s.before_a_answers("f", move |e| {
            e.set_active_radio(to);
            e.set_tx_enabled(true);
            if tune {
                e.set_tune(true);
            } else {
                e.set_ptt(true);
            }
        });
        s.run(3_000.0);
        assert!(s.a.lock().unwrap().before_answer.is_none(), "premise");
        assert_eq!(s.a.lock().unwrap().keys, [], "tune: {tune}");
    }
}

/// ⛔ Away and back inside one answer: no hand-over follows, and a PTT or a Tune still held keys the
/// radio, the same one, a pass later.
#[test]
fn a_press_after_a_change_away_and_back_keys_the_radio_come_back_to() {
    for tune in [false, true] {
        for line in READS {
            let mut s = Station::new(false);
            let to = s.b_id;
            s.state.level_supported[LVL_RFPOWER] = None;
            s.before_a_answers(line, move |e| {
                e.set_active_radio(to);
                e.set_active_radio(0);
                e.set_tx_enabled(true);
                if tune {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
            });
            s.run(4_000.0);
            assert!(s.a.lock().unwrap().before_answer.is_none(), "premise");
            assert!(s.a.lock().unwrap().keyed, "{line}, tune: {tune}");
            assert_eq!(s.b.lock().unwrap().keys, [], "{line}, tune: {tune}");
            let mut e = s.engine.lock().unwrap();
            e.set_ptt(false);
            e.set_tune(false);
            drop(e);
            s.run(400.0);
            assert!(!s.a.lock().unwrap().keyed, "{line}, tune: {tune}");
        }
    }
}

/// ⛔ An over on the radio left is ended there, whatever is pressed for the new one meanwhile; and so
/// it is when only a Stop TX comes. The unkey asks nothing of the change of radio.
#[test]
fn the_unkey_of_the_radio_left_goes_to_that_radio() {
    for again in [Some(false), Some(true), None] {
        for tune in [false, true] {
            let row = format!("{again:?}, tune: {tune}");
            let mut s = Station::new(false);
            let press = move |e: &mut Engine, tune: bool| {
                e.set_tx_enabled(true);
                if tune {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
            };
            press(&mut s.engine.lock().unwrap(), tune);
            s.run(100.0);
            assert!(s.a.lock().unwrap().keyed, "premise: {row}");
            let to = s.b_id;
            {
                let mut e = s.engine.lock().unwrap();
                e.set_active_radio(to);
                match again {
                    Some(tune) => press(&mut e, tune),
                    None => e.halt_tx(),
                }
            }
            s.tick();
            assert!(!s.a.lock().unwrap().keyed, "{row}");
            s.run(1_000.0);
            assert_eq!(s.a.lock().unwrap().keys.len(), 1, "{row}");
            assert!(!s.a.lock().unwrap().keyed, "{row}");
        }
    }
}

/// ⛔ In any order: changes of radio, presses, releases and stops, each dropped into whatever answer
/// Nexus waits for just then, a key's own preparations and answer included. No key ever reaches a
/// radio that is not the one in use, and what is held at the end is on that one alone.
#[test]
fn in_any_order_only_the_radio_in_use_is_keyed() {
    use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering::SeqCst};
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Act {
        Change,
        AwayAndBack,
        Press(Road),
        LetGo,
        Stop,
    }
    fn act(e: &mut Engine, what: Act, ids: [u32; 2]) {
        let other = |e: &Engine| ids[usize::from(e.settings().active_radio == ids[0])];
        match what {
            Act::Change => e.set_active_radio(other(e)),
            Act::AwayAndBack => {
                e.set_active_radio(other(e));
                e.set_active_radio(other(e));
            }
            Act::Press(road) => {
                e.set_tx_enabled(true);
                // One hand: a press of the one lets go of the other.
                e.set_ptt(false);
                e.set_tune(false);
                match road {
                    Tune => e.set_tune(true),
                    Voice => drop(e.send_voice(vec![0.1; 2_400])),
                    Atu => {
                        e.observe_rig_tuner(Some(true), true);
                        let _ = e.atu_tune();
                    }
                    _ => e.set_ptt(true),
                }
            }
            Act::LetGo => {
                e.set_ptt(false);
                e.set_tune(false);
            }
            Act::Stop => e.halt_tx(),
        }
    }
    /// One order: the acts made inside an answer, the keys, and what went wrong.
    fn play(order: u64) -> (usize, usize, Option<String>) {
        let mut seed = 0x9E37_79B9_7F4A_7C15_u64.wrapping_mul(order + 1);
        let mut roll = move |n: u64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed >> 11) % n
        };
        let mut s = Station::new(order.is_multiple_of(2));
        s.state.level_supported[LVL_RFPOWER] = None;
        let ids = [0, s.b_id];
        let plan: Vec<(u64, Act)> = (0..6)
            .map(|_| {
                let what = match roll(10) {
                    0..=2 => Act::Change,
                    3 => Act::AwayAndBack,
                    4..=5 => Act::Press(Ptt),
                    6 => Act::Press([Tune, Voice, Atu][roll(3) as usize]),
                    7 => Act::Press(Tune),
                    8 => Act::LetGo,
                    _ => Act::Stop,
                };
                // How many lines on from the one before; at 0 at the same line.
                (roll(4) * roll(3), what)
            })
            .collect();
        let row = format!("order {order}: {plan:?}");
        let tuned = plan.iter().any(|(_, what)| *what == Act::Press(Tune));
        let todo = Arc::new(Mutex::new(std::collections::VecDeque::from(plan)));
        let in_use = Arc::new(AtomicU32::new(0));
        let (odd, done) = (
            Arc::new(Mutex::new(Vec::new())),
            Arc::new(AtomicUsize::new(0)),
        );
        for (id, radio) in [(0, &s.a), (s.b_id, &s.b)] {
            let (engine, todo, in_use) = (s.engine.clone(), todo.clone(), in_use.clone());
            let (odd, done) = (odd.clone(), done.clone());
            radio.lock().unwrap().at_each_line = Some(Arc::new(move |line: &str| {
                let keys = line == "U TUNER 2" || (line.starts_with("T ") && line != "T 0");
                if keys && in_use.load(SeqCst) != id {
                    odd.lock().unwrap().push(format!("{line} to radio {id}"));
                }
                let mut todo = todo.lock().unwrap();
                loop {
                    match todo.front_mut() {
                        None => return,
                        Some((0, _)) => {}
                        Some((lines, _)) => {
                            *lines -= 1;
                            return;
                        }
                    }
                    // The loop may hold the engine while it waits for this very answer.
                    let Ok(mut e) = engine.try_lock() else { return };
                    let (_, what) = todo.pop_front().unwrap();
                    act(&mut e, what, ids);
                    in_use.store(e.settings().active_radio, SeqCst);
                    done.fetch_add(1, SeqCst);
                }
            }));
        }
        for _ in 0..400 {
            s.tick();
            if todo.lock().unwrap().is_empty() {
                break;
            }
        }
        let mut keys = 0;
        s.run(1_500.0);
        let (now, held) = {
            let mut e = s.engine.lock().unwrap();
            e.set_tune(false);
            (e.settings().active_radio, e.manual_ptt())
        };
        s.run(2_000.0);
        let said = s.engine.lock().unwrap().snapshot().radio.audio_error;
        for (id, radio) in [(0, &s.a), (s.b_id, &s.b)] {
            let radio = radio.lock().unwrap();
            keys += radio.keys.len();
            // One let go of by a stop, or refused, says so and waits for a new press. One pressed in
            // the very pass that keyed a Tune goes down with that Tune's release, change or none.
            let waits = held && id == now && !radio.keyed && (said.is_some() || tuned);
            if radio.keyed != (held && id == now) && !waits {
                odd.lock().unwrap().push(format!(
                    "at the end radio {id} keyed: {}, radio {now} in use, PTT held: {held}, {said:?}",
                    radio.keyed
                ));
            }
        }
        let odd = odd.lock().unwrap();
        let wrong = (!odd.is_empty()).then(|| format!("{row}: {odd:?}"));
        (done.load(SeqCst), keys, wrong)
    }
    // More of them by hand: ORDERS=300.
    let orders = std::env::var("ORDERS").map_or(48, |n| n.parse().expect("a number"));
    let next = AtomicUsize::new(0);
    let played: Vec<_> = std::thread::scope(|s| {
        let hands: Vec<_> = (0..6)
            .map(|_| {
                s.spawn(|| {
                    let mut played = Vec::new();
                    loop {
                        let order = next.fetch_add(1, SeqCst) as u64;
                        if order >= orders {
                            return played;
                        }
                        played.push(play(order));
                    }
                })
            })
            .collect();
        let hands = hands.into_iter().flat_map(|h| h.join().unwrap());
        hands.collect()
    });
    let inside: usize = played.iter().map(|p| p.0).sum();
    let keys: usize = played.iter().map(|p| p.1).sum();
    let wrong: Vec<_> = played.into_iter().filter_map(|p| p.2).collect();
    println!(
        "{orders} orders: {inside} acts inside an answer, {keys} keys, {} wrong",
        wrong.len()
    );
    assert!(inside as u64 > orders * 3 && keys > 20, "premise");
    assert!(
        wrong.is_empty(),
        "{} of {orders}: {:#?}",
        wrong.len(),
        &wrong[..wrong.len().min(8)]
    );
}

/// ⛔ The keyers with a wire of their own, which go past the radio's CAT (the CW keyline, a WinKeyer,
/// the FSK keyline): nothing goes out on that wire until the new radio is in hand, and then it does,
/// with that radio keyed.
#[cfg(all(target_os = "linux", feature = "serial"))]
#[test]
fn a_keyer_on_a_wire_of_its_own_waits_for_the_radio_in_use() {
    use crate::control_line::fake_ports;
    let _modem = super::super::remote_radio::selection::selection_test_lock();
    // Pressed after the change, inside a read; and pressed for the radio left, which is changed
    // while the dial and mode go out ahead of the word: that one goes nowhere.
    let inside = |line| (line, true);
    let rows = READS.map(inside).into_iter().chain([("M ", false)]);
    for kind in ["serial", "winkeyer", "fsk"] {
        for (line, for_new) in rows.clone() {
            let row = format!("{kind}, {line}");
            let port = format!("/dev/fake-switch-{kind}-{}", &line[..1]);
            fake_ports::install(&port);
            let wk = super::super::cw_tune_keyer::winkeyer::Wire::new();
            let mut s = Station::new(false);
            {
                let mut e = s.engine.lock().unwrap();
                e.set_license_class("extra");
                for (radio, dial, band) in [(s.b_id, 7.0, "40m"), (0, 14.0, "20m")] {
                    e.set_active_radio(radio);
                    let mut set = e.settings().clone();
                    set.cw_key_port = port.clone();
                    set.cw_key_line = "dtr".into();
                    set.winkeyer_port = wk.port.clone();
                    set.rtty_backend = if kind == "fsk" { "fsk" } else { "afsk" }.into();
                    set.rtty_fsk_port = port.clone();
                    e.apply_settings(set);
                    if kind == "fsk" {
                        e.set_operating_mode("rtty", false);
                        e.set_frequency(dial + 0.085, band, "USB");
                    } else {
                        e.set_cw_keyer(kind, 600.0);
                        e.set_operating_mode("cw", false);
                        e.set_frequency(dial + 0.030, band, "CW");
                    }
                }
            }
            s.run(3_000.0);
            s.state.level_supported[LVL_RFPOWER] = None;
            let sent = || match kind {
                "winkeyer" => wk.sent().windows(4).any(|w| w == b"TEST"),
                // Both of the port's lines: the keyline is DTR, the FSK line is one of the two.
                _ => fake_ports::log(&port).iter().any(|l| l.dtr || l.rts),
            };
            assert!(!sent(), "premise: {row}");
            let to = s.b_id;
            let press = move |e: &mut Engine| {
                e.set_tx_enabled(true);
                match kind {
                    "fsk" => e.rtty_send_text("CQ CQ TEST").expect("it is taken"),
                    _ => e.send_cw("TEST"),
                }
            };
            if !for_new {
                s.state.rig_asserted = false; // as after a start
                press(&mut s.engine.lock().unwrap());
            }
            s.before_a_answers(line, move |e| {
                e.set_active_radio(to);
                if for_new {
                    press(e);
                }
            });
            let mut went = false;
            for _ in 0..400 {
                s.tick();
                // The keyline's thread keys in real time.
                std::thread::sleep(Duration::from_millis(2));
                went = sent();
                assert!(
                    !went || (for_new && s.last_active == to),
                    "{row}: for the radio left"
                );
                if went {
                    break;
                }
            }
            assert!(s.a.lock().unwrap().before_answer.is_none(), "premise");
            assert_eq!(went, for_new, "{row}");
            assert_eq!(Bench::keys(&s.a), [] as [String; 0], "{row}");
        }
    }
}

/// ⛔ Away and back again while Nexus prepares the key itself (the dial and mode it asserts first),
/// with a new press: the key being prepared does not go out, and the new press is not lost with it.
#[test]
fn a_change_inside_the_keys_own_preparations_keeps_the_press_made_after_it() {
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    let mut inside = 0;
    for tune in [false, true] {
        for nth in 0..6 {
            let mut s = Station::new(false);
            s.state.rig_asserted = false; // as after a start: the key asserts the dial and mode
            let press = move |e: &mut Engine| {
                e.set_tx_enabled(true);
                if tune {
                    e.set_tune(true);
                } else {
                    e.set_ptt(true);
                }
            };
            let to = s.b_id;
            let (engine, lines) = (Arc::clone(&s.engine), Arc::new(AtomicUsize::new(0)));
            let fired = Arc::new(Mutex::new(None));
            let at = Arc::clone(&fired);
            s.a.lock().unwrap().wire.clear();
            press(&mut s.engine.lock().unwrap());
            s.a.lock().unwrap().at_each_line = Some(Arc::new(move |line: &str| {
                if at.lock().unwrap().is_some() || lines.fetch_add(1, SeqCst) < nth {
                    return;
                }
                // The loop may hold the engine while it waits for this very answer.
                let Ok(mut e) = engine.try_lock() else { return };
                *at.lock().unwrap() = Some(line.to_string());
                e.set_active_radio(to);
                e.set_active_radio(0);
                press(&mut e);
            }));
            s.run(4_000.0);
            let fired = fired
                .lock()
                .unwrap()
                .clone()
                .expect("premise: it was asked");
            inside += usize::from(fired.starts_with("M ") || fired == "t");
            let a = s.a.lock().unwrap();
            assert!(a.keyed, "tune: {tune}, line {nth}, {fired}");
            assert_eq!(s.b.lock().unwrap().keys, [], "tune: {tune}, {fired}");
        }
    }
    assert!(inside >= 3, "premise: {inside} ahead of the key");
}

/// ⛔ The radio is changed while the CW keyline's port is being opened for a word: the word was for the
/// radio left, and the keyline never moves.
#[cfg(feature = "serial")]
#[test]
fn a_word_overtaken_while_its_keyline_opens_never_goes_out() {
    use crate::control_line::fake_ports;
    for change in [false, true] {
        let port = "/dev/fake-switch-opening";
        fake_ports::install(port);
        let mut s = Station::new(false);
        {
            let mut e = s.engine.lock().unwrap();
            e.set_license_class("extra");
            let mut set = e.settings().clone();
            set.cw_key_port = port.into();
            set.cw_key_line = "dtr".into();
            e.apply_settings(set);
            e.set_cw_keyer("serial", 600.0);
            e.set_operating_mode("cw", false);
            e.set_frequency(14.030, "20m", "CW");
        }
        s.run(3_000.0);
        let (engine, to) = (Arc::clone(&s.engine), s.b_id);
        fake_ports::while_opening(port, move || {
            if change {
                engine.lock().unwrap().set_active_radio(to);
            }
        });
        {
            let mut e = s.engine.lock().unwrap();
            e.set_tx_enabled(true);
            e.send_cw("TEST");
        }
        s.tick();
        assert!(fake_ports::state(port).held, "premise: opened");
        fsk_settle(port);
        let went = fake_ports::log(port).iter().any(|l| l.dtr);
        assert_eq!(went, !change, "changed: {change}");
    }
}

/// ⛔ An over on the air when the radio is changed is ended there, and one of the same kind asked for
/// the new radio at once is not taken down with it: it goes out on that one. The change comes
/// between two passes, or inside one, while Nexus waits for the radio's answer, or the hand-over has
/// to wait a while.
#[test]
fn an_over_ended_by_the_change_does_not_take_the_next_one_with_it() {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
    /// Not at a line to the radio: ahead of the overs of a pass that has begun.
    const AHEAD: usize = usize::MAX;
    let _modem = super::super::remote_radio::selection::selection_test_lock();
    for road in [RttyLatch, PskLatch, Jtty, Voice, CwSound, RttyText, PskText] {
        let inside = (0..6).map(|line| (Some(line), false));
        for (inside, waits) in inside.chain([(None, false), (None, true), (Some(AHEAD), false)]) {
            let row = format!("{road:?}, inside a pass: {inside:?}, hand-over waits: {waits}");
            let mut b = Bench::new(road, true);
            let (a, to, new) = (Arc::clone(&b.s.a), b.s.b_id, Arc::clone(&b.s.b));
            Bench::press(road, &b.s.engine);
            assert!(b.keys_within(&a), "{row}: premise");
            b.run(200.0);
            assert!(a.lock().unwrap().keyed, "{row}: premise, on the air");
            let engine = Arc::clone(&b.s.engine);
            let change = move |e: &mut Engine| e.set_active_radio(to);
            if inside == Some(AHEAD) {
                b.s.backend.inside_a_pass = Some(Box::new(move || {
                    change(&mut engine.lock().unwrap());
                    Bench::press(road, &engine);
                }));
            } else if let Some(nth) = inside {
                let fired = Arc::new(AtomicBool::new(false));
                let (done, lines) = (Arc::clone(&fired), AtomicUsize::new(0));
                a.lock().unwrap().at_each_line = Some(Arc::new(move |_: &str| {
                    if done.load(SeqCst) || lines.fetch_add(1, SeqCst) < nth {
                        return;
                    }
                    // The loop may hold the engine while it waits for this very answer.
                    let Ok(mut e) = engine.try_lock() else { return };
                    change(&mut e);
                    drop(e);
                    Bench::press(road, &engine);
                    done.store(true, SeqCst);
                }));
                for _ in 0..40 {
                    b.tick();
                    if fired.load(SeqCst) {
                        break;
                    }
                }
                if !fired.load(SeqCst) {
                    assert!(nth > 1, "{row}: premise");
                    continue; // the radio is asked no more than that while keyed
                }
            } else {
                change(&mut engine.lock().unwrap());
                Bench::press(road, &engine);
            }
            let pool = Arc::clone(&b.s.pool);
            let busy = waits.then(|| pool.lock().unwrap());
            b.tick();
            if inside == Some(AHEAD) {
                b.tick(); // in that pass, or by the hand-over right after it
            }
            assert!(!a.lock().unwrap().keyed, "{row}: ended at once");
            if waits {
                b.run(200.0);
            }
            drop(busy);
            assert!(b.keys_within(&new), "{row}: told {:?}", b.told());
            assert_eq!(Bench::keys(&a).len(), 1, "{row}");
        }
    }
}

/// Those that wait for the new radio.
fn waiting() -> impl Iterator<Item = Road> {
    ROADS.into_iter().filter(|road| !ENDED.contains(road))
}

/// `what` on every road that waits, each on a thread of its own.
fn on_every_waiting_road(what: impl Fn(Road) -> Result<(), String> + Sync) {
    on_every_road(|road| {
        if waiting().any(|r| r == road) {
            what(road)
        } else {
            Ok(())
        }
    });
}

impl Bench {
    /// The loop's monotonic clock is the test's from here on.
    fn on_the_tests_clock(&mut self) {
        let ran = Duration::from_secs_f64(self.s.now / 1000.0);
        self.s.state.mono_origin =
            Some(Instant::now().checked_sub(ran).unwrap_or_else(Instant::now));
    }

    fn line(&self) -> Option<String> {
        self.s.engine.lock().unwrap().snapshot().radio.audio_error
    }

    fn says(&self, words: &str) -> bool {
        self.line().is_some_and(|line| line.contains(words))
    }

    /// Whether anything still stands that would key a radio.
    fn asked(&self) -> bool {
        asked_to_transmit(&self.s.engine.lock().unwrap())
    }
}

/// ⛔ A change of radio that cannot finish, as the radio left does not take its unkey, or a
/// connection is in use elsewhere: what is asked for the new radio waits [`KEY_WAIT_MAX`] at most, on
/// every road, and the screen says so at once. Then it is dropped with transmit halted and the reason
/// on screen, and the new radio, minutes later, is not keyed. A new press keys it.
#[test]
fn what_waits_for_a_change_of_radio_is_dropped_after_ten_seconds() {
    on_every_waiting_road(|road| {
        for stuck in [false, true] {
            for secs in [5.0, 60.0] {
                let row = format!("the radio left keeps its key: {stuck}, {secs} s");
                let mut b = Bench::new(road, true);
                b.on_the_tests_clock();
                let (a, new, to) = (b.s.a.clone(), b.s.b.clone(), b.s.b_id);
                if stuck {
                    Bench::press(road, &b.s.engine);
                    if !b.keys_within(&a) {
                        return Err(format!("{row}: premise"));
                    }
                    if !a.lock().unwrap().keyed {
                        continue; // the radio's own keyer: no unkey to refuse
                    }
                    a.lock().unwrap().refuses_unkey = true;
                }
                let before = Bench::keys(&a).len();
                let pool = b.s.pool.clone();
                let busy = (!stuck).then(|| pool.lock().unwrap());
                b.s.engine.lock().unwrap().set_active_radio(to);
                b.run(100.0);
                if b.says("waits for the change") {
                    return Err(format!("{row}: said with nothing asked for"));
                }
                Bench::press(road, &b.s.engine);
                b.run(40.0);
                if !b.says("waits for the change") {
                    return Err(format!("{row}: not said at once, {:?}", b.line()));
                }
                b.run(4_000.0);
                if !b.asked() || !b.says("waits for the change") {
                    return Err(format!("{row}: gone too soon, {:?}", b.line()));
                }
                if stuck && !b.says("has not confirmed it stopped transmitting") {
                    return Err(format!(
                        "{row}: the radio left is not named, {:?}",
                        b.line()
                    ));
                }
                b.run((secs - 4.0) * 1000.0);
                let late = secs > 10.0;
                if late {
                    let tx_on = b.s.engine.lock().unwrap().tx_enabled();
                    if b.asked() || tx_on || !b.says("Not sent: the change to") {
                        return Err(format!("{row}: not dropped, {tx_on}, {:?}", b.line()));
                    }
                }
                a.lock().unwrap().refuses_unkey = false;
                drop(busy);
                let keyed = b.keys_within(&new);
                if keyed == late {
                    return Err(format!("{row}: keyed {keyed}, {:?}", b.line()));
                }
                if Bench::keys(&a).len() != before {
                    return Err(format!("{row}: the radio left was keyed"));
                }
                if late {
                    b.audio_comes();
                    if !b.says("Not sent: the change to") {
                        return Err(format!("{row}: the reason went, {:?}", b.line()));
                    }
                    Bench::press(road, &b.s.engine);
                    if !b.keys_within(&new) || b.says("Not sent") {
                        return Err(format!("{row}: a new press, {:?}", b.line()));
                    }
                }
            }
        }
        Ok(())
    });
}

/// With nothing asked for, a change that waits says nothing of a transmission and turns nothing off.
#[test]
fn a_change_of_radio_that_waits_with_nothing_asked_for_turns_nothing_off() {
    let mut b = Bench::new(Ptt, true);
    b.on_the_tests_clock();
    let (pool, to) = (b.s.pool.clone(), b.s.b_id);
    let busy = pool.lock().unwrap();
    b.s.engine.lock().unwrap().set_active_radio(to);
    b.run(30_000.0);
    assert_eq!(b.line(), None);
    assert!(b.s.engine.lock().unwrap().tx_enabled());
    drop(busy);
    Bench::press(Ptt, &b.s.engine);
    let new = b.s.b.clone();
    assert!(b.keys_within(&new));
}

/// ⛔ The new radio's connection takes longer than [`KEY_WAIT_MAX`] to open, all inside one tick: what
/// was asked for meanwhile is dropped and said, as one that waited over many ticks is.
#[test]
fn a_connection_slow_to_open_does_not_key_a_press_long_forgotten() {
    on_every_waiting_road(|road| {
        for took in [2_000, 12_000] {
            let mut b = Bench::new(road, true);
            b.on_the_tests_clock();
            let to = b.s.b_id;
            b.s.pool.lock().unwrap().clear();
            let (addr, _, new) = serve(Radio {
                vfo_a: 7_200_000,
                ..Radio::default()
            });
            b.s.engine.lock().unwrap().set_active_radio(to);
            Bench::press(road, &b.s.engine);
            b.s.tick_opening_in(Some(&addr), took);
            b.audio_comes();
            let said = b.says("Not sent: the change to");
            let keyed = b.keys_within(&new);
            if keyed != (took < 10_000) || said == keyed {
                return Err(format!("{took} ms: keyed {keyed}, {:?}", b.line()));
            }
        }
        Ok(())
    });
}

/// ⛔ The same slow connection, and the press comes only as it has opened: that press is a fresh one, and
/// keys the new radio.
#[test]
fn a_press_made_at_the_end_of_a_slow_opening_keys_the_new_radio() {
    for road in [Ptt, Tune] {
        let mut b = Bench::new(road, true);
        b.on_the_tests_clock();
        let to = b.s.b_id;
        b.s.pool.lock().unwrap().clear();
        let (addr, _, new) = serve(Radio {
            vfo_a: 7_200_000,
            ..Radio::default()
        });
        let engine = Arc::clone(&b.s.engine);
        engine.lock().unwrap().set_active_radio(to);
        b.s.tick_opening_with(Some(&addr), 12_000, || Bench::press(road, &engine));
        b.audio_comes();
        assert!(b.keys_within(&new), "{road:?}: {:?}", b.line());
    }
}

/// ⛔ Saved settings are restored that put the other radio in use: what was held, queued or on the air
/// on the radio before never keys that one. A new press does.
#[test]
fn a_restore_that_changes_the_radio_keys_nothing_without_a_new_press() {
    on_every_road(|road| {
        for on_air in [false, true] {
            let row = format!("on the air: {on_air}");
            let mut b = Bench::new(road, true);
            let (a, new, to) = (b.s.a.clone(), b.s.b.clone(), b.s.b_id);
            Bench::press(road, &b.s.engine);
            if on_air && !b.keys_within(&a) {
                return Err(format!("{row}: premise"));
            }
            {
                let mut e = b.s.engine.lock().unwrap();
                let mut saved = e.settings().clone();
                saved.active_radio = to;
                saved.sync_flat_from_active();
                e.apply_restored_settings(saved);
                assert_eq!(e.settings().active_radio, to, "premise");
            }
            if b.keys_within(&new) {
                return Err(format!("{row}: keyed with no new press"));
            }
            if a.lock().unwrap().keyed {
                return Err(format!("{row}: the radio before is still keyed"));
            }
            if !ENDED.contains(&road) {
                Bench::press(road, &b.s.engine);
                if !b.keys_within(&new) {
                    return Err(format!("{row}: a new press, told {:?}", b.told()));
                }
            }
        }
        Ok(())
    });
}

/// ⛔ The new radio comes up with no CAT though it is set up for it: what waits for it is dropped and
/// said, never played into its sound card, and does not go out when the connection comes.
#[test]
fn what_waits_for_a_radio_that_comes_up_with_no_cat_is_dropped_and_said() {
    on_every_waiting_road(|road| {
        let mut b = Bench::new(road, true);
        let to = b.s.b_id;
        b.s.pool.lock().unwrap().clear();
        b.s.engine.lock().unwrap().set_active_radio(to);
        Bench::press(road, &b.s.engine);
        let played = b.s.backend.played.len();
        for _ in 0..if [Ft, Js8].contains(&road) {
            1_600
        } else {
            100
        } {
            b.s.backend.queue_capture(vec![0.01; 960]);
            b.s.tick_opening(None);
        }
        if b.s.backend.played.len() != played {
            return Err("played into the sound card".into());
        }
        if b.asked() || !b.says("has no CAT connection") {
            return Err(format!("not dropped and said: {:?}", b.line()));
        }
        let (addr, _, new) = serve(Radio {
            vfo_a: 7_200_000,
            ..Radio::default()
        });
        for _ in 0..if [Ft, Js8].contains(&road) {
            2_000
        } else {
            500
        } {
            b.s.tick_opening(Some(&addr));
        }
        let keys = Bench::keys(&new);
        if !keys.is_empty() {
            return Err(format!("keyed when it came: {keys:?}"));
        }
        Ok(())
    });
}
