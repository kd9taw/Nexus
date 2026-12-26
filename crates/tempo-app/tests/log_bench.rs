//! ★ SPEC-2 v3 §4.11: THE LOG PATH'S RELEASE BENCH (C19 Part D). Run by hand:
//! `cargo test -p tempo-app --release --test log_bench -- --ignored --nocapture`
//! (`LOG_BENCH_ROWS` sets the sizes, comma-separated; 150,000 and 500,000 by default).
//!
//! A real launch at each size — a `log.adi` of that many contacts converted into the store and
//! attached, as an operator's first launch after the upgrade does — and then every write path the
//! app makes, each through the entry point a command or the radio loop uses, on the engine a
//! command shares. What it measures is what §4.11 bounds:
//!
//! 1. **The engine's steady-state log memory**: the live Rust heap the attached log holds above
//!    the engine before it — at most 60 MiB at 150k contacts and 200 MiB at 500k. SQLite's page
//!    cache is its own allocator's and outside the count, as in tempo-core's `mirror_memory`.
//!    Asserted since the cut removed the log in memory ([`AFTER_THE_CUT`]).
//! 2. **No whole-log allocation per logged contact**: the largest single allocation one contact's
//!    log call makes on the calling thread, against a whole-log one (a pointer per contact), and
//!    the bytes it allocates, at each size.
//! 3. **No Engine-lock hold over 5 ms in any log path**: timed by a watcher thread that spins
//!    `try_lock` on the shared engine and times each run of "held". Its reading can be off either
//!    way by up to the longest it went without looking, which it reports as its blind spot: a
//!    hold that begins while it is not looking reads short, one that ends then reads long, and two
//!    holds with a gap it missed read as one.
//! 4. **The snapshot after a logged contact under 1 ms**, the median of 41: C13's acceptance
//!    (SPEC-2), carried here when C13's own bench was retired.
//!
//! Its own binary: the counting allocator counts the whole process, so nothing else runs beside
//! it. A bench, never a gate: it is `#[ignore]`d, and it prints everything it saw before it
//! asserts, so one bound failing does not hide the others.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ops::ControlFlow;
use std::sync::atomic::{AtomicIsize, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempo_app::engine::{engine_lock, Engine};
use tempo_app::logstore::{self, Freshness, READ_WAIT};
use tempo_app::logwrite;
use tempo_app::station::{LogFill, LotwSigned};
use tempo_core::logbook::sqlite::Resolved;
use tempo_core::logbook::{
    adif_header, adif_record, LogOp, QsoEdit, QsoRecord, UploadOutcome, UploadService, UploadStatus,
};

// The lock watcher, SQLite's heap and the load line, shared with src-tauri's query bench.
#[path = "support/lock_watch.rs"]
mod lock_watch;
use lock_watch::{keep_sqlite_statistics, load_line, sqlite_heap, Holds, Watcher};

/// The cut has removed the log in memory (SPEC-2 v3 C19), so every bound is asserted. Before
/// it, the attached log held every contact in memory beside the store, and the numbers were
/// reported, not held to their bounds.
const AFTER_THE_CUT: bool = true;

/// §4.11's bound on an Engine-lock hold in any log path.
const HOLD_BOUND: Duration = Duration::from_millis(5);

/// The one path held to no hold bound, reported only: a whole run's undo of more than
/// `CHUNK_ROWS` contacts is one transaction, and its hot index follows every contact it puts back
/// under the lock — O(run), 0.3 s at 150,000. It is refused, before any of that work, while the
/// radio transmits or the FT sequencer is armed (`loghistory::MUST_WAIT_FOR_TX`, asserted above
/// as the refused line, which IS held to the bound), so the radio loop never waits it out to key
/// or to unkey. The commit is not split across holds: that would undo the run in pieces.
const WAITS_FOR_TX: &str = "the purge undone (one transaction)";

/// C13's bound on the snapshot the radio loop takes after a contact is logged: the median of 41,
/// as C13's bench took it.
const SNAPSHOT_BOUND: Duration = Duration::from_millis(1);

// ── the counting allocator ──────────────────────────────────────────────────────────────────

struct Counting;

/// Live heap bytes, process-wide.
static LIVE: AtomicIsize = AtomicIsize::new(0);
/// Bytes allocated, and the largest single allocation, on a thread that asked to be counted
/// ([`on_this_thread`]) since the counters were last taken.
static HERE_BYTES: AtomicUsize = AtomicUsize::new(0);
static HERE_LARGEST: AtomicUsize = AtomicUsize::new(0);

thread_local! {
    /// Whether this thread's allocations are the ones being measured. Const-initialised and with
    /// no destructor, so reading it from inside the allocator never allocates.
    static HERE: Cell<bool> = const { Cell::new(false) };
}

fn took(size: usize) {
    LIVE.fetch_add(size as isize, Ordering::Relaxed);
    if HERE.try_with(Cell::get).unwrap_or(false) {
        HERE_BYTES.fetch_add(size, Ordering::Relaxed);
        HERE_LARGEST.fetch_max(size, Ordering::Relaxed);
    }
}

// SAFETY: every call is forwarded to `System` unchanged; the counters are plain atomics and a
// const thread-local, and never allocate.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            took(layout.size());
        }
        p
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc_zeroed(layout) };
        if !p.is_null() {
            took(layout.size());
        }
        p
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) };
        LIVE.fetch_sub(layout.size() as isize, Ordering::Relaxed);
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let p = unsafe { System.realloc(ptr, layout, new_size) };
        if !p.is_null() {
            // A growth is an allocation of the new size: a Vec over the whole log that grows is
            // exactly a whole-log allocation.
            LIVE.fetch_sub(layout.size() as isize, Ordering::Relaxed);
            took(new_size);
        }
        p
    }
}

