//! Window geometry persistence — the SHELL half, for the main window and every pop-out.
//!
//! Bug #10 (1.0.1, Kubuntu 26.04 AppImage): the operator sets a custom UI scale for a
//! 4K HiDPI panel, drags the window to fit it, quits — and the next launch restores the
//! scale but opens the window at the `tauri.conf.json` default box. Nothing persisted
//! the window at all, so the same corner got re-dragged every day.
//!
//! The POLICY lives in [`tempo_app::window_geometry`], deliberately free of Tauri and
//! fully unit-tested: what to write on close, and what to apply at launch given the
//! monitors attached *right now*. This module is the adapter — it reads the live window,
//! transcribes the monitor list, and applies the answer. It holds no arithmetic beyond
//! the physical→logical divide, on purpose: the interesting cases (a monitor unplugged
//! between sessions, a smaller screen than last time, mixed DPI) cannot be reproduced in
//! CI with a real window, so they are decided where they *can* be tested.
//!
//! **The rule this satisfies** (CLAUDE.md, "UI layout contract"): *anything persisted
//! that encodes a size/position/scale is CLAMPED ON LOAD against the current
//! window/monitors, not just at drag time.* The band map shipped the other way once and
//! reopened fully off-screen after a monitor was unplugged; its only rescue command
//! lived ON the window nobody could reach. The main window has no such command at all,
//! so here an unreachable window is terminal — [`restore`] drops a position that lands
//! nowhere and centres instead, every time, and that is the whole reason the check is on
//! the LOAD path rather than the drag path.
//!
//! **One file, one arrangement per monitor set-up** (`windows.json`, beside `settings.json` and
//! so per profile; policy in [`arrangement`]). Every window's place is filed under the monitors
//! attached when it was recorded, so a day with the laptop alone never overwrites the shack's
//! three-monitor arrangement, and a set-up not seen before derives each window's place from the
//! last one. The previous version's files (`window-main.json`, `window-<name>.json`) are read
//! once into it and never written again or deleted: going back a version finds them as they were.
//!
//! **Every pop-out remembers** ([`remembers`]), and the ones open when Nexus quits are offered
//! back at the next start ([`windows_to_reopen`]). A place is recorded when a window closes, when
//! Nexus quits, and two seconds after a window stops moving ([`note_moved`]), so a crash loses
//! nothing.
//!
//! Sibling: `sanitize_free_bandmap_rect` in `lib.rs` does this job for the torn-off band
//! map, which keeps its own dock-aware file (`bandmap-window-<name>.json`) for its box; only
//! whether it was open is kept here. The two are deliberately not merged — that one is entangled
//! with the band map's dock state, and unifying them would mean moving dock policy too.
//!
//! **Never a window call while the file is locked.** A window's size, position and monitors are
//! answered by the event loop's thread; the two-second timer asks from a thread of its own. Every
//! read of a live window happens before [`with_store`] takes its lock, so the event loop can never
//! be waiting on the lock while the lock waits on the event loop.

use crate::chains::{panel_key, Instance};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tauri::{Manager, WindowEvent};
use tempo_app::window_geometry::arrangement::{
    self, Found, Loaded, Placement, Screen, WindowsFile,
};
use tempo_app::window_geometry::{self as geom, WindowGeometry, WorkArea};

/// Where every window's place lives: `<config_dir>/windows.json`, a sibling of `settings.json`
/// and so automatically PER-PROFILE — a window bound to a second radio remembers its own
/// box instead of fighting the first one's.
fn windows_path() -> std::path::PathBuf {
    crate::settings_path().with_file_name("windows.json")
}

/// One process-wide lock over `windows.json`: the close handlers, the quit and the two-second
/// timer each read it, change one window and write it back.
static STORE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// The previous version's records, one file a window beside `settings.json`: `window-main.json`
/// as `main`, `window-<name>.json` as `<name>`. Each read as it always was ([`PanelRecord`]'s
/// shape: the box, stay-behind and the pin), whatever else is in the folder ignored.
fn old_records() -> Vec<(String, Placement)> {
    let Some(dir) = crate::settings_path()
        .parent()
        .map(std::path::Path::to_path_buf)
    else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out: Vec<(String, Placement)> = entries
        .flatten()
        .filter_map(|e| {
            let file = e.file_name().to_str()?.to_string();
            let name = file
                .strip_prefix("window-")?
                .strip_suffix(".json")?
                .to_string();
            let valid = !name.is_empty()
                && name.split('-').next().is_some_and(|slug| {
                    !slug.is_empty() && slug.chars().all(|c| c.is_ascii_alphanumeric())
                });
            if !valid {
                return None;
            }
            let rec = load_panel(&e.path())?;
            Some((
                name,
                Placement {
                    geom: rec.geom,
                    behind: rec.behind,
                    on_top: rec.on_top,
                    ..Placement::default()
                },
            ))
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// The file as it stands, for a read: the previous version's records when there is no file yet
/// (the first start with this version, before anything was recorded), nothing for a file that
/// cannot be used.
fn read_store(screens: &[Screen]) -> WindowsFile {
    match arrangement::load(&windows_path()) {
        Loaded::File(file) => file,
        Loaded::Missing => {
            arrangement::migrated(old_records(), screens, now_secs()).unwrap_or_default()
        }
        Loaded::Unusable | Loaded::Newer | Loaded::Unreadable(_) => WindowsFile::default(),
    }
}

/// Change the file under its lock and write it back. A file from a newer version is never
/// written over: the change is dropped and its places stay as that version left them; nor is one
/// that could not be read just now (another program holding it for a moment must not cost every
/// saved place). A file that cannot be used is replaced; a missing one starts from the migration.
fn with_store<R>(
    screens: &[Screen],
    change: impl FnOnce(&mut WindowsFile) -> R,
) -> std::io::Result<R> {
    let _held = STORE.lock().unwrap_or_else(|p| p.into_inner());
    change_file(&windows_path(), screens, change)
}

/// [`with_store`]'s read, change and write of the file at `path`, the caller holding the lock.
fn change_file<R>(
    path: &std::path::Path,
    screens: &[Screen],
    change: impl FnOnce(&mut WindowsFile) -> R,
) -> std::io::Result<R> {
    let mut file = match arrangement::load(path) {
        Loaded::File(file) => file,
        Loaded::Missing => {
            arrangement::migrated(old_records(), screens, now_secs()).unwrap_or_default()
        }
        Loaded::Unusable => WindowsFile::default(),
        Loaded::Newer => {
            return Err(std::io::Error::other(
                "windows.json was written by a newer Nexus and is left as it is",
            ))
        }
        Loaded::Unreadable(why) => {
            return Err(std::io::Error::other(format!(
                "windows.json could not be read and is left as it is: {why}"
            )))
        }
    };
    let before = file.clone();
    let out = change(&mut file);
    if file != before {
        arrangement::save(path, &file)?;
    }
    Ok(out)
}

/// The monitors attached now, each with its whole rectangle, scale and name (what a set-up is
/// filed under) and its work area (what a window is fitted to). Empty when the monitor API
/// fails, which records nothing and restores to the shell's default.
fn screens(app: &tauri::AppHandle) -> Vec<Screen> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| Screen {
            monitor: arrangement::Monitor {
                name: m.name().cloned().unwrap_or_default(),
                x: f64::from(m.position().x),
                y: f64::from(m.position().y),
                w: f64::from(m.size().width),
                h: f64::from(m.size().height),
                scale: m.scale_factor(),
            },
            work: work_area_of(m),
        })
        .collect()
}

/// Transcribe a Tauri monitor into the policy layer's [`WorkArea`].
///
/// `work_area()` — not `size()`/`position()` — because the taskbar/panel/dock is not
/// usable window space: capping against the full monitor rect is how a restored window
/// ends up with its bottom edge under the panel. Physical px throughout, plus the
/// monitor's OWN scale factor, because that is what the policy layer needs to hit-test a
/// logical point the way tao does (each candidate scaled by its own DPI, first match
/// wins).
fn work_area_of(m: &tauri::Monitor) -> WorkArea {
    let wa = m.work_area();
    WorkArea {
        x: wa.position.x as f64,
        y: wa.position.y as f64,
        w: wa.size.width as f64,
        h: wa.size.height as f64,
        scale: m.scale_factor(),
    }
}

/// The monitors attached right now, and the primary (where a dropped position re-centres).
/// Both best-effort: a monitor API failure yields an empty list, which [`geom::restore`]
/// reads as "cap against nothing, floor at the minimum, centre" — never as a reason to
/// replay a stale rect.
fn monitors(app: &tauri::AppHandle) -> (Vec<WorkArea>, Option<WorkArea>) {
    let all = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(work_area_of)
        .collect();
    let primary = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| work_area_of(&m));
    (all, primary)
}

