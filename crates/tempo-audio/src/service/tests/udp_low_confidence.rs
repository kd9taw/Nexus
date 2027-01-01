//! A decode WSJT-X prints with `?` is shown, sent to WSJT-X UDP consumers with the Decode
//! message's low-confidence flag set, and never uploaded to PSK Reporter: the maintainer's ruling
//! for the JTDX-style decoder's low-confidence decodes is to match WSJT-X.
//!
//! WSJT-X 3.0.2's rule for `?`: an a-priori decode (`nap != 0`) under 0.17 quality
//! (`lib/decoder.f90`, `ft8_decodedvar` :1641-1648, and the other decoders' callbacks: `if(nap.ne.0)`
//! ... `if(qual.lt.0.17) decoded0(37:37)='?'`). Its UDP Decode carries `low_confidence` = that `?`
//! (`MainWindow::postDecode`, `widgets/mainwindow.cpp:13399-13415`: `QChar {'?'} == decode.mid
//! (... + 36, 1)`, into `MessageClient::decode`, `Network/MessageClient.cpp:605-614`), and
//! `pskPost` skips it (`decodedtext.isLowConfidence ()`, mainwindow.cpp:7567;
//! `Decoder/decodedtext.cpp:131-134`).
//!
//! The JTDX-style decoder hands a `?` decode on with its a-priori type and quality and unmarked
//! (`crates/ft8/tests/ft8var.rs`, the `CQ N8DEK/R CN77` noise fixture); this is what the radio loop
//! then does with it.

use super::*;

/// The JTDX-style decoder's `CQ N8DEK/R CN77` from noise, as it hands it on: a-priori type 1,
/// quality under 0.17, not marked unchecked.
fn question_mark_decode() -> tempo_core::modes::Decode {
    tempo_core::modes::Decode {
        message: "CQ N8DEK/R CN77".into(),
        sync: 0.0,
        snr: -24,
        dt: -2.0,
        freq: 3506.0,
        nap: 1,
        qual: 0.10,
        rv: None,
        raw: None,
        unchecked: false,
        mode: Some(tempo_core::modes::ModeKind::Ft8),
    }
}

/// An FT8 station that has just heard `d`.
fn heard(d: tempo_core::modes::Decode) -> Engine {
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.set_tier(Tier::Ft8);
    assert_eq!(e.fold_decode_for_test(d, 1), 1, "premise: the decode folds");
    e
}

/// `(Message, low confidence)` of one Decode datagram, read in `NetworkMessage.hpp`'s order.
fn message_and_low_confidence(datagram: &[u8]) -> (String, bool) {
    let mut r = tempo_net::qds::QdsReader::new(datagram);
    assert_eq!(r.read_u32(), Some(tempo_net::wsjtx::MAGIC));
    r.read_u32().unwrap(); // schema
    assert_eq!(r.read_u32(), Some(tempo_net::wsjtx::msg_type::DECODE));
    r.read_utf8().unwrap(); // Id
    r.read_bool().unwrap(); // New
    r.read_u32().unwrap(); // Time
    r.read_i32().unwrap(); // snr
    r.read_f64().unwrap(); // Delta time
    r.read_u32().unwrap(); // Delta frequency
    r.read_utf8().unwrap(); // Mode
    let message = r.read_utf8().unwrap().unwrap_or_default();
    (message, r.read_bool().unwrap())
}

#[test]
fn a_question_mark_decode_is_shown_unmarked() {
    let e = heard(question_mark_decode());
    let rows = e.snapshot().recent_decodes;
    let row = rows
        .iter()
        .find(|r| r.message == "CQ N8DEK/R CN77")
        .expect("shown");
    assert!(!row.unchecked, "not marked `^`: WSJT-X shows it");
}

#[test]
fn a_question_mark_decode_reaches_udp_flagged_low_confidence() {
    let e = heard(question_mark_decode());
    let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    listener
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    let server = WsjtxServer::new(
        "127.0.0.1:0".parse().unwrap(),
        listener.local_addr().unwrap(),
    )
    .unwrap();
    let sinks = Sinks {
        wsjtx: Some(&server),
        psk: None,
    };
    let (mut spots, mut cache) = (Vec::new(), SpotCache::default());
    emit_rx_decodes(
        &sinks,
        &e,
        &mut spots,
        &mut cache,
        &mut Default::default(),
        1.7e12,
        14_074_000,
    );
    let mut buf = [0u8; 4096];
    let n = recv_sink(&listener, &server, &mut buf).expect("a Decode datagram");
    assert_eq!(
        message_and_low_confidence(&buf[..n]),
        ("CQ N8DEK/R CN77".to_string(), true),
        "sent, with WSJT-X's low-confidence flag"
    );
}

