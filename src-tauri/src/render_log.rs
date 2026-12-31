//! What draws the window on Linux, as one line at the top of the diagnostic log: the WebKitGTK
//! version in use, the DMABUF renderer variable and who set it, and the desktop session's type.
//! A slow-screen report cannot be judged without them: the distribution updates WebKitGTK on its
//! own, and the variable decides whether the processor or the graphics hardware paints the page.
//!
//! ⚠️ These values and nothing else. A value taken from the environment is named only when it is
//! one we know, never copied, so nothing private can ride along on it.
//!
//! It also holds the one choice the operator has over that variable (#670): Settings ▸ App ▸
//! Performance ▸ "Use the graphics card to draw the window", off unless ticked. Nexus sets `1` (the
//! processor paints) because the DMABUF renderer made many laptops crawl; on other computers it is
//! the processor that crawls, a second or more per typed letter, and `0` is what cured one. The
//! choice is a small file in the base config folder, read before the window exists, so it takes
//! effect at the next start; a value the operator set in the environment wins over it.

use std::ffi::OsStr;
use std::path::Path;

/// The variable WebKitGTK reads: `0` (or unset) leaves its DMABUF renderer on, anything else turns
/// it off.
pub(crate) const RENDERER: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

/// Set beside [`RENDERER`] when Nexus sets it, to the value Nexus set. A Nexus that Nexus starts (a
/// restart, another radio's window) inherits both; without this the new one would take our value
/// for the operator's, and a restart after the box changed would keep the old choice.
pub(crate) const SET_BY_NEXUS: &str = "NEXUS_SET_DMABUF_RENDERER";

/// The choice's file, in the base config folder (beside the data-folder pointer, for the same
/// reason: one computer, every profile and radio window, read before anything starts).
pub(crate) const GRAPHICS_CARD_FILE: &str = "graphics-card.json";

/// Whether `found` (the value before this launch touched it) is one Nexus set: its mark came with
/// it and names that same value. Builds before the choice set `1` with mark `1`, which reads alike.
fn ours(found: &OsStr, mark: Option<&OsStr>) -> bool {
    mark == Some(found)
}

/// The value Nexus sets [`RENDERER`] to at this launch, or `None` to leave the operator's own.
/// Unticked is the value Nexus has always set (`1`); ticked is `0`. Linux only, by its caller.
pub(crate) fn renderer_to_set(
    found: Option<&OsStr>,
    mark: Option<&OsStr>,
    graphics_card: bool,
) -> Option<&'static str> {
    match found {
        Some(v) if !ours(v, mark) => None,
        _ => Some(if graphics_card { "0" } else { "1" }),
    }
}

