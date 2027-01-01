//! Which rows of a `log.adi` another program wrote come into the log, and which one stays out.
//!
//! A double contact can be deleted; a missing one is never noticed. So one row alone stays out: a
//! contact of this log exactly as this window's last picture of `log.adi` showed it, which the
//! window has corrected or deleted since, in a file that still begins as Nexus wrote it. Every
//! scene here but the first is a row that looks like that one and is not, and must come in.
use super::*;
use std::collections::HashMap;
use tempo_core::logbook::history::{Kind, Note, Source};
use tempo_core::logbook::sqlite::{Batch, RowWrite};

const THEIRS: &str =
    "<CALL:6>W9LIVE<BAND:3>40m<MODE:2>CW<QSO_DATE:8>20260915<TIME_ON:6>010203<EOR>\n";

/// A session on a log of K0ABC to K5ABC and W1ONE, and the `log.adi` Nexus last wrote.
fn session(tag: &str) -> (Dir, Engine, String) {
    session_writing(tag, fast())
}

/// [`session`], with the times of its writes of `log.adi` given.
fn session_writing(tag: &str, times: MirrorOptions) -> (Dir, Engine, String) {
    let d = Dir::new(tag);
    std::fs::write(d.log(), legacy_log(6)).unwrap();
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.attach_log_store(open_with(&d.log(), no_resolve(), None, times).unwrap());
    e.log_qso(qso("W1ONE", 1_788_000_000));
    flush(&e);
    let picture = file(&d);
    (d, e, picture)
}

fn file(d: &Dir) -> String {
    std::fs::read_to_string(d.log()).unwrap()
}

/// Another program's save of the log.
fn save(d: &Dir, text: &str) {
    std::thread::sleep(Duration::from_millis(30));
    std::fs::write(d.log(), text).unwrap();
    assert_eq!(
        mirror::mirror_state(&d.log()),
        MirrorState::Foreign,
        "premise: another program's file"
    );
    std::thread::sleep(Duration::from_millis(30));
}

/// `text` under another program's own header.
fn under_their_header(text: &str) -> String {
    let body = &text[text.find("<EOH>").unwrap() + "<EOH>".len()..];
    format!("{}{body}", adif_header())
}

/// The row of `call` in an ADIF text.
fn row_of(text: &str, call: &str) -> String {
    let at = text.find(&format!("<CALL:{}>{call}<", call.len())).unwrap();
    let end = at + text[at..].find("<EOR>").unwrap() + "<EOR>".len();
    text[at..end].to_string()
}

fn edit(e: &mut Engine, call: &str, change: impl FnOnce(&mut QsoRecord)) {
    let mut r = find(e, call).unwrap_or_else(|| panic!("no {call}"));
    change(&mut r);
    assert!(e.update_qso(r.id.unwrap(), r));
}

fn correct(e: &mut Engine, from: &str, to: &str) {
    edit(e, from, |r| r.call = to.into());
}

fn delete(e: &mut Engine, call: &str) {
    let id = find(e, call).and_then(|r| r.id).unwrap();
    assert!(e.delete_qso(id));
}

/// The file is taken in, if a change made here has not had it taken in already, and Nexus has
/// written `log.adi` again: the calls then in the log, which are the file's too.
fn taken_in(e: &mut Engine, d: &Dir) -> Vec<String> {
    assert!(
        eventually(|| {
            flush(e);
            e.take_in_shared_log();
            flush(e);
            mirror::mirror_state(&d.log()) == MirrorState::Pristine
        }),
        "taken in"
    );
    let mut calls: Vec<String> = stored(d).into_iter().map(|r| r.call).collect();
    calls.sort();
    let mut written = calls_in_file(d);
    written.sort();
    assert_eq!(calls, written, "log.adi is the log");
    calls
}

fn has(calls: &[String], call: &str) -> bool {
    calls.iter().any(|c| c == call)
}

