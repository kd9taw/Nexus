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
//! ## Nothing is sent that was chosen for another log
//!
//! The logins are the computer's, and the profile's settings began as a copy of the main window's.
//! So everything that sends contacts on by itself is off at the first start on the logbook the
//! profile changed to ([`Choice::settled`]), and stays off until the operator turns it on in that
//! window; no login is read, moved or removed for it. A backup or a reset starts none of it either.
//! Remote and the shared station log serve the station's log under the station's keys: a window on
//! its own logbook starts neither, and says so ([`shares_nothing`]).
//!
//! What the operator sends by hand asks first, by the logbook's name, and is refused without that
//! yes ([`upload_by_hand`]). So does Sync QRZ, which copies a whole QRZ logbook in
//! ([`sync_by_hand`]). A login saved by hand sends nothing older without an answer either, while
//! that service's upload switch is off; with it on, the switch is the yes.
//!
//! Contacts come in only for the log they are meant for. One port has one listener, so a port on
//! which another logbook's window takes contacts from other programs is never this window's
//! ([`port_of_another_logbook`]), whichever starts first. While no window of the station listens
//! there, those contacts are logged nowhere, and this window says so ([`unlogged_port`]). A contact
//! not logged yet is kept with its log (`crate::contacts_waiting_dir`).
//!
//! ## A folder that is not there
//!
//! While the choice is on, [`note_of`] says so outside the profile's folder: with the folder gone,
//! or on a drive that is away, the launch stops instead of finding no choice.
//!
//! Nothing is copied or moved when the choice changes, and nothing is ever deleted: the log stays
//! where it is, and turning the choice on again opens it again.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tempo_app::settings::{writer::SettingsWriter, Settings};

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
/// Whose log a folder holds, in that folder. A name no other program writes: any file of this name
/// stops the station's windows.
const MARK: &str = "nexus-own-logbook.json";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Choice {
    on: bool,
    /// A log has been opened in [`FOLDER`]: one that is not there any more is missing, not new.
    #[serde(default)]
    kept: bool,
    /// The first start on the logbook chosen has switched off what sends contacts on by itself.
    /// Until it has, and in a choice that does not say, the next start does.
    #[serde(default)]
    settled: bool,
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
                settled: false,
            }))
        }
        Err(e) => Err(said(e.to_string())),
    }
}

/// The note beside `profile`'s folder that it keeps its own logbook. For a start that finds no
/// choice, and for whoever looks at the folders: it is words.
fn note_of(root: &Path, profile: &str) -> PathBuf {
    root.join(format!(
        "{}.own-logbook.txt",
        profile_dir_name(Some(profile))
    ))
}

/// Keep the note, or, with `on` false, take it away.
fn note(root: &Path, profile: &str, on: bool) -> std::io::Result<()> {
    let file = note_of(root, profile);
    if !on {
        return match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    let words = format!(
        "The Nexus profile {profile} keeps its own logbook, in {}.\nWhile this file is here, that \
         profile does not start when its folder is missing.\n",
        root.join(profile_dir_name(Some(profile)))
            .join(FOLDER)
            .display()
    );
    if std::fs::read_to_string(&file).is_ok_and(|now| now == words) {
        return Ok(());
    }
    std::fs::write(file, words)
}

/// Why `profile` must stop although it has no choice: it keeps its own logbook, and its folder is
/// not there.
fn away(root: &Path, profile: &str) -> Option<String> {
    let note = note_of(root, profile);
    is_there(&note).then(|| {
        format!(
            "The profile {profile} keeps its own logbook, and its folder {} is not there, or is \
             not the one it was. Connect the drive it is on, or put it back from a backup. To \
             start this profile on the station's logbook instead, remove {}.",
            root.join(profile_dir_name(Some(profile))).display(),
            note.display()
        )
    })
}

/// [`away`], for this launch, before anything makes the profile's folder.
pub(crate) fn folder_is_away() -> bool {
    let root = config_base();
    hand_named(active_profile()).is_some_and(|name| {
        let dir = root.join(profile_dir_name(Some(name)));
        matches!(read_choice(&dir), Ok(None)) && away(&root, name).is_some()
    })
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
            Ok(Some(_)) => {}
            Ok(None) => {
                if let Some(why) = away(root, name) {
                    return own(Some(why));
                }
            }
            Err(why) => return own(Some(why)),
        }
    }
    let by_variable = variable.is_some();
    let folder = station_folder(root, variable);
    // Nexus is not running, so there are no Settings to choose another folder in.
    let stop = whose_logbook(&folder).map(|held| {
        let pointer = root
            .join(profile_dir_name(None))
            .join(crate::DATA_DIR_POINTER);
        let way_out = if by_variable {
            "Start Nexus without NEXUS_DATA_DIR, or with another folder in it.".to_string()
        } else if is_there(&pointer) {
            format!(
                "To go back to the usual folder, remove {} and start again.",
                pointer.display()
            )
        } else {
            format!(
                "If this is the station's logbook, remove {} and start again.",
                folder.join(MARK).display()
            )
        };
        format!("{held} {way_out}")
    });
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
    whose_logbook(folder).map(|held| format!("{held} Choose another folder."))
}