/// Who set [`RENDERER`]: `found` is its value before this launch touched it, `mark` the
/// [`SET_BY_NEXUS`] that came with it.
pub(crate) fn set_by(found: Option<&OsStr>, mark: Option<&OsStr>) -> &'static str {
    match found {
        None => "Nexus",
        Some(v) if ours(v, mark) => "Nexus",
        Some(_) => "the operator",
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct GraphicsCardChoice {
    on: bool,
}

/// The choice saved in `base`. No file, or one that does not read as the choice, is off: the
/// window Nexus has always drawn, never an error that stops a launch.
pub(crate) fn graphics_card_in(base: &Path) -> bool {
    std::fs::read_to_string(base.join(GRAPHICS_CARD_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str::<GraphicsCardChoice>(&raw).ok())
        .is_some_and(|c| c.on)
}

/// Save the choice in `base`, for the next start: through a per-process temp file and a rename, so
/// a Nexus starting meanwhile reads the old choice or the new one, never half of either.
pub(crate) fn write_graphics_card_in(base: &Path, on: bool) -> Result<(), String> {
    std::fs::create_dir_all(base)
        .map_err(|e| format!("Could not create {}: {e}", base.display()))?;
    let body = serde_json::to_string(&GraphicsCardChoice { on }).map_err(|e| e.to_string())?;
    let path = base.join(GRAPHICS_CARD_FILE);
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, body)
        .and_then(|()| std::fs::rename(&tmp, &path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("Could not save the graphics card choice: {e}")
        })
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

/// The variable that turns WebKitGTK's optimizing script compiler off (`0`). That compiler uses an
/// SSE4.1 instruction without checking that the processor has it, and the page's process dies: the
/// picture freezes, then the window goes white (#783). Without it the page runs as before.
#[cfg(target_arch = "x86_64")]
pub(crate) const SCRIPT_COMPILER: &str = "JSC_useDFGJIT";

/// Whether this launch sets [`SCRIPT_COMPILER`] to `0`: only on a processor without SSE4.1
/// (`sse41`), and never over a value that is already there (`found`), whatever it is.
#[cfg(target_arch = "x86_64")]
pub(crate) fn turn_script_compiler_off(sse41: bool, found: Option<&OsStr>) -> bool {
    !sse41 && found.is_none()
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
        assert_eq!(set_by(None, None), "Nexus");
        assert_eq!(set_by(os("0"), None), "the operator");
        assert_eq!(set_by(os("1"), None), "the operator");
        assert_eq!(set_by(os(""), None), "the operator");
    }

    #[test]
    fn a_nexus_started_by_nexus_does_not_take_our_value_for_the_operators() {
        assert_eq!(set_by(os("1"), os("1")), "Nexus");
        // The mark is inherited, but the value is not ours: the operator changed it.
        assert_eq!(set_by(os("0"), os("1")), "the operator");
    }

    // ── The graphics-card choice (#670) ──────────────────────────────────────────────────

    #[test]
    fn unticked_is_exactly_what_nexus_set_before_the_choice_existed() {
        // Nothing set: the CPU paints, and the mark says it was us.
        assert_eq!(renderer_to_set(None, None, false), Some("1"));
        // A value the operator set is left alone, whatever it is.
        assert_eq!(renderer_to_set(os("0"), None, false), None);
        assert_eq!(renderer_to_set(os("1"), None, false), None);
        assert_eq!(renderer_to_set(os(""), None, false), None);
        // A Nexus started by an older Nexus inherits 1 with its mark 1: still 1.
        assert_eq!(renderer_to_set(os("1"), os("1"), false), Some("1"));
    }

    #[test]
    fn ticked_is_the_setting_that_fixed_the_report() {
        assert_eq!(renderer_to_set(None, None, true), Some("0"));
        // The operator's own value still wins over the box.
        assert_eq!(renderer_to_set(os("1"), None, true), None);
        assert_eq!(renderer_to_set(os("0"), None, true), None);
    }

    #[test]
    fn a_restart_after_the_box_changed_takes_the_new_choice_not_the_inherited_value() {
        // Ticked last run (0, marked 0), unticked now: back to 1.
        assert_eq!(renderer_to_set(os("0"), os("0"), false), Some("1"));
        // Unticked last run (1, marked 1), ticked now: 0.
        assert_eq!(renderer_to_set(os("1"), os("1"), true), Some("0"));
        // A mark that does not match the value: the operator changed the value, so it stands.
        assert_eq!(renderer_to_set(os("0"), os("1"), false), None);
        assert_eq!(renderer_to_set(os("1"), os("0"), true), None);
    }

    #[test]
    fn the_log_names_nexus_for_either_value_it_set() {
        assert_eq!(set_by(os("0"), os("0")), "Nexus");
        assert_eq!(set_by(os("1"), os("1")), "Nexus");
        assert_eq!(set_by(os("0"), os("1")), "the operator");
    }

    #[test]
    fn the_choice_is_off_unless_the_file_says_on() {
        // This test's own folder (`test_dirs`), with nothing in it yet.
        let dir = crate::test_dirs::root().join("graphics-card");
        // No folder, no file: off.
        assert!(!graphics_card_in(&dir));
        write_graphics_card_in(&dir, true).unwrap();
        assert!(graphics_card_in(&dir));
        write_graphics_card_in(&dir, false).unwrap();
        assert!(!graphics_card_in(&dir));
        // Written through a temp file and a rename: the choice is all the folder holds.
        let names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, [GRAPHICS_CARD_FILE]);
        // A file that cannot be read as the choice is off, never an error.
        std::fs::write(dir.join(GRAPHICS_CARD_FILE), "{not json").unwrap();
        assert!(!graphics_card_in(&dir));
        std::fs::write(dir.join(GRAPHICS_CARD_FILE), "{\"on\": \"yes\"}").unwrap();
        assert!(!graphics_card_in(&dir));
    }

    /// `run()`'s first statement, as text: the choice is read and the variable set there, on Linux
    /// alone, before the log, the tray, any thread or the window.
    fn run_start() -> &'static str {
        let src = include_str!("lib.rs");
        let at = src.find("\npub fn run() {").expect("lib.rs has run()");
        &src[at..]
    }

    #[test]
    fn the_choice_is_read_before_anything_starts_and_only_on_linux() {
        let run = run_start();
        let block = "    #[cfg(target_os = \"linux\")]\n    let renderer_set_by = {";
        let first = run.find("#[").expect("an attribute in run()");
        assert_eq!(
            run.find(block),
            Some(first - 4),
            "the renderer block is run()'s first statement and is Linux-only"
        );
        let body = &run[first..run.find("\n    };\n").expect("the block ends")];
        let read = body
            .find("graphics_card_in(&config_dir_for(None))")
            .expect("reads the box");
        let set = body.find("renderer_to_set(").expect("chooses by the box");
        assert!(read < set && body.contains("std::env::set_var(render_log::RENDERER, v)"));
        let after = run
            .find("tempo_core::applog::init(")
            .expect("the log opens in run()");
        assert!(first < after);
        // No other place sets the variable, on any platform.
        assert_eq!(
            include_str!("lib.rs")
                .matches("std::env::set_var(render_log::RENDERER")
                .count(),
            1
        );
    }

    #[test]
    #[cfg(target_arch = "x86_64")]
    fn only_a_processor_without_sse41_loses_the_script_compiler_and_a_set_value_wins() {
        assert!(turn_script_compiler_off(false, None));
        assert!(!turn_script_compiler_off(true, None));
        for set in ["1", "0", ""] {
            assert!(!turn_script_compiler_off(false, os(set)), "{set:?} stands");
            assert!(!turn_script_compiler_off(true, os(set)));
        }
    }

    #[test]
    fn the_script_compiler_is_settled_before_anything_starts() {
        // After the renderer's block and before the next statement, which may start a process;
        // on Linux on x86_64 alone, and nowhere else in the app.
        let run = run_start();
        let block =
            &run[run.find("\n    };\n").unwrap()..run.find("warm_cpu_cache_probe();").unwrap()];
        let set = "std::env::set_var(render_log::SCRIPT_COMPILER, \"0\")";
        assert!(block.contains("is_x86_feature_detected!(\"sse4.1\")"));
        assert!(block.contains(
            "    #[cfg(all(target_os = \"linux\", target_arch = \"x86_64\"))]\n    let no_sse41 = "
        ));
        assert!(block.contains(set));
        assert_eq!(
            include_str!("lib.rs")
                .matches("set_var(render_log::SCRIPT_COMPILER")
                .count(),
            1
        );
    }

    /// The text of `fn <name>` in lib.rs, up to the next item.
    fn command(name: &str) -> &'static str {
        let src = include_str!("lib.rs");
        let at = src
            .find(&format!("\nfn {name}("))
            .unwrap_or_else(|| panic!("lib.rs has {name}"));
        let body = &src[at..];
        &body[..body.find("\n}\n").expect("the command ends")]
    }

    #[test]
    fn the_commands_build_and_answer_on_every_platform() {
        // This module is Linux-only, so each command has a body for elsewhere that does not
        // reach it: off, and a save that refuses. Windows and macOS never offer the box.
        for name in ["get_use_graphics_card", "set_use_graphics_card"] {
            let body = command(name);
            let (linux, rest) = body
                .split_once("#[cfg(not(target_os = \"linux\"))]")
                .unwrap_or_else(|| panic!("{name} has a body for Windows and macOS"));
            assert!(
                linux.contains("#[cfg(target_os = \"linux\")]") && linux.contains("render_log::"),
                "{name}: the Linux body is the only one that reads the choice"
            );
            assert!(
                !rest.contains("render_log::"),
                "{name}: the other body cannot reach a Linux-only module"
            );
        }
        let get = command("get_use_graphics_card");
        assert!(get.contains("GraphicsCardInfo::OFF_LINUX"));
        let set = command("set_use_graphics_card");
        assert!(set.contains("Err(GRAPHICS_CARD_LINUX_ONLY.into())"));
        // Registered on every platform alike, so the command table is the same everywhere.
        let src = include_str!("lib.rs");
        for name in ["get_use_graphics_card", "set_use_graphics_card"] {
            let at = src
                .find(&format!("\n        {name},\n"))
                .unwrap_or_else(|| panic!("{name} is registered"));
            let before = &src[..at];
            let prev = &before[before.rfind('\n').unwrap()..];
            assert!(
                !prev.contains("cfg"),
                "{name}'s registration is not cfg-gated"
            );
        }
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
