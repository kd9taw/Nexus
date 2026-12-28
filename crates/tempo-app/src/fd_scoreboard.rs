//! Field Day spectator scoreboard — a read-only LAN HTTP server for the club TV.
//!
//! Host Nexus serves one self-contained dark big-screen page (embedded at build
//! time, nothing on disk) plus two JSON routes the page polls every 3 s. The
//! server is hand-rolled over `std::net::TcpListener` in the mold of
//! `tempo_audio::rigctld_server` — GET/HEAD only, no bodies read, no keep-alive,
//! `Connection: close` on every reply — so there is no HTTP dependency to
//! license-review and nothing here a request can mutate.
//!
//! **Read-only by construction**: the serve loop takes a [`BoardSource`] — a
//! snapshot-JSON provider — never an engine or app-state handle. There is no
//! code path from a socket to a setter; "never expose rig control" is
//! structural, not filtered. A colocated test pins that this file names no
//! app-state type at all.
//!
//! **Threat model** (stated, not hidden): anyone on the LAN can read the board —
//! the contest log (calls/sections/bands), operator callsigns per position,
//! claimed bonuses. All of it is information already broadcast on the air in
//! cleartext by the very nature of the event; that is why no-auth plain HTTP is
//! acceptable *for this data* and would not be for anything else. A hostile LAN
//! peer can hammer the port: the request-line/header caps, the 5 s read
//! timeout and the ≤ 32-connection ceiling bound the cost — worst case the
//! board goes stale, the radio side is untouched. The feature is default-off;
//! enabling it is the deliberate LAN opt-in.
//!
//! **Any contest club sync runs.** A Field Day club's payload is built from its event
//! exactly as it always was (the goldens below hold every number). A club running any
//! other contest rides [`FdBoardData::contest`]: the host's club session and the merged
//! rows, rebuilt OFF the engine lock into the club log's own unique log
//! ([`ClubLog::replayed`]) and scored by that contest's ruleset — QSO points, the
//! multiplier universes with their caps, the ticked menu and the bonus stations, the
//! arithmetic `ClubLog::score_with` and the contest screen use, so the TV claims the
//! number the club file claims. Its payload says how the score is made and what each
//! universe has worked; the page draws the universe the ruleset counts.
//!
//! **Every station.** The board is BUILT at the host (a position holds only the compact
//! club mirror), and any station's server SHOWS it: [`StationBoard`] serves the host's
//! own board on the host, the host's board on a position, and on a station with no club
//! the reason, which the page says in plain words. So a position's server makes one kind
//! of outbound request: `GET` of the two board routes from the host it joined — an
//! address from its own settings, never from a viewer — bounded by timeouts and a size
//! cap ([`fetch_host`]).
//!
//! **Scoring honesty**: the score block is computed by replaying the merged
//! rows through [`tempo_core::fieldday::FieldDayLog`] and asking the active
//! [`tempo_core::fd_rules`] ruleset — the same dedupe and the same math every
//! other surface uses, never re-derived. For WFD (no `PostMultiplier::PowerTier`)
//! the payload carries **no power fields at all**, so the page *cannot* render
//! ARRL power math for an event that has none: the headline is the CLAIMED total,
//! the sponsor's QSO points × (objective multiplier + 1) over the host's ticked
//! objectives (`FdRuleset::claimed_total`, the formula every surface asks), with
//! the multiplier and the objectives completed beside it. Golden-payload tests pin
//! both shapes.

use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tempo_core::contest::ContestSession;
use tempo_core::fd_rules;
use tempo_core::fieldday::{FdEvent, FieldDayLog};

use crate::fdevent::{ClubLog, MergedRow};

/// The whole spectator page — one self-contained HTML file (inline CSS + JS,
/// no framework, no external reference; a test proves the zero-internet claim).
pub const SCOREBOARD_PAGE: &str = include_str!("../assets/fd_scoreboard.html");

/// What [`CachedBoard`] answers when its provider has no board — the board is built only
/// at the HOST (non-host positions hold only a compact club mirror, no per-QSO
/// attribution; [`StationBoard`] shows them the host's).
pub const INACTIVE_BODY: &str = r#"{"active":false,"reason":"host-only"}"#;

// Robustness caps (Decision 4): bound what a hostile LAN peer can cost us.
const MAX_REQUEST_LINE: usize = 2048;
const MAX_HEADER_BYTES: usize = 8192;
const MAX_CONNS: usize = 32;
const READ_TIMEOUT: Duration = Duration::from_secs(5);

// ---------------------------------------------------------------------------
// The seam to the sync layer
// ---------------------------------------------------------------------------

/// One row of the merged event log, as the sync layer hands it over — the
/// reconciled shape from the fd sync design. `posid` is the machine identity
/// (persisted 8-hex per instance); `operator` was stamped at enqueue time, so
/// an operator swap changes subsequent rows, not history.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FdBoardRow {
    pub posid: String,
    pub seq: u64,
    pub call: String,
    pub class: String,
    pub section: String,
    pub band: String,
    /// Scoring class: "PH" | "CW" | "DIG".
    pub mode_class: String,
    /// Actual on-air mode behind a "DIG" class ("FT8", "RTTY"…), else empty.
    pub submode: String,
    pub when_unix: u64,
    pub operator: String,
    /// The bird a satellite contact was worked through, `""` for a terrestrial one — so an
    /// event that gives satellites no credit (Winter Field Day) leaves the row out.
    pub sat: String,
}

/// A known position (identity + label + current operator). Rows referencing a
/// posid absent from this list still count — they render under the raw posid.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FdBoardPosition {
    pub id: String,
    pub label: String,
    pub operator: String,
    /// PRESENCE — the band and mode this position last reported it is running,
    /// empty until it has sent one. Not log history: this is where the tent is
    /// sitting right now, which is the question a multi-station club board
    /// exists to answer.
    pub band: String,
    pub mode: String,
    /// Host clock when this position was last heard from on its socket. Never
    /// serialized — it is the input to the payload's `stale` flag (see
    /// [`PositionRow`]).
    pub last_seen_unix: u64,
}

/// The bounded clone the host engine hands the board: identity + settings the
/// score needs + the merged rows. All aggregation (dedupe, counters, buckets)
/// happens HERE, off the engine lock — the engine side is one clone.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FdBoardData {
    pub event: FdEvent,
    /// The club's `ClubLog::rules_year`: the board scores by the set the club log does.
    pub rules_year: u16,
    /// The club station identity (call + exchange), for the header.
    pub call: String,
    pub class: String,
    pub section: String,
    /// Stored power multiplier setting — consulted for SFD only; WFD's payload
    /// carries no power fields regardless of what is stored here.
    pub power_mult: u32,
    /// Claimed bonus ids (settings), filtered against the menu.
    pub claimed: Vec<String>,
    /// The counts typed beside the per-unit bonuses (settings), by id.
    pub bonus_counts: std::collections::BTreeMap<String, u32>,
    /// Counting contacts the club's GOTA station made (`FieldDayLog::gota_contacts` over the
    /// club's own rebuild): these rows carry no station call, so the board is told.
    pub gota_contacts: u32,
    /// Ticked objective ids (settings), for an event that scores by objectives.
    pub objectives: Vec<String>,
    pub positions: Vec<FdBoardPosition>,
    pub rows: Vec<FdBoardRow>,
    /// The club's contest when it is NOT one of the two Field Days — `None` for a Field
    /// Day club, whose payload is built from [`event`](Self::event) and the rows above
    /// exactly as before. See [`ContestBoard`].
    pub contest: Option<ContestBoard>,
}

/// ⭐ **A club running any contest but the two Field Days** — what the board scores it by,
/// cloned under the engine lock: the host's club session (the contest, its exchange, the
/// host's role and sent exchange — `Engine::fd_club_session`) and the club's merged rows,
/// exchange included, as the club log holds them. Everything else is rebuilt from these
/// off the lock ([`ClubLog::replayed`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContestBoard {
    /// `Err` with the reason when Settings cannot build the host's session (a county
    /// cleared mid-event) — the club then scores nothing, and the board says why rather
    /// than showing a number the club file would not claim.
    pub session: Result<ContestSession, String>,
    pub rows: Vec<MergedRow>,
}

/// What the serve loop reads — snapshot JSON and the page, nothing else. The
/// wiring pass implements this over the host engine's `fd_board_snapshot()`
/// via [`CachedBoard`]; tests implement it with fixture strings. Deliberately
/// the ONLY thing [`serve_until`] accepts: the server cannot reach an engine.
pub trait BoardSource: Send + Sync {
    /// Full body for `GET /scoreboard/data.json` (includes `rev`/`now_unix`),
    /// or [`INACTIVE_BODY`] when this instance is not the host.
    fn data(&self) -> String;
    /// Full body for `GET /scoreboard/meta.json`.
    fn meta(&self) -> String;
    /// The page for `GET /` and `GET /<base>`.
    fn page(&self) -> &'static str {
        SCOREBOARD_PAGE
    }
    /// First path segment this source answers on, so a SECOND read-only board can
    /// reuse this server without its URLs claiming to be a scoreboard. `/` always
    /// serves the page whatever this is — a TV browser gets the bare host:port.
    fn base(&self) -> &'static str {
        "scoreboard"
    }
    /// Extra GET/HEAD routes beyond page/data/meta — the full Connect page's bundled
    /// assets and its read-only RPC. Consulted AFTER the method gate (a POST is 405
    /// before this is ever asked, so an implementation cannot accidentally accept a
    /// write) and BEFORE the standard match, with the RAW path — query string intact,
    /// because an RPC's arguments ride in it. `None` falls through to page/data/meta.
    fn extra(&self, _raw_path: &str) -> Option<Response> {
        None
    }
}

// ---------------------------------------------------------------------------
// The cached source: 1 s TTL, rev counter, build off-lock
// ---------------------------------------------------------------------------

struct Cache {
    built: Option<Instant>,
    rev: u64,
    /// The comparable payload (no rev/now_unix) — rev bumps only when it changes.
    core: String,
    data_body: String,
    meta_body: String,
}

/// The standard [`BoardSource`]: wraps a snapshot provider (`None` = not the
/// host / FD not active) behind a 1 s-TTL cache so all concurrent viewers
/// share one build and an idle board costs nothing — no background work with
/// zero viewers, at most one bounded provider call per second with many.
pub struct CachedBoard<F: Fn() -> Option<FdBoardData> + Send + Sync> {
    provider: F,
    ttl: Duration,
    cache: Mutex<Cache>,
}

impl<F: Fn() -> Option<FdBoardData> + Send + Sync> CachedBoard<F> {
    pub fn new(provider: F) -> Self {
        Self::with_ttl(provider, Duration::from_secs(1))
    }

    /// Test seam: a zero TTL rebuilds on every request.
    pub fn with_ttl(provider: F, ttl: Duration) -> Self {
        Self {
            provider,
            ttl,
            cache: Mutex::new(Cache {
                built: None,
                rev: 0,
                core: String::new(),
                data_body: INACTIVE_BODY.to_string(),
                meta_body: INACTIVE_BODY.to_string(),
            }),
        }
    }

    fn refresh(&self) -> std::sync::MutexGuard<'_, Cache> {
        let mut c = self.cache.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(at) = c.built {
            if at.elapsed() < self.ttl {
                return c;
            }
        }
        let now_unix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        match (self.provider)() {
            None => {
                c.core.clear();
                c.data_body = INACTIVE_BODY.to_string();
                c.meta_body = INACTIVE_BODY.to_string();
            }
            Some(d) => {
                // Provider returned its bounded clone; everything below runs
                // with no lock held but ours.
                let core = build_data_core(&d, now_unix);
                if core != c.core {
                    c.rev += 1;
                    c.core = core;
                }
                c.data_body = format!(
                    "{{\"rev\":{},\"now_unix\":{},{}",
                    c.rev,
                    now_unix,
                    &c.core[1..]
                );
                c.meta_body = build_meta(&d, now_unix);
            }
        }
        c.built = Some(Instant::now());
        c
    }
}

impl<F: Fn() -> Option<FdBoardData> + Send + Sync> BoardSource for CachedBoard<F> {
    fn data(&self) -> String {
        self.refresh().data_body.clone()
    }
    fn meta(&self) -> String {
        self.refresh().meta_body.clone()
    }
}

// ---------------------------------------------------------------------------
// Every station: a position shows the host's board
// ---------------------------------------------------------------------------

/// What this station's board server shows, decided per request from the station's own
/// club settings (`Engine::fd_board_role`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardRole {
    /// This station hosts the club: its own board.
    Host,
    /// This station is a position: the HOST's board, fetched from `host` (the `ip:port`
    /// of the host's scoreboard), so a TV plugged into any position shows the club.
    Position { host: String },
    /// No board here, and why: `reason` keys the page's words (`"no-club"`, `"refused"`,
    /// `"club-starting"`), `detail` and `contest` fill them.
    Idle {
        reason: &'static str,
        detail: String,
        contest: String,
    },
}

/// The host's scoreboard for the club this position joined: the join address's host, on
/// this station's own board port. A club's stations share the default port, and when the
/// host does not answer, the TV names the address it tried. `None` for a blank address.
pub fn host_board_addr(join: &str, port: u16) -> Option<String> {
    let join = join.trim();
    let host = match join.rsplit_once(':') {
        Some((h, p)) if !h.is_empty() && !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()) => {
            h
        }
        _ => join,
    };
    (!host.is_empty()).then(|| format!("{host}:{port}"))
}

/// A board that is not this station's to show, and why, for the page to say in plain words.
fn idle_body(reason: &str, detail: &str, host: &str, contest: &str) -> String {
    serde_json::json!({
        "active": false,
        "reason": reason,
        "detail": detail,
        "host": host,
        "contest": contest,
    })
    .to_string()
}

/// The query another station's server adds when it asks for THIS station's board.
const HOP: &str = "hop=1";

/// ⭐ **The board server's source on every station**: the host's own board on the host,
/// the HOST's board on a position, and a plain reason on a station with no club.
///
/// A position cannot build the board itself: it holds only the compact club mirror, with
/// no per-contact attribution. So it asks the host's scoreboard, over the LAN it already
/// reaches the host on, for the same two routes a TV asks for, and serves the host's
/// answer. The TV keeps polling the position, so when the host comes back the board does,
/// with nobody touching the TV. When the host cannot be had, the answer says which
/// address was tried and why ([`fetch_host`]).
///
/// Proxy, not a redirect to the host's page, for that reason: a TV sent to the host's
/// address is left on a browser error page the moment the host drops (or on a host
/// whose board is off), with nothing of ours on screen to say why, and it stays there
/// until somebody walks over to it.
pub struct StationBoard<F, R>
where
    F: Fn() -> Option<FdBoardData> + Send + Sync,
    R: Fn() -> BoardRole + Send + Sync,
{
    local: CachedBoard<F>,
    role: R,
    ttl: Duration,
    /// Route → (fetched at, host asked, the answer): one host fetch per route per TTL,
    /// however many TVs watch.
    proxy: Mutex<HashMap<&'static str, (Instant, String, String)>>,
}

