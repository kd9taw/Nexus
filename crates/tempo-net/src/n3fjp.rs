//! N3FJP Field Day Contest Log — real-time QSO push over its TCP API.
//!
//! The club-network story: N3FJP runs the master Field Day log; Nexus is the
//! digital (or any) station and pushes each contact in as it's logged, exactly
//! like the classic WSJT-X→JTAlert→N3FJP bridge but native. Protocol per the
//! official API docs (n3fjp.com/help/api.html): XML-ish `<CMD>…</CMD>` lines,
//! **every command terminated `\r\n`** (a bare `\r\n` closes the connection),
//! N3FJP is the TCP server (default port 1100; enabled in N3FJP under
//! Settings ▸ Application Program Interface).
//!
//! Two push paths, by purpose:
//!  - **ADDDIRECT** ([`push_qso`]) — a direct DB insert (no UI-keystroke
//!    emulation, dupes excluded server-side) + CHECKLOG to refresh the screen.
//!    Fast and simple, but it **bypasses N3FJP's ENTER action** — the action
//!    that assigns a *contest* log's points/multipliers — so ADDDIRECT is the
//!    general/bulk path (a plain log or a backfill), NOT the scoring path.
//!  - **ENTER sequence** ([`push_qso_enter`]) — drives the entry form and fires
//!    ACTION ENTER, so N3FJP scores the contact. This is the **contest-correct
//!    Field Day path**, and it reads back the `<ENTERRESPONSE>` record count so
//!    a rejection surfaces instead of being silently lost.
//!
//! Plus two no-QSO helpers: [`report_band`] puts this position on the club's
//! port-1000 Network Status Display band board without CAT, and [`dupecheck`]
//! is a silent pre-log dupe hint against the combined club log. Connect-per-push
//! keeps the loop simple and robust across N3FJP restarts during a chaotic
//! Field Day.
//!
//! **Other contests' exchanges** ([`documented_exchange`]). N3FJP has one program per
//! contest, and the API page names the entry controls all of them share
//! ("The following text boxes exist is all our logging programs") and, under
//! "Contest Programs with Digital Mode", which exchange each program takes. The ENTER
//! sequence fills a contest's exchange only where that page says which boxes its
//! program uses: Field Day and Winter Field Day ("Category (use class, just like ARRL
//! Field Day) / Section"), CQ WPX, CQ WW RTTY and the VHF Contest Log. The page gives
//! the State QSO Parties as "Varies" and does not list the Sweepstakes or CQ WW CW/SSB
//! programs, so those contests push the call and nothing of their exchange, as before:
//! a value in a box the program does not read for it would be a wrong log, not a
//! missing one.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(4);

/// Minimal XML escaping for field values (calls/sections are alnum, but a
/// comment or park name must never break the stream).
fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Where `host:port` is: an IP literal as written, a name through the system resolver.
/// `None` when the name does not resolve.
fn resolve(host: &str, port: u16) -> Option<SocketAddr> {
    let addr = format!("{host}:{port}");
    addr.parse()
        .ok()
        .or_else(|| addr.to_socket_addrs().ok().and_then(|mut a| a.next()))
}

/// Connect to `addr`, giving up after `timeout`, with reads and writes bounded the same way.
fn open(addr: SocketAddr, timeout: Duration) -> std::io::Result<TcpStream> {
    let stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    Ok(stream)
}

fn connect(host: &str, port: u16) -> std::io::Result<TcpStream> {
    let addr = resolve(host, port).ok_or(std::io::Error::new(
        std::io::ErrorKind::InvalidInput,
        "unresolvable host",
    ))?;
    open(addr, TIMEOUT)
}

/// One Field Day contact for the push.
#[derive(Debug, Clone)]
pub struct N3fjpQso {
    pub call: String,
    pub class: String,
    pub section: String,
    /// Band in METERS ("20", not "14") — the N3FJP convention.
    pub band_meters: String,
    /// N3FJP mode string: "FT8" / "FT4" / "CW" / "SSB" (it buckets to
    /// CW/PH/DIG for contest scoring itself).
    pub mode: String,
    /// Dial/RF frequency in MHz, e.g. 14.074.
    pub freq_mhz: f64,
    /// QSO time, unix seconds (formatted YYYY/MM/DD + HH:MM UTC).
    pub when_unix: u64,
    pub operator: String,
    // ── General-logging extras (#106) ──────────────────────────────────────
    // A Field Day exchange carries none of these, and the FD push sets them all
    // `None` — which emits nothing, keeping the contest ADDDIRECT line
    // byte-identical. The general (ACLog) push was sending only the contest
    // fields, so an operator logging into ACLog lost every report/name/power.
    /// Signal report sent (ACLog `fldRstS`).
    pub rst_sent: Option<String>,
    /// Signal report received (ACLog `fldRstR`).
    pub rst_rcvd: Option<String>,
    /// The other operator's name (ACLog `fldNameR`).
    pub name: Option<String>,
    /// TX power in watts, pre-formatted (ACLog `fldPower`).
    pub power: Option<String>,
    // ── The rest of a contest's exchange (ENTER sequence only) ─────────────────────────
    // Filled by [`documented_exchange`] for a program whose entry controls N3FJP
    // documents, and empty for Field Day (its whole exchange is `class` + `section`)
    // and every program it does not, which emits nothing: those sequences stay the
    // ones that have always gone out.
    /// Entry controls and their values, in the order they are filled.
    pub exchange: Vec<(&'static str, String)>,
    /// The serial number this contact SENT, for a program that numbers its own
    /// contacts: set with SETSERIALNUMBER before ENTER, so N3FJP logs the number that
    /// went on the air rather than the next one in its own count.
    pub serial_sent: Option<u32>,
    /// The other station's park (#814), for the general (ACLog) push. `None` emits nothing.
    pub park: Option<N3fjpPark>,
}

/// The park a contact was made with. ACLog has no column named for it: N3FJP's own park setup
/// (the POTA and WWFF answers of its FAQ) puts ADIF `SIG_INFO` in **Other1**, `fldOther1` here,
/// and that is where its ADIF export takes `SIG_INFO` from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct N3fjpPark {
    /// The reference, as logged ("US-1234").
    pub number: String,
    /// Its name, where the park list knows it.
    pub name: Option<String>,
}

