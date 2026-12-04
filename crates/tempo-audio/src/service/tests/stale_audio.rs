//! A sound card that stops delivering stops the decoding (#591).
//!
//! The receive ring keeps the newest 15 s of audio, and it is written only when samples arrive.
//! Every decode pass used to ask only whether it held anything, so once a card stopped (a radio
//! switched off, a USB codec gone, a driver stall) the same 15 s was decoded again every period,
//! for hours, and the decodes went to PSK Reporter and the WSJT-X UDP feed stamped with the time
//! of the re-decode. WSJT-X cannot do this: its decoder runs when the period's samples have
//! arrived (`Detector::writeData` → `dataSink` → `symspec`'s step count), so no samples, no
//! decode. These tests drive the real `RadioLoop::step` with WSJT-X's standard FT8 decoder over
//! one real period of FT8 (`ft8/tests/fixtures/ft8_sample.wav`), the card delivering what each
//! test says, a PSK Reporter aimed at a loopback socket and, where a test needs it, a logger on
//! the WSJT-X UDP feed.

use super::ft_midover::HeldWorker;
use super::*;
use std::collections::BTreeMap;

/// A period start on the wall clock (a multiple of 15 s), so period `p` of a run starts at
/// `T0 + p × PERIOD`.
const T0: f64 = 1_764_720_000_000.0;
const PERIOD: f64 = 15_000.0;
/// The loop's tick in these runs, and the audio the card hands over in one (100 ms at 12 kHz).
const TICK: f64 = 100.0;
const CHUNK: usize = 1_200;

/// One period of real FT8 off the air: 15 s at 12 kHz.
fn fixture() -> Vec<f32> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../ft8/tests/fixtures/ft8_sample.wav"
    );
    let b = std::fs::read(path).expect("the FT8 fixture");
    let mut i = 12usize;
    while i + 8 <= b.len() {
        let sz = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]) as usize;
        let body = i + 8;
        if &b[i..i + 4] == b"data" {
            return b[body..(body + sz).min(b.len())]
                .chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                .collect();
        }
        i = body + sz + (sz & 1);
    }
    panic!("the fixture has no data chunk");
}

/// What the card hands over on a tick `ms` into period `p`.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Card {
    /// Nothing: the card has stopped (radio off, codec gone, stream stalled).
    Nothing,
    /// New samples of silence: a virtual cable whose producer is quiet, a squelched receiver.
    Silence,
    /// The fixture's samples for this moment of the period.
    Fixture,
}

/// `(call, time_secs)` of every spot in one PSK Reporter datagram.
fn uploaded_spots(dgram: &[u8]) -> Vec<(String, u32)> {
    let u16at = |o: usize| u16::from_be_bytes([dgram[o], dgram[o + 1]]) as usize;
    let mut off = 16;
    let mut out = Vec::new();
    while off + 4 <= dgram.len() {
        let (id, len) = (u16at(off), u16at(off + 2));
        if len == 0 {
            break;
        }
        if id == 0x50E3 {
            let body = &dgram[off + 4..off + len];
            let s = |i: &mut usize| {
                let n = body[*i] as usize;
                let v = String::from_utf8_lossy(&body[*i + 1..*i + 1 + n]).into_owned();
                *i += 1 + n;
                v
            };
            let mut i = 0;
            while i < body.len() && body[i] != 0 {
                let call = s(&mut i);
                i += 5; // frequency, snr
                let _mode = s(&mut i);
                let _grid = s(&mut i);
                i += 1; // information source
                let t = u32::from_be_bytes([body[i], body[i + 1], body[i + 2], body[i + 3]]);
                i += 4;
                out.push((call, t));
            }
        }
        off += len;
    }
    out
}

