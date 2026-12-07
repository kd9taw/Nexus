//! ⭐ In a contest's Running, a double-click on a line from the station being worked moves that
//! contact forward, as WSJT-X 3.0.2's double-click on its QSO partner's message does
//! (`processMessage`, widgets/mainwindow.cpp): its report or exchange is answered with `R` and
//! mine (Tx3), its `R` and report or exchange with RR73 (Tx4), its RR73 with 73 (Tx5), and its 73
//! is ignored (8979-8981). The run stays the contest's Running every time, the exchange already
//! received is kept, and the contact is in the contest log, once.
//!
//! In each set of the contest messages that FT8 runs here: the standard messages (TX QSO Party,
//! and an operator's own RST + grid contest), ARRL Field Day's, an ARRL VHF contest's (NA VHF),
//! and an operator's own contests in the RTTY Roundup's and EU VHF's messages. Driven through
//! `work_station`, the verb the cockpit's double-click calls.
//!
//! ⚠️ The user layer is process-global: each test installs under its own id and token.

use super::*;
use tempo_core::fd_rules::custom::{self, CustomDef, CustomField, CustomWindow};

/// 2026-11-14T00:00Z.
const NOW: u64 = 1_794_614_400;

fn install(id: &str, fields: &[&str]) {
    let d = CustomDef {
        format: custom::FORMAT.into(),
        version: custom::VERSION,
        id: id.into(),
        name: format!("Engine {id}"),
        short: String::new(),
        cabrillo_contest: id.to_ascii_uppercase().replace('_', "-"),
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
        ft_cq: None,
        ft_roundup: true,
        dupe: "band".into(),
        points: Default::default(),
    };
    let refused = tempo_core::fd_rules::install_custom(std::slice::from_ref(&d), NOW);
    assert!(refused.is_empty(), "{refused:?}");
}

/// One contest's contact with W9XYZ, a caller to the run's CQ.
struct Case {
    contest: &'static str,
    /// The operator's own contest's exchange, installed first; `None` for a shipped contest.
    custom: Option<&'static [&'static str]>,
    grid: &'static str,
    /// W9XYZ's lines, each folded into the run before it is clicked: the caller's opening call,
    /// and where the run answers that with something other than `R` and mine, the exchange that
    /// follows it.
    opening: &'static [&'static str],
    /// W9XYZ's report or exchange, unrogered: the line clicked, already heard by the run.
    exchange: &'static str,
    /// My answer to it: `R` and my report or exchange (Tx3).
    roger: &'static str,
    /// W9XYZ's `R` and report or exchange, which the run waiting for its RR73 passes by.
    rogered: &'static str,
    /// The contest log's row of the contact: the call and its received exchange.
    row: &'static str,
}

