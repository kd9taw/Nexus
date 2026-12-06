//! ⭐ **An operator's own contest on the air, FT8**: two stations running the same custom contest
//! work each other through the real modem ([`run_loopback_fieldday`]) in the WSJT-X contest
//! messages its exchange matches, and both log the contact with the exchange the other sent.
//!
//! ⚠️ The user layer is process-global and these tests run in parallel, so each one installs
//! under its OWN id and Cabrillo token.
use tempo_core::contest::{ContestSession, StationData};
use tempo_core::fd_rules::custom::{self, CustomDef, CustomField, CustomWindow};
use tempo_core::fd_rules::{install_custom, ruleset_by_id, FdRuleset, CURRENT_RULES_YEAR};
use tempo_core::fieldday::{run_loopback_fieldday, FieldDayStation, FtMessages};

/// 2026-11-14T00:00Z.
const NOW: u64 = 1_794_614_400;

fn install(id: &str, token: &str, fields: &[&str], ft_cq: Option<&str>) -> &'static FdRuleset {
    let d = CustomDef {
        format: custom::FORMAT.into(),
        version: custom::VERSION,
        id: id.into(),
        name: format!("Test {id}"),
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
        exchange: fields
            .iter()
            .map(|f| CustomField {
                field: f.to_string(),
                label: String::new(),
            })
            .collect(),
        ft_cq: ft_cq.map(str::to_string),
        // The operator said Yes to the RTTY Roundup messages; no other shape reads the answer.
        ft_roundup: true,
        dupe: "band".into(),
        points: Default::default(),
    };
    let refused = install_custom(std::slice::from_ref(&d), NOW);
    assert!(refused.is_empty(), "{refused:?}");
    ruleset_by_id(id, CURRENT_RULES_YEAR).expect("installed")
}

/// One station in `rs` on FT8: `call` in `grid`, its Field Day class and section `class`/`section`.
fn station(
    rs: &'static FdRuleset,
    running: bool,
    call: &str,
    grid: &str,
    class: &str,
    section: &str,
) -> FieldDayStation {
    station_in(rs, running, call, grid, class, section, "MA")
}

/// [`station`] in the state or province `qth`.
fn station_in(
    rs: &'static FdRuleset,
    running: bool,
    call: &str,
    grid: &str,
    class: &str,
    section: &str,
    qth: &str,
) -> FieldDayStation {
    let data = StationData {
        mycall: call.into(),
        mygrid: grid.into(),
        fd_class: class.into(),
        fd_section: section.into(),
        contest_qth_state: qth.into(),
        contest_category_operator: "SINGLE-OP".into(),
        ..Default::default()
    };
    let session = ContestSession::for_ruleset(rs, &data).expect("a session starts");
    let mut st = if running {
        FieldDayStation::running(call, grid, session, "20m")
    } else {
        FieldDayStation::search_and_pounce(call, grid, session, "20m")
    };
    st.set_messages(FtMessages::for_contest(rs, "FT8"), running);
    st.set_wsjtx_field_day(FtMessages::wsjtx_field_day(rs, "FT8"));
    st
}

/// Each logged row as `call rx[..] tx[..]`.
fn rows(st: &FieldDayStation) -> Vec<String> {
    let kv = |v: &[tempo_core::contest::FieldValue]| {
        v.iter()
            .map(|f| format!("{}={}", f.key, f.raw))
            .collect::<Vec<_>>()
            .join(",")
    };
    st.log
        .qsos()
        .iter()
        .map(|q| format!("{} rx[{}] tx[{}]", q.call, kv(&q.rx), kv(&q.tx)))
        .collect()
}

/// Field Day's exchange: `CQ FD`, the class and section each way, and both logs agree.
#[test]
fn a_field_day_shaped_contest_works_a_contact_in_field_days_messages() {
    let rs = install(
        "custom_air_fd",
        "AIR-FD",
        &["fd_class", "arrl_section"],
        None,
    );
    let mut run = station(rs, true, "K1ABC", "FN42", "2B", "EMA");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "1D", "WI");
    assert_eq!(run.outgoing().unwrap().to_text(), "CQ FD K1ABC FN42");
    run_loopback_fieldday(&mut run, &mut sp, 0.0, 12);
    assert_eq!(
        rows(&run),
        ["W9XYZ rx[CLASS=1D,SECTION=WI] tx[CLASS=2B,SECTION=EMA]"]
    );
    assert_eq!(
        rows(&sp),
        ["K1ABC rx[CLASS=2B,SECTION=EMA] tx[CLASS=1D,SECTION=WI]"]
    );
}

/// NA VHF / ARRL Digi: `CQ TEST`, the four-character grid each way, and both logs agree.
#[test]
fn a_grid_contest_calling_cq_test_works_a_contact_in_the_na_vhf_messages() {
    let rs = install("custom_air_navhf", "AIR-NAVHF", &["grid4"], Some("TEST"));
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    assert_eq!(run.outgoing().unwrap().to_text(), "CQ TEST K1ABC FN42");
    run_loopback_fieldday(&mut run, &mut sp, 0.0, 12);
    assert_eq!(rows(&run), ["W9XYZ rx[GRID=EN52] tx[GRID=FN42]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[GRID=FN42] tx[GRID=EN52]"]);
}

/// Every over of one contact between a running station and an S&P station, as text: the run's
/// over is decoded by S&P at `snr`, whose operator double-clicks the first CQ it hears, and back.
/// `R:` the run's overs, `S:` S&P's, until both are done or `max` overs.
fn overs(run: &mut FieldDayStation, sp: &mut FieldDayStation, snr: i32, max: u64) -> Vec<String> {
    let mut out = Vec::new();
    for slot in 0..max {
        let (tx, rx, who) = if slot % 2 == 0 {
            (&mut *run, &mut *sp, "R")
        } else {
            (&mut *sp, &mut *run, "S")
        };
        let Some(m) = tx.outgoing() else {
            continue;
        };
        let text = m.to_text();
        out.push(format!("{who}: {text}"));
        let mut d = heard(&text);
        d.snr = snr;
        rx.observe(std::slice::from_ref(&d), slot);
        if who == "R" && rx.state == tempo_core::fieldday::FdState::Listening {
            if let tempo_core::message::Msg::Cq { de, grid, .. } =
                tempo_core::message::Msg::parse(&text)
            {
                rx.answer_cq(&de, &grid, snr);
            }
        }
        tx.after_tx();
        if run.done() && sp.done() {
            break;
        }
    }
    out
}

/// WW Digi: the NA VHF messages with `CQ WW`, over for over as WSJT-X's genStdMsgs writes them,
/// and a real contact through the modem.
#[test]
fn a_grid_contest_calling_cq_ww_works_a_contact_in_the_ww_digi_messages() {
    let rs = install("custom_air_ww", "AIR-WW", &["grid4"], Some("WW"));
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::WwDigi);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    assert_eq!(
        overs(&mut run, &mut sp, -7, 12),
        [
            "R: CQ WW K1ABC FN42",
            "S: K1ABC W9XYZ EN52",
            "R: W9XYZ K1ABC R FN42",
            "S: K1ABC W9XYZ RR73",
            "R: W9XYZ K1ABC 73",
        ]
    );
    assert_eq!(rows(&run), ["W9XYZ rx[GRID=EN52] tx[GRID=FN42]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[GRID=FN42] tx[GRID=EN52]"]);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    run_loopback_fieldday(&mut run, &mut sp, 0.0, 12);
    assert_eq!(rows(&run), ["W9XYZ rx[GRID=EN52] tx[GRID=FN42]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[GRID=FN42] tx[GRID=EN52]"]);
    // Every over packs as WSJT-X's standard message (i3=1).
    for text in ["CQ WW K1ABC FN42", "K1ABC W9XYZ EN52", "W9XYZ K1ABC R FN42"] {
        assert_eq!(i3n3(text).map(|(i3, _)| i3), Some(1), "{text}");
    }
}

