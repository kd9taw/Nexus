//! Nexus's own link to YO3DMU's **PstRotatorAz**, over the UDP control the program documents,
//! served to the rest of Nexus as a rotctld on loopback.
//!
//! The source is PstRotatorAz's own User's Manual, Rev. 2.9, "UDP Interface" (pp. 11–12):
//!
//! - It listens on its **UDP Control Port**, 12000 by default ("Communication ▸ UDP Control
//!   Port…"), once **Setup ▸ UDP Control** is ticked. The sender may be on the same PC or another
//!   one on the local network.
//! - "The port used for antenna position report is UDP Port + 1": 12001 by default.
//! - Every message starts with `<PST>` and ends with `</PST>`. The commands used here, verbatim:
//!   `<PST><AZIMUTH>85</AZIMUTH></PST>` (set azimuth to 85°), `<PST><STOP>1</STOP></PST>` (stop
//!   the rotor, switch to manual mode), `<PST><PARK>1</PARK></PST>` (stop, manual mode, park the
//!   antenna) and `<PST>AZ?</PST>`, answered on port + 1 as `AZ:xxx<CR>`.
//!
//! **PstRotator, the az/el program, on the same picker entry (#480).** Its own User's Manual,
//! Rev. 7.5, "UDP Control" (pp. 10–12), documents the same port, framing and commands, plus
//! `<PST><ELEVATION>23</ELEVATION></PST>` (set elevation to 23°) and `<PST>EL?</PST>`, answered on
//! port + 1 as `EL:yy.y<CR>`, and "You can send many commands in one message". PstRotatorAz's
//! manual has neither. So an answer to `EL?` is what tells the two apart ([`Axis`]): PstRotator
//! that answers it is declared 0–90° of elevation and sent both axes in one message; a program
//! that answers `AZ?` and not `EL?` stays azimuth-only, refused any elevation exactly as before.
//! The 1.20.0 link took every program on this entry for PstRotatorAz, so a PstRotator lost the
//! elevation Hamlib's backend used to send it.
//!
//! ⚠️ **`P <az> 0` means two things**, and the decision is what keeps them apart: to an
//! azimuth-only rotator it is the bearing alone, to an az/el one it lays the antenna on the
//! horizon. So the decision is made once and kept for the life of the link: "azimuth only" only
//! after two unanswered `EL?` (one lost reply never decides it), and until it is decided a pass's
//! elevation is answered as silence (`RPRT -5`), never refused. What remains is the moment of the
//! decision itself: a client that read the undecided `\dump_state` (azimuth only) and sends
//! `P <az> 0` milliseconds after another client's question found the elevation gets an elevation
//! of 0. A satellite track never relies on that line: its azimuth-only sends keep the reported
//! elevation (src-tauri's `send_rot_step`).
//!
//! **Why not Hamlib's PstRotator backend (model 3), which the picker used to run.** Its
//! `set_position` writes the bearing with `%f.2`, a typo for `%.2f`, so 90° goes out as
//! `90.000000.2`; it has no stop at all, so rotctld refuses `S`; its `get_position` sends `AZ?`
//! and returns a cached value at once, which is the TARGET after a move and 0 before any reply,
//! so a PstRotatorAz with UDP Control off showed a compass that looked alive; and it binds the
//! reply port to 12001 whatever control port is configured. Every one of those is a wire fact
//! from the bundled 4.7.1's `rot_pstrotator.c`, not from the manual, which is the authority here.
//!
//! **The shape.** The rest of Nexus — the Rotor pane, point-at-call, the satellite track, Nexus
//! Remote — already speaks rotctld to `127.0.0.1:<the profile's rotctld port>`. This link answers
//! there instead of a rotctld process, so none of them changes. It answers `p`, `P`, `S`, `K` and
//! `\dump_state`, the same short commands and `RPRT` codes a rotctld uses.
//!
//! **Nothing is reported as done unless PstRotatorAz answered.** UDP carries no acknowledgement,
//! and none of the commands above has a reply, so every command is followed by `AZ?`. `RPRT 0`
//! means PstRotatorAz answered it; silence is `RPRT -5` (Hamlib's timeout), and a position that
//! was not reported is never invented: the Rotor pane shows "—". NEEDS-BENCH: no PstRotatorAz has
//! run against this yet.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// The rotator model the picker saves for PstRotatorAz: Hamlib's number for it, kept so a
/// station already set up as model 3 needs no change.
pub const MODEL: u32 = 3;

/// Where PstRotatorAz listens when it runs on this PC with its default UDP Control Port.
pub const DEFAULT_TARGET: &str = "127.0.0.1:12000";

/// How long a command waits for PstRotatorAz's `AZ:` reply. Shorter than the rotctld client's
/// 1.5 s poll deadline (`rotator::read_position`), so a silent PstRotatorAz is an `RPRT -5` the
/// client reads, not a client timeout.
const ANSWER_WAIT: Duration = Duration::from_millis(1_000);

/// The pause between the two STOP datagrams ([`STOP_DATAGRAM`]).
const STOP_GAP: Duration = Duration::from_millis(50);

/// How often the listener and each connection look at the halt flag.
const TICK: Duration = Duration::from_millis(50);

/// The most bytes one command line may hold before its newline. A line past it ends the
/// connection before any of it is answered or sent to PstRotatorAz ([`serve`]).
///
/// A rotctld command is a letter or a long name and at most four short arguments: the longest
/// line Nexus's own rotator code sends, `P <az> <el>`, is under twenty bytes. Hamlib's rotctld
/// bounds each field it reads rather than the line — a long name of at most 32 characters, an
/// argument of at most 127 bytes (`MAXNAMSIZ`, `MAXARGSZ` in `tests/rotctl_parse.c`, 4.7.1) — so
/// it never holds more than one field. This link reads whole lines, so it caps the line instead,
/// at the 4 KiB the rigctld ports allow: well above the longest command Hamlib reads without
/// cutting a field (about 550 bytes), and far below a size that lets one client make the link
/// hold memory without bound by sending a line and never its newline.
const MAX_LINE_BYTES: usize = 4 * 1024;

/// Stop the rotor and switch PstRotatorAz to manual mode (manual p. 12).
///
/// ⚠️ **It is sent twice.** The manual documents one; it is sent twice because UDP has no
/// acknowledgement, so one lost datagram is a STOP that never happened, and an operator report
/// says PstRotatorAz sometimes needs a second. Stopping a stopped rotor changes nothing, so the
/// repeat costs nothing.
pub const STOP_DATAGRAM: &str = "<PST><STOP>1</STOP></PST>";

/// Stop, switch to manual mode and park the antenna where PstRotatorAz's own park setting says
/// (manual p. 12). rotctld's `K`.
pub const PARK_DATAGRAM: &str = "<PST><PARK>1</PARK></PST>";

/// Ask for the antenna position, answered on the control port + 1 as `AZ:xxx<CR>` (manual p. 12).
pub const AZ_QUERY: &str = "<PST>AZ?</PST>";

/// Ask PstRotator for the elevation, answered on the control port + 1 as `EL:yy.y<CR>`
/// (PstRotator manual p. 12). PstRotatorAz's manual has no such question: an answer is how the
/// link knows it is talking to PstRotator with an elevation axis ([`Axis`]).
pub const EL_QUERY: &str = "<PST>EL?</PST>";

/// The highest elevation the link sends or declares. PstRotator reaches 0–90°, and 0–180° only
/// with its "Setup ▸ 180 deg Elevation" ticked, which its UDP control does not report. So the
/// link declares the range every PstRotator elevation axis has, and refuses anything past it.
const MAX_EL: f64 = 90.0;

/// What `\dump_state` answers, in rotctld's protocol-1 shape, for PstRotatorAz (or a PstRotator
/// that has not answered `EL?`): azimuth only, so the Rotor pane shows no elevation axis.
const DUMP_STATE: &str = "1\n3\nmin_az=0.000000\nmax_az=360.000000\nmin_el=0.000000\n\
                          max_el=0.000000\nsouth_zero=0\nrot_type=Az\ndone\n";

/// What `\dump_state` answers once PstRotator has answered `EL?`: an elevation axis of 0–[`MAX_EL`].
const DUMP_STATE_AZEL: &str = "1\n3\nmin_az=0.000000\nmax_az=360.000000\nmin_el=0.000000\n\
                               max_el=90.000000\nsouth_zero=0\nrot_type=AzEl\ndone\n";

/// Unanswered `EL?` (each with `AZ?` answered after it) that decide "azimuth only". One lost
/// reply must not: the decision is kept for the life of the link ([`Axis::AzimuthOnly`]).
const EL_MISSES_TO_DECIDE: u8 = 2;

/// The whole degree a bearing is sent as: in [0, 360), as in the manual's own example
/// (`<AZIMUTH>85</AZIMUTH>`). Rounded BEFORE it is wrapped, so 359.6° is 0°, never 360.
fn whole_az(az_deg: f64) -> i64 {
    (az_deg.round() as i64).rem_euclid(360)
}

