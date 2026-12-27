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
    recording("ft8/tests/fixtures/ft8_sample.wav")
}

/// The samples of a recording under `crates/`.
pub(super) fn recording(file: &str) -> Vec<f32> {
    let path = format!("{}/../{file}", env!("CARGO_MANIFEST_DIR"));
    let b = std::fs::read(path).expect("the recording");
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
    panic!("the recording has no data chunk");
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
    /// A burst: everything due from this many ms into the RUN (period 0's start) to this tick's
    /// end, which may reach back into the period before, as a card that hands its audio over in
    /// irregular blocks does. The fixture's samples in odd periods, silence in even ones.
    BurstSince(f64),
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
    /// Of those, the period's own decode: its full pass, or its boundary's.
    finals: BTreeMap<u64, usize>,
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
                    Card::BurstSince(since) => {
                        let per = (PERIOD / 1000.0 * 12_000.0) as usize;
                        let from = (since / 1000.0 * 12_000.0) as usize;
                        let to = ((p as f64 * PERIOD + ms) / 1000.0 * 12_000.0) as usize + CHUNK;
                        backend.queue_capture(
                            (from..to)
                                .map(|i| match (i / per) % 2 {
                                    1 => audio.get(i % per).copied().unwrap_or(0.0),
                                    _ => 0.0,
                                })
                                .collect(),
                        );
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
                    if r.pass() == DecodePass::Boundary {
                        *seen.finals.entry(heard).or_default() += 1;
                    }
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

/// The card starts `late_ms` into period 1 (launch, a reopen) with nothing before it, then
/// delivers on; period 2 is silence.
fn starts_late(late_ms: f64) -> impl Fn(u64, f64) -> Card {
    move |p, ms| match p {
        0 => Card::Nothing,
        1 if ms < late_ms => Card::Nothing,
        1 => Card::Fixture,
        _ => Card::Silence,
    }
}

/// PROMISE 1 of the parity round. Audio that begins 2.5 s into an FT8 period: WSJT-X 3.0.2 still
/// runs its early decode there, because its count restarts at the first sample written and the
/// pass runs at 41 steps of it (`RxRing::holds_pass`), which arrive 14.3 s into the period. That
/// is past the early pass's 13.4 s give-up, so it keeps what its first sync candidate finds, as
/// WSJT-X's does (`ft8_decode.f90:240-242`); the full pass's 50 steps are never reached.
#[test]
fn audio_that_starts_2_5_s_late_decodes_like_wsjtx() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(&engine, &[0..=2], starts_late(2_500.0), false, None, false);
    eprintln!("passes {:?} decodes {:?}", seen.passes, seen.decodes);
    assert_eq!(
        seen.passes.get(&1).copied(),
        Some(1),
        "the early pass, and only it, runs on the late period: {:?}",
        seen.passes
    );
    assert!(
        !seen.decodes_in(1).is_empty(),
        "and finds what its first candidate holds"
    );
}

/// The same 3 s late: 41 steps of it arrive at 14.8 s, after the full pass's 14.4 s moment. The
/// full pass's own count (50 steps) is never reached, so the early pass is still the one due, as
/// in WSJT-X, whose passes each wait for their own count.
#[test]
fn audio_that_starts_3_s_late_still_reaches_the_early_count() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(&engine, &[0..=2], starts_late(3_000.0), false, None, false);
    assert_eq!(
        seen.passes.get(&1).copied(),
        Some(1),
        "the early pass runs on the late period: {:?}",
        seen.passes
    );
}

/// The same 1.5 s late: the early pass's 41 steps arrive at 13.3 s, before its give-up, so it
/// decodes as WSJT-X's does. (The 47 step's count arrives at 15.04 s, after the period.)
#[test]
fn audio_that_starts_1_5_s_late_gets_its_early_pass() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(&engine, &[0..=2], starts_late(1_500.0), false, None, false);
    eprintln!("passes {:?} decodes {:?}", seen.passes, seen.decodes);
    assert!(
        seen.passes.get(&1).copied().unwrap_or(0) >= 1,
        "the early pass runs: {:?}",
        seen.passes
    );
    assert!(!seen.decodes_in(1).is_empty(), "and decodes");
}

