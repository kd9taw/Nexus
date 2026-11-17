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
//!   ⚠️ **What the triggers cost, measured** (release, 150,000 contacts, the timing test below):
//!   about 18 µs a contact written, and nearly all of it is SQLite running a trigger at all — a
//!   trigger that does nothing costs 13 µs of it on this 70-column table. A contact the operator
//!   logs pays 18 µs beside its commit's one fsync (20 ms); a bulk write pays it per row: 150,000
//!   contacts went in in 3.5–3.7 s against 0.7–0.9 s without the feed, by the writer's batches and
//!   by the one-time conversion's bulk insert alike. Written from [`LogDb::apply`] instead it would
//!   be cheaper, and blind to every other writer — an older build's above all, which the operator
//!   moving between builds makes a real path.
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
//!   and answer never has a change applied twice.
//! - **`share_link`**: at a Client, the Home it follows — the station, the epoch its copy is of, and
//!   the last feed number applied. One row or none. The cursor moves **in the transaction that
//!   writes the feed's rows** ([`super::sqlite::Batch::cursor`]): a crash between the two re-reads
//!   a chunk, and never skips one.
//!
//! And two values in `log_meta`: [`EPOCH`], the log's identity, and [`OUTBOX_ID`], this store's
//! outbox's.
//!
//! # The epoch
//!
//! A random number, minted the first time this build opens a store, and drawn again whenever the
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
//! # Stores from before the feed
//!
//! The tables are new and `schema_version` does not move, as the history's did not: a build from
//! before them opens the store as it always did and never reads them, and what it writes still
//! moves the feed, because the triggers are part of the store. A store that held contacts before
//! this build first opened it has them put on the feed once ([`LogDb::fill_feed`]), in chunks, each
//! its own transaction, from a rowid high-water kept in `log_meta` — so a fill cut short by a crash
//! carries on where it stopped. A contact changed while the fill is under way keeps the number its
//! change gave it.
//!
//! # What is NOT here
//!
//! The lane, the hello, the roles and pairing, the Home backend that turns a Client's op into a
//! change, and the plumbing of these three batch fields through the writer thread's `Change` (the
//! outbox entry rides a change's FIRST chunk, the ack and the cursor its LAST): the milestones that
//! use them.

use std::collections::HashMap;

use rusqlite::{params, OptionalExtension};

use super::sqlite::{LogDb, Result};
use super::{QsoRecord, RecordId};

/// The `log_meta` key of the log's epoch (see the module header).
pub const EPOCH: &str = "log_epoch";

/// The `log_meta` key of this store's outbox identity: a random number minted with the store's
/// first open by this build. A Home keys its high-water on it together with the computer
/// ([`LogDb::acked`]): a computer that starts a new store (joining again, after leaving) starts a
/// new outbox at 1, and must not meet the high-water its old one left.
pub const OUTBOX_ID: &str = "share_outbox_id";

/// The `log_meta` key of the feed fill's progress: the largest `qso` rowid put on the feed so far.
const FILL_ROWID: &str = "share_feed_fill_rowid";

/// The `log_meta` key that says the fill is done: every contact the store held before the feed
/// existed is on it.
const FILLED: &str = "share_feed_filled";

/// How many contacts one step of the fill puts on the feed, in one transaction of its own. The
/// whole fill of a 150,000-contact store took 80 ms (release; the `#[ignore]`d timing test), so a
/// step holds the store's lock for a few milliseconds.
pub const FILL_ROWS: usize = 16_384;

/// The tables and the triggers, applied by every open after the store's own. `IF NOT EXISTS`
/// throughout, so an existing store gains them on its first open by this build and nothing else
/// about it changes.
///
/// ⚠️ The triggers fire for every write to `qso`, whoever makes it. `INSERT … ON CONFLICT DO
/// UPDATE` (the writer's upsert) fires the UPDATE one for a row that was there and the INSERT one
/// for a row that was not; a delete by any means fires the DELETE one, `DELETE FROM qso` too.
pub(crate) const DDL: &str = "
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
CREATE TABLE IF NOT EXISTS share_link (
  one     INTEGER PRIMARY KEY CHECK (one = 1),
  station TEXT    NOT NULL,          -- the Home's LAN station id
  epoch   INTEGER,                   -- the Home log's epoch this copy is of; NULL: not copied yet
  cursor  INTEGER NOT NULL DEFAULT 0 -- the last feed number applied
);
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
}

/// An outbox entry and its number.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Queued {
    pub n: u64,
    pub entry: OutboxEntry,
}

/// At Home, the outbox number a change from a Client takes: written with the change, and refused
/// if it is not past the Client's high-water ([`super::sqlite::Batch::ack`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ack<'a> {
    /// The computer and its outbox ([`OUTBOX_ID`]), as the lane names them.
    pub client: &'a str,
    pub n: u64,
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
    /// What this build's open does for the shared log, after the schema and the indexes: mint the
    /// epoch and the outbox identity a store does not have yet, and put on the feed the contacts it
    /// held before the feed existed ([`Self::fill_feed`]). Not the one-time conversion's open and
    /// not a reader's: neither may write to a store another window is using.
    pub(crate) fn open_share(&mut self) -> Result<()> {
        if self.meta(EPOCH)?.is_none() {
            self.set_meta(EPOCH, new_epoch())?;
        }
        if self.meta(OUTBOX_ID)?.is_none() {
            self.set_meta(OUTBOX_ID, new_epoch())?;
        }
        self.fill_feed(FILL_ROWS)
    }

    /// The log's epoch (see the module header). `0` only for a store this build has not opened
    /// with [`LogDb::open`].
    pub fn log_epoch(&self) -> Result<i64> {
        Ok(self.meta(EPOCH)?.unwrap_or(0))
    }

    /// Draw a new epoch: the log was replaced wholesale (a restore), and every Client's copy is of a
    /// log that is no longer this one. Answers the new epoch.
    pub fn roll_epoch(&mut self) -> Result<i64> {
        let epoch = new_epoch();
        self.set_meta(EPOCH, epoch)?;
        Ok(epoch)
    }

    /// This store's outbox identity ([`OUTBOX_ID`]). `0` only for a store this build has not opened
    /// with [`LogDb::open`].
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
