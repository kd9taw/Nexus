//! The held contacts' journal (`pending_qso.json`) on the journals' own thread: a disk that does
//! not take the write holds up nothing that needs the Engine, a contact whose write was reported
//! done survives a kill, and every change to what is held reaches the file in the order it was
//! made, Remote's among them.

use super::*;
use crate::engine::remote_logging::CurrentQsoLogOutcome;
use crate::engine::tests::dec_snr;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// A scratch folder of the test's own.
fn scratch(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-held-{label}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Make `path` a FIFO. The one write opened on it waits, as on a disk that does not take it,
/// until [`release`].
fn stall(path: &Path) {
    let made = tempo_core::process::command("mkfifo")
        .arg(path)
        .status()
        .expect("mkfifo runs");
    assert!(made.success(), "premise: a FIFO to stall the write on");
}

/// Let the write stalled on `fifo` through, and hand back what it wrote. (It then fails at its
/// sync, as a write to a FIFO does.)
fn release(fifo: PathBuf) -> Receiver<String> {
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        let mut got = Vec::new();
        let mut reader = std::fs::File::open(&fifo).expect("open the FIFO for reading");
        let _ = std::io::Read::read_to_end(&mut reader, &mut got);
        let _ = std::fs::remove_file(&fifo);
        let _ = tx.send(String::from_utf8_lossy(&got).into_owned());
    });
    rx
}

/// An engine with the popup on, its held contacts kept in `dir`.
fn engine_in(dir: &Path) -> Engine {
    let mut e = Engine::new("K2DEF", "FN31", 0);
    e.settings.prompt_to_log = true;
    e.set_pending_qso_path(dir.join("pending_qso.json"));
    e.set_pending_msgs_path(dir.join("pending_msgs.json"));
    e
}

/// The contact with `call` completed on the air: their report, then their RR73.
fn complete(e: &mut Engine, call: &str, slot: u64) {
    e.call_station(call);
    e.ingest_decodes_for_test(&[dec_snr(&format!("K2DEF {call} -10"), -7)], slot);
    e.ingest_decodes_for_test(&[dec_snr(&format!("K2DEF {call} RR73"), -7)], slot + 2);
}

/// The calls a launch from `dir` would bring back into the popup.
fn brought_back(dir: &Path) -> Vec<String> {
    let mut e = Engine::new("K2DEF", "FN31", 0);
    if let Ok(text) = std::fs::read_to_string(dir.join("pending_qso.json")) {
        e.load_pending_qso_json(&text);
    }
    e.pending_logs
        .iter()
        .map(|h| h.record.call.clone())
        .collect()
}

/// ⛔ THE RADIO LOOP DOES NOT WAIT FOR THE DISK TO HOLD A CONTACT. It reads the decode that
/// completes the contact under the Engine lock, often during our own 73, and until it lets go of
/// the lock nothing can end the over: not Stop TX, not the over's own end. With the journal's
/// disk stalled, the contact is held and the lock let go at once.
#[test]
fn a_finished_contact_is_held_while_the_disk_does_not_answer() {
    let dir = scratch("stalled");
    let fifo = dir.join("pending_qso.json.tmp");
    stall(&fifo);
    let engine = Arc::new(Mutex::new(engine_in(&dir)));
    let (tx, rx) = channel();
    {
        let engine = Arc::clone(&engine);
        std::thread::spawn(move || {
            complete(&mut engine_lock(&engine), "W9XYZ", 1);
            let _ = tx.send(());
        });
    }
    // Observed first, asserted after the release: a red must not hang the suite.
    let held = rx.recv_timeout(Duration::from_secs(2)).is_ok();
    let shown = held.then(|| engine_lock(&engine).snapshot().pending_log.map(|q| q.call));
    let written = held.then(|| engine_lock(&engine).journal_mark());
    let wrote = release(fifo)
        .recv_timeout(Duration::from_secs(10))
        .expect("the contact's journal was waiting on the FIFO");
    assert!(
        held,
        "the Engine lock was held until the disk took the contact's journal"
    );
    assert_eq!(shown.flatten().as_deref(), Some("W9XYZ"), "in the popup");
    assert!(wrote.contains("W9XYZ"), "control: that write was stalled");
    written.unwrap().wait();
    let _ = std::fs::remove_dir_all(&dir);
}