/// The set-azimuth datagram for `az_deg` ([`whole_az`]).
pub fn azimuth_datagram(az_deg: f64) -> String {
    format!("<PST><AZIMUTH>{}</AZIMUTH></PST>", whole_az(az_deg))
}

/// The datagram that sets both axes, for PstRotator: one message holding both commands, as its
/// manual allows ("You can send many commands in one message"), so a lost datagram loses both
/// rather than one. The elevation is a whole degree like the manual's `<ELEVATION>23</ELEVATION>`,
/// kept inside 0–[`MAX_EL`]; the caller has already refused one outside it.
pub fn azel_datagram(az_deg: f64, el_deg: f64) -> String {
    let el = el_deg.round().clamp(0.0, MAX_EL) as i64;
    format!(
        "<PST><AZIMUTH>{}</AZIMUTH><ELEVATION>{el}</ELEVATION></PST>",
        whole_az(az_deg)
    )
}

/// The angle after `key` in a position report, `AZ:xxx<CR>` or `EL:yy.y<CR>`.
fn parse_report(datagram: &[u8], key: &str) -> Option<f64> {
    let text = std::str::from_utf8(datagram).ok()?;
    text.split(['\r', '\n'])
        .find_map(|l| l.trim().strip_prefix(key)?.trim().parse::<f64>().ok())
        .filter(|deg| deg.is_finite())
}

/// The azimuth in a position report, `AZ:xxx<CR>`. `None` for anything else, including the
/// `TGA:` target report, which is where the antenna is going, not where it is.
pub fn parse_azimuth(datagram: &[u8]) -> Option<f64> {
    parse_report(datagram, "AZ:")
}

/// The elevation in PstRotator's report, `EL:yy.y<CR>`. `None` for anything else.
pub fn parse_elevation(datagram: &[u8]) -> Option<f64> {
    parse_report(datagram, "EL:")
}

/// What the link has learned about the program's elevation axis. Both decisions are kept for the
/// life of the link, so `\dump_state` changes its answer at most once, from undecided to decided:
/// a client that read "azimuth only" never has its `P <az> 0` turned into an elevation of 0 by a
/// later change of mind. Switching programs behind a running link needs the link restarted
/// (a settings change, or restarting Nexus).
#[derive(Clone, Copy, PartialEq, Debug)]
enum Axis {
    /// Not decided: `misses` unanswered `EL?` so far, each with `AZ?` answered after it.
    Unknown { misses: u8 },
    /// It answered `EL?`: PstRotator with an elevation axis.
    Elevation,
    /// It answered `AZ?` and not `EL?`, [`EL_MISSES_TO_DECIDE`] times: PstRotatorAz.
    AzimuthOnly,
}

/// PstRotatorAz's address from the rotator port box. Empty means this PC, default port.
fn resolve(target: &str) -> std::io::Result<SocketAddr> {
    let t = match target.trim() {
        "" => DEFAULT_TARGET,
        t => t,
    };
    let bad = |why: String| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "the PstRotatorAz address {t:?} is not host:port ({why}): on the same PC it is \
                 {DEFAULT_TARGET}"
            ),
        )
    };
    let addrs = t.to_socket_addrs().map_err(|e| bad(e.to_string()))?;
    prefer_ipv4(addrs).ok_or_else(|| bad("it resolved to nothing".into()))
}

/// The first IPv4 address, else the first of any family. PstRotatorAz listens on IPv4, and
/// Windows resolves "localhost" to ::1 before 127.0.0.1: taking the first would bind the reply
/// socket on [::1], where an IPv4 PstRotatorAz's answers never arrive.
fn prefer_ipv4(addrs: impl Iterator<Item = SocketAddr>) -> Option<SocketAddr> {
    let mut first = None;
    for a in addrs {
        if a.is_ipv4() {
            return Some(a);
        }
        first = first.or(Some(a));
    }
    first
}

/// The UDP socket PstRotatorAz's replies arrive on, at its control port + 1. Commands are sent
/// from it as well, so a PstRotatorAz that answers the sender's port and one that answers its own
/// port + 1 land in the same place.
///
/// ⚠️ **Loopback when PstRotatorAz is on this PC** (the default, 127.0.0.1): nothing on the
/// network can reach the socket at all. Only a PstRotatorAz on another PC needs every interface,
/// and then [`Peer::azimuth`] reads nothing whose source is not that PC.
fn bind_replies(to: SocketAddr) -> std::io::Result<UdpSocket> {
    let port = to.port();
    let reply = port.checked_add(1).ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "PstRotatorAz replies on its UDP Control Port + 1, and {port} has no port above it"
            ),
        )
    })?;
    let any: std::net::IpAddr = match to.ip() {
        ip if ip.is_loopback() => ip,
        ip if ip.is_ipv6() => Ipv6Addr::UNSPECIFIED.into(),
        _ => Ipv4Addr::UNSPECIFIED.into(),
    };
    UdpSocket::bind(SocketAddr::new(any, reply)).map_err(|e| {
        let other = port.saturating_add(2);
        std::io::Error::new(
            e.kind(),
            format!(
                "UDP port {reply} is already in use on this computer ({e}). PstRotatorAz sends \
                 its position replies there (its UDP Control Port + 1), so Nexus must listen on \
                 it. Close the program that holds {reply}, or change PstRotatorAz's \
                 Communication ▸ UDP Control Port… to another number, say {other}, and enter \
                 {host}:{other} as the rotator port here: its replies then come on {}.",
                other.saturating_add(1),
                host = to.ip(),
            ),
        )
    })
}

/// The PstRotatorAz end: where commands go and where its replies come back.
struct Peer {
    udp: UdpSocket,
    to: SocketAddr,
    /// One `AZ?` at a time, so a reply is read by the question that asked for it. Sends do not
    /// take it: a STOP never waits behind a poll.
    asking: Mutex<()>,
    /// Whether the last `AZ?` went unanswered, so a silent PstRotatorAz is logged once per
    /// episode rather than twice a second.
    silent: AtomicBool,
    /// Whether the program has an elevation axis ([`Peer::has_elevation`]). Held while it is
    /// being found out, so two clients do not ask at once.
    axis: Mutex<Axis>,
    /// Whether an elevation above [`MAX_EL`] has been logged this episode (`p`).
    beyond: AtomicBool,
    /// How many STOPs clients have sent. A move that waited for `EL?` is not sent behind one
    /// ([`Peer::turn`]).
    stops: Mutex<u64>,
}

impl Peer {
    fn send(&self, datagram: &str) -> std::io::Result<()> {
        self.udp.send_to(datagram.as_bytes(), self.to).map(|_| ())
    }

