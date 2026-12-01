//! One station log across several computers — the app's half: which part this computer plays,
//! the tag a change carries through the station's one commit door, and Home's backend for the
//! log lane.
//!
//! The store's half is `tempo_core::logbook::share` (the feed, the outbox, the high-water, the
//! epoch), the messages are `share_wire`, and what a Client's change sends is read off its rows by
//! `share_ops`. The session that carries the messages rides Remote's LAN listener and pairing; it
//! is the shell's, and reaches Home only through [`LogHome`].
//!
//! # The part this computer plays ([`Role`])
//!
//! Its own log (the default: nothing listens, nothing is written that was not written before),
//! **Home** (it holds the station log and is its one writer), or a **Client** (it keeps a full copy
//! of Home's log, and every change it makes also goes to its outbox).
//!
//! # The one door, and the tag
//!
//! Every change to the log reaches the store through the station's commit
//! (`StationCore::commit_as`), which asks [`share_tag`] what the change carries:
//!
//! - **on a Client, a change it made** → its outbox entries, read off the change's rows, written in
//!   the change's own transaction (a crash keeps both or neither);
//! - **at Home, a Client's change being applied** → that change's acknowledgement (the Client's
//!   outbox number), checked and moved in the change's own transaction, so a change is applied
//!   once however often it is sent;
//! - **on a Client, Home's feed being taken in** → the feed cursor, moved with the rows, and NO
//!   outbox entry: what came from Home never echoes back.
//!
//! The last two are said by the thread that makes the change, for the change it makes next
//! ([`Lane`]): the lane's own thread, around its own call into the write path, so no other
//! thread's change — the radio loop's, another command's — can take them. The first ack or cursor
//! is taken by the first change made; a change made after it in the same call carries none, and
//! whatever was not taken is written on its own once the call's changes are on disk.
//!
//! # Home's backend ([`LogHome`], [`EngineLogHome`])
//!
//! ⛔ **Data plane only.** The trait is the whole of what a log session can reach: a welcome, one
//! change applied, the feed read. Nothing behind it can key, tune, reach CAT, read or write a
//! setting or a credential, hold a grant or a lease, or clear the log — the same rule the Field Day
//! club sync keeps for its socket (`tempo_net::fdsync`), pinned here by
//! `the_log_lane_reaches_the_log_and_nothing_else`.
//!
//! Home applies a Client's change through the code path its own window uses (`crate::logwrite`),
//! so a Client's edit and a Home edit cannot diverge; it answers only after the change is on disk.
//! A contact from a Client keeps the id the Client minted, carries no upload stamp, confirmation or
//! credit of the Client's ([`as_from_a_peer`]), is never put through the 300-second duplicate
//! guard (the Client ran it on its own copy), and is queued for Home's uploads as Home's own
//! contacts are — never for Home's local loggers, which are the other computer's to feed.

use std::cell::RefCell;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tempo_core::logbook::hot::RowPair;
use tempo_core::logbook::share::{FeedCursor, ShareTag};
use tempo_core::logbook::share_wire::{Outcome, ShareOp, Why, WireFeedItem, LOG_VERSION};
use tempo_core::logbook::{adif_record_own_log, parse_adif, QsoRecord};

use crate::engine::{engine_lock, Engine};
use crate::logstore::{Durability, DURABLE_WAIT};
use crate::station::{self, RowRefusal};

pub mod client;
pub mod join;
pub mod session;

/// This computer's part in a shared station log. See the module header.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Role {
    /// Its own log, shared with nobody.
    #[default]
    Own,
    /// It holds the station log for the computers paired to log here.
    Home,
    /// It logs to another computer's log. `contest`: its contest switch, which every outbox entry
    /// it makes carries — Home holds that contact's uploads as it holds its own contest contacts.
    Client { contest: bool },
}