/// The window's live box in LOGICAL px, with its maximised flag.
///
/// `inner_size` is the content box (what `set_size` sets) and `outer_position` the frame
/// origin (what `set_position` sets), so each round-trips on its own axis. Both come back
/// physical and are divided by this window's scale factor — the same conversion
/// `capture_bandmap_window` uses. Under mixed DPI that logical position is re-resolved by
/// tao against each monitor's own DPI on the way back in, which is exactly why
/// [`geom::restore`] validates per monitor rather than trusting this one scale factor.
fn live_geometry(window: &tauri::WebviewWindow) -> Option<WindowGeometry> {
    let scale = window.scale_factor().unwrap_or(1.0);
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let (Ok(size), Ok(pos)) = (window.inner_size(), window.outer_position()) else {
        return None;
    };
    Some(WindowGeometry {
        w: size.width as f64 / scale,
        h: size.height as f64 / scale,
        x: pos.x as f64 / scale,
        y: pos.y as f64 / scale,
        maximized: window.is_maximized().unwrap_or(false),
    })
}

/// Apply the saved box to the main window, clamped against the monitors attached NOW.
///
/// Called from `setup()`, where the window still has `"visible": false` from
/// `tauri.conf.json` — the box is in place before the operator ever sees the window, so
/// there is no open-then-jump. (That hidden window is also why the size is applied before
/// `center()`: centring the default box and *then* resizing would leave it off-centre.)
fn restore(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let (_, primary) = monitors(app);
    let screens = screens(app);
    let found = read_store(&screens).find(&screens, MAIN);
    // No fallback position for the main window: a place whose monitor is gone is dropped and the
    // window centred on the primary, as it always was.
    let Some(r) = arrangement::place(
        found.as_ref(),
        &screens,
        primary,
        None,
        geom::MIN_INNER,
        frame_of(window),
    ) else {
        // First launch, no file, or a corrupt one: leave the window exactly as the shell
        // built it. `tauri.conf.json` already centres it at its default size, and this
        // module deliberately never invents a second default.
        return;
    };
    let _ = window.set_size(tauri::LogicalSize::new(r.w, r.h));
    match r.position {
        Some((x, y)) => {
            let _ = window.set_position(tauri::LogicalPosition::new(x, y));
        }
        // The saved top-left lands on no attached monitor — the unplugged-monitor case.
        // Centre instead of replaying a rect nothing displays.
        None => {
            let _ = window.center();
        }
    }
    if r.maximized {
        // Best-effort on a not-yet-mapped window: some window managers only honour a
        // maximise request once the window is shown. Failing here degrades to the restore
        // rect — the right size, on screen, un-maximised — never to a lost window.
        maximize_hidden(app, window);
    }
}

/// The window's frame — title bar and borders, outer size less inner — in logical px, so the
/// restore can fit the WHOLE window on the monitor rather than only its content. The window is
/// built (hidden, decorated) by the time [`restore`] runs, so both sizes are its own; `(0, 0)`
/// where either cannot be read, which fits the content as before.
fn frame_of(window: &tauri::WebviewWindow) -> (f64, f64) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let scale = if scale > 0.0 { scale } else { 1.0 };
    match (window.outer_size(), window.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            f64::from(outer.width.saturating_sub(inner.width)) / scale,
            f64::from(outer.height.saturating_sub(inner.height)) / scale,
        ),
        _ => (0.0, 0.0),
    }
}

/// Maximise the main window while it is still hidden, without the operator ever seeing it.
///
/// On Windows a plain `maximize()` shows it: tao maximises with `ShowWindow(SW_MAXIMIZE)`,
/// which also shows a hidden window, and only then hides it again with `SW_HIDE`. A launch
/// that restored a maximised window drew an empty full-screen frame around the splash for a
/// moment, then took it away until the app was ready. So the window is cloaked
/// (`DWMWA_CLOAK`: Windows keeps it, nothing draws it) for that one call and uncloaked
/// straight after, still hidden and now maximised — the show at the end of the launch is
/// untouched. All three run on the main thread, where tao applies the maximise as it is
/// called, so the uncloak cannot overtake it; and if the window handle is unavailable the
/// maximise is made as before, flash and all, never skipped.
#[cfg(windows)]
fn maximize_hidden(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};
    let Ok(hwnd) = window.hwnd() else {
        let _ = window.maximize();
        return;
    };
    let hwnd = hwnd.0 as isize;
    let cloak = move |on: bool| {
        let on = i32::from(on);
        // SAFETY: `hwnd` is the live main window's handle, and the attribute is a BOOL read
        // from a local that outlives the call.
        unsafe {
            DwmSetWindowAttribute(
                hwnd as _,
                DWMWA_CLOAK as u32,
                &on as *const i32 as *const _,
                std::mem::size_of::<i32>() as u32,
            );
        }
    };
    let w = window.clone();
    let sent = app.run_on_main_thread(move || {
        cloak(true);
        let _ = w.maximize();
        cloak(false);
    });
    if sent.is_err() {
        let _ = window.maximize();
    }
}

/// Elsewhere a maximise request on the hidden window is made as it always was.
#[cfg(not(windows))]
fn maximize_hidden(_app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let _ = window.maximize();
}

/// Snapshot the window on close so the next launch reopens where it was.
///
/// On close, not on every `Resized`/`Moved`: one write per session instead of one per
/// drag frame, matching `capture_bandmap_window`. The two cases the policy layer refuses
/// to write — a minimised window (Windows parks it near -32000,-32000) and a maximised
/// one (whose `inner_size` is the maximised box, not the restore rect) — are decided in
/// [`geom::capture`], with the previous record read back here as its fallback.
fn capture(window: &tauri::WebviewWindow) {
    // A window in a streamed page's shape records the box it will go back to, not that shape.
    let Some(cur) = followed_from().or_else(|| live_geometry(window)) else {
        return;
    };
    let minimized = window.is_minimized().unwrap_or(false);
    let screens = screens(window.app_handle());
    let _ = with_store(&screens, |file| {
        file.record(&screens, MAIN, cur, minimized, None, now_secs())
    });
}

/// The main window's name in `windows.json`.
const MAIN: &str = "main";

/// Restore the main window's geometry and arm the save-on-close.
///
/// One call from `setup()` is the whole shell footprint. The close handler is registered
/// on the window itself rather than added to the app-wide `on_window_event` so that all
/// of this stays here — the app-wide handler already has a band-map job and a
/// quit-cascade job, and a third concern in it would be a third reason to edit that file.
///
/// Not covered, and cheaply: a process that dies without a close event (a native crash —
/// see `main.rs`'s crash reporter — or a session logout) keeps the previous record. And
/// `choose_radio`'s `app.exit(0)` relaunch skips it too, which is correct: that is the
/// radio picker, a window the operator sees for a moment and never sizes (`quit_cleanup`
/// preserves the skip via its geometry flag).
pub fn install(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    // Before the restore: it moves the main window, whose place is then recorded in the set-up
    // attached now (see `open_at_last_quit`).
    open_at_last_quit(&screens(app));
    restore(app, &window);
    let w = window.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::CloseRequested { .. }) {
            capture(&w);
        }
    });
}

/// Snapshot the main window's geometry right now, if it still exists — the QUIT-path
/// capture, called from `quit_cleanup` in `lib.rs`.
///
/// Exists because macOS Cmd+Q never sends `CloseRequested` to any window (NSApp
/// `terminate:` tears the app down without a per-window close), so the handler
/// [`install`] arms was never reached and a Mac operator who always quit with Cmd+Q got
/// bug #10 back: every launch at the `tauri.conf.json` default box. On the window-close
/// path the windows are already destroyed by the time the quit events fire, so the lookup
/// misses and this is a no-op — `CloseRequested` captured the geometry moments earlier.
pub fn capture_now(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        capture(&window);
    }
}

// ---- The main window in a streamed page's shape --------------------------------------------

/// What the main window was before it took a streamed page's shape, to go back to.
struct Before {
    /// The box [`capture`] records while the window is in the page's shape.
    geometry: Option<WindowGeometry>,
    fullscreen: bool,
    maximized: bool,
    /// The restored box, once out of full screen and maximised: physical px.
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    /// The monitor it was on, which it never leaves, and its frame (outer size less inner).
    work: WorkArea,
    frame: (f64, f64),
}

/// Set from the first shape a stream gives the window until it goes back. Process-wide, because
/// the close path's [`capture`] reads it as well as the stream's thread.
static FOLLOWED: std::sync::Mutex<Option<Before>> = std::sync::Mutex::new(None);

fn followed() -> std::sync::MutexGuard<'static, Option<Before>> {
    FOLLOWED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn followed_from() -> Option<WindowGeometry> {
    followed().as_ref().and_then(|before| before.geometry)
}

/// The main window taking a streamed page's shape ([`geom::follow`]) and going back. Its calls
/// come from the stream's own thread; each window call is carried to the event loop in order.
pub(crate) struct MainShape(pub tauri::AppHandle);

