//! DX-cluster / RBN connector: a pure session/parse core + a thin telnet
//! transport. [`parse_dx_spot`] decodes a `DX de …` line; [`ClusterSession`]
//! drives the login handshake + spot extraction over an incremental byte stream;
//! [`run`] is the TCP/reconnect glue; [`SpotBuffer`] holds recent spots for the
//! need-scorer. The session/buffer/`pump` logic is fully unit-tested (no socket);
//! `run` is the thin live-socket wrapper. [`run_catching_up`] is `run` for a human node, which it
//! also asks once for the spots the node already holds ([`recent`]).

pub mod pool;
pub mod recent;

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// One parsed cluster spot. Band derivation is left to the consumer (which owns
/// the band model); we carry the raw frequency the cluster sent.
#[derive(Debug, Clone, PartialEq)]
pub struct ClusterSpot {
    /// The station that reported the spot (uppercased).
    pub spotter: String,
    /// The DX station spotted (uppercased).
    pub dx_call: String,
    /// Spot frequency in kHz, as sent.
    pub freq_khz: f64,
    /// Free-text comment (mode / report / notes), trailing time stripped.
    pub comment: String,
    /// UTC time token ("1234Z") if the line carried one.
    pub time_utc: Option<String>,
    /// Unix seconds when WE received this spot (stamped at buffer insertion;
    /// 0 in raw-parse/test paths) — or, for a spot a node was asked for after the login
    /// ([`SpotBuffer::push_past`]), when it was MADE, by this computer's clock. Drives the honest "N min ago" evidence age —
    /// stamping poll-time made every cluster row read "just now" forever.
    pub received_unix: u64,
    /// OTHER spotters whose earlier spots of this DX were replaced in the
    /// buffer (dedup keeps the newest spot per DX but must not erase the
    /// corroboration evidence — VHF admission requires multiple independent
    /// near spotters). Capped small; excludes `spotter` itself.
    pub corroborators: Vec<String>,
    /// True only when this spot arrived on an RBN SKIMMER feed (machine-generated),
    /// as opposed to a human DX-cluster node. Set by the feed that pushed it, NOT by
    /// the parser (which can't tell the wire apart). Gates [`is_rbn_rtty`]: the leading
    /// mode token is trusted ONLY on the skimmer wire, never on human free-text.
    pub rbn: bool,
}

impl ClusterSpot {
    /// Spot frequency in MHz (kHz / 1000).
    pub fn freq_mhz(&self) -> f64 {
        self.freq_khz / 1000.0
    }

    /// The SPECIFIC mode a station was skimmed in, from the LEADING token of a
    /// machine-generated RBN skimmer line ("CW" / "RTTY" / "FT8" / "FT4" / "PSK…"). Returns
    /// the canonical upper-case mode, or `None` for a human cluster spot (`rbn` false) or a
    /// leading token that isn't a recognised mode. Trusted ONLY on the skimmer wire — reading
    /// that first token is like the OTA feed's structured mode field, NOT a free-text parse —
    /// and NEVER on the human cluster wire (`rbn` false), preserving the
    /// anti-comment-classification doctrine (the 21.074-CW bug). This is how the Needed board
    /// can track a multiplier per SPECIFIC mode (FT8 vs FT4 vs RTTY), not just its frequency
    /// class: RBN runs separate CW / RTTY / FT8 / FT4 skimmer networks that each name the mode.
    pub fn skimmer_mode(&self) -> Option<&'static str> {
        if !self.rbn {
            return None;
        }
        // The modes RBN skimmer networks emit as the leading comment token.
        const MODES: &[&str] = &[
            "CW", "RTTY", "FT8", "FT4", "PSK", "PSK31", "PSK63", "JT65", "JT9", "JS8", "MFSK",
        ];
        let tok = self.comment.split_whitespace().next()?;
        MODES.iter().copied().find(|m| tok.eq_ignore_ascii_case(m))
    }

    /// [`skimmer_mode`](Self::skimmer_mode) where it says which screen a click on this spot opens:
    /// CW, RTTY, FT8, FT4 and PSK. The other words name no screen of their own, and such a spot goes
    /// by its frequency, as one no skimmer named does.
    pub fn click_mode(&self) -> Option<&'static str> {
        self.skimmer_mode().filter(|m| {
            matches!(
                *m,
                "CW" | "RTTY" | "FT8" | "FT4" | "PSK" | "PSK31" | "PSK63"
            )
        })
    }

    /// Is this an RBN RTTY-skimmer spot? A thin wrapper over [`skimmer_mode`], kept for the
    /// display-upgrade call sites that only care about RTTY.
    pub fn is_rbn_rtty(&self) -> bool {
        self.skimmer_mode() == Some("RTTY")
    }

    /// Split/QSX listening offset named in the spot comment, in kHz RELATIVE to
    /// the spot frequency: "UP 2" → +2.0, "DN 1.5" → −1.5, bare "UP" → +1.0 (the
    /// pile-up convention; single-letter "U"/"D" deliberately DON'T count — they
    /// false-positive on report fragments), "QSX 14025.5" → absolute kHz mapped
    /// to an offset (may be negative). `None` = no split named, stay simplex.
    ///
    /// The number may stand before the word ("5 up", "5up") and may be a range, of which the first
    /// number counts ("up 5-10", "5-10 up"). A number before the word is often something else (a
    /// report, a zone, a time), so it is read only where [`opens_a_split`] and [`split_number`] allow
    /// it; if not, the word stands alone.
    pub fn split_offset_khz(&self) -> Option<f64> {
        let toks: Vec<&str> = self.comment.split_whitespace().collect();
        for (i, t) in toks.iter().enumerate() {
            let tl = t.to_ascii_uppercase();
            let (dir, bare) = match tl.as_str() {
                "UP" => (1.0, true),
                "DN" | "DOWN" => (-1.0, true),
                _ => {
                    // Glued forms: "UP2", "UP1.5", "DN2".
                    if let Some(rest) = tl.strip_prefix("UP") {
                        if let Ok(k) = rest.parse::<f64>() {
                            return Some(k).filter(|k| (0.1..=20.0).contains(k));
                        }
                        // "UP5-10".
                        if let Some(k) = split_range(rest) {
                            return Some(k);
                        }
                    }
                    if let Some(rest) = tl.strip_prefix("DN") {
                        if let Ok(k) = rest.parse::<f64>() {
                            return Some(-k).filter(|k| (-20.0..=-0.1).contains(k));
                        }
                        if let Some(k) = split_range(rest) {
                            return Some(-k);
                        }
                    }
                    // "5up", "5-10up", "2dn". Not after CQ or a zone: "cq 14up".
                    let zone = i > 0
                        && ["CQ", "ITU", "ZONE", "WAZ"]
                            .iter()
                            .any(|w| toks[i - 1].eq_ignore_ascii_case(w));
                    let glued = [("UP", 1.0), ("DN", -1.0), ("DOWN", -1.0)]
                        .into_iter()
                        .find_map(|(w, dir)| Some(dir * split_number(tl.strip_suffix(w)?)?));
                    if let Some(off) = glued.filter(|_| !zone) {
                        return Some(off);
                    }
                    if tl == "QSX" {
                        // "QSX 14025.5" — absolute listen frequency in kHz.
                        if let Some(abs) = toks.get(i + 1).and_then(|n| n.parse::<f64>().ok()) {
                            let off = abs - self.freq_khz;
                            if (0.1..=20.0).contains(&off.abs()) {
                                return Some(off);
                            }
                        }
                    }
                    continue;
                }
            };
            // "5 UP" / "5-10 UP" — number in the token before.
            let before = i
                .checked_sub(1)
                .filter(|&n| opens_a_split(&toks[..n]))
                .and_then(|n| split_number(toks[n]))
                .map(|k| dir * k);
            // "UP 2" / "DN 1.5" — number in the next token; bare → ±1 kHz convention.
            if let Some(k) = toks.get(i + 1).and_then(|n| n.parse::<f64>().ok()) {
                let off = dir * k;
                // An EXPLICIT but absurd offset (UP 50) is a typo/unknown — safer to
                // stay simplex than to move TX a guessed kilohertz. ("5 UP 599" names its own.)
                return Some(off)
                    .filter(|o| (0.1..=20.0).contains(&o.abs()))
                    .or(before);
            }
            // "UP 5-10".
            if let Some(k) = toks.get(i + 1).and_then(|n| split_range(n)) {
                return Some(dir * k);
            }
            if before.is_some() {
                return before;
            }
            if bare {
                return Some(dir * 1.0);
            }
        }
        None
    }
}

/// A split offset as hams write one: 0.5 to 20 kHz, whole or a half. Anything finer or longer is a
/// frequency or its last digits ("14.028", "7.2", "025"), a report, a serial or a time.
fn split_khz(t: &str) -> Option<f64> {
    let whole = t.strip_suffix(".5").unwrap_or(t);
    let digits = matches!(whole.len(), 1 | 2) && whole.bytes().all(|b| b.is_ascii_digit());
    if !digits || whole.len() == 2 && whole.starts_with('0') {
        return None;
    }
    t.parse().ok().filter(|k| (0.1..=20.0).contains(k))
}

/// The first number of a range of offsets, "5-10". Both ends must be offsets and it must rise, so a
/// date is none ("12-24"). "5-9" is none either: some write a report that way.
fn split_range(t: &str) -> Option<f64> {
    let (a, b) = t.split_once('-')?;
    let (from, to) = (split_khz(a)?, split_khz(b)?);
    let report = from == 5.0 && to <= 9.0;
    (from < to && !report).then_some(from)
}

/// The number of a split, or the first of its range.
fn split_number(t: &str) -> Option<f64> {
    split_khz(t).or_else(|| split_range(t))
}

/// May a number after these words, and before "up", be the split? Yes at the start of the comment
/// and after a word that leads to one. After any other it may be a zone, a serial, a power or a time
/// ("cq 14 up", "599 14 up", "qrp 5 up"), and a wrong guess moves the transmitter.
fn opens_a_split(before: &[&str]) -> bool {
    const WORDS: &str = "CW SSB USB LSB PH PHONE RTTY SPLIT SPL QSX QRZ LISTEN LISTENS LISTENING \
                         LSN LSTN CALL CALLING NOW PILE PILEUP LOUD STRONG TNX TKS THX TU";
    before.last().is_none_or(|w| {
        let w = w.trim_end_matches(|c: char| c.is_ascii_punctuation());
        WORDS.split(' ').any(|x| w.eq_ignore_ascii_case(x))
    })
}

/// True for a "1234Z"-style UTC time token.
fn is_time_token(t: &str) -> bool {
    t.len() == 5 && t.ends_with('Z') && t[..4].bytes().all(|b| b.is_ascii_digit())
}

/// Parse one cluster line into a [`ClusterSpot`], or `None` if it isn't a usable
/// `DX de` spot (banner / WWV / chat / malformed).
///
/// Format (universal across cluster software):
/// `DX de <spotter>:   <freq_khz>  <dx_call>  <comment…>   [HHMMZ]`
pub fn parse_dx_spot(line: &str) -> Option<ClusterSpot> {
    let line = line.trim();
    // The `DX de ` prefix marks a spot line. Use `str::get` (not a range slice):
    // the PREFIX is ASCII but the incoming `line` is not — a non-ASCII byte
    // straddling index 6 (a decorative UTF-8 banner, an accented node name, a
    // comment like "AAAAAé") would panic on a char boundary with a range slice.
    // `get` returns None (too short OR non-boundary) instead of panicking.
    const PREFIX: &str = "DX de ";
    if !line
        .get(..PREFIX.len())
        .is_some_and(|p| p.eq_ignore_ascii_case(PREFIX))
    {
        return None;
    }
    let after = line[PREFIX.len()..].trim_start();
    // Spotter is everything up to the first ':'.
    let (spotter, body) = after.split_once(':')?;
    let spotter = spotter.trim().to_ascii_uppercase();
    if spotter.is_empty() {
        return None;
    }

    let mut tokens = body.split_whitespace();
    let freq_khz: f64 = tokens.next()?.parse().ok()?;
    if !freq_khz.is_finite() || freq_khz <= 0.0 {
        return None;
    }
    let dx_call = tokens.next()?.trim().to_ascii_uppercase();
    if dx_call.is_empty() {
        return None;
    }

    let rest: Vec<&str> = tokens.collect();
    // A trailing HHMMZ token is the spot time; split it off the comment.
    let (comment_tokens, time_utc) = match rest.last() {
        Some(t) if is_time_token(t) => (&rest[..rest.len() - 1], Some((*t).to_string())),
        _ => (&rest[..], None),
    };
    Some(ClusterSpot {
        spotter,
        dx_call,
        freq_khz,
        comment: comment_tokens.join(" "),
        time_utc,
        received_unix: 0, // stamped at buffer insertion
        corroborators: Vec::new(),
        rbn: false, // the pushing feed sets this true on the RBN skimmer path
    })
}

/// Format a cluster "post spot" command line — the outbound counterpart of
/// [`parse_dx_spot`]. Convention (universal across cluster software):
/// `DX <freq_khz> <dxcall> <comment>` terminated with the same `\r\n` the login
/// uses. `freq_khz` is rendered to the whole hertz, in its shortest form (14074.0 →
/// "14074", 14025.5 → "14025.5"): a dial in MHz times 1000 carries float noise (1.8014
/// gives 1801.3999999999999), which must not reach the wire. The call is uppercased with ALL whitespace removed
/// (a callsign is a single token) and the comment has CR/LF stripped — both
/// close the injection vector where an embedded newline would smuggle a second
/// command onto the wire. An empty comment is omitted (no trailing space).
///
/// Purely a formatter: the caller is responsible for validating `freq_khz`
/// (finite, > 0) and that `call` is a real callsign before posting.
pub fn format_dx_spot(freq_khz: f64, call: &str, comment: &str) -> String {
    let freq_khz = (freq_khz * 1000.0).round() / 1000.0;
    // A callsign carries no internal whitespace; dropping all of it (incl. CR/LF)
    // means a hostile call field can't inject an extra telnet command.
    let call: String = call
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_ascii_uppercase();
    // The comment is operator free-text: strip the CR/LF command separators.
    let comment: String = comment
        .chars()
        .filter(|c| *c != '\r' && *c != '\n')
        .collect();
    let comment = comment.trim();
    if comment.is_empty() {
        format!("DX {freq_khz} {call}\r\n")
    } else {
        format!("DX {freq_khz} {call} {comment}\r\n")
    }
}