/// What the lane's thread says of the next change it makes ([`with_lane`]).
#[derive(Debug, Clone, PartialEq, Eq)]
enum Lane {
    /// Home, applying a Client's change: its acknowledgement, until a change takes it.
    Applies(Option<(String, u64)>),
    /// A Client, taking in Home's feed: the cursor, until a change takes it. Never an outbox entry.
    Feed(Option<FeedCursor>),
    /// A computer joining: the join's import, queued by the change that empties its copy
    /// (`join`), until a change takes it. Never the outbox entries read off the change's rows.
    Join(Option<Vec<tempo_core::logbook::share::OutboxEntry>>),
}

thread_local! {
    static LANE: RefCell<Option<Lane>> = const { RefCell::new(None) };
}

/// Run `f` with this thread's next change carrying `lane`'s ack or cursor; whether a change took
/// it. Restores what the thread said before, however `f` ends.
fn with_lane<T>(lane: Lane, f: impl FnOnce() -> T) -> (T, bool) {
    struct Restore(Option<Lane>);
    impl Drop for Restore {
        fn drop(&mut self) {
            let back = self.0.take();
            LANE.with(|l| *l.borrow_mut() = back);
        }
    }
    let _restore = Restore(LANE.with(|l| l.borrow_mut().replace(lane)));
    let out = f();
    let taken = LANE.with(|l| {
        matches!(
            &*l.borrow(),
            Some(Lane::Applies(None)) | Some(Lane::Feed(None)) | Some(Lane::Join(None))
        )
    });
    (out, taken)
}

/// ★ What one change carries for the shared log — asked by the station's commit, the one door
/// every change passes (see the module header). `role` is the station's; `pairs` the change's rows.
pub(crate) fn share_tag(role: Role, pairs: &[RowPair]) -> ShareTag {
    let lane = LANE.with(|l| match &mut *l.borrow_mut() {
        Some(Lane::Applies(ack)) => Some(ShareTag {
            ack: ack.take(),
            ..ShareTag::default()
        }),
        Some(Lane::Feed(cursor)) => Some(ShareTag {
            cursor: cursor.take(),
            ..ShareTag::default()
        }),
        Some(Lane::Join(import)) => Some(ShareTag {
            outbox: import.take().unwrap_or_default(),
            ..ShareTag::default()
        }),
        None => None,
    });
    if let Some(tag) = lane {
        return tag;
    }
    match role {
        Role::Client { contest } => ShareTag {
            outbox: tempo_core::logbook::share_ops::entries(pairs, now_unix() as i64, contest),
            ..ShareTag::default()
        },
        Role::Own | Role::Home => ShareTag::default(),
    }
}

fn now_unix() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// A contact as Home keeps it from a peer: nothing that says what has happened to it since it was
/// logged — no upload stamp, no service confirmation, no award credit — and none of Nexus's own
/// bookkeeping fields. Only Home's own workers stamp and confirm (the contact port's rule: a
/// program on the network cannot mark a contact confirmed). The operator's own marks stay: the
/// QSL-sent declaration and a paper card are theirs to say on any computer. The id stays.
pub fn as_from_a_peer(rec: &mut QsoRecord) {
    rec.upload = Default::default();
    rec.qsl_rcvd.lotw = false;
    rec.qsl_rcvd.eqsl = false;
    rec.qsl_rcvd.qrz = false;
    rec.confirmed = rec.qsl_rcvd.any();
    rec.award_confirmed = rec.qsl_rcvd.award();
    rec.credit_granted.clear();
    rec.credit_submitted.clear();
    rec.extra.retain(|(k, _)| !is_bookkeeping(k));
}

/// A contact as Home keeps it from a joining computer's log: [`as_from_a_peer`], but its upload
/// stamps kept — the one thing the operator decided a join is trusted with, so a contact that
/// computer already sent is not sent again. Never a confirmation, a credit or Nexus's own
/// bookkeeping: a merge onto a contact Home holds takes none of them, so Home's own stand.
pub fn as_joined(rec: &mut QsoRecord) {
    let stamps = std::mem::take(&mut rec.upload);
    as_from_a_peer(rec);
    rec.upload = stamps;
}

