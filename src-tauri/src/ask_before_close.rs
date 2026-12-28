//! A window that asks before it closes: the Logbook's own, while it holds something typed that is
//! not in the log.
//!
//! The page says whether it holds unsaved typing ([`window_unsaved`]). A close of that window by the
//! operator (its own X, Alt+F4, the taskbar) is then HELD ([`hold`]): the window stays, is brought
//! into view, and its page is sent [`ASK`] and puts the question. **Keep editing** leaves it be;
//! **discard** has the page say it holds nothing and close the window again, which then goes.
//!
//! **Nothing unsaved → the close is not held, and nothing about it changes.**
//!
//! # A window can always be closed, and Nexus can always quit
//!
//! - The page answers [`ASK`] at once by saying again that it holds unsaved typing. A page that did
//!   not (it hung, or failed) has shown no question, so the next close is let go. Pressing X twice
//!   closes any window.
//! - Closing the main window is Nexus quitting: from then on ([`let_all_go`]) nothing is held, whatever
//!   a page says. That goes for the station and for a computer driving one from afar.
//! - Everything else that ends Nexus (Cmd+Q on a Mac, an update's restart, the system shutting down)
//!   sends no window a close, so it never comes here.

use std::collections::BTreeMap;
use std::sync::{Mutex, PoisonError};
use tauri::{Emitter, Manager, Runtime};

/// The event a held window's page is sent; `ui/src/features/askBeforeClose.ts` listens for it.
pub(crate) const ASK: &str = "ask-before-close";

/// The windows that hold unsaved typing, one per app (managed state).
#[derive(Default)]
pub(crate) struct Unsaved(Mutex<Held>);

#[derive(Default)]
struct Held {
    /// By window label: whether a close was held and the page has not answered since.
    windows: BTreeMap<String, bool>,
    /// The main window has been closed: nothing is held any more.
    quitting: bool,
}

impl Held {
    fn report(&mut self, label: &str, unsaved: bool) {
        if unsaved {
            self.windows.insert(label.to_string(), false);
        } else {
            self.windows.remove(label);
        }
    }

    /// Whether this close is held. A window let go is forgotten, so one opened later under the same
    /// label starts with nothing.
    fn holds(&mut self, label: &str) -> bool {
        match self.windows.get_mut(label) {
            Some(unanswered) if !self.quitting && !*unanswered => {
                *unanswered = true;
                true
            }
            _ => {
                self.windows.remove(label);
                false
            }
        }
    }
}

/// The page of `window` holds something typed that is not saved, or no longer does.
#[tauri::command]
pub(crate) fn window_unsaved<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    held: tauri::State<'_, Unsaved>,
    unsaved: bool,
) {
    held.0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .report(window.label(), unsaved);
}

/// Hold this close and have the page ask, if the window holds unsaved typing. True when held: the
/// window is not closing.
pub(crate) fn hold<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    api: &tauri::CloseRequestApi,
) -> bool {
    let holds = window
        .state::<Unsaved>()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .holds(window.label());
    if holds {
        api.prevent_close();
        // Closed from the taskbar while minimised or behind another: the question has to be seen.
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.emit_to(window.label(), ASK, ());
    }
    holds
}

