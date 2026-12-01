//! The shared station log's messages: what a Client and its Home say to each other on the log lane,
//! and the bounds each holds the other to. Pure — no socket, no store, no clock.
//!
//! The store half is [`super::share`]; the lane that carries these, and the session it rides
//! (Remote's hello, after the TLS and the pinned keys), are the app's.
//!
//! # On Remote's frames
//!
//! Every message is one JSON text, encoded by [`encode`] and read by [`decode_to_home`] /
//! [`decode_to_client`]. It goes on Remote's own command-link frames unchanged
//! (`tempo_client::wire`): a text of up to a frame goes whole, a longer one as that wire's pieces,
//! put back together before it is read here. Nothing in this module knows the frame size. It bounds
//! a whole message at [`MESSAGE_BYTES`], far under what the frames' assembly takes, and [`pack`]
//! splits records and feed items into chunks that each fit, so no sender builds a message the other
//! end refuses.
//!
//! # The conversation
//!
//! - **The Client opens** the lane ([`ToHome::Open`]) with the log version, its outbox's identity,
//!   the Home epoch its copy is of and its feed cursor. **Home welcomes** it ([`ToClient::Welcome`])
//!   with its epoch, the high-water of that outbox (the Client sends every entry past it, in order),
//!   its feed head and its row count (the first copy's progress), and, after a restore, the moment
//!   the restored log is of. Or Home refuses it by name ([`ToClient::Refused`]) and closes.
//! - **The Client sends its outbox**, one [`ToHome::Op`] per entry, by number. Home answers each
//!   ([`ToClient::Answer`]): applied, imported (with the import's counts) or refused with the
//!   reason and the row as Home holds it now. A refusal never holds the queue up.
//! - **Home sends its feed** ([`ToClient::Feed`]): each contact whole as its own-log ADIF, or its
//!   tombstone, numbered, from the Client's cursor on and then live.
//!
//! # What a Client can say, and what it cannot
//!
//! The ops are [`ShareOp`]'s: a contact, contacts, an edit, the QSL marks, a satellite tag, a DXCC,
//! the kept-as-written fields, a delete, an import chunk. **An upload stamp and a purge have no
//! form here at all**: stamps are Home's bookkeeping, and a purge is Home's alone. Nothing names a
//! setting, a credential, the radio or the station: the lane can only ever carry the log.
//!
//! # Total decoders
//!
//! Every byte from a peer is untrusted. [`decode_to_home`] and [`decode_to_client`] answer any
//! bytes of any length with a message or a [`Refused`], and never panic (the proptests below).
//! serde refuses what is shaped wrong — an unknown key, a missing one, a wrong type, an id that is
//! not one; [`Validate`] refuses what is shaped right but out of bounds — too many records, a
//! record too long, a field name that is not one. The records' content is not read here: Home
//! reads each through its own import reader and canonicaliser, and what it keeps of a peer's
//! record (no stamps, no confirmations, no `APP_NEXUS_*` but the id) is its rule there.
//!
//! # Versions
//!
//! One number, [`LOG_VERSION`], both ends' alike or nothing passes. It is read off the opening
//! message BEFORE that message's shape is checked, so a build that changed the shape is still told
//! which side to update and never just "malformed" ([`Refused::Version`], [`update_side`]): Home
//! refuses an open of another version, and a Client refuses a welcome of another version, each
//! naming the older side.

use serde::{Deserialize, Serialize};

use super::{FieldEdit, QslVia, QsoEdit, RecordId};

/// The log lane's version. Both ends must speak the same one.
pub const LOG_VERSION: u32 = 1;

/// The largest message either way, encoded. A message over it is refused, whole, before it is
/// parsed; [`encode`] refuses to make one.
pub const MESSAGE_BYTES: usize = 1 << 20;

/// The largest one record may be, as own-log ADIF. A contact is a few hundred bytes; a lifetime
/// log's largest, with long notes and another logger's fields, a few KB.
pub const RECORD_BYTES: usize = 32 * 1024;

