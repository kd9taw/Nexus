//! The shared log lane must never cost Remote anything: a stalled log reader still loses its session
//! when its logging is taken, a computer's refused log opens never lock its own Remote out, a lane
//! that keeps failing is admitted again on its backoff, and an engine held elsewhere never stalls
//! a LAN handshake. Each with its control.
use super::super::book::Role;
use super::*;
use std::time::Duration;
use tempo_app::sharelog::session::{pieces, Joiner};
use tempo_core::logbook::share_wire::{decode_to_client, encode, ToClient, ToHome, LOG_VERSION};

fn home_with_rows(s: &Shack, rows: usize) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "nexus-rvm6-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let mut adif = String::from("<EOH>\n");
    for i in 0..rows {
        let call = format!("K{}AB", i);
        let time = format!("{:02}{:02}{:02}", (i / 3600) % 24, (i / 60) % 60, i % 60);
        let date = format!("202611{:02}", 1 + (i / 86400) % 28);
        adif.push_str(&format!(
            "<CALL:{}>{}<QSO_DATE:8>{}<TIME_ON:6>{}<BAND:3>20m<MODE:3>FT8<FREQ:6>14.074<COMMENT:40>{}<EOR>\n",
            call.len(), call, date, time, "x".repeat(40)
        ));
    }
    std::fs::write(dir.join("log.adi"), adif).unwrap();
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

