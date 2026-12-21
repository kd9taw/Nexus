//! A road's way across the internet: one UDP socket of the road's own, ICE to find a pair of
//! addresses on which the two ends reach each other (`is`, the agent str0m itself runs), and at this
//! computer a relayed address on a TURN server ([`crate::turn`]) for when no direct pair does.
//! Stop's second road and the audio road each have their own (one socket per internet road, as
//! ruled), and on the LAN neither uses this: there each road is the plain socket it always was, and
//! the shack hears only its own subnet.
//!
//! ## How a road finds its pair
//!
//! - **Credentials and candidates cross inside the command link** ([`Offer`]), the TLS session only
//!   the two pinned ends hold, never on a relay lane: so nobody between them can steer the path or
//!   answer a check. The credentials are 64 and 128 bits from the operating system's randomness.
//! - **What each end offers** ([`Gather`]): its host address (the socket's own, or the one the
//!   route to the internet leaves by); its server-reflexive address, as a STUN server sees it
//!   (`tempo_stream::stun`, the binding request the station's stream already makes); and at this
//!   computer, its relayed address on the TURN server, which names the server-reflexive address too.
//!   Each goes to the other end as it is found ([`IceRoad::trickle`]).
//! - **This computer controls** and the shack is controlled (RFC 8445): this computer nominates,
//!   the shack follows what it nominates. Through the relay, each peer is given a permission and a
//!   channel before anything is sent to it.
//!
//! ## Where a road's checks go
//!
//! ⛔ **Only to an address of the internet** (`Reach`): ICE sends its checks to whatever the other
//! end's candidates name, and through the relay asks the TURN server to reach them, so each one is
//! held to the rule where it enters the agent (`State::candidate`), at both ends:
//! - never this computer (loopback, or unspecified: 0.0.0.0/8 and `::`), a group (multicast, or
//!   IPv4's broadcast) or a link's own address (link-local, 169.254/16 and fe80::/10, where a cloud's
//!   metadata service sits), nor the reserved 240/4, and in IPv6 nothing outside its global unicast
//!   space (2000::/3: never the old site-local fec0::/10, for one);
//! - never a private (RFC 1918) or unique-local (fc00::/7) address either, whatever kind of
//!   candidate the other end says it is: across a LAN the LAN road is the way, under its subnet rule;
//!   nor any other block that is a network's own, never the internet's: a carrier-grade NAT's shared
//!   100.64/10 (Tailscale's: over Tailscale, too, the LAN road is the way), the IETF's 192.0.0/24 and
//!   the benchmarking 198.18/15;
//! - an IPv6 address that carries an IPv4 one (mapped, compatible, NAT64, 6to4 or Teredo) is read as
//!   that IPv4 address, as the hosted stream reads it (`tempo_stream::session::reachable`), and port 0
//!   is refused;
//! - a road takes at most [`CANDIDATES`] in all, per generation of credentials (a restart starts
//!   a new one), so a peer cannot have it probe a range; and a restart lets the relay's
//!   permissions and channels for the generation before go (all but the pair's own peer): never
//!   renewed again, each lapses in its own time, so restarts never grow what the relay renews.
//!
//! A refused candidate is dropped, and noted once in this build's own words, never echoed; the link
//! goes on, since a computer behind a NAT names its private host address as any end does. A check
//! from such an address is never answered, so it never becomes a peer-reflexive candidate either.
//! Only a test's road, bound to loopback, reaches loopback (and nothing else), in a test build.
//!
//! ## What is heard
//!
//! ⛔ **A road's datagram is heard only at the pair ICE selected** ([`Route`]): from that pair's
//! remote address, and arriving where that pair's local end is: on the socket itself for a direct
//! pair, or through the TURN server from that peer for a relayed one. Anything else that is not
//! ICE's or the TURN server's own (a check, an answer) is dropped unread, before a road's keys
//! are tried on it. Until a pair is selected nothing is heard, and nothing goes.
//!
//! ⛔ **A pair is selected only once this end's own check on it was answered** (`State::drive`):
//! a nominating check alone, which anyone who saw one on the path can replay from an address of
//! their own, never moves it. And the agent hears a check or an answer only from where the road
//! admits it (`State::admits`): an answer only from where this end sent that check; a check from
//! a new address, which makes a peer-reflexive candidate, only before a pair is selected and only
//! up to [`CANDIDATES`] of them. So after it connects, a road no longer follows the other end to a
//! new address (a NAT that rebinds): it falls silent, which fails safe (the station's presence
//! lapses), until the roads restart.
//!
//! ⛔ **A silent road restarts over the link** ([`IceRoad::restart`]): this computer checks its
//! pair every [`CONSENT_EVERY`] once it has one, and a road the other end has answered none of
//! those checks on for [`RESTART_SILENCE`] ([`IceRoad::stalled`]) is restarted at both ends by
//! messages on the command link (`crate::link`), never by anything on the road: new credentials,
//! the other end's candidates, pairs, checks and peer-reflexive slots forgotten, and the pair let
//! go, so the road then finds a pair as it did at first, under every rule above, and a check
//! captured before the restart is answered by neither end. At most once every [`RESTART_EVERY`]
//! here; the station ends a connection that asks sooner than [`RESTART_FLOOR`] ([`Restarts`]).
//! Known limits: a road whose pair is through this computer's relay is not recovered when this
//! computer's own NAT rebinds (its TURN allocation is bound to the old address), and an onlooker
//! who replays a recent answer of the other end's from its address can hold a restart off; both
//! leave the road silent, which fails safe. A STUN message whose first attribute is its MESSAGE-INTEGRITY never reaches the agent
//! (`tempo_stream::stun::integrity_first`).
//!
//! ## What never waits
//!
//! [`IceRoad::send`] is what a Stop, a press and the audio go out by, on whatever thread asks. It
//! reads the selected pair (a copy, under a lock nothing holds for longer) and writes the datagram,
//! wrapped for the relay if the pair is relayed: it never waits for ICE, for TURN or for the road's
//! thread. The road's thread does everything else inside [`IceRoad::recv`]: the agent's checks and
//! timers, the TURN client's requests and refreshes, the STUN exchange, and the pair's changes. A Stop
//! goes by the same pair, the same way, as the press it stops.
use std::collections::VecDeque;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use is::stun::{StunMessage, StunPacket};
use is::{Candidate, CandidateKind, IceAgent, IceAgentEvent, IceCreds, Protocol, Sha1HmacProvider};
use ring::hmac;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};

use crate::turn::{self, Turn, Wrap};

/// The most candidates one end names for a road (and the most a road takes from the other end, in
/// all), and the longest a candidate's line may be: what one offer may make the command link carry.
pub const CANDIDATES: usize = 8;
pub const CANDIDATE_BYTES: usize = 256;
/// The longest a username fragment or password may be (RFC 8445 §5.3 asks at most 256 characters
/// of each).
const CREDENTIAL_BYTES: usize = 256;
/// A STUN binding to the STUN server: sent again at 0.5, 1.5 and 3.5 s, then given up.
const STUN_SENDS: u32 = 4;
const STUN_RTO: Duration = Duration::from_millis(500);
/// How many of its own checks a road remembers, to know where each went: far more than the agent
/// has outstanding at once.
const CHECKS_KEPT: usize = 256;
/// ⛔ An internet road that has connected and then heard no answer from the other end on its pair
/// for this long is restarted over the command link ([`IceRoad::stalled`], `crate::link`).
pub const RESTART_SILENCE: Duration = Duration::from_millis(1500);
/// ⛔ The most often this computer restarts its roads: one restart, then nothing for this long.
pub const RESTART_EVERY: Duration = Duration::from_secs(5);
/// ⛔ The station's own floor: a restart asked for sooner than this after the last one is no
/// computer of this build's, and ends the connection.
pub const RESTART_FLOOR: Duration = Duration::from_secs(2);
/// Once this computer's road has its pair, the agent checks it at least this often (its longest
/// retransmission time), so a live road, even one carrying nothing, answers well inside
/// [`RESTART_SILENCE`].
const CONSENT_EVERY: Duration = Duration::from_millis(500);

/// When a set of roads was last restarted: this computer's pace ([`Restarts::due`]) and the
/// station's floor ([`Restarts::taken`]), so no storm of restarts is ever made or taken.
#[derive(Default)]
pub struct Restarts {
    last: Option<Instant>,
}

impl Restarts {
    /// This computer: whether to restart its roads at `now`, `stalled` as they are: never more
    /// often than once every [`RESTART_EVERY`].
    pub fn due(&mut self, stalled: bool, now: Instant) -> bool {
        stalled && self.after(now, RESTART_EVERY)
    }

    /// The station: whether a restart the computer asks for at `now` is taken: never one sooner
    /// than [`RESTART_FLOOR`] after the last.
    pub fn taken(&mut self, now: Instant) -> bool {
        self.after(now, RESTART_FLOOR)
    }

    fn after(&mut self, now: Instant, gap: Duration) -> bool {
        if self
            .last
            .is_some_and(|last| now.saturating_duration_since(last) < gap)
        {
            return false;
        }
        self.last = Some(now);
        true
    }
}

/// ICE's HMAC-SHA1 (its checks' MESSAGE-INTEGRITY), on ring, as the rest of the roads' crypto is.
#[derive(Debug)]
struct RingSha1;

impl Sha1HmacProvider for RingSha1 {
    fn sha1_hmac(&self, key: &[u8], payloads: &[&[u8]]) -> [u8; 20] {
        let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key);
        let mut context = hmac::Context::with_key(&key);
        for payload in payloads {
            context.update(payload);
        }
        let mut out = [0u8; 20];
        out.copy_from_slice(context.sign().as_ref());
        out
    }
}

static SHA1: RingSha1 = RingSha1;

/// One end's ICE credentials and candidates for a road, as the other end reads them off the command
/// link. Its `Debug` leaves the password out.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Offer {
    pub ufrag: String,
    pub pwd: String,
    pub candidates: Vec<String>,
}

impl std::fmt::Debug for Offer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Offer")
            .field("ufrag", &self.ufrag)
            .field("candidates", &self.candidates)
            .finish_non_exhaustive()
    }
}

impl Offer {
    /// Whether the offer is one an end of this build makes: credentials of ICE's own characters
    /// (RFC 8445 §5.3's ice-char) and lengths, and at most [`CANDIDATES`] candidates, each a
    /// candidate line no longer than [`CANDIDATE_BYTES`].
    pub fn shaped(&self) -> bool {
        let ice_chars = |text: &str, least: usize| {
            (least..=CREDENTIAL_BYTES).contains(&text.len())
                && text
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
        };
        ice_chars(&self.ufrag, 4)
            && ice_chars(&self.pwd, 22)
            && self.candidates.len() <= CANDIDATES
            && self.candidates.iter().all(|line| line_shaped(line))
    }
}

/// Whether `line` is a candidate line this build reads: `candidate:`, at most [`CANDIDATE_BYTES`],
/// UDP, and parsed by the agent.
fn line_shaped(line: &str) -> bool {
    line.len() <= CANDIDATE_BYTES
        && Candidate::from_sdp_string(line).is_ok_and(|c| c.proto() == Protocol::Udp)
}

/// ⛔ Where a road's checks may go, and whose checks it answers: the addresses the other end's
/// candidates may name, and the sources a check is read from. Read off the road's own host address.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Reach {
    /// An internet road, as every road of the app is: an address of the internet alone.
    Internet,
    /// A test's road on this computer's loopback: loopback alone. No road of the app is bound
    /// there, and outside a test build there is no such reach.
    #[cfg(any(test, feature = "test-util"))]
    Loopback,
}

impl Reach {
    /// The reach of a road whose own host address is `host`.
    #[cfg_attr(not(any(test, feature = "test-util")), allow(unused_variables))]
    fn of(host: SocketAddr) -> Self {
        #[cfg(any(test, feature = "test-util"))]
        if host.ip().is_loopback() {
            return Reach::Loopback;
        }
        Reach::Internet
    }

    /// Whether the road may send a check to `to`, or answer one from it: never at port 0, and an
    /// IPv4-mapped address as the IPv4 one.
    fn reaches(self, to: SocketAddr) -> bool {
        let ip = to.ip().to_canonical();
        to.port() != 0
            && match self {
                Reach::Internet => on_the_internet(ip),
                #[cfg(any(test, feature = "test-util"))]
                Reach::Loopback => ip.is_loopback(),
            }
    }
}

/// ⛔ Whether an internet road may probe `ip`: an address of the internet alone (the module header).
/// The hosted stream's reading of an address (`tempo_stream::session::reachable`), with unique-local
/// IPv6 refused and IPv4 held to [`internet_v4`], in every IPv6 form that carries an IPv4 address too.
fn on_the_internet(ip: IpAddr) -> bool {
    tempo_stream::session::reachable(ip, internet_v4, false)
}

/// ⛔ The IPv4 addresses an internet road may probe: those a viewer of the stream could be at
/// (`tempo_stream::session::viewer_v4`: unicast, not loopback or link-local), less every block that is
/// a network's own and never the internet's: a private network (RFC 1918), a carrier-grade NAT's
/// shared space (100.64/10, where Tailscale numbers its machines: over Tailscale the LAN road is the
/// way), the IETF's protocol assignments (192.0.0/24) and the benchmarking block (198.18/15).
fn internet_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    tempo_stream::session::viewer_v4(ip)
        && !ip.is_private()
        && !(o[0] == 100 && o[1] & 0xc0 == 64)
        && !(o[0] == 192 && o[1] == 0 && o[2] == 0)
        && !(o[0] == 198 && o[1] & 0xfe == 18)
}

/// A TURN server and the credential for it. Never logged, shown or sent but to that server, under
/// the long-term mechanism: no `Debug`.
#[derive(Clone)]
pub struct Relay {
    pub server: SocketAddr,
    pub username: String,
    pub password: String,
}

/// What a road gathers: its direct addresses, host and server-reflexive (left out to force the
/// relay), a STUN server to learn the server-reflexive one from, and a TURN server for a relayed
/// one.
pub struct Gather {
    pub direct: bool,
    pub stun: Option<SocketAddr>,
    pub relay: Option<Relay>,
}

/// Which end of a road this is: this computer controls ICE (it nominates), the shack is
/// controlled.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Computer,
    Shack,
}

/// The pair ICE selected, as the road's senders read it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    /// Straight to the other end's address.
    Direct(SocketAddr),
    /// Through the TURN server at `server`, to `peer`, wrapped as `wrap` says.
    Relayed {
        server: SocketAddr,
        peer: SocketAddr,
        wrap: Wrap,
    },
}

/// A STUN binding outstanding at the STUN server.
struct Asking {
    server: SocketAddr,
    id: [u8; 12],
    sends: u32,
    next: Instant,
}

