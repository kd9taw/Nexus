//! The automatic log copy (#700), from the shell's side: its commands, the thread that looks for
//! changes while it is on, and the quit's copy. The copy itself, its rules and what it keeps are
//! [`tempo_app::logcopy`].
//!
//! No command takes a path. The folder comes from the system's own dialog, opened here, so no page,
//! a streamed or a remote one included, can point Nexus at a folder.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use tauri::State;
use tempo_app::logcopy::{self, Lookout, Places, Refused, Tried, View, Why};

use crate::{config_dir, config_dir_for, shared_data_dir, SharedEngine};

/// The look-out's thread: running or not, and the log's counters at its last look.
struct Running {
    on: bool,
    seen: Option<(u64, u64)>,
}

static RUNNING: Mutex<Running> = Mutex::new(Running {
    on: false,
    seen: None,
});

fn running() -> std::sync::MutexGuard<'static, Running> {
    RUNNING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The data folder, and Nexus's other folders a copy may not go in.
fn places() -> Places {
    let program = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(PathBuf::from));
    Places {
        data: shared_data_dir(),
        refused: [Some(config_dir_for(None)), Some(config_dir()), program]
            .into_iter()
            .flatten()
            .collect(),
    }
}

/// Look for changes from now on, if the copy is on and nothing looks yet. Off, there is no thread:
/// the one that runs ends at its next look.
pub(crate) fn start(engine: &SharedEngine) {
    let places = places();
    let mut r = running();
    if r.on || !logcopy::config(&places.data).on {
        return;
    }
    let engine = Arc::clone(engine);
    let spawned = std::thread::Builder::new()
        .name("nexus-log-copy".into())
        .spawn(move || {
            let mut lookout = Lookout::default();
            loop {
                let on = lookout.look(&places, &engine, Instant::now());
                let mut r = running();
                r.seen = lookout.seen();
                // Asked again under the lock `start` takes: a copy turned back on since the look
                // is either seen here or finds no thread and starts one.
                if !on && !logcopy::config(&places.data).on {
                    r.on = false;
                    return;
                }
                drop(r);
                std::thread::sleep(logcopy::TICK);
            }
        });
    match spawned {
        Ok(_) => r.on = true,
        Err(e) => tempo_core::applog::warn("logbook", &format!("the log's copy: {e}")),
    }
}

/// The quit's copy, when one is due: after the radio has stopped and the logbook is saved.
pub(crate) fn at_exit(engine: &SharedEngine) {
    // No look-out, no copy: it is off, or this computer drives another station and has no log.
    let seen = {
        let r = running();
        if !r.on {
            return;
        }
        r.seen
    };
    logcopy::at_exit(&places(), engine, seen, logcopy::AT_EXIT);
}

async fn off_the_runtime<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, Refused> + Send + 'static,
) -> Result<T, Refused> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .unwrap_or_else(|e| {
            Err(Refused {
                why: Why::Other,
                detail: e.to_string(),
            })
        })
}

/// Copy the log now and say how the copy stands. A copy that failed is in the answer, beside the
/// last good one; only one never tried is an error.
fn copy_and_view(places: &Places, engine: &SharedEngine) -> Result<View, Refused> {
    match logcopy::copy_now(places, engine) {
        Tried::Refused(r) if r.why == Why::Busy => Err(r),
        _ => Ok(logcopy::view(&places.data)),
    }
}

/// How the log's copy stands, for Settings.
#[tauri::command(async)]
pub(crate) fn get_log_copy() -> View {
    logcopy::view(&shared_data_dir())
}

/// Turn the copy on, which makes one now, or off. On is refused while no folder is picked.
#[tauri::command]
pub(crate) async fn set_log_copy(
    state: State<'_, SharedEngine>,
    on: bool,
) -> Result<View, Refused> {
    let engine = Arc::clone(&state);
    off_the_runtime(move || {
        let places = places();
        logcopy::set_on(&places, on)?;
        if !on {
            return Ok(logcopy::view(&places.data));
        }
        start(&engine);
        copy_and_view(&places, &engine)
    })
    .await
}

/// Ask for a folder in the system's own dialog, take it, and copy the log there now. `None`: the
/// dialog was cancelled, and nothing changed. The callback form, for the reason
/// `pick_data_folder` gives.
#[tauri::command]
pub(crate) async fn pick_log_copy_folder(
    app: tauri::AppHandle,
    state: State<'_, SharedEngine>,
) -> Result<Option<View>, Refused> {
    use tauri_plugin_dialog::DialogExt;
    let engine = Arc::clone(&state);
    let mut dialog = app.dialog().file();
    if let Some(folder) = logcopy::config(&shared_data_dir()).folder {
        dialog = dialog.set_directory(folder);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let Some(folder) = rx.await.ok().flatten().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    off_the_runtime(move || {
        let places = places();
        logcopy::set_folder(&places, &folder)?;
        start(&engine);
        copy_and_view(&places, &engine).map(Some)
    })
    .await
}

/// Copy the log now, whatever is due.
#[tauri::command]
pub(crate) async fn log_copy_now(state: State<'_, SharedEngine>) -> Result<View, Refused> {
    let engine = Arc::clone(&state);
    off_the_runtime(move || copy_and_view(&places(), &engine)).await
}
