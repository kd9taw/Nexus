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
//! - ⛔ A STOP COUNTS ONLY ONCE THE PROGRAM HAS READ IT. A program that sends and reads on one thread is
//!   stuck in its send while nothing reads what it sends, and a stop written to it lies unread. So
//!   while a stop is due or out and the session's thread takes no turn ([`TURN_LATE`]), the guard reads
//!   for it ([`State::relieve`]). What it reads is kept, and the session is given it first, in order,
//!   when it goes on: nothing is lost, and the connection stays whole.
//! - ⛔ A STOP SOMEBODY ASKED FOR WAITS FOR THE SESSION'S THREAD NO LONGER THAN [`STOP_TAKEN`]
//!   ([`Line::owe`]): then the guard writes it.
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

/// How long a stop somebody asked for waits for the session's thread before the guard writes it: well
/// past the one read ([`READ_POLL`]) it waits for otherwise.
const STOP_TAKEN: Duration = Duration::from_millis(250);

/// A turn of the session's thread this long ago, with a stop due or out: the guard reads for it.
const TURN_LATE: Duration = Duration::from_millis(250);

/// The most the guard keeps for the session: many seconds of what any program sends. Past it the guard
/// reads no more until the session has taken what there is.
const KEPT_MAX: usize = 32 << 20;

/// How long the guard reads at one look, so that it keeps the line for a moment only, and no stop waits
/// for a server that sends without a pause.
const RELIEF_TIME: Duration = Duration::from_millis(20);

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
    /// The key of ours that may be on the air, as the session last said or is about to write.
    key: Option<OurKey>,
    /// A stop of the session's has gone out for it.
    stopped: bool,
    owed: Option<Owed>,
    /// When the session's last turn was.
    turned: Instant,
    /// The session is in a read of the socket.
    reading: bool,
    /// What the guard read for the session, and it has not been given yet.
    kept: VecDeque<u8>,
    /// The server's end is closed or broken: the session will read so itself.
    dry: bool,
}

/// A stop somebody asked for that the session has not written yet.
struct Owed {
    since: Instant,
    stops: Vec<Stop>,
    /// The guard has written it.
    sent: bool,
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
                key: None,
                stopped: false,
                owed: None,
                turned: Instant::now(),
                reading: false,
                kept: VecDeque::new(),
                dry: false,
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

    /// The session starts a read of the socket: what the guard read for it comes first, and is all this
    /// read gives (`Some`).
    pub(super) fn read_begins(&self, buf: &mut [u8]) -> Option<usize> {
        let mut state = lock(&self.state);
        state.reading = state.kept.is_empty();
        if state.reading {
            return None;
        }
        let read = state.kept.read(buf).ok();
        if state.kept.is_empty() {
            // Not kept for the rest of the connection: it can have grown to many megabytes.
            state.kept = VecDeque::new();
        }
        read
    }

    pub(super) fn read_ended(&self) {
        lock(&self.state).reading = false;
    }

    /// The session is about to write a key.
    pub(super) fn keying(&self, key: OurKey, wait: Option<Wait>) {
        {
            let mut state = lock(&self.state);
            state.key = Some(key);
            state.stopped = false;
            // A stop asked for before this key and still to come from the session is owed for it too.
            if let Some(owed) = state.owed.as_mut().filter(|o| o.sent) {
                (owed.since, owed.sent) = (Instant::now(), false);
            }
        }
        self.set(wait);
    }

    /// The session's thread ends a turn: the key of ours that may be on the air, whether a stop has gone
    /// out for it, and the open over as in [`Self::set`].
    pub(super) fn turn(&self, key: Option<OurKey>, stopped: bool, wait: Option<Wait>) {
        {
            let mut state = lock(&self.state);
            state.turned = Instant::now();
            (state.key, state.stopped) = (key, stopped);
            if state.pressing() {
                self.changed.notify_all();
            }
        }
        self.set(wait);
    }