/// The period (of the run) and the message of one WSJT-X UDP Decode datagram, or `None` for any
/// other message type.
fn udp_decode(datagram: &[u8]) -> Option<(u64, String)> {
    let mut r = tempo_net::qds::QdsReader::new(datagram);
    r.read_u32()?; // magic
    r.read_u32()?; // schema
    if r.read_u32()? != tempo_net::wsjtx::msg_type::DECODE {
        return None;
    }
    r.read_utf8()?; // Id
    r.read_bool()?; // New
    let time_ms = u64::from(r.read_u32()?); // the period's start, ms since midnight UTC
    let t0_ms = (T0 as u64) % 86_400_000;
    let period = (time_ms - t0_ms) / PERIOD as u64;
    r.read_i32()?; // snr
    r.read_f64()?; // dt
    r.read_u32()?; // df
    r.read_utf8()?; // mode
    let message = r.read_utf8()?.unwrap_or_default();
    Some((period, message.trim().to_string()))
}

/// What one run saw, all keyed by the period of the run whose audio a pass read.
#[derive(Default)]
struct Seen {
    /// Decode passes dispatched (early, 47 step, full, boundary).
    passes: BTreeMap<u64, usize>,
    /// The messages the passes found.
    decodes: BTreeMap<u64, Vec<String>>,
    /// `(message, Hz, DT)` of the same, in the order found.
    lines: BTreeMap<u64, Vec<(String, f32, f32)>>,
    /// Spots uploaded to PSK Reporter, and spots still queued for the next upload.
    spots: Vec<(String, u32)>,
    /// WSJT-X UDP Decode datagrams, by the period they name.
    udp: BTreeMap<u64, Vec<String>>,
    /// The no-delivery fuse's count at the end, and whether the ring was empty right after it
    /// first tripped.
    capture_stalls: usize,
    ring_empty_after_stall: Option<bool>,
}

impl Seen {
    fn decodes_in(&self, p: u64) -> Vec<String> {
        let mut d = self.decodes.get(&p).cloned().unwrap_or_default();
        d.sort();
        d.dedup();
        d
    }
    /// The periods from `from` on that produced any decode.
    fn decoded_from(&self, from: u64) -> Vec<(u64, usize)> {
        self.decodes
            .iter()
            .filter(|(p, d)| **p >= from && !d.is_empty())
            .map(|(p, d)| (*p, d.len()))
            .collect()
    }
}

