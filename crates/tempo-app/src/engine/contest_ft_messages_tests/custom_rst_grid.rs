//! ⭐ An operator's own FT contest whose exchange is an RST and a four-character grid — the
//! standard messages carry both — worked through the Operate cockpit's verbs: the contest's
//! Running taking a caller by itself, and the operator double-clicking a caller to pick it. Each
//! contact is in the contest log with the reports and the grids, on the dial it was worked on,
//! and reaches the Logbook at the Merge with its frequency and its reports.
//!
//! ⚠️ The user layer is process-global: each test installs under its own id and token.

use super::*;
use crate::logstore::tests::{open_fast, Dir};
use tempo_core::fd_rules::custom::{self, CustomDef, CustomField, CustomWindow};

/// 2026-11-14T00:00Z.
const NOW: u64 = 1_794_614_400;

/// A second caller, answering the same CQ in the same period.
const OTHER: &str = "N0AAA";
const OTHER_GRID: &str = "EM48";
const OTHER_SNR: i32 = -3;

fn install(id: &str, token: &str) {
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
        exchange: ["rst", "grid4"]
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

/// The contest's Running on FT8, calling CQ with TX on, on the 20 m FT8 dial a fresh install
/// sits on (14.074 MHz, the TX audio at 1500 Hz), with the Logbook's store open.
fn running(id: &str, d: &Dir) -> Engine {
    let mut e = engine_for(id, MY_GRID);
    e.attach_log_store(open_fast(d));
    e.set_fd_log_path(d.0.join("fieldday.adi"));
    e.set_tier(Tier::Ft8);
    e.set_tx_offset(1500.0);
    e.start_running().expect("the run starts");
    e.set_tx_enabled(true);
    assert_eq!(keyed(&mut e, 0).as_deref(), Some("CQ K1ABC FN42"));
    e
}

fn heard_at(text: &str, snr: i32, freq: f32) -> modes::Decode {
    let mut d = heard(text);
    d.snr = snr;
    d.freq = freq;
    d
}

fn contest_rows(e: &Engine) -> Vec<tempo_core::fieldday::LoggedQso> {
    match &e.mode {
        Mode::FieldDay { station, .. } => station.log.qsos().to_vec(),
        _ => panic!("the contest runs: {}", mode_line(e)),
    }
}

/// The contest's QSO lines in its Cabrillo file, the date and time cut out.
fn cabrillo_lines(e: &Engine) -> Vec<String> {
    e.export_log("cabrillo")
        .expect("exports")
        .lines()
        .filter(|l| l.starts_with("QSO:"))
        .map(|l| {
            let w: Vec<&str> = l.split_whitespace().collect();
            [&w[..3], &w[5..]].concat().join(" ")
        })
        .collect()
}

/// ⭐ **A caller the run takes by itself** (the tester's second case): the contest row holds both
/// reports, both grids and the dial it was worked on; the Cabrillo line carries the dial plus the
/// TX audio offset in whole kHz, as WSJT-X writes it, and the reports
/// (`QSO: 14075 DG … K1ABC -12 FN42 W9XYZ -07 EN37`), not the band edge with no reports; and the Logbook's copy after the Merge has its frequency (the dial plus the TX audio
/// offset, as the general log records an FT8 contact) and both reports.
#[test]
fn a_caller_the_run_takes_is_logged_with_its_frequency_and_reports_everywhere() {
    install("custom_eng_rstgrid_run", "ENG-RSTGRID-RUN");
    let d = Dir::new("rstgrid-run");
    let mut e = running("custom_eng_rstgrid_run", &d);
    e.ingest_decodes_for_test(
        &[heard_at(&format!("{ME} {DX} {DX_GRID}"), DX_SNR, 1500.0)],
        2,
    );
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("W9XYZ K1ABC -12"));
    e.ingest_decodes_for_test(
        &[heard_at(&format!("{ME} {DX} R{DX_RPT}"), DX_SNR, 1500.0)],
        4,
    );
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("W9XYZ K1ABC RR73"));

    let rows = contest_rows(&e);
    assert_eq!(rows.len(), 1, "{rows:#?}");
    assert_eq!(fields(&rows[0].rx), "RST=-07,GRID=EN37");
    assert_eq!(fields(&rows[0].tx), "RST=-12,GRID=FN42");
    assert_eq!(
        rows[0].freq_khz, 14_074,
        "the dial the contact was worked on"
    );
    assert_eq!(
        rows[0].on_air_hz, 14_075_500,
        "the dial plus the TX audio offset"
    );
    assert_eq!(
        cabrillo_lines(&e),
        ["QSO: 14075 DG K1ABC -12 FN42 W9XYZ -07 EN37"]
    );

    let r = e.fd_merge_to_general().expect("the contest runs");
    assert_eq!(r.added(), 1);
    let log = e.stored_log();
    assert_eq!(log.len(), 1);
    let q = &log[0];
    assert_eq!(q.call, DX);
    assert!(
        (q.freq_mhz - 14.0755).abs() < 1e-6,
        "the Logbook's copy has its frequency: {}",
        q.freq_mhz
    );
    assert_eq!(q.rst_sent.as_deref(), Some("-12"));
    assert_eq!(q.rst_rcvd.as_deref(), Some("-07"));
    assert_eq!(q.grid.as_deref(), Some(DX_GRID));
}

