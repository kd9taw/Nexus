//! The question at the start: the folder the log is kept in is gone, or the log in it.
//!
//! Nexus used to make the folder again and open an empty log there, and said so only in the
//! diagnostic log. Now a start that would open a NEW log where the station has one already opens
//! nothing and asks ([`ask`]): try again, choose another folder, or start a new log on purpose.
//!
//! ## When it asks
//!
//! [`judge`] looks at the folder and changes nothing. A log that is there is opened, always. One
//! that is not is asked about, unless this start is one that makes a log: a first install, or a
//! folder the operator chose knowing it has none ([`Memory::fresh`]). A first install is never
//! asked. What it goes by is [`Memory`]: the folders a log was opened in here, kept beside the
//! default profile's settings, never in the folder that may be missing.
//!
//! ## Nothing runs behind it
//!
//! The question is an app of its own ([`run`]), as client mode is: `run` in `lib.rs` branches here
//! before the settings are opened for writing and before any log, Engine, radio or feed exists.
//! So nothing can transmit while it is open, and there is no transmission for a Stop to stop. The
//! answer starts Nexus again, which looks again. The one thing it opens beside its window is the
//! contact port, to KEEP what other programs log meanwhile ([`tempo_app::held_contacts`]).
//!
//! ## Contacts logged after a copy
//!
//! "Copy my log and data there" takes effect at the next start, and until then this window, and
//! any radio window left open longer, goes on logging in the old folder. [`carry_over`] brings
//! those contacts into the log in use, each once, by the id it has in both.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tempo_core::logbook::sqlite::LogDb;

use crate::{
    config_base, config_dir_for, data_folder_location, now_unix, shared_data_dir,
    station_folder_locked, Pointer, SharedEngine, LOG_FILE_NAME,
};

#[cfg(test)]
mod tests;

// --- What this computer remembers ---------------------------------------------------------------

/// [`Memory`]'s file, beside the default profile's settings.
const MEMORY_FILE: &str = "log-folders.json";
/// How long after the last contact it brought a copy's old folder is still looked at.
const CARRY_DAYS: i64 = 30;

/// What this computer remembers of the folders its log was in.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Memory {
    /// The folders a log was opened in.
    opened: Vec<OpenedIn>,
    /// The folders a log is to be started in: chosen on purpose, or a first install's.
    fresh: Vec<PathBuf>,
    /// The last "Copy my log and data there".
    carry: Option<Carry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenedIn {
    folder: PathBuf,
    /// Whether the log held a contact.
    contacts: bool,
}

/// A copy of the log from one folder to another, made while the first was in use.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Carry {
    from: PathBuf,
    to: PathBuf,
    /// The last change the copy holds, in the order of the log's history. None when the old folder
    /// keeps its log in `log.adi` alone.
    after: Option<i64>,
    /// When it was copied, or last brought a contact (Unix seconds).
    since: i64,
}