/// Which side of a contact an entry control's value comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    /// What the other station sent: the exchange this station received.
    Rcvd,
    /// What this station sent.
    Sent,
}

/// What N3FJP documents for one of its contest programs: the contests it logs (ADIF
/// `CONTEST_ID`), each entry control with the exchange slot that fills it (the slot
/// ids of the contest rules), and the sent slot SETSERIALNUMBER takes where the
/// program numbers its own contacts.
struct Program {
    contests: &'static [&'static str],
    controls: &'static [(&'static str, Side, &'static str)],
    serial: Option<&'static str>,
}

/// The programs whose exchange N3FJP's API page documents, other than Field Day's,
/// each with that page's own line for it ("Contest Programs with Digital Mode").
///
/// Every control is in the page's text box list. An RST contest fills BOTH reports:
/// the page says the contest programs fill them with defaults only "when RSTR receives
/// focus", which an ENTER sequence never gives it, "so they will not fill" unless the
/// application does.
const DOCUMENTED: &[Program] = &[
    // "CQ WPX:   RST / Serial Received"
    Program {
        contests: &["CQ-WPX-CW", "CQ-WPX-SSB"],
        controls: &[
            ("TXTENTRYRSTS", Side::Sent, "RST"),
            ("TXTENTRYRSTR", Side::Rcvd, "RST"),
            ("TXTENTRYSERIALNOR", Side::Rcvd, "NR"),
        ],
        serial: Some("NR"),
    },
    // "CQ WW RTTY:  RST / CQ Zone (our software fills from call) / State (or Province)".
    // The zone the station SENT goes in after the call, replacing the one N3FJP fills
    // from it: a station sends its own zone, which its prefix need not give.
    Program {
        contests: &["CQ-WW-RTTY"],
        controls: &[
            ("TXTENTRYRSTS", Side::Sent, "RST"),
            ("TXTENTRYRSTR", Side::Rcvd, "RST"),
            ("TXTENTRYCQZONE", Side::Rcvd, "ZN"),
            ("TXTENTRYSTATE", Side::Rcvd, "QTH"),
        ],
        serial: None,
    },
    // "VHF:  Grid / RST (optional)": the VHF Contest Log, which logs the ARRL January,
    // June and September VHF contests. Their exchange is the grid alone.
    Program {
        contests: &["ARRL-VHF-JAN", "ARRL-VHF-JUN", "ARRL-VHF-SEP"],
        controls: &[("TXTENTRYGRID", Side::Rcvd, "GRID")],
        serial: None,
    },
];

