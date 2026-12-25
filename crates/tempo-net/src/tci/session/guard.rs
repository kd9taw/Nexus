//! The clock over an open over of Nexus's audio, on a thread of its own.
//!
//! The session's thread judges a server that asks for none of Nexus's audio at each of its turns
//! ([`super::Session::poll`]). A thread that is held takes no turn, and the server may be
//! transmitting its microphone meanwhile. So this thread watches the same wait by the clock alone:
//! [`CHRONO_LIMIT_MS`] after the key or the last TX_CHRONO the session answered, it writes the
//! over's stop to the socket itself.
//!
//! - It takes no lock the session holds while it works, only the [`Line`]'s. The session keeps that
//!   for a moment at a time, never across a write. The guard keeps it while it writes its stop (at most
//!   [`STOP_WRITE`] and [`STOP_AGAIN`], and only when the socket takes nothing more, so that a stop of
//!   the session's could not go out either), and while it asks [`Streams::to_send`], which waits for
//!   nothing.
//! - It can end an over and nothing else: the one text it writes is a [`Stop`].
//! - A stop put inside a message of the session's would reach the server as rubbish. While one is
//!   part way out the guard waits [`PARTWAY_GRACE`] for its end, then closes the connection: nothing
//!   gets through there, and the key is carried to the next session, which stops it first.
//! - The session learns of it at its next turn ([`Line::take_ended`]), sends its own stops and says
//!   why. When the connection went first it only says why, before the session's end.

use super::*;

/// How long a message of the session's part way out may keep the guard's stop waiting, in the guard's
/// own time ([`Patience`]).
const PARTWAY_GRACE: Duration = Duration::from_millis(1_000);

/// How long the guard's own stop may take to write.
const STOP_WRITE: Duration = Duration::from_millis(200);

/// The least it gets when that write was broken off and is made again.
const STOP_AGAIN: Duration = Duration::from_millis(50);

/// How soon the guard looks again when it had to leave an over past its time open.
const LOOK_AGAIN: Duration = Duration::from_millis(20);

/// Whether the owner still has audio of the over to give ([`Streams::to_send`]).
pub type ToSend = Arc<dyn Fn() -> bool + Send + Sync>;

/// An open over of Nexus's audio, waiting for the server's next TX_CHRONO.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Wait {
    pub(super) trx: Trx,
    /// The key, or the last TX_CHRONO.
    pub(super) since: Instant,
    /// A TX_CHRONO has come for this key.
    pub(super) asked: bool,
}

/// What the session's thread and the guard share: the socket's way out, and the over.
pub(super) struct Line {
    state: Mutex<State>,
    changed: Condvar,
}

struct State {
    /// The same socket the session writes to; `None` once the session has let go of it.
    tcp: Option<TcpStream>,
    /// The session is in a write of the socket.
    writing: bool,
    /// Its last write left a message part way out.
    partway: bool,
    wait: Option<Wait>,
    /// The guard ended the over, and the session has not taken note of it yet.
    ended: bool,
}

impl Line {
    pub(super) fn new(tcp: TcpStream) -> Arc<Line> {
        Arc::new(Line {
            state: Mutex::new(State {
                tcp: Some(tcp),
                writing: false,
                partway: false,
                wait: None,
                ended: false,
            }),
            changed: Condvar::new(),
        })
    }

    /// The session starts a write of the socket. Its timeout is set after this: the guard's own
    /// write sets the same socket's.
    pub(super) fn write_begins(&self) {
        lock(&self.state).writing = true;
    }

    /// That write is over, and took `taken` of its bytes (`None`: it failed and took none). The
    /// WebSocket layer hands the socket all it has to send each time, so a write that took all of it
    /// ended a message, one that took less left one part way, and one that took none changed nothing.
    pub(super) fn write_ended(&self, taken: Option<usize>, of: usize) {
        let mut state = lock(&self.state);
        state.writing = false;
        if let Some(taken) = taken {
            state.partway = taken < of;
        }
    }