#[global_allocator]
static COUNTING: Counting = Counting;

/// `f`, with the bytes it allocated on this thread and the largest single allocation among them.
fn on_this_thread<T>(f: impl FnOnce() -> T) -> (T, usize, usize) {
    HERE_BYTES.store(0, Ordering::Relaxed);
    HERE_LARGEST.store(0, Ordering::Relaxed);
    HERE.with(|h| h.set(true));
    let out = f();
    HERE.with(|h| h.set(false));
    (
        out,
        HERE_BYTES.load(Ordering::Relaxed),
        HERE_LARGEST.load(Ordering::Relaxed),
    )
}

// ── the log ─────────────────────────────────────────────────────────────────────────────────

const BANDS: [&str; 10] = [
    "160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m",
];
const MODES: [&str; 4] = ["FT8", "CW", "SSB", "FT4"];
const PREFIXES: [&str; 8] = ["W", "K", "N", "DL", "JA", "G", "VE", "PY"];

/// The call of station `station`: 50,000 of them, so a lifetime log works each many times.
fn call_of(station: usize) -> String {
    format!(
        "{}{}{}{}",
        PREFIXES[station % PREFIXES.len()],
        station % 10,
        ["AB", "XYZ", "CD", "EFG"][station / 10 % 4],
        station / 40
    )
}

/// A lifetime log of `n` contacts as an operator's `log.adi` holds them — the shape C13's hot
/// index bench built, with a note and a foreign tag most real rows carry, and a third of them
/// confirmed at LoTW.
fn log_text(n: usize) -> String {
    let tag = |name: &str, v: &str| format!("<{name}:{}>{v}", v.len());
    let mut s = adif_header();
    for i in 0..n {
        let when = 1_600_000_000u64 + i as u64 * 97;
        let (days, secs) = (when / 86_400, when % 86_400);
        let (y, m, d) = civil(days as i64);
        s.push_str(&tag("CALL", &call_of(i % 50_000)));
        s.push_str(&tag("QSO_DATE", &format!("{y:04}{m:02}{d:02}")));
        s.push_str(&tag(
            "TIME_ON",
            &format!("{:02}{:02}{:02}", secs / 3600, secs / 60 % 60, secs % 60),
        ));
        s.push_str(&tag("BAND", BANDS[i % BANDS.len()]));
        s.push_str(&tag("MODE", MODES[i / 3 % MODES.len()]));
        s.push_str(&tag("FREQ", "14.074000"));
        if i % 5 != 0 {
            let c = |k: usize| (b'A' + (k % 18) as u8) as char;
            s.push_str(&tag(
                "GRIDSQUARE",
                &format!("{}{}{}{}", c(i), c(i / 18), i % 10, i / 10 % 10),
            ));
        }
        s.push_str(&tag("RST_SENT", "-10"));
        s.push_str(&tag("RST_RCVD", "-12"));
        s.push_str(&tag("COMMENT", "tnx for the contact, 73"));
        if i % 3 == 0 {
            s.push_str(&tag("LOTW_QSL_RCVD", "Y"));
        }
        s.push_str(&tag("APP_OTHERLOG_ID", &format!("{i:08}")));
        s.push_str("<EOR>\n");
    }
    s
}

