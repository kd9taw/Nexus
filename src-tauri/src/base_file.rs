//! A radio window's changes for the station's main `settings.json`, the BASE profile's: the file
//! the launch picker and every other radio window read.
//!
//! Each change is one setting ([`Part`]), copied under the Engine lock and handed to that file's
//! own thread ([`SettingsWriter::change`]). ⛔ Nothing here waits for the disk or for another
//! window: Stop TX, letting go of PTT and the TX watchdog need the Engine lock, and a window that
//! kept the file busy used to hold them up.
//!
//! The thread tries a busy file again for a while, so a change can land seconds after the press.
//! It therefore never replaces what another window has changed since: [`Press::decides`] says for
//! each setting whether this press is still the newest one.

use super::{conn_log, Settings, SettingsWriter};
use std::path::Path;
use tempo_app::settings::writer::Press;
use tempo_app::settings::{RadioProfile, RoutingRule};

/// One change to the station's main settings file.
pub(super) enum Part {
    Simultaneous(bool),
    /// ⛔ A radio added or removed goes alone, never with this window's list: the list can be older
    /// than what other windows have added and removed since this one opened.
    Added(Box<RadioProfile>),
    /// Its id and name.
    Removed(u32, String),
    /// The radios of a restored backup, in place of the list.
    Restored(Vec<RadioProfile>),
    Name(u32, String),
    /// The radio's id and name, and whether it is enabled.
    Enabled(u32, String, bool),
    Rules(Vec<RoutingRule>),
    /// The default radio's id and name.
    DefaultRadio(Option<(u32, String)>),
}

fn radio(s: &Settings, id: u32) -> Option<&RadioProfile> {
    s.radios.iter().find(|r| r.id == id)
}

/// Put `ours` in `now`, if this press still decides `setting`, which `of` reads from a file.
fn put<T: PartialEq>(
    press: &mut Press,
    setting: &str,
    now: &mut T,
    ours: T,
    of: impl Fn(&Settings) -> Option<&T>,
) {
    if press.decides(setting, *now == ours, |then, now| of(then) != of(now)) {
        *now = ours;
    }
}

/// The whole list of radios, as a restored backup replaces it: its note says when.
const LIST: &str = "radio list";

/// Have radio `id` in the list as `wanted`, or not in it, if this press still decides that: no
/// newer press of that radio, and no backup restored since. `folders` holds the config folders.
fn list(
    press: &mut Press,
    now: &mut Settings,
    id: u32,
    wanted: Option<&RadioProfile>,
    folders: &Path,
) {
    let as_wanted = radio(now, id).is_some() == wanted.is_some();
    if press.outdone(LIST, as_wanted) {
        return;
    }
    // ⛔ TX: never the last one. An empty list is filled with a radio 0 made up from the flat
    // fields: under the number, and so in the window, of a radio with another port and PTT way.
    if wanted.is_none() && !as_wanted && now.radios.len() == 1 {
        press.refuse("the last radio there has to stay; add another radio first");
        return;
    }
    if press.decides(&format!("radio {id}"), as_wanted, |then, now| {
        radio(then, id).is_some() != radio(now, id).is_some()
    }) {
        if wanted.is_none() {
            // A restored backup can take out a radio the window that restored it never knew.
            if let Err(e) = super::keep_radio_number_taken(folders, id) {
                return press.fail(e);
            }
        }
        now.radios.retain(|r| r.id != id);
        now.radios.extend(wanted.cloned());
        now.ensure_radio_profiles();
        now.ensure_distinct_radio_ports();
        now.ensure_routing_targets();
        // ⛔ TX: the file's operating radio can be another one now. Its port, PTT way and rig model
        // are its own: a save copies the flat fields into it, and they are still the gone radio's.
        now.sync_flat_from_active();
    }
}

