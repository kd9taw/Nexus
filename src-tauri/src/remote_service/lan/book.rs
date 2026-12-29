//! The shack's LAN identity and the computers paired with it: what the listener proves itself
//! with, whom it admits, and the pairing window that adds one. Kept in the OS credential store
//! (`vault::LanVault`) and in memory while Nexus runs, so a handshake never waits on the store.
//!
//! ## The LAN key
//!
//! P-256, made with ring the first time the listener starts with none kept, and kept in its own
//! entry with the LAN station id beside it, before anything uses it. It is not the hosted station
//! key: the two are paired and revoked separately. Its private half is never logged, shown or
//! sent. The book hands out [`tls::Identity`] (no `Debug`, `Clone` or `Serialize`) and the public
//! half's fingerprint, nothing else. A store that will not answer makes no key, because one may be
//! in it: the listener then says `noKey`. A key record that does not read, as JSON or as a key, is
//! treated the same, and so is a paired list that does not read or is out of shape (it admits
//! nobody and is not written over): either may be a newer Nexus's, and making a key over one would
//! delete the paired list too. Resetting the network identity at the shack is what replaces them.
//!
//! ## The paired computers
//!
//! A record is the SHA-256 of the computer's key (its pin, which is all that admits it) and the name
//! it gave. Its device id is worked out from the pin ([`device_id`]), so the record does not carry
//! one, and pairing the same key again gives the same id. At most [`MAX_PAIRED`], with names of up
//! to [`NAME_CHARS`] characters: whatever the names, that fits the smallest credential blob
//! (Windows, 2560 bytes of UTF-16) in one entry, and a list that would not is refused before it is
//! written. A computer stays paired until it is removed at the shack: no approval lapses (the
//! operator's ruling of 2026-10-04, "Until revoked").
//!
//! Removing one takes it out of memory first, so it is refused at once and its session told to
//! end, and only then out of the store. If the store will not take the shorter list, its entry is
//! deleted instead, so a restart admits nobody rather than a computer removed here.
//!
//! ## Roles: operate and log (the operator's ruling of 2026-11-30, the separate roles entry)
//!
//! A paired computer may OPERATE the station (Remote over this network: the grant, the lease, the
//! Stop and audio roads), LOG to its shared station log, or both. Each role is its own press at
//! the shack, and no role ever adds the other.
//!
//! - **Operate** is exactly the paired list above, in its own entry with exactly its old meaning:
//!   [`Book::paired`] (what TLS and the hello admit) and [`Book::ids`] (what the operations
//!   authority grants) read it and nothing else. A computer that holds only *log* is in neither,
//!   so it can never be granted control.
//! - **Log** is a second list in a second entry, the roles entry (`vault::LanVault::lan_loggers`),
//!   of the same records. An older Nexus never reads it: rolled back, a logging-only computer is
//!   simply not paired, and an operating one keeps operating; rolled forward again, nothing was
//!   lost. A roles entry that does not read admits nobody to the log and is never written over,
//!   as the paired list's own rule.
//!
//! In memory and on the shack's screen the two lists are one ([`View`]): one row per computer
//! (per pin), with what it may do. [`MAX_PAIRED`] counts that union. Removing a computer
//! ([`Book::forget`]) takes both roles; taking one role away ([`Book::revoke`]) leaves the other.
//!
//! ## The pairing window (the operator's ruling of 2026-10-04, "One press")
//!
//! Opening it at the shack is the approval. It holds a code of sixteen hexadecimal characters (64
//! random bits), lives ten minutes, and closes for good on the first pairing it completes or the
//! [`WRONG_PROOFS`]th wrong proof, whichever comes first. A computer that proves the code
//! (`super::pairing`) is paired at once, with no second press. The code is kept nowhere but here
//! and on the shack's screen.
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use ring::digest::{digest, Context, SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Serialize;
use tokio::sync::watch;

use super::super::station_key::Signer;
use super::super::transport::identifier;
use super::super::vault::{LanDevice, LanDevices, LanKey, LanVault, LoggersRemoved};
use super::pairing;
use super::tls;

/// The most computers paired at once.
pub const MAX_PAIRED: usize = 8;
/// The longest name a computer may give, in characters.
pub const NAME_CHARS: usize = 32;
/// How long a pairing window stays open.
pub const PAIRING_FOR: Duration = Duration::from_secs(600);
/// The wrong proof that closes the window.
pub const WRONG_PROOFS: u8 = 3;
/// The smallest OS credential blob, Windows': 2560 bytes of UTF-16.
const CREDENTIAL_BYTES: usize = 2560;
/// What a device id's hash begins with.
const DEVICE_LABEL: &[u8] = b"nexus-lan-device/1";
/// What the hash of a computer's name through the room's tunnel begins with.
const TUNNEL_DEVICE_LABEL: &[u8] = b"nexus-tunnel-device/1";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The device id a computer's key gives: SHA-256 over [`DEVICE_LABEL`] and its pin, the first
/// sixteen bytes, shaped as every id the authority takes is. Its version digit is 8 (RFC 9562's
/// own-use form), so it is never a hosted browser's id, which the service makes as version 4 (and
/// the shack takes no other: `remote_service::hosted`).
pub fn device_id(pin: &[u8; 32]) -> String {
    named(DEVICE_LABEL, pin)
}

/// The name a computer approved at the shack for the room's tunnel is taken as, from the key pinned
/// when it was approved: [`device_id`]'s form under a label of the tunnel's own, so it is never a
/// LAN computer's id, nor a hosted device's.
pub fn tunnel_device_id(pin: &[u8; 32]) -> String {
    named(TUNNEL_DEVICE_LABEL, pin)
}

fn named(label: &[u8], pin: &[u8; 32]) -> String {
    let mut hash = Context::new(&SHA256);
    hash.update(label);
    hash.update(pin);
    let mut bytes = [0; 16];
    bytes.copy_from_slice(&hash.finish().as_ref()[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x80;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let h = hex(&bytes);
    format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

/// A name a computer may give: something to read, short, and no control characters.
pub fn valid_name(name: &str) -> bool {
    !name.trim().is_empty()
        && name.chars().count() <= NAME_CHARS
        && !name.chars().any(char::is_control)
}

/// Does this record fit the smallest credential blob?
fn fits(devices: &LanDevices) -> bool {
    serde_json::to_string(devices)
        .is_ok_and(|value| value.encode_utf16().count() * 2 <= CREDENTIAL_BYTES)
}

/// The LAN key, as the store answered.
#[derive(Default)]
enum Key {
    /// Not read yet.
    #[default]
    Unread,
    /// The store would not answer, or holds one that does not read. No key is made, because one
    /// may be in it.
    Locked,
    /// The store holds none: one is made when the listener first starts.
    Absent,
    /// The key, and the fingerprint of its public half (SHA-256 of its SPKI, lowercase hex).
    Kept { key: LanKey, fingerprint: String },
}

/// What a paired computer may do: the role a pairing window pairs for, and a press at the shack
/// gives or takes away. See the module header.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    /// Remote over this network: hold the station.
    Operate,
    /// The shared station log: log to this shack's log.
    Log,
}

/// One paired computer, in memory.
#[derive(Clone)]
struct Device {
    pin: [u8; 32],
    id: String,
    name: String,
}

impl Device {
    fn from_record(record: &LanDevice) -> Option<Self> {
        let pin: [u8; 32] = record
            .pin
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            .then(|| tempo_stream::protocol::hex_bytes(&record.pin))
            .flatten()?
            .try_into()
            .ok()?;
        valid_name(&record.name).then(|| Self {
            id: device_id(&pin),
            pin,
            name: record.name.clone(),
        })
    }

    fn record(&self) -> LanDevice {
        LanDevice {
            pin: hex(&self.pin),
            name: self.name.clone(),
        }
    }
}

#[derive(Default)]
struct Kept {
    key: Key,
    /// Moves whenever the key changes (made, or reset), so a listener on the old one restarts.
    generation: u64,
    /// The paired computers. `None` until read, or when the store would not give them up: nobody
    /// is admitted then, and nobody added, since writing would lose what the store holds.
    devices: Option<Vec<Device>>,
    /// The computers that may log (the roles entry), by the same rule: `None` admits nobody to
    /// the log and adds nobody to it.
    loggers: Option<Vec<Device>>,
    /// The keys taken out of the log (`lan-loggers-removed`): refused the log whatever the roles
    /// entry says, so a removal that entry would not take never comes back after a restart. `None`
    /// while it will not read: nobody logs then.
    log_removed: Option<Vec<[u8; 32]>>,
}

/// The most keys the log-removal marker keeps: the newest, past any real station's list.
const LOG_REMOVED: usize = 64;

/// The pairing window while it is open.
struct Window {
    code: [u8; 8],
    /// The role it pairs for, and nothing else.
    role: Role,
    /// Which window this is: a pairing started under one cannot finish under another.
    serial: u64,
    until: Instant,
    /// When it closes, in milliseconds since 1970, for the shack's screen.
    closes_at: u64,
    wrong: u8,
}

/// What a computer's proof came to ([`Book::check`]).
#[derive(Debug, PartialEq, Eq)]
pub enum Checked {
    /// The code: the window has closed for good, and the computer may be paired.
    Right,
    /// Not the code. The third closes the window.
    Wrong,
    /// No window, or not the one the pairing started under, or past its ten minutes.
    Closed,
}

/// The pairing window as the shack shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingView {
    /// The code, sixteen lowercase hexadecimal characters.
    pub code: String,
    /// The role it pairs for.
    pub role: Role,
    /// When it closes, in milliseconds since 1970.
    pub closes_at: u64,
}

/// A paired computer as the shack shows it: its device id, the name it gave, and its key's
/// fingerprint (the pin, lowercase hex).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ComputerView {
    pub id: String,
    pub name: String,
    pub key: String,
    /// It may operate the station.
    pub operate: bool,
    /// It may log to the station's log.
    pub log: bool,
}

/// What the shack shows of the book.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct View {
    /// The LAN key's fingerprint, once there is one.
    pub key: Option<String>,
    pub pairing: Option<PairingView>,
    pub devices: Vec<ComputerView>,
}