const CASES: &[Case] = &[
    // The standard messages: a caller that opens with its report is answered with R and mine.
    Case {
        contest: "txqp",
        custom: None,
        grid: MY_GRID,
        opening: &["K1ABC W9XYZ -07"],
        exchange: "K1ABC W9XYZ -07",
        roger: "W9XYZ K1ABC R-12",
        rogered: "K1ABC W9XYZ R-07",
        row: "W9XYZ RST=-07",
    },
    // ARRL Field Day: a caller's exchange is answered with R and mine.
    Case {
        contest: "arrlfd",
        custom: None,
        grid: MY_GRID,
        opening: &["K1ABC W9XYZ 1D WI"],
        exchange: "K1ABC W9XYZ 1D WI",
        roger: "W9XYZ K1ABC R 2B EMA",
        rogered: "K1ABC W9XYZ R 1D WI",
        row: "W9XYZ CLASS=1D,SECTION=WI",
    },
    // An ARRL VHF contest (NA VHF): a caller's grid is answered with R and mine.
    Case {
        contest: "arrlvhf_jan",
        custom: None,
        grid: MY_GRID,
        opening: &["K1ABC W9XYZ EN37"],
        exchange: "K1ABC W9XYZ EN37",
        roger: "W9XYZ K1ABC R FN42",
        rogered: "K1ABC W9XYZ R EN37",
        row: "W9XYZ GRID=EN37",
    },
    // An operator's own RST + serial contest, in the RTTY Roundup's messages.
    Case {
        contest: "custom_eng_click_ru",
        custom: Some(&["rst", "serial"]),
        grid: MY_GRID,
        opening: &["K1ABC W9XYZ 559 0013"],
        exchange: "K1ABC W9XYZ 559 0013",
        roger: "W9XYZ K1ABC R 549 0001",
        rogered: "K1ABC W9XYZ R 559 0013",
        row: "W9XYZ RST=559,NR=13",
    },
    // An operator's own RST + serial + six-character grid contest, in EU VHF's messages: a
    // caller's grid is answered with my exchange, and its exchange with R and mine.
    Case {
        contest: "custom_eng_click_eu",
        custom: Some(&["rst", "serial", "grid6"]),
        grid: "FN42ab",
        opening: &["K1ABC W9XYZ EN37", "<K1ABC> <W9XYZ> 570013 EN37AB"],
        exchange: "<K1ABC> <W9XYZ> 570013 EN37AB",
        roger: "<W9XYZ> <K1ABC> R 540001 FN42AB",
        rogered: "<K1ABC> <W9XYZ> R 570013 EN37AB",
        row: "W9XYZ RST=57,NR=13,GRID=EN37AB",
    },
];

/// The run on FT8 in `c`'s contest, its CQ keyed, W9XYZ's opening lines folded in, each over it
/// answered keyed; the next slot is returned. The last over keyed must be `c.roger`.
fn worked(c: &Case) -> (Engine, u64) {
    if let Some(fields) = c.custom {
        install(c.contest, fields);
    }
    let mut e = engine_for(c.contest, c.grid);
    e.set_tier(Tier::Ft8);
    e.start_running().expect("the run starts");
    e.set_tx_enabled(true);
    keyed(&mut e, 0).expect("the CQ");
    let mut slot = 2;
    let mut last = None;
    for line in c.opening {
        e.ingest_decodes_for_test(&[heard(line)], slot);
        last = keyed(&mut e, slot);
        slot += 2;
    }
    assert_eq!(
        last.as_deref(),
        Some(c.roger),
        "{}: the run's own answer",
        c.contest
    );
    (e, slot)
}

/// Double-click `line`, from W9XYZ, as the cockpit does.
fn click(e: &mut Engine, line: &str) {
    let r = e.work_station(DX, None, Some(line), Some(DX_SNR), Some(1500.0));
    assert_eq!(r, Ok(()), "{line}");
    assert!(
        matches!(e.mode, Mode::FieldDay { running: true, .. }),
        "{line}: still the contest's Running, {}",
        mode_line(e)
    );
}

/// The partner's report or exchange, clicked: `R` and mine again (Tx3), still in the contest, and
/// the contact, closed by its RR73, is logged once with the exchange it sent.
#[test]
fn a_click_on_the_partners_exchange_sends_r_and_mine() {
    for c in CASES {
        let (mut e, slot) = worked(c);
        click(&mut e, c.exchange);
        assert_eq!(
            keyed(&mut e, slot).as_deref(),
            Some(c.roger),
            "{}",
            c.contest
        );
        e.ingest_decodes_for_test(&[heard(&format!("{ME} {DX} RR73"))], slot + 2);
        assert_eq!(rows_of(&e), [c.row], "{}", c.contest);
        assert!(e.stored_log().is_empty(), "{}: not the Logbook", c.contest);
    }
}

