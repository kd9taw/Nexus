//! A radio window's changes for the station's main `settings.json`, the BASE profile's: the file
//! the launch picker and every other radio window read.
//!
//! Each change is one setting ([`Part`]), copied under the Engine lock and handed to that file's
//! own thread ([`SettingsWriter::change`]). ⛔ Nothing here waits for the disk or for another
//! window: Stop TX, letting go of PTT and the TX watchdog need the Engine lock, and a window that
//! kept the file busy used to hold them up.
//!
//! The thread tries a busy file again for a while, so a change can land seconds after the press.
//! It therefore never replaces what another window has changed since: [`Part::apply`] compares the
//! file with what it held at the press, setting by setting.

use super::{conn_log, Settings, SettingsWriter};
use std::path::Path;
use tempo_app::settings::writer::Edited;
use tempo_app::settings::{RadioProfile, RoutingRule};

/// One change to the station's main settings file.
pub(super) enum Part {
    Simultaneous(bool),
    /// Which radios exist: this window's whole roster, and what was done to it.
    Radios(Vec<RadioProfile>, RosterChange),
    Name(u32, String),
    /// The radio's id and name, and whether it is enabled.
    Enabled(u32, String, bool),
    Rules(Vec<RoutingRule>),
    /// The default radio's id and name.
    DefaultRadio(Option<(u32, String)>),
}

/// What changed a window's list of radios, with the radio's name.
pub(super) enum RosterChange {
    Added(String),
    Removed(String),
    Restored,
}

/// Put `ours` in `now`, unless another window has changed it since the press found `seen` there.
fn put<T: Clone + PartialEq>(seen: Option<&T>, now: &mut T, ours: &T) -> Edited {
    if now == ours {
        return Edited::Nothing;
    }
    if seen.is_some_and(|seen| seen != now) {
        return Edited::NewerKept;
    }
    *now = ours.clone();
    Edited::Changed
}

impl Part {
    /// Make this change in `now`, the file as it stands. `seen` is the file as the press found it,
    /// `None` when it could not be read.
    pub(super) fn apply(&self, seen: Option<&Settings>, now: &mut Settings) -> Edited {
        let seen_radio = |id: u32| seen.and_then(|s| s.radios.iter().find(|r| r.id == id));
        match self {
            // Every Save in a radio window sends it. One that changed nothing here has nothing to
            // lose to another window that did.
            Part::Simultaneous(on) => {
                let was = seen.map(|s| s.simultaneous_radios);
                if was == Some(*on) {
                    return Edited::Nothing;
                }
                put(was.as_ref(), &mut now.simultaneous_radios, on)
            }
            Part::Radios(ours, _) => {
                let ours_has = |id: u32| ours.iter().any(|r| r.id == id);
                let before = now.radios.len();
                // A radio another window added since the press stays, and one it removed since is
                // not brought back.
                let added: Vec<_> = ours
                    .iter()
                    .filter(|r| !now.radios.iter().any(|b| b.id == r.id))
                    .filter(|r| seen_radio(r.id).is_none())
                    .cloned()
                    .collect();
                now.radios
                    .retain(|b| ours_has(b.id) || (seen.is_some() && seen_radio(b.id).is_none()));
                if added.is_empty() && now.radios.len() == before {
                    return Edited::Nothing;
                }
                now.radios.extend(added);
                now.ensure_radio_profiles();
                now.ensure_distinct_radio_ports();
                now.ensure_routing_targets();
                Edited::Changed
            }
            Part::Name(id, name) => match now.radios.iter_mut().find(|b| b.id == *id) {
                Some(b) => put(seen_radio(*id).map(|r| &r.name), &mut b.name, name),
                None => Edited::Nothing, // a radio the file does not have is left to `Radios`
            },
            Part::Enabled(id, _, enabled) => {
                // The main file's operating radio stays enabled, the rule
                // `Engine::set_radio_enabled` keeps in every window.
                let enabled = *enabled || *id == now.active_radio;
                match now.radios.iter_mut().find(|b| b.id == *id) {
                    Some(b) => put(
                        seen_radio(*id).map(|r| &r.enabled),
                        &mut b.enabled,
                        &enabled,
                    ),
                    None => Edited::Nothing,
                }
            }
            Part::Rules(rules) => {
                let done = put(
                    seen.map(|s| &s.routing_rules),
                    &mut now.routing_rules,
                    rules,
                );
                now.ensure_routing_targets();
                done
            }
            Part::DefaultRadio(radio) => {
                let id = radio.as_ref().map(|(id, _)| *id);
                let done = put(seen.map(|s| &s.default_radio), &mut now.default_radio, &id);
                now.ensure_routing_targets();
                done
            }
        }
    }

    /// The change in words, and how the operator sends it again. A press that leaves a setting as
    /// this window already shows it sends nothing, so the advice goes by way of another value.
    fn words(&self) -> (String, String) {
        match self {
            Part::Simultaneous(on) => (
                format!(
                    "the change of simultaneous radios to {}",
                    if *on { "on" } else { "off" }
                ),
                "To try again, save Settings once more.".into(),
            ),
            Part::Radios(_, RosterChange::Added(name)) => (
                format!("the new radio \"{name}\""),
                "Until it is, the radio picker does not list it. The whole list is saved again the \
                 next time you add or remove a radio in this window."
                    .into(),
            ),
            Part::Radios(_, RosterChange::Removed(name)) => (
                format!("the removal of the radio \"{name}\""),
                "Until it is, the radio picker still lists it, and it comes back in this window \
                 when the window next opens. The whole list is saved again the next time you add \
                 or remove a radio in this window."
                    .into(),
            ),
            Part::Radios(_, RosterChange::Restored) => (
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
    SettingsWriter::of(base).change(
        move |seen, now| part.apply(seen, now),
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
