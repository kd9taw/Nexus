//! A whole mail session over a real socket, against a mock CMS on loopback.
//!
//! ⚠️ **The mock is built from the same reading of the protocol as the client, so this proves the
//! two halves of Nexus agree and that the socket, the driver and the folders are joined correctly.
//! It says nothing about a real CMS.** What a real one does is the operator's live capture.
//!
//! The mock does the checks a server has to: it recomputes the `F>` checksum, the `;PR:` response
//! and the EOT sum, and unpacks what it was sent. It reads with a timeout, so a session where each
//! side waits for the other fails here rather than hanging the suite.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use tempo_app::winlink::Driver;
use tempo_core::winlink::compose::{build, Draft};
use tempo_core::winlink::fbb::{self, Frame, Framer};
use tempo_core::winlink::message::{assemble_b2, parse_b2, Message};
use tempo_core::winlink::outbox::{self, DECLINED_DIR, OUTBOX_DIR, SENT_DIR};
use tempo_core::winlink::{lzhuf, restore, secure, ClientConfig};
use tempo_net::wl2k::{self, Login, Outcome, SessionState, CMS_TELNET_PASSWORD};

const PASSWORD: &str = "NOT-A-REAL-PASSWORD";
const CHALLENGE: &str = "41913235";

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("wl-mockcms-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn draft(subject: &str) -> Draft {
    Draft {
        from: "N0CALL".into(),
        to: vec!["W1AW".into()],
        cc: Vec::new(),
        subject: subject.into(),
        body: "Testing one two three.\n73".into(),
        attachments: Vec::new(),
    }
}

fn queue(root: &Path, mid: &[u8], subject: &str) -> Message {
    let msg = build(&draft(subject), mid.to_vec(), 1_700_000_000).unwrap();
    outbox::open(root).queue(&msg, 1_700_000_000).unwrap();
    msg
}

fn mids(root: &Path) -> Vec<String> {
    restore::restore(root)
        .unwrap()
        .index
        .entries
        .into_iter()
        .map(|e| String::from_utf8_lossy(&e.mid).into_owned())
        .collect()
}

/// The server's half of one connection.
struct Peer {
    stream: TcpStream,
}

impl Peer {
    fn say(&mut self, bytes: &[u8]) {
        self.stream.write_all(bytes).unwrap();
    }

    /// One CR-terminated line, without the CR. A timeout panics, which is the deadlock detector.
    fn line(&mut self) -> Vec<u8> {
        let mut line = Vec::new();
        let mut byte = [0u8; 1];
        loop {
            let n = self.stream.read(&mut byte).expect("the client went quiet");
            assert_ne!(n, 0, "the client closed while the server waited for a line");
            if byte[0] == b'\r' {
                return line;
            }
            line.push(byte[0]);
        }
    }

    /// The telnet doorway and the greeting, then every line of the client's first block up to and
    /// including its turn: `F> HH` or `FF`. Checks the login on the way.
    fn accept_login(&mut self) -> Vec<Vec<u8>> {
        self.say(b"Welcome to the mock CMS\r\nCallsign :");
        assert_eq!(self.line(), b"N0CALL");
        self.say(b"\r\nPassword :");
        assert_eq!(self.line(), CMS_TELNET_PASSWORD.as_bytes());
        self.say(format!("[WL2K-5.0-B2FWIHJM$]\r;PQ: {CHALLENGE}\r").as_bytes());
        let mut block = Vec::new();
        loop {
            let line = self.line();
            let end = line == b"FF" || line.starts_with(b"F>");
            block.push(line);
            if end {
                break;
            }
        }
        let want = secure::pr_response(CHALLENGE.as_bytes(), PASSWORD.as_bytes());
        let pr: Vec<u8> = [b";PR: ".as_slice(), want.as_slice()].concat();
        assert!(block.contains(&pr), "wrong login response: {block:?}");
        assert!(
            block.iter().any(|l| l == b"[Nexus-1.1-B2FHM$]"),
            "the SID is not our own: {block:?}"
        );
        block
    }

