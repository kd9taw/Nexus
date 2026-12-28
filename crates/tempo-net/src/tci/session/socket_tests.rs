//! The driver over sockets no simulated program makes, each scripted here on loopback for one
//! connection: a server that trickles its bytes, one that reads what it is sent a few bytes at a
//! time, one that never answers the close or holds the connection open after its own, and a
//! close's end of the TCP connection as the server reads it. Every wait is bounded, and a driver
//! that does not keep to its bound fails its test rather than hanging the suite.

use std::net::TcpListener;
use std::thread;

use super::*;
use crate::tci::frame::{encode_block, BlockHeader, Channels, LengthMeaning, SampleFormat};

/// The longest any one expected thing may take here.
const WAIT: Duration = Duration::from_secs(5);

/// The gap between the bytes a trickling server sends once its WebSocket is open: inside one of
/// the driver's reads ([`READ_POLL`]), so a timeout on each read alone never ends that read.
const TRICKLE_GAP: Duration = Duration::from_millis(5);

/// The longest a trickling server keeps it up: well past every wait here.
const TRICKLE_FOR: Duration = Duration::from_secs(10);

/// How late a stop or a window may come here: one of the driver's reads ([`READ_POLL`]) and a
/// margin for a loaded box. A read the trickle held would last [`TRICKLE_FOR`].
const PAST_DUE: Duration = Duration::from_millis(250);

/// How far past the handshake's deadline the connect, or past the drain the close, may return: a
/// margin for a loaded box.
const PAST_THE_DEADLINE: Duration = Duration::from_millis(500);

/// How many closes the reset test makes: what it guards against is a race.
const CLOSES: usize = 4;

/// An ExpertSDR3 server's burst, ready to transmit on receiver 0.
const READY: &str = "protocol:ExpertSDR3,2.0;device:SunSDR2DX;receive_only:false;trx_count:1;\
                     tx_enable:0,true;trx:0,false;tune:0,false;start;ready;";

fn trx0() -> Trx {
    Trx::new(0).expect("trx 0")
}

fn connect(addr: SocketAddr, config: Config) -> Connection {
    Connection::connect(addr, config, Box::new(NoStreams)).expect("connected")
}

/// `f` on a thread of its own, awaited for at most `limit`: what it returned, and how long it took.
fn within<T: Send + 'static>(
    what: &str,
    limit: Duration,
    f: impl FnOnce() -> T + Send + 'static,
) -> (T, Duration) {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let started = Instant::now();
        let value = f();
        let _ = tx.send((value, started.elapsed()));
    });
    rx.recv_timeout(limit)
        .unwrap_or_else(|_| panic!("{what} was still waiting after {limit:?}"))
}

/// Wait for an event `pick` accepts; every event seen up to it, that one last.
fn expect(conn: &Connection, what: &str, pick: impl Fn(&Event) -> bool) -> Vec<Event> {
    let deadline = Instant::now() + WAIT;
    let mut seen = Vec::new();
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        assert!(!left.is_zero(), "no {what} within {WAIT:?}; saw {seen:?}");
        if let Some(event) = conn.next_event(left) {
            let hit = pick(&event);
            seen.push(event);
            if hit {
                return seen;
            }
        }
    }
}

/// The client's text messages, as a scripted server read them.
type Heard = Arc<Mutex<Vec<String>>>;

