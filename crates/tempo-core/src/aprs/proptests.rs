//! Property tests for the APRS readers. Every byte they read is a stranger's: a frame off the air
//! (any station in range), a line from APRS-IS (anyone on the internet).
//!
//! - ROUND TRIP: an AX.25 UI frame encodes and decodes back to itself, through HDLC framing and
//!   bit stuffing too; a position report encodes and parses back to its position (to the
//!   hundredth of a minute the format carries), symbol, time and comment.
//! - NEVER PANICS: a valid frame damaged any way and re-sealed with a correct FCS (so the damage
//!   reaches the address, control and information parsers, not just the checksum), a TNC2 line
//!   damaged any way, an information field of every data type cut and changed, and any bits into
//!   the deframer, are read or refused.
//! - WHAT IS READ IS USABLE: a position read from any of them is finite and on the globe.
//!
//! Every test is named `prop_…`: `cargo test -p tempo-core prop_` runs them.

use super::frame::{fcs, Address, Frame, MAX_DIGIS};
use super::hdlc::{deframe, encode_frame, nrzi_decode, nrzi_encode, Deframer};
use super::packet::AprsPacket;
use super::parser::{parse, AprsInfo, Position};
use super::{is, js8gate, mice, wx};
use proptest::prelude::*;

fn an_address() -> impl Strategy<Value = Address> {
    ("[A-Z0-9]{1,6}", 0u8..16, any::<bool>()).prop_map(|(call, ssid, cbit)| {
        let mut a = Address::new(&call, ssid);
        a.cbit = cbit;
        a
    })
}

/// A Mic-E destination: six characters of the latitude digit alphabet.
fn a_mic_e_dest() -> impl Strategy<Value = Address> {
    "[0-9A-LP-Z]{6}".prop_map(|c| Address::new(&c, 0))
}

/// An information field of a kind a station sends, sometimes valid and sometimes nearly so.
fn an_info() -> impl Strategy<Value = Vec<u8>> {
    let lat = "[0-9]{4}\\.[0-9]{2}[NS]";
    let lon = "[0-9]{5}\\.[0-9]{2}[EW]";
    let ts = "[0-3][0-9][0-2][0-9][0-5][0-9][zh/]";
    let tail = prop::collection::vec(any::<u8>(), 0..24);
    prop_oneof![
        (prop::sample::select(vec!["!", "="]), lat, "[/\\\\A-Z0-9]", lon, "[ -~]", "[ -~]{0,30}")
            .prop_map(|(d, la, t, lo, c, cm)| format!("{d}{la}{t}{lo}{c}{cm}").into_bytes()),
        (prop::sample::select(vec!["/", "@"]), ts, lat, lon, "[ -~]{0,20}")
            .prop_map(|(d, ts, la, lo, cm)| format!("{d}{ts}{la}/{lo}>{cm}").into_bytes()),
        // Compressed: table, 4+4 base-91 chars, code, 3 compression bytes.
        (prop::sample::select(vec!["!", "="]), "[!-{]{8}", "[!-{]{4}", "[ -~]{0,10}")
            .prop_map(|(d, xy, rest, cm)| format!("{d}/{xy}{rest}{cm}").into_bytes()),
        // A message, with or without an id.
        ("[A-Z0-9 -]{9}", "[ -~]{0,40}", prop::option::of("[A-Za-z0-9]{1,5}")).prop_map(
            |(to, text, id)| {
                let id = id.map(|i| format!("{{{i}")).unwrap_or_default();
                format!(":{to}:{text}{id}").into_bytes()
            }
        ),
        // An object.
        ("[ -~]{9}", prop::sample::select(vec!["*", "_", "?"]), ts, lat, lon).prop_map(
            |(name, live, ts, la, lo)| format!(";{name}{live}{ts}{la}/{lo}-").into_bytes()
        ),
        // A status, a positionless weather report, and a position with weather in its comment.
        "[ -~]{0,40}".prop_map(|s| format!(">{s}").into_bytes()),
        "[0-9]{8}c[0-9]{3}s[0-9]{3}g[0-9]{3}t-?[0-9]{2,3}r[0-9]{3}p[0-9]{3}P[0-9]{3}h[0-9]{2}b[0-9]{5}"
            .prop_map(|s| format!("_{s}").into_bytes()),
        (lat, lon, "[0-9]{3}/[0-9]{3}g[0-9]{3}t[0-9]{3}")
            .prop_map(|(la, lo, w)| format!("!{la}/{lo}_{w}").into_bytes()),
        // Mic-E, current and old, then raw bytes.
        (prop::sample::select(vec![0x60u8, 0x27, 0x1c, 0x1d]), tail.clone()).prop_map(
            |(d, mut t)| {
                t.insert(0, d);
                t
            }
        ),
        // Third-party wrapper and anything else.
        "[ -~]{0,30}".prop_map(|s| format!("}}{s}").into_bytes()),
        tail,
    ]
}