impl<F, R> StationBoard<F, R>
where
    F: Fn() -> Option<FdBoardData> + Send + Sync,
    R: Fn() -> BoardRole + Send + Sync,
{
    pub fn new(local: F, role: R) -> Self {
        Self::with_ttl(local, role, Duration::from_secs(1))
    }

    /// Test seam: a zero TTL asks again on every request.
    pub fn with_ttl(local: F, role: R, ttl: Duration) -> Self {
        Self {
            local: CachedBoard::with_ttl(local, ttl),
            role,
            ttl,
            proxy: Mutex::new(HashMap::new()),
        }
    }

    fn local_route(&self, route: &'static str) -> String {
        if route == "meta.json" {
            self.local.meta()
        } else {
            self.local.data()
        }
    }

    fn show(&self, route: &'static str) -> String {
        match (self.role)() {
            BoardRole::Host => self.local_route(route),
            BoardRole::Position { host } => self.proxied(route, &host),
            BoardRole::Idle {
                reason,
                detail,
                contest,
            } => idle_body(reason, &detail, "", &contest),
        }
    }

    fn proxied(&self, route: &'static str, host: &str) -> String {
        let mut cache = self.proxy.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((at, asked, body)) = cache.get(route) {
            if asked == host && at.elapsed() < self.ttl {
                return body.clone();
            }
        }
        let body = match fetch_host(host, &format!("/scoreboard/{route}?{HOP}")) {
            // The host answered with no board of its own (it is not hosting, or it is a
            // Nexus whose board shows Field Day only): say so, naming it.
            Ok(v) if v["active"] == false => idle_body(
                "host-idle",
                v["reason"].as_str().unwrap_or_default(),
                host,
                "",
            ),
            Ok(v) => v.to_string(),
            Err(FetchError::Refused) => idle_body("host-no-board", "", host, ""),
            Err(FetchError::Unreachable) => idle_body("host-unreachable", "", host, ""),
            Err(FetchError::BadReply) => idle_body("host-bad-reply", "", host, ""),
        };
        cache.insert(route, (Instant::now(), host.to_string(), body.clone()));
        body
    }
}

/// Why a position could not show the host's board.
#[derive(Debug, PartialEq, Eq)]
enum FetchError {
    /// The host's machine answered and refused the connection: nothing serves its board.
    Refused,
    /// No answer at all: off, not on this network, a firewall, or a name that does not
    /// resolve.
    Unreachable,
    /// It answered with something that is not a board: not a 200, not a JSON object, or
    /// past the size cap.
    BadReply,
}

/// Bounds on the one request a position's server makes: connect and per-read timeouts,
/// a whole-exchange deadline, and a body cap. A slow or hostile host costs the TV a few
/// seconds and an honest "can't reach the host", never a stuck server thread.
const FETCH_CONNECT: Duration = Duration::from_millis(1500);
const FETCH_DEADLINE: Duration = Duration::from_secs(3);
const FETCH_MAX_BYTES: usize = 4 << 20;

/// ⭐ **The one outbound request this module makes**: `GET` of a board route from the host
/// this station joined — the address is the station's own setting, the path is fixed, and
/// nothing a viewer sends reaches it. One request, `Connection: close`, bounded on every
/// side, and only a JSON object comes back out (the host's numbers, re-serialized, never
/// its bytes).
fn fetch_host(host: &str, path: &str) -> Result<serde_json::Value, FetchError> {
    use std::io::Read;
    use std::net::ToSocketAddrs;
    let addr = host
        .to_socket_addrs()
        .map_err(|_| FetchError::Unreachable)?
        .next()
        .ok_or(FetchError::Unreachable)?;
    let mut s = TcpStream::connect_timeout(&addr, FETCH_CONNECT).map_err(|e| {
        if e.kind() == std::io::ErrorKind::ConnectionRefused {
            FetchError::Refused
        } else {
            FetchError::Unreachable
        }
    })?;
    let deadline = Instant::now() + FETCH_DEADLINE;
    let _ = s.set_read_timeout(Some(FETCH_CONNECT));
    let _ = s.set_write_timeout(Some(FETCH_CONNECT));
    s.write_all(
        format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\nConnection: close\r\n\r\n")
            .as_bytes(),
    )
    .map_err(|_| FetchError::Unreachable)?;
    let mut reply = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        if Instant::now() > deadline {
            return Err(FetchError::Unreachable);
        }
        match s.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                reply.extend_from_slice(&chunk[..n]);
                if reply.len() > FETCH_MAX_BYTES {
                    return Err(FetchError::BadReply);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(FetchError::Unreachable),
        }
    }
    let reply = String::from_utf8(reply).map_err(|_| FetchError::BadReply)?;
    let (head, body) = reply.split_once("\r\n\r\n").ok_or(FetchError::BadReply)?;
    if head.split_whitespace().nth(1) != Some("200") {
        return Err(FetchError::BadReply);
    }
    match serde_json::from_str::<serde_json::Value>(body) {
        Ok(v) if v.is_object() => Ok(v),
        _ => Err(FetchError::BadReply),
    }
}

impl<F, R> BoardSource for StationBoard<F, R>
where
    F: Fn() -> Option<FdBoardData> + Send + Sync,
    R: Fn() -> BoardRole + Send + Sync,
{
    fn data(&self) -> String {
        self.show("data.json")
    }
    fn meta(&self) -> String {
        self.show("meta.json")
    }
    /// A board route asked with `?hop=1` is ANOTHER station's server asking for this one's
    /// own board. It is answered from this station alone, never proxied on, so positions
    /// pointed at one another cannot chain requests round a loop.
    fn extra(&self, raw_path: &str) -> Option<Response> {
        let (path, query) = raw_path.split_once('?')?;
        if query != HOP {
            return None;
        }
        let route = match path.trim_end_matches('/') {
            "/scoreboard/data.json" => "data.json",
            "/scoreboard/meta.json" => "meta.json",
            _ => return None,
        };
        let body = match (self.role)() {
            BoardRole::Host => self.local_route(route),
            _ => idle_body("not-host", "", "", ""),
        };
        Some(Response {
            status: 200,
            reason: "OK",
            content_type: "application/json".into(),
            body: body.into_bytes(),
            allow: None,
        })
    }
}

// ---------------------------------------------------------------------------
// The read model (data.json / meta.json)
// ---------------------------------------------------------------------------

#[derive(Serialize)]
struct EventIdent {
    kind: &'static str,
    name: &'static str,
    year: u16,
    start_unix: u64,
    end_unix: u64,
    call: String,
    class: String,
    section: String,
}

#[derive(Serialize)]
struct ScoreBlock {
    model: &'static str,
    qso_points: u32,
    bonus_points: u32,
    /// SFD only — ABSENT for WFD so the page cannot render power math.
    #[serde(skip_serializing_if = "Option::is_none")]
    power_mult: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    powered_points: Option<u32>,
    total: u32,
    /// WFD only: the objective multiplier (OM) the ticked objectives earn — `total` is
    /// `qso_points × (OM + 1)`. Absent for an event with no objective menu.
    #[serde(skip_serializing_if = "Option::is_none")]
    objective_multiplier: Option<u32>,
    /// WFD only: how many objectives are completed, each one a ticked objective brings
    /// counted with it.
    #[serde(skip_serializing_if = "Option::is_none")]
    objectives_claimed: Option<u32>,
}

#[derive(Serialize)]
struct QsoBlock {
    count: u32,
    rate_hour: u32,
    rate_10min: u32,
    /// Counting QSOs per hour since event start (the sparkline).
    hourly: Vec<u32>,
}

#[derive(Serialize)]
struct TickerRow {
    when_unix: u64,
    call: String,
    class: String,
    section: String,
    band: String,
    mode: String,
    submode: String,
    position: String,
    operator: String,
}

#[derive(Serialize)]
struct BandModeRow {
    band: String,
    ph: u32,
    cw: u32,
    dig: u32,
}

#[derive(Serialize)]
struct PositionRow {
    id: String,
    label: String,
    operator: String,
    /// WHERE THIS POSITION IS RIGHT NOW — the band/mode it last reported, or
    /// empty if it never has. Presence, not log history: the club board is
    /// there so the tent can see who is on 20m at this moment.
    band: String,
    mode: String,
    /// The presence above is older than `fdsync::DEAD_SECS` — the position's
    /// link has gone quiet and its band reading is no longer something anyone
    /// has confirmed.
    ///
    /// A FLAG rather than the `last_seen` timestamp on purpose: a timestamp
    /// refreshed by every 5 s heartbeat differs on every build, so it would
    /// bump `rev` — and repaint the whole board, globe included — twelve
    /// times a minute with nothing actually changed.
    stale: bool,
    /// Raw merged-row count — what the position board shows (N3FJP behaviour).
    qsos_raw: u32,
    /// Rows surviving the cross-position (call, band, modeclass) dedupe,
    /// earliest-wins — what the club totals above are built from.
    qsos_unique: u32,
    points: u32,
    last_qso_unix: u64,
}

#[derive(Serialize)]
struct DataCore {
    event: EventIdent,
    score: ScoreBlock,
    qsos: QsoBlock,
    ticker: Vec<TickerRow>,
    band_mode: Vec<BandModeRow>,
    sections_worked: Vec<String>,
    positions: Vec<PositionRow>,
    claimed: Vec<String>,
}

#[derive(Serialize)]
struct MetaSection {
    code: &'static str,
    name: &'static str,
    division: &'static str,
}

#[derive(Serialize)]
struct MetaBonus {
    id: &'static str,
    label: &'static str,
    points: u32,
}

#[derive(Serialize)]
struct MetaObjective {
    id: &'static str,
    label: &'static str,
    multiplier: u32,
}

#[derive(Serialize)]
struct MetaDoc {
    event: EventIdent,
    scoring_model: &'static str,
    rules_year: u16,
    rules_generated: &'static str,
    sections: Vec<MetaSection>,
    /// The bonus menu the `claimed` ids index into (ARRL Field Day's).
    bonuses: Vec<MetaBonus>,
    /// The objectives, with their multipliers, for an event that scores by them (Winter
    /// Field Day) — what `claimed` indexes into there. Absent for every other event.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    objectives: Vec<MetaObjective>,
}

/// The events' own names — invariant, never translated (mirrors the UI's
/// `FD_EVENT_NAMES` contract: a translated event name names nothing).
fn event_name(e: FdEvent) -> &'static str {
    match e {
        FdEvent::ArrlFd => "ARRL Field Day",
        FdEvent::WinterFd => "Winter Field Day",
    }
}

fn event_kind(e: FdEvent) -> &'static str {
    match e {
        FdEvent::ArrlFd => "arrlfd",
        FdEvent::WinterFd => "wfd",
    }
}

/// Which of the two payload shapes this event's score block takes. An event with
/// a power tier renders ARRL power math; one without renders the raw total and
/// the labelled ×(n+1) projection. The tier list is the discriminator because it
/// is what the power fields are computed FROM — a page that carried them for an
/// event with no tiers would be inventing them.
fn model_tag(s: &tempo_core::contest::Scoring) -> &'static str {
    if s.power_tiers().is_some() {
        "powered"
    } else {
        "objectives"
    }
}

/// The per-mode-class point table this event's score block renders, or ZEROES for an
/// event that has none.
///
/// ⚠️ **The zeroes are honest, not a fallback.** CQ WW and CQ WPX price a contact by the
/// RELATION between two stations and ARRL VHF prices it by BAND GROUP, so there is no
/// per-mode-class number to show for any of them — a phone contact is worth 1, 2, 3 or 0
/// points depending on who was worked, or 1, 2, 3, 4 or 8 depending on the band, and this
/// page's per-mode row cannot say either. The club scoreboard is Field Day's surface
/// (`FdBoardData::event` is an `FdEvent`, a two-arm enum), so neither ruleset family
/// reaches here today; the arms exist so that when one does it shows nothing rather than
/// a number it made up.
fn mode_points_of(s: &tempo_core::contest::Scoring) -> tempo_core::contest::ModePoints {
    match s.qso_points {
        tempo_core::contest::PointsRule::ByModeClass(points) => points,
        tempo_core::contest::PointsRule::ByRelation(_)
        | tempo_core::contest::PointsRule::ByBandGroup(_)
        | tempo_core::contest::PointsRule::ByDistance => tempo_core::contest::ModePoints {
            ph: 0,
            cw: 0,
            dig: 0,
        },
    }
}

/// The civil (UTC) year containing a Unix timestamp — Howard Hinnant's civil
/// algorithm, for the display year only (the window itself comes from fd_rules).
fn civil_year_of_unix(t: u64) -> u16 {
    let z = (t / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }) as u16
}

/// Meters for a band label ("160m" → 160.0, "70cm" → 0.7) so the band×mode
/// grid sorts longest wavelength first; unparseable labels sort last, by name.
fn band_meters(band: &str) -> Option<f64> {
    let b = band.trim().to_ascii_lowercase();
    if let Some(cm) = b.strip_suffix("cm") {
        return cm.parse::<f64>().ok().map(|v| v / 100.0);
    }
    b.strip_suffix('m').and_then(|m| m.parse::<f64>().ok())
}

fn event_ident(d: &FdBoardData, rs: &fd_rules::FdRuleset, now_unix: u64) -> EventIdent {
    let w = rs.next_or_running(now_unix);
    EventIdent {
        kind: event_kind(d.event),
        name: event_name(d.event),
        year: civil_year_of_unix(w.start_unix),
        start_unix: w.start_unix,
        end_unix: w.end_unix,
        call: d.call.clone(),
        class: d.class.clone(),
        section: d.section.clone(),
    }
}

