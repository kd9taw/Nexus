//! One Nexus per profile: a second launch of a profile that is already open brings the open
//! window forward and stands down, instead of starting a second copy.
//!
//! **Why.** Every window holds an advisory lock on its profile's `.lock` for its whole life
//! ([`crate::hold_profile_lock`]). The default profile used to take none, so a second launch of it
//! (an autostart entry plus a click, a session restore, a double-click on the icon) started a
//! second Engine over the same `settings.json`, and the copy that saved last won: settings changed
//! in one window were overwritten by the other's older copy of them. The second copy also cannot
//! open the radio's CAT port the first one holds.
//!
//! **The ask.** A second launch of the default profile finds the lock held. It writes the request
//! file ([`REQUEST`]) beside the lock and waits. The open window's answering thread
//! ([`answer_requests`]) sees the file within [`ANSWER_EVERY`], removes it — that is the answer —
//! and brings its window forward. The launch sees the file gone and returns, having opened nothing.
//!
//! **A window on its way out does not answer.** A restart (an update, Operate from this computer)
//! starts the new copy while the old one is still ending, and a quit that is saving the logbook
//! holds the old window up for as long as the save takes. If that window answered, the new copy
//! would stand down and the old one would then close: nothing on screen. So while a quit is under
//! way the answering thread leaves requests unanswered, and the launch waits for the lock instead;
//! when the old copy ends, the operating system lets the lock go and the launch carries on as an
//! ordinary one. The thread only skips, it never stops: a quit can begin and then not happen (a
//! Windows update saves the logbook before its installer runs, and a failed download or install
//! leaves the station running), and that window must go on answering.
//!
//! **A crash never blocks the next launch.** The lock is the operating system's (`flock` on Linux
//! and macOS, `LockFileEx` on Windows), held by the process, so it goes with the process however it
//! ends; the file existing means nothing. A request left behind by a launch that gave up is removed
//! by the next window to take the lock.
//!
//! **Limits, said rather than hidden.** A window the operating system will not raise for another
//! program (some Wayland desktops refuse a focus change nobody clicked for, and show a "Nexus is
//! ready" notice instead) is un-minimised and asked for focus, and that is all this can do. A lock
//! this computer cannot take (a filesystem without locks) fails open, as the named profiles always
//! have: the launch goes on, as before this existed.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The request a second launch leaves beside the profile's lock.
pub(crate) const REQUEST: &str = ".bring-forward";

/// How often the open window looks for a request.
pub(crate) const ANSWER_EVERY: Duration = Duration::from_millis(250);

/// How long a second launch waits for an answer or for the lock. Long enough to outlast a quit
/// saving a big logbook (a minute before it asks the operator), so the launch behind it still opens.
pub(crate) const PATIENCE: Duration = Duration::from_secs(90);

/// What a second launch of an open profile came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Asked {
    /// The open window answered and came forward: this launch opens nothing.
    CameForward,
    /// The other copy ended and this launch now holds the lock: it carries on as usual.
    Freed,
    /// Neither, within the patience: this launch opens nothing (the other copy is still there).
    NoAnswer,
}

fn request_path(dir: &Path) -> PathBuf {
    dir.join(REQUEST)
}

