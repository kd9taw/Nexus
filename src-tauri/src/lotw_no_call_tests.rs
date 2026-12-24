//! LoTW, "Sign from ADIF location": a contact that does not say which call it was made under is
//! never signed with the call in Settings before the operator has said so. End to end, the real
//! upload with a stand-in for TQSL that reads the file it is handed and signs nothing.
use super::durable_command_tests::engine_on_store;
use super::*;
use crate::remote_service::stored_log_tests::StoredLog;
use tempo_app::dto::{LotwNoCall, LotwNoCallAnswer};
use tempo_app::settings::StationProfile;
use tempo_core::logbook::{adif_record, QsoRecord, RecordId, UploadOutcome};

/// The contacts by worked call, and what each says about its own station (ADIF).
const LOG: [(&str, &str); 6] = [
    ("K1NON", ""),
    ("K2NON", "<MY_GRIDSQUARE:4>EM10"),
    ("K3NAM", "<OPERATOR:4>JOHN"),
    ("K4OPR", "<OPERATOR:5>VE3OP<MY_CNTY:9>TX,TRAVIS"),
    ("K5OWN", "<STATION_CALLSIGN:5>K9OLD<MY_GRIDSQUARE:4>EN52"),
    ("K6NOG", "<STATION_CALLSIGN:5>K9OLD<OPERATOR:5>VE3OP"),
];
/// Those that record no station call: an OPERATOR is not one, a call or a name.
const NONE: [&str; 4] = ["K1NON", "K2NON", "K3NAM", "K4OPR"];

/// K2DEF in FN31, signing from the ADIF, with [`LOG`].
fn station(tag: &str) -> (PathBuf, SharedEngine) {
    let (dir, engine) = engine_on_store(tag, 0);
    set(&engine, |s| s.lotw_use_adif_location = true);
    let mut adif = String::new();
    for (i, (call, own)) in LOG.into_iter().enumerate() {
        adif.push_str(&format!(
            "<CALL:5>{call}<BAND:3>20m<MODE:2>CW<QSO_DATE:8>20190501<TIME_ON:6>12000{i}{own}<EOR>\n"
        ));
    }
    // One LoTW can never match (no time of day): it is not sent, so it is not asked about.
    adif.push_str("<CALL:5>K7TIM<BAND:3>20m<MODE:2>CW<QSO_DATE:8>20190501<EOR>\n");
    import(&engine, &adif);
    (dir, engine)
}
fn import(engine: &SharedEngine, adif: &str) {
    let (made, durability) = tempo_app::logwrite::import_adif(engine, adif);
    made.expect("imported");
    durability
        .wait(tempo_app::logstore::DURABLE_WAIT)
        .expect("stored");
}
fn set(engine: &SharedEngine, change: impl FnOnce(&mut Settings)) {
    let mut eng = engine_lock(engine);
    let mut s = eng.settings().clone();
    change(&mut s);
    eng.apply_settings(s);
}
fn row(engine: &SharedEngine, call: &str) -> QsoRecord {
    let log = engine.stored_log();
    let found = log.iter().find(|r| r.call == call).expect("logged");
    QsoRecord::clone(found)
}
fn ids(engine: &SharedEngine, calls: &[&str]) -> Vec<RecordId> {
    let id = |c: &&str| row(engine, c).id.expect("an id");
    calls.iter().map(id).collect()
}
fn sent_mark(engine: &SharedEngine, call: &str) -> Option<UploadOutcome> {
    row(engine, call).upload.lotw.map(|s| s.outcome)
}
/// The question about `calls`, `operators` of them naming another operator.
fn question(engine: &SharedEngine, calls: &[&str], operators: usize) -> LotwNoCall {
    let ids = ids(engine, calls);
    LotwNoCall {
        count: calls.len(),
        operators,
        call: "K2DEF".into(),
        grid: "FN31".into(),
        ids: ids.iter().map(RecordId::to_string).collect(),
    }
}
/// The question [`station`] puts.
fn all_four(engine: &SharedEngine) -> LotwNoCall {
    question(engine, &NONE, 2)
}

