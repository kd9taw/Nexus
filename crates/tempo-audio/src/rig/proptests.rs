//! Property tests for the rigctld reply readers: the text a Hamlib `rigctld` (Nexus's own, or one
//! another program runs, or anything listening on that port) sends back. Read-only: nothing here
//! sends a command.
//!
//! - ROUND TRIP: a reply in rigctld's shape — an S-meter level, a function's state, a mode and
//!   passband, a `\dump_state` with its range lists and dB lists, its model line — reads back as
//!   the values it says.
//! - NEVER PANICS: each reply damaged any way, and any text at all, is read or refused; what is
//!   read stays inside the range the reader promises.
//!
//! Every test is named `prop_…`: `cargo test -p tempo-audio prop_` runs them.

use super::*;
use crate::rigctld_server::parse_dump_state_model;
use proptest::prelude::*;

/// A `\dump_state` reply: protocol, model, ITU region, the RX and TX range lists (seven fields a
/// line, ended by a line of zeros), tuning steps and filters (two fields, ended by zeros), four
/// numbers, then the preamp and attenuator dB lists (ended by `0`).
fn dump_state(protocol: u32, model: u32, rx: &[(u64, u64)], preamp: &[u8], att: &[u8]) -> String {
    let mut s = format!("{protocol}\n{model}\n2\n");
    for (lo, hi) in rx {
        s.push_str(&format!(
            "{lo}.000000 {hi}.000000 0x1ff -1 -1 0x10000003 0x3\n"
        ));
    }
    s.push_str("0 0 0 0 0 0 0\n");
    s.push_str("1800000.000000 2000000.000000 0x1ff 5000 100000 0x10000003 0x3\n0 0 0 0 0 0 0\n");
    s.push_str("0x1ff 1\n0 0\n0x1ff 2400\n0 0\n9900\n9900\n10000\n0\n");
    let list = |v: &[u8]| {
        v.iter()
            .map(u8::to_string)
            .chain(std::iter::once("0".to_string()))
            .collect::<Vec<_>>()
            .join(" ")
    };
    s.push_str(&format!("{}\n{}\n0x0\n0x0\n", list(preamp), list(att)));
    s
}

fn ranges() -> impl Strategy<Value = Vec<(u64, u64)>> {
    prop::collection::vec(
        (1u64..1_000_000_000_000, 0u64..1_000_000_000).prop_map(|(lo, w)| (lo, lo + w)),
        1..6,
    )
}

/// One way to damage reply text.
#[derive(Debug, Clone)]
enum Damage {
    Cut(prop::sample::Index),
    Insert(prop::sample::Index, String),
    Remove(prop::sample::Index, usize),
}

fn damage() -> impl Strategy<Value = Damage> {
    let inserted = prop_oneof![
        prop::sample::select(vec![
            "RPRT -5\n",
            "RPRT 0\n",
            "NaN",
            "inf",
            "-inf",
            "1e400",
            "-1",
            "18446744073709551616",
            "\n",
            "\r\n",
            " ",
            "0 0 0 0 0 0 0\n",
            "0x",
            "256",
            "é",
            "\u{0}",
        ])
        .prop_map(str::to_string),
        "\\PC{1,4}",
    ];
    prop_oneof![
        any::<prop::sample::Index>().prop_map(Damage::Cut),
        (any::<prop::sample::Index>(), inserted).prop_map(|(i, s)| Damage::Insert(i, s)),
        (any::<prop::sample::Index>(), 1usize..10).prop_map(|(i, n)| Damage::Remove(i, n)),
    ]
}

fn apply(text: &str, damages: &[Damage]) -> String {
    let mut chars: Vec<char> = text.chars().collect();
    for d in damages {
        match d {
            Damage::Cut(i) => chars.truncate(i.index(chars.len() + 1)),
            Damage::Insert(i, s) => {
                let at = i.index(chars.len() + 1);
                chars.splice(at..at, s.chars());
            }
            Damage::Remove(i, n) => {
                if !chars.is_empty() {
                    let at = i.index(chars.len());
                    let end = (at + n).min(chars.len());
                    chars.drain(at..end);
                }
            }
        }
    }
    chars.into_iter().collect()
}