/// Build the comparable data payload (everything but `rev`/`now_unix`, which
/// the cache splices in). Public-in-crate so the golden tests hit the exact
/// serialization the wire carries.
pub fn build_data_core(d: &FdBoardData, now_unix: u64) -> String {
    if let Some(c) = &d.contest {
        return build_contest_core(d, c, now_unix);
    }
    let rs = fd_rules::ruleset(d.event, d.rules_year);
    let window = rs.next_or_running(now_unix);

    // Earliest-first replay order defines the cross-position dedupe winner.
    let mut order: Vec<usize> = (0..d.rows.len()).collect();
    order.sort_by_key(|&i| (d.rows[i].when_unix, d.rows[i].seq));

    // Replay through THE FieldDayLog — its (call, band, modeclass) worked-set
    // is the scoring dedupe; fd_rules then scores the surviving log. Never
    // re-derive either.
    let mut log = FieldDayLog::new(
        &d.call,
        ContestSession::field_day(d.event, &d.class, &d.section).with_rules_year(d.rules_year),
        "",
    );
    let mut unique = vec![false; d.rows.len()];
    for &i in &order {
        let r = &d.rows[i];
        // A satellite contact the event gives no credit counts for nothing here.
        if !rs.satellite_credit && !r.sat.is_empty() {
            continue;
        }
        log.band = r.band.trim().to_string();
        // ⭐ Unique is "written, and counted": every contest logs its dupes now
        // (`DupeRule::log_dupes`), so a repeat is written too, marked, and the bool alone no
        // longer says the row counts; nor does a contact in a mode the event bans (Winter Field
        // Day's WSJT modes), written and worth nothing. The loops below ask the log the same.
        let written = log.log_submode_at(
            &r.call,
            &r.class,
            &r.section,
            &r.mode_class,
            &r.submode,
            0,
            r.when_unix,
        );
        unique[i] = written && log.qsos().last().is_some_and(|q| log.counts(q));
    }

    let (qso_points, powered) = rs.scoring.qso_and_powered(log.score_rows(), d.power_mult);
    let menu = if rs.objectives.is_empty() {
        rs.bonuses
    } else {
        rs.objectives
    };
    let claimed: Vec<String> = d
        .claimed
        .iter()
        .filter(|id| menu.iter().any(|b| b.id == *id))
        .cloned()
        .collect();
    let bonus_points = rs.claimed_bonus_points(
        fd_rules::BonusClaim {
            claimed: &claimed,
            counts: &d.bonus_counts,
            class: &d.class,
        },
        d.gota_contacts,
    );
    // An objectives event ticks its COMPLETED objectives on the board — each ticked one
    // and what it brings with it — in place of a bonus list it does not have.
    let earned = rs.objectives_earned(&d.objectives);
    let claimed: Vec<String> = if rs.objective_menu.is_empty() {
        claimed
    } else {
        earned.iter().map(|o| o.id.to_string()).collect()
    };
    let score = if rs.scoring.power_tiers().is_some() {
        ScoreBlock {
            model: model_tag(&rs.scoring),
            qso_points,
            bonus_points,
            // The multiplier as fd_rules actually applied it (legal-snapped);
            // derived from the scored output, not re-snapped here.
            power_mult: Some(if qso_points > 0 {
                powered / qso_points
            } else {
                d.power_mult.max(1)
            }),
            powered_points: Some(powered),
            total: powered + bonus_points,
            objective_multiplier: None,
            objectives_claimed: None,
        }
    } else {
        let menu = !rs.objective_menu.is_empty();
        ScoreBlock {
            model: model_tag(&rs.scoring),
            qso_points,
            bonus_points,
            power_mult: None,
            powered_points: None,
            total: rs.claimed_total(qso_points, qso_points, bonus_points, &d.objectives),
            objective_multiplier: menu.then(|| rs.objective_multiplier(&d.objectives)),
            objectives_claimed: menu.then_some(earned.len() as u32),
        }
    };

    // Rates + hourly buckets over the COUNTING QSOs.
    let counted: Vec<u64> = log
        .qsos()
        .iter()
        .filter(|q| log.counts(q))
        .map(|q| q.when_unix)
        .collect();
    let rate_hour = counted
        .iter()
        .filter(|&&w| w + 3600 > now_unix && w <= now_unix)
        .count() as u32;
    let rate_10min = counted
        .iter()
        .filter(|&&w| w + 600 > now_unix && w <= now_unix)
        .count() as u32;
    let bucket_end = now_unix.min(window.end_unix.saturating_sub(1));
    let hourly = if bucket_end >= window.start_unix {
        let n = ((bucket_end - window.start_unix) / 3600 + 1) as usize;
        let mut buckets = vec![0u32; n];
        for &w in &counted {
            if w >= window.start_unix && w <= bucket_end {
                buckets[((w - window.start_unix) / 3600) as usize] += 1;
            }
        }
        buckets
    } else {
        Vec::new()
    };

    // Positions: seed from the known list (keeps label + current operator),
    // grow for any posid the rows carry that the list does not.
    let labels: HashMap<&str, &FdBoardPosition> =
        d.positions.iter().map(|p| (p.id.as_str(), p)).collect();
    let mut pos: BTreeMap<&str, PositionRow> = d
        .positions
        .iter()
        .map(|p| {
            (
                p.id.as_str(),
                PositionRow {
                    id: p.id.clone(),
                    label: p.label.clone(),
                    operator: p.operator.clone(),
                    band: p.band.clone(),
                    mode: p.mode.clone(),
                    stale: now_unix.saturating_sub(p.last_seen_unix.min(now_unix))
                        > tempo_net::fdsync::DEAD_SECS,
                    qsos_raw: 0,
                    qsos_unique: 0,
                    points: 0,
                    last_qso_unix: 0,
                },
            )
        })
        .collect();
    let points_table = mode_points_of(&rs.scoring);
    for (i, r) in d.rows.iter().enumerate() {
        let e = pos.entry(r.posid.as_str()).or_insert_with(|| PositionRow {
            id: r.posid.clone(),
            label: r.posid.clone(),
            operator: String::new(),
            // A posid the positions list does not know: rows but no presence,
            // so there is no band to claim and nothing to keep fresh.
            band: String::new(),
            mode: String::new(),
            stale: true,
            qsos_raw: 0,
            qsos_unique: 0,
            points: 0,
            last_qso_unix: 0,
        });
        e.qsos_raw += 1;
        e.last_qso_unix = e.last_qso_unix.max(r.when_unix);
        if unique[i] {
            e.qsos_unique += 1;
            e.points += points_table.for_mode(&r.mode_class);
        }
    }
    let mut positions: Vec<PositionRow> = pos.into_values().collect();
    positions.sort_by(|a, b| {
        (b.points, b.qsos_raw, a.label.as_str()).cmp(&(a.points, a.qsos_raw, b.label.as_str()))
    });

    // Band × mode grid over the counting QSOs, longest wavelength first.
    let mut bands: BTreeMap<String, BandModeRow> = BTreeMap::new();
    for q in log.qsos().iter().filter(|q| log.counts(q)) {
        let e = bands.entry(q.band.clone()).or_insert_with(|| BandModeRow {
            band: q.band.clone(),
            ph: 0,
            cw: 0,
            dig: 0,
        });
        match q.mode.as_str() {
            "PH" | "PHONE" | "SSB" | "FM" => e.ph += 1,
            "CW" => e.cw += 1,
            _ => e.dig += 1,
        }
    }
    let mut band_mode: Vec<BandModeRow> = bands.into_values().collect();
    band_mode.sort_by(|a, b| match (band_meters(&a.band), band_meters(&b.band)) {
        (Some(x), Some(y)) => y.total_cmp(&x),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.band.cmp(&b.band),
    });

    let mut sections_worked: Vec<String> = log
        .worked_sections()
        .into_iter()
        .map(|s| s.to_ascii_uppercase())
        .collect();
    sections_worked.sort();
    sections_worked.dedup();

    // Ticker: last 25 RAW rows (activity, not scoring), newest first, with the
    // position label resolved server-side so the page stays dumb.
    let mut newest: Vec<usize> = (0..d.rows.len()).collect();
    newest.sort_by_key(|&i| std::cmp::Reverse((d.rows[i].when_unix, d.rows[i].seq)));
    let ticker: Vec<TickerRow> = newest
        .into_iter()
        .take(25)
        .map(|i| {
            let r = &d.rows[i];
            TickerRow {
                when_unix: r.when_unix,
                call: r.call.clone(),
                class: r.class.clone(),
                section: r.section.to_ascii_uppercase(),
                band: r.band.clone(),
                mode: r.mode_class.to_ascii_uppercase(),
                submode: r.submode.clone(),
                position: labels
                    .get(r.posid.as_str())
                    .map(|p| p.label.clone())
                    .unwrap_or_else(|| r.posid.clone()),
                operator: r.operator.clone(),
            }
        })
        .collect();

    let core = DataCore {
        event: event_ident(d, rs, now_unix),
        score,
        qsos: QsoBlock {
            count: log.qso_count() as u32,
            rate_hour,
            rate_10min,
            hourly,
        },
        ticker,
        band_mode,
        sections_worked,
        positions,
        claimed,
    };
    serde_json::to_string(&core).expect("board read-model serializes")
}

/// Build `meta.json`: the section universe, the bonus/objective menu and the
/// event identity — all from the ACTIVE fd_rules data, so a rules-year edit
/// flows through to the board with zero page changes.
pub fn build_meta(d: &FdBoardData, now_unix: u64) -> String {
    if let Some(c) = &d.contest {
        return build_contest_meta(d, c, now_unix);
    }
    let rs = fd_rules::ruleset(d.event, d.rules_year);
    let menu = if rs.objectives.is_empty() {
        rs.bonuses
    } else {
        rs.objectives
    };
    let meta = MetaDoc {
        event: event_ident(d, rs, now_unix),
        scoring_model: model_tag(&rs.scoring),
        rules_year: rs.rules_year,
        rules_generated: fd_rules::active_generated(),
        sections: fd_rules::sections()
            .iter()
            .map(|s| MetaSection {
                code: s.code,
                name: s.name,
                division: s.division,
            })
            .collect(),
        bonuses: menu
            .iter()
            .map(|b| MetaBonus {
                id: b.id,
                label: b.label,
                points: b.points,
            })
            .collect(),
        objectives: rs
            .objective_menu
            .iter()
            .map(|o| MetaObjective {
                id: o.id,
                label: o.label,
                multiplier: o.multiplier,
            })
            .collect(),
    };
    serde_json::to_string(&meta).expect("board meta serializes")
}

// ---------------------------------------------------------------------------
// Any contest club sync runs: its own ruleset, the club log's own dedupe
// ---------------------------------------------------------------------------

/// A non-Field-Day club's score block. Its own type rather than [`ScoreBlock`], whose
/// fields are the two Field Days' shapes.
#[derive(Serialize)]
struct ContestScore {
    /// `"multipliers"` (QSO points × the multiplier total) or `"points"` (a contest that
    /// declares no multiplier).
    model: &'static str,
    qso_points: u32,
    /// The power tier and the points after it, only for a ruleset that HAS tiers — absent
    /// otherwise, so the page cannot draw power math for a contest that has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    power_mult: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    powered_points: Option<u32>,
    /// The multiplier total, caps applied — absent for a contest with no multiplier,
    /// never a `0` standing in for "not applicable".
    #[serde(skip_serializing_if = "Option::is_none")]
    mults: Option<u32>,
    /// The ticked bonus menu plus the bonus stations the club worked.
    bonus_points: u32,
    total: u32,
    /// The ruleset says its computed score leaves something out (a bonus the sponsor
    /// computes from the log that the rules file cannot express), so the page says so
    /// beside the total rather than letting the room read a short score as the claim.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    incomplete: bool,
}

/// One multiplier universe as the club has worked it.
#[derive(Serialize)]
struct MultRow {
    /// The rule's id (`"county"`, `"mult"`, `"dxcc"`) — keys [`MetaMult`].
    id: &'static str,
    /// Distinct values counted at the rule's scope, caps applied: the scorer's own
    /// number ([`tempo_core::contest::Scoring::mult_counts`]), which the total multiplies by.
    count: u32,
    /// What has been worked, sorted: the codes a slot rule's board lights, or the DXCC
    /// entities. Empty for a prefix rule, whose universe has no end to list.
    worked: Vec<String>,
}

/// A station worth points to whoever works it (ILQP's two club calls).
#[derive(Serialize)]
struct BonusStationRow {
    call: &'static str,
    points: u32,
    worked: bool,
}

/// `data.json` for a non-Field-Day club. The keys it shares with [`DataCore`] mean what
/// they mean there.
#[derive(Serialize)]
struct ContestCore {
    event: EventIdent,
    score: ContestScore,
    qsos: QsoBlock,
    ticker: Vec<TickerRow>,
    band_mode: Vec<BandModeRow>,
    positions: Vec<PositionRow>,
    claimed: Vec<String>,
    mults: Vec<MultRow>,
    bonus_stations: Vec<BonusStationRow>,
    /// Field Day's worked sections: always empty here, kept so a reader of the Field Day
    /// shape still finds a list.
    sections_worked: Vec<String>,
}

#[derive(Serialize)]
struct MetaValue {
    code: &'static str,
    name: &'static str,
}

/// One multiplier universe's definition.
#[derive(Serialize)]
struct MetaMult {
    id: &'static str,
    /// `"field"` (an exchange slot), `"dxcc"` (the worked station's entity) or `"prefix"`.
    source: &'static str,
    /// Once per what (`crate::dto::mult_scope_tag`'s words).
    scope: &'static str,
    /// The most this universe may count, however many were worked (ILQP's DX: 5).
    #[serde(skip_serializing_if = "Option::is_none")]
    cap: Option<u32>,
    /// The closed value set a slot rule counts from, with each value's name — empty for a
    /// rule with none (a grid, a DXCC entity, a prefix).
    values: Vec<MetaValue>,
}

/// `meta.json` for a non-Field-Day club.
#[derive(Serialize)]
struct ContestMeta {
    event: EventIdent,
    scoring_model: &'static str,
    rules_year: u16,
    rules_generated: &'static str,
    /// The universe the page's map draws — the first board with a closed value set, as
    /// the contest screen orders them ([`tempo_core::contest::boards`]). Absent when no
    /// multiplier has one (ARRL VHF's grids).
    #[serde(skip_serializing_if = "Option::is_none")]
    map: Option<&'static str>,
    mults: Vec<MetaMult>,
    /// The ruleset's tickable bonus menu (empty for every QSO party).
    bonuses: Vec<MetaBonus>,
    /// Field Day's section universe: always empty here.
    sections: Vec<MetaSection>,
}

/// The ruleset a non-Field-Day club runs, read through the session's rules-file id as the
/// club log reads its own ([`ClubLog::ruleset`]).
fn contest_ruleset(session: &ContestSession) -> Option<&'static fd_rules::FdRuleset> {
    fd_rules::ruleset_by_id(&session.event_id, session.rules_year)
}

/// A board that has nothing it can score, as a core the cache can splice `rev` and
/// `now_unix` into (it must stay a non-empty object). `active: false` makes the page say
/// why instead of drawing a board.
fn inactive_core(reason: &str, detail: &str) -> String {
    serde_json::json!({ "active": false, "reason": reason, "detail": detail }).to_string()
}

/// The multiplier rules this club's role counts, in the ruleset's order.
fn counted_rules(
    rs: &'static fd_rules::FdRuleset,
    session: &ContestSession,
) -> Vec<&'static tempo_core::contest::MultiplierRule> {
    let role = session.role().id;
    rs.scoring
        .multipliers
        .iter()
        .filter(|m| m.roles.is_empty() || m.roles.contains(&role))
        .collect()
}

/// The closed value set a slot rule counts from: the domain it names, or the slot's own
/// when the slot is a single closed list. `None` for a slot with no closed set.
fn rule_domain(
    rs: &'static fd_rules::FdRuleset,
    session: &ContestSession,
    key: &str,
    domain: Option<&'static str>,
) -> Option<&'static tempo_core::contest::Domain> {
    match domain {
        Some(id) => rs.domains.iter().copied().find(|d| d.id == id),
        None => match session.exchange.field(key).map(|f| f.kind) {
            Some(tempo_core::contest::FieldKind::Enum { domain }) => Some(domain),
            _ => None,
        },
    }
}

