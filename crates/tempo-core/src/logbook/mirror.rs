//! The ADIF mirror lane — SPEC-1 v3's **C6**.
//!
//! The operator's storage ruling is *"SQLite now, ADIF mirror"*: the database becomes the real
//! log, and **a background writer keeps `log.adi` current beside it for backups and for any
//! other logger to read.** This is that writer. Without it, making the database canonical would
//! silently end an operator's ADIF backup — which is the half of the ruling they can see.
//!
//! # Four properties, and each one is load-bearing
//!
//! **Write-only.** The mirror is never read back. The 1.13 path's take-in of `log.adi` and the
//! union merge exist because two instances could both write `log.adi`; once the database is the
//! truth there is nothing to recover FROM, and reading the mirror back would be a second
//! source of record.
//!
//! **It keeps the name `log.adi`.** Renaming it is the worst available failure: no error
//! anywhere, and the operator's third-party logger, backup script or sync client quietly
//! diverges from a path it will go on reading forever.
//!
//! **Its own lane.** Serialising a lifetime log is hundreds of milliseconds; doing it on a
//! caller's thread would put it back on exactly the path this programme is clearing. The mirror
//! is a plain second thread, and it never sits behind a database write: it READS the store, on
//! a read connection, and in WAL mode a reader never waits for the writer.
//!
//! **Debounced and coalesced.** Only the newest state matters: a mirror is a picture of the log
//! now, not a journal of how it got there. Ten stamps in a second cost one write.
//!
//! # Where the picture comes from — SPEC-2 v3 C15
//!
//! Until C15 every change handed the lane a copy of the whole log's pointers, and the lane built
//! the whole file as one `String` before writing it — 60 MiB at 150,000 contacts, 200 MiB at
//! 500,000. Now a change hands the lane only its revision ([`MirrorWriter::dirty`]). When the
//! lane writes, it waits (bounded) for the store to hold every change up to that revision, then
//! streams the store in log order, a chunk of whole records at a time
//! ([`super::sqlite::LogDb::each_record`]), serialising each record straight into the file. The
//! bytes are the ones [`mirror_adif`] makes of the same log; what the lane holds while it writes
//! is one chunk, whatever the log's size.
//!
//! The header records the body's length, which is known only once the body is written. So the
//! body is written after room for the header of the length the lane expects (its last write's,
//! or the file's own), and the header goes in last; a wrong expectation costs one copy of the
//! body into a second file, never a wrong file.
//!
//! # ⚠️ The transition hazard, and the guard for it
//!
//! Once the database is the log, anything written into `log.adi` by something other than this
//! mirror is not in the database. The sharpest case is a 1.13 instance and a 1.14 instance
//! sharing one data folder — or the same machine going back to 1.13 for a day and forward again:
//! the old build appends its contacts to `log.adi`, and the next mirror write would replace the
//! file with the database's picture and take those contacts with it.
//!
//! **So the mirror never replaces a file it cannot account for.** Three halves, none silent:
//! - Every mirror write is SELF-DESCRIBING: its header carries [`MIRROR_FIELD`], whose value is
//!   the byte length of everything after `<EOH>`. A file whose header says so and whose length
//!   agrees is a picture some Nexus mirror took ([`mirror_state`] → [`MirrorState::Pristine`]),
//!   whichever process wrote it. A 1.13 save drops the marker (it writes its own header), and a
//!   1.13 append leaves the marker and changes the length, so both read as
//!   [`MirrorState::Foreign`].
//! - The writer, asked before it makes the new file and again the moment before the rename,
//!   replaces only a file that is absent, pristine, the file the store has already
//!   taken in ([`MirrorOptions::accepted`] — the operator's own `log.adi` just converted or
//!   imported), or the one this mirror last wrote. Anything else is LEFT WHERE IT IS, reported
//!   ([`Status::foreign_write`]) and logged, and mirroring stops until the store has taken the
//!   file in — the caller imports it at the next open.
//! - The header also says, in words, that the file is generated.
//!
//! A mirror that stops is a convenience lost for a while. A mirror that overwrote would be
//! contacts lost for good, and nothing else in the app still holds them.

#[cfg(test)]
use super::logfile::tests::{before, BEFORE_RENAME};
use super::QsoRecord;
use std::io::{Seek, SeekFrom, Write};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

/// Quiet time before a pending state is written. Ten stamps in a burst cost one write.
const DEBOUNCE: Duration = Duration::from_millis(1_000);
/// The longest a change may wait, however busy the log is. Without a cap, continuous logging
/// would keep pushing the write out and the mirror would never be current.
const MAX_DELAY: Duration = Duration::from_millis(5_000);
/// How much of a file's head is read to look for the generated marker. The header ends at
/// `<EOH>`, so this never has to touch the body — and the body is the 100 MB part.
const HEADER_PROBE_BYTES: usize = 8 * 1024;
/// How long a write waits for the store to hold the change it was told about before it tries
/// again later. The writer commits a change within a disk flush; this is for a bulk write the
/// lane has caught up with.
pub const READY_WAIT: Duration = Duration::from_millis(2_000);

/// The ADIF header field that marks a file as written by the mirror. Its VALUE is the byte
/// length of everything after `<EOH>`, which is what lets [`mirror_state`] tell a picture the
/// mirror took from one somebody has since appended to.
///
/// An `APP_` field, which every other logger ignores by specification, so marking the file
/// cannot change how anything else reads it.
pub const MIRROR_FIELD: &str = "APP_NEXUS_MIRROR";

/// The header the mirror writes for a body of `body_len` bytes (everything after `<EOH>`): the
/// ordinary one, plus a line a person can read and a field a program can test.
pub fn mirror_header(body_len: usize) -> String {
    let len = body_len.to_string();
    format!(
        "Nexus logbook — GENERATED. This file is written from the Nexus logbook database.\n\
         Changes made here are replaced the next time Nexus saves; edit the log in Nexus.\n\
         <ADIF_VER:5>3.1.8\n<PROGRAMID:5>Nexus\n<{MIRROR_FIELD}:{}>{len}\n<EOH>",
        len.len()
    )
}

/// The whole mirror file for `records`, as one `String` — what the lane's streamed write
/// produces, byte for byte, and what it is tested against.
pub fn mirror_adif(records: &[Arc<QsoRecord>]) -> String {
    let mut body = String::from("\n");
    for r in records {
        body.push_str(&super::adif_record_own_file(r));
    }
    let mut out = mirror_header(body.len());
    out.push_str(&body);
    out
}

/// Where a mirror lane reads the log it pictures — SPEC-2 v3 C15: the logbook store
/// ([`StoreSource`]).
pub trait MirrorSource: Send + Sync + 'static {
    /// Wait up to `wait` for the log to hold every change up to revision `rev`.
    fn ready(&self, rev: u64, wait: Duration) -> Readiness;
    /// Hand `each` every contact of the log as it now stands, whole, in log order — one picture
    /// of it, one contact at a time. `each` answering [`ControlFlow::Break`] ends the pass.
    fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String>;
    /// [`Self::each`], and the last change that picture holds, by its place in the log's history
    /// ([`super::sqlite::LogDb::history_last_seq`]): `None` where the source cannot tell.
    fn picture(
        &self,
        each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>,
    ) -> Result<Option<i64>, String> {
        self.each(each).map(|()| None)
    }
}

/// Whether a source holds the changes a write was told about ([`MirrorSource::ready`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Readiness {
    /// Every one of them.
    Ready,
    /// Not yet: they are still on their way to it. The write waits for a later turn.
    Behind,
    /// Never: one was lost for good, so the log as it stands is all there will be — and it is
    /// what is written.
    Lost(String),
}

/// The logbook store as a mirror's source: its writer says what is committed, and a read
/// connection streams it, `chunk` whole records at a time.
pub struct StoreSource {
    reader: Arc<super::reader::LogReader>,
    writer: Arc<super::writer::LogWriter>,
    chunk: usize,
}

impl StoreSource {
    /// The store behind `reader` and `writer`, streamed in chunks of
    /// [`super::sqlite::RECORD_CHUNK`].
    pub fn new(
        reader: Arc<super::reader::LogReader>,
        writer: Arc<super::writer::LogWriter>,
    ) -> StoreSource {
        StoreSource::with_chunk(reader, writer, super::sqlite::RECORD_CHUNK)
    }

    /// [`Self::new`], streamed `chunk` records at a time — what a test measuring the lane's
    /// memory uses.
    pub fn with_chunk(
        reader: Arc<super::reader::LogReader>,
        writer: Arc<super::writer::LogWriter>,
        chunk: usize,
    ) -> StoreSource {
        StoreSource {
            reader,
            writer,
            chunk,
        }
    }
}

impl MirrorSource for StoreSource {
    fn ready(&self, rev: u64, wait: Duration) -> Readiness {
        match self.writer.wait_committed(rev, wait) {
            Ok(_) => Readiness::Ready,
            Err(super::writer::WaitError::Timeout { .. }) => Readiness::Behind,
            Err(super::writer::WaitError::Failed(why)) => Readiness::Lost(why),
        }
    }

    fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
        self.picture(each).map(|_| ())
    }

    fn picture(
        &self,
        each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>,
    ) -> Result<Option<i64>, String> {
        // One read transaction: the rows and the history are one moment of the log.
        self.reader
            .read(|db| {
                db.each_record(self.chunk, &mut |r| each(&r))?;
                Ok(db.history_last_seq().ok())
            })
            .map_err(|e| e.to_string())
    }
}

