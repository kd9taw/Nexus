//! The rotator link watch: what the diagnostic log says about a rotctld that is slow or stops
//! answering.
//!
//! ⭐ **The diagnostic log said nothing about a rotator at all** (2026-11-03, a tester's GS-232A
//! and GS-232B rotators "losing connection" over the internet). A missed poll, a deadline, a
//! refused connection and a failed move were logged nowhere; an External rotctld left no line in
//! any file. So nothing a tester could send could tell a slow link from a dead controller, or
//! Nexus's own deadline from Hamlib's.
//!
//! Every exchange with a rotctld ([`super::exchange`], which every command goes through) is noted
//! here, and three kinds of line reach the log:
//! - **The edges**: "stopped answering" (why, after how many ms) and "answering again" (after how
//!   many missed commands, over how long). Edge-triggered, never once per poll, and at most one
//!   "stopped answering" per [`EDGE_EVERY`]: a link that drops out every few seconds is counted
//!   in the summary instead of filling the file.
//! - **A summary every [`WINDOW`] while the link is slow or missing**: reads and moves, misses,
//!   the latency spread. Nothing at all while it is healthy. The spread is what tells the causes
//!   apart: failures piled at the deadline are Nexus giving up, `RPRT -5` answers are Hamlib's
//!   serial timeout, refused connections are a daemon that is not running.
//!
//! The rules are a pure struct ([`LinkWatch`]) with the clock passed in, so they are tested; the
//! process-wide table and the log calls are the thin part.
//!
//! The log is built to be sent to a stranger, so an address that is not on this computer is
//! written as "a remote rotctld" and its port: where the operator's rotator lives is theirs.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long a summary window runs.
pub(crate) const WINDOW: Duration = Duration::from_secs(60);
/// At most one "stopped answering" line per link this often.
pub(crate) const EDGE_EVERY: Duration = Duration::from_secs(60);
/// An answer slower than this makes a window worth summarising even with no miss: a link this
/// slow is one round trip from Nexus's own deadlines.
const SLOW_MS: u32 = 1_000;

/// What one exchange came to, for the link — not for the caller, which has its own answer.
/// `Err` carries why, in the log's words.
pub(crate) type Heard = Result<(), String>;

/// Classify one exchange's result. A refusal is an ANSWER (the link works; the rotator said
/// no), except Hamlib's timeout and I/O codes, which are rotctld saying the controller behind
/// it did not answer.
pub(crate) fn heard(result: &std::io::Result<String>, connected: bool, deadline_ms: u64) -> Heard {
    use std::io::ErrorKind;
    match result {
        Ok(text) => {
            let code = text
                .lines()
                .map(str::trim)
                .find(|l| l.starts_with("RPRT"))
                .and_then(super::rprt_code);
            match code {
                Some(-5) => {
                    Err("rotctld answered RPRT -5: the controller did not answer it".into())
                }
                Some(-6) => Err("rotctld answered RPRT -6: an I/O error on its port".into()),
                _ => Ok(()),
            }
        }
        Err(e) if !connected => Err(match e.kind() {
            ErrorKind::ConnectionRefused => "connection refused (is rotctld running?)".into(),
            ErrorKind::TimedOut => "the connection timed out".into(),
            _ => format!("could not connect ({})", e.kind()),
        }),
        Err(e) => Err(match e.kind() {
            ErrorKind::TimedOut | ErrorKind::WouldBlock => {
                format!("no answer within {deadline_ms} ms")
            }
            ErrorKind::UnexpectedEof => "rotctld closed the connection unanswered".into(),
            k => format!("{k}"),
        }),
    }
}

/// One link's record.
#[derive(Debug, Default)]
pub(crate) struct LinkWatch {
    /// Since when it has not answered, and how many commands it has missed: `None` while it
    /// answers.
    down: Option<(Instant, u32)>,
    /// Whether this episode's "stopped answering" was written (so "answering again" is too).
    down_said: bool,
    /// When a "stopped answering" was last written.
    last_edge: Option<Instant>,
    window: Option<Instant>,
    reads: u32,
    read_misses: u32,
    moves: u32,
    move_misses: u32,
    /// Episodes this window, said or not.
    drops: u32,
    /// Commands answered only on a second connection, since the last line about them, and when
    /// that line was written.
    rescues: u32,
    last_rescue: Option<Instant>,
    latency_ms: Vec<u32>,
}