/// A field that says what a service did with a contact, or that is Nexus's own.
fn is_bookkeeping(tag: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "APP_NEXUS_",
        "LOTW_",
        "EQSL_",
        "APP_QRZLOG",
        "QRZCOM_",
        "CLUBLOG_",
        "HRDLOG_",
        "APP_EQSL",
        "APP_LOTW",
    ];
    let tag = tag.to_ascii_uppercase();
    PREFIXES.iter().any(|p| tag.starts_with(p))
        || matches!(
            tag.as_str(),
            "QSL_RCVD" | "QSLRDATE" | "CREDIT_GRANTED" | "CREDIT_SUBMITTED"
        )
}

/// Turn sharing on in this computer's store, as Home: the feed and its epoch. Refused, saying why,
/// when the session's log is on the 1.13 path (a network data folder, or a database that would not
/// open): a log Home cannot hold in one transaction per change would bring back the lost writes
/// this feature exists to end. ⚠️ It waits for the store: never call it holding a lock.
pub fn start_home(engine: &Mutex<Engine>) -> Result<(), String> {
    let writer = {
        let e = engine_lock(engine);
        if e.station().store.lane().is_some() {
            return Err(NOT_HOME.into());
        }
        e.station().store.writer()
    };
    writer.share_admin(|db| db.enable_sharing(), DURABLE_WAIT)?;
    engine_lock(engine).station_mut().share = Role::Home;
    Ok(())
}

/// Why this computer cannot hold a shared log.
pub const NOT_HOME: &str = "this computer's log is not in its database this session, so it \
    cannot hold a shared log: move the data folder to a drive inside this computer";

/// Turn sharing on in this computer's store, as a Client of `station` (Remote's LAN station id):
/// from now on every change it makes also goes to its outbox. ⚠️ It waits for the store: never
/// call it holding a lock.
pub fn start_client(engine: &Mutex<Engine>, station: &str) -> Result<(), String> {
    let (writer, contest) = {
        let e = engine_lock(engine);
        if e.station().store.lane().is_some() {
            return Err(NOT_HOME.into());
        }
        (e.station().store.writer(), e.contest_switch())
    };
    let station = station.to_string();
    writer.share_admin(
        move |db| {
            db.enable_sharing()?;
            if db.link()?.is_none_or(|l| l.station != station) {
                db.set_link(Some(&station))?;
            }
            Ok(())
        },
        DURABLE_WAIT,
    )?;
    engine_lock(engine).station_mut().share = Role::Client { contest };
    Ok(())
}

/// ★ At launch, once the store is attached: the part this computer played when it last ran, read
/// back off its store — a shared store following a Home is a Client, a shared store following none
/// is Home, any other is its own log. Without it a Client restarted as its own log would queue
/// nothing for Home, and its contacts would never leave it. ⚠️ It waits for the store: never call
/// it holding a lock.
pub fn resume(engine: &Mutex<Engine>) -> Result<Role, String> {
    let (writer, contest) = {
        let e = engine_lock(engine);
        if e.station().store.lane().is_some() {
            return Ok(Role::Own);
        }
        (e.station().store.writer(), e.contest_switch())
    };
    // A store that never shared has none of the shared log's tables: asked nothing more.
    let (sharing, link) = writer.share_admin(
        |db| match db.sharing()? {
            true => Ok((true, db.link()?)),
            false => Ok((false, None)),
        },
        DURABLE_WAIT,
    )?;
    let role = match (sharing, link) {
        (true, Some(_)) => Role::Client { contest },
        (true, None) => Role::Home,
        (false, _) => Role::Own,
    };
    engine_lock(engine).station_mut().share = role;
    Ok(role)
}

/// Stop holding a shared log, at Home: the feed goes, and every write costs what it did before.
/// The log itself is untouched. Refused on a computer that is not Home. ⚠️ It waits for the store.
pub fn stop_home(engine: &Mutex<Engine>) -> Result<(), String> {
    let writer = {
        let e = engine_lock(engine);
        if e.station().share != Role::Home {
            return Err(NOT_SHARING.into());
        }
        e.station().store.writer()
    };
    writer.share_admin(|db| db.disable_sharing(), DURABLE_WAIT)?;
    engine_lock(engine).station_mut().share = Role::Own;
    Ok(())
}

