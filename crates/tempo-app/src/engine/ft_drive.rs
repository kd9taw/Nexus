//! The FT modes' TX drive (the cockpit's drive slider, `tx_level`), remembered per BAND and MODE.
//!
//! An amplifier is rarely flat across the bands, so the drive that keeps the ALC at zero on 20 m
//! overdrives on 6 m. The operator's own slider move on an FT mode ([`Engine::set_tx_level`]) is
//! remembered for that band and mode on the radio in use ([`RadioProfile::ft_drive`]), and when
//! the station lands on another band, mode or radio the level last used there comes back
//! ([`Engine::settle_ft_drive`]). A band+mode with nothing saved takes the band's last level from
//! any FT mode; a band with nothing saved keeps the drive as it is, and that drive is recorded as
//! the band's level.
//!
//! ## Why a landing records
//!
//! This memory used to hold the operator's slider moves and nothing else. A band never adjusted
//! then had no level of its own and took whatever the last band used: 20 m at 0.30, 40 m set to
//! 0.60, and 20 m came back at 0.60 (#493), a higher drive into an amplifier the operator had left
//! at 0.30. WSJT-X 3.0.2, with "Remember power settings by band" on for transmit, records a band's
//! level the first time the station lands on it (`MainWindow::band_changed`):
//!
//! ```text
//! if (m_pwrBandTxMemory.contains(curBand)) {
//!   ui->outAttenuation->setValue(m_pwrBandTxMemory[curBand].toInt());
//! }
//! else {
//!   m_pwrBandTxMemory[curBand] = ui->outAttenuation->value();
//! }
//! ```
//!
//! WSJT-X ships that option OFF (`Configuration.cpp`: `value("pwrBandTxMemory",false)`), and with it
//! off a band change leaves the level alone. Nexus has no switch: it always works as WSJT-X does
//! with the option on. WSJT-X keeps one level per band whatever the mode, so a landing records the
//! BAND's level and never a band+mode one: a mode the operator has not driven on the band goes on
//! taking the band's last level.
//!
//! ## The rules, and where each is held
//!
//! - **Never while transmitting.** The drive is applied by the radio loop as it changes, so a
//!   restore made mid-over would change the level inside the over. [`Engine::settle_ft_drive`]
//!   runs on every radio-loop tick and does nothing while the loop or the engine reports the
//!   radio on the air ([`Engine::on_air`], the loop's own hold); the place it has not settled stays
//!   pending and is settled on the first tick after the unkey, before the next over keys.
//! - **A landing never changes the drive it records**, and records only where the band has no level
//!   at all. The operator's pick always replaces it. A restore writes the live level only
//!   ([`Engine::restore_tx_level`]).
//! - **Only a level used on that band.** A restore brings back the level the operator chose on that
//!   band (in that mode, else in another FT mode), else the one the station landed there with.
//!   Levels are clamped to the slider's 0–1 range when saved and validated on load
//!   (`lenient_ft_drive` in `settings.rs`).
//! - **FT modes only.** The Operate section on a WSJT-X-family mode ([`ft_drive_mode`]); Phone,
//!   CW, RTTY, PSK, JS8 and the Tempo modes neither start a memory nor restore one.
//! - ⛔ **Off the FT screens a drive move may lower FT's level, never raise it** (an operator
//!   ruling; in WSJT-X any move saves the band's level). It lowers the level a landing recorded for
//!   the band, or a drive turned down there would be put back up on the return to the FT screen.
//!   Raised again there, the lower level stays until the slider is moved on an FT screen.
//! - ⛔ **A Drive lowered in a radio's Edit** ([`Engine::drive_edited`]) lowers every level that
//!   radio remembers above it, the ones the operator set on an FT screen included (an operator
//!   ruling): after an Edit to a level, nothing brings back a higher one until the operator raises
//!   it. Lower levels stay, and raising the Drive again restores none.
//! - ⛔ **For the radio in use the engine decides whether it was lowered**, never the form: the
//!   form's slider is live while it moves, and what the form shows can be behind the station. The
//!   engine keeps the level the radio had before a run of the form's moves ([`DriveEdit`]);
//!   anything else that sets the level, or a change of band, mode, screen or radio, ends the run.
//!   A new run keeps the HIGHER of that level and the live one, whichever form makes it, until the
//!   radio's Drive is saved: started from the live drive alone, a small nudge up after a band change
//!   hid that the operator had just turned the Drive far down, and the other bands stayed loud. The
//!   Save says only which level the operator left ([`Engine::save_drive_edit`]). It leaves the other
//!   bands alone only where the last thing that set the drive was that form's own slider, at exactly
//!   that level. What the engine cannot tell (a move that never arrived, a change of band since, a
//!   second form) counts as lowered: the lower power. A Save lowers and never raises, and records no
//!   pick. A drive lowered and not saved before Nexus closes is forgotten.
//! - **A Drive that comes with a whole settings save**, a named configuration loaded
//!   ([`Engine::drive_saved_in_settings`]), lowers every level the radio only landed with, and
//!   leaves the ones the operator set.
//! - **A Drive raised either way** raises a landing's level on the band the radio is on, and no
//!   other.
//! - Otherwise **a level picked on an FT mode** is moved only by the next pick there.
//! - **Tune has no level of its own here.** Its audio tone goes out at the live drive. WSJT-X's
//!   separate Tune memory, a second option that is also off by default, has no counterpart.
//!
//! [`RadioProfile::ft_drive`]: crate::settings::RadioProfile::ft_drive

use super::*;

/// Where the FT drive is remembered: the radio in use, its band and its FT mode.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct FtDriveSlot {
    radio: u32,
    band: String,
    mode: &'static str,
}

/// Where the station is, as far as the drive goes: a change of any of it ends a [`DriveEdit`].
#[derive(Debug, Clone, PartialEq)]
struct DrivePlace {
    radio: u32,
    band: String,
    section: crate::settings::OperatingMode,
    tier: Tier,
}

/// The last run of moves a Settings form's Drive slider made on a radio while it was in use. Never
/// written to disk: after a restart there is none.
#[derive(Debug, Clone)]
pub(super) struct DriveEdit {
    /// The form, by the name it gave itself: a new one each time it loads or is saved.
    form: String,
    place: DrivePlace,
    /// The highest drive any run found since the radio's Drive was last saved in Settings, forms
    /// closed without a Save included; infinite where that is not known.
    from: f32,
    /// Where the run left it.
    to: f32,
    /// Whether the form's next move still belongs to it.
    running: bool,
    /// Whether this is what a Save left: another form's first move starts afresh from the live drive.
    saved: bool,
}

/// The FT mode `tier` names for the drive memory, or `None` for a tier that is not one: the
/// Tempo modes and JS8 have cockpits of their own.
fn ft_drive_mode(tier: Tier) -> Option<&'static str> {
    match tier {
        Tier::TempoFast | Tier::TempoDeep | Tier::Js8 => None,
        t => Some(t.label()),
    }
}

impl Engine {
    /// The band, mode and radio the FT drive is remembered for right now, or `None` when the
    /// station is not on an FT mode (another section, a non-FT tier, or off the bands).
    pub(super) fn ft_drive_slot(&self) -> Option<FtDriveSlot> {
        if self.settings.operating_mode != crate::settings::OperatingMode::Digital {
            return None;
        }
        let mode = ft_drive_mode(self.app.tier())?;
        let band = self.settings.band.trim();
        (!band.is_empty()).then(|| FtDriveSlot {
            radio: self.settings.active_radio,
            band: band.to_string(),
            mode,
        })
    }

    fn drive_place(&self) -> DrivePlace {
        DrivePlace {
            radio: self.settings.active_radio,
            band: self.settings.band.clone(),
            section: self.settings.operating_mode,
            tier: self.app.tier(),
        }
    }

    /// Something other than the Settings form's slider set the drive: its next move starts from there.
    pub(super) fn end_drive_edit(&mut self) {
        for edit in self.drive_edits.values_mut() {
            edit.running = false;
        }
    }

    /// The Drive slider in Settings moved on the radio in use: the operator's pick, as
    /// [`Engine::set_tx_level`], in the run of the form `form`. `first` is the form's word that its
    /// slider had not moved before under that name.
    pub fn set_tx_level_in_settings(&mut self, level: f32, form: &str, first: bool) {
        let to = level.clamp(0.0, 1.0);
        let place = self.drive_place();
        let live = self.settings.tx_level;
        let from = match self.drive_edits.get_mut(&place.radio) {
            Some(edit) if edit.running && edit.form == form && edit.place == place => {
                edit.to = to;
                self.pick_tx_level(level);
                return;
            }
            Some(edit) if edit.form == form || (first && !edit.saved) => edit.from.max(live),
            _ if first => live,
            // The form moved before, and since then another form did or the station restarted.
            _ => f32::INFINITY,
        };
        self.drive_edits.insert(
            place.radio,
            DriveEdit {
                form: form.to_string(),
                place,
                from,
                to,
                running: true,
                saved: false,
            },
        );
        self.pick_tx_level(level);
    }