/// The callsign to log into a cluster node with: `call`, plus `ssid` as a `-NN`
/// suffix when the operator has set one.
///
/// A node identifies a session BY THIS STRING and allows one per callsign. DXSpider's
/// default is `$bumpexisting = 1` — the NEW login disconnects the existing one — so two
/// clients on one bare call bump each other indefinitely, which from the operator's chair
/// is a cluster connection that flaps for no visible reason. DXSpider treats `W9XYZ` and
/// `W9XYZ-2` as different users (its session lookup is a plain lookup on the string the
/// operator typed; the SSID is not stripped for it) and its own user manual recommends
/// exactly this, so a distinct SSID is what lets the two sessions coexist.
///
/// The accepted range is the NODE's, not ours: DXSpider's `is_callsign` accepts `-1`…`-99`,
/// DIGITS ONLY, and normalises `-0`/`-00` away to the bare call. Anything outside that is
/// dropped here rather than sent — a login the node rejects as an invalid callsign costs
/// the whole session, which is worse than the flapping being fixed. A `/` is never admitted
/// either: it means something else entirely and most nodes refuse it outright.
///
/// **Empty `ssid` yields the bare call — byte-for-byte what every install does today.**
/// Nexus does not pick a value; see `Settings::cluster_ssid` for why that is the operator's
/// to choose and what it costs them if it is chosen wrongly.
///
/// Spots are unaffected either way: the node a spot is posted to keeps the SSID on its own
/// display, and every node that relays it onward strips the `-NN` back off, so the network
/// sees the bare call and duplicate detection (which compares bare calls) still collapses
/// the same spot from the same operator.
pub fn login_call(call: &str, ssid: &str) -> String {
    let call = call.trim().to_ascii_uppercase();
    // No callsign, no login. Returning a bare "-2" here would be a string that reads as
    // an identity to every caller that only checks for emptiness.
    if call.is_empty() {
        return call;
    }
    match node_legal_ssid(ssid) {
        Some(n) => format!("{call}-{n}"),
        None => call,
    }
}

/// The node-legal SSID in `s`, or `None` if there isn't one. Accepts the number with or
/// without its leading `-`, since the operator will type it either way.
fn node_legal_ssid(s: &str) -> Option<u8> {
    let s = s.trim();
    let s = s.strip_prefix('-').unwrap_or(s);
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // `-0`/`-00` are accepted by the node and then normalised straight back to the bare
    // call, so they are not a second session and are rejected here as the no-op they are.
    s.parse::<u8>().ok().filter(|n| (1..=99).contains(n))
}

/// What the session wants the transport to do in response to received bytes.
#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    /// Write this text back to the server (the callsign login).
    Send(String),
    /// A parsed DX spot.
    Spot(ClusterSpot),
    /// The node's command prompt after the login, with the node's own time (Unix seconds) when
    /// the prompt names it.
    Prompt(Option<i64>),
    /// A line of the answer to `SH/DX`: a spot, and when it was made by the node's clock (Unix
    /// seconds). Not a live spot.
    Past(ClusterSpot, i64),
}

/// Drives the cluster login handshake + spot extraction over an incremental byte
/// stream (telnet sends the login prompt WITHOUT a trailing newline, so we scan
/// the buffer for a prompt, not just complete lines).
pub struct ClusterSession {
    call: String,
    logged_in: bool,
    buf: String,
}

impl ClusterSession {
    pub fn new(call: &str) -> Self {
        Self {
            call: call.trim().to_ascii_uppercase(),
            logged_in: false,
            buf: String::new(),
        }
    }

    /// Feed a received chunk; returns the actions to take (send login, emit spots).
    pub fn feed(&mut self, chunk: &str) -> Vec<Action> {
        self.buf.push_str(chunk);
        let mut out = Vec::new();
        // Extract complete lines; the trailing partial stays buffered. Pre-login
        // these are banner lines (parse_dx_spot ignores them).
        //
        // The last one is kept, because a prompt is not always left waiting: k1ttt.net:7373
        // (AR-Cluster, measured 2026-09-17) ends its greeting with "Please enter your call: "
        // and a CR/LF, then says nothing. That prompt was drained here as an ordinary line and
        // never answered, so Nexus held the socket open for good without ever logging in.
        let mut last_line = String::new();
        while let Some(nl) = self.buf.find('\n') {
            let line: String = self.buf.drain(..=nl).collect();
            let mut text = line.trim_end_matches(['\r', '\n']);
            if self.logged_in {
                text = self.after_prompts(text, &mut out);
            }
            if let Some(spot) = parse_dx_spot(text) {
                out.push(Action::Spot(spot));
            } else if self.logged_in {
                if let Some((spot, made_unix)) = recent::parse_past_spot(text) {
                    out.push(Action::Past(spot, made_unix));
                }
            }
            last_line = line;
        }
        // THE RULE: a login prompt is answered when it is the LAST thing the node has sent —
        // left waiting at the end of the input (telnet's usual way), or as the final line of
        // what just arrived. A prompt-shaped line with more text behind it is MOTD, and
        // answering that would send the callsign into a banner.
        //
        // Answered EVERY time it appears, not just once: some DXSpider/RBN hosts keep the socket
        // open and RE-prompt after a rejected/unregistered call, and answering only the first
        // prompt wedged the session forever (open TCP, no spots, no retry).
        let ended_with_prompt = self.buf.trim_end().is_empty() && is_login_prompt(&last_line);
        if is_login_prompt(&self.buf) || ended_with_prompt {
            out.push(Action::Send(format!("{}\r\n", self.call)));
            self.logged_in = true;
            self.buf.clear(); // discard the prompt/banner
        } else if self.logged_in {
            // A command prompt left waiting without a newline is taken off, so that the line the
            // node sends next starts where a line starts.
            let rest = self.after_prompts(&self.buf, &mut out).len();
            self.buf.drain(..self.buf.len() - rest);
        }
        // Guard against unbounded growth if the server never sends a newline.
        if self.buf.len() > 8192 {
            self.buf.clear();
        }
        out
    }

    /// `text` without the command prompts at its start, each reported in `out`.
    fn after_prompts<'t>(&self, mut text: &'t str, out: &mut Vec<Action>) -> &'t str {
        while let Some((time, rest)) = recent::command_prompt(text, &self.call) {
            out.push(Action::Prompt(time));
            text = rest;
        }
        text
    }
}

/// Is the LAST line of `s` a login prompt? Telnet prompts usually arrive without a newline, so
/// the caller passes the trailing incomplete line; but a node may also end its greeting with a
/// prompt and a CR/LF (k1ttt.net:7373 does), so trailing whitespace and line endings are trimmed
/// FIRST and the last line is read out of what remains.
///
/// A prompt-terminal pattern is still required, so MOTD/help body lines that merely mention
/// "login"/"callsign" can't trigger a premature, session-wedging login — and the caller is what
/// decides that a line-ended prompt counts only while nothing has followed it.
fn is_login_prompt(s: &str) -> bool {
    let trimmed = s.trim_end();
    let tail = trimmed
        .rsplit('\n')
        .next()
        .unwrap_or(trimmed)
        .trim_end()
        .to_ascii_lowercase();
    tail.ends_with("login:")
        || tail.ends_with("your call:")
        || tail.ends_with("enter your call")
        || tail.ends_with("callsign:")
}

/// How many corroborating voices one spot carries. A memory ceiling, nothing more:
/// a busy DX in a pileup is re-spotted by every skimmer that hears it, and without a
/// bound one row's `corroborators` would grow to the size of the skimmer network.
/// Which voices survive it is [`VoiceRank`]'s job, never arrival order — see
/// [`SpotBuffer::push_at_ranked`].
pub const CORROBORATOR_CAP: usize = 8;

/// Ranks one spotter callsign as ADMISSION EVIDENCE, higher = keep first, for the
/// moment [`CORROBORATOR_CAP`] forces a choice. Called as `rank(spotter, freq_khz)`.
///
/// The buffer owns no geography — the consumer that knows where the operator is
/// installs this at the push site (`spotter_evidence_rank` in src-tauri). It exists
/// because the cap is not a neutral trim: the Needed board admits a spot on whether
/// SOMEONE NEAR THE OPERATOR heard it, so evicting the near voice deletes the very
/// evidence the row is judged on, and the row then fails a gate it should pass.
///
/// The spot's FREQUENCY is passed because "near enough to count" is a per-band
/// question and the consumer's gates ask it at different scales (2026-08-05: a
/// band-blind rank took the widest radius, so on 6 m the cap filled with voices
/// ranked as evidence that the 6 m gate could not count, and evicted the ones it
/// could — see `spotter_evidence_rank`). The buffer still owns no band plan; it only
/// hands over the frequency already on the spot.
pub type VoiceRank = fn(&str, f64) -> u8;

/// The ranking for a consumer that has no locality question to ask: every voice equal,
/// so the cap falls back to arrival order. What [`SpotBuffer::push`]/[`SpotBuffer::push_at`]
/// use.
pub fn flat_voice_rank(_spotter: &str, _freq_khz: f64) -> u8 {
    0
}

/// A buffer of recent spots, deduped by (DX callsign, ~frequency) so a station
/// spotted on CW *and* SSB keeps BOTH opportunities (a single dedup-by-call would
/// let the high-rate RBN CW firehose overwrite the rarer human SSB entry). Retention
/// is AGE-based (`max_age`) so sparse sources survive the need-scorer's read window
/// regardless of how fast the firehose churns; `cap` is only a memory safety ceiling.
/// Thread-safety is the caller's (wrap in a Mutex).
#[derive(Debug, Clone)]
pub struct SpotBuffer {
    /// Oldest first, by [`Held::age`].
    spots: VecDeque<Held>,
    cap: usize,
    /// Spots older than this are dropped on push. Set ≥ the consumer's read window
    /// (`get_need_alerts` reads 900 s) so the read never misses a still-valid spot.
    max_age: Duration,
    /// See [`revision`](Self::revision).
    revision: Arc<AtomicU64>,
}

/// Two spots of one call this close together are one station (see [`SpotBuffer::push_at_ranked`]).
pub const MERGE_KHZ: f64 = 2.0;

/// One row of a [`SpotBuffer`].
#[derive(Debug, Clone)]
struct Held {
    /// When the spot came in.
    at: Instant,
    /// How old it already was then: zero for a live spot. Kept beside `at` rather than taken off
    /// it, because Windows has no `Instant` from before the computer started.
    older: Duration,
    /// When this station was last spotted LIVE here, and the Unix time stamped on that spot.
    /// `None` when a node was asked for it and no live spot of it has come.
    live: Option<(Instant, u64)>,
    spot: ClusterSpot,
}

impl Held {
    fn age(&self, now: Instant) -> Duration {
        now.saturating_duration_since(self.at) + self.older
    }
}