/// Every change made while the disk stalls reaches the file, in the order it was made: two
/// contacts held, the first discarded.
#[test]
fn changes_made_while_the_disk_stalls_reach_the_journal_in_order() {
    let dir = scratch("order");
    let fifo = dir.join("pending_msgs.json.tmp");
    stall(&fifo);
    let mut e = engine_in(&dir);
    e.send_message("W1ABC", "hi"); // stalled: every journal write after it waits its turn
    complete(&mut e, "W9XYZ", 1);
    complete(&mut e, "K1ABC", 5);
    let key = e.pending_qso_log_key().unwrap();
    assert!(e.discard_pending_log(&key));
    let on_disk = brought_back(&dir);
    release(fifo)
        .recv_timeout(Duration::from_secs(10))
        .expect("stalled");
    e.journal_mark().wait();
    assert_eq!(brought_back(&dir), ["K1ABC"]);
    assert!(on_disk.is_empty(), "control: nothing was written before");
    let key = e.pending_qso_log_key().unwrap();
    assert!(e.discard_pending_log(&key));
    e.journal_mark().wait();
    assert!(!dir.join("pending_qso.json").exists(), "none is left");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Remote's hold is published through the same thread, behind the writes already on their way
/// and ahead of the later ones: an older write never lands over it, nor it over a newer one.
#[test]
fn remotes_publication_keeps_its_place_among_the_local_changes() {
    for discarded in [false, true] {
        let dir = scratch(if discarded { "remote-gone" } else { "remote" });
        let fifo = dir.join("pending_msgs.json.tmp");
        stall(&fifo);
        let mut e = engine_in(&dir);
        e.call_station("W9XYZ");
        e.ingest_decodes_for_test(&[dec_snr("K2DEF W9XYZ -10", -7)], 1);
        let CurrentQsoLogOutcome::Pending(write) = e.log_current_qso_for_sync() else {
            panic!("the contact must be held")
        };
        let prepared = write.prepare().unwrap();
        e.send_message("W1ABC", "hi"); // stalled
        let sync = e.publish_pending_qso_journal(prepared).unwrap();
        if discarded {
            let key = e.pending_qso_log_key().unwrap();
            assert!(e.discard_pending_log(&key), "discarded at the desk");
        } else {
            e.load_pending_qso(QsoRecord {
                call: "K1ABC".into(),
                ..e.pending_log().cloned().unwrap()
            });
        }
        let published = dir.join("pending_qso.json").exists();
        release(fifo)
            .recv_timeout(Duration::from_secs(10))
            .expect("stalled");
        sync.sync().expect("published");
        e.journal_mark().wait();
        let want: &[&str] = if discarded { &[] } else { &["W9XYZ", "K1ABC"] };
        assert_eq!(brought_back(&dir), want);
        assert!(!published, "it took its turn behind the stalled write");
        let left: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|f| f.ok()?.file_name().into_string().ok())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert!(left.is_empty(), "no temporary file is left: {left:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// A publication whose write fails is not reported as saved, and the contact stays held.
#[test]
fn remotes_publication_that_does_not_reach_the_disk_is_not_reported_saved() {
    let dir = scratch("remote-fails");
    let mut e = engine_in(&dir);
    e.call_station("W9XYZ");
    e.ingest_decodes_for_test(&[dec_snr("K2DEF W9XYZ -10", -7)], 1);
    let CurrentQsoLogOutcome::Pending(write) = e.log_current_qso_for_sync() else {
        panic!("the contact must be held")
    };
    let prepared = write.prepare().unwrap();
    // A folder in the journal's place: nothing can be renamed over it.
    std::fs::create_dir_all(dir.join("pending_qso.json").join("in the way")).unwrap();
    let sync = e.publish_pending_qso_journal(prepared).unwrap();
    assert!(sync.sync().is_err());
    assert_eq!(e.pending_log().map(|q| q.call.as_str()), Some("W9XYZ"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// A KILL AFTER THE WRITE IS REPORTED LOSES NOTHING. The child is this test binary run again for
/// this one test: it holds two contacts, waits as a command does, and is gone without another
/// instruction (no destructor, no exit path). A launch from its folder brings both back.
#[test]
fn a_kill_after_the_write_is_reported_loses_no_held_contact() {
    const DIR: &str = "NEXUS_HELD_JOURNAL_KILLED_IN";
    if let Some(dir) = std::env::var_os(DIR) {
        let mut e = engine_in(Path::new(&dir));
        complete(&mut e, "W9XYZ", 1);
        complete(&mut e, "K1ABC", 5);
        e.journal_mark().wait();
        std::process::abort();
    }
    let dir = scratch("killed");
    let me = format!(
        "{}::a_kill_after_the_write_is_reported_loses_no_held_contact",
        module_path!().split_once("::").map_or("", |(_, rest)| rest)
    );
    let out = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args([me.as_str(), "--exact", "--test-threads=1"])
        .env(DIR, &dir)
        .output()
        .expect("run this test binary again");
    assert!(!out.status.success(), "control: the child was cut off");
    assert_eq!(brought_back(&dir), ["W9XYZ", "K1ABC"]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// The contest's held uploads, the running activation and the record of exported activation files
/// the same way: none of them holds the lock while the disk stalls, and each is on disk once its
/// write is reported done.
#[test]
fn the_uploads_and_activation_files_are_kept_while_the_disk_does_not_answer() {
    type Change = fn(&mut Engine);
    let cases: [(&str, &str, &str, Change); 3] = [
        ("uploads.json", "uploads.json.part", "K1ABC", |e| {
            let mut s = e.settings().clone();
            s.fd_active = true;
            s.fd_class = "3A".into();
            s.fd_section = "WI".into();
            e.apply_settings(s);
            e.set_mode("fieldday-sp").expect("a current section");
            let adif =
                "<CALL:5>K1ABC<BAND:3>20m<MODE:2>CW<QSO_DATE:8>20261017<TIME_ON:6>120000<EOR>";
            e.log_qso(tempo_core::logbook::parse_adif(adif).remove(0));
        }),
        ("activation.json", "activation.json.tmp", "US-1234", |e| {
            e.set_activation("POTA", "US-1234", vec![])
                .expect("started");
        }),
        ("exports.json", "exports.json.tmp", "US-1234", |e| {
            e.note_activation_exported("US-1234", 1_767_225_600, None)
        }),
    ];
    let mut waited = Vec::new();
    for (file, tmp, holds, change) in cases {
        let dir = scratch(file);
        let fifo = dir.join(tmp);
        stall(&fifo);
        let mut e = engine_in(&dir);
        e.set_contest_held_uploads_path(dir.join("uploads.json"));
        e.set_activation_path(dir.join("activation.json"));
        e.set_pota_exports_path(dir.join("exports.json"));
        let engine = Arc::new(Mutex::new(e));
        let (tx, rx) = channel();
        {
            let engine = Arc::clone(&engine);
            std::thread::spawn(move || {
                change(&mut engine_lock(&engine));
                let _ = tx.send(());
            });
        }
        // Observed first, asserted after the release: a red must not hang the suite.
        let changed = rx.recv_timeout(Duration::from_secs(5)).is_ok();
        let wrote = release(fifo).recv_timeout(Duration::from_secs(10));
        if !changed {
            waited.push(file);
        }
        assert!(
            wrote.is_ok_and(|w| w.contains(holds)),
            "{file}: control: that write was stalled"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
    assert!(
        waited.is_empty(),
        "the Engine lock was held for the disk: {waited:?}"
    );
}