/// The proleptic Gregorian date of `days` since 1970-01-01 (Howard Hinnant's `civil_from_days`).
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// A contact the log does not hold yet, the `k`th.
fn fresh(k: usize) -> QsoRecord {
    let call = format!("ZZ{k}NEW");
    let mut lb = tempo_core::logbook::Logbook::new();
    lb.import_adif(&format!(
        "{}<CALL:{}>{call}<BAND:3>20m<MODE:3>FT8<FREQ:9>14.074000<QSO_DATE:8>20300101\
         <TIME_ON:6>{:02}{:02}00<GRIDSQUARE:4>FN31<EOR>",
        adif_header(),
        call.len(),
        k / 60 % 24,
        k % 60
    ));
    QsoRecord::clone(&lb.records()[0])
}

/// Every `stride`th row of the log, read with the lock released as every reader reads it.
fn rows_every(engine: &Mutex<Engine>, stride: usize) -> Vec<QsoRecord> {
    let rows = engine_lock(engine).log_rows();
    let (mut out, mut i) = (Vec::new(), 0usize);
    rows.each_record(READ_WAIT, &mut |r| {
        if i % stride == 0 {
            out.push(r.clone());
        }
        i += 1;
        ControlFlow::Continue(())
    })
    .expect("the log reads");
    out
}

/// Wait, with the lock released, until the store holds every change made so far.
fn settle(engine: &Mutex<Engine>) {
    let started = Instant::now();
    loop {
        let rows = engine_lock(engine).log_rows();
        let (_, fresh) = rows.count().expect("the log reads");
        if matches!(fresh, Freshness::Current) {
            return;
        }
        assert!(
            started.elapsed() < BEHIND,
            "the store's writer is still behind after {BEHIND:?}: is the machine loaded?"
        );
    }
}

/// How long the bench waits for the store's writer before it gives up. A bench, not a gate, and
/// run on a machine that may be busy: a change is not in doubt because the disk is slow, only
/// the bench's numbers are, so it waits rather than fail on the first slow flush.
const BEHIND: Duration = Duration::from_secs(600);

/// A report restating `rows` with `extra` tags on each.
fn restating(rows: &[QsoRecord], extra: &str) -> String {
    let mut s = adif_header();
    for r in rows {
        s.push_str(&adif_record(r).replace("<EOR>", &format!("{extra}<EOR>")));
    }
    s
}

/// The process's resident memory now, in bytes, with its peak set back to it (Linux; 0 where
/// `/proc` has no answer). [`peak_above`] then reads how far the peak rose past it.
fn resident() -> u64 {
    let _ = std::fs::write("/proc/self/clear_refs", "5");
    proc_status("VmRSS:")
}

/// How far the process's peak resident memory has risen above `rss` ([`resident`]).
fn peak_above(rss: u64) -> u64 {
    proc_status("VmHWM:").saturating_sub(rss)
}

fn proc_status(key: &str) -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            let line = s.lines().find(|l| l.starts_with(key))?.to_string();
            line.split_whitespace().nth(1)?.parse::<u64>().ok()
        })
        .map_or(0, |kib| kib * 1024)
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