/// The partner's `R` and report or exchange, which the run waiting for an RR73 passes by,
/// clicked: logged, and RR73 (Tx4), still in the contest.
#[test]
fn a_click_on_the_partners_rogered_exchange_logs_it_and_sends_rr73() {
    for c in CASES {
        let (mut e, slot) = worked(c);
        e.ingest_decodes_for_test(&[heard(c.rogered)], slot);
        assert_eq!(
            rows_of(&e),
            Vec::<String>::new(),
            "{}: the run passed it by",
            c.contest
        );
        click(&mut e, c.rogered);
        assert_eq!(rows_of(&e), [c.row], "{}", c.contest);
        let rr73 = format!("{DX} {ME} RR73");
        assert_eq!(
            keyed(&mut e, slot).as_deref(),
            Some(rr73.as_str()),
            "{}",
            c.contest
        );
    }
}

/// The partner's RR73, clicked after the run logged it and sent its 73: 73 again (Tx5, "even in
/// contest mode"), still in the contest, and the contact is not logged a second time.
#[test]
fn a_click_on_the_partners_rr73_sends_73_and_logs_nothing_twice() {
    for c in CASES {
        let (mut e, slot) = worked(c);
        let rr73 = format!("{ME} {DX} RR73");
        e.ingest_decodes_for_test(&[heard(&rr73)], slot);
        assert_eq!(rows_of(&e), [c.row], "{}", c.contest);
        let bye = format!("{DX} {ME} 73");
        assert_eq!(
            keyed(&mut e, slot).as_deref(),
            Some(bye.as_str()),
            "{}",
            c.contest
        );
        click(&mut e, &rr73);
        assert_eq!(
            keyed(&mut e, slot + 2).as_deref(),
            Some(bye.as_str()),
            "{}",
            c.contest
        );
        assert_eq!(rows_of(&e), [c.row], "{}: logged once", c.contest);
    }
}

/// The partner's 73, clicked: nothing changes — the over waiting, the mode, TX and the log are as
/// they were (WSJT-X returns before anything, 8979-8981).
#[test]
fn a_click_on_the_partners_73_changes_nothing() {
    for c in CASES {
        let (mut e, slot) = worked(c);
        let bye = format!("{ME} {DX} 73");
        e.ingest_decodes_for_test(&[heard(&bye)], slot);
        let (mode, next, tx, rows) = (
            mode_line(&e),
            e.contest_tx_now(),
            e.tx_enabled(),
            rows_of(&e),
        );
        click(&mut e, &bye);
        assert_eq!(mode_line(&e), mode, "{}", c.contest);
        assert_eq!(e.contest_tx_now(), next, "{}", c.contest);
        assert_eq!(e.tx_enabled(), tx, "{}", c.contest);
        assert_eq!(rows_of(&e), rows, "{}", c.contest);
    }
}

/// ⭐ The standard messages, the grid kept: a caller's grid, my report, its report back (the run
/// answers R and mine), and that report clicked: R and mine again, and the contact logged with
/// the grid the caller opened with. Starting the contact again from the clicked report would
/// have lost it.
#[test]
fn a_click_on_the_partners_report_keeps_the_grid_it_sent() {
    install("custom_eng_click_rstgrid", &["rst", "grid4"]);
    let mut e = engine_for("custom_eng_click_rstgrid", MY_GRID);
    e.set_tier(Tier::Ft8);
    e.start_running().expect("the run starts");
    e.set_tx_enabled(true);
    keyed(&mut e, 0).expect("the CQ");
    e.ingest_decodes_for_test(&[heard("K1ABC W9XYZ EN37")], 2);
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("W9XYZ K1ABC -12"));
    e.ingest_decodes_for_test(&[heard("K1ABC W9XYZ -07")], 4);
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("W9XYZ K1ABC R-12"));
    click(&mut e, "K1ABC W9XYZ -07");
    assert_eq!(keyed(&mut e, 6).as_deref(), Some("W9XYZ K1ABC R-12"));
    e.ingest_decodes_for_test(&[heard("K1ABC W9XYZ RR73")], 8);
    assert_eq!(rows_of(&e), ["W9XYZ RST=-07,GRID=EN37"]);
}