/// The shack's LAN key, its paired computers and its pairing window. See the module header.
pub struct Book {
    vault: Arc<dyn LanVault>,
    kept: Mutex<Kept>,
    window: Mutex<Option<Window>>,
    serial: AtomicU64,
    /// Moves on every change to who is paired, so a connected computer's session asks again.
    revision: watch::Sender<u64>,
    /// The same count, read without a lock ([`Book::revisions`]).
    revisions: AtomicU64,
    /// Whether the store may not hold what memory holds ([`Book::behind`]).
    behind: AtomicBool,
    /// One write to the store at a time. Never held with `kept` or `window`, and never on the
    /// path that refuses a computer: that is memory's.
    writing: Mutex<()>,
}

impl Book {
    /// A book on `vault`, not read yet: it admits nobody until [`Book::load`].
    pub fn new(vault: Arc<dyn LanVault>) -> Self {
        Self {
            vault,
            kept: Mutex::new(Kept::default()),
            window: Mutex::new(None),
            serial: AtomicU64::new(0),
            revision: watch::Sender::new(0),
            revisions: AtomicU64::new(0),
            behind: AtomicBool::new(true),
            writing: Mutex::new(()),
        }
    }

    /// Read the key and the paired computers from the store, on the listener's own thread, since
    /// the store can block. Once both have been read it reads nothing again, so nothing read here
    /// can undo a later change; until then (a store that would not answer) each call tries again,
    /// and nothing could have changed meanwhile, since nothing is added or removed until the
    /// computers have been read. A list for another key admits nobody; one that does not read, or is
    /// out of shape, admits nobody and is never written over, as a store that would not answer.
    pub fn load(&self) {
        let _writing = self.writing.lock();
        if self
            .kept
            .lock()
            .is_ok_and(|k| matches!(k.key, Key::Kept { .. } | Key::Absent) && k.devices.is_some())
        {
            return;
        }
        let key = match self.vault.lan_key() {
            Ok(Some(key)) => kept(key).unwrap_or(Key::Locked),
            Ok(None) => Key::Absent,
            Err(_) => Key::Locked,
        };
        let devices = match &key {
            Key::Kept { key, .. } => match self.vault.lan_devices() {
                Ok(Some(list)) if list.station_id == key.station_id => {
                    let devices: Option<Vec<Device>> =
                        list.devices.iter().map(Device::from_record).collect();
                    devices.filter(|d| d.len() <= MAX_PAIRED && unique(d))
                }
                Ok(_) => Some(Vec::new()),
                Err(_) => None,
            },
            Key::Absent => Some(Vec::new()),
            Key::Unread | Key::Locked => None,
        };
        // The roles entry, by the same rule, read on its own: one that will not read takes the
        // log from everybody and leaves operating exactly as the paired list says.
        let loggers = match &key {
            Key::Kept { key, .. } => match self.vault.lan_loggers() {
                Ok(Some(list)) if list.station_id == key.station_id => {
                    let loggers: Option<Vec<Device>> =
                        list.devices.iter().map(Device::from_record).collect();
                    loggers.filter(|d| d.len() <= MAX_PAIRED && unique(d))
                }
                Ok(_) => Some(Vec::new()),
                Err(_) => None,
            },
            Key::Absent => Some(Vec::new()),
            Key::Unread | Key::Locked => None,
        };
        let log_removed = match &key {
            Key::Kept { key, .. } => match self.vault.lan_loggers_removed() {
                Ok(Some(list)) if list.station_id == key.station_id => list
                    .pins
                    .iter()
                    .map(|p| tempo_stream::protocol::hex_bytes(p).and_then(|b| b.try_into().ok()))
                    .collect::<Option<Vec<[u8; 32]>>>(),
                Ok(_) => Some(Vec::new()),
                Err(_) => None,
            },
            Key::Absent => Some(Vec::new()),
            Key::Unread | Key::Locked => None,
        };
        let unread = devices.is_none();
        if let Ok(mut kept) = self.kept.lock() {
            kept.key = key;
            kept.devices = devices;
            kept.loggers = loggers;
            kept.log_removed = log_removed;
            kept.generation = kept.generation.wrapping_add(1);
        }
        self.behind.store(unread, Ordering::SeqCst);
        self.revised();
    }

