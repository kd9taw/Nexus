//! The shared station log's half in the store: what one computer's log keeps so that several
//! computers can log into one station log — the change feed a Home sends from, the outbox a Client
//! sends from, the high-water a Home acknowledges each Client's outbox to, the Home a Client
//! follows, and the log's epoch.
//!
//! One computer is **Home** and holds the station log; each other is a **Client** with a full
//! copy of it. A Client's change is written to its own store AND to its outbox, and the outbox is
//! sent to Home in order; Home applies each change and sends every change it commits, from every
//! source, back out on its feed. This module is the part of that which lives in SQLite. The wire
//! is [`super::share_wire`]; the lane that moves messages between the two is the app's.
//!
//! # The tables, and the transaction each is written in
//!
//! # Nothing of it exists while the log is not shared
//!
//! ⭐ **A store with sharing off is exactly the store it was before this module**: none of these
//! tables, no trigger, no `log_meta` key of theirs, and no write at open — so every write, import,
//! conversion and 1.13-path launch costs what it always did. They are made when the computer joins a
//! shared log, as Home or as a Client ([`LogDb::enable_sharing`]), and the feed's part goes again
//! when it leaves ([`LogDb::disable_sharing`]); the outbox stays, since a computer that leaves keeps
//! its unsent changes. Pinned by `a_store_with_sharing_off_has_none_of_it`.
//!
//! - **`share_feed`**: one row per contact the log holds or has held — its id, the feed number it
//!   last changed at, and whether it is gone (a tombstone). Written by **triggers on `qso`**, so
//!   every write to a contact moves it, in the very statement that writes the contact: an append, an
//!   edit, a QSL mark, a delete, a purge, an import, an upload stamp, a confirmation download, a
//!   one-time conversion, another window's change and a change an OLDER build makes to a store this
//!   build has opened. History cannot serve here: it skips stamps by design. One row per contact,
//!   upserted, so the feed never outgrows the log plus its tombstones and needs no compaction. The
//!   number is one past the largest the feed holds (`MAX(seq) + 1`, read off the number's own
//!   index), so it only ever rises and there is no separate counter to disagree with it.
//!
//!   ⚠️ **What the feed costs, measured** (release, 150,000 contacts, the timing test below): a bulk
//!   write of 150,000 contacts took about 4 times as long with it as without, by the writer's batches
//!   and the conversion's bulk insert alike — the feed's own B-tree writes, a row each. A contact the
//!   operator logs pays microseconds beside its commit's fsync. That is why the feed exists only
//!   while the log is shared: then it is the price of the feature, and never otherwise. Triggers
//!   rather than code in [`LogDb::apply`], so that while it does exist every writer moves it — an
//!   older build's above all, which an operator moving between builds makes a real path.
//! - **`share_outbox`**: a Client's changes still to send, numbered `n` in the order they were
//!   made. Written by [`LogDb::apply`] **in the transaction that writes the change's rows**
//!   ([`super::sqlite::Batch::outbox`]): a crash keeps both or neither. The outbox IS the queue;
//!   there is no second one to fall out of step with it. `AUTOINCREMENT`, so a number is never
//!   used twice — an emptied queue starting again at 1 would read at Home as a replay of what it
//!   already took, and be dropped.
//! - **`share_acked`**: at Home, the highest outbox number it has taken from each Client's outbox
//!   — applied, or refused and answered. Moved **in the transaction that applies the change**
//!   ([`super::sqlite::Batch::ack`]), and that transaction refuses a number at or under it
//!   ([`super::sqlite::Error::Replayed`]), so a Client resending after Home died between commit
//!   and answer never has a change applied twice. A change written in several chunks carries its
//!   number on EVERY chunk, each checked, and moves the high-water on its last ([`Ack::last`]): a
//!   resend of a change Home took whole is refused at its first chunk, before any of it is written
//!   again. ⚠️ A change Home took only part of before it died passes the check and its first chunks
//!   are written again: Home writes a Client's multi-chunk ops — appends and imports, by id — so
//!   that a row it already holds is kept, never overwritten (its import rule), which makes that
//!   repeat harmless. That rule is the Home backend's to keep.
//!
//!   ⚠️ **A Client store file copied back over the live one by hand rewinds its outbox numbers**
//!   (`sqlite_sequence` with it), so its next changes are numbered at or under Home's high-water
//!   and would be refused as replays. Whoever answers a Client's hello treats a Client whose largest
//!   number is under the high-water it holds as such a store, and has it draw a new outbox identity
//!   ([`OUTBOX_ID`]) — the mirror of the epoch rule below.
//! - **`share_joins`**: at Home, the outboxes a join is open for ([`LogDb::open_join`]): the only
//!   ones whose import ([`super::share_wire::ShareOp::Import`]) Home takes, and each only until its
//!   last chunk is in. A join is a once-per-outbox event; a computer that leaves draws a new outbox.
//! - **`share_link`**: at a Client, the Home it follows — the station, the epoch its copy is of, and
//!   the last feed number applied. One row or none. The cursor moves **in the transaction that
//!   writes the feed's rows** ([`super::sqlite::Batch::cursor`]): a crash between the two re-reads
//!   a chunk, and never skips one.
//!
//! - **`share_mine`**: at a Client, the contacts this store put in itself — the id of every contact
//!   an outbox entry appends ([`OutboxEntry::mine`]) and when it was made, written with the entry.
//!   After Home's log is restored from a backup, these are the contacts this computer sends back
//!   (the ones made after the backup's moment that the restored log lacks): an id alone cannot say
//!   which computer made a contact, since a minted id's nonce is drawn per open log.
//! - **`share_refused`**: at a Client, the changes Home did not take, each with why and the contact
//!   as Home held it then: an outbox entry Home refused moves here in one transaction
//!   ([`LogDb::refuse_entry`]) and the queue moves on. The list the operator is shown.
//!
//! And three values in `log_meta`: [`EPOCH`], the log's identity, [`EPOCH_AT`], the moment the log
//! is of when the epoch was drawn, and [`OUTBOX_ID`], this store's outbox's.
//!
//! # The epoch
//!
//! A random number, drawn when sharing is turned on (the feed's numbers start again then, so every
//! Client copies the log again), and drawn again whenever the
//! log is replaced wholesale in a way the feed cannot describe row by row: a one-statement clear
//! ([`super::sqlite::Batch::clear`]) and a replacement of the store ([`LogDb::roll_epoch`], for a
//! restore). A Client whose copy is of another epoch drops it and copies the log again. A purge that
//! names its rows (the operator's Clear) leaves a tombstone per contact on the feed, which a Client
//! follows like any delete, so it does not need one.
//!
//! ⚠️ **A store file copied back over the live one by hand keeps the epoch it had.** Its feed
//! numbers are the old ones too, so a Client holding a cursor past [`LogDb::feed_head`] is following
//! a log that went back: whoever answers a Client's hello treats that as a new epoch.
//!
//! # Turning it on, and older builds
//!
//! Turning sharing on puts every contact the log holds on the feed ([`LogDb::fill_feed`]), in
//! chunks, each its own transaction, from a rowid high-water kept in `log_meta` — so a fill cut short
//! by a crash carries on where it stopped, at the next open ([`LogDb::open`] resumes it while the
//! triggers are there, and does nothing else). A contact changed while the fill is under way keeps
//! the number its change gave it.
//!
//! The tables are new and `schema_version` does not move, as the history's did not: a build from
//! before them opens a shared store as it always did and never reads them, and what it writes still
//! moves the feed, because the triggers are part of the store.
//!
//! # What is NOT here
//!
//! The lane, the hello, the roles and pairing, the Home backend that turns a Client's op into a
//! change, the presses that turn sharing on and off, and the plumbing of these three batch fields
//! through the writer thread's `Change` (the outbox entry rides a change's FIRST chunk, the ack
//! EVERY chunk with `last` on the last, the cursor its LAST): the milestones that use them.

