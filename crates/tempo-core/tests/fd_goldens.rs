//! §8(a): ARRL FD and Winter FD keep working, byte for byte, through the contest
//! refactor. These bytes were captured from HEAD by `examples/capture_fd_goldens.rs`
//! BEFORE batch 0 moved anything; every batch re-runs this test unchanged.
//!
//! If one of these goes red, the batch that reddened it changed shipped Field Day
//! behaviour. Re-capturing the golden is never the fix.
//!
//! ⚠️ **One deliberate movement, batch 6, and it is the whole of it.** Line 4 of each
//! of the three `.cbr` files changed from
//!
//! ```text
//! CATEGORY-OPERATOR: MULTI-OP
//! ```
//!
//! to `CATEGORY-OPERATOR: SINGLE-OP`, because that line was a string literal in
//! `FieldDayLog::cabrillo` and `MULTI-OP` is a CLAIM — that more than one operator was
//! at the station. Every solo Field Day entry Nexus has ever exported submitted a false
//! one. The header now reads `ContestSession::entry_category`, whose default is
//! `SINGLE-OP`; a club host's merged export sets `MULTI-OP` explicitly
//! (`fdevent::ClubHost::unique_log`), which is why the 1.x club-Cabrillo fixture in
//! `fdevent.rs` did NOT move. Nothing else moved: not one QSO line, not one other
//! header, and none of the three `.adi` files.
//!
//! ⚠️ **A second deliberate movement, the Cabrillo-token correction.** Line 2 of
//! `arrlfd.cbr` alone changed from
//!
//! ```text
//! CONTEST: ARRL-FIELD-DAY
//! ```
//!
//! to `CONTEST: ARRL-FD` — 535 bytes to 528. `ARRL-FIELD-DAY` is an ADIF
//! `CONTEST_ID` enumeration value, not a Cabrillo one: the Cabrillo V3 header
//! specification defines no contest names of its own and points at the WA7BNM
//! "Master List of Cabrillo Names", which calls ARRL Field Day `ARRL-FD` (id 57).
//! `FieldDayLog::cabrillo` now translates between the two registries through
//! `contest::cabrillo::cabrillo_contest_token`, at the last step before the header.
//! **Nothing else moved, and that is the point of doing it there**: not one QSO
//! line, not one other header, and — because the ADIF export reads the id directly
//! and must keep doing so — not one byte of any `.adi` file. `wfd.cbr` and
//! `wfd-classes.cbr` did not move either: `WFD` is the same string in both
//! registries, and is the one token of the six that its sponsor actually publishes.
//!
//! ⚠️ **A third deliberate movement, Winter Field Day's 2027 rules.** Line 7 of
//! `wfd.cbr` and `wfd-classes.cbr` changed from `X-NEXUS-RULES-YEAR: 2026` to `2027`,
//! because the bundled WFD ruleset is now the sponsor's 2027 one and that header says
//! which rules data scored the entry. `arrlfd.cbr` did not move, and neither did any
//! `.adi` file: ADIF carries no rules year. One pinned number moved with it: WFD's bonus in
//! `both_events_score_exactly_what_head_scored`, from 150 to 0. The two bonuses that test
//! claims are ARRL Field Day's, and Winter Field Day no longer carries a copy of ARRL's
//! menu; its objectives multiply instead (2027 rules, p.7). With the objectives modelled,
//! both WFD files also gained line 6, `CLAIMED-SCORE: 11` and `CLAIMED-SCORE: 6`: the sponsor
//! asks for *"your calculated total score including multipliers"* (p.10), and with no
//! objective ticked that is the QSO points × 1. And both gained `X-EXCHANGE:` before
//! `X-NEXUS-RULES-YEAR`, the class the entry sends (p.10's `X-EXCHANGE: 3O`): `3A` in
//! `wfd.cbr`, whose frozen fixture sends an ARRL class, and `2O` in `wfd-classes.cbr`.
//! Neither declares a power, so neither carries CATEGORY-POWER.
//!
//! ⚠️ **A fourth deliberate movement: a contact in a mode the contest bans scores
//! nothing.** Winter Field Day allows *"All modes, except WSJT modes"*, and each WFD
//! fixture holds one FT8 contact (JA1ABC in `wfd.cbr`, N7OUT in `wfd-classes.cbr`), so
//! line 6 of each changed from `CLAIMED-SCORE: 11` to `9` and from `6` to `4`: the
//! contact's 2 points. Its QSO line did not move, nor did any `.adi` file, nor
//! `arrlfd.cbr` (ARRL Field Day allows FT8). One pinned number moved with them: WFD's QSO
//! points in `both_events_score_exactly_what_head_scored`, from 11 to 9.
//!
//! ⚠️ **A fifth deliberate movement: the space after Winter Field Day's `END-OF-LOG:`.** The
//! sponsor asks for it by name ("add a space after the colon", 2027 rules, p.10), so the last
//! line of `wfd.cbr` and `wfd-classes.cbr` gained one byte. `arrlfd.cbr` did not move, nor did
//! any `.adi` file.
// The fixture builder lives in the capture arm so the bytes and the builder can never
// drift apart. `main` — the capture arm's own entry point — is dead here by
// construction, and re-exporting it would be worse than allowing it.
#[allow(dead_code)]
#[path = "../examples/capture_fd_goldens.rs"]
mod capture;