/// Ask the window holding `dir`'s lock to come forward, and wait for it, or for the lock.
/// `lock_again` tries the lock once and says whether this launch now holds it.
pub(crate) fn ask_forward(
    dir: &Path,
    patience: Duration,
    mut lock_again: impl FnMut() -> bool,
) -> Asked {
    let request = request_path(dir);
    // A launch that could not leave its request still waits for the lock: it just cannot be
    // answered, so a file that is not there means nothing.
    let asked = std::fs::write(&request, std::process::id().to_string()).is_ok();
    let start = Instant::now();
    loop {
        // The lock first: an old window that answered and then ended at once (a restart) leaves it
        // free, and this launch is then the one to open.
        if lock_again() {
            let _ = std::fs::remove_file(&request);
            return Asked::Freed;
        }
        if asked && !request.exists() {
            return Asked::CameForward;
        }
        if start.elapsed() >= patience {
            let _ = std::fs::remove_file(&request);
            return Asked::NoAnswer;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// One look for a request, by the window holding `dir`'s lock. While `quitting`, nothing is
/// answered and the request stays where it is (see the module header). A request found otherwise
/// is removed — the answer — and `forward` brings the window forward.
pub(crate) fn answer_once(dir: &Path, quitting: impl Fn() -> bool, forward: impl Fn()) {
    if quitting() {
        return;
    }
    let request = request_path(dir);
    if request.exists() && std::fs::remove_file(&request).is_ok() {
        forward();
    }
}

/// The open window's answering thread, for its whole life (never stopped by a quit: see the module
/// header). A request left by an earlier launch that gave up is cleared first, so it does not raise
/// a window nobody asked for.
pub(crate) fn answer_requests(
    dir: PathBuf,
    quitting: fn() -> bool,
    forward: fn(),
) -> std::io::Result<()> {
    let _ = std::fs::remove_file(request_path(&dir));
    std::thread::Builder::new()
        .name("one-copy".into())
        .spawn(move || loop {
            answer_once(&dir, quitting, forward);
            std::thread::sleep(ANSWER_EVERY);
        })
        .map(|_| ())
}

/// Bring this copy's window to the front: the main window once it is up, the splash while the
/// launch is still starting. Un-minimised and asked for focus; never shown early (a main window
/// still hidden behind the splash stays hidden).
pub(crate) fn bring_forward<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;
    let up = |w: &tauri::WebviewWindow<R>| {
        w.is_visible().unwrap_or(false) || w.is_minimized().unwrap_or(false)
    };
    let window = app
        .get_webview_window("main")
        .filter(up)
        .or_else(|| app.get_webview_window("splashscreen"));
    if let Some(w) = window {
        if w.is_minimized().unwrap_or(false) {
            let _ = w.unminimize();
        }
        let _ = w.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    fn dir(name: &str) -> PathBuf {
        let d = crate::test_dirs::root().join(name);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Promise 1 and 2's protocol: an open window that is not quitting answers, comes forward once,
    /// and the launch stands down.
    #[test]
    fn an_open_window_answers_and_comes_forward() {
        let d = dir("answers");
        let forwarded = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let holder = {
            let (d, forwarded, stop) = (d.clone(), forwarded.clone(), stop.clone());
            std::thread::spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    answer_once(
                        &d,
                        || stop.load(Ordering::SeqCst),
                        || {
                            forwarded.fetch_add(1, Ordering::SeqCst);
                        },
                    );
                    std::thread::sleep(Duration::from_millis(20));
                }
            })
        };
        let asked = ask_forward(&d, Duration::from_secs(20), || false);
        stop.store(true, Ordering::SeqCst);
        holder.join().unwrap();
        assert_eq!(asked, Asked::CameForward);
        assert_eq!(forwarded.load(Ordering::SeqCst), 1, "came forward once");
        assert!(!d.join(REQUEST).exists(), "nothing left behind");
    }

    /// The restart: a window whose quit has begun never answers, and the launch behind it opens as
    /// soon as the old copy lets the lock go — it is never stood down into an empty screen.
    #[test]
    fn a_window_on_its_way_out_does_not_answer_and_the_launch_opens() {
        let d = dir("quitting");
        let forwarded = AtomicUsize::new(0);
        // Control: a quitting window does not answer, and leaves the request where it is.
        std::fs::write(d.join(REQUEST), b"1").unwrap();
        answer_once(
            &d,
            || true,
            || {
                forwarded.fetch_add(1, Ordering::SeqCst);
            },
        );
        assert!(
            d.join(REQUEST).exists(),
            "the request is left for the lock to settle"
        );
        assert_eq!(forwarded.load(Ordering::SeqCst), 0, "nothing came forward");
        // The launch: the lock comes free on the fifth try, as the old copy ends.
        let mut tries = 0;
        let asked = ask_forward(&d, Duration::from_secs(20), || {
            tries += 1;
            tries >= 5
        });
        assert_eq!(asked, Asked::Freed);
        assert!(!d.join(REQUEST).exists(), "its own request is taken back");
    }

    /// A copy that neither answers nor ends (hung): the launch gives up after its patience and
    /// opens nothing, taking its request back so it cannot raise a window later.
    #[test]
    fn no_answer_within_the_patience_opens_nothing() {
        let d = dir("hung");
        let asked = ask_forward(&d, Duration::from_millis(300), || false);
        assert_eq!(asked, Asked::NoAnswer);
        assert!(!d.join(REQUEST).exists());
    }

    /// A launch that cannot leave its request (an unwritable folder) is never fooled by the file
    /// not being there: it waits for the lock, and only the lock.
    #[test]
    fn a_request_that_could_not_be_left_is_not_an_answer() {
        let missing = crate::test_dirs::root().join("no-such-folder");
        let asked = ask_forward(&missing, Duration::from_millis(300), || false);
        assert_eq!(asked, Asked::NoAnswer);
    }

    /// A request a gave-up launch left behind does not raise the next window to open. (The
    /// answering thread runs for the life of the test process, as it does for a window's.)
    #[test]
    fn a_stale_request_is_cleared_when_a_window_starts_answering() {
        static RAISED: AtomicUsize = AtomicUsize::new(0);
        let d = dir("stale");
        std::fs::write(d.join(REQUEST), b"1").unwrap();
        fn not_quitting() -> bool {
            false
        }
        fn forward() {
            RAISED.fetch_add(1, Ordering::SeqCst);
        }
        answer_requests(d.clone(), not_quitting, forward).unwrap();
        assert!(!d.join(REQUEST).exists());
        std::thread::sleep(ANSWER_EVERY * 3);
        assert_eq!(
            RAISED.load(Ordering::SeqCst),
            0,
            "a stale request raised the window"
        );
    }

    /// A quit that began and then did not happen — a Windows update whose download or install
    /// failed saves the logbook first and then leaves the station running — must not leave the
    /// window deaf: every later launch would wait out its patience and open nothing.
    #[test]
    fn a_window_whose_quit_did_not_happen_still_answers() {
        static QUITTING: AtomicBool = AtomicBool::new(true);
        static RAISED: AtomicUsize = AtomicUsize::new(0);
        fn quitting() -> bool {
            QUITTING.load(Ordering::SeqCst)
        }
        fn forward() {
            RAISED.fetch_add(1, Ordering::SeqCst);
        }
        let d = dir("quit-undone");
        answer_requests(d.clone(), quitting, forward).unwrap();
        // The save before the installer, seen by the answering thread.
        std::thread::sleep(ANSWER_EVERY * 2 + Duration::from_millis(100));
        QUITTING.store(false, Ordering::SeqCst); // the update failed: the station keeps running
        let asked = ask_forward(&d, Duration::from_secs(5), || false);
        assert_eq!(
            asked,
            Asked::CameForward,
            "the running window never answered again"
        );
        assert_eq!(RAISED.load(Ordering::SeqCst), 1);
    }
}