/// The most records one message may carry (an import chunk, a contest merge's contacts), and the
/// most feed items: the writer's chunk ([`super::writer::CHUNK_ROWS`]).
pub const RECORDS: usize = super::writer::CHUNK_ROWS;

/// The longest any other text may be: a name, a comment, notes, a kept field's value.
pub const TEXT_BYTES: usize = 4096;

/// The longest field name ([`FieldEdit::tag`]).
pub const TAG_CHARS: usize = 64;

/// The most kept-as-written fields one change may set.
pub const FIELDS: usize = 100;

/// The longest outbox identity or concurrency key.
pub const KEY_CHARS: usize = 64;

/// Why a message was refused. Deliberately without detail beyond the version: the reason is turned
/// into a fixed refusal, never shown or logged verbatim.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    TooLarge,
    Malformed,
    OutOfBounds,
    /// An opening message of another log version: the one it named.
    Version(u32),
}

/// Which end must update.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Home,
    Client,
}

/// Which side to update when this end, `us`, speaks [`LOG_VERSION`] and the other end `theirs`:
/// the older one. `None` for the same version.
pub fn update_side(us: Side, theirs: u32) -> Option<Side> {
    let them = match us {
        Side::Home => Side::Client,
        Side::Client => Side::Home,
    };
    match theirs.cmp(&LOG_VERSION) {
        std::cmp::Ordering::Equal => None,
        std::cmp::Ordering::Less => Some(them),
        std::cmp::Ordering::Greater => Some(us),
    }
}

/// A Client to its Home.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ToHome {
    /// The first message on the lane.
    #[serde(rename_all = "camelCase")]
    Open {
        version: u32,
        /// This store's outbox identity ([`super::share::OUTBOX_ID`]), as text. Home keys the
        /// high-water on it with the computer the session's pinned key names.
        outbox: String,
        /// The Home epoch the Client's copy is of; `None` before its first copy.
        epoch: Option<i64>,
        /// The last feed number the Client applied.
        cursor: u64,
        /// The Client is joining: its outbox holds its log as a join's import
        /// ([`ShareOp::Import`]). Home takes an import only from an outbox it has opened a join
        /// for, once.
        #[serde(default)]
        join: bool,
    },
    /// One outbox entry.
    #[serde(rename_all = "camelCase")]
    Op {
        /// Its outbox number.
        n: u64,
        /// Made with the Client's contest switch on: Home holds its upload.
        contest: bool,
        op: ShareOp,
    },
}

/// A Home to a Client.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ToClient {
    /// The answer to an open.
    #[serde(rename_all = "camelCase")]
    Welcome {
        version: u32,
        /// Home's log epoch. Not the one the Client named: its copy is of another log.
        epoch: i64,
        /// The highest outbox number Home has taken from this outbox.
        acked: u64,
        /// Home's feed head.
        head: u64,
        /// How many contacts Home's log holds: the first copy's "n of this many".
        rows: u64,
        /// After a restore, the moment the restored log is of, Unix seconds: the Client sends back
        /// its own contacts made after it that the log lacks.
        restored_at: Option<u64>,
    },
    /// The answer to one outbox entry.
    #[serde(rename_all = "camelCase")]
    Answer { n: u64, outcome: Outcome },
    /// Feed items, in feed order.
    #[serde(rename_all = "camelCase")]
    Feed { items: Vec<WireFeedItem> },
    /// The open refused; the lane closes after it.
    #[serde(rename_all = "camelCase")]
    Refused { reason: LaneRefusal },
}

/// What Home did with one outbox entry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Outcome {
    Applied,
    /// An import chunk, through Home's import and its duplicate rule.
    #[serde(rename_all = "camelCase")]
    Imported {
        added: u64,
        updated: u64,
        duplicates: u64,
    },
    /// Not applied. The Client lists it, with the row as Home now holds it.
    #[serde(rename_all = "camelCase")]
    Refused {
        why: Why,
        /// The contact as Home holds it now, as own-log ADIF; `None` when it is gone.
        row_now: Option<String>,
    },
}

