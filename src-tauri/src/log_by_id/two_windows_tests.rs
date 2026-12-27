//! TWO LOGBOOK WINDOWS ON ONE LOG, IN RANDOM ORDERS (#574). Each window holds the rows it last read,
//! as the page does, and sends what its buttons send from them: Log QSO, an edit, a delete, an
//! import, a callbook update, the undo of what it did itself, the redo of that; two of them at the
//! same moment; closing and opening in any order; and Nexus closed and started again on another log
//! folder, which is how the log file is switched.
//!
//! After EVERY step the whole log is read from the store and held against the log before it: each
//! contact the step did not name is what it was, field for field, and the ones it named are what
//! the answer said. So nothing is lost, doubled or in the other log. A failing seed replays alone:
//! `NEXUS_TWO_WINDOWS_SEEDS=<from>..<to>`.
use super::*;
use crate::remote_service::log_tests::{launch, parse_one, settle, Dir, Gen};
use crate::remote_service::stored_log_tests::StoredLog;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Mutex;
use tempo_app::engine::{engine_lock, StateSource};
use tempo_app::loghistory;
use tempo_app::logwrite::until_written;
use tempo_core::logbook::callbook::CallbookAnswer;
use tempo_core::logbook::{adif_header, adif_record, cleanup::call_key};

type Log = HashMap<RecordId, QsoRecord>;

/// The contacts of `log` in the order they were made: a run replays from its seed.
fn in_order(log: &Log) -> Vec<QsoRecord> {
    let mut rows: Vec<QsoRecord> = log.values().cloned().collect();
    rows.sort_by(|a, b| (a.when_unix, &a.call).cmp(&(b.when_unix, &b.call)));
    rows
}

/// What a window can take back: its own changes.
#[derive(Clone)]
enum Undo {
    /// A change of one contact, by its history entry (an undo) or its run (a redo).
    Change {
        by: By,
        id: RecordId,
        from: Box<QsoEdit>,
        to: Box<QsoEdit>,
    },
    Deleted(Box<QsoRecord>),
    /// The contacts an import added.
    Import {
        run: String,
        added: Vec<QsoRecord>,
    },
    /// The names a callbook update filled in.
    Callbook {
        run: String,
        names: Vec<(RecordId, String)>,
    },
}

#[derive(Clone)]
enum By {
    Entry(i64),
    Run(String),
}

#[derive(Default)]
struct Window {
    open: bool,
    /// The rows as it last read them, which may be behind.
    rows: Vec<QsoRecord>,
    undo: Vec<Undo>,
}

fn target(r: &QsoRecord) -> RowRef {
    RowRef {
        id: r.id.expect("an id").to_string(),
        edit_key: QsoEdit::project(r).key(),
    }
}

/// `r` as the edit form sends it, with nothing changed.
fn form(r: &QsoRecord) -> QsoEdit {
    QsoEdit::project(r)
}

struct Station {
    seed: u64,
    step: usize,
    what: String,
    g: Gen,
    rt: tokio::runtime::Runtime,
    dirs: [Dir; 2],
    /// Which log is in use, and what each holds.
    at: usize,
    logs: [Log; 2],
    engine: SharedEngine,
    windows: [Window; 2],
    /// The contacts changed since they were added: an import's undo leaves them.
    touched: HashSet<RecordId>,
    /// What was deleted, to be found again in a file imported later.
    deleted: Vec<QsoRecord>,
    /// The times of the contacts a file brought in again after a delete: undoing both ways can put
    /// one beside itself, on the operator's word.
    again: BTreeSet<u64>,
    /// The contacts an undo put back: the log's own rule does not count them as logged again.
    restored: HashSet<RecordId>,
    made: usize,
    counts: BTreeMap<&'static str, usize>,
}

impl Station {
    fn new(seed: u64) -> Station {
        let dirs = [Dir::new("two-windows-a"), Dir::new("two-windows-b")];
        let engine = launch(&dirs[0]);
        let mut s = Station {
            seed,
            step: 0,
            what: String::new(),
            g: Gen(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1),
            rt: tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .expect("runtime"),
            dirs,
            at: 0,
            logs: Default::default(),
            engine,
            windows: Default::default(),
            touched: HashSet::new(),
            deleted: Vec::new(),
            again: BTreeSet::new(),
            restored: HashSet::new(),
            made: 0,
            counts: BTreeMap::new(),
        };
        for _ in 0..6 {
            s.log();
        }
        s
    }