/// Whether this computer is the shared station log's Home now, WITHOUT waiting for the engine:
/// `None` while another thread holds it. What Remote's listener reads to run for the log, on the
/// runtime that carries every LAN session and Stop on the command link, which must never wait on the
/// engine.
pub fn is_home_now(engine: &Mutex<Engine>) -> Option<bool> {
    match crate::engine::engine_try_lock(engine) {
        Ok(e) => Some(e.station().share == Role::Home),
        Err(std::sync::TryLockError::Poisoned(p)) => {
            Some(p.into_inner().station().share == Role::Home)
        }
        Err(std::sync::TryLockError::WouldBlock) => None,
    }
}

/// Why a Home press was refused: this computer does not hold a shared log.
pub const NOT_SHARING: &str = "this computer does not hold a shared log";

/// The shared log as the screens show it ([`overview`]).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    /// `"own"`, `"home"` or `"client"`.
    pub role: &'static str,
    /// On a Client, the Home it logs to (Remote's LAN station id).
    pub station: Option<String>,
    /// On a Client, the changes still to send.
    pub waiting: u64,
    /// On a Client, the changes Home did not take.
    pub refused: u64,
    /// This session's log cannot be shared (it is on the 1.13 path): why, in words.
    pub unavailable: Option<&'static str>,
}

/// ★ The shared log as the screens show it. Reads the store with no lock held.
pub fn overview(engine: &Mutex<Engine>) -> Result<Overview, String> {
    let (role, reads, lane) = {
        let e = engine_lock(engine);
        (
            e.station().share,
            e.station().store.reads(),
            e.station().store.lane().is_some(),
        )
    };
    if lane {
        return Ok(Overview {
            role: "own",
            station: None,
            waiting: 0,
            refused: 0,
            unavailable: Some(NOT_HOME),
        });
    }
    let client = matches!(role, Role::Client { .. });
    let (station, waiting, refused) = if client {
        reads
            .read(Duration::ZERO, |db| {
                Ok((
                    db.link()?.map(|l| l.station),
                    db.outbox_len()?,
                    db.refused()?.len() as u64,
                ))
            })
            .map(|(v, _)| v)
            .map_err(|e| e.to_string())?
    } else {
        (None, 0, 0)
    };
    Ok(Overview {
        role: match role {
            Role::Own => "own",
            Role::Home => "home",
            Role::Client { .. } => "client",
        },
        station,
        waiting,
        refused,
        unavailable: None,
    })
}

/// One change Home did not take, as the list the operator opens shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotTaken {
    /// Its outbox number: the list's order.
    pub n: u64,
    /// Home's reason: `"changed"`, `"gone"`, `"notAllowed"` or `"unreadable"`.
    pub why: String,
    /// The contact it named: its call, band and time, from the row as Home held it, or else from
    /// the change itself. Empty when neither says.
    pub call: String,
    pub band: String,
    pub when_unix: u64,
    /// When Home's answer came, Unix seconds.
    pub at_unix: i64,
}

/// ★ The changes Home did not take, oldest first. Reads the store with no lock held.
pub fn not_taken(engine: &Mutex<Engine>) -> Result<Vec<NotTaken>, String> {
    let reads = engine_lock(engine).station().store.reads();
    let (list, _) = reads
        .read(Duration::ZERO, |db| db.refused())
        .map_err(|e| e.to_string())?;
    Ok(list
        .into_iter()
        .map(|r| {
            let named = r
                .row_now
                .as_deref()
                .and_then(|t| parse_adif(t).into_iter().next())
                .or_else(|| named_by(&r.op));
            NotTaken {
                n: r.n,
                why: r.why,
                call: named.as_ref().map(|q| q.call.clone()).unwrap_or_default(),
                band: named.as_ref().map(|q| q.band.clone()).unwrap_or_default(),
                when_unix: named.as_ref().map_or(0, |q| q.when_unix),
                at_unix: r.at_unix,
            }
        })
        .collect())
}

/// The contact an outbox entry's change carries whole, when it carries one.
fn named_by(op: &str) -> Option<QsoRecord> {
    match serde_json::from_str::<ShareOp>(op).ok()? {
        ShareOp::AppendOne { record } => parse_adif(&record).into_iter().next(),
        ShareOp::AppendRows { records } | ShareOp::Import { records, .. } => {
            parse_adif(records.first()?).into_iter().next()
        }
        _ => None,
    }
}

