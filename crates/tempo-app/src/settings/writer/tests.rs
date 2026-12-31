use super::*;
use crate::engine::{engine_lock, engine_try_lock, Engine};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering::SeqCst};
use std::sync::mpsc;

/// A scratch folder, removed with the test.
struct Dir(PathBuf);

impl Dir {
    fn new(tag: &str) -> Dir {
        let p = std::env::temp_dir().join(format!(
            "nexus-settings-writer-{tag}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        Dir(p)
    }

    fn settings(&self) -> PathBuf {
        self.0.join("settings.json")
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Settings carrying `n` in a field no load migrates, so a file names the snapshot it holds.
fn marked(n: u64) -> Settings {
    Settings {
        qrz_last_sync_unix: n,
        ..Settings::default()
    }
}

/// Which snapshot the file at `path` holds.
fn on_disk(path: &Path) -> u64 {
    Settings::load(path).qrz_last_sync_unix
}

/// Run `f` holding the Engine lock's count, as every command holds it while it hands a snapshot
/// over: the precondition `queue` and `save_now` assert. These writer tests hand over marked
/// copies rather than an Engine's settings, so they take the count alone
/// ([`tempo_core::logbook::io_fence::EngineHeld`], the token every `EngineGuard` carries); the race
/// tests take a real `EngineGuard`. Never around a flush or a ticket's wait, which assert the
/// opposite.
fn locked<T>(f: impl FnOnce() -> T) -> T {
    let _held = tempo_core::logbook::io_fence::EngineHeld::acquired();
    f()
}

/// What a recording write saw: the snapshot each write carried, in the order the writes started,
/// and the most writes that were ever on the file at once.
#[derive(Default)]
struct Recorder {
    started: Mutex<Vec<u64>>,
    in_flight: AtomicUsize,
    most: AtomicUsize,
}

impl Recorder {
    fn started(&self) -> Vec<u64> {
        lock(&self.started).clone()
    }
}

/// A write that records itself, is held for `delay(snapshot)` — the injected slow disk — and is
/// then made by [`Settings::save`], exactly as the app's.
fn recording(delay: impl Fn(u64) -> Duration + Send + Sync + 'static) -> (Write, Arc<Recorder>) {
    let rec = Arc::new(Recorder::default());
    let r = Arc::clone(&rec);
    let write: Write = Arc::new(move |s: &Settings, p: &Path| {
        let now = r.in_flight.fetch_add(1, SeqCst) + 1;
        r.most.fetch_max(now, SeqCst);
        lock(&r.started).push(s.qrz_last_sync_unix);
        std::thread::sleep(delay(s.qrz_last_sync_unix));
        let out = s.save(p);
        r.in_flight.fetch_sub(1, SeqCst);
        out
    });
    (write, rec)
}

/// A gate a write waits at until the test opens it: the writer held mid-write, its file lock with it.
struct Gate {
    shut: Mutex<bool>,
    opened: Condvar,
}

impl Gate {
    fn shut() -> Arc<Gate> {
        Arc::new(Gate {
            shut: Mutex::new(true),
            opened: Condvar::new(),
        })
    }

    fn pass(&self) {
        let mut shut = lock(&self.shut);
        while *shut {
            shut = self
                .opened
                .wait(shut)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn open(&self) {
        *lock(&self.shut) = false;
        self.opened.notify_all();
    }
}

/// Opens its gate when it drops. Declared after the writer, it drops first when a test fails, so
/// a write still held at the gate is let go before the writer's own drop waits for its thread:
/// a red test fails, it never hangs.
struct OpenOnDrop(Arc<Gate>);

impl Drop for OpenOnDrop {
    fn drop(&mut self) {
        self.0.open();
    }
}

/// A write of snapshot `held` waits at `gate` and says so on the returned channel; every write is
/// recorded, and one of snapshot `fails` fails the way a full disk does.
fn gated(held: u64, fails: u64) -> (Write, Arc<Gate>, mpsc::Receiver<()>, Arc<Recorder>) {
    let gate = Gate::shut();
    let (reached, at_gate) = mpsc::channel();
    let rec = Arc::new(Recorder::default());
    let (g, r) = (Arc::clone(&gate), Arc::clone(&rec));
    let write: Write = Arc::new(move |s: &Settings, p: &Path| {
        let n = s.qrz_last_sync_unix;
        lock(&r.started).push(n);
        if n == held {
            let _ = reached.send(());
            g.pass();
        }
        if n == fails {
            return Err(io::Error::new(
                io::ErrorKind::StorageFull,
                "the disk is full",
            ));
        }
        s.save(p)
    });
    (write, gate, at_gate, rec)
}

/// A writer nothing is queued on starts no thread — Remote's saves reach every path they are
/// given through [`SettingsWriter::of`], and none of those may leave a thread behind — has nothing
/// to flush, and is the same writer every time its file is named.
#[test]
fn a_writer_never_queued_on_starts_no_thread() {
    let d = Dir::new("idle");
    let w = SettingsWriter::of(&d.settings());
    assert!(
        w.flush(Duration::ZERO) == Flushed::Saved,
        "nothing handed over, nothing to wait for"
    );
    locked(|| w.save_now(&marked(3))).expect("a synchronous save");
    assert_eq!(on_disk(&d.settings()), 3);
    assert!(
        w.thread.get().is_none(),
        "a synchronous save starts no thread"
    );
    assert!(
        Arc::ptr_eq(&w, &SettingsWriter::of(&d.settings())),
        "one writer per file"
    );
}

/// ⛔ THE ORDERING PRECONDITION, CHECKED. A snapshot is numbered as it is handed over, so it must
/// be handed over holding the Engine lock it was taken under: one handed over after that lock was
/// let go can be numbered after a newer one and win, and the newer value is gone from the disk.
/// A debug build refuses a `queue` made without the lock…
#[cfg(debug_assertions)]
#[test]
#[should_panic(expected = "settings writer: queue without the Engine lock")]
fn a_queue_without_the_engine_lock_is_refused() {
    let d = Dir::new("unlocked-queue");
    let w = SettingsWriter::new(d.settings(), Arc::new(Settings::save));
    w.queue(marked(1), |_| {});
}

/// …and a `save_now` made without it, which numbers the same way and supersedes the waiting
/// snapshot on the strength of its number.
#[cfg(debug_assertions)]
#[test]
#[should_panic(expected = "settings writer: save_now without the Engine lock")]
fn a_save_now_without_the_engine_lock_is_refused() {
    let d = Dir::new("unlocked-save");
    let w = SettingsWriter::new(d.settings(), Arc::new(Settings::save));
    let _ = w.save_now(&marked(1));
}

/// Eight threads make 25 changes each to a real Engine, every one under its lock (an
/// `EngineGuard`, as every command takes it), and hand the Engine's settings over before they let
/// go of it. Once `settle` returns, the file must hold the newest change.
fn race(hand_over: &(dyn Fn(Settings) + Sync), settle: &dyn Fn(), path: &Path) {
    let engine = Mutex::new(Engine::new("KD9TAW", "EN52", 0));
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| {
                for _ in 0..25 {
                    let mut eng = engine_lock(&engine);
                    let next = eng.settings().qrz_last_sync_unix + 1;
                    eng.set_qrz_sync_cursor(crate::settings::QRZ_STATION_BOOK, 0, next);
                    hand_over(eng.settings().clone());
                }
            });
        }
    });
    settle();
    let newest = engine_lock(&engine).settings().qrz_last_sync_unix;
    assert_eq!(newest, 200, "premise: every change was made");
    let file = on_disk(path);
    assert_eq!(
        file, newest,
        "lost update: the file holds change {file}, the Engine has made {newest}"
    );
}

/// ★ NO LOST UPDATE: concurrent changes, each handed over under the lock, leave the newest on the
/// disk — through a slow disk, with one write on the file at a time.
#[test]
fn concurrent_changes_leave_the_newest_on_the_disk() {
    let d = Dir::new("race");
    let (write, rec) = recording(|n| Duration::from_micros(200 + (n % 7) * 300));
    let w = SettingsWriter::new(d.settings(), write);
    let failures = Arc::new(AtomicUsize::new(0));
    race(
        &|s| {
            let failures = Arc::clone(&failures);
            w.queue(s, move |_| {
                failures.fetch_add(1, SeqCst);
            });
        },
        &|| assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved),
        &d.settings(),
    );
    assert_eq!(failures.load(SeqCst), 0, "no write failed");
    assert_eq!(rec.most.load(SeqCst), 1, "one write on the file at a time");
}

/// The race's check can fail: a single writer that holds every snapshot and then writes them
/// newest first — out of order — leaves the oldest on the disk, and the check names it.
#[test]
#[should_panic(expected = "lost update")]
fn the_race_check_catches_an_out_of_order_writer() {
    let d = Dir::new("race-control");
    let held = Mutex::new(Vec::new());
    race(
        &|s| lock(&held).push(s),
        &|| {
            for s in lock(&held).drain(..).rev() {
                s.save(&d.settings()).unwrap();
            }
        },
        &d.settings(),
    );
}

/// ★ A SLOW DISK NEVER LANDS AN OLDER SNAPSHOT AFTER A NEWER ONE. The older a snapshot, the longer
/// its write takes (40 ms down to 2) — the delays that land writes out of order when they run side
/// by side — and a synchronous save, Remote's, cuts in halfway.
#[test]
fn a_slow_writer_never_lands_an_older_snapshot_after_a_newer_one() {
    let d = Dir::new("order");
    let (write, rec) = recording(|n| Duration::from_millis(42u64.saturating_sub(2 * n).max(2)));
    let w = SettingsWriter::new(d.settings(), write);
    for n in 1..=20 {
        if n == 10 {
            locked(|| w.save_now(&marked(n))).expect("the synchronous save");
        } else {
            locked(|| w.queue(marked(n), |_| {}));
        }
    }
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    let started = rec.started();
    assert!(
        started.windows(2).all(|p| p[0] < p[1]),
        "every write carries a newer snapshot than the one before it: {started:?}"
    );
    assert_eq!(started.last(), Some(&20), "the newest is written last");
    assert_eq!(on_disk(&d.settings()), 20);
    assert_eq!(rec.most.load(SeqCst), 1, "one write on the file at a time");
}

/// The same four threads at a time, mixing queued snapshots with synchronous saves under one lock,
/// as the commands and Remote do under the Engine lock: whichever reaches the file first, nothing
/// older is ever written after something newer, and the newest ends on the disk.
#[test]
fn synchronous_saves_and_queued_snapshots_land_in_order() {
    let d = Dir::new("mixed");
    let (write, rec) = recording(|n| Duration::from_micros((n % 5) * 400));
    let w = SettingsWriter::new(d.settings(), write);
    let engine = Mutex::new(Engine::new("KD9TAW", "EN52", 0));
    std::thread::scope(|scope| {
        for t in 0..4u64 {
            let (w, engine) = (&w, &engine);
            scope.spawn(move || {
                for i in 0..50u64 {
                    let mut eng = engine_lock(engine);
                    let next = eng.settings().qrz_last_sync_unix + 1;
                    eng.set_qrz_sync_cursor(crate::settings::QRZ_STATION_BOOK, 0, next);
                    if (i + t) % 3 == 0 {
                        w.save_now(eng.settings()).expect("the synchronous save");
                    } else {
                        w.queue(eng.settings().clone(), |_| {});
                    }
                }
            });
        }
    });
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    let started = rec.started();
    assert!(
        started.windows(2).all(|p| p[0] < p[1]),
        "every write carries a newer snapshot than the one before it: {started:?}"
    );
    assert_eq!(on_disk(&d.settings()), 200);
    assert_eq!(rec.most.load(SeqCst), 1, "one write on the file at a time");
}

/// ★ THE LAST CHANGE REACHES THE DISK: a quit's flush returns once the newest snapshot is on the
/// file, however slow the disk — and a bounded flush gives up rather than hold a quit forever.
#[test]
fn flush_waits_for_the_last_change() {
    let d = Dir::new("flush");
    let (write, _) = recording(|_| Duration::from_millis(30));
    let w = SettingsWriter::new(d.settings(), write);
    for n in 1..=10 {
        locked(|| w.queue(marked(n), |_| {}));
    }
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    assert_eq!(
        on_disk(&d.settings()),
        10,
        "the last change is on the disk the moment the flush returns"
    );

    // A write held at the gate outlasts a short flush, which says it gave up; open the gate and
    // the change lands, and the flush says so.
    let d = Dir::new("flush-bounded");
    let (write, gate, at_gate, _) = gated(1, 0);
    let w = SettingsWriter::new(d.settings(), write);
    let _release = OpenOnDrop(Arc::clone(&gate));
    locked(|| w.queue(marked(1), |_| {}));
    at_gate
        .recv_timeout(Duration::from_secs(10))
        .expect("the write reached the gate");
    let gave_up = w.flush(Duration::from_millis(50)) == Flushed::OutOfTime;
    gate.open();
    assert!(gave_up, "a flush that runs out of time says so");
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    assert_eq!(on_disk(&d.settings()), 1);
}

/// A flush says what it found: the newest change on the disk, the last write before it failed
/// (the file keeps the snapshot before that one), or time ran out. A quit logs the failure, which
/// the callers' own reports, mostly stderr, never showed an operator.
#[test]
fn a_flush_says_when_the_last_write_failed() {
    let d = Dir::new("flush-failed");
    let (write, _, _, _) = gated(u64::MAX, 2);
    let w = SettingsWriter::new(d.settings(), write);
    locked(|| w.queue(marked(1), |_| {}));
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    locked(|| w.queue(marked(2), |_| {}));
    assert_eq!(
        w.flush(Duration::from_secs(60)),
        Flushed::Failed("the disk is full".into()),
        "the last write before the flush failed"
    );
    assert_eq!(
        on_disk(&d.settings()),
        1,
        "and the file keeps the snapshot before it"
    );
    locked(|| w.queue(marked(3), |_| {}));
    assert_eq!(
        w.flush(Duration::from_secs(60)),
        Flushed::Saved,
        "a later write that lands clears it"
    );
}

/// A command that answers with the save's result waits for THE write that carried its change, and
/// hears that write's own error.
#[test]
fn a_ticket_answers_with_the_write_that_carried_its_change() {
    let d = Dir::new("ticket");
    let (write, _, _, _) = gated(u64::MAX, 1);
    let w = SettingsWriter::new(d.settings(), write);
    let e = locked(|| w.queue(marked(1), |_| {}))
        .wait()
        .expect_err("the write that carried change 1 failed");
    assert_eq!(e.kind(), io::ErrorKind::StorageFull);
    assert_eq!(e.to_string(), "the disk is full");
    locked(|| w.queue(marked(2), |_| {}))
        .wait()
        .expect("change 2 is on the disk");
    assert_eq!(on_disk(&d.settings()), 2);
}

/// ★ THE NEWEST WINS, AND EVERY CALLER IT CARRIES HEARS HOW IT WENT. With the writer held
/// mid-write, three changes wait: they are written once, as the newest, and when that write fails
/// each of the three callers' own reports runs. A later write that succeeds reports nothing.
#[test]
fn waiting_changes_are_written_once_and_a_failure_reaches_each_caller() {
    let d = Dir::new("coalesce");
    let (write, gate, at_gate, rec) = gated(1, 4);
    let w = SettingsWriter::new(d.settings(), write);
    let _release = OpenOnDrop(Arc::clone(&gate));
    let told = Arc::new(Mutex::new(Vec::new()));
    let tell = |who: &'static str| {
        let told = Arc::clone(&told);
        move |e: &io::Error| lock(&told).push(format!("{who}: {e}"))
    };
    locked(|| w.queue(marked(1), tell("one")));
    at_gate
        .recv_timeout(Duration::from_secs(10))
        .expect("the first write reached the gate");
    locked(|| {
        w.queue(marked(2), tell("two"));
        w.queue(marked(3), tell("three"));
        w.queue(marked(4), tell("four"));
    });
    gate.open();
    assert_eq!(
        w.flush(Duration::from_secs(60)),
        Flushed::Failed("the disk is full".into()),
        "the flush says the last write failed"
    );
    assert_eq!(
        rec.started(),
        [1, 4],
        "the three waiting changes, written once"
    );
    assert_eq!(
        *lock(&told),
        [
            "two: the disk is full",
            "three: the disk is full",
            "four: the disk is full"
        ],
        "each caller the failed write carried is told, in order"
    );
    assert_eq!(
        on_disk(&d.settings()),
        1,
        "a failed write publishes nothing"
    );

