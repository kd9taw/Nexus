//! The Mail screen's backend for a real browser, against a mock server, for `ui/probe/mail-probe.mjs`.
//!
//! `cargo run -p tempo-app --example mail_harness -- <http-port> <data-dir>`
//!
//! A small HTTP endpoint answers the same commands `src-tauri` does, through the real driver, folders
//! and socket code. The server at the far end is the mock inside this file, on loopback. **It never
//! connects anywhere else, and it says nothing about a real server**: the mock is one reading of the
//! protocol, the same reading as the client. The password is held in memory and is a test string.
//!
//! `harness_scenario {name}` picks what the mock does with the next session's mail: `normal` takes it,
//! `drop` takes one message and closes the socket, `held` answers `-`, and `refuse` answers `R`.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tempo_app::dto::{winlink_attachment_list, WinlinkMessage, WinlinkRow, WinlinkSession};
use tempo_app::winlink::{Driver, SessionLog};
use tempo_core::winlink::compose::{self, Draft};
use tempo_core::winlink::fbb::{self, Frame, Framer};
use tempo_core::winlink::message::{assemble_b2, parse_b2, Message};
use tempo_core::winlink::{
    contacts, drafts, lzhuf, mailbox, outbox, restore, secure, ClientConfig,
};
use tempo_net::wl2k::{self, ByteSession, Login, Outcome, SessionState, CMS_TELNET_PASSWORD};

const GOOD_PASSWORD: &str = "NOT-A-REAL-PASSWORD";
const CHALLENGE: &str = "41913235";

/// Everything the commands share.
struct World {
    root: PathBuf,
    cms_port: u16,
    password: Mutex<Option<String>>,
    scenario: Mutex<String>,
    waiting: Mutex<Vec<Message>>,
    session: Mutex<Option<Live>>,
}

/// One running or finished session.
struct Live {
    stop: Arc<AtomicBool>,
    state: Arc<SessionState>,
    log: Arc<Mutex<SessionLog>>,
    outcome: Arc<Mutex<Option<String>>>,
}

/// The driver, mirroring its log after each chunk as `src-tauri` does.
struct Mirrored {
    inner: Driver,
    log: Arc<Mutex<SessionLog>>,
}

impl ByteSession for Mirrored {
    fn feed(&mut self, chunk: &[u8]) -> Vec<Vec<u8>> {
        let out = self.inner.feed(chunk);
        self.inner.log().mirror_into(&mut self.log.lock().unwrap());
        out
    }
    fn wants_close(&self) -> bool {
        self.inner.wants_close()
    }
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

fn rows(root: &Path) -> Result<Value, String> {
    let state = restore::restore(root).map_err(|e| e.to_string())?;
    let mut rows: Vec<WinlinkRow> = state
        .index
        .entries
        .iter()
        .map(|e| WinlinkRow {
            mid: text(&e.mid),
            from: text(&e.from),
            to: e.to.iter().map(|t| text(t)).collect(),
            subject: text(&e.subject),
            date: text(&e.date),
            body_len: e.body_len,
            attachments: e.attachments.iter().map(|a| text(a)).collect(),
            blob_len: e.blob_len,
            parsed: e.parsed,
            arrived_unix: state.arrived.get(&e.mid).copied(),
            unread: state.unread.contains(&e.mid),
            folder: None,
        })
        .collect();
    rows.sort_by(|a, b| b.arrived_unix.cmp(&a.arrived_unix));
    Ok(json!(rows))
}

fn read_message(root: &Path, mid: &str) -> Result<Value, String> {
    let blob = mailbox::open(root)
        .read(mid.as_bytes())
        .map_err(|e| e.to_string())?;
    let msg = parse_b2(&blob).map_err(|e| format!("{e:?}"))?;
    Ok(json!(WinlinkMessage {
        mid: text(&msg.mid),
        headers: msg
            .headers
            .iter()
            .map(|(n, v)| (text(n), text(v)))
            .collect(),
        body: text(&msg.body),
        attachments: winlink_attachment_list(&msg),
        attachments_total: msg.attachments.len(),
    }))
}

fn arg<'a>(args: &'a Value, name: &str) -> &'a str {
    args.get(name).and_then(Value::as_str).unwrap_or("")
}