    fn said(&self, why: &str) -> String {
        format!(
            "seed {} step {} ({}): {why}",
            self.seed, self.step, self.what
        )
    }

    fn did(&mut self, what: &'static str) {
        *self.counts.entry(what).or_default() += 1;
    }

    /// A call no contact has had.
    fn call(&mut self) -> String {
        let n = self.made;
        self.made += 1;
        let letter = |k: usize| char::from(b'A' + (k % 26) as u8);
        format!(
            "K{}{}{}{}",
            n % 10,
            letter(n / 6760),
            letter(n / 260),
            letter(n / 10)
        )
    }

    /// A new contact, as the Log QSO form or a file names it.
    fn contact(&mut self) -> String {
        // A minute each, from 1 January 2024.
        let n = self.made;
        let call = self.call();
        let (band, freq, mode) = [
            ("20m", "14.074", "FT8"),
            ("40m", "7.025", "CW"),
            ("2m", "144.300", "SSB"),
        ][self.g.below(3)];
        let (date, time) = (
            format!("202401{:02}", 1 + n / 1440),
            format!("{:02}{:02}00", n / 60 % 24, n % 60),
        );
        format!(
            "<CALL:{}>{call}<BAND:{}>{band}<FREQ:{}>{freq}<MODE:{}>{mode}<QSO_DATE:8>{date}<TIME_ON:6>{time}<EOR>\n",
            call.len(), band.len(), freq.len(), mode.len()
        )
    }

    fn stored(&self) -> Log {
        let rows = self.engine.lock().unwrap().stored_log();
        let log: Log = rows
            .iter()
            .map(|r| (r.id.expect("an id"), QsoRecord::clone(r)))
            .collect();
        assert_eq!(
            log.len(),
            rows.len(),
            "{}",
            self.said("two contacts with one id")
        );
        let mut once = BTreeSet::new();
        for r in rows.iter().filter(|r| !self.again.contains(&r.when_unix)) {
            assert!(
                once.insert((&*r.call, r.when_unix)),
                "{}",
                self.said("a contact is in the log twice")
            );
        }
        log
    }

    /// The log now, held to what it was but for the contacts `named`; what it was.
    fn only(&mut self, named: &[RecordId]) -> Log {
        let now = self.stored();
        let was = std::mem::replace(&mut self.logs[self.at], now);
        let now = &self.logs[self.at];
        for id in was
            .keys()
            .chain(now.keys())
            .filter(|id| !named.contains(id))
        {
            assert_eq!(
                was.get(id),
                now.get(id),
                "{}",
                self.said("a contact the step did not name changed")
            );
        }
        was
    }

    /// The log in use, as last held.
    fn now(&self) -> &Log {
        &self.logs[self.at]
    }

    /// The contacts in the log and not in `was`.
    fn added(&self, was: &Log) -> Vec<RecordId> {
        self.stored()
            .into_keys()
            .filter(|id| !was.contains_key(id))
            .collect()
    }

    /// The window reads the log, as it does on every change it is told of; sometimes it is behind.
    fn reads(&mut self, w: usize) {
        self.windows[w].rows = in_order(self.now());
    }

    /// The contact the operator of a window picks, as the window shows it; half the time one of the
    /// first three, so both windows are at the same one often.
    fn seen(&mut self, w: usize) -> Option<QsoRecord> {
        let n = self.windows[w].rows.len();
        if n == 0 {
            return None;
        }
        let of = if self.g.chance(2) { n.min(3) } else { n };
        Some(self.windows[w].rows[self.g.below(of)].clone())
    }

    // ── what the buttons do ──────────────────────────────────────────────────────────────────

    /// Log QSO, as the command does it; its call. Without the wait for the disk, for the caller.
    fn press_log(&mut self) -> (String, tempo_app::logstore::Durability) {
        self.did("log");
        let rec = parse_one(&self.contact());
        let call = rec.call.clone();
        let ((), durability) = engine_lock(&self.engine)
            .with_log_tickets(|e| e.log_form_qso(rec, StateSource::Operator, Vec::new()));
        (call, durability)
    }