/// The standard messages: the partner's RR73 before the run has its report (my report sent, no
/// answer heard), which the run passes by, clicked: 73 (Tx5), still in the contest, and NOT
/// logged — the run logs a contact when it has the whole exchange.
#[test]
fn a_click_on_an_rr73_before_the_exchange_is_whole_sends_73_and_logs_nothing() {
    install("custom_eng_click_early", &["rst", "grid4"]);
    let mut e = engine_for("custom_eng_click_early", MY_GRID);
    e.set_tier(Tier::Ft8);
    e.start_running().expect("the run starts");
    e.set_tx_enabled(true);
    keyed(&mut e, 0).expect("the CQ");
    e.ingest_decodes_for_test(&[heard("K1ABC W9XYZ EN37")], 2);
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("W9XYZ K1ABC -12"));
    e.ingest_decodes_for_test(&[heard("K1ABC W9XYZ RR73")], 4);
    click(&mut e, "K1ABC W9XYZ RR73");
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("W9XYZ K1ABC 73"));
    assert_eq!(rows_of(&e), Vec::<String>::new(), "not logged");
}

/// ⭐ A logger's UDP Reply on a line the run ignores — the partner's 73, or the partner's line to
/// another station — leaves TX exactly as it was, off or on, with the over waiting and the log
/// untouched. WSJT-X 3.0.2 turns Enable Tx on for a Reply only through `processMessage`'s
/// `auto_tx_mode(true)` at its end (widgets/mainwindow.cpp 9450), which a line it ignores returns
/// before (8979-8981). A Reply the run acts on still turns TX on, as before.
#[test]
fn a_reply_on_a_line_the_run_ignores_leaves_tx_as_it_was() {
    let c = &CASES[0];
    let ignored = [format!("{ME} {DX} 73"), format!("N0AAA {DX} R-05")];
    for line in &ignored {
        for tx in [false, true] {
            let (mut e, slot) = worked(c);
            e.ingest_decodes_for_test(&[heard(line)], slot);
            e.set_tx_enabled(tx);
            let (mode, next, rows) = (mode_line(&e), e.contest_tx_now(), rows_of(&e));
            let r = e.answer_udp_reply(DX, line, DX_SNR, Some(1500.0));
            assert_eq!(r, Ok(()), "{line}");
            assert_eq!(e.tx_enabled(), tx, "{line}: TX as it was ({tx})");
            assert_eq!(mode_line(&e), mode, "{line}");
            assert_eq!(e.contest_tx_now(), next, "{line}: the same over waits");
            assert_eq!(rows_of(&e), rows, "{line}");
        }
    }
    // A Reply the run acts on (the partner's report again) turns TX on from off, as before.
    let (mut e, _) = worked(c);
    e.set_tx_enabled(false);
    e.answer_udp_reply(DX, c.exchange, DX_SNR, Some(1500.0))
        .expect("the Reply is taken");
    assert!(e.tx_enabled(), "a Reply that acts still arms");
    assert_eq!(e.contest_tx_now().as_deref(), Some(c.roger));
}

/// A contact the run closes with its own RR73: the caller opens with its grid, the run sends its
/// exchange, the caller rogers it.
struct Closed {
    contest: &'static str,
    custom: Option<&'static [&'static str]>,
    grid: &'static str,
    opening: &'static str,
    /// The run's exchange, its answer to the opening.
    mine: &'static str,
    /// The caller's `R` and exchange, which the run answers with RR73 and logs.
    rogered: &'static str,
    row: &'static str,
}