fn list(args: &Value, name: &str) -> Vec<String> {
    args.get(name)
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default()
}

fn connect(world: &Arc<World>, callsign: &str) -> Result<Value, String> {
    let password = world
        .password
        .lock()
        .unwrap()
        .clone()
        .ok_or("no Winlink password is saved")?;
    let mut slot = world.session.lock().unwrap();
    if let Some(live) = slot.as_ref() {
        if live.outcome.lock().unwrap().is_none() {
            return Err("a Winlink session is already running".into());
        }
    }
    let cfg = ClientConfig {
        callsign: callsign.to_string(),
        password,
    };
    let driver = Driver::new(&cfg, &world.root, now).map_err(|e| e.to_string())?;
    let live = Live {
        stop: Arc::new(AtomicBool::new(false)),
        state: Arc::new(SessionState::default()),
        log: Arc::new(Mutex::new(SessionLog::default())),
        outcome: Arc::new(Mutex::new(None)),
    };
    let (stop, state, log, outcome) = (
        live.stop.clone(),
        live.state.clone(),
        live.log.clone(),
        live.outcome.clone(),
    );
    let port = world.cms_port;
    std::thread::spawn(move || {
        let mut session = Mirrored {
            inner: driver,
            log: log.clone(),
        };
        let result = wl2k::run(
            "127.0.0.1",
            port,
            Login::new(&cfg.callsign, CMS_TELNET_PASSWORD),
            &mut session,
            &stop,
            &state,
            None,
        );
        session.inner.log().mirror_into(&mut log.lock().unwrap());
        let token = match result {
            Outcome::Complete => "complete",
            Outcome::Stopped => "stopped",
            Outcome::PeerClosed => "peerClosed",
            Outcome::Io(why) => {
                log.lock()
                    .unwrap()
                    .trace(format!("connection ended: {why}"));
                "io"
            }
        };
        *outcome.lock().unwrap() = Some(token.to_string());
    });
    *slot = Some(live);
    Ok(Value::Null)
}

fn status(world: &World) -> Value {
    let slot = world.session.lock().unwrap();
    let Some(f) = slot.as_ref() else {
        return json!(WinlinkSession::default());
    };
    let log = f.log.lock().unwrap();
    let outcome = f.outcome.lock().unwrap().clone();
    json!(WinlinkSession {
        running: outcome.is_none(),
        connected: f.state.connected.load(Ordering::Relaxed),
        logged_in: f.state.logged_in.load(Ordering::Relaxed),
        bytes_in: f.state.bytes_in.load(Ordering::Relaxed),
        bytes_out: f.state.bytes_out.load(Ordering::Relaxed),
        last_byte_unix: f.state.last_byte_unix.load(Ordering::Relaxed),
        received: log.received().iter().map(|m| text(m)).collect(),
        sent: log.sent(),
        declined: log.declined(),
        unconfirmed: log.unconfirmed(),
        traces: log.traces().to_vec(),
        outcome,
        failed: log.failed().map(str::to_owned),
    })
}