/// The `(i3, n3)` WSJT-X's packer gives `text` (`packjt77.f90` `pack77`), through the port the
/// transmitter uses; `None` where it has no frame for it.
fn i3n3(text: &str) -> Option<(u8, u8)> {
    let mut msg = [b' '; 37];
    for (m, b) in msg.iter_mut().zip(text.bytes()) {
        *m = b;
    }
    let c77 = modes::wsjt77::pack::pack(&msg).ok()??;
    let n = |a: usize, b: usize| c77[a..b].iter().fold(0u8, |v, &x| (v << 1) | x);
    Some((n(74, 77), n(71, 74)))
}

/// ⭐ Every section a Field Day-shaped contest accepts packs into WSJT-X's Field Day message
/// (i3=0, n3=3): Nexus's `fd_sections` list, less `MX`, is the packer's `csec` (packjt77.f90
/// `pack77_03`), so no section the builder offers goes out as anything else.
///
/// `MX` (Mexico, Winter Field Day's rules) is in neither `csec` nor WSJT-X's own Field Day
/// exchange (`field_day_exchange_re`, Configuration.cpp 262-283): the packer has no frame for it,
/// so the keying point refuses that over and nothing goes out, exactly as ARRL Field Day's does.
#[test]
fn every_field_day_section_packs_as_the_field_day_message() {
    let sections = tempo_core::fd_rules::fd_sections_domain();
    assert!(sections.values.len() > 80, "the shipped section list");
    for (code, _) in sections.values {
        let want = (*code != "MX").then_some((0, 3));
        for text in [
            format!("W9XYZ K1ABC 2B {code}"),
            format!("W9XYZ K1ABC R 2B {code}"),
        ] {
            assert_eq!(i3n3(&text), want, "{text}");
        }
    }
    assert!(modes::wsjt77::ft8_refusal("W9XYZ K1ABC 2B MX").is_some());
}

/// A decode of `text` at -7 dB.
fn heard(text: &str) -> modes::Decode {
    modes::Decode {
        message: text.into(),
        sync: 1.0,
        snr: -7,
        dt: 0.0,
        freq: 1500.0,
        nap: 0,
        qual: 1.0,
        rv: None,
        raw: None,
        mode: None,
        unchecked: false,
    }
}

/// ⛔ S&P never starts a contact by itself in a custom contest's messages: every CQ it hears is
/// passed by with nothing queued, as WSJT-X calls nobody the operator did not pick.
fn sp_answers_no_cq_by_itself(rs: &'static FdRuleset, cqs: &[&str]) {
    // A six-character locator where the contest exchanges one, four where it exchanges four.
    let six = rs
        .exchange
        .fields
        .iter()
        .any(|f| matches!(f.kind, tempo_core::contest::FieldKind::Grid { chars: 6 }));
    let grid = if six { "EN52ab" } else { "EN52" };
    let mut sp = station(rs, false, "W9XYZ", grid, "1D", "WI");

    for (k, cq) in cqs.iter().enumerate() {
        sp.observe(&[heard(cq)], 2 * k as u64);
        assert!(
            sp.outgoing().is_none(),
            "{} answered {cq:?} by itself",
            rs.event
        );
        assert!(sp.dxcall.is_none(), "{cq:?}");
    }
}

#[test]
fn sp_in_each_custom_contest_arm_answers_no_cq_by_itself() {
    let fd = install(
        "custom_gate_fd",
        "GATE-FD",
        &["fd_class", "arrl_section"],
        None,
    );
    let vhf = install("custom_gate_navhf", "GATE-NAVHF", &["grid4"], Some("TEST"));
    let ww = install("custom_gate_ww", "GATE-WW", &["grid4"], Some("WW"));
    let ru = install("custom_gate_ru", "GATE-RU", &["rst", "serial"], None);
    let eu = install(
        "custom_gate_eu",
        "GATE-EU",
        &["rst", "serial", "grid6"],
        None,
    );
    let cqs = [
        "CQ FD K1ABC FN42",
        "CQ TEST K1ABC FN42",
        "CQ WW K1ABC FN42",
        "CQ RU K1ABC FN42",
        "CQ K1ABC FN42",
        "CQ PJ4/K1ABC",
    ];
    sp_answers_no_cq_by_itself(fd, &cqs);
    sp_answers_no_cq_by_itself(vhf, &cqs);
    sp_answers_no_cq_by_itself(ww, &cqs);
    sp_answers_no_cq_by_itself(ru, &cqs);
    sp_answers_no_cq_by_itself(eu, &cqs);
}

// ---- F3: WSJT-X's ARRL RTTY Roundup messages ------------------------------------------------------

/// WSJT-X's report from an SNR (genStdMsgs, mainwindow.cpp 9619-9622): `nn=(n+36)/6`, clamped to
/// 2..=9, C++ integer division truncating toward zero.
#[test]
fn the_contest_report_is_wsjtxs_5n9() {
    use tempo_core::fieldday::contest_rst;
    for (snr, want) in [
        (-30, "529"),
        (-37, "529"),
        (-50, "529"),
        (-24, "529"),
        (-18, "539"),
        (-7, "549"),
        (-6, "559"),
        (0, "569"),
        (6, "579"),
        (12, "589"),
        (18, "599"),
        (20, "599"),
        (49, "599"),
    ] {
        assert_eq!(contest_rst(snr), want, "{snr} dB");
    }
}

/// RST + serial, asked for the Roundup: `CQ RU`, then WSJT-X's Tx2 / Tx3 / Tx4 / Tx5 over for
/// over, the serial as four digits, and both logs agree (the serial logged as its number).
#[test]
fn an_rst_and_serial_contest_works_a_contact_in_the_roundup_messages() {
    let rs = install("custom_air_ru", "AIR-RU", &["rst", "serial"], None);
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::RttyRoundup);
    assert_eq!(FtMessages::for_contest(rs, "FT4"), FtMessages::RttyRoundup);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    assert_eq!(
        overs(&mut run, &mut sp, 6, 12),
        [
            "R: CQ RU K1ABC FN42",
            "S: K1ABC W9XYZ 579 0001",
            "R: W9XYZ K1ABC R 579 0001",
            "S: K1ABC W9XYZ RR73",
            "R: W9XYZ K1ABC 73",
        ]
    );
    assert_eq!(rows(&run), ["W9XYZ rx[RST=579,NR=1] tx[RST=579,NR=1]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[RST=579,NR=1] tx[RST=579,NR=1]"]);
    // The next contact gets the next serial, and the report follows the SNR it was heard at.
    run.rearm(true);
    sp.rearm(false);
    let mut sp2 = station(rs, false, "W1AW", "FN31", "", "");
    let second = overs(&mut run, &mut sp2, -30, 12);
    assert_eq!(second[1], "S: K1ABC W1AW 529 0001");
    assert_eq!(second[2], "R: W1AW K1ABC R 529 0002");
    assert_eq!(rows(&run)[1], "W1AW rx[RST=529,NR=1] tx[RST=529,NR=2]");
    // Through the modem: every over packs as the RTTY contest message and decodes back.
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    run_loopback_fieldday(&mut run, &mut sp, 0.0, 12);
    assert_eq!(rows(&run).len(), 1, "{:?}", run.transcript);
    assert_eq!(rows(&sp).len(), 1, "{:?}", sp.transcript);
    assert!(
        rows(&run)[0].starts_with("W9XYZ rx[RST=5"),
        "{:?}",
        rows(&run)
    );
    assert!(
        rows(&run)[0].contains(",NR=1] tx[RST=5"),
        "{:?}",
        rows(&run)
    );
}