impl crate::remote_service::stream::ShapeWindow for MainShape {
    fn follow(&self, view: (u32, u32)) {
        let Some(window) = self.0.get_webview_window("main") else {
            return;
        };
        // A minimized window shows the page nothing; it is left where the operator put it.
        if window.is_minimized().unwrap_or(false) {
            return;
        }
        let mut before = followed();
        if before.is_none() {
            let Some(monitor) = window.current_monitor().ok().flatten() else {
                return;
            };
            let geometry = live_geometry(&window);
            let fullscreen = window.is_fullscreen().unwrap_or(false);
            if fullscreen {
                let _ = window.set_fullscreen(false);
            }
            let maximized = window.is_maximized().unwrap_or(false);
            if maximized {
                let _ = window.unmaximize();
            }
            let (Ok(position), Ok(size), Ok(outer)) = (
                window.outer_position(),
                window.inner_size(),
                window.outer_size(),
            ) else {
                if maximized {
                    let _ = window.maximize();
                }
                if fullscreen {
                    let _ = window.set_fullscreen(true);
                }
                return;
            };
            *before = Some(Before {
                geometry,
                fullscreen,
                maximized,
                position,
                size,
                work: work_area_of(&monitor),
                frame: (
                    f64::from(outer.width.saturating_sub(size.width)),
                    f64::from(outer.height.saturating_sub(size.height)),
                ),
            });
        }
        let Some(before) = before.as_ref() else {
            return;
        };
        if let Some(to) = geom::follow(view, &before.work, before.frame, geom::MIN_INNER) {
            let _ = window.set_size(tauri::PhysicalSize::new(to.w, to.h));
            let _ = window.set_position(tauri::PhysicalPosition::new(to.x, to.y));
        }
    }

    fn restore(&self) {
        let Some(before) = followed().take() else {
            return;
        };
        let Some(window) = self.0.get_webview_window("main") else {
            return;
        };
        // Minimized since: put back behind the minimize, so restoring it later gives its own box.
        let minimized = window.is_minimized().unwrap_or(false);
        if minimized {
            let _ = window.unminimize();
        }
        let _ = window.set_size(before.size);
        let _ = window.set_position(before.position);
        if before.maximized {
            let _ = window.maximize();
        }
        if before.fullscreen {
            let _ = window.set_fullscreen(true);
        }
        if minimized {
            let _ = window.minimize();
        }
    }
}

// ---- Every pop-out -------------------------------------------------------------------------

/// Which pop-outs remember their window: every one, with no list to keep. A pop-out kind added
/// tomorrow remembers from the day it is added. The operator pops windows out onto other monitors
/// to leave them there; a window that forgot its place was one re-dragged every day.
///
/// Except the band map, which remembers through its own dock-aware path (`load_bandmap_window`
/// in `lib.rs`): its box and dock side stay in their own file, and only whether it was open is
/// kept here.
pub(crate) fn remembers(slug: &str) -> bool {
    !slug.is_empty() && !is_bandmap(slug)
}

/// The band map's two windows, Phone's and CW's.
fn is_bandmap(slug: &str) -> bool {
    slug == "bandmapPhone" || slug == "bandmapCw"
}

/// A free board's own window, by its panel name: `board` and the board's id as the UI writes it
/// (`ui/src/features/boards/boardWindowName.ts`: lower-case letters and digits, with `H` and `U`
/// standing for the id's `-` and `_`). The name is the record's file name, so it is matched
/// whole, never by its first letters alone.
pub(crate) fn is_board_window(slug: &str) -> bool {
    slug.strip_prefix("board").is_some_and(|id| {
        !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == 'H' || c == 'U')
    })
}

/// Whether a file beside `settings.json` is the previous version's record of a board that is gone:
/// a board window's record (`window-board<id>.json`, or `window-board<id>-<instance>.json`) whose
/// name is not one of `keep`, the names of the boards the library holds now. Every other file, the
/// other pop-outs' records among them, is left alone.
fn is_stale_board_record(file_name: &str, keep: &[String]) -> bool {
    let Some(stem) = file_name
        .strip_prefix("window-")
        .and_then(|rest| rest.strip_suffix(".json"))
    else {
        return false;
    };
    is_stale_board_window(stem, keep)
}

/// Whether a window name (`board<id>`, or `board<id>-<instance>`) is a board's that is gone.
fn is_stale_board_window(name: &str, keep: &[String]) -> bool {
    // A slug holds no `-` (it is letters and digits); what follows one is the instance.
    let slug = name.split('-').next().unwrap_or(name);
    is_board_window(slug) && !keep.iter().any(|k| k == slug)
}

/// Remove the window places of boards that no longer exist, and say how many went: from every
/// monitor set-up in `windows.json`, its open list with them (no window opens at the next start to
/// say "This board was deleted"), and the previous version's files. `keep` is the window name of
/// every board the library holds (the UI sends it once it has read the library). A board deleted
/// for good would otherwise leave its place behind for ever: nothing else ever names it again. A
/// place removed for a window still open is written again when that window closes, and goes at the
/// next start. The ten-second Undo of a delete still finds the place: this runs at start.
#[tauri::command]
pub fn forget_board_windows(app: tauri::AppHandle, keep: Vec<String>) -> usize {
    let screens = screens(&app);
    let in_file = with_store(&screens, |file| {
        file.forget(|name| is_stale_board_window(name, &keep))
    })
    .unwrap_or(0);
    let Some(dir) = crate::settings_path()
        .parent()
        .map(std::path::Path::to_path_buf)
    else {
        return in_file;
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return in_file;
    };
    in_file
        + entries
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_str()
                    .is_some_and(|name| is_stale_board_record(name, &keep))
            })
            .filter(|e| std::fs::remove_file(e.path()).is_ok())
            .count()
}

/// The previous version's record of a pop-out: its box — the main window's own shape — and
/// whether it stays behind or is pinned. Read by the migration only.
///
/// Flattened, so the file reads as `window-main.json` with one more key. `behind` defaults to
/// false, so a record without it loads as an ordinary window.
#[derive(Debug, Clone, Copy, PartialEq, Default, serde::Serialize, serde::Deserialize)]
pub(crate) struct PanelRecord {
    #[serde(flatten)]
    pub geom: WindowGeometry,
    /// The operator asked this window to stay behind other windows ([`set_window_behind`]).
    #[serde(default)]
    pub behind: bool,
    /// The operator pinned this window in front of other windows ([`set_window_on_top`]).
    #[serde(default)]
    pub on_top: bool,
}

/// Read a previous-version record. `None` for missing, unreadable or unparsable.
fn load_panel(path: &std::path::Path) -> Option<PanelRecord> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// A pop-out's name in `windows.json`: the panel name, and the instance after a `-` where one
/// persists (`connect-r2`), exactly as the previous version named its files. `None` for a surface
/// that must never persist its geometry — see `Instance::persists_geometry` (recycled `w<n>` ids).
fn window_key(slug: &str, inst: Instance) -> Option<String> {
    if !inst.persists_geometry() {
        return None;
    }
    Some(match inst {
        Instance::Main => slug.to_string(),
        other => format!("{slug}-{other}"),
    })
}

/// What a remembered pop-out's place says about opening it now.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct PanelRestore {
    /// The box to open at, clamped against the monitors attached now. `None` on a first open,
    /// or for a record with no believable box: the caller opens at its default size instead,
    /// fitted to the work area and centred.
    pub rect: Option<geom::Restored>,
    /// The operator asked it to stay behind other windows.
    pub behind: bool,
    /// The operator pinned it in front of other windows.
    pub on_top: bool,
}

/// The open decision, pure: the place through the open-time check ([`arrangement::place`]), with
/// the stay-behind and pin choices. Those survive a record with no believable box: the toggle can
/// be pressed before the window has ever been closed, so before any box was saved. A record that
/// says both (a hand edit) opens pinned: a window in front cannot also be behind.
fn restore_from(
    found: Option<&Found>,
    screens: &[Screen],
    primary: Option<WorkArea>,
    lost_on: Option<(WorkArea, usize)>,
    min: (f64, f64),
) -> PanelRestore {
    let on_top = found.is_some_and(|f| f.placement.on_top);
    PanelRestore {
        rect: arrangement::place(found, screens, primary, lost_on, min, (0.0, 0.0)),
        behind: !on_top && found.is_some_and(|f| f.placement.behind),
        on_top,
    }
}

/// How many pop-outs have opened this run on the main window's monitor because the monitor they
/// were on is not attached: the next one's turn in the stepped fallback, and the count the main
/// window's one-line notice gives.
static LOST: AtomicUsize = AtomicUsize::new(0);

/// What opening `slug` should do, from its place and the monitors attached now — or `None`
/// for a pop-out that does not remember its window here (the band map).
pub(crate) fn restore_panel(
    app: &tauri::AppHandle,
    slug: &str,
    inst: Instance,
    min: (f64, f64),
) -> Option<PanelRestore> {
    if !remembers(slug) {
        return None;
    }
    let (_, primary) = monitors(app);
    let screens = screens(app);
    let found = window_key(slug, inst).and_then(|name| read_store(&screens).find(&screens, &name));
    // A place whose monitor is gone opens on the main window's monitor, stepped from the last one.
    let lost_on = found
        .as_ref()
        .filter(|f| f.origin == arrangement::Origin::Lost)
        .and_then(|_| app.get_webview_window(MAIN))
        .and_then(|main| main.current_monitor().ok().flatten())
        .map(|m| (work_area_of(&m), LOST.fetch_add(1, Ordering::SeqCst)));
    Some(restore_from(
        found.as_ref(),
        &screens,
        primary,
        lost_on,
        min,
    ))
}

/// A pop-out window's name in `windows.json`, else `None` (the main window, a window this app
/// did not open as a panel, a recycled surface).
fn panel_name(window: &tauri::WebviewWindow) -> Option<(String, bool)> {
    let (slug, inst) = panel_key(window.label())?;
    Some((window_key(slug, inst)?, remembers(slug)))
}