    /// The angle the program reports in answer to `query`, read by `parse`, or `None` when it
    /// did not report one within [`ANSWER_WAIT`].
    fn ask(&self, query: &str, parse: fn(&[u8]) -> Option<f64>) -> Option<f64> {
        let _one = self.asking.lock().unwrap_or_else(|e| e.into_inner());
        let mut buf = [0u8; 512];
        // A late reply to an earlier question is not the answer to this one.
        if self.udp.set_nonblocking(true).is_ok() {
            while self.udp.recv_from(&mut buf).is_ok() {}
            let _ = self.udp.set_nonblocking(false);
        }
        self.send(query).ok().and_then(|()| {
            let deadline = Instant::now() + ANSWER_WAIT;
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() || self.udp.set_read_timeout(Some(left)).is_err() {
                    return None;
                }
                match self.udp.recv_from(&mut buf) {
                    // Only PstRotatorAz's own address may report a position: anyone else who
                    // can reach the port could otherwise set the bearing the compass shows. The
                    // manual names no source PORT for replies, so none is required.
                    Ok((n, from)) if from.ip() == self.to.ip() => {
                        if let Some(deg) = parse(&buf[..n]) {
                            return Some(deg);
                        }
                    }
                    Ok(_) => {}
                    Err(e)
                        if matches!(
                            e.kind(),
                            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                        ) =>
                    {
                        return None
                    }
                    // Windows reports an ICMP "port unreachable" from an earlier send — a PC
                    // where nothing listens on the control port — as an error on the NEXT
                    // receive. It is not the answer; keep waiting until the deadline.
                    Err(_) => std::thread::sleep(TICK),
                }
            }
        })
    }

    /// The antenna azimuth, or `None` when the program did not report one within
    /// [`ANSWER_WAIT`].
    fn azimuth(&self) -> Option<f64> {
        let heard = self.ask(AZ_QUERY, parse_azimuth);
        let was_silent = self.silent.swap(heard.is_none(), Ordering::Relaxed);
        if heard.is_none() && !was_silent {
            tempo_core::applog::info(
                "rotator",
                &format!(
                    "PstRotatorAz at {} did not answer AZ? within {} ms on UDP {}: is Setup ▸ \
                     UDP Control ticked, and is its UDP Control Port {}?",
                    self.to,
                    ANSWER_WAIT.as_millis(),
                    self.to.port().saturating_add(1),
                    self.to.port()
                ),
            );
        } else if heard.is_some() && was_silent {
            tempo_core::applog::info("rotator", "PstRotatorAz is answering");
        }
        heard
    }

    /// PstRotator's elevation, or `None` when it did not report one within [`ANSWER_WAIT`].
    fn elevation(&self) -> Option<f64> {
        self.ask(EL_QUERY, parse_elevation)
    }

    /// Whether the program has already answered `EL?`. Never asks.
    fn knows_elevation(&self) -> bool {
        *self.axis.lock().unwrap_or_else(|e| e.into_inner()) == Axis::Elevation
    }

    /// Whether the program has an elevation axis, asking it when that is not decided: `Some(true)`
    /// for PstRotator, which answers `EL?`; `Some(false)` for PstRotatorAz, which answers `AZ?` and
    /// not `EL?`; `None` while undecided. "Azimuth only" takes [`EL_MISSES_TO_DECIDE`] unanswered
    /// `EL?`, each followed by an answered `AZ?`, asked in the same call (at most two seconds of
    /// waiting, inside the client's deadlines), so one lost reply never decides it. A program
    /// that answers neither (not running, UDP Control off) decides nothing, and is asked again
    /// once it answers. What it said is kept for the life of the link ([`Axis`]), so the Rotor
    /// pane's `\dump_state` every two seconds asks nothing.
    fn has_elevation(&self) -> Option<bool> {
        let mut axis = self.axis.lock().unwrap_or_else(|e| e.into_inner());
        let mut misses = match *axis {
            Axis::Elevation => return Some(true),
            Axis::AzimuthOnly => return Some(false),
            Axis::Unknown { misses } => misses,
        };
        let learned = loop {
            // The last `AZ?` went unanswered: asking now would only wait out two silences.
            if self.silent.load(Ordering::Relaxed) {
                break Axis::Unknown { misses };
            }
            if self.elevation().is_some() {
                break Axis::Elevation;
            }
            if self.azimuth().is_none() {
                break Axis::Unknown { misses };
            }
            misses += 1;
            if misses >= EL_MISSES_TO_DECIDE {
                break Axis::AzimuthOnly;
            }
        };
        match learned {
            Axis::Elevation => tempo_core::applog::info(
                "rotator",
                &format!(
                    "PstRotator at {} reports its elevation: Nexus drives elevation too \
                     (0–{MAX_EL}°)",
                    self.to
                ),
            ),
            Axis::AzimuthOnly => tempo_core::applog::info(
                "rotator",
                &format!(
                    "the program at {} reports its azimuth but not an elevation, as \
                     PstRotatorAz does: azimuth only",
                    self.to
                ),
            ),
            Axis::Unknown { .. } => {}
        }
        *axis = learned;
        match learned {
            Axis::Elevation => Some(true),
            Axis::AzimuthOnly => Some(false),
            Axis::Unknown { .. } => None,
        }
    }

    /// PstRotator's elevation for `p`: its report, unless it lies above the [`MAX_EL`] the link
    /// declares. Past 90° is PstRotator's "180 deg Elevation" setup: clamped to the declared 90°
    /// and sent back by a beam turn (`rotator::point_keeping`), it would LOWER the antenna, so it
    /// is no position and a beam turn sends nothing. A little BELOW 0 is a position: a rotor on
    /// its lower stop, or with an elevation offset, reads -0.5°, and a beam turn sends it back as
    /// 0° (`point_keeping` clamps it into the declared range), which leaves the antenna where it is.
    fn reported_elevation(&self) -> Option<f64> {
        let el = self.elevation()?;
        let beyond = el > MAX_EL;
        let was = self.beyond.swap(beyond, Ordering::Relaxed);
        if beyond && !was {
            tempo_core::applog::info(
                "rotator",
                &format!(
                    "PstRotator at {} reports an elevation of {el}°, above the {MAX_EL}° Nexus \
                     drives: the compass shows no position and a beam turn sends nothing until \
                     it is back under it",
                    self.to
                ),
            );
        }
        (!beyond).then_some(el)
    }

    /// `RPRT 0` when PstRotatorAz answers after `datagrams` went out, `RPRT -5` when it did not,
    /// `RPRT -6` when they could not be sent.
    fn command(&self, datagrams: &[&str]) -> &'static str {
        for (i, d) in datagrams.iter().enumerate() {
            if i > 0 {
                std::thread::sleep(STOP_GAP);
            }
            if self.send(d).is_err() {
                return "RPRT -6\n";
            }
        }
        self.confirmed()
    }

    fn confirmed(&self) -> &'static str {
        match self.azimuth() {
            Some(_) => "RPRT 0\n",
            None => "RPRT -5\n",
        }
    }

    fn stops(&self) -> std::sync::MutexGuard<'_, u64> {
        self.stops.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Send a move that arrived when `stops_then` STOPs had, unless another came since: finding
    /// out the elevation axis takes up to two seconds, and a STOP does not wait for it. The count
    /// is held while the datagram goes out, so a STOP is counted before the move, which is then
    /// not sent, or its own datagrams follow the move's.
    fn turn(&self, stops_then: u64, datagram: &str) -> &'static str {
        {
            let stops = self.stops();
            if *stops != stops_then {
                return "RPRT -5\n";
            }
            if self.send(datagram).is_err() {
                return "RPRT -6\n";
            }
        }
        self.confirmed()
    }
}

/// rotctld's answer to one command line. `None` asks to close the connection.
fn answer(peer: &Peer, line: &str) -> Option<String> {
    let mut words = line.split_whitespace();
    let reply = match words.next()? {
        // ⚠️ With an elevation axis, the elevation is PstRotator's own report or no position at
        // all: a beam turn keeps the elevation `p` gives (`rotator::point_keeping`), so a 0
        // invented here would send the antenna to the horizon.
        "p" | "\\get_pos" => match peer.azimuth() {
            Some(az) if !peer.knows_elevation() => format!("{az:.6}\n{:.6}\n", 0.0),
            Some(az) => match peer.reported_elevation() {
                Some(el) => format!("{az:.6}\n{el:.6}\n"),
                None => "RPRT -5\n".into(),
            },
            None => "RPRT -5\n".into(),
        },
        "P" | "\\set_pos" => {
            let stops_then = *peer.stops();
            let num = |w: Option<&str>| w.and_then(|w| w.parse::<f64>().ok());
            match (num(words.next()), num(words.next())) {
                // `P <az> 0`, the line an azimuth-only rotator is sent, finds nothing out: to a
                // program not known to have elevation it stays the azimuth it always was.
                (Some(az), Some(el))
                    if el == 0.0 && (0.0..=360.0).contains(&az) && !peer.knows_elevation() =>
                {
                    peer.turn(stops_then, &azimuth_datagram(az)).into()
                }
                // The ranges `\dump_state` declares, refused as Hamlib's frontend refuses them
                // (`RPRT -1`), so the satellite track's elevation probe learns "azimuth only".
                // ⚠️ Only once DECIDED: undecided is silence (`RPRT -5`, Hamlib's timeout), which
                // the track does not take for "no elevation axis". Refusing a slow-starting
                // PstRotator would put a pass into azimuth-only.
                (Some(az), Some(el)) if (0.0..=360.0).contains(&az) => match peer.has_elevation() {
                    Some(true) if (0.0..=MAX_EL).contains(&el) => {
                        peer.turn(stops_then, &azel_datagram(az, el)).into()
                    }
                    Some(_) => "RPRT -1\n".into(),
                    None => "RPRT -5\n".into(),
                },
                _ => "RPRT -1\n".into(),
            }
        }
        "S" | "\\stop" => {
            *peer.stops() += 1;
            peer.command(&[STOP_DATAGRAM, STOP_DATAGRAM]).into()
        }
        "K" | "\\park" => peer.command(&[PARK_DATAGRAM]).into(),
        "\\dump_state" if peer.has_elevation() == Some(true) => DUMP_STATE_AZEL.into(),
        "\\dump_state" => DUMP_STATE.into(),
        "q" | "Q" | "\\quit" => return None,
        _ => "RPRT -11\n".into(),
    };
    Some(reply)
}