/// RST + state/province, asked for the Roundup: the state goes where the serial would.
#[test]
fn an_rst_and_state_contest_works_a_contact_in_the_roundup_messages() {
    let rs = install(
        "custom_air_ru_qth",
        "AIR-RU-QTH",
        &["rst", "state_province"],
        None,
    );
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::RttyRoundup);
    let mut run = station_in(rs, true, "K1ABC", "FN42", "", "", "MA");
    let mut sp = station_in(rs, false, "W9XYZ", "EN52", "", "", "IL");
    assert_eq!(
        overs(&mut run, &mut sp, 6, 12),
        [
            "R: CQ RU K1ABC FN42",
            "S: K1ABC W9XYZ 579 IL",
            "R: W9XYZ K1ABC R 579 MA",
            "S: K1ABC W9XYZ RR73",
            "R: W9XYZ K1ABC 73",
        ]
    );
    assert_eq!(rows(&run), ["W9XYZ rx[RST=579,QTH=IL] tx[RST=579,QTH=MA]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[RST=579,QTH=MA] tx[RST=579,QTH=IL]"]);
    let mut run = station_in(rs, true, "K1ABC", "FN42", "", "", "MA");
    let mut sp = station_in(rs, false, "W9XYZ", "EN52", "", "", "IL");
    run_loopback_fieldday(&mut run, &mut sp, 0.0, 12);
    assert_eq!(rows(&run).len(), 1, "{:?}", run.transcript);
    assert!(
        rows(&run)[0].contains("QTH=IL] tx[RST="),
        "{:?}",
        rows(&run)
    );
    assert!(rows(&sp)[0].contains("QTH=MA] tx[RST="), "{:?}", rows(&sp));
}

/// The Roundup's messages pack as WSJT-X's RTTY contest message (i3=3), AK and HI too (in the
/// packer's `cmult` though WSJT-X's settings box leaves them out), and 0105 (a serial its settings
/// box turns away, which the packer takes).
#[test]
fn the_roundup_messages_pack_as_the_rtty_contest_message() {
    for text in [
        "K1ABC W9XYZ 579 0013",
        "K1ABC W9XYZ R 579 0013",
        "K1ABC W9XYZ 579 WI",
        "K1ABC W9XYZ R 579 WI",
        "K1ABC W9XYZ 579 AK",
        "K1ABC W9XYZ 579 HI",
        "K1ABC W9XYZ 579 0105",
        "K1ABC W9XYZ 529 7999",
        "TU; K1ABC W9XYZ R 579 MA",
        "K1ABC W9XYZ/QRP 579 0001",
        "K1ABC PJ4/W9XYZ 579 0001",
    ] {
        assert_eq!(i3n3(text).map(|(i3, _)| i3), Some(3), "{text}");
    }
    // A nonstandard call goes in whole: bit for bit WSJT-X's bracketed `t0b` for a suffix…
    assert_eq!(
        modes::wsjt77::ft8_tones("K1ABC W9XYZ/QRP 579 0001"),
        modes::wsjt77::ft8_tones("K1ABC <W9XYZ/QRP> 579 0001")
    );
    // …and the RTTY message for a prefix, where WSJT-X's own bracketed form is not one.
    assert_ne!(
        i3n3("K1ABC <PJ4/W9XYZ> 579 0001").map(|(i3, _)| i3),
        Some(3)
    );
    // DX is no multiplier the message carries.
    assert_ne!(i3n3("K1ABC W9XYZ 579 DX").map(|(i3, _)| i3), Some(3));
}

/// A serial past 7999 and a QTH the message has no word for (DX) are refused: nothing is sent,
/// nothing is logged, and the reason is said.
#[test]
fn the_roundup_refuses_an_exchange_its_message_cannot_carry() {
    let rs = install("custom_air_ru_lim", "AIR-RU-LIM", &["rst", "serial"], None);
    // Running at serial 8000: a caller's exchange gets no answer, the run keeps calling CQ.
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    run.log.session.next_serial = 8000;
    let why = run.exchange_refusal().expect("refused up front");
    assert!(why.contains("serial 8000"), "{why}");
    assert!(why.contains("1 to 7999"), "{why}");
    run.observe(&[heard("K1ABC W9XYZ 579 0013")], 1);
    assert_eq!(run.outgoing().unwrap().to_text(), "CQ RU K1ABC FN42");
    assert_eq!(run.take_refusal().as_deref(), Some(why.as_str()));
    assert!(run.log.qsos().is_empty());
    run.observe(&[heard("K1ABC W9XYZ R 579 0013")], 3);
    assert!(
        run.log.qsos().is_empty(),
        "a rogered caller is not logged either"
    );
    // 7999 still goes.
    run.log.session.next_serial = 7999;
    assert_eq!(run.exchange_refusal(), None);
    run.observe(&[heard("K1ABC W9XYZ 579 0013")], 5);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC R 549 7999");
    // S&P at serial 8000: the double-click is refused, S&P keeps listening.
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    sp.log.session.next_serial = 8000;
    sp.answer_cq("K1ABC", "FN42", 6);
    assert!(sp.outgoing().is_none());
    assert_eq!(sp.state, tempo_core::fieldday::FdState::Listening);
    assert!(sp.take_refusal().unwrap().contains("serial 8000"));
    // A state the message has no word for.
    let rs = install(
        "custom_air_ru_dx",
        "AIR-RU-DX",
        &["rst", "state_province"],
        None,
    );
    let mut sp = station_in(rs, false, "W9XYZ", "EN52", "", "", "DX");
    let why = sp.exchange_refusal().expect("DX refused up front");
    assert!(why.contains("Your QTH \"DX\""), "{why}");
    sp.answer_cq("K1ABC", "FN42", 6);
    assert!(sp.outgoing().is_none());
    assert_eq!(sp.take_refusal().as_deref(), Some(why.as_str()));
    assert!(sp.log.qsos().is_empty());
}