use std::collections::HashMap;

use rusqlite::{params, OptionalExtension};

use super::sqlite::{LogDb, Result};
use super::{QsoRecord, RecordId};

/// The `log_meta` key of the log's epoch (see the module header).
pub const EPOCH: &str = "log_epoch";

/// The `log_meta` key of the moment, Unix seconds, the log is of as of its epoch: the backup's
/// moment for a restore ([`LogDb::roll_epoch`]), and the moment itself for a clear or for sharing
/// turned on. A Client whose copy is of another epoch sends back its own contacts made after it
/// that the log lacks, and no others — so nothing cleared or deleted before it comes back.
pub const EPOCH_AT: &str = "log_epoch_at";

/// The `log_meta` key of this store's outbox identity: a random number minted the first time sharing
/// is turned on in this store, and kept when it is turned off. A Home keys its high-water on it together with the computer
/// ([`LogDb::acked`]): a computer that starts a new store (joining again, after leaving) starts a
/// new outbox at 1, and must not meet the high-water its old one left.
pub const OUTBOX_ID: &str = "share_outbox_id";

/// The `log_meta` key of a Client's contest switch as it last told Home of it
/// ([`LogDb::follow_contest`]).
const CONTEST_ON: &str = "share_contest_on";

/// The `log_meta` key of the feed fill's progress: the largest `qso` rowid put on the feed so far.
const FILL_ROWID: &str = "share_feed_fill_rowid";