/// The name of a window that is a remembered pop-out, else `None`.
fn record_of(window: &tauri::WebviewWindow) -> Option<String> {
    panel_name(window).and_then(|(name, remembered)| remembered.then_some(name))
}

/// Set from the moment Nexus starts to quit: every close after it is the quit's, never the
/// operator closing a window.
static QUITTING: AtomicBool = AtomicBool::new(false);

/// Record a pop-out's place, and whether it is open (`None` leaves that as it was). A no-op for
/// any other window, so it is safe to sweep every window with it, which is what the quit path
/// does.
pub(crate) fn capture_panel(window: &tauri::WebviewWindow, open: Option<bool>) {
    let Some((name, remembered)) = panel_name(window) else {
        return;
    };
    // Everything asked of the window first, before the file's lock (see the module header).
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    let cur = normal_box(live_geometry(window), fullscreen);
    let minimized = window.is_minimized().unwrap_or(false);
    let screens = screens(window.app_handle());
    let _ = with_store(&screens, |file| {
        let recorded = remembered
            && cur
                .is_some_and(|cur| file.record(&screens, &name, cur, minimized, open, now_secs()));
        if let (false, Some(open)) = (recorded, open) {
            file.set_flags(&screens, &name, now_secs(), |p| p.open = open);
        }
    });
}

/// The box to record for a pop-out: none while it is full screen, whose box is the monitor's and
/// not one the operator sized. The record then keeps the last normal box, so a pop-out closed in
/// full screen reopens at that size (the map pop-out, #638); its flags are still written.
fn normal_box(live: Option<WindowGeometry>, fullscreen: bool) -> Option<WindowGeometry> {
    live.filter(|_| !fullscreen)
}

/// Arm the save-on-close on a pop-out, on the window itself — [`install`]'s shape. A close with
/// the window's own X (or Bring it back, or Alt+F4) closes it for good: its place is kept and it
/// does not reopen at the next start. The main window's quit cascade closes pop-outs with
/// `close()`, which sends `CloseRequested` first; that close records the box and leaves the open
/// list taken at the quit ([`note_quit`]) as it was. A window that holds unsaved typing asks first
/// ([`crate::ask_before_close`]): held, it is not closing, so nothing is recorded.
pub(crate) fn arm_panel_capture(window: &tauri::WebviewWindow) {
    let w = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if crate::ask_before_close::hold(&w, api) {
                return;
            }
            let open = if QUITTING.load(Ordering::SeqCst) {
                None
            } else {
                Some(false)
            };
            capture_panel(&w, open);
        }
    });
}

/// Nexus is quitting: the pop-outs open right now are the ones to reopen at the next start, and
/// every other is closed. Once per run, and BEFORE the main window's close closes the rest, so
/// that cascade is never read as the operator closing them. Called from the main window's close
/// and from the quit path (`capture_all_window_geometry`, the macOS quit that sends no close);
/// whichever comes first takes the list.
pub(crate) fn note_quit(app: &tauri::AppHandle) {
    if QUITTING.swap(true, Ordering::SeqCst) {
        return;
    }
    let open: Vec<String> = app
        .webview_windows()
        .values()
        .filter_map(|w| panel_name(w).map(|(name, _)| name))
        .collect();
    let screens = screens(app);
    let _ = with_store(&screens, |file| file.mark_open(&screens, &open, now_secs()));
}

/// The pop-outs to reopen at start: the ones open when Nexus last quit, by panel name, for the
/// main window to open one after another once it is ready (the UI decides when, and honours the
/// operator's switch and the Needed board's own tick). Only the first surface of each panel
/// (`main`): a window bound to a second radio is opened from that radio's own screen.
///
/// Not the waterfall and the contest screen: each takes something out of the main window while it
/// is open, and only the main window's own open path knows to (`OperateCockpit.tsx`,
/// `ContestScreenWindow.tsx`); reopened behind its back, the docked copy and the window would
/// both show, or neither. Nor the SSTV picture viewer, which shows the picture the operator
/// clicked, and has none to show at a start. Their places are still remembered.
///
/// Handed out once per run ([`hand_out_once`]): a reload of the main window reopens nothing.
#[tauri::command]
pub fn windows_to_reopen(app: tauri::AppHandle) -> Vec<String> {
    hand_out_once(&REOPEN_HANDED_OUT, open_at_last_quit(&screens(&app)))
}

/// Whether this run has handed out its reopen list (see [`hand_out_once`]).
static REOPEN_HANDED_OUT: AtomicBool = AtomicBool::new(false);

/// The windows of `list` that reopen, the first time only; every later ask in the run gets none.
/// The main window asks once it is ready, and a reload of its page asks again: served the same
/// list, it would reopen every window the operator had closed since the start.
fn hand_out_once(taken: &AtomicBool, list: &[String]) -> Vec<String> {
    if taken.swap(true, Ordering::SeqCst) {
        return Vec::new();
    }
    list.iter().filter(|name| reopens(name)).cloned().collect()
}

/// The windows open when Nexus last quit, read once per run, as it starts ([`install`], before the
/// main window is restored). Read any later and the list could be this run's: the restore moves
/// the main window, two seconds later its place is recorded in the set-up attached now, and that
/// makes it the most recently used set-up, whose list on any other monitors than the quit's is
/// empty ([`WindowsFile::reopen_list`]).
fn open_at_last_quit(screens: &[Screen]) -> &'static [String] {
    static LIST: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    LIST.get_or_init(|| read_store(screens).reopen_list())
}

/// Whether the window named `name` is reopened at start (see [`windows_to_reopen`]).
fn reopens(name: &str) -> bool {
    !name.is_empty()
        && name != MAIN
        && name.chars().all(|c| c.is_ascii_alphanumeric())
        && !matches!(
            name,
            "waterfall" | crate::CONTEST_SCREEN_SLUG | crate::SSTV_VIEWER_SLUG
        )
}

/// How many pop-outs opened this run on the main window's monitor because the monitor they were
/// on is not attached, for the one-line notice after the start's reopen.
#[tauri::command]
pub fn windows_moved_to_this_screen() -> usize {
    LOST.load(Ordering::SeqCst)
}

// ---- The two-second recording ---------------------------------------------------------------

/// The windows waiting to be still for two seconds.
static SETTLING: std::sync::Mutex<Option<arrangement::Settle>> = std::sync::Mutex::new(None);

/// The thread that records them, started by the first move.
static SETTLER: std::sync::OnceLock<()> = std::sync::OnceLock::new();

/// A window moved or was resized: record its place once it has been still for two seconds, so a
/// crash or a power cut loses nothing and a drag writes once, not once per frame. A minimised
/// window records nothing (the record's own rule). Every window that remembers: the main window,
/// each pop-out, and the band map's own file.
pub(crate) fn note_moved(app: &tauri::AppHandle, label: &str) {
    if label != MAIN && panel_key(label).is_none() {
        return;
    }
    SETTLING
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get_or_insert_with(Default::default)
        .note(label, std::time::Instant::now());
    let app = app.clone();
    SETTLER.get_or_init(|| {
        let _ = std::thread::Builder::new()
            .name("nexus-window-places".into())
            .spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_millis(500));
                let due = SETTLING
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .as_mut()
                    .map(|s| s.due(std::time::Instant::now()))
                    .unwrap_or_default();
                for label in due {
                    if let Some(w) = app.get_webview_window(&label) {
                        record_settled(&w);
                    }
                }
            });
    });
}

/// Record one window that has stopped moving.
fn record_settled(window: &tauri::WebviewWindow) {
    if window.label() == MAIN {
        capture(window);
        return;
    }
    crate::capture_bandmap_window(window);
    // Open, unless the quit has begun (its list is already taken).
    let open = (!QUITTING.load(Ordering::SeqCst)).then_some(true);
    capture_panel(window, open);
}

// ---- Stay behind ----------------------------------------------------------------------------

/// Whether "stay behind other windows" is offered on this platform: Windows only, for now.
///
/// tao's Windows implementation holds the window at the bottom of the z-order on every
/// position change (`WM_WINDOWPOSCHANGING` → `HWND_BOTTOM`), so a click on it activates it
/// without lifting it over the window beside it. On Linux it is a hint to the window manager
/// (`_NET_WM_STATE_BELOW`), which some honour and a Wayland session ignores; on macOS it is a
/// window level. Neither of those has been seen to work on a real desktop, so neither is
/// offered until it has.
pub(crate) fn behind_supported() -> bool {
    cfg!(windows)
}

/// The calling window's place as `windows.json` has it now, for its stay-behind and pin.
fn flags_of(window: &tauri::WebviewWindow, name: &str) -> Placement {
    let screens = screens(window.app_handle());
    read_store(&screens)
        .find(&screens, name)
        .map(|f| f.placement)
        .unwrap_or_default()
}

/// Change the calling window's stay-behind or pin on every monitor set-up, and say what it is now.
fn change_flags(
    window: &tauri::WebviewWindow,
    name: &str,
    change: impl Fn(&mut Placement),
) -> Result<Placement, String> {
    let screens = screens(window.app_handle());
    with_store(&screens, |file| {
        file.set_flags(&screens, name, now_secs(), &change);
        file.find(&screens, name)
            .map(|f| f.placement)
            .unwrap_or_default()
    })
    .map_err(|e| e.to_string())
}

