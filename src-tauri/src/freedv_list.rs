//! The connection to the FreeDV project's list of stations (qso.freedv.org), and its spots.
//!
//! Off until the operator turns on "Show stations from the FreeDV list". Then this window signs in
//! as a viewer, which the server never lists, and reads. What it says is `tempo_net::freedv_list`'s
//! business and is two things: the sign-in and the answers to pings. What it sends beside them is
//! what any WebSocket client must, with the program's name and version as its user agent. The
//! operator's callsign and location are nowhere in it.
//!
//! **One connection per computer.** Two Nexus windows share it as they share the cluster logins
//! ([`cluster_share`]), under a key of its own: the first window connects, and relays its spots.
//!
//! **Unassisted drops at the door.** The connection stays up, so that turning the switch off again
//! costs the server nothing, but no spot of it is kept anywhere a reader could find it: only the
//! worker's own table holds the list, and [`Shown`] stays empty.
//!
//! **Its spots are not in the cluster's buffer.** They leave the moment their station does, which
//! that buffer has no way to say. The Spots list, the map and the Needed board ask [`spots`].

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tempo_net::freedv_list::{End, FreedvSpot, Retry, Session, Step, MAX_MESSAGE, URL};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Error, Message};

use crate::cluster_share::{self, Claim, Share};

/// The share's key: no callsign, as a real one has no underscore.
const SHARE_KEY: &str = "FREEDV_LIST";
/// The most often the spots are published while events pour in…
const PUBLISH_GAP: Duration = Duration::from_millis(500);
/// …and the least often, so that ages move and a follower knows the holder is there.
const PUBLISH_EVERY: Duration = Duration::from_secs(4);
/// A follower's row the holder has not repeated for this long is gone.
const RELAYED_FOR: Duration = Duration::from_secs(10);
/// How long a connection may take to be made, or a message to be written.
const PATIENCE: Duration = Duration::from_secs(20);
/// How often the worker looks at its stop flag while nothing arrives.
const LOOK: Duration = Duration::from_millis(250);

/// How the connection stands.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum State {
    #[default]
    Off,
    Connecting,
    Connected,
    /// Not reachable; the next try is `retry_secs` away.
    Waiting,
}

/// The line under the setting.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    pub state: State,
    pub stations: usize,
    pub sending: usize,
    pub retry_secs: u64,
}

/// One line of the relay to another Nexus window: how the connection stands, and one spot.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Relayed {
    pub status: Status,
    pub spot: Option<FreedvSpot>,
}

/// What this window shows of the list. `unassisted` in its methods is the door: while it is true
/// a status is taken and no spot is.
#[derive(Default)]
struct Shown {
    status: Status,
    /// When `status` was true.
    at: Option<Instant>,
    /// Each spot, and when its ages were counted.
    spots: Vec<(Instant, FreedvSpot)>,
}

impl Shown {
    /// The whole list, from this window's own connection. True when a window would draw it
    /// differently.
    fn take_list(
        &mut self,
        status: Status,
        spots: Vec<FreedvSpot>,
        now: Instant,
        unassisted: bool,
    ) -> bool {
        self.status = status;
        self.at = Some(now);
        let spots = if unassisted { Vec::new() } else { spots };
        let changed = self.spots.len() != spots.len()
            || !self.spots.iter().zip(&spots).all(|((_, a), b)| same(a, b));
        self.spots = spots.into_iter().map(|s| (now, s)).collect();
        changed
    }

    /// One line of it, from the window that is connected.
    fn take_line(&mut self, line: Relayed, now: Instant, unassisted: bool) -> bool {
        self.status = line.status;
        self.at = Some(now);
        let before = self.spots.len();
        self.spots
            .retain(|(at, _)| now.saturating_duration_since(*at) < RELAYED_FOR);
        let gone = self.spots.len() != before;
        let Some(spot) = line.spot.filter(|_| !unassisted) else {
            return gone;
        };
        match self.spots.iter_mut().find(|(_, s)| s.call == spot.call) {
            Some(held) => {
                let changed = !same(&held.1, &spot);
                *held = (now, spot);
                gone || changed
            }
            None => {
                self.spots.push((now, spot));
                true
            }
        }
    }

    fn spots(&self, now: Instant) -> Vec<FreedvSpot> {
        self.spots
            .iter()
            .filter_map(|(at, spot)| spot.aged(now.saturating_duration_since(*at).as_secs()))
            .collect()
    }

    fn status(&self, now: Instant) -> Status {
        let Some(at) = self.at else {
            return Status {
                state: State::Connecting,
                ..Status::default()
            };
        };
        let since = now.saturating_duration_since(at).as_secs();
        Status {
            retry_secs: self.status.retry_secs.saturating_sub(since),
            ..self.status
        }
    }
}