/// The exchange N3FJP's own program for `contest` (an ADIF `CONTEST_ID`) takes on its
/// entry form, filled from one contact: `value(side, slot)` is that contact's value for
/// the slot the contest rules name (`RST`, `NR`, `ZN`, `QTH`, `GRID`) on that side.
/// Returns the controls to fill, in order, and the serial for SETSERIALNUMBER.
///
/// A slot with no value is left out rather than sent empty, because an UPDATE with no
/// value CLEARS the box, and N3FJP fills some itself (the CQ zone, from the call).
/// A contest whose program's boxes the API page does not give gets nothing.
pub fn documented_exchange(
    contest: &str,
    value: impl Fn(Side, &str) -> String,
) -> (Vec<(&'static str, String)>, Option<u32>) {
    let Some(program) = DOCUMENTED.iter().find(|p| p.contests.contains(&contest)) else {
        return (Vec::new(), None);
    };
    let controls = program
        .controls
        .iter()
        .map(|&(control, side, slot)| (control, value(side, slot)))
        .filter(|(_, v)| !v.trim().is_empty())
        .collect();
    let serial = program
        .serial
        .and_then(|slot| value(Side::Sent, slot).trim().parse::<u32>().ok())
        .filter(|&n| n > 0);
    (controls, serial)
}

/// Unix secs → ("YYYY/MM/DD", "HH:MM") UTC (same civil math as the Cabrillo
/// exporter — two tiny fields don't justify a date crate).
fn n3fjp_datetime(unix: u64) -> (String, String) {
    let secs_of_day = unix % 86_400;
    let days = (unix / 86_400) as i64;
    let (h, m) = (
        (secs_of_day / 3600) as u32,
        ((secs_of_day % 3600) / 60) as u32,
    );
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = if mo <= 2 { y + 1 } else { y };
    (format!("{y:04}/{mo:02}/{d:02}"), format!("{h:02}:{m:02}"))
}

/// Build the ADDDIRECT command line for one QSO (without the trailing CRLF).
pub fn build_adddirect(q: &N3fjpQso) -> String {
    let (date, time) = n3fjp_datetime(q.when_unix);
    // EXCLUDEDUPES is a documented ADDDIRECT field; STAYOPEN is a separate
    // top-level command and we connect-per-push anyway — never send it here.
    let mut s = String::from("<CMD><ADDDIRECT><EXCLUDEDUPES>TRUE</EXCLUDEDUPES>");
    s.push_str(&format!("<fldCall>{}</fldCall>", esc(&q.call)));
    s.push_str(&format!("<fldDateStr>{date}</fldDateStr>"));
    s.push_str(&format!("<fldTimeOnStr>{time}</fldTimeOnStr>"));
    s.push_str(&format!("<fldBand>{}</fldBand>", esc(&q.band_meters)));
    s.push_str(&format!("<fldMode>{}</fldMode>", esc(&q.mode)));
    s.push_str(&format!("<fldFrequency>{:.4}</fldFrequency>", q.freq_mhz));
    s.push_str(&format!("<fldClass>{}</fldClass>", esc(&q.class)));
    s.push_str(&format!("<fldSection>{}</fldSection>", esc(&q.section)));
    // General-logging extras (#106): emitted only when present, so a Field Day
    // push (all `None`) produces the exact line it always has. Field names are
    // ACLog's DB columns (the ADDDIRECT `fld*` convention, per the N3FJP API).
    if let Some(v) = q.rst_sent.as_deref().filter(|v| !v.trim().is_empty()) {
        s.push_str(&format!("<fldRstS>{}</fldRstS>", esc(v)));
    }
    if let Some(v) = q.rst_rcvd.as_deref().filter(|v| !v.trim().is_empty()) {
        s.push_str(&format!("<fldRstR>{}</fldRstR>", esc(v)));
    }
    if let Some(v) = q.name.as_deref().filter(|v| !v.trim().is_empty()) {
        s.push_str(&format!("<fldNameR>{}</fldNameR>", esc(v)));
    }
    if let Some(v) = q.power.as_deref().filter(|v| !v.trim().is_empty()) {
        s.push_str(&format!("<fldPower>{}</fldPower>", esc(v)));
    }
    if !q.operator.is_empty() {
        s.push_str(&format!("<fldOperator>{}</fldOperator>", esc(&q.operator)));
    }
    let mut comments = "via Nexus".to_string();
    if let Some(park) = &q.park {
        s.push_str(&format!("<fldOther1>{}</fldOther1>", esc(&park.number)));
        if let Some(name) = &park.name {
            comments = format!("{}, {comments}", esc(name));
        }
    }
    s.push_str(&format!("<fldComments>{comments}</fldComments></CMD>"));
    s
}

/// Push one QSO into N3FJP (connect → ADDDIRECT → CHECKLOG → close).
pub fn push_qso(host: &str, port: u16, q: &N3fjpQso) -> Result<(), String> {
    let mut stream = connect(host, port).map_err(|e| format!("N3FJP connect: {e}"))?;
    let line = build_adddirect(q);
    stream
        .write_all(format!("{line}\r\n<CMD><CHECKLOG></CMD>\r\n").as_bytes())
        .map_err(|e| format!("N3FJP send: {e}"))?;
    Ok(())
}

/// Build the full ENTER-sequence command block for one QSO — the
/// contest-correct path (N3FJP scores a contest log on ENTER; ADDDIRECT
/// bypasses it). Each command is CRLF-terminated; the block is ready to write
/// as-is. Order per the N3FJP API docs: freeze rig polls, set band+mode, fill
/// the entry form, fire ENTER, release rig polls.
pub fn build_enter_sequence(q: &N3fjpQso) -> String {
    let mut s = String::new();
    // Freeze N3FJP's own rig polling so a poll landing mid-sequence can't stomp
    // the band/mode/freq we're about to set on the entry form.
    s.push_str("<CMD><IGNORERIGPOLLS><VALUE>TRUE</VALUE></CMD>\r\n");
    // Band + mode without CAT (band in METERS — the N3FJP convention).
    s.push_str(&format!(
        "<CMD><CHANGEBM><BAND>{}</BAND><MODE>{}</MODE></CMD>\r\n",
        esc(&q.band_meters),
        esc(&q.mode)
    ));
    // Fill the FD-log entry controls. UPDATE targets FORM controls (txtEntry*),
    // NOT the ADDDIRECT DB field names (fld*).
    s.push_str(&format!(
        "<CMD><UPDATE><CONTROL>TXTENTRYFREQUENCY</CONTROL><VALUE>{:.4}</VALUE></CMD>\r\n",
        q.freq_mhz
    ));
    s.push_str(&format!(
        "<CMD><UPDATE><CONTROL>TXTENTRYCALL</CONTROL><VALUE>{}</VALUE></CMD>\r\n",
        esc(&q.call)
    ));
    s.push_str(&format!(
        "<CMD><UPDATE><CONTROL>TXTENTRYCLASS</CONTROL><VALUE>{}</VALUE></CMD>\r\n",
        esc(&q.class)
    ));
    s.push_str(&format!(
        "<CMD><UPDATE><CONTROL>TXTENTRYSECTION</CONTROL><VALUE>{}</VALUE></CMD>\r\n",
        esc(&q.section)
    ));
    // The rest of another contest's exchange, in the boxes N3FJP documents for its
    // program. None for Field Day, so its sequence is the one it always was.
    for (control, value) in &q.exchange {
        s.push_str(&format!(
            "<CMD><UPDATE><CONTROL>{control}</CONTROL><VALUE>{}</VALUE></CMD>\r\n",
            esc(value)
        ));
    }
    // Operator initials/call (Field Day rotates ops, so this differs from the
    // station call). `txtEntryOperator` per the N3FJP API docs; only when set,
    // mirroring the ADDDIRECT `fldOperator` field.
    if !q.operator.is_empty() {
        s.push_str(&format!(
            "<CMD><UPDATE><CONTROL>TXTENTRYOPERATOR</CONTROL><VALUE>{}</VALUE></CMD>\r\n",
            esc(&q.operator)
        ));
    }
    // A program that numbers its contacts logs the one it holds as next; tell it the
    // number this contact was sent, so the two logs agree on it.
    if let Some(n) = q.serial_sent {
        s.push_str(&format!(
            "<CMD><SETSERIALNUMBER><VALUE>{n}</VALUE></CMD>\r\n"
        ));
    }
    // Fire the log action — this is what SCORES the contact (ADDDIRECT doesn't),
    // and the one command that answers (`<ENTERRESPONSE>` = records added).
    s.push_str("<CMD><ACTION><VALUE>ENTER</VALUE></CMD>\r\n");
    // Release rig polling.
    s.push_str("<CMD><IGNORERIGPOLLS><VALUE>FALSE</VALUE></CMD>\r\n");
    s
}

/// Extract the ENTER record count from N3FJP's reply
/// (`<CMD><ENTERRESPONSE><VALUE>N</VALUE></CMD>`; N = records added — 1 on
/// success, 0 when the QSO wasn't added). Tolerant of a bare `<VALUE>` reply.
fn parse_enter_response(resp: &str) -> Option<u32> {
    resp.split("<ENTERRESPONSE>")
        .nth(1)
        .or(Some(resp))
        .and_then(|r| r.split("<VALUE>").nth(1))
        .and_then(|r| r.split("</VALUE>").next())
        .and_then(|v| v.trim().parse::<u32>().ok())
}

/// Push one QSO via the ENTER sequence (connect → sequence → read
/// `<ENTERRESPONSE>` → close) — the contest-correct path that actually scores
/// the contact. Returns a short status on success; an `Err` when N3FJP added 0
/// records (dupe/rejected) or the reply is missing/unparseable, so the caller
/// can surface a scoring failure instead of losing it.
pub fn push_qso_enter(host: &str, port: u16, q: &N3fjpQso) -> Result<String, String> {
    let mut stream = connect(host, port).map_err(|e| format!("N3FJP connect: {e}"))?;
    stream
        .write_all(build_enter_sequence(q).as_bytes())
        .map_err(|e| format!("N3FJP send: {e}"))?;
    // ACTION ENTER is the one command that answers — mirror test_connection's read.
    let mut buf = [0u8; 1024];
    let n = stream
        .read(&mut buf)
        .map_err(|e| format!("N3FJP no ENTER response: {e}"))?;
    let resp = String::from_utf8_lossy(&buf[..n]);
    match parse_enter_response(&resp) {
        Some(0) => Err("N3FJP ENTER added 0 records (dupe or rejected)".to_string()),
        Some(added) => Ok(format!("N3FJP logged {added} record(s)")),
        None => Err(format!("N3FJP ENTER: unparseable reply: {}", resp.trim())),
    }
}

/// Build the no-CAT band-report command: `CHANGEBM` when N3FJP's rig interface
/// is OFF (set the entry band+mode directly), else `SENDRIGPOLL` (simulate a
/// rig reply, so N3FJP's own poll loop doesn't immediately overwrite a
/// CHANGEBM). Without the trailing CRLF.
fn build_band_report(band_meters: &str, mode: &str, freq_mhz: f64, rig_iface_on: bool) -> String {
    if rig_iface_on {
        format!(
            "<CMD><SENDRIGPOLL><FREQ>{freq_mhz:.4}</FREQ><MODE>{}</MODE></CMD>",
            esc(mode)
        )
    } else {
        format!(
            "<CMD><CHANGEBM><BAND>{}</BAND><MODE>{}</MODE></CMD>",
            esc(band_meters),
            esc(mode)
        )
    }
}

/// Report THIS position's band/mode to N3FJP *without CAT*, so the club's
/// Network Status Display band board shows where this operator is even though
/// N3FJP isn't polling the rig. Fire-and-forget (no reply to read). `band_meters`
/// is in METERS ("20"); `rig_iface_on` selects the verb (see [`build_band_report`]).
pub fn report_band(
    host: &str,
    port: u16,
    band_meters: &str,
    mode: &str,
    freq_mhz: f64,
    rig_iface_on: bool,
) -> Result<(), String> {
    let mut stream = connect(host, port).map_err(|e| format!("N3FJP connect: {e}"))?;
    let line = build_band_report(band_meters, mode, freq_mhz, rig_iface_on);
    stream
        .write_all(format!("{line}\r\n").as_bytes())
        .map_err(|e| format!("N3FJP band report: {e}"))?;
    Ok(())
}

/// Build the DUPECHECK command (silent pre-log dupe hint vs the combined club
/// log). Without the trailing CRLF.
fn build_dupecheck(call: &str, band_meters: &str, mode: &str) -> String {
    format!(
        "<CMD><DUPECHECK><CALL>{}</CALL><BAND>{}</BAND><MODE>{}</MODE></CMD>",
        esc(call),
        esc(band_meters),
        esc(mode)
    )
}

/// A DUPECHECK reply signals a worked-before contact. The exact reply tag is
/// version-dependent (a live dry-run should confirm it), so accept the truthy
/// tokens conservatively — a parse miss defaults to "not a dupe" so it never
/// blocks a real QSO.
fn parse_dupe_response(resp: &str) -> bool {
    let up = resp.to_ascii_uppercase();
    up.contains("<VALUE>TRUE") || up.contains("<VALUE>1<") || up.contains("<DUPE>TRUE")
}

/// Silent pre-log dupe hint: ask N3FJP whether `call` was already worked on this
/// band+mode in the *combined* club log. Warning-only — the combined-log check
/// has a race window (~1s TCP), so a `false` is never a guarantee. Returns
/// `true` = already worked.
pub fn dupecheck(
    host: &str,
    port: u16,
    call: &str,
    band_meters: &str,
    mode: &str,
) -> Result<bool, String> {
    let mut stream = connect(host, port).map_err(|e| format!("N3FJP connect: {e}"))?;
    stream
        .write_all(format!("{}\r\n", build_dupecheck(call, band_meters, mode)).as_bytes())
        .map_err(|e| format!("N3FJP dupecheck send: {e}"))?;
    let mut buf = [0u8; 1024];
    let n = stream
        .read(&mut buf)
        .map_err(|e| format!("N3FJP dupecheck no response: {e}"))?;
    Ok(parse_dupe_response(&String::from_utf8_lossy(&buf[..n])))
}

/// Why the Test could not open a connection, as far as the operator can act on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectFailure {
    /// The computer answered and turned the connection away: nothing listens on that port,
    /// which is N3FJP's TCP API switched off or the wrong port.
    Refused,
    /// Nothing answered in time, or there is no route to it: the wrong IP, a different
    /// network, or a firewall on the master PC dropping the connection.
    Unreachable,
    /// The host name could not be looked up.
    HostNotFound,
    /// Anything else; the system's own message is all there is to say.
    Other,
}