/// A remembered pop-out whose record says it stays behind. Such a window is never focused by
/// `open_panel_window`: focus would move the keyboard to a window drawn underneath the one the
/// operator is looking at.
pub(crate) fn stays_behind(window: &tauri::WebviewWindow) -> bool {
    behind_supported() && record_of(window).is_some_and(|name| flags_of(window, &name).behind)
}

/// The calling window's stay-behind state, for the dashboard bar's toggle: whether it can
/// stay behind at all (a remembered pop-out on a platform that offers it), and whether it does.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct WindowBehind {
    supported: bool,
    on: bool,
}

/// Read the calling window's stay-behind state.
#[tauri::command]
pub fn get_window_behind(window: tauri::WebviewWindow) -> WindowBehind {
    let supported = behind_supported() && record_of(&window).is_some();
    WindowBehind {
        supported,
        on: supported && stays_behind(&window),
    }
}

/// Keep the calling window behind other windows, or let it come forward again: applied to the
/// window now and written to its record, so it opens that way next time. The box in the record
/// is left as it was — only a close writes that.
#[tauri::command]
pub fn set_window_behind(window: tauri::WebviewWindow, on: bool) -> Result<WindowBehind, String> {
    if !behind_supported() {
        return Err("staying behind other windows is not available on this platform".into());
    }
    let name = record_of(&window)
        .ok_or_else(|| "only the Connect window can stay behind other windows".to_string())?;
    // The record first: a write that fails then changes nothing, and the toggle stays true to
    // both the window and what the next open will do.
    let was_on_top = flags_of(&window, &name).on_top;
    let rec = change_flags(&window, &name, |p| kept_behind(p, on))?;
    if was_on_top && !rec.on_top {
        window.set_always_on_top(false).map_err(|e| e.to_string())?;
    }
    window.set_always_on_bottom(on).map_err(|e| e.to_string())?;
    Ok(WindowBehind {
        supported: true,
        on,
    })
}

/// Stay-behind set or cleared, pure. A window kept behind is not also pinned in front, so
/// keeping it behind takes the pin off.
fn kept_behind(rec: &mut Placement, on: bool) {
    rec.on_top = rec.on_top && !on;
    rec.behind = on;
}

// ---- The pin: in front of other windows ----------------------------------------------------

/// Which pop-outs offer the pin: the contest logger, which a logger drops beside a program or a
/// corner of a screen and keeps in front while working in something else (the operator's ask from
/// a contest tester). Only a remembered pop-out can offer it, since the record is where it lives.
pub(crate) fn pins(slug: &str) -> bool {
    slug == crate::CONTEST_LOGGER_SLUG && remembers(slug)
}

/// The pin set or cleared, pure. A window pinned in front is not also behind, so pinning it takes
/// stay-behind off. The box is left as it was: only a close writes that.
fn pinned(rec: &mut Placement, on: bool) {
    rec.behind = rec.behind && !on;
    rec.on_top = on;
}

/// The record name of a window that offers the pin, else `None`.
fn pin_record_of(window: &tauri::WebviewWindow) -> Option<String> {
    let (slug, _) = panel_key(window.label())?;
    if !pins(slug) {
        return None;
    }
    record_of(window)
}

/// The calling window's pin, for the logger's Pin button: whether it offers one, and whether it
/// is on.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct WindowOnTop {
    supported: bool,
    on: bool,
}

/// Read the calling window's pin.
#[tauri::command]
pub fn get_window_on_top(window: tauri::WebviewWindow) -> WindowOnTop {
    let name = pin_record_of(&window);
    WindowOnTop {
        supported: name.is_some(),
        on: name.is_some_and(|n| flags_of(&window, &n).on_top),
    }
}

/// Pin the calling window in front of other windows, Nexus's and other programs', or unpin it to
/// stack as an ordinary window again: applied to the window now and written to its record, so it
/// opens that way next time.
#[tauri::command]
pub fn set_window_on_top(window: tauri::WebviewWindow, on: bool) -> Result<WindowOnTop, String> {
    let name = pin_record_of(&window)
        .ok_or_else(|| "only the contest logger window can be pinned in front".to_string())?;
    // The record first, as `set_window_behind` does: a write that fails changes nothing.
    let was_behind = flags_of(&window, &name).behind;
    let rec = change_flags(&window, &name, |p| pinned(p, on))?;
    if was_behind && !rec.behind && behind_supported() {
        window
            .set_always_on_bottom(false)
            .map_err(|e| e.to_string())?;
    }
    window.set_always_on_top(on).map_err(|e| e.to_string())?;
    Ok(WindowOnTop {
        supported: true,
        on,
    })
}

/// The one window that may take itself to the system's full screen: the map pop-out the FT8/FT4
/// header's Map button opens (`openPanelWindow('operatemap')`, #638). Every other window frames
/// more than the map, and the main window must never leave its place for a map button.
fn may_go_full_screen(label: &str) -> bool {
    label == "panel-operatemap"
}