/// Upload, and the files TQSL was handed.
fn upload(
    engine: &SharedEngine,
    pick: LotwPick,
    say: LotwNoCallSay,
) -> (UploadReportDto, Vec<String>) {
    let mut files = Vec::new();
    let report = lotw_upload_batch_answered(engine, pick, say, true, |_, args| {
        files.push(std::fs::read_to_string(args.last().expect("the file")).expect("readable"));
        Ok((0, String::new()))
    })
    .expect("the upload answered");
    (report, files)
}
/// The record of `call` in `file`, without its line end.
fn record<'a>(file: &'a str, call: &str) -> Option<&'a str> {
    let want = format!("<CALL:{}>{call}<", call.len());
    file.split_inclusive("<EOR>")
        .find(|r| r.contains(&want))
        .map(|r| r.rsplit_once("<EOH>").map_or(r, |(_, r)| r).trim())
}

/// By hand, before anything is answered: TQSL never runs, no contact is marked, and the report
/// names which record no station call, how many of those name another operator, and what they
/// would be signed as. A contact with a station call, and one with no time of day, are not among
/// them.
#[test]
fn an_upload_with_contacts_that_record_no_call_asks_and_sends_nothing() {
    let (dir, engine) = station("lotw-no-call-ask");
    let before = engine.stored_log();
    let (report, files) = upload(&engine, LotwPick::Unsent, LotwNoCallSay::Ask);
    assert!(files.is_empty(), "TQSL never ran: {files:?}");
    assert_eq!((report.dispatched, report.outcome.as_str()), (0, "askCall"));
    assert_eq!(report.no_call, Some(all_four(&engine)));
    assert!(
        report.detail.is_some_and(|d| d.contains("K2DEF")),
        "a window that cannot ask says why nothing went"
    );
    assert_eq!(engine.stored_log(), before, "nothing marked or changed");

    // One contact chosen by hand asks too; the grid is named only where one would be filled in.
    let one = LotwPick::Ids(ids(&engine, &["K2NON"]));
    let (report, files) = upload(&engine, one, LotwNoCallSay::Ask);
    assert!(files.is_empty());
    let asked = report.no_call.expect("asked");
    assert_eq!((asked.count, asked.grid.as_str()), (1, ""));

    // CONTROL: with none of them chosen, nothing is asked and TQSL runs.
    let rest = LotwPick::Ids(ids(&engine, &["K5OWN", "K6NOG"]));
    let (report, files) = upload(&engine, rest, LotwNoCallSay::Ask);
    assert_eq!((report.dispatched, files.len()), (2, 1));
    assert_eq!((report.no_call, report.left_no_call), (None, 0));
    let _ = std::fs::remove_dir_all(&dir);
}