use tempo_core::fd_rules::{ruleset, CURRENT_RULES_YEAR};
use tempo_core::fieldday::FdEvent;

const ARRLFD_CBR: &str = include_str!("fixtures/fd-goldens/arrlfd.cbr");
const ARRLFD_ADI: &str = include_str!("fixtures/fd-goldens/arrlfd.adi");
const WFD_CBR: &str = include_str!("fixtures/fd-goldens/wfd.cbr");
const WFD_ADI: &str = include_str!("fixtures/fd-goldens/wfd.adi");
const WFD_CLASSES_CBR: &str = include_str!("fixtures/fd-goldens/wfd-classes.cbr");
const WFD_CLASSES_ADI: &str = include_str!("fixtures/fd-goldens/wfd-classes.adi");

#[test]
fn arrl_field_day_cabrillo_and_adif_are_byte_identical() {
    let log = capture::golden_log(FdEvent::ArrlFd);
    assert_eq!(
        log.cabrillo(14_074)
            .expect("a single-mode event exports one entry"),
        ARRLFD_CBR,
        "ARRL FD Cabrillo moved"
    );
    assert_eq!(log.adif(), ARRLFD_ADI, "ARRL FD ADIF moved");
}

/// ⭐ **The two registries must not CROSS.** `contest::cabrillo`'s six-token test stops
/// them DRIFTING apart; this stops them being UNIFIED, which is the opposite failure and
/// the more likely one.
///
/// `ARRL-FD` is a Cabrillo name and is NOT in ADIF's `Contest_ID` enumeration. A later
/// refactor that "tidies away" the two ids into one — by pointing the ADIF export at
/// `cabrillo_contest_token`, which is the obvious way anyone would do it — writes a token
/// no importer can resolve into every logbook that reads a Nexus ADIF, and **nothing in
/// the app looks wrong**: the header is still right, the export still succeeds, and the
/// Cabrillo goldens still pass. It surfaces when somebody else's software chokes.
///
/// So both exports are taken from ONE log in one breath, and each is asserted to carry
/// its own registry's value **and not the other's** — the two strings visibly different
/// in the same test.
#[test]
fn the_cabrillo_token_never_reaches_the_adif_contest_id() {
    let log = capture::golden_log(FdEvent::ArrlFd);
    let cbr = log
        .cabrillo(14_074)
        .expect("a single-mode event exports one entry");
    let adi = log.adif();

    // Cabrillo carries the master-list name, and only that.
    assert!(
        cbr.contains("CONTEST: ARRL-FD\n"),
        "the Cabrillo header must carry the master-list name: {cbr}"
    );
    assert!(
        !cbr.contains("ARRL-FIELD-DAY"),
        "the ADIF id must not appear anywhere in a Cabrillo entry: {cbr}"
    );

    // ADIF carries the enumeration value, on every row, and only that.
    assert_eq!(
        adi.matches("<CONTEST_ID:14>ARRL-FIELD-DAY").count(),
        7,
        "every one of the seven rows must carry the ADIF enumeration value: {adi}"
    );
    assert!(
        !adi.contains("ARRL-FD"),
        "the Cabrillo token must never reach CONTEST_ID: {adi}"
    );
}

