//! Pairing a computer with the shack over its own network (the operator's rulings of 2026-10-04,
//! "One press" and "Until revoked"). Making the code at the shack is the approval: a computer that
//! proves it knows the code is paired at once, with no second press, and stays paired until it is
//! removed at the shack.
//!
//! ## The ceremony
//!
//! 1. **At the shack**, Pair a computer opens the window (`Book::open`): a code of sixteen
//!    hexadecimal characters (64 random bits), good for ten minutes and one pairing, and closed by
//!    the third wrong proof.
//! 2. **The computer connects over TLS 1.3.** It has no key of the shack's to pin yet, so for this
//!    one connection it takes the one the shack presents. The shack takes a key no paired computer
//!    holds only while the window is open (`super::tls`), and only into this pairing-only
//!    connection.
//! 3. **Both prove the code** over a transcript T: SHA-256 over [`LABEL`], both keys as this TLS
//!    session presented them, a nonce from each side and this session's TLS exporter
//!    ([`EXPORTER`]) ([`transcript`]). With k from the code by HKDF-SHA256 ([`code_key`]), the
//!    shack sends HMAC(k, "station" ‖ T) first; the computer checks it before it says anything
//!    else, then sends HMAC(k, "client" ‖ T).
//! 4. **The shack checks the computer's proof** (`Book::check`). Right: the window closes for good,
//!    the computer's key is kept in the credential store and admitted (`Book::add`), a computer
//!    that had enrolled on its own sign-in is taken out of the LAN's device cache so that its
//!    proof's age holds it no longer (`super::enrol`), and the shack tells it the device id it gave
//!    it. A cache that will not let it go refuses the pairing as `unavailable`, and the computer
//!    stays held to that age. Wrong: it is told so and closed, and the third wrong proof closes the
//!    window.
//!
//! The computer then connects again, on a connection of its own with the shack's key pinned, as
//! any paired computer does.
//!
//! ## Why it holds (the design's security review, as ruled)
//!
//! - A machine in the middle shows each side a different key. Both proofs cover both keys and the
//!   TLS exporter, so it cannot pass them along: it would have to know the code.
//! - The code cannot be searched in its ten minutes: not offline, and not online in three tries.
//! - A machine posing as the shack learns nothing: it cannot make the shack's proof, and the
//!   computer sends its own only after checking that one.
//! - What one press gives up, knowingly: anyone who reads the code within its ten minutes is
//!   paired, with no second look at the shack.
//!
//! ## What a pairing-only connection can reach
//!
//! A [`Desk`]: the book with its window, and the shack's public key. No operations authority, no
//! engine and no stream, so it takes no lease, reads no state and keys nothing. It reads one
//! message, the proof, and closes after its answer, inside one deadline.
//!
//! ## The wire (WebSocket text frames of JSON, after TLS)
//!
//! - computer: `{"type":"pair","protocol":1,"stream":1,"operation":4,"name":"…","nonce":"<64 hex>"}`
//! - shack: `{"type":"pairProof","nonce":"<64 hex>","proof":"<64 hex>"}`
//! - computer: `{"type":"pairProof","proof":"<64 hex>"}`
//! - shack: `{"type":"paired","deviceId":"…","stationId":"…"}`, or `{"type":"refused","reason":…}`
//!   with `wrongCode`, `pairingClosed` (no window, or it has closed), `pairingFull`, `unavailable`
//!   (the credential store would not keep it), or the versions' `updateStation` and
//!   `updateComputer` (`super::channel`).
//!
//! Every hex value is lowercase. The name is the computer's own, up to 32 characters, shown at the
//! shack beside its key's fingerprint.
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use ring::digest::{Context, SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use ring::{hkdf, hmac};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::watch;
use tokio_tungstenite::tungstenite::Message;

pub use super::book::Role;
use super::book::{valid_name, Book, Checked};
use super::channel::Socket;
use super::tls;

/// What the transcript and the code's key begin with.
pub const LABEL: &[u8] = b"nexus-lan-pairing/1";
/// What the transcript begins with for a pairing for the shared station log (`Role::Log`), in
/// place of [`LABEL`]: the role is bound into both proofs, so a code made for one role cannot
/// complete as the other, even past a machine in the middle that rewrote the role asked.
pub const LOG_LABEL: &[u8] = b"nexus-lan-pairing-log/1";
/// The TLS exporter label: 32 bytes, no context, from each side of this one session (the road's,
/// which exports it on every session it opens).
pub use tempo_client::road::EXPORTER;

/// Which side a proof is from.
#[derive(Clone, Copy)]
pub enum Side {
    Station,
    Computer,
}

impl Side {
    fn label(self) -> &'static [u8] {
        match self {
            Side::Station => b"station",
            Side::Computer => b"client",
        }
    }
}

