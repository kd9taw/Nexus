//! A profile with its own logbook (#738): a special event, a club call, kept apart from the
//! station's log.
//!
//! ## Who has the choice
//!
//! Only a profile the operator named by hand (`--profile EVENT-2026`). The station is the main
//! window and its radio windows (`r<id>`); they share one log, and nothing here changes which one:
//! they never read a choice, not even one planted in their folder.
//!
//! ## Where things are
//!
//! The choice is [`CHOICE`], in the profile's own folder and not in `settings.json`: a settings file
//! that is restored or reset must never change which log opens. The log is always in [`FOLDER`]
//! beside it, so it cannot be pointed at another log, and no two profiles share it.
//! [`MARK`] in that folder names the profile. Any other Nexus that finds its data folder marked
//! does not start on it, however it got there.
//!
//! ## Never the station's log by accident
//!
//! Read once at launch, like the station's folder; a change applies at the next start. While a
//! profile keeps its own logbook, whatever stops that logbook from opening stops the launch, with
//! the reason: the station's log is never opened in its place, and a log that was there and is gone
//! is never replaced by an empty one ([`Choice::kept`]).
//!
//! Nothing is copied or moved when the choice changes, and nothing is ever deleted: the log stays
//! where it is, and turning the choice on again opens it again.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{
    active_profile, config_base, profile_dir_name, radio_of_profile, read_data_dir_pointer_in,
    LOG_FILE_NAME,
};

#[cfg(test)]
mod tests;

/// The profile's choice, in its own folder.
const CHOICE: &str = "own-logbook.json";
/// Where the profile's own log is kept, in its own folder.
const FOLDER: &str = "logbook";
/// Whose log a folder holds, in that folder.
const MARK: &str = "owner.json";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Choice {
    on: bool,
    /// A log has been opened in [`FOLDER`]: one that is not there any more is missing, not new.
    #[serde(default)]
    kept: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct Mark {
    profile: String,
}

/// Which log this Nexus works on, decided once at launch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LogInUse {
    pub(crate) folder: PathBuf,
    /// The profile whose own logbook it is; `None` for the station's.
    pub(crate) own: Option<String>,
    /// Why this launch must stop before it opens anything.
    pub(crate) stop: Option<String>,
}

/// The profile, when it is one the operator named: not the main one, and not a radio window.
fn hand_named(profile: Option<&str>) -> Option<&str> {
    profile.filter(|p| radio_of_profile(p).is_none())
}

/// The folder of the station's log: the one `NEXUS_DATA_DIR` names, the one chosen in Settings, or
/// the default profile's.
fn station_folder(root: &Path, variable: Option<PathBuf>) -> PathBuf {
    let base = root.join(profile_dir_name(None));
    variable
        .or_else(|| read_data_dir_pointer_in(&base))
        .unwrap_or(base)
}

/// `profile`'s choice. `None`: it has made none.
fn read_choice(dir: &Path) -> Result<Option<Choice>, String> {
    let file = dir.join(CHOICE);
    let said = |e: String| {
        format!(
            "The choice of logbook for this profile cannot be read ({}: {e}). To start again, \
             remove that file: the profile then opens its own logbook if it has one, and the \
             station's logbook if it has none.",
            file.display()
        )
    };
    match std::fs::read(&file) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| said(e.to_string())),
        // No choice beside a logbook of its own is a choice lost, and the logbook says what it was.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Ok(is_there(&dir.join(FOLDER).join(MARK)).then_some(Choice {
                on: true,
                kept: true,
            }))
        }
        Err(e) => Err(said(e.to_string())),
    }
}

/// Whether `file` is known to be there. One that cannot be looked at is not.
fn is_there(file: &Path) -> bool {
    file.try_exists().unwrap_or(false)
}

/// Whose log is in `folder`: `None` when it is nobody's own, an empty name when the mark is there
/// and cannot be read.
fn owner(folder: &Path) -> Option<String> {
    let mark = folder.join(MARK);
    match std::fs::read(&mark) {
        Ok(bytes) => Some(
            serde_json::from_slice::<Mark>(&bytes)
                .map(|m| m.profile)
                .unwrap_or_default(),
        ),
        Err(_) => is_there(&mark).then(String::new),
    }
}

/// Is there a log in `folder`? An empty file is none.
fn has_log(folder: &Path) -> Result<bool, String> {
    let log = folder.join(LOG_FILE_NAME);
    for file in [tempo_core::logbook::migrate::database_path(&log), log] {
        match std::fs::metadata(&file) {
            Ok(m) if m.len() > 0 => return Ok(true),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("{} cannot be looked at: {e}", file.display())),
        }
    }
    Ok(false)
}

