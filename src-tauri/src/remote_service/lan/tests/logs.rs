//! The shared station log's lane on this network, over real TCP and TLS with both keys pinned: a
//! computer that may log reaches the log and nothing else, a computer that may only log is never
//! welcomed to operate, a computer that may only operate cannot open the log, the log's sessions
//! take places of their own, and a session ends when its logging is taken away or it falls silent.
use super::super::book::Role;
use super::*;
use std::time::Duration;
use tempo_app::sharelog::session::{pieces, Joiner};
use tempo_core::logbook::share_wire::{decode_to_client, encode, ToClient, ToHome, LOG_VERSION};

/// The shack's engine holds a store of its own and is the shared log's Home. The folder, removed by
/// the caller.
fn home_on(s: &Shack) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-loglane-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("log.adi"), "").unwrap();
    let opened = tempo_app::logstore::open(
        &dir.join("log.adi"),
        Arc::new(|_| tempo_core::logbook::sqlite::Resolved::default()),
        None,
    )
    .unwrap();
    tempo_app::engine::engine_lock(&s.shared.engine).attach_log_store(opened);
    tempo_app::sharelog::start_home(&s.shared.engine).unwrap();
    dir
}

/// A computer that may log at `s`, paired by its code.
fn logger(s: &Shack) -> Computer {
    let c = Computer::new();
    let desk = s.shared.desk.as_ref().unwrap();
    desk.book
        .add_as(c.pin, "Op PC 2", &desk.station_id, Role::Log)
        .unwrap();
    c
}

async fn say(socket: &mut Client, message: &[u8]) {
    for piece in pieces(message) {
        socket.send(Message::Binary(piece.into())).await.unwrap();
    }
}

/// The next whole log message, or `None` once the connection has ended (or nothing came in 5 s).
async fn heard(socket: &mut Client) -> Option<Vec<u8>> {
    let mut joiner = Joiner::default();
    loop {
        match tokio::time::timeout(Duration::from_secs(5), socket.next()).await {
            Ok(Some(Ok(Message::Binary(piece)))) => {
                if let Some(whole) = joiner.take(&piece).ok()? {
                    return Some(whole);
                }
            }
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => continue,
            _ => return None,
        }
    }
}

/// Whether the connection ends within 5 s (nothing more but pings comes from it).
async fn ends(socket: &mut Client) -> bool {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match socket.next().await {
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                Some(Ok(Message::Binary(_))) => continue,
                _ => return,
            }
        }
    })
    .await
    .is_ok()
}

fn log_open() -> Value {
    json!({"type":"log","protocol":VERSIONS.0,"stream":VERSIONS.1,"operation":VERSIONS.2})
}

fn lane_open() -> Vec<u8> {
    encode(&ToHome::Open {
        version: LOG_VERSION,
        outbox: "77".into(),
        epoch: None,
        cursor: 0,
        join: false,
    })
    .unwrap()
}

