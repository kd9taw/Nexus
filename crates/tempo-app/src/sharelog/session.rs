//! One log session at Home: a paired computer's log lane, from its open to its close.
//!
//! The session is handed its channel after Remote's ladder has already run — the private-subnet
//! gate, TLS 1.3 with both keys pinned, the versioned hello — and after the computer's *log* role
//! has been read off the paired list. It is given the computer's name as that ladder proved it
//! (from the pinned key), never as the peer says it. It knows nothing of the road under it: the LAN
//! today, the room's tunnel later.
//!
//! # The conversation (`share_wire`)
//!
//! 1. The Client opens: its log version, its outbox's identity, the epoch its copy is of, its feed
//!    cursor. Another version is refused naming the side to update; a message that is not an open
//!    is refused as malformed; a computer that does not hold a shared log refuses as not Home. Each
//!    refusal closes the session.
//! 2. Home welcomes it: its epoch, that outbox's high-water, its feed head and row count.
//! 3. Then, until either end closes: each outbox entry the Client sends is applied and answered
//!    once on disk ([`LogHome::apply`]), in the order sent; and every change Home commits, from
//!    any source, goes out on the feed within [`FEED_POLL`] of its commit.
//!
//! ⛔ **Anything else closes the session**: a second open, a message of Remote's own (a grant
//! request, a stream signal, a command), bytes that do not read. The only thing the session can
//! reach is [`LogHome`] — see `crate::sharelog`'s header.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tempo_core::logbook::share_wire::{
    decode_to_home, encode, pack, update_side, LaneRefusal, Refused, Side, ToClient, ToHome,
    LOG_VERSION, RECORDS,
};

use super::LogHome;

/// How often an idle session looks for new feed items: the feed's latency on a quiet lane.
pub const FEED_POLL: Duration = Duration::from_millis(100);

/// How long a session waits for the Client's open.
pub const OPEN_WAIT: Duration = Duration::from_secs(10);

/// A framed channel: whole messages each way. Remote's command-link frames carry them on the LAN;
/// a test carries them in memory or over loopback.
pub trait Frames {
    /// Send one message whole.
    fn send(&mut self, message: &[u8]) -> std::io::Result<()>;
    /// The next message, waiting up to `wait`: `None` when none came in that time. An `Err` is a
    /// channel that has closed.
    fn recv(&mut self, wait: Duration) -> std::io::Result<Option<Vec<u8>>>;
}

/// How a session ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ended {
    /// Stopped from this side ([`serve`]'s `stop`).
    Stopped,
    /// The channel closed under it.
    Closed,
    /// Refused at the open, with what the Client was told.
    Refused(LaneRefusal),
    /// The Client sent something the log lane does not take.
    Breach,
    /// The store could not answer; the Client sends what it has not been answered again later.
    Store(String),
}

/// ★ Serve one log session for `computer` (as the ladder proved it) over `frames`, until `stop` or
/// the channel ends.
pub fn serve(
    frames: &mut dyn Frames,
    home: &dyn LogHome,
    computer: &str,
    stop: &AtomicBool,
) -> Ended {
    let Ok(Some(first)) = frames.recv(OPEN_WAIT) else {
        return Ended::Closed;
    };
    let (outbox, epoch, cursor, join) = match decode_to_home(&first) {
        Ok(ToHome::Open {
            outbox,
            epoch,
            cursor,
            join,
            ..
        }) => (outbox, epoch, cursor, join),
        Err(Refused::Version(theirs)) => {
            let update = update_side(Side::Home, theirs).unwrap_or(Side::Client);
            return refuse(frames, LaneRefusal::Version { update });
        }
        _ => return refuse(frames, LaneRefusal::Malformed),
    };
    let client = format!("{computer}/{outbox}");
    // A join is opened when the open says so; whether its import is then taken is Home's
    // decision, chunk by chunk ([`LogHome::apply`]).
    if join {
        if let Err(e) = home.open_join(&client) {
            return Ended::Store(e);
        }
    }
    let welcome = match home.welcome(&client) {
        Ok(Some(w)) => w,
        Ok(None) => return refuse(frames, LaneRefusal::NotHome),
        Err(e) => return Ended::Store(e),
    };
    // A copy of another log, or of this one as it stood before a store copied back over it: the
    // Client copies the log again from the start, and the feed is sent from the start.
    let mut sent = if epoch == Some(welcome.epoch) && cursor <= welcome.head {
        cursor
    } else {
        0
    };
    let hello = ToClient::Welcome {
        version: LOG_VERSION,
        epoch: welcome.epoch,
        acked: welcome.acked,
        head: welcome.head,
        rows: welcome.rows,
        restored_at: welcome.restored_at,
    };
    if send(frames, &hello).is_err() {
        return Ended::Closed;
    }
    loop {
        if stop.load(Ordering::Relaxed) {
            return Ended::Stopped;
        }
        // The feed first, so a Client's own change comes back to it in order with the rest.
        match feed_out(frames, home, &mut sent) {
            Ok(()) => {}
            Err(ended) => return ended,
        }
        let message = match frames.recv(FEED_POLL) {
            Ok(Some(m)) => m,
            Ok(None) => continue,
            Err(_) => return Ended::Closed,
        };
        match decode_to_home(&message) {
            Ok(ToHome::Op { n, contest, op }) => {
                let outcome = match home.apply(&client, n, contest, op) {
                    Ok(outcome) => outcome,
                    Err(e) => return Ended::Store(e),
                };
                if send(frames, &ToClient::Answer { n, outcome }).is_err() {
                    return Ended::Closed;
                }
            }
            // A second open, a message of Remote's, bytes that do not read.
            Ok(ToHome::Open { .. }) | Err(_) => return Ended::Breach,
        }
    }
}