static SHOWN: Mutex<Shown> = Mutex::new(Shown {
    status: Status {
        state: State::Off,
        stations: 0,
        sending: 0,
        retry_secs: 0,
    },
    at: None,
    spots: Vec::new(),
});
/// The operator's switch.
static WANTED: AtomicBool = AtomicBool::new(false);
/// The stop flag of the worker that runs, if one does.
static WORKER: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
/// The revision the snapshot carries for the spots (`Engine::set_spots_revision`): moved when what
/// a window would draw from here changes.
static REVISION: OnceLock<Arc<AtomicU64>> = OnceLock::new();
static SHARE: OnceLock<Share> = OnceLock::new();

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The revision to move when these spots change: the cluster buffer's, which windows follow.
pub(crate) fn follow_revision(revision: Arc<AtomicU64>) {
    let _ = REVISION.set(revision);
}

/// Follow the operator's switch: at launch and on every save.
pub(crate) fn want(on: bool) {
    WANTED.store(on, Ordering::SeqCst);
    if on {
        start();
    } else {
        leave();
    }
}

/// Connect, or follow the window that is connected. Nothing while the switch is off, while this
/// window shows the radio picker, or when it is done already.
pub(crate) fn start() {
    if !WANTED.load(Ordering::SeqCst) || crate::cluster_held_for_the_picker() {
        return;
    }
    let mut worker = lock(&WORKER);
    if worker.is_some() {
        return;
    }
    let share = SHARE.get_or_init(|| Share::new(crate::config_dir_for(None), Arc::new(Window)));
    if share.claim(SHARE_KEY) == Claim::Follow {
        return;
    }
    let stop = Arc::new(AtomicBool::new(false));
    *worker = Some(stop.clone());
    std::thread::spawn(move || {
        let agent = format!("Nexus/{}", crate::osn::app_version());
        run(
            URL,
            &agent,
            &stop,
            &|status, spots| publish(&stop, status, spots),
            &roll,
            &|wait| nap(wait, &stop),
        );
    });
}

/// Disconnect, forget the spots, and let another window have the connection.
pub(crate) fn leave() {
    let worker = lock(&WORKER).take();
    if let Some(stop) = worker {
        stop.store(true, Ordering::SeqCst);
    }
    if let Some(share) = SHARE.get() {
        share.release();
    }
    let mut shown = lock(&SHOWN);
    let had = !shown.spots.is_empty();
    *shown = Shown::default();
    drop(shown);
    if had {
        moved();
    }
}

/// Forget the spots shown: Unassisted was turned on.
pub(crate) fn forget_spots() {
    lock(&SHOWN).spots.clear();
}

/// The FreeDV stations that are spots now, their ages as of now. Empty while Unassisted is on.
pub(crate) fn spots() -> Vec<FreedvSpot> {
    if crate::unassisted() {
        return Vec::new();
    }
    lock(&SHOWN).spots(Instant::now())
}

/// How the connection stands now, for the line under the setting.
pub(crate) fn status() -> Status {
    if !WANTED.load(Ordering::SeqCst) {
        return Status::default();
    }
    lock(&SHOWN).status(Instant::now())
}

fn moved() {
    if let Some(revision) = REVISION.get() {
        revision.fetch_add(1, Ordering::Relaxed);
    }
}

/// Whether two spots draw the same but for their ages.
fn same(a: &FreedvSpot, b: &FreedvSpot) -> bool {
    let heard =
        |s: &FreedvSpot| -> Vec<_> { s.heard.iter().map(|h| (h.call.clone(), h.snr)).collect() };
    (&a.call, a.freq_hz, &a.mode, a.sending) == (&b.call, b.freq_hz, &b.mode, b.sending)
        && heard(a) == heard(b)
}

/// The worker's news: relayed to the windows that follow this one, then taken by this one.
fn publish(stop: &AtomicBool, status: Status, spots: Vec<FreedvSpot>) {
    if let Some(share) = SHARE.get() {
        share.relay_freedv(&Relayed { status, spot: None });
        for spot in &spots {
            share.relay_freedv(&Relayed {
                status,
                spot: Some(spot.clone()),
            });
        }
    }
    let mut shown = lock(&SHOWN);
    if stop.load(Ordering::SeqCst) {
        return;
    }
    // The switch is read under the lock [`forget_spots`] takes after it is set, so that no spot
    // slips in behind it.
    let changed = shown.take_list(status, spots, Instant::now(), crate::unassisted());
    drop(shown);
    if changed {
        moved();
    }
}

/// One line from the window that is connected.
fn take_relayed(line: Relayed) {
    let mut shown = lock(&SHOWN);
    if !WANTED.load(Ordering::SeqCst) {
        return;
    }
    let changed = shown.take_line(line, Instant::now(), crate::unassisted());
    drop(shown);
    if changed {
        moved();
    }
}

/// This window's side of the share. It relays no cluster spot and posts nothing.
struct Window;

impl cluster_share::Hooks for Window {
    fn active(&self) -> bool {
        WANTED.load(Ordering::SeqCst)
    }
    fn status(&self) -> cluster_share::HolderStatus {
        cluster_share::HolderStatus::default()
    }
    fn post(&self, _line: String) {}
    fn take(&self, _source: cluster_share::Source, _spot: &tempo_net::cluster::ClusterSpot) {}
    fn take_past(&self, _spot: &tempo_net::cluster::ClusterSpot, _age: Duration) {}
    fn next_post(&self) -> Option<String> {
        None
    }
    fn promote(&self) {
        start();
    }
    fn take_freedv(&self, line: Relayed) {
        take_relayed(line);
    }
}