    /// The contact `call`, and no other, came into the log.
    fn logged(&mut self, call: &str) {
        let added = self.added(&self.logs[self.at].clone());
        assert_eq!(added.len(), 1, "{}", self.said("one contact logged"));
        self.only(&added);
        assert_eq!(
            self.now()[&added[0]].call,
            call,
            "{}",
            self.said("the contact logged")
        );
    }

    fn log(&mut self) {
        let (call, durability) = self.press_log();
        durability
            .wait(tempo_app::logstore::DURABLE_WAIT)
            .expect("on disk");
        self.logged(&call);
    }

    /// `row` as the operator of a window corrects it.
    fn corrected(&mut self, row: &QsoRecord) -> QsoEdit {
        let mut edit = form(row);
        edit.comment = Some(format!("note {}", self.made));
        self.made += 1;
        match self.g.below(4) {
            0 => edit.call = self.call(),
            1 => {
                edit.band = "15m".into();
                edit.freq_mhz = 21.074;
            }
            _ => {}
        }
        edit
    }

    /// An edit answered: held to the version the window had, the log, and what can be undone.
    fn edited(&mut self, w: usize, seen: &QsoRecord, edit: &QsoEdit, answer: RowAnswer) {
        let id = seen.id.unwrap();
        let was = self.only(&[id]);
        let expected = match was.get(&id) {
            None => "gone",
            Some(r) if form(r).key() != form(seen).key() => "changed",
            Some(_) => "applied",
        };
        let now = self.now().get(&id).cloned();
        match answer {
            RowAnswer::Applied { .. } => {
                assert_eq!(
                    expected,
                    "applied",
                    "{}",
                    self.said("an edit of an older version was made")
                );
                let now = form(&now.expect("the edited contact"));
                let mut want = edit.clone();
                if edit.call != seen.call {
                    // The old call's state goes with it, as every edit of a call takes it.
                    want.state = None;
                }
                assert_eq!(now, want, "{}", self.said("the edit as sent"));
                self.touched.insert(id);
                let seq = loghistory::history_of(&self.engine, id)
                    .expect("history")
                    .last()
                    .expect("an entry")
                    .seq;
                self.windows[w].undo.push(Undo::Change {
                    by: By::Entry(seq),
                    id,
                    from: Box::new(form(&was[&id])),
                    to: Box::new(now),
                });
                self.did("edit");
            }
            RowAnswer::Changed { current } => {
                assert_eq!(
                    expected,
                    "changed",
                    "{}",
                    self.said("an edit refused as changed")
                );
                assert_eq!(
                    was.get(&id),
                    now.as_ref(),
                    "{}",
                    self.said("a refused edit changed the contact")
                );
                assert_eq!(current.edit_key, form(&now.unwrap()).key());
                self.did("edit refused, changed");
            }
            RowAnswer::Gone {} => {
                assert_eq!(expected, "gone", "{}", self.said("an edit refused as gone"));
                assert!(
                    now.is_none(),
                    "{}",
                    self.said("a refused edit brought a contact back")
                );
                self.did("edit refused, gone");
            }
            other => panic!("{}", self.said(&format!("{other:?}"))),
        }
    }

    fn edit(&mut self, w: usize) {
        let Some(seen) = self.seen(w) else { return };
        let edit = self.corrected(&seen);
        let answer = self
            .rt
            .block_on(edit_row(
                Arc::clone(&self.engine),
                target(&seen),
                edit.clone(),
            ))
            .expect("answered");
        self.edited(w, &seen, &edit, answer);
    }

    fn deleted(&mut self, w: usize, seen: &QsoRecord, answer: RowAnswer) {
        let id = seen.id.unwrap();
        let was = self.only(&[id]);
        let same = was.get(&id).map(|r| form(r).key() == form(seen).key());
        match answer {
            RowAnswer::Deleted {} => {
                assert_eq!(
                    same,
                    Some(true),
                    "{}",
                    self.said("a delete of an older version was made")
                );
                assert!(
                    !self.now().contains_key(&id),
                    "{}",
                    self.said("still there")
                );
                self.deleted.push(was[&id].clone());
                self.windows[w]
                    .undo
                    .push(Undo::Deleted(Box::new(was[&id].clone())));
                self.did("delete");
            }
            RowAnswer::Changed { .. } | RowAnswer::Gone {} => {
                assert_ne!(same, Some(true), "{}", self.said("a delete refused"));
                assert_eq!(
                    was.get(&id),
                    self.now().get(&id),
                    "{}",
                    self.said("a refused delete")
                );
                self.did("delete refused");
            }
            other => panic!("{}", self.said(&format!("{other:?}"))),
        }
    }