/// Why Home did not apply a change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// The contact changed at Home since the Client's edit was made (the edit key, or a kept
    /// field's value, no longer matches).
    Changed,
    /// The contact is not in Home's log.
    Gone,
    /// Not a change this Client may make.
    NotAllowed,
    /// A record Home's reader could not take.
    Unreadable,
}

/// Why Home refused an open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum LaneRefusal {
    /// The log versions differ: this side must update.
    #[serde(rename_all = "camelCase")]
    Version { update: Side },
    /// Home cannot hold a shared log (its own log is on the 1.13 path).
    NotHome,
    /// This computer does not hold the log role at Home.
    NotLogging,
    /// An opening message Home could not read.
    Malformed,
}

/// One feed item on the wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WireFeedItem {
    pub seq: u64,
    #[serde(with = "id_text")]
    pub id: RecordId,
    /// The contact whole, as own-log ADIF; `None`: it is gone.
    pub record: Option<String>,
}

/// A change a Client sends Home, addressed by the contact's id where it names one. An upload stamp
/// and a purge have no variant: a Client cannot say either.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum ShareOp {
    /// One new contact, as own-log ADIF, carrying the id the Client minted.
    #[serde(rename_all = "camelCase")]
    AppendOne { record: String },
    /// New contacts in order: a contest log merged into the general one.
    #[serde(rename_all = "camelCase")]
    AppendRows { records: Vec<String> },
    /// The edit form's change, with the key of the row as the Client held it.
    #[serde(rename_all = "camelCase")]
    Edit {
        #[serde(with = "id_text")]
        id: RecordId,
        /// Boxed: an edit is the largest op by far, and an enum is as big as its widest variant.
        edit: Box<QsoEdit>,
        base_key: String,
    },
    #[serde(rename_all = "camelCase")]
    MarkQslSent {
        #[serde(with = "id_text")]
        id: RecordId,
        #[serde(with = "via_code")]
        via: Option<QslVia>,
        date_unix: u64,
    },
    #[serde(rename_all = "camelCase")]
    MarkQslCard {
        #[serde(with = "id_text")]
        id: RecordId,
        received: bool,
        date_unix: u64,
    },
    #[serde(rename_all = "camelCase")]
    SetSatTag {
        #[serde(with = "id_text")]
        id: RecordId,
        sat_name: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    SetDxcc {
        #[serde(with = "id_text")]
        id: RecordId,
        dxcc: Option<u32>,
        country: Option<String>,
    },
    /// The contact card's changes to kept-as-written fields, each with the value it was made
    /// against, so Home refuses one the contact no longer holds as a local window would.
    #[serde(rename_all = "camelCase")]
    SetFields {
        #[serde(with = "id_text")]
        id: RecordId,
        fields: Vec<FieldEdit>,
    },
    #[serde(rename_all = "camelCase")]
    Delete {
        #[serde(with = "id_text")]
        id: RecordId,
    },
    /// The Client's contest switch went off: Home releases the uploads it held for the contacts
    /// this Client made with it on. In outbox order, so it always follows them.
    ContestOff,
    /// Chunk `chunk` (from 0) of a joining computer's log, `of` chunks, through Home's own import
    /// and its duplicate rule. Sent only by a join, and taken only from an outbox Home has opened
    /// a join for; Home keeps nothing of a record but the contact and its upload stamps.
    #[serde(rename_all = "camelCase")]
    Import {
        chunk: u32,
        of: u32,
        records: Vec<String>,
    },
}

/// Bounds a parsed message must also meet.
pub trait Validate {
    fn valid(&self) -> bool;
}

fn text_ok(s: &str) -> bool {
    s.len() <= TEXT_BYTES
}

fn opt_text_ok(s: &Option<String>) -> bool {
    s.as_deref().is_none_or(text_ok)
}

fn record_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= RECORD_BYTES
}

fn records_ok(rs: &[String]) -> bool {
    !rs.is_empty() && rs.len() <= RECORDS && rs.iter().all(|r| record_ok(r))
}

/// A key or identity: printable ASCII, never empty.
fn key_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= KEY_CHARS && s.bytes().all(|b| b.is_ascii_graphic())
}

