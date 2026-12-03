//! Property tests for the CI-V reader: the bytes a radio (or anything on its bus, or a network
//! Icom's stream) sends back. Read-only: nothing here builds or sends a command.
//!
//! - ROUND TRIP: a frame's bytes parse back to the frame, and a stream of frames with garbage
//!   between them is split back into the frames however the reads cut it (echoes of the
//!   controller's own frames dropped).
//! - NEVER PANICS: a stream of valid frames damaged any way is split into frames or garbage, and
//!   every frame that comes out goes through every reply decoder, the state fold and the scope
//!   assembler without a panic.
//! - BOUNDED: a stream that opens a frame and never ends it does not grow the splitter's buffer
//!   past its cap, and a burst of such noise logs one line.
//!
//! Every test is named `prop_…`: `cargo test -p tempo-audio prop_` runs them.

use super::*;
use crate::civ::commands::{self, IcomModel};
use crate::civ::scope::ScopeAssembler;
use crate::civ::state::CivState;
use proptest::prelude::*;

/// A byte that is neither half of the framing (`FE`, `FD`).
fn a_body_byte() -> impl Strategy<Value = u8> {
    any::<u8>().prop_filter("framing byte", |b| *b != PREAMBLE && *b != END)
}

/// A frame a radio sends: from a radio address, never the controller's own.
fn a_frame() -> impl Strategy<Value = Frame> {
    (
        a_body_byte(),
        a_body_byte().prop_filter("an echo", |b| *b != CONTROLLER),
        prop_oneof![
            prop::sample::select(vec![
                0x00u8, 0x01, 0x03, 0x04, 0x14, 0x15, 0x16, 0x1A, 0x1C, 0x25, 0x26, 0x27, 0xFB,
                0xFA,
            ]),
            a_body_byte(),
        ],
        prop::collection::vec(a_body_byte(), 0..64),
    )
        .prop_map(|(to, from, cmd, data)| Frame {
            to,
            from,
            cmd,
            data,
        })
}

fn models() -> [Option<IcomModel>; 8] {
    [
        None,
        Some(IcomModel::Ic7300),
        Some(IcomModel::Ic7610),
        Some(IcomModel::Ic9700),
        Some(IcomModel::Ic705),
        Some(IcomModel::Ic905),
        Some(IcomModel::Ic7760),
        Some(IcomModel::Ic7300Mk2),
    ]
}

/// Every reply decoder, the state fold and the scope assembler, on one frame.
fn read_all(f: &Frame, scopes: &mut [ScopeAssembler]) {
    let sub = f.data.first().copied().unwrap_or(0);
    let item = [sub, f.data.get(1).copied().unwrap_or(0)];
    for model in models() {
        let _ = commands::parse_freq(f, model);
        let mut state = CivState::default();
        let _ = state.apply(f, model);
    }
    let _ = commands::parse_mode(f);
    let _ = commands::parse_band_freq(f, sub);
    let _ = commands::parse_band_mode(f, sub);
    let _ = commands::parse_band_data_mode(f, sub);
    let _ = commands::parse_ptt(f);
    let _ = commands::parse_smeter_raw(f);
    let _ = commands::parse_rf_power_raw(f);
    let _ = commands::parse_meter_raw(f, sub);
    let _ = commands::parse_dsp_func(f, sub);
    let _ = commands::parse_mic_gain_raw(f);
    let _ = commands::parse_dsp_level_raw(f, sub);
    let _ = commands::parse_attenuator_db(f);
    let _ = commands::parse_preamp_index(f);
    let _ = commands::parse_ssb_tbw(f);
    let _ = commands::parse_agc_civ(f);
    let _ = commands::parse_data_mode(f);
    let _ = commands::parse_menu_item(f, item);
    let _ = commands::parse_filter_width_code(f);
    let _ = commands::parse_scope_center_mode(f);
    let _ = commands::parse_scope_speed(f);
    let _ = bcd_to_freq(&f.data[..f.data.len().min(6)]);
    let _ = (f.is_ack(), f.is_nak());
    for scope in scopes {
        let _ = scope.push(f);
    }
}

fn scopes() -> Vec<ScopeAssembler> {
    models().into_iter().map(ScopeAssembler::new).collect()
}