impl LinkWatch {
    /// Note one exchange. `mover` is a command that moves something (`P`, `S`); everything else
    /// is a read. Returns the lines to log, in order.
    pub(crate) fn observe(
        &mut self,
        now: Instant,
        heard: &Heard,
        mover: bool,
        elapsed: Duration,
        label: &str,
    ) -> Vec<String> {
        let mut lines = Vec::new();
        // A finished window is summarised before this exchange joins the next one.
        if let Some(start) = self.window {
            if now.duration_since(start) >= WINDOW {
                if let Some(s) = self.summary(label) {
                    lines.push(s);
                }
                self.reset_window(now);
            }
        } else {
            self.reset_window(now);
        }
        let ms = u32::try_from(elapsed.as_millis()).unwrap_or(u32::MAX);
        self.latency_ms.push(ms);
        if mover {
            self.moves += 1;
        } else {
            self.reads += 1;
        }
        match (heard, self.down) {
            (Ok(()), None) => {}
            (Ok(()), Some((since, missed))) => {
                if self.down_said {
                    lines.push(format!(
                        "{label} is answering again, after {missed} missed command{} over {} s",
                        if missed == 1 { "" } else { "s" },
                        now.duration_since(since).as_secs()
                    ));
                }
                self.down = None;
                self.down_said = false;
            }
            (Err(why), down) => {
                if mover {
                    self.move_misses += 1;
                } else {
                    self.read_misses += 1;
                }
                match down {
                    Some((since, missed)) => self.down = Some((since, missed + 1)),
                    None => {
                        self.down = Some((now, 1));
                        self.drops += 1;
                        let quiet = self
                            .last_edge
                            .is_none_or(|t| now.duration_since(t) >= EDGE_EVERY);
                        self.down_said = quiet;
                        if quiet {
                            self.last_edge = Some(now);
                            lines.push(format!("{label} stopped answering: {why}, after {ms} ms"));
                        }
                    }
                }
            }
        }
        lines
    }

    /// Note a command whose connection rotctld dropped and that was answered on a second one. The
    /// operator sees nothing of it, so the log is the only place that can say how often it
    /// happens: one line at most every [`EDGE_EVERY`], with how many it stands for.
    pub(crate) fn rescued(&mut self, now: Instant, label: &str) -> Option<String> {
        self.rescues += 1;
        if self
            .last_rescue
            .is_some_and(|t| now.duration_since(t) < EDGE_EVERY)
        {
            return None;
        }
        self.last_rescue = Some(now);
        let n = std::mem::take(&mut self.rescues);
        Some(format!(
            "{label} dropped a connection without answering; the command was sent once more and \
             answered ({n} since the last such line)"
        ))
    }

    fn reset_window(&mut self, now: Instant) {
        self.window = Some(now);
        self.reads = 0;
        self.read_misses = 0;
        self.moves = 0;
        self.move_misses = 0;
        self.drops = 0;
        self.latency_ms.clear();
    }

    /// The window's summary, or `None` when it was healthy: every command answered, none slow.
    fn summary(&self, label: &str) -> Option<String> {
        let mut lat = self.latency_ms.clone();
        if lat.is_empty() {
            return None;
        }
        lat.sort_unstable();
        let at = |q: usize| lat[(lat.len() * q / 100).min(lat.len() - 1)];
        let (p50, p95, max) = (at(50), at(95), lat[lat.len() - 1]);
        let missed = self.read_misses + self.move_misses;
        if missed == 0 && p95 < SLOW_MS {
            return None;
        }
        Some(format!(
            "{label} over the last {} s: {} reads, {} missed; {} moves, {} failed; {} drop-out{}; \
             answer time p50 {p50} ms, p95 {p95} ms, max {max} ms",
            WINDOW.as_secs(),
            self.reads,
            self.read_misses,
            self.moves,
            self.move_misses,
            self.drops,
            if self.drops == 1 { "" } else { "s" },
        ))
    }
}

/// How a rotctld address is written in the log: as it is when it is on this computer, and as a
/// remote rotctld and its port when it is not (see the module header).
pub(crate) fn label(addr: &str) -> String {
    let (host, port) = addr.rsplit_once(':').unwrap_or((addr, ""));
    if is_local(host) {
        format!("the rotator (rotctld {addr})")
    } else {
        format!("the rotator (a remote rotctld, port {port})")
    }
}

