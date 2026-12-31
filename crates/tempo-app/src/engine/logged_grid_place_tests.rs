//! An FT contact with no grid in the exchange, and none heard from the station, takes the grid
//! logged for it before only from a contact made from the same place (operator decision,
//! 2026-12-23): W1AW's FN31 is not where W1AW/KL7 is, nor KH6/K1ABC's BL11 where K1ABC is at home.
//! Logging only: what is sent, and when, never depends on what the log holds.

use super::tests::dec_snr;
use super::*;
use crate::test_util::StoredLog;
use tempo_core::logbook::{adif_record, counted_grid};

/// An FT8 station that logs by itself, with a state read from the grid alone (no licence file).
fn ft8() -> Engine {
    let mut e = Engine::new("KR4FQG", "EM85", 0);
    e.set_tier(Tier::Ft8);
    e.set_frequency(14.074, "20m", "USB");
    e.settings.auto_log = true;
    e.settings.prompt_to_log = false;
    e.set_state_resolver(|_, grid| match grid? {
        "FN31" => Some("CT".into()),
        "BL11" => Some("HI".into()),
        _ => None,
    });
    e
}

/// A contact made on an earlier day, on 40 m, a day after the one before it.
fn logged_before(e: &mut Engine, call: &str, grid: &str) {
    let logged = e.stored_log().len();
    let rec = tempo_core::logbook::parse_adif(&format!(
        "<CALL:{}>{call}<GRIDSQUARE:{}>{grid}<BAND:3>40m<MODE:3>FT8<QSO_DATE:8>2026120{}\
         <TIME_ON:6>130000<EOR>",
        call.len(),
        grid.len(),
        logged + 1
    ))
    .remove(0);
    e.log_qso(rec);
    assert_eq!(e.stored_log().len(), logged + 1, "premise: {call} logged");
}

/// Every over keyed: its slot, its text and its audio.
type Sent = Vec<(u64, String, Vec<Vec<f32>>)>;

/// Our CQ, answered by `dx` with a bare report, worked to our 73: what was keyed in each slot, and
/// the contact as logged.
fn work_a_gridless_caller(e: &mut Engine, dx: &str) -> (Sent, QsoRecord) {
    let before = e.stored_log().len();
    // A call with a stroke rides beside ours as a hash, as FT8 sends it.
    let on_air = if dx.contains('/') {
        format!("<{dx}>")
    } else {
        dx.to_string()
    };
    e.set_mode("qso-run").expect("the run starts");
    let mut sent = Sent::new();
    for slot in 100..108 {
        match slot {
            102 => e.ingest_decodes_for_test(&[dec_snr(&format!("KR4FQG {on_air} -15"), -9)], slot),
            104 => {
                e.ingest_decodes_for_test(&[dec_snr(&format!("KR4FQG {on_air} RR73"), -9)], slot)
            }
            106 => e.ingest_decodes_for_test(&[], slot),
            _ => {}
        }
        let text = e.snapshot().qso.and_then(|q| q.tx_now).unwrap_or_default();
        let audio = e.poll_tx(slot);
        if !audio.is_empty() {
            sent.push((slot, text, audio));
        }
    }
    let log = e.stored_log();
    assert_eq!(log.len(), before + 1, "premise: {dx} logged by itself");
    let rec = QsoRecord::clone(&log[before]);
    assert_eq!(rec.call, dx, "premise");
    (sent, rec)
}

/// The contacts logged before (oldest first, each a call and its grid), the call worked now, and
/// the grid it is logged with.
type Case = (
    &'static [(&'static str, &'static str)],
    &'static str,
    Option<&'static str>,
);
const CASES: [Case; 20] = [
    // Signed from somewhere else: not where home is, and back home not where it was.
    (&[("W1AW", "FN31")], "W1AW/KL7", None),
    (&[("W1AW", "FN31")], "KL7/W1AW", None),
    (&[("W1AW/P", "FN31")], "W1AW/KL7", None),
    (&[("W1AW", "FN31")], "W1AW/W4", None),
    (&[("W1AW", "FN31")], "W1AW/5AR", None),
    (&[("K1ABC", "FN31")], "K1ABC/MM", None),
    (&[("DL1ABC", "JO62")], "IN3/DL1ABC", None),
    (&[("KH6/K1ABC", "BL11")], "K1ABC", None),
    (&[("KH6/K1ABC", "BL11")], "K1ABC/P", None),
    (&[("KH6/K1ABC", "BL11")], "KL7/K1ABC", None),
    // Any other ending is another place too, a lighthouse's or an alternate station's.
    (&[("K1ABC", "FN31")], "K1ABC/A", None),
    (&[("K1ABC", "FN31")], "K1ABC/LH", None),
    // Two stations that sign the same area and state are two stations.
    (&[("N1MM/5AR", "EM34")], "W1AW/5AR", None),
    // The same call, or at home both times.
    (&[("KH6/K1ABC", "BL11")], "KH6/K1ABC", Some("BL11")),
    (&[("K1ABC", "FN31")], "K1ABC", Some("FN31")),
    (&[("K1ABC", "FN31")], "K1ABC/P", Some("FN31")),
    (&[("K1ABC/QRP", "FN31")], "K1ABC/4", Some("FN31")),
    // The newest contact made from the same place is the one that says.
    (
        &[("K1ABC", "FN31"), ("KH6/K1ABC", "BL11")],
        "K1ABC",
        Some("FN31"),
    ),
    (
        &[("KH6/K1ABC", "BL11"), ("K1ABC", "FN31")],
        "KH6/K1ABC",
        Some("BL11"),
    ),
    (
        &[("K1ABC", "FN42"), ("K1ABC", "FN31")],
        "K1ABC",
        Some("FN31"),
    ),
];

