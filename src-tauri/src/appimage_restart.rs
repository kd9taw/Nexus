//! Nexus started again from its AppImage, as if the operator had started it by hand.
//!
//! Tauri's restart starts the AppImage's file with the environment this process has, and in an
//! AppImage that names the folders of the one that is closing. The start script inside the new one
//! runs the system's own small programs before Nexus, and they then load the OLD bundle's
//! libraries: on Ubuntu 26.04 the first of them died on the bundle's `libsystemd`, so after
//! **Install and restart** Nexus closed and never came back (measured with the published
//! 1.27.0-beta.3: `LD_LIBRARY_PATH` alone does it). So in an AppImage the restart is made here,
//! with the host's environment by the rule every host program gets
//! ([`tempo_core::process::host_env_changes`]).
//!
//! Whoever asks still asks Tauri (`request_restart`): the same events, and [`follow`] acts on the
//! last of them, after the quit's own steps (the radio stopped first). Everywhere else (the .deb
//! and .rpm, Windows, macOS), and if this start fails, Tauri makes the restart as it always did.

use std::ffi::OsString;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

/// Whether the exit under way was asked for as a restart.
static RESTARTING: AtomicBool = AtomicBool::new(false);

/// Called with every event at the END of an app's run loop, when its own steps for the event are
/// done. Does not return from the exit that ends in a restart of the AppImage.
pub(crate) fn follow(app: &tauri::AppHandle, event: &tauri::RunEvent) {
    match event {
        tauri::RunEvent::ExitRequested {
            code: Some(tauri::RESTART_EXIT_CODE),
            ..
        } => RESTARTING.store(true, Ordering::SeqCst),
        tauri::RunEvent::Exit if RESTARTING.load(Ordering::SeqCst) => {
            let Some(mut again) = std::env::current_exe().ok().and_then(|exe| {
                start_by_hand(&exe, std::env::vars_os().collect(), std::env::args_os())
            }) else {
                return;
            };
            // As Tauri's own restart: its clean-up, the start, the end.
            app.cleanup_before_exit();
            match again.spawn() {
                Ok(_) => std::process::exit(0),
                Err(e) => {
                    tempo_core::applog::error(
                        "startup",
                        &format!("the AppImage could not be started again: {e}"),
                    );
                    tempo_core::applog::flush();
                }
            }
        }
        _ => {}
    }
}