/// One rotctld client, served until it hangs up, sends a line longer than [`MAX_LINE_BYTES`] or an
/// HTTP request line, or the link is dropped.
fn serve(mut conn: TcpStream, peer: Arc<Peer>, halt: Arc<AtomicBool>) {
    // An accepted socket inherits the listener's non-blocking mode on Windows.
    if conn.set_nonblocking(false).is_err() || conn.set_read_timeout(Some(TICK)).is_err() {
        return;
    }
    let mut pending = Vec::new();
    let mut buf = [0u8; 256];
    while !halt.load(Ordering::Relaxed) {
        match conn.read(&mut buf) {
            Ok(0) => return,
            Ok(n) => {
                pending.extend_from_slice(&buf[..n]);
                // A newline is looked for only where it can end a line within the cap.
                while let Some(end) = pending
                    .iter()
                    .take(MAX_LINE_BYTES + 1)
                    .position(|b| *b == b'\n')
                {
                    let line: Vec<u8> = pending.drain(..=end).collect();
                    let line = String::from_utf8_lossy(&line);
                    // A web page the operator visits can POST here with no preflight, as it can
                    // to the shared CAT port. Hang up at its request line, answering nothing, so
                    // no part of the request is ever read as a command.
                    if crate::rigctld_server::looks_like_http(&line) {
                        tempo_core::applog::info(
                            "rotator",
                            "an HTTP request on the rotctld port: a web page, not a rotator \
                             program, so the link hung up on it",
                        );
                        return;
                    }
                    let Some(reply) = answer(&peer, line.trim()) else {
                        return;
                    };
                    if conn.write_all(reply.as_bytes()).is_err() {
                        return;
                    }
                }
                // Past the cap with no newline: not a rotctld client. Hang up rather than hold
                // the line, so a connection never holds more than the cap and one read.
                if pending.len() > MAX_LINE_BYTES {
                    tempo_core::applog::info(
                        "rotator",
                        &format!(
                            "a client on the rotctld port sent a line longer than \
                             {MAX_LINE_BYTES} bytes: not a rotator program, so the link hung up \
                             on it"
                        ),
                    );
                    return;
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => return,
        }
    }
}

/// The running link: a rotctld-protocol listener on loopback, and the UDP socket to
/// PstRotatorAz. Dropping it stops both and frees both ports before it returns, so a link
/// restarted with new settings can bind them again at once.
pub struct PstRotatorLink {
    halt: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    tcp: SocketAddr,
}

impl PstRotatorLink {
    /// Start the link to the PstRotatorAz at `target` (`host:port`, its UDP Control Port; empty
    /// is [`DEFAULT_TARGET`]), answering rotctld commands on `127.0.0.1:tcp_port` (0: any free
    /// port, for a test).
    ///
    /// An `Err` names its cause in words an operator can act on: an address that is not
    /// `host:port`, the reply port held by another program, or the rotctld port taken.
    pub fn start(target: &str, tcp_port: u16) -> std::io::Result<Self> {
        let to = resolve(target)?;
        let udp = bind_replies(to)?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, tcp_port)).map_err(|e| {
            std::io::Error::new(
                e.kind(),
                format!(
                    "could not listen on 127.0.0.1:{tcp_port} for Nexus's own rotator commands \
                     ({e}): another program holds that port"
                ),
            )
        })?;
        listener.set_nonblocking(true)?;
        let tcp = listener.local_addr()?;
        let peer = Arc::new(Peer {
            udp,
            to,
            asking: Mutex::new(()),
            silent: AtomicBool::new(false),
            axis: Mutex::new(Axis::Unknown { misses: 0 }),
            beyond: AtomicBool::new(false),
            stops: Mutex::new(0),
        });
        let halt = Arc::new(AtomicBool::new(false));
        let stop = Arc::clone(&halt);
        let worker = std::thread::Builder::new()
            .name("pstrotator-link".into())
            .spawn(move || {
                let mut served: Vec<JoinHandle<()>> = Vec::new();
                while !stop.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((conn, _)) => {
                            let (peer, stop) = (Arc::clone(&peer), Arc::clone(&stop));
                            if let Ok(h) = std::thread::Builder::new()
                                .name("pstrotator-client".into())
                                .spawn(move || serve(conn, peer, stop))
                            {
                                served.push(h);
                            }
                        }
                        // Nothing waiting, or an accept that failed on its own (a client that
                        // hung up first): look again shortly.
                        Err(_) => std::thread::sleep(TICK),
                    }
                    served.retain(|h| !h.is_finished());
                }
                for h in served {
                    let _ = h.join();
                }
            })?;
        tempo_core::applog::info(
            "rotator",
            &format!(
                "PstRotatorAz link: commands to UDP {to}, replies on UDP {}, rotctld on {tcp}",
                to.port() + 1
            ),
        );
        Ok(PstRotatorLink {
            halt,
            worker: Some(worker),
            tcp,
        })
    }

    /// Where the link answers rotctld commands.
    pub fn rotctld_addr(&self) -> SocketAddr {
        self.tcp
    }

    /// True while the link is serving.
    pub fn is_alive(&self) -> bool {
        self.worker.as_ref().is_some_and(|w| !w.is_finished())
    }
}

impl Drop for PstRotatorLink {
    fn drop(&mut self) {
        self.halt.store(true, Ordering::Relaxed);
        if let Some(w) = self.worker.take() {
            let _ = w.join();
        }
    }
}

#[cfg(test)]
mod tests {
    //! Driven against a fake PstRotatorAz on real UDP sockets: it records every datagram it is
    //! sent and, when told to, answers `AZ?` on its port + 1 the way the manual says.
    use super::*;
    use crate::rotator;
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc;
    use tempo_app::test_ports::launch_port;

    /// A fake PstRotatorAz on 127.0.0.1. `answer`: the position it reports, or `None` for one
    /// with UDP Control switched off (it hears everything and says nothing).
    struct FakePst {
        port: u16,
        heard: mpsc::Receiver<String>,
        over: Arc<AtomicBool>,
    }

    /// It ends with the test that holds it: a datagram brings its thread out of `recv_from`.
    impl Drop for FakePst {
        fn drop(&mut self) {
            self.over.store(true, Ordering::SeqCst);
            if let Ok(sock) = UdpSocket::bind("127.0.0.1:0") {
                let _ = sock.send_to(b"over", ("127.0.0.1", self.port));
            }
        }
    }

    fn fake(answer: Option<&'static str>) -> (FakePst, PstRotatorLink) {
        fake_late(answer, Duration::ZERO)
    }

    /// A fake that answers each `AZ?` `late` after it is asked.
    fn fake_late(answer: Option<&'static str>, late: Duration) -> (FakePst, PstRotatorLink) {
        fake_with(answer, None, late)
    }

    /// The question PstRotator (the az/el program) answers with its elevation, `EL:yy.y<CR>`
    /// (PstRotator User's Manual Rev. 7.5, p. 12). PstRotatorAz's manual has no such question.
    const EL_QUESTION: &str = "<PST>EL?</PST>";

    /// A fake PstRotator with an elevation axis: it answers `AZ?` with `az` and `EL?` with `el`,
    /// both on its port + 1 as its manual says, except that it loses the next `lose` replies to
    /// `EL?` (`usize::MAX`: every one from now on).
    fn fake_azel(
        az: &'static str,
        el: &'static str,
    ) -> (FakePst, PstRotatorLink, Arc<AtomicUsize>) {
        let lose = Arc::new(AtomicUsize::new(0));
        let (pst, link) = fake_with(Some(az), Some((el, Arc::clone(&lose))), Duration::ZERO);
        (pst, link, lose)
    }