    locked(|| w.queue(marked(5), tell("five")));
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    assert_eq!(lock(&told).len(), 3, "a write that succeeds tells no one");
    assert_eq!(on_disk(&d.settings()), 5);
}

/// A flush returns only once every caller a failed write carried has been told: a quit's last
/// failure is reported before the process goes, and the reports are in by the time anyone reads
/// them. Here the report is held part way, and the flush waits for it. (Seen red first under
/// load, as the test above reading its reports a moment before the thread made them.)
#[test]
fn a_flush_returns_once_a_failed_write_has_been_reported() {
    let d = Dir::new("told");
    let (write, _, _, _) = gated(u64::MAX, 1);
    let w = Arc::new(SettingsWriter::new(d.settings(), write));
    let report = Gate::shut();
    let _release = OpenOnDrop(Arc::clone(&report));
    let (telling, being_told) = mpsc::channel();
    {
        let report = Arc::clone(&report);
        locked(|| {
            w.queue(marked(1), move |_| {
                let _ = telling.send(());
                report.pass();
            })
        });
    }
    being_told
        .recv_timeout(Duration::from_secs(10))
        .expect("the failure is being reported");
    let (flushed, returned) = mpsc::channel();
    let flusher = {
        let w = Arc::clone(&w);
        std::thread::spawn(move || {
            let _ = flushed.send(w.flush(Duration::from_secs(60)));
        })
    };
    // Read, THEN open, THEN judge: a red here must not leave the report held, or the writer's
    // drop would wait on it forever.
    let early = returned.recv_timeout(Duration::from_millis(300));
    report.open();
    assert!(
        early.is_err(),
        "the flush waits while the report is still going out"
    );
    assert_eq!(
        returned.recv_timeout(Duration::from_secs(10)),
        Ok(Flushed::Failed("the disk is full".into())),
        "and returns once it is out, saying the write failed"
    );
    flusher.join().expect("the flush");
}