    /// The listener's identity and the key's generation: the kept key, or a new one made and kept
    /// now when the store holds none. `None` when the store would not answer, or would not keep a
    /// new one. A store that would not answer is asked again first, so turning LAN on after
    /// unlocking it finds the key.
    pub fn identity(&self) -> Option<(tls::Identity, u64)> {
        self.load();
        if let Some(found) = self.kept_identity() {
            return found;
        }
        self.make(false).ok()?;
        self.kept_identity().flatten()
    }

    /// `Some` with the kept key's identity, `Some(None)` when there is none to be had, and `None`
    /// when one may be made.
    fn kept_identity(&self) -> Option<Option<(tls::Identity, u64)>> {
        let kept = self.kept.lock().ok()?;
        match &kept.key {
            Key::Kept { key, .. } => Some(
                tls::Identity::new(&key.pkcs8, key.station_id.clone())
                    .map(|identity| (identity, kept.generation)),
            ),
            Key::Absent => None,
            Key::Unread | Key::Locked => Some(None),
        }
    }

    /// A new LAN key, kept in the store before it is used, with nobody paired to it. `anew`: even
    /// if there is one already (a reset); otherwise only when the store holds none.
    fn make(&self, anew: bool) -> Result<(), &'static str> {
        let _writing = self
            .writing
            .lock()
            .map_err(|_| "credentialStoreUnavailable")?;
        if !anew
            && !matches!(
                self.kept.lock().map(|k| matches!(k.key, Key::Absent)),
                Ok(true)
            )
        {
            return Ok(());
        }
        // The old key's computers first: if the new key cannot be kept, they are still gone. The
        // roles entry is bound to the old station id too, so under a new key it admits nobody
        // even when the store would not delete it.
        self.vault.remove_lan_devices()?;
        let _ = self.vault.remove_lan_loggers();
        let (_, pkcs8) = Signer::generate().ok_or("credentialStoreUnavailable")?;
        let station_id = super::channel::session_id().ok_or("credentialStoreUnavailable")?;
        let key = LanKey { station_id, pkcs8 };
        let made = kept(LanKey {
            station_id: key.station_id.clone(),
            pkcs8: key.pkcs8.clone(),
        })
        .ok_or("credentialStoreUnavailable")?;
        self.vault.save_lan_key(&key)?;
        if let Ok(mut kept) = self.kept.lock() {
            kept.key = made;
            kept.devices = Some(Vec::new());
            kept.loggers = Some(Vec::new());
            kept.log_removed = Some(Vec::new());
            kept.generation = kept.generation.wrapping_add(1);
        }
        self.revised();
        Ok(())
    }

    /// The key's generation, which moves when it is made or reset.
    pub fn generation(&self) -> u64 {
        self.kept.lock().map_or(0, |k| k.generation)
    }

    /// The paired computer that holds the key with this pin: its device id.
    pub fn paired(&self, pin: &[u8; 32]) -> Option<String> {
        let kept = self.kept.lock().ok()?;
        kept.devices
            .as_ref()?
            .iter()
            .find(|d| d.pin == *pin)
            .map(|d| d.id.clone())
    }

    /// The computer that holds the key with this pin and may LOG: its device id. ⛔ Never what
    /// admits a computer to operate: that is [`Self::paired`] alone. The shared log's lane admits
    /// by it (`super::log_lane`).
    pub fn logs(&self, pin: &[u8; 32]) -> Option<String> {
        let kept = self.kept.lock().ok()?;
        // ⛔ A key taken out of the log, whatever the roles entry still says; and nobody while the
        // marker will not read.
        if kept.log_removed.as_ref()?.contains(pin) {
            return None;
        }
        kept.loggers
            .as_ref()?
            .iter()
            .find(|d| d.pin == *pin)
            .map(|d| d.id.clone())
    }

    /// Every computer that may log: its device id. As [`Self::logs`], for the log lane.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn log_ids(&self) -> Vec<String> {
        self.kept.lock().map_or_else(
            |_| Vec::new(),
            |k| k.loggers.iter().flatten().map(|d| d.id.clone()).collect(),
        )
    }

    /// What TLS asks at each handshake: who holds a key, and whether the window is open now.
    pub fn verifier(self: &Arc<Self>) -> (tls::Paired, tls::Pairing) {
        let (paired, open) = (self.clone(), self.clone());
        (
            Arc::new(move |pin: &[u8; 32]| paired.paired(pin)),
            Arc::new(move || open.pairing(Instant::now())),
        )
    }

    /// Every paired computer's device id.
    pub fn ids(&self) -> Vec<String> {
        self.kept.lock().map_or_else(
            |_| Vec::new(),
            |k| k.devices.iter().flatten().map(|d| d.id.clone()).collect(),
        )
    }

    /// Told each time who is paired changes.
    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.revision.subscribe()
    }

    fn revised(&self) {
        self.revisions.fetch_add(1, Ordering::SeqCst);
        self.revision.send_modify(|r| *r = r.wrapping_add(1));
    }

    /// How many times who is paired has changed, read without a lock: Stop's second road asks the
    /// book again only when this moves, never on a Stop's own path.
    pub fn revisions(&self) -> u64 {
        self.revisions.load(Ordering::SeqCst)
    }

    /// The book's lock, held by a test as a slow reader would hold it, until the guard goes.
    #[cfg(test)]
    pub(crate) fn held(&self) -> impl Sized + '_ {
        self.kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Open the pairing window: a press at the shack, and the approval itself. A new code, for ten
    /// minutes, in place of any window already open. Refused with no key (`noKey`), a store that
    /// would not give up the paired computers, or [`MAX_PAIRED`] of them already (`lanFull`).
    pub fn open(&self, now: Instant, wall_ms: u64) -> Result<(), &'static str> {
        self.open_for(now, wall_ms, Role::Operate)
    }

    /// [`Self::open`], for `role`: the window pairs for that role and nothing else. A window for
    /// logging is refused too when the roles entry would not read.
    pub fn open_for(&self, now: Instant, wall_ms: u64, role: Role) -> Result<(), &'static str> {
        {
            let kept = self.kept.lock().map_err(|_| "credentialStoreUnavailable")?;
            if !matches!(kept.key, Key::Kept { .. }) {
                return Err("noKey");
            }
            let devices = kept.devices.as_ref().ok_or("credentialStoreUnavailable")?;
            if role == Role::Log && kept.loggers.is_none() {
                return Err("credentialStoreUnavailable");
            }
            if union(devices, kept.loggers.as_deref().unwrap_or(&[])) >= MAX_PAIRED {
                return Err("lanFull");
            }
        }
        let mut code = [0; 8];
        SystemRandom::new()
            .fill(&mut code)
            .map_err(|_| "serviceUnavailable")?;
        let serial = self.serial.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        *self.window.lock().map_err(|_| "serviceUnavailable")? = Some(Window {
            code,
            role,
            serial,
            until: now + PAIRING_FOR,
            closes_at: wall_ms.saturating_add(PAIRING_FOR.as_millis() as u64),
            wrong: 0,
        });
        Ok(())
    }

    /// Close the pairing window, if it is open.
    pub fn close(&self) {
        if let Ok(mut window) = self.window.lock() {
            *window = None;
        }
    }

    /// Is the pairing window open at `now`?
    pub fn pairing(&self, now: Instant) -> bool {
        self.window
            .lock()
            .is_ok_and(|w| w.as_ref().is_some_and(|w| now < w.until))
    }

    /// For a pairing that starts at `now`: which window it is, and the key its code gives.
    #[cfg(test)]
    pub(super) fn proof_key(&self, now: Instant) -> Option<(u64, ring::hmac::Key)> {
        self.proof_key_for(now)
            .map(|(serial, key, _)| (serial, key))
    }

    /// [`Self::proof_key`], with the role the window pairs for.
    pub(super) fn proof_key_for(&self, now: Instant) -> Option<(u64, ring::hmac::Key, Role)> {
        let window = self.window.lock().ok()?;
        let window = window.as_ref().filter(|w| now < w.until)?;
        Some((window.serial, pairing::code_key(&window.code)?, window.role))
    }

    /// The computer's proof over `transcript`, for a pairing started under window `serial`.
    /// Right closes the window for good (one pairing per code); wrong counts, and the third
    /// closes it. Checked in constant time.
    pub(super) fn check(
        &self,
        serial: u64,
        transcript: &[u8; 32],
        proof: &[u8],
        now: Instant,
    ) -> Checked {
        let Ok(mut slot) = self.window.lock() else {
            return Checked::Closed;
        };
        let Some(window) = slot
            .as_mut()
            .filter(|w| w.serial == serial && now < w.until)
        else {
            return Checked::Closed;
        };
        let right = pairing::code_key(&window.code)
            .is_some_and(|key| pairing::holds(&key, pairing::Side::Computer, transcript, proof));
        if right {
            *slot = None;
            return Checked::Right;
        }
        window.wrong = window.wrong.saturating_add(1);
        if window.wrong >= WRONG_PROOFS {
            *slot = None;
        }
        Checked::Wrong
    }

    /// Pair the key with this pin as `name`, for a pairing proved under the LAN station id `under`:
    /// kept in the store first, then admitted. Pairing a key already paired replaces its record.
    /// `pairingClosed` when the key has been reset since that proof, which was made for an
    /// identity that is gone; `pairingFull` with [`MAX_PAIRED`] paired already, or a list that
    /// would not fit; `unavailable` when the store will not keep it; `invalidRequest` for a name
    /// out of shape, which the pairing has already refused.
    pub(super) fn add(
        &self,
        pin: [u8; 32],
        name: &str,
        under: &str,
    ) -> Result<String, &'static str> {
        let _writing = self.writing.lock().map_err(|_| "unavailable")?;
        let (station_id, mut devices) = {
            let kept = self.kept.lock().map_err(|_| "unavailable")?;
            let Key::Kept { key, .. } = &kept.key else {
                return Err("unavailable");
            };
            // Asked under the store's lock, which a reset takes too, so no reset lands between.
            if key.station_id != under {
                return Err("pairingClosed");
            }
            (
                key.station_id.clone(),
                kept.devices.clone().ok_or("unavailable")?,
            )
        };
        if !valid_name(name) {
            return Err("invalidRequest");
        }
        devices.retain(|d| d.pin != pin);
        if devices.len() >= MAX_PAIRED || self.union_with(&devices, &pin) >= MAX_PAIRED {
            return Err("pairingFull");
        }
        let device = Device {
            pin,
            id: device_id(&pin),
            name: name.trim().to_string(),
        };
        devices.push(device.clone());
        let record = LanDevices {
            station_id,
            devices: devices.iter().map(Device::record).collect(),
        };
        if !fits(&record) {
            return Err("pairingFull");
        }
        self.vault
            .save_lan_devices(&record)
            .map_err(|_| "unavailable")?;
        // Admitted now that the store keeps it, and only under the key it was paired with.
        {
            let mut kept = self.kept.lock().map_err(|_| "unavailable")?;
            let same =
                matches!(&kept.key, Key::Kept { key, .. } if key.station_id == record.station_id);
            let Some(paired) = kept.devices.as_mut().filter(|_| same) else {
                return Err("unavailable");
            };
            paired.retain(|d| d.pin != pin);
            paired.push(device.clone());
        }
        self.revised();
        Ok(device.id)
    }

    /// Take `device` out of memory: refused from now on, and its session told to end. Returns
    /// whether it was paired. The store follows with [`Book::keep`].
    pub fn forget(&self, device: &str) -> bool {
        // Both roles: the computer leaves the one list the shack shows.
        let removed = self.kept.lock().is_ok_and(|mut kept| {
            let operated = kept.devices.as_mut().is_some_and(|devices| {
                let before = devices.len();
                devices.retain(|d| d.id != device);
                devices.len() != before
            });
            let gone: Vec<[u8; 32]> = kept
                .loggers
                .iter()
                .flatten()
                .filter(|d| d.id == device)
                .map(|d| d.pin)
                .collect();
            let logged = kept.loggers.as_mut().is_some_and(|loggers| {
                let before = loggers.len();
                loggers.retain(|d| d.id != device);
                loggers.len() != before
            });
            mark_log_removed(&mut kept, &gone);
            operated || logged
        });
        if removed {
            self.revised();
        }
        removed
    }

    /// Take every computer out of memory, and close the window: the first half of a reset. Returns
    /// their device ids. The store follows with [`Book::renew`].
    pub fn forget_all(&self) -> Vec<String> {
        self.close();
        let gone = self.kept.lock().map_or_else(
            |_| Vec::new(),
            |mut kept| {
                let mut gone: Vec<String> = match kept.devices.as_mut() {
                    Some(devices) => devices.drain(..).map(|d| d.id).collect(),
                    None => Vec::new(),
                };
                if let Some(loggers) = kept.loggers.as_mut() {
                    for d in loggers.drain(..) {
                        if !gone.contains(&d.id) {
                            gone.push(d.id);
                        }
                    }
                }
                gone
            },
        );
        self.revised();
        gone
    }

    /// Whether the store may still list a computer taken out of memory, or has lost those still
    /// paired: it has not been read yet, or it did not take the last [`Book::keep`] as it was.
    pub fn behind(&self) -> bool {
        self.behind.load(Ordering::SeqCst)
    }

    /// Write who is paired now to the store. If the store will not take it, its entry is deleted
    /// instead, so a restart admits nobody rather than a computer removed here. `Err` only when
    /// neither could be done.
    pub fn keep(&self) -> Result<(), &'static str> {
        let _writing = self
            .writing
            .lock()
            .map_err(|_| "credentialStoreUnavailable")?;
        self.behind.store(true, Ordering::SeqCst);
        // The log-removal marker first: whatever happens to the roles entry after, a key taken out
        // of the log stays out. Then the roles entry, on its own: an operate entry that does not
        // read must not keep a log role taken away from being written.
        let marked = self.keep_log_removed();
        let loggers = marked.and(self.keep_loggers());
        let record = {
            let kept = self.kept.lock().map_err(|_| "credentialStoreUnavailable")?;
            match (&kept.key, &kept.devices) {
                (Key::Kept { key, .. }, Some(devices)) => LanDevices {
                    station_id: key.station_id.clone(),
                    devices: devices.iter().map(Device::record).collect(),
                },
                // Nothing was read, so nothing is written over what the store holds.
                _ => return loggers,
            }
        };
        let refused = !record.devices.is_empty() && self.vault.save_lan_devices(&record).is_err();
        let operators = if refused || record.devices.is_empty() {
            self.vault.remove_lan_devices()
        } else {
            Ok(())
        };
        let kept = operators.and(loggers);
        // Refused and so deleted, the list is still to be written, for those who stay paired.
        self.behind
            .store(refused || kept.is_err(), Ordering::SeqCst);
        kept
    }

    /// [`Self::keep`]'s half for the roles entry, by the same rule: written, or deleted when the
    /// store will not take it, so a restart admits nobody to the log rather than one removed here.
    /// A roles entry that was never read is not written over.
    fn keep_loggers(&self) -> Result<(), &'static str> {
        let record = {
            let kept = self.kept.lock().map_err(|_| "credentialStoreUnavailable")?;
            match (&kept.key, &kept.loggers) {
                (Key::Kept { key, .. }, Some(loggers)) => LanDevices {
                    station_id: key.station_id.clone(),
                    devices: loggers.iter().map(Device::record).collect(),
                },
                _ => return Ok(()),
            }
        };
        if !record.devices.is_empty() && self.vault.save_lan_loggers(&record).is_ok() {
            return Ok(());
        }
        self.vault.remove_lan_loggers()
    }

    /// Write the log-removal marker as it stands in memory. A marker never read is not written over.
    fn keep_log_removed(&self) -> Result<(), &'static str> {
        let record = {
            let kept = self.kept.lock().map_err(|_| "credentialStoreUnavailable")?;
            match (&kept.key, &kept.log_removed) {
                (Key::Kept { key, .. }, Some(pins)) => LoggersRemoved {
                    station_id: key.station_id.clone(),
                    pins: pins.iter().map(|p| hex(p)).collect(),
                },
                _ => return Ok(()),
            }
        };
        self.vault.save_lan_loggers_removed(&record)
    }

    /// How many computers the two lists hold together with one of pin `pin` added.
    fn union_with(&self, operators: &[Device], pin: &[u8; 32]) -> usize {
        let kept = self.kept.lock();
        let loggers = kept
            .as_ref()
            .ok()
            .and_then(|k| k.loggers.clone())
            .unwrap_or_default();
        let mut all: Vec<&Device> = operators.iter().collect();
        all.extend(
            loggers
                .iter()
                .filter(|l| operators.iter().all(|o| o.pin != l.pin)),
        );
        all.iter().filter(|d| d.pin != *pin).count()
    }

    /// ★ Pair the key with this pin as `name` for `role`, proved under the LAN station id `under`
    /// ([`Self::add`] for operating). Logging: kept in the roles entry first, then admitted to the
    /// log — never to operate. A computer already paired keeps the role it has: no role adds the
    /// other.
    pub(super) fn add_as(
        &self,
        pin: [u8; 32],
        name: &str,
        under: &str,
        role: Role,
    ) -> Result<String, &'static str> {
        match role {
            Role::Operate => self.add(pin, name, under),
            Role::Log => self.add_logger(pin, name, Some(under)),
        }
    }

    /// Give the log role to the key with this pin, as `name`: by a pairing proved under `under`,
    /// or (`None`) by a press at the shack for a computer paired already.
    fn add_logger(
        &self,
        pin: [u8; 32],
        name: &str,
        under: Option<&str>,
    ) -> Result<String, &'static str> {
        let _writing = self.writing.lock().map_err(|_| "unavailable")?;
        let (station_id, operators, mut loggers) = {
            let kept = self.kept.lock().map_err(|_| "unavailable")?;
            let Key::Kept { key, .. } = &kept.key else {
                return Err("unavailable");
            };
            if under.is_some_and(|under| key.station_id != under) {
                return Err("pairingClosed");
            }
            (
                key.station_id.clone(),
                kept.devices.clone().ok_or("unavailable")?,
                kept.loggers.clone().ok_or("unavailable")?,
            )
        };
        if !valid_name(name) {
            return Err("invalidRequest");
        }
        loggers.retain(|d| d.pin != pin);
        let others = loggers
            .iter()
            .filter(|l| operators.iter().all(|o| o.pin != l.pin))
            .count();
        let fresh = operators.iter().all(|o| o.pin != pin);
        if operators.len() + others + usize::from(fresh) > MAX_PAIRED {
            return Err("pairingFull");
        }
        let device = Device {
            pin,
            id: device_id(&pin),
            name: name.trim().to_string(),
        };
        loggers.push(device.clone());
        let record = LanDevices {
            station_id,
            devices: loggers.iter().map(Device::record).collect(),
        };
        if !fits(&record) {
            return Err("pairingFull");
        }
        // Paired or given the log at the shack: the shack's word, which lifts an earlier removal
        // from the log. Kept before the roles entry, and refused while the marker will not read.
        let lifted = self
            .kept
            .lock()
            .map_err(|_| "unavailable")
            .and_then(|mut kept| {
                let removed = kept.log_removed.as_mut().ok_or("unavailable")?;
                removed.retain(|p| *p != pin);
                Ok(())
            });
        lifted?;
        self.keep_log_removed().map_err(|_| "unavailable")?;
        self.vault
            .save_lan_loggers(&record)
            .map_err(|_| "unavailable")?;
        {
            let mut kept = self.kept.lock().map_err(|_| "unavailable")?;
            let same =
                matches!(&kept.key, Key::Kept { key, .. } if key.station_id == record.station_id);
            let Some(list) = kept.loggers.as_mut().filter(|_| same) else {
                return Err("unavailable");
            };
            list.retain(|d| d.pin != pin);
            list.push(device.clone());
        }
        self.revised();
        Ok(device.id)
    }

    /// ★ A press at the shack: give `role` to the paired computer `device`, with no code — its
    /// key is pinned already. Refused for a computer not paired (`notPaired`).
    pub fn grant(&self, device: &str, role: Role) -> Result<(), &'static str> {
        let (pin, name, station_id) = {
            let kept = self.kept.lock().map_err(|_| "unavailable")?;
            let Key::Kept { key, .. } = &kept.key else {
                return Err("unavailable");
            };
            let known = kept
                .devices
                .iter()
                .flatten()
                .chain(kept.loggers.iter().flatten())
                .find(|d| d.id == device)
                .ok_or("notPaired")?;
            (known.pin, known.name.clone(), key.station_id.clone())
        };
        match role {
            Role::Log => self.add_logger(pin, &name, None).map(|_| ()),
            Role::Operate => self.add(pin, &name, &station_id).map(|_| ()),
        }
    }

    /// ★ A press at the shack: take `role` from `device`, keeping any other it holds. Out of memory
    /// first, so its session on that lane is refused at once, then out of the store
    /// ([`Self::keep`]'s rule). A computer left with no role is no longer paired. Whether it held
    /// the role.
    #[cfg(test)]
    pub fn revoke(&self, device: &str, role: Role) -> Result<bool, &'static str> {
        let removed = self.drop_role(device, role);
        if removed {
            self.keep()?;
        }
        Ok(removed)
    }

    /// The first half of taking a role away: `role` taken from `device` in memory only, so that lane
    /// refuses it at once. Whether it held the role. The store follows with [`Self::keep`], after
    /// anything that must not wait on it — the station control a computer loses with *operate*.
    pub fn drop_role(&self, device: &str, role: Role) -> bool {
        let removed = self.kept.lock().is_ok_and(|mut kept| {
            if role == Role::Log {
                let gone: Vec<[u8; 32]> = kept
                    .loggers
                    .iter()
                    .flatten()
                    .filter(|d| d.id == device)
                    .map(|d| d.pin)
                    .collect();
                mark_log_removed(&mut kept, &gone);
            }
            let list = match role {
                Role::Operate => kept.devices.as_mut(),
                Role::Log => kept.loggers.as_mut(),
            };
            list.is_some_and(|list| {
                let before = list.len();
                list.retain(|d| d.id != device);
                list.len() != before
            })
        });
        if removed {
            self.revised();
        }
        removed
    }

    /// A new LAN key with nobody paired to it, kept in the store: the second half of a reset. The
    /// old computers leave the store first, so if the new key cannot be kept they are gone anyway,
    /// and the old key admits nobody.
    pub fn renew(&self) -> Result<(), &'static str> {
        self.make(true)
    }

    /// What the shack shows: the key's fingerprint, the window while it is open, the computers.
    pub fn view(&self, now: Instant) -> View {
        let mut view = View::default();
        if let Ok(kept) = self.kept.lock() {
            if let Key::Kept { fingerprint, .. } = &kept.key {
                view.key = Some(fingerprint.clone());
            }
            let operators = kept.devices.as_deref().unwrap_or(&[]);
            let loggers = kept.loggers.as_deref().unwrap_or(&[]);
            for d in operators.iter().chain(
                loggers
                    .iter()
                    .filter(|l| operators.iter().all(|o| o.pin != l.pin)),
            ) {
                view.devices.push(ComputerView {
                    id: d.id.clone(),
                    name: d.name.clone(),
                    key: hex(&d.pin),
                    operate: operators.iter().any(|o| o.pin == d.pin),
                    log: loggers.iter().any(|l| l.pin == d.pin),
                });
            }
        }
        if let Ok(window) = self.window.lock() {
            view.pairing = window
                .as_ref()
                .filter(|w| now < w.until)
                .map(|w| PairingView {
                    code: hex(&w.code),
                    role: w.role,
                    closes_at: w.closes_at,
                });
        }
        view
    }
}

