//! The log lane's messages: each round-trips, any bytes decode to a message or a refusal and never
//! a panic, the versions are refused by name both ways, the bounds hold, and a stamp or a purge
//! cannot be said at all.

use super::*;
use crate::logbook::{adif_record_own_log, parse_adif, QsoRecord};
use proptest::prelude::*;

fn record() -> QsoRecord {
    let mut r = parse_adif(
        "<CALL:4>W1AW<QSO_DATE:8>20260701<TIME_ON:6>010203<BAND:3>20m<MODE:3>FT8\
         <COMMENT:12>quote \" here<APP_OTHERLOG_X:5>kept!<EOR>",
    )
    .remove(0);
    r.id = Some(minted());
    r
}

fn minted() -> RecordId {
    RecordId::Minted {
        posid: 3,
        nonce: 0xdead_beef,
        seq: 42,
    }
}

fn adif() -> String {
    adif_record_own_log(&record())
}

/// One of every message, every op among them.
fn every_message() -> (Vec<ToHome>, Vec<ToClient>) {
    let id = minted();
    let edit = QsoEdit::project(&record());
    let ops = vec![
        ShareOp::AppendOne { record: adif() },
        ShareOp::AppendRows {
            records: vec![adif(), adif()],
        },
        ShareOp::Edit {
            id,
            base_key: edit.key(),
            edit: Box::new(edit),
        },
        ShareOp::MarkQslSent {
            id,
            via: Some(QslVia::Direct),
            date_unix: 1_700_000_000,
        },
        ShareOp::MarkQslSent {
            id,
            via: None,
            date_unix: 0,
        },
        ShareOp::MarkQslCard {
            id,
            received: true,
            date_unix: 1_700_000_000,
        },
        ShareOp::SetSatTag {
            id,
            sat_name: Some("AO-91".into()),
        },
        ShareOp::SetDxcc {
            id,
            dxcc: None,
            country: None,
        },
        ShareOp::SetFields {
            id,
            fields: vec![FieldEdit {
                tag: "CNTY".into(),
                old: None,
                new: Some("MA,Middlesex".into()),
            }],
        },
        ShareOp::Delete {
            id: RecordId::Provisional {
                hash: 7,
                ordinal: 2,
            },
        },
        ShareOp::Import {
            chunk: 0,
            of: 3,
            records: vec![adif()],
        },
    ];
    let mut home = vec![ToHome::Open {
        version: LOG_VERSION,
        outbox: "op-pc-2/12345".into(),
        epoch: Some(-9),
        cursor: 77,
        join: false,
    }];
    home.extend(ops.into_iter().enumerate().map(|(i, op)| ToHome::Op {
        n: i as u64 + 1,
        contest: i % 2 == 0,
        op,
    }));
    let client = vec![
        ToClient::Welcome {
            version: LOG_VERSION,
            epoch: 123,
            acked: 4,
            head: 9_000,
            rows: 150_000,
            restored_at: Some(1_700_000_000),
        },
        ToClient::Answer {
            n: 1,
            outcome: Outcome::Applied,
        },
        ToClient::Answer {
            n: 2,
            outcome: Outcome::Imported {
                added: 3,
                updated: 1,
                duplicates: 0,
            },
        },
        ToClient::Answer {
            n: 3,
            outcome: Outcome::Refused {
                why: Why::Changed,
                row_now: Some(adif()),
            },
        },
        ToClient::Answer {
            n: 4,
            outcome: Outcome::Refused {
                why: Why::Gone,
                row_now: None,
            },
        },
        ToClient::Feed {
            items: vec![
                WireFeedItem {
                    seq: 1,
                    id,
                    record: Some(adif()),
                },
                WireFeedItem {
                    seq: 2,
                    id,
                    record: None,
                },
            ],
        },
        ToClient::Refused {
            reason: LaneRefusal::Version {
                update: Side::Client,
            },
        },
        ToClient::Refused {
            reason: LaneRefusal::NotLogging,
        },
    ];
    (home, client)
}