const CLOSED: &[Closed] = &[
    Closed {
        contest: "arrlfd",
        custom: None,
        grid: MY_GRID,
        opening: "K1ABC W9XYZ EN37",
        mine: "W9XYZ K1ABC 2B EMA",
        rogered: "K1ABC W9XYZ R 1D WI",
        row: "W9XYZ CLASS=1D,SECTION=WI",
    },
    Closed {
        contest: "custom_eng_again_ru",
        custom: Some(&["rst", "serial"]),
        grid: MY_GRID,
        opening: "K1ABC W9XYZ EN37",
        mine: "W9XYZ K1ABC 549 0001",
        rogered: "K1ABC W9XYZ R 559 0013",
        row: "W9XYZ RST=559,NR=13",
    },
    Closed {
        contest: "custom_eng_again_eu",
        custom: Some(&["rst", "serial", "grid6"]),
        grid: "FN42ab",
        opening: "K1ABC W9XYZ EN37",
        mine: "<W9XYZ> <K1ABC> 540001 FN42AB",
        rogered: "<K1ABC> <W9XYZ> R 570013 EN37AB",
        row: "W9XYZ RST=57,NR=13,GRID=EN37AB",
    },
];

/// The run in `c`'s contest, its contact with W9XYZ logged and its RR73 keyed, then W9XYZ's
/// rogered exchange heard AGAIN (it missed the RR73) in the next fold, the first after our TX slot,
/// and the radio loop's deferred TX off taken: the run is calling its CQ again with TX off. The
/// next slot is returned.
fn closed_and_repeated(c: &Closed) -> (Engine, u64) {
    if let Some(fields) = c.custom {
        install(c.contest, fields);
    }
    let mut e = engine_for(c.contest, c.grid);
    e.set_tier(Tier::Ft8);
    e.start_running().expect("the run starts");
    e.set_tx_enabled(true);
    keyed(&mut e, 0).expect("the CQ");
    e.ingest_decodes_for_test(&[heard(c.opening)], 2);
    assert_eq!(keyed(&mut e, 2).as_deref(), Some(c.mine), "{}", c.contest);
    e.ingest_decodes_for_test(&[heard(c.rogered)], 4);
    let rr73 = format!("{DX} {ME} RR73");
    assert_eq!(
        keyed(&mut e, 4).as_deref(),
        Some(rr73.as_str()),
        "{}",
        c.contest
    );
    assert_eq!(rows_of(&e), [c.row], "{}", c.contest);
    // No decode folds during our own TX slot: the next is W9XYZ's period, its repeat.
    e.ingest_decodes_for_test(&[heard(c.rogered)], 6);
    if e.take_pending_tx_disable() {
        e.set_tx_enabled(false);
    }
    assert_eq!(rows_of(&e), [c.row], "{}: the repeat in Done", c.contest);
    assert!(!e.tx_enabled(), "{}: the run stopped", c.contest);
    (e, 6)
}

/// ⭐ **The partner's rogered exchange repeated after the run logged it and moved on, double-clicked:
/// RR73 again, nothing logged twice, still in the contest.** WSJT-X 3.0.2 answers that line with
/// Tx4 (`if(w2=="R") { setTxMsg(4); …` in EU VHF and the RTTY Roundup, widgets/mainwindow.cpp
/// 9144 and 9153; `if(t0=="R") { setTxMsg(4); …` in Field Day, 9162), and logs only on the FIRST
/// 73 it sends: `m_sentFirst73 = is_73 && !message_is_73 (m_lastMessageType, …)` (8105-8107), and
/// its last over was that RR73.
#[test]
fn a_click_on_the_partners_repeated_rogered_exchange_after_the_run_moved_on_logs_nothing_twice() {
    for c in CLOSED {
        let (mut e, slot) = closed_and_repeated(c);
        click(&mut e, c.rogered);
        let rr73 = format!("{DX} {ME} RR73");
        assert_eq!(rows_of(&e), [c.row], "{}: logged once", c.contest);
        assert_eq!(
            keyed(&mut e, slot).as_deref(),
            Some(rr73.as_str()),
            "{}: RR73 again",
            c.contest
        );
        assert_eq!(rows_of(&e), [c.row], "{}: logged once", c.contest);
    }
}