/// The base profile's mirrors read the file and write it back: a snapshot handed over before them
/// is written first, so the read sees it and their write keeps it. An edit that changes nothing
/// writes nothing.
#[test]
fn rewrite_reads_back_what_was_handed_over_before_it() {
    let d = Dir::new("rewrite");
    let (write, rec) = recording(|_| Duration::from_millis(40));
    let w = SettingsWriter::new(d.settings(), write);
    locked(|| w.queue(marked(5), |_| {}));
    let mut seen = None;
    w.rewrite(|s| {
        seen = Some(s.qrz_last_sync_unix);
        s.simultaneous_radios = true;
        true
    })
    .expect("rewritten");
    assert_eq!(
        seen,
        Some(5),
        "the read saw the snapshot handed over before it"
    );
    let back = Settings::load(&d.settings());
    assert_eq!(
        (back.qrz_last_sync_unix, back.simultaneous_radios),
        (5, true)
    );

    let writes = rec.started().len();
    w.rewrite(|_| false).expect("nothing to write");
    assert_eq!(
        rec.started().len(),
        writes,
        "an edit that changes nothing writes nothing"
    );
    assert_eq!(rec.most.load(SeqCst), 1, "one write on the file at a time");
}

/// ★ THE RADIO LOOP NO LONGER WAITS ON THE DISK. A command changes a setting under the Engine lock
/// and hands the snapshot over before it lets go, as every converted command does. With the write
/// held at a gate, the command has returned and the Engine lock is free while the file is still
/// being written. (Made synchronously instead, as the commands saved before this writer, the
/// command cannot return while the write is held: that is how this test was first seen red.)
#[test]
fn the_engine_lock_is_free_while_the_change_is_being_written() {
    let d = Dir::new("lock");
    let (write, gate, at_gate, _) = gated(7, 0);
    let w = Arc::new(SettingsWriter::new(d.settings(), write));
    let _release = OpenOnDrop(Arc::clone(&gate));
    let engine = Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0)));
    let (returned, answered) = mpsc::channel();
    let command = {
        let (w, engine) = (Arc::clone(&w), Arc::clone(&engine));
        std::thread::spawn(move || {
            let mut eng = engine_lock(&engine);
            eng.set_qrz_sync_cursor(crate::settings::QRZ_STATION_BOOK, 0, 7);
            let saved = w.queue(eng.settings().clone(), |_| {});
            drop(eng);
            let _ = returned.send(());
            saved
        })
    };
    at_gate
        .recv_timeout(Duration::from_secs(10))
        .expect("the write started");
    let answered = answered.recv_timeout(Duration::from_secs(2));
    let free = engine_try_lock(&engine).is_ok();
    let written_meanwhile = d.settings().exists();
    gate.open();
    let saved = command.join().expect("the command");
    assert!(
        answered.is_ok(),
        "the command held the Engine lock across the disk write: it could not return while the \
         write was held"
    );
    assert!(
        free,
        "the Engine lock is free while the change is being written"
    );
    assert!(!written_meanwhile, "premise: the write really was held");
    saved.wait().expect("written");
    assert_eq!(on_disk(&d.settings()), 7);
    assert_eq!(engine_lock(&engine).settings().qrz_last_sync_unix, 7);
}