/// The slot whose received value says WHERE a contact was — the map's slot, else the
/// first slot rule's, else none.
fn place_slot(rs: &'static fd_rules::FdRuleset, session: &ContestSession) -> Option<&'static str> {
    let boards = tempo_core::contest::boards(&rs.scoring, session.exchange, session.role());
    boards
        .iter()
        .find(|b| b.domain.is_some())
        .or_else(|| boards.first())
        .map(|b| b.slot)
}

/// Build `data.json`'s core for a non-Field-Day club: the club log's own unique log under
/// the host's session, scored by the club's ruleset.
fn build_contest_core(d: &FdBoardData, c: &ContestBoard, now_unix: u64) -> String {
    let session = match &c.session {
        Ok(s) => s,
        Err(why) => return inactive_core("club-session", why),
    };
    let Some(rs) = contest_ruleset(session) else {
        return inactive_core("no-ruleset", &session.event_id);
    };
    let window = rs.next_or_running(now_unix);
    let club = ClubLog::replayed(rs, &c.rows);
    let log = club.unique_log_with(&d.call, session.clone());

    // ⭐ THE SCORE: `ClubLog::score_with`'s arithmetic over the same unique log — QSO
    // points, the power tier where there is one, the multipliers with their caps, then
    // the ticked menu plus the bonus stations the club worked.
    let (qso_points, powered, mults, scored) = rs.scoring.score(log.score_rows(), d.power_mult);
    let bonus_points = rs.claimed_bonus_points(
        fd_rules::BonusClaim {
            claimed: &d.claimed,
            counts: &d.bonus_counts,
            class: &d.class,
        },
        log.gota_contacts(),
    ) + log.bonus_station_points();
    let tiers = rs.scoring.power_tiers().is_some();
    let score = ContestScore {
        model: if rs.scoring.multipliers.is_empty() {
            "points"
        } else {
            "multipliers"
        },
        qso_points,
        power_mult: tiers.then(|| {
            if qso_points > 0 {
                powered / qso_points
            } else {
                1
            }
        }),
        powered_points: tiers.then_some(powered),
        mults,
        bonus_points,
        total: scored + bonus_points,
        incomplete: !rs.score_note_key.is_empty(),
    };

    // Each counting contact, attributed to the row it was built from — the club log's
    // own answer (`unique_log_rows`), never a second dedupe. A log that is not one row
    // per contact (it cannot be: the club never refuses a row it exports) attributes
    // nothing rather than the wrong position. The rows walked are the ones the scorer is
    // handed (`FieldDayLog::counts`), so each takes its own scored row.
    let from = club.unique_log_rows();
    let aligned = from.len() == log.qsos().len();
    let mut scored_rows = log.score_rows();
    let mut unique: HashMap<&str, (u32, u32)> = HashMap::new();
    let mut counted: Vec<u64> = Vec::new();
    let mut bands: BTreeMap<String, BandModeRow> = BTreeMap::new();
    for (k, q) in log.qsos().iter().enumerate() {
        if !log.counts(q) {
            continue;
        }
        let row = scored_rows.next();
        counted.push(q.when_unix);
        let e = bands.entry(q.band.clone()).or_insert_with(|| BandModeRow {
            band: q.band.clone(),
            ph: 0,
            cw: 0,
            dig: 0,
        });
        match q.mode.as_str() {
            "PH" | "PHONE" | "SSB" | "FM" => e.ph += 1,
            "CW" => e.cw += 1,
            _ => e.dig += 1,
        }
        if aligned {
            let pos = unique.entry(c.rows[from[k]].posid.as_str()).or_default();
            pos.0 += 1;
            pos.1 += row.map_or(0, |r| rs.scoring.qso_points.points_for(&r));
        }
    }
    let mut band_mode: Vec<BandModeRow> = bands.into_values().collect();
    band_mode.sort_by(|a, b| match (band_meters(&a.band), band_meters(&b.band)) {
        (Some(x), Some(y)) => y.total_cmp(&x),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => a.band.cmp(&b.band),
    });

    // Rates and hourly buckets over the COUNTING contacts — the Field Day board's rule.
    let rate = |secs: u64| {
        counted
            .iter()
            .filter(|&&w| w + secs > now_unix && w <= now_unix)
            .count() as u32
    };
    let bucket_end = now_unix.min(window.end_unix.saturating_sub(1));
    let hourly = if bucket_end >= window.start_unix {
        let mut buckets = vec![0u32; ((bucket_end - window.start_unix) / 3600 + 1) as usize];
        for &w in &counted {
            if w >= window.start_unix && w <= bucket_end {
                buckets[((w - window.start_unix) / 3600) as usize] += 1;
            }
        }
        buckets
    } else {
        Vec::new()
    };

    // Positions: presence from the known list, raw counts from every row, the unique
    // count and points from the attribution above.
    let labels: HashMap<&str, &FdBoardPosition> =
        d.positions.iter().map(|p| (p.id.as_str(), p)).collect();
    let mut pos: BTreeMap<&str, PositionRow> = d
        .positions
        .iter()
        .map(|p| {
            (
                p.id.as_str(),
                PositionRow {
                    id: p.id.clone(),
                    label: p.label.clone(),
                    operator: p.operator.clone(),
                    band: p.band.clone(),
                    mode: p.mode.clone(),
                    stale: now_unix.saturating_sub(p.last_seen_unix.min(now_unix))
                        > tempo_net::fdsync::DEAD_SECS,
                    qsos_raw: 0,
                    qsos_unique: 0,
                    points: 0,
                    last_qso_unix: 0,
                },
            )
        })
        .collect();
    for r in &c.rows {
        let e = pos.entry(r.posid.as_str()).or_insert_with(|| PositionRow {
            id: r.posid.clone(),
            label: r.posid.clone(),
            operator: String::new(),
            band: String::new(),
            mode: String::new(),
            stale: true,
            qsos_raw: 0,
            qsos_unique: 0,
            points: 0,
            last_qso_unix: 0,
        });
        e.qsos_raw += 1;
        e.last_qso_unix = e.last_qso_unix.max(r.when_unix);
    }
    for (id, (n, pts)) in &unique {
        if let Some(e) = pos.get_mut(id) {
            e.qsos_unique = *n;
            e.points = *pts;
        }
    }
    let mut positions: Vec<PositionRow> = pos.into_values().collect();
    positions.sort_by(|a, b| {
        (b.points, b.qsos_raw, a.label.as_str()).cmp(&(a.points, a.qsos_raw, b.label.as_str()))
    });

    // The multiplier universes: the scorer's own counts, and what each has worked.
    let counts = rs.scoring.mult_counts(log.score_rows());
    let counting: Vec<&tempo_core::fieldday::LoggedQso> =
        log.qsos().iter().filter(|q| log.counts(q)).collect();
    let mults: Vec<MultRow> = counted_rules(rs, session)
        .into_iter()
        .map(|m| {
            let mut worked: std::collections::BTreeSet<String> = Default::default();
            for q in &counting {
                let value = match m.source {
                    tempo_core::contest::MultSource::Field { key, domain } => {
                        q.rx.iter()
                            .find(|v| v.key == key && (domain.is_none() || v.domain == domain))
                            .map(|v| v.raw.trim().to_ascii_uppercase())
                    }
                    tempo_core::contest::MultSource::DxccEntity => q
                        .entity
                        .as_deref()
                        .map(|e| tempo_core::contest::counted_country(e, false).to_string()),
                    tempo_core::contest::MultSource::WaeCountry => q
                        .entity
                        .as_deref()
                        .map(|e| tempo_core::contest::counted_country(e, true).to_string()),
                    tempo_core::contest::MultSource::Prefix => None,
                };
                if let Some(v) = value.filter(|v| !v.is_empty()) {
                    if !m.excluding.iter().any(|x| *x == v) {
                        worked.insert(v);
                    }
                }
            }
            MultRow {
                id: m.id,
                count: counts
                    .iter()
                    .find(|(id, _)| *id == m.id)
                    .map_or(0, |(_, n)| *n as u32),
                worked: worked.into_iter().collect(),
            }
        })
        .collect();

    let bonus_stations: Vec<BonusStationRow> = rs
        .bonus_stations
        .iter()
        .map(|st| BonusStationRow {
            call: st.call,
            points: st.points,
            worked: fd_rules::bonus_station_points(
                std::slice::from_ref(st),
                counting.iter().map(|q| q.call.as_str()),
            ) > 0,
        })
        .collect();

    // Ticker: the last 25 RAW rows (activity, not scoring), newest first, with the place
    // each contact was (the map's slot) and the position label resolved here.
    let slot = place_slot(rs, session);
    let place = |r: &MergedRow| {
        slot.and_then(|k| r.ex.iter().find(|f| f.k == k))
            .map(|f| f.r.trim().to_ascii_uppercase())
            .unwrap_or_default()
    };
    let mut newest: Vec<usize> = (0..c.rows.len()).collect();
    newest.sort_by_key(|&i| std::cmp::Reverse((c.rows[i].when_unix, c.rows[i].seq)));
    let ticker: Vec<TickerRow> = newest
        .into_iter()
        .take(25)
        .map(|i| {
            let r = &c.rows[i];
            TickerRow {
                when_unix: r.when_unix,
                call: r.call.clone(),
                class: String::new(),
                section: place(r),
                band: r.band.clone(),
                mode: r.mode_class.to_ascii_uppercase(),
                submode: r.submode.clone(),
                position: labels
                    .get(r.posid.as_str())
                    .map(|p| p.label.clone())
                    .unwrap_or_else(|| r.posid.clone()),
                operator: r.operator.clone(),
            }
        })
        .collect();

    let core = ContestCore {
        event: contest_ident(d, rs, session, now_unix),
        score,
        qsos: QsoBlock {
            count: log.qso_count() as u32,
            rate_hour: rate(3600),
            rate_10min: rate(600),
            hourly,
        },
        ticker,
        band_mode,
        positions,
        claimed: d
            .claimed
            .iter()
            .filter(|id| rs.bonuses.iter().any(|b| b.id == *id))
            .cloned()
            .collect(),
        mults,
        bonus_stations,
        sections_worked: Vec::new(),
    };
    serde_json::to_string(&core).expect("board read-model serializes")
}

/// The event header for a non-Field-Day club: the ruleset's id and the sponsor's contest
/// id (the page names it), the running-or-next window, and — in `section` — where the
/// host itself is: its sent value of the map's slot (`MCLN`), which the page marks.
fn contest_ident(
    d: &FdBoardData,
    rs: &'static fd_rules::FdRuleset,
    session: &ContestSession,
    now_unix: u64,
) -> EventIdent {
    let w = rs.next_or_running(now_unix);
    let home = place_slot(rs, session)
        .and_then(|k| session.my_exchange.iter().find(|v| v.key == k))
        .map(|v| v.raw.trim().to_ascii_uppercase())
        .unwrap_or_default();
    EventIdent {
        kind: rs.event,
        name: rs.contest_id,
        year: civil_year_of_unix(w.start_unix),
        start_unix: w.start_unix,
        end_unix: w.end_unix,
        call: d.call.clone(),
        class: String::new(),
        section: home,
    }
}

/// Build `meta.json` for a non-Field-Day club: each multiplier universe this club's role
/// counts, with its values and their names, from the ACTIVE rules data.
fn build_contest_meta(d: &FdBoardData, c: &ContestBoard, now_unix: u64) -> String {
    let session = match &c.session {
        Ok(s) => s,
        Err(why) => return inactive_core("club-session", why),
    };
    let Some(rs) = contest_ruleset(session) else {
        return inactive_core("no-ruleset", &session.event_id);
    };
    let mults: Vec<MetaMult> = counted_rules(rs, session)
        .into_iter()
        .map(|m| {
            let (source, values) = match m.source {
                tempo_core::contest::MultSource::Field { key, domain } => (
                    "field",
                    rule_domain(rs, session, key, domain)
                        .map(|dm| {
                            dm.values
                                .iter()
                                .map(|&(code, name)| MetaValue { code, name })
                                .collect()
                        })
                        .unwrap_or_default(),
                ),
                tempo_core::contest::MultSource::DxccEntity
                | tempo_core::contest::MultSource::WaeCountry => ("dxcc", Vec::new()),
                tempo_core::contest::MultSource::Prefix => ("prefix", Vec::new()),
            };
            MetaMult {
                id: m.id,
                source,
                scope: crate::dto::mult_scope_tag(m.scope),
                cap: m.cap,
                values,
            }
        })
        .collect();
    let map = tempo_core::contest::boards(&rs.scoring, session.exchange, session.role())
        .into_iter()
        .find(|b| b.domain.is_some() && mults.iter().any(|m| m.id == b.id && !m.values.is_empty()))
        .map(|b| b.id);
    let meta = ContestMeta {
        event: contest_ident(d, rs, session, now_unix),
        scoring_model: if rs.scoring.multipliers.is_empty() {
            "points"
        } else {
            "multipliers"
        },
        rules_year: rs.rules_year,
        rules_generated: fd_rules::active_generated(),
        map,
        mults,
        bonuses: rs
            .bonuses
            .iter()
            .map(|b| MetaBonus {
                id: b.id,
                label: b.label,
                points: b.points,
            })
            .collect(),
        sections: Vec::new(),
    };
    serde_json::to_string(&meta).expect("board meta serializes")
}

// ---------------------------------------------------------------------------
// HTTP: parse → route → respond (GET/HEAD only)
// ---------------------------------------------------------------------------

pub struct Response {
    pub status: u16,
    pub reason: &'static str,
    /// Runtime string, not `&'static`: the embedded-asset resolver reports each file's
    /// own mime type, which only exists at runtime.
    pub content_type: String,
    /// Bytes, not `String` — the full Connect page serves the app's own bundled assets,
    /// and an image or font is not UTF-8.
    pub body: Vec<u8>,
    /// `Allow` header for 405s.
    pub allow: Option<&'static str>,
}

/// Route one parsed request. Pure — the whole routing table is unit-testable
/// without a socket. Query strings are ignored; unknown path → 404; any method
/// but GET/HEAD → 405.
fn route(method: &str, path: &str, source: &dyn BoardSource) -> Response {
    if method != "GET" && method != "HEAD" {
        return Response {
            status: 405,
            reason: "Method Not Allowed",
            content_type: "text/plain; charset=utf-8".into(),
            body: b"GET and HEAD only\n".to_vec(),
            allow: Some("GET, HEAD"),
        };
    }
    // The hook sees the RAW path (query intact); the standard match below strips it.
    if let Some(resp) = source.extra(path) {
        return resp;
    }
    let path = path.split('?').next().unwrap_or(path);
    let base = source.base();
    let (content_type, body) = match path.trim_end_matches('/') {
        // `/` normalizes to "" here, which is the bare host:port a TV browser gets.
        "" => ("text/html; charset=utf-8", source.page().to_string()),
        p if p == format!("/{base}") => ("text/html; charset=utf-8", source.page().to_string()),
        p if p == format!("/{base}/data.json") => ("application/json", source.data()),
        p if p == format!("/{base}/meta.json") => ("application/json", source.meta()),
        _ => {
            return Response {
                status: 404,
                reason: "Not Found",
                content_type: "text/plain; charset=utf-8".into(),
                body: b"not found\n".to_vec(),
                allow: None,
            }
        }
    };
    Response {
        status: 200,
        reason: "OK",
        content_type: content_type.into(),
        body: body.into_bytes(),
        allow: None,
    }
}

fn bad_request() -> Response {
    Response {
        status: 400,
        reason: "Bad Request",
        content_type: "text/plain; charset=utf-8".into(),
        body: b"bad request\n".to_vec(),
        allow: None,
    }
}

/// Read one LF-terminated line, refusing past `cap` bytes (the caps are the
/// slow-loris / flood bound). `Ok(None)` = clean EOF before any byte.
fn read_capped_line<R: BufRead>(r: &mut R, cap: usize) -> Result<Option<Vec<u8>>, ()> {
    let mut out = Vec::new();
    loop {
        let buf = r.fill_buf().map_err(|_| ())?;
        if buf.is_empty() {
            // EOF: a partial line is a malformed request, not a line.
            return if out.is_empty() { Ok(None) } else { Err(()) };
        }
        if let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            out.extend_from_slice(&buf[..=pos]);
            r.consume(pos + 1);
            if out.len() > cap {
                return Err(());
            }
            return Ok(Some(out));
        }
        out.extend_from_slice(buf);
        let n = buf.len();
        r.consume(n);
        if out.len() > cap {
            return Err(());
        }
    }
}