/// ⭐ The same repeat heard by the run AFTER the operator calls CQ again (Enable TX) but before
/// that CQ has gone out: RR73 again, nothing logged twice. WSJT-X's last over is still that RR73,
/// so its next RR73 is no first 73 (8105-8107) and logs nothing.
#[test]
fn the_partners_repeated_rogered_exchange_heard_before_the_next_cq_logs_nothing_twice() {
    for c in CLOSED {
        let (mut e, slot) = closed_and_repeated(c);
        e.set_tx_enabled(true);
        e.ingest_decodes_for_test(&[heard(c.rogered)], slot + 2);
        assert_eq!(rows_of(&e), [c.row], "{}: logged once", c.contest);
        let rr73 = format!("{DX} {ME} RR73");
        assert_eq!(
            keyed(&mut e, slot + 2).as_deref(),
            Some(rr73.as_str()),
            "{}: RR73 again",
            c.contest
        );
        assert_eq!(rows_of(&e), [c.row], "{}: logged once", c.contest);
    }
}

/// ⭐ **A band change forgets the contact just logged and closed** (operator decision,
/// 2026-12-06): the run's RR73 to W9XYZ keyed on 20 m, the band changed to 40 m, TX on again, and
/// W9XYZ's rogered exchange heard there is no repeat of the contact closed on 20 m: it is never
/// answered with that close again, logging nothing on 40 m. Whatever the run makes of it is a
/// contact of the new band. A Nexus choice that differs from WSJT-X, which would send the old
/// close again; Nexus forgets it because the old band's contact is over.
#[test]
fn after_a_band_change_the_old_partners_repeat_is_not_the_closed_contact() {
    for c in CLOSED {
        if let Some(fields) = c.custom {
            install(c.contest, fields);
        }
        let mut e = engine_for(c.contest, c.grid);
        e.set_frequency(14.074, "20m", "USB");
        e.set_tier(Tier::Ft8);
        e.start_running().expect("the run starts");
        e.set_tx_enabled(true);
        keyed(&mut e, 0).expect("the CQ");
        e.ingest_decodes_for_test(&[heard(c.opening)], 2);
        assert_eq!(keyed(&mut e, 2).as_deref(), Some(c.mine), "{}", c.contest);
        e.ingest_decodes_for_test(&[heard(c.rogered)], 4);
        let rr73 = format!("{DX} {ME} RR73");
        assert_eq!(
            keyed(&mut e, 4).as_deref(),
            Some(rr73.as_str()),
            "{}",
            c.contest
        );
        assert_eq!(rows_of(&e), [c.row], "{}", c.contest);
        e.set_frequency(7.074, "40m", "USB");
        e.set_tx_enabled(true);
        e.ingest_decodes_for_test(&[heard(c.rogered)], 6);
        let next = keyed(&mut e, 6);
        assert!(
            next.as_deref() != Some(rr73.as_str()) || rows_of(&e).len() == 2,
            "{}: the 20 m close sent again on 40 m, unlogged: {next:?}, {:?}",
            c.contest,
            rows_of(&e)
        );
    }
}

/// Double-click `line`, from W9XYZ, as the cockpit does, from the contest's S&P: the click is taken
/// and the station is still in the contest's S&P.
fn sp_click(e: &mut Engine, line: &str) {
    let r = e.work_station(DX, None, Some(line), Some(DX_SNR), Some(1500.0));
    assert_eq!(r, Ok(()), "{line}");
    assert!(
        matches!(e.mode, Mode::FieldDay { running: false, .. }),
        "{line}: still the contest's S&P, {}",
        mode_line(e)
    );
}