/// A random number from 0 to 1, to spread the tries.
fn roll() -> f64 {
    let hex = cluster_share::random_hex().unwrap_or_default();
    let n = hex.get(..8).and_then(|h| u32::from_str_radix(h, 16).ok());
    n.map_or(0.5, |n| f64::from(n) / f64::from(u32::MAX))
}

/// Wait, unless told to stop.
fn nap(wait: Duration, stop: &AtomicBool) {
    let until = Instant::now() + wait;
    while Instant::now() < until && !stop.load(Ordering::SeqCst) {
        std::thread::sleep(LOOK.min(until.saturating_duration_since(Instant::now())));
    }
}

/// Connect to `url` and again after every end, until `stop`. `publish` gets the state and the
/// spots, `roll` is a random number from 0 to 1 and `nap` waits: a test hands in its own.
fn run(
    url: &str,
    agent: &str,
    stop: &AtomicBool,
    publish: &dyn Fn(Status, Vec<FreedvSpot>),
    roll: &dyn Fn() -> f64,
    nap: &dyn Fn(Duration),
) {
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(e) => {
            tempo_core::applog::warn("freedv", &format!("the FreeDV list cannot be read: {e}"));
            return;
        }
    };
    let mut retry = Retry::default();
    let mut last: Vec<FreedvSpot> = Vec::new();
    while !stop.load(Ordering::SeqCst) {
        let (end, up_ms) = runtime.block_on(connection(url, agent, stop, publish, &mut last));
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let wait = retry.after(end, up_ms, roll());
        tempo_core::applog::info(
            "freedv",
            &format!("the FreeDV list: {end:?}; next try in {} s", wait.as_secs()),
        );
        // What was true when the line went is still evidence, and grows old; "now" it is not.
        for spot in &mut last {
            if std::mem::take(&mut spot.sending) {
                spot.sent_ago = Some(0);
            }
        }
        let status = Status {
            state: State::Waiting,
            retry_secs: wait.as_secs(),
            ..Status::default()
        };
        publish(status, std::mem::take(&mut last));
        nap(wait);
    }
}

/// One connection, from the first byte to its end. Returns how it ended and how long the server
/// had us signed in.
async fn connection(
    url: &str,
    agent: &str,
    stop: &AtomicBool,
    publish: &dyn Fn(Status, Vec<FreedvSpot>),
    last: &mut Vec<FreedvSpot>,
) -> (End, u64) {
    let Ok(mut request) = url.into_client_request() else {
        return (End::Lost, 0);
    };
    if let Ok(agent) = agent.parse() {
        request.headers_mut().insert("user-agent", agent);
    }
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE));
    let connect = tokio_tungstenite::connect_async_with_config(request, Some(config), true);
    let mut socket = tokio::select! {
        made = tokio::time::timeout(PATIENCE, connect) => match made {
            Ok(Ok((socket, _))) => socket,
            // It answered, and not with a list.
            Ok(Err(Error::Http(_))) => return (End::Refused, 0),
            _ => return (End::Lost, 0),
        },
        () = stopped(stop) => return (End::Lost, 0),
    };
    let began = Instant::now();
    let now_ms = || u64::try_from(began.elapsed().as_millis()).unwrap_or(u64::MAX);
    let mut session = Session::default();
    let mut news = false;
    let mut published: Option<Instant> = None;
    let end = loop {
        if stop.load(Ordering::SeqCst) || session.is_dead(now_ms()) {
            break End::Lost;
        }
        match tokio::time::timeout(LOOK, socket.next()).await {
            Err(_) => {}
            Ok(Some(Ok(Message::Text(text)))) => match session.take(text.as_str(), now_ms()) {
                Step::Nothing => news = true,
                Step::End(end) => break end,
                Step::Send(said) => {
                    let sent = socket.send(Message::text(said));
                    if !matches!(tokio::time::timeout(PATIENCE, sent).await, Ok(Ok(()))) {
                        break End::Lost;
                    }
                }
            },
            Ok(None | Some(Err(_) | Ok(Message::Close(_)))) => break End::Lost,
            Ok(Some(Ok(_))) => {}
        }
        let gap = if news { PUBLISH_GAP } else { PUBLISH_EVERY };
        if session.is_settled(now_ms()) && published.is_none_or(|at| at.elapsed() >= gap) {
            let (stations, sending) = session.roster.counts();
            *last = session.roster.spots(now_ms());
            let status = Status {
                state: State::Connected,
                stations,
                sending,
                retry_secs: 0,
            };
            publish(status, last.clone());
            published = Some(Instant::now());
            news = false;
        }
    };
    let _ = tokio::time::timeout(Duration::from_secs(1), socket.close(None)).await;
    let up = session
        .signed_in()
        .map_or(0, |at| now_ms().saturating_sub(at));
    (end, up)
}

async fn stopped(stop: &AtomicBool) {
    while !stop.load(Ordering::SeqCst) {
        tokio::time::sleep(LOOK).await;
    }
}

#[cfg(test)]
mod tests;