impl Memory {
    fn read(base: &Path) -> Memory {
        std::fs::read_to_string(base.join(MEMORY_FILE))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    /// Read it, change it and keep it, one window at a time. Written only when it changed.
    fn change(base: &Path, f: impl FnOnce(&mut Memory)) {
        let _ = std::fs::create_dir_all(base);
        let lock = std::fs::File::create(base.join("log-folders.lock")).ok();
        if let Some(lock) = &lock {
            let _ = lock.lock();
        }
        let before = Memory::read(base);
        let mut now = before.clone();
        f(&mut now);
        if now != before {
            let kept = serde_json::to_string_pretty(&now)
                .is_ok_and(|text| crate::write_json_atomic(&base.join(MEMORY_FILE), &text));
            if !kept {
                tempo_core::applog::warn("logbook", "could not note which folder the log is in");
            }
        }
    }

    fn opened_in(&self, folder: &Path) -> Option<&OpenedIn> {
        self.opened.iter().find(|o| o.folder == folder)
    }

    /// `folder` is to start a new log: chosen on purpose, or a first install's.
    fn start_in(&mut self, folder: &Path) {
        self.opened.retain(|o| o.folder != folder);
        if !self.fresh.iter().any(|f| f == folder) {
            self.fresh.push(folder.to_path_buf());
        }
    }
}

// --- What is in a folder ------------------------------------------------------------------------

/// What a look at a folder finds. A look makes nothing.
#[derive(Debug, Clone, PartialEq)]
enum Found {
    Log,
    /// The folder is there and has no log in it.
    NoLog,
    NoFolder,
    /// The folder or its log could not be looked at, in the system's words.
    Unreadable(String),
}

fn look(folder: &Path) -> Found {
    use std::io::ErrorKind::NotFound;
    match std::fs::metadata(folder) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => return Found::Unreadable("it is a file, not a folder".into()),
        Err(e) if e.kind() == NotFound => return Found::NoFolder,
        Err(e) => return Found::Unreadable(e.to_string()),
    }
    let log = folder.join(LOG_FILE_NAME);
    for file in [
        tempo_core::logbook::migrate::database_path(&log),
        log.clone(),
    ] {
        match std::fs::metadata(&file) {
            Ok(m) if m.len() > 0 => return Found::Log,
            Ok(_) => {}
            Err(e) if e.kind() == NotFound => {}
            Err(e) => return Found::Unreadable(e.to_string()),
        }
    }
    Found::NoLog
}

/// Whether the log in `folder` holds a contact. A log that cannot be read is taken to: its own
/// opening says what is wrong with it.
fn holds_contacts(folder: &Path) -> bool {
    let log = folder.join(LOG_FILE_NAME);
    let db = tempo_core::logbook::migrate::database_path(&log);
    let in_db = db.is_file()
        && LogDb::open_reader(&db)
            .and_then(|db| db.row_count())
            .map_or(true, |n| n > 0);
    in_db
        || std::fs::read(&log).is_ok_and(|text| {
            text.windows(5)
                .any(|w| w.eq_ignore_ascii_case(b"<EOR>") || w.eq_ignore_ascii_case(b"<CALL"))
        })
}

// --- The judgement ------------------------------------------------------------------------------

/// Where this start keeps its log, and who says so.
#[derive(Debug, Clone, PartialEq)]
enum Home {
    /// `NEXUS_DATA_DIR`.
    Variable(PathBuf),
    /// Chosen in Settings.
    Chosen(PathBuf),
    /// Chosen in Settings, in a file that can no longer be read.
    Lost,
    Standard(PathBuf),
}

fn home_now(base: &Path) -> Home {
    #[cfg(not(test))]
    if let Some(d) = std::env::var_os("NEXUS_DATA_DIR").filter(|s| !s.is_empty()) {
        return Home::Variable(PathBuf::from(d));
    }
    match crate::data_dir_pointer_in(base) {
        Pointer::To(folder) => Home::Chosen(folder),
        Pointer::Damaged => Home::Lost,
        Pointer::None => Home::Standard(config_base().join("tempo")),
    }
}

/// Why the log is not opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Why {
    /// The folder is not there.
    Missing,
    /// The folder is there, and the log that was in it is not.
    NoLog,
    /// The log there is empty, and the one last opened there held contacts.
    Emptied,
    Unreadable,
    /// Which folder it is can no longer be read.
    Lost,
}

/// What stops this start from opening a log, or none. `ran_before`: this computer has run Nexus
/// already. Looks only: nothing is made or changed.
fn judge(home: &Home, memory: &Memory, ran_before: bool) -> Option<Why> {
    let folder = match home {
        Home::Lost => return Some(Why::Lost),
        Home::Variable(f) | Home::Chosen(f) | Home::Standard(f) => f,
    };
    let opened = memory.opened_in(folder);
    let gone = match look(folder) {
        Found::Log => {
            return (opened.is_some_and(|o| o.contacts) && !holds_contacts(folder))
                .then_some(Why::Emptied)
        }
        Found::Unreadable(_) => return Some(Why::Unreadable),
        Found::NoFolder => Why::Missing,
        Found::NoLog => Why::NoLog,
    };
    if memory.fresh.contains(folder) {
        return None;
    }
    let had_a_log = opened.is_some()
        || match home {
            Home::Chosen(_) => true,
            Home::Variable(_) => ran_before,
            Home::Standard(_) | Home::Lost => false,
        };
    had_a_log.then_some(gone)
}