/// Run the loop over `periods` (ranges of the run's periods; a gap between two is the wall clock
/// jumping, as a long run or a resume from sleep does), the card handing over `card(p, ms)` each
/// tick. `streaming` marks the card's stream live, which arms the no-delivery fuse; `pause` sleeps
/// for real once, on the first tick of that period, so the fuse's monotonic clock can run out.
fn run(
    engine: &Arc<Mutex<Engine>>,
    periods: &[std::ops::RangeInclusive<u64>],
    card: impl Fn(u64, f64) -> Card,
    streaming: bool,
    pause: Option<(u64, u64)>,
    udp: bool,
) -> Seen {
    let psk = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    psk.set_nonblocking(true).unwrap();
    let reporter = PskReporter::with_target(&psk.local_addr().unwrap().to_string());
    let logger = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    logger.set_nonblocking(true).unwrap();
    let server =
        WsjtxServer::new("127.0.0.1:0".parse().unwrap(), logger.local_addr().unwrap()).unwrap();
    let sinks = Sinks {
        wsjtx: udp.then_some(&server),
        psk: Some(&reporter),
    };
    let mut backend = MockBackend::new();
    backend.streaming = streaming;
    let mut rig = Rig::vox();
    let mut state = loop_state();
    let worker = HeldWorker::install(&mut state);
    let (mut ra, mut rr) = (mock_reopen_audio(), mock_reopen_rig());
    let mut station = StationSinks::new();
    station.last_psk_flush = T0;
    let audio = fixture();
    let mut seen = Seen::default();
    let base_slot = (T0 / PERIOD) as u64;

    for range in periods {
        for p in range.clone() {
            let mut ms = 0.0;
            while ms < PERIOD {
                let what = card(p, ms);
                match what {
                    Card::Nothing => {}
                    Card::Silence => backend.queue_capture(vec![0.0; CHUNK]),
                    Card::Fixture => {
                        let at = (ms / 1000.0 * 12_000.0) as usize;
                        let end = (at + CHUNK).min(audio.len());
                        backend.queue_capture(audio[at.min(end)..end].to_vec());
                    }
                }
                let now = T0 + p as f64 * PERIOD + ms + 50.0;
                state
                    .step(
                        engine,
                        &mut backend,
                        &mut rig,
                        &sinks,
                        now,
                        &mut ra,
                        &mut rr,
                        &mut station,
                    )
                    .unwrap();
                while let Some(r) = worker.try_decode() {
                    let heard = r.slot() - 1 - base_slot;
                    *seen.passes.entry(heard).or_default() += 1;
                    seen.decodes
                        .entry(heard)
                        .or_default()
                        .extend(worker.found_messages());
                    seen.lines
                        .entry(heard)
                        .or_default()
                        .extend(worker.found_lines());
                    worker.land(r);
                    // The decode ran in this thread, for real seconds, between two ticks that are
                    // milliseconds apart on the loop's clock, and this extra tick hands over
                    // nothing: with the stream marked live, the no-delivery fuse would read that
                    // as a stall the card never had.
                    let streaming = std::mem::replace(&mut backend.streaming, false);
                    state
                        .step(
                            engine,
                            &mut backend,
                            &mut rig,
                            &sinks,
                            now + 1.0,
                            &mut ra,
                            &mut rr,
                            &mut station,
                        )
                        .unwrap();
                    backend.streaming = streaming;
                }
                if seen.ring_empty_after_stall.is_none() && state.capture_stalls > 0 {
                    seen.ring_empty_after_stall = Some(state.rx.is_empty());
                }
                let mut buf = [0u8; 4096];
                while let Ok((n, _)) = psk.recv_from(&mut buf) {
                    seen.spots.extend(uploaded_spots(&buf[..n]));
                }
                while let Ok((n, _)) = logger.recv_from(&mut buf) {
                    if let Some((period, msg)) = udp_decode(&buf[..n]) {
                        seen.udp.entry(period).or_default().push(msg);
                    }
                }
                if pause.is_some_and(|(at, _)| at == p) && ms == 0.0 {
                    std::thread::sleep(Duration::from_millis(pause.unwrap().1));
                }
                ms += TICK;
            }
        }
    }
    seen.spots.extend(
        station
            .psk_spots
            .iter()
            .map(|s| (s.call.clone(), s.time_secs)),
    );
    seen.capture_stalls = state.capture_stalls;
    seen
}

/// The latest time a spot of period 1's own audio can carry: its boundary pass folds a moment
/// after period 2 starts.
fn last_spot_time_of_period_1() -> u32 {
    ((T0 + 2.0 * PERIOD) / 1000.0) as u32 + 2
}

/// The card delivers period 1 up to `stop_ms` into it and nothing after, ever.
fn stops_at(stop_ms: f64) -> impl Fn(u64, f64) -> Card {
    move |p, ms| match p {
        0 => Card::Silence,
        1 if ms < stop_ms => Card::Fixture,
        _ => Card::Nothing,
    }
}

/// Consecutive silent periods, then the wall clock jumping twice past the five-minute spot
/// cache, as a station left running overnight does.
const OVERNIGHT: [std::ops::RangeInclusive<u64>; 3] = [0..=6, 26..=28, 50..=51];

fn assert_stops(seen: &Seen, what: &str) {
    assert!(
        !seen.decodes_in(1).is_empty(),
        "{what}: premise — period 1's own audio decodes"
    );
    assert_eq!(
        seen.decoded_from(2),
        vec![],
        "{what}: after the card stopped, no period may decode (period, decodes)"
    );
    let stale: Vec<_> = seen
        .spots
        .iter()
        .filter(|(_, t)| *t > last_spot_time_of_period_1())
        .collect();
    assert!(
        stale.is_empty(),
        "{what}: spots uploaded from audio that never arrived: {stale:?}"
    );
}

/// PROMISE 1. The card stops 12 s into a period, the moment that keeps the old period nearest
/// alignment: on main 17-18 stations decoded again in every silent period, and PSK Reporter got
/// them again each time the spot cache let a call through.
#[test]
fn a_card_that_stops_mid_period_is_not_decoded_again() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(&engine, &OVERNIGHT, stops_at(12_000.0), false, None, false);
    assert_stops(&seen, "stopped 12 s into the period");
    assert_eq!(
        seen.passes.keys().filter(|p| **p >= 2).count(),
        0,
        "no decode pass even starts on a period that delivered nothing: {:?}",
        seen.passes
    );
}