/// The same 3.5 s late: 41 steps of it would arrive at 15.3 s, after the period ends, so WSJT-X
/// never decodes that period and neither does Nexus; the next whole period decodes.
#[test]
fn audio_that_starts_3_5_s_late_waits_for_the_next_period() {
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=3],
        |p, ms| match p {
            0 => Card::Nothing,
            1 if ms < 3_500.0 => Card::Nothing,
            1 | 2 => Card::Fixture,
            _ => Card::Silence,
        },
        false,
        None,
        false,
    );
    assert_eq!(
        seen.passes.get(&1),
        None,
        "no pass on a period whose count is never reached: {:?}",
        seen.passes
    );
    assert!(
        seen.decodes_in(2).len() >= 10,
        "the next whole period decodes: {:?}",
        seen.decodes_in(2)
    );
}

/// A card that hands its audio over in irregular blocks of 0.5-1 s (a USB codec, a network
/// source, a busy computer), on its own rhythm across period boundaries, is a live card: every
/// period is decoded, the fixture's in full. Up to a second of audio is always still on its way,
/// so this holds only while a pass allows for that (`FRESH_SLACK_SAMPLES`).
#[test]
fn a_bursty_card_decodes_every_period() {
    // When each burst is handed over (ms into the run, on a tick), 500-1000 ms apart, from a
    // fixed pseudo-random sequence so a run is repeatable. This seed catches period 1 up exactly
    // at its start, then hands it its last burst before 14.3 s and the next after its boundary,
    // so its own decode runs with most of a second of its audio still on the way.
    let mut ends = Vec::new();
    let (mut seed, mut at) = (112u32, 0.0);
    while at < 5.0 * PERIOD {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        at += 500.0 + f64::from((seed >> 16) % 6) * 100.0;
        ends.push(at);
    }
    let gaps: Vec<f64> = ends.windows(2).map(|w| w[1] - w[0]).collect();
    assert!(
        gaps.iter().any(|g| *g >= 900.0) && gaps.iter().any(|g| *g <= 600.0),
        "premise: bursts of 0.5-1 s, irregular: {gaps:?}"
    );
    let last = *ends.iter().rev().find(|&&e| e < 2.0 * PERIOD).unwrap();
    let next = *ends.iter().find(|&&e| e >= 2.0 * PERIOD).unwrap();
    assert!(
        ends.contains(&(PERIOD - TICK)) && last < PERIOD + 14_300.0 && next > 2.0 * PERIOD,
        "premise: period 1 is caught up at its start and not at its end"
    );
    let engine = wsjt_engine(Tier::Ft8);
    let seen = run(
        &engine,
        &[0..=4],
        |p, ms| {
            let t = p as f64 * PERIOD + ms;
            match ends.iter().position(|&e| e == t) {
                Some(0) => Card::BurstSince(0.0),
                Some(i) => Card::BurstSince(ends[i - 1] + TICK),
                None => Card::Nothing,
            }
        },
        false,
        None,
        false,
    );
    eprintln!("passes {:?} finals {:?}", seen.passes, seen.finals);
    for p in 0..=3 {
        assert_eq!(
            seen.finals.get(&p).copied(),
            Some(1),
            "period {p} gets its own decode, the full or boundary pass: {:?}",
            seen.finals
        );
    }
    for p in [1, 3] {
        assert!(
            seen.decodes_in(p).len() >= 10,
            "period {p} decodes the fixture: {:?}",
            seen.decodes_in(p)
        );
    }
}

/// A spot carries the START of the period its decode was heard in, as WSJT-X 3.0.2 does: its
/// `pskPost` builds the spot time from the decode line's own `hhmmss` (widgets/mainwindow.cpp
/// :7568-7580), the same period start `postDecode` sends as the UDP Decode's Time, and
/// `PSKReporterIPFIX.cpp:185` writes it as the record's flowStartSeconds. A full pass folds
/// seconds into the next period, and the spot used to carry that moment instead.
#[test]
fn a_spot_carries_the_start_of_the_period_it_was_heard_in() {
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
        false,
    );
    let start = |p: f64| ((T0 + p * PERIOD) / 1000.0) as u32;
    assert!(
        !seen.spots.is_empty(),
        "premise: the station's spots are queued"
    );
    let off: Vec<_> = seen
        .spots
        .iter()
        .filter(|(_, t)| *t != start(1.0) && *t != start(3.0))
        .collect();
    assert!(
        off.is_empty(),
        "every spot carries period 1's start ({}) or period 3's ({}): {off:?}",
        start(1.0),
        start(3.0)
    );
}