/// What the road's thread keeps: the agent, the TURN client, the STUN binding, what has been
/// gathered and told, and the pair the agent nominated.
struct State {
    agent: IceAgent,
    relay: Option<Turn>,
    /// The relayed candidate's address, once it is one of this end's candidates.
    relayed: Option<SocketAddr>,
    stun: Option<Asking>,
    /// Whether this end offers its direct addresses, and whether a server-reflexive one has been
    /// added.
    direct: bool,
    reflexive: bool,
    /// This end's own candidates, in the order found, and how many have been told.
    gathered: Vec<String>,
    told: usize,
    /// What the other end's candidates may name, how many of them were taken, and how many were
    /// refused (the first is noted).
    reach: Reach,
    taken: usize,
    refused: usize,
    /// The remote candidates' addresses: each is a peer the relay must permit.
    peers: Vec<SocketAddr>,
    /// The pair the road follows: this end's address on it and the other end's. And the one the
    /// agent last nominated, while no check this end sent on it has been answered.
    nominated: Option<(SocketAddr, SocketAddr)>,
    nominating: Option<(SocketAddr, SocketAddr)>,
    /// The checks this end sent, newest [`CHECKS_KEPT`]: each one's transaction id and where it
    /// went (the peer, for a check through the relay).
    checks: VecDeque<([u8; 12], SocketAddr)>,
    /// Whether the road has had a pair since it was bound (a restart leaves it so), and when the
    /// other end last answered one of this end's checks on its pair, under its credentials (or
    /// when the road was bound or restarted, if later).
    connected: bool,
    answered: Instant,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// ICE credentials from the operating system's randomness: a 64-bit username fragment and a
/// 128-bit password, as lowercase hex (ice-chars both). The agent's own would come from a
/// generator that is not cryptographic.
fn credentials() -> Option<IceCreds> {
    let random = SystemRandom::new();
    let mut ufrag = [0u8; 8];
    let mut pass = [0u8; 16];
    random.fill(&mut ufrag).ok()?;
    random.fill(&mut pass).ok()?;
    Some(IceCreds {
        ufrag: crate::hex(&ufrag),
        pass: crate::hex(&pass),
    })
}

/// The address the route to the internet leaves by: a UDP socket "connected" to a documentation
/// address (RFC 5737) learns its interface. Nothing is sent, and no name is looked up.
fn route_address() -> Option<IpAddr> {
    let probe = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    probe.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    Some(probe.local_addr().ok()?.ip())
}

/// Whether a road's datagrams under `tag` could read as a STUN message on an internet road's
/// socket: their bytes 4 to 8 are the tag's 2 to 6, and a STUN message has the magic cookie there
/// (RFC 7983's first byte, from 0 to 3, a datagram's version already meets). The shack never gives
/// out such a tag.
pub fn reads_as_stun(tag: &crate::datagram::Tag) -> bool {
    tag[2..6] == 0x2112_A442u32.to_be_bytes()
}

/// What an internet road's ends must agree on, for the build's contract: the labels its keys are
/// exported under, and how much of ICE one offer may carry.
pub fn contract_text() -> String {
    format!(
        "internet roads {} {} candidates {CANDIDATES} of {CANDIDATE_BYTES} credentials \
         {CREDENTIAL_BYTES} open.roads opened.roads candidate restart restarted\n",
        String::from_utf8_lossy(crate::datagram::INTERNET_STOP_LABEL),
        String::from_utf8_lossy(crate::datagram::INTERNET_AUDIO_LABEL),
    )
}

/// How one road's datagrams cross: on the LAN, the road's own socket, connected to the other end's
/// road (so only that address is heard); on the internet, its ICE road. Both read with the road's
/// tick and send on whatever thread asks, so a road reads and writes either the same way.
pub enum Path {
    Lan(UdpSocket),
    Internet(std::sync::Arc<IceRoad>),
}

impl Path {
    /// One datagram to the other end, now: whether it went.
    pub fn send(&self, datagram: &[u8]) -> bool {
        match self {
            Path::Lan(socket) => socket.send(datagram).is_ok(),
            Path::Internet(ice) => ice.send(datagram),
        }
    }

    /// The next datagram from the other end, within the road's tick.
    pub fn recv(&self, buffer: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Path::Lan(socket) => socket.recv(buffer),
            Path::Internet(ice) => ice.recv(buffer),
        }
    }
}

/// One road's socket, its ICE agent and, at this computer, its TURN client.
pub struct IceRoad {
    socket: UdpSocket,
    /// This end's host address: the socket's own, or the route's interface when it is bound to
    /// every interface.
    host: SocketAddr,
    state: Mutex<State>,
    route: Mutex<Option<Route>>,
}

impl IceRoad {
    /// A road's own socket at `at`, read with a timeout of `tick`, with its ICE agent for `role` and
    /// what `gather` asks for: the host candidate at once and the server-reflexive one as the STUN
    /// server answers (unless the direct addresses are left out), the relayed one as the TURN server
    /// allocates it. `None` if no socket, address or randomness could
    /// be had.
    pub fn bind(at: SocketAddr, role: Role, gather: Gather, tick: Duration) -> Option<Self> {
        let socket = UdpSocket::bind(at).ok()?;
        socket.set_read_timeout(Some(tick)).ok()?;
        let mut host = socket.local_addr().ok()?;
        if host.ip().is_unspecified() {
            host.set_ip(route_address()?);
        }
        let mut agent = IceAgent::with_hmac(credentials()?, &SHA1);
        agent.set_controlling(role == Role::Computer);
        let mut gathered = Vec::new();
        if gather.direct {
            let candidate = Candidate::host(host, "udp").ok()?;
            gathered.push(agent.add_local_candidate(candidate)?.to_sdp_string());
        }
        let now = Instant::now();
        let relay = gather
            .relay
            .and_then(|relay| Turn::new(relay.server, &relay.username, &relay.password, now));
        let stun = match gather.stun {
            Some(server) => Some(Asking {
                server,
                id: turn::transaction_id()?,
                sends: 0,
                next: now,
            }),
            None => None,
        };
        Some(Self {
            socket,
            host,
            state: Mutex::new(State {
                agent,
                relay,
                relayed: None,
                stun,
                direct: gather.direct,
                reflexive: false,
                gathered,
                told: 0,
                reach: Reach::of(host),
                taken: 0,
                refused: 0,
                peers: Vec::new(),
                nominated: None,
                nominating: None,
                checks: VecDeque::new(),
                connected: false,
                answered: now,
            }),
            route: Mutex::new(None),
        })
    }

    /// This end's host address.
    pub fn host(&self) -> SocketAddr {
        self.host
    }

    /// A send the socket will not take within `wait` is dropped, not waited for: the audio road's
    /// rule, for which late audio is worth nothing. `false` if the socket would not take it.
    pub fn write_timeout(&self, wait: Option<Duration>) -> bool {
        self.socket.set_write_timeout(wait).is_ok()
    }

    /// This end's credentials and every candidate found so far: the road's offer, for the link.
    pub fn offer(&self) -> Offer {
        let mut state = lock(&self.state);
        state.told = state.gathered.len();
        let credentials = state.agent.local_credentials().clone();
        Offer {
            ufrag: credentials.ufrag,
            pwd: credentials.pass,
            candidates: state.gathered.clone(),
        }
    }

    /// The candidates found since the offer or the last trickle, for the link.
    pub fn trickle(&self) -> Vec<String> {
        let mut state = lock(&self.state);
        let new = state.gathered[state.told..].to_vec();
        state.told = state.gathered.len();
        new
    }

    /// The other end's offer: its credentials, and its candidates, each paired with this end's if the
    /// road may take it (`State::candidate`). `false`, and nothing taken, for an offer no end of
    /// this build makes.
    pub fn answer(&self, theirs: &Offer) -> bool {
        if !theirs.shaped() {
            return false;
        }
        let mut state = lock(&self.state);
        state.agent.set_remote_credentials(IceCreds {
            ufrag: theirs.ufrag.clone(),
            pass: theirs.pwd.clone(),
        });
        for line in &theirs.candidates {
            state.candidate(line, Instant::now());
        }
        true
    }

    /// One more of the other end's candidates, trickled. `false` for a line this build does not
    /// read; one it reads but will not probe is dropped, and `true` (`State::candidate`).
    pub fn add_candidate(&self, line: &str) -> bool {
        line_shaped(line) && lock(&self.state).candidate(line, Instant::now())
    }

    /// ⛔ An ICE restart (RFC 8445 §2.4), asked for over the command link only, never by anything
    /// that arrives on the road: fresh credentials from the operating system's randomness, every
    /// candidate of the other end's, pair, check and peer-reflexive slot forgotten, and the pair
    /// let go, so nothing goes or is heard on the road until a pair is selected again under the
    /// same rules as at first (`State::admits`, `State::drive`). This end's own candidates stay,
    /// under the new credentials. The road's new offer, for the link; `None`, and nothing changed,
    /// without randomness.
    pub fn restart(&self) -> Option<Offer> {
        self.restart_at(Instant::now())
    }

    fn restart_at(&self, now: Instant) -> Option<Offer> {
        let credentials = credentials()?;
        let mut state = lock(&self.state);
        state.restart(credentials, now);
        // Under the state's lock, as the road's thread sets it: no pair is followed from here.
        *lock(&self.route) = None;
        drop(state);
        Some(self.offer())
    }

    /// ⛔ Whether this road connected and the other end has since answered none of its checks on
    /// its pair for [`RESTART_SILENCE`] (counted from the last restart, too): the way a NAT that
    /// rebinds shows itself, since neither end follows the other to a new address. Only an answer
    /// under the other end's credentials, from where the check went, counts. At this computer, which
    /// checks its pair every [`CONSENT_EVERY`] once it has one.
    pub fn stalled(&self, now: Instant) -> bool {
        let state = lock(&self.state);
        state.connected && now.saturating_duration_since(state.answered) >= RESTART_SILENCE
    }

    /// The road as one that connected and has heard no answer since `RESTART_SILENCE` before
    /// `now`: for a test of what a stalled road leads to.
    #[cfg(test)]
    pub(crate) fn stall(&self, now: Instant) {
        let mut state = lock(&self.state);
        state.connected = true;
        state.answered = now - RESTART_SILENCE;
    }

    /// The pair ICE selected, if it has.
    pub fn route(&self) -> Option<Route> {
        *lock(&self.route)
    }

    /// ⛔ One road datagram, sent now on the selected pair, from the caller's own thread: never
    /// waits for ICE, TURN or the road's thread. `false` while no pair is selected, or if the socket
    /// would not take it.
    pub fn send(&self, datagram: &[u8]) -> bool {
        let route = *lock(&self.route);
        match route {
            Some(Route::Direct(to)) => self.socket.send_to(datagram, to).is_ok(),
            Some(Route::Relayed { server, peer, wrap }) => wrap
                .wrap(peer, datagram)
                .is_some_and(|wrapped| self.socket.send_to(&wrapped, server).is_ok()),
            None => false,
        }
    }

    /// The road's thread's read: waits up to the road's tick for one packet; reads what is ICE's,
    /// TURN's or the STUN server's; then keeps ICE's, TURN's and STUN's time, sends what they ask
    /// and follows the pair they select. The length of a road datagram heard at the selected pair,
    /// placed at the start of `buffer`; `WouldBlock` for anything else, or nothing; the socket's own
    /// error once it is one that ends the road (`tempo_stream::session::receive_ends_session`).
    pub fn recv(&self, buffer: &mut [u8]) -> std::io::Result<usize> {
        let received = self.socket.recv_from(buffer);
        let now = Instant::now();
        let mut state = lock(&self.state);
        let heard = match received {
            Ok((length, from)) => state.take(buffer, length, from, self.host, now),
            Err(error) if tempo_stream::session::receive_ends_session(&error) => {
                return Err(error);
            }
            Err(_) => None,
        };
        let route = state.drive(&self.socket, self.host, now);
        *lock(&self.route) = route;
        drop(state);
        heard.ok_or_else(|| std::io::ErrorKind::WouldBlock.into())
    }
}

impl Drop for IceRoad {
    /// The road is going: its relayed address is given back (one Refresh with a lifetime of 0, not
    /// waited for: the allocation lapses on its own anyway).
    fn drop(&mut self) {
        let mut state = lock(&self.state);
        if let Some(relay) = state.relay.as_mut() {
            relay.release(Instant::now());
            let server = relay.server();
            while let Some(datagram) = relay.poll_transmit() {
                let _ = self.socket.send_to(&datagram, server);
            }
        }
    }
}

impl State {
    /// ⛔ One of the other end's candidates, paired with this end's, and permitted at the relay, if
    /// the road may reach its address and has taken fewer than [`CANDIDATES`]; otherwise dropped
    /// ([`State::refuse`]). `false` for a line this build does not read.
    fn candidate(&mut self, line: &str, now: Instant) -> bool {
        if line.len() > CANDIDATE_BYTES {
            return false;
        }
        let Ok(candidate) = Candidate::from_sdp_string(line) else {
            return false;
        };
        if candidate.proto() != Protocol::Udp {
            return false;
        }
        // ⛔ A line of the other end's from before a restart, still on its way: under credentials
        // the road no longer holds, or none yet. Dropped unread and uncounted; the link goes on.
        let current = self.agent.remote_credentials().map(|c| c.ufrag.clone());
        if current.is_none()
            || candidate
                .ufrag()
                .is_some_and(|u| Some(u) != current.as_deref())
        {
            return true;
        }
        let peer = candidate.addr();
        if !self.reach.reaches(peer) || self.taken >= CANDIDATES {
            self.refuse();
            return true;
        }
        self.taken += 1;
        self.agent.add_remote_candidate(candidate);
        if !self.peers.contains(&peer) {
            self.peers.push(peer);
        }
        if let Some(relay) = self.relay.as_mut() {
            relay.permit(peer, now);
        }
        true
    }

    /// A candidate the road will not take, dropped: noted once for the road, in this build's own
    /// words (nothing the other end sent is ever written).
    fn refuse(&mut self) {
        self.refused += 1;
        if self.refused == 1 {
            tempo_base::applog::warn(
                "remote",
                "an internet road refused a candidate: an address no internet road may reach, \
                 or one more than a road takes",
            );
        }
    }

    /// One packet off the socket, from `from`: the TURN server's, the STUN server's, a check or its
    /// answer for the agent, or a road datagram. A road datagram heard at the selected pair is left
    /// at the start of `buffer` and its length given; everything else is read here, or dropped.
    fn take(
        &mut self,
        buffer: &mut [u8],
        length: usize,
        from: SocketAddr,
        host: SocketAddr,
        now: Instant,
    ) -> Option<usize> {
        if let Some(relay) = self.relay.as_mut() {
            if from == relay.server() {
                let (peer, payload) = relay.handle(&buffer[..length], now)?;
                let relayed = self.relayed?;
                let n = payload.len().min(buffer.len());
                buffer[..n].copy_from_slice(&payload[..n]);
                return self.inbound(buffer, n, peer, relayed, now);
            }
        }
        if let Some(asking) = &self.stun {
            if from == asking.server && turn::is_stun(&buffer[..length]) {
                if let Some(mapped) = tempo_stream::stun::mapped(&buffer[..length], &asking.id) {
                    self.stun = None;
                    self.reflexive(mapped, host);
                }
                return None;
            }
        }
        self.inbound(buffer, length, from, host, now)
    }

