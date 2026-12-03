//! Property tests for the inbound Winlink path: everything a CMS or an RMS gateway sends — the SID,
//! the proposals and their checksum, the binary transfer, the compressed image and the B2 message
//! inside it — is a stranger's bytes.
//!
//! - ROUND TRIP: a message a peer offers and sends is received as the same message, whether the
//!   bytes arrive whole or cut anywhere.
//! - NEVER PANICS: a valid session transcript damaged any way — bytes changed, cut, inserted, a
//!   proposal's sizes replaced by huge numbers — is followed or abandoned; a B2 message and its
//!   compressed image damaged any way are read or refused; a SID line likewise.
//! - BOUNDED: whatever the peer sends, the session never holds more than its cap on the peer's
//!   behalf ([`MAX_SESSION_HELD_BYTES`]), and a B2 length or a compressed image's declared size
//!   far past what arrived is refused, not allocated.
//!
//! Every test is named `prop_…`: `cargo test -p tempo-core prop_` runs them.

use super::*;
use crate::winlink::message::{assemble_b2, parse_b2, Attachment};
use crate::winlink::sid::parse_sid;
use proptest::prelude::*;

fn bytes_without(
    bad: &'static [u8],
    len: std::ops::Range<usize>,
) -> impl Strategy<Value = Vec<u8>> {
    prop::collection::vec(
        any::<u8>().prop_filter("excluded byte", move |b| !bad.contains(b)),
        len,
    )
}

/// A message the B2 writer can write: what it refuses is excluded, nothing else.
fn a_message() -> impl Strategy<Value = Message> {
    (
        "[A-Z0-9]{1,12}",
        prop::collection::vec(
            (
                "[A-Za-z][A-Za-z0-9-]{0,8}".prop_filter("a structural name", |n| {
                    !["mid", "body", "file"].contains(&n.to_ascii_lowercase().as_str())
                }),
                bytes_without(b"\r\n", 0..20),
            ),
            0..3,
        ),
        prop::collection::vec(any::<u8>(), 0..200),
        prop::collection::vec(
            (
                bytes_without(b"\r\n", 1..12),
                prop::collection::vec(any::<u8>(), 0..64),
            ),
            0..2,
        ),
    )
        .prop_map(|(mid, headers, body, files)| Message {
            mid: mid.into_bytes(),
            headers: headers
                .into_iter()
                .map(|(n, v)| (n.into_bytes(), v))
                .collect(),
            body,
            attachments: files
                .into_iter()
                .map(|(name, data)| Attachment { name, data })
                .collect(),
        })
}

/// The peer's side of a session that offers `msg` and sends it: SID, challenge, one proposal with
/// its checksum, then the framed compressed body.
fn transcript(msg: &Message) -> Vec<u8> {
    let plain = assemble_b2(msg).expect("a_message makes writable messages");
    let image = lzhuf::compress(&plain);
    let line = fbb::proposal_line(&msg.mid, plain.len() as u32, image.len() as u32);
    let mut wire = Vec::from(&b"[WL2K-5.0-B2FWIHJM$]\r;PQ: 41913235\r"[..]);
    wire.extend_from_slice(&line);
    wire.extend_from_slice(format!("F> {:02X}\r", fbb::fb_checksum(&line)).as_bytes());
    wire.extend_from_slice(&fbb::frame_transfer(&msg.mid, 0, &image));
    wire
}

fn client() -> Session {
    Session::new(
        &ClientConfig {
            callsign: "N0CALL".into(),
            password: "pw".into(),
        },
        Role::Client,
    )
}