/// Why `profile`'s own logbook cannot be opened, looking only.
fn refusal(root: &Path, profile: &str, choice: Choice) -> Option<String> {
    let dir = root.join(profile_dir_name(Some(profile)));
    let folder = dir.join(FOLDER);
    let log = match has_log(&folder) {
        Ok(log) => log,
        Err(why) => return Some(why),
    };
    match owner(&folder) {
        // A folder's name does not tell upper from lower case everywhere.
        Some(name) if name.eq_ignore_ascii_case(profile) => {}
        Some(name) => {
            let whose = match name.is_empty() {
                true => format!("{} cannot be read", folder.join(MARK).display()),
                false => format!(
                    "{} holds the logbook of the profile {name}",
                    folder.display()
                ),
            };
            return Some(format!(
                "{whose}. If this logbook belongs to the profile {profile}, remove {} and start \
                 again.",
                folder.join(MARK).display()
            ));
        }
        None if same(&folder, &station_folder(root, None)) => {
            return Some(format!(
                "{} is the folder of the station's logbook.",
                folder.display()
            ));
        }
        None if log && !choice.kept => {
            return Some(format!(
                "{} already holds a logbook that this profile did not make. Move it somewhere \
                 else first.",
                folder.display()
            ));
        }
        None => {}
    }
    (choice.kept && !log).then(|| {
        format!(
            "The logbook of the profile {profile} is not in {}. Put it back there, from a backup \
             if you have one. To begin a new, empty one instead, write {{\"on\":true}} as the \
             only text in {}.",
            folder.display(),
            dir.join(CHOICE).display()
        )
    })
}

/// Are these one folder?
fn same(a: &Path, b: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.to_path_buf());
    real(a) == real(b)
}

/// The log a Nexus started with `profile` works on. `root` holds every profile's folder;
/// `variable` is `NEXUS_DATA_DIR`. Looks only, and makes nothing.
///
/// ⛔ While the profile keeps its own logbook, `folder` is its own also when the launch must stop:
/// nothing that asks for the folder is ever told the station's.
pub(crate) fn resolve(root: &Path, profile: Option<&str>, variable: Option<PathBuf>) -> LogInUse {
    if let Some(name) = hand_named(profile) {
        let dir = root.join(profile_dir_name(profile));
        let own = |stop| LogInUse {
            folder: dir.join(FOLDER),
            own: Some(name.to_string()),
            stop,
        };
        match read_choice(&dir) {
            Ok(Some(choice)) if choice.on && variable.is_some() => {
                return own(Some(BOTH.to_string()))
            }
            Ok(Some(choice)) if choice.on => return own(refusal(root, name, choice)),
            Ok(_) => {}
            Err(why) => return own(Some(why)),
        }
    }
    let folder = station_folder(root, variable);
    let stop = not_ours(&folder);
    LogInUse {
        folder,
        own: None,
        stop,
    }
}

/// `NEXUS_DATA_DIR` and an own logbook at once.
const BOTH: &str = "This profile keeps its own logbook, and NEXUS_DATA_DIR names another folder \
                    for this start. Start it without NEXUS_DATA_DIR.";

/// Why the station's log may not be kept in `folder`: it is a profile's own logbook.
pub(crate) fn not_ours(folder: &Path) -> Option<String> {
    owner(folder).map(|name| {
        let whose = match name.is_empty() {
            true => "another profile".to_string(),
            false => format!("the profile {name}"),
        };
        format!(
            "{} holds the logbook of {whose}, and only that profile opens it. Choose another \
             folder.",
            folder.display()
        )
    })
}

/// Make the own logbook's folder ready for the log to be opened in: the folder, its owner's mark,
/// and proof that it can be written. Nothing for the station's log.
pub(crate) fn prepare(log: &LogInUse) -> Result<(), String> {
    let Some(profile) = &log.own else {
        return Ok(());
    };
    let folder = &log.folder;
    let said = |e: std::io::Error| {
        format!(
            "The logbook of the profile {profile} cannot be kept in {}: {e}",
            folder.display()
        )
    };
    std::fs::create_dir_all(folder).map_err(said)?;
    if owner(folder).is_none() {
        let mark = Mark {
            profile: profile.clone(),
        };
        keep(&folder.join(MARK), &mark).map_err(said)?;
    }
    let probe = folder.join(".nexus-write-probe");
    std::fs::write(&probe, b"nexus").map_err(said)?;
    std::fs::remove_file(&probe).map_err(said)?;
    tempo_core::applog::info(
        "startup",
        &format!(
            "the profile {profile} keeps its own logbook: {}",
            folder.display()
        ),
    );
    Ok(())
}

