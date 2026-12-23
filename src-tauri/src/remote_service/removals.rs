//! The removals made at the shack that the Remote service has not heard yet (device ids, the
//! store's `account-revokes` entry), and what a later press overtook.
//!
//! ⛔ A removal is kept at the PRESS, in the hold of the control lock that takes the access away
//! (`Control::remove`), before anything waits on the service, the controller's queue or the
//! credential store. While it waits nothing gives that device its access back but an Approve at the
//! shack pressed after it, once the service has taken that Approve.
//!
//! The entry is only ever written from what is kept at that moment, by one writer at a time
//! ([`Removals::save`]), so whichever thread writes last leaves the latest list there.
//!
//! An entry that does not read is not an empty one: any browser may be on it, so while it is unread
//! ([`Removals::unread`]) no browser is given station control back, only an Approve gives it. It is
//! read again before every list the station asks for. What was removed meanwhile is kept for this
//! run, and written only once the entry has been read, or the operator, told of it on the Remote
//! card, has started a new list ([`Removals::renew`]): it is never written over before that.
//!
//! Lock order: `Control`'s lock, then this one's. Neither is held while the store is asked.
use super::vault::{AccountVault, Revokes};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// What a press took from a device.
#[derive(Clone, Copy, PartialEq)]
enum Took {
    /// Everything: Remove.
    Device,
    /// Its station control alone: the restrict switch.
    Control,
}
#[derive(Default)]
struct Kept {
    /// The station the service knows them under; `None` while there is no pairing.
    station: Option<String>,
    waiting: Vec<String>,
    /// What was taken from a device since its last Approve was pressed: an Approve pressed before
    /// that, and still on its way to the service, does not give it back.
    took: BTreeMap<String, Took>,
    /// The entry did not read when last asked.
    unread: bool,
    /// Approved here while it was unread: a removal of one of these found in it later is older.
    approved: BTreeSet<String>,
    /// Changed since the entry was last written, or the store would not take it.
    unsaved: bool,
}
#[derive(Default)]
pub(super) struct Removals {
    /// `None` in a build of the service without an account: nothing is stored.
    vault: Option<Arc<dyn AccountVault>>,
    kept: Mutex<Kept>,
    /// Held over each write of the entry, from reading what is kept to its save.
    saving: Mutex<()>,
}
impl Removals {
    pub(super) fn kept_in(vault: Arc<dyn AccountVault>) -> Self {
        Self {
            vault: Some(vault),
            ..Default::default()
        }
    }
    fn kept(&self) -> MutexGuard<'_, Kept> {
        self.kept.lock().unwrap_or_else(PoisonError::into_inner)
    }
    fn saving(&self) -> MutexGuard<'_, ()> {
        self.saving.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `device_id` was removed here: it waits until the service has heard.
    pub(super) fn removed(&self, device_id: &str) {
        let mut kept = self.kept();
        kept.took.insert(device_id.into(), Took::Device);
        kept.approved.remove(device_id);
        Self::add_waiting(&mut kept, device_id);
    }
    /// A list still names it, and its key was removed here: that older removal waits again. No
    /// press, so an Approve pressed meanwhile is the later one, and stands.
    pub(super) fn found(&self, device_id: &str) {
        Self::add_waiting(&mut self.kept(), device_id);
    }
    fn add_waiting(kept: &mut Kept, device_id: &str) {
        if !kept.waiting.iter().any(|id| id == device_id) {
            kept.waiting.push(device_id.into());
            kept.unsaved = true;
        }
    }
    /// Its station control alone was taken here.
    pub(super) fn restricted(&self, device_id: &str) {
        self.kept()
            .took
            .entry(device_id.into())
            .or_insert(Took::Control);
    }
    /// The operator pressed Approve for it, and the controller has it: later than whatever was
    /// taken from it until now. A removal still waits until the service has taken the Approve.
    pub(super) fn approving(&self, device_id: &str) {
        self.kept().took.remove(device_id);
    }
    /// Whether its station control was taken here since its last Approve was pressed.
    pub(super) fn control_taken(&self, device_id: &str) -> bool {
        self.kept().took.contains_key(device_id)
    }
    /// The restrict switch gave it back.
    pub(super) fn control_given(&self, device_id: &str) {
        let mut kept = self.kept();
        if kept.took.get(device_id) == Some(&Took::Control) {
            kept.took.remove(device_id);
        }
    }
    /// Whether it was removed here since its last Approve was pressed.
    pub(super) fn removed_since(&self, device_id: &str) -> bool {
        self.kept().took.get(device_id) == Some(&Took::Device)
    }
    /// The service took an Approve of it: a removal pressed before that Approve no longer waits.
    pub(super) fn approved(&self, device_id: &str) {
        let mut kept = self.kept();
        if kept.took.get(device_id) == Some(&Took::Device) {
            return;
        }
        if kept.unread {
            kept.approved.insert(device_id.into());
        }
        Self::drop_waiting(&mut kept, device_id);
    }
    /// The service has heard its removal.
    pub(super) fn heard(&self, device_id: &str) {
        Self::drop_waiting(&mut self.kept(), device_id);
    }
    fn drop_waiting(kept: &mut Kept, device_id: &str) {
        let before = kept.waiting.len();
        kept.waiting.retain(|id| id != device_id);
        kept.unsaved |= kept.waiting.len() != before;
    }

    /// Whether its removal waits for the service.
    pub(super) fn waits(&self, device_id: &str) -> bool {
        self.kept().waiting.iter().any(|id| id == device_id)
    }
    /// Whether nothing but an Approve may give it anything: its removal waits, or, with the entry
    /// unread, one may.
    pub(super) fn held_back(&self, device_id: &str) -> bool {
        let kept = self.kept();
        kept.unread || kept.waiting.iter().any(|id| id == device_id)
    }
    pub(super) fn waiting(&self) -> Vec<String> {
        self.kept().waiting.clone()
    }
    pub(super) fn unread(&self) -> bool {
        self.kept().unread
    }

    /// Reads the entry for `station`, and adds what it holds to what was removed since. Every
    /// removal that waits after it, for their access to be taken. Blocks on the store.
    pub(super) fn read(&self, station: &str) -> Vec<String> {
        let stored = self
            .vault
            .as_ref()
            .map_or(Ok(None), |vault| vault.revokes());
        let mut kept = self.kept();
        kept.station = Some(station.into());
        let Ok(stored) = stored else {
            kept.unread = true;
            return kept.waiting.clone();
        };
        let stored = stored
            .filter(|stored| stored.station_id == station)
            .map_or_else(Vec::new, |stored| stored.devices);
        for id in &stored {
            if !kept.approved.contains(id) && !kept.waiting.contains(id) {
                kept.waiting.push(id.clone());
            }
        }
        kept.unread = false;
        kept.approved.clear();
        kept.unsaved = kept.waiting != stored;
        kept.waiting.clone()
    }
    /// Writes the entry if it is not what is kept. `Err` while it is unread, since it is not
    /// written over then, or when the store will not take it: what is kept still stands for this
    /// run, and the next write tries again. Blocks on the store.
    pub(super) fn save(&self) -> Result<(), &'static str> {
        let _saving = self.saving();
        let revokes = {
            let mut kept = self.kept();
            if !kept.unsaved {
                return Ok(());
            }
            let station_id = kept.station.clone().ok_or("stationNotPaired")?;
            if kept.unread {
                return Err("credentialStoreUnavailable");
            }
            kept.unsaved = false;
            Revokes {
                station_id,
                devices: kept.waiting.clone(),
            }
        };
        let saved = self
            .vault
            .as_ref()
            .map_or(Ok(()), |vault| vault.save_revokes(&revokes));
        if saved.is_err() {
            self.kept().unsaved = true;
        }
        saved
    }
    /// The operator, told that the entry does not read, starts a new one with what was removed in
    /// this run. The devices approved meanwhile, whose station control stands.
    pub(super) fn renew(&self) -> BTreeSet<String> {
        let mut kept = self.kept();
        kept.unread = false;
        kept.unsaved = true;
        std::mem::take(&mut kept.approved)
    }
    /// The service has ended this station for good, and every device's access with it: nothing is
    /// left to tell it. An entry that does not read is left, and still gives nothing back.
    pub(super) fn station_ended(&self) {
        let _saving = self.saving();
        let mut kept = self.kept();
        kept.waiting.clear();
        kept.unsaved = false;
        let unread = kept.unread;
        drop(kept);
        if !unread {
            self.remove_entry();
        }
    }
    /// The pairing is gone (`None`), or a new one was made: none of the removals was made there, and
    /// the entry goes with the pairing it was for, read or not. Blocks on the store.
    pub(super) fn paired(&self, station: Option<&str>) {
        let _saving = self.saving();
        *self.kept() = Kept {
            station: station.map(str::to_string),
            ..Default::default()
        };
        self.remove_entry();
    }
    fn remove_entry(&self) {
        if let Some(vault) = &self.vault {
            let _ = vault.remove_revokes();
        }
    }
}