/// Wait until the server has read `text` from the client `times` times.
fn reached(heard: &Heard, text: &str, times: usize) -> bool {
    let until = Instant::now() + WAIT;
    loop {
        if lock(heard).iter().filter(|t| *t == text).count() >= times {
            return true;
        }
        if Instant::now() >= until {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
}

/// The server's side of a scripted connection, its WebSocket open.
struct Peer {
    ws: WebSocket<TcpStream>,
    heard: Heard,
}

impl Peer {
    fn send(&mut self, text: &str) -> bool {
        self.ws.send(Message::text(text)).is_ok()
    }

    /// Read what the client sends, for up to `wait`. `false` once the connection is over: the
    /// client's close frame (answered), or an error.
    fn listen(&mut self, wait: Duration) -> bool {
        let _ = self.ws.get_ref().set_read_timeout(Some(wait));
        match self.ws.read() {
            Ok(Message::Text(text)) => {
                lock(&self.heard).push(text.as_str().to_string());
                true
            }
            Ok(Message::Close(_)) => {
                let _ = self.ws.flush();
                false
            }
            Ok(_) => true,
            Err(tungstenite::Error::Io(e)) => retryable(&e),
            Err(_) => false,
        }
    }

    /// Listen until the client has sent `text`; whether it did within [`WAIT`].
    fn wait_for(&mut self, text: &str) -> bool {
        let until = Instant::now() + WAIT;
        while Instant::now() < until {
            if lock(&self.heard).iter().any(|t| t == text) {
                return true;
            }
            if !self.listen(Duration::from_millis(10)) {
                return false;
            }
        }
        false
    }

    /// The rest of the connection: one binary frame, its header at once and its payload a byte
    /// every [`TRICKLE_GAP`], never whole, the client listened to between the bytes, until it
    /// goes or [`TRICKLE_FOR`] passes.
    fn trickle(mut self) {
        // FIN + binary, unmasked as a server's frames are, a 16-bit length of 65000.
        let head = [0x82, 126, 0xFD, 0xE8];
        if self.ws.flush().is_err() || self.ws.get_mut().write_all(&head).is_err() {
            return;
        }
        let until = Instant::now() + TRICKLE_FOR;
        while Instant::now() < until && self.listen(TRICKLE_GAP) {
            if self.ws.get_mut().write_all(b"a").is_err() {
                return;
            }
        }
    }
}

/// A server on loopback for one connection: the WebSocket handshake, then `script` on a thread of
/// its own. Its address, and the client's texts as the script reads them.
fn scripted(script: impl FnOnce(Peer) + Send + 'static) -> (SocketAddr, Heard) {
    serve(
        TcpListener::bind("127.0.0.1:0").expect("a free port"),
        script,
    )
}

/// [`scripted`], on `listener`.
fn serve(listener: TcpListener, script: impl FnOnce(Peer) + Send + 'static) -> (SocketAddr, Heard) {
    let addr = listener.local_addr().expect("its address");
    let heard = Heard::default();
    let peer_heard = Arc::clone(&heard);
    thread::spawn(move || {
        let Ok((tcp, _)) = listener.accept() else {
            return;
        };
        if let Ok(ws) = tungstenite::accept(tcp) {
            script(Peer {
                ws,
                heard: peer_heard,
            });
        }
    });
    (addr, heard)
}

/// A server that answers the WebSocket handshake with its status line, then a header a byte every
/// `gap`, never ending it.
fn trickles_its_handshake(gap: Duration) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
    let addr = listener.local_addr().expect("its address");
    thread::spawn(move || {
        let Ok((mut tcp, _)) = listener.accept() else {
            return;
        };
        let mut request = [0u8; 1024];
        let _ = tcp.read(&mut request);
        if tcp
            .write_all(b"HTTP/1.1 101 Switching Protocols\r\nX-Trickle: ")
            .is_err()
        {
            return;
        }
        let until = Instant::now() + TRICKLE_FOR;
        while Instant::now() < until {
            thread::sleep(gap);
            if tcp.write_all(b"a").is_err() {
                return;
            }
        }
    });
    addr
}

/// One receive audio block for receiver 0.
fn rx_block() -> Vec<u8> {
    let header = BlockHeader {
        trx: trx0(),
        kind: BlockKind::RxAudio,
        sample_rate: 48_000,
        format: SampleFormat::Float32,
        channels: Channels::Two,
    };
    encode_block(&header, LengthMeaning::Values, &[0.0; 512]).expect("a block")
}

/// ⭐ A SERVER THAT TRICKLES ITS HANDSHAKE CANNOT HOLD THE CONNECT PAST ITS DEADLINE: its answer a
/// byte every 150 ms, each far inside a read's timeout, while the WebSocket layer reads on until
/// the answer is whole. Only a deadline over the whole handshake ends it in
/// [`HANDSHAKE_TIMEOUT`]; the daemon that starts a session waits in this connect.
#[test]
fn a_server_that_trickles_its_handshake_cannot_hold_the_connect_past_its_deadline() {
    let addr = trickles_its_handshake(Duration::from_millis(150));
    let (connected, took) = within("the connect", HANDSHAKE_TIMEOUT + WAIT, move || {
        Connection::connect(addr, Config::new(trx0()), Box::new(NoStreams)).map(drop)
    });
    assert!(
        matches!(connected, Err(ConnectError::Handshake(_))),
        "{connected:?}"
    );
    assert!(took >= HANDSHAKE_TIMEOUT, "it gave up early: {took:?}");
    assert!(
        took < HANDSHAKE_TIMEOUT + PAST_THE_DEADLINE,
        "it overran its deadline: {took:?}"
    );
}

/// ⭐ A SERVER THAT TRICKLES A FRAME CANNOT HOLD A STOP: once ready, the server sends one frame a
/// byte every [`TRICKLE_GAP`], never whole. The WebSocket layer reads on until a frame is whole,
/// so with a timeout on each read alone the driver stays in that one read, and a caller's stop
/// waits in the queue behind it. Each read ends at the driver's next look at requests and time,
/// and the frame is kept for the next.
#[test]
fn a_server_that_trickles_a_frame_cannot_hold_a_stop() {
    let (addr, heard) = scripted(|mut peer| {
        if peer.send(READY) {
            peer.trickle();
        }
    });
    let conn = Arc::new(connect(addr, Config::new(trx0())));
    assert!(
        conn.wait_until(WAIT, |s| s.phase == Phase::Ready),
        "never ready"
    );
    // Time for the driver to be inside the trickled frame: a stop asked now comes behind its read.
    thread::sleep(Duration::from_millis(100));
    let caller = Arc::clone(&conn);
    let (stopped, took) = within("the stop", WAIT, move || caller.end_ours());
    assert_eq!(stopped, StopOutcome::Sent(vec![Stop::Trx(trx0())]));
    assert!(took < PAST_DUE, "the stop waited {took:?} behind a read");
    assert!(
        reached(&heard, "trx:0,false;", 1),
        "the stop never reached the server"
    );
}

/// ⭐ A SERVER THAT TRICKLES CANNOT HOLD THE CHRONO WINDOW: a key that takes Nexus's audio, and the
/// server, rather than pull that audio, trickles a frame. The window ends the over at its time,
/// since the SDR may be transmitting its microphone, however the bytes come.
#[test]
fn a_server_that_trickles_cannot_hold_the_chrono_window() {
    let (addr, heard) = scripted(|mut peer| {
        if !peer.send(READY) || !peer.wait_for("audio_start:0;") || !peer.send("audio_start:0;") {
            return;
        }
        // Receive audio until the key; then neither an echo nor a TX_CHRONO, a trickle instead.
        while !lock(&peer.heard).iter().any(|t| t == "trx:0,true,tci;") {
            let block = peer.ws.send(Message::binary(rx_block()));
            if block.is_err() || !peer.listen(Duration::from_millis(20)) {
                return;
            }
        }
        peer.trickle();
    });
    let conn = connect(addr, Config::new(trx0()));
    assert!(
        conn.wait_until(WAIT, |s| s.phase == Phase::Ready
            && s.rx_audio_fresh
            && s.model.trx(trx0()).audio.is_true()),
        "never ready for a key that takes Nexus's audio"
    );
    let keyed = Instant::now();
    conn.key(TxStart::Audio).expect("admitted");
    expect(&conn, "halt by the chrono window", |e| {
        *e == Event::Halted(Halt::NoChrono)
    });
    let took = keyed.elapsed();
    assert!(
        took < Duration::from_millis(CHRONO_WINDOW_MS) + PAST_DUE,
        "the over was ended {took:?} after its key"
    );
    assert!(
        reached(&heard, "trx:0,false;", 1),
        "the stop never reached the server"
    );
}

/// ⭐ A SERVER THAT TRICKLES CANNOT HOLD THE UNKEY DEADLINE: a stuck transmitter that is heard from
/// after our stop, saying it still transmits, and then trickles a frame. The escalation (the stops
/// again, the alarm, the close) comes at its deadline, however the bytes come.
#[test]
fn a_server_that_trickles_cannot_hold_the_unkey_deadline() {
    let config = Config {
        unkey_deadline_ms: 600,
        ..Config::new(trx0())
    };
    let (addr, heard) = scripted(|mut peer| {
        if !peer.send(READY)
            || !peer.wait_for("trx:0,true;")
            || !peer.send("trx:0,true;")
            || !peer.wait_for("trx:0,false;")
        {
            return;
        }
        // Still on the air after our stop, and saying so, for a while; then a trickled frame.
        for _ in 0..5 {
            if !peer.send("trx:0,true;") || !peer.listen(Duration::from_millis(50)) {
                return;
            }
        }
        peer.trickle();
    });
    let conn = connect(addr, config);
    assert!(
        conn.wait_until(WAIT, |s| s.phase == Phase::Ready),
        "never ready"
    );
    conn.key(TxStart::Microphone).expect("admitted");
    expect(&conn, "the echo", |e| {
        *e == Event::KeyConfirmed(TxStart::Microphone)
    });
    let stopped = Instant::now();
    assert!(matches!(conn.end_ours(), StopOutcome::Sent(_)));
    expect(&conn, "escalation", |e| *e == Event::UnkeyUnconfirmed);
    let took = stopped.elapsed();
    assert!(
        took < Duration::from_millis(config.unkey_deadline_ms) + PAST_DUE,
        "the escalation came {took:?} after our stop"
    );
    assert!(
        reached(&heard, "trx:0,false;", 2),
        "the stop sent again never reached the server"
    );
}

/// ⭐ A SERVER THAT NEVER ANSWERS THE CLOSE COSTS THE DRAIN AND NO MORE: it streams and never
/// reads, so our close frame is never answered. The close reads what still comes for
/// [`CLOSE_DRAIN`], waiting for the answer, then lets the socket go.
#[test]
fn a_server_that_never_answers_the_close_costs_the_drain_and_no_more() {
    let (addr, _) = scripted(|mut peer| {
        let until = Instant::now() + TRICKLE_FOR;
        while Instant::now() < until && peer.send("rx_smeter:0,0,-100;") {
            thread::sleep(Duration::from_millis(1));
        }
    });
    let conn = connect(addr, Config::new(trx0()));
    // The stream under way.
    thread::sleep(Duration::from_millis(50));
    let (_, took) = within("the close", WAIT, move || conn.close());
    assert!(
        took >= CLOSE_DRAIN,
        "it let the socket go without waiting for the server's answer: {took:?}"
    );
    assert!(
        took < CLOSE_DRAIN + PAST_THE_DEADLINE,
        "the drain overran: {took:?}"
    );
}

/// A stop asked of a session that has closed is answered at once, not after the close's drain: the
/// server ends the session with its close frame, then holds the connection open and says nothing,
/// so the drain waits out its time.
#[test]
fn a_stop_after_the_session_has_closed_is_answered_at_once() {
    let (addr, _) = scripted(|mut peer| {
        let _ = peer.ws.close(None);
        let _ = peer.ws.flush();
        thread::sleep(TRICKLE_FOR);
    });
    let conn = connect(addr, Config::new(trx0()));
    expect(&conn, "the close", |e| matches!(e, Event::Closed { .. }));
    let asked = Instant::now();
    assert_eq!(conn.end_ours(), StopOutcome::NotConnected);
    let took = asked.elapsed();
    assert!(
        took < CLOSE_DRAIN / 4,
        "a stop asked of a closed session waited {took:?}"
    );
}

/// Stream to the client until its close frame, echoing its stop as the SDR programs do (after a
/// moment's work); answer the close; then read the socket to its end. `Ok` for a FIN; for a reset,
/// or anything else, what happened.
fn stream_then_read_the_end(peer: &mut Peer) -> Result<(), String> {
    let until = Instant::now() + WAIT;
    loop {
        if Instant::now() >= until {
            return Err("no close frame came".into());
        }
        let _ = peer.send("rx_smeter:0,0,-100;");
        let _ = peer
            .ws
            .get_ref()
            .set_read_timeout(Some(Duration::from_millis(1)));
        match peer.ws.read() {
            Ok(Message::Close(_)) => break,
            Ok(Message::Text(text)) if text.as_str() == "trx:0,false;" => {
                thread::sleep(Duration::from_millis(20));
                let _ = peer.send("trx:0,false;");
                thread::sleep(Duration::from_millis(10));
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if retryable(&e) => {}
            Err(e) => return Err(format!("before the close frame: {e}")),
        }
    }
    // A server's answer is written, and then the WebSocket layer says the connection is done.
    match peer.ws.flush() {
        Ok(()) | Err(tungstenite::Error::ConnectionClosed) => {}
        Err(e) => return Err(format!("the answer to the close: {e}")),
    }
    let tcp = peer.ws.get_mut();
    tcp.set_read_timeout(Some(WAIT))
        .map_err(|e| e.to_string())?;
    let mut buf = [0u8; 1024];
    loop {
        match tcp.read(&mut buf) {
            Ok(0) => return Ok(()),
            Ok(_) => {}
            Err(e) => return Err(format!("the end: {e}")),
        }
    }
}

/// ⭐ A CLOSE WHILE THE SERVER STREAMS ENDS WITH A FIN, NOT A RESET: the server streams, echoes our
/// stop, answers our close frame, and then reads its socket to the end. A socket let go with the
/// server's last messages unread ends in a reset instead, and a server that writes before it
/// reads, or whose system drops what it has not read when a reset comes, then never reads the
/// lines sent just before the close.
#[test]
fn a_close_while_the_server_streams_ends_with_a_fin_not_a_reset() {
    for close in 0..CLOSES {
        let (end_tx, end) = mpsc::channel();
        let (addr, _) = scripted(move |mut peer| {
            let _ = end_tx.send(stream_then_read_the_end(&mut peer));
        });
        let conn = connect(addr, Config::new(trx0()));
        // The stream under way.
        thread::sleep(Duration::from_millis(50));
        conn.close();
        let end = end.recv_timeout(WAIT).expect("the server saw the end");
        assert_eq!(
            end,
            Ok(()),
            "close {close}: the connection did not end with a FIN"
        );
    }
}

/// The write side: a server that reads what Nexus sends a few bytes at a time, and the control,
/// one that reads it at once through the same buffers. Linux only: they make the client's send
/// buffer small through the kernel's own sizing of it ([`SMALL_MSS`]), which other systems do
/// their own way.
#[cfg(target_os = "linux")]
mod slow_readers {
    use std::os::fd::AsRawFd;

    use super::*;
    use crate::tci::frame::MAX_CHRONO_LENGTH;

    /// The MSS a server with small buffers announces. Linux sizes the client's send buffer from
    /// it, about 25 KB here where loopback's own MSS gives it megabytes, so one answer to a
    /// TX_CHRONO (32 KiB) fills the buffers between Nexus and a server that does not read it, as
    /// a few answers do on a LAN.
    const SMALL_MSS: libc::c_int = 384;

    /// How much of what the client sends a slow server reads at a time, every [`SLOW_GAP`]: in a
    /// whole [`WRITE_TIMEOUT`], about a sixth of one answer to a TX_CHRONO, yet something every
    /// time, so a write it holds goes on a little long before a timeout on each write would end
    /// it.
    const SLOW_READ: usize = 200;

    /// The gap between a slow server's reads.
    const SLOW_GAP: Duration = Duration::from_millis(100);

    /// How many of the largest TX_CHRONOs a slow server asks for at once: more answers than the
    /// buffers between Nexus and it hold, however the kernel sizes them.
    const CHRONOS: usize = 4;

    /// How many TX_CHRONOs the control's server asks for, one every 20 ms: past [`WRITE_TIMEOUT`],
    /// so a deadline that was not each message's own would end the session inside them.
    const CONTROL_ROUNDS: usize = 150;

    /// A listener whose connections have small buffers: [`SMALL_MSS`], and the server's receive
    /// buffer the smallest the kernel allows.
    fn small_buffers() -> TcpListener {
        let socket = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None)
            .expect("a socket");
        socket
            .set_recv_buffer_size(2048)
            .expect("a small receive buffer");
        let mss = SMALL_MSS;
        // SAFETY: the option's value is a c_int that outlives the call, and its length is given.
        let set = unsafe {
            libc::setsockopt(
                socket.as_raw_fd(),
                libc::IPPROTO_TCP,
                libc::TCP_MAXSEG,
                (&mss as *const libc::c_int).cast(),
                std::mem::size_of::<libc::c_int>() as libc::socklen_t,
            )
        };
        assert_eq!(set, 0, "TCP_MAXSEG: {}", io::Error::last_os_error());
        let addr = SocketAddr::from(([127, 0, 0, 1], 0));
        socket.bind(&addr.into()).expect("a free port");
        socket.listen(1).expect("listening");
        socket.into()
    }

    /// The largest TX_CHRONO a server sends: receiver 0's 8,192 values, an answer of 32 KiB.
    fn big_chrono() -> Vec<u8> {
        Chrono {
            trx: trx0(),
            sample_rate: 48_000,
            format: SampleFormat::Float32,
            channels: Channels::Two,
            length: MAX_CHRONO_LENGTH,
        }
        .encode()
        .expect("a chrono")
    }

    /// A connection keyed for an over of Nexus's audio, as soon as the server lets it.
    fn keyed_for_audio(addr: SocketAddr) -> Connection {
        let conn = connect(addr, Config::new(trx0()));
        assert!(
            conn.wait_until(WAIT, |s| s.phase == Phase::Ready
                && s.rx_audio_fresh
                && s.model.trx(trx0()).audio.is_true()),
            "never ready for a key that takes Nexus's audio"
        );
        conn.key(TxStart::Audio).expect("admitted");
        conn
    }

    impl Peer {
        /// An over of Nexus's audio as an ExpertSDR3 server sees it, to its echo: `ready;`, the
        /// audio stream acknowledged, receive audio until the key, and the key echoed. `false`
        /// once the client has gone.
        fn audio_over(&mut self) -> bool {
            if !self.send(READY) || !self.wait_for("audio_start:0;") || !self.send("audio_start:0;")
            {
                return false;
            }
            while !lock(&self.heard).iter().any(|t| t == "trx:0,true,tci;") {
                let block = self.ws.send(Message::binary(rx_block()));
                if block.is_err() || !self.listen(Duration::from_millis(20)) {
                    return false;
                }
            }
            self.send("trx:0,true,tci;")
        }

        /// Read until the client's next binary message, an answer to a TX_CHRONO, keeping its
        /// texts on the way; whether one came within [`WAIT`].
        fn answer(&mut self) -> bool {
            let until = Instant::now() + WAIT;
            let _ = self
                .ws
                .get_ref()
                .set_read_timeout(Some(Duration::from_millis(10)));
            while Instant::now() < until {
                match self.ws.read() {
                    Ok(Message::Binary(_)) => return true,
                    Ok(Message::Text(text)) => lock(&self.heard).push(text.as_str().to_string()),
                    Ok(Message::Close(_)) => return false,
                    Ok(_) => {}
                    Err(tungstenite::Error::Io(e)) if retryable(&e) => {}
                    Err(_) => return false,
                }
            }
            false
        }

        /// The rest of the connection as a program that reads slowly: at most [`SLOW_READ`] bytes
        /// of what the client sends every [`SLOW_GAP`], with a line of its own each time, as a
        /// program streaming its meters sends, until the client goes or [`TRICKLE_FOR`] passes.
        fn read_slowly(mut self) {
            let mut buf = [0u8; SLOW_READ];
            let until = Instant::now() + TRICKLE_FOR;
            while Instant::now() < until && self.send("rx_smeter:0,0,-100;") {
                let tcp = self.ws.get_mut();
                let _ = tcp.set_read_timeout(Some(SLOW_GAP));
                match tcp.read(&mut buf) {
                    Ok(0) => return,
                    Ok(_) => {}
                    Err(e) if retryable(&e) => {}
                    Err(_) => return,
                }
                thread::sleep(SLOW_GAP);
            }
        }
    }

    /// ⭐ A SERVER THAT READS SLOWLY CANNOT HOLD A STOP: an over of Nexus's audio through small
    /// buffers; the server asks for the largest answers, more than the buffers hold, then reads
    /// [`SLOW_READ`] bytes of them every [`SLOW_GAP`]. Each write of the socket goes on a little
    /// before a timeout on it would end it, so with a timeout on each write alone one answer
    /// lasted as long as the server's slow read, and a caller's stop waited in the queue behind
    /// it. Each message has [`WRITE_TIMEOUT`] in all: the answer is cut off there, the session
    /// ends lost with the key carried, so the next one sends the stop first, and the session's
    /// thread is done within the drain after it.
    #[test]
    fn a_server_that_reads_slowly_cannot_hold_a_stop() {
        let (asked_tx, asked) = mpsc::channel();
        let (addr, _) = serve(small_buffers(), move |mut peer| {
            if !peer.audio_over() {
                return;
            }
            for _ in 0..CHRONOS {
                if peer.ws.send(Message::binary(big_chrono())).is_err() {
                    return;
                }
            }
            let _ = asked_tx.send(());
            peer.read_slowly();
        });
        let conn = Arc::new(keyed_for_audio(addr));
        asked
            .recv_timeout(WAIT)
            .expect("the server asked for its audio");
        // Time for the driver to be inside an answer: a stop asked now comes behind its write.
        thread::sleep(Duration::from_millis(300));
        let caller = Arc::clone(&conn);
        let (stopped, took) = within("the stop", WAIT, move || caller.end_ours());
        assert!(
            took < WRITE_TIMEOUT + PAST_DUE,
            "the stop waited {took:?} behind a write"
        );
        assert_eq!(
            stopped,
            StopOutcome::NotConnected,
            "the answer was not cut off"
        );
        let ours = OurKey {
            trx: trx0(),
            kind: TxStart::Audio,
        };
        let seen = expect(&conn, "the end", |e| matches!(e, Event::Closed { .. }));
        assert_eq!(
            seen.last(),
            Some(&Event::Closed {
                end: End::Lost,
                carried: Some(ours)
            }),
            "{seen:?}"
        );
        assert!(conn.ours_on_air(), "the key is carried to the next session");
        // The stop's caller let its handle go with its call: this one is the last.
        let conn = Arc::into_inner(conn).expect("the last handle");
        let (_, ending) = within("the session's end", WAIT, move || conn.close());
        assert!(
            ending < CLOSE_DRAIN + PAST_THE_DEADLINE,
            "the session's end took {ending:?}"
        );
    }

    /// The control: a server with the same small buffers that reads what it is sent at once takes
    /// an answer to every TX_CHRONO it asks for, the largest, one every 20 ms, for longer than
    /// [`WRITE_TIMEOUT`], and the stop after them goes out at once. The deadline is each message's
    /// own, so a session whose writes go out is never cut off by it.
    #[test]
    fn a_server_that_keeps_up_takes_every_answer_and_the_stop() {
        let (done_tx, done) = mpsc::channel();
        let (addr, heard) = serve(small_buffers(), move |mut peer| {
            if !peer.audio_over() {
                return;
            }
            let started = Instant::now();
            let mut answers = 0;
            for _ in 0..CONTROL_ROUNDS {
                if peer.ws.send(Message::binary(big_chrono())).is_err() || !peer.answer() {
                    break;
                }
                answers += 1;
                thread::sleep(Duration::from_millis(20));
            }
            let _ = done_tx.send((answers, started.elapsed()));
            let _ = peer.wait_for("trx:0,false;");
        });
        let conn = keyed_for_audio(addr);
        let (answers, took) = done
            .recv_timeout(WAIT * 4)
            .expect("the server's audio ran its course");
        assert_eq!(answers, CONTROL_ROUNDS, "an answer to every TX_CHRONO");
        assert!(took > WRITE_TIMEOUT, "the audio ran only {took:?}");
        let asked = Instant::now();
        assert_eq!(conn.end_ours(), StopOutcome::Sent(vec![Stop::Trx(trx0())]));
        let took = asked.elapsed();
        assert!(took < PAST_DUE, "the stop took {took:?}");
        assert!(
            reached(&heard, "trx:0,false;", 1),
            "the stop never reached the server"
        );
    }
}

/// All of Nexus standing still in the middle of something: a time that ran out meanwhile says nothing
/// about the server, and must not cost an over its stop. The driver's thread is held at one place
/// ([`Hold`]), its times running on.
mod held {
    use super::*;

    /// [`connect`], with the place to hold its driver.
    fn holdable(
        addr: SocketAddr,
        config: Config,
        streams: Box<dyn Streams>,
    ) -> (Connection, Arc<Hold>) {
        let hold = Arc::new(Hold::default());
        NEXT_HOLD.set(Some(Arc::clone(&hold)));
        let conn = Connection::connect(addr, config, streams).expect("connected");
        (conn, hold)
    }

    /// Longer than one message may take, and than the drain.
    const LONG: Duration = Duration::from_millis(2_300);

    /// A server that lets a microphone key through, echoes it and its end, and says something every
    /// 20 ms, for as long as the connection stands.
    fn echoes(mut peer: Peer) {
        if !peer.send(READY) || !peer.wait_for("trx:0,true;") || !peer.send("trx:0,true;") {
            return;
        }
        let mut stopped = false;
        while peer.send("rx_smeter:0,0,-100;") && peer.listen(Duration::from_millis(20)) {
            if !stopped && lock(&peer.heard).iter().any(|t| t == "trx:0,false;") {
                stopped = true;
                if !peer.send("trx:0,false;") {
                    return;
                }
            }
        }
    }

    /// ⛔ A MESSAGE WHOSE TIME RAN OUT BEFORE ANY OF IT WAS TRIED STILL GOES OUT: the stop itself, and
    /// a ping under an over, whose failure would take the connection from under it.
    #[test]
    fn a_message_held_past_its_time_still_goes_out() {
        let config = Config {
            keyed_silence_ms: 60_000,
            stale_ms: 60_000,
            ping_interval_ms: 60_000,
            unkey_deadline_ms: 60_000,
            ..Config::new(trx0())
        };
        for stop_held in [true, false] {
            let what = if stop_held { "the stop" } else { "a command" };
            let (addr, heard) = scripted(echoes);
            let (conn, hold) = holdable(addr, config, Box::new(NoStreams));
            assert!(conn.wait_until(WAIT, |s| s.phase == Phase::Ready));
            conn.key(TxStart::Microphone).expect("admitted");
            expect(&conn, "the echo", |e| {
                *e == Event::KeyConfirmed(TxStart::Microphone)
            });
            hold.set(Place::BeforeWrite, LONG);
            if !stop_held {
                let sent = conn.send(Command::Read(Query::RxSmeter {
                    trx: trx0(),
                    channel: Channel::A,
                }));
                assert_eq!(sent, Ok(()), "{what} held past its time");
                assert!(hold.taken(), "premise: held there");
            }
            let stopped = conn.end_ours();
            assert!(hold.taken(), "premise: held there");
            assert!(
                matches!(stopped, StopOutcome::Sent(_)),
                "{what} held past its time: {stopped:?}"
            );
            assert!(reached(&heard, "trx:0,false;", 1), "{what}: no stop came");
            expect(&conn, "the unkey's report", |e| *e == Event::Unkeyed);
        }
    }

    /// ⛔ A CLOSE HELD PAST ITS DRAIN READS ON ALL THE SAME: the socket let go at once, with what the
    /// server sent still unread, would end in a reset, which can take the stops sent just before it
    /// from a server that has not read them.
    #[test]
    fn a_close_held_past_its_drain_still_ends_with_a_fin() {
        for close in 0..CLOSES {
            let (end_tx, end) = mpsc::channel();
            let (addr, _) = scripted(move |mut peer| {
                let _ = end_tx.send(stream_then_read_the_end(&mut peer));
            });
            let (conn, hold) = holdable(addr, Config::new(trx0()), Box::new(NoStreams));
            thread::sleep(Duration::from_millis(50));
            hold.set(Place::BeforeDrain, CLOSE_DRAIN + Duration::from_millis(100));
            conn.close();
            assert!(hold.taken(), "premise: held there");
            let end = end.recv_timeout(WAIT).expect("the server saw the end");
            assert_eq!(end, Ok(()), "close {close}: no FIN");
        }
    }

    /// An ExpertSDR3 server that takes Nexus's audio, asks once and then says nothing at all but its
    /// answer to a stop.
    fn asks_once(mut peer: Peer) {
        if !peer.send(READY) || !peer.wait_for("audio_start:0;") || !peer.send("audio_start:0;") {
            return;
        }
        while !lock(&peer.heard).iter().any(|t| t == "trx:0,true,tci;") {
            let block = peer.ws.send(Message::binary(rx_block()));
            if block.is_err() || !peer.listen(Duration::from_millis(20)) {
                return;
            }
        }
        let chrono = Chrono {
            trx: trx0(),
            sample_rate: 48_000,
            format: SampleFormat::Float32,
            channels: Channels::Two,
            length: 2_048,
        };
        let _ = peer.send("trx:0,true,tci;")
            && peer
                .ws
                .send(Message::binary(chrono.encode().expect("a chrono")))
                .is_ok()
            && peer.wait_for("trx:0,false;")
            && peer.send("trx:0,false;");
        while peer.listen(Duration::from_millis(50)) {}
    }

    /// The server's answer to the guard's stop is not the server ending the over itself: the driver
    /// was in a read all the while, and that answer is what the read brings.
    #[test]
    fn the_answer_to_the_guards_stop_is_not_blamed_on_the_server() {
        let (addr, _) = scripted(asks_once);
        let (conn, hold) = holdable(addr, Config::new(trx0()), Box::new(NoStreams));
        let up = |s: &Snapshot| s.rx_audio_fresh && s.model.trx(trx0()).audio.is_true();
        assert!(conn.wait_until(WAIT, up), "never ready");
        conn.key(TxStart::Audio).expect("admitted");
        assert!(conn.wait_until(WAIT, |s| s.timing.first_chrono_ms.is_some()));
        hold.set(
            Place::BeforeRead,
            Duration::from_millis(CHRONO_LIMIT_MS + 700),
        );
        let seen = expect(&conn, "the end", |e| *e == Event::Unkeyed);
        let halts: Vec<_> = seen
            .iter()
            .filter(|e| matches!(e, Event::Halted(_)))
            .collect();
        assert_eq!(halts, [&Event::Halted(Halt::StoppedAsking)]);
    }

    /// ⛔ THE GUARD'S CLOCK RUNS FROM BEFORE THE KEY IS WRITTEN: the driver is held right after that
    /// write, before anything of the over is known elsewhere, and the stop still comes in time.
    #[test]
    fn a_driver_held_right_after_its_key_is_unkeyed_in_time() {
        let (addr, heard) = scripted(asks_once);
        let (conn, hold) = holdable(addr, Config::new(trx0()), Box::new(NoStreams));
        let up = |s: &Snapshot| s.rx_audio_fresh && s.model.trx(trx0()).audio.is_true();
        assert!(conn.wait_until(WAIT, up), "never ready");
        hold.set(Place::After("trx:0,true"), Duration::from_secs(4));
        let asked = Instant::now();
        thread::scope(|on| {
            on.spawn(|| conn.key(TxStart::Audio));
            assert!(reached(&heard, "trx:0,false;", 1), "never unkeyed");
            let took = asked.elapsed();
            assert!(
                took < Duration::from_millis(CHRONO_LIMIT_MS + 900),
                "unkeyed {took:?} after the key"
            );
        });
    }

    /// ⛔ THE GUARD CLOSING A STUCK CONNECTION SAYS WHY FIRST: the driver is stuck in a write past the
    /// guard's patience, so no stop can go out and the connection is closed. The reason the over ended
    /// comes before the session's end, once, and the key is carried.
    #[test]
    fn an_over_ended_by_closing_a_stuck_connection_says_why_before_the_end() {
        let config = Config {
            ping_interval_ms: 300,
            ..Config::new(trx0())
        };
        let (addr, _) = scripted(asks_once);
        let (conn, hold) = holdable(addr, config, Box::new(NoStreams));
        let up = |s: &Snapshot| s.rx_audio_fresh && s.model.trx(trx0()).audio.is_true();
        assert!(conn.wait_until(WAIT, up), "never ready");
        conn.key(TxStart::Audio).expect("admitted");
        assert!(conn.wait_until(WAIT, |s| s.timing.first_chrono_ms.is_some()));
        // Inside the write as the guard sees it, for longer than its limit and its patience.
        hold.set(
            Place::InWrite,
            Duration::from_millis(CHRONO_LIMIT_MS + 1_700),
        );
        let seen = expect(&conn, "the end", |e| matches!(e, Event::Closed { .. }));
        let ours = OurKey {
            trx: trx0(),
            kind: TxStart::Audio,
        };
        let ends: Vec<_> = seen
            .into_iter()
            .filter(|e| matches!(e, Event::Halted(_) | Event::Closed { .. }))
            .collect();
        assert_eq!(
            ends,
            [
                Event::Halted(Halt::StoppedAsking),
                Event::Closed {
                    end: End::Lost,
                    carried: Some(ours)
                }
            ]
        );
    }

    /// ⛔ AN OVER THE SESSION HAS ENDED ITSELF IS NOT SAID TO HAVE ENDED FOR WANT OF REQUESTS: a session
    /// closing for silence ends as it always did, also when the guard's stop goes out after its own.
    #[test]
    fn a_silent_connection_is_not_blamed_on_the_guards_stop() {
        let config = Config {
            stale_ms: 800,
            ..Config::new(trx0())
        };
        let (addr, heard) = scripted(asks_once);
        let (conn, hold) = holdable(addr, config, Box::new(NoStreams));
        let up = |s: &Snapshot| s.rx_audio_fresh && s.model.trx(trx0()).audio.is_true();
        assert!(conn.wait_until(WAIT, up), "never ready");
        conn.key(TxStart::Audio).expect("admitted");
        assert!(conn.wait_until(WAIT, |s| s.timing.first_chrono_ms.is_some()));
        // In a read until the connection counts as silent, then right after the close's first stop until
        // the guard's has gone out as well.
        hold.set(Place::BeforeRead, Duration::from_millis(900));
        let from = Instant::now();
        while !hold.taken() {
            assert!(from.elapsed() < WAIT, "never held");
            thread::sleep(Duration::from_millis(1));
        }
        hold.set(
            Place::After("trx:0,false"),
            Duration::from_millis(CHRONO_LIMIT_MS + 500),
        );
        assert!(reached(&heard, "trx:0,false;", 2), "no stop of the guard's");
        assert!(
            conn.snapshot().phase != Phase::Closed,
            "premise: the session is held"
        );
        let seen = expect(&conn, "the end", |e| matches!(e, Event::Closed { .. }));
        assert!(
            !seen.iter().any(|e| matches!(e, Event::Halted(_))),
            "{seen:?}"
        );
    }

    /// The control: a connection the server drops part way through an over ends as lost, and nothing
    /// is said to have ended the over.
    #[test]
    fn a_connection_the_server_drops_is_only_lost() {
        let (addr, _) = scripted(|mut peer| {
            let _ = peer.send(READY)
                && peer.wait_for("trx:0,true;")
                && peer.send("trx:0,true;")
                && peer.listen(Duration::from_millis(50));
        });
        let conn = connect(addr, Config::new(trx0()));
        assert!(conn.wait_until(WAIT, |s| s.phase == Phase::Ready));
        conn.key(TxStart::Microphone).expect("admitted");
        let seen = expect(&conn, "the end", |e| matches!(e, Event::Closed { .. }));
        assert!(
            !seen.iter().any(|e| matches!(e, Event::Halted(_))),
            "{seen:?}"
        );
    }

    /// A write the system broke off having taken nothing, as Linux does to one that waits while all of
    /// Nexus is stopped and let go on, is made again. Linux only: a signal breaks it off here.
    #[cfg(target_os = "linux")]
    mod broken_off {
        use std::os::unix::thread::JoinHandleExt;

        use super::super::super::guard::{ToSend, Wait};
        use super::*;

        /// Both ends of a connection whose way out is full, and how much is in it.
        fn full() -> (TcpStream, TcpStream, usize) {
            let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
            let addr = listener.local_addr().expect("its address");
            let mut ours = TcpStream::connect(addr).expect("connected");
            let (theirs, _) = listener.accept().expect("accepted");
            ours.set_nonblocking(true).expect("not blocking");
            // Large pieces, then byte by byte: the last packet has room for a short message still. Full
            // once it stays so for a while: the system may enlarge its buffers yet.
            let (mut filled, mut piece, mut refused) = (0, 65_536, 0);
            while refused < 10 {
                match ours.write(&vec![0; piece]) {
                    Ok(n) => (filled, refused) = (filled + n, 0),
                    Err(_) => {
                        (piece, refused) = (1, refused + 1);
                        thread::sleep(Duration::from_millis(10));
                    }
                }
            }
            ours.set_nonblocking(false).expect("blocking");
            (ours, theirs, filled)
        }

        /// Break off what `thread` waits in.
        fn break_off<T>(thread: &thread::JoinHandle<T>) {
            extern "C" fn nothing(_: libc::c_int) {}
            // SAFETY: the action is whole (zeroed, then its handler set) and its handler does
            // nothing; the thread is not joined yet, so its id is a live one.
            unsafe {
                let mut action: libc::sigaction = std::mem::zeroed();
                action.sa_sigaction = nothing as extern "C" fn(libc::c_int) as libc::sighandler_t;
                assert_eq!(
                    libc::sigaction(libc::SIGUSR2, &action, std::ptr::null_mut()),
                    0
                );
                assert_eq!(
                    libc::pthread_kill(thread.as_pthread_t() as libc::pthread_t, libc::SIGUSR2),
                    0
                );
            }
        }

        /// How much came in all by the time `of` bytes had, or nothing more did.
        fn drained(theirs: &mut TcpStream, of: usize) -> usize {
            theirs.set_read_timeout(Some(WAIT)).expect("a timeout");
            let (mut buf, mut came) = (vec![0; 65_536], 0);
            while came < of {
                match theirs.read(&mut buf) {
                    Ok(n) if n > 0 => came += n,
                    _ => break,
                }
            }
            came
        }

        #[test]
        fn the_guards_stop_is_written_again() {
            let (ours, mut theirs, filled) = full();
            let line = Line::new(ours);
            let guard = Arc::clone(&line);
            let guard = thread::spawn(move || guard.guard(&(Arc::new(|| true) as ToSend)));
            line.set(Some(Wait {
                trx: trx0(),
                since: Instant::now() - Duration::from_millis(CHRONO_LIMIT_MS),
                asked: true,
            }));
            thread::sleep(Duration::from_millis(60));
            assert!(line.in_use(), "premise: the guard waits in its write");
            break_off(&guard);
            // The stop's text, its header and its mask.
            let stop = "trx:0,false;".len() + 6;
            assert_eq!(drained(&mut theirs, filled + stop), filled + stop);
            line.closed();
            guard.join().expect("the guard ends");
        }

        #[test]
        fn a_message_of_the_sessions_is_written_again() {
            let (ours, mut theirs, filled) = full();
            let mut socket = Socket {
                line: Line::new(ours.try_clone().expect("a clone")),
                tcp: ours,
                deadline: Instant::now() + WRITE_TIMEOUT,
                asked: None,
                arrived: false,
                trap: None,
                hold: None,
            };
            let writer =
                thread::spawn(move || (socket.write(b"stop").map_err(|e| e.kind()), socket));
            thread::sleep(Duration::from_millis(60));
            assert!(!writer.is_finished(), "premise: it waits");
            break_off(&writer);
            assert_eq!(drained(&mut theirs, filled + 4), filled + 4);
            assert_eq!(writer.join().expect("the writer ends").0, Ok(4));
        }

        /// A server that takes some of a message and no more gets no extra time: a stop behind it would
        /// wait that much longer.
        #[test]
        fn a_message_that_waited_its_time_out_gets_no_more() {
            let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
            let addr = listener.local_addr().expect("its address");
            let ours = TcpStream::connect(addr).expect("connected");
            let _theirs = listener.accept().expect("accepted");
            let started = Instant::now();
            let mut socket = Socket {
                line: Line::new(ours.try_clone().expect("a clone")),
                tcp: ours,
                deadline: started + Duration::from_millis(150),
                asked: Some(started),
                arrived: false,
                trap: None,
                hold: None,
            };
            let message = vec![0; 32 << 20];
            let taken = socket.write(&message).expect("some of it");
            assert!(taken < message.len(), "premise: more than it takes");
            let more = socket.write(&message[taken..]).map_err(|e| e.kind());
            assert_eq!(more, Err(ErrorKind::TimedOut), "not tried again");
        }

        /// The same when its time ran out while it was stopped; one that waited its time out is not
        /// tried again.
        #[test]
        fn a_message_broken_off_past_its_time_is_written_once_more() {
            for broken in [true, false] {
                let (ours, theirs, _) = full();
                let started = Instant::now();
                let mut socket = Socket {
                    line: Line::new(ours.try_clone().expect("a clone")),
                    tcp: ours,
                    deadline: started + Duration::from_millis(150),
                    asked: Some(started),
                    arrived: false,
                    trap: None,
                    hold: None,
                };
                // Waiting for longer than its time, until it is broken off: as stopped meanwhile.
                let writer = thread::spawn(move || {
                    if broken {
                        let long = Some(Duration::from_secs(3));
                        socket.tcp.set_write_timeout(long).expect("a timeout");
                        let stopped = socket.tcp.write(b"stop").map_err(|e| e.kind());
                        assert_eq!(stopped, Err(ErrorKind::Interrupted), "premise");
                    }
                    let begun = Instant::now();
                    let written = socket.write(b"stop").map_err(|e| e.kind());
                    (written, begun.elapsed())
                });
                thread::sleep(Duration::from_millis(250));
                if broken {
                    break_off(&writer);
                }
                let (written, took) = writer.join().expect("the writer ends");
                assert_eq!(written, Err(ErrorKind::WouldBlock), "nobody reads");
                let time = if broken {
                    LATE_WRITE
                } else {
                    Duration::from_millis(150)
                };
                assert!(
                    took >= time.mul_f64(0.9) && took < time + PAST_DUE,
                    "{took:?}"
                );
                drop(theirs);
            }
        }
    }

    /// A server that echoes a key at once and reports its end `late` after the stop.
    fn confirms_late(late: Duration) -> impl FnOnce(Peer) + Send + 'static {
        move |mut peer| {
            if !peer.send(READY) {
                return;
            }
            let (mut read, mut due) = (0, None);
            while peer.send("rx_smeter:0,0,-100;") && peer.listen(Duration::from_millis(10)) {
                let new = lock(&peer.heard).split_off(read);
                read += new.len();
                lock(&peer.heard).extend(new.iter().cloned());
                for text in new {
                    match text.as_str() {
                        "trx:0,true;" | "tune:0,true;" => {
                            peer.send(&text);
                        }
                        "trx:0,false;" | "tune:0,false;" => {
                            due.get_or_insert(Instant::now() + late);
                        }
                        _ => {}
                    }
                }
                if due.is_some_and(|at| Instant::now() >= at) {
                    due = None;
                    peer.send("tune:0,false;trx:0,false;");
                }
            }
        }
    }

    /// ⛔ EVERY CLOSE WHILE KEYED STOPS THE OVER, and says so once: the guard sends no second stop while
    /// the session waits for a report that takes its time. With the session's thread held the guard's
    /// stop goes out in its place, and the session's own follows.
    #[test]
    fn a_close_while_keyed_sends_its_stop_and_one_is_enough() {
        #[derive(Clone, Copy, Debug, PartialEq)]
        enum Thread {
            Free,
            /// In a read as the close is asked for.
            Held,
            /// The same, and the stop was asked for before the close. (Nothing else can be under way: a
            /// close needs the connection to itself, so every key asked for has been answered.)
            HeldAndAsked,
        }
        use Thread::*;
        for (kind, stop) in [
            (TxStart::Microphone, "trx:0,false;"),
            (TxStart::Tune, "tune:0,false;"),
        ] {
            for thread in [Free, Held, HeldAndAsked] {
                let what = format!("{kind:?} {thread:?}");
                let (addr, heard) = scripted(confirms_late(Duration::from_millis(600)));
                let (conn, hold) = holdable(addr, Config::new(trx0()), Box::new(NoStreams));
                assert!(conn.wait_until(WAIT, |s| s.phase == Phase::Ready), "{what}");
                let long = Duration::from_millis(1_500);
                conn.key(kind).expect("admitted");
                if thread != Free {
                    hold.set(Place::BeforeRead, long);
                    while !hold.taken() {
                        thread::yield_now();
                    }
                }
                let asked = Instant::now();
                if thread == HeldAndAsked {
                    conn.end_ours();
                }
                let closing = thread::spawn(move || conn.close());
                assert!(reached(&heard, stop, 1), "{what}: no stop");
                let took = asked.elapsed();
                assert!(
                    thread == HeldAndAsked || took < Duration::from_millis(850),
                    "{what}: the stop waited {took:?}"
                );
                closing.join().expect("closed");
                let heard = lock(&heard);
                let key = heard.iter().rposition(|t| t.ends_with("0,true;"));
                let after = &heard[key.expect("keyed")..];
                let stops = after.iter().filter(|t| *t == stop).count();
                assert!(stops >= 1, "{what}: {after:?}");
                assert!(thread != Free || stops == 1, "{what}: {after:?}");
            }
        }
    }
}