#[test]
fn winter_field_day_cabrillo_and_adif_are_byte_identical() {
    let log = capture::golden_log(FdEvent::WinterFd);
    assert_eq!(
        log.cabrillo(14_074)
            .expect("a single-mode event exports one entry"),
        WFD_CBR,
        "Winter FD Cabrillo moved"
    );
    assert_eq!(log.adif(), WFD_ADI, "Winter FD ADIF moved");
}

/// The Winter class path, which `wfd.cbr`/`wfd.adi` cannot cover: every row in the
/// §8(a) fixture carries an ARRL class (`2A`/`4A`/`1D`/`3A`/`1E`) for BOTH events, so
/// those two files hold no legal Winter class and could not have moved when the
/// `ABCDEF`-for-WFD bug was fixed on 2026-09-07. This log is legal Winter Field Day on
/// both sides — `2O` sent, all four sponsor classes received — and its bytes are what
/// a regression in the class path would move.
#[test]
fn the_winter_class_log_exports_byte_identically() {
    let log = capture::wfd_class_log();
    assert_eq!(
        log.cabrillo(3_570)
            .expect("a single-mode event exports one entry"),
        WFD_CLASSES_CBR,
        "WFD class Cabrillo moved"
    );
    assert_eq!(log.adif(), WFD_CLASSES_ADI, "WFD class ADIF moved");
}

/// …and the classes in it are really there. A golden whose class column had been
/// blanked or normalised would still be byte-identical to a golden captured from the
/// same broken code, so the letters are asserted against the file directly.
#[test]
fn the_winter_class_goldens_carry_all_four_sponsor_classes() {
    for (cls, sect) in [("1H", "MO"), ("3I", "OH"), ("2O", "AZ"), ("1M", "ONS")] {
        assert!(
            WFD_CLASSES_CBR.contains(&format!(" {cls} {sect}")),
            "Cabrillo golden is missing the {cls} row"
        );
        assert!(
            WFD_CLASSES_ADI.contains(&format!("<CLASS:2>{cls} ")),
            "ADIF golden is missing the {cls} row"
        );
    }
    // The sent side is a legal Winter class too, which the §8(a) fixture's frozen
    // `3A` header cannot be.
    assert!(
        WFD_CLASSES_CBR.contains("W9XYZ 2O WI"),
        "sent class is not Winter-legal"
    );
}

#[test]
fn both_events_score_exactly_what_head_scored() {
    // The six numbers below are what `examples/capture_fd_goldens.rs` PRINTED at
    // 82eb3112, pinned as literals on purpose: a golden a later batch can regenerate
    // is not a golden. Hand-checked against the fixture: 2 CW rows x 2 pts + 3 phone
    // rows x 1 pt + 2 digital rows x 2 pts = 11 QSO points. ARRL FD multiplies by the
    // legal 5x power tier (55); WFD's Objectives model applies no on-air power
    // multiplier, so powered == qso. Bonus = w1aw-bulletin + web-submission, which are
    // ARRL Field Day's bonuses: Winter Field Day has carried no copy of that menu since
    // its 2027 rules, so they are worth nothing there (a deliberate movement). And WFD
    // allows no WSJT mode, so JA1ABC's FT8 contact is worth nothing there either: 11 - 2
    // (the other deliberate movement here).
    for (event, want_qso, want_powered, want_bonus) in [
        (FdEvent::ArrlFd, 11u32, 55u32, 150u32),
        (FdEvent::WinterFd, 9u32, 9u32, 0u32),
    ] {
        let log = capture::golden_log(event);
        let rs = ruleset(event, CURRENT_RULES_YEAR);
        let (qso, powered) = rs.scoring.qso_and_powered(log.score_rows(), 5);
        let bonus = rs.bonus_points(&["w1aw-bulletin".to_string(), "web-submission".to_string()]);
        assert_eq!(
            (qso, powered, bonus),
            (want_qso, want_powered, want_bonus),
            "{event:?}"
        );
    }
}