/// A key the store gave, ready to keep: its station id an id, its document a P-256 key.
fn kept(key: LanKey) -> Option<Key> {
    if !identifier(&key.station_id) {
        return None;
    }
    let identity = tls::Identity::new(&key.pkcs8, key.station_id.clone())?;
    let spki = tempo_stream::protocol::hex_bytes(identity.public_key())?;
    Some(Key::Kept {
        fingerprint: hex(digest(&SHA256, &spki).as_ref()),
        key,
    })
}

/// Write `pins` down as taken out of the log, the newest last, within [`LOG_REMOVED`]. Nothing while
/// the marker never read (its `None` already admits nobody to the log).
fn mark_log_removed(kept: &mut Kept, pins: &[[u8; 32]]) {
    if let Some(removed) = kept.log_removed.as_mut() {
        for pin in pins {
            removed.retain(|p| p != pin);
            removed.push(*pin);
        }
        let over = removed.len().saturating_sub(LOG_REMOVED);
        removed.drain(..over);
    }
}

/// How many computers two lists hold together, one per key.
fn union(operators: &[Device], loggers: &[Device]) -> usize {
    operators.len()
        + loggers
            .iter()
            .filter(|l| operators.iter().all(|o| o.pin != l.pin))
            .count()
}

/// No two records hold the same key.
fn unique(devices: &[Device]) -> bool {
    devices
        .iter()
        .enumerate()
        .all(|(i, d)| devices[..i].iter().all(|e| e.pin != d.pin))
}