/// What this start asks before it opens any log, or none.
pub(crate) fn ask() -> Option<Question> {
    let base = config_dir_for(None);
    let (home, memory) = (home_now(&base), Memory::read(&base));
    let ran_before = base.join("settings.json").exists() || memory != Memory::default();
    let why = judge(&home, &memory, ran_before);
    if why.is_none() && !ran_before {
        // A first install. Should this start be cut off before its log is made, the next is not
        // asked about it either.
        if let Home::Variable(folder) = &home {
            Memory::change(&base, |m| m.start_in(folder));
        }
    }
    Some(Question::of(&home, why?))
}

/// What the screen says and offers.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Question {
    why: Why,
    /// The folder the log was in; none when that can no longer be read.
    folder: Option<String>,
    /// The system's words for a folder it could not look at.
    detail: Option<String>,
    /// Why this window may not choose another folder ([`station_folder_locked`]), or none.
    locked: Option<&'static str>,
    /// Where "Start a new log" starts it; none when the operator picks the folder, the standard
    /// one having a log already.
    new_log_in: Option<String>,
    /// The standard folder, when it has a log and is not the one that is missing.
    log_in_standard: Option<String>,
    /// How many contacts other programs sent while this has been open.
    kept: usize,
}

impl Question {
    fn of(home: &Home, why: Why) -> Question {
        let standard = config_base().join("tempo");
        let folder = match home {
            Home::Variable(f) | Home::Chosen(f) | Home::Standard(f) => Some(f.clone()),
            Home::Lost => None,
        };
        let text = |p: &Path| p.to_string_lossy().into_owned();
        let standard_has_one =
            folder.as_deref() != Some(&standard) && look(&standard) == Found::Log;
        let new_log_in = match home {
            Home::Variable(f) => Some(text(f)),
            _ => (!standard_has_one).then(|| text(&standard)),
        };
        let detail = folder.as_deref().and_then(|f| match look(f) {
            Found::Unreadable(e) => Some(e),
            _ => None,
        });
        Question {
            why,
            folder: folder.as_deref().map(text),
            detail,
            locked: station_folder_locked(),
            new_log_in,
            log_in_standard: standard_has_one.then(|| text(&standard)),
            kept: 0,
        }
    }
}

// --- The answers --------------------------------------------------------------------------------

/// What choosing a folder came to.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "did", content = "folder")]
pub(crate) enum Chose {
    /// It is the station's folder from now on.
    Taken,
    /// It has no log: nothing changed, and the operator is asked whether to start one there.
    NoLog(String),
    /// Asked to start a new log in a folder that has one: nothing changed.
    HasLog(String),
}

/// Take `target` for the station's folder: with the log it has, or, on purpose, for a new one.
fn choose(
    base: &Path,
    target: &Path,
    new_log: bool,
    install: Option<&Path>,
    mounts: Option<&str>,
) -> Result<Chose, String> {
    let text = |p: &Path| p.to_string_lossy().into_owned();
    match (look(target), new_log) {
        (Found::Log, true) => return Ok(Chose::HasLog(text(target))),
        (Found::NoLog, false) => return Ok(Chose::NoLog(text(target))),
        (Found::NoFolder, false) => return Err(format!("{} is not there.", target.display())),
        _ => {}
    }
    let folder = crate::validate_data_dir_target(target, install, mounts)?;
    if new_log {
        Memory::change(base, |m| {
            m.start_in(target);
            m.start_in(&folder);
        });
    }
    crate::write_data_dir_pointer_in(base, &folder)?;
    Ok(Chose::Taken)
}