/// Every text an edit carries, wherever in it, within [`TEXT_BYTES`] — walked off its JSON so a
/// field added to [`QsoEdit`] is bounded by existing.
fn edit_ok(e: &QsoEdit) -> bool {
    fn walk(v: &serde_json::Value) -> bool {
        match v {
            serde_json::Value::String(s) => text_ok(s),
            serde_json::Value::Array(a) => a.iter().all(walk),
            serde_json::Value::Object(o) => o.values().all(walk),
            _ => true,
        }
    }
    serde_json::to_value(e).is_ok_and(|v| walk(&v))
}

fn field_ok(f: &FieldEdit) -> bool {
    !f.tag.is_empty()
        && f.tag.len() <= TAG_CHARS
        && f.tag
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        && opt_text_ok(&f.old)
        && opt_text_ok(&f.new)
}

impl Validate for ShareOp {
    fn valid(&self) -> bool {
        match self {
            ShareOp::AppendOne { record } => record_ok(record),
            ShareOp::AppendRows { records } => records_ok(records),
            ShareOp::Edit { edit, base_key, .. } => key_ok(base_key) && edit_ok(edit),
            ShareOp::MarkQslSent { .. }
            | ShareOp::MarkQslCard { .. }
            | ShareOp::Delete { .. }
            | ShareOp::ContestOff => true,
            ShareOp::SetSatTag { sat_name, .. } => opt_text_ok(sat_name),
            ShareOp::SetDxcc { country, .. } => opt_text_ok(country),
            ShareOp::SetFields { fields, .. } => {
                !fields.is_empty() && fields.len() <= FIELDS && fields.iter().all(field_ok)
            }
            ShareOp::Import { chunk, of, records } => chunk < of && records_ok(records),
        }
    }
}

/// A number the store keeps as SQLite's signed INTEGER — an outbox number, a feed number, a count:
/// at most `i64::MAX`. A bigger one is refused here, never clamped where it is stored: a high-water
/// held at the clamp would let every bigger number past it, and the same change be applied again on
/// every resend.
fn counted(n: u64) -> bool {
    n <= i64::MAX as u64
}

/// An outbox or feed number: counted from 1.
fn numbered(n: u64) -> bool {
    n > 0 && counted(n)
}

impl Validate for ToHome {
    fn valid(&self) -> bool {
        match self {
            ToHome::Open { outbox, cursor, .. } => key_ok(outbox) && counted(*cursor),
            ToHome::Op { n, op, .. } => numbered(*n) && op.valid(),
        }
    }
}

impl Validate for ToClient {
    fn valid(&self) -> bool {
        match self {
            ToClient::Welcome {
                acked, head, rows, ..
            } => counted(*acked) && counted(*head) && counted(*rows),
            ToClient::Refused { .. } => true,
            ToClient::Answer { n, outcome } => {
                numbered(*n)
                    && match outcome {
                        Outcome::Refused { row_now, .. } => {
                            row_now.as_deref().is_none_or(record_ok)
                        }
                        Outcome::Applied | Outcome::Imported { .. } => true,
                    }
            }
            ToClient::Feed { items } => {
                !items.is_empty()
                    && items.len() <= RECORDS
                    && items
                        .iter()
                        .all(|i| numbered(i.seq) && i.record.as_deref().is_none_or(record_ok))
            }
        }
    }
}

/// A message as its bytes: JSON text. Refused ([`Refused::TooLarge`]) when it would be over
/// [`MESSAGE_BYTES`], and ([`Refused::OutOfBounds`]) when it breaks a bound the other end checks —
/// a sender never sends what the receiver refuses.
pub fn encode<T: Serialize + Validate>(message: &T) -> Result<Vec<u8>, Refused> {
    if !message.valid() {
        return Err(Refused::OutOfBounds);
    }
    let bytes = serde_json::to_vec(message).map_err(|_| Refused::Malformed)?;
    if bytes.len() > MESSAGE_BYTES {
        return Err(Refused::TooLarge);
    }
    Ok(bytes)
}