#[test]
fn a_question_mark_decode_is_never_uploaded_to_psk_reporter() {
    let e = heard(question_mark_decode());
    let wire = e.wire_decodes();
    assert_eq!(wire.len(), 1, "premise: it is on the wire");
    let (mut spots, mut cache) = (Vec::new(), SpotCache::default());
    queue_spot(
        &mut spots,
        &mut cache,
        &wire[0],
        "FT8",
        14_074_000,
        1_700_000_000,
        1_700_000_000,
        ("K2DEF", "FN31"),
    );
    assert!(spots.is_empty(), "no PSK Reporter spot: {spots:?}");
    // Control: the same CQ at full quality is spotted.
    let e = heard(tempo_core::modes::Decode {
        qual: 0.9,
        ..question_mark_decode()
    });
    queue_spot(
        &mut spots,
        &mut cache,
        &e.wire_decodes()[0],
        "FT8",
        14_074_000,
        1_700_000_000,
        1_700_000_000,
        ("K2DEF", "FN31"),
    );
    assert_eq!(spots.len(), 1, "a confident CQ is spotted");
}

// ---- Which decodes carry the mark, mode by mode ----

use tempo_core::modes::{Decode, ModeKind};

/// Who is told what of one decode.
#[derive(Debug, PartialEq)]
struct Told {
    /// The decode list's `?`.
    list: bool,
    /// The low-confidence flag of the UDP Decode sent as it is heard.
    udp: bool,
    /// The same flag when a logger asks for a Replay.
    replay: bool,
    /// Whether PSK Reporter gets a spot of it.
    spotted: bool,
}

const MARKED: Told = Told {
    list: true,
    udp: true,
    replay: true,
    spotted: false,
};
const PLAIN: Told = Told {
    list: false,
    udp: false,
    replay: false,
    spotted: true,
};

/// `CQ K1ABC FN42` in `mode`, with the a-priori type and the quality its decoder hands over.
fn cq_in(mode: ModeKind, nap: i32, qual: f32) -> Decode {
    Decode {
        message: "CQ K1ABC FN42".into(),
        nap,
        qual,
        mode: Some(mode),
        ..question_mark_decode()
    }
}

/// What a station that has just heard `d` tells of it.
fn told(d: Decode) -> Told {
    let tier = d.mode.map(Tier::from_mode_kind).expect("a mode");
    let station = || {
        let mut e = Engine::new("K2DEF", "FN31", 0);
        e.set_tier(tier);
        assert_eq!(
            e.fold_decode_for_test(d.clone(), 1),
            1,
            "premise: the decode folds"
        );
        e
    };
    let e = station();
    let rows = e.snapshot().recent_decodes;
    let row = rows.iter().find(|r| r.message == d.message).expect("shown");

    let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    listener
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    let server = WsjtxServer::new(
        "127.0.0.1:0".parse().unwrap(),
        listener.local_addr().unwrap(),
    )
    .unwrap();
    let sinks = Sinks {
        wsjtx: Some(&server),
        psk: None,
    };
    let (mut spots, mut cache) = (Vec::new(), SpotCache::default());
    emit_rx_decodes(
        &sinks,
        &e,
        &mut spots,
        &mut cache,
        &mut Default::default(),
        1.7e12,
        14_074_000,
    );
    let mut buf = [0u8; 4096];
    let n = recv_sink(&listener, &server, &mut buf).expect("a Decode datagram");
    let (message, udp) = message_and_low_confidence(&buf[..n]);
    assert_eq!(message, d.message);

    let replayed = super::udp_decode_time::decode_datagrams_after(
        station(),
        &[&[super::udp_decode_time::replay_datagram()]],
    );
    assert_eq!(replayed.len(), 1, "one Decode replayed");

    let me = ("K2DEF", "FN31");
    Told {
        list: row.low_conf,
        udp,
        replay: message_and_low_confidence(&replayed[0]).1,
        spotted: build_spot(&d, "FT8", 14_074_000, 1_700_000_000, me).is_some(),
    }
}

/// A mode whose rule is WSJT-X's: under 0.17, marked with a-priori help and not without it.
fn follows_wsjtx(mode: ModeKind, quality_under_the_line: f32) {
    let q = quality_under_the_line;
    assert_eq!(told(cq_in(mode, 0, q)), PLAIN, "{mode:?}, plain");
    assert_eq!(told(cq_in(mode, 1, q)), MARKED, "{mode:?}, a-priori");
}

#[test]
fn a_weak_plain_ft8_decode_is_not_marked() {
    follows_wsjtx(ModeKind::Ft8, 0.10);
    // CONTROL: a-priori at the line is not under it.
    assert_eq!(told(cq_in(ModeKind::Ft8, 1, 0.17)), PLAIN);
}

#[test]
fn a_weak_plain_ft4_decode_is_not_marked() {
    follows_wsjtx(ModeKind::Ft4, 0.10);
}