/// `TU; ` before the runner's rogered exchange (FT4's WSJT-X sends it) is read past: logged and
/// closed with RR73. A first call with a grid is answered with the exchange, as WSJT-X's Tx2.
#[test]
fn the_roundup_reads_tu_and_answers_a_grid_caller_with_the_exchange() {
    let rs = install("custom_air_ru_tu", "AIR-RU-TU", &["rst", "serial"], None);
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    sp.answer_cq("K1ABC", "FN42", 6);
    assert_eq!(sp.outgoing().unwrap().to_text(), "K1ABC W9XYZ 579 0001");
    sp.observe(&[heard("TU; W9XYZ K1ABC R 559 0042")], 1);
    assert_eq!(sp.outgoing().unwrap().to_text(), "K1ABC W9XYZ RR73");
    assert_eq!(rows(&sp), ["K1ABC rx[RST=559,NR=42] tx[RST=579,NR=1]"]);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    run.observe(&[heard("K1ABC W9XYZ EN52")], 1);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC 549 0001");
    run.after_tx();
    run.observe(&[heard("K1ABC W9XYZ R 579 0007")], 3);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC RR73");
    assert_eq!(rows(&run), ["W9XYZ rx[RST=579,NR=7] tx[RST=549,NR=1]"]);
    // A message from `<...>` is passed by (mainwindow.cpp 9098-9099).
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    run.observe(&[heard("K1ABC <...> 579 0013")], 1);
    assert_eq!(run.outgoing().unwrap().to_text(), "CQ RU K1ABC FN42");
}

/// Nonstandard calls in the Roundup: each goes in whole, and the over packs as the RTTY message.
#[test]
fn the_roundup_carries_a_nonstandard_call_whole() {
    let rs = install("custom_air_ru_ns", "AIR-RU-NS", &["rst", "serial"], None);
    for me in ["K1ABC/QRP", "PJ4/K1ABC"] {
        let mut sp = station(rs, false, me, "FN42", "", "");
        sp.answer_cq("W9XYZ", "EN52", 6);
        let text = sp.outgoing().unwrap().to_text();
        assert_eq!(text, format!("W9XYZ {me} 579 0001"));
        assert_eq!(i3n3(&text).map(|(i3, _)| i3), Some(3), "{text}");
        // The runner's rogered exchange to me, my call hashed as the decoder prints it.
        sp.observe(&[heard(&format!("<{me}> W9XYZ R 579 0003"))], 1);
        assert_eq!(
            rows(&sp),
            ["W9XYZ rx[RST=579,NR=3] tx[RST=579,NR=1]"],
            "{me}"
        );
    }
}

// ---- F4: WSJT-X's EU VHF Contest messages ------------------------------------------------------

/// RST + serial + six-character grid: `CQ TEST` with four characters of the grid, the standard
/// Tx1, then WSJT-X's EU VHF messages with both calls hashed, the RS two digits, the serial four,
/// and the full locator — over for over, through the modem, and logged both ways.
#[test]
fn an_rst_serial_grid6_contest_works_a_contact_in_the_eu_vhf_messages() {
    let rs = install(
        "custom_air_euvhf",
        "AIR-EUVHF",
        &["rst", "serial", "grid6"],
        None,
    );
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::EuVhf);
    assert_eq!(FtMessages::for_contest(rs, "FT4"), FtMessages::EuVhf);
    assert_eq!(FtMessages::of_event("custom_air_euvhf").special_op(), 2);
    let mut run = station(rs, true, "K1ABC", "IO91nm", "", "");
    let mut sp = station(rs, false, "W9XYZ", "JO22ab", "", "");
    assert_eq!(
        overs(&mut run, &mut sp, 6, 12),
        [
            "R: CQ TEST K1ABC IO91",
            "S: K1ABC W9XYZ JO22",
            "R: <W9XYZ> <K1ABC> 570001 IO91NM",
            "S: <K1ABC> <W9XYZ> R 570001 JO22AB",
            "R: W9XYZ K1ABC RR73",
            "S: K1ABC W9XYZ 73",
        ]
    );
    assert_eq!(
        rows(&run),
        ["W9XYZ rx[RST=57,NR=1,GRID=JO22AB] tx[RST=57,NR=1,GRID=IO91NM]"]
    );
    assert_eq!(
        rows(&sp),
        ["K1ABC rx[RST=57,NR=1,GRID=IO91NM] tx[RST=57,NR=1,GRID=JO22AB]"]
    );
    for text in [
        "<W9XYZ> <K1ABC> 570001 IO91NM",
        "<K1ABC> <W9XYZ> R 570001 JO22AB",
    ] {
        assert_eq!(i3n3(text).map(|(i3, _)| i3), Some(5), "{text}");
    }
    for text in ["CQ TEST K1ABC IO91", "K1ABC W9XYZ JO22"] {
        assert_eq!(i3n3(text).map(|(i3, _)| i3), Some(1), "{text}");
    }
    let mut run = station(rs, true, "K1ABC", "IO91nm", "", "");
    let mut sp = station(rs, false, "W9XYZ", "JO22ab", "", "");
    run_loopback_fieldday(&mut run, &mut sp, 0.0, 14);
    assert_eq!(rows(&run).len(), 1, "{:?}", run.transcript);
    assert_eq!(rows(&sp).len(), 1, "{:?}", sp.transcript);
    assert!(
        rows(&run)[0].contains(",NR=1,GRID=JO22AB] tx[RST="),
        "{:?}",
        rows(&run)
    );
    assert!(
        rows(&sp)[0].contains(",NR=1,GRID=IO91NM] tx[RST="),
        "{:?}",
        rows(&sp)
    );
}

/// ⭐ A serial past 2047 goes out as 2047, as WSJT-X's packer clamps it (packjt77.f90 1511, the
/// maintainer's ruling: match WSJT-X), bit for bit what WSJT-X sends for the real number, and is
/// logged as 2047, what the other station copies.
#[test]
fn the_eu_vhf_serial_is_clamped_to_2047_as_wsjtx_clamps_it() {
    let rs = install(
        "custom_air_euvhf_2047",
        "AIR-EUVHF-2047",
        &["rst", "serial", "grid6"],
        None,
    );
    for (next, sent) in [
        (2047, "2047"),
        (2048, "2047"),
        (3000, "2047"),
        (9999, "2047"),
    ] {
        let mut run = station(rs, true, "K1ABC", "IO91nm", "", "");
        run.log.session.next_serial = next;
        assert_eq!(run.exchange_refusal(), None, "{next}: never refused");
        run.observe(&[heard("K1ABC W9XYZ JO22")], 1);
        let text = run.outgoing().unwrap().to_text();
        assert_eq!(text, format!("<W9XYZ> <K1ABC> 54{sent} IO91NM"), "{next}");
        // Bit for bit WSJT-X's own over for the real serial (`%4.4d`, mainwindow.cpp 9652).
        assert_eq!(
            modes::wsjt77::ft8_tones(&text),
            modes::wsjt77::ft8_tones(&format!("<W9XYZ> <K1ABC> 54{next:04} IO91NM")),
            "{next}"
        );
        run.after_tx();
        run.observe(&[heard("<K1ABC> <W9XYZ> R 570001 JO22AB")], 3);
        assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC RR73");
        assert_eq!(
            rows(&run),
            [format!(
                "W9XYZ rx[RST=57,NR=1,GRID=JO22AB] tx[RST=54,NR={sent},GRID=IO91NM]"
            )]
        );
    }
}