/// Read and parse the request line + skim headers (discarded, capped). Returns
/// `(method, path)`; `Err` = answer 400 and close. Bounded: the request line
/// is capped at [`MAX_REQUEST_LINE`], headers at [`MAX_HEADER_BYTES`], and the
/// socket carries a read timeout — a slow peer costs one thread for 5 s.
fn read_request(r: &mut impl BufRead) -> Result<(String, String), ()> {
    let line = read_capped_line(r, MAX_REQUEST_LINE)?.ok_or(())?;
    let text = String::from_utf8_lossy(&line);
    let mut tok = text.split_whitespace();
    let method = tok.next().ok_or(())?.to_string();
    let path = tok.next().ok_or(())?.to_string();
    if !path.starts_with('/') {
        return Err(());
    }
    // Skim headers to the blank line so the peer sees a clean close; never
    // parsed, never a body read (GET/HEAD carry none that we would honor).
    let mut total = 0usize;
    loop {
        match read_capped_line(r, MAX_HEADER_BYTES.saturating_sub(total))? {
            None => break, // EOF after the request line: fine, we have enough
            Some(h) if h == b"\r\n" || h == b"\n" => break,
            Some(h) => total += h.len(),
        }
    }
    Ok((method, path))
}

fn write_response(stream: &mut TcpStream, resp: &Response, head_only: bool) {
    let mut out = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n",
        resp.status,
        resp.reason,
        resp.content_type,
        resp.body.len()
    )
    .into_bytes();
    if let Some(allow) = resp.allow {
        out.extend_from_slice(b"Allow: ");
        out.extend_from_slice(allow.as_bytes());
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b"\r\n");
    if !head_only {
        out.extend_from_slice(&resp.body);
    }
    let _ = stream.write_all(&out);
    let _ = stream.flush();
}

/// Serve one connection: one request, one reply, close.
fn serve_connection(stream: TcpStream, source: &dyn BoardSource) {
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let mut writer = match stream.try_clone() {
        Ok(w) => w,
        Err(_) => return,
    };
    let mut reader = BufReader::new(stream);
    let (resp, head_only) = match read_request(&mut reader) {
        Ok((method, path)) => {
            let head = method == "HEAD";
            (route(&method, &path, source), head)
        }
        Err(()) => (bad_request(), false),
    };
    write_response(&mut writer, &resp, head_only);
}

