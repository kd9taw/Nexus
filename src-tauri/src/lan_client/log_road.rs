//! This computer's road to the shared station log's Home on this network: the Client lane's one
//! road in this build (`tempo_app::sharelog::client::Road`).
//!
//! It is Remote's own: TCP to the station's last-worked address first, TLS 1.3 with this computer's
//! key for that station and the station's key pinned, then a log open (`{"type":"log",…}`), which
//! the station takes only from a key that may LOG there. From then on the connection carries the log
//! lane's messages in binary pieces (`sharelog::session::pieces`), and nothing else.
//!
//! **Home moved** (Field Day: another network, another lease). When no remembered address opens,
//! the road looks by name (`tempo_stream::lan::dnssd`), the way Remote's own link does, and tries
//! only an advert whose key tag starts the fingerprint of the key PINNED at pairing
//! (`road::found_for`). A found address is a hint and never an identity: the TLS handshake there
//! still proves the pinned key, so another station at an old address, or behind a forged advert,
//! is refused like any other. The address that welcomed it goes first, here and in the store.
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
/// How long a pump whose write the station did not take still reads what the station said before
/// it went ([`last_word`]).
const LAST_WORD: Duration = Duration::from_secs(1);

/// A look by name on this computer's networks (`tempo_stream::lan::dnssd::find`, or a test's own).
pub(crate) type Find = Arc<
    dyn Fn(
            Duration,
        )
            -> Result<Vec<tempo_stream::lan::dnssd::Found>, tempo_stream::lan::dnssd::Unavailable>
        + Send
        + Sync,
>;
/// Told the address the station welcomed this computer at, to remember it first (`Stations::worked`).
pub(crate) type Worked = Arc<dyn Fn(SocketAddrV4) + Send + Sync>;

/// The road to one station: its record, and a runtime of its own for the connection's pump.
pub(crate) struct LogRoad {
    station: Arc<PairedStation>,
    /// The address that last welcomed this computer, when it is not the record's first: tried
    /// before the remembered ones.
    last: std::sync::Mutex<Option<SocketAddrV4>>,
    runtime: Arc<tokio::runtime::Runtime>,
    find: Find,
    worked: Worked,
}

/// How long a look by name listens (the same as Remote's).
const FIND_FOR: Duration = Duration::from_secs(3);

impl LogRoad {
    /// A road to `station`, with a runtime of its own. `None` when no runtime will start.
    pub(crate) fn new(station: PairedStation, find: Find, worked: Worked) -> Option<Self> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .thread_name("nexus-shared-log-road")
            .enable_all()
            .build()
            .ok()?;
        Some(Self {
            station: Arc::new(station),
            last: std::sync::Mutex::new(None),
            runtime: Arc::new(runtime),
            find,
            worked,
        })
    }
}

/// The station's refusal of a log open (`{"type":"refused","reason":…}`) as the lane's own
/// refusal message: "notLogging", or the side to update for a version the other side does not
/// speak. Anything else is not one of the lane's, and the road just ends.
fn lane_refusal(text: &str) -> Option<Vec<u8>> {
    use tempo_core::logbook::share_wire::{encode, LaneRefusal, Side, ToClient};
    let said: serde_json::Value = serde_json::from_str(text).ok()?;
    if said["type"] != "refused" {
        return None;
    }
    let reason = match said["reason"].as_str()? {
        "notLogging" => LaneRefusal::NotLogging,
        "updateStation" => LaneRefusal::Version { update: Side::Home },
        "updateComputer" => LaneRefusal::Version {
            update: Side::Client,
        },
        _ => return None,
    };
    encode(&ToClient::Refused { reason }).ok()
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
        let last = self.last.lock().ok().and_then(|last| *last);
        let find = Arc::clone(&self.find);
        let opened = self.runtime.block_on(async move {
            let config = tls::client::config(&station.pkcs8, &station.station_key)
                .ok_or(std::io::ErrorKind::InvalidData)?;
            let open = |at: SocketAddrV4| {
                let config = config.clone();
                async move {
                    let road::Opened { mut socket, .. } = road::open(at, config).await.ok()?;
                    let (protocol, stream, operation) = VERSIONS;
                    let open = json!({"type":"log","protocol":protocol,"stream":stream,
                        "operation":operation});
                    road::say(&mut socket, open.to_string()).await.ok()?;
                    Some(socket)
                }
            };
            let remembered = road::order(&station, last);
            for &at in &remembered {
                if let Some(socket) = open(at).await {
                    return Ok((socket, at));
                }
            }
            // None answered as the station: where a look by name finds the pinned key's advert.
            let found = tokio::task::spawn_blocking(move || find(FIND_FOR))
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
            for at in road::found_for(&station, &remembered, found) {
                if let Some(socket) = open(at).await {
                    return Ok((socket, at));
                }
            }
            Err(std::io::ErrorKind::NotConnected)
        });
        let (socket, at) = opened.map_err(std::io::Error::from)?;
        // Welcomed somewhere other than the address tried first: that one goes first from now on.
        if road::order(&self.station, last).first() != Some(&at) {
            if let Ok(mut last) = self.last.lock() {
                *last = Some(at);
            }
            (self.worked)(at);
        }
        let (to_lane, from_station) = std::sync::mpsc::sync_channel::<Vec<u8>>(WAITING);
        let (to_station, from_lane) = tokio::sync::mpsc::channel::<Vec<u8>>(WAITING);
        self.runtime.spawn(pump(socket, to_lane, from_lane));
        Ok(Box::new(Pumped {
            from_station,
            to_station,
        }))
    }
}