/// Home's answer to a Client's open ([`tempo_core::logbook::share_wire::ToClient::Welcome`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Welcome {
    pub epoch: i64,
    pub acked: u64,
    pub head: u64,
    pub rows: u64,
    pub restored_at: Option<u64>,
}

/// ⛔ Everything a log session can reach at Home. Data plane only: see the module header.
///
/// `client` is the computer and its outbox, as the session names them: the computer from the key
/// its TLS pinned, never from anything the peer says, and the outbox identity from its open.
pub trait LogHome: Send + Sync {
    /// The welcome for `client`'s open, or `None` when this computer does not hold a shared log.
    fn welcome(&self, client: &str) -> Result<Option<Welcome>, String>;
    /// Apply outbox entry `n` from `client`, and answer it once it is on disk. `Err`: the store
    /// could not be read or written — not an answer; the session ends and the Client sends it
    /// again on its next.
    fn apply(&self, client: &str, n: u64, contest: bool, op: ShareOp) -> Result<Outcome, String>;
    /// The feed past `after`, at most `limit` items, in feed order.
    fn feed(&self, after: u64, limit: usize) -> Result<Vec<WireFeedItem>, String>;
    /// `client` opened saying it is joining: open its join, once per outbox. Whether its import
    /// may be taken. Home takes a join's import ([`ShareOp::Import`]) from no other outbox.
    fn open_join(&self, client: &str) -> Result<bool, String>;
}

/// Home's backend over the shared engine.
pub struct EngineLogHome(pub Arc<Mutex<Engine>>);

impl EngineLogHome {
    fn handles(
        &self,
    ) -> Option<(
        crate::logstore::StoreReads,
        Arc<tempo_core::logbook::writer::LogWriter>,
    )> {
        let e = engine_lock(&self.0);
        (e.station().share == Role::Home)
            .then(|| (e.station().store.reads(), e.station().store.writer()))
    }

    /// Make `op` through Home's own write path, as `client`'s change `n` carries it.
    fn make(
        &self,
        client: &str,
        op: ShareOp,
        contest: bool,
    ) -> (Result<Outcome, String>, Durability) {
        let engine: &Mutex<Engine> = &self.0;
        let answered = |made: Result<Result<(), RowRefusal>, String>| match made {
            Ok(Ok(())) => Ok(Outcome::Applied),
            Ok(Err(refusal)) => Ok(refused(refusal)),
            Err(e) => Err(e),
        };
        match op {
            ShareOp::AppendOne { record } => appended(engine, client, &[record], contest),
            ShareOp::AppendRows { records } => appended(engine, client, &records, contest),
            ShareOp::ContestOff => {
                engine_lock(engine).release_held_for(Some(client));
                (Ok(Outcome::Applied), Durability::default())
            }
            ShareOp::Import { records, .. } => joined(engine, &records),
            ShareOp::Edit { id, edit, base_key } => {
                let (made, d) = crate::logwrite::edit_row(engine, id, &base_key, &edit);
                (answered(made.map(|m| m.map(|_| ()))), d)
            }
            ShareOp::SetFields { id, fields } => {
                let (made, d) = crate::logwrite::change_row(
                    engine,
                    id,
                    "shared log: fields",
                    |_, stored| {
                        for f in &fields {
                            if f.check().is_err() || f.check_on(stored).is_err() {
                                return Err(RowRefusal::Changed(Arc::clone(stored)));
                            }
                        }
                        if !fields.iter().all(|f| f.is_fresh(stored)) {
                            return Err(RowRefusal::Changed(Arc::clone(stored)));
                        }
                        let op = tempo_core::logbook::LogOp::SetFields {
                            id,
                            fields: fields.iter().map(|f| (f.tag.clone(), f.value())).collect(),
                        };
                        Ok(station::ops_on(stored, &[op]))
                    },
                    |_, _| (),
                );
                (answered(made.map(|m| m.map(|_| ()))), d)
            }
            ShareOp::SetDxcc { id, dxcc, country } => by_ops(
                engine,
                id,
                tempo_core::logbook::LogOp::SetDxcc { id, dxcc, country },
            ),
            ShareOp::SetSatTag { id, sat_name } => by_ops(
                engine,
                id,
                tempo_core::logbook::LogOp::SetSatTag { id, sat_name },
            ),
            ShareOp::MarkQslSent { id, via, date_unix } => by_ops(
                engine,
                id,
                tempo_core::logbook::LogOp::MarkQslSent { id, via, date_unix },
            ),
            ShareOp::MarkQslCard {
                id,
                received,
                date_unix,
            } => by_ops(
                engine,
                id,
                tempo_core::logbook::LogOp::MarkQslCard {
                    id,
                    received,
                    date_unix,
                },
            ),
            ShareOp::Delete { id } => by_ops(engine, id, tempo_core::logbook::LogOp::Delete(id)),
        }
    }
}