    fn delete(&mut self, w: usize) {
        let Some(seen) = self.seen(w) else { return };
        let answer = self
            .rt
            .block_on(delete_row(Arc::clone(&self.engine), target(&seen)))
            .expect("answered");
        self.deleted(w, &seen, answer);
    }

    /// A file with new contacts, some the log has, and perhaps one that was deleted.
    fn import(&mut self, w: usize) {
        self.did("import");
        let mut text = adif_header();
        let mut new = 1 + self.g.below(3);
        for _ in 0..new {
            text.push_str(&self.contact());
        }
        let have = in_order(self.now());
        let held = self.g.below(3).min(have.len());
        for r in &have[..held] {
            text.push_str(&adif_record(r));
        }
        if let Some(r) = self.deleted.last().cloned() {
            if !have.iter().any(|h| h.call == r.call || h.id == r.id) {
                // Nexus's own export names the contact's id; another program's file does not.
                let mut named = r.clone();
                if self.g.chance(2) {
                    named.id = None;
                }
                text.push_str(&adif_record(&named));
                self.again.insert(r.when_unix);
                // It is this file's contact now: the undo of an earlier import leaves it.
                self.touched.insert(r.id.unwrap());
                new += 1;
            }
        }
        let run = loghistory::new_run();
        let (made, durability) =
            until_written(|| tempo_app::logwrite::import_adif_in_run(&self.engine, &text, &run));
        let (added, ..) = made.expect("imported");
        durability
            .wait(tempo_app::logstore::DURABLE_WAIT)
            .expect("on disk");
        assert_eq!(
            added,
            new,
            "{}",
            self.said("the contacts the import says it added")
        );
        let ids = self.added(&self.logs[self.at].clone());
        assert_eq!(ids.len(), new, "{}", self.said("the contacts it added"));
        self.only(&ids);
        let added = ids.iter().map(|id| self.now()[id].clone()).collect();
        self.windows[w].undo.push(Undo::Import { run, added });
    }

    /// Update from callbook, over some of the rows the window shows.
    fn callbook(&mut self, w: usize) {
        self.did("callbook update");
        let picked: Vec<QsoRecord> = self.windows[w].rows.iter().take(5).cloned().collect();
        let ids: Vec<RecordId> = picked.iter().map(|r| r.id.unwrap()).collect();
        let mut answers = HashMap::new();
        for r in &picked {
            // By the call the contact has now: the update reads the log, not the window.
            if let Some(now) = self.now().get(&r.id.unwrap()) {
                answers.insert(
                    call_key(&now.call),
                    CallbookAnswer {
                        call: now.call.clone(),
                        name: Some(format!("Op {}", self.made)),
                        ..Default::default()
                    },
                );
            }
        }
        self.made += 1;
        let (made, why, durability) = tempo_app::logtools::callbook_fill(
            &self.engine,
            &ids,
            ids.len(),
            &answers,
            1_700_000_000,
            &mut || true,
        );
        assert_eq!(why, None, "{}", self.said("the update ran"));
        durability
            .wait(tempo_app::logstore::DURABLE_WAIT)
            .expect("on disk");
        let was = self.only(&ids);
        let mut names = Vec::new();
        for id in ids {
            let (Some(a), Some(b)) = (was.get(&id), self.now().get(&id)) else {
                assert_eq!(
                    was.contains_key(&id),
                    self.now().contains_key(&id),
                    "{}",
                    self.said("a contact came or went")
                );
                continue;
            };
            let mut want = form(a);
            if want.name.is_none() {
                want.name.clone_from(&answers[&call_key(&a.call)].name);
                names.push((id, want.name.clone().unwrap()));
            }
            assert_eq!(
                form(b),
                want,
                "{}",
                self.said("only an empty name is filled")
            );
        }
        assert_eq!(
            made.changed,
            names.len(),
            "{}",
            self.said("how many it says it changed")
        );
        self.touched.extend(names.iter().map(|(id, _)| *id));
        if let Some(run) = made.run {
            self.windows[w].undo.push(Undo::Callbook { run, names });
        }
    }