/// No six-character locator: the contest does not start. S&P answers with the standard Tx1.
/// A message from a call the decoder has not resolved, `<...>`, is passed by.
#[test]
fn the_eu_vhf_messages_refuse_a_four_character_locator_and_pass_by_unresolved_calls() {
    let rs = install(
        "custom_air_euvhf_g4",
        "AIR-EUVHF-G4",
        &["rst", "serial", "grid6"],
        None,
    );
    // The contest cannot start with four characters in Settings: its GRID slot takes six.
    let four = StationData {
        mycall: "K1ABC".into(),
        mygrid: "IO91".into(),
        ..Default::default()
    };
    assert!(ContestSession::for_ruleset(rs, &four).is_err());
    // A contest running on a six-character GRID gives none of it up; a station whose locator is
    // not one refuses before it sends (the sequencer's own guard, the session's above it).
    let mut run = station(rs, true, "K1ABC", "IO91nm", "", "");
    assert_eq!(run.exchange_refusal(), None);
    run.mygrid = "IO91".into();
    assert_eq!(
        run.exchange_refusal(),
        None,
        "the session's own GRID is what goes"
    );
    let mut run = station(rs, true, "K1ABC", "IO91nm", "", "");
    run.observe(&[heard("<K1ABC> <...> 570001 JO22AB")], 1);
    assert_eq!(run.outgoing().unwrap().to_text(), "CQ TEST K1ABC IO91");
    // S&P answers a CQ with the standard Tx1, then rogers the runner's exchange.
    let mut sp = station(rs, false, "W9XYZ", "JO22ab", "", "");
    sp.answer_cq("K1ABC", "IO91", -15);
    assert_eq!(sp.outgoing().unwrap().to_text(), "K1ABC W9XYZ JO22");
    sp.observe(&[heard("<W9XYZ> <K1ABC> 590007 IO91NM")], 1);
    assert_eq!(
        sp.outgoing().unwrap().to_text(),
        "<K1ABC> <W9XYZ> R 540001 JO22AB"
    );
    sp.after_tx();
    sp.observe(&[heard("W9XYZ K1ABC RR73")], 3);
    assert_eq!(sp.outgoing().unwrap().to_text(), "K1ABC W9XYZ 73");
    assert_eq!(
        rows(&sp),
        ["K1ABC rx[RST=59,NR=7,GRID=IO91NM] tx[RST=54,NR=1,GRID=JO22AB]"]
    );
}

/// Nonstandard calls in EU VHF: both calls are hashed in the contest message anyway, so a
/// prefixed or suffixed call goes as WSJT-X sends it; the Tx1 from a nonstandard call is WSJT-X's
/// `t0a`, the runner's call hashed and no grid (genStdMsgs 9596, 9601).
#[test]
fn the_eu_vhf_messages_carry_a_nonstandard_call_hashed() {
    let rs = install(
        "custom_air_euvhf_ns",
        "AIR-EUVHF-NS",
        &["rst", "serial", "grid6"],
        None,
    );
    let mut sp = station(rs, false, "PJ4/K1ABC", "JO22ab", "", "");
    sp.answer_cq("W9XYZ", "JO21", 6);
    assert_eq!(sp.outgoing().unwrap().to_text(), "<W9XYZ> PJ4/K1ABC");
    let mut run = station(rs, true, "W9XYZ", "JO21qx", "", "");
    run.observe(&[heard("<W9XYZ> PJ4/K1ABC")], 1);
    let text = run.outgoing().unwrap().to_text();
    assert_eq!(text, "<PJ4/K1ABC> <W9XYZ> 540001 JO21QX");
    assert_eq!(i3n3(&text).map(|(i3, _)| i3), Some(5));
    sp.after_tx();
    sp.observe(&[heard("<PJ4/K1ABC> <W9XYZ> 540001 JO21QX")], 2);
    let text = sp.outgoing().unwrap().to_text();
    assert_eq!(text, "<W9XYZ> <PJ4/K1ABC> R 540001 JO22AB");
    assert_eq!(i3n3(&text).map(|(i3, _)| i3), Some(5));
}

/// ⭐ A six-character grid in the exchange still goes on the air as WSJT-X's four characters
/// wherever a standard message carries a grid (`my_grid().left(4)`, genStdMsgs 9582; genCQMsg's
/// `grid.left (4)`, 9490): the CQ and the Tx1 of a custom contest whose exchange is a
/// six-character grid alone (standard messages) are standard messages, not 13 characters of free
/// text.
#[test]
fn a_six_character_grid_goes_out_as_four_in_the_standard_messages() {
    let rs = install("custom_air_grid6", "AIR-GRID6", &["grid6"], None);
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::Standard);
    let run = station(rs, true, "K1ABC", "FN42ab", "", "");
    let cq = run.outgoing().unwrap().to_text();
    assert_eq!(cq, "CQ K1ABC FN42");
    assert_eq!(i3n3(&cq).map(|(i3, _)| i3), Some(1), "{cq}");
    let mut sp = station(rs, false, "W9XYZ", "EN52cd", "", "");
    sp.answer_cq("K1ABC", "FN42", -7);
    let tx1 = sp.outgoing().unwrap().to_text();
    assert_eq!(tx1, "K1ABC W9XYZ EN52");
    assert_eq!(i3n3(&tx1).map(|(i3, _)| i3), Some(1), "{tx1}");
}

// ---- The standard messages: the report and the grid they carry are logged -----------------------

/// [`overs`] with each side hearing the other at its own SNR: the run hears S&P at `run_hears`,
/// S&P hears the run at `sp_hears`, so the report each one sends is told apart in the logs.
fn overs_heard(
    run: &mut FieldDayStation,
    sp: &mut FieldDayStation,
    run_hears: i32,
    sp_hears: i32,
    max: u64,
) -> Vec<String> {
    let mut out = Vec::new();
    for slot in 0..max {
        let (tx, rx, who, snr) = if slot % 2 == 0 {
            (&mut *run, &mut *sp, "R", sp_hears)
        } else {
            (&mut *sp, &mut *run, "S", run_hears)
        };
        let Some(m) = tx.outgoing() else {
            continue;
        };
        let text = m.to_text();
        out.push(format!("{who}: {text}"));
        let mut d = heard(&text);
        d.snr = snr;
        rx.observe(std::slice::from_ref(&d), slot);
        if who == "R" && rx.state == tempo_core::fieldday::FdState::Listening {
            if let tempo_core::message::Msg::Cq { de, grid, .. } =
                tempo_core::message::Msg::parse(&text)
            {
                rx.answer_cq(&de, &grid, snr);
            }
        }
        tx.after_tx();
        if run.done() && sp.done() {
            break;
        }
    }
    out
}

/// ⭐ **RST + a four-character grid (an FT contest's usual exchange)**: no WSJT-X contest message
/// has that shape, so the standard messages go on the air, and they carry both — the report each
/// station sent in dB and the grid. Both logs hold the report each way as it went on the air
/// (`-15`, `-07`), as WSJT-X logs `rst_sent` and `rst_rcvd`, and the grid each way; the Cabrillo
/// line and the submitted ADIF carry the same reports.
#[test]
fn an_rst_and_grid_contest_logs_the_reports_the_standard_messages_carried() {
    let rs = install("custom_air_rstgrid", "AIR-RSTGRID", &["rst", "grid4"], None);
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::Standard);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    assert_eq!(
        overs_heard(&mut run, &mut sp, -15, -7, 12),
        [
            "R: CQ K1ABC FN42",
            "S: K1ABC W9XYZ EN52",
            "R: W9XYZ K1ABC -15",
            "S: K1ABC W9XYZ R-07",
            "R: W9XYZ K1ABC RR73",
            "S: K1ABC W9XYZ 73",
        ]
    );
    assert_eq!(
        rows(&run),
        ["W9XYZ rx[RST=-07,GRID=EN52] tx[RST=-15,GRID=FN42]"]
    );
    assert_eq!(
        rows(&sp),
        ["K1ABC rx[RST=-15,GRID=FN42] tx[RST=-07,GRID=EN52]"]
    );
    let cab = run.log.cabrillo(14074).expect("exports");
    assert!(cab.contains(" K1ABC -15 FN42 W9XYZ -07 EN52"), "{cab}");
    let adif = run.log.submission_adif();
    assert!(adif.contains("<RST_SENT:3>-15 "), "{adif}");
    assert!(adif.contains("<RST_RCVD:3>-07 "), "{adif}");
}