impl SpotBuffer {
    pub fn new(cap: usize) -> Self {
        Self {
            spots: VecDeque::new(),
            cap: cap.max(1),
            max_age: Duration::from_secs(1200),
            revision: Arc::default(),
        }
    }
    /// Moves on each time the spots change: a station spotted, or spotted again by someone else,
    /// elsewhere or later by the spot's own time, and a [`clear`](Self::clear). NOT when a second
    /// node relays a spot already held, and not as spots grow old. 0 until the first. A window
    /// reads the spots again when it moves; the handle reads it without this buffer's lock.
    pub fn revision(&self) -> Arc<AtomicU64> {
        self.revision.clone()
    }
    fn changed(&self) {
        self.revision.fetch_add(1, Ordering::Relaxed);
    }
    /// Forget every spot. Never by assigning a new buffer, whose revision no one would be reading.
    pub fn clear(&mut self) {
        if !self.spots.is_empty() {
            self.spots.clear();
            self.changed();
        }
    }
    /// Add a spot stamped now; a prior spot of the same DX call is replaced.
    /// Corroborators past [`CORROBORATOR_CAP`] fall in arrival order — a consumer
    /// with a locality gate must use [`push_ranked`](Self::push_ranked) instead.
    pub fn push(&mut self, spot: ClusterSpot) {
        self.push_ranked(spot, flat_voice_rank);
    }
    /// As [`push`](Self::push), with the [`VoiceRank`] that decides which voices
    /// survive [`CORROBORATOR_CAP`].
    pub fn push_ranked(&mut self, mut spot: ClusterSpot, rank: VoiceRank) {
        if spot.received_unix == 0 {
            spot.received_unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
        }
        self.push_at_ranked(Instant::now(), spot, rank);
    }
    /// As [`push`](Self::push) with an explicit timestamp (for tests).
    pub fn push_at(&mut self, at: Instant, spot: ClusterSpot) {
        self.push_at_ranked(at, spot, flat_voice_rank);
    }
    /// As [`push_at`](Self::push_at) with an explicit [`VoiceRank`] — the full form
    /// both the live feeds and the tests go through.
    pub fn push_at_ranked(&mut self, at: Instant, mut spot: ClusterSpot, rank: VoiceRank) {
        // Same-station key: same call AND within MERGE_KHZ of each other. A 1 kHz ROUNDED
        // key split two skimmers' small calibration disagreement about ONE CW carrier
        // (e.g. 50313.4 vs 50313.6 → buckets 50313 vs 50314) into two single-voice rows that
        // each failed the VHF ≥2-near-spotter gate, suppressing a genuinely corroborated
        // opening. A proximity WINDOW has no bucket boundary to straddle, and since it only
        // ever matches the SAME call it can never merge two different stations; CW (band
        // bottom) and SSB (band top) of one call are hundreds of kHz apart, so they stay
        // distinct rows as before.
        let dx = spot.dx_call.clone();
        let fk = spot.freq_khz;
        let same = move |s: &ClusterSpot| s.dx_call == dx && (s.freq_khz - fk).abs() <= MERGE_KHZ;
        // Carry the replaced spot's spotter (and ITS corroborators) forward —
        // "who else reported this DX" is the multi-endpoint evidence the VHF
        // gate needs; plain replacement silently reduced every DX to one voice.
        // ONE pass, not two. This runs on the inbound RBN firehose (CW + digital skimmers +
        // every human node into this one buffer), so a separate `find` followed by a `retain`
        // meant TWO full scans of the deque with a String compare per element for EVERY
        // arriving spot — at the buffer's occupancy that is the hottest loop in the app.
        // Carry the superseded row's spotter (and ITS corroborators) forward: "who else
        // reported this DX" is the multi-endpoint evidence the VHF gate needs, and plain
        // replacement silently reduced every DX to one voice. Only the FIRST match is carried,
        // exactly as the `find` did.
        let mut carried: Option<Vec<String>> = None;
        // Rows this spot replaces, and whether one of them said all it says.
        let (mut replaced, mut said) = (0, false);
        self.spots.retain(|Held { spot: s, .. }| {
            if !same(s) {
                return true;
            }
            replaced += 1;
            said |= s.spotter == spot.spotter
                && s.freq_khz == spot.freq_khz
                && s.comment == spot.comment
                && s.time_utc == spot.time_utc
                && s.rbn == spot.rbn;
            if carried.is_none() {
                carried = Some(
                    s.corroborators
                        .iter()
                        .cloned()
                        .chain(std::iter::once(s.spotter.clone()))
                        .collect(),
                );
            }
            false
        });
        if let Some(old) = carried {
            let mut set: Vec<String> = old
                .into_iter()
                .filter(|c| {
                    !c.eq_ignore_ascii_case(&spot.spotter)
                        && !spot.corroborators.iter().any(|x| x.eq_ignore_ascii_case(c))
                })
                .collect();
            spot.corroborators.append(&mut set);
            // WHICH voices the cap keeps is the whole point (operator 2026-08-05, "I would
            // want spots to show up for almost all those spotted in the US"). The carried
            // list runs oldest-first with the just-superseded spotter appended LAST, so a
            // plain `truncate` kept the EIGHT OLDEST and deleted the newest voice every
            // time. Once eight foreign skimmers were banked, a North-American spotter
            // survived only while it was the newest row's `spotter` field — the next
            // foreign spot demoted it into the carried list at position 9 and dropped it.
            // That is a false NEGATIVE on exactly the busy pileup where a local spotter
            // matters most: the row is admitted on whether anyone near the operator heard
            // it, so evicting the near voice deletes the evidence and closes the gate.
            //
            // Rank first, then trim: `sort_by_key` is STABLE, so voices of equal rank keep
            // their arrival order and a flat ranking is bit-identical to the old trim.
            if spot.corroborators.len() > CORROBORATOR_CAP {
                spot.corroborators
                    .sort_by_key(|c| std::cmp::Reverse(rank(c, fk)));
                spot.corroborators.truncate(CORROBORATOR_CAP);
            }
        }
        self.spots.push_back(Held {
            at,
            older: Duration::ZERO,
            live: Some((at, spot.received_unix)),
            spot,
        });
        if replaced != 1 || !said {
            self.changed();
        }
        // Age-based retention is PRIMARY: drop spots older than `max_age` so a sparse
        // source (human SSB) survives the read window even while the RBN firehose floods.
        while let Some(held) = self.spots.front() {
            if held.age(at) > self.max_age {
                self.spots.pop_front();
            } else {
                break;
            }
        }
        // Count ceiling: a pure MEMORY safety net. The deque is ordered by ascending
        // last-seen time (a re-spotted station moves to the back), so pop_front here would
        // evict the OLDEST-last-seen rows — exactly the rare, single-spotted DX the board
        // exists to surface. The cap is therefore sized (Default) above the worst-case
        // distinct-in-window row count so this never bites while a spot is still in the read
        // window; age trimming above is what actually bounds retention.
        while self.spots.len() > self.cap {
            self.spots.pop_front();
        }
    }
    /// Add a spot a node was asked for ([`recent`]), made `age` ago. It stands in the lists by its
    /// own age and never as a live spot:
    /// - older than the buffer keeps, it is dropped;
    /// - beside a row of the same station that is as new or newer it changes nothing of that row,
    ///   and its spotter, when it is another one, joins the row's corroborators (a live row counts
    ///   as newer up to a minute after it, since `age` is only known to the minute; of two past
    ///   spots of one age, the one added last is the newer);
    /// - it takes the place of an older row, as a live spot does, but the row still says when the
    ///   station was last spotted live ([`live_within`](Self::live_within)).
    pub fn push_past(&mut self, spot: ClusterSpot, age: Duration, rank: VoiceRank) {
        self.push_past_at(Instant::now(), unix_now() as u64, spot, age, rank);
    }
    fn push_past_at(
        &mut self,
        now: Instant,
        now_unix: u64,
        mut spot: ClusterSpot,
        age: Duration,
        rank: VoiceRank,
    ) {
        let full = self.spots.len() >= self.cap;
        if age > self.max_age || full && self.spots.front().is_some_and(|h| h.age(now) <= age) {
            return;
        }
        let same = |h: &Held| {
            h.spot.dx_call == spot.dx_call && (h.spot.freq_khz - spot.freq_khz).abs() <= MERGE_KHZ
        };
        // The newest row of the station: the rows run oldest first.
        if let Some(row) = self.spots.iter_mut().rev().find(|h| same(h)) {
            let stands = match row.live {
                Some(_) => row.age(now) <= age + Duration::from_secs(60),
                None => row.age(now) < age,
            };
            if stands {
                let row = &mut row.spot;
                let known = std::iter::once(&row.spotter)
                    .chain(&row.corroborators)
                    .any(|v| v.eq_ignore_ascii_case(&spot.spotter));
                if !known {
                    row.corroborators.push(spot.spotter);
                    if row.corroborators.len() > CORROBORATOR_CAP {
                        let khz = row.freq_khz;
                        row.corroborators
                            .sort_by_key(|c| std::cmp::Reverse(rank(c, khz)));
                        row.corroborators.truncate(CORROBORATOR_CAP);
                    }
                    self.changed();
                }
                return;
            }
        }
        let live = self
            .spots
            .iter()
            .filter(|h| same(h))
            .filter_map(|h| h.live)
            .max();
        spot.received_unix = now_unix.saturating_sub(age.as_secs());
        // Replace, carry the voices and trim as for a live spot, then put the row where its age
        // belongs.
        self.push_at_ranked(now, spot, rank);
        if let Some(mut row) = self.spots.pop_back() {
            row.older = age;
            row.live = live;
            let place = self.spots.partition_point(|h| h.age(now) >= age);
            self.spots.insert(place, row);
        }
    }
    /// Spots that came in live, no older than `max_age` as of `now`, each with the time of its
    /// last live spot: for what may act on a spot as news. [`recent_within`](Self::recent_within)
    /// also has those a node was asked for.
    pub fn live_within(&self, now: Instant, max_age: Duration) -> Vec<ClusterSpot> {
        self.live_rows()
            .filter(|h| h.age(now) <= max_age)
            .map(|h| h.spot)
            .collect()
    }
    /// A copy of this buffer as it would be had no node been asked for spots.
    pub fn live_only(&self) -> Self {
        let mut spots: Vec<Held> = self.live_rows().collect();
        spots.sort_by_key(|h| h.at);
        Self {
            spots: spots.into(),
            cap: self.cap,
            max_age: self.max_age,
            revision: Arc::default(),
        }
    }
    fn live_rows(&self) -> impl Iterator<Item = Held> + '_ {
        self.spots.iter().filter_map(|h| {
            let (at, received_unix) = h.live?;
            Some(Held {
                at,
                older: Duration::ZERO,
                live: h.live,
                spot: ClusterSpot {
                    received_unix,
                    ..h.spot.clone()
                },
            })
        })
    }
    /// The spots a node was asked for, no older than `max_age` as of `now`, of stations no live
    /// spot has named: the rest of [`recent_within`](Self::recent_within) beside
    /// [`live_within`](Self::live_within).
    pub fn past_within(&self, now: Instant, max_age: Duration) -> Vec<ClusterSpot> {
        self.spots
            .iter()
            .filter(|h| h.live.is_none() && h.age(now) <= max_age)
            .map(|h| h.spot.clone())
            .collect()
    }
    /// All buffered spots (ignores age).
    pub fn recent(&self) -> Vec<ClusterSpot> {
        self.spots.iter().map(|h| h.spot.clone()).collect()
    }
    /// Spots no older than `max_age` as of `now` — "heard now" means recent, so a
    /// DXpedition spotted once hours ago doesn't keep ringing the bell.
    pub fn recent_within(&self, now: Instant, max_age: Duration) -> Vec<ClusterSpot> {
        self.spots
            .iter()
            .filter(|h| h.age(now) <= max_age)
            .map(|h| h.spot.clone())
            .collect()
    }
    pub fn len(&self) -> usize {
        self.spots.len()
    }
    pub fn is_empty(&self) -> bool {
        self.spots.is_empty()
    }
}

impl Default for SpotBuffer {
    fn default() -> Self {
        // Sized ABOVE the worst-case distinct (call, freq) rows in the read window so the
        // count-cap never evicts inside it. A CQWW-weekend RBN aggregate (CW + digital
        // skimmers + every human node into this ONE buffer) can far exceed the old ~300
        // calls/min premise; at ~30k rows the cap is a pure memory net (~8 MB), and the
        // 20-min age trim does the real retention work.
        Self::new(30000)
    }
}

/// What happened inside one [`pump`] session — what [`run`] needs, once the session is over, to
/// say what the attempt came to.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct Session {
    /// The node sent at least one byte. Separates a node that never spoke from one that spoke
    /// and never prompted — different faults, and the operator is told which.
    heard: bool,
    /// A login was answered and the session then proved itself — see [`SESSION_PROOF`].
    proved: bool,
}

/// The two clocks a [`pump`] session runs on. Arguments rather than constants only so a test
/// can run them in milliseconds; [`run`] always passes [`LIVE_TIMING`].
#[derive(Debug, Clone, Copy)]
struct SessionTiming {
    /// See [`GREETING_DEADLINE`].
    greeting_deadline: Duration,
    /// See [`SESSION_PROOF`].
    proof_after: Duration,
}

/// The timing every live session runs on.
const LIVE_TIMING: SessionTiming = SessionTiming {
    greeting_deadline: GREETING_DEADLINE,
    proof_after: SESSION_PROOF,
};

/// Drive a [`ClusterSession`] over a connected duplex until EOF, `stop`, or a peer that
/// never speaks (see `greeting_deadline`). Pure over any Read/Write, so it's unit-testable
/// without a socket — including the silent peer, which is the one case a live socket makes
/// hardest to reproduce.
///
/// Returns what the session amounted to. An I/O error ends a session exactly as EOF does:
/// `run` never told the two apart, and what it does need — whether the node spoke, whether a
/// login held — is what the session saw BEFORE the error, which an `Err` would have thrown
/// away. `on_proved` is called once, the moment a logged-in session proves itself, while it
/// is still up: a working session can last for days, and that is too long to wait to say so.
// One private caller, and every parameter is a distinct collaborator rather than a bag of
// options — grouping them into a struct would hide the wiring this function exists to show.
#[allow(clippy::too_many_arguments)]
fn pump<R: Read, W: Write>(
    mut reader: R,
    mut writer: W,
    call: &str,
    on_spot: &mut dyn FnMut(&ClusterSpot),
    stop: &AtomicBool,
    connected: &AtomicBool,
    outbox: &Mutex<VecDeque<String>>,
    timing: SessionTiming,
    on_proved: &mut dyn FnMut(),
    mut asking: Option<&mut recent::Asking<'_, '_>>,
) -> Session {
    let mut session = ClusterSession::new(call);
    let mut buf = [0u8; 4096];
    let opened = Instant::now();
    let mut trace = Session::default();
    // When the LATEST login prompt was answered. A node that refuses a call commonly asks again,
    // and an answer it asked for again was not accepted — so every answer restarts the clock.
    let mut answered: Option<Instant> = None;
    let mut prove = |trace: &mut Session| {
        if !trace.proved {
            trace.proved = true;
            on_proved();
        }
    };
    loop {
        if stop.load(Ordering::Relaxed) {
            return trace;
        }
        // THE HANDSHAKE DEADLINE, and the whole of it: until a login prompt has been ANSWERED,
        // the session has until `greeting_deadline` to get there — see [`GREETING_DEADLINE`].
        // Checked on every pass rather than only on a read timeout, so a node that chats without
        // ever prompting is bounded too. After the answer nothing here ends a session, which is
        // what keeps "a quiet band drops the session" unrepresentable rather than merely guarded:
        // a logged-in session on a dead band legitimately sends nothing for hours.
        if answered.is_none() && opened.elapsed() >= timing.greeting_deadline {
            return trace;
        }
        // Checked on every wake-up, which the live socket's read timeout guarantees even on a
        // silent session. An observation only: nothing here ends a session.
        if answered.is_some_and(|at| at.elapsed() >= timing.proof_after) {
            prove(&mut trace);
        }
        // Flush any operator-queued outbound commands (e.g. a posted DX spot),
        // but ONLY after login: the callsign must reach the node first, or it
        // reads our `DX …` line as the login response and rejects it. Until then
        // the commands stay queued (and survive to the next connection). Drained
        // every iteration — the live socket's read timeout wakes the loop even
        // when no bytes arrive, so a queued spot goes out within that window.
        if session.logged_in {
            // Copy out then release the lock: never hold it across the socket write.
            let queued: Vec<String> = {
                let mut q = outbox.lock().unwrap_or_else(|e| e.into_inner());
                q.drain(..).collect()
            };
            for line in queued {
                if writer.write_all(line.as_bytes()).is_err() {
                    return trace;
                }
            }
        }
        // The one question a session asks, and only of a node that has taken the login.
        if asking.as_mut().is_some_and(|a| a.poll(Instant::now()))
            && writer.write_all(recent::ASK.as_bytes()).is_err()
        {
            return trace;
        }
        let n = match reader.read(&mut buf) {
            Ok(0) => return trace, // connection closed
            Ok(n) => n,
            // A read timeout lets the loop re-check `stop` (the live socket sets one).
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                // On a peer that never speaks this timeout is the ONLY thing that ever fires, so
                // the loop would spin here for the life of the process. The deadline at the top
                // is what ends it, and hands the session back to `run`'s reconnect backoff.
                continue;
            }
            Err(_) => return trace,
        };
        trace.heard = true;
        let chunk = String::from_utf8_lossy(&buf[..n]);
        for action in session.feed(&chunk) {
            match action {
                Action::Send(s) => {
                    if writer.write_all(s.as_bytes()).is_err() {
                        return trace;
                    }
                    // The login prompt was answered — the session is genuinely up.
                    // (NOT on bare TCP-establish: a host that prompts and rejects
                    // must not read as "connected" before we've even logged in.)
                    connected.store(true, Ordering::Relaxed);
                    answered = Some(Instant::now());
                }
                Action::Spot(sp) => {
                    // An old spot that the answer writes in the live form is not news.
                    let past = asking
                        .as_mut()
                        .is_some_and(|a| a.took_as_past(&sp, Instant::now()));
                    if !past {
                        on_spot(&sp);
                    }
                    // A spot proves a login only once one was answered: a `DX de` line in a
                    // banner says nothing about whether the node will take our call.
                    if answered.is_some() {
                        prove(&mut trace);
                        if let Some(a) = asking.as_mut() {
                            a.live_spot(&sp, unix_now(), Instant::now());
                        }
                    }
                }
                Action::Prompt(node_unix) => {
                    if let Some(a) = asking.as_mut() {
                        a.prompted(node_unix, Instant::now());
                    }
                }
                Action::Past(sp, made_unix) => {
                    if let Some(a) = asking.as_mut() {
                        a.line(&sp, made_unix, Instant::now());
                    }
                }
            }
        }
    }
}

/// This computer's clock, Unix seconds.
fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

impl Session {
    /// What a finished session came to, or `None` when there is nothing left to report: a
    /// session that proved itself already said so, through `on_proved`, while it was up.
    /// `logged_in` is whether a login prompt was answered.
    fn outcome(self, logged_in: bool) -> Option<Outcome> {
        if self.proved {
            None
        } else if logged_in {
            Some(Outcome::DroppedAfterLogin)
        } else if self.heard {
            Some(Outcome::NoPrompt)
        } else {
            Some(Outcome::NoGreeting)
        }
    }
}

/// Connect to a DX cluster / RBN telnet `addr` ("host:port"), log in with `call`,
/// and call `on_spot` for each parsed spot, reconnecting with backoff until
/// `stop` is set. The thin live-socket wrapper around [`pump`] (which holds the
/// tested logic). `connected` mirrors the session state (true while a TCP session
/// is up) so the UI can tell "connected but quiet" from "can't connect" — a
/// spotless session previously read as an indistinguishable-from-broken "waiting".
///
/// `on_attempt` is told what EVERY attempt came to — see [`Outcome`] — and a working session
/// is reported the moment it proves itself rather than when it ends. Nothing is filtered here:
/// the connection log keeps its own repeat filter ([`LogFilter`]), and a node pool needs every
/// failure to count them. Two things are never reported, because neither says anything about
/// the node: an attempt that `stop` cut short (the operator's save, or a pool that no longer
/// wants this node), and a socket this process could not duplicate.
///
/// Nothing is asked of the node: this is how the skimmer feeds run. A human node's feed is
/// [`run_catching_up`].
pub fn run(
    addr: &str,
    call: &str,
    on_spot: impl FnMut(&ClusterSpot),
    stop: &AtomicBool,
    connected: &AtomicBool,
    outbox: &Mutex<VecDeque<String>>,
    on_attempt: impl FnMut(&Outcome),
) {
    run_catching_up(
        addr, call, on_spot, stop, connected, outbox, on_attempt, None,
    );
}