/// The `log_meta` key that says the fill is done: every contact the store held before the feed
/// existed is on it.
const FILLED: &str = "share_feed_filled";

/// How many contacts one step of the fill puts on the feed, in one transaction of its own. The
/// whole fill of a 150,000-contact store took 80 ms (release; the `#[ignore]`d timing test), so a
/// step holds the store's lock for a few milliseconds.
pub const FILL_ROWS: usize = 16_384;

/// The tables, made when sharing is turned on ([`LogDb::enable_sharing`]) and never by an open.
/// `IF NOT EXISTS` throughout, so turning sharing on again after it was off keeps the outbox.
const TABLES: &str = "
CREATE TABLE IF NOT EXISTS share_feed (
  qso_id TEXT PRIMARY KEY NOT NULL,  -- the contact's id (APP_NEXUS_ID)
  seq    INTEGER NOT NULL UNIQUE,    -- the feed number it last changed at
  gone   INTEGER NOT NULL DEFAULT 0  -- 1: deleted, a tombstone
);
CREATE TABLE IF NOT EXISTS share_outbox (
  n         INTEGER PRIMARY KEY AUTOINCREMENT,  -- never reused, see the module header
  op        TEXT    NOT NULL,                   -- the change, as the wire carries it
  base_key  TEXT,                               -- an edit's concurrency key, as made
  made_unix INTEGER NOT NULL,
  contest   INTEGER NOT NULL DEFAULT 0          -- made with the contest switch on
);
CREATE TABLE IF NOT EXISTS share_acked (
  client TEXT PRIMARY KEY NOT NULL,  -- the computer and its outbox, as the lane names them
  n      INTEGER NOT NULL            -- the highest outbox number taken
);
CREATE TABLE IF NOT EXISTS share_mine (
  qso_id    TEXT PRIMARY KEY NOT NULL,  -- a contact this store put in itself
  made_unix INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS share_refused (
  n       INTEGER PRIMARY KEY,  -- its outbox number
  op      TEXT    NOT NULL,     -- the change, as the wire carries it
  why     TEXT    NOT NULL,     -- Home's reason, as the wire names it
  row_now TEXT,                 -- the contact as Home held it, own-log ADIF; NULL: gone
  at_unix INTEGER NOT NULL      -- when Home's answer came
);
CREATE TABLE IF NOT EXISTS share_joins (
  client TEXT PRIMARY KEY NOT NULL,  -- the computer and its outbox, as the lane names them
  done   INTEGER NOT NULL DEFAULT 0  -- 1: its import is all in; no other is taken from it
);
CREATE TABLE IF NOT EXISTS share_link (
  one     INTEGER PRIMARY KEY CHECK (one = 1),
  station TEXT    NOT NULL,          -- the Home's LAN station id
  epoch   INTEGER,                   -- the Home log's epoch this copy is of; NULL: not copied yet
  cursor  INTEGER NOT NULL DEFAULT 0 -- the last feed number applied
);
";

/// The feed's triggers, made with the tables and dropped when sharing is turned off.
///
/// ⚠️ They fire for every write to `qso`, whoever makes it. `INSERT … ON CONFLICT DO UPDATE` (the
/// writer's upsert) fires the UPDATE one for a row that was there and the INSERT one for a row that
/// was not; a delete by any means fires the DELETE one, `DELETE FROM qso` too.
const TRIGGERS: &str = "
CREATE TRIGGER IF NOT EXISTS share_feed_put AFTER INSERT ON qso BEGIN
  INSERT INTO share_feed (qso_id, seq, gone)
  VALUES (NEW.id, COALESCE((SELECT MAX(seq) FROM share_feed), 0) + 1, 0)
  ON CONFLICT(qso_id) DO UPDATE SET seq = excluded.seq, gone = 0;
END;
CREATE TRIGGER IF NOT EXISTS share_feed_change AFTER UPDATE ON qso BEGIN
  INSERT INTO share_feed (qso_id, seq, gone)
  SELECT OLD.id, COALESCE((SELECT MAX(seq) FROM share_feed), 0) + 1, 1
  WHERE OLD.id <> NEW.id
  ON CONFLICT(qso_id) DO UPDATE SET seq = excluded.seq, gone = 1;
  INSERT INTO share_feed (qso_id, seq, gone)
  VALUES (NEW.id, COALESCE((SELECT MAX(seq) FROM share_feed), 0) + 1, 0)
  ON CONFLICT(qso_id) DO UPDATE SET seq = excluded.seq, gone = 0;
END;
CREATE TRIGGER IF NOT EXISTS share_feed_gone AFTER DELETE ON qso BEGIN
  INSERT INTO share_feed (qso_id, seq, gone)
  VALUES (OLD.id, COALESCE((SELECT MAX(seq) FROM share_feed), 0) + 1, 1)
  ON CONFLICT(qso_id) DO UPDATE SET seq = excluded.seq, gone = 1;
END;
";

/// What turning sharing off takes out: the feed, its triggers and its fill's keys. The outbox, the
/// high-waters and the link stay (a computer that leaves keeps its unsent changes; the lane takes
/// the link out when it lets the Home go).
const DROP_FEED: &str = "
DROP TRIGGER IF EXISTS share_feed_put;
DROP TRIGGER IF EXISTS share_feed_change;
DROP TRIGGER IF EXISTS share_feed_gone;
DROP TABLE IF EXISTS share_feed;
DELETE FROM log_meta WHERE k IN ('share_feed_fill_rowid', 'share_feed_filled', 'log_epoch', 'log_epoch_at');
";

/// One change waiting in a Client's outbox, as [`super::sqlite::Batch::outbox`] writes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboxEntry {
    /// The change as the wire carries it ([`super::share_wire::ShareOp`], encoded).
    pub op: String,
    /// An edit's concurrency key ([`super::QsoEdit::key`]), computed from the row as this computer
    /// held it when the edit was made. `None` for every other change.
    pub base_key: Option<String>,
    /// When it was made, Unix seconds.
    pub made_unix: i64,
    /// Made while this computer's contest switch was on: Home holds its upload as it holds its own
    /// contest contacts.
    pub contest: bool,
    /// The contacts this entry puts in, by id: written to `share_mine` with the entry (not to the
    /// outbox row, so not read back by [`LogDb::outbox`]).
    pub mine: Vec<RecordId>,
}