/// Every reader, on one reply; what each reads stays in its promised range.
fn read_all(reply: &str) -> Result<(), TestCaseError> {
    if let Some(db) = parse_smeter_db(reply) {
        prop_assert!((-80..=100).contains(&db));
    }
    let _ = parse_func_reply(reply);
    let (_, passband) = parse_mode_passband(reply);
    prop_assert!(passband != Some(0));
    if let Some(r) = parse_dump_state_rx_ranges(reply) {
        prop_assert!(!r.is_empty() && r.iter().all(|(lo, hi)| lo <= hi));
    }
    let _ = parse_dump_state_db_lists(reply);
    let _ = parse_dump_state_model(reply.as_bytes());
    let _ = (reply_ok(reply), rprt_code(reply).map(rprt_is_link_fault));
    Ok(())
}

proptest! {
    /// Each short reply reads back as the value it says.
    #[test]
    fn prop_rigctld_short_replies_round_trip(
        db in -80i32..=100,
        on: bool,
        // No radio's mode is called RPRT: a line that starts so is rigctld's report, which the reader skips.
        mode in "[A-Z]{2,8}".prop_filter("a report line", |m| !m.starts_with("RPRT")),
        passband in 1u32..=u32::MAX,
        rprt in prop::option::of(-20i32..=0),
    ) {
        let tail = rprt.map(|c| format!("RPRT {c}\n")).unwrap_or_default();
        prop_assert_eq!(parse_smeter_db(&format!("{db}\n{tail}")), Some(db));
        prop_assert_eq!(parse_func_reply(&format!("{}\n", u8::from(on))), Some(on));
        prop_assert_eq!(
            parse_mode_passband(&format!("{mode}\n{passband}\n{tail}")),
            (Some(mode), Some(passband))
        );
        if let Some(c) = rprt {
            prop_assert_eq!(rprt_code(&tail), Some(c));
        }
    }

    /// A `\dump_state` reads back as its model, its receive ranges and its dB lists.
    #[test]
    fn prop_rigctld_dump_state_round_trips(
        protocol in 0u32..=1,
        model in 1u32..100_000,
        rx in ranges(),
        preamp in prop::collection::vec(1u8..=255, 0..4),
        att in prop::collection::vec(1u8..=255, 0..4),
    ) {
        let text = dump_state(protocol, model, &rx, &preamp, &att);
        prop_assert_eq!(parse_dump_state_model(text.as_bytes()), Some(model));
        prop_assert_eq!(parse_dump_state_rx_ranges(&text), Some(rx));
        prop_assert_eq!(
            parse_dump_state_db_lists(&text),
            Some(DbSteps { preamp_db: preamp, attenuator_db: att })
        );
    }

    /// Every reply, valid and then damaged any way, is read or refused by every reader.
    #[test]
    fn prop_rigctld_damaged_replies_never_panic(
        rx in ranges(),
        db in -200i32..200,
        damages in prop::collection::vec(damage(), 0..8),
    ) {
        for reply in [
            dump_state(0, 3073, &rx, &[10, 20], &[6, 12, 18]),
            format!("{db}\nRPRT 0\n"),
            "USB\n2400\nRPRT 0\n".to_string(),
            "1\n".to_string(),
        ] {
            read_all(&apply(&reply, &damages))?;
        }
    }

    /// Any text at all is read or refused by every reader.
    #[test]
    fn prop_rigctld_any_text_never_panics(
        text in "[\\s\\S]{0,200}|[0-9 .\\n-]{0,200}|(RPRT -?[0-9]{1,2}|-?[0-9.]{1,12}|[A-Z]{2,6}|0x[0-9a-f]{1,4}| |\\n){0,40}",
    ) {
        read_all(&text)?;
    }
}