/// An RST alone: the reports each way, and nothing else.
#[test]
fn an_rst_only_contest_logs_the_reports_the_standard_messages_carried() {
    let rs = install("custom_air_rstonly", "AIR-RSTONLY", &["rst"], None);
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::Standard);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    overs_heard(&mut run, &mut sp, -15, 4, 12);
    assert_eq!(rows(&run), ["W9XYZ rx[RST=+04] tx[RST=-15]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[RST=-15] tx[RST=+04]"]);
}

/// A four-character grid alone with a plain CQ (no `TEST` or `WW`): the standard messages, the
/// grid each way, and no report, which the exchange has no slot for.
#[test]
fn a_grid_only_contest_with_a_plain_cq_logs_the_grid_each_way() {
    let rs = install("custom_air_gridonly", "AIR-GRIDONLY", &["grid4"], None);
    assert_eq!(FtMessages::for_contest(rs, "FT8"), FtMessages::Standard);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut sp = station(rs, false, "W9XYZ", "EN52", "", "");
    overs_heard(&mut run, &mut sp, -15, -7, 12);
    assert_eq!(rows(&run), ["W9XYZ rx[GRID=EN52] tx[GRID=FN42]"]);
    assert_eq!(rows(&sp), ["K1ABC rx[GRID=FN42] tx[GRID=EN52]"]);
}

/// Running, a caller that sends its report first (no grid): the report it sent is the one
/// received, and mine in the `R` report is the one sent.
#[test]
fn a_caller_whose_first_over_is_a_report_is_logged_with_both_reports() {
    let rs = install(
        "custom_air_rstfirst",
        "AIR-RSTFIRST",
        &["rst", "grid4"],
        None,
    );
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut d = heard("K1ABC W9XYZ -09");
    d.snr = -12;
    run.observe(std::slice::from_ref(&d), 1);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC R-12");
    run.after_tx();
    run.observe(&[heard("K1ABC W9XYZ RR73")], 3);
    assert_eq!(rows(&run), ["W9XYZ rx[RST=-09] tx[RST=-12,GRID=FN42]"]);
}

// ---- The operator picks a caller to the run's CQ --------------------------------------------------

/// ⭐ **A running station picks the caller the operator double-clicked**, leaving the one it took
/// by itself, and answers it as it would have answered it first (`N0AAA K1ABC -03`). A click on a
/// line from that caller that is no caller's call (its 73) changes nothing: the contact in hand
/// and the over waiting stay as they were.
#[test]
fn a_running_station_answers_the_caller_the_operator_picks() {
    let rs = install("custom_air_pick", "AIR-PICK", &["rst", "grid4"], None);
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    let mut first = heard("K1ABC W9XYZ EN52");
    first.snr = -12;
    let mut other = heard("K1ABC N0AAA EM48");
    other.snr = -3;
    run.observe(&[first, other.clone()], 1);
    assert_eq!(
        run.dxcall.as_deref(),
        Some("W9XYZ"),
        "the run takes the first"
    );
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC -12");

    assert!(!run.pick_caller("N0AAA", &heard("K1ABC N0AAA 73"), 1));
    assert_eq!(run.dxcall.as_deref(), Some("W9XYZ"), "nothing changed");
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC -12");

    assert!(run.pick_caller("N0AAA", &other, 1));
    assert_eq!(run.dxcall.as_deref(), Some("N0AAA"));
    assert_eq!(run.outgoing().unwrap().to_text(), "N0AAA K1ABC -03");
    run.after_tx();
    let mut r = heard("K1ABC N0AAA R-09");
    r.snr = -3;
    run.observe(&[r], 3);
    assert_eq!(run.outgoing().unwrap().to_text(), "N0AAA K1ABC RR73");
    assert_eq!(
        rows(&run),
        ["N0AAA rx[RST=-09,GRID=EM48] tx[RST=-03,GRID=FN42]"]
    );
}

/// A decode of `text` at `snr` dB.
fn heard_at(text: &str, snr: i32) -> modes::Decode {
    let mut d = heard(text);
    d.snr = snr;
    d
}

/// ⭐ **A double-click on the partner's bare report in the RTTY Roundup's messages answers it with
/// my exchange, its report made from the SNR the line was DECODED at**, not the report the partner
/// wrote in it, as WSJT-X 3.0.2 makes its Tx2 from the double-clicked decode's SNR column
/// (`auto n = message.report ().toInt ()`, widgets/mainwindow.cpp 9429, `report()` "returns a
/// string of the SNR field", Decoder/decodedtext.cpp 233; `genStdMsgs`, 9444). The partner sends
/// -20 and is decoded at +10: `579` goes out and is logged as sent, never `529`.
#[test]
fn a_clicked_bare_report_in_the_roundup_messages_sends_the_decoded_snr() {
    let rs = install(
        "custom_air_ru_click",
        "AIR-RU-CLICK",
        &["rst", "serial"],
        None,
    );
    let mut run = station(rs, true, "K1ABC", "FN42", "", "");
    run.after_tx();
    run.observe(&[heard_at("K1ABC W9XYZ EN52", -7)], 1);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC 549 0001");
    run.after_tx();
    let line = heard_at("K1ABC W9XYZ -20", 10);
    assert_eq!(run.partner_click("W9XYZ", &line, 3, true), Some(true));
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC 579 0001");
    run.after_tx();
    run.observe(&[heard_at("K1ABC W9XYZ R 559 0001", 10)], 5);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC RR73");
    assert_eq!(rows(&run), ["W9XYZ rx[RST=559,NR=1] tx[RST=579,NR=1]"]);
}

/// ⭐ The same in EU VHF's messages: the report's two digits come from the SNR the partner's bare
/// report was decoded at (+10, `57`), not the -20 written in it (`52`).
#[test]
fn a_clicked_bare_report_in_the_eu_vhf_messages_sends_the_decoded_snr() {
    let rs = install(
        "custom_air_euvhf_click",
        "AIR-EUVHF-CLICK",
        &["rst", "serial", "grid6"],
        None,
    );
    let mut run = station(rs, true, "K1ABC", "IO91nm", "", "");
    run.after_tx();
    run.observe(&[heard_at("K1ABC W9XYZ JO22", -7)], 1);
    assert_eq!(
        run.outgoing().unwrap().to_text(),
        "<W9XYZ> <K1ABC> 540001 IO91NM"
    );
    run.after_tx();
    let line = heard_at("K1ABC W9XYZ -20", 10);
    assert_eq!(run.partner_click("W9XYZ", &line, 3, true), Some(true));
    assert_eq!(
        run.outgoing().unwrap().to_text(),
        "<W9XYZ> <K1ABC> 570001 IO91NM"
    );
    run.after_tx();
    run.observe(&[heard_at("<K1ABC> <W9XYZ> R 550001 JO22AB", 10)], 5);
    assert_eq!(run.outgoing().unwrap().to_text(), "W9XYZ K1ABC RR73");
    assert_eq!(
        rows(&run),
        ["W9XYZ rx[RST=55,NR=1,GRID=JO22AB] tx[RST=57,NR=1,GRID=IO91NM]"]
    );
}