    /// The window takes back its own latest change, whatever the other did meanwhile.
    fn undo(&mut self, w: usize) {
        let Some(undo) = self.windows[w].undo.pop() else {
            return;
        };
        let engine = Arc::clone(&self.engine);
        let undone = |made: &mut dyn FnMut() -> (
            Result<loghistory::Undone, String>,
            tempo_app::logstore::Durability,
        )| {
            let (made, durability) = until_written(made);
            durability
                .wait(tempo_app::logstore::DURABLE_WAIT)
                .expect("on disk");
            made.expect("answered")
        };
        match undo {
            Undo::Change { by, id, from, to } => {
                let done = undone(&mut || match &by {
                    By::Entry(seq) => loghistory::undo_entry(&engine, *seq),
                    By::Run(run) => loghistory::undo_contact_run(&engine, run),
                });
                let was = self.only(&[id]);
                let (Some(a), Some(b)) = (was.get(&id), self.now().get(&id)) else {
                    assert_eq!(
                        was.contains_key(&id),
                        self.now().contains_key(&id),
                        "{}",
                        self.said("an undo of an edit brought a contact back")
                    );
                    return;
                };
                // Field by field: put back where it is still what the change made it.
                let (a, b) = (form(a), form(b));
                let mut want = a.clone();
                if a.call == to.call {
                    want.call.clone_from(&from.call);
                }
                if a.state == to.state {
                    want.state.clone_from(&from.state);
                }
                if a.comment == to.comment {
                    want.comment.clone_from(&from.comment);
                }
                if a.band == to.band {
                    want.band.clone_from(&from.band);
                }
                if a.freq_mhz == to.freq_mhz {
                    want.freq_mhz = from.freq_mhz;
                }
                assert_eq!(b, want, "{}", self.said("the undo of an edit"));
                self.did("undo of an edit");
                if let Some(run) = done.run {
                    self.windows[w].undo.push(Undo::Change {
                        by: By::Run(run),
                        id,
                        from: Box::new(a),
                        to: Box::new(b),
                    });
                }
            }
            Undo::Deleted(row) => {
                let id = row.id.unwrap();
                let there = self.now().contains_key(&id);
                undone(&mut || loghistory::restore_deleted(&engine, id));
                let was = self.only(&[id]);
                if there {
                    assert_eq!(
                        was.get(&id),
                        self.now().get(&id),
                        "{}",
                        self.said("a restore of a contact that is there")
                    );
                    self.did("restore refused");
                } else if was.values().any(|r| {
                    let same = (&r.call, &r.band, &r.mode) == (&row.call, &row.band, &row.mode);
                    same && r.when_unix == row.when_unix && !self.restored.contains(&r.id.unwrap())
                }) {
                    // A file brought it in again meanwhile: put back, it would be there twice.
                    assert!(
                        !self.now().contains_key(&id),
                        "{}",
                        self.said("put back beside the same contact")
                    );
                    self.did("restore refused, logged again");
                } else {
                    assert_eq!(
                        self.now().get(&id),
                        Some(&*row),
                        "{}",
                        self.said("the deleted contact back as it was")
                    );
                    self.restored.insert(id);
                    self.touched.insert(id);
                    self.did("undo of a delete");
                }
            }
            Undo::Import { run, added } => {
                undone(&mut || loghistory::undo_run(&engine, &run));
                let ids: Vec<RecordId> = added.iter().map(|r| r.id.unwrap()).collect();
                let was = self.only(&ids);
                for new in added {
                    let id = new.id.unwrap();
                    let (then, now) = (was.get(&id), self.now().get(&id));
                    match then {
                        None => assert!(now.is_none(), "{}", self.said("a deleted contact back")),
                        Some(r) if form(r) != form(&new) => assert_eq!(
                            now,
                            then,
                            "{}",
                            self.said("an import's undo touched a contact corrected since")
                        ),
                        // Changed and changed back: either.
                        Some(_) if self.touched.contains(&id) => {
                            assert!(now.is_none() || now == then, "{}", self.said("neither"));
                        }
                        Some(_) => assert!(
                            now.is_none(),
                            "{}",
                            self.said("an import's undo left its contact")
                        ),
                    }
                }
                self.did("undo of an import");
            }
            Undo::Callbook { run, names } => {
                undone(&mut || loghistory::undo_run(&engine, &run));
                let ids: Vec<RecordId> = names.iter().map(|(id, _)| *id).collect();
                let was = self.only(&ids);
                for (id, name) in names {
                    let (Some(a), Some(b)) = (was.get(&id), self.now().get(&id)) else {
                        assert_eq!(
                            was.contains_key(&id),
                            self.now().contains_key(&id),
                            "{}",
                            self.said("a contact came or went")
                        );
                        continue;
                    };
                    let mut want = form(a);
                    if want.name.as_ref() == Some(&name) {
                        want.name = None;
                    }
                    assert_eq!(form(b), want, "{}", self.said("the undo of an update"));
                }
                self.did("undo of a callbook update");
            }
        }
    }