/// Start a new log where the question said it would: the folder the variable names, or the
/// standard one.
fn start_new(base: &Path, home: &Home) -> Result<Chose, String> {
    let standard = config_base().join("tempo");
    let folder = match home {
        Home::Variable(f) => f.clone(),
        _ => standard,
    };
    // An empty log where the last one held contacts is the new log.
    if look(&folder) == Found::Log && holds_contacts(&folder) {
        return Ok(Chose::HasLog(folder.to_string_lossy().into_owned()));
    }
    std::fs::create_dir_all(&folder)
        .map_err(|e| format!("Could not create {}: {e}", folder.display()))?;
    Memory::change(base, |m| m.start_in(&folder));
    if !matches!(home, Home::Variable(_)) {
        crate::clear_data_dir_pointer_in(base)?;
    }
    Ok(Chose::Taken)
}

// --- The question's own app ---------------------------------------------------------------------

/// What the question's window shows, and the contacts kept behind it.
struct Asking {
    question: Mutex<Question>,
    kept: Arc<AtomicUsize>,
}

impl Asking {
    fn now(&self) -> Question {
        let mut q = self
            .question
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        q.kept = self.kept.load(Ordering::SeqCst);
        q
    }
}

fn start_again(app: &tauri::AppHandle) {
    tempo_core::applog::info("startup", "the log's folder is settled: Nexus starts again");
    tempo_core::applog::flush();
    // The next start finds this window's profile still held for a moment, and must read that as
    // one on its way out, not as a window to bring forward.
    crate::QUIT_CLEANUP_RAN.store(true, Ordering::SeqCst);
    app.request_restart();
}

fn may_choose() -> Result<(), String> {
    crate::may_change_station_folder()
}

/// The question, as it stands.
#[tauri::command(async)]
fn log_folder_question(asking: tauri::State<'_, Asking>) -> Question {
    asking.now()
}

/// Look again: the log is there and Nexus starts, or the question as it now stands.
#[tauri::command(async)]
fn log_folder_try_again(
    app: tauri::AppHandle,
    asking: tauri::State<'_, Asking>,
) -> Option<Question> {
    match ask() {
        None => {
            start_again(&app);
            None
        }
        Some(question) => {
            *asking.question.lock().unwrap_or_else(|e| e.into_inner()) = question;
            Some(asking.now())
        }
    }
}

/// The system's own folder dialog. `None`: it was cancelled. The callback form, for the reason
/// `pick_data_folder` gives.
#[tauri::command(async)]
async fn log_folder_pick(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let folder = rx.await.ok().flatten()?.into_path().ok()?;
    Some(folder.to_string_lossy().into_owned())
}

/// Use `folder`, with the log it has or for a new one.
#[tauri::command(async)]
fn log_folder_use(app: tauri::AppHandle, folder: String, new_log: bool) -> Result<Chose, String> {
    may_choose()?;
    let install = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    let chose = choose(
        &config_dir_for(None),
        Path::new(folder.trim()),
        new_log,
        install.as_deref(),
        data_folder_location::mount_table().as_deref(),
    )?;
    if chose == Chose::Taken {
        start_again(&app);
    }
    Ok(chose)
}

/// Start a new log where the question says ([`Question::new_log_in`]).
#[tauri::command(async)]
fn log_folder_start_new(app: tauri::AppHandle) -> Result<Chose, String> {
    let base = config_dir_for(None);
    let home = home_now(&base);
    if !matches!(home, Home::Variable(_)) {
        may_choose()?;
    }
    let chose = start_new(&base, &home)?;
    if chose == Chose::Taken {
        start_again(&app);
    }
    Ok(chose)
}

/// What the app's page is asked for, to show the question and nothing else (`ui/src/main.tsx`).
const ASK: &str = "ask=log-folder";