    /// The session has let go of the socket: the guard ends, and the socket closes.
    pub(super) fn closed(&self) {
        lock(&self.state).tcp = None;
        self.changed.notify_all();
    }

    /// The open over as the session knows it now, or that there is none. Nothing is taken up while
    /// an end by the guard is still to be noted: it is that over's.
    pub(super) fn set(&self, wait: Option<Wait>) {
        let mut state = lock(&self.state);
        if state.ended || state.wait == wait {
            return;
        }
        // An over that goes on only moves its limit later, which the guard sees when it wakes.
        let first = state.wait.is_none();
        state.wait = wait;
        drop(state);
        if first {
            self.changed.notify_all();
        }
    }

    /// Whether the guard ended the over since this was last asked.
    pub(super) fn take_ended(&self) -> bool {
        std::mem::take(&mut lock(&self.state).ended)
    }

    /// Whether its lock is held: by the guard, while it writes a stop.
    #[cfg(test)]
    pub(super) fn in_use(&self) -> bool {
        self.state.try_lock().is_err()
    }

    /// The guard's thread, until [`Self::closed`].
    pub(super) fn guard(&self, to_send: &ToSend) {
        let limit = Duration::from_millis(CHRONO_LIMIT_MS);
        let mut patience = Patience::default();
        let mut state = lock(&self.state);
        while state.tcp.is_some() {
            let Some(wait) = state.wait else {
                state = self.changed.wait(state).unwrap_or_else(|e| e.into_inner());
                continue;
            };
            let waited = wait.since.elapsed();
            let look = if waited < limit {
                limit - waited
            } else if wait.asked && !to_send() {
                // All of the over has gone out: the server has nothing left to ask for.
                LOOK_AGAIN
            } else if (state.writing || state.partway) && patience.lasts(wait, Instant::now()) {
                LOOK_AGAIN
            } else {
                state.end(wait.trx);
                continue;
            };
            state = self
                .changed
                .wait_timeout(state, look)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }
}

/// How long the guard has waited for a message of the session's that is part way out, for one wait.
///
/// ⛔ IT COUNTS THE GUARD'S OWN TURNS, from the first that found the line busy, and one it was held in
/// as at most [`TURN_COUNTS_MS`]. Counted by the clock, or from the last request, a time in which all
/// of Nexus stood still used it up, and the connection was closed under the session's own stop.
#[derive(Default)]
struct Patience {
    of: Option<Wait>,
    last: Option<Instant>,
    spent: Duration,
}

impl Patience {
    /// Another turn at `now` that finds the line busy past `wait`'s limit: whether to wait on.
    fn lasts(&mut self, wait: Wait, now: Instant) -> bool {
        match self.last.replace(now) {
            Some(last) if self.of == Some(wait) => {
                let turn = now.saturating_duration_since(last);
                self.spent += turn.min(Duration::from_millis(TURN_COUNTS_MS));
            }
            _ => (self.of, self.spent) = (Some(wait), Duration::ZERO),
        }
        self.spent < PARTWAY_GRACE
    }
}

impl State {
    /// End the over: its stop, or the connection when no stop can go out.
    fn end(&mut self, trx: Trx) {
        self.wait = None;
        self.ended = true;
        let clear = !self.writing && !self.partway;
        let Some(tcp) = &mut self.tcp else {
            return;
        };
        if !clear {
            let _ = tcp.shutdown(std::net::Shutdown::Both);
            return;
        }
        let stop = frame(&Stop::Trx(trx).render());
        let started = Instant::now();
        let mut write = |time| {
            tcp.set_write_timeout(Some(time))?;
            tcp.write(&stop)
        };
        let mut written = write(STOP_WRITE);
        if matches!(&written, Err(e) if e.kind() == ErrorKind::Interrupted) {
            // Broken off with none of it taken, as Linux does when all of Nexus was stopped in it.
            let left = STOP_WRITE.saturating_sub(started.elapsed());
            written = write(left.max(STOP_AGAIN));
        }
        let sent = written.is_ok_and(|n| n == stop.len());
        if !sent {
            let _ = tcp.shutdown(std::net::Shutdown::Both);
        }
    }
}

/// `text` as one WebSocket text message from a client (RFC 6455 §5.2): masked, and short enough
/// for the one-byte length, as every stop is.
fn frame(text: &ClientText) -> Vec<u8> {
    let payload = text.as_str().as_bytes();
    debug_assert!(payload.len() < 126, "a stop is short");
    let mask = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos())
        .to_le_bytes();
    let mut frame = vec![0x81, 0x80 | payload.len() as u8];
    frame.extend(mask);
    frame.extend(payload.iter().zip(mask.iter().cycle()).map(|(b, m)| b ^ m));
    frame
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A line with an over open since `ago`, its guard running, and the server's end of the socket.
    fn guarded(ago: Duration, asked: bool, to_send: bool) -> (Arc<Line>, TcpStream) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let ours =
            TcpStream::connect(listener.local_addr().expect("its address")).expect("connected");
        let (theirs, _) = listener.accept().expect("accepted");
        let line = Line::new(ours);
        line.set(Some(Wait {
            trx: Trx::new(0).expect("trx 0"),
            since: Instant::now() - ago,
            asked,
        }));
        let guard = Arc::clone(&line);
        std::thread::spawn(move || guard.guard(&(Arc::new(move || to_send) as ToSend)));
        (line, theirs)
    }

    /// What the server has read after `wait`, and whether the connection is over.
    fn read(theirs: &mut TcpStream, wait: Duration) -> (Vec<u8>, bool) {
        theirs.set_read_timeout(Some(wait)).expect("a timeout");
        let mut buf = [0u8; 64];
        match theirs.read(&mut buf) {
            Ok(n) => (buf[..n].to_vec(), n == 0),
            Err(e) if retryable(&e) => (Vec::new(), false),
            Err(_) => (Vec::new(), true),
        }
    }

    const PAST: Duration = Duration::from_millis(CHRONO_LIMIT_MS);
    const QUIET: Duration = Duration::from_millis(300);
    const WAIT: Duration = Duration::from_secs(5);

    #[test]
    fn past_its_limit_an_over_is_sent_its_stop_once_as_a_whole_message() {
        let (line, mut theirs) = guarded(PAST, false, true);
        let (sent, over) = read(&mut theirs, WAIT);
        assert!(!over);
        let mut server = WebSocket::from_partially_read(
            theirs.try_clone().expect("a clone"),
            sent,
            tungstenite::protocol::Role::Server,
            None,
        );
        assert_eq!(
            server.read().expect("a message"),
            Message::text("trx:0,false;")
        );
        // The over as the session still has it is not taken up again until the end was noted.
        line.set(Some(Wait {
            trx: Trx::new(0).expect("trx 0"),
            since: Instant::now() - PAST,
            asked: false,
        }));
        assert_eq!(read(&mut theirs, QUIET), (Vec::new(), false), "one stop");
        assert!(line.take_ended());
        assert!(!line.take_ended(), "once");
    }

    #[test]
    fn an_over_inside_its_limit_or_with_nothing_left_to_send_is_let_be() {
        for (ago, asked, to_send, what) in [
            (Duration::ZERO, false, true, "a new over"),
            (PAST, true, false, "all of it sent"),
        ] {
            let (line, mut theirs) = guarded(ago, asked, to_send);
            assert_eq!(read(&mut theirs, QUIET), (Vec::new(), false), "{what}");
            assert!(!line.take_ended(), "{what}");
        }
        // Nothing left is no excuse before the first request: none of it was ever taken.
        let (_line, mut theirs) = guarded(PAST, false, false);
        assert!(!read(&mut theirs, WAIT).0.is_empty());
    }

    /// A stop inside another message would be rubbish to the server: the guard waits for the
    /// message's end, and closes the connection when that does not come.
    #[test]
    fn a_message_part_way_out_is_never_broken_into() {
        // Its end comes in time: the stop goes out after it. The over is set anew once the write has
        // begun, so the guard cannot look before.
        let begun = |partway: bool| {
            let (line, theirs) = guarded(Duration::ZERO, false, true);
            line.set(None);
            line.write_begins();
            if partway {
                line.write_ended(Some(3), 10);
            }
            line.set(Some(Wait {
                trx: Trx::new(0).expect("trx 0"),
                since: Instant::now() - PAST,
                asked: false,
            }));
            (line, theirs)
        };
        let (line, mut theirs) = begun(false);
        assert_eq!(
            read(&mut theirs, Duration::from_millis(100)),
            (Vec::new(), false),
            "waits for the write"
        );
        line.write_ended(Some(10), 10);
        assert!(!read(&mut theirs, WAIT).0.is_empty(), "then the stop");

        for partway in [false, true] {
            let (line, mut theirs) = begun(partway);
            assert_eq!(read(&mut theirs, WAIT), (Vec::new(), true), "closed");
            assert!(line.take_ended());
        }
    }

    /// An over `ago` past its limit on `line`, put there while the guard sleeps.
    fn past_by(line: &Line, ago: Duration) {
        line.set(Some(Wait {
            trx: Trx::new(0).expect("trx 0"),
            since: Instant::now() - PAST - ago,
            asked: true,
        }));
    }

    /// ⛔ THE GUARD'S PATIENCE STARTS WHEN IT FINDS THE LINE BUSY, however long ago the last request
    /// was: all of Nexus may have stood still since, and the message going out may be the stop.
    #[test]
    fn a_message_met_after_a_long_hold_is_let_end() {
        for held in [0, 900, 1_100, 3_000, 60_000] {
            let (line, mut theirs) = guarded(Duration::ZERO, false, true);
            line.set(None);
            line.write_begins();
            past_by(&line, Duration::from_millis(held));
            let sent = read(&mut theirs, QUIET);
            assert_eq!(sent, (Vec::new(), false), "{held} ms past the limit");
            line.write_ended(Some(10), 10);
            let (sent, over) = read(&mut theirs, WAIT);
            assert!(!sent.is_empty() && !over, "{held} ms: then the stop");
        }
    }

    /// The patience is the guard's own time: a look it was held in counts little, so a hold inside it
    /// uses none of it up, and what one wait used is not held against the next.
    #[test]
    fn a_hold_inside_the_patience_does_not_use_it_up() {
        let wait = |since| Wait {
            trx: Trx::new(0).expect("trx 0"),
            since,
            asked: true,
        };
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut patience = Patience::default();
        let first = wait(at(0));
        assert!(patience.lasts(first, at(5_000)), "its first look");
        assert!(patience.lasts(first, at(5_020)));
        assert!(patience.lasts(first, at(65_020)), "held a minute");
        // Its own turns end it: 120 ms so far, and 20 ms a look from here.
        let looks = (1..200u64)
            .take_while(|n| patience.lasts(first, at(65_020 + 20 * n)))
            .count();
        assert_eq!(looks, 43, "about a second of its own time");
        assert!(
            patience.lasts(wait(at(70_000)), at(75_000)),
            "a later wait begins anew"
        );
    }

    /// A write that failed having taken nothing changes nothing: a whole line stays whole, so the stop
    /// goes out, and a broken one stays broken, so none is put inside the message.
    #[test]
    fn a_write_that_took_nothing_leaves_the_line_as_it_was() {
        for partway in [false, true] {
            let (line, mut theirs) = guarded(Duration::ZERO, false, true);
            line.set(None);
            line.write_ended(Some(if partway { 3 } else { 10 }), 10);
            line.write_begins();
            line.write_ended(None, 10);
            past_by(&line, Duration::ZERO);
            let (sent, over) = read(&mut theirs, WAIT);
            assert_eq!((sent.is_empty(), over), (partway, partway));
        }
    }

    #[test]
    fn the_guard_ends_with_the_session_and_lets_the_socket_go() {
        let (line, mut theirs) = guarded(Duration::ZERO, false, true);
        line.closed();
        assert_eq!(read(&mut theirs, WAIT), (Vec::new(), true));
        let until = Instant::now() + WAIT;
        while Arc::strong_count(&line) > 1 {
            assert!(Instant::now() < until, "its thread goes on");
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}