/// ⭐ **A double-click on a caller to the run's CQ works it in the contest** (the tester's first
/// case). Two stations answer the CQ in one period; the run takes the first it heard, and the
/// operator double-clicks the other. The run answers the one clicked, as it answers a caller it
/// takes by itself (`N0AAA K1ABC -03`), stays the contest's Running, and the contact goes to the
/// contest log with its exchange — not to the Logbook, from a QSO outside the contest, with none.
#[test]
fn a_double_click_on_a_caller_to_the_runs_cq_works_it_in_the_contest() {
    install("custom_eng_rstgrid_click", "ENG-RSTGRID-CLICK");
    let d = Dir::new("rstgrid-click");
    let mut e = running("custom_eng_rstgrid_click", &d);
    let theirs = format!("{ME} {OTHER} {OTHER_GRID}");
    e.ingest_decodes_for_test(
        &[
            heard_at(&format!("{ME} {DX} {DX_GRID}"), DX_SNR, 1500.0),
            heard_at(&theirs, OTHER_SNR, 1720.0),
        ],
        2,
    );
    let r = e.work_station(
        OTHER,
        Some(OTHER_GRID),
        Some(&theirs),
        Some(OTHER_SNR),
        Some(1720.0),
    );
    assert_eq!(r, Ok(()));
    assert!(
        matches!(e.mode, Mode::FieldDay { running: true, .. }),
        "still the contest's Running: {}",
        mode_line(&e)
    );
    assert_eq!(keyed(&mut e, 2).as_deref(), Some("N0AAA K1ABC -03"));
    e.ingest_decodes_for_test(
        &[heard_at(&format!("{ME} {OTHER} R-09"), OTHER_SNR, 1720.0)],
        4,
    );
    assert_eq!(keyed(&mut e, 4).as_deref(), Some("N0AAA K1ABC RR73"));

    let rows = contest_rows(&e);
    assert_eq!(rows.len(), 1, "{rows:#?}");
    assert_eq!(rows[0].call, OTHER);
    assert_eq!(fields(&rows[0].rx), "RST=-09,GRID=EM48");
    assert_eq!(fields(&rows[0].tx), "RST=-03,GRID=FN42");
    assert!(
        e.stored_log().is_empty(),
        "nothing went to the Logbook directly"
    );
}

/// A double-click on a line that is neither from the station being worked nor a caller's call
/// to this station (a station calling someone else) is worked outside the contest, as before: the
/// control that the hand-off takes only the run's own traffic.
#[test]
fn a_double_click_on_a_line_to_another_station_is_worked_as_before() {
    install("custom_eng_rstgrid_close", "ENG-RSTGRID-CLOSE");
    let d = Dir::new("rstgrid-close");
    let mut e = running("custom_eng_rstgrid_close", &d);
    let theirs = format!("W1AW {DX} {DX_GRID}");
    e.ingest_decodes_for_test(&[heard_at(&theirs, DX_SNR, 1500.0)], 2);
    let r = e.work_station(DX, None, Some(&theirs), Some(DX_SNR), Some(1500.0));
    assert_eq!(r, Ok(()));
    assert!(
        matches!(e.mode, Mode::Qso { .. }),
        "worked outside the contest, as before: {}",
        mode_line(&e)
    );
}