/// What the file at a `log.adi` path is, as far as the mirror is concerned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MirrorState {
    /// Nothing there.
    Absent,
    /// A picture a Nexus mirror took, unchanged since: the marker is in the header and the
    /// length it records is the length the file has.
    Pristine,
    /// Anything else — an operator's own log, a 1.13 save (its header carries no marker), a
    /// mirror something has appended to since (the length no longer agrees), or a file that
    /// cannot be read. The store must take it in before anything may replace it.
    Foreign,
}

/// Classify the file at `path`. Reads only the head of the file and its length — the body is
/// the 100 MB part, and a length is all that an append changes.
pub fn mirror_state(path: &Path) -> MirrorState {
    let Ok(meta) = std::fs::metadata(path) else {
        return MirrorState::Absent;
    };
    // Not a file at all (a directory in the way): nothing a rename could destroy — the write
    // fails, loudly, on its own.
    if !meta.is_file() {
        return MirrorState::Absent;
    }
    // The marker and the length, both of the one file opened: another window's lane may put its
    // picture in this one's place at any moment, and a length taken from the path before the
    // open was then the old file's, which made a good picture look like another program's.
    let Ok(mut file) = std::fs::File::open(path) else {
        return MirrorState::Foreign;
    };
    let marker = read_marker_of(&mut file);
    let (Some((eoh_end, recorded)), Ok(meta)) = (marker, file.metadata()) else {
        return MirrorState::Foreign;
    };
    if meta.len() == eoh_end + recorded {
        MirrorState::Pristine
    } else {
        MirrorState::Foreign
    }
}

/// The marker's value, and the offset just past `<EOH>`: `None` when the header carries no
/// marker, or one whose value is not a length.
fn read_marker(path: &Path) -> Option<(u64, u64)> {
    read_marker_of(&mut std::fs::File::open(path).ok()?)
}

/// [`read_marker`], of a file already open at its start.
fn read_marker_of(f: &mut std::fs::File) -> Option<(u64, u64)> {
    let head = read_head(f)?;
    let eoh_end = super::import::header_end(&head)?;
    let header = &head[..eoh_end - "<EOH>".len()];
    let needle = format!("<{MIRROR_FIELD}:").into_bytes();
    let at = header
        .windows(needle.len())
        .position(|w| w.eq_ignore_ascii_case(&needle))?;
    // `<APP_NEXUS_MIRROR:N>value` — N is the length of the value, per ADIF.
    let rest = &header[at + needle.len()..];
    let close = rest.iter().position(|&b| b == b'>')?;
    let n: usize = std::str::from_utf8(&rest[..close]).ok()?.parse().ok()?;
    let value = rest.get(close + 1..close + 1 + n)?;
    let recorded: u64 = std::str::from_utf8(value).ok()?.parse().ok()?;
    Some((eoh_end as u64, recorded))
}

fn read_head(f: &mut std::fs::File) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut head = vec![0u8; HEADER_PROBE_BYTES];
    let mut n = 0;
    // `read` may return short; the header is small, so read until it is full or the file ends.
    while n < head.len() {
        match f.read(&mut head[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(_) => return None,
        }
    }
    head.truncate(n);
    Some(head)
}

/// A file's identity as far as the mirror can tell without reading it: length and mtime.
pub type FileStamp = (u64, SystemTime);

/// The stamp of the file at `path`, if it can be read.
pub fn file_stamp(path: &Path) -> Option<FileStamp> {
    std::fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok().map(|t| (m.len(), t)))
}

/// Whether the file at `path` was written by the mirror.
///
/// Reads only the head of the file — the marker is in the header, and a lifetime log's body is
/// the part worth not reading. A missing file is `false`: nothing generated it.
///
/// **This is the "two versions, one folder" question.** A `log.adi` sitting beside a database
/// and NOT carrying the marker was written by something else — an older Nexus that still owns
/// its own ADIF, or another program — and a caller that finds that should say so rather than
/// let one of them overwrite the other.
pub fn is_generated(path: &Path) -> bool {
    let Ok(mut f) = std::fs::File::open(path) else {
        return false;
    };
    use std::io::Read;
    let mut head = vec![0u8; HEADER_PROBE_BYTES];
    let Ok(n) = f.read(&mut head) else {
        return false;
    };
    head.truncate(n);
    // Only what precedes `<EOH>` counts: a RECORD carrying the same characters is not a header
    // marker, and a file whose header has ended has answered the question already. The same
    // tag walk `body_after_eoh` uses (`import::header_end`), from the other side of the tag: a
    // record's value that says `<EOH>` is not the end of a header.
    let header = match super::import::header_end(&head) {
        Some(end) => &head[..end - "<EOH>".len()],
        // A file shorter than the probe with no `<EOH>` has no body either — a header-only
        // file is a real thing, and it is all header.
        None if n < HEADER_PROBE_BYTES => &head[..],
        // No `<EOH>` within the probe: this is not a header, it is a body.
        None => return false,
    };
    let needle = format!("<{MIRROR_FIELD}:").into_bytes();
    header
        .windows(needle.len())
        .any(|w| w.eq_ignore_ascii_case(&needle))
}

/// Whether the whole text of a file still begins as the mirror wrote it: [`MIRROR_FIELD`] in its
/// header. So it does when a program has added a contact to it, and no export does, of Nexus or
/// another program. A text without a header is nobody's, whatever its contacts say.
pub fn begins_as_written(text: &str) -> bool {
    let bytes = text.as_bytes();
    let header = &bytes[..super::import::header_end(bytes).unwrap_or(0)];
    let needle = format!("<{MIRROR_FIELD}:").into_bytes();
    header
        .windows(needle.len())
        .any(|w| w.eq_ignore_ascii_case(&needle))
}

/// What the mirror has done, and anything a caller should surface.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Status {
    /// How many times the file has been replaced.
    pub writes: u64,
    /// A change is waiting to be written.
    pub pending: bool,
    /// The last write's failure, if it failed. A mirror is a convenience over the real log, so
    /// a failure is reported and the lane carries on rather than taking the session down.
    pub last_error: Option<String>,
    /// ⚠️ `log.adi` holds something the mirror cannot account for — not a pristine mirror, not
    /// the file the store took in, not this mirror's own last write — so it was LEFT AS IT IS
    /// and mirroring has stopped. Set until the store takes the file in and says so
    /// ([`MirrorWriter::accept`]).
    pub foreign_write: bool,
    /// The file the refusal was about, so the store can take in exactly that one.
    pub foreign_stamp: Option<FileStamp>,
    /// The last change of the log that this lane's last picture of it holds
    /// ([`MirrorSource::picture`]): what a program that has written the file since may have read.
    /// A write that failed moves nothing. Before the first, the picture the session found
    /// ([`MirrorWriter::found_picture`]), or `None`.
    pub pictured: Option<i64>,
}

enum Msg {
    /// The log has changed: the next picture must hold every change up to this revision.
    Dirty(u64),
    /// Write anything pending NOW and answer when it is on disk.
    Flush(mpsc::SyncSender<Status>),
    /// The store has taken in the file with this stamp: it may be replaced from now on.
    Accept(FileStamp),
}

/// How a mirror lane is set up.
#[derive(Debug, Clone)]
pub struct MirrorOptions {
    /// Quiet time before a pending state is written.
    pub debounce: Duration,
    /// The longest a change may wait, however busy the log is.
    pub max_delay: Duration,
    /// The stamp of a `log.adi` the store has ALREADY TAKEN IN — the operator's own file, just
    /// converted, or a foreign one just imported. It may be replaced even though it is not a
    /// pristine mirror, for exactly as long as it still has this stamp.
    pub accepted: Option<FileStamp>,
}

impl Default for MirrorOptions {
    fn default() -> Self {
        MirrorOptions {
            debounce: DEBOUNCE,
            max_delay: MAX_DELAY,
            accepted: None,
        }
    }
}