/// Is `host` (an address's host part, IPv6 brackets allowed) this computer?
pub(crate) fn is_local(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    host == "localhost"
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// `text` as the diagnostic log may carry it when it names the rotator's Port box `port`.
///
/// A serial device stays as it is (`COM5`, `\\.\COM12`, `/dev/ttyUSB0`): it is the diagnosis.
/// So does an address on this computer (`127.0.0.1:4001`, `localhost`, `::1`, `[::1]:4001`).
/// Anything else in the Port box is a network address — `host:port`, a bare IP or host name (the
/// likely paste of a serial server's address), `[v6]:port` or a bare IPv6 address — and every place
/// `text` carries its host becomes "a network address", the port number kept. The host is matched
/// as a whole token only, so a host called `rot` never eats `rotctld`.
pub(crate) fn mask_port(text: &str, port: &str) -> String {
    let port = port.trim();
    // An empty port number (`203.0.113.9:`) is no port number: the host alone is masked.
    // (Not when the whole box is an IPv6 address, which may end in `::`.)
    let port = match port.strip_suffix(':') {
        Some(p) if port.parse::<std::net::IpAddr>().is_err() => p,
        _ => port,
    };
    let serial = port.is_empty()
        || port.starts_with('/')
        || port.starts_with("\\\\.\\")
        || port
            .strip_prefix("COM")
            .or_else(|| port.strip_prefix("com"))
            .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
    if serial {
        return text.to_string();
    }
    // The host, and the port number when the box has one.
    let (host, number) = if let Some(rest) = port.strip_prefix('[') {
        match rest.split_once(']') {
            Some((h, tail)) => (h, tail.strip_prefix(':')),
            None => (rest, None),
        }
    } else if port.parse::<std::net::IpAddr>().is_ok() {
        (port, None) // a bare IPv4 or IPv6 address: its last group is not a port
    } else {
        match port.rsplit_once(':') {
            Some((h, n)) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => (h, Some(n)),
            _ => (port, None),
        }
    };
    if host.is_empty() || is_local(host) {
        return text.to_string();
    }
    let mut out = text.to_string();
    if let Some(n) = number {
        out = out.replace(port, &format!("a network address:{n}"));
    }
    out = out.replace(&format!("[{host}]"), "a network address");
    replace_token(&out, host, "a network address")
}

/// `text` with every whole-token occurrence of `word` replaced. A token is bounded by anything but a
/// letter, a digit, `.`, `-`, `_` (and `:` when `word` is an IPv6 address, which is made of them).
fn replace_token(text: &str, word: &str, with: &str) -> String {
    let inner = |c: char| {
        c.is_alphanumeric() || matches!(c, '.' | '-' | '_') || (c == ':' && word.contains(':'))
    };
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(word) {
        let before = rest[..at].chars().next_back();
        let after = rest[at + word.len()..].chars().next();
        out.push_str(&rest[..at]);
        if before.is_none_or(|c| !inner(c)) && after.is_none_or(|c| !inner(c)) {
            out.push_str(with);
        } else {
            out.push_str(word);
        }
        rest = &rest[at + word.len()..];
    }
    out.push_str(rest);
    out
}

static LINKS: Mutex<Option<HashMap<String, LinkWatch>>> = Mutex::new(None);

/// Note one exchange with the rotctld at `addr` and log what it changed.
pub(crate) fn note(addr: &str, line: &str, heard: Heard, elapsed: Duration) {
    let mover = matches!(line.trim_start().chars().next(), Some('P' | 'S'));
    let label = label(addr);
    let lines = {
        let Ok(mut links) = LINKS.lock() else { return };
        links
            .get_or_insert_with(HashMap::new)
            .entry(addr.to_string())
            .or_default()
            .observe(Instant::now(), &heard, mover, elapsed, &label)
    };
    for l in lines {
        tempo_core::applog::info("rotator", &l);
    }
}

/// Note a command the rotctld at `addr` answered only on a second connection
/// ([`LinkWatch::rescued`]).
pub(crate) fn note_rescue(addr: &str) {
    let line = {
        let Ok(mut links) = LINKS.lock() else { return };
        links
            .get_or_insert_with(HashMap::new)
            .entry(addr.to_string())
            .or_default()
            .rescued(Instant::now(), &label(addr))
    };
    if let Some(l) = line {
        tempo_core::applog::info("rotator", &l);
    }
}

/// How many commands [`note_rescue`] has counted for `addr` since its last line.
#[cfg(test)]
pub(crate) fn rescues(addr: &str) -> u32 {
    let links = LINKS.lock().expect("the links");
    links
        .as_ref()
        .and_then(|l| l.get(addr))
        .map_or(0, |w| w.rescues)
}

/// Did rotctld answer that its own port to the controller is broken (`RPRT -6`, an I/O error)?
/// `Some(false)` for any other answer; `None` for no evidence either way: rotctld itself did not
/// answer (rotctld down, or Nexus's own deadline), or it answered `RPRT -5`. A rotctld that hangs up
/// on both of a command's connections is counted by [`super::exchange_kept`], which alone knows it.
///
/// ⚠️ **`RPRT -5` is not evidence of a broken link** (measured on rotctld 4.6.5, GS-232B on a network
/// Port box): a controller that is switched off and a link that has just gone quiet both answer it,
/// identically, after the same 2.1 s, and a quiet link that comes back heals the same rotctld by
/// itself. Only once the computer's TCP gives up on the connection does rotctld answer `RPRT -6`,
/// and from then on it answers nothing else, even after the link is back.
pub(crate) fn controller_failed(result: &std::io::Result<String>) -> Option<bool> {
    let text = result.as_ref().ok()?;
    let code = text
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("RPRT"))
        .and_then(super::rprt_code);
    match code {
        Some(-6) => Some(true),
        Some(-5) => None,
        _ => Some(false),
    }
}