/// [`run`], and once a node has taken the login, ask it for the spots it already holds, as
/// `catch_up` says ([`recent`]).
#[allow(clippy::too_many_arguments)]
pub fn run_catching_up(
    addr: &str,
    call: &str,
    mut on_spot: impl FnMut(&ClusterSpot),
    stop: &AtomicBool,
    connected: &AtomicBool,
    outbox: &Mutex<VecDeque<String>>,
    mut on_attempt: impl FnMut(&Outcome),
    mut catch_up: Option<recent::CatchUp<'_>>,
) {
    let mut backoff = BACKOFF_BASE;
    while !stop.load(Ordering::Relaxed) {
        let started = Instant::now();
        let (attempt, outcome) = match connect(addr) {
            Ok(stream) => match stream.try_clone() {
                Ok(reader) => {
                    // `connected` flips true inside pump when the login prompt is
                    // ANSWERED (not on bare TCP-establish), and clears on session end.
                    let mut asking = catch_up.as_mut().map(|c| recent::Asking::new(addr, c));
                    let session = pump(
                        reader,
                        stream,
                        call,
                        &mut on_spot,
                        stop,
                        connected,
                        outbox,
                        LIVE_TIMING,
                        &mut || on_attempt(&Outcome::LoggedIn),
                        asking.as_mut(),
                    );
                    if let Some(asking) = asking {
                        asking.ended(Instant::now());
                    }
                    // `connected` is true here iff a login prompt was ANSWERED — pump only
                    // ever sets it and this is the only place it is cleared, so the swap
                    // both reads the outcome and does the clearing.
                    let logged_in = connected.swap(false, Ordering::Relaxed);
                    let attempt = if logged_in {
                        Attempt::LoggedIn
                    } else {
                        Attempt::NoLogin
                    };
                    (attempt, session.outcome(logged_in))
                }
                Err(_) => (Attempt::Unreachable, None),
            },
            Err(why) => (Attempt::Unreachable, Some(Outcome::Unreachable(why))),
        };
        if let Some(outcome) = outcome {
            if !stop.load(Ordering::Relaxed) {
                on_attempt(&outcome);
            }
        }
        backoff = next_backoff(backoff, started.elapsed(), attempt);
        if !sleep_interruptible(backoff, stop) {
            return;
        }
    }
}

/// Sleep `dur` in 100 ms steps, returning false early if `stop` is set.
fn sleep_interruptible(dur: Duration, stop: &AtomicBool) -> bool {
    let steps = (dur.as_millis() / 100).max(1);
    for _ in 0..steps {
        if stop.load(Ordering::Relaxed) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    true
}

/// What one attempt to reach a node came to, as [`run`] reports it through `on_attempt`: the
/// evidence a node is judged working or failing on, and what the connection log says.
///
/// **Silence is never an outcome.** A logged-in session on a dead band sends nothing for hours
/// and never returns from [`pump`], so it produces no report at all — which is what keeps a
/// quiet band from ever counting against a node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// No session at all: the name did not resolve, or every address refused, was unreachable
    /// or timed out. The text is [`connect`]'s, and names the node and every address tried.
    Unreachable(String),
    /// The node accepted the connection and sent nothing at all before [`GREETING_DEADLINE`],
    /// or closed without a byte. ve7cc.net:23 was measured in exactly this state.
    NoGreeting,
    /// The node sent something, but never a login prompt.
    NoPrompt,
    /// A login prompt was answered, and the session ended before it proved itself: a call the
    /// node refused, a node that disconnects a second session on the same call, a node at its
    /// connection limit. Answering the prompt is not the node accepting the login — nothing
    /// reads its reply — so a login only counts once it has lasted.
    DroppedAfterLogin,
    /// A login prompt was answered and the session proved itself: it delivered a spot, or
    /// stayed up for [`SESSION_PROOF`]. Reported the moment that is true, while the session is
    /// still up, and once per session.
    LoggedIn,
}

/// The connection log's view of one feed's attempts: which of them are worth a line.
///
/// The log is a small ring shared with every other connector, and a node that is down the same
/// way for an hour is one fact, not sixty. So a failure is written when it differs from the
/// last one written, and only a session that proved itself makes the next failure news again —
/// never a bare TCP connect, which a mute node succeeds at on every retry.
#[derive(Debug, Default)]
pub struct LogFilter {
    last: Option<String>,
}

impl LogFilter {
    /// The log line for `outcome` on `addr`, or `None` when there is nothing to write.
    pub fn line(&mut self, addr: &str, outcome: &Outcome) -> Option<String> {
        let line = match outcome {
            Outcome::LoggedIn => {
                self.last = None;
                return None;
            }
            Outcome::Unreachable(why) => why.clone(),
            // Both prompt failures keep the words "never sent a login prompt": that is the
            // sentence the changelog tells operators to look for.
            Outcome::NoGreeting => {
                format!("{addr} accepted the connection but never sent a login prompt (it sent nothing at all)")
            }
            Outcome::NoPrompt => format!("{addr} answered but never sent a login prompt"),
            Outcome::DroppedAfterLogin => {
                format!("{addr} ended the session straight after the login")
            }
        };
        if self.last.as_deref() == Some(line.as_str()) {
            return None;
        }
        self.last = Some(line.clone());
        Some(line)
    }
}

/// What one pass through [`run`]'s loop came to — the input to [`next_backoff`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Attempt {
    /// A login prompt was answered: a real session happened, however long it lasted.
    LoggedIn,
    /// TCP was accepted but no login prompt was ever answered — the node spent a session
    /// on us and gave nothing back (a mute node, cut by [`GREETING_DEADLINE`]).
    NoLogin,
    /// No session at all: every address refused, was unreachable, or timed out.
    Unreachable,
}

/// The first reconnect wait, and the wait after a session that proved the node works.
const BACKOFF_BASE: Duration = Duration::from_secs(2);
/// The ceiling for a node that refuses or can't be reached, or drops a login at once.
const BACKOFF_MAX: Duration = Duration::from_secs(60);
/// The ceiling for a node that accepts the connection and never prompts for a login.
const NO_LOGIN_BACKOFF_MAX: Duration = Duration::from_secs(600);

/// The wait before the next attempt, given the last wait, how long the attempt took, and
/// what it came to.
///
/// **Only a login that lasted resets the wait — never time alone.** The reset used to ask
/// only "did the attempt take over ten seconds?", and two failures take that long without
/// ever logging in: a mute node held to [`GREETING_DEADLINE`], and two silently-dropping
/// addresses at [`CONNECT_TIMEOUT`] each. Both went straight back to a 2 s wait, so a mute
/// node was dialled ~110 times an hour from every install.
fn next_backoff(prev: Duration, took: Duration, outcome: Attempt) -> Duration {
    match outcome {
        Attempt::LoggedIn if took > Duration::from_secs(10) => BACKOFF_BASE,
        // A login dropped at once (a rejected or unregistered call), or no session at all.
        // A refusal costs the node nothing and the usual cause is our own network, so this
        // keeps the one-minute ceiling and recovers quickly when the network returns.
        Attempt::LoggedIn | Attempt::Unreachable => (prev * 2).min(BACKOFF_MAX),
        // Every try spends one of the node's sessions for nothing, so wait far longer.
        Attempt::NoLogin => (prev * 2).min(NO_LOGIN_BACKOFF_MAX),
    }
}

/// How long ONE resolved address gets to answer.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

/// How long a node has to ASK FOR THE CALLSIGN before the session is abandoned to [`run`]'s
/// reconnect backoff. A HANDSHAKE deadline, and only that: it is disarmed the moment a login
/// prompt is answered, and an established session is never bounded by time.
///
/// This bounds two kinds of socket, both measured on real nodes, and both of which used to hold
/// their slot for the life of the process — no outcome, so nothing could even skip them:
/// - **accepts and never speaks.** `ve7cc.net:23`, a SHIPPED default node, was measured in
///   exactly that state: connection accepted, not one byte in 22 seconds.
/// - **speaks and never prompts.** Every read then returns data or times out, so [`pump`] spins
///   forever. Bounding only the first byte left this one open, which is how a node that greets
///   and stops could not be told from a working one.
///
/// **Measured, not guessed.** Every reachable node checked on 2026-09-17 sent its whole greeting,
/// prompt included, inside the first read (0.04–0.17 s to the first byte), and DXSpider's own
/// server-side login timeout is 60 s. 30 s therefore sits far above any healthy handshake and
/// well inside the node's own limit.
///
/// ⚠️ What it still does NOT bound: a node that answers a prompt and then RE-PROMPTS for ever.
/// That has answered, so the deadline is off, and it never proves itself either (each answer
/// restarts [`SESSION_PROOF`]), so it reports nothing at all. No node has been seen doing it.
const GREETING_DEADLINE: Duration = Duration::from_secs(30);

/// How long a logged-in session must stay up, with no spot, to count as working — see
/// [`Outcome::LoggedIn`]. An OBSERVATION, never a deadline: nothing ends a session on it.
///
/// Above DXSpider's 60 s login timeout (see [`GREETING_DEADLINE`]) on purpose: a node that has
/// not accepted a login may hold the socket until a timer like that runs out, and a proof set at
/// the same 60 s would race the close and could call a refused login working. Most working
/// sessions prove themselves long before this anyway, with their first spot.
const SESSION_PROOF: Duration = Duration::from_secs(90);

/// The socket read timeout — not a protocol deadline, it just wakes the pump loop
/// often enough to observe `stop`.
const READ_TIMEOUT: Duration = Duration::from_secs(2);

/// Resolve `addr` ("host:port") and connect to the first address that answers.
///
/// The error names the host AND every address tried, because those are different
/// operator problems: a node that is genuinely down reads nothing like a box that
/// cannot route to the address its own resolver handed back first.
fn connect(addr: &str) -> Result<TcpStream, String> {
    let addrs: Vec<SocketAddr> = addr
        .to_socket_addrs()
        .map_err(|e| format!("cannot resolve {addr}: {e}"))?
        .collect();
    connect_any(&addrs, CONNECT_TIMEOUT).map_err(|why| format!("cannot reach {addr}: {why}"))
}

/// Connect to the first of `addrs` that answers, each bounded by its OWN `timeout`.
///
/// A hostname commonly resolves to several addresses — typically an AAAA and an A for
/// the same node — and the resolver's order is not a statement about which one works.
/// Taking only the first reported a healthy node as dead on any box whose DNS answers
/// v6-first without a working v6 route: the AAAA connect failed and the A sitting right
/// behind it was never tried. So every address gets a turn, and failure is reported only
/// once they have ALL failed.
///
/// Split from [`connect`] so the multi-address path is testable without a resolver —
/// the resolver's answer for a real host is exactly what a test cannot pin down.
///
/// ⚠️ A returned stream proves only that something ACCEPTED a TCP connection on that
/// port. It is NOT evidence that a cluster node is there: `connected` stays false until
/// [`pump`] answers a login prompt, and nothing here may be used to claim otherwise.
fn connect_any(addrs: &[SocketAddr], timeout: Duration) -> Result<TcpStream, String> {
    if addrs.is_empty() {
        return Err("no addresses resolved".to_string());
    }
    let mut tried: Vec<String> = Vec::with_capacity(addrs.len());
    for sa in addrs {
        match TcpStream::connect_timeout(sa, timeout) {
            // A read timeout so the pump loop can periodically observe `stop`. If it
            // cannot be set this socket is unusable, so it counts as a failed address
            // rather than a returned stream the pump would then block forever on.
            Ok(stream) => match stream.set_read_timeout(Some(READ_TIMEOUT)) {
                Ok(()) => return Ok(stream),
                Err(e) => tried.push(format!("{sa}: {e}")),
            },
            Err(e) => tried.push(format!("{sa}: {e}")),
        }
    }
    Err(tried.join("; "))
}

#[cfg(test)]
mod proptests;

#[cfg(test)]
mod tests {
    use super::*;

    /// [`super::pump`] as a feed that asks nothing runs it.
    #[allow(clippy::too_many_arguments)]
    fn pump<R: Read, W: Write>(
        reader: R,
        writer: W,
        call: &str,
        on_spot: &mut dyn FnMut(&ClusterSpot),
        stop: &AtomicBool,
        connected: &AtomicBool,
        outbox: &Mutex<VecDeque<String>>,
        timing: SessionTiming,
        on_proved: &mut dyn FnMut(),
    ) -> Session {
        super::pump(
            reader, writer, call, on_spot, stop, connected, outbox, timing, on_proved, None,
        )
    }

    #[test]
    fn parses_a_canonical_dx_spider_line() {
        let s = parse_dx_spot("DX de W3LPL:     14025.0  UA9CDC       CW 599                1234Z")
            .unwrap();
        assert_eq!(s.spotter, "W3LPL");
        assert_eq!(s.dx_call, "UA9CDC");
        assert_eq!(s.freq_khz, 14025.0);
        assert_eq!(s.comment, "CW 599");
        assert_eq!(s.time_utc.as_deref(), Some("1234Z"));
        assert!((s.freq_mhz() - 14.025).abs() < 1e-9);
    }

    #[test]
    fn session_reanswers_a_login_reprompt() {
        // Some DXSpider/RBN hosts keep the socket open and prompt AGAIN after a
        // rejected/unregistered call. Answering only the first prompt wedged the
        // session forever (open TCP, no spots). The session must re-answer.
        let mut sess = ClusterSession::new("W9XYZ");
        let first = sess.feed("login: ");
        assert!(matches!(&first[..], [Action::Send(s)] if s == "W9XYZ\r\n"));
        // Server rejects and re-prompts.
        let again = sess.feed("\rsorry, unknown station\r\nlogin: ");
        assert!(
            matches!(&again[..], [Action::Send(s)] if s == "W9XYZ\r\n"),
            "re-prompt must be re-answered, got {again:?}"
        );
    }