/// One way to damage bytes.
#[derive(Debug, Clone)]
enum Damage {
    Cut(prop::sample::Index),
    Byte(prop::sample::Index, u8),
    Insert(prop::sample::Index, Vec<u8>),
    Remove(prop::sample::Index, usize),
}

fn damage() -> impl Strategy<Value = Damage> {
    let interesting = prop_oneof![
        any::<u8>(),
        prop::sample::select(vec![
            b':', b'>', b',', b'*', b'}', b'-', 0x00, 0xFF, 0x03, 0xF0, b'\r', b'\n'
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
        (any::<prop::sample::Index>(), 1usize..8).prop_map(|(i, n)| Damage::Remove(i, n)),
    ]
}

fn apply(mut bytes: Vec<u8>, damages: &[Damage]) -> Vec<u8> {
    for d in damages {
        match d {
            Damage::Cut(i) => bytes.truncate(i.index(bytes.len() + 1)),
            Damage::Byte(i, b) => {
                if !bytes.is_empty() {
                    let at = i.index(bytes.len());
                    bytes[at] = *b;
                }
            }
            Damage::Insert(i, more) => {
                let at = i.index(bytes.len() + 1);
                bytes.splice(at..at, more.iter().copied());
            }
            Damage::Remove(i, n) => {
                if !bytes.is_empty() {
                    let at = i.index(bytes.len());
                    let end = (at + n).min(bytes.len());
                    bytes.drain(at..end);
                }
            }
        }
    }
    bytes
}

fn a_frame() -> impl Strategy<Value = Frame> {
    (
        prop_oneof![an_address(), a_mic_e_dest()],
        an_address(),
        prop::collection::vec(an_address(), 0..=MAX_DIGIS),
        an_info(),
    )
        .prop_map(|(dest, source, path, info)| Frame::ui(dest, source, path, &info))
}

/// A position must be a place: finite, on the globe.
fn check_position(lat: f64, lon: f64) -> Result<(), TestCaseError> {
    prop_assert!(
        lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 && lon.abs() <= 180.0,
        "position ({lat}, {lon}) is not on the globe"
    );
    Ok(())
}

/// Everything a received packet is read for.
fn read_packet(p: &AprsPacket) -> Result<(), TestCaseError> {
    if let Some((lat, lon)) = p.position() {
        check_position(lat, lon)?;
    }
    if let Some(w) = p.weather() {
        let _ = (w.is_empty(), w.pressure_hpa(), w.rain_1h_inches());
    }
    Ok(())
}

/// An information field read every way the app reads one.
fn read_info(dest: &str, info: &[u8]) -> Result<(), TestCaseError> {
    match parse(info) {
        AprsInfo::Position(p) | AprsInfo::Object { position: p, .. } => {
            check_position(p.lat, p.lon)?;
            let _ = wx::parse_position_comment(&p.comment);
        }
        AprsInfo::Other { body, .. } => {
            let _ = wx::parse_positionless(&body);
            let _ = wx::parse_fields(&body);
        }
        _ => {}
    }
    // Mic-E is decoded only for its own data types, as the packet reader routes it.
    if let Some(m) = mice::is_mic_e(info)
        .then(|| mice::decode(dest, info))
        .flatten()
    {
        check_position(m.lat, m.lon)?;
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, ..ProptestConfig::default() })]

    /// A UI frame decodes back to itself, and survives HDLC framing, bit stuffing and NRZI.
    #[test]
    fn prop_aprs_frames_round_trip(frame in a_frame(), pre in 1usize..4, post in 1usize..4) {
        let bytes = frame.encode();
        prop_assert_eq!(Frame::decode(&bytes), Some(frame.clone()));
        let bits = encode_frame(&bytes, pre, post);
        prop_assert_eq!(deframe(&bits), vec![bytes.clone()]);
        prop_assert_eq!(nrzi_decode(&nrzi_encode(&bits)), bits);
        read_packet(&AprsPacket::from_frame(&frame))?;
    }

    /// A position report parses back to the position it encodes, to the format's hundredth of a
    /// minute, with its symbol, time and comment.
    #[test]
    fn prop_aprs_positions_round_trip(
        lat in -90.0f64..=90.0,
        lon in -180.0f64..=180.0,
        table in prop::sample::select(vec!['/', '\\']),
        code in "[!-~]",
        ts in prop::option::of("[0-3][0-9][0-2][0-9][0-5][0-9]z"),
        messaging: bool,
        comment in "[ -~]{0,40}",
    ) {
        let p = Position {
            lat,
            lon,
            symbol_table: table,
            symbol_code: code.chars().next().unwrap(),
            timestamp: ts,
            messaging,
            comment,
        };
        let AprsInfo::Position(got) = parse(&AprsInfo::Position(p.clone()).encode()) else {
            return Err(TestCaseError::fail("a position reads as a position"));
        };
        prop_assert!((got.lat - p.lat).abs() <= 1.0 / 6000.0 + 1e-9, "{} vs {}", got.lat, p.lat);
        prop_assert!((got.lon - p.lon).abs() <= 1.0 / 6000.0 + 1e-9, "{} vs {}", got.lon, p.lon);
        prop_assert_eq!(
            (got.symbol_table, got.symbol_code, &got.timestamp, got.messaging, &got.comment),
            (p.symbol_table, p.symbol_code, &p.timestamp, p.messaging, &p.comment)
        );
    }

    /// A valid frame damaged any number of ways, then given a correct FCS so the damage reaches
    /// the parsers behind the checksum, is read as a usable packet or refused.
    #[test]
    fn prop_aprs_damaged_frames_never_panic(
        frame in a_frame(),
        damages in prop::collection::vec(damage(), 1..6),
        reseal: bool,
    ) {
        let mut bytes = frame.encode();
        bytes.truncate(bytes.len() - 2);
        let mut bytes = apply(bytes, &damages);
        if reseal || bytes.len() < 2 {
            let crc = fcs(&bytes);
            bytes.push((crc & 0xFF) as u8);
            bytes.push((crc >> 8) as u8);
        }
        if let Some(p) = AprsPacket::from_bytes(&bytes) {
            read_packet(&p)?;
        }
    }

    /// A TNC2 line, valid and then damaged, is read or refused by every reader of APRS-IS lines.
    #[test]
    fn prop_aprs_damaged_tnc2_lines_never_panic(
        frame in a_frame(),
        wraps in 0usize..7,
        damages in prop::collection::vec(damage(), 0..6),
    ) {
        let mut line = frame.to_tnc2();
        // Third-party nesting deeper than the reader follows.
        for _ in 0..wraps {
            let mut outer = b"N0CALL>APRS,TCPIP*:}".to_vec();
            outer.extend_from_slice(&line);
            line = outer;
        }
        let line = apply(line, &damages);
        if let Some(p) = AprsPacket::from_tnc2(&line) {
            read_packet(&p)?;
        }
        let _ = is::gate_check(&line);
        let _ = is::gated_line(&line, "N0GATE-10");
        let _ = js8gate::parse_inbound_message(&line);
        let mut window = is::DupeWindow::new(30);
        let _ = window.accept(&line, 0);
        let _ = window.accept(&line, 1);
    }

    /// An information field of any data type, cut and changed, is read every way the app reads
    /// one, under a plain and a Mic-E destination.
    #[test]
    fn prop_aprs_damaged_info_fields_never_panic(
        info in an_info(),
        damages in prop::collection::vec(damage(), 0..6),
        dest in prop_oneof!["[0-9A-LP-Z]{6}", "[A-Z0-9]{0,6}", "\\PC{0,8}"],
    ) {
        let info = apply(info, &damages);
        read_info(&dest, &info)?;
        let text = String::from_utf8_lossy(&info);
        let _ = wx::parse_fields(&text);
    }

    /// Any bits, in any pieces, into the deframer: frames out or nothing, never a panic; and
    /// every frame out is one the frame decoder can be handed.
    #[test]
    fn prop_aprs_deframer_never_panics(
        pieces in prop::collection::vec(prop::collection::vec(any::<bool>(), 0..400), 1..6),
    ) {
        let mut d = Deframer::new();
        for bits in &pieces {
            for f in d.push(bits) {
                if let Some(p) = AprsPacket::from_bytes(&f) {
                    read_packet(&p)?;
                }
            }
        }
        let all: Vec<bool> = pieces.concat();
        let _ = deframe(&nrzi_decode(&all));
    }
}
