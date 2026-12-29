//! A saved serial port that Windows renumbered, found again by what the device is.
//!
//! # The problem
//!
//! Every port setting is saved as a bare name (`COM5`). Windows hands a USB serial device a new
//! number when it moves to another USB socket or hub, when its driver is reinstalled, and now and
//! then after an update's restart, so a station that worked yesterday can open on a port that no
//! longer exists. The radio loop already follows a moved CAT port within a session, from a memory
//! of the port's USB identity that dies with the process; an update is a restart, so that memory
//! is gone exactly when the renumbering happens.
//!
//! # What this does
//!
//! Beside the names, [`Settings::port_identities`] keeps what each saved port was when Nexus last
//! saw it ([`PortIdentity`]: VID, PID, USB serial number, product, and the interface number that
//! tells a CP2105's Enhanced port from its Standard one). At launch, before the radio loop or any
//! keyer opens anything, [`Settings::follow_moved_ports`] looks at every port setting:
//!
//! * **The saved port is here:** nothing moves, whatever else is plugged in. "The serial port you
//!   choose is the one Nexus opens" (1.19.0): following never overrides a port that exists. Its
//!   identity is refreshed from the device now at that name.
//! * **It is gone, and exactly one present port is that device** by its own serial number, and
//!   by interface number on a multi-port chip ([`crate::serial_port::refind`]): every setting naming the old port is
//!   moved to the new name, and the operator is told in words.
//! * **It is gone, and the match is ambiguous or absent:** nothing is guessed. The words say the
//!   port is not on this computer and list the ports that are.
//!
//! # Transmit safety
//!
//! A PTT, CW-key or FSK port is a keying line: opening one raises its control lines. This module
//! opens nothing; it only rewrites names, and only at launch (and the identity capture at a
//! Settings save, which only reads the enumeration). The keying code opens the new name the same
//! way it would have opened the old one, with every hold-low, watchdog and licence gate in place.
//! A follow onto a name another port setting already uses is refused, so two settings never end
//! up on one port because of this.

use super::Settings;
use crate::serial_port::{refind, same_port, PortIdentity, PresentPort, Refound};

/// What a launch's look at the port settings found ([`Settings::follow_moved_ports`]).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct PortFollow {
    /// The settings changed (a port followed, or an identity remembered or forgotten): save them.
    pub changed: bool,
    /// One sentence per port followed, for the operator.
    pub followed: Vec<String>,
    /// One sentence per saved port that is not here and was not followed, for the log.
    pub missing: Vec<String>,
    /// The active radio's CAT port, when it is one of `missing`: its sentence, for the CAT status
    /// when the launch's connect fails.
    pub cat_missing: Option<String>,
    /// One sentence per saved port that is here but is now another device (another serial
    /// number), or another port of the same device (another interface of a dual-port chip whose
    /// two halves swapped numbers), for the log: it is opened as chosen, never followed, but worth
    /// a line when the radio stops answering.
    pub replaced: Vec<String>,
    /// The ones of `replaced` that are the active radio's CAT port or a port that keys (its PTT
    /// port, the CW keyline, the WinKeyer, the FSK keyline): for the launch's CAT status, so the
    /// operator sees them on screen and not only in the log. A keying port that is another device
    /// now keys that device, and CAT can connect while it does.
    pub shown_replaced: Vec<String>,
}

/// `Settings::port_identities`' reader, which never fails the file. The map is a cache Nexus
/// rebuilds from the USB enumeration at every launch, and a settings file that does not parse is
/// set aside whole and replaced by defaults (`Settings::load`): a damaged map (a hand edit, a
/// half-written entry, a shape from another build) must cost only itself. Each entry that is not
/// an identity is dropped, and a value that is not a map at all reads as empty, with one log
/// line saying so; a field an entry does not know is ignored, as everywhere in the settings.
pub(crate) fn tolerant_identities<'de, D>(
    d: D,
) -> Result<std::collections::BTreeMap<String, PortIdentity>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::Deserialize;
    let raw = serde_json::Value::deserialize(d)?;
    let mut out = std::collections::BTreeMap::new();
    let mut dropped = 0usize;
    match raw {
        serde_json::Value::Object(entries) => {
            for (port, v) in entries {
                match serde_json::from_value::<PortIdentity>(v) {
                    Ok(id) if !names_no_device(&id) => {
                        out.insert(port, id);
                    }
                    _ => dropped += 1,
                }
            }
        }
        serde_json::Value::Null => {}
        _ => dropped += 1,
    }
    if dropped > 0 {
        let said = format!(
            "forgot {dropped} unreadable serial-port identit{} in the settings; Nexus learns them \
             again from the ports plugged in",
            if dropped == 1 { "y" } else { "ies" }
        );
        eprintln!("tempo: {said}");
        tempo_core::applog::warn("settings_forgiven", &said);
    }
    Ok(out)
}

/// An entry that parsed only because every field defaults (`null`, `{}`) names no device.
fn names_no_device(id: &PortIdentity) -> bool {
    *id == PortIdentity::default()
}

/// Which setting a port belongs to, in the order a shared port is named by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum PortRole {
    Cat,
    Ptt,
    CwKey,
    WinKeyer,
    Fsk,
    Rotator,
    Amp,
}

impl PortRole {
    fn noun(self) -> &'static str {
        match self {
            PortRole::Cat => "Your radio",
            PortRole::Ptt => "Your PTT cable",
            PortRole::CwKey => "Your CW key cable",
            PortRole::WinKeyer => "Your WinKeyer",
            PortRole::Fsk => "Your FSK keying cable",
            PortRole::Rotator => "Your rotator",
            PortRole::Amp => "Your amplifier",
        }
    }
}