/// Per rotctld address: how many commands in a row failed that way, `0` once one did not. No entry
/// until rotctld answers, or hangs up on, one after a [`forget_controller`].
static CONTROLLER: Mutex<Option<HashMap<String, u32>>> = Mutex::new(None);

/// Count one command to the rotctld at `addr` ([`controller_failed`]).
pub(crate) fn note_controller(addr: &str, failed: Option<bool>) {
    let Some(failed) = failed else { return };
    let Ok(mut map) = CONTROLLER.lock() else {
        return;
    };
    let streak = map
        .get_or_insert_with(HashMap::new)
        .entry(addr.to_string())
        .or_insert(0);
    *streak = if failed { streak.saturating_add(1) } else { 0 };
}

/// The commands in a row that showed the rotctld at `addr` without its controller; `None` when there
/// is no evidence since it was last forgotten.
pub(crate) fn controller_streak(addr: &str) -> Option<u32> {
    CONTROLLER.lock().ok()?.as_ref()?.get(addr).copied()
}

/// Start counting the rotctld at `addr` afresh (a new rotctld is on that address).
pub(crate) fn forget_controller(addr: &str) {
    if let Ok(mut map) = CONTROLLER.lock() {
        if let Some(m) = map.as_mut() {
            m.remove(addr);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const L: &str = "the rotator";

    fn ok() -> Heard {
        Ok(())
    }

    fn miss() -> Heard {
        Err("no answer within 3000 ms".into())
    }

    #[test]
    fn a_healthy_link_logs_nothing_at_all() {
        let mut w = LinkWatch::default();
        let t0 = Instant::now();
        for i in 0..200 {
            let at = t0 + Duration::from_secs(i);
            let lines = w.observe(at, &ok(), i % 10 == 0, Duration::from_millis(80), L);
            assert!(lines.is_empty(), "second {i}: {lines:?}");
        }
    }

    #[test]
    fn a_drop_out_is_one_line_down_and_one_line_back_not_one_per_poll() {
        let mut w = LinkWatch::default();
        let t0 = Instant::now();
        assert!(w
            .observe(t0, &ok(), false, Duration::from_millis(90), L)
            .is_empty());
        let down = w.observe(
            t0 + Duration::from_secs(2),
            &miss(),
            false,
            Duration::from_millis(3000),
            L,
        );
        assert_eq!(
            down,
            ["the rotator stopped answering: no answer within 3000 ms, after 3000 ms"]
        );
        // Still down: nothing more, however many polls miss.
        for s in [4, 6, 8] {
            let at = t0 + Duration::from_secs(s);
            assert!(w
                .observe(at, &miss(), false, Duration::from_millis(3000), L)
                .is_empty());
        }
        let back = w.observe(
            t0 + Duration::from_secs(10),
            &ok(),
            false,
            Duration::from_millis(120),
            L,
        );
        assert_eq!(
            back,
            ["the rotator is answering again, after 4 missed commands over 8 s"]
        );
        // …and healthy again means quiet again.
        assert!(w
            .observe(
                t0 + Duration::from_secs(12),
                &ok(),
                false,
                Duration::from_millis(90),
                L
            )
            .is_empty());
    }

    #[test]
    fn a_link_that_flaps_says_so_once_a_minute_and_counts_the_rest() {
        let mut w = LinkWatch::default();
        let t0 = Instant::now();
        let mut said = 0;
        // A drop-out every 4 s for 50 s: one miss, one answer.
        for i in 0..25u64 {
            let at = t0 + Duration::from_secs(i * 2);
            let heard = if i % 2 == 0 { miss() } else { ok() };
            said += w
                .observe(at, &heard, false, Duration::from_millis(500), L)
                .len();
        }
        // One "stopped" and its "again": the other eleven episodes are rate-limited.
        assert_eq!(said, 2);
        // The minute ends: the summary counts every one of them.
        let lines = w.observe(
            t0 + Duration::from_secs(61),
            &ok(),
            false,
            Duration::from_millis(500),
            L,
        );
        assert_eq!(lines.len(), 1, "{lines:?}");
        assert!(lines[0].contains("13 missed"), "{lines:?}");
        assert!(lines[0].contains("13 drop-outs"), "{lines:?}");
    }

    #[test]
    fn a_slow_minute_is_summarised_with_its_latency_spread_and_a_fast_one_is_not() {
        let mut w = LinkWatch::default();
        let t0 = Instant::now();
        for i in 0..30u64 {
            let ms = if i % 10 == 9 { 1_700 } else { 900 + i };
            let at = t0 + Duration::from_secs(i * 2);
            assert!(w
                .observe(at, &ok(), i == 5, Duration::from_millis(ms), L)
                .is_empty());
        }
        let lines = w.observe(
            t0 + Duration::from_secs(60),
            &ok(),
            false,
            Duration::from_millis(100),
            L,
        );
        assert_eq!(
            lines,
            ["the rotator over the last 60 s: 29 reads, 0 missed; 1 moves, 0 failed; 0 drop-outs; \
              answer time p50 916 ms, p95 1700 ms, max 1700 ms"]
        );
        // The next minute is quick: no summary.
        for i in 1..30u64 {
            let at = t0 + Duration::from_secs(60 + i * 2);
            assert!(w
                .observe(at, &ok(), false, Duration::from_millis(80), L)
                .is_empty());
        }
        assert!(w
            .observe(
                t0 + Duration::from_secs(125),
                &ok(),
                false,
                Duration::from_millis(80),
                L
            )
            .is_empty());
    }

    #[test]
    fn a_rescued_command_is_one_line_a_minute_with_the_count() {
        let mut w = LinkWatch::default();
        let t0 = Instant::now();
        let first = w.rescued(t0, L).expect("the first is said");
        assert!(first.contains("(1 since"), "{first}");
        for s in [5, 20, 59] {
            assert_eq!(w.rescued(t0 + Duration::from_secs(s), L), None);
        }
        let next = w.rescued(t0 + Duration::from_secs(60), L).expect("a line");
        assert!(next.contains("(4 since"), "{next}");
    }

    #[test]
    fn hamlibs_own_timeout_is_a_miss_and_a_refusal_is_an_answer() {
        let rprt = |s: &str| heard(&Ok(s.to_string()), true, 3000);
        assert!(rprt("RPRT 0\n").is_ok());
        assert!(rprt("123.0\n45.0\n").is_ok());
        assert!(
            rprt("RPRT -1\n").is_ok(),
            "the rotator answered: a bearing it will not take"
        );
        assert!(rprt("RPRT -11\n").is_ok());
        assert!(rprt("RPRT -5\n").unwrap_err().contains("RPRT -5"));
        assert!(rprt("RPRT -6\n").unwrap_err().contains("RPRT -6"));
        let refused = std::io::Error::from(std::io::ErrorKind::ConnectionRefused);
        assert!(heard(&Err(refused), false, 3000)
            .unwrap_err()
            .contains("refused"));
        let late = std::io::Error::from(std::io::ErrorKind::TimedOut);
        assert_eq!(
            heard(&Err(late), true, 3000).unwrap_err(),
            "no answer within 3000 ms"
        );
    }

    #[test]
    fn a_port_box_holding_a_network_address_is_masked_and_a_serial_port_is_not() {
        let line = |p: &str| format!("rotctld for model 603 on {p} @ 9600 — /usr/bin/rotctld");
        for (port, want) in [
            ("203.0.113.9:4001", line("a network address:4001")),
            ("203.0.113.9", line("a network address")),
            ("203.0.113.9:", line("a network address:")),
            (" 203.0.113.9:4001 ", line("a network address:4001")),
            ("rot.example.net", line("a network address")),
            ("rot:4001", line("a network address:4001")),
            ("[2001:db8::7]:4001", line("a network address:4001")),
            ("2001:db8::7", line("a network address")),
            ("::1", line("::1")),
            ("[::1]:4001", line("[::1]:4001")),
            ("127.0.0.1", line("127.0.0.1")),
            ("127.0.0.1:4001", line("127.0.0.1:4001")),
            ("localhost:4001", line("localhost:4001")),
            ("COM4", line("COM4")),
            ("\\\\.\\COM12", line("\\\\.\\COM12")),
            ("/dev/ttyUSB0", line("/dev/ttyUSB0")),
            ("/dev/cu.usbmodem13201", line("/dev/cu.usbmodem13201")),
        ] {
            let p = port.trim();
            assert_eq!(mask_port(&line(p), port), want, "{port:?}");
        }
        // Hamlib's own words name the host alone, and the unbracketed IPv6 form, too.
        assert_eq!(
            mask_port("network_open: 203.0.113.9 refused", "203.0.113.9:4001"),
            "network_open: a network address refused"
        );
        assert_eq!(
            mask_port("open 2001:db8::7 port 4001 failed", "[2001:db8::7]:4001"),
            "open a network address port 4001 failed"
        );
        // A host named `rot` is a whole token: `rotctld` and `/usr/bin/rotctld` are not it.
        assert_eq!(
            mask_port("rotctld on rot:4001, then rot answered", "rot:4001"),
            "rotctld on a network address:4001, then a network address answered"
        );
    }

    #[test]
    fn an_address_off_this_computer_is_written_without_its_host() {
        assert_eq!(
            label("127.0.0.1:4533"),
            "the rotator (rotctld 127.0.0.1:4533)"
        );
        assert_eq!(
            label("localhost:4533"),
            "the rotator (rotctld localhost:4533)"
        );
        assert_eq!(label("[::1]:4533"), "the rotator (rotctld [::1]:4533)");
        let far = label("203.0.113.9:4533");
        assert_eq!(far, "the rotator (a remote rotctld, port 4533)");
        assert!(!label("shack.example.net:4533").contains("example"));
    }

    #[test]
    fn only_rotctlds_io_error_counts_against_the_link() {
        let answer = |t: &str| controller_failed(&Ok(t.to_string()));
        assert_eq!(answer("RPRT -6\n"), Some(true));
        // Hamlib's timeout is no evidence either way: a controller that is switched off answers it
        // exactly as a link that has only just gone quiet does, and that link may still heal.
        assert_eq!(answer("RPRT -5\n"), None);
        assert_eq!(answer("123.000000\n45.000000\n"), Some(false));
        assert_eq!(answer("RPRT 0\n"), Some(false));
        // A refusal is the controller answering no.
        assert_eq!(answer("RPRT -1\n"), Some(false));
        // rotctld not answering at all says nothing about the controller.
        let silent = Err(std::io::Error::from(std::io::ErrorKind::TimedOut));
        assert_eq!(controller_failed(&silent), None);
    }

    #[test]
    fn the_streak_counts_in_a_row_and_starts_over_when_forgotten() {
        let a = "127.0.0.1:59001";
        assert_eq!(controller_streak(a), None);
        note_controller(a, Some(true));
        note_controller(a, None);
        note_controller(a, Some(true));
        assert_eq!(controller_streak(a), Some(2));
        note_controller(a, Some(false));
        assert_eq!(controller_streak(a), Some(0));
        note_controller(a, Some(true));
        forget_controller(a);
        assert_eq!(controller_streak(a), None);
    }
}