    /// A packet from `from` that arrived at this end's `local` address (the socket's own, or the
    /// relayed one when it came through the TURN server): a check or answer to the agent, or a road
    /// datagram heard only at the selected pair.
    fn inbound(
        &mut self,
        buffer: &mut [u8],
        length: usize,
        from: SocketAddr,
        local: SocketAddr,
        now: Instant,
    ) -> Option<usize> {
        // ⛔ Nothing from an address the road may not reach is read: a check from one is never
        // answered, so it never becomes a peer-reflexive candidate the agent would probe.
        if !self.reach.reaches(from) {
            return None;
        }
        if turn::is_stun(&buffer[..length]) {
            // ⛔ Never one the agent would panic on (`tempo_stream::stun::integrity_first`).
            if tempo_stream::stun::integrity_first(&buffer[..length]) {
                return None;
            }
            // The agent takes only a check under this road's credentials, or the answer to one of
            // its own (`IceAgent::accepts_message`, asked inside), and is handed only those from
            // where the road admits them (`State::admits`).
            let parsed = StunMessage::parse(&buffer[..length]).ok();
            // `turn::is_stun` holds it to at least the 20-byte header.
            let id: [u8; 12] = buffer[8..20].try_into().ok()?;
            if let Some(message) = parsed.filter(|message| self.admits(message, from, id)) {
                // An answer from the pair's other end (admitted only from where its check went).
                let on_pair = message.is_successful_binding_response()
                    && self.nominated.is_some_and(|(_, theirs)| theirs == from);
                let taken = self.agent.handle_packet(
                    now,
                    StunPacket {
                        proto: Protocol::Udp,
                        source: from,
                        destination: local,
                        message,
                    },
                );
                // Taken: its MESSAGE-INTEGRITY is the other end's.
                if taken && on_pair {
                    self.answered = now;
                }
            }
            return None;
        }
        // ⛔ A road datagram: heard only from the selected pair's other end, arriving where this
        // end's address on that pair is (through the relay for a relayed pair, on the socket itself
        // for a direct one). Anything else is dropped here, unread.
        let (ours, theirs) = self.nominated?;
        (theirs == from && ours == local).then_some(length)
    }

    /// ⛔ Whether a check or an answer from `from`, under transaction `id`, may reach the agent.
    /// - An answer only from where this end sent that very check (RFC 8445 §7.2.5.2.1): `is`
    ///   0.11.1 finds the pair by transaction id alone, so an answer whose source was forged would
    ///   make a pair to an address that never answered succeed.
    /// - A check from an address one of the other end's candidates names, always.
    /// - A check from a new address makes a peer-reflexive candidate (RFC 8445 §7.3.1.3), and one
    ///   captured on the path replays from any address, so a road takes at most [`CANDIDATES`] of
    ///   them, and only before its pair is selected, at either end. After it, an onlooker who can
    ///   forge a source address could otherwise have the shack check its address and copy this
    ///   computer's answer there; so a computer whose NAT rebinds is not followed, and the road
    ///   falls silent until its link opens it again.
    fn admits(&self, message: &StunMessage, from: SocketAddr, id: [u8; 12]) -> bool {
        if !message.is_binding_request() {
            return self
                .checks
                .iter()
                .any(|&(sent, to)| sent == id && to == from);
        }
        let remote = self.agent.remote_candidates();
        if remote.clone().any(|candidate| candidate.addr() == from) {
            return true;
        }
        self.nominated.is_none()
            && remote
                .filter(|candidate| candidate.kind() == CandidateKind::PeerReflexive)
                .count()
                < CANDIDATES
    }

    /// ⛔ The restart [`IceRoad::restart`] asks for, at `now`, under `credentials`.
    fn restart(&mut self, credentials: IceCreds, now: Instant) {
        self.agent.ice_restart(credentials, true);
        // Its candidates again, as lines under the new credentials, each to be told afresh.
        self.gathered = self
            .agent
            .local_candidates()
            .map(|candidate| candidate.to_sdp_string())
            .collect();
        self.told = 0;
        self.taken = 0;
        // ⛔ The relay lets the old generation's peers go, all but the pair's own (most often the
        // other end comes back there): otherwise each restart would let the other end add
        // [`CANDIDATES`] more permissions and channels, refreshed for as long as the road lasts.
        // Let go, they are no longer renewed, and lapse (`Turn::keep_only`).
        if let Some(relay) = self.relay.as_mut() {
            let kept: Vec<SocketAddr> = self
                .nominated
                .map(|(_, theirs)| theirs)
                .into_iter()
                .collect();
            relay.keep_only(&kept);
        }
        self.peers.clear();
        self.nominated = None;
        self.nominating = None;
        self.checks.clear();
        self.answered = now;
    }

    /// The server-reflexive address `mapped`, as one of this end's candidates, based on `host`.
    fn reflexive(&mut self, mapped: SocketAddr, host: SocketAddr) {
        if !self.direct || self.reflexive || mapped == host || mapped.is_ipv4() != host.is_ipv4() {
            return;
        }
        if let Ok(candidate) = Candidate::server_reflexive(mapped, host, "udp") {
            if let Some(added) = self.agent.add_local_candidate(candidate) {
                self.gathered.push(added.to_sdp_string());
                self.reflexive = true;
            }
        }
    }

    /// Time, for the agent, the TURN client and the STUN binding; what they ask to send, sent; and
    /// the pair the agent selects, as the road's senders will read it.
    fn drive(&mut self, socket: &UdpSocket, host: SocketAddr, now: Instant) -> Option<Route> {
        // The STUN binding, sent again while unanswered, then given up.
        if let Some(asking) = self.stun.as_mut() {
            if now >= asking.next {
                if asking.sends >= STUN_SENDS {
                    self.stun = None;
                } else {
                    let _ = socket.send_to(&tempo_stream::stun::request(&asking.id), asking.server);
                    asking.next = now + STUN_RTO * (1 << asking.sends);
                    asking.sends += 1;
                }
            }
        }
        // The relay: its time, its relayed address as a candidate once allocated (and where it saw
        // this end, as a server-reflexive one), and a permission for every peer.
        if let Some(relay) = self.relay.as_mut() {
            relay.handle_timeout(now);
        }
        let allocated = self
            .relay
            .as_ref()
            .and_then(|relay| Some((relay.relayed()?, relay.mapped())));
        if let (None, Some((relayed, mapped))) = (self.relayed, allocated) {
            if let Ok(candidate) = Candidate::relayed(relayed, host, "udp") {
                if let Some(added) = self.agent.add_local_candidate(candidate) {
                    self.gathered.push(added.to_sdp_string());
                    self.relayed = Some(relayed);
                }
            }
            if let Some(mapped) = mapped {
                self.reflexive(mapped, host);
            }
            if let Some(relay) = self.relay.as_mut() {
                for peer in &self.peers {
                    relay.permit(*peer, now);
                }
            }
        }
        // The agent's own time. It asks to be woken again (its `poll_timeout`), and is woken at
        // least every tick of the road's thread, which reads with that timeout.
        if self.agent.poll_timeout().is_none_or(|at| at <= now) {
            self.agent.handle_timeout(now);
        }
        while let Some(transmit) = self.agent.poll_transmit() {
            // Where each of its checks went, for its answer (`State::admits`).
            if let Some(id) = transmit
                .contents
                .get(8..20)
                .filter(|_| transmit.contents.starts_with(&[0x00, 0x01]))
                .and_then(|id| <[u8; 12]>::try_from(id).ok())
            {
                if self.checks.len() >= CHECKS_KEPT {
                    self.checks.pop_front();
                }
                self.checks.push_back((id, transmit.destination));
            }
            if Some(transmit.source) == self.relayed {
                if let Some(relay) = self.relay.as_mut() {
                    relay.send(transmit.destination, &transmit.contents, now);
                }
            } else {
                let _ = socket.send_to(&transmit.contents, transmit.destination);
            }
        }
        if let Some(relay) = self.relay.as_mut() {
            let server = relay.server();
            while let Some(datagram) = relay.poll_transmit() {
                let _ = socket.send_to(&datagram, server);
            }
        }
        while let Some(event) = self.agent.poll_event() {
            if let IceAgentEvent::NominatedSend {
                source,
                destination,
                ..
            } = event
            {
                self.nominating = Some((source, destination));
            }
        }
        // ⛔ A pair is followed only once a check this end sent on it has been answered: at the
        // shack, the controlled end, the agent follows whatever a nominating check names, though
        // nothing answered there (`is` 0.11.1, its `evaluate_nomination`); at this computer it
        // nominates only such a pair.
        if let Some((_, theirs)) = self.nominating {
            if self.agent.has_viable_remote_candidate(theirs) {
                self.nominated = self.nominating.take();
                self.answered = now;
                // Once connected, this computer checks its pair often enough that a live road
                // is never taken for a silent one ([`IceRoad::stalled`]).
                if !self.connected && self.agent.controlling() {
                    self.agent.set_max_stun_rto(CONSENT_EVERY);
                }
                self.connected = true;
            }
        }
        let (ours, theirs) = self.nominated?;
        if self.relayed == Some(ours) {
            let relay = self.relay.as_ref()?;
            Some(Route::Relayed {
                server: relay.server(),
                peer: theirs,
                wrap: relay.wrap_for(theirs, now)?,
            })
        } else {
            Some(Route::Direct(theirs))
        }
    }
}

/// A socket that counts what reaches it, named as one of the other end's host candidates: for the
/// tests that show where a road's checks go, at this computer and at the shack.
#[cfg(any(test, feature = "test-util"))]
pub struct Counter {
    socket: UdpSocket,
    heard: std::sync::atomic::AtomicUsize,
    /// Only datagrams carrying these bytes are counted ([`Counter::naming`]).
    naming: Option<Vec<u8>>,
}

#[cfg(any(test, feature = "test-util"))]
impl Counter {
    /// A counter at a port of its own on `ip`.
    pub fn on(ip: IpAddr) -> Self {
        let socket = UdpSocket::bind(SocketAddr::new(ip, 0)).expect("a counter's socket");
        socket
            .set_nonblocking(true)
            .expect("a counter's socket never waits");
        Self {
            socket,
            heard: Default::default(),
            naming: None,
        }
    }

    /// A counter that counts only the checks of a session whose offer gave `ufrag`: a check's
    /// USERNAME carries it in the clear (`<their ufrag>:<checker's ufrag>`, RFC 8445 7.2.2). Its
    /// port was another socket's a moment ago, and a check still on its way to that socket, from
    /// another session in the process or on the machine, lands here; it names another ufrag.
    pub fn naming(ip: IpAddr, ufrag: &str) -> Self {
        Self {
            naming: Some(ufrag.as_bytes().to_vec()),
            ..Self::on(ip)
        }
    }

    /// Where it listens.
    pub fn at(&self) -> SocketAddr {
        self.socket.local_addr().expect("a counter's address")
    }

    /// The host candidate line that names it.
    pub fn line(&self) -> String {
        let at = self.at();
        format!(
            "candidate:1 1 udp 2130706431 {} {} typ host",
            at.ip(),
            at.port()
        )
    }

