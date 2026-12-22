//! Property tests for [`parse_inbound`]: the WSJT-X UDP reader, whose input is any datagram that
//! reaches the port — another program on the network, a scanner, a damaged packet.
//!
//! - What the encoders write, the reader reads back as the same values (round trip).
//! - A valid datagram damaged in any way — cut short, a byte changed, bytes inserted or repeated,
//!   a length prefix rewritten to a huge value, the message type swapped — is read as a message
//!   or refused, never a panic.
//! - A length prefix larger than the datagram is refused without allocating its size: the string
//!   reader slices what is there and allocates no more than the datagram holds.
//!
//! Every test is named `prop_…`, so `cargo test -p tempo-net prop_` runs them all; the case
//! count is modest here and raised by `PROPTEST_CASES` for a deep run.

use super::*;
use proptest::prelude::*;

/// Any text up to `max` characters, controls, NUL and every plane included.
fn text(max: usize) -> impl Strategy<Value = String> {
    prop::collection::vec(any::<char>(), 0..=max).prop_map(|v| v.into_iter().collect())
}

/// What an operator could have typed as the station's own grid: any text, a grid in either case, or
/// letters and digits that may be no grid, with or without spaces around it.
fn a_typed_grid() -> impl Strategy<Value = String> {
    prop_oneof![
        text(12),
        "[ ]?[A-Xa-x]{2}[0-9]{2}([A-Xa-x]{2})?[ ]?",
        "[ ]{0,2}[A-Za-z0-9]{0,12}[ ]{0,2}",
    ]
}

/// One way to damage a datagram.
#[derive(Debug, Clone)]
enum Damage {
    /// Cut it short at a point.
    Cut(prop::sample::Index),
    /// Replace one byte.
    Byte(prop::sample::Index, u8),
    /// Insert bytes at a point.
    Insert(prop::sample::Index, Vec<u8>),
    /// Repeat a run of it in place.
    Repeat(prop::sample::Index, usize),
    /// Overwrite four bytes with a big-endian `u32`: a length prefix or a type that lies.
    Word(prop::sample::Index, u32),
}

fn damage() -> impl Strategy<Value = Damage> {
    let word = prop_oneof![
        Just(0xFFFF_FFFFu32),
        Just(0xFFFF_FFFE),
        Just(0x7FFF_FFFF),
        Just(0x8000_0000),
        0u32..64,
        any::<u32>(),
    ];
    prop_oneof![
        any::<prop::sample::Index>().prop_map(Damage::Cut),
        (any::<prop::sample::Index>(), any::<u8>()).prop_map(|(i, b)| Damage::Byte(i, b)),
        (
            any::<prop::sample::Index>(),
            prop::collection::vec(any::<u8>(), 1..16)
        )
            .prop_map(|(i, b)| Damage::Insert(i, b)),
        (any::<prop::sample::Index>(), 1usize..32).prop_map(|(i, n)| Damage::Repeat(i, n)),
        (any::<prop::sample::Index>(), word).prop_map(|(i, w)| Damage::Word(i, w)),
    ]
}

fn apply(mut bytes: Vec<u8>, damages: &[Damage]) -> Vec<u8> {
    for d in damages {
        if bytes.is_empty() {
            break;
        }
        match d {
            Damage::Cut(i) => bytes.truncate(i.index(bytes.len())),
            Damage::Byte(i, b) => {
                let at = i.index(bytes.len());
                bytes[at] = *b;
            }
            Damage::Insert(i, more) => {
                let at = i.index(bytes.len() + 1);
                bytes.splice(at..at, more.iter().copied());
            }
            Damage::Repeat(i, n) => {
                let at = i.index(bytes.len());
                let end = (at + n).min(bytes.len());
                let run = bytes[at..end].to_vec();
                bytes.splice(at..at, run);
            }
            Damage::Word(i, w) => {
                let at = i.index(bytes.len());
                for (k, b) in w.to_be_bytes().iter().enumerate() {
                    if let Some(slot) = bytes.get_mut(at + k) {
                        *slot = *b;
                    }
                }
            }
        }
    }
    bytes
}

/// A `Decode` (type 2) a sender could write, with its id.
fn a_decode() -> impl Strategy<Value = (String, Inbound)> {
    (
        text(12),
        (any::<bool>(), any::<u32>(), any::<i32>(), -1.0e6f64..1.0e6),
        (
            any::<u32>(),
            text(10),
            text(40),
            any::<bool>(),
            any::<bool>(),
        ),
    )
        .prop_map(
            |(id, (new, time_ms, snr, delta_time), (delta_freq, mode, message, lc, off_air))| {
                let decode = Inbound::Decode {
                    id: id.clone(),
                    new,
                    time_ms,
                    snr,
                    delta_time,
                    delta_freq,
                    mode,
                    message,
                    low_confidence: lc,
                    off_air,
                };
                (id, decode)
            },
        )
}