/// An outbox entry and its number.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Queued {
    pub n: u64,
    pub entry: OutboxEntry,
}

/// At Home, the outbox number a change from a Client takes: refused on every chunk that carries it
/// if it is not past the Client's high-water, and written with the change's last chunk
/// ([`super::sqlite::Batch::ack`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ack<'a> {
    /// The computer and its outbox ([`OUTBOX_ID`]), as the lane names them.
    pub client: &'a str,
    /// At most `i64::MAX`, the most the store can hold; a bigger one is refused, never clamped (a
    /// clamped high-water would let every bigger number past it again).
    pub n: u64,
    /// This is the change's last chunk: the high-water moves to `n` with it. Every earlier chunk is
    /// only checked.
    pub last: bool,
}

/// What one change carries for the shared log, through the writer thread
/// ([`super::writer::Change::share`]) to the transaction that writes its rows: a Client's outbox
/// entries (with the change's FIRST chunk), Home's acknowledgement of the Client change it applies
/// (checked on EVERY chunk, moved with the last), or a Client's feed cursor (with the LAST chunk).
/// Empty for every other change, which is every change of a log that is not shared.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ShareTag {
    pub outbox: Vec<OutboxEntry>,
    /// The computer and its outbox, as the lane names them, and the outbox number.
    pub ack: Option<(String, u64)>,
    pub cursor: Option<FeedCursor>,
}

impl ShareTag {
    /// Whether it carries nothing.
    pub fn is_empty(&self) -> bool {
        self.outbox.is_empty() && self.ack.is_none() && self.cursor.is_none()
    }
}

/// At a Client, where its copy stands after a chunk of the feed ([`super::sqlite::Batch::cursor`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FeedCursor {
    /// The Home log's epoch the copy is of.
    pub epoch: i64,
    /// The last feed number applied.
    pub seq: u64,
}

/// The Home a Client follows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    /// The Home's LAN station id.
    pub station: String,
    /// The Home log's epoch the copy is of; `None` until the first copy is in.
    pub epoch: Option<i64>,
    /// The last feed number applied.
    pub cursor: u64,
}

/// One item of the feed: a contact as the store now holds it, or its tombstone.
#[derive(Debug, Clone, PartialEq)]
pub struct FeedItem {
    pub seq: u64,
    pub id: RecordId,
    /// The contact, whole; `None` when it is gone.
    pub row: Option<QsoRecord>,
}

/// A number the store holds as SQLite's signed INTEGER, as the unsigned one it always is here.
fn unsigned(v: i64) -> u64 {
    u64::try_from(v).unwrap_or(0)
}

/// An unsigned number as SQLite's signed INTEGER. Feed and outbox numbers count changes and never
/// come near the bound; one past it is held at the bound rather than wrapped to a negative.
pub(crate) fn signed(v: u64) -> i64 {
    i64::try_from(v).unwrap_or(i64::MAX)
}

/// Now, Unix seconds: the moment a clear or sharing turned on leaves the log of ([`EPOCH_AT`]).
pub(crate) fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| signed(d.as_secs()))
}