/// The mirror's thread and the handle onto it.
pub struct MirrorWriter {
    tx: Option<mpsc::Sender<Msg>>,
    status: Arc<Mutex<Status>>,
    /// How many changes have been handed to the lane ([`Self::dirty`]). Moved only under the
    /// status lock, where the lane reads it before it says nothing is owed.
    handed: Arc<AtomicU64>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl MirrorWriter {
    /// Start the lane, mirroring `source` to `path`, with nothing accepted: only an absent file,
    /// a pristine mirror or this lane's own write may be replaced.
    pub fn start(path: PathBuf, source: Arc<dyn MirrorSource>) -> MirrorWriter {
        MirrorWriter::with_options(path, source, MirrorOptions::default())
    }

    /// The lane with its debounce named — what the tests drive, so they do not have to wait a
    /// real second to observe a real write.
    pub fn with_timing(
        path: PathBuf,
        source: Arc<dyn MirrorSource>,
        debounce: Duration,
        max_delay: Duration,
    ) -> MirrorWriter {
        MirrorWriter::with_options(
            path,
            source,
            MirrorOptions {
                debounce,
                max_delay,
                accepted: None,
            },
        )
    }

    /// The lane, set up in full.
    pub fn with_options(
        path: PathBuf,
        source: Arc<dyn MirrorSource>,
        options: MirrorOptions,
    ) -> MirrorWriter {
        let (tx, rx) = mpsc::channel::<Msg>();
        let status = Arc::new(Mutex::new(Status::default()));
        let shared = Arc::clone(&status);
        let handed = Arc::new(AtomicU64::new(0));
        let counted = Arc::clone(&handed);
        let handle = std::thread::Builder::new()
            .name("nexus-log-mirror".into())
            .spawn(move || run(path, source, rx, shared, counted, options))
            .ok();
        MirrorWriter {
            tx: Some(tx),
            status,
            handed,
            handle,
        }
    }

    /// Tell the lane the log has changed, up to revision `rev`: its next picture holds every
    /// change up to there. Never touches the disk; returns immediately — no copy of the log is
    /// made or handed over.
    ///
    /// The change is owed from here, not from when the lane's thread gets to it: a quit that
    /// reads [`Self::status`] in between must not find nothing owed and close with `log.adi`
    /// behind the store.
    pub fn dirty(&self, rev: u64) {
        if let Some(tx) = &self.tx {
            set(&self.status, |s| {
                self.handed.fetch_add(1, Ordering::SeqCst);
                s.pending = true;
            });
            let _ = tx.send(Msg::Dirty(rev));
        }
    }

    /// The store has taken in the file with `stamp` (see [`Status::foreign_stamp`]): it may be
    /// replaced, for as long as it still has that stamp.
    pub fn accept(&self, stamp: FileStamp) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(Msg::Accept(stamp));
        }
    }

    /// The file already there is a picture of the log as it stood at the change `seq`: the one a
    /// session finds at its start. To be said before the first [`Self::dirty`].
    pub fn found_picture(&self, seq: i64) {
        set(&self.status, |s| s.pictured = Some(seq));
    }

    /// Write anything pending now, and wait up to `deadline` for it to be on disk.
    ///
    /// For shutdown, and for a caller that has just done something an operator would expect to
    /// see in the file immediately.
    pub fn flush(&self, deadline: Duration) -> Status {
        let (reply, answer) = mpsc::sync_channel(1);
        if let Some(tx) = &self.tx {
            if tx.send(Msg::Flush(reply)).is_ok() {
                if let Ok(s) = answer.recv_timeout(deadline) {
                    return s;
                }
            }
        }
        self.status()
    }

    /// What the lane has done so far.
    pub fn status(&self) -> Status {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

impl Drop for MirrorWriter {
    /// Dropping the handle closes the channel, which ends the loop; the thread is joined so a
    /// write already in flight finishes rather than being cut off by the process exiting.
    fn drop(&mut self) {
        self.tx = None;
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// How many lanes this process has started ([`Written::lane`]).
static LANES: AtomicU64 = AtomicU64::new(0);

/// What the lane knows about the file between writes: the file it may replace even though it
/// is not a pristine mirror — its own last write, or the one the store took in.
struct Written {
    ours: Option<FileStamp>,
    accepted: Option<FileStamp>,
    /// The foreign stamp last reported, so a refusal is logged once per file and not once per
    /// debounce.
    reported: Option<FileStamp>,
    /// The body length of this lane's last write — what the next write expects its body to be,
    /// to within the digits of its length ([`write_streamed`]).
    last_body: Option<u64>,
    /// This lane's number in the process: its temporary file is its own.
    lane: u64,
}

impl Written {
    /// May the file at `path` be replaced? Absent, pristine, our own last write, or the file the
    /// store took in — and nothing else.
    fn may_replace(&self, path: &Path) -> Result<(), Option<FileStamp>> {
        match mirror_state(path) {
            MirrorState::Absent | MirrorState::Pristine => Ok(()),
            MirrorState::Foreign => {
                let now = file_stamp(path);
                match now {
                    Some(s) if Some(s) == self.ours || Some(s) == self.accepted => Ok(()),
                    other => Err(other),
                }
            }
        }
    }
}

fn run(
    path: PathBuf,
    source: Arc<dyn MirrorSource>,
    rx: mpsc::Receiver<Msg>,
    status: Arc<Mutex<Status>>,
    handed: Arc<AtomicU64>,
    opts: MirrorOptions,
) {
    super::io_fence::enter_log_lane();
    let (debounce, max_delay) = (opts.debounce, opts.max_delay);
    // The newest revision the next picture must hold, while one is owed.
    let mut pending: Option<u64> = None;
    let mut first_queued: Option<Instant> = None;
    let mut last_queued = Instant::now();
    // How many of the changes handed over this lane has taken off the channel.
    let mut taken: u64 = 0;
    let mut written = Written {
        ours: None,
        accepted: opts.accepted,
        reported: None,
        last_body: None,
        lane: LANES.fetch_add(1, Ordering::Relaxed),
    };
    let owe = |pending: &mut Option<u64>, rev: u64| {
        *pending = Some(pending.map_or(rev, |p| p.max(rev)));
    };

    loop {
        // Nothing waiting: block until something arrives or the handle is dropped.
        let Some(t0) = first_queued else {
            match rx.recv() {
                Ok(Msg::Dirty(rev)) => {
                    taken += 1;
                    owe(&mut pending, rev);
                    first_queued = Some(Instant::now());
                    last_queued = Instant::now();
                    set(&status, |s| s.pending = true);
                }
                Ok(Msg::Flush(reply)) => {
                    let _ = reply.send(snapshot(&status));
                }
                Ok(Msg::Accept(stamp)) => written.accepted = Some(stamp),
                Err(_) => return, // the handle went away
            }
            continue;
        };

        // Waiting: write when the log has been quiet for `debounce`, or when the change has
        // waited `max_delay` however busy it is — a mirror that keeps being pushed out by
        // continuous logging is never current, which is the one thing it exists to be.
        let now = Instant::now();
        let due = (last_queued + debounce).min(t0 + max_delay);
        let wait = due.saturating_duration_since(now);
        match rx.recv_timeout(wait) {
            Ok(Msg::Dirty(rev)) => {
                taken += 1;
                owe(&mut pending, rev); // newest wins: a mirror is a picture, not a journal
                last_queued = Instant::now();
            }
            Ok(Msg::Accept(stamp)) => written.accepted = Some(stamp),
            Ok(Msg::Flush(reply)) => {
                if let Some(rev) = pending {
                    if write_when_ready(&path, &*source, rev, &status, &mut written, false) {
                        pending = None;
                    }
                }
                settle(
                    &status,
                    &mut pending,
                    &mut first_queued,
                    &mut last_queued,
                    &handed,
                    taken,
                );
                let _ = reply.send(snapshot(&status));
            }
            Err(RecvTimeoutError::Timeout) => {
                if let Some(rev) = pending {
                    if write_when_ready(&path, &*source, rev, &status, &mut written, false) {
                        pending = None;
                    }
                }
                settle(
                    &status,
                    &mut pending,
                    &mut first_queued,
                    &mut last_queued,
                    &handed,
                    taken,
                );
            }
            Err(RecvTimeoutError::Disconnected) => {
                // The handle was dropped: write what is pending rather than losing it — the
                // store as it stands, if it has not taken every change by now.
                if let Some(rev) = pending.take() {
                    write_when_ready(&path, &*source, rev, &status, &mut written, true);
                }
                set(&status, |s| s.pending = false);
                return;
            }
        }
    }
}

/// After a turn at writing: nothing owed → idle; still owed (the store was behind) → wait out a
/// whole debounce again before the next try, as if the change had just arrived — never a try
/// straight after the last, whatever the source answered and however fast.
///
/// Nothing is owed only once the lane has taken every change `handed` counts, `taken`: one
/// handed over during the write is still on the channel, and still owed.
fn settle(
    status: &Arc<Mutex<Status>>,
    pending: &mut Option<u64>,
    first: &mut Option<Instant>,
    last: &mut Instant,
    handed: &AtomicU64,
    taken: u64,
) {
    if pending.is_some() {
        let now = Instant::now();
        *first = Some(now);
        *last = now;
    } else {
        *first = None;
        set(status, |s| {
            if handed.load(Ordering::SeqCst) == taken {
                s.pending = false;
            }
        });
    }
}

/// Write the picture that holds revision `rev`, once the source holds it: `true` when the turn
/// is done with (written, or failed and reported), `false` when the source is still behind and
/// the write is owed to a later turn. `anyway` writes the source as it stands even then — the
/// lane's last word as its handle goes.
fn write_when_ready(
    path: &Path,
    source: &dyn MirrorSource,
    rev: u64,
    status: &Arc<Mutex<Status>>,
    written: &mut Written,
    anyway: bool,
) -> bool {
    match source.ready(rev, READY_WAIT) {
        Readiness::Ready | Readiness::Lost(_) => {}
        Readiness::Behind if anyway => {}
        Readiness::Behind => return false,
    }
    write_once(path, source, status, written);
    true
}

/// The file at `path`, as `stamp` names it, is not one the lane may replace: say so, once per file.
fn refuse(
    path: &Path,
    stamp: Option<FileStamp>,
    status: &Arc<Mutex<Status>>,
    written: &mut Written,
) {
    if written.reported != stamp {
        written.reported = stamp;
        crate::applog::error(
            "logbook",
            &format!(
                "{} was changed by something other than Nexus since Nexus last wrote it. It has \
                 been left exactly as it is, and Nexus will take its contacts into the \
                 logbook the next time it starts. Until then the file is not kept up to date.",
                path.display()
            ),
        );
    }
    set(status, |s| {
        s.foreign_write = true;
        s.foreign_stamp = stamp;
    });
}

/// One replacement of the mirror file: a tmp of this process's and this lane's, fsync, rename,
/// directory sync — the same sequence `Logbook::save` uses, and for the same reason. This is a
/// full rewrite of every contact ever logged, so a rename that reaches the disk before the bytes
/// do would leave `log.adi` pointing at an unwritten tmp.
///
/// ⛔ **It refuses to replace a file it cannot account for** (see the module header), and the
/// check is HERE, at the write, because the write is what would destroy the other writer's
/// contacts: before the work, and again the moment before the rename, for a big log takes long
/// enough to write that another program may have added to the file meanwhile.
/// The dated backup ring is kept too, exactly as the whole-file save kept it: a
/// snapshot of the file about to be replaced, once a day and always before a write that makes
/// it smaller — the copy that catches a purge, or a log that lost rows somewhere upstream.
fn write_once(
    path: &Path,
    source: &dyn MirrorSource,
    status: &Arc<Mutex<Status>>,
    written: &mut Written,
) {
    // Everything below is disk: the head of `log.adi`, the store, the ring snapshot, the
    // temporary file, the rename and the folder sync.
    super::io_fence::on_log_lane("the log.adi mirror's rewrite");
    if let Err(stamp) = written.may_replace(path) {
        refuse(path, stamp, status, written);
        return;
    }

    // What the body will measure: this lane's last one, else the one the file on disk records.
    let expect = written
        .last_body
        .or_else(|| read_marker(path).map(|(_, body)| body))
        .unwrap_or(0);
    let tmp = path.with_extension(format!(
        "adi.mirror{}-{}.tmp",
        std::process::id(),
        written.lane
    ));
    // The new file's stamp, its body's length and the last change it holds.
    type Put = (Option<FileStamp>, u64, Option<i64>);
    let result = (|| -> Result<Option<Put>, String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let (file_len, body_len, pictured) = write_streamed(&tmp, source, expect)?;
        let stamp = file_stamp(&tmp);
        // The ring: best-effort, and BEFORE the rename publishes the new file, so the snapshot
        // is of the one being replaced.
        super::Logbook::snapshot_before_save(
            path,
            file_len,
            super::now_unix(),
            super::BACKUP_KEEP,
            &super::backup_total_cap,
        );
        #[cfg(test)]
        before(&BEFORE_RENAME, path);
        if let Err(stamp) = written.may_replace(path) {
            refuse(path, stamp, status, written);
            let _ = std::fs::remove_file(&tmp);
            return Ok(None);
        }
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        #[cfg(test)]
        before(&tests::AFTER_RENAME, path);
        super::sync_parent_dir(path);
        Ok(Some((stamp, body_len, pictured)))
    })();

    match result {
        Ok(None) => {} // refused: the file is as the other program left it
        Ok(Some((stamp, body_len, pictured))) => {
            // The identity of what WE wrote, taken before the rename: read off `log.adi` after it,
            // it could be another program's, which had added to the file by then. One that a
            // filesystem rounds since costs nothing: our own file is a picture, whatever its stamp.
            written.ours = stamp;
            written.reported = None;
            written.last_body = Some(body_len);
            set(status, |s| {
                s.writes += 1;
                s.pictured = pictured;
                s.last_error = None;
                s.foreign_write = false;
                s.foreign_stamp = None;
            });
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            set(status, |s| s.last_error = Some(e));
        }
    }
}

/// Write the mirror file for the log `source` holds to `tmp` — the bytes [`mirror_adif`] makes of
/// that log — streaming it, a record at a time, and fsync it. Answers the file's length, its
/// body's, and the last change the picture holds ([`MirrorSource::picture`]). The header records
/// the body's length, known only at the end, so the body goes after room for the header of a body
/// of `expect` bytes, and the header in last; when the body comes out a length with a different
/// number of digits, it is copied behind the right header into a second file, which then takes
/// `tmp`'s name. Holds one chunk of the log, never the whole of it.
fn write_streamed(
    tmp: &Path,
    source: &dyn MirrorSource,
    expect: u64,
) -> Result<(u64, u64, Option<i64>), String> {
    let head_len = |body: u64| mirror_header(body as usize).len() as u64;
    let io = |e: std::io::Error| e.to_string();
    let at = head_len(expect);
    // Read as well as written: a body behind the wrong header is read back to be copied.
    let file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(true)
        .open(tmp)
        .map_err(io)?;
    let mut out = std::io::BufWriter::with_capacity(64 * 1024, file);
    out.seek(SeekFrom::Start(at)).map_err(io)?;
    let mut body: u64 = 0;
    let mut failed: Option<std::io::Error> = None;
    let mut pictured = None;
    let mut put =
        |out: &mut std::io::BufWriter<std::fs::File>, bytes: &[u8]| match out.write_all(bytes) {
            Ok(()) => {
                body += bytes.len() as u64;
                true
            }
            Err(e) => {
                failed = Some(e);
                false
            }
        };
    if put(&mut out, b"\n") {
        pictured = source.picture(&mut |r| {
            if put(&mut out, super::adif_record_own_file(r).as_bytes()) {
                ControlFlow::Continue(())
            } else {
                ControlFlow::Break(())
            }
        })?;
    }
    if let Some(e) = failed {
        return Err(e.to_string());
    }
    let header = mirror_header(body as usize);
    let mut file = out.into_inner().map_err(|e| e.error().to_string())?;
    if header.len() as u64 == at {
        file.seek(SeekFrom::Start(0)).map_err(io)?;
        file.write_all(header.as_bytes()).map_err(io)?;
        file.sync_all().map_err(io)?;
        return Ok((at + body, body, pictured));
    }
    // The body's length has a different number of digits than expected: copy it, behind the
    // header it needs, into a file of its own.
    let again = tmp.with_extension("tmp2");
    let result = (|| -> std::io::Result<()> {
        let mut to = std::io::BufWriter::with_capacity(64 * 1024, std::fs::File::create(&again)?);
        to.write_all(header.as_bytes())?;
        file.seek(SeekFrom::Start(at))?;
        let copied = std::io::copy(&mut std::io::Read::take(&mut file, body), &mut to)?;
        if copied != body {
            return Err(std::io::Error::other("the body was not all copied"));
        }
        to.into_inner().map_err(|e| e.into_error())?.sync_all()?;
        drop(file);
        std::fs::rename(&again, tmp)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&again);
        return Err(e.to_string());
    }
    Ok((header.len() as u64 + body, body, pictured))
}

fn set(status: &Arc<Mutex<Status>>, f: impl FnOnce(&mut Status)) {
    if let Ok(mut s) = status.lock() {
        f(&mut s);
    }
}

fn snapshot(status: &Arc<Mutex<Status>>) -> Status {
    status.lock().map(|s| s.clone()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logbook::logfile::tests::Hook;
    use crate::logbook::{parse_adif, Logbook};

    /// What a test does the moment after a write of `path` has put its new file in place.
    pub(super) static AFTER_RENAME: Mutex<Vec<(PathBuf, Hook)>> = Mutex::new(Vec::new());

    struct Dir(PathBuf);
    impl Dir {
        fn new(tag: &str) -> Dir {
            let p = std::env::temp_dir().join(format!(
                "nexus-mirror-{tag}-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            ));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            Dir(p)
        }
        fn log(&self) -> PathBuf {
            self.0.join("log.adi")
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn rows(n: usize) -> Vec<Arc<QsoRecord>> {
        let mut text = super::super::adif_header();
        for i in 0..n {
            text.push_str(&format!(
                "<CALL:{}>{}<BAND:3>20m<FREQ:6>14.074<MODE:3>FT8\
                 <QSO_DATE:8>20260101<TIME_ON:6>{:02}{:02}{:02}<EOR>\n",
                format!("K{i}ABC").len(),
                format_args!("K{i}ABC"),
                i / 3600 % 24,
                i / 60 % 60,
                i % 60,
            ));
        }
        let d = Dir::new(&format!("rows{n}"));
        std::fs::write(d.log(), text).unwrap();
        Logbook::load(&d.log()).records().to_vec()
    }

    /// The log as a test holds it: whatever it was last handed, and always ready — a source
    /// that can never be behind, so these tests are about the lane alone. The store's own
    /// source is proven in the store's tests.
    #[derive(Default)]
    struct Held(Mutex<(u64, Vec<Arc<QsoRecord>>)>);

    impl MirrorSource for Held {
        fn ready(&self, _: u64, _: Duration) -> Readiness {
            Readiness::Ready
        }
        fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
            let rows = self.0.lock().unwrap().1.clone();
            for r in &rows {
                if each(r).is_break() {
                    break;
                }
            }
            Ok(())
        }
    }

    /// A lane over a [`Held`] log: `submit` hands the log its new rows and tells the lane.
    struct Lane {
        w: MirrorWriter,
        held: Arc<Held>,
    }

    impl Lane {
        fn submit(&self, rows: Vec<Arc<QsoRecord>>) {
            let rev = {
                let mut g = self.held.0.lock().unwrap();
                g.0 += 1;
                g.1 = rows;
                g.0
            };
            self.w.dirty(rev);
        }
    }

    impl std::ops::Deref for Lane {
        type Target = MirrorWriter;
        fn deref(&self) -> &MirrorWriter {
            &self.w
        }
    }

    fn lane_with_options(path: PathBuf, options: MirrorOptions) -> Lane {
        let held = Arc::new(Held::default());
        Lane {
            w: MirrorWriter::with_options(path, held.clone(), options),
            held,
        }
    }

    fn lane_with_timing(path: PathBuf, debounce: Duration, max_delay: Duration) -> Lane {
        lane_with_options(
            path,
            MirrorOptions {
                debounce,
                max_delay,
                accepted: None,
            },
        )
    }

    /// Fast timings so a test observes a real write rather than waiting a real second.
    fn writer(path: PathBuf) -> Lane {
        lane_with_timing(path, Duration::from_millis(5), Duration::from_millis(50))
    }

    /// The mirror is the log: every contact in it, readable by an ordinary ADIF parser.
    #[test]
    fn the_mirror_holds_every_contact_and_parses_as_adif() {
        let d = Dir::new("holds");
        let recs = rows(400);
        let w = writer(d.log());
        w.submit(recs.clone());
        w.flush(Duration::from_secs(10));

        let text = std::fs::read_to_string(d.log()).unwrap();
        let parsed = parse_adif(&text);
        assert_eq!(parsed.len(), 400, "every contact is in the mirror");
        // On the RECORDS, not on a re-export of them: an export comparison is blind to
        // whatever an export may legitimately leave out.
        for (a, b) in parsed.iter().zip(recs.iter()) {
            assert_eq!(a.call, b.call);
            assert_eq!(a.when_unix, b.when_unix);
            assert_eq!(a.band, b.band);
            assert_eq!(a.mode, b.mode);
        }
    }

    /// The marker is what lets anything tell a generated `log.adi` from an operator's own.
    #[test]
    fn a_mirrored_file_says_it_is_generated_and_an_ordinary_log_does_not() {
        let d = Dir::new("mark");
        let w = writer(d.log());
        w.submit(rows(3));
        w.flush(Duration::from_secs(10));
        assert!(is_generated(&d.log()), "the mirror marks what it writes");

        // The positive control's other half: an ordinary log, written the way every Nexus
        // before this one wrote it, must NOT answer yes.
        let plain = d.0.join("plain.adi");
        std::fs::write(&plain, super::super::adif_header()).unwrap();
        assert!(!is_generated(&plain), "an ordinary log is not generated");
        assert!(
            !is_generated(&d.0.join("absent.adi")),
            "a file that does not exist was not generated by anything"
        );

        // The marker counts in the HEADER only. Another logger's file, or an import, can carry
        // the same characters in a RECORD — and a file full of somebody else's contacts is
        // exactly the one that must not be mistaken for ours and overwritten.
        let in_body = d.0.join("bodymark.adi");
        std::fs::write(
            &in_body,
            format!(
                "{}<CALL:5>W1ABC<{}:1>1<EOR>\n",
                super::super::adif_header(),
                MIRROR_FIELD
            ),
        )
        .unwrap();
        assert!(
            !is_generated(&in_body),
            "a marker inside a record is not a generated header"
        );
    }

    /// ⛔ The transition hazard. Another program rewriting `log.adi` — a 1.13 instance saving its
    /// own log — must NOT be overwritten: those contacts are in no database, and replacing the
    /// file would be the last copy of them going away. The mirror leaves the file exactly as it
    /// is, says so, and stops until the store has taken the file in.
    #[test]
    fn a_write_by_something_else_is_left_alone_and_reported() {
        let d = Dir::new("foreign");
        let w = writer(d.log());
        w.submit(rows(5));
        w.flush(Duration::from_secs(10));
        assert!(
            !w.status().foreign_write,
            "our own write is not a foreign one"
        );
        assert_eq!(mirror_state(&d.log()), MirrorState::Pristine);

        // Something else replaces the file — a 1.13 instance saving its own log.
        let theirs = "Someone else's log\n<EOH>\n<CALL:5>W1ABC<EOR>\n";
        std::fs::write(d.log(), theirs).unwrap();
        assert!(!is_generated(&d.log()), "and it does not carry the marker");

        w.submit(rows(6));
        let s = w.flush(Duration::from_secs(10));
        assert!(s.foreign_write, "the refusal is reported");
        assert_eq!(
            s.foreign_stamp,
            file_stamp(&d.log()),
            "naming the file it refused"
        );
        assert_eq!(s.writes, 1, "and the refusal is not counted as a write");
        assert_eq!(
            std::fs::read_to_string(d.log()).unwrap(),
            theirs,
            "the other writer's file is exactly as it left it"
        );

        // The store takes the file in and says so: now it may be replaced.
        w.accept(s.foreign_stamp.expect("stamp"));
        w.submit(rows(6));
        let s = w.flush(Duration::from_secs(10));
        assert!(
            !s.foreign_write,
            "the refusal clears once the file is accepted"
        );
        assert_eq!(s.writes, 2);
        assert_eq!(
            parse_adif(&std::fs::read_to_string(d.log()).unwrap()).len(),
            6
        );
    }

    /// ⛔ The quiet version of the same hazard: a 1.13 instance APPENDING to the mirror. The
    /// marker is still in the header — only the length has moved — and the appended contact
    /// must not be replaced away.
    #[test]
    fn a_contact_appended_to_the_mirror_by_something_else_is_not_replaced_away() {
        let d = Dir::new("appended");
        let w = writer(d.log());
        w.submit(rows(3));
        w.flush(Duration::from_secs(10));
        assert_eq!(mirror_state(&d.log()), MirrorState::Pristine, "control");

        let mut f = std::fs::OpenOptions::new()
            .append(true)
            .open(d.log())
            .unwrap();
        use std::io::Write as _;
        f.write_all(b"<CALL:5>W9NEW<BAND:3>40m<MODE:2>CW<EOR>\n")
            .unwrap();
        drop(f);
        assert!(is_generated(&d.log()), "the marker is still there");
        assert_eq!(
            mirror_state(&d.log()),
            MirrorState::Foreign,
            "but the length it records no longer agrees"
        );

        w.submit(rows(4));
        let s = w.flush(Duration::from_secs(10));
        assert!(s.foreign_write);
        assert!(
            std::fs::read_to_string(d.log()).unwrap().contains("W9NEW"),
            "the appended contact is still in the file"
        );
    }

    /// Another program adds the contact `call` to `log.adi`, on a clock so coarse that the file's
    /// time does not move.
    fn add_theirs(log: &Path, call: &str) {
        let mut f = std::fs::OpenOptions::new().append(true).open(log).unwrap();
        let time = f.metadata().unwrap().modified().unwrap();
        writeln!(f, "<CALL:{}>{call}<BAND:3>40m<MODE:2>CW<EOR>", call.len()).unwrap();
        f.set_modified(time).unwrap();
    }

    /// A [`Held`] log that runs `during` once half of its contacts are written.
    struct Interrupted(Held, Hook);

    impl MirrorSource for Interrupted {
        fn ready(&self, _: u64, _: Duration) -> Readiness {
            Readiness::Ready
        }
        fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
            let rows = self.0 .0.lock().unwrap().1.clone();
            for (i, r) in rows.iter().enumerate() {
                if i == rows.len() / 2 {
                    (self.1)();
                }
                let _ = each(r);
            }
            Ok(())
        }
    }

    /// ⛔ A contact another program adds to `log.adi` WHILE Nexus writes the file is not written
    /// away: not while the new file is made, not in the instant before it is put in place, and one
    /// added the instant after is not taken for Nexus's own. The contact stays in the file, which
    /// is reported, and once the store has it the file is written with it.
    #[test]
    fn a_contact_added_while_the_file_is_written_is_never_written_away() {
        let mut lost = Vec::new();
        for when in ["during the write", "before the rename", "after the rename"] {
            let d = Dir::new("while-writing");
            let armed = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let hook: Hook = {
                let (armed, log) = (Arc::clone(&armed), d.log());
                Arc::new(move || {
                    if armed.swap(false, Ordering::SeqCst) {
                        add_theirs(&log, "W9NEW");
                    }
                })
            };
            let nothing: Hook = Arc::new(|| {});
            let during = if when == "during the write" {
                &hook
            } else {
                &nothing
            };
            let source = Arc::new(Interrupted(Held::default(), Arc::clone(during)));
            match when {
                "before the rename" => BEFORE_RENAME.lock().unwrap().push((d.log(), hook)),
                "after the rename" => AFTER_RENAME.lock().unwrap().push((d.log(), hook)),
                _ => {}
            }
            let w = MirrorWriter::with_timing(
                d.log(),
                source.clone(),
                Duration::from_millis(5),
                Duration::from_millis(50),
            );
            let write = |rows: Vec<Arc<QsoRecord>>| {
                source.0 .0.lock().unwrap().1 = rows;
                w.dirty(1);
                w.flush(Duration::from_secs(10))
            };
            write(rows(4));
            assert_eq!(mirror_state(&d.log()), MirrorState::Pristine, "premise");

            armed.store(true, Ordering::SeqCst);
            write(rows(5));
            assert!(!armed.load(Ordering::SeqCst), "premise, {when}: added");
            // The next contact logged here, before anything has taken the file in.
            let s = write(rows(6));
            let left = std::fs::read_to_string(d.log()).unwrap();
            if !left.contains("W9NEW") {
                lost.push(when);
                continue;
            }
            assert!(s.foreign_write, "{when}: reported: {s:?}");
            assert_eq!(s.foreign_stamp, file_stamp(&d.log()), "{when}");
            let names = std::fs::read_dir(&d.0).unwrap().flatten();
            let tmp = names.filter(|f| f.file_name().to_string_lossy().ends_with(".tmp"));
            assert_eq!(tmp.count(), 0, "{when}: a temporary file is left");

            // The store takes the file in, and the next write holds the contact.
            w.accept(s.foreign_stamp.unwrap());
            let mut all = rows(6);
            all.extend(
                parse_adif(&left)
                    .into_iter()
                    .filter(|r| r.call == "W9NEW")
                    .map(Arc::new),
            );
            let s = write(all.clone());
            assert!(!s.foreign_write, "{when}: {s:?}");
            assert_eq!(
                std::fs::read_to_string(d.log()).unwrap(),
                mirror_adif(&all),
                "{when}"
            );
        }
        BEFORE_RENAME
            .lock()
            .unwrap()
            .retain(|(p, _)| !p.to_string_lossy().contains("while-writing"));
        AFTER_RENAME.lock().unwrap().clear();
        assert!(lost.is_empty(), "a contact is lost when added: {lost:?}");
    }

    /// A program that adds to `log.adi` without pause keeps the file as it is, and holds nothing
    /// up: each change costs one try, which ends, and every contact it added is in the file.
    #[test]
    fn a_program_that_writes_without_pause_costs_one_try_a_change() {
        let d = Dir::new("no-pause");
        let w = writer(d.log());
        w.submit(rows(3));
        w.flush(Duration::from_secs(10));
        let tries = Arc::new(AtomicU64::new(0));
        let hook: Hook = {
            let (tries, log) = (Arc::clone(&tries), d.log());
            Arc::new(move || {
                let n = tries.fetch_add(1, Ordering::SeqCst);
                add_theirs(&log, &format!("W9N{n}"));
            })
        };
        BEFORE_RENAME.lock().unwrap().push((d.log(), hook));
        for n in 0..5 {
            w.submit(rows(4));
            let s = w.flush(Duration::from_secs(10));
            assert_eq!((s.writes, s.pending, s.foreign_write), (1, false, true));
            assert_eq!(tries.load(Ordering::SeqCst), n + 1, "one try");
            w.accept(s.foreign_stamp.unwrap());
        }
        BEFORE_RENAME.lock().unwrap().retain(|(p, _)| *p != d.log());
        let text = std::fs::read_to_string(d.log()).unwrap();
        assert!((0..5).all(|n| text.contains(&format!("W9N{n}"))), "{text}");
    }

    /// A first run is not a conflict when the store has taken the file in: the operator's own
    /// `log.adi`, just converted, has no marker, and the store names it as accepted.
    #[test]
    fn an_accepted_unmarked_log_is_replaced_and_an_unaccepted_one_is_not() {
        let d = Dir::new("firstrun");
        std::fs::write(d.log(), super::super::adif_header()).unwrap();
        let accepted = file_stamp(&d.log());
        let w = lane_with_options(
            d.log(),
            MirrorOptions {
                debounce: Duration::from_millis(5),
                max_delay: Duration::from_millis(50),
                accepted,
            },
        );
        w.submit(rows(4));
        w.flush(Duration::from_secs(10));
        assert!(
            !w.status().foreign_write,
            "the log the store already took in is not a foreign write"
        );
        assert_eq!(w.status().writes, 1);

        // The control: the same unmarked file, NOT accepted, is left alone.
        let d2 = Dir::new("firstrun2");
        std::fs::write(d2.log(), super::super::adif_header()).unwrap();
        let w2 = writer(d2.log());
        w2.submit(rows(4));
        let s = w2.flush(Duration::from_secs(10));
        assert!(
            s.foreign_write,
            "an unmarked log nobody took in is not replaced"
        );
        assert_eq!(s.writes, 0);
    }

    /// Two mirror lanes on one file — two Nexus windows on one data folder — accept each
    /// other's output, because a pristine mirror is anybody's to replace.
    #[test]
    fn two_mirror_lanes_accept_each_others_pictures() {
        let d = Dir::new("twolanes");
        let (a, b) = (writer(d.log()), writer(d.log()));
        a.submit(rows(3));
        a.flush(Duration::from_secs(10));
        b.submit(rows(5));
        let sb = b.flush(Duration::from_secs(10));
        assert!(!sb.foreign_write, "B replaces A's pristine picture");
        a.submit(rows(7));
        let sa = a.flush(Duration::from_secs(10));
        assert!(!sa.foreign_write, "and A replaces B's");
        assert_eq!(
            parse_adif(&std::fs::read_to_string(d.log()).unwrap()).len(),
            7
        );
    }

    /// A picture another window's lane puts in place while this one looks at the file is still
    /// a picture: the length looked at and the marker read are one file's. Taken from two, a
    /// good picture read as another program's file, and was taken in as news.
    #[test]
    fn a_picture_replaced_during_the_look_is_still_a_picture() {
        let d = Dir::new("swap");
        let (short, long) = (mirror_adif(&rows(3)), mirror_adif(&rows(9)));
        std::fs::write(d.log(), &short).unwrap();
        let done = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|s| {
            s.spawn(|| {
                let tmp = d.0.join("next.tmp");
                while !done.load(Ordering::Relaxed) {
                    for text in [&long, &short] {
                        std::fs::write(&tmp, text).unwrap();
                        std::fs::rename(&tmp, d.log()).unwrap();
                    }
                }
            });
            let looks = (0..20_000)
                .filter(|_| mirror_state(&d.log()) != MirrorState::Pristine)
                .count();
            done.store(true, Ordering::Relaxed);
            assert_eq!(looks, 0, "looks that took a picture for another's file");
        });
    }

    /// Two lanes writing AT THE SAME TIME each finish their own file: one's temporary file is
    /// never the other's. (Two windows are two processes; two lanes in one are a test's, and
    /// shared one temporary file, which left a `log.adi` neither could account for.)
    #[test]
    fn two_lanes_writing_at_once_do_not_share_a_temporary_file() {
        /// Its rows, with a wait between two of them: until the other lane has written.
        struct Waits(
            Vec<Arc<QsoRecord>>,
            Mutex<mpsc::Receiver<()>>,
            mpsc::SyncSender<()>,
        );
        impl MirrorSource for Waits {
            fn ready(&self, _: u64, _: Duration) -> Readiness {
                Readiness::Ready
            }
            fn each(
                &self,
                each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>,
            ) -> Result<(), String> {
                let _ = self.2.send(());
                let _ = self.1.lock().unwrap().recv_timeout(Duration::from_secs(10));
                for r in &self.0 {
                    let _ = each(r);
                }
                Ok(())
            }
        }
        let d = Dir::new("at-once");
        // A picture there already, so each lane expects the right length of header.
        std::fs::write(d.log(), mirror_adif(&rows(5))).unwrap();
        let ((go, wait), (begun, started)) = (mpsc::channel(), mpsc::sync_channel(1));
        let a = MirrorWriter::with_timing(
            d.log(),
            Arc::new(Waits(rows(3), Mutex::new(wait), begun)),
            Duration::from_millis(5),
            Duration::from_millis(50),
        );
        a.dirty(1);
        started
            .recv_timeout(Duration::from_secs(10))
            .expect("A is writing");
        let b = writer(d.log());
        b.submit(rows(9));
        assert_eq!(b.flush(Duration::from_secs(10)).last_error, None);
        go.send(()).unwrap();
        let sa = a.flush(Duration::from_secs(10));
        assert_eq!((sa.writes, sa.last_error), (1, None), "A's own file, whole");
        assert_eq!(mirror_state(&d.log()), MirrorState::Pristine);
        assert_eq!(
            parse_adif(&std::fs::read_to_string(d.log()).unwrap()).len(),
            3
        );
    }

    /// What the lane says its last picture held moves with the file, and only with it: a write that
    /// failed or was refused leaves `log.adi` as it was, and the word on it too. Before the first
    /// write it is what the session found, or nothing.
    #[test]
    fn what_the_last_picture_held_moves_only_when_the_file_does() {
        struct Numbered(Mutex<Result<i64, String>>);
        impl MirrorSource for Numbered {
            fn ready(&self, _: u64, _: Duration) -> Readiness {
                Readiness::Ready
            }
            fn each(&self, _: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
                unreachable!("the lane asks for the picture")
            }
            fn picture(
                &self,
                each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>,
            ) -> Result<Option<i64>, String> {
                let _ = each(&rows(1)[0]);
                self.0.lock().unwrap().clone().map(Some)
            }
        }
        let d = Dir::new("pictured");
        let source = Arc::new(Numbered(Mutex::new(Ok(7))));
        let lane = MirrorWriter::with_timing(
            d.log(),
            source.clone(),
            Duration::from_millis(5),
            Duration::from_millis(50),
        );
        let after = |rev: u64, held: Result<i64, String>| {
            *source.0.lock().unwrap() = held;
            lane.dirty(rev);
            lane.flush(Duration::from_secs(10)).pictured
        };
        assert_eq!(
            lane.status().pictured,
            None,
            "nothing found, nothing written"
        );
        lane.found_picture(3);
        assert_eq!(lane.status().pictured, Some(3), "the one it found");
        assert_eq!(after(1, Ok(7)), Some(7));
        assert_eq!(after(2, Err("the disk".into())), Some(7), "a failed write");
        assert_eq!(after(3, Ok(9)), Some(9));
        let theirs = std::fs::read_to_string(d.log()).unwrap() + "<CALL:5>W9NEW<EOR>\n";
        std::fs::write(d.log(), theirs).unwrap();
        assert_eq!(after(4, Ok(11)), Some(9), "a refused write");
    }

    /// The header records the body's length and it agrees with the file — the property every
    /// other check stands on.
    #[test]
    fn the_marker_records_the_bodys_length() {
        let recs = rows(9);
        let text = mirror_adif(&recs);
        let d = Dir::new("marker");
        std::fs::write(d.log(), &text).unwrap();
        let (eoh_end, recorded) = read_marker(&d.log()).expect("a marker");
        assert_eq!(eoh_end + recorded, text.len() as u64);
        assert_eq!(mirror_state(&d.log()), MirrorState::Pristine);
        // Absent is its own answer, and an ordinary log is foreign.
        assert_eq!(mirror_state(&d.0.join("none.adi")), MirrorState::Absent);
        std::fs::write(d.log(), super::super::adif_header()).unwrap();
        assert_eq!(mirror_state(&d.log()), MirrorState::Foreign);
    }

    /// The mirror finds a file's header end off its TAGS, never off the text `<EOH>`. Another
    /// logger's log with no header, whose first contact's note happens to read like a mirror's
    /// marker and `<EOH>`, is somebody's contacts: it must be FOREIGN (taken in before anything
    /// replaces it), never pristine (replaced), and never "generated". A substring search took
    /// the note for the end of a mirror header and the file for ours.
    #[test]
    fn an_eoh_inside_a_value_is_not_a_mirror_header() {
        let d = Dir::new("eohvalue");
        // The note's length is fixed (a six-digit value), so the length it claims can be made
        // to agree with the file's exactly — the case a substring search called pristine.
        let note = |recorded: u64| format!("<{MIRROR_FIELD}:6>{recorded:06}<EOH>");
        let first = |recorded: u64| {
            let n = note(recorded);
            format!("<CALL:5>W1ABC<NOTES:{}>{n}<EOR>\n", n.len())
        };
        // Enough contacts after it that the file is longer than the head the mirror reads, so
        // "no header within the head" means "a body".
        let mut rest = String::new();
        let mut i = 0;
        while rest.len() < 2 * HEADER_PROBE_BYTES {
            let call = format!("K{i}ABC");
            rest.push_str(&format!("<CALL:{}>{call}<EOR>\n", call.len()));
            i += 1;
        }
        let eoh_end = (first(0).find("<EOH>").unwrap() + 5) as u64;
        let total = (first(0).len() + rest.len()) as u64;
        let text = first(total - eoh_end) + &rest;
        assert_eq!(text.len() as u64, total);
        assert_eq!(parse_adif(&text)[0].call, "W1ABC", "a contact, read as one");
        std::fs::write(d.log(), &text).unwrap();
        assert_eq!(mirror_state(&d.log()), MirrorState::Foreign);
        assert!(
            !is_generated(&d.log()),
            "somebody else's log is not generated"
        );

        // A mirror whose contact's note says `<EOH>` is still the mirror's own, and so is one
        // whose header tag is written in lowercase.
        let mut recs = rows(3);
        let mut noted = (*recs[0]).clone();
        noted.notes = Some("see <EOH> above".into());
        recs[0] = Arc::new(noted);
        let text = mirror_adif(&recs);
        assert!(text.contains("see <EOH> above"));
        std::fs::write(d.log(), &text).unwrap();
        assert_eq!(mirror_state(&d.log()), MirrorState::Pristine);
        assert!(is_generated(&d.log()));
        let lower = text.replacen("\n<EOH>", "\n<eoh>", 1);
        assert_ne!(lower, text);
        std::fs::write(d.log(), &lower).unwrap();
        assert_eq!(mirror_state(&d.log()), MirrorState::Pristine);
        assert!(is_generated(&d.log()));
    }

    /// The dated backup ring survives the move from whole-file saves to the mirror: a write
    /// that makes the file SMALLER — a purge, a delete, a log that lost rows upstream — takes a
    /// snapshot of the file it replaces first.
    #[test]
    fn a_mirror_write_that_shrinks_the_file_snapshots_it_first() {
        let d = Dir::new("ring");
        let w = writer(d.log());
        w.submit(rows(30));
        w.flush(Duration::from_secs(10));
        let before = std::fs::read(d.log()).unwrap();
        w.submit(rows(2));
        w.flush(Duration::from_secs(10));
        let shrinks: Vec<_> = std::fs::read_dir(d.0.join("backups"))
            .expect("the ring exists")
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.to_string_lossy().ends_with("-shrink.adi"))
            .collect();
        assert_eq!(shrinks.len(), 1, "one shrink snapshot: {shrinks:?}");
        assert_eq!(
            std::fs::read(&shrinks[0]).unwrap(),
            before,
            "and it is the file as it was before the shrinking write"
        );
    }

    /// ★ A BIG LOG KEEPS SEVERAL DATED COPIES AGAIN — through the mirror, which is how the
    /// ring is written now. The log shrinks from 20 MiB to a few contacts (a purge): the file it
    /// replaces joins the four copies already in the ring, and the ceiling — four copies of the
    /// LARGER of the two files, never under 64 MiB — keeps four. A fixed 64 MiB kept three; a
    /// ceiling taken from the new, small file would have kept one.
    #[test]
    fn a_big_logs_ring_keeps_four_copies_through_the_mirror() {
        const LEN: u64 = 20 * 1024 * 1024;
        let d = Dir::new("bigring");
        crate::logbook::tests::ring_of_four_big_copies(&d.0, LEN);
        let w = lane_with_options(
            d.log(),
            MirrorOptions {
                debounce: Duration::from_millis(5),
                max_delay: Duration::from_millis(50),
                // The big file is the operator's own log, just taken into the store.
                accepted: file_stamp(&d.log()),
            },
        );
        w.submit(rows(3));
        let status = w.flush(Duration::from_secs(30));
        assert_eq!(status.writes, 1, "the mirror replaced the file: {status:?}");
        let kept = Logbook::snapshot_names(&d.0.join("backups"), "log");
        assert_eq!(kept.len(), 4, "four copies of the log: {kept:?}");
        assert!(
            !kept.iter().any(|n| n.contains("20260101")),
            "the oldest made room: {kept:?}"
        );
        assert!(
            kept.iter().any(|n| n.ends_with("-shrink.adi")),
            "the copy taken before the purge is kept: {kept:?}"
        );
    }

    /// A burst costs one write, not one per change — the whole point of a debounced lane.
    #[test]
    fn a_burst_of_changes_costs_one_write() {
        let d = Dir::new("debounce");
        let w = lane_with_timing(d.log(), Duration::from_millis(60), Duration::from_secs(30));
        let recs = rows(20);
        for _ in 0..25 {
            w.submit(recs.clone());
        }
        w.flush(Duration::from_secs(10));
        assert_eq!(
            w.status().writes,
            1,
            "25 changes inside the debounce window are one write"
        );
    }

    /// …but a log that never goes quiet must still reach the disk. Without the cap, continuous
    /// logging would push the write out forever and the mirror would never be current.
    #[test]
    fn a_log_that_never_goes_quiet_is_still_written_within_the_cap() {
        let d = Dir::new("cap");
        let w = lane_with_timing(
            d.log(),
            Duration::from_secs(30), // a debounce that alone would never fire
            Duration::from_millis(40),
        );
        let recs = rows(5);
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(300) {
            w.submit(recs.clone());
            std::thread::sleep(Duration::from_millis(5));
        }
        // No flush: the cap alone has to have produced a write.
        let deadline = Instant::now() + Duration::from_secs(5);
        while w.status().writes == 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            w.status().writes >= 1,
            "the cap must write even while the log keeps changing"
        );
        assert!(d.log().is_file());
    }

    /// Dropping the handle must not lose a change that was still waiting out its debounce.
    #[test]
    fn a_change_pending_at_shutdown_is_written_not_dropped() {
        let d = Dir::new("shutdown");
        {
            let w = lane_with_timing(d.log(), Duration::from_secs(30), Duration::from_secs(30));
            w.submit(rows(7));
            // Straight out of scope, with the change still inside its debounce window.
        }
        let text = std::fs::read_to_string(d.log()).expect("the pending change reached the disk");
        assert_eq!(parse_adif(&text).len(), 7);
    }

    /// A mirror that cannot be written reports it and carries on. It is a convenience over the
    /// real log, so a failing mirror must never take a session down with it.
    #[test]
    fn a_write_that_fails_is_reported_and_does_not_stop_the_lane() {
        let d = Dir::new("failwrite");
        // A directory where the file should be: the rename cannot replace it.
        std::fs::create_dir(d.log()).unwrap();
        let w = writer(d.log());
        w.submit(rows(3));
        let s = w.flush(Duration::from_secs(10));
        assert!(s.last_error.is_some(), "the failure is reported");
        assert_eq!(s.writes, 0, "and not counted as a write");

        // The lane is still alive: point it somewhere writable and it works.
        let d2 = Dir::new("failwrite2");
        let w2 = writer(d2.log());
        w2.submit(rows(3));
        w2.flush(Duration::from_secs(10));
        assert_eq!(w2.status().writes, 1);
    }

    /// The header the mirror writes must not disturb an ordinary ADIF reader: everything before
    /// `<EOH>` is header, and the marker is an `APP_` field every other logger ignores.
    #[test]
    fn the_generated_header_does_not_change_what_a_reader_sees() {
        let d = Dir::new("header");
        let w = writer(d.log());
        w.submit(rows(9));
        w.flush(Duration::from_secs(10));
        let text = std::fs::read_to_string(d.log()).unwrap();
        assert!(text.contains(MIRROR_FIELD), "the marker is there");
        assert_eq!(parse_adif(&text).len(), 9, "and the records still parse");
        assert!(
            text.contains("GENERATED"),
            "a person opening the file is told, not only a program"
        );
    }

    // ── the streamed write (SPEC-2 v3 C15) ────────────────────────────────────

    /// A [`Held`] log of `n` contacts, as a source.
    fn held(n: usize) -> (Arc<Held>, Vec<Arc<QsoRecord>>) {
        let recs = rows(n);
        let h = Arc::new(Held::default());
        h.0.lock().unwrap().1 = recs.clone();
        (h, recs)
    }

    /// ★ THE STREAMED FILE IS `mirror_adif`, BYTE FOR BYTE, WHATEVER THE LANE EXPECTED — for logs
    /// of 0 to 400 contacts, and for expectations that are right, too small by a digit or more,
    /// too large by many, and exactly at the powers of ten the header's length changes at. A
    /// wrong expectation costs a copy, and leaves no second file behind.
    #[test]
    fn the_streamed_file_is_mirror_adif_whatever_the_lane_expected() {
        let d = Dir::new("streamed");
        let mut copies = 0;
        for n in [0, 1, 9, 50, 400] {
            let (source, recs) = held(n);
            let want = mirror_adif(&recs);
            // "\n", then every record: what the header records.
            let body = 1 + recs
                .iter()
                .map(|r| super::super::adif_record_own_file(r).len() as u64)
                .sum::<u64>();
            for expect in [
                0,
                1,
                9,
                10,
                99,
                100,
                9_999,
                10_000,
                body,
                body * 10,
                1 << 50,
            ] {
                let tmp = d.0.join(format!("t{n}-{expect}.tmp"));
                let (file_len, body_len, _) = write_streamed(&tmp, &*source, expect).unwrap();
                let got = std::fs::read(&tmp).unwrap();
                assert!(got == want.as_bytes(), "{n} contacts, expecting {expect}");
                assert_eq!((file_len, body_len), (want.len() as u64, body));
                assert!(!tmp.with_extension("tmp2").exists(), "no second file left");
                copies += usize::from(
                    mirror_header(expect as usize).len() != mirror_header(body as usize).len(),
                );
            }
        }
        assert!(copies > 10, "premise: the copy path ran ({copies} times)");
    }

    /// A source that says whether it is ready — at once, without waiting — and fails its read
    /// when told to. It counts how often it is asked.
    struct Flaky {
        rows: Vec<Arc<QsoRecord>>,
        ready: Mutex<Readiness>,
        fail: bool,
        asked: std::sync::atomic::AtomicUsize,
    }

    impl MirrorSource for Flaky {
        fn ready(&self, _: u64, _: Duration) -> Readiness {
            self.asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.ready.lock().unwrap().clone()
        }
        fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
            if self.fail {
                return Err("the store could not be read".into());
            }
            for r in &self.rows {
                if each(r).is_break() {
                    break;
                }
            }
            Ok(())
        }
    }

    /// ★ A picture is written only once the source holds the change it was told about: while
    /// the store is behind, the lane writes nothing and says a change is still pending, and asks
    /// again only once a debounce has passed — never in a loop, even of a source that answers at
    /// once; once it has caught up, the next turn writes it. A source that has LOST a change for
    /// good is written as it stands — it is all the log there will be.
    #[test]
    fn a_source_that_is_behind_is_written_once_it_catches_up() {
        let d = Dir::new("behind");
        let source = Arc::new(Flaky {
            rows: rows(4),
            ready: Mutex::new(Readiness::Behind),
            fail: false,
            asked: Default::default(),
        });
        let w = MirrorWriter::with_timing(
            d.log(),
            source.clone(),
            Duration::from_millis(5),
            Duration::from_millis(20),
        );
        w.dirty(1);
        let s = w.flush(Duration::from_secs(10));
        assert_eq!(
            (s.writes, s.pending),
            (0, true),
            "behind: nothing written, still owed"
        );
        assert!(!d.log().exists());
        let before = source.asked.load(std::sync::atomic::Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(200));
        let asked = source.asked.load(std::sync::atomic::Ordering::SeqCst) - before;
        assert!(
            (1..=100).contains(&asked),
            "asked again once a debounce (5 ms) had passed, not in a loop: {asked} times in 200 ms"
        );
        *source.ready.lock().unwrap() = Readiness::Ready;
        let deadline = Instant::now() + Duration::from_secs(10);
        while w.status().writes == 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        let s = w.status();
        assert_eq!(
            (s.writes, s.pending),
            (1, false),
            "caught up: written by itself"
        );
        assert_eq!(
            std::fs::read_to_string(d.log()).unwrap(),
            mirror_adif(&source.rows)
        );

        let lost = Arc::new(Flaky {
            rows: rows(2),
            ready: Mutex::new(Readiness::Lost("the disk is full".into())),
            fail: false,
            asked: Default::default(),
        });
        let d2 = Dir::new("lost");
        let w2 = MirrorWriter::with_timing(
            d2.log(),
            lost.clone(),
            Duration::from_millis(5),
            Duration::from_millis(20),
        );
        w2.dirty(7);
        assert_eq!(
            w2.flush(Duration::from_secs(10)).writes,
            1,
            "lost: written as it stands"
        );
        assert_eq!(
            std::fs::read_to_string(d2.log()).unwrap(),
            mirror_adif(&lost.rows)
        );
    }

    /// A source that cannot be read is reported, like a disk that cannot be written, and leaves
    /// `log.adi` exactly as it was and no temporary file behind.
    #[test]
    fn a_source_that_cannot_be_read_is_reported_and_changes_nothing() {
        let d = Dir::new("unreadable");
        std::fs::write(d.log(), mirror_adif(&rows(3))).unwrap();
        let before = std::fs::read(d.log()).unwrap();
        let w = MirrorWriter::with_timing(
            d.log(),
            Arc::new(Flaky {
                rows: rows(5),
                ready: Mutex::new(Readiness::Ready),
                fail: true,
                asked: Default::default(),
            }),
            Duration::from_millis(5),
            Duration::from_millis(20),
        );
        w.dirty(1);
        let s = w.flush(Duration::from_secs(10));
        assert_eq!(s.writes, 0);
        assert!(
            s.last_error
                .as_deref()
                .is_some_and(|e| e.contains("could not be read")),
            "{s:?}"
        );
        assert_eq!(std::fs::read(d.log()).unwrap(), before, "log.adi as it was");
        let left: Vec<_> = std::fs::read_dir(&d.0)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".tmp"))
            .collect();
        assert!(left.is_empty(), "no temporary file: {left:?}");
    }

    /// A source that, once armed, holds the lane inside `ready` until the test lets it go, and
    /// says when the lane has arrived there — so a test can hand the lane a change while it is
    /// busy writing.
    struct Gate {
        rows: Vec<Arc<QsoRecord>>,
        arrived: Mutex<Option<mpsc::Sender<()>>>,
        go: Mutex<mpsc::Receiver<()>>,
    }

    impl MirrorSource for Gate {
        fn ready(&self, _: u64, _: Duration) -> Readiness {
            let armed = self.arrived.lock().unwrap().take();
            if let Some(tx) = armed {
                let _ = tx.send(());
                // Bounded, so a test that fails before it lets go still ends.
                let _ = self
                    .go
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(60));
            }
            Readiness::Ready
        }
        fn each(&self, each: &mut dyn FnMut(&QsoRecord) -> ControlFlow<()>) -> Result<(), String> {
            for r in &self.rows {
                if each(r).is_break() {
                    break;
                }
            }
            Ok(())
        }
    }

    /// ★ A change handed to the lane is owed from the moment `dirty` returns, whatever the
    /// lane's thread is doing. A quit reads the status to decide whether `log.adi` still has to
    /// be written: a change the lane had not yet taken off its channel must not read as nothing
    /// owed — neither before the lane wakes, nor in the answer to a write that was already
    /// under way when the change arrived.
    #[test]
    fn a_change_is_owed_from_the_moment_it_is_handed_over() {
        let d = Dir::new("owed-at-once");
        let (arrived, at_gate) = mpsc::channel();
        let (let_go, go) = mpsc::channel();
        let source = Arc::new(Gate {
            rows: rows(3),
            arrived: Mutex::new(None),
            go: Mutex::new(go),
        });
        let w = Arc::new(MirrorWriter::with_timing(
            d.log(),
            source.clone(),
            Duration::from_secs(30),
            Duration::from_secs(60),
        ));
        assert!(
            !w.status().pending,
            "control: nothing owed before any change"
        );

        w.dirty(1);
        assert!(
            w.status().pending,
            "owed at once, before the lane has woken"
        );

        // The quit's flush starts the write of revision 1, which stops at the source.
        *source.arrived.lock().unwrap() = Some(arrived);
        let flusher = {
            let w = Arc::clone(&w);
            std::thread::spawn(move || w.flush(Duration::from_secs(30)))
        };
        at_gate
            .recv_timeout(Duration::from_secs(30))
            .expect("the lane reaches the source");
        // A second change, handed over while the lane is busy writing the first.
        w.dirty(2);
        let_go.send(()).unwrap();
        let answer = flusher.join().unwrap();
        assert_eq!(answer.writes, 1, "the first change is written: {answer:?}");
        assert!(
            answer.pending,
            "but the second is still owed, and the flush's answer says so: {answer:?}"
        );

        let s = w.flush(Duration::from_secs(30));
        assert_eq!(
            (s.writes, s.pending),
            (2, false),
            "the next flush writes it, and then nothing is owed"
        );
    }

    /// Several changes inside one debounce are one write, and once it is done nothing is owed:
    /// every change the lane took while it waited counts as taken, or a quit after any burst of
    /// logging would read `log.adi` as owed for good.
    #[test]
    fn coalesced_changes_are_not_owed_after_the_flush() {
        let d = Dir::new("coalesce");
        let w = lane_with_timing(d.log(), Duration::from_secs(30), Duration::from_secs(60));
        w.submit(rows(2));
        w.submit(rows(3)); // taken while the lane waits: the 30 s debounce has not run out
        let s = w.flush(Duration::from_secs(30));
        assert_eq!(
            (s.writes, s.pending),
            (1, false),
            "two changes in one debounce: one write, nothing owed: {s:?}"
        );
    }
}