/// A scope waveform burst (`27 00`) of `total` frames, the first carrying the header: the shape a
/// radio streams, so the assembler is reached past its first checks.
fn a_scope_burst() -> impl Strategy<Value = Vec<Frame>> {
    (
        1u8..12,
        prop::collection::vec(prop::collection::vec(0u8..0xA0, 0..50), 1..12),
    )
        .prop_map(|(radio, parts)| {
            let total = parts.len() as u8;
            let bcd = |n: u8| ((n / 10) << 4) | (n % 10);
            parts
                .into_iter()
                .enumerate()
                .map(|(i, mut points)| {
                    let mut data = vec![0x00, 0x00, bcd(i as u8 + 1), bcd(total)];
                    if i == 0 {
                        // Mode, two 5-byte BCD edges, out-of-range flag.
                        data.extend([
                            0x01, 0x00, 0x00, 0x00, 0x14, 0x00, 0x00, 0x00, 0x00, 0x15, 0x00, 0x00,
                        ]);
                    }
                    data.append(&mut points);
                    Frame {
                        to: CONTROLLER,
                        from: radio,
                        cmd: 0x27,
                        data,
                    }
                })
                .collect()
        })
}

/// One way to damage a byte stream.
#[derive(Debug, Clone)]
enum Damage {
    Byte(prop::sample::Index, u8),
    Insert(prop::sample::Index, Vec<u8>),
    Remove(prop::sample::Index, usize),
}

fn damage() -> impl Strategy<Value = Damage> {
    let framing = prop_oneof![any::<u8>(), Just(PREAMBLE), Just(END), Just(CONTROLLER)];
    prop_oneof![
        (any::<prop::sample::Index>(), framing).prop_map(|(i, b)| Damage::Byte(i, b)),
        (
            any::<prop::sample::Index>(),
            prop::collection::vec(any::<u8>(), 1..8)
        )
            .prop_map(|(i, b)| Damage::Insert(i, b)),
        (any::<prop::sample::Index>(), 1usize..8).prop_map(|(i, n)| Damage::Remove(i, n)),
    ]
}

fn apply(mut bytes: Vec<u8>, damages: &[Damage]) -> Vec<u8> {
    for d in damages {
        if bytes.is_empty() {
            break;
        }
        match d {
            Damage::Byte(i, b) => {
                let at = i.index(bytes.len());
                bytes[at] = *b;
            }
            Damage::Insert(i, more) => {
                let at = i.index(bytes.len() + 1);
                bytes.splice(at..at, more.iter().copied());
            }
            Damage::Remove(i, n) => {
                let at = i.index(bytes.len());
                let end = (at + n).min(bytes.len());
                bytes.drain(at..end);
            }
        }
    }
    bytes
}

fn pieces<'a>(bytes: &'a [u8], cuts: &[prop::sample::Index]) -> Vec<&'a [u8]> {
    let mut at: Vec<usize> = cuts.iter().map(|i| i.index(bytes.len() + 1)).collect();
    at.extend([0, bytes.len()]);
    at.sort_unstable();
    at.windows(2).map(|w| &bytes[w[0]..w[1]]).collect()
}