/// ★ Every message survives its encoding: what a Client sends Home reads, and the reverse.
#[test]
fn every_message_round_trips() {
    let (home, client) = every_message();
    for m in home {
        let bytes = encode(&m).unwrap_or_else(|e| panic!("{m:?}: {e:?}"));
        assert_eq!(decode_to_home(&bytes), Ok(m));
    }
    for m in client {
        let bytes = encode(&m).unwrap_or_else(|e| panic!("{m:?}: {e:?}"));
        assert_eq!(decode_to_client(&bytes), Ok(m));
    }
}

/// The record a contact goes as is the operator's own-log ADIF, and reads back as the same contact.
#[test]
fn a_record_on_the_wire_reads_back_as_the_same_contact() {
    let m = ToHome::Op {
        n: 1,
        contest: false,
        op: ShareOp::AppendOne { record: adif() },
    };
    let Ok(ToHome::Op {
        op: ShareOp::AppendOne { record },
        ..
    }) = decode_to_home(&encode(&m).unwrap())
    else {
        panic!("an append");
    };
    let back = parse_adif(&record).remove(0);
    assert_eq!(adif_record_own_log(&back), adif());
    assert_eq!(back.id, Some(minted()));
}

/// ★ The version is refused by name, both ways, and before the shape is read: an open or a welcome
/// from another version names the side to update even when the rest of it is a shape this build
/// has never seen.
#[test]
fn another_version_is_refused_by_name_both_ways() {
    let open = |v: i64| format!(r#"{{"type":"open","version":{v},"something":"new"}}"#);
    assert_eq!(decode_to_home(open(2).as_bytes()), Err(Refused::Version(2)));
    assert_eq!(decode_to_home(open(0).as_bytes()), Err(Refused::Version(0)));
    let welcome = |v: i64| format!(r#"{{"type":"welcome","version":{v}}}"#);
    assert_eq!(
        decode_to_client(welcome(2).as_bytes()),
        Err(Refused::Version(2))
    );
    // The side to update: the older one, from either end.
    assert_eq!(update_side(Side::Home, LOG_VERSION + 1), Some(Side::Home));
    assert_eq!(update_side(Side::Home, LOG_VERSION - 1), Some(Side::Client));
    assert_eq!(
        update_side(Side::Client, LOG_VERSION + 1),
        Some(Side::Client)
    );
    assert_eq!(update_side(Side::Client, LOG_VERSION - 1), Some(Side::Home));
    assert_eq!(update_side(Side::Home, LOG_VERSION), None);
    // The same version, misshapen, is malformed: the version rule is no way past the shape.
    assert_eq!(
        decode_to_home(open(i64::from(LOG_VERSION)).as_bytes()),
        Err(Refused::Malformed)
    );
    // A version that is not a number is not a version: misshapen.
    assert_eq!(
        decode_to_home(br#"{"type":"open","version":"2"}"#),
        Err(Refused::Malformed)
    );
}

/// ⛔ A Client cannot say "stamp this" or "purge the log": neither has a form on the lane, so each
/// reads as a malformed message, as would any op this build does not know.
#[test]
fn a_stamp_or_a_purge_cannot_be_said() {
    let id = minted().to_string();
    for op in [
        format!(r#"{{"kind":"stamp","id":"{id}","service":"qrz","outcome":"accepted"}}"#),
        r#"{"kind":"clear"}"#.to_string(),
        r#"{"kind":"setting","name":"qrz_api_key","value":"x"}"#.to_string(),
    ] {
        let m = format!(r#"{{"type":"op","n":1,"contest":false,"op":{op}}}"#);
        assert_eq!(
            decode_to_home(m.as_bytes()),
            Err(Refused::Malformed),
            "{op}"
        );
    }
}

/// serde refuses what is shaped wrong: an unknown key at any level, a missing one, an id that is
/// not one, a QSL route outside B/D/E.
#[test]
fn a_misshapen_message_is_malformed() {
    let id = minted().to_string();
    for m in [
        format!(
            r#"{{"type":"op","n":1,"contest":false,"extra":1,"op":{{"kind":"delete","id":"{id}"}}}}"#
        ),
        format!(
            r#"{{"type":"op","n":1,"contest":false,"op":{{"kind":"delete","id":"{id}","why":"x"}}}}"#
        ),
        r#"{"type":"op","n":1,"contest":false,"op":{"kind":"delete","id":"not an id"}}"#.into(),
        r#"{"type":"op","n":1,"op":{"kind":"delete","id":"1:2:3"}}"#.into(),
        format!(
            r#"{{"type":"op","n":1,"contest":false,"op":{{"kind":"markQslSent","id":"{id}","via":"X","dateUnix":0}}}}"#
        ),
        r#"{"type":"nope"}"#.into(),
        "[]".into(),
        "".into(),
        "\u{feff}{}".into(),
    ] {
        assert_eq!(decode_to_home(m.as_bytes()), Err(Refused::Malformed), "{m}");
    }
}

/// What is shaped right but out of bounds is refused — and [`encode`] will not make it, so a
/// sender never sends what the other end refuses.
#[test]
fn a_message_out_of_bounds_is_refused_at_both_ends() {
    let op = |op| ToHome::Op {
        n: 1,
        contest: false,
        op,
    };
    let mut long_edit = QsoEdit::project(&record());
    long_edit.notes = Some("x".repeat(TEXT_BYTES + 1));
    let out = vec![
        ToHome::Op {
            n: 0,
            contest: false,
            op: ShareOp::Delete { id: minted() },
        },
        op(ShareOp::AppendOne {
            record: String::new(),
        }),
        op(ShareOp::AppendOne {
            record: "x".repeat(RECORD_BYTES + 1),
        }),
        op(ShareOp::AppendRows { records: vec![] }),
        op(ShareOp::AppendRows {
            records: vec![adif(); RECORDS + 1],
        }),
        op(ShareOp::Import {
            chunk: 3,
            of: 3,
            records: vec![adif()],
        }),
        op(ShareOp::Edit {
            id: minted(),
            base_key: long_edit.key(),
            edit: Box::new(long_edit),
        }),
        op(ShareOp::Edit {
            id: minted(),
            edit: Box::new(QsoEdit::project(&record())),
            base_key: "a key with spaces".into(),
        }),
        op(ShareOp::SetFields {
            id: minted(),
            fields: vec![FieldEdit {
                tag: "CN<TY".into(),
                old: None,
                new: Some("x".into()),
            }],
        }),
        op(ShareOp::SetFields {
            id: minted(),
            fields: vec![],
        }),
        op(ShareOp::SetSatTag {
            id: minted(),
            sat_name: Some("x".repeat(TEXT_BYTES + 1)),
        }),
        ToHome::Open {
            version: LOG_VERSION,
            outbox: String::new(),
            epoch: None,
            cursor: 0,
            join: false,
        },
    ];
    for m in out {
        assert_eq!(encode(&m), Err(Refused::OutOfBounds), "encode {m:?}");
        let bytes = serde_json::to_vec(&m).unwrap();
        assert!(
            matches!(
                decode_to_home(&bytes),
                Err(Refused::OutOfBounds | Refused::TooLarge)
            ),
            "decode {m:?}"
        );
    }
    let feed = ToClient::Feed {
        items: vec![WireFeedItem {
            seq: 0,
            id: minted(),
            record: None,
        }],
    };
    assert_eq!(encode(&feed), Err(Refused::OutOfBounds));
    assert_eq!(
        decode_to_client(&serde_json::to_vec(&feed).unwrap()),
        Err(Refused::OutOfBounds)
    );
    // A number past what the store can hold is refused, never clamped: a clamped high-water would
    // let the same change past it again on every resend.
    for m in [
        ToHome::Op {
            n: i64::MAX as u64 + 1,
            contest: false,
            op: ShareOp::Delete { id: minted() },
        },
        ToHome::Open {
            version: LOG_VERSION,
            outbox: "op-pc-2/1".into(),
            epoch: None,
            cursor: u64::MAX,
            join: false,
        },
    ] {
        assert_eq!(encode(&m), Err(Refused::OutOfBounds), "encode {m:?}");
        assert_eq!(
            decode_to_home(&serde_json::to_vec(&m).unwrap()),
            Err(Refused::OutOfBounds)
        );
    }
    let welcome = ToClient::Welcome {
        version: LOG_VERSION,
        epoch: 1,
        acked: u64::MAX,
        head: 0,
        rows: 0,
        restored_at: None,
    };
    assert_eq!(
        decode_to_client(&serde_json::to_vec(&welcome).unwrap()),
        Err(Refused::OutOfBounds)
    );
    assert!(encode(&ToHome::Op {
        n: i64::MAX as u64,
        contest: false,
        op: ShareOp::Delete { id: minted() },
    })
    .is_ok());
    // Past the message bound, refused whole before it is parsed.
    let big = vec![b' '; MESSAGE_BYTES + 1];
    assert_eq!(decode_to_home(&big), Err(Refused::TooLarge));
    assert_eq!(decode_to_client(&big), Err(Refused::TooLarge));
}

/// [`pack`] keeps order, and every chunk it makes goes in one message: under the record count and
/// under the size bound, even for records at their largest and full of what JSON escapes.
#[test]
fn packed_chunks_each_fit_one_message() {
    let worst = "\u{1}\"\\".repeat(RECORD_BYTES / 3);
    assert!(worst.len() <= RECORD_BYTES);
    let records: Vec<String> = (0..300)
        .map(|i| {
            if i % 7 == 0 {
                worst.clone()
            } else {
                format!("{i}:{}", adif())
            }
        })
        .collect();
    let chunks = pack(records.clone());
    assert!(chunks.len() > 1);
    assert_eq!(chunks.concat(), records, "order kept, nothing lost");
    for (k, chunk) in chunks.iter().enumerate() {
        let m = ToHome::Op {
            n: k as u64 + 1,
            contest: false,
            op: ShareOp::Import {
                chunk: k as u32,
                of: chunks.len() as u32,
                records: chunk.clone(),
            },
        };
        let bytes = encode(&m).unwrap_or_else(|e| panic!("chunk {k}: {e:?}"));
        assert!(bytes.len() <= MESSAGE_BYTES);
        assert!(decode_to_home(&bytes).is_ok());
    }
    assert!(pack(Vec::<String>::new()).is_empty());
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2_000))]

    /// ★ Any bytes at all: a message or a refusal, never a panic, from either decoder.
    #[test]
    fn any_bytes_decode_to_a_message_or_a_refusal(
        bytes in proptest::collection::vec(any::<u8>(), 0..2048)
    ) {
        let _ = decode_to_home(&bytes);
        let _ = decode_to_client(&bytes);
    }

    /// Text shaped nearly like a message — every real message, with a byte changed and cut short —
    /// never panics either, and whatever does decode is within bounds.
    #[test]
    fn a_damaged_message_never_panics(
        which in 0usize..64,
        cut in 0usize..4096,
        at in 0usize..4096,
        to in any::<u8>(),
    ) {
        let (home, client) = every_message();
        let all: Vec<Vec<u8>> = home
            .iter()
            .map(|m| encode(m).unwrap())
            .chain(client.iter().map(|m| encode(m).unwrap()))
            .collect();
        let mut bytes = all[which % all.len()].clone();
        let n = bytes.len();
        bytes[at % n] = to;
        bytes.truncate(cut % (n + 1));
        if let Ok(m) = decode_to_home(&bytes) {
            prop_assert!(m.valid());
        }
        if let Ok(m) = decode_to_client(&bytes) {
            prop_assert!(m.valid());
        }
    }

    /// A kept-field change of any tag and values the bounds allow reads back as itself at Home.
    #[test]
    fn any_kept_field_change_round_trips(
        tag in "[A-Z][A-Z0-9_]{0,20}",
        old in proptest::option::of(".{0,40}"),
        new in proptest::option::of(".{0,40}"),
        n in 1u64..=i64::MAX as u64,
    ) {
        let m = ToHome::Op {
            n,
            contest: false,
            op: ShareOp::SetFields {
                id: minted(),
                fields: vec![FieldEdit { tag, old, new }],
            },
        };
        prop_assert_eq!(decode_to_home(&encode(&m).unwrap()), Ok(m));
    }
}