fn mib(bytes: isize) -> f64 {
    bytes as f64 / (1024.0 * 1024.0)
}

// ── the bench ───────────────────────────────────────────────────────────────────────────────

/// What one size measured: its memory, its per-contact allocations, and each path's longest
/// Engine-lock hold — and what broke a bound, in words.
fn bench(n: usize) -> Vec<String> {
    let mut broken = Vec::new();
    let dir = std::env::temp_dir().join(format!("nexus-log-bench-{n}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("a scratch folder");
    let log_path = dir.join("log.adi");
    std::fs::write(&log_path, log_text(n)).expect("the log written");

    // The launch: the engine first, so its own allocations are the baseline, then the store.
    let mut engine = Engine::new("KD9TAW", "EN52", 0);
    engine.set_dxcc_resolver(|call| {
        let base = tempo_core::message::base_call(call);
        (base.len() >= 3).then(|| base[..2].to_string())
    });
    let (base, sqlite_base) = (LIVE.load(Ordering::SeqCst), sqlite_heap());
    let started = Instant::now();
    let opened = logstore::open(&log_path, Arc::new(|_| Resolved::default()), None)
        .expect("the store opens");
    engine.attach_log_store(opened);
    let launch = started.elapsed();
    let shared = Arc::new(Mutex::new(engine));
    settle(&shared);
    let _ = engine_lock(&shared).snapshot();
    let memory = LIVE.load(Ordering::SeqCst) - base;
    let sqlite = sqlite_heap().map(|now| now - sqlite_base.unwrap_or(0));
    let bound = if n <= 150_000 { 60.0 } else { 200.0 };
    println!(
        "LOG_BENCH rows={n} launch={:.1}s steady-state engine log memory: Rust heap {:.1} MiB, \
         SQLite's heap {} (the bound, {bound} MiB at this size, {})",
        launch.as_secs_f64(),
        mib(memory),
        sqlite.map_or("not counted: its statistics are off".into(), |b| format!(
            "{:.1} MiB",
            mib(b as isize)
        )),
        if AFTER_THE_CUT {
            "asserted"
        } else {
            "asserted after the cut"
        }
    );
    if AFTER_THE_CUT && mib(memory) > bound {
        broken.push(format!("{n} rows: the log holds {:.1} MiB", mib(memory)));
    }

    let watcher = Watcher::start(&shared);
    let mut holds: Vec<(&str, Holds)> = Vec::new();
    let mut hold = |path: &'static str, watcher: &Watcher| {
        holds.push((path, watcher.holds()));
    };

    // Logged contacts: the funnel every log path passes through, under the lock as the radio loop
    // and the commands hold it.
    let whole_log = 8 * n;
    let (mut largest, mut bytes) = (0usize, Vec::new());
    let _ = watcher.longest();
    for k in 0..200 {
        let rec = fresh(k);
        let ((), b, l) = on_this_thread(|| engine_lock(&shared).log_qso(rec));
        largest = largest.max(l);
        bytes.push(b);
    }
    hold("log a contact (the FT and manual funnel)", &watcher);
    bytes.sort_unstable();
    println!(
        "  per logged contact: median {} B, largest single allocation {} B (a whole-log one is {} \
         B)",
        bytes[bytes.len() / 2],
        largest,
        whole_log
    );
    if AFTER_THE_CUT && largest >= whole_log {
        broken.push(format!(
            "{n} rows: a logged contact made a {largest} B allocation, a whole log's worth"
        ));
    }
    let started = Instant::now();
    settle(&shared);
    println!(
        "  the store's writer took {:.2} s more to hold the 200 contacts",
        started.elapsed().as_secs_f64()
    );

    for _ in 0..5 {
        let _ = engine_lock(&shared).snapshot();
    }
    hold("a snapshot", &watcher);
    // C13's acceptance: a contact logged, then the snapshot the radio loop takes next, timed
    // whole, 41 times. The band carries no decodes here (the decode path is not reachable from a
    // test outside the crate), so this is the log's side of the snapshot, the side C13 moved off
    // the log in memory.
    let mut after_contact = Vec::new();
    for k in 0..41 {
        engine_lock(&shared).log_qso(fresh(1_000 + k));
        let started = Instant::now();
        let _ = engine_lock(&shared).snapshot();
        after_contact.push(started.elapsed());
    }
    hold("a logged contact and the snapshot after it", &watcher);
    after_contact.sort_unstable();
    let median = after_contact[after_contact.len() / 2];
    println!(
        "  the snapshot after a logged contact: median {:.3} ms, longest {:.3} ms (the bound, {:.0} \
         ms on the median, {})",
        ms(median),
        ms(after_contact[after_contact.len() - 1]),
        ms(SNAPSHOT_BOUND),
        if AFTER_THE_CUT {
            "asserted"
        } else {
            "asserted after the cut"
        }
    );
    if AFTER_THE_CUT && median > SNAPSHOT_BOUND {
        broken.push(format!(
            "{n} rows: the snapshot after a logged contact took {:.3} ms (the median of 41)",
            ms(median)
        ));
    }
    // C13's bench's last case: a snapshot while a QSO is under way with a partner who sent no
    // grid, which asks the log for the grid it last logged for them. Starting the QSO is a path
    // of its own, timed first: its hold is not the snapshot's, and the watcher reads locks taken
    // back to back as one hold.
    engine_lock(&shared).call_station("QQ9NOGRID");
    hold("starting a QSO (working a station)", &watcher);
    for _ in 0..5 {
        let _ = engine_lock(&shared).snapshot();
    }
    hold("a snapshot during a QSO (a partner with no grid)", &watcher);

    // By id: the commands' planned changes, one row each.
    let picked = rows_every(&shared, (n / 200).max(1));
    let id = |i: usize| {
        picked[i % picked.len()]
            .id
            .expect("every row carries an id")
    };
    let wait = |d: logstore::Durability| d.wait(BEHIND).expect("on disk");
    for i in 0..5 {
        let (made, d) = logwrite::change_ops(
            &shared,
            id(i),
            None,
            &[LogOp::MarkQslCard {
                id: id(i),
                received: true,
                date_unix: 1_700_000_000,
            }],
            "card",
        );
        made.expect("reads").expect("made");
        wait(d);
    }
    hold("a QSL card mark by id", &watcher);
    for i in 5..10 {
        let (made, d) = logwrite::change_ops(
            &shared,
            id(i),
            None,
            &[logwrite::qsl_sent(
                id(i),
                Some(tempo_core::logbook::QslVia::Bureau),
            )],
            "sent",
        );
        made.expect("reads").expect("made");
        wait(d);
    }
    hold("a QSL-sent mark by id", &watcher);
    for i in 10..15 {
        let op = LogOp::SetSatTag {
            id: id(i),
            sat_name: Some("RS-44".into()),
        };
        let (made, d) = logwrite::change_ops(&shared, id(i), None, &[op], "sat");
        made.expect("reads").expect("made");
        wait(d);
    }
    hold("a satellite tag by id", &watcher);
    for r in picked.iter().skip(15).take(5) {
        let id = r.id.expect("an id");
        let (key, mut edit) = (QsoEdit::project(r).key(), QsoEdit::project(r));
        edit.comment = Some("edited".into());
        let (made, d) = logwrite::edit_row(&shared, id, &key, &edit);
        made.expect("reads").expect("made");
        wait(d);
    }
    hold("the Logbook form's edit by id", &watcher);
    for r in picked.iter().skip(20).take(5) {
        let id = r.id.expect("an id");
        let key = QsoEdit::project(r).key();
        let (made, d) = logwrite::update_row(
            &shared,
            id,
            &key,
            |row| QsoRecord {
                comment: Some("corrected".into()),
                ..row.clone()
            },
            |_, _| (),
        );
        made.expect("reads").expect("made").expect("changed");
        wait(d);
    }
    hold("a correction of a found row", &watcher);
    for i in 25..30 {
        let (made, d) =
            logwrite::change_ops(&shared, id(i), None, &[LogOp::Delete(id(i))], "delete");
        made.expect("reads").expect("made");
        wait(d);
    }
    hold("a delete by id", &watcher);

    // The stamps and the fills.
    for r in picked.iter().skip(30).take(5) {
        let status = UploadStatus {
            outcome: UploadOutcome::Accepted,
            when_unix: 1_900_000_000,
            detail: None,
        };
        let (_, d) = logwrite::stamp_push(&shared, r, UploadService::Qrz, status);
        wait(d);
    }
    hold("a connector's upload stamp", &watcher);
    let batch: Vec<QsoRecord> = picked.iter().skip(35).take(100).cloned().collect();
    let signed: Vec<LotwSigned> = batch.iter().filter_map(LotwSigned::of).collect();
    let status = UploadStatus {
        outcome: UploadOutcome::Pending,
        when_unix: 1_900_000_100,
        detail: None,
    };
    let (_, d) = logwrite::stamp_lotw_batch(&shared, &signed, &status);
    wait(d);
    hold("a LoTW batch's stamps (100 contacts)", &watcher);
    let fills: Vec<LogFill> = picked
        .iter()
        .skip(40)
        .take(logwrite::FILL_CHUNK)
        .filter_map(|r| {
            Some(LogFill {
                id: r.id?,
                country: Some("Filled".into()),
                state: None,
            })
        })
        .collect();
    logwrite::fill(&shared, &fills, 1).expect("the fill job writes");
    settle(&shared);
    hold("the fill job's chunk", &watcher);

    // The history: one change undone by its entry, and the fill chunk's run undone whole.
    let edited = picked[16].id.expect("an id");
    let last = tempo_app::loghistory::history_of(&shared, edited)
        .expect("the history reads")
        .last()
        .expect("the edit above is recorded")
        .seq;
    let (undone, d) = tempo_app::loghistory::undo_entry(&shared, last);
    undone.expect("undone");
    wait(d);
    hold("an undo of one change", &watcher);
    let run = tempo_app::loghistory::latest_run(
        &shared,
        Some(tempo_core::logbook::history::Source::Fill),
    )
    .expect("reads")
    .expect("the fill chunk's run");
    let started = Instant::now();
    let (undone, d) = tempo_app::loghistory::undo_run(&shared, &run.run);
    let undone = undone.expect("undone");
    wait(d);
    println!(
        "  the fill chunk's run undone whole: {} contacts in {:.2} s, until on disk",
        undone.changed,
        started.elapsed().as_secs_f64()
    );
    hold(
        "an undo of a run (the fill job's chunk, one transaction)",
        &watcher,
    );

    // The bulk changes, on the rows of the calls they bring.
    let some = rows_every(&shared, (n / 100).max(1));
    let text = restating(&some, "<QSL_RCVD:1>Y") + &adif_record(&fresh(9_000));
    let (made, d) = logwrite::import_adif(&shared, &text);
    made.expect("the import is made");
    wait(d);
    hold("an import (100 restated, one new)", &watcher);
    let (made, d) = logwrite::merge_lotw_report(&shared, &restating(&some, "<LOTW_QSL_RCVD:1>Y"));
    made.expect("the report merges");
    wait(d);
    hold("a LoTW confirmation report (100 contacts)", &watcher);
    let (made, d) =
        logwrite::merge_qrz_report(&shared, &restating(&some, "<APP_QRZLOG_STATUS:1>C"));
    made.expect("the download merges");
    wait(d);
    hold("QRZ's download (100 contacts)", &watcher);
    let (made, d) =
        logwrite::import_pota_log(&shared, &restating(&some, "<SIG:4>POTA<SIG_INFO:6>K-0001"));
    made.expect("the stamps are made");
    wait(d);
    hold("a pota.app export's park stamps (100 contacts)", &watcher);
    // The LoTW batch's rows: the report merge above confirmed the others, and an own-QSO report
    // promotes only a contact not confirmed yet.
    let (made, d) = logwrite::merge_lotw_own_echo(&shared, &restating(&batch, ""), 1_900_000_200);
    made.expect("the report merges");
    wait(d);
    hold("LoTW's own-QSO report (100 contacts)", &watcher);
    let started = Instant::now();
    let (made, d) = logwrite::mark_lotw_uploaded_all(&shared, 1_900_000_300);
    let declared = made.expect("the declaration is made");
    wait(d);
    println!(
        "  \"already uploaded\" declared {declared} contacts in {:.1} s, until the last is on disk",
        started.elapsed().as_secs_f64()
    );
    hold(
        "\"already uploaded\" (every contact owed to LoTW)",
        &watcher,
    );
    // The fill job over the whole log, as the first launch after an update runs it while every
    // screen is loading: every contact the resolver places and the log holds without a country.
    // A new version, since the fill path above stamped version 1.
    let started = Instant::now();
    let run = tempo_app::logfill::fill_log_store(
        &shared,
        2,
        &|call: &str| {
            let base = tempo_core::message::base_call(call);
            (base.len() >= 3).then(|| base[..2].to_string())
        },
        &|_: &str, _: Option<&str>| None::<String>,
        &|_: &str| true,
    )
    .expect("the fill job runs");
    settle(&shared);
    println!(
        "  the fill job over the whole log filled {} of {} contacts lacking a field in {:.1} s, \
         until the last is on disk",
        run.filled,
        run.lacking,
        started.elapsed().as_secs_f64()
    );
    hold(
        "the fill job over the whole log (the first launch after an update)",
        &watcher,
    );

    // What the store holds on disk by now, its history included.
    let size = |name: &str| std::fs::metadata(dir.join(name)).map_or(0, |m| m.len());
    println!(
        "  the store on disk before the purge: {:.1} MiB (and {:.1} MiB of write-ahead log)",
        size("log.sqlite3") as f64 / 1_048_576.0,
        size("log.sqlite3-wal") as f64 / 1_048_576.0,
    );

    // Last, since it ends the log: the purge, through the command's own entry point — made
    // under the lock with its changes' tickets collected, and waited for with the lock released —
    // and what the engine's log holds once it is done.
    let rss = resident();
    let started = Instant::now();
    let (removed, d) = engine_lock(&shared).with_log_tickets(|e| e.clear_logbook());
    wait(d);
    settle(&shared);
    let purged = started.elapsed();
    let purge_peak = peak_above(rss);
    hold("the purge", &watcher);
    println!(
        "  purged {removed} contacts in {:.1} s, until on disk; the engine's log then holds {:.1} \
         MiB of Rust heap; the process's peak resident memory rose {:.0} MB",
        purged.as_secs_f64(),
        mib(LIVE.load(Ordering::SeqCst) - base),
        purge_peak as f64 / 1e6
    );

    // And the purge undone: every contact put back from its history, in one transaction.
    let run = tempo_app::loghistory::latest_run(
        &shared,
        Some(tempo_core::logbook::history::Source::Operator),
    )
    .expect("reads")
    .expect("the purge's run");
    // The QSO started above armed transmit: an undo this large waits until it is off, and is
    // refused, changing nothing, while it is on — the radio loop needs the lock to key and unkey.
    let (refused, _) = tempo_app::loghistory::undo_run(&shared, &run.run);
    assert_eq!(
        refused,
        Err(tempo_app::loghistory::MUST_WAIT_FOR_TX.to_string()),
        "refused while transmit is armed"
    );
    hold(
        "the purge's undo, refused while transmit is armed",
        &watcher,
    );
    engine_lock(&shared).set_tx_enabled(false);
    let rss = resident();
    let started = Instant::now();
    let (undone, d) = tempo_app::loghistory::undo_run(&shared, &run.run);
    let undone = undone.expect("undone");
    wait(d);
    settle(&shared);
    println!(
        "  the purge undone: {} contacts back in {:.1} s, until on disk; the process's peak \
         resident memory rose {:.0} MB",
        undone.changed,
        started.elapsed().as_secs_f64(),
        peak_above(rss) as f64 / 1e6
    );
    hold(WAITS_FOR_TX, &watcher);
    drop(watcher);

    println!(
        "  longest Engine-lock hold, by path (the bound is {:.0} ms), with how many holds the \
         watcher saw, the mean time between its looks, and the longest it did not look (a hold \
         can read short or long by up to that):",
        ms(HOLD_BOUND)
    );
    for (path, h) in &holds {
        let over = h.longest > HOLD_BOUND && *path != WAITS_FOR_TX;
        println!(
            "    {:>9.3} ms  {path}{}  [{} holds, a look every {:.0} ns, blind at most {:.3} ms]",
            ms(h.longest),
            if over {
                "  ← over"
            } else if *path == WAITS_FOR_TX {
                "  (waits for transmit off: not bounded)"
            } else {
                ""
            },
            h.holds,
            h.period.as_nanos(),
            ms(h.blind)
        );
        if AFTER_THE_CUT && over {
            broken.push(format!(
                "{n} rows: {path} held the Engine lock {:.3} ms",
                ms(h.longest)
            ));
        }
    }
    drop(shared);
    let _ = std::fs::remove_dir_all(&dir);
    broken
}

#[test]
#[ignore = "a release-build bench, run by hand"]
fn the_log_path_bench() {
    keep_sqlite_statistics();
    println!("{}", load_line("LOG_BENCH"));
    let sizes: Vec<usize> = std::env::var("LOG_BENCH_ROWS")
        .unwrap_or_else(|_| "150000,500000".into())
        .split(',')
        .map(|s| s.trim().parse().expect("a row count"))
        .collect();
    let broken: Vec<String> = sizes.into_iter().flat_map(bench).collect();
    assert!(
        broken.is_empty(),
        "§4.11's bounds, broken:\n  {}",
        broken.join("\n  ")
    );
}

/// The instruments, held to what they measure. The counting allocator: a Vec over the whole log,
/// made on this thread, is the largest allocation and counts every byte; one made on another
/// thread is not this thread's.
#[test]
fn the_instruments_see_what_they_measure() {
    // SQLite's heap: initialised before anything opens the logbook, its statistics stay on, and
    // the store in memory an engine starts on is counted.
    keep_sqlite_statistics();

    let n = 100_000usize;
    let (v, bytes, largest) = on_this_thread(|| vec![0u64; n]);
    assert_eq!(largest, 8 * n, "the whole-log allocation is the largest");
    assert!(bytes >= 8 * n);
    drop(v);
    let (_, bytes, largest) = on_this_thread(|| {
        std::thread::spawn(move || vec![0u64; n].len())
            .join()
            .expect("the thread ran")
    });
    assert!(
        largest < 8 * n && bytes < 8 * n,
        "another thread's allocation is not this thread's: {largest} B, {bytes} B"
    );

    // The watcher: a hold is seen, once, at least as long as it was from the look that found it,
    // and no longer than the time it was all done in.
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    assert!(
        sqlite_heap().is_some_and(|b| b > 0),
        "SQLite's heap is counted: {:?}",
        sqlite_heap()
    );
    let watcher = Watcher::start(&engine);
    let _ = watcher.holds();
    let started = Instant::now();
    {
        let _held = engine_lock(&engine);
        // The 20 ms are counted from there: before it the watcher is blind to the hold.
        watcher.wait_until_seen(true);
        std::thread::sleep(Duration::from_millis(20));
    }
    let seen = watcher.holds();
    let whole = started.elapsed();
    assert!(
        seen.longest >= Duration::from_millis(20) && seen.longest <= whole,
        "a 20 ms hold, seen as {:?} in {whole:?}",
        seen.longest
    );
    assert_eq!(seen.holds, 1, "one hold");
    assert!(
        seen.period > Duration::ZERO && seen.blind >= seen.period,
        "it looked, and says how often: every {:?}, blind at most {:?}",
        seen.period,
        seen.blind
    );
    assert!(
        watcher.longest() < Duration::from_millis(1),
        "and nothing held since"
    );
}
