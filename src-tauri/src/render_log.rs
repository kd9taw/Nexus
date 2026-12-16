//! What draws the window on Linux, as one line at the top of the diagnostic log: the WebKitGTK
//! version in use, the DMABUF renderer variable and who set it, and the desktop session's type.
//! A slow-screen report cannot be judged without them: the distribution updates WebKitGTK on its
//! own, and the variable decides whether the processor or the graphics hardware paints the page.
//!
//! ⚠️ These values and nothing else. A value taken from the environment is named only when it is
//! one we know, never copied, so nothing private can ride along on it.

use std::ffi::OsStr;

/// The variable WebKitGTK reads: `0` (or unset) leaves its DMABUF renderer on, anything else turns
/// it off.
pub(crate) const RENDERER: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

/// Set beside [`RENDERER`] when Nexus sets it. A Nexus that Nexus starts (a restart, another
/// radio's window) inherits both; without this the new one would take our value for the operator's.
pub(crate) const SET_BY_NEXUS: &str = "NEXUS_SET_DMABUF_RENDERER";

/// Who set [`RENDERER`]: `found` is its value before this launch touched it, `marked` whether
/// [`SET_BY_NEXUS`] came with it. Nexus only ever sets `1`, so any other value is the operator's.
pub(crate) fn set_by(found: Option<&OsStr>, marked: bool) -> &'static str {
    match found {
        None => "Nexus",
        Some(v) if marked && v == "1" => "Nexus",
        Some(_) => "the operator",
    }
}

/// The session type, from `XDG_SESSION_TYPE`, or from which display is offered where that is not
/// set (a session started without a login manager).
pub(crate) fn session(declared: Option<&OsStr>, wayland: bool, x11: bool) -> &'static str {
    match declared.and_then(OsStr::to_str) {
        Some("wayland") => "Wayland",
        Some("x11") => "X11",
        _ if wayland => "Wayland",
        _ if x11 => "X11",
        _ => "unknown",
    }
}

/// The line.
pub(crate) fn line(
    webkit: Option<&str>,
    renderer: Option<&OsStr>,
    set_by: &str,
    session: &str,
) -> String {
    let value = match renderer.map(OsStr::to_str) {
        Some(Some("0")) => "0",
        Some(Some("1")) => "1",
        Some(Some("")) => "empty",
        Some(_) => "another value",
        None => "not set",
    };
    format!(
        "WebKitGTK {}; {RENDERER} {value}, set by {set_by}; session {session}",
        webkit.unwrap_or("unknown")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(s: &str) -> Option<&OsStr> {
        Some(OsStr::new(s))
    }

    #[test]
    fn the_line_carries_the_three_values_and_nothing_else() {
        assert_eq!(
            line(Some("2.54.3"), os("1"), "Nexus", "X11"),
            "WebKitGTK 2.54.3; WEBKIT_DISABLE_DMABUF_RENDERER 1, set by Nexus; session X11"
        );
        assert_eq!(
            line(Some("2.52.6"), os("0"), "the operator", "Wayland"),
            "WebKitGTK 2.52.6; WEBKIT_DISABLE_DMABUF_RENDERER 0, set by the operator; session Wayland"
        );
        // A value we do not know is never copied into the log.
        let odd = line(None, os("/home/someone/x"), "the operator", "unknown");
        assert_eq!(
            odd,
            "WebKitGTK unknown; WEBKIT_DISABLE_DMABUF_RENDERER another value, set by the operator; \
             session unknown"
        );
    }

    #[test]
    fn nexus_and_the_operator_are_told_apart() {
        assert_eq!(set_by(None, false), "Nexus");
        assert_eq!(set_by(os("0"), false), "the operator");
        assert_eq!(set_by(os("1"), false), "the operator");
        assert_eq!(set_by(os(""), false), "the operator");
    }

    #[test]
    fn a_nexus_started_by_nexus_does_not_take_our_value_for_the_operators() {
        assert_eq!(set_by(os("1"), true), "Nexus");
        // The mark is inherited, but the value is not ours: the operator changed it.
        assert_eq!(set_by(os("0"), true), "the operator");
    }

    #[test]
    fn the_session_is_x11_wayland_or_unknown() {
        assert_eq!(session(os("wayland"), true, true), "Wayland");
        // What is declared wins over the display on offer.
        assert_eq!(session(os("x11"), true, true), "X11");
        // Not declared, or a word that says neither: the display on offer answers.
        assert_eq!(session(None, true, true), "Wayland");
        assert_eq!(session(os("tty"), false, true), "X11");
        assert_eq!(session(os("someone"), false, false), "unknown");
    }
}