/// One change Home did not take, as a Client lists it ([`LogDb::refused`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefusedEntry {
    /// Its outbox number.
    pub n: u64,
    /// The change, as the wire carries it.
    pub op: String,
    /// Home's reason, as the wire names it.
    pub why: String,
    /// The contact as Home held it, own-log ADIF; `None`: it is gone.
    pub row_now: Option<String>,
    /// When Home's answer came, Unix seconds.
    pub at_unix: i64,
}

/// A fresh epoch: the id minter's draw, never zero (zero reads as "none" nowhere, but a reader
/// should never have to wonder).
pub(crate) fn new_epoch() -> i64 {
    loop {
        let v = super::id::draw_nonce() as i64;
        if v != 0 {
            return v;
        }
    }
}

impl LogDb {
    /// What this build's open does for the shared log: on a store that is shared, finish a fill a
    /// crash cut short ([`Self::fill_feed`]); on any other, nothing — one read of the schema, no
    /// write. Not the one-time conversion's open and not a reader's: neither may write to a store
    /// another window is using.
    pub(crate) fn open_share(&mut self) -> Result<()> {
        if self.sharing()? {
            self.fill_feed(FILL_ROWS)?;
        }
        Ok(())
    }

    /// Whether this store is part of a shared log: its feed's triggers are there.
    pub fn sharing(&self) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'share_feed_put')",
            [],
            |r| r.get(0),
        )?)
    }

    /// Make this store part of a shared log — the computer joined one, as Home or as a Client: the
    /// tables and the feed's triggers, a new epoch and, the first time, an outbox identity, in ONE
    /// transaction; then every contact the log holds onto the feed ([`Self::fill_feed`]). A store
    /// already shared is left as it is.
    pub fn enable_sharing(&mut self) -> Result<()> {
        if !self.sharing()? {
            self.start_sharing()?;
        }
        self.fill_feed(FILL_ROWS)
    }

    /// [`Self::enable_sharing`]'s transaction, without the fill — the seam a test cuts the fill
    /// short at.
    pub(crate) fn start_sharing(&mut self) -> Result<()> {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        tx.execute_batch(TABLES)?;
        tx.execute_batch(TRIGGERS)?;
        tx.execute(
            "DELETE FROM log_meta WHERE k IN (?1, ?2)",
            params![FILL_ROWID, FILLED],
        )?;
        tx.execute(
            "INSERT INTO log_meta (k, v) VALUES (?1, ?2)
             ON CONFLICT(k) DO UPDATE SET v = excluded.v",
            params![EPOCH, new_epoch()],
        )?;
        tx.execute(
            "INSERT INTO log_meta (k, v) VALUES (?1, ?2)
             ON CONFLICT(k) DO UPDATE SET v = excluded.v",
            params![EPOCH_AT, now_unix()],
        )?;
        tx.execute(
            "INSERT INTO log_meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO NOTHING",
            params![OUTBOX_ID, new_epoch()],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Take this store out of a shared log — the computer left it: the feed, its triggers, its fill
    /// and the epoch go, in one transaction, and from then on writes cost what they did before it
    /// joined. The outbox, the high-waters and the link stay.
    pub fn disable_sharing(&mut self) -> Result<()> {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        tx.execute_batch(DROP_FEED)?;
        tx.commit()?;
        Ok(())
    }

    /// The log's epoch (see the module header). `0` for a store that is not shared.
    pub fn log_epoch(&self) -> Result<i64> {
        Ok(self.meta(EPOCH)?.unwrap_or(0))
    }

    /// Draw a new epoch: the log was replaced wholesale (a restore of a backup of moment `at`, Unix
    /// seconds), and every Client's copy is of a log that is no longer this one. Answers the new
    /// epoch. Call it only on a shared store; on another it writes two keys, which nothing reads.
    pub fn roll_epoch(&mut self, at: i64) -> Result<i64> {
        let epoch = new_epoch();
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        for (k, v) in [(EPOCH, epoch), (EPOCH_AT, at)] {
            tx.execute(
                "INSERT INTO log_meta (k, v) VALUES (?1, ?2)
                 ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                params![k, v],
            )?;
        }
        tx.commit()?;
        Ok(epoch)
    }

    /// The moment the log is of as of its epoch ([`EPOCH_AT`]); `None` for a store that is not
    /// shared.
    pub fn epoch_at(&self) -> Result<Option<i64>> {
        self.meta(EPOCH_AT)
    }

    /// The largest outbox number this store has ever handed out (SQLite's `AUTOINCREMENT`
    /// counter), `0` for none: a Home holding a high-water past it for this outbox is following a
    /// store copied back over this one (see `share_acked` in the module header).
    pub fn outbox_last_n(&self) -> Result<u64> {
        let v: Option<i64> = self
            .conn
            .query_row(
                "SELECT seq FROM sqlite_sequence WHERE name = 'share_outbox'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        Ok(v.map_or(0, unsigned))
    }

    /// Draw this store a new outbox identity ([`OUTBOX_ID`]): Home keeps a high-water per identity,
    /// so the next open starts this outbox afresh there, and every entry in it is sent again.
    /// Answers the new identity.
    pub fn renew_outbox_id(&mut self) -> Result<i64> {
        let id = new_epoch();
        self.set_meta(OUTBOX_ID, id)?;
        Ok(id)
    }

    /// The contacts this store put in itself after `after` (Unix seconds), by id
    /// (`share_mine`).
    pub fn mine_after(&self, after: i64) -> Result<Vec<RecordId>> {
        let mut stmt = self
            .conn
            .prepare("SELECT qso_id FROM share_mine WHERE made_unix > ?1")?;
        let ids: Vec<String> = stmt
            .query_map([after], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(ids.into_iter().filter_map(|id| id.parse().ok()).collect())
    }

    /// Move outbox entry `n` to the list of changes Home did not take, with Home's reason and the
    /// contact as Home holds it — one transaction, so the entry is in one place or the other.
    /// Answers whether the entry was still in the outbox.
    pub fn refuse_entry(&mut self, n: u64, why: &str, row_now: Option<&str>) -> Result<bool> {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let moved = tx.execute(
            "INSERT OR REPLACE INTO share_refused (n, op, why, row_now, at_unix)
             SELECT n, op, ?2, ?3, ?4 FROM share_outbox WHERE n = ?1",
            params![signed(n), why, row_now, now_unix()],
        )?;
        tx.execute("DELETE FROM share_outbox WHERE n = ?1", [signed(n)])?;
        tx.commit()?;
        Ok(moved > 0)
    }

    /// Every contact id the log holds: what a Client's copy held before it copied a Home's log
    /// again, to take out what the log no longer has. Ids this build does not read are left out.
    pub fn held_ids(&self) -> Result<Vec<RecordId>> {
        let mut stmt = self.conn.prepare("SELECT id FROM qso")?;
        let ids: Vec<String> = stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(ids.into_iter().filter_map(|id| id.parse().ok()).collect())
    }

    /// A whole, consistent copy of this store at `path` (SQLite's `VACUUM INTO`): what a computer
    /// joining a shared log keeps aside. Refused when `path` exists.
    pub fn copy_into(&self, path: &std::path::Path) -> Result<()> {
        let path = path.to_str().ok_or_else(|| {
            super::sqlite::Error::Sql(rusqlite::Error::InvalidPath(path.to_path_buf()))
        })?;
        self.conn.execute("VACUUM INTO ?1", [path])?;
        Ok(())
    }

    /// At Home, open a join for `client`, once: answers whether its import may be taken now — true
    /// for a join opened now or still open, false for one already done.
    pub fn open_join(&mut self, client: &str) -> Result<bool> {
        self.conn.execute(
            "INSERT INTO share_joins (client, done) VALUES (?1, 0) ON CONFLICT(client) DO NOTHING",
            [client],
        )?;
        self.join_open(client)
    }

    /// At Home, whether a join is open for `client`: its import may be taken.
    pub fn join_open(&self, client: &str) -> Result<bool> {
        let done: Option<bool> = self
            .conn
            .query_row(
                "SELECT done FROM share_joins WHERE client = ?1",
                [client],
                |r| r.get(0),
            )
            .optional()?;
        Ok(done == Some(false))
    }

    /// At Home, `client`'s join is all in: no import is taken from that outbox again.
    pub fn close_join(&mut self, client: &str) -> Result<()> {
        self.conn.execute(
            "UPDATE share_joins SET done = 1 WHERE client = ?1",
            [client],
        )?;
        Ok(())
    }

    /// At a Client, whether its outbox holds a join's import still to send.
    pub fn outbox_has_import(&self) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM share_outbox WHERE op LIKE '{\"kind\":\"import\"%')",
            [],
            |r| r.get(0),
        )?)
    }

    /// At a Client, follow its contest switch, `on` now: when it was on as last written down and
    /// is off now, queue [`super::share_wire::ShareOp::ContestOff`] — Home holds this computer's
    /// contest contacts' uploads until it hears it — in the same transaction that writes the switch
    /// down, so a crash neither loses nor repeats it. Answers whether it was queued.
    pub fn follow_contest(&mut self, on: bool, made_unix: i64) -> Result<bool> {
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let was: bool = tx
            .query_row("SELECT v FROM log_meta WHERE k = ?1", [CONTEST_ON], |r| {
                r.get::<_, i64>(0)
            })
            .optional()?
            .is_some_and(|v| v != 0);
        let off = was && !on;
        if off {
            tx.execute(
                "INSERT INTO share_outbox (op, base_key, made_unix, contest) VALUES (?1, NULL, ?2, 0)",
                params![
                    serde_json::to_string(&super::share_wire::ShareOp::ContestOff)
                        .expect("an op always serializes"),
                    made_unix
                ],
            )?;
        }
        if was != on {
            tx.execute(
                "INSERT INTO log_meta (k, v) VALUES (?1, ?2)
                 ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                params![CONTEST_ON, i64::from(on)],
            )?;
        }
        tx.commit()?;
        Ok(off)
    }

    /// The changes Home did not take, oldest first.
    pub fn refused(&self) -> Result<Vec<RefusedEntry>> {
        let mut stmt = self
            .conn
            .prepare("SELECT n, op, why, row_now, at_unix FROM share_refused ORDER BY n")?;
        let out = stmt
            .query_map([], |r| {
                Ok(RefusedEntry {
                    n: unsigned(r.get(0)?),
                    op: r.get(1)?,
                    why: r.get(2)?,
                    row_now: r.get(3)?,
                    at_unix: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(out)
    }

    /// This store's outbox identity ([`OUTBOX_ID`]). `0` for a store that has never been shared.
    pub fn outbox_id(&self) -> Result<i64> {
        Ok(self.meta(OUTBOX_ID)?.unwrap_or(0))
    }

    /// Put on the feed every contact it does not hold yet, `rows` at a time, each step its own
    /// transaction, until none is left; then mark the fill done, so later opens skip it.
    pub fn fill_feed(&mut self, rows: usize) -> Result<()> {
        while !self.fill_feed_step(rows)? {}
        Ok(())
    }

    /// One step of [`Self::fill_feed`]: up to `rows` contacts past the high-water, in rowid order.
    /// Answers whether the fill is done.
    pub(crate) fn fill_feed_step(&mut self, rows: usize) -> Result<bool> {
        if self.meta(FILLED)? == Some(1) {
            return Ok(true);
        }
        let tx = rusqlite::Transaction::new_unchecked(
            &self.conn,
            rusqlite::TransactionBehavior::Immediate,
        )?;
        let from: i64 = tx
            .query_row("SELECT v FROM log_meta WHERE k = ?1", [FILL_ROWID], |r| {
                r.get(0)
            })
            .optional()?
            .unwrap_or(0);
        let last: Option<i64> = tx.query_row(
            "SELECT MAX(rowid) FROM (SELECT rowid FROM qso WHERE rowid > ?1 ORDER BY rowid LIMIT ?2)",
            params![from, signed(rows as u64)],
            |r| r.get(0),
        )?;
        let set = "INSERT INTO log_meta (k, v) VALUES (?1, ?2)
                   ON CONFLICT(k) DO UPDATE SET v = excluded.v";
        match last {
            None => {
                tx.execute(set, params![FILLED, 1])?;
            }
            Some(last) => {
                // Numbered after everything the feed holds, read once before the statement so no
                // number depends on the rows it is putting in. A contact already there was changed
                // since the feed began, and keeps the number that change gave it.
                let base: i64 = tx.query_row(
                    "SELECT COALESCE((SELECT MAX(seq) FROM share_feed), 0)",
                    [],
                    |r| r.get(0),
                )?;
                tx.execute(
                    "INSERT OR IGNORE INTO share_feed (qso_id, seq, gone)
                     SELECT id, ?3 + ROW_NUMBER() OVER (ORDER BY rowid), 0
                     FROM qso WHERE rowid > ?1 AND rowid <= ?2",
                    params![from, last, base],
                )?;
                tx.execute(set, params![FILL_ROWID, last])?;
            }
        }
        tx.commit()?;
        Ok(last.is_none())
    }

    /// The largest feed number: where a Client that has every change stands. `0` for an empty
    /// feed.
    pub fn feed_head(&self) -> Result<u64> {
        let v: i64 = self.conn.query_row(
            "SELECT COALESCE((SELECT MAX(seq) FROM share_feed), 0)",
            [],
            |r| r.get(0),
        )?;
        Ok(unsigned(v))
    }

    /// Up to `limit` items of the feed past `after`, in feed order, each with its contact whole as
    /// the store holds it now — read in one picture of the store. A contact the feed calls live and
    /// the store no longer holds cannot happen (both move in one statement); were it ever so, it
    /// would go out as a tombstone, never as nothing.
    pub fn feed_after(&self, after: u64, limit: usize) -> Result<Vec<FeedItem>> {
        self.in_one_snapshot(|db| {
            let mut stmt = db.conn.prepare(
                "SELECT seq, qso_id, gone FROM share_feed WHERE seq > ?1 ORDER BY seq LIMIT ?2",
            )?;
            let heads: Vec<(i64, String, bool)> = stmt
                .query_map(params![signed(after), signed(limit as u64)], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?
                .collect::<rusqlite::Result<_>>()?;
            // A feed row whose id is not one this build reads names no contact it could send.
            let heads: Vec<(u64, RecordId, bool)> = heads
                .into_iter()
                .filter_map(|(seq, id, gone)| Some((unsigned(seq), id.parse().ok()?, gone)))
                .collect();
            let live: Vec<RecordId> = heads
                .iter()
                .filter(|(_, _, gone)| !gone)
                .map(|(_, id, _)| *id)
                .collect();
            let mut rows: HashMap<RecordId, QsoRecord> = db
                .rows_by_ids(&live)?
                .into_iter()
                .filter_map(|r| Some((r.id?, r)))
                .collect();
            Ok(heads
                .into_iter()
                .map(|(seq, id, _)| FeedItem {
                    seq,
                    id,
                    row: rows.remove(&id),
                })
                .collect())
        })
    }

    /// Up to `limit` outbox entries past `after`, oldest first.
    pub fn outbox(&self, after: u64, limit: usize) -> Result<Vec<Queued>> {
        let mut stmt = self.conn.prepare(
            "SELECT n, op, base_key, made_unix, contest FROM share_outbox
             WHERE n > ?1 ORDER BY n LIMIT ?2",
        )?;
        let out = stmt
            .query_map(params![signed(after), signed(limit as u64)], |r| {
                Ok(Queued {
                    n: unsigned(r.get(0)?),
                    entry: OutboxEntry {
                        op: r.get(1)?,
                        base_key: r.get(2)?,
                        made_unix: r.get(3)?,
                        contest: r.get(4)?,
                        mine: Vec::new(),
                    },
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(out)
    }

    /// How many changes wait in the outbox.
    pub fn outbox_len(&self) -> Result<u64> {
        let v: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM share_outbox", [], |r| r.get(0))?;
        Ok(unsigned(v))
    }

    /// Take out of the outbox every entry Home has answered: those numbered `n` and under. Answers
    /// how many went.
    pub fn outbox_drop_through(&mut self, n: u64) -> Result<usize> {
        Ok(self
            .conn
            .execute("DELETE FROM share_outbox WHERE n <= ?1", [signed(n)])?)
    }

    /// At Home, the highest outbox number taken from `client`; `0` for one never heard from.
    pub fn acked(&self, client: &str) -> Result<u64> {
        let v: Option<i64> = self
            .conn
            .query_row(
                "SELECT n FROM share_acked WHERE client = ?1",
                [client],
                |r| r.get(0),
            )
            .optional()?;
        Ok(v.map_or(0, unsigned))
    }

    /// At Home, mark outbox number `n` of `client` taken without a change: a refusal, which is
    /// answered and must never hold the queue up. Only ever moves the high-water forward; answers
    /// whether it moved (a refusal already taken is a replay).
    pub fn record_ack(&mut self, client: &str, n: u64) -> Result<bool> {
        Ok(self.conn.execute(
            "INSERT INTO share_acked (client, n) VALUES (?1, ?2)
             ON CONFLICT(client) DO UPDATE SET n = excluded.n WHERE excluded.n > share_acked.n",
            params![client, signed(n)],
        )? > 0)
    }

    /// The Home this store's log follows, if it is a Client's.
    pub fn link(&self) -> Result<Option<Link>> {
        Ok(self
            .conn
            .query_row(
                "SELECT station, epoch, cursor FROM share_link WHERE one = 1",
                [],
                |r| {
                    Ok(Link {
                        station: r.get(0)?,
                        epoch: r.get(1)?,
                        cursor: unsigned(r.get(2)?),
                    })
                },
            )
            .optional()?)
    }

    /// Follow `station` from the start — no epoch, cursor 0 — or, with `None`, follow none: the log
    /// is this computer's own again. The outbox is left as it is either way.
    pub fn set_link(&mut self, station: Option<&str>) -> Result<()> {
        match station {
            Some(station) => self.conn.execute(
                "INSERT INTO share_link (one, station, epoch, cursor) VALUES (1, ?1, NULL, 0)
                 ON CONFLICT(one) DO UPDATE SET station = excluded.station, epoch = NULL, cursor = 0",
                [station],
            )?,
            None => self.conn.execute("DELETE FROM share_link", [])?,
        };
        Ok(())
    }
}

#[cfg(test)]
#[path = "share/tests.rs"]
mod tests;