/// Take the calling window to the system's full screen, or bring it back: the map pop-out's
/// Full screen button. No label is taken, so a page can only ever change its own window, and any
/// window but the map pop-out is refused. Tauri's own `set_fullscreen` is granted to no window:
/// it takes a label, so the page holding it could name any window.
#[tauri::command]
pub fn set_window_fullscreen(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    if !may_go_full_screen(window.label()) {
        return Err("only the map window can go full screen".to_string());
    }
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// Bring the calling window to the front and give it the keyboard: un-minimised, shown and focused.
/// The main window asks this for itself when a contest window sends the operator to a cockpit in it
/// ("Work this contest in CW"): the screen they asked for is then the one in front of them, not one
/// left behind the contest window. Nothing at the radio; only this window's place on the desktop.
#[tauri::command]
pub fn focus_window(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.is_minimized().unwrap_or(false) {
        window.unminimize().map_err(|e| e.to_string())?;
    }
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

/// Flash the calling window's taskbar button (macOS: bounce the dock icon once) until the operator
/// looks at it, without taking the keyboard from whatever they are in. The FT8/FT4 strip asks this
/// once when the TX watchdog stops a call, as WSJT-X alerts its window on the same trip. Nothing at
/// the radio; no effect when the window already has focus.
#[tauri::command]
pub fn request_window_attention(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .request_user_attention(Some(tauri::UserAttentionType::Informational))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempo_app::window_geometry::arrangement::{Monitor, Origin};

    /// The file must sit beside `settings.json`, which is what makes it per-profile: a window
    /// bound to a second radio has its own config dir and so its own places. A path built from
    /// `config_base()` directly would put every profile's windows in one file and the radios
    /// would fight over it.
    #[test]
    fn the_record_is_a_per_profile_sibling_of_settings() {
        let p = windows_path();
        assert_eq!(p.file_name().unwrap(), "windows.json");
        assert_eq!(p.parent(), crate::settings_path().parent());
    }

    /// The floor handed to the policy layer must be the one the shell actually enforces
    /// (`set_min_size` in `lib.rs`, `minWidth`/`minHeight` in `tauri.conf.json`). If they
    /// drift, a restore asks for a window smaller than the operator is allowed to drag
    /// to and the window manager silently overrides it — a size that never restores.
    #[test]
    fn the_restore_floor_matches_the_shells_minimum_window() {
        assert_eq!(geom::MIN_INNER, (900.0, 600.0));
    }

    /// A launch that restores a maximised main window must not show it before the launch does.
    /// tao maximises a hidden window with `ShowWindow(SW_MAXIMIZE)`, which shows it, and hides it
    /// again only afterwards: on Windows the operator saw an empty full-screen frame flash
    /// around the splash. So [`restore`] maximises through [`maximize_hidden`], which on Windows
    /// cloaks the window for exactly that call. Source-read, because what is under test is the
    /// order of calls on a real window, which no test here can make.
    #[test]
    fn a_maximised_restore_maximises_the_hidden_window_cloaked() {
        let src = include_str!("window_state.rs");
        let body = |sig: &str| {
            let start = src.find(sig).unwrap_or_else(|| panic!("{sig} is defined"));
            let rest = &src[start..];
            &rest[..rest.find("\n}\n").expect("the end of the function")]
        };
        let restore = body("\nfn restore(");
        assert!(
            !restore.contains(".maximize()"),
            "restore never maximises the hidden window itself"
        );
        assert!(
            restore.contains("maximize_hidden(app, window)"),
            "it maximises through maximize_hidden"
        );
        let windows = body("#[cfg(windows)]\nfn maximize_hidden(");
        let at = |needle: &str| {
            windows
                .find(needle)
                .unwrap_or_else(|| panic!("`{needle}` in maximize_hidden"))
        };
        assert!(
            at("cloak(true)") < at("let _ = w.maximize();")
                && at("let _ = w.maximize();") < at("cloak(false)"),
            "on Windows the maximise happens inside the cloak, and the cloak is lifted after it"
        );
        assert!(
            at("run_on_main_thread(") < at("cloak(true)"),
            "all three on the main thread, where each runs as it is called"
        );
    }

    // ---- fixtures ---------------------------------------------------------------------------

    /// The generic pop-out floor, `panel_min_inner("connect")`.
    const DASH_MIN: (f64, f64) = (420.0, 360.0);

    fn area(x: f64, y: f64, w: f64, h: f64, scale: f64) -> WorkArea {
        WorkArea { x, y, w, h, scale }
    }

    /// A screen whose work area is `wa`, its monitor that same rectangle.
    fn screen_of(wa: WorkArea) -> Screen {
        Screen {
            monitor: Monitor {
                name: String::new(),
                x: wa.x,
                y: wa.y,
                w: wa.w,
                h: wa.h,
                scale: wa.scale,
            },
            work: wa,
        }
    }

    /// A 1920×1080 primary at the origin with a 40 px taskbar.
    fn primary() -> WorkArea {
        area(0.0, 0.0, 1920.0, 1040.0, 1.0)
    }

    fn rec(w: f64, h: f64, x: f64, y: f64, behind: bool) -> Placement {
        Placement {
            geom: WindowGeometry {
                w,
                h,
                x,
                y,
                maximized: false,
            },
            behind,
            ..Placement::default()
        }
    }

    /// Open from a place recorded in the set-up attached now, as `restore_panel` does: the
    /// open-time check against `monitors`, centred on `primary` when the position is dropped.
    fn open(
        rec: Option<Placement>,
        monitors: &[WorkArea],
        primary: Option<WorkArea>,
        min: (f64, f64),
    ) -> PanelRestore {
        let screens: Vec<Screen> = monitors.iter().copied().map(screen_of).collect();
        let found = rec.map(|placement| Found {
            placement,
            origin: Origin::Exact,
        });
        restore_from(found.as_ref(), &screens, primary, None, min)
    }

    /// Close a window as `capture_panel` does, from its previous place, and read back what was
    /// written; `None` when nothing was.
    fn close(prev: Option<Placement>, cur: WindowGeometry, minimized: bool) -> Option<Placement> {
        let screens = vec![screen_of(primary())];
        let mut file = WindowsFile::default();
        if let Some(prev) = prev {
            file.set_flags(&screens, "w", 1, |p| *p = prev.clone());
        }
        let before = file.clone();
        file.record(&screens, "w", cur, minimized, None, 2);
        (file != before).then(|| {
            let mut p = file.find(&screens, "w").unwrap().placement;
            p.monitor = None;
            p
        })
    }

    // ---- every pop-out ----------------------------------------------------------------------

    /// Every pop-out remembers, with no list to keep: the ones that forgot before (Spots, Operate,
    /// the map, the waterfall, the scoreboards…) and one added tomorrow. The band map remembers
    /// through its own dock-aware file, so not here.
    #[test]
    fn every_pop_out_remembers_its_window_and_the_band_map_keeps_its_own_file() {
        for slug in [
            "connect",
            "contestlog",
            "contestscreen",
            "needed",
            "spots",
            "operate",
            "operatemap",
            "waterfall",
            "dxped",
            "sats",
            "memories",
            "logbook",
            "pota",
            "calendar",
            "activation",
            "fieldday",
            "fdclub",
            "sstvviewer",
            "boardmydxH1",
            "apaneladdedtomorrow",
        ] {
            assert!(remembers(slug), "{slug:?} remembers its window");
        }
        for other in ["bandmapCw", "bandmapPhone", ""] {
            assert!(!remembers(other), "{other:?} is not remembered here");
        }
    }

    /// A free board's own window: one record a board, under the window's name (`board` and the
    /// board's id as the UI writes it, `ui/src/features/boards/boardWindowName.ts`).
    #[test]
    fn a_boards_own_window_remembers_its_place_one_record_a_board() {
        assert!(is_board_window("boardmydxH1"));
        assert!(is_board_window("boardaUb2"));
        for other in ["board", "boardMyDx", "boardX", "bandmapCw"] {
            assert!(!is_board_window(other), "{other:?} is no board's window");
        }
        assert_eq!(
            window_key("boardmydxH1", Instance::Main).as_deref(),
            Some("boardmydxH1")
        );
        assert_ne!(
            window_key("boardmydxH1", Instance::Main),
            window_key("boardaUb2", Instance::Main)
        );
    }

    /// A deleted board's place is the only thing swept: by its whole name, in `windows.json` and
    /// in the previous version's files, never a board the library still holds or another
    /// pop-out's place.
    #[test]
    fn only_the_records_of_boards_that_are_gone_are_stale() {
        let keep = vec!["boardmydxH1".to_string()];
        for gone in [
            "window-boardold.json",
            "window-boardaUb2.json",
            "window-boardold-r2.json",
        ] {
            assert!(is_stale_board_record(gone, &keep), "{gone} is left behind");
        }
        for kept in [
            "window-boardmydxH1.json",
            "window-boardmydxH1-r2.json",
            "window-main.json",
            "window-connect.json",
            "window-contestlog.json",
            "window-bandmapCw.json",
            "window-board.json",
            "window-boardOld.json",
            "window-boardold.json.bak",
            "boardold.json",
            "settings.json",
            "windows.json",
        ] {
            assert!(!is_stale_board_record(kept, &keep), "{kept} must stay");
        }
        assert!(is_stale_board_record("window-boardmydxH1.json", &[]));
        // The same rule over the names in windows.json.
        assert!(is_stale_board_window("boardold", &keep));
        assert!(is_stale_board_window("boardold-r2", &keep));
        for kept in ["boardmydxH1", "boardmydxH1-r2", "main", "connect", "spots"] {
            assert!(!is_stale_board_window(kept, &keep), "{kept} must stay");
        }
    }

    /// The sweep, the reopen list and the notice reach the app only if their commands are
    /// registered.
    #[test]
    fn the_window_commands_are_registered() {
        let src = include_str!("lib.rs");
        let list = src
            .split_once("tauri::generate_handler![")
            .expect("the handler list")
            .1
            .split_once("])")
            .expect("the end of the handler list")
            .0;
        for cmd in [
            "window_state::forget_board_windows,",
            "window_state::windows_to_reopen,",
            "window_state::windows_moved_to_this_screen,",
            "window_state::set_window_fullscreen,",
        ] {
            assert!(list.lines().any(|l| l.trim() == cmd), "{cmd} is registered");
        }
    }

    /// The map pop-out's Full screen (#638) takes the CALLING window to the system's full screen,
    /// and only when that window is the map pop-out: the command takes no label, so no page can
    /// name another window, and every other window that asks is refused. CONTROL: the map pop-out
    /// itself is allowed, so the refusals are answers and not a check that refuses everything.
    #[test]
    fn only_the_map_pop_out_may_take_itself_full_screen() {
        assert!(may_go_full_screen("panel-operatemap"));
        for label in [
            "main",
            "panel-connect",
            "panel-operate",
            "panel-operatemap-r2",
            "panel-operatemap-w1",
            crate::remote_window::LAN_LABEL,
            "",
        ] {
            assert!(!may_go_full_screen(label), "{label} may go full screen");
        }
    }

    /// A pop-out closed (or swept at quit) while it is full screen keeps its last NORMAL box: the
    /// full-screen box is the monitor, and recording it would reopen the window monitor-sized and
    /// not full screen. The flags (open, behind, pinned) are still written. The pure half is
    /// checked here; that `capture_panel` asks the live window is source-read, because no test
    /// here can make a real window full screen.
    #[test]
    fn a_full_screen_pop_out_keeps_its_normal_box() {
        let monitor = WindowGeometry {
            w: 1920.0,
            h: 1080.0,
            x: 0.0,
            y: 0.0,
            maximized: false,
        };
        assert_eq!(
            normal_box(Some(monitor), true),
            None,
            "the monitor box is never recorded"
        );
        assert_eq!(
            normal_box(Some(monitor), false),
            Some(monitor),
            "CONTROL: a normal window's box is"
        );
        let src = include_str!("window_state.rs");
        let start = src
            .find("\npub(crate) fn capture_panel(")
            .expect("capture_panel");
        let body = &src[start..start + src[start..].find("\n}\n").expect("its end")];
        assert!(
            body.contains("let fullscreen = window.is_fullscreen().unwrap_or(false);")
                && body.contains("normal_box(live_geometry(window), fullscreen)"),
            "capture_panel records only a normal box"
        );
    }

    /// Beside `settings.json`, so per profile, under the window's own name, and never for a
    /// recycled `w<n>` surface, which would hand a stranger's box to the next one.
    #[test]
    fn a_pop_outs_name_is_its_panel_and_its_instance() {
        assert_eq!(
            window_key("connect", Instance::Main).as_deref(),
            Some("connect")
        );
        assert_eq!(
            window_key("connect", Instance::Radio(2)).as_deref(),
            Some("connect-r2")
        );
        assert_eq!(window_key("connect", Instance::Window(3)), None);
        assert_ne!(window_key("connect", Instance::Main).as_deref(), Some(MAIN));
    }

    /// The migration reads what the previous version wrote, one file a window, in its own shape:
    /// the box, stay-behind and the pin, and nothing that is not a window's record.
    #[test]
    fn the_previous_versions_records_read_in_their_own_shape() {
        let path = std::env::temp_dir().join(format!(
            "nexus_panelrec_{}_{}.json",
            std::process::id(),
            line!()
        ));
        std::fs::write(
            &path,
            r#"{"w":1400,"h":900,"x":10,"y":20,"maximized":true,"behind":true}"#,
        )
        .unwrap();
        let old = load_panel(&path).unwrap();
        assert!(old.behind && !old.on_top && old.geom.maximized);
        std::fs::write(&path, "{\"w\": 1200,").unwrap();
        assert_eq!(load_panel(&path), None, "a torn file is nothing saved");
        let _ = std::fs::remove_file(&path);
    }

    // ---- the open decision: the five that remembered before, unchanged ------------------------

    #[test]
    fn a_board_windows_saved_box_is_clamped_against_the_monitors_present_when_it_opens() {
        let min = crate::panel_min_inner("boardmydxH1");
        let gone = open(
            Some(rec(2400.0, 1300.0, 2000.0, 40.0, false)),
            &[primary()],
            Some(primary()),
            min,
        )
        .rect
        .expect("a believable box restores");
        assert_eq!(gone.position, None, "centred, never replayed off-screen");
        assert_eq!((gone.w, gone.h), (1920.0, 1040.0));
        let second = area(1920.0, 0.0, 2560.0, 1400.0, 1.0);
        let kept = open(
            Some(rec(900.0, 700.0, 2000.0, 40.0, false)),
            &[primary(), second],
            Some(primary()),
            min,
        )
        .rect
        .unwrap();
        assert_eq!(kept.position, Some((2000.0, 40.0)));
        assert_eq!((kept.w, kept.h), (900.0, 700.0));
        let tiny = open(
            Some(rec(300.0, 250.0, 40.0, 40.0, false)),
            &[primary()],
            Some(primary()),
            min,
        )
        .rect
        .unwrap();
        assert_eq!((tiny.w, tiny.h), min);
    }

    #[test]
    fn a_first_open_leaves_the_box_to_the_caller() {
        let r = open(None, &[primary()], Some(primary()), DASH_MIN);
        assert_eq!(
            r,
            PanelRestore {
                rect: None,
                behind: false,
                on_top: false
            }
        );
    }

    #[test]
    fn a_saved_box_reopens_on_its_own_monitor_in_its_own_place() {
        let second = area(1920.0, 0.0, 2560.0, 1400.0, 1.0);
        let saved = rec(2400.0, 1300.0, 2000.0, 40.0, false);
        let r = open(Some(saved), &[primary(), second], Some(primary()), DASH_MIN);
        let rect = r.rect.expect("a believable box restores");
        assert_eq!(rect.position, Some((2000.0, 40.0)));
        assert_eq!(
            (rect.w, rect.h),
            (2400.0, 1300.0),
            "capped to ITS monitor, not the primary"
        );
    }

    #[test]
    fn a_tiny_saved_box_is_floored_at_the_pop_outs_own_minimum() {
        let rect = open(
            Some(rec(300.0, 250.0, 40.0, 40.0, false)),
            &[primary()],
            Some(primary()),
            DASH_MIN,
        )
        .rect
        .unwrap();
        assert_eq!((rect.w, rect.h), DASH_MIN);
    }

    #[test]
    fn stay_behind_is_remembered_even_before_any_box_was_saved() {
        let r = open(
            Some(Placement {
                behind: true,
                ..Placement::default()
            }),
            &[primary()],
            Some(primary()),
            DASH_MIN,
        );
        assert_eq!(r.rect, None, "a zero box is not a box");
        assert!(r.behind);
    }

    #[test]
    fn a_close_records_the_box_and_keeps_the_stay_behind_choice() {
        let prev = rec(1600.0, 1000.0, 100.0, 20.0, true);
        let cur = WindowGeometry {
            w: 1700.0,
            h: 950.0,
            x: 60.0,
            y: 30.0,
            maximized: false,
        };
        let out = close(Some(prev), cur, false).unwrap();
        assert_eq!((out.geom, out.behind, out.on_top), (cur, true, false));
        let first = close(None, cur, false).unwrap();
        assert_eq!(
            (first.geom, first.behind),
            (cur, false),
            "a first close is not behind"
        );
    }

    #[test]
    fn a_close_while_minimised_or_maximised_follows_the_main_windows_rule() {
        let prev = rec(1600.0, 1000.0, 100.0, 20.0, true);
        let parked = WindowGeometry {
            w: 1600.0,
            h: 1000.0,
            x: -32000.0,
            y: -32000.0,
            maximized: false,
        };
        assert_eq!(
            close(Some(prev.clone()), parked, true),
            None,
            "minimised writes nothing"
        );
        let maxed = WindowGeometry {
            w: 1920.0,
            h: 1040.0,
            x: 0.0,
            y: 0.0,
            maximized: true,
        };
        let out = close(Some(prev), maxed, false).unwrap();
        assert_eq!(
            (out.geom.w, out.geom.h, out.geom.x, out.geom.y),
            (1600.0, 1000.0, 100.0, 20.0),
            "the restore rect is kept"
        );
        assert!(out.geom.maximized && out.behind);
    }

    // ---- the Needed board ----------------------------------------------------------------------

    /// The Needed board's floor, `panel_min_inner("needed")` (the generic pop-out minimum).
    const NEEDED_MIN: (f64, f64) = (420.0, 360.0);

    #[test]
    fn the_needed_board_reopens_where_it_was_left_and_never_off_screen() {
        assert!(remembers("needed"), "the Needed board remembers its window");
        assert_eq!(crate::panel_min_inner("needed"), NEEDED_MIN);
        let second = area(1920.0, 0.0, 2560.0, 1400.0, 1.0);
        let saved = rec(900.0, 1200.0, 3400.0, 100.0, false);
        let rect = open(
            Some(saved.clone()),
            &[primary(), second],
            Some(primary()),
            NEEDED_MIN,
        )
        .rect
        .unwrap();
        assert_eq!(rect.position, Some((3400.0, 100.0)));
        assert_eq!((rect.w, rect.h), (900.0, 1200.0));
        let rect = open(Some(saved), &[primary()], Some(primary()), NEEDED_MIN)
            .rect
            .unwrap();
        assert_eq!(rect.position, None, "centred, never replayed off-screen");
        assert_eq!(
            (rect.w, rect.h),
            (900.0, 1040.0),
            "capped to the screen it opens on"
        );
        let lost = rec(700.0, 600.0, 5000.0, 3000.0, false);
        let rect = open(Some(lost), &[primary()], Some(primary()), NEEDED_MIN)
            .rect
            .unwrap();
        assert_eq!(rect.position, None);
        let tiny = open(
            Some(rec(300.0, 250.0, 40.0, 40.0, false)),
            &[primary()],
            Some(primary()),
            NEEDED_MIN,
        )
        .rect
        .unwrap();
        assert_eq!((tiny.w, tiny.h), NEEDED_MIN);
    }

    #[test]
    fn the_needed_board_close_is_captured_but_a_minimised_one_is_not() {
        let cur = WindowGeometry {
            w: 880.0,
            h: 990.0,
            x: 1000.0,
            y: 30.0,
            maximized: false,
        };
        let first = close(None, cur, false).expect("a close records the box");
        assert_eq!(first.geom, cur);
        let parked = WindowGeometry {
            x: -32000.0,
            y: -32000.0,
            ..cur
        };
        assert_eq!(close(Some(first.clone()), parked, true), None);
        for (behind, on_top) in [(true, false), (false, true)] {
            let prev = Placement {
                behind,
                on_top,
                ..first.clone()
            };
            let out = close(Some(prev), cur, false).unwrap();
            assert_eq!((out.behind, out.on_top), (behind, on_top));
            let r = open(Some(out), &[primary()], Some(primary()), NEEDED_MIN);
            assert_eq!((r.behind, r.on_top), (behind, on_top));
        }
    }

    // ---- reopening at start ----------------------------------------------------------------------

    /// Not the waterfall and the contest screen (each takes something out of the main window, and
    /// only the main window's own open path knows to), nor the SSTV viewer (no picture to show at
    /// a start), nor the main window itself, nor a surface bound to a second radio.
    #[test]
    fn the_windows_that_reopen_at_start() {
        for name in [
            "needed",
            "spots",
            "logbook",
            "connect",
            "operate",
            "operatemap",
            "contestlog",
            "fieldday",
            "boardmydxH1",
            "bandmapCw",
        ] {
            assert!(reopens(name), "{name} reopens");
        }
        for name in [
            "waterfall",
            "contestscreen",
            "sstvviewer",
            "main",
            "connect-r2",
            "",
        ] {
            assert!(!reopens(name), "{name:?} does not reopen");
        }
    }

    /// The list is handed out once per run. The main window asks for it when it is ready; a reload
    /// of that page (or a second ready) asks again, and must not reopen windows the operator has
    /// closed since the start.
    #[test]
    fn the_reopen_list_is_handed_out_once_per_run() {
        let taken = AtomicBool::new(false);
        let list = vec![
            "spots".to_string(),
            "waterfall".to_string(),
            "needed".to_string(),
        ];
        assert_eq!(hand_out_once(&taken, &list), vec!["spots", "needed"]);
        assert!(
            hand_out_once(&taken, &list).is_empty(),
            "asked again in the same run, the list reopened windows"
        );
    }

    /// The open list is taken BEFORE the main window's close closes the pop-outs: in the app's
    /// window handler, `note_quit` comes before the cascade's first `close()`; and the quit path's
    /// sweep takes it before capturing (the macOS quit sends no close at all). A pop-out's own
    /// close during the quit leaves the list alone; any other close is the operator closing it.
    #[test]
    fn the_open_list_is_taken_before_the_quit_cascade() {
        let lib = include_str!("lib.rs");
        let handler = &lib[lib.find(".on_window_event(|window, event| {").unwrap()..];
        let main_close = &handler[handler.find("if window.label() == \"main\" {").unwrap()..];
        let at = |s: &str, n: &str| s.find(n).unwrap_or_else(|| panic!("`{n}`"));
        assert!(
            at(main_close, "window_state::note_quit(app);") < at(main_close, "let _ = w.close();"),
            "the list is taken before the cascade closes anything"
        );
        let sweep = &lib[lib.find("\nfn capture_all_window_geometry(").unwrap()..];
        assert!(
            at(sweep, "window_state::note_quit(app_handle);")
                < at(sweep, "window_state::capture_panel(&w, None);"),
            "the quit path takes it before capturing"
        );
        let own = include_str!("window_state.rs");
        let arm = &own[own.find("\npub(crate) fn arm_panel_capture(").unwrap()..];
        let arm = &arm[..arm.find("\n}\n").unwrap()];
        assert!(arm.contains("QUITTING.load(") && arm.contains("Some(false)"));
    }

    /// The reopen list is the previous run's, so it is read before this run records anything: in
    /// `install`, before the main window is restored. The restore moves the main window, and two
    /// seconds later its place is recorded in the set-up attached now, which makes that set-up the
    /// newest; on any other set of monitors a list read after that is the new set-up's, and empty.
    /// `windows_to_reopen` serves the list taken then, never a fresh read. Source-read, because the
    /// order under test is calls on a real window.
    #[test]
    fn the_reopen_list_is_read_before_the_main_window_is_restored() {
        let own = include_str!("window_state.rs");
        let body = |sig: &str| {
            let f = &own[own.find(sig).unwrap_or_else(|| panic!("`{sig}`"))..];
            &f[..f.find("\n}\n").unwrap()]
        };
        let install = body("\npub fn install(");
        let at = |n: &str| {
            install
                .find(n)
                .unwrap_or_else(|| panic!("`{n}` in install"))
        };
        assert!(
            at("open_at_last_quit(") < at("restore(app, &window);"),
            "the list is taken before the restore"
        );
        let serve = body("\npub fn windows_to_reopen(");
        assert!(serve.contains("open_at_last_quit(") && !serve.contains("read_store("));
    }

    /// A `windows.json` that is there but cannot be read for a moment (another program holding it,
    /// a permission) is never written over: the change is dropped with an error and every saved
    /// place is still there once it can be read again.
    #[cfg(unix)]
    #[test]
    fn a_file_that_cannot_be_read_for_a_moment_is_never_written_over() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("nexus_ws_unreadable_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("windows.json");
        let screens = vec![screen_of(primary())];
        let box_at = |x: f64| WindowGeometry {
            w: 800.0,
            h: 600.0,
            x,
            y: 100.0,
            maximized: false,
        };
        let mut good = WindowsFile::default();
        good.record(&screens, "spots", box_at(100.0), false, Some(true), 1);
        arrangement::save(&path, &good).unwrap();
        let mode = |m: u32| std::fs::set_permissions(&path, std::fs::Permissions::from_mode(m));
        mode(0o000).unwrap();
        if std::fs::read(&path).is_ok() {
            // Run as root, which reads anything: the condition cannot be made here.
            eprintln!("skipped: a file without read permission is still readable (root)");
            mode(0o600).unwrap();
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
        let changed = change_file(&path, &screens, |f| {
            f.record(&screens, "needed", box_at(200.0), false, None, 2)
        });
        mode(0o600).unwrap();
        let after = arrangement::load(&path);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(changed.is_err(), "the change is refused, not written");
        assert_eq!(
            after,
            Loaded::File(good),
            "every saved place is still there"
        );
    }

    /// The start's reopen opens each window through `open_panel_window` (one window per name still
    /// holds: an open one is not focused, let alone opened twice), built WITHOUT the keyboard, and
    /// the main window is focused after it once it is on screen. Source-read, because what is under
    /// test is the calls made on real windows, which no test here can make.
    #[test]
    fn a_reopened_window_is_built_unfocused_and_the_main_window_is_focused_after_it() {
        let lib = include_str!("lib.rs");
        let open = &lib[lib.find("\nasync fn open_panel_window(").unwrap()..];
        let open = &open[..open.find("\n}\n").unwrap()];
        let at = |n: &str| {
            open.find(n)
                .unwrap_or_else(|| panic!("`{n}` in open_panel_window"))
        };
        assert!(open.contains("quiet: Option<bool>,"));
        let existing = &open[at("if let Some(w) = app.get_webview_window(&label) {")..];
        let existing = &existing[..existing.find("return Ok(());").unwrap()];
        assert!(
            existing.contains("if !quiet && !window_state::stays_behind(&w) {"),
            "an open window is not focused by a quiet open"
        );
        assert!(
            at("builder = builder.focused(false);") < at("let win = builder.build()"),
            "built without the keyboard"
        );
        let after = &open[at("let win = builder.build()")..];
        let focus = &after[after.find("if quiet {").expect("the quiet tail")..];
        assert!(
            focus.find("main.is_visible()").unwrap() < focus.find("main.set_focus()").unwrap(),
            "the main window is focused after the build, once it is on screen"
        );
    }

    // ---- the contest logger's pin -------------------------------------------------------------

    /// The logger window's own floor, `panel_min_inner("contestlog")`.
    const LOGGER_MIN: (f64, f64) = (420.0, 320.0);

    #[test]
    fn the_contest_logger_drags_down_to_its_documented_minimum() {
        assert_eq!(
            crate::panel_min_inner(crate::CONTEST_LOGGER_SLUG),
            LOGGER_MIN
        );
        assert!(
            remembers(crate::CONTEST_LOGGER_SLUG),
            "it remembers its box"
        );
    }

    #[test]
    fn the_contest_logger_is_the_window_that_offers_the_pin() {
        assert!(pins(crate::CONTEST_LOGGER_SLUG));
        for other in [
            "connect",
            "contestscreen",
            "fieldday",
            "waterfall",
            "operate",
            "",
        ] {
            assert!(!pins(other), "{other:?} offers no pin");
        }
    }

    #[test]
    fn a_logger_saved_off_screen_comes_back_on_screen() {
        let saved = rec(700.0, 500.0, -1500.0, 200.0, false);
        let rect = open(Some(saved), &[primary()], Some(primary()), LOGGER_MIN)
            .rect
            .unwrap();
        assert_eq!(
            rect.position, None,
            "centred on the primary, never replayed off-screen"
        );
        assert_eq!((rect.w, rect.h), (700.0, 500.0), "its own size kept");
        let tiny = open(
            Some(rec(300.0, 250.0, 40.0, 40.0, false)),
            &[primary()],
            Some(primary()),
            LOGGER_MIN,
        )
        .rect
        .unwrap();
        assert_eq!((tiny.w, tiny.h), LOGGER_MIN);
        assert_eq!(tiny.position, Some((40.0, 40.0)));
    }

    fn with(mut rec: Placement, f: impl Fn(&mut Placement)) -> Placement {
        f(&mut rec);
        rec
    }

    #[test]
    fn the_pin_is_remembered_and_reopens_the_window_in_front() {
        let pin = with(rec(700.0, 500.0, 40.0, 40.0, false), |p| pinned(p, true));
        assert!(pin.on_top);
        assert_eq!(
            (pin.geom.w, pin.geom.h),
            (700.0, 500.0),
            "the box is left as it was"
        );
        let r = open(Some(pin.clone()), &[primary()], Some(primary()), LOGGER_MIN);
        assert!(r.on_top && !r.behind);
        let closed = close(Some(pin.clone()), pin.geom, false).unwrap();
        assert!(closed.on_top);
        let first = with(Placement::default(), |p| pinned(p, true));
        let r = open(Some(first), &[primary()], Some(primary()), LOGGER_MIN);
        assert_eq!((r.rect, r.on_top), (None, true));
        let off = with(pin, |p| pinned(p, false));
        assert!(!open(Some(off), &[primary()], Some(primary()), LOGGER_MIN).on_top);
    }

    #[test]
    fn in_front_and_behind_never_hold_together() {
        let behind = rec(700.0, 500.0, 40.0, 40.0, true);
        let pin = with(behind.clone(), |p| pinned(p, true));
        assert_eq!(
            (pin.on_top, pin.behind),
            (true, false),
            "pinning takes stay-behind off"
        );
        let unpinned = with(behind.clone(), |p| pinned(p, false));
        assert_eq!((unpinned.on_top, unpinned.behind), (false, true));
        let back = with(pin.clone(), |p| kept_behind(p, true));
        assert_eq!(
            (back.on_top, back.behind),
            (false, true),
            "staying behind takes the pin off"
        );
        assert!(
            with(pin, |p| kept_behind(p, false)).on_top,
            "letting it forward keeps the pin"
        );
        let both = Placement {
            on_top: true,
            ..behind
        };
        let r = open(Some(both), &[primary()], Some(primary()), LOGGER_MIN);
        assert_eq!((r.on_top, r.behind), (true, false));
    }
}