impl Part {
    /// Make this change in `now`, the file as it stands with the changes before this one.
    pub(super) fn apply(&self, press: &mut Press, now: &mut Settings, folders: &Path) {
        match self {
            Part::Simultaneous(on) => put(
                press,
                "simultaneous radios",
                &mut now.simultaneous_radios,
                *on,
                |s| Some(&s.simultaneous_radios),
            ),
            Part::Added(new) => list(press, now, new.id, Some(new), folders),
            Part::Removed(id, _) => list(press, now, *id, None, folders),
            Part::Restored(ours) => {
                // Only its note.
                press.decides(LIST, true, |_, _| false);
                // The backup's radios first: a list is never left empty on the way.
                for r in ours {
                    list(press, now, r.id, Some(r), folders);
                }
                let others: Vec<u32> = now.radios.iter().map(|r| r.id).collect();
                for id in others {
                    if !ours.iter().any(|r| r.id == id) {
                        list(press, now, id, None, folders);
                    }
                }
            }
            // A radio the file does not have has no name and no switch there.
            Part::Name(id, name) => {
                if let Some(b) = now.radios.iter_mut().find(|b| b.id == *id) {
                    let setting = format!("name {id}");
                    put(press, &setting, &mut b.name, name.clone(), |s| {
                        radio(s, *id).map(|r| &r.name)
                    });
                }
            }
            Part::Enabled(id, _, enabled) => {
                // The main file's operating radio stays enabled, the rule
                // `Engine::set_radio_enabled` keeps in every window.
                let enabled = *enabled || *id == now.active_radio;
                if let Some(b) = now.radios.iter_mut().find(|b| b.id == *id) {
                    let setting = format!("enabled {id}");
                    put(press, &setting, &mut b.enabled, enabled, |s| {
                        radio(s, *id).map(|r| &r.enabled)
                    });
                }
            }
            // For these two: what a removed radio took with it is no change of theirs.
            Part::Rules(rules) => {
                let as_wanted = now.routing_rules == *rules;
                if press.decides("routing rules", as_wanted, |then, now| {
                    let left = then.routing_rules.iter();
                    let left = left.filter(|r| radio(now, r.radio).is_some());
                    !left.eq(&now.routing_rules)
                }) {
                    now.routing_rules = rules.clone();
                    now.ensure_routing_targets();
                }
            }
            Part::DefaultRadio(ours) => {
                let id = ours.as_ref().map(|(id, _)| *id);
                let as_wanted = now.default_radio == id;
                if press.decides("default radio", as_wanted, |then, now| {
                    let left = then.default_radio.filter(|id| radio(now, *id).is_some());
                    left != now.default_radio
                }) {
                    now.default_radio = id;
                    now.ensure_routing_targets();
                }
            }
        }
    }

    /// The change in words, and how the operator sends it again. A press that leaves a setting as
    /// this window already shows it sends nothing, so the advice goes by way of another value.
    fn words(&self) -> (String, String) {
        match self {
            Part::Simultaneous(on) => {
                let (to, back) = if *on { ("on", "off") } else { ("off", "on") };
                (
                    format!("the change of simultaneous radios to {to}"),
                    format!("To try again, switch them {back} and save, then switch them {to} and save."),
                )
            }
            Part::Added(new) => (
                format!("the new radio \"{}\"", new.name),
                "Until it is, the radio picker does not list it. To try again, remove it and add a \
                 radio once more."
                    .into(),
            ),
            Part::Removed(_, name) => (
                format!("the removal of the radio \"{name}\""),
                "Until it is, the radio picker still lists it, and it comes back in this window \
                 when the window next opens. To try again, remove it again then."
                    .into(),
            ),
            Part::Restored(_) => (
                "the backup's list of radios".into(),
                "To try again, restore the backup once more.".into(),
            ),
            Part::Name(_, name) => (
                format!("the radio name \"{name}\""),
                "To try again, give the radio another name, then this one.".into(),
            ),
            Part::Enabled(_, name, true) => (
                format!("enabling the radio \"{name}\""),
                "To try again, disable it, then enable it.".into(),
            ),
            Part::Enabled(_, name, false) => (
                format!("disabling the radio \"{name}\""),
                "To try again, enable it, then disable it.".into(),
            ),
            Part::Rules(_) => (
                "the change to the routing rules".into(),
                "To try again, change a rule, then change it back.".into(),
            ),
            Part::DefaultRadio(radio) => (
                match radio {
                    Some((_, name)) => format!("the default radio \"{name}\""),
                    None => "the default radio (stay on the current radio)".into(),
                },
                "To try again, choose another one, then this one.".into(),
            ),
        }
    }
}

/// Hand `part` to the main settings file at `base` and return at once. ⛔ Call it holding the
/// Engine lock, with values taken under that same hold: that is what keeps the changes in order.
///
/// A change that could not be made is said on screen, in Settings' Connections log, and in the
/// diagnostic log for a problem report: it holds in this window, but the launch picker and the
/// other radio windows do not have it, and a window takes some of it back from the main file when
/// it next opens.
pub(super) fn send(base: &Path, part: Part) {
    let (what, again) = part.words();
    let folders = super::config_base();
    SettingsWriter::of(base).change(
        move |press, now| part.apply(press, now, &folders),
        move |e| {
            let line = format!(
                "{what} could not be saved for the radio picker and the other radio windows: {e}. \
                 {again}"
            );
            tempo_core::applog::warn("settings", &line);
            conn_log("Settings", "error", line);
        },
    );
}