    /// Checks the `F>` closing a block against the `FC` lines in it, and returns those lines.
    fn proposals(block: &[Vec<u8>]) -> Vec<Vec<u8>> {
        let lines: Vec<Vec<u8>> = block
            .iter()
            .filter(|l| l.starts_with(b"FC "))
            .cloned()
            .collect();
        let mut wire = Vec::new();
        for line in &lines {
            wire.extend_from_slice(line);
            wire.push(b'\r');
        }
        let close = block.last().expect("a block has a last line");
        let want = format!("F> {:02X}", fbb::fb_checksum(&wire));
        assert_eq!(close, want.as_bytes(), "the block's checksum is wrong");
        lines
    }

    /// One transfer through the real framer, unpacked and checked against its proposal.
    fn read_transfer(&mut self, proposal: &[u8]) -> Message {
        let parsed = fbb::parse_proposal(proposal).unwrap();
        let mut framer = Framer::new();
        let mut image = Vec::new();
        let mut byte = [0u8; 1];
        'transfer: loop {
            let n = self.stream.read(&mut byte).expect("the transfer stalled");
            assert_ne!(n, 0, "the client closed in the middle of a transfer");
            for frame in framer.feed(&byte).expect("the framing is wrong") {
                match frame {
                    Frame::Data(data) => image.extend_from_slice(&data),
                    Frame::Eot => break 'transfer,
                    Frame::Header(_) => {}
                }
            }
        }
        assert_eq!(image.len() as u32, parsed.c_size);
        let plain = lzhuf::decompress(&image).unwrap();
        assert_eq!(plain.len() as u32, parsed.u_size);
        parse_b2(&plain).unwrap()
    }

    /// Offers one message and waits for the client's `FS` line.
    fn offer(&mut self, msg: &Message) -> (Vec<u8>, Vec<u8>) {
        let plain = assemble_b2(msg).unwrap();
        let image = lzhuf::compress(&plain);
        let line = fbb::proposal_line(&msg.mid, plain.len() as u32, image.len() as u32);
        self.say(&line);
        self.say(format!("F> {:02X}\r", fbb::fb_checksum(&line)).as_bytes());
        (self.line(), image)
    }
}

/// Runs one client session against `server`, and returns how it ended and what the server saw.
fn session<T: Send + 'static>(
    root: &Path,
    server: impl FnOnce(&mut Peer) -> T + Send + 'static,
) -> (Outcome, T, tempo_app::winlink::SessionLog) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let mut peer = Peer { stream };
        server(&mut peer)
    });
    let cfg = ClientConfig {
        callsign: "N0CALL".into(),
        password: PASSWORD.into(),
    };
    let mut driver = Driver::new(&cfg, root, || 1_700_000_500).unwrap();
    let stop = AtomicBool::new(false);
    let state = SessionState::default();
    let outcome = wl2k::run(
        "127.0.0.1",
        port,
        Login::new(&cfg.callsign, CMS_TELNET_PASSWORD),
        &mut driver,
        &stop,
        &state,
        None,
    );
    let seen = match handle.join() {
        Ok(seen) => seen,
        Err(panic) => std::panic::resume_unwind(panic),
    };
    (outcome, seen, driver.log().clone())
}

#[test]
fn mail_crosses_both_ways_and_lands_in_the_right_folders() {
    let root = tmp("both");
    let outgoing = queue(&root, b"OUTMID000001", "Going out");
    let incoming = build(&draft("Coming in"), b"INMID0000001".to_vec(), 0).unwrap();

    let expected = outgoing.clone();
    let inbound = incoming.clone();
    let (outcome, _, log) = session(&root, move |peer| {
        let block = peer.accept_login();
        let lines = Peer::proposals(&block);
        assert_eq!(lines.len(), 1, "{block:?}");
        peer.say(b"FS +\r");
        assert_eq!(peer.read_transfer(&lines[0]), expected);

        // The server's turn, which is also its acknowledgement.
        let (answer, image) = peer.offer(&inbound);
        assert_eq!(answer, b"FS +");
        let mut soh = vec![0x01u8, 0];
        soh.extend_from_slice(b"Coming in\x000\x00");
        soh[1] = (soh.len() - 2) as u8;
        peer.say(&soh);
        for block in image.chunks(250) {
            peer.say(&[0x02, block.len() as u8]);
            peer.say(block);
        }
        let sum = image.iter().fold(0u8, |a, b| a.wrapping_add(*b));
        peer.say(&[0x04, 0u8.wrapping_sub(sum)]);

        // The client's turn. It has nothing, so it says so, and the session can end.
        assert_eq!(peer.line(), b"FF");
        peer.say(b"FQ\r");
    });

    assert_eq!(outcome, Outcome::Complete, "traces: {:?}", log.traces());
    assert_eq!(log.failed(), None);
    assert_eq!((log.sent(), log.stored(), log.declined()), (1, 1, 0));
    assert!(
        mids(&root.join(OUTBOX_DIR)).is_empty(),
        "it is still queued"
    );
    assert_eq!(mids(&root.join(SENT_DIR)), ["OUTMID000001"]);
    assert_eq!(mids(&root), ["INMID0000001"]);
    let _ = std::fs::remove_dir_all(&root);
}