/// Everything on the feed past `sent`, in messages that each fit.
fn feed_out(frames: &mut dyn Frames, home: &dyn LogHome, sent: &mut u64) -> Result<(), Ended> {
    loop {
        let items = home.feed(*sent, RECORDS).map_err(Ended::Store)?;
        let Some(last) = items.last().map(|i| i.seq) else {
            return Ok(());
        };
        for chunk in pack(items) {
            send(frames, &ToClient::Feed { items: chunk }).map_err(|_| Ended::Closed)?;
        }
        *sent = last;
    }
}

fn send(frames: &mut dyn Frames, message: &ToClient) -> std::io::Result<()> {
    let bytes = encode(message)
        .map_err(|why| std::io::Error::other(format!("a message Home cannot send: {why:?}")))?;
    frames.send(&bytes)
}

fn refuse(frames: &mut dyn Frames, reason: LaneRefusal) -> Ended {
    let _ = send(frames, &ToClient::Refused { reason });
    Ended::Refused(reason)
}

/// The largest piece one transport message carries: Remote's command-link frame
/// (`tempo_client::wire::MESSAGE_BYTES`, 8 KiB), less its one byte of header.
pub const PIECE_BYTES: usize = 8192 - 1;

/// One log-lane message cut into the pieces Remote's 8 KiB frames carry, each a binary frame:
/// a header byte, `1` while more pieces follow and `0` on the last, then up to [`PIECE_BYTES`] of the
/// message. An empty message is one piece of header alone.
pub fn pieces(message: &[u8]) -> Vec<Vec<u8>> {
    let mut out: Vec<Vec<u8>> = message
        .chunks(PIECE_BYTES)
        .map(|chunk| {
            let mut piece = Vec::with_capacity(chunk.len() + 1);
            piece.push(1);
            piece.extend_from_slice(chunk);
            piece
        })
        .collect();
    match out.last_mut() {
        Some(last) => last[0] = 0,
        None => out.push(vec![0]),
    }
    out
}

/// Puts a log-lane message back together from its pieces ([`pieces`]), refusing any that would make
/// it longer than the log lane takes (`share_wire::MESSAGE_BYTES`) or that is not one.
#[derive(Default)]
pub struct Joiner {
    held: Vec<u8>,
}

/// A piece that is not one: empty, a header byte other than `0` or `1`, or a message past the bound.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BadPiece;

impl Joiner {
    /// Take one piece: the whole message once its last piece is in, `None` while more are to come.
    pub fn take(&mut self, piece: &[u8]) -> Result<Option<Vec<u8>>, BadPiece> {
        let (&head, body) = piece.split_first().ok_or(BadPiece)?;
        if head > 1 || self.held.len() + body.len() > tempo_core::logbook::share_wire::MESSAGE_BYTES
        {
            return Err(BadPiece);
        }
        self.held.extend_from_slice(body);
        Ok((head == 0).then(|| std::mem::take(&mut self.held)))
    }
}

/// Frames over an in-process channel pair: what the tests here, and the loopback suite's
/// in-memory runs, carry a session on.
pub mod memory {
    use super::Frames;
    use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
    use std::time::Duration;

    pub struct End {
        tx: Sender<Vec<u8>>,
        rx: Receiver<Vec<u8>>,
    }

    /// Two ends joined to each other.
    pub fn pair() -> (End, End) {
        let (a_tx, b_rx) = channel();
        let (b_tx, a_rx) = channel();
        (End { tx: a_tx, rx: a_rx }, End { tx: b_tx, rx: b_rx })
    }

    impl Frames for End {
        fn send(&mut self, message: &[u8]) -> std::io::Result<()> {
            self.tx
                .send(message.to_vec())
                .map_err(|_| std::io::ErrorKind::BrokenPipe.into())
        }
        fn recv(&mut self, wait: Duration) -> std::io::Result<Option<Vec<u8>>> {
            match self.rx.recv_timeout(wait) {
                Ok(m) => Ok(Some(m)),
                Err(RecvTimeoutError::Timeout) => Ok(None),
                Err(RecvTimeoutError::Disconnected) => Err(std::io::ErrorKind::BrokenPipe.into()),
            }
        }
    }
}