/// Run the board's accept loop until `shutdown` is set (then the listener
/// drops and the port frees for a rebind) — the rigctld broker's `serve_until`
/// shape: non-blocking accept polled ~5×/s, a thread per connection, and the
/// ≤ [`MAX_CONNS`] ceiling enforced accept-then-close.
pub fn serve_until(listener: TcpListener, source: Arc<dyn BoardSource>, shutdown: Arc<AtomicBool>) {
    let _ = listener.set_nonblocking(true);
    let live = Arc::new(AtomicUsize::new(0));
    while !shutdown.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, _)) => {
                if live.load(Ordering::Relaxed) >= MAX_CONNS {
                    drop(stream); // over the ceiling: accept-then-close
                    continue;
                }
                let _ = stream.set_nonblocking(false); // per-client blocking reads
                live.fetch_add(1, Ordering::Relaxed);
                let s = Arc::clone(&source);
                let l = Arc::clone(&live);
                std::thread::spawn(move || {
                    serve_connection(stream, s.as_ref());
                    l.fetch_sub(1, Ordering::Relaxed);
                });
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(_) => break,
        }
    }
    // `listener` drops here → the port is released for a rebind.
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read as _;
    use std::net::TcpStream;

    // -- fixtures ----------------------------------------------------------

    /// A [`BoardSource`] of plain strings — the proof the server needs nothing
    /// but snapshot JSON: this test double has no engine, no state, no lock.
    struct StaticSource {
        data: String,
        meta: String,
    }
    impl BoardSource for StaticSource {
        fn data(&self) -> String {
            self.data.clone()
        }
        fn meta(&self) -> String {
            self.meta.clone()
        }
    }

    #[allow(clippy::too_many_arguments)] // a merged-row literal, one arg per field
    fn row(
        posid: &str,
        seq: u64,
        call: &str,
        section: &str,
        band: &str,
        mode: &str,
        submode: &str,
        when: u64,
        op: &str,
    ) -> FdBoardRow {
        FdBoardRow {
            posid: posid.into(),
            seq,
            call: call.into(),
            class: "2A".into(),
            section: section.into(),
            band: band.into(),
            mode_class: mode.into(),
            submode: submode.into(),
            when_unix: when,
            operator: op.into(),
            sat: String::new(),
        }
    }

    /// The shared golden fixture: five merged rows across two positions,
    /// including one CROSS-POSITION dupe (row 4 repeats row 1's
    /// call/band/modeclass from the other position — earliest wins).
    /// Timestamps sit inside the event's 2026 window.
    fn fixture(event: FdEvent) -> (FdBoardData, u64) {
        let rs = fd_rules::ruleset(event, fd_rules::CURRENT_RULES_YEAR);
        let s = rs.event_window(2026).start_unix;
        let d = FdBoardData {
            rules_year: fd_rules::CURRENT_RULES_YEAR,
            event,
            call: "W9ABC".into(),
            class: "3A".into(),
            section: "WI".into(),
            power_mult: 2,
            claimed: vec![
                "emergency-power".into(), // 100
                "web-submission".into(),  // 50
                "not-a-real-bonus".into(),
            ],
            bonus_counts: Default::default(),
            gota_contacts: 0,
            // 100% alternative power (×2, bringing station equipment on alternative power,
            // ×1) and QRP (×4): OM 7. ARRL Field Day has no objectives and ignores them.
            objectives: vec!["wfd-alt-power-100".into(), "wfd-qrp".into()],
            positions: vec![
                FdBoardPosition {
                    id: "aaaa1111".into(),
                    label: "CW tent".into(),
                    operator: "W9AAA".into(),
                    band: "20m".into(),
                    mode: "CW".into(),
                    last_seen_unix: s + 7495, // 5 s before "now" — live
                },
                FdBoardPosition {
                    id: "bbbb2222".into(),
                    label: "Phone tent".into(),
                    operator: "W9BBB".into(),
                    band: "40m".into(),
                    mode: "PH".into(),
                    last_seen_unix: s + 7000, // 500 s — the link has gone quiet
                },
            ],
            rows: vec![
                row(
                    "aaaa1111",
                    1,
                    "K1ABC",
                    "EMA",
                    "20m",
                    "CW",
                    "",
                    s + 100,
                    "W9AAA",
                ),
                row(
                    "bbbb2222",
                    1,
                    "K1ABC",
                    "EMA",
                    "20m",
                    "PH",
                    "",
                    s + 200,
                    "W9BBB",
                ),
                row(
                    "bbbb2222",
                    2,
                    "W5XYZ",
                    "STX",
                    "40m",
                    "PH",
                    "",
                    s + 3700,
                    "W9BBB",
                ),
                // Cross-position dupe of row 1 — logged later, must NOT count.
                row(
                    "bbbb2222",
                    3,
                    "K1ABC",
                    "EMA",
                    "20m",
                    "CW",
                    "",
                    s + 4000,
                    "W9BBB",
                ),
                row(
                    "aaaa1111",
                    2,
                    "VE3AAA",
                    "ONE",
                    "20m",
                    "DIG",
                    "FT8",
                    s + 7000,
                    "W9AAA",
                ),
            ],
            contest: None,
        };
        (d, s + 7500) // "now": 2 h 5 min into the event
    }

    fn parse(core: &str) -> serde_json::Value {
        serde_json::from_str(core).expect("core payload is JSON")
    }

    // -- golden payloads (fd_rules math, pinned) ---------------------------

    /// SFD: qso_pts × power + bonus, exactly as fd_rules scores the replayed
    /// log. Unique rows: CW 2 + PH 1 + PH 1 + DIG 2 = 6 pts; ×2 power = 12;
    /// + 150 bonus (100 + 50; the unknown id scores nothing) = 162.
    #[test]
    fn golden_sfd_payload() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        assert_eq!(v["score"]["model"], "powered");
        assert_eq!(v["score"]["qso_points"], 6);
        assert_eq!(v["score"]["power_mult"], 2);
        assert_eq!(v["score"]["powered_points"], 12);
        assert_eq!(v["score"]["bonus_points"], 150);
        assert_eq!(v["score"]["total"], 162);
        assert!(v["score"].get("projected_at_submission").is_none());
        // The unknown claimed id was filtered out of the payload.
        assert_eq!(
            v["claimed"],
            serde_json::json!(["emergency-power", "web-submission"])
        );
        // Event identity flows from the ruleset's window, not page date math.
        let rs = fd_rules::ruleset(FdEvent::ArrlFd, fd_rules::CURRENT_RULES_YEAR);
        let w = rs.event_window(2026);
        assert_eq!(v["event"]["kind"], "arrlfd");
        assert_eq!(v["event"]["name"], "ARRL Field Day");
        assert_eq!(v["event"]["year"], 2026);
        assert_eq!(v["event"]["start_unix"], w.start_unix);
        assert_eq!(v["event"]["end_unix"], w.end_unix);
        assert_eq!(v["event"]["call"], "W9ABC");
    }

    /// THE scoring-honesty pin: the WFD payload contains NO power fields at
    /// all — not as nulls, not as zeros, ABSENT — so the page cannot render
    /// ARRL power math for an event that has none. The SFD control below
    /// proves the same serializer DOES emit the fields when the model has
    /// them (a absence claim needs a positive control).
    #[test]
    fn golden_wfd_payload_has_no_power_fields() {
        let (d, now) = fixture(FdEvent::WinterFd);
        let json = build_data_core(&d, now);
        assert!(
            !json.contains("power_mult") && !json.contains("powered_points"),
            "WFD payload must carry no power fields: {json}"
        );
        let v = parse(&json);
        assert_eq!(v["score"]["model"], "objectives");
        // CW 2 + PH 1 + PH 1: the fixture's FT8 contact is worth nothing at Winter Field Day,
        // which allows "All modes, except WSJT modes".
        assert_eq!(v["score"]["qso_points"], 4);
        // The headline is the CLAIMED total, the sponsor's QSO points × (OM + 1): 4 × (7 + 1).
        // Three objectives completed (the two ticked and the one 100% alternative power
        // brings); the ARRL bonus ids the fixture also claims are worth nothing here.
        assert_eq!(
            (
                v["score"]["total"].as_u64(),
                v["score"]["objective_multiplier"].as_u64(),
                v["score"]["objectives_claimed"].as_u64(),
                v["score"]["bonus_points"].as_u64(),
                v["score"].get("projected_at_submission").is_some(),
            ),
            (Some(32), Some(7), Some(3), Some(0), false),
            "(total, OM, objectives completed, bonus points, the old projection): {json}"
        );
        assert_eq!(
            v["claimed"],
            serde_json::json!(["wfd-alt-power-equipment", "wfd-alt-power-100", "wfd-qrp"]),
            "the completed objectives the board ticks, the implied one with them"
        );
        assert_eq!(v["event"]["kind"], "wfd");
        assert_eq!(v["event"]["name"], "Winter Field Day");

        // POSITIVE CONTROL: the SFD payload from the same fixture DOES carry
        // both fields — the absence above is the model, not a serializer bug.
        let (sfd, sfd_now) = fixture(FdEvent::ArrlFd);
        let control = build_data_core(&sfd, sfd_now);
        assert!(control.contains("\"power_mult\":"));
        assert!(control.contains("\"powered_points\":"));
    }

    /// WHO IS ON WHAT BAND. The in-app club board has carried each position's
    /// band and mode from the start; the spectator page showed label,
    /// operator, QSOs and points only — so the one board the whole tent can
    /// see could not answer the question a multi-station club runs the board
    /// for (operator report, 2026-08-30: a board "to show where everyone is in
    /// on the bands").
    #[test]
    fn positions_say_which_band_and_mode_each_one_is_running() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        let pos = v["positions"].as_array().unwrap();
        assert_eq!(pos[0]["label"], "CW tent");
        assert_eq!(pos[0]["band"], "20m");
        assert_eq!(pos[0]["mode"], "CW");
        assert_eq!(pos[1]["label"], "Phone tent");
        assert_eq!(pos[1]["band"], "40m");
        assert_eq!(pos[1]["mode"], "PH");
    }

    /// …and the reading EXPIRES. Presence is not log history: a band a
    /// position last confirmed longer ago than the sync layer's own dead
    /// timeout is not where that tent is now, and a TV asserting it for the
    /// rest of the event is worse than saying nothing.
    ///
    /// Shipped as a FLAG, not as the `last_seen` timestamp, deliberately: a
    /// timestamp refreshed by every 5 s heartbeat would differ on every build
    /// and so bump `rev` twelve times a minute with nothing actually changed,
    /// repainting the whole board (globe included) each time.
    #[test]
    fn a_band_reading_nobody_has_confirmed_lately_is_marked_stale() {
        let (mut d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        assert_eq!(v["positions"][0]["stale"], false, "heard from 5 s ago");
        assert_eq!(v["positions"][1]["stale"], true, "last heard 500 s ago");
        // The boundary is fdsync's dead timeout itself, never a second
        // opinion about it — the in-app board marks the same rows.
        d.positions[0].last_seen_unix = now - tempo_net::fdsync::DEAD_SECS;
        assert_eq!(
            parse(&build_data_core(&d, now))["positions"][0]["stale"],
            false,
            "exactly at the timeout is still live"
        );
        d.positions[0].last_seen_unix = now - tempo_net::fdsync::DEAD_SECS - 1;
        assert_eq!(
            parse(&build_data_core(&d, now))["positions"][0]["stale"],
            true,
            "one second past it is not"
        );
    }

    // -- aggregation -------------------------------------------------------

    #[test]
    fn cross_position_dupe_earliest_wins_and_positions_carry_both_counts() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        // Club totals are DEDUPED: 5 raw rows, 4 counting QSOs.
        assert_eq!(v["qsos"]["count"], 4);
        let pos = v["positions"].as_array().unwrap();
        // Sorted by points desc: CW tent (2 unique × 2 pts = 4) first.
        assert_eq!(pos[0]["label"], "CW tent");
        assert_eq!(pos[0]["operator"], "W9AAA");
        assert_eq!(pos[0]["qsos_raw"], 2);
        assert_eq!(pos[0]["qsos_unique"], 2);
        assert_eq!(pos[0]["points"], 4);
        // Phone tent logged the dupe: 3 raw, 2 unique (the earliest logger of
        // K1ABC/20m/CW — the CW tent — keeps the credit).
        assert_eq!(pos[1]["label"], "Phone tent");
        assert_eq!(pos[1]["qsos_raw"], 3);
        assert_eq!(pos[1]["qsos_unique"], 2);
        assert_eq!(pos[1]["points"], 2);
        assert_eq!(pos[1]["last_qso_unix"], d.rows[3].when_unix);
    }

    #[test]
    fn band_mode_grid_counts_unique_and_sorts_longest_wavelength_first() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        let bm = v["band_mode"].as_array().unwrap();
        assert_eq!(bm.len(), 2);
        assert_eq!(bm[0]["band"], "40m"); // 40 m before 20 m
        assert_eq!(bm[0]["ph"], 1);
        assert_eq!(bm[1]["band"], "20m");
        assert_eq!(bm[1]["ph"], 1);
        assert_eq!(bm[1]["cw"], 1); // the dupe did not double CW
        assert_eq!(bm[1]["dig"], 1);
    }

    #[test]
    fn sections_worked_sorted_upper() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        assert_eq!(
            v["sections_worked"],
            serde_json::json!(["EMA", "ONE", "STX"])
        );
    }

    #[test]
    fn rates_and_hourly_buckets() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        // now = start + 7500 s → three hourly buckets. Counting QSOs at
        // +100/+200 (bucket 0) and +3700/+7000 (bucket 1); the +4000 dupe
        // does not count.
        assert_eq!(v["qsos"]["hourly"], serde_json::json!([2, 2, 0]));
        // Last hour (> +3900): only +7000. Last 10 min (> +6900): the same.
        assert_eq!(v["qsos"]["rate_hour"], 1);
        assert_eq!(v["qsos"]["rate_10min"], 1);
    }

    #[test]
    fn ticker_newest_first_with_position_attribution_and_cap_25() {
        let (mut d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_data_core(&d, now));
        let t = v["ticker"].as_array().unwrap();
        assert_eq!(t.len(), 5);
        assert_eq!(t[0]["call"], "VE3AAA");
        assert_eq!(t[0]["position"], "CW tent"); // posid resolved to label
        assert_eq!(t[0]["operator"], "W9AAA");
        assert_eq!(t[0]["submode"], "FT8");
        assert_eq!(t[4]["call"], "K1ABC");
        // Truncation: 40 more raw rows → exactly 25 ticker entries, and a row
        // whose posid is unknown falls back to the raw posid as its label.
        let s = d.rows[0].when_unix;
        for i in 0..40 {
            d.rows.push(row(
                "cccc3333",
                10 + i,
                &format!("N{i}XX"),
                "WI",
                "80m",
                "CW",
                "",
                s + 8000 + i,
                "W9CCC",
            ));
        }
        let v = parse(&build_data_core(&d, now));
        let t = v["ticker"].as_array().unwrap();
        assert_eq!(t.len(), 25);
        assert_eq!(t[0]["position"], "cccc3333");
    }

    // -- meta.json ---------------------------------------------------------

    #[test]
    fn meta_carries_the_section_universe_and_bonus_menu_from_the_rules_data() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        let v = parse(&build_meta(&d, now));
        let secs = v["sections"].as_array().unwrap();
        assert_eq!(secs.len(), fd_rules::sections().len());
        assert_eq!(secs.len(), 85); // 71 US ARRL + 14 RAC
        assert!(secs[0]["code"].is_string() && secs[0]["division"].is_string());
        let menu = v["bonuses"].as_array().unwrap();
        let rs = fd_rules::ruleset(FdEvent::ArrlFd, fd_rules::CURRENT_RULES_YEAR);
        assert_eq!(menu.len(), rs.bonuses.len());
        assert_eq!(v["scoring_model"], "powered");
        assert_eq!(v["rules_year"], rs.rules_year);
        // WFD tags its model and lists its objectives with their multipliers; it carries no
        // copy of ARRL's bonus menu since the sponsor's 2027 rules.
        let (w, wnow) = fixture(FdEvent::WinterFd);
        let mv = parse(&build_meta(&w, wnow));
        assert_eq!(mv["scoring_model"], "objectives");
        assert_eq!(mv["bonuses"].as_array().unwrap().len(), 0);
        let objectives: Vec<(String, u64)> = mv["objectives"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|o| {
                        (
                            o["id"].as_str().unwrap().to_string(),
                            o["multiplier"].as_u64().unwrap(),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        assert_eq!(
            (
                objectives.len(),
                objectives.iter().map(|(_, m)| m).sum::<u64>(),
                objectives.first().cloned()
            ),
            (13, 34, Some(("wfd-alt-power-equipment".to_string(), 1))),
            "the sponsor's thirteen objectives, 34 together"
        );
        // …and ARRL Field Day's meta lists no objectives.
        assert!(v
            .get("objectives")
            .is_none_or(|o| o.as_array().unwrap().is_empty()));
    }

    // -- the cached source -------------------------------------------------

    #[test]
    fn cache_shares_one_build_within_ttl() {
        use std::sync::atomic::AtomicU32;
        let calls = Arc::new(AtomicU32::new(0));
        let c = Arc::clone(&calls);
        let (d, _) = fixture(FdEvent::ArrlFd);
        let board = CachedBoard::new(move || {
            c.fetch_add(1, Ordering::SeqCst);
            Some(d.clone())
        });
        let a = board.data();
        let b = board.data();
        let m = board.meta();
        assert_eq!(calls.load(Ordering::SeqCst), 1, "one build serves them all");
        assert_eq!(a, b);
        assert!(m.contains("\"sections\""));
    }

    #[test]
    fn rev_bumps_only_when_the_payload_changes_and_now_unix_rides_along() {
        use std::sync::atomic::AtomicU32;
        let extra = Arc::new(AtomicU32::new(0));
        let e = Arc::clone(&extra);
        let (d, _) = fixture(FdEvent::ArrlFd);
        let board = CachedBoard::with_ttl(
            move || {
                let mut d = d.clone();
                let s = d.rows[0].when_unix;
                for i in 0..e.load(Ordering::SeqCst) as u64 {
                    d.rows.push(row(
                        "aaaa1111",
                        100 + i,
                        &format!("A{i}B"),
                        "WI",
                        "80m",
                        "CW",
                        "",
                        s + 300 + i,
                        "W9AAA",
                    ));
                }
                Some(d)
            },
            Duration::ZERO,
        );
        let v1 = parse(&board.data());
        let v2 = parse(&board.data());
        assert_eq!(v1["rev"], v2["rev"], "unchanged data must not bump rev");
        assert!(v2["now_unix"].as_u64().unwrap() > 0);
        extra.fetch_add(1, Ordering::SeqCst);
        let v3 = parse(&board.data());
        assert_ne!(v1["rev"], v3["rev"], "a new QSO must bump rev");
    }

    #[test]
    fn non_host_serves_the_inactive_body_on_both_json_routes() {
        let board = CachedBoard::new(|| None);
        assert_eq!(board.data(), INACTIVE_BODY);
        assert_eq!(board.meta(), INACTIVE_BODY);
        let v: serde_json::Value = serde_json::from_str(INACTIVE_BODY).unwrap();
        assert_eq!(v["active"], false);
        assert_eq!(v["reason"], "host-only");
    }

    // -- HTTP: parse + route -----------------------------------------------

    fn src() -> StaticSource {
        StaticSource {
            data: r#"{"rev":1}"#.into(),
            meta: r#"{"sections":[]}"#.into(),
        }
    }

    #[test]
    fn routes_page_data_meta_404_and_query_strings() {
        let s = src();
        for path in ["/", "/scoreboard", "/scoreboard/"] {
            let r = route("GET", path, &s);
            assert_eq!(r.status, 200, "{path}");
            assert!(r.content_type.starts_with("text/html"));
            assert_eq!(r.body, SCOREBOARD_PAGE.as_bytes());
        }
        let r = route("GET", "/scoreboard/data.json", &s);
        assert_eq!(
            (r.status, String::from_utf8_lossy(&r.body).as_ref()),
            (200, r#"{"rev":1}"#)
        );
        assert_eq!(r.content_type, "application/json");
        let r = route("GET", "/scoreboard/meta.json?ts=123", &s);
        assert_eq!(
            (r.status, String::from_utf8_lossy(&r.body).as_ref()),
            (200, r#"{"sections":[]}"#)
        );
        for path in ["/nope", "/scoreboard/other.json", "/../etc/passwd"] {
            assert_eq!(route("GET", path, &s).status, 404, "{path}");
        }
    }

    /// Anything but GET/HEAD → 405 with an Allow header. There are no write
    /// routes to reach — but a writing METHOD must still be refused loudly.
    #[test]
    fn writes_are_405_read_only() {
        let s = src();
        for method in ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"] {
            let r = route(method, "/scoreboard/data.json", &s);
            assert_eq!(r.status, 405, "{method}");
            assert_eq!(r.allow, Some("GET, HEAD"));
        }
        assert_eq!(route("HEAD", "/scoreboard", &s).status, 200);
    }

    #[test]
    fn request_parsing_enforces_the_caps() {
        // Well-formed.
        let mut ok = &b"GET /scoreboard HTTP/1.1\r\nHost: x\r\nAccept: */*\r\n\r\n"[..];
        assert_eq!(
            read_request(&mut ok).unwrap(),
            ("GET".to_string(), "/scoreboard".to_string())
        );
        // Oversized request line → refused.
        let big = format!("GET /{} HTTP/1.1\r\n\r\n", "x".repeat(MAX_REQUEST_LINE));
        assert!(read_request(&mut big.as_bytes()).is_err());
        // Header flood past the cap → refused.
        let flood = format!(
            "GET / HTTP/1.1\r\n{}\r\n",
            "X-Pad: yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy\r\n".repeat(400)
        );
        assert!(read_request(&mut flood.as_bytes()).is_err());
        // Garbage: no path, or a path not starting with '/'.
        assert!(read_request(&mut &b"GARBAGE\r\n\r\n"[..]).is_err());
        assert!(read_request(&mut &b"GET example HTTP/1.1\r\n\r\n"[..]).is_err());
        assert!(read_request(&mut &b""[..]).is_err());
    }

    // -- the page's own invariants -----------------------------------------

    fn has_external_url(s: &str) -> bool {
        s.contains("http://") || s.contains("https://")
    }

    /// The zero-internet proof: nothing in the page references an external
    /// host — it must render on a LAN with no route to the world. The control
    /// shows the checker actually catches a URL.
    #[test]
    fn page_references_nothing_external() {
        assert!(
            !has_external_url(SCOREBOARD_PAGE),
            "the board page must be fully self-contained"
        );
        // POSITIVE CONTROL: the checker fires on a real external reference.
        assert!(has_external_url("see https://example.com for details"));
        assert!(has_external_url("http://192.168.1.20:7373/scoreboard"));
    }

    /// The page talks to exactly the two JSON routes this module serves.
    #[test]
    fn page_fetches_only_the_board_routes() {
        let mut found = 0;
        for (i, _) in SCOREBOARD_PAGE.match_indices("fetch(") {
            let after = &SCOREBOARD_PAGE[i + "fetch(".len()..];
            assert!(
                after.starts_with("'/scoreboard/data.json'")
                    || after.starts_with("'/scoreboard/meta.json'"),
                "unexpected fetch target near byte {i}"
            );
            found += 1;
        }
        assert_eq!(found, 2, "one data fetch + one meta fetch");
    }

    /// The locale seam and the test seam the jsdom suite drives.
    #[test]
    fn page_exposes_strings_and_pure_render_functions() {
        assert!(SCOREBOARD_PAGE.contains("var STRINGS"));
        assert!(SCOREBOARD_PAGE.contains("function render(data, meta)"));
        assert!(SCOREBOARD_PAGE.contains("window.__fdboard"));
        assert!(SCOREBOARD_PAGE.contains("__FDBOARD_TEST__"));
        assert!(SCOREBOARD_PAGE.contains("<title>Field Day Scoreboard</title>"));
    }

    /// Read-only BY CONSTRUCTION: this module never names the engine or app
    /// state — the server cannot reach a setter because it cannot reach the
    /// types that have them. Source-scan with a positive control (lib.rs DOES
    /// name the app-state type, so the scan reads real content).
    #[test]
    fn module_source_never_touches_engine_or_app_state() {
        let me =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/fd_scoreboard.rs"))
                .unwrap();
        // Needles assembled at runtime so this test's own source can't match.
        let engine_use = ["use crate::", "engine"].concat();
        let app_state = ["App", "State"].concat();
        assert!(!me.contains(&engine_use));
        assert!(!me.contains(&app_state));
        // POSITIVE CONTROL: the same scan on lib.rs finds the app-state type.
        let lib =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
        assert!(lib.contains(&app_state));
    }

    // -- localhost integration (the rigctld_server pattern) ----------------

    fn talk(addr: std::net::SocketAddr, request: &str) -> String {
        let mut s = TcpStream::connect(addr).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        s.write_all(request.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn serves_page_and_json_over_a_real_socket_then_frees_the_port() {
        // Bound again at the end, so a port no `:0` bind can be given once it is free.
        let listener = TcpListener::bind(("127.0.0.1", crate::test_ports::launch_port())).unwrap();
        let addr = listener.local_addr().unwrap();
        let shutdown = Arc::new(AtomicBool::new(false));
        let sd = Arc::clone(&shutdown);
        let source: Arc<dyn BoardSource> = Arc::new(src());
        std::thread::spawn(move || serve_until(listener, source, sd));

        let page = talk(addr, "GET /scoreboard HTTP/1.1\r\nHost: x\r\n\r\n");
        assert!(page.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(page.contains("Connection: close"));
        assert!(page.contains("<title>Field Day Scoreboard</title>"));

        let data = talk(addr, "GET /scoreboard/data.json HTTP/1.1\r\n\r\n");
        assert!(data.ends_with(r#"{"rev":1}"#));

        let meta = talk(addr, "GET /scoreboard/meta.json HTTP/1.1\r\n\r\n");
        assert!(meta.ends_with(r#"{"sections":[]}"#));

        // HEAD: full headers (with the GET's Content-Length), empty body.
        let head = talk(addr, "HEAD /scoreboard/data.json HTTP/1.1\r\n\r\n");
        assert!(head.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(head.contains(&format!("Content-Length: {}", r#"{"rev":1}"#.len())));
        assert!(
            head.ends_with("\r\n\r\n"),
            "HEAD must carry no body: {head:?}"
        );

        let post = talk(addr, "POST /scoreboard/data.json HTTP/1.1\r\n\r\n");
        assert!(post.starts_with("HTTP/1.1 405 "));
        assert!(post.contains("Allow: GET, HEAD"));

        let missing = talk(addr, "GET /nope HTTP/1.1\r\n\r\n");
        assert!(missing.starts_with("HTTP/1.1 404 "));

        // An oversized request line is refused, not served.
        let huge = format!("GET /{} HTTP/1.1\r\n\r\n", "z".repeat(4000));
        assert!(talk(addr, &huge).starts_with("HTTP/1.1 400 "));

        // A few concurrent viewers all get answers.
        let workers: Vec<_> = (0..4)
            .map(|_| {
                std::thread::spawn(move || talk(addr, "GET /scoreboard/data.json HTTP/1.1\r\n\r\n"))
            })
            .collect();
        for w in workers {
            assert!(w.join().unwrap().starts_with("HTTP/1.1 200 OK\r\n"));
        }

        // Shutdown releases the port for a rebind (the hot-apply loop's need).
        shutdown.store(true, Ordering::Relaxed);
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            match TcpListener::bind(addr) {
                Ok(_) => break,
                Err(_) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => panic!("port never freed after shutdown: {e}"),
            }
        }
    }

    // -- any contest club sync runs ----------------------------------------

    fn ilqp() -> &'static fd_rules::FdRuleset {
        fd_rules::ruleset_by_id("ilqp", fd_rules::CURRENT_RULES_YEAR)
            .expect("the Illinois QSO Party is in the rules table")
    }

    /// The host's club session: an Illinois station in McLean County, as
    /// `Engine::fd_club_session` builds it from Settings when the host is not running it.
    fn ilqp_session() -> ContestSession {
        ContestSession::for_ruleset(
            ilqp(),
            &tempo_core::contest::StationData {
                mycall: "W9XYZ".into(),
                mygrid: "EN50".into(),
                contest_qth_state: "IL".into(),
                contest_qth_county: "MCLN".into(),
                ..Default::default()
            },
        )
        .expect("an in-state ILQP session")
    }

    /// One party contact as a position streams it: the county THEY sent and McLean,
    /// each resolved through the ruleset's own exchange so the matched domain travels.
    fn ilqp_wire(
        pos: &str,
        seq: u64,
        call: &str,
        band: &str,
        mode: &str,
        theirs: &str,
        when: u64,
    ) -> tempo_net::fdsync::WireQso {
        let spec = ilqp().exchange;
        let rst = if mode == "PH" { "59" } else { "599" };
        let fields = |qth: &str| {
            crate::fdevent::to_wire_fields(
                &[("RST", rst), ("QTH", qth)]
                    .iter()
                    .filter_map(|(k, v)| spec.copied(k, v))
                    .collect::<Vec<_>>(),
            )
        };
        tempo_net::fdsync::WireQso {
            pos: pos.into(),
            seq,
            call: call.into(),
            class: String::new(),
            sect: String::new(),
            ex: fields(theirs),
            mex: fields("MCLN"),
            band: band.into(),
            mode: mode.into(),
            sub: if mode == "DIG" {
                "RTTY".into()
            } else {
                String::new()
            },
            when,
            op: "W9XYZ".into(),
            sat: String::new(),
            sat_fm: false,
        }
    }

    /// The scripted party club, merged through `ClubLog::for_ruleset` like a real host:
    /// two tents; K9AAA worked from Cook and again from Will (a county line is two
    /// contacts), the bonus station W9AWE, an RTTY repeat of the Cook contact (CW and
    /// digital are one mode) and the second tent's repeat of it (a club dupe). Three
    /// contacts count: (2 + 2 + 1) points × 3 counties + 100 for W9AWE = 115.
    fn ilqp_board() -> (FdBoardData, u64) {
        let t = ilqp().event_window(2026).start_unix; // 1700Z, 18 October 2026
        let mut club = ClubLog::for_ruleset(ilqp(), "W9XYZ ILQP");
        for q in [
            ilqp_wire("aaaa0001", 1, "K9AAA", "40m", "CW", "COOK", t + 180),
            ilqp_wire("aaaa0001", 2, "K9AAA", "40m", "DIG", "COOK", t + 240),
            ilqp_wire("aaaa0001", 3, "K9AAA", "40m", "CW", "WILL", t + 300),
            ilqp_wire("bbbb0002", 1, "W9AWE", "20m", "PH", "MCDN", t + 360),
            ilqp_wire("bbbb0002", 2, "K9AAA", "40m", "CW", "COOK", t + 420),
        ] {
            club.merge(&q, t + 600);
        }
        let tent = |id: &str, label: &str, op: &str, band: &str, mode: &str| FdBoardPosition {
            id: id.into(),
            label: label.into(),
            operator: op.into(),
            band: band.into(),
            mode: mode.into(),
            last_seen_unix: t + 595,
        };
        let d = FdBoardData {
            rules_year: fd_rules::CURRENT_RULES_YEAR,
            call: "W9XYZ".into(),
            power_mult: 1,
            positions: vec![
                tent("aaaa0001", "CW tent", "AA9XYZ", "40m", "CW"),
                tent("bbbb0002", "SSB tent", "W9XYZ", "20m", "PH"),
            ],
            contest: Some(ContestBoard {
                session: Ok(ilqp_session()),
                rows: club.rows().to_vec(),
            }),
            ..Default::default()
        };
        (d, t + 600)
    }

    /// ⭐ **A club running the Illinois QSO Party gets its OWN board** — the score the
    /// club file claims, made of the parts the sponsor's arithmetic names: QSO points ×
    /// the multiplier universes (IL counties, states and provinces, DX up to five) + the
    /// bonus stations worked. It used to get no board at all, so the host's own TV said
    /// "served from the host station".
    #[test]
    fn an_ilqp_club_board_claims_the_club_score_by_the_partys_rules() {
        let (d, now) = ilqp_board();
        let v = parse(&build_data_core(&d, now));
        assert_eq!(
            (
                v["score"]["model"].as_str(),
                v["score"]["qso_points"].as_u64(),
                v["score"]["mults"].as_u64(),
                v["score"]["bonus_points"].as_u64(),
                v["score"]["total"].as_u64(),
            ),
            (Some("multipliers"), Some(5), Some(3), Some(100), Some(115)),
            "(model, QSO points, multipliers, bonus, total): {v}"
        );
        assert!(
            v["score"].get("power_mult").is_none() && v["score"].get("powered_points").is_none(),
            "a contest with no power tier carries no power math: {v}"
        );
        assert_eq!(
            v["mults"],
            serde_json::json!([
                {"id": "county", "count": 3, "worked": ["COOK", "MCDN", "WILL"]},
                {"id": "mult", "count": 0, "worked": []},
                {"id": "dxcc", "count": 0, "worked": []},
            ]),
            "each universe the in-state role counts, the scorer's count and what it worked"
        );
        assert_eq!(
            v["bonus_stations"],
            serde_json::json!([
                {"call": "W9AWE", "points": 100, "worked": true},
                {"call": "W9OAB", "points": 100, "worked": false},
            ])
        );
        assert_eq!(
            (
                v["qsos"]["count"].as_u64(),
                v["qsos"]["rate_10min"].as_u64(),
                v["qsos"]["rate_hour"].as_u64(),
                v["qsos"]["hourly"].clone(),
            ),
            (Some(3), Some(3), Some(3), serde_json::json!([3])),
            "contacts and rates count the three the club credits, not the five rows"
        );
        assert_eq!(
            v["band_mode"],
            serde_json::json!([
                {"band": "40m", "ph": 0, "cw": 2, "dig": 0},
                {"band": "20m", "ph": 1, "cw": 0, "dig": 0},
            ])
        );
        let pos: Vec<(String, u64, u64, u64)> = v["positions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                (
                    p["label"].as_str().unwrap().to_string(),
                    p["qsos_raw"].as_u64().unwrap(),
                    p["qsos_unique"].as_u64().unwrap(),
                    p["points"].as_u64().unwrap(),
                )
            })
            .collect();
        assert_eq!(
            pos,
            vec![
                ("CW tent".to_string(), 3, 2, 4),
                ("SSB tent".to_string(), 2, 1, 1),
            ],
            "(label, rows, contacts the club credits, points): the earliest logger keeps Cook"
        );
        assert_eq!(
            v["ticker"].as_array().unwrap().len(),
            5,
            "activity, every row"
        );
        assert_eq!(
            (
                v["ticker"][0]["call"].as_str(),
                v["ticker"][0]["section"].as_str(),
                v["ticker"][0]["position"].as_str(),
            ),
            (Some("K9AAA"), Some("COOK"), Some("SSB tent")),
            "the latest contact says where it was"
        );
        assert_eq!(
            (
                v["event"]["kind"].as_str(),
                v["event"]["name"].as_str(),
                v["event"]["call"].as_str(),
                v["event"]["section"].as_str(),
                v["event"]["year"].as_u64(),
                v["event"]["start_unix"].as_u64(),
            ),
            (
                Some("ilqp"),
                Some("IL QSO Party"),
                Some("W9XYZ"),
                Some("MCLN"),
                Some(2026),
                Some(ilqp().event_window(2026).start_unix),
            )
        );
    }

    /// What the party board makes of the scripted club plus W9OAB worked from Lake on 20 m in
    /// the digital mode `sub`, from the second tent: `(total, the counties worked, W9OAB
    /// worked, contacts, 10-minute rate, hourly, 20 m's digital column, the SSB tent's
    /// (rows, credited, points), ticker rows)`.
    #[allow(clippy::type_complexity)] // one tuple, read whole by one assertion
    fn ilqp_board_with_w9oab(
        sub: &str,
    ) -> (
        u64,
        serde_json::Value,
        bool,
        u64,
        u64,
        serde_json::Value,
        u64,
        (u64, u64, u64),
        usize,
    ) {
        let (mut d, now) = ilqp_board();
        let t = ilqp().event_window(2026).start_unix;
        let mut q = ilqp_wire("bbbb0002", 3, "W9OAB", "20m", "DIG", "LAKE", t + 480);
        q.sub = sub.into();
        d.contest
            .as_mut()
            .expect("a party board")
            .rows
            .push(MergedRow::from_wire(&q));
        let v = parse(&build_data_core(&d, now));
        let ssb = v["positions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["label"] == "SSB tent")
            .expect("the SSB tent's line");
        (
            v["score"]["total"].as_u64().unwrap(),
            v["mults"][0]["worked"].clone(),
            v["bonus_stations"][1]["worked"].as_bool().unwrap(),
            v["qsos"]["count"].as_u64().unwrap(),
            v["qsos"]["rate_10min"].as_u64().unwrap(),
            v["qsos"]["hourly"].clone(),
            v["band_mode"][1]["dig"].as_u64().unwrap(),
            (
                ssb["qsos_raw"].as_u64().unwrap(),
                ssb["qsos_unique"].as_u64().unwrap(),
                ssb["points"].as_u64().unwrap(),
            ),
            v["ticker"].as_array().unwrap().len(),
        )
    }

    /// ⭐ **The TV claims nothing for a contact in a mode the party bans** — *"FT4 and FT8
    /// contacts will receive no contact credit"* — and shows it in the ticker like any contact.
    /// The score, the county map, the bonus stations, the contact count and rates, the band
    /// grid and the tent's credited count and points are the club file's, which counts none of
    /// it.
    #[test]
    fn an_ilqp_board_claims_nothing_for_a_banned_mode_contact() {
        assert_eq!(
            ilqp_board_with_w9oab("FT8"),
            (
                115,
                serde_json::json!(["COOK", "MCDN", "WILL"]),
                false,
                3,
                3,
                serde_json::json!([3]),
                0,
                (3, 1, 1),
                6
            ),
            "(total, counties, W9OAB worked, contacts, 10-minute rate, hourly, 20 m digital, \
             the SSB tent's (rows, credited, points), ticker rows): the scripted club's own"
        );
        // CONTROL: on RTTY W9OAB is 2 more points, Lake and the 100: (5 + 2) × 4 + 200.
        assert_eq!(
            ilqp_board_with_w9oab("RTTY"),
            (
                228,
                serde_json::json!(["COOK", "LAKE", "MCDN", "WILL"]),
                true,
                4,
                4,
                serde_json::json!([4]),
                1,
                (3, 2, 3),
                6
            )
        );
    }

    /// ⭐ **…and so does a Winter Field Day club's** — the sponsor allows *"All modes, except
    /// WSJT modes"*, so the shared fixture's FT8 contact (VE3AAA on 20 m, the CW tent's) is in
    /// the ticker and nowhere else: not in the QSO points, the contact count, the hourly
    /// buckets, the band grid, the sections or the tent's credited count and points.
    /// CONTROL: ARRL Field Day bans no mode and counts it.
    #[test]
    fn a_wfd_board_counts_nothing_for_a_wsjt_mode_contact() {
        let board = |event: FdEvent| {
            let (d, now) = fixture(event);
            let v = parse(&build_data_core(&d, now));
            let cw = v["positions"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["label"] == "CW tent")
                .expect("the CW tent's line")
                .clone();
            (
                v["score"]["qso_points"].as_u64().unwrap(),
                v["qsos"]["count"].as_u64().unwrap(),
                v["qsos"]["hourly"].clone(),
                v["band_mode"][1]["dig"].as_u64().unwrap(),
                v["sections_worked"].clone(),
                (
                    cw["qsos_raw"].as_u64().unwrap(),
                    cw["qsos_unique"].as_u64().unwrap(),
                    cw["points"].as_u64().unwrap(),
                ),
                v["ticker"][0]["call"].as_str().unwrap().to_string(),
            )
        };
        assert_eq!(
            board(FdEvent::WinterFd),
            (
                4,
                3,
                serde_json::json!([2, 1, 0]),
                0,
                serde_json::json!(["EMA", "STX"]),
                (2, 1, 2),
                "VE3AAA".to_string()
            ),
            "Winter Field Day: (QSO points, contacts, hourly, 20 m digital, sections, the CW \
             tent's (rows, credited, points), the newest ticker row)"
        );
        assert_eq!(
            board(FdEvent::ArrlFd),
            (
                6,
                4,
                serde_json::json!([2, 2, 0]),
                1,
                serde_json::json!(["EMA", "ONE", "STX"]),
                (2, 2, 4),
                "VE3AAA".to_string()
            ),
            "ARRL Field Day"
        );
    }

    /// The party's meta: the universes the in-state role counts, each with its values and
    /// their names from the rules data, and the one the map draws.
    #[test]
    fn an_ilqp_club_meta_names_every_universe_it_counts() {
        let (d, now) = ilqp_board();
        let m = parse(&build_meta(&d, now));
        assert_eq!(
            (m["scoring_model"].as_str(), m["map"].as_str()),
            (Some("multipliers"), Some("county"))
        );
        let shape: Vec<(String, String, String, usize, Option<u64>)> = m["mults"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| {
                (
                    x["id"].as_str().unwrap().to_string(),
                    x["source"].as_str().unwrap().to_string(),
                    x["scope"].as_str().unwrap().to_string(),
                    x["values"].as_array().unwrap().len(),
                    x["cap"].as_u64(),
                )
            })
            .collect();
        assert_eq!(
            shape,
            vec![
                ("county".into(), "field".into(), "perLog".into(), 102, None),
                ("mult".into(), "field".into(), "perLog".into(), 66, None),
                ("dxcc".into(), "dxcc".into(), "perLog".into(), 0, Some(5)),
            ],
            "(id, source, scope, values, cap)"
        );
        assert_eq!(
            m["mults"][0]["values"][0],
            serde_json::json!({"code": "ADAM", "name": "Adams"})
        );
        assert!(m["sections"].as_array().unwrap().is_empty());
        assert_eq!(m["event"]["kind"], "ilqp");
    }

    /// A session Settings cannot build scores nothing (the club line shows 0 too), and the
    /// board says why instead of drawing a number — through the cache, as valid JSON.
    #[test]
    fn a_club_session_settings_cannot_build_is_named_not_scored() {
        let (mut d, _) = ilqp_board();
        d.contest.as_mut().unwrap().session = Err("the county is blank".into());
        let board = CachedBoard::with_ttl(move || Some(d.clone()), Duration::ZERO);
        let v: serde_json::Value = serde_json::from_str(&board.data()).expect("valid JSON");
        assert_eq!(
            (
                v["active"].as_bool(),
                v["reason"].as_str(),
                v["detail"].as_str()
            ),
            (
                Some(false),
                Some("club-session"),
                Some("the county is blank")
            )
        );
        assert!(
            v["rev"].as_u64().is_some(),
            "the cache still splices rev in"
        );
        let m: serde_json::Value = serde_json::from_str(&board.meta()).expect("valid JSON");
        assert_eq!(m["reason"], "club-session");
    }

    /// ⭐ **The two Field Days keep every number they show.** ARRL Field Day's whole
    /// payload and its meta (bar the rules file's own stamp) byte for byte, and Winter
    /// Field Day's contacts, rates, band grid, sections, positions and ticker byte for
    /// byte, as they were before the board learned any other contest, but for the
    /// fixture's FT8 contact: a WSJT mode, which Winter Field Day does not allow, so it is
    /// in the ticker and counts for nothing else
    /// (`a_wfd_board_counts_nothing_for_a_wsjt_mode_contact`). (Winter Field Day's score
    /// block and ticks follow its own scoring rule, pinned above.)
    #[test]
    fn the_field_day_payloads_keep_every_number_they_show() {
        let (d, now) = fixture(FdEvent::ArrlFd);
        assert_eq!(build_data_core(&d, now), ARRL_FD_CORE_GOLDEN);
        let mut meta = parse(&build_meta(&d, now));
        let sections: Vec<String> = meta["sections"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["code"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(sections.join(" "), ARRL_FD_SECTION_CODES_GOLDEN);
        let obj = meta.as_object_mut().unwrap();
        obj.remove("sections");
        obj.remove("rules_generated");
        assert_eq!(meta.to_string(), ARRL_FD_META_GOLDEN);

        let (w, wnow) = fixture(FdEvent::WinterFd);
        let v = parse(&build_data_core(&w, wnow));
        let kept: Vec<String> = [
            "qsos",
            "band_mode",
            "sections_worked",
            "positions",
            "ticker",
        ]
        .iter()
        .map(|k| format!("{k}={}", v[*k]))
        .collect();
        assert_eq!(kept.join("\n"), WFD_CORE_GOLDEN);
    }

    // -- every station -----------------------------------------------------

    /// A real board server on loopback, for the every-station tests.
    fn serve(source: Arc<dyn BoardSource>) -> (std::net::SocketAddr, Arc<AtomicBool>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let shutdown = Arc::new(AtomicBool::new(false));
        let sd = Arc::clone(&shutdown);
        std::thread::spawn(move || serve_until(listener, source, sd));
        (addr, shutdown)
    }

    fn body_of(reply: &str) -> serde_json::Value {
        let (_, body) = reply.split_once("\r\n\r\n").expect("an HTTP reply");
        serde_json::from_str(body).expect("a JSON body")
    }

    /// ⭐ **A TV on a POSITION shows the HOST's board** — the host's own numbers, through
    /// two real servers on real sockets, where it used to show a grey "served from the
    /// host station" overlay.
    #[test]
    fn a_position_shows_the_hosts_board_not_an_overlay() {
        let (d, _) = ilqp_board();
        let (host, host_sd) = serve(Arc::new(CachedBoard::with_ttl(
            move || Some(d.clone()),
            Duration::ZERO,
        )));
        let at = host.to_string();
        let (pos, pos_sd) = serve(Arc::new(StationBoard::with_ttl(
            || None,
            move || BoardRole::Position { host: at.clone() },
            Duration::ZERO,
        )));
        let data = body_of(&talk(pos, "GET /scoreboard/data.json HTTP/1.1\r\n\r\n"));
        assert_eq!(
            (
                data["score"]["total"].as_u64(),
                data["event"]["kind"].as_str()
            ),
            (Some(115), Some("ilqp")),
            "the position serves the host's board: {data}"
        );
        let meta = body_of(&talk(pos, "GET /scoreboard/meta.json HTTP/1.1\r\n\r\n"));
        assert_eq!(meta["map"], "county", "…and the host's meta: {meta}");
        // POSITIVE CONTROL: the host's own answer carries the same numbers.
        let direct = body_of(&talk(host, "GET /scoreboard/data.json HTTP/1.1\r\n\r\n"));
        assert_eq!(direct["score"], data["score"]);
        host_sd.store(true, Ordering::Relaxed);
        pos_sd.store(true, Ordering::Relaxed);
    }

    /// ⭐ **When the host cannot be had, the position says which address it tried and
    /// why** — a host whose board is off (the connection is refused) and a host that is
    /// not there at all — on both routes, so the page can say so in plain words.
    #[test]
    fn a_position_names_the_host_it_cannot_reach() {
        // Bound and never listened on: nothing serves this port, and nothing else can take it.
        let held = {
            use socket2::{Domain, Socket, Type};
            Socket::new(Domain::IPV4, Type::STREAM, None).unwrap()
        };
        held.bind(&std::net::SocketAddr::from(([127, 0, 0, 1], 0)).into())
            .unwrap();
        let closed = held.local_addr().unwrap().as_socket().unwrap().to_string();
        let at = closed.clone();
        let board = StationBoard::with_ttl(
            || None,
            move || BoardRole::Position { host: at.clone() },
            Duration::ZERO,
        );
        let v = parse(&board.data());
        assert_eq!(
            (
                v["active"].as_bool(),
                v["reason"].as_str(),
                v["host"].as_str()
            ),
            (Some(false), Some("host-no-board"), Some(closed.as_str())),
            "the host is there and its board is not: {v}"
        );
        // A name that can never resolve (RFC 6761 reserves `.invalid`).
        let board = StationBoard::with_ttl(
            || None,
            || BoardRole::Position {
                host: "nexus-host.invalid:7373".into(),
            },
            Duration::ZERO,
        );
        for body in [board.data(), board.meta()] {
            let v = parse(&body);
            assert_eq!(
                (
                    v["active"].as_bool(),
                    v["reason"].as_str(),
                    v["host"].as_str()
                ),
                (
                    Some(false),
                    Some("host-unreachable"),
                    Some("nexus-host.invalid:7373")
                ),
                "{v}"
            );
        }
    }

    /// Something that is not a board on the host's board port (another web server, an
    /// HTML page) is never shown as one.
    #[test]
    fn a_reply_that_is_not_a_board_is_named_not_shown() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for mut s in listener.incoming().flatten().take(2) {
                let mut req = [0u8; 1024];
                let _ = s.read(&mut req);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n<html>hi</html>");
            }
        });
        let board = StationBoard::with_ttl(
            || None,
            move || BoardRole::Position { host: at.clone() },
            Duration::ZERO,
        );
        assert_eq!(parse(&board.data())["reason"], "host-bad-reply");
        assert_eq!(parse(&board.meta())["reason"], "host-bad-reply");
    }

    /// A host that answers with no board of its own (not hosting, or a Nexus whose board
    /// is Field Day only) is reported as such, with its own reason, never shown as data.
    #[test]
    fn a_position_says_so_when_the_host_has_no_board() {
        let (host, sd) = serve(Arc::new(CachedBoard::new(|| None)));
        let at = host.to_string();
        let board = StationBoard::with_ttl(
            || None,
            move || BoardRole::Position { host: at.clone() },
            Duration::ZERO,
        );
        let v = parse(&board.data());
        assert_eq!(
            (
                v["reason"].as_str(),
                v["detail"].as_str(),
                v["host"].as_str()
            ),
            (
                Some("host-idle"),
                Some("host-only"),
                Some(host.to_string().as_str())
            )
        );
        sd.store(true, Ordering::Relaxed);
    }

    /// Two positions pointed at each other must not chain requests round a loop: a request
    /// from another station's server is answered from this station alone. Here a position
    /// is pointed at ITSELF, the tightest loop there is.
    #[test]
    fn a_request_from_another_station_is_never_passed_on() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let me = listener.local_addr().unwrap();
        let at = me.to_string();
        let source: Arc<dyn BoardSource> = Arc::new(StationBoard::with_ttl(
            || None,
            move || BoardRole::Position { host: at.clone() },
            Duration::ZERO,
        ));
        let shutdown = Arc::new(AtomicBool::new(false));
        let sd = Arc::clone(&shutdown);
        std::thread::spawn(move || serve_until(listener, source, sd));
        let hop = body_of(&talk(
            me,
            "GET /scoreboard/data.json?hop=1 HTTP/1.1\r\n\r\n",
        ));
        assert_eq!(hop["reason"], "not-host", "a hop is answered here: {hop}");
        let v = body_of(&talk(me, "GET /scoreboard/data.json HTTP/1.1\r\n\r\n"));
        assert_eq!(
            (v["reason"].as_str(), v["detail"].as_str()),
            (Some("host-idle"), Some("not-host")),
            "one hop, then the answer: {v}"
        );
        shutdown.store(true, Ordering::Relaxed);
    }

    /// A station with no club, or a contest club sync refuses, says so with its reason;
    /// the host role serves its own board.
    #[test]
    fn a_station_with_no_board_of_its_own_says_why() {
        let board = StationBoard::new(
            || None,
            || BoardRole::Idle {
                reason: "refused",
                detail: "its serial numbers must run in one sequence".into(),
                contest: "arrlss_cw".into(),
            },
        );
        let v = parse(&board.data());
        assert_eq!(
            (
                v["active"].as_bool(),
                v["reason"].as_str(),
                v["detail"].as_str(),
                v["contest"].as_str()
            ),
            (
                Some(false),
                Some("refused"),
                Some("its serial numbers must run in one sequence"),
                Some("arrlss_cw")
            )
        );
        assert_eq!(parse(&board.meta())["reason"], "refused");
        let (d, _) = fixture(FdEvent::ArrlFd);
        let host = StationBoard::new(move || Some(d.clone()), || BoardRole::Host);
        assert_eq!(parse(&host.data())["score"]["total"], 162, "the host's own");
    }

    #[test]
    fn the_hosts_board_is_the_join_addresss_host_on_the_board_port() {
        for (join, port, want) in [
            ("192.168.1.10:42073", 7373, Some("192.168.1.10:7373")),
            (" clubhost.local:42073 ", 7474, Some("clubhost.local:7474")),
            ("192.168.1.10", 7373, Some("192.168.1.10:7373")),
            ("[fe80::1]:42073", 7373, Some("[fe80::1]:7373")),
            ("  ", 7373, None),
        ] {
            assert_eq!(host_board_addr(join, port).as_deref(), want, "{join:?}");
        }
    }

    /// ⭐ **The page's party fixture is exactly what this server sends.** The jsdom suite
    /// renders `tests/fixtures/scoreboard-ilqp.json` (`ui/src/fdBoardPage.contest.test.ts`),
    /// so a field renamed or reshaped here goes red there, instead of the TV drawing a blank
    /// board on the night. (The rules file's own date stamp is left out: it moves with every
    /// rules release and nothing on the page reads it.)
    #[test]
    fn the_pages_party_fixture_is_what_this_server_sends() {
        let (d, now) = ilqp_board();
        let strip = |mut v: serde_json::Value| {
            v.as_object_mut().map(|o| o.remove("rules_generated"));
            v
        };
        let data = parse(&build_data_core(&d, now));
        let meta = strip(parse(&build_meta(&d, now)));
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/scoreboard-ilqp.json"))
                .expect("the fixture is JSON");
        assert_eq!(fixture["now"], now);
        assert_eq!(fixture["data"], data, "data.json");
        assert_eq!(strip(fixture["meta"].clone()), meta, "meta.json");
    }

    const ARRL_FD_CORE_GOLDEN: &str = r##"{"event":{"kind":"arrlfd","name":"ARRL Field Day","year":2026,"start_unix":1782583200,"end_unix":1782680400,"call":"W9ABC","class":"3A","section":"WI"},"score":{"model":"powered","qso_points":6,"bonus_points":150,"power_mult":2,"powered_points":12,"total":162},"qsos":{"count":4,"rate_hour":1,"rate_10min":1,"hourly":[2,2,0]},"ticker":[{"when_unix":1782590200,"call":"VE3AAA","class":"2A","section":"ONE","band":"20m","mode":"DIG","submode":"FT8","position":"CW tent","operator":"W9AAA"},{"when_unix":1782587200,"call":"K1ABC","class":"2A","section":"EMA","band":"20m","mode":"CW","submode":"","position":"Phone tent","operator":"W9BBB"},{"when_unix":1782586900,"call":"W5XYZ","class":"2A","section":"STX","band":"40m","mode":"PH","submode":"","position":"Phone tent","operator":"W9BBB"},{"when_unix":1782583400,"call":"K1ABC","class":"2A","section":"EMA","band":"20m","mode":"PH","submode":"","position":"Phone tent","operator":"W9BBB"},{"when_unix":1782583300,"call":"K1ABC","class":"2A","section":"EMA","band":"20m","mode":"CW","submode":"","position":"CW tent","operator":"W9AAA"}],"band_mode":[{"band":"40m","ph":1,"cw":0,"dig":0},{"band":"20m","ph":1,"cw":1,"dig":1}],"sections_worked":["EMA","ONE","STX"],"positions":[{"id":"aaaa1111","label":"CW tent","operator":"W9AAA","band":"20m","mode":"CW","stale":false,"qsos_raw":2,"qsos_unique":2,"points":4,"last_qso_unix":1782590200},{"id":"bbbb2222","label":"Phone tent","operator":"W9BBB","band":"40m","mode":"PH","stale":true,"qsos_raw":3,"qsos_unique":2,"points":2,"last_qso_unix":1782587200}],"claimed":["emergency-power","web-submission"]}"##;
    const ARRL_FD_SECTION_CODES_GOLDEN: &str = r##"DE EPA MDC NNY SNJ WNY WPA IL IN WI MN ND SD AR LA MS TN KY MI OH ENY NLI NNJ IA KS MO NE CT EMA ME NH RI VT WMA AK EWA ID MT OR WWA EB NV PAC SCV SF SJV SV NC SC VA WV CO NM UT WY AL GA NFL PR SFL VI WCF AZ LAX ORG SB SDG NTX OK STX WTX NL NB NS PE QC ONE ONN ONS GH MB SK AB BC TER"##;
    const ARRL_FD_META_GOLDEN: &str = r##"{"bonuses":[{"id":"emergency-power","label":"100% emergency power","points":100},{"id":"media-publicity","label":"Media publicity","points":100},{"id":"public-location","label":"Public location","points":100},{"id":"public-info-table","label":"Public information table","points":100},{"id":"nts-message","label":"Message to ARRL SM/SEC","points":100},{"id":"w1aw-bulletin","label":"W1AW bulletin copied","points":100},{"id":"natural-power","label":"Natural power QSOs","points":100},{"id":"site-visit-official","label":"Site visit: elected official","points":100},{"id":"site-visit-agency","label":"Site visit: agency representative","points":100},{"id":"gota","label":"GOTA station max","points":100},{"id":"gota-coach","label":"GOTA coach","points":100},{"id":"youth","label":"Youth participation","points":100},{"id":"message-handling","label":"Message handling","points":10},{"id":"web-submission","label":"Web submission","points":50},{"id":"safety-officer","label":"Safety officer","points":100},{"id":"social-media","label":"Social media","points":100},{"id":"educational","label":"Educational activity","points":100},{"id":"satellite","label":"Satellite QSO","points":100},{"id":"site-responsibilities","label":"Site responsibilities","points":50}],"event":{"call":"W9ABC","class":"3A","end_unix":1782680400,"kind":"arrlfd","name":"ARRL Field Day","section":"WI","start_unix":1782583200,"year":2026},"rules_year":2026,"scoring_model":"powered"}"##;
    const WFD_CORE_GOLDEN: &str = r##"qsos={"count":3,"hourly":[2,1,0],"rate_10min":0,"rate_hour":0}
band_mode=[{"band":"40m","cw":0,"dig":0,"ph":1},{"band":"20m","cw":1,"dig":0,"ph":1}]
sections_worked=["EMA","STX"]
positions=[{"band":"40m","id":"bbbb2222","label":"Phone tent","last_qso_unix":1769274400,"mode":"PH","operator":"W9BBB","points":2,"qsos_raw":3,"qsos_unique":2,"stale":true},{"band":"20m","id":"aaaa1111","label":"CW tent","last_qso_unix":1769277400,"mode":"CW","operator":"W9AAA","points":2,"qsos_raw":2,"qsos_unique":1,"stale":false}]
ticker=[{"band":"20m","call":"VE3AAA","class":"2A","mode":"DIG","operator":"W9AAA","position":"CW tent","section":"ONE","submode":"FT8","when_unix":1769277400},{"band":"20m","call":"K1ABC","class":"2A","mode":"CW","operator":"W9BBB","position":"Phone tent","section":"EMA","submode":"","when_unix":1769274400},{"band":"40m","call":"W5XYZ","class":"2A","mode":"PH","operator":"W9BBB","position":"Phone tent","section":"STX","submode":"","when_unix":1769274100},{"band":"20m","call":"K1ABC","class":"2A","mode":"PH","operator":"W9BBB","position":"Phone tent","section":"EMA","submode":"","when_unix":1769270600},{"band":"20m","call":"K1ABC","class":"2A","mode":"CW","operator":"W9AAA","position":"CW tent","section":"EMA","submode":"","when_unix":1769270500}]"##;
}