/// POSITIVE CONTROL — a byte comparison that cannot fail is not evidence. Dropping the
/// last fixture row MUST change all six artifacts; if it does not, the assertions above
/// are passing vacuously (wrong fixture, empty file, a golden of the empty string).
#[test]
fn the_goldens_discriminate() {
    for (event, cbr, adi) in [
        (FdEvent::ArrlFd, ARRLFD_CBR, ARRLFD_ADI),
        (FdEvent::WinterFd, WFD_CBR, WFD_ADI),
    ] {
        let short = capture::golden_log_n(event, 6);
        assert_ne!(
            short
                .cabrillo(14_074)
                .expect("a single-mode event exports one entry"),
            cbr,
            "{event:?}: Cabrillo golden is vacuous"
        );
        assert_ne!(short.adif(), adi, "{event:?}: ADIF golden is vacuous");
        assert!(
            !cbr.is_empty() && !adi.is_empty(),
            "{event:?}: empty golden file"
        );
    }
    let short = capture::wfd_class_log_n(capture::wfd_class_row_count() - 1);
    assert_ne!(
        short
            .cabrillo(3_570)
            .expect("a single-mode event exports one entry"),
        WFD_CLASSES_CBR,
        "WFD class Cabrillo golden is vacuous"
    );
    assert_ne!(
        short.adif(),
        WFD_CLASSES_ADI,
        "WFD class ADIF golden is vacuous"
    );
    assert!(
        !WFD_CLASSES_CBR.is_empty() && !WFD_CLASSES_ADI.is_empty(),
        "empty WFD class golden file"
    );
}

/// §8(b) — **a real operator's 1.x log still loads.**
///
/// `arrlfd.adi` is not a round-trip of this build's own output: it was written by the
/// SHIPPED exporter and checked in before batch 0 moved a line, so it carries `CLASS`
/// and `ARRL_SECT` and no `APP_NEXUS_EX`/`MYEX` at all. Restoring it exercises exactly
/// the two fallbacks §8(b) specifies — the standard columns for the received side, the
/// session's current sent exchange for the sent side — and both are exact for Field
/// Day, which is why the Cabrillo comes back byte for byte.
#[test]
fn a_1x_journal_restores_to_an_identical_cabrillo_and_score() {
    let head = capture::golden_log(FdEvent::ArrlFd);
    let mut restored = capture::empty_log(FdEvent::ArrlFd);
    restored.merge_adif(ARRLFD_ADI, 0);
    assert_eq!(
        restored.qso_count(),
        head.qso_count(),
        "a 1.x journal lost rows on restore"
    );
    assert_eq!(
        restored
            .cabrillo(14_074)
            .expect("a single-mode event exports one entry"),
        ARRLFD_CBR,
        "a restored 1.x log exports different bytes"
    );
    let rs = ruleset(FdEvent::ArrlFd, CURRENT_RULES_YEAR);
    assert_eq!(
        rs.scoring.qso_and_powered(restored.score_rows(), 5),
        rs.scoring.qso_and_powered(head.score_rows(), 5),
        "a restored 1.x log scores differently"
    );
}