/// PROMISE 1. The card stops at a period's end. A boundary the clock skips used to decode the
/// whole stale ring.
#[test]
fn a_card_that_stops_at_a_period_end_is_not_decoded_again() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(&engine, &OVERNIGHT, stops_at(PERIOD), false, None, false);
    assert_stops(&seen, "stopped at the period's end");
}

/// PROMISE 1, on the decoder Nexus runs by default (the JTDX-style one): the same passes, the
/// same gate.
#[test]
fn the_default_decoder_does_not_decode_a_stopped_card_again() {
    let engine = Arc::new(Mutex::new(Engine::new("W9XYZ", "EN37", 0)));
    engine.lock().unwrap().set_tier(Tier::Ft8);
    let seen = run(&engine, &[0..=4], stops_at(12_000.0), false, None, false);
    assert_stops(&seen, "the default decoder");
}

/// PROMISE 1, the backstop: a streaming card that goes quiet trips the no-delivery fuse, and the
/// fuse drops what the ring held — the reopen it asks for used to leave it in place.
#[test]
fn the_no_delivery_fuse_drops_the_ring() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=4],
        stops_at(PERIOD),
        true,
        Some((2, 3_300)),
        false,
    );
    assert!(seen.capture_stalls >= 1, "premise: the fuse tripped");
    assert_eq!(
        seen.ring_empty_after_stall,
        Some(true),
        "the ring is empty once the fuse has tripped"
    );
    assert_stops(&seen, "the fuse tripped");
}

/// PROMISE 2. A card that keeps delivering: the fixture in periods 1 and 3 (one parity, as a
/// real station transmits), new silence between. Every period with audio decodes, every decode
/// reaches the logger, and the spots are queued. (Period 3 finds a few lines fewer than period 1
/// on any build: the decoder's history of period 1 changes what it tries.) The decodes, spots and
/// datagrams are printed so a run on the code before the fix can be compared line for line.
#[test]
fn a_card_that_keeps_delivering_decodes_as_before() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=4],
        |p, _| match p {
            1 | 3 => Card::Fixture,
            _ => Card::Silence,
        },
        false,
        None,
        true,
    );
    for p in 0..=4 {
        eprintln!(
            "period {p}: {} passes, decodes {:?}",
            seen.passes.get(&p).copied().unwrap_or(0),
            seen.decodes.get(&p)
        );
    }
    eprintln!("spots {:?}", seen.spots);
    eprintln!("udp {:?}", seen.udp);
    // How many lines a pass finds before its real-time give-up varies with the machine's load.
    let one = seen.decodes_in(1);
    let three = seen.decodes_in(3);
    assert!(one.len() >= 10, "period 1 decodes the fixture: {one:?}");
    assert!(three.len() >= 10, "period 3 decodes it again: {three:?}");
    for p in [0, 2, 4] {
        assert!(
            seen.decodes_in(p).is_empty(),
            "period {p} held only silence"
        );
    }
    assert!(!seen.spots.is_empty(), "the station's spots are queued");
    for (p, decoded) in [(1, one), (3, three)] {
        let mut sent = seen.udp.get(&p).cloned().unwrap_or_default();
        sent.sort();
        sent.dedup();
        assert_eq!(
            sent, decoded,
            "every decode of period {p} reaches the logger"
        );
    }
}

/// PROMISE 3. A virtual cable whose producer goes quiet keeps handing over NEW silence. That is
/// a live card: every period is still decoded (and finds nothing), and the no-delivery fuse never
/// trips.
#[test]
fn new_silence_is_a_live_card() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=5],
        |p, _| match p {
            1 => Card::Fixture,
            _ => Card::Silence,
        },
        true,
        None,
        false,
    );
    assert!(!seen.decodes_in(1).is_empty(), "premise: period 1 decodes");
    for p in 2..=4 {
        assert!(
            seen.passes.get(&p).copied().unwrap_or(0) >= 1,
            "period {p}'s silence is decoded, as any delivered audio is: {:?}",
            seen.passes
        );
    }
    assert_eq!(seen.decoded_from(2), vec![], "silence decodes nothing");
    assert_eq!(
        seen.capture_stalls, 0,
        "a card delivering silence is not stalled"
    );
}