    fn fake_with(
        answer: Option<&'static str>,
        el: Option<(&'static str, Arc<AtomicUsize>)>,
        late: Duration,
    ) -> (FakePst, PstRotatorLink) {
        // Its reply port is its own + 1, which another test may hold: try again on a fresh one.
        for _ in 0..50 {
            let sock = UdpSocket::bind("127.0.0.1:0").expect("a loopback UDP port");
            let port = sock.local_addr().expect("its port").port();
            let link = match PstRotatorLink::start(&format!("127.0.0.1:{port}"), 0) {
                Ok(link) => link,
                Err(_) => continue,
            };
            // A new server: nothing another test's server said on this port number is its.
            rotator::forget_controller(&addr(&link));
            let (tx, heard) = mpsc::channel();
            let el = el.clone();
            // The link sends from its reply socket (`bind_replies`): only that is the link. The
            // port is an ephemeral one any process on this machine may still be sending to, and
            // a stray datagram heard as the link's would fail a test that nothing was sent.
            let link_at = SocketAddr::from((Ipv4Addr::LOCALHOST, port + 1));
            let over = Arc::new(AtomicBool::new(false));
            let ended = Arc::clone(&over);
            std::thread::spawn(move || {
                let mut buf = [0u8; 512];
                while let Ok((n, from)) = sock.recv_from(&mut buf) {
                    if ended.load(Ordering::SeqCst) {
                        return;
                    }
                    if from != link_at {
                        continue;
                    }
                    let d = String::from_utf8_lossy(&buf[..n]).to_string();
                    if let (true, Some((e, lose))) = (d == EL_QUESTION, &el) {
                        let lost = lose
                            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
                                // `usize::MAX` stays: every reply from now on is lost.
                                (n > 0).then(|| if n == usize::MAX { n } else { n - 1 })
                            })
                            .is_ok();
                        if !lost {
                            let _ = sock.send_to(e.as_bytes(), ("127.0.0.1", port + 1));
                        }
                    }
                    if let (true, Some(a)) = (d == AZ_QUERY, answer) {
                        let sock = sock.try_clone().expect("the fake's socket");
                        std::thread::spawn(move || {
                            std::thread::sleep(late);
                            let _ = sock.send_to(a.as_bytes(), ("127.0.0.1", port + 1));
                        });
                    }
                    if tx.send(d).is_err() {
                        return;
                    }
                }
            });
            return (FakePst { port, heard, over }, link);
        }
        panic!("no loopback port pair free");
    }

    impl FakePst {
        /// Every datagram heard so far, other than the position questions `AZ?` and `EL?`.
        fn commands(&self) -> Vec<String> {
            self.heard
                .try_iter()
                .filter(|d| d != AZ_QUERY && d != EL_QUESTION)
                .collect()
        }

        /// Every datagram heard until `quiet` passes without one, `AZ?` included.
        fn hears(&self, quiet: Duration) -> Vec<String> {
            std::iter::from_fn(|| self.heard.recv_timeout(quiet).ok()).collect()
        }
    }

    fn addr(link: &PstRotatorLink) -> String {
        link.rotctld_addr().to_string()
    }

    #[test]
    fn the_datagrams_are_the_manuals_bytes() {
        assert_eq!(azimuth_datagram(90.0), "<PST><AZIMUTH>90</AZIMUTH></PST>");
        assert_eq!(azimuth_datagram(85.4), "<PST><AZIMUTH>85</AZIMUTH></PST>");
        assert_eq!(azimuth_datagram(123.5), "<PST><AZIMUTH>124</AZIMUTH></PST>");
        // Rounded first, then wrapped: never 360.
        assert_eq!(azimuth_datagram(359.6), "<PST><AZIMUTH>0</AZIMUTH></PST>");
        assert_eq!(azimuth_datagram(360.0), "<PST><AZIMUTH>0</AZIMUTH></PST>");
        assert_eq!(STOP_DATAGRAM, "<PST><STOP>1</STOP></PST>");
        assert_eq!(PARK_DATAGRAM, "<PST><PARK>1</PARK></PST>");
        assert_eq!(AZ_QUERY, "<PST>AZ?</PST>");
    }

    #[test]
    fn a_position_report_is_read_and_anything_else_is_not() {
        assert_eq!(parse_azimuth(b"AZ:123\r"), Some(123.0));
        assert_eq!(parse_azimuth(b"AZ:45.5\r"), Some(45.5));
        assert_eq!(parse_azimuth(b"AZ: 7"), Some(7.0));
        assert_eq!(
            parse_azimuth(b"TGA:90\r"),
            None,
            "the target is not the position"
        );
        assert_eq!(parse_azimuth(b"AZ:\r"), None);
        assert_eq!(parse_azimuth(b"AZ:nan\r"), None);
        assert_eq!(parse_azimuth(b"hello"), None);
    }

    /// PstRotator's manual bytes for elevation (Rev. 7.5, pp. 11–12).
    #[test]
    fn pstrotators_elevation_bytes_are_its_manuals() {
        assert_eq!(EL_QUERY, EL_QUESTION);
        assert_eq!(
            azel_datagram(85.0, 23.0),
            "<PST><AZIMUTH>85</AZIMUTH><ELEVATION>23</ELEVATION></PST>"
        );
        assert_eq!(
            azel_datagram(359.6, 89.6),
            "<PST><AZIMUTH>0</AZIMUTH><ELEVATION>90</ELEVATION></PST>",
            "whole degrees, never 360 and never past 90"
        );
        assert_eq!(parse_elevation(b"EL:23.5\r"), Some(23.5));
        assert_eq!(parse_elevation(b"AZ:123.0\r"), None, "an azimuth is not it");
        assert_eq!(parse_azimuth(b"EL:23.5\r"), None, "nor the other way round");
        assert_eq!(parse_elevation(b"EL:nan\r"), None);
    }

    #[test]
    fn pointing_at_90_sends_the_documented_bytes_and_is_confirmed() {
        let (pst, link) = fake(Some("AZ:12\r"));
        rotator::point(&addr(&link), 90.0).expect("PstRotatorAz answered, so RPRT 0");
        assert_eq!(pst.commands(), vec!["<PST><AZIMUTH>90</AZIMUTH></PST>"]);
    }

    #[test]
    fn the_compass_reads_what_pstrotatoraz_reports() {
        let (_pst, link) = fake(Some("AZ:237\r"));
        assert_eq!(rotator::read_azimuth(&addr(&link)), Some(237.0));
    }

    #[test]
    fn stop_goes_out_twice_and_park_once() {
        let (pst, link) = fake(Some("AZ:12\r"));
        rotator::stop(&addr(&link)).expect("a confirmed STOP");
        assert_eq!(pst.commands(), vec![STOP_DATAGRAM, STOP_DATAGRAM]);
        // Nothing in Nexus sends rotctld's `K` today; another program on the rotctld port may.
        let mut s = TcpStream::connect(link.rotctld_addr()).expect("the rotctld port");
        s.write_all(b"K\n").expect("sent");
        let mut got = [0u8; 32];
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let n = s.read(&mut got).expect("an answer");
        assert_eq!(&got[..n], b"RPRT 0\n");
        assert_eq!(pst.commands(), vec![PARK_DATAGRAM]);
    }

    #[test]
    fn a_silent_pstrotatoraz_shows_no_position_and_confirms_nothing() {
        let (pst, link) = fake(None);
        let a = addr(&link);
        let t = Instant::now();
        assert_eq!(
            rotator::read_azimuth(&a),
            None,
            "no position, never 0 or the target"
        );
        assert!(
            t.elapsed() < Duration::from_millis(1_400),
            "{:?}",
            t.elapsed()
        );
        let e = rotator::point(&a, 90.0).expect_err("nothing confirmed the move");
        assert!(e.to_string().contains("RPRT -5"), "{e}");
        // The command still went out: it is the confirmation that is missing.
        assert_eq!(pst.commands(), vec!["<PST><AZIMUTH>90</AZIMUTH></PST>"]);
        let e = rotator::halt(&a).expect_err("an unconfirmed STOP is not a STOP");
        assert!(e.to_string().contains("RPRT -5"), "{e}");
    }

    #[test]
    fn a_reply_from_another_address_is_ignored_and_pstrotatoraz_s_own_is_read() {
        // 127.0.0.2 is this machine too, but it is not the PstRotatorAz the port box names.
        let spoof = UdpSocket::bind("127.0.0.2:0").expect("a second loopback address");
        let (pst, link) = fake_late(Some("AZ:12\r"), Duration::from_millis(150));
        let reply = ("127.0.0.1", pst.port + 1);
        let a = addr(&link);
        let flood = std::thread::spawn(move || {
            for _ in 0..30 {
                let _ = spoof.send_to(b"AZ:999\r", reply);
                std::thread::sleep(Duration::from_millis(10));
            }
        });
        assert_eq!(
            rotator::read_azimuth(&a),
            Some(12.0),
            "the spoofed bearing is not read"
        );
        flood.join().unwrap();
    }

    #[test]
    fn a_loopback_pstrotatoraz_is_heard_on_loopback_only() {
        // This PC's address on its network, if it has one: `connect` on UDP only picks a route.
        let lan = UdpSocket::bind("0.0.0.0:0")
            .and_then(|s| s.connect("192.0.2.1:9").map(|()| s))
            .and_then(|s| s.local_addr())
            .map(|a| a.ip())
            .ok()
            .filter(|ip| !ip.is_loopback() && !ip.is_unspecified());
        let Some(lan) = lan else {
            eprintln!("!! NOT RUN, and NOT A PASS: no non-loopback address on this machine");
            return;
        };
        let (pst, _link) = fake(Some("AZ:12\r"));
        // The link holds only 127.0.0.1:<reply>, so the same port on the network address is free:
        // nothing on the LAN can reach the socket the link reads.
        UdpSocket::bind((lan, pst.port + 1)).expect("the reply port is not bound on the LAN");
    }

    #[test]
    fn a_late_reply_is_not_the_answer_to_the_next_question() {
        // Each answer arrives after the question has given up on it.
        let (_pst, link) = fake_late(Some("AZ:77\r"), ANSWER_WAIT + Duration::from_millis(150));
        let a = addr(&link);
        assert_eq!(rotator::read_azimuth(&a), None);
        std::thread::sleep(Duration::from_millis(300));
        // The first answer is waiting on the socket now; the second question must not take it.
        assert_eq!(rotator::read_azimuth(&a), None);
    }

    #[test]
    fn a_silent_poll_does_not_hold_up_a_stop() {
        let (pst, link) = fake(None);
        let a = addr(&link);
        let poll = {
            let a = a.clone();
            std::thread::spawn(move || rotator::read_azimuth(&a))
        };
        // The poll's AZ? is out, and it is waiting out its second of silence.
        assert_eq!(
            pst.heard.recv_timeout(Duration::from_secs(2)).as_deref(),
            Ok(AZ_QUERY)
        );
        let stop = {
            let a = a.clone();
            std::thread::spawn(move || rotator::stop(&a))
        };
        // STOP's two datagrams arrive while the poll still waits: they do not queue behind it.
        let mut stops = Vec::new();
        while stops.len() < 2 {
            let d = pst
                .heard
                .recv_timeout(Duration::from_millis(500))
                .expect("STOP went out while the poll was still waiting");
            if d != AZ_QUERY {
                stops.push(d);
            }
        }
        assert_eq!(stops, vec![STOP_DATAGRAM, STOP_DATAGRAM]);
        assert!(!poll.is_finished(), "the poll had not given up yet");
        assert_eq!(poll.join().unwrap(), None);
        assert!(stop.join().unwrap().is_err(), "nobody confirmed it");
        rotator::tests::done_with(&a);
    }

    #[test]
    fn azimuth_only_is_declared_and_elevation_refused() {
        let (pst, link) = fake(Some("AZ:12\r"));
        let a = addr(&link);
        let limits = rotator::read_limits(&a)
            .expect("answered")
            .expect("declared");
        assert_eq!(limits.model, MODEL);
        assert_eq!((limits.min_az, limits.max_az), (0.0, 360.0));
        assert_eq!(
            limits.elevation(),
            None,
            "no elevation axis in the Rotor pane"
        );
        let e = rotator::point_azel(&a, 90.0, 30.0).expect_err("an elevation is refused");
        assert!(e.to_string().contains("RPRT -1"), "{e}");
        assert!(pst.commands().is_empty(), "a refused command sends nothing");
    }

    /// #480: PstRotator (the az/el program) answers `EL?`, so the link declares its elevation axis,
    /// reads its elevation back, and sends a pass's elevation with the azimuth, in one message as
    /// its manual allows. Before, the link took every PstRotator for PstRotatorAz.
    #[test]
    fn pstrotator_with_elevation_declares_it_and_points_both_axes() {
        let (pst, link, _) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        let a = addr(&link);
        let limits = rotator::read_limits(&a)
            .expect("answered")
            .expect("declared");
        assert_eq!(limits.model, MODEL);
        assert_eq!(limits.elevation(), Some((0.0, 90.0)), "an elevation axis");
        assert_eq!(
            rotator::read_position(&a).expect("read"),
            (12.0, Some(30.0))
        );
        rotator::point_azel(&a, 90.0, 30.0).expect("PstRotator answered, so RPRT 0");
        assert_eq!(
            pst.commands(),
            vec!["<PST><AZIMUTH>90</AZIMUTH><ELEVATION>30</ELEVATION></PST>"]
        );
    }

    /// A satellite track's first `P az el` may come before anything asked `\dump_state`: the link
    /// finds the elevation axis then, rather than refusing the pass's elevation.
    #[test]
    fn a_tracks_first_elevation_finds_the_axis_by_itself() {
        let (pst, link, _) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        rotator::point_azel(&addr(&link), 200.0, 45.4).expect("RPRT 0");
        assert_eq!(
            pst.commands(),
            vec!["<PST><AZIMUTH>200</AZIMUTH><ELEVATION>45</ELEVATION></PST>"]
        );
    }

    /// The declared range is 0–90°, and nothing past it is ever sent: an elevation above it is
    /// refused (`RPRT -1`, as Hamlib's frontend refuses one), never clamped onto the stop.
    #[test]
    fn an_elevation_past_the_declared_range_is_refused_and_sends_nothing() {
        let (pst, link, _) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        let a = addr(&link);
        rotator::read_limits(&a).expect("answered");
        let e = rotator::point_azel(&a, 90.0, 95.0).expect_err("past 90° is refused");
        assert!(e.to_string().contains("RPRT -1"), "{e}");
        assert!(pst.commands().is_empty(), "a refused command sends nothing");
    }

    /// Turning the beam on an az/el PstRotator keeps the elevation it reports, instead of laying
    /// the antenna on the horizon.
    #[test]
    fn turning_the_beam_keeps_pstrotators_elevation() {
        let (pst, link, _) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        rotator::point_keeping(&addr(&link), Some(200.0), None).expect("RPRT 0");
        assert_eq!(
            pst.commands(),
            vec!["<PST><AZIMUTH>200</AZIMUTH><ELEVATION>30</ELEVATION></PST>"]
        );
    }

    /// An elevation PstRotator did not report is no position, never 0°: a beam turn that keeps the
    /// elevation would otherwise send the antenna to the horizon.
    #[test]
    fn an_unanswered_elevation_is_no_position_and_moves_nothing() {
        let (pst, link, lose) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        let a = addr(&link);
        rotator::read_limits(&a).expect("answered");
        lose.store(usize::MAX, Ordering::Relaxed);
        let e = rotator::read_position(&a).expect_err("no elevation reported");
        assert!(e.to_string().contains("RPRT -5"), "{e}");
        rotator::point_keeping(&a, Some(200.0), None).expect_err("nothing to keep");
        assert!(
            pst.commands().is_empty(),
            "nothing was sent: {:?}",
            pst.commands()
        );
    }

    /// CONTROL: PstRotatorAz is asked about elevation twice for the life of the link (two
    /// unanswered `EL?` decide "azimuth only", so one lost reply never does), not on every
    /// `\dump_state` the Rotor pane asks (one every two seconds), and stays azimuth-only.
    #[test]
    fn pstrotatoraz_is_asked_about_elevation_twice_for_the_life_of_the_link() {
        let (pst, link) = fake(Some("AZ:12\r"));
        let a = addr(&link);
        for _ in 0..4 {
            let limits = rotator::read_limits(&a)
                .expect("answered")
                .expect("declared");
            assert_eq!(limits.elevation(), None, "azimuth only");
        }
        let asked = pst
            .hears(Duration::from_millis(300))
            .into_iter()
            .filter(|d| d == EL_QUESTION)
            .count();
        assert_eq!(asked, 2, "EL? asked twice, then never again");
    }

    /// The az/el twin of [`real_rotctld_commands_are_answered_as_before`]: the same rotctld
    /// commands, against a PstRotator with an elevation axis.
    #[test]
    fn real_rotctld_commands_to_an_azel_pstrotator() {
        let script: &[u8] = b"P 90 30\np\n\\dump_state\nP 90 0\nP 90 91\nS\nq\n";
        let want = "RPRT 0\n12.000000\n30.000000\n1\n3\nmin_az=0.000000\nmax_az=360.000000\n\
                    min_el=0.000000\nmax_el=90.000000\nsouth_zero=0\nrot_type=AzEl\ndone\n\
                    RPRT 0\nRPRT -1\nRPRT 0\n";
        let (pst, link, _) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        let mut s = client(&link);
        send(&mut s, script, 1);
        let (closed, said) = answers(&mut s, Duration::from_secs(4));
        assert_eq!(said, want);
        assert!(closed, "`q` ends the session");
        assert_eq!(
            pst.commands(),
            vec![
                "<PST><AZIMUTH>90</AZIMUTH><ELEVATION>30</ELEVATION></PST>".to_string(),
                "<PST><AZIMUTH>90</AZIMUTH><ELEVATION>0</ELEVATION></PST>".to_string(),
                STOP_DATAGRAM.to_string(),
                STOP_DATAGRAM.to_string(),
            ]
        );
    }

    /// Review F2: one lost `EL?` reply is not "azimuth only". It is asked again, the elevation is
    /// found, and no `<ELEVATION>0</ELEVATION>` ever goes out.
    #[test]
    fn one_lost_el_reply_is_asked_again_and_never_becomes_a_horizon_command() {
        let (pst, link, lose) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        let a = addr(&link);
        lose.store(1, Ordering::Relaxed);
        let l = rotator::read_limits(&a)
            .expect("answered")
            .expect("declared");
        assert_eq!(l.elevation(), Some((0.0, 90.0)), "found on the second EL?");
        rotator::point_azel(&a, 200.0, 30.0).expect("both axes");
        let sent = pst.commands();
        assert_eq!(
            sent,
            vec!["<PST><AZIMUTH>200</AZIMUTH><ELEVATION>30</ELEVATION></PST>"]
        );
        assert!(
            !sent.iter().any(|d| d.contains("<ELEVATION>0</ELEVATION>")),
            "{sent:?}"
        );
    }

    /// Review F2: "azimuth only", once decided, is kept for the life of the link. A `\dump_state`
    /// that said azimuth-only never turns into one that says elevation, so a client's `P <az> 0`
    /// keeps its azimuth-only meaning.
    #[test]
    fn azimuth_only_once_decided_is_kept() {
        let (pst, link, lose) = fake_azel("AZ:12.0\r", "EL:30.0\r");
        let a = addr(&link);
        lose.store(2, Ordering::Relaxed);
        let l = rotator::read_limits(&a)
            .expect("answered")
            .expect("declared");
        assert_eq!(l.elevation(), None, "two unanswered EL?: azimuth only");
        // The program answers EL? now; the link does not ask again.
        for _ in 0..3 {
            let l = rotator::read_limits(&a)
                .expect("answered")
                .expect("declared");
            assert_eq!(l.elevation(), None, "kept");
        }
        rotator::point(&a, 210.0).expect("an azimuth-only line");
        assert_eq!(pst.commands(), vec![azimuth_datagram(210.0)]);
    }

    /// Review F3: a program that answers nothing gets a pass's elevation answered with silence
    /// (`RPRT -5`), not a refusal (`RPRT -1`): a slow-starting PstRotator must not be taken for
    /// one with no elevation axis.
    #[test]
    fn silence_is_answered_as_silence_not_a_refusal() {
        let (pst, link) = fake(None);
        let e = rotator::point_azel(&addr(&link), 90.0, 30.0).expect_err("nothing answered");
        assert!(
            !rotator::says_unsupported(&e),
            "silence read as a refusal: {e}"
        );
        assert!(e.to_string().contains("RPRT -5"), "{e}");
        assert!(pst.commands().is_empty(), "nothing undecided is sent");
    }

    /// A move that waits to find out the elevation axis (up to two seconds) is not sent behind a
    /// STOP that came meanwhile.
    #[test]
    fn a_stop_ends_a_move_that_waits_for_the_elevation_axis() {
        let (pst, link, lose) = fake_azel("AZ:12.0\r", "EL:45.0\r");
        let a = addr(&link);
        lose.store(1, Ordering::Relaxed);
        let to = a.clone();
        let mover = std::thread::spawn(move || rotator::point_azel(&to, 90.0, 30.0));
        // The first `EL?` is out, and its answer is lost: a second of waiting.
        while pst
            .heard
            .recv_timeout(Duration::from_secs(5))
            .expect("a question")
            != EL_QUESTION
        {}
        rotator::stop(&a).expect("RPRT 0");
        mover.join().expect("the mover").expect_err("stopped");
        let sent = pst.commands();
        assert!(!sent.is_empty(), "the STOP went out");
        assert!(sent.iter().all(|d| d == STOP_DATAGRAM), "{sent:?}");
        // The next move goes: it was asked for after the STOP.
        rotator::point_azel(&a, 90.0, 30.0).expect("RPRT 0");
        assert_eq!(pst.commands(), [azel_datagram(90.0, 30.0)]);
    }

    /// Review F4: PstRotator with 180° elevation reports past 90°. That is outside the range the
    /// link declares, so it is no position: a beam turn sends nothing, rather than clamping the
    /// kept elevation to 90° and lowering the antenna.
    /// REVIEW R2: an elevation a little under the horizon (a rotor resting on its lower stop
    /// reads -0.5°) must still be a position, so a beam turn at the horizon works.
    #[test]
    fn review_a_slightly_negative_elevation_is_still_a_position() {
        let (_pst, link, _) = fake_azel("AZ:12.0\r", "EL:-0.5\r");
        let a = addr(&link);
        rotator::read_limits(&a).expect("answered");
        let at = rotator::read_position(&a);
        eprintln!("p at -0.5: {at:?}");
        assert!(at.is_ok(), "{at:?}");
    }

    #[test]
    fn an_elevation_past_the_declared_range_is_no_position() {
        let (pst, link, _) = fake_azel("AZ:12.0\r", "EL:120.0\r");
        let a = addr(&link);
        let l = rotator::read_limits(&a)
            .expect("answered")
            .expect("declared");
        assert_eq!(l.elevation(), Some((0.0, 90.0)));
        let e = rotator::read_position(&a).expect_err("120° is not a position the link declares");
        assert!(e.to_string().contains("RPRT -5"), "{e}");
        rotator::point_keeping(&a, Some(200.0), None).expect_err("nothing to keep");
        assert!(pst.commands().is_empty(), "{:?}", pst.commands());
    }

    #[test]
    fn a_taken_reply_port_is_named_with_the_way_out() {
        let held = UdpSocket::bind("0.0.0.0:0").expect("a UDP port");
        let reply = held.local_addr().unwrap().port();
        let control = reply - 1;
        let e = PstRotatorLink::start(&format!("127.0.0.1:{control}"), 0)
            .err()
            .expect("the reply port is taken");
        let words = e.to_string();
        assert_eq!(e.kind(), std::io::ErrorKind::AddrInUse, "{words}");
        assert!(
            words.contains(&format!("UDP port {reply} is already in use")),
            "{words}"
        );
        assert!(
            words.contains(&format!("127.0.0.1:{}", control + 2)),
            "{words}"
        );
        drop(held);
    }

    #[test]
    fn localhost_prefers_the_ipv4_loopback_when_it_resolves_to_both() {
        let v4: SocketAddr = "127.0.0.1:12000".parse().unwrap();
        let v6: SocketAddr = "[::1]:12000".parse().unwrap();
        // Windows' order for "localhost": ::1 first.
        assert_eq!(prefer_ipv4([v6, v4].into_iter()), Some(v4));
        assert_eq!(prefer_ipv4([v4, v6].into_iter()), Some(v4));
        // An IPv6-only name still resolves.
        assert_eq!(prefer_ipv4([v6].into_iter()), Some(v6));
        assert_eq!(prefer_ipv4(std::iter::empty()), None);
    }

    #[test]
    fn a_localhost_target_talks_to_an_ipv4_only_pstrotatoraz() {
        // The fake listens and answers on 127.0.0.1 only.
        for _ in 0..50 {
            let sock = UdpSocket::bind("127.0.0.1:0").expect("a loopback UDP port");
            let port = sock.local_addr().expect("its port").port();
            let Ok(link) = PstRotatorLink::start(&format!("localhost:{port}"), 0) else {
                continue;
            };
            let e = UdpSocket::bind(("127.0.0.1", port + 1)).expect_err("the link holds it");
            assert_eq!(e.kind(), std::io::ErrorKind::AddrInUse);
            std::thread::spawn(move || {
                let mut buf = [0u8; 512];
                while let Ok((n, _)) = sock.recv_from(&mut buf) {
                    if &buf[..n] == AZ_QUERY.as_bytes() {
                        let _ = sock.send_to(b"AZ:123\r", ("127.0.0.1", port + 1));
                    }
                }
            });
            assert_eq!(rotator::read_azimuth(&addr(&link)), Some(123.0));
            return;
        }
        panic!("no loopback port pair free");
    }

    #[test]
    fn an_address_that_is_not_host_port_says_so() {
        let e = PstRotatorLink::start("COM3", 0)
            .err()
            .expect("not an address");
        assert!(e.to_string().contains("not host:port"), "{e}");
    }

    #[test]
    fn dropping_the_link_frees_both_ports() {
        // Both ports are bound again below, so neither is one the system picks: let go, it could
        // give such a port to another test first.
        let (control, link) = (0..50)
            .find_map(|_| {
                let control = launch_port();
                let target = format!("127.0.0.1:{control}");
                let link = PstRotatorLink::start(&target, launch_port()).ok()?;
                Some((control, link))
            })
            .expect("a free UDP port pair below the ephemeral range");
        let tcp = link.rotctld_addr();
        drop(link);
        UdpSocket::bind(("0.0.0.0", control + 1)).expect("the reply port is free again");
        TcpListener::bind(tcp).expect("the rotctld port is free again");
    }

    /// A line that begins as a real command, `P 90 0 `, filled out with `x` to `len` bytes, no
    /// newline. Read whole, its first three words turn the antenna to 90°.
    fn begins_p_90(len: usize) -> Vec<u8> {
        let mut line = b"P 90 0 ".to_vec();
        line.resize(len, b'x');
        line
    }

    /// A client on the link's rotctld port. Each write goes out as it is made (no coalescing), so
    /// a line sent in pieces arrives in pieces.
    fn client(link: &PstRotatorLink) -> TcpStream {
        let s = TcpStream::connect(link.rotctld_addr()).expect("the rotctld port");
        s.set_nodelay(true).expect("writes sent as made");
        s
    }

    /// Send `bytes` `chunk` at a time with a millisecond between writes, the way a slow (or
    /// deliberate) client sends one line in pieces. A write that fails means the link hung up:
    /// the rest is moot.
    fn send(s: &mut TcpStream, bytes: &[u8], chunk: usize) {
        for part in bytes.chunks(chunk.max(1)) {
            if s.write_all(part).is_err() {
                return;
            }
            if part.len() < bytes.len() {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    }

    /// What the link says until it hangs up or stays quiet for `quiet`: whether it hung up, and
    /// its words.
    fn answers(s: &mut TcpStream, quiet: Duration) -> (bool, String) {
        s.set_read_timeout(Some(quiet)).expect("a read timeout");
        let (mut said, mut buf) = (Vec::new(), [0u8; 512]);
        let closed = loop {
            match s.read(&mut buf) {
                Ok(0) => break true,
                Ok(n) => said.extend_from_slice(&buf[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    break false
                }
                // A reset: the link hung up with part of the line unread.
                Err(_) => break true,
            }
        };
        (closed, String::from_utf8_lossy(&said).into_owned())
    }

    /// `bytes` sent to a fresh link `chunk` at a time: everything PstRotatorAz heard, whether the
    /// link hung up, and what it answered.
    ///
    /// The link is waited on as long as the rotctld client waits for a command (4 s,
    /// `rotator::CMD_DEADLINE_MS`): the first elevation asked of PstRotatorAz waits out two
    /// unanswered `EL?` (about 2 s) before it is refused.
    fn sent(bytes: &[u8], chunk: usize) -> (Vec<String>, bool, String) {
        let (pst, link) = fake(Some("AZ:12\r"));
        let mut s = client(&link);
        send(&mut s, bytes, chunk);
        let (closed, said) = answers(&mut s, Duration::from_secs(4));
        (pst.hears(Duration::from_millis(300)), closed, said)
    }

    /// `line` sent to a fresh link with no newline and then, once the link has had time to act on
    /// it, the newline it was waiting for: everything PstRotatorAz heard, whether the link hung up
    /// before the newline came, and everything it answered.
    fn held_then_ended(line: &[u8]) -> (Vec<String>, bool, String) {
        let (pst, link) = fake(Some("AZ:12\r"));
        let mut s = client(&link);
        send(&mut s, line, line.len());
        let (closed, mut said) = answers(&mut s, Duration::from_secs(2));
        // A link still holding the line reads it whole now; one that hung up hears nothing.
        send(&mut s, b"\n", 1);
        said += &answers(&mut s, Duration::from_secs(1)).1;
        (pst.hears(Duration::from_millis(300)), closed, said)
    }

    /// An over-long line is refused whole: the link hangs up and nothing in it reaches
    /// PstRotatorAz, though it begins exactly like a command that turns the antenna to 90°. Read
    /// whole, as every line was before the cap, it turned the antenna, and the command after it
    /// turned it again, to 180°.
    #[test]
    fn a_line_past_the_length_cap_never_reaches_the_rotator() {
        let mut bytes = begins_p_90(MAX_LINE_BYTES + 64);
        bytes.extend_from_slice(b"\nP 180 0\n");
        let (heard, closed, said) = sent(&bytes, bytes.len());
        assert_eq!(
            heard,
            Vec::<String>::new(),
            "nothing in the over-long line, or after it, reached PstRotatorAz"
        );
        assert!(closed, "a line past the cap hangs up: {said:?}");
        assert_eq!(said, "", "the over-long line was answered nothing");
    }

    /// A line that never ends is dropped once it passes the cap, not held. Before the cap the link
    /// kept every byte of it, waiting for a newline, and when one came it read the line whole and
    /// turned the antenna. Now it hangs up long before, and the newline goes nowhere.
    #[test]
    fn a_line_that_never_ends_is_dropped_not_held() {
        let (heard, closed, said) = held_then_ended(&begins_p_90(64 * 1024));
        assert_eq!(
            heard,
            Vec::<String>::new(),
            "nothing in the line reached PstRotatorAz, even when its newline came"
        );
        assert!(closed, "the link hung up before the newline: {said:?}");
        assert_eq!(said, "", "the line was answered nothing");
    }

    /// The cap counts the bytes the link holds, not where a write ended: the same over-long line,
    /// sent 64 bytes at a time, is refused exactly as one write is.
    #[test]
    fn a_line_past_the_cap_split_across_many_writes_is_still_dropped() {
        let mut bytes = begins_p_90(MAX_LINE_BYTES + 64);
        bytes.extend_from_slice(b"\nP 180 0\n");
        let (heard, closed, said) = sent(&bytes, 64);
        assert_eq!(
            heard,
            Vec::<String>::new(),
            "nothing in the dripped over-long line, or after it, reached PstRotatorAz"
        );
        assert!(closed, "a dripped line past the cap hangs up too: {said:?}");
        assert_eq!(said, "", "the dripped over-long line was answered nothing");
    }

    /// The boundary is one byte: a line one byte longer than the cap is refused, though its
    /// newline arrives with it.
    #[test]
    fn a_line_one_byte_over_the_cap_is_refused() {
        let mut bytes = begins_p_90(MAX_LINE_BYTES + 1);
        bytes.push(b'\n');
        let (heard, closed, said) = sent(&bytes, bytes.len());
        assert_eq!(
            heard,
            Vec::<String>::new(),
            "the one-byte-over line never reached PstRotatorAz"
        );
        assert!(closed, "a line one byte over the cap hangs up: {said:?}");
    }

    /// One byte past the cap with no newline yet, the link hangs up there and then: it does not
    /// wait to see how the line ends.
    #[test]
    fn a_line_one_byte_past_the_cap_is_dropped_before_its_newline() {
        let (heard, closed, said) = held_then_ended(&begins_p_90(MAX_LINE_BYTES + 1));
        assert_eq!(
            heard,
            Vec::<String>::new(),
            "the one-byte-over line never reached PstRotatorAz"
        );
        assert!(
            closed,
            "one byte past the cap, the link hangs up before any newline: {said:?}"
        );
    }

    /// CONTROL: the cap does not cut a legal line. A real command whose line is exactly the cap
    /// long turns the antenna and is answered, in one write and 64 bytes at a time alike, and the
    /// `q` after it is read too.
    #[test]
    fn a_command_whose_line_is_exactly_the_cap_is_served() {
        let mut bytes = begins_p_90(MAX_LINE_BYTES);
        bytes.extend_from_slice(b"\nq\n");
        for chunk in [bytes.len(), 64] {
            let (heard, closed, said) = sent(&bytes, chunk);
            assert_eq!(
                heard,
                [azimuth_datagram(90.0), AZ_QUERY.to_string()],
                "a line of exactly the cap reaches PstRotatorAz ({chunk} bytes a write)"
            );
            assert_eq!(said, "RPRT 0\n", "and is answered ({chunk} bytes a write)");
            assert!(closed, "the `q` after it is read ({chunk} bytes a write)");
        }
    }

    /// CONTROL: a line exactly the cap long with no newline yet may still be a command, so the
    /// link holds it and waits; when the newline comes, it is served.
    #[test]
    fn a_line_of_exactly_the_cap_is_waited_on_until_its_newline() {
        let (heard, closed, said) = held_then_ended(&begins_p_90(MAX_LINE_BYTES));
        assert!(
            !closed,
            "the link waited for the newline of a line exactly the cap long"
        );
        assert_eq!(said, "RPRT 0\n", "and served the line when it came");
        assert_eq!(heard, [azimuth_datagram(90.0), AZ_QUERY.to_string()]);
    }

    /// CONTROL: what rotctld clients send is answered exactly as it was before the cap: every
    /// command the link serves and its long form, an elevation it refuses, `M` (which it does not
    /// serve), a CRLF line ending and `q`, in one write and one byte at a time alike.
    #[test]
    fn real_rotctld_commands_are_answered_as_before() {
        let script: &[u8] = b"P 90 0\np\n\\get_pos\n\\set_pos 180 0\nP 90 30\nS\n\\stop\nK\n\
                              \\park\nM 2 50\n\\dump_state\np\r\nq\n";
        let at = "12.000000\n0.000000\n";
        let want = format!(
            "RPRT 0\n{at}{at}RPRT 0\nRPRT -1\nRPRT 0\nRPRT 0\nRPRT 0\nRPRT 0\nRPRT -11\n\
             {DUMP_STATE}{at}"
        );
        let commands = [
            azimuth_datagram(90.0),
            azimuth_datagram(180.0),
            STOP_DATAGRAM.into(),
            STOP_DATAGRAM.into(),
            STOP_DATAGRAM.into(),
            STOP_DATAGRAM.into(),
            PARK_DATAGRAM.into(),
            PARK_DATAGRAM.into(),
        ];
        for chunk in [script.len(), 1] {
            let (heard, closed, said) = sent(script, chunk);
            assert_eq!(said, want, "the answers ({chunk} bytes a write)");
            // The position questions are not commands: `AZ?` confirms each one, and `P 90 30`
            // asks `EL?` once to learn that this PstRotatorAz has no elevation axis.
            let heard: Vec<String> = heard
                .into_iter()
                .filter(|d| d != AZ_QUERY && d != EL_QUESTION)
                .collect();
            assert_eq!(
                heard, commands,
                "what PstRotatorAz was sent ({chunk} bytes a write)"
            );
            assert!(closed, "`q` ends the session ({chunk} bytes a write)");
        }
    }

    /// A web page the operator visits can POST to this port: a `text/plain` form is a request a
    /// browser sends with no preflight. The link hangs up at the request line, answers nothing,
    /// and nothing in the body reaches PstRotatorAz.
    #[test]
    fn an_http_post_from_a_web_page_is_hung_up_on_at_its_request_line() {
        let bytes = b"POST / HTTP/1.1\r\n\
                      Host: 127.0.0.1:4533\r\n\
                      Content-Type: text/plain\r\n\
                      Content-Length: 14\r\n\
                      \r\n\
                      P 90 0\nS\nK\n";
        let (heard, closed, said) = sent(bytes, bytes.len());
        assert_eq!(heard, Vec::<String>::new(), "nothing reached PstRotatorAz");
        assert!(closed, "the link hung up on the web page: {said:?}");
        assert_eq!(said, "", "a web page is answered nothing");
    }

    /// The hang-up is the request line's own, not the blank line that ends a request's headers:
    /// a command right after an HTTP request line never runs.
    #[test]
    fn an_http_request_line_alone_is_hung_up_on() {
        let (heard, closed, said) = sent(b"GET / HTTP/1.1\r\nP 90 0\n", 64);
        assert_eq!(
            heard,
            Vec::<String>::new(),
            "the command after it never ran"
        );
        assert!(closed, "an HTTP request line hangs up: {said:?}");
        assert_eq!(said, "", "nothing is answered to a web page");
    }
}