/// POSITIVE CONTROL for the test above — a restore that silently dropped rows would
/// pass it only if the assertions could not tell. Strip one row's `CALL` (the one field
/// `restore_row` refuses on) and the count MUST come back one short and the bytes MUST
/// differ; if they do not, the green above is not evidence.
#[test]
fn the_1x_journal_restore_discriminates() {
    let damaged = ARRLFD_ADI.replacen("<CALL:5>K1ABC", "<CALL:0>", 1);
    assert_ne!(damaged, ARRLFD_ADI, "the fixture was not actually damaged");
    let mut restored = capture::empty_log(FdEvent::ArrlFd);
    restored.merge_adif(&damaged, 0);
    assert_eq!(
        restored.qso_count(),
        capture::golden_log(FdEvent::ArrlFd).qso_count() - 1,
        "a row with no callsign was restored anyway"
    );
    assert_ne!(
        restored
            .cabrillo(14_074)
            .expect("a single-mode event exports one entry"),
        ARRLFD_CBR,
        "the Cabrillo comparison cannot see a missing row"
    );
}

/// ⭐ **A Field Day log's ADIF carries NO private carrier**, and that is what keeps the
/// golden above byte-identical rather than a coincidence.
///
/// The writer emits `APP_NEXUS_EX`/`MYEX` exactly when the declared fallback would not
/// give the row back — for Field Day it always would, because class + section ARE the
/// received exchange and the sent exchange does not move. Asserted directly, because
/// "the golden did not move" and "no tag is written" are the same fact and a reader
/// should not have to infer one from the other. (The journal adds each row's sent side
/// whether it moved or not: the test after this one.)
#[test]
fn field_days_adif_carries_no_private_carrier() {
    for event in [FdEvent::ArrlFd, FdEvent::WinterFd] {
        let adi = capture::golden_log(event).adif();
        for tag in ["APP_NEXUS_EX", "APP_NEXUS_MYEX", "APP_NEXUS_ROLE"] {
            assert!(
                !adi.contains(tag),
                "{event:?}: {tag} is written for a row the standard columns already carry"
            );
        }
        // POSITIVE CONTROL: the matcher can see a tag that IS there.
        assert!(adi.contains("APP_NEXUS_QSEQ"), "{event:?}: no tag at all?");
    }
}

/// `golden` with each record's own row's sent exchange, `APP_NEXUS_MYEX`, before its
/// `APP_NEXUS_QSEQ`: what the journal writes for that log. Every other byte is the file's.
fn with_sent_side(golden: &str, log: &tempo_core::fieldday::FieldDayLog) -> String {
    let mut rows = log.qsos().iter();
    golden
        .split_inclusive('\n')
        .map(|line| match line.find("<APP_NEXUS_QSEQ:") {
            Some(at) => {
                let q = rows.next().expect("a row for every record");
                let sent = tempo_core::contest::carrier::encode(&q.tx);
                format!(
                    "{}<APP_NEXUS_MYEX:{}>{} {}",
                    &line[..at],
                    sent.len(),
                    sent,
                    &line[at..]
                )
            }
            None => line.to_string(),
        })
        .collect()
}

/// ⭐ **The journal is that ADIF with each row's sent exchange, and nothing else.** It writes
/// a row's `APP_NEXUS_MYEX` whether the exchange moved or not: the session a row is read back
/// into is built from Settings, and a class or section changed there put the new one on every
/// row journaled without it. Compared with the 1.x files, which are the ADIF exactly, so every
/// other byte of the journal is still theirs.
#[test]
fn the_journal_is_the_adif_with_each_rows_sent_exchange() {
    for (log, adi) in [
        (capture::golden_log(FdEvent::ArrlFd), ARRLFD_ADI),
        (capture::golden_log(FdEvent::WinterFd), WFD_ADI),
        (capture::wfd_class_log(), WFD_CLASSES_ADI),
    ] {
        let journal = log.journal_adif();
        assert_eq!(journal, with_sent_side(adi, &log));
        assert_eq!(
            journal.matches("<APP_NEXUS_MYEX:").count(),
            log.qsos().len(),
            "a sent side on every row"
        );
    }
    // The value itself, read off the golden's session (3A from WI) rather than the encoder.
    assert!(capture::golden_log(FdEvent::ArrlFd).journal_adif().contains(
        "<ARRL_SECT:3>EMA <APP_NEXUS_MYEX:32>CLASS::3A;SECTION:fd_sections:WI <APP_NEXUS_QSEQ:1>1 <EOR>"
    ));
}
