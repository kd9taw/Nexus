//! The shared station log's lane on this network: one computer that may LOG, from its log open to
//! the close. Reached only through `super::channel`, after the subnet, the gate, TLS with both keys
//! pinned and the version rule, and only for a key the book lists as logging (`Book::logs`).
//!
//! ⛔ **The log and nothing else.** The connection is handed to the shared log's Home session
//! (`tempo_app::sharelog::session::serve`) over a backend whose whole reach is the log
//! (`tempo_app::sharelog::LogHome`). Nothing here touches the operations authority, a lease, the
//! command lane, a Stop road or an audio road; a message that is not the log lane's ends the session
//! (the Home session's own rule). The device it serves is the one the pinned key names, never what
//! the computer says.
//!
//! **Frames.** Remote's frames hold 8 KiB; a log message is up to a megabyte. Each goes in binary
//! pieces (`sharelog::session::pieces`), put back together on the other side and bounded there. A
//! text frame, or a piece that is not one, ends the session.
//!
//! **Liveness** (the operator's ruling of 2026-11-30): a ping every [`PING`], and a session that has
//! heard nothing for [`DROP_AFTER`] is closed, so a computer behind a pulled cable or a sleeping
//! Home is noticed and reconnects rather than sitting on a dead connection.
//!
//! **Taken away.** The session ends at the book's next revision once the key may no longer log:
//! removed at the shack, or its logging stopped.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use tempo_app::sharelog::session::{self, pieces, Frames, Joiner};
use tokio::sync::watch;
use tokio_tungstenite::tungstenite::Message;

use super::channel::Socket;
use super::Book;

/// How often each side is pinged.
pub(super) const PING: Duration = Duration::from_secs(15);
/// How long a session may hear nothing before it is closed.
pub(super) const DROP_AFTER: Duration = Duration::from_secs(45);

/// The Home session's side of the channel: whole messages in, whole messages out.
struct Bridged {
    from_computer: std::sync::mpsc::Receiver<Vec<u8>>,
    to_computer: tokio::sync::mpsc::UnboundedSender<Vec<u8>>,
}

impl Frames for Bridged {
    fn send(&mut self, message: &[u8]) -> std::io::Result<()> {
        self.to_computer
            .send(message.to_vec())
            .map_err(|_| std::io::ErrorKind::BrokenPipe.into())
    }
    fn recv(&mut self, wait: Duration) -> std::io::Result<Option<Vec<u8>>> {
        match self.from_computer.recv_timeout(wait) {
            Ok(m) => Ok(Some(m)),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
        }
    }
}

/// ★ Serve one log session for `device` (from its pinned key `pin`) on `socket` until either end
/// closes, the listener stops, the session falls silent for `drop_after` (pinged every `ping`:
/// [`PING`] and [`DROP_AFTER`] on the listener), or the key may no longer log.
#[allow(clippy::too_many_arguments)]
pub(super) async fn serve_with<S>(
    mut socket: Socket<S>,
    pin: [u8; 32],
    device: String,
    book: Arc<Book>,
    engine: crate::SharedEngine,
    mut stop: watch::Receiver<bool>,
    ping: Duration,
    drop_after: Duration,
) where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let (to_home, from_computer) = std::sync::mpsc::channel::<Vec<u8>>();
    let (to_computer, mut from_home) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();
    let ended = Arc::new(AtomicBool::new(false));
    let home_ended = ended.clone();
    let name = device.clone();
    let home = tokio::task::spawn_blocking(move || {
        let backend = tempo_app::sharelog::EngineLogHome(engine);
        let mut frames = Bridged {
            from_computer,
            to_computer,
        };
        session::serve(&mut frames, &backend, &name, &home_ended)
    });
    let mut revised = book.subscribe();
    let mut joiner = Joiner::default();
    let mut heard = Instant::now();
    let mut ticker = tokio::time::interval(ping);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            incoming = socket.next() => {
                let Some(Ok(message)) = incoming else { break };
                heard = Instant::now();
                match message {
                    Message::Binary(piece) => match joiner.take(&piece) {
                        Ok(Some(whole)) => {
                            if to_home.send(whole).is_err() {
                                break;
                            }
                        }
                        Ok(None) => {}
                        Err(_) => break,
                    },
                    Message::Ping(_) | Message::Pong(_) => {}
                    // A text frame, a close, anything else: not the log lane's.
                    _ => break,
                }
            }
            outgoing = from_home.recv() => {
                let Some(message) = outgoing else { break };
                let mut sent = true;
                for piece in pieces(&message) {
                    if socket.send(Message::Binary(piece.into())).await.is_err() {
                        sent = false;
                        break;
                    }
                }
                if !sent {
                    break;
                }
            }
            _ = ticker.tick() => {
                if heard.elapsed() >= drop_after {
                    break;
                }
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
            changed = revised.changed() => {
                // ⛔ Its logging taken away, or the computer removed: out at once.
                if changed.is_err() || book.logs(&pin).as_deref() != Some(device.as_str()) {
                    break;
                }
            }
            changed = stop.changed() => {
                if changed.is_err() || *stop.borrow() {
                    break;
                }
            }
        }
    }
    ended.store(true, Ordering::SeqCst);
    drop(to_home);
    let _ = home.await;
    let _ = tokio::time::timeout(Duration::from_secs(1), socket.close(None)).await;
}