/// Whose own logbook `folder` holds, in words, if it is one.
fn whose_logbook(folder: &Path) -> Option<String> {
    owner(folder).map(|name| {
        let whose = match name.is_empty() {
            true => "another profile".to_string(),
            false => format!("the profile {name}"),
        };
        format!(
            "{} holds the logbook of {whose}, and only that profile opens it.",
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
    // Looked at again: a drive may have gone since the launch chose this folder.
    let root = folder.parent().and_then(Path::parent);
    if let Some(why) = root.and_then(|root| resolve(root, Some(profile), None).stop) {
        return Err(why);
    }
    std::fs::create_dir_all(folder).map_err(said)?;
    if owner(folder).is_none() {
        let mark = Mark {
            profile: profile.clone(),
        };
        keep(&folder.join(MARK), &mark).map_err(said)?;
    }
    // Kept at the choice too: a profile brought from another computer has none here yet.
    if let Some(root) = root {
        note(root, profile, true).map_err(said)?;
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
    let was = read_choice(&dir)?.unwrap_or_default();
    let choice = Choice {
        on,
        settled: was.settled && on == was.on,
        ..was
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
        .and_then(|()| note(root, name, on))
        .map_err(|e| format!("Could not keep the choice in {}: {e}", dir.display()))
}

/// At launch, before anything reads the `settings`: on the first start since `profile`'s logbook
/// changed, or with `seeded` settings (just copied from the main window's) on its own logbook,
/// switch off what sends contacts on by itself, and `save` it. What cannot be saved is off for this
/// start all the same, and again at the next.
fn settle(
    root: &Path,
    profile: Option<&str>,
    seeded: bool,
    settings: &mut Settings,
    save: impl FnOnce(&Settings) -> std::io::Result<()>,
) -> Result<bool, String> {
    if hand_named(profile).is_none() {
        return Ok(false);
    }
    let dir = root.join(profile_dir_name(profile));
    // A choice that cannot be read may have changed: nothing is sent on this start either.
    let choice = read_choice(&dir).inspect_err(|_| settings.send_nothing_by_itself())?;
    let Some(choice) = choice.filter(|c| c.on || c.kept) else {
        return Ok(false);
    };
    if choice.settled && !(seeded && choice.on) {
        return Ok(false);
    }
    settings.send_nothing_by_itself();
    let said = |e: std::io::Error| e.to_string();
    save(settings).map_err(said)?;
    keep(
        &dir.join(CHOICE),
        &Choice {
            settled: true,
            ..choice
        },
    )
    .map_err(said)?;
    Ok(true)
}

/// [`settle`], for this launch.
pub(crate) fn settle_the_launch(settings: &mut Settings, seeded: bool) {
    // On the file as read, under the writer's cross-process lock: another window may be writing it.
    let told = settle(&config_base(), active_profile(), seeded, settings, |_| {
        SettingsWriter::of(&crate::settings_path()).rewrite(|s| {
            s.send_nothing_by_itself();
            true
        })
    });
    match told {
        Ok(false) => {}
        Ok(true) => tempo_core::applog::info(
            "uploads",
            "this profile's logbook changed: nothing is sent on by itself until it is turned on here",
        ),
        Err(e) => tempo_core::applog::warn(
            "uploads",
            &format!("uploads are off for this start only, and that could not be kept: {e}"),
        ),
    }
}

/// Settings from a backup, or the factory's, in a window on its own logbook: they start nothing
/// that sends contacts on by itself and is off here.
pub(crate) fn hold_back(settings: &mut Settings, here: &Settings) {
    if crate::log_in_use().own.is_some() {
        settings.send_no_more_than(here);
    }
}

/// Why this window shares nothing as the station, by the name its screen has words for: it works on
/// its profile's own logbook. `Ok` in every other window.
pub(crate) fn shares_nothing() -> Result<(), &'static str> {
    match crate::log_in_use().own {
        Some(_) => Err("ownLogbook"),
        None => Ok(()),
    }
}

/// The settings of the window in `dir`, as they are: never through [`Settings::load`], which may
/// write.
fn said_in(dir: &Path) -> serde_json::Value {
    let text = std::fs::read(dir.join("settings.json")).unwrap_or_default();
    serde_json::from_slice(&text).unwrap_or_default()
}

/// The port of **Accept contacts other programs log**, while that switch is on. Port 0 is off, as it
/// is to the listener (`tempo_app::log_intake::wanted`).
fn contact_port(said: &serde_json::Value) -> Option<u16> {
    let port = said["freedvLogPort"].as_u64().map(u16::try_from);
    (said["freedvLog"].as_bool() != Some(false))
        .then_some(match port {
            Some(Ok(port)) => port,
            _ => tempo_app::freedv::DEFAULT_LOG_PORT,
        })
        .filter(|port| *port != 0)
}

/// The ports on which the window in `dir` takes contacts from other programs, as its settings say.
fn contact_ports(dir: &Path) -> Vec<u16> {
    let said = said_in(dir);
    let mut ports = Vec::from_iter(contact_port(&said));
    if said["source"] == "companion" {
        let at = said["companionAddr"].as_str().unwrap_or("127.0.0.1:2237");
        ports.extend(port_in(at));
    }
    ports
}

fn port_in(address: &str) -> Option<u16> {
    address.rsplit(':').next()?.trim().parse().ok()
}

/// Whether a window on another logbook than `profile`'s own takes contacts on `port`: the main
/// window, a radio window, or another named profile. By their settings, not by who is open now.
fn taken_for_another(root: &Path, profile: &str, port: u16) -> bool {
    let mine = profile_dir_name(Some(profile));
    let main = profile_dir_name(None);
    let others = std::fs::read_dir(root).into_iter().flatten().flatten();
    contact_ports(&root.join(&main)).contains(&port)
        || others.map(|e| e.path()).any(|dir| {
            let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            name.starts_with(&format!("{main}-"))
                && !name.eq_ignore_ascii_case(&mine)
                && dir.join("settings.json").is_file()
                && contact_ports(&dir).contains(&port)
        })
}

/// Why this window may not take the contacts other programs send to `port`: it keeps its own
/// logbook, and they are meant for another. `None` in every other window.
pub(crate) fn port_of_another_logbook(port: u16) -> Option<String> {
    let own = crate::log_in_use().own?;
    taken_for_another(&config_base(), &own, port).then(|| {
        format!(
            "Port {port} brings contacts from other programs to the station's logbook or another \
             profile's, and this window keeps its own. Pick another port here, and the same one \
             in the other program"
        )
    })
}

/// Whether this window may follow another program's decodes: it would log that program's contacts.
pub(crate) fn may_follow(settings: &Settings) -> Result<(), String> {
    match port_in(&settings.companion_addr).and_then(port_of_another_logbook) {
        Some(why) => Err(why),
        None => Ok(()),
    }
}

/// An upload pressed by hand. On a profile's own logbook it goes only on the operator's yes to a
/// question that named that logbook (`features/ownLogbook.ts`), which `yes` brings back, so that a
/// button that forgot to ask sends nothing. `Ok` in every other window.
pub(crate) fn upload_by_hand(yes: Option<&str>) -> Result<(), String> {
    match crate::log_in_use().own {
        Some(own) if yes != Some(own.as_str()) => Err(format!(
            "Nothing was uploaded: this window works on the logbook of {own}, and the question \
             about sending from it was not answered"
        )),
        _ => Ok(()),
    }
}

/// Sync QRZ pressed by hand: it adds every contact of a QRZ logbook to the log that is open. On a
/// profile's own logbook it goes only on the yes that named it, as an upload does
/// ([`upload_by_hand`]), so without one QRZ is asked for nothing. `Ok` in every other window.
pub(crate) fn sync_by_hand(yes: Option<&str>) -> Result<(), String> {
    match crate::log_in_use().own {
        Some(own) if yes != Some(own.as_str()) => Err(format!(
            "Nothing was copied from QRZ: this window works on the logbook of {own}, and the \
             question about copying into it was not answered"
        )),
        _ => Ok(()),
    }
}

/// The port of the station's logbook whose contacts nobody takes now, for the warning in `profile`'s
/// window on its own logbook: no Nexus window listens there, and this one takes none on a port of its
/// own. `None`: nothing to warn of.
fn unlogged_port(root: &Path, profile: &str) -> Option<u16> {
    let main = root.join(profile_dir_name(None));
    let port = contact_port(&said_in(&main))?;
    let takes_its_own = contact_ports(&root.join(profile_dir_name(Some(profile))))
        .into_iter()
        .any(|own| !taken_for_another(root, profile, own));
    let nobody = !takes_its_own && !tempo_app::freedv::port_held_by_a_window(&main, port);
    nobody.then_some(port)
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
    /// A contact this profile made on the logbook that is not open, and not logged yet: its file.
    waiting: Option<String>,
    /// The port that brings contacts from other programs to the station's logbook, if one does.
    station_port: Option<u16>,
    /// That port, while its contacts are logged nowhere ([`unlogged_port`]).
    unlogged_port: Option<u16>,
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
    let open = crate::log_in_use().own.is_some();
    Ok(Some(OwnLogbook {
        profile: profile.to_string(),
        open,
        // A choice that cannot be read now never hides which logbook is open.
        next: read_choice(&dir).map_or(open, |c| c.is_some_and(|c| c.on)),
        folder: dir.join(FOLDER).display().to_string(),
        station_folder: station_folder(&root, None).display().to_string(),
        waiting: waiting_elsewhere(&dir, open),
        station_port: contact_ports(&root.join(profile_dir_name(None)))
            .first()
            .copied(),
        unlogged_port: open.then(|| unlogged_port(&root, profile)).flatten(),
    }))
}

/// A contact not logged yet on the logbook that is not open, in the profile's folder `dir`.
fn waiting_elsewhere(dir: &Path, open: bool) -> Option<String> {
    let there = if open { dir.into() } else { dir.join(FOLDER) };
    let file = there.join("pending_qso.json");
    is_there(&file).then(|| file.display().to_string())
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
///
/// ⛔ By any choice ever made, not by the one that is on now: the open window may still work on the
/// logbook from before, and a second one would open the other and share its unfinished contacts.
pub(crate) fn one_program() -> bool {
    let Some(name) = active_profile() else {
        return true;
    };
    let dir = config_base().join(profile_dir_name(Some(name)));
    hand_named(Some(name)).is_some() && !matches!(read_choice(&dir), Ok(None))
}

/// Whether this window answers a second start of its profile. Every one that could be asked: a
/// hand-named profile on the station's logbook may have been given its own for the next start.
pub(crate) fn answers_a_second_start() -> bool {
    active_profile().is_none() || hand_named(active_profile()).is_some()
}
