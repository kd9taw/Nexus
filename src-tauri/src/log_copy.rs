//! The automatic log copy (#700), from the shell's side: its commands, and when the launch, the
//! running window and the quit call on it. The copy itself, its look-out, its rules and what it
//! keeps are [`tempo_app::logcopy`].
//!
//! No command takes a path. The folder comes from the system's own dialog, opened here, so no page,
//! a streamed or a remote one included, can point Nexus at a folder.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;
use tempo_app::logcopy::{self, Places, Refused, View, Why, Window};

use crate::{config_dir, config_dir_for, shared_data_dir, SharedEngine};

static WINDOW: Window = Window::new();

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

/// The launch has attached the log: copy it from now on, while the copy is on.
pub(crate) fn log_open(engine: &SharedEngine) {
    WINDOW.log_open(&places(), engine);
}

/// Now and then: another window on this data folder may have turned the copy on.
pub(crate) fn look_out(engine: &SharedEngine) {
    WINDOW.look_out(&places(), engine);
}

/// The quit's copy, when one is due: after the radio has stopped and the logbook is saved.
pub(crate) fn at_exit(engine: &SharedEngine) {
    WINDOW.at_exit(&places(), engine, logcopy::AT_EXIT);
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

/// How the log's copy stands, for Settings.
#[tauri::command(async)]
pub(crate) fn get_log_copy(state: State<'_, SharedEngine>) -> Result<View, Refused> {
    WINDOW.view(&places(), &state)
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
        if on {
            WINDOW.copy_now(&places, &engine)
        } else {
            WINDOW.view(&places, &engine)
        }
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
    if let Some(folder) = logcopy::config(&shared_data_dir())
        .ok()
        .and_then(|c| c.folder)
    {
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
        WINDOW.copy_now(&places, &engine).map(Some)
    })
    .await
}

/// Copy the log now, whatever is due.
#[tauri::command]
pub(crate) async fn log_copy_now(state: State<'_, SharedEngine>) -> Result<View, Refused> {
    let engine = Arc::clone(&state);
    off_the_runtime(move || WINDOW.copy_now(&places(), &engine)).await
}