#[test]
fn a_logged_grid_is_reused_only_from_a_contact_made_from_the_same_place() {
    let mut wrong = Vec::new();
    for (before, dx, grid) in CASES {
        let mut e = ft8();
        for (call, grid) in before {
            logged_before(&mut e, call, grid);
        }
        // What the Needed board scores, the rotator and Best times point at, and the logging
        // programs' Status carries, before and while the station is worked.
        let credited = e.credited_grid(dx);
        let pointed = e.station_grids(dx).logged;
        let (_, rec) = work_a_gridless_caller(&mut e, dx);
        let state = match grid {
            Some("FN31") => Some("CT"),
            Some("BL11") => Some("HI"),
            _ => None,
        };
        let sent = adif_record(&rec);
        if [&credited, &pointed, &rec.grid]
            .iter()
            .any(|g| g.as_deref() != grid)
            || rec.state.as_deref() != state
            || counted_grid(&rec) != grid
            || sent.contains("<GRIDSQUARE:") != grid.is_some()
        {
            wrong.push(format!(
                "{dx} after {before:?}: logged {:?} {:?}, credited {credited:?}, pointed \
                 {pointed:?}",
                rec.grid, rec.state
            ));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// While the contact runs, the DX Grid box and the Status the logging programs get say what the
/// log will.
#[test]
fn the_dx_grid_box_and_the_status_say_what_the_log_will() {
    for (home, dx, grid) in [
        ("K1ABC", "KH6/K1ABC", None),
        ("KH6/K1ABC", "KH6/K1ABC", Some("BL11")),
    ] {
        let mut e = ft8();
        logged_before(&mut e, home, "BL11");
        e.call_station(dx);
        let qso = e.snapshot().qso.expect("a contact in progress");
        assert_eq!(qso.dxcall.as_deref(), Some(dx));
        assert_eq!(qso.dxgrid.as_deref(), grid, "{dx} after {home}");
        assert_eq!(e.wsjtx_tx_status().dx_grid, grid.unwrap_or_default());
    }
}

/// A grid heard from the station itself wins over every logged one, as it always has.
#[test]
fn a_grid_heard_on_the_air_wins_over_the_log() {
    for before in ["K1ABC", "KH6/K1ABC"] {
        let mut e = ft8();
        logged_before(&mut e, before, "FN31");
        e.ingest_decodes_for_test(&[dec_snr("CQ K1ABC EM48", -12)], 1);
        let (_, rec) = work_a_gridless_caller(&mut e, "K1ABC");
        assert_eq!(rec.grid.as_deref(), Some("EM48"), "after {before}");
        // Heard from home, it says nothing of where the same station is in Hawaii.
        assert_ne!(e.credited_grid("KH6/K1ABC").as_deref(), Some("EM48"));
    }
}

/// What FT8 sends, and in which slots, is the same whatever the log holds for the station: the
/// same overs, sample for sample, with no contact logged, one from home, and one from the same
/// place.
#[test]
fn what_is_sent_never_depends_on_the_logged_grid() {
    for dx in ["K1ABC", "KH6/K1ABC"] {
        let sent = |before: Option<&str>| {
            let mut e = ft8();
            if let Some(call) = before {
                logged_before(&mut e, call, "FN31");
            }
            work_a_gridless_caller(&mut e, dx).0
        };
        let none = sent(None);
        assert!(none.len() >= 3, "premise: at least CQ, roger and 73");
        for before in ["K1ABC", "KH6/K1ABC"] {
            assert!(sent(Some(before)) == none, "{dx} after {before}");
        }
    }
}
