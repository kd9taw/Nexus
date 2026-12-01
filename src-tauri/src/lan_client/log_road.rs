//! This computer's road to the shared station log's Home on this network: the Client lane's one
//! road in this build (`tempo_app::sharelog::client::Road`).
//!
//! It is Remote's own: TCP to the station's last-worked address first, TLS 1.3 with this computer's
//! key for that station and the station's key pinned, then a log open (`{"type":"log",…}`), which
//! the station takes only from a key that may LOG there. From then on the connection carries the log
//! lane's messages in binary pieces (`sharelog::session::pieces`), and nothing else.
//!
//! **Liveness** (the operator's ruling of 2026-11-30), the same as the station's: a ping every 15 s,
//! and a connection that has heard nothing for 45 s is closed, so the lane reconnects instead of
//! sitting on a dead one.
use std::net::SocketAddrV4;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use tempo_app::sharelog::session::{pieces, Frames, Joiner};
use tokio_tungstenite::tungstenite::Message;

use super::road;
use crate::remote_service::lan::{tls, VERSIONS};
use crate::remote_service::vault::PairedStation;

/// How often the station is pinged.
const PING: Duration = Duration::from_secs(15);
/// How long the connection may hear nothing before it is closed, and the longest one message may
/// take to write.
const DROP_AFTER: Duration = Duration::from_secs(45);
/// The most whole messages that may wait either way: the lane's sends wait while the station is
/// behind, and the station's wait (unread) while the lane is.
const WAITING: usize = 64;

/// The road to one station: its record, and a runtime of its own for the connection's pump.
pub(crate) struct LogRoad {
    station: Arc<PairedStation>,
    runtime: Arc<tokio::runtime::Runtime>,
}

impl LogRoad {
    /// A road to `station`, with a runtime of its own. `None` when no runtime will start.
    pub(crate) fn new(station: PairedStation) -> Option<Self> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .thread_name("nexus-shared-log-road")
            .enable_all()
            .build()
            .ok()?;
        Some(Self {
            station: Arc::new(station),
            runtime: Arc::new(runtime),
        })
    }
}

/// The lane's side of the connection: whole messages each way.
struct Pumped {
    from_station: std::sync::mpsc::Receiver<Vec<u8>>,
    to_station: tokio::sync::mpsc::Sender<Vec<u8>>,
}

impl Frames for Pumped {
    fn send(&mut self, message: &[u8]) -> std::io::Result<()> {
        self.to_station
            .blocking_send(message.to_vec())
            .map_err(|_| std::io::ErrorKind::BrokenPipe.into())
    }
    fn recv(&mut self, wait: Duration) -> std::io::Result<Option<Vec<u8>>> {
        match self.from_station.recv_timeout(wait) {
            Ok(m) => Ok(Some(m)),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
        }
    }
}

impl tempo_app::sharelog::client::Road for LogRoad {
    fn connect(&mut self) -> std::io::Result<Box<dyn Frames + Send>> {
        let station = Arc::clone(&self.station);
        let opened = self.runtime.block_on(async move {
            let config = tls::client::config(&station.pkcs8, &station.station_key)
                .ok_or(std::io::ErrorKind::InvalidData)?;
            for at in station
                .addresses
                .iter()
                .filter_map(|a: &String| a.parse::<SocketAddrV4>().ok())
            {
                let Ok(road::Opened { mut socket, .. }) = road::open(at, config.clone()).await
                else {
                    continue;
                };
                let (protocol, stream, operation) = VERSIONS;
                let open = json!({"type":"log","protocol":protocol,"stream":stream,
                    "operation":operation});
                if road::say(&mut socket, open.to_string()).await.is_ok() {
                    return Ok(socket);
                }
            }
            Err(std::io::ErrorKind::NotConnected)
        });
        let mut socket = opened.map_err(std::io::Error::from)?;
        let (to_lane, from_station) = std::sync::mpsc::sync_channel::<Vec<u8>>(WAITING);
        let (to_station, mut from_lane) = tokio::sync::mpsc::channel::<Vec<u8>>(WAITING);
        self.runtime.spawn(async move {
            let mut joiner = Joiner::default();
            let mut heard = Instant::now();
            let mut ticker = tokio::time::interval(PING);
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tokio::select! {
                    incoming = socket.next() => {
                        let Some(Ok(message)) = incoming else { break };
                        heard = Instant::now();
                        match message {
                            Message::Binary(piece) => match joiner.take(&piece) {
                                Ok(Some(whole)) => {
                                    // The lane takes Home's feed at the pace its disk writes it:
                                    // while it is behind, the socket is not read, and TCP slows
                                    // the station to match. A lane gone ends the connection.
                                    let lane = to_lane.clone();
                                    let taken = tokio::task::spawn_blocking(move || lane.send(whole))
                                        .await;
                                    if !matches!(taken, Ok(Ok(()))) {
                                        break;
                                    }
                                }
                                Ok(None) => {}
                                Err(_) => break,
                            },
                            Message::Ping(_) | Message::Pong(_) => {}
                            // A refusal of the station's own, as text, or a close: the lane reads
                            // the end as a closed channel and tries again later.
                            _ => break,
                        }
                    }
                    outgoing = from_lane.recv() => {
                        let Some(message) = outgoing else { break };
                        let sent = tokio::time::timeout(DROP_AFTER, async {
                            for piece in pieces(&message) {
                                socket.send(Message::Binary(piece.into())).await?;
                            }
                            Ok::<(), tokio_tungstenite::tungstenite::Error>(())
                        })
                        .await;
                        if !matches!(sent, Ok(Ok(()))) {
                            break;
                        }
                    }
                    _ = ticker.tick() => {
                        let pinged = tokio::time::timeout(
                            DROP_AFTER,
                            socket.send(Message::Ping(Vec::new().into())),
                        )
                        .await;
                        if heard.elapsed() >= DROP_AFTER || !matches!(pinged, Ok(Ok(()))) {
                            break;
                        }
                    }
                }
            }
            let _ = tokio::time::timeout(Duration::from_secs(1), socket.close(None)).await;
        });
        Ok(Box::new(Pumped {
            from_station,
            to_station,
        }))
    }
}