/// The start of the AppImage that `exe` runs from, with the arguments `args` of this process and in
/// the folder it was started in. `None` when `exe` is not inside an AppImage's `$APPDIR` (also when
/// another program's AppImage started this one: its variables are then here too).
fn start_by_hand(
    exe: &Path,
    vars: Vec<(OsString, OsString)>,
    args: impl Iterator<Item = OsString>,
) -> Option<Command> {
    let var = |name: &str| vars.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone());
    let file = var("APPIMAGE").filter(|f| !f.is_empty())?;
    let appdir = std::fs::canonicalize(var("APPDIR").filter(|d| !d.is_empty())?).ok()?;
    if !exe.starts_with(&appdir) {
        return None;
    }
    let started_in = var("OWD");
    let mut again = tempo_core::process::command_in(file, vars);
    again.args(args.skip(1));
    // `$OWD` in the changes: it named a folder of the bundle, and nothing is left of it.
    let dropped = again.get_envs().any(|(k, _)| k == "OWD");
    if let Some(dir) = started_in.filter(|d| !dropped && Path::new(d).is_dir()) {
        again.current_dir(dir);
    }
    Some(again)
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    fn vars(list: &[(&str, String)]) -> Vec<(OsString, OsString)> {
        list.iter()
            .map(|(k, v)| (OsString::from(k), OsString::from(v)))
            .collect()
    }

    /// An AppImage in place: its mount, the mount of the start before it, and a file that stands in
    /// for the AppImage and writes down how it was started.
    struct Bench {
        dir: std::path::PathBuf,
        exe: std::path::PathBuf,
        vars: Vec<(OsString, OsString)>,
    }

    fn bench(name: &str) -> Bench {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("nexus-again-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let dir = {
            std::fs::create_dir_all(&dir).unwrap();
            dir.canonicalize().unwrap()
        };
        let (now, before) = (
            dir.join(".mount_Nexus_AgDEcj"),
            dir.join(".mount_Nexus_AoEnep"),
        );
        for d in [&now, &before] {
            std::fs::create_dir_all(d.join("usr/bin")).unwrap();
        }
        let started_in = dir.join("where I keep it");
        std::fs::create_dir_all(&started_in).unwrap();
        let file = dir.join("Nexus.AppImage");
        std::fs::write(
            &file,
            format!(
                "#!/bin/sh\n{{ pwd; printf '%s\\n' \"$*\"; env; }} > '{}/told'\n",
                dir.display()
            ),
        )
        .unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (n, b) = (now.display(), before.display());
        let vars = vars(&[
            ("APPIMAGE", file.display().to_string()),
            ("APPDIR", n.to_string()),
            ("OWD", started_in.display().to_string()),
            (
                "LD_LIBRARY_PATH",
                format!("{n}/usr/lib/:{n}/lib64/:{b}/usr/lib/:/opt/sdr/lib"),
            ),
            ("PATH", format!("{n}/usr/bin/:{b}/usr/bin/:/usr/bin:/bin")),
            ("PYTHONHOME", format!("{n}/usr/")),
            (
                "GTK_PATH",
                format!("{n}//usr/lib/gtk-3.0:/usr/lib64/gtk-3.0"),
            ),
            ("GDK_BACKEND", "x11".to_string()),
            ("NEXUS_DATA_DIR", "/home/op/log".to_string()),
        ]);
        Bench {
            exe: now.join("usr/bin/Nexus"),
            dir,
            vars,
        }
    }

    /// Starts `again` from a process whose environment is `vars`, and gives what it was told.
    fn told(again: &Command, b: &Bench) -> String {
        let mut real = Command::new(again.get_program());
        real.args(again.get_args())
            .env_clear()
            .envs(b.vars.iter().cloned())
            .current_dir(again.get_current_dir().unwrap_or(&b.dir));
        for (key, value) in again.get_envs() {
            match value {
                Some(v) => real.env(key, v),
                None => real.env_remove(key),
            };
        }
        assert!(real.status().unwrap().success());
        std::fs::read_to_string(b.dir.join("told")).unwrap()
    }

    fn args() -> impl Iterator<Item = OsString> {
        ["Nexus", "--profile", "r1"].into_iter().map(OsString::from)
    }

    /// After "Install and restart" on Ubuntu 26.04 Nexus closed and never came back: the new
    /// AppImage got the old one's library folders. Started for real here, it gets what a start by
    /// hand gives it: nothing of this AppImage nor of the one before it, the operator's own values,
    /// the same arguments, and the folder Nexus was started in.
    #[test]
    fn the_new_appimage_gets_nothing_of_the_old_one() {
        let b = bench("starts");
        let again = start_by_hand(&b.exe, b.vars.clone(), args()).expect("an AppImage");
        let told = told(&again, &b);
        assert!(!told.contains(".mount_Nexus_"), "{told}");
        let lines: Vec<&str> = told.lines().collect();
        assert!(lines[0].ends_with("/where I keep it"), "{told}");
        assert_eq!(lines[1], "--profile r1");
        for kept in [
            "LD_LIBRARY_PATH=/opt/sdr/lib",
            "PATH=/usr/bin:/bin",
            "GTK_PATH=/usr/lib64/gtk-3.0",
            "GDK_BACKEND=x11",
            "NEXUS_DATA_DIR=/home/op/log",
        ] {
            assert!(lines.contains(&kept), "{kept}: {told}");
        }
        std::fs::remove_dir_all(&b.dir).unwrap();
    }

    /// A start by hand leaves `$OWD` naming its own folder; a restart an older Nexus made leaves it
    /// naming that one's mount, which is no folder to start in.
    #[test]
    fn a_folder_inside_an_old_mount_is_not_started_in() {
        let mut b = bench("owd");
        let old = b.dir.join(".mount_Nexus_AoEnep/usr");
        b.vars.retain(|(k, _)| k != "OWD");
        b.vars.push(("OWD".into(), old.into()));
        let again = start_by_hand(&b.exe, b.vars.clone(), args()).expect("an AppImage");
        assert_eq!(again.get_current_dir(), None);
        assert!(!told(&again, &b).contains("OWD="));
        std::fs::remove_dir_all(&b.dir).unwrap();
    }

    /// The .deb and the .rpm have no AppImage to start, and a Nexus installed that way keeps
    /// Tauri's restart also when another program's AppImage started it.
    #[test]
    fn an_installed_nexus_keeps_tauris_restart() {
        let b = bench("deb");
        let installed = Path::new("/usr/bin/Nexus");
        let plain = vars(&[("PATH", "/usr/bin".to_string())]);
        assert!(start_by_hand(installed, plain, args()).is_none());
        assert!(start_by_hand(installed, b.vars.clone(), args()).is_none());
        for missing in ["APPIMAGE", "APPDIR"] {
            let mut some = b.vars.clone();
            some.retain(|(k, _)| k != missing);
            assert!(start_by_hand(&b.exe, some, args()).is_none(), "{missing}");
        }
        std::fs::remove_dir_all(&b.dir).unwrap();
    }

    /// Every app Nexus runs follows its events here, last: after the quit that stops the radio and
    /// saves the log. The start itself is made in one place, and never before that.
    #[test]
    fn every_run_loop_ends_in_the_restart_after_its_quit() {
        for (name, src, quits) in [
            (
                "lib.rs",
                include_str!("lib.rs"),
                "quit_cleanup(app_handle);",
            ),
            (
                "client_mode.rs",
                include_str!("client_mode.rs"),
                "client.let_go()",
            ),
            (
                "log_folder.rs",
                include_str!("log_folder.rs"),
                "thread.join()",
            ),
        ] {
            let loops: Vec<_> = src.match_indices("\n    app.run(").collect();
            assert_eq!(loops.len(), 1, "{name}");
            let body = &src[loops[0].0..];
            let body = &body[..body.find("\n    });").expect("its end")];
            let follow = body.find("appimage_restart::follow(").expect(name);
            assert!(body.find(quits).expect(quits) < follow, "{name}");
            assert!(
                body[follow..].trim_end().ends_with("&event);")
                    && body[follow..].lines().count() == 1,
                "{name}: nothing after it"
            );
        }
    }
}