    /// How many datagrams have reached it so far.
    pub fn heard(&self) -> usize {
        use std::sync::atomic::Ordering::Relaxed;
        let mut buffer = [0u8; 2048];
        while let Ok((n, _)) = self.socket.recv_from(&mut buffer) {
            let ours = self.naming.as_ref().is_none_or(|ufrag| {
                buffer[..n]
                    .windows(ufrag.len())
                    .any(|window| window == ufrag.as_slice())
            });
            if ours {
                self.heard.fetch_add(1, Relaxed);
            }
        }
        self.heard.load(Relaxed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::turn::stand_in::StandIn;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Arc};

    const TICK: Duration = Duration::from_millis(5);
    /// A road datagram's shape: the datagram layer's version first, and no magic cookie.
    const DATAGRAM: &[u8] = &[
        1, 7, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0, 0, 0, 1,
    ];

    fn loopback() -> SocketAddr {
        "127.0.0.1:0".parse().unwrap()
    }

    /// A loopback UDP socket below the kernel's ephemeral range, for one a test asserts hears
    /// NOTHING. Any datagram fails such a test, and a `:0` port lies in the ephemeral range, where a
    /// sender anywhere on this computer may still be aiming at a port its last owner let go; below
    /// the range only a bind that names the port can land. Drawn at random, and again if taken.
    fn below_the_ephemeral_range() -> std::net::UdpSocket {
        use std::hash::BuildHasher;
        let low = std::fs::read_to_string("/proc/sys/net/ipv4/ip_local_port_range")
            .ok()
            .and_then(|range| range.split_whitespace().next()?.parse().ok())
            .unwrap_or(32_768u16);
        let (floor, ceiling) = (20_000u16, low.min(32_768));
        (0..64u8)
            .find_map(|attempt| {
                let r = std::hash::RandomState::new().hash_one(attempt);
                let port = floor + (r % u64::from(ceiling - floor)) as u16;
                std::net::UdpSocket::bind(("127.0.0.1", port)).ok()
            })
            .expect("a free port below the ephemeral range")
    }

    fn host_only() -> Gather {
        Gather {
            direct: true,
            stun: None,
            relay: None,
        }
    }

    /// A road read by a thread of its own, as a road's thread reads it, with what it heard.
    struct Driven {
        road: Arc<IceRoad>,
        heard: mpsc::Receiver<Vec<u8>>,
        stopping: Arc<AtomicBool>,
        thread: Option<std::thread::JoinHandle<()>>,
    }

    impl Driven {
        fn new(road: IceRoad) -> Self {
            let road = Arc::new(road);
            let (tell, heard) = mpsc::channel();
            let stopping = Arc::new(AtomicBool::new(false));
            let (theirs, stop) = (road.clone(), stopping.clone());
            let thread = std::thread::spawn(move || {
                let mut buffer = [0u8; 2048];
                while !stop.load(Ordering::SeqCst) {
                    if let Ok(length) = theirs.recv(&mut buffer) {
                        let _ = tell.send(buffer[..length].to_vec());
                    }
                }
            });
            Self {
                road,
                heard,
                stopping,
                thread: Some(thread),
            }
        }

        fn heard_within(&self, wait: Duration) -> Option<Vec<u8>> {
            self.heard.recv_timeout(wait).ok()
        }
    }

    impl Drop for Driven {
        fn drop(&mut self) {
            self.stopping.store(true, Ordering::SeqCst);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    /// Waits up to five seconds for `done`, passing trickled candidates both ways meanwhile, as
    /// the link would.
    fn until(computer: &Driven, shack: &Driven, done: impl Fn() -> bool) -> bool {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(5) {
            for line in computer.road.trickle() {
                shack.road.add_candidate(&line);
            }
            for line in shack.road.trickle() {
                computer.road.add_candidate(&line);
            }
            if done() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        false
    }

    /// Both ends, each given the other's offer as the link carries it.
    fn paired(computer: Gather, shack: Gather) -> (Driven, Driven) {
        let computer = IceRoad::bind(loopback(), Role::Computer, computer, TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, shack, TICK).unwrap();
        let (to_shack, to_computer) = (computer.offer(), shack.offer());
        assert!(shack.answer(&to_shack) && computer.answer(&to_computer));
        (Driven::new(computer), Driven::new(shack))
    }

    /// ★ Two agents over loopback find each other: this computer nominates, the shack follows, and
    /// each end's pair is the other's host address, by value. A road datagram then goes each way and
    /// is heard as it was sent.
    #[test]
    fn two_agents_over_loopback_select_a_pair_and_carry_a_datagram() {
        let (computer, shack) = paired(host_only(), host_only());
        let (at_computer, at_shack) = (computer.road.host(), shack.road.host());
        assert!(until(&computer, &shack, || computer.road.route().is_some()
            && shack.road.route().is_some()));
        assert_eq!(computer.road.route(), Some(Route::Direct(at_shack)));
        assert_eq!(shack.road.route(), Some(Route::Direct(at_computer)));

        assert!(computer.road.send(DATAGRAM));
        assert_eq!(
            shack.heard_within(Duration::from_secs(2)).as_deref(),
            Some(DATAGRAM)
        );
        assert!(shack.road.send(b"\x01back"));
        assert_eq!(
            computer.heard_within(Duration::from_secs(2)).as_deref(),
            Some(&b"\x01back"[..])
        );
    }

    /// ★ A relayed-only path, through the TURN stand-in: this computer offers only its relayed
    /// address, so every check and every datagram goes through the relay. This computer's pair is
    /// the relay to the shack's host address, by its channel; the shack's is this computer's relayed
    /// address. Datagrams go both ways, and the stand-in counts them through its channel; the
    /// shack's own address sending straight to this computer, past the relay, is not heard; and the
    /// road gives its relayed address back as it goes. CONTROL: with the relay quiet, nothing
    /// arrives.
    #[test]
    fn a_relayed_only_path_goes_through_the_turn_stand_in() {
        let turn = StandIn::start("road", "throwaway-password");
        let (computer, shack) = paired(
            Gather {
                direct: false,
                stun: None,
                relay: Some(Relay {
                    server: turn.address,
                    username: "road".into(),
                    password: "throwaway-password".into(),
                }),
            },
            host_only(),
        );
        let at_shack = shack.road.host();
        assert!(until(&computer, &shack, || matches!(
            computer.road.route(),
            Some(Route::Relayed {
                wrap: Wrap::Channel(_),
                ..
            })
        ) && shack
            .road
            .route()
            .is_some()));
        let Some(Route::Relayed { server, peer, wrap }) = computer.road.route() else {
            unreachable!()
        };
        assert_eq!(
            (server, peer, wrap),
            (turn.address, at_shack, Wrap::Channel(0x4000))
        );
        let Some(Route::Direct(relayed)) = shack.road.route() else {
            panic!("the shack's pair: {:?}", shack.road.route());
        };
        assert_ne!(
            relayed,
            computer.road.host(),
            "the shack's pair is the relay"
        );
        assert_eq!(turn.seen().allocations, 1);

        let before = turn.seen();
        assert!(computer.road.send(DATAGRAM));
        assert_eq!(
            shack.heard_within(Duration::from_secs(2)).as_deref(),
            Some(DATAGRAM)
        );
        assert!(shack.road.send(b"\x01back"));
        assert_eq!(
            computer.heard_within(Duration::from_secs(2)).as_deref(),
            Some(&b"\x01back"[..])
        );
        let after = turn.seen();
        assert!(after.sent_by_channel > before.sent_by_channel);
        assert!(after.delivered_by_channel > before.delivered_by_channel);

        // The shack's own address, straight to this computer's socket, past the relay: not the
        // selected pair (that one is through the relay), so it is dropped unread.
        shack
            .road
            .socket
            .send_to(DATAGRAM, computer.road.host())
            .unwrap();
        assert_eq!(computer.heard_within(Duration::from_millis(300)), None);

        // CONTROL: the relay quiet, and nothing gets through.
        turn.mute(true);
        assert!(computer.road.send(DATAGRAM));
        assert_eq!(shack.heard_within(Duration::from_millis(300)), None);
        turn.mute(false);
        assert!(computer.road.send(DATAGRAM));
        assert_eq!(
            shack.heard_within(Duration::from_secs(2)).as_deref(),
            Some(DATAGRAM)
        );

        // And a road that goes gives its relayed address back.
        assert_eq!(turn.seen().released, 0);
        drop(computer);
        let started = Instant::now();
        while turn.seen().released == 0 && started.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(turn.seen().released, 1);
    }

    /// ★ With a direct pair selected, a datagram that comes through the relay, though from the
    /// other end's own address, is not the selected pair and is dropped unread: this computer offers
    /// its host and relayed addresses, ICE picks the direct pair, and the shack's socket sending to
    /// the relayed address is not heard, though the relay delivered it. CONTROL: the same bytes on
    /// the selected pair are.
    #[test]
    fn a_datagram_through_the_relay_is_not_heard_while_the_pair_is_direct() {
        let turn = StandIn::start("road", "throwaway-password");
        let (computer, shack) = paired(
            Gather {
                direct: true,
                stun: None,
                relay: Some(Relay {
                    server: turn.address,
                    username: "road".into(),
                    password: "throwaway-password".into(),
                }),
            },
            host_only(),
        );
        let relayed = || lock(&computer.road.state).relayed;
        assert!(until(&computer, &shack, || relayed().is_some()
            && !turn.seen().channels.is_empty()
            && computer.road.route().is_some()
            && shack.road.route().is_some()));
        assert_eq!(
            computer.road.route(),
            Some(Route::Direct(shack.road.host()))
        );
        assert!(turn.seen().delivered.is_empty());
        shack
            .road
            .socket
            .send_to(DATAGRAM, relayed().unwrap())
            .unwrap();
        assert_eq!(computer.heard_within(Duration::from_millis(300)), None);
        assert_eq!(
            turn.seen().delivered,
            vec![DATAGRAM.to_vec()],
            "the relay delivered it"
        );
        // CONTROL.
        assert!(shack.road.send(DATAGRAM));
        assert_eq!(
            computer.heard_within(Duration::from_secs(2)).as_deref(),
            Some(DATAGRAM)
        );
    }

    /// ★ A datagram from an address ICE did not select is dropped unread: the same bytes from a
    /// stranger's socket are never heard, from the selected pair they are. And before any pair is
    /// selected, nothing is heard and nothing goes.
    #[test]
    fn a_datagram_from_an_address_ice_did_not_select_is_dropped_unread() {
        let early = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        assert!(!early.send(DATAGRAM), "sent before a pair was selected");
        let stranger = UdpSocket::bind(loopback()).unwrap();
        stranger.send_to(DATAGRAM, early.host()).unwrap();
        let mut buffer = [0u8; 64];
        for _ in 0..20 {
            assert!(
                early.recv(&mut buffer).is_err(),
                "heard before a pair was selected"
            );
        }

        let (computer, shack) = paired(host_only(), host_only());
        assert!(until(&computer, &shack, || computer.road.route().is_some()
            && shack.road.route().is_some()));
        stranger.send_to(DATAGRAM, shack.road.host()).unwrap();
        assert_eq!(
            shack.heard_within(Duration::from_millis(300)),
            None,
            "a stranger was heard"
        );
        // CONTROL: the same bytes from the selected pair.
        assert!(computer.road.send(DATAGRAM));
        assert_eq!(
            shack.heard_within(Duration::from_secs(2)).as_deref(),
            Some(DATAGRAM)
        );
    }

    /// ★ A send never waits for the road's thread: with the agent's state held, as while the road's
    /// thread is in the middle of ICE's or TURN's work, a datagram still goes, and is heard.
    #[test]
    fn a_send_never_waits_for_the_roads_thread() {
        let (computer, shack) = paired(host_only(), host_only());
        assert!(until(&computer, &shack, || computer.road.route().is_some()
            && shack.road.route().is_some()));
        let held = lock(&computer.road.state);
        let (road, (done, sent)) = (computer.road.clone(), mpsc::channel());
        std::thread::spawn(move || {
            let _ = done.send(road.send(DATAGRAM));
        });
        assert_eq!(
            sent.recv_timeout(Duration::from_secs(1)),
            Ok(true),
            "the send waited for the road's thread"
        );
        drop(held);
        assert_eq!(
            shack.heard_within(Duration::from_secs(2)).as_deref(),
            Some(DATAGRAM)
        );
    }

    /// ★ This end's server-reflexive address, as a STUN server sees it (`tempo_stream::stun`'s
    /// binding request, answered by a stand-in that says 203.0.113.7:61000), is one of its
    /// candidates, its base never named.
    #[test]
    fn the_server_reflexive_address_comes_from_the_stun_server() {
        let stun = UdpSocket::bind(loopback()).unwrap();
        let stun_at = stun.local_addr().unwrap();
        let answered = std::thread::spawn(move || {
            let mut buffer = [0u8; 512];
            let (length, from) = stun.recv_from(&mut buffer).unwrap();
            let id: [u8; 12] = buffer[8..20].try_into().unwrap();
            assert_eq!(&buffer[..2], &[0, 1], "a binding request");
            assert_eq!(length, 20);
            let answer = turn::Writer::new(0x001, turn::Class::Success, &id)
                .address(0x0020, "203.0.113.7:61000".parse().unwrap())
                .finish(None);
            stun.send_to(&answer, from).unwrap();
        });
        let road = Driven::new(
            IceRoad::bind(
                loopback(),
                Role::Shack,
                Gather {
                    direct: true,
                    stun: Some(stun_at),
                    relay: None,
                },
                TICK,
            )
            .unwrap(),
        );
        let host = road.road.offer().candidates;
        assert_eq!(host.len(), 1);
        let started = Instant::now();
        let mut found = Vec::new();
        while found.is_empty() && started.elapsed() < Duration::from_secs(3) {
            found = road.road.trickle();
            std::thread::sleep(Duration::from_millis(5));
        }
        answered.join().unwrap();
        assert_eq!(found.len(), 1, "{found:?}");
        assert!(
            found[0].contains(" 203.0.113.7 61000 typ srflx raddr 0.0.0.0 rport 0"),
            "{}",
            found[0]
        );
    }

    /// ★ An offer crosses the link as JSON and back; one shaped as no end of this build makes it is
    /// refused whole: too many candidates, one not UDP, a short password, a credential outside
    /// ICE's characters, an unknown field. The credentials are 64 and 128 bits of hex, and two
    /// roads' differ.
    #[test]
    fn an_offer_crosses_the_link_and_a_strange_one_is_refused() {
        let road = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        let other = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        let offer = road.offer();
        assert_eq!((offer.ufrag.len(), offer.pwd.len()), (16, 32));
        assert!(offer
            .ufrag
            .bytes()
            .chain(offer.pwd.bytes())
            .all(|b| b.is_ascii_hexdigit()));
        assert_ne!(offer, other.offer());
        assert!(
            !format!("{offer:?}").contains(&offer.pwd),
            "the password in Debug"
        );
        let json = serde_json::to_string(&offer).unwrap();
        assert_eq!(serde_json::from_str::<Offer>(&json).unwrap(), offer);
        assert!(offer.shaped());

        let mut many = offer.clone();
        many.candidates = vec![offer.candidates[0].clone(); CANDIDATES + 1];
        let mut tcp = offer.clone();
        tcp.candidates = vec![offer.candidates[0].replace(" udp ", " tcp ")];
        let mut short = offer.clone();
        short.pwd.truncate(21);
        let mut strange = offer.clone();
        strange.ufrag = "ab:cd".into();
        for refused in [many, tcp, short, strange] {
            assert!(!refused.shaped(), "{refused:?}");
            assert!(!other.answer(&refused));
        }
        let unknown = json.replacen('{', "{\"port\":42077,", 1);
        assert!(serde_json::from_str::<Offer>(&unknown).is_err());
    }

    // ----- Where a road's checks go -----

    /// The other end's offer as the link carries it: credentials of this build's shape, and these
    /// candidates.
    fn offer_naming(candidates: Vec<String>) -> Offer {
        Offer {
            ufrag: "0011223344556677".into(),
            pwd: "00112233445566778899aabbccddeeff".into(),
            candidates,
        }
    }

    /// A road on every interface, as an internet road is bound: its host address is the one the
    /// route to the internet leaves by, on the computers these tests run on a private one.
    fn on_every_interface(role: Role, gather: Gather) -> IceRoad {
        let road = IceRoad::bind("0.0.0.0:0".parse().unwrap(), role, gather, TICK).unwrap();
        assert!(
            matches!(road.host().ip(), IpAddr::V4(own) if own.is_private()),
            "premise: this computer is on a private network ({})",
            road.host()
        );
        road
    }

    fn on_loopback() -> Counter {
        Counter::on(Ipv4Addr::LOCALHOST.into())
    }

    /// Whether `counter` heard anything within three seconds; and then half a second more, for any
    /// other road's checks begun at the same time.
    fn until_heard(counter: &Counter) -> bool {
        let started = Instant::now();
        while counter.heard() == 0 && started.elapsed() < Duration::from_secs(3) {
            std::thread::sleep(Duration::from_millis(5));
        }
        std::thread::sleep(Duration::from_millis(500));
        counter.heard() > 0
    }

    /// ⛔ An internet road never probes an address the other end names that no internet road may
    /// reach, at either end: one on this computer's loopback (in the offer) and one on the network
    /// the road itself is on (trickled) are read, and nothing ever reaches either. CONTROL: a test's
    /// road on loopback probes a loopback address it is given, within the same wait.
    #[test]
    fn an_internet_road_never_probes_loopback_or_the_network_it_is_on() {
        let heard: Vec<_> = [Role::Shack, Role::Computer]
            .into_iter()
            .map(|role| {
                let road = on_every_interface(role, host_only());
                let (loopback_one, its_network) = (on_loopback(), Counter::on(road.host().ip()));
                assert!(road.answer(&offer_naming(vec![loopback_one.line()])));
                assert!(road.add_candidate(&its_network.line()), "read");
                let probed = on_loopback();
                let control = IceRoad::bind(loopback(), role, host_only(), TICK).unwrap();
                assert!(control.answer(&offer_naming(vec![probed.line()])));
                let _driven = (Driven::new(road), Driven::new(control));
                assert!(
                    until_heard(&probed),
                    "CONTROL: {role:?}'s road on loopback probed nothing"
                );
                (role, loopback_one.heard(), its_network.heard())
            })
            .collect();
        assert_eq!(
            heard,
            [(Role::Shack, 0, 0), (Role::Computer, 0, 0)],
            "(the end, what reached this computer's loopback, what reached the road's own network)"
        );
    }

    /// ⛔ A road takes at most [`CANDIDATES`] of the other end's candidates in all, however they
    /// are named: eight lines naming one address, each a candidate of its own to the agent (their
    /// related addresses differ), fill it, and a ninth, naming another address, is read and never
    /// probed. CONTROL: the first address is probed.
    #[test]
    fn a_road_takes_at_most_eight_candidates_however_they_are_named() {
        let (first, ninth) = (on_loopback(), on_loopback());
        let at = first.at();
        let eight = (1..=CANDIDATES)
            .map(|n| {
                format!(
                    "candidate:{n} 1 udp 1694498815 {} {} typ srflx raddr 192.0.2.{n} rport {n}",
                    at.ip(),
                    at.port()
                )
            })
            .collect();
        let road = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        assert!(road.answer(&offer_naming(eight)));
        assert!(road.add_candidate(&ninth.line()), "read");
        let _road = Driven::new(road);
        assert!(
            until_heard(&first),
            "CONTROL: the first address was never probed"
        );
        assert_eq!(ninth.heard(), 0, "the ninth candidate was probed");
    }

    /// ⛔ A check from an address an internet road may not reach is never answered, so the road
    /// never takes it as a peer-reflexive candidate, and never probes it: a test's road on loopback,
    /// given the internet road's credentials and its port on loopback, checks it from there, and
    /// neither end selects a pair. CONTROL: the same checks at a road on loopback are answered, and
    /// both ends select the pair.
    #[test]
    fn a_check_from_an_address_the_road_may_not_reach_is_never_answered() {
        for internet in [false, true] {
            let road = match internet {
                true => on_every_interface(Role::Shack, host_only()),
                false => IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap(),
            };
            let checking = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
            let (ours, theirs) = (road.offer(), checking.offer());
            let at = SocketAddr::new(Ipv4Addr::LOCALHOST.into(), road.host().port());
            assert!(road.answer(&Offer {
                candidates: Vec::new(),
                ..theirs
            }));
            assert!(checking.answer(&Offer {
                candidates: vec![format!(
                    "candidate:1 1 udp 2130706431 {} {} typ host",
                    at.ip(),
                    at.port()
                )],
                ..ours
            }));
            let (road, checking) = (Driven::new(road), Driven::new(checking));
            let started = Instant::now();
            while started.elapsed() < Duration::from_millis(1500)
                && !(road.road.route().is_some() && checking.road.route().is_some())
            {
                std::thread::sleep(Duration::from_millis(5));
            }
            let routes = (road.road.route(), checking.road.route());
            if internet {
                assert_eq!(
                    routes,
                    (None, None),
                    "(the internet road's pair, the checking road's)"
                );
            } else {
                assert_eq!(
                    routes,
                    (
                        Some(Route::Direct(checking.road.host())),
                        Some(Route::Direct(at))
                    ),
                    "CONTROL: a road on loopback answers the checks"
                );
            }
        }
    }

    /// ⛔ The relay is never asked to reach an address the road may not: an internet road at this
    /// computer, relayed only, given the other end's candidates on this computer's loopback (in the
    /// offer, before its relayed address is allocated) and on the network the road is on (trickled
    /// after), asks the TURN server for no permission and sends nothing through it, and nothing
    /// reaches either address. CONTROL: a test's road on loopback, given a loopback one trickled
    /// after its allocation, is permitted it at the relay, and its checks reach it through the relay.
    #[test]
    fn the_relay_is_never_asked_to_reach_an_address_the_road_may_not() {
        let relayed = |turn: &StandIn| Gather {
            direct: false,
            stun: None,
            relay: Some(Relay {
                server: turn.address,
                username: "road".into(),
                password: "throwaway-password".into(),
            }),
        };
        let allocated = |turn: &StandIn| {
            let started = Instant::now();
            while turn.seen().allocations == 0 && started.elapsed() < Duration::from_secs(3) {
                std::thread::sleep(Duration::from_millis(5));
            }
            turn.seen().allocations == 1
        };
        // A ufrag of this test's own, and counters that count only checks naming it: each counter's
        // port was another socket's a moment ago, and a check still on its way there, from another
        // road in this process (whose offers share `offer_naming`'s) or on this machine, would be
        // counted as this road's. The CONTROL hears its checks through the same filter.
        let ours = credentials().expect("randomness").ufrag;
        let offer = |candidates| Offer {
            ufrag: ours.clone(),
            ..offer_naming(candidates)
        };
        let counter = |ip: IpAddr| Counter::naming(ip, &ours);
        let turn = StandIn::start("road", "throwaway-password");
        let road = on_every_interface(Role::Computer, relayed(&turn));
        let (loopback_one, its_network) = (
            counter(Ipv4Addr::LOCALHOST.into()),
            counter(road.host().ip()),
        );
        assert!(road.answer(&offer(vec![loopback_one.line()])));
        let road = Driven::new(road);
        assert!(
            allocated(&turn),
            "premise: the internet road has its relayed address"
        );
        assert!(road.road.add_candidate(&its_network.line()), "read");
        let control_turn = StandIn::start("road", "throwaway-password");
        let probed = counter(Ipv4Addr::LOCALHOST.into());
        let control =
            IceRoad::bind(loopback(), Role::Computer, relayed(&control_turn), TICK).unwrap();
        assert!(control.answer(&offer(Vec::new())));
        let control = Driven::new(control);
        assert!(
            allocated(&control_turn),
            "premise: the control has its relayed address"
        );
        assert!(control.road.add_candidate(&probed.line()));
        assert!(
            until_heard(&probed),
            "CONTROL: nothing reached the loopback address through the relay"
        );
        assert!(
            control_turn
                .seen()
                .permissions
                .contains(&Ipv4Addr::LOCALHOST.into()),
            "CONTROL: {:?}",
            control_turn.seen().permissions
        );
        let seen = turn.seen();
        assert_eq!(
            (
                seen.permissions,
                seen.sent_by_indication,
                seen.sent_by_channel,
                loopback_one.heard(),
                its_network.heard()
            ),
            (Vec::new(), 0, 0, 0, 0),
            "(the permissions asked, what went through the relay, what reached each address)"
        );
    }

    /// ⛔ Restarts never grow what the relay renews: each restart lets the other end name up to
    /// [`CANDIDATES`] new addresses, each given a permission and a channel at the TURN server, and
    /// those of the generation before are let go as the road restarts (kept, unrenewed, until they
    /// lapse), so after any number of restarts the relay renews at most one generation's worth
    /// (and the old pair's peer). A
    /// computer relayed only, its relayed address allocated, restarted twelve times, each time
    /// given eight fresh addresses. CONTROL: each generation's eight are taken and permitted.
    #[test]
    fn restarts_never_grow_the_relays_permissions_or_channels() {
        let turn = StandIn::start("road", "throwaway-password");
        let road = IceRoad::bind(
            loopback(),
            Role::Computer,
            Gather {
                direct: false,
                stun: None,
                relay: Some(Relay {
                    server: turn.address,
                    username: "road".into(),
                    password: "throwaway-password".into(),
                }),
            },
            TICK,
        )
        .unwrap();
        assert!(road.answer(&offer_naming(Vec::new())));
        let road = Driven::new(road);
        // The road's own relayed candidate, not the server's count: the stand-in counts the
        // allocation before its answer is sent, and until the road's thread has read that answer
        // the relay has no address, so a peer taken then is not permitted yet.
        let relayed = || lock(&road.road.state).relayed.is_some();
        let started = Instant::now();
        while !relayed() && started.elapsed() < Duration::from_secs(3) {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(relayed(), "premise: the relayed address");
        assert_eq!(turn.seen().allocations, 1, "premise: one allocation");
        let held = || lock(&road.road.state).relay.as_ref().map(Turn::held);
        for round in 1..=12u8 {
            road.road.restart_at(Instant::now()).expect("a new offer");
            let lines = (1..=CANDIDATES)
                .map(|n| format!("candidate:{n} 1 udp 2130706431 127.0.{round}.{n} 9 typ host"))
                .collect();
            assert!(road.road.answer(&offer_naming(lines)));
            assert_eq!(
                held(),
                Some((CANDIDATES, CANDIDATES)),
                "after restart {round}: (permissions, channels) kept"
            );
        }
    }

    /// `(probed though refused, refused though taken)` for an internet road, by address.
    fn misread(refused: &[&str], taken: &[&str]) -> (Vec<String>, Vec<String>) {
        let reaches = |at: &&str| Reach::Internet.reaches(at.parse().unwrap());
        (
            refused
                .iter()
                .filter(|at| reaches(at))
                .map(|at| at.to_string())
                .collect(),
            taken
                .iter()
                .filter(|at| !reaches(at))
                .map(|at| at.to_string())
                .collect(),
        )
    }
    const NONE: (Vec<String>, Vec<String>) = (Vec::new(), Vec::new());

    /// ⛔ The carrier-grade NAT's shared space, 100.64/10, is no address of the internet: a carrier's
    /// own customers, and the machines of a Tailscale network, are numbered there. Over Tailscale
    /// the LAN road is the way.
    #[test]
    fn an_internet_road_never_probes_a_carrier_nats_shared_space() {
        let refused = [
            "100.64.0.0:9",
            "100.64.0.1:41641",
            "100.100.100.100:53",
            "100.85.152.128:41641",
            "100.127.255.255:9",
            "[::ffff:100.64.1.2]:9",
            "[64:ff9b::6440:102]:9",
            "[2002:6440:102::1]:9",
        ];
        let taken = [
            "100.63.255.255:9",
            "100.128.0.0:9",
            "99.255.255.255:9",
            "101.0.0.0:9",
        ];
        assert_eq!(
            misread(&refused, &taken),
            NONE,
            "(probed though refused, refused though taken)"
        );
    }

    /// ⛔ The benchmarking block, 198.18/15 (RFC 2544), is a test network's, never the internet's.
    #[test]
    fn an_internet_road_never_probes_the_benchmarking_block() {
        let refused = [
            "198.18.0.0:9",
            "198.18.0.1:3478",
            "198.19.255.255:9",
            "[::ffff:198.19.1.1]:9",
            "[2002:c612:1::1]:9",
        ];
        let taken = ["198.17.255.255:9", "198.20.0.0:9", "198.51.100.9:50000"];
        assert_eq!(
            misread(&refused, &taken),
            NONE,
            "(probed though refused, refused though taken)"
        );
    }

    /// ⛔ The IETF's protocol assignments, 192.0.0/24 (RFC 6890): special addresses such as DS-Lite's
    /// and the dummy 192.0.0.8, none an end of an internet road.
    #[test]
    fn an_internet_road_never_probes_the_ietfs_protocol_block() {
        let refused = [
            "192.0.0.0:9",
            "192.0.0.1:9",
            "192.0.0.8:9",
            "192.0.0.255:9",
            "[::ffff:192.0.0.170]:9",
        ];
        let taken = ["191.255.255.255:9", "192.0.1.0:9", "192.0.2.1:3478"];
        assert_eq!(
            misread(&refused, &taken),
            NONE,
            "(probed though refused, refused though taken)"
        );
    }

    /// ⛔ The reserved 240/4, broadcast at its top, is nobody's unicast address.
    #[test]
    fn an_internet_road_never_probes_the_reserved_block() {
        let refused = [
            "240.0.0.0:9",
            "240.0.0.1:9",
            "250.1.2.3:9",
            "255.255.255.254:9",
            "255.255.255.255:9",
            "[::ffff:240.0.0.1]:9",
            "[64:ff9b::f000:1]:9",
        ];
        let taken = ["223.255.255.255:9", "8.8.8.8:3478"];
        assert_eq!(
            misread(&refused, &taken),
            NONE,
            "(probed though refused, refused though taken)"
        );
    }

    /// ⛔ IPv6 is probed only in its global unicast space, 2000::/3: never the old site-local
    /// fec0::/10, the discard prefix, or any block outside it (unique-local and the rest are in
    /// `an_internet_road_reaches_the_internet_alone`).
    #[test]
    fn an_internet_road_probes_ipv6_only_in_its_global_unicast_space() {
        let refused = [
            "[fec0::1]:9",
            "[fed0::1]:9",
            "[feff:ffff::1]:9",
            "[100::1]:9",
            "[1fff:ffff::1]:9",
            "[4000::1]:9",
            "[e000::1]:9",
            "[fbff::1]:9",
            "[fe7f::1]:9",
        ];
        let taken = [
            "[2000::1]:9",
            "[2001:db8::1]:40000",
            "[2606:4700:4700::1111]:3478",
            "[3fff:ffff::1]:9",
        ];
        assert_eq!(
            misread(&refused, &taken),
            NONE,
            "(probed though refused, refused though taken)"
        );
    }

    /// ⛔ An IPv6 address that carries an IPv4 one is that IPv4 address, held to the internet road's
    /// IPv4 rule: IPv4-mapped and IPv4-compatible, NAT64's well-known and local-use prefixes, 6to4,
    /// and Teredo (its client inverted). Each carrying a private, a loopback or a shared address is
    /// refused; each carrying an address of the internet is taken.
    #[test]
    fn an_internet_road_reads_every_form_that_carries_an_ipv4_address_as_that_address() {
        let refused = [
            // 10.0.0.1, 127.0.0.1 and 100.64.1.2, in each form.
            "[::ffff:10.0.0.1]:9",
            "[::10.0.0.1]:9",
            "[::127.0.0.1]:9",
            "[::100.64.1.2]:9",
            "[64:ff9b::a00:1]:9",
            "[64:ff9b::7f00:1]:9",
            // NAT64's local-use prefix, private by its /48, /56, /64 and /96 readings in turn.
            "[64:ff9b:1:a01:71:708:90a:b0c]:9",
            "[64:ff9b:1:cb0a:71:708:90a:b0c]:9",
            "[64:ff9b:1:cb01:a:708:90a:b0c]:9",
            "[64:ff9b:1:cb01:71:708:a0a:b0c]:9",
            "[2002:a00:1::1]:9",
            "[2002:7f00:1::1]:9",
            "[2001:0:4136:e378:8000:63bf:f5ff:fffe]:9",
            "[2001:0:4136:e378:8000:63bf:9bbf:fefd]:9",
        ];
        let taken = [
            "[::ffff:8.8.8.8]:9",
            "[::203.0.113.7]:9",
            "[64:ff9b::cb00:7107]:9",
            "[64:ff9b:1:cb01:71:708:90a:b0c]:9",
            "[2002:cb00:7107::1]:9",
            "[2001:0:4136:e378:8000:63bf:34ff:8ef8]:9",
        ];
        assert_eq!(
            misread(&refused, &taken),
            NONE,
            "(probed though refused, refused though taken)"
        );
    }

    /// ⛔ The rule, by value. An internet road refuses each class, and each in its IPv4-mapped form,
    /// and port 0; it takes an address of the internet, the edges of each private block among them.
    /// Through the road, the kind of candidate the other end names changes nothing: a private
    /// address is refused as a server-reflexive or relayed one too, and a server-reflexive, relayed
    /// or IPv6 host address of the internet is taken; each refusal is counted, and what is taken is
    /// the road's peers. A test's road on loopback reaches loopback alone.
    #[test]
    fn an_internet_road_reaches_the_internet_alone() {
        let refused = [
            // This computer: loopback, and unspecified ("this network").
            "127.0.0.1:4532",
            "127.255.255.254:9",
            "[::1]:9",
            "[::ffff:127.0.0.1]:9",
            "0.0.0.0:9",
            "0.1.2.3:9",
            "[::]:9",
            "[::ffff:0.0.0.0]:9",
            // A group: multicast, and IPv4's broadcast.
            "224.0.0.251:5353",
            "239.255.255.250:1900",
            "[ff02::1]:9",
            "[ff05::1:3]:547",
            "[::ffff:239.255.255.250]:1900",
            "255.255.255.255:9",
            "[::ffff:255.255.255.255]:9",
            // A link's own address, a cloud's metadata service among them.
            "169.254.169.254:80",
            "169.254.0.1:9",
            "[fe80::1]:9",
            "[febf::1]:9",
            "[::ffff:169.254.169.254]:80",
            // A private network, IPv4's and IPv6's unique-local.
            "10.0.0.1:9",
            "172.16.0.1:9",
            "172.31.255.254:9",
            "192.168.1.1:9",
            "[::ffff:10.1.2.3]:9",
            "[::ffff:192.168.1.1]:9",
            "[fc00::1]:9",
            "[fd12:3456::1]:9",
            // Port 0, at an address otherwise taken.
            "198.51.100.7:0",
            "[2001:db8::1]:0",
        ];
        let taken = [
            "8.8.8.8:3478",
            "203.0.113.7:61000",
            "1.1.1.1:65535",
            "1.0.0.0:9",
            "9.255.255.255:9",
            "11.0.0.0:9",
            "126.255.255.255:9",
            "128.0.0.0:9",
            "169.253.255.255:9",
            "169.255.0.0:9",
            "172.15.255.255:9",
            "172.32.0.0:9",
            "192.167.255.255:9",
            "192.169.0.0:9",
            "223.255.255.255:9",
            "[2606:4700:4700::1111]:3478",
            "[2001:db8::1]:9",
            "[::ffff:8.8.8.8]:9",
        ];
        let reaches = |reach: Reach, at: &str| reach.reaches(at.parse().unwrap());
        let wrong: Vec<_> = refused
            .iter()
            .filter(|at| reaches(Reach::Internet, at))
            .chain(taken.iter().filter(|at| !reaches(Reach::Internet, at)))
            .collect();
        assert!(wrong.is_empty(), "read the wrong way: {wrong:?}");
        let on_loopback: Vec<_> = [
            "127.0.0.1:9",
            "[::1]:9",
            "[::ffff:127.0.0.1]:9",
            "127.0.0.1:0",
            "10.0.0.1:9",
            "8.8.8.8:9",
        ]
        .iter()
        .map(|at| reaches(Reach::Loopback, at))
        .collect();
        assert_eq!(on_loopback, [true, true, true, false, false, false]);

        let road = on_every_interface(Role::Shack, host_only());
        assert_eq!(lock(&road.state).reach, Reach::Internet);
        assert!(road.answer(&offer_naming(Vec::new())));
        for line in [
            "candidate:1 1 udp 1694498815 192.168.1.1 9 typ srflx raddr 0.0.0.0 rport 0",
            "candidate:2 1 udp 16777215 10.0.0.1 9 typ relay raddr 0.0.0.0 rport 0",
            "candidate:3 1 udp 2130706431 127.0.0.1 9 typ host",
            "candidate:4 1 udp 1694498815 203.0.113.7 61000 typ srflx raddr 0.0.0.0 rport 0",
            "candidate:5 1 udp 16777215 198.51.100.9 50000 typ relay raddr 0.0.0.0 rport 0",
            "candidate:6 1 udp 2130706431 2001:db8::1 40000 typ host",
        ] {
            assert!(road.add_candidate(line), "read: {line}");
        }
        let state = lock(&road.state);
        assert_eq!(
            (state.peers.clone(), state.taken, state.refused),
            (
                vec![
                    "203.0.113.7:61000".parse().unwrap(),
                    "198.51.100.9:50000".parse().unwrap(),
                    "[2001:db8::1]:40000".parse().unwrap()
                ],
                3,
                3
            ),
            "(the road's peers, how many it took, how many it refused)"
        );
    }

    // ----- Malformed and replayed checks -----

    /// A Binding error response under transaction `id` whose first attribute is
    /// MESSAGE-INTEGRITY: `is` 0.11.1 parses it, then panics verifying it.
    fn integrity_first(id: &[u8; 12]) -> Vec<u8> {
        turn::Writer::new(0x001, turn::Class::Error, id).finish(Some(b"no key is needed"))
    }

    /// A check as the other end signs one: under `ufrag`s `theirs:ours` and `key`, from the
    /// controlling end (this computer) unless `controlled`, nominating when `nominate`.
    fn check_as(theirs: &str, ours: &str, key: &str, nominate: bool, id: [u8; 12]) -> Vec<u8> {
        signed_check(theirs, ours, key, nominate, false, id)
    }

    fn signed_check(
        theirs: &str,
        ours: &str,
        key: &str,
        nominate: bool,
        controlled: bool,
        id: [u8; 12],
    ) -> Vec<u8> {
        let mut check = turn::Writer::new(0x001, turn::Class::Request, &id)
            .attribute(0x0006, format!("{theirs}:{ours}").as_bytes())
            .attribute(0x0024, &1_862_270_975u32.to_be_bytes());
        if nominate {
            check = check.attribute(0x0025, &[]);
        }
        let role = if controlled { 0x8029 } else { 0x802A };
        check
            .attribute(role, &7u64.to_be_bytes())
            .finish(Some(key.as_bytes()))
    }

    /// The other end's peer-reflexive candidates at `road`.
    fn peer_reflexive(road: &IceRoad) -> usize {
        lock(&road.state)
            .agent
            .remote_candidates()
            .filter(|c| c.kind() == is::CandidateKind::PeerReflexive)
            .count()
    }

    /// ⛔ A STUN message whose first attribute is MESSAGE-INTEGRITY never reaches the agent, from a
    /// stranger or from the other end's own address: the shack's own check is seen on the path, and
    /// an error response to it, carrying its transaction id and that shape, reaches the shack's
    /// socket from both. The road's thread reads on. PREMISE: `is` panics verifying that message
    /// (the fuzz's own crashing input, and this one).
    #[test]
    fn a_stun_message_with_its_integrity_first_never_reaches_the_agent() {
        let fuzzed = "011100202112a442f3f442b22b6834a9785f7e430008001498f89100e2984820b4ef6c\
                      5545338c0581fd02b4802800044cadb2aa";
        let fuzzed: Vec<u8> = (0..fuzzed.len() / 2)
            .map(|i| u8::from_str_radix(&fuzzed[2 * i..2 * i + 2], 16).unwrap())
            .collect();
        for premise in [fuzzed, integrity_first(&[7; 12])] {
            let message = StunMessage::parse(&premise).expect("premise: it parses");
            let verified = std::panic::catch_unwind(|| message.verify(b"key", |_, _| [0; 20]));
            assert!(verified.is_err(), "premise: `is` panics verifying it");
        }

        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        assert!(shack.answer(&computer.offer()));
        computer
            .socket
            .set_read_timeout(Some(Duration::from_millis(5)))
            .unwrap();
        let mut buffer = [0u8; 2048];
        let started = Instant::now();
        let id: [u8; 12] = loop {
            assert!(started.elapsed() < Duration::from_secs(3), "no check");
            let _ = shack.recv(&mut buffer);
            if let Ok((n, _)) = computer.socket.recv_from(&mut buffer) {
                if StunMessage::parse(&buffer[..n]).is_ok_and(|m| m.is_binding_request()) {
                    break buffer[8..20].try_into().unwrap();
                }
            }
        };
        let stranger = UdpSocket::bind(loopback()).unwrap();
        stranger
            .send_to(&integrity_first(&id), shack.host())
            .unwrap();
        computer
            .socket
            .send_to(&integrity_first(&id), shack.host())
            .unwrap();
        let read = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            for _ in 0..40 {
                let _ = shack.recv(&mut buffer);
            }
        }));
        assert!(read.is_ok(), "the road's thread panicked");
    }

    /// The shack's road, given an offer under [`offer_naming`]'s credentials naming no candidate,
    /// with no thread: a test hands it packets from any source (`State::take`) and drives it.
    fn shack_alone() -> (IceRoad, String) {
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        assert!(shack.answer(&offer_naming(Vec::new())));
        let ufrag = shack.offer().ufrag;
        (shack, ufrag)
    }

    /// `packet` from `from` at `road`, then driven, as its thread does.
    fn hand(road: &IceRoad, packet: &[u8], from: SocketAddr) -> Option<usize> {
        let mut buffer = [0u8; 2048];
        buffer[..packet.len()].copy_from_slice(packet);
        let now = Instant::now();
        let mut state = lock(&road.state);
        let heard = state.take(&mut buffer, packet.len(), from, road.host, now);
        let route = state.drive(&road.socket, road.host, now);
        drop(state);
        *lock(&road.route) = route;
        heard
    }

    /// ⛔ One check, replayed from many addresses, makes at most [`CANDIDATES`] peer-reflexive
    /// candidates: a check signed as the other end signs one reaches the shack from 200 addresses
    /// in turn. CONTROL: the first is answered.
    #[test]
    fn one_check_replayed_from_many_addresses_makes_few_candidates() {
        let (shack, ufrag) = shack_alone();
        let pwd = shack.offer().pwd;
        let check = check_as(&ufrag, "0011223344556677", &pwd, false, [3; 12]);
        let first = UdpSocket::bind(loopback()).unwrap();
        first
            .set_read_timeout(Some(Duration::from_secs(1)))
            .unwrap();
        hand(&shack, &check, first.local_addr().unwrap());
        let mut buffer = [0u8; 512];
        let (n, _) = first.recv_from(&mut buffer).expect("CONTROL: answered");
        assert!(StunMessage::parse(&buffer[..n]).is_ok_and(|m| m.is_successful_binding_response()));
        for i in 1..200u16 {
            let from = SocketAddr::new(Ipv4Addr::new(127, 0, 1, 1).into(), 20_000 + i);
            hand(&shack, &check, from);
        }
        assert_eq!(peer_reflexive(&shack), CANDIDATES);
    }

    /// ⛔ A nomination is followed only once this end's own check to it has been answered: a
    /// nominating check from a socket that never answers the shack's checks selects nothing.
    /// CONTROL, the path a computer behind a NAT that maps each destination apart takes (its
    /// address known to the shack only by its checks): once that socket answers, under the other
    /// end's password, the shack's pair is it.
    #[test]
    fn a_nomination_is_followed_only_once_this_ends_own_check_is_answered() {
        let (shack, ufrag) = shack_alone();
        let pwd = shack.offer().pwd;
        let peer = UdpSocket::bind(loopback()).unwrap();
        peer.set_read_timeout(Some(Duration::from_millis(5)))
            .unwrap();
        let at = peer.local_addr().unwrap();
        hand(
            &shack,
            &check_as(&ufrag, "0011223344556677", &pwd, true, [4; 12]),
            at,
        );
        let mut buffer = [0u8; 2048];
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(400) {
            let _ = shack.recv(&mut buffer);
        }
        assert_eq!(
            shack.route(),
            None,
            "followed a nomination nobody answered at"
        );

        // CONTROL: the peer answers the shack's checks.
        let started = Instant::now();
        while shack.route().is_none() && started.elapsed() < Duration::from_secs(3) {
            let _ = shack.recv(&mut buffer);
            while let Ok((n, from)) = peer.recv_from(&mut buffer) {
                let Ok(message) = StunMessage::parse(&buffer[..n]) else {
                    continue;
                };
                if message.is_binding_request() {
                    let id: [u8; 12] = buffer[8..20].try_into().unwrap();
                    let answer = turn::Writer::new(0x001, turn::Class::Success, &id)
                        .address(0x0020, from)
                        .finish(Some(b"00112233445566778899aabbccddeeff"));
                    peer.send_to(&answer, from).unwrap();
                }
            }
        }
        assert_eq!(shack.route(), Some(Route::Direct(at)));

        // And once a pair is selected, a check from any other address is never answered, and is
        // no candidate.
        let other = below_the_ephemeral_range();
        other
            .set_read_timeout(Some(Duration::from_millis(300)))
            .unwrap();
        let before = peer_reflexive(&shack);
        hand(
            &shack,
            &check_as(&ufrag, "0011223344556677", &pwd, true, [5; 12]),
            other.local_addr().unwrap(),
        );
        assert!(other.recv_from(&mut buffer).is_err(), "answered");
        assert_eq!(peer_reflexive(&shack), before);
        assert_eq!(shack.route(), Some(Route::Direct(at)));
    }

    /// ⛔ At this computer, once a pair is selected, a check from any address the shack's
    /// candidates do not name is never answered and is no candidate: the computer is never
    /// rebound, and a check relayed by someone who replayed one is not answered here. CONTROL:
    /// before a pair is selected, the same check is answered.
    #[test]
    fn this_computer_takes_no_new_address_once_it_has_its_pair() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        assert!(computer.answer(&offer_naming(Vec::new())));
        let ours = computer.offer();
        let check = |id| signed_check(&ours.ufrag, "0011223344556677", &ours.pwd, false, true, id);
        let mut buffer = [0u8; 512];
        let stranger = UdpSocket::bind(loopback()).unwrap();
        stranger
            .set_read_timeout(Some(Duration::from_millis(300)))
            .unwrap();
        hand(&computer, &check([6; 12]), stranger.local_addr().unwrap());
        assert!(stranger.recv_from(&mut buffer).is_ok(), "CONTROL: answered");
        assert_eq!(peer_reflexive(&computer), 1, "CONTROL: a candidate");

        lock(&computer.state).nominated = Some((computer.host(), stranger.local_addr().unwrap()));
        let later = below_the_ephemeral_range();
        later
            .set_read_timeout(Some(Duration::from_millis(300)))
            .unwrap();
        hand(&computer, &check([7; 12]), later.local_addr().unwrap());
        assert!(later.recv_from(&mut buffer).is_err(), "answered");
        assert_eq!(peer_reflexive(&computer), 1, "a candidate");
    }

    /// One road's turn on simulated time, as `IceRoad::recv` takes it, with every packet waiting on
    /// its socket; and what arrived, as an observer on the path sees it.
    fn pump(road: &IceRoad, now: Instant, tap: &mut Vec<Vec<u8>>) {
        let mut buffer = [0u8; 2048];
        while let Ok((n, from)) = road.socket.recv_from(&mut buffer) {
            tap.push(buffer[..n].to_vec());
            let _ = lock(&road.state).take(&mut buffer, n, from, road.host, now);
        }
        let route = lock(&road.state).drive(&road.socket, road.host, now);
        *lock(&road.route) = route;
    }

    /// ⛔ A nominating check replayed from another address never moves the shack's pair: the two
    /// ends pair with this computer known to the shack by a server-reflexive candidate (as behind
    /// a NAT), an observer on the path captures this computer's nominating check and replays it
    /// from an address of its own. The shack's pair stays this computer's, its datagrams are still
    /// the ones heard, the observer's are not, and nothing the shack sends reaches the observer.
    #[test]
    fn a_replayed_nomination_from_another_address_never_moves_the_pair() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        for road in [&computer, &shack] {
            road.socket.set_nonblocking(true).unwrap();
        }
        let at_computer = computer.host();
        let mut offer = computer.offer();
        offer.candidates = vec![format!(
            "candidate:2 1 udp {} {} {} typ srflx raddr 10.0.0.2 rport 5000",
            (100u32 << 24) | (65535 << 8) | 255,
            at_computer.ip(),
            at_computer.port()
        )];
        assert!(shack.answer(&offer) && computer.answer(&shack.offer()));
        let nominating = |p: &Vec<u8>| {
            StunMessage::parse(p).is_ok_and(|m| m.is_binding_request() && m.use_candidate())
        };
        let mut now = Instant::now();
        let mut taps = Vec::new();
        let started = Instant::now();
        while !(shack.route().is_some() && taps.iter().any(nominating)) {
            assert!(started.elapsed() < Duration::from_secs(5), "never paired");
            now += Duration::from_millis(10);
            std::thread::sleep(Duration::from_millis(1));
            pump(&computer, now, &mut Vec::new());
            pump(&shack, now, &mut taps);
        }
        assert_eq!(shack.route(), Some(Route::Direct(at_computer)));
        let captured = taps.into_iter().find(nominating).unwrap();
        let before = peer_reflexive(&shack);

        let observer = UdpSocket::bind(loopback()).unwrap();
        observer.set_nonblocking(true).unwrap();
        let at_observer = observer.local_addr().unwrap();
        for _ in 0..3 {
            observer.send_to(&captured, shack.host()).unwrap();
            for _ in 0..200 {
                now += Duration::from_millis(20);
                std::thread::sleep(Duration::from_micros(200));
                pump(&computer, now, &mut Vec::new());
                pump(&shack, now, &mut Vec::new());
                assert_eq!(
                    shack.route(),
                    Some(Route::Direct(at_computer)),
                    "the pair moved"
                );
            }
        }
        assert_eq!(
            peer_reflexive(&shack),
            before,
            "the observer is a candidate"
        );
        let datagram = [1u8, 1, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0, 9];
        let heard = |from| {
            let mut buffer = [0u8; 64];
            buffer[..datagram.len()].copy_from_slice(&datagram);
            lock(&shack.state).take(&mut buffer, datagram.len(), from, shack.host, now)
        };
        assert_eq!(
            (heard(at_computer), heard(at_observer)),
            (Some(datagram.len()), None),
            "(heard from this computer, from the observer)"
        );
        assert!(shack.send(b"\x01to-the-computer"));
        std::thread::sleep(Duration::from_millis(20));
        let mut buffer = [0u8; 2048];
        while let Ok((n, _)) = observer.recv_from(&mut buffer) {
            assert_ne!(
                &buffer[..n],
                b"\x01to-the-computer",
                "it reached the observer"
            );
        }
    }

