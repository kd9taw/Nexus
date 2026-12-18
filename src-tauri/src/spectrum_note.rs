//! `spectrum_backend_note`: one line in the diagnostic log saying which backend draws a window's
//! waterfall (WebGL2 or canvas-2D) and why — the renderer string, or the timed probe and its times.
//! The window composes the line (`ui/src/spectrum/choose.ts`, `choiceLine`) and sends it once per
//! window, never per frame. A waterfall that stutters on one machine and not another is first a
//! question of which backend it drew with, and nothing else in the log answers it.
//!
//! The line is the page's words, so it is bounded here: one line, at most [`MAX_CHARS`] characters,
//! control characters made spaces. It logs only; nothing reads it back.

/// The longest line kept, in characters. A real one is about 250, renderer string included.
const MAX_CHARS: usize = 400;

/// The log's text for `line` from the window labelled `window`: one line, bounded.
fn note_text(window: &str, line: &str) -> String {
    let line: String = line
        .chars()
        .take(MAX_CHARS)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    format!("window {window}: {line}")
}

/// Write the window's waterfall-backend line to the diagnostic log.
#[tauri::command]
pub fn spectrum_backend_note(window: tauri::WebviewWindow, line: String) {
    tempo_core::applog::info("spectrum", &note_text(window.label(), &line));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_window_and_keeps_the_line() {
        assert_eq!(
            note_text(
                "main",
                "the waterfall draws with WebGL2, by the renderer string"
            ),
            "window main: the waterfall draws with WebGL2, by the renderer string"
        );
    }

    #[test]
    fn is_one_line_however_the_page_words_it() {
        assert_eq!(note_text("main", "a\nb\r\tc"), "window main: a b  c");
    }

    #[test]
    fn is_bounded() {
        let long = "x".repeat(10 * MAX_CHARS);
        assert_eq!(
            note_text("w", &long),
            format!("window w: {}", "x".repeat(MAX_CHARS))
        );
    }
}