/// ⛔ A PROGRAM THAT CANNOT READ NEXUS'S STOP WHILE NEXUS DOES NOT READ IT: it sends and reads on one
/// thread, so with what it sends unread it is stuck in its own send. Nexus's session thread is held
/// here in the middle of an over; the stop must reach the program all the same.
mod unread {
    use super::*;

    /// How a program goes on once it is keyed.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Program {
        /// Sends all it can, waiting in the send, and reads in between.
        Blocks,
        /// Sends little, so it always gets back to reading.
        Reads,
        /// Soon after its key, reads nothing more and sends nothing.
        Hangs,
        /// Reads, and never reports that it unkeyed.
        Mute,
    }

    /// What holds Nexus's session thread: each receive block for so long, or a flag for good.
    struct Held {
        flag: Arc<AtomicBool>,
        each_block: Duration,
    }

    impl Streams for Held {
        fn receive(&mut self, _: &Block<'_>) {
            while self.flag.load(Ordering::SeqCst) {
                thread::sleep(Duration::from_millis(2));
            }
            thread::sleep(self.each_block);
        }
    }

    /// What the program did, by the clock.
    #[derive(Default)]
    struct Seen {
        keyed: Option<Instant>,
        unkeyed: Option<Instant>,
        gone: bool,
        keys: usize,
        stops: usize,
    }

    /// A program that keys and unkeys as it reads, answering each, on every connection made to it, and
    /// stays keyed when its client goes.
    fn program(how: Program) -> (SocketAddr, Arc<Mutex<Seen>>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let addr = listener.local_addr().expect("its address");
        let seen = Arc::new(Mutex::new(Seen::default()));
        let told = Arc::clone(&seen);
        thread::spawn(move || {
            while let Ok((tcp, _)) = listener.accept() {
                let small = socket2::SockRef::from(&tcp);
                small
                    .set_send_buffer_size(32 * 1024)
                    .expect("a small buffer");
                let Ok(ws) = tungstenite::accept(tcp) else {
                    return;
                };
                one_client(ws, how, &told);
                lock(&told).gone = true;
            }
        });
        (addr, seen)
    }

    fn one_client(mut ws: WebSocket<TcpStream>, how: Program, seen: &Mutex<Seen>) {
        if ws.send(Message::text(READY)).is_err() {
            return;
        }
        let gap = Some(Duration::from_millis(1));
        ws.get_ref().set_read_timeout(gap).expect("a timeout");
        loop {
            let mut over = lock(seen).keyed.is_some() && lock(seen).unkeyed.is_none();
            match ws.read() {
                Ok(Message::Text(text)) => {
                    let echo = match text.as_str() {
                        "audio_start:0;" => "audio_start:0;",
                        on @ ("trx:0,true,tci;" | "trx:0,true;" | "tune:0,true;") => {
                            let mut seen = lock(seen);
                            (seen.keyed, seen.unkeyed) = (Some(Instant::now()), None);
                            seen.keys += 1;
                            over = true;
                            on
                        }
                        off @ ("trx:0,false;" | "tune:0,false;") => {
                            let mut seen = lock(seen);
                            seen.stops += 1;
                            seen.unkeyed.get_or_insert_with(Instant::now);
                            if how == Program::Mute {
                                continue;
                            }
                            off
                        }
                        _ => continue,
                    };
                    if ws.send(Message::text(echo)).is_err() {
                        return;
                    }
                }
                Ok(Message::Close(_)) => return,
                Ok(_) => {}
                Err(tungstenite::Error::Io(e)) if retryable(&e) => {}
                Err(_) => return,
            }
            // Late enough that Nexus's thread is held in a block of it.
            let stuck = over
                && lock(seen)
                    .keyed
                    .is_some_and(|at| at.elapsed() > Duration::from_millis(300));
            let blocks = match how {
                Program::Blocks if over => 40,
                Program::Hangs if stuck => {
                    thread::sleep(Duration::from_secs(8));
                    return;
                }
                _ => 1,
            };
            for _ in 0..blocks {
                if ws.send(Message::binary(rx_block())).is_err() {
                    return;
                }
            }
            thread::sleep(Duration::from_millis(20));
        }
    }

    /// Nexus keyed by `kind`, its session thread held from then on until the flag is let go.
    fn keyed_and_held(
        how: Program,
        kind: TxStart,
    ) -> (
        Arc<Connection>,
        Arc<Mutex<Seen>>,
        Arc<AtomicBool>,
        SocketAddr,
    ) {
        let (addr, seen) = program(how);
        let flag = Arc::new(AtomicBool::new(false));
        let streams = Held {
            flag: Arc::clone(&flag),
            each_block: Duration::ZERO,
        };
        let conn =
            Connection::connect(addr, Config::new(trx0()), Box::new(streams)).expect("connected");
        assert!(conn.wait_until(WAIT, |s| s.rx_audio_fresh
            && s.model.trx(trx0()).audio.is_true()));
        conn.key(kind).expect("admitted");
        let until = Instant::now() + WAIT;
        while lock(&seen).keyed.is_none() {
            assert!(Instant::now() < until, "never keyed");
            thread::sleep(Duration::from_millis(1));
        }
        flag.store(true, Ordering::SeqCst);
        (Arc::new(conn), seen, flag, addr)
    }

    /// How long after `from` the program unkeyed, waiting up to `limit`.
    fn off_after(seen: &Mutex<Seen>, from: Instant, limit: Duration) -> Option<Duration> {
        while from.elapsed() < limit {
            let unkeyed = lock(seen).unkeyed;
            if let Some(at) = unkeyed {
                return Some(at.saturating_duration_since(from));
            }
            thread::sleep(Duration::from_millis(2));
        }
        None
    }

    /// Lets the session's thread go when dropped, so that a failure is reported.
    struct LetGo(Arc<AtomicBool>);

    impl Drop for LetGo {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }

    const LIMIT: Duration = Duration::from_secs(6);
    /// A margin for a loaded box.
    const LATE: Duration = Duration::from_millis(600);
    const QUIET: Duration = Duration::from_millis(300);

    /// By the guard's clock alone: nobody asks for a stop.
    #[test]
    fn the_guards_stop_is_read_by_a_program_stuck_in_its_send() {
        for how in [Program::Reads, Program::Blocks] {
            let (conn, seen, flag, _) = keyed_and_held(how, TxStart::Audio);
            let go = LetGo(flag);
            let from = lock(&seen).keyed.expect("keyed");
            let took = off_after(&seen, from, LIMIT);
            println!("TABLE guard {how:?}: off after {took:?}");
            let limit = Duration::from_millis(CHRONO_LIMIT_MS) + LATE;
            assert!(took.is_some_and(|t| t < limit), "{how:?}: {took:?}");
            // Let go in time, the connection is whole and nothing it sent is lost.
            drop(go);
            let events = expect(&conn, "the unkey's report", |e| *e == Event::Unkeyed);
            assert!(events.iter().any(|e| matches!(e, Event::Halted(_))));
            assert_eq!(
                conn.read(|s| (s.phase, s.frames.refused)),
                (Phase::Ready, 0)
            );
            assert!(!lock(&seen).gone, "{how:?}: the connection was lost");
        }
    }

    /// Stop TX, letting go of PTT, the tune hold and the watchdogs all come as this one request.
    #[test]
    fn a_stop_asked_for_does_not_wait_for_the_held_thread() {
        for how in [Program::Reads, Program::Blocks] {
            for kind in [TxStart::Audio, TxStart::Microphone, TxStart::Tune] {
                let (conn, seen, flag, _) = keyed_and_held(how, kind);
                let go = LetGo(flag);
                // Long enough for a program that blocks to be stuck, short of the guard's own limit.
                thread::sleep(Duration::from_millis(700));
                let asked = Instant::now();
                let caller = Arc::clone(&conn);
                let caller = thread::spawn(move || caller.end_ours());
                let took = off_after(&seen, asked, LIMIT);
                println!("TABLE stop {how:?} {kind:?}: off after {took:?}");
                assert!(
                    took.is_some_and(|t| t < Duration::from_millis(250) + LATE),
                    "{how:?} {kind:?}: {took:?}"
                );
                drop(go);
                assert!(matches!(caller.join(), Ok(StopOutcome::Sent(_))));
                expect(&conn, "the unkey's report", |e| *e == Event::Unkeyed);
                assert!(
                    !lock(&seen).gone,
                    "{how:?} {kind:?}: the connection was lost"
                );
            }
        }
    }

    /// ⛔ NEVER A STOP WITHOUT AN ANSWER AND WITHOUT A WORD: the program reports no unkey. The operator is
    /// told as soon as Nexus's thread goes on, and the next session stops the key first and never keys.
    #[test]
    fn a_stop_the_program_never_confirms_is_told_when_the_thread_goes_on() {
        for how in [Program::Mute, Program::Hangs] {
            let (conn, seen, flag, addr) = keyed_and_held(how, TxStart::Audio);
            let go = LetGo(flag);
            let owed = OurKey {
                trx: trx0(),
                kind: TxStart::Audio,
            };
            thread::sleep(Duration::from_millis(700));
            let asker = Arc::clone(&conn);
            let asker = thread::spawn(move || asker.end_ours());
            thread::sleep(Duration::from_millis(1_800));
            drop(go);
            // One that says nothing at all is a dead link, which takes longer to call.
            let limit = match how {
                Program::Hangs => STALE_MS,
                _ => UNKEY_DEADLINE_MS,
            };
            assert!(
                conn.wait_until(Duration::from_millis(limit) + 2 * LATE, |s| s.phase
                    == Phase::Closed),
                "{how:?}: never told"
            );
            let ends: Vec<_> = std::iter::from_fn(|| conn.next_event(QUIET)).collect();
            assert!(
                matches!(ends.last(), Some(Event::Closed { carried: Some(k), .. }) if *k == owed),
                "{how:?}: {ends:?}"
            );
            if how == Program::Mute {
                assert!(ends.contains(&Event::UnkeyUnconfirmed), "{ends:?}");
            }
            assert!(asker.join().is_ok() && conn.ours_on_air());
            if how == Program::Mute {
                let config = Config {
                    carried: Some(owed),
                    ..Config::new(trx0())
                };
                let stops = lock(&seen).stops;
                let next = connect(addr, config);
                assert!(next.wait_until(WAIT, |s| s.phase == Phase::Ready));
                let until = Instant::now() + WAIT;
                while lock(&seen).stops == stops {
                    assert!(Instant::now() < until, "the next session sent no stop");
                    thread::sleep(Duration::from_millis(1));
                }
                thread::sleep(QUIET);
                assert_eq!(lock(&seen).keys, 1, "keyed again");
            }
        }
    }

    /// A hold of four seconds costs no connection and raises no alarm when the program read the stop.
    #[test]
    fn a_long_hold_keeps_a_connection_whose_program_read_the_stop() {
        let (conn, seen, flag, _) = keyed_and_held(Program::Blocks, TxStart::Microphone);
        let go = LetGo(flag);
        // The thread is held before the stop is asked for.
        thread::sleep(QUIET);
        let asker = Arc::clone(&conn);
        let asker = thread::spawn(move || asker.end_ours());
        thread::sleep(Duration::from_secs(4));
        assert!(lock(&seen).unkeyed.is_some(), "still on the air");
        drop(go);
        assert!(matches!(asker.join(), Ok(StopOutcome::Sent(_))));
        let seen_by_us = expect(&conn, "the unkey's report", |e| *e == Event::Unkeyed);
        assert!(!seen_by_us.contains(&Event::UnkeyUnconfirmed));
        thread::sleep(Duration::from_millis(300));
        assert_eq!(
            conn.read(|s| (s.phase, s.frames.refused)),
            (Phase::Ready, 0)
        );
        assert!(!lock(&seen).gone, "the connection was lost");
    }

    /// Our own reading slow, not held: every receive block takes longer than a turn may.
    #[test]
    fn a_slow_session_thread_does_not_keep_the_stop_from_a_program_stuck_in_its_send() {
        let (addr, seen) = program(Program::Blocks);
        let streams = Held {
            flag: Arc::default(),
            each_block: Duration::from_millis(320),
        };
        let config = Config::new(trx0());
        let conn = Connection::connect(addr, config, Box::new(streams)).expect("connected");
        assert!(conn.wait_until(WAIT, |s| s.rx_audio_fresh
            && s.model.trx(trx0()).audio.is_true()));
        conn.key(TxStart::Audio).expect("admitted");
        let until = Instant::now() + WAIT;
        while lock(&seen).keyed.is_none() {
            assert!(Instant::now() < until, "never keyed");
            thread::sleep(Duration::from_millis(1));
        }
        let from = lock(&seen).keyed.expect("keyed");
        let took = off_after(&seen, from, LIMIT);
        println!("TABLE slow: off after {took:?}");
        let limit = Duration::from_millis(CHRONO_LIMIT_MS + 320) + LATE;
        assert!(took.is_some_and(|t| t < limit), "{took:?}");
    }
}