/// Whatever OPERATOR holds, a contact with no station call is asked about: a call, a name, values
/// TQSL does not take as a call, and the station's own, which is not another operator.
#[test]
fn no_operator_makes_a_contact_go_unasked() {
    let (dir, engine) = engine_on_store("lotw-no-call-shapes", 0);
    set(&engine, |s| s.lotw_use_adif_location = true);
    let shapes = [
        ("VE3OP", 1),
        ("VE3OP/P", 1),
        ("JOHN", 1),
        ("1OP", 1),
        ("0P1", 1),
        ("Q1ABC", 1),
        ("KD9TAW/", 1),
        ("/KD9TAW", 1),
        ("K2DEF", 0),
    ];
    let mut wrong = Vec::new();
    for (i, (operator, another)) in shapes.into_iter().enumerate() {
        let call = format!("K{i}OPS");
        import(
            &engine,
            &format!(
                "<CALL:5>{call}<BAND:3>20m<MODE:2>CW<QSO_DATE:8>20190501<TIME_ON:6>12000{i}\
                 <OPERATOR:{}>{operator}<EOR>\n",
                operator.len()
            ),
        );
        let one = LotwPick::Ids(ids(&engine, &[&call]));
        let (report, files) = upload(&engine, one, LotwNoCallSay::Ask);
        let asked = question(&engine, &[&call], another);
        if !files.is_empty() || report.no_call != Some(asked) {
            wrong.push(operator);
        }
    }
    assert!(wrong.is_empty(), "sent unasked, or miscounted: {wrong:?}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// A blank station call is none: asked about, and on a yes one call is in the file, not two.
#[test]
fn a_blank_station_call_is_none() {
    let (dir, engine) = station("lotw-no-call-blank");
    let mut blank = row(&engine, "K4OPR");
    blank.station_callsign = Some(" ".into());
    let batch = std::slice::from_ref(&blank);
    let asked = tempo_app::station::lotw_no_call(batch, "K2DEF", "FN31");
    assert_eq!(asked, Some(question(&engine, &["K4OPR"], 1)));
    let file = tempo_app::station::lotw_batch_adif(batch, true, "K2DEF", "FN31");
    assert_eq!(file.matches("<STATION_CALLSIGN:").count(), 1, "{file}");
    assert!(file.contains("<STATION_CALLSIGN:5>K2DEF"), "{file}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// What LoTW then confirms lands on the contact it was signed from: every one of the six,
/// answered under the call that is in the file for it.
#[test]
fn a_confirmation_lands_on_every_contact_that_was_sent() {
    let (dir, engine) = station("lotw-no-call-pair");
    let asked = upload(&engine, LotwPick::Unsent, LotwNoCallSay::Ask).0;
    let yes = LotwNoCallSay::Send(asked.no_call.expect("asked"));
    let (report, files) = upload(&engine, LotwPick::Unsent, yes);
    assert_eq!(report.dispatched, 6);
    let mut answer = String::from(
        "ARRL Logbook of the World Status Report\n\
         <APP_LoTW_LASTQSL:19>2026-12-01 00:00:00\n<EOH>\n",
    );
    for (i, (call, _)) in LOG.into_iter().enumerate() {
        let sent = record(&files[0], call).expect("sent");
        // As TQSL signs it: under STATION_CALLSIGN, else OPERATOR.
        let own = ["<STATION_CALLSIGN:5>", "<OPERATOR:5>"]
            .iter()
            .find_map(|tag| sent.split_once(tag))
            .map(|(_, rest)| &rest[..5])
            .expect("a call to sign under");
        answer.push_str(&format!(
            "<STATION_CALLSIGN:5>{own}<CALL:5>{call}<BAND:3>20M<MODE:2>CW<QSO_DATE:8>20190501\
             <TIME_ON:6>12000{i}<QSL_RCVD:1>Y<QSLRDATE:8>20261201<EOR>\n"
        ));
    }
    let (summary, durability) = tempo_app::logwrite::merge_lotw_report(&engine, &answer);
    let summary = summary.expect("merged");
    durability
        .wait(tempo_app::logstore::DURABLE_WAIT)
        .expect("stored");
    let landed = LOG.map(|(call, _)| (call, row(&engine, call).qsl_rcvd.lotw));
    assert_eq!(landed, LOG.map(|(call, _)| (call, true)));
    assert_eq!((summary.matched, summary.orphans.len()), (6, 0));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A yes: they go in the file with the station's call, and its grid where they have none, and are
/// marked sent. The call is in the file alone: the log is not written.
#[test]
fn a_yes_signs_them_as_the_station_and_writes_no_call_into_the_log() {
    let (dir, engine) = station("lotw-no-call-yes");
    let yes = LotwNoCallSay::Send(all_four(&engine));
    let (report, files) = upload(&engine, LotwPick::Unsent, yes);
    assert_eq!((report.dispatched, report.outcome.as_str()), (6, "pending"));
    let file = &files[0];
    let own = "<STATION_CALLSIGN:5>K2DEF";
    let grids = ["FN31", "EM10", "FN31", "FN31"];
    for (call, grid) in NONE.into_iter().zip(grids) {
        let sent = record(file, call).expect("sent");
        assert_eq!(sent.matches(own).count(), 1, "{sent}");
        assert_eq!(sent.matches("<MY_GRIDSQUARE:").count(), 1, "{sent}");
        assert!(sent.contains(&format!("<MY_GRIDSQUARE:4>{grid}")), "{sent}");
    }
    assert_eq!(file.matches(own).count(), 4, "and into no other: {file}");
    for (call, _) in LOG {
        assert_eq!(sent_mark(&engine, call), Some(UploadOutcome::Pending));
    }
    for call in NONE {
        let r = row(&engine, call);
        assert_eq!(r.station_callsign, None, "{call}");
        assert_eq!(r.my_grid.as_deref(), (call == "K2NON").then_some("EM10"));
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// Left out: the others go, those stay owed and unmarked, and the report and the connection log
/// count them. This is how the automatic upload runs.
#[test]
fn left_out_the_rest_goes_and_they_stay_owed() {
    let (dir, engine) = station("lotw-no-call-leave");
    let said = || {
        let log = get_connection_log();
        log.iter()
            .filter(|e| e.message.contains("4 contact(s) record no station call"))
            .count()
    };
    let before = said();
    let (report, files) = upload(&engine, LotwPick::Unsent, LotwNoCallSay::LeaveOut);
    assert_eq!((report.dispatched, report.left_no_call), (2, 4));
    assert_eq!(said(), before + 1, "said once");
    for call in NONE {
        assert_eq!(record(&files[0], call), None, "{call} not in the file");
        assert_eq!(sent_mark(&engine, call), None, "{call} not marked");
    }
    assert!(!files[0].contains("K2DEF"), "{}", files[0]);
    let rows = engine_lock(&engine).log_rows();
    let owed = tempo_app::station::lotw_unsent_ids(&rows).unwrap();
    assert_eq!(owed, ids(&engine, &NONE), "offered again");

    // With nothing else to send, TQSL does not run.
    let (report, files) = upload(&engine, LotwPick::Unsent, LotwNoCallSay::LeaveOut);
    assert!(files.is_empty());
    assert_eq!((report.outcome.as_str(), report.left_no_call), ("none", 4));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A contact that records a station call goes as it always has, byte for byte. One with only an
/// OPERATOR is signed as the station on a yes, its OPERATOR and its county untouched.
#[test]
fn a_recorded_call_is_never_replaced() {
    let (dir, engine) = station("lotw-no-call-recorded");
    let logged = |call| adif_record(&row(&engine, call));
    let with = |call, more: &str| logged(call).replace("<EOR>", &format!("{more}<EOR>"));
    let own_grid = logged("K5OWN");
    let no_grid = with("K6NOG", "<MY_GRIDSQUARE:4>FN31");
    let by_operator = with("K4OPR", "<STATION_CALLSIGN:5>K2DEF<MY_GRIDSQUARE:4>FN31");
    assert!(by_operator.contains("<OPERATOR:5>VE3OP") && by_operator.contains("TX,TRAVIS"));
    let yes = LotwNoCallSay::Send(all_four(&engine));
    let (_, files) = upload(&engine, LotwPick::Unsent, yes);
    assert_eq!(record(&files[0], "K5OWN"), Some(own_grid.trim()));
    assert_eq!(record(&files[0], "K6NOG"), Some(no_grid.trim()));
    assert_eq!(record(&files[0], "K4OPR"), Some(by_operator.trim()));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A yes holds for what was asked: another call or grid in Settings by then, a contact that was
/// not in the question, or one that names another operator only since, asks again and sends
/// nothing. Fewer contacts go.
#[test]
fn a_yes_holds_for_the_question_that_was_shown() {
    let (dir, engine) = station("lotw-no-call-stale");
    let asked = all_four(&engine);
    let asks = |now: LotwNoCall| {
        let say = LotwNoCallSay::Send(asked.clone());
        let (report, files) = upload(&engine, LotwPick::Unsent, say);
        assert!(files.is_empty(), "nothing goes under {now:?}");
        assert_eq!(report.no_call, Some(now));
    };
    set(&engine, |s| s.mycall = "K9EVT".into());
    asks(LotwNoCall {
        call: "K9EVT".into(),
        ..asked.clone()
    });
    set(&engine, |s| {
        s.mycall = "K2DEF".into();
        s.mygrid = "EM10".into();
    });
    asks(LotwNoCall {
        grid: "EM10".into(),
        ..asked.clone()
    });
    set(&engine, |s| s.mygrid = "FN31".into());
    import(
        &engine,
        "<CALL:5>K8NON<BAND:3>20m<MODE:2>CW<QSO_DATE:8>20190502<TIME_ON:6>120000<EOR>\n",
    );
    asks(question(
        &engine,
        &["K1NON", "K2NON", "K3NAM", "K4OPR", "K8NON"],
        2,
    ));
    let one_operator = LotwNoCallSay::Send(LotwNoCall {
        operators: 1,
        ..asked.clone()
    });
    let four = LotwPick::Ids(ids(&engine, &NONE));
    let (report, files) = upload(&engine, four, one_operator);
    assert!(files.is_empty(), "one names another operator since");
    assert_eq!(report.no_call, Some(asked.clone()));
    let two = LotwPick::Ids(ids(&engine, &["K1NON", "K3NAM"]));
    let (report, _) = upload(&engine, two, LotwNoCallSay::Send(asked.clone()));
    assert_eq!(report.dispatched, 2);

    // Four were asked about and two of those have gone. As many others, or fewer, are not them.
    asks(question(&engine, &["K2NON", "K4OPR", "K8NON"], 1));
    let other = LotwPick::Ids(ids(&engine, &["K8NON"]));
    let (report, files) = upload(&engine, other, LotwNoCallSay::Send(asked.clone()));
    assert!(files.is_empty(), "a contact nobody was asked about");
    assert_eq!(report.no_call, Some(question(&engine, &["K8NON"], 0)));

    // No call in Settings: there is none to offer, so they are left out.
    set(&engine, |s| s.mycall = String::new());
    let (report, files) = upload(
        &engine,
        LotwPick::Ids(ids(&engine, &["K2NON", "K5OWN"])),
        LotwNoCallSay::Ask,
    );
    assert_eq!((report.dispatched, report.left_no_call), (1, 1));
    assert_eq!(record(&files[0], "K2NON"), None);
    let _ = std::fs::remove_dir_all(&dir);
}

/// With a named Station Location nothing is asked and nothing is added: the certificate says the
/// call, as before.
#[test]
fn a_named_station_location_asks_nothing() {
    let (dir, engine) = station("lotw-no-call-named");
    set(&engine, |s| {
        s.lotw_use_adif_location = false;
        s.lotw_station_location = "Home".into();
    });
    let as_logged: Vec<String> = NONE.map(|c| adif_record(&row(&engine, c))).into();
    let (report, files) = upload(&engine, LotwPick::Unsent, LotwNoCallSay::Ask);
    assert_eq!((report.dispatched, report.outcome.as_str()), (6, "pending"));
    for (call, logged) in NONE.iter().zip(&as_logged) {
        assert_eq!(record(&files[0], call), Some(logged.trim()));
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// The answer as the window sends it, and no answer from a window that has none.
#[test]
fn the_answer_reads_as_the_window_sends_it() {
    let said = |json: &str| {
        LotwNoCallSay::from(
            serde_json::from_str::<Option<LotwNoCallAnswer>>(json).expect("an answer"),
        )
    };
    let asked = r#""count":1,"operators":1,"call":"K2DEF","grid":"FN31","ids":["a1"]"#;
    assert_eq!(said("null"), LotwNoCallSay::Ask);
    assert_eq!(
        said(&format!(r#"{{"send":true,{asked}}}"#)),
        LotwNoCallSay::Send(LotwNoCall {
            count: 1,
            operators: 1,
            call: "K2DEF".into(),
            grid: "FN31".into(),
            ids: vec!["a1".into()],
        })
    );
    assert_eq!(
        said(&format!(r#"{{"send":false,{asked}}}"#)),
        LotwNoCallSay::LeaveOut
    );
}

/// The satellite re-upload asks before it rewrites anything, leaves those it is told to leave as
/// they are, and on a yes corrects and sends them.
#[test]
fn the_satellite_re_upload_asks_before_it_rewrites() {
    let (dir, engine) = engine_on_store("lotw-no-call-sat", 0);
    set(&engine, |s| s.lotw_use_adif_location = true);
    engine_lock(&engine)
        .save_station_profile(StationProfile {
            name: "Home".into(),
            call: "K2DEF".into(),
            grid: "FN31".into(),
            ..StationProfile::default()
        })
        .expect("profile");
    let mut adif = String::new();
    for (i, (call, own)) in [("K1SAT", ""), ("K2SAT", "<STATION_CALLSIGN:5>K9OLD")]
        .into_iter()
        .enumerate()
    {
        adif.push_str(&format!(
            "<CALL:5>{call}<BAND:4>70cm<FREQ:7>436.795<MODE:2>FM<PROP_MODE:3>SAT\
             <SAT_NAME:5>SO-50<QSO_DATE:8>20251020<TIME_ON:6>12000{i}<LOTW_QSL_SENT:1>Y{own}<EOR>\n"
        ));
    }
    import(&engine, &adif);
    let offered = || {
        let rows = engine_lock(&engine).log_rows();
        tempo_app::station::lotw_sat_band_fixes(&rows).unwrap()
    };
    let both = ids(&engine, &["K1SAT", "K2SAT"]);
    assert_eq!(offered(), both, "premise: both are offered");
    let before = engine.stored_log();
    let fix = |say: LotwNoCallSay| {
        let mut files = Vec::new();
        let report = lotw_fix_sat_batch(&engine, both.clone(), say, |e, pick, say, wait| {
            lotw_upload_batch_answered(e, pick, say, wait, |_, args| {
                files.push(std::fs::read_to_string(args.last().unwrap()).unwrap());
                Ok((0, String::new()))
            })
        })
        .expect("answered");
        (report, files)
    };

    let (report, files) = fix(LotwNoCallSay::Ask);
    let asked = question(&engine, &["K1SAT"], 0);
    assert_eq!(report.no_call, Some(asked.clone()));
    assert!(files.is_empty());
    assert_eq!(engine.stored_log(), before, "nothing rewritten or unmarked");

    let (report, files) = fix(LotwNoCallSay::LeaveOut);
    assert_eq!((report.dispatched, report.left_no_call), (1, 1));
    assert!(record(&files[0], "K2SAT").is_some() && record(&files[0], "K1SAT").is_none());
    let left = *before.iter().find(|r| r.call == "K1SAT").as_ref().unwrap();
    assert_eq!(&row(&engine, "K1SAT"), left.as_ref(), "left as it was");
    assert_eq!(offered(), both[..1], "and still offered");

    let (report, files) = fix(LotwNoCallSay::Send(asked));
    assert_eq!((report.dispatched, report.left_no_call), (1, 0));
    let sent = record(&files[0], "K1SAT").expect("sent");
    assert!(sent.contains("<STATION_CALLSIGN:5>K2DEF"), "{sent}");
    assert!(sent.contains("<BAND:2>2m"), "corrected: {sent}");
    assert!(offered().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}