    #[test]
    fn split_parses_pileup_conventions() {
        let mk = |comment: &str| ClusterSpot {
            spotter: "W3LPL".into(),
            dx_call: "3Y0J".into(),
            freq_khz: 14023.0,
            comment: comment.into(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: false,
        };
        assert_eq!(mk("CW UP 2").split_offset_khz(), Some(2.0));
        assert_eq!(mk("UP2 big pile").split_offset_khz(), Some(2.0));
        assert_eq!(mk("DN 1.5").split_offset_khz(), Some(-1.5));
        assert_eq!(
            mk("CW UP").split_offset_khz(),
            Some(1.0),
            "bare UP → +1 convention"
        );
        assert_eq!(mk("QSX 14025.5").split_offset_khz(), Some(2.5));
        assert_eq!(mk("loud in NJ").split_offset_khz(), None);
        assert_eq!(
            mk("UP 50").split_offset_khz(),
            None,
            "absurd explicit offset → stay simplex"
        );
        assert_eq!(
            mk("5UP9").split_offset_khz(),
            None,
            "report fragments don't parse"
        );
        assert_eq!(
            mk("U 2").split_offset_khz(),
            None,
            "single-letter U doesn't count"
        );
        assert_eq!(
            mk("59 D").split_offset_khz(),
            None,
            "single-letter D doesn't count"
        );
    }

    /// Comments as hams write them, on a spot at 14023.0 kHz, and the split each one gives.
    #[test]
    fn a_split_is_read_from_a_comment_as_hams_write_it() {
        let rows: &[(&str, Option<f64>)] = &[
            // A number standing before.
            ("5 up", Some(5.0)),
            ("CW 5 up", Some(5.0)),
            ("cw 5 UP", Some(5.0)),
            ("5 up nice sig", Some(5.0)),
            ("CW 2 dn", Some(-2.0)),
            ("SSB 5 down", Some(-5.0)),
            ("CW 1.5 up", Some(1.5)),
            ("CW 0.5 up", Some(0.5)),
            ("split 5 up", Some(5.0)),
            ("CW split 3 up", Some(3.0)),
            ("listening 5 up", Some(5.0)),
            ("lsn 2 up", Some(2.0)),
            ("QSX 5 up", Some(5.0)),
            ("big pile, 5 up", Some(5.0)),
            ("QRZ? 5 up", Some(5.0)),
            ("tnx 5 up", Some(5.0)),
            ("loud 5 up", Some(5.0)),
            ("CW 20 up", Some(20.0)),
            ("CW 5 up 599", Some(5.0)),
            ("CW 5 up 5nn", Some(5.0)),
            ("5 up 10", Some(10.0)),
            // Written together.
            ("5up", Some(5.0)),
            ("CW 5up", Some(5.0)),
            ("599 5up", Some(5.0)),
            ("CW 2dn", Some(-2.0)),
            ("SSB 5down", Some(-5.0)),
            ("nice sig in FL 5up", Some(5.0)),
            ("5-10up", Some(5.0)),
            ("CW UP5-10", Some(5.0)),
            ("CW DN2-4", Some(-2.0)),
            // A range.
            ("up 5-10", Some(5.0)),
            ("CW up 5-10 big pile", Some(5.0)),
            ("UP 2-5", Some(2.0)),
            ("UP 1-2", Some(1.0)),
            ("UP 1.5-3", Some(1.5)),
            ("dn 2-3", Some(-2.0)),
            ("5-10 up", Some(5.0)),
            ("CW 5-10 up", Some(5.0)),
            ("split 5-10 up", Some(5.0)),
            ("SSB 5-10 down", Some(-5.0)),
            ("UP 10-15", Some(10.0)),
            // Not the split: as today.
            ("599 up", Some(1.0)),
            ("CW 599 up", Some(1.0)),
            ("59 up", Some(1.0)),
            ("5-9 up", Some(1.0)),
            ("CW 5-9 up", Some(1.0)),
            ("up 5-9", Some(1.0)),
            ("tnx 73 up", Some(1.0)),
            ("73 up", Some(1.0)),
            ("73up", None),
            ("1430z up", Some(1.0)),
            ("1430 up", Some(1.0)),
            ("from 14 up", Some(1.0)),
            ("cq 14 up", Some(1.0)),
            ("CQ zone 14 up", Some(1.0)),
            ("cq 14up", None),
            ("ITU 8 up", Some(1.0)),
            ("599 14 up", Some(1.0)),
            ("5nn 14 up", Some(1.0)),
            ("nr 12 up", Some(1.0)),
            ("# 12 up", Some(1.0)),
            ("op 5 up", Some(1.0)),
            ("op 5 upstate", None),
            ("upstate NY", None),
            ("2 x up", Some(1.0)),
            ("2x up", Some(1.0)),
            ("3 el up", Some(1.0)),
            ("ant 3 up", Some(1.0)),
            ("EN52 up", Some(1.0)),
            ("JN5 up", Some(1.0)),
            ("EU-005 up", Some(1.0)),
            ("12/24 up", Some(1.0)),
            ("12-24 up", Some(1.0)),
            ("24-12 up", Some(1.0)),
            ("up 12-24", Some(1.0)),
            ("2026-12-24 up", Some(1.0)),
            ("14.028 up", Some(1.0)),
            ("CW 14.028 up", Some(1.0)),
            ("CW 7.2 up", Some(1.0)),
            ("up 14.025-14.030", Some(1.0)),
            ("up 14025-14030", Some(1.0)),
            ("up 025-030", Some(1.0)),
            ("05 up", Some(1.0)),
            ("CW 25 up", Some(1.0)),
            ("CW 50 up", Some(1.0)),
            ("50up", None),
            ("5 9 up", Some(1.0)),
            ("qrp 5 up", Some(1.0)),
            ("100w up", Some(1.0)),
            ("-5 up", Some(1.0)),
            ("inf up", Some(1.0)),
            ("up 10-5", Some(1.0)),
            ("up 5-10-15", Some(1.0)),
            ("5UP9", None),
            // In doubt, so as today although the ham may well mean 5.
            ("599 5 up", Some(1.0)),
            ("59 5 up", Some(1.0)),
            ("nice sig in FL 5 up", Some(1.0)),
            ("2-3 or 5 up", Some(1.0)),
            // Read rightly today, or not read: untouched.
            ("up 5", Some(5.0)),
            ("UP", Some(1.0)),
            ("CW UP 2", Some(2.0)),
            ("UP2 big pile", Some(2.0)),
            ("up 2 599", Some(2.0)),
            ("UP 5 to 10", Some(5.0)),
            ("up 5 - 10", Some(5.0)),
            ("CW DN 1.5", Some(-1.5)),
            ("down 2", Some(-2.0)),
            ("UP 50", None),
            ("UP 599", None),
            ("UP 5,", Some(1.0)),
            ("UP 5khz", Some(1.0)),
            ("UP 5+", Some(1.0)),
            ("UP 5/10", Some(1.0)),
            ("5 khz up", Some(1.0)),
            ("5k up", Some(1.0)),
            ("CW 5 up!", None),
            ("U 5", None),
            ("5 U", None),
            ("QSX 14025.5", Some(2.5)),
            ("QSX 14.028", None),
            ("QSX 14060", None),
            ("QSX 14028 up", Some(5.0)),
            ("split closed", None),
            ("simplex", None),
            ("no split", None),
            ("loud in NJ", None),
        ];
        let mut wrong = Vec::new();
        for (comment, want) in rows {
            let spot = ClusterSpot {
                spotter: "W3LPL".into(),
                dx_call: "3Y0J".into(),
                freq_khz: 14023.0,
                comment: (*comment).into(),
                time_utc: None,
                received_unix: 0,
                corroborators: Vec::new(),
                rbn: false,
            };
            let got = spot.split_offset_khz();
            if got != *want {
                wrong.push(format!("{comment:?}: read {got:?}, wanted {want:?}"));
            }
        }
        assert!(
            wrong.is_empty(),
            "{} wrong:\n{}",
            wrong.len(),
            wrong.join("\n")
        );
    }

    #[test]
    fn parses_an_rbn_ft8_line() {
        let s = parse_dx_spot("DX de KM3T-#:    14074.0  3Y0J         FT8  -6 dB  25 WPM  0312Z")
            .unwrap();
        assert_eq!(s.spotter, "KM3T-#");
        assert_eq!(s.dx_call, "3Y0J");
        assert_eq!(s.freq_khz, 14074.0);
        assert!(s.comment.contains("FT8"));
        assert_eq!(s.time_utc.as_deref(), Some("0312Z"));
    }

    #[test]
    fn is_rbn_rtty_trusts_the_leading_token_only_on_the_skimmer_wire() {
        // A real RBN RTTY-skimmer line: leading comment token is the mode.
        let mut s = parse_dx_spot("DX de W3LPL-#: 14085.0 DL1ABC RTTY 20 dB 0312Z").unwrap();
        s.rbn = true;
        assert!(s.is_rbn_rtty(), "rbn skimmer + leading RTTY → RTTY");
        // DOCTRINE: the SAME comment on a HUMAN cluster node (rbn=false) is untrusted
        // free-text — never promoted (this is the 21.074-CW-bug guard).
        s.rbn = false;
        assert!(
            !s.is_rbn_rtty(),
            "human free-text 'RTTY' must NOT be trusted"
        );
        // Other skimmer modes never read as RTTY.
        let mut cw = parse_dx_spot("DX de W3LPL-#: 14025.0 UA9CDC CW 599 0312Z").unwrap();
        cw.rbn = true;
        assert!(!cw.is_rbn_rtty(), "leading CW is not RTTY");
        let mut ft8 = parse_dx_spot("DX de KM3T-#: 14074.0 3Y0J FT8 -6 dB 0312Z").unwrap();
        ft8.rbn = true;
        assert!(!ft8.is_rbn_rtty(), "leading FT8 is not RTTY");
    }

    #[test]
    fn skimmer_mode_reads_the_specific_mode_from_the_skimmer_wire_only() {
        let ft8 = |rbn| {
            let mut s = parse_dx_spot("DX de KM3T-#: 14074.0 3Y0J FT8 -6 dB 0312Z").unwrap();
            s.rbn = rbn;
            s
        };
        assert_eq!(
            ft8(true).skimmer_mode(),
            Some("FT8"),
            "rbn wire: leading FT8 → FT8"
        );
        assert_eq!(
            ft8(false).skimmer_mode(),
            None,
            "human free-text mode is untrusted"
        );
        let mut cw = parse_dx_spot("DX de W3LPL-#: 14025.0 UA9CDC CW 599 0312Z").unwrap();
        cw.rbn = true;
        assert_eq!(cw.skimmer_mode(), Some("CW"));
        let mut rtty = parse_dx_spot("DX de W3LPL-#: 14085.0 DL1ABC RTTY 20 dB 0312Z").unwrap();
        rtty.rbn = true;
        assert_eq!(rtty.skimmer_mode(), Some("RTTY"));
        // A leading token that isn't a known mode → None (never a false mode).
        let mut noise = parse_dx_spot("DX de N4XX: 14200.0 EA8ABC UP 0312Z").unwrap();
        noise.rbn = true;
        assert_eq!(noise.skimmer_mode(), None);
    }

    #[test]
    fn a_voice_spot_never_carries_a_submode() {
        // The Phone cockpit's Spots pane keeps a row by `submode ?? mode` against the class
        // 'Phone', so a voice spot must reach it with no submode: a human node's "SSB" is
        // free text and untrusted, and no skimmer decodes a voice, so even a line flagged as
        // skimmer wire that leads with SSB, USB, LSB, AM or FM names no mode.
        let human = parse_dx_spot("DX de W1AW: 14205.0 EA8DX SSB 59 tnx 1234Z").unwrap();
        assert_eq!(human.skimmer_mode(), None, "a human node's SSB spot");
        for voice in ["SSB", "USB", "LSB", "AM", "FM"] {
            let mut s =
                parse_dx_spot(&format!("DX de W3LPL-#: 14205.0 EA8DX {voice} 59 1234Z")).unwrap();
            s.rbn = true;
            assert_eq!(s.skimmer_mode(), None, "{voice} is not a skimmer mode");
        }
    }

    #[test]
    fn rejects_non_spot_lines() {
        assert!(parse_dx_spot("Welcome to the DX cluster, W9XYZ").is_none());
        assert!(parse_dx_spot("WWV de W0MU <14>:   SFI=120, A=8, K=2").is_none());
        assert!(parse_dx_spot("To ALL de W1ABC: good morning").is_none());
        assert!(parse_dx_spot("").is_none());
    }

    #[test]
    fn multibyte_line_near_prefix_does_not_panic() {
        // A non-ASCII byte straddling index 6 used to panic the prefix range-slice
        // ("byte index 6 is not a char boundary"), killing the feed thread. These
        // must all just return None (not a spot).
        assert!(
            parse_dx_spot("AAAAAé").is_none(),
            "'é' straddles byte 6 — must not panic"
        );
        assert!(parse_dx_spot("┌─────┐ RBN welcome banner").is_none());
        assert!(parse_dx_spot("héllo node").is_none());
        // The same lines flowing through the incremental session must be safe too,
        // since every complete socket line (incl. pre-login banners) is parsed.
        let mut s = ClusterSession::new("W9XYZ");
        let acts = s.feed("AAAAAé\r\n┌─── welcome ───┐\r\n");
        assert!(acts.is_empty(), "banner lines emit no spots, no panic");
    }

    #[test]
    fn handles_a_missing_time_and_missing_comment() {
        let s = parse_dx_spot("DX de N1XX: 7005.0 JA1ABC").unwrap();
        assert_eq!(s.dx_call, "JA1ABC");
        assert_eq!(s.comment, "");
        assert!(s.time_utc.is_none());

        let s2 = parse_dx_spot("DX de n1xx: 7005.0 ja1abc nice sig").unwrap();
        assert_eq!(s2.spotter, "N1XX"); // case-insensitive prefix + uppercased
        assert_eq!(s2.dx_call, "JA1ABC");
        assert_eq!(s2.comment, "nice sig");
        assert!(s2.time_utc.is_none());
    }

    #[test]
    fn rejects_malformed_freq_or_missing_call() {
        assert!(parse_dx_spot("DX de W3LPL: not-a-freq UA9CDC CW").is_none());
        assert!(parse_dx_spot("DX de W3LPL: 14025.0").is_none()); // no dx call
        assert!(parse_dx_spot("DX de W3LPL: -5.0 UA9CDC").is_none()); // nonsensical freq
    }

    #[test]
    fn session_answers_the_login_prompt_then_emits_spots() {
        let mut s = ClusterSession::new("w9xyz");
        // Banner + prompt (no trailing newline) → send the (uppercased) callsign.
        assert_eq!(
            s.feed("RBN CW Skimmer\r\nPlease enter your call: "),
            vec![Action::Send("W9XYZ\r\n".to_string())]
        );
        // After login, spot lines parse; non-spot chatter is ignored.
        let acts = s.feed("Hello W9XYZ\r\nDX de KM3T-#: 14074.0 3Y0J FT8 -6 dB 0312Z\r\n");
        assert_eq!(acts.len(), 1);
        match &acts[0] {
            Action::Spot(sp) => assert_eq!(sp.dx_call, "3Y0J"),
            other => panic!("expected a spot, got {other:?}"),
        }
    }

    #[test]
    fn banner_text_mentioning_login_does_not_trigger_until_the_real_prompt() {
        let mut s = ClusterSession::new("W9XYZ");
        // A MOTD line that mentions "login" (newline-terminated) must NOT log in —
        // only the trailing prompt does.
        assert!(s.feed("Type HELP for login commands.\r\n").is_empty());
        // Still not logged in → the real trailing prompt now triggers it.
        assert_eq!(
            s.feed("login: "),
            vec![Action::Send("W9XYZ\r\n".to_string())]
        );
    }

    #[test]
    fn a_prompt_that_ends_the_greeting_is_answered_even_with_a_newline_after_it() {
        // MEASURED on a real node (k1ttt.net:7373, AR-Cluster, 2026-09-17): it greets with
        // "Please enter your call: " terminated by CR/LF and then says nothing at all. Answering
        // only a prompt left waiting at the END of the input meant Nexus never logged in there —
        // the prompt was drained as a complete line and the session sat open for good.
        let mut s = ClusterSession::new("W9XYZ");
        let acts = s.feed(
            "Welcome to the K1TTT AR-Cluster Telnet Server\r\n\
             At the login prompt please enter your amateur radio callsign.\r\n\
             Please enter your call: \r\n",
        );
        assert!(
            matches!(&acts[..], [Action::Send(c)] if c == "W9XYZ\r\n"),
            "a prompt that ends the greeting must be answered, got {acts:?}"
        );
    }

    #[test]
    fn a_prompt_with_more_text_after_it_is_a_banner_and_is_not_answered() {
        // POSITIVE CONTROL for the test above, and the reason it is worded "the LAST thing the
        // node sent": a line that merely READS like a prompt, with more text behind it, is MOTD.
        // Answering it would send the callsign into a banner and wedge the session.
        let mut s = ClusterSession::new("W9XYZ");
        assert!(
            s.feed("login: \r\nType HELP for login commands.\r\n")
                .is_empty(),
            "a prompt-shaped line with a line of text after it is a banner"
        );
        assert!(s
            .feed("your call: is your identity here\r\nmore\r\n")
            .is_empty());
        // AND the case the "last thing sent" wording is really about: text after the prompt that
        // has not ended in a newline yet. Without it this test passes whether or not the rule
        // looks past the drained lines at all — measured: it did.
        let mut unfinished = ClusterSession::new("W9XYZ");
        assert!(
            unfinished.feed("login: \r\nType HELP for").is_empty(),
            "the prompt is not the last thing the node sent"
        );
        // …and the real prompt, whichever shape it arrives in, is still answered.
        assert_eq!(
            s.feed("login: "),
            vec![Action::Send("W9XYZ\r\n".to_string())]
        );
    }

    #[test]
    fn spot_buffer_recent_within_drops_stale_spots() {
        let base = Instant::now();
        let sp = |call: &str| ClusterSpot {
            spotter: "X".into(),
            dx_call: call.into(),
            freq_khz: 14074.0,
            comment: String::new(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: false,
        };
        let mut b = SpotBuffer::new(10);
        b.push_at(base, sp("OLD")); // stamped at base
        b.push_at(base + Duration::from_secs(1000), sp("NEW")); // 1000s later
                                                                // As of base+1000s with a 900s window: OLD aged out, NEW kept.
        let calls: Vec<String> = b
            .recent_within(base + Duration::from_secs(1000), Duration::from_secs(900))
            .into_iter()
            .map(|s| s.dx_call)
            .collect();
        assert_eq!(calls, vec!["NEW".to_string()]);
        // recent() still returns everything (age-agnostic).
        assert_eq!(b.recent().len(), 2);
    }

    fn mk_spot(dx: &str, freq_khz: f64, comment: &str, spotter: &str) -> ClusterSpot {
        ClusterSpot {
            spotter: spotter.into(),
            dx_call: dx.into(),
            freq_khz,
            comment: comment.into(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: false,
        }
    }

    /// The revision moves when the spots change and at no other time: a second node's relay of a
    /// spot already held and a read leave it, a clear moves it on (never back to 0), once.
    #[test]
    fn the_revision_moves_only_when_the_spots_change() {
        let mut b = SpotBuffer::new(100);
        let handle = b.revision();
        let rev = || handle.load(Ordering::Relaxed);
        let at = |time: &str, spot: ClusterSpot| ClusterSpot {
            time_utc: Some(time.into()),
            ..spot
        };
        assert_eq!(rev(), 0);
        let first = at("1200Z", mk_spot("K1ABC", 14025.0, "CW", "W3LPL"));
        b.push(first.clone());
        assert_eq!(rev(), 1, "a new station");
        b.push(first.clone());
        b.recent();
        assert_eq!(rev(), 1, "the same spot from a second node");
        b.push(at("1201Z", mk_spot("K1ABC", 14025.0, "CW", "W3LPL")));
        assert_eq!(rev(), 2, "spotted again a minute later");
        b.push(at("1201Z", mk_spot("K1ABC", 14025.0, "CW", "K3LR")));
        assert_eq!(rev(), 3, "another spotter");
        b.push(at("1201Z", mk_spot("K1ABC", 14025.5, "CW", "K3LR")));
        assert_eq!(rev(), 4, "another frequency");
        b.clear();
        assert_eq!((rev(), b.len()), (5, 0), "cleared");
        b.clear();
        assert_eq!(rev(), 5, "nothing to clear");
        b.push(first);
        assert_eq!(rev(), 6, "the same handle after a clear");
    }

    #[test]
    fn ssb_spot_survives_an_rbn_flood_within_the_read_window() {
        // THE phone bug: the old 200-cap buffer FIFO-evicted a sparse SSB spot within
        // ~2 min under the RBN firehose, before the 900 s need-scan could read it.
        let mut b = SpotBuffer::default(); // cap 8000, max_age 1200 s
        let t0 = Instant::now();
        b.push_at(t0, mk_spot("EA8DX", 14250.0, "SSB 59", "W1AAA")); // one human SSB spot
        for i in 0..1000u64 {
            // 1000 unique RBN CW spots (far more than the old 200 cap) over the next minute
            b.push_at(
                t0 + Duration::from_millis(i),
                mk_spot(&format!("R{i}"), 14025.0, "CW", "RBNX"),
            );
        }
        let recent = b.recent_within(t0 + Duration::from_secs(60), Duration::from_secs(900));
        assert!(
            recent.iter().any(|s| s.dx_call == "EA8DX"),
            "SSB spot must survive the RBN flood within the 900 s read window"
        );
    }

    #[test]
    fn cw_and_ssb_of_same_call_both_retained() {
        let mut b = SpotBuffer::new(100);
        let t = Instant::now();
        b.push_at(t, mk_spot("DL1ABC", 14025.0, "CW 599", "W1AAA")); // CW (band bottom)
        b.push_at(
            t + Duration::from_secs(1),
            mk_spot("DL1ABC", 14250.0, "SSB 59", "W2BBB"),
        ); // SSB (top)
        assert_eq!(
            b.recent().iter().filter(|s| s.dx_call == "DL1ABC").count(),
            2,
            "CW and SSB of the same call are distinct opportunities — both kept"
        );
        // A true repeat (same call, ~same freq within 1 kHz) still collapses.
        b.push_at(
            t + Duration::from_secs(2),
            mk_spot("DL1ABC", 14025.4, "CW 599", "W3CCC"),
        );
        assert_eq!(
            b.recent().iter().filter(|s| s.dx_call == "DL1ABC").count(),
            2,
            "repeat CW (same ~freq) dedups — still 2 distinct entries"
        );
    }

    #[test]
    fn skimmer_frequency_jitter_merges_into_one_corroborated_row() {
        // Two RBN skimmers hear the SAME 6m CW carrier a few hundred Hz apart, straddling a
        // 1 kHz boundary (50313.4 vs 50313.6). The old rounded key split them into two
        // single-voice rows that each failed the VHF ≥2-near-spotter gate; the proximity
        // window merges them into ONE row carrying BOTH skimmers.
        let mut b = SpotBuffer::new(100);
        let t = Instant::now();
        b.push_at(t, mk_spot("K1ABC", 50313.4, "CW", "SKIMMER1"));
        b.push_at(
            t + Duration::from_secs(1),
            mk_spot("K1ABC", 50313.6, "CW", "SKIMMER2"),
        );
        let rows: Vec<_> = b
            .recent()
            .into_iter()
            .filter(|s| s.dx_call == "K1ABC")
            .collect();
        assert_eq!(rows.len(), 1, "same station, sub-kHz apart → one row");
        assert!(
            rows[0].spotter == "SKIMMER2" && rows[0].corroborators.iter().any(|c| c == "SKIMMER1"),
            "both skimmers on the surviving row so the ≥2 gate clears: spotter={}, corrob={:?}",
            rows[0].spotter,
            rows[0].corroborators
        );
    }

    #[test]
    fn age_trim_drops_spots_older_than_max_age() {
        let mut b = SpotBuffer::new(8000); // max_age 1200 s
        let t = Instant::now();
        b.push_at(t, mk_spot("OLD1", 14025.0, "CW", "W1AAA"));
        // A push 1300 s later (> max_age) trims the now-stale OLD1 off the front.
        b.push_at(
            t + Duration::from_secs(1300),
            mk_spot("NEW1", 14026.0, "CW", "W2BBB"),
        );
        let calls: Vec<String> = b.recent().into_iter().map(|s| s.dx_call).collect();
        assert!(
            !calls.contains(&"OLD1".to_string()),
            "spot older than max_age trimmed"
        );
        assert!(calls.contains(&"NEW1".to_string()));
    }

    #[test]
    fn session_handles_a_spot_split_across_two_reads() {
        let mut s = ClusterSession::new("W9XYZ");
        let _ = s.feed("login: "); // log in
        assert!(s.feed("DX de W3LPL: 14025.0 UA9").is_empty()); // partial line, buffered
        let acts = s.feed("CDC CW 599 1234Z\r\n"); // completes the line
        assert_eq!(acts.len(), 1);
        match &acts[0] {
            Action::Spot(sp) => assert_eq!(sp.dx_call, "UA9CDC"),
            other => panic!("expected a spot, got {other:?}"),
        }
    }

    #[test]
    fn dedup_replacement_carries_corroborating_spotters() {
        // VHF needs >= 2 independent near spotters — the buffer's newest-wins
        // dedup must carry the replaced spot's spotter forward as evidence,
        // not silently reduce every DX to one voice.
        let mut b = SpotBuffer::new(10);
        let mk = |spotter: &str| ClusterSpot {
            spotter: spotter.into(),
            dx_call: "4U1UN".into(),
            freq_khz: 50313.0,
            comment: "CW".into(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: false,
        };
        b.push(mk("K9LC"));
        b.push(mk("N9CO"));
        b.push(mk("K9IMM"));
        let spots = b.recent();
        assert_eq!(spots.len(), 1, "still deduped to one row per DX");
        let s = &spots[0];
        assert_eq!(s.spotter, "K9IMM", "newest spot wins");
        assert!(
            s.corroborators.contains(&"K9LC".to_string())
                && s.corroborators.contains(&"N9CO".to_string()),
            "replaced spotters carried as corroborators: {:?}",
            s.corroborators
        );
        // Re-spot by an existing voice must not duplicate it.
        b.push(mk("K9LC"));
        let s = &b.recent()[0];
        let n = s
            .corroborators
            .iter()
            .filter(|c| *c == "K9IMM" || *c == "N9CO")
            .count();
        assert_eq!(n, 2, "no dupes, prior voices kept: {:?}", s.corroborators);
        assert!(
            !s.corroborators.contains(&"K9LC".to_string()),
            "self excluded"
        );
    }

    /// REGRESSION (operator 2026-08-05, "I would want spots to show up for almost
    /// all those spotted in the US"): a lone LOCAL voice must survive a pileup of
    /// foreign ones.
    ///
    /// The Needed board admits an HF spot on whether anyone on the operator's
    /// continent heard it. The carried voice list runs oldest-first with the
    /// just-superseded spotter appended LAST, so the old `truncate(8)` kept the
    /// eight OLDEST and deleted the newest: once eight foreign skimmers were banked,
    /// a North-American spotter lived only while it was the newest row's `spotter`
    /// field, and the next foreign spot deleted it. The gate then read no local
    /// voice and dropped a row it exists to keep — a false negative on exactly the
    /// busy pileup where a local spotter matters most.
    #[test]
    fn a_local_voice_survives_a_pileup_of_foreign_ones() {
        // Stand-in for src-tauri's `spotter_evidence_rank`: US calls are the
        // evidence the gate can use, everything else is rankable but expendable.
        fn rank(sp: &str, _freq_khz: f64) -> u8 {
            u8::from(sp.starts_with('W') || sp.starts_with('K') || sp.starts_with('N'))
        }
        let mk = |spotter: &str| ClusterSpot {
            spotter: spotter.into(),
            dx_call: "JI2XLN".into(),
            freq_khz: 14025.0,
            comment: "CW".into(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: true,
        };
        // The order is the defect: the pileup banks the cap FIRST, so the local
        // voice arrives with every slot already taken.
        let foreign = |i: usize| format!("{}{i}", if i.is_multiple_of(2) { "DL" } else { "JA" });
        let mut b = SpotBuffer::new(100);
        for i in 0..20 {
            b.push_ranked(mk(&foreign(i)), rank);
        }
        // A US skimmer copies the JA station — the row the operator wants.
        b.push_ranked(mk("W3LPL"), rank);
        // …and the pileup keeps going. Each of these used to push W3LPL one place
        // further down a list trimmed from the front; the FIRST one was enough.
        for i in 20..60 {
            b.push_ranked(mk(&foreign(i)), rank);
        }
        let s = &b.recent()[0];
        assert_eq!(s.spotter, "JA59", "newest spot still wins the row");
        assert!(
            s.corroborators.iter().any(|c| c == "W3LPL"),
            "the one local voice must survive the cap: {:?}",
            s.corroborators
        );
        assert_eq!(
            s.corroborators.len(),
            CORROBORATOR_CAP,
            "…and the cap still bounds the list"
        );
    }

    /// The cap must stay a MEMORY ceiling, not a filter: with a flat ranking
    /// (`push`/`push_at`, and any consumer with no locality question) the trim is
    /// exactly what it always was.
    #[test]
    fn a_flat_ranking_leaves_the_corroborator_trim_unchanged() {
        let mk = |spotter: &str| ClusterSpot {
            spotter: spotter.into(),
            dx_call: "DX1AA".into(),
            freq_khz: 14025.0,
            comment: "CW".into(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: true,
        };
        let mut b = SpotBuffer::new(100);
        for i in 0..12 {
            b.push(mk(&format!("SP{i:02}")));
        }
        let s = &b.recent()[0];
        assert_eq!(s.spotter, "SP11");
        // Oldest-first carry order, capped — the pre-existing behaviour.
        assert_eq!(
            s.corroborators,
            (0..CORROBORATOR_CAP)
                .map(|i| format!("SP{i:02}"))
                .collect::<Vec<_>>()
        );
    }

    #[test]
    fn spot_buffer_dedups_by_call_and_caps() {
        let sp = |call: &str| ClusterSpot {
            spotter: "X".into(),
            dx_call: call.into(),
            freq_khz: 14074.0,
            comment: String::new(),
            time_utc: None,
            received_unix: 0,
            corroborators: Vec::new(),
            rbn: false,
        };
        let mut b = SpotBuffer::new(2);
        b.push(sp("A"));
        b.push(sp("B"));
        b.push(sp("A")); // dedup A (latest wins) → [B, A]
        assert_eq!(b.len(), 2);
        let calls: Vec<String> = b.recent().into_iter().map(|s| s.dx_call).collect();
        assert_eq!(calls, vec!["B".to_string(), "A".to_string()]);
        b.push(sp("C")); // cap 2 → drop oldest (B) → [A, C]
        let calls: Vec<String> = b.recent().into_iter().map(|s| s.dx_call).collect();
        assert_eq!(calls, vec!["A".to_string(), "C".to_string()]);
    }

    /// A `Read` that yields scripted chunks (one per `read`), then EOF — lets us
    /// drive `pump` deterministically without a socket.
    struct ScriptReader {
        chunks: VecDeque<Vec<u8>>,
    }
    impl Read for ScriptReader {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            match self.chunks.pop_front() {
                Some(c) => {
                    let n = c.len().min(buf.len());
                    buf[..n].copy_from_slice(&c[..n]);
                    Ok(n)
                }
                None => Ok(0),
            }
        }
    }

    #[test]
    fn pump_logs_in_writes_the_call_and_surfaces_spots() {
        let reader = ScriptReader {
            chunks: vec![
                b"login: ".to_vec(),
                b"DX de W3LPL: 14074.0 3Y0J FT8 0312Z\r\n".to_vec(),
            ]
            .into(),
        };
        let mut writer: Vec<u8> = Vec::new();
        let stop = AtomicBool::new(false);
        let mut spots: Vec<ClusterSpot> = Vec::new();
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        pump(
            reader,
            &mut writer,
            "W9XYZ",
            &mut |sp| spots.push(sp.clone()),
            &stop,
            &connected,
            &outbox,
            LIVE_TIMING,
            &mut || {},
        );
        assert_eq!(writer, b"W9XYZ\r\n", "the callsign was sent at the prompt");
        assert!(
            connected.load(Ordering::Relaxed),
            "answering the login prompt = connected"
        );
        assert_eq!(spots.len(), 1);
        assert_eq!(spots[0].dx_call, "3Y0J");
        assert!((spots[0].freq_mhz() - 14.074).abs() < 1e-9);
    }

    #[test]
    fn pump_stops_promptly_when_signalled() {
        // stop set before any read → returns immediately, nothing sent.
        let reader = ScriptReader {
            chunks: vec![b"login: ".to_vec()].into(),
        };
        let mut writer: Vec<u8> = Vec::new();
        let stop = AtomicBool::new(true);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        pump(
            reader,
            &mut writer,
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            LIVE_TIMING,
            &mut || {},
        );
        assert!(writer.is_empty());
        assert!(
            !connected.load(Ordering::Relaxed),
            "never answered → never connected"
        );
    }

    #[test]
    fn format_dx_spot_builds_a_canonical_post_line() {
        // Whole-kHz freq renders without a decimal; call is uppercased; CRLF terminates.
        assert_eq!(
            format_dx_spot(14074.0, "3y0j", "FT8 up 2"),
            "DX 14074 3Y0J FT8 up 2\r\n"
        );
        // Fractional freq keeps its decimals exactly.
        assert_eq!(
            format_dx_spot(14025.5, "UA9CDC", "CW 599"),
            "DX 14025.5 UA9CDC CW 599\r\n"
        );
        // A dial in MHz, as every caller multiplies it: the 100 Hz digit, and no float noise.
        for (mhz, khz) in [(7.1733, "7173.3"), (1.8014, "1801.4"), (14.2926, "14292.6")] {
            assert_eq!(
                format_dx_spot(mhz * 1000.0, "JA2DEF", ""),
                format!("DX {khz} JA2DEF\r\n")
            );
        }
        // Empty comment → no trailing space before the CRLF.
        assert_eq!(format_dx_spot(7005.0, "ja1abc", ""), "DX 7005 JA1ABC\r\n");
        // A comment that is only whitespace is treated as empty.
        assert_eq!(
            format_dx_spot(7005.0, "ja1abc", "   "),
            "DX 7005 JA1ABC\r\n"
        );
    }

    #[test]
    fn format_dx_spot_sanitizes_against_command_injection() {
        // CR/LF in the comment (the telnet command separators) are stripped so a
        // hostile/pasted comment can't smuggle a second command onto the wire.
        let line = format_dx_spot(14074.0, "3Y0J", "hi\r\nSH/DX all\r\nthere");
        assert_eq!(line, "DX 14074 3Y0J hiSH/DX allthere\r\n");
        assert_eq!(
            line.matches("\r\n").count(),
            1,
            "exactly one line terminator"
        );
        // A newline embedded in the CALL field is closed the same way (all
        // whitespace, incl. CR/LF, is removed from the single-token callsign).
        let line = format_dx_spot(14074.0, "3Y0J\r\nDX 1 PIRATE", "x");
        assert_eq!(line, "DX 14074 3Y0JDX1PIRATE x\r\n");
        assert_eq!(line.matches("\r\n").count(), 1, "no injected extra command");
    }

    #[test]
    fn pump_flushes_a_queued_command_after_login() {
        // A spot is queued BEFORE the login prompt arrives; it must be held back
        // until after the callsign is sent, then flushed — in that order.
        let reader = ScriptReader {
            chunks: vec![b"login: ".to_vec()].into(),
        };
        let mut writer: Vec<u8> = Vec::new();
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        outbox
            .lock()
            .unwrap()
            .push_back(format_dx_spot(14074.0, "3Y0J", "FT8"));
        pump(
            reader,
            &mut writer,
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            LIVE_TIMING,
            &mut || {},
        );
        assert_eq!(
            writer, b"W9XYZ\r\nDX 14074 3Y0J FT8\r\n",
            "login is sent first, then the queued spot flushes after it"
        );
        assert!(
            outbox.lock().unwrap().is_empty(),
            "the queue is drained once flushed"
        );
    }

    #[test]
    fn pump_holds_a_queued_command_until_login() {
        // No login prompt ever arrives (only a banner); the queued command must
        // NOT be sent, and must remain buffered for the next connection.
        let reader = ScriptReader {
            chunks: vec![b"RBN banner, no prompt here\r\n".to_vec()].into(),
        };
        let mut writer: Vec<u8> = Vec::new();
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        outbox
            .lock()
            .unwrap()
            .push_back(format_dx_spot(14074.0, "3Y0J", "FT8"));
        pump(
            reader,
            &mut writer,
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            LIVE_TIMING,
            &mut || {},
        );
        assert!(writer.is_empty(), "nothing sent before login");
        assert_eq!(
            outbox.lock().unwrap().len(),
            1,
            "the unsent command stays buffered"
        );
    }

    #[test]
    fn an_operator_set_ssid_reaches_the_login_line() {
        // THE BUG: Nexus logged in with the bare callsign. A node allows one session
        // per callsign and DXSpider's default is to let the NEW login disconnect the
        // old one, so a second Nexus (or Nexus beside another cluster client) on the
        // same call bumped the first off, each reconnect bumping back — a cluster
        // connection that flaps with no explanation. DXSpider treats W9XYZ and
        // W9XYZ-2 as different users, which is what makes the two sessions coexist.
        assert_eq!(login_call("W9XYZ", "2"), "W9XYZ-2");
        // The operator will type it either way round.
        assert_eq!(login_call("w9xyz", "-2"), "W9XYZ-2");
        assert_eq!(login_call(" W9XYZ ", " 7 "), "W9XYZ-7");
    }

    #[test]
    fn an_unset_or_node_illegal_ssid_logs_in_bare() {
        // POSITIVE CONTROL for the test above: the suffix must appear ONLY when the
        // operator set a usable one. Unset is every existing install, and must be
        // byte-for-byte what it is today.
        assert_eq!(login_call("W9XYZ", ""), "W9XYZ");
        assert_eq!(login_call("W9XYZ", "   "), "W9XYZ");
        // DXSpider's `is_callsign` accepts -1..-99, DIGITS ONLY. Anything outside
        // that is dropped rather than sent: a login the node rejects as an invalid
        // callsign costs the whole session, which is worse than the flapping.
        assert_eq!(
            login_call("W9XYZ", "0"),
            "W9XYZ",
            "-0 normalises away anyway"
        );
        assert_eq!(
            login_call("W9XYZ", "100"),
            "W9XYZ",
            "above the node's range"
        );
        assert_eq!(login_call("W9XYZ", "999"), "W9XYZ");
        assert_eq!(login_call("W9XYZ", "A"), "W9XYZ", "letters are not an SSID");
        assert_eq!(login_call("W9XYZ", "2A"), "W9XYZ");
        assert_eq!(login_call("W9XYZ", "1.5"), "W9XYZ");
        // A slash is a different thing entirely and most nodes refuse it, so it must
        // never be smuggled in through the SSID field.
        assert_eq!(login_call("W9XYZ", "/P"), "W9XYZ");
        // Boundaries of the node's accepted range.
        assert_eq!(login_call("W9XYZ", "1"), "W9XYZ-1");
        assert_eq!(login_call("W9XYZ", "99"), "W9XYZ-99");
        // No callsign is no login — never a bare suffix, which callers that test for
        // an empty identity would read as a real one.
        assert_eq!(login_call("", "2"), "");
        assert_eq!(login_call("   ", "2"), "");
    }

    #[test]
    fn the_suffixed_call_is_what_reaches_the_wire() {
        // End to end: whatever `login_call` builds is what the node is answered with.
        let mut sess = ClusterSession::new(&login_call("W9XYZ", "2"));
        let acts = sess.feed("login: ");
        assert!(
            matches!(&acts[..], [Action::Send(s)] if s == "W9XYZ-2\r\n"),
            "the SSID'd call must be what is sent, got {acts:?}"
        );
    }

    /// A `Read` whose peer accepted the connection and then said nothing at all —
    /// every read reports a timeout, exactly as the live socket does. Each read costs
    /// a little wall-clock so a deadline measured in milliseconds can actually expire.
    struct SilentPeer;
    impl Read for SilentPeer {
        fn read(&mut self, _buf: &mut [u8]) -> std::io::Result<usize> {
            std::thread::sleep(Duration::from_millis(5));
            Err(std::io::Error::from(std::io::ErrorKind::WouldBlock))
        }
    }

    /// Greets once with a login prompt, then behaves like a live session on a dead
    /// band: timing out forever. Sets `stop` once it has been quiet well past the
    /// deadline, which is what ends the test — if the deadline were (wrongly) applied
    /// to an established session, `pump` would return BEFORE that happens.
    struct GreetsThenQuiet<'a> {
        reads: usize,
        quiet_reads_before_stop: usize,
        stop: &'a AtomicBool,
    }
    impl Read for GreetsThenQuiet<'_> {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.reads += 1;
            if self.reads == 1 {
                let greeting = b"login: ";
                buf[..greeting.len()].copy_from_slice(greeting);
                return Ok(greeting.len());
            }
            std::thread::sleep(Duration::from_millis(5));
            if self.reads > self.quiet_reads_before_stop {
                self.stop.store(true, Ordering::Relaxed);
            }
            Err(std::io::Error::from(std::io::ErrorKind::WouldBlock))
        }
    }

    #[test]
    fn a_peer_that_never_speaks_ends_the_session_instead_of_wedging_forever() {
        // THE BUG: a host that accepts TCP and then sends nothing makes every read
        // time out, so the pump loop spins forever. `pump` never returns, so `run`'s
        // reconnect backoff never runs and that feed slot is dead for the life of the
        // process. `ve7cc.net:23` — a SHIPPED default node — was measured doing
        // exactly this: connection accepted, nothing sent in 22 seconds.
        let deadline = Duration::from_millis(200);
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        // Borrows, so the atomics stay readable here after the worker has them.
        let (stop_ref, connected_ref, outbox_ref) = (&stop, &connected, &outbox);
        // `pump` runs on its own thread so "never returns" is a bounded FAILURE with a
        // name, not a hung test binary that reports nothing at all.
        std::thread::scope(|s| {
            let (tx, rx) = std::sync::mpsc::channel();
            s.spawn(move || {
                pump(
                    SilentPeer,
                    Vec::new(),
                    "W9XYZ",
                    &mut |_| {},
                    stop_ref,
                    connected_ref,
                    outbox_ref,
                    SessionTiming {
                        greeting_deadline: deadline,
                        ..LIVE_TIMING
                    },
                    &mut || {},
                );
                let _ = tx.send(());
            });
            let finished = rx.recv_timeout(Duration::from_secs(5));
            // Release the worker BEFORE asserting: on failure it is still looping, and
            // the scope would otherwise block forever joining it instead of failing.
            stop.store(true, Ordering::Relaxed);
            assert!(
                finished.is_ok(),
                "pump must END on a peer that never speaks, handing the session back to \
                 run's backoff — it is still looping"
            );
        });
        assert!(
            !connected.load(Ordering::Relaxed),
            "a peer that never prompted is never a connected session"
        );
    }

    /// Sends a banner once — no login prompt — then behaves like a peer that never speaks again.
    struct TalksThenQuiet {
        reads: usize,
    }
    impl Read for TalksThenQuiet {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.reads += 1;
            if self.reads == 1 {
                let banner = b"Welcome to the node\r\nPlease wait\r\n";
                buf[..banner.len()].copy_from_slice(banner);
                return Ok(banner.len());
            }
            std::thread::sleep(Duration::from_millis(5));
            Err(std::io::Error::from(std::io::ErrorKind::WouldBlock))
        }
    }

    #[test]
    fn a_node_that_talks_and_never_prompts_ends_at_the_deadline() {
        // THE GAP THIS CLOSES, measured in the wild: a node that SPEAKS and never asks for a
        // callsign used to hold its slot for the life of the process. The first byte disarmed the
        // deadline, the session never logged in, and nothing else ever ended it — no outcome, so
        // it could not even be skipped. The deadline is armed until a prompt is ANSWERED.
        let deadline = Duration::from_millis(200);
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        let (stop_ref, connected_ref, outbox_ref) = (&stop, &connected, &outbox);
        // On its own thread, so "never returns" is a bounded failure with a name.
        std::thread::scope(|s| {
            let (tx, rx) = std::sync::mpsc::channel();
            s.spawn(move || {
                let session = pump(
                    TalksThenQuiet { reads: 0 },
                    Vec::new(),
                    "W9XYZ",
                    &mut |_| {},
                    stop_ref,
                    connected_ref,
                    outbox_ref,
                    SessionTiming {
                        greeting_deadline: deadline,
                        ..LIVE_TIMING
                    },
                    &mut || {},
                );
                let _ = tx.send(session);
            });
            let finished = rx.recv_timeout(Duration::from_secs(5));
            stop.store(true, Ordering::Relaxed); // release the worker before asserting
            let session = finished.expect(
                "pump must END a node that talks and never prompts, handing it back to run's \
                 backoff — it is still looping",
            );
            assert!(session.heard, "it did speak");
            assert_eq!(
                session.outcome(false),
                Some(Outcome::NoPrompt),
                "…and that is what the operator is told"
            );
        });
        assert!(
            !connected.load(Ordering::Relaxed),
            "a node that never prompted is never a connected session"
        );
    }

    #[test]
    fn a_session_that_greeted_survives_a_long_silence() {
        // POSITIVE CONTROL, and it guards a WORSE bug than the one above: the deadline
        // is armed only until the node's FIRST byte, never on an established session.
        // A cluster on a quiet band legitimately sends nothing for long stretches, and
        // dropping it would read to the operator as random dropouts.
        let deadline = Duration::from_millis(50);
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        let mut writer: Vec<u8> = Vec::new();
        // ~40 quiet reads at 5 ms ≈ 200 ms of silence, four times the deadline.
        let reader = GreetsThenQuiet {
            reads: 0,
            quiet_reads_before_stop: 40,
            stop: &stop,
        };
        pump(
            reader,
            &mut writer,
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            SessionTiming {
                greeting_deadline: deadline,
                ..LIVE_TIMING
            },
            &mut || {},
        );
        // The session ended because STOP was set, not because the deadline cut it: the
        // reader only sets stop after being quiet for far longer than the deadline, so
        // a deadline that survived the greeting would have returned first.
        assert!(
            stop.load(Ordering::Relaxed),
            "the session must run until stop, not be cut by the greeting deadline"
        );
        assert_eq!(
            writer, b"W9XYZ\r\n",
            "it greeted, so the login was answered"
        );
        assert!(
            connected.load(Ordering::Relaxed),
            "an answered prompt is a connected session, however quiet the band goes"
        );
    }

    /// Drives [`next_backoff`] the way [`run`] does — each attempt takes `took`, then the
    /// loop sleeps the wait — and counts the attempts that START inside `from..to`.
    fn attempts_between(from: Duration, to: Duration, took: Duration, outcome: Attempt) -> u32 {
        let (mut clock, mut backoff, mut n) = (Duration::ZERO, BACKOFF_BASE, 0);
        while clock < to {
            if clock >= from {
                n += 1;
            }
            clock += took;
            backoff = next_backoff(backoff, took, outcome);
            clock += backoff;
        }
        n
    }

    #[test]
    fn a_node_that_accepts_and_never_prompts_is_not_redialled_every_half_minute() {
        // THE BUG: the reset measured TIME, not a login. A mute node costs exactly the
        // greeting deadline per try, which counted as "stayed up a while", so the wait went
        // straight back to 2 s: a new connection every ~32 s, ~110 an hour from every
        // install, where 1.13.0 held one idle socket per launch.
        let hour = Duration::from_secs(3600);
        let settled = attempts_between(hour, 2 * hour, GREETING_DEADLINE, Attempt::NoLogin);
        assert!(
            settled <= 6,
            "a node that never prompts was dialled {settled} times in an hour once settled"
        );
    }

    #[test]
    fn a_long_attempt_that_never_logged_in_does_not_reset_the_wait() {
        let prev = Duration::from_secs(8);
        assert_eq!(
            next_backoff(prev, GREETING_DEADLINE, Attempt::NoLogin),
            Duration::from_secs(16),
            "a mute node's 30 s is not a session"
        );
        // Two silently-dropping addresses at the connect timeout also run past ten seconds.
        assert_eq!(
            next_backoff(prev, 2 * CONNECT_TIMEOUT, Attempt::Unreachable),
            Duration::from_secs(16),
            "two timed-out addresses are not a session"
        );
    }

    #[test]
    fn a_session_that_logged_in_and_stayed_up_resets_the_wait() {
        // POSITIVE CONTROL: the reset still exists, for the one outcome that proves the node
        // works — without it a node that recovers would keep its long wait.
        assert_eq!(
            next_backoff(BACKOFF_MAX, Duration::from_secs(11), Attempt::LoggedIn),
            BACKOFF_BASE
        );
    }

    #[test]
    fn a_login_that_drops_at_once_still_backs_off() {
        // A rejected or unregistered call is answered and then closed straight away.
        assert_eq!(
            next_backoff(
                Duration::from_secs(4),
                Duration::from_secs(1),
                Attempt::LoggedIn
            ),
            Duration::from_secs(8)
        );
    }

    #[test]
    fn a_refused_node_is_still_retried_within_a_minute() {
        // A refusal costs the node nothing, and the usual cause is OUR network (a laptop
        // waking up), so this keeps the one-minute ceiling and recovers fast when it returns —
        // even straight after mute-node failures pushed the wait to its long ceiling.
        let refused = Duration::from_millis(5);
        assert_eq!(
            next_backoff(BACKOFF_MAX, refused, Attempt::Unreachable),
            BACKOFF_MAX
        );
        assert_eq!(
            next_backoff(NO_LOGIN_BACKOFF_MAX, refused, Attempt::Unreachable),
            BACKOFF_MAX
        );
    }

    /// A loopback port with nothing listening: a launch port, never one a `:0` bind
    /// let go, which another test's listener can be given. Connecting to it fails
    /// immediately (refused) rather than hanging.
    fn dead_port() -> u16 {
        crate::test_ports::launch_port()
    }

    #[test]
    fn connect_tries_every_resolved_address_not_just_the_first() {
        // THE BUG: a node whose DNS answers AAAA-first, on a box with no working
        // IPv6 route, was reported dead while answering perfectly well on IPv4 —
        // only the FIRST resolved address was ever tried.
        let live = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let live_addr = live.local_addr().unwrap();
        // v6 loopback with nothing on it: refused where v6 exists, unreachable
        // where it doesn't — both are the real-world first-address failure.
        let v6_first: std::net::SocketAddr = format!("[::1]:{}", dead_port()).parse().unwrap();
        let addrs = [v6_first, live_addr];
        let got = connect_any(&addrs, Duration::from_secs(2));
        assert!(
            got.is_ok(),
            "must fall past the unreachable first address to the live one, got {got:?}"
        );
    }

    #[test]
    fn connect_reports_failure_only_when_every_address_failed_and_names_them() {
        // POSITIVE CONTROL for the test above: with NO live address behind them,
        // the same path must still fail — otherwise "it connected" proves nothing.
        let a: std::net::SocketAddr = format!("127.0.0.1:{}", dead_port()).parse().unwrap();
        let b: std::net::SocketAddr = format!("[::1]:{}", dead_port()).parse().unwrap();
        let err = connect_any(&[a, b], Duration::from_secs(2)).unwrap_err();
        // The error has to say what was actually TRIED: "the node is dead" and
        // "this box cannot reach it over IPv6" are different operator problems.
        assert!(
            err.contains(&a.to_string()) && err.contains(&b.to_string()),
            "error must name every address tried, got {err:?}"
        );
    }

    #[test]
    fn a_host_that_accepts_tcp_but_never_prompts_is_not_connected() {
        // The reach fix must not become a liveness claim. A port that ACCEPTS a
        // connection and then talks without ever prompting for a login is not a
        // working cluster node, and `connected` — the flag the UI reads — must
        // stay false. (`pump_logs_in_writes_the_call_and_surfaces_spots` is the
        // other direction: an answered prompt DOES set it.)
        let reader = ScriptReader {
            chunks: vec![
                b"\xef\xbb\xbfWelcome to the node\r\n".to_vec(),
                b"Please wait, checking your callsign...\r\n".to_vec(),
            ]
            .into(),
        };
        let mut writer: Vec<u8> = Vec::new();
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        pump(
            reader,
            &mut writer,
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            LIVE_TIMING,
            &mut || {},
        );
        assert!(writer.is_empty(), "nothing to answer, nothing sent");
        assert!(
            !connected.load(Ordering::Relaxed),
            "TCP accepted + chatter but no login prompt is NOT a connected session"
        );
    }
    // ---- What each attempt came to --------------------------------------------------------------

    /// A one-connection loopback "node" that plays `script` against the first client, then
    /// closes. Loopback only: no test here touches the real network.
    fn scripted_node(script: fn(std::net::TcpStream)) -> String {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            if let Ok((stream, _)) = listener.accept() {
                stream
                    .set_read_timeout(Some(Duration::from_secs(10)))
                    .unwrap();
                script(stream);
            }
        });
        addr
    }

    /// Read what the client sends until its line ends, or it closes.
    fn read_line(stream: &mut std::net::TcpStream) {
        let mut byte = [0u8; 1];
        while let Ok(1) = stream.read(&mut byte) {
            if byte[0] == b'\n' {
                return;
            }
        }
    }

    /// Everything [`run`] reports against `addr` before `until` passes or it reports once. The
    /// callback raises `stop`, so `run` ends instead of redialling; `run` itself is on a scoped
    /// thread, so a `run` that never reports is a failure with a name, not a hung binary.
    fn outcomes_from(addr: &str, until: Duration) -> Vec<Outcome> {
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        let seen: Mutex<Vec<Outcome>> = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            s.spawn(|| {
                run(
                    addr,
                    "W9XYZ",
                    |_| {},
                    &stop,
                    &connected,
                    &outbox,
                    |o| {
                        seen.lock().unwrap().push(o.clone());
                        stop.store(true, Ordering::Relaxed);
                    },
                )
            });
            let started = Instant::now();
            while !stop.load(Ordering::Relaxed) && started.elapsed() < until {
                std::thread::sleep(Duration::from_millis(10));
            }
            stop.store(true, Ordering::Relaxed);
        });
        seen.into_inner().unwrap()
    }

    #[test]
    fn a_node_that_closes_without_a_word_is_reported_as_no_greeting() {
        let addr = scripted_node(drop);
        assert_eq!(
            outcomes_from(&addr, Duration::from_secs(5)),
            vec![Outcome::NoGreeting]
        );
    }

    #[test]
    fn a_node_that_talks_but_never_prompts_is_reported_as_no_prompt() {
        // THE DISTINCTION this reporting exists for: a node that says something and never asks
        // for a callsign is a different fault from one that says nothing, and until now both
        // read "never sent a login prompt".
        let addr = scripted_node(|mut stream| {
            let _ = stream.write_all(b"Welcome to the node\r\nPlease wait\r\n");
        });
        assert_eq!(
            outcomes_from(&addr, Duration::from_secs(5)),
            vec![Outcome::NoPrompt]
        );
    }

    #[test]
    fn a_login_the_node_drops_at_once_is_reported_as_dropped_after_login() {
        // A rejected call, a node that bumps us, a node at its connection limit: the prompt was
        // answered, so this used to count as a working session and report nothing at all.
        let addr = scripted_node(|mut stream| {
            let _ = stream.write_all(b"login: ");
            read_line(&mut stream);
        });
        assert_eq!(
            outcomes_from(&addr, Duration::from_secs(5)),
            vec![Outcome::DroppedAfterLogin]
        );
    }

    #[test]
    fn a_login_that_delivers_a_spot_is_reported_while_the_session_is_still_up() {
        // The node keeps the session open for ten seconds and the test waits three, so the only
        // way to see `LoggedIn` here is for it to be reported the moment the session proves
        // itself — not when it ends, which for a working node can be days later.
        let addr = scripted_node(|mut stream| {
            let _ = stream.write_all(b"login: ");
            read_line(&mut stream);
            let _ = stream.write_all(b"DX de W3LPL:     14025.0  UA9CDC       CW 599  1234Z\r\n");
            read_line(&mut stream); // holds the session until the client closes, or 10 s
        });
        assert_eq!(
            outcomes_from(&addr, Duration::from_secs(3)),
            vec![Outcome::LoggedIn]
        );
    }

    #[test]
    fn an_unreachable_node_is_reported_with_the_addresses_tried() {
        let addr = format!("127.0.0.1:{}", dead_port());
        let seen = outcomes_from(&addr, Duration::from_secs(5));
        assert!(
            matches!(&seen[..], [Outcome::Unreachable(why)] if why.contains(&addr)),
            "got {seen:?}"
        );
    }

    #[test]
    fn a_session_we_stopped_says_nothing_about_the_node() {
        // POSITIVE CONTROL for the no-greeting report above: a node that has not spoken YET when
        // the operator's save (or the pool) stops the feed has not failed, and blaming it would
        // count our own stop toward skipping it.
        let addr = scripted_node(|mut stream| read_line(&mut stream));
        assert_eq!(
            outcomes_from(&addr, Duration::from_millis(300)),
            Vec::<Outcome>::new()
        );
    }

    /// Answers every read with a fresh login prompt, the way a node re-prompts after refusing a
    /// call, until `limit` reads — then closes.
    struct RepromptsEveryRead {
        reads: usize,
        limit: usize,
    }
    impl Read for RepromptsEveryRead {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.reads += 1;
            if self.reads > self.limit {
                return Ok(0);
            }
            std::thread::sleep(Duration::from_millis(5));
            let prompt = b"sorry, unknown call\r\nlogin: ";
            buf[..prompt.len()].copy_from_slice(prompt);
            Ok(prompt.len())
        }
    }

    /// Millisecond clocks for the proof tests. The proof clock is 100 ms rather than something
    /// tighter so a test thread preempted between an answer and the next check on a loaded runner
    /// cannot see the clock run out where the node never let it.
    const QUICK: SessionTiming = SessionTiming {
        greeting_deadline: Duration::from_millis(50),
        proof_after: Duration::from_millis(100),
    };

    #[test]
    fn a_quiet_session_proves_itself_by_staying_up() {
        // A dead band sends nothing after the login, and that is a working session.
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        let mut proofs = 0;
        // ~80 quiet reads at 5 ms: four times the proof clock.
        let reader = GreetsThenQuiet {
            reads: 0,
            quiet_reads_before_stop: 80,
            stop: &stop,
        };
        let session = pump(
            reader,
            Vec::new(),
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            QUICK,
            &mut || proofs += 1,
        );
        assert!(session.proved, "{session:?}");
        assert_eq!(proofs, 1, "reported once, not on every wake-up");
    }

    #[test]
    fn a_node_that_keeps_prompting_is_never_proved_by_the_clock() {
        // A node that refuses the call and asks again has not accepted the login, however long
        // it keeps the socket open. Each answer restarts the clock.
        let stop = AtomicBool::new(false);
        let connected = AtomicBool::new(false);
        let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
        let mut proofs = 0;
        let session = pump(
            // ~80 prompts at 5 ms: four times the proof clock, restarted by every answer.
            RepromptsEveryRead {
                reads: 0,
                limit: 80,
            },
            Vec::new(),
            "W9XYZ",
            &mut |_| {},
            &stop,
            &connected,
            &outbox,
            QUICK,
            &mut || proofs += 1,
        );
        assert_eq!((session.proved, proofs), (false, 0), "{session:?}");
        assert!(session.heard);
    }

    #[test]
    fn a_spot_proves_a_session_only_after_the_login() {
        let run_script = |chunks: Vec<&[u8]>| {
            let stop = AtomicBool::new(false);
            let connected = AtomicBool::new(false);
            let outbox: Mutex<VecDeque<String>> = Mutex::new(VecDeque::new());
            let mut proofs = 0;
            let session = pump(
                ScriptReader {
                    chunks: chunks.into_iter().map(<[u8]>::to_vec).collect(),
                },
                Vec::new(),
                "W9XYZ",
                &mut |_| {},
                &stop,
                &connected,
                &outbox,
                LIVE_TIMING,
                &mut || proofs += 1,
            );
            (session.proved, proofs)
        };
        let spot: &[u8] = b"DX de W3LPL: 14025.0 UA9CDC CW 599 1234Z\r\n";
        assert_eq!(
            run_script(vec![b"login: ", spot]),
            (true, 1),
            "a spot after the login proves it"
        );
        assert_eq!(
            run_script(vec![spot, b"login: "]),
            (false, 0),
            "a spot in the banner proves nothing about a login that came later"
        );
    }

    #[test]
    fn the_log_writes_a_failure_once_until_the_node_works_again() {
        let mut log = LogFilter::default();
        let addr = "dx.example.net:7300";
        assert!(log.line(addr, &Outcome::NoGreeting).is_some(), "news");
        assert_eq!(
            log.line(addr, &Outcome::NoGreeting),
            None,
            "the same failure again is not news"
        );
        assert!(
            log.line(addr, &Outcome::NoPrompt).is_some(),
            "a different failure is"
        );
        assert_eq!(log.line(addr, &Outcome::LoggedIn), None);
        assert!(
            log.line(addr, &Outcome::NoPrompt).is_some(),
            "a working session makes the next failure news again"
        );
    }

    #[test]
    fn each_way_a_node_fails_reads_differently_in_the_log() {
        let addr = "dx.example.net:7300";
        let line = |o: Outcome| LogFilter::default().line(addr, &o).unwrap();
        let lines = [
            line(Outcome::NoGreeting),
            line(Outcome::NoPrompt),
            line(Outcome::DroppedAfterLogin),
        ];
        for (i, a) in lines.iter().enumerate() {
            assert!(a.contains(addr), "{a}");
            for b in &lines[i + 1..] {
                assert_ne!(a, b);
            }
        }
        assert_eq!(
            line(Outcome::Unreachable(
                "cannot reach dx.example.net:7300: refused".into()
            )),
            "cannot reach dx.example.net:7300: refused",
            "connect()'s own words already name the node and every address"
        );
    }
}