/// A `QSOLogged` (type 5) a sender could write. Times are whole seconds from 1900 to 2100, the
/// span a log holds.
fn a_logged_qso() -> impl Strategy<Value = LoggedQso> {
    let when = -2_208_988_800i64..4_102_444_800;
    (
        (when.clone(), text(12), text(8), any::<u64>(), text(8)),
        (text(6), text(6), text(6), text(30), text(20)),
        (when, text(12), text(12), a_typed_grid(), text(12)),
        (text(12), text(8), text(10), text(6), text(12)),
    )
        .prop_map(
            |(
                (time_off, dx_call, dx_grid, tx_freq, mode),
                (report_sent, report_recvd, tx_power, comments, name),
                (time_on, op_call, my_call, my_grid, exchange_sent),
                (exchange_recvd, adif_propmode, satellite, sat_mode, freq_rx),
            )| LoggedQso {
                time_off,
                dx_call,
                dx_grid,
                tx_freq,
                mode,
                report_sent,
                report_recvd,
                tx_power,
                comments,
                name,
                time_on,
                op_call,
                my_call,
                my_grid,
                exchange_sent,
                exchange_recvd,
                adif_propmode,
                satellite,
                sat_mode,
                freq_rx,
            },
        )
}

fn encode_logged(id: &str, q: &LoggedQso) -> Vec<u8> {
    encode_qso_logged(
        id,
        &QsoLogged {
            time_off: q.time_off,
            dx_call: &q.dx_call,
            dx_grid: &q.dx_grid,
            tx_freq: q.tx_freq,
            mode: &q.mode,
            report_sent: &q.report_sent,
            report_recvd: &q.report_recvd,
            tx_power: &q.tx_power,
            comments: &q.comments,
            name: &q.name,
            time_on: q.time_on,
            op_call: &q.op_call,
            my_call: &q.my_call,
            my_grid: &q.my_grid,
            exchange_sent: &q.exchange_sent,
            exchange_recvd: &q.exchange_recvd,
            adif_propmode: &q.adif_propmode,
            satellite: &q.satellite,
            sat_mode: &q.sat_mode,
            freq_rx: &q.freq_rx,
        },
    )
}

fn encode_inbound_decode(id: &str, d: &Inbound) -> Vec<u8> {
    let Inbound::Decode {
        new,
        time_ms,
        snr,
        delta_time,
        delta_freq,
        mode,
        message,
        low_confidence,
        off_air,
        ..
    } = d
    else {
        unreachable!("a_decode makes decodes")
    };
    encode_decode(
        id,
        &Decode {
            new: *new,
            time_ms: *time_ms,
            snr: *snr,
            delta_time: *delta_time,
            delta_freq: *delta_freq,
            mode,
            message,
            low_confidence: *low_confidence,
            off_air: *off_air,
        },
    )
}

/// A valid datagram of any kind the reader meets: the ones Nexus's encoders write, and the
/// controller requests (Reply, Halt Tx, Free Text, Location, Highlight Callsign) laid out by hand
/// from the protocol's field order.
fn a_datagram() -> impl Strategy<Value = Vec<u8>> {
    let hand = (
        prop::sample::select(vec![
            msg_type::REPLY,
            msg_type::HALT_TX,
            msg_type::FREE_TEXT,
            msg_type::LOCATION,
            msg_type::HIGHLIGHT_CALLSIGN,
            msg_type::REPLAY,
            msg_type::CLOSE,
            msg_type::SWITCH_CONFIGURATION,
        ]),
        text(10),
        text(20),
        any::<u32>(),
        any::<i32>(),
        any::<bool>(),
    )
        .prop_map(|(kind, id, words, n, snr, flag)| {
            let mut w = header(&id, kind);
            match kind {
                msg_type::REPLY => {
                    w.put_qtime(n)
                        .put_i32(snr)
                        .put_f64(0.3)
                        .put_u32(n % 3000)
                        .put_utf8(Some("~"))
                        .put_utf8(Some(&words))
                        .put_bool(flag)
                        .put_u8(0);
                }
                msg_type::HALT_TX => {
                    w.put_bool(flag);
                }
                msg_type::FREE_TEXT => {
                    w.put_utf8(Some(&words)).put_bool(flag);
                }
                msg_type::LOCATION => {
                    w.put_utf8(Some(&words));
                }
                msg_type::HIGHLIGHT_CALLSIGN => {
                    w.put_utf8(Some(&words));
                    for spec in [1i8, if flag { 1 } else { 0 }] {
                        w.put_i8(spec)
                            .put_u16(0xFFFF)
                            .put_u16((n >> 16) as u16)
                            .put_u16(n as u16)
                            .put_u16(snr as u16)
                            .put_u16(0);
                    }
                    w.put_bool(flag);
                }
                _ => {}
            }
            w.into_bytes()
        });
    prop_oneof![
        a_decode().prop_map(|(id, d)| encode_inbound_decode(&id, &d)),
        (text(10), a_logged_qso()).prop_map(|(id, q)| encode_logged(&id, &q)),
        (text(10), any::<u8>()).prop_map(|(id, w)| encode_clear(&id, w)),
        (text(10), text(60)).prop_map(|(id, a)| encode_logged_adif(&id, &a)),
        (text(10), text(8), text(8)).prop_map(|(id, v, r)| encode_heartbeat(&id, 3, &v, &r)),
        text(10).prop_map(|id| encode_close(&id)),
        hand,
    ]
}