/// Ask, and open nothing else until it is answered (see the header).
pub(crate) fn run(question: Question) {
    tempo_core::applog::warn(
        "startup",
        &format!(
            "no log is opened: {:?}, folder {}; asking",
            question.why,
            question.folder.as_deref().unwrap_or("unknown")
        ),
    );
    let (stop, kept) = (
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicUsize::new(0)),
    );
    let mut listening = tempo_app::held_contacts::listen(
        &held_path(),
        &tempo_app::settings::Settings::load(&crate::settings_path()),
        &stop,
        &kept,
    );
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(crate::browser_keys::init())
        .manage(Asking {
            question: Mutex::new(question),
            kept,
        })
        .invoke_handler(tauri::generate_handler![
            log_folder_question,
            log_folder_try_again,
            log_folder_pick,
            log_folder_use,
            log_folder_start_new,
        ])
        .setup(|app| {
            let _ = crate::TV_APP.set(app.handle().clone());
            if let Some(main) = app.get_webview_window("main") {
                let waiting = main.url()?;
                let mut url = crate::app_address(&waiting)
                    .ok_or_else(|| format!("no app address beside {waiting}"))?;
                url.set_query(Some(ASK));
                main.navigate(url)?;
                main.show()?;
                let _ = main.set_focus();
            }
            if let Some(splash) = app.get_webview_window("splashscreen") {
                let _ = splash.close();
            }
            crate::startup_reached_window();
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the question ends Nexus, with nothing opened and nothing changed.
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    window.app_handle().exit(0);
                }
            }
        })
        .build(crate::context());
    let app = match built {
        Ok(app) => app,
        Err(e) => {
            let why = format!("the question about the log's folder could not be shown: {e}");
            tempo_core::applog::error("startup", &why);
            crate::show_startup_failure(&why);
            return;
        }
    };
    app.run(move |_, event| {
        if let tauri::RunEvent::Exit = event {
            // What is still in the sockets is kept before they close.
            stop.store(true, Ordering::SeqCst);
            for thread in listening.drain(..) {
                let _ = thread.join();
            }
        }
    });
}

// --- Once a log is open -------------------------------------------------------------------------

fn held_path() -> PathBuf {
    config_dir_for(None).join(tempo_app::held_contacts::FILE_NAME)
}

/// Note that a log is kept in the folder in use, for the next start to go by.
pub(crate) fn note_opened() {
    note_opened_in(&config_dir_for(None), &shared_data_dir());
}

fn note_opened_in(base: &Path, folder: &Path) {
    // Before its first contact a log kept in `log.adi` alone is no file yet: nothing to note.
    if look(folder) != Found::Log {
        return;
    }
    let contacts = holds_contacts(folder);
    Memory::change(base, |m| {
        m.fresh.retain(|f| f != folder);
        match m.opened.iter_mut().find(|o| o.folder == folder) {
            Some(o) => o.contacts = contacts,
            None => m.opened.push(OpenedIn {
                folder: folder.to_path_buf(),
                contacts,
            }),
        }
    });
}

/// The launch has attached the log: note its folder, bring in what was logged in the old folder
/// since a copy, and log what other programs sent while the question was open. On a thread of its
/// own, for the disks it reads.
pub(crate) fn log_open(engine: &SharedEngine) {
    let engine = Arc::clone(engine);
    let spawned = std::thread::Builder::new()
        .name("nexus-log-folder".into())
        .spawn(move || {
            note_opened();
            look_out(&engine);
            let line = |who: &'static str| -> tempo_app::freedv::Note {
                Arc::new(move |level, msg| crate::conn_log(who, level, msg))
            };
            let read = tempo_app::held_contacts::log_them(
                &engine,
                &held_path(),
                &line("FreeDV"),
                &line("Other programs"),
            );
            match read {
                Ok(0) => {}
                Ok(n) => tempo_core::applog::info(
                    "logbook",
                    &format!("{n} contacts other programs sent while no log was open: read back"),
                ),
                Err(e) => tempo_core::applog::error(
                    "logbook",
                    &format!("contacts other programs sent could not be read back, kept: {e}"),
                ),
            }
        });
    if let Err(e) = spawned {
        tempo_core::applog::error(
            "logbook",
            &format!("the log's folder is not looked at: {e}"),
        );
    }
}

/// Now and then: a window still open on the old folder may have logged a contact there.
pub(crate) fn look_out(engine: &SharedEngine) {
    match carry_over(
        engine,
        &config_dir_for(None),
        &shared_data_dir(),
        now_unix(),
    ) {
        Ok(0) => {}
        Ok(n) => tempo_core::applog::info(
            "logbook",
            &format!("{n} contacts logged in the old folder after the copy: added to this log"),
        ),
        Err(e) => tempo_core::applog::warn(
            "logbook",
            &format!("the old folder's later contacts are not in this log yet: {e}"),
        ),
    }
}