    /// Both windows at the same moment: on one contact, one of them wins and the other is told.
    fn at_once(&mut self) {
        let Some(seen) = self.seen(0) else { return };
        let Some(live) = self.now().get(&seen.id.unwrap()).cloned() else {
            return;
        };
        self.did("both at once");
        let first = self.corrected(&live);
        let one = edit_row(Arc::clone(&self.engine), target(&live), first.clone());
        let was = self.now().clone();
        let id = live.id.unwrap();
        if self.g.chance(2) {
            let second = self.corrected(&live);
            let two = edit_row(Arc::clone(&self.engine), target(&live), second.clone());
            let (a, b) = self.together(one, two);
            let made = |x: &RowAnswer| matches!(x, RowAnswer::Applied { .. });
            assert!(
                made(&a) != made(&b),
                "{}",
                self.said(&format!("one of two edits is made: {a:?} {b:?}"))
            );
            let (w, edit, lost) = if made(&a) {
                (0, first, b)
            } else {
                (1, second, a)
            };
            assert!(
                matches!(lost, RowAnswer::Changed { .. }),
                "{}",
                self.said("the other is told")
            );
            let answer = RowAnswer::Applied {
                current: keyed(&self.stored()[&id]),
            };
            self.edited(w, &live, &edit, answer);
        } else {
            let two = delete_row(Arc::clone(&self.engine), target(&live));
            let (a, b) = self.together(one, two);
            match (&a, &b) {
                (RowAnswer::Applied { .. }, RowAnswer::Changed { .. }) => {
                    self.edited(0, &live, &first, a)
                }
                (RowAnswer::Gone {}, RowAnswer::Deleted {}) => self.deleted(1, &live, b),
                other => panic!(
                    "{}",
                    self.said(&format!("an edit and a delete at once: {other:?}"))
                ),
            }
        }
        assert!(was.contains_key(&id));
    }

    fn together(
        &self,
        one: impl std::future::Future<Output = Result<RowAnswer, String>> + Send + 'static,
        two: impl std::future::Future<Output = Result<RowAnswer, String>> + Send + 'static,
    ) -> (RowAnswer, RowAnswer) {
        self.rt.block_on(async {
            let (one, two) = (tokio::spawn(one), tokio::spawn(two));
            (
                one.await.expect("ran").expect("answered"),
                two.await.expect("ran").expect("answered"),
            )
        })
    }

    /// The quit, which writes out what is still on its way to the disk, and the next start.
    fn starts_on(&mut self, to: usize) {
        settle(&self.engine);
        let quits = std::mem::replace(
            &mut self.engine,
            Arc::new(Mutex::new(Engine::new("KD9TAW", "EN52", 0))),
        );
        drop(Arc::try_unwrap(quits).unwrap_or_else(|_| panic!("the only engine")));
        self.at = to;
        self.engine = launch(&self.dirs[to]);
    }