/// ⭐ **After the contact is logged, a double-click on the partner's rogered exchange in a contest's
/// own messages answers it with RR73 again (Tx4), and logs nothing twice**, as WSJT-X 3.0.2's
/// double-click on that line does: `if(w2=="R") { setTxMsg(4); ...` in EU VHF (widgets/
/// mainwindow.cpp 9144) and the RTTY Roundup (9153), `if(t0=="R") { setTxMsg(4); ...` in Field
/// Day (9162). In Field Day's, the RTTY Roundup's and EU VHF's messages.
#[test]
fn a_click_on_the_partners_rogered_exchange_after_the_log_sends_rr73_again() {
    let fd = install(
        "custom_air_fd_again",
        "AIR-FD-AGAIN",
        &["fd_class", "arrl_section"],
        None,
    );
    let ru = install(
        "custom_air_ru_again",
        "AIR-RU-AGAIN",
        &["rst", "serial"],
        None,
    );
    let eu = install(
        "custom_air_euvhf_again",
        "AIR-EUVHF-AGAIN",
        &["rst", "serial", "grid6"],
        None,
    );
    // (ruleset, my grid, my class, the caller's opening, its rogered exchange, the row)
    let cases = [
        (
            fd,
            "FN42",
            "2B",
            "K1ABC W9XYZ EN52",
            "K1ABC W9XYZ R 1D WI",
            "W9XYZ rx[CLASS=1D,SECTION=WI] tx[CLASS=2B,SECTION=EMA]",
        ),
        (
            ru,
            "FN42",
            "",
            "K1ABC W9XYZ EN52",
            "K1ABC W9XYZ R 559 0001",
            "W9XYZ rx[RST=559,NR=1] tx[RST=549,NR=1]",
        ),
        (
            eu,
            "IO91nm",
            "",
            "K1ABC W9XYZ JO22",
            "<K1ABC> <W9XYZ> R 550001 JO22AB",
            "W9XYZ rx[RST=55,NR=1,GRID=JO22AB] tx[RST=54,NR=1,GRID=IO91NM]",
        ),
    ];
    for (rs, grid, class, opening, rogered, row) in cases {
        let section = if class.is_empty() { "" } else { "EMA" };
        let mut run = station(rs, true, "K1ABC", grid, class, section);
        run.after_tx();
        run.observe(&[heard_at(opening, -7)], 1);
        run.after_tx();
        run.observe(&[heard_at(rogered, -7)], 3);
        assert_eq!(
            run.outgoing().unwrap().to_text(),
            "W9XYZ K1ABC RR73",
            "{opening}"
        );
        assert_eq!(rows(&run), [row], "{opening}");
        run.after_tx();
        assert_eq!(
            run.partner_click("W9XYZ", &heard_at(rogered, -7), 5, true),
            Some(true),
            "{opening}"
        );
        assert_eq!(
            run.outgoing().map(|m| m.to_text()).as_deref(),
            Some("W9XYZ K1ABC RR73"),
            "{opening}: RR73 again"
        );
        assert_eq!(rows(&run), [row], "{opening}: logged once");
    }
}

/// ⭐ **After the contact is logged, a double-click on the partner's line to ANOTHER station is
/// answered with nothing**: its rogered exchange, its RR73 and its `R` and report to K2DEF leave the
/// over and TX alone. WSJT-X 3.0.2 answers those lines only when they are addressed to my base call
/// (`message_words.at(2).contains(m_baseCall)`, widgets/mainwindow.cpp 9107-9110); its
/// double-click waives only the check that the sender is the QSO partner (`m_bDoubleClicked`,
/// 9109), never that one. In Field Day's, the RTTY Roundup's and EU VHF's messages.
#[test]
fn a_click_on_the_partners_line_to_another_station_after_the_log_sends_nothing() {
    let fd = install(
        "custom_air_fd_other",
        "AIR-FD-OTHER",
        &["fd_class", "arrl_section"],
        None,
    );
    let ru = install(
        "custom_air_ru_other",
        "AIR-RU-OTHER",
        &["rst", "serial"],
        None,
    );
    let eu = install(
        "custom_air_euvhf_other",
        "AIR-EUVHF-OTHER",
        &["rst", "serial", "grid6"],
        None,
    );
    // (ruleset, my grid, my class, the caller's opening, its rogered exchange, the same to K2DEF)
    let cases = [
        (
            fd,
            "FN42",
            "2B",
            "K1ABC W9XYZ EN52",
            "K1ABC W9XYZ R 1D WI",
            "K2DEF W9XYZ R 1D WI",
        ),
        (
            ru,
            "FN42",
            "",
            "K1ABC W9XYZ EN52",
            "K1ABC W9XYZ R 559 0001",
            "K2DEF W9XYZ R 559 0002",
        ),
        (
            eu,
            "IO91nm",
            "",
            "K1ABC W9XYZ JO22",
            "<K1ABC> <W9XYZ> R 550001 JO22AB",
            "<K2DEF> <W9XYZ> R 550002 JO22AB",
        ),
    ];
    for (rs, grid, class, opening, rogered, to_other) in cases {
        let section = if class.is_empty() { "" } else { "EMA" };
        let mut run = station(rs, true, "K1ABC", grid, class, section);
        run.after_tx();
        run.observe(&[heard_at(opening, -7)], 1);
        run.after_tx();
        run.observe(&[heard_at(rogered, -7)], 3);
        assert_eq!(
            run.outgoing().unwrap().to_text(),
            "W9XYZ K1ABC RR73",
            "{opening}"
        );
        run.after_tx();
        let logged = rows(&run);
        for line in [to_other, "K2DEF W9XYZ RR73", "K2DEF W9XYZ R-05"] {
            assert_eq!(
                run.partner_click("W9XYZ", &heard_at(line, -7), 5, true),
                Some(false),
                "{line}"
            );
            assert_eq!(run.outgoing(), None, "{line}: nothing queued");
            assert_eq!(rows(&run), logged, "{line}");
        }
    }
}