/// Settings chose `to`. `copied_from` when the log was copied there from the folder in use. Called
/// before the choice is written, so that a choice is never without what it needs.
pub(crate) fn note_choice(base: &Path, to: &Path, copied_from: Option<&Path>, now: i64) {
    let after = tempo_core::logbook::migrate::database_path(&to.join(LOG_FILE_NAME));
    // Read from the copy: whatever was logged while it was being made is after it.
    let after = after
        .is_file()
        .then(|| LogDb::open_reader(&after).and_then(|db| db.history_last_seq()))
        .and_then(Result::ok);
    let starts_new = look(to) != Found::Log;
    Memory::change(base, |m| {
        if starts_new {
            m.start_in(to);
        }
        m.carry = copied_from.map(|from| Carry {
            from: from.to_path_buf(),
            to: to.to_path_buf(),
            after,
            since: now,
        });
    });
}

/// Settings went back to the standard folder: a copy that was waiting for the next start is off.
pub(crate) fn forget_copy(base: &Path) {
    Memory::change(base, |m| m.carry = None);
}

/// Bring the contacts added in the old folder since the copy into the log in use, in `folder`:
/// each under the id it has there, so none comes in twice, and never one deleted here since. The
/// old folder is only read. How many it added.
fn carry_over(
    engine: &Mutex<tempo_app::engine::Engine>,
    base: &Path,
    folder: &Path,
    now: i64,
) -> Result<usize, String> {
    let same = |a: &Path, b: &Path| {
        let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
        real(a) == real(b)
    };
    let Some(carry) = Memory::read(base).carry.filter(|c| same(&c.to, folder)) else {
        return Ok(0);
    };
    if look(&carry.from) != Found::Log {
        return Ok(0);
    }
    let log = carry.from.join(LOG_FILE_NAME);
    let db = tempo_core::logbook::migrate::database_path(&log);
    let (rows, after) = if db.is_file() {
        LogDb::open_reader(&db)
            .and_then(|db| {
                db.in_one_snapshot(|db| {
                    let after = db.history_last_seq()?;
                    let rows = match carry.after {
                        Some(at) => {
                            let ids: Vec<_> = db.history_touched_after(at)?.into_keys().collect();
                            db.rows_by_ids(&ids)?
                        }
                        // Copied as `log.adi` alone, and made a database since.
                        None => db.load_all()?,
                    };
                    Ok((rows, Some(after)))
                })
            })
            .map_err(|e| e.to_string())?
    } else {
        let bytes = std::fs::read(&log).map_err(|e| e.to_string())?;
        let rows = tempo_core::logbook::parse_adif(&String::from_utf8_lossy(&bytes));
        (rows, None)
    };
    let here = tempo_core::logbook::migrate::database_path(&folder.join(LOG_FILE_NAME));
    let deleted_here: std::collections::HashSet<_> = if rows.is_empty() || !here.is_file() {
        Default::default()
    } else {
        // One that cannot be read brings nothing in now, rather than a contact deleted here.
        LogDb::open_reader(&here)
            .and_then(|db| db.history_deleted(usize::MAX >> 1))
            .map(|gone| gone.into_iter().map(|e| e.qso_id).collect())
            .map_err(|e| e.to_string())?
    };
    let text: String = rows
        .iter()
        .filter(|r| r.id.is_some_and(|id| !deleted_here.contains(&id)))
        .map(tempo_core::logbook::adif_record_own_log)
        .collect();
    let added = if text.is_empty() {
        0
    } else {
        tempo_app::logwrite::carry_over(engine, &text)?
    };
    Memory::change(base, |m| {
        let Some(c) = m.carry.as_mut().filter(|c| c.to == carry.to) else {
            return;
        };
        c.after = after.or(c.after);
        if added > 0 {
            c.since = now;
        } else if now - c.since > CARRY_DAYS * 86_400 {
            m.carry = None;
        }
    });
    Ok(added)
}