/// FT2 hands over no quality (0.0): a plain line is never marked, one made with a-priori help is.
#[test]
fn a_plain_ft2_decode_is_not_marked() {
    follows_wsjtx(ModeKind::Ft2, 0.0);
}

/// FST4's decoder sets its quality to 0.0, in WSJT-X too, which marks every a-priori line.
#[test]
fn a_plain_fst4_decode_is_not_marked() {
    let fst4 = ModeKind::Fst4 {
        period_s: 60,
        wspr: false,
    };
    follows_wsjtx(fst4, 0.0);
}

/// Q65 and JT65 hand over no quality. WSJT-X prints no `?` on a line of theirs made with a-priori
/// help (3.0.2 `lib/decoder.f90:1907-1953`, `q65_decoded`; `:1502-1548`, `jt65_decoded`, where it is
/// for the deep search alone, which Nexus does not run), so `pskPost` sends it: marked on our list,
/// and spotted all the same. For JT65 this holds the rule only: Nexus's decoder makes no such line.
fn marked_and_spotted(mode: ModeKind) {
    assert_eq!(told(cq_in(mode, 0, 0.0)), PLAIN, "{mode:?}, plain");
    for nap in 1..=5 {
        assert_eq!(
            told(cq_in(mode, nap, 0.0)),
            Told {
                spotted: true,
                ..MARKED
            },
            "{mode:?}, a-priori {nap}"
        );
    }
}

#[test]
fn a_q65_decode_of_a_known_call_is_spotted_as_in_wsjtx() {
    for period_s in [15, 60] {
        marked_and_spotted(ModeKind::Q65 {
            period_s,
            submode: 0,
        });
    }
}

#[test]
fn a_jt65_decode_of_a_known_call_is_spotted_as_in_wsjtx() {
    marked_and_spotted(ModeKind::Jt65 { submode: 0 });
}

/// MSK144 has no a-priori decodes: nothing in it is marked.
#[test]
fn an_msk144_decode_is_not_marked() {
    let msk144 = ModeKind::Msk144 { period_s: 15 };
    assert_eq!(told(cq_in(msk144, 0, 0.0)), PLAIN);
}

/// Neither beacon mode has a-priori decodes. WSPR is never spotted to PSK Reporter.
#[test]
fn a_beacon_is_not_marked() {
    let beacon = |mode| Decode {
        message: "K1ABC FN42 30".into(),
        ..cq_in(mode, 0, 0.0)
    };
    let fst4w = ModeKind::Fst4 {
        period_s: 120,
        wspr: true,
    };
    assert_eq!(told(beacon(fst4w)), PLAIN);
    let wspr = Told {
        spotted: false,
        ..PLAIN
    };
    assert_eq!(told(beacon(ModeKind::Wspr)), wspr);
}

#[test]
fn a_weak_plain_tempo_decode_is_not_marked() {
    follows_wsjtx(ModeKind::TempoFast, 0.10);
}

/// JS8 has no a-priori decodes, and JS8Call marks by quality alone: its `?` stays. (Its spots go
/// another way, never through `build_spot`, so `spotted` says nothing here.)
#[test]
fn a_weak_js8_decode_keeps_its_mark() {
    let js8 = |qual| told(cq_in(ModeKind::JS8_NORMAL, 0, qual));
    assert_eq!(js8(0.10), MARKED);
    assert_eq!(js8(0.17), PLAIN, "CONTROL: at the line");
}

/// A line another program marked, heard over UDP, keeps the mark it came with, on the list and
/// when it is passed on, and is not spotted, as that program itself does not (`pskPost`,
/// mainwindow.cpp:7567). In Q65 too: a mark WSJT-X does not print there was put there by a program
/// that meant it.
#[test]
fn a_mark_another_program_sent_is_kept_and_the_line_is_not_spotted() {
    let from_another = |mode, low_confidence| {
        let datagram = tempo_net::wsjtx::encode_decode(
            "WSJT-X",
            &WsjtxDecode {
                low_confidence,
                ..build_decode("CQ K1ABC FN42", -20, 0.1, 1500.0, mode, 0, false)
            },
        );
        let mut src = tempo_core::modes::WsjtxUdpSource::new();
        assert!(src.ingest_datagram(&datagram), "premise: a Decode");
        let req = tempo_core::modes::DecodeRequest::full_band(&[]);
        tempo_core::modes::SignalSource::decode(&mut src, &req).remove(0)
    };
    for mode in ["~", "+", ":"] {
        assert_eq!(told(from_another(mode, true)), MARKED, "{mode}");
        let unmarked = told(from_another(mode, false));
        assert_eq!(unmarked, PLAIN, "CONTROL: unmarked, {mode}");
    }
}