/// ★ A computer that may log reaches the log: its open is welcomed by the Home, and its session
/// holds a log place, never one of Remote's.
#[tokio::test(flavor = "multi_thread")]
async fn a_computer_that_may_log_reaches_the_log() {
    let s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50000", stop).await;
    let mut socket = socket.expect("TLS takes a key that may log");
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    let welcome = decode_to_client(&heard(&mut socket).await.expect("an answer")).unwrap();
    assert!(matches!(welcome, ToClient::Welcome { .. }), "{welcome:?}");
    assert_eq!(
        s.shared.gate.sessions(),
        (0, 1),
        "a log place, never Remote's"
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// ⛔ THE PIN for M6's grant claim: a computer that may only log, on the listener with its pinned key,
/// is never welcomed to operate, so no grant request of its is ever read; and on its log session a
/// message of Remote's ends the session. Nothing of it reaches the authority. CONTROL: the shack's
/// operating computer is welcomed on the same listener.
#[tokio::test(flavor = "multi_thread")]
async fn a_log_key_never_reaches_the_grant_or_any_lane_but_the_log() {
    let s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    // Remote's hello: refused.
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50000", stop.clone()).await;
    let mut socket = socket.expect("TLS takes a key that may log");
    let welcome = hello(&mut socket, VERSIONS).await;
    assert_ne!(
        welcome["type"], "welcome",
        "a logging-only key welcomed to operate: {welcome}"
    );
    // Pairing or enrolling as a way round: neither reaches the lane either.
    let book = &s.shared.desk.as_ref().unwrap().book;
    assert!(!book.ids().contains(&c.device));
    // On its log session, Remote's own messages, as text or as log pieces: each ends the session.
    for hostile in [
        json!({"type":"operationRequest","request":{"type":"grant"},"requestId":"r1"}),
        json!({"type":"acquire","requestId":"r2"}),
        json!({"type":"open","lane":"command"}),
    ] {
        for as_piece in [false, true] {
            let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50001", stop.clone()).await;
            let mut socket = socket.unwrap();
            send(&mut socket, log_open()).await;
            say(&mut socket, &lane_open()).await;
            assert!(heard(&mut socket).await.is_some(), "welcomed to the log");
            if as_piece {
                say(&mut socket, hostile.to_string().as_bytes()).await;
            } else {
                send(&mut socket, hostile.clone()).await;
            }
            assert!(
                ends(&mut socket).await,
                "{hostile} as_piece={as_piece}: the session went on"
            );
        }
    }
    assert!(
        s.shared.authority.local_status()["controlDevices"]
            .as_array()
            .unwrap()
            .iter()
            .all(|d| d != c.device.as_str()),
        "a logging-only computer holds control"
    );
    // CONTROL: the operator is welcomed.
    let (_task, socket) = dial(&s, &s.computer.key, "192.168.1.41:50000", stop).await;
    assert_eq!(
        hello(&mut socket.unwrap(), VERSIONS).await["type"],
        "welcome"
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// ⛔ A computer that may only operate cannot open the log: its log open is refused, and nothing of
/// it reaches the Home.
#[tokio::test(flavor = "multi_thread")]
async fn an_operate_only_key_cannot_open_the_log() {
    let s = shack(home());
    let dir = home_on(&s);
    let (_stop, stop) = watch::channel(false);
    let (_task, socket) = dial(&s, &s.computer.key, "192.168.1.41:50000", stop).await;
    let mut socket = socket.unwrap();
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    assert_eq!(
        heard(&mut socket).await,
        None,
        "an operate-only computer heard the log"
    );
    assert_eq!(s.shared.gate.sessions().1, 0);
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ Taking a computer's logging away at the shack ends its log session at once.
#[tokio::test(flavor = "multi_thread")]
async fn taking_logging_away_ends_the_session() {
    let s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50000", stop).await;
    let mut socket = socket.unwrap();
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    assert!(heard(&mut socket).await.is_some());
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    assert!(book.revoke(&c.device, Role::Log).unwrap());
    assert!(ends(&mut socket).await, "the session outlived its logging");
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ A session that hears nothing is dropped (the operator's ruling: a ping every 15 s, dropped
/// after 45 s; here a test's own, shorter): a Client behind a pulled cable is noticed.
#[tokio::test(flavor = "multi_thread")]
async fn a_silent_session_is_dropped() {
    let mut s = shack(home());
    s.shared.log_liveness = (Duration::from_millis(100), Duration::from_millis(400));
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    let (task, socket) = dial(&s, &c.key, "192.168.1.40:50000", stop).await;
    let mut socket = socket.unwrap();
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    assert!(heard(&mut socket).await.is_some());
    // Nothing read from here on, so no pong goes back: the shack hears nothing.
    let started = std::time::Instant::now();
    tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .expect("the silent session was never dropped")
        .unwrap();
    assert!(started.elapsed() >= Duration::from_millis(300));
    assert_eq!(s.shared.gate.sessions().1, 0, "its place given back");
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ THE SHARED LOG ALONE RUNS THE LISTENER, AND ADMITS NOBODY TO OPERATE (the operator's ruling
/// of 2026-11-30). With Remote's switch off and the log's Home wanting it, the listener runs: the
/// computer that may log reaches the log, the one that may operate is refused at TLS, and the grant
/// reads nobody. Remote turned on: the operator is welcomed. Remote off again with the log still
/// on: the listener starts over for the log alone, so the operator's session ends.
#[tokio::test(flavor = "multi_thread")]
async fn the_shared_log_alone_runs_the_listener_and_admits_nobody_to_operate() {
    let Some(address) = own_private_address() else {
        eprintln!("skipped: this box has no private IPv4 address of its own to listen on");
        return;
    };
    let network = Network::new(address, 32).unwrap();
    let s = shack(network);
    let dir = home_on(&s);
    let c = logger(&s);
    let scratch = Scratch::new();
    // The shack's own book: the computer paired to log is in it.
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let lan = switch_for(&s, &scratch, Arc::new(move |_| only(Ok(network))), book);
    let port = free_port(address);
    let at = SocketAddr::new(address.into(), port);
    // The port set, Remote's switch left off.
    lan.turn_on(None, Some(port)).unwrap();
    lan.turn_off();
    lan.serve_log(true);
    eventually(&lan, "the log alone never ran the listener", |st| {
        !st.on && st.log && st.listening.as_deref() == Some(at.to_string().as_str())
    })
    .await;
    let operator = open(
        tokio::net::TcpStream::connect(at).await.unwrap(),
        &s.computer.key,
        &s.public_key,
    )
    .await;
    if let Ok(mut socket) = operator {
        assert_ne!(
            hello(&mut socket, VERSIONS).await["type"],
            "welcome",
            "welcomed to operate with Remote off"
        );
    }
    assert!(s.shared.authority.local_status()["controlDevices"]
        .as_array()
        .unwrap()
        .is_empty());
    let mut log = open(
        tokio::net::TcpStream::connect(at).await.unwrap(),
        &c.key,
        &s.public_key,
    )
    .await
    .expect("a computer that may log gets through TLS");
    send(&mut log, log_open()).await;
    say(&mut log, &lane_open()).await;
    assert!(matches!(
        decode_to_client(&heard(&mut log).await.unwrap()),
        Ok(ToClient::Welcome { .. })
    ));
    // Remote on: the operator is welcomed.
    lan.turn_on(None, Some(port)).unwrap();
    eventually(&lan, "Remote on", |st| {
        st.on && st.listening.as_deref() == Some(at.to_string().as_str())
    })
    .await;
    let mut operator = None;
    for _ in 0..50 {
        if let Ok(stream) = tokio::net::TcpStream::connect(at).await {
            if let Ok(mut socket) = open(stream, &s.computer.key, &s.public_key).await {
                if hello(&mut socket, VERSIONS).await["type"] == "welcome" {
                    operator = Some(socket);
                    break;
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let mut operator = operator.expect("the operator was never welcomed with Remote on");
    // Remote off, the log still on: the operator's session ends.
    lan.turn_off();
    assert!(
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                match operator.next().await {
                    Some(Ok(_)) => continue,
                    _ => return,
                }
            }
        })
        .await
        .is_ok(),
        "the operator's session outlived Remote's switch"
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// ⛔ A log message past the lane's bound, in pieces, ends the session before it is put together
/// whole: nothing of it reaches the Home.
#[tokio::test(flavor = "multi_thread")]
async fn an_oversized_message_ends_the_session() {
    let s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50000", stop).await;
    let mut socket = socket.unwrap();
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    assert!(heard(&mut socket).await.is_some());
    let piece = {
        let mut p = vec![1u8];
        p.extend(std::iter::repeat_n(
            b'x',
            tempo_app::sharelog::session::PIECE_BYTES,
        ));
        p
    };
    let pieces = tempo_core::logbook::share_wire::MESSAGE_BYTES / piece.len() + 2;
    for _ in 0..pieces {
        if socket
            .send(Message::Binary(piece.clone().into()))
            .await
            .is_err()
        {
            break;
        }
    }
    assert!(
        ends(&mut socket).await,
        "an oversized message did not end the session"
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ PLACES OF THEIR OWN: with Remote's four places taken, a computer that may log still opens its
/// log session, and Remote's fifth is still refused: neither counts against the other.
#[tokio::test(flavor = "multi_thread")]
async fn log_sessions_and_remote_sessions_never_take_each_others_places() {
    let s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    let mut remote = Vec::new();
    for i in 0..super::super::gate::MAX_OPEN {
        let (task, socket) = dial(
            &s,
            &s.computer.key,
            &format!("192.168.1.{}:50000", 60 + i),
            stop.clone(),
        )
        .await;
        let mut socket = socket.unwrap();
        assert_eq!(
            hello(&mut socket, VERSIONS).await["type"],
            "welcome",
            "Remote session {i}"
        );
        remote.push((task, socket));
    }
    assert_eq!(s.shared.gate.sessions(), (super::super::gate::MAX_OPEN, 0));
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50000", stop.clone()).await;
    let mut log = socket.unwrap();
    send(&mut log, log_open()).await;
    say(&mut log, &lane_open()).await;
    assert!(
        heard(&mut log).await.is_some(),
        "a log session refused for Remote's places"
    );
    assert_eq!(s.shared.gate.sessions(), (super::super::gate::MAX_OPEN, 1));
    let (_task, socket) = dial(&s, &s.computer.key, "192.168.1.90:50000", stop).await;
    if let Ok(mut socket) = socket {
        assert_ne!(
            hello(&mut socket, VERSIONS).await["type"],
            "welcome",
            "a fifth Remote session took a log place"
        );
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ THE CLIENT'S ROAD: this computer's record of the station (its own key for it, the station's key
/// pinned, the address) reaches the station's listener, opens the log, and carries the log lane's
/// messages both ways, in pieces, as the Client lane uses it.
#[tokio::test(flavor = "multi_thread")]
async fn the_clients_road_reaches_the_log_on_the_listener() {
    use tempo_app::sharelog::client::Road;
    let Some(address) = own_private_address() else {
        eprintln!("skipped: this box has no private IPv4 address of its own to listen on");
        return;
    };
    let network = Network::new(address, 32).unwrap();
    let s = shack(network);
    let dir = home_on(&s);
    let c = logger(&s);
    let scratch = Scratch::new();
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let lan = switch_for(&s, &scratch, Arc::new(move |_| only(Ok(network))), book);
    let port = free_port(address);
    let at = SocketAddr::new(address.into(), port);
    lan.turn_on(None, Some(port)).unwrap();
    lan.turn_off();
    lan.serve_log(true);
    // The log's own listener, not Remote's on the way to it (the switch passes through both).
    eventually(&lan, "the log never ran the listener", |st| {
        !st.on && st.log && st.listening.as_deref() == Some(at.to_string().as_str())
    })
    .await;
    let record = crate::remote_service::vault::PairedStation {
        station_id: STATION.into(),
        device_id: c.device.clone(),
        station_key: s.public_key.clone(),
        pkcs8: c.key.clone(),
        addresses: vec![at.to_string()],
    };
    let answered = tokio::task::spawn_blocking(move || {
        let mut road =
            crate::lan_client::log_road::LogRoad::new(record, nothing_found(), Arc::new(|_| {}))
                .unwrap();
        let mut frames = road.connect().expect("the road opens");
        frames.send(&lane_open()).unwrap();
        let answer = frames.recv(Duration::from_secs(5)).unwrap();
        drop(frames);
        drop(road);
        answer
    })
    .await
    .unwrap();
    assert!(matches!(
        decode_to_client(&answered.expect("the station answered")),
        Ok(ToClient::Welcome { .. })
    ));
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ ONE LOG SESSION PER COMPUTER: a computer that opens its log again (its old connection not yet
/// dead) replaces its older session, which ends; it never holds two places.
#[tokio::test(flavor = "multi_thread")]
async fn a_computer_holds_one_log_session() {
    let s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let (_stop, stop) = watch::channel(false);
    let (_t1, first) = dial(&s, &c.key, "192.168.1.40:50000", stop.clone()).await;
    let mut first = first.unwrap();
    send(&mut first, log_open()).await;
    say(&mut first, &lane_open()).await;
    assert!(heard(&mut first).await.is_some());
    let (_t2, second) = dial(&s, &c.key, "192.168.1.40:50001", stop).await;
    let mut second = second.unwrap();
    send(&mut second, log_open()).await;
    say(&mut second, &lane_open()).await;
    assert!(
        heard(&mut second).await.is_some(),
        "the newer session is served"
    );
    assert!(
        ends(&mut first).await,
        "the older session outlived the newer"
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while s.shared.gate.sessions().1 != 1 {
        assert!(
            std::time::Instant::now() < deadline,
            "two places held: {:?}",
            s.shared.gate.sessions()
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// A look by name that finds nothing.
fn nothing_found() -> crate::lan_client::log_road::Find {
    Arc::new(|_| Ok(Vec::new()))
}

/// A look by name that finds `key`'s station advertised at `at` (its tag: the first 64 bits of the
/// key's fingerprint), as a station's own advert says, or as a forged one would.
fn found_as(key: &str, at: SocketAddr) -> crate::lan_client::log_road::Find {
    let SocketAddr::V4(at) = at else {
        panic!("IPv4")
    };
    let tag = crate::remote_service::fingerprint(key).unwrap()[..16].to_string();
    Arc::new(move |_| {
        Ok(vec![tempo_stream::lan::dnssd::Found {
            name: "Nexus probe".into(),
            address: at,
            protocol: u32::from(channel::PROTOCOL_VERSION),
            key: tag.clone(),
        }])
    })
}

/// The road opened and the lane welcomed on it, or why not.
fn lane_welcomed(road: &mut crate::lan_client::log_road::LogRoad) -> Result<(), String> {
    use tempo_app::sharelog::client::Road;
    let mut frames = road.connect().map_err(|e| format!("not opened: {e}"))?;
    frames.send(&lane_open()).map_err(|e| e.to_string())?;
    let answer = frames
        .recv(Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    match answer.map(|a| decode_to_client(&a)) {
        Some(Ok(ToClient::Welcome { .. })) => Ok(()),
        other => Err(format!("not welcomed: {other:?}")),
    }
}

/// ★ HOME MOVES ADDRESS (Field Day: a new network, a new lease): the Client's lane, at an address
/// that no longer answers, finds Home by name, by the tag of the key it PINNED, dials it there, is
/// welcomed (the pin still checked), and remembers the new address first: no operator action.
/// CONTROL: with nothing found by name, it is not.
#[tokio::test(flavor = "multi_thread")]
async fn the_clients_road_finds_home_at_its_new_address() {
    let Some(address) = own_private_address() else {
        eprintln!("skipped: this box has no private IPv4 address of its own to listen on");
        return;
    };
    let network = Network::new(address, 32).unwrap();
    let s = shack(network);
    let dir = home_on(&s);
    let c = logger(&s);
    let scratch = Scratch::new();
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let lan = switch_for(&s, &scratch, Arc::new(move |_| only(Ok(network))), book);
    let listen = |port: u16| {
        lan.turn_on(None, Some(port)).unwrap();
        lan.turn_off();
        lan.serve_log(true);
    };
    let first = SocketAddr::new(address.into(), free_port(address));
    listen(first.port());
    eventually(&lan, "the log never ran the listener", |st| {
        !st.on && st.log && st.listening.as_deref() == Some(first.to_string().as_str())
    })
    .await;
    let record = crate::remote_service::vault::PairedStation {
        station_id: STATION.into(),
        device_id: c.device.clone(),
        station_key: s.public_key.clone(),
        pkcs8: c.key.clone(),
        addresses: vec![first.to_string()],
    };
    // Where it is found by name, from the moment it moves; and what the store is told.
    let now_at = Arc::new(Mutex::new(None::<SocketAddr>));
    let worked = Arc::new(Mutex::new(Vec::<std::net::SocketAddrV4>::new()));
    let find: crate::lan_client::log_road::Find = {
        let (now_at, key) = (now_at.clone(), s.public_key.clone());
        Arc::new(move |wait| {
            let at = *now_at.lock().unwrap();
            match at {
                Some(at) => found_as(&key, at)(wait),
                None => Ok(Vec::new()),
            }
        })
    };
    let told = worked.clone();
    let mut road = crate::lan_client::log_road::LogRoad::new(
        record,
        find,
        Arc::new(move |at| told.lock().unwrap().push(at)),
    )
    .unwrap();
    let (welcomed, mut road) =
        tokio::task::spawn_blocking(move || (lane_welcomed(&mut road), road))
            .await
            .unwrap();
    welcomed.expect("at its first address");
    // Home moves mid-session.
    let moved = SocketAddr::new(address.into(), free_port(address));
    listen(moved.port());
    eventually(&lan, "the listener never moved", |st| {
        !st.on && st.log && st.listening.as_deref() == Some(moved.to_string().as_str())
    })
    .await;
    *now_at.lock().unwrap() = Some(moved);
    // The switch passes through Remote's listener on its way to the log's own (`listen`), so the
    // lane tries again a few times, as its own backoff would.
    let (welcomed, road) = tokio::task::spawn_blocking(move || {
        let mut welcomed = lane_welcomed(&mut road);
        for _ in 0..20 {
            if welcomed.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
            welcomed = lane_welcomed(&mut road);
        }
        (welcomed, road)
    })
    .await
    .unwrap();
    welcomed.expect("found by name at its new address, and welcomed");
    let SocketAddr::V4(moved4) = moved else {
        unreachable!()
    };
    assert_eq!(
        *worked.lock().unwrap(),
        vec![moved4],
        "the new address remembered"
    );
    // CONTROL: the same road with nothing found by name stays at the old address, and is never
    // welcomed: it is the look by name that brought the lane back.
    let blind = crate::remote_service::vault::PairedStation {
        station_id: STATION.into(),
        device_id: c.device.clone(),
        station_key: s.public_key.clone(),
        pkcs8: c.key.clone(),
        addresses: vec![first.to_string()],
    };
    let out = tokio::task::spawn_blocking(move || {
        let mut road =
            crate::lan_client::log_road::LogRoad::new(blind, nothing_found(), Arc::new(|_| {}))
                .unwrap();
        lane_welcomed(&mut road)
    })
    .await
    .unwrap();
    assert!(out.is_err(), "CONTROL: welcomed with nothing found by name");
    // Its runtime is dropped where blocking is allowed.
    tokio::task::spawn_blocking(move || drop(road))
        .await
        .unwrap();
    let _ = std::fs::remove_dir_all(dir);
}

/// Once the listener holds no connection from `address`. Here one listener plays both the other
/// station and the pinned one, and every road comes from this box's one address, so they all meet
/// one gate and its two places per address: a refused connection holds its place until the shack
/// reads the close, which under load comes after the road's next dial. Waited for, the next
/// refusal or welcome is the pin's, never the gate's.
async fn let_go(lan: &Lan, address: std::net::Ipv4Addr) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while lan.open_from(address.into()) > 0 {
        assert!(
            Instant::now() < deadline,
            "a connection from here stayed open"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// ★ HOSTILE: another station at the remembered address, and an advert that names the pinned key's
/// tag but leads to that other station: both refused by the pin. Nothing is remembered.
/// CONTROL: the same road, pinned to the station actually there, is welcomed.
#[tokio::test(flavor = "multi_thread")]
async fn another_station_at_the_address_or_behind_a_forged_advert_is_refused_by_the_pin() {
    let Some(address) = own_private_address() else {
        eprintln!("skipped: this box has no private IPv4 address of its own to listen on");
        return;
    };
    let network = Network::new(address, 32).unwrap();
    let s = shack(network);
    let dir = home_on(&s);
    let c = logger(&s);
    let scratch = Scratch::new();
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let lan = switch_for(&s, &scratch, Arc::new(move |_| only(Ok(network))), book);
    let at = SocketAddr::new(address.into(), free_port(address));
    lan.turn_on(None, Some(at.port())).unwrap();
    lan.turn_off();
    lan.serve_log(true);
    // The log's own listener, not Remote's on the way to it (the switch passes through both).
    eventually(&lan, "the log never ran the listener", |st| {
        !st.on && st.log && st.listening.as_deref() == Some(at.to_string().as_str())
    })
    .await;
    // The station this computer paired with: another key than the one listening here.
    let pinned = tls::Identity::new(&fixture_key(), STATION.into())
        .unwrap()
        .public_key()
        .to_string();
    let record = |key: &str, addresses: Vec<String>| crate::remote_service::vault::PairedStation {
        station_id: STATION.into(),
        device_id: c.device.clone(),
        station_key: key.to_string(),
        pkcs8: c.key.clone(),
        addresses,
    };
    let worked = Arc::new(Mutex::new(Vec::<std::net::SocketAddrV4>::new()));
    let told = worked.clone();
    let remember: crate::lan_client::log_road::Worked =
        Arc::new(move |a| told.lock().unwrap().push(a));
    let elsewhere = crate::lan_client::tests::where_nothing_listens(address);
    let cases = [
        (
            "at the remembered address",
            record(&pinned, vec![at.to_string()]),
            nothing_found(),
        ),
        (
            "behind a forged advert",
            record(&pinned, vec![elsewhere.to_string()]),
            found_as(&pinned, at),
        ),
    ];
    for (case, r, find) in cases {
        let_go(&lan, address).await;
        let remember = remember.clone();
        let out = tokio::task::spawn_blocking(move || {
            let mut road = crate::lan_client::log_road::LogRoad::new(r, find, remember).unwrap();
            lane_welcomed(&mut road)
        })
        .await
        .unwrap();
        assert!(out.is_err(), "{case}: another station was taken");
    }
    assert!(
        worked.lock().unwrap().is_empty(),
        "an address remembered for another station"
    );
    // CONTROL: pinned to the station that is there, through the same advert, it is welcomed.
    let_go(&lan, address).await;
    let r = record(&s.public_key, vec![elsewhere.to_string()]);
    let find = found_as(&s.public_key, at);
    let out = tokio::task::spawn_blocking(move || {
        let mut road = crate::lan_client::log_road::LogRoad::new(r, find, remember).unwrap();
        lane_welcomed(&mut road)
    })
    .await
    .unwrap();
    out.expect("CONTROL: the pinned station, found by name, is welcomed");
    let _ = std::fs::remove_dir_all(dir);
}

/// This shack as its listener runs for the shared log alone (Remote's switch off): nobody operates,
/// as `Listener::start` builds it.
fn log_alone(s: &mut Shack) {
    s.shared.operating = false;
    s.shared.roster.paired = Arc::new(|_: &[u8; 32]| None);
}

/// ★ REMOTE OFF, A DUAL-ROLE COMPUTER'S HELLOS: with the listener running for the shared log alone,
/// a computer that may operate and log, trying Remote from habit, is told Remote is off, and never
/// counted against its address: its log lane from the same address is still served after more
/// hellos than the gate forgives.
#[tokio::test(flavor = "multi_thread")]
async fn with_remote_off_a_hello_is_told_and_never_locks_out_the_log() {
    let mut s = shack(home());
    let dir = home_on(&s);
    let c = logger(&s);
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    book.grant(&c.device, Role::Operate).unwrap();
    log_alone(&mut s);
    let (_stop, stop) = watch::channel(false);
    for i in 0..=FAILURES_BEFORE_IGNORED {
        let (task, socket) = dial(
            &s,
            &c.key,
            &format!("192.168.1.40:{}", 50000 + i),
            stop.clone(),
        )
        .await;
        let mut socket = socket.expect("a key that may log gets through TLS");
        assert_eq!(
            hello(&mut socket, VERSIONS).await,
            json!({"type":"refused","reason":"remoteOff"})
        );
        let _ = tokio::time::timeout(Duration::from_secs(3), task).await;
    }
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50100", stop).await;
    let mut socket = socket.expect("the address was ignored after the computer's own hellos");
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    assert!(matches!(
        decode_to_client(&heard(&mut socket).await.unwrap()),
        Ok(ToClient::Welcome { .. })
    ));
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ A KEY NEITHER LIST HOLDS, AT THE LOG: with the pairing window open, TLS takes an unknown key
/// for the pairing; its log open is refused and COUNTED against its address, as any failed
/// handshake. CONTROL: a computer that may operate but no longer log is told, and not counted.
#[tokio::test(flavor = "multi_thread")]
async fn an_unknown_keys_log_open_is_counted() {
    let s = shack(home());
    let dir = home_on(&s);
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    book.open(Instant::now(), 0).unwrap();
    let stranger = Computer::new();
    let (_stop, stop) = watch::channel(false);
    for i in 0..FAILURES_BEFORE_IGNORED {
        let (task, socket) = dial(
            &s,
            &stranger.key,
            &format!("192.168.1.41:{}", 50000 + i),
            stop.clone(),
        )
        .await;
        if let Ok(mut socket) = socket {
            send(&mut socket, log_open()).await;
            let _ = tokio::time::timeout(Duration::from_secs(2), socket.next()).await;
        }
        let _ = tokio::time::timeout(Duration::from_secs(3), task).await;
    }
    assert!(
        s.shared
            .gate
            .admit("192.168.1.41".parse().unwrap(), Instant::now())
            .is_err(),
        "an unknown key's log opens were never counted"
    );
    // CONTROL: operate, not log: told, and its address still admitted after as many.
    let c = logger(&s);
    book.grant(&c.device, Role::Operate).unwrap();
    assert!(book.drop_role(&c.device, Role::Log));
    for i in 0..FAILURES_BEFORE_IGNORED {
        let (task, socket) = dial(
            &s,
            &c.key,
            &format!("192.168.1.42:{}", 50000 + i),
            stop.clone(),
        )
        .await;
        let mut socket = socket.unwrap();
        send(&mut socket, log_open()).await;
        assert_eq!(
            next(&mut socket).await,
            json!({"type":"refused","reason":"notLogging"})
        );
        let _ = tokio::time::timeout(Duration::from_secs(3), task).await;
    }
    assert!(s
        .shared
        .gate
        .admit("192.168.1.42".parse().unwrap(), Instant::now())
        .is_ok());
    let _ = std::fs::remove_dir_all(dir);
}

/// ★ A CONNECTION-LEVEL REFUSAL REACHES THE LANE TYPED: a computer that may operate but no longer
/// log opens its log; the station tells it "notLogging" before any log message, and the road hands
/// the lane that refusal as the lane's own (so it waits its refusal wait and the screen says why),
/// not a bare close.
#[tokio::test(flavor = "multi_thread")]
async fn the_road_hands_the_lane_a_refusal_by_name() {
    let Some(address) = own_private_address() else {
        eprintln!("skipped: this box has no private IPv4 address of its own to listen on");
        return;
    };
    let network = Network::new(address, 32).unwrap();
    let s = shack(network);
    let dir = home_on(&s);
    let c = logger(&s);
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    book.grant(&c.device, Role::Operate).unwrap();
    assert!(book.drop_role(&c.device, Role::Log));
    let scratch = Scratch::new();
    let lan = switch_for(&s, &scratch, Arc::new(move |_| only(Ok(network))), book);
    let at = SocketAddr::new(address.into(), free_port(address));
    lan.turn_on(None, Some(at.port())).unwrap();
    lan.serve_log(true);
    eventually(&lan, "Remote and the log never ran the listener", |st| {
        st.on && st.log && st.listening.as_deref() == Some(at.to_string().as_str())
    })
    .await;
    let record = crate::remote_service::vault::PairedStation {
        station_id: STATION.into(),
        device_id: c.device.clone(),
        station_key: s.public_key.clone(),
        pkcs8: c.key.clone(),
        addresses: vec![at.to_string()],
    };
    let answer = tokio::task::spawn_blocking(move || {
        use tempo_app::sharelog::client::Road;
        let mut road =
            crate::lan_client::log_road::LogRoad::new(record, nothing_found(), Arc::new(|_| {}))
                .unwrap();
        let mut frames = road.connect().expect("the road opens");
        let _ = frames.send(&lane_open());
        let answer = frames.recv(Duration::from_secs(5));
        drop(frames);
        drop(road);
        answer
    })
    .await
    .unwrap();
    let answer = answer
        .expect("the lane heard a refusal, not a closed road")
        .expect("the lane heard a refusal in time");
    assert_eq!(
        decode_to_client(&answer),
        Ok(ToClient::Refused {
            reason: tempo_core::logbook::share_wire::LaneRefusal::NotLogging
        })
    );
    let _ = std::fs::remove_dir_all(dir);
}