/// The call of the contact `call` corrected straight in the store, in the run `run` made at
/// `at_ms`: as another process sharing the store writes it, and with nothing taken in first.
fn correct_in_the_store(d: &Dir, call: &str, to: &str, run: String, at_ms: i64) {
    let mut db = LogDb::open(&d.db()).unwrap();
    let mut r = db
        .load_all()
        .unwrap()
        .into_iter()
        .find(|r| r.call == call)
        .unwrap();
    r.call = to.into();
    let note = Note {
        run,
        at_ms,
        source: Source::Operator,
        edit: Kind::Edit,
        undoes: HashMap::new(),
    };
    db.apply(Batch {
        upsert: &[RowWrite::new(Arc::new(r))],
        history: Some(&note),
        index_move: true,
        ..Default::default()
    })
    .unwrap();
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

/// ⛔ The one row that stays out. Another program adds a contact to `log.adi`; a contact the file
/// still shows as it was is then corrected here, once or twice, or deleted.
/// It is in the log once, or not at all, and the other program's contact arrives.
#[test]
fn a_contact_corrected_or_deleted_here_does_not_come_back() {
    for what in ["once", "twice", "delete", "their own header"] {
        let (d, mut e, p) = session("own-row");
        let text = p + THEIRS;
        save(
            &d,
            &match what {
                "their own header" => under_their_header(&text),
                _ => text,
            },
        );
        let now = match what {
            "delete" => {
                delete(&mut e, "K5ABC");
                None
            }
            "their own header" => {
                // A file the other program wrote anew, under a header of its own, looks the same
                // as an export somebody put there to get a contact back, and that must come in
                // whole. So here the old contact comes in beside the corrected one: a double can
                // be deleted, a contact that stays out is never noticed.
                correct(&mut e, "K5ABC", "K5ABD");
                Some("K5ABD")
            }
            "twice" => {
                // Both before the file is taken in: a change made through the session has it
                // taken in first, once the mirror has refused it.
                let run = crate::loghistory::new_run;
                correct_in_the_store(&d, "K5ABC", "K5ABD", run(), now_ms());
                correct_in_the_store(&d, "K5ABD", "K5ABE", run(), now_ms());
                e.log_qso(qso("W1TWO", 1_788_000_700));
                Some("K5ABE")
            }
            _ => {
                correct(&mut e, "K5ABC", "K5ABD");
                Some("K5ABD")
            }
        };
        let mut want = vec!["K0ABC", "K1ABC", "K2ABC", "K3ABC", "K4ABC"];
        if what == "their own header" {
            want.push("K5ABC");
        }
        want.extend(now);
        want.push("W1ONE");
        if what == "twice" {
            want.push("W1TWO");
        }
        want.push("W9LIVE");
        assert_eq!(taken_in(&mut e, &d), want, "{what}");
    }
}

/// ⛔ A new contact somebody made by copying a row of `log.adi` with all its fields, the contact's
/// id among them, comes in, whatever is then done here to the contact it was copied from.
#[test]
fn a_new_contact_made_from_a_copied_row_is_not_lost() {
    let mut lost = Vec::new();
    for what in ["note", "delete", "correct"] {
        let (d, mut e, p) = session("copied-row");
        let row = row_of(&p, "K5ABC");
        assert!(row.contains("APP_NEXUS_ID"), "premise: the id goes along");
        let new = row
            .replace("K5ABC", "W7NEW")
            .replace("<TIME_ON:6>000005", "<TIME_ON:6>021000");
        save(&d, &format!("{p}{new}\n"));
        match what {
            "note" => edit(&mut e, "K5ABC", |r| r.comment = Some("hello".into())),
            "delete" => delete(&mut e, "K5ABC"),
            _ => correct(&mut e, "K5ABC", "K5ABD"),
        }
        let calls = taken_in(&mut e, &d);
        assert_eq!(has(&calls, "K5ABC"), what == "note", "{what}: {calls:?}");
        if !has(&calls, "W7NEW") {
            lost.push(what);
        }
    }
    assert!(lost.is_empty(), "the new contact is lost after: {lost:?}");
}

/// ⛔ A call or a time another program corrected in `log.adi` comes in, whatever changes the same
/// contact here before the file is taken in.
#[test]
fn another_programs_correction_is_not_lost() {
    let mut lost = Vec::new();
    for what in ["note", "band", "LoTW", "upload", "every contact", "fill"] {
        let (d, mut e, p) = session("their-correction");
        let row = row_of(&p, "K5ABC");
        // LoTW finds no contact under a wrong call, so there it is the time they corrected.
        let theirs = match what {
            "LoTW" => row.replace("<TIME_ON:6>000005", "<TIME_ON:6>014500"),
            _ => row.replace("<CALL:5>K5ABC", "<CALL:6>K5XYZW"),
        };
        assert_ne!(theirs, row, "premise: {row}");
        save(&d, &under_their_header(&p.replace(&row, &theirs)));
        match what {
            "note" => edit(&mut e, "K5ABC", |r| r.comment = Some("hello".into())),
            "band" => edit(&mut e, "K5ABC", |r| r.band = "15m".into()),
            "LoTW" => {
                let s = e.merge_lotw_report(
                    "<PROGRAMID:4>LoTW<EOH>\n<CALL:5>K5ABC<BAND:3>20m<MODE:3>FT8\
                     <QSO_DATE:8>20260101<TIME_ON:6>000005<QSL_RCVD:1>Y<QSLRDATE:8>20260105<EOR>\n",
                );
                assert_eq!(s.matched, 1, "premise");
            }
            "upload" => {
                let r = find(&e, "K5ABC").unwrap();
                let taken = tempo_core::logbook::UploadOutcome::Accepted;
                assert!(e.stamp_qrz_upload(&r, taken, 1_788_000_500, None));
            }
            "every contact" => {
                for i in 0..6 {
                    edit(&mut e, &format!("K{i}ABC"), |r| {
                        r.comment = Some("field trip".into())
                    });
                }
            }
            _ => edit(&mut e, "K5ABC", |r| {
                r.country = Some("United States".into())
            }),
        }
        let calls = taken_in(&mut e, &d);
        let arrived = match what {
            "LoTW" => stored(&d)
                .iter()
                .any(|r| r.call == "K5ABC" && r.when_unix % 86_400 == 6300),
            _ => has(&calls, "K5XYZW"),
        };
        assert!(has(&calls, "K5ABC"), "{what}: {calls:?}");
        if !arrived {
            lost.push(what);
        }
    }
    assert!(lost.is_empty(), "their correction is lost after: {lost:?}");
}

/// ⛔ The whole log purged, then an export of it put over `log.adi` with Nexus running, the export
/// keeping its old date as a file manager's copy does: every contact is back.
#[test]
fn an_export_put_back_after_a_purge_brings_every_contact_back() {
    let (d, mut e, p) = session("put-back");
    let then = std::time::SystemTime::now();
    std::thread::sleep(Duration::from_millis(50));
    e.clear_logbook();
    flush(&e);
    save(&d, &under_their_header(&p));
    dated(&d, then);
    e.log_qso(qso("W1TWO", 1_788_000_700));
    assert_eq!(taken_in(&mut e, &d).len(), 8, "the export's 7, and W1TWO");
}

/// A session that writes `log.adi` only when it is asked to: what it has not written yet stays
/// unwritten for as long as the test needs.
fn session_that_has_not_written(tag: &str) -> (Dir, Engine, String) {
    let held = MirrorOptions {
        debounce: Duration::from_secs(600),
        max_delay: Duration::from_secs(600),
        accepted: None,
    };
    session_writing(tag, held)
}

/// The whole log as the Logbook's Export writes it.
fn export(e: &Engine) -> String {
    let rows = crate::logexport::Source::of(e);
    let whole = crate::logexport::export_logbook(&rows, "adif", None, None, None, false);
    whole.unwrap().text
}

/// The whole log purged, or one contact of it deleted.
fn purge_or_delete(e: &mut Engine, what: &str) {
    match what {
        "purge" => assert_eq!(e.clear_logbook(), 7),
        _ => delete(e, "K5ABC"),
    }
}

/// `export` put over `log.adi`, which still holds `picture`: whether every contact of it is in the
/// log.
fn comes_in_whole(d: &Dir, e: &mut Engine, picture: &str, export: &str) -> bool {
    assert_eq!(file(d), picture, "premise: log.adi is the old one");
    save(d, export);
    e.log_qso(qso("W1TWO", 1_788_000_700));
    let calls = taken_in(e, d);
    let want = "K0ABC K1ABC K2ABC K3ABC K4ABC K5ABC W1ONE W1TWO";
    calls.join(" ") == want
}

/// ⛔ An export put back over `log.adi` at once after a purge or a delete, before Nexus has written
/// its own file without those contacts: every contact of it is back.
#[test]
fn an_export_put_back_before_nexus_has_written_log_adi_comes_in_whole() {
    let mut lost = Vec::new();
    for what in ["purge", "delete"] {
        let (d, mut e, p) = session_that_has_not_written("put-back-at-once");
        let export = export(&e);
        purge_or_delete(&mut e, what);
        if !comes_in_whole(&d, &mut e, &p, &export) {
            lost.push(what);
        }
    }
    assert!(lost.is_empty(), "contacts are lost after: {lost:?}");
}

/// ⛔ The same where Nexus did try, and that one write of `log.adi` failed (a program held the file
/// for a moment). It is not tried again before the next change to the log, so the export may be
/// put back at any time later.
#[cfg(unix)]
#[test]
fn an_export_put_back_after_a_failed_write_of_log_adi_comes_in_whole() {
    let mut lost = Vec::new();
    for what in ["purge", "delete"] {
        let (d, mut e, p) = session_that_has_not_written("put-back-failed");
        let export = export(&e);
        folder_refuses_new_files(&d, true);
        purge_or_delete(&mut e, what);
        let _ = e.flush_log_store(Duration::from_secs(60));
        folder_refuses_new_files(&d, false);
        let status = e.log_mirror_status().unwrap();
        assert!(status.last_error.is_some(), "premise, {what}: it failed");
        assert!(!status.pending, "premise, {what}: and is not tried again");
        if !comes_in_whole(&d, &mut e, &p, &export) {
            lost.push(what);
        }
    }
    assert!(lost.is_empty(), "contacts are lost after: {lost:?}");
}

/// Which file may leave a row out: one that still begins as Nexus wrote it, which a program adding
/// a contact leaves as it is. Any other may be there to bring the contact back, and a file that
/// only mentions Nexus's mark in a contact is another one.
#[test]
fn only_a_file_that_still_begins_as_nexus_wrote_it_leaves_a_row_out() {
    use tempo_core::contest::ContestSession;
    use tempo_core::fieldday::{FdEvent, FieldDayLog};
    let (_d, mut e, p) = session("whose-file");
    let pictured = e.log_mirror_status().unwrap().pictured;
    let exported = export(&e);
    correct(&mut e, "K5ABC", "K5ABD");
    flush(&e);

    let rows = &p[p.find("<EOH>").unwrap() + "<EOH>".len()..];
    let note = "<APP_NEXUS_MIRROR:1>1 <EOH>";
    let noted = THEIRS.replace("<EOR>", &format!("<COMMENT:{}>{note}<EOR>", note.len()));
    let small = |t: &str| {
        t.replace("<EOH>", "<eoh>")
            .replace("APP_NEXUS_MIRROR", "app_nexus_mirror")
    };
    // The start of a log.adi of 1.26.4, and of one from before Nexus kept its log in a database.
    let v1264 =
        "Nexus logbook — GENERATED. This file is written from the Nexus logbook database.\n\
                 Changes made here are replaced the next time Nexus saves; edit the log in Nexus.\n\
                 <ADIF_VER:5>3.1.8\n<PROGRAMID:5>Nexus\n<APP_NEXUS_MIRROR:4>1234\n<EOH>";
    let older = "Nexus logbook\n<ADIF_VER:5>3.1.8\n<PROGRAMID:5>Nexus\n<EOH>";
    let contest = ContestSession::field_day(FdEvent::ArrlFd, "3A", "WI");
    let club = FieldDayLog::new("W9XYZ", contest, "20m");
    let [club, entry] = [club.adif(), club.submission_adif()];

    let mut wrong = Vec::new();
    for (what, text, left_out) in [
        ("Nexus's own", format!("{p}{THEIRS}"), 1),
        ("its marks in small letters", small(&p) + THEIRS, 1),
        ("one of 1.26.4", format!("{v1264}{rows}{THEIRS}"), 1),
        ("one from before the database", format!("{older}{rows}"), 0),
        ("an export", exported, 0),
        ("the club's export", format!("{club}{rows}"), 0),
        ("the contest entry", format!("{entry}{rows}"), 0),
        ("another program's", format!("Theirs\n<EOH>{rows}"), 0),
        (
            "the mark in a contact",
            format!("Theirs\n<EOH>{noted}{rows}"),
            0,
        ),
        (
            "the same, small letters",
            format!("Theirs\n<eoh>{noted}{rows}"),
            0,
        ),
        ("no start at all", format!("{noted}{rows}"), 0),
    ] {
        let planned = crate::station::plan_mirror_take_in(&e.log_view(), &text, pictured);
        let (added, _, _, out) = planned.unwrap().0;
        let theirs = usize::from(text.contains("W9LIVE"));
        if (added, out) != (theirs + 1 - left_out, left_out) {
            wrong.push(format!("{what}: {added} added, {out} left out"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:?}");
}

fn dated(d: &Dir, at: std::time::SystemTime) {
    std::fs::OpenOptions::new()
        .write(true)
        .open(d.log())
        .unwrap()
        .set_modified(at)
        .unwrap();
}

/// ⛔ A correction in a file dated before the contact was logged here (a synced folder keeps the
/// other computer's date) comes in.
#[test]
fn a_correction_in_an_old_dated_file_is_not_lost() {
    let (d, mut e, p) = session("old-date");
    save(
        &d,
        &under_their_header(&p.replace("<CALL:5>W1ONE", "<CALL:6>W1ONEX")),
    );
    dated(&d, std::time::SystemTime::now() - Duration::from_secs(5));
    e.log_qso(qso("W1TWO", 1_788_000_700));
    let calls = taken_in(&mut e, &d);
    assert!(has(&calls, "W1ONEX"), "{calls:?}");
}

/// What another program wrote beside a contact of this log is never dropped with it. A QSL mark on
/// a contact still held joins it, as it always did, with what changed here kept; on one corrected
/// or deleted here it comes in with its row, a double the operator can see and delete.
#[test]
fn what_another_program_added_to_a_row_is_kept() {
    for what in ["untouched", "note", "correct", "delete"] {
        let (d, mut e, p) = session("their-mark");
        let row = row_of(&p, "K5ABC");
        let theirs = row.replace("<EOR>", "<LOTW_QSL_RCVD:1>Y<EOR>");
        save(&d, &p.replace(&row, &theirs));
        match what {
            "untouched" => e.log_qso(qso("W1TWO", 1_788_000_700)),
            "note" => edit(&mut e, "K5ABC", |r| r.comment = Some("hello".into())),
            "correct" => correct(&mut e, "K5ABC", "K5ABD"),
            _ => delete(&mut e, "K5ABC"),
        };
        let calls = taken_in(&mut e, &d);
        let held = find(&e, "K5ABC").unwrap_or_else(|| panic!("{what}: {calls:?}"));
        assert!(held.qsl_rcvd.lotw, "{what}: their mark is in the log");
        assert_eq!(calls.iter().filter(|c| *c == "K5ABC").count(), 1, "{what}");
        if what == "note" {
            assert_eq!(held.comment.as_deref(), Some("hello"), "and so is the note");
        }
        assert_eq!(has(&calls, "K5ABD"), what == "correct", "{what}: {calls:?}");
    }
}

/// The clock plays no part: a correction this window made while the computer's clock stood an hour
/// back is still one made since the picture.
#[test]
fn a_clock_set_back_does_not_bring_the_old_call_back() {
    let (d, mut e, p) = session("clock");
    save(&d, &(p + THEIRS));
    let run = crate::loghistory::new_run();
    correct_in_the_store(&d, "K5ABC", "K5ABD", run, now_ms() - 3_600_000);
    e.log_qso(qso("W1TWO", 1_788_000_700));
    let calls = taken_in(&mut e, &d);
    assert!(has(&calls, "K5ABD") && has(&calls, "W9LIVE"), "{calls:?}");
    assert!(!has(&calls, "K5ABC"), "{calls:?}");
}

/// A correction the store has not taken yet, its write held up, counts as made.
#[test]
fn a_correction_still_on_its_way_to_the_store_counts() {
    let (d, mut e, p) = session("on-its-way");
    save(&d, &(p + THEIRS));
    e.log_qso(qso("W1TWO", 1_788_000_700));
    flush(&e);
    let hold = WriteHold::take(&d.db()).unwrap();
    correct(&mut e, "K5ABC", "K5ABD");
    let status = e.log_mirror_status().unwrap();
    assert!(status.foreign_write, "premise: refused, not taken in yet");
    assert!(
        stored(&d).iter().any(|r| r.call == "K5ABC"),
        "premise: the store does not hold the correction"
    );
    assert!(e.take_in_shared_log(), "taken in");
    drop(hold);
    flush(&e);
    let calls: Vec<String> = stored(&d).into_iter().map(|r| r.call).collect();
    assert!(has(&calls, "K5ABD") && has(&calls, "W9LIVE"), "{calls:?}");
    assert!(!has(&calls, "K5ABC"), "{calls:?}");
}

/// A session that has written no picture yet goes by the one it found at its start: the session
/// before it left `log.adi` as the log stood.
#[test]
fn the_picture_found_at_the_start_counts_as_the_last_one() {
    let (d, e, p) = session("next-session");
    drop(e);
    let mut e = engine_on_store(&d);
    assert_eq!(e.log_mirror_status().unwrap().writes, 0, "premise");
    save(&d, &(p + THEIRS));
    correct(&mut e, "K5ABC", "K5ABD");
    let calls = taken_in(&mut e, &d);
    assert!(has(&calls, "K5ABD") && has(&calls, "W9LIVE"), "{calls:?}");
    assert!(!has(&calls, "K5ABC"), "{calls:?}");
}

/// A session that started on another program's file and has written none of its own has no picture
/// to go by: every row comes in, the contact corrected here too.
#[test]
fn before_the_first_picture_every_row_comes_in() {
    let (given, e, p) = session("before-giver");
    drop((given, e));
    let d = Dir::new("before-the-first");
    std::fs::write(d.log(), under_their_header(&p)).unwrap();
    let mut e = Engine::new("K2DEF", "FN31", 0);
    let slow = MirrorOptions {
        debounce: Duration::from_secs(30),
        max_delay: Duration::from_secs(60),
        accepted: None,
    };
    e.attach_log_store(open_with(&d.log(), no_resolve(), None, slow).unwrap());
    save(&d, &(under_their_header(&p) + THEIRS));
    correct(&mut e, "K5ABC", "K5ABD");
    let status = e.log_mirror_status().unwrap();
    assert_eq!((status.writes, status.pictured), (0, None), "premise");
    let calls = taken_in(&mut e, &d);
    for call in ["K5ABC", "K5ABD", "W9LIVE"] {
        assert!(has(&calls, call), "{call}: {calls:?}");
    }
}

/// Two windows: what the OTHER one changed since this window's picture, this window cannot place.
/// The other may have written `log.adi` itself since, and the row may be a program's answer to
/// that picture. So the row comes in.
#[test]
fn a_row_the_other_window_changed_comes_in() {
    let (d, mut e, p) = session("other-window");
    correct_in_the_store(&d, "K5ABC", "K5ABD", "another window-1".into(), now_ms());
    save(&d, &(p + THEIRS));
    e.log_qso(qso("W1TWO", 1_788_000_700));
    let calls = taken_in(&mut e, &d);
    for call in ["K5ABC", "K5ABD", "W9LIVE"] {
        assert!(has(&calls, call), "{call}: {calls:?}");
    }
}

/// Without a picture to go by, every row comes in; with one, the contact corrected here is left
/// out and counted. What the diagnostic log then says is numbers.
#[test]
fn no_picture_means_nothing_is_left_out_and_what_is_left_out_is_counted() {
    let (_d, mut e, p) = session("counted");
    let pictured = e.log_mirror_status().unwrap().pictured;
    assert!(pictured.is_some(), "premise");
    correct(&mut e, "K5ABC", "K5ABD");
    flush(&e);
    let text = p + THEIRS;
    let counts = |pictured| {
        let planned = crate::station::plan_mirror_take_in(&e.log_view(), &text, pictured);
        planned.unwrap().0
    };
    // Added, held already, brought up to date, left out.
    assert_eq!(counts(None), (2, 6, 0, 0));
    assert_eq!(counts(pictured), (1, 7, 0, 1));
    let line = crate::station::taken_in_line(1, 0, 1).unwrap();
    assert!(
        line.contains("1 added") && line.contains("1 left out"),
        "{line}"
    );
    assert!(crate::station::taken_in_line(0, 0, 1).is_some());
    assert_eq!(crate::station::taken_in_line(0, 0, 0), None);
}

/// What `docs/install.md` says of a file put over `log.adi` with the database still in place: of
/// an export Nexus takes in the contacts the database lacks and removes none; a copy of its own
/// `log.adi`, one from `backups/` too, it does not read, and replaces, and the Logbook's Import
/// takes it in. At the next start and while it runs.
#[test]
fn a_file_put_over_log_adi_does_what_the_install_guide_says() {
    for running in [false, true] {
        for export in [true, false] {
            let what = format!("running {running}, export {export}");
            let (d, mut e, p) = session("guide");
            let copy = match export {
                true => under_their_header(&p),
                false => p.clone(),
            };
            delete(&mut e, "K5ABC");
            e.log_qso(qso("W2NEW", 1_790_000_000));
            flush(&e);
            if running {
                std::fs::write(d.log(), copy).unwrap();
            } else {
                drop(e);
                std::fs::write(d.log(), copy).unwrap();
                e = engine_on_store(&d);
            }
            e.log_qso(qso("W1TWO", 1_788_000_700));
            let calls = taken_in(&mut e, &d);
            assert_eq!(has(&calls, "K5ABC"), export, "{what}: {calls:?}");
            assert!(
                has(&calls, "W2NEW") && has(&calls, "W1TWO"),
                "{what}: none removed: {calls:?}"
            );
            if !export {
                e.import_adif(&p);
                assert!(find(&e, "K5ABC").is_some(), "{what}: Import reads it");
            }
        }
    }
}