/// T: SHA-256 over [`LABEL`], the shack's key and the computer's (SPKI, each after its length),
/// the computer's nonce, the shack's, and this TLS session's exporter. For operating; both sides
/// call [`transcript_for`] with the role.
#[cfg(test)]
pub fn transcript(
    station: &[u8],
    computer: &[u8],
    computer_nonce: &[u8; 32],
    station_nonce: &[u8; 32],
    exporter: &[u8; 32],
) -> [u8; 32] {
    transcript_for(
        Role::Operate,
        station,
        computer,
        computer_nonce,
        station_nonce,
        exporter,
    )
}

/// [`transcript`] for a pairing for `role`: [`LABEL`] for operating, exactly as before roles,
/// [`LOG_LABEL`] for logging.
pub fn transcript_for(
    role: Role,
    station: &[u8],
    computer: &[u8],
    computer_nonce: &[u8; 32],
    station_nonce: &[u8; 32],
    exporter: &[u8; 32],
) -> [u8; 32] {
    let mut hash = Context::new(&SHA256);
    hash.update(match role {
        Role::Operate => LABEL,
        Role::Log => LOG_LABEL,
    });
    for key in [station, computer] {
        hash.update(&(key.len() as u16).to_be_bytes());
        hash.update(key);
    }
    hash.update(computer_nonce);
    hash.update(station_nonce);
    hash.update(exporter);
    let mut out = [0; 32];
    out.copy_from_slice(hash.finish().as_ref());
    out
}

/// k: the key a code gives, by HKDF-SHA256 with [`LABEL`] as the salt.
pub fn code_key(code: &[u8; 8]) -> Option<hmac::Key> {
    hkdf::Salt::new(hkdf::HKDF_SHA256, LABEL)
        .extract(code)
        .expand(&[b"proof"], hmac::HMAC_SHA256)
        .ok()
        .map(hmac::Key::from)
}

/// One side's proof: HMAC-SHA256 under k over the side's label and T.
pub fn proof(key: &hmac::Key, side: Side, transcript: &[u8; 32]) -> [u8; 32] {
    let mut mac = hmac::Context::with_key(key);
    mac.update(side.label());
    mac.update(transcript);
    let mut out = [0; 32];
    out.copy_from_slice(mac.sign().as_ref());
    out
}

/// Is `proof` that side's proof over T? In constant time.
pub fn holds(key: &hmac::Key, side: Side, transcript: &[u8; 32], proof: &[u8]) -> bool {
    let mut message = side.label().to_vec();
    message.extend_from_slice(transcript);
    hmac::verify(key, &message, proof).is_ok()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Exactly 32 bytes, as 64 lowercase hexadecimal characters.
pub fn hex32(text: &str) -> Option<[u8; 32]> {
    if text.len() != 64 || !text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    tempo_stream::protocol::hex_bytes(text)?.try_into().ok()
}

/// All a pairing-only or enrol-only connection can reach: the book with its window, the shack's own
/// key, and what an enrolment is checked against.
#[derive(Clone)]
pub(super) struct Desk {
    pub book: Arc<Book>,
    pub enrolment: Arc<super::enrol::Enrolment>,
    /// The shack's key, SPKI, exactly as its TLS presents it.
    pub station: Arc<[u8]>,
    /// The LAN station id, which the computer keeps beside the shack's key.
    pub station_id: String,
}

impl Desk {
    /// The desk for a listener presenting `identity`.
    pub(super) fn new(
        book: Arc<Book>,
        identity: &tls::Identity,
        enrolment: Arc<super::enrol::Enrolment>,
    ) -> Option<Self> {
        Some(Self {
            book,
            enrolment,
            station: tempo_stream::protocol::hex_bytes(identity.public_key())?.into(),
            station_id: identity.station_id.clone(),
        })
    }
}

/// What a pairing connection's first message asked, with what its TLS session proved.
pub(super) struct Asked {
    /// The role the computer asks to be paired for.
    role: Role,
    name: String,
    nonce: [u8; 32],
    /// The computer's key, SPKI, as this session presented it.
    key: Vec<u8>,
    exporter: [u8; 32],
}

impl Asked {
    /// `None` for a name or a nonce out of shape. `role`: the role the computer asked for.
    pub(super) fn for_role(
        role: Role,
        name: &str,
        nonce: &str,
        key: Vec<u8>,
        exporter: [u8; 32],
    ) -> Option<Self> {
        if !valid_name(name) {
            return None;
        }
        Some(Self {
            role,
            name: name.trim().to_string(),
            nonce: hex32(nonce)?,
            key,
            exporter,
        })
    }
}

/// How a pairing connection ended.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Outcome {
    /// Paired, and told its device id.
    Paired,
    /// Not paired, through no fault of its own (no window, a full book, the store), or it left
    /// before proving anything, which is what a computer does when the shack's proof fails: not
    /// counted against its address.
    Turned,
    /// A wrong proof, or anything but a proof: counted against its address at the gate.
    Failed,
}

