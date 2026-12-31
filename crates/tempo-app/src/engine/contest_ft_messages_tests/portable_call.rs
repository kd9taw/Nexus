//! ⛔ A SHORT CALL SIGNED PORTABLE GOES OUT AS ITSELF IN A CONTEST EXCHANGE, never as another
//! station's call, and a station signing one is answered and logged under it.
//!
//! Field Day's and the RTTY Roundup's messages carry each call in a 28-bit field that holds a
//! standard call or a hash. The packer counted only the letters after the call's digit, so
//! `W1AW/P` (A, W, P) passed for a standard call and its slash was packed as a letter: `W9XYZ
//! W1AW/P 2B EMA` went out as `W9XYZ W1AVZ 2B EMA`. A call with one letter after the digit
//! (`K1A/MM`) packed to no call at all, so nothing went out. WSJT-X 3.0.2 packs them the same way
//! (`lib/77bit/packjt77.f90`, `pack28`); its 3.2 and later send the hash
//! (`pack77_c28_standard_shape`), and so does Nexus.
//!
//! Every over is read back from the air by the unpacker the decoder uses, both ways.

use super::*;
use tempo_core::fd_rules::custom::{self, CustomDef, CustomField, CustomWindow};

/// Calls that packed wrongly (two letters after the digit, one letter), then controls that packed
/// right all along: three letters, and a suffix past three letters.
const PORTABLE: [&str; 9] = [
    "W1AW/P", "K1AB/M", "W1AW/R", "KD9AB/P", "K1A/MM", "AA1A/P", "KD9TAW/P", "K1ABC/P", "W1AW/QRP",
];

/// Every tier the contest's sequencer sends Field Day's messages on, with the encoder it keys.
const FIELD_DAY_TIERS: [(Tier, modes::ModeKind); 5] = [
    (Tier::Ft8, modes::ModeKind::Ft8),
    (Tier::Ft4, modes::ModeKind::Ft4),
    (Tier::Ft2, modes::ModeKind::Ft2),
    (Tier::TempoFast, modes::ModeKind::TempoFast),
    // DX1 has no `ModeKind`; its encoder packs with the vendored `pack77` FT1's does.
    (Tier::TempoDeep, modes::ModeKind::TempoFast),
];

/// An operator's own contest of an RST and a serial, in WSJT-X's RTTY Roundup messages.
fn install_roundup(id: &str, token: &str) {
    let field = |f: &str| CustomField {
        field: f.into(),
        label: String::new(),
    };
    let d = CustomDef {
        format: custom::FORMAT.into(),
        version: custom::VERSION,
        id: id.into(),
        name: format!("Engine {id}"),
        short: String::new(),
        cabrillo_contest: token.into(),
        modes: vec!["FT8".into(), "FT4".into()],
        window: CustomWindow::Weekend {
            month: 8,
            weekend: "nth_full".into(),
            n: 2,
            start_hour_utc: 0,
            duration_hours: 48,
        },
        exchange: vec![field("rst"), field("serial")],
        ft_cq: None,
        ft_roundup: true,
        dupe: "band".into(),
        points: Default::default(),
    };
    // 2026-11-14T00:00Z.
    let refused = tempo_core::fd_rules::install_custom(std::slice::from_ref(&d), 1_794_614_400);
    assert!(refused.is_empty(), "{refused:?}");
}

/// Every call an over names on the air, its brackets dropped.
fn calls_on_air(text: &str) -> Vec<String> {
    air_form(text)
        .1
        .split_whitespace()
        .map(|w| tempo_core::message::unhash_call(w).to_string())
        .filter(|w| tempo_core::message::is_callsign(w) && w != "RR73")
        .collect()
}

/// The calls the contest logged, from the rows.
fn logged_calls(e: &Engine) -> Vec<String> {
    match &e.mode {
        Mode::FieldDay { station, .. } => {
            station.log.qsos().iter().map(|q| q.call.clone()).collect()
        }
        _ => Vec::new(),
    }
}

/// The faults of one contact: an over keyed that names other calls on the air than `want`, more or
/// fewer overs to the partner than `overs`, and a wrong log.
fn faults(
    what: &str,
    ours: &[String],
    (want, overs): (&[&str], usize),
    e: &Engine,
    logged: &str,
) -> Vec<String> {
    let mut out = Vec::new();
    let to_him: Vec<&String> = ours.iter().filter(|t| !t.starts_with("CQ ")).collect();
    for over in &to_him {
        let calls = calls_on_air(over);
        if calls != want {
            let air = air_form(over);
            out.push(format!(
                "{what}: {over:?} on the air {:?} ({})",
                air.1, air.0
            ));
        }
    }
    if to_him.len() != overs {
        out.push(format!("{what}: keyed {ours:?}"));
    }
    let log = logged_calls(e);
    if log != [logged] {
        out.push(format!("{what}: logged {log:?}"));
    }
    out
}