/// A refusal as the Client hears it: why, and the contact as Home now holds it.
fn refused(refusal: RowRefusal) -> Outcome {
    match refusal {
        RowRefusal::Gone => Outcome::Refused {
            why: Why::Gone,
            row_now: None,
        },
        RowRefusal::Changed(row) => Outcome::Refused {
            why: Why::Changed,
            row_now: Some(adif_record_own_log(&row)),
        },
        _ => Outcome::Refused {
            why: Why::Changed,
            row_now: None,
        },
    }
}

/// One op on the contact `id`, through the by-id change every command makes.
fn by_ops(
    engine: &Mutex<Engine>,
    id: tempo_core::logbook::RecordId,
    op: tempo_core::logbook::LogOp,
) -> (Result<Outcome, String>, Durability) {
    let (made, d) = crate::logwrite::change_row(
        engine,
        id,
        "shared log",
        |_, stored| Ok(station::ops_on(stored, std::slice::from_ref(&op))),
        |_, _| (),
    );
    let out = match made {
        Ok(Ok(_)) => Ok(Outcome::Applied),
        Ok(Err(refusal)) => Ok(refused(refusal)),
        Err(e) => Err(e),
    };
    (out, d)
}

/// A Client's new contacts, new by id only and keeping each id: a contact Home already holds by id
/// is kept exactly as Home holds it, so a resend of what Home took in part before it died writes
/// nothing again; the same station worked on two computers in the same second is two ids and two
/// contacts. Each one added is queued for Home's uploads.
fn appended(
    engine: &Mutex<Engine>,
    client: &str,
    records: &[String],
    contest: bool,
) -> (Result<Outcome, String>, Durability) {
    let mut text = String::new();
    for r in records {
        let Some(mut rec) = parse_adif(r).into_iter().next() else {
            return (
                Ok(Outcome::Refused {
                    why: Why::Unreadable,
                    row_now: None,
                }),
                Durability::default(),
            );
        };
        as_from_a_peer(&mut rec);
        text.push_str(&adif_record_own_log(&rec));
        text.push('\n');
    }
    let (made, d) = crate::logwrite::append_new_only(engine, &text, |e, appended| {
        for row in appended {
            e.queue_peer_upload(QsoRecord::clone(row), contest, client);
        }
    });
    (made.map(|_| Outcome::Applied), d)
}

/// A chunk of a joining computer's log ([`ShareOp::Import`], sent only by a join), through Home's
/// own import and its duplicate rule: a contact Home already holds is upgraded from it, never
/// stored twice, and a new one keeps its id. **Its upload stamps are kept** (the operator's
/// decision for the join merge, pressed at the joining computer): a contact it already sent to a
/// service is not sent again by Home. Nothing is queued here: Home's catch-up sweep, under Home's
/// start points, decides what the merged contacts still owe.
fn joined(engine: &Mutex<Engine>, records: &[String]) -> (Result<Outcome, String>, Durability) {
    let mut text = String::new();
    for r in records {
        let Some(mut rec) = parse_adif(r).into_iter().next() else {
            return (
                Ok(Outcome::Refused {
                    why: Why::Unreadable,
                    row_now: None,
                }),
                Durability::default(),
            );
        };
        as_joined(&mut rec);
        text.push_str(&adif_record_own_log(&rec));
        text.push('\n');
    }
    let (made, d) = crate::logwrite::import_join(engine, &text);
    (
        made.map(|(added, skipped, merged)| Outcome::Imported {
            added: added as u64,
            updated: merged as u64,
            duplicates: skipped as u64,
        }),
        d,
    )
}