/// One way to damage bytes.
#[derive(Debug, Clone)]
enum Damage {
    Cut(prop::sample::Index),
    Byte(prop::sample::Index, u8),
    Insert(prop::sample::Index, Vec<u8>),
    Remove(prop::sample::Index, usize),
    /// Replace the first run of ASCII digits at or after a point with this number.
    Number(prop::sample::Index, &'static str),
}

fn damage() -> impl Strategy<Value = Damage> {
    let number = prop::sample::select(vec![
        "0",
        "4294967295",
        "4294967296",
        "18446744073709551616",
        "99999999999999999999999",
        "-1",
        "1048577",
        "",
    ]);
    let interesting = prop_oneof![
        any::<u8>(),
        prop::sample::select(vec![
            0x01u8, 0x02, 0x04, b'\r', b'\n', b'[', b']', b'$', b'-', b':', 0
        ])
    ];
    prop_oneof![
        any::<prop::sample::Index>().prop_map(Damage::Cut),
        (any::<prop::sample::Index>(), interesting).prop_map(|(i, b)| Damage::Byte(i, b)),
        (
            any::<prop::sample::Index>(),
            prop::collection::vec(any::<u8>(), 1..8)
        )
            .prop_map(|(i, b)| Damage::Insert(i, b)),
        (any::<prop::sample::Index>(), 1usize..16).prop_map(|(i, n)| Damage::Remove(i, n)),
        (any::<prop::sample::Index>(), number).prop_map(|(i, n)| Damage::Number(i, n)),
    ]
}

fn apply(mut bytes: Vec<u8>, damages: &[Damage]) -> Vec<u8> {
    for d in damages {
        if bytes.is_empty() {
            break;
        }
        match d {
            Damage::Cut(i) => bytes.truncate(i.index(bytes.len() + 1)),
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
            Damage::Number(i, n) => {
                let from = i.index(bytes.len());
                if let Some(s) = bytes[from..].iter().position(u8::is_ascii_digit) {
                    let s = from + s;
                    let e = s + bytes[s..].iter().take_while(|b| b.is_ascii_digit()).count();
                    bytes.splice(s..e, n.bytes());
                }
            }
        }
    }
    bytes
}

/// Feed `wire` cut at `cuts`, checking the held-bytes cap after every piece.
fn feed_in_pieces(
    session: &mut Session,
    wire: &[u8],
    cuts: &[prop::sample::Index],
) -> Result<Vec<Action>, TestCaseError> {
    let mut at: Vec<usize> = cuts.iter().map(|i| i.index(wire.len() + 1)).collect();
    at.extend([0, wire.len()]);
    at.sort_unstable();
    let mut actions = Vec::new();
    for pair in at.windows(2) {
        actions.extend(session.feed(&wire[pair[0]..pair[1]]));
        prop_assert!(
            session.held_bytes() <= MAX_SESSION_HELD_BYTES,
            "held {} bytes",
            session.held_bytes()
        );
    }
    Ok(actions)
}

fn received(actions: &[Action]) -> Vec<&Message> {
    actions
        .iter()
        .filter_map(|a| match a {
            Action::Received(m) => Some(m),
            _ => None,
        })
        .collect()
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 128, ..ProptestConfig::default() })]

    /// A message the peer offers and sends is received as that message, however the bytes are
    /// cut on the way.
    #[test]
    fn prop_winlink_a_sent_message_is_received_whole(
        msg in a_message(),
        cuts in prop::collection::vec(any::<prop::sample::Index>(), 0..8),
    ) {
        let mut session = client();
        let actions = feed_in_pieces(&mut session, &transcript(&msg), &cuts)?;
        prop_assert_eq!(received(&actions), vec![&msg]);
    }

    /// A session transcript damaged any number of ways is followed or abandoned, never a panic,
    /// and the session never holds more than its cap; a message it still delivers is one that
    /// parses as it read it.
    #[test]
    fn prop_winlink_damaged_sessions_never_panic(
        msg in a_message(),
        damages in prop::collection::vec(damage(), 1..6),
        cuts in prop::collection::vec(any::<prop::sample::Index>(), 0..6),
    ) {
        let wire = apply(transcript(&msg), &damages);
        let mut session = client();
        let actions = feed_in_pieces(&mut session, &wire, &cuts)?;
        for m in received(&actions) {
            let again = assemble_b2(m).ok().map(|w| parse_b2(&w));
            prop_assert!(again.is_none_or(|r| r.as_ref() == Ok(m)));
        }
        let _ = session.wants_close();
    }

    /// A B2 message damaged any number of ways is read or refused; so is its compressed image,
    /// bounded or not.
    #[test]
    fn prop_winlink_damaged_messages_and_images_never_panic(
        msg in a_message(),
        damages in prop::collection::vec(damage(), 1..6),
    ) {
        let plain = assemble_b2(&msg).expect("writable");
        let _ = parse_b2(&apply(plain.clone(), &damages));
        let image = apply(lzhuf::compress(&plain), &damages);
        let _ = lzhuf::decompress(&image);
        let _ = lzhuf::decompress_bounded(&image, 4096);
    }

    /// A B2 message or an image claiming a size far past what arrived is refused without taking
    /// that size: a `Body:` length or a compressed image's length header in the gigabytes.
    #[test]
    fn prop_winlink_a_claimed_size_past_the_end_is_refused(
        msg in a_message(),
        claim in 1u64 << 20..1u64 << 40,
    ) {
        let plain = assemble_b2(&msg).expect("writable");
        let body_len = format!("Body: {}", msg.body.len()).into_bytes();
        if let Some(at) = plain.windows(body_len.len()).position(|w| w == body_len) {
            let mut lying = plain[..at].to_vec();
            lying.extend_from_slice(format!("Body: {claim}").as_bytes());
            lying.extend_from_slice(&plain[at + body_len.len()..]);
            prop_assert!(parse_b2(&lying).is_err());
        }
        // The image header: CRC (2 bytes), then the plain length, little-endian (4 bytes).
        let mut image = lzhuf::compress(&plain);
        if image.len() >= 6 {
            image[2..6].copy_from_slice(&((claim as u32) | 0x8000_0000).to_le_bytes());
            prop_assert!(lzhuf::decompress_bounded(&image, 1 << 20).is_err());
        }
    }

    /// A SID line, valid and then damaged, is read or refused.
    #[test]
    fn prop_winlink_damaged_sid_lines_never_panic(
        product in "[A-Za-z0-9 ]{1,12}",
        version in "[0-9.]{1,8}",
        flags in "[A-Z]{0,8}\\$?",
        damages in prop::collection::vec(damage(), 0..5),
    ) {
        let line = format!("[{product}-{version}-{flags}]\r\n").into_bytes();
        let _ = parse_sid(&apply(line, &damages));
    }
}