    /// Somebody asked for a stop: these, or every stop of ours. The session writes it at its next turn
    /// ([`Self::paid`]), or the guard does after [`STOP_TAKEN`].
    pub(super) fn owe(&self, stops: Option<Stop>, trx: Trx) {
        let mut state = lock(&self.state);
        if state.owed.is_some() {
            return;
        }
        let stops = match (stops, state.key) {
            (Some(stop), _) => vec![stop],
            (None, Some(k)) if k.kind == TxStart::Tune => vec![Stop::Tune(k.trx), Stop::Trx(k.trx)],
            (None, k) => vec![Stop::Trx(k.map_or(trx, |k| k.trx))],
        };
        state.owed = Some(Owed {
            since: Instant::now(),
            stops,
            sent: false,
        });
        self.changed.notify_all();
    }

    /// The session has written the stop that was asked for.
    pub(super) fn paid(&self) {
        let mut state = lock(&self.state);
        state.owed = None;
        state.stopped = true;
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
        let mut state = lock(&self.state);
        let ended = std::mem::take(&mut state.ended);
        // The guard's stop is out for the key, whatever the session does next.
        state.stopped |= ended;
        ended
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
            let mut look = None;
            // The over the server asks nothing of.
            if let Some(wait) = state.wait {
                let waited = wait.since.elapsed();
                look = if waited < limit {
                    Some(limit - waited)
                } else if wait.asked && !to_send() {
                    // All of the over has gone out: the server has nothing left to ask for.
                    Some(LOOK_AGAIN)
                } else {
                    state.relieve();
                    if state.busy() && patience.lasts(wait, Instant::now()) {
                        Some(LOOK_AGAIN)
                    } else {
                        state.end(wait.trx);
                        continue;
                    }
                };
            }
            // The stop somebody asked for.
            if let Some(waited) = state
                .owed
                .as_ref()
                .filter(|o| !o.sent)
                .map(|o| o.since.elapsed())
            {
                if waited < STOP_TAKEN {
                    let left = STOP_TAKEN - waited;
                    look = Some(look.map_or(left, |l: Duration| l.min(left)));
                } else {
                    if !state.busy() {
                        state.pay();
                    }
                    look = Some(LOOK_AGAIN);
                }
            }
            // The stop the server has not been seen to take, and the thread that would see it.
            if state.pressing() {
                state.relieve();
                look = Some(look.map_or(LOOK_AGAIN, |l| l.min(LOOK_AGAIN)));
            }
            state = match look {
                None => self.changed.wait(state).unwrap_or_else(|e| e.into_inner()),
                Some(look) => {
                    self.changed
                        .wait_timeout(state, look)
                        .unwrap_or_else(|e| e.into_inner())
                        .0
                }
            };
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
    /// A message of the session's is on its way out, or part way.
    fn busy(&self) -> bool {
        self.writing || self.partway
    }

    /// A key of ours may be up with a stop out for it, or one due that has not gone.
    fn pressing(&self) -> bool {
        let owed = self
            .owed
            .as_ref()
            .is_some_and(|o| o.sent || o.since.elapsed() >= STOP_TAKEN);
        self.key.is_some() && (self.stopped || self.ended || owed)
    }

    /// Read for a session whose thread takes no turn, and keep it: a server stuck in its own send goes
    /// on, and reads what Nexus sent it.
    fn relieve(&mut self) {
        if self.reading || self.dry || self.turned.elapsed() < TURN_LATE {
            return;
        }
        let Some(tcp) = &mut self.tcp else {
            return;
        };
        let _ = tcp.set_read_timeout(Some(Duration::from_millis(1)));
        let mut buf = vec![0; 1 << 16];
        let until = Instant::now() + RELIEF_TIME;
        while Instant::now() < until && self.kept.len() < KEPT_MAX {
            match tcp.read(&mut buf) {
                Ok(0) => {
                    self.dry = true;
                    break;
                }
                Ok(n) => self.kept.extend(&buf[..n]),
                Err(e) => {
                    self.dry = !retryable(&e);
                    break;
                }
            }
        }
    }

    /// End the over: its stop, or the connection when no stop can go out.
    fn end(&mut self, trx: Trx) {
        self.wait = None;
        self.ended = true;
        let sent = !self.busy() && self.write(&[Stop::Trx(trx)]).is_ok_and(|all| all);
        if let Some(tcp) = self.tcp.as_ref().filter(|_| !sent) {
            let _ = tcp.shutdown(std::net::Shutdown::Both);
        }
    }

    /// Write the stop that is owed. One the socket takes nothing of is tried again at the next look.
    fn pay(&mut self) {
        let Some(owed) = self.owed.as_mut() else {
            return;
        };
        let stops = std::mem::take(&mut owed.stops);
        let written = self.write(&stops);
        if let Some(owed) = self.owed.as_mut() {
            owed.stops = stops;
            owed.sent = matches!(written, Ok(true));
        }
        if let (Ok(false), Some(tcp)) = (written, &self.tcp) {
            // Part of it went: nothing more can be said on this connection.
            let _ = tcp.shutdown(std::net::Shutdown::Both);
        }
    }

    /// Write `stops` in one piece: whether all of it went, or that none did.
    fn write(&mut self, stops: &[Stop]) -> io::Result<bool> {
        let Some(tcp) = &mut self.tcp else {
            return Err(ErrorKind::NotConnected.into());
        };
        let text: Vec<u8> = stops.iter().flat_map(|s| frame(&s.render())).collect();
        let started = Instant::now();
        let mut write = |time| {
            tcp.set_write_timeout(Some(time))?;
            tcp.write(&text)
        };
        let mut written = write(STOP_WRITE);
        if matches!(&written, Err(e) if e.kind() == ErrorKind::Interrupted) {
            // Broken off with none of it taken, as Linux does when all of Nexus was stopped in it.
            let left = STOP_WRITE.saturating_sub(started.elapsed());
            written = write(left.max(STOP_AGAIN));
        }
        written.map(|n| n == text.len())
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

    /// ⛔ NOTHING THE GUARD READS FOR THE SESSION IS LOST: a server that sends more than the socket holds
    /// gets it all out while the session's thread takes no turn, and the session is then given every byte
    /// in order, what the guard read first and what came after.
    #[test]
    fn what_the_guard_reads_is_given_to_the_session_whole_and_in_order() {
        const SENT: usize = 12 << 20;
        let (line, mut theirs) = guarded(Duration::ZERO, false, true);
        let mut ours = {
            let state = lock(&line.state);
            let tcp = state.tcp.as_ref().expect("open");
            tcp.try_clone().expect("a clone")
        };
        let key = OurKey {
            trx: Trx::new(0).expect("trx 0"),
            kind: TxStart::Microphone,
        };
        line.turn(Some(key), true, None);
        let byte = |at: usize| (at % 251) as u8;
        let sent = std::thread::spawn(move || {
            let all: Vec<u8> = (0..SENT).map(byte).collect();
            theirs.write_all(&all).expect("all of it");
            theirs.write_all(b"after").expect("the rest");
            theirs
        });
        let until = Instant::now() + Duration::from_millis(2_500);
        while !sent.is_finished() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(sent.is_finished(), "the server is stuck in its send");
        let mut got: Vec<u8> = Vec::new();
        let mut buf = vec![0; 40_000];
        ours.set_read_timeout(Some(WAIT)).expect("a timeout");
        let mut kept = 0;
        while got.len() < SENT + 5 {
            let n = match line.read_begins(&mut buf) {
                Some(n) => {
                    kept += n;
                    n
                }
                None => {
                    let n = ours.read(&mut buf).expect("more");
                    line.read_ended();
                    n
                }
            };
            got.extend(&buf[..n]);
        }
        assert!(kept > 0, "premise: the guard read some of it");
        let (first, rest) = got.split_at(SENT);
        assert!(first.iter().enumerate().all(|(at, b)| *b == byte(at)));
        assert_eq!(rest, b"after");
    }

    /// ⛔ READING FOR THE SESSION KEEPS NO STOP WAITING: a server that never pauses in what it sends gets
    /// the over's stop as soon as one that is silent.
    #[test]
    fn a_server_that_sends_without_a_pause_gets_the_stop_in_time() {
        let (line, mut theirs) = guarded(Duration::ZERO, false, true);
        line.set(None);
        let sending = Arc::new(AtomicBool::new(true));
        // Two that take no rest, so that a pause of one is none of the server's.
        for _ in 0..2 {
            let mut server = theirs.try_clone().expect("a clone");
            let goes_on = Arc::clone(&sending);
            std::thread::spawn(move || {
                while goes_on.load(Ordering::SeqCst) && server.write_all(&[0; 512]).is_ok() {
                    let next = Instant::now() + Duration::from_micros(150);
                    while Instant::now() < next {
                        std::hint::spin_loop();
                    }
                }
            });
        }
        // The session's thread is late already when the over comes to its limit.
        std::thread::sleep(TURN_LATE);
        past_by(&line, Duration::ZERO);
        let due = Instant::now();
        let (sent, _) = read(&mut theirs, WAIT);
        let took = due.elapsed();
        sending.store(false, Ordering::SeqCst);
        assert!(!sent.is_empty() && took < QUIET, "after {took:?}");
    }

    /// ⛔ WHAT THE GUARD KEEPS HAS AN END, and reaching it loses nothing and closes nothing: a server that
    /// sends without end has read its stop long before, then waits in its send until the session goes on,
    /// and the session is given every byte in order. What was kept is let go once it was given.
    #[test]
    fn past_the_most_it_keeps_the_guard_reads_no_more_and_nothing_is_lost() {
        const SENT: usize = KEPT_MAX + (24 << 20);
        let (line, mut theirs) = guarded(Duration::ZERO, false, true);
        let mut ours = {
            let state = lock(&line.state);
            let tcp = state.tcp.as_ref().expect("open");
            tcp.try_clone().expect("a clone")
        };
        let trx = Trx::new(0).expect("trx 0");
        let kind = TxStart::Microphone;
        line.turn(Some(OurKey { trx, kind }), false, None);
        line.owe(None, trx);
        let (sent, over) = read(&mut theirs, WAIT);
        assert!(!sent.is_empty() && !over, "the stop first");
        let byte = |at: usize| (at % 251) as u8;
        let mut server = theirs.try_clone().expect("a clone");
        let sending = std::thread::spawn(move || {
            let all: Vec<u8> = (0..SENT).map(byte).collect();
            server.write_all(&all).expect("all of it");
        });
        let kept = || lock(&line.state).kept.len();
        let until = Instant::now() + WAIT;
        while kept() < KEPT_MAX {
            assert!(Instant::now() < until, "kept only {}", kept());
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(QUIET);
        assert!(kept() <= KEPT_MAX + (1 << 16), "kept {}", kept());
        assert!(!sending.is_finished(), "premise: more to send than is kept");
        assert_eq!(
            read(&mut theirs, QUIET),
            (Vec::new(), false),
            "open, one stop"
        );
        let (mut at, mut buf) = (0, vec![0; 1 << 16]);
        ours.set_read_timeout(Some(WAIT)).expect("a timeout");
        while at < SENT {
            let n = line.read_begins(&mut buf).unwrap_or_else(|| {
                let n = ours.read(&mut buf).expect("more");
                line.read_ended();
                n
            });
            assert!(buf[..n].iter().zip(at..).all(|(b, at)| *b == byte(at)));
            at += n;
        }
        assert!(sending.join().is_ok());
        assert_eq!(lock(&line.state).kept.capacity(), 0, "let go");
    }

    /// ⛔ A STOP ASKED FOR BEHIND A KEY THAT HAS NOT GONE OUT YET IS OWED FOR THAT KEY TOO: the guard sent
    /// it while the session's thread was held, the thread then wrote the key, and was held again before it
    /// came to the stop.
    #[test]
    fn a_key_written_after_the_guards_stop_gets_a_stop_of_its_own() {
        let (line, mut theirs) = guarded(Duration::ZERO, false, true);
        line.set(None);
        let trx = Trx::new(0).expect("trx 0");
        line.owe(None, trx);
        assert!(!read(&mut theirs, WAIT).0.is_empty(), "the first");
        let kind = TxStart::Microphone;
        line.keying(OurKey { trx, kind }, None);
        assert!(!read(&mut theirs, WAIT).0.is_empty(), "the key's own");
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