/// The only message a pairing-only connection acts on.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum FromComputer {
    PairProof { proof: String },
}

/// One pairing-only connection, from the shack's proof to its close, inside `deadline`.
pub(super) async fn session<S>(
    mut socket: Socket<S>,
    asked: Asked,
    desk: Desk,
    deadline: Duration,
    mut stop: watch::Receiver<bool>,
) -> Outcome
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let outcome = tokio::select! {
        biased;
        _ = stop.changed() => Outcome::Turned,
        done = tokio::time::timeout(deadline, prove(&mut socket, asked, &desk)) => {
            done.unwrap_or(Outcome::Failed)
        }
    };
    let _ = tokio::time::timeout(Duration::from_secs(1), socket.close(None)).await;
    outcome
}

pub(super) async fn say<S>(socket: &mut Socket<S>, value: serde_json::Value) -> bool
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    socket
        .send(Message::Text(value.to_string().into()))
        .await
        .is_ok()
}

pub(super) async fn refuse<S>(socket: &mut Socket<S>, reason: &str, outcome: Outcome) -> Outcome
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    say(socket, json!({"type":"refused","reason":reason})).await;
    outcome
}

async fn prove<S>(socket: &mut Socket<S>, asked: Asked, desk: &Desk) -> Outcome
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let Some((window, key, role)) = desk.book.proof_key_for(Instant::now()) else {
        return refuse(socket, "pairingClosed", Outcome::Turned).await;
    };
    // ⛔ A window pairs for its own role only: a code made for operating never pairs a computer
    // asking to log, nor the reverse. Said by name, before any proof, and not counted as a wrong
    // code: the computer asked for the other role, it did not guess.
    if role != asked.role {
        let reason = match role {
            Role::Operate => "codeForOperating",
            Role::Log => "codeForLogging",
        };
        return refuse(socket, reason, Outcome::Turned).await;
    }
    let mut nonce = [0; 32];
    if SystemRandom::new().fill(&mut nonce).is_err() {
        return refuse(socket, "unavailable", Outcome::Turned).await;
    }
    let t = transcript_for(
        role,
        &desk.station,
        &asked.key,
        &asked.nonce,
        &nonce,
        &asked.exporter,
    );
    let ours = json!({"type":"pairProof","nonce":hex(&nonce),
        "proof":hex(&proof(&key, Side::Station, &t))});
    if !say(socket, ours).await {
        return Outcome::Turned;
    }
    let theirs = loop {
        match socket.next().await {
            Some(Ok(Message::Text(text))) => break text,
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
            // Gone without a proof: the shack's did not hold for it.
            _ => return Outcome::Turned,
        }
    };
    let Ok(FromComputer::PairProof { proof }) = serde_json::from_str(&theirs) else {
        return Outcome::Failed;
    };
    // A proof out of shape is a wrong one, and counts as one.
    let proof = hex32(&proof).map_or_else(Vec::new, |p| p.to_vec());
    match desk.book.check(window, &t, &proof, Instant::now()) {
        Checked::Closed => refuse(socket, "pairingClosed", Outcome::Turned).await,
        Checked::Wrong => refuse(socket, "wrongCode", Outcome::Failed).await,
        Checked::Right => {
            let (book, pin, name) = (desk.book.clone(), tls::pin(&asked.key), asked.name);
            let (enrolment, under) = (desk.enrolment.clone(), desk.station_id.clone());
            // The store can block: off this connection's thread. The book first: the cache lets a
            // computer go only once the book keeps its pairing, so a pairing that fails part-way
            // leaves it held to its proof's age, never the reverse.
            let paired = tokio::task::spawn_blocking(move || -> Result<String, &'static str> {
                let device = book.add_as(pin, &name, &under, role)?;
                // ⛔ Only a pairing for operating is the shack's word on operating: it alone lets
                // the computer out of the sign-in cache and takes out a removal. A pairing for the
                // log touches neither, so it can never bring a removed key back to operate.
                if role == Role::Operate {
                    enrolment.paired_by_code(&pin)?;
                }
                Ok(device)
            });
            match paired.await {
                Ok(Ok(device)) => {
                    // The role is named only for logging, so a computer of before roles, which
                    // pairs for operating alone, hears exactly what it always heard.
                    let said = match role {
                        Role::Operate => {
                            json!({"type":"paired","deviceId":device,"stationId":desk.station_id})
                        }
                        Role::Log => json!({"type":"paired","deviceId":device,
                            "stationId":desk.station_id,"role":"log"}),
                    };
                    say(socket, said).await;
                    Outcome::Paired
                }
                Ok(Err(reason)) => refuse(socket, reason, Outcome::Turned).await,
                Err(_) => refuse(socket, "unavailable", Outcome::Turned).await,
            }
        }
    }
}