/// ⛔ My call signed portable, calling and answering, in ARRL Field Day on every tier and in the
/// RTTY Roundup's messages: every over names my own call on the air, and the contact is made and
/// logged. The partner's overs name me as they come off the air, hashed.
#[test]
fn my_portable_call_is_mine_in_every_contest_over() {
    install_roundup("custom_eng_ru_portable", "ENG-RU-PORTABLE");
    let mut wrong = Vec::new();
    for me in PORTABLE {
        let close = if tempo_core::message::is_std_call(me) {
            format!("{me} W9XYZ RR73")
        } else {
            format!("{me} <W9XYZ> RR73")
        };
        for (contest, theirs) in [("arrlfd", "1D WI"), ("custom_eng_ru_portable", "559 0013")] {
            for (running, partner) in [
                (true, vec![format!("{me} W9XYZ {theirs}"), close.clone()]),
                (
                    false,
                    vec![
                        "CQ FD W9XYZ EN37".to_string(),
                        format!("{me} W9XYZ R {theirs}"),
                    ],
                ),
            ] {
                for (tier, kind) in FIELD_DAY_TIERS {
                    if contest != "arrlfd" && !matches!(tier, Tier::Ft8 | Tier::Ft4) {
                        continue;
                    }
                    let what = format!("{me} {contest} {tier:?} running={running}");
                    let (e, ours) = contact_as(me, contest, tier, running, &partner);
                    // The run's 73 to the caller's RR73 is WSJT-X's, on FT8 and FT4 alone.
                    let overs = if running && !matches!(tier, Tier::Ft8 | Tier::Ft4) {
                        1
                    } else {
                        2
                    };
                    wrong.extend(faults(&what, &ours, (&["W9XYZ", me], overs), &e, "W9XYZ"));
                    // The tier's own encoder: an exchange with the call whole is the exchange
                    // with its hash, wherever the bracketed text packs as one.
                    for over in &ours {
                        let hashed = over.replace(me, &format!("<{me}>"));
                        let exchange = over.ends_with(" EMA") || over.ends_with(" 0001");
                        if exchange
                            && air_form(&hashed).0 != "i3=0 n3=0"
                            && tones_of(kind, over) != tones_of(kind, &hashed)
                        {
                            wrong.push(format!("{what}: {over:?} is not {hashed:?}"));
                        }
                    }
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} faults:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}

/// ⛔ The OTHER station signs portable: the run answers its call and no other, the double-click on
/// its CQ too, every over reaches it by its own call, and the contest logs that call with its
/// exchange. That call is then a dupe, and the one the packer used to send in its place is not.
#[test]
fn a_portable_partner_is_answered_and_logged_under_its_own_call() {
    install_roundup("custom_eng_ru_partner", "ENG-RU-PARTNER");
    let mut wrong = Vec::new();
    let partners = PORTABLE
        .into_iter()
        .filter(|c| !c.starts_with("K1ABC"))
        .chain(["KD9TAW/M"]);
    for his in partners {
        let (cq, close) = if tempo_core::message::is_std_call(his) {
            (format!("CQ FD {his} EN37"), format!("K1ABC {his} RR73"))
        } else {
            (format!("CQ {his}"), format!("<K1ABC> {his} RR73"))
        };
        for (contest, theirs) in [("arrlfd", "1D WI"), ("custom_eng_ru_partner", "559 0013")] {
            for (running, partner) in [
                (true, vec![format!("K1ABC {his} {theirs}"), close.clone()]),
                (false, vec![cq.clone(), format!("K1ABC {his} R {theirs}")]),
            ] {
                for tier in [Tier::Ft8, Tier::Ft4] {
                    let what = format!("{his} {contest} {tier:?} running={running}");
                    let (e, ours) = contact_as(ME, contest, tier, running, &partner);
                    let bad = faults(&what, &ours, (&[his, ME], 2), &e, his);
                    let right = bad.is_empty();
                    wrong.extend(bad);
                    if contest == "arrlfd" && right {
                        assert_eq!(
                            rows_of(&e),
                            [format!("{his} CLASS=1D,SECTION=WI")],
                            "{what}"
                        );
                        let Mode::FieldDay { station, .. } = &e.mode else {
                            unreachable!("logged above");
                        };
                        assert!(!station.log.qsos()[0].dupe, "{what}: the first contact");
                        assert!(station.log.is_dupe(his), "{what}: a dupe from now on");
                        assert!(!station.log.is_dupe("W1AVZ"), "{what}");
                    }
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} faults:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}

/// ⛔ A Tx row pressed with such a call, on every mode with these messages: it goes out as the
/// call it shows. (It was refused: the row read back as another station's.) Controls: the
/// messages with a `/P` bit of their own, which went out right all along.
#[test]
fn a_tx_row_with_a_portable_call_goes_out_as_it_reads() {
    let mut wrong = Vec::new();
    for tier in [
        Tier::Ft8,
        Tier::Ft4,
        Tier::Ft2,
        Tier::Q65,
        Tier::Fst4,
        Tier::Msk144,
    ] {
        for (me, his) in [("W1AW/P", "W9XYZ"), ("K1A/MM", "W9XYZ"), (ME, "K1AB/P")] {
            let mut e = engine_for("arrlfd", MY_GRID);
            let mut s = e.settings().clone();
            s.mycall = me.into();
            s.fd_active = false;
            e.apply_settings(s);
            e.set_tier(tier);
            for row in [
                format!("{his} {me} 2B EMA"),
                format!("{his} {me} R 2B EMA"),
                format!("{his} {me} 579 0013"),
                format!("{his} {me} R 579 MA"),
            ] {
                let refused = e.override_next_tx_refusal(his, &row);
                if refused.is_some() || calls_on_air(&row) != [his, me] {
                    wrong.push(format!(
                        "{tier:?} {row:?}: on the air {:?}, {}",
                        air_form(&row).1,
                        refused.as_deref().unwrap_or("not refused")
                    ));
                }
            }
        }
        for row in [
            "W9XYZ W1AW/P FN31",
            "W9XYZ W1AW/P R-07",
            "W9XYZ W1AW/P RR73",
        ] {
            assert_eq!(air_form(row).1, row, "CONTROL {tier:?}");
        }
    }
    assert!(
        wrong.is_empty(),
        "{} faults:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}