/// ⭐ **From the contest's S&P, a double-click on the runner's line moves the contact on in the
/// contest, as WSJT-X's double-click on its QSO partner's line does, and never leaves it.** WSJT-X
/// 3.0.2 has no separate S&P path: the double-click runs `processMessage` on the line whichever
/// station called CQ, and the runner's rogered exchange to me gets Tx4 (`if(w2=="R") {
/// setTxMsg(4); …` in the RTTY Roundup, widgets/mainwindow.cpp 9153; `if(t0=="R") { setTxMsg(4);
/// …` in Field Day, 9162), in its contest activity. Here: answered the runner's CQ, its rogered
/// exchange heard (RR73 queued, logged), that line double-clicked: RR73, logged once, still S&P;
/// RR73 keyed and the station back to listening, the runner repeats it (it missed the RR73) and it
/// is double-clicked: RR73 again, nothing logged twice, still S&P; its 73 double-clicked: nothing.
/// It used to leave the contest for an ordinary QSO.
#[test]
fn a_click_on_the_runners_line_from_sp_stays_in_the_contest() {
    install("custom_eng_sp_click_ru", &["rst", "serial"]);
    // (contest, the runner's CQ, my answer, its rogered exchange, the row)
    let cases = [
        (
            "arrlfd",
            "CQ FD W9XYZ EN37",
            "W9XYZ K1ABC 2B EMA",
            "K1ABC W9XYZ R 1D WI",
            "W9XYZ CLASS=1D,SECTION=WI",
        ),
        (
            "custom_eng_sp_click_ru",
            "CQ W9XYZ EN37",
            "W9XYZ K1ABC 549 0001",
            "K1ABC W9XYZ R 559 0013",
            "W9XYZ RST=559,NR=13",
        ),
    ];
    for (contest, cq, mine, rogered, row) in cases {
        let mut e = engine_for(contest, MY_GRID);
        e.set_tier(Tier::Ft8);
        e.set_mode("fieldday-sp").expect("S&P starts");
        e.set_tx_enabled(true);
        super::click(&mut e, cq, 2);
        assert_eq!(keyed(&mut e, 2).as_deref(), Some(mine), "{contest}");
        e.ingest_decodes_for_test(&[heard(rogered)], 4);
        assert_eq!(rows_of(&e), [row], "{contest}: logged");
        let rr73 = format!("{DX} {ME} RR73");
        sp_click(&mut e, rogered);
        assert_eq!(
            keyed(&mut e, 4).as_deref(),
            Some(rr73.as_str()),
            "{contest}"
        );
        assert_eq!(rows_of(&e), [row], "{contest}: logged once");
        // "Disable Tx after sending 73" (on by default) after the RR73 of a contact picked from S&P.
        assert!(e.take_pending_tx_disable(), "{contest}: TX off after it");
        e.set_tx_enabled(true);
        // No fold in our TX slot: the next is the runner's period, which repeats the line.
        e.ingest_decodes_for_test(&[heard(rogered)], 6);
        assert!(listening(&e), "{contest}: S&P listens again");
        sp_click(&mut e, rogered);
        assert_eq!(
            keyed(&mut e, 6).as_deref(),
            Some(rr73.as_str()),
            "{contest}: RR73 again"
        );
        assert_eq!(rows_of(&e), [row], "{contest}: logged once");
        // As after the first: WSJT-X turns TX off after every 73 or RR73 it sends with
        // auto-sequencing on (`if(is_73 and (m_config.disable_TX_on_73() or b))`, 8127-8135).
        assert!(
            e.take_pending_tx_disable(),
            "{contest}: TX off after it again"
        );
        let bye = format!("{ME} {DX} 73");
        e.ingest_decodes_for_test(&[heard(&bye)], 8);
        let next = e.contest_tx_now();
        sp_click(&mut e, &bye);
        assert_eq!(
            e.contest_tx_now(),
            next,
            "{contest}: its 73 changes nothing"
        );
        assert_eq!(rows_of(&e), [row], "{contest}");
    }
}
