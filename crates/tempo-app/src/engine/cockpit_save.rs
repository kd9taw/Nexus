//! What a cockpit saves on its own: the ESM switches, CW speed match and the CW, RTTY and PSK key
//! editors. One or two fields, in use at once, and written by `settings.json`'s own thread.
//!
//! NEVER a form save: `apply_settings` clears the transmit queues and advances `tx_gate_gen`, and
//! these are pressed in the middle of a contest. The change is made on a copy of the live settings,
//! which must round-trip EXACTLY, so a value serde would coerce, clamp or default is refused and
//! nothing else can move; it cannot key, tune or touch the TX-enable latch.
//!
//! ⛔ **The Engine lock never waits for the disk here.** Stop TX, letting go of PTT and the TX
//! watchdog need that lock, and these saves used to write the file holding it. Now the press takes
//! the lock for the change alone, and its command waits for the file with the lock let go
//! ([`CockpitSave::landed`]).
//!
//! **A write the disk refused leaves nothing changed**, as before: the screens show the old value
//! again when the command says no, so the Engine goes back to it too. Only the press's own fields
//! go back, together, and only while they still are what this press made them: what the operator
//! did during the wait stays done, a later press of the same switch or editor included.

use super::{engine_lock, Engine};
use crate::remote_control::Reason;
use crate::settings::writer::{SettingsWriter, Ticket};
use crate::settings::Settings;
use serde_json::Value;
use std::sync::Mutex;

/// A field of the settings as saved: its key, inside `macros` or at the top.
#[derive(Clone, Copy)]
pub(super) enum Field {
    Top(&'static str),
    Macros(&'static str),
}

impl Field {
    fn key(self) -> &'static str {
        match self {
            Field::Top(key) | Field::Macros(key) => key,
        }
    }

    /// Where this field is in `settings`, `None` only if that is no settings object.
    fn of(self, settings: &mut Value) -> Option<&mut Value> {
        let (within, key) = match self {
            Field::Top(key) => (settings, key),
            Field::Macros(key) => (settings.get_mut("macros")?, key),
        };
        within.as_object_mut()?.get_mut(key)
    }
}

/// A change in use, its write on the way.
#[must_use = "wait for the write with `landed` once the Engine lock is let go"]
pub struct CockpitSave {
    ticket: Ticket,
    pub(super) pressed: Pressed,
}

/// One press.
pub(super) struct Pressed {
    /// Each field, as the press made it.
    made: Vec<(Field, Value)>,
    /// The switch or editor it was made on ([`Engine::cockpit_presses`]), and its number there.
    on: &'static str,
    number: u64,
}

/// The presses of one switch or editor.
#[derive(Default)]
pub(super) struct Presses {
    /// The newest one, and how many still wait for their write.
    newest: u64,
    waiting: u32,
    /// Its fields as the disk last had them: what a refused write goes back to.
    kept: Vec<Value>,
}

impl CockpitSave {
    /// Wait for the write. Refused, the press's fields go back to what they were.
    ///
    /// ⚠️ **Never holding the Engine lock**: the fence stops it in a debug build.
    pub fn landed(self, engine: &Mutex<Engine>) -> std::io::Result<()> {
        let written = self.ticket.wait();
        engine_lock(engine).cockpit_save_over(&self.pressed, written.is_ok());
        written
    }

    /// The write made, for a test whose Engine is no mutex's: waited for on another thread, as
    /// this one carries the Engine lock's count.
    #[cfg(test)]
    pub(super) fn written(self) {
        let waited = std::thread::spawn(move || self.ticket.wait());
        waited.join().unwrap().expect("on disk");
    }
}

impl Engine {
    /// Put `made` in use and queue the write. Refused, with nothing changed, when a value does
    /// not survive the round trip or there is no settings file.
    pub(super) fn save_from_cockpit(
        &mut self,
        made: Vec<(Field, Value)>,
    ) -> Result<CockpitSave, Reason> {
        let mut wanted = serde_json::to_value(&self.settings).map_err(|_| Reason::InvalidAction)?;
        let mut was = Vec::new();
        for (field, value) in &made {
            let at = field.of(&mut wanted).ok_or(Reason::InvalidAction)?;
            was.push(std::mem::replace(at, value.clone()));
        }
        let next: Settings =
            serde_json::from_value(wanted.clone()).map_err(|_| Reason::InvalidAction)?;
        if serde_json::to_value(&next).map_err(|_| Reason::InvalidAction)? != wanted {
            return Err(Reason::InvalidAction);
        }
        let ticket = self.adopt_and_queue(next)?;
        let on = made.first().map_or("", |(field, _)| field.key());
        let presses = self.cockpit_presses.entry(on).or_default();
        if presses.waiting == 0 {
            presses.kept = was;
        }
        presses.waiting += 1;
        presses.newest += 1;
        let number = presses.newest;
        let pressed = Pressed { made, on, number };
        Ok(CockpitSave { ticket, pressed })
    }

    /// The write of `press` is over. Refused, its fields go back to what the disk last had, unless
    /// one has been changed or its switch pressed again since. That is queued as well, so a later
    /// write that did carry the change does not keep it on the disk.
    pub(super) fn cockpit_save_over(&mut self, press: &Pressed, written: bool) {
        let Some(presses) = self.cockpit_presses.get_mut(press.on) else {
            return;
        };
        presses.waiting = presses.waiting.saturating_sub(1);
        if written {
            presses.kept = press.made.iter().map(|(_, value)| value.clone()).collect();
            return;
        }
        if presses.newest != press.number {
            return;
        }
        let Ok(mut live) = serde_json::to_value(&self.settings) else {
            return;
        };
        for ((field, made), kept) in press.made.iter().zip(&presses.kept) {
            match field.of(&mut live) {
                Some(at) if at == made => *at = kept.clone(),
                _ => return,
            }
        }
        if let Ok(next) = serde_json::from_value(live) {
            let _ = self.adopt_and_queue(next);
        }
    }

    fn adopt_and_queue(&mut self, next: Settings) -> Result<Ticket, Reason> {
        let path = self
            .remote_settings_path
            .as_ref()
            .ok_or(Reason::UnsupportedAction)?;
        let writer = SettingsWriter::of(path);
        // Neither is saved, so the copy does not have them.
        let link_refusals = std::mem::take(&mut self.settings.link_refusals);
        let rtty_run = self.settings.rtty_run;
        self.settings = next;
        self.settings.link_refusals = link_refusals;
        self.settings.rtty_run = rtty_run;
        Ok(writer.queue(self.settings.clone(), |e| {
            eprintln!("tempo: failed to save a cockpit's change: {e}")
        }))
    }
}