/// The lock-hold measurement behind this writer: how long a settings change holds the Engine lock
/// with the save made inside the hold (the old commands) and with the snapshot handed over (the
/// new). `cargo test -p tempo-app --lib settings::writer -- --ignored --nocapture`; set
/// `NEXUS_MEASURE_DIR` to time a particular disk (the default is the temp folder).
#[test]
#[ignore = "a measurement, not a check"]
fn measure_how_long_a_settings_change_holds_the_engine_lock() {
    let dir = std::env::var_os("NEXUS_MEASURE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join(format!("nexus-settings-measure-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("settings.json");
    let engine = Mutex::new(Engine::new("KD9TAW", "EN52", 0));
    {
        // A three-radio station, like the operator's.
        let mut eng = engine_lock(&engine);
        eng.add_radio();
        eng.add_radio();
    }
    let rounds = 300;
    let hold = |persist: &dyn Fn(&Engine)| -> Vec<Duration> {
        (0..rounds)
            .map(|i| {
                let mut eng = engine_lock(&engine);
                let t = Instant::now();
                eng.set_tx_level((i % 100) as f32 / 100.0);
                persist(&eng);
                let held = t.elapsed();
                drop(eng);
                std::thread::sleep(Duration::from_millis(2));
                held
            })
            .collect()
    };
    let before = hold(&|eng| eng.settings().save(&path).expect("saved"));
    let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let w = SettingsWriter::new(path.clone(), Arc::new(Settings::save));
    let after = hold(&|eng| {
        w.queue(eng.settings().clone(), |e| panic!("the write failed: {e}"));
    });
    assert_eq!(w.flush(Duration::from_secs(60)), Flushed::Saved);
    let stats = |mut v: Vec<Duration>| {
        v.sort();
        let at = |q: f64| v[((v.len() - 1) as f64 * q).round() as usize];
        format!(
            "median {:?}  p90 {:?}  p99 {:?}  max {:?}",
            at(0.5),
            at(0.9),
            at(0.99),
            v[v.len() - 1]
        )
    };
    println!("settings.json: {bytes} bytes in {}", dir.display());
    println!(
        "lock held, save inside the hold ({rounds} changes): {}",
        stats(before)
    );
    println!(
        "lock held, snapshot handed over ({rounds} changes): {}",
        stats(after)
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// The file every process's read-modify-write of `settings.json` locks, beside it. Spelled out
/// here rather than borrowed from the writer: it is the contract between processes, and a rename
/// on one side only would let two windows rewrite at once again.
fn rewrite_lock(d: &Dir) -> PathBuf {
    d.0.join("settings.json.lock")
}

/// A write as another PROCESS makes it: its own temporary file (a process's is named by its pid,
/// so two processes never share one), renamed over the file, after `delay` — the slow disk that
/// widens the gap between a rewrite's read and its write.
fn as_another_process(tag: &'static str, delay: Duration) -> Write {
    Arc::new(move |s: &Settings, p: &Path| {
        std::thread::sleep(delay);
        let own = p.with_file_name(format!("settings-{tag}.json"));
        s.save(&own)?;
        std::fs::rename(&own, p)
    })
}

/// Make `change` through `w`, again each time it gives up waiting for the other window. A rewrite
/// that gave up wrote nothing, so a change made again is counted once.
fn until_written(w: &SettingsWriter, change: impl Fn(&mut Settings)) {
    loop {
        match w.rewrite(|s| {
            change(s);
            true
        }) {
            Ok(()) => return,
            Err(e) => assert_eq!(e.kind(), io::ErrorKind::TimedOut, "{e}"),
        }
    }
}

/// ★ TWO WINDOWS' MIRRORS NEVER LOSE EACH OTHER'S CHANGE. Every radio window rewrites the base
/// profile's settings.json (its roster, routing table and simultaneous-radios flag); each window
/// is its own process with its own writer, so the writer's in-process lock kept nothing out. Two
/// writers here, with their own locks and their own temporary files, are two processes: each
/// rewrites a different field again and again, and both counts survive. (Without the lock across
/// processes one read the file, the other wrote it, and the first wrote back what it had read:
/// that is how this test was first seen red.)
///
/// How long one waits for the other is the disk's to say, so a rewrite that gives up is made again:
/// what is checked is that it wrote nothing and said so, never how fast the disk was.
#[test]
fn two_processes_rewriting_the_base_file_keep_each_others_changes() {
    let d = Dir::new("two-processes");
    Settings::default()
        .save(&d.settings())
        .expect("the base file");
    let a = SettingsWriter::new(
        d.settings(),
        as_another_process("a", Duration::from_millis(3)),
    );
    let b = SettingsWriter::new(
        d.settings(),
        as_another_process("b", Duration::from_millis(3)),
    );
    const ROUNDS: u64 = 25;
    std::thread::scope(|scope| {
        scope.spawn(|| {
            for _ in 0..ROUNDS {
                until_written(&a, |s| s.qrz_last_sync_unix += 1);
            }
        });
        scope.spawn(|| {
            for _ in 0..ROUNDS {
                until_written(&b, |s| s.lotw_last_auto_upload_unix += 1);
            }
        });
    });
    let back = Settings::load(&d.settings());
    assert_eq!(
        (back.qrz_last_sync_unix, back.lotw_last_auto_upload_unix),
        (ROUNDS, ROUNDS),
        "every change of both windows is on the disk"
    );
}

/// A rewrite waits while another process holds the lock (here a handle of the test's own, which
/// the OS treats as another holder), and goes ahead the moment it is let go.
#[test]
fn a_rewrite_waits_for_another_process_holding_the_base_file() {
    let d = Dir::new("held");
    Settings::default()
        .save(&d.settings())
        .expect("the base file");
    let holder = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(rewrite_lock(&d))
        .expect("the lock file");
    holder.lock().expect("another process holds it");
    let w = SettingsWriter::new(d.settings(), Arc::new(Settings::save));
    let (done_tx, done) = mpsc::channel();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let r = w.rewrite(|s| {
                s.simultaneous_radios = true;
                true
            });
            done_tx.send(r.is_ok()).unwrap();
        });
        assert!(
            done.recv_timeout(Duration::from_millis(300)).is_err(),
            "the rewrite waits while another process holds the file"
        );
        holder.unlock().expect("let go");
        assert_eq!(
            done.recv_timeout(Duration::from_secs(10)),
            Ok(true),
            "and goes ahead once it is let go"
        );
    });
    assert!(Settings::load(&d.settings()).simultaneous_radios);
}