/// The connection's pump, until it ends: the station's messages to the lane, the lane's to the
/// station, and the pings.
async fn pump<S>(
    mut socket: tokio_tungstenite::WebSocketStream<S>,
    to_lane: std::sync::mpsc::SyncSender<Vec<u8>>,
    mut from_lane: tokio::sync::mpsc::Receiver<Vec<u8>>,
) where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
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
                    // The station's refusal of the connection itself, by name: handed to
                    // the lane as its own, so it waits as after any refusal and the screen
                    // says why. Then, or on a close, the end.
                    Message::Text(text) => {
                        hand_refusal(&text, &to_lane).await;
                        break;
                    }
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
                    last_word(&mut socket, &to_lane).await;
                    break;
                }
            }
            _ = ticker.tick() => {
                let pinged = tokio::time::timeout(
                    DROP_AFTER,
                    socket.send(Message::Ping(Vec::new().into())),
                )
                .await;
                if !matches!(pinged, Ok(Ok(()))) {
                    last_word(&mut socket, &to_lane).await;
                    break;
                }
                if heard.elapsed() >= DROP_AFTER {
                    break;
                }
            }
        }
    }
    let _ = tokio::time::timeout(Duration::from_secs(1), socket.close(None)).await;
}

/// The station's refusal in `text`, if it is one of the lane's, handed to the lane.
async fn hand_refusal(text: &str, to_lane: &std::sync::mpsc::SyncSender<Vec<u8>>) {
    if let Some(refusal) = lane_refusal(text) {
        let lane = to_lane.clone();
        let _ = tokio::task::spawn_blocking(move || lane.send(refusal)).await;
    }
}

/// A write the station did not take: what it said before it went is still read, for up to
/// [`LAST_WORD`], and a refusal there is handed to the lane. A station that refuses the log open
/// says why, closes and is gone, and the pump picks among ready arms at random, so the first ping
/// or the lane's open can meet the closed connection while the refusal sits unread before it;
/// ending there would show the lane a bare close where the station gave its reason.
async fn last_word<S>(
    socket: &mut tokio_tungstenite::WebSocketStream<S>,
    to_lane: &std::sync::mpsc::SyncSender<Vec<u8>>,
) where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let _ = tokio::time::timeout(LAST_WORD, async {
        while let Some(Ok(message)) = socket.next().await {
            match message {
                Message::Ping(_) | Message::Pong(_) => {}
                Message::Text(text) => return hand_refusal(&text, to_lane).await,
                _ => return,
            }
        }
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// ★ A REFUSAL ALREADY SENT REACHES THE LANE, whatever the pump writes first. The station says
    /// "notLogging", closes and is gone before the pump starts, with something this computer wrote
    /// still unread there, so its end is a reset (as when the first ping or the lane's open crosses
    /// the refusal on the wire); the lane's open is waiting to go and the first ping is due.
    /// Whichever the pump picks first, the lane hears the refusal, never a bare end. The pump's pick
    /// among ready arms is random, so the race is run many times over.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_refusal_sent_before_the_pumps_first_write_reaches_the_lane() {
        for round in 0..40 {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let at = listener.local_addr().unwrap();
            let (crossed, crossing) = tokio::sync::oneshot::channel::<()>();
            let tcp = tokio::net::TcpStream::connect(at).await.unwrap();
            let ours = tcp.local_addr().unwrap();
            let station = tokio::spawn(async move {
                // The port is one the system picked, and another test may still be dialling whoever
                // held it before: anyone else is turned away.
                let tcp = loop {
                    let (tcp, from) = listener.accept().await.unwrap();
                    if from == ours {
                        break tcp;
                    }
                };
                let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
                crossing.await.unwrap();
                let refused = json!({"type":"refused","reason":"notLogging"}).to_string();
                ws.send(Message::Text(refused.into())).await.unwrap();
                let _ = ws.close(None).await;
            });
            let (mut socket, _) = tokio_tungstenite::client_async(format!("ws://{at}/"), tcp)
                .await
                .unwrap();
            // A ping the station never reads: crossing its refusal on the wire.
            socket.send(Message::Ping(Vec::new().into())).await.unwrap();
            tokio::time::sleep(Duration::from_millis(20)).await;
            crossed.send(()).unwrap();
            station.await.unwrap();
            // The refusal, the close and the reset are here, unread, before the pump runs.
            tokio::time::sleep(Duration::from_millis(20)).await;
            let (to_lane, from_station) = std::sync::mpsc::sync_channel::<Vec<u8>>(WAITING);
            let (to_station, from_lane) = tokio::sync::mpsc::channel::<Vec<u8>>(WAITING);
            to_station.send(b"the lane's open".to_vec()).await.unwrap();
            pump(socket, to_lane, from_lane).await;
            let heard = from_station.recv_timeout(Duration::from_secs(5));
            assert_eq!(
                heard.ok(),
                lane_refusal(r#"{"type":"refused","reason":"notLogging"}"#),
                "round {round}: the lane heard a bare end, not the refusal"
            );
        }
    }
}