/// The main window is closing, and every other window with it: hold none of them.
pub(crate) fn let_all_go<R: Runtime>(app: &tauri::AppHandle<R>) {
    app.state::<Unsaved>()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .quitting = true;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as StdMutex};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::{Listener, RunEvent, WebviewWindowBuilder, WindowEvent};

    /// Run an app with the main window and the Logbook's, the Logbook's page having said `unsaved`.
    /// `next` is called once per turn of the event loop with the turn's number, and closes windows;
    /// a close of a pop-out goes through [`hold`], as `window_state::arm_panel_capture` sends it, and a
    /// close of the main window as both of the app's handlers do. What happened, in order.
    fn run(
        unsaved: bool,
        next: impl Fn(&tauri::AppHandle<MockRuntime>, usize) + 'static,
    ) -> Vec<String> {
        let app = mock_builder()
            .manage(Unsaved::default())
            .build(mock_context(noop_assets()))
            .unwrap();
        for label in ["main", "panel-logbook"] {
            WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
        }
        let said = Arc::new(StdMutex::new(Vec::new()));
        let heard = Arc::clone(&said);
        app.get_webview_window("panel-logbook")
            .unwrap()
            .listen(ASK, move |_| {
                heard.lock().unwrap().push("asked".to_string())
            });
        window_unsaved(
            app.get_webview_window("panel-logbook").unwrap(),
            app.state(),
            unsaved,
        );
        let log = Arc::clone(&said);
        let turn = StdMutex::new(0);
        app.run_return(move |app, event| match event {
            RunEvent::MainEventsCleared => {
                let mut turn = turn.lock().unwrap();
                next(app, *turn);
                *turn += 1;
                assert!(*turn < 20, "a window never closed");
            }
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { api, .. },
                ..
            } => {
                if label == "main" {
                    let_all_go(app);
                    let _ = app.get_webview_window("panel-logbook").map(|w| w.close());
                } else if hold(&app.get_webview_window(&label).unwrap(), &api) {
                    return;
                }
                log.lock().unwrap().push(format!("{label} closed"));
            }
            _ => {}
        });
        let said = said.lock().unwrap().clone();
        said
    }

    fn close(app: &tauri::AppHandle<MockRuntime>, label: &str) {
        app.get_webview_window(label).unwrap().close().unwrap();
    }

    fn say(app: &tauri::AppHandle<MockRuntime>, unsaved: bool) {
        window_unsaved(
            app.get_webview_window("panel-logbook").unwrap(),
            app.state(),
            unsaved,
        );
    }

    #[test]
    fn with_nothing_unsaved_the_window_closes_at_once_and_nothing_is_asked() {
        let said = run(false, |app, turn| match turn {
            0 => close(app, "panel-logbook"),
            1 => close(app, "main"),
            _ => {}
        });
        assert_eq!(said, ["panel-logbook closed", "main closed"]);
    }

    /// Kept twice, asked each time; discarded, it goes.
    #[test]
    fn unsaved_typing_holds_every_close_until_it_is_discarded() {
        let said = run(true, |app, turn| match turn {
            0 | 2 => close(app, "panel-logbook"),
            1 | 3 => say(app, true),
            4 => {
                say(app, false);
                close(app, "panel-logbook");
            }
            5 => close(app, "main"),
            _ => {}
        });
        assert_eq!(
            said,
            ["asked", "asked", "panel-logbook closed", "main closed"]
        );
    }

    /// The page never answered, so no question is up: the second X closes the window.
    #[test]
    fn a_page_that_does_not_answer_cannot_keep_its_window_open() {
        let said = run(true, |app, turn| match turn {
            0 | 1 => close(app, "panel-logbook"),
            2 => close(app, "main"),
            _ => {}
        });
        assert_eq!(said, ["asked", "panel-logbook closed", "main closed"]);
    }

    /// Nexus quitting is never held: not by unsaved typing, not with the question already up, and not
    /// by a page that says so again after the main window went.
    #[test]
    fn the_main_window_closing_takes_the_logbook_with_it_unasked() {
        let quit = run(true, |app, turn| {
            if turn == 0 {
                close(app, "main");
                say(app, true);
            }
        });
        assert_eq!(quit, ["main closed", "panel-logbook closed"]);
        let asked = run(true, |app, turn| match turn {
            0 => close(app, "panel-logbook"),
            1 => {
                say(app, true);
                close(app, "main");
            }
            _ => {}
        });
        assert_eq!(asked, ["asked", "main closed", "panel-logbook closed"]);
    }

    /// The page listens for the event this module sends.
    #[test]
    fn the_page_listens_for_the_question_by_this_name() {
        let page = include_str!("../../ui/src/features/askBeforeClose.ts");
        assert!(page.contains(&format!("const ASK = '{ASK}'")));
    }

    /// The wiring no test window can show: every pop-out's close asks here before its place is
    /// recorded as closed, and both of the app's main-window closes let every window go before they
    /// close the pop-outs.
    #[test]
    fn every_pop_out_asks_here_and_both_quits_let_go_first() {
        let windows = include_str!("window_state.rs");
        let arm = windows
            .split_once("pub(crate) fn arm_panel_capture(")
            .unwrap()
            .1;
        let arm = &arm[..arm.find("\n}\n").unwrap()];
        let asks = arm.find("ask_before_close::hold(&w, api)").unwrap();
        assert!(asks < arm.find("capture_panel(").unwrap());
        for (name, src) in [
            ("the station", include_str!("lib.rs")),
            ("a computer driving one", include_str!("client_mode.rs")),
        ] {
            let quit = src
                .split_once("if window.label() == \"main\" {")
                .unwrap_or_else(|| panic!("{name} handles the main window's close"))
                .1;
            let lets_go = quit
                .find("ask_before_close::let_all_go(app);")
                .unwrap_or_else(|| panic!("{name} lets every window go"));
            assert!(lets_go < quit.find("w.close()").unwrap(), "{name}");
            assert!(
                src.contains(".manage(crate::ask_before_close::Unsaved::default())")
                    || src.contains(".manage(ask_before_close::Unsaved::default())"),
                "{name} keeps the list"
            );
        }
    }
}