/// PROMISE 4. The card stops 12 s into period 1 and comes back 5 s into period 4: that partial
/// period is not decoded (WSJT-X's decoder never reaches its moment in it either), and the first
/// whole period after it decodes in full — nothing of the old ring is left to spoil it.
#[test]
fn audio_that_resumes_mid_period_decodes_from_the_next_whole_period() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=6],
        |p, ms| match p {
            0 | 6 => Card::Silence,
            1 if ms < 12_000.0 => Card::Fixture,
            5 => Card::Fixture,
            4 if ms >= 5_000.0 => Card::Silence,
            _ => Card::Nothing,
        },
        false,
        None,
        false,
    );
    let one = seen.decodes_in(1);
    assert!(!one.is_empty(), "premise: period 1 decodes");
    for p in 2..=4 {
        assert!(
            seen.decodes_in(p).is_empty(),
            "period {p} had no whole period of new audio: {:?}",
            seen.decodes_in(p)
        );
    }
    // At least what period 1's early pass found: how many lines a pass finds before its real-time
    // give-up varies with the machine's load.
    let five = seen.decodes_in(5);
    assert!(
        five.len() >= one.len().max(10),
        "the first whole period decodes the fixture in full: {five:?}"
    );
}

/// PROMISE 5, in the loop. A source that hands the same audio over in consecutive periods (a
/// station cannot transmit in both parities, so this is a loop, never the air): the decodes still
/// reach the screen, but from the third repeat on their WSJT-X UDP Decodes are held.
///
/// A repeat is the guard's: the same line within 1 Hz and 0.1 s of one the period before handed
/// on. Which pass finds a line, and so its exact frequency and DT, varies with the machine's load
/// (the early pass gives up on the real clock), so each line is judged by the first decode of it
/// the worker handed on, the one the loop sent on.
#[test]
fn the_same_decodes_in_both_parities_are_held_from_the_logger() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=4],
        |p, _| match p {
            1..=3 => Card::Fixture,
            _ => Card::Silence,
        },
        false,
        None,
        true,
    );
    let first = |p: u64| {
        let mut out: Vec<(String, f32, f32)> = Vec::new();
        for l in seen.lines.get(&p).cloned().unwrap_or_default() {
            if !out.iter().any(|o| o.0 == l.0) {
                out.push(l);
            }
        }
        out
    };
    let repeats = |p: u64| -> Vec<String> {
        let before = first(p - 1);
        first(p)
            .into_iter()
            .filter(|l| {
                before
                    .iter()
                    .any(|b| b.0 == l.0 && (b.1 - l.1).abs() <= 1.0 && (b.2 - l.2).abs() <= 0.1)
            })
            .map(|l| l.0)
            .collect()
    };
    let sent = |p| seen.udp.get(&p).cloned().unwrap_or_default();
    let one = seen.decodes_in(1);
    assert!(one.len() >= 10, "premise: period 1 decodes the fixture");
    assert!(sent(1).len() >= one.len(), "period 1 reaches the logger");
    for p in [2, 3] {
        assert!(
            seen.decodes_in(p).len() >= 10,
            "the screen still sees period {p}: {:?}",
            seen.decodes_in(p)
        );
        assert!(
            repeats(p).len() >= 3,
            "premise: period {p} repeats the one before"
        );
    }
    let repeats_sent = |p: u64| {
        let r = repeats(p);
        sent(p)
            .into_iter()
            .filter(|m| r.contains(m))
            .collect::<Vec<_>>()
    };
    assert!(
        repeats_sent(2).len() <= 2,
        "period 2 repeats period 1 in the other parity: at most the two repeats before the third \
         go out, sent {:?}",
        repeats_sent(2)
    );
    assert_eq!(
        repeats_sent(3),
        Vec::<String>::new(),
        "period 3 is the same episode: no repeat goes out"
    );
}
