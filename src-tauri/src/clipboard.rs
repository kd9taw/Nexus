//! Paste on the right-click menu of a text box (`ui/src/components/TextMenu.tsx`): this computer's
//! clipboard, read here in Rust, because a page reading the clipboard itself asks the operator for
//! permission in WebView2 and is refused or asked likewise by the Linux and macOS webviews.
//!
//! One command, [`clipboard_read_text`], and one caller: TextMenu's Paste. It answers the
//! clipboard's plain text, at most [`CLIPBOARD_READ_MAX`] bytes of it, and nothing else.
//!
//! ⛔ **What the clipboard holds is never logged, shown or stored here**: it may be a password the
//! operator copied from somewhere else. The text goes back to the page that asked and nowhere else,
//! and an error is the clipboard library's own words, which never carry the text.
//!
//! ⛔ **Not from afar.** The clipboard is the computer the operator sits at: the class table runs
//! this command there (`RunsHere`), so the shack refuses it to another computer, and neither the
//! TV page's allow-list nor the Remote page's dispatchers name it. A test in this file holds all
//! three.
//!
//! Off the main thread: on Linux the clipboard's owner may be this app's own window, whose X11
//! answer comes from the main thread, so a read run there would wait on itself.

/// The most text a paste takes: 64 KiB, cut back to a whole character.
pub(crate) const CLIPBOARD_READ_MAX: usize = 64 * 1024;

/// The clipboard's plain text, for TextMenu's Paste. An error when it holds no text, or cannot
/// be opened.
#[tauri::command]
pub(crate) async fn clipboard_read_text() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        clipboard_text(arboard::Clipboard::new().and_then(|mut c| c.get_text()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the command answers for what the clipboard gave: the text, cut to
/// [`CLIPBOARD_READ_MAX`] at a character boundary, or the library's error in words.
fn clipboard_text(read: Result<String, arboard::Error>) -> Result<String, String> {
    let mut text = read.map_err(|e| e.to_string())?;
    if text.len() > CLIPBOARD_READ_MAX {
        let mut end = CLIPBOARD_READ_MAX;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command_classes::{class_of, Class};

    #[test]
    fn it_answers_the_clipboard_text() {
        assert_eq!(
            clipboard_text(Ok("CQ TEST".to_string())),
            Ok("CQ TEST".to_string())
        );
        assert_eq!(clipboard_text(Ok(String::new())), Ok(String::new()));
    }

    #[test]
    fn it_takes_at_most_64_kib_and_never_splits_a_character() {
        // 'é' is two bytes: 40 000 of them is 80 000 bytes, and 64 KiB is an even number of
        // bytes, so an odd offset first makes the cut land inside one.
        let text = format!("x{}", "é".repeat(40_000));
        let got = clipboard_text(Ok(text.clone())).unwrap();
        assert!(got.len() <= CLIPBOARD_READ_MAX, "{}", got.len());
        assert!(got.len() >= CLIPBOARD_READ_MAX - 3, "{}", got.len());
        assert!(text.starts_with(&got));
        let exact = "a".repeat(CLIPBOARD_READ_MAX);
        assert_eq!(clipboard_text(Ok(exact.clone())), Ok(exact));
    }

    #[test]
    fn an_empty_or_unreadable_clipboard_is_an_error() {
        assert!(clipboard_text(Err(arboard::Error::ContentNotAvailable)).is_err());
    }

    /// ⭐ Registered, so TextMenu's invoke reaches it; run on the operator's own computer, so the
    /// shack refuses it to another one; and neither the TV page's allow-list nor the Remote
    /// page's dispatchers name it. POSITIVE CONTROLS: each list read here holds a command it is
    /// known to hold.
    #[test]
    fn it_is_registered_and_not_reachable_from_afar() {
        let registered = crate::command_classes::registered();
        assert!(registered.contains(&"clipboard_read_text"));
        assert!(registered.contains(&"open_external_url"), "the control");

        assert_eq!(class_of("clipboard_read_text"), Some(Class::RunsHere));
        assert_eq!(
            class_of("open_qsl_labels"),
            Some(Class::RunsHere),
            "the control"
        );

        let tv = tempo_app::connect_web::RPC_ALLOWLIST;
        assert!(tv.contains(&"get_propagation"), "the control");
        assert!(!tv.iter().any(|c| c.contains("clipboard")));

        let remote = [
            include_str!("remote_service/operations.rs"),
            include_str!("remote_service/operations/station.rs"),
        ]
        .concat();
        assert!(remote.contains(".poll_remote_transmit("), "the control");
        assert!(!remote.contains("clipboard"));
    }

    /// ⛔ Nothing here logs: no print, no log macro, no diagnostic file in this module's code.
    /// POSITIVE CONTROL: the same scan finds lib.rs's own `eprintln!`s.
    #[test]
    fn nothing_logs_what_the_clipboard_holds() {
        const LOGS: [&str; 8] = [
            "eprintln!",
            "println!",
            "eprint!",
            "dbg!",
            "log::",
            "tracing::",
            "diag_",
            "std::fs",
        ];
        let code = include_str!("clipboard.rs")
            .split_once("#[cfg(test)]")
            .expect("the module's code")
            .0;
        let found: Vec<&str> = LOGS.into_iter().filter(|m| code.contains(m)).collect();
        assert!(found.is_empty(), "{found:?}");
        assert!(
            LOGS.iter().any(|m| include_str!("lib.rs").contains(m)),
            "the control"
        );
    }
}