fn command(world: &Arc<World>, cmd: &str, args: &Value) -> Result<Value, String> {
    let folder = || {
        let name = arg(args, "folder");
        match name {
            outbox::OUTBOX_DIR
            | outbox::UNCONFIRMED_DIR
            | outbox::SENT_DIR
            | outbox::DECLINED_DIR => Ok(world.root.join(name)),
            _ => Err("that is not a Winlink folder".to_string()),
        }
    };
    match cmd {
        "harness_scenario" => {
            *world.scenario.lock().unwrap() = arg(args, "name").to_string();
            Ok(Value::Null)
        }
        "get_credentials_status" => Ok(json!([{
            "id": "winlink",
            "connector": "Winlink",
            "stored": world.password.lock().unwrap().is_some(),
            "identity": "N0CALL",
            "uploads": false,
            "enabled": true,
        }])),
        "set_winlink_password" => {
            *world.password.lock().unwrap() = Some(arg(args, "password").to_string());
            Ok(Value::Null)
        }
        "clear_winlink_password" => {
            *world.password.lock().unwrap() = None;
            Ok(Value::Null)
        }
        "winlink_mailbox_list" => rows(&world.root),
        "winlink_folder_list" => rows(&folder()?),
        "winlink_message" => read_message(&world.root, arg(args, "mid")),
        "winlink_folder_message" => read_message(&folder()?, arg(args, "mid")),
        "winlink_mark_read" => tempo_core::winlink::journal::open(&world.root)
            .append(&tempo_core::winlink::journal::Event::Read {
                mid: arg(args, "mid").as_bytes().to_vec(),
                at: now(),
            })
            .map(|()| Value::Null)
            .map_err(|e| e.to_string()),
        "winlink_compose" => {
            let draft = Draft {
                from: arg(args, "callsign").to_string(),
                to: list(args, "to"),
                cc: list(args, "cc"),
                subject: arg(args, "subject").to_string(),
                body: arg(args, "body").to_string(),
                attachments: Vec::new(),
            };
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos());
            let mid = compose::new_mid(&draft.from, nanos, 0);
            let msg = compose::build(&draft, mid, now()).map_err(|e| e.token().to_string())?;
            outbox::open(&world.root)
                .queue(&msg, now())
                .map_err(|_| "outboxWrite".to_string())?;
            Ok(json!(text(&msg.mid)))
        }
        "winlink_contacts" => contacts::open(&world.root)
            .load()
            .map(|b| json!(b))
            .map_err(|e| e.to_string()),
        "winlink_draft" => drafts::open(&world.root)
            .load()
            .map(|d| json!(d))
            .map_err(|e| e.to_string()),
        "winlink_draft_save" => {
            let text = serde_json::from_value(args["draft"].clone()).map_err(|e| e.to_string())?;
            let files: Option<Vec<drafts::MailFile>> =
                serde_json::from_value(args["files"].clone()).map_err(|e| e.to_string())?;
            drafts::open(&world.root)
                .keep(&text, files.as_deref())
                .map(|()| Value::Null)
                .map_err(|e| e.to_string())
        }
        "winlink_draft_remove" => drafts::open(&world.root)
            .remove()
            .map(|()| Value::Null)
            .map_err(|e| e.to_string()),
        "winlink_outbox_cancel" => outbox::open(&world.root)
            .cancel(arg(args, "mid").as_bytes())
            .map(|()| Value::Null)
            .map_err(|e| e.to_string()),
        "winlink_connect" => connect(world, arg(args, "callsign")),
        "winlink_session_status" => Ok(status(world)),
        "winlink_disconnect" => {
            if let Some(live) = world.session.lock().unwrap().as_ref() {
                live.stop.store(true, Ordering::SeqCst);
            }
            Ok(Value::Null)
        }
        _ => Err(format!("{cmd} is not answered by the mail harness")),
    }
}

/// One CR-terminated line from the client, or `None` once it has gone.
fn line(stream: &mut TcpStream) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        if stream.read(&mut byte).ok()? == 0 {
            return None;
        }
        if byte[0] == b'\r' {
            return Some(out);
        }
        out.push(byte[0]);
    }
}

/// One whole transfer from the client, read through the real framer.
fn read_transfer(stream: &mut TcpStream) -> Option<Vec<u8>> {
    let mut framer = Framer::new();
    let mut image = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        if stream.read(&mut byte).ok()? == 0 {
            return None;
        }
        for frame in framer.feed(&byte).ok()? {
            match frame {
                Frame::Data(data) => image.extend_from_slice(&data),
                Frame::Eot => return Some(image),
                Frame::Header(_) => {}
            }
        }
    }
}