const REWRITE_CHILD: &str = "NEXUS_REWRITE_LOCK_CHILD_DIR";

/// The child half of the crash test: hold the base file's rewrite lock, say so, and wait to be
/// killed.
#[test]
fn rewrite_lock_child_holds_until_killed() {
    let Ok(dir) = std::env::var(REWRITE_CHILD) else {
        return; // only as the child
    };
    let f = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(PathBuf::from(dir).join("settings.json.lock"))
        .expect("the lock file");
    f.lock().expect("the child holds the lock");
    println!("REWRITE-CHILD-HELD");
    std::thread::sleep(Duration::from_secs(120));
}

/// A window that crashed in the middle of a rewrite (SIGKILL / TerminateProcess: no destructor)
/// never locks the base file out: the OS drops its lock with it, and the file it left behind
/// refuses nothing.
#[test]
fn a_window_that_crashed_holding_the_base_file_never_blocks_a_rewrite() {
    use std::io::BufRead;
    let d = Dir::new("crashed");
    Settings::default()
        .save(&d.settings())
        .expect("the base file");
    let mut child = tempo_core::process::command(std::env::current_exe().expect("test binary"))
        .args([
            "--exact",
            "settings::writer::tests::rewrite_lock_child_holds_until_killed",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(REWRITE_CHILD, &d.0)
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("start the child window");
    let out = child.stdout.take().expect("its stdout");
    let held = std::io::BufReader::new(out)
        .lines()
        .any(|l| l.expect("a line").contains("REWRITE-CHILD-HELD"));
    assert!(held, "the child holds the lock");
    child.kill().expect("kill the child, no cleanup");
    let _ = child.wait();
    assert!(
        rewrite_lock(&d).exists(),
        "premise: its lock file is left behind"
    );
    let w = SettingsWriter::new(d.settings(), Arc::new(Settings::save));
    let started = Instant::now();
    w.rewrite(|s| {
        s.simultaneous_radios = true;
        true
    })
    .expect("rewritten");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "a dead window holds nothing"
    );
    assert!(Settings::load(&d.settings()).simultaneous_radios);
}

/// A change that puts `n` in the QRZ mark, as a mirror puts one setting in the base file.
fn mark(n: u64) -> impl Fn(&mut Press, &mut Settings) + Send {
    move |press, now| {
        if press.decides("mark", now.qrz_last_sync_unix == n, |then, now| {
            then.qrz_last_sync_unix != now.qrz_last_sync_unix
        }) {
            now.qrz_last_sync_unix = n;
        }
    }
}

/// A writer that gives a change `patience`, and what its changes' callers were told.
fn changing(
    d: &Dir,
    write: Write,
    patience: Duration,
) -> (SettingsWriter, Arc<Mutex<Vec<String>>>) {
    Settings::default()
        .save(&d.settings())
        .expect("the base file");
    let clock = Arc::new(|| UNIX_EPOCH.elapsed().unwrap().as_micros() as u64);
    let w = SettingsWriter::with_clock(d.settings(), write, patience, clock);
    (w, Arc::default())
}

/// Hand `n` over, a failure told into `told`.
fn hand_over(w: &SettingsWriter, told: &Arc<Mutex<Vec<String>>>, n: u64) {
    let told = Arc::clone(told);
    locked(|| w.change(mark(n), move |e| lock(&told).push(format!("{n}: {e}"))));
}

/// ⛔ THE CALLER NEVER WAITS. Another window holds the file and the disk is slow: a change handed
/// over under the Engine lock returns at once, and is made, in order with the others, once the
/// other window lets go. Several waiting changes are one write.
#[test]
fn changes_wait_for_another_window_off_the_callers_thread_and_land_in_order() {
    let d = Dir::new("change-order");
    let (write, rec) = recording(|_| Duration::from_millis(50));
    let (w, told) = changing(&d, write, Duration::from_secs(30));
    let holder = File::create(rewrite_lock(&d)).unwrap();
    holder.lock().expect("another window holds it");
    let t = Instant::now();
    for n in 1..=3 {
        hand_over(&w, &told, n);
    }
    assert!(
        t.elapsed() < Duration::from_millis(500),
        "{:?}",
        t.elapsed()
    );
    // Longer than a rewrite waits for another window.
    std::thread::sleep(CROSS_PROCESS_PATIENCE + Duration::from_millis(300));
    assert_eq!(
        on_disk(&d.settings()),
        0,
        "premise: nothing written unlocked"
    );
    holder.unlock().unwrap();
    assert_eq!(w.flush(Duration::from_secs(30)), Flushed::Saved);
    assert_eq!(on_disk(&d.settings()), 3, "the last one handed over");
    assert_eq!(rec.started(), [3], "in one write");
    assert_eq!(*lock(&told), [] as [&str; 0]);
}

/// A disk that refuses the write is tried again too, and nothing is said once it is written.
#[test]
fn a_change_the_disk_refused_is_made_again() {
    let d = Dir::new("change-refused");
    let tries = Arc::new(AtomicUsize::new(0));
    let t = Arc::clone(&tries);
    let write: Write = Arc::new(move |s: &Settings, p: &Path| {
        if t.fetch_add(1, SeqCst) == 0 {
            return Err(io::Error::other("the disk is full"));
        }
        s.save(p)
    });
    let (w, told) = changing(&d, write, Duration::from_secs(30));
    hand_over(&w, &told, 4);
    assert_eq!(w.flush(Duration::from_secs(30)), Flushed::Saved);
    assert_eq!((on_disk(&d.settings()), tries.load(SeqCst)), (4, 2));
    assert_eq!(*lock(&told), [] as [&str; 0]);
}

/// The tries end: each caller is told, in order, nothing is written later, and a flush says the
/// change failed. The next change starts afresh.
#[test]
fn a_change_that_cannot_be_made_is_given_up_and_told() {
    let d = Dir::new("change-given-up");
    let (w, told) = changing(&d, Arc::new(Settings::save), Duration::from_millis(300));
    let holder = File::create(rewrite_lock(&d)).unwrap();
    holder.lock().unwrap();
    hand_over(&w, &told, 5);
    hand_over(&w, &told, 6);
    let busy = "another Nexus window is still writing this settings file";
    assert_eq!(
        w.flush(Duration::from_secs(30)),
        Flushed::Failed(busy.into())
    );
    assert_eq!(*lock(&told), [format!("5: {busy}"), format!("6: {busy}")]);
    holder.unlock().unwrap();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(
        on_disk(&d.settings()),
        0,
        "never written after it was given up"
    );
    hand_over(&w, &told, 7);
    assert_eq!(w.flush(Duration::from_secs(30)), Flushed::Saved);
    assert_eq!(on_disk(&d.settings()), 7);
}

/// ⛔ A change that waited never undoes a newer one of another window's: that one stays, and the
/// caller is told. One handed over after the other window's is the newer, and is made.
#[test]
fn a_change_that_waited_leaves_another_windows_newer_one() {
    let d = Dir::new("change-newer");
    let (w, told) = changing(&d, Arc::new(Settings::save), Duration::from_secs(30));
    let holder = File::create(rewrite_lock(&d)).unwrap();
    holder.lock().unwrap();
    hand_over(&w, &told, 8);
    std::thread::sleep(Duration::from_millis(300)); // the thread has seen the file
    marked(80).save(&d.settings()).unwrap();
    holder.unlock().unwrap();
    assert_eq!(w.flush(Duration::from_secs(30)), Flushed::Saved);
    assert_eq!(on_disk(&d.settings()), 80);
    assert_eq!(
        *lock(&told),
        ["8: another Nexus window has changed it since, and that change was kept"]
    );
    hand_over(&w, &told, 9);
    assert_eq!(w.flush(Duration::from_secs(30)), Flushed::Saved);
    assert_eq!(on_disk(&d.settings()), 9);
}

/// A flush waits for a change still being tried, no longer than it was given.
#[test]
fn a_flush_waits_for_a_change_and_only_so_long() {
    let d = Dir::new("change-flush");
    let (w, told) = changing(&d, Arc::new(Settings::save), Duration::from_secs(30));
    let holder = File::create(rewrite_lock(&d)).unwrap();
    holder.lock().unwrap();
    hand_over(&w, &told, 10);
    assert_eq!(w.flush(Duration::from_millis(200)), Flushed::OutOfTime);
    holder.unlock().unwrap();
    assert_eq!(w.flush(Duration::from_secs(30)), Flushed::Saved);
    assert_eq!(on_disk(&d.settings()), 10);
}

/// Waiting for the disk or another window under the Engine lock stops a debug build.
#[test]
#[should_panic(expected = "a rewrite of a settings file")]
#[cfg(debug_assertions)]
fn a_rewrite_under_the_engine_lock_is_stopped() {
    let d = Dir::new("rewrite-fence");
    let w = SettingsWriter::new(d.settings(), Arc::new(Settings::save));
    let _ = locked(|| w.rewrite(|_| false));
}

/// One window of several on one file, each with a disk of its own that can refuse to write, on one
/// clock that can be set.
struct Window {
    w: SettingsWriter,
    told: Arc<Mutex<Vec<String>>>,
    refuses: Arc<AtomicBool>,
    tries: Arc<AtomicUsize>,
}

fn windows(d: &Dir, clock: &Arc<AtomicI64>) -> [Window; 2] {
    Settings::default().save(&d.settings()).unwrap();
    [(); 2].map(|()| {
        let refuses = Arc::new(AtomicBool::new(false));
        let tries = Arc::new(AtomicUsize::new(0));
        let (r, t, c) = (refuses.clone(), tries.clone(), clock.clone());
        let write: Write = Arc::new(move |s: &Settings, p: &Path| {
            t.fetch_add(1, SeqCst);
            if r.load(SeqCst) {
                return Err(io::Error::other("the disk refuses"));
            }
            s.save(p)
        });
        let clock: Clock = Arc::new(move || {
            let now = UNIX_EPOCH.elapsed().unwrap().as_micros() as i64;
            (now + c.load(SeqCst)) as u64
        });
        Window {
            w: SettingsWriter::with_clock(d.settings(), write, Duration::from_secs(60), clock),
            told: Arc::default(),
            refuses,
            tries,
        }
    })
}

impl Window {
    /// Press `n`, which waits for the disk.
    fn waits_with(&self, n: u64) {
        self.refuses.store(true, SeqCst);
        let before = self.tries.load(SeqCst);
        hand_over(&self.w, &self.told, n);
        let patience = Instant::now() + Duration::from_secs(20);
        while self.tries.load(SeqCst) == before {
            assert!(Instant::now() < patience, "{n} was never tried");
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    /// The disk takes what waits, and what is pressed now.
    fn lands(&self, presses: &[u64]) {
        self.refuses.store(false, SeqCst);
        for &n in presses {
            hand_over(&self.w, &self.told, n);
        }
        assert_eq!(self.w.flush(Duration::from_secs(60)), Flushed::Saved);
    }

    fn told(&self) -> usize {
        lock(&self.told).len()
    }
}

/// ⛔ THE LAST PRESS STAYS, whichever window's reaches the file first, also when the other window's
/// newer presses leave the file as it was; the older one's caller is told, the newer one's is not.
#[test]
fn the_last_press_stays_whichever_lands_first() {
    let d = Dir::new("last-press");
    let [here, there] = windows(&d, &Arc::default());
    here.waits_with(1);
    there.lands(&[1, 0]);
    here.lands(&[]);
    assert_eq!(on_disk(&d.settings()), 0, "changed and changed back since");
    assert_eq!((here.told(), there.told()), (1, 0));

    there.waits_with(2);
    here.waits_with(3);
    there.lands(&[]);
    here.lands(&[]);
    assert_eq!(on_disk(&d.settings()), 3, "the older one landed meanwhile");
    assert_eq!((here.told(), there.told()), (1, 0));

    there.waits_with(4);
    here.lands(&[5]);
    there.lands(&[]);
    assert_eq!(on_disk(&d.settings()), 5, "the older one landed last");
    assert_eq!((here.told(), there.told()), (1, 1));
}

/// ⛔ THE CLOCK IS SET, back or forward, before, between and after two presses, and between the two
/// writes. The last press stays or its caller is told, never neither; and afterwards the setting
/// changes as ever, in both windows, with nothing said.
#[test]
fn a_clock_that_is_set_never_loses_a_press_in_silence() {
    let hour = 3_600_000_000_i64;
    std::thread::scope(|scope| {
        for step in [-hour, -2_000_000, 2_000_000, hour] {
            for at in 0..4 {
                for older_first in [false, true] {
                    scope.spawn(move || {
                        let case = format!("clock-{step}-{at}-{older_first}");
                        let d = Dir::new(&case);
                        let clock = Arc::new(AtomicI64::new(0));
                        let [older, newer] = windows(&d, &clock);
                        let set = |moment| {
                            if moment == at {
                                clock.store(step, SeqCst);
                            }
                        };
                        newer.lands(&[9]);
                        set(0);
                        older.waits_with(1);
                        set(1);
                        newer.waits_with(2);
                        set(2);
                        let (first, second) = match older_first {
                            true => (&older, &newer),
                            false => (&newer, &older),
                        };
                        first.lands(&[]);
                        set(3);
                        second.lands(&[]);
                        let now = on_disk(&d.settings());
                        assert!(now == 2 || newer.told() == 1, "{case}: {now}, in silence");
                        assert!(older_first || older.told() == 1, "{case}: older not told");
                        let told = (older.told(), newer.told());
                        for (window, n) in [(&older, 3), (&newer, 4), (&older, 5), (&older, 6)] {
                            window.lands(&[n]);
                            // Two seconds back, and the clock can pass an old note just now.
                            if on_disk(&d.settings()) != n && step.abs() < hour {
                                assert_ne!((older.told(), newer.told()), told, "{case}: {n}");
                                window.lands(&[n]);
                            }
                            assert_eq!(on_disk(&d.settings()), n, "{case}: stuck");
                        }
                        if step.abs() == hour {
                            assert_eq!((older.told(), newer.told()), told, "{case}");
                        }
                    });
                }
            }
        }
    });
}

/// ⛔ THE NOTES ARE A HELP, NEVER A GATE. Missing, damaged, torn, a folder in their place, or not
/// writable: a change is still made and nothing is said, and one that waited behind another
/// window's newer value still leaves it and says so.
#[test]
fn a_change_is_made_without_the_notes() {
    type Break = fn(&Path);
    let breaks: [(&str, Break); 5] = [
        ("missing", |_| {}),
        ("damaged", |p| {
            std::fs::write(p, b"\xff\x00not json").unwrap()
        }),
        ("torn", |p| std::fs::write(p, b"{\"mark\":17").unwrap()),
        ("a folder", |p| std::fs::create_dir(p.join("")).unwrap()),
        ("not writable", |p| {
            let tmp = format!("settings.json.presses.{}.tmp", std::process::id());
            std::fs::create_dir(p.with_file_name(tmp)).unwrap();
        }),
    ];
    for (what, broken) in breaks {
        let d = Dir::new(&format!("notes-{}", what.replace(' ', "-")));
        broken(&d.0.join("settings.json.presses"));
        let [here, _] = windows(&d, &Arc::default());
        here.lands(&[1]);
        here.lands(&[2]);
        assert_eq!((on_disk(&d.settings()), here.told()), (2, 0), "{what}");
        here.waits_with(3);
        marked(80).save(&d.settings()).unwrap();
        here.lands(&[]);
        assert_eq!((on_disk(&d.settings()), here.told()), (80, 1), "{what}");
    }
}

/// The notes are for the operator's account alone, as the settings beside them are, also where an
/// earlier Nexus left them open to others.
#[cfg(unix)]
#[test]
fn the_notes_have_the_rights_of_the_settings() {
    use std::os::unix::fs::PermissionsExt;
    let d = Dir::new("notes-rights");
    let notes = d.0.join("settings.json.presses");
    std::fs::write(&notes, "{}").unwrap();
    std::fs::set_permissions(&notes, std::fs::Permissions::from_mode(0o644)).unwrap();
    let [here, _] = windows(&d, &Arc::default());
    here.lands(&[1]);
    let rights = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!((rights(&notes), rights(&d.settings())), (0o600, 0o600));
}