    /// The Save of the Settings form `form`, whose Drive slider the operator left at `level` on
    /// `radio`. It changes nothing only where the last thing that set that radio's drive was this same
    /// form, moving it to exactly `level`, and the radio was not above `level` before any run of slider
    /// moves since its Drive was last saved. Otherwise it brings the radio's drive and every level it
    /// remembers down to `level`. It raises nothing and records no pick.
    pub fn save_drive_edit(&mut self, level: f32, form: &str, radio: u32) {
        let level = level.clamp(0.0, 1.0);
        let here = self.drive_place();
        let not_lowered = self.drive_edits.get(&radio).is_some_and(|edit| {
            edit.form == form
                // Nothing else set the drive since, whether or not a tick has seen a change of place.
                && ((edit.running && edit.place == here) || edit.saved)
                // Another level: the slider's last move did not arrive.
                && edit.to == level
                && level >= edit.from
        });
        // The same Save sent again finds what it saved.
        self.drive_edits.insert(
            radio,
            DriveEdit {
                form: form.to_string(),
                place: here,
                from: level,
                to: level,
                running: false,
                saved: true,
            },
        );
        if not_lowered {
            return;
        }
        if let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == radio) {
            p.lower_every_ft_drive(level);
            p.tx_level = p.tx_level.min(level);
        }
        if radio == self.settings.active_radio && self.settings.tx_level > level {
            self.restore_tx_level(level);
        }
    }

    /// The operator's own drive pick: on an FT mode, remembered for this band and mode on the
    /// radio in use; on any other screen, it can only lower a level a landing recorded there.
    /// Called by [`Engine::pick_tx_level`] only.
    pub(super) fn remember_ft_drive(&mut self, level: f32) {
        let slot = self.ft_drive_slot();
        if let Some(at) = &slot {
            if let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == at.radio) {
                p.remember_ft_drive(&at.band, at.mode, level);
            }
        } else {
            let active = self.settings.active_radio;
            if let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == active) {
                p.lower_landed_ft_drive(&self.settings.band, level);
            }
        }
        // The operator has settled the drive for where the station is: a restore still waiting
        // for an unkey must not put an older level back over this pick.
        self.ft_drive_at = slot;
    }

    /// The operator's Edit of radio `id` was saved: `was` is the Drive that radio had before. Lower,
    /// or lower than the radio's own slider found it at while it was in use and has not saved since, it
    /// lowers every level the radio remembers above it, set ones included; otherwise it is as any Drive
    /// saved in Settings.
    pub(super) fn drive_edited(&mut self, id: u32, was: f32) {
        self.drive_saved_in_settings(id, was);
        if let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == id) {
            if p.tx_level == was {
                return;
            }
            let unsaved = self.drive_edits.remove(&id).filter(|edit| !edit.saved);
            if p.tx_level < unsaved.map_or(was, |edit| edit.from.max(was)) {
                p.lower_every_ft_drive(p.tx_level);
            }
        }
    }

    /// A settings save carried a Drive for radio `id`: `was` is what that radio had before. Lower,
    /// it lowers every level the radio only landed with; higher, it raises the one for the band the
    /// radio is on, unless that radio is in use off the FT modes. The same Drive moves nothing, so a
    /// save of something else leaves the memory alone.
    pub(super) fn drive_saved_in_settings(&mut self, id: u32, was: f32) {
        let band = self.band_of_radio(id);
        let in_use = id == self.settings.active_radio;
        if in_use && self.settings.tx_level != was {
            self.end_drive_edit();
        }
        let off_ft = in_use && self.ft_drive_slot().is_none();
        let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == id) else {
            return;
        };
        let now = p.tx_level;
        if now < was {
            p.lower_every_landed_ft_drive(now);
        } else if now > was && off_ft {
            p.lower_landed_ft_drive(&band, now);
        } else if now > was {
            p.move_landed_ft_drive(&band, now);
        }
    }

    /// The band radio `id` is on: the band in use for the radio in use, else the one a switch to it
    /// would come up on. Its profile's `last_band` alone is as old as the last switch or save.
    fn band_of_radio(&self, id: u32) -> String {
        if id == self.settings.active_radio {
            return self.settings.band.clone();
        }
        let mut settings = self.settings.clone();
        settings.active_radio = id;
        radio_selection::incoming_tune(&settings, self.radio_live.get(&id)).band
    }

    /// Bring back the FT drive last used on the band, mode and radio the station is now on —
    /// once per change of any of the three, and never while the radio is on the air. Called by
    /// the radio loop every tick, with `loop_keyed` its own word that it holds the key (an over's
    /// PTT hold, a tune carrier, the operator's PTT, a radio handoff not yet done). A band with no
    /// level yet keeps the drive as it is, which becomes its level. Returns whether the drive
    /// changed.
    pub fn settle_ft_drive(&mut self, loop_keyed: bool) -> bool {
        if self.drive_edits.values().any(|e| e.running) {
            let place = self.drive_place();
            let moved_on = |e: &DriveEdit| e.running && e.place != place;
            if self.drive_edits.values().any(moved_on) {
                self.end_drive_edit();
            }
        }
        let slot = self.ft_drive_slot();
        if slot == self.ft_drive_at {
            return false;
        }
        // ⛔ Never inside an over: the place stays unsettled and is settled at the unkey.
        if loop_keyed
            || self.on_air()
            || self.loop_tx_hold_until.is_some_and(|t| Instant::now() < t)
        {
            return false;
        }
        self.ft_drive_at = slot.clone();
        let Some(at) = slot else {
            return false;
        };
        let live = self.settings.tx_level;
        let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == at.radio) else {
            return false;
        };
        let Some(level) = p.ft_drive_for(&at.band, at.mode) else {
            p.land_ft_drive(&at.band, live);
            return false;
        };
        if (level - self.settings.tx_level).abs() <= f32::EPSILON {
            return false;
        }
        tempo_core::applog::info(
            "tx",
            &format!(
                "FT drive for {} {}: {:.2} (was {:.2})",
                at.band, at.mode, level, self.settings.tx_level
            ),
        );
        self.restore_tx_level(level);
        true
    }

    /// Set the live drive to a remembered level: the flat field the radio loop reads and the
    /// active radio's profile, as [`Engine::set_tx_level`] does, and NOT the memory — a restore is
    /// not the operator's pick.
    fn restore_tx_level(&mut self, level: f32) {
        let level = level.clamp(0.0, 1.0);
        self.settings.tx_level = level;
        let active = self.settings.active_radio;
        if let Some(p) = self.settings.radios.iter_mut().find(|p| p.id == active) {
            p.tx_level = level;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::OperatingMode;

    /// A station on 20 m FT8 in the Operate section, radio 0 in use, drive at 0.5, its first
    /// tick taken so the place it starts on is settled.
    fn station() -> Engine {
        let mut e = Engine::new("K1ABC", "EN50", 0);
        e.settings.operating_mode = OperatingMode::Digital;
        e.set_tier(Tier::Ft8);
        e.set_frequency(14.074, "20m", "USB");
        e.settings.ensure_radio_profiles();
        e.set_tx_level(0.5);
        e.settle_ft_drive(false);
        e
    }

    fn drive(e: &Engine) -> f32 {
        e.settings().tx_level
    }

    fn profile(e: &Engine) -> &crate::settings::RadioProfile {
        let id = e.settings().active_radio;
        e.settings()
            .radios
            .iter()
            .find(|p| p.id == id)
            .expect("the radio in use has a profile")
    }

    fn qsy(e: &mut Engine, mhz: f64, band: &str) {
        e.set_frequency(mhz, band, "USB");
    }

    #[test]
    fn a_band_change_brings_back_the_drive_last_used_there() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m FT8
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.80); // 6 m FT8
        qsy(&mut e, 14.074, "20m");
        assert!(
            e.settle_ft_drive(false),
            "the drive changed on the way back"
        );
        assert!((drive(&e) - 0.30).abs() < 1e-6, "20 m's drive came back");
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        assert!((drive(&e) - 0.80).abs() < 1e-6, "and 6 m's");
        // The profile the next save is built on holds the live level too.
        assert!((profile(&e).tx_level - 0.80).abs() < 1e-6);
    }

    #[test]
    fn a_band_never_driven_keeps_the_drive_as_it_is() {
        let mut e = station();
        e.set_tx_level(0.30);
        qsy(&mut e, 7.074, "40m");
        assert!(
            !e.settle_ft_drive(false),
            "nothing saved for 40 m: nothing restored"
        );
        assert!((drive(&e) - 0.30).abs() < 1e-6);
    }

    #[test]
    fn a_mode_change_brings_back_that_modes_drive_on_the_band() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m FT8
        e.set_tier(Tier::Ft4);
        e.settle_ft_drive(false);
        e.set_tx_level(0.60); // 20 m FT4
        e.set_tier(Tier::Ft8);
        e.settle_ft_drive(false);
        assert!((drive(&e) - 0.30).abs() < 1e-6, "FT8's own 20 m drive");
        e.set_tier(Tier::Ft4);
        e.settle_ft_drive(false);
        assert!((drive(&e) - 0.60).abs() < 1e-6, "FT4's own 20 m drive");
    }

    #[test]
    fn a_mode_never_driven_on_the_band_takes_the_bands_last_ft_drive() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m FT8
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.80); // 6 m FT8

        // FST4 has never been driven on 20 m: the band's last FT drive (FT8's) comes back.
        e.set_tier(Tier::Fst4);
        e.settle_ft_drive(false);
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        assert!(
            (drive(&e) - 0.30).abs() < 1e-6,
            "20 m's last drive, from FT8"
        );
        // CONTROL: a band+mode entry wins over the band's fallback.
        e.set_tx_level(0.45); // 20 m FST4 — now 20 m's last drive too
        e.set_tier(Tier::Ft8);
        e.settle_ft_drive(false);
        assert!(
            (drive(&e) - 0.30).abs() < 1e-6,
            "FT8 keeps its own 20 m drive, not the band's latest"
        );
    }

    #[test]
    fn the_drive_never_changes_while_keyed_and_lands_at_the_unkey() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.80); // 6 m
        qsy(&mut e, 14.074, "20m");
        // The loop holds the key (an over still going out): nothing changes, tick after tick.
        assert!(!e.settle_ft_drive(true));
        assert!(!e.settle_ft_drive(true));
        assert!((drive(&e) - 0.80).abs() < 1e-6, "the over keeps its level");
        // The engine's own word that the radio is on the air holds it too (a mic key at the rig).
        e.rig_keyed = true;
        assert!(!e.settle_ft_drive(false));
        assert!((drive(&e) - 0.80).abs() < 1e-6);
        e.rig_keyed = false;
        // The unkey: the first idle tick brings 20 m's drive back.
        assert!(e.settle_ft_drive(false));
        assert!((drive(&e) - 0.30).abs() < 1e-6);
    }

    #[test]
    fn an_operator_pick_made_while_a_restore_waits_is_not_overwritten_at_the_unkey() {
        let mut e = station();
        e.set_tx_level(0.30);
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.80);
        qsy(&mut e, 14.074, "20m");
        assert!(!e.settle_ft_drive(true)); // keyed: the 20 m restore waits
        e.set_tx_level(0.20); // the operator trims 20 m by hand meanwhile
        assert!(!e.settle_ft_drive(false), "their pick stands");
        assert!((drive(&e) - 0.20).abs() < 1e-6);
    }

    /// A restore really changes the drive here (20 m FT4, never driven, takes 20 m's 0.30 over the
    /// live 0.80), and still writes nothing to the memory: no "20m/FT4" entry appears and 20 m's
    /// own is untouched. A restore made through the operator's slider path would write both.
    #[test]
    fn a_restore_is_not_saved_as_the_operators_pick() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m FT8
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.80); // 6 m FT8
        let before = profile(&e).ft_drive.clone();
        // From 6 m FT8 straight to 20 m FT4, settled once.
        e.set_tier(Tier::Ft4);
        qsy(&mut e, 14.074, "20m");
        assert!(
            e.settle_ft_drive(false),
            "premise: the restore changed the drive"
        );
        assert!((drive(&e) - 0.30).abs() < 1e-6, "premise: 20 m's fallback");
        assert!(!profile(&e).ft_drive.contains_key("20m/FT4"));
        assert_eq!(profile(&e).ft_drive, before, "no restore wrote the memory");
    }

    /// The radio loop's word that it still holds the key on a deadline of its own (a voice
    /// message or an APRS frame it plays, `observe_loop_tx_hold`) holds a restore off, though
    /// nothing else says the radio is on the air; the restore lands once that hold ends.
    #[test]
    fn a_hold_the_loop_reported_keeps_the_drive_until_it_ends() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.80); // 6 m
        qsy(&mut e, 14.074, "20m");
        e.observe_loop_tx_hold(Some(5_000.0));
        assert!(!e.on_air(), "premise: nothing else says on the air");
        assert!(!e.settle_ft_drive(false));
        assert!(
            (drive(&e) - 0.80).abs() < 1e-6,
            "the held over keeps its level"
        );
        e.observe_loop_tx_hold(None);
        assert!(
            e.settle_ft_drive(false),
            "the hold ended: 20 m's drive comes back"
        );
        assert!((drive(&e) - 0.30).abs() < 1e-6);
    }

    /// A stored level the slider cannot set (a corrupt or hand-edited entry that got past the
    /// loader) is passed over, never clamped to full drive: with nothing else saved for the band,
    /// the drive stays where it is.
    #[test]
    fn an_out_of_range_stored_level_keeps_the_current_drive() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m FT8
        qsy(&mut e, 50.313, "6m");
        e.settle_ft_drive(false);
        let id = e.settings.active_radio;
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.ft_drive.insert("20m/FT8".into(), 9.0);
        p.ft_drive.insert("20m".into(), -1.0);
        qsy(&mut e, 14.074, "20m");
        assert!(!e.settle_ft_drive(false), "nothing valid to restore");
        assert!(
            (drive(&e) - 0.30).abs() < 1e-6,
            "the drive stays, never full"
        );
    }

    #[test]
    fn outside_the_ft_modes_nothing_is_saved_or_restored() {
        let mut e = station();
        e.set_tx_level(0.30); // 20 m FT8
                              // JS8 has its own cockpit: its drive is not FT's.
        e.set_tier(Tier::Js8);
        e.settle_ft_drive(false);
        e.set_tx_level(0.90);
        assert!(!profile(&e).ft_drive.contains_key("20m/JS8"));
        assert!((profile(&e).ft_drive["20m"] - 0.30).abs() < 1e-6);
        // Phone: no restore on a band change there.
        e.set_tier(Tier::Ft8);
        e.settings.operating_mode = OperatingMode::Phone;
        e.set_tx_level(0.95);
        qsy(&mut e, 50.313, "6m");
        assert!(!e.settle_ft_drive(false));
        assert!((drive(&e) - 0.95).abs() < 1e-6);
        // Back in Operate on 20 m: FT8's 20 m drive.
        e.settings.operating_mode = OperatingMode::Digital;
        qsy(&mut e, 14.074, "20m");
        assert!(e.settle_ft_drive(false));
        assert!((drive(&e) - 0.30).abs() < 1e-6);
    }

    #[test]
    fn each_radio_keeps_its_own_drive_memory() {
        let mut e = station();
        e.set_tx_level(0.30); // radio 0, 20 m FT8
        let mut p1 = profile(&e).clone();
        p1.id = 1;
        p1.ft_drive.clear();
        p1.ft_drive.insert("20m/FT8".into(), 0.70);
        p1.tx_level = 0.30;
        e.settings.radios.push(p1);
        e.settings.active_radio = 1;
        e.settle_ft_drive(false);
        assert!((drive(&e) - 0.70).abs() < 1e-6, "radio 1's own 20 m drive");
    }

    #[test]
    fn a_saved_level_is_clamped_to_the_sliders_range() {
        let mut e = station();
        e.set_tx_level(1.7);
        assert!((profile(&e).ft_drive["20m/FT8"] - 1.0).abs() < 1e-6);
        e.set_tx_level(-0.2);
        assert_eq!(profile(&e).ft_drive["20m/FT8"], 0.0);
    }

    /// A station on 20 m FT8 whose drive slider has never been moved: nothing is remembered, and
    /// the drive is what its settings file holds. Its first tick is taken.
    fn untouched_station(level: f32) -> Engine {
        let mut e = Engine::new("K1ABC", "EN50", 0);
        e.settings.operating_mode = OperatingMode::Digital;
        e.set_tier(Tier::Ft8);
        e.set_frequency(14.074, "20m", "USB");
        e.settings.ensure_radio_profiles();
        e.settings.tx_level = level;
        for p in &mut e.settings.radios {
            p.tx_level = level;
        }
        assert!(profile(&e).ft_drive.is_empty(), "premise: nothing saved");
        e.settle_ft_drive(false);
        e
    }

    fn assert_drive(e: &Engine, want: f32, why: &str) {
        let got = drive(e);
        assert!((got - want).abs() < 1e-6, "{why}: {got}, not {want}");
    }

    /// The reported case (#493): 20 m at 0.30 and never adjusted, 40 m set to 0.60. 20 m comes
    /// back at its own 0.30, as in WSJT-X, whose `band_changed` records a band's level the first
    /// time the station lands on it.
    #[test]
    fn a_band_visited_but_never_adjusted_comes_back_at_its_own_level() {
        let mut e = untouched_station(0.30);
        qsy(&mut e, 7.074, "40m");
        assert!(!e.settle_ft_drive(false), "landing changes no drive");
        assert_drive(&e, 0.30, "40 m's first visit keeps the drive as it is");
        e.set_tx_level(0.60);
        qsy(&mut e, 14.074, "20m");
        assert!(e.settle_ft_drive(false));
        assert_drive(&e, 0.30, "20 m, never adjusted");
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        assert_drive(&e, 0.60, "40 m, adjusted");
    }

    /// The level is recorded at the FIRST landing and not again: later landings bring it back.
    #[test]
    fn a_later_landing_does_not_record_the_level_again() {
        let mut e = untouched_station(0.30);
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false); // 40 m: 0.30
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.55); // 20 m
        for _ in 0..2 {
            qsy(&mut e, 7.074, "40m");
            e.settle_ft_drive(false);
            assert_drive(&e, 0.30, "40 m's own");
            qsy(&mut e, 14.074, "20m");
            e.settle_ft_drive(false);
            assert_drive(&e, 0.55, "20 m's own");
        }
    }

    /// WSJT-X keeps one level per band. A landing records the BAND's level only, so the mode
    /// landed in still takes the level the operator sets on that band later in another FT mode.
    #[test]
    fn a_landing_does_not_stand_in_for_a_pick_in_that_mode() {
        let mut e = untouched_station(0.30); // 20 m FT8, landed only
        e.set_tier(Tier::Ft4);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.30, "FT4 takes the band's level");
        e.set_tx_level(0.20); // 20 m FT4, the operator's own
        e.set_tier(Tier::Ft8);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "FT8, never driven here, takes the band's last");
    }

    /// Nothing is recorded inside an over: the level is recorded at the unkey.
    #[test]
    fn a_landing_while_keyed_is_recorded_only_after_the_unkey() {
        let mut e = untouched_station(0.30);
        qsy(&mut e, 7.074, "40m");
        let before = profile(&e).ft_drive.clone();
        assert!(!e.settle_ft_drive(true));
        e.rig_keyed = true;
        assert!(!e.settle_ft_drive(false));
        assert_eq!(profile(&e).ft_drive, before, "nothing recorded while keyed");
        e.rig_keyed = false;
        e.settle_ft_drive(false);
        assert_eq!(profile(&e).ft_drive.get("40m"), Some(&0.30));
    }

    /// In WSJT-X every slider move saves the level of the band the station is on. On a band that
    /// holds only a landing level, a move made on another screen does the same here, so the return
    /// to FT8 never puts back a higher level than the operator last left on that band.
    #[test]
    fn a_drive_lowered_on_another_screen_is_not_raised_again_on_the_return() {
        let mut e = untouched_station(0.60);
        e.settings.operating_mode = OperatingMode::Phone;
        e.settle_ft_drive(false);
        e.set_tx_level(0.25);
        e.settings.operating_mode = OperatingMode::Digital;
        e.settle_ft_drive(false);
        assert_drive(&e, 0.25, "20 m FT8 after the drive was lowered on Phone");
        // CONTROL: an FT pick on the band stands, as before.
        e.set_tx_level(0.40);
        e.settings.operating_mode = OperatingMode::Phone;
        e.settle_ft_drive(false);
        e.set_tx_level(0.95);
        e.settings.operating_mode = OperatingMode::Digital;
        e.settle_ft_drive(false);
        assert_drive(&e, 0.40, "the operator's own FT pick");
    }

    /// A move on another screen starts no memory: only a landing on an FT mode or an FT pick does.
    #[test]
    fn another_screen_starts_no_memory_for_a_band() {
        let mut e = untouched_station(0.30);
        e.settings.operating_mode = OperatingMode::Phone;
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.95);
        assert_eq!(profile(&e).ft_drive.len(), 1);
        assert_eq!(profile(&e).ft_drive.get("20m"), Some(&0.30));
    }

    /// The Drive in a Settings save is the operator's level for the band too.
    #[test]
    fn a_settings_save_that_lowers_the_drive_is_not_raised_again() {
        let mut e = untouched_station(0.60);
        let mut form = e.settings().clone();
        form.tx_level = 0.25;
        e.apply_settings(form);
        assert_drive(&e, 0.25, "premise: the save applied");
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        assert_drive(&e, 0.25, "20 m");
    }

    /// Two radios on one band: each records its own level on its own landing.
    #[test]
    fn a_landing_is_recorded_for_the_radio_in_use_only() {
        let mut e = untouched_station(0.30); // radio 0, 20 m
        let mut p1 = profile(&e).clone();
        p1.id = 1;
        p1.name = "second".into();
        p1.ft_drive.clear();
        p1.tx_level = 0.70;
        p1.last_band = "20m".into();
        p1.last_dial_mhz = 14.074;
        p1.last_sideband = "USB".into();
        e.settings.radios.push(p1);
        let first = e.settings.active_radio;
        e.set_active_radio(1);
        assert_eq!(e.settings.active_radio, 1, "premise: switched");
        // The loop has not handed the radio over yet: nothing is recorded.
        e.settle_ft_drive(true);
        assert!(profile(&e).ft_drive.is_empty());
        e.settle_ft_drive(false);
        assert_drive(&e, 0.70, "the second radio keeps its own drive");
        assert_eq!(profile(&e).ft_drive.get("20m"), Some(&0.70));
        e.set_tx_level(0.80);
        e.set_active_radio(first);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.30, "the first radio's own");
        assert_eq!(profile(&e).ft_drive.get("20m"), Some(&0.30));
    }

    /// The operator's Edit of radio `id`, its Drive set to `level`: what Settings sends for it.
    fn edit_drive(e: &mut Engine, id: u32, level: f32) {
        let p = e.settings.radios.iter().find(|p| p.id == id).unwrap();
        let mut form = p.clone();
        form.tx_level = level;
        let patch = serde_json::from_value(serde_json::to_value(&form).unwrap()).unwrap();
        e.update_radio_profile(id, patch).expect("the edit saved");
    }

    fn landed(e: &Engine, id: u32, band: &str) -> Option<f32> {
        let p = e.settings.radios.iter().find(|p| p.id == id).unwrap();
        p.ft_drive.get(band).copied()
    }

    /// Two radios. The second has been on 20 m and 40 m at `level` with its slider never moved, and
    /// was left on 20 m; the first is in use, on 20 m, untouched too. Returns (first, second).
    fn two_radios(level: f32) -> (Engine, u32, u32) {
        let mut e = untouched_station(level);
        let first = e.settings.active_radio;
        let second = e.add_radio();
        edit_drive(&mut e, second, level);
        e.set_active_radio(second);
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        e.set_active_radio(first);
        e.settle_ft_drive(false);
        assert_eq!(landed(&e, second, "20m"), Some(level), "premise");
        assert_eq!(landed(&e, second, "40m"), Some(level), "premise");
        (e, first, second)
    }

    /// A radio's dial can move while another radio is in use, so an Edit that lowers its Drive
    /// lowers every level only a landing recorded: whichever band it comes up on, it never keys
    /// above the Drive just set.
    #[test]
    fn an_edit_that_lowers_a_radios_drive_lowers_every_band_it_only_landed_on() {
        let (mut e, _, second) = two_radios(0.60);
        e.observe_radio_freq(second, 7_074_000); // its own knob, to 40 m
        edit_drive(&mut e, second, 0.20);
        e.set_active_radio(second);
        assert_eq!(e.settings.band, "40m", "premise: it came up on 40 m");
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "40 m");
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "20 m");
    }

    /// …and never raises one that is already lower.
    #[test]
    fn an_edit_that_lowers_the_drive_raises_no_lower_level() {
        let (mut e, _, second) = two_radios(0.60);
        let p = e.settings.radios.iter_mut().find(|p| p.id == second);
        p.unwrap().ft_drive.insert("15m".into(), 0.10);
        edit_drive(&mut e, second, 0.20);
        assert_eq!(landed(&e, second, "15m"), Some(0.10));
    }

    /// An Edit that raises a radio's Drive raises the band that radio is really on (its monitored
    /// dial), and no other.
    #[test]
    fn an_edit_that_raises_a_radios_drive_raises_only_the_band_it_is_on() {
        let (mut e, _, second) = two_radios(0.60);
        e.observe_radio_freq(second, 7_074_000);
        edit_drive(&mut e, second, 0.80);
        assert_eq!(landed(&e, second, "40m"), Some(0.80), "the band it is on");
        assert_eq!(landed(&e, second, "20m"), Some(0.60), "the band it left");
        // With no monitored dial, the band it was left on, which is where a switch puts it.
        e.forget_radio_live(second);
        edit_drive(&mut e, second, 0.90);
        assert_eq!(landed(&e, second, "20m"), Some(0.90));
        assert_eq!(landed(&e, second, "40m"), Some(0.80));
    }

    /// The radio in use, edited by its id after a band change its profile has not heard of.
    #[test]
    fn an_edit_of_the_radio_in_use_goes_by_the_band_in_use() {
        let mut e = untouched_station(0.60);
        let id = e.settings.active_radio;
        let form = e.settings().clone();
        e.apply_settings(form);
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        assert_eq!(
            profile(&e).last_band,
            "20m",
            "premise: the profile is behind"
        );
        edit_drive(&mut e, id, 0.70);
        assert_eq!(landed(&e, id, "40m"), Some(0.70));
        assert_eq!(landed(&e, id, "20m"), Some(0.60));
        edit_drive(&mut e, id, 0.20);
        e.settings.operating_mode = OperatingMode::Phone;
        e.settle_ft_drive(false);
        e.settings.operating_mode = OperatingMode::Digital;
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "40 m, back from Phone");
    }

    /// An Edit or a Settings save that does not change the Drive moves no level, though the live
    /// drive is lower than a level another band holds.
    #[test]
    fn an_edit_or_save_that_leaves_the_drive_alone_moves_no_level() {
        let mut e = untouched_station(0.60); // 20 m: 0.60
        let id = e.settings.active_radio;
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.20); // 40 m
        edit_drive(&mut e, id, 0.20);
        assert_eq!(
            landed(&e, id, "20m"),
            Some(0.60),
            "an Edit of something else"
        );
        let form = e.settings().clone();
        e.apply_settings(form);
        assert_eq!(
            landed(&e, id, "20m"),
            Some(0.60),
            "a save of something else"
        );
    }

    /// The same, on Phone with the drive above the band's FT level.
    #[test]
    fn a_save_on_another_screen_does_not_raise_the_bands_ft_level() {
        let mut e = untouched_station(0.30);
        let id = e.settings.active_radio;
        e.settings.operating_mode = OperatingMode::Phone;
        e.settle_ft_drive(false);
        e.set_tx_level(0.60);
        let form = e.settings().clone();
        e.apply_settings(form);
        assert_eq!(
            landed(&e, id, "20m"),
            Some(0.30),
            "a save of something else"
        );
        let mut form = e.settings().clone();
        form.tx_level = 0.90;
        e.apply_settings(form);
        assert_eq!(
            landed(&e, id, "20m"),
            Some(0.30),
            "a save that raises the Drive"
        );
        edit_drive(&mut e, id, 0.95);
        assert_eq!(landed(&e, id, "20m"), Some(0.30), "an Edit that raises it");
        e.settings.operating_mode = OperatingMode::Digital;
        e.settle_ft_drive(false);
        assert_drive(&e, 0.30, "FT8 again");
    }

    /// The operator's rule: a drive raised off the FT screens never raises FT's.
    #[test]
    fn a_drive_raised_on_another_screen_does_not_raise_the_bands_ft_level() {
        let mut e = untouched_station(0.30);
        for section in [OperatingMode::Phone, OperatingMode::Cw] {
            e.settings.operating_mode = section;
            e.settle_ft_drive(false);
            e.set_tx_level(0.95);
            e.settings.operating_mode = OperatingMode::Digital;
            assert!(e.settle_ft_drive(false));
            assert_drive(&e, 0.30, "20 m FT8, after another section");
        }
        e.set_tier(Tier::Js8);
        e.settle_ft_drive(false);
        e.set_tx_level(0.95);
        e.set_tier(Tier::Ft8);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.30, "20 m FT8, after JS8");
        // Away and back, by way of a band set lower.
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        e.set_tx_level(0.20);
        qsy(&mut e, 14.074, "20m");
        e.settle_ft_drive(false);
        assert_drive(&e, 0.30, "20 m FT8, from 40 m");
    }

    /// A move made off the FT screens is the radio in use's alone.
    #[test]
    fn a_drive_lowered_on_another_screen_touches_the_radio_in_use_only() {
        let (mut e, first, second) = two_radios(0.60);
        e.settings.operating_mode = OperatingMode::Phone;
        e.settle_ft_drive(false);
        e.set_tx_level(0.20);
        assert_eq!(landed(&e, first, "20m"), Some(0.20));
        assert_eq!(landed(&e, second, "20m"), Some(0.60));
    }

    /// Every band and mode the station can go to, on the FT screens and off them, from where it is:
    /// none of it is driven above `most`.
    fn assert_never_above(e: &mut Engine, most: f32, why: &str) {
        for (mhz, band) in [
            (14.074, "20m"),
            (7.074, "40m"),
            (21.074, "15m"),
            (50.313, "6m"),
        ] {
            for tier in [Tier::Ft8, Tier::Ft4, Tier::Js8] {
                for section in [
                    OperatingMode::Digital,
                    OperatingMode::Phone,
                    OperatingMode::Digital,
                ] {
                    e.settings.operating_mode = section;
                    e.set_tier(tier);
                    qsy(e, mhz, band);
                    e.settle_ft_drive(false);
                    let got = drive(e);
                    assert!(
                        got <= most + 1e-6,
                        "{why}: {band} {tier:?} {section:?} at {got}, above {most}"
                    );
                }
            }
        }
    }

    /// Radio `id` with levels the operator set on 20 m (two modes) and 40 m, over a landing on 15 m.
    fn set_levels(e: &mut Engine, id: u32) {
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.ft_drive.clear();
        p.land_ft_drive("15m", 0.60);
        p.remember_ft_drive("20m", "FT4", 0.45);
        p.remember_ft_drive("20m", "FT8", 0.50);
        p.remember_ft_drive("40m", "FT8", 0.10);
    }

    fn memory(e: &Engine, id: u32) -> std::collections::BTreeMap<String, f32> {
        let p = e.settings.radios.iter().find(|p| p.id == id).unwrap();
        p.ft_drive.clone()
    }

    /// What [`set_levels`] leaves once everything above 0.20 is down to it.
    fn lowered() -> std::collections::BTreeMap<String, f32> {
        [
            ("15m", 0.20),
            ("20m", 0.20),
            ("20m/FT4", 0.20),
            ("20m/FT8", 0.20),
            ("40m", 0.10),
            ("40m/FT8", 0.10),
        ]
        .map(|(k, l)| (k.to_string(), l))
        .into()
    }

    /// The operator's rule: an Edit that lowers a radio's Drive lowers every level above it, the
    /// ones set on an FT screen too. Here a radio not in use, then switched to.
    #[test]
    fn an_edit_that_lowers_the_drive_lowers_the_levels_set_on_the_ft_screens_too() {
        let (mut e, first, second) = two_radios(0.60);
        // The other radio's own Drive is low, its set levels above it.
        e.set_tx_level(0.05);
        set_levels(&mut e, first);
        set_levels(&mut e, second);
        let others = memory(&e, first);
        edit_drive(&mut e, second, 0.20);
        assert_eq!(memory(&e, second), lowered());
        assert_eq!(memory(&e, first), others, "another radio's levels stay");
        e.set_active_radio(second);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "20 m FT8, switched to");
        assert_never_above(&mut e, 0.20, "after the switch");
    }

    /// The same for the radio in use, edited by its id, on an FT screen and off one.
    #[test]
    fn an_edit_of_the_radio_in_use_lowers_its_set_levels_too() {
        for section in [OperatingMode::Digital, OperatingMode::Phone] {
            let mut e = untouched_station(0.60);
            let id = e.settings.active_radio;
            set_levels(&mut e, id);
            e.settings.operating_mode = section;
            e.settle_ft_drive(false);
            edit_drive(&mut e, id, 0.20);
            assert_eq!(memory(&e, id), lowered(), "{section:?}");
            assert_drive(&e, 0.20, "at once");
            assert_never_above(&mut e, 0.20, "the radio in use");
        }
    }

    /// …and the way Settings saves the radio in use: its Drive slider is live while it moves, and the
    /// Save says where the operator left it.
    #[test]
    fn a_drive_lowered_in_the_form_of_the_radio_in_use_lowers_every_level() {
        for section in [OperatingMode::Digital, OperatingMode::Phone] {
            let (mut e, first, second) = two_radios(0.60);
            set_levels(&mut e, first);
            set_levels(&mut e, second);
            let others = memory(&e, second);
            e.settings.operating_mode = section;
            e.settle_ft_drive(false);
            e.set_tx_level_in_settings(0.20, "form", true); // the slider, live
            assert_eq!(
                landed(&e, first, "15m"),
                Some(0.60),
                "CONTROL: a slider move alone is this band's"
            );
            e.save_drive_edit(0.20, "form", first); // Save
            for (at, level) in memory(&e, first) {
                assert!(level <= 0.20, "{section:?}: {at} at {level}");
            }
            assert_eq!(landed(&e, first, "40m/FT8"), Some(0.10), "a lower one");
            assert_eq!(memory(&e, second), others, "another radio's levels stay");
            assert_never_above(&mut e, 0.20, "the radio in use");
        }
    }

    /// The lowered levels are what the settings file holds, so a restart brings back no other.
    #[test]
    fn a_restart_keeps_the_levels_an_edit_lowered() {
        let mut e = untouched_station(0.60);
        let id = e.settings.active_radio;
        set_levels(&mut e, id);
        edit_drive(&mut e, id, 0.20);
        let saved = serde_json::to_string(e.settings()).unwrap();
        let mut e = Engine::with_settings(serde_json::from_str(&saved).unwrap());
        assert_eq!(memory(&e, id), lowered());
        assert_never_above(&mut e, 0.20, "after a restart");
    }

    /// Raising the Drive again restores nothing: each set level stays where the lower Edit put it
    /// until the operator sets it on the FT screen.
    #[test]
    fn raising_the_drive_again_restores_no_set_level() {
        let (mut e, _, second) = two_radios(0.60);
        set_levels(&mut e, second);
        edit_drive(&mut e, second, 0.20);
        edit_drive(&mut e, second, 0.70);
        assert_eq!(memory(&e, second), lowered());
        e.set_active_radio(second);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "20 m FT8");
        e.set_tx_level(0.55);
        assert_eq!(landed(&e, second, "20m/FT8"), Some(0.55), "until set again");
    }

    /// An Edit that leaves the Drive as it was, or raises it, moves no level the operator set.
    #[test]
    fn an_edit_that_does_not_lower_the_drive_moves_no_set_level() {
        let (mut e, _, second) = two_radios(0.30);
        set_levels(&mut e, second);
        let before = memory(&e, second);
        edit_drive(&mut e, second, 0.30);
        assert_eq!(memory(&e, second), before, "the same Drive");
        edit_drive(&mut e, second, 0.40);
        assert_eq!(memory(&e, second), before, "a higher one");
    }

    /// Loading a named configuration is not an Edit of a radio: its lower Drive lowers the levels a
    /// landing recorded, and leaves the ones the operator set.
    #[test]
    fn a_named_configuration_leaves_the_set_levels() {
        let mut e = untouched_station(0.60);
        let id = e.settings.active_radio;
        set_levels(&mut e, id);
        let mut saved = e.settings().clone();
        saved.tx_level = 0.20;
        e.apply_settings(saved);
        assert_eq!(landed(&e, id, "20m/FT8"), Some(0.50));
        assert_eq!(landed(&e, id, "20m/FT4"), Some(0.45));
        assert_eq!(landed(&e, id, "15m"), Some(0.20), "CONTROL: a landing");
    }

    /// A named configuration saved on another band at a lower Drive.
    #[test]
    fn a_named_configuration_with_a_lower_drive_is_not_raised_again() {
        let mut e = untouched_station(0.60);
        let mut saved = e.settings().clone(); // 20 m
        saved.tx_level = 0.20;
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        e.apply_settings(saved);
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "the configuration's band");
        qsy(&mut e, 7.074, "40m");
        e.settle_ft_drive(false);
        assert_drive(&e, 0.20, "and the band it was loaded from");
    }

    /// A backup's memory comes back as it was saved: its Drive caps none of it.
    #[test]
    fn a_restore_takes_the_backups_memory_whole() {
        let mut e = untouched_station(0.60);
        let mut backup = e.settings().clone();
        backup.tx_level = 0.20;
        for p in &mut backup.radios {
            p.tx_level = 0.20;
            p.ft_drive.insert("40m".into(), 0.50);
        }
        let memory = backup.radios[0].ft_drive.clone();
        e.apply_replacement_settings(backup);
        assert_eq!(profile(&e).ft_drive, memory);
    }

    /// The Settings form of the radio in use, as the operator drives it: its Drive slider is live.
    #[derive(Default)]
    struct Form {
        /// Its name and where its slider was left, since it loaded or was saved.
        moved: Option<(String, f32)>,
    }

    impl Form {
        fn slide(&mut self, e: &mut Engine, level: f32) {
            static FORMS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let first = self.moved.is_none();
            let (form, left) = self.moved.get_or_insert_with(|| {
                let n = FORMS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                (n.to_string(), level)
            });
            *left = level;
            e.set_tx_level_in_settings(level, form, first);
        }

        /// The Save, with the band change `to` in it if there is one, and a radio-loop tick before
        /// the word about the Drive.
        fn save(&mut self, e: &mut Engine, to: Option<(f64, &str)>) {
            let mut settings = e.settings().clone();
            if let Some((mhz, band)) = to {
                settings.dial_mhz = mhz;
                settings.band = band.into();
            }
            e.apply_settings(settings);
            e.settle_ft_drive(false);
            if let Some((form, left)) = self.moved.take() {
                e.save_drive_edit(left, &form, e.settings().active_radio);
            }
        }
    }

    /// The radio in use on 20 m FT8 at 0.25, with levels the operator set on other bands.
    fn banded() -> (Engine, u32) {
        let mut e = untouched_station(0.25);
        let id = e.settings.active_radio;
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.ft_drive.clear();
        p.remember_ft_drive("20m", "FT8", 0.25);
        p.remember_ft_drive("40m", "FT8", 0.64);
        p.remember_ft_drive("15m", "FT8", 0.80);
        p.remember_ft_drive("6m", "FT8", 0.10);
        (e, id)
    }

    fn go(e: &mut Engine, mhz: f64, band: &str) {
        qsy(e, mhz, band);
        e.settle_ft_drive(false);
    }

    /// The slider touched, then a band change brings the band's own higher level, and that is what
    /// the operator lowers and saves.
    #[test]
    fn a_drive_lowered_after_a_band_change_raised_it_lowers_every_level() {
        let (mut e, _) = banded();
        let mut form = Form::default();
        form.slide(&mut e, 0.30);
        go(&mut e, 7.074, "40m");
        assert_drive(&e, 0.64, "premise: 40 m's own");
        form.slide(&mut e, 0.36);
        form.save(&mut e, None);
        assert_never_above(&mut e, 0.36, "lowered from 0.64");
    }

    /// The same for everything else that sets the level between two moves of the slider, back on the
    /// same band included.
    #[test]
    fn a_drive_lowered_after_anything_else_raised_it_lowers_every_level() {
        type Raise = fn(&mut Engine);
        let raises: [(&str, Raise); 7] = [
            ("another window's slider", |e| e.set_tx_level(0.64)),
            ("away and back", |e| {
                go(e, 7.074, "40m");
                go(e, 14.074, "20m");
                e.set_tx_level(0.64);
            }),
            ("another FT mode", |e| {
                let id = e.settings.active_radio;
                let p = e.settings.radios.iter_mut().find(|p| p.id == id);
                p.unwrap().remember_ft_drive("20m", "FT4", 0.64);
                e.set_tier(Tier::Ft4);
                e.settle_ft_drive(false);
            }),
            ("another screen", |e| {
                e.settings.operating_mode = OperatingMode::Phone;
                e.settle_ft_drive(false);
                e.set_tx_level(0.64);
            }),
            ("the radio's Edit", |e| {
                let id = e.settings.active_radio;
                edit_drive(e, id, 0.64);
            }),
            ("a named configuration", |e| {
                let mut saved = e.settings().clone();
                saved.tx_level = 0.64;
                e.apply_settings(saved);
            }),
            ("another radio and back", |e| {
                let first = e.settings.active_radio;
                let second = e.add_radio();
                e.set_active_radio(second);
                e.settle_ft_drive(false);
                e.set_active_radio(first);
                e.settle_ft_drive(false);
                e.set_tx_level(0.64);
            }),
        ];
        for (what, raise) in raises {
            let (mut e, _) = banded();
            let mut form = Form::default();
            form.slide(&mut e, 0.30);
            raise(&mut e);
            assert_drive(&e, 0.64, what);
            form.slide(&mut e, 0.36);
            form.save(&mut e, None);
            assert_never_above(&mut e, 0.36, what);
        }
    }

    /// Off the FT screens no level comes back with the band, and the band change still counts.
    #[test]
    fn a_band_change_on_phone_starts_the_comparison_again() {
        let (mut e, _) = banded();
        e.settings.operating_mode = OperatingMode::Phone;
        e.settle_ft_drive(false);
        let mut form = Form::default();
        form.slide(&mut e, 0.64);
        go(&mut e, 7.1, "40m");
        form.slide(&mut e, 0.36);
        form.save(&mut e, None);
        assert_never_above(&mut e, 0.36, "lowered from 0.64 on Phone");
    }

    /// One Save changes the band and lowers the Drive: the new band's own lower level stays, live
    /// and remembered, and the others come down.
    #[test]
    fn a_save_with_a_band_change_and_a_lower_drive_keeps_a_lower_level() {
        let (mut e, id) = banded();
        let mut form = Form::default();
        form.slide(&mut e, 0.16);
        form.save(&mut e, Some((50.313, "6m")));
        assert_drive(&e, 0.10, "6 m's own, at the Save");
        assert_eq!(landed(&e, id, "6m"), Some(0.10));
        assert_eq!(landed(&e, id, "6m/FT8"), Some(0.10));
        assert_eq!(landed(&e, id, "40m/FT8"), Some(0.16));
        assert_eq!(landed(&e, id, "15m"), Some(0.16));
        assert_never_above(&mut e, 0.16, "after the Save");
    }

    /// Lowered, then a band change brings a higher level before the Save: the lower one counts, and
    /// the drive the radio keys at comes down with it.
    #[test]
    fn a_drive_lowered_before_a_band_change_counts_at_the_save() {
        let (mut e, _) = banded();
        let mut form = Form::default();
        form.slide(&mut e, 0.20);
        go(&mut e, 7.074, "40m");
        assert_drive(&e, 0.64, "premise: 40 m's own");
        form.save(&mut e, None);
        assert_drive(&e, 0.20, "the radio's own drive, at once");
        assert_never_above(&mut e, 0.20, "after the Save");
    }

    /// Two Settings forms open on the station: the one that moved last does not hide the lowering
    /// saved in the other.
    #[test]
    fn two_forms_open_never_leave_a_level_above_the_lower_one_saved() {
        let (mut e, _) = banded();
        let (mut a, mut b) = (Form::default(), Form::default());
        a.slide(&mut e, 0.20);
        b.slide(&mut e, 0.22);
        a.save(&mut e, None);
        assert_never_above(&mut e, 0.20, "the first form's Save");

        let (mut e, _) = banded();
        let (mut a, mut b) = (Form::default(), Form::default());
        a.slide(&mut e, 0.90);
        b.slide(&mut e, 0.36);
        b.save(&mut e, None);
        assert_never_above(&mut e, 0.36, "the second form's Save");
        a.save(&mut e, None);
        assert_never_above(&mut e, 0.36, "then the first's");
    }

    /// The station restarted between the slider and the Save cannot tell raised from lowered, so
    /// nothing stays above the Drive saved.
    #[test]
    fn a_save_after_a_restart_leaves_nothing_above_the_drive_saved() {
        for left in [0.16, 0.36] {
            let (mut e, _) = banded();
            let mut form = Form::default();
            form.slide(&mut e, left);
            let saved = serde_json::to_string(e.settings()).unwrap();
            let mut e = Engine::with_settings(serde_json::from_str(&saved).unwrap());
            form.save(&mut e, None);
            assert_never_above(&mut e, left, "after the restart");
        }
    }

    /// Raised over the whole move, by way of a higher and a lower level, and saved twice: no other
    /// level moves.
    #[test]
    fn a_drive_raised_in_the_form_lowers_and_restores_nothing() {
        let (mut e, id) = banded();
        let mut want = memory(&e, id);
        want.insert("20m".into(), 0.55);
        want.insert("20m/FT8".into(), 0.55);
        let mut form = Form::default();
        for level in [0.90, 0.20, 0.55] {
            form.slide(&mut e, level);
        }
        form.save(&mut e, None);
        form.save(&mut e, None);
        assert_eq!(memory(&e, id), want);
        assert_drive(&e, 0.55, "the Drive raised");
    }

    /// Lowered, saved, and saved again; and a Save with the slider never moved.
    #[test]
    fn a_second_save_and_a_save_with_no_move_change_nothing() {
        let (mut e, id) = banded();
        let mut form = Form::default();
        form.save(&mut e, None);
        assert_eq!(landed(&e, id, "15m"), Some(0.80), "never moved");
        form.slide(&mut e, 0.16);
        form.save(&mut e, None);
        let lowered = memory(&e, id);
        assert_eq!(landed(&e, id, "15m"), Some(0.16));
        form.save(&mut e, None);
        assert_eq!(memory(&e, id), lowered);
    }

    /// A save of something else between two moves of the slider is no new start.
    #[test]
    fn a_save_of_something_else_does_not_hide_a_lowering() {
        let (mut e, _) = banded();
        go(&mut e, 7.074, "40m");
        let mut form = Form::default();
        form.slide(&mut e, 0.36);
        let settings = e.settings().clone();
        e.apply_settings(settings);
        form.slide(&mut e, 0.40);
        form.save(&mut e, None);
        assert_never_above(&mut e, 0.40, "lowered from 0.64");
    }

    /// The same Save sent twice, as a double press sends it: the second changes nothing, after a
    /// raise and after a lowering.
    #[test]
    fn the_same_save_sent_again_changes_nothing() {
        for left in [0.55, 0.16] {
            let (mut e, id) = banded();
            e.set_tx_level_in_settings(left, "form", true);
            e.save_drive_edit(left, "form", id);
            let once = memory(&e, id);
            assert_eq!(
                landed(&e, id, "15m"),
                Some(if left < 0.25 { left } else { 0.80 })
            );
            e.save_drive_edit(left, "form", id);
            assert_eq!(memory(&e, id), once);
            assert_drive(&e, left, "the drive saved");
        }
    }

    /// The slider's last move never reached the station, or the run ended before it did: the level
    /// the Save names is the one that counts.
    #[test]
    fn a_save_goes_by_the_level_it_names_not_the_last_move_heard() {
        let (mut e, id) = banded();
        e.set_tx_level_in_settings(0.30, "form", true);
        e.save_drive_edit(0.16, "form", id);
        assert_drive(&e, 0.16, "at once");
        assert_never_above(&mut e, 0.16, "the last move was lost");

        let (mut e, id) = banded();
        e.set_tx_level_in_settings(0.30, "form", true);
        go(&mut e, 7.074, "40m");
        e.save_drive_edit(0.36, "form", id);
        assert_never_above(&mut e, 0.36, "lost after a band change");
    }

    /// Raised, then a band with a lower level of its own before the Save: it is not raised, and no
    /// pick is recorded there. The band change came last, so the louder bands come down.
    #[test]
    fn a_save_never_raises_the_band_the_radio_is_on() {
        let (mut e, id) = banded();
        e.set_tx_level_in_settings(0.55, "form", true);
        go(&mut e, 50.313, "6m");
        let mut want = memory(&e, id);
        want.values_mut().for_each(|l| *l = l.min(0.55));
        e.save_drive_edit(0.55, "form", id);
        assert_drive(&e, 0.10, "6 m's own");
        assert_eq!(memory(&e, id), want);
    }

    /// The radio changed between the slider and the Save: the Save is the radio's it names, and the
    /// one now in use keeps its drive and its levels.
    #[test]
    fn a_save_lowers_the_radio_it_names_only() {
        let (mut e, first, second) = two_radios(0.60);
        set_levels(&mut e, first);
        set_levels(&mut e, second);
        e.set_tx_level_in_settings(0.20, "form", true);
        e.set_active_radio(second);
        e.settle_ft_drive(false);
        let (live, others) = (drive(&e), memory(&e, second));
        e.save_drive_edit(0.20, "form", first);
        assert_drive(&e, live, "the radio in use");
        assert_eq!(memory(&e, second), others);
        e.set_active_radio(first);
        e.settle_ft_drive(false);
        assert_never_above(&mut e, 0.20, "the radio saved");
    }

    /// An Edit of another radio is no new start for the radio in use.
    #[test]
    fn another_radios_edit_does_not_hide_a_lowering() {
        let (mut e, first, second) = two_radios(0.60);
        set_levels(&mut e, first);
        e.set_tx_level_in_settings(0.20, "form", true);
        edit_drive(&mut e, second, 0.40);
        e.set_tx_level_in_settings(0.30, "form", false);
        e.save_drive_edit(0.30, "form", first);
        assert_never_above(&mut e, 0.30, "lowered from 0.60");
    }

    /// Every band and FT mode at one level, so no change of place changes the drive.
    fn level_everywhere(level: f32) -> (Engine, u32, u32) {
        let (mut e, first, second) = two_radios(level);
        for p in &mut e.settings.radios {
            p.ft_drive.clear();
            for band in ["20m", "40m", "15m"] {
                p.remember_ft_drive(band, "FT8", 0.64);
            }
        }
        (e, first, second)
    }

    /// A change of band, mode, screen or radio ends the run though the drive stays what it was, also
    /// when the station is back where it was before the slider moves again.
    #[test]
    fn a_change_of_place_ends_the_run_though_the_drive_stays() {
        type Move = fn(&mut Engine, u32);
        let places: [(&str, Move); 6] = [
            ("another band and back", |e, _| {
                go(e, 7.074, "40m");
                go(e, 14.074, "20m");
            }),
            ("another mode and back", |e, _| {
                for tier in [Tier::Ft4, Tier::Ft8] {
                    e.set_tier(tier);
                    e.settle_ft_drive(false);
                }
            }),
            ("another screen and back", |e, _| {
                for section in [OperatingMode::Phone, OperatingMode::Digital] {
                    e.settings.operating_mode = section;
                    e.settle_ft_drive(false);
                }
            }),
            ("another radio and back", |e, second| {
                let first = e.settings.active_radio;
                for id in [second, first] {
                    e.set_active_radio(id);
                    e.settle_ft_drive(false);
                }
            }),
            ("another screen, before a tick", |e, _| {
                e.settings.operating_mode = OperatingMode::Phone;
            }),
            ("another band, before a tick", |e, _| qsy(e, 7.074, "40m")),
        ];
        for (what, change) in places {
            let (mut e, first, second) = level_everywhere(0.25);
            e.set_tx_level_in_settings(0.64, "form", true);
            change(&mut e, second);
            assert_drive(&e, 0.64, what);
            e.set_tx_level_in_settings(0.36, "form", false);
            e.save_drive_edit(0.36, "form", first);
            assert_never_above(&mut e, 0.36, what);
        }
    }

    /// A band change and a slider move there, both before a tick: the move begins a run of its own, so a
    /// later nudge up does not hide that it came down from the Drive the last band left.
    #[test]
    fn a_move_on_a_new_band_before_a_tick_begins_a_run_of_its_own() {
        let (mut e, first, _) = level_everywhere(0.25);
        e.set_tx_level_in_settings(0.64, "form", true);
        qsy(&mut e, 7.074, "40m");
        e.set_tx_level_in_settings(0.36, "form", false);
        e.settle_ft_drive(false);
        e.set_tx_level_in_settings(0.40, "form", false);
        e.save_drive_edit(0.40, "form", first);
        assert_never_above(&mut e, 0.40, "down from 0.64 on the new band");
    }

    /// What came before does not make a plain raise lower the other bands, where a Save or an Edit has
    /// settled it, or where it was another radio's or no change of the Drive at all.
    #[test]
    fn a_raise_leaves_the_louder_bands_whatever_was_settled_before_it() {
        type Steps = fn(&mut Engine, u32, u32);
        let cases: [(&str, Steps); 5] = [
            ("a move that came after its own form's Save", |e, id, _| {
                e.set_tx_level_in_settings(0.30, "a", true);
                e.save_drive_edit(0.30, "a", id);
                e.set_tx_level_in_settings(0.28, "a", false);
                e.set_tx_level_in_settings(0.35, "b", true);
                e.save_drive_edit(0.35, "b", id);
            }),
            ("a lowering an Edit has settled", |e, id, _| {
                e.set_tx_level_in_settings(0.10, "a", true);
                edit_drive(e, id, 0.15);
                go(e, 21.074, "15m");
                e.set_tx_level(0.90);
                go(e, 14.074, "20m");
                assert_drive(e, 0.10, "premise: 20 m's own");
                e.set_tx_level_in_settings(0.18, "b", true);
                e.save_drive_edit(0.18, "b", id);
            }),
            (
                "a Drive saved, turned down, and raised by an Edit",
                |e, id, _| {
                    e.set_tx_level_in_settings(0.50, "a", true);
                    e.save_drive_edit(0.50, "a", id);
                    e.set_tx_level(0.10);
                    edit_drive(e, id, 0.20);
                },
            ),
            (
                "an Edit of something else, the Drive not saved",
                |e, id, _| {
                    e.set_tx_level_in_settings(0.10, "a", true);
                    edit_drive(e, id, 0.10);
                },
            ),
            ("an Edit of another radio", |e, id, other| {
                e.set_tx_level_in_settings(0.36, "a", true);
                edit_drive(e, other, 0.05);
                e.save_drive_edit(0.36, "a", id);
            }),
        ];
        let mut lowered = Vec::new();
        for (what, steps) in cases {
            let (mut e, id) = loud(0.20, None);
            let other = e.add_radio();
            let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
            p.remember_ft_drive("15m", "FT8", 0.90);
            steps(&mut e, id, other);
            if landed(&e, id, "15m") != Some(0.90) {
                lowered.push(what);
            }
        }
        assert!(lowered.is_empty(), "15 m came down after: {lowered:?}");
    }

    /// The Save lowers what is remembered and adds nothing to it: a mode never driven on the band
    /// still is not.
    #[test]
    fn a_save_that_lowers_the_drive_records_no_pick() {
        let (mut e, id) = banded();
        e.set_tx_level_in_settings(0.20, "form", true);
        e.set_tier(Tier::Ft4);
        go(&mut e, 7.074, "40m");
        assert_drive(&e, 0.64, "premise: 40 m's own");
        let before = memory(&e, id);
        e.save_drive_edit(0.20, "form", id);
        assert_drive(&e, 0.20, "the drive");
        assert!(memory(&e, id).keys().eq(before.keys()));
    }

    /// A Save of a form that did not move last, or of a radio the run was not on, cannot be judged
    /// and lowers. The form that did move last is judged by every start since the last Save.
    #[test]
    fn only_the_form_and_radio_of_the_run_are_judged_by_it() {
        let (mut e, id) = banded();
        e.set_tx_level_in_settings(0.64, "a", true);
        e.set_tx_level_in_settings(0.90, "b", true);
        e.save_drive_edit(0.64, "a", id);
        assert_never_above(&mut e, 0.64, "another form moved last");

        let (mut e, id) = banded();
        e.set_tx_level_in_settings(0.16, "a", true);
        e.set_tx_level_in_settings(0.22, "b", true);
        e.save_drive_edit(0.22, "b", id);
        assert_never_above(&mut e, 0.22, "0.25 before the first window");

        let (mut e, _, second) = level_everywhere(0.25);
        e.set_tx_level_in_settings(0.36, "a", true);
        e.save_drive_edit(0.36, "a", second);
        assert_eq!(landed(&e, second, "15m"), Some(0.36), "another radio");
    }

    /// The radio in use on 20 m FT8 at `level`, 20 m and 15 m set to it by the operator, 40 m to
    /// `forty` (`None`: never visited).
    fn loud(level: f32, forty: Option<f32>) -> (Engine, u32) {
        let mut e = untouched_station(level);
        let id = e.settings.active_radio;
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.ft_drive.clear();
        p.remember_ft_drive("20m", "FT8", level);
        p.remember_ft_drive("15m", "FT8", level);
        if let Some(forty) = forty {
            p.remember_ft_drive("40m", "FT8", forty);
        }
        (e, id)
    }

    fn screen(e: &mut Engine, section: OperatingMode) {
        e.settings.operating_mode = section;
        e.settle_ft_drive(false);
    }

    fn mode(e: &mut Engine, tier: Tier) {
        e.set_tier(tier);
        e.settle_ft_drive(false);
    }

    /// The drive the radio in use keys at on 15 m FT8.
    fn keyed_on_15m(e: &mut Engine) -> f32 {
        e.settings.operating_mode = OperatingMode::Digital;
        mode(e, Tier::Ft8);
        go(e, 21.074, "15m");
        drive(e)
    }

    /// Lowered in Settings, something comes between, then a small nudge up and the Save: no band is
    /// left at the level from before.
    #[test]
    fn a_nudge_up_after_anything_came_between_does_not_hide_a_lowering() {
        type Between = fn(&mut Engine);
        let cases: [(&str, Option<f32>, Between); 7] = [
            ("nothing", Some(0.10), |_| {}),
            ("a band with a lower level of its own", Some(0.10), |e| {
                go(e, 7.074, "40m")
            }),
            ("a band never visited", None, |e| go(e, 7.074, "40m")),
            ("another FT mode", None, |e| mode(e, Tier::Ft4)),
            ("the Phone screen", None, |e| {
                screen(e, OperatingMode::Phone)
            }),
            ("the cockpit's own slider", None, |e| e.set_tx_level(0.21)),
            ("another Settings window's slider", None, |e| {
                Form::default().slide(e, 0.21)
            }),
        ];
        let mut left = Vec::new();
        for (what, forty, between) in cases {
            let (mut e, _) = loud(0.90, forty);
            let mut form = Form::default();
            form.slide(&mut e, 0.20);
            between(&mut e);
            form.slide(&mut e, 0.22);
            form.save(&mut e, None);
            let keyed = keyed_on_15m(&mut e);
            if keyed > 0.22 + 1e-6 {
                left.push(format!("{what}: 15 m keys at {keyed}"));
            }
        }
        assert!(
            left.is_empty(),
            "saved 0.22, down from 0.90: {}",
            left.join("; ")
        );

        // CONTROL: the band changes and there is no nudge.
        let (mut e, _) = loud(0.90, Some(0.10));
        let mut form = Form::default();
        form.slide(&mut e, 0.20);
        go(&mut e, 7.074, "40m");
        form.save(&mut e, None);
        assert_never_above(&mut e, 0.20, "no nudge");
    }

    /// Up, a band change, then down there. On a band first visited the slider came down from the level
    /// it carried there, so every level comes down. Raised on both bands, or on one, none does.
    #[test]
    fn a_net_raise_lowers_the_levels_only_if_the_slider_came_down_after_the_band_change() {
        let (mut e, id) = loud(0.20, None);
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.remember_ft_drive("15m", "FT8", 0.90);
        let fresh = e.settings().clone();
        let mut form = Form::default();
        form.slide(&mut e, 0.50);
        go(&mut e, 7.074, "40m");
        assert_drive(&e, 0.50, "premise: 40 m has no level of its own");
        form.slide(&mut e, 0.40);
        form.save(&mut e, None);
        assert_eq!(landed(&e, id, "20m/FT8"), Some(0.40), "was 0.50");
        assert_eq!(landed(&e, id, "15m/FT8"), Some(0.40), "was 0.90");
        assert_never_above(&mut e, 0.40, "down from 0.50 on 40 m");

        // 40 m has 0.30 of its own: a raise there too.
        let mut e = Engine::with_settings(fresh.clone());
        e.settle_ft_drive(false);
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.remember_ft_drive("40m", "FT8", 0.30);
        let mut form = Form::default();
        form.slide(&mut e, 0.50);
        go(&mut e, 7.074, "40m");
        assert_drive(&e, 0.30, "premise: 40 m's own");
        form.slide(&mut e, 0.40);
        form.save(&mut e, None);
        assert_eq!(landed(&e, id, "20m/FT8"), Some(0.50));
        assert_eq!(landed(&e, id, "15m/FT8"), Some(0.90));

        // No band change: one movement, up from 0.20.
        let mut e = Engine::with_settings(fresh);
        e.settle_ft_drive(false);
        let mut form = Form::default();
        form.slide(&mut e, 0.50);
        form.slide(&mut e, 0.40);
        form.save(&mut e, None);
        assert_eq!(landed(&e, id, "20m/FT8"), Some(0.40));
        assert_eq!(landed(&e, id, "15m/FT8"), Some(0.90));
    }

    /// One form left open over a change of band, of mode, of screen and of radio, nudged up after
    /// each. (Settings reads itself again when the radio changes: a new form.)
    #[test]
    fn many_changes_in_one_open_form_do_not_hide_a_lowering() {
        let (mut e, _) = loud(0.90, Some(0.10));
        let mut form = Form::default();
        form.slide(&mut e, 0.20);
        go(&mut e, 7.074, "40m");
        form.slide(&mut e, 0.12);
        mode(&mut e, Tier::Ft4);
        form.slide(&mut e, 0.13);
        screen(&mut e, OperatingMode::Phone);
        form.slide(&mut e, 0.14);
        go(&mut e, 14.2, "20m");
        form.slide(&mut e, 0.15);
        form.save(&mut e, None);
        assert_never_above(&mut e, 0.15, "band, mode, screen and band");

        // The same without that Save, away to another radio whose Drive is moved too, and back.
        for by_edit in [false, true] {
            let (mut e, first) = loud(0.90, Some(0.10));
            let second = e.add_radio();
            Form::default().slide(&mut e, 0.20);
            e.set_active_radio(second);
            e.settle_ft_drive(false);
            Form::default().slide(&mut e, 0.50);
            if by_edit {
                // Saved from there, in that radio's own Edit.
                edit_drive(&mut e, first, 0.22);
            }
            e.set_active_radio(first);
            e.settle_ft_drive(false);
            if !by_edit {
                let mut form = Form::default();
                form.slide(&mut e, 0.22);
                form.save(&mut e, None);
            }
            assert_never_above(&mut e, 0.22, "away to another radio and back");
        }
    }

    /// Settings closed with the slider moved and nothing saved: the drive before it still counts at
    /// the next Save of the Drive, whichever window saves it, and not after that one.
    #[test]
    fn a_form_closed_without_a_save_still_counts_until_the_next_save() {
        let (mut e, id) = loud(0.90, None);
        Form::default().slide(&mut e, 0.20);
        // Closed. A Save of something else in a new form says nothing about the Drive.
        Form::default().save(&mut e, None);
        assert_eq!(
            landed(&e, id, "15m"),
            Some(0.90),
            "only a Save of the Drive"
        );
        let mut form = Form::default();
        form.slide(&mut e, 0.22);
        form.save(&mut e, None);
        assert_never_above(&mut e, 0.22, "down from 0.90 over the two forms");

        // Saved, so forgotten: turned down on the FT screen since, and raised a little in Settings.
        let (mut e, id) = loud(0.90, None);
        let mut form = Form::default();
        form.slide(&mut e, 0.95);
        form.save(&mut e, None);
        e.set_tx_level(0.20);
        let mut form = Form::default();
        form.slide(&mut e, 0.22);
        form.save(&mut e, None);
        assert_eq!(landed(&e, id, "15m"), Some(0.90), "raised from 0.20");
        assert_drive(&e, 0.22, "the Drive raised");
    }

    /// Two windows, the station's own and one on another computer: a Save of a higher Drive in one
    /// does not hide what the other, still open, had lowered.
    #[test]
    fn a_save_in_another_window_does_not_hide_this_ones_lowering() {
        let (mut e, id) = loud(0.90, None);
        let (mut here, mut there) = (Form::default(), Form::default());
        here.slide(&mut e, 0.20);
        there.slide(&mut e, 0.95);
        there.save(&mut e, None);
        assert_eq!(landed(&e, id, "15m"), Some(0.90), "a raise, over both");
        e.set_tx_level(0.20);
        here.slide(&mut e, 0.22);
        here.save(&mut e, None);
        assert_never_above(&mut e, 0.22, "this window took it down from 0.90");
    }

    /// …nor when the other window, saved, is moved again before this one is.
    #[test]
    fn a_window_moved_again_after_its_save_does_not_hide_the_others_lowering() {
        let (mut e, _) = loud(0.90, None);
        let (mut here, mut there) = (Form::default(), Form::default());
        here.slide(&mut e, 0.20);
        there.slide(&mut e, 0.95);
        there.save(&mut e, None);
        e.set_tx_level(0.20);
        there.slide(&mut e, 0.21);
        here.slide(&mut e, 0.22);
        here.save(&mut e, None);
        assert_never_above(&mut e, 0.22, "this window took it down from 0.90");
    }

    /// The station restarts under an open form, which then nudges the slider: what came before is not
    /// known, so nothing stays above the Drive saved. CONTROL: a form opened after the restart starts
    /// from the Drive it finds, and what a closed one did before it is forgotten.
    #[test]
    fn a_nudge_up_after_a_restart_does_not_hide_a_lowering() {
        for (open, left) in [(true, 0.22), (false, 0.90)] {
            let (mut e, _) = loud(0.90, None);
            let mut form = Form::default();
            form.slide(&mut e, 0.20);
            let mut e = Engine::with_settings(e.settings().clone());
            e.settle_ft_drive(false);
            if !open {
                form = Form::default();
            }
            form.slide(&mut e, 0.22);
            form.save(&mut e, None);
            let keyed = keyed_on_15m(&mut e);
            assert!((keyed - left).abs() < 1e-6, "open {open}: {keyed}");
        }
    }

    /// Moves, landings, windows, radios, Edits, Saves and restarts in random orders, always the same
    /// ones. After a Save that brought a Drive down from where any of its slider's moves began,
    /// nothing stays above it; no Save raises anything or touches the other radio; a plain raise
    /// moves no other level.
    #[test]
    fn no_order_of_moves_and_saves_leaves_a_level_above_a_drive_lowered() {
        const BANDS: [(f64, &str); 4] = [
            (14.074, "20m"),
            (7.074, "40m"),
            (21.074, "15m"),
            (50.313, "6m"),
        ];
        struct Rng(u64);
        impl Rng {
            fn n(&mut self, n: u64) -> usize {
                self.0 ^= self.0 << 13;
                self.0 ^= self.0 >> 7;
                self.0 ^= self.0 << 17;
                (self.0 % n) as usize
            }
        }
        /// One open window: its form, the Drive when its slider first moved, and whether nothing
        /// but its own slider has happened since.
        #[derive(Default)]
        struct Window {
            form: Form,
            first: f32,
            plain: bool,
        }
        let (mut saves, mut lowered, mut raised, mut raises_that_lowered) = (0, 0, 0, 0);
        let mut faults: std::collections::BTreeMap<&str, (u32, String)> = Default::default();
        for seed in 1..=700u64 {
            let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let mut e = untouched_station(0.5);
            let a = e.settings.active_radio;
            let b = e.add_radio();
            for p in &mut e.settings.radios {
                p.ft_drive.clear();
                for (_, band) in BANDS {
                    let level = r.n(20) as f32 / 20.0;
                    match r.n(3) {
                        0 => p.remember_ft_drive(band, "FT8", level),
                        1 => p.land_ft_drive(band, level),
                        _ => {}
                    }
                }
            }
            let mut windows = [Window::default(), Window::default()];
            // The highest Drive a slider's first move found, per radio, since its Drive was saved.
            let mut high = std::collections::BTreeMap::from([(a, 0.0f32), (b, 0.0)]);
            let mut log = String::new();
            for _ in 0..24 {
                let level = r.n(20) as f32 / 20.0;
                let on = e.settings.active_radio;
                let other = if on == a { b } else { a };
                let w = r.n(2);
                let what = r.n(24);
                if what > 6 {
                    windows.iter_mut().for_each(|w| w.plain = false);
                }
                let mut fault = |what: &'static str, log: &str| {
                    faults.entry(what).or_insert((0, log.to_string())).0 += 1;
                };
                match what {
                    0..=6 => {
                        windows[1 - w].plain = false;
                        let live = drive(&e);
                        if windows[w].form.moved.is_none() {
                            windows[w].first = live;
                            windows[w].plain = high[&on] == 0.0;
                            high.insert(on, high[&on].max(live));
                        }
                        windows[w].form.slide(&mut e, level);
                        log += &format!("window {w} {live}->{level}; ");
                    }
                    7 | 8 => {
                        e.set_tx_level(level);
                        log += &format!("cockpit {level}; ");
                    }
                    9..=11 => {
                        let (mhz, band) = BANDS[r.n(4)];
                        go(&mut e, mhz, band);
                        log += &format!("{band} ({}); ", drive(&e));
                    }
                    12 | 13 => {
                        let tier = [Tier::Ft8, Tier::Ft4, Tier::Js8][r.n(3)];
                        let to = [OperatingMode::Digital, OperatingMode::Phone][r.n(2)];
                        mode(&mut e, tier);
                        screen(&mut e, to);
                        log += &format!("{to:?} {tier:?} ({}); ", drive(&e));
                    }
                    14 => {
                        e.set_active_radio(other);
                        e.settle_ft_drive(false);
                        windows = Default::default(); // Settings reads itself again
                        log += &format!("radio {other} ({}); ", drive(&e));
                    }
                    15 => {
                        windows[w] = Window::default();
                        log += &format!("window {w} closed; ");
                    }
                    16 => {
                        let mut settings = e.settings().clone();
                        settings.operating_mode = OperatingMode::Digital;
                        e = Engine::with_settings(settings);
                        mode(&mut e, Tier::Ft8);
                        high.values_mut().for_each(|h| *h = 0.0);
                        log += "restart; ";
                    }
                    17 | 18 => {
                        let p = e.settings.radios.iter().find(|p| p.id == other);
                        let was = p.unwrap().tx_level;
                        let (mine, live) = (memory(&e, on), drive(&e));
                        edit_drive(&mut e, other, level);
                        log += &format!("Edit of radio {other} {was}->{level}; ");
                        if (memory(&e, on), drive(&e)) != (mine, live) {
                            fault("an Edit touched the radio in use", &log);
                        }
                        if level != was {
                            let from = was.max(high.insert(other, 0.0).unwrap());
                            if level < from && memory(&e, other).values().any(|&l| l > level) {
                                fault("a level left above an Edit's lower Drive", &log);
                            }
                        }
                    }
                    _ => {
                        let Some(left) = windows[w].form.moved.as_ref().map(|m| m.1) else {
                            continue;
                        };
                        let (first, plain) = (windows[w].first, windows[w].plain);
                        let from = first.max(high.insert(on, 0.0).unwrap());
                        let (was, others, live) = (memory(&e, on), memory(&e, other), drive(&e));
                        windows[w].form.save(&mut e, None);
                        let now = memory(&e, on);
                        saves += 1;
                        log += &format!("window {w} SAVED {left}, down from {from}; ");
                        let up = |(at, l): (&String, &f32)| was.get(at).is_none_or(|w| l > w);
                        if drive(&e) > live || now.iter().any(up) {
                            fault("a Save raised or added a level", &log);
                        }
                        if memory(&e, other) != others {
                            fault("a Save touched the other radio", &log);
                        }
                        if left < from {
                            lowered += 1;
                            if drive(&e) > left || now.values().any(|&l| l > left) {
                                fault("a level left above a Drive lowered", &log);
                            }
                        } else {
                            raised += 1;
                            if now != was {
                                raises_that_lowered += 1;
                                if plain {
                                    fault("a plain raise moved another level", &log);
                                }
                            }
                        }
                    }
                }
            }
        }
        println!(
            "ORDERS: {saves} Saves, {lowered} of a Drive lowered, {raised} of one raised, \
             {raises_that_lowered} of those lowered a level all the same"
        );
        for (what, (n, order)) in &faults {
            println!("ORDERS: {what}: {n} times, e.g. {order}");
        }
        assert!(saves > 1000 && lowered > 300 && raised > 300, "the premise");
        assert!(faults.is_empty(), "{:?}", faults);
    }

    /// The slider pulled too high and back, and its last move never arrived: the Save's number is what
    /// the radio ends at, and nothing it remembers is above it. The same where the run had been at that
    /// very number and something else has set the Drive since. CONTROL: with the last move heard, a
    /// raise moves no other band's level.
    #[test]
    fn a_save_whose_last_move_was_lost_leaves_nothing_above_its_number() {
        type Then = fn(&mut Engine);
        let cases: [(&str, f32, Then); 4] = [
            ("still at the overshoot", 0.90, |_| {}),
            ("the cockpit's slider since", 0.25, |e| e.set_tx_level(0.90)),
            ("a louder band since", 0.25, |e| go(e, 21.074, "15m")),
            ("a backup restored since", 0.25, |e| {
                let mut backup = e.settings().clone();
                backup.tx_level = 0.90;
                backup.sync_active_from_flat();
                e.apply_replacement_settings(backup);
            }),
        ];
        for (what, heard, then) in cases {
            let (mut e, id) = loud(0.04, None);
            let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
            p.remember_ft_drive("15m", "FT8", 0.90);
            e.set_tx_level_in_settings(heard, "form", true);
            then(&mut e);
            e.save_drive_edit(0.25, "form", id);
            assert!(drive(&e) <= 0.25, "{what}: the Drive is {}", drive(&e));
            assert_never_above(&mut e, 0.25, what);
        }
        let (mut e, id) = loud(0.04, None);
        let p = e.settings.radios.iter_mut().find(|p| p.id == id).unwrap();
        p.remember_ft_drive("15m", "FT8", 0.90);
        e.set_tx_level_in_settings(0.90, "form", true);
        e.set_tx_level_in_settings(0.25, "form", false);
        e.save_drive_edit(0.25, "form", id);
        assert_eq!(landed(&e, id, "15m"), Some(0.90), "a plain raise");
    }

    /// Raised, and another band by the Save, on its own or in it: the Save cannot tell what the slider
    /// left there, and does the same whether or not a tick has seen the change.
    #[test]
    fn a_change_of_band_before_the_save_counts_with_and_without_a_tick() {
        for tick in [true, false] {
            let (mut e, _) = banded();
            e.set_tx_level_in_settings(0.36, "form", true);
            qsy(&mut e, 7.074, "40m");
            if tick {
                e.settle_ft_drive(false);
            }
            e.save_drive_edit(0.36, "form", e.settings().active_radio);
            assert_never_above(&mut e, 0.36, if tick { "a tick" } else { "no tick" });
        }
    }

    /// THE KNOWN CASE, accepted and not covered: one window lowers the Drive and closes with no Save,
    /// another saves an older, higher move before it has heard of that, and a small raise saved after it
    /// leaves the louder bands. CONTROL: without the other window's Save every level comes down.
    #[test]
    fn another_windows_save_of_an_older_move_forgets_a_lowering_never_saved() {
        for (other_saves, left) in [(true, 0.90), (false, 0.22)] {
            let (mut e, id) = loud(0.90, None);
            e.set_tx_level_in_settings(0.95, "a", true);
            e.set_tx_level_in_settings(0.20, "b", true);
            if other_saves {
                e.save_drive_edit(0.95, "a", id);
            }
            e.set_tx_level_in_settings(0.22, "c", true);
            e.save_drive_edit(0.22, "c", id);
            assert_drive(&e, 0.22, "the Drive saved");
            assert_eq!(landed(&e, id, "15m"), Some(left), "{other_saves}");
        }
    }

    /// Each radio's Drive, and every level it remembers.
    type Held = std::collections::BTreeMap<u32, (f32, std::collections::BTreeMap<String, f32>)>;

    fn held(e: &Engine) -> Held {
        let live = |id, own: f32| match id == e.settings.active_radio {
            true => own.max(e.settings.tx_level),
            false => own,
        };
        let radios = e.settings.radios.iter();
        radios
            .map(|p| (p.id, (live(p.id, p.tx_level), p.ft_drive.clone())))
            .collect()
    }

    /// One step of an order, as the promises see it.
    #[derive(Default)]
    struct Step {
        /// The radio a Save names, and the level.
        save: Option<(u32, f32)>,
        /// The radio whose Drive the step brought down, and to what: a Save or an Edit below the level
        /// that radio had when any run of slider moves began since its Drive was last saved, or a Save
        /// where that form's own move to the number saved is not the last thing that set the Drive.
        lowered: Option<(u32, f32)>,
        /// The levels the step may raise or add, and how far: a pick on an FT screen, a landing on a
        /// band with none, a raise of a band the radio only landed on.
        may: Vec<(u32, String, f32)>,
        /// A radio-loop tick: the radio in use, and the level it remembers for where it is.
        tick: Option<(u32, Option<f32>)>,
        keyed: bool,
    }

    /// The promises a step broke that took the station from `was` to `now`.
    fn broken(was: &Held, now: &Held, step: &Step) -> Vec<&'static str> {
        let rose = |id: &u32, at: &String, level: f32| {
            let before = was[id].1.get(at);
            before.is_none_or(|&before| level > before)
        };
        let levels = || {
            now.iter()
                .flat_map(|(id, (_, m))| m.iter().map(move |(at, &l)| (id, at, l)))
        };
        let any_rose = levels().any(|(id, at, l)| rose(id, at, l));
        let mut broken = Vec::new();
        if let Some((radio, level)) = step.save {
            if any_rose || now.iter().any(|(id, h)| h.0 > was[id].0) {
                broken.push("a Save raised a level");
            }
            if now.iter().any(|(id, h)| *id != radio && *h != was[id]) {
                broken.push("a Save touched another radio");
            }
            if now[&radio].0 > level {
                broken.push("the Drive is above the one saved");
            }
        }
        if let Some((radio, level)) = step.lowered {
            if now[&radio].1.values().any(|&l| l > level) {
                broken.push("a remembered level is above a Drive lowered");
            }
        }
        let allowed = |id: &u32, at: &String, level: f32| {
            let mut may = step.may.iter();
            may.any(|(i, a, most)| i == id && a == at && level <= *most)
        };
        if levels().any(|(id, at, l)| rose(id, at, l) && !allowed(id, at, l)) {
            broken.push("a level rose that nobody raised");
        }
        if let Some((radio, own)) = step.tick {
            if now[&radio].0 > own.unwrap_or(0.0).max(was[&radio].0) {
                broken.push("a tick brought back more than the band's own level");
            }
        }
        if step.keyed && now != was {
            broken.push("something changed while keyed");
        }
        broken
    }

    /// The judge of the orders below sees each promise broken, and none in a good step.
    #[test]
    fn each_broken_promise_is_seen() {
        let station = |drive: f32, own: f32, other: f32| {
            let radio = |drive, level| (drive, [("20m".to_string(), level)].into());
            Held::from([(0, radio(drive, own)), (1, radio(0.5, other))])
        };
        let was = station(0.5, 0.5, 0.5);
        let save = || Step {
            save: Some((0, 0.3)),
            lowered: Some((0, 0.3)),
            ..Step::default()
        };
        let good = station(0.3, 0.3, 0.5);
        assert_eq!(broken(&was, &good, &save()), Vec::<&str>::new());
        let may = |level| Step {
            may: vec![(0, "20m".into(), level)],
            ..Step::default()
        };
        assert_eq!(
            broken(&was, &station(0.6, 0.6, 0.5), &may(0.6)),
            Vec::<&str>::new()
        );
        let raise = Step {
            save: Some((0, 0.9)),
            ..may(0.6)
        };
        let tick = Step {
            tick: Some((0, Some(0.5))),
            ..Step::default()
        };
        let keyed = Step {
            keyed: true,
            ..Step::default()
        };
        for (now, step, want) in [
            (station(0.5, 0.6, 0.5), raise, "a Save raised a level"),
            (
                station(0.3, 0.3, 0.4),
                save(),
                "a Save touched another radio",
            ),
            (
                station(0.4, 0.3, 0.5),
                save(),
                "the Drive is above the one saved",
            ),
            (
                station(0.3, 0.4, 0.5),
                save(),
                "a remembered level is above a Drive lowered",
            ),
            (
                station(0.5, 0.6, 0.5),
                may(0.55),
                "a level rose that nobody raised",
            ),
            (
                station(0.6, 0.5, 0.5),
                tick,
                "a tick brought back more than the band's own level",
            ),
            (
                station(0.4, 0.5, 0.5),
                keyed,
                "something changed while keyed",
            ),
        ] {
            assert_eq!(broken(&was, &now, &step), [want]);
        }
    }

    /// One Settings window, and what its operator did there since its form loaded or was saved.
    #[derive(Clone)]
    struct Window {
        /// The form's name, once its slider has moved.
        form: Option<String>,
        /// The radio the form is of.
        radio: u32,
        /// Where the slider was left, and what the form shows: the last report it had, or the slider.
        left: f32,
        shown: f32,
        /// The number of its slider's last move.
        moved: u32,
        /// The highest Drive each radio had when a run of this window's began, since it was saved.
        before: std::collections::BTreeMap<u32, f32>,
    }

    /// A slider command on its way to the station.
    #[derive(Clone)]
    struct Sent {
        form: String,
        level: f32,
        first: bool,
        window: usize,
        /// Its place among all the moves the operator made.
        number: u32,
    }

    /// A run of slider moves nobody has saved: its radio, its window, the number of its first move, and
    /// the Drive before it.
    #[derive(Clone)]
    struct Unsaved {
        radio: u32,
        window: usize,
        number: u32,
        before: f32,
    }

    /// The station and its windows in one random order of steps.
    struct Order {
        e: Engine,
        windows: [Window; 3],
        /// The highest Drive each radio had when any run began, since its Drive was saved or Nexus
        /// started.
        high: std::collections::BTreeMap<u32, f32>,
        /// The form that made the run going on, where, and the level it is at. None once anything else
        /// set the Drive.
        run: Option<(String, DrivePlace, f32)>,
        on_the_way: Vec<Sent>,
        /// Where the dial of the radio not in use was moved to.
        dialled: Option<&'static str>,
        forms: u32,
        moves: u32,
        unsaved: Vec<Unsaved>,
        /// THE KNOWN CASE: the runs another window's Save has made the engine forget. That Save names
        /// a move older than the run, its form not having heard of it yet.
        forgotten: Vec<Unsaved>,
        log: String,
        faults: Vec<(&'static str, String)>,
    }

    impl Order {
        fn window(&self) -> Window {
            Window {
                form: None,
                radio: self.e.settings.active_radio,
                left: 0.0,
                shown: drive(&self.e),
                moved: 0,
                before: Default::default(),
            }
        }

        fn judge(&mut self, was: &Held, step: &Step) {
            for what in broken(was, &held(&self.e), step) {
                self.faults.push((what, self.log.clone()));
            }
        }

        /// The band and mode on an FT screen, by their names in the memory.
        fn ft_place(&self) -> Option<(String, String)> {
            let s = &self.e.settings;
            let mode = match self.e.app.tier() {
                Tier::Ft8 => "FT8",
                Tier::Ft4 => "FT4",
                _ => return None,
            };
            (s.operating_mode == OperatingMode::Digital)
                .then(|| (s.band.clone(), format!("{}/{mode}", s.band)))
        }

        /// What an operator's pick at `level` may raise: this band's level, on an FT screen.
        fn pick(&self, level: f32) -> Vec<(u32, String, f32)> {
            let on = self.e.settings.active_radio;
            let at = self.ft_place();
            at.into_iter()
                .flat_map(|(band, mode)| [(on, band, level), (on, mode, level)])
                .collect()
        }

        /// What a raise of radio `id`'s Drive may raise: `band`'s level, where the radio only landed.
        fn raise(&self, id: u32, band: &str, level: f32) -> Vec<(u32, String, f32)> {
            let levels = memory(&self.e, id);
            let picked = levels.keys().any(|k| k.starts_with(&format!("{band}/")));
            let landed = levels.contains_key(band) && !picked;
            let off_ft = id == self.e.settings.active_radio && self.ft_place().is_none();
            match landed && !off_ft {
                true => vec![(id, band.to_string(), level)],
                false => Vec::new(),
            }
        }

        /// The slider of window `w` moves: its command, not yet sent.
        fn slide(&mut self, w: usize, level: f32) -> Sent {
            let first = self.windows[w].form.is_none();
            if first {
                self.forms += 1;
                self.windows[w].form = Some(self.forms.to_string());
            }
            self.moves += 1;
            let window = &mut self.windows[w];
            (window.left, window.shown, window.moved) = (level, level, self.moves);
            Sent {
                form: window.form.clone().unwrap(),
                level,
                first,
                window: w,
                number: self.moves,
            }
        }

        fn deliver(&mut self, sent: &Sent) {
            let (was, on, live) = (held(&self.e), self.e.settings.active_radio, drive(&self.e));
            let here = self.e.drive_place();
            let goes_on = |(form, at, _): &(String, _, f32)| *form == sent.form && *at == here;
            if !self.run.as_ref().is_some_and(goes_on) {
                self.high.insert(on, self.high[&on].max(live));
                self.unsaved.push(Unsaved {
                    radio: on,
                    window: sent.window,
                    number: sent.number,
                    before: live,
                });
                let form = Some(&sent.form);
                for w in self.windows.iter_mut().filter(|w| w.form.as_ref() == form) {
                    let before = w.before.entry(on).or_insert(live);
                    *before = before.max(live);
                }
            }
            let may = self.pick(sent.level);
            self.e
                .set_tx_level_in_settings(sent.level, &sent.form, sent.first);
            self.run = Some((sent.form.clone(), here, sent.level));
            self.log += &format!("form {} {live}->{}; ", sent.form, sent.level);
            let step = Step {
                may,
                ..Step::default()
            };
            self.judge(&was, &step);
        }

        fn tick(&mut self, keyed: bool) {
            let (was, on, live) = (held(&self.e), self.e.settings.active_radio, drive(&self.e));
            let mut step = Step {
                keyed,
                ..Step::default()
            };
            let levels = &was[&on].1;
            let mut own = None;
            if let Some((band, mode)) = self.ft_place() {
                own = levels.get(&mode).or(levels.get(&band)).copied();
                if own.is_none() {
                    step.may.push((on, band, live));
                }
            }
            step.tick = Some((on, own));
            self.e.settle_ft_drive(keyed);
            let here = self.e.drive_place();
            self.run.take_if(|(_, at, _)| *at != here);
            self.log += &format!(
                "tick{} ({}); ",
                ["", " keyed"][keyed as usize],
                drive(&self.e)
            );
            self.judge(&was, &step);
        }

        /// The Drive of radio `id` was saved: what came before no longer counts.
        fn saved(&mut self, id: u32) {
            self.high.insert(id, 0.0);
            for w in &mut self.windows {
                w.before.remove(&id);
            }
            self.unsaved.retain(|run| run.radio != id);
            self.forgotten.retain(|run| run.radio != id);
        }

        /// The Save of radio `id` in window `w`, whose slider's last move was number `moved`.
        fn saved_in(&mut self, id: u32, w: usize, moved: u32) {
            let newer = |run: &&Unsaved| run.radio == id && run.number > moved;
            let left: Vec<_> = self.unsaved.iter().filter(newer).cloned().collect();
            self.saved(id);
            for run in left {
                if run.window == w {
                    self.high.insert(id, self.high[&id].max(run.before));
                    self.unsaved.push(run);
                } else {
                    self.forgotten.push(run);
                }
            }
        }

        /// Whether radio `id` at `level` is lowered only by the known case's account.
        fn known_case(&self, id: u32, level: f32) -> bool {
            let mut runs = self.forgotten.iter();
            runs.any(|run| run.radio == id && level < run.before)
        }
    }

    /// Every step an operator, a second window, a second radio, a restart or a bad link can take, in
    /// random orders that are always the same ones: no Save raises anything or touches another radio,
    /// the radio ends at or below the number saved, a Drive lowered leaves nothing remembered above it,
    /// a level rises only where the operator picks or lands, and nothing changes while keyed.
    ///
    /// Not promised, and not held here: a Drive lowered and never saved before Nexus closed is
    /// forgotten (`high` starts again at a restart); a slider command that arrives after its own Save
    /// is the operator's pick; and THE KNOWN CASE, counted by its name: one window lowers the Drive and
    /// closes with no Save, another that has not heard of it saves its older move, and a small raise
    /// saved after that leaves the other bands as they were. Commands of one window arrive in the order
    /// they were sent, or late: a Save overtaken by a later move of its own window is not tried.
    #[test]
    fn no_order_of_commands_leaves_anything_above_a_saved_drive() {
        const BANDS: [(f64, &str); 5] = [
            (14.074, "20m"),
            (7.074, "40m"),
            (21.074, "15m"),
            (50.313, "6m"),
            (28.074, "10m"),
        ];
        struct Rng(u64);
        impl Rng {
            fn n(&mut self, n: u64) -> usize {
                self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
                let mut z = self.0;
                z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
                z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
                ((z ^ (z >> 31)) % n) as usize
            }
        }
        let mut counts: std::collections::BTreeMap<&str, u32> = Default::default();
        let mut count = |what| *counts.entry(what).or_default() += 1;
        let mut faults: std::collections::BTreeMap<&str, (u32, String)> = Default::default();
        for seed in 1..=1500u64 {
            let mut r = Rng(seed.wrapping_mul(0xD6E8_FEB8_6659_FD93));
            let mut e = untouched_station(0.5);
            let a = e.settings.active_radio;
            let b = e.add_radio();
            for p in &mut e.settings.radios {
                p.ft_drive.clear();
                for (_, band) in &BANDS[..4] {
                    let level = r.n(20) as f32 / 20.0;
                    match r.n(4) {
                        0 | 1 => p.remember_ft_drive(band, "FT8", level),
                        2 => p.land_ft_drive(band, level),
                        _ => {}
                    }
                }
            }
            let window = Window {
                form: None,
                radio: a,
                left: 0.0,
                shown: 0.5,
                moved: 0,
                before: Default::default(),
            };
            let mut o = Order {
                e,
                windows: [window.clone(), window.clone(), window],
                high: [(a, 0.0), (b, 0.0)].into(),
                run: None,
                on_the_way: Vec::new(),
                dialled: None,
                forms: 0,
                moves: 0,
                unsaved: Vec::new(),
                forgotten: Vec::new(),
                log: String::new(),
                faults: Vec::new(),
            };
            for _ in 0..40 {
                let level = r.n(20) as f32 / 20.0;
                let on = o.e.settings.active_radio;
                let other = if on == a { b } else { a };
                let w = r.n(3);
                let (was, live) = (held(&o.e), drive(&o.e));
                let mut step = Step::default();
                match r.n(38) {
                    0..=9 => {
                        let sent = o.slide(w, level);
                        match r.n(9) {
                            0 => {
                                count("moves lost");
                                o.log += &format!("form {} ->{level} LOST; ", sent.form);
                            }
                            1 => {
                                count("moves late");
                                o.log += &format!("form {} ->{level} on its way; ", sent.form);
                                o.on_the_way.push(sent);
                            }
                            2 => {
                                count("moves doubled");
                                o.deliver(&sent);
                                o.deliver(&sent);
                            }
                            _ => o.deliver(&sent),
                        }
                    }
                    10 | 11 if !o.on_the_way.is_empty() => {
                        let sent = o.on_the_way.remove(r.n(o.on_the_way.len() as u64));
                        o.log += "late: ";
                        o.deliver(&sent);
                    }
                    10..=13 => {
                        step.may = o.pick(level);
                        o.e.set_tx_level(level);
                        o.run = None;
                        o.log += &format!("cockpit {level}; ");
                        o.judge(&was, &step);
                    }
                    14..=17 => {
                        let (mhz, band) = BANDS[r.n(5)];
                        qsy(&mut o.e, mhz, band);
                        o.log += &format!("{band}; ");
                        o.judge(&was, &step);
                    }
                    18..=20 => {
                        o.e.set_tier([Tier::Ft8, Tier::Ft4, Tier::Js8][r.n(3)]);
                        let screens = [OperatingMode::Digital, OperatingMode::Phone];
                        o.e.settings.operating_mode = screens[r.n(3) / 2];
                        let s = &o.e.settings;
                        o.log += &format!("{:?} {:?}; ", s.operating_mode, o.e.app.tier());
                        o.judge(&was, &step);
                    }
                    21 | 22 => {
                        let last = &o.e.settings.radios.iter().find(|p| p.id == other);
                        let last = last.unwrap().last_band.clone();
                        let band = o.dialled.take().map_or(last, str::to_string);
                        o.e.set_active_radio(other);
                        assert_eq!(o.e.settings.active_radio, other, "premise: switched");
                        if !band.is_empty() {
                            assert_eq!(o.e.settings.band, band, "premise: where it was left");
                        }
                        // The loop watches only the radio not in use.
                        o.e.forget_radio_live(other);
                        o.log += &format!("radio {other}; ");
                        o.judge(&was, &step);
                        // Settings reads itself again; now and then a move or a Save is quicker.
                        if r.n(4) != 0 {
                            o.windows = std::array::from_fn(|_| o.window());
                        }
                    }
                    23 | 24 => {
                        o.windows[w] = o.window();
                        o.log += &format!("window {w} closed; ");
                    }
                    25 => {
                        let json = serde_json::to_string(o.e.settings()).unwrap();
                        let mut s: Settings = serde_json::from_str(&json).unwrap();
                        s.operating_mode = OperatingMode::Digital;
                        o.e = Engine::with_settings(s);
                        o.e.set_tier(Tier::Ft8);
                        o.run = None;
                        o.dialled = None;
                        o.on_the_way.clear();
                        o.unsaved.clear();
                        o.forgotten.clear();
                        o.high = [(a, 0.0), (b, 0.0)].into();
                        let kept = r.n(2) == 0;
                        if !kept {
                            o.windows = std::array::from_fn(|_| o.window());
                        }
                        o.log += &format!("restart, windows open: {kept}; ");
                        o.judge(&was, &step);
                    }
                    26 | 27 => {
                        let id = if r.n(3) == 0 { on } else { other };
                        let p = o.e.settings.radios.iter().find(|p| p.id == id).unwrap();
                        let (had, last) = (p.tx_level, p.last_band.clone());
                        let mut band = o.dialled.map_or(last, str::to_string);
                        if id == on || band.is_empty() {
                            band = o.e.settings.band.clone();
                        }
                        if level > had {
                            step.may = o.raise(id, &band, level);
                        }
                        edit_drive(&mut o.e, id, level);
                        o.log += &format!("Edit of radio {id} on {band} {had}->{level}; ");
                        if level != had {
                            if level < o.high[&id].max(had) {
                                step.lowered = Some((id, level));
                            } else if o.known_case(id, level) {
                                count("the known case");
                            }
                            o.saved(id);
                            if id == on {
                                o.run = None;
                            }
                        }
                        o.judge(&was, &step);
                    }
                    28 => {
                        let mut s = o.e.settings().clone();
                        s.tx_level = level;
                        if r.n(2) == 0 {
                            let (mhz, band) = BANDS[r.n(5)];
                            s.dial_mhz = mhz;
                            s.band = band.into();
                        }
                        if level > live {
                            step.may = o.raise(on, &s.band, level);
                        }
                        o.log += &format!("configuration {live}->{level} {}; ", s.band);
                        o.e.apply_settings(s);
                        if level != live {
                            o.run = None;
                        }
                        o.windows[w] = o.window();
                        o.judge(&was, &step);
                    }
                    29 => {
                        let (mhz, band) = BANDS[r.n(5)];
                        o.e.observe_radio_freq(other, (mhz * 1e6) as u64);
                        o.dialled = Some(band);
                        o.log += &format!("radio {other}'s own dial to {band}; ");
                        o.judge(&was, &step);
                    }
                    _ => {
                        let Some(form) = o.windows[w].form.clone() else {
                            continue;
                        };
                        let mut s = o.e.settings().clone();
                        if r.n(4) == 0 {
                            let (mhz, band) = BANDS[r.n(5)];
                            s.dial_mhz = mhz;
                            s.band = band.into();
                            o.log += &format!("a Save with {band}; ");
                        }
                        o.e.apply_settings(s);
                        o.judge(&was, &step);
                        if r.n(2) == 0 {
                            o.tick(false);
                        }
                        let mut window = o.window();
                        std::mem::swap(&mut window, &mut o.windows[w]);
                        // The lower of where the slider was left and what the form shows.
                        let (radio, level) = (window.radio, window.left.min(window.shown));
                        let before = window.before.get(&radio).copied().unwrap_or(0.0);
                        let from = before.max(o.high[&radio]);
                        count("Saves");
                        let ended = Some((form.clone(), o.e.drive_place(), level));
                        let in_use = radio == o.e.settings.active_radio;
                        if level < from || o.run != ended || !in_use {
                            count("Saves that had to lower");
                            step.lowered = Some((radio, level));
                        } else if o.known_case(radio, level) {
                            count("the known case");
                        }
                        step.save = Some((radio, level));
                        let was = held(&o.e);
                        for _ in 0..1 + (r.n(5) == 0) as u32 {
                            o.e.save_drive_edit(level, &form, radio);
                        }
                        o.log +=
                            &format!("form {form} SAVED {level} on radio {radio}, from {from}; ");
                        if step.lowered.is_none() && held(&o.e)[&radio].1 == was[&radio].1 {
                            count("raises that moved nothing");
                        }
                        o.judge(&was, &step);
                        o.saved_in(radio, w, window.moved);
                        if in_use {
                            o.run = None;
                        }
                        // A move made while the Save's word is on its way is a new form's, and
                        // arrives after it.
                        if r.n(6) == 0 {
                            count("moves during a Save");
                            let sent = o.slide(w, r.n(20) as f32 / 20.0);
                            o.deliver(&sent);
                        }
                    }
                }
                if r.n(5) != 0 {
                    o.tick(r.n(6) == 0);
                }
                // The station's report reaches a form at its own pace.
                let live = drive(&o.e);
                for w in &mut o.windows {
                    if r.n(2) == 0 {
                        w.shown = live;
                    }
                }
            }
            for (what, order) in o.faults {
                let f = faults.entry(what).or_insert((0, order.clone()));
                f.0 += 1;
                if order.len() < f.1.len() {
                    f.1 = order;
                }
            }
        }
        println!("ORDERS: {counts:?}");
        for (what, (n, order)) in &faults {
            println!("ORDERS: {what}: {n} times, shortest: {order}");
        }
        for (what, least) in [
            ("Saves", 3000),
            ("Saves that had to lower", 1000),
            ("raises that moved nothing", 300),
            ("moves lost", 300),
            ("moves late", 300),
            ("moves doubled", 300),
            ("moves during a Save", 300),
        ] {
            let n = counts.get(what).copied().unwrap_or(0);
            assert!(n > least, "premise: {what}: {n}");
        }
        let known = counts.get("the known case").copied().unwrap_or(0);
        assert!((1..60).contains(&known), "the known case is rare: {known}");
        assert!(faults.is_empty(), "{:?}", faults.keys());
    }
}