proptest! {
    /// A frame's bytes parse back to the frame; a stream of frames, garbage between them and the
    /// controller's own echoes among them, splits back into the radio's frames however it is cut.
    #[test]
    fn prop_civ_frames_round_trip_through_the_splitter(
        frames in prop::collection::vec(
            (a_frame(), prop::collection::vec(a_body_byte(), 0..6), any::<bool>()),
            0..8,
        ),
        cuts in prop::collection::vec(any::<prop::sample::Index>(), 0..10),
    ) {
        let mut stream = Vec::new();
        let mut want = Vec::new();
        for (f, garbage, echo) in &frames {
            prop_assert_eq!(Frame::parse(&f.to_bytes()), Some(f.clone()));
            stream.extend_from_slice(garbage);
            if *echo {
                // What the controller sent, heard back on the shared bus.
                let mut e = f.clone();
                e.from = CONTROLLER;
                stream.extend(e.to_bytes());
            }
            stream.extend(f.to_bytes());
            want.push(f.clone());
        }
        let mut splitter = FrameSplitter::new();
        let mut got = Vec::new();
        for piece in pieces(&stream, &cuts) {
            got.extend(splitter.push(piece));
        }
        prop_assert_eq!(got, want);
    }

    /// A stream of frames (scope bursts among them) damaged any way splits into frames that
    /// every decoder reads or refuses, never a panic.
    #[test]
    fn prop_civ_damaged_streams_never_panic(
        frames in prop::collection::vec(a_frame(), 0..6),
        burst in a_scope_burst(),
        damages in prop::collection::vec(damage(), 0..8),
        cuts in prop::collection::vec(any::<prop::sample::Index>(), 0..6),
    ) {
        let stream: Vec<u8> = burst.iter().chain(&frames).flat_map(Frame::to_bytes).collect();
        let stream = apply(stream, &damages);
        let mut splitter = FrameSplitter::new();
        let mut scopes = scopes();
        for piece in pieces(&stream, &cuts) {
            for f in splitter.push(piece) {
                read_all(&f, &mut scopes);
            }
        }
        let _ = Frame::parse(&stream);
    }

    /// A frame of any bytes at all goes through every decoder without a panic.
    #[test]
    fn prop_civ_any_frame_is_read_or_refused(
        cmd in prop_oneof![
            prop::sample::select(vec![
                0x00u8, 0x01, 0x03, 0x04, 0x14, 0x15, 0x16, 0x1A, 0x1C, 0x25, 0x26, 0x27,
            ]),
            any::<u8>(),
        ],
        data in prop_oneof![
            prop::collection::vec(any::<u8>(), 0..8),
            prop::collection::vec(any::<u8>(), 0..80),
        ],
    ) {
        let f = Frame { to: CONTROLLER, from: 0x94, cmd, data };
        read_all(&f, &mut scopes());
    }

    /// A frame that is opened and never ended does not grow the splitter without bound: what it
    /// holds stays within a few frames' worth however much arrives.
    #[test]
    fn prop_civ_an_unended_frame_is_bounded(
        body in prop::collection::vec(a_body_byte(), 1..512),
        repeats in 1usize..200,
    ) {
        let mut splitter = FrameSplitter::new();
        splitter.push(&[PREAMBLE, PREAMBLE]);
        for _ in 0..repeats {
            prop_assert!(splitter.push(&body).is_empty());
        }
        prop_assert!(splitter.buf.len() <= MAX_HELD, "holding {} bytes", splitter.buf.len());
    }

    /// The longest frame a radio sends, a network scope sweep in one frame (the 704-byte
    /// division of an IC-7610 or IC-7760: header and 689 points up to `C8`, 711 bytes on the
    /// wire), comes through whole among other frames however the reads cut the stream.
    #[test]
    fn prop_civ_the_longest_scope_frame_splits_whole(
        before in prop::collection::vec(a_frame(), 0..4),
        points in prop::collection::vec(0u8..=0xC8, 689),
        after in prop::collection::vec(a_frame(), 0..4),
        cuts in prop::collection::vec(any::<prop::sample::Index>(), 0..40),
    ) {
        let mut data = vec![0x00, 0x00, 0x01, 0x01, 0x00];
        data.extend([0x00, 0x00, 0x00, 0x14, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00, 0x00]);
        data.extend(&points);
        let sweep = Frame { to: CONTROLLER, from: 0x98, cmd: 0x27, data };
        prop_assert_eq!(sweep.to_bytes().len(), 711);
        let want: Vec<Frame> =
            before.into_iter().chain([sweep]).chain(after).collect();
        let stream: Vec<u8> = want.iter().flat_map(Frame::to_bytes).collect();
        let mut splitter = FrameSplitter::new();
        let mut got = Vec::new();
        for piece in pieces(&stream, &cuts) {
            got.extend(splitter.push(piece));
        }
        prop_assert_eq!(got, want);
    }
}

/// The minimal case the bounded property found: `FE FE`, then 4,104 bytes with no `FD` in them,
/// and the splitter holds all of them (and would hold any number more). A radio does not send
/// this; a bus with a fault, a wrong baud rate that never produces `FD`, or a network peer could.
#[test]
fn an_unended_frame_does_not_grow_the_splitter_without_bound() {
    let mut body = vec![0u8; 101];
    body.extend([48, 75, 163, 182, 20, 179, 108, 171, 233, 19, 193, 33, 165]);
    let mut splitter = FrameSplitter::new();
    splitter.push(&[PREAMBLE, PREAMBLE]);
    for _ in 0..36 {
        assert!(splitter.push(&body).is_empty());
    }
    assert!(
        splitter.buf.len() <= MAX_HELD,
        "holding {} bytes",
        splitter.buf.len()
    );
}

/// A long burst of noise — open frames past the cap, new preambles cutting off old frames, read
/// after read — logs ONE drop, and a good frame after it ends the burst, so the next burst logs
/// one more.
#[test]
fn a_burst_of_noise_logs_one_drop() {
    let mut splitter = FrameSplitter::new();
    for _ in 0..50 {
        splitter.push(&[PREAMBLE, PREAMBLE]);
        splitter.push(&[0x11; 2000]);
        splitter.push(&[PREAMBLE, PREAMBLE, 0xE0, 0xA2, 0x03, 0x00]);
    }
    assert_eq!(splitter.drops_logged, 1);
    let ack = [PREAMBLE, PREAMBLE, 0xE0, 0xA2, OK, END];
    assert_eq!(splitter.push(&ack).len(), 1);
    splitter.push(&[PREAMBLE, PREAMBLE]);
    splitter.push(&[0x11; 2000]);
    assert_eq!(splitter.drops_logged, 2);
}