/// "COM5 isn't on this computer now. Ports here: COM3, COM7." The words for a saved port that is
/// gone, with the ports that are here, so the operator can pick theirs. `could_be` are the ports
/// that look like it when Nexus would not guess between them.
pub fn not_here_words(port: &str, present: &[PresentPort], could_be: &[String]) -> String {
    let here = if present.is_empty() {
        "none".to_string()
    } else {
        present
            .iter()
            .map(|p| p.name.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    };
    let mut words = format!("{port} isn't on this computer now. Ports here: {here}.");
    if could_be.len() > 1 {
        words.push_str(&format!(
            " More than one of them could be it ({}), so Nexus didn't guess: choose yours in \
             Settings.",
            could_be.join(", ")
        ));
    }
    words
}

/// The launch's CAT status with the port findings in front: the ports followed and the CAT or a
/// keying port now being another device, always (the operator must learn the name changed, and a port that
/// answers as another device is a surprise either way), and the CAT port's "isn't on this
/// computer" words only when the connect failed (`ok == Some(false)`), since a port that is gone
/// is why.
pub fn launch_cat_detail(notes: &PortFollow, ok: Option<bool>, detail: &str) -> String {
    let mut parts: Vec<&str> = notes.followed.iter().map(String::as_str).collect();
    parts.extend(notes.shown_replaced.iter().map(String::as_str));
    if ok == Some(false) {
        parts.extend(notes.cat_missing.as_deref());
    }
    parts.push(detail);
    parts
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Test CAT's words when the active radio's CAT serial port is not on this computer: `None` while
/// it is here (or `exists` holds its typed path), for a radio that does not reach CAT over a
/// serial port, and when the enumeration says nothing.
pub fn cat_port_not_here(
    s: &Settings,
    present: &[PresentPort],
    exists: impl Fn(&str) -> bool,
) -> Option<String> {
    let port = s.serial_port.trim();
    let serial_cat = conn_is_serial(&s.rig_conn, &s.rig_addr);
    if present.is_empty()
        || !serial_cat
        || !crate::settings::looks_like_serial_port(port)
        || present.iter().any(|p| same_port(&p.name, port))
        || exists(port)
    {
        return None;
    }
    let could_be = match s.identity_of(port).map(|id| refind(id, present)) {
        Some(Refound::Ambiguous(c)) => c,
        _ => Vec::new(),
    };
    Some(not_here_words(port, present, &could_be))
}

/// Does this connection reach CAT over a serial port?
fn conn_is_serial(conn: &str, addr: &str) -> bool {
    !crate::settings::rig_conn_is_network(conn, addr)
        && !crate::settings::rig_conn_is_omnirig(conn)
        && !crate::settings::rig_conn_is_icom_lan(conn)
        && !crate::settings::rig_conn_is_tci(conn)
}

impl super::RadioProfile {
    fn cat_is_serial(&self) -> bool {
        conn_is_serial(&self.rig_conn, &self.rig_addr)
    }
}

/// How many port settings each radio has in [`Settings::port_fields`] and
/// [`Settings::port_values`].
const PORTS_PER_RADIO: usize = 7;

/// One port setting of a save, by its permanent name ([`crate::serial_port::permanent_name_for`])
/// unless a port in `named` (the settings the save replaces) is it. Returns whether it changed.
///
/// `was` is what this same setting held before the save. When that is exactly the permanent name
/// the field's port has now, the field takes it back even though `named` holds the port: the save
/// only re-spelled a port saved by its permanent name as the `ttyUSB` it points at (the Setup
/// wizard's detected row and Auto-test, a typed kernel name). That learns no new name, so a saved
/// kernel name is still never rewritten.
fn name_permanently_if_new(
    field: &mut String,
    was: &str,
    named: &[(String, PortRole)],
    present: &[PresentPort],
    by_id: impl Fn(&str) -> Option<String>,
) -> bool {
    let name = crate::serial_port::permanent_name_for(field, present, by_id).filter(|n| n != field);
    let kept = name.as_deref() == Some(was.trim());
    if !kept && named.iter().any(|(n, _)| same_port(n, field)) {
        return false;
    }
    match name {
        Some(name) => {
            *field = name;
            true
        }
        None => false,
    }
}

impl Settings {
    /// Save a port picked or typed in this save by its permanent name where it has one (`by_id`,
    /// on Linux [`crate::serial_port::permanent_name`]: the `/dev/serial/by-id/` link of a
    /// `ttyUSBn`, under [`crate::serial_port::permanent_name_for`]'s rules), so a renumbering at the
    /// next boot cannot hand the setting to another device.
    ///
    /// Only a port that no port setting of `before` (the settings this save replaces) named. A
    /// saved port is never rewritten by a later save: after a reboot the saved `ttyUSB0` can be
    /// another device, the launch says so, and a save made then for anything else would cement
    /// that device under its permanent name, which no reboot puts right. The remembered identity
    /// cannot tell a right port from a wrong one here, because every launch remembers the device
    /// now at each saved name ([`Self::follow_moved_ports`]). A port saved by its kernel name
    /// moves to its permanent name when the operator picks it again. The other way round, a
    /// setting saved by its permanent name keeps it when this save names the `ttyUSB` that name
    /// points at now (the Setup wizard re-run, a typed kernel name): that only re-spells it.
    ///
    /// Rewrites names only; opens nothing. Returns whether a name changed.
    pub fn name_ports_permanently(
        &mut self,
        before: &Settings,
        present: &[PresentPort],
        by_id: impl Fn(&str) -> Option<String>,
    ) -> bool {
        let named = before.named_ports();
        // What each field held before, a radio's by its id (a radio added or removed in this
        // save shifts the others).
        let old = before.port_values();
        let flat = old.len() - before.radios.len() * PORTS_PER_RADIO;
        let mut was: Vec<String> = old[..flat].iter().map(|(_, v)| v.to_string()).collect();
        for r in &self.radios {
            match before.radios.iter().position(|b| b.id == r.id) {
                Some(i) => {
                    let at = flat + i * PORTS_PER_RADIO;
                    was.extend(
                        old[at..at + PORTS_PER_RADIO]
                            .iter()
                            .map(|(_, v)| v.to_string()),
                    );
                }
                None => was.extend(std::iter::repeat_n(String::new(), PORTS_PER_RADIO)),
            }
        }
        let mut changed = false;
        for ((_, field), was) in self.port_fields().into_iter().zip(&was) {
            changed |= name_permanently_if_new(field, was, &named, present, &by_id);
        }
        changed
    }

    /// [`Self::name_ports_permanently`] for one radio's edit (`update_radio_profile`: the radio's
    /// own Settings page and the Add-a-radio wizard), on the ports in `patch`, with `self` the
    /// settings the edit replaces and `id` the radio edited. The same rule: only a port no setting
    /// of `self` named, or one this radio's own setting held by its permanent name.
    pub fn name_patch_ports_permanently(
        &self,
        id: u32,
        patch: &mut crate::settings::RadioProfilePatch,
        present: &[PresentPort],
        by_id: impl Fn(&str) -> Option<String>,
    ) -> bool {
        let named = self.named_ports();
        let radio = self.radios.iter().find(|r| r.id == id);
        let was = |f: fn(&crate::settings::RadioProfile) -> &String| {
            radio.map(f).map(String::as_str).unwrap_or("")
        };
        let mut changed = false;
        for (field, was) in [
            (&mut patch.serial_port, was(|r| &r.serial_port)),
            (&mut patch.ptt_serial_port, was(|r| &r.ptt_serial_port)),
            (&mut patch.rotator_port, was(|r| &r.rotator_port)),
            (&mut patch.amp_port, was(|r| &r.amp_port)),
        ] {
            changed |= name_permanently_if_new(field, was, &named, present, &by_id);
        }
        changed
    }

    /// Every port setting, flat and per radio, with the role it plays.
    /// [`PORTS_PER_RADIO`] of them per radio, after the flat ones.
    fn port_fields(&mut self) -> Vec<(PortRole, &mut String)> {
        let mut out: Vec<(PortRole, &mut String)> = vec![
            (PortRole::Cat, &mut self.serial_port),
            (PortRole::Ptt, &mut self.ptt_serial_port),
            (PortRole::CwKey, &mut self.cw_key_port),
            (PortRole::WinKeyer, &mut self.winkeyer_port),
            (PortRole::Fsk, &mut self.rtty_fsk_port),
            (PortRole::Rotator, &mut self.rotator_port),
            (PortRole::Amp, &mut self.amp_port),
        ];
        for r in &mut self.radios {
            out.push((PortRole::Cat, &mut r.serial_port));
            out.push((PortRole::Ptt, &mut r.ptt_serial_port));
            out.push((PortRole::CwKey, &mut r.cw_key_port));
            out.push((PortRole::WinKeyer, &mut r.winkeyer_port));
            out.push((PortRole::Fsk, &mut r.rtty_fsk_port));
            out.push((PortRole::Rotator, &mut r.rotator_port));
            out.push((PortRole::Amp, &mut r.amp_port));
        }
        out
    }

    /// [`Self::port_fields`], read only. The two lists name the same fields in the same order
    /// (`the_two_port_lists_name_the_same_fields`).
    fn port_values(&self) -> Vec<(PortRole, &String)> {
        let mut out: Vec<(PortRole, &String)> = vec![
            (PortRole::Cat, &self.serial_port),
            (PortRole::Ptt, &self.ptt_serial_port),
            (PortRole::CwKey, &self.cw_key_port),
            (PortRole::WinKeyer, &self.winkeyer_port),
            (PortRole::Fsk, &self.rtty_fsk_port),
            (PortRole::Rotator, &self.rotator_port),
            (PortRole::Amp, &self.amp_port),
        ];
        for r in &self.radios {
            out.push((PortRole::Cat, &r.serial_port));
            out.push((PortRole::Ptt, &r.ptt_serial_port));
            out.push((PortRole::CwKey, &r.cw_key_port));
            out.push((PortRole::WinKeyer, &r.winkeyer_port));
            out.push((PortRole::Fsk, &r.rtty_fsk_port));
            out.push((PortRole::Rotator, &r.rotator_port));
            out.push((PortRole::Amp, &r.amp_port));
        }
        out
    }

    /// Every port name a setting uses other than `port` (however either is spelled): the PTT,
    /// CW-key, WinKeyer, FSK, rotator and amplifier ports, and every other radio's CAT port. The
    /// radio loop's in-session CAT follow never takes one of these
    /// (`tempo_audio::service`'s `alias_for`): a port another setting names is that setting's
    /// device, and CAT opened on a keying line can key it.
    pub fn port_names_besides(&self, port: &str) -> Vec<String> {
        self.named_ports()
            .into_iter()
            .map(|(n, _)| n)
            .filter(|n| !same_port(n, port))
            .collect()
    }

    /// The distinct port names the settings use (one spelling each, the first met), with the
    /// first role that names each.
    fn named_ports(&self) -> Vec<(String, PortRole)> {
        let mut names: Vec<(String, PortRole)> = Vec::new();
        for (role, field) in self.port_values() {
            let name = field.trim();
            if name.is_empty() {
                continue;
            }
            match names.iter_mut().find(|(n, _)| same_port(n, name)) {
                Some((_, r)) => *r = (*r).min(role),
                None => names.push((name.to_string(), role)),
            }
        }
        names
    }

    /// The identity saved for `port`, however its name is spelled.
    fn identity_of(&self, port: &str) -> Option<&PortIdentity> {
        self.port_identities
            .iter()
            .find(|(k, _)| same_port(k, port))
            .map(|(_, id)| id)
    }

    /// The radio already set up on the device at `port`: the one whose CAT port was that device
    /// when Nexus last saw it, wherever it is plugged in now. By the device's own serial number;
    /// without one, only while it still sits at the saved port and looks the same. Reads
    /// `present` only; opens nothing and changes nothing. `usb_model` is the Hamlib model USB
    /// names there, if any.
    pub fn radio_on(
        &self,
        port: &str,
        usb_model: Option<u32>,
        present: &[PresentPort],
    ) -> Option<&super::RadioProfile> {
        self.radios.iter().find(|r| {
            // USB names another model: another radio, whatever else looks the same.
            if usb_model.is_some_and(|m| r.rig_model != 0 && r.rig_model != m) {
                return false;
            }
            let saved = r.serial_port.trim();
            let Some(was) = self.identity_of(saved).filter(|_| r.cat_is_serial()) else {
                return false;
            };
            match refind(was, present) {
                Refound::At(now) => same_port(&now, port),
                _ => {
                    same_port(saved, port)
                        && present
                            .iter()
                            .any(|p| same_port(&p.name, port) && p.identity.as_ref() == Some(was))
                }
            }
        })
    }

    /// Is the device at `port` one a setting already names: a radio's CAT or PTT port, a keyer, a
    /// rotator, an amplifier? Judged as [`Self::radio_on`] does; a saved port whose device Nexus
    /// has never seen counts by its name alone. Reads `present` only; opens nothing.
    pub fn device_in_use(&self, port: &str, present: &[PresentPort]) -> bool {
        self.named_ports().iter().any(|(saved, _)| {
            let Some(was) = self.identity_of(saved) else {
                return same_port(saved, port);
            };
            match refind(was, present) {
                Refound::At(now) => same_port(&now, port),
                _ => {
                    same_port(saved, port)
                        && present
                            .iter()
                            .any(|p| same_port(&p.name, port) && p.identity.as_ref() == Some(was))
                }
            }
        })
    }

    /// Remember the identity of every port setting whose port is here now, and forget the ones no
    /// setting names any more. Reads `present` only; opens nothing. Returns whether the map
    /// changed. An empty `present` (no enumeration, or it failed) says nothing and changes
    /// nothing.
    pub fn remember_present_ports(&mut self, present: &[PresentPort]) -> bool {
        if present.is_empty() {
            return false;
        }
        let names = self.named_ports();
        let before = self.port_identities.clone();
        self.port_identities
            .retain(|k, _| names.iter().any(|(n, _)| same_port(n, k)));
        for (name, _) in &names {
            let Some(id) = present
                .iter()
                .find(|p| same_port(&p.name, name))
                .and_then(|p| p.identity.clone())
            else {
                continue;
            };
            self.port_identities.retain(|k, _| !same_port(k, name));
            self.port_identities.insert(name.clone(), id);
        }
        self.port_identities != before
    }

    /// The launch's look at the port settings (this module's header): follow a saved port that is
    /// gone to the one present port that is unambiguously its device, say so, and otherwise
    /// guess nothing. `exists` is the filesystem's answer for a typed path the enumeration cannot
    /// list (a virtual port another program makes); a port it holds is here. An empty `present`
    /// says nothing and changes nothing.
    pub fn follow_moved_ports(
        &mut self,
        present: &[PresentPort],
        exists: impl Fn(&str) -> bool,
    ) -> PortFollow {
        let mut out = PortFollow::default();
        if present.is_empty() {
            return out;
        }
        let names = self.named_ports();
        let cat = self.serial_port.trim().to_string();
        let shown: Vec<String> = [
            &self.serial_port,
            &self.ptt_serial_port,
            &self.cw_key_port,
            &self.winkeyer_port,
            &self.rtty_fsk_port,
        ]
        .into_iter()
        .map(|p| p.trim().to_string())
        .collect();
        let mut moves: Vec<(String, String)> = Vec::new();
        for (name, role) in &names {
            if let Some(here) = present.iter().find(|p| same_port(&p.name, name)) {
                let was = self.identity_of(name);
                let now = here.identity.as_ref();
                let words = match (was, now) {
                    (Some(was), Some(now)) if was.serial_key().is_some() => {
                        if now.serial_key() != was.serial_key() {
                            Some(format!(
                                "{name} is a different USB device now than when Nexus last saw \
                                 it; Nexus opens {name} as you chose."
                            ))
                        } else if let (Some(w), Some(n)) = (was.interface, now.interface) {
                            // The same chip, another of its ports: a dual-port bridge (the
                            // FTDX101's and FT-891's CP2105) whose two halves swapped numbers.
                            (w != n).then(|| {
                                format!(
                                    "{name} is now port {} of the same USB device, not port {} as \
                                     when Nexus last saw it; Nexus opens {name} as you chose.",
                                    u16::from(n) + 1,
                                    u16::from(w) + 1
                                )
                            })
                        } else {
                            None
                        }
                    }
                    _ => None,
                };
                if let Some(words) = words {
                    if shown.iter().any(|p| same_port(name, p)) {
                        out.shown_replaced.push(words.clone());
                    }
                    out.replaced.push(words);
                }
                continue;
            }
            if exists(name) {
                continue;
            }
            let found = self
                .identity_of(name)
                .map_or(Refound::NotFound, |id| refind(id, present));
            let target = match &found {
                Refound::At(new)
                    if !names.iter().any(|(n, _)| same_port(n, new))
                        && !moves.iter().any(|(_, t)| same_port(t, new)) =>
                {
                    Some(new.clone())
                }
                _ => None,
            };
            if let Some(new) = target {
                out.followed.push(format!(
                    "{} moved from {name} to {new}; Nexus followed it.",
                    role.noun()
                ));
                moves.push((name.clone(), new));
                continue;
            }
            if !crate::settings::looks_like_serial_port(name) {
                continue;
            }
            let could_be = match found {
                Refound::Ambiguous(c) => c,
                _ => Vec::new(),
            };
            let words = not_here_words(name, present, &could_be);
            if same_port(name, &cat) {
                out.cat_missing = Some(words.clone());
            }
            out.missing.push(words);
        }
        for (old, new) in &moves {
            for (_, field) in self.port_fields() {
                if same_port(field, old) {
                    *field = new.clone();
                }
            }
        }
        out.changed = !moves.is_empty();
        out.changed |= self.remember_present_ports(present);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn usb(name: &str, vid: u16, pid: u16, serial: &str, iface: Option<u8>) -> PresentPort {
        PresentPort {
            name: name.to_string(),
            identity: Some(PortIdentity {
                vid,
                pid,
                serial: serial.to_string(),
                product: String::new(),
                interface: iface,
            }),
        }
    }

    fn plain(name: &str) -> PresentPort {
        PresentPort {
            name: name.to_string(),
            identity: None,
        }
    }

    /// The FT-891's CP2105: one serial number, two interfaces (Enhanced = 0, Standard = 1).
    fn cp2105(enhanced: &str, standard: &str) -> Vec<PresentPort> {
        vec![
            usb(enhanced, 0x10C4, 0xEA70, "00A5B1C2", Some(0)),
            usb(standard, 0x10C4, 0xEA70, "00A5B1C2", Some(1)),
        ]
    }

    fn nothing(_: &str) -> bool {
        false
    }

    /// A station with CAT on the CP2105's Enhanced port and PTT on its Standard port.
    fn ft891_station() -> Settings {
        let mut s = Settings {
            serial_port: "COM5".into(),
            ptt_serial_port: "COM6".into(),
            ..Settings::default()
        };
        s.ensure_radio_profiles();
        s.sync_active_from_flat();
        s
    }

    /// Whatever a setting names is no news: the radio, moved or not, and its keyer, rotator and
    /// amplifier too. Another device on a port Nexus knows is.
    #[test]
    fn a_device_a_setting_names_is_in_use() {
        let mut s = ft891_station();
        s.rotator_port = "COM9".into();
        let here = cp2105("COM5", "COM6");
        assert!(s.device_in_use("COM5", &here), "by its name, never seen");
        assert!(s.device_in_use("com9", &here));
        assert!(!s.device_in_use("COM7", &here));
        s.remember_present_ports(&here);
        assert!(s.device_in_use("COM5", &here));
        let moved = cp2105("COM7", "COM8");
        assert!(s.device_in_use("COM7", &moved));
        let stranger = [usb("COM5", 0x10C4, 0xEA70, "00FFFFFF", Some(0))];
        assert!(!s.device_in_use("COM5", &stranger));
    }

    /// A radio already set up is known by its device: at its own port, after a renumbering, and
    /// never by its keying port, by a stranger at the old port name, or by a twin.
    #[test]
    fn a_radio_already_set_up_is_known_by_its_device() {
        let mut s = ft891_station();
        s.radios[0].name = "Shack rig".into();
        let on = |s: &Settings, port: &str, here: &[PresentPort]| {
            s.radio_on(port, None, here).map(|r| r.name.clone())
        };
        let known = Some("Shack rig".to_string());
        let here = cp2105("COM5", "COM6");
        assert_eq!(
            on(&s, "COM5", &here),
            None,
            "never seen: nothing is claimed"
        );
        s.remember_present_ports(&here);
        assert_eq!(on(&s, "COM5", &here), known);
        assert_eq!(
            on(&s, "COM6", &here),
            None,
            "its keying port is not its CAT port"
        );
        let moved = cp2105("COM7", "COM8");
        assert_eq!(on(&s, "COM7", &moved), known);
        let stranger = [usb("COM5", 0x10C4, 0xEA70, "00FFFFFF", Some(0))];
        assert_eq!(on(&s, "COM5", &stranger), None);

        // No serial number of its own: known only at its own port, and its twin is not it.
        let bare = [
            usb("COM5", 0x1A86, 0x7523, "", None),
            usb("COM9", 0x1A86, 0x7523, "", None),
        ];
        s.remember_present_ports(&bare);
        assert_eq!(on(&s, "COM5", &bare), known);
        assert_eq!(on(&s, "COM9", &bare), None);
        assert_eq!(on(&s, "COM9", &bare[1..]), None);

        // Windows shows every Icom's serial number as "IC", so another Icom at the saved port looks
        // the same. A model USB names decides: another model is another radio.
        s.radios[0].rig_model = 3073;
        let usb_model = |s: &Settings, m| s.radio_on("COM5", m, &bare).map(|r| r.name.clone());
        assert_eq!(usb_model(&s, Some(3078)), None);
        assert_eq!(usb_model(&s, Some(3073)), known);
        assert_eq!(usb_model(&s, None), known);
        s.radios[0].rig_model = 0;
        assert_eq!(
            usb_model(&s, Some(3078)),
            known,
            "no model set: nothing to differ from"
        );

        // A radio reached over the network has no serial port, whatever an old one was.
        s.radios[0].rig_conn = "tci".into();
        assert_eq!(on(&s, "COM5", &bare), None);
    }

    /// ⭐ The reported bug: the update's restart came back with the radio renumbered. With the
    /// identity remembered from the last launch, both halves of the CP2105 are followed to the
    /// RIGHT new port (Enhanced stays CAT, Standard stays PTT), every copy of the setting moves,
    /// and the operator is told in words.
    #[test]
    fn a_renumbered_dual_uart_radio_is_followed_port_for_port() {
        let mut s = ft891_station();
        assert!(s.remember_present_ports(&cp2105("COM5", "COM6")));
        let after_update = cp2105("COM7", "COM8");
        let got = s.follow_moved_ports(&after_update, nothing);
        assert!(got.changed);
        assert_eq!(s.serial_port, "COM7");
        assert_eq!(s.ptt_serial_port, "COM8");
        assert_eq!(s.radios[0].serial_port, "COM7");
        assert_eq!(s.radios[0].ptt_serial_port, "COM8");
        assert_eq!(
            got.followed,
            vec![
                "Your radio moved from COM5 to COM7; Nexus followed it.".to_string(),
                "Your PTT cable moved from COM6 to COM8; Nexus followed it.".to_string(),
            ]
        );
        assert_eq!(got.cat_missing, None);
        // The identities moved with the names, so the next renumbering is followed too.
        assert!(s
            .identity_of("COM7")
            .is_some_and(|id| id.interface == Some(0)));
        assert!(s.identity_of("COM5").is_none());
    }

    /// 1.19.0: the serial port you choose is the one Nexus opens. A saved port that EXISTS is
    /// never followed, even when the remembered device is plainly somewhere else now.
    #[test]
    fn a_saved_port_that_exists_is_never_followed() {
        let mut s = ft891_station();
        s.remember_present_ports(&cp2105("COM5", "COM6"));
        let mut here = cp2105("COM7", "COM8");
        here.push(plain("COM5"));
        here.push(plain("COM6"));
        let got = s.follow_moved_ports(&here, nothing);
        assert_eq!(
            (s.serial_port.as_str(), s.ptt_serial_port.as_str()),
            ("COM5", "COM6")
        );
        assert!(got.followed.is_empty() && got.missing.is_empty());
    }

    /// A typed path the enumeration cannot list (a virtual port) is here when the filesystem
    /// has it: it is not followed anywhere.
    #[test]
    fn a_typed_path_that_exists_is_here() {
        let mut s = Settings {
            serial_port: "/dev/ttyUSB0".into(),
            ..Settings::default()
        };
        s.port_identities.insert(
            "/dev/ttyUSB0".into(),
            PortIdentity {
                vid: 0x0403,
                pid: 0x6001,
                serial: "A702TB52".into(),
                ..PortIdentity::default()
            },
        );
        let here = vec![usb("/dev/ttyUSB1", 0x0403, 0x6001, "A702TB52", None)];
        let got = s.follow_moved_ports(&here, |p| p == "/dev/ttyUSB0");
        assert_eq!(s.serial_port, "/dev/ttyUSB0");
        assert!(got.followed.is_empty());
    }

    /// Two identical cables with no serial number and no interface number: VID/PID alone is
    /// never enough. Nexus says the port is gone, lists what is here, and does not guess.
    #[test]
    fn an_ambiguous_match_is_not_guessed() {
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[usb("COM5", 0x1A86, 0x7523, "", None)]);
        let here = vec![
            usb("COM7", 0x1A86, 0x7523, "", None),
            usb("COM9", 0x1A86, 0x7523, "", None),
        ];
        let got = s.follow_moved_ports(&here, nothing);
        assert_eq!(s.serial_port, "COM5");
        assert!(got.followed.is_empty());
        assert_eq!(
            got.cat_missing.as_deref(),
            Some(
                "COM5 isn't on this computer now. Ports here: COM7, COM9. More than one of them \
                 could be it (COM7, COM9), so Nexus didn't guess: choose yours in Settings."
            )
        );
        // One identical cable is no better: no serial and no interface is too thin to follow on.
        let got = s.follow_moved_ports(&[usb("COM7", 0x1A86, 0x7523, "", None)], nothing);
        assert_eq!(s.serial_port, "COM5");
        assert!(got.followed.is_empty() && got.cat_missing.is_some());
    }

    /// Windows' made-up stand-in for a missing serial number (one digit from the instance id) is
    /// not a serial number: it is shared by unrelated devices and changes with the socket.
    #[test]
    fn windows_stand_in_serial_is_not_a_serial() {
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[usb("COM5", 0x1A86, 0x7523, "5", None)]);
        let got = s.follow_moved_ports(&[usb("COM7", 0x1A86, 0x7523, "5", None)], nothing);
        assert_eq!(s.serial_port, "COM5");
        assert!(got.followed.is_empty());
    }

    /// ⭐ Linux gives EVERY single-interface USB serial interface number 0, so an interface
    /// number without a serial number is VID/PID alone: a no-serial CH340 radio cable must never
    /// be followed onto another CH340 cable. The same for a factory-default serial number a whole
    /// production run shares ("0001" on generic CP2102 cables): it is not a serial number.
    #[test]
    fn an_interface_or_a_factory_serial_alone_is_not_a_key() {
        for serial in ["", "0001", "00000001", "0000"] {
            let mut s = Settings {
                serial_port: "/dev/ttyUSB0".into(),
                ..Settings::default()
            };
            s.remember_present_ports(&[usb("/dev/ttyUSB0", 0x1A86, 0x7523, serial, Some(0))]);
            let got = s.follow_moved_ports(
                &[usb("/dev/ttyUSB1", 0x1A86, 0x7523, serial, Some(0))],
                nothing,
            );
            assert_eq!(s.serial_port, "/dev/ttyUSB0", "serial {serial:?}");
            assert!(got.followed.is_empty(), "serial {serial:?}");
        }
        // Windows: a no-serial dual chip shows the stand-in serial and MI_00: still not a key.
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[usb("COM5", 0x10C4, 0xEA70, "6", Some(0))]);
        s.follow_moved_ports(&[usb("COM7", 0x10C4, 0xEA70, "7", Some(0))], nothing);
        assert_eq!(s.serial_port, "COM5");
    }

    /// ⭐ Windows' FTDI driver writes the port letter after the serial number
    /// (`FTDIBUS\VID_0403+PID_6001+A702TB52A\0000` reads as `A702TB52A`), so a cloned FT232R's
    /// shared `A50285BI` arrives as `A50285BIA`, and an all-zeros one as `00000000A`. Still a
    /// factory serial, still not a key.
    #[test]
    fn windows_ftdi_clone_serial_with_port_letter() {
        for serial in ["A50285BIA", "a50285bib", "00000000A", "0001D"] {
            let mut s = Settings {
                serial_port: "COM5".into(),
                ..Settings::default()
            };
            s.remember_present_ports(&[usb("COM5", 0x0403, 0x6001, serial, None)]);
            let got = s.follow_moved_ports(&[usb("COM8", 0x0403, 0x6001, serial, None)], nothing);
            assert_eq!(s.serial_port, "COM5", "serial {serial:?}: {got:?}");
        }
        // A real FTDI serial with its port letter is still a key: the radio is followed.
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[usb("COM5", 0x0403, 0x6001, "A702TB52A", None)]);
        s.follow_moved_ports(&[usb("COM8", 0x0403, 0x6001, "A702TB52A", None)], nothing);
        assert_eq!(s.serial_port, "COM8");
    }

    /// A saved port that is here but now holds another device is opened as chosen, never
    /// followed, and a log line says it changed. The same device, or one with no serial number to
    /// compare, says nothing.
    #[test]
    fn a_saved_port_now_holding_another_device_is_said() {
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[usb("COM5", 0x10C4, 0xEA60, "IC7300-0001234", None)]);
        let got = s.follow_moved_ports(
            &[
                usb("COM5", 0x1A86, 0x7523, "", None),
                usb("COM7", 0x10C4, 0xEA60, "IC7300-0001234", None),
            ],
            nothing,
        );
        assert_eq!(s.serial_port, "COM5");
        assert!(got.followed.is_empty());
        assert_eq!(
            got.replaced,
            vec![
                "COM5 is a different USB device now than when Nexus last saw it; Nexus opens \
                 COM5 as you chose."
                    .to_string()
            ]
        );
        assert_eq!(got.shown_replaced, got.replaced);
        let mut same = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        same.remember_present_ports(&[usb("COM5", 0x10C4, 0xEA60, "IC7300-0001234", None)]);
        let got = same.follow_moved_ports(
            &[usb("COM5", 0x10C4, 0xEA60, "IC7300-0001234", None)],
            nothing,
        );
        assert!(got.replaced.is_empty() && got.shown_replaced.is_empty());
    }

    /// ⭐ Linux: the FTDX101's CP2105 came back with its two halves on each other's ttyUSB
    /// numbers (a power cycle while the port was held open). Same chip, same serial number, so
    /// only the interface number tells them apart: the saved ports are still opened as chosen
    /// (1.19.0), and the swap is said, in the launch's CAT status too, whether or not it connects.
    #[test]
    fn a_cp2105_whose_two_halves_swapped_is_reported() {
        let mut s = Settings {
            serial_port: "/dev/ttyUSB0".into(),
            ptt_serial_port: "/dev/ttyUSB1".into(),
            ..Settings::default()
        };
        s.ensure_radio_profiles();
        s.sync_active_from_flat();
        s.remember_present_ports(&cp2105("/dev/ttyUSB0", "/dev/ttyUSB1"));
        let got = s.follow_moved_ports(&cp2105("/dev/ttyUSB1", "/dev/ttyUSB0"), nothing);
        assert_eq!(
            (s.serial_port.as_str(), s.ptt_serial_port.as_str()),
            ("/dev/ttyUSB0", "/dev/ttyUSB1")
        );
        assert!(got.followed.is_empty() && got.missing.is_empty());
        let cat = "/dev/ttyUSB0 is now port 2 of the same USB device, not port 1 as when Nexus \
                   last saw it; Nexus opens /dev/ttyUSB0 as you chose.";
        assert_eq!(
            got.replaced,
            vec![
                cat.to_string(),
                "/dev/ttyUSB1 is now port 1 of the same USB device, not port 2 as when Nexus \
                 last saw it; Nexus opens /dev/ttyUSB1 as you chose."
                    .to_string(),
            ]
        );
        assert_eq!(
            got.shown_replaced, got.replaced,
            "CAT and PTT both on screen"
        );
        let ptt = &got.replaced[1];
        assert_eq!(
            launch_cat_detail(&got, Some(true), "Connected."),
            format!("{cat} {ptt} Connected.")
        );
        assert_eq!(
            launch_cat_detail(&got, Some(false), "No answer."),
            format!("{cat} {ptt} No answer.")
        );
    }

    /// A station's settings before a save, with its radio copy made as `load` makes it.
    fn saved(s: Settings) -> Settings {
        let mut s = s;
        s.ensure_radio_profiles();
        s.sync_active_from_flat();
        s
    }

    /// The by-id link udev gives a port: built from the vendor, the product and the serial
    /// number, so two cables with no serial number of their own get ONE link between them.
    fn udev_link(present: &[PresentPort]) -> impl Fn(&str) -> Option<String> + '_ {
        move |port: &str| {
            let id = present.iter().find(|p| p.name == port)?.identity.as_ref()?;
            Some(format!(
                "/dev/serial/by-id/usb-{:04x}_{:04x}_{}-if{:02}-port0",
                id.vid,
                id.pid,
                id.serial,
                id.interface.unwrap_or(0)
            ))
        }
    }

    /// ⭐ Linux: a `ttyUSB` or `ttyACM` port picked or typed in this save, whose device is ONE
    /// device by its own serial number, is saved by its permanent name (its `/dev/serial/by-id/`
    /// link), in every port setting and every radio's copy, so the next boot's renumbering cannot
    /// hand the setting to another device. Both halves of a CP2105 are one device each (their
    /// interface numbers differ). A built-in port stays as typed.
    #[test]
    fn a_newly_picked_tty_with_a_permanent_name_is_saved_by_it() {
        let before = saved(Settings::default());
        let mut present = cp2105("/dev/ttyUSB0", "/dev/ttyUSB1");
        present.push(usb("/dev/ttyACM0", 0x2341, 0x0043, "85735313", Some(0)));
        present.push(plain("/dev/ttyS0"));
        let link = udev_link(&present);
        let mut s = saved(Settings {
            serial_port: "/dev/ttyUSB0".into(),
            ptt_serial_port: " /dev/ttyUSB1 ".into(),
            cw_key_port: "/dev/ttyACM0".into(),
            rotator_port: "/dev/ttyS0".into(),
            ..Settings::default()
        });
        assert!(s.name_ports_permanently(&before, &present, |p| link(p)
            .or_else(|| Some("/dev/serial/by-id/built-in".into()))));
        let (cat, ptt, cw) = (
            link("/dev/ttyUSB0").unwrap(),
            link("/dev/ttyUSB1").unwrap(),
            link("/dev/ttyACM0").unwrap(),
        );
        assert_eq!(
            (
                s.serial_port.as_str(),
                s.ptt_serial_port.as_str(),
                s.cw_key_port.as_str()
            ),
            (cat.as_str(), ptt.as_str(), cw.as_str())
        );
        assert_eq!(
            (
                s.radios[0].serial_port.as_str(),
                s.radios[0].ptt_serial_port.as_str()
            ),
            (cat.as_str(), ptt.as_str())
        );
        assert_eq!(s.rotator_port, "/dev/ttyS0", "not a USB port");
        assert!(
            !s.name_ports_permanently(&before, &present, &link),
            "nothing left to rename"
        );
    }

    /// ⭐ Two identical cables that carry no serial number of their own (a CH340 PTT cable and its
    /// twin), or the factory serial a whole production run shares (a CP2102's `0001`), or the same
    /// serial number programmed into both: udev gives them ONE by-id link, which points at
    /// whichever appeared last. Saving by it would put both settings on one cable for good and
    /// the other cable on nothing, so each keeps its `ttyUSB` name. A lone such cable keeps it
    /// too: its link is shared the moment its twin is plugged in.
    #[test]
    fn cables_without_a_serial_number_of_their_own_keep_their_tty_names() {
        let before = saved(Settings::default());
        for (serial, twin) in [
            ("", true),
            ("0001", true),
            ("ABCD1234", true),
            ("", false),
            ("0001", false),
        ] {
            let mut present = vec![usb("/dev/ttyUSB0", 0x1A86, 0x7523, serial, Some(0))];
            if twin {
                present.push(usb("/dev/ttyUSB1", 0x1A86, 0x7523, serial, Some(0)));
            }
            let link = udev_link(&present);
            let mut s = saved(Settings {
                ptt_serial_port: "/dev/ttyUSB0".into(),
                cw_key_port: "/dev/ttyUSB1".into(),
                ..Settings::default()
            });
            assert!(
                !s.name_ports_permanently(&before, &present, &link),
                "serial {serial:?}, twin {twin}"
            );
            assert_eq!(
                (s.ptt_serial_port.as_str(), s.cw_key_port.as_str()),
                ("/dev/ttyUSB0", "/dev/ttyUSB1")
            );
        }
    }

    /// ⭐ A name the operator chose is theirs: their own udev link (`/dev/ft991-cat`), a
    /// `/dev/serial/by-path/` name (the stable name for a cable with no serial number), a by-id
    /// link, a `~/` pty. Only a numbered kernel name (`/dev/ttyUSB3`, `/dev/ttyACM0`) is renamed.
    #[test]
    fn a_name_the_operator_chose_is_never_rewritten() {
        let before = saved(Settings::default());
        let chosen = [
            "/dev/ft991-cat",
            "/dev/serial/by-path/pci-0000:00:14.0-usb-0:2:1.0-port0",
            "/dev/serial/by-id/usb-FTDI_FT232R_A10K3B2X-if00-port0",
            "~/rig-pty1",
            "/dev/ttyUSB",
            "/dev/ttyUSB0x",
        ];
        for name in chosen {
            let present = vec![usb(name, 0x0403, 0x6001, "A10K3B2X", Some(0))];
            let mut s = saved(Settings {
                serial_port: name.into(),
                ..Settings::default()
            });
            assert!(
                !s.name_ports_permanently(&before, &present, |_| Some(
                    "/dev/serial/by-id/usb-other-if00-port0".into()
                )),
                "{name}"
            );
            assert_eq!(s.serial_port, name);
        }
    }

    /// ⭐ A port the settings already named before this save is never rewritten by it, only one
    /// picked or typed now. The scenario: after a reboot the saved `/dev/ttyUSB0` is the PTT
    /// cable (the launch says so), and the operator saves Settings for something else. Renaming
    /// it then would save CAT by the CABLE's permanent name, which no reboot puts right. Nor
    /// does the device's identity tell a right port from a wrong one: every launch remembers
    /// the device now at each saved name, so one launch with the ports mixed up makes the wrong
    /// device "match". A port moved from one setting to another is not new either.
    #[test]
    fn a_saved_tty_is_never_rewritten_at_a_later_save() {
        let cable = || usb("/dev/ttyUSB0", 0x10C4, 0xEA60, "D30A1B2C", Some(0));
        let mut before = saved(Settings {
            serial_port: "/dev/ttyUSB0".into(),
            ptt_serial_port: "/dev/ttyUSB1".into(),
            ..Settings::default()
        });
        before.remember_present_ports(&[usb("/dev/ttyUSB0", 0x10C4, 0xEA70, "00A5B1C2", Some(0))]);
        // The launch with the cable on ttyUSB0 reports it, and remembers it there.
        let launch = before.follow_moved_ports(&[cable()], nothing);
        assert!(!launch.shown_replaced.is_empty());
        let present = [
            cable(),
            usb("/dev/ttyUSB1", 0x10C4, 0xEA70, "00A5B1C2", Some(0)),
        ];
        let link = udev_link(&present);
        let mut s = before.clone();
        s.mygrid = "EN52".into();
        assert!(!s.name_ports_permanently(&before, &present, &link));
        assert_eq!(s.serial_port, "/dev/ttyUSB0");
        // Moved from PTT to CAT in this save: still a port the settings named.
        let mut moved = before.clone();
        moved.serial_port = "/dev/ttyUSB1".into();
        moved.ptt_serial_port = String::new();
        assert!(!moved.name_ports_permanently(&before, &present, &link));
        assert_eq!(moved.serial_port, "/dev/ttyUSB1");
        // The same save picking a port the settings never named renames that one alone.
        let mut picked = before.clone();
        picked.cw_key_port = "/dev/ttyUSB2".into();
        let mut with_key = present.to_vec();
        with_key.push(usb("/dev/ttyUSB2", 0x0403, 0x6001, "A10K3B2X", Some(0)));
        let link = udev_link(&with_key);
        assert!(picked.name_ports_permanently(&before, &with_key, &link));
        assert_eq!(
            (picked.serial_port.as_str(), picked.cw_key_port.as_str()),
            ("/dev/ttyUSB0", link("/dev/ttyUSB2").unwrap().as_str())
        );
    }

    /// ⭐ A setting saved by its permanent name keeps it when a save names the port by the
    /// `ttyUSB` that name points at now: the first-run Setup wizard re-run on a configured
    /// station (its detected row and Auto-test both answer `ttyUSBn`), or the kernel name typed
    /// in Settings. Without this the save writes the `ttyUSB` spelling back, and the next
    /// renumbering hands the setting to another device again. Only to the name THIS setting held:
    /// a setting saved by its kernel name stays so, even when another setting holds the permanent
    /// name of the device now at it (after a reboot that can be the wrong device).
    #[test]
    fn a_port_saved_by_its_permanent_name_keeps_it_when_a_save_names_its_tty() {
        let present = [usb("/dev/ttyUSB0", 0x10C4, 0xEA60, "IC7300-0001234", None)];
        let link = udev_link(&present);
        let by_id = link("/dev/ttyUSB0").unwrap();
        // CAT saved by its permanent name; the PTT keyline on the same cable by its kernel name.
        for ptt in ["", "/dev/ttyUSB0"] {
            let before = saved(Settings {
                serial_port: by_id.clone(),
                ptt_serial_port: ptt.into(),
                ..Settings::default()
            });
            let mut s = before.clone();
            s.serial_port = "/dev/ttyUSB0".into();
            s.sync_active_from_flat();
            s.name_ports_permanently(&before, &present, &link);
            assert_eq!(
                [
                    s.serial_port.as_str(),
                    s.radios[0].serial_port.as_str(),
                    s.ptt_serial_port.as_str(),
                ],
                [by_id.as_str(), by_id.as_str(), ptt],
                "PTT {ptt:?}: CAT keeps its permanent name; PTT keeps its own"
            );
            // The radio's own page (or the Add-a-radio wizard) re-spelling it: the same.
            let id = before.radios[0].id;
            let mut patch = crate::settings::tests::patch_of(&before.radios[0]);
            patch.serial_port = "/dev/ttyUSB0".into();
            before.name_patch_ports_permanently(id, &mut patch, &present, &link);
            assert_eq!(
                [patch.serial_port.as_str(), patch.ptt_serial_port.as_str()],
                [by_id.as_str(), ptt],
                "PTT {ptt:?}: a radio edit"
            );
        }
        // A radio's setting is read against that radio's own, by id: here a radio added in front
        // of it in the same save.
        let before = saved(Settings {
            serial_port: by_id.clone(),
            ..Settings::default()
        });
        let mut s = before.clone();
        let mut added = s.radios[0].clone();
        added.id += 1;
        added.serial_port = String::new();
        s.radios.insert(0, added);
        s.radios[1].serial_port = "/dev/ttyUSB0".into();
        assert!(s.name_ports_permanently(&before, &present, &link));
        assert_eq!(s.radios[1].serial_port, by_id);
        // A setting saved by its kernel name, with another setting holding the permanent name of
        // the device now at it: kept as it was.
        let before = saved(Settings {
            serial_port: "/dev/ttyUSB0".into(),
            ptt_serial_port: by_id.clone(),
            ..Settings::default()
        });
        let mut s = before.clone();
        s.mygrid = "EN52".into();
        assert!(!s.name_ports_permanently(&before, &present, &link));
        assert_eq!(s.serial_port, "/dev/ttyUSB0");
        let mut patch = crate::settings::tests::patch_of(&before.radios[0]);
        assert!(!before.name_patch_ports_permanently(
            before.radios[0].id,
            &mut patch,
            &present,
            &link
        ));
        assert_eq!(patch.serial_port, "/dev/ttyUSB0");
    }

    /// ⭐ A keying port that is another device now is said on screen, as the CAT port is: with CAT
    /// still the radio and connecting, the PTT, CW-key, WinKeyer or FSK cable's saved `ttyUSB1`
    /// can be the radio's other port or another radio after a renumbering, and opening it keys
    /// that. Said in the launch's CAT status, whether or not CAT connects. A rotator or an
    /// amplifier port keys nothing, and stays in the log.
    #[test]
    fn a_keying_port_that_is_another_device_is_said_on_screen() {
        for keying in ["ptt", "cw", "winkeyer", "fsk"] {
            let mut s = saved(Settings {
                serial_port: "/dev/ttyUSB0".into(),
                rotator_port: "/dev/ttyUSB2".into(),
                ..Settings::default()
            });
            let port = "/dev/ttyUSB1".to_string();
            match keying {
                "ptt" => s.ptt_serial_port = port,
                "cw" => s.cw_key_port = port,
                "winkeyer" => s.winkeyer_port = port,
                _ => s.rtty_fsk_port = port,
            }
            s.sync_active_from_flat();
            let rig = usb("/dev/ttyUSB0", 0x10C4, 0xEA60, "IC7300-0001234", None);
            s.remember_present_ports(&[
                rig.clone(),
                usb("/dev/ttyUSB1", 0x0403, 0x6001, "A10K3B2X", None),
                usb("/dev/ttyUSB2", 0x0403, 0x6001, "ROT00004", None),
            ]);
            let got = s.follow_moved_ports(
                &[
                    rig,
                    usb("/dev/ttyUSB1", 0x0403, 0x6001, "ROT00004", None),
                    usb("/dev/ttyUSB2", 0x0403, 0x6001, "A10K3B2X", None),
                ],
                nothing,
            );
            assert_eq!(got.replaced.len(), 2, "{keying}: both are logged");
            let said = launch_cat_detail(&got, Some(true), "Connected.");
            assert_eq!(
                said,
                format!("{} Connected.", got.replaced[0]),
                "{keying}: the keying port on screen, the rotator's not"
            );
            assert!(said.starts_with("/dev/ttyUSB1 "), "{keying}: {said}");
        }
    }

    /// ⭐ A radio edited on its own page or added by the Add-a-radio wizard (`update_radio_profile`)
    /// saves a port picked there by its permanent name, as a Settings save does
    /// ([`Settings::name_ports_permanently`], the same rule: only a port no setting named before).
    #[test]
    fn a_radio_edit_saves_a_newly_picked_port_by_its_permanent_name() {
        let before = saved(Settings {
            serial_port: "/dev/ttyUSB0".into(),
            ..Settings::default()
        });
        let present = [
            usb("/dev/ttyUSB0", 0x10C4, 0xEA60, "IC7300-0001234", None),
            usb("/dev/ttyUSB1", 0x0403, 0x6001, "A10K3B2X", Some(0)),
            usb("/dev/ttyUSB2", 0x10C4, 0xEA60, "IC9700-0005678", None),
        ];
        let link = udev_link(&present);
        let mut patch = crate::settings::tests::patch_of(&crate::settings::RadioProfile {
            serial_port: "/dev/ttyUSB2".into(),
            ptt_serial_port: "/dev/ttyUSB1".into(),
            rotator_port: "/dev/ttyUSB0".into(),
            ..Default::default()
        });
        patch.amp_port = "/dev/ttyACM0".into();
        assert!(before.name_patch_ports_permanently(
            before.radios[0].id,
            &mut patch,
            &present,
            &link
        ));
        assert_eq!(
            [
                patch.serial_port.as_str(),
                patch.ptt_serial_port.as_str(),
                patch.rotator_port.as_str(),
                patch.amp_port.as_str(),
            ],
            [
                link("/dev/ttyUSB2").unwrap().as_str(),
                link("/dev/ttyUSB1").unwrap().as_str(),
                "/dev/ttyUSB0",
                "/dev/ttyACM0",
            ],
            "new ports renamed; one the settings named, and one not here, kept"
        );
        assert!(!before.name_patch_ports_permanently(
            before.radios[0].id,
            &mut patch,
            &present,
            &link
        ));
    }

    /// Gone with nothing like it here: the words name the port and the ports that are here.
    #[test]
    fn a_port_not_found_says_what_is_here() {
        let mut s = ft891_station();
        s.remember_present_ports(&cp2105("COM5", "COM6"));
        let got = s.follow_moved_ports(&[plain("COM1"), plain("COM3")], nothing);
        assert_eq!(s.serial_port, "COM5");
        assert_eq!(
            got.cat_missing.as_deref(),
            Some("COM5 isn't on this computer now. Ports here: COM1, COM3.")
        );
        assert_eq!(got.missing.len(), 2, "the PTT port is gone too");
    }

    /// A follow onto a name another port setting already uses would put two settings on one
    /// port. Refused: the port is reported missing instead.
    #[test]
    fn a_follow_onto_a_port_already_in_use_is_refused() {
        let mut s = Settings {
            serial_port: "COM5".into(),
            rotator_port: "COM7".into(),
            ..Settings::default()
        };
        s.port_identities.insert(
            "COM5".into(),
            PortIdentity {
                vid: 0x0403,
                pid: 0x6001,
                serial: "A702TB52".into(),
                ..PortIdentity::default()
            },
        );
        let got = s.follow_moved_ports(&[usb("COM7", 0x0403, 0x6001, "A702TB52", None)], nothing);
        assert_eq!(
            (s.serial_port.as_str(), s.rotator_port.as_str()),
            ("COM5", "COM7")
        );
        assert!(got.followed.is_empty() && got.cat_missing.is_some());
    }

    /// Every port setting follows, not only CAT: the keying lines, the WinKeyer, the rotator and
    /// the amplifier, flat and per radio, each told under its own name.
    #[test]
    fn every_port_setting_follows() {
        let mut s = Settings {
            cw_key_port: "COM11".into(),
            winkeyer_port: "COM12".into(),
            rtty_fsk_port: "COM13".into(),
            rotator_port: "COM14".into(),
            amp_port: "COM15".into(),
            ..Settings::default()
        };
        s.ensure_radio_profiles();
        s.sync_active_from_flat();
        let dev = |name: &str, serial: &str| usb(name, 0x0403, 0x6015, serial, None);
        let was = ["COM11", "COM12", "COM13", "COM14", "COM15"];
        let serials = ["KEY00001", "WK000002", "FSK00003", "ROT00004", "AMP00005"];
        let before: Vec<_> = was.iter().zip(serials).map(|(n, sn)| dev(n, sn)).collect();
        s.remember_present_ports(&before);
        let now: Vec<_> = (21..26)
            .zip(serials)
            .map(|(n, sn)| dev(&format!("COM{n}"), sn))
            .collect();
        let got = s.follow_moved_ports(&now, nothing);
        assert_eq!(
            [
                s.cw_key_port.as_str(),
                s.winkeyer_port.as_str(),
                s.rtty_fsk_port.as_str(),
                s.rotator_port.as_str(),
                s.amp_port.as_str(),
            ],
            ["COM21", "COM22", "COM23", "COM24", "COM25"]
        );
        let r = &s.radios[0];
        assert_eq!(
            [
                r.cw_key_port.as_str(),
                r.winkeyer_port.as_str(),
                r.rtty_fsk_port.as_str(),
                r.rotator_port.as_str(),
                r.amp_port.as_str(),
            ],
            ["COM21", "COM22", "COM23", "COM24", "COM25"]
        );
        assert_eq!(got.followed.len(), 5);
        assert!(got.followed[0].starts_with("Your CW key cable moved from COM11 to COM21"));
        assert!(got.followed[4].starts_with("Your amplifier moved from COM15 to COM25"));
    }

    /// A Windows friendly name carries the COM number, which is exactly what changed: it must
    /// not stop the match, while the rest of the name still has to agree.
    #[test]
    fn the_com_number_in_a_friendly_name_is_not_the_product() {
        let named = |name: &str, product: &str| PresentPort {
            name: name.into(),
            identity: Some(PortIdentity {
                vid: 0x10C4,
                pid: 0xEA70,
                serial: "00A5B1C2".into(),
                product: product.into(),
                interface: Some(0),
            }),
        };
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[named(
            "COM5",
            "Silicon Labs Dual CP2105 USB to UART Bridge: Enhanced COM Port (COM5)",
        )]);
        let got = s.follow_moved_ports(
            &[named(
                "COM7",
                "Silicon Labs Dual CP2105 USB to UART Bridge: Enhanced COM Port (COM7)",
            )],
            nothing,
        );
        assert_eq!(s.serial_port, "COM7", "{got:?}");
    }

    /// The launch's CAT status leads with what moved; the "not here" words only lead a failed
    /// connect, and an empty finding leaves the status exactly as it was.
    #[test]
    fn the_launch_status_leads_with_the_port_findings() {
        let notes = PortFollow {
            followed: vec!["Your radio moved from COM5 to COM7; Nexus followed it.".into()],
            cat_missing: Some("COM6 isn't on this computer now. Ports here: COM7.".into()),
            ..PortFollow::default()
        };
        assert_eq!(
            launch_cat_detail(&notes, Some(true), "Connected."),
            "Your radio moved from COM5 to COM7; Nexus followed it. Connected."
        );
        assert_eq!(
            launch_cat_detail(&notes, Some(false), "No answer."),
            "Your radio moved from COM5 to COM7; Nexus followed it. COM6 isn't on this computer \
             now. Ports here: COM7. No answer."
        );
        assert_eq!(
            launch_cat_detail(&PortFollow::default(), Some(false), "No answer."),
            "No answer."
        );
    }

    /// Test CAT names a CAT port that is gone, with the ports here; says nothing while it is
    /// here, for a network radio, or with nothing enumerated.
    #[test]
    fn test_cat_names_a_cat_port_that_is_gone() {
        let s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        assert_eq!(
            cat_port_not_here(&s, &[plain("COM3")], nothing).as_deref(),
            Some("COM5 isn't on this computer now. Ports here: COM3.")
        );
        assert_eq!(cat_port_not_here(&s, &[plain("com5")], nothing), None);
        assert_eq!(cat_port_not_here(&s, &[], nothing), None);
        let net = Settings {
            rig_conn: "network".into(),
            rig_addr: "192.168.1.50:4992".into(),
            ..s.clone()
        };
        assert_eq!(cat_port_not_here(&net, &[plain("COM3")], nothing), None);
    }

    /// An empty enumeration (no serial support, or the walk failed) is never "every port is
    /// gone": nothing moves, nothing is said, nothing is forgotten.
    #[test]
    fn an_empty_enumeration_changes_nothing() {
        let mut s = ft891_station();
        s.remember_present_ports(&cp2105("COM5", "COM6"));
        let kept = s.clone();
        let got = s.follow_moved_ports(&[], nothing);
        assert_eq!(got, PortFollow::default());
        assert_eq!(s, kept);
    }

    /// An identity no setting names any more is forgotten, so the map never grows stale entries.
    #[test]
    fn an_identity_no_setting_names_is_forgotten() {
        let mut s = Settings {
            serial_port: "COM5".into(),
            ..Settings::default()
        };
        s.remember_present_ports(&[usb("COM5", 0x0403, 0x6001, "A702TB52", None)]);
        s.serial_port = "COM3".into();
        assert!(s.remember_present_ports(&[plain("COM3")]));
        assert!(s.port_identities.is_empty());
    }

    /// ⭐ A damaged identity map costs only the damage. A hand-edited or half-written
    /// `portIdentities` (an entry of the wrong type, junk, a field from a newer build, or a map
    /// that is not a map at all) used to fail the whole file: `load` set it aside and the station
    /// came up on defaults, every setting lost. The bad entries are dropped; everything else,
    /// good identities included, loads.
    #[test]
    fn a_damaged_identity_map_loses_only_the_damaged_entries() {
        let dir = std::env::temp_dir().join(format!(
            "nexus-port-follow-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        let file = |identities: serde_json::Value| {
            let doc = serde_json::json!({
                "mycall": "W9XYZ",
                "serialPort": "COM5",
                "portIdentities": identities,
            });
            std::fs::write(&path, doc.to_string()).unwrap();
            Settings::load(&path)
        };
        let s = file(serde_json::json!({
            "COM5": { "vid": "oops", "pid": 1 },
            "COM6": 12,
            "COM8": null,
            "COM9": {},
            "COM7": { "vid": 4292, "pid": 60016, "serial": "00A5B1C2", "interface": 1,
                      "fromANewerBuild": true },
        }));
        assert_eq!(
            (s.mycall.as_str(), s.serial_port.as_str()),
            ("W9XYZ", "COM5")
        );
        assert_eq!(s.port_identities.len(), 1, "{:?}", s.port_identities);
        assert_eq!(s.port_identities["COM7"].interface, Some(1));
        for junk in [
            serde_json::json!("junk"),
            serde_json::json!([1, 2]),
            serde_json::json!(7),
        ] {
            let s = file(junk);
            assert_eq!(
                (s.mycall.as_str(), s.serial_port.as_str()),
                ("W9XYZ", "COM5")
            );
            assert!(s.port_identities.is_empty());
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The read-only and the writing port lists must never drift: a field only one of them
    /// names would be followed but not guarded, or guarded but not followed.
    #[test]
    fn the_two_port_lists_name_the_same_fields() {
        let mut s = Settings::default();
        s.ensure_radio_profiles();
        s.radios.push(s.radios[0].clone());
        let read: Vec<(PortRole, *const String)> = s
            .port_values()
            .into_iter()
            .map(|(r, f)| (r, f as *const String))
            .collect();
        let write: Vec<(PortRole, *const String)> = s
            .port_fields()
            .into_iter()
            .map(|(r, f)| (r, &*f as *const String))
            .collect();
        assert_eq!(read, write);
        let mut fewer = s.clone();
        fewer.radios.pop();
        assert_eq!(read.len() - fewer.port_values().len(), PORTS_PER_RADIO);
    }

    /// Every other setting's port is named, the CAT port itself is not, whatever the spelling.
    #[test]
    fn the_ports_besides_cat_are_every_other_setting() {
        let s = Settings {
            serial_port: "COM5".into(),
            ptt_serial_port: "com5".into(),
            cw_key_port: "COM9".into(),
            amp_port: "COM11".into(),
            ..Settings::default()
        };
        assert_eq!(s.port_names_besides("COM5"), vec!["COM9", "COM11"]);
    }

    /// MIGRATION: a settings file from before identities loads unchanged, and a station that has
    /// none writes no new key, so the file it saves is the one it always saved.
    #[test]
    fn an_old_settings_file_loads_unchanged() {
        let old = serde_json::json!({ "serialPort": "COM5", "pttSerialPort": "COM6" });
        let s: Settings = serde_json::from_value(old).unwrap();
        assert_eq!(
            (s.serial_port.as_str(), s.ptt_serial_port.as_str()),
            ("COM5", "COM6")
        );
        assert!(s.port_identities.is_empty());
        let written = serde_json::to_value(&s).unwrap();
        assert!(written.get("portIdentities").is_none());
        // And one that has them round-trips them.
        let mut s = s;
        s.remember_present_ports(&cp2105("COM5", "COM6"));
        let back: Settings = serde_json::from_value(serde_json::to_value(&s).unwrap()).unwrap();
        assert_eq!(back.port_identities, s.port_identities);
        assert_eq!(back.port_identities["COM6"].interface, Some(1));
    }
}