/// The version an opening message names, read before its shape is checked: `Some` only for a JSON
/// object whose `type` is `kind` and whose `version` is a number that fits.
fn opening_version(bytes: &[u8], kind: &str) -> Option<u32> {
    #[derive(Deserialize)]
    struct Head<'a> {
        #[serde(rename = "type", borrow)]
        kind: std::borrow::Cow<'a, str>,
        version: Option<serde_json::Value>,
    }
    let head: Head = serde_json::from_slice(bytes).ok()?;
    if head.kind != kind {
        return None;
    }
    head.version?.as_u64().and_then(|v| u32::try_from(v).ok())
}

fn decode<T>(bytes: &[u8], opening: &str) -> Result<T, Refused>
where
    T: for<'de> Deserialize<'de> + Validate,
{
    if bytes.len() > MESSAGE_BYTES {
        return Err(Refused::TooLarge);
    }
    if let Some(v) = opening_version(bytes, opening) {
        if v != LOG_VERSION {
            return Err(Refused::Version(v));
        }
    }
    let value: T = serde_json::from_slice(bytes).map_err(|_| Refused::Malformed)?;
    if value.valid() {
        Ok(value)
    } else {
        Err(Refused::OutOfBounds)
    }
}

/// Read a message a Client sent: any bytes, a message or a refusal. An open of another version is
/// [`Refused::Version`], whatever else it holds.
pub fn decode_to_home(bytes: &[u8]) -> Result<ToHome, Refused> {
    decode(bytes, "open")
}

/// Read a message a Home sent: any bytes, a message or a refusal. A welcome of another version is
/// [`Refused::Version`], whatever else it holds.
pub fn decode_to_client(bytes: &[u8]) -> Result<ToClient, Refused> {
    decode(bytes, "welcome")
}

/// `items` in chunks, in order, that each go in one message with room to spare: at most
/// [`RECORDS`] of them and at most half of [`MESSAGE_BYTES`] of their encoded JSON. An item that
/// cannot be measured goes in a chunk of its own, where [`encode`] answers for it.
pub fn pack<T: Serialize>(items: Vec<T>) -> Vec<Vec<T>> {
    let budget = MESSAGE_BYTES / 2;
    let mut out: Vec<Vec<T>> = Vec::new();
    let mut chunk: Vec<T> = Vec::new();
    let mut bytes = 0usize;
    for item in items {
        let size = serde_json::to_vec(&item).map_or(budget, |v| v.len() + 1);
        if !chunk.is_empty() && (chunk.len() == RECORDS || bytes + size > budget) {
            out.push(std::mem::take(&mut chunk));
            bytes = 0;
        }
        bytes += size;
        chunk.push(item);
    }
    if !chunk.is_empty() {
        out.push(chunk);
    }
    out
}

/// A [`RecordId`] as its text form (`posid:nonce:seq`, `~hash`), read back by its own parser: an id
/// that is not one is a malformed message.
mod id_text {
    use super::RecordId;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(id: &RecordId, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(id)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<RecordId, D::Error> {
        let text = std::borrow::Cow::<'de, str>::deserialize(d)?;
        text.parse()
            .map_err(|_| serde::de::Error::custom("not a record id"))
    }
}

/// A [`QslVia`] as its ADIF code (`B`, `D`, `E`), or `null`.
mod via_code {
    use super::QslVia;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(via: &Option<QslVia>, s: S) -> Result<S::Ok, S::Error> {
        match via {
            Some(v) => s.serialize_some(v.code()),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<QslVia>, D::Error> {
        match Option::<std::borrow::Cow<'de, str>>::deserialize(d)? {
            None => Ok(None),
            Some(code) => match code.as_ref() {
                "B" => Ok(Some(QslVia::Bureau)),
                "D" => Ok(Some(QslVia::Direct)),
                "E" => Ok(Some(QslVia::Electronic)),
                _ => Err(serde::de::Error::custom("not a QSL route")),
            },
        }
    }
}

#[cfg(test)]
#[path = "share_wire/tests.rs"]
mod tests;