/// Attachments cross both ways unchanged: what the operator attached reaches the server byte for
/// byte, what the server sends is filed byte for byte, and the copy under Sent is the same again.
#[test]
fn attachments_cross_both_ways_byte_for_byte() {
    use tempo_core::winlink::mailbox;
    use tempo_core::winlink::message::Attachment;
    let root = tmp("attach");
    // Every byte value, and a run that does not compress, so neither LZHUF nor the framing can
    // smooth anything over.
    let mut noise = Vec::with_capacity(30_000);
    let mut x = 0x2545_f491_u32;
    for _ in 0..30_000 {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        noise.push(x as u8);
    }
    let files = vec![
        Attachment {
            name: b"photo 1.jpg".to_vec(),
            data: noise,
        },
        Attachment {
            name: b"all-bytes.bin".to_vec(),
            data: (0..=255u8).cycle().take(1_000).collect(),
        },
    ];
    let outgoing = build(
        &Draft {
            attachments: files.clone(),
            ..draft("Pictures going out")
        },
        b"OUTMID000002".to_vec(),
        1_700_000_000,
    )
    .unwrap();
    outbox::open(&root).queue(&outgoing, 1_700_000_000).unwrap();
    let incoming = build(
        &Draft {
            attachments: files.iter().rev().cloned().collect(),
            ..draft("Pictures coming in")
        },
        b"INMID0000002".to_vec(),
        0,
    )
    .unwrap();

    let inbound = incoming.clone();
    let (outcome, seen, log) = session(&root, move |peer| {
        let block = peer.accept_login();
        let lines = Peer::proposals(&block);
        assert_eq!(lines.len(), 1, "{block:?}");
        peer.say(b"FS +\r");
        let got = peer.read_transfer(&lines[0]);

        let (answer, image) = peer.offer(&inbound);
        assert_eq!(answer, b"FS +");
        let mut soh = vec![0x01u8, 0];
        soh.extend_from_slice(b"Pictures coming in\x000\x00");
        soh[1] = (soh.len() - 2) as u8;
        peer.say(&soh);
        for block in image.chunks(250) {
            peer.say(&[0x02, block.len() as u8]);
            peer.say(block);
        }
        let sum = image.iter().fold(0u8, |a, b| a.wrapping_add(*b));
        peer.say(&[0x04, 0u8.wrapping_sub(sum)]);
        assert_eq!(peer.line(), b"FF");
        peer.say(b"FQ\r");
        got
    });

    assert_eq!(outcome, Outcome::Complete, "traces: {:?}", log.traces());
    assert_eq!((log.sent(), log.stored()), (1, 1));
    assert_eq!(seen.attachments, files, "what the server received");
    let filed = |dir: &Path, mid: &[u8]| {
        parse_b2(&mailbox::open(dir).read(mid).unwrap())
            .unwrap()
            .attachments
    };
    assert_eq!(filed(&root.join(SENT_DIR), b"OUTMID000002"), files, "Sent");
    assert_eq!(
        filed(&root, b"INMID0000002"),
        incoming.attachments,
        "Inbox"
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// The deadlock the first version of this engine had: with nothing to send, it took the server's
/// mail and then waited, while the server waited for its turn to end.
#[test]
fn collecting_mail_with_nothing_to_send_finishes() {
    let root = tmp("collect");
    let incoming = build(&draft("Coming in"), b"INMID0000001".to_vec(), 0).unwrap();
    let (outcome, _, log) = session(&root, move |peer| {
        let block = peer.accept_login();
        assert_eq!(block.last().unwrap(), b"FF", "{block:?}");
        let (answer, image) = peer.offer(&incoming);
        assert_eq!(answer, b"FS +");
        peer.say(&[0x01, 4, b'T', 0, b'0', 0]);
        for block in image.chunks(250) {
            peer.say(&[0x02, block.len() as u8]);
            peer.say(block);
        }
        let sum = image.iter().fold(0u8, |a, b| a.wrapping_add(*b));
        peer.say(&[0x04, 0u8.wrapping_sub(sum)]);
        assert_eq!(peer.line(), b"FF", "the client did not take its turn");
        peer.say(b"FQ\r");
    });
    assert_eq!(outcome, Outcome::Complete, "traces: {:?}", log.traces());
    assert_eq!(log.stored(), 1);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn an_empty_session_on_both_sides_ends_cleanly_and_stores_nothing() {
    let root = tmp("empty");
    let (outcome, _, log) = session(&root, |peer| {
        let block = peer.accept_login();
        assert_eq!(block.last().unwrap(), b"FF");
        peer.say(b"FF\r");
        assert_eq!(peer.line(), b"FQ");
    });
    assert_eq!(outcome, Outcome::Complete, "traces: {:?}", log.traces());
    assert_eq!((log.sent(), log.stored()), (0, 0));
    let _ = std::fs::remove_dir_all(&root);
}

/// Delivered mail must never read as refused. The server takes the message and the socket goes
/// before it can say so, so nobody on this side knows whether it arrived. It is held apart as
/// unconfirmed, and next time it is offered under the same MID. A server that says it already has
/// it is confirming delivery of the very message we sent it, so that files under Sent.
#[test]
fn a_message_taken_before_a_drop_is_unconfirmed_and_then_sent_never_declined() {
    let root = tmp("drop");
    queue(&root, b"OUTMID000001", "Going out");
    let (outcome, _, log) = session(&root, |peer| {
        let block = peer.accept_login();
        let lines = Peer::proposals(&block);
        peer.say(b"FS +\r");
        peer.read_transfer(&lines[0]);
    });
    assert_eq!(outcome, Outcome::PeerClosed, "traces: {:?}", log.traces());
    assert_eq!(log.sent(), 0, "nothing has confirmed it");
    assert_eq!(mids(&root.join("unconfirmed")), ["OUTMID000001"]);
    assert!(
        mids(&root.join(OUTBOX_DIR)).is_empty(),
        "it is not simply waiting to go"
    );
    assert!(mids(&root.join(SENT_DIR)).is_empty());
    assert!(mids(&root.join(DECLINED_DIR)).is_empty());

    let (outcome, _, log) = session(&root, |peer| {
        let block = peer.accept_login();
        assert_eq!(Peer::proposals(&block).len(), 1, "it was not offered again");
        peer.say(b"FS -\r");
        peer.say(b"FF\r");
        assert_eq!(peer.line(), b"FQ");
    });
    assert_eq!(outcome, Outcome::Complete, "traces: {:?}", log.traces());
    assert_eq!((log.sent(), log.declined()), (1, 0));
    assert!(mids(&root.join("unconfirmed")).is_empty());
    assert_eq!(mids(&root.join(SENT_DIR)), ["OUTMID000001"]);
    assert!(
        mids(&root.join(DECLINED_DIR)).is_empty(),
        "delivered mail was filed as refused"
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// The other answer to the same re-offer: the server does not have it, so it crosses again under
/// the same MID, and only the server's next line makes it sent.
#[test]
fn a_message_the_server_never_got_goes_again_under_the_same_mid() {
    let root = tmp("resend");
    let msg = queue(&root, b"OUTMID000001", "Going out");
    session(&root, |peer| {
        let block = peer.accept_login();
        let lines = Peer::proposals(&block);
        peer.say(b"FS +\r");
        peer.read_transfer(&lines[0]);
    });
    let (outcome, _, log) = session(&root, move |peer| {
        let block = peer.accept_login();
        let lines = Peer::proposals(&block);
        peer.say(b"FS +\r");
        assert_eq!(peer.read_transfer(&lines[0]), msg, "not the same message");
        peer.say(b"FF\r");
        assert_eq!(peer.line(), b"FQ");
    });
    assert_eq!(outcome, Outcome::Complete, "traces: {:?}", log.traces());
    assert_eq!(log.sent(), 1);
    assert!(mids(&root.join("unconfirmed")).is_empty());
    assert_eq!(mids(&root.join(SENT_DIR)), ["OUTMID000001"]);
    let _ = std::fs::remove_dir_all(&root);
}

/// A drop before the server has even answered our proposals: nothing crossed, so it is still just
/// waiting to go. "Unconfirmed" must mean what it says.
#[test]
fn a_drop_before_the_transfer_leaves_the_message_in_the_outbox() {
    let root = tmp("early");
    queue(&root, b"OUTMID000001", "Going out");
    session(&root, |peer| {
        peer.accept_login();
    });
    assert_eq!(mids(&root.join(OUTBOX_DIR)), ["OUTMID000001"]);
    assert!(mids(&root.join("unconfirmed")).is_empty());
    let _ = std::fs::remove_dir_all(&root);
}

/// `-` on a message we never sent cannot be our delivery, and `R` is a refusal whatever went
/// before. Those two, and only those, file under Declined.
#[test]
fn only_a_real_refusal_files_under_declined() {
    let root = tmp("refusal");
    queue(&root, b"OUTMID000001", "Never crossed");
    queue(&root, b"OUTMID000002", "Refused outright");
    let (_, _, log) = session(&root, |peer| {
        let block = peer.accept_login();
        assert_eq!(Peer::proposals(&block).len(), 2);
        peer.say(b"FS -R\r");
        peer.say(b"FF\r");
        assert_eq!(peer.line(), b"FQ");
    });
    assert_eq!((log.sent(), log.declined()), (0, 2));
    let mut declined = mids(&root.join(DECLINED_DIR));
    declined.sort();
    assert_eq!(declined, ["OUTMID000001", "OUTMID000002"]);

    // R after a drop: we sent it and the server says no. That is a refusal, not a delivery.
    let root2 = tmp("refusal2");
    queue(&root2, b"OUTMID000003", "Sent, then refused");
    session(&root2, |peer| {
        let block = peer.accept_login();
        let lines = Peer::proposals(&block);
        peer.say(b"FS +\r");
        peer.read_transfer(&lines[0]);
    });
    let (_, _, log) = session(&root2, |peer| {
        peer.accept_login();
        peer.say(b"FS R\r");
        peer.say(b"FF\r");
        assert_eq!(peer.line(), b"FQ");
    });
    assert_eq!((log.sent(), log.declined()), (0, 1));
    assert_eq!(mids(&root2.join(DECLINED_DIR)), ["OUTMID000003"]);
    assert!(mids(&root2.join(SENT_DIR)).is_empty());
    let _ = std::fs::remove_dir_all(&root);
    let _ = std::fs::remove_dir_all(&root2);
}

#[test]
fn a_server_that_refuses_the_login_costs_no_mail_and_says_why_in_the_session_log() {
    let root = tmp("refused");
    queue(&root, b"OUTMID000001", "Going out");
    let (outcome, _, log) = session(&root, |peer| {
        peer.accept_login();
        peer.say(b"*** Secure login failed\r");
    });
    assert_eq!(outcome, Outcome::PeerClosed);
    assert!(
        log.failed()
            .is_some_and(|f| f.contains("Secure login failed")),
        "the server's own words are the operator's only clue, so they are the failure: {:?}",
        log.traces()
    );
    assert!(
        !log.traces().iter().any(|t| t.contains("ignored")),
        "a refusal is not something to call ignored: {:?}",
        log.traces()
    );
    assert_eq!(mids(&root.join(OUTBOX_DIR)), ["OUTMID000001"]);
    assert!(
        !log.traces().iter().any(|t| t.contains(PASSWORD)),
        "the password reached a trace"
    );
    let _ = std::fs::remove_dir_all(&root);
}