fn logger(s: &Shack) -> Computer {
    let c = Computer::new();
    let desk = s.shared.desk.as_ref().unwrap();
    desk.book
        .add_as(c.pin, "Op PC 2", &desk.station_id, Role::Log)
        .unwrap();
    c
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

async fn say(socket: &mut Client, message: &[u8]) {
    for piece in pieces(message) {
        socket.send(Message::Binary(piece.into())).await.unwrap();
    }
}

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

/// TCP pair with tiny socket buffers, so a computer that stops reading stalls the station's writes.
async fn tight_pair() -> (tokio::net::TcpStream, tokio::net::TcpStream) {
    let ls = tokio::net::TcpSocket::new_v4().unwrap();
    ls.set_send_buffer_size(4096).unwrap();
    ls.bind("127.0.0.1:0".parse().unwrap()).unwrap();
    let listener = ls.listen(4).unwrap();
    let cs = tokio::net::TcpSocket::new_v4().unwrap();
    cs.set_recv_buffer_size(4096).unwrap();
    let computer = cs.connect(listener.local_addr().unwrap()).await.unwrap();
    let (station, _) = listener.accept().await.unwrap();
    (station, computer)
}

/// ★ A log computer that stops reading while Home's feed is pushing still loses its session when
/// its logging is taken away (and when the listener stops, and after its silence).
#[tokio::test(flavor = "multi_thread")]
async fn a_stalled_reader_still_loses_its_session_when_logging_is_taken() {
    let mut s = shack(home());
    s.shared.log_liveness = (Duration::from_millis(200), Duration::from_millis(800));
    let dir = home_with_rows(&s, 6000);
    let c = logger(&s);
    let (stop_tx, stop) = watch::channel(false);
    let (station, computer) = tight_pair().await;
    let task = tokio::spawn(channel::connection(
        station,
        "192.168.1.40:50000".parse().unwrap(),
        s.shared.clone(),
        stop,
    ));
    let mut socket = open(computer, &c.key, &s.public_key).await.unwrap();
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    let first = heard(&mut socket).await.expect("welcome");
    assert!(matches!(
        decode_to_client(&first),
        Ok(ToClient::Welcome { .. })
    ));
    // Stop reading; let the feed fill the pipe.
    tokio::time::sleep(Duration::from_secs(2)).await;
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    assert!(book.drop_role(&c.device, Role::Log));
    let _ = stop_tx.send(true);
    let ended = tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .is_ok();
    drop(socket);
    let _ = std::fs::remove_dir_all(dir);
    assert!(ended, "a non-reading log computer kept its session (and its place) after its logging was taken, the listener stopped, and 0.8 s drop_after");
}

/// ★ A computer that may operate AND log, whose logging is stopped at the shack, keeps opening
/// its log for a while: each refusal is told and never counted against its address, so its Remote
/// hello from the same address is still welcomed.
#[tokio::test(flavor = "multi_thread")]
async fn refused_log_opens_never_lock_out_the_same_computers_remote() {
    let s = shack(home());
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let c = logger(&s);
    book.grant(&c.device, Role::Operate).unwrap();
    assert!(book.paired(&c.pin).is_some() && book.logs(&c.pin).is_some());
    assert!(book.drop_role(&c.device, Role::Log));
    let (_stop, stop) = watch::channel(false);
    for i in 0..FAILURES_BEFORE_IGNORED {
        let (task, socket) = dial(
            &s,
            &c.key,
            &format!("192.168.1.40:{}", 50000 + i),
            stop.clone(),
        )
        .await;
        if let Ok(mut socket) = socket {
            send(&mut socket, log_open()).await;
            let _ = tokio::time::timeout(Duration::from_secs(2), socket.next()).await;
        }
        let _ = tokio::time::timeout(Duration::from_secs(3), task).await;
    }
    let (_task, socket) = dial(&s, &c.key, "192.168.1.40:50100", stop).await;
    let welcomed = match socket {
        Ok(mut socket) => hello(&mut socket, VERSIONS).await["type"] == "welcome",
        Err(_) => false,
    };
    assert!(
        welcomed,
        "the computer's own refused log opens locked its Remote out (gate ignored its address)"
    );
}

/// ★ A lane whose sessions keep ending — Home stopped sharing with Remote on, its
/// log places full, its versions told — retries on its backoff ([`client::wait_after`], at the
/// shortest jitter), never above the gate's arrival rate for long: it is admitted again once the
/// cause is gone.
#[test]
fn a_lane_retrying_at_its_cadence_is_admitted_again() {
    use tempo_app::sharelog::client;
    let gate = Arc::new(Gate::default());
    let ip: IpAddr = "192.168.1.40".parse().unwrap();
    let mut now = Instant::now();
    let mut admitted_late = false;
    for k in 0..60u32 {
        let ticket = gate.admit(ip, now);
        if k >= 30 && ticket.is_ok() {
            admitted_late = true;
        }
        drop(ticket);
        now += client::wait_after(k, false, 0.75);
    }
    assert!(
        admitted_late,
        "on its backoff the lane is refused for ever: {:?}",
        gate.admit(ip, now).err()
    );
}

/// ★ The engine held elsewhere (a long store attach, any long engine hold) never stalls Remote's
/// LAN sessions: the listener's own runtime, which runs accept and every connection, reads whether
/// this computer is Home without waiting on the engine.
#[tokio::test(flavor = "multi_thread")]
async fn an_engine_hold_never_stalls_remotes_lan_handshake() {
    let Some(address) = own_private_address() else {
        eprintln!("skipped: no private address");
        return;
    };
    let network = Network::new(address, 32).unwrap();
    let s = shack(network);
    let scratch = Scratch::new();
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    let lan = switch_for(&s, &scratch, Arc::new(move |_| only(Ok(network))), book);
    let port = std::net::TcpListener::bind((address, 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let at = SocketAddr::new(address.into(), port);
    lan.turn_on(None, Some(port)).unwrap();
    eventually(&lan, "on", |st| {
        st.on && st.listening.as_deref() == Some(at.to_string().as_str())
    })
    .await;
    // CONTROL: welcomed promptly.
    let t0 = Instant::now();
    let mut ok = open(
        tokio::net::TcpStream::connect(at).await.unwrap(),
        &s.computer.key,
        &s.public_key,
    )
    .await
    .unwrap();
    assert_eq!(hello(&mut ok, VERSIONS).await["type"], "welcome");
    eprintln!("control handshake+hello: {:?}", t0.elapsed());
    drop(ok);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let engine = s.shared.engine.clone();
    let (held_tx, held_rx) = std::sync::mpsc::channel();
    let holder = std::thread::spawn(move || {
        let _g = tempo_app::engine::engine_lock(&engine);
        held_tx.send(()).unwrap();
        std::thread::sleep(Duration::from_secs(4));
    });
    held_rx.recv().unwrap();
    tokio::time::sleep(Duration::from_millis(1300)).await;
    let t1 = Instant::now();
    let attempt = tokio::time::timeout(Duration::from_millis(1500), async {
        let mut socket = open(
            tokio::net::TcpStream::connect(at).await.unwrap(),
            &s.computer.key,
            &s.public_key,
        )
        .await
        .ok()?;
        Some(hello(&mut socket, VERSIONS).await["type"] == "welcome")
    })
    .await;
    let took = t1.elapsed();
    holder.join().unwrap();
    assert_eq!(
        attempt,
        Ok(Some(true)),
        "Remote's LAN handshake stalled behind the engine lock (took {took:?})"
    );
}

/// CONTROL: the same engine hold, the connection driven without supervise (the harness's
/// own runtime): the hello does not itself wait on the engine.
#[tokio::test(flavor = "multi_thread")]
async fn control_hello_needs_no_engine_lock() {
    let s = shack(home());
    let engine = s.shared.engine.clone();
    let (held_tx, held_rx) = std::sync::mpsc::channel();
    let holder = std::thread::spawn(move || {
        let _g = tempo_app::engine::engine_lock(&engine);
        held_tx.send(()).unwrap();
        std::thread::sleep(Duration::from_secs(3));
    });
    held_rx.recv().unwrap();
    let (_stop, stop) = watch::channel(false);
    let attempt = tokio::time::timeout(Duration::from_millis(1500), async {
        let (_task, socket) = dial(&s, &s.computer.key, "192.168.1.41:50000", stop).await;
        Some(hello(&mut socket.ok()?, VERSIONS).await["type"] == "welcome")
    })
    .await;
    holder.join().unwrap();
    assert_eq!(attempt, Ok(Some(true)));
}

/// CONTROL: the same session with the computer reading: taking its logging ends it.
#[tokio::test(flavor = "multi_thread")]
async fn control_a_reading_computer_loses_its_session_when_logging_is_taken() {
    let s = shack(home());
    let dir = home_with_rows(&s, 6000);
    let c = logger(&s);
    let (_stop_tx, stop) = watch::channel(false);
    let (station, computer) = tight_pair().await;
    let task = tokio::spawn(channel::connection(
        station,
        "192.168.1.40:50000".parse().unwrap(),
        s.shared.clone(),
        stop,
    ));
    let mut socket = open(computer, &c.key, &s.public_key).await.unwrap();
    send(&mut socket, log_open()).await;
    say(&mut socket, &lane_open()).await;
    assert!(heard(&mut socket).await.is_some());
    let reader = tokio::spawn(async move { while let Some(Ok(_)) = socket.next().await {} });
    tokio::time::sleep(Duration::from_secs(2)).await;
    let book = s.shared.desk.as_ref().unwrap().book.clone();
    assert!(book.drop_role(&c.device, Role::Log));
    let ended = tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .is_ok();
    reader.abort();
    let _ = std::fs::remove_dir_all(dir);
    assert!(ended, "control: a reading computer kept its session");
}