impl LogHome for EngineLogHome {
    fn welcome(&self, client: &str) -> Result<Option<Welcome>, String> {
        let Some((reads, _)) = self.handles() else {
            return Ok(None);
        };
        let client = client.to_string();
        let (w, _) = reads
            .read(crate::logstore::READ_WAIT, move |db| {
                Ok(Welcome {
                    epoch: db.log_epoch()?,
                    acked: db.acked(&client)?,
                    head: db.feed_head()?,
                    rows: db.row_count()?,
                    restored_at: db.epoch_at()?.and_then(|t| u64::try_from(t).ok()),
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(Some(w))
    }

    fn apply(&self, client: &str, n: u64, contest: bool, op: ShareOp) -> Result<Outcome, String> {
        let Some((reads, writer)) = self.handles() else {
            return Ok(Outcome::Refused {
                why: Why::NotAllowed,
                row_now: None,
            });
        };
        let who = client.to_string();
        let (acked, _) = reads
            .read(Duration::ZERO, move |db| db.acked(&who))
            .map_err(|e| e.to_string())?;
        // Taken already, and answered before the link dropped: answered again, never applied again.
        if n <= acked {
            return Ok(Outcome::Applied);
        }
        // ⛔ A join's import only from an outbox Home opened a join for, and only until its last
        // chunk is in: anything else is refused, and answered, like any refusal.
        let last_chunk = match &op {
            ShareOp::Import { chunk, of, .. } => {
                let who = client.to_string();
                let (open, _) = reads
                    .read(Duration::ZERO, move |db| db.join_open(&who))
                    .map_err(|e| e.to_string())?;
                if !open {
                    let who = client.to_string();
                    writer
                        .share_admin(move |db| db.record_ack(&who, n).map(|_| ()), DURABLE_WAIT)?;
                    return Ok(Outcome::Refused {
                        why: Why::NotAllowed,
                        row_now: None,
                    });
                }
                chunk + 1 == *of
            }
            _ => false,
        };
        let ((outcome, durability), _) =
            with_lane(Lane::Applies(Some((client.to_string(), n))), || {
                self.make(client, op, contest)
            });
        let outcome = outcome?;
        // ★ On disk before it is answered.
        durability.wait(DURABLE_WAIT)?;
        // The ack rode the change that took it. A change that wrote nothing (refused, or already
        // so) took none: the high-water moves on its own, durably, before the answer.
        let who = client.to_string();
        let imported = matches!(outcome, Outcome::Imported { .. });
        writer.share_admin(
            move |db| {
                if db.acked(&who)? < n {
                    db.record_ack(&who, n)?;
                }
                if last_chunk && imported {
                    db.close_join(&who)?;
                }
                Ok(())
            },
            DURABLE_WAIT,
        )?;
        Ok(outcome)
    }

    fn open_join(&self, client: &str) -> Result<bool, String> {
        let Some((_, writer)) = self.handles() else {
            return Ok(false);
        };
        let who = client.to_string();
        writer.share_admin(move |db| db.open_join(&who), DURABLE_WAIT)
    }

    fn feed(&self, after: u64, limit: usize) -> Result<Vec<WireFeedItem>, String> {
        let Some((reads, _)) = self.handles() else {
            return Ok(Vec::new());
        };
        let (items, _) = reads
            .read(Duration::ZERO, move |db| db.feed_after(after, limit))
            .map_err(|e| e.to_string())?;
        Ok(items
            .into_iter()
            .map(|i| WireFeedItem {
                seq: i.seq,
                id: i.id,
                record: i.row.as_ref().map(adif_record_own_log),
            })
            .collect())
    }
}

/// The log lane's version, for a session's open and welcome.
pub const VERSION: u32 = LOG_VERSION;

/// ★ On a Client, a chunk of Home's feed taken into its copy, through the station's own commit so
/// the hot index follows each row and every window sees it: each contact as Home holds it (its id
/// kept), each tombstone a delete. The copy's cursor moves to `cursor` in the same transaction as
/// the rows, so a crash reads the chunk again and never skips one; and nothing of it goes to the
/// outbox, so nothing echoes back. A row the copy already holds as Home does (this computer's own
/// change, back on the feed) writes nothing, and the cursor still moves.
///
/// ⚠️ It reads the store and waits for the disk: never call it holding a lock.
pub fn take_feed(
    engine: &Mutex<Engine>,
    items: &[WireFeedItem],
    cursor: FeedCursor,
) -> Result<(), String> {
    let mut theirs = Vec::with_capacity(items.len());
    for item in items {
        let row = match &item.record {
            Some(text) => {
                Some(Arc::new(read_row(text, item.id).ok_or_else(|| {
                    format!("feed item {} does not read", item.seq)
                })?))
            }
            None => None,
        };
        theirs.push((item.id, row));
    }
    take_rows(engine, &theirs, Some(cursor))
}

/// A contact as Home sent it, own-log ADIF, under `id`.
pub(crate) fn read_row(text: &str, id: tempo_core::logbook::RecordId) -> Option<QsoRecord> {
    let mut rec = parse_adif(text).into_iter().next()?;
    rec.id = Some(id);
    Some(rec)
}

/// On a Client, contacts as Home holds them (`None`: gone) put into its copy through the station's
/// own commit, with NO outbox entry, and the feed cursor moved with them when there is one —
/// [`take_feed`]'s write, and the lane's for a refusal's row and for what a copy taken again no
/// longer has. ⚠️ Never call it holding a lock.
pub(crate) fn take_rows(
    engine: &Mutex<Engine>,
    theirs: &[(tempo_core::logbook::RecordId, Option<Arc<QsoRecord>>)],
    cursor: Option<FeedCursor>,
) -> Result<(), String> {
    let ids: Vec<_> = theirs.iter().map(|(id, _)| *id).collect();
    let mut made = None;
    for _ in 0..station::PLANS {
        let plan = crate::engine::log_plan(engine);
        let held = plan.rows(&ids)?;
        let pairs: Vec<RowPair> = theirs
            .iter()
            .filter_map(|(id, after)| {
                let before = held.get(id).cloned();
                (before.is_some() || after.is_some()).then(|| (before, after.clone()))
            })
            .collect();
        let read: Vec<Arc<QsoRecord>> = pairs.iter().filter_map(|(b, _)| b.clone()).collect();
        let class = if pairs.iter().all(|(b, _)| b.is_none()) {
            tempo_core::logbook::OpClass::Append
        } else {
            tempo_core::logbook::OpClass::Structural
        };
        let ((stale, durability), taken) = with_lane(Lane::Feed(cursor), || {
            let mut e = engine_lock(engine);
            e.with_log_tickets(|e| {
                if !e.station().unchanged_since(&plan, &read) {
                    return true;
                }
                if pairs.is_empty() {
                    return false;
                }
                e.station_mut().commit(
                    station::RowChange {
                        class,
                        pairs,
                        purged: false,
                        bulk: theirs.len() > 1,
                        meta: Vec::new(),
                        checked: true,
                    },
                    "shared log",
                );
                false
            })
        });
        if stale {
            continue;
        }
        if durability.turned_back(DURABLE_WAIT) {
            continue;
        }
        durability.wait(DURABLE_WAIT)?;
        made = Some(taken);
        break;
    }
    let Some(taken) = made else {
        return Err(station::LOG_BUSY.into());
    };
    if let (false, Some(cursor)) = (taken, cursor) {
        let writer = engine_lock(engine).station().store.writer();
        writer.share_admin(
            move |db| {
                db.apply(tempo_core::logbook::sqlite::Batch {
                    cursor: Some(cursor),
                    ..Default::default()
                })
            },
            DURABLE_WAIT,
        )?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "sharelog/tests.rs"]
mod tests;