    /// ⛔ A rebinding after selection is refused, and the road fails safe: this computer is known to
    /// the shack as a server-reflexive N1, a forwarding "NAT" carries both ways, and after the pair
    /// is selected the mapping moves to N2, so the shack sees this computer's checks and datagrams
    /// from N2 and what it sends to N1 is lost. The shack never moves to N2 (an onlooker could
    /// otherwise forge its way there) and hears nothing from N2: the road falls silent, so the
    /// station's presence lapses and transmit halts, as for any silent road, and the command link's
    /// Stop is untouched. Restarting ICE over the link is how such a road will recover.
    #[test]
    fn a_rebinding_after_selection_is_refused_and_the_road_fails_safe() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        let front = UdpSocket::bind(loopback()).unwrap(); // the shack, as this computer sees it
        let n1 = UdpSocket::bind(loopback()).unwrap(); // this computer's first public mapping
        let n2 = UdpSocket::bind(loopback()).unwrap(); // and after it rebinds
        for socket in [&computer.socket, &shack.socket, &front, &n1, &n2] {
            socket.set_nonblocking(true).unwrap();
        }
        let line = |kind: &str, at: SocketAddr, preference: u32| {
            let related = if kind == "srflx" {
                " raddr 10.0.0.2 rport 5000"
            } else {
                ""
            };
            format!(
                "candidate:{preference} 1 udp {} {} {} typ {kind}{related}",
                (preference << 24) | (65535 << 8) | 255,
                at.ip(),
                at.port()
            )
        };
        let (at_n1, at_n2) = (n1.local_addr().unwrap(), n2.local_addr().unwrap());
        let mut to_shack = computer.offer();
        to_shack.candidates = vec![line("srflx", at_n1, 100)];
        let mut to_computer = shack.offer();
        to_computer.candidates = vec![line("host", front.local_addr().unwrap(), 126)];
        assert!(shack.answer(&to_shack) && computer.answer(&to_computer));
        let mut buffer = [0u8; 2048];
        let mut step = |now: Instant, rebound: bool| {
            pump(&computer, now, &mut Vec::new());
            let mapping = if rebound { &n2 } else { &n1 };
            while let Ok((n, _)) = front.recv_from(&mut buffer) {
                let _ = mapping.send_to(&buffer[..n], shack.host());
            }
            pump(&shack, now, &mut Vec::new());
            while let Ok((n, _)) = mapping.recv_from(&mut buffer) {
                let _ = front.send_to(&buffer[..n], computer.host());
            }
            if rebound {
                while n1.recv_from(&mut buffer).is_ok() {}
            }
        };
        let mut now = Instant::now();
        let started = Instant::now();
        while shack.route().is_none() || computer.route().is_none() {
            assert!(started.elapsed() < Duration::from_secs(5), "never paired");
            now += Duration::from_millis(10);
            std::thread::sleep(Duration::from_micros(300));
            step(now, false);
        }
        assert_eq!(shack.route(), Some(Route::Direct(at_n1)));
        for _ in 0..500 {
            now += Duration::from_millis(20);
            std::thread::sleep(Duration::from_micros(300));
            step(now, true);
            assert_eq!(shack.route(), Some(Route::Direct(at_n1)), "the pair moved");
        }
        assert_eq!(peer_reflexive(&shack), 0, "N2 is a candidate");
        let datagram = [1u8, 1, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0, 9];
        let mut buffer = [0u8; 64];
        buffer[..datagram.len()].copy_from_slice(&datagram);
        assert_eq!(
            lock(&shack.state).take(&mut buffer, datagram.len(), at_n2, shack.host, now),
            None,
            "a datagram from N2 was heard"
        );
    }

    /// An observer captures this computer's nominating check once the two ends are paired (this
    /// computer known to the shack as server-reflexive), replays it to the shack from its own
    /// address, and gets the shack's checks to that address answered by this computer itself:
    /// relayed to this computer from the observer's address, or, when `forged`, handed to this
    /// computer as if from the shack's own address, with every answer passed back to the shack.
    /// The shack's pair at the end.
    fn hijacked(forged: bool, restarted: bool) -> (Option<Route>, SocketAddr) {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        for road in [&computer, &shack] {
            road.socket.set_nonblocking(true).unwrap();
        }
        let at_computer = computer.host();
        let mut offer = computer.offer();
        offer.candidates = vec![format!(
            "candidate:2 1 udp {} {} {} typ srflx raddr 10.0.0.2 rport 5000",
            (100u32 << 24) | (65535 << 8) | 255,
            at_computer.ip(),
            at_computer.port()
        )];
        assert!(shack.answer(&offer) && computer.answer(&shack.offer()));
        let nominating = |p: &Vec<u8>| {
            StunMessage::parse(p).is_ok_and(|m| m.is_binding_request() && m.use_candidate())
        };
        let mut now = Instant::now();
        let mut taps = Vec::new();
        let started = Instant::now();
        while !(shack.route().is_some() && taps.iter().any(nominating)) {
            assert!(started.elapsed() < Duration::from_secs(5), "never paired");
            now += Duration::from_millis(10);
            std::thread::sleep(Duration::from_millis(1));
            pump(&computer, now, &mut Vec::new());
            pump(&shack, now, &mut taps);
        }
        assert_eq!(shack.route(), Some(Route::Direct(at_computer)));
        if restarted {
            // Restarted over the link, and paired again: the check captured is one of the new
            // credentials'.
            restart_over_the_link(&computer, &shack, now, Some(offer.candidates.clone()), None);
            taps.clear();
            let started = Instant::now();
            while !(shack.route().is_some() && taps.iter().any(nominating)) {
                assert!(
                    started.elapsed() < Duration::from_secs(5),
                    "never paired again"
                );
                now += Duration::from_millis(10);
                std::thread::sleep(Duration::from_millis(1));
                pump(&computer, now, &mut Vec::new());
                pump(&shack, now, &mut taps);
            }
            assert_eq!(shack.route(), Some(Route::Direct(at_computer)));
        }
        let captured = taps.into_iter().find(nominating).unwrap();
        let observer = UdpSocket::bind(loopback()).unwrap();
        observer.set_nonblocking(true).unwrap();
        observer.send_to(&captured, shack.host()).unwrap();
        let mut buffer = [0u8; 2048];
        let mut relayed = 0;
        for _ in 0..600 {
            now += Duration::from_millis(20);
            std::thread::sleep(Duration::from_micros(300));
            pump(&computer, now, &mut Vec::new());
            pump(&shack, now, &mut Vec::new());
            while let Ok((n, _)) = observer.recv_from(&mut buffer) {
                let Ok(message) = StunMessage::parse(&buffer[..n]) else {
                    continue;
                };
                if message.is_binding_request() {
                    relayed += 1;
                    if forged {
                        let mut copy = buffer;
                        let _ = lock(&computer.state).take(
                            &mut copy,
                            n,
                            shack.host(),
                            computer.host,
                            now,
                        );
                    } else {
                        observer.send_to(&buffer[..n], at_computer).unwrap();
                    }
                } else if message.is_successful_binding_response() {
                    observer.send_to(&buffer[..n], shack.host()).unwrap();
                }
            }
        }
        assert_eq!(relayed, 0, "the shack checked the observer's address");
        (shack.route(), at_computer)
    }

    /// ⛔ A replayed nomination whose checks the observer relays to this computer and back never
    /// moves the shack's pair: this computer never answers a check from a new address once it has
    /// its pair.
    #[test]
    fn a_replayed_nomination_relayed_to_this_computer_never_moves_the_pair() {
        let (route, at_computer) = hijacked(false, false);
        assert_eq!(route, Some(Route::Direct(at_computer)), "hijacked");
    }

    /// ⛔ The same, on roads restarted over the link and paired again: a restart gives a replayed
    /// nomination no way in.
    #[test]
    fn after_a_restart_a_replayed_nomination_relayed_to_this_computer_never_moves_the_pair() {
        let (route, at_computer) = hijacked(false, true);
        assert_eq!(route, Some(Route::Direct(at_computer)), "hijacked");
    }

    /// ⛔ A replayed nomination whose check reaches this computer under the shack's own address
    /// (a forged source) never moves the shack's pair: this computer's answer goes to the shack,
    /// not from where the shack's check went, and an answer is taken only from where its check
    /// went (RFC 8445 §7.2.5.2.1), which `is` 0.11.1 does not ask.
    #[test]
    fn a_replayed_nomination_answered_under_a_forged_source_never_moves_the_pair() {
        let (route, at_computer) = hijacked(true, false);
        assert_eq!(route, Some(Route::Direct(at_computer)), "hijacked");
    }

    /// ⛔ The same, on roads restarted over the link and paired again.
    #[test]
    fn after_a_restart_a_replayed_nomination_answered_under_a_forged_source_never_moves_the_pair() {
        let (route, at_computer) = hijacked(true, true);
        assert_eq!(route, Some(Route::Direct(at_computer)), "hijacked");
    }

    /// ⛔ An onlooker on this computer's network, who sees its traffic and can forge a source
    /// address but drops nothing, never moves the shack's pair: it replays a captured nominating
    /// check to the shack from its own address X, hands any check the shack sends to X on to this
    /// computer under the shack's own address, and re-sends from X a copy of each answer it sees
    /// this computer send the shack. Once a pair is selected, neither end takes a new address, so
    /// the shack never checks X.
    #[test]
    fn an_onlooker_forging_and_copying_answers_never_moves_the_pair() {
        onlooker(false);
    }

    /// ⛔ The same, on roads restarted over the link and paired again.
    #[test]
    fn after_a_restart_an_onlooker_forging_and_copying_answers_never_moves_the_pair() {
        onlooker(true);
    }

    fn onlooker(restarted: bool) {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        for road in [&computer, &shack] {
            road.socket.set_nonblocking(true).unwrap();
        }
        let at_computer = computer.host();
        let mut offer = computer.offer();
        offer.candidates = vec![format!(
            "candidate:2 1 udp {} {} {} typ srflx raddr 10.0.0.2 rport 5000",
            (100u32 << 24) | (65535 << 8) | 255,
            at_computer.ip(),
            at_computer.port()
        )];
        assert!(shack.answer(&offer) && computer.answer(&shack.offer()));
        let nominating = |p: &Vec<u8>| {
            StunMessage::parse(p).is_ok_and(|m| m.is_binding_request() && m.use_candidate())
        };
        let mut now = Instant::now();
        let mut taps = Vec::new();
        let started = Instant::now();
        while !(shack.route().is_some() && taps.iter().any(nominating)) {
            assert!(started.elapsed() < Duration::from_secs(5), "never paired");
            now += Duration::from_millis(10);
            std::thread::sleep(Duration::from_millis(1));
            pump(&computer, now, &mut Vec::new());
            pump(&shack, now, &mut taps);
        }
        if restarted {
            restart_over_the_link(&computer, &shack, now, Some(offer.candidates.clone()), None);
            taps.clear();
            let started = Instant::now();
            while !(shack.route().is_some() && taps.iter().any(nominating)) {
                assert!(
                    started.elapsed() < Duration::from_secs(5),
                    "never paired again"
                );
                now += Duration::from_millis(10);
                std::thread::sleep(Duration::from_millis(1));
                pump(&computer, now, &mut Vec::new());
                pump(&shack, now, &mut taps);
            }
        }
        let captured = taps.into_iter().find(nominating).unwrap();
        let observer = UdpSocket::bind(loopback()).unwrap();
        observer.set_nonblocking(true).unwrap();
        let at_observer = observer.local_addr().unwrap();
        observer.send_to(&captured, shack.host()).unwrap();
        let mut buffer = [0u8; 2048];
        let mut forwarded: Vec<[u8; 12]> = Vec::new();
        for _ in 0..600 {
            now += Duration::from_millis(20);
            std::thread::sleep(Duration::from_micros(300));
            pump(&computer, now, &mut Vec::new());
            // The shack's socket, the onlooker seeing what reaches it.
            while let Ok((n, from)) = shack.socket.recv_from(&mut buffer) {
                let answer = from == at_computer
                    && StunMessage::parse(&buffer[..n])
                        .is_ok_and(|m| m.is_successful_binding_response())
                    && forwarded.iter().any(|id| id[..] == buffer[8..20]);
                if answer {
                    observer.send_to(&buffer[..n], shack.host()).unwrap();
                }
                let _ = lock(&shack.state).take(&mut buffer, n, from, shack.host, now);
            }
            let route = lock(&shack.state).drive(&shack.socket, shack.host, now);
            *lock(&shack.route) = route;
            while let Ok((n, _)) = observer.recv_from(&mut buffer) {
                if StunMessage::parse(&buffer[..n]).is_ok_and(|m| m.is_binding_request()) {
                    forwarded.push(buffer[8..20].try_into().unwrap());
                    let mut copy = buffer;
                    let _ =
                        lock(&computer.state).take(&mut copy, n, shack.host(), computer.host, now);
                }
            }
            assert_ne!(shack.route(), Some(Route::Direct(at_observer)), "hijacked");
        }
        assert_eq!(shack.route(), Some(Route::Direct(at_computer)));
        assert!(
            forwarded.is_empty(),
            "the shack checked the onlooker's address"
        );
    }

    /// ⛔ An answer is taken only from where this end sent that check (RFC 8445 §7.2.5.2.1, which
    /// `is` 0.11.1 does not ask): this computer checks two of the other end's candidates, R1 and
    /// R2, and a correctly signed answer to its check to R1 arrives from R2 — the pair to R1 is
    /// not made good by it. CONTROL: the same answer from R1 is.
    #[test]
    fn an_answer_from_anywhere_but_where_its_check_went_is_not_taken() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let (r1, r2) = (
            UdpSocket::bind(loopback()).unwrap(),
            UdpSocket::bind(loopback()).unwrap(),
        );
        r1.set_read_timeout(Some(Duration::from_millis(5))).unwrap();
        let (at_r1, at_r2) = (r1.local_addr().unwrap(), r2.local_addr().unwrap());
        let host = |at: SocketAddr| {
            format!(
                "candidate:1 1 udp 2130706431 {} {} typ host",
                at.ip(),
                at.port()
            )
        };
        assert!(computer.answer(&offer_naming(vec![host(at_r1), host(at_r2)])));
        let mut buffer = [0u8; 2048];
        let started = Instant::now();
        let id: [u8; 12] = loop {
            assert!(started.elapsed() < Duration::from_secs(3), "no check to R1");
            let _ = computer.recv(&mut buffer);
            if let Ok((n, _)) = r1.recv_from(&mut buffer) {
                if StunMessage::parse(&buffer[..n]).is_ok_and(|m| m.is_binding_request()) {
                    break buffer[8..20].try_into().unwrap();
                }
            }
        };
        let answer = turn::Writer::new(0x001, turn::Class::Success, &id)
            .address(0x0020, computer.host())
            .finish(Some(b"00112233445566778899aabbccddeeff"));
        let viable = |computer: &IceRoad| {
            lock(&computer.state)
                .agent
                .has_viable_remote_candidate(at_r1)
        };
        r2.send_to(&answer, computer.host()).unwrap();
        for _ in 0..40 {
            let _ = computer.recv(&mut buffer);
        }
        assert!(
            !viable(&computer),
            "an answer from R2 made the pair to R1 good"
        );
        // CONTROL.
        r1.send_to(&answer, computer.host()).unwrap();
        for _ in 0..40 {
            let _ = computer.recv(&mut buffer);
        }
        assert!(
            viable(&computer),
            "CONTROL: the answer from R1 was not taken"
        );
    }

    // ----- Restarting over the link -----

    /// Both roads restarted as the link carries it: this computer's `restart` with its new offer
    /// (its candidates as `to_shack` names them, when it does), the shack's restart and its new
    /// offer back in the `restarted` (as `to_computer` names them, when it does), each end taking
    /// the other's.
    fn restart_over_the_link(
        computer: &IceRoad,
        shack: &IceRoad,
        now: Instant,
        to_shack: Option<Vec<String>>,
        to_computer: Option<Vec<String>>,
    ) {
        let mut asked = computer.restart_at(now).expect("the computer's new offer");
        if let Some(candidates) = to_shack {
            asked.candidates = candidates;
        }
        let mut answered = shack.restart_at(now).expect("the shack's new offer");
        if let Some(candidates) = to_computer {
            answered.candidates = candidates;
        }
        assert!(shack.answer(&asked) && computer.answer(&answered));
    }

    /// ★ A rebinding is recovered by a restart over the link, within three seconds: this computer
    /// is known to the shack as a server-reflexive N1 behind a forwarding "NAT", and the two pair.
    /// CONTROL: for three seconds after, carrying nothing, the road is never taken for a silent one
    /// (this computer checks its pair every half second and the shack answers). Then the mapping
    /// moves to N2: the shack refuses N2 (as it must, `a_rebinding_after_selection_is_refused_*`),
    /// so this computer hears no answer, finds the road stalled after 1.5 s, and the two restart
    /// as the link carries it (this computer still naming its stale N1). The shack learns N2 from
    /// this computer's first check under the new credentials and pairs there, through its own
    /// answered check; a datagram from N2 is then heard, and one from N1 is not.
    #[test]
    fn a_rebinding_is_recovered_by_a_restart_over_the_link_within_three_seconds() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let shack = IceRoad::bind(loopback(), Role::Shack, host_only(), TICK).unwrap();
        let front = UdpSocket::bind(loopback()).unwrap(); // the shack, as this computer sees it
        let n1 = UdpSocket::bind(loopback()).unwrap(); // this computer's first public mapping
        let n2 = UdpSocket::bind(loopback()).unwrap(); // and after it rebinds
        for socket in [&computer.socket, &shack.socket, &front, &n1, &n2] {
            socket.set_nonblocking(true).unwrap();
        }
        let line = |kind: &str, at: SocketAddr, preference: u32| {
            let related = if kind == "srflx" {
                " raddr 10.0.0.2 rport 5000"
            } else {
                ""
            };
            format!(
                "candidate:{preference} 1 udp {} {} {} typ {kind}{related}",
                (preference << 24) | (65535 << 8) | 255,
                at.ip(),
                at.port()
            )
        };
        let (at_n1, at_n2, at_front) = (
            n1.local_addr().unwrap(),
            n2.local_addr().unwrap(),
            front.local_addr().unwrap(),
        );
        let (to_shack, to_computer) = (
            vec![line("srflx", at_n1, 100)],
            vec![line("host", at_front, 126)],
        );
        let mut asked = computer.offer();
        asked.candidates = to_shack.clone();
        let mut answered = shack.offer();
        answered.candidates = to_computer.clone();
        assert!(shack.answer(&asked) && computer.answer(&answered));
        let mut buffer = [0u8; 2048];
        let mut step = |now: Instant, rebound: bool| {
            pump(&computer, now, &mut Vec::new());
            let mapping = if rebound { &n2 } else { &n1 };
            while let Ok((n, _)) = front.recv_from(&mut buffer) {
                let _ = mapping.send_to(&buffer[..n], shack.host());
            }
            pump(&shack, now, &mut Vec::new());
            while let Ok((n, _)) = mapping.recv_from(&mut buffer) {
                let _ = front.send_to(&buffer[..n], computer.host());
            }
            if rebound {
                while n1.recv_from(&mut buffer).is_ok() {}
            }
        };
        let mut now = Instant::now();
        let started = Instant::now();
        while shack.route().is_none() || computer.route().is_none() {
            assert!(started.elapsed() < Duration::from_secs(5), "never paired");
            now += Duration::from_millis(10);
            std::thread::sleep(Duration::from_micros(300));
            step(now, false);
        }
        assert_eq!(shack.route(), Some(Route::Direct(at_n1)));
        // CONTROL: a live road carrying nothing is never stalled.
        for _ in 0..150 {
            now += Duration::from_millis(20);
            std::thread::sleep(Duration::from_micros(300));
            step(now, false);
            assert!(
                !computer.stalled(now),
                "a live road was taken for a silent one"
            );
        }

        let rebound = now;
        let mut restarted = None;
        while shack.route() != Some(Route::Direct(at_n2))
            || computer.route() != Some(Route::Direct(at_front))
        {
            assert!(
                now - rebound <= Duration::from_secs(3),
                "not recovered within 3 s (restarted after {:?})",
                restarted.map(|at: Instant| at - rebound)
            );
            now += Duration::from_millis(20);
            std::thread::sleep(Duration::from_micros(300));
            step(now, true);
            if restarted.is_none() && computer.stalled(now) {
                restarted = Some(now);
                assert!(
                    computer.route().is_some() && shack.route().is_some(),
                    "a pair was let go before the restart"
                );
                restart_over_the_link(
                    &computer,
                    &shack,
                    now,
                    Some(to_shack.clone()),
                    Some(to_computer.clone()),
                );
                // ⛔ While the roads restart, nothing goes on them.
                assert_eq!((computer.route(), shack.route()), (None, None));
                assert!(!computer.send(DATAGRAM) && !shack.send(DATAGRAM));
            }
        }
        // 1.5 s from the last answer, which came up to one consent check before the rebinding.
        let silent = restarted.expect("restarted") - rebound;
        assert!(
            silent >= RESTART_SILENCE - CONSENT_EVERY
                && silent < RESTART_SILENCE + Duration::from_millis(100),
            "restarted {silent:?} after the rebinding"
        );
        let datagram = [1u8, 1, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0, 9];
        let heard = |from| {
            let mut buffer = [0u8; 64];
            buffer[..datagram.len()].copy_from_slice(&datagram);
            lock(&shack.state).take(&mut buffer, datagram.len(), from, shack.host, now)
        };
        assert_eq!(
            (heard(at_n2), heard(at_n1)),
            (Some(datagram.len()), None),
            "(heard from N2, from N1)"
        );
        assert!(!computer.stalled(now), "stalled once recovered");
    }

    /// ⛔ A restart forgets the old credentials: a check captured before it, replayed from a new
    /// address while the road is pairing again (when a new address may still become a candidate),
    /// is never answered and is no candidate. CONTROL: a check signed under the new credentials,
    /// from the same address, is answered.
    #[test]
    fn a_check_captured_before_a_restart_is_never_answered_after_it() {
        let (shack, ufrag) = shack_alone();
        let pwd = shack.offer().pwd;
        let captured = check_as(&ufrag, "0011223344556677", &pwd, true, [8; 12]);
        let renewed = shack.restart().expect("the shack's new offer");
        assert_ne!(
            (renewed.ufrag.as_str(), renewed.pwd.as_str()),
            (ufrag.as_str(), pwd.as_str())
        );
        assert!(shack.answer(&offer_naming(Vec::new())));
        let observer = below_the_ephemeral_range();
        observer
            .set_read_timeout(Some(Duration::from_millis(300)))
            .unwrap();
        let at = observer.local_addr().unwrap();
        let mut buffer = [0u8; 512];
        hand(&shack, &captured, at);
        assert!(observer.recv_from(&mut buffer).is_err(), "answered");
        assert_eq!(peer_reflexive(&shack), 0, "a candidate");
        // CONTROL.
        let fresh = check_as(
            &renewed.ufrag,
            "0011223344556677",
            &renewed.pwd,
            false,
            [9; 12],
        );
        hand(&shack, &fresh, at);
        assert!(observer.recv_from(&mut buffer).is_ok(), "CONTROL: answered");
    }

    /// ⛔ Only an answer under the other end's credentials, from its end of the pair, keeps a road
    /// from being taken for a silent one: this computer pairs with R (R answers its check), then
    /// hears nothing for longer than [`RESTART_SILENCE`]. An answer to a check to R signed with
    /// another key, from R, leaves it stalled (a stranger cannot hold off a restart); so does a
    /// correctly signed one from anywhere else; and so does a correctly signed answer to its check
    /// to R2, another of the other end's candidates (of lower priority, so the pair stays R), from
    /// R2: the agent takes it, but it is not an answer on the pair. CONTROL: R's next check,
    /// answered from R and signed, ends it.
    #[test]
    fn only_a_signed_answer_from_the_pair_keeps_a_road_from_stalling() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        let (r, other, r2) = (
            UdpSocket::bind(loopback()).unwrap(),
            UdpSocket::bind(loopback()).unwrap(),
            UdpSocket::bind(loopback()).unwrap(),
        );
        r.set_read_timeout(Some(Duration::from_millis(5))).unwrap();
        r2.set_read_timeout(Some(Duration::from_millis(5))).unwrap();
        let (at_r, at_r2) = (r.local_addr().unwrap(), r2.local_addr().unwrap());
        let line = |at: SocketAddr, priority: u32| {
            format!(
                "candidate:1 1 udp {priority} {} {} typ host",
                at.ip(),
                at.port()
            )
        };
        assert!(computer.answer(&offer_naming(vec![
            line(at_r, 2_130_706_431),
            line(at_r2, 1_694_498_815),
        ])));
        let key = b"00112233445566778899aabbccddeeff";
        let answer = |id: &[u8; 12], key: &[u8]| {
            turn::Writer::new(0x001, turn::Class::Success, id)
                .address(0x0020, computer.host())
                .finish(Some(key))
        };
        let mut buffer = [0u8; 2048];
        // The next check this computer sends `socket`'s way.
        let check_to = |socket: &UdpSocket, buffer: &mut [u8; 2048]| -> [u8; 12] {
            let started = Instant::now();
            loop {
                assert!(started.elapsed() < Duration::from_secs(5), "no check");
                let _ = computer.recv(buffer);
                if let Ok((n, _)) = socket.recv_from(buffer) {
                    if StunMessage::parse(&buffer[..n]).is_ok_and(|m| m.is_binding_request()) {
                        return buffer[8..20].try_into().unwrap();
                    }
                }
            }
        };
        let id2 = check_to(&r2, &mut buffer);
        let id = check_to(&r, &mut buffer);
        r.send_to(&answer(&id, key), computer.host()).unwrap();
        let started = Instant::now();
        while computer.route() != Some(Route::Direct(at_r)) {
            assert!(
                started.elapsed() < Duration::from_secs(3),
                "premise: paired with R"
            );
            let _ = computer.recv(&mut buffer);
        }
        lock(&computer.state).answered =
            Instant::now() - RESTART_SILENCE - Duration::from_millis(1);
        assert!(computer.stalled(Instant::now()));

        r.send_to(
            &answer(&id, b"not-the-other-ends-password-0000"),
            computer.host(),
        )
        .unwrap();
        other.send_to(&answer(&id, key), computer.host()).unwrap();
        r2.send_to(&answer(&id2, key), computer.host()).unwrap();
        for _ in 0..40 {
            let _ = computer.recv(&mut buffer);
        }
        assert!(
            lock(&computer.state)
                .agent
                .has_viable_remote_candidate(at_r2),
            "premise: the answer from R2 was taken"
        );
        assert_eq!(
            computer.route(),
            Some(Route::Direct(at_r)),
            "premise: the pair is R"
        );
        assert!(
            computer.stalled(Instant::now()),
            "an answer that is not the pair's, signed, held off the restart"
        );
        // CONTROL.
        let next = check_to(&r, &mut buffer);
        r.send_to(&answer(&next, key), computer.host()).unwrap();
        for _ in 0..40 {
            let _ = computer.recv(&mut buffer);
        }
        assert!(
            !computer.stalled(Instant::now()),
            "CONTROL: the pair's answer was not taken"
        );
    }

    /// ⛔ The other end's candidates from before a restart, still on their way on the link, are
    /// dropped and not counted: a line under its old username fragment, or any line while the
    /// other end's new credentials are not yet known. The link goes on (`true`). CONTROL: a line
    /// under the new ones is taken.
    #[test]
    fn a_candidate_from_before_a_restart_is_dropped() {
        let computer = IceRoad::bind(loopback(), Role::Computer, host_only(), TICK).unwrap();
        assert!(computer.answer(&offer_naming(Vec::new())));
        let line = |port: u16, ufrag: &str| {
            format!("candidate:1 1 udp 2130706431 127.0.0.1 {port} typ host ufrag {ufrag}")
        };
        computer.restart().expect("a new offer");
        assert!(computer.add_candidate(&line(40001, "0011223344556677")));
        let mut renewed = offer_naming(Vec::new());
        renewed.ufrag = "8899aabbccddeeff".into();
        assert!(computer.answer(&renewed));
        assert!(computer.add_candidate(&line(40002, "0011223344556677")));
        assert_eq!(lock(&computer.state).taken, 0, "an old line was taken");
        // CONTROL.
        assert!(computer.add_candidate(&line(40003, "8899aabbccddeeff")));
        assert_eq!(lock(&computer.state).taken, 1);
    }

    /// ⛔ No storm of restarts: this computer, its roads stalled at every look for 20 s, restarts
    /// them once every [`RESTART_EVERY`] and no more; the station takes a restart no sooner than
    /// [`RESTART_FLOOR`] after the last (and the channel ends a connection that asks sooner).
    /// CONTROL: a road that is not stalled is never restarted.
    #[test]
    fn a_restart_storm_is_paced_at_both_ends() {
        let start = Instant::now();
        let mut computer = Restarts::default();
        let restarted: Vec<Duration> = (0..1000u64)
            .map(|n| start + Duration::from_millis(20 * n))
            .filter(|&now| computer.due(true, now))
            .map(|now| now - start)
            .collect();
        assert_eq!(
            restarted,
            [0, 5, 10, 15].map(Duration::from_secs).to_vec(),
            "restarted at"
        );
        let mut quiet = Restarts::default();
        assert!(!(0..100u64).any(|n| quiet.due(false, start + Duration::from_millis(20 * n))));

        let mut station = Restarts::default();
        assert!(station.taken(start));
        assert!(!station.taken(start + RESTART_FLOOR - Duration::from_millis(1)));
        assert!(station.taken(start + RESTART_FLOOR));
        assert!(
            RESTART_EVERY > RESTART_FLOOR,
            "this computer's pace is under the floor"
        );
    }
}