/// ⭐ **In NA VHF's (and WW Digi's) messages, the partner's rogered grid double-clicked after the
/// contact is logged is answered with RR73 again (Tx4), and nothing is logged twice.** WSJT-X
/// 3.0.2 reads `R` as the line's third word (`messageWords`, Decoder/decodedtext.cpp `tokens_re`:
/// `word3` then the grid as `word4`), so its contest grid branch (`message_words.at(4).contains
/// (grid_regexp)`, widgets/mainwindow.cpp 9111, which sends Tx3 for an UNrogered grid) is not taken;
/// the line falls to `("R" == word_3 && m_QSOProgress != REPORT)` (9175) and then
/// `else if (word_3.contains (QRegularExpression {"^R(?!R73|RR)"}) && m_QSOProgress !=
/// ROGER_REPORT) { m_ntx=4; …` (9204-9208): after logging its progress is past ROGER_REPORT.
/// Worked from S&P: my grid to the runner's CQ, its `R` and grid, my RR73, logged.
#[test]
fn a_click_on_the_partners_rogered_grid_after_the_log_sends_rr73_again() {
    let vhf = install(
        "custom_air_navhf_again",
        "AIR-NAVHF-AGAIN",
        &["grid4"],
        Some("TEST"),
    );
    let ww = install(
        "custom_air_ww_again",
        "AIR-WW-AGAIN",
        &["grid4"],
        Some("WW"),
    );
    for rs in [vhf, ww] {
        let mut sp = station(rs, false, "K1ABC", "FN42", "", "");
        sp.answer_cq("W9XYZ", "EN37", -7);
        assert_eq!(sp.outgoing().unwrap().to_text(), "W9XYZ K1ABC FN42");
        sp.after_tx();
        let rogered = "K1ABC W9XYZ R EN37";
        sp.observe(&[heard_at(rogered, -7)], 3);
        assert_eq!(sp.outgoing().unwrap().to_text(), "W9XYZ K1ABC RR73");
        let logged = rows(&sp);
        assert_eq!(logged.len(), 1, "{logged:?}");
        sp.after_tx();
        assert_eq!(
            sp.partner_click("W9XYZ", &heard_at(rogered, -7), 5, false),
            Some(true)
        );
        assert_eq!(
            sp.outgoing().map(|m| m.to_text()).as_deref(),
            Some("W9XYZ K1ABC RR73")
        );
        assert_eq!(rows(&sp), logged, "logged once");
        // The same line to another station is answered with nothing (9107-9110).
        sp.after_tx();
        assert_eq!(
            sp.partner_click("W9XYZ", &heard_at("K2DEF W9XYZ R EN37", -7), 7, false),
            Some(false)
        );
        assert_eq!(sp.outgoing(), None);
    }
}

/// From S&P, a double-click on a line from the runner that no step of the contact answers leaves
/// the contact exactly as it was: the run's last resort, taking the line as a new caller's to its
/// CQ (`pick_caller`), is the run's alone, so S&P never becomes a run calling CQ. ⚠️ Not WSJT-X
/// parity for the runner's grid to me: WSJT-X answers it with Tx3 in NA VHF (widgets/mainwindow.cpp
/// 9111-9113); left for the operator to decide.
#[test]
fn a_click_from_sp_never_takes_the_runners_line_as_a_callers() {
    let rs = install(
        "custom_air_navhf_sp",
        "AIR-NAVHF-SP",
        &["grid4"],
        Some("TEST"),
    );
    let mut sp = station(rs, false, "K1ABC", "FN42", "", "");
    sp.answer_cq("W9XYZ", "EN37", -7);
    let (state, next) = (sp.state, sp.outgoing());
    assert_eq!(
        sp.partner_click("W9XYZ", &heard_at("K1ABC W9XYZ EN37", -7), 3, false),
        Some(false)
    );
    assert_eq!((sp.state, sp.outgoing()), (state, next));
}

/// ⭐ **Mid-contact, a double-click on the partner's RR73 or RRR to ANOTHER station changes
/// nothing**: no 73 goes to the partner, the contact is neither closed nor dropped, and the over
/// waiting (my exchange) stays queued. This is the tail-end move: I called W9XYZ, it worked K2DEF
/// instead, and I double-click its `K2DEF W9XYZ RR73` to call again. WSJT-X 3.0.2 answers a close
/// only on a line addressed to my base call (`message_words.at(2).contains(m_baseCall)`,
/// widgets/mainwindow.cpp 9108; the line is tested for my call at 9050); on any other line its
/// `else if (!(m_bAutoReply && (m_QSOProgress > CALLING)))` arm (9315) answers nothing to a 73
/// (`else if (!is_73) {    // don't respond to sign off messages`, 9322). In Run and S&P, in Field
/// Day's and the RTTY Roundup's messages.
#[test]
fn a_click_on_the_partners_close_to_another_station_mid_contact_changes_nothing() {
    let fd = install(
        "custom_air_fd_tailend",
        "AIR-FD-TAILEND",
        &["fd_class", "arrl_section"],
        None,
    );
    let ru = install(
        "custom_air_ru_tailend",
        "AIR-RU-TAILEND",
        &["rst", "serial"],
        None,
    );
    for (rs, class) in [(fd, "2B"), (ru, "")] {
        let section = if class.is_empty() { "" } else { "EMA" };
        for running in [true, false] {
            for line in ["K2DEF W9XYZ RR73", "K2DEF W9XYZ RRR"] {
                let what = format!("{class:?} running={running} {line}");
                let mut st = station(rs, running, "K1ABC", "FN42", class, section);
                if running {
                    st.after_tx();
                    st.observe(&[heard_at("K1ABC W9XYZ EN52", -7)], 1);
                } else {
                    st.answer_cq("W9XYZ", "EN52", -7);
                }
                st.after_tx();
                let (state, next) = (st.state, st.outgoing());
                assert!(next.is_some(), "{what}: my exchange is waiting");
                assert_eq!(
                    st.partner_click("W9XYZ", &heard_at(line, -7), 3, running),
                    Some(false),
                    "{what}"
                );
                assert_eq!(
                    (st.state, st.outgoing()),
                    (state, next),
                    "{what}: unchanged"
                );
                assert_eq!(st.dxcall.as_deref(), Some("W9XYZ"), "{what}");
                assert!(rows(&st).is_empty(), "{what}: nothing logged");
            }
        }
    }
}

/// ⭐ **A band change forgets the contact just logged and closed** (operator decision,
/// 2026-12-06): that partner's rogered exchange double-clicked on the new band is no longer
/// answered with the close again. The memory of it keeps no time limit otherwise. In Run and S&P,
/// in Field Day's and the RTTY Roundup's messages.
#[test]
fn a_band_change_forgets_the_contact_just_closed() {
    let fd = install(
        "custom_air_fd_qsy",
        "AIR-FD-QSY",
        &["fd_class", "arrl_section"],
        None,
    );
    let ru = install("custom_air_ru_qsy", "AIR-RU-QSY", &["rst", "serial"], None);
    // (ruleset, my class, its rogered exchange)
    let cases = [
        (fd, "2B", "K1ABC W9XYZ R 1D WI"),
        (ru, "", "K1ABC W9XYZ R 559 0001"),
    ];
    for (rs, class, rogered) in cases {
        let section = if class.is_empty() { "" } else { "EMA" };
        for running in [true, false] {
            let what = format!("{class:?} running={running}");
            let mut st = station(rs, running, "K1ABC", "FN42", class, section);
            if running {
                st.after_tx();
                st.observe(&[heard_at("K1ABC W9XYZ EN52", -7)], 1);
            } else {
                st.answer_cq("W9XYZ", "EN52", -7);
            }
            st.after_tx();
            st.observe(&[heard_at(rogered, -7)], 3);
            assert_eq!(
                st.outgoing().unwrap().to_text(),
                "W9XYZ K1ABC RR73",
                "{what}"
            );
            st.after_tx();
            let logged = rows(&st);
            assert_eq!(logged.len(), 1, "{what}");
            st.band_change(running);
            let next = st.outgoing();
            assert_eq!(
                st.partner_click("W9XYZ", &heard_at(rogered, -7), 5, running),
                None,
                "{what}: no longer the contact closed"
            );
            assert_eq!(st.outgoing(), next, "{what}: no RR73");
            assert_eq!(rows(&st), logged, "{what}");
        }
    }
}