impl ConnectFailure {
    fn of(e: &std::io::Error) -> Self {
        use std::io::ErrorKind;
        match e.kind() {
            ErrorKind::ConnectionRefused => Self::Refused,
            ErrorKind::TimedOut | ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable => {
                Self::Unreachable
            }
            _ => Self::Other,
        }
    }
}

/// A failed [`test_connection`]. Its `Display` is the English line for the connection log;
/// the [`ConnectFailure`] is what lets a caller say what to do about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TestError {
    /// No connection was made. `detail` is the system's own message.
    Connect {
        failure: ConnectFailure,
        detail: String,
    },
    /// Connected, but the handshake failed; the sentence says how.
    Handshake(String),
}

impl std::fmt::Display for TestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Connect { detail, .. } => write!(f, "connect failed: {detail}"),
            Self::Handshake(s) => f.write_str(s),
        }
    }
}

/// Test the connection: handshake `<CMD><PROGRAM></CMD>` and report what's on
/// the other end ("N3FJP's Field Day Contest Log v6.6").
pub fn test_connection(host: &str, port: u16) -> Result<String, TestError> {
    test_connection_within(host, port, TIMEOUT)
}

fn test_connection_within(host: &str, port: u16, timeout: Duration) -> Result<String, TestError> {
    let addr = resolve(host, port).ok_or(TestError::Connect {
        failure: ConnectFailure::HostNotFound,
        detail: "unresolvable host".into(),
    })?;
    let mut stream = open(addr, timeout).map_err(|e| TestError::Connect {
        failure: ConnectFailure::of(&e),
        detail: e.to_string(),
    })?;
    stream
        .write_all(b"<CMD><PROGRAM></CMD>\r\n")
        .map_err(|e| TestError::Handshake(format!("send failed: {e}")))?;
    let mut buf = [0u8; 1024];
    let n = stream.read(&mut buf).map_err(|e| {
        TestError::Handshake(format!(
            "no response: {e} (is the TCP API enabled in N3FJP ▸ Settings ▸ API?)"
        ))
    })?;
    let resp = String::from_utf8_lossy(&buf[..n]);
    let pgm = resp
        .split("<PGM>")
        .nth(1)
        .and_then(|r| r.split("</PGM>").next())
        .unwrap_or("unknown program");
    let ver = resp
        .split("<VER>")
        .nth(1)
        .and_then(|r| r.split("</VER>").next())
        .unwrap_or("?");
    Ok(format!("{pgm} v{ver}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adddirect_line_matches_the_documented_grammar() {
        let q = N3fjpQso {
            call: "W1AW".into(),
            class: "2A".into(),
            section: "CT".into(),
            band_meters: "20".into(),
            mode: "FT8".into(),
            freq_mhz: 14.074,
            when_unix: 1_782_583_500, // 2026-06-27 18:05 UTC (FD Saturday)
            operator: "KD9TAW".into(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            power: None,
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        };
        let line = build_adddirect(&q);
        assert!(line.starts_with("<CMD><ADDDIRECT><EXCLUDEDUPES>TRUE</EXCLUDEDUPES>"));
        assert!(line.contains("<fldCall>W1AW</fldCall>"));
        assert!(line.contains("<fldDateStr>2026/06/27</fldDateStr>"));
        assert!(line.contains("<fldTimeOnStr>18:05</fldTimeOnStr>"));
        assert!(line.contains("<fldBand>20</fldBand>"), "band in METERS");
        assert!(line.contains("<fldMode>FT8</fldMode>"));
        assert!(line.contains("<fldFrequency>14.0740</fldFrequency>"));
        assert!(line.contains("<fldClass>2A</fldClass>"));
        assert!(line.contains("<fldSection>CT</fldSection>"));
        assert!(line.ends_with("</CMD>"));
        assert!(!line.contains('\n'), "single line; CRLF added at send");
    }

    /// #106 — the general (ACLog) push was sending only the contest fields, so every
    /// report, name and power logged in Nexus vanished on the ACLog side.
    #[test]
    fn adddirect_carries_the_general_fields_when_present() {
        let q = N3fjpQso {
            call: "W9XYZ".into(),
            class: String::new(),
            section: String::new(),
            band_meters: "20".into(),
            mode: "SSB".into(),
            freq_mhz: 14.250,
            when_unix: 1_782_583_500,
            operator: "KD9TAW".into(),
            rst_sent: Some("59".into()),
            rst_rcvd: Some("57".into()),
            name: Some("Scott".into()),
            power: Some("100".into()),
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        };
        let line = build_adddirect(&q);
        assert!(line.contains("<fldRstS>59</fldRstS>"));
        assert!(line.contains("<fldRstR>57</fldRstR>"));
        assert!(line.contains("<fldNameR>Scott</fldNameR>"));
        assert!(line.contains("<fldPower>100</fldPower>"));
    }

    /// #814: the park number goes where N3FJP's own park setup keeps SIG_INFO, its name in front
    /// of the comment. A park the list cannot name leaves the comment as it was.
    #[test]
    fn a_park_goes_to_other1_and_its_name_to_the_comments() {
        let mut q = fd_qso();
        q.park = Some(N3fjpPark {
            number: "US-4567".into(),
            name: Some("Salt & Pepper State Park".into()),
        });
        let line = build_adddirect(&q);
        assert!(line.contains("<fldOther1>US-4567</fldOther1>"), "{line}");
        assert!(
            line.contains("<fldComments>Salt &amp; Pepper State Park, via Nexus</fldComments>"),
            "{line}"
        );
        q.park.as_mut().unwrap().name = None;
        let line = build_adddirect(&q);
        assert!(line.contains("<fldOther1>US-4567</fldOther1>"), "{line}");
        assert!(
            line.contains("<fldComments>via Nexus</fldComments>"),
            "{line}"
        );
        q.park = None;
        assert!(!build_adddirect(&q).contains("fldOther1"));
    }

    /// #106, the other direction: absent fields emit NOTHING — no empty tags — and
    /// the Field Day line (which never carries them) is byte-identical to before.
    #[test]
    fn adddirect_omits_absent_general_fields_and_fd_line_is_unchanged() {
        let fd = N3fjpQso {
            call: "W1AW".into(),
            class: "2A".into(),
            section: "CT".into(),
            band_meters: "20".into(),
            mode: "FT8".into(),
            freq_mhz: 14.074,
            when_unix: 1_782_583_500,
            operator: "KD9TAW".into(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            power: None,
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        };
        let line = build_adddirect(&fd);
        for tag in ["fldRstS", "fldRstR", "fldNameR", "fldPower"] {
            assert!(!line.contains(tag), "{tag} must not appear when None");
        }
        // The exact pre-#106 Field Day line, spelled out — the byte-identical claim.
        assert_eq!(
            line,
            "<CMD><ADDDIRECT><EXCLUDEDUPES>TRUE</EXCLUDEDUPES>\
             <fldCall>W1AW</fldCall><fldDateStr>2026/06/27</fldDateStr>\
             <fldTimeOnStr>18:05</fldTimeOnStr><fldBand>20</fldBand>\
             <fldMode>FT8</fldMode><fldFrequency>14.0740</fldFrequency>\
             <fldClass>2A</fldClass><fldSection>CT</fldSection>\
             <fldOperator>KD9TAW</fldOperator>\
             <fldComments>via Nexus</fldComments></CMD>"
        );
        // An empty-string report is "absent", not an empty tag.
        let line = build_adddirect(&N3fjpQso {
            rst_sent: Some("  ".into()),
            ..fd
        });
        assert!(!line.contains("fldRstS"), "whitespace-only is absent");
    }

    #[test]
    fn values_are_xml_escaped() {
        let q = N3fjpQso {
            call: "A&B<C>".into(),
            class: "1D".into(),
            section: "WI".into(),
            band_meters: "40".into(),
            mode: "CW".into(),
            freq_mhz: 7.0,
            when_unix: 0,
            operator: String::new(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            power: None,
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        };
        let line = build_adddirect(&q);
        assert!(line.contains("<fldCall>A&amp;B&lt;C&gt;</fldCall>"));
    }

    #[test]
    fn enter_sequence_has_the_scoring_grammar() {
        let q = N3fjpQso {
            call: "W1AW".into(),
            class: "2A".into(),
            section: "CT".into(),
            band_meters: "20".into(),
            mode: "FT8".into(),
            freq_mhz: 14.074,
            when_unix: 1_782_583_500,
            operator: "KD9TAW".into(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            power: None,
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        };
        let block = build_enter_sequence(&q);
        // Rig polls frozen for the whole sequence, then released.
        assert!(block.contains("<CMD><IGNORERIGPOLLS><VALUE>TRUE</VALUE></CMD>"));
        assert!(block.contains("<CMD><IGNORERIGPOLLS><VALUE>FALSE</VALUE></CMD>"));
        // Band + mode set without CAT.
        assert!(block.contains("<CMD><CHANGEBM><BAND>20</BAND><MODE>FT8</MODE></CMD>"));
        // Entry-form controls carry the exchange (FORM controls, not fld* DB names).
        assert!(block.contains("<CONTROL>TXTENTRYFREQUENCY</CONTROL><VALUE>14.0740</VALUE>"));
        assert!(block.contains("<CONTROL>TXTENTRYCALL</CONTROL><VALUE>W1AW</VALUE>"));
        assert!(block.contains("<CONTROL>TXTENTRYCLASS</CONTROL><VALUE>2A</VALUE>"));
        assert!(block.contains("<CONTROL>TXTENTRYSECTION</CONTROL><VALUE>CT</VALUE>"));
        // Operator initials/call ride the FD Operator control (rotating ops).
        assert!(block.contains("<CONTROL>TXTENTRYOPERATOR</CONTROL><VALUE>KD9TAW</VALUE>"));
        // The ENTER action is what SCORES the contact.
        assert!(block.contains("<CMD><ACTION><VALUE>ENTER</VALUE></CMD>"));
        // Ordering: freeze → fill the form → ENTER → release.
        let freeze_at = block.find("<VALUE>TRUE").unwrap();
        let call_at = block.find("TXTENTRYCALL").unwrap();
        let enter_at = block.find("<ACTION>").unwrap();
        let release_at = block.find("<VALUE>FALSE").unwrap();
        assert!(
            freeze_at < call_at,
            "freeze rig polls before filling the form"
        );
        assert!(call_at < enter_at, "fill the form before ENTER");
        assert!(enter_at < release_at, "release rig polls after ENTER");
        assert!(block.ends_with("\r\n"), "every command CRLF-terminated");
    }

    #[test]
    fn enter_sequence_omits_operator_when_unset() {
        let q = N3fjpQso {
            call: "W1AW".into(),
            class: "2A".into(),
            section: "CT".into(),
            band_meters: "20".into(),
            mode: "FT8".into(),
            freq_mhz: 14.074,
            when_unix: 1_782_583_500,
            operator: String::new(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            power: None,
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        };
        let block = build_enter_sequence(&q);
        assert!(
            !block.contains("TXTENTRYOPERATOR"),
            "no empty operator control"
        );
    }

    #[test]
    fn enter_response_parses_the_record_count() {
        assert_eq!(
            parse_enter_response("<CMD><ENTERRESPONSE><VALUE>1</VALUE></CMD>"),
            Some(1)
        );
        // 0 records added = dupe/rejection → the caller reports a scoring failure.
        assert_eq!(
            parse_enter_response("<CMD><ENTERRESPONSE><VALUE>0</VALUE></CMD>"),
            Some(0)
        );
        // Tolerates a bare VALUE reply.
        assert_eq!(parse_enter_response("<VALUE>2</VALUE>"), Some(2));
        // Missing/garbage → None (surfaced as an error, never a false success).
        assert_eq!(parse_enter_response("<CMD><PONG></CMD>"), None);
    }

    #[test]
    fn band_report_picks_changebm_or_sendrigpoll() {
        // Rig interface OFF → CHANGEBM sets the entry band+mode directly.
        let off = build_band_report("40", "CW", 7.030, false);
        assert!(off.contains("<CMD><CHANGEBM><BAND>40</BAND><MODE>CW</MODE></CMD>"));
        assert!(!off.contains("SENDRIGPOLL"));
        // Rig interface ON → SENDRIGPOLL simulates a rig reply (a CHANGEBM would
        // be overwritten by N3FJP's own poll).
        let on = build_band_report("20", "DIG", 14.071, true);
        assert!(on.contains("<CMD><SENDRIGPOLL><FREQ>14.0710</FREQ><MODE>DIG</MODE></CMD>"));
        assert!(!on.contains("CHANGEBM"));
    }

    #[test]
    fn dupecheck_grammar_and_parse() {
        assert_eq!(
            build_dupecheck("W1AW", "10", "CW"),
            "<CMD><DUPECHECK><CALL>W1AW</CALL><BAND>10</BAND><MODE>CW</MODE></CMD>"
        );
        assert!(parse_dupe_response(
            "<CMD><DUPERESPONSE><VALUE>TRUE</VALUE></CMD>"
        ));
        assert!(!parse_dupe_response(
            "<CMD><DUPERESPONSE><VALUE>FALSE</VALUE></CMD>"
        ));
    }

    /// One Field Day contact, the one these tests start from.
    fn fd_qso() -> N3fjpQso {
        N3fjpQso {
            call: "W1AW".into(),
            class: "2A".into(),
            section: "CT".into(),
            band_meters: "20".into(),
            mode: "FT8".into(),
            freq_mhz: 14.074,
            when_unix: 1_782_583_500,
            operator: "W9ABC".into(),
            rst_sent: None,
            rst_rcvd: None,
            name: None,
            power: None,
            exchange: Vec::new(),
            serial_sent: None,
            park: None,
        }
    }

    /// ⭐ Field Day's ENTER sequence, byte for byte as it went out before other contests'
    /// exchanges were added to it.
    #[test]
    fn the_field_day_enter_sequence_is_unchanged() {
        assert_eq!(
            build_enter_sequence(&fd_qso()),
            "<CMD><IGNORERIGPOLLS><VALUE>TRUE</VALUE></CMD>\r\n\
             <CMD><CHANGEBM><BAND>20</BAND><MODE>FT8</MODE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYFREQUENCY</CONTROL><VALUE>14.0740</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYCALL</CONTROL><VALUE>W1AW</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYCLASS</CONTROL><VALUE>2A</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYSECTION</CONTROL><VALUE>CT</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYOPERATOR</CONTROL><VALUE>W9ABC</VALUE></CMD>\r\n\
             <CMD><ACTION><VALUE>ENTER</VALUE></CMD>\r\n\
             <CMD><IGNORERIGPOLLS><VALUE>FALSE</VALUE></CMD>\r\n"
        );
    }

    /// A contact's slot values as `documented_exchange` asks for them. The two sides
    /// carry different reports, so a box filled from the wrong side cannot pass.
    fn slots(side: Side, slot: &str) -> String {
        match (side, slot) {
            (Side::Sent, "RST") => "599",
            (Side::Sent, "NR") => "007",
            (Side::Rcvd, "RST") => "579",
            (Side::Rcvd, "NR") => "15",
            (Side::Rcvd, "ZN") => "5",
            (Side::Rcvd, "QTH") => "MA",
            (Side::Rcvd, "GRID") => "FN42",
            _ => "",
        }
        .to_string()
    }

    #[test]
    fn each_documented_program_gets_its_own_boxes_from_the_right_side() {
        let wpx = (
            vec![
                ("TXTENTRYRSTS", "599".to_string()),
                ("TXTENTRYRSTR", "579".to_string()),
                ("TXTENTRYSERIALNOR", "15".to_string()),
            ],
            Some(7),
        );
        assert_eq!(documented_exchange("CQ-WPX-CW", slots), wpx);
        assert_eq!(documented_exchange("CQ-WPX-SSB", slots), wpx);
        assert_eq!(
            documented_exchange("CQ-WW-RTTY", slots),
            (
                vec![
                    ("TXTENTRYRSTS", "599".to_string()),
                    ("TXTENTRYRSTR", "579".to_string()),
                    ("TXTENTRYCQZONE", "5".to_string()),
                    ("TXTENTRYSTATE", "MA".to_string()),
                ],
                None,
            )
        );
        for vhf in ["ARRL-VHF-JAN", "ARRL-VHF-JUN", "ARRL-VHF-SEP"] {
            assert_eq!(
                documented_exchange(vhf, slots),
                (vec![("TXTENTRYGRID", "FN42".to_string())], None),
                "{vhf}"
            );
        }
    }

    /// ⭐ A contest whose program's boxes N3FJP's API page does not give gets nothing,
    /// so its push stays the one it was: the State QSO Parties ("Varies"), Sweepstakes and
    /// CQ WW CW/SSB (not listed), and Field Day and Winter Field Day, whose whole exchange
    /// is the class and section the sequence already carries.
    #[test]
    fn an_undocumented_program_gets_nothing() {
        for contest in [
            "ARRL-FIELD-DAY",
            "WFD",
            "IL QSO Party",
            "NY-QSO-PARTY",
            "OH-QSO-PARTY",
            "TN-QSO-PARTY",
            "TX-QSO-PARTY",
            "CA-QSO-PARTY",
            "ARRL-SS-CW",
            "ARRL-SS-SSB",
            "CQ-WW-CW",
            "CQ-WW-SSB",
            "DX",
            "",
        ] {
            assert_eq!(
                documented_exchange(contest, slots),
                (Vec::new(), None),
                "{contest:?}"
            );
        }
    }

    /// A slot with no value is left out (an UPDATE with no value would CLEAR the box,
    /// and N3FJP fills the zone itself); a serial that is not a number is not sent.
    #[test]
    fn an_empty_slot_is_left_out_and_a_bad_serial_is_not_sent() {
        let dx = |side: Side, slot: &str| match (side, slot) {
            (Side::Rcvd, "QTH") => " ".to_string(),
            _ => slots(side, slot),
        };
        let (controls, _) = documented_exchange("CQ-WW-RTTY", dx);
        assert_eq!(
            controls.iter().map(|(c, _)| *c).collect::<Vec<_>>(),
            ["TXTENTRYRSTS", "TXTENTRYRSTR", "TXTENTRYCQZONE"],
            "a DX station sends no state, and the box is not cleared"
        );
        for (nr, want) in [("007", Some(7)), ("", None), ("0", None), ("12A", None)] {
            let serial = |side: Side, slot: &str| match (side, slot) {
                (Side::Sent, "NR") => nr.to_string(),
                _ => slots(side, slot),
            };
            assert_eq!(documented_exchange("CQ-WPX-CW", serial).1, want, "{nr:?}");
        }
    }

    /// Where the new lines go: the exchange after Field Day's two boxes and before the
    /// operator, SETSERIALNUMBER right before ENTER, and every value escaped.
    #[test]
    fn the_exchange_and_the_serial_ride_the_enter_sequence() {
        let q = N3fjpQso {
            call: "K1ABC".into(),
            class: String::new(),
            section: String::new(),
            mode: "CW".into(),
            exchange: vec![
                ("TXTENTRYRSTR", "579".into()),
                ("TXTENTRYSTATE", "A&B".into()),
            ],
            serial_sent: Some(7),
            park: None,
            ..fd_qso()
        };
        assert_eq!(
            build_enter_sequence(&q),
            "<CMD><IGNORERIGPOLLS><VALUE>TRUE</VALUE></CMD>\r\n\
             <CMD><CHANGEBM><BAND>20</BAND><MODE>CW</MODE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYFREQUENCY</CONTROL><VALUE>14.0740</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYCALL</CONTROL><VALUE>K1ABC</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYCLASS</CONTROL><VALUE></VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYSECTION</CONTROL><VALUE></VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYRSTR</CONTROL><VALUE>579</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYSTATE</CONTROL><VALUE>A&amp;B</VALUE></CMD>\r\n\
             <CMD><UPDATE><CONTROL>TXTENTRYOPERATOR</CONTROL><VALUE>W9ABC</VALUE></CMD>\r\n\
             <CMD><SETSERIALNUMBER><VALUE>7</VALUE></CMD>\r\n\
             <CMD><ACTION><VALUE>ENTER</VALUE></CMD>\r\n\
             <CMD><IGNORERIGPOLLS><VALUE>FALSE</VALUE></CMD>\r\n"
        );
        // ADDDIRECT, the fallback, does not take them: its line is the one it was.
        assert_eq!(
            build_adddirect(&q),
            build_adddirect(&N3fjpQso {
                exchange: Vec::new(),
                serial_sent: None,
                park: None,
                ..q.clone()
            })
        );
    }

    /// The Test's connect failure, or a panic naming what came back instead.
    fn connect_failure(r: Result<String, TestError>) -> ConnectFailure {
        match r {
            Err(TestError::Connect { failure, .. }) => failure,
            other => panic!("expected a connect failure, got {other:?}"),
        }
    }

    #[test]
    fn a_closed_port_is_a_refused_connection() {
        // A launch port, never one a `:0` bind let go: nothing listens there, so the OS turns the
        // connect away.
        let port = crate::test_ports::launch_port();
        assert_eq!(
            connect_failure(test_connection("127.0.0.1", port)),
            ConnectFailure::Refused
        );
    }

    #[test]
    fn an_address_that_never_answers_is_unreachable() {
        // TEST-NET-1 is reserved for documentation and never routed, so the connect hangs until
        // the timeout (or the OS says there is no route); both are "can't reach that computer".
        let r = test_connection_within("192.0.2.1", 1100, Duration::from_millis(300));
        assert_eq!(connect_failure(r), ConnectFailure::Unreachable);
    }

    #[test]
    fn a_name_that_does_not_resolve_is_host_not_found() {
        // `.invalid` is reserved never to resolve.
        assert_eq!(
            connect_failure(test_connection("no-such-host.invalid", 1100)),
            ConnectFailure::HostNotFound
        );
    }
}