/// The own logbook is open: from now on it is there, and one that is not is missing. Before the
/// first contact can be logged. Nothing for the station's log.
pub(crate) fn log_opened(log: &LogInUse) -> Result<(), String> {
    let Some(profile) = &log.own else {
        return Ok(());
    };
    let said = |e: std::io::Error| {
        format!(
            "The logbook of the profile {profile} cannot be kept in {}: {e}",
            log.folder.display()
        )
    };
    // A session that keeps its log in log.adi alone writes that with its first contact.
    if !has_log(&log.folder)? {
        std::fs::write(
            log.folder.join(LOG_FILE_NAME),
            tempo_core::logbook::adif_header(),
        )
        .map_err(said)?;
    }
    let Some(dir) = log.folder.parent() else {
        return Ok(());
    };
    match read_choice(dir)? {
        Some(choice) if !choice.kept => keep(
            &dir.join(CHOICE),
            &Choice {
                kept: true,
                ..choice
            },
        )
        .map_err(said),
        _ => Ok(()),
    }
}

/// Write `value` to `path`, whole or not at all, and on the disk before it is there by that name.
fn keep(path: &Path, value: &impl Serialize) -> std::io::Result<()> {
    use std::io::Write as _;
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut file = std::fs::File::create(&tmp)?;
    file.write_all(&serde_json::to_vec(value)?)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)
}

/// Choose which logbook `profile` opens from its next start on. Touches only the choice.
fn choose(
    root: &Path,
    profile: Option<&str>,
    variable: Option<PathBuf>,
    on: bool,
) -> Result<(), String> {
    let name = hand_named(profile).ok_or(
        "Only a profile you named yourself can keep its own logbook. The main window and the \
         radio windows share the station's.",
    )?;
    let dir = root.join(profile_dir_name(profile));
    let choice = Choice {
        on,
        ..read_choice(&dir)?.unwrap_or_default()
    };
    if on {
        if variable.is_some() {
            return Err(
                "NEXUS_DATA_DIR is set for this launch. Start this profile without it to give it \
                 its own logbook."
                    .into(),
            );
        }
        if let Some(why) = refusal(root, name, choice) {
            return Err(why);
        }
    }
    std::fs::create_dir_all(&dir)
        .and_then(|()| keep(&dir.join(CHOICE), &choice))
        .map_err(|e| format!("Could not keep the choice in {}: {e}", dir.display()))
}

/// The choice as Settings shows it, in a window whose profile has it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OwnLogbook {
    profile: String,
    /// This window works on the profile's own logbook now.
    open: bool,
    /// What the next start opens.
    next: bool,
    /// Where the profile's own logbook is, or will be.
    folder: String,
    /// Where the station's logbook is.
    station_folder: String,
}

/// The choice, for Settings, the top bar and the Logbook. `null` in the main window and the radio
/// windows, which have none.
#[tauri::command(async)]
pub(crate) fn get_own_logbook() -> Result<Option<OwnLogbook>, String> {
    let Some(profile) = hand_named(active_profile()) else {
        return Ok(None);
    };
    let root = config_base();
    let dir = root.join(profile_dir_name(Some(profile)));
    Ok(Some(OwnLogbook {
        profile: profile.to_string(),
        open: crate::log_in_use().own.is_some(),
        next: read_choice(&dir)?.is_some_and(|c| c.on),
        folder: dir.join(FOLDER).display().to_string(),
        station_folder: station_folder(&root, None).display().to_string(),
    }))
}

/// Give this window's profile its own logbook, or the station's, from its next start on.
///
/// Refused while a contact waits to be logged: it was made on the log that is open, and the next
/// start would offer it to the other one.
#[tauri::command(async)]
pub(crate) fn set_own_logbook(on: bool) -> Result<Option<OwnLogbook>, String> {
    if crate::pending_qso_path().exists() {
        return Err(
            "A contact is waiting to be logged. Log it or discard it first, so that it goes into \
             the logbook it was made for."
                .into(),
        );
    }
    choose(
        &config_base(),
        active_profile(),
        crate::data_dir_variable(),
        on,
    )?;
    get_own_logbook()
}

/// Whether a second start of this window's profile brings the open one forward and opens nothing:
/// the main profile, and one that keeps its own logbook, which two programs would write at once.
pub(crate) fn one_program() -> bool {
    active_profile().is_none() || crate::log_in_use().own.is_some()
}

/// Whether this window answers a second start of its profile. Every one that could be asked: a
/// hand-named profile on the station's logbook may have been given its own for the next start.
pub(crate) fn answers_a_second_start() -> bool {
    active_profile().is_none() || hand_named(active_profile()).is_some()
}