    /// Nexus closes, the pop-out with it, and starts on the log in `to`. The last contact may still
    /// be on its way to the disk.
    fn restart(&mut self, to: usize) {
        self.did(if to == self.at {
            "restart"
        } else {
            "log file switched"
        });
        let late = self.g.chance(2).then(|| self.press_log().0);
        self.starts_on(self.at);
        match late {
            Some(call) => self.logged(&call),
            None => drop(self.only(&[])),
        }
        let from = self.at;
        // `log.adi` beside the store is the same log (none is made for a log with no contact yet).
        let calls = |calls: &mut dyn Iterator<Item = String>| calls.collect::<BTreeSet<_>>();
        let mut file = tempo_core::logbook::Logbook::new();
        file.import_adif(&std::fs::read_to_string(self.dirs[from].log()).unwrap_or_default());
        assert_eq!(
            calls(&mut file.records().iter().map(|r| r.call.clone())),
            calls(&mut self.logs[from].values().map(|r| r.call.clone())),
            "{}",
            self.said("log.adi holds the log")
        );
        if from != to {
            self.starts_on(to);
            self.only(&[]);
            // What a window still held of the other log names nothing here, and changes nothing.
            if let Some(seen) = in_order(&self.logs[from]).first().cloned() {
                let edit = self.corrected(&seen);
                let answer = self
                    .rt
                    .block_on(edit_row(Arc::clone(&self.engine), target(&seen), edit))
                    .expect("answered");
                assert_eq!(
                    answer,
                    RowAnswer::Gone {},
                    "{}",
                    self.said("a contact of the other log")
                );
                let answer = self
                    .rt
                    .block_on(delete_row(Arc::clone(&self.engine), target(&seen)))
                    .expect("answered");
                assert_eq!(
                    answer,
                    RowAnswer::Gone {},
                    "{}",
                    self.said("a contact of the other log")
                );
            }
            for undo in std::mem::take(&mut self.windows[0].undo) {
                if let Undo::Import { run, .. } | Undo::Callbook { run, .. } = undo {
                    assert!(loghistory::undo_run(&self.engine, &run).0.is_err());
                }
            }
            self.deleted.clear();
            self.only(&[]);
        }
        self.windows = Default::default();
    }

    fn one_step(&mut self) {
        let w = self.g.below(2);
        if !self.windows[w].open {
            self.what = format!("window {w} opens");
            self.windows[w].open = true;
            self.reads(w);
            return;
        }
        // A window is told of a change and reads again; half the time it has not yet.
        if self.g.chance(2) {
            self.reads(w);
        }
        let pick = self.g.below(40);
        self.what = format!("window {w}, {pick}");
        match pick {
            0..=5 => self.log(),
            6..=14 => self.edit(w),
            15..=18 => self.delete(w),
            19..=21 => self.import(w),
            22..=24 => self.callbook(w),
            25..=32 => self.undo(w),
            33..=35 => self.at_once(),
            36..=37 => self.windows[w] = Window::default(),
            38 => self.restart(self.at),
            _ => self.restart(1 - self.at),
        }
    }
}

/// ★ Every order of the two windows' changes leaves each contact once, as it was last changed, in
/// the log it was made in.
#[test]
fn two_windows_on_one_log_lose_double_and_misplace_nothing_in_any_order() {
    let seeds = std::env::var("NEXUS_TWO_WINDOWS_SEEDS").unwrap_or_else(|_| "1..9".into());
    let (from, to) = seeds.split_once("..").expect("<from>..<to>");
    let (from, to): (u64, u64) = (from.parse().unwrap(), to.parse().unwrap());
    let mut counts: BTreeMap<&'static str, usize> = BTreeMap::new();
    for seed in from..to {
        let mut s = Station::new(seed);
        for step in 1..=120 {
            s.step = step;
            s.one_step();
        }
        // Both logs, once more, as a start reads them.
        s.what = "at the end".into();
        s.restart(1 - s.at);
        s.restart(1 - s.at);
        for (what, n) in s.counts {
            *counts.entry(what).or_default() += n;
        }
    }
    println!("two windows, seeds {seeds}: {counts:?}");
    for kind in [
        "log",
        "edit",
        "edit refused, changed",
        "edit refused, gone",
        "delete",
        "delete refused",
        "import",
        "callbook update",
        "undo of an edit",
        "undo of a delete",
        "undo of an import",
        "undo of a callbook update",
        "both at once",
        "restart",
        "log file switched",
    ] {
        assert!(
            counts.contains_key(kind),
            "the runs never reached: {kind}: {counts:?}"
        );
    }
}