proptest! {
    /// A Decode reads back as the values that were written.
    #[test]
    fn prop_wsjtx_decode_round_trips((id, decode) in a_decode()) {
        let bytes = encode_inbound_decode(&id, &decode);
        prop_assert_eq!(parse_inbound(&bytes), Some(decode));
    }

    /// A QSO Logged reads back as the contact that was written: every field, both times. Only the
    /// station's own grid may differ, and then only as a grid put in capitals. That rule is stated
    /// here rather than asked of the encoder, so a loss in the encoder cannot hide in the
    /// expected value.
    #[test]
    fn prop_wsjtx_qso_logged_round_trips(id in text(12), mut qso in a_logged_qso()) {
        let bytes = encode_logged(&id, &qso);
        let Some(Inbound::QsoLogged { id: got_id, qso: got }) = parse_inbound(&bytes) else {
            return Err(TestCaseError::fail("a QSO Logged reads as a QSO Logged"));
        };
        if got.my_grid != qso.my_grid {
            let typed = qso.my_grid.trim();
            prop_assert!(matches!(typed.len(), 4 | 6), "changed a non-grid {:?}", qso.my_grid);
            prop_assert_eq!(&got.my_grid, &typed.to_ascii_uppercase());
            qso.my_grid = got.my_grid.clone();
        }
        prop_assert_eq!(got_id, id);
        prop_assert_eq!(*got, qso);
    }

    /// A Clear and a Logged ADIF read back as written.
    #[test]
    fn prop_wsjtx_clear_and_logged_adif_round_trip(id in text(12), window: u8, adif in text(80)) {
        prop_assert_eq!(
            parse_inbound(&encode_clear(&id, window)),
            Some(Inbound::Clear { id: id.clone(), window })
        );
        let Some(Inbound::LoggedAdif { id: got, adif: text }) =
            parse_inbound(&encode_logged_adif(&id, &adif))
        else {
            return Err(TestCaseError::fail("a Logged ADIF reads as a Logged ADIF"));
        };
        prop_assert_eq!(got, id);
        prop_assert!(text.ends_with(" <EOR>"));
    }

    /// A valid datagram, damaged any number of ways, is read or refused — never a panic.
    #[test]
    fn prop_wsjtx_damaged_datagrams_never_panic(
        datagram in a_datagram(),
        damages in prop::collection::vec(damage(), 1..6),
    ) {
        let _ = parse_inbound(&apply(datagram, &damages));
    }

    /// Any bytes behind a valid header, whatever type it names, are read or refused.
    #[test]
    fn prop_wsjtx_any_payload_behind_a_valid_header_never_panics(
        kind in 0u32..20,
        id in text(8),
        tail in prop::collection::vec(any::<u8>(), 0..200),
    ) {
        let mut bytes = header(&id, kind).into_bytes();
        bytes.extend_from_slice(&tail);
        let _ = parse_inbound(&bytes);
    }

    /// Any bytes at all are refused or read, never a panic.
    #[test]
    fn prop_wsjtx_any_bytes_never_panic(bytes in prop::collection::vec(any::<u8>(), 0..256)) {
        let _ = parse_inbound(&bytes);
    }

    /// A string whose length prefix is larger than what is left of the datagram is refused: the
    /// reader never takes more than the datagram holds, so a 4 GB claim costs nothing.
    #[test]
    fn prop_wsjtx_a_length_past_the_end_is_refused(
        kind in prop::sample::select(vec![
            msg_type::DECODE, msg_type::LOCATION, msg_type::FREE_TEXT, msg_type::LOGGED_ADIF,
        ]),
        over in 1u32..=0xFFFF_FFFE,
        body in prop::collection::vec(any::<u8>(), 0..64),
    ) {
        let mut w = QdsWriter::new();
        w.put_u32(MAGIC).put_u32(SCHEMA).put_u32(kind);
        let len = (body.len() as u32).saturating_add(over).min(0xFFFF_FFFE);
        w.put_u32(len);
        let mut bytes = w.into_bytes();
        bytes.extend_from_slice(&body);
        // The id is the first string after the header: its claimed length is past the end.
        prop_assert_eq!(parse_inbound(&bytes), None);
    }
}