/// The mock server's half of one session.
fn serve(world: &World, mut s: TcpStream) -> Option<()> {
    s.set_read_timeout(Some(Duration::from_secs(30))).ok()?;
    s.write_all(b"Mock server, not Winlink\r\nCallsign :")
        .ok()?;
    line(&mut s)?;
    s.write_all(b"\r\nPassword :").ok()?;
    line(&mut s)?;
    s.write_all(format!("[WL2K-5.0-B2FWIHJM$]\r;PQ: {CHALLENGE}\r").as_bytes())
        .ok()?;
    let want = secure::pr_response(CHALLENGE.as_bytes(), GOOD_PASSWORD.as_bytes());
    let want: Vec<u8> = [b";PR: ".as_slice(), want.as_slice()].concat();
    let scenario = world.scenario.lock().unwrap().clone();
    let mut checked = false;
    loop {
        let mut proposals = 0;
        let mut client_ff = false;
        loop {
            let l = line(&mut s)?;
            if l.starts_with(b";PR:") {
                if l != want {
                    s.write_all(b"*** Secure login failed - account password does not match.\r")
                        .ok()?;
                    return Some(());
                }
                checked = true;
            }
            if l == b"FQ" {
                return Some(());
            }
            if l.starts_with(b"FC ") {
                proposals += 1;
            }
            if l == b"FF" {
                client_ff = true;
                break;
            }
            if l.starts_with(b"F>") {
                break;
            }
        }
        if !checked {
            return Some(());
        }
        if proposals > 0 {
            let answer = match scenario.as_str() {
                "held" => "-",
                "refuse" => "R",
                _ => "+",
            };
            s.write_all(format!("FS {}\r", answer.repeat(proposals)).as_bytes())
                .ok()?;
            if answer == "+" {
                for _ in 0..proposals {
                    read_transfer(&mut s)?;
                    if scenario == "drop" {
                        return Some(());
                    }
                }
            }
        }
        let waiting = world.waiting.lock().unwrap().pop();
        if let Some(msg) = waiting {
            let plain = assemble_b2(&msg).ok()?;
            let image = lzhuf::compress(&plain);
            let proposal = fbb::proposal_line(&msg.mid, plain.len() as u32, image.len() as u32);
            s.write_all(&proposal).ok()?;
            s.write_all(format!("F> {:02X}\r", fbb::fb_checksum(&proposal)).as_bytes())
                .ok()?;
            if line(&mut s)? == b"FS +" {
                s.write_all(&fbb::frame_transfer(
                    msg.headers.get(b"Subject").unwrap_or_default(),
                    0,
                    &image,
                ))
                .ok()?;
            }
        } else if client_ff {
            s.write_all(b"FQ\r").ok()?;
            return Some(());
        } else {
            s.write_all(b"FF\r").ok()?;
        }
    }
}

fn answer(world: &Arc<World>, mut s: TcpStream) -> std::io::Result<()> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let (head_end, length) = loop {
        let n = s.read(&mut chunk)?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(at) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..at]).to_ascii_lowercase();
            let length = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length:"))
                .and_then(|v| v.trim().parse::<usize>().ok())
                .unwrap_or(0);
            break (at + 4, length);
        }
    };
    while buf.len() < head_end + length {
        let n = s.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let request: Value = serde_json::from_slice(&buf[head_end..]).unwrap_or(Value::Null);
    let cmd = request.get("cmd").and_then(Value::as_str).unwrap_or("");
    let result = command(world, cmd, request.get("args").unwrap_or(&Value::Null));
    let (status, body) = match result {
        Ok(v) => ("200 OK", v),
        Err(why) => ("400 Bad Request", json!(why)),
    };
    let body = body.to_string();
    write!(
        s,
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Headers: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port: u16 = args.get(1).and_then(|p| p.parse().ok()).unwrap_or(8799);
    let root = PathBuf::from(args.get(2).expect("a data directory"));
    let cms = TcpListener::bind("127.0.0.1:0").expect("the mock server's port");
    let incoming = compose::build(
        &Draft {
            from: "W1AW".into(),
            to: vec!["N0CALL".into()],
            cc: Vec::new(),
            subject: "Welcome to the bench".into(),
            body: "A test message from the mock server.\nIt never saw a real network.\n73".into(),
            attachments: Vec::new(),
        },
        b"INCOMING0001".to_vec(),
        now(),
    )
    .expect("a good message");
    let world = Arc::new(World {
        root,
        cms_port: cms.local_addr().unwrap().port(),
        password: Mutex::new(None),
        scenario: Mutex::new("normal".into()),
        waiting: Mutex::new(vec![incoming]),
        session: Mutex::new(None),
    });
    let server_world = world.clone();
    std::thread::spawn(move || {
        for stream in cms.incoming().flatten() {
            let _ = serve(&server_world, stream);
        }
    });
    let http = TcpListener::bind(("127.0.0.1", port)).expect("the harness port");
    println!("mail harness on http://127.0.0.1:{port}");
    for stream in http.incoming().flatten() {
        let world = world.clone();
        std::thread::spawn(move || {
            let _ = answer(&world, stream);
        });
    }
}
